import { describe, expect, it, vi } from "vitest";

import type { AwarenessSignal, LongRunRecord, MemoryCandidate } from "@shared/contracts";
import {
  persistAwarenessMemoryReview,
  reviewAwarenessMemoryPatterns,
} from "../src/main/services/memory-review-service";

function createFailedScheduleRun(input: { id: string; sourceId?: string; error?: string }): LongRunRecord {
  return {
    id: input.id,
    kind: "schedule_job",
    sourceId: input.sourceId ?? "job-1",
    sourceTitle: "每日检查自动化",
    scope: { kind: "personal" },
    status: "failed",
    startedAt: "2026-06-25T08:00:00.000Z",
    finishedAt: "2026-06-25T08:01:00.000Z",
    error: input.error ?? "模型调用失败",
    deliveryStatus: "pending",
    createdAt: "2026-06-25T08:00:00.000Z",
    updatedAt: "2026-06-25T08:01:00.000Z",
  };
}

function createSkippedScheduleRun(input: { id: string; sourceId?: string; summary?: string }): LongRunRecord {
  return {
    id: input.id,
    kind: "schedule_job",
    sourceId: input.sourceId ?? "job-skip-missed",
    sourceTitle: "晨间巡检自动化",
    scope: { kind: "personal" },
    status: "cancelled",
    startedAt: "2026-06-25T08:00:00.000Z",
    finishedAt: "2026-06-25T08:00:00.000Z",
    resultSummary: input.summary ?? "已按 skip_missed 策略跳过错过触发",
    deliveryStatus: "pending",
    createdAt: "2026-06-25T08:00:00.000Z",
    updatedAt: "2026-06-25T08:00:00.000Z",
  };
}

function createSignal(input: Partial<AwarenessSignal> & Pick<AwarenessSignal, "id" | "sourceKind" | "sourceId">): AwarenessSignal {
  return {
    fingerprint: `${input.sourceKind}:${input.sourceId}`,
    scope: { kind: "personal" },
    severity: "warning",
    summary: "定时任务连续失败",
    status: "active",
    occurrenceCount: 1,
    createdAt: "2026-06-25T08:00:00.000Z",
    updatedAt: "2026-06-25T08:00:00.000Z",
    ...input,
  };
}

