import { randomUUID } from "node:crypto";

import type {
  BackgroundTaskHandle,
  CapabilityExecutionRoute,
  CanonicalToolSpec,
  CanonicalTurnContent,
  ExecutionPlan,
  ModelProfile,
  TurnActualExecutionPath,
  TurnExecutionPlan,
  TurnFallbackEvent,
  TurnOutcome,
} from "@shared/contracts";
import type { MyClawPaths } from "../directory-service";
import type { ArtifactManager } from "../artifact-manager";
import type { ChatMessage as ModelChatMessage, ModelCallResult } from "../model-client";
import { resolveModelCapability } from "../model-capability-resolver";

import {
  buildCanonicalTurnContent,
  canonicalTurnContentToLegacyMessages,
} from "./canonical-turn-content";
import { buildPromptCacheKey, hashCacheStableValue } from "./provider-cache-orchestrator";
import { renderPromptSectionsByCacheTier } from "./prompt-composer";
import { resolveProtocolDriver, type ProtocolExecutionOutput } from "./protocols";
import type { ProviderRolloutFlags, VendorProtocolRolloutFlags } from "./rollout-gates";
import { resolveEffectiveExecutionRolloutGate } from "./rollout-gates";
import { buildTurnTelemetryEvent } from "./telemetry";
import { filterRegistryForMoonshotFormula, isMoonshotFormulaToolStackActive } from "./moonshot-formula-tools";
import { createToolMiddleware, type CompiledToolBundle, type ToolMiddleware } from "./tool-middleware";
import { resolveProviderToolPolicy } from "./provider-tool-policy";
import {
  buildCanonicalToolRegistry,
  hydrateCanonicalToolRegistryFromLegacyTools,
} from "./tool-registry";
import { resolveTurnExecutionPlan } from "./turn-execution-plan-resolver";
import { saveTurnOutcome } from "./turn-outcome-store";
import type { ComputerActionHarness } from "./computer-action-harness";

export type ExecutionGatewayInput = {
  mode?: "legacy" | "canonical";
  profile: ModelProfile;
  plan?: TurnExecutionPlan | ExecutionPlan;
  executionPlan?: TurnExecutionPlan | ExecutionPlan | null;
  modelProfileId?: string;
  content?: CanonicalTurnContent | null;
  previousResponseId?: string | null;
  messages?: ModelChatMessage[];
  tools?: Array<{ type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } }>;
  toolSpecs?: CanonicalToolSpec[];
  workingDir?: string;
  signal?: AbortSignal;
  onDelta?: (delta: { content?: string; reasoning?: string }) => void;
  onToolCallDelta?: (delta: { toolCallId: string; name: string; argumentsDelta: string }) => void;
  sessionId?: string | null;
  workflowRunId?: string | null;
};

export type ExecutionGatewayResult = ProtocolExecutionOutput & {
  plan: TurnExecutionPlan;
  providerFamily: TurnExecutionPlan["providerFamily"];
  protocolTarget: TurnExecutionPlan["protocolTarget"];
  capabilityRoutes: NonNullable<TurnExecutionPlan["capabilityRoutes"]>;
  actualExecutionPath: TurnActualExecutionPath;
  toolBundle: CompiledToolBundle;
  latencyMs: number;
  outcome: TurnOutcome;
  outcomeId: string;
  requestShape: Record<string, unknown>;
};

export type ExecutionGatewayDeps = {
  paths?: MyClawPaths;
  artifactManager?: ArtifactManager;
  rolloutFlags?: ProviderRolloutFlags;
  vendorProtocolFlags?: VendorProtocolRolloutFlags;
  toolMiddleware?: ToolMiddleware;
  computerHarness?: ComputerActionHarness;
};

export type ResolvedTurnRuntimeClock = {
  timeZone: string;
  currentDate: string;
  currentTime: string;
  generatedAt: string;
  relativeDateInstruction: string;
};

export type ResolvedTurnCallableTool = {
  name: string;
  source: "managed-local";
  invocation: "function";
};

export type ResolvedTurnProviderCapability = {
  name: string;
  capabilityId: CapabilityExecutionRoute["capabilityId"];
  providerFamily: CapabilityExecutionRoute["providerFamily"];
  protocolTarget: CapabilityExecutionRoute["protocolTarget"];
  nativeToolName: string | null;
  invocation: "built-in-tool" | "request-flag" | "provider-native";
};

