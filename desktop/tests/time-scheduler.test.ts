import { afterEach, describe, expect, it, vi } from "vitest";

import { createDefaultAvailabilityPolicy } from "@shared/contracts";

import { createTimeScheduler } from "../src/main/services/time-scheduler";

describe("time scheduler", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs a due reminder exactly once and records an execution run", async () => {
    const delivered: string[] = [];
    const recorded: Array<{ entityId: string; status: string }> = [];

    const scheduler = createTimeScheduler({
      now: () => new Date("2026-04-20T07:00:00.000Z"),
      listDueJobs: async () => [],
      listDueReminders: async () => [
        {
          id: "rem-1",
          title: "Call doctor",
          triggerAt: "2026-04-20T07:00:00.000Z",
          timezone: "Asia/Shanghai",
          status: "scheduled",
        },
      ],
      notifyReminder: async (reminder) => {
        delivered.push(reminder.id);
      },
      markReminderDelivered: async () => undefined,
      recordExecutionRun: async (run) => {
        recorded.push({ entityId: run.entityId, status: run.status });
      },
      getAvailabilityPolicy: async () => createDefaultAvailabilityPolicy("Asia/Shanghai"),
      saveScheduleJob: async () => undefined,
    });

    await scheduler.tick();

    expect(delivered).toEqual(["rem-1"]);
    expect(recorded).toEqual([{ entityId: "rem-1", status: "completed" }]);
  });

  it("runs an immediate startup tick so due reminders do not wait for the first interval", async () => {
    vi.useFakeTimers();
    const delivered: string[] = [];

    const scheduler = createTimeScheduler({
      now: () => new Date("2026-04-20T07:00:00.000Z"),
      intervalMs: 60_000,
      listDueJobs: async () => [],
      listDueReminders: async () => [
        {
          id: "rem-startup",
          title: "启动后立即提醒",
          triggerAt: "2026-04-20T07:00:00.000Z",
          timezone: "Asia/Shanghai",
          status: "scheduled",
        },
      ],
      notifyReminder: async (reminder) => {
        delivered.push(reminder.id);
      },
      markReminderDelivered: async () => undefined,
      recordExecutionRun: async () => undefined,
      getAvailabilityPolicy: async () => createDefaultAvailabilityPolicy("Asia/Shanghai"),
      saveScheduleJob: async () => undefined,
    });

    scheduler.start();
    await vi.waitFor(() => {
      expect(delivered).toEqual(["rem-startup"]);
    });
    scheduler.stop();
  });

  it("runs a due interval job and saves the next run time", async () => {
    const savedJobs: Array<{ id: string; status: string; nextRunAt?: string; lastRunAt?: string }> = [];
    const recorded: Array<{ entityId: string; status: string; sessionId?: string; runId?: string }> = [];

    const scheduler = createTimeScheduler({
      now: () => new Date("2026-04-20T07:00:00.000Z"),
      listDueReminders: async () => [],
      listDueJobs: async () => [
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
          executor: "assistant_prompt",
          sessionMode: "per_run",
          nextRunAt: "2026-04-20T07:00:00.000Z",
          createdAt: "2026-04-18T00:00:00.000Z",
          updatedAt: "2026-04-18T00:00:00.000Z",
        },
      ],
      notifyReminder: async () => true,
      markReminderDelivered: async () => undefined,
      recordExecutionRun: async (run) => {
        recorded.push({ entityId: run.entityId, status: run.status, sessionId: run.sessionId, runId: run.runId });
        return run.status === "running" ? { runId: "run-job-1" } : undefined;
      },
      getAvailabilityPolicy: async () => createDefaultAvailabilityPolicy("Asia/Shanghai"),
      saveScheduleJob: async (job) => {
        savedJobs.push({
          id: job.id,
          status: job.status,
          nextRunAt: job.nextRunAt,
          lastRunAt: job.lastRunAt,
        });
      },
      runScheduleJob: async () => ({ outputSummary: "y", sessionId: "sess-y" }),
    });

    await scheduler.tick();

    expect(recorded).toEqual([
      { entityId: "job-1", status: "running", sessionId: undefined, runId: undefined },
      { entityId: "job-1", status: "completed", sessionId: "sess-y", runId: "run-job-1" },
    ]);
    expect(savedJobs).toEqual([
      {
        id: "job-1",
        status: "running",
        nextRunAt: "2026-04-20T07:00:00.000Z",
        lastRunAt: undefined,
      },
      {
        id: "job-1",
        status: "scheduled",
        nextRunAt: "2026-04-20T08:00:00.000Z",
        lastRunAt: "2026-04-20T07:00:00.000Z",
      },
    ]);
  });

  it("records workflow run id from workflow-backed schedule jobs for later cancellation", async () => {
    const recordedRuns: Array<{ entityId: string; status: string; workflowRunId?: string; runId?: string }> = [];
    const ledgerEvents: Array<{ phase: string; status?: string; workflowRunId?: string }> = [];
    let observedLedgerRecordId: string | undefined;

    const scheduler = createTimeScheduler({
      now: () => new Date("2026-04-20T07:00:00.000Z"),
      listDueReminders: async () => [],
      listDueJobs: async () => [
        {
          id: "job-workflow",
          kind: "schedule_job",
          title: "工作流巡检",
          scheduleKind: "interval",
          timezone: "Asia/Shanghai",
          ownerScope: "personal",
          status: "scheduled",
          source: "manual",
          intervalMinutes: 60,
          executor: "workflow",
          executorTargetId: "wf-1",
          nextRunAt: "2026-04-20T07:00:00.000Z",
          createdAt: "2026-04-18T00:00:00.000Z",
          updatedAt: "2026-04-18T00:00:00.000Z",
        },
      ],
      notifyReminder: async () => true,
      markReminderDelivered: async () => undefined,
      recordExecutionRun: async (run) => {
        recordedRuns.push({
          entityId: run.entityId,
          status: run.status,
          workflowRunId: run.workflowRunId,
          runId: run.runId,
        });
        return run.status === "running" ? { runId: "run-job-workflow" } : undefined;
      },
      recordScheduleJobLedger: async (event) => {
        ledgerEvents.push({
          phase: event.phase,
          status: event.status,
          workflowRunId: event.workflowRunId,
        });
        return event.phase === "started" ? { ledgerRecordId: "ledger-workflow" } : {};
      },
      getAvailabilityPolicy: async () => createDefaultAvailabilityPolicy("Asia/Shanghai"),
      saveScheduleJob: async () => undefined,
      runScheduleJob: async (_job, options) => {
        observedLedgerRecordId = options?.ledgerRecordId;
        return { workflowRunId: "workflow-run-1" };
      },
    });

    await scheduler.tick();

    expect(observedLedgerRecordId).toBe("ledger-workflow");
    expect(recordedRuns).toEqual([
      { entityId: "job-workflow", status: "running", workflowRunId: undefined, runId: undefined },
      { entityId: "job-workflow", status: "completed", workflowRunId: "workflow-run-1", runId: "run-job-workflow" },
    ]);
    expect(ledgerEvents).toEqual([
      { phase: "started", status: "running", workflowRunId: undefined },
    ]);
  });

  it("skips schedule job execution when the run claim is rejected", async () => {
    let executionCount = 0;
    const savedJobs: string[] = [];
    const recordedRuns: string[] = [];

    const scheduler = createTimeScheduler({
      now: () => new Date("2026-04-20T07:00:00.000Z"),
      listDueReminders: async () => [],
      listDueJobs: async () => [
        {
          id: "job-claim-rejected",
          kind: "schedule_job",
          title: "已有执行者",
          scheduleKind: "interval",
          timezone: "Asia/Shanghai",
          ownerScope: "personal",
          status: "scheduled",
          source: "manual",
          intervalMinutes: 60,
          executor: "assistant_prompt",
          sessionMode: "per_run",
          nextRunAt: "2026-04-20T07:00:00.000Z",
          createdAt: "2026-04-18T00:00:00.000Z",
          updatedAt: "2026-04-18T00:00:00.000Z",
        },
      ],
      claimScheduleJobRun: async () => null,
      notifyReminder: async () => true,
      markReminderDelivered: async () => undefined,
      recordExecutionRun: async (run) => {
        recordedRuns.push(run.status);
      },
      getAvailabilityPolicy: async () => createDefaultAvailabilityPolicy("Asia/Shanghai"),
      saveScheduleJob: async (job) => {
        savedJobs.push(job.status);
      },
      runScheduleJob: async () => {
        executionCount += 1;
        return { outputSummary: "should-not-run", sessionId: "sess-should-not-run" };
      },
    });

    await scheduler.tick();

    expect(executionCount).toBe(0);
    expect(savedJobs).toEqual([]);
    expect(recordedRuns).toEqual([]);
  });

  it("finishes claimed schedule jobs through the matching lease instead of unconditional save", async () => {
    let executionCount = 0;
    const savedJobs: string[] = [];
    const finishedRuns: Array<{ runId?: string; leaseToken?: string; status: string }> = [];

    const scheduler = createTimeScheduler({
      now: () => new Date("2026-04-20T07:00:00.000Z"),
      listDueReminders: async () => [],
      listDueJobs: async () => [
        {
          id: "job-lease-finish",
          kind: "schedule_job",
          title: "租约完成",
          scheduleKind: "interval",
          timezone: "Asia/Shanghai",
          ownerScope: "personal",
          status: "scheduled",
          source: "manual",
          intervalMinutes: 60,
          executor: "assistant_prompt",
          sessionMode: "per_run",
          nextRunAt: "2026-04-20T07:00:00.000Z",
          createdAt: "2026-04-18T00:00:00.000Z",
          updatedAt: "2026-04-18T00:00:00.000Z",
        },
      ],
      claimScheduleJobRun: async (job) => ({
        job: {
          ...job,
          status: "running",
          updatedAt: "2026-04-20T07:00:00.000Z",
        },
        runId: "run-lease-finish",
        leaseToken: "lease-token-finish",
        leaseExpiresAt: "2026-04-20T07:05:00.000Z",
      }),
      finishScheduleJobRun: async (input) => {
        finishedRuns.push({
          runId: input.runId,
          leaseToken: input.leaseToken,
          status: input.job.status,
        });
        return true;
      },
      notifyReminder: async () => true,
      markReminderDelivered: async () => undefined,
      recordExecutionRun: async () => undefined,
      getAvailabilityPolicy: async () => createDefaultAvailabilityPolicy("Asia/Shanghai"),
      saveScheduleJob: async (job) => {
        savedJobs.push(job.status);
      },
      runScheduleJob: async () => {
        executionCount += 1;
        return { outputSummary: "ok", sessionId: "sess-lease-finish" };
      },
    });

    await scheduler.tick();

    expect(executionCount).toBe(1);
    expect(savedJobs).toEqual([]);
    expect(finishedRuns).toEqual([
      {
        runId: "run-lease-finish",
        leaseToken: "lease-token-finish",
        status: "scheduled",
      },
    ]);
  });

  it("does not finish a claimed schedule job when the final execution run cannot be recorded", async () => {
    const finishedRuns: Array<{ runId?: string; leaseToken?: string; status: string }> = [];
    const ledgerEvents: string[] = [];

    const scheduler = createTimeScheduler({
      now: () => new Date("2026-04-20T07:00:00.000Z"),
      listDueReminders: async () => [],
      listDueJobs: async () => [
        {
          id: "job-final-record-fails",
          kind: "schedule_job",
          title: "最终运行记录失败",
          scheduleKind: "interval",
          timezone: "Asia/Shanghai",
          ownerScope: "personal",
          status: "scheduled",
          source: "manual",
          intervalMinutes: 60,
          executor: "assistant_prompt",
          sessionMode: "per_run",
          nextRunAt: "2026-04-20T07:00:00.000Z",
          createdAt: "2026-04-18T00:00:00.000Z",
          updatedAt: "2026-04-18T00:00:00.000Z",
        },
      ],
      claimScheduleJobRun: async (job) => ({
        job: {
          ...job,
          status: "running",
          updatedAt: "2026-04-20T07:00:00.000Z",
        },
        runId: "run-final-record-fails",
        leaseToken: "lease-token-final-record-fails",
        leaseExpiresAt: "2026-04-20T07:05:00.000Z",
      }),
      finishScheduleJobRun: async (input) => {
        finishedRuns.push({
          runId: input.runId,
          leaseToken: input.leaseToken,
          status: input.job.status,
        });
        return true;
      },
      notifyReminder: async () => true,
      markReminderDelivered: async () => undefined,
      recordExecutionRun: async () => {
        throw new Error("execution run db is locked");
      },
      recordScheduleJobLedger: async (event) => {
        ledgerEvents.push(`${event.phase}:${event.status ?? "none"}`);
        return event.phase === "started" ? { ledgerRecordId: "ledger-final-record-fails" } : {};
      },
      getAvailabilityPolicy: async () => createDefaultAvailabilityPolicy("Asia/Shanghai"),
      saveScheduleJob: async () => undefined,
      runScheduleJob: async () => ({ outputSummary: "ok", sessionId: "sess-final-record-fails" }),
    });

    await scheduler.tick();

    expect(finishedRuns).toEqual([]);
    expect(ledgerEvents).toEqual(["started:running"]);
  });

  it("renews claimed schedule job leases while execution is still running", async () => {
    vi.useFakeTimers();
    let current = new Date("2026-04-20T07:00:00.000Z");
    let resolveRun:
      | ((value: { outputSummary: string; sessionId: string }) => void)
      | undefined;
    const renews: Array<{ jobId: string; runId: string; leaseToken: string; renewedAt: string }> = [];
    let resolveExecutionStarted: (() => void) | undefined;
    const executionStarted = new Promise<void>((resolve) => {
      resolveExecutionStarted = resolve;
    });
    const scheduler = createTimeScheduler({
      now: () => current,
      leaseHeartbeatMs: 1_000,
      listDueReminders: async () => [],
      listDueJobs: async () => [
        {
          id: "job-heartbeat",
          kind: "schedule_job",
          title: "长运行续租",
          scheduleKind: "interval",
          timezone: "Asia/Shanghai",
          ownerScope: "personal",
          status: "scheduled",
          source: "manual",
          intervalMinutes: 60,
          executor: "assistant_prompt",
          sessionMode: "per_run",
          nextRunAt: "2026-04-20T07:00:00.000Z",
          createdAt: "2026-04-18T00:00:00.000Z",
          updatedAt: "2026-04-18T00:00:00.000Z",
        },
      ],
      claimScheduleJobRun: async (job) => ({
        job: {
          ...job,
          status: "running",
          updatedAt: "2026-04-20T07:00:00.000Z",
        },
        runId: "run-heartbeat",
        leaseToken: "lease-token-heartbeat",
        leaseExpiresAt: "2026-04-20T07:05:00.000Z",
      }),
      renewScheduleJobRun: async (input) => {
        renews.push(input);
        return { leaseExpiresAt: "2026-04-20T07:06:00.000Z" };
      },
      finishScheduleJobRun: async () => true,
      notifyReminder: async () => true,
      markReminderDelivered: async () => undefined,
      recordExecutionRun: async () => undefined,
      getAvailabilityPolicy: async () => createDefaultAvailabilityPolicy("Asia/Shanghai"),
      saveScheduleJob: async () => undefined,
      runScheduleJob: async () => {
        resolveExecutionStarted?.();
        return await new Promise((resolveJob) => {
          resolveRun = resolveJob;
        });
      },
    });

    const tickPromise = scheduler.tick();

    await executionStarted;

    current = new Date("2026-04-20T07:01:00.000Z");
    await vi.advanceTimersByTimeAsync(1_000);
    current = new Date("2026-04-20T07:02:00.000Z");
    await vi.advanceTimersByTimeAsync(1_000);

    expect(renews).toEqual([
      {
        jobId: "job-heartbeat",
        runId: "run-heartbeat",
        leaseToken: "lease-token-heartbeat",
        renewedAt: "2026-04-20T07:01:00.000Z",
      },
      {
        jobId: "job-heartbeat",
        runId: "run-heartbeat",
        leaseToken: "lease-token-heartbeat",
        renewedAt: "2026-04-20T07:02:00.000Z",
      },
    ]);

    resolveRun?.({ outputSummary: "ok", sessionId: "sess-heartbeat" });
    await vi.advanceTimersByTimeAsync(0);
    const renewCountAfterFinish = renews.length;
    current = new Date("2026-04-20T07:03:00.000Z");
    await vi.advanceTimersByTimeAsync(2_000);

    expect(renews).toHaveLength(renewCountAfterFinish);
    await tickPromise;
  });

  it("aborts the running schedule job when lease renewal is rejected", async () => {
    vi.useFakeTimers();
    let current = new Date("2026-04-20T07:00:00.000Z");
    let resolveExecutionStarted: (() => void) | undefined;
    const executionStarted = new Promise<void>((resolve) => {
      resolveExecutionStarted = resolve;
    });
    let observedSignal: AbortSignal | undefined;
    let finishCount = 0;
    const scheduler = createTimeScheduler({
      now: () => current,
      leaseHeartbeatMs: 1_000,
      listDueReminders: async () => [],
      listDueJobs: async () => [
        {
          id: "job-lease-lost",
          kind: "schedule_job",
          title: "租约丢失后停止执行",
          scheduleKind: "interval",
          timezone: "Asia/Shanghai",
          ownerScope: "personal",
          status: "scheduled",
          source: "manual",
          intervalMinutes: 60,
          executor: "assistant_prompt",
          sessionMode: "per_run",
          nextRunAt: "2026-04-20T07:00:00.000Z",
          createdAt: "2026-04-18T00:00:00.000Z",
          updatedAt: "2026-04-18T00:00:00.000Z",
        },
      ],
      claimScheduleJobRun: async (job) => ({
        job: {
          ...job,
          status: "running",
          updatedAt: "2026-04-20T07:00:00.000Z",
        },
        runId: "run-lease-lost",
        leaseToken: "lease-token-lost",
        leaseExpiresAt: "2026-04-20T07:05:00.000Z",
      }),
      renewScheduleJobRun: async () => null,
      finishScheduleJobRun: async () => {
        finishCount += 1;
        return true;
      },
      notifyReminder: async () => true,
      markReminderDelivered: async () => undefined,
      recordExecutionRun: async () => undefined,
      getAvailabilityPolicy: async () => createDefaultAvailabilityPolicy("Asia/Shanghai"),
      saveScheduleJob: async () => undefined,
      runScheduleJob: async (_job, options) => {
        observedSignal = options?.signal;
        resolveExecutionStarted?.();
        await new Promise<void>((resolve) => {
          options?.signal?.addEventListener("abort", () => resolve(), { once: true });
        });
        throw new Error("执行已取消");
      },
    });

    const tickPromise = scheduler.tick();
    await executionStarted;

    expect(observedSignal?.aborted).toBe(false);
    current = new Date("2026-04-20T07:01:00.000Z");
    await vi.advanceTimersByTimeAsync(1_000);

    expect(observedSignal?.aborted).toBe(true);
    await expect(tickPromise).resolves.toBeUndefined();
    expect(finishCount).toBe(0);
  });

  it("cancels an active schedule job through the scheduler abort registry", async () => {
    vi.useFakeTimers();
    const savedJobs: Array<{ id: string; status: string; nextRunAt?: string; lastRunAt?: string }> = [];
    const recordedRuns: Array<{ entityId: string; status: string; errorMessage?: string; runId?: string }> = [];
    const ledgerEvents: Array<{ phase: "started" | "finished"; status?: string; summary?: string; error?: string }> = [];
    let resolveExecutionStarted: (() => void) | undefined;
    const executionStarted = new Promise<void>((resolve) => {
      resolveExecutionStarted = resolve;
    });
    let observedSignal: AbortSignal | undefined;

    const scheduler = createTimeScheduler({
      now: () => new Date("2026-04-20T07:00:00.000Z"),
      listDueReminders: async () => [],
      listDueJobs: async () => [
        {
          id: "job-user-cancel",
          kind: "schedule_job",
          title: "用户取消的长任务",
          scheduleKind: "interval",
          timezone: "Asia/Shanghai",
          ownerScope: "personal",
          status: "scheduled",
          source: "manual",
          intervalMinutes: 60,
          executor: "assistant_prompt",
          sessionMode: "per_run",
          nextRunAt: "2026-04-20T07:00:00.000Z",
          createdAt: "2026-04-18T00:00:00.000Z",
          updatedAt: "2026-04-18T00:00:00.000Z",
        },
      ],
      notifyReminder: async () => true,
      markReminderDelivered: async () => undefined,
      recordExecutionRun: async (run) => {
        recordedRuns.push({
          entityId: run.entityId,
          status: run.status,
          errorMessage: run.errorMessage,
          runId: run.runId,
        });
        return run.status === "running" ? { runId: "run-user-cancel" } : undefined;
      },
      recordScheduleJobLedger: async (event) => {
        ledgerEvents.push({
          phase: event.phase,
          status: event.status,
          summary: event.summary,
          error: event.error,
        });
        return event.phase === "started" ? { ledgerRecordId: "ledger-user-cancel" } : {};
      },
      getAvailabilityPolicy: async () => createDefaultAvailabilityPolicy("Asia/Shanghai"),
      saveScheduleJob: async (job) => {
        savedJobs.push({
          id: job.id,
          status: job.status,
          nextRunAt: job.nextRunAt,
          lastRunAt: job.lastRunAt,
        });
      },
      runScheduleJob: async (_job, options) => {
        observedSignal = options?.signal;
        resolveExecutionStarted?.();
        await new Promise<void>((resolve) => {
          options?.signal?.addEventListener("abort", () => resolve(), { once: true });
        });
        throw new Error("执行器收到取消");
      },
    });

    const tickPromise = scheduler.tick();
    await executionStarted;

    expect(observedSignal?.aborted).toBe(false);
    expect(scheduler.cancelJob("job-user-cancel", "用户取消")).toBe(true);
    expect(observedSignal?.aborted).toBe(true);

    await expect(tickPromise).resolves.toBeUndefined();
    expect(recordedRuns).toEqual([
      { entityId: "job-user-cancel", status: "running", errorMessage: undefined, runId: undefined },
      { entityId: "job-user-cancel", status: "cancelled", errorMessage: undefined, runId: "run-user-cancel" },
    ]);
    expect(ledgerEvents).toEqual([
      { phase: "started", status: "running", summary: undefined, error: undefined },
      { phase: "finished", status: "cancelled", summary: "用户取消", error: undefined },
    ]);
    expect(savedJobs.at(-1)).toEqual({
      id: "job-user-cancel",
      status: "scheduled",
      nextRunAt: "2026-04-20T08:00:00.000Z",
      lastRunAt: "2026-04-20T07:00:00.000Z",
    });
    expect(scheduler.cancelJob("job-user-cancel")).toBe(false);
  });

  it("times out a single long schedule job and keeps the scheduler moving", async () => {
    vi.useFakeTimers();
    const savedJobs: Array<{ id: string; status: string; nextRunAt?: string; lastRunAt?: string }> = [];
    const recordedRuns: Array<{ entityId: string; status: string; errorMessage?: string; runId?: string }> = [];
    let observedSignal: AbortSignal | undefined;

    const scheduler = createTimeScheduler({
      now: () => new Date("2026-04-20T07:00:00.000Z"),
      jobExecutionTimeoutMs: 1_000,
      listDueReminders: async () => [],
      listDueJobs: async () => [
        {
          id: "job-timeout",
          kind: "schedule_job",
          title: "长任务超时",
          scheduleKind: "interval",
          timezone: "Asia/Shanghai",
          ownerScope: "personal",
          status: "scheduled",
          source: "manual",
          intervalMinutes: 60,
          executor: "assistant_prompt",
          sessionMode: "per_run",
          nextRunAt: "2026-04-20T07:00:00.000Z",
          createdAt: "2026-04-18T00:00:00.000Z",
          updatedAt: "2026-04-18T00:00:00.000Z",
        },
      ],
      notifyReminder: async () => true,
      markReminderDelivered: async () => undefined,
      recordExecutionRun: async (run) => {
        recordedRuns.push({
          entityId: run.entityId,
          status: run.status,
          errorMessage: run.errorMessage,
          runId: run.runId,
        });
        return run.status === "running" ? { runId: "run-timeout" } : undefined;
      },
      getAvailabilityPolicy: async () => createDefaultAvailabilityPolicy("Asia/Shanghai"),
      saveScheduleJob: async (job) => {
        savedJobs.push({
          id: job.id,
          status: job.status,
          nextRunAt: job.nextRunAt,
          lastRunAt: job.lastRunAt,
        });
      },
      runScheduleJob: async (_job, options) => {
        observedSignal = options?.signal;
        await new Promise<void>(() => undefined);
      },
    });

    const tickPromise = scheduler.tick();
    await vi.advanceTimersByTimeAsync(1_000);

    await expect(tickPromise).resolves.toBeUndefined();
    expect(observedSignal?.aborted).toBe(true);
    expect(recordedRuns).toEqual([
      { entityId: "job-timeout", status: "running", errorMessage: undefined, runId: undefined },
      {
        entityId: "job-timeout",
        status: "failed",
        errorMessage: "计划任务执行超过 1 秒未完成，已中止本次执行",
        runId: "run-timeout",
      },
    ]);
    expect(savedJobs.at(-1)).toEqual({
      id: "job-timeout",
      status: "scheduled",
      nextRunAt: "2026-04-20T08:00:00.000Z",
      lastRunAt: "2026-04-20T07:00:00.000Z",
    });
  });

  it("keeps weekday cron jobs scheduled after a successful run", async () => {
    const savedJobs: Array<{ id: string; status: string; nextRunAt?: string; lastRunAt?: string }> = [];

    const scheduler = createTimeScheduler({
      now: () => new Date("2026-04-20T01:00:00.000Z"),
      listDueReminders: async () => [],
      listDueJobs: async () => [
        {
          id: "job-weekday",
          kind: "schedule_job",
          title: "工作日巡检",
          scheduleKind: "cron",
          timezone: "Asia/Shanghai",
          ownerScope: "personal",
          status: "scheduled",
          source: "manual",
          cronExpression: "0 9 * * 1-5",
          executor: "assistant_prompt",
          sessionMode: "per_run",
          nextRunAt: "2026-04-20T01:00:00.000Z",
          createdAt: "2026-04-18T00:00:00.000Z",
          updatedAt: "2026-04-18T00:00:00.000Z",
        },
      ],
      notifyReminder: async () => true,
      markReminderDelivered: async () => undefined,
      recordExecutionRun: async () => undefined,
      getAvailabilityPolicy: async () => createDefaultAvailabilityPolicy("Asia/Shanghai"),
      saveScheduleJob: async (job) => {
        savedJobs.push({
          id: job.id,
          status: job.status,
          nextRunAt: job.nextRunAt,
          lastRunAt: job.lastRunAt,
        });
      },
      runScheduleJob: async () => ({ outputSummary: "ok", sessionId: "sess-cron" }),
    });

    await scheduler.tick();

    expect(savedJobs).toEqual([
      {
        id: "job-weekday",
        status: "running",
        nextRunAt: "2026-04-20T01:00:00.000Z",
        lastRunAt: undefined,
      },
      {
        id: "job-weekday",
        status: "scheduled",
        nextRunAt: "2026-04-21T01:00:00.000Z",
        lastRunAt: "2026-04-20T01:00:00.000Z",
      },
    ]);
  });

  it("keeps Quartz-style six-field cron jobs scheduled after a successful run", async () => {
    const savedJobs: Array<{ id: string; status: string; nextRunAt?: string; lastRunAt?: string }> = [];

    const scheduler = createTimeScheduler({
      now: () => new Date("2026-04-20T01:00:00.000Z"),
      listDueReminders: async () => [],
      listDueJobs: async () => [
        {
          id: "job-quartz-weekday",
          kind: "schedule_job",
          title: "Quartz 工作日巡检",
          scheduleKind: "cron",
          timezone: "Asia/Shanghai",
          ownerScope: "personal",
          status: "scheduled",
          source: "manual",
          cronExpression: "0 0 9 * * 1-5",
          executor: "assistant_prompt",
          sessionMode: "per_run",
          nextRunAt: "2026-04-20T01:00:00.000Z",
          createdAt: "2026-04-18T00:00:00.000Z",
          updatedAt: "2026-04-18T00:00:00.000Z",
        },
      ],
      notifyReminder: async () => true,
      markReminderDelivered: async () => undefined,
      recordExecutionRun: async () => undefined,
      getAvailabilityPolicy: async () => createDefaultAvailabilityPolicy("Asia/Shanghai"),
      saveScheduleJob: async (job) => {
        savedJobs.push({
          id: job.id,
          status: job.status,
          nextRunAt: job.nextRunAt,
          lastRunAt: job.lastRunAt,
        });
      },
      runScheduleJob: async () => ({ outputSummary: "ok", sessionId: "sess-quartz-cron" }),
    });

    await scheduler.tick();

    expect(savedJobs).toEqual([
      {
        id: "job-quartz-weekday",
        status: "running",
        nextRunAt: "2026-04-20T01:00:00.000Z",
        lastRunAt: undefined,
      },
      {
        id: "job-quartz-weekday",
        status: "scheduled",
        nextRunAt: "2026-04-21T01:00:00.000Z",
        lastRunAt: "2026-04-20T01:00:00.000Z",
      },
    ]);
  });

  it("still saves the next interval run when execution recording fails", async () => {
    const savedJobs: Array<{ id: string; status: string; nextRunAt?: string; lastRunAt?: string }> = [];

    const scheduler = createTimeScheduler({
      now: () => new Date("2026-04-20T07:00:00.000Z"),
      listDueReminders: async () => [],
      listDueJobs: async () => [
        {
          id: "job-recording-fails",
          kind: "schedule_job",
          title: "记录失败仍推进",
          scheduleKind: "interval",
          timezone: "Asia/Shanghai",
          ownerScope: "personal",
          status: "scheduled",
          source: "manual",
          intervalMinutes: 60,
          executor: "assistant_prompt",
          sessionMode: "per_run",
          nextRunAt: "2026-04-20T07:00:00.000Z",
          createdAt: "2026-04-18T00:00:00.000Z",
          updatedAt: "2026-04-18T00:00:00.000Z",
        },
      ],
      notifyReminder: async () => true,
      markReminderDelivered: async () => undefined,
      recordExecutionRun: async () => {
        throw new Error("execution run store unavailable");
      },
      getAvailabilityPolicy: async () => createDefaultAvailabilityPolicy("Asia/Shanghai"),
      saveScheduleJob: async (job) => {
        savedJobs.push({
          id: job.id,
          status: job.status,
          nextRunAt: job.nextRunAt,
          lastRunAt: job.lastRunAt,
        });
      },
      runScheduleJob: async () => ({ outputSummary: "ok", sessionId: "sess-recording-fails" }),
    });

    await expect(scheduler.tick()).resolves.toBeUndefined();

    expect(savedJobs).toEqual([
      {
        id: "job-recording-fails",
        status: "running",
        nextRunAt: "2026-04-20T07:00:00.000Z",
        lastRunAt: undefined,
      },
      {
        id: "job-recording-fails",
        status: "scheduled",
        nextRunAt: "2026-04-20T08:00:00.000Z",
        lastRunAt: "2026-04-20T07:00:00.000Z",
      },
    ]);
  });

  it("reschedules failed interval jobs inside the retry window before returning to normal cadence", async () => {
    const savedJobs: Array<{
      id: string;
      status: string;
      nextRunAt?: string;
      lastRunAt?: string;
      retryState?: { retryCount: number; firstFailedAt?: string; lastError?: string };
    }> = [];

    const scheduler = createTimeScheduler({
      now: () => new Date("2026-04-20T07:00:00.000Z"),
      listDueReminders: async () => [],
      listDueJobs: async () => [
        {
          id: "job-retry",
          kind: "schedule_job",
          title: "失败后短重试",
          scheduleKind: "interval",
          timezone: "Asia/Shanghai",
          ownerScope: "personal",
          status: "scheduled",
          source: "manual",
          intervalMinutes: 60,
          executor: "assistant_prompt",
          sessionMode: "per_run",
          retryPolicy: { enabled: true, maxRetries: 2, delayMinutes: 10 },
          nextRunAt: "2026-04-20T07:00:00.000Z",
          createdAt: "2026-04-18T00:00:00.000Z",
          updatedAt: "2026-04-18T00:00:00.000Z",
        } as any,
      ],
      notifyReminder: async () => true,
      markReminderDelivered: async () => undefined,
      recordExecutionRun: async () => undefined,
      getAvailabilityPolicy: async () => createDefaultAvailabilityPolicy("Asia/Shanghai"),
      saveScheduleJob: async (job) => {
        savedJobs.push({
          id: job.id,
          status: job.status,
          nextRunAt: job.nextRunAt,
          lastRunAt: job.lastRunAt,
          retryState: (job as any).retryState,
        });
      },
      runScheduleJob: async () => {
        throw new Error("网络临时失败");
      },
    });

    await scheduler.tick();

    expect(savedJobs).toEqual([
      {
        id: "job-retry",
        status: "running",
        nextRunAt: "2026-04-20T07:00:00.000Z",
        lastRunAt: undefined,
        retryState: undefined,
      },
      {
        id: "job-retry",
        status: "scheduled",
        nextRunAt: "2026-04-20T07:10:00.000Z",
        lastRunAt: "2026-04-20T07:00:00.000Z",
        retryState: {
          retryCount: 1,
          firstFailedAt: "2026-04-20T07:00:00.000Z",
          lastError: "网络临时失败",
        },
      },
    ]);
  });

  it("pauses recurring schedule jobs after the retry window is exhausted", async () => {
    const savedJobs: Array<{
      id: string;
      status: string;
      nextRunAt?: string;
      lastRunAt?: string;
      retryState?: { retryCount: number; firstFailedAt?: string; lastError?: string };
    }> = [];

    const scheduler = createTimeScheduler({
      now: () => new Date("2026-04-20T07:00:00.000Z"),
      listDueReminders: async () => [],
      listDueJobs: async () => [
        {
          id: "job-retry-exhausted",
          kind: "schedule_job",
          title: "连续失败自动暂停",
          scheduleKind: "interval",
          timezone: "Asia/Shanghai",
          ownerScope: "silicon_person",
          ownerId: "sp-1",
          status: "scheduled",
          source: "manual",
          intervalMinutes: 60,
          executor: "assistant_prompt",
          sessionMode: "per_run",
          retryPolicy: { enabled: true, maxRetries: 2, delayMinutes: 10 },
          retryState: {
            retryCount: 2,
            firstFailedAt: "2026-04-20T06:40:00.000Z",
            lastError: "连续两次网络失败",
          },
          nextRunAt: "2026-04-20T07:00:00.000Z",
          createdAt: "2026-04-18T00:00:00.000Z",
          updatedAt: "2026-04-20T06:50:00.000Z",
        } as any,
      ],
      notifyReminder: async () => true,
      markReminderDelivered: async () => undefined,
      recordExecutionRun: async () => undefined,
      getAvailabilityPolicy: async () => createDefaultAvailabilityPolicy("Asia/Shanghai"),
      saveScheduleJob: async (job) => {
        savedJobs.push({
          id: job.id,
          status: job.status,
          nextRunAt: job.nextRunAt,
          lastRunAt: job.lastRunAt,
          retryState: (job as any).retryState,
        });
      },
      runScheduleJob: async () => {
        throw new Error("最终重试仍失败");
      },
    });

    await scheduler.tick();

    expect(savedJobs).toEqual([
      {
        id: "job-retry-exhausted",
        status: "running",
        nextRunAt: "2026-04-20T07:00:00.000Z",
        lastRunAt: undefined,
        retryState: {
          retryCount: 2,
          firstFailedAt: "2026-04-20T06:40:00.000Z",
          lastError: "连续两次网络失败",
        },
      },
      {
        id: "job-retry-exhausted",
        status: "paused",
        nextRunAt: undefined,
        lastRunAt: "2026-04-20T07:00:00.000Z",
        retryState: {
          retryCount: 2,
          firstFailedAt: "2026-04-20T06:40:00.000Z",
          lastError: "最终重试仍失败",
        },
      },
    ]);
  });

  it("tracks default recurring job failures when no retry policy is configured", async () => {
    const savedJobs: Array<{
      id: string;
      status: string;
      nextRunAt?: string;
      lastRunAt?: string;
      retryState?: { retryCount: number; firstFailedAt?: string; lastError?: string };
    }> = [];

    const scheduler = createTimeScheduler({
      now: () => new Date("2026-04-20T07:00:00.000Z"),
      listDueReminders: async () => [],
      listDueJobs: async () => [
        {
          id: "job-default-failure-budget",
          kind: "schedule_job",
          title: "默认失败预算",
          scheduleKind: "interval",
          timezone: "Asia/Shanghai",
          ownerScope: "personal",
          status: "scheduled",
          source: "manual",
          intervalMinutes: 60,
          executor: "assistant_prompt",
          sessionMode: "per_run",
          nextRunAt: "2026-04-20T07:00:00.000Z",
          createdAt: "2026-04-18T00:00:00.000Z",
          updatedAt: "2026-04-18T00:00:00.000Z",
        } as any,
      ],
      notifyReminder: async () => true,
      markReminderDelivered: async () => undefined,
      recordExecutionRun: async () => undefined,
      getAvailabilityPolicy: async () => createDefaultAvailabilityPolicy("Asia/Shanghai"),
      saveScheduleJob: async (job) => {
        savedJobs.push({
          id: job.id,
          status: job.status,
          nextRunAt: job.nextRunAt,
          lastRunAt: job.lastRunAt,
          retryState: (job as any).retryState,
        });
      },
      runScheduleJob: async () => {
        throw new Error("模型配置缺失");
      },
    });

    await scheduler.tick();

    expect(savedJobs.at(-1)).toEqual({
      id: "job-default-failure-budget",
      status: "scheduled",
      nextRunAt: "2026-04-20T08:00:00.000Z",
      lastRunAt: "2026-04-20T07:00:00.000Z",
      retryState: {
        retryCount: 1,
        firstFailedAt: "2026-04-20T07:00:00.000Z",
        lastError: "模型配置缺失",
      },
    });
  });

  it("pauses recurring schedule jobs without retry policy after three consecutive failures", async () => {
    const savedJobs: Array<{
      id: string;
      status: string;
      nextRunAt?: string;
      lastRunAt?: string;
      retryState?: { retryCount: number; firstFailedAt?: string; lastError?: string };
    }> = [];

    const scheduler = createTimeScheduler({
      now: () => new Date("2026-04-20T07:00:00.000Z"),
      listDueReminders: async () => [],
      listDueJobs: async () => [
        {
          id: "job-default-failure-paused",
          kind: "schedule_job",
          title: "默认连续失败暂停",
          scheduleKind: "cron",
          timezone: "Asia/Shanghai",
          ownerScope: "personal",
          status: "scheduled",
          source: "manual",
          cronExpression: "0 8 * * *",
          executor: "assistant_prompt",
          sessionMode: "per_run",
          retryState: {
            retryCount: 2,
            firstFailedAt: "2026-04-18T07:00:00.000Z",
            lastError: "前两次失败",
          },
          nextRunAt: "2026-04-20T07:00:00.000Z",
          createdAt: "2026-04-18T00:00:00.000Z",
          updatedAt: "2026-04-20T06:00:00.000Z",
        } as any,
      ],
      notifyReminder: async () => true,
      markReminderDelivered: async () => undefined,
      recordExecutionRun: async () => undefined,
      getAvailabilityPolicy: async () => createDefaultAvailabilityPolicy("Asia/Shanghai"),
      saveScheduleJob: async (job) => {
        savedJobs.push({
          id: job.id,
          status: job.status,
          nextRunAt: job.nextRunAt,
          lastRunAt: job.lastRunAt,
          retryState: (job as any).retryState,
        });
      },
      runScheduleJob: async () => {
        throw new Error("第三次仍失败");
      },
    });

    await scheduler.tick();

    expect(savedJobs.at(-1)).toEqual({
      id: "job-default-failure-paused",
      status: "paused",
      nextRunAt: undefined,
      lastRunAt: "2026-04-20T07:00:00.000Z",
      retryState: {
        retryCount: 3,
        firstFailedAt: "2026-04-18T07:00:00.000Z",
        lastError: "第三次仍失败",
      },
    });
  });

  it("updates the final error when a once schedule job exhausts retries", async () => {
    const savedJobs: Array<{
      id: string;
      status: string;
      nextRunAt?: string;
      lastRunAt?: string;
      retryState?: { retryCount: number; firstFailedAt?: string; lastError?: string };
    }> = [];

    const scheduler = createTimeScheduler({
      now: () => new Date("2026-04-20T07:00:00.000Z"),
      listDueReminders: async () => [],
      listDueJobs: async () => [
        {
          id: "job-once-retry-exhausted",
          kind: "schedule_job",
          title: "一次性任务最终失败",
          scheduleKind: "once",
          timezone: "Asia/Shanghai",
          ownerScope: "personal",
          status: "scheduled",
          source: "manual",
          startsAt: "2026-04-20T07:00:00.000Z",
          executor: "assistant_prompt",
          sessionMode: "per_run",
          retryPolicy: { enabled: true, maxRetries: 2, delayMinutes: 10 },
          retryState: {
            retryCount: 2,
            firstFailedAt: "2026-04-20T06:40:00.000Z",
            lastError: "旧失败原因",
          },
          nextRunAt: "2026-04-20T07:00:00.000Z",
          createdAt: "2026-04-18T00:00:00.000Z",
          updatedAt: "2026-04-20T06:50:00.000Z",
        } as any,
      ],
      notifyReminder: async () => true,
      markReminderDelivered: async () => undefined,
      recordExecutionRun: async () => undefined,
      getAvailabilityPolicy: async () => createDefaultAvailabilityPolicy("Asia/Shanghai"),
      saveScheduleJob: async (job) => {
        savedJobs.push({
          id: job.id,
          status: job.status,
          nextRunAt: job.nextRunAt,
          lastRunAt: job.lastRunAt,
          retryState: (job as any).retryState,
        });
      },
      runScheduleJob: async () => {
        throw new Error("最终一次性任务失败");
      },
    });

    await scheduler.tick();

    expect(savedJobs.at(-1)).toEqual({
      id: "job-once-retry-exhausted",
      status: "failed",
      nextRunAt: undefined,
      lastRunAt: "2026-04-20T07:00:00.000Z",
      retryState: {
        retryCount: 2,
        firstFailedAt: "2026-04-20T06:40:00.000Z",
        lastError: "最终一次性任务失败",
      },
    });
  });

  it("skips stale missed interval jobs without swallowing the next valid interval", async () => {
    let executionCount = 0;
    const recordedRuns: Array<{
      entityId: string;
      status: string;
      startedAt: string;
      finishedAt?: string;
      outputSummary?: string;
    }> = [];
    const savedJobs: Array<{
      id: string;
      status: string;
      nextRunAt?: string;
      lastRunAt?: string;
      retryState?: { retryCount: number };
    }> = [];
    const ledgerEvents: Array<{
      phase: "started" | "finished";
      jobId: string;
      status?: string;
      summary?: string;
      ledgerRecordId?: string;
    }> = [];

    const scheduler = createTimeScheduler({
      now: () => new Date("2026-04-20T07:00:00.000Z"),
      listDueReminders: async () => [],
      listDueJobs: async () => [
        {
          id: "job-skip-missed",
          kind: "schedule_job",
          title: "过期巡检跳过",
          scheduleKind: "interval",
          timezone: "Asia/Shanghai",
          ownerScope: "personal",
          status: "scheduled",
          source: "manual",
          intervalMinutes: 60,
          executor: "assistant_prompt",
          sessionMode: "per_run",
          retryState: { retryCount: 1, firstFailedAt: "2026-04-20T05:50:00.000Z", lastError: "历史失败" },
          wakePolicy: { mode: "skip_missed", graceMinutes: 15 },
          nextRunAt: "2026-04-20T06:00:00.000Z",
          createdAt: "2026-04-18T00:00:00.000Z",
          updatedAt: "2026-04-18T00:00:00.000Z",
        } as any,
      ],
      notifyReminder: async () => true,
      markReminderDelivered: async () => undefined,
      recordExecutionRun: async (run) => {
        recordedRuns.push({
          entityId: run.entityId,
          status: run.status,
          startedAt: run.startedAt,
          finishedAt: run.finishedAt,
          outputSummary: run.outputSummary,
        });
      },
      getAvailabilityPolicy: async () => createDefaultAvailabilityPolicy("Asia/Shanghai"),
      saveScheduleJob: async (job) => {
        savedJobs.push({
          id: job.id,
          status: job.status,
          nextRunAt: job.nextRunAt,
          lastRunAt: job.lastRunAt,
          retryState: (job as any).retryState,
        });
      },
      runScheduleJob: async () => {
        executionCount += 1;
        return { outputSummary: "不应该补跑", sessionId: "sess-skip-missed" };
      },
      recordScheduleJobLedger: async (event) => {
        ledgerEvents.push({
          phase: event.phase,
          jobId: event.job.id,
          status: event.status,
          summary: event.summary,
          ledgerRecordId: event.ledgerRecordId,
        });
        return event.phase === "started" ? { ledgerRecordId: "ledger-skip-missed" } : {};
      },
    });

    await scheduler.tick();

    expect(executionCount).toBe(0);
    expect(recordedRuns).toEqual([
      {
        entityId: "job-skip-missed",
        status: "cancelled",
        startedAt: "2026-04-20T07:00:00.000Z",
        finishedAt: "2026-04-20T07:00:00.000Z",
        outputSummary: "已按错过触发策略跳过本次执行，原计划触发时间 2026-04-20T06:00:00.000Z",
      },
    ]);
    expect(savedJobs).toEqual([
      {
        id: "job-skip-missed",
        status: "scheduled",
        nextRunAt: "2026-04-20T07:00:00.000Z",
        lastRunAt: undefined,
        retryState: undefined,
      },
    ]);
    expect(ledgerEvents).toEqual([
      {
        phase: "started",
        jobId: "job-skip-missed",
        status: "running",
        summary: undefined,
        ledgerRecordId: undefined,
      },
      {
        phase: "finished",
        jobId: "job-skip-missed",
        status: "cancelled",
        summary: "已按错过触发策略跳过本次执行，原计划触发时间 2026-04-20T06:00:00.000Z",
        ledgerRecordId: "ledger-skip-missed",
      },
    ]);
  });

  it("pauses retry-exhausted recurring jobs instead of returning to normal cadence", async () => {
    const savedJobs: Array<{
      id: string;
      status: string;
      nextRunAt?: string;
      lastRunAt?: string;
      retryState?: { retryCount: number; firstFailedAt?: string; lastError?: string };
    }> = [];

    const scheduler = createTimeScheduler({
      now: () => new Date("2026-04-20T07:00:00.000Z"),
      listDueReminders: async () => [],
      listDueJobs: async () => [
        {
          id: "job-retry-exhausted",
          kind: "schedule_job",
          title: "重试用尽后暂停",
          scheduleKind: "interval",
          timezone: "Asia/Shanghai",
          ownerScope: "personal",
          status: "scheduled",
          source: "manual",
          intervalMinutes: 60,
          executor: "assistant_prompt",
          sessionMode: "per_run",
          retryPolicy: { enabled: true, maxRetries: 2, delayMinutes: 10 },
          retryState: { retryCount: 2, firstFailedAt: "2026-04-20T06:40:00.000Z", lastError: "连续失败" },
          nextRunAt: "2026-04-20T07:00:00.000Z",
          createdAt: "2026-04-18T00:00:00.000Z",
          updatedAt: "2026-04-18T00:00:00.000Z",
        } as any,
      ],
      notifyReminder: async () => true,
      markReminderDelivered: async () => undefined,
      recordExecutionRun: async () => undefined,
      getAvailabilityPolicy: async () => createDefaultAvailabilityPolicy("Asia/Shanghai"),
      saveScheduleJob: async (job) => {
        savedJobs.push({
          id: job.id,
          status: job.status,
          nextRunAt: job.nextRunAt,
          lastRunAt: job.lastRunAt,
          retryState: (job as any).retryState,
        });
      },
      runScheduleJob: async () => {
        throw new Error("仍然失败");
      },
    });

    await scheduler.tick();

    expect(savedJobs.at(-1)).toEqual({
      id: "job-retry-exhausted",
      status: "paused",
      nextRunAt: undefined,
      lastRunAt: "2026-04-20T07:00:00.000Z",
      retryState: {
        retryCount: 2,
        firstFailedAt: "2026-04-20T06:40:00.000Z",
        lastError: "仍然失败",
      },
    });
  });

});
