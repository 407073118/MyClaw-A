import type {
  AwarenessScope,
  AwarenessSignal,
  CreateMemoryCandidateInput,
  ListMemoryCandidatesInput,
  LongRunRecord,
  MemoryCandidate,
  MemoryScope,
  UpdateMemoryCandidateInput,
} from "@shared/contracts";

type AwarenessMemoryReviewInput = {
  signals?: AwarenessSignal[];
  ledgerRecords?: LongRunRecord[];
  minScheduleFailureCount?: number;
  minScheduleSkipMissedCount?: number;
  minDismissedSignalCount?: number;
  minBackgroundSignalCount?: number;
  minApprovedSignalCount?: number;
  minStuckSignalCount?: number;
  maxPendingReviewBacklog?: number;
  maxDailyAwarenessReviewCreates?: number;
  reviewNow?: string;
};

type MemoryReviewStore = {
  listCandidates: (input?: ListMemoryCandidatesInput) => Promise<MemoryCandidate[]>;
  findCandidateByReviewFingerprint?: (reviewFingerprint: string) => Promise<MemoryCandidate | null>;
  countPendingLowTrustCandidates?: () => Promise<number>;
  countPendingAwarenessReviewCandidates?: () => Promise<number>;
  countAwarenessReviewCandidatesCreatedSince?: (since: string) => Promise<number>;
  createCandidate: (input: CreateMemoryCandidateInput) => Promise<MemoryCandidate>;
  updateCandidate?: (input: UpdateMemoryCandidateInput) => Promise<MemoryCandidate>;
};

export type PersistAwarenessMemoryReviewInput = AwarenessMemoryReviewInput & {
  memoryVault: MemoryReviewStore;
};

export type PersistAwarenessMemoryReviewResult = {
  created: MemoryCandidate[];
  updated: MemoryCandidate[];
  skipped: string[];
};

const DEFAULT_MIN_SCHEDULE_FAILURE_COUNT = 2;
const DEFAULT_MIN_SCHEDULE_SKIP_MISSED_COUNT = 2;
const DEFAULT_MIN_DISMISSED_SIGNAL_COUNT = 3;
const DEFAULT_MIN_BACKGROUND_SIGNAL_COUNT = 2;
const DEFAULT_MIN_APPROVED_SIGNAL_COUNT = 2;
const DEFAULT_MIN_STUCK_SIGNAL_COUNT = 2;
export const DEFAULT_MAX_PENDING_REVIEW_BACKLOG = 20;
const DEFAULT_MAX_DAILY_AWARENESS_REVIEW_CREATES = 5;
const AWARENESS_REVIEW_DAILY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** 压缩候选正文，避免后台信号把长输出带进候选收件箱。 */
function compactText(value: string | undefined | null, limit = 420): string {
  return (value ?? "").replace(/\s+/g, " ").trim().slice(0, limit);
}

/** 识别密钥、令牌等敏感片段，命中时不生成学习候选。 */
function containsSecretLikeText(value: string): boolean {
  return [
    /\b(?:api[_-]?key|secret|password|passwd|token|access[_-]?key)\s*[:=]/i,
    /\bsk-[A-Za-z0-9_-]{16,}\b/,
    /\b[A-Za-z0-9_/-]{24,}\.[A-Za-z0-9_/-]{16,}\.[A-Za-z0-9_/-]{16,}\b/,
  ].some((pattern) => pattern.test(value));
}

/** 将 Awareness scope 映射到 Memory scope，保持助手/工作区边界不串台。 */
function mapAwarenessScopeToMemoryScope(scope: AwarenessScope | undefined): MemoryScope {
  if (!scope || scope.kind === "personal") {
    return { kind: "personal" };
  }
  return { kind: scope.kind, id: scope.ownerId ?? null };
}

/** 按 key 分组，后续模式识别只在同一来源内计数。 */
function groupBy<T>(items: T[], keyOf: (item: T) => string): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    grouped.set(key, [...(grouped.get(key) ?? []), item]);
  }
  return grouped;
}