export type ResolvedTurnRealtimeRetrieval = {
  available: boolean;
  source: "callable-tool" | "provider-native" | "none";
  preferredToolName: string | null;
  toolNames: string[];
  reason: string;
};

export type ResolvedTurnCapabilitySurface = {
  runtimeClock: ResolvedTurnRuntimeClock;
  callableTools: ResolvedTurnCallableTool[];
  providerCapabilities: ResolvedTurnProviderCapability[];
  realtimeRetrieval: ResolvedTurnRealtimeRetrieval;
};

function isTurnExecutionPlan(plan: TurnExecutionPlan | ExecutionPlan): plan is TurnExecutionPlan {
  return Object.prototype.hasOwnProperty.call(plan, "legacyExecutionPlan");
}

function mergeFallbackEvents(
  preparedFallbacks: TurnFallbackEvent[],
  result: ProtocolExecutionOutput,
): TurnFallbackEvent[] {
  return [...preparedFallbacks, ...(result.fallbackEvents ?? [])];
}

function normalizeModelCallResult(result: ModelCallResult): ProtocolExecutionOutput {
  return {
    content: result.content,
    reasoning: result.reasoning,
    toolCalls: result.toolCalls,
    finishReason: result.finishReason,
    streamCompleted: result.streamCompleted,
    usage: result.usage,
    responseId: null,
    requestVariantId: result.transport?.requestVariantId ?? "primary",
    fallbackReason: result.transport?.fallbackReason ?? null,
    retryCount: result.transport?.retryCount ?? 0,
    transportTimings: result.transport?.timings,
    fallbackEvents: result.transport?.fallbackEvents ?? [],
    citations: [],
    capabilityEvents: [],
    backgroundTask: null,
  };
}

/** 为 legacy shim 补齐协议层元数据，避免观测层只看到底层 transport 的 primary 标签。 */
function applyLegacyProtocolMetadata(
  plan: TurnExecutionPlan,
  result: ProtocolExecutionOutput,
): ProtocolExecutionOutput {
  const shouldPromoteProtocolTarget = (result.requestVariantId === undefined || result.requestVariantId === null || result.requestVariantId === "primary")
    && plan.protocolTarget !== "openai-chat-compatible";

  if (!shouldPromoteProtocolTarget) {
    return result;
  }

  return {
    ...result,
    requestVariantId: plan.protocolTarget,
  };
}

function buildCanonicalInput(input: ExecutionGatewayInput, plan: TurnExecutionPlan): CanonicalTurnContent {
  if (input.content) {
    return input.content;
  }

  return buildCanonicalTurnContent({
    systemSections: [],
    legacyMessages: input.messages ?? [],
    replayPolicy: plan.legacyExecutionPlan.replayPolicy,
  });
}

/** 当厂商原生 search 可用时，过滤掉会与 built-in tool 重名的本地回退工具。 */
function filterRegistryForCapabilityRoutes(
  registry: CanonicalToolSpec[],
  capabilityRoutes: CapabilityExecutionRoute[] | undefined,
): CanonicalToolSpec[] {
  const nativeSearchEnabled = capabilityRoutes?.some((route) =>
    route.capabilityId === "search"
    && route.routeType === "vendor-native",
  ) ?? false;

  const deduplicatedRegistry = nativeSearchEnabled
    ? registry.filter((tool) => tool.name !== "web_search")
    : registry;

  if (isMoonshotFormulaToolStackActive(capabilityRoutes)) {
    return filterRegistryForMoonshotFormula(deduplicatedRegistry, capabilityRoutes);
  }

  return deduplicatedRegistry;
}

function resolveToolStackSource(capabilityRoutes: CapabilityExecutionRoute[] | undefined): TurnOutcome["toolStackSource"] {
  const toolStackSources = new Set(
    (capabilityRoutes ?? [])
      .map((route) => route.toolStackSource)
      .filter((value): value is NonNullable<TurnOutcome["toolStackSource"]> => !!value && value !== "none"),
  );

  if (toolStackSources.has("vendor-native") && toolStackSources.has("managed-local")) {
    return "hybrid";
  }
  if (toolStackSources.has("vendor-native")) {
    return "vendor-native";
  }
  if (toolStackSources.has("managed-local")) {
    return "managed-local";
  }
  return "none";
}

