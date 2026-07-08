import { beforeEach, describe, expect, it, vi } from "vitest";

import { useWorkspaceStore } from "../src/renderer/stores/workspace";

const bootstrapMock = vi.fn();
const onAppUpdateStateChangedMock = vi.fn(() => () => {});

function buildBootstrapPayload() {
  return {
    sessions: [{
      id: "session-1",
      title: "Default Session",
      modelProfileId: "model-1",
      attachedDirectory: null,
      createdAt: "2026-04-18T00:00:00.000Z",
      messages: [],
    }],
    models: [{
      id: "model-1",
      name: "Test Model",
      provider: "openai-compatible",
      providerFlavor: "openai",
      baseUrl: "https://example.com",
      apiKey: "test-key",
      model: "gpt-test",
    }],
    defaultModelProfileId: "model-1",
    tools: { builtin: [], mcp: [] },
    mcp: { servers: [] },
    skills: { items: [] },
    siliconPersons: [],
    workflows: [],
    workflowRuns: [],
    approvals: {
      mode: "auto-read-only",
      autoApproveReadOnly: true,
      autoApproveSkills: true,
      alwaysAllowedTools: [],
    },
    approvalRequests: [],
    personalPrompt: {
      prompt: "",
      summary: "",
      tags: [],
      updatedAt: null,
    },
    updates: {
      enabled: false,
      stage: "idle",
      currentVersion: "0.1.0",
      latestVersion: null,
      progressPercent: null,
      message: "",
      feedLabel: null,
      downloadPageUrl: null,
    },
    requiresInitialSetup: false,
    myClawRootPath: "F:/MyClaw",
    skillsRootPath: "F:/MyClaw/desktop/skills",
    sessionsRootPath: "F:/MyClaw/desktop/sessions",
    workspaceRootPath: "F:/MyClaw/desktop/workspace",
    artifactsRootPath: "F:/MyClaw/desktop/artifacts",
    cacheRootPath: "F:/MyClaw/desktop/cache",
    time: {
      calendarEvents: [],
      taskCommitments: [],
      reminders: [{
        id: "rem-1",
        kind: "reminder",
        title: "Call doctor",
        triggerAt: "2026-04-20T07:00:00.000Z",
        timezone: "Asia/Shanghai",
        ownerScope: "personal",
        status: "scheduled",
        source: "manual",
        createdAt: "2026-04-18T00:00:00.000Z",
        updatedAt: "2026-04-18T00:00:00.000Z",
      }],
      scheduleJobs: [{
        id: "job-1",
        kind: "schedule_job",
        title: "Morning brief",
        scheduleKind: "cron",
        timezone: "Asia/Shanghai",
        ownerScope: "personal",
        status: "scheduled",
        source: "manual",
        executor: "assistant_prompt",
        cronExpression: "0 9 * * *",
        createdAt: "2026-04-18T00:00:00.000Z",
        updatedAt: "2026-04-18T00:00:00.000Z",
      }],
      executionRuns: [],
      availabilityPolicy: {
        timezone: "Asia/Shanghai",
        workingHours: [{ weekday: 1, start: "09:00", end: "18:00" }],
        quietHours: { enabled: true, start: "22:00", end: "08:00" },
        notificationWindows: [],
        focusBlocks: [],
      },
      todayBrief: {
        generatedAt: "2026-04-20T00:00:00.000Z",
        timezone: "Asia/Shanghai",
        items: [],
      },
    },
  };
}

