import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, BellRing, Bot, Brain, CheckCircle2, Clock3, Inbox, ListChecks } from "lucide-react";
import { useNavigate } from "react-router-dom";

import type {
  AgentTask,
  ExecutionRun,
  LongRunRecord,
  MemoryCandidate,
  MemoryDomain,
  PersonalAssistantActionItem,
  PersonalAssistantActionSourceSnapshot,
  PersonalAssistantUpdateActionStateInput,
  ScheduleJob,
  SiliconPerson,
  SiliconPersonAssistantSelfMemoryEntry,
} from "@shared/contracts";

import TodayBriefPanel from "../components/time/TodayBriefPanel";
import AwarenessCatchUp from "../components/time/AwarenessCatchUp";
import LongRunActionRows from "../components/time/LongRunActionRows";
import { useWorkspaceStore } from "../stores/workspace";
import { resolveScheduleJobCandidateMeta } from "../utils/memory-candidate-recovery";

type AssistantMemoryReview = {
  person: SiliconPerson;
  serviceLessons: SiliconPersonAssistantSelfMemoryEntry[];
  failureLessons: SiliconPersonAssistantSelfMemoryEntry[];
  operatingPreferences: SiliconPersonAssistantSelfMemoryEntry[];
  skillDraftCount: number;
};

const TODAY_LEARNING_CANDIDATE_PAGE_LIMIT = 20;
const TODAY_LEARNING_CANDIDATE_MAX_SCAN = 100;
const TODAY_VISIBLE_LEARNING_LIMIT = 5;
const TODAY_VISIBLE_SCHEDULE_ADJUSTMENT_LIMIT = 1;
const TODAY_ACTION_SNOOZE_HOURS = 2;
const EMPTY_AGGREGATE_ACTION_ITEMS: PersonalAssistantActionItem[] = [];

type ClassifiedTodayLearningCandidate = {
  candidate: MemoryCandidate;
  scheduleJobMeta: ReturnType<typeof resolveScheduleJobCandidateMeta>;
};

type TodayAwarenessSnapshot = {
  activeSignals?: Array<{ status: string }>;
  recentLedgerEntries?: Array<{ id: string; kind: string; deliveryStatus: string; deliveryTarget?: string }>;
};

/** 构造长运行来源键，让 Today 能识别已经由统一后台控制面承接的事项。 */
function buildLongRunSourceKey(input: Pick<LongRunRecord, "kind" | "sourceId">): string {
  return `${input.kind}:${input.sourceId}`;
}

const ACTION_SOURCE_LABELS: Record<PersonalAssistantActionItem["sourceKind"], string> = {
  today_brief: "今日事项",
  awareness_signal: "值守信号",
  awareness_ledger: "值守补看",
  learning_candidate: "学习候选",
  agent_task: "Agent Task",
};

const ACTION_PRIORITY_LABELS: Record<PersonalAssistantActionItem["priority"], string> = {
  critical: "紧急",
  high: "高",
  medium: "中",
  low: "低",
};

/** 根据聚合行动项优先级返回状态点样式。 */
function aggregatePriorityDotClass(priority: PersonalAssistantActionItem["priority"]): string {
  if (priority === "critical" || priority === "high") return "status-dot status-dot--red";
  if (priority === "medium") return "status-dot status-dot--yellow";
  return "status-dot status-dot--green";
}

/** 构造行动项状态更新的公共定位字段，确保 occurrenceKey 不会丢失。 */
function buildAggregateActionStateTarget(item: PersonalAssistantActionItem) {
  return {
    actionItemId: item.id,
    sourceKind: item.sourceKind,
    sourceId: item.sourceId,
    ...(item.correlationKey ? { correlationKey: item.correlationKey } : {}),
    ...(item.occurrenceKey ? { occurrenceKey: item.occurrenceKey } : {}),
    sourceSnapshot: buildAggregateActionSourceSnapshot(item),
  };
}

type RecentAggregateAction = ReturnType<typeof buildAggregateActionStateTarget> & {
  title: string;
};

/** 保存用户处理时看到的行动项快照，方便后续审计为什么隐藏或完成了该项。 */
function buildAggregateActionSourceSnapshot(item: PersonalAssistantActionItem): PersonalAssistantActionSourceSnapshot {
  return {
    title: item.title,
    ...(item.summary ? { summary: item.summary } : {}),
    priority: item.priority,
    nextAction: item.nextAction,
    evidenceIds: item.evidenceIds,
    createdAt: item.createdAt,
    ...(item.updatedAt ? { updatedAt: item.updatedAt } : {}),
  };
}

