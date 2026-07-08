import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";

import { TimeOrchestrationDatabase } from "../src/main/services/time-orchestration-database";
import { createLongRunLedger } from "../src/main/services/long-run-ledger";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
});

/** 创建临时长任务台账，避免测试污染用户数据。 */
async function createLedger() {
  const dir = mkdtempSync(join(tmpdir(), "myclaw-long-run-ledger-"));
  tempDirs.push(dir);
  const db = await TimeOrchestrationDatabase.create(join(dir, "time.db"));
  return { db, ledger: createLongRunLedger(db) };
}

describe("long run ledger awareness integration", () => {
  it("creates awareness records with source title and delivery metadata", async () => {
    const { db, ledger } = await createLedger();
    try {
      const record = ledger.createRecord("awareness_routine", "routine-1", { kind: "personal" }, "running", {
        sourceTitle: "个人值守",
        notifyPolicy: "state_changes",
        deliveryTarget: "today_catchup",
      });

      await ledger.upsertRecord(record);
      const stored = await ledger.getRecord(record.id);

      expect(stored?.sourceTitle).toBe("个人值守");
      expect(stored?.notifyPolicy).toBe("state_changes");
      expect(stored?.deliveryTarget).toBe("today_catchup");
    } finally {
      db.close();
    }
  });

  it("lists pending delivery records for catch-up surfaces", async () => {
    const { db, ledger } = await createLedger();
    try {
      const record = ledger.createRecord("awareness_routine", "routine-1", { kind: "personal" }, "running");
      await ledger.upsertRecord(record);
      await ledger.finishRecord(record.id, "succeeded", { summary: "值守完成" });

      const pending = await ledger.listRecords({ deliveryStatus: "pending" });

      expect(pending).toHaveLength(1);
      expect(pending[0]?.resultSummary).toBe("值守完成");
    } finally {
      db.close();
    }
  });

  it("marks delivered records so they do not reappear as pending", async () => {
    const { db, ledger } = await createLedger();
    try {
      const record = ledger.createRecord("awareness_routine", "routine-1", { kind: "personal" }, "running");
      await ledger.upsertRecord(record);
      await ledger.finishRecord(record.id, "succeeded", { summary: "值守完成" });
      await ledger.markDelivered(record.id);

      const pending = await ledger.listRecords({ deliveryStatus: "pending" });
      const delivered = await ledger.getRecord(record.id);

      expect(pending).toHaveLength(0);
      expect(delivered?.deliveryStatus).toBe("delivered");
    } finally {
      db.close();
    }
  });

  it("keeps workflow-backed schedule jobs running until the linked workflow settles", async () => {
    const { db, ledger } = await createLedger();
    try {
      const record = ledger.createRecord("schedule_job", "job-workflow", { kind: "personal" }, "running", {
        sourceTitle: "工作流巡检",
      });
      await ledger.upsertRecord(record);

      await ledger.attachWorkflowRun(record.id, "workflow-run-1");
      const linked = await ledger.getRecord(record.id);

      expect(linked?.status).toBe("running");
      expect(linked?.finishedAt).toBeUndefined();
      expect(linked?.workflowRunId).toBe("workflow-run-1");

      await ledger.finishRecordsByWorkflowRunId("workflow-run-1", "succeeded", { summary: "工作流执行完成" });
      const settled = await ledger.getRecord(record.id);

      expect(settled?.status).toBe("succeeded");
      expect(settled?.finishedAt).toBeTruthy();
      expect(settled?.resultSummary).toBe("工作流执行完成");
    } finally {
      db.close();
    }
  });

  it("marks a linked workflow run as waiting_user without finishing the schedule record", async () => {
    const { db, ledger } = await createLedger();
    try {
      const record = ledger.createRecord("schedule_job", "job-workflow", { kind: "personal" }, "running", {
        sourceTitle: "工作流巡检",
      });
      await ledger.upsertRecord(record);
      await ledger.attachWorkflowRun(record.id, "workflow-run-1");

      await ledger.updateRecordsByWorkflowRunId("workflow-run-1", "waiting_user", { summary: "等待用户输入" });
      const waiting = await ledger.getRecord(record.id);

      expect(waiting?.status).toBe("waiting_user");
      expect(waiting?.finishedAt).toBeUndefined();
      expect(waiting?.resultSummary).toBe("等待用户输入");
      expect(waiting?.deliveryStatus).toBe("pending");
    } finally {
      db.close();
    }
  });

  it("does not overwrite a user-cancelled workflow-backed schedule record when workflow later settles", async () => {
    const { db, ledger } = await createLedger();
    try {
      const record = ledger.createRecord("schedule_job", "job-workflow", { kind: "personal" }, "running", {
        sourceTitle: "工作流巡检",
      });
      await ledger.upsertRecord(record);
      await ledger.attachWorkflowRun(record.id, "workflow-run-1");
      await ledger.finishRecord(record.id, "cancelled", { summary: "用户取消" });

      await ledger.finishRecordsByWorkflowRunId("workflow-run-1", "succeeded", { summary: "工作流执行完成" });
      const settled = await ledger.getRecord(record.id);

      expect(settled?.status).toBe("cancelled");
      expect(settled?.resultSummary).toBe("用户取消");
    } finally {
      db.close();
    }
  });

  it("marks stale running records lost on startup so recovery surfaces can retry them", async () => {
    const { db, ledger } = await createLedger();
    try {
      const running = ledger.createRecord("schedule_job", "job-stale", { kind: "personal" }, "running", {
        sourceTitle: "中断巡检",
        notifyPolicy: "state_changes",
        deliveryTarget: "today_catchup",
      });
      const waiting = ledger.createRecord("schedule_job", "job-waiting", { kind: "personal" }, "waiting_user", {
        sourceTitle: "等待输入",
      });
      await ledger.upsertRecord(running);
      await ledger.upsertRecord(waiting);

      const recovered = await ledger.recoverInterruptedRunningRecords("2026-04-20T07:03:00.000Z");
      const stale = await ledger.getRecord(running.id);
      const stillWaiting = await ledger.getRecord(waiting.id);

      expect(recovered).toEqual({ records: 1 });
      expect(stale).toMatchObject({
        status: "lost",
        finishedAt: "2026-04-20T07:03:00.000Z",
        lastHeartbeatAt: "2026-04-20T07:03:00.000Z",
        deliveryStatus: "pending",
        error: "应用上次退出，中断了后台长运行任务；请按需重试。",
      });
      expect(stillWaiting?.status).toBe("waiting_user");
    } finally {
      db.close();
    }
  });
});
