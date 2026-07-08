import { afterEach, describe, expect, it, vi } from "vitest";

import { composePromptSections, renderPromptSections } from "../../../src/main/services/model-runtime/prompt-composer";
import type { ChatSession } from "@shared/contracts";

const session: ChatSession = {
  id: "session-1",
  title: "Prompt",
  modelProfileId: "profile-1",
  attachedDirectory: "/repo",
  createdAt: "2026-04-10T00:00:00.000Z",
  messages: [],
};

describe("prompt composer", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders layered sections with family overlay", () => {
    const sections = composePromptSections({
      session,
      workingDir: "/repo",
      providerFamily: "qwen-dashscope",
      experienceProfileId: "qwen-best",
      promptPolicyId: "qwen.responses.default",
      toolPolicyId: "qwen.tools.conservative",
      reasoningProfileId: "qwen.reasoning.responses",
      gitBranch: "main",
      enrichedContextBlock: "Context block",
      skills: [],
      mcpTools: [],
    });
    const rendered = renderPromptSections(sections);

    expect(sections.some((section) => section.layer === "family-overlay")).toBe(true);
    expect(rendered).toContain("Provider family: qwen-dashscope");
    expect(rendered).toContain("Prefer Qwen-native Responses features first, including continuation and vendor-native search/extractor tools.");
    expect(rendered).toContain("Prefer explicit tool intent and Responses-native continuation before execution.");
    // 工具分类引导始终包含完整工具列表；实际可用工具由 tool schema 层的 policy 过滤控制
    expect(rendered).toContain("fs_read");
    expect(rendered).toContain("git_status");
    expect(rendered).toContain("Tool policy: qwen.tools.conservative");
    expect(rendered).toContain("Reasoning profile: qwen.reasoning.responses");
    expect(rendered).toContain("Map effort into Qwen enable_thinking/thinking_budget and avoid forced tool_choice while thinking is enabled.");
    expect(rendered).toContain("Git branch: main");
    // Task planning 引导必须包含工具名，但不应强制普通请求先停在计划阶段
    expect(rendered).toContain("task_create");
    expect(rendered).not.toContain("This is your primary workflow");
    expect(rendered).not.toContain("Phase 1: Planning");
    expect(rendered).toContain("calendar_event_create");
    expect(rendered).toContain("reminder_create");
    expect(rendered).toContain("schedule_job_create");
    expect(rendered).toContain("today_brief_get");
    expect(rendered).toContain("Use `calendar_event_create` for meetings/reviews/appointments");
  });

  it("does not add a private MiniMax planning overlay to public-compatible routes", () => {
    const minimaxRendered = renderPromptSections(composePromptSections({
      session,
      workingDir: "/repo",
      providerFamily: "generic-openai-compatible",
      experienceProfileId: "balanced",
      promptPolicyId: "minimax.compat.default",
      toolPolicyId: "minimax.tools.compat",
      reasoningProfileId: "minimax.reasoning.compat",
      reasoningEffort: "high",
      protocolTarget: "openai-responses",
      deploymentProfile: "public",
      skills: [],
      mcpTools: [],
    } as any));

    expect(minimaxRendered).not.toContain("MiniMax Responses Deep Planning Controller");
    expect(minimaxRendered).not.toContain("For research, analysis, comparison, or report requests, the first round is planning-only.");

    const controlRendered = renderPromptSections(composePromptSections({
      session,
      workingDir: "/repo",
      providerFamily: "generic-openai-compatible",
      experienceProfileId: "balanced",
      promptPolicyId: "minimax.compat.default",
      toolPolicyId: "minimax.tools.compat",
      reasoningProfileId: "minimax.reasoning.compat",
      reasoningEffort: "high",
      protocolTarget: "openai-chat-compatible",
      deploymentProfile: "public",
      skills: [],
      mcpTools: [],
    } as any));

    expect(controlRendered).not.toContain("MiniMax Responses Deep Planning Controller");
  });

  it("does not advertise callable tools when provider policy disabled every tool", () => {
    const rendered = renderPromptSections(composePromptSections({
      session,
      workingDir: "/repo",
      providerFamily: "deepseek",
      experienceProfileId: "balanced",
      promptPolicyId: "deepseek.compat.default",
      toolPolicyId: "deepseek.tools.full",
      reasoningProfileId: "deepseek.reasoning.native",
      reasoningEffort: "medium",
      protocolTarget: "openai-chat-compatible",
      skills: [],
      mcpTools: [],
      availableToolNames: [],
    } as any));

    expect(rendered).toContain("No tool calls are available in this turn");
    expect(rendered).not.toContain("web_search");
    expect(rendered).not.toContain("fs_read");
    expect(rendered).not.toContain("task_create");
  });

  it("treats the injected runtime date as today instead of the model knowledge cutoff", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-26T09:30:00+08:00"));

    const rendered = renderPromptSections(composePromptSections({
      session,
      workingDir: "/repo",
      providerFamily: "deepseek",
      experienceProfileId: "balanced",
      reasoningEffort: "medium",
      protocolTarget: "openai-chat-compatible",
      skills: [],
      mcpTools: [],
      availableToolNames: ["web_search"],
    } as any));

    expect(rendered).toContain("Runtime current date");
    expect(rendered).toContain("2026-06-26");
    expect(rendered).toContain("Treat user phrases like today, 今日, 今天, latest, current, 实时 as referring to this runtime date");
    expect(rendered).toContain("Do not call this date future");
    expect(rendered).toContain("training cutoff");
  });

  it("uses one runtime timezone for both current date and current time near midnight", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-25T16:30:00.000Z"));

    const rendered = renderPromptSections(composePromptSections({
      session,
      workingDir: "/repo",
      providerFamily: "deepseek",
      experienceProfileId: "balanced",
      reasoningEffort: "medium",
      protocolTarget: "openai-chat-compatible",
      runtimeTimeZone: "Asia/Shanghai",
      skills: [],
      mcpTools: [],
      availableToolNames: ["web_search"],
    } as any));

    expect(rendered).toContain("Runtime timezone: Asia/Shanghai");
    expect(rendered).toContain("Runtime current date: 2026-06-26");
    expect(rendered).toContain("Runtime current time: 00:30:00");
    expect(rendered).not.toContain("Runtime current date: 2026-06-25");
  });

  it("makes web_search availability explicit for realtime market requests", () => {
    const rendered = renderPromptSections(composePromptSections({
      session,
      workingDir: "/repo",
      providerFamily: "deepseek",
      experienceProfileId: "balanced",
      reasoningEffort: "medium",
      protocolTarget: "openai-chat-compatible",
      skills: [],
      mcpTools: [],
      availableToolNames: ["web_search"],
    } as any));

    expect(rendered).toContain("Available callable tools in this turn: web_search");
    expect(rendered).toContain("Do not claim that you have no web, browser, realtime, or search tools when this list includes one");
    expect(rendered).toContain("For current, latest, today, realtime, market, price, news, weather, schedule, or other time-sensitive requests, call an available search/fetch/browser tool before answering");
    expect(rendered).not.toContain("3× fs_read");
    expect(rendered).not.toContain("git status + file content");
    expect(rendered).not.toContain("No tool calls are available in this turn");
  });

  it("prefers a structured capability surface over legacy available tool names", () => {
    const rendered = renderPromptSections(composePromptSections({
      session,
      workingDir: "/repo",
      providerFamily: "qwen-native",
      experienceProfileId: "qwen-best",
      reasoningEffort: "medium",
      protocolTarget: "openai-chat-compatible",
      skills: [],
      mcpTools: [],
      availableToolNames: [],
      capabilitySurface: {
        runtimeClock: {
          timeZone: "Asia/Shanghai",
          currentDate: "2026-06-26",
          currentTime: "09:30:00",
          generatedAt: "2026-06-26T01:30:00.000Z",
          relativeDateInstruction: "Treat user phrases like today, 今日, 今天, latest, current, 实时 as referring to this runtime date unless the user gives a different date.",
        },
        callableTools: [
          { name: "fs_read", source: "managed-local", invocation: "function" },
        ],
        providerCapabilities: [
          {
            name: "web_search",
            capabilityId: "search",
            providerFamily: "qwen-native",
            protocolTarget: "openai-chat-compatible",
            nativeToolName: "enable_search",
            invocation: "request-flag",
          },
        ],
        realtimeRetrieval: {
          available: true,
          source: "provider-native",
          preferredToolName: "web_search",
          toolNames: ["web_search"],
          reason: "native_web_search_available",
        },
      },
    } as any));

    expect(rendered).toContain("Runtime timezone: Asia/Shanghai");
    expect(rendered).toContain("Runtime current date: 2026-06-26");
    expect(rendered).toContain("Available callable tools in this turn: fs_read");
    expect(rendered).toContain("Available provider-native capabilities in this turn: web_search");
    expect(rendered).toContain("Realtime retrieval in this turn: available via web_search");
    expect(rendered).not.toContain("Available callable tools in this turn: web_search");
    expect(rendered).not.toContain("Need to search 2 topics? → 2× web_search");
    expect(rendered).not.toContain("`web_search` — Search the web for current information.");
    expect(rendered).not.toContain("No tool calls are available in this turn");
  });
});
