import type {
  AwarenessAuditEvent,
  AwarenessScope,
  LongRunKind,
  LongRunRecord,
  LongRunStatus,
} from "@shared/contracts";
import { randomUUID } from "node:crypto";
import type { TimeOrchestrationDatabase } from "./time-orchestration-database";

const TERMINAL_LONG_RUN_STATUSES = new Set<LongRunStatus>(["succeeded", "failed", "cancelled", "lost"]);
const INTERRUPTED_LONG_RUN_MESSAGE = "应用上次退出，中断了后台长运行任务；请按需重试。";

function parseLedger(row: Record<string, unknown>): LongRunRecord {
  return JSON.parse(String(row.payload_json)) as LongRunRecord;
}

function parseAuditEvent(row: Record<string, unknown>): AwarenessAuditEvent {
  const payload = row.payload_json ? JSON.parse(String(row.payload_json)) : {};
  return {
    id: String(row.id),
    ledgerRecordId: String(row.ledger_record_id),
    timestamp: String(row.timestamp),
    action: String(row.action),
    actor: String(row.actor) as AwarenessAuditEvent["actor"],
    riskLevel: String(row.risk_level) as AwarenessAuditEvent["riskLevel"],
    approvalStatus: String(row.approval_status) as AwarenessAuditEvent["approvalStatus"],
    detail: String(row.detail),
    standingOrderId: row.standing_order_id ? String(row.standing_order_id) : undefined,
    policyDecisionReason: payload.policyDecisionReason,
  };
}

/** 判断长运行记录是否已经终结，避免 workflow 异步回调覆盖用户取消结果。 */
function isTerminalLongRunStatus(status: LongRunStatus): boolean {
  return TERMINAL_LONG_RUN_STATUSES.has(status);
}

