import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArchiveX,
  Check,
  Download,
  Edit3,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import { useNavigate } from "react-router-dom";

import type {
  MemoryCandidate,
  MemoryCandidateStatus,
  MemoryDomain,
  MemoryExportArchive,
  MemoryLearningMetricsSnapshot,
  MemoryTrustLevel,
} from "@shared/contracts";
import { resolveScheduleJobCandidateMeta } from "../utils/memory-candidate-recovery";

const DOMAIN_LABELS: Record<MemoryDomain, string> = {
  session: "会话",
  user: "用户",
  assistant_self: "助手",
  project: "项目",
  workflow: "流程",
};

const DOMAIN_TARGET_LABELS: Record<MemoryDomain, string> = {
  session: "会话记忆",
  user: "用户记忆",
  assistant_self: "助手自我记忆",
  project: "项目记忆",
  workflow: "流程记忆",
};

const STATUS_LABELS: Record<MemoryCandidateStatus, string> = {
  pending: "待处理",
  approved: "已批准",
  rejected: "已拒绝",
  dismissed: "已忽略",
  quarantined: "已隔离",
  applied: "已应用",
  rolled_back: "已回滚",
};

const TYPE_LABELS: Record<MemoryCandidate["type"], string> = {
  TodoCandidate: "待办",
  TagCandidate: "标签",
  SummaryCandidate: "摘要",
  LongTermFactCandidate: "事实",
  AssistantSelfMemoryCandidate: "助手自我记忆",
};

const TRUST_LABELS: Record<MemoryTrustLevel, string> = {
  low: "低信任",
  medium: "中信任",
  high: "高信任",
  verified: "已验证",
};
const LEARNING_INBOX_PAGE_LIMIT = 100;
const LEARNING_INBOX_URGENT_SCAN_LIMIT = 300;
const LEARNING_INBOX_URGENT_RECOVERY_TARGET = 5;

type CandidateEditDraft = {
  candidateId: string;
  title: string;
  body: string;
  structuredPayloadJson: string;
};

type LearningInboxCandidatePage = {
  items: MemoryCandidate[];
  offset: number;
  nextCursor: string | null;
  hasMore: boolean;
  totalCount: number | null;
};

/** 返回候选记忆的 scope 短标签，帮助用户判断它会写入哪个边界。 */
function candidateScopeLabel(candidate: MemoryCandidate): string {
  if (!candidate.scope) return "全局";
  return candidate.scope.id ? `${candidate.scope.kind}/${candidate.scope.id}` : candidate.scope.kind;
}

/** 返回候选批准后会写入的目标边界，避免助手自我记忆和用户记忆混淆。 */
function candidateTargetLabel(candidate: MemoryCandidate): string {
  const domain = candidate.domain ?? "project";
  return `写入：${DOMAIN_TARGET_LABELS[domain]} · ${candidateScopeLabel(candidate)}`;
}

/** 返回候选正文摘要，列表态保持稳定高度。 */
function candidatePreview(candidate: MemoryCandidate): string {
  const compact = candidate.body.replace(/\s+/g, " ").trim();
  return compact.length > 180 ? `${compact.slice(0, 177)}...` : compact;
}

