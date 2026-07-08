import type { CreateMemoryCandidateInput, MemoryCandidateKind, MemoryDomain, MemoryScope } from "@shared/contracts";

type TurnMessage = {
  id: string;
  content: string;
};

export type ExtractTurnMemoryCandidatesInput = {
  sessionId: string;
  siliconPersonId?: string | null;
  userMessage?: TurnMessage | null;
  assistantMessage?: TurnMessage | null;
  maxCandidates?: number;
};

type AssistantSelfMemoryListKey = "serviceLessons" | "failureLessons" | "operatingPreferences";

const ASSISTANT_SELF_MEMORY_MARKERS: Array<{
  listKey: AssistantSelfMemoryListKey;
  title: string;
  pattern: RegExp;
}> = [
  { listKey: "serviceLessons", title: "服务教训", pattern: /^(?:服务教训|服务经验|lesson|service lesson)[:：]\s*(.+)$/i },
  { listKey: "failureLessons", title: "失败教训", pattern: /^(?:失败教训|复盘教训|failure lesson|mistake)[:：]\s*(.+)$/i },
  { listKey: "operatingPreferences", title: "运行偏好", pattern: /^(?:运行偏好|偏好|preference|operating preference)[:：]\s*(.+)$/i },
];

const USER_PREFERENCE_PATTERNS = [
  /(?:请记住|记住一点|记住[:：])\s*(.{2,180})/iu,
  /(?:我习惯|我的习惯是|我偏好|我喜欢|我希望)\s*(.{2,180})/iu,
  /(?:以后|今后|下次).{0,30}(?:优先|默认|先|不要|别|必须|应该|需要|用|写|讲)(.{0,160})/iu,
  /(?:不要再|别再|以后不要|下次不要)\s*(.{2,180})/iu,
  /\b(?:please always|always|prefer|my preference is|do not|don't|never)\b\s*(.{2,180})/iu,
];

const PROJECT_FACT_PATTERNS = [
  /(?:项目约定|本项目约定|这个项目|本项目|代码库|仓库|repo|repository).{2,180}/iu,
  /(?:技术栈|架构约定|目录约定|命名约定|开发约定)[:：]?\s*(.{2,180})/iu,
  /^(?:项目事实|Project fact)[:：]\s*(.{2,180})/imu,
];

const REMINDER_PATTERNS = [
  /(?:提醒我|下次提醒我|记得提醒|到时候提醒).{2,180}/iu,
  /(?:每天|每周|每月|每年|定期).{0,60}(?:提醒|检查|复盘|同步|运行|执行).{0,120}/iu,
  /\b(?:remind me|daily|weekly|monthly|follow up)\b\s*(.{2,180})/iu,
];

const TASK_COMMITMENT_PATTERNS = [
  /^(?:任务承诺|行动项|待办|todo|task)[:：]\s*(.{2,180})/imu,
  /(?:我承诺|我会|需要我|需要我们|帮我).{0,80}(?:完成|跟进|处理|整理|复盘|实现).{0,120}/iu,
];

const EXPLICIT_DATE_TIME_PATTERN = /\b(20\d{2}-\d{2}-\d{2})[T\s]+(\d{2}:\d{2})(?::\d{2})?(?:\s*(Z|[+-]\d{2}:?\d{2}))?\b/u;

/** 压缩候选正文，保留证据可读性同时避免收件箱被长消息撑爆。 */
function compactText(text: string, limit = 520): string {
  return text.replace(/\s+/g, " ").trim().slice(0, limit);
}

/** 粗略识别密钥/令牌类内容，避免把敏感凭据沉淀成长期候选。 */
function containsSecretLikeText(text: string): boolean {
  return [
    /\b(?:api[_-]?key|secret|password|passwd|token|access[_-]?key)\b/i,
    /\bsk-[A-Za-z0-9_-]{16,}\b/,
    /\b[A-Za-z0-9_/-]{24,}\.[A-Za-z0-9_/-]{16,}\.[A-Za-z0-9_/-]{16,}\b/,
  ].some((pattern) => pattern.test(text));
}

/** 构建可应用到助手自我记忆的结构化 payload，当前只入候选箱等待审批。 */
function buildAssistantSelfMemoryPayload(listKey: AssistantSelfMemoryListKey, title: string, body: string): string {
  return JSON.stringify({
    target: "assistantSelfMemory",
    listKey,
    title,
    body,
    status: "active",
  });
}

/** 从显式日期时间中生成 ISO-like 字符串；模糊时间不猜，避免误触发提醒。 */
function extractExplicitDateTime(text: string): string | null {
  const match = text.match(EXPLICIT_DATE_TIME_PATTERN);
  if (!match) return null;
  const [, date, time, zone] = match;
  const offset = zone?.trim().replace(/([+-]\d{2})(\d{2})$/, "$1:$2") ?? "";
  return `${date}T${time}:00${offset}`;
}

/** 构建提醒候选的结构化 payload；缺少明确时间时仅保留目标，等待用户编辑。 */
function buildReminderPayload(title: string, body: string, sourceText: string): string {
  const triggerAt = extractExplicitDateTime(sourceText);
  return JSON.stringify({
    target: "reminder",
    title,
    body,
    timezone: "Asia/Shanghai",
    ...(triggerAt ? { triggerAt } : {}),
  });
}

/** 构建任务承诺候选的结构化 payload；只有显式时间才写 dueAt。 */
function buildTaskCommitmentPayload(title: string, body: string, sourceText: string): string {
  const dueAt = extractExplicitDateTime(sourceText);
  return JSON.stringify({
    target: "taskCommitment",
    title,
    description: body,
    timezone: "Asia/Shanghai",
    priority: "medium",
    ...(dueAt ? { dueAt } : {}),
  });
}

/** 判断用户本轮是否在明确纠正助手服务方式，只有强信号才进入助手自我记忆候选。 */
function hasUserServiceCorrectionSignal(text: string): boolean {
  const compact = compactText(text, 800);
  if (!compact) return false;
  return [
    /第一部分.*(?:没|没有).*讲明白/u,
    /(?:你|助手).*(?:没|没有).*讲(?:清|明白)/u,
    /(?:不要再|别再).*(?:这样|这么|直接|省略|假设)/u,
    /(?:不对|错了|误解了|理解错了).*(?:以后|下次|记住|别)/u,
    /\b(?:next time|do not|don't|please always|you misunderstood)\b/i,
  ].some((pattern) => pattern.test(compact));
}

/** 取第一个正则命中的正文，找不到时返回空字符串。 */
function firstMatchText(text: string, patterns: RegExp[]): string {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    const value = match?.[1]?.trim() || match?.[0]?.trim();
    if (value) {
      return value;
    }
  }
  return "";
}

/** 创建普通记忆候选，统一填充 session scope 和证据字段。 */
function createMemoryCandidate(input: {
  type: CreateMemoryCandidateInput["type"];
  title: string;
  body: string;
  confidence: number;
  messageId: string;
  domain: MemoryDomain;
  scope: MemoryScope;
  candidateKind?: MemoryCandidateKind;
  trustLevel?: CreateMemoryCandidateInput["trustLevel"];
  riskLevel?: CreateMemoryCandidateInput["riskLevel"];
  structuredPayloadJson?: string;
}): CreateMemoryCandidateInput {
  return {
    type: input.type,
    title: input.title,
    body: input.body,
    confidence: input.confidence,
    evidenceIds: [input.messageId],
    domain: input.domain,
    scope: input.scope,
    candidateKind: input.candidateKind ?? "remember",
    trustLevel: input.trustLevel ?? "medium",
    riskLevel: input.riskLevel ?? "low",
    sourceIds: [input.messageId],
    ...(input.structuredPayloadJson ? { structuredPayloadJson: input.structuredPayloadJson } : {}),
  };
}

/** 从助手显式学习标记中提取自我记忆候选，避免对普通回答做过度推断。 */
function extractMarkedAssistantSelfMemoryCandidates(input: {
  siliconPersonId: string;
  assistantMessageId: string;
  assistantContent: string;
}): CreateMemoryCandidateInput[] {
  const candidates: CreateMemoryCandidateInput[] = [];
  for (const rawLine of input.assistantContent.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || containsSecretLikeText(line)) continue;
    for (const marker of ASSISTANT_SELF_MEMORY_MARKERS) {
      const match = line.match(marker.pattern);
      if (!match?.[1]) continue;
      const body = compactText(match[1]);
      if (!body) continue;
      candidates.push({
        type: "AssistantSelfMemoryCandidate",
        title: marker.title,
        body,
        confidence: 0.8,
        evidenceIds: [input.assistantMessageId],
        domain: "assistant_self",
        scope: { kind: "silicon_person", id: input.siliconPersonId },
        candidateKind: "remember",
        trustLevel: "medium",
        riskLevel: "low",
        sourceIds: [input.assistantMessageId],
        structuredPayloadJson: buildAssistantSelfMemoryPayload(marker.listKey, marker.title, body),
      });
      break;
    }
    if (candidates.length >= 3) break;
  }
  return candidates;
}