/** 计算压缩后的信号真实出现次数，避免同一 fingerprint 被合并后丢失重复摩擦。 */
function countSignalOccurrences(signals: AwarenessSignal[]): number {
  return signals.reduce((total, signal) => {
    const count = Number.isFinite(signal.occurrenceCount) ? Math.floor(signal.occurrenceCount ?? 1) : 1;
    return total + Math.max(1, count);
  }, 0);
}

/** 构建信号所属范围 key，助手自我学习必须按独立助手隔离。 */
function signalScopeGroupKey(signal: AwarenessSignal): string {
  return `${signal.scope.kind}:${signal.scope.ownerId ?? ""}`;
}

/** 构建结构化 payload，后续去重和候选应用都只读取这个安全摘要。 */
function buildReviewPayload(input: {
  target: string;
  reviewFingerprint: string;
  source: string;
  sourceKind: string;
  name?: string;
  title?: string;
  description?: string;
  body?: string;
  extra?: Record<string, unknown>;
}): string {
  return JSON.stringify({
    target: input.target,
    reviewFingerprint: input.reviewFingerprint,
    source: input.source,
    sourceKind: input.sourceKind,
    requires_user_review: true,
    ...(input.name ? { name: input.name } : {}),
    ...(input.title ? { title: input.title } : {}),
    ...(input.description ? { description: input.description } : {}),
    ...(input.body ? { body: input.body } : {}),
    ...(input.extra ?? {}),
  });
}

/** 从 payload 中读取 review fingerprint，用于避免重复生成同一模式候选。 */
function readReviewFingerprint(candidate: Pick<MemoryCandidate, "structuredPayloadJson">): string | null {
  if (!candidate.structuredPayloadJson) return null;
  try {
    const parsed = JSON.parse(candidate.structuredPayloadJson);
    return typeof parsed?.reviewFingerprint === "string" ? parsed.reviewFingerprint : null;
  } catch {
    return null;
  }
}

/** 判断候选是否仍占用 Awareness 学习收件箱，避免后台候选无限堆积造成审批疲劳。 */
function isPendingAwarenessReviewCandidate(candidate: Pick<MemoryCandidate, "status" | "structuredPayloadJson">): boolean {
  if (candidate.status !== "pending" || !candidate.structuredPayloadJson) return false;
  try {
    const parsed = JSON.parse(candidate.structuredPayloadJson);
    return parsed?.source === "awareness_review";
  } catch {
    return false;
  }
}

/** 判断候选是否属于指定时间窗内创建的 Awareness review，用于后台学习每日预算。 */
function isAwarenessReviewCandidateCreatedSince(
  candidate: Pick<MemoryCandidate, "createdAt" | "structuredPayloadJson">,
  since: string,
): boolean {
  if (!candidate.structuredPayloadJson || candidate.createdAt < since) return false;
  try {
    const parsed = JSON.parse(candidate.structuredPayloadJson);
    return parsed?.source === "awareness_review";
  } catch {
    return false;
  }
}

/** 计算 Awareness review 新候选的 rolling 24h 窗口起点，避免后台学习在一天内持续刷屏。 */
function resolveAwarenessReviewDailyWindowStart(reviewNow: string | undefined): string {
  const parsed = Date.parse(reviewNow ?? "");
  const now = Number.isFinite(parsed) ? parsed : Date.now();
  return new Date(now - AWARENESS_REVIEW_DAILY_WINDOW_MS).toISOString();
}

/** 只刷新仍待用户处理的候选，避免后台静默改写已批准、已应用或已拒绝的学习决策。 */
function canRefreshExistingReviewCandidate(candidate: MemoryCandidate): boolean {
  return candidate.status === "pending";
}

/** 把新识别出的模式写回旧候选，让同一学习主题累积最新证据但不制造重复条目。 */
async function refreshExistingReviewCandidate(input: {
  memoryVault: MemoryReviewStore;
  existing: MemoryCandidate;
  candidate: CreateMemoryCandidateInput;
}): Promise<MemoryCandidate | null> {
  if (!input.memoryVault.updateCandidate || !canRefreshExistingReviewCandidate(input.existing)) {
    return null;
  }
  console.info("[memory-review] 刷新已有 Awareness 学习候选证据", {
    candidateId: input.existing.id,
    previousEvidenceCount: input.existing.evidenceIds.length,
    nextEvidenceCount: input.candidate.evidenceIds?.length ?? 0,
  });
  return input.memoryVault.updateCandidate({
    candidateId: input.existing.id,
    title: input.candidate.title,
    body: input.candidate.body,
    confidence: input.candidate.confidence,
    evidenceIds: input.candidate.evidenceIds ?? [],
    domain: input.candidate.domain ?? null,
    scope: input.candidate.scope ?? null,
    candidateKind: input.candidate.candidateKind,
    trustLevel: input.candidate.trustLevel,
    riskLevel: input.candidate.riskLevel,
    expiresAt: input.candidate.expiresAt ?? null,
    sourceIds: input.candidate.sourceIds ?? [],
    structuredPayloadJson: input.candidate.structuredPayloadJson ?? null,
  });
}