/** 解析候选结构化 payload，坏 JSON 只影响 UI 提示，不影响后端安全边界。 */
function parseCandidatePayload(candidate: MemoryCandidate): Record<string, unknown> {
  if (!candidate.structuredPayloadJson) return {};
  try {
    const parsed = JSON.parse(candidate.structuredPayloadJson);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** 返回候选当前为什么不能应用，帮助用户在收件箱内直接修正。 */
function candidateApplyBlockReason(candidate: MemoryCandidate): string | null {
  if (candidate.status !== "approved") return null;
  const payload = parseCandidatePayload(candidate);
  if (candidate.candidateKind === "reminder" && typeof payload.triggerAt !== "string") {
    return "需要补 triggerAt";
  }
  if (candidate.candidateKind === "standing_order") {
    const allowedActions = payload.allowedActions;
    if (!Array.isArray(allowedActions) || allowedActions.length === 0) {
      return "需要补 allowedActions";
    }
  }
  return null;
}

/** 判断候选是否还能进入批准流程。 */
function canApprove(candidate: MemoryCandidate): boolean {
  return candidate.status === "pending" || candidate.status === "dismissed";
}

/** 判断候选是否允许应用到长期系统。 */
function canApply(candidate: MemoryCandidate): boolean {
  return candidate.status === "approved" && !candidateApplyBlockReason(candidate);
}

/** 判断候选是否允许用户继续编辑。 */
function canEdit(candidate: MemoryCandidate): boolean {
  return candidate.status === "pending" || candidate.status === "approved";
}

/** 将候选列表按主体分组，保持个人、助手、项目记忆边界可见。 */
function groupCandidatesByDomain(candidates: MemoryCandidate[]): Array<{ domain: string; items: MemoryCandidate[] }> {
  const groups = new Map<string, MemoryCandidate[]>();
  for (const candidate of candidates) {
    const key = candidate.domain ?? "project";
    groups.set(key, [...(groups.get(key) ?? []), candidate]);
  }
  return Array.from(groups.entries()).map(([domain, items]) => ({ domain, items }));
}

/** 追加分页候选并按 id 去重，避免后台新增候选时 offset 页出现重复展示。 */
function appendUniqueCandidates(current: MemoryCandidate[], nextItems: MemoryCandidate[]): MemoryCandidate[] {
  const seen = new Set(current.map((candidate) => candidate.id));
  return [
    ...current,
    ...nextItems.filter((candidate) => {
      if (seen.has(candidate.id)) return false;
      seen.add(candidate.id);
      return true;
    }),
  ];
}

/** 判断候选是否是仍需用户处理的自动化人工恢复项。 */
function isReviewableManualRecoveryCandidate(candidate: MemoryCandidate): boolean {
  if (candidate.status !== "pending" && candidate.status !== "approved") return false;
  return resolveScheduleJobCandidateMeta(candidate)?.kind === "manual_recovery";
}

/** 给学习收件箱排序：紧急自动化恢复优先，其次是待处理/已批准，已解决候选留在后面。 */
function learningInboxCandidatePriority(candidate: MemoryCandidate): number {
  if (isReviewableManualRecoveryCandidate(candidate)) return 0;
  if (candidate.status === "pending") return 1;
  if (candidate.status === "approved") return 2;
  if (resolveScheduleJobCandidateMeta(candidate)?.kind === "schedule_adjustment") return 3;
  return 4;
}

/** 稳定排序候选，避免同优先级内打乱后端时间顺序。 */
function sortLearningInboxCandidates(candidates: MemoryCandidate[]): MemoryCandidate[] {
  return candidates
    .map((candidate, index) => ({ candidate, index }))
    .sort((left, right) => {
      const priorityDiff = learningInboxCandidatePriority(left.candidate) - learningInboxCandidatePriority(right.candidate);
      return priorityDiff !== 0 ? priorityDiff : left.index - right.index;
    })
    .map((item) => item.candidate);
}

/** 从第一页向后轻量扫描紧急恢复项，避免首屏被普通候选占满时漏掉需要人处理的自动化故障。 */
async function loadInitialLearningCandidatePage(): Promise<LearningInboxCandidatePage> {
  const firstPage = await window.myClawAPI.memory.listCandidatePage({
    limit: LEARNING_INBOX_PAGE_LIMIT,
    offset: 0,
    includeTotal: true,
  });
  const items = [...firstPage.items];
  let nextCursor = firstPage.nextCursor ?? null;
  let hasMore = Boolean(firstPage.hasMore);
  const totalCount = firstPage.totalCount ?? null;
  let shouldScanUrgentRecovery = (
    hasMore
    && Boolean(nextCursor)
    && firstPage.items.length >= LEARNING_INBOX_PAGE_LIMIT
    && !items.some(isReviewableManualRecoveryCandidate)
  );

  while (
    shouldScanUrgentRecovery
    && nextCursor
    && items.length < LEARNING_INBOX_URGENT_SCAN_LIMIT
    && items.filter(isReviewableManualRecoveryCandidate).length < LEARNING_INBOX_URGENT_RECOVERY_TARGET
  ) {
    try {
      const nextPage = await window.myClawAPI.memory.listCandidatePage({
        limit: LEARNING_INBOX_PAGE_LIMIT,
        cursor: nextCursor,
      });
      const beforeAppendCount = items.length;
      items.splice(0, items.length, ...appendUniqueCandidates(items, nextPage.items));
      nextCursor = nextPage.nextCursor ?? null;
      hasMore = Boolean(nextPage.hasMore);
      shouldScanUrgentRecovery = hasMore && Boolean(nextCursor) && items.length > beforeAppendCount;
    } catch (scanError) {
      console.warn("[learning-inbox] 扫描紧急自动化恢复候选失败，保留已加载候选", { error: scanError });
      break;
    }
  }

  return {
    items: sortLearningInboxCandidates(items),
    offset: (firstPage.offset ?? 0) + items.length,
    nextCursor,
    hasMore,
    totalCount,
  };
}

/** 将比例转成短百分比，指标缺失时保持 UI 稳定。 */
function formatMetricPercent(value: number | undefined): string {
  return `${Math.round((value ?? 0) * 100)}%`;
}

/** 下载导出的 Markdown archive；不支持 Blob URL 时回退为剪贴板复制。 */
async function downloadArchive(archive: MemoryExportArchive): Promise<void> {
  if (typeof URL.createObjectURL === "function") {
    const blob = new Blob([archive.content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = archive.fileName;
    link.click();
    URL.revokeObjectURL(url);
    return;
  }
  await navigator.clipboard?.writeText(archive.content);
}

/** 独立学习收件箱，承载候选记忆的审批、编辑、忽略、隔离和应用。 */
export default function LearningInboxPage() {
  const navigate = useNavigate();
  const [candidates, setCandidates] = useState<MemoryCandidate[]>([]);
  const [metrics, setMetrics] = useState<MemoryLearningMetricsSnapshot | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [editDraft, setEditDraft] = useState<CandidateEditDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [candidateOffset, setCandidateOffset] = useState(0);
  const [candidateCursor, setCandidateCursor] = useState<string | null>(null);
  const [candidateTotal, setCandidateTotal] = useState<number | null>(null);
  const [hasMoreCandidates, setHasMoreCandidates] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const groupedCandidates = useMemo(() => groupCandidatesByDomain(candidates), [candidates]);
  const pendingCount = useMemo(() => candidates.filter((candidate) => candidate.status === "pending").length, [candidates]);
  const reviewableCount = useMemo(
    () => candidates.filter((candidate) => candidate.status === "pending" || candidate.status === "approved").length,
    [candidates],
  );
  const selectedReviewableCount = useMemo(
    () => candidates.filter((candidate) => selectedIds.has(candidate.id) && candidate.status !== "applied").length,
    [candidates, selectedIds],
  );

  /** 用最新候选替换本地状态，避免每次操作都整页闪烁。 */
  const updateCandidate = useCallback((candidate: MemoryCandidate) => {
    setCandidates((current) => current.map((item) => (item.id === candidate.id ? candidate : item)));
  }, []);

  /** 从主进程加载学习候选列表。 */
  const loadCandidates = useCallback(async () => {
    console.info("[learning-inbox] 加载学习候选列表");
    setLoading(true);
    setError(null);
    try {
      const [candidateResponse, metricsResponse] = await Promise.all([
        loadInitialLearningCandidatePage(),
        window.myClawAPI.memory.getLearningMetrics(),
      ]);
      setCandidates(candidateResponse.items);
      setCandidateOffset(candidateResponse.offset);
      setCandidateCursor(candidateResponse.nextCursor ?? null);
      setCandidateTotal(candidateResponse.totalCount ?? null);
      setHasMoreCandidates(Boolean(candidateResponse.hasMore));
      setMetrics(metricsResponse.snapshot);
      setSelectedIds(new Set());
      setNotice(candidateResponse.hasMore
        ? `已加载最近 ${candidateResponse.items.length} 条学习候选，可继续加载更早候选。`
        : null);
    } catch (loadError) {
      const message = loadError instanceof Error ? loadError.message : String(loadError);
      console.error("[learning-inbox] 加载学习候选失败", { error: message });
      setError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  /** 加载下一页候选，让历史待审项目仍可在 UI 内处理。 */
  async function loadMoreCandidates(): Promise<void> {
    console.info("[learning-inbox] 加载更多学习候选", {
      offset: candidateOffset,
      cursorMode: Boolean(candidateCursor),
    });
    setLoadingMore(true);
    setError(null);
    try {
      const response = await window.myClawAPI.memory.listCandidatePage({
        limit: LEARNING_INBOX_PAGE_LIMIT,
        ...(candidateCursor ? { cursor: candidateCursor } : { offset: candidateOffset }),
      });
      setCandidates((current) => sortLearningInboxCandidates(appendUniqueCandidates(current, response.items)));
      const nextLoadedCount = candidateOffset + response.items.length;
      setCandidateOffset((response.offset ?? candidateOffset) + response.items.length);
      setCandidateCursor(response.nextCursor ?? null);
      setHasMoreCandidates(Boolean(response.hasMore));
      setNotice(response.hasMore
        ? `已加载 ${candidateTotal ? `${nextLoadedCount}/${candidateTotal}` : nextLoadedCount} 条学习候选，可继续加载更早候选。`
        : "已加载全部学习候选。");
    } catch (loadMoreError) {
      const message = loadMoreError instanceof Error ? loadMoreError.message : String(loadMoreError);
      console.error("[learning-inbox] 加载更多学习候选失败", { offset: candidateOffset, error: message });
      setError(message);
    } finally {
      setLoadingMore(false);
    }
  }

  /** 导出当前学习 archive，便于迁移、审查和人工排查误学习。 */
  async function exportLearningArchive(): Promise<void> {
    console.info("[learning-inbox] 导出学习 archive");
    setBusy("export-archive");
    setError(null);
    try {
      const response = await window.myClawAPI.memory.exportMemoryArchive();
      await downloadArchive(response.archive);
      setNotice(`已导出 ${response.archive.candidateCount} 条记忆候选`);
    } catch (exportError) {
      const message = exportError instanceof Error ? exportError.message : String(exportError);
      console.error("[learning-inbox] 导出学习 archive 失败", { error: message });
      setError(message);
    } finally {
      setBusy(null);
    }
  }

  useEffect(() => {
    void loadCandidates();
  }, [loadCandidates]);

  /** 切换候选选择态，供批量忽略使用。 */
  function toggleCandidateSelection(candidateId: string): void {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(candidateId)) {
        next.delete(candidateId);
      } else {
        next.add(candidateId);
      }
      return next;
    });
  }

  /** 将候选放入编辑面板。 */
  function startEditCandidate(candidate: MemoryCandidate): void {
    setError(null);
    setEditDraft({
      candidateId: candidate.id,
      title: candidate.title,
      body: candidate.body,
      structuredPayloadJson: candidate.structuredPayloadJson ?? "",
    });
  }

  /** 保存用户编辑后的候选内容。 */
  async function saveEditDraft(): Promise<void> {
    if (!editDraft) return;
    const title = editDraft.title.trim();
    const body = editDraft.body.trim();
    if (!title || !body) {
      setError("候选标题和正文不能为空。");
      return;
    }
    console.info("[learning-inbox] 保存候选编辑", { candidateId: editDraft.candidateId });
    setBusy(`edit-${editDraft.candidateId}`);
    setError(null);
    try {
      const response = await window.myClawAPI.memory.editCandidate({
        candidateId: editDraft.candidateId,
        title,
        body,
        structuredPayloadJson: editDraft.structuredPayloadJson.trim() || null,
      });
      updateCandidate(response.item);
      setEditDraft(null);
      setNotice("候选已更新");
    } catch (saveError) {
      const message = saveError instanceof Error ? saveError.message : String(saveError);
      console.error("[learning-inbox] 保存候选编辑失败", { candidateId: editDraft.candidateId, error: message });
      setError(message);
    } finally {
      setBusy(null);
    }
  }

  /** 执行单条候选操作，并将服务端返回的新状态写回列表。 */
  async function runCandidateAction(
    candidate: MemoryCandidate,
    action: "approve" | "apply" | "rollback" | "reject" | "quarantine",
  ): Promise<void> {
    console.info("[learning-inbox] 执行候选操作", { candidateId: candidate.id, action });
    setBusy(`${action}-${candidate.id}`);
    setError(null);
    try {
      const response = action === "approve"
        ? await window.myClawAPI.memory.approveCandidate(candidate.id)
        : action === "apply"
          ? await window.myClawAPI.memory.applyCandidate(candidate.id)
          : action === "rollback"
            ? await window.myClawAPI.memory.rollbackCandidate(candidate.id)
            : action === "quarantine"
              ? await window.myClawAPI.memory.quarantineCandidate({
                candidateId: candidate.id,
                reason: "用户在学习收件箱隔离该候选",
              })
              : await window.myClawAPI.memory.rejectCandidate(candidate.id);
      updateCandidate(response.item);
      setNotice(STATUS_LABELS[response.item.status]);
    } catch (actionError) {
      const message = actionError instanceof Error ? actionError.message : String(actionError);
      console.error("[learning-inbox] 候选操作失败", { candidateId: candidate.id, action, error: message });
      setError(message);
    } finally {
      setBusy(null);
    }
  }

  /** 批量忽略选中候选，降低候选收件箱噪声。 */
  async function dismissSelectedCandidates(): Promise<void> {
    const candidateIds = candidates
      .filter((candidate) => selectedIds.has(candidate.id) && candidate.status !== "applied")
      .map((candidate) => candidate.id);
    if (candidateIds.length === 0) return;
    console.info("[learning-inbox] 批量忽略候选", { count: candidateIds.length });
    setBusy("bulk-dismiss");
    setError(null);
    try {
      const response = await window.myClawAPI.memory.bulkDismissCandidates({
        candidateIds,
        reason: "用户在学习收件箱批量忽略",
      });
      setCandidates((current) => current.map((candidate) => {
        const updated = response.items.find((item) => item.id === candidate.id);
        return updated ?? candidate;
      }));
      setSelectedIds(new Set());
      setNotice(`已忽略 ${response.count} 条候选`);
    } catch (dismissError) {
      const message = dismissError instanceof Error ? dismissError.message : String(dismissError);
      console.error("[learning-inbox] 批量忽略候选失败", { error: message });
      setError(message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <main data-testid="learning-inbox-view" className="page-shell learning-inbox-page">
      <header className="page-header page-header--sticky">
        <div className="page-header__lead">
          <div className="page-header__eyebrow">
            <Sparkles size={14} />
            <span>Learning Inbox</span>
          </div>
          <h2 className="page-header__title">学习收件箱</h2>
          <p className="page-header__subtitle">审核用户记忆、助手自我记忆、项目记忆和流程候选。</p>
        </div>
        <div className="page-header__actions learning-inbox-actions">
          <div className="learning-inbox-metrics" aria-label="学习收件箱指标">
            <span className="learning-stat"><strong>{pendingCount}</strong><span>待处理</span></span>
            <span className="learning-stat"><strong>{reviewableCount}</strong><span>可处理</span></span>
            <span className="learning-stat"><strong>{candidateTotal ?? candidates.length}</strong><span>总候选</span></span>
            <span className="learning-stat"><strong>{formatMetricPercent(metrics?.adoptionRate)}</strong><span>采纳率</span></span>
            <span className="learning-stat"><strong>{formatMetricPercent(metrics?.rollbackRate)}</strong><span>回滚率</span></span>
            <span className="learning-stat"><strong>{formatMetricPercent(metrics?.promptBudget.memorySectionRatioP95)}</strong><span>记忆 p95</span></span>
            <span className="learning-stat"><strong>{formatMetricPercent(metrics?.promptBudgetBySource.silicon_person_chat.memorySectionRatioP95)}</strong><span>助手 p95</span></span>
          </div>
          <div className="learning-inbox-toolbar" aria-label="学习收件箱操作">
            <button
              type="button"
              className="btn-toolbar"
              disabled={busy === "export-archive"}
              onClick={() => void exportLearningArchive()}
            >
              <Download size={14} />
              导出
            </button>
            <button
              type="button"
              className="btn-toolbar"
              disabled={busy === "bulk-dismiss" || selectedReviewableCount === 0}
              onClick={() => void dismissSelectedCandidates()}
            >
              <ArchiveX size={14} />
              批量忽略
            </button>
            <button type="button" className="btn-toolbar" onClick={() => void loadCandidates()}>
              <RefreshCw size={14} />
              刷新
            </button>
          </div>
        </div>
      </header>

      <section className="page-content learning-inbox-content">
        {error && <div className="banner banner--error" role="alert">{error}</div>}
        {notice && <div className="banner banner--success" role="status">{notice}</div>}
        {metrics && metrics.recommendations.length > 0 && (
          <div className="banner banner--warning" role="status">
            {metrics.recommendations[0]}
          </div>
        )}

        {loading ? (
          <div className="empty-state" data-testid="learning-inbox-loading">正在加载学习候选...</div>
        ) : candidates.length === 0 ? (
          <div className="empty-state" data-testid="learning-inbox-empty">暂无学习候选。</div>
        ) : (
          <div className="learning-inbox-layout">
            <section className="learning-inbox-list" aria-label="学习候选列表">
              {groupedCandidates.map((group) => (
                <section key={group.domain} className="learning-domain-section" aria-label={`${group.domain} 候选`}>
                  <header className="learning-domain-heading">
                    <h3>{DOMAIN_LABELS[group.domain as MemoryDomain] ?? group.domain}</h3>
                    <span>{group.items.length} 条</span>
                  </header>
                  <div className="list-rows">
                    {group.items.map((candidate) => {
                      const applyBlockReason = candidateApplyBlockReason(candidate);
                      const scheduleJobMeta = resolveScheduleJobCandidateMeta(candidate);
                      const manualRecovery = scheduleJobMeta?.kind === "manual_recovery" ? scheduleJobMeta : null;
                      const scheduleAdjustment = scheduleJobMeta?.kind === "schedule_adjustment" ? scheduleJobMeta : null;
                      return (
                      <article
                        key={candidate.id}
                        className={`list-row list-row--with-description learning-candidate-row learning-candidate-row--${candidate.status}`}
                        data-testid={`learning-candidate-${candidate.id}`}
                      >
                        <div className="list-row__lead">
                          <input
                            type="checkbox"
                            aria-label={`选择候选 ${candidate.title}`}
                            checked={selectedIds.has(candidate.id)}
                            disabled={candidate.status === "applied"}
                            onChange={() => toggleCandidateSelection(candidate.id)}
                          />
                        </div>
                        <div className="list-row__main">
                          <div className="list-row__title-row">
                            <span className="list-row__title">{candidate.title}</span>
                            <span className={`learning-status learning-status--${candidate.status}`}>
                              {STATUS_LABELS[candidate.status]}
                            </span>
                            {manualRecovery ? <span className="learning-recovery-badge">自动化故障</span> : null}
                            {scheduleAdjustment ? <span className="learning-adjustment-badge">错过触发</span> : null}
                          </div>
                          <div className="list-row__description">{candidatePreview(candidate)}</div>
                          <div className="list-row__meta-row">
                            <span className="list-row__meta">{TYPE_LABELS[candidate.type]}</span>
                            <span className="list-row__meta-sep" />
                            <span className="list-row__meta">{candidateTargetLabel(candidate)}</span>
                            <span className="list-row__meta-sep" />
                            <span className="list-row__meta">{Math.round(candidate.confidence * 100)}%</span>
                            {candidate.trustLevel && (
                              <>
                                <span className="list-row__meta-sep" />
                                <span className="list-row__meta">{TRUST_LABELS[candidate.trustLevel]}</span>
                              </>
                            )}
                            {manualRecovery && (
                              <>
                                <span className="list-row__meta-sep" />
                                <span className="learning-recovery-meta">
                                  {manualRecovery.failureCount ? `连续失败 ${manualRecovery.failureCount} 次` : "需要人工处理"}
                                </span>
                              </>
                            )}
                            {scheduleAdjustment && (
                              <>
                                <span className="list-row__meta-sep" />
                                <span className="learning-adjustment-meta">
                                  {scheduleAdjustment.skipCount ? `连续错过触发 ${scheduleAdjustment.skipCount} 次` : "建议调整触发策略"}
                                </span>
                              </>
                            )}
                            {applyBlockReason && (
                              <>
                                <span className="list-row__meta-sep" />
                                <span className="learning-apply-block">{applyBlockReason}</span>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="list-row__trailing learning-candidate-actions">
                          {manualRecovery?.automationControlPath && (
                            <button
                              type="button"
                              data-testid={`learning-manual-recovery-${candidate.id}`}
                              className="btn-toolbar"
                              onClick={() => navigate(manualRecovery.automationControlPath!)}
                            >
                              处理
                            </button>
                          )}
                          {scheduleAdjustment?.automationControlPath && (
                            <button
                              type="button"
                              data-testid={`learning-schedule-adjustment-${candidate.id}`}
                              className="btn-toolbar"
                              onClick={() => navigate(scheduleAdjustment.automationControlPath!)}
                            >
                              查看详情
                            </button>
                          )}
                          {canEdit(candidate) && (
                            <button type="button" className="btn-toolbar" onClick={() => startEditCandidate(candidate)}>
                              <Edit3 size={14} />
                              编辑
                            </button>
                          )}
                          {canApprove(candidate) && (
                            <button
                              type="button"
                              className="btn-toolbar"
                              disabled={busy === `approve-${candidate.id}`}
                              onClick={() => void runCandidateAction(candidate, "approve")}
                            >
                              <Check size={14} />
                              批准
                            </button>
                          )}
                          {candidate.status === "approved" && applyBlockReason && (
                            <button type="button" className="btn-toolbar" disabled title={applyBlockReason}>
                              <ShieldAlert size={14} />
                              待补充
                            </button>
                          )}
                          {canApply(candidate) && (
                            <button
                              type="button"
                              className="btn-primary"
                              disabled={busy === `apply-${candidate.id}`}
                              onClick={() => void runCandidateAction(candidate, "apply")}
                            >
                              <Sparkles size={14} />
                              应用
                            </button>
                          )}
                          {candidate.status === "applied" && (
                            <button
                              type="button"
                              className="btn-toolbar"
                              disabled={busy === `rollback-${candidate.id}`}
                              onClick={() => void runCandidateAction(candidate, "rollback")}
                            >
                              <RotateCcw size={14} />
                              回滚
                            </button>
                          )}
                          {(candidate.status === "pending" || candidate.status === "approved") && (
                            <>
                              <button
                                type="button"
                                className="btn-toolbar"
                                disabled={busy === `reject-${candidate.id}`}
                                onClick={() => void runCandidateAction(candidate, "reject")}
                              >
                                <X size={14} />
                                拒绝
                              </button>
                              <button
                                type="button"
                                className="btn-toolbar"
                                disabled={busy === `quarantine-${candidate.id}`}
                                onClick={() => void runCandidateAction(candidate, "quarantine")}
                              >
                                <ShieldAlert size={14} />
                                隔离
                              </button>
                            </>
                          )}
                        </div>
                      </article>
                      );
                    })}
                  </div>
                </section>
              ))}
              {hasMoreCandidates && (
                <div className="learning-pagination">
                  <button
                    type="button"
                    className="btn-toolbar"
                    data-testid="learning-inbox-load-more"
                    disabled={loadingMore}
                    onClick={() => void loadMoreCandidates()}
                  >
                    <RefreshCw size={14} />
                    加载更多
                  </button>
                  <span>已加载 {candidates.length}{candidateTotal !== null ? ` / ${candidateTotal}` : ""} 条</span>
                </div>
              )}
            </section>

            <aside className="learning-edit-panel" data-testid="learning-edit-panel" aria-label="候选编辑">
              {editDraft ? (
                <div className="learning-edit-form">
                  <label>
                    <span>标题</span>
                    <input
                      className="input"
                      value={editDraft.title}
                      onChange={(event) => setEditDraft({ ...editDraft, title: event.target.value })}
                    />
                  </label>
                  <label>
                    <span>正文</span>
                    <textarea
                      className="textarea"
                      value={editDraft.body}
                      onChange={(event) => setEditDraft({ ...editDraft, body: event.target.value })}
                    />
                  </label>
                  <label>
                    <span>结构化 payload</span>
                    <textarea
                      className="textarea textarea--mono"
                      value={editDraft.structuredPayloadJson}
                      onChange={(event) => setEditDraft({ ...editDraft, structuredPayloadJson: event.target.value })}
                    />
                  </label>
                  <div className="learning-edit-actions">
                    <button type="button" className="btn-toolbar" onClick={() => setEditDraft(null)}>
                      <X size={14} />
                      取消
                    </button>
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={busy === `edit-${editDraft.candidateId}`}
                      onClick={() => void saveEditDraft()}
                    >
                      <Check size={14} />
                      保存
                    </button>
                  </div>
                </div>
              ) : (
                <div className="learning-edit-empty">选择候选后可编辑。</div>
              )}
            </aside>
          </div>
        )}
      </section>

      <style>{`
        .learning-inbox-page {
          min-width: 0;
        }

        .learning-inbox-page .page-header--sticky {
          align-items: flex-start;
          flex-direction: column;
        }

        .learning-inbox-page .page-header__lead {
          width: 100%;
        }

        .learning-inbox-actions {
          min-width: 0;
          width: 100%;
          flex-wrap: wrap;
          align-items: flex-start;
          justify-content: flex-start;
          gap: 8px;
        }

        .learning-inbox-metrics,
        .learning-inbox-toolbar {
          display: flex;
          align-items: center;
          justify-content: flex-start;
          gap: 8px;
          min-width: 0;
          flex-wrap: wrap;
        }

        .learning-inbox-metrics {
          max-width: 760px;
        }

        .learning-inbox-toolbar .btn-toolbar {
          flex: 0 0 auto;
          white-space: nowrap;
        }

        .learning-stat {
          flex: 0 0 auto;
          min-height: 32px;
          min-width: 76px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          padding: 0 10px;
          border: 1px solid rgba(255,255,255,0.08);
          border-radius: 8px;
          background: rgba(255,255,255,0.035);
          color: var(--text-muted);
          font-size: 12px;
          line-height: 1;
          white-space: nowrap;
        }

        .learning-stat strong {
          color: var(--text-primary);
          font-size: 16px;
        }

        .learning-stat span {
          white-space: nowrap;
        }

        .learning-inbox-content {
          display: grid;
          gap: 14px;
        }

        .learning-inbox-layout {
          display: grid;
          grid-template-columns: minmax(0, 1fr) minmax(300px, 360px);
          align-items: start;
          gap: 16px;
        }

        .learning-inbox-list,
        .learning-edit-panel {
          min-width: 0;
          display: grid;
          gap: 14px;
        }

        .learning-domain-section {
          min-width: 0;
          display: grid;
          gap: 8px;
        }

        .learning-pagination {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 12px;
          padding: 10px 0 2px;
          color: var(--text-muted);
          font-size: 12px;
        }

        .learning-domain-heading {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
        }

        .learning-domain-heading h3 {
          margin: 0;
          color: var(--text-primary);
          font-size: 14px;
          font-weight: 900;
        }

        .learning-domain-heading span {
          color: var(--text-muted);
          font-size: 12px;
          font-weight: 800;
        }

        .learning-candidate-row {
          align-items: flex-start;
        }

        .learning-candidate-row--dismissed,
        .learning-candidate-row--rejected,
        .learning-candidate-row--rolled_back {
          opacity: 0.72;
        }

        .learning-candidate-row--quarantined {
          border-color: rgba(248,113,113,0.35);
        }

        .learning-status {
          flex-shrink: 0;
          min-height: 22px;
          display: inline-flex;
          align-items: center;
          padding: 0 8px;
          border-radius: 999px;
          border: 1px solid rgba(255,255,255,0.08);
          color: var(--text-muted);
          font-size: 11px;
          font-weight: 900;
          background: rgba(255,255,255,0.035);
        }

        .learning-status--approved,
        .learning-status--applied {
          color: #bbf7d0;
          border-color: rgba(34,197,94,0.28);
          background: rgba(22,101,52,0.12);
        }

        .learning-status--quarantined {
          color: #fecaca;
          border-color: rgba(248,113,113,0.32);
          background: rgba(127,29,29,0.12);
        }

        .learning-apply-block {
          color: #fde68a;
          font-size: 12px;
          font-weight: 800;
        }

        .learning-recovery-badge {
          flex-shrink: 0;
          min-height: 22px;
          display: inline-flex;
          align-items: center;
          padding: 0 8px;
          border-radius: 999px;
          border: 1px solid rgba(248,113,113,0.32);
          color: #fecaca;
          font-size: 11px;
          font-weight: 900;
          background: rgba(127,29,29,0.12);
        }

        .learning-adjustment-badge {
          flex-shrink: 0;
          min-height: 22px;
          display: inline-flex;
          align-items: center;
          padding: 0 8px;
          border-radius: 999px;
          border: 1px solid rgba(250,204,21,0.28);
          color: #fde68a;
          font-size: 11px;
          font-weight: 900;
          background: rgba(113,63,18,0.12);
        }

        .learning-recovery-meta,
        .learning-adjustment-meta {
          color: #fbbf24;
          font-size: 12px;
          font-weight: 800;
        }

        .learning-candidate-actions {
          flex-wrap: wrap;
          justify-content: flex-end;
          gap: 6px;
        }

        .learning-candidate-actions .btn-toolbar,
        .learning-candidate-actions .btn-primary,
        .learning-edit-actions .btn-toolbar,
        .learning-edit-actions .btn-primary,
        .learning-pagination .btn-toolbar {
          flex: 0 0 auto;
          white-space: nowrap;
        }

        .learning-edit-panel {
          position: sticky;
          top: 92px;
          padding: 12px;
          border: 1px solid rgba(255,255,255,0.08);
          border-radius: 8px;
          background: rgba(255,255,255,0.025);
        }

        .learning-edit-form {
          display: grid;
          gap: 12px;
        }

        .learning-edit-form label {
          display: grid;
          gap: 6px;
          color: var(--text-muted);
          font-size: 12px;
          font-weight: 800;
        }

        .learning-edit-form .textarea {
          min-height: 150px;
          resize: vertical;
        }

        .learning-edit-form .textarea--mono {
          min-height: 120px;
          font-family: var(--font-mono);
        }

        .learning-edit-actions {
          display: flex;
          justify-content: flex-end;
          gap: 8px;
        }

        .learning-edit-empty {
          min-height: 120px;
          display: grid;
          place-items: center;
          color: var(--text-muted);
          font-size: 13px;
          text-align: center;
        }

        @media (max-width: 1180px) {
          .learning-inbox-layout {
            grid-template-columns: 1fr;
          }

          .learning-edit-panel {
            position: static;
          }
        }
      `}</style>
    </main>
  );
}
