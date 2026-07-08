import { createHash } from "node:crypto";

import type {
  ApprovalGate,
  AwarenessActionKind,
  AwarenessScope,
  AwarenessSignalSourceKind,
  MemoryCandidate,
  MemoryDomain,
  MemoryMemo,
  MemoryRoot,
  Reminder,
  SiliconPerson,
  SiliconPersonAssistantSelfMemoryEntry,
  StandingOrder,
  StandingOrderCreateInput,
  StandingOrderUpdateInput,
  TaskCommitment,
  TaskCommitmentPriority,
  TaskCommitmentStatus,
  TimeEntitySource,
  TimeOwnerScope,
} from "@shared/contracts";
import { normalizeSiliconPersonAssistantSelfMemory } from "@shared/contracts";
import type { MemoryVaultService } from "./memory-vault/service";
import type { PersonalSkillDraft, PersonalSkillDraftService } from "./personal-skill-draft-service";
import type { StandingOrderService } from "./standing-order-service";
import type { ReminderUpsertInput, TaskCommitmentUpsertInput, TimeOrchestrationStore } from "./time-orchestration-store";

type AssistantSelfMemoryListKey = "serviceLessons" | "failureLessons" | "operatingPreferences";

type AssistantSelfMemoryCandidatePayload = {
  target?: string;
  listKey?: string;
  title?: string;
  body?: string;
  status?: string;
};

type TimeCandidatePayload = {
  target?: string;
  kind?: string;
  title?: string;
  body?: string;
  description?: string;
  name?: string;
  intent?: string;
  scope?: AwarenessScope;
  allowedSignals?: unknown;
  allowedActions?: unknown;
  approvalGate?: string;
  escalationPolicy?: StandingOrderCreateInput["escalationPolicy"];
  expiresAt?: string;
  triggerAt?: string;
  dueAt?: string;
  durationMinutes?: number;
  timezone?: string;
  ownerScope?: TimeOwnerScope;
  ownerId?: string;
  priority?: TaskCommitmentPriority;
  status?: string;
};

export type MemoryCandidateApplyDeps = {
  memoryVault: MemoryVaultService;
  siliconPersons: SiliconPerson[];
  saveSiliconPerson: (siliconPerson: SiliconPerson) => Promise<void> | void;
  timeStore?: Pick<
    TimeOrchestrationStore,
    "deleteReminder" | "upsertReminder" | "upsertTaskCommitment"
  >;
  standingOrderService?: Pick<StandingOrderService, "create" | "update">;
  skillDraftStore?: Pick<PersonalSkillDraftService, "archiveDraft" | "createDraft">;
};

export type MemoryCandidateApplyResult = {
  candidate: MemoryCandidate;
  memoryMemo?: MemoryMemo;
  siliconPerson?: SiliconPerson;
  reminder?: Reminder;
  taskCommitment?: TaskCommitment;
  standingOrder?: StandingOrder;
  skillDraft?: PersonalSkillDraft;
};

/** 返回当前 ISO 时间，集中封装便于测试和日志排查。 */
function nowIso(): string {
  return new Date().toISOString();
}

/** 为候选应用生成稳定条目 ID，确保重复应用不会制造重复自我记忆。 */
function stableEntryId(candidateId: string): string {
  return `memory-candidate-${createHash("sha256").update(candidateId).digest("hex").slice(0, 16)}`;
}

/** 为候选生成稳定时间实体 ID，确保重试不会制造重复提醒或承诺。 */
function stableTimeEntityId(kind: "reminder" | "task-commitment", candidateId: string): string {
  return `memory-candidate-${kind}-${createHash("sha256").update(candidateId).digest("hex").slice(0, 16)}`;
}

const AWARENESS_ACTION_KINDS = new Set<AwarenessActionKind>([
  "create_agent_task",
  "trigger_workflow",
  "execute_schedule_job",
  "notify_user",
  "dismiss_signal",
  "log_only",
]);

const AWARENESS_SIGNAL_SOURCE_KINDS = new Set<AwarenessSignalSourceKind>([
  "agent_task",
  "schedule_job",
  "workflow_run",
  "background_task",
  "session_stuck",
  "approval_pending",
  "system_health",
]);

const APPROVAL_GATES = new Set<ApprovalGate>(["always", "risk_based", "never_for_low_risk"]);

/** 将 MemoryRoot 文档目标编码成字符串，避免路径中的冒号或斜杠破坏解析。 */
function encodeMemoryRootTarget(rootId: string, relativePath: string): string {
  return JSON.stringify({ rootId, relativePath });
}

