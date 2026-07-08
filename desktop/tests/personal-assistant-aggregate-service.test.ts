import { describe, expect, it, vi } from "vitest";

import type {
  AgentTask,
  AwarenessSnapshot,
  MemoryCandidate,
  MemoryCandidateListResponse,
  TodayBrief,
} from "@shared/contracts";

type ServiceModule = {
  createPersonalAssistantAggregateService: (deps: unknown) => {
    getTodayAggregate: () => Promise<{
      actionItems: Array<{
        id: string;
        sourceKind: string;
        sourceId: string;
        correlationKey?: string;
        occurrenceKey?: string;
        priority: string;
        title: string;
        summary?: string;
        nextAction: { kind: string; route: string };
      }>;
      sourceCounts: Record<string, number>;
      diagnostics: {
        truncated: boolean;
        learningCandidatesScanned: number;
        learningCandidateHasMore: boolean;
      };
    }>;
  };
};

async function loadServiceModule(): Promise<ServiceModule> {
  const module = await import("../src/main/services/personal-assistant-aggregate-service").catch(() => null);
  expect(module, "个人助手聚合服务模块应该存在").not.toBeNull();
  return module as ServiceModule;
}

function createTodayBrief(): TodayBrief {
  return {
    generatedAt: "2026-06-26T08:00:00.000Z",
    timezone: "Asia/Shanghai",
    items: [{
      id: "brief-task-1",
      kind: "task_commitment",
      title: "整理个人助手优化方案",
      summary: "今天需要把整体优化方向落到开发计划。",
      startsAt: "2026-06-26T10:00:00.000Z",
    }],
  };
}

function createAwarenessSnapshot(): AwarenessSnapshot {
  return {
    routines: [],
    activeSignals: [{
      id: "signal-critical-1",
      fingerprint: "schedule:failed:job-1",
      sourceKind: "schedule_job",
      sourceId: "job-1",
      scope: { kind: "personal" },
      severity: "critical",
      title: "每日自动化连续失败",
      summary: "定时任务连续失败，需要人工恢复。",
      recommendedAction: "打开定时任务详情处理恢复。",
      status: "active",
      relatedLedgerRecordId: "ledger-1",
      createdAt: "2026-06-26T08:05:00.000Z",
      updatedAt: "2026-06-26T08:05:00.000Z",
    }],
    standingOrders: [],
    recentLedgerEntries: [{
      id: "ledger-delivered-1",
      kind: "awareness_routine",
      sourceId: "routine-1",
      sourceTitle: "夜间值守",
      scope: { kind: "personal" },
      status: "succeeded",
      startedAt: "2026-06-26T07:00:00.000Z",
      finishedAt: "2026-06-26T07:01:00.000Z",
      resultSummary: "发现失败任务，已送到 Today 补看。",
      deliveryTarget: "today_catchup",
      deliveryStatus: "delivered",
      createdAt: "2026-06-26T07:00:00.000Z",
      updatedAt: "2026-06-26T07:01:00.000Z",
    }],
    pendingApprovals: 0,
    failedRoutineCount: 0,
  };
}

function createCandidate(id: string, title: string, structuredPayloadJson?: string): MemoryCandidate {
  return {
    id,
    type: "AssistantSelfMemoryCandidate",
    status: "pending",
    title,
    body: `${title} 的正文`,
    confidence: 0.84,
    evidenceIds: [`evidence-${id}`],
    domain: "assistant_self",
    scope: { kind: "personal" },
    candidateKind: "remember",
    trustLevel: "medium",
    riskLevel: "low",
    sourceIds: [],
    structuredPayloadJson,
    createdAt: "2026-06-26T08:10:00.000Z",
    updatedAt: "2026-06-26T08:10:00.000Z",
  };
}

