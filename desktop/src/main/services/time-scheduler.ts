import { DEFAULT_RECURRING_FAILURE_PAUSE_THRESHOLD, type AvailabilityPolicy, type Reminder, type ScheduleJob } from "@shared/contracts";

import { findNextCronRunAt } from "./schedule-job-next-run";

type DueReminder = Pick<Reminder, "id" | "title" | "body" | "triggerAt" | "timezone" | "status">;
type DueScheduleJob = ScheduleJob;

export type TimeExecutionRunInput = {
  runId?: string;
  entityKind: "reminder" | "schedule_job";
  entityId: string;
  status: "running" | "completed" | "failed" | "cancelled";
  startedAt: string;
  finishedAt?: string;
  note?: string;
  jobId?: string;
  outputSummary?: string;
  errorMessage?: string;
  sessionId?: string;
  workflowRunId?: string;
};

export type TimeExecutionRunResult = {
  runId?: string;
};

export type TimeScheduleJobRunResult = {
  outputSummary?: string;
  sessionId?: string;
  workflowRunId?: string;
};

export type TimeScheduleJobRunOptions = {
  signal?: AbortSignal;
  ledgerRecordId?: string;
};

export type TimeScheduleJobRunClaim = {
  job: DueScheduleJob;
  runId: string;
  leaseToken?: string;
  leaseExpiresAt?: string;
};

export type TimeScheduleJobRunFinishInput = {
  job: ScheduleJob;
  runId: string;
  leaseToken: string;
};

export type TimeScheduleJobRunRenewInput = {
  jobId: string;
  runId: string;
  leaseToken: string;
  renewedAt: string;
};

export type TimeScheduleJobRunRenewResult = {
  leaseExpiresAt?: string;
};

type ActiveScheduleJobRun = {
  abortController: AbortController;
  cancelRequested: boolean;
  cancelReason?: string;
  workflowRunId?: string;
};

export type TimeSchedulerDeps = {
  now?: () => Date;
  intervalMs?: number;
  leaseHeartbeatMs?: number;
  jobExecutionTimeoutMs?: number;
  listDueReminders: (at: Date) => Promise<DueReminder[]>;
  listDueJobs: (at: Date) => Promise<DueScheduleJob[]>;
  notifyReminder: (reminder: DueReminder, policy: AvailabilityPolicy | null) => Promise<boolean | void>;
  markReminderDelivered: (id: string, deliveredAt: string) => Promise<void>;
  recordExecutionRun: (run: TimeExecutionRunInput) => Promise<TimeExecutionRunResult | void>;
  getAvailabilityPolicy: () => Promise<AvailabilityPolicy | null>;
  saveScheduleJob: (job: ScheduleJob) => Promise<void>;
  claimScheduleJobRun?: (job: DueScheduleJob, startedAt: string) => Promise<TimeScheduleJobRunClaim | null>;
  finishScheduleJobRun?: (input: TimeScheduleJobRunFinishInput) => Promise<boolean | void>;
  renewScheduleJobRun?: (input: TimeScheduleJobRunRenewInput) => Promise<TimeScheduleJobRunRenewResult | null | void>;
  runScheduleJob?: (job: DueScheduleJob, options?: TimeScheduleJobRunOptions) => Promise<TimeScheduleJobRunResult | void>;
  cancelWorkflowRun?: (workflowRunId: string, reason?: string) => Promise<void> | void;
  recordScheduleJobLedger?: (event: {
    phase: "started" | "finished";
    job: DueScheduleJob;
    ledgerRecordId?: string;
    status?: "running" | "succeeded" | "failed" | "cancelled";
    summary?: string;
    error?: string;
    workflowRunId?: string;
  }) => Promise<{ ledgerRecordId?: string } | void>;
  /** 心跳感知 tick，可选。不传则跳过。 */
  awarenessTick?: () => Promise<void>;
};

export type TimeScheduler = ReturnType<typeof createTimeScheduler>;

