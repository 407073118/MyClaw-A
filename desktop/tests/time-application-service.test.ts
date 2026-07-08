import { describe, expect, it, vi } from "vitest";

import type { AvailabilityPolicy, Reminder } from "@shared/contracts";

import { createTimeApplicationService } from "../src/main/services/time-application-service";
import type { TimeOrchestrationStore } from "../src/main/services/time-orchestration-store";

/** 构造提醒测试数据，用于区分待触发和已送达提醒的 Today 行为。 */
function createReminder(id: string, status: Reminder["status"]): Reminder {
  return {
    id,
    kind: "reminder",
    title: status === "scheduled" ? "准备今日复盘" : "已经提醒过的事项",
    triggerAt: "2026-06-25T08:30:00.000Z",
    timezone: "Asia/Shanghai",
    ownerScope: "personal",
    status,
    source: "manual",
    createdAt: "2026-06-25T08:00:00.000Z",
    updatedAt: "2026-06-25T08:00:00.000Z",
  };
}

/** 构造固定时区策略，保证 Today 摘要测试不受本机时区影响。 */
function createPolicy(): AvailabilityPolicy {
  return {
    timezone: "Asia/Shanghai",
    workingHours: [],
    quietHours: { enabled: false, start: "22:00", end: "08:00" },
    notificationWindows: [],
    focusBlocks: [],
  };
}

describe("time application service", () => {
  it("keeps delivered reminders out of the Today brief action surface", async () => {
    const store = {
      listReminders: vi.fn(async () => [
        createReminder("rem-scheduled", "scheduled"),
        createReminder("rem-delivered", "delivered"),
      ]),
      listCalendarEvents: vi.fn(async () => []),
      listTaskCommitments: vi.fn(async () => []),
      listScheduleJobs: vi.fn(async () => []),
      getAvailabilityPolicy: vi.fn(async () => createPolicy()),
    } as unknown as TimeOrchestrationStore;
    const service = createTimeApplicationService({
      store,
      now: () => new Date("2026-06-25T08:00:00.000Z"),
    });

    const brief = await service.getTodayBrief();

    expect(brief.items.map((item) => item.id)).toEqual(["rem-scheduled"]);
  });
});
