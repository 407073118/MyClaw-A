import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import initSqlJs from "sql.js";

import { derivePaths } from "../src/main/services/directory-service";
import { TimeOrchestrationStore } from "../src/main/services/time-orchestration-store";

describe("TimeOrchestrationStore", () => {
  it("persists reminders and availability policy in time.db", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);

    const reminder = await store.upsertReminder({
      title: "Call doctor",
      triggerAt: "2026-04-20T07:00:00.000Z",
      timezone: "Asia/Shanghai",
    });

    const policy = await store.saveAvailabilityPolicy({
      timezone: "Asia/Shanghai",
      workingHours: [{ weekday: 1, start: "09:00", end: "18:00" }],
      quietHours: { enabled: true, start: "22:00", end: "08:00" },
      notificationWindows: [],
      focusBlocks: [],
    });

    expect((await store.listReminders())[0]?.id).toBe(reminder.id);
    expect((await store.getAvailabilityPolicy())?.timezone).toBe(policy.timezone);

    await store.recordExecutionRun({
      entityKind: "schedule_job",
      entityId: "job-record",
      jobId: "job-record",
      status: "completed",
      startedAt: "2026-04-20T07:00:00.000Z",
      finishedAt: "2026-04-20T07:00:01.000Z",
      outputSummary: "ok",
      sessionId: "sess-record",
    });
    const runs = await store.listExecutionRuns();
    expect(runs[0]?.jobId).toBe("job-record");
    expect(runs[0]?.sessionId).toBe("sess-record");

    store.close();
  });

  it("updates a running execution run into the final schedule job result", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-run-attempt-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);

    const started = await store.recordExecutionRun({
      entityKind: "schedule_job",
      entityId: "job-attempt",
      jobId: "job-attempt",
      status: "running",
      startedAt: "2026-04-20T07:00:00.000Z",
    });

    expect(started?.runId).toBeDefined();
    expect((await store.listExecutionRuns())[0]).toMatchObject({
      id: started?.runId,
      jobId: "job-attempt",
      status: "running",
      startedAt: "2026-04-20T07:00:00.000Z",
    });
    expect((await store.listExecutionRuns())[0]).not.toHaveProperty("finishedAt");

    await store.recordExecutionRun({
      runId: started?.runId,
      entityKind: "schedule_job",
      entityId: "job-attempt",
      jobId: "job-attempt",
      status: "completed",
      startedAt: "2026-04-20T07:00:00.000Z",
      finishedAt: "2026-04-20T07:00:10.000Z",
      outputSummary: "done",
      sessionId: "sess-attempt",
      workflowRunId: "workflow-run-attempt",
    });

    const runs = await store.listExecutionRuns();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      id: started?.runId,
      jobId: "job-attempt",
      status: "succeeded",
      startedAt: "2026-04-20T07:00:00.000Z",
      finishedAt: "2026-04-20T07:00:10.000Z",
      outputSummary: "done",
      sessionId: "sess-attempt",
      workflowRunId: "workflow-run-attempt",
    });

    store.close();
  });

  it("persists cancelled execution runs for skipped schedule jobs", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-run-cancelled-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);

    await store.recordExecutionRun({
      entityKind: "schedule_job",
      entityId: "job-skipped",
      jobId: "job-skipped",
      status: "cancelled",
      startedAt: "2026-04-20T07:00:00.000Z",
      finishedAt: "2026-04-20T07:00:00.000Z",
      outputSummary: "已按错过触发策略跳过本次执行",
    });

    expect((await store.listExecutionRuns())[0]).toMatchObject({
      jobId: "job-skipped",
      status: "cancelled",
      outputSummary: "已按错过触发策略跳过本次执行",
    });

    store.close();
  });

  it("claims a schedule job only once while recording the running attempt", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-claim-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);

    const job = await store.upsertScheduleJob({
      title: "只执行一次的任务",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      intervalMinutes: 60,
      nextRunAt: "2026-04-20T07:00:00.000Z",
      executor: "assistant_prompt",
    });

    const firstClaim = await store.claimScheduleJobRun(job, "2026-04-20T07:00:00.000Z");
    const secondClaim = await store.claimScheduleJobRun(job, "2026-04-20T07:00:01.000Z");

    expect(firstClaim).toMatchObject({
      job: {
        id: job.id,
        status: "running",
      },
    });
    expect(firstClaim?.runId).toBeDefined();
    expect(firstClaim?.leaseToken).toBeDefined();
    expect(secondClaim).toBeNull();

    const savedJob = (await store.listScheduleJobs()).find((item) => item.id === job.id);
    expect(savedJob).toMatchObject({
      id: job.id,
      status: "running",
      updatedAt: "2026-04-20T07:00:00.000Z",
    });

    const runs = await store.listExecutionRuns();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      id: firstClaim?.runId,
      jobId: job.id,
      status: "running",
      startedAt: "2026-04-20T07:00:00.000Z",
    });

    store.close();
  });

  it("recovers interrupted running schedule jobs on startup", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-recover-running-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);

    const job = await store.upsertScheduleJob({
      title: "启动恢复任务",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      intervalMinutes: 60,
      nextRunAt: "2026-04-20T07:00:00.000Z",
      executor: "assistant_prompt",
    });
    const claim = await store.claimScheduleJobRun(job, "2026-04-20T07:00:00.000Z");
    expect(claim).not.toBeNull();
    store.close();

    const reopenedStore = await TimeOrchestrationStore.create(paths);
    const recovered = await reopenedStore.recoverInterruptedScheduleJobRuns("2026-04-20T07:03:00.000Z");

    expect(recovered).toEqual({ jobs: 1, runs: 1 });
    expect((await reopenedStore.listScheduleJobs()).find((item) => item.id === job.id)).toMatchObject({
      id: job.id,
      status: "scheduled",
      lastRunAt: "2026-04-20T07:03:00.000Z",
      nextRunAt: "2026-04-20T08:03:00.000Z",
      updatedAt: "2026-04-20T07:03:00.000Z",
    });
    expect((await reopenedStore.listExecutionRuns())[0]).toMatchObject({
      id: claim?.runId,
      jobId: job.id,
      status: "cancelled",
      finishedAt: "2026-04-20T07:03:00.000Z",
      errorMessage: "应用上次退出，中断了本次定时任务执行；已跳过本次触发并等待下一次调度",
    });
    expect((await reopenedStore.listDueScheduleJobs(new Date("2026-04-20T07:03:00.000Z"))).map((item) => item.id))
      .not.toContain(job.id);

    reopenedStore.close();
  });

  it("cancels interrupted one-off schedule jobs instead of replaying them on startup", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-recover-once-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);

    const job = await store.upsertScheduleJob({
      title: "一次性中断任务",
      scheduleKind: "once",
      timezone: "Asia/Shanghai",
      nextRunAt: "2026-04-20T07:00:00.000Z",
      executor: "assistant_prompt",
    });
    const claim = await store.claimScheduleJobRun(job, "2026-04-20T07:00:00.000Z");
    expect(claim).not.toBeNull();
    store.close();

    const reopenedStore = await TimeOrchestrationStore.create(paths);
    const recovered = await reopenedStore.recoverInterruptedScheduleJobRuns("2026-04-20T07:03:00.000Z");

    expect(recovered).toEqual({ jobs: 1, runs: 1 });
    const recoveredJob = (await reopenedStore.listScheduleJobs()).find((item) => item.id === job.id);
    expect(recoveredJob).toMatchObject({
      id: job.id,
      status: "cancelled",
      lastRunAt: "2026-04-20T07:03:00.000Z",
    });
    expect(recoveredJob?.nextRunAt).toBeUndefined();
    expect((await reopenedStore.listDueScheduleJobs(new Date("2026-04-20T07:03:00.000Z"))).map((item) => item.id))
      .not.toContain(job.id);

    reopenedStore.close();
  });

  it("rejects stale schedule job finish writes after a newer lease claims the job", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-finish-lease-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);

    const job = await store.upsertScheduleJob({
      title: "租约保护任务",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      intervalMinutes: 60,
      nextRunAt: "2026-04-20T07:00:00.000Z",
      executor: "assistant_prompt",
    });

    const firstClaim = await store.claimScheduleJobRun(job, "2026-04-20T07:00:00.000Z");
    expect(firstClaim).not.toBeNull();
    const secondClaim = await store.claimScheduleJobRun(firstClaim?.job ?? job, "2026-04-20T07:06:00.000Z");
    expect(secondClaim).not.toBeNull();

    const oldFinish = await store.finishScheduleJobRun({
      job: {
        ...(firstClaim?.job ?? job),
        status: "scheduled",
        lastRunAt: "2026-04-20T07:01:00.000Z",
        nextRunAt: "2026-04-20T08:01:00.000Z",
        updatedAt: "2026-04-20T07:01:00.000Z",
      },
      runId: firstClaim?.runId ?? "",
      leaseToken: firstClaim?.leaseToken ?? "",
    });

    expect(oldFinish).toBe(false);
    expect((await store.listScheduleJobs()).find((item) => item.id === job.id)).toMatchObject({
      status: "running",
      updatedAt: "2026-04-20T07:06:00.000Z",
    });

    const newFinish = await store.finishScheduleJobRun({
      job: {
        ...(secondClaim?.job ?? job),
        status: "scheduled",
        lastRunAt: "2026-04-20T07:07:00.000Z",
        nextRunAt: "2026-04-20T08:07:00.000Z",
        updatedAt: "2026-04-20T07:07:00.000Z",
      },
      runId: secondClaim?.runId ?? "",
      leaseToken: secondClaim?.leaseToken ?? "",
    });

    expect(newFinish).toBe(true);
    expect((await store.listScheduleJobs()).find((item) => item.id === job.id)).toMatchObject({
      status: "scheduled",
      lastRunAt: "2026-04-20T07:07:00.000Z",
      nextRunAt: "2026-04-20T08:07:00.000Z",
      updatedAt: "2026-04-20T07:07:00.000Z",
    });

    store.close();
  });

  it("renews a matching schedule job lease so long runs are not reclaimed early", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-renew-lease-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);

    const job = await store.upsertScheduleJob({
      title: "长运行续租任务",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      intervalMinutes: 60,
      nextRunAt: "2026-04-20T07:00:00.000Z",
      executor: "assistant_prompt",
    });

    const claim = await store.claimScheduleJobRun(job, "2026-04-20T07:00:00.000Z");
    expect(claim).not.toBeNull();
    expect((await store.listDueScheduleJobs(new Date("2026-04-20T07:06:00.000Z"))).map((item) => item.id)).toContain(job.id);

    const wrongRenew = await store.renewScheduleJobRun({
      jobId: job.id,
      runId: claim?.runId ?? "",
      leaseToken: "wrong-token",
      renewedAt: "2026-04-20T07:04:00.000Z",
    });
    expect(wrongRenew).toBeNull();

    const renewed = await store.renewScheduleJobRun({
      jobId: job.id,
      runId: claim?.runId ?? "",
      leaseToken: claim?.leaseToken ?? "",
      renewedAt: "2026-04-20T07:04:00.000Z",
    });
    expect(renewed).toEqual({
      leaseExpiresAt: "2026-04-20T07:09:00.000Z",
    });

    expect((await store.listDueScheduleJobs(new Date("2026-04-20T07:06:00.000Z"))).map((item) => item.id)).not.toContain(job.id);
    expect((await store.listDueScheduleJobs(new Date("2026-04-20T07:10:00.000Z"))).map((item) => item.id)).toContain(job.id);

    store.close();
  });

  it("treats local no-offset reminder trigger times as due in their timezone", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-local-reminder-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);

    const reminder = await store.upsertReminder({
      title: "本地时间提醒",
      triggerAt: "2026-05-19T14:01:42",
      timezone: "Asia/Shanghai",
    });

    const due = await store.listDueReminders(new Date("2026-05-19T06:02:00.000Z"));
    expect(due.map((item) => item.id)).toContain(reminder.id);

    store.close();
  });

  it("treats legacy local reminder rows as due after reopening time.db", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-legacy-local-reminder-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);
    store.close();

    const SQL = await initSqlJs();
    const db = new SQL.Database(readFileSync(paths.timeDbFile));
    const payload = JSON.stringify({
      id: "legacy-local-reminder",
      kind: "reminder",
      title: "旧本地提醒",
      triggerAt: "2026-05-19T14:01:42",
      timezone: "Asia/Shanghai",
      ownerScope: "personal",
      status: "scheduled",
      source: "agent",
      createdAt: "2026-05-19T05:56:52.447Z",
      updatedAt: "2026-05-19T05:56:52.447Z",
    }).replace(/'/g, "''");
    db.exec(`
      INSERT INTO reminders (
        id, title, trigger_at, timezone, status, updated_at, payload_json
      ) VALUES (
        'legacy-local-reminder',
        '旧本地提醒',
        '2026-05-19T14:01:42',
        'Asia/Shanghai',
        'scheduled',
        '2026-05-19T05:56:52.447Z',
        '${payload}'
      );
    `);
    writeFileSync(paths.timeDbFile, Buffer.from(db.export()));
    db.close();

    const reopenedStore = await TimeOrchestrationStore.create(paths);
    const due = await reopenedStore.listDueReminders(new Date("2026-05-19T06:02:00.000Z"));
    expect(due.map((item) => item.id)).toContain("legacy-local-reminder");

    reopenedStore.close();
  });

  it("migrateAssistantPromptSessionMode backfills legacy assistant_prompt jobs and is idempotent", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-migrate-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);

    // 老 job A：已经跑过（有 sessionId、缺 sessionMode）→ 应该被回填为 shared
    const jobA = await store.upsertScheduleJob({
      title: "老 job 累积",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      intervalMinutes: 60,
      executor: "assistant_prompt",
      sessionId: "sess-legacy-A",
    });
    // 老 job B：未跑过（无 sessionId、缺 sessionMode）→ 应该被回填为 per_run
    const jobB = await store.upsertScheduleJob({
      title: "老 job 未执行",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      intervalMinutes: 60,
      executor: "assistant_prompt",
    });
    // 非 prompt 任务：应当被忽略
    await store.upsertScheduleJob({
      title: "工作流任务",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      intervalMinutes: 60,
      executor: "workflow",
      executorTargetId: "wf-1",
    });

    const first = await store.migrateAssistantPromptSessionMode();
    expect(first.migrated).toBe(2);

    const all = await store.listScheduleJobs();
    const migratedA = all.find((item) => item.id === jobA.id);
    const migratedB = all.find((item) => item.id === jobB.id);
    expect(migratedA?.sessionMode).toBe("shared");
    expect(migratedB?.sessionMode).toBe("per_run");

    // 幂等：再次调用不应再迁移任何 job
    const second = await store.migrateAssistantPromptSessionMode();
    expect(second.migrated).toBe(0);

    store.close();
  });

  it("persists schedule job ownership columns for silicon person separation", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-owner-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);

    const personalJob = await store.upsertScheduleJob({
      title: "个人日报",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      intervalMinutes: 60,
      executor: "assistant_prompt",
    });
    const siliconPersonJob = await store.upsertScheduleJob({
      title: "运营助手巡检",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      ownerScope: "silicon_person",
      ownerId: "sp-1",
      intervalMinutes: 120,
      executor: "workflow",
      executorTargetId: "wf-1",
    });
    store.close();

    const SQL = await initSqlJs();
    const db = new SQL.Database(readFileSync(paths.timeDbFile));
    const columns = db.exec("PRAGMA table_info(schedule_jobs)")[0]?.values.map((row) => row[1]);
    expect(columns).toContain("owner_scope");
    expect(columns).toContain("owner_id");

    const rows = db.exec("SELECT id, owner_scope, owner_id FROM schedule_jobs ORDER BY id")[0]?.values ?? [];
    expect(rows).toContainEqual([personalJob.id, "personal", null]);
    expect(rows).toContainEqual([siliconPersonJob.id, "silicon_person", "sp-1"]);
    db.close();
  });

  it("filters schedule jobs by owner scope without leaking other assistants", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-owner-filter-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);

    const personalJob = await store.upsertScheduleJob({
      title: "个人日报",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      intervalMinutes: 60,
      executor: "assistant_prompt",
    });
    const firstAssistantJob = await store.upsertScheduleJob({
      title: "第一个助手巡检",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      ownerScope: "silicon_person",
      ownerId: "sp-1",
      intervalMinutes: 60,
      executor: "assistant_prompt",
    });
    const secondAssistantJob = await store.upsertScheduleJob({
      title: "第二个助手巡检",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      ownerScope: "silicon_person",
      ownerId: "sp-2",
      intervalMinutes: 60,
      executor: "assistant_prompt",
    });

    const allJobIds = (await store.listScheduleJobs()).map((job) => job.id);
    expect(allJobIds).toHaveLength(3);
    expect(allJobIds).toEqual(expect.arrayContaining([
      secondAssistantJob.id,
      firstAssistantJob.id,
      personalJob.id,
    ]));
    expect((await store.listScheduleJobs({ ownerScope: "personal" })).map((job) => job.id)).toEqual([
      personalJob.id,
    ]);
    expect((await store.listScheduleJobs({ ownerScope: "silicon_person", ownerId: "sp-1" })).map((job) => job.id)).toEqual([
      firstAssistantJob.id,
    ]);

    store.close();
  });

  it("filters schedule job execution runs by owner scope", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-run-owner-filter-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);

    const personalJob = await store.upsertScheduleJob({
      title: "个人任务",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      intervalMinutes: 60,
      executor: "assistant_prompt",
    });
    const firstAssistantJob = await store.upsertScheduleJob({
      title: "第一个助手任务",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      ownerScope: "silicon_person",
      ownerId: "sp-1",
      intervalMinutes: 60,
      executor: "assistant_prompt",
    });
    const secondAssistantJob = await store.upsertScheduleJob({
      title: "第二个助手任务",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      ownerScope: "silicon_person",
      ownerId: "sp-2",
      intervalMinutes: 60,
      executor: "assistant_prompt",
    });

    await store.recordExecutionRun({
      entityKind: "schedule_job",
      entityId: personalJob.id,
      jobId: personalJob.id,
      status: "completed",
      startedAt: "2026-04-20T07:00:00.000Z",
      finishedAt: "2026-04-20T07:00:05.000Z",
    });
    await store.recordExecutionRun({
      entityKind: "schedule_job",
      entityId: firstAssistantJob.id,
      jobId: firstAssistantJob.id,
      status: "failed",
      startedAt: "2026-04-20T07:01:00.000Z",
      finishedAt: "2026-04-20T07:01:05.000Z",
      errorMessage: "sp-1 失败",
    });
    await store.recordExecutionRun({
      entityKind: "schedule_job",
      entityId: secondAssistantJob.id,
      jobId: secondAssistantJob.id,
      status: "failed",
      startedAt: "2026-04-20T07:02:00.000Z",
      finishedAt: "2026-04-20T07:02:05.000Z",
      errorMessage: "sp-2 失败",
    });

    expect((await store.listExecutionRuns()).map((run) => run.jobId)).toEqual([
      secondAssistantJob.id,
      firstAssistantJob.id,
      personalJob.id,
    ]);
    expect((await store.listExecutionRuns({ ownerScope: "personal" })).map((run) => run.jobId)).toEqual([
      personalJob.id,
    ]);
    expect((await store.listExecutionRuns({ ownerScope: "silicon_person", ownerId: "sp-1" })).map((run) => run.jobId)).toEqual([
      firstAssistantJob.id,
    ]);

    store.close();
  });

  it("blocks creating more than twenty active schedule jobs for the same owner", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-active-job-limit-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);

    for (let index = 0; index < 20; index += 1) {
      await store.upsertScheduleJob({
        title: `助手后台任务 ${index + 1}`,
        scheduleKind: "interval",
        timezone: "Asia/Shanghai",
        ownerScope: "silicon_person",
        ownerId: "sp-limit",
        intervalMinutes: 60,
        executor: "assistant_prompt",
      });
    }

    await expect(store.upsertScheduleJob({
      title: "第 21 个后台任务",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      ownerScope: "silicon_person",
      ownerId: "sp-limit",
      intervalMinutes: 60,
      executor: "assistant_prompt",
    })).rejects.toThrow("每个主体最多允许 20 个活跃计划任务");

    store.close();
  });

  it("applies the active schedule job limit to personal automation", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-personal-job-limit-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);

    for (let index = 0; index < 20; index += 1) {
      await store.upsertScheduleJob({
        title: `个人后台任务 ${index + 1}`,
        scheduleKind: "interval",
        timezone: "Asia/Shanghai",
        intervalMinutes: 60,
        executor: "assistant_prompt",
      });
    }

    await expect(store.upsertScheduleJob({
      title: "第 21 个个人后台任务",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      intervalMinutes: 60,
      executor: "assistant_prompt",
    })).rejects.toThrow("每个主体最多允许 20 个活跃计划任务");

    store.close();
  });

  it("lets an existing active schedule job update at the owner limit", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-active-job-update-limit-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);
    let firstJobId = "";

    for (let index = 0; index < 20; index += 1) {
      const job = await store.upsertScheduleJob({
        title: `助手现有任务 ${index + 1}`,
        scheduleKind: "interval",
        timezone: "Asia/Shanghai",
        ownerScope: "silicon_person",
        ownerId: "sp-update-limit",
        intervalMinutes: 60,
        executor: "assistant_prompt",
      });
      if (index === 0) {
        firstJobId = job.id;
      }
    }

    const updated = await store.upsertScheduleJob({
      id: firstJobId,
      title: "助手现有任务 1 已调整",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      ownerScope: "silicon_person",
      ownerId: "sp-update-limit",
      intervalMinutes: 120,
      executor: "assistant_prompt",
    });

    expect(updated).toMatchObject({
      id: firstJobId,
      title: "助手现有任务 1 已调整",
      intervalMinutes: 120,
      status: "scheduled",
    });

    store.close();
  });

  it("does not count inactive schedule jobs and releases budget after pausing one", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-active-job-release-limit-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);
    let firstJobId = "";

    for (let index = 0; index < 20; index += 1) {
      const job = await store.upsertScheduleJob({
        title: `助手额度任务 ${index + 1}`,
        scheduleKind: "interval",
        timezone: "Asia/Shanghai",
        ownerScope: "silicon_person",
        ownerId: "sp-release-limit",
        intervalMinutes: 60,
        executor: "assistant_prompt",
      });
      if (index === 0) {
        firstJobId = job.id;
      }
    }

    for (const status of ["paused", "completed", "failed", "cancelled"] as const) {
      await store.upsertScheduleJob({
        title: `不占额度任务 ${status}`,
        scheduleKind: "interval",
        timezone: "Asia/Shanghai",
        ownerScope: "silicon_person",
        ownerId: "sp-release-limit",
        status,
        intervalMinutes: 60,
        executor: "assistant_prompt",
      });
    }

    await expect(store.upsertScheduleJob({
      title: "仍然超过额度的新活跃任务",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      ownerScope: "silicon_person",
      ownerId: "sp-release-limit",
      intervalMinutes: 60,
      executor: "assistant_prompt",
    })).rejects.toThrow("每个主体最多允许 20 个活跃计划任务");

    await store.upsertScheduleJob({
      id: firstJobId,
      title: "助手额度任务 1 暂停",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      ownerScope: "silicon_person",
      ownerId: "sp-release-limit",
      status: "paused",
      intervalMinutes: 60,
      executor: "assistant_prompt",
    });

    const replacement = await store.upsertScheduleJob({
      title: "释放额度后的新活跃任务",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      ownerScope: "silicon_person",
      ownerId: "sp-release-limit",
      intervalMinutes: 60,
      executor: "assistant_prompt",
    });

    expect(replacement).toMatchObject({
      title: "释放额度后的新活跃任务",
      status: "scheduled",
      ownerId: "sp-release-limit",
    });

    store.close();
  });

  it("uses normalized schedule job columns when updating a drifted active row at the owner limit", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-active-job-drift-limit-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);

    for (let index = 0; index < 20; index += 1) {
      await store.upsertScheduleJob({
        title: `助手漂移额度任务 ${index + 1}`,
        scheduleKind: "interval",
        timezone: "Asia/Shanghai",
        ownerScope: "silicon_person",
        ownerId: "sp-drift-limit",
        intervalMinutes: 60,
        executor: "assistant_prompt",
      });
    }
    store.close();

    const SQL = await initSqlJs();
    const db = new SQL.Database(readFileSync(paths.timeDbFile));
    const driftedPayload = JSON.stringify({
      id: "job-drifted-owner",
      kind: "schedule_job",
      title: "漂移旧任务",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      ownerScope: "personal",
      status: "scheduled",
      source: "manual",
      intervalMinutes: 60,
      executor: "assistant_prompt",
      nextRunAt: "2026-04-20T08:00:00.000Z",
      createdAt: "2026-04-20T00:00:00.000Z",
      updatedAt: "2026-04-20T00:00:00.000Z",
    }).replace(/'/g, "''");
    db.exec(`
      INSERT INTO schedule_jobs (
        id, title, schedule_kind, timezone, owner_scope, owner_id, status, next_run_at, updated_at, payload_json
      ) VALUES (
        'job-drifted-owner', '漂移旧任务', 'interval', 'Asia/Shanghai', 'silicon_person', 'sp-drift-limit', 'scheduled', '2026-04-20T08:00:00.000Z', '2026-04-20T00:00:00.000Z', '${driftedPayload}'
      );
    `);
    writeFileSync(paths.timeDbFile, Buffer.from(db.export()));
    db.close();

    const reopenedStore = await TimeOrchestrationStore.create(paths);
    const updated = await reopenedStore.upsertScheduleJob({
      id: "job-drifted-owner",
      title: "漂移旧任务已校正",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      ownerScope: "silicon_person",
      ownerId: "sp-drift-limit",
      intervalMinutes: 90,
      executor: "assistant_prompt",
    });

    expect(updated).toMatchObject({
      id: "job-drifted-owner",
      ownerScope: "silicon_person",
      ownerId: "sp-drift-limit",
      intervalMinutes: 90,
    });

    reopenedStore.close();
  });

  it("initializes next run time when creating schedule jobs from editor fields", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-next-run-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);
    const beforeCreate = Date.now();

    const onceStartsAt = "2026-04-20T07:00:00.000Z";
    const onceJob = await store.upsertScheduleJob({
      title: "一次性任务",
      scheduleKind: "once",
      timezone: "Asia/Shanghai",
      startsAt: onceStartsAt,
      executor: "assistant_prompt",
    });
    const intervalJob = await store.upsertScheduleJob({
      title: "间隔任务",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      intervalMinutes: 60,
      executor: "assistant_prompt",
    });
    const cronJob = await store.upsertScheduleJob({
      title: "每分钟任务",
      scheduleKind: "cron",
      timezone: "Asia/Shanghai",
      cronExpression: "* * * * *",
      executor: "assistant_prompt",
    });

    expect(onceJob.nextRunAt).toBe(onceStartsAt);
    expect(intervalJob.nextRunAt).toBeDefined();
    expect(Date.parse(intervalJob.nextRunAt ?? "")).toBeGreaterThanOrEqual(beforeCreate + 60 * 60_000);
    expect(cronJob.nextRunAt).toBeDefined();

    const dueOnceJobs = await store.listDueScheduleJobs(new Date(onceStartsAt));
    const dueIntervalJobs = await store.listDueScheduleJobs(new Date(Date.now() + 61 * 60_000));
    const dueCronJobs = await store.listDueScheduleJobs(new Date(cronJob.nextRunAt ?? ""));

    expect(dueOnceJobs.map((job) => job.id)).toContain(onceJob.id);
    expect(dueIntervalJobs.map((job) => job.id)).toContain(intervalJob.id);
    expect(dueCronJobs.map((job) => job.id)).toContain(cronJob.id);

    store.close();
  });

  it("initializes next run time for Quartz-style six-field cron jobs", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-quartz-cron-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);

    const quartzCronJob = await store.upsertScheduleJob({
      title: "Quartz 风格 Cron",
      scheduleKind: "cron",
      timezone: "Asia/Shanghai",
      cronExpression: "0 0 9 * * 1-5",
      executor: "assistant_prompt",
    });

    expect(quartzCronJob.nextRunAt).toBeDefined();

    const dueJobs = await store.listDueScheduleJobs(new Date(quartzCronJob.nextRunAt ?? ""));
    expect(dueJobs.map((job) => job.id)).toContain(quartzCronJob.id);

    store.close();
  });

  it("keeps schedule job reliability policies when saving and reading jobs", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-reliability-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);

    const saved = await store.upsertScheduleJob({
      title: "可靠性巡检",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      intervalMinutes: 60,
      executor: "assistant_prompt",
      retryPolicy: { enabled: true, maxRetries: 2, delayMinutes: 10 },
      retryState: {
        retryCount: 1,
        firstFailedAt: "2026-04-20T07:00:00.000Z",
        lastError: "网络临时失败",
      },
      wakePolicy: { mode: "skip_missed", graceMinutes: 30 },
    });

    const reloaded = (await store.listScheduleJobs()).find((job) => job.id === saved.id);

    expect(reloaded).toMatchObject({
      retryPolicy: { enabled: true, maxRetries: 2, delayMinutes: 10 },
      retryState: {
        retryCount: 1,
        firstFailedAt: "2026-04-20T07:00:00.000Z",
        lastError: "网络临时失败",
      },
      wakePolicy: { mode: "skip_missed", graceMinutes: 30 },
    });

    store.close();
  });

  it("returns stale running schedule jobs as due while leaving fresh running jobs alone", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-stale-running-"));
    const paths = derivePaths(root);
    const store = await TimeOrchestrationStore.create(paths);

    const staleJob = await store.upsertScheduleJob({
      title: "旧运行中任务",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      intervalMinutes: 60,
      status: "running",
      nextRunAt: "2026-04-20T07:00:00.000Z",
      executor: "assistant_prompt",
    });
    const freshJob = await store.upsertScheduleJob({
      title: "新运行中任务",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      intervalMinutes: 60,
      status: "running",
      nextRunAt: "2026-04-20T07:00:00.000Z",
      executor: "assistant_prompt",
    });
    store.close();

    const SQL = await initSqlJs();
    const db = new SQL.Database(readFileSync(paths.timeDbFile));
    const updateJob = (job: typeof staleJob, updatedAt: string) => {
      const payload = JSON.stringify({ ...job, status: "running", updatedAt }).replace(/'/g, "''");
      db.exec(`
        UPDATE schedule_jobs
        SET status = 'running',
            updated_at = '${updatedAt}',
            payload_json = '${payload}'
        WHERE id = '${job.id}';
      `);
    };
    updateJob(staleJob, "2026-04-20T06:54:59.000Z");
    updateJob(freshJob, "2026-04-20T06:59:00.000Z");
    writeFileSync(paths.timeDbFile, Buffer.from(db.export()));
    db.close();

    const reopenedStore = await TimeOrchestrationStore.create(paths);
    const dueJobs = await reopenedStore.listDueScheduleJobs(new Date("2026-04-20T07:00:00.000Z"));

    expect(dueJobs.map((job) => job.id)).toContain(staleJob.id);
    expect(dueJobs.map((job) => job.id)).not.toContain(freshJob.id);

    reopenedStore.close();
  });

  it("migrates legacy schedule job tables and backfills owner columns from payload", async () => {
    const root = mkdtempSync(join(tmpdir(), "myclaw-time-owner-legacy-"));
    const paths = derivePaths(root);
    const SQL = await initSqlJs();
    const legacyDb = new SQL.Database();
    legacyDb.exec(`
      CREATE TABLE schedule_jobs (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        schedule_kind TEXT NOT NULL,
        timezone TEXT NOT NULL,
        status TEXT NOT NULL,
        next_run_at TEXT,
        updated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
    `);
    const legacyPayload = JSON.stringify({
      id: "job-legacy",
      kind: "schedule_job",
      title: "历史助手任务",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      ownerScope: "silicon_person",
      ownerId: "sp-legacy",
      status: "scheduled",
      source: "manual",
      intervalMinutes: 60,
      executor: "workflow",
      executorTargetId: "wf-legacy",
      createdAt: "2026-04-20T00:00:00.000Z",
      updatedAt: "2026-04-20T00:00:00.000Z",
    }).replace(/'/g, "''");
    legacyDb.exec(`
      INSERT INTO schedule_jobs (
        id, title, schedule_kind, timezone, status, next_run_at, updated_at, payload_json
      ) VALUES (
        'job-legacy', '历史助手任务', 'interval', 'Asia/Shanghai', 'scheduled', NULL, '2026-04-20T00:00:00.000Z', '${legacyPayload}'
      );
    `);
    mkdirSync(dirname(paths.timeDbFile), { recursive: true });
    writeFileSync(paths.timeDbFile, Buffer.from(legacyDb.export()));
    legacyDb.close();

    const store = await TimeOrchestrationStore.create(paths);
    store.close();

    const migratedDb = new SQL.Database(readFileSync(paths.timeDbFile));
    const row = migratedDb.exec("SELECT owner_scope, owner_id FROM schedule_jobs WHERE id = 'job-legacy'")[0]?.values[0];
    expect(row).toEqual(["silicon_person", "sp-legacy"]);
    migratedDb.close();
  });
});