/** 根据任务类型和本次执行结果，计算应落库的下一版计划任务状态。 */
function buildNextScheduleJobState(
  job: ScheduleJob,
  finishedAt: string,
  succeeded: boolean,
  failureNote?: string,
): ScheduleJob {
  const retryPolicy = job.retryPolicy;
  const currentRetryCount = job.retryState?.retryCount ?? 0;
  const defaultFailureRetryCount = currentRetryCount + 1;
  const defaultFailureRetryState = {
    retryCount: defaultFailureRetryCount,
    firstFailedAt: job.retryState?.firstFailedAt ?? finishedAt,
    lastError: failureNote,
  };
  if (!succeeded && retryPolicy?.enabled && retryPolicy.maxRetries > currentRetryCount) {
    const retryCount = currentRetryCount + 1;
    const delayMinutes = Math.max(1, retryPolicy.delayMinutes);
    return {
      ...job,
      lastRunAt: finishedAt,
      nextRunAt: new Date(Date.parse(finishedAt) + delayMinutes * 60_000).toISOString(),
      status: "scheduled",
      retryState: {
        retryCount,
        firstFailedAt: job.retryState?.firstFailedAt ?? finishedAt,
        lastError: failureNote,
      },
      updatedAt: finishedAt,
    };
  }

  if (!succeeded && retryPolicy?.enabled && retryPolicy.maxRetries <= currentRetryCount && job.scheduleKind !== "once") {
    return {
      ...job,
      lastRunAt: finishedAt,
      nextRunAt: undefined,
      status: "paused",
      retryState: {
        retryCount: currentRetryCount,
        firstFailedAt: job.retryState?.firstFailedAt ?? finishedAt,
        lastError: failureNote,
      },
      updatedAt: finishedAt,
    };
  }

  if (!succeeded && !retryPolicy && job.scheduleKind !== "once" && defaultFailureRetryCount >= DEFAULT_RECURRING_FAILURE_PAUSE_THRESHOLD) {
    return {
      ...job,
      lastRunAt: finishedAt,
      nextRunAt: undefined,
      status: "paused",
      retryState: defaultFailureRetryState,
      updatedAt: finishedAt,
    };
  }

  if (job.scheduleKind === "once") {
    return {
      ...job,
      lastRunAt: finishedAt,
      nextRunAt: undefined,
      status: succeeded ? "completed" : "failed",
      retryState: succeeded ? undefined : {
        retryCount: currentRetryCount,
        firstFailedAt: job.retryState?.firstFailedAt ?? finishedAt,
        lastError: failureNote,
      },
      updatedAt: finishedAt,
    };
  }

  if (job.scheduleKind === "interval" && job.intervalMinutes && job.intervalMinutes > 0) {
    return {
      ...job,
      lastRunAt: finishedAt,
      nextRunAt: new Date(Date.parse(finishedAt) + job.intervalMinutes * 60_000).toISOString(),
      status: "scheduled",
      retryState: succeeded || retryPolicy ? undefined : defaultFailureRetryState,
      updatedAt: finishedAt,
    };
  }

  if (job.scheduleKind === "cron" && job.cronExpression) {
    const nextRunAt = findNextCronRunAt(job.cronExpression, new Date(finishedAt), job.timezone);
    return {
      ...job,
      lastRunAt: finishedAt,
      nextRunAt: nextRunAt ?? undefined,
      status: nextRunAt ? "scheduled" : (succeeded ? "completed" : "failed"),
      retryState: succeeded || retryPolicy ? undefined : defaultFailureRetryState,
      updatedAt: finishedAt,
    };
  }

  return {
    ...job,
    lastRunAt: finishedAt,
    nextRunAt: undefined,
    status: succeeded ? "completed" : "failed",
    retryState: undefined,
    updatedAt: finishedAt,
  };
}

/** 用户取消只终止本次运行：一次性任务转 cancelled，周期任务回到下一次正常 cadence。 */
function buildCancelledScheduleJobState(job: ScheduleJob, finishedAt: string): ScheduleJob {
  if (job.scheduleKind === "once") {
    return {
      ...job,
      lastRunAt: finishedAt,
      nextRunAt: undefined,
      status: "cancelled",
      retryState: undefined,
      updatedAt: finishedAt,
    };
  }

  if (job.scheduleKind === "interval" && job.intervalMinutes && job.intervalMinutes > 0) {
    return {
      ...job,
      lastRunAt: finishedAt,
      nextRunAt: new Date(Date.parse(finishedAt) + job.intervalMinutes * 60_000).toISOString(),
      status: "scheduled",
      retryState: undefined,
      updatedAt: finishedAt,
    };
  }

  if (job.scheduleKind === "cron" && job.cronExpression) {
    const nextRunAt = findNextCronRunAt(job.cronExpression, new Date(finishedAt), job.timezone);
    return {
      ...job,
      lastRunAt: finishedAt,
      nextRunAt: nextRunAt ?? undefined,
      status: nextRunAt ? "scheduled" : "cancelled",
      retryState: undefined,
      updatedAt: finishedAt,
    };
  }

  return {
    ...job,
    lastRunAt: finishedAt,
    nextRunAt: undefined,
    status: "cancelled",
    retryState: undefined,
    updatedAt: finishedAt,
  };
}