function resolveActiveNativeToolStackId(
  plan: TurnExecutionPlan,
  capabilityRoutes: CapabilityExecutionRoute[] | undefined,
): string | null {
  return capabilityRoutes?.find((route) => route.nativeToolStackId)?.nativeToolStackId
    ?? plan.nativeToolStackId
    ?? null;
}

function buildToolBundle(
  input: ExecutionGatewayInput,
  plan: TurnExecutionPlan,
  toolMiddleware: ToolMiddleware,
): CompiledToolBundle {
  const registry = filterRegistryForCapabilityRoutes(input.toolSpecs
    ?? (input.tools
      ? hydrateCanonicalToolRegistryFromLegacyTools(input.tools as any)
      : input.workingDir
        ? buildCanonicalToolRegistry(input.workingDir, undefined, undefined, plan.toolPolicyId)
        : []), plan.capabilityRoutes);

  const capability = resolveModelCapability(input.profile).planningCapability;
  const providerToolPolicy = resolveProviderToolPolicy({
    providerFamily: plan.providerFamily,
    protocolTarget: plan.protocolTarget,
    vendorFamily: plan.vendorFamily,
    capability,
    deploymentProfile: plan.deploymentProfile ?? input.profile.deploymentProfile ?? null,
  });

  return toolMiddleware.compileForPolicy(registry, plan.toolCompileTarget, providerToolPolicy);
}

function buildOutcome(input: {
  outcomeId: string;
  plan: TurnExecutionPlan;
  profile: ModelProfile;
  result: ProtocolExecutionOutput;
  content: CanonicalTurnContent;
  latencyMs: number;
  sessionId?: string | null;
  workflowRunId?: string | null;
  toolBundle: CompiledToolBundle;
  startedAt: string;
  finishedAt: string;
  fallbackEvents: TurnFallbackEvent[];
  actualExecutionPath: TurnActualExecutionPath;
}): TurnOutcome {
  const cachePlan = buildOutcomeCachePlanSnapshot({
    content: input.content,
    profile: input.profile,
    toolBundle: input.toolBundle,
  });
  const outcome: TurnOutcome = {
    id: input.outcomeId,
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    ...(input.workflowRunId ? { workflowRunId: input.workflowRunId } : {}),
    providerFamily: input.plan.providerFamily,
    vendorFamily: input.plan.vendorFamily,
    protocolTarget: input.plan.protocolTarget,
    modelProfileId: input.profile.id,
    experienceProfileId: input.plan.experienceProfileId,
    promptPolicyId: input.plan.promptPolicyId,
    taskPolicyId: input.plan.taskPolicyId,
    toolPolicyId: input.plan.toolPolicyId,
    contextPolicyId: input.plan.contextPolicyId,
    reliabilityPolicyId: input.plan.reliabilityPolicyId,
    requestVariantId: input.result.requestVariantId ?? null,
    fallbackReason: input.result.fallbackReason ?? null,
    fallbackEvents: input.fallbackEvents,
    retryCount: input.result.retryCount,
    toolCompileMode: input.toolBundle.compileMode,
    replayMode: input.plan.replayMode,
    reasoningEnabled: input.plan.reasoningEnabled,
    thinkingControlKind: input.plan.thinkingControlKind,
    toolChoiceConstraint: input.plan.toolChoiceConstraint,
    nativeToolStackId: resolveActiveNativeToolStackId(input.plan, input.plan.capabilityRoutes),
    toolStackSource: resolveToolStackSource(input.plan.capabilityRoutes),
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    success: input.result.finishReason !== "error",
    finishReason: input.result.finishReason ?? null,
    latencyMs: input.latencyMs,
    transportTimings: input.result.transportTimings,
    usage: input.result.usage,
    responseId: input.result.responseId ?? null,
    actualExecutionPath: input.actualExecutionPath,
    stablePrefixHash: cachePlan.stablePrefixHash,
    toolBundleHash: cachePlan.toolBundleHash,
    promptCacheKey: cachePlan.promptCacheKey,
    toolCallCount: input.result.toolCalls.length,
    toolSuccessCount: 0,
    contextStability: (input.result.fallbackEvents?.length ?? 0) === 0 && !input.result.fallbackReason,
    citations: input.result.citations ?? [],
    capabilityEvents: input.result.capabilityEvents ?? [],
    computerCalls: input.result.computerCalls ?? [],
    backgroundTask: input.result.backgroundTask ?? null,
    telemetryTags: input.plan.telemetryTags,
  };

  outcome.telemetry = buildTurnTelemetryEvent({
    plan: input.plan,
    outcome,
    fallbackEvents: input.fallbackEvents,
  });

  return outcome;
}