describe("awareness memory review", () => {
  it("creates a workflow improvement candidate only after repeated schedule job failures", () => {
    expect(reviewAwarenessMemoryPatterns({
      ledgerRecords: [createFailedScheduleRun({ id: "ledger-1" })],
    })).toHaveLength(0);

    const candidates = reviewAwarenessMemoryPatterns({
      ledgerRecords: [
        createFailedScheduleRun({ id: "ledger-1", error: "模型调用失败" }),
        createFailedScheduleRun({ id: "ledger-2", error: "权限过期" }),
      ],
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      type: "LongTermFactCandidate",
      domain: "workflow",
      candidateKind: "skill_draft",
      trustLevel: "low",
      riskLevel: "medium",
      title: "自动任务连续失败复盘",
    });
    expect(candidates[0]?.body).toContain("每日检查自动化");
    expect(candidates[0]?.body).toContain("人工复核");
    expect(candidates[0]?.sourceIds).toEqual(["ledger-1", "ledger-2"]);
    expect(JSON.parse(candidates[0]?.structuredPayloadJson ?? "{}")).toMatchObject({
      target: "skillDraft",
      source: "awareness_review",
      sourceKind: "schedule_job",
      requiresManualRecovery: true,
      recoveryTargetKind: "schedule_job",
      recoveryTargetId: "job-1",
      failureCount: 2,
      recommendedActions: ["inspect_last_failure", "check_configuration", "restore_when_fixed"],
      automationControlPath: "/time/jobs/job-1",
    });
  });

  it("persists awareness candidates through the memory vault inbox without applying them", async () => {
    const created: MemoryCandidate = {
      id: "candidate-1",
      type: "LongTermFactCandidate",
      status: "pending",
      title: "自动任务连续失败复盘",
      body: "需要调整自动任务流程。",
      confidence: 0.68,
      evidenceIds: ["ledger-1", "ledger-2"],
      domain: "workflow",
      scope: { kind: "personal" },
      candidateKind: "skill_draft",
      trustLevel: "low",
      riskLevel: "medium",
      sourceIds: ["ledger-1", "ledger-2"],
      structuredPayloadJson: "{}",
      createdAt: "2026-06-25T08:00:00.000Z",
      updatedAt: "2026-06-25T08:00:00.000Z",
    };
    const memoryVault = {
      listCandidates: vi.fn().mockResolvedValue([]),
      createCandidate: vi.fn().mockResolvedValue(created),
    };

    const result = await persistAwarenessMemoryReview({
      memoryVault,
      ledgerRecords: [
        createFailedScheduleRun({ id: "ledger-1" }),
        createFailedScheduleRun({ id: "ledger-2" }),
      ],
    });

    expect(memoryVault.createCandidate).toHaveBeenCalledTimes(1);
    expect(memoryVault.createCandidate).toHaveBeenCalledWith(expect.objectContaining({
      candidateKind: "skill_draft",
      trustLevel: "low",
      sourceIds: ["ledger-1", "ledger-2"],
    }));
    expect(result.created).toEqual([created]);
    expect(result.skipped).toEqual([]);
  });

  it("creates a pending workflow candidate after repeated skip-missed schedule jobs", () => {
    expect(reviewAwarenessMemoryPatterns({
      ledgerRecords: [createSkippedScheduleRun({ id: "ledger-skip-1" })],
    })).toHaveLength(0);

    const candidates = reviewAwarenessMemoryPatterns({
      ledgerRecords: [
        createSkippedScheduleRun({ id: "ledger-skip-1", summary: "已按 skip_missed 策略跳过 6:00 触发" }),
        createSkippedScheduleRun({ id: "ledger-skip-2", summary: "已按错过触发策略跳过 7:00 触发" }),
      ],
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      type: "LongTermFactCandidate",
      domain: "workflow",
      candidateKind: "skill_draft",
      trustLevel: "low",
      riskLevel: "medium",
      title: "自动任务错过触发复盘",
    });
    expect(candidates[0]?.body).toContain("晨间巡检自动化");
    expect(candidates[0]?.body).toContain("连续跳过");
    expect(JSON.parse(candidates[0]?.structuredPayloadJson ?? "{}")).toMatchObject({
      target: "skillDraft",
      source: "awareness_review",
      sourceKind: "schedule_job_skip_missed",
      requiresScheduleAdjustment: true,
      adjustmentTargetKind: "schedule_job",
      adjustmentTargetId: "job-skip-missed",
      skipCount: 2,
      recommendedActions: ["inspect_skip_history", "adjust_wake_policy", "convert_to_manual_confirmation"],
      automationControlPath: "/time/jobs/job-skip-missed",
    });
  });

  it("refreshes an existing pending awareness candidate with newer evidence instead of creating duplicates", async () => {
    const existingCandidate: MemoryCandidate = {
      id: "candidate-existing",
      type: "LongTermFactCandidate",
      status: "pending",
      title: "自动任务连续失败复盘",
      body: "自动任务「每日检查自动化」连续失败 2 次：旧错误。",
      confidence: 0.68,
      evidenceIds: ["ledger-old-1", "ledger-old-2"],
      domain: "workflow",
      scope: { kind: "personal" },
      candidateKind: "skill_draft",
      trustLevel: "low",
      riskLevel: "medium",
      sourceIds: ["ledger-old-1", "ledger-old-2"],
      structuredPayloadJson: JSON.stringify({
        target: "skillDraft",
        reviewFingerprint: "awareness:schedule_job:failed:job-1",
        source: "awareness_review",
        sourceKind: "schedule_job",
      }),
      createdAt: "2026-06-25T08:00:00.000Z",
      updatedAt: "2026-06-25T08:00:00.000Z",
    };
    const updatedCandidate: MemoryCandidate = {
      ...existingCandidate,
      body: "自动任务「每日检查自动化」连续失败 3 次：模型调用失败；权限过期；上下文缺失。",
      evidenceIds: ["ledger-1", "ledger-2", "ledger-3"],
      sourceIds: ["ledger-1", "ledger-2", "ledger-3"],
      updatedAt: "2026-06-25T08:10:00.000Z",
    };
    const memoryVault = {
      listCandidates: vi.fn().mockResolvedValue([existingCandidate]),
      createCandidate: vi.fn(),
      updateCandidate: vi.fn().mockResolvedValue(updatedCandidate),
    };

    const result = await persistAwarenessMemoryReview({
      memoryVault,
      maxPendingReviewBacklog: 0,
      ledgerRecords: [
        createFailedScheduleRun({ id: "ledger-1", error: "模型调用失败" }),
        createFailedScheduleRun({ id: "ledger-2", error: "权限过期" }),
        createFailedScheduleRun({ id: "ledger-3", error: "上下文缺失" }),
      ],
    });

    expect(memoryVault.createCandidate).not.toHaveBeenCalled();
    expect(memoryVault.updateCandidate).toHaveBeenCalledWith(expect.objectContaining({
      candidateId: "candidate-existing",
      evidenceIds: ["ledger-1", "ledger-2", "ledger-3"],
      sourceIds: ["ledger-1", "ledger-2", "ledger-3"],
      body: expect.stringContaining("上下文缺失"),
    }));
    expect(result.created).toEqual([]);
    expect(result.updated).toEqual([updatedCandidate]);
    expect(result.skipped).toEqual([]);
  });

  it("uses exact review fingerprint lookup before falling back to recent candidate scans", async () => {
    const existingCandidate: MemoryCandidate = {
      id: "candidate-exact",
      type: "LongTermFactCandidate",
      status: "pending",
      title: "自动任务连续失败复盘",
      body: "自动任务「每日检查自动化」连续失败 2 次：旧错误。",
      confidence: 0.68,
      evidenceIds: ["ledger-old-1", "ledger-old-2"],
      domain: "workflow",
      scope: { kind: "personal" },
      candidateKind: "skill_draft",
      trustLevel: "low",
      riskLevel: "medium",
      sourceIds: ["ledger-old-1", "ledger-old-2"],
      structuredPayloadJson: JSON.stringify({
        target: "skillDraft",
        reviewFingerprint: "awareness:schedule_job:failed:job-1",
        source: "awareness_review",
        sourceKind: "schedule_job",
      }),
      createdAt: "2026-06-25T08:00:00.000Z",
      updatedAt: "2026-06-25T08:00:00.000Z",
    };
    const updatedCandidate = {
      ...existingCandidate,
      evidenceIds: ["ledger-1", "ledger-2"],
      sourceIds: ["ledger-1", "ledger-2"],
      updatedAt: "2026-06-25T08:10:00.000Z",
    };
    const memoryVault = {
      listCandidates: vi.fn(),
      findCandidateByReviewFingerprint: vi.fn().mockResolvedValue(existingCandidate),
      countPendingAwarenessReviewCandidates: vi.fn().mockResolvedValue(0),
      countAwarenessReviewCandidatesCreatedSince: vi.fn().mockResolvedValue(0),
      createCandidate: vi.fn(),
      updateCandidate: vi.fn().mockResolvedValue(updatedCandidate),
    };

    const result = await persistAwarenessMemoryReview({
      memoryVault,
      ledgerRecords: [
        createFailedScheduleRun({ id: "ledger-1" }),
        createFailedScheduleRun({ id: "ledger-2" }),
      ],
    });

    expect(memoryVault.listCandidates).not.toHaveBeenCalled();
    expect(memoryVault.findCandidateByReviewFingerprint).toHaveBeenCalledWith("awareness:schedule_job:failed:job-1");
    expect(memoryVault.countAwarenessReviewCandidatesCreatedSince).toHaveBeenCalled();
    expect(memoryVault.createCandidate).not.toHaveBeenCalled();
    expect(result.updated).toEqual([updatedCandidate]);
  });

  it("increments pending backlog after creating a new awareness candidate in the same review", async () => {
    const createdCandidate = (id: string): MemoryCandidate => ({
      id,
      type: "LongTermFactCandidate",
      status: "pending",
      title: "自动任务连续失败复盘",
      body: "需要调整自动任务流程。",
      confidence: 0.68,
      evidenceIds: [],
      domain: "workflow",
      scope: { kind: "personal" },
      candidateKind: "skill_draft",
      trustLevel: "low",
      riskLevel: "medium",
      sourceIds: [],
      structuredPayloadJson: JSON.stringify({
        target: "skillDraft",
        source: "awareness_review",
        sourceKind: "schedule_job",
      }),
      createdAt: "2026-06-25T08:00:00.000Z",
      updatedAt: "2026-06-25T08:00:00.000Z",
    });
    const memoryVault = {
      listCandidates: vi.fn().mockResolvedValue([]),
      createCandidate: vi.fn()
        .mockResolvedValueOnce(createdCandidate("candidate-created-1"))
        .mockResolvedValueOnce(createdCandidate("candidate-created-2")),
      updateCandidate: vi.fn(),
    };

    const result = await persistAwarenessMemoryReview({
      memoryVault,
      maxPendingReviewBacklog: 1,
      ledgerRecords: [
        createFailedScheduleRun({ id: "ledger-a-1", sourceId: "job-a" }),
        createFailedScheduleRun({ id: "ledger-a-2", sourceId: "job-a" }),
        createFailedScheduleRun({ id: "ledger-b-1", sourceId: "job-b" }),
        createFailedScheduleRun({ id: "ledger-b-2", sourceId: "job-b" }),
      ],
    });

    expect(memoryVault.createCandidate).toHaveBeenCalledTimes(1);
    expect(result.created).toHaveLength(1);
    expect(result.skipped).toEqual(["awareness:schedule_job:failed:job-b"]);
  });

  it("caps new awareness review candidates created in the rolling daily window", async () => {
    const createdCandidate = (id: string): MemoryCandidate => ({
      id,
      type: "LongTermFactCandidate",
      status: "pending",
      title: "自动任务连续失败复盘",
      body: "需要调整自动任务流程。",
      confidence: 0.68,
      evidenceIds: [],
      domain: "workflow",
      scope: { kind: "personal" },
      candidateKind: "skill_draft",
      trustLevel: "low",
      riskLevel: "medium",
      sourceIds: [],
      structuredPayloadJson: JSON.stringify({
        target: "skillDraft",
        source: "awareness_review",
        sourceKind: "schedule_job",
      }),
      createdAt: "2026-06-25T08:00:00.000Z",
      updatedAt: "2026-06-25T08:00:00.000Z",
    });
    const memoryVault = {
      listCandidates: vi.fn(),
      findCandidateByReviewFingerprint: vi.fn().mockResolvedValue(null),
      countPendingAwarenessReviewCandidates: vi.fn().mockResolvedValue(0),
      countAwarenessReviewCandidatesCreatedSince: vi.fn().mockResolvedValue(0),
      createCandidate: vi.fn().mockResolvedValueOnce(createdCandidate("candidate-created-1")),
      updateCandidate: vi.fn(),
    };

    const result = await persistAwarenessMemoryReview({
      memoryVault,
      reviewNow: "2026-06-25T08:30:00.000Z",
      maxDailyAwarenessReviewCreates: 1,
      ledgerRecords: [
        createFailedScheduleRun({ id: "ledger-a-1", sourceId: "job-a" }),
        createFailedScheduleRun({ id: "ledger-a-2", sourceId: "job-a" }),
        createFailedScheduleRun({ id: "ledger-b-1", sourceId: "job-b" }),
        createFailedScheduleRun({ id: "ledger-b-2", sourceId: "job-b" }),
      ],
    });

    expect(memoryVault.countAwarenessReviewCandidatesCreatedSince).toHaveBeenCalledWith("2026-06-24T08:30:00.000Z");
    expect(memoryVault.createCandidate).toHaveBeenCalledTimes(1);
    expect(result.created).toEqual([expect.objectContaining({ id: "candidate-created-1" })]);
    expect(result.skipped).toEqual(["awareness:schedule_job:failed:job-b"]);
  });

  it("uses the full fallback candidate scan for the rolling daily budget when optimized counters are unavailable", async () => {
    const unrelatedCandidates = Array.from({ length: 500 }, (_, index): MemoryCandidate => ({
      id: `candidate-unrelated-${index}`,
      type: "LongTermFactCandidate",
      status: "pending",
      title: `无关候选 ${index}`,
      body: "普通候选不属于 awareness review。",
      confidence: 0.6,
      evidenceIds: [`message-${index}`],
      domain: "project",
      scope: { kind: "personal" },
      candidateKind: "remember",
      trustLevel: "low",
      riskLevel: "low",
      sourceIds: [`message-${index}`],
      structuredPayloadJson: JSON.stringify({
        target: "memory",
        source: "manual",
      }),
      createdAt: `2026-06-25T09:${String(index % 60).padStart(2, "0")}:00.000Z`,
      updatedAt: `2026-06-25T09:${String(index % 60).padStart(2, "0")}:00.000Z`,
    }));
    const hiddenAwarenessCandidate: MemoryCandidate = {
      id: "candidate-hidden-awareness",
      type: "LongTermFactCandidate",
      status: "approved",
      title: "已处理后台复盘",
      body: "用户已经处理过，但仍应占用 24 小时新增预算。",
      confidence: 0.68,
      evidenceIds: ["ledger-hidden-1", "ledger-hidden-2"],
      domain: "workflow",
      scope: { kind: "personal" },
      candidateKind: "skill_draft",
      trustLevel: "low",
      riskLevel: "medium",
      sourceIds: ["ledger-hidden-1", "ledger-hidden-2"],
      structuredPayloadJson: JSON.stringify({
        target: "skillDraft",
        reviewFingerprint: "awareness:schedule_job:failed:hidden",
        source: "awareness_review",
        sourceKind: "schedule_job",
      }),
      createdAt: "2026-06-25T08:00:00.000Z",
      updatedAt: "2026-06-25T08:10:00.000Z",
    };
    const memoryVault = {
      listCandidates: vi.fn(async (input?: { limit?: number }) => (
        input?.limit === 500
          ? unrelatedCandidates
          : [...unrelatedCandidates, hiddenAwarenessCandidate]
      )),
      createCandidate: vi.fn(),
      updateCandidate: vi.fn(),
    };

    const result = await persistAwarenessMemoryReview({
      memoryVault,
      reviewNow: "2026-06-25T09:00:00.000Z",
      maxDailyAwarenessReviewCreates: 1,
      ledgerRecords: [
        createFailedScheduleRun({ id: "ledger-new-1", sourceId: "job-new" }),
        createFailedScheduleRun({ id: "ledger-new-2", sourceId: "job-new" }),
      ],
    });

    expect(memoryVault.listCandidates).toHaveBeenCalledWith();
    expect(memoryVault.createCandidate).not.toHaveBeenCalled();
    expect(result.skipped).toEqual(["awareness:schedule_job:failed:job-new"]);
  });

  it("skips new awareness candidates when the pending review backlog is full", async () => {
    const backlogCandidate = (index: number): MemoryCandidate => ({
      id: `candidate-backlog-${index}`,
      type: "LongTermFactCandidate",
      status: "pending",
      title: `待审后台候选 ${index}`,
      body: "后台学习候选仍待用户处理。",
      confidence: 0.5,
      evidenceIds: [`signal-${index}`],
      domain: "workflow",
      scope: { kind: "personal" },
      candidateKind: "remember",
      trustLevel: "low",
      riskLevel: "medium",
      sourceIds: [`signal-${index}`],
      structuredPayloadJson: JSON.stringify({
        target: "backgroundSignalReview",
        reviewFingerprint: `awareness:background:existing-${index}`,
        source: "awareness_review",
        sourceKind: "background_task",
      }),
      createdAt: "2026-06-25T08:00:00.000Z",
      updatedAt: "2026-06-25T08:00:00.000Z",
    });
    const memoryVault = {
      listCandidates: vi.fn().mockResolvedValue([backlogCandidate(1), backlogCandidate(2)]),
      createCandidate: vi.fn(),
      updateCandidate: vi.fn(),
    };

    const result = await persistAwarenessMemoryReview({
      memoryVault,
      maxPendingReviewBacklog: 2,
      ledgerRecords: [
        createFailedScheduleRun({ id: "ledger-new-1", sourceId: "job-new" }),
        createFailedScheduleRun({ id: "ledger-new-2", sourceId: "job-new" }),
      ],
    });

    expect(memoryVault.createCandidate).not.toHaveBeenCalled();
    expect(memoryVault.updateCandidate).not.toHaveBeenCalled();
    expect(result.created).toEqual([]);
    expect(result.updated).toEqual([]);
    expect(result.skipped).toEqual(["awareness:schedule_job:failed:job-new"]);
  });

  it("turns repeated dismissed signals into a low-trust operating preference candidate", () => {
    const candidates = reviewAwarenessMemoryPatterns({
      signals: [
        createSignal({ id: "signal-1", sourceKind: "approval_pending", sourceId: "approval-1", status: "dismissed", fingerprint: "approval:stale" }),
        createSignal({ id: "signal-2", sourceKind: "approval_pending", sourceId: "approval-2", status: "dismissed", fingerprint: "approval:stale" }),
        createSignal({ id: "signal-3", sourceKind: "approval_pending", sourceId: "approval-3", status: "dismissed", fingerprint: "approval:stale" }),
      ],
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      type: "LongTermFactCandidate",
      domain: "workflow",
      candidateKind: "remember",
      trustLevel: "low",
      riskLevel: "medium",
      title: "重复忽略的值守信号",
    });
    expect(candidates[0]?.body).toContain("approval:stale");
  });

  it("turns repeated approved prompts into a standing order candidate for review", () => {
    const candidates = reviewAwarenessMemoryPatterns({
      signals: [
        createSignal({
          id: "approval-1",
          sourceKind: "approval_pending",
          sourceId: "approval-1",
          status: "resolved",
          fingerprint: "approval:schedule_job:weekly-review",
          summary: "用户批准了周复盘自动运行。",
          recommendedAction: "execute_schedule_job",
        }),
        createSignal({
          id: "approval-2",
          sourceKind: "approval_pending",
          sourceId: "approval-2",
          status: "resolved",
          fingerprint: "approval:schedule_job:weekly-review",
          summary: "用户再次批准了周复盘自动运行。",
          recommendedAction: "execute_schedule_job",
        }),
      ],
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      type: "LongTermFactCandidate",
      domain: "workflow",
      candidateKind: "standing_order",
      trustLevel: "low",
      riskLevel: "high",
      title: "重复批准的长期授权候选",
    });
    expect(JSON.parse(candidates[0]?.structuredPayloadJson ?? "{}")).toMatchObject({
      target: "standingOrder",
      source: "awareness_review",
      sourceKind: "approval_pending",
      allowedSignals: ["approval_pending"],
      allowedActions: ["execute_schedule_job"],
      approvalGate: "risk_based",
    });
  });

  it("turns repeated stuck assistant signals into assistant self failure lessons", () => {
    const candidates = reviewAwarenessMemoryPatterns({
      signals: [
        createSignal({
          id: "stuck-1",
          sourceKind: "session_stuck",
          sourceId: "session-1",
          status: "active",
          fingerprint: "session:stuck:plan-explanation",
          scope: { kind: "silicon_person", ownerId: "assistant-1" },
          summary: "助手解释开发计划时没有先讲清第一部分。",
        }),
        createSignal({
          id: "stuck-2",
          sourceKind: "session_stuck",
          sourceId: "session-2",
          status: "active",
          fingerprint: "session:stuck:plan-explanation",
          scope: { kind: "silicon_person", ownerId: "assistant-1" },
          summary: "助手再次卡在计划说明，用户要求重新讲清楚。",
        }),
      ],
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      type: "AssistantSelfMemoryCandidate",
      domain: "assistant_self",
      candidateKind: "remember",
      trustLevel: "low",
      riskLevel: "medium",
      title: "助手卡住复盘候选",
      scope: { kind: "silicon_person", id: "assistant-1" },
    });
    expect(JSON.parse(candidates[0]?.structuredPayloadJson ?? "{}")).toMatchObject({
      target: "assistantSelfMemory",
      listKey: "failureLessons",
      source: "awareness_review",
      sourceKind: "session_stuck",
    });
  });

  it("uses occurrence count when reviewing repeated stuck assistant signals", () => {
    const candidates = reviewAwarenessMemoryPatterns({
      signals: [
        createSignal({
          id: "stuck-merged",
          sourceKind: "session_stuck",
          sourceId: "session-1",
          status: "active",
          fingerprint: "session:stuck:plan-explanation",
          occurrenceCount: 2,
          scope: { kind: "silicon_person", ownerId: "assistant-1" },
          summary: "助手解释开发计划时多次没有讲清第一部分。",
        }),
      ],
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      type: "AssistantSelfMemoryCandidate",
      domain: "assistant_self",
      candidateKind: "remember",
      scope: { kind: "silicon_person", id: "assistant-1" },
    });
    expect(candidates[0]?.body).toContain("重复卡住 2 次");
    expect(JSON.parse(candidates[0]?.structuredPayloadJson ?? "{}")).toMatchObject({
      target: "assistantSelfMemory",
      listKey: "failureLessons",
      sourceKind: "session_stuck",
      occurrenceCount: 2,
    });
  });

  it("does not merge stuck assistant signals across different assistant scopes", () => {
    const candidates = reviewAwarenessMemoryPatterns({
      signals: [
        createSignal({
          id: "stuck-assistant-1",
          sourceKind: "session_stuck",
          sourceId: "session-1",
          status: "active",
          fingerprint: "session:stuck:plan-explanation",
          scope: { kind: "silicon_person", ownerId: "assistant-1" },
          summary: "助手 A 解释计划时卡住。",
        }),
        createSignal({
          id: "stuck-assistant-2",
          sourceKind: "session_stuck",
          sourceId: "session-2",
          status: "active",
          fingerprint: "session:stuck:plan-explanation",
          scope: { kind: "silicon_person", ownerId: "assistant-2" },
          summary: "助手 B 解释计划时卡住。",
        }),
      ],
    });

    expect(candidates).toHaveLength(0);
  });
});
