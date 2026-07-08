// @vitest-environment jsdom

import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import TimeCenterPage from "../src/renderer/pages/TimeCenterPage";
import { useWorkspaceStore } from "../src/renderer/stores/workspace";

function LocationProbe() {
  const location = useLocation();
  return React.createElement("output", { "data-testid": "location-probe" }, `${location.pathname}${location.search}`);
}

describe("TimeCenterPage", () => {
  const updateCalendarEventMock = vi.fn();
  const deleteReminderMock = vi.fn();
  const refreshScheduleJobsMock = vi.fn();
  const refreshExecutionRunsMock = vi.fn();
  const memoryApi = {
    listCandidatePage: vi.fn(),
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-07T01:00:00.000Z"));
    updateCalendarEventMock.mockResolvedValue(undefined);
    deleteReminderMock.mockResolvedValue(undefined);
    refreshScheduleJobsMock.mockReset();
    refreshExecutionRunsMock.mockReset();
    refreshScheduleJobsMock.mockResolvedValue([]);
    refreshExecutionRunsMock.mockResolvedValue([]);
    memoryApi.listCandidatePage.mockReset();
    memoryApi.listCandidatePage.mockResolvedValue({ items: [], hasMore: false, totalCount: 0 });
    (window as any).myClawAPI = {
      memory: memoryApi,
    };
    useWorkspaceStore.setState({
      time: {
        calendarEvents: [
          {
            id: "event-personal",
            kind: "calendar_event",
            title: "产品例会",
            startsAt: "2026-05-07T02:00:00.000Z",
            endsAt: "2026-05-07T03:00:00.000Z",
            timezone: "Asia/Shanghai",
            ownerScope: "personal",
            status: "confirmed",
            source: "manual",
            createdAt: "2026-05-07T00:00:00.000Z",
            updatedAt: "2026-05-07T00:00:00.000Z",
          },
          {
            id: "event-silicon",
            kind: "calendar_event",
            title: "准备会议材料",
            startsAt: "2026-05-07T03:30:00.000Z",
            endsAt: "2026-05-07T04:00:00.000Z",
            timezone: "Asia/Shanghai",
            ownerScope: "silicon_person",
            ownerId: "sp-1",
            status: "confirmed",
            source: "agent",
            createdAt: "2026-05-07T00:00:00.000Z",
            updatedAt: "2026-05-07T00:00:00.000Z",
          },
        ],
        taskCommitments: [
          {
            id: "task-1",
            kind: "task_commitment",
            title: "整理季度复盘素材",
            timezone: "Asia/Shanghai",
            ownerScope: "personal",
            priority: "high",
            status: "pending",
            source: "manual",
            createdAt: "2026-05-07T00:00:00.000Z",
            updatedAt: "2026-05-07T00:00:00.000Z",
          },
        ],
        reminders: [
          {
            id: "rem-1",
            kind: "reminder",
            title: "提交报销材料",
            triggerAt: "2026-05-07T02:30:00.000Z",
            timezone: "Asia/Shanghai",
            ownerScope: "personal",
            status: "scheduled",
            source: "manual",
            createdAt: "2026-05-07T00:00:00.000Z",
            updatedAt: "2026-05-07T00:00:00.000Z",
          },
        ],
        scheduleJobs: [
          {
            id: "job-1",
            kind: "schedule_job",
            title: "同步飞书审批",
            scheduleKind: "cron",
            timezone: "Asia/Shanghai",
            ownerScope: "silicon_person",
            ownerId: "sp-1",
            status: "scheduled",
            source: "manual",
            cronExpression: "0 10 * * *",
            executor: "silicon_person",
            nextRunAt: "2026-05-07T02:00:00.000Z",
            lastRunAt: "2026-05-06T02:00:00.000Z",
            createdAt: "2026-05-07T00:00:00.000Z",
            updatedAt: "2026-05-07T00:00:00.000Z",
          },
          {
            id: "job-2",
            kind: "schedule_job",
            title: "日报汇总",
            scheduleKind: "once",
            timezone: "Asia/Shanghai",
            ownerScope: "personal",
            status: "scheduled",
            source: "manual",
            startsAt: "2026-05-07T12:00:00.000Z",
            executor: "assistant_prompt",
            nextRunAt: "2026-05-07T12:00:00.000Z",
            createdAt: "2026-05-07T00:00:00.000Z",
            updatedAt: "2026-05-07T00:00:00.000Z",
          },
        ],
        executionRuns: [
          {
            id: "run-1",
            jobId: "job-1",
            status: "failed",
            startedAt: "2026-05-06T02:00:00.000Z",
            finishedAt: "2026-05-06T02:05:00.000Z",
            errorMessage: "工具超时",
          },
        ],
        availabilityPolicy: null,
        todayBrief: null,
      },
      siliconPersons: [
        {
          id: "sp-1",
          name: "张三",
        },
      ],
      suggestTimeboxes: async () => [],
      updateCalendarEvent: updateCalendarEventMock,
      deleteReminder: deleteReminderMock,
      refreshScheduleJobs: refreshScheduleJobsMock,
      refreshExecutionRuns: refreshExecutionRunsMock,
    } as any);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function renderPage(initialEntries?: React.ComponentProps<typeof MemoryRouter>["initialEntries"]) {
    const routerProps: React.ComponentProps<typeof MemoryRouter> = {
      future: {
        v7_startTransition: true,
        v7_relativeSplatPath: true,
      },
    };
    if (initialEntries) {
      routerProps.initialEntries = initialEntries;
    }
    return render(
      React.createElement(
        MemoryRouter,
        routerProps,
        React.createElement(React.Fragment, null, React.createElement(TimeCenterPage), React.createElement(LocationProbe)),
      ),
    );
  }

  it("renders schedule planning as a timeline-first workspace", () => {
    const { container } = renderPage();

    expect(screen.getByRole("heading", { name: "日程规划" })).toBeTruthy();
    const summaryBar = within(screen.getByTestId("schedule-summary-bar"));
    expect(summaryBar.getByText("我的安排")).toBeTruthy();
    expect(summaryBar.getByText("硅基人任务")).toBeTruthy();
    expect(summaryBar.getByText("定时任务")).toBeTruthy();
    expect(screen.getByTestId("schedule-timeline")).toBeTruthy();
    expect(screen.getByTestId("timeline-hour-0")).toBeTruthy();
    expect(screen.getByTestId("timeline-hour-24")).toBeTruthy();
    expect(screen.getByText("产品例会")).toBeTruthy();
    expect(screen.getByText("张三 · 准备会议材料")).toBeTruthy();
    expect(screen.getByText("张三 · 同步飞书审批")).toBeTruthy();
    expect(within(screen.getByTestId("timeline-hour-20")).getByText("日报汇总")).toBeTruthy();
    const resourceRail = within(screen.getByTestId("schedule-resource-rail"));
    expect(resourceRail.getByText("张三")).toBeTruthy();
    expect(resourceRail.getByText("有异常")).toBeTruthy();
    const styleText = Array.from(container.querySelectorAll("style"))
      .map((styleNode) => styleNode.textContent ?? "")
      .join("\n");
    expect(styleText).toMatch(/\.summary-chip\s*\{[^}]*flex:\s*0 0 auto;[^}]*white-space:\s*nowrap;/);
  });

  it("uses the shared sticky page header layout", () => {
    const { container } = renderPage();

    const heading = screen.getByRole("heading", { name: "日程规划" });
    const header = heading.closest("header");

    expect(container.querySelector(".page-shell.schedule-planning-page")).toBeTruthy();
    expect(header?.classList.contains("page-header")).toBe(true);
    expect(header?.classList.contains("page-header--sticky")).toBe(true);
    expect(header?.querySelector(".page-header__lead")).toBeTruthy();
    expect(header?.querySelector(".page-header__eyebrow span")?.textContent).toBe("统一时间轴");
    expect(header?.querySelector(".page-header__subtitle")?.textContent).toContain("统一管理会议");
    expect(header?.querySelector(".page-header__actions")).toBeTruthy();
    expect(container.querySelector("main.page-content.schedule-planning-content")).toBeTruthy();
  });

  it("switches between timeline, calendar event, reminder, and schedule job lists", () => {
    renderPage();

    expect(screen.getByRole("button", { name: "时间轴" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "日程列表" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "提醒列表" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "定时任务" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "日程列表" }));
    expect(screen.getByRole("heading", { name: "日程列表" })).toBeTruthy();
    expect(screen.getByText("产品例会")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "提醒列表" }));
    expect(screen.getByRole("heading", { name: "提醒列表" })).toBeTruthy();
    expect(screen.getByText("提交报销材料")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "定时任务" }));
    expect(screen.getByRole("heading", { name: "定时任务" })).toBeTruthy();
    expect(screen.getByText("日报汇总")).toBeTruthy();
  });

  it("marks delivered reminders in the reminder list", () => {
    useWorkspaceStore.setState((state) => ({
      time: {
        ...state.time,
        reminders: [
          ...(state.time.reminders ?? []),
          {
            id: "rem-delivered",
            kind: "reminder",
            title: "已经提醒过的事项",
            triggerAt: "2026-05-07T00:30:00.000Z",
            timezone: "Asia/Shanghai",
            ownerScope: "personal",
            status: "delivered",
            source: "manual",
            createdAt: "2026-05-07T00:00:00.000Z",
            updatedAt: "2026-05-07T00:31:00.000Z",
          },
        ],
      },
    }) as any);

    const { container } = renderPage([{ pathname: "/time", state: { activeView: "reminders" } }]);

    expect(screen.getByText("1 个待触发 · 1 个已提醒")).toBeTruthy();
    const deliveredRow = screen.getByTestId("reminder-row-rem-delivered");
    expect(within(deliveredRow).getByText("已提醒")).toBeTruthy();
    expect(within(deliveredRow).getByText("已通过系统通知提醒")).toBeTruthy();
    expect(deliveredRow.classList.contains("list-page-row--delivered")).toBe(true);
    expect(container.querySelector(".reminder-status-badge--delivered")).toBeTruthy();
  });

  it("opens the schedule job list when navigation state requests it", () => {
    renderPage([{ pathname: "/time", state: { activeView: "jobs" } }]);

    expect(screen.getByRole("heading", { name: "定时任务" })).toBeTruthy();
    expect(screen.getByText("日报汇总")).toBeTruthy();
  });

  it("filters default failure-paused schedule jobs as actionable automation issues", () => {
    useWorkspaceStore.setState((state) => ({
      time: {
        ...state.time,
        scheduleJobs: [
          ...state.time.scheduleJobs,
          {
            id: "job-default-paused",
            kind: "schedule_job",
            title: "自动复盘",
            scheduleKind: "interval",
            timezone: "Asia/Shanghai",
            ownerScope: "personal",
            status: "paused",
            source: "manual",
            executor: "assistant_prompt",
            intervalMinutes: 60,
            retryState: {
              retryCount: 3,
              firstFailedAt: "2026-05-07T10:00:00.000Z",
              lastError: "模型配置缺失",
            },
            createdAt: "2026-05-07T00:00:00.000Z",
            updatedAt: "2026-05-07T12:00:00.000Z",
          },
          {
            id: "job-manual-paused",
            kind: "schedule_job",
            title: "手动暂停同步",
            scheduleKind: "interval",
            timezone: "Asia/Shanghai",
            ownerScope: "personal",
            status: "paused",
            source: "manual",
            executor: "assistant_prompt",
            intervalMinutes: 30,
            createdAt: "2026-05-07T00:00:00.000Z",
            updatedAt: "2026-05-07T12:00:00.000Z",
          },
        ],
      },
    }) as any);
    renderPage([{ pathname: "/time", state: { activeView: "jobs" } }]);

    const issueFilter = within(screen.getByLabelText("按处理状态筛选"));
    fireEvent.click(issueFilter.getByRole("button", { name: "仅看需要处理的定时任务（1）" }));

    expect(screen.getByText("1 / 4 个自动触发任务 · 点行打开任务详情页")).toBeTruthy();
    expect(screen.getByText("当前仅看连续失败自动暂停任务")).toBeTruthy();
    expect(screen.getByText("自动复盘")).toBeTruthy();
    expect(screen.queryByText("手动暂停同步")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "打开 自动复盘 的详情页" }));

    expect(screen.getByTestId("location-probe").textContent).toBe("/time/jobs/job-default-paused");
  });

  it("includes pending manual recovery candidates in actionable schedule job filters", async () => {
    memoryApi.listCandidatePage.mockResolvedValueOnce({
      items: [
        {
          id: "candidate-recovery",
          type: "AssistantSelfMemoryCandidate",
          status: "pending",
          title: "自动任务连续失败复盘",
          body: "自动任务「日报汇总」连续失败 4 次，需要人工复核。",
          confidence: 0.74,
          evidenceIds: ["run-job-2-a", "run-job-2-b"],
          domain: "assistant_self",
          candidateKind: "skill_draft",
          structuredPayloadJson: JSON.stringify({
            target: "skillDraft",
            source: "awareness_review",
            sourceKind: "schedule_job",
            requiresManualRecovery: true,
            recoveryTargetKind: "schedule_job",
            recoveryTargetId: "job-2",
            failureCount: 4,
            automationControlPath: "/time/jobs/job-2",
          }),
          createdAt: "2026-05-07T12:00:00.000Z",
          updatedAt: "2026-05-07T12:00:00.000Z",
        },
      ],
      hasMore: false,
      totalCount: 1,
    });
    renderPage([{ pathname: "/time", state: { activeView: "jobs" } }]);
    fireEvent.click(screen.getByRole("button", { name: "定时任务" }));

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(memoryApi.listCandidatePage).toHaveBeenCalledWith({
      statuses: ["pending", "approved"],
      candidateKinds: ["skill_draft"],
      limit: 50,
    });
    const issueFilter = within(screen.getByLabelText("按处理状态筛选"));
    fireEvent.click(issueFilter.getByRole("button", { name: "仅看需要处理的定时任务（1）" }));

    expect(screen.getByText("1 / 2 个自动触发任务 · 点行打开任务详情页")).toBeTruthy();
    expect(screen.getByText("当前仅看连续失败或学习系统提示的任务")).toBeTruthy();
    expect(screen.getByText("日报汇总")).toBeTruthy();
    expect(screen.getByText("学习系统提示：连续失败 4 次")).toBeTruthy();
    expect(screen.queryByText("同步飞书审批")).toBeNull();
  });

  it("loads another schedule-review candidate page so older manual recovery remains actionable", async () => {
    const firstPageCandidates = Array.from({ length: 50 }, (_, index) => ({
      id: `candidate-schedule-ordinary-${index}`,
      type: "AssistantSelfMemoryCandidate",
      status: "pending",
      title: `普通自动化学习候选 ${index + 1}`,
      body: "普通自动化学习候选。",
      confidence: 0.62,
      evidenceIds: [`ordinary-ledger-${index}`],
      domain: "assistant_self",
      candidateKind: "skill_draft",
      structuredPayloadJson: JSON.stringify({
        target: "skillDraft",
        source: "awareness_review",
      }),
      createdAt: `2026-05-07T11:${String(index).padStart(2, "0")}:00.000Z`,
      updatedAt: `2026-05-07T11:${String(index).padStart(2, "0")}:00.000Z`,
    }));
    memoryApi.listCandidatePage
      .mockResolvedValueOnce({
        items: firstPageCandidates,
        nextCursor: "cursor-schedule-review-page-2",
        hasMore: true,
      })
      .mockResolvedValueOnce({
        items: [
          {
            id: "candidate-recovery-page-2",
            type: "AssistantSelfMemoryCandidate",
            status: "pending",
            title: "第二页自动任务连续失败复盘",
            body: "自动任务「日报汇总」连续失败 5 次，需要人工复核。",
            confidence: 0.74,
            evidenceIds: ["run-job-2-a", "run-job-2-b"],
            domain: "assistant_self",
            candidateKind: "skill_draft",
            structuredPayloadJson: JSON.stringify({
              target: "skillDraft",
              source: "awareness_review",
              sourceKind: "schedule_job",
              requiresManualRecovery: true,
              recoveryTargetKind: "schedule_job",
              recoveryTargetId: "job-2",
              failureCount: 5,
              automationControlPath: "/time/jobs/job-2",
            }),
            createdAt: "2026-05-07T10:00:00.000Z",
            updatedAt: "2026-05-07T10:00:00.000Z",
          },
        ],
        nextCursor: null,
        hasMore: false,
      });
    renderPage([{ pathname: "/time", state: { activeView: "jobs" } }]);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "定时任务" }));
      await Promise.resolve();
    });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(memoryApi.listCandidatePage).toHaveBeenNthCalledWith(2, {
      statuses: ["pending", "approved"],
      candidateKinds: ["skill_draft"],
      limit: 50,
      cursor: "cursor-schedule-review-page-2",
    });
    const issueFilter = within(screen.getByLabelText("按处理状态筛选"));
    fireEvent.click(issueFilter.getByRole("button", { name: "仅看需要处理的定时任务（1）" }));

    expect(screen.getByText("日报汇总")).toBeTruthy();
    expect(screen.getByText("学习系统提示：连续失败 5 次")).toBeTruthy();
  });

  it("keeps approved manual recovery candidates actionable until they are applied", async () => {
    memoryApi.listCandidatePage.mockResolvedValueOnce({
      items: [
        {
          id: "candidate-recovery-approved",
          type: "AssistantSelfMemoryCandidate",
          status: "approved",
          title: "已批准自动任务连续失败复盘",
          body: "自动任务「日报汇总」连续失败 6 次，已批准但尚未应用。",
          confidence: 0.74,
          evidenceIds: ["run-job-2-a", "run-job-2-b"],
          domain: "assistant_self",
          candidateKind: "skill_draft",
          structuredPayloadJson: JSON.stringify({
            target: "skillDraft",
            source: "awareness_review",
            sourceKind: "schedule_job",
            requiresManualRecovery: true,
            recoveryTargetKind: "schedule_job",
            recoveryTargetId: "job-2",
            failureCount: 6,
            automationControlPath: "/time/jobs/job-2",
          }),
          createdAt: "2026-05-07T12:00:00.000Z",
          updatedAt: "2026-05-07T12:00:00.000Z",
        },
      ],
      hasMore: false,
      totalCount: 1,
    });
    renderPage([{ pathname: "/time", state: { activeView: "jobs" } }]);
    fireEvent.click(screen.getByRole("button", { name: "定时任务" }));

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const issueFilter = within(screen.getByLabelText("按处理状态筛选"));
    fireEvent.click(issueFilter.getByRole("button", { name: "仅看需要处理的定时任务（1）" }));

    expect(screen.getByText("日报汇总")).toBeTruthy();
    expect(screen.getByText("学习系统提示：连续失败 6 次")).toBeTruthy();
  });

  it("counts pending manual recovery candidates in the schedule summary abnormal metric", async () => {
    useWorkspaceStore.setState((state) => ({
      time: {
        ...state.time,
        executionRuns: [],
      },
    }) as any);
    memoryApi.listCandidatePage.mockResolvedValueOnce({
      items: [
        {
          id: "candidate-recovery",
          type: "AssistantSelfMemoryCandidate",
          status: "pending",
          title: "自动任务连续失败复盘",
          body: "自动任务「日报汇总」连续失败 4 次，需要人工复核。",
          confidence: 0.74,
          evidenceIds: ["run-job-2-a", "run-job-2-b"],
          domain: "assistant_self",
          candidateKind: "skill_draft",
          structuredPayloadJson: JSON.stringify({
            target: "skillDraft",
            source: "awareness_review",
            sourceKind: "schedule_job",
            requiresManualRecovery: true,
            recoveryTargetKind: "schedule_job",
            recoveryTargetId: "job-2",
            failureCount: 4,
            automationControlPath: "/time/jobs/job-2",
          }),
          createdAt: "2026-05-07T12:00:00.000Z",
          updatedAt: "2026-05-07T12:00:00.000Z",
        },
      ],
      hasMore: false,
      totalCount: 1,
    });
    const { container } = renderPage();

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const abnormalChip = Array.from(container.querySelectorAll(".summary-chip"))
      .find((element) => element.textContent?.includes("异常"));
    expect(abnormalChip?.textContent).toContain("1");
  });

  it("surfaces failed awareness routines in the automation control overview", async () => {
    useWorkspaceStore.setState((state) => ({
      time: {
        ...state.time,
        awarenessSnapshot: {
          routines: [
            {
              id: "routine-failed",
              name: "后台值守巡检",
              purpose: "检查后台自动化是否失联",
              cadenceMinutes: 30,
              status: "failed",
              consecutiveFailures: 3,
              lastDecisionSummary: "连续采集失败，需要检查值守配置。",
              createdAt: "2026-05-07T00:00:00.000Z",
              updatedAt: "2026-05-07T12:00:00.000Z",
            },
          ],
          activeSignals: [],
          failedRoutineCount: 1,
          pendingApprovals: 0,
        },
      },
    }) as any);
    const { container } = renderPage();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const abnormalChip = Array.from(container.querySelectorAll(".summary-chip"))
      .find((element) => element.textContent?.includes("异常"));
    expect(abnormalChip?.textContent).toContain("2");

    const automationControl = within(screen.getByLabelText("后台自动化控制"));
    expect(automationControl.getByText("值守规则异常")).toBeTruthy();
    expect(automationControl.getByText("后台值守巡检")).toBeTruthy();
    expect(automationControl.getByText("连续失败 3 次")).toBeTruthy();

    fireEvent.click(automationControl.getByRole("button", { name: "查看值守" }));

    expect(screen.getByRole("heading", { name: "值守规则" })).toBeTruthy();
  });

  it("surfaces actionable long-run controls in the automation control overview", async () => {
    const retryLongRun = vi.fn(async () => ({ ok: true }));
    (window as any).myClawAPI = {
      memory: memoryApi,
      longRun: {
        list: vi.fn(async () => ({
          items: [{
            id: "ledger-agent-task-1",
            kind: "agent_task",
            sourceId: "agent-task-1",
            sourceTitle: "失败助手任务",
            scope: { kind: "personal" },
            status: "failed",
            startedAt: "2026-05-07T01:00:00.000Z",
            error: "子任务超时",
            deliveryTarget: "today_catchup",
            deliveryStatus: "pending",
            createdAt: "2026-05-07T01:00:00.000Z",
            updatedAt: "2026-05-07T01:05:00.000Z",
          }],
        })),
        cancel: vi.fn(async () => ({ ok: true })),
        retry: retryLongRun,
      },
    };

    renderPage();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const automationControl = within(screen.getByLabelText("后台自动化控制"));
    expect(automationControl.getByText("后台运行")).toBeTruthy();
    expect(automationControl.getByText("失败助手任务")).toBeTruthy();

    fireEvent.click(automationControl.getByRole("button", { name: "重试" }));

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(retryLongRun).toHaveBeenCalledWith("ledger-agent-task-1");
  });

  it("shows repeated skipped schedule jobs as lower-severity adjustment candidates", async () => {
    memoryApi.listCandidatePage.mockResolvedValueOnce({
      items: [
        {
          id: "candidate-skip-missed",
          type: "LongTermFactCandidate",
          status: "pending",
          title: "自动任务错过触发复盘",
          body: "自动任务「日报汇总」因错过触发策略连续跳过 2 次。",
          confidence: 0.62,
          evidenceIds: ["ledger-skip-1", "ledger-skip-2"],
          domain: "workflow",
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
          createdAt: "2026-05-07T12:00:00.000Z",
          updatedAt: "2026-05-07T12:00:00.000Z",
        },
      ],
      hasMore: false,
      totalCount: 1,
    });
    renderPage([{ pathname: "/time", state: { activeView: "jobs" } }]);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const abnormalChip = Array.from(document.querySelectorAll(".summary-chip"))
      .find((element) => element.textContent?.includes("异常"));
    expect(abnormalChip?.textContent).toContain("1");
    const advisoryFilter = within(screen.getByLabelText("按优化建议筛选"));
    fireEvent.click(advisoryFilter.getByRole("button", { name: "仅看待优化自动任务（1）" }));

    expect(screen.getByText("日报汇总")).toBeTruthy();
    expect(screen.getByText("当前仅看连续错过触发的自动任务")).toBeTruthy();
    expect(screen.getByText("学习系统建议：连续错过触发 2 次")).toBeTruthy();
    expect(screen.queryByText("同步飞书审批")).toBeNull();
  });

  it("opens the schedule job editor when navigation state includes an edit target", () => {
    renderPage([{ pathname: "/time", state: { activeView: "jobs", editJobId: "job-2" } }]);

    expect(screen.getByRole("heading", { name: "定时任务" })).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "编辑定时任务" })).toBeTruthy();
    expect(screen.getByDisplayValue("日报汇总")).toBeTruthy();
  });

  it("filters schedule jobs by owner so each assistant has a separate automation view", () => {
    renderPage([{ pathname: "/time", state: { activeView: "jobs" } }]);

    expect(screen.getByText("2 个自动触发任务 · 点行打开任务详情页")).toBeTruthy();
    expect(screen.getByText("同步飞书审批")).toBeTruthy();
    expect(screen.getByText("日报汇总")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "张三" }));

    expect(screen.getByText("1 / 2 个自动触发任务 · 点行打开任务详情页")).toBeTruthy();
    expect(screen.getByText("同步飞书审批")).toBeTruthy();
    expect(screen.queryByText("日报汇总")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "我" }));

    expect(screen.getByText("1 / 2 个自动触发任务 · 点行打开任务详情页")).toBeTruthy();
    expect(screen.queryByText("同步飞书审批")).toBeNull();
    expect(screen.getByText("日报汇总")).toBeTruthy();
  });

  it("refreshes schedule jobs and run history when switching automation owner", () => {
    const refreshScheduleJobs = vi.fn(async () => []);
    const refreshExecutionRuns = vi.fn(async () => []);
    useWorkspaceStore.setState({
      refreshScheduleJobs,
      refreshExecutionRuns,
    } as any);
    renderPage([{ pathname: "/time", state: { activeView: "jobs" } }]);

    fireEvent.click(screen.getByRole("button", { name: "张三" }));

    expect(refreshScheduleJobs).toHaveBeenCalledWith({
      ownerScope: "silicon_person",
      ownerId: "sp-1",
    });
    expect(refreshExecutionRuns).toHaveBeenCalledWith({
      ownerScope: "silicon_person",
      ownerId: "sp-1",
    });
  });

  it("keeps schedule job owner filters separate across multiple assistants", () => {
    const currentState = useWorkspaceStore.getState();
    useWorkspaceStore.setState({
      siliconPersons: [
        ...(currentState.siliconPersons ?? []),
        {
          id: "sp-2",
          name: "李四",
        },
      ],
      time: {
        ...currentState.time,
        scheduleJobs: [
          ...currentState.time.scheduleJobs,
          {
            id: "job-3",
            kind: "schedule_job",
            title: "整理客户周报",
            scheduleKind: "cron",
            timezone: "Asia/Shanghai",
            ownerScope: "silicon_person",
            ownerId: "sp-2",
            status: "scheduled",
            source: "manual",
            cronExpression: "0 11 * * 1",
            executor: "silicon_person",
            nextRunAt: "2026-05-11T03:00:00.000Z",
            createdAt: "2026-05-07T00:00:00.000Z",
            updatedAt: "2026-05-07T00:00:00.000Z",
          },
        ],
      },
    } as any);
    renderPage([{ pathname: "/time", state: { activeView: "jobs" } }]);

    fireEvent.click(screen.getByRole("button", { name: "张三" }));
    expect(screen.getByText("同步飞书审批")).toBeTruthy();
    expect(screen.queryByText("整理客户周报")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "李四" }));
    expect(screen.queryByText("同步飞书审批")).toBeNull();
    expect(screen.getByText("整理客户周报")).toBeTruthy();
  });

  it("keeps unscheduled tasks visible without taking over the timeline", () => {
    renderPage();

    expect(screen.getByRole("heading", { name: "待安排任务" })).toBeTruthy();
    expect(screen.getByText("整理季度复盘素材")).toBeTruthy();
    expect(screen.getByRole("button", { name: "安排时间" })).toBeTruthy();
  });

  it("limits initial timeline and side rail rendering for large schedule datasets", () => {
    const reminders = Array.from({ length: 360 }, (_, index) => ({
      id: `perf-rem-${index}`,
      kind: "reminder" as const,
      title: `Perf reminder ${index}`,
      triggerAt: new Date(Date.UTC(2026, 4, 7, 2, index % 60, 0)).toISOString(),
      timezone: "Asia/Shanghai",
      ownerScope: "personal" as const,
      status: "scheduled" as const,
      source: "manual" as const,
      createdAt: "2026-05-07T00:00:00.000Z",
      updatedAt: "2026-05-07T00:00:00.000Z",
    }));
    const taskCommitments = Array.from({ length: 80 }, (_, index) => ({
      id: `perf-task-${index}`,
      kind: "task_commitment" as const,
      title: `Perf task ${index}`,
      timezone: "Asia/Shanghai",
      ownerScope: "personal" as const,
      priority: "medium" as const,
      status: "pending" as const,
      source: "manual" as const,
      createdAt: "2026-05-07T00:00:00.000Z",
      updatedAt: "2026-05-07T00:00:00.000Z",
    }));
    useWorkspaceStore.setState((state) => ({
      time: {
        ...state.time,
        reminders,
        taskCommitments,
        calendarEvents: [],
        scheduleJobs: [],
        executionRuns: [],
      },
    }) as any);

    const { container } = renderPage();

    expect(container.querySelectorAll(".timeline-entry-item")).toHaveLength(200);
    expect(screen.getByTestId("timeline-overflow-notice")).toBeTruthy();
    expect(container.querySelectorAll('[data-testid="schedule-resource-rail"] .compact-row')).toHaveLength(8);
    expect(screen.getByTestId("unscheduled-task-overflow")).toBeTruthy();
  });

  it("limits schedule job list rendering for large datasets", () => {
    const scheduleJobs = Array.from({ length: 360 }, (_, index) => ({
      id: `perf-job-${index}`,
      kind: "schedule_job" as const,
      title: `Perf job ${index}`,
      scheduleKind: "interval" as const,
      timezone: "Asia/Shanghai",
      ownerScope: "personal" as const,
      status: "scheduled" as const,
      source: "manual" as const,
      intervalMinutes: 30,
      executor: "assistant_prompt" as const,
      nextRunAt: new Date(Date.UTC(2026, 4, 7, 2, index % 60, 0)).toISOString(),
      createdAt: "2026-05-07T00:00:00.000Z",
      updatedAt: "2026-05-07T00:00:00.000Z",
    }));
    useWorkspaceStore.setState((state) => ({
      time: {
        ...state.time,
        calendarEvents: [],
        reminders: [],
        taskCommitments: [],
        scheduleJobs,
        executionRuns: [],
      },
    }) as any);

    const { container } = renderPage([{ pathname: "/time", state: { activeView: "jobs" } }]);

    expect(screen.getByRole("heading", { name: "定时任务" })).toBeTruthy();
    expect(container.querySelectorAll(".list-page-row--job")).toHaveLength(100);
    expect(screen.getByTestId("schedule-job-overflow")).toBeTruthy();

    fireEvent.click(screen.getAllByRole("button", { name: "编辑" })[0]);
    expect(screen.getByRole("dialog", { name: "编辑定时任务" })).toBeTruthy();
    expect(container.querySelectorAll(".list-page-row--job")).toHaveLength(100);

    fireEvent.click(screen.getByRole("button", { name: "关闭编辑" }));
    fireEvent.click(screen.getByRole("button", { name: "新建" }));
    fireEvent.click(within(screen.getByTestId("schedule-composer-modal")).getByRole("button", { name: "定时任务" }));
    expect(screen.getByRole("dialog", { name: "新建定时任务" })).toBeTruthy();
    expect(container.querySelectorAll(".list-page-row--job")).toHaveLength(100);
  }, 15000);

  it("opens timeline event details and supports edit and delete actions", async () => {
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: /查看产品例会/ }));

    const detailDialog = within(screen.getByRole("dialog", { name: "日程详情" }));
    expect(detailDialog.getByRole("heading", { name: "产品例会" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "编辑" }));
    expect(screen.getByRole("dialog", { name: "编辑日程" })).toBeTruthy();
    expect(screen.getByDisplayValue("产品例会")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "关闭编辑" }));
    fireEvent.click(screen.getByRole("button", { name: /查看产品例会/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "删除" }));
    });

    expect(updateCalendarEventMock).toHaveBeenCalledWith(expect.objectContaining({ id: "event-personal", status: "cancelled" }));
  });

  it("opens timeline reminder details and supports deleting the reminder", async () => {
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: /查看提醒：提交报销材料/ }));

    expect(screen.getByRole("dialog", { name: "提醒详情" })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "删除" }));
    });

    expect(deleteReminderMock).toHaveBeenCalledWith("rem-1");
  });
});
