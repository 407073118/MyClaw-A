/** @vitest-environment jsdom */

import React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Outlet } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

function mockPage(testId: string) {
  return () => React.createElement("div", { "data-testid": testId });
}

vi.mock("../src/renderer/layouts/AppShell", () => ({
  default: () => React.createElement(Outlet),
}));

vi.mock("../src/renderer/stores/workspace", () => ({
  useWorkspaceStore: (selector?: (state: unknown) => unknown) => {
    const state = {
      setActiveSiliconPersonId: vi.fn(),
    };
    return typeof selector === "function" ? selector(state) : state;
  },
}));

vi.mock("../src/renderer/pages/SetupPage", () => ({ default: mockPage("setup-route") }));
vi.mock("../src/renderer/pages/ChatPage", () => ({ default: mockPage("chat-route") }));
vi.mock("../src/renderer/pages/HubPage", () => ({ default: mockPage("hub-route") }));
vi.mock("../src/renderer/pages/ProjectsPage", () => ({ default: mockPage("projects-route") }));
vi.mock("../src/renderer/pages/ToolsPage", () => ({ default: mockPage("tools-route") }));
vi.mock("../src/renderer/pages/McpPage", () => ({ default: mockPage("mcp-route") }));
vi.mock("../src/renderer/pages/McpDetailPage", () => ({ default: mockPage("mcp-detail-route") }));
vi.mock("../src/renderer/pages/MemoryWorkspacePage", () => ({ default: mockPage("memory-route") }));
vi.mock("../src/renderer/pages/FilesWorkspacePage", () => ({ default: mockPage("files-route") }));
vi.mock("../src/renderer/pages/SkillsPage", () => ({ default: mockPage("skills-route") }));
vi.mock("../src/renderer/pages/SkillDetailPage", () => ({ default: mockPage("skill-detail-route") }));
vi.mock("../src/renderer/pages/SiliconPersonEntryPage", () => ({ default: mockPage("employees-route") }));
vi.mock("../src/renderer/pages/SiliconPersonCreatePage", () => ({ default: mockPage("employees-new-route") }));
vi.mock("../src/renderer/pages/SiliconPersonWorkspacePage", () => ({ default: mockPage("employee-studio-route") }));
vi.mock("../src/renderer/pages/WorkflowsPage", () => ({ default: mockPage("workflows-route") }));
vi.mock("../src/renderer/pages/WorkflowStudioPage", () => ({ default: mockPage("workflow-studio-route") }));
vi.mock("../src/renderer/pages/MeetingsPage", () => ({ default: mockPage("meetings-route") }));
vi.mock("../src/renderer/pages/TimeCenterPage", () => ({ default: mockPage("time-route") }));
vi.mock("../src/renderer/pages/TimeJobDetailPage", () => ({ default: mockPage("time-job-route") }));
vi.mock("../src/renderer/pages/PublishDraftPage", () => ({ default: mockPage("publish-drafts-route") }));
vi.mock("../src/renderer/pages/SettingsPage", () => ({ default: mockPage("settings-route") }));
vi.mock("../src/renderer/pages/ModelsPage", () => ({ default: mockPage("models-route") }));
vi.mock("../src/renderer/pages/ModelDetailPage", () => ({ default: mockPage("model-detail-route") }));
vi.mock("../src/renderer/pages/PersonalPromptPage", () => ({ default: mockPage("personal-prompt-route") }));

describe("personal edition routes", () => {
  afterEach(() => {
    cleanup();
  });

  it("redirects the old login URL to the chat route", async () => {
    const { AppRoutes } = await import("../src/renderer/router");

    render(
      <MemoryRouter
        initialEntries={["/login?redirect=/settings"]}
        future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
      >
        <AppRoutes />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("chat-route")).toBeTruthy();
    });
    expect(screen.queryByTestId("desktop-login-view")).toBeNull();
  });
});
