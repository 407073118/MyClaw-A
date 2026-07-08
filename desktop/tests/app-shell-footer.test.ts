// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const mocks = vi.hoisted(() => {
  const auth = {
    isAuthenticated: true,
    session: {
      user: {
        displayName: "1",
        account: "tester@example.com",
        avatarDataUrl: null,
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
    models: [{ id: "qwen-plus", name: "Qwen 3.5 Plus" }],
    defaultModelProfileId: "qwen-plus",
    activeSiliconPersonId: null,
    setActiveSiliconPersonId: vi.fn(),
    personalPrompt: {
      prompt: "我是黑盒测试。",
      summary: "",
      tags: [],
      updatedAt: null,
    },
  };

  return {
    auth,
    workspace,
  };
});

vi.mock("../src/renderer/components/TitleBar", () => ({
  default: () => React.createElement("div", { "data-testid": "mock-title-bar" }),
}));

vi.mock("../src/renderer/components/WebPanel", () => ({
  default: () => null,
}));

vi.mock("../src/renderer/components/SiliconRail", () => ({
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

describe("AppShell footer status", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (globalThis as any).window ??= {};
    (window as any).myClawAPI ??= {};
    (window as any).myClawAPI.onWorkflowStream ??= vi.fn();
  });

  afterEach(() => {
    cleanup();
    mocks.auth.session.user.avatarDataUrl = null;
  });

  it("does not render the always-on glowing model dot once the workspace is ready", async () => {
    const { default: AppShell } = await import("../src/renderer/layouts/AppShell");
    render(
      React.createElement(
        MemoryRouter,
        { initialEntries: ["/me/prompt"] },
        React.createElement(
          Routes,
          undefined,
          React.createElement(
            Route,
            { path: "/", element: React.createElement(AppShell) },
            React.createElement(Route, {
              path: "me/prompt",
              element: React.createElement("div", { "data-testid": "prompt-route" }),
            }),
          ),
        ),
      ),
    );

    const modelRow = screen.getByText("Qwen 3.5 Plus").closest(".user-model");

    expect(modelRow).not.toBeNull();
    expect(modelRow?.querySelector(".model-dot")).toBeNull();
  });

  it("keeps personal prompt and logout out of the sidebar footer", async () => {
    const { default: AppShell } = await import("../src/renderer/layouts/AppShell");
    render(
      React.createElement(
        MemoryRouter,
        { initialEntries: ["/chat"] },
        React.createElement(
          Routes,
          undefined,
          React.createElement(
            Route,
            { path: "/", element: React.createElement(AppShell) },
            React.createElement(Route, {
              path: "chat",
              element: React.createElement("div", { "data-testid": "chat-route" }),
            }),
          ),
        ),
      ),
    );

    expect(screen.queryByTestId("nav-personal-prompt")).toBeNull();
    expect(screen.queryByTestId("auth-logout")).toBeNull();
    expect(screen.getByTestId("nav-settings").closest(".app-nav")).not.toBeNull();
    expect(screen.queryByRole("link", { name: "打开设置" })).toBeNull();
  });

  it("renders the personal assistant navigation in the requested order", async () => {
    const { default: AppShell } = await import("../src/renderer/layouts/AppShell");
    render(
      React.createElement(
        MemoryRouter,
        { initialEntries: ["/chat"] },
        React.createElement(
          Routes,
          undefined,
          React.createElement(
            Route,
            { path: "/", element: React.createElement(AppShell) },
            React.createElement(Route, {
              path: "chat",
              element: React.createElement("div", { "data-testid": "chat-route" }),
            }),
          ),
        ),
      ),
    );

    const nav = screen.getByTestId("app-nav");
    const links = within(nav).getAllByRole("link");
    const visibleLabels = links.map((item) => item.textContent?.trim());

    expect(links).toHaveLength(6);
    expect(visibleLabels).toEqual(["对话", "今日", "日程", "助手", "资源库", "设置"]);
    expect(screen.getByTestId("nav-chat").getAttribute("href")).toBe("/chat");
    expect(screen.getByTestId("nav-today").getAttribute("href")).toBe("/today");
    expect(screen.getByTestId("nav-time").getAttribute("href")).toBe("/time");
    expect(screen.getByTestId("nav-employees").getAttribute("href")).toBe("/employees");
    expect(screen.getByTestId("nav-resources").getAttribute("href")).toBe("/resources");
    expect(screen.getByTestId("nav-settings").getAttribute("href")).toBe("/settings");
    expect(screen.queryByTestId("nav-hub")).toBeNull();
    expect(screen.queryByTestId("nav-projects")).toBeNull();
    expect(screen.queryByTestId("nav-tools")).toBeNull();
    expect(screen.queryByTestId("nav-mcp")).toBeNull();
    expect(screen.queryByTestId("nav-skills")).toBeNull();
    expect(screen.queryByTestId("nav-workflows")).toBeNull();
    expect(screen.queryByTestId("nav-meetings")).toBeNull();
    expect(screen.queryByTestId("nav-memory")).toBeNull();
    expect(screen.queryByTestId("nav-files")).toBeNull();
  });

  it("renders the saved personal avatar in the sidebar footer", async () => {
    mocks.auth.session.user.avatarDataUrl = "data:image/png;base64,QUJD";

    const { default: AppShell } = await import("../src/renderer/layouts/AppShell");
    render(
      React.createElement(
        MemoryRouter,
        { initialEntries: ["/chat"] },
        React.createElement(
          Routes,
          undefined,
          React.createElement(
            Route,
            { path: "/", element: React.createElement(AppShell) },
            React.createElement(Route, {
              path: "chat",
              element: React.createElement("div", { "data-testid": "chat-route" }),
            }),
          ),
        ),
      ),
    );

    const avatar = screen.getByTestId("app-shell-user-avatar");
    expect(avatar.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,QUJD");
  });
});