/** 生成 outcome 中的缓存计划快照，方便事后核对缓存是否因为前缀或工具变化失效。 */
function buildOutcomeCachePlanSnapshot(input: {
  content: CanonicalTurnContent;
  profile: ModelProfile;
  toolBundle: CompiledToolBundle;
}): {
  stablePrefixHash: string;
  toolBundleHash: string;
  promptCacheKey: string;
} {
  const rendered = renderPromptSectionsByCacheTier(input.content.systemSections);
  const stablePrefixHash = hashCacheStableValue(rendered.stablePrefixText);
  const toolBundleHash = input.toolBundle.toolBundleHash ?? hashCacheStableValue(input.toolBundle.tools);
  const promptCacheKey = buildPromptCacheKey({
    profileId: input.profile.id,
    stablePrefixHash,
    toolBundleHash,
  });

  console.info("[execution-gateway] 已记录模型缓存计划快照", {
    profileId: input.profile.id,
    stablePrefixHash,
    toolBundleHash,
    promptCacheKey,
  });

  return { stablePrefixHash, toolBundleHash, promptCacheKey };
}

/** 创建共享执行网关：先收敛 legacy shim，再承接 canonical plan / family / protocol 层。 */
/** 解析 legacy shim 实际发给兼容客户端的工具，确保无工具模型不能被原始入参绕过。 */
function resolveLegacyShimTools(
  input: ExecutionGatewayInput,
  toolBundle: CompiledToolBundle,
): unknown[] {
  const policy = toolBundle.providerToolPolicy;
  if (policy?.fallbackBehavior === "disable-tools" || policy?.unsupportedFields.includes("tools")) {
    return [];
  }
  if (policy?.toolDefinitionShape === "anthropicInputSchema") {
    return toolBundle.tools;
  }
  if (policy?.toolDefinitionShape === "openaiChatFunction") {
    return toolBundle.tools as Array<{
      type: "function";
      function: { name: string; description: string; parameters: Record<string, unknown> };
    }>;
  }
  return input.tools ?? [];
}

/** 从最终 wire tools 中提取模型本轮真的能调用的函数名。 */
function extractCompiledToolNames(tools: unknown[]): string[] {
  const names = new Set<string>();
  for (const tool of tools) {
    if (!tool || typeof tool !== "object" || Array.isArray(tool)) continue;
    const record = tool as Record<string, unknown>;
    const fn = record.function && typeof record.function === "object"
      ? record.function as Record<string, unknown>
      : null;
    if (fn && typeof fn.name === "string" && fn.name.trim()) {
      names.add(fn.name.trim());
      continue;
    }
    if (record.type === "function" && typeof record.name === "string" && record.name.trim()) {
      names.add(record.name.trim());
      continue;
    }
    if (typeof record.name === "string" && record.name.trim()) {
      names.add(record.name.trim());
    }
  }
  return [...names];
}

/** 构建运行时时钟，保证日期和时间始终来自同一个 IANA 时区。 */
function buildResolvedRuntimeClock(now: Date = new Date(), runtimeTimeZone?: string | null): ResolvedTurnRuntimeClock {
  const fallbackTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const requestedTimeZone = runtimeTimeZone?.trim() || fallbackTimeZone || "UTC";
  let effectiveTimeZone = requestedTimeZone;
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: effectiveTimeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
  } catch (error) {
    console.warn("[execution-gateway] 运行时时区无效，能力面已回退到本机时区", {
      runtimeTimeZone,
      fallbackTimeZone,
      error: error instanceof Error ? error.message : String(error),
    });
    effectiveTimeZone = fallbackTimeZone || "UTC";
    parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: effectiveTimeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
  }
  const values = new Map(parts.map((part) => [part.type, part.value]));
  return {
    timeZone: effectiveTimeZone,
    currentDate: `${values.get("year")}-${values.get("month")}-${values.get("day")}`,
    currentTime: `${values.get("hour")}:${values.get("minute")}:${values.get("second")}`,
    generatedAt: now.toISOString(),
    relativeDateInstruction: "Treat user phrases like today, 今日, 今天, latest, current, 实时 as referring to this runtime date unless the user gives a different date.",
  };
}