export function createLongRunLedger(db: TimeOrchestrationDatabase) {
  async function upsertRecord(record: LongRunRecord): Promise<void> {
    db.run(
      `INSERT INTO long_run_ledger (
        id, kind, source_id, scope_kind, owner_id, status,
        started_at, finished_at, last_heartbeat_at, delivery_status,
        payload_json, created_at, updated_at
      ) VALUES (
        @id, @kind, @source_id, @scope_kind, @owner_id, @status,
        @started_at, @finished_at, @last_heartbeat_at, @delivery_status,
        @payload_json, @created_at, @updated_at
      )
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        finished_at = excluded.finished_at,
        last_heartbeat_at = excluded.last_heartbeat_at,
        delivery_status = excluded.delivery_status,
        payload_json = excluded.payload_json,
        updated_at = excluded.updated_at`,
      {
        id: record.id,
        kind: record.kind,
        source_id: record.sourceId,
        scope_kind: record.scope.kind,
        owner_id: record.scope.ownerId ?? null,
        status: record.status,
        started_at: record.startedAt,
        finished_at: record.finishedAt ?? null,
        last_heartbeat_at: record.lastHeartbeatAt ?? null,
        delivery_status: record.deliveryStatus,
        payload_json: JSON.stringify(record),
        created_at: record.createdAt,
        updated_at: record.updatedAt,
      },
    );
  }

  function createRecord(
    kind: LongRunKind,
    sourceId: string,
    scope: AwarenessScope,
    status: LongRunStatus = "queued",
    options?: Pick<LongRunRecord, "sourceTitle" | "parentRecordId" | "notifyPolicy" | "deliveryTarget">,
  ): LongRunRecord {
    const now = new Date().toISOString();
    return {
      id: randomUUID(),
      kind,
      sourceId,
      sourceTitle: options?.sourceTitle,
      parentRecordId: options?.parentRecordId,
      scope,
      status,
      startedAt: now,
      notifyPolicy: options?.notifyPolicy,
      deliveryTarget: options?.deliveryTarget,
      deliveryStatus: "not_required",
      createdAt: now,
      updatedAt: now,
    };
  }

  async function finishRecord(
    id: string,
    status: LongRunStatus,
    result?: { summary?: string; error?: string; workflowRunId?: string },
  ): Promise<void> {
    const row = db.queryOne("SELECT payload_json FROM long_run_ledger WHERE id = @id", { id });
    if (!row) return;
    const record = parseLedger(row);
    const now = new Date().toISOString();
    const updated: LongRunRecord = {
      ...record,
      status,
      finishedAt: now,
      lastHeartbeatAt: now,
      resultSummary: result?.summary,
      error: result?.error,
      workflowRunId: result?.workflowRunId ?? record.workflowRunId,
      deliveryStatus: "pending",
      updatedAt: now,
    };
    await upsertRecord(updated);
  }

  /** 把已启动的 workflow run 绑定到现有长运行记录，但保持记录运行中等待真实终态。 */
  async function attachWorkflowRun(id: string, workflowRunId: string): Promise<void> {
    const row = db.queryOne("SELECT payload_json FROM long_run_ledger WHERE id = @id", { id });
    if (!row) {
      console.warn("[long-run-ledger] 绑定工作流运行失败：长运行记录不存在", {
        ledgerRecordId: id,
        workflowRunId,
      });
      return;
    }
    const record = parseLedger(row);
    const now = new Date().toISOString();
    const updated: LongRunRecord = {
      ...record,
      workflowRunId,
      lastHeartbeatAt: now,
      updatedAt: now,
    };
    await upsertRecord(updated);
    console.info("[long-run-ledger] 已绑定工作流运行到长运行记录", {
      ledgerRecordId: id,
      workflowRunId,
      status: updated.status,
    });
  }

  /** 按 workflowRunId 查找关联的长运行记录，用于工作流异步终态回写。 */
  function listRecordsByWorkflowRunId(workflowRunId: string): LongRunRecord[] {
    const pattern = `%"workflowRunId":"${workflowRunId}"%`;
    return db
      .queryAll("SELECT payload_json FROM long_run_ledger WHERE payload_json LIKE @pattern", { pattern })
      .map(parseLedger)
      .filter((record) => record.workflowRunId === workflowRunId);
  }

  /** workflow 进入终态时关闭所有关联账本记录，并跳过已经被用户取消/终结的记录。 */
  async function finishRecordsByWorkflowRunId(
    workflowRunId: string,
    status: LongRunStatus,
    result?: { summary?: string; error?: string },
  ): Promise<void> {
    const records = listRecordsByWorkflowRunId(workflowRunId);
    if (records.length === 0) {
      console.info("[long-run-ledger] 未找到需要回写的工作流长运行记录", { workflowRunId, status });
      return;
    }
    const now = new Date().toISOString();
    for (const record of records) {
      if (isTerminalLongRunStatus(record.status)) {
        console.info("[long-run-ledger] 跳过已终结的工作流长运行记录", {
          ledgerRecordId: record.id,
          workflowRunId,
          existingStatus: record.status,
          nextStatus: status,
        });
        continue;
      }
      const updated: LongRunRecord = {
        ...record,
        status,
        finishedAt: now,
        lastHeartbeatAt: now,
        resultSummary: result?.summary,
        error: result?.error,
        deliveryStatus: "pending",
        updatedAt: now,
      };
      await upsertRecord(updated);
      console.info("[long-run-ledger] 已按工作流终态关闭长运行记录", {
        ledgerRecordId: record.id,
        workflowRunId,
        status,
      });
    }
  }

  /** workflow 进入等待输入等非终态时，只更新状态和心跳，不写 finishedAt。 */
  async function updateRecordsByWorkflowRunId(
    workflowRunId: string,
    status: LongRunStatus,
    result?: { summary?: string; error?: string },
  ): Promise<void> {
    const records = listRecordsByWorkflowRunId(workflowRunId);
    if (records.length === 0) {
      console.info("[long-run-ledger] 未找到需要更新状态的工作流长运行记录", { workflowRunId, status });
      return;
    }
    const now = new Date().toISOString();
    for (const record of records) {
      if (isTerminalLongRunStatus(record.status)) {
        console.info("[long-run-ledger] 跳过已终结的工作流长运行状态更新", {
          ledgerRecordId: record.id,
          workflowRunId,
          existingStatus: record.status,
          nextStatus: status,
        });
        continue;
      }
      const updated: LongRunRecord = {
        ...record,
        status,
        lastHeartbeatAt: now,
        resultSummary: result?.summary ?? record.resultSummary,
        error: result?.error ?? record.error,
        deliveryStatus: "pending",
        updatedAt: now,
      };
      await upsertRecord(updated);
      console.info("[long-run-ledger] 已按工作流非终态更新长运行记录", {
        ledgerRecordId: record.id,
        workflowRunId,
        status,
      });
    }
  }

  async function writeAuditEvent(event: Omit<AwarenessAuditEvent, "id">): Promise<void> {
    const id = randomUUID();
    db.run(
      `INSERT INTO awareness_audit_events (
        id, ledger_record_id, timestamp, action, actor,
        risk_level, approval_status, detail, standing_order_id, payload_json
      ) VALUES (
        @id, @ledger_record_id, @timestamp, @action, @actor,
        @risk_level, @approval_status, @detail, @standing_order_id, @payload_json
      )`,
      {
        id,
        ledger_record_id: event.ledgerRecordId,
        timestamp: event.timestamp,
        action: event.action,
        actor: event.actor,
        risk_level: event.riskLevel,
        approval_status: event.approvalStatus,
        detail: event.detail,
        standing_order_id: event.standingOrderId ?? null,
        payload_json: JSON.stringify({ policyDecisionReason: event.policyDecisionReason }),
      },
    );
  }

  async function listRecords(query?: {
    kind?: LongRunKind;
    status?: LongRunStatus;
    deliveryStatus?: LongRunRecord["deliveryStatus"];
    limit?: number;
  }): Promise<LongRunRecord[]> {
    const conditions: string[] = [];
    const params: Record<string, unknown> = {};
    if (query?.kind) {
      conditions.push("kind = @kind");
      params.kind = query.kind;
    }
    if (query?.status) {
      conditions.push("status = @status");
      params.status = query.status;
    }
    if (query?.deliveryStatus) {
      conditions.push("delivery_status = @delivery_status");
      params.delivery_status = query.deliveryStatus;
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const limit = query?.limit ?? 50;
    return db
      .queryAll(
        `SELECT payload_json FROM long_run_ledger ${where} ORDER BY started_at DESC LIMIT @limit`,
        { ...params, limit },
      )
      .map(parseLedger);
  }

  async function getRecord(id: string): Promise<LongRunRecord | null> {
    const row = db.queryOne("SELECT payload_json FROM long_run_ledger WHERE id = @id", { id });
    return row ? parseLedger(row) : null;
  }

  /** 按来源查找最近一条长运行记录，用于同一后台任务跨状态更新而不是重复建账。 */
  async function getRecordBySource(kind: LongRunKind, sourceId: string): Promise<LongRunRecord | null> {
    const row = db.queryOne(
      `SELECT payload_json FROM long_run_ledger
       WHERE kind = @kind AND source_id = @sourceId
       ORDER BY updated_at DESC
       LIMIT 1`,
      { kind, sourceId },
    );
    return row ? parseLedger(row) : null;
  }

  async function listAuditEvents(ledgerRecordId: string): Promise<AwarenessAuditEvent[]> {
    return db
      .queryAll(
        "SELECT * FROM awareness_audit_events WHERE ledger_record_id = @id ORDER BY timestamp ASC",
        { id: ledgerRecordId },
      )
      .map(parseAuditEvent);
  }

  async function markDelivered(id: string): Promise<void> {
    const row = db.queryOne("SELECT payload_json FROM long_run_ledger WHERE id = @id", { id });
    if (!row) return;
    const record = parseLedger(row);
    const updated: LongRunRecord = {
      ...record,
      deliveryStatus: "delivered",
      updatedAt: new Date().toISOString(),
    };
    await upsertRecord(updated);
  }

  /** 启动时收尾上次进程遗留的 running 长运行记录，避免 Today 和恢复面板一直显示伪运行态。 */
  async function recoverInterruptedRunningRecords(recoveredAt = new Date().toISOString()): Promise<{ records: number }> {
    const rows = db.queryAll(
      "SELECT payload_json FROM long_run_ledger WHERE status = @status",
      { status: "running" },
    );
    let records = 0;
    db.batch(() => {
      for (const row of rows) {
        const record = parseLedger(row);
        const updated: LongRunRecord = {
          ...record,
          status: "lost",
          finishedAt: recoveredAt,
          lastHeartbeatAt: recoveredAt,
          resultSummary: record.resultSummary ?? INTERRUPTED_LONG_RUN_MESSAGE,
          error: record.error ?? INTERRUPTED_LONG_RUN_MESSAGE,
          deliveryStatus: record.notifyPolicy === "silent" ? "not_required" : "pending",
          updatedAt: recoveredAt,
        };
        db.run(
          `UPDATE long_run_ledger
           SET status = @status,
               finished_at = @finished_at,
               last_heartbeat_at = @last_heartbeat_at,
               delivery_status = @delivery_status,
               payload_json = @payload_json,
               updated_at = @updated_at
           WHERE id = @id
             AND status = @running_status`,
          {
            id: record.id,
            status: updated.status,
            finished_at: updated.finishedAt,
            last_heartbeat_at: updated.lastHeartbeatAt,
            delivery_status: updated.deliveryStatus,
            payload_json: JSON.stringify(updated),
            updated_at: updated.updatedAt,
            running_status: "running",
          },
        );
        const changeRow = db.queryOne("SELECT changes() AS count") as Record<string, unknown> | null;
        if (Number(changeRow?.count ?? 0) === 1) {
          records += 1;
        }
      }
    });
    console.info("[long-run-ledger] 已恢复中断的长运行记录", { records, recoveredAt });
    return { records };
  }

  return {
    upsertRecord,
    createRecord,
    finishRecord,
    attachWorkflowRun,
    updateRecordsByWorkflowRunId,
    finishRecordsByWorkflowRunId,
    writeAuditEvent,
    listRecords,
    getRecord,
    getRecordBySource,
    listAuditEvents,
    markDelivered,
    recoverInterruptedRunningRecords,
  };
}

export type LongRunLedgerService = ReturnType<typeof createLongRunLedger>;