/** 构建“定时任务连续失败”的流程改进候选，只生成 disabled skill draft。 */
function buildScheduleFailureCandidate(records: LongRunRecord[]): CreateMemoryCandidateInput | null {
  const first = records[0];
  if (!first) return null;
  const title = first.sourceTitle || first.sourceId;
  const errors = records
    .map((record) => compactText(record.error || record.resultSummary || "未知失败", 120))
    .filter(Boolean);
  const body = `自动任务「${title}」连续失败 ${records.length} 次：${errors.join("；")}。需要人工复核最近失败、任务配置和恢复策略，再决定是否恢复运行或沉淀成可审核的流程改进草稿。`;
  if (containsSecretLikeText(body)) return null;
  const reviewFingerprint = `awareness:schedule_job:failed:${first.sourceId}`;
  const draftBody = [
    `# ${title} 自动任务复盘草稿`,
    "",
    "## 触发原因",
    `连续失败 ${records.length} 次。`,
    "",
    "## 需要检查",
    "- 调度触发条件是否仍有效。",
    "- 模型、工具或权限是否过期。",
    "- 是否应该降低提醒频率或改成人工确认。",
    "- 是否已经处理最近失败，再恢复任务运行。",
    "",
    "## 证据",
    ...records.map((record) => `- ${record.id}: ${compactText(record.error || record.resultSummary || "无摘要", 160)}`),
    "",
  ].join("\n");
  return {
    type: "LongTermFactCandidate",
    title: "自动任务连续失败复盘",
    body,
    confidence: 0.68,
    evidenceIds: records.map((record) => record.id),
    domain: "workflow",
    scope: mapAwarenessScopeToMemoryScope(first.scope),
    candidateKind: "skill_draft",
    trustLevel: "low",
    riskLevel: "medium",
    sourceIds: records.map((record) => record.id),
    structuredPayloadJson: buildReviewPayload({
      target: "skillDraft",
      reviewFingerprint,
      source: "awareness_review",
      sourceKind: "schedule_job",
      name: `${title} 自动任务复盘`,
      description: "从 Awareness 连续失败模式生成的流程改进草稿，默认不启用。",
      body: draftBody,
      extra: {
        requiresManualRecovery: true,
        recoveryTargetKind: "schedule_job",
        recoveryTargetId: first.sourceId,
        failureCount: records.length,
        recommendedActions: ["inspect_last_failure", "check_configuration", "restore_when_fixed"],
        automationControlPath: `/time/jobs/${encodeURIComponent(first.sourceId)}`,
      },
    }),
  };
}

