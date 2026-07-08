import { DEFAULT_RECURRING_FAILURE_PAUSE_THRESHOLD, type ScheduleJob } from "@shared/contracts";

type ReliabilityMetaOptions = {
  includeFirstFailure?: boolean;
  includeLastError?: boolean;
  formatFirstFailureAt?: (iso: string, timezone: string) => string;
};

/** 判断计划任务是否因默认连续失败预算自动暂停，供列表、详情和编辑器保持同一口径。 */
export function isDefaultFailurePausedScheduleJob(job: ScheduleJob): boolean {
  return (
    job.status === "paused" &&
    !job.retryPolicy &&
    (job.retryState?.retryCount ?? 0) >= DEFAULT_RECURRING_FAILURE_PAUSE_THRESHOLD
  );
}

/** 生成定时任务可靠性策略文案，统一个人任务、助手任务和详情页展示。 */
export function buildScheduleJobReliabilityMeta(
  job: ScheduleJob,
  options: ReliabilityMetaOptions = {},
): string[] {
  const meta: string[] = [];
  if (job.retryPolicy?.enabled) {
    meta.push(`失败后 ${job.retryPolicy.delayMinutes} 分钟重试，最多 ${job.retryPolicy.maxRetries} 次`);
  }
  if (job.retryState && job.retryPolicy?.enabled) {
    meta.push(`当前重试 ${job.retryState.retryCount}/${job.retryPolicy.maxRetries}`);
  }
  if (job.retryState && !job.retryPolicy) {
    const retryCount = Math.max(0, job.retryState.retryCount);
    if (isDefaultFailurePausedScheduleJob(job)) {
      meta.push(`连续失败 ${retryCount}/${DEFAULT_RECURRING_FAILURE_PAUSE_THRESHOLD}，已自动暂停`);
    } else {
      meta.push(`连续失败 ${retryCount}/${DEFAULT_RECURRING_FAILURE_PAUSE_THRESHOLD}`);
    }
  }
  if (options.includeFirstFailure && job.retryState?.firstFailedAt) {
    const formatted = options.formatFirstFailureAt
      ? options.formatFirstFailureAt(job.retryState.firstFailedAt, job.timezone)
      : job.retryState.firstFailedAt;
    meta.push(`首次失败 ${formatted}`);
  }
  if (options.includeLastError && job.retryState?.lastError?.trim()) {
    const normalizedError = job.retryState.lastError.replace(/\s+/g, " ").trim();
    const boundedError = normalizedError.length > 80 ? `${normalizedError.slice(0, 77)}...` : normalizedError;
    meta.push(`最近失败：${boundedError}`);
  }
  if (job.wakePolicy?.mode === "skip_missed") {
    meta.push(`过期 ${job.wakePolicy.graceMinutes ?? 0} 分钟后跳过`);
  } else if (job.wakePolicy?.mode === "catch_up") {
    meta.push("恢复后补跑错过触发");
  }
  return meta;
}

/** 将可靠性策略数组压成单行摘要，列表场景直接复用。 */
export function formatScheduleJobReliabilityLabel(job: ScheduleJob): string {
  return buildScheduleJobReliabilityMeta(job).join(" · ");
}
