import type {
  MemoryCandidate,
  MemoryCandidateStatus,
  MemoryDomain,
  MemoryLearningBudgetEvent,
  MemoryLearningMetricsSnapshot,
  MemoryLearningPromptBudgetMetrics,
  MemoryLearningPromptBudgetMetricsBySource,
  MemoryLearningBudgetSource,
} from "@shared/contracts";

const CANDIDATE_STATUSES: MemoryCandidateStatus[] = [
  "pending",
  "approved",
  "rejected",
  "dismissed",
  "quarantined",
  "applied",
  "rolled_back",
];

const BUDGET_SOURCES: MemoryLearningBudgetSource[] = [
  "main_chat",
  "silicon_person_chat",
  "plan_mode",
  "schedule_job",
  "awareness_review",
];

type MemoryLearningMetricsInput = {
  candidates: MemoryCandidate[];
  budgetEvents?: MemoryLearningBudgetEvent[];
  now?: Date;
};

type MemoryLearningMetricsDeps = {
  listCandidates: () => Promise<MemoryCandidate[]>;
  listBudgetEvents?: () => Promise<MemoryLearningBudgetEvent[]>;
  now?: () => Date;
};

/** 返回小数四舍五入值，避免 UI 展示过长浮点数。 */
function roundRatio(value: number): number {
  return Number.isFinite(value) ? Math.round(value * 10_000) / 10_000 : 0;
}

/** 按 nearest-rank 计算百分位，样本少时仍返回可解释的上界。 */
function percentile(values: number[], p: number): number {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] ?? 0;
}

/** 计算候选状态分布，所有状态都显式返回，避免 renderer 处理 undefined。 */
function countByStatus(candidates: MemoryCandidate[]): Record<MemoryCandidateStatus, number> {
  const counts = Object.fromEntries(CANDIDATE_STATUSES.map((status) => [status, 0])) as Record<MemoryCandidateStatus, number>;
  for (const candidate of candidates) {
    counts[candidate.status] += 1;
  }
  return counts;
}

/** 计算候选 domain 分布，缺失 domain 按 project 归档。 */
function countByDomain(candidates: MemoryCandidate[]): Partial<Record<MemoryDomain, number>> {
  const counts: Partial<Record<MemoryDomain, number>> = {};
  for (const candidate of candidates) {
    const domain = candidate.domain ?? "project";
    counts[domain] = (counts[domain] ?? 0) + 1;
  }
  return counts;
}