/** 构建“定时任务多次因休眠/错过触发被跳过”的流程调整候选，只进入收件箱等待用户复核。 */
function buildScheduleSkipMissedCandidate(records: LongRunRecord[]): CreateMemoryCandidateInput | null {
  const first = records[0];
  if (!first) return null;
  const title = first.sourceTitle || first.sourceId;
  const summaries = records
    .map((record) => compactText(record.resultSummary || record.error || "错过触发后跳过", 120))
    .filter(Boolean);
  const body = `自动任务「${title}」因错过触发策略连续跳过 ${records.length} 次：${summaries.join("；")}。建议复核 wakePolicy、触发时间、提醒频率和是否需要改成用户确认后再执行。`;
  if (containsSecretLikeText(body)) return null;
  const reviewFingerprint = `awareness:schedule_job:skip_missed:${first.sourceId}`;
  const draftBody = [
    `# ${title} 错过触发复盘草稿`,
    "",
    "## 触发原因",
    `该自动任务连续跳过 ${records.length} 次，说明当前触发时间或唤醒策略可能不适合用户真实使用节律。`,
    "",
    "## 需要检查",
    "- 是否应该调整 wakePolicy 的 graceMinutes。",
    "- 是否应该把自动执行改成 Today/Review 中的待确认动作。",
    "- 是否应该降低频率或换到用户更常打开应用的时间。",
    "",
    "## 证据",
    ...records.map((record) => `- ${record.id}: ${compactText(record.resultSummary || record.error || "无摘要", 160)}`),
    "",
  ].join("\n");
  return {
    type: "LongTermFactCandidate",
    title: "自动任务错过触发复盘",
    body,
    confidence: 0.62,
    evidenceIds: records.map((record) => record.id),
    domain: "workflow",
    scope: mapAwarenessScopeToMemoryScope(first.scope),
    candidateKind: "skill_draft",
    trustLevel: "low",
    riskLevel: "medium",
    sourceIds: records.map((record) => record.id),
    structuredPayloadJson: buildReviewPayload({
      target: "skillDraft",
      reviewFingerprint,
      source: "awareness_review",
      sourceKind: "schedule_job_skip_missed",
      name: `${title} 错过触发复盘`,
      description: "从定时任务多次错过触发并被跳过生成的流程调整草稿，默认不启用。",
      body: draftBody,
      extra: {
        requiresScheduleAdjustment: true,
        adjustmentTargetKind: "schedule_job",
        adjustmentTargetId: first.sourceId,
        skipCount: records.length,
        recommendedActions: ["inspect_skip_history", "adjust_wake_policy", "convert_to_manual_confirmation"],
        automationControlPath: `/time/jobs/${encodeURIComponent(first.sourceId)}`,
      },
    }),
  };
}

/** 构建“用户重复忽略同类值守信号”的运行偏好候选。 */
function buildDismissedSignalCandidate(signals: AwarenessSignal[]): CreateMemoryCandidateInput | null {
  const first = signals[0];
  if (!first) return null;
  const fingerprint = first.fingerprint;
  const body = `同类值守信号「${fingerprint}」被重复忽略 ${signals.length} 次。建议降低提醒频率、调整触达渠道，或生成明确的忽略规则候选。`;
  if (containsSecretLikeText(body)) return null;
  return {
    type: "LongTermFactCandidate",
    title: "重复忽略的值守信号",
    body,
    confidence: 0.62,
    evidenceIds: signals.map((signal) => signal.id),
    domain: "workflow",
    scope: mapAwarenessScopeToMemoryScope(first.scope),
    candidateKind: "remember",
    trustLevel: "low",
    riskLevel: "medium",
    sourceIds: signals.map((signal) => signal.id),
    structuredPayloadJson: buildReviewPayload({
      target: "awarenessIgnoreRule",
      reviewFingerprint: `awareness:signal:dismissed:${fingerprint}`,
      source: "awareness_review",
      sourceKind: first.sourceKind,
      body,
      extra: { signalFingerprint: fingerprint },
    }),
  };
}

/** 构建后台 heartbeat 复核候选；只进入 workflow 域低信任候选，防止污染用户/助手记忆。 */
function buildBackgroundSignalCandidate(signals: AwarenessSignal[]): CreateMemoryCandidateInput | null {
  const first = signals[0];
  if (!first) return null;
  const summaries = signals.map((signal) => compactText(signal.summary, 160)).filter(Boolean);
  const body = `后台值守来源「${first.fingerprint}」重复出现 ${signals.length} 次：${summaries.join("；")}。该内容来自后台/外部信号，只能作为低信任候选由用户复核。`;
  if (containsSecretLikeText(body)) return null;
  return {
    type: "LongTermFactCandidate",
    title: "后台值守内容复核",
    body,
    confidence: 0.52,
    evidenceIds: signals.map((signal) => signal.id),
    domain: "workflow",
    scope: mapAwarenessScopeToMemoryScope(first.scope),
    candidateKind: "remember",
    trustLevel: "low",
    riskLevel: "medium",
    sourceIds: signals.map((signal) => signal.id),
    structuredPayloadJson: buildReviewPayload({
      target: "backgroundSignalReview",
      reviewFingerprint: `awareness:background:${first.fingerprint}`,
      source: "awareness_review",
      sourceKind: "background_task",
      body,
    }),
  };
}

