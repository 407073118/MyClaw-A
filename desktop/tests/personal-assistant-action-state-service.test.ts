import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";

import type { PersonalAssistantUpdateActionStateInput } from "@shared/contracts";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "myclaw-personal-action-state-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("personal assistant action state service", () => {
  it("persists dismissed action state and reloads it from disk", async () => {
    const module = await import("../src/main/services/personal-assistant-action-state-service").catch(() => null);
    expect(module, "个人助手行动项状态服务应该存在").not.toBeNull();
    const dir = await makeTempDir();
    const filePath = join(dir, "personal-assistant-action-states.json");
    const input: PersonalAssistantUpdateActionStateInput = {
      actionItemId: "learning-candidate:candidate-ordinary",
      sourceKind: "learning_candidate",
      sourceId: "candidate-ordinary",
      status: "dismissed",
      reason: "用户认为这条学习候选暂时不重要",
    };

    const service = module!.createPersonalAssistantActionStateService({
      filePath,
      now: () => new Date("2026-06-26T08:30:00.000Z"),
    });

    const item = await service.updateActionState(input);
    const reloaded = module!.createPersonalAssistantActionStateService({
      filePath,
      now: () => new Date("2026-06-26T08:31:00.000Z"),
    });

    expect(item).toMatchObject({
      actionItemId: input.actionItemId,
      sourceKind: input.sourceKind,
      sourceId: input.sourceId,
      status: "dismissed",
      updatedAt: "2026-06-26T08:30:00.000Z",
    });
    await expect(reloaded.listActionStates()).resolves.toEqual([item]);
    await expect(readFile(filePath, "utf-8")).resolves.toContain("learning-candidate:candidate-ordinary");
  });

  it("rejects snooze states without a valid future timestamp", async () => {
    const module = await import("../src/main/services/personal-assistant-action-state-service");
    const dir = await makeTempDir();
    const filePath = join(dir, "personal-assistant-action-states.json");
    const service = module.createPersonalAssistantActionStateService({
      filePath,
      now: () => new Date("2026-06-26T08:30:00.000Z"),
    });

    await expect(service.updateActionState({
      actionItemId: "agent-task:agent-task-1",
      status: "snoozed",
      snoozedUntil: "not-a-date",
    })).rejects.toThrow("snoozedUntil must be a valid future timestamp");

    await expect(service.updateActionState({
      actionItemId: "agent-task:agent-task-1",
      status: "snoozed",
      snoozedUntil: "2026-06-26T08:29:59.000Z",
    })).rejects.toThrow("snoozedUntil must be a valid future timestamp");
  });

  it("serializes concurrent updates so action states do not overwrite each other", async () => {
    const module = await import("../src/main/services/personal-assistant-action-state-service");
    const dir = await makeTempDir();
    const filePath = join(dir, "personal-assistant-action-states.json");
    const service = module.createPersonalAssistantActionStateService({
      filePath,
      now: () => new Date("2026-06-26T08:30:00.000Z"),
    });

    await Promise.all([
      service.updateActionState({
        actionItemId: "learning-candidate:candidate-1",
        sourceKind: "learning_candidate",
        sourceId: "candidate-1",
        status: "dismissed",
      }),
      service.updateActionState({
        actionItemId: "agent-task:agent-task-1",
        sourceKind: "agent_task",
        sourceId: "agent-task-1",
        status: "resolved",
      }),
    ]);

    await expect(service.listActionStates()).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ actionItemId: "learning-candidate:candidate-1", status: "dismissed" }),
      expect.objectContaining({ actionItemId: "agent-task:agent-task-1", status: "resolved" }),
    ]));
    await expect(readFile(filePath, "utf-8")).resolves.toContain("agent-task:agent-task-1");
  });

  it("clears an action state so a hidden item can return to the Today queue", async () => {
    const module = await import("../src/main/services/personal-assistant-action-state-service");
    const dir = await makeTempDir();
    const filePath = join(dir, "personal-assistant-action-states.json");
    const service = module.createPersonalAssistantActionStateService({
      filePath,
      now: () => new Date("2026-06-26T08:30:00.000Z"),
    });

    await service.updateActionState({
      actionItemId: "today:brief-recurring-job",
      sourceKind: "today_brief",
      sourceId: "brief-recurring-job",
      occurrenceKey: "2026-06-26",
      status: "dismissed",
    });

    await expect(service.clearActionState({
      actionItemId: "today:brief-recurring-job",
      occurrenceKey: "2026-06-26",
    })).resolves.toEqual({ removed: true });
    await expect(service.listActionStates()).resolves.toEqual([]);
    await expect(readFile(filePath, "utf-8")).resolves.not.toContain("today:brief-recurring-job");
  });

  it("records status history and source snapshots so Today action decisions stay auditable", async () => {
    const module = await import("../src/main/services/personal-assistant-action-state-service");
    const dir = await makeTempDir();
    const filePath = join(dir, "personal-assistant-action-states.json");
    let currentDate = new Date("2026-06-26T08:30:00.000Z");
    const service = module.createPersonalAssistantActionStateService({
      filePath,
      now: () => currentDate,
    });

    const first = await service.updateActionState({
      actionItemId: "awareness-signal:signal-1",
      correlationKey: "schedule_job:job-1",
      sourceKind: "awareness_signal",
      sourceId: "signal-1",
      occurrenceKey: "schedule-job-1:2026-06-26",
      status: "snoozed",
      snoozedUntil: "2026-06-26T10:30:00.000Z",
      reason: "用户暂时不处理这个值守信号",
      owner: { kind: "silicon_person", id: "person-1" },
      sourceSnapshot: {
        title: "日报计划任务连续失败",
        summary: "计划任务 job-1 已连续失败，需要用户恢复。",
        priority: "high",
        evidenceIds: ["ledger-1", "signal-fingerprint-1"],
        nextAction: { kind: "open_route", route: "/time/jobs/job-1" },
      },
    } as PersonalAssistantUpdateActionStateInput);

    currentDate = new Date("2026-06-26T09:00:00.000Z");
    const second = await service.updateActionState({
      actionItemId: first.actionItemId,
      status: "resolved",
      reason: "用户已经手动恢复该计划任务",
    });
    const reloaded = module.createPersonalAssistantActionStateService({
      filePath,
      now: () => new Date("2026-06-26T09:05:00.000Z"),
    });
    const persisted = await readFile(filePath, "utf-8");

    expect(second).toMatchObject({
      actionItemId: "awareness-signal:signal-1",
      correlationKey: "schedule_job:job-1",
      owner: { kind: "silicon_person", id: "person-1" },
      sourceSnapshot: {
        title: "日报计划任务连续失败",
        priority: "high",
        evidenceIds: ["ledger-1", "signal-fingerprint-1"],
      },
      history: [
        {
          status: "snoozed",
          reason: "用户暂时不处理这个值守信号",
          snoozedUntil: "2026-06-26T10:30:00.000Z",
          createdAt: "2026-06-26T08:30:00.000Z",
        },
        {
          status: "resolved",
          reason: "用户已经手动恢复该计划任务",
          createdAt: "2026-06-26T09:00:00.000Z",
        },
      ],
    });
    await expect(reloaded.listActionStates()).resolves.toEqual([second]);
    expect(persisted).toContain("\"history\"");
    expect(persisted).toContain("\"sourceSnapshot\"");
  });

  it("compacts stale action states so long-running personal assistants do not accumulate old noise controls", async () => {
    const module = await import("../src/main/services/personal-assistant-action-state-service");
    const dir = await makeTempDir();
    const filePath = join(dir, "personal-assistant-action-states.json");
    await writeFile(filePath, JSON.stringify({
      items: [
        {
          actionItemId: "learning-candidate:old-dismissed",
          status: "dismissed",
          createdAt: "2026-01-01T08:00:00.000Z",
          updatedAt: "2026-01-01T08:00:00.000Z",
        },
        {
          actionItemId: "learning-candidate:recent-dismissed",
          status: "dismissed",
          createdAt: "2026-06-20T08:00:00.000Z",
          updatedAt: "2026-06-20T08:00:00.000Z",
        },
        {
          actionItemId: "agent-task:expired-snooze",
          status: "snoozed",
          snoozedUntil: "2026-06-26T07:59:00.000Z",
          createdAt: "2026-06-26T07:00:00.000Z",
          updatedAt: "2026-06-26T07:00:00.000Z",
        },
        {
          actionItemId: "agent-task:active-snooze",
          status: "snoozed",
          snoozedUntil: "2026-06-26T10:00:00.000Z",
          createdAt: "2026-06-26T07:00:00.000Z",
          updatedAt: "2026-06-26T07:00:00.000Z",
        },
      ],
    }, null, 2), "utf-8");
    const service = module.createPersonalAssistantActionStateService({
      filePath,
      now: () => new Date("2026-06-26T08:30:00.000Z"),
    });

    const states = await service.listActionStates();
    const persisted = await readFile(filePath, "utf-8");

    expect(states.map((item) => item.actionItemId)).toEqual([
      "learning-candidate:recent-dismissed",
      "agent-task:active-snooze",
    ]);
    expect(persisted).toContain("\"schemaVersion\": 1");
    expect(persisted).not.toContain("learning-candidate:old-dismissed");
    expect(persisted).not.toContain("agent-task:expired-snooze");
  });
});
