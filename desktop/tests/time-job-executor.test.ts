import { describe, expect, it } from "vitest";

import { createTimeJobExecutor } from "../src/main/services/time-job-executor";

describe("time job executor", () => {
  it("starts a workflow run when a silicon-person schedule job becomes due", async () => {
    const started: Array<{ workflowId: string; siliconPersonId?: string; sourceLongRunRecordId?: string }> = [];
    const executor = createTimeJobExecutor({
      startWorkflowRun: async (input) => {
        started.push(input);
        return { runId: "workflow-run-1" };
      },
      sendSiliconPersonMessage: async () => undefined,
      runAssistantPrompt: async () => ({ outputSummary: "", sessionId: "" }),
    });

    const result = await executor.execute(
      {
        id: "job-1",
        kind: "schedule_job",
        title: "周报执行",
        scheduleKind: "interval",
        timezone: "Asia/Shanghai",
        ownerScope: "silicon_person",
        ownerId: "sp-1",
        status: "scheduled",
        source: "manual",
        intervalMinutes: 60,
        executor: "workflow",
        executorTargetId: "wf-1",
        nextRunAt: "2026-04-20T01:00:00.000Z",
        createdAt: "2026-04-18T00:00:00.000Z",
        updatedAt: "2026-04-18T00:00:00.000Z",
      },
      { ledgerRecordId: "ledger-workflow" },
    );

    expect(started).toEqual([
      {
        workflowId: "wf-1",
        siliconPersonId: "sp-1",
        sourceLongRunRecordId: "ledger-workflow",
      },
    ]);
    expect(result).toEqual({ workflowRunId: "workflow-run-1" });
  });

  it("returns sessionId from runAssistantPrompt when executing an assistant_prompt job", async () => {
    let observedSignal: AbortSignal | undefined;
    const executor = createTimeJobExecutor({
      startWorkflowRun: async () => ({ runId: "unused-workflow-run" }),
      sendSiliconPersonMessage: async () => undefined,
      runAssistantPrompt: async (input) => {
        observedSignal = input.signal;
        return { outputSummary: "ok", sessionId: "sess-x" };
      },
    });
    const abortController = new AbortController();

    const result = await executor.execute(
      {
        id: "job-2",
        kind: "schedule_job",
        title: "每日要闻",
        description: "总结今天的科技热点",
        scheduleKind: "interval",
        timezone: "Asia/Shanghai",
        ownerScope: "personal",
        status: "scheduled",
        source: "manual",
        intervalMinutes: 60,
        executor: "assistant_prompt",
        sessionMode: "per_run",
        nextRunAt: "2026-04-20T01:00:00.000Z",
        createdAt: "2026-04-18T00:00:00.000Z",
        updatedAt: "2026-04-18T00:00:00.000Z",
      },
      { signal: abortController.signal },
    );

    expect(result).toEqual({ outputSummary: "ok", sessionId: "sess-x" });
    expect(observedSignal).toBe(abortController.signal);
  });

  it("returns the queued silicon-person session result when executing a silicon_person job", async () => {
    let observedSignal: AbortSignal | undefined;
    const executor = createTimeJobExecutor({
      startWorkflowRun: async () => ({ runId: "unused-workflow-run" }),
      sendSiliconPersonMessage: async (input) => {
        observedSignal = input.signal;
        return {
          outputSummary: "已完成助手巡检",
          sessionId: "sp-session-1",
        };
      },
      runAssistantPrompt: async () => ({ outputSummary: "", sessionId: "" }),
    });
    const abortController = new AbortController();

    const result = await executor.execute(
      {
        id: "job-sp-message",
        kind: "schedule_job",
        title: "运营巡检",
        description: "检查今天的运营异常",
        scheduleKind: "interval",
        timezone: "Asia/Shanghai",
        ownerScope: "silicon_person",
        ownerId: "sp-1",
        status: "scheduled",
        source: "manual",
        intervalMinutes: 60,
        executor: "silicon_person",
        executorTargetId: "sp-1",
        nextRunAt: "2026-04-20T01:00:00.000Z",
        createdAt: "2026-04-18T00:00:00.000Z",
        updatedAt: "2026-04-18T00:00:00.000Z",
      },
      { signal: abortController.signal },
    );

    expect(result).toEqual({
      outputSummary: "已完成助手巡检",
      sessionId: "sp-session-1",
    });
    expect(observedSignal).toBe(abortController.signal);
  });

  it("does not start workflow side effects when the schedule job signal is already aborted", async () => {
    let startCount = 0;
    const executor = createTimeJobExecutor({
      startWorkflowRun: async () => {
        startCount += 1;
        return { runId: "unexpected-workflow-run" };
      },
      sendSiliconPersonMessage: async () => undefined,
      runAssistantPrompt: async () => ({ outputSummary: "", sessionId: "" }),
    });
    const abortController = new AbortController();
    abortController.abort();

    await expect(
      executor.execute(
        {
          id: "job-aborted",
          kind: "schedule_job",
          title: "不应启动",
          scheduleKind: "interval",
          timezone: "Asia/Shanghai",
          ownerScope: "personal",
          status: "scheduled",
          source: "manual",
          intervalMinutes: 60,
          executor: "workflow",
          executorTargetId: "wf-1",
          nextRunAt: "2026-04-20T01:00:00.000Z",
          createdAt: "2026-04-18T00:00:00.000Z",
          updatedAt: "2026-04-18T00:00:00.000Z",
        },
        { signal: abortController.signal },
      ),
    ).rejects.toThrow("计划任务执行已取消");
    expect(startCount).toBe(0);
  });
});