/** 从重复审批信号中保守推断可建议的长期授权动作，无法识别时只建议通知类授权。 */
function inferAllowedActionsFromApprovalSignals(signals: AwarenessSignal[]): string[] {
  const text = signals
    .map((signal) => `${signal.fingerprint} ${signal.summary} ${signal.recommendedAction ?? ""}`)
    .join(" ")
    .toLowerCase();
  if (/execute_schedule_job|schedule_job|定时|计划任务|自动运行|周复盘/.test(text)) {
    return ["execute_schedule_job"];
  }
  if (/trigger_workflow|workflow|工作流/.test(text)) {
    return ["trigger_workflow"];
  }
  if (/create_agent_task|agent_task|助手任务/.test(text)) {
    return ["create_agent_task"];
  }
  return ["notify_user"];
}

/** 构建长期授权候选；默认只作为高风险候选进入审批，不自动扩大权限。 */
function buildStandingOrderCandidate(signals: AwarenessSignal[]): CreateMemoryCandidateInput | null {
  const first = signals[0];
  if (!first) return null;
  const allowedActions = inferAllowedActionsFromApprovalSignals(signals);
  const body = `同类审批「${first.fingerprint}」已被重复确认 ${signals.length} 次。建议生成长期授权候选，由用户复核后再决定是否降低后续审批成本。`;
  if (containsSecretLikeText(body)) return null;
  return {
    type: "LongTermFactCandidate",
    title: "重复批准的长期授权候选",
    body,
    confidence: 0.58,
    evidenceIds: signals.map((signal) => signal.id),
    domain: "workflow",
    scope: mapAwarenessScopeToMemoryScope(first.scope),
    candidateKind: "standing_order",
    trustLevel: "low",
    riskLevel: "high",
    sourceIds: signals.map((signal) => signal.id),
    structuredPayloadJson: buildReviewPayload({
      target: "standingOrder",
      reviewFingerprint: `awareness:approval_pending:approved:${first.fingerprint}`,
      source: "awareness_review",
      sourceKind: "approval_pending",
      name: `允许重复审批动作：${compactText(first.title || first.fingerprint, 80)}`,
      body,
      extra: {
        kind: "standing_order",
        scope: first.scope,
        intent: body,
        allowedSignals: ["approval_pending"],
        allowedActions,
        approvalGate: "risk_based",
      },
    }),
  };
}

/** 构建助手卡住复盘候选，写入 assistant_self failureLessons 前必须经过用户审批。 */
function buildStuckAssistantCandidate(signals: AwarenessSignal[]): CreateMemoryCandidateInput | null {
  const first = signals[0];
  if (!first) return null;
  const occurrenceCount = countSignalOccurrences(signals);
  const summaries = signals.map((signal) => compactText(signal.summary, 180)).filter(Boolean);
  const body = `助手在「${first.fingerprint}」模式下重复卡住 ${occurrenceCount} 次：${summaries.join("；")}。建议沉淀为助手自我失败教训，后续遇到同类任务先调整解释顺序、拆分边界并主动复核用户关注点。`;
  if (containsSecretLikeText(body)) return null;
  return {
    type: "AssistantSelfMemoryCandidate",
    title: "助手卡住复盘候选",
    body,
    confidence: 0.64,
    evidenceIds: signals.map((signal) => signal.id),
    domain: "assistant_self",
    scope: mapAwarenessScopeToMemoryScope(first.scope),
    candidateKind: "remember",
    trustLevel: "low",
    riskLevel: "medium",
    sourceIds: signals.map((signal) => signal.id),
    structuredPayloadJson: buildReviewPayload({
      target: "assistantSelfMemory",
      reviewFingerprint: `awareness:session_stuck:${first.fingerprint}`,
      source: "awareness_review",
      sourceKind: "session_stuck",
      title: "重复卡住时先复盘解释顺序",
      body,
      extra: {
        listKey: "failureLessons",
        occurrenceCount,
      },
    }),
  };
}