/** 判断候选 payload scope 是否和候选声明 scope 冲突，用于粗略识别串扰风险。 */
function hasScopeMismatch(candidate: MemoryCandidate): boolean {
  if (!candidate.structuredPayloadJson || !candidate.scope) return false;
  try {
    const parsed = JSON.parse(candidate.structuredPayloadJson);
    const payloadScope = parsed?.scope;
    if (!payloadScope || typeof payloadScope !== "object") return false;
    const payloadKind = typeof payloadScope.kind === "string" ? payloadScope.kind : null;
    const payloadId = typeof payloadScope.id === "string"
      ? payloadScope.id
      : typeof payloadScope.ownerId === "string"
        ? payloadScope.ownerId
        : null;
    return Boolean(
      payloadKind &&
      (payloadKind !== candidate.scope.kind || (payloadId ?? null) !== (candidate.scope.id ?? null)),
    );
  } catch (error) {
    console.warn("[memory-learning-metrics] 候选 payload scope 解析失败，跳过串扰判断", {
      candidateId: candidate.id,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

/** 汇总 prompt budget 事件，判断记忆注入是否逼近上下文爆炸边界。 */
function calculatePromptBudgetMetrics(events: MemoryLearningBudgetEvent[]): MemoryLearningPromptBudgetMetrics {
  const ratios = events.map((event) => (
    event.totalContextTokens > 0 ? event.memorySectionTokens / event.totalContextTokens : 0
  ));
  const cacheSamples = events.filter((event) => typeof event.cacheHit === "boolean");
  const cacheHits = cacheSamples.filter((event) => event.cacheHit).length;
  return {
    totalContextTokensP95: percentile(events.map((event) => event.totalContextTokens), 95),
    totalContextTokensP99: percentile(events.map((event) => event.totalContextTokens), 99),
    memorySectionTokensP95: percentile(events.map((event) => event.memorySectionTokens), 95),
    memorySectionTokensP99: percentile(events.map((event) => event.memorySectionTokens), 99),
    memorySectionRatioP95: roundRatio(percentile(ratios, 95)),
    memorySectionRatioP99: roundRatio(percentile(ratios, 99)),
    injectedMemoryCountP95: percentile(events.map((event) => event.injectedMemoryCount), 95),
    injectedMemoryCountP99: percentile(events.map((event) => event.injectedMemoryCount), 99),
    promptCacheHitRate: cacheSamples.length > 0 ? roundRatio(cacheHits / cacheSamples.length) : 0,
  };
}

/** 按执行来源拆分 prompt budget，避免助手/后台任务的上下文压力被主聊天指标吞掉。 */
function calculatePromptBudgetMetricsBySource(events: MemoryLearningBudgetEvent[]): MemoryLearningPromptBudgetMetricsBySource {
  const grouped = new Map<MemoryLearningBudgetSource, MemoryLearningBudgetEvent[]>();
  for (const source of BUDGET_SOURCES) {
    grouped.set(source, []);
  }
  for (const event of events) {
    const source = event.source ?? "main_chat";
    grouped.get(source)?.push(event);
  }
  return Object.fromEntries(
    BUDGET_SOURCES.map((source) => [source, calculatePromptBudgetMetrics(grouped.get(source) ?? [])]),
  ) as MemoryLearningPromptBudgetMetricsBySource;
}

/** 生成可执行的降级建议，避免指标只停留在数字面板。 */
function buildRecommendations(input: {
  pendingBacklog: number;
  adoptionRate: number;
  rollbackRate: number;
  quarantineRate: number;
  scopeInterferenceRate: number;
  promptBudget: MemoryLearningPromptBudgetMetrics;
}): string[] {
  const recommendations: string[] = [];
  if (input.pendingBacklog >= 20) {
    recommendations.push("学习候选积压较多，建议降低自动候选生成频率或批量忽略低信任候选。");
  }
  if (input.adoptionRate > 0 && input.rollbackRate > 0.1) {
    recommendations.push("已应用候选回滚率偏高，建议提高候选批准前的证据门槛。");
  }
  if (input.quarantineRate > 0.1) {
    recommendations.push("隔离率偏高，建议检查候选提取规则是否过度主动。");
  }
  if (input.scopeInterferenceRate > 0) {
    recommendations.push("发现 scope 串扰风险，建议暂停跨助手/跨项目候选自动生成。");
  }
  if (input.promptBudget.memorySectionRatioP95 > 0.15) {
    recommendations.push("记忆注入占比 p95 超过 15%，建议降低每轮记忆 top-K 或关闭低信任记忆注入。");
  }
  return recommendations;
}

/** 计算学习系统健康快照，覆盖候选采纳、回滚、积压和上下文预算。 */
export function calculateMemoryLearningMetrics(input: MemoryLearningMetricsInput): MemoryLearningMetricsSnapshot {
  const now = input.now ?? new Date();
  const candidates = input.candidates;
  const total = candidates.length;
  const statusCounts = countByStatus(candidates);
  const pendingCandidates = candidates.filter((candidate) => candidate.status === "pending");
  const averagePendingAgeHours = pendingCandidates.length === 0
    ? 0
    : pendingCandidates.reduce((sum, candidate) => (
      sum + Math.max(0, now.getTime() - new Date(candidate.createdAt).getTime()) / 3_600_000
    ), 0) / pendingCandidates.length;
  const promptBudgetBySource = calculatePromptBudgetMetricsBySource(input.budgetEvents ?? []);
  const promptBudget = promptBudgetBySource.main_chat;
  const scopeMismatchCount = candidates.filter(hasScopeMismatch).length;
  const adoptionRate = total > 0 ? statusCounts.applied / total : 0;
  const rejectionRate = total > 0 ? statusCounts.rejected / total : 0;
  const dismissRate = total > 0 ? statusCounts.dismissed / total : 0;
  const quarantineRate = total > 0 ? statusCounts.quarantined / total : 0;
  const rollbackRate = total > 0 ? statusCounts.rolled_back / total : 0;
  const scopeInterferenceRate = total > 0 ? scopeMismatchCount / total : 0;
  const snapshot: MemoryLearningMetricsSnapshot = {
    generatedAt: now.toISOString(),
    candidateTotal: total,
    pendingBacklog: pendingCandidates.length,
    averagePendingAgeHours: Math.round(averagePendingAgeHours * 100) / 100,
    adoptionRate: roundRatio(adoptionRate),
    rejectionRate: roundRatio(rejectionRate),
    dismissRate: roundRatio(dismissRate),
    quarantineRate: roundRatio(quarantineRate),
    rollbackRate: roundRatio(rollbackRate),
    scopeInterferenceRate: roundRatio(scopeInterferenceRate),
    statusCounts,
    domainCounts: countByDomain(candidates),
    promptBudget,
    promptBudgetBySource,
    recommendations: [],
  };
  snapshot.recommendations = buildRecommendations(snapshot);
  console.info("[memory-learning-metrics] 已计算学习系统指标快照", {
    candidateTotal: snapshot.candidateTotal,
    pendingBacklog: snapshot.pendingBacklog,
    adoptionRate: snapshot.adoptionRate,
  });
  return snapshot;
}

/** 创建学习指标服务，集中封装候选和预算事件读取。 */
export function createMemoryLearningMetricsService(deps: MemoryLearningMetricsDeps) {
  /** 读取当前候选和预算事件并返回指标快照。 */
  async function getSnapshot(): Promise<MemoryLearningMetricsSnapshot> {
    const [candidates, budgetEvents] = await Promise.all([
      deps.listCandidates(),
      deps.listBudgetEvents ? deps.listBudgetEvents() : Promise.resolve([]),
    ]);
    console.info("[memory-learning-metrics] 读取学习指标输入", {
      candidateCount: candidates.length,
      budgetEventCount: budgetEvents.length,
    });
    return calculateMemoryLearningMetrics({
      candidates,
      budgetEvents,
      now: deps.now?.() ?? new Date(),
    });
  }

  return { getSnapshot };
}