/** 从用户纠正中提取助手失败教训候选，先进入审批流而不是直接改自我记忆。 */
function extractUserCorrectionAssistantSelfMemoryCandidate(input: {
  siliconPersonId: string;
  userMessageId: string;
  userContent: string;
}): CreateMemoryCandidateInput[] {
  if (!hasUserServiceCorrectionSignal(input.userContent) || containsSecretLikeText(input.userContent)) {
    return [];
  }
  const body = `用户纠正的服务方式：${compactText(input.userContent, 420)}`;
  return [{
    type: "AssistantSelfMemoryCandidate",
    title: "用户纠正的服务方式",
    body,
    confidence: 0.74,
    evidenceIds: [input.userMessageId],
    domain: "assistant_self",
    scope: { kind: "silicon_person", id: input.siliconPersonId },
    candidateKind: "remember",
    trustLevel: "medium",
    riskLevel: "low",
    sourceIds: [input.userMessageId],
    structuredPayloadJson: buildAssistantSelfMemoryPayload("failureLessons", "用户纠正的服务方式", body),
  }];
}

/** 从用户消息中提取明确偏好候选。 */
function extractUserPreferenceCandidate(input: {
  sessionId: string;
  userMessageId: string;
  userContent: string;
}): CreateMemoryCandidateInput[] {
  if (containsSecretLikeText(input.userContent)) return [];
  const matched = firstMatchText(input.userContent, USER_PREFERENCE_PATTERNS);
  if (!matched) return [];
  const body = compactText(matched, 420);
  if (!body) return [];
  return [createMemoryCandidate({
    type: "LongTermFactCandidate",
    title: "用户偏好",
    body,
    confidence: 0.76,
    messageId: input.userMessageId,
    domain: "user",
    scope: { kind: "session", id: input.sessionId },
  })];
}

