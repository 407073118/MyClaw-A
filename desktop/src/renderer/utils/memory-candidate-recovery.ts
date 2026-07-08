import type { MemoryCandidate } from "@shared/contracts";

export type ManualRecoveryCandidateMeta = {
  failureCount?: number;
  automationControlPath?: string;
};

export type ScheduleJobCandidateMeta = {
  kind: "manual_recovery" | "schedule_adjustment";
  failureCount?: number;
  skipCount?: number;
  automationControlPath?: string;
};

/** 判断未知值是否是普通对象，用于安全读取候选结构化 payload。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

/** 解析候选 payload，失败时返回 null，避免页面因坏候选崩溃。 */
function parseCandidatePayload(candidate: MemoryCandidate): Record<string, unknown> | null {
  if (!candidate.structuredPayloadJson) return null;
  try {
    const payload = JSON.parse(candidate.structuredPayloadJson);
    return isRecord(payload) ? payload : null;
  } catch {
    return null;
  }
}

/** 读取安全的本地定时任务详情路径，避免候选注入任意跳转。 */
function resolveAutomationControlPath(payload: Record<string, unknown>, extra: Record<string, unknown>): string | undefined {
  const rawPath = typeof payload.automationControlPath === "string"
    ? payload.automationControlPath
    : extra.automationControlPath;
  return typeof rawPath === "string" && rawPath.startsWith("/time/jobs/")
    ? rawPath
    : undefined;
}

/** 把数字字段规整为非负整数，方便 UI 展示计数。 */
function resolveNonNegativeInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.trunc(value))
    : undefined;
}

/** 从 payload 或 extra 中读取字符串字段，统一支持主字段和兼容扩展字段。 */
function resolveStringField(payload: Record<string, unknown>, extra: Record<string, unknown>, key: string): string | undefined {
  const value = typeof payload[key] === "string" ? payload[key] : extra[key];
  return typeof value === "string" ? value : undefined;
}

/** 判断人工恢复候选是否明确指向定时任务，避免非自动化候选被紧急置顶。 */
function isScheduleJobManualRecoveryPayload(payload: Record<string, unknown>, extra: Record<string, unknown>): boolean {
  return resolveStringField(payload, extra, "sourceKind") === "schedule_job"
    || resolveStringField(payload, extra, "recoveryTargetKind") === "schedule_job";
}

/** 解析与定时任务相关的学习候选，用于 Time Center 聚合恢复和调整建议。 */
export function resolveScheduleJobCandidateMeta(candidate: MemoryCandidate): ScheduleJobCandidateMeta | null {
  const payload = parseCandidatePayload(candidate);
  if (!payload) return null;
  const extra = isRecord(payload.extra) ? payload.extra : {};
  const automationControlPath = resolveAutomationControlPath(payload, extra);
  const requiresManualRecovery = payload.requiresManualRecovery === true || extra.requiresManualRecovery === true;
  if (requiresManualRecovery && isScheduleJobManualRecoveryPayload(payload, extra)) {
    const rawFailureCount = typeof payload.failureCount === "number" ? payload.failureCount : extra.failureCount;
    return {
      kind: "manual_recovery",
      failureCount: resolveNonNegativeInteger(rawFailureCount),
      automationControlPath,
    };
  }
  const requiresScheduleAdjustment = payload.requiresScheduleAdjustment === true || extra.requiresScheduleAdjustment === true;
  const sourceKind = resolveStringField(payload, extra, "sourceKind");
  if (requiresScheduleAdjustment && sourceKind === "schedule_job_skip_missed") {
    const rawSkipCount = typeof payload.skipCount === "number" ? payload.skipCount : extra.skipCount;
    return {
      kind: "schedule_adjustment",
      skipCount: resolveNonNegativeInteger(rawSkipCount),
      automationControlPath,
    };
  }
  return null;
}

/** 解析学习候选中的人工恢复元数据，只允许跳转到本地定时任务详情页。 */
export function resolveManualRecoveryCandidateMeta(candidate: MemoryCandidate): ManualRecoveryCandidateMeta | null {
  const meta = resolveScheduleJobCandidateMeta(candidate);
  return meta?.kind === "manual_recovery"
    ? { failureCount: meta.failureCount, automationControlPath: meta.automationControlPath }
    : null;
}
