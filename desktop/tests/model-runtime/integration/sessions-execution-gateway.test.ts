import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ipcHandleRegistry = new Map<string, (...args: unknown[]) => unknown>();
const gatewayExecuteMock = vi.fn();
const {
  loadTurnOutcomeMock,
  updateTurnOutcomeMock,
  backgroundRetrieveMock,
  backgroundCancelMock,
  createExecutionGatewayMock,
  resolveTurnCapabilitySurfaceMock,
  createComputerActionHarnessMock,
  resolveSessionRuntimeIntentMock,
  resolveModelCapabilityMock,
  buildExecutionPlanMock,
  isOutsideWorkspaceMock,
} = vi.hoisted(() => ({
  loadTurnOutcomeMock: vi.fn(),
  updateTurnOutcomeMock: vi.fn(() => Promise.resolve()),
  backgroundRetrieveMock: vi.fn(),
  backgroundCancelMock: vi.fn(),
  createExecutionGatewayMock: vi.fn(),
  resolveTurnCapabilitySurfaceMock: vi.fn(),
  createComputerActionHarnessMock: vi.fn(),
  resolveSessionRuntimeIntentMock: vi.fn(),
  resolveModelCapabilityMock: vi.fn(),
  buildExecutionPlanMock: vi.fn(),
  isOutsideWorkspaceMock: vi.fn(() => false),
}));

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => ipcHandleRegistry.set(channel, handler)) },
  webContents: { getAllWebContents: () => [] },
}));

vi.mock("../../../src/main/services/model-runtime/execution-gateway", () => ({
  createExecutionGateway: createExecutionGatewayMock,
  resolveTurnCapabilitySurface: resolveTurnCapabilitySurfaceMock,
}));
vi.mock("../../../src/main/services/model-runtime/computer-action-harness", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/main/services/model-runtime/computer-action-harness")>();
  return {
    ...actual,
    createComputerActionHarness: createComputerActionHarnessMock,
  };
});
vi.mock("../../../src/main/services/model-runtime/background-task-manager", () => ({
  createBackgroundTaskManager: () => ({
    retrieve: backgroundRetrieveMock,
    cancel: backgroundCancelMock,
  }),
}));

vi.mock("../../../src/main/services/context-assembler", () => ({ assembleContext: vi.fn(() => ({ messages: [{ role: "user", content: "hello" }], budgetUsed: 1, wasCompacted: false, compactionReason: null, removedCount: 0, maskedToolOutputCount: 0, shouldSuggestNewChat: false })) }));
vi.mock("../../../src/main/services/model-capability-resolver", () => ({ resolveModelCapability: resolveModelCapabilityMock }));
vi.mock("../../../src/main/services/reasoning-runtime", () => ({
  resolveSessionRuntimeIntent: resolveSessionRuntimeIntentMock,
  buildExecutionPlan: buildExecutionPlanMock,
}));
vi.mock("../../../src/main/services/state-persistence", () => ({
  saveSession: vi.fn(),
  saveSettings: vi.fn(() => Promise.resolve()),
  saveSiliconPerson: vi.fn(),
  saveWorkflowRun: vi.fn(),
  deleteWorkflowRunFile: vi.fn(),
  deleteSessionFiles: vi.fn(),
}));
vi.mock("../../../src/main/services/model-runtime/turn-outcome-store", () => ({
  updateTurnOutcome: updateTurnOutcomeMock,
  loadTurnOutcome: loadTurnOutcomeMock,
}));
vi.mock("../../../src/main/services/tool-schemas", () => ({
  buildToolSchemas: vi.fn(() => []),
  // 测试默认不暴露 MCP 工具，返回空映射即可覆盖 session 路由依赖。
  buildMcpFunctionNameMap: vi.fn(() => new Map()),
  functionNameToToolId: vi.fn((name: string) => name),
  buildToolLabel: vi.fn((name: string) => name),
}));
vi.mock("../../../src/main/services/builtin-tool-executor", () => ({ BuiltinToolExecutor: class {
  setSkills() {}
  setAllowExternalPaths() {}
  setPathPolicy() {}
  setPathAudit() {}
  setFileActionHandlers() {}
  setDocCacheRoot() {}
  // 测试里默认让内置工具执行成功，聚焦运行时审批流。
  async execute() { return { success: true, output: "ok" }; }
  getBrowserService() {
    return {};
  }
  async shutdown() {}
  isOutsideWorkspace(base: string, targetPath: string) { return isOutsideWorkspaceMock(base, targetPath); }
} }));

import { registerSessionHandlers } from "../../../src/main/ipc/sessions";
import { MemoryVaultService } from "../../../src/main/services/memory-vault/service";
import { makeProfile } from "../contracts/test-helpers";

const tempDirs: string[] = [];
const memoryVaultServices: MemoryVaultService[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "myclaw-session-memory-"));
  tempDirs.push(dir);
  return dir;
}

function makePersonalPromptCtx(services: Record<string, unknown> = {}, sessionOverrides: Record<string, unknown> = {}): any {
  return {
    runtime: { myClawRootPath: "/tmp", skillsRootPath: "/tmp/skills", sessionsRootPath: "/tmp/sessions", paths: { myClawDir: "/tmp" } },
    state: {
      models: [makeProfile()],
      sessions: [{
        id: "session-1",
        title: "Test",
        modelProfileId: "profile-1",
        attachedDirectory: null,
        createdAt: "2026-04-10T00:00:00.000Z",
        messages: [],
        ...sessionOverrides,
      }],
      siliconPersons: [],
      skills: [],
      workflowDefinitions: {},
      workflowRuns: [],
      activeWorkflowRuns: new Map(),
      activeSessionRuns: new Map(),
      getDefaultModelProfileId: () => "profile-1",
      setDefaultModelProfileId: () => {},
      getWorkflows: () => [],
      getApprovals: () => ({ mode: "auto-read-only", autoApproveReadOnly: true, autoApproveSkills: true, alwaysAllowedTools: [] }),
      getApprovalRequests: () => [],
      setApprovalRequests: () => {},
      getPersonalPromptProfile: () => ({
        prompt: "我是测试工程师，主要负责黑盒测试和回归测试，希望你优先帮我整理测试思路。",
        summary: "测试工程师，负责黑盒测试和回归测试，偏好先整理测试思路。",
        tags: ["测试", "黑盒测试", "回归测试"],
        updatedAt: "2026-04-04T14:00:00.000Z",
      }),
      setPersonalPromptProfile: () => {},
    },
    services: {
      refreshSkills: async () => [],
      listMcpServers: () => [],
      mcpManager: null,
      appUpdater: { getSnapshot: () => ({ status: "idle" }) },
      ...services,
    },
    tools: { resolveBuiltinTools: () => [], resolveMcpTools: () => [] },
  };
}

