import type { AgentTask, LongRunRecord, LongRunStatus } from "@shared/contracts";
import type { LongRunLedgerService } from "./long-run-ledger";

const TERMINAL_AGENT_TASK_LONG_RUN_STATUSES = new Set<LongRunStatus>(["succeeded", "failed", "cancelled"]);

/** 判断 AgentTask 状态是否应让用户在补偿入口看到。 */
function shouldDeliverAgentTaskStatus(status: LongRunStatus): boolean {
  return status === "waiting_user" || TERMINAL_AGENT_TASK_LONG_RUN_STATUSES.has(status);
}

/** 根据 AgentTask 状态选择提醒目标，等待用户时更靠近即时提示。 */
function resolveAgentTaskDeliveryTarget(status: LongRunStatus): LongRunRecord["deliveryTarget"] {
  return status === "waiting_user" ? "dock_badge" : "today_catchup";
}

/** 将 AgentTask 状态同步到同一条 LongRun 记录，避免用户看到重复后台任务。 */
export async function syncAgentTaskLongRunStatus(
  ledger: LongRunLedgerService,
  task: AgentTask,
): Promise<void> {
  const status = task.status as LongRunStatus;
  const existing = await ledger.getRecordBySource("agent_task", task.id);
  const now = new Date().toISOString();
  const base = existing ?? ledger.createRecord("agent_task", task.id, { kind: "personal" }, status, {
    sourceTitle: task.title,
    notifyPolicy: "state_changes",
    deliveryTarget: resolveAgentTaskDeliveryTarget(status),
  });
  const terminal = TERMINAL_AGENT_TASK_LONG_RUN_STATUSES.has(status);
  const updated: LongRunRecord = {
    ...base,
    sourceTitle: task.title,
    status,
    finishedAt: terminal ? base.finishedAt ?? now : undefined,
    lastHeartbeatAt: now,
    resultSummary: task.resultSummary ?? undefined,
    error: task.error ?? undefined,
    notifyPolicy: "state_changes",
    deliveryTarget: resolveAgentTaskDeliveryTarget(status),
    deliveryStatus: shouldDeliverAgentTaskStatus(status) ? "pending" : "not_required",
    updatedAt: now,
  };
  await ledger.upsertRecord(updated);
  console.info("[agent-task-long-run] 已同步助手任务长运行状态", {
    taskId: task.id,
    ledgerRecordId: updated.id,
    status,
    reusedRecord: Boolean(existing),
  });
}
