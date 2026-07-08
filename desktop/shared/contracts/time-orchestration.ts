import type { TimeEntitySource, TimeOwnerScope } from "./calendar";
import type { SessionReasoningEffort } from "./session-runtime";

export type ReminderStatus = "scheduled" | "delivered" | "dismissed" | "cancelled";

export const REMINDER_STATUS_VALUES = [
  "scheduled",
  "delivered",
  "dismissed",
  "cancelled",
] as const satisfies readonly ReminderStatus[];

export type Reminder = {
  id: string;
  kind: "reminder";
  title: string;
  body?: string;
  triggerAt: string;
  timezone: string;
  ownerScope: TimeOwnerScope;
  ownerId?: string;
  status: ReminderStatus;
  source: TimeEntitySource;
  externalRef?: string;
  createdAt: string;
  updatedAt: string;
};

export type ScheduleJobKind = "once" | "interval" | "cron";

export const SCHEDULE_JOB_KIND_VALUES = [
  "once",
  "interval",
  "cron",
] as const satisfies readonly ScheduleJobKind[];

export type ScheduleJobStatus =
  | "scheduled"
  | "running"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

export const SCHEDULE_JOB_STATUS_VALUES = [
  "scheduled",
  "running",
  "paused",
  "completed",
  "failed",
  "cancelled",
] as const satisfies readonly ScheduleJobStatus[];

export type ScheduleJobExecutor = "workflow" | "silicon_person" | "assistant_prompt";

export const SCHEDULE_JOB_EXECUTOR_VALUES = [
  "workflow",
  "silicon_person",
  "assistant_prompt",
] as const satisfies readonly ScheduleJobExecutor[];

export type ScheduleJobSessionMode = "per_run" | "shared";

export const SCHEDULE_JOB_SESSION_MODE_VALUES = [
  "per_run",
  "shared",
] as const satisfies readonly ScheduleJobSessionMode[];

export type ScheduleJobRetryPolicy = {
  enabled: boolean;
  maxRetries: number;
  delayMinutes: number;
};

export type ScheduleJobRetryState = {
  retryCount: number;
  firstFailedAt?: string;
  lastError?: string;
};

/** 未显式配置 retryPolicy 的长期计划任务，连续失败到该阈值后自动暂停。 */
export const DEFAULT_RECURRING_FAILURE_PAUSE_THRESHOLD = 3;

export type ScheduleJobWakePolicy = {
  mode: "catch_up" | "skip_missed";
  graceMinutes?: number;
};

export type ScheduleJob = {
  id: string;
  kind: "schedule_job";
  title: string;
  description?: string;
  scheduleKind: ScheduleJobKind;
  timezone: string;
  ownerScope: TimeOwnerScope;
  ownerId?: string;
  status: ScheduleJobStatus;
  source: TimeEntitySource;
  externalRef?: string;
  startsAt?: string;
  intervalMinutes?: number;
  cronExpression?: string;
  executor: ScheduleJobExecutor;
  executorTargetId?: string;
  /** Prompt 类型定时任务的 session 模式：per_run=每次新建独立 session（默认），shared=复用 job.sessionId 累积。 */
  sessionMode?: ScheduleJobSessionMode;
  /** Prompt 类型定时任务关联的 ChatSession id；shared 模式：单一累积 session；per_run 模式：可缺省或仅作"最近一次 session"指针。 */
  sessionId?: string;
  /** 指定模型 profile id；不指定时执行器走 workspace 默认主模型。 */
  modelProfileId?: string;
  /** 推理深度（low=快速 / medium=思考 / high=深度 / xhigh=极深）；不填默认 medium。 */
  reasoningEffort?: SessionReasoningEffort;
  /** 是否显式启用推理；不填走 session 默认。 */
  reasoningEnabled?: boolean;
  /** 失败后的短重试策略，避免临时错误直接拖到下一轮长期 cadence。 */
  retryPolicy?: ScheduleJobRetryPolicy;
  /** 最近一次失败重试状态，供调度器和 UI 判断任务是否正在恢复。 */
  retryState?: ScheduleJobRetryState;
  /** 应用休眠或长时间离线后如何处理已错过的触发点。 */
  wakePolicy?: ScheduleJobWakePolicy;
  lastRunAt?: string;
  nextRunAt?: string;
  createdAt: string;
  updatedAt: string;
};

export type TimeOwnerFilter = {
  ownerScope?: TimeOwnerScope;
  ownerId?: string | null;
};

export type TimeExecutionRunFilter = TimeOwnerFilter & {
  limit?: number;
};

export type ExecutionRunStatus = "running" | "succeeded" | "failed" | "cancelled";

export const EXECUTION_RUN_STATUS_VALUES = [
  "running",
  "succeeded",
  "failed",
  "cancelled",
] as const satisfies readonly ExecutionRunStatus[];

export type ExecutionRun = {
  id: string;
  jobId: string;
  status: ExecutionRunStatus;
  startedAt: string;
  finishedAt?: string;
  outputSummary?: string;
  errorMessage?: string;
  /** 本次执行所产出的 ChatSession id；per_run 模式下每次都是新生 id，shared 模式下是 job 共用的 sessionId。 */
  sessionId?: string;
  /** workflow 类型定时任务触发的 WorkflowRun id，用于从运行记录追踪和取消后台工作流。 */
  workflowRunId?: string;
};

export type AvailabilityWindow = {
  weekday: number;
  start: string;
  end: string;
};

export type QuietHoursPolicy = {
  enabled: boolean;
  start: string;
  end: string;
};

export type NotificationWindow = {
  label: string;
  start: string;
  end: string;
};

export type FocusBlock = {
  label: string;
  weekday: number;
  start: string;
  end: string;
};

export type AvailabilityPolicy = {
  timezone: string;
  workingHours: AvailabilityWindow[];
  quietHours: QuietHoursPolicy;
  notificationWindows: NotificationWindow[];
  focusBlocks: FocusBlock[];
};

export type TodayBriefItemKind =
  | "reminder"
  | "calendar_event"
  | "schedule_job"
  | "task_commitment";

export type TodayBriefItem = {
  id: string;
  kind: TodayBriefItemKind;
  title: string;
  startsAt?: string;
  endsAt?: string;
  summary: string;
};

export type TodayBrief = {
  generatedAt: string;
  timezone: string;
  items: TodayBriefItem[];
};

/**
 * 为桌面端生成默认的可用时段策略，确保新用户开箱即用。
 */
export function createDefaultAvailabilityPolicy(timezone: string): AvailabilityPolicy {
  return {
    timezone,
    workingHours: [
      { weekday: 1, start: "09:00", end: "18:00" },
      { weekday: 2, start: "09:00", end: "18:00" },
      { weekday: 3, start: "09:00", end: "18:00" },
      { weekday: 4, start: "09:00", end: "18:00" },
      { weekday: 5, start: "09:00", end: "18:00" },
    ],
    quietHours: { enabled: true, start: "22:00", end: "08:00" },
    notificationWindows: [],
    focusBlocks: [],
  };
}