/** 解析 MemoryRoot 文档目标，坏数据会给出明确错误。 */
function decodeMemoryRootTarget(targetId: string): { rootId: string; relativePath: string } {
  try {
    const parsed = JSON.parse(targetId);
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.rootId === "string" &&
      typeof parsed.relativePath === "string"
    ) {
      return { rootId: parsed.rootId, relativePath: parsed.relativePath };
    }
  } catch {
    // 继续抛出统一错误。
  }
  throw new Error("候选应用目标不是可解析的记忆文档");
}

/** 安全解析候选结构化 payload，坏数据会在后续使用默认映射。 */
function parseAssistantSelfPayload(candidate: MemoryCandidate): AssistantSelfMemoryCandidatePayload {
  if (!candidate.structuredPayloadJson) {
    return {};
  }
  try {
    const parsed = JSON.parse(candidate.structuredPayloadJson);
    return parsed && typeof parsed === "object" ? parsed as AssistantSelfMemoryCandidatePayload : {};
  } catch (error) {
    console.warn("[memory-candidate-apply] 候选 payload 解析失败，使用默认映射", {
      candidateId: candidate.id,
      error: error instanceof Error ? error.message : String(error),
    });
    return {};
  }
}

/** 安全解析时间类候选 payload，缺失或坏数据都返回空对象并让调用方做显式校验。 */
function parseTimeCandidatePayload(candidate: MemoryCandidate): TimeCandidatePayload {
  if (!candidate.structuredPayloadJson) {
    return {};
  }
  try {
    const parsed = JSON.parse(candidate.structuredPayloadJson);
    return parsed && typeof parsed === "object" ? parsed as TimeCandidatePayload : {};
  } catch (error) {
    console.warn("[memory-candidate-apply] 时间候选 payload 解析失败", {
      candidateId: candidate.id,
      error: error instanceof Error ? error.message : String(error),
    });
    return {};
  }
}

/** 返回时间候选标题，优先用 payload 中用户编辑后的内容。 */
function resolveTimeCandidateTitle(candidate: MemoryCandidate, payload: TimeCandidatePayload): string {
  const title = typeof payload.title === "string" ? payload.title.trim() : "";
  return title.slice(0, 160) || candidate.title.trim().slice(0, 160) || "学习候选";
}

/** 返回时间候选描述，避免把结构化字段丢失到不可见状态。 */
function resolveTimeCandidateDescription(candidate: MemoryCandidate, payload: TimeCandidatePayload): string {
  const description = typeof payload.description === "string" ? payload.description.trim() : "";
  const body = typeof payload.body === "string" ? payload.body.trim() : "";
  return (description || body || candidate.body.trim()).slice(0, 2000);
}

/** 根据候选 scope 推导时间实体归属，保持个人与助手边界一致。 */
function resolveTimeOwner(candidate: MemoryCandidate, payload: TimeCandidatePayload): { ownerScope: TimeOwnerScope; ownerId?: string } {
  if (payload.ownerScope === "silicon_person" || payload.ownerScope === "personal") {
    return {
      ownerScope: payload.ownerScope,
      ...(payload.ownerId ? { ownerId: payload.ownerId } : {}),
    };
  }
  if (candidate.scope?.kind === "silicon_person" && candidate.scope.id) {
    return { ownerScope: "silicon_person", ownerId: candidate.scope.id };
  }
  return { ownerScope: "personal" };
}

/** 将候选来源映射到时间系统来源，后台/助手生成的学习候选统一标记为 agent。 */
function resolveTimeSource(candidate: MemoryCandidate): TimeEntitySource {
  if (candidate.sourceIds?.some((sourceId) => /meeting/i.test(sourceId))) {
    return "meeting";
  }
  if (candidate.sourceIds?.some((sourceId) => /workflow/i.test(sourceId))) {
    return "workflow";
  }
  return "agent";
}

/** 校验任务优先级，坏值降级为 medium，避免 UI 传入自由文本破坏契约。 */
function normalizeTaskPriority(priority: unknown): TaskCommitmentPriority {
  return priority === "low" || priority === "medium" || priority === "high" || priority === "urgent"
    ? priority
    : "medium";
}

/** 校验任务状态，坏值降级为 pending，保持候选应用的可预测性。 */
function normalizeTaskStatus(status: unknown): TaskCommitmentStatus {
  return status === "pending" || status === "scheduled" || status === "completed" || status === "cancelled"
    ? status
    : "pending";
}

