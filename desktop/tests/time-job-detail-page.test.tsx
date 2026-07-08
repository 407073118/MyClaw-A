// @vitest-environment jsdom

import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import TimeJobDetailPage from "../src/renderer/pages/TimeJobDetailPage";
import { useWorkspaceStore } from "../src/renderer/stores/workspace";

function LocationProbe() {
  const location = useLocation();
  return (
    <output data-testid="location-probe">
      {location.pathname}
      {location.search}
    </output>
  );
}

function LocationStateProbe() {
  const location = useLocation();
  return <output data-testid="location-state-probe">{JSON.stringify(location.state ?? null)}</output>;
}

describe("TimeJobDetailPage", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      time: {
        calendarEvents: [],
        taskCommitments: [],
        reminders: [],
        scheduleJobs: [
          {
            id: "job-1",
            kind: "schedule_job",
            title: "日报汇总",
            scheduleKind: "once",
            timezone: "Asia/Shanghai",
            ownerScope: "personal",
            status: "scheduled",
            source: "manual",
            startsAt: "2026-05-07T12:00:00.000Z",
            executor: "assistant_prompt",
            retryPolicy: { enabled: true, maxRetries: 2, delayMinutes: 10 },
            retryState: { retryCount: 1, firstFailedAt: "2026-05-07T11:30:00.000Z", lastError: "模型暂时不可用" },
            wakePolicy: { mode: "catch_up" },
            nextRunAt: "2026-05-07T12:00:00.000Z",
            createdAt: "2026-05-07T00:00:00.000Z",
            updatedAt: "2026-05-07T00:00:00.000Z",
          },
        ],
        executionRuns: [
          {
            id: "run-1",
            jobId: "job-1",
            status: "succeeded",
            startedAt: "2026-05-07T12:00:00.000Z",
            finishedAt: "2026-05-07T12:01:00.000Z",
            sessionId: "session-1",
            outputSummary: "今天的自动日报执行结果：完成了销售线索汇总，并标记了 3 个高优先级跟进项。",
          },
        ],
        availabilityPolicy: null,
        todayBrief: null,
      },
      refreshExecutionRuns: vi.fn(async () => []),
    } as any);
  });

  afterEach(() => {
    cleanup();
  });

  it("shows a run result when clicking a trigger card and keeps chat behind a dedicated button", async () => {
    render(
      <MemoryRouter initialEntries={["/time/jobs/job-1"]}>
        <Routes>
          <Route path="/time/jobs/:id" element={<><TimeJobDetailPage /><LocationProbe /></>} />
          <Route path="/chat" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(useWorkspaceStore.getState().refreshExecutionRuns).toHaveBeenCalledWith({
        ownerScope: "personal",
      });
    });

    expect(screen.queryByRole("heading", { name: "本次执行结果" })).toBeNull();
    expect(screen.getByText("失败后 10 分钟重试，最多 2 次")).toBeTruthy();
    expect(screen.getByText("当前重试 1/2")).toBeTruthy();
    expect(screen.getByText(/首次失败/)).toBeTruthy();
    expect(screen.getByText("最近失败：模型暂时不可用")).toBeTruthy();
    expect(screen.getByText("恢复后补跑错过触发")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "查看本次触发结果" }));

    expect(screen.getByRole("heading", { name: "本次执行结果" })).toBeTruthy();
    expect(within(screen.getByLabelText("本次执行结果")).getByText(/销售线索汇总/)).toBeTruthy();
    expect(screen.getByTestId("location-probe").textContent).toBe("/time/jobs/job-1");

    fireEvent.click(screen.getByRole("button", { name: "打开聊天" }));

    expect(screen.getByTestId("location-probe").textContent).toBe("/chat?sessionId=session-1");
  });

  it("refreshes assistant job runs with the assistant owner filter", async () => {
    useWorkspaceStore.setState({
      time: {
        ...useWorkspaceStore.getState().time,
        scheduleJobs: [
          {
            id: "job-assistant",
            kind: "schedule_job",
            title: "助手巡检",
            scheduleKind: "interval",
            timezone: "Asia/Shanghai",
            ownerScope: "silicon_person",
            ownerId: "sp-1",
            status: "scheduled",
            source: "manual",
            executor: "silicon_person",
            executorTargetId: "sp-1",
            intervalMinutes: 60,
            createdAt: "2026-05-07T00:00:00.000Z",
            updatedAt: "2026-05-07T00:00:00.000Z",
          },
        ],
        executionRuns: [
          {
            id: "run-assistant",
            jobId: "job-assistant",
            status: "failed",
            startedAt: "2026-05-07T12:00:00.000Z",
            finishedAt: "2026-05-07T12:01:00.000Z",
            errorMessage: "工具超时",
          },
          {
            id: "run-other-owner",
            jobId: "job-personal",
            status: "succeeded",
            startedAt: "2026-05-07T12:30:00.000Z",
            finishedAt: "2026-05-07T12:31:00.000Z",
          },
        ],
      },
    } as any);

    render(
      <MemoryRouter initialEntries={["/time/jobs/job-assistant"]}>
        <Routes>
          <Route path="/time/jobs/:id" element={<TimeJobDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(useWorkspaceStore.getState().refreshExecutionRuns).toHaveBeenCalledWith({
        ownerScope: "silicon_person",
        ownerId: "sp-1",
      });
    });
    expect(screen.getByText("助手巡检")).toBeTruthy();
    expect(screen.getByText("失败")).toBeTruthy();
    expect(screen.queryByText("run-other-owner")).toBeNull();
  });

  it("explains default failure-budget pauses on the detail page", async () => {
    const updateScheduleJob = vi.fn(async (job) => job);
    useWorkspaceStore.setState({
      time: {
        ...useWorkspaceStore.getState().time,
        scheduleJobs: [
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
        ],
        executionRuns: [],
      },
      updateScheduleJob,
    } as any);

    render(
      <MemoryRouter initialEntries={["/time/jobs/job-default-paused"]}>
        <Routes>
          <Route path="/time/jobs/:id" element={<><TimeJobDetailPage /><LocationProbe /></>} />
          <Route path="/time" element={<><LocationProbe /><LocationStateProbe /></>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText("连续失败 3/3，已自动暂停")).toBeTruthy();
    expect(screen.getByText("最近失败：模型配置缺失")).toBeTruthy();
    expect(screen.getByText("任务已因连续失败自动暂停。请先检查模型配置、权限、网络和最近失败原因，再恢复运行。")).toBeTruthy();
    expect(within(screen.getByLabelText("失败恢复操作")).queryByRole("button", { name: "查看最近一次失败" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "恢复任务" }));

    await waitFor(() => {
      expect(updateScheduleJob).toHaveBeenCalledWith(expect.objectContaining({
        id: "job-default-paused",
        status: "scheduled",
      }));
    });
    expect(screen.getByText("已解除暂停，后续将按当前配置继续执行。")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "检查配置" }));

    expect(screen.getByTestId("location-probe").textContent).toBe("/time");
    expect(screen.getByTestId("location-state-probe").textContent).toContain("\"editJobId\":\"job-default-paused\"");
  });

  it("opens the latest failed run from the default failure pause recovery actions", () => {
    useWorkspaceStore.setState({
      time: {
        ...useWorkspaceStore.getState().time,
        scheduleJobs: [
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
        ],
        executionRuns: [
          {
            id: "run-old-failure",
            jobId: "job-default-paused",
            status: "failed",
            startedAt: "2026-05-07T10:00:00.000Z",
            finishedAt: "2026-05-07T10:01:00.000Z",
            errorMessage: "旧的权限错误",
          },
          {
            id: "run-success",
            jobId: "job-default-paused",
            status: "succeeded",
            startedAt: "2026-05-07T13:00:00.000Z",
            finishedAt: "2026-05-07T13:01:00.000Z",
            outputSummary: "短暂恢复过一次",
          },
          {
            id: "run-latest-failure",
            jobId: "job-default-paused",
            status: "failed",
            startedAt: "2026-05-07T12:00:00.000Z",
            finishedAt: "2026-05-07T12:01:00.000Z",
            errorMessage: "最新失败：模型配置缺失",
          },
        ],
      },
    } as any);

    render(
      <MemoryRouter initialEntries={["/time/jobs/job-default-paused"]}>
        <Routes>
          <Route path="/time/jobs/:id" element={<TimeJobDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.queryByRole("heading", { name: "本次执行结果" })).toBeNull();

    const recoveryActions = within(screen.getByLabelText("失败恢复操作"));
    fireEvent.click(recoveryActions.getByRole("button", { name: "查看最近一次失败" }));

    const resultPanel = within(screen.getByLabelText("本次执行结果"));
    expect(resultPanel.getByText("最新失败：模型配置缺失")).toBeTruthy();
    expect(resultPanel.queryByText("旧的权限错误")).toBeNull();
    expect(recoveryActions.queryByRole("button", { name: "查看最近一次失败" })).toBeNull();
  });
});