/** 归一化厂商 native 名称，避免 request flag 泄漏成用户不可理解的工具名。 */
function normalizeNativeCapabilityName(route: CapabilityExecutionRoute): string | null {
  if (route.nativeToolName === "enable_search") return "web_search";
  if (route.nativeToolName === "enable_code_interpreter") return "code_interpreter";
  if (route.capabilityId === "search") return "web_search";
  if (route.capabilityId === "page-read") return "web_extractor";
  if (route.capabilityId === "knowledge-retrieval") return "file_search";
  return route.nativeToolName?.trim() || null;
}

/** 判断 native 能力应如何被模型理解：函数式 built-in、request flag，或普通 provider 能力。 */
function resolveProviderCapabilityInvocation(nativeToolName: string | null | undefined): ResolvedTurnProviderCapability["invocation"] {
  if (nativeToolName?.startsWith("enable_")) return "request-flag";
  if (nativeToolName === "web_search" || nativeToolName === "web_extractor" || nativeToolName === "file_search" || nativeToolName === "computer" || nativeToolName === "code_interpreter") {
    return "built-in-tool";
  }
  return "provider-native";
}

/** 将 capability routes 转成 prompt 可消费的 provider-native 能力列表。 */
function resolveProviderCapabilities(capabilityRoutes: TurnExecutionPlan["capabilityRoutes"]): ResolvedTurnProviderCapability[] {
  const capabilities = new Map<string, ResolvedTurnProviderCapability>();
  for (const route of capabilityRoutes ?? []) {
    if (route.routeType !== "vendor-native") continue;
    const name = normalizeNativeCapabilityName(route);
    if (!name) continue;
    const key = `${route.capabilityId}:${name}`;
    capabilities.set(key, {
      name,
      capabilityId: route.capabilityId,
      providerFamily: route.providerFamily,
      protocolTarget: route.protocolTarget,
      nativeToolName: route.nativeToolName ?? null,
      invocation: resolveProviderCapabilityInvocation(route.nativeToolName),
    });
  }
  return [...capabilities.values()].sort((left, right) => left.name.localeCompare(right.name));
}

/** 把厂商原生 capability route 映射回 prompt 可理解的能力名。 */
function extractNativeCapabilityToolNames(capabilityRoutes: TurnExecutionPlan["capabilityRoutes"]): string[] {
  const names = new Set<string>();
  for (const route of capabilityRoutes ?? []) {
    if (route.routeType !== "vendor-native") continue;
    if (route.capabilityId === "search") {
      names.add("web_search");
    }
    if (route.capabilityId === "page-read") {
      names.add("web_extractor");
    }
    if (route.capabilityId === "knowledge-retrieval") {
      names.add("file_search");
    }
    if (route.nativeToolName === "web_search" || route.nativeToolName === "enable_search") {
      names.add("web_search");
    }
  }
  return [...names];
}

/** 判断工具名是否代表实时/当前信息检索能力。 */
function isRealtimeRetrievalToolName(name: string): boolean {
  return name === "web_search"
    || name === "web_extractor"
    || name === "http_fetch"
    || name === "browser_open"
    || name === "browser_snapshot"
    || name.startsWith("browser_");
}

/** 解析实时检索能力，排除 computer/code_interpreter 等非检索 native 能力。 */
function resolveRealtimeRetrieval(input: {
  callableTools: ResolvedTurnCallableTool[];
  providerCapabilities: ResolvedTurnProviderCapability[];
}): ResolvedTurnRealtimeRetrieval {
  const callableNames = input.callableTools.map((tool) => tool.name).filter(isRealtimeRetrievalToolName);
  const providerNames = input.providerCapabilities
    .filter((capability) => capability.capabilityId === "search" || capability.capabilityId === "page-read")
    .map((capability) => capability.name)
    .filter(isRealtimeRetrievalToolName);
  const names = [...new Set([...providerNames, ...callableNames])].sort((left, right) => left.localeCompare(right));
  if (names.length === 0) {
    return {
      available: false,
      source: "none",
      preferredToolName: null,
      toolNames: [],
      reason: "no_realtime_retrieval_capability",
    };
  }
  const preferredToolName = names.includes("web_search") ? "web_search" : names[0] ?? null;
  const source = providerNames.length > 0 ? "provider-native" : "callable-tool";
  return {
    available: true,
    source,
    preferredToolName,
    toolNames: names,
    reason: source === "provider-native" ? "provider_native_realtime_retrieval_available" : "callable_realtime_retrieval_available",
  };
}

