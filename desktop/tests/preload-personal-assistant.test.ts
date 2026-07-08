import { beforeEach, describe, expect, it, vi } from "vitest";

const electronMocks = vi.hoisted(() => ({
  exposeInMainWorld: vi.fn(),
  invoke: vi.fn(),
  on: vi.fn(),
  removeListener: vi.fn(),
  send: vi.fn(),
  setZoomFactor: vi.fn(),
}));

vi.mock("electron", () => ({
  contextBridge: {
    exposeInMainWorld: electronMocks.exposeInMainWorld,
  },
  ipcRenderer: {
    invoke: electronMocks.invoke,
    on: electronMocks.on,
    removeListener: electronMocks.removeListener,
    send: electronMocks.send,
  },
  webFrame: {
    setZoomFactor: electronMocks.setZoomFactor,
  },
}));

/** 加载 preload 暴露的个人助手 API，验证 renderer 不直接拼 IPC channel。 */
async function loadExposedApi() {
  await import("../src/preload/index");
  const exposed = electronMocks.exposeInMainWorld.mock.calls.find(([name]) => name === "myClawAPI")?.[1];
  if (!exposed) {
    throw new Error("未暴露 myClawAPI");
  }
  return exposed as {
    personalAssistant?: {
      getTodayAggregate: () => Promise<unknown>;
      updateActionState: (input: Record<string, unknown>) => Promise<unknown>;
      clearActionState: (input: Record<string, unknown>) => Promise<unknown>;
    };
  };
}

describe("preload personal assistant bridge", () => {
  beforeEach(() => {
    vi.resetModules();
    electronMocks.exposeInMainWorld.mockClear();
    electronMocks.invoke.mockReset();
    electronMocks.on.mockClear();
    electronMocks.removeListener.mockClear();
    electronMocks.send.mockClear();
    electronMocks.setZoomFactor.mockClear();
  });

  it("exposes the Today aggregate bridge through a typed personalAssistant namespace", async () => {
    electronMocks.invoke.mockResolvedValueOnce({ aggregate: { actionItems: [] } });

    const api = await loadExposedApi();
    expect(api.personalAssistant?.getTodayAggregate, "personalAssistant.getTodayAggregate 应该暴露给 renderer").toBeTypeOf("function");

    await expect(api.personalAssistant!.getTodayAggregate()).resolves.toEqual({ aggregate: { actionItems: [] } });
    expect(electronMocks.invoke).toHaveBeenCalledWith("personal-assistant:get-today-aggregate");
  });

  it("exposes the action state update bridge through the personalAssistant namespace", async () => {
    electronMocks.invoke.mockResolvedValueOnce({ item: { actionItemId: "agent-task:agent-task-1", status: "dismissed" } });

    const api = await loadExposedApi();
    expect(api.personalAssistant?.updateActionState, "personalAssistant.updateActionState 应该暴露给 renderer").toBeTypeOf("function");
    const input = {
      actionItemId: "agent-task:agent-task-1",
      sourceKind: "agent_task",
      sourceId: "agent-task-1",
      status: "dismissed",
    };

    await expect(api.personalAssistant!.updateActionState(input)).resolves.toEqual({
      item: { actionItemId: "agent-task:agent-task-1", status: "dismissed" },
    });
    expect(electronMocks.invoke).toHaveBeenCalledWith("personal-assistant:update-action-state", input);
  });

  it("exposes the action state clear bridge through the personalAssistant namespace", async () => {
    electronMocks.invoke.mockResolvedValueOnce({ removed: true });

    const api = await loadExposedApi();
    expect(api.personalAssistant?.clearActionState, "personalAssistant.clearActionState 应该暴露给 renderer").toBeTypeOf("function");
    const input = {
      actionItemId: "today:brief-recurring-job",
      occurrenceKey: "2026-06-26",
    };

    await expect(api.personalAssistant!.clearActionState(input)).resolves.toEqual({ removed: true });
    expect(electronMocks.invoke).toHaveBeenCalledWith("personal-assistant:clear-action-state", input);
  });
});
