import { describe, expect, it, vi } from "vitest";

import type {
  AwarenessAction,
  AwarenessRoutine,
  AwarenessSignal,
  AwarenessTickReceipt,
  AvailabilityPolicy,
  CreateMemoryCandidateInput,
  LongRunRecord,
  MemoryCandidate,
  RawSignal,
} from "@shared/contracts";
import {
  createDefaultActionPolicy,
  createDefaultBudgetPolicy,
  createDefaultCatchUpPolicy,
  createDefaultDecisionPolicy,
  createDefaultDeliveryPolicy,
  createDefaultQuietHoursPolicy,
} from "@shared/contracts";
import { createAwarenessRuntime } from "../src/main/services/awareness-runtime";

type LedgerListQuery = {
  kind?: LongRunRecord["kind"];
  status?: LongRunRecord["status"];
  deliveryStatus?: LongRunRecord["deliveryStatus"];
  limit?: number;
};

/** 构造测试用值守规则，确保调度语义测试只关注运行时行为。 */
function createRoutine(overrides: Partial<AwarenessRoutine> = {}): AwarenessRoutine {
  const now = "2026-05-16T10:00:00.000Z";
  return {
    id: "routine-1",
    name: "个人值守",
    scope: { kind: "personal" },
    purpose: "检查日程和后台任务",
    cadenceMinutes: 30,
    activeHours: [{ weekday: 6, start: "00:00", end: "23:59" }],
    signalSources: ["schedule_job", "agent_task"],
    decisionPolicy: createDefaultDecisionPolicy(),
    actionPolicy: createDefaultActionPolicy(),
    deliveryPolicy: createDefaultDeliveryPolicy(),
    budgetPolicy: createDefaultBudgetPolicy(),
    quietHoursPolicy: createDefaultQuietHoursPolicy(),
    catchUpPolicy: createDefaultCatchUpPolicy(),
    standingOrderIds: [],
    status: "enabled",
    consecutiveFailures: 0,
    nextRunAt: "2026-05-16T09:30:00.000Z",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

/** 构造测试用长任务账本记录，避免每个用例重复填充基础字段。 */
function createLedgerRecord(overrides: Partial<LongRunRecord> = {}): LongRunRecord {
  const now = "2026-05-16T10:00:00.000Z";
  return {
    id: "ledger-1",
    kind: "schedule_job",
    sourceId: "job-1",
    sourceTitle: "测试任务",
    scope: { kind: "personal" },
    status: "succeeded",
    startedAt: now,
    finishedAt: now,
    resultSummary: "执行成功",
    deliveryStatus: "not_required",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

/** 构造运行时测试夹具，集中记录调度副作用。 */
function createRuntimeHarness(options: {
  nowIso?: string;
  routines?: AwarenessRoutine[];
  rawSignals?: RawSignal[];
  storedSignals?: AwarenessSignal[];
  ledgerRecords?: LongRunRecord[];
  collectorThrows?: boolean;
  enableMemoryReview?: boolean;
  awarenessReviewPendingBacklog?: number;
  lowTrustPendingBacklog?: number;
  executeScheduleJob?: (jobId: string) => Promise<void>;
  createAgentTask?: (payload: Record<string, unknown>) => Promise<void>;
  triggerWorkflow?: (workflowId: string, payload?: Record<string, unknown>) => Promise<void>;
  notifyUser?: (payload: { routine: AwarenessRoutine; signals: AwarenessSignal[]; action: AwarenessAction }) => Promise<void>;
}) {
  const nowIso = options.nowIso ?? "2026-05-16T10:00:00.000Z";
  const routines = [...(options.routines ?? [createRoutine()])];
  const storedSignals: AwarenessSignal[] = [...(options.storedSignals ?? [])];
  const upsertedSignals: AwarenessSignal[] = [];
  const receipts: AwarenessTickReceipt[] = [];
  const updatedRoutines: AwarenessRoutine[] = [];
  const createdMemoryCandidates: CreateMemoryCandidateInput[] = [];
  const listLedgerRecordQueries: LedgerListQuery[] = [];
  let listLedgerRecordsCalls = 0;
  const modelDecide = vi.fn(async () => ({
    routineId: "routine-1",
    notify: false,
    actions: [],
    requiresApproval: false,
    reason: "测试决策",
    confidence: 1,
    modelUsed: false,
  }));

  const runtime = createAwarenessRuntime({
    store: {
      listDueRoutines: async () => routines,
      cleanupStaleSignals: async () => 0,
      findSignalByFingerprint: async (fingerprint: string) =>
        storedSignals.find((signal) => signal.fingerprint === fingerprint) ?? null,
      upsertSignal: async (signal: AwarenessSignal) => {
        upsertedSignals.push(signal);
        storedSignals.push(signal);
      },
      updateRoutineAfterTick: async (id: string, succeeded: boolean, receipt: AwarenessTickReceipt, patch = {}) => {
        const routine = routines.find((item) => item.id === id);
        if (!routine) return null;
        const updated = {
          ...routine,
          ...patch,
          consecutiveFailures: succeeded ? 0 : routine.consecutiveFailures + 1,
          status: !succeeded && routine.consecutiveFailures + 1 >= 3 ? "failed" as const : routine.status,
          lastRunAt: nowIso,
          nextRunAt: new Date(new Date(nowIso).getTime() + routine.cadenceMinutes * 60_000).toISOString(),
          lastReceipt: receipt,
          updatedAt: nowIso,
        };
        receipts.push(receipt);
        updatedRoutines.push(updated);
        return updated;
      },
      getRoutine: async (id: string) => routines.find((routine) => routine.id === id) ?? null,
      listRoutines: async () => routines,
      listSignals: async (status?: AwarenessSignal["status"]) =>
        status ? storedSignals.filter((signal) => signal.status === status) : storedSignals,
    } as never,
    signalCollector: {
      collect: () => {
        if (options.collectorThrows) throw new Error("collector failed");
        return options.rawSignals ?? [];
      },
    },
    decisionEngine: { decide: modelDecide } as never,
    standingOrderService: { list: async () => [] } as never,
    ledger: {
      createRecord: () => ({
        id: "ledger-1",
        kind: "awareness_routine",
        sourceId: "routine-1",
        scope: { kind: "personal" },
        status: "running",
        startedAt: nowIso,
        deliveryStatus: "not_required",
        createdAt: nowIso,
        updatedAt: nowIso,
      } satisfies LongRunRecord),
      upsertRecord: async () => undefined,
      finishRecord: async () => undefined,
      markDelivered: async () => undefined,
      writeAuditEvent: async () => undefined,
      listRecords: async (query?: LedgerListQuery) => {
        listLedgerRecordsCalls += 1;
        listLedgerRecordQueries.push(query ?? {});
        return (options.ledgerRecords ?? [])
          .filter((record) => !query?.kind || record.kind === query.kind)
          .filter((record) => !query?.status || record.status === query.status)
          .filter((record) => !query?.deliveryStatus || record.deliveryStatus === query.deliveryStatus)
          .slice(0, query?.limit ?? 50);
      },
    } as never,
    memoryVault: options.enableMemoryReview
      ? {
          listCandidates: async () => [],
          countPendingAwarenessReviewCandidates: async () => options.awarenessReviewPendingBacklog ?? 0,
          countPendingLowTrustCandidates: async () => options.lowTrustPendingBacklog ?? 0,
          createCandidate: async (input: CreateMemoryCandidateInput) => {
            createdMemoryCandidates.push(input);
            return {
              ...input,
              id: `candidate-${createdMemoryCandidates.length}`,
              status: "pending",
              createdAt: nowIso,
              updatedAt: nowIso,
            } as MemoryCandidate;
          },
        }
      : undefined,
    executeScheduleJob: options.executeScheduleJob,
    createAgentTask: options.createAgentTask,
    triggerWorkflow: options.triggerWorkflow,
    notifyUser: options.notifyUser,
    getAvailabilityPolicy: async () => ({
      timezone: "Asia/Shanghai",
      workingHours: [],
      quietHours: { enabled: false, start: "22:00", end: "08:00" },
      notificationWindows: [],
      focusBlocks: [],
    } satisfies AvailabilityPolicy),
    broadcastEvent: vi.fn(),
    now: () => new Date(nowIso),
  } as never);

  return {
    runtime,
    modelDecide,
    upsertedSignals,
    receipts,
    updatedRoutines,
    createdMemoryCandidates,
    listLedgerRecordQueries,
    get listLedgerRecordsCalls() {
      return listLedgerRecordsCalls;
    },
  };
}

describe("awareness runtime scheduler", () => {
  it("skips routines outside active hours without collecting signals or calling model", async () => {
    const harness = createRuntimeHarness({
      nowIso: "2026-05-16T20:00:00.000Z",
      routines: [createRoutine({ activeHours: [{ weekday: 6, start: "09:00", end: "18:00" }] })],
      rawSignals: [
        {
          sourceKind: "schedule_job",
          sourceId: "job-1",
          scope: { kind: "personal" },
          severity: "critical",
          summary: "任务失败",
          fingerprint: "job:failed:job-1",
        },
      ],
    });

    await harness.runtime.tick();

    expect(harness.modelDecide).not.toHaveBeenCalled();
    expect(harness.updatedRoutines[0]?.lastSkippedReason).toBe("outside_active_hours");
    expect(harness.receipts[0]?.signalsCollected).toBe(0);
    expect(harness.receipts[0]?.modelCalled).toBe(false);
  });

  it("does not call the decision engine when no signal is collected", async () => {
    const harness = createRuntimeHarness({ rawSignals: [] });

    await harness.runtime.tick();

    expect(harness.modelDecide).not.toHaveBeenCalled();
    expect(harness.updatedRoutines[0]?.lastSkippedReason).toBe("no_signal");
  });

  it("refreshes repeated active signal fingerprints without treating them as new decisions", async () => {
    const existingSignal: AwarenessSignal = {
      id: "signal-existing",
      sourceKind: "session_stuck",
      sourceId: "session-1",
      scope: { kind: "personal" },
      severity: "warning",
      status: "active",
      summary: "助手说明计划时卡住",
      fingerprint: "session:stuck:plan-explanation",
      occurrenceCount: 1,
      createdAt: "2026-05-16T09:00:00.000Z",
      updatedAt: "2026-05-16T09:00:00.000Z",
    };
    const harness = createRuntimeHarness({
      routines: [createRoutine({ signalSources: ["session_stuck"] })],
      storedSignals: [existingSignal],
      rawSignals: [
        {
          sourceKind: "session_stuck",
          sourceId: "session-1",
          scope: { kind: "silicon_person", ownerId: "assistant-1" },
          severity: "warning",
          summary: "助手说明计划时再次卡住",
          fingerprint: "session:stuck:plan-explanation",
        },
      ],
    });

    await harness.runtime.tick();

    expect(harness.upsertedSignals).toHaveLength(1);
    expect(harness.upsertedSignals[0]).toMatchObject({
      fingerprint: "session:stuck:plan-explanation",
      scope: { kind: "silicon_person", ownerId: "assistant-1" },
    });
    expect(harness.modelDecide).not.toHaveBeenCalled();
    expect(harness.receipts[0]?.signalsNew).toBe(0);
    expect(harness.updatedRoutines[0]?.lastSkippedReason).toBe("no_signal");
  });

  it("runs a missed routine once and advances nextRunAt from the current tick time", async () => {
    const harness = createRuntimeHarness({
      nowIso: "2026-05-16T12:00:00.000Z",
      routines: [createRoutine({ nextRunAt: "2026-05-15T08:00:00.000Z" })],
      rawSignals: [],
    });

    await harness.runtime.tick();

    expect(harness.updatedRoutines).toHaveLength(1);
    expect(harness.updatedRoutines[0]?.nextRunAt).toBe("2026-05-16T12:30:00.000Z");
  });

  it("marks a routine failed after three consecutive scheduler failures", async () => {
    const harness = createRuntimeHarness({
      routines: [createRoutine({ consecutiveFailures: 2 })],
      collectorThrows: true,
    });

    await harness.runtime.tick();

    expect(harness.updatedRoutines[0]?.status).toBe("failed");
  });

  it("executes approved schedule job actions through the runtime dependency", async () => {
    const executeScheduleJob = vi.fn(async () => undefined);
    const harness = createRuntimeHarness({
      executeScheduleJob,
      routines: [
        createRoutine({
          actionPolicy: {
            ...createDefaultActionPolicy(),
            autoAllow: ["log_only", "dismiss_signal", "execute_schedule_job"],
            requireApproval: ["create_agent_task", "trigger_workflow", "notify_user"],
          },
        }),
      ],
      rawSignals: [
        {
          sourceKind: "schedule_job",
          sourceId: "job-1",
          scope: { kind: "personal" },
          severity: "warning",
          summary: "定时任务失败",
          fingerprint: "job:failed:job-1",
        },
      ],
    });
    harness.modelDecide.mockResolvedValueOnce({
      routineId: "routine-1",
      notify: false,
      actions: [
        {
          kind: "execute_schedule_job",
          description: "重跑失败定时任务",
          riskLevel: "medium",
          payload: { jobId: "job-1" },
        },
      ],
      requiresApproval: false,
      reason: "定时任务失败后按值守策略重跑",
      confidence: 1,
      modelUsed: false,
    });

    await harness.runtime.tick();

    expect(executeScheduleJob).toHaveBeenCalledWith("job-1");
    expect(harness.receipts[0]?.actionsExecuted).toBe(1);
    expect(harness.receipts[0]?.actionsBlocked).toBe(0);
  });

  it("creates approved agent task actions through the runtime dependency", async () => {
    const createAgentTask = vi.fn(async () => undefined);
    const actionPayload = {
      sourceSessionId: "session-1",
      instruction: "检查失败的定时任务并给出恢复建议",
      assigneeIds: ["sp-1"],
    };
    const harness = createRuntimeHarness({
      createAgentTask,
      routines: [
        createRoutine({
          actionPolicy: {
            ...createDefaultActionPolicy(),
            autoAllow: ["log_only", "dismiss_signal", "create_agent_task"],
            requireApproval: ["trigger_workflow", "notify_user", "execute_schedule_job"],
          },
        }),
      ],
      rawSignals: [
        {
          sourceKind: "schedule_job",
          sourceId: "job-1",
          scope: { kind: "personal" },
          severity: "warning",
          summary: "定时任务连续失败",
          fingerprint: "job:failed:job-1",
        },
      ],
    });
    harness.modelDecide.mockResolvedValueOnce({
      routineId: "routine-1",
      notify: false,
      actions: [
        {
          kind: "create_agent_task",
          description: "创建助手任务排查失败定时任务",
          riskLevel: "medium",
          payload: actionPayload,
        },
      ],
      requiresApproval: false,
      reason: "连续失败需要委派助手排查",
      confidence: 1,
      modelUsed: false,
    });

    await harness.runtime.tick();

    expect(createAgentTask).toHaveBeenCalledWith(actionPayload);
    expect(harness.receipts[0]?.actionsExecuted).toBe(1);
    expect(harness.receipts[0]?.actionsBlocked).toBe(0);
  });

  it("triggers approved workflow actions through the runtime dependency", async () => {
    const triggerWorkflow = vi.fn(async () => undefined);
    const actionPayload = {
      workflowId: "workflow-1",
      initialState: { topic: "自动化恢复" },
    };
    const harness = createRuntimeHarness({
      triggerWorkflow,
      routines: [
        createRoutine({
          signalSources: ["workflow_run"],
          actionPolicy: {
            ...createDefaultActionPolicy(),
            autoAllow: ["log_only", "dismiss_signal", "trigger_workflow"],
            requireApproval: ["create_agent_task", "notify_user", "execute_schedule_job"],
          },
        }),
      ],
      rawSignals: [
        {
          sourceKind: "workflow_run",
          sourceId: "run-1",
          scope: { kind: "personal" },
          severity: "warning",
          summary: "工作流需要补偿运行",
          fingerprint: "workflow:retry:run-1",
        },
      ],
    });
    harness.modelDecide.mockResolvedValueOnce({
      routineId: "routine-1",
      notify: false,
      actions: [
        {
          kind: "trigger_workflow",
          description: "触发自动化恢复工作流",
          riskLevel: "medium",
          payload: actionPayload,
        },
      ],
      requiresApproval: false,
      reason: "工作流失败后按值守策略触发恢复流程",
      confidence: 1,
      modelUsed: false,
    });

    await harness.runtime.tick();

    expect(triggerWorkflow).toHaveBeenCalledWith("workflow-1", actionPayload);
    expect(harness.receipts[0]?.actionsExecuted).toBe(1);
    expect(harness.receipts[0]?.actionsBlocked).toBe(0);
  });

  it("notifies approved user actions through the runtime dependency", async () => {
    const notifyUser = vi.fn(async () => undefined);
    const harness = createRuntimeHarness({
      notifyUser,
      routines: [
        createRoutine({
          actionPolicy: {
            ...createDefaultActionPolicy(),
            autoAllow: ["log_only", "dismiss_signal", "notify_user"],
            requireApproval: ["create_agent_task", "trigger_workflow", "execute_schedule_job"],
          },
        }),
      ],
      rawSignals: [
        {
          sourceKind: "schedule_job",
          sourceId: "job-1",
          scope: { kind: "personal" },
          severity: "warning",
          summary: "定时任务失败，需要用户查看",
          fingerprint: "job:failed:job-1",
        },
      ],
    });
    harness.modelDecide.mockResolvedValueOnce({
      routineId: "routine-1",
      notify: false,
      actions: [
        {
          kind: "notify_user",
          description: "提醒用户查看失败定时任务",
          riskLevel: "low",
          payload: { title: "值守发现异常", body: "定时任务失败，需要用户查看" },
        },
      ],
      requiresApproval: false,
      reason: "低风险异常只需要通知用户",
      confidence: 1,
      modelUsed: false,
    });

    await harness.runtime.tick();

    expect(notifyUser).toHaveBeenCalledWith({
      routine: expect.objectContaining({ id: "routine-1" }),
      signals: [expect.objectContaining({ summary: "定时任务失败，需要用户查看" })],
      action: expect.objectContaining({
        kind: "notify_user",
        payload: { title: "值守发现异常", body: "定时任务失败，需要用户查看" },
      }),
    });
    expect(harness.receipts[0]?.actionsExecuted).toBe(1);
    expect(harness.receipts[0]?.actionsBlocked).toBe(0);
  });

  it("manual run ignores nextRunAt but still respects active-hour policy", async () => {
    const harness = createRuntimeHarness({
      nowIso: "2026-05-16T20:00:00.000Z",
      routines: [
        createRoutine({
          nextRunAt: "2026-05-17T09:00:00.000Z",
          activeHours: [{ weekday: 6, start: "09:00", end: "18:00" }],
        }),
      ],
    });

    await harness.runtime.runRoutineNow("routine-1");

    expect(harness.updatedRoutines[0]?.lastSkippedReason).toBe("outside_active_hours");
  });

  it("keeps delivered awareness ledger entries in snapshot when recent ledger is crowded", async () => {
    const noisyRecords = Array.from({ length: 20 }, (_, index) =>
      createLedgerRecord({
        id: `ledger-noise-${index}`,
        sourceId: `job-${index}`,
        sourceTitle: `普通任务 ${index}`,
        startedAt: `2026-05-16T09:${String(59 - index).padStart(2, "0")}:00.000Z`,
      }),
    );
    const deliveredAwarenessRecord = createLedgerRecord({
      id: "ledger-awareness-delivered",
      kind: "awareness_routine",
      sourceId: "routine-1",
      sourceTitle: "夜间值守",
      status: "succeeded",
      startedAt: "2026-05-16T08:00:00.000Z",
      finishedAt: "2026-05-16T08:01:00.000Z",
      resultSummary: "发现失败任务，已通知用户。",
      deliveryTarget: "today_catchup",
      deliveryStatus: "delivered",
    });
    const harness = createRuntimeHarness({
      ledgerRecords: [...noisyRecords, deliveredAwarenessRecord],
    });

    const snapshot = await harness.runtime.getSnapshot();

    expect(snapshot.recentLedgerEntries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "ledger-awareness-delivered",
          deliveryStatus: "delivered",
        }),
      ]),
    );
    expect(harness.listLedgerRecordQueries).toEqual(
      expect.arrayContaining([
        { limit: 20 },
        { kind: "awareness_routine", deliveryStatus: "delivered", limit: 10 },
      ]),
    );
  });

  it("persists repeated awareness patterns as pending memory candidates after a tick", async () => {
    const harness = createRuntimeHarness({
      rawSignals: [],
      enableMemoryReview: true,
      ledgerRecords: [
        {
          id: "ledger-failed-1",
          kind: "schedule_job",
          sourceId: "job-weekly-review",
          sourceTitle: "周复盘",
          scope: { kind: "personal" },
          status: "failed",
          startedAt: "2026-05-16T09:00:00.000Z",
          finishedAt: "2026-05-16T09:01:00.000Z",
          error: "模型配置缺失",
          deliveryStatus: "not_required",
          createdAt: "2026-05-16T09:00:00.000Z",
          updatedAt: "2026-05-16T09:01:00.000Z",
        },
        {
          id: "ledger-failed-2",
          kind: "schedule_job",
          sourceId: "job-weekly-review",
          sourceTitle: "周复盘",
          scope: { kind: "personal" },
          status: "failed",
          startedAt: "2026-05-16T09:30:00.000Z",
          finishedAt: "2026-05-16T09:31:00.000Z",
          error: "模型配置缺失",
          deliveryStatus: "not_required",
          createdAt: "2026-05-16T09:30:00.000Z",
          updatedAt: "2026-05-16T09:31:00.000Z",
        },
      ],
    });

    await harness.runtime.tick();

    expect(harness.createdMemoryCandidates).toHaveLength(1);
    expect(harness.createdMemoryCandidates[0]?.candidateKind).toBe("skill_draft");
    expect(harness.createdMemoryCandidates[0]?.trustLevel).toBe("low");
    expect(harness.createdMemoryCandidates[0]?.riskLevel).toBe("medium");
    expect(harness.createdMemoryCandidates[0]?.structuredPayloadJson).toContain("requires_user_review");
  });

  it("reviews resolved approval signals when creating standing order candidates", async () => {
    const nowIso = "2026-05-16T10:00:00.000Z";
    const harness = createRuntimeHarness({
      rawSignals: [],
      enableMemoryReview: true,
      storedSignals: [
        {
          id: "approval-signal-1",
          fingerprint: "approval:schedule_job:weekly-review",
          sourceKind: "approval_pending",
          sourceId: "approval-1",
          scope: { kind: "personal" },
          severity: "warning",
          summary: "用户批准周复盘自动运行。",
          recommendedAction: "execute_schedule_job",
          status: "resolved",
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: "approval-signal-2",
          fingerprint: "approval:schedule_job:weekly-review",
          sourceKind: "approval_pending",
          sourceId: "approval-2",
          scope: { kind: "personal" },
          severity: "warning",
          summary: "用户再次批准周复盘自动运行。",
          recommendedAction: "execute_schedule_job",
          status: "resolved",
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ],
    });

    await harness.runtime.tick();

    expect(harness.createdMemoryCandidates).toHaveLength(1);
    expect(harness.createdMemoryCandidates[0]?.candidateKind).toBe("standing_order");
    expect(JSON.parse(harness.createdMemoryCandidates[0]?.structuredPayloadJson ?? "{}")).toMatchObject({
      target: "standingOrder",
      allowedActions: ["execute_schedule_job"],
    });
  });

  it("downshifts awareness memory review before scanning ledger when review backlog is full", async () => {
    const harness = createRuntimeHarness({
      rawSignals: [],
      enableMemoryReview: true,
      awarenessReviewPendingBacklog: 20,
      ledgerRecords: [
        {
          id: "ledger-failed-1",
          kind: "schedule_job",
          sourceId: "job-weekly-review",
          sourceTitle: "周复盘",
          scope: { kind: "personal" },
          status: "failed",
          startedAt: "2026-05-16T09:00:00.000Z",
          finishedAt: "2026-05-16T09:01:00.000Z",
          error: "模型配置缺失",
          deliveryStatus: "not_required",
          createdAt: "2026-05-16T09:00:00.000Z",
          updatedAt: "2026-05-16T09:01:00.000Z",
        },
        {
          id: "ledger-failed-2",
          kind: "schedule_job",
          sourceId: "job-weekly-review",
          sourceTitle: "周复盘",
          scope: { kind: "personal" },
          status: "failed",
          startedAt: "2026-05-16T09:30:00.000Z",
          finishedAt: "2026-05-16T09:31:00.000Z",
          error: "模型配置缺失",
          deliveryStatus: "not_required",
          createdAt: "2026-05-16T09:30:00.000Z",
          updatedAt: "2026-05-16T09:31:00.000Z",
        },
      ],
    });

    await harness.runtime.tick();

    expect(harness.createdMemoryCandidates).toHaveLength(0);
    expect(harness.listLedgerRecordsCalls).toBe(0);
  });

  it("downshifts awareness memory review before scanning ledger when low-trust candidate backlog is full", async () => {
    const harness = createRuntimeHarness({
      rawSignals: [],
      enableMemoryReview: true,
      awarenessReviewPendingBacklog: 0,
      lowTrustPendingBacklog: 20,
      ledgerRecords: [
        {
          id: "ledger-failed-1",
          kind: "schedule_job",
          sourceId: "job-weekly-review",
          sourceTitle: "周复盘",
          scope: { kind: "personal" },
          status: "failed",
          startedAt: "2026-05-16T09:00:00.000Z",
          finishedAt: "2026-05-16T09:01:00.000Z",
          error: "模型配置缺失",
          deliveryStatus: "not_required",
          createdAt: "2026-05-16T09:00:00.000Z",
          updatedAt: "2026-05-16T09:01:00.000Z",
        },
        {
          id: "ledger-failed-2",
          kind: "schedule_job",
          sourceId: "job-weekly-review",
          sourceTitle: "周复盘",
          scope: { kind: "personal" },
          status: "failed",
          startedAt: "2026-05-16T09:30:00.000Z",
          finishedAt: "2026-05-16T09:31:00.000Z",
          error: "模型配置缺失",
          deliveryStatus: "not_required",
          createdAt: "2026-05-16T09:30:00.000Z",
          updatedAt: "2026-05-16T09:31:00.000Z",
        },
      ],
    });

    await harness.runtime.tick();

    expect(harness.createdMemoryCandidates).toHaveLength(0);
    expect(harness.listLedgerRecordsCalls).toBe(0);
  });
});