/** 校验 Awareness scope，坏 payload 回落到 personal，避免授权写到未知边界。 */
function normalizeAwarenessScope(scope: unknown, candidate: MemoryCandidate): AwarenessScope {
  if (scope && typeof scope === "object" && !Array.isArray(scope)) {
    const value = scope as Partial<AwarenessScope>;
    if (value.kind === "personal") {
      return { kind: "personal" };
    }
    if ((value.kind === "silicon_person" || value.kind === "workspace") && typeof value.ownerId === "string" && value.ownerId.trim()) {
      return { kind: value.kind, ownerId: value.ownerId.trim() };
    }
  }
  if (candidate.scope?.kind === "silicon_person" && candidate.scope.id) {
    return { kind: "silicon_person", ownerId: candidate.scope.id };
  }
  if (candidate.scope?.kind === "workspace" && candidate.scope.id) {
    return { kind: "workspace", ownerId: candidate.scope.id };
  }
  return { kind: "personal" };
}

/** 过滤 Standing Order 允许的 signal 列表，只保留契约内枚举。 */
function normalizeAllowedSignals(input: unknown): AwarenessSignalSourceKind[] {
  if (!Array.isArray(input)) return [];
  return input.filter((item): item is AwarenessSignalSourceKind => (
    typeof item === "string" && AWARENESS_SIGNAL_SOURCE_KINDS.has(item as AwarenessSignalSourceKind)
  ));
}

/** 过滤 Standing Order 允许的 action 列表，只保留契约内枚举。 */
function normalizeAllowedActions(input: unknown): AwarenessActionKind[] {
  if (!Array.isArray(input)) return [];
  return input.filter((item): item is AwarenessActionKind => (
    typeof item === "string" && AWARENESS_ACTION_KINDS.has(item as AwarenessActionKind)
  ));
}

/** 校验 Standing Order approval gate，缺省使用 risk_based。 */
function normalizeApprovalGate(input: unknown): ApprovalGate {
  return typeof input === "string" && APPROVAL_GATES.has(input as ApprovalGate)
    ? input as ApprovalGate
    : "risk_based";
}

/** 构建 Standing Order 创建参数；没有明确动作时拒绝应用，避免空授权误导用户。 */
function buildStandingOrderInput(candidate: MemoryCandidate, payload: TimeCandidatePayload): StandingOrderCreateInput {
  const allowedActions = normalizeAllowedActions(payload.allowedActions);
  if (allowedActions.length === 0) {
    throw new Error("长期授权候选缺少 allowedActions，不能自动应用");
  }
  const name = typeof payload.name === "string" && payload.name.trim()
    ? payload.name.trim().slice(0, 160)
    : candidate.title.trim().slice(0, 160) || "长期授权候选";
  const intent = typeof payload.intent === "string" && payload.intent.trim()
    ? payload.intent.trim().slice(0, 1000)
    : candidate.body.trim().slice(0, 1000);
  return {
    scope: normalizeAwarenessScope(payload.scope, candidate),
    name,
    intent,
    allowedSignals: normalizeAllowedSignals(payload.allowedSignals),
    allowedActions,
    approvalGate: normalizeApprovalGate(payload.approvalGate),
    ...(payload.escalationPolicy && typeof payload.escalationPolicy === "object" ? { escalationPolicy: payload.escalationPolicy } : {}),
    ...(typeof payload.expiresAt === "string" && payload.expiresAt.trim() ? { expiresAt: payload.expiresAt.trim() } : {}),
  };
}

/** 构建 Skill 草稿创建参数，默认 disabled，等待用户后续人工确认。 */
function buildSkillDraftInput(candidate: MemoryCandidate, payload: TimeCandidatePayload) {
  const name = typeof payload.name === "string" && payload.name.trim()
    ? payload.name.trim().slice(0, 120)
    : candidate.title.trim().slice(0, 120) || "个人技能草稿";
  const description = typeof payload.description === "string" && payload.description.trim()
    ? payload.description.trim().slice(0, 280)
    : `从学习候选 ${candidate.id} 生成的个人技能草稿。`;
  const body = typeof payload.body === "string" && payload.body.trim()
    ? payload.body.trim()
    : candidate.body.trim();
  return {
    name,
    description,
    body,
    sourceCandidateId: candidate.id,
  };
}

/** 根据候选结构化 payload 构建提醒写入参数；缺少触发时间时拒绝自动应用。 */
function buildReminderInput(candidate: MemoryCandidate, payload: TimeCandidatePayload): ReminderUpsertInput {
  const triggerAt = typeof payload.triggerAt === "string" ? payload.triggerAt.trim() : "";
  if (!triggerAt) {
    throw new Error("提醒候选缺少 structuredPayloadJson.triggerAt，不能自动应用");
  }
  const owner = resolveTimeOwner(candidate, payload);
  return {
    id: stableTimeEntityId("reminder", candidate.id),
    title: resolveTimeCandidateTitle(candidate, payload),
    body: resolveTimeCandidateDescription(candidate, payload),
    triggerAt,
    timezone: typeof payload.timezone === "string" && payload.timezone.trim() ? payload.timezone.trim() : "Asia/Shanghai",
    ...owner,
    status: "scheduled",
    source: resolveTimeSource(candidate),
    externalRef: `memory-candidate:${candidate.id}`,
  };
}