/** 从 Awareness/LongRun 运行模式中生成待审批学习候选，不直接写长期记忆。 */
export function reviewAwarenessMemoryPatterns(input: AwarenessMemoryReviewInput): CreateMemoryCandidateInput[] {
  const candidates: CreateMemoryCandidateInput[] = [];
  const minScheduleFailureCount = input.minScheduleFailureCount ?? DEFAULT_MIN_SCHEDULE_FAILURE_COUNT;
  const minScheduleSkipMissedCount = input.minScheduleSkipMissedCount ?? DEFAULT_MIN_SCHEDULE_SKIP_MISSED_COUNT;
  const minDismissedSignalCount = input.minDismissedSignalCount ?? DEFAULT_MIN_DISMISSED_SIGNAL_COUNT;
  const minBackgroundSignalCount = input.minBackgroundSignalCount ?? DEFAULT_MIN_BACKGROUND_SIGNAL_COUNT;
  const minApprovedSignalCount = input.minApprovedSignalCount ?? DEFAULT_MIN_APPROVED_SIGNAL_COUNT;
  const minStuckSignalCount = input.minStuckSignalCount ?? DEFAULT_MIN_STUCK_SIGNAL_COUNT;

  const failedScheduleRecords = (input.ledgerRecords ?? [])
    .filter((record) => record.kind === "schedule_job" && record.status === "failed");
  for (const records of groupBy(failedScheduleRecords, (record) => record.sourceId).values()) {
    if (records.length < minScheduleFailureCount) continue;
    const candidate = buildScheduleFailureCandidate(records);
    if (candidate) candidates.push(candidate);
  }

  const skippedScheduleRecords = (input.ledgerRecords ?? [])
    .filter((record) =>
      record.kind === "schedule_job" &&
      record.status === "cancelled" &&
      /skip_missed|错过触发策略/.test(`${record.resultSummary ?? ""} ${record.error ?? ""}`),
    );
  for (const records of groupBy(skippedScheduleRecords, (record) => record.sourceId).values()) {
    if (records.length < minScheduleSkipMissedCount) continue;
    const candidate = buildScheduleSkipMissedCandidate(records);
    if (candidate) candidates.push(candidate);
  }

  const dismissedSignals = (input.signals ?? []).filter((signal) => signal.status === "dismissed");
  for (const signals of groupBy(dismissedSignals, (signal) => signal.fingerprint).values()) {
    if (signals.length < minDismissedSignalCount) continue;
    const candidate = buildDismissedSignalCandidate(signals);
    if (candidate) candidates.push(candidate);
  }

  const backgroundSignals = (input.signals ?? []).filter((signal) => signal.sourceKind === "background_task");
  for (const signals of groupBy(backgroundSignals, (signal) => signal.fingerprint).values()) {
    if (signals.length < minBackgroundSignalCount) continue;
    const candidate = buildBackgroundSignalCandidate(signals);
    if (candidate) candidates.push(candidate);
  }

  const approvedSignals = (input.signals ?? []).filter((signal) => (
    signal.sourceKind === "approval_pending" &&
    (signal.status === "acknowledged" || signal.status === "resolved")
  ));
  for (const signals of groupBy(approvedSignals, (signal) => signal.fingerprint).values()) {
    if (signals.length < minApprovedSignalCount) continue;
    const candidate = buildStandingOrderCandidate(signals);
    if (candidate) candidates.push(candidate);
  }

  const stuckSignals = (input.signals ?? []).filter((signal) => signal.sourceKind === "session_stuck");
  for (const signals of groupBy(stuckSignals, (signal) => `${signal.fingerprint}:${signalScopeGroupKey(signal)}`).values()) {
    if (countSignalOccurrences(signals) < minStuckSignalCount) continue;
    const candidate = buildStuckAssistantCandidate(signals);
    if (candidate) candidates.push(candidate);
  }

  console.info("[memory-review] 已完成 Awareness 学习候选模式分析", {
    signalCount: input.signals?.length ?? 0,
    ledgerRecordCount: input.ledgerRecords?.length ?? 0,
    candidateCount: candidates.length,
  });
  return candidates.slice(0, 5);
}

