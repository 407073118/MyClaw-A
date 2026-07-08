import { afterEach, describe, expect, it, vi } from "vitest";

import type { ModelProfile } from "@shared/contracts";
import { callModel, buildRequestBodyVariants } from "../src/main/services/model-client";
import { getProviderAdapter } from "../src/main/services/provider-adapters";
import type { ProviderAdapterRequestInput } from "../src/main/services/provider-adapters";
import { buildExecutionPlan } from "../src/main/services/reasoning-runtime";

function createMiniMaxProfile(input: { id: string; apiKey: string }): ModelProfile {
  return {
    id: input.id,
    name: "MiniMax",
    provider: "openai-compatible",
    providerFlavor: "minimax-anthropic",
    vendorFamily: "minimax",
    baseUrl: "https://api.minimaxi.com/v1",
    baseUrlMode: "provider-root",
    apiKey: input.apiKey,
    model: "minimax-text-01",
    headers: {},
    requestBody: {},
  };
}

describe("phase1 golden transcripts", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("freezes the MiniMax replay shape with reasoning preserved in the replay path", () => {
    const profile = createMiniMaxProfile({
      id: "minimax-golden-replay",
      apiKey: "minimax-test-key",
    });
    const executionPlan = buildExecutionPlan({
      profile,
      capability: {
        supportsReasoning: true,
      },
    });

    const variants = buildRequestBodyVariants({
      profile,
      adapterId: executionPlan.adapterId,
      messages: [
        { role: "user", content: "Summarize the prior run" },
        { role: "assistant", content: "Final answer", reasoning: "step one\nstep two" },
      ],
    });

    expect(executionPlan).toMatchObject({
      adapterId: "minimax",
      replayPolicy: "assistant-turn-with-reasoning",
      fallbackAdapterIds: ["openai-compatible"],
    });
    expect(profile.vendorFamily).toBe("minimax");
    expect(variants[0]).toMatchObject({
      messages: [
        { role: "user", content: "Summarize the prior run" },
        { role: "assistant", content: "Final answer", reasoning_content: "step one\nstep two" },
      ],
    });
    expect(variants[0]).not.toHaveProperty("reasoning_split");
  });

  it("freezes the tool-loop reasoning shape through the execution-plan session path", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response([
      'data: {"choices":[{"delta":{"content":"done"},"finish_reason":"stop"}]}',
      "data: [DONE]",
      "",
    ].join("\n"), {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream",
      },
    }));
    vi.stubGlobal("fetch", fetchMock);

    const profile = createMiniMaxProfile({
      id: "minimax-golden-tool-loop",
      apiKey: "minimax-test-key",
    });
    const executionPlan = buildExecutionPlan({
      profile,
      capability: {
        supportsReasoning: true,
      },
    });

    await callModel({
      profile,
      messages: [
        { role: "user", content: "Should we call the weather tool?" },
        {
          role: "assistant",
          content: "",
          reasoning: "Need the tool result before answering.",
          tool_calls: [{
            id: "tool-1",
            type: "function",
            function: {
              name: "lookup_weather",
              arguments: "{\"city\":\"Shanghai\"}",
            },
          }],
        },
        {
          role: "tool",
          tool_call_id: "tool-1",
          content: "{\"temperature\":22}",
        },
      ],
      executionPlan: {
        adapterId: executionPlan.adapterId,
        replayPolicy: executionPlan.replayPolicy,
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);

    const rawRequestBody = fetchMock.mock.calls[0]?.[1]?.body;

    expect(rawRequestBody).toBeTypeOf("string");

    const requestBody = JSON.parse(rawRequestBody) as {
      messages: Array<Record<string, unknown>>;
      reasoning_split?: boolean;
    };

    expect(requestBody.reasoning_split).toBeUndefined();
    expect(requestBody.messages).toEqual([
      { role: "user", content: "Should we call the weather tool?" },
      {
        role: "assistant",
        content: "",
        reasoning_content: "Need the tool result before answering.",
        tool_calls: [{
          id: "tool-1",
          type: "function",
          function: {
            name: "lookup_weather",
            arguments: "{\"city\":\"Shanghai\"}",
          },
        }],
      },
      {
        role: "tool",
        tool_call_id: "tool-1",
        content: "{\"temperature\":22}",
      },
    ]);
  });

  it("freezes the MiniMax downgrade shape as primary then openai-compatible compatibility semantics", () => {
    const profile = createMiniMaxProfile({
      id: "minimax-golden-fallback",
      apiKey: "minimax-test-key",
    });
    const input: ProviderAdapterRequestInput = {
      messages: [{ role: "user", content: "hello" }],
      tools: [{
        type: "function" as const,
        function: {
          name: "lookup_weather",
          description: "Lookup weather",
          parameters: { type: "object", properties: {} },
        },
      }],
    };

    const minimaxAdapter = getProviderAdapter("minimax");
    const compatibilityAdapter = getProviderAdapter("openai-compatible");

    const minimaxReplayMessages = minimaxAdapter.materializeReplayMessages({ profile }, input);
    const minimaxVariants = minimaxAdapter.prepareRequest(
      { profile },
      { ...input, messages: minimaxReplayMessages },
    );
    const compatibilityVariant = compatibilityAdapter.prepareRequest(
      { profile },
      {
        ...input,
        messages: compatibilityAdapter.materializeReplayMessages({ profile }, input),
      },
    )[0];

    expect(minimaxVariants.map((variant) => ({
      id: variant.id,
      fallbackReason: variant.fallbackReason,
    }))).toEqual([
      { id: "primary", fallbackReason: null },
      {
        id: "compatibility-fallback",
        fallbackReason: "minimax_vendor_patch_unsupported",
      },
    ]);
    expect(minimaxVariants[0]?.body).toMatchObject({
      model: "minimax-text-01",
      stream: true,
      tool_choice: "auto",
    });
    expect(minimaxVariants[1]?.body).toMatchObject({
      model: compatibilityVariant?.body.model,
      messages: compatibilityVariant?.body.messages,
      stream: compatibilityVariant?.body.stream,
      tools: compatibilityVariant?.body.tools,
      tool_choice: compatibilityVariant?.body.tool_choice,
    });
    expect(minimaxVariants[1]?.body).not.toHaveProperty("reasoning");
    expect(compatibilityVariant?.body).not.toHaveProperty("reasoning_split");
  });
});
