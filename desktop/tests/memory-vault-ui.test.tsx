/** @vitest-environment jsdom */

import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const mocks = vi.hoisted(() => {
  const auth = {
    isAuthenticated: true,
    session: {
      user: {
        displayName: "Tester",
      },
    },
  };

  const workspace = {
    loadBootstrap: vi.fn().mockResolvedValue(undefined),
    ready: true,
    loading: false,
    error: "",
    requiresInitialSetup: false,
    webPanel: {
      isOpen: false,
      viewPath: null,
      title: "",
      data: null,
      panelWidth: 420,
      tabs: [],
      activeTabId: null,
    },
    createWebPanelTab: vi.fn(),
    closeWebPanel: vi.fn(),
    time: {
      calendarEvents: [],
      reminders: [],
      availabilityPolicy: null,
    },
    models: [{ id: "model-1", name: "Local Model" }],
    defaultModelProfileId: "model-1",
    activeSiliconPersonId: null,
    setActiveSiliconPersonId: vi.fn(),
  };

  return { auth, workspace };
});

vi.mock("../src/renderer/components/WebPanel", () => ({
  default: () => null,
}));

vi.mock("../src/renderer/components/AgentTeamDock", () => ({
  default: () => null,
}));

vi.mock("../src/renderer/components/time/TimeAssistantCapsule", () => ({
  default: () => null,
}));

vi.mock("../src/renderer/stores/auth", () => ({
  useAuthStore: (selector?: (state: typeof mocks.auth) => unknown) =>
    (typeof selector === "function" ? selector(mocks.auth) : mocks.auth),
}));

vi.mock("../src/renderer/stores/workspace", () => ({
  useWorkspaceStore: (selector?: (state: typeof mocks.workspace) => unknown) =>
    (typeof selector === "function" ? selector(mocks.workspace) : mocks.workspace),
}));

vi.mock("../src/renderer/stores/workflow-runs", () => ({
  useWorkflowRunsStore: Object.assign(
    () => ({}),
    { getState: () => ({ handleStreamEvent: vi.fn() }) },
  ),
}));

describe("memory vault UI wiring", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: {
        platform: "win32",
        onWorkflowStream: vi.fn(),
      },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("moves memory and files behind the resources navigation item", async () => {
    const { default: AppShell } = await import("../src/renderer/layouts/AppShell");
    render(
      <MemoryRouter initialEntries={["/memory"]}>
        <Routes>
          <Route path="/" element={<AppShell />}>
            <Route path="memory" element={<div data-testid="memory-route" />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    const resources = screen.getByTestId("nav-resources");

    expect(resources.textContent).toContain("资源库");
    expect(resources.getAttribute("href")).toBe("/resources");
    expect(screen.queryByTestId("nav-memory")).toBeNull();
    expect(screen.queryByTestId("nav-files")).toBeNull();
  });

  it("labels the title bar as memory vault on /memory", async () => {
    const { default: TitleBar } = await import("../src/renderer/components/TitleBar");
    render(
      <MemoryRouter initialEntries={["/memory"]}>
        <TitleBar />
      </MemoryRouter>,
    );

    expect(screen.getByText("记忆库")).toBeTruthy();
  });
});
