import type {
  AgentTask,
  AwarenessSignal,
  AwarenessSnapshot,
  LongRunRecord,
  MemoryCandidate,
  MemoryCandidateListResponse,
  PersonalAssistantActionState,
  PersonalAssistantActionItem,
  PersonalAssistantActionPriority,
  PersonalAssistantAggregate,
  TodayBrief,
  TodayBriefItem,
} from "@shared/contracts";
import { isoToDateKey } from "@shared/time/local-time";

export type PersonalAssistantAggregateServiceDeps = {
  now?: () => Date;
  timeApplication: {
    getTodayBrief: () => Promise<TodayBrief>;
  };
  awarenessRuntime?: {
    getSnapshot: () => Promise<AwarenessSnapshot>;
  };
  memoryVault?: {
    listCandidatePage: (input: { statuses: ["pending"]; limit: number; cursor?: string }) => Promise<MemoryCandidateListResponse>;
  };
  actionStateStore?: {
    listActionStates: () => Promise<PersonalAssistantActionState[]>;
  };
  listAgentTasks?: () => Promise<AgentTask[]>;
  maxActionItems?: number;
  learningCandidatePageLimit?: number;
  maxLearningCandidateScan?: number;
};

type LearningCandidateScanResult = {
  items: MemoryCandidate[];
  hasMore: boolean;
};

type RankedActionItem = PersonalAssistantActionItem & {
  rank: number;
};

const DEFAULT_MAX_ACTION_ITEMS = 12;
const DEFAULT_LEARNING_CANDIDATE_PAGE_LIMIT = 20;
const DEFAULT_MAX_LEARNING_CANDIDATE_SCAN = 100;

const PRIORITY_WEIGHT: Record<PersonalAssistantActionPriority, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

/** 构造跨来源相关键，当前先用 schedule job 降噪同一自动化故障的多重投影。 */
function buildScheduleJobCorrelationKey(jobId: string): string {
  return `schedule_job:${jobId}`;
}

