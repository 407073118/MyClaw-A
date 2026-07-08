import { beforeEach, describe, expect, it, vi } from "vitest";

const handleMock = vi.fn();
const agentTaskBridgeMock = vi.hoisted(() => ({
  cancelAgentTaskFromRuntime: vi.fn(),
  retryAgentTaskFromRuntime: vi.fn(),
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle: handleMock,
  },
}));

vi.mock("../src/main/ipc/agent-tasks", () => agentTaskBridgeMock);

/** 查找测试中注册的 IPC handler，避免直接依赖 Electron runtime。 */
function findHandler(channel: string) {
  const matched = handleMock.mock.calls.find(([registeredChannel]) => registeredChannel === channel);
  if (!matched) {
    throw new Error(`handler not found: ${channel}`);
  }
  return matched[1] as (...args: unknown[]) => Promise<unknown>;
}

describe("awareness IPC", () => {
  beforeEach(() => {
    handleMock.mockClear();
    agentTaskBridgeMock.cancelAgentTaskFromRuntime.mockReset();
    agentTaskBridgeMock.retryAgentTaskFromRuntime.mockReset();
  });

  it("retries schedule job long-run records through the real time scheduler path", async () => {
    const scheduleJob = {
      id: "job-1",
      kind: "schedule_job",
      title: "每日复盘",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      ownerScope: "personal",
      status: "paused",
      source: "manual",
      intervalMinutes: 60,
      executor: "assistant_prompt",
      sessionMode: "per_run",
      createdAt: "2026-04-18T00:00:00.000Z",
      updatedAt: "2026-04-20T07:00:00.000Z",
    };
    const executeJobNow = vi.fn(async () => scheduleJob);

    const { registerAwarenessHandlers } = await import("../src/main/ipc/awareness");
    registerAwarenessHandlers({
      services: {
        awarenessRuntime: { runRoutineNow: vi.fn() },
        awarenessStore: {},
        standingOrderService: {},
        longRunLedger: {
          getRecord: vi.fn(async () => ({
            id: "ledger-job-1",
            kind: "schedule_job",
            sourceId: "job-1",
            scope: { kind: "personal" },
            status: "failed",
            startedAt: "2026-04-20T07:00:00.000Z",
            deliveryStatus: "delivered",
            createdAt: "2026-04-20T07:00:00.000Z",
            updatedAt: "2026-04-20T07:01:00.000Z",
          })),
        },
        timeStore: {
          listScheduleJobs: vi.fn(async () => [scheduleJob]),
        },
        timeScheduler: {
          executeJobNow,
        },
      },
    } as any);

    const retryHandler = findHandler("long-run:retry");
    const result = await retryHandler(null, "ledger-job-1");

    expect(result).toEqual({ ok: true });
    expect(executeJobNow).toHaveBeenCalledWith(scheduleJob);
  });

  it("cancels schedule job long-run records through the active scheduler run before closing the ledger", async () => {
    const cancelJob = vi.fn(() => true);
    const finishRecord = vi.fn(async () => undefined);

    const { registerAwarenessHandlers } = await import("../src/main/ipc/awareness");
    registerAwarenessHandlers({
      services: {
        awarenessRuntime: { runRoutineNow: vi.fn() },
        awarenessStore: {},
        standingOrderService: {},
        longRunLedger: {
          getRecord: vi.fn(async () => ({
            id: "ledger-job-cancel",
            kind: "schedule_job",
            sourceId: "job-cancel",
            scope: { kind: "personal" },
            status: "running",
            startedAt: "2026-04-20T07:00:00.000Z",
            deliveryStatus: "not_required",
            createdAt: "2026-04-20T07:00:00.000Z",
            updatedAt: "2026-04-20T07:00:00.000Z",
          })),
          finishRecord,
        },
        timeScheduler: {
          cancelJob,
        },
      },
    } as any);

    const cancelHandler = findHandler("long-run:cancel");
    const result = await cancelHandler(null, "ledger-job-cancel");

    expect(result).toEqual({ ok: true, cancelledActiveRun: true });
    expect(cancelJob).toHaveBeenCalledWith("job-cancel", "用户取消");
    expect(finishRecord).toHaveBeenCalledWith("ledger-job-cancel", "cancelled", { summary: "用户取消" });
  });

  it("cancels a workflow run captured by a completed workflow-backed schedule job record", async () => {
    const cancelJob = vi.fn(() => false);
    const cancelWorkflowRun = vi.fn(async () => undefined);
    const finishRecord = vi.fn(async () => undefined);

    const { registerAwarenessHandlers } = await import("../src/main/ipc/awareness");
    registerAwarenessHandlers({
      services: {
        awarenessRuntime: { runRoutineNow: vi.fn() },
        awarenessStore: {},
        standingOrderService: {},
        longRunLedger: {
          getRecord: vi.fn(async () => ({
            id: "ledger-workflow-cancel",
            kind: "schedule_job",
            sourceId: "job-workflow",
            workflowRunId: "workflow-run-1",
            scope: { kind: "personal" },
            status: "succeeded",
            startedAt: "2026-04-20T07:00:00.000Z",
            finishedAt: "2026-04-20T07:00:01.000Z",
            deliveryStatus: "delivered",
            createdAt: "2026-04-20T07:00:00.000Z",
            updatedAt: "2026-04-20T07:00:01.000Z",
          })),
          finishRecord,
        },
        timeScheduler: {
          cancelJob,
        },
        cancelWorkflowRun,
      },
    } as any);

    const cancelHandler = findHandler("long-run:cancel");
    const result = await cancelHandler(null, "ledger-workflow-cancel");

    expect(result).toEqual({ ok: true, cancelledActiveRun: false, cancelledWorkflowRun: true });
    expect(cancelJob).toHaveBeenCalledWith("job-workflow", "用户取消");
    expect(cancelWorkflowRun).toHaveBeenCalledWith("workflow-run-1", "用户取消");
    expect(finishRecord).toHaveBeenCalledWith("ledger-workflow-cancel", "cancelled", { summary: "用户取消" });
  });

  it("keeps workflow-backed schedule job ledgers open when workflow cancellation fails", async () => {
    const cancelJob = vi.fn(() => false);
    const cancelWorkflowRun = vi.fn(async () => {
      throw new Error("workflow runner missing");
    });
    const finishRecord = vi.fn(async () => undefined);

    const { registerAwarenessHandlers } = await import("../src/main/ipc/awareness");
    registerAwarenessHandlers({
      services: {
        awarenessRuntime: { runRoutineNow: vi.fn() },
        awarenessStore: {},
        standingOrderService: {},
        longRunLedger: {
          getRecord: vi.fn(async () => ({
            id: "ledger-workflow-cancel-fails",
            kind: "schedule_job",
            sourceId: "job-workflow",
            workflowRunId: "workflow-run-missing",
            scope: { kind: "personal" },
            status: "running",
            startedAt: "2026-04-20T07:00:00.000Z",
            deliveryStatus: "not_required",
            createdAt: "2026-04-20T07:00:00.000Z",
            updatedAt: "2026-04-20T07:00:00.000Z",
          })),
          finishRecord,
        },
        timeScheduler: {
          cancelJob,
        },
        cancelWorkflowRun,
      },
    } as any);

    const cancelHandler = findHandler("long-run:cancel");
    const result = await cancelHandler(null, "ledger-workflow-cancel-fails");

    expect(result).toEqual({
      ok: false,
      error: "workflow run cancellation failed",
      cancelledActiveRun: false,
    });
    expect(cancelWorkflowRun).toHaveBeenCalledWith("workflow-run-missing", "用户取消");
    expect(finishRecord).not.toHaveBeenCalled();
  });

  it("cancels standalone workflow long-run records through the workflow cancellation bridge", async () => {
    const cancelWorkflowRun = vi.fn(async () => undefined);
    const finishRecord = vi.fn(async () => undefined);

    const { registerAwarenessHandlers } = await import("../src/main/ipc/awareness");
    registerAwarenessHandlers({
      services: {
        awarenessRuntime: { runRoutineNow: vi.fn() },
        awarenessStore: {},
        standingOrderService: {},
        longRunLedger: {
          getRecord: vi.fn(async () => ({
            id: "ledger-workflow-run-cancel",
            kind: "workflow_run",
            sourceId: "workflow-run-standalone",
            scope: { kind: "personal" },
            status: "running",
            startedAt: "2026-04-20T07:00:00.000Z",
            deliveryStatus: "not_required",
            createdAt: "2026-04-20T07:00:00.000Z",
            updatedAt: "2026-04-20T07:00:00.000Z",
          })),
          finishRecord,
        },
        cancelWorkflowRun,
      },
    } as any);

    const cancelHandler = findHandler("long-run:cancel");
    const result = await cancelHandler(null, "ledger-workflow-run-cancel");

    expect(result).toEqual({ ok: true, cancelledActiveRun: false, cancelledWorkflowRun: true });
    expect(cancelWorkflowRun).toHaveBeenCalledWith("workflow-run-standalone", "用户取消");
    expect(finishRecord).toHaveBeenCalledWith("ledger-workflow-run-cancel", "cancelled", { summary: "用户取消" });
  });

  it("keeps standalone workflow long-run records open when workflow cancellation fails", async () => {
    const cancelWorkflowRun = vi.fn(async () => {
      throw new Error("workflow runner missing");
    });
    const finishRecord = vi.fn(async () => undefined);

    const { registerAwarenessHandlers } = await import("../src/main/ipc/awareness");
    registerAwarenessHandlers({
      services: {
        awarenessRuntime: { runRoutineNow: vi.fn() },
        awarenessStore: {},
        standingOrderService: {},
        longRunLedger: {
          getRecord: vi.fn(async () => ({
            id: "ledger-workflow-run-cancel-fails",
            kind: "workflow_run",
            sourceId: "workflow-run-missing",
            scope: { kind: "personal" },
            status: "running",
            startedAt: "2026-04-20T07:00:00.000Z",
            deliveryStatus: "not_required",
            createdAt: "2026-04-20T07:00:00.000Z",
            updatedAt: "2026-04-20T07:00:00.000Z",
          })),
          finishRecord,
        },
        cancelWorkflowRun,
      },
    } as any);

    const cancelHandler = findHandler("long-run:cancel");
    const result = await cancelHandler(null, "ledger-workflow-run-cancel-fails");

    expect(result).toEqual({
      ok: false,
      error: "workflow run cancellation failed",
      cancelledActiveRun: false,
    });
    expect(cancelWorkflowRun).toHaveBeenCalledWith("workflow-run-missing", "用户取消");
    expect(finishRecord).not.toHaveBeenCalled();
  });

  it("does not report standalone workflow long-run retry as successful without a real retry contract", async () => {
    const { registerAwarenessHandlers } = await import("../src/main/ipc/awareness");
    registerAwarenessHandlers({
      services: {
        awarenessRuntime: { runRoutineNow: vi.fn() },
        awarenessStore: {},
        standingOrderService: {},
        longRunLedger: {
          getRecord: vi.fn(async () => ({
            id: "ledger-workflow-run-retry",
            kind: "workflow_run",
            sourceId: "workflow-run-failed",
            scope: { kind: "personal" },
            status: "failed",
            startedAt: "2026-04-20T07:00:00.000Z",
            deliveryStatus: "delivered",
            createdAt: "2026-04-20T07:00:00.000Z",
            updatedAt: "2026-04-20T07:01:00.000Z",
          })),
        },
      },
    } as any);

    const retryHandler = findHandler("long-run:retry");
    const result = await retryHandler(null, "ledger-workflow-run-retry");

    expect(result).toEqual({
      ok: false,
      error: "workflow run retry is not available",
    });
  });

  it("retries agent task long-run records through the agent task runtime path", async () => {
    agentTaskBridgeMock.retryAgentTaskFromRuntime.mockResolvedValue({ id: "task-1", status: "queued" });

    const { registerAwarenessHandlers } = await import("../src/main/ipc/awareness");
    const ctx = {
      services: {
        awarenessRuntime: { runRoutineNow: vi.fn() },
        awarenessStore: {},
        standingOrderService: {},
        longRunLedger: {
          getRecord: vi.fn(async () => ({
            id: "ledger-agent-retry",
            kind: "agent_task",
            sourceId: "task-1",
            scope: { kind: "personal" },
            status: "failed",
            startedAt: "2026-04-20T07:00:00.000Z",
            deliveryStatus: "delivered",
            createdAt: "2026-04-20T07:00:00.000Z",
            updatedAt: "2026-04-20T07:01:00.000Z",
          })),
        },
      },
    } as any;
    registerAwarenessHandlers(ctx);

    const retryHandler = findHandler("long-run:retry");
    const result = await retryHandler(null, "ledger-agent-retry");

    expect(result).toEqual({ ok: true });
    expect(agentTaskBridgeMock.retryAgentTaskFromRuntime).toHaveBeenCalledWith(ctx, "task-1");
  });

  it("cancels agent task long-run records through the agent task runtime path before closing the ledger", async () => {
    const finishRecord = vi.fn(async () => undefined);
    agentTaskBridgeMock.cancelAgentTaskFromRuntime.mockResolvedValue({ id: "task-1", status: "cancelled" });

    const { registerAwarenessHandlers } = await import("../src/main/ipc/awareness");
    const ctx = {
      services: {
        awarenessRuntime: { runRoutineNow: vi.fn() },
        awarenessStore: {},
        standingOrderService: {},
        longRunLedger: {
          getRecord: vi.fn(async () => ({
            id: "ledger-agent-cancel",
            kind: "agent_task",
            sourceId: "task-1",
            scope: { kind: "personal" },
            status: "running",
            startedAt: "2026-04-20T07:00:00.000Z",
            deliveryStatus: "not_required",
            createdAt: "2026-04-20T07:00:00.000Z",
            updatedAt: "2026-04-20T07:00:00.000Z",
          })),
          finishRecord,
        },
      },
    } as any;
    registerAwarenessHandlers(ctx);

    const cancelHandler = findHandler("long-run:cancel");
    const result = await cancelHandler(null, "ledger-agent-cancel");

    expect(result).toEqual({ ok: true, cancelledActiveRun: false });
    expect(agentTaskBridgeMock.cancelAgentTaskFromRuntime).toHaveBeenCalledWith(ctx, "task-1");
    expect(finishRecord).toHaveBeenCalledWith("ledger-agent-cancel", "cancelled", { summary: "用户取消" });
  });
});