/** 将 Awareness 学习候选写入 MemoryVault 候选收件箱，绝不执行 apply。 */
export async function persistAwarenessMemoryReview(
  input: PersistAwarenessMemoryReviewInput,
): Promise<PersistAwarenessMemoryReviewResult> {
  const candidates = reviewAwarenessMemoryPatterns(input);
  const shouldUseFallbackScan = !input.memoryVault.findCandidateByReviewFingerprint ||
    !input.memoryVault.countPendingAwarenessReviewCandidates ||
    !input.memoryVault.countAwarenessReviewCandidatesCreatedSince;
  const existing = shouldUseFallbackScan
    ? await input.memoryVault.listCandidates()
    : [];
  const maxPendingBacklog = input.maxPendingReviewBacklog ?? DEFAULT_MAX_PENDING_REVIEW_BACKLOG;
  const maxDailyCreates = input.maxDailyAwarenessReviewCreates ?? DEFAULT_MAX_DAILY_AWARENESS_REVIEW_CREATES;
  const dailyWindowStart = resolveAwarenessReviewDailyWindowStart(input.reviewNow);
  let pendingReviewBacklog = input.memoryVault.countPendingAwarenessReviewCandidates
    ? await input.memoryVault.countPendingAwarenessReviewCandidates()
    : existing.filter(isPendingAwarenessReviewCandidate).length;
  let dailyCreatedCount = input.memoryVault.countAwarenessReviewCandidatesCreatedSince
    ? await input.memoryVault.countAwarenessReviewCandidatesCreatedSince(dailyWindowStart)
    : existing.filter((candidate) => isAwarenessReviewCandidateCreatedSince(candidate, dailyWindowStart)).length;
  const existingByFingerprint = new Map<string, MemoryCandidate>();
  for (const candidate of existing) {
    const fingerprint = readReviewFingerprint(candidate);
    if (fingerprint && !existingByFingerprint.has(fingerprint)) {
      existingByFingerprint.set(fingerprint, candidate);
    }
  }
  const created: MemoryCandidate[] = [];
  const updated: MemoryCandidate[] = [];
  const skipped: string[] = [];

  for (const candidate of candidates) {
    const fingerprint = readReviewFingerprint({ structuredPayloadJson: candidate.structuredPayloadJson ?? null });
    let existingCandidate = fingerprint ? existingByFingerprint.get(fingerprint) : undefined;
    if (!existingCandidate && fingerprint && input.memoryVault.findCandidateByReviewFingerprint) {
      existingCandidate = await input.memoryVault.findCandidateByReviewFingerprint(fingerprint) ?? undefined;
      if (existingCandidate) {
        existingByFingerprint.set(fingerprint, existingCandidate);
      }
    }
    if (fingerprint && existingCandidate) {
      const refreshed = await refreshExistingReviewCandidate({
        memoryVault: input.memoryVault,
        existing: existingCandidate,
        candidate,
      });
      if (refreshed) {
        updated.push(refreshed);
        existingByFingerprint.set(fingerprint, refreshed);
      } else {
        skipped.push(fingerprint);
      }
      continue;
    }
    if (dailyCreatedCount >= maxDailyCreates) {
      const skippedFingerprint = fingerprint ?? candidate.title;
      skipped.push(skippedFingerprint);
      console.info("[memory-review] Awareness 学习候选每日新增预算已满，跳过新候选", {
        fingerprint: skippedFingerprint,
        dailyCreatedCount,
        maxDailyCreates,
        dailyWindowStart,
      });
      continue;
    }
    if (pendingReviewBacklog >= maxPendingBacklog) {
      const skippedFingerprint = fingerprint ?? candidate.title;
      skipped.push(skippedFingerprint);
      console.info("[memory-review] Awareness 学习候选积压已满，跳过新候选", {
        fingerprint: skippedFingerprint,
        pendingReviewBacklog,
        maxPendingBacklog,
      });
      continue;
    }
    const item = await input.memoryVault.createCandidate(candidate);
    created.push(item);
    if (fingerprint) existingByFingerprint.set(fingerprint, item);
    pendingReviewBacklog += 1;
    dailyCreatedCount += 1;
  }

  console.info("[memory-review] 已写入 Awareness 学习候选收件箱", {
    createdCount: created.length,
    updatedCount: updated.length,
    skippedCount: skipped.length,
  });
  return { created, updated, skipped };
}
