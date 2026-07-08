import { describe, expect, it } from "vitest";

import type { MemoryCandidate, MemoryLearningBudgetEvent } from "@shared/contracts";
import { calculateMemoryLearningMetrics } from "../src/main/services/memory-learning-metrics";

function createCandidate(input: Partial<MemoryCandidate> & Pick<MemoryCandidate, "id" | "status">): MemoryCandidate {
  return {
    id: input.id,
    type: "LongTermFactCandidate",
    status: input.status,
    title: input.title ?? `候选 ${input.id}`,
    body: input.body ?? "候选正文",
    confidence: input.confidence ?? 0.7,
    evidenceIds: input.evidenceIds ?? [],
    domain: input.domain ?? "workflow",
    scope: input.scope ?? { kind: "personal" },
    candidateKind: input.candidateKind ?? "remember",
    trustLevel: input.trustLevel ?? "low",
    riskLevel: input.riskLevel ?? "low",
    sourceIds: input.sourceIds ?? [],
    structuredPayloadJson: input.structuredPayloadJson,
    appliedTargetKind: input.appliedTargetKind,
    appliedTargetId: input.appliedTargetId,
    appliedAt: input.appliedAt,
    createdAt: input.createdAt ?? "2026-06-25T08:00:00.000Z",
    updatedAt: input.updatedAt ?? "2026-06-25T08:00:00.000Z",
  };
}

describe("memory learning metrics", () => {
  it("calculates candidate health and prompt budget percentiles", () => {
    const budgetEvents: MemoryLearningBudgetEvent[] = [
      { totalContextTokens: 1000, memorySectionTokens: 80, injectedMemoryCount: 2, cacheHit: true, source: "main_chat", createdAt: "2026-06-25T08:00:00.000Z" },
      { totalContextTokens: 2000, memorySectionTokens: 260, injectedMemoryCount: 4, cacheHit: false, source: "main_chat", createdAt: "2026-06-25T08:01:00.000Z" },
      { totalContextTokens: 4000, memorySectionTokens: 600, injectedMemoryCount: 5, cacheHit: true, source: "silicon_person_chat", siliconPersonId: "sp-1", createdAt: "2026-06-25T08:02:00.000Z" },
    ];

    const snapshot = calculateMemoryLearningMetrics({
      now: new Date("2026-06-25T10:00:00.000Z"),
      candidates: [
        createCandidate({ id: "candidate-pending", status: "pending", createdAt: "2026-06-25T07:00:00.000Z" }),
        createCandidate({ id: "candidate-applied", status: "applied", appliedAt: "2026-06-25T08:30:00.000Z" }),
        createCandidate({ id: "candidate-rejected", status: "rejected" }),
        createCandidate({ id: "candidate-quarantined", status: "quarantined" }),
        createCandidate({ id: "candidate-rolled-back", status: "rolled_back" }),
      ],
      budgetEvents,
    });

    expect(snapshot.candidateTotal).toBe(5);
    expect(snapshot.pendingBacklog).toBe(1);
    expect(snapshot.statusCounts.applied).toBe(1);
    expect(snapshot.adoptionRate).toBeCloseTo(0.2);
    expect(snapshot.quarantineRate).toBeCloseTo(0.2);
    expect(snapshot.rollbackRate).toBeCloseTo(0.2);
    expect(snapshot.averagePendingAgeHours).toBe(3);
    expect(snapshot.promptBudget.totalContextTokensP95).toBe(2000);
    expect(snapshot.promptBudget.memorySectionRatioP95).toBeCloseTo(0.13);
    expect(snapshot.promptBudget.promptCacheHitRate).toBeCloseTo(0.5);
    expect(snapshot.promptBudgetBySource.main_chat.totalContextTokensP95).toBe(2000);
    expect(snapshot.promptBudgetBySource.main_chat.memorySectionRatioP95).toBeCloseTo(0.13);
    expect(snapshot.promptBudgetBySource.silicon_person_chat.totalContextTokensP95).toBe(4000);
    expect(snapshot.promptBudgetBySource.silicon_person_chat.memorySectionRatioP95).toBeCloseTo(0.15);
  });
});
