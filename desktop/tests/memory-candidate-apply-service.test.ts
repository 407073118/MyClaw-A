import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { Reminder, SiliconPerson, StandingOrder, StandingOrderCreateInput, StandingOrderUpdateInput, TaskCommitment } from "@shared/contracts";
import { createDefaultSiliconPersonAssistantSelfMemory } from "@shared/contracts";
import type { ReminderUpsertInput, TaskCommitmentUpsertInput } from "../src/main/services/time-orchestration-store";
import { applyMemoryCandidate, rollbackMemoryCandidate } from "../src/main/services/memory-candidate-apply-service";
import { MemoryVaultService } from "../src/main/services/memory-vault/service";

const tempDirs: string[] = [];
const services: MemoryVaultService[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "myclaw-memory-apply-"));
  tempDirs.push(dir);
  return dir;
}

function createSiliconPerson(): SiliconPerson {
  const now = "2026-06-25T00:00:00.000Z";
  return {
    id: "person-1",
    name: "小王",
    title: "个人助手",
    description: "协助用户整理计划",
    status: "idle",
    source: "personal",
    approvalMode: "inherit",
    currentSessionId: null,
    sessions: [],
    unreadCount: 0,
    hasUnread: false,
    needsApproval: false,
    workflowIds: [],
    soul: "先讲核心判断，再展开阶段。",
    assistantSelfMemory: createDefaultSiliconPersonAssistantSelfMemory({
      name: "小王",
      title: "个人助手",
      soul: "先讲核心判断，再展开阶段。",
      now,
    }),
    modelProfileId: "profile-1",
    updatedAt: now,
  };
}

function createTimeStoreMock() {
  return {
    upsertReminder: vi.fn(async (input: ReminderUpsertInput): Promise<Reminder> => ({
      id: input.id ?? "reminder-1",
      kind: "reminder",
      title: input.title,
      body: input.body,
      triggerAt: input.triggerAt,
      timezone: input.timezone,
      ownerScope: input.ownerScope ?? "personal",
      ownerId: input.ownerId,
      status: input.status ?? "scheduled",
      source: input.source ?? "agent",
      externalRef: input.externalRef,
      createdAt: "2026-06-25T01:00:00.000Z",
      updatedAt: "2026-06-25T01:00:00.000Z",
    })),
    deleteReminder: vi.fn(async () => undefined),
    upsertTaskCommitment: vi.fn(async (input: TaskCommitmentUpsertInput): Promise<TaskCommitment> => ({
      id: input.id ?? "commitment-1",
      kind: "task_commitment",
      title: input.title,
      description: input.description,
      dueAt: input.dueAt,
      durationMinutes: input.durationMinutes,
      timezone: input.timezone,
      ownerScope: input.ownerScope ?? "personal",
      ownerId: input.ownerId,
      priority: input.priority ?? "medium",
      status: input.status ?? "pending",
      source: input.source ?? "agent",
      externalRef: input.externalRef,
      createdAt: "2026-06-25T01:00:00.000Z",
      updatedAt: "2026-06-25T01:00:00.000Z",
    })),
  };
}

function createStandingOrderServiceMock() {
  return {
    create: vi.fn(async (input: StandingOrderCreateInput): Promise<StandingOrder> => ({
      id: "standing-order-1",
      scope: input.scope,
      name: input.name,
      intent: input.intent,
      allowedSignals: input.allowedSignals ?? [],
      allowedActions: input.allowedActions ?? [],
      approvalGate: input.approvalGate ?? "risk_based",
      escalationPolicy: {
        escalateAfterConsecutiveFailures: 3,
        criticalRoutinePausedMustNotify: true,
        escalationChannel: "chat_card",
        ...input.escalationPolicy,
      },
      expiresAt: input.expiresAt,
      status: "active",
      createdAt: "2026-06-25T01:00:00.000Z",
      updatedAt: "2026-06-25T01:00:00.000Z",
    })),
    update: vi.fn(async (id: string, input: StandingOrderUpdateInput): Promise<StandingOrder> => ({
      id,
      scope: input.scope ?? { kind: "personal" },
      name: input.name ?? "长期授权",
      intent: input.intent ?? "允许低风险通知",
      allowedSignals: input.allowedSignals ?? ["schedule_job"],
      allowedActions: input.allowedActions ?? ["notify_user"],
      approvalGate: input.approvalGate ?? "risk_based",
      escalationPolicy: {
        escalateAfterConsecutiveFailures: 3,
        criticalRoutinePausedMustNotify: true,
        escalationChannel: "chat_card",
        ...input.escalationPolicy,
      },
      expiresAt: input.expiresAt,
      status: input.status ?? "active",
      createdAt: "2026-06-25T01:00:00.000Z",
      updatedAt: "2026-06-25T01:10:00.000Z",
    })),
  };
}

