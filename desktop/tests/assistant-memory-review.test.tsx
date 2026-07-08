/** @vitest-environment jsdom */

import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const navigateMock = vi.fn();
  const workspace = {
    time: {
      todayBrief: { generatedAt: "2026-06-25T08:00:00.000Z", timezone: "Asia/Shanghai", items: [] },
      reminders: [],
      taskCommitments: [],
      calendarEvents: [],
      scheduleJobs: [],
      executionRuns: [],
      availabilityPolicy: { timezone: "Asia/Shanghai", workingHours: [], quietHours: { enabled: false, start: "22:00", end: "08:00" }, notificationWindows: [], focusBlocks: [] },
      awarenessSnapshot: null,
      awarenessDeliveries: [],
    },
    siliconPersons: [{
      id: "person-1",
      name: "计划助手",
      title: "Personal Planning Assistant",
      description: "帮助用户复盘计划。",
      status: "idle",
      source: "personal",
      approvalMode: "inherit",
      currentSessionId: null,
      sessions: [],
      unreadCount: 0,
      hasUnread: false,
      needsApproval: false,
      workflowIds: [],
      assistantSelfMemory: {
        identityCore: "Name: 计划助手",
        serviceLessons: [{
          id: "lesson-1",
          title: "解释计划先讲核心判断",
          body: "用户要求先把第一部分讲明白，再展开阶段。",
          sourceIds: ["session-1"],
          evidenceIds: ["message-1"],
          trustLevel: "medium",
          status: "active",
          createdAt: "2026-06-25T08:00:00.000Z",
          updatedAt: "2026-06-25T08:00:00.000Z",
        }],
        failureLessons: [{
          id: "failure-1",
          title: "不要只考虑主聊天",
          body: "分析个人助手时必须把助手独立记忆也纳入。",
          sourceIds: ["session-2"],
          evidenceIds: ["message-2"],
          trustLevel: "high",
          status: "active",
          createdAt: "2026-06-25T09:00:00.000Z",
          updatedAt: "2026-06-25T09:00:00.000Z",
        }],
        skillDraftIds: ["skill-draft-1"],
        commitmentIds: [],
        operatingPreferences: [],
        updatedAt: "2026-06-25T09:00:00.000Z",
      },
      updatedAt: "2026-06-25T09:00:00.000Z",
    }],
    agentTasks: [],
    refreshTodayBrief: vi.fn().mockResolvedValue(undefined),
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

describe("Assistant memory review", () => {
  afterEach(() => {
    cleanup();
    mocks.navigateMock.mockReset();
    delete (window as Window & { myClawAPI?: unknown }).myClawAPI;
  });

  it("surfaces assistant self memory separately from user memory and opens the assistant studio", async () => {
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: { memory: { listCandidates: vi.fn().mockResolvedValue({ items: [] }) } },
    });

    const { default: TodayPage } = await import("../src/renderer/pages/TodayPage");
    render(<TodayPage />);

    expect(await screen.findByText("计划助手")).toBeTruthy();
    expect(screen.getByText("解释计划先讲核心判断")).toBeTruthy();
    expect(screen.getByText("不要只考虑主聊天")).toBeTruthy();
    expect(screen.getByText("服务教训 1")).toBeTruthy();
    expect(screen.getByText("失败教训 1")).toBeTruthy();
    expect(screen.getByText("Skill 草稿 1")).toBeTruthy();

    fireEvent.click(screen.getByTestId("today-assistant-memory-person-1"));
    expect(mocks.navigateMock).toHaveBeenCalledWith("/employees/person-1/studio");
  });
});