describe("sessions execution gateway", () => {
  afterEach(() => {
    for (const service of memoryVaultServices.splice(0)) {
      service.close();
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  beforeEach(() => {
    ipcHandleRegistry.clear();
    gatewayExecuteMock.mockReset();
    loadTurnOutcomeMock.mockReset();
    updateTurnOutcomeMock.mockReset();
    backgroundRetrieveMock.mockReset();
    backgroundCancelMock.mockReset();
    createExecutionGatewayMock.mockReset();
    resolveTurnCapabilitySurfaceMock.mockReset();
    createComputerActionHarnessMock.mockReset();
    resolveSessionRuntimeIntentMock.mockReset();
    resolveModelCapabilityMock.mockReset();
    buildExecutionPlanMock.mockReset();
    isOutsideWorkspaceMock.mockReset();
    isOutsideWorkspaceMock.mockReturnValue(false);
    createExecutionGatewayMock.mockImplementation(() => ({ executeTurn: gatewayExecuteMock }));
    resolveTurnCapabilitySurfaceMock.mockImplementation((input?: { toolSpecs?: Array<{ name: string }> }) => ({
      runtimeClock: {
        timeZone: "Asia/Shanghai",
        currentDate: "2026-06-26",
        currentTime: "09:30:00",
        generatedAt: "2026-06-26T01:30:00.000Z",
        relativeDateInstruction: "Treat user phrases like today, 今日, 今天, latest, current, 实时 as referring to this runtime date unless the user gives a different date.",
      },
      callableTools: (input?.toolSpecs ?? []).map((tool) => ({ name: tool.name, source: "managed-local", invocation: "function" })),
      providerCapabilities: [],
      realtimeRetrieval: {
        available: false,
        source: "none",
        preferredToolName: null,
        toolNames: [],
        reason: "no_realtime_retrieval_capability",
      },
    }));
    createComputerActionHarnessMock.mockImplementation((options: any) => ({ ...options }));
    resolveModelCapabilityMock.mockReturnValue({
      effective: { supportsReasoning: true, source: "registry" },
      planningCapability: { supportsReasoning: true, source: "registry" },
    });
    resolveSessionRuntimeIntentMock.mockImplementation((sessionLike?: { runtimeIntent?: Record<string, unknown> | null }) => {
      const runtimeIntent = sessionLike?.runtimeIntent ?? {};
      return {
        reasoningMode: "auto",
        reasoningEffort: (runtimeIntent as { reasoningEffort?: string }).reasoningEffort ?? "medium",
        adapterHint: "auto",
        replayPolicy: "content-only",
        workflowMode: (runtimeIntent as { workflowMode?: string }).workflowMode ?? "default",
        planModeEnabled: (runtimeIntent as { planModeEnabled?: boolean }).planModeEnabled ?? false,
        reasoningEnabled: (runtimeIntent as { reasoningEnabled?: boolean }).reasoningEnabled,
        toolStrategy: (runtimeIntent as { toolStrategy?: string }).toolStrategy,
        memoryContextEnabled: (runtimeIntent as { memoryContextEnabled?: boolean }).memoryContextEnabled,
        memoryCompilationPolicy: (runtimeIntent as { memoryCompilationPolicy?: Record<string, unknown> }).memoryCompilationPolicy,
      };
    });
    buildExecutionPlanMock.mockImplementation((input?: {
      session?: { runtimeIntent?: Record<string, unknown> | null } | null;
      intent?: Record<string, unknown> | null;
    }) => {
      const runtimeIntent = input?.session?.runtimeIntent ?? input?.intent ?? {};
      return {
        runtimeVersion: 1,
        adapterId: "openai-compatible",
        adapterSelectionSource: "profile",
        reasoningMode: "auto",
        reasoningEffort: (runtimeIntent as { reasoningEffort?: string }).reasoningEffort ?? "medium",
        replayPolicy: "content-only",
        fallbackAdapterIds: [],
        planSource: "profile",
        degradationReason: null,
      };
    });
    gatewayExecuteMock.mockResolvedValue({
      content: "assistant reply",
      toolCalls: [],
      finishReason: "stop",
      plan: { providerFamily: "generic-openai-compatible" },
      outcome: { id: "outcome-1" },
    });
  });

  it("routes session model turns through the shared execution gateway", async () => {
    const ctx: any = {
      runtime: { myClawRootPath: "/tmp", skillsRootPath: "/tmp/skills", sessionsRootPath: "/tmp/sessions", paths: { myClawDir: "/tmp" } },
      state: {
        models: [makeProfile()],
        sessions: [{ id: "session-1", title: "Test", modelProfileId: "profile-1", attachedDirectory: null, createdAt: "2026-04-10T00:00:00.000Z", messages: [] }],
        siliconPersons: [], skills: [], workflowDefinitions: {}, workflowRuns: [], activeWorkflowRuns: new Map(), activeSessionRuns: new Map(),
        getDefaultModelProfileId: () => "profile-1", setDefaultModelProfileId: () => {}, getWorkflows: () => [],
        getApprovals: () => ({ mode: "auto-read-only", autoApproveReadOnly: true, autoApproveSkills: true, alwaysAllowedTools: [] }),
        getApprovalRequests: () => [], setApprovalRequests: () => {},
        getPersonalPromptProfile: () => ({ prompt: "", summary: "", tags: [], updatedAt: null }), setPersonalPromptProfile: () => {},
      },
      services: { refreshSkills: async () => [], listMcpServers: () => [], mcpManager: null, appUpdater: { getSnapshot: () => ({ status: "idle" }) } },
      tools: { resolveBuiltinTools: () => [], resolveMcpTools: () => [] },
    };

    registerSessionHandlers(ctx);
    const handler = ipcHandleRegistry.get("session:send-message");
    await handler?.({}, "session-1", { content: "hello", attachedDirectory: null });

    expect(gatewayExecuteMock).toHaveBeenCalledWith(expect.objectContaining({
      mode: "canonical",
      plan: expect.objectContaining({
        providerFamily: "generic-openai-compatible",
        protocolTarget: "openai-chat-compatible",
      }),
      content: expect.objectContaining({
        systemSections: expect.any(Array),
      }),
      toolSpecs: [],
    }));
  });

  it("injects gateway-resolved web_search availability into session prompts", async () => {
    resolveTurnCapabilitySurfaceMock.mockReturnValueOnce({
      runtimeClock: {
        timeZone: "Asia/Shanghai",
        currentDate: "2026-06-26",
        currentTime: "09:30:00",
        generatedAt: "2026-06-26T01:30:00.000Z",
        relativeDateInstruction: "Treat user phrases like today, 今日, 今天, latest, current, 实时 as referring to this runtime date unless the user gives a different date.",
      },
      callableTools: [],
      providerCapabilities: [{
        name: "web_search",
        capabilityId: "search",
        providerFamily: "qwen-native",
        protocolTarget: "openai-chat-compatible",
        nativeToolName: "enable_search",
        invocation: "request-flag",
      }],
      realtimeRetrieval: {
        available: true,
        source: "provider-native",
        preferredToolName: "web_search",
        toolNames: ["web_search"],
        reason: "native_web_search_available",
      },
    });
    const ctx: any = {
      runtime: { myClawRootPath: "/tmp", skillsRootPath: "/tmp/skills", sessionsRootPath: "/tmp/sessions", paths: { myClawDir: "/tmp" } },
      state: {
        models: [makeProfile()],
        sessions: [{ id: "session-1", title: "Test", modelProfileId: "profile-1", attachedDirectory: null, createdAt: "2026-04-10T00:00:00.000Z", messages: [] }],
        siliconPersons: [], skills: [], workflowDefinitions: {}, workflowRuns: [], activeWorkflowRuns: new Map(), activeSessionRuns: new Map(),
        getDefaultModelProfileId: () => "profile-1", setDefaultModelProfileId: () => {}, getWorkflows: () => [],
        getApprovals: () => ({ mode: "auto-read-only", autoApproveReadOnly: true, autoApproveSkills: true, alwaysAllowedTools: [] }),
        getApprovalRequests: () => [], setApprovalRequests: () => {},
        getPersonalPromptProfile: () => ({ prompt: "", summary: "", tags: [], updatedAt: null }), setPersonalPromptProfile: () => {},
      },
      services: { refreshSkills: async () => [], listMcpServers: () => [], mcpManager: null, appUpdater: { getSnapshot: () => ({ status: "idle" }) } },
      tools: { resolveBuiltinTools: () => [], resolveMcpTools: () => [] },
    };

    registerSessionHandlers(ctx);
    const handler = ipcHandleRegistry.get("session:send-message");
    await handler?.({}, "session-1", { content: "今天A股行情怎么样", attachedDirectory: null });

    const content = gatewayExecuteMock.mock.calls[0]?.[0]?.content as { systemSections?: Array<{ id: string; content: string }> };
    const toolAvailability = content.systemSections?.find((section) => section.id === "tool-availability")?.content ?? "";
    expect(resolveTurnCapabilitySurfaceMock).toHaveBeenCalledWith(expect.objectContaining({
      profile: expect.objectContaining({ id: "profile-1" }),
      plan: expect.objectContaining({ providerFamily: "generic-openai-compatible" }),
      workingDir: "/tmp",
    }));
    expect(toolAvailability).toContain("Available provider-native capabilities in this turn: web_search");
    expect(toolAvailability).toContain("Do not claim that you have no web, browser, realtime, or search tools");
    expect(toolAvailability).toContain("Realtime retrieval in this turn: available via web_search");
  });

  it("uses planning capability for plan-mode realtime retrieval surface", async () => {
    resolveModelCapabilityMock.mockReturnValue({
      effective: {
        supportsReasoning: true,
        supportsTools: true,
        supportsNativeWebSearch: false,
        supportsBackgroundMode: false,
        source: "registry",
      },
      planningCapability: {
        supportsReasoning: true,
        supportsTools: true,
        source: "registry",
      },
    });
    resolveTurnCapabilitySurfaceMock.mockImplementationOnce((input?: { plan?: { capabilityRoutes?: Array<{ capabilityId: string; routeType: string }> } }) => {
      const hasNativeSearch = input?.plan?.capabilityRoutes?.some((route) =>
        route.capabilityId === "search" && route.routeType === "vendor-native",
      ) ?? false;
      return {
        runtimeClock: {
          timeZone: "Asia/Shanghai",
          currentDate: "2026-06-26",
          currentTime: "09:30:00",
          generatedAt: "2026-06-26T01:30:00.000Z",
          relativeDateInstruction: "Treat user phrases like today, 今日, 今天, latest, current, 实时 as referring to this runtime date unless the user gives a different date.",
        },
        callableTools: [],
        providerCapabilities: hasNativeSearch
          ? [{
              name: "web_search",
              capabilityId: "search",
              providerFamily: "openai-native",
              protocolTarget: "openai-responses",
              nativeToolName: "web_search",
              invocation: "built-in-tool",
            }]
          : [],
        realtimeRetrieval: hasNativeSearch
          ? {
              available: true,
              source: "provider-native",
              preferredToolName: "web_search",
              toolNames: ["web_search"],
              reason: "provider_native_realtime_retrieval_available",
            }
          : {
              available: false,
              source: "none",
              preferredToolName: null,
              toolNames: [],
              reason: "no_realtime_retrieval_capability",
            },
      };
    });

    const ctx: any = {
      runtime: { myClawRootPath: "/tmp", skillsRootPath: "/tmp/skills", sessionsRootPath: "/tmp/sessions", paths: { myClawDir: "/tmp" } },
      state: {
        models: [makeProfile({
          providerFlavor: "openai",
          providerFamily: "openai-native",
          vendorFamily: "openai",
          protocolTarget: "openai-responses",
          baseUrl: "https://api.openai.com/v1",
          model: "gpt-4.1",
          responsesApiConfig: { useServerState: true },
        })],
        sessions: [{
          id: "session-1",
          title: "Plan Mode",
          modelProfileId: "profile-1",
          attachedDirectory: null,
          createdAt: "2026-04-10T00:00:00.000Z",
          messages: [],
          runtimeIntent: {
            workflowMode: "plan",
            planModeEnabled: true,
          },
        }],
        siliconPersons: [], skills: [], workflowDefinitions: {}, workflowRuns: [], activeWorkflowRuns: new Map(), activeSessionRuns: new Map(),
        getDefaultModelProfileId: () => "profile-1", setDefaultModelProfileId: () => {}, getWorkflows: () => [],
        getApprovals: () => ({ mode: "auto-read-only", autoApproveReadOnly: true, autoApproveSkills: true, alwaysAllowedTools: [] }),
        getApprovalRequests: () => [], setApprovalRequests: () => {},
        getPersonalPromptProfile: () => ({ prompt: "", summary: "", tags: [], updatedAt: null }), setPersonalPromptProfile: () => {},
      },
      services: { refreshSkills: async () => [], listMcpServers: () => [], mcpManager: null, appUpdater: { getSnapshot: () => ({ status: "idle" }) } },
      tools: { resolveBuiltinTools: () => [], resolveMcpTools: () => [] },
    };

    registerSessionHandlers(ctx);
    const handler = ipcHandleRegistry.get("session:send-message");
    await handler?.({}, "session-1", { content: "先规划一下今天A股行情分析", attachedDirectory: null });

    const surfaceInput = resolveTurnCapabilitySurfaceMock.mock.calls[0]?.[0] as { plan?: { capabilityRoutes?: Array<{ capabilityId: string; routeType: string }> } } | undefined;
    expect(surfaceInput?.plan?.capabilityRoutes?.find((route) => route.capabilityId === "search")).toMatchObject({
      routeType: "vendor-native",
    });
    const content = gatewayExecuteMock.mock.calls[0]?.[0]?.content as { systemSections?: Array<{ id: string; content: string }> };
    const toolAvailability = content.systemSections?.find((section) => section.id === "tool-availability")?.content ?? "";
    expect(toolAvailability).toContain("Available provider-native capabilities in this turn: web_search");
    expect(toolAvailability).toContain("Realtime retrieval in this turn: available via web_search");
  });

  it("routes the personal prompt through memory evidence without a separate user-profile section", async () => {
    const recordMemoryBudgetEvent = vi.fn(async () => undefined);
    gatewayExecuteMock.mockResolvedValueOnce({
      content: "assistant reply",
      toolCalls: [],
      finishReason: "stop",
      plan: { providerFamily: "generic-openai-compatible" },
      outcome: { id: "outcome-1" },
      usage: {
        promptTokens: 4000,
        completionTokens: 80,
        totalTokens: 4080,
        cacheHitInputTokens: 1200,
      },
    });
    const ctx: any = {
      runtime: { myClawRootPath: "/tmp", skillsRootPath: "/tmp/skills", sessionsRootPath: "/tmp/sessions", paths: { myClawDir: "/tmp" } },
      state: {
        models: [makeProfile()],
        sessions: [{ id: "session-1", title: "Test", modelProfileId: "profile-1", attachedDirectory: null, createdAt: "2026-04-10T00:00:00.000Z", messages: [] }],
        siliconPersons: [], skills: [], workflowDefinitions: {}, workflowRuns: [], activeWorkflowRuns: new Map(), activeSessionRuns: new Map(),
        getDefaultModelProfileId: () => "profile-1", setDefaultModelProfileId: () => {}, getWorkflows: () => [],
        getApprovals: () => ({ mode: "auto-read-only", autoApproveReadOnly: true, autoApproveSkills: true, alwaysAllowedTools: [] }),
        getApprovalRequests: () => [], setApprovalRequests: () => {},
        getPersonalPromptProfile: () => ({
          prompt: "我是测试工程师，主要负责黑盒测试和回归测试，希望你优先帮我整理测试思路。",
          summary: "测试工程师，负责黑盒测试和回归测试，偏好先整理测试思路。",
          tags: ["测试", "黑盒测试", "回归测试"],
          updatedAt: "2026-04-04T14:00:00.000Z",
        }),
        setPersonalPromptProfile: () => {},
      },
      services: {
        refreshSkills: async () => [],
        listMcpServers: () => [],
        mcpManager: null,
        memoryVault: { recordMemoryBudgetEvent },
        appUpdater: { getSnapshot: () => ({ status: "idle" }) },
      },
      tools: { resolveBuiltinTools: () => [], resolveMcpTools: () => [] },
    };

    registerSessionHandlers(ctx);
    const handler = ipcHandleRegistry.get("session:send-message");
    await handler?.({}, "session-1", { content: "帮我整理测试计划", attachedDirectory: null });

    const content = gatewayExecuteMock.mock.calls[0]?.[0]?.content as { systemSections?: Array<{ id: string; content: string }> };
    const sections = content.systemSections ?? [];
    expect(sections.some((section) => section.id === "user-profile")).toBe(false);
    const memorySection = sections.find((section) => section.id === "memory-evidence");
    expect(memorySection?.content).toContain("personal-prompt:2026-04-04T14:00:00.000Z");
    expect(memorySection?.content).toContain("domain: user");
    expect(memorySection?.content).toContain("scope: personal");
    expect(memorySection?.content).toContain("偏好先整理测试思路");
    const assistantMessage = ctx.state.sessions[0].messages.find((message: { role: string }) => message.role === "assistant");
    expect(assistantMessage?.metadata?.memoryEvidence).toMatchObject({
      evidenceCount: 1,
      evidenceIds: ["personal-prompt:2026-04-04T14:00:00.000Z"],
      domains: ["user"],
    });
    expect(recordMemoryBudgetEvent).toHaveBeenCalledWith(expect.objectContaining({
      totalContextTokens: 4000,
      memorySectionTokens: assistantMessage?.metadata?.memoryEvidence?.tokenEstimate,
      injectedMemoryCount: 1,
      cacheHit: true,
      source: "main_chat",
      sessionId: "session-1",
      memoryIds: ["personal-prompt:user-profile"],
      evidenceIds: ["personal-prompt:2026-04-04T14:00:00.000Z"],
      dropped: [],
    }));
  });

  it("injects silicon person assistant self memory by default without broad memory vault retrieval", async () => {
    const getContextPack = vi.fn(async () => ({
      enabled: true,
      promptBlock: "vault memory should stay out of default assistant self context",
      evidence: [],
      tokenEstimate: 1,
    }));
    const ctx = makePersonalPromptCtx(
      { memoryVault: { getContextPack } },
      { siliconPersonId: "sp-1" },
    );
    ctx.state.getPersonalPromptProfile = () => ({
      prompt: "",
      summary: "",
      tags: [],
      updatedAt: null,
    });
    ctx.state.siliconPersons = [{
      id: "sp-1",
      name: "小澄",
      title: "研究助手",
      source: "user",
      approvalMode: "always_ask",
      currentSessionId: "session-1",
      sessions: [],
      unreadCount: 0,
      hasUnread: false,
      needsApproval: false,
      workflowIds: [],
      assistantSelfMemory: {
        identityCore: "研究助手",
        serviceLessons: [{
          id: "lesson-core-first",
          title: "先讲核心判断",
          body: "用户指出第一部分没有讲明白，后续应先给核心判断，再展开阶段和取舍。",
          trustLevel: "medium",
          status: "active",
          evidenceIds: ["assistant-self-evidence-1"],
        }],
        failureLessons: [],
        operatingPreferences: [],
        updatedAt: "2026-06-25T08:00:00.000Z",
      },
      updatedAt: "2026-06-25T08:00:00.000Z",
    }];

    registerSessionHandlers(ctx);
    const handler = ipcHandleRegistry.get("session:send-message");
    await handler?.({}, "session-1", {
      content: "继续优化整体计划",
      attachedDirectory: null,
      allowSiliconPersonSession: true,
    });

    const content = gatewayExecuteMock.mock.calls[0]?.[0]?.content as { systemSections?: Array<{ id: string; content: string }> };
    const memorySection = content.systemSections?.find((section) => section.id === "memory-evidence");
    const memorySectionContent = memorySection?.content ?? "";
    expect(memorySectionContent).toContain("# Local Memory Evidence");
    expect(memorySectionContent).toContain("assistant-self-evidence-1");
    expect(memorySectionContent).toContain("domain: assistant_self");
    expect(memorySectionContent).toContain("scope: silicon_person/sp-1");
    expect(memorySectionContent).toContain("先给核心判断");
    expect(getContextPack).not.toHaveBeenCalled();
  });

  it("keeps personal prompt out of silicon person memory by default", async () => {
    const recordMemoryBudgetEvent = vi.fn(async () => undefined);
    gatewayExecuteMock.mockResolvedValueOnce({
      content: "assistant reply",
      toolCalls: [],
      finishReason: "stop",
      plan: { providerFamily: "generic-openai-compatible" },
      outcome: { id: "outcome-silicon-isolated-memory" },
      usage: {
        promptTokens: 3600,
        completionTokens: 80,
        totalTokens: 3680,
      },
    });

    const ctx = makePersonalPromptCtx(
      { memoryVault: { recordMemoryBudgetEvent } },
      { siliconPersonId: "sp-1" },
    );
    ctx.state.siliconPersons = [{
      id: "sp-1",
      name: "小澄",
      title: "研究助手",
      source: "user",
      approvalMode: "always_ask",
      currentSessionId: "session-1",
      sessions: [],
      unreadCount: 0,
      hasUnread: false,
      needsApproval: false,
      workflowIds: [],
      assistantSelfMemory: {
        identityCore: "研究助手",
        serviceLessons: [{
          id: "lesson-core-first",
          title: "先讲核心判断",
          body: "解释计划时先讲核心判断，再展开阶段。",
          trustLevel: "medium",
          status: "active",
          evidenceIds: ["assistant-self-evidence-1"],
        }],
        failureLessons: [],
        operatingPreferences: [],
        updatedAt: "2026-06-25T08:00:00.000Z",
      },
      updatedAt: "2026-06-25T08:00:00.000Z",
    }];

    registerSessionHandlers(ctx);
    const handler = ipcHandleRegistry.get("session:send-message");
    await handler?.({}, "session-1", {
      content: "继续优化整体计划",
      attachedDirectory: null,
      allowSiliconPersonSession: true,
    });

    const content = gatewayExecuteMock.mock.calls[0]?.[0]?.content as { systemSections?: Array<{ id: string; content: string }> };
    const memorySectionContent = content.systemSections?.find((section) => section.id === "memory-evidence")?.content ?? "";
    expect(memorySectionContent).toContain("domain: assistant_self");
    expect(memorySectionContent).toContain("scope: silicon_person/sp-1");
    expect(memorySectionContent).not.toContain("domain: user");
    expect(memorySectionContent).not.toContain("personal-prompt:user-profile");

    const assistantMessage = ctx.state.sessions[0].messages.find((message: { role: string }) => message.role === "assistant");
    expect(assistantMessage?.metadata?.memoryEvidence).toMatchObject({
      evidenceCount: 1,
      evidenceIds: ["assistant-self-evidence-1"],
      domains: ["assistant_self"],
    });
    expect(recordMemoryBudgetEvent).toHaveBeenCalledWith(expect.objectContaining({
      source: "silicon_person_chat",
      sessionId: "session-1",
      siliconPersonId: "sp-1",
      memoryIds: ["lesson-core-first"],
      evidenceIds: ["assistant-self-evidence-1"],
    }));
  });

  it("persists session memory budget telemetry through the real memory vault", async () => {
    const indexBaseDir = makeTempDir();
    const memoryVault = await MemoryVaultService.create({ indexBaseDir });
    memoryVaultServices.push(memoryVault);
    gatewayExecuteMock.mockResolvedValueOnce({
      content: "assistant reply",
      toolCalls: [],
      finishReason: "stop",
      plan: { providerFamily: "generic-openai-compatible" },
      outcome: { id: "outcome-budget-real" },
      usage: {
        promptTokens: 3000,
        completionTokens: 80,
        totalTokens: 3080,
        cacheHitInputTokens: 0,
        cacheMissInputTokens: 3000,
      },
    });

    const ctx = makePersonalPromptCtx({ memoryVault });
    registerSessionHandlers(ctx);
    const handler = ipcHandleRegistry.get("session:send-message");
    await handler?.({}, "session-1", { content: "帮我整理测试计划", attachedDirectory: null });

    memoryVault.close();
    memoryVaultServices.splice(memoryVaultServices.indexOf(memoryVault), 1);
    const reopened = await MemoryVaultService.create({ indexBaseDir });
    memoryVaultServices.push(reopened);

    const events = await reopened.listMemoryBudgetEvents();
    expect(events[0]).toMatchObject({
      totalContextTokens: 3000,
      injectedMemoryCount: 1,
      cacheHit: false,
      source: "main_chat",
      sessionId: "session-1",
      siliconPersonId: null,
      memoryIds: ["personal-prompt:user-profile"],
      evidenceIds: ["personal-prompt:2026-04-04T14:00:00.000Z"],
      dropped: [],
    });
    const snapshot = await reopened.getLearningMetricsSnapshot();
    expect(snapshot.promptBudget.totalContextTokensP95).toBe(3000);
  });

  it("records silicon person chat memory budget telemetry separately from main chat", async () => {
    const recordMemoryBudgetEvent = vi.fn(async () => undefined);
    gatewayExecuteMock.mockResolvedValueOnce({
      content: "assistant reply",
      toolCalls: [],
      finishReason: "stop",
      plan: { providerFamily: "generic-openai-compatible" },
      outcome: { id: "outcome-silicon-budget" },
      usage: {
        promptTokens: 3600,
        completionTokens: 80,
        totalTokens: 3680,
      },
    });

    const ctx = makePersonalPromptCtx(
      { memoryVault: { recordMemoryBudgetEvent } },
      { siliconPersonId: "sp-1" },
    );
    ctx.state.siliconPersons = [{
      id: "sp-1",
      name: "小澄",
      title: "研究助手",
      source: "user",
      approvalMode: "always_ask",
      currentSessionId: "session-1",
      sessions: [],
      unreadCount: 0,
      hasUnread: false,
      needsApproval: false,
      workflowIds: [],
      assistantSelfMemory: {
        identityCore: "研究助手",
        serviceLessons: [{
          id: "lesson-budget",
          title: "预算遥测",
          body: "记录助手会话预算时使用助手自我记忆证据。",
          trustLevel: "medium",
          status: "active",
          evidenceIds: ["assistant-self-budget-evidence"],
        }],
        failureLessons: [],
        operatingPreferences: [],
        updatedAt: "2026-06-25T08:00:00.000Z",
      },
      updatedAt: "2026-06-25T08:00:00.000Z",
    }];
    registerSessionHandlers(ctx);
    const handler = ipcHandleRegistry.get("session:send-message");
    await handler?.({}, "session-1", {
      content: "帮我整理测试计划",
      attachedDirectory: null,
      allowSiliconPersonSession: true,
    });

    expect(recordMemoryBudgetEvent).toHaveBeenCalledWith(expect.objectContaining({
      totalContextTokens: 3600,
      injectedMemoryCount: 1,
      source: "silicon_person_chat",
      sessionId: "session-1",
      siliconPersonId: "sp-1",
      memoryIds: ["lesson-budget"],
      evidenceIds: ["assistant-self-budget-evidence"],
      dropped: [],
    }));
  });

  it("persists silicon person chat memory budget telemetry through the real memory vault", async () => {
    const indexBaseDir = makeTempDir();
    const memoryVault = await MemoryVaultService.create({ indexBaseDir });
    memoryVaultServices.push(memoryVault);
    gatewayExecuteMock.mockResolvedValueOnce({
      content: "assistant reply",
      toolCalls: [],
      finishReason: "stop",
      plan: { providerFamily: "generic-openai-compatible" },
      outcome: { id: "outcome-silicon-budget-real" },
      usage: {
        promptTokens: 3600,
        completionTokens: 80,
        totalTokens: 3680,
        cacheHitInputTokens: 900,
      },
    });

    const ctx = makePersonalPromptCtx(
      { memoryVault },
      { siliconPersonId: "sp-1" },
    );
    ctx.state.siliconPersons = [{
      id: "sp-1",
      name: "小澄",
      title: "研究助手",
      source: "user",
      approvalMode: "always_ask",
      currentSessionId: "session-1",
      sessions: [],
      unreadCount: 0,
      hasUnread: false,
      needsApproval: false,
      workflowIds: [],
      assistantSelfMemory: {
        identityCore: "研究助手",
        serviceLessons: [{
          id: "lesson-budget",
          title: "预算遥测",
          body: "记录助手会话预算时使用助手自我记忆证据。",
          trustLevel: "medium",
          status: "active",
          evidenceIds: ["assistant-self-budget-evidence"],
        }],
        failureLessons: [],
        operatingPreferences: [],
        updatedAt: "2026-06-25T08:00:00.000Z",
      },
      updatedAt: "2026-06-25T08:00:00.000Z",
    }];
    registerSessionHandlers(ctx);
    const handler = ipcHandleRegistry.get("session:send-message");
    await handler?.({}, "session-1", {
      content: "帮我整理测试计划",
      attachedDirectory: null,
      allowSiliconPersonSession: true,
    });

    memoryVault.close();
    memoryVaultServices.splice(memoryVaultServices.indexOf(memoryVault), 1);
    const reopened = await MemoryVaultService.create({ indexBaseDir });
    memoryVaultServices.push(reopened);

    const events = await reopened.listMemoryBudgetEvents();
    expect(events[0]).toMatchObject({
      totalContextTokens: 3600,
      injectedMemoryCount: 1,
      cacheHit: true,
      source: "silicon_person_chat",
      sessionId: "session-1",
      siliconPersonId: "sp-1",
      turnId: expect.any(String),
      memoryIds: ["lesson-budget"],
      evidenceIds: ["assistant-self-budget-evidence"],
      dropped: [],
    });
  });

  it("records one memory budget event per user turn after tool continuations", async () => {
    const recordMemoryBudgetEvent = vi.fn(async () => undefined);
    const createCandidate = vi.fn(async (candidate: Record<string, unknown>) => ({
      id: String(candidate.id ?? "candidate-1"),
      status: "pending",
      ...candidate,
    }));
    gatewayExecuteMock
      .mockResolvedValueOnce({
        content: "",
        toolCalls: [
          { id: "tool-1", name: "task.list", argumentsJson: "{}", input: {} },
        ],
        finishReason: "tool_calls",
        plan: { providerFamily: "generic-openai-compatible" },
        outcome: { id: "outcome-budget-tool-1" },
        usage: {
          promptTokens: 2000,
          completionTokens: 40,
          totalTokens: 2040,
          cacheHitInputTokens: 0,
          cacheMissInputTokens: 2000,
        },
      })
      .mockResolvedValueOnce({
        content: "assistant reply",
        toolCalls: [],
        finishReason: "stop",
        plan: { providerFamily: "generic-openai-compatible" },
        outcome: { id: "outcome-budget-tool-2" },
        usage: {
          promptTokens: 4200,
          completionTokens: 90,
          totalTokens: 4290,
          cacheHitInputTokens: 0,
          cacheMissInputTokens: 4200,
        },
      });

    const ctx = makePersonalPromptCtx({ memoryVault: { recordMemoryBudgetEvent, createCandidate } });
    registerSessionHandlers(ctx);
    const handler = ipcHandleRegistry.get("session:send-message");
    await handler?.({}, "session-1", { content: "帮我整理测试计划", attachedDirectory: null });

    expect(recordMemoryBudgetEvent).toHaveBeenCalledTimes(1);
    expect(recordMemoryBudgetEvent).toHaveBeenCalledWith(expect.objectContaining({
      totalContextTokens: 4200,
      injectedMemoryCount: 1,
      cacheHit: false,
      source: "main_chat",
      sessionId: "session-1",
      turnId: expect.any(String),
      memoryIds: ["personal-prompt:user-profile"],
      evidenceIds: ["personal-prompt:2026-04-04T14:00:00.000Z"],
      dropped: [],
    }));
  });

  it("skips candidate capture when a partial memory vault only supports budget telemetry", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const recordMemoryBudgetEvent = vi.fn(async () => undefined);
    gatewayExecuteMock.mockResolvedValueOnce({
      content: "assistant reply",
      toolCalls: [],
      finishReason: "stop",
      plan: { providerFamily: "generic-openai-compatible" },
      outcome: { id: "outcome-partial-memory-vault" },
      usage: {
        promptTokens: 2500,
        completionTokens: 80,
        totalTokens: 2580,
      },
    });

    const ctx = makePersonalPromptCtx({ memoryVault: { recordMemoryBudgetEvent } });
    registerSessionHandlers(ctx);
    const handler = ipcHandleRegistry.get("session:send-message");
    await handler?.({}, "session-1", { content: "帮我整理测试计划", attachedDirectory: null });

    expect(ctx.state.sessions[0].messages.some((message: { role: string }) => message.role === "assistant")).toBe(true);
    expect(warnSpy).not.toHaveBeenCalledWith(
      "[session:memory-candidate] 捕捉会话学习候选失败，主链继续",
      expect.anything(),
    );
    warnSpy.mockRestore();
  });

  it("passes previousResponseId into canonical execution when server-state continuation is enabled", async () => {
    loadTurnOutcomeMock.mockReturnValue({
      id: "turn-1",
      responseId: "resp_prev_123",
    });
    gatewayExecuteMock.mockResolvedValue({
      content: "assistant reply",
      toolCalls: [],
      finishReason: "stop",
      plan: { providerFamily: "openai-native", protocolTarget: "openai-responses" },
      outcome: { id: "outcome-2", responseId: "resp_456" },
    });

    const ctx: any = {
      runtime: { myClawRootPath: "/tmp", skillsRootPath: "/tmp/skills", sessionsRootPath: "/tmp/sessions", paths: { myClawDir: "/tmp" } },
      state: {
        models: [makeProfile({
          providerFlavor: "openai",
          baseUrl: "https://api.openai.com/v1",
          responsesApiConfig: {
            useServerState: true,
          },
        })],
        sessions: [{
          id: "session-1",
          title: "Test",
          modelProfileId: "profile-1",
          attachedDirectory: null,
          createdAt: "2026-04-10T00:00:00.000Z",
          messages: [],
          lastTurnOutcomeId: "turn-1",
        }],
        siliconPersons: [], skills: [], workflowDefinitions: {}, workflowRuns: [], activeWorkflowRuns: new Map(), activeSessionRuns: new Map(),
        getDefaultModelProfileId: () => "profile-1", setDefaultModelProfileId: () => {}, getWorkflows: () => [],
        getApprovals: () => ({ mode: "auto-read-only", autoApproveReadOnly: true, autoApproveSkills: true, alwaysAllowedTools: [] }),
        getApprovalRequests: () => [], setApprovalRequests: () => {},
        getPersonalPromptProfile: () => ({ prompt: "", summary: "", tags: [], updatedAt: null }), setPersonalPromptProfile: () => {},
      },
      services: { refreshSkills: async () => [], listMcpServers: () => [], mcpManager: null, appUpdater: { getSnapshot: () => ({ status: "idle" }) } },
      tools: { resolveBuiltinTools: () => [], resolveMcpTools: () => [] },
    };

    registerSessionHandlers(ctx);
    const handler = ipcHandleRegistry.get("session:send-message");
    await handler?.({}, "session-1", { content: "hello", attachedDirectory: null });

    expect(loadTurnOutcomeMock).toHaveBeenCalledWith(ctx.runtime.paths, "turn-1");
    expect(gatewayExecuteMock).toHaveBeenCalledWith(expect.objectContaining({
      previousResponseId: "resp_prev_123",
      plan: expect.objectContaining({
        protocolTarget: "openai-responses",
      }),
    }));
  });

  it("keeps the active turn on its original reasoning effort when the session setting changes mid-run", async () => {
    let resolveFirstTurn!: (value: {
      content: string;
      reasoning?: string;
      toolCalls: Array<{ id: string; name: string; argumentsJson: string; input: Record<string, unknown> }>;
      finishReason: string;
      plan: { providerFamily: string; protocolTarget: string };
      outcome: { id: string };
    }) => void;
    const firstTurnPromise = new Promise<{
      content: string;
      reasoning?: string;
      toolCalls: Array<{ id: string; name: string; argumentsJson: string; input: Record<string, unknown> }>;
      finishReason: string;
      plan: { providerFamily: string; protocolTarget: string };
      outcome: { id: string };
    }>((resolve) => {
      resolveFirstTurn = resolve;
    });

    gatewayExecuteMock
      .mockImplementationOnce(() => firstTurnPromise)
      .mockResolvedValueOnce({
        content: "done",
        toolCalls: [],
        finishReason: "stop",
        plan: { providerFamily: "generic-openai-compatible", protocolTarget: "openai-chat-compatible" },
        outcome: { id: "outcome-2" },
      });

    const ctx: any = {
      runtime: { myClawRootPath: "/tmp", skillsRootPath: "/tmp/skills", sessionsRootPath: "/tmp/sessions", paths: { myClawDir: "/tmp" } },
      state: {
        models: [makeProfile()],
        sessions: [{
          id: "session-1",
          title: "Test",
          modelProfileId: "profile-1",
          attachedDirectory: null,
          createdAt: "2026-04-10T00:00:00.000Z",
          messages: [],
          runtimeIntent: {
            reasoningEffort: "medium",
          },
        }],
        siliconPersons: [], skills: [], workflowDefinitions: {}, workflowRuns: [], activeWorkflowRuns: new Map(), activeSessionRuns: new Map(),
        getDefaultModelProfileId: () => "profile-1", setDefaultModelProfileId: () => {}, getWorkflows: () => [],
        getApprovals: () => ({ mode: "auto-read-only", autoApproveReadOnly: true, autoApproveSkills: true, alwaysAllowedTools: [] }),
        getApprovalRequests: () => [],
        setApprovalRequests: () => {},
        getPersonalPromptProfile: () => ({ prompt: "", summary: "", tags: [], updatedAt: null }), setPersonalPromptProfile: () => {},
      },
      services: { refreshSkills: async () => [], listMcpServers: () => [], mcpManager: null, appUpdater: { getSnapshot: () => ({ status: "idle" }) } },
      tools: { resolveBuiltinTools: () => [], resolveMcpTools: () => [] },
    };

    registerSessionHandlers(ctx);
    const sendMessageHandler = ipcHandleRegistry.get("session:send-message");
    const updateRuntimeIntentHandler = ipcHandleRegistry.get("session:update-runtime-intent");

    const sendPromise = sendMessageHandler?.({}, "session-1", {
      content: "inspect tasks",
      attachedDirectory: null,
    });

    await vi.waitFor(() => expect(gatewayExecuteMock).toHaveBeenCalledTimes(1), { timeout: 5000 });

    await expect(updateRuntimeIntentHandler?.({}, "session-1", {
      reasoningEffort: "xhigh",
    })).resolves.toEqual(expect.objectContaining({
      session: expect.objectContaining({
        runtimeIntent: expect.objectContaining({
          reasoningEffort: "xhigh",
        }),
      }),
    }));

    resolveFirstTurn({
      content: "",
      reasoning: "need to inspect tasks",
      toolCalls: [
        { id: "tool-1", name: "task.list", argumentsJson: "{}", input: {} },
      ],
      finishReason: "tool_calls",
      plan: { providerFamily: "generic-openai-compatible", protocolTarget: "openai-chat-compatible" },
      outcome: { id: "outcome-1" },
    });

    await expect(sendPromise).resolves.toEqual(expect.objectContaining({
      session: expect.objectContaining({
        runtimeIntent: expect.objectContaining({
          reasoningEffort: "xhigh",
        }),
      }),
    }));

    expect(gatewayExecuteMock).toHaveBeenCalledTimes(2);
    expect(gatewayExecuteMock.mock.calls[0]?.[0]?.plan?.reasoningEffort).toBe("medium");
    expect(gatewayExecuteMock.mock.calls[1]?.[0]?.plan?.reasoningEffort).toBe("medium");
  });

  it("keeps the session clean when a turn is handed off to background execution", async () => {
    gatewayExecuteMock.mockResolvedValueOnce({
      content: "",
      toolCalls: [],
      finishReason: "background",
      backgroundTask: {
        id: "resp_background_1",
        providerFamily: "openai-native",
        protocolTarget: "openai-responses",
        providerResponseId: "resp_background_1",
        status: "queued",
        pollAfterMs: 2000,
        startedAt: "2026-04-14T00:00:00.000Z",
        updatedAt: "2026-04-14T00:00:00.000Z",
      },
      plan: { providerFamily: "openai-native", protocolTarget: "openai-responses" },
      outcome: {
        id: "turn-background-1",
        backgroundTask: {
          id: "resp_background_1",
          providerFamily: "openai-native",
          protocolTarget: "openai-responses",
          providerResponseId: "resp_background_1",
          status: "queued",
          pollAfterMs: 2000,
          startedAt: "2026-04-14T00:00:00.000Z",
          updatedAt: "2026-04-14T00:00:00.000Z",
        },
      },
    });

    const ctx: any = {
      runtime: { myClawRootPath: "/tmp", skillsRootPath: "/tmp/skills", sessionsRootPath: "/tmp/sessions", paths: { myClawDir: "/tmp" } },
      state: {
        models: [makeProfile({
          providerFlavor: "openai",
          providerFamily: "openai-native",
          protocolTarget: "openai-responses",
          baseUrl: "https://api.openai.com/v1",
        })],
        sessions: [{
          id: "session-1",
          title: "Test",
          modelProfileId: "profile-1",
          attachedDirectory: null,
          createdAt: "2026-04-10T00:00:00.000Z",
          messages: [],
        }],
        siliconPersons: [], skills: [], workflowDefinitions: {}, workflowRuns: [], activeWorkflowRuns: new Map(), activeSessionRuns: new Map(),
        getDefaultModelProfileId: () => "profile-1", setDefaultModelProfileId: () => {}, getWorkflows: () => [],
        getApprovals: () => ({ mode: "auto-read-only", autoApproveReadOnly: true, autoApproveSkills: true, alwaysAllowedTools: [] }),
        getApprovalRequests: () => [], setApprovalRequests: () => {},
        getPersonalPromptProfile: () => ({ prompt: "", summary: "", tags: [], updatedAt: null }), setPersonalPromptProfile: () => {},
      },
      services: { refreshSkills: async () => [], listMcpServers: () => [], mcpManager: null, appUpdater: { getSnapshot: () => ({ status: "idle" }) } },
      tools: { resolveBuiltinTools: () => [], resolveMcpTools: () => [] },
    };

    registerSessionHandlers(ctx);
    const handler = ipcHandleRegistry.get("session:send-message");
    const result = await handler?.({}, "session-1", { content: "research this", attachedDirectory: null });

    expect(result).toEqual({
      session: expect.objectContaining({
        id: "session-1",
        lastTurnOutcomeId: "turn-background-1",
        backgroundTask: expect.objectContaining({
          status: "queued",
        }),
      }),
    });
    expect(ctx.state.sessions[0]?.messages).toEqual([
      expect.objectContaining({
        role: "user",
        content: "research this",
      }),
    ]);
  });

  it("polls the latest background task for a session and writes the refreshed handle back to turn outcomes", async () => {
    loadTurnOutcomeMock.mockReturnValue({
      id: "turn-1",
      backgroundTask: {
        id: "resp_background_1",
        providerFamily: "openai-native",
        protocolTarget: "openai-responses",
        providerResponseId: "resp_background_1",
        status: "queued",
        pollAfterMs: 2000,
        startedAt: "2026-04-14T00:00:00.000Z",
        updatedAt: "2026-04-14T00:00:00.000Z",
      },
    });
    backgroundRetrieveMock.mockResolvedValue({
      id: "resp_background_1",
      status: "in_progress",
      outputText: "",
      task: {
        id: "resp_background_1",
        providerFamily: "openai-native",
        protocolTarget: "openai-responses",
        providerResponseId: "resp_background_1",
        status: "in_progress",
        pollAfterMs: 2000,
        startedAt: "2026-04-14T00:00:00.000Z",
        updatedAt: "2026-04-14T00:01:00.000Z",
      },
    });

    const ctx: any = {
      runtime: { myClawRootPath: "/tmp", skillsRootPath: "/tmp/skills", sessionsRootPath: "/tmp/sessions", paths: { myClawDir: "/tmp" } },
      state: {
        models: [makeProfile({
          providerFlavor: "openai",
          providerFamily: "openai-native",
          protocolTarget: "openai-responses",
          baseUrl: "https://api.openai.com/v1",
        })],
        sessions: [{
          id: "session-1",
          title: "Test",
          modelProfileId: "profile-1",
          attachedDirectory: null,
          createdAt: "2026-04-10T00:00:00.000Z",
          messages: [],
          lastTurnOutcomeId: "turn-1",
        }],
        siliconPersons: [], skills: [], workflowDefinitions: {}, workflowRuns: [], activeWorkflowRuns: new Map(), activeSessionRuns: new Map(),
        getDefaultModelProfileId: () => "profile-1", setDefaultModelProfileId: () => {}, getWorkflows: () => [],
        getApprovals: () => ({ mode: "auto-read-only", autoApproveReadOnly: true, autoApproveSkills: true, alwaysAllowedTools: [] }),
        getApprovalRequests: () => [], setApprovalRequests: () => {},
        getPersonalPromptProfile: () => ({ prompt: "", summary: "", tags: [], updatedAt: null }), setPersonalPromptProfile: () => {},
      },
      services: { refreshSkills: async () => [], listMcpServers: () => [], mcpManager: null, appUpdater: { getSnapshot: () => ({ status: "idle" }) } },
      tools: { resolveBuiltinTools: () => [], resolveMcpTools: () => [] },
    };

    registerSessionHandlers(ctx);
    const handler = ipcHandleRegistry.get("session:poll-background-task");
    const result = await handler?.({}, "session-1");

    expect(backgroundRetrieveMock).toHaveBeenCalledWith(expect.objectContaining({
      profile: expect.objectContaining({
        baseUrl: "https://api.openai.com/v1",
      }),
      task: expect.objectContaining({
        providerResponseId: "resp_background_1",
      }),
    }));
    expect(updateTurnOutcomeMock).toHaveBeenCalledWith(ctx.runtime.paths, expect.objectContaining({
      id: "turn-1",
      backgroundTask: expect.objectContaining({
        status: "in_progress",
      }),
    }));
    expect(result).toEqual({
      outcomeId: "turn-1",
      task: expect.objectContaining({
        status: "in_progress",
      }),
      status: "in_progress",
      outputText: "",
      session: expect.objectContaining({
        id: "session-1",
        backgroundTask: expect.objectContaining({
          status: "in_progress",
        }),
      }),
    });
  });

  it("routes risky native computer actions through the shared approval flow before execution", async () => {
    let approvalRequests: Array<Record<string, unknown>> = [];

    const ctx: any = {
      runtime: { myClawRootPath: "/tmp", skillsRootPath: "/tmp/skills", sessionsRootPath: "/tmp/sessions", paths: { myClawDir: "/tmp" } },
      state: {
        models: [makeProfile({
          providerFlavor: "openai",
          providerFamily: "openai-native",
          protocolTarget: "openai-responses",
          baseUrl: "https://api.openai.com/v1",
        })],
        sessions: [{
          id: "session-1",
          title: "Test",
          modelProfileId: "profile-1",
          attachedDirectory: null,
          createdAt: "2026-04-10T00:00:00.000Z",
          messages: [],
        }],
        siliconPersons: [], skills: [], workflowDefinitions: {}, workflowRuns: [], activeWorkflowRuns: new Map(), activeSessionRuns: new Map(),
        getDefaultModelProfileId: () => "profile-1", setDefaultModelProfileId: () => {}, getWorkflows: () => [],
        getApprovals: () => ({ mode: "auto-read-only", autoApproveReadOnly: true, autoApproveSkills: true, alwaysAllowedTools: [] }),
        getApprovalRequests: () => approvalRequests,
        setApprovalRequests: (next: Array<Record<string, unknown>>) => { approvalRequests = next; },
        getPersonalPromptProfile: () => ({ prompt: "", summary: "", tags: [], updatedAt: null }), setPersonalPromptProfile: () => {},
      },
      services: { refreshSkills: async () => [], listMcpServers: () => [], mcpManager: null, appUpdater: { getSnapshot: () => ({ status: "idle" }) } },
      tools: { resolveBuiltinTools: () => [], resolveMcpTools: () => [] },
    };

    registerSessionHandlers(ctx);
    const sendMessageHandler = ipcHandleRegistry.get("session:send-message");
    await sendMessageHandler?.({}, "session-1", { content: "start computer loop", attachedDirectory: null });

    expect(createComputerActionHarnessMock).toHaveBeenCalledTimes(1);
    const harnessOptions = createComputerActionHarnessMock.mock.calls[0]?.[0] as {
      requestApproval?: (input: Record<string, unknown>) => Promise<Record<string, unknown>>;
    };

    const approvalPromise = harnessOptions.requestApproval?.({
      sessionId: "session-1",
      callId: "cc_approval_1",
      actionIndex: 0,
      action: {
        type: "click",
        x: 512,
        y: 288,
      },
    });

    expect(approvalRequests).toHaveLength(1);
    expect(approvalRequests[0]).toMatchObject({
      sessionId: "session-1",
      toolId: "computer.click",
      source: "builtin-tool",
      risk: "write",
    });

    await Promise.resolve();
    const resolveHandler = ipcHandleRegistry.get("session:resolve-approval");
    await expect(resolveHandler?.({}, approvalRequests[0]?.id, "allow-once")).resolves.toEqual({
      success: true,
    });

    await expect(approvalPromise).resolves.toEqual(expect.objectContaining({
      approved: true,
    }));
    expect(approvalRequests).toEqual([]);
  });

  it("batches read-only tool approvals so independent requests appear together", async () => {
    let approvalRequests: Array<Record<string, unknown>> = [];

    gatewayExecuteMock
      .mockResolvedValueOnce({
        content: "",
        reasoning: "need to inspect tasks",
        toolCalls: [
          { id: "tool-1", name: "task.list", argumentsJson: "{}", input: {} },
          { id: "tool-2", name: "task.get", argumentsJson: "{\"id\":\"task-1\"}", input: { id: "task-1" } },
        ],
        finishReason: "tool_calls",
        plan: { providerFamily: "generic-openai-compatible", protocolTarget: "openai-chat-compatible" },
        outcome: { id: "outcome-1" },
      })
      .mockResolvedValueOnce({
        content: "done",
        toolCalls: [],
        finishReason: "stop",
        plan: { providerFamily: "generic-openai-compatible", protocolTarget: "openai-chat-compatible" },
        outcome: { id: "outcome-2" },
      });

    const ctx: any = {
      runtime: { myClawRootPath: "/tmp", skillsRootPath: "/tmp/skills", sessionsRootPath: "/tmp/sessions", paths: { myClawDir: "/tmp" } },
      state: {
        models: [makeProfile()],
        sessions: [{ id: "session-1", title: "Test", modelProfileId: "profile-1", attachedDirectory: null, createdAt: "2026-04-10T00:00:00.000Z", messages: [] }],
        siliconPersons: [], skills: [], workflowDefinitions: {}, workflowRuns: [], activeWorkflowRuns: new Map(), activeSessionRuns: new Map(),
        getDefaultModelProfileId: () => "profile-1", setDefaultModelProfileId: () => {}, getWorkflows: () => [],
        getApprovals: () => ({ mode: "prompt", autoApproveReadOnly: false, autoApproveSkills: true, alwaysAllowedTools: [] }),
        getApprovalRequests: () => approvalRequests,
        setApprovalRequests: (next: Array<Record<string, unknown>>) => { approvalRequests = next; },
        getPersonalPromptProfile: () => ({ prompt: "", summary: "", tags: [], updatedAt: null }), setPersonalPromptProfile: () => {},
      },
      services: { refreshSkills: async () => [], listMcpServers: () => [], mcpManager: null, appUpdater: { getSnapshot: () => ({ status: "idle" }) } },
      tools: { resolveBuiltinTools: () => [], resolveMcpTools: () => [] },
    };

    registerSessionHandlers(ctx);
    const sendMessageHandler = ipcHandleRegistry.get("session:send-message");
    const sendPromise = sendMessageHandler?.({}, "session-1", { content: "inspect tasks", attachedDirectory: null });

    await vi.waitFor(() => expect(approvalRequests).toHaveLength(2), { timeout: 5000 });
    expect(approvalRequests.map((request) => request.toolId)).toEqual(["task.list", "task.get"]);

    const resolveHandler = ipcHandleRegistry.get("session:resolve-approval");
    await expect(resolveHandler?.({}, approvalRequests[0]?.id, "allow-once")).resolves.toEqual({ success: true });
    await expect(resolveHandler?.({}, approvalRequests[1]?.id, "allow-once")).resolves.toEqual({ success: true });

    await expect(sendPromise).resolves.toEqual(expect.objectContaining({
      session: expect.objectContaining({ id: "session-1" }),
    }));
  });

  it("auto-approves same-tool queued approvals after choosing always allow", async () => {
    let approvalRequests: Array<Record<string, unknown>> = [];
    const approvalPolicy = {
      mode: "prompt",
      autoApproveReadOnly: false,
      autoApproveSkills: true,
      alwaysAllowedTools: [] as string[],
    };

    gatewayExecuteMock
      .mockResolvedValueOnce({
        content: "",
        reasoning: "need parallel search",
        toolCalls: [
          { id: "tool-search-1", name: "web.search", argumentsJson: "{\"query\":\"alpha\"}", input: { query: "alpha" } },
          { id: "tool-search-2", name: "web.search", argumentsJson: "{\"query\":\"beta\"}", input: { query: "beta" } },
        ],
        finishReason: "tool_calls",
        plan: { providerFamily: "generic-openai-compatible", protocolTarget: "openai-chat-compatible" },
        outcome: { id: "outcome-1" },
      })
      .mockResolvedValueOnce({
        content: "done",
        toolCalls: [],
        finishReason: "stop",
        plan: { providerFamily: "generic-openai-compatible", protocolTarget: "openai-chat-compatible" },
        outcome: { id: "outcome-2" },
      });

    const ctx: any = {
      runtime: { myClawRootPath: "/tmp", skillsRootPath: "/tmp/skills", sessionsRootPath: "/tmp/sessions", paths: { myClawDir: "/tmp" } },
      state: {
        models: [makeProfile()],
        sessions: [{ id: "session-1", title: "Test", modelProfileId: "profile-1", attachedDirectory: null, createdAt: "2026-04-10T00:00:00.000Z", messages: [] }],
        siliconPersons: [], skills: [], workflowDefinitions: {}, workflowRuns: [], activeWorkflowRuns: new Map(), activeSessionRuns: new Map(),
        getDefaultModelProfileId: () => "profile-1", setDefaultModelProfileId: () => {}, getWorkflows: () => [],
        getApprovals: () => approvalPolicy,
        getApprovalRequests: () => approvalRequests,
        setApprovalRequests: (next: Array<Record<string, unknown>>) => { approvalRequests = next; },
        getPersonalPromptProfile: () => ({ prompt: "", summary: "", tags: [], updatedAt: null }), setPersonalPromptProfile: () => {},
        getAsrConfig: () => ({}),
      },
      services: { refreshSkills: async () => [], listMcpServers: () => [], mcpManager: null, appUpdater: { getSnapshot: () => ({ status: "idle" }) } },
      tools: { resolveBuiltinTools: () => [], resolveMcpTools: () => [] },
    };

    registerSessionHandlers(ctx);
    const sendMessageHandler = ipcHandleRegistry.get("session:send-message");
    const sendPromise = sendMessageHandler?.({}, "session-1", { content: "search both", attachedDirectory: null });

    await vi.waitFor(() => expect(approvalRequests).toHaveLength(2), { timeout: 5000 });
    expect(approvalRequests.map((request) => request.toolId)).toEqual(["web.search", "web.search"]);

    const resolveHandler = ipcHandleRegistry.get("session:resolve-approval");
    await expect(resolveHandler?.({}, approvalRequests[0]?.id, "always-allow-tool")).resolves.toEqual({
      success: true,
      approvals: approvalPolicy,
      approvalRequests: [],
    });

    await expect(sendPromise).resolves.toEqual(expect.objectContaining({
      session: expect.objectContaining({ id: "session-1" }),
    }));
    expect(approvalPolicy.alwaysAllowedTools).toEqual(["web.search"]);
    expect(approvalRequests).toEqual([]);
  });

  it("honors always allow for default always-ask builtin tools", async () => {
    let approvalRequests: Array<Record<string, unknown>> = [];
    const approvalPolicy = {
      mode: "prompt",
      autoApproveReadOnly: false,
      autoApproveSkills: true,
      alwaysAllowedTools: [] as string[],
    };
    const execTool = {
      id: "exec.command",
      name: "执行命令",
      description: "在当前附加工作目录下执行命令。",
      group: "exec",
      risk: "exec",
      requiresAttachedDirectory: false,
      enabled: true,
      exposedToModel: true,
      effectiveApprovalMode: "always-ask",
    };

    gatewayExecuteMock
      .mockResolvedValueOnce({
        content: "",
        reasoning: "need first command",
        toolCalls: [
          { id: "tool-exec-1", name: "exec.command", argumentsJson: "{\"command\":\"echo alpha\"}", input: { command: "echo alpha" } },
        ],
        finishReason: "tool_calls",
        plan: { providerFamily: "generic-openai-compatible", protocolTarget: "openai-chat-compatible" },
        outcome: { id: "outcome-1" },
      })
      .mockResolvedValueOnce({
        content: "",
        reasoning: "need second command",
        toolCalls: [
          { id: "tool-exec-2", name: "exec.command", argumentsJson: "{\"command\":\"echo beta\"}", input: { command: "echo beta" } },
        ],
        finishReason: "tool_calls",
        plan: { providerFamily: "generic-openai-compatible", protocolTarget: "openai-chat-compatible" },
        outcome: { id: "outcome-2" },
      })
      .mockResolvedValueOnce({
        content: "done",
        toolCalls: [],
        finishReason: "stop",
        plan: { providerFamily: "generic-openai-compatible", protocolTarget: "openai-chat-compatible" },
        outcome: { id: "outcome-3" },
      });

    const ctx: any = {
      runtime: { myClawRootPath: "/tmp", skillsRootPath: "/tmp/skills", sessionsRootPath: "/tmp/sessions", paths: { myClawDir: "/tmp" } },
      state: {
        models: [makeProfile()],
        sessions: [{ id: "session-1", title: "Test", modelProfileId: "profile-1", attachedDirectory: "/tmp/work", createdAt: "2026-04-10T00:00:00.000Z", messages: [] }],
        siliconPersons: [], skills: [], workflowDefinitions: {}, workflowRuns: [], activeWorkflowRuns: new Map(), activeSessionRuns: new Map(),
        getDefaultModelProfileId: () => "profile-1", setDefaultModelProfileId: () => {}, getWorkflows: () => [],
        getApprovals: () => approvalPolicy,
        getApprovalRequests: () => approvalRequests,
        setApprovalRequests: (next: Array<Record<string, unknown>>) => { approvalRequests = next; },
        getPersonalPromptProfile: () => ({ prompt: "", summary: "", tags: [], updatedAt: null }), setPersonalPromptProfile: () => {},
        getAsrConfig: () => ({}),
      },
      services: { refreshSkills: async () => [], listMcpServers: () => [], mcpManager: null, appUpdater: { getSnapshot: () => ({ status: "idle" }) } },
      tools: { resolveBuiltinTools: () => [execTool], resolveMcpTools: () => [] },
    };

    registerSessionHandlers(ctx);
    const sendMessageHandler = ipcHandleRegistry.get("session:send-message");
    const sendPromise = sendMessageHandler?.({}, "session-1", { content: "run twice", attachedDirectory: "/tmp/work" });

    await vi.waitFor(() => expect(approvalRequests).toHaveLength(1), { timeout: 5000 });
    const resolveHandler = ipcHandleRegistry.get("session:resolve-approval");
    await expect(resolveHandler?.({}, approvalRequests[0]?.id, "always-allow-tool")).resolves.toEqual(expect.objectContaining({
      success: true,
      approvals: approvalPolicy,
    }));

    await expect(sendPromise).resolves.toEqual(expect.objectContaining({
      session: expect.objectContaining({ id: "session-1" }),
    }));
    expect(approvalPolicy.alwaysAllowedTools).toEqual(["exec.command"]);
    expect(approvalRequests).toEqual([]);
  });

  it("defers fs external path approval to the path policy instead of generic tool approval", async () => {
    let approvalRequests: Array<Record<string, unknown>> = [];
    isOutsideWorkspaceMock.mockReturnValue(true);
    const approvalPolicy = {
      mode: "auto-allow-all",
      autoApproveReadOnly: true,
      autoApproveSkills: true,
      alwaysAllowedTools: [] as string[],
    };
    const fsEditTool = {
      id: "fs.edit",
      name: "编辑文件",
      description: "编辑当前附加工作目录下的文本文件。",
      group: "fs",
      risk: "write",
      requiresAttachedDirectory: true,
      enabled: true,
      exposedToModel: true,
      effectiveApprovalMode: "always-allow",
    };

    gatewayExecuteMock
      .mockResolvedValueOnce({
        content: "",
        reasoning: "need edit outside path",
        toolCalls: [
          { id: "tool-edit-1", name: "fs.edit", argumentsJson: "{\"path\":\"../outside.txt\"}", input: { path: "../outside.txt", old_string: "alpha", new_string: "beta" } },
        ],
        finishReason: "tool_calls",
        plan: { providerFamily: "generic-openai-compatible", protocolTarget: "openai-chat-compatible" },
        outcome: { id: "outcome-1" },
      })
      .mockResolvedValueOnce({
        content: "done",
        toolCalls: [],
        finishReason: "stop",
        plan: { providerFamily: "generic-openai-compatible", protocolTarget: "openai-chat-compatible" },
        outcome: { id: "outcome-2" },
      });

    const ctx: any = {
      runtime: { myClawRootPath: "/tmp", skillsRootPath: "/tmp/skills", sessionsRootPath: "/tmp/sessions", paths: { myClawDir: "/tmp" } },
      state: {
        models: [makeProfile()],
        sessions: [{ id: "session-1", title: "Test", modelProfileId: "profile-1", attachedDirectory: "/tmp/work", createdAt: "2026-04-10T00:00:00.000Z", messages: [] }],
        siliconPersons: [], skills: [], workflowDefinitions: {}, workflowRuns: [], activeWorkflowRuns: new Map(), activeSessionRuns: new Map(),
        getDefaultModelProfileId: () => "profile-1", setDefaultModelProfileId: () => {}, getWorkflows: () => [],
        getApprovals: () => approvalPolicy,
        getApprovalRequests: () => approvalRequests,
        setApprovalRequests: (next: Array<Record<string, unknown>>) => { approvalRequests = next; },
        getPersonalPromptProfile: () => ({ prompt: "", summary: "", tags: [], updatedAt: null }), setPersonalPromptProfile: () => {},
        getAsrConfig: () => ({}),
      },
      services: { refreshSkills: async () => [], listMcpServers: () => [], mcpManager: null, appUpdater: { getSnapshot: () => ({ status: "idle" }) } },
      tools: { resolveBuiltinTools: () => [fsEditTool], resolveMcpTools: () => [] },
    };

    registerSessionHandlers(ctx);
    const sendMessageHandler = ipcHandleRegistry.get("session:send-message");

    await expect(sendMessageHandler?.({}, "session-1", { content: "write outside", attachedDirectory: "/tmp/work" })).resolves.toEqual(expect.objectContaining({
      session: expect.objectContaining({ id: "session-1" }),
    }));
    expect(approvalRequests).toEqual([]);
  });

  it("keeps allow-session scoped to the active run without persisting the tool", async () => {
    let approvalRequests: Array<Record<string, unknown>> = [];
    const approvalPolicy = {
      mode: "prompt",
      autoApproveReadOnly: false,
      autoApproveSkills: true,
      alwaysAllowedTools: [] as string[],
    };

    gatewayExecuteMock
      .mockResolvedValueOnce({
        content: "",
        reasoning: "need first search",
        toolCalls: [
          { id: "tool-search-1", name: "web.search", argumentsJson: "{\"query\":\"alpha\"}", input: { query: "alpha" } },
        ],
        finishReason: "tool_calls",
        plan: { providerFamily: "generic-openai-compatible", protocolTarget: "openai-chat-compatible" },
        outcome: { id: "outcome-1" },
      })
      .mockResolvedValueOnce({
        content: "",
        reasoning: "need second search",
        toolCalls: [
          { id: "tool-search-2", name: "web.search", argumentsJson: "{\"query\":\"beta\"}", input: { query: "beta" } },
        ],
        finishReason: "tool_calls",
        plan: { providerFamily: "generic-openai-compatible", protocolTarget: "openai-chat-compatible" },
        outcome: { id: "outcome-2" },
      })
      .mockResolvedValueOnce({
        content: "done",
        toolCalls: [],
        finishReason: "stop",
        plan: { providerFamily: "generic-openai-compatible", protocolTarget: "openai-chat-compatible" },
        outcome: { id: "outcome-3" },
      });

    const ctx: any = {
      runtime: { myClawRootPath: "/tmp", skillsRootPath: "/tmp/skills", sessionsRootPath: "/tmp/sessions", paths: { myClawDir: "/tmp" } },
      state: {
        models: [makeProfile()],
        sessions: [{ id: "session-1", title: "Test", modelProfileId: "profile-1", attachedDirectory: null, createdAt: "2026-04-10T00:00:00.000Z", messages: [] }],
        siliconPersons: [], skills: [], workflowDefinitions: {}, workflowRuns: [], activeWorkflowRuns: new Map(), activeSessionRuns: new Map(),
        getDefaultModelProfileId: () => "profile-1", setDefaultModelProfileId: () => {}, getWorkflows: () => [],
        getApprovals: () => approvalPolicy,
        getApprovalRequests: () => approvalRequests,
        setApprovalRequests: (next: Array<Record<string, unknown>>) => { approvalRequests = next; },
        getPersonalPromptProfile: () => ({ prompt: "", summary: "", tags: [], updatedAt: null }), setPersonalPromptProfile: () => {},
        getAsrConfig: () => ({}),
      },
      services: { refreshSkills: async () => [], listMcpServers: () => [], mcpManager: null, appUpdater: { getSnapshot: () => ({ status: "idle" }) } },
      tools: { resolveBuiltinTools: () => [], resolveMcpTools: () => [] },
    };

    registerSessionHandlers(ctx);
    const sendMessageHandler = ipcHandleRegistry.get("session:send-message");
    const sendPromise = sendMessageHandler?.({}, "session-1", {
      content: "search twice",
      attachedDirectory: null,
      allowSiliconPersonSession: true,
    });

    await vi.waitFor(() => expect(approvalRequests).toHaveLength(1), { timeout: 5000 });
    const resolveHandler = ipcHandleRegistry.get("session:resolve-approval");
    await expect(resolveHandler?.({}, approvalRequests[0]?.id, "allow-session")).resolves.toEqual(expect.objectContaining({
      success: true,
    }));

    await expect(sendPromise).resolves.toEqual(expect.objectContaining({
      session: expect.objectContaining({ id: "session-1" }),
    }));
    expect(approvalPolicy.alwaysAllowedTools).toEqual([]);
    expect(approvalRequests).toEqual([]);
  });

  it("honors allow-session within a silicon person always-ask run", async () => {
    let approvalRequests: Array<Record<string, unknown>> = [];
    const approvalPolicy = {
      mode: "auto-read-only",
      autoApproveReadOnly: true,
      autoApproveSkills: true,
      alwaysAllowedTools: [] as string[],
    };

    gatewayExecuteMock
      .mockResolvedValueOnce({
        content: "",
        reasoning: "need first search",
        toolCalls: [
          { id: "tool-search-1", name: "web.search", argumentsJson: "{\"query\":\"alpha\"}", input: { query: "alpha" } },
        ],
        finishReason: "tool_calls",
        plan: { providerFamily: "generic-openai-compatible", protocolTarget: "openai-chat-compatible" },
        outcome: { id: "outcome-1" },
      })
      .mockResolvedValueOnce({
        content: "",
        reasoning: "need second search",
        toolCalls: [
          { id: "tool-search-2", name: "web.search", argumentsJson: "{\"query\":\"beta\"}", input: { query: "beta" } },
        ],
        finishReason: "tool_calls",
        plan: { providerFamily: "generic-openai-compatible", protocolTarget: "openai-chat-compatible" },
        outcome: { id: "outcome-2" },
      })
      .mockResolvedValueOnce({
        content: "done",
        toolCalls: [],
        finishReason: "stop",
        plan: { providerFamily: "generic-openai-compatible", protocolTarget: "openai-chat-compatible" },
        outcome: { id: "outcome-3" },
      });

    const ctx: any = {
      runtime: { myClawRootPath: "/tmp", skillsRootPath: "/tmp/skills", sessionsRootPath: "/tmp/sessions", paths: { myClawDir: "/tmp" } },
      state: {
        models: [makeProfile()],
        sessions: [{
          id: "session-1",
          title: "Test",
          modelProfileId: "profile-1",
          attachedDirectory: null,
          siliconPersonId: "sp-1",
          createdAt: "2026-04-10T00:00:00.000Z",
          messages: [],
        }],
        siliconPersons: [{
          id: "sp-1",
          name: "小王",
          title: "硅基运营",
          description: "负责日常运营跟进",
          status: "idle",
          source: "personal",
          approvalMode: "always_ask",
          currentSessionId: "session-1",
          sessions: [],
          unreadCount: 0,
          hasUnread: false,
          needsApproval: false,
          workflowIds: [],
          updatedAt: "2026-04-08T00:00:00.000Z",
        }],
        skills: [], workflowDefinitions: {}, workflowRuns: [], activeWorkflowRuns: new Map(), activeSessionRuns: new Map(),
        getDefaultModelProfileId: () => "profile-1", setDefaultModelProfileId: () => {}, getWorkflows: () => [],
        getApprovals: () => approvalPolicy,
        getApprovalRequests: () => approvalRequests,
        setApprovalRequests: (next: Array<Record<string, unknown>>) => { approvalRequests = next; },
        getPersonalPromptProfile: () => ({ prompt: "", summary: "", tags: [], updatedAt: null }), setPersonalPromptProfile: () => {},
        getAsrConfig: () => ({}),
      },
      services: { refreshSkills: async () => [], listMcpServers: () => [], mcpManager: null, appUpdater: { getSnapshot: () => ({ status: "idle" }) } },
      tools: { resolveBuiltinTools: () => [], resolveMcpTools: () => [] },
    };

    registerSessionHandlers(ctx);
    const sendMessageHandler = ipcHandleRegistry.get("session:send-message");
    const sendPromise = sendMessageHandler?.({}, "session-1", {
      content: "search twice",
      attachedDirectory: null,
      allowSiliconPersonSession: true,
    });

    await vi.waitFor(() => expect(approvalRequests).toHaveLength(1), { timeout: 5000 });
    const resolveHandler = ipcHandleRegistry.get("session:resolve-approval");
    await expect(resolveHandler?.({}, approvalRequests[0]?.id, "allow-session")).resolves.toEqual(expect.objectContaining({
      success: true,
    }));

    try {
      await vi.waitFor(() => expect(approvalRequests).toEqual([]), { timeout: 1000 });
      await expect(sendPromise).resolves.toEqual(expect.objectContaining({
        session: expect.objectContaining({ id: "session-1" }),
      }));
    } finally {
      if (approvalRequests[0]?.id) {
        await resolveHandler?.({}, approvalRequests[0].id, "deny");
      }
    }
    expect(approvalPolicy.alwaysAllowedTools).toEqual([]);
  });

  it("does not execute tool calls from an incomplete stream result", async () => {
    let approvalRequests: Array<Record<string, unknown>> = [];

    gatewayExecuteMock.mockResolvedValueOnce({
      content: "",
      reasoning: "need to inspect tasks",
      toolCalls: [
        { id: "tool-1", name: "task.list", argumentsJson: "{}", input: {} },
      ],
      finishReason: "tool_calls",
      streamCompleted: false,
      plan: { providerFamily: "generic-openai-compatible", protocolTarget: "openai-chat-compatible" },
      outcome: { id: "outcome-incomplete" },
    });

    const ctx: any = {
      runtime: { myClawRootPath: "/tmp", skillsRootPath: "/tmp/skills", sessionsRootPath: "/tmp/sessions", paths: { myClawDir: "/tmp" } },
      state: {
        models: [makeProfile()],
        sessions: [{ id: "session-1", title: "Test", modelProfileId: "profile-1", attachedDirectory: null, createdAt: "2026-04-10T00:00:00.000Z", messages: [] }],
        siliconPersons: [], skills: [], workflowDefinitions: {}, workflowRuns: [], activeWorkflowRuns: new Map(), activeSessionRuns: new Map(),
        getDefaultModelProfileId: () => "profile-1", setDefaultModelProfileId: () => {}, getWorkflows: () => [],
        getApprovals: () => ({ mode: "auto-read-only", autoApproveReadOnly: true, autoApproveSkills: true, alwaysAllowedTools: [] }),
        getApprovalRequests: () => approvalRequests,
        setApprovalRequests: (next: Array<Record<string, unknown>>) => { approvalRequests = next; },
        getPersonalPromptProfile: () => ({ prompt: "", summary: "", tags: [], updatedAt: null }), setPersonalPromptProfile: () => {},
      },
      services: { refreshSkills: async () => [], listMcpServers: () => [], mcpManager: null, appUpdater: { getSnapshot: () => ({ status: "idle" }) } },
      tools: { resolveBuiltinTools: () => [], resolveMcpTools: () => [] },
    };

    registerSessionHandlers(ctx);
    const sendMessageHandler = ipcHandleRegistry.get("session:send-message");
    const result = await sendMessageHandler?.({}, "session-1", { content: "inspect tasks", attachedDirectory: null }) as {
      session: { messages: Array<{ role: string; content: unknown }> };
    };

    expect(gatewayExecuteMock).toHaveBeenCalledTimes(1);
    expect(approvalRequests).toEqual([]);
    expect(result.session.messages.at(-1)).toMatchObject({
      role: "assistant",
      content: expect.stringContaining("模型响应中断"),
    });
    expect(result.session.messages.some((message) => message.role === "tool")).toBe(false);
  });

  it("replays completed background output back into the session transcript", async () => {
    loadTurnOutcomeMock.mockReturnValue({
      id: "turn-1",
      backgroundTask: {
        id: "resp_background_1",
        providerFamily: "openai-native",
        protocolTarget: "openai-responses",
        providerResponseId: "resp_background_1",
        status: "in_progress",
        pollAfterMs: 2000,
        startedAt: "2026-04-14T00:00:00.000Z",
        updatedAt: "2026-04-14T00:01:00.000Z",
      },
      capabilityEvents: [
        {
          type: "background_response_started",
          capabilityId: "research-task",
          createdAt: "2026-04-14T00:00:00.000Z",
          payload: {
            responseId: "resp_background_1",
          },
        },
      ],
      citations: [],
    });
    backgroundRetrieveMock.mockResolvedValue({
      id: "resp_background_1",
      status: "completed",
      outputText: "Deep research answer",
      task: {
        id: "resp_background_1",
        providerFamily: "openai-native",
        protocolTarget: "openai-responses",
        providerResponseId: "resp_background_1",
        status: "completed",
        pollAfterMs: 2000,
        startedAt: "2026-04-14T00:00:00.000Z",
        updatedAt: "2026-04-14T00:03:00.000Z",
      },
      result: {
        content: "Deep research answer",
        reasoning: undefined,
        toolCalls: [],
        finishReason: "stop",
        usage: undefined,
        responseId: "resp_background_1",
        requestVariantId: null,
        fallbackReason: null,
        retryCount: 0,
        fallbackEvents: [],
        citations: [
          {
            id: "cite-1",
            url: "https://openai.com/index/introducing-gpt-5-2-codex/",
            title: "Introducing GPT-5.2-Codex",
            domain: "openai.com",
            snippet: "Deep research",
            startIndex: 0,
            endIndex: 13,
            sourceType: "vendor-web-search",
            traceRef: "ws_1",
          },
        ],
        capabilityEvents: [
          {
            type: "web_search_call",
            capabilityId: "search",
            createdAt: "2026-04-14T00:03:00.000Z",
            payload: {
              traceId: "ws_1",
            },
          },
        ],
        backgroundTask: null,
      },
    });

    const ctx: any = {
      runtime: { myClawRootPath: "/tmp", skillsRootPath: "/tmp/skills", sessionsRootPath: "/tmp/sessions", paths: { myClawDir: "/tmp" } },
      state: {
        models: [makeProfile({
          providerFlavor: "openai",
          providerFamily: "openai-native",
          protocolTarget: "openai-responses",
          baseUrl: "https://api.openai.com/v1",
        })],
        sessions: [{
          id: "session-1",
          title: "Test",
          modelProfileId: "profile-1",
          attachedDirectory: null,
          createdAt: "2026-04-10T00:00:00.000Z",
          messages: [
            {
              id: "user-1",
              role: "user",
              content: "research this",
              createdAt: "2026-04-14T00:00:00.000Z",
            },
          ],
          lastTurnOutcomeId: "turn-1",
          backgroundTask: {
            id: "resp_background_1",
            providerFamily: "openai-native",
            protocolTarget: "openai-responses",
            providerResponseId: "resp_background_1",
            status: "in_progress",
            pollAfterMs: 2000,
            startedAt: "2026-04-14T00:00:00.000Z",
            updatedAt: "2026-04-14T00:01:00.000Z",
          },
        }],
        siliconPersons: [], skills: [], workflowDefinitions: {}, workflowRuns: [], activeWorkflowRuns: new Map(), activeSessionRuns: new Map(),
        getDefaultModelProfileId: () => "profile-1", setDefaultModelProfileId: () => {}, getWorkflows: () => [],
        getApprovals: () => ({ mode: "auto-read-only", autoApproveReadOnly: true, autoApproveSkills: true, alwaysAllowedTools: [] }),
        getApprovalRequests: () => [], setApprovalRequests: () => {},
        getPersonalPromptProfile: () => ({ prompt: "", summary: "", tags: [], updatedAt: null }), setPersonalPromptProfile: () => {},
      },
      services: { refreshSkills: async () => [], listMcpServers: () => [], mcpManager: null, appUpdater: { getSnapshot: () => ({ status: "idle" }) } },
      tools: { resolveBuiltinTools: () => [], resolveMcpTools: () => [] },
    };

    registerSessionHandlers(ctx);
    const handler = ipcHandleRegistry.get("session:poll-background-task");
    const result = await handler?.({}, "session-1");

    expect(updateTurnOutcomeMock).toHaveBeenCalledWith(ctx.runtime.paths, expect.objectContaining({
      id: "turn-1",
      backgroundTask: null,
      citations: expect.arrayContaining([
        expect.objectContaining({
          id: "cite-1",
        }),
      ]),
      capabilityEvents: expect.arrayContaining([
        expect.objectContaining({
          type: "background_response_started",
        }),
        expect.objectContaining({
          type: "web_search_call",
        }),
      ]),
      finishReason: "stop",
      responseId: "resp_background_1",
    }));
    expect(ctx.state.sessions[0]).toEqual(expect.objectContaining({
      backgroundTask: null,
    }));
    expect(ctx.state.sessions[0]?.messages).toEqual(expect.arrayContaining([
      expect.objectContaining({
        role: "assistant",
        content: "Deep research answer",
      }),
    ]));
    expect(result).toEqual({
      outcomeId: "turn-1",
      task: null,
      status: "completed",
      outputText: "Deep research answer",
      session: expect.objectContaining({
        id: "session-1",
        backgroundTask: null,
        lastTurnCitations: expect.arrayContaining([
          expect.objectContaining({
            id: "cite-1",
          }),
        ]),
        lastCapabilityEvents: expect.arrayContaining([
          expect.objectContaining({
            type: "background_response_started",
          }),
          expect.objectContaining({
            type: "web_search_call",
          }),
        ]),
      }),
    });
  });
});
