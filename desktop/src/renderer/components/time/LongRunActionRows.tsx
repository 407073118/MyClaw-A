import React, { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCcw, RotateCcw, XCircle } from "lucide-react";

import type { LongRunRecord, LongRunStatus } from "@shared/contracts";

const DEFAULT_LIMIT = 8;
const ACTIONABLE_STATUSES = new Set<LongRunStatus>(["queued", "running", "waiting_user", "failed", "lost"]);
const RETRYABLE_STATUSES = new Set<LongRunStatus>(["failed", "lost"]);
const CANCELLABLE_STATUSES = new Set<LongRunStatus>(["queued", "running", "waiting_user"]);

const STATUS_LABELS: Record<LongRunStatus, string> = {
  queued: "排队中",
  running: "运行中",
  waiting_user: "等用户",
  succeeded: "已完成",
  failed: "失败",
  cancelled: "已取消",
  lost: "失联",
};

const KIND_LABELS: Record<LongRunRecord["kind"], string> = {
  agent_task: "Agent Task",
  schedule_job: "定时任务",
  workflow_run: "工作流",
  model_background: "后台模型",
  awareness_routine: "值守规则",
  session_turn: "会话",
};

type LongRunActionResult = {
  ok: boolean;
  error?: string;
};

type LongRunActionRowsProps = {
  limit?: number;
  className?: string;
  onActionableCountChange?: (count: number) => void;
  onActionableRecordsChange?: (records: LongRunRecord[]) => void;
};

/** 判断长运行记录是否仍需要用户看见并处理。 */
function isActionableLongRun(record: LongRunRecord): boolean {
  return ACTIONABLE_STATUSES.has(record.status);
}

/** 取用户最需要看的长运行摘要，优先显示错误，再显示结果摘要。 */
function resolveLongRunSummary(record: LongRunRecord): string {
  return record.error ?? record.resultSummary ?? record.sourceId;
}

/** 按状态选择稳定的状态点颜色，保持和 Today 列表视觉语言一致。 */
function statusDotClass(status: LongRunStatus): string {
  if (status === "failed" || status === "lost") return "long-run-action-rows__dot long-run-action-rows__dot--red";
  if (status === "running" || status === "waiting_user") return "long-run-action-rows__dot long-run-action-rows__dot--yellow";
  return "long-run-action-rows__dot";
}

/** 校验主进程动作返回值，避免 ok:false 被当成成功刷新。 */
function ensureLongRunActionSucceeded(result: LongRunActionResult, fallbackMessage: string): void {
  if (!result.ok) {
    throw new Error(result.error ?? fallbackMessage);
  }
}