/** 从用户和助手显式文本中提取项目事实/约定候选。 */
function extractProjectFactCandidates(input: {
  sessionId: string;
  messageId: string;
  content: string;
}): CreateMemoryCandidateInput[] {
  if (containsSecretLikeText(input.content)) return [];
  const matched = firstMatchText(input.content, PROJECT_FACT_PATTERNS);
  const body = compactText(matched, 420);
  if (!body) return [];
  return [createMemoryCandidate({
    type: "LongTermFactCandidate",
    title: "项目事实",
    body,
    confidence: 0.72,
    messageId: input.messageId,
    domain: "project",
    scope: { kind: "session", id: input.sessionId },
  })];
}

/** 从用户消息中提取提醒或长期承诺候选，仍需用户审批后才会应用。 */
function extractReminderCandidates(input: {
  sessionId: string;
  userMessageId: string;
  userContent: string;
}): CreateMemoryCandidateInput[] {
  if (containsSecretLikeText(input.userContent)) return [];
  const matched = firstMatchText(input.userContent, REMINDER_PATTERNS);
  const body = compactText(matched, 420);
  if (!body) return [];
  return [createMemoryCandidate({
    type: "TodoCandidate",
    title: "提醒候选",
    body,
    confidence: 0.7,
    messageId: input.userMessageId,
    domain: "session",
    scope: { kind: "session", id: input.sessionId },
    candidateKind: "reminder",
    trustLevel: "low",
    riskLevel: "medium",
    structuredPayloadJson: buildReminderPayload("提醒候选", body, input.userContent),
  })];
}

