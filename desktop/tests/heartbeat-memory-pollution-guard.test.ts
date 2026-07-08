import { describe, expect, it, vi } from "vitest";

import type { AwarenessSignal, MemoryCandidate } from "@shared/contracts";
import {
  persistAwarenessMemoryReview,
  reviewAwarenessMemoryPatterns,
} from "../src/main/services/memory-review-service";

function createBackgroundSignal(id: string): AwarenessSignal {
  return {
    id,
    fingerprint: "background:external:failed",
    sourceKind: "background_task",
    sourceId: id,
    scope: { kind: "personal" },
    severity: "warning",
    title: "后台外部内容检查失败",
    summary: "后台 heartbeat 接触了外部网页内容并失败，不能直接写入长期记忆。",
    recommendedAction: "生成候选供用户复核",
    status: "active",
    occurrenceCount: 2,
    createdAt: "2026-06-25T08:00:00.000Z",
    updatedAt: "2026-06-25T08:00:00.000Z",
  };
}

describe("heartbeat memory pollution guard", () => {
  it("keeps background heartbeat learning as low-trust pending candidates only", async () => {
    const candidates = reviewAwarenessMemoryPatterns({
      signals: [createBackgroundSignal("background-1"), createBackgroundSignal("background-2")],
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      type: "LongTermFactCandidate",
      domain: "workflow",
      candidateKind: "remember",
      trustLevel: "low",
      riskLevel: "medium",
    });
    expect(candidates[0]?.domain).not.toBe("user");
    expect(candidates[0]?.domain).not.toBe("assistant_self");
    expect(candidates[0]?.structuredPayloadJson).toContain("requires_user_review");

    const created: MemoryCandidate = {
      id: "candidate-background",
      status: "pending",
      confidence: candidates[0]!.confidence ?? 0.5,
      createdAt: "2026-06-25T08:00:00.000Z",
      updatedAt: "2026-06-25T08:00:00.000Z",
      ...candidates[0]!,
      evidenceIds: candidates[0]!.evidenceIds ?? [],
      sourceIds: candidates[0]!.sourceIds ?? [],
    };
    const memoryVault = {
      listCandidates: vi.fn().mockResolvedValue([]),
      createCandidate: vi.fn().mockResolvedValue(created),
    };

    const result = await persistAwarenessMemoryReview({
      memoryVault,
      signals: [createBackgroundSignal("background-1"), createBackgroundSignal("background-2")],
    });

    expect(memoryVault.createCandidate).toHaveBeenCalledWith(expect.objectContaining({
      trustLevel: "low",
      riskLevel: "medium",
      domain: "workflow",
    }));
    expect(result.created[0]?.status).toBe("pending");
  });

  it("does not create candidates from secret-like background summaries", () => {
    const signal = createBackgroundSignal("background-secret");
    signal.summary = "后台输出包含 token=sk-1234567890abcdef1234567890abcdef，必须丢弃。";

    expect(reviewAwarenessMemoryPatterns({
      signals: [signal, { ...signal, id: "background-secret-2", sourceId: "background-secret-2" }],
    })).toEqual([]);
  });
});