/** 判断未知值是否是普通对象，用于安全解析结构化候选内容。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

/** 解析候选记忆的结构化 JSON，坏数据只降级为普通候选。 */
function parseCandidatePayload(candidate: MemoryCandidate): Record<string, unknown> | null {
  if (!candidate.structuredPayloadJson) return null;
  try {
    const parsed = JSON.parse(candidate.structuredPayloadJson);
    return isRecord(parsed) ? parsed : null;
  } catch (error) {
    console.warn("[personal-assistant-aggregate] 候选结构化内容解析失败，降级为普通学习项", {
      candidateId: candidate.id,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/** 从 payload 或 extra 兼容字段中读取字符串值。 */
function readStringField(payload: Record<string, unknown>, extra: Record<string, unknown>, key: string): string | undefined {
  const value = typeof payload[key] === "string" ? payload[key] : extra[key];
  return typeof value === "string" ? value : undefined;
}

/** 只接受本地定时任务详情路径，避免候选记忆把用户带到任意路由。 */
function resolveSafeAutomationRoute(payload: Record<string, unknown>, extra: Record<string, unknown>): string | null {
  const route = readStringField(payload, extra, "automationControlPath");
  return route?.startsWith("/time/jobs/") ? route : null;
}

/** 从本地定时任务详情路由提取 jobId，用于把恢复候选和信号折叠成同一行动项。 */
function resolveScheduleJobIdFromRoute(route: string | null): string | null {
  if (!route?.startsWith("/time/jobs/")) return null;
  const rawJobId = route.slice("/time/jobs/".length);
  if (!rawJobId) return null;
  try {
    return decodeURIComponent(rawJobId);
  } catch {
    return rawJobId;
  }
}

/** 判断学习候选是否是需要人工恢复的定时任务候选。 */
function resolveManualRecoveryRoute(candidate: MemoryCandidate): string | null {
  const payload = parseCandidatePayload(candidate);
  if (!payload) return null;
  const extra = isRecord(payload.extra) ? payload.extra : {};
  const requiresManualRecovery = payload.requiresManualRecovery === true || extra.requiresManualRecovery === true;
  const sourceKind = readStringField(payload, extra, "sourceKind");
  const recoveryTargetKind = readStringField(payload, extra, "recoveryTargetKind");
  if (!requiresManualRecovery || (sourceKind !== "schedule_job" && recoveryTargetKind !== "schedule_job")) {
    return null;
  }
  return resolveSafeAutomationRoute(payload, extra);
}

/** 将 TodayBrief 条目映射成人可以直接处理的队列项。 */
function fromTodayBriefItem(item: TodayBriefItem, generatedAt: string, timezone: string): RankedActionItem {
  const occurrenceKey = isoToDateKey(item.startsAt ?? generatedAt, timezone);
  return {
    id: `today:${item.id}`,
    sourceKind: "today_brief",
    sourceId: item.id,
    occurrenceKey,
    priority: "medium",
    title: item.title,
    summary: item.summary,
    nextAction: {
      kind: "open_route",
      route: item.kind === "schedule_job" ? `/time/jobs/${item.id}` : "/time",
    },
    ...(item.kind === "schedule_job" ? { correlationKey: buildScheduleJobCorrelationKey(item.id) } : {}),
    evidenceIds: [],
    createdAt: item.startsAt ?? generatedAt,
    rank: 50,
  };
}

/** 将活跃值守信号映射成人类优先级，critical 要排在普通学习项之前。 */
function fromAwarenessSignal(signal: AwarenessSignal): RankedActionItem {
  const priority: PersonalAssistantActionPriority = signal.severity === "critical"
    ? "critical"
    : signal.severity === "warning"
      ? "high"
      : "medium";
  return {
    id: `awareness-signal:${signal.id}`,
    sourceKind: "awareness_signal",
    sourceId: signal.id,
    priority,
    title: signal.title?.trim() || signal.summary,
    summary: signal.recommendedAction ?? signal.summary,
    nextAction: {
      kind: "open_route",
      route: signal.sourceKind === "schedule_job" ? `/time/jobs/${signal.sourceId}` : "/today",
    },
    ...(signal.sourceKind === "schedule_job" ? { correlationKey: buildScheduleJobCorrelationKey(signal.sourceId) } : {}),
    evidenceIds: [signal.fingerprint, signal.relatedLedgerRecordId].filter((item): item is string => Boolean(item)),
    createdAt: signal.firstSeenAt ?? signal.createdAt,
    updatedAt: signal.updatedAt,
    rank: signal.severity === "critical" ? 100 : 80,
  };
}

/** 将已送达 Today 的值守账本保留为补看项，避免通知事件消失后用户找不到。 */
function fromAwarenessLedger(record: LongRunRecord, ledgerCorrelationKeys: Map<string, string>): RankedActionItem {
  const correlationKey = resolveLedgerCorrelationKey(record, ledgerCorrelationKeys);
  return {
    id: `awareness-ledger:${record.id}`,
    sourceKind: "awareness_ledger",
    sourceId: record.id,
    ...(correlationKey ? { correlationKey } : {}),
    priority: record.status === "failed" ? "high" : "medium",
    title: record.sourceTitle?.trim() || record.sourceId,
    summary: record.error ?? record.resultSummary,
    nextAction: {
      kind: "open_route",
      route: record.kind === "schedule_job" ? `/time/jobs/${record.sourceId}` : "/today",
    },
    evidenceIds: [record.sourceId],
    createdAt: record.finishedAt ?? record.startedAt,
    updatedAt: record.updatedAt,
    rank: record.status === "failed" ? 70 : 45,
  };
}

/** 解析账本记录对应的底层问题相关键，active signal 消失后也能继续按定时任务降噪。 */
function resolveLedgerCorrelationKey(record: LongRunRecord, ledgerCorrelationKeys: Map<string, string>): string | undefined {
  const activeSignalCorrelationKey = ledgerCorrelationKeys.get(record.id);
  if (activeSignalCorrelationKey) return activeSignalCorrelationKey;
  if (record.kind === "schedule_job") return buildScheduleJobCorrelationKey(record.sourceId);
  return undefined;
}

/** 将学习候选映射为审批入口；人工恢复候选会直接指向失败定时任务。 */
function fromLearningCandidate(candidate: MemoryCandidate): RankedActionItem {
  const manualRecoveryRoute = resolveManualRecoveryRoute(candidate);
  const scheduleJobId = resolveScheduleJobIdFromRoute(manualRecoveryRoute);
  return {
    id: `learning-candidate:${candidate.id}`,
    sourceKind: "learning_candidate",
    sourceId: candidate.id,
    ...(scheduleJobId ? { correlationKey: buildScheduleJobCorrelationKey(scheduleJobId) } : {}),
    priority: manualRecoveryRoute ? "critical" : "low",
    title: candidate.title,
    summary: candidate.body,
    nextAction: {
      kind: "open_route",
      route: manualRecoveryRoute ?? "/learning-inbox",
    },
    evidenceIds: candidate.evidenceIds,
    createdAt: candidate.createdAt,
    updatedAt: candidate.updatedAt,
    rank: manualRecoveryRoute ? 95 : 20,
  };
}

/** 将失败或等用户输入的子 Agent 任务映射为 Today 待处理项。 */
function fromAgentTask(task: AgentTask): RankedActionItem {
  return {
    id: `agent-task:${task.id}`,
    sourceKind: "agent_task",
    sourceId: task.id,
    priority: task.status === "waiting_user" ? "high" : "medium",
    title: task.title,
    summary: task.error ?? task.resultSummary ?? task.instruction,
    nextAction: { kind: "open_route", route: "/today" },
    evidenceIds: [task.sourceSessionId, task.sourceMessageId].filter((item): item is string => Boolean(item)),
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    rank: task.status === "waiting_user" ? 75 : 65,
  };
}

/** 按优先级、人工排序权重和更新时间排序，保证紧急事项不会被普通候选挤掉。 */
function sortActionItems(items: RankedActionItem[]): RankedActionItem[] {
  return [...items].sort((left, right) => {
    const priorityDelta = PRIORITY_WEIGHT[left.priority] - PRIORITY_WEIGHT[right.priority];
    if (priorityDelta !== 0) return priorityDelta;
    if (left.rank !== right.rank) return right.rank - left.rank;
    return (right.updatedAt ?? right.createdAt).localeCompare(left.updatedAt ?? left.createdAt);
  });
}

/** 去重同源队列项，避免同一子系统重复上报时 Today 出现重复卡片。 */
function dedupeActionItems(items: RankedActionItem[]): RankedActionItem[] {
  const seen = new Set<string>();
  const deduped: RankedActionItem[] = [];
  for (const item of items) {
    const key = `${item.sourceKind}:${item.sourceId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }
  return deduped;
}

/** 按跨来源相关键折叠行动项，保留排序后的主行动项，避免同一问题刷多张卡片。 */
function dedupeCorrelatedActionItems(items: RankedActionItem[]): { items: RankedActionItem[]; dedupedCount: number } {
  const seen = new Set<string>();
  const deduped: RankedActionItem[] = [];
  let dedupedCount = 0;
  for (const item of items) {
    const key = item.correlationKey ?? `${item.sourceKind}:${item.sourceId}`;
    if (seen.has(key)) {
      dedupedCount += 1;
      continue;
    }
    seen.add(key);
    deduped.push(item);
  }
  if (dedupedCount > 0) {
    console.info("[personal-assistant-aggregate] 已按相关键折叠重复行动项", {
      dedupedCount,
      retainedCount: deduped.length,
    });
  }
  return { items: deduped, dedupedCount };
}

/** 从活跃值守信号建立 ledger 到底层问题的相关键映射。 */
function buildLedgerCorrelationKeyMap(signals: AwarenessSignal[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const signal of signals) {
    if (signal.sourceKind !== "schedule_job" || !signal.relatedLedgerRecordId) continue;
    map.set(signal.relatedLedgerRecordId, buildScheduleJobCorrelationKey(signal.sourceId));
  }
  return map;
}

/** 判断长运行账本记录是否应该作为 Today 补看来源进入个人助手聚合。 */
function isDeliveredLedgerActionRecord(record: LongRunRecord): boolean {
  return (record.kind === "awareness_routine" || record.kind === "schedule_job") &&
    record.deliveryStatus === "delivered" &&
    record.deliveryTarget !== "silent";
}

/** 判断用户处理状态是否对应当前行动项的同一次来源发生。 */
function isSameActionOccurrence(item: RankedActionItem, state: PersonalAssistantActionState): boolean {
  if (state.correlationKey && item.correlationKey) {
    if (state.correlationKey !== item.correlationKey) return false;
    if (state.occurrenceKey || item.occurrenceKey) {
      return Boolean(state.occurrenceKey && item.occurrenceKey && state.occurrenceKey === item.occurrenceKey);
    }
    return true;
  }
  if (state.sourceKind && state.sourceId) {
    if (state.sourceKind !== item.sourceKind || state.sourceId !== item.sourceId) return false;
    if (state.occurrenceKey) return state.occurrenceKey === item.occurrenceKey;
    return !item.occurrenceKey;
  }
  return state.actionItemId === item.id;
}

/** 判断行动项状态是否仍在隐藏窗口内，过期 snooze 会重新回到 Today 队列。 */
function isActionItemHiddenByState(item: RankedActionItem, state: PersonalAssistantActionState, generatedAt: string): boolean {
  if (!isSameActionOccurrence(item, state)) return false;
  if (state.status === "dismissed" || state.status === "resolved") return true;
  if (state.status !== "snoozed") return false;
  if (!state.snoozedUntil) return false;
  const snoozedUntilMs = Date.parse(state.snoozedUntil);
  const generatedAtMs = Date.parse(generatedAt);
  if (!Number.isFinite(snoozedUntilMs) || !Number.isFinite(generatedAtMs)) {
    console.warn("[personal-assistant-aggregate] 行动项稍后提醒时间无效，忽略隐藏状态", {
      actionItemId: item.id,
      snoozedUntil: state.snoozedUntil,
    });
    return false;
  }
  return snoozedUntilMs > generatedAtMs;
}

/** 应用用户处理状态，避免已忽略或稍后处理的行动项反复刷屏。 */
function applyActionStates(
  items: RankedActionItem[],
  states: PersonalAssistantActionState[],
  generatedAt: string,
): { items: RankedActionItem[]; hiddenCount: number } {
  if (states.length === 0) {
    return { items, hiddenCount: 0 };
  }
  const visibleItems = items.filter((item) => !states.some((state) => isActionItemHiddenByState(item, state, generatedAt)));
  const hiddenCount = items.length - visibleItems.length;
  if (hiddenCount > 0) {
    console.info("[personal-assistant-aggregate] 已按用户处理状态隐藏行动项", {
      hiddenCount,
      totalCount: items.length,
    });
  }
  return { items: visibleItems, hiddenCount };
}

/** 分页扫描待审批学习候选，使用硬上限防止自我学习入口撑爆 Today 和后续模型上下文。 */
async function loadPendingLearningCandidates(
  deps: PersonalAssistantAggregateServiceDeps,
  limits: { learningCandidatePageLimit: number; maxLearningCandidateScan: number },
): Promise<LearningCandidateScanResult> {
  if (!deps.memoryVault) {
    console.info("[personal-assistant-aggregate] 未配置记忆库，跳过学习候选聚合");
    return { items: [], hasMore: false };
  }

  const items: MemoryCandidate[] = [];
  const seenIds = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  let hasMore = false;

  while (items.length < limits.maxLearningCandidateScan) {
    const pageInput = {
      statuses: ["pending"] as ["pending"],
      limit: limits.learningCandidatePageLimit,
      ...(cursor ? { cursor } : {}),
    };
    const page = await deps.memoryVault.listCandidatePage(pageInput);
    for (const candidate of page.items) {
      if (items.length >= limits.maxLearningCandidateScan) {
        hasMore = true;
        break;
      }
      if (seenIds.has(candidate.id)) continue;
      seenIds.add(candidate.id);
      items.push(candidate);
    }

    const nextCursor = page.nextCursor ?? undefined;
    hasMore = Boolean(page.hasMore && nextCursor);
    if (!hasMore || !nextCursor || seenCursors.has(nextCursor) || items.length >= limits.maxLearningCandidateScan) {
      break;
    }
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }

  console.info("[personal-assistant-aggregate] 已扫描学习候选", {
    scannedCount: items.length,
    hasMore,
    pageLimit: limits.learningCandidatePageLimit,
    maxScan: limits.maxLearningCandidateScan,
  });
  return { items, hasMore };
}

/** 过滤真正需要用户回看的子 Agent 任务，成功或取消的任务不进入 Today 队列。 */
async function loadBlockedAgentTasks(deps: PersonalAssistantAggregateServiceDeps): Promise<AgentTask[]> {
  if (!deps.listAgentTasks) {
    console.info("[personal-assistant-aggregate] 未配置 AgentTask 读取器，跳过子任务聚合");
    return [];
  }
  const tasks = await deps.listAgentTasks();
  const blocked = tasks.filter((task) => task.status === "failed" || task.status === "waiting_user");
  console.info("[personal-assistant-aggregate] 已聚合子 Agent 待处理任务", {
    totalCount: tasks.length,
    blockedCount: blocked.length,
  });
  return blocked;
}

export type PersonalAssistantAggregateService = ReturnType<typeof createPersonalAssistantAggregateService>;

/** 创建个人助手聚合服务，把分散子系统转换成 Today 可消费的统一行动队列。 */
export function createPersonalAssistantAggregateService(deps: PersonalAssistantAggregateServiceDeps) {
  const now = deps.now ?? (() => new Date());
  const limits = {
    maxActionItems: Math.max(1, Math.trunc(deps.maxActionItems ?? DEFAULT_MAX_ACTION_ITEMS)),
    learningCandidatePageLimit: Math.max(1, Math.trunc(deps.learningCandidatePageLimit ?? DEFAULT_LEARNING_CANDIDATE_PAGE_LIMIT)),
    maxLearningCandidateScan: Math.max(1, Math.trunc(deps.maxLearningCandidateScan ?? DEFAULT_MAX_LEARNING_CANDIDATE_SCAN)),
  };

  return {
    /**
     * 构建 Today 聚合快照；该方法只输出有上限的行动队列，完整源数据仍留在各自子系统中。
     */
    async getTodayAggregate(): Promise<PersonalAssistantAggregate> {
      const generatedAt = now().toISOString();
      console.info("[personal-assistant-aggregate] 开始构建 Today 行动队列", { generatedAt, limits });
      const [todayBrief, awarenessSnapshot, learningScan, blockedAgentTasks, actionStates] = await Promise.all([
        deps.timeApplication.getTodayBrief(),
        deps.awarenessRuntime?.getSnapshot() ?? Promise.resolve(null),
        loadPendingLearningCandidates(deps, limits),
        loadBlockedAgentTasks(deps),
        deps.actionStateStore?.listActionStates() ?? Promise.resolve([]),
      ]);

      const activeSignals = (awarenessSnapshot?.activeSignals ?? []).filter((signal) => signal.status === "active");
      const deliveredLedger = (awarenessSnapshot?.recentLedgerEntries ?? []).filter(isDeliveredLedgerActionRecord);
      const ledgerCorrelationKeys = buildLedgerCorrelationKeyMap(activeSignals);
      const allItems = dedupeActionItems([
        ...todayBrief.items.map((item) => fromTodayBriefItem(item, generatedAt, todayBrief.timezone)),
        ...activeSignals.map(fromAwarenessSignal),
        ...deliveredLedger.map((record) => fromAwarenessLedger(record, ledgerCorrelationKeys)),
        ...learningScan.items.map(fromLearningCandidate),
        ...blockedAgentTasks.map(fromAgentTask),
      ]);
      const correlatedItems = dedupeCorrelatedActionItems(sortActionItems(allItems));
      const stateFiltered = applyActionStates(correlatedItems.items, actionStates, generatedAt);
      const visibleSourceItems = stateFiltered.items;
      const visibleItems = visibleSourceItems.slice(0, limits.maxActionItems);
      const truncated = visibleSourceItems.length > visibleItems.length || learningScan.hasMore;

      console.info("[personal-assistant-aggregate] Today 行动队列构建完成", {
        totalActionCount: correlatedItems.items.length,
        correlatedDedupedCount: correlatedItems.dedupedCount,
        stateHiddenCount: stateFiltered.hiddenCount,
        visibleActionCount: visibleItems.length,
        truncated,
        learningCandidatesScanned: learningScan.items.length,
      });
      return {
        generatedAt,
        timezone: todayBrief.timezone,
        actionItems: visibleItems.map(({ rank: _rank, ...item }) => item),
        sourceCounts: {
          todayBrief: todayBrief.items.length,
          awarenessSignals: activeSignals.length,
          awarenessLedger: deliveredLedger.length,
          learningCandidates: learningScan.items.length,
          agentTasks: blockedAgentTasks.length,
        },
        limits,
        diagnostics: {
          truncated,
          learningCandidatesScanned: learningScan.items.length,
          learningCandidateHasMore: learningScan.hasMore,
          hiddenActionItems: stateFiltered.hiddenCount,
        },
      };
    },
  };
}