/** 解析本轮统一能力面，供 prompt 与 request body 使用同一套事实。 */
export function resolveTurnCapabilitySurface(input: {
  profile: ModelProfile;
  plan: TurnExecutionPlan;
  tools?: ExecutionGatewayInput["tools"];
  toolSpecs?: CanonicalToolSpec[];
  workingDir?: string;
  toolMiddleware?: ToolMiddleware;
  now?: Date;
  runtimeTimeZone?: string | null;
}): ResolvedTurnCapabilitySurface {
  const toolBundle = buildToolBundle({
    profile: input.profile,
    plan: input.plan,
    tools: input.tools,
    toolSpecs: input.toolSpecs,
    workingDir: input.workingDir,
  }, input.plan, input.toolMiddleware ?? createToolMiddleware());
  const callableTools = extractCompiledToolNames(toolBundle.tools)
    .sort((left, right) => left.localeCompare(right))
    .map((name): ResolvedTurnCallableTool => ({
      name,
      source: "managed-local",
      invocation: "function",
    }));
  const providerCapabilities = resolveProviderCapabilities(input.plan.capabilityRoutes);
  return {
    runtimeClock: buildResolvedRuntimeClock(input.now ?? new Date(), input.runtimeTimeZone),
    callableTools,
    providerCapabilities,
    realtimeRetrieval: resolveRealtimeRetrieval({ callableTools, providerCapabilities }),
  };
}

/** 预览本轮最终可用工具名，供 prompt 与 request body 共享同一工具真相源。 */
export function resolveExecutionGatewayAvailableToolNames(input: {
  profile: ModelProfile;
  plan: TurnExecutionPlan;
  tools?: ExecutionGatewayInput["tools"];
  toolSpecs?: CanonicalToolSpec[];
  workingDir?: string;
  toolMiddleware?: ToolMiddleware;
}): string[] {
  const surface = resolveTurnCapabilitySurface(input);
  return [
    ...new Set([
      ...surface.callableTools.map((tool) => tool.name),
      ...extractNativeCapabilityToolNames(input.plan.capabilityRoutes),
    ]),
  ].sort((left, right) => left.localeCompare(right));
}