/** 判断错过的计划任务是否已超过用户允许的补跑宽限期。 */
function shouldSkipMissedScheduleJob(job: ScheduleJob, current: Date): boolean {
  if (job.wakePolicy?.mode !== "skip_missed" || !job.nextRunAt) {
    return false;
  }
  const nextRunAtMs = Date.parse(job.nextRunAt);
  if (!Number.isFinite(nextRunAtMs)) {
    return false;
  }
  const graceMinutes = Math.max(0, job.wakePolicy.graceMinutes ?? 0);
  return current.getTime() - nextRunAtMs > graceMinutes * 60_000;
}

/** 基于原始触发点推进 interval，避免唤醒时把下一轮正常 cadence 也吞掉。 */
function resolveSkippedIntervalNextRunAt(job: ScheduleJob, skippedAt: string): string | undefined {
  if (!job.intervalMinutes || job.intervalMinutes <= 0) {
    return undefined;
  }
  const skippedAtMs = Date.parse(skippedAt);
  if (!Number.isFinite(skippedAtMs)) {
    return undefined;
  }
  const intervalMs = job.intervalMinutes * 60_000;
  const graceMs = Math.max(0, job.wakePolicy?.graceMinutes ?? 0) * 60_000;
  let nextRunAtMs = Date.parse(job.nextRunAt ?? "");
  if (!Number.isFinite(nextRunAtMs)) {
    nextRunAtMs = skippedAtMs + intervalMs;
  }
  while (skippedAtMs - nextRunAtMs > graceMs) {
    nextRunAtMs += intervalMs;
  }
  return new Date(nextRunAtMs).toISOString();
}

/** 休眠恢复后跳过过期触发点，并推进到下一次计划时间。 */
function buildSkippedMissedScheduleJobState(job: ScheduleJob, skippedAt: string): ScheduleJob {
  if (job.scheduleKind === "once") {
    return {
      ...job,
      nextRunAt: undefined,
      status: "completed",
      retryState: undefined,
      updatedAt: skippedAt,
    };
  }

  if (job.scheduleKind === "interval" && job.intervalMinutes && job.intervalMinutes > 0) {
    return {
      ...job,
      nextRunAt: resolveSkippedIntervalNextRunAt(job, skippedAt),
      status: "scheduled",
      retryState: undefined,
      updatedAt: skippedAt,
    };
  }

  if (job.scheduleKind === "cron" && job.cronExpression) {
    const nextRunAt = findNextCronRunAt(job.cronExpression, new Date(skippedAt), job.timezone);
    return {
      ...job,
      nextRunAt: nextRunAt ?? undefined,
      status: nextRunAt ? "scheduled" : "completed",
      retryState: undefined,
      updatedAt: skippedAt,
    };
  }

  return {
    ...job,
    nextRunAt: undefined,
    status: "completed",
    retryState: undefined,
    updatedAt: skippedAt,
  };
}