/** 计算 Today 行动项默认稍后时间，失败时回退到当前时间，避免写入无效状态。 */
function buildDefaultSnoozedUntil(generatedAt?: string): string {
  const generatedAtMs = generatedAt ? Date.parse(generatedAt) : Number.NaN;
  const baseMs = Number.isFinite(generatedAtMs)
    ? Math.max(Date.now(), generatedAtMs)
    : Date.now();
  return new Date(baseMs + TODAY_ACTION_SNOOZE_HOURS * 60 * 60 * 1_000).toISOString();
}

/** 将记忆 domain 转成今日复盘里可扫描的中文主体标签。 */
function memoryDomainLabel(domain?: MemoryDomain | null): string {
  const labels: Record<MemoryDomain, string> = {
    session: "会话",
    user: "用户",
    assistant_self: "助手",
    project: "项目",
    workflow: "流程",
  };
  return domain ? labels[domain] : "未分域";
}

/** 判断助手自我记忆条目是否仍应出现在今日复盘中。 */
function isVisibleAssistantMemoryEntry(entry: SiliconPersonAssistantSelfMemoryEntry): boolean {
  return entry.status !== "deleted" && entry.status !== "archived";
}

/** 汇总所有助手的自我记忆，让用户不用进入每个助手才能发现服务教训。 */
function buildAssistantMemoryReviews(siliconPersons: SiliconPerson[]): AssistantMemoryReview[] {
  return siliconPersons
    .map((person) => {
      const memory = person.assistantSelfMemory;
      const serviceLessons = (memory?.serviceLessons ?? []).filter(isVisibleAssistantMemoryEntry);
      const failureLessons = (memory?.failureLessons ?? []).filter(isVisibleAssistantMemoryEntry);
      const operatingPreferences = (memory?.operatingPreferences ?? []).filter(isVisibleAssistantMemoryEntry);
      return {
        person,
        serviceLessons,
        failureLessons,
        operatingPreferences,
        skillDraftCount: memory?.skillDraftIds?.length ?? 0,
      };
    })
    .filter((review) =>
      review.serviceLessons.length > 0 ||
      review.failureLessons.length > 0 ||
      review.operatingPreferences.length > 0 ||
      review.skillDraftCount > 0,
    );
}

/** 按 jobId 读取定时任务名称，让失败运行不只显示内部 id。 */
function findScheduleJobTitle(scheduleJobs: ScheduleJob[], run: ExecutionRun): string {
  return scheduleJobs.find((job) => job.id === run.jobId)?.title ?? run.jobId;
}

/** 判断 AgentTask 是否需要用户今天回看。 */
function isBlockedAgentTask(task: AgentTask): boolean {
  return task.status === "failed" || task.status === "waiting_user";
}

/** 统计 Today 首屏应该算作待处理的值守补看项，避免有值守通知时仍显示空状态。 */
function countAwarenessReviewItems(time: { awarenessSnapshot: Record<string, unknown> | null; awarenessDeliveries: Record<string, unknown>[] }): number {
  const snapshot = time.awarenessSnapshot as TodayAwarenessSnapshot | null;
  const activeSignalCount = (snapshot?.activeSignals ?? []).filter((signal) => signal.status === "active").length;
  const deliveredLedgerIds = new Set(
    time.awarenessDeliveries
      .map((delivery) => typeof delivery.ledgerRecordId === "string" ? delivery.ledgerRecordId : null)
      .filter(Boolean),
  );
  const persistedLedgerCount = (snapshot?.recentLedgerEntries ?? [])
    .filter((entry) => isTodayVisibleLedgerEntry(entry) && !deliveredLedgerIds.has(entry.id))
    .length;
  return activeSignalCount + time.awarenessDeliveries.length + persistedLedgerCount;
}

/** 判断值守账本记录是否应该在 Today legacy 补看入口中计数。 */
function isTodayVisibleLedgerEntry(entry: { kind: string; deliveryStatus: string; deliveryTarget?: string }): boolean {
  return (entry.kind === "awareness_routine" || entry.kind === "schedule_job") &&
    entry.deliveryStatus === "delivered" &&
    entry.deliveryTarget !== "silent";
}