/** 根据候选结构化 payload 构建任务承诺写入参数。 */
function buildTaskCommitmentInput(
  candidate: MemoryCandidate,
  payload: TimeCandidatePayload,
  statusOverride?: TaskCommitmentStatus,
): TaskCommitmentUpsertInput {
  const owner = resolveTimeOwner(candidate, payload);
  return {
    id: stableTimeEntityId("task-commitment", candidate.id),
    title: resolveTimeCandidateTitle(candidate, payload),
    description: resolveTimeCandidateDescription(candidate, payload),
    dueAt: typeof payload.dueAt === "string" && payload.dueAt.trim() ? payload.dueAt.trim() : undefined,
    durationMinutes: typeof payload.durationMinutes === "number" && Number.isFinite(payload.durationMinutes)
      ? Math.max(1, Math.round(payload.durationMinutes))
      : undefined,
    timezone: typeof payload.timezone === "string" && payload.timezone.trim() ? payload.timezone.trim() : "Asia/Shanghai",
    ...owner,
    priority: normalizeTaskPriority(payload.priority),
    status: statusOverride ?? normalizeTaskStatus(payload.status),
    source: resolveTimeSource(candidate),
    externalRef: `memory-candidate:${candidate.id}`,
  };
}

/** 判断候选是否明确要求写入提醒系统。 */
function isReminderCandidate(candidate: MemoryCandidate, payload: TimeCandidatePayload): boolean {
  return candidate.candidateKind === "reminder" || payload.target === "reminder" || payload.kind === "reminder";
}

/** 判断候选是否明确要求写入任务承诺系统。 */
function isTaskCommitmentCandidate(candidate: MemoryCandidate, payload: TimeCandidatePayload): boolean {
  return candidate.candidateKind === "task_commitment" ||
    payload.target === "taskCommitment" ||
    payload.target === "task_commitment" ||
    payload.kind === "task_commitment";
}

/** 判断候选是否明确要求写入 Standing Order 授权系统。 */
function isStandingOrderCandidate(candidate: MemoryCandidate, payload: TimeCandidatePayload): boolean {
  return candidate.candidateKind === "standing_order" ||
    payload.target === "standingOrder" ||
    payload.target === "standing_order" ||
    payload.kind === "standing_order";
}

/** 判断候选是否明确要求写入个人 Skill 草稿系统。 */
function isSkillDraftCandidate(candidate: MemoryCandidate, payload: TimeCandidatePayload): boolean {
  return candidate.candidateKind === "skill_draft" ||
    payload.target === "skillDraft" ||
    payload.target === "skill_draft" ||
    payload.kind === "skill_draft";
}

/** 校验自我记忆写入分区，避免候选把未知字段写入助手对象。 */
function resolveAssistantSelfMemoryListKey(candidate: MemoryCandidate, payload: AssistantSelfMemoryCandidatePayload): AssistantSelfMemoryListKey {
  if (payload.listKey === "serviceLessons" || payload.listKey === "failureLessons" || payload.listKey === "operatingPreferences") {
    return payload.listKey;
  }
  if (/失败|纠正|failure|mistake/i.test(candidate.title)) {
    return "failureLessons";
  }
  if (/偏好|preference|operating/i.test(candidate.title)) {
    return "operatingPreferences";
  }
  return "serviceLessons";
}

/** 从候选构建助手自我记忆条目，只使用候选本身和 payload 的可审计内容。 */
function buildAssistantSelfMemoryEntry(candidate: MemoryCandidate, payload: AssistantSelfMemoryCandidatePayload): SiliconPersonAssistantSelfMemoryEntry {
  const timestamp = nowIso();
  const title = typeof payload.title === "string" && payload.title.trim()
    ? payload.title.trim().slice(0, 160)
    : candidate.title.trim().slice(0, 160);
  const body = typeof payload.body === "string" && payload.body.trim()
    ? payload.body.trim().slice(0, 2000)
    : candidate.body.trim().slice(0, 2000);
  return {
    id: stableEntryId(candidate.id),
    title: title || "候选记忆",
    body: body || candidate.title,
    sourceIds: candidate.sourceIds ?? [],
    evidenceIds: candidate.evidenceIds,
    trustLevel: candidate.trustLevel ?? "low",
    status: "active",
    createdAt: timestamp,
    updatedAt: timestamp,
    expiresAt: candidate.expiresAt ?? null,
  };
}