export function createTimeScheduler(deps: TimeSchedulerDeps) {
  const now = deps.now ?? (() => new Date());
  // 默认 60s 巡检：cron 表达式最小粒度本身是 1 分钟，30s 巡检意义不大，反而每次都扫
  // 两张表（reminders / schedule_jobs）+ sql.js 同步 SQL 阻塞 main 进程 event loop。
  // 若有更激进需求（间隔任务 < 1min），实例化时显式传 intervalMs 即可。
  const intervalMs = deps.intervalMs ?? 60_000;
  // 单次 tick 占用上限：超过此时长强制释放 running 标志，防止某次卡死的 callModel/IPC
  // 让调度器永久暂停（此前一次 fetch 挂起 = 调度系统永远跳过后续 tick）。
  const tickWatchdogMs = 5 * 60_000;
  // 计划任务租约默认每分钟续租一次，低于 store 的 5 分钟陈旧阈值，避免长任务被重复认领。
  const leaseHeartbeatMs = deps.leaseHeartbeatMs ?? 60_000;
  // 单个计划任务默认不额外限时；调用方可显式传入上限，避免某个执行器永久占住 tick。
  const jobExecutionTimeoutMs = deps.jobExecutionTimeoutMs ?? 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  let running = false;
  let runningStartedAt = 0;
  const activeScheduleJobRuns = new Map<string, ActiveScheduleJobRun>();

  /** 以 fire-and-forget 方式请求一次调度，确保启动或唤醒补跑失败时有日志而不是静默吞掉。 */
  function requestImmediateTick(reason: string): void {
    console.info("[time-scheduler] 请求立即执行调度轮询", { reason });
    void api.tick().catch((error) => {
      console.warn("[time-scheduler] 立即调度轮询失败", {
        reason,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  /** 记录被 wakePolicy 跳过的任务，让用户能从触发记录里追溯“为什么没有执行”。 */
  function buildSkippedScheduleJobSummary(job: DueScheduleJob): string {
    return `已按错过触发策略跳过本次执行，原计划触发时间 ${job.nextRunAt ?? "未知"}`;
  }

  /** 记录被 wakePolicy 跳过的长运行账本，供 Learning Inbox 后续生成待审核改进候选。 */
  async function recordSkippedScheduleJobLedger(job: DueScheduleJob, summary: string): Promise<void> {
    try {
      const started = await deps.recordScheduleJobLedger?.({
        phase: "started",
        job,
        status: "running",
      });
      await deps.recordScheduleJobLedger?.({
        phase: "finished",
        job,
        ledgerRecordId: started?.ledgerRecordId,
        status: "cancelled",
        summary,
      });
    } catch (ledgerError) {
      console.warn("[time-scheduler] 记录跳过计划任务长运行账本失败，继续推进任务状态", {
        jobId: job.id,
        error: ledgerError instanceof Error ? ledgerError.message : String(ledgerError),
      });
    }
  }

  async function recordSkippedScheduleJobRun(job: DueScheduleJob, skippedAt: string): Promise<void> {
    const outputSummary = buildSkippedScheduleJobSummary(job);
    try {
      await deps.recordExecutionRun({
        entityKind: "schedule_job",
        entityId: job.id,
        jobId: job.id,
        status: "cancelled",
        startedAt: skippedAt,
        finishedAt: skippedAt,
        outputSummary,
      });
    } catch (recordError) {
      console.warn("[time-scheduler] 记录跳过的计划任务失败，继续推进任务状态", {
        jobId: job.id,
        error: recordError instanceof Error ? recordError.message : String(recordError),
      });
    }
    await recordSkippedScheduleJobLedger(job, outputSummary);
  }

  /** 格式化任务超时提示，供执行记录和用户排障页展示。 */
  function formatJobExecutionTimeoutMessage(timeoutMs: number): string {
    const seconds = Math.max(1, Math.round(timeoutMs / 1_000));
    return `计划任务执行超过 ${seconds} 秒未完成，已中止本次执行`;
  }

  /** 执行计划任务并在显式超时后中止，避免单个后台任务拖死整个调度器。 */
  async function runScheduleJobWithTimeout(
    job: DueScheduleJob,
    abortController: AbortController,
    ledgerRecordId?: string,
  ): Promise<TimeScheduleJobRunResult | void> {
    if (!deps.runScheduleJob) {
      throw new Error("runScheduleJob dependency is not available");
    }
    if (jobExecutionTimeoutMs <= 0) {
      return deps.runScheduleJob(job, { signal: abortController.signal, ledgerRecordId });
    }

    let timeout: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => {
        abortController.abort();
        reject(new Error(formatJobExecutionTimeoutMessage(jobExecutionTimeoutMs)));
      }, jobExecutionTimeoutMs);
    });

    try {
      return await Promise.race([
        deps.runScheduleJob(job, { signal: abortController.signal, ledgerRecordId }),
        timeoutPromise,
      ]);
    } finally {
      if (timeout) {
        clearTimeout(timeout);
      }
    }
  }

  /** 启动计划任务租约续租心跳，任务结束时由调用方停止。 */
  function startScheduleJobLeaseHeartbeat(
    job: DueScheduleJob,
    runId: string | undefined,
    leaseToken: string | undefined,
    onLeaseLost: (reason: string, error?: unknown) => void,
  ): () => void {
    if (!deps.renewScheduleJobRun || !runId || !leaseToken || leaseHeartbeatMs <= 0) {
      return () => undefined;
    }
    let renewing = false;
    const timer = setInterval(() => {
      if (renewing) {
        return;
      }
      renewing = true;
      const renewedAt = now().toISOString();
      void deps.renewScheduleJobRun?.({
        jobId: job.id,
        runId,
        leaseToken,
        renewedAt,
      }).then((result) => {
        if (result === null) {
          onLeaseLost("renew_rejected");
        }
      }).catch((error) => {
        onLeaseLost("renew_error", error);
      }).finally(() => {
        renewing = false;
      });
    }, leaseHeartbeatMs);

    return () => {
      clearInterval(timer);
    };
  }

  /** 执行单条计划任务并回写执行记录与下次触发状态。 */
  async function runSingleScheduleJob(job: DueScheduleJob): Promise<ScheduleJob> {
    const startedAt = now().toISOString();
    let runningJob: ScheduleJob = {
      ...job,
      status: "running",
      updatedAt: startedAt,
    };
    let succeeded = true;
    let cancelled = false;
    let failureNote: string | undefined;
    let cancellationSummary: string | undefined;
    let outputSummary: string | undefined;
    let sessionId: string | undefined;
    let workflowRunId: string | undefined;
    let ledgerRecordId: string | undefined;
    let executionRunId: string | undefined;
    let leaseToken: string | undefined;
    let leaseLost = false;
    const abortController = new AbortController();
    const activeRunState: ActiveScheduleJobRun = {
      abortController,
      cancelRequested: false,
    };

    /** 生成用户取消摘要，供执行记录、长运行账本和排障 UI 展示。 */
    function resolveCancellationSummary(): string {
      return activeRunState.cancelReason ?? "用户取消了本次计划任务执行";
    }

    /** 标记租约已丢失并中止执行器，避免旧执行者继续产生副作用。 */
    function markLeaseLost(reason: string, error?: unknown): void {
      if (leaseLost) {
        return;
      }
      leaseLost = true;
      console.warn("[time-scheduler] 计划任务租约丢失，正在中止本次执行", {
        jobId: job.id,
        runId: executionRunId ?? null,
        reason,
        error: error instanceof Error ? error.message : error ? String(error) : undefined,
      });
      abortController.abort();
    }

    if (deps.claimScheduleJobRun) {
      const claim = await deps.claimScheduleJobRun(job, startedAt);
      if (!claim) {
        console.info("[time-scheduler] 计划任务认领失败，跳过本次执行", { jobId: job.id });
        return job;
      }
      runningJob = claim.job;
      executionRunId = claim.runId;
      leaseToken = claim.leaseToken;
    } else {
      try {
        await deps.saveScheduleJob(runningJob);
      } catch (claimError) {
        console.warn("[time-scheduler] 标记计划任务运行中失败，跳过本次执行", {
          jobId: job.id,
          error: claimError instanceof Error ? claimError.message : String(claimError),
        });
        return job;
      }

      try {
        const runStart = await deps.recordExecutionRun({
          entityKind: "schedule_job",
          entityId: job.id,
          jobId: job.id,
          status: "running",
          startedAt,
        });
        executionRunId = runStart?.runId;
      } catch (recordStartError) {
        console.warn("[time-scheduler] 记录计划任务开始执行失败，继续执行任务", {
          jobId: job.id,
          error: recordStartError instanceof Error ? recordStartError.message : String(recordStartError),
        });
      }
    }

    activeScheduleJobRuns.set(job.id, activeRunState);
    const stopLeaseHeartbeat = startScheduleJobLeaseHeartbeat(job, executionRunId, leaseToken, markLeaseLost);
    try {
      const ledgerStart = await deps.recordScheduleJobLedger?.({
        phase: "started",
        job: runningJob,
        status: "running",
      });
      ledgerRecordId = ledgerStart?.ledgerRecordId;
      const result = await runScheduleJobWithTimeout(runningJob, abortController, ledgerRecordId);
      workflowRunId = result?.workflowRunId;
      activeRunState.workflowRunId = workflowRunId;
      if (activeRunState.cancelRequested) {
        cancelled = true;
        cancellationSummary = resolveCancellationSummary();
      } else {
        outputSummary = result?.outputSummary;
        sessionId = result?.sessionId;
      }
    } catch (error) {
      if (activeRunState.cancelRequested) {
        cancelled = true;
        cancellationSummary = resolveCancellationSummary();
      } else {
        succeeded = false;
        failureNote = error instanceof Error ? error.message : String(error);
      }
    } finally {
      stopLeaseHeartbeat();
      activeScheduleJobRuns.delete(job.id);
    }

    if (leaseLost) {
      console.warn("[time-scheduler] 计划任务租约已丢失，跳过旧执行者结果写回", {
        jobId: job.id,
        runId: executionRunId ?? null,
      });
      return runningJob;
    }

    const finishedAt = now().toISOString();
    const claimedRunRequiresFinalRecord = Boolean(executionRunId && leaseToken && deps.finishScheduleJobRun);
    try {
      await deps.recordExecutionRun({
        runId: executionRunId,
        entityKind: "schedule_job",
        entityId: job.id,
        jobId: job.id,
        status: cancelled ? "cancelled" : succeeded ? "completed" : "failed",
        startedAt,
        finishedAt,
        note: cancelled ? cancellationSummary : failureNote,
        outputSummary: cancelled ? cancellationSummary : outputSummary,
        errorMessage: cancelled ? undefined : failureNote,
        sessionId,
        workflowRunId,
      });
    } catch (recordError) {
      console.warn("[time-scheduler] 记录计划任务执行结果失败", {
        jobId: job.id,
        error: recordError instanceof Error ? recordError.message : String(recordError),
      });
      if (claimedRunRequiresFinalRecord) {
        console.warn("[time-scheduler] 已认领计划任务无法写入最终运行记录，保留运行态等待恢复", {
          jobId: job.id,
          runId: executionRunId ?? null,
        });
        return runningJob;
      }
    }
    try {
      const shouldKeepLedgerOpenForWorkflow = Boolean(workflowRunId && succeeded && !cancelled);
      if (!shouldKeepLedgerOpenForWorkflow) {
        await deps.recordScheduleJobLedger?.({
          phase: "finished",
          job: runningJob,
          ledgerRecordId,
          status: cancelled ? "cancelled" : succeeded ? "succeeded" : "failed",
          summary: cancelled ? cancellationSummary : outputSummary,
          error: cancelled ? undefined : failureNote,
          workflowRunId,
        });
      } else {
        console.info("[time-scheduler] 工作流型计划任务已触发，长运行账本等待工作流终态回写", {
          jobId: job.id,
          ledgerRecordId: ledgerRecordId ?? null,
          workflowRunId,
        });
      }
    } catch (ledgerError) {
      console.warn("[time-scheduler] 记录计划任务长运行账本失败，继续推进任务状态", {
        jobId: job.id,
        error: ledgerError instanceof Error ? ledgerError.message : String(ledgerError),
      });
    }
    const nextState = cancelled
      ? buildCancelledScheduleJobState(runningJob, finishedAt)
      : buildNextScheduleJobState(runningJob, finishedAt, succeeded, failureNote);
    try {
      if (executionRunId && leaseToken && deps.finishScheduleJobRun) {
        const finished = await deps.finishScheduleJobRun({
          job: nextState,
          runId: executionRunId,
          leaseToken,
        });
        if (finished === false) {
          console.warn("[time-scheduler] 计划任务租约已变化，跳过最终状态覆盖", {
            jobId: job.id,
            runId: executionRunId,
          });
        }
      } else {
        await deps.saveScheduleJob(nextState);
      }
    } catch (saveError) {
      console.warn("[time-scheduler] 保存任务状态失败，可能已被删除", {
        jobId: job.id,
        error: saveError instanceof Error ? saveError.message : String(saveError),
      });
    }
    return nextState;
  }

  const api = {
    /**
     * 启动桌面时间调度轮询，周期检查到期提醒与计划任务。
     */
    start(): void {
      console.info("[time-scheduler] 启动时间调度器", { intervalMs });
      if (timer) {
        return;
      }
      timer = setInterval(() => {
        void api.tick();
      }, intervalMs);
      requestImmediateTick("startup");
    },

    /** 请求一次立即调度，供电源唤醒、手动补跑或外部运行时入口触发。 */
    requestImmediateTick,

    /**
     * 停止桌面时间调度轮询，供应用退出或热重载时调用。
     */
    stop(): void {
      console.info("[time-scheduler] 停止时间调度器");
      if (!timer) {
        return;
      }
      clearInterval(timer);
      timer = null;
    },

    /**
     * 执行一次调度扫描，处理到期提醒并推进计划任务的下一次运行时间。
     */
    async tick(): Promise<void> {
      if (running) {
        const elapsed = Date.now() - runningStartedAt;
        if (elapsed < tickWatchdogMs) {
          console.info("[time-scheduler] 上一轮调度尚未结束，跳过本轮", { elapsedMs: elapsed });
          return;
        }
        console.warn("[time-scheduler] 上一轮调度卡住超过看门狗阈值，强制释放并继续", {
          elapsedMs: elapsed,
          watchdogMs: tickWatchdogMs,
        });
      }
      running = true;
      runningStartedAt = Date.now();
      const current = now();
      const tickPerfStart = Date.now();
      console.info("[time-scheduler] 执行调度轮询", { at: current.toISOString() });

      try {
        const policy = await deps.getAvailabilityPolicy();
        const reminders = await deps.listDueReminders(current);
        for (const reminder of reminders) {
          const startedAt = now().toISOString();
          const delivered = await deps.notifyReminder(reminder, policy);
          if (delivered === false) {
            continue;
          }
          const finishedAt = now().toISOString();
          await deps.markReminderDelivered(reminder.id, finishedAt);
          await deps.recordExecutionRun({
            entityKind: "reminder",
            entityId: reminder.id,
            jobId: reminder.id,
            status: "completed",
            startedAt,
            finishedAt,
          });
        }

        const jobs = await deps.listDueJobs(current);
        if (deps.runScheduleJob) {
          for (const job of jobs) {
            if (shouldSkipMissedScheduleJob(job, current)) {
              const skippedAt = now().toISOString();
              const nextState = buildSkippedMissedScheduleJobState(job, skippedAt);
              console.info("[time-scheduler] 跳过过期计划任务并推进下一次触发", {
                jobId: job.id,
                skippedAt,
                nextRunAt: nextState.nextRunAt ?? null,
              });
              await recordSkippedScheduleJobRun(job, skippedAt);
              await deps.saveScheduleJob(nextState);
              continue;
            }
            await runSingleScheduleJob(job);
          }
        }
        const tickElapsed = Date.now() - tickPerfStart;
        if (tickElapsed > 200) {
          console.warn("[time-scheduler] 单次 tick 耗时偏长", {
            elapsedMs: tickElapsed,
            reminderCount: reminders.length,
            jobCount: jobs.length,
          });
        } else {
          console.info("[time-scheduler] tick 完成", { elapsedMs: tickElapsed });
        }

        // 心跳感知 tick，放在 reminders 和 jobs 之后
        if (deps.awarenessTick) {
          try {
            await Promise.race([
              deps.awarenessTick(),
              new Promise((_, reject) => setTimeout(() => reject(new Error("awareness tick timeout")), 30_000)),
            ]);
          } catch (error) {
            console.warn("[time-scheduler] awareness tick 失败，不影响调度", {
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }
      } finally {
        running = false;
      }
    },

    /** 用户主动取消正在运行的计划任务，返回 false 表示当前没有可中止的活跃运行。 */
    cancelJob(jobId: string, reason = "用户取消了本次计划任务执行"): boolean {
      const activeRun = activeScheduleJobRuns.get(jobId);
      if (!activeRun) {
        console.info("[time-scheduler] 未找到可取消的运行中计划任务", { jobId });
        return false;
      }
      activeRun.cancelRequested = true;
      activeRun.cancelReason = reason;
      console.info("[time-scheduler] 用户请求取消运行中计划任务", { jobId, reason });
      if (!activeRun.abortController.signal.aborted) {
        activeRun.abortController.abort();
      }
      if (activeRun.workflowRunId && deps.cancelWorkflowRun) {
        Promise.resolve(deps.cancelWorkflowRun(activeRun.workflowRunId, reason)).catch((error) => {
          console.warn("[time-scheduler] 取消计划任务关联工作流失败", {
            jobId,
            workflowRunId: activeRun.workflowRunId,
            error: error instanceof Error ? error.message : String(error),
          });
        });
      }
      return true;
    },

    /** 立即执行指定计划任务，供用户手动触发“现在就跑一次”。 */
    async executeJobNow(job: DueScheduleJob): Promise<ScheduleJob> {
      console.info("[time-scheduler] 用户手动立即执行计划任务", {
        jobId: job.id,
        title: job.title,
      });
      return runSingleScheduleJob(job);
    },
  };

  return api;
}