/** 从 memory API 分页拉取候选列表；用硬上限扫描跨页人工恢复项，避免 Today 首屏漏掉需要人处理的自动化故障。 */
async function loadLearningCandidates(): Promise<MemoryCandidate[]> {
  const api = window.myClawAPI?.memory;
  if (!api?.listCandidatePage) {
    console.info("[today-review] 记忆候选 API 不可用，跳过学习候选摘要");
    return [];
  }
  const items: MemoryCandidate[] = [];
  const seenIds = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor: string | null | undefined;

  while (items.length < TODAY_LEARNING_CANDIDATE_MAX_SCAN) {
    const response = await api.listCandidatePage({
      statuses: ["pending"],
      limit: TODAY_LEARNING_CANDIDATE_PAGE_LIMIT,
      ...(cursor ? { cursor } : {}),
    });
    for (const item of response.items) {
      if (items.length >= TODAY_LEARNING_CANDIDATE_MAX_SCAN) break;
      if (seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      items.push(item);
    }
    const manualRecoveryCount = items
      .filter((item) => resolveScheduleJobCandidateMeta(item)?.kind === "manual_recovery")
      .length;
    const nextCursor = response.nextCursor ?? null;
    if (!response.hasMore || !nextCursor || seenCursors.has(nextCursor) || manualRecoveryCount >= TODAY_VISIBLE_LEARNING_LIMIT) {
      break;
    }
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }

  console.info("[today-review] 已加载学习候选摘要", {
    loadedCount: items.length,
    maxScan: TODAY_LEARNING_CANDIDATE_MAX_SCAN,
  });
  return items;
}

/** 为 Today 首屏挑选候选：人工恢复优先，低噪声触发调整限量展示，避免真正需要处理的故障被普通候选挤掉。 */
function selectTodayLearningCandidates(candidates: MemoryCandidate[]): MemoryCandidate[] {
  const classified = candidates.map<ClassifiedTodayLearningCandidate>((candidate) => ({
    candidate,
    scheduleJobMeta: resolveScheduleJobCandidateMeta(candidate),
  }));
  const manualRecoveryCandidates = classified.filter((item) => item.scheduleJobMeta?.kind === "manual_recovery");
  const ordinaryCandidates = classified.filter((item) => !item.scheduleJobMeta);
  const scheduleAdjustmentCandidates = classified.filter((item) => item.scheduleJobMeta?.kind === "schedule_adjustment");
  const visible: ClassifiedTodayLearningCandidate[] = [];

  for (const item of manualRecoveryCandidates) {
    if (visible.length >= TODAY_VISIBLE_LEARNING_LIMIT) break;
    visible.push(item);
  }
  for (const item of ordinaryCandidates) {
    if (visible.length >= TODAY_VISIBLE_LEARNING_LIMIT) break;
    visible.push(item);
  }
  for (const item of scheduleAdjustmentCandidates.slice(0, TODAY_VISIBLE_SCHEDULE_ADJUSTMENT_LIMIT)) {
    if (visible.length >= TODAY_VISIBLE_LEARNING_LIMIT) break;
    visible.push(item);
  }

  return visible.map((item) => item.candidate);
}

/** 渲染个人助手 Today / Review 操作台，聚合今天需要用户处理的事项。 */
export default function TodayPage() {
  const navigate = useNavigate();
  const time = useWorkspaceStore((state) => state.time);
  const siliconPersons = useWorkspaceStore((state) => state.siliconPersons ?? []);
  const agentTasks = useWorkspaceStore((state) => state.agentTasks ?? []);
  const refreshTodayBrief = useWorkspaceStore((state) => state.refreshTodayBrief);
  const refreshPersonalAssistantTodayAggregate = useWorkspaceStore((state) => state.refreshPersonalAssistantTodayAggregate);
  const updatePersonalAssistantActionState = useWorkspaceStore((state) => state.updatePersonalAssistantActionState);
  const clearPersonalAssistantActionState = useWorkspaceStore((state) => state.clearPersonalAssistantActionState);
  const loadAwarenessSnapshot = useWorkspaceStore((state) => state.loadAwarenessSnapshot);
  const [candidates, setCandidates] = useState<MemoryCandidate[]>([]);
  const [candidateError, setCandidateError] = useState<string | null>(null);
  const [recentAggregateAction, setRecentAggregateAction] = useState<RecentAggregateAction | null>(null);
  const [actionableLongRunCount, setActionableLongRunCount] = useState<number | null>(null);
  const hasPersonalAssistantTodayAggregate = Boolean(time.personalAssistantTodayAggregate);
  const aggregateActionItemCount = time.personalAssistantTodayAggregate?.actionItems.length ?? 0;

  /** 页面打开时刷新今日摘要和值守快照，并拉取学习候选。 */
  useEffect(() => {
    console.info("[today-review] 加载今日复盘摘要");
    void refreshTodayBrief();
    void refreshPersonalAssistantTodayAggregate?.();
    void loadAwarenessSnapshot();
    if (hasPersonalAssistantTodayAggregate) {
      console.info("[today-review] 已有个人助手聚合快照，跳过 legacy 学习候选扫描", {
        actionItemCount: aggregateActionItemCount,
      });
      setCandidates([]);
      setCandidateError(null);
      return;
    }
    void loadLearningCandidates()
      .then((items) => {
        setCandidates(items);
        setCandidateError(null);
      })
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        console.warn("[today-review] 加载学习候选失败", { error: message });
        setCandidateError(message);
      });
  }, [aggregateActionItemCount, hasPersonalAssistantTodayAggregate, loadAwarenessSnapshot, refreshPersonalAssistantTodayAggregate, refreshTodayBrief]);

  const timezone = time.todayBrief?.timezone
    ?? time.availabilityPolicy?.timezone
    ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const pendingLearningCandidates = useMemo(
    () => candidates.filter((candidate) => candidate.status === "pending"),
    [candidates],
  );
  const visibleLearningCandidates = useMemo(
    () => selectTodayLearningCandidates(pendingLearningCandidates),
    [pendingLearningCandidates],
  );
  const hiddenLearningCandidateCount = Math.max(0, pendingLearningCandidates.length - visibleLearningCandidates.length);
  const rawAggregateActionItems = time.personalAssistantTodayAggregate?.actionItems;
  const aggregateActionItems = useMemo(
    () => rawAggregateActionItems ?? EMPTY_AGGREGATE_ACTION_ITEMS,
    [rawAggregateActionItems],
  );
  const shouldShowLegacyLearningSection = !hasPersonalAssistantTodayAggregate;
  const promotedScheduleJobCorrelationKeys = useMemo(
    () => new Set(
      aggregateActionItems
        .map((item) => item.correlationKey)
        .filter((item): item is string => typeof item === "string" && item.startsWith("schedule_job:")),
    ),
    [aggregateActionItems],
  );
  const visibleTodayBrief = useMemo(() => {
    if (!time.todayBrief) return null;
    const promotedTodayBriefIds = new Set(
      aggregateActionItems
        .filter((item) => item.sourceKind === "today_brief")
        .map((item) => item.sourceId),
    );
    const items = time.todayBrief.items.filter((item) => {
      if (promotedTodayBriefIds.has(item.id)) return false;
      if (item.kind === "schedule_job" && promotedScheduleJobCorrelationKeys.has(`schedule_job:${item.id}`)) return false;
      return true;
    });
    return items.length === time.todayBrief.items.length ? time.todayBrief : { ...time.todayBrief, items };
  }, [aggregateActionItems, promotedScheduleJobCorrelationKeys, time.todayBrief]);
  const assistantMemoryReviews = useMemo(
    () => buildAssistantMemoryReviews(siliconPersons),
    [siliconPersons],
  );
  const failedExecutionRuns = useMemo(
    () => time.executionRuns.filter((run) => run.status === "failed").slice(0, 5),
    [time.executionRuns],
  );
  const [actionableLongRunSourceKeys, setActionableLongRunSourceKeys] = useState<Set<string>>(() => new Set());
  const blockedAgentTasks = useMemo(
    () => agentTasks
      .filter(isBlockedAgentTask)
      .filter((task) => !actionableLongRunSourceKeys.has(`agent_task:${task.id}`))
      .slice(0, 5),
    [actionableLongRunSourceKeys, agentTasks],
  );
  const activeReminders = useMemo(
    () => time.reminders.filter((reminder) => reminder.status === "scheduled"),
    [time.reminders],
  );
  const awarenessReviewCount = useMemo(
    () => countAwarenessReviewItems(time),
    [time],
  );
  const totalReviewCount =
    aggregateActionItems.length +
    pendingLearningCandidates.length +
    assistantMemoryReviews.length +
    failedExecutionRuns.length +
    blockedAgentTasks.length +
    awarenessReviewCount +
    (visibleTodayBrief?.items.length ?? 0) +
    activeReminders.length;

  /** 构造最近一次行动项操作，等主进程写入成功后再显示撤销入口。 */
  function buildRecentAggregateAction(item: PersonalAssistantActionItem): RecentAggregateAction {
    const target = buildAggregateActionStateTarget(item);
    return { ...target, title: item.title };
  }

  /** 持久化聚合行动项状态，只有写入成功才让用户看到撤销入口。 */
  function persistAggregateActionState(item: PersonalAssistantActionItem, input: PersonalAssistantUpdateActionStateInput): void {
    const recentAction = buildRecentAggregateAction(item);
    void updatePersonalAssistantActionState(input)
      .then(() => {
        setRecentAggregateAction(recentAction);
      })
      .catch((error) => {
        console.warn("[today-review] 聚合行动项状态写入失败，保留当前可见状态", {
          actionItemId: input.actionItemId,
          status: input.status,
          error: error instanceof Error ? error.message : String(error),
        });
      });
  }

  /** 记录用户对聚合行动项的忽略选择，后续刷新会由主进程状态过滤队列噪声。 */
  function handleDismissAggregateAction(item: PersonalAssistantActionItem): void {
    const target = buildAggregateActionStateTarget(item);
    persistAggregateActionState(item, {
      ...target,
      status: "dismissed",
      reason: "用户在 Today 行动队列中忽略该事项",
    });
  }

  /** 记录用户希望稍后再看的选择，只隐藏当前 occurrence 的短期噪声。 */
  function handleSnoozeAggregateAction(item: PersonalAssistantActionItem): void {
    const target = buildAggregateActionStateTarget(item);
    persistAggregateActionState(item, {
      ...target,
      status: "snoozed",
      snoozedUntil: buildDefaultSnoozedUntil(time.personalAssistantTodayAggregate?.generatedAt),
      reason: "用户在 Today 行动队列中稍后处理该事项",
    });
  }

  /** 记录用户已在 Today 处理过该投影项；源系统真正状态仍由对应详情页负责。 */
  function handleResolveAggregateAction(item: PersonalAssistantActionItem): void {
    const target = buildAggregateActionStateTarget(item);
    persistAggregateActionState(item, {
      ...target,
      status: "resolved",
      reason: "用户在 Today 行动队列中标记今日已处理",
    });
  }

  /** 撤销最近一次 Today 行动项处理状态，恢复当前 occurrence 的可见性。 */
  function handleUndoRecentAggregateAction(): void {
    if (!recentAggregateAction) return;
    const input = {
      actionItemId: recentAggregateAction.actionItemId,
      ...(recentAggregateAction.occurrenceKey ? { occurrenceKey: recentAggregateAction.occurrenceKey } : {}),
    };
    void clearPersonalAssistantActionState(input)
      .then(() => {
        setRecentAggregateAction(null);
      })
      .catch((error) => {
        console.warn("[today-review] 撤销个人助手行动项处理状态失败", {
          actionItemId: recentAggregateAction.actionItemId,
          error: error instanceof Error ? error.message : String(error),
        });
      });
  }

  /** 接收 LongRun 可操作记录，过滤已经由统一后台控制面展示的旧列表项。 */
  const handleActionableLongRunRecordsChange = useCallback((records: LongRunRecord[]): void => {
    setActionableLongRunSourceKeys(new Set(records.map(buildLongRunSourceKey)));
  }, []);

  return (
    <main data-testid="today-review-page" className="page-shell today-review-page">
      <header className="page-header page-header--sticky">
        <div className="page-header__lead">
          <div className="page-header__eyebrow">
            <Clock3 size={14} />
            <span>TODAY REVIEW</span>
          </div>
          <h2 className="page-header__title">今日复盘</h2>
          <p className="page-header__subtitle">集中查看今天的时间事项、待审批学习、助手自我记忆和异常后台任务。</p>
        </div>
        <div className="page-header__actions">
          <button type="button" className="btn-toolbar" onClick={() => navigate("/time")}>
            <BellRing size={14} />
            日程
          </button>
          <button type="button" className="btn-primary" onClick={() => navigate("/learning-inbox")}>
            <Inbox size={14} />
            学习收件箱
          </button>
        </div>
      </header>

      <section className="page-content today-review-content">
        <div className="today-review-summary" aria-label="今日复盘摘要">
          <article className="today-review-stat">
            <ListChecks size={16} />
            <span>今日事项</span>
            <strong>{time.todayBrief?.items.length ?? 0}</strong>
          </article>
          <article className="today-review-stat">
            <Brain size={16} />
            <span>待审批学习</span>
            <strong>{pendingLearningCandidates.length}</strong>
          </article>
          <article className="today-review-stat">
            <Bot size={16} />
            <span>助手记忆</span>
            <strong>{assistantMemoryReviews.length}</strong>
          </article>
          <article className="today-review-stat today-review-stat--warning">
            <AlertTriangle size={16} />
            <span>异常任务</span>
            <strong>{failedExecutionRuns.length + blockedAgentTasks.length}</strong>
          </article>
        </div>

        {totalReviewCount === 0 && (
          <section className="today-review-empty">
            <CheckCircle2 size={18} />
            <strong>今天没有待处理事项</strong>
            <span>没有待审批学习、异常后台任务或新的助手自我记忆。</span>
          </section>
        )}

        {aggregateActionItems.length > 0 ? (
          <section className="today-review-section today-aggregate-section">
            <div className="today-review-section__header">
              <div>
                <h3>个人助手行动队列</h3>
                <p>按优先级处理今天需要你确认的事项。</p>
              </div>
              {time.personalAssistantTodayAggregate?.diagnostics.truncated ? (
                <span className="tag tag--warning">还有更多</span>
              ) : null}
            </div>
            {recentAggregateAction ? (
              <div className="today-review-muted today-aggregate-undo" data-testid="today-aggregate-undo">
                <span>已更新：{recentAggregateAction.title}</span>
                <button
                  data-testid="today-aggregate-undo-last-action"
                  type="button"
                  className="btn-toolbar"
                  onClick={handleUndoRecentAggregateAction}
                >
                  撤销
                </button>
              </div>
            ) : null}
            <div className="today-review-list">
              {aggregateActionItems.map((item) => (
                <article key={item.id} className="list-row today-review-row today-aggregate-row">
                  <div className="list-row__lead">
                    <span className={aggregatePriorityDotClass(item.priority)} />
                  </div>
                  <div className="list-row__main">
                    <div className="list-row__title-row">
                      <strong className="list-row__title">{item.title}</strong>
                      <span className={item.priority === "critical" ? "tag tag--danger" : "tag tag--muted"}>
                        {ACTION_PRIORITY_LABELS[item.priority]}
                      </span>
                      <span className="tag tag--accent">{ACTION_SOURCE_LABELS[item.sourceKind]}</span>
                    </div>
                    {item.summary ? (
                      <div className="list-row__meta-row">
                        <span>{item.summary}</span>
                      </div>
                    ) : null}
                  </div>
                  <div className="list-row__trailing">
                    <button
                      data-testid={`today-aggregate-action-${item.id}`}
                      type="button"
                      className="btn-toolbar"
                      onClick={() => navigate(item.nextAction.route)}
                    >
                      处理
                    </button>
                    <button
                      data-testid={`today-aggregate-dismiss-${item.id}`}
                      type="button"
                      className="btn-toolbar"
                      onClick={() => handleDismissAggregateAction(item)}
                    >
                      忽略
                    </button>
                    <button
                      data-testid={`today-aggregate-snooze-${item.id}`}
                      type="button"
                      className="btn-toolbar"
                      onClick={() => handleSnoozeAggregateAction(item)}
                    >
                      稍后
                    </button>
                    <button
                      data-testid={`today-aggregate-resolve-${item.id}`}
                      type="button"
                      className="btn-toolbar"
                      onClick={() => handleResolveAggregateAction(item)}
                    >
                      今日已处理
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        ) : null}

        <div className="today-review-grid">
          <div className="today-review-side">
            <TodayBriefPanel todayBrief={visibleTodayBrief} reminders={activeReminders} timezone={timezone} />
            <AwarenessCatchUp suppressedCorrelationKeys={promotedScheduleJobCorrelationKeys} />
          </div>

          {shouldShowLegacyLearningSection ? (
            <section className="today-review-section">
              <div className="today-review-section__header">
                <div>
                  <h3>待审批学习</h3>
                  <p>助手提出但还没有写入长期记忆的候选。</p>
                </div>
                <button
                  data-testid="today-learning-inbox-link"
                  type="button"
                  className="btn-toolbar"
                  onClick={() => navigate("/learning-inbox")}
                >
                  打开
                </button>
              </div>
              {candidateError && <div className="today-review-error">{candidateError}</div>}
              {pendingLearningCandidates.length === 0 ? (
                <p className="today-review-muted">暂无待审批学习候选。</p>
              ) : (
                <div className="today-review-list">
                  {visibleLearningCandidates.map((candidate) => {
                    const scheduleJobMeta = resolveScheduleJobCandidateMeta(candidate);
                    const manualRecovery = scheduleJobMeta?.kind === "manual_recovery" ? scheduleJobMeta : null;
                    const scheduleAdjustment = scheduleJobMeta?.kind === "schedule_adjustment" ? scheduleJobMeta : null;
                    return (
                      <article key={candidate.id} className="list-row today-review-row">
                        <div className="list-row__lead">
                          <span className={manualRecovery ? "status-dot status-dot--red" : "status-dot status-dot--yellow"} />
                        </div>
                        <div className="list-row__main">
                          <div className="list-row__title-row">
                            <strong className="list-row__title">{candidate.title}</strong>
                            {manualRecovery ? <span className="tag tag--danger">自动化故障</span> : null}
                            {scheduleAdjustment ? <span className="tag today-review-adjustment-tag">错过触发</span> : null}
                            <span className="tag tag--accent">{memoryDomainLabel(candidate.domain)}</span>
                          </div>
                          <div className="list-row__meta-row">
                            <span>{candidate.body}</span>
                          </div>
                          {manualRecovery ? (
                            <div className="today-review-recovery-meta">
                              <span>{manualRecovery.failureCount ? `连续失败 ${manualRecovery.failureCount} 次` : "需要人工处理"}</span>
                            </div>
                          ) : null}
                          {scheduleAdjustment ? (
                            <div className="today-review-recovery-meta">
                              <span>{scheduleAdjustment.skipCount ? `连续错过触发 ${scheduleAdjustment.skipCount} 次` : "建议调整触发策略"}</span>
                            </div>
                          ) : null}
                        </div>
                        {manualRecovery?.automationControlPath || scheduleAdjustment?.automationControlPath ? (
                          <div className="list-row__trailing">
                            {manualRecovery?.automationControlPath ? (
                              <button
                                data-testid={`today-manual-recovery-${candidate.id}`}
                                type="button"
                                className="btn-toolbar"
                                onClick={() => navigate(manualRecovery.automationControlPath!)}
                              >
                                处理
                              </button>
                            ) : null}
                            {scheduleAdjustment?.automationControlPath ? (
                              <button
                                data-testid={`today-schedule-adjustment-${candidate.id}`}
                                type="button"
                                className="btn-toolbar"
                                onClick={() => navigate(scheduleAdjustment.automationControlPath!)}
                              >
                                查看详情
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                      </article>
                    );
                  })}
                  {hiddenLearningCandidateCount > 0 ? (
                    <p className="today-review-muted today-review-overflow">
                      还有 {hiddenLearningCandidateCount} 条学习候选在学习收件箱中处理
                    </p>
                  ) : null}
                </div>
              )}
            </section>
          ) : null}

          <section className="today-review-section">
            <div className="today-review-section__header">
              <div>
                <h3>助手自我记忆</h3>
                <p>助手学到的服务教训、失败教训和 Skill 草稿。</p>
              </div>
            </div>
            {assistantMemoryReviews.length === 0 ? (
              <p className="today-review-muted">还没有可复盘的助手自我记忆。</p>
            ) : (
              <div className="today-review-list">
                {assistantMemoryReviews.map((review) => (
                  <article key={review.person.id} className="list-row today-review-row">
                    <div className="list-row__lead">
                      <Bot size={18} />
                    </div>
                    <div className="list-row__main">
                      <div className="list-row__title-row">
                        <strong className="list-row__title">{review.person.name}</strong>
                        <span className="tag tag--muted">服务教训 {review.serviceLessons.length}</span>
                        <span className="tag tag--warning">失败教训 {review.failureLessons.length}</span>
                        {review.skillDraftCount > 0 && <span className="tag tag--accent">Skill 草稿 {review.skillDraftCount}</span>}
                      </div>
                      <div className="list-row__meta-row today-review-memory-lines">
                        {[...review.serviceLessons, ...review.failureLessons, ...review.operatingPreferences].slice(0, 2).map((entry) => (
                          <span key={entry.id}>{entry.title}</span>
                        ))}
                      </div>
                    </div>
                    <div className="list-row__trailing">
                      <button
                        data-testid={`today-assistant-memory-${review.person.id}`}
                        type="button"
                        className="btn-toolbar"
                        onClick={() => navigate(`/employees/${review.person.id}/studio`)}
                      >
                        查看
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          <section className="today-review-section">
            <div className="today-review-section__header">
              <div>
                <h3>异常后台任务</h3>
                <p>运行中、失败或需要处理的后台自动化。</p>
              </div>
            </div>
            <LongRunActionRows
              onActionableCountChange={setActionableLongRunCount}
              onActionableRecordsChange={handleActionableLongRunRecordsChange}
            />
            {failedExecutionRuns.length === 0 && blockedAgentTasks.length === 0 && actionableLongRunCount === 0 ? (
              <p className="today-review-muted">后台任务没有需要处理的异常。</p>
            ) : (
              <div className="today-review-list">
                {failedExecutionRuns.map((run) => (
                  <article key={run.id} className="list-row today-review-row">
                    <div className="list-row__lead">
                      <span className="status-dot status-dot--red" />
                    </div>
                    <div className="list-row__main">
                      <div className="list-row__title-row">
                        <strong className="list-row__title">{findScheduleJobTitle(time.scheduleJobs, run)}</strong>
                        <span className="tag tag--danger">运行失败</span>
                      </div>
                      <div className="list-row__meta-row">
                        <span>{run.errorMessage ?? run.outputSummary ?? "没有错误摘要"}</span>
                      </div>
                    </div>
                    <div className="list-row__trailing">
                      <button type="button" className="btn-toolbar" onClick={() => navigate(`/time/jobs/${run.jobId}`)}>
                        定位
                      </button>
                    </div>
                  </article>
                ))}
                {blockedAgentTasks.map((task) => (
                  <article key={task.id} className="list-row today-review-row">
                    <div className="list-row__lead">
                      <span className="status-dot status-dot--red" />
                    </div>
                    <div className="list-row__main">
                      <div className="list-row__title-row">
                        <strong className="list-row__title">{task.title}</strong>
                        <span className="tag tag--danger">{task.status === "failed" ? "执行失败" : "等待用户"}</span>
                      </div>
                      <div className="list-row__meta-row">
                        <span>{task.error ?? task.resultSummary ?? task.instruction}</span>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      </section>

      <style>{`
        .today-review-page { min-height: 100%; }
        .today-review-content { display: flex; flex-direction: column; gap: 18px; }
        .today-review-summary { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
        .today-review-stat { min-height: 72px; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 10px; padding: 14px 16px; border: 1px solid var(--glass-border); border-radius: var(--radius-lg); background: var(--bg-surface); color: var(--text-secondary); }
        .today-review-stat svg { color: #67e8f9; }
        .today-review-stat span { font-size: 12px; font-weight: 800; }
        .today-review-stat strong { color: var(--text-primary); font-size: 24px; line-height: 1; }
        .today-review-stat--warning svg { color: #f59e0b; }
        .today-review-empty { min-height: 58px; display: flex; align-items: center; gap: 10px; padding: 14px 16px; border: 1px solid rgba(34,197,94,0.22); border-radius: var(--radius-lg); color: #bbf7d0; background: rgba(34,197,94,0.07); }
        .today-review-empty span { color: var(--text-secondary); font-size: 12px; }
        .today-review-grid { display: grid; grid-template-columns: minmax(320px, 0.9fr) minmax(420px, 1.1fr); gap: 14px; align-items: start; }
        .today-aggregate-section { border-color: rgba(103,232,249,0.22); background: rgba(14,165,233,0.055); }
        .today-aggregate-row { background: rgba(2,132,199,0.08); }
        .today-review-side { min-width: 0; display: flex; flex-direction: column; gap: 12px; }
        .today-review-side .awareness-catchup { margin-bottom: 0; }
        .today-review-section { min-width: 0; display: flex; flex-direction: column; gap: 12px; padding: 14px; border: 1px solid var(--glass-border); border-radius: var(--radius-lg); background: var(--bg-surface); }
        .today-review-section__header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
        .today-review-section h3 { margin: 0; color: var(--text-primary); font-size: 15px; line-height: 1.2; }
        .today-review-section p { margin: 5px 0 0; color: var(--text-muted); font-size: 12px; line-height: 1.45; }
        .today-review-list { display: flex; flex-direction: column; gap: 8px; }
        .today-review-row { min-height: 62px; padding: 12px 14px; background: rgba(255,255,255,0.025); }
        .today-review-row .list-row__meta-row { color: var(--text-muted); font-size: 12px; line-height: 1.4; }
        .today-review-recovery-meta { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; color: #fbbf24; font-size: 12px; font-weight: 700; }
        .today-review-adjustment-tag { color: #fde68a; border-color: rgba(250,204,21,0.28); background: rgba(113,63,18,0.12); }
        .today-review-memory-lines { display: flex; flex-wrap: wrap; gap: 6px; }
        .today-review-memory-lines span { min-width: 0; overflow-wrap: anywhere; }
        .today-review-muted, .today-review-error { margin: 0; padding: 10px 12px; border: 1px dashed var(--glass-border); border-radius: var(--radius-md); color: var(--text-muted); font-size: 12px; }
        .today-review-error { color: #fca5a5; border-color: rgba(248,113,113,0.25); background: rgba(248,113,113,0.06); }
        @media (max-width: 1180px) {
          .today-review-summary { grid-template-columns: repeat(2, minmax(0, 1fr)); }
          .today-review-grid { grid-template-columns: 1fr; }
        }
      `}</style>
    </main>
  );
}
