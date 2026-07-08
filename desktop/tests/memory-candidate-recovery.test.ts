import { describe, expect, it } from "vitest";

import type { MemoryCandidate } from "@shared/contracts";

import {
  resolveManualRecoveryCandidateMeta,
  resolveScheduleJobCandidateMeta,
} from "../src/renderer/utils/memory-candidate-recovery";

/** 构造定时任务候选测试数据，避免每个用例重复无关字段。 */
function createCandidate(structuredPayloadJson?: string): MemoryCandidate {
  return {
    id: "candidate-automation",
    type: "LongTermFactCandidate",
    status: "pending",
    title: "自动任务候选",
    body: "自动任务候选测试数据。",
    confidence: 0.7,
    evidenceIds: ["ledger-1"],
    domain: "workflow",
    scope: { kind: "personal" },
    candidateKind: "skill_draft",
    trustLevel: "low",
    riskLevel: "medium",
    structuredPayloadJson,
    createdAt: "2026-06-25T08:30:00.000Z",
    updatedAt: "2026-06-25T08:30:00.000Z",
  } as MemoryCandidate;
}

describe("memory candidate recovery metadata", () => {
  it("parses manual recovery metadata with a safe schedule job path", () => {
    const candidate = createCandidate(JSON.stringify({
      sourceKind: "schedule_job",
      requiresManualRecovery: true,
      failureCount: 3.8,
      automationControlPath: "/time/jobs/job-1",
    }));

    expect(resolveScheduleJobCandidateMeta(candidate)).toEqual({
      kind: "manual_recovery",
      failureCount: 3,
      automationControlPath: "/time/jobs/job-1",
    });
    expect(resolveManualRecoveryCandidateMeta(candidate)).toEqual({
      failureCount: 3,
      automationControlPath: "/time/jobs/job-1",
    });
  });

  it("parses skipped-trigger adjustment metadata from extra payload fields", () => {
    const candidate = createCandidate(JSON.stringify({
      extra: {
        sourceKind: "schedule_job_skip_missed",
        requiresScheduleAdjustment: true,
        skipCount: 2,
        automationControlPath: "/time/jobs/job-2",
      },
    }));

    expect(resolveScheduleJobCandidateMeta(candidate)).toEqual({
      kind: "schedule_adjustment",
      skipCount: 2,
      automationControlPath: "/time/jobs/job-2",
    });
    expect(resolveManualRecoveryCandidateMeta(candidate)).toBeNull();
  });

  it("keeps unsafe automation paths out of UI navigation metadata", () => {
    const candidate = createCandidate(JSON.stringify({
      sourceKind: "schedule_job",
      requiresManualRecovery: true,
      failureCount: 5,
      automationControlPath: "https://example.com/time/jobs/job-unsafe",
    }));

    expect(resolveScheduleJobCandidateMeta(candidate)).toEqual({
      kind: "manual_recovery",
      failureCount: 5,
      automationControlPath: undefined,
    });
  });

  it("ignores manual recovery flags from non-schedule payloads", () => {
    const candidate = createCandidate(JSON.stringify({
      sourceKind: "background_task",
      requiresManualRecovery: true,
      failureCount: 4,
    }));

    expect(resolveScheduleJobCandidateMeta(candidate)).toBeNull();
    expect(resolveManualRecoveryCandidateMeta(candidate)).toBeNull();
  });

  it("ignores invalid structured payload json", () => {
    const candidate = createCandidate("{broken-json");

    expect(resolveScheduleJobCandidateMeta(candidate)).toBeNull();
    expect(resolveManualRecoveryCandidateMeta(candidate)).toBeNull();
  });
});