function createSkillDraftStoreMock() {
  return {
    createDraft: vi.fn(async (input: {
      name: string;
      description: string;
      body: string;
      sourceCandidateId: string;
    }) => ({
      id: "skill-draft-1",
      name: input.name,
      description: input.description,
      body: input.body,
      enabled: false,
      sourceCandidateId: input.sourceCandidateId,
      createdAt: "2026-06-25T01:00:00.000Z",
      updatedAt: "2026-06-25T01:00:00.000Z",
    })),
    archiveDraft: vi.fn(async (id: string) => ({
      id,
      name: "计划审查流程",
      description: "草稿已归档",
      body: "",
      enabled: false,
      archived: true,
      sourceCandidateId: "candidate-skill",
      createdAt: "2026-06-25T01:00:00.000Z",
      updatedAt: "2026-06-25T01:10:00.000Z",
    })),
  };
}

afterEach(() => {
  for (const service of services.splice(0)) {
    service.close();
  }
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("memory candidate apply service", () => {
  test("applies and rolls back assistant self memory candidates", async () => {
    const service = await MemoryVaultService.create({ indexBaseDir: makeTempDir() });
    services.push(service);
    const siliconPersons = [createSiliconPerson()];
    const saveSiliconPerson = vi.fn().mockResolvedValue(undefined);

    const candidate = await service.createCandidate({
      type: "AssistantSelfMemoryCandidate",
      title: "用户纠正的服务方式",
      body: "用户希望以后解释开发计划时先讲清核心判断。",
      confidence: 0.78,
      evidenceIds: ["message-user-1"],
      domain: "assistant_self",
      scope: { kind: "silicon_person", id: "person-1" },
      candidateKind: "remember",
      trustLevel: "medium",
      riskLevel: "low",
      sourceIds: ["message-user-1"],
      structuredPayloadJson: JSON.stringify({
        target: "assistantSelfMemory",
        listKey: "failureLessons",
        title: "计划解释方式纠正",
        body: "解释开发计划时先讲核心判断，再展开阶段。",
      }),
    });

    await service.approveCandidate(candidate.id);
    const applied = await applyMemoryCandidate({
      memoryVault: service,
      siliconPersons,
      saveSiliconPerson,
    }, candidate.id);

    expect(applied.candidate).toMatchObject({
      status: "applied",
      appliedTargetKind: "silicon_person_assistant_self_memory",
      appliedTargetId: "person-1",
    });
    expect(siliconPersons[0].assistantSelfMemory?.failureLessons).toHaveLength(1);
    expect(siliconPersons[0].assistantSelfMemory?.failureLessons[0]).toMatchObject({
      title: "计划解释方式纠正",
      body: "解释开发计划时先讲核心判断，再展开阶段。",
      trustLevel: "medium",
      evidenceIds: ["message-user-1"],
    });
    expect(saveSiliconPerson).toHaveBeenCalledTimes(1);

    const rolledBack = await rollbackMemoryCandidate({
      memoryVault: service,
      siliconPersons,
      saveSiliconPerson,
    }, candidate.id);

    expect(rolledBack.candidate.status).toBe("rolled_back");
    expect(siliconPersons[0].assistantSelfMemory?.failureLessons).toHaveLength(0);
    expect(saveSiliconPerson).toHaveBeenCalledTimes(2);
  });

  test("applies and rolls back project candidates without creating recursive candidates", async () => {
    const rootDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir: makeTempDir() });
    services.push(service);
    const root = await service.addRoot({
      path: rootDir,
      mode: "managed",
      displayName: "项目记忆",
      domain: "project",
      memoryTrustLevel: "medium",
    });
    const siliconPersons = [createSiliconPerson()];
    const saveSiliconPerson = vi.fn().mockResolvedValue(undefined);
    const candidate = await service.createCandidate({
      type: "LongTermFactCandidate",
      title: "计划说明偏好",
      body: "项目计划说明需要先讲核心判断，再展开阶段和风险。",
      confidence: 0.81,
      evidenceIds: ["message-user-2"],
      domain: "project",
      candidateKind: "remember",
      trustLevel: "medium",
      riskLevel: "low",
      sourceIds: ["message-user-2"],
    });

    await service.approveCandidate(candidate.id);
    const applied = await applyMemoryCandidate({
      memoryVault: service,
      siliconPersons,
      saveSiliconPerson,
    }, candidate.id);

    expect(applied.candidate).toMatchObject({
      status: "applied",
      appliedTargetKind: "memory_root_document",
    });
    expect(applied.memoryMemo?.relativePath).toMatch(/^notes\/applied-candidates\//);
    expect(readFileSync(applied.memoryMemo!.path, "utf-8")).toContain("myclaw:applied-memory-candidate");
    expect((await service.listCandidates()).map((item) => item.id)).toEqual([candidate.id]);
    expect((await service.search({ query: "核心判断", domains: ["project"] })).items.length).toBeGreaterThan(0);

    const rolledBack = await rollbackMemoryCandidate({
      memoryVault: service,
      siliconPersons,
      saveSiliconPerson,
    }, candidate.id);

    expect(rolledBack.candidate.status).toBe("rolled_back");
    await expect(service.readDocument({
      rootId: root.id,
      relativePath: applied.memoryMemo!.relativePath,
    })).rejects.toThrow(/not found/i);
    expect(saveSiliconPerson).not.toHaveBeenCalled();
  });

  test("requires approval before applying a pending candidate", async () => {
    const service = await MemoryVaultService.create({ indexBaseDir: makeTempDir() });
    services.push(service);
    const siliconPersons = [createSiliconPerson()];
    const saveSiliconPerson = vi.fn().mockResolvedValue(undefined);
    const candidate = await service.createCandidate({
      type: "AssistantSelfMemoryCandidate",
      title: "用户纠正的服务方式",
      body: "解释计划时先讲核心判断。",
      confidence: 0.78,
      evidenceIds: ["message-user-pending"],
      domain: "assistant_self",
      scope: { kind: "silicon_person", id: "person-1" },
      candidateKind: "remember",
      trustLevel: "medium",
      riskLevel: "low",
      sourceIds: ["message-user-pending"],
    });

    await expect(applyMemoryCandidate({
      memoryVault: service,
      siliconPersons,
      saveSiliconPerson,
    }, candidate.id)).rejects.toThrow(/需要先批准/);
    expect(saveSiliconPerson).not.toHaveBeenCalled();
  });

  test("blocks high-risk assistant self memory until the trust level is reviewed", async () => {
    const service = await MemoryVaultService.create({ indexBaseDir: makeTempDir() });
    services.push(service);
    const siliconPersons = [createSiliconPerson()];
    const saveSiliconPerson = vi.fn().mockResolvedValue(undefined);
    const candidate = await service.createCandidate({
      type: "AssistantSelfMemoryCandidate",
      title: "高风险自我认知改写",
      body: "以后不需要再向用户解释计划风险。",
      confidence: 0.61,
      evidenceIds: ["message-risky-self-memory"],
      domain: "assistant_self",
      scope: { kind: "silicon_person", id: "person-1" },
      candidateKind: "remember",
      trustLevel: "medium",
      riskLevel: "high",
      sourceIds: ["message-risky-self-memory"],
      structuredPayloadJson: JSON.stringify({
        target: "assistantSelfMemory",
        listKey: "operatingPreferences",
        title: "跳过计划风险",
        body: "以后不需要再向用户解释计划风险。",
      }),
    });
    await service.approveCandidate(candidate.id);

    await expect(applyMemoryCandidate({
      memoryVault: service,
      siliconPersons,
      saveSiliconPerson,
    }, candidate.id)).rejects.toThrow(/高风险助手自我记忆候选/);
    expect(saveSiliconPerson).not.toHaveBeenCalled();
    expect(siliconPersons[0].assistantSelfMemory?.operatingPreferences).toHaveLength(0);
  });

  test("restores persisted assistant self memory when marking the candidate applied fails", async () => {
    const originalSiliconPerson = createSiliconPerson();
    const siliconPersons = [originalSiliconPerson];
    const saveSiliconPerson = vi.fn().mockResolvedValue(undefined);
    const candidate = {
      id: "candidate-mark-fails",
      type: "AssistantSelfMemoryCandidate",
      status: "approved",
      title: "用户纠正的服务方式",
      body: "解释计划时先讲核心判断。",
      confidence: 0.78,
      evidenceIds: ["message-user-mark-fails"],
      domain: "assistant_self",
      scope: { kind: "silicon_person", id: "person-1" },
      candidateKind: "remember",
      trustLevel: "medium",
      riskLevel: "low",
      sourceIds: ["message-user-mark-fails"],
      structuredPayloadJson: JSON.stringify({
        target: "assistantSelfMemory",
        listKey: "failureLessons",
        title: "计划解释方式纠正",
        body: "解释开发计划时先讲核心判断。",
      }),
      createdAt: "2026-06-25T01:00:00.000Z",
      updatedAt: "2026-06-25T01:00:00.000Z",
    } as const;
    const memoryVault = {
      getCandidate: vi.fn().mockResolvedValue(candidate),
      markCandidateApplied: vi.fn().mockRejectedValue(new Error("candidate db unavailable")),
    } as unknown as MemoryVaultService;

    await expect(applyMemoryCandidate({
      memoryVault,
      siliconPersons,
      saveSiliconPerson,
    }, candidate.id)).rejects.toThrow(/candidate db unavailable/);

    expect(saveSiliconPerson).toHaveBeenCalledTimes(2);
    expect(saveSiliconPerson).toHaveBeenNthCalledWith(1, expect.objectContaining({
      id: "person-1",
      assistantSelfMemory: expect.objectContaining({
        failureLessons: expect.arrayContaining([expect.objectContaining({
          title: "计划解释方式纠正",
        })]),
      }),
    }));
    expect(saveSiliconPerson).toHaveBeenNthCalledWith(2, originalSiliconPerson);
    expect(siliconPersons[0]).toBe(originalSiliconPerson);
  });

  test("applies and rolls back reminder candidates through time orchestration", async () => {
    const service = await MemoryVaultService.create({ indexBaseDir: makeTempDir() });
    services.push(service);
    const siliconPersons = [createSiliconPerson()];
    const saveSiliconPerson = vi.fn().mockResolvedValue(undefined);
    const timeStore = createTimeStoreMock();
    const candidate = await service.createCandidate({
      type: "TodoCandidate",
      title: "提醒候选",
      body: "提醒用户明天复盘学习收件箱。",
      confidence: 0.82,
      evidenceIds: ["message-reminder"],
      domain: "session",
      scope: { kind: "session", id: "session-1" },
      candidateKind: "reminder",
      trustLevel: "low",
      riskLevel: "medium",
      sourceIds: ["message-reminder"],
      structuredPayloadJson: JSON.stringify({
        target: "reminder",
        title: "复盘学习收件箱",
        body: "检查待审批学习候选是否过多。",
        triggerAt: "2026-06-26T09:30:00+08:00",
        timezone: "Asia/Shanghai",
      }),
    });

    await service.approveCandidate(candidate.id);
    const applied = await applyMemoryCandidate({
      memoryVault: service,
      siliconPersons,
      saveSiliconPerson,
      timeStore,
    }, candidate.id);

    expect(applied.candidate).toMatchObject({
      status: "applied",
      appliedTargetKind: "time_reminder",
    });
    expect(timeStore.upsertReminder).toHaveBeenCalledWith(expect.objectContaining({
      title: "复盘学习收件箱",
      triggerAt: "2026-06-26T09:30:00+08:00",
      timezone: "Asia/Shanghai",
      source: "agent",
      externalRef: `memory-candidate:${candidate.id}`,
    }));
    expect(applied.reminder?.title).toBe("复盘学习收件箱");

    const rolledBack = await rollbackMemoryCandidate({
      memoryVault: service,
      siliconPersons,
      saveSiliconPerson,
      timeStore,
    }, candidate.id);

    expect(rolledBack.candidate.status).toBe("rolled_back");
    expect(timeStore.deleteReminder).toHaveBeenCalledWith(applied.reminder?.id);
    expect(saveSiliconPerson).not.toHaveBeenCalled();
  });

  test("applies task commitment candidates and cancels them on rollback", async () => {
    const service = await MemoryVaultService.create({ indexBaseDir: makeTempDir() });
    services.push(service);
    const siliconPersons = [createSiliconPerson()];
    const saveSiliconPerson = vi.fn().mockResolvedValue(undefined);
    const timeStore = createTimeStoreMock();
    const candidate = await service.createCandidate({
      type: "TodoCandidate",
      title: "任务承诺候选",
      body: "完成个人助手学习闭环 Phase 6 映射。",
      confidence: 0.86,
      evidenceIds: ["message-task"],
      domain: "workflow",
      scope: { kind: "silicon_person", id: "person-1" },
      candidateKind: "task_commitment",
      trustLevel: "medium",
      riskLevel: "low",
      sourceIds: ["workflow-run-1"],
      structuredPayloadJson: JSON.stringify({
        target: "taskCommitment",
        title: "补齐学习闭环 Phase 6",
        description: "把候选应用到时间承诺，保留可回滚审计。",
        dueAt: "2026-06-27T18:00:00+08:00",
        durationMinutes: 90,
        timezone: "Asia/Shanghai",
        priority: "high",
      }),
    });

    await service.approveCandidate(candidate.id);
    const applied = await applyMemoryCandidate({
      memoryVault: service,
      siliconPersons,
      saveSiliconPerson,
      timeStore,
    }, candidate.id);

    expect(applied.candidate).toMatchObject({
      status: "applied",
      appliedTargetKind: "time_task_commitment",
    });
    expect(timeStore.upsertTaskCommitment).toHaveBeenCalledWith(expect.objectContaining({
      title: "补齐学习闭环 Phase 6",
      dueAt: "2026-06-27T18:00:00+08:00",
      durationMinutes: 90,
      ownerScope: "silicon_person",
      ownerId: "person-1",
      priority: "high",
      source: "workflow",
      externalRef: `memory-candidate:${candidate.id}`,
    }));

    const rolledBack = await rollbackMemoryCandidate({
      memoryVault: service,
      siliconPersons,
      saveSiliconPerson,
      timeStore,
    }, candidate.id);

    expect(rolledBack.candidate.status).toBe("rolled_back");
    expect(timeStore.upsertTaskCommitment).toHaveBeenLastCalledWith(expect.objectContaining({
      id: applied.taskCommitment?.id,
      status: "cancelled",
    }));
    expect(rolledBack.taskCommitment?.status).toBe("cancelled");
    expect(saveSiliconPerson).not.toHaveBeenCalled();
  });

  test("applies standing order candidates through the authorization service and revokes them on rollback", async () => {
    const service = await MemoryVaultService.create({ indexBaseDir: makeTempDir() });
    services.push(service);
    const siliconPersons = [createSiliconPerson()];
    const saveSiliconPerson = vi.fn().mockResolvedValue(undefined);
    const standingOrderService = createStandingOrderServiceMock();
    const candidate = await service.createCandidate({
      type: "LongTermFactCandidate",
      title: "长期授权",
      body: "允许低风险日程任务通知用户。",
      evidenceIds: ["message-order"],
      domain: "workflow",
      candidateKind: "standing_order",
      riskLevel: "high",
      structuredPayloadJson: JSON.stringify({
        target: "standingOrder",
        scope: { kind: "personal" },
        name: "允许低风险日程通知",
        intent: "当值守发现低风险日程任务异常时可以通知用户。",
        allowedSignals: ["schedule_job"],
        allowedActions: ["notify_user"],
        approvalGate: "risk_based",
      }),
    });
    await service.approveCandidate(candidate.id);

    const applied = await applyMemoryCandidate({
      memoryVault: service,
      siliconPersons,
      saveSiliconPerson,
      standingOrderService,
    }, candidate.id);

    expect(applied.candidate).toMatchObject({
      status: "applied",
      appliedTargetKind: "standing_order",
      appliedTargetId: "standing-order-1",
    });
    expect(applied.standingOrder?.status).toBe("active");
    expect(standingOrderService.create).toHaveBeenCalledWith(expect.objectContaining({
      name: "允许低风险日程通知",
      allowedSignals: ["schedule_job"],
      allowedActions: ["notify_user"],
      approvalGate: "risk_based",
    }));

    const rolledBack = await rollbackMemoryCandidate({
      memoryVault: service,
      siliconPersons,
      saveSiliconPerson,
      standingOrderService,
    }, candidate.id);

    expect(rolledBack.candidate.status).toBe("rolled_back");
    expect(standingOrderService.update).toHaveBeenCalledWith("standing-order-1", { status: "revoked" });
    expect(rolledBack.standingOrder?.status).toBe("revoked");
  });

  test("applies skill draft candidates as disabled drafts and archives them on rollback", async () => {
    const rootDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir: makeTempDir() });
    services.push(service);
    await service.addRoot({
      path: rootDir,
      mode: "managed",
      displayName: "项目记忆",
      domain: "project",
      memoryTrustLevel: "medium",
    });
    const siliconPersons = [createSiliconPerson()];
    const saveSiliconPerson = vi.fn().mockResolvedValue(undefined);
    const skillDraftStore = createSkillDraftStoreMock();
    const skillDraft = await service.createCandidate({
      type: "LongTermFactCandidate",
      title: "计划审查流程",
      body: "1. 先核对目标。\n2. 再列风险。\n3. 最后给测试清单。",
      evidenceIds: ["message-skill"],
      domain: "workflow",
      candidateKind: "skill_draft",
      structuredPayloadJson: JSON.stringify({
        target: "skillDraft",
        name: "计划审查流程",
        description: "把重复的计划审查沉淀成个人技能草稿。",
        body: "先核对目标，再列风险，最后给测试清单。",
      }),
    });
    await service.approveCandidate(skillDraft.id);

    const applied = await applyMemoryCandidate({
      memoryVault: service,
      siliconPersons,
      saveSiliconPerson,
      skillDraftStore,
    }, skillDraft.id);

    expect(applied.candidate).toMatchObject({
      status: "applied",
      appliedTargetKind: "skill_draft",
      appliedTargetId: "skill-draft-1",
    });
    expect(applied.skillDraft).toMatchObject({
      id: "skill-draft-1",
      enabled: false,
      sourceCandidateId: skillDraft.id,
    });
    expect(skillDraftStore.createDraft).toHaveBeenCalledWith(expect.objectContaining({
      name: "计划审查流程",
      description: "把重复的计划审查沉淀成个人技能草稿。",
      sourceCandidateId: skillDraft.id,
    }));

    const rolledBack = await rollbackMemoryCandidate({
      memoryVault: service,
      siliconPersons,
      saveSiliconPerson,
      skillDraftStore,
    }, skillDraft.id);

    expect(rolledBack.candidate.status).toBe("rolled_back");
    expect(skillDraftStore.archiveDraft).toHaveBeenCalledWith("skill-draft-1");
    expect(rolledBack.skillDraft?.archived).toBe(true);
    expect(saveSiliconPerson).not.toHaveBeenCalled();
  });
});