describe("workspace time store", () => {
  beforeEach(() => {
    bootstrapMock.mockReset();
    onAppUpdateStateChangedMock.mockClear();
    bootstrapMock.mockResolvedValue(buildBootstrapPayload());
    useWorkspaceStore.setState({
      ready: false,
      loading: false,
      error: null,
      activeSessionId: null,
      sessions: [],
      models: [],
      builtinTools: [],
      mcpTools: [],
      mcpServers: [],
      skills: [],
      skillDetails: {},
      siliconPersons: [],
      workflows: [],
      workflowSummaries: {},
      workflowDefinitions: {},
      workflowRuns: {},
      cloudHubItems: [],
      cloudHubDetail: null,
      cloudHubManifest: null,
      cloudSkills: [],
      cloudSkillDetail: null,
      approvals: null,
      approvalRequests: [],
      appUpdate: null,
      requiresInitialSetup: true,
      defaultModelProfileId: null,
      myClawRootPath: null,
      skillsRootPath: null,
      sessionsRootPath: null,
      workspaceRootPath: null,
      artifactsRootPath: null,
      cacheRootPath: null,
      currentSession: null,
      backgroundTaskSnapshot: null,
      artifactsByScope: {},
      recentArtifacts: [],
      activeSiliconPersonId: null,
      modelSwitchNotice: null,
      personalPrompt: { prompt: "", summary: "", tags: [], updatedAt: null },
      webPanel: {
        isOpen: false,
        viewPath: null,
        title: "",
        data: null,
        panelWidth: 420,
      },
      time: {
        calendarEvents: [],
        taskCommitments: [],
        reminders: [],
        scheduleJobs: [],
        executionRuns: [],
        availabilityPolicy: null,
        todayBrief: null,
      },
    } as any);

    vi.stubGlobal("window", {
      myClawAPI: {
        platform: "win32",
        bootstrap: bootstrapMock,
        createSession: vi.fn(),
        onAppUpdateStateChanged: onAppUpdateStateChangedMock,
      },
    });
  });

  it("hydrates reminders and schedule jobs from bootstrap", async () => {
    await useWorkspaceStore.getState().loadBootstrap();

    expect(useWorkspaceStore.getState().time.reminders.length).toBeGreaterThan(0);
    expect(useWorkspaceStore.getState().time.scheduleJobs.length).toBeGreaterThan(0);
    expect(useWorkspaceStore.getState().time.availabilityPolicy).not.toBeNull();
  });

  it("refreshes the personal assistant Today aggregate into time state", async () => {
    const aggregate = {
      generatedAt: "2026-06-26T08:30:00.000Z",
      timezone: "Asia/Shanghai",
      actionItems: [{
        id: "agent-task:agent-task-1",
        sourceKind: "agent_task",
        sourceId: "agent-task-1",
        priority: "high",
        title: "等待用户补充调研边界",
        nextAction: { kind: "open_route", route: "/today" },
        evidenceIds: ["session-1"],
        createdAt: "2026-06-26T07:30:00.000Z",
      }],
      sourceCounts: {
        todayBrief: 0,
        awarenessSignals: 0,
        awarenessLedger: 0,
        learningCandidates: 0,
        agentTasks: 1,
      },
      limits: {
        maxActionItems: 12,
        learningCandidatePageLimit: 20,
        maxLearningCandidateScan: 100,
      },
      diagnostics: {
        truncated: false,
        learningCandidatesScanned: 0,
        learningCandidateHasMore: false,
      },
    };
    const getTodayAggregate = vi.fn().mockResolvedValue({ aggregate });
    (window.myClawAPI as any).personalAssistant = { getTodayAggregate };

    await (useWorkspaceStore.getState() as any).refreshPersonalAssistantTodayAggregate();

    expect(getTodayAggregate).toHaveBeenCalledTimes(1);
    expect((useWorkspaceStore.getState().time as any).personalAssistantTodayAggregate).toEqual(aggregate);
  });

  it("updates a personal assistant action state and refreshes the aggregate queue", async () => {
    const aggregate = {
      generatedAt: "2026-06-26T08:50:00.000Z",
      timezone: "Asia/Shanghai",
      actionItems: [],
      sourceCounts: {
        todayBrief: 0,
        awarenessSignals: 0,
        awarenessLedger: 0,
        learningCandidates: 0,
        agentTasks: 1,
      },
      limits: {
        maxActionItems: 12,
        learningCandidatePageLimit: 20,
        maxLearningCandidateScan: 100,
      },
      diagnostics: {
        truncated: false,
        learningCandidatesScanned: 0,
        learningCandidateHasMore: false,
        hiddenActionItems: 1,
      },
    };
    const updateActionState = vi.fn().mockResolvedValue({
      item: {
        actionItemId: "agent-task:agent-task-1",
        status: "dismissed",
        updatedAt: "2026-06-26T08:49:00.000Z",
      },
    });
    const getTodayAggregate = vi.fn().mockResolvedValue({ aggregate });
    (window.myClawAPI as any).personalAssistant = { updateActionState, getTodayAggregate };

    await (useWorkspaceStore.getState() as any).updatePersonalAssistantActionState({
      actionItemId: "agent-task:agent-task-1",
      sourceKind: "agent_task",
      sourceId: "agent-task-1",
      status: "dismissed",
    });

    expect(updateActionState).toHaveBeenCalledWith({
      actionItemId: "agent-task:agent-task-1",
      sourceKind: "agent_task",
      sourceId: "agent-task-1",
      status: "dismissed",
    });
    expect(getTodayAggregate).toHaveBeenCalledTimes(1);
    expect((useWorkspaceStore.getState().time as any).personalAssistantTodayAggregate).toEqual(aggregate);
  });

  it("clears a personal assistant action state and refreshes the aggregate queue", async () => {
    const aggregate = {
      generatedAt: "2026-06-26T09:10:00.000Z",
      timezone: "Asia/Shanghai",
      actionItems: [{
        id: "today:brief-recurring-job",
        sourceKind: "today_brief",
        sourceId: "brief-recurring-job",
        occurrenceKey: "2026-06-26",
        priority: "medium",
        title: "每日检查个人助手状态",
        nextAction: { kind: "open_route", route: "/time/jobs/brief-recurring-job" },
        evidenceIds: [],
        createdAt: "2026-06-26T09:00:00.000Z",
      }],
      sourceCounts: {
        todayBrief: 1,
        awarenessSignals: 0,
        awarenessLedger: 0,
        learningCandidates: 0,
        agentTasks: 0,
      },
      limits: {
        maxActionItems: 12,
        learningCandidatePageLimit: 20,
        maxLearningCandidateScan: 100,
      },
      diagnostics: {
        truncated: false,
        learningCandidatesScanned: 0,
        learningCandidateHasMore: false,
        hiddenActionItems: 0,
      },
    };
    const clearActionState = vi.fn().mockResolvedValue({ removed: true });
    const getTodayAggregate = vi.fn().mockResolvedValue({ aggregate });
    (window.myClawAPI as any).personalAssistant = { clearActionState, getTodayAggregate };

    await (useWorkspaceStore.getState() as any).clearPersonalAssistantActionState({
      actionItemId: "today:brief-recurring-job",
      occurrenceKey: "2026-06-26",
    });

    expect(clearActionState).toHaveBeenCalledWith({
      actionItemId: "today:brief-recurring-job",
      occurrenceKey: "2026-06-26",
    });
    expect(getTodayAggregate).toHaveBeenCalledTimes(1);
    expect((useWorkspaceStore.getState().time as any).personalAssistantTodayAggregate).toEqual(aggregate);
  });

  it("merges time snapshot returned after a chat time-tool mutation", async () => {
    const session = buildBootstrapPayload().sessions[0];
    const createdReminder = {
      id: "rem-from-chat",
      kind: "reminder",
      title: "周会提醒",
      triggerAt: "2026-05-11T17:50:00+08:00",
      timezone: "Asia/Shanghai",
      ownerScope: "personal",
      status: "scheduled",
      source: "agent",
      createdAt: "2026-05-11T06:36:55.878Z",
      updatedAt: "2026-05-11T06:36:55.878Z",
    };

    useWorkspaceStore.setState({
      ready: true,
      loading: false,
      activeSessionId: session.id,
      sessions: [session],
      currentSession: session,
      time: {
        calendarEvents: [],
        taskCommitments: [],
        reminders: [],
        scheduleJobs: [],
        executionRuns: [],
        availabilityPolicy: null,
        todayBrief: null,
      },
    } as any);
    (window.myClawAPI as any).sendMessage = vi.fn().mockResolvedValue({
      session,
      time: {
        calendarEvents: [],
        taskCommitments: [],
        reminders: [createdReminder],
        scheduleJobs: [],
        executionRuns: [],
        availabilityPolicy: null,
        todayBrief: {
          generatedAt: "2026-05-11T06:36:55.878Z",
          timezone: "Asia/Shanghai",
          items: [],
        },
      },
    });

    await useWorkspaceStore.getState().sendMessage("我下午6点有一个周会，帮我记录一下");

    expect(useWorkspaceStore.getState().time.reminders).toEqual([createdReminder]);
    expect(useWorkspaceStore.getState().time.todayBrief?.timezone).toBe("Asia/Shanghai");
  });

  it("refreshes execution runs with the requested owner filter after running a schedule job", async () => {
    const siliconJob = {
      id: "job-sp-1",
      kind: "schedule_job",
      title: "助手巡检",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      ownerScope: "silicon_person",
      ownerId: "sp-1",
      status: "scheduled",
      source: "manual",
      executor: "silicon_person",
      executorTargetId: "sp-1",
      intervalMinutes: 60,
      createdAt: "2026-04-18T00:00:00.000Z",
      updatedAt: "2026-04-18T00:00:00.000Z",
    };
    const personalJob = {
      id: "job-personal",
      kind: "schedule_job",
      title: "个人日报",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      ownerScope: "personal",
      status: "scheduled",
      source: "manual",
      executor: "assistant_prompt",
      intervalMinutes: 60,
      createdAt: "2026-04-18T00:00:00.000Z",
      updatedAt: "2026-04-18T00:00:00.000Z",
    };
    const personalRun = {
      id: "run-personal",
      jobId: "job-personal",
      status: "succeeded",
      startedAt: "2026-04-18T01:00:00.000Z",
      finishedAt: "2026-04-18T01:01:00.000Z",
    };
    const siliconRun = {
      id: "run-sp-1",
      jobId: "job-sp-1",
      status: "succeeded",
      startedAt: "2026-04-18T02:00:00.000Z",
      finishedAt: "2026-04-18T02:01:00.000Z",
    };
    const listExecutionRuns = vi.fn().mockResolvedValue({ items: [siliconRun] });
    vi.stubGlobal("window", {
      myClawAPI: {
        platform: "win32",
        bootstrap: bootstrapMock,
        createSession: vi.fn(),
        onAppUpdateStateChanged: onAppUpdateStateChangedMock,
        time: {
          runScheduleJobNow: vi.fn().mockResolvedValue({ item: siliconJob }),
          listExecutionRuns,
          getTodayBrief: vi.fn().mockResolvedValue({
            brief: {
              generatedAt: "2026-04-20T00:00:00.000Z",
              timezone: "Asia/Shanghai",
              items: [],
            },
          }),
        },
      },
    });
    useWorkspaceStore.setState({
      time: {
        ...useWorkspaceStore.getState().time,
        scheduleJobs: [personalJob, siliconJob],
        executionRuns: [personalRun],
      },
    } as any);

    await (useWorkspaceStore.getState() as any).executeScheduleJobNow("job-sp-1", {
      ownerScope: "silicon_person",
      ownerId: "sp-1",
    });

    expect(listExecutionRuns).toHaveBeenCalledWith({
      ownerScope: "silicon_person",
      ownerId: "sp-1",
    });
    expect(useWorkspaceStore.getState().time.executionRuns).toEqual([
      personalRun,
      siliconRun,
    ]);
  });

  it("keeps other owners' execution runs when refreshing a filtered owner bucket", async () => {
    const personalJob = {
      id: "job-personal",
      kind: "schedule_job",
      title: "个人日报",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      ownerScope: "personal",
      status: "scheduled",
      source: "manual",
      executor: "assistant_prompt",
      intervalMinutes: 60,
      createdAt: "2026-04-18T00:00:00.000Z",
      updatedAt: "2026-04-18T00:00:00.000Z",
    };
    const siliconJob = {
      id: "job-sp-1",
      kind: "schedule_job",
      title: "助手巡检",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      ownerScope: "silicon_person",
      ownerId: "sp-1",
      status: "scheduled",
      source: "manual",
      executor: "silicon_person",
      executorTargetId: "sp-1",
      intervalMinutes: 60,
      createdAt: "2026-04-18T00:00:00.000Z",
      updatedAt: "2026-04-18T00:00:00.000Z",
    };
    const personalRun = {
      id: "run-personal",
      jobId: "job-personal",
      status: "succeeded",
      startedAt: "2026-04-18T01:00:00.000Z",
      finishedAt: "2026-04-18T01:01:00.000Z",
    };
    const staleSiliconRun = {
      id: "run-sp-stale",
      jobId: "job-sp-1",
      status: "failed",
      startedAt: "2026-04-18T01:30:00.000Z",
      finishedAt: "2026-04-18T01:31:00.000Z",
    };
    const freshSiliconRun = {
      id: "run-sp-fresh",
      jobId: "job-sp-1",
      status: "succeeded",
      startedAt: "2026-04-18T02:00:00.000Z",
      finishedAt: "2026-04-18T02:01:00.000Z",
    };
    const listExecutionRuns = vi.fn().mockResolvedValue({ items: [freshSiliconRun] });
    vi.stubGlobal("window", {
      myClawAPI: {
        platform: "win32",
        bootstrap: bootstrapMock,
        createSession: vi.fn(),
        onAppUpdateStateChanged: onAppUpdateStateChangedMock,
        time: {
          listExecutionRuns,
        },
      },
    });
    useWorkspaceStore.setState({
      time: {
        ...useWorkspaceStore.getState().time,
        scheduleJobs: [personalJob, siliconJob],
        executionRuns: [personalRun, staleSiliconRun],
      },
    } as any);

    const refreshedRuns = await useWorkspaceStore.getState().refreshExecutionRuns({
      ownerScope: "silicon_person",
      ownerId: "sp-1",
    });

    expect(refreshedRuns).toEqual([freshSiliconRun]);
    expect(useWorkspaceStore.getState().time.executionRuns).toEqual([
      personalRun,
      freshSiliconRun,
    ]);
  });

  it("keeps other owners' schedule jobs when refreshing a filtered owner bucket", async () => {
    const personalJob = {
      id: "job-personal",
      kind: "schedule_job",
      title: "个人日报",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      ownerScope: "personal",
      status: "scheduled",
      source: "manual",
      executor: "assistant_prompt",
      intervalMinutes: 60,
      nextRunAt: "2026-04-18T01:00:00.000Z",
      createdAt: "2026-04-18T00:00:00.000Z",
      updatedAt: "2026-04-18T00:00:00.000Z",
    };
    const staleSiliconJob = {
      id: "job-sp-1",
      kind: "schedule_job",
      title: "旧助手巡检",
      scheduleKind: "interval",
      timezone: "Asia/Shanghai",
      ownerScope: "silicon_person",
      ownerId: "sp-1",
      status: "scheduled",
      source: "manual",
      executor: "silicon_person",
      executorTargetId: "sp-1",
      intervalMinutes: 60,
      nextRunAt: "2026-04-18T01:30:00.000Z",
      createdAt: "2026-04-18T00:00:00.000Z",
      updatedAt: "2026-04-18T00:00:00.000Z",
    };
    const freshSiliconJob = {
      ...staleSiliconJob,
      title: "助手巡检",
      nextRunAt: "2026-04-18T02:00:00.000Z",
      updatedAt: "2026-04-18T00:30:00.000Z",
    };
    const listScheduleJobs = vi.fn().mockResolvedValue({ items: [freshSiliconJob] });
    vi.stubGlobal("window", {
      myClawAPI: {
        platform: "win32",
        bootstrap: bootstrapMock,
        createSession: vi.fn(),
        onAppUpdateStateChanged: onAppUpdateStateChangedMock,
        time: {
          listScheduleJobs,
        },
      },
    });
    useWorkspaceStore.setState({
      time: {
        ...useWorkspaceStore.getState().time,
        scheduleJobs: [personalJob, staleSiliconJob],
        executionRuns: [],
      },
    } as any);

    const refreshedJobs = await (useWorkspaceStore.getState() as any).refreshScheduleJobs({
      ownerScope: "silicon_person",
      ownerId: "sp-1",
    });

    expect(refreshedJobs).toEqual([freshSiliconJob]);
    expect(listScheduleJobs).toHaveBeenCalledWith({
      ownerScope: "silicon_person",
      ownerId: "sp-1",
    });
    expect(useWorkspaceStore.getState().time.scheduleJobs).toEqual([
      personalJob,
      freshSiliconJob,
    ]);
  });
});
