/**
 * 识别模型把工具调用写成正文的退化输出。
 *
 * DeepSeek / OpenAI-compatible / Anthropic 的真实工具调用都应该走结构化字段，
 * 这里只做诊断，不把正文 XML/DSML 当成可执行工具，避免绕过审批和参数校验。
 */

const TEXTUAL_TOOL_CALL_PATTERNS = [
  /<\s*[｜|]{0,2}\s*DSML\s*[｜|]{0,2}\s*tool_calls/i,
  /<\s*tool_calls?\b/i,
  /<\s*function_call\b/i,
  /<[^>]*\binvoke\b[^>]*\bname\s*=/i,
  /<[^>]*\btool_call\b[^>]*>/i,
];

/** 判断正文是否疑似包含伪工具调用语法。 */
export function containsTextualToolCallSyntax(content: string): boolean {
  if (!content.trim()) return false;
  return TEXTUAL_TOOL_CALL_PATTERNS.some((pattern) => pattern.test(content));
}

/** 从伪工具调用正文中提取可能的工具名，便于返回给模型自纠。 */
function extractTextualToolNames(content: string): string[] {
  const names = new Set<string>();
  const invokeNameAttr = /<[^>]*\binvoke\b[^>]*\bname\s*=\s*["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = invokeNameAttr.exec(content)) !== null) {
    const name = match[1]?.trim();
    if (name) names.add(name);
  }

  const tagToolName = /<\s*([a-zA-Z][a-zA-Z0-9_]*(?:__[a-zA-Z0-9_]+)?)\b/g;
  while ((match = tagToolName.exec(content)) !== null) {
    const name = match[1]?.trim();
    if (name && name.includes("__") && name !== "tool_calls" && name !== "tool_call" && name !== "function_call") {
      names.add(name);
    }
  }

  return [...names];
}

/** 把伪工具调用正文替换成不会触发误解的诊断文本。 */
export function diagnoseTextualToolCallContent(
  content: string,
  context: { source: string },
): string {
  if (!containsTextualToolCallSyntax(content)) {
    return content;
  }

  const toolNames = extractTextualToolNames(content);
  console.warn("[tool-call-diagnostics] 检测到模型把工具调用写入正文，已替换为协议诊断", {
    source: context.source,
    detectedToolNames: toolNames,
    contentSnippet: content.slice(0, 300),
  });

  return [
    "Unsupported textual tool-call syntax.",
    "The model returned a tool call as assistant text instead of using the provider's structured tool_calls channel.",
    `Detected tool name(s): ${toolNames.length > 0 ? toolNames.join(", ") : "unknown"}.`,
    "Retry the request with structured JSON tool calls from the model API; do not execute this text as a tool result.",
  ].join("\n");
}