export function createExecutionGateway(deps: ExecutionGatewayDeps = {}) {
  const toolMiddleware = deps.toolMiddleware ?? createToolMiddleware();

  return {
    async executeTurn(input: ExecutionGatewayInput): Promise<ExecutionGatewayResult> {
      const startedAt = new Date().toISOString();
      const startTime = Date.now();
      const basePlan = input.plan ?? input.executionPlan;
      if (!basePlan) {
        throw new Error("ExecutionGateway requires plan or executionPlan");
      }

      const planningCapability = resolveModelCapability(input.profile).planningCapability;
      const plan = isTurnExecutionPlan(basePlan)
        ? basePlan
        : resolveTurnExecutionPlan({
            profile: input.profile,
            legacyExecutionPlan: basePlan,
            capability: planningCapability,
            modelProfileId: input.modelProfileId ?? input.profile.id,
          });
      const canonicalContent = buildCanonicalInput(input, plan);
      const legacyMessages = input.messages ?? canonicalTurnContentToLegacyMessages(canonicalContent);
      const toolBundle = buildToolBundle(input, plan, toolMiddleware);
      const rolloutGate = resolveEffectiveExecutionRolloutGate({
        providerFamily: plan.providerFamily,
        vendorFamily: plan.vendorFamily ?? null,
        protocolTarget: plan.protocolTarget,
        providerFlags: deps.rolloutFlags,
        vendorProtocolFlags: deps.vendorProtocolFlags,
      });
      const protocolDriver = resolveProtocolDriver(plan.protocolTarget);
      const protocolInput = {
        profile: input.profile,
        plan,
        content: canonicalContent,
        toolBundle,
        previousResponseId: input.previousResponseId ?? null,
        signal: input.signal,
        onDelta: input.onDelta,
        onToolCallDelta: input.onToolCallDelta,
        sessionId: input.sessionId ?? null,
        workflowRunId: input.workflowRunId ?? null,
        rolloutGate,
      };
      const actualExecutionPath = input.mode === "legacy"
        ? "legacy-shim"
        : plan.protocolTarget !== "openai-chat-compatible" && !rolloutGate.enabled
          ? "canonical-rollout-fallback"
          : "canonical-driver";
      const requestShape = protocolDriver.buildRequestBody ? protocolDriver.buildRequestBody(protocolInput) : {};
      let result = input.mode === "canonical"
        ? await protocolDriver.execute(protocolInput)
        : applyLegacyProtocolMetadata(plan, normalizeModelCallResult(await (async () => {
            const { callModel } = await import("../model-client");
            return callModel({
              profile: input.profile,
              messages: legacyMessages,
              tools: resolveLegacyShimTools(input, toolBundle),
              protocolTarget: plan.protocolTarget,
              executionPlan: plan.legacyExecutionPlan,
              signal: input.signal,
              onDelta: input.onDelta,
              onToolCallDelta: input.onToolCallDelta,
            });
          })()));

      if (input.mode === "canonical" && deps.computerHarness && plan.protocolTarget === "openai-responses") {
        const aggregatedComputerCalls = [...(result.computerCalls ?? [])];
        const aggregatedCapabilityEvents = [...(result.capabilityEvents ?? [])];
        const aggregatedCitations = [...(result.citations ?? [])];
        const aggregatedFallbackEvents = [...(result.fallbackEvents ?? [])];
        let aggregatedRetryCount = result.retryCount;

        while ((result.computerCalls?.length ?? 0) > 0 && result.responseId) {
          const harnessOutput = await deps.computerHarness.executeCalls({
            sessionId: input.sessionId ?? null,
            workflowRunId: input.workflowRunId ?? null,
            responseId: result.responseId,
            computerCalls: result.computerCalls ?? [],
            signal: input.signal,
          });
          aggregatedCapabilityEvents.push(...harnessOutput.capabilityEvents);
          const continuation = await protocolDriver.execute({
            ...protocolInput,
            previousResponseId: result.responseId,
            responseInputItems: harnessOutput.responseInputItems,
          });
          aggregatedRetryCount += continuation.retryCount;
          aggregatedFallbackEvents.push(...(continuation.fallbackEvents ?? []));
          aggregatedCitations.push(...(continuation.citations ?? []));
          aggregatedCapabilityEvents.push(...(continuation.capabilityEvents ?? []));
          aggregatedComputerCalls.push(...(continuation.computerCalls ?? []));
          result = continuation;
        }

        result = {
          ...result,
          retryCount: aggregatedRetryCount,
          fallbackEvents: aggregatedFallbackEvents,
          citations: aggregatedCitations,
          capabilityEvents: aggregatedCapabilityEvents,
          computerCalls: aggregatedComputerCalls,
        };
      }

      const latencyMs = Date.now() - startTime;
      const finishedAt = new Date().toISOString();
      const fallbackEvents = mergeFallbackEvents([], result);
      const outcomeId = randomUUID();
      const outcome = buildOutcome({
        outcomeId,
        plan,
        profile: input.profile,
        result,
        content: canonicalContent,
        latencyMs,
        sessionId: input.sessionId,
        workflowRunId: input.workflowRunId,
        toolBundle,
        startedAt,
        finishedAt,
        fallbackEvents,
        actualExecutionPath,
      });

      if (deps.paths) {
        await saveTurnOutcome(deps.paths, outcome, deps.artifactManager);
      }

      return {
        ...result,
        plan,
        providerFamily: plan.providerFamily,
        protocolTarget: plan.protocolTarget,
        capabilityRoutes: plan.capabilityRoutes ?? [],
        actualExecutionPath,
        toolBundle,
        latencyMs,
        outcome,
        outcomeId,
        requestShape,
      };
    },
  };
}
