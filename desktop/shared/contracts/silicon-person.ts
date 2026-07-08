import type { SiliconPersonStatus } from "./events";

export type SiliconPersonSource = "personal" | "enterprise" | "hub";

export const SILICON_PERSON_SOURCE_VALUES = [
  "personal",
  "enterprise",
  "hub",
] as const satisfies readonly SiliconPersonSource[];

export type SiliconPersonApprovalMode = "inherit" | "always_ask" | "auto_approve";

export const SILICON_PERSON_APPROVAL_MODE_VALUES = [
  "inherit",
  "always_ask",
  "auto_approve",
] as const satisfies readonly SiliconPersonApprovalMode[];

export type SiliconPersonSessionSummary = {
  id: string;
  title: string;
  status: SiliconPersonStatus;
  unreadCount: number;
  hasUnread: boolean;
  needsApproval: boolean;
  updatedAt: string;
};

export type SiliconPersonAssistantSelfMemoryEntryStatus = "active" | "paused" | "archived" | "deleted";

export type SiliconPersonAssistantSelfMemoryEntry = {
  id: string;
  title: string;
  body: string;
  sourceIds: string[];
  evidenceIds: string[];
  trustLevel: "low" | "medium" | "high" | "verified";
  status: SiliconPersonAssistantSelfMemoryEntryStatus;
  createdAt: string;
  updatedAt: string;
  expiresAt?: string | null;
};

export type SiliconPersonAssistantSelfMemory = {
  identityCore: string;
  serviceLessons: SiliconPersonAssistantSelfMemoryEntry[];
  failureLessons: SiliconPersonAssistantSelfMemoryEntry[];
  skillDraftIds: string[];
  commitmentIds: string[];
  operatingPreferences: SiliconPersonAssistantSelfMemoryEntry[];
  updatedAt: string;
};

export type SiliconPerson = {
  id: string;
  name: string;
  title: string;
  description: string;
  status: SiliconPersonStatus;
  source: SiliconPersonSource;
  approvalMode: SiliconPersonApprovalMode;
  currentSessionId: string | null;
  sessions: SiliconPersonSessionSummary[];
  unreadCount: number;
  hasUnread: boolean;
  needsApproval: boolean;
  workflowIds: string[];
  /** @deprecated 使用 soul 字段替代。 */
  baseIdentity?: string;
  /** @deprecated 使用 soul 字段替代。 */
  rolePersona?: string;
  /** 助手身份人格定义，包含角色、行为风格与个性描述。 */
  soul?: string;
  /** 助手自我记忆：只记录该助手自己的身份、服务教训、失败教训和运行偏好，不混入用户画像。 */
  assistantSelfMemory?: SiliconPersonAssistantSelfMemory | null;
  /** 用户本地上传头像的 data URL；为空时由客户端使用离线默认头像。 */
  avatarDataUrl?: string | null;
  /** 助手使用的模型 ID，对应用户已配置的 ModelProfile.id。为空时使用全局默认模型。 */
  modelProfileId?: string;
  /** 助手推理等级: low（快速）、medium（思考）、high（深度）、xhigh（极深）。为空时默认 medium。 */
  reasoningEffort?: "low" | "medium" | "high" | "xhigh";
  reasoningEnabled?: boolean;
  /** 模型配置快照，创建时冻结，不随全局模型变化而更新。 */
  modelBindingSnapshot?: {
    modelProfileId: string;
    modelName: string;
    frozenAt: string;
  } | null;
  /**
   * @deprecated 技能已独立存储在助手工作空间 skills/ 目录下，不再通过 ID 引用全局资源。
   * 保留字段仅为兼容旧数据迁移，新代码不应读写此字段。
   */
  skillIds?: string[];
  /**
   * @deprecated MCP 服务已独立存储在助手工作空间 mcp-servers.json 中，不再通过 ID 引用。
   * 保留字段仅为兼容旧数据迁移，新代码不应读写此字段。
   */
  mcpServerIds?: string[];
  updatedAt: string;
};

/** 创建默认助手自我记忆，保持 identityCore 极短，避免新助手创建时就污染上下文预算。 */
export function createDefaultSiliconPersonAssistantSelfMemory(input: {
  name: string;
  title: string;
  soul?: string | null;
  now?: string;
}): SiliconPersonAssistantSelfMemory {
  const updatedAt = input.now ?? new Date().toISOString();
  const identityLines = [
    `Name: ${input.name}`,
    `Title: ${input.title}`,
    input.soul ? `Persona: ${input.soul}` : null,
  ].filter((line): line is string => Boolean(line));
  return {
    identityCore: identityLines.join("\n"),
    serviceLessons: [],
    failureLessons: [],
    skillDraftIds: [],
    commitmentIds: [],
    operatingPreferences: [],
    updatedAt,
  };
}

/** 归一化助手自我记忆，兼容历史数据缺字段或未来调用方只提交局部字段。 */
export function normalizeSiliconPersonAssistantSelfMemory(input: {
  name: string;
  title: string;
  soul?: string | null;
  assistantSelfMemory?: Partial<SiliconPersonAssistantSelfMemory> | null;
  now?: string;
}): SiliconPersonAssistantSelfMemory {
  const fallback = createDefaultSiliconPersonAssistantSelfMemory(input);
  const memory = input.assistantSelfMemory;
  if (!memory) return fallback;

  const identityCore = typeof memory.identityCore === "string" && memory.identityCore.trim().length > 0
    ? memory.identityCore.trim()
    : fallback.identityCore;
  const updatedAt = typeof memory.updatedAt === "string" && memory.updatedAt.trim().length > 0
    ? memory.updatedAt
    : fallback.updatedAt;

  return {
    identityCore,
    serviceLessons: Array.isArray(memory.serviceLessons) ? memory.serviceLessons : [],
    failureLessons: Array.isArray(memory.failureLessons) ? memory.failureLessons : [],
    skillDraftIds: Array.isArray(memory.skillDraftIds) ? memory.skillDraftIds : [],
    commitmentIds: Array.isArray(memory.commitmentIds) ? memory.commitmentIds : [],
    operatingPreferences: Array.isArray(memory.operatingPreferences) ? memory.operatingPreferences : [],
    updatedAt,
  };
}

/** 统一 currentSession 解析规则，避免多个层各自决定默认 session。 */
export function resolveSiliconPersonCurrentSessionId(input: {
  currentSessionId?: string | null;
  sessions: Array<{ id: string }>;
}): string | null {
  const { currentSessionId, sessions } = input;
  if (currentSessionId && sessions.some((session) => session.id === currentSessionId)) {
    return currentSessionId;
  }
  return sessions[0]?.id ?? null;
}