function createAgentTask(id: string, status: AgentTask["status"]): AgentTask {
  return {
    id,
    sourceSessionId: "session-1",
    title: status === "waiting_user" ? "等待用户补充调研边界" : "同行调研子任务失败",
    instruction: "分析个人助手竞品。",
    mode: "delegate",
    status,
    assigneeIds: ["researcher"],
    childSessionIds: {},
    error: status === "failed" ? "子任务超时" : null,
    createdAt: "2026-06-26T07:30:00.000Z",
    updatedAt: "2026-06-26T08:15:00.000Z",
  };
}

describe("personal assistant aggregate service", () => {
  it("builds a human-facing Today action queue from assistant subsystems", async () => {
    const { createPersonalAssistantAggregateService } = await loadServiceModule();
    const manualRecovery = createCandidate("candidate-recovery", "恢复失败的每日自动化", JSON.stringify({
      requiresManualRecovery: true,
      sourceKind: "schedule_job",
      failureCount: 3,
      automationControlPath: "/time/jobs/job-1",
    }));
    const ordinaryCandidate = createCandidate("candidate-ordinary", "以后先讲核心判断");
    const listCandidatePage = vi.fn<[], Promise<MemoryCandidateListResponse>>()
      .mockResolvedValue({ items: [ordinaryCandidate, manualRecovery], hasMore: false, nextCursor: null });

    const service = createPersonalAssistantAggregateService({
      now: () => new Date("2026-06-26T08:30:00.000Z"),
      timeApplication: { getTodayBrief: vi.fn().mockResolvedValue(createTodayBrief()) },
      awarenessRuntime: { getSnapshot: vi.fn().mockResolvedValue(createAwarenessSnapshot()) },
      memoryVault: { listCandidatePage },
      listAgentTasks: vi.fn().mockResolvedValue([
        createAgentTask("agent-task-waiting", "waiting_user"),
        createAgentTask("agent-task-failed", "failed"),
        createAgentTask("agent-task-done", "succeeded"),
      ]),
      maxActionItems: 12,
    });

    const aggregate = await service.getTodayAggregate();

    expect(listCandidatePage).toHaveBeenCalledWith({ statuses: ["pending"], limit: 20 });
    expect(aggregate.sourceCounts).toMatchObject({
      todayBrief: 1,
      awarenessSignals: 1,
      awarenessLedger: 1,
      learningCandidates: 2,
      agentTasks: 2,
    });
    expect(aggregate.actionItems).toEqual(expect.arrayContaining([
      expect.objectContaining({
        sourceKind: "awareness_signal",
        sourceId: "signal-critical-1",
        priority: "critical",
        correlationKey: "schedule_job:job-1",
        nextAction: { kind: "open_route", route: "/time/jobs/job-1" },
        title: "每日自动化连续失败",
      }),
      expect.objectContaining({
        sourceKind: "agent_task",
        sourceId: "agent-task-waiting",
        priority: "high",
      }),
      expect.objectContaining({
        sourceKind: "awareness_ledger",
        sourceId: "ledger-delivered-1",
        title: "夜间值守",
      }),
      expect.objectContaining({
        sourceKind: "today_brief",
        sourceId: "brief-task-1",
        title: "整理个人助手优化方案",
      }),
    ]));
    expect(aggregate.actionItems.some((item) => item.sourceId === "candidate-recovery")).toBe(false);
    expect(aggregate.actionItems.findIndex((item) => item.sourceId === "signal-critical-1"))
      .toBeLessThan(aggregate.actionItems.findIndex((item) => item.sourceId === "candidate-ordinary"));
    expect(aggregate.actionItems.some((item) => item.sourceId === "agent-task-done")).toBe(false);
  });

  it("correlates the same schedule job across sources so Today shows one primary action", async () => {
    const { createPersonalAssistantAggregateService } = await loadServiceModule();
    const manualRecovery = createCandidate("candidate-recovery", "恢复失败的每日自动化", JSON.stringify({
      requiresManualRecovery: true,
      sourceKind: "schedule_job",
      sourceId: "job-1",
      recoveryTargetKind: "schedule_job",
      automationControlPath: "/time/jobs/job-1",
    }));
    const listCandidatePage = vi.fn<[], Promise<MemoryCandidateListResponse>>()
      .mockResolvedValue({ items: [manualRecovery], hasMore: false, nextCursor: null });

    const service = createPersonalAssistantAggregateService({
      now: () => new Date("2026-06-26T08:30:00.000Z"),
      timeApplication: {
        getTodayBrief: vi.fn().mockResolvedValue({
          ...createTodayBrief(),
          items: [{
            id: "job-1",
            kind: "schedule_job",
            title: "每日自动化计划",
            summary: "这条计划任务今天需要处理。",
            startsAt: "2026-06-26T08:00:00.000Z",
          }],
        }),
      },
      awarenessRuntime: {
        getSnapshot: vi.fn().mockResolvedValue({
          ...createAwarenessSnapshot(),
          recentLedgerEntries: createAwarenessSnapshot().recentLedgerEntries.map((record) => ({
            ...record,
            id: "ledger-1",
          })),
        }),
      },
      memoryVault: { listCandidatePage },
      listAgentTasks: vi.fn().mockResolvedValue([]),
      maxActionItems: 12,
    });

    const aggregate = await service.getTodayAggregate();
    const scheduleJobItems = aggregate.actionItems.filter((item) => item.correlationKey === "schedule_job:job-1");

    expect(aggregate.sourceCounts).toMatchObject({
      todayBrief: 1,
      awarenessSignals: 1,
      awarenessLedger: 1,
      learningCandidates: 1,
    });
    expect(scheduleJobItems).toHaveLength(1);
    expect(scheduleJobItems[0]).toMatchObject({
      sourceKind: "awareness_signal",
      sourceId: "signal-critical-1",
      priority: "critical",
      correlationKey: "schedule_job:job-1",
      nextAction: { kind: "open_route", route: "/time/jobs/job-1" },
    });
    expect(aggregate.actionItems.some((item) => item.sourceId === "candidate-recovery")).toBe(false);
    expect(aggregate.actionItems.some((item) => item.sourceId === "ledger-delivered-1")).toBe(false);
  });

  it("correlates schedule brief and manual recovery candidates when no awareness signal is active", async () => {
    const { createPersonalAssistantAggregateService } = await loadServiceModule();
    const manualRecovery = createCandidate("candidate-recovery", "恢复失败的每日自动化", JSON.stringify({
      requiresManualRecovery: true,
      sourceKind: "schedule_job",
      recoveryTargetKind: "schedule_job",
      automationControlPath: "/time/jobs/job-1",
    }));
    const listCandidatePage = vi.fn()
      .mockResolvedValue({ items: [manualRecovery], hasMore: false, nextCursor: null });

    const service = createPersonalAssistantAggregateService({
      now: () => new Date("2026-06-26T08:30:00.000Z"),
      timeApplication: {
        getTodayBrief: vi.fn().mockResolvedValue({
          ...createTodayBrief(),
          items: [{
            id: "job-1",
            kind: "schedule_job",
            title: "每日自动化检查",
            summary: "今天的自动化检查仍需要处理。",
            startsAt: "2026-06-26T09:00:00.000Z",
          }],
        }),
      },
      memoryVault: { listCandidatePage },
      listAgentTasks: vi.fn().mockResolvedValue([]),
      maxActionItems: 12,
    });

    const aggregate = await service.getTodayAggregate();

    expect(aggregate.sourceCounts).toMatchObject({
      todayBrief: 1,
      learningCandidates: 1,
    });
    expect(aggregate.actionItems).toHaveLength(1);
    expect(aggregate.actionItems[0]).toMatchObject({
      id: "learning-candidate:candidate-recovery",
      correlationKey: "schedule_job:job-1",
      nextAction: { kind: "open_route", route: "/time/jobs/job-1" },
    });
  });

  it("correlates delivered schedule job ledger records with manual recovery after the active signal is gone", async () => {
    const { createPersonalAssistantAggregateService } = await loadServiceModule();
    const manualRecovery = createCandidate("candidate-recovery", "恢复失败的每日自动化", JSON.stringify({
      requiresManualRecovery: true,
      sourceKind: "schedule_job",
      recoveryTargetKind: "schedule_job",
      automationControlPath: "/time/jobs/job-1",
    }));
    const listCandidatePage = vi.fn()
      .mockResolvedValue({ items: [manualRecovery], hasMore: false, nextCursor: null });

    const service = createPersonalAssistantAggregateService({
      now: () => new Date("2026-06-26T08:30:00.000Z"),
      timeApplication: { getTodayBrief: vi.fn().mockResolvedValue({ ...createTodayBrief(), items: [] }) },
      awarenessRuntime: {
        getSnapshot: vi.fn().mockResolvedValue({
          ...createAwarenessSnapshot(),
          activeSignals: [],
          recentLedgerEntries: [{
            id: "ledger-job-1",
            kind: "schedule_job",
            sourceId: "job-1",
            sourceTitle: "每日自动化检查",
            scope: { kind: "personal" },
            status: "failed",
            startedAt: "2026-06-26T07:00:00.000Z",
            finishedAt: "2026-06-26T07:01:00.000Z",
            error: "任务连续失败",
            deliveryTarget: "today_catchup",
            deliveryStatus: "delivered",
            createdAt: "2026-06-26T07:00:00.000Z",
            updatedAt: "2026-06-26T07:01:00.000Z",
          }],
        }),
      },
      memoryVault: { listCandidatePage },
      listAgentTasks: vi.fn().mockResolvedValue([]),
      maxActionItems: 12,
    });

    const aggregate = await service.getTodayAggregate();
    const scheduleJobItems = aggregate.actionItems.filter((item) => item.correlationKey === "schedule_job:job-1");

    expect(aggregate.sourceCounts).toMatchObject({
      awarenessLedger: 1,
      learningCandidates: 1,
    });
    expect(scheduleJobItems).toHaveLength(1);
    expect(scheduleJobItems[0]).toMatchObject({
      id: "learning-candidate:candidate-recovery",
      correlationKey: "schedule_job:job-1",
      nextAction: { kind: "open_route", route: "/time/jobs/job-1" },
    });
    expect(aggregate.actionItems.some((item) => item.id === "awareness-ledger:ledger-job-1")).toBe(false);
  });

  it("keeps learning scans and action output bounded so self-learning cannot flood Today", async () => {
    const { createPersonalAssistantAggregateService } = await loadServiceModule();
    const pageOne = Array.from({ length: 3 }, (_, index) => createCandidate(`candidate-page-1-${index}`, `候选 ${index}`));
    const pageTwo = Array.from({ length: 3 }, (_, index) => createCandidate(`candidate-page-2-${index}`, `跨页候选 ${index}`));
    const listCandidatePage = vi.fn()
      .mockResolvedValueOnce({ items: pageOne, hasMore: true, nextCursor: "page-2" })
      .mockResolvedValueOnce({ items: pageTwo, hasMore: true, nextCursor: "page-3" });

    const service = createPersonalAssistantAggregateService({
      now: () => new Date("2026-06-26T08:30:00.000Z"),
      timeApplication: { getTodayBrief: vi.fn().mockResolvedValue({ ...createTodayBrief(), items: [] }) },
      memoryVault: { listCandidatePage },
      maxLearningCandidateScan: 5,
      learningCandidatePageLimit: 3,
      maxActionItems: 4,
    });

    const aggregate = await service.getTodayAggregate();

    expect(listCandidatePage).toHaveBeenNthCalledWith(1, { statuses: ["pending"], limit: 3 });
    expect(listCandidatePage).toHaveBeenNthCalledWith(2, { statuses: ["pending"], limit: 3, cursor: "page-2" });
    expect(aggregate.actionItems).toHaveLength(4);
    expect(aggregate.diagnostics).toMatchObject({
      truncated: true,
      learningCandidatesScanned: 5,
      learningCandidateHasMore: true,
    });
  });

  it("hides dismissed or actively snoozed action items without changing source counts", async () => {
    const { createPersonalAssistantAggregateService } = await loadServiceModule();
    const ordinaryCandidate = createCandidate("candidate-ordinary", "以后先讲核心判断");
    const listCandidatePage = vi.fn()
      .mockResolvedValue({ items: [ordinaryCandidate], hasMore: false, nextCursor: null });

    const service = createPersonalAssistantAggregateService({
      now: () => new Date("2026-06-26T08:30:00.000Z"),
      timeApplication: { getTodayBrief: vi.fn().mockResolvedValue(createTodayBrief()) },
      awarenessRuntime: { getSnapshot: vi.fn().mockResolvedValue(createAwarenessSnapshot()) },
      memoryVault: { listCandidatePage },
      listAgentTasks: vi.fn().mockResolvedValue([
        createAgentTask("agent-task-waiting", "waiting_user"),
      ]),
      actionStateStore: {
        listActionStates: vi.fn().mockResolvedValue([
          {
            actionItemId: "learning-candidate:candidate-ordinary",
            status: "dismissed",
            updatedAt: "2026-06-26T08:20:00.000Z",
          },
          {
            actionItemId: "agent-task:agent-task-waiting",
            status: "snoozed",
            snoozedUntil: "2026-06-26T09:00:00.000Z",
            updatedAt: "2026-06-26T08:21:00.000Z",
          },
        ]),
      },
      maxActionItems: 12,
    });

    const aggregate = await service.getTodayAggregate();

    expect(aggregate.sourceCounts).toMatchObject({
      learningCandidates: 1,
      agentTasks: 1,
    });
    expect(aggregate.actionItems.some((item) => item.id === "learning-candidate:candidate-ordinary")).toBe(false);
    expect(aggregate.actionItems.some((item) => item.id === "agent-task:agent-task-waiting")).toBe(false);
    expect(aggregate.diagnostics).toMatchObject({
      hiddenActionItems: 2,
    });
  });

  it("hides later source projections when the user already handled the same correlated issue", async () => {
    const { createPersonalAssistantAggregateService } = await loadServiceModule();
    const manualRecovery = createCandidate("candidate-recovery", "恢复失败的每日自动化", JSON.stringify({
      requiresManualRecovery: true,
      sourceKind: "schedule_job",
      sourceId: "job-1",
      recoveryTargetKind: "schedule_job",
      automationControlPath: "/time/jobs/job-1",
    }));
    const listCandidatePage = vi.fn()
      .mockResolvedValue({ items: [manualRecovery], hasMore: false, nextCursor: null });

    const service = createPersonalAssistantAggregateService({
      now: () => new Date("2026-06-26T08:30:00.000Z"),
      timeApplication: { getTodayBrief: vi.fn().mockResolvedValue({ ...createTodayBrief(), items: [] }) },
      memoryVault: { listCandidatePage },
      actionStateStore: {
        listActionStates: vi.fn().mockResolvedValue([
          {
            actionItemId: "awareness-signal:signal-critical-1",
            correlationKey: "schedule_job:job-1",
            sourceKind: "awareness_signal",
            sourceId: "signal-critical-1",
            status: "dismissed",
            createdAt: "2026-06-26T08:05:00.000Z",
            updatedAt: "2026-06-26T08:05:00.000Z",
          },
        ]),
      },
      maxActionItems: 12,
    });

    const aggregate = await service.getTodayAggregate();

    expect(aggregate.sourceCounts).toMatchObject({
      learningCandidates: 1,
    });
    expect(aggregate.actionItems).toEqual([]);
    expect(aggregate.diagnostics).toMatchObject({
      hiddenActionItems: 1,
    });
  });

  it("keeps a future recurring Today item visible when only a past occurrence was dismissed", async () => {
    const { createPersonalAssistantAggregateService } = await loadServiceModule();
    const service = createPersonalAssistantAggregateService({
      now: () => new Date("2026-06-26T08:30:00.000Z"),
      timeApplication: {
        getTodayBrief: vi.fn().mockResolvedValue({
          ...createTodayBrief(),
          items: [{
            id: "brief-recurring-job",
            kind: "schedule_job",
            title: "每日检查个人助手状态",
            summary: "周期巡检今天仍需要展示。",
            startsAt: "2026-06-26T09:00:00.000Z",
          }],
        }),
      },
      actionStateStore: {
        listActionStates: vi.fn().mockResolvedValue([
          {
            actionItemId: "today:brief-recurring-job",
            sourceKind: "today_brief",
            sourceId: "brief-recurring-job",
            correlationKey: "schedule_job:brief-recurring-job",
            occurrenceKey: "2026-06-25",
            status: "dismissed",
            createdAt: "2026-06-25T09:30:00.000Z",
            updatedAt: "2026-06-25T09:30:00.000Z",
          },
        ]),
      },
      maxActionItems: 12,
    });

    const aggregate = await service.getTodayAggregate();

    expect(aggregate.actionItems).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "today:brief-recurring-job",
        occurrenceKey: "2026-06-26",
      }),
    ]));
    expect(aggregate.diagnostics).toMatchObject({
      hiddenActionItems: 0,
    });
  });

  it("uses the Today timezone when deriving schedule occurrence keys", async () => {
    const { createPersonalAssistantAggregateService } = await loadServiceModule();
    const service = createPersonalAssistantAggregateService({
      now: () => new Date("2026-06-26T00:30:00.000Z"),
      timeApplication: {
        getTodayBrief: vi.fn().mockResolvedValue({
          generatedAt: "2026-06-26T00:30:00.000Z",
          timezone: "Asia/Shanghai",
          items: [{
            id: "brief-recurring-job",
            kind: "schedule_job",
            title: "每日检查个人助手状态",
            summary: "本地时间已经是 6 月 26 日。",
            startsAt: "2026-06-25T16:30:00.000Z",
          }],
        }),
      },
      maxActionItems: 12,
    });

    const aggregate = await service.getTodayAggregate();

    expect(aggregate.actionItems).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "today:brief-recurring-job",
        occurrenceKey: "2026-06-26",
      }),
    ]));
  });

  it("keeps non-occurrence recovery visible when only one recurring occurrence was dismissed", async () => {
    const { createPersonalAssistantAggregateService } = await loadServiceModule();
    const manualRecovery = createCandidate("candidate-recovery", "恢复失败的每日自动化", JSON.stringify({
      requiresManualRecovery: true,
      sourceKind: "schedule_job",
      recoveryTargetKind: "schedule_job",
      automationControlPath: "/time/jobs/job-1",
    }));
    const listCandidatePage = vi.fn()
      .mockResolvedValue({ items: [manualRecovery], hasMore: false, nextCursor: null });

    const service = createPersonalAssistantAggregateService({
      now: () => new Date("2026-06-26T08:30:00.000Z"),
      timeApplication: { getTodayBrief: vi.fn().mockResolvedValue({ ...createTodayBrief(), items: [] }) },
      memoryVault: { listCandidatePage },
      actionStateStore: {
        listActionStates: vi.fn().mockResolvedValue([
          {
            actionItemId: "today:job-1",
            sourceKind: "today_brief",
            sourceId: "job-1",
            correlationKey: "schedule_job:job-1",
            occurrenceKey: "2026-06-25",
            status: "dismissed",
            createdAt: "2026-06-25T09:30:00.000Z",
            updatedAt: "2026-06-25T09:30:00.000Z",
          },
        ]),
      },
      maxActionItems: 12,
    });

    const aggregate = await service.getTodayAggregate();

    expect(aggregate.actionItems).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "learning-candidate:candidate-recovery",
        correlationKey: "schedule_job:job-1",
      }),
    ]));
    expect(aggregate.diagnostics).toMatchObject({
      hiddenActionItems: 0,
    });
  });
});
