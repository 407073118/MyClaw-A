import { beforeEach, describe, expect, it, vi } from "vitest";

const handleMock = vi.fn();

vi.mock("electron", () => ({
  ipcMain: {
    handle: handleMock,
  },
}));

function findHandler(channel: string) {
  const matched = handleMock.mock.calls.find(([registeredChannel]) => registeredChannel === channel);
  if (!matched) {
    throw new Error(`handler not found: ${channel}`);
  }
  return matched[1] as (...args: unknown[]) => Promise<unknown>;
}

describe("personal assistant IPC", () => {
  beforeEach(() => {
    handleMock.mockClear();
  });

  it("returns the Today aggregate from the main-process personal assistant service", async () => {
    const aggregate = {
      generatedAt: "2026-06-26T08:30:00.000Z",
      timezone: "Asia/Shanghai",
      actionItems: [{
        id: "learning-candidate:candidate-1",
        sourceKind: "learning_candidate",
        sourceId: "candidate-1",
        priority: "low",
        title: "以后先讲核心判断",
        nextAction: { kind: "open_route", route: "/learning-inbox" },
        evidenceIds: ["message-1"],
        createdAt: "2026-06-26T08:10:00.000Z",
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
    };
    const getTodayAggregate = vi.fn(async () => aggregate);
    const module = await import("../src/main/ipc/personal-assistant").catch(() => null);
    expect(module, "personal assistant IPC 模块应该存在").not.toBeNull();

    module!.registerPersonalAssistantHandlers({
      services: {
        personalAssistantAggregate: { getTodayAggregate },
      },
    } as any);

    const handler = findHandler("personal-assistant:get-today-aggregate");
    const payload = await handler(null);

    expect(getTodayAggregate).toHaveBeenCalledTimes(1);
    expect(payload).toEqual({ aggregate });
  });

  it("updates action item state through the main-process personal assistant state service", async () => {
    const updated = {
      actionItemId: "agent-task:agent-task-1",
      sourceKind: "agent_task",
      sourceId: "agent-task-1",
      status: "dismissed",
      updatedAt: "2026-06-26T08:45:00.000Z",
    };
    const updateActionState = vi.fn(async () => updated);
    const module = await import("../src/main/ipc/personal-assistant").catch(() => null);
    expect(module, "personal assistant IPC 模块应该存在").not.toBeNull();

    module!.registerPersonalAssistantHandlers({
      services: {
        personalAssistantAggregate: { getTodayAggregate: vi.fn() },
        personalAssistantActionState: { updateActionState },
      },
    } as any);

    const handler = findHandler("personal-assistant:update-action-state");
    const input = {
      actionItemId: "agent-task:agent-task-1",
      sourceKind: "agent_task",
      sourceId: "agent-task-1",
      status: "dismissed",
    };
    const payload = await handler(null, input);

    expect(updateActionState).toHaveBeenCalledWith(input);
    expect(payload).toEqual({ item: updated });
  });

  it("clears action item state through the main-process personal assistant state service", async () => {
    const clearActionState = vi.fn(async () => ({ removed: true }));
    const module = await import("../src/main/ipc/personal-assistant").catch(() => null);
    expect(module, "personal assistant IPC 模块应该存在").not.toBeNull();

    module!.registerPersonalAssistantHandlers({
      services: {
        personalAssistantAggregate: { getTodayAggregate: vi.fn() },
        personalAssistantActionState: { clearActionState },
      },
    } as any);

    const handler = findHandler("personal-assistant:clear-action-state");
    const input = {
      actionItemId: "today:brief-recurring-job",
      occurrenceKey: "2026-06-26",
    };
    const payload = await handler(null, input);

    expect(clearActionState).toHaveBeenCalledWith(input);
    expect(payload).toEqual({ removed: true });
  });
});
