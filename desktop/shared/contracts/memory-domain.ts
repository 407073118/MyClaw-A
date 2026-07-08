export type MemoryDomain =
  | "session"
  | "user"
  | "assistant_self"
  | "project"
  | "workflow";

export type MemoryScopeKind =
  | "personal"
  | "silicon_person"
  | "workspace"
  | "project"
  | "memory_root"
  | "workflow"
  | "session";

export type MemoryTrustLevel = "low" | "medium" | "high" | "verified";

export type MemoryCompilationScopeFilter = {
  kind: MemoryScopeKind;
  id?: string | null;
};

export type MemoryCompilationDroppedReason =
  | "disabled"
  | "no-provider"
  | "empty-query"
  | "no-evidence"
  | "secret-detected"
  | "budget-exceeded"
  | "scope-filtered"
  | "trust-filtered";

export type MemoryCompilationPolicy = {
  enabled?: boolean;
  domains?: MemoryDomain[];
  scopeFilters?: MemoryCompilationScopeFilter[];
  trustLevel?: MemoryTrustLevel;
  maxItems?: number;
  tokenBudget?: number;
  maxDynamicPersonalizationRatio?: number;
};

export type ResolvedMemoryCompilationPolicy = Required<
  Pick<
    MemoryCompilationPolicy,
    "enabled" | "domains" | "scopeFilters" | "trustLevel" | "maxItems" | "tokenBudget" | "maxDynamicPersonalizationRatio"
  >
>;

export type MemoryCompilationDroppedItem = {
  reason: MemoryCompilationDroppedReason;
  detail?: string;
};

export type MemoryCompilationUsage = {
  policy: ResolvedMemoryCompilationPolicy;
  requestedTokenBudget: number;
  effectiveTokenBudget: number;
  evidenceCount: number;
  tokenEstimate: number;
  memoryIds: string[];
  evidenceIds: string[];
  dropped: MemoryCompilationDroppedItem[];
};

export const DEFAULT_MEMORY_COMPILATION_POLICY: ResolvedMemoryCompilationPolicy = {
  enabled: false,
  domains: ["user", "assistant_self", "project"],
  scopeFilters: [],
  trustLevel: "low",
  maxItems: 5,
  tokenBudget: 1024,
  maxDynamicPersonalizationRatio: 0.1,
};

const TRUST_LEVEL_RANK: Record<MemoryTrustLevel, number> = {
  low: 0,
  medium: 1,
  high: 2,
  verified: 3,
};

/** 读取有限数字，否则回退默认值。 */
function finiteOrDefault(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** 归一化记忆编译策略，确保旧布尔开关也能进入同一套预算模型。 */
export function resolveMemoryCompilationPolicy(
  policy?: MemoryCompilationPolicy | boolean | null,
): ResolvedMemoryCompilationPolicy {
  if (typeof policy === "boolean") {
    return {
      ...DEFAULT_MEMORY_COMPILATION_POLICY,
      enabled: policy,
    };
  }
  return {
    ...DEFAULT_MEMORY_COMPILATION_POLICY,
    ...(policy ?? {}),
    domains: policy?.domains && policy.domains.length > 0
      ? policy.domains
      : DEFAULT_MEMORY_COMPILATION_POLICY.domains,
    scopeFilters: policy?.scopeFilters ?? DEFAULT_MEMORY_COMPILATION_POLICY.scopeFilters,
    maxItems: Math.max(0, Math.min(finiteOrDefault(policy?.maxItems, DEFAULT_MEMORY_COMPILATION_POLICY.maxItems), 5)),
    tokenBudget: Math.max(0, Math.min(finiteOrDefault(policy?.tokenBudget, DEFAULT_MEMORY_COMPILATION_POLICY.tokenBudget), 1024)),
    maxDynamicPersonalizationRatio: Math.max(
      0,
      Math.min(
        finiteOrDefault(policy?.maxDynamicPersonalizationRatio, DEFAULT_MEMORY_COMPILATION_POLICY.maxDynamicPersonalizationRatio),
        0.1,
      ),
    ),
  };
}

/** 判断候选记忆信任等级是否满足最低注入要求。 */
export function memoryTrustLevelAllows(
  actual: MemoryTrustLevel,
  required: MemoryTrustLevel,
): boolean {
  return TRUST_LEVEL_RANK[actual] >= TRUST_LEVEL_RANK[required];
}
