/** @vitest-environment jsdom */

import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const navigateMock = vi.fn();
  const workspace = {
    time: {
      todayBrief: {
        generatedAt: "2026-06-25T08:00:00.000Z",
        timezone: "Asia/Shanghai",
        items: [{
          id: "brief-task-1",
          kind: "task_commitment",
          title: "整理个人助手学习计划",
          summary: "今天需要完成 Phase 8 Review 入口。",
          startsAt: "2026-06-25T10:00:00.000Z",
        }],
      },
      reminders: [{
        id: "reminder-1",
        kind: "reminder",
        title: "复盘学习候选",
        body: "检查本轮候选是否需要审批。",
        triggerAt: "2026-06-25T11:00:00.000Z",
        timezone: "Asia/Shanghai",
        ownerScope: "personal",
        status: "scheduled",
        source: "agent",
        createdAt: "2026-06-25T08:00:00.000Z",
        updatedAt: "2026-06-25T08:00:00.000Z",
      }],
      scheduleJobs: [{
        id: "job-1",
        kind: "schedule_job",
        title: "每日检查自动化",
        scheduleKind: "interval",
        timezone: "Asia/Shanghai",
        ownerScope: "personal",
        status: "scheduled",
        source: "manual",
        intervalMinutes: 1440,
        executor: "prompt",
        createdAt: "2026-06-24T08:00:00.000Z",
        updatedAt: "2026-06-25T08:00:00.000Z",
      }],
      executionRuns: [{
        id: "run-1",
        jobId: "job-1",
        status: "failed",
        startedAt: "2026-06-25T08:00:00.000Z",
        finishedAt: "2026-06-25T08:01:00.000Z",
        errorMessage: "模型调用失败",
      }],
      taskCommitments: [],
      calendarEvents: [],
      availabilityPolicy: { timezone: "Asia/Shanghai", workingHours: [], quietHours: { enabled: false, start: "22:00", end: "08:00" }, notificationWindows: [], focusBlocks: [] },
      personalAssistantTodayAggregate: null,
      awarenessSnapshot: null,
      awarenessDeliveries: [],
    },
    siliconPersons: [],
    agentTasks: [{
      id: "agent-task-1",
      sourceSessionId: "session-1",
      title: "汇总竞品调研",
      instruction: "补齐个人助手竞品调研。",
      mode: "delegate",
      status: "failed",
      assigneeIds: ["researcher"],
      childSessionIds: {},
      error: "子任务超时",
      createdAt: "2026-06-25T07:00:00.000Z",
      updatedAt: "2026-06-25T07:30:00.000Z",
    }],
    refreshTodayBrief: vi.fn().mockResolvedValue(undefined),
    refreshPersonalAssistantTodayAggregate: vi.fn().mockResolvedValue(null),
    updatePersonalAssistantActionState: vi.fn().mockResolvedValue(null),
    clearPersonalAssistantActionState: vi.fn().mockResolvedValue(null),
    loadAwarenessSnapshot: vi.fn().mockResolvedValue(undefined),
  };
  const useWorkspaceStoreMock = Object.assign(
    (selector?: unknown) => (typeof selector === "function" ? selector(workspace) : workspace),
    { getState: () => workspace },
  );
  return { navigateMock, workspace, useWorkspaceStoreMock };
});

vi.mock("react-router-dom", () => ({
  useNavigate: () => mocks.navigateMock,
}));

vi.mock("../src/renderer/stores/workspace", () => ({
  useWorkspaceStore: mocks.useWorkspaceStoreMock,
}));

