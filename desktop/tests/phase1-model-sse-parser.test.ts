import { describe, expect, it } from "vitest";

import { consumeSseStream } from "../src/main/services/model-sse-parser";

/** 构造标准 SSE 响应，便于验证 parser 是否能累计多帧内容。 */
function buildSseResponse(lines: string[]): Response {
  return new Response(lines.join("\n"), {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream",
    },
  });
}

describe("phase1 model sse parser", () => {
  it("accumulates content and reasoning deltas from multiple frames", async () => {
    const result = await consumeSseStream(buildSseResponse([
      'data: {"choices":[{"delta":{"content":"hel","reasoning_content":"step "}}]}',
      'data: {"choices":[{"delta":{"content":"lo","reasoning_content":"one"}}]}',
      "data: [DONE]",
      "",
    ]));

    expect(result.content).toBe("hello");
    expect(result.reasoning).toBe("step one");
  });

  it("accumulates tool call arguments by index", async () => {
    const result = await consumeSseStream(buildSseResponse([
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"tool-1","function":{"name":"search","arguments":"{\\"q\\":\\"" }}]}}]}',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"weather\\"}"}}]},"finish_reason":"tool_calls"}]}',
      "data: [DONE]",
      "",
    ]));

    expect(result.toolCalls).toEqual([{
      id: "tool-1",
      name: "search",
      argumentsJson: "{\"q\":\"weather\"}",
      input: { q: "weather" },
    }]);
    expect(result.finishReason).toBe("tool_calls");
  });

  it("supports legacy function_call deltas on compatible SSE streams", async () => {
    const result = await consumeSseStream(buildSseResponse([
      'data: {"choices":[{"delta":{"function_call":{"name":"search","arguments":"{\\"q\\":\\"" }}}]}',
      'data: {"choices":[{"delta":{"function_call":{"arguments":"legacy\\"}"}},"finish_reason":"function_call"}]}',
      "data: [DONE]",
      "",
    ]));

    expect(result.toolCalls).toEqual([{
      id: expect.stringMatching(/^toolcall-/),
      name: "search",
      argumentsJson: "{\"q\":\"legacy\"}",
      input: { q: "legacy" },
    }]);
    expect(result.finishReason).toBe("tool_calls");
  });

  it("diagnoses DSML-like tool calls emitted as assistant text instead of executing them", async () => {
    const result = await consumeSseStream(buildSseResponse([
      "data: {\"choices\":[{\"delta\":{\"content\":\"<｜｜DSML｜｜tool_calls>\\n<｜｜DSML｜｜invoke name=\\\"web_search\\\">\\n<｜｜DSML｜｜parameter name=\\\"query\\\" string=\\\"true\\\">A股 今日行情</｜｜DSML｜｜parameter>\\n<｜｜DSML｜｜parameter name=\\\"count\\\" string=\\\"false\\\">5</｜｜DSML｜｜parameter>\\n</｜｜DSML｜｜invoke>\\n</｜｜DSML｜｜tool_calls>\"},\"finish_reason\":\"stop\"}]}",
      "data: [DONE]",
      "",
    ]));

    expect(result.toolCalls).toEqual([]);
    expect(result.content).toContain("Unsupported textual tool-call syntax");
    expect(result.content).toContain("web_search");
    expect(result.content).not.toContain("<｜｜DSML｜｜invoke");
  });

  it("parses DeepSeek prompt cache usage from SSE usage frames", async () => {
    const result = await consumeSseStream(
      buildSseResponse([
        'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1000,"completion_tokens":80,"total_tokens":1080,"prompt_cache_hit_tokens":750,"prompt_cache_miss_tokens":250}}',
        "data: [DONE]",
        "",
      ]),
      undefined,
      undefined,
      { vendorFamily: "deepseek" },
    );

    expect(result.usage?.cacheHitInputTokens).toBe(750);
    expect(result.usage?.cacheMissInputTokens).toBe(250);
  });
});