/** 在数组中按 ID upsert 条目，重复应用同一候选时只更新时间和正文。 */
function upsertSelfMemoryEntry(
  entries: SiliconPersonAssistantSelfMemoryEntry[],
  entry: SiliconPersonAssistantSelfMemoryEntry,
): SiliconPersonAssistantSelfMemoryEntry[] {
  const existingIndex = entries.findIndex((item) => item.id === entry.id);
  if (existingIndex < 0) {
    return [entry, ...entries];
  }
  const next = [...entries];
  next[existingIndex] = {
    ...next[existingIndex],
    ...entry,
    createdAt: next[existingIndex].createdAt,
  };
  return next;
}

/** 从所有助手自我记忆分区移除某个候选生成的条目，用于回滚。 */
function removeSelfMemoryEntry(memory: SiliconPerson["assistantSelfMemory"], entryId: string, now: string) {
  if (!memory) return memory;
  return {
    ...memory,
    serviceLessons: memory.serviceLessons.filter((entry) => entry.id !== entryId),
    failureLessons: memory.failureLessons.filter((entry) => entry.id !== entryId),
    operatingPreferences: memory.operatingPreferences.filter((entry) => entry.id !== entryId),
    updatedAt: now,
  };
}

/** 找到候选指向的助手，缺失时抛出可读错误。 */
function findTargetSiliconPerson(deps: MemoryCandidateApplyDeps, candidate: MemoryCandidate): SiliconPerson {
  const siliconPersonId = candidate.scope?.kind === "silicon_person" ? candidate.scope.id : null;
  if (!siliconPersonId) {
    throw new Error("候选缺少 silicon_person scope，无法写入助手自我记忆");
  }
  const siliconPerson = deps.siliconPersons.find((item) => item.id === siliconPersonId);
  if (!siliconPerson) {
    throw new Error(`候选指向的助手不存在：${siliconPersonId}`);
  }
  return siliconPerson;
}

/** 判断候选 domain 是否可以落到托管 MemoryRoot。 */
function isMemoryRootDomain(domain: MemoryDomain | undefined): boolean {
  return domain === undefined || domain === "user" || domain === "project" || domain === "workflow" || domain === "session";
}

/** 校验高风险助手自我记忆候选，避免低信任内容直接改写助手行为偏好。 */
function assertAssistantSelfMemoryRiskAllowed(candidate: MemoryCandidate): void {
  if (candidate.riskLevel !== "high") {
    return;
  }
  if (candidate.trustLevel === "high" || candidate.trustLevel === "verified") {
    return;
  }
  throw new Error("高风险助手自我记忆候选需要先编辑复核并提升信任等级，不能直接应用");
}

/** 为普通记忆候选选择托管根目录，优先使用 memory_root scope，其次使用同 domain 根目录。 */
function findTargetMemoryRoot(deps: MemoryCandidateApplyDeps, candidate: MemoryCandidate): MemoryRoot {
  const roots = deps.memoryVault.listRoots();
  const scopedRootId = candidate.scope?.kind === "memory_root" ? candidate.scope.id : null;
  if (scopedRootId) {
    const scopedRoot = roots.find((root) => root.id === scopedRootId);
    if (!scopedRoot) {
      throw new Error(`候选指向的记忆根目录不存在：${scopedRootId}`);
    }
    if (scopedRoot.mode !== "managed") {
      throw new Error(`候选指向的记忆根目录不可写：${scopedRoot.displayName}`);
    }
    return scopedRoot;
  }

  const domain = candidate.domain ?? "project";
  const root = roots.find((item) => item.mode === "managed" && item.domain === domain);
  if (!root) {
    throw new Error(`没有可写的 ${domain} 记忆根目录，请先在记忆库添加托管根目录`);
  }
  return root;
}