/** 展示最近可操作的后台长运行任务，并把重试/取消接到真实 IPC。 */
export default function LongRunActionRows({
  limit = DEFAULT_LIMIT,
  className = "",
  onActionableCountChange,
  onActionableRecordsChange,
}: LongRunActionRowsProps) {
  const [records, setRecords] = useState<LongRunRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actingId, setActingId] = useState<string | null>(null);

  const actionableRecords = useMemo(
    () => records.filter(isActionableLongRun).slice(0, limit),
    [limit, records],
  );

  useEffect(() => {
    onActionableCountChange?.(actionableRecords.length);
  }, [actionableRecords.length, onActionableCountChange]);

  useEffect(() => {
    onActionableRecordsChange?.(actionableRecords);
  }, [actionableRecords, onActionableRecordsChange]);

  /** 从主进程刷新长运行记录，失败时保留当前 UI 并展示轻量错误。 */
  const loadRecords = useCallback(async () => {
    const api = window.myClawAPI?.longRun;
    if (!api?.list) {
      console.info("[long-run-action-rows] 长运行 API 不可用，跳过后台任务加载");
      setError("后台运行控制不可用");
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const result = await api.list({ limit: Math.max(limit * 2, DEFAULT_LIMIT) });
      setRecords(result.items);
      setError(null);
      console.info("[long-run-action-rows] 已刷新后台长运行任务", {
        total: result.items.length,
      });
    } catch (loadError) {
      const message = loadError instanceof Error ? loadError.message : String(loadError);
      console.warn("[long-run-action-rows] 刷新后台长运行任务失败", { error: message });
      setError(message);
    } finally {
      setLoading(false);
    }
  }, [limit]);

  useEffect(() => {
    void loadRecords();
  }, [loadRecords]);

  /** 调用重试 IPC 后刷新列表，让用户看到状态变化。 */
  async function handleRetry(record: LongRunRecord): Promise<void> {
    const api = window.myClawAPI?.longRun;
    if (!api?.retry) return;
    setActingId(record.id);
    try {
      console.info("[long-run-action-rows] 用户重试后台长运行任务", {
        ledgerRecordId: record.id,
        kind: record.kind,
      });
      const result = await api.retry(record.id);
      ensureLongRunActionSucceeded(result, "重试后台长运行任务失败");
      await loadRecords();
    } catch (retryError) {
      const message = retryError instanceof Error ? retryError.message : String(retryError);
      console.warn("[long-run-action-rows] 重试后台长运行任务失败", {
        ledgerRecordId: record.id,
        error: message,
      });
      setError(message);
    } finally {
      setActingId(null);
    }
  }

  /** 调用取消 IPC 后刷新列表；主进程会返回是否命中了真实活跃运行。 */
  async function handleCancel(record: LongRunRecord): Promise<void> {
    const api = window.myClawAPI?.longRun;
    if (!api?.cancel) return;
    setActingId(record.id);
    try {
      const result = await api.cancel(record.id);
      ensureLongRunActionSucceeded(result, "取消后台长运行任务失败");
      console.info("[long-run-action-rows] 用户取消后台长运行任务", {
        ledgerRecordId: record.id,
        kind: record.kind,
        cancelledActiveRun: result.cancelledActiveRun ?? false,
        cancelledWorkflowRun: result.cancelledWorkflowRun ?? false,
      });
      await loadRecords();
    } catch (cancelError) {
      const message = cancelError instanceof Error ? cancelError.message : String(cancelError);
      console.warn("[long-run-action-rows] 取消后台长运行任务失败", {
        ledgerRecordId: record.id,
        error: message,
      });
      setError(message);
    } finally {
      setActingId(null);
    }
  }

  if (loading && records.length === 0) {
    return (
      <div className={`long-run-action-rows ${className}`} data-testid="long-run-action-rows">
        <p className="long-run-action-rows__muted">正在读取后台运行...</p>
      </div>
    );
  }

  if (!loading && actionableRecords.length === 0) {
    return null;
  }

  return (
    <div className={`long-run-action-rows ${className}`} data-testid="long-run-action-rows">
      <div className="long-run-action-rows__header">
        <strong>后台运行</strong>
        <button type="button" className="btn-toolbar" onClick={() => void loadRecords()} title="刷新后台运行">
          <RefreshCcw size={14} />
          刷新
        </button>
      </div>
      {error ? <p className="long-run-action-rows__error">{error}</p> : null}
      <div className="long-run-action-rows__list">
        {actionableRecords.map((record) => (
          <article key={record.id} className="list-row long-run-action-rows__row">
            <div className="list-row__lead">
              <span className={statusDotClass(record.status)} />
            </div>
            <div className="list-row__main">
              <div className="list-row__title-row">
                <strong className="list-row__title">{record.sourceTitle ?? KIND_LABELS[record.kind]}</strong>
                <span className="tag tag--muted">{KIND_LABELS[record.kind]}</span>
                <span className={record.status === "failed" || record.status === "lost" ? "tag tag--danger" : "tag tag--warning"}>
                  {STATUS_LABELS[record.status]}
                </span>
              </div>
              <div className="list-row__meta-row">
                <span>{resolveLongRunSummary(record)}</span>
              </div>
            </div>
            <div className="list-row__trailing long-run-action-rows__actions">
              {RETRYABLE_STATUSES.has(record.status) ? (
                <button
                  type="button"
                  className="btn-toolbar"
                  disabled={actingId === record.id}
                  onClick={() => void handleRetry(record)}
                >
                  <RotateCcw size={14} />
                  重试
                </button>
              ) : null}
              {CANCELLABLE_STATUSES.has(record.status) ? (
                <button
                  type="button"
                  className="btn-toolbar"
                  disabled={actingId === record.id}
                  onClick={() => void handleCancel(record)}
                >
                  <XCircle size={14} />
                  取消
                </button>
              ) : null}
            </div>
          </article>
        ))}
      </div>
      <style>{`
        .long-run-action-rows { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
        .long-run-action-rows__header { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
        .long-run-action-rows__header strong { color: var(--text-primary); font-size: 13px; }
        .long-run-action-rows__list { display: flex; flex-direction: column; gap: 8px; }
        .long-run-action-rows__row { min-height: 58px; padding: 10px 12px; background: rgba(255,255,255,0.025); }
        .long-run-action-rows__row .list-row__meta-row { color: var(--text-muted); font-size: 12px; line-height: 1.4; }
        .long-run-action-rows__actions { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
        .long-run-action-rows__actions .btn-toolbar { display: inline-flex; align-items: center; gap: 5px; }
        .long-run-action-rows__dot { width: 8px; height: 8px; border-radius: 999px; background: var(--accent-cyan, #06b6d4); }
        .long-run-action-rows__dot--red { background: var(--status-red, #ef4444); }
        .long-run-action-rows__dot--yellow { background: var(--status-yellow, #f59e0b); }
        .long-run-action-rows__muted,
        .long-run-action-rows__error { margin: 0; padding: 8px 10px; border: 1px dashed var(--glass-border); border-radius: 8px; color: var(--text-muted); font-size: 12px; }
        .long-run-action-rows__error { color: #fca5a5; border-color: rgba(248,113,113,0.25); background: rgba(248,113,113,0.06); }
      `}</style>
    </div>
  );
}
