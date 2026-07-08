import type { ScheduleJob } from "@shared/contracts";

import { createLogger } from "./logger";

const logger = createLogger("time-job-executor");

const ASSISTANT_PROMPT_OUTPUT_LIMIT = 500;

export type TimeJobExecutorDeps = {
  startWorkflowRun: (input: { workflowId: string; siliconPersonId?: string; sourceLongRunRecordId?: string; signal?: AbortSignal }) => Promise<{ runId: string }>;
  sendSiliconPersonMessage: (input: { siliconPersonId: string; content: string; signal?: AbortSignal }) => Promise<TimeJobExecutionResult | void>;
  runAssistantPrompt: (input: { job: ScheduleJob; prompt: string; signal?: AbortSignal }) => Promise<{ outputSummary: string; sessionId: string }>;
};

export type TimeJobExecutionResult = {
  outputSummary?: string;
  sessionId?: string;
  workflowRunId?: string;
};

export type TimeJobExecutionOptions = {
  signal?: AbortSignal;
  ledgerRecordId?: string;
};

export type TimeJobExecutor = ReturnType<typeof createTimeJobExecutor>;

/** 在副作用开始前检查取消信号，防止丢失租约的旧执行者继续动作。 */
function throwIfScheduleJobAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error("计划任务执行已取消");
  }
}

/** 仅在存在 signal 时附加到依赖入参，避免旧测试和旧调用看到多余 undefined 字段。 */
function attachSignal<T extends Record<string, unknown>>(input: T, signal?: AbortSignal): T & { signal?: AbortSignal } {
  return signal ? { ...input, signal } : input;
}

/** 创建定时任务执行器，把 schedule job 映射到具体的 workflow 或助手动作。 */
export function createTimeJobExecutor(deps: TimeJobExecutorDeps) {
  return {
    /** 执行单条到期的计划任务，并输出统一的中文日志。 */
    async execute(job: ScheduleJob, options: TimeJobExecutionOptions = {}): Promise<TimeJobExecutionResult | void> {
      logger.info("开始执行计划任务", {
        jobId: job.id,
        title: job.title,
        executor: job.executor,
        ownerScope: job.ownerScope,
        ownerId: job.ownerId ?? null,
      });
      throwIfScheduleJobAborted(options.signal);

      switch (job.executor) {
        case "workflow": {
          if (!job.executorTargetId) {
            throw new Error("workflow 类型计划任务缺少 executorTargetId");
          }
          const workflowRun = await deps.startWorkflowRun(attachSignal({
            workflowId: job.executorTargetId,
            ...(job.ownerScope === "silicon_person" ? { siliconPersonId: job.ownerId } : {}),
            ...(options.ledgerRecordId ? { sourceLongRunRecordId: options.ledgerRecordId } : {}),
          }, options.signal));
          logger.info("计划任务已触发工作流运行", {
            jobId: job.id,
            workflowId: job.executorTargetId,
            siliconPersonId: job.ownerId ?? null,
            workflowRunId: workflowRun.runId,
          });
          return { workflowRunId: workflowRun.runId };
        }

        case "silicon_person": {
          const siliconPersonId = job.executorTargetId ?? job.ownerId;
          if (!siliconPersonId) {
            throw new Error("silicon_person 类型计划任务缺少目标助手 ID");
          }
          const content = (job.description ?? job.title).trim();
          const result = await deps.sendSiliconPersonMessage(attachSignal({
            siliconPersonId,
            content,
          }, options.signal));
          logger.info("计划任务已向助手派发消息", {
            jobId: job.id,
            siliconPersonId,
            sessionId: result?.sessionId ?? null,
          });
          return result;
        }

        case "assistant_prompt": {
          const prompt = (job.description ?? job.title).trim();
          if (!prompt) {
            throw new Error("assistant_prompt 类型计划任务缺少 prompt 内容（description/title 都为空）");
          }
          const { outputSummary, sessionId } = await deps.runAssistantPrompt(attachSignal({ job, prompt }, options.signal));
          const truncated = outputSummary.length > ASSISTANT_PROMPT_OUTPUT_LIMIT
            ? outputSummary.slice(0, ASSISTANT_PROMPT_OUTPUT_LIMIT) + "…"
            : outputSummary;
          logger.info("计划任务 assistant_prompt 已生成摘要", {
            jobId: job.id,
            promptLength: prompt.length,
            outputLength: outputSummary.length,
            sessionId,
          });
          return { outputSummary: truncated, sessionId };
        }

        default:
          logger.warn("计划任务命中未知 executor 类型，跳过执行", {
            jobId: job.id,
            executor: job.executor,
          });
          return;
      }
    },
  };
}