/** 应用 assistant_self 候选，把服务教训等写入对应助手的独立自我记忆。 */
async function applyAssistantSelfMemoryCandidate(
  deps: MemoryCandidateApplyDeps,
  candidate: MemoryCandidate,
): Promise<MemoryCandidateApplyResult> {
  assertAssistantSelfMemoryRiskAllowed(candidate);
  const siliconPerson = findTargetSiliconPerson(deps, candidate);
  const index = deps.siliconPersons.findIndex((item) => item.id === siliconPerson.id);
  const payload = parseAssistantSelfPayload(candidate);
  if (payload.target && payload.target !== "assistantSelfMemory") {
    throw new Error(`不支持的助手自我记忆候选目标：${payload.target}`);
  }
  const listKey = resolveAssistantSelfMemoryListKey(candidate, payload);
  const timestamp = nowIso();
  const currentMemory = normalizeSiliconPersonAssistantSelfMemory({
    name: siliconPerson.name,
    title: siliconPerson.title,
    soul: siliconPerson.soul,
    assistantSelfMemory: siliconPerson.assistantSelfMemory,
    now: timestamp,
  });
  const entry = buildAssistantSelfMemoryEntry(candidate, payload);
  const nextMemory = {
    ...currentMemory,
    [listKey]: upsertSelfMemoryEntry(currentMemory[listKey], entry),
    updatedAt: timestamp,
  };
  const nextSiliconPerson: SiliconPerson = {
    ...siliconPerson,
    assistantSelfMemory: nextMemory,
    updatedAt: timestamp,
  };
  deps.siliconPersons[index] = nextSiliconPerson;
  let persistedNextSiliconPerson = false;
  try {
    await deps.saveSiliconPerson(nextSiliconPerson);
    persistedNextSiliconPerson = true;
    const applied = await deps.memoryVault.markCandidateApplied({
      candidateId: candidate.id,
      targetKind: "silicon_person_assistant_self_memory",
      targetId: siliconPerson.id,
    });
    console.info("[memory-candidate-apply] 已应用助手自我记忆候选", {
      candidateId: candidate.id,
      siliconPersonId: siliconPerson.id,
      listKey,
      entryId: entry.id,
    });
    return { candidate: applied, siliconPerson: nextSiliconPerson };
  } catch (error) {
    deps.siliconPersons[index] = siliconPerson;
    if (persistedNextSiliconPerson) {
      try {
        await deps.saveSiliconPerson(siliconPerson);
        console.warn("[memory-candidate-apply] 助手自我记忆候选应用失败，已恢复持久化助手状态", {
          candidateId: candidate.id,
          siliconPersonId: siliconPerson.id,
        });
      } catch (restoreError) {
        console.error("[memory-candidate-apply] 恢复助手自我记忆持久化状态失败，请人工复核候选", {
          candidateId: candidate.id,
          siliconPersonId: siliconPerson.id,
          error: restoreError instanceof Error ? restoreError.message : String(restoreError),
        });
      }
    }
    console.error("[memory-candidate-apply] 应用助手自我记忆候选失败，已回滚内存状态", {
      candidateId: candidate.id,
      siliconPersonId: siliconPerson.id,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

/** 应用普通记忆候选，把内容写入对应 domain 的托管 MemoryRoot。 */
async function applyMemoryRootCandidate(
  deps: MemoryCandidateApplyDeps,
  candidate: MemoryCandidate,
): Promise<MemoryCandidateApplyResult> {
  if (!isMemoryRootDomain(candidate.domain)) {
    throw new Error(`候选 domain 不支持写入记忆根目录：${candidate.domain}`);
  }
  const root = findTargetMemoryRoot(deps, candidate);
  const memo = await deps.memoryVault.createAppliedCandidateMemo({
    rootId: root.id,
    candidate,
  });
  const applied = await deps.memoryVault.markCandidateApplied({
    candidateId: candidate.id,
    targetKind: "memory_root_document",
    targetId: encodeMemoryRootTarget(root.id, memo.relativePath),
  });
  console.info("[memory-candidate-apply] 已应用普通记忆候选到托管根目录", {
    candidateId: candidate.id,
    rootId: root.id,
    relativePath: memo.relativePath,
  });
  return { candidate: applied, memoryMemo: memo };
}

/** 应用提醒候选，把明确的时间 payload 写入 Time Orchestration。 */
async function applyReminderCandidate(
  deps: MemoryCandidateApplyDeps,
  candidate: MemoryCandidate,
  payload: TimeCandidatePayload,
): Promise<MemoryCandidateApplyResult> {
  if (!deps.timeStore) {
    throw new Error("时间服务不可用，不能应用提醒候选");
  }
  const reminder = await deps.timeStore.upsertReminder(buildReminderInput(candidate, payload));
  const applied = await deps.memoryVault.markCandidateApplied({
    candidateId: candidate.id,
    targetKind: "time_reminder",
    targetId: reminder.id,
  });
  console.info("[memory-candidate-apply] 已应用提醒候选", {
    candidateId: candidate.id,
    reminderId: reminder.id,
    triggerAt: reminder.triggerAt,
  });
  return { candidate: applied, reminder };
}

/** 应用任务承诺候选，把行动项写入 Time Orchestration。 */
async function applyTaskCommitmentCandidate(
  deps: MemoryCandidateApplyDeps,
  candidate: MemoryCandidate,
  payload: TimeCandidatePayload,
): Promise<MemoryCandidateApplyResult> {
  if (!deps.timeStore) {
    throw new Error("时间服务不可用，不能应用任务承诺候选");
  }
  const taskCommitment = await deps.timeStore.upsertTaskCommitment(buildTaskCommitmentInput(candidate, payload));
  const applied = await deps.memoryVault.markCandidateApplied({
    candidateId: candidate.id,
    targetKind: "time_task_commitment",
    targetId: taskCommitment.id,
  });
  console.info("[memory-candidate-apply] 已应用任务承诺候选", {
    candidateId: candidate.id,
    taskCommitmentId: taskCommitment.id,
    dueAt: taskCommitment.dueAt ?? null,
  });
  return { candidate: applied, taskCommitment };
}

/** 应用 Standing Order 候选，把长期授权写入 awareness 授权服务。 */
async function applyStandingOrderCandidate(
  deps: MemoryCandidateApplyDeps,
  candidate: MemoryCandidate,
  payload: TimeCandidatePayload,
): Promise<MemoryCandidateApplyResult> {
  if (!deps.standingOrderService) {
    throw new Error("Standing Order 服务不可用，不能应用长期授权候选");
  }
  const standingOrder = await deps.standingOrderService.create(buildStandingOrderInput(candidate, payload));
  const applied = await deps.memoryVault.markCandidateApplied({
    candidateId: candidate.id,
    targetKind: "standing_order",
    targetId: standingOrder.id,
  });
  console.info("[memory-candidate-apply] 已应用长期授权候选", {
    candidateId: candidate.id,
    standingOrderId: standingOrder.id,
    allowedActionCount: standingOrder.allowedActions.length,
  });
  return { candidate: applied, standingOrder };
}

/** 应用 Skill 草稿候选，写入 disabled 草稿而不是启用正式 Skill。 */
async function applySkillDraftCandidate(
  deps: MemoryCandidateApplyDeps,
  candidate: MemoryCandidate,
  payload: TimeCandidatePayload,
): Promise<MemoryCandidateApplyResult> {
  if (!deps.skillDraftStore) {
    throw new Error("个人 Skill Draft 服务不可用，不能应用技能草稿候选");
  }
  const skillDraft = await deps.skillDraftStore.createDraft(buildSkillDraftInput(candidate, payload));
  const applied = await deps.memoryVault.markCandidateApplied({
    candidateId: candidate.id,
    targetKind: "skill_draft",
    targetId: skillDraft.id,
  });
  console.info("[memory-candidate-apply] 已应用 Skill 草稿候选", {
    candidateId: candidate.id,
    skillDraftId: skillDraft.id,
    enabled: skillDraft.enabled,
  });
  return { candidate: applied, skillDraft };
}

/** 应用候选记忆；当前先打通助手自我记忆，其他 domain 后续接入各自写入器。 */
export async function applyMemoryCandidate(
  deps: MemoryCandidateApplyDeps,
  candidateId: string,
): Promise<MemoryCandidateApplyResult> {
  const candidate = await deps.memoryVault.getCandidate(candidateId);
  if (candidate.status === "rejected" || candidate.status === "rolled_back") {
    throw new Error(`候选状态为 ${candidate.status}，不能应用`);
  }
  if (candidate.status === "applied") {
    throw new Error("候选已经应用，不能重复应用");
  }
  if (candidate.status !== "approved") {
    throw new Error(`候选状态为 ${candidate.status}，需要先批准再应用`);
  }
  const timePayload = parseTimeCandidatePayload(candidate);
  if (isReminderCandidate(candidate, timePayload)) {
    return applyReminderCandidate(deps, candidate, timePayload);
  }
  if (isTaskCommitmentCandidate(candidate, timePayload)) {
    return applyTaskCommitmentCandidate(deps, candidate, timePayload);
  }
  if (isStandingOrderCandidate(candidate, timePayload)) {
    return applyStandingOrderCandidate(deps, candidate, timePayload);
  }
  if (isSkillDraftCandidate(candidate, timePayload)) {
    return applySkillDraftCandidate(deps, candidate, timePayload);
  }
  if (candidate.type === "AssistantSelfMemoryCandidate" || candidate.domain === "assistant_self") {
    return applyAssistantSelfMemoryCandidate(deps, candidate);
  }
  return applyMemoryRootCandidate(deps, candidate);
}

/** 回滚已应用的助手自我记忆候选，移除由该候选生成的自我记忆条目。 */
export async function rollbackMemoryCandidate(
  deps: MemoryCandidateApplyDeps,
  candidateId: string,
): Promise<MemoryCandidateApplyResult> {
  const candidate = await deps.memoryVault.getCandidate(candidateId);
  if (candidate.status !== "applied") {
    throw new Error(`候选状态为 ${candidate.status}，不能回滚`);
  }
  if (candidate.appliedTargetKind === "time_reminder" && candidate.appliedTargetId) {
    if (!deps.timeStore) {
      throw new Error("时间服务不可用，不能回滚提醒候选");
    }
    await deps.timeStore.deleteReminder(candidate.appliedTargetId);
    const rolledBack = await deps.memoryVault.markCandidateRolledBack(candidate.id);
    console.info("[memory-candidate-apply] 已回滚提醒候选", {
      candidateId: candidate.id,
      reminderId: candidate.appliedTargetId,
    });
    return { candidate: rolledBack };
  }
  if (candidate.appliedTargetKind === "time_task_commitment" && candidate.appliedTargetId) {
    if (!deps.timeStore) {
      throw new Error("时间服务不可用，不能回滚任务承诺候选");
    }
    const payload = parseTimeCandidatePayload(candidate);
    const taskCommitment = await deps.timeStore.upsertTaskCommitment(buildTaskCommitmentInput(candidate, payload, "cancelled"));
    const rolledBack = await deps.memoryVault.markCandidateRolledBack(candidate.id);
    console.info("[memory-candidate-apply] 已回滚任务承诺候选", {
      candidateId: candidate.id,
      taskCommitmentId: candidate.appliedTargetId,
    });
    return { candidate: rolledBack, taskCommitment };
  }
  if (candidate.appliedTargetKind === "standing_order" && candidate.appliedTargetId) {
    if (!deps.standingOrderService) {
      throw new Error("Standing Order 服务不可用，不能回滚长期授权候选");
    }
    const standingOrder = await deps.standingOrderService.update(candidate.appliedTargetId, { status: "revoked" } as StandingOrderUpdateInput);
    const rolledBack = await deps.memoryVault.markCandidateRolledBack(candidate.id);
    console.info("[memory-candidate-apply] 已回滚长期授权候选", {
      candidateId: candidate.id,
      standingOrderId: candidate.appliedTargetId,
    });
    return { candidate: rolledBack, standingOrder: standingOrder ?? undefined };
  }
  if (candidate.appliedTargetKind === "skill_draft" && candidate.appliedTargetId) {
    if (!deps.skillDraftStore) {
      throw new Error("个人 Skill Draft 服务不可用，不能回滚技能草稿候选");
    }
    const skillDraft = await deps.skillDraftStore.archiveDraft(candidate.appliedTargetId);
    const rolledBack = await deps.memoryVault.markCandidateRolledBack(candidate.id);
    console.info("[memory-candidate-apply] 已回滚 Skill 草稿候选", {
      candidateId: candidate.id,
      skillDraftId: candidate.appliedTargetId,
    });
    return { candidate: rolledBack, skillDraft: skillDraft ?? undefined };
  }
  if (candidate.appliedTargetKind !== "silicon_person_assistant_self_memory" || !candidate.appliedTargetId) {
    if (candidate.appliedTargetKind === "memory_root_document" && candidate.appliedTargetId) {
      const target = decodeMemoryRootTarget(candidate.appliedTargetId);
      await deps.memoryVault.deleteAppliedCandidateMemo(target);
      const rolledBack = await deps.memoryVault.markCandidateRolledBack(candidate.id);
      console.info("[memory-candidate-apply] 已回滚普通记忆候选文档", {
        candidateId: candidate.id,
        rootId: target.rootId,
        relativePath: target.relativePath,
      });
      return { candidate: rolledBack };
    }
    throw new Error("候选没有可回滚的目标");
  }
  const siliconPerson = deps.siliconPersons.find((item) => item.id === candidate.appliedTargetId);
  if (!siliconPerson) {
    throw new Error(`候选应用目标助手不存在：${candidate.appliedTargetId}`);
  }
  const index = deps.siliconPersons.findIndex((item) => item.id === siliconPerson.id);
  const timestamp = nowIso();
  const nextSiliconPerson: SiliconPerson = {
    ...siliconPerson,
    assistantSelfMemory: removeSelfMemoryEntry(siliconPerson.assistantSelfMemory, stableEntryId(candidate.id), timestamp),
    updatedAt: timestamp,
  };
  deps.siliconPersons[index] = nextSiliconPerson;
  try {
    await deps.saveSiliconPerson(nextSiliconPerson);
    const rolledBack = await deps.memoryVault.markCandidateRolledBack(candidate.id);
    console.info("[memory-candidate-apply] 已回滚助手自我记忆候选", {
      candidateId: candidate.id,
      siliconPersonId: siliconPerson.id,
    });
    return { candidate: rolledBack, siliconPerson: nextSiliconPerson };
  } catch (error) {
    deps.siliconPersons[index] = siliconPerson;
    console.error("[memory-candidate-apply] 回滚助手自我记忆候选失败，已恢复内存状态", {
      candidateId: candidate.id,
      siliconPersonId: siliconPerson.id,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}