describe("Today learning review", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    mocks.navigateMock.mockReset();
    mocks.workspace.refreshTodayBrief.mockClear();
    mocks.workspace.refreshPersonalAssistantTodayAggregate.mockClear();
    mocks.workspace.updatePersonalAssistantActionState.mockClear();
    mocks.workspace.clearPersonalAssistantActionState.mockClear();
    mocks.workspace.loadAwarenessSnapshot.mockClear();
    delete (window as Window & { myClawAPI?: unknown }).myClawAPI;
  });

  it("summarizes today's work, pending learning candidates and blocked background work", async () => {
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: {
        memory: {
          listCandidatePage: vi.fn().mockResolvedValue({
            items: [{
              id: "candidate-1",
              type: "AssistantSelfMemoryCandidate",
              status: "pending",
              title: "以后解释计划先讲核心判断",
              body: "用户要求先把第一部分讲明白。",
              confidence: 0.86,
              evidenceIds: ["message-1"],
              domain: "assistant_self",
              scope: { kind: "silicon_person", id: "person-1" },
              candidateKind: "remember",
              trustLevel: "medium",
              riskLevel: "low",
              createdAt: "2026-06-25T08:30:00.000Z",
              updatedAt: "2026-06-25T08:30:00.000Z",
            }],
          }),
        },
      },
    });

    const { default: TodayPage } = await import("../src/renderer/pages/TodayPage");
    render(<TodayPage />);

    expect(await screen.findByTestId("today-review-page")).toBeTruthy();
    expect(mocks.workspace.refreshTodayBrief).toHaveBeenCalledTimes(1);
    expect(mocks.workspace.refreshPersonalAssistantTodayAggregate).toHaveBeenCalledTimes(1);
    expect(mocks.workspace.loadAwarenessSnapshot).toHaveBeenCalledTimes(1);
    expect(screen.getByText("整理个人助手学习计划")).toBeTruthy();
    expect(await screen.findByText("以后解释计划先讲核心判断")).toBeTruthy();
    expect(screen.getByText("每日检查自动化")).toBeTruthy();
    expect(screen.getByText(/模型调用失败/)).toBeTruthy();
    expect(screen.getByText("汇总竞品调研")).toBeTruthy();

    fireEvent.click(screen.getByTestId("today-learning-inbox-link"));
    expect(mocks.navigateMock).toHaveBeenCalledWith("/learning-inbox");
  });

  it("does not duplicate agent tasks that are already surfaced by long-run controls", async () => {
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: {
        memory: {
          listCandidatePage: vi.fn().mockResolvedValue({ items: [] }),
        },
        longRun: {
          list: vi.fn().mockResolvedValue({
            items: [{
              id: "ledger-agent-task-1",
              kind: "agent_task",
              sourceId: "agent-task-1",
              sourceTitle: "汇总竞品调研",
              scope: { kind: "personal" },
              status: "failed",
              startedAt: "2026-06-25T07:00:00.000Z",
              error: "子任务超时",
              deliveryTarget: "today_catchup",
              deliveryStatus: "pending",
              createdAt: "2026-06-25T07:00:00.000Z",
              updatedAt: "2026-06-25T07:30:00.000Z",
            }],
          }),
          cancel: vi.fn().mockResolvedValue({ ok: true }),
          retry: vi.fn().mockResolvedValue({ ok: true }),
        },
      },
    });

    const { default: TodayPage } = await import("../src/renderer/pages/TodayPage");
    render(<TodayPage />);

    expect(await screen.findByText("Agent Task")).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText("汇总竞品调研")).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText("执行失败")).toBeNull());
  });

  it("surfaces persisted awareness catch-up on Today even after delivery events are gone", async () => {
    const originalTime = mocks.workspace.time;
    mocks.workspace.time = {
      ...originalTime,
      awarenessDeliveries: [],
      awarenessSnapshot: {
        routines: [],
        activeSignals: [{
          id: "signal-awareness-1",
          fingerprint: "schedule:failed:job-1",
          sourceKind: "schedule_job",
          sourceId: "job-1",
          scope: { kind: "personal" },
          severity: "warning",
          summary: "定时任务失败，需要你回看",
          status: "active",
          createdAt: "2026-06-25T08:45:00.000Z",
          updatedAt: "2026-06-25T08:45:00.000Z",
        }],
        standingOrders: [],
        recentLedgerEntries: [{
          id: "ledger-awareness-1",
          kind: "awareness_routine",
          sourceId: "routine-1",
          sourceTitle: "夜间值守",
          scope: { kind: "personal" },
          status: "succeeded",
          startedAt: "2026-06-25T08:40:00.000Z",
          finishedAt: "2026-06-25T08:41:00.000Z",
          resultSummary: "发现失败任务，已通知用户。",
          deliveryTarget: "today_catchup",
          deliveryStatus: "delivered",
          createdAt: "2026-06-25T08:40:00.000Z",
          updatedAt: "2026-06-25T08:41:00.000Z",
        }],
        pendingApprovals: 0,
        failedRoutineCount: 0,
      },
    };
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: { memory: { listCandidatePage: vi.fn().mockResolvedValue({ items: [] }) } },
    });

    try {
      const { default: TodayPage } = await import("../src/renderer/pages/TodayPage");
      render(<TodayPage />);

      expect(await screen.findByText("值守补看")).toBeTruthy();
      expect(screen.getByText("定时任务失败，需要你回看")).toBeTruthy();
      expect(screen.getByText("夜间值守")).toBeTruthy();
      expect(screen.getByText("发现失败任务，已通知用户。")).toBeTruthy();
    } finally {
      mocks.workspace.time = originalTime;
    }
  });

  it("renders personal assistant aggregate action items even when legacy Today sources are empty", async () => {
    const originalTime = mocks.workspace.time;
    const originalTasks = mocks.workspace.agentTasks;
    mocks.workspace.time = {
      ...originalTime,
      todayBrief: { generatedAt: "2026-06-25T08:00:00.000Z", timezone: "Asia/Shanghai", items: [] },
      reminders: [{
        id: "rem-delivered",
        kind: "reminder",
        title: "已经提醒过的事项",
        body: "这条提醒已经送达，不应继续撑起 Today 待办。",
        triggerAt: "2026-06-25T08:30:00.000Z",
        timezone: "Asia/Shanghai",
        ownerScope: "personal",
        status: "delivered",
        source: "manual",
        createdAt: "2026-06-25T08:00:00.000Z",
        updatedAt: "2026-06-25T08:35:00.000Z",
      }],
      scheduleJobs: [],
      executionRuns: [],
      awarenessDeliveries: [],
      awarenessSnapshot: null,
      personalAssistantTodayAggregate: {
        generatedAt: "2026-06-25T08:30:00.000Z",
        timezone: "Asia/Shanghai",
        actionItems: [{
          id: "learning-candidate:candidate-aggregate",
          sourceKind: "learning_candidate",
          sourceId: "candidate-aggregate",
          priority: "critical",
          title: "聚合层发现自动化恢复候选",
          summary: "主进程聚合层已经把跨页学习候选收束成一个行动项。",
          nextAction: { kind: "open_route", route: "/time/jobs/job-aggregate" },
          evidenceIds: ["ledger-aggregate"],
          createdAt: "2026-06-25T08:20:00.000Z",
        }],
        sourceCounts: {
          todayBrief: 0,
          awarenessSignals: 0,
          awarenessLedger: 0,
          learningCandidates: 1,
          agentTasks: 0,
        },
        limits: {
          maxActionItems: 12,
          learningCandidatePageLimit: 20,
          maxLearningCandidateScan: 100,
        },
        diagnostics: {
          truncated: false,
          learningCandidatesScanned: 1,
          learningCandidateHasMore: false,
        },
      },
    };
    mocks.workspace.agentTasks = [];
    const listCandidatePage = vi.fn().mockResolvedValue({ items: [] });
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: { memory: { listCandidatePage } },
    });

    try {
      const { default: TodayPage } = await import("../src/renderer/pages/TodayPage");
      render(<TodayPage />);

      expect(await screen.findByText("个人助手行动队列")).toBeTruthy();
      expect(screen.getByText("聚合层发现自动化恢复候选")).toBeTruthy();
      expect(screen.getByText("主进程聚合层已经把跨页学习候选收束成一个行动项。")).toBeTruthy();
      expect(screen.queryByText("今天没有待处理事项")).toBeNull();
      expect(screen.queryByRole("heading", { name: "待审批学习" })).toBeNull();
      expect(screen.queryByText("暂无待审批学习候选。")).toBeNull();

      fireEvent.click(screen.getByTestId("today-aggregate-action-learning-candidate:candidate-aggregate"));
      expect(mocks.navigateMock).toHaveBeenCalledWith("/time/jobs/job-aggregate");
      expect(listCandidatePage).not.toHaveBeenCalled();
    } finally {
      mocks.workspace.time = originalTime;
      mocks.workspace.agentTasks = originalTasks;
    }
  });

  it("does not repeat schedule jobs in the raw Today brief when the aggregate queue already promotes them", async () => {
    const originalTime = mocks.workspace.time;
    const originalTasks = mocks.workspace.agentTasks;
    mocks.workspace.time = {
      ...originalTime,
      todayBrief: {
        generatedAt: "2026-06-25T08:00:00.000Z",
        timezone: "Asia/Shanghai",
        items: [{
          id: "brief-recurring-job",
          kind: "schedule_job",
          title: "每日检查个人助手状态",
          summary: "周期巡检今天仍需要展示。",
          startsAt: "2026-06-25T08:20:00.000Z",
        }],
      },
      reminders: [],
      scheduleJobs: [],
      executionRuns: [],
      awarenessDeliveries: [],
      awarenessSnapshot: null,
      personalAssistantTodayAggregate: {
        generatedAt: "2026-06-25T08:30:00.000Z",
        timezone: "Asia/Shanghai",
        actionItems: [{
          id: "awareness-signal:signal-job-1",
          sourceKind: "awareness_signal",
          sourceId: "signal-job-1",
          correlationKey: "schedule_job:brief-recurring-job",
          priority: "critical",
          title: "定时任务需要人工恢复",
          summary: "每日检查个人助手状态连续失败。",
          nextAction: { kind: "open_route", route: "/time/jobs/brief-recurring-job" },
          evidenceIds: ["fingerprint-job-1"],
          createdAt: "2026-06-25T08:20:00.000Z",
        }],
        sourceCounts: {
          todayBrief: 1,
          awarenessSignals: 1,
          awarenessLedger: 0,
          learningCandidates: 0,
          agentTasks: 0,
        },
        limits: {
          maxActionItems: 12,
          learningCandidatePageLimit: 20,
          maxLearningCandidateScan: 100,
        },
        diagnostics: {
          truncated: false,
          learningCandidatesScanned: 0,
          learningCandidateHasMore: false,
        },
      },
    };
    mocks.workspace.agentTasks = [];
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: { memory: { listCandidatePage: vi.fn().mockResolvedValue({ items: [] }) } },
    });

    try {
      const { default: TodayPage } = await import("../src/renderer/pages/TodayPage");
      render(<TodayPage />);

      expect(await screen.findByText("定时任务需要人工恢复")).toBeTruthy();
      expect(screen.queryByText("每日检查个人助手状态")).toBeNull();
      expect(screen.getByText("今天还没有进入时间摘要的事项。")).toBeTruthy();
    } finally {
      mocks.workspace.time = originalTime;
      mocks.workspace.agentTasks = originalTasks;
    }
  });

  it("does not repeat promoted schedule job awareness signals in the catch-up panel", async () => {
    const originalTime = mocks.workspace.time;
    const originalTasks = mocks.workspace.agentTasks;
    mocks.workspace.time = {
      ...originalTime,
      todayBrief: { generatedAt: "2026-06-25T08:00:00.000Z", timezone: "Asia/Shanghai", items: [] },
      reminders: [],
      scheduleJobs: [],
      executionRuns: [],
      awarenessDeliveries: [],
      awarenessSnapshot: {
        routines: [],
        activeSignals: [{
          id: "signal-job-1",
          fingerprint: "schedule:failed:job-1",
          sourceKind: "schedule_job",
          sourceId: "job-1",
          scope: { kind: "personal" },
          severity: "critical",
          title: "每日自动化连续失败",
          summary: "raw active signal duplicate",
          recommendedAction: "打开定时任务详情处理恢复。",
          status: "active",
          createdAt: "2026-06-25T08:05:00.000Z",
          updatedAt: "2026-06-25T08:05:00.000Z",
        }],
        standingOrders: [],
        recentLedgerEntries: [],
        pendingApprovals: 0,
        failedRoutineCount: 0,
      },
      personalAssistantTodayAggregate: {
        generatedAt: "2026-06-25T08:30:00.000Z",
        timezone: "Asia/Shanghai",
        actionItems: [{
          id: "awareness-signal:signal-job-1",
          sourceKind: "awareness_signal",
          sourceId: "signal-job-1",
          correlationKey: "schedule_job:job-1",
          priority: "critical",
          title: "定时任务需要人工恢复",
          summary: "同一问题已经进入个人助手行动队列。",
          nextAction: { kind: "open_route", route: "/time/jobs/job-1" },
          evidenceIds: ["fingerprint-job-1"],
          createdAt: "2026-06-25T08:20:00.000Z",
        }],
        sourceCounts: {
          todayBrief: 0,
          awarenessSignals: 1,
          awarenessLedger: 0,
          learningCandidates: 0,
          agentTasks: 0,
        },
        limits: {
          maxActionItems: 12,
          learningCandidatePageLimit: 20,
          maxLearningCandidateScan: 100,
        },
        diagnostics: {
          truncated: false,
          learningCandidatesScanned: 0,
          learningCandidateHasMore: false,
        },
      },
    };
    mocks.workspace.agentTasks = [];
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: { memory: { listCandidatePage: vi.fn().mockResolvedValue({ items: [] }) } },
    });

    try {
      const { default: TodayPage } = await import("../src/renderer/pages/TodayPage");
      render(<TodayPage />);

      expect(await screen.findByText("定时任务需要人工恢复")).toBeTruthy();
      expect(screen.queryByText("raw active signal duplicate")).toBeNull();
      expect(screen.queryByText("值守补看")).toBeNull();
    } finally {
      mocks.workspace.time = originalTime;
      mocks.workspace.agentTasks = originalTasks;
    }
  });

  it("keeps delivered schedule job ledger entries visible when no aggregate snapshot exists", async () => {
    const originalTime = mocks.workspace.time;
    const originalTasks = mocks.workspace.agentTasks;
    mocks.workspace.time = {
      ...originalTime,
      todayBrief: { generatedAt: "2026-06-25T08:00:00.000Z", timezone: "Asia/Shanghai", items: [] },
      reminders: [],
      scheduleJobs: [],
      executionRuns: [],
      awarenessDeliveries: [],
      awarenessSnapshot: {
        routines: [],
        activeSignals: [],
        standingOrders: [],
        recentLedgerEntries: [{
          id: "ledger-job-1",
          kind: "schedule_job",
          sourceId: "job-1",
          sourceTitle: "每日自动化检查",
          scope: { kind: "personal" },
          status: "failed",
          startedAt: "2026-06-25T08:00:00.000Z",
          finishedAt: "2026-06-25T08:01:00.000Z",
          error: "任务连续失败",
          deliveryTarget: "today_catchup",
          deliveryStatus: "delivered",
          createdAt: "2026-06-25T08:00:00.000Z",
          updatedAt: "2026-06-25T08:01:00.000Z",
        }],
        pendingApprovals: 0,
        failedRoutineCount: 0,
      },
      personalAssistantTodayAggregate: null,
    };
    mocks.workspace.agentTasks = [];
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: { memory: { listCandidatePage: vi.fn().mockResolvedValue({ items: [] }) } },
    });

    try {
      const { default: TodayPage } = await import("../src/renderer/pages/TodayPage");
      render(<TodayPage />);

      expect(await screen.findByText("值守补看")).toBeTruthy();
      expect(screen.getByText("每日自动化检查")).toBeTruthy();
      expect(screen.getByText("任务连续失败")).toBeTruthy();
      expect(screen.queryByText("今天没有待处理事项")).toBeNull();
    } finally {
      mocks.workspace.time = originalTime;
      mocks.workspace.agentTasks = originalTasks;
    }
  });

  it("lets users dismiss aggregate action items from Today", async () => {
    const originalTime = mocks.workspace.time;
    const originalTasks = mocks.workspace.agentTasks;
    mocks.workspace.time = {
      ...originalTime,
      todayBrief: { generatedAt: "2026-06-25T08:00:00.000Z", timezone: "Asia/Shanghai", items: [] },
      reminders: [],
      scheduleJobs: [],
      executionRuns: [],
      awarenessDeliveries: [],
      awarenessSnapshot: null,
      personalAssistantTodayAggregate: {
        generatedAt: "2026-06-25T08:30:00.000Z",
        timezone: "Asia/Shanghai",
        actionItems: [{
          id: "agent-task:agent-task-aggregate",
          sourceKind: "agent_task",
          sourceId: "agent-task-aggregate",
          priority: "high",
          title: "等待用户补充调研边界",
          summary: "子 Agent 需要用户确认下一步范围。",
          nextAction: { kind: "open_route", route: "/today" },
          evidenceIds: ["session-aggregate"],
          createdAt: "2026-06-25T08:20:00.000Z",
        }],
        sourceCounts: {
          todayBrief: 0,
          awarenessSignals: 0,
          awarenessLedger: 0,
          learningCandidates: 0,
          agentTasks: 1,
        },
        limits: {
          maxActionItems: 12,
          learningCandidatePageLimit: 20,
          maxLearningCandidateScan: 100,
        },
        diagnostics: {
          truncated: false,
          learningCandidatesScanned: 0,
          learningCandidateHasMore: false,
        },
      },
    };
    mocks.workspace.agentTasks = [];
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: { memory: { listCandidatePage: vi.fn().mockResolvedValue({ items: [] }) } },
    });

    try {
      const { default: TodayPage } = await import("../src/renderer/pages/TodayPage");
      render(<TodayPage />);

      expect(await screen.findByText("等待用户补充调研边界")).toBeTruthy();
      fireEvent.click(screen.getByTestId("today-aggregate-dismiss-agent-task:agent-task-aggregate"));

      expect(mocks.workspace.updatePersonalAssistantActionState).toHaveBeenCalledWith({
        actionItemId: "agent-task:agent-task-aggregate",
        sourceKind: "agent_task",
        sourceId: "agent-task-aggregate",
        sourceSnapshot: {
          title: "等待用户补充调研边界",
          summary: "子 Agent 需要用户确认下一步范围。",
          priority: "high",
          nextAction: { kind: "open_route", route: "/today" },
          evidenceIds: ["session-aggregate"],
          createdAt: "2026-06-25T08:20:00.000Z",
        },
        status: "dismissed",
        reason: "用户在 Today 行动队列中忽略该事项",
      });
      await waitFor(() => {
        expect(screen.getByTestId("today-aggregate-undo")).toBeTruthy();
      });
    } finally {
      mocks.workspace.time = originalTime;
      mocks.workspace.agentTasks = originalTasks;
    }
  });

  it("lets users snooze aggregate action items from Today", async () => {
    const originalTime = mocks.workspace.time;
    const originalTasks = mocks.workspace.agentTasks;
    mocks.workspace.time = {
      ...originalTime,
      todayBrief: { generatedAt: "2026-06-25T08:00:00.000Z", timezone: "Asia/Shanghai", items: [] },
      reminders: [],
      scheduleJobs: [],
      executionRuns: [],
      awarenessDeliveries: [],
      awarenessSnapshot: null,
      personalAssistantTodayAggregate: {
        generatedAt: "2026-06-25T08:30:00.000Z",
        timezone: "Asia/Shanghai",
        actionItems: [{
          id: "today:brief-recurring-job",
          sourceKind: "today_brief",
          sourceId: "brief-recurring-job",
          correlationKey: "schedule_job:brief-recurring-job",
          occurrenceKey: "2026-06-25",
          priority: "medium",
          title: "每日检查个人助手状态",
          summary: "周期巡检今天仍需要展示。",
          nextAction: { kind: "open_route", route: "/time/jobs/brief-recurring-job" },
          evidenceIds: [],
          createdAt: "2026-06-25T08:20:00.000Z",
        }],
        sourceCounts: {
          todayBrief: 1,
          awarenessSignals: 0,
          awarenessLedger: 0,
          learningCandidates: 0,
          agentTasks: 0,
        },
        limits: {
          maxActionItems: 12,
          learningCandidatePageLimit: 20,
          maxLearningCandidateScan: 100,
        },
        diagnostics: {
          truncated: false,
          learningCandidatesScanned: 0,
          learningCandidateHasMore: false,
        },
      },
    };
    mocks.workspace.agentTasks = [];
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: { memory: { listCandidatePage: vi.fn().mockResolvedValue({ items: [] }) } },
    });

    try {
      const { default: TodayPage } = await import("../src/renderer/pages/TodayPage");
      render(<TodayPage />);

      expect(await screen.findByText("每日检查个人助手状态")).toBeTruthy();
      const clickedAtMs = Date.now();
      fireEvent.click(screen.getByTestId("today-aggregate-snooze-today:brief-recurring-job"));

      expect(mocks.workspace.updatePersonalAssistantActionState).toHaveBeenCalledWith(expect.objectContaining({
        actionItemId: "today:brief-recurring-job",
        sourceKind: "today_brief",
        sourceId: "brief-recurring-job",
        correlationKey: "schedule_job:brief-recurring-job",
        occurrenceKey: "2026-06-25",
        sourceSnapshot: {
          title: "每日检查个人助手状态",
          summary: "周期巡检今天仍需要展示。",
          priority: "medium",
          nextAction: { kind: "open_route", route: "/time/jobs/brief-recurring-job" },
          evidenceIds: [],
          createdAt: "2026-06-25T08:20:00.000Z",
        },
        status: "snoozed",
        reason: "用户在 Today 行动队列中稍后处理该事项",
      }));
      const payload = mocks.workspace.updatePersonalAssistantActionState.mock.calls.at(-1)?.[0];
      expect(Date.parse(payload.snoozedUntil)).toBeGreaterThan(clickedAtMs);
      await waitFor(() => {
        expect(screen.getByTestId("today-aggregate-undo")).toBeTruthy();
      });
    } finally {
      mocks.workspace.time = originalTime;
      mocks.workspace.agentTasks = originalTasks;
    }
  });

  it("lets users undo the most recent aggregate action state update", async () => {
    const originalTime = mocks.workspace.time;
    const originalTasks = mocks.workspace.agentTasks;
    mocks.workspace.time = {
      ...originalTime,
      todayBrief: { generatedAt: "2026-06-25T08:00:00.000Z", timezone: "Asia/Shanghai", items: [] },
      reminders: [],
      scheduleJobs: [],
      executionRuns: [],
      awarenessDeliveries: [],
      awarenessSnapshot: null,
      personalAssistantTodayAggregate: {
        generatedAt: "2026-06-25T08:30:00.000Z",
        timezone: "Asia/Shanghai",
        actionItems: [{
          id: "today:brief-recurring-job",
          sourceKind: "today_brief",
          sourceId: "brief-recurring-job",
          occurrenceKey: "2026-06-25",
          priority: "medium",
          title: "每日检查个人助手状态",
          summary: "周期巡检今天仍需要展示。",
          nextAction: { kind: "open_route", route: "/time/jobs/brief-recurring-job" },
          evidenceIds: [],
          createdAt: "2026-06-25T08:20:00.000Z",
        }],
        sourceCounts: {
          todayBrief: 1,
          awarenessSignals: 0,
          awarenessLedger: 0,
          learningCandidates: 0,
          agentTasks: 0,
        },
        limits: {
          maxActionItems: 12,
          learningCandidatePageLimit: 20,
          maxLearningCandidateScan: 100,
        },
        diagnostics: {
          truncated: false,
          learningCandidatesScanned: 0,
          learningCandidateHasMore: false,
        },
      },
    };
    mocks.workspace.agentTasks = [];
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: { memory: { listCandidatePage: vi.fn().mockResolvedValue({ items: [] }) } },
    });

    try {
      const { default: TodayPage } = await import("../src/renderer/pages/TodayPage");
      render(<TodayPage />);

      expect(await screen.findByText("每日检查个人助手状态")).toBeTruthy();
      fireEvent.click(screen.getByTestId("today-aggregate-snooze-today:brief-recurring-job"));
      fireEvent.click(await screen.findByTestId("today-aggregate-undo-last-action"));

      await waitFor(() => {
        expect(mocks.workspace.clearPersonalAssistantActionState).toHaveBeenCalledWith({
          actionItemId: "today:brief-recurring-job",
          occurrenceKey: "2026-06-25",
        });
        expect(screen.queryByTestId("today-aggregate-undo-last-action")).toBeNull();
      });
    } finally {
      mocks.workspace.time = originalTime;
      mocks.workspace.agentTasks = originalTasks;
    }
  });

  it("does not show undo when aggregate action state persistence fails", async () => {
    const originalTime = mocks.workspace.time;
    const originalTasks = mocks.workspace.agentTasks;
    mocks.workspace.updatePersonalAssistantActionState.mockRejectedValueOnce(new Error("write failed"));
    mocks.workspace.time = {
      ...originalTime,
      todayBrief: { generatedAt: "2026-06-25T08:00:00.000Z", timezone: "Asia/Shanghai", items: [] },
      reminders: [],
      scheduleJobs: [],
      executionRuns: [],
      awarenessDeliveries: [],
      awarenessSnapshot: null,
      personalAssistantTodayAggregate: {
        generatedAt: "2026-06-25T08:30:00.000Z",
        timezone: "Asia/Shanghai",
        actionItems: [{
          id: "agent-task:agent-task-aggregate",
          sourceKind: "agent_task",
          sourceId: "agent-task-aggregate",
          priority: "high",
          title: "等待用户补充调研边界",
          summary: "子 Agent 需要用户确认下一步范围。",
          nextAction: { kind: "open_route", route: "/today" },
          evidenceIds: ["session-aggregate"],
          createdAt: "2026-06-25T08:20:00.000Z",
        }],
        sourceCounts: {
          todayBrief: 0,
          awarenessSignals: 0,
          awarenessLedger: 0,
          learningCandidates: 0,
          agentTasks: 1,
        },
        limits: {
          maxActionItems: 12,
          learningCandidatePageLimit: 20,
          maxLearningCandidateScan: 100,
        },
        diagnostics: {
          truncated: false,
          learningCandidatesScanned: 0,
          learningCandidateHasMore: false,
        },
      },
    };
    mocks.workspace.agentTasks = [];
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: { memory: { listCandidatePage: vi.fn().mockResolvedValue({ items: [] }) } },
    });

    try {
      const { default: TodayPage } = await import("../src/renderer/pages/TodayPage");
      render(<TodayPage />);

      expect(await screen.findByText("等待用户补充调研边界")).toBeTruthy();
      fireEvent.click(screen.getByTestId("today-aggregate-dismiss-agent-task:agent-task-aggregate"));

      await waitFor(() => {
        expect(mocks.workspace.updatePersonalAssistantActionState).toHaveBeenCalled();
      });
      expect(screen.queryByTestId("today-aggregate-undo")).toBeNull();
    } finally {
      mocks.workspace.time = originalTime;
      mocks.workspace.agentTasks = originalTasks;
    }
  });

  it("lets users mark aggregate action items as handled for Today", async () => {
    const originalTime = mocks.workspace.time;
    const originalTasks = mocks.workspace.agentTasks;
    mocks.workspace.time = {
      ...originalTime,
      todayBrief: { generatedAt: "2026-06-25T08:00:00.000Z", timezone: "Asia/Shanghai", items: [] },
      reminders: [],
      scheduleJobs: [],
      executionRuns: [],
      awarenessDeliveries: [],
      awarenessSnapshot: null,
      personalAssistantTodayAggregate: {
        generatedAt: "2026-06-25T08:30:00.000Z",
        timezone: "Asia/Shanghai",
        actionItems: [{
          id: "learning-candidate:candidate-aggregate",
          sourceKind: "learning_candidate",
          sourceId: "candidate-aggregate",
          priority: "low",
          title: "候选记忆已手动处理",
          summary: "用户已经在别处处理过这条候选。",
          nextAction: { kind: "open_route", route: "/learning-inbox" },
          evidenceIds: ["evidence-aggregate"],
          createdAt: "2026-06-25T08:20:00.000Z",
        }],
        sourceCounts: {
          todayBrief: 0,
          awarenessSignals: 0,
          awarenessLedger: 0,
          learningCandidates: 1,
          agentTasks: 0,
        },
        limits: {
          maxActionItems: 12,
          learningCandidatePageLimit: 20,
          maxLearningCandidateScan: 100,
        },
        diagnostics: {
          truncated: false,
          learningCandidatesScanned: 1,
          learningCandidateHasMore: false,
        },
      },
    };
    mocks.workspace.agentTasks = [];
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: { memory: { listCandidatePage: vi.fn().mockResolvedValue({ items: [] }) } },
    });

    try {
      const { default: TodayPage } = await import("../src/renderer/pages/TodayPage");
      render(<TodayPage />);

      expect(await screen.findByText("候选记忆已手动处理")).toBeTruthy();
      fireEvent.click(screen.getByTestId("today-aggregate-resolve-learning-candidate:candidate-aggregate"));

      expect(mocks.workspace.updatePersonalAssistantActionState).toHaveBeenCalledWith({
        actionItemId: "learning-candidate:candidate-aggregate",
        sourceKind: "learning_candidate",
        sourceId: "candidate-aggregate",
        sourceSnapshot: {
          title: "候选记忆已手动处理",
          summary: "用户已经在别处处理过这条候选。",
          priority: "low",
          nextAction: { kind: "open_route", route: "/learning-inbox" },
          evidenceIds: ["evidence-aggregate"],
          createdAt: "2026-06-25T08:20:00.000Z",
        },
        status: "resolved",
        reason: "用户在 Today 行动队列中标记今日已处理",
      });
      await waitFor(() => {
        expect(screen.getByTestId("today-aggregate-undo")).toBeTruthy();
      });
    } finally {
      mocks.workspace.time = originalTime;
      mocks.workspace.agentTasks = originalTasks;
    }
  });

  it("does not show the empty state when awareness catch-up is the only review item", async () => {
    const originalTime = mocks.workspace.time;
    const originalTasks = mocks.workspace.agentTasks;
    mocks.workspace.time = {
      ...originalTime,
      todayBrief: { generatedAt: "2026-06-25T08:00:00.000Z", timezone: "Asia/Shanghai", items: [] },
      reminders: [],
      scheduleJobs: [],
      executionRuns: [],
      awarenessDeliveries: [],
      awarenessSnapshot: {
        routines: [],
        activeSignals: [],
        standingOrders: [],
        recentLedgerEntries: [{
          id: "ledger-awareness-only",
          kind: "awareness_routine",
          sourceId: "routine-1",
          sourceTitle: "晨间值守",
          scope: { kind: "personal" },
          status: "succeeded",
          startedAt: "2026-06-25T07:40:00.000Z",
          finishedAt: "2026-06-25T07:41:00.000Z",
          resultSummary: "值守发现异常并完成通知。",
          deliveryTarget: "today_catchup",
          deliveryStatus: "delivered",
          createdAt: "2026-06-25T07:40:00.000Z",
          updatedAt: "2026-06-25T07:41:00.000Z",
        }],
        pendingApprovals: 0,
        failedRoutineCount: 0,
      },
    };
    mocks.workspace.agentTasks = [];
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: { memory: { listCandidatePage: vi.fn().mockResolvedValue({ items: [] }) } },
    });

    try {
      const { default: TodayPage } = await import("../src/renderer/pages/TodayPage");
      render(<TodayPage />);

      expect(await screen.findByText("晨间值守")).toBeTruthy();
      expect(screen.queryByText("今天没有待处理事项")).toBeNull();
    } finally {
      mocks.workspace.time = originalTime;
      mocks.workspace.agentTasks = originalTasks;
    }
  });

  it("routes manual automation recovery candidates directly to the failed schedule job", async () => {
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: {
        memory: {
          listCandidatePage: vi.fn().mockResolvedValue({
            items: [{
              id: "candidate-recovery",
              type: "LongTermFactCandidate",
              status: "pending",
              title: "自动任务连续失败复盘",
              body: "自动任务「每日检查自动化」连续失败 3 次，需要人工复核。",
              confidence: 0.68,
              evidenceIds: ["ledger-1", "ledger-2", "ledger-3"],
              domain: "workflow",
              scope: { kind: "personal" },
              candidateKind: "skill_draft",
              trustLevel: "low",
              riskLevel: "medium",
              structuredPayloadJson: JSON.stringify({
                target: "skillDraft",
                source: "awareness_review",
                sourceKind: "schedule_job",
                requiresManualRecovery: true,
                recoveryTargetKind: "schedule_job",
                recoveryTargetId: "job-1",
                failureCount: 3,
                recommendedActions: ["inspect_last_failure", "check_configuration", "restore_when_fixed"],
                automationControlPath: "/time/jobs/job-1",
              }),
              createdAt: "2026-06-25T08:30:00.000Z",
              updatedAt: "2026-06-25T08:30:00.000Z",
            }],
          }),
        },
      },
    });

    const { default: TodayPage } = await import("../src/renderer/pages/TodayPage");
    render(<TodayPage />);

    expect(await screen.findByText("自动任务连续失败复盘")).toBeTruthy();
    expect(screen.getByText("自动化故障")).toBeTruthy();
    expect(screen.getByText("连续失败 3 次")).toBeTruthy();

    fireEvent.click(screen.getByTestId("today-manual-recovery-candidate-recovery"));
    expect(mocks.navigateMock).toHaveBeenCalledWith("/time/jobs/job-1");
  });

  it("shows skipped automation adjustment candidates without failure language", async () => {
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: {
        memory: {
          listCandidatePage: vi.fn().mockResolvedValue({
            items: [{
              id: "candidate-skip-missed",
              type: "LongTermFactCandidate",
              status: "pending",
              title: "自动任务错过触发复盘",
              body: "自动任务「晨间巡检自动化」因错过触发策略连续跳过 2 次。",
              confidence: 0.62,
              evidenceIds: ["ledger-skip-1", "ledger-skip-2"],
              domain: "workflow",
              scope: { kind: "personal" },
              candidateKind: "skill_draft",
              trustLevel: "low",
              riskLevel: "medium",
              structuredPayloadJson: JSON.stringify({
                target: "skillDraft",
                source: "awareness_review",
                sourceKind: "schedule_job_skip_missed",
                requiresScheduleAdjustment: true,
                adjustmentTargetKind: "schedule_job",
                adjustmentTargetId: "job-2",
                skipCount: 2,
                recommendedActions: ["inspect_skip_history", "adjust_wake_policy", "convert_to_manual_confirmation"],
                automationControlPath: "/time/jobs/job-2",
              }),
              createdAt: "2026-06-25T08:30:00.000Z",
              updatedAt: "2026-06-25T08:30:00.000Z",
            }],
          }),
        },
      },
    });

    const { default: TodayPage } = await import("../src/renderer/pages/TodayPage");
    render(<TodayPage />);

    expect(await screen.findByText("自动任务错过触发复盘")).toBeTruthy();
    expect(screen.getByText("错过触发")).toBeTruthy();
    expect(screen.getByText("连续错过触发 2 次")).toBeTruthy();
    expect(screen.queryByText("自动化故障")).toBeNull();

    fireEvent.click(screen.getByTestId("today-schedule-adjustment-candidate-skip-missed"));
    expect(mocks.navigateMock).toHaveBeenCalledWith("/time/jobs/job-2");
  });

  it("limits quiet skipped automation suggestions while keeping manual recovery visible", async () => {
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: {
        memory: {
          listCandidatePage: vi.fn().mockResolvedValue({
            items: [
              {
                id: "candidate-recovery",
                type: "LongTermFactCandidate",
                status: "pending",
                title: "自动任务连续失败复盘",
                body: "自动任务「每日检查自动化」连续失败 3 次，需要人工复核。",
                confidence: 0.68,
                evidenceIds: ["ledger-1", "ledger-2", "ledger-3"],
                domain: "workflow",
                scope: { kind: "personal" },
                candidateKind: "skill_draft",
                trustLevel: "low",
                riskLevel: "medium",
                structuredPayloadJson: JSON.stringify({
                  target: "skillDraft",
                  source: "awareness_review",
                  sourceKind: "schedule_job",
                  requiresManualRecovery: true,
                  recoveryTargetKind: "schedule_job",
                  recoveryTargetId: "job-1",
                  failureCount: 3,
                  automationControlPath: "/time/jobs/job-1",
                }),
                createdAt: "2026-06-25T08:30:00.000Z",
                updatedAt: "2026-06-25T08:30:00.000Z",
              },
              {
                id: "candidate-skip-morning",
                type: "LongTermFactCandidate",
                status: "pending",
                title: "晨间巡检错过触发复盘",
                body: "自动任务「晨间巡检」因错过触发策略连续跳过 2 次。",
                confidence: 0.62,
                evidenceIds: ["ledger-skip-1", "ledger-skip-2"],
                domain: "workflow",
                scope: { kind: "personal" },
                candidateKind: "skill_draft",
                trustLevel: "low",
                riskLevel: "medium",
                structuredPayloadJson: JSON.stringify({
                  target: "skillDraft",
                  source: "awareness_review",
                  sourceKind: "schedule_job_skip_missed",
                  requiresScheduleAdjustment: true,
                  adjustmentTargetKind: "schedule_job",
                  adjustmentTargetId: "job-2",
                  skipCount: 2,
                  automationControlPath: "/time/jobs/job-2",
                }),
                createdAt: "2026-06-25T08:31:00.000Z",
                updatedAt: "2026-06-25T08:31:00.000Z",
              },
              {
                id: "candidate-skip-evening",
                type: "LongTermFactCandidate",
                status: "pending",
                title: "晚间同步错过触发复盘",
                body: "自动任务「晚间同步」因错过触发策略连续跳过 2 次。",
                confidence: 0.62,
                evidenceIds: ["ledger-skip-3", "ledger-skip-4"],
                domain: "workflow",
                scope: { kind: "personal" },
                candidateKind: "skill_draft",
                trustLevel: "low",
                riskLevel: "medium",
                structuredPayloadJson: JSON.stringify({
                  target: "skillDraft",
                  source: "awareness_review",
                  sourceKind: "schedule_job_skip_missed",
                  requiresScheduleAdjustment: true,
                  adjustmentTargetKind: "schedule_job",
                  adjustmentTargetId: "job-3",
                  skipCount: 2,
                  automationControlPath: "/time/jobs/job-3",
                }),
                createdAt: "2026-06-25T08:32:00.000Z",
                updatedAt: "2026-06-25T08:32:00.000Z",
              },
            ],
          }),
        },
      },
    });

    const { default: TodayPage } = await import("../src/renderer/pages/TodayPage");
    render(<TodayPage />);

    expect(await screen.findByText("自动任务连续失败复盘")).toBeTruthy();
    expect(screen.getByText("晨间巡检错过触发复盘")).toBeTruthy();
    expect(screen.queryByText("晚间同步错过触发复盘")).toBeNull();
    expect(screen.getByText("还有 1 条学习候选在学习收件箱中处理")).toBeTruthy();
  });

  it("prioritizes manual automation recovery even when it arrives after ordinary candidates", async () => {
    const ordinaryCandidates = Array.from({ length: 5 }, (_, index) => ({
      id: `candidate-ordinary-${index}`,
      type: "AssistantSelfMemoryCandidate",
      status: "pending",
      title: `普通学习候选 ${index + 1}`,
      body: "普通服务方式候选，适合进入收件箱慢慢处理。",
      confidence: 0.72,
      evidenceIds: [`message-${index}`],
      domain: "assistant_self",
      scope: { kind: "silicon_person", id: "person-1" },
      candidateKind: "remember",
      trustLevel: "medium",
      riskLevel: "low",
      createdAt: `2026-06-25T08:3${index}:00.000Z`,
      updatedAt: `2026-06-25T08:3${index}:00.000Z`,
    }));
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: {
        memory: {
          listCandidatePage: vi.fn().mockResolvedValue({
            items: [
              ...ordinaryCandidates,
              {
                id: "candidate-recovery-late",
                type: "LongTermFactCandidate",
                status: "pending",
                title: "迟到的自动任务连续失败复盘",
                body: "自动任务「夜间同步」连续失败 4 次，需要人工复核。",
                confidence: 0.7,
                evidenceIds: ["ledger-late-1", "ledger-late-2", "ledger-late-3", "ledger-late-4"],
                domain: "workflow",
                scope: { kind: "personal" },
                candidateKind: "skill_draft",
                trustLevel: "low",
                riskLevel: "medium",
                structuredPayloadJson: JSON.stringify({
                  target: "skillDraft",
                  source: "awareness_review",
                  sourceKind: "schedule_job",
                  requiresManualRecovery: true,
                  recoveryTargetKind: "schedule_job",
                  recoveryTargetId: "job-late",
                  failureCount: 4,
                  automationControlPath: "/time/jobs/job-late",
                }),
                createdAt: "2026-06-25T08:40:00.000Z",
                updatedAt: "2026-06-25T08:40:00.000Z",
              },
            ],
          }),
        },
      },
    });

    const { default: TodayPage } = await import("../src/renderer/pages/TodayPage");
    render(<TodayPage />);

    expect(await screen.findByText("迟到的自动任务连续失败复盘")).toBeTruthy();
    const learningSection = screen.getByRole("heading", { name: "待审批学习" }).closest("section");
    const visibleTitles = Array.from(learningSection?.querySelectorAll(".list-row__title") ?? [])
      .map((node) => node.textContent);
    expect(visibleTitles).toEqual([
      "迟到的自动任务连续失败复盘",
      "普通学习候选 1",
      "普通学习候选 2",
      "普通学习候选 3",
      "普通学习候选 4",
    ]);
    expect(screen.getByText("连续失败 4 次")).toBeTruthy();
    expect(screen.queryByText("普通学习候选 5")).toBeNull();
    expect(screen.getByText("还有 1 条学习候选在学习收件箱中处理")).toBeTruthy();
  });

  it("loads another learning candidate page so older manual recovery is not hidden by the first page cap", async () => {
    const firstPageCandidates = Array.from({ length: 20 }, (_, index) => ({
      id: `candidate-page-ordinary-${index}`,
      type: "AssistantSelfMemoryCandidate",
      status: "pending",
      title: `第一页普通候选 ${index + 1}`,
      body: "第一页普通服务方式候选。",
      confidence: 0.72,
      evidenceIds: [`message-page-${index}`],
      domain: "assistant_self",
      scope: { kind: "silicon_person", id: "person-1" },
      candidateKind: "remember",
      trustLevel: "medium",
      riskLevel: "low",
      createdAt: `2026-06-25T08:${String(index).padStart(2, "0")}:00.000Z`,
      updatedAt: `2026-06-25T08:${String(index).padStart(2, "0")}:00.000Z`,
    }));
    const listCandidatePage = vi.fn()
      .mockResolvedValueOnce({
        items: firstPageCandidates,
        nextCursor: "cursor-page-2",
        hasMore: true,
      })
      .mockResolvedValueOnce({
        items: [{
          id: "candidate-recovery-page-2",
          type: "LongTermFactCandidate",
          status: "pending",
          title: "第二页自动任务连续失败复盘",
          body: "自动任务「跨页巡检」连续失败 5 次，需要人工复核。",
          confidence: 0.7,
          evidenceIds: ["ledger-page-2-1", "ledger-page-2-2", "ledger-page-2-3"],
          domain: "workflow",
          scope: { kind: "personal" },
          candidateKind: "skill_draft",
          trustLevel: "low",
          riskLevel: "medium",
          structuredPayloadJson: JSON.stringify({
            target: "skillDraft",
            source: "awareness_review",
            sourceKind: "schedule_job",
            requiresManualRecovery: true,
            recoveryTargetKind: "schedule_job",
            recoveryTargetId: "job-page-2",
            failureCount: 5,
            automationControlPath: "/time/jobs/job-page-2",
          }),
          createdAt: "2026-06-25T07:30:00.000Z",
          updatedAt: "2026-06-25T07:30:00.000Z",
        }],
        nextCursor: null,
        hasMore: false,
      });
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: { memory: { listCandidatePage } },
    });

    const { default: TodayPage } = await import("../src/renderer/pages/TodayPage");
    render(<TodayPage />);

    expect(await screen.findByText("第二页自动任务连续失败复盘")).toBeTruthy();
    expect(screen.getByText("连续失败 5 次")).toBeTruthy();
    expect(screen.queryByText("第一页普通候选 5")).toBeNull();
    expect(listCandidatePage).toHaveBeenNthCalledWith(2, {
      statuses: ["pending"],
      limit: 20,
      cursor: "cursor-page-2",
    });
  });

  it("shows a quiet empty state when there is nothing to review", async () => {
    const originalTime = mocks.workspace.time;
    const originalTasks = mocks.workspace.agentTasks;
    mocks.workspace.time = {
      ...originalTime,
      todayBrief: { generatedAt: "2026-06-25T08:00:00.000Z", timezone: "Asia/Shanghai", items: [] },
      reminders: [],
      scheduleJobs: [],
      executionRuns: [],
    };
    mocks.workspace.agentTasks = [];
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: { memory: { listCandidatePage: vi.fn().mockResolvedValue({ items: [] }) } },
    });

    try {
      const { default: TodayPage } = await import("../src/renderer/pages/TodayPage");
      render(<TodayPage />);

      expect(await screen.findByText("今天没有待处理事项")).toBeTruthy();
      expect(screen.queryByText("已经提醒过的事项")).toBeNull();
    } finally {
      mocks.workspace.time = originalTime;
      mocks.workspace.agentTasks = originalTasks;
    }
  });
});