/** 从用户消息中提取明确任务承诺候选，应用时进入 Time Orchestration 而不是普通记忆。 */
function extractTaskCommitmentCandidates(input: {
  sessionId: string;
  userMessageId: string;
  userContent: string;
}): CreateMemoryCandidateInput[] {
  if (containsSecretLikeText(input.userContent)) return [];
  const matched = firstMatchText(input.userContent, TASK_COMMITMENT_PATTERNS);
  const body = compactText(matched, 420);
  if (!body) return [];
  return [createMemoryCandidate({
    type: "TodoCandidate",
    title: "任务承诺候选",
    body,
    confidence: 0.68,
    messageId: input.userMessageId,
    domain: "workflow",
    scope: { kind: "session", id: input.sessionId },
    candidateKind: "task_commitment",
    trustLevel: "low",
    riskLevel: "medium",
    structuredPayloadJson: buildTaskCommitmentPayload("任务承诺候选", body, input.userContent),
  })];
}

/** 对候选做本轮去重，避免一个明确偏好被多个模式重复刷屏。 */
function dedupeCandidates(candidates: CreateMemoryCandidateInput[]): CreateMemoryCandidateInput[] {
  const seen = new Set<string>();
  const result: CreateMemoryCandidateInput[] = [];
  for (const candidate of candidates) {
    const key = [
      candidate.type,
      candidate.domain,
      candidate.scope?.kind ?? "",
      candidate.scope?.id ?? "",
      candidate.candidateKind ?? "",
      candidate.title,
      candidate.body,
    ].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(candidate);
  }
  return result;
}

/** 从一次会话 turn 中提取多主体学习候选，所有结果默认进入候选收件箱。 */
export function extractTurnMemoryCandidates(input: ExtractTurnMemoryCandidatesInput): CreateMemoryCandidateInput[] {
  const userContent = input.userMessage?.content ?? "";
  const assistantContent = input.assistantMessage?.content ?? "";
  const candidates: CreateMemoryCandidateInput[] = [];

  if (input.siliconPersonId && input.assistantMessage) {
    candidates.push(...extractMarkedAssistantSelfMemoryCandidates({
      siliconPersonId: input.siliconPersonId,
      assistantMessageId: input.assistantMessage.id,
      assistantContent,
    }));
  }

  if (input.siliconPersonId && input.userMessage) {
    candidates.push(...extractUserCorrectionAssistantSelfMemoryCandidate({
      siliconPersonId: input.siliconPersonId,
      userMessageId: input.userMessage.id,
      userContent,
    }));
  }

  if (input.userMessage) {
    candidates.push(...extractUserPreferenceCandidate({
      sessionId: input.sessionId,
      userMessageId: input.userMessage.id,
      userContent,
    }));
    candidates.push(...extractProjectFactCandidates({
      sessionId: input.sessionId,
      messageId: input.userMessage.id,
      content: userContent,
    }));
    candidates.push(...extractReminderCandidates({
      sessionId: input.sessionId,
      userMessageId: input.userMessage.id,
      userContent,
    }));
    candidates.push(...extractTaskCommitmentCandidates({
      sessionId: input.sessionId,
      userMessageId: input.userMessage.id,
      userContent,
    }));
  }

  if (input.assistantMessage) {
    candidates.push(...extractProjectFactCandidates({
      sessionId: input.sessionId,
      messageId: input.assistantMessage.id,
      content: assistantContent,
    }));
  }

  return dedupeCandidates(candidates).slice(0, Math.max(0, input.maxCandidates ?? 5));
}
