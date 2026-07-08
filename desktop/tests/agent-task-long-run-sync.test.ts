import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";

import type { AgentTask } from "@shared/contracts";

import { TimeOrchestrationDatabase } from "../src/main/services/time-orchestration-database";
import { createLongRunLedger } from "../src/main/services/long-run-ledger";
import { syncAgentTaskLongRunStatus } from "../src/main/services/agent-task-long-run-sync";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
});

/** 创建临时长任务台账，避免测试污染用户数据。 */
async function createLedger() {
  const dir = mkdtempSync(join(tmpdir(), "myclaw-agent-task-long-run-"));
  tempDirs.push(dir);
  const db = await TimeOrchestrationDatabase.create(join(dir, "time.db"));
  return { db, ledger: createLongRunLedger(db) };
}

/** 构造助手任务快照，只保留长任务同步需要的字段。 */
function createTask(overrides: Partial<AgentTask> = {}): AgentTask {
  return {
    id: "task-1",
    sourceSessionId: "session-1",
    title: "整理失败任务",
    instruction: "检查失败任务并给出恢复建议",
    mode: "delegate",
    status: "running",
    assigneeIds: ["sp-1"],
    childSessionIds: {},
    resultSummary: null,
    error: null,
    createdAt: "2026-05-12T00:00:00.000Z",
    updatedAt: "2026-05-12T00:00:00.000Z",
    ...overrides,
  };
}

describe("agent task long-run sync", () => {
  it("updates one ledger record across agent task state changes", async () => {
    const { db, ledger } = await createLedger();
    try {
      await syncAgentTaskLongRunStatus(ledger, createTask({ status: "running" }));
      await syncAgentTaskLongRunStatus(ledger, createTask({ status: "waiting_user" }));
      await syncAgentTaskLongRunStatus(ledger, createTask({
        status: "failed",
        error: "模型超时",
      }));

      const records = await ledger.listRecords({ kind: "agent_task" });

      expect(records).toHaveLength(1);
      expect(records[0]).toMatchObject({
        kind: "agent_task",
        sourceId: "task-1",
        sourceTitle: "整理失败任务",
        status: "failed",
        error: "模型超时",
        deliveryStatus: "pending",
      });
      expect(records[0]?.finishedAt).toBeTruthy();
    } finally {
      db.close();
    }
  });
});
