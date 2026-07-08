import { describe, expect, it } from "vitest";

import type { MemoryCandidate } from "@shared/contracts";
import { createMemoryExportService } from "../src/main/services/memory-export-service";

function createCandidate(input: Partial<MemoryCandidate> & Pick<MemoryCandidate, "id" | "domain" | "status">): MemoryCandidate {
  return {
    id: input.id,
    type: "LongTermFactCandidate",
    status: input.status,
    title: input.title ?? "候选记忆",
    body: input.body ?? "候选正文",
    confidence: input.confidence ?? 0.72,
    evidenceIds: input.evidenceIds ?? [],
    domain: input.domain,
    scope: input.scope ?? { kind: "personal" },
    candidateKind: input.candidateKind ?? "remember",
    trustLevel: input.trustLevel ?? "low",
    riskLevel: input.riskLevel ?? "low",
    sourceIds: input.sourceIds ?? [],
    structuredPayloadJson: input.structuredPayloadJson,
    createdAt: input.createdAt ?? "2026-06-25T08:00:00.000Z",
    updatedAt: input.updatedAt ?? "2026-06-25T08:00:00.000Z",
  };
}

describe("memory export service", () => {
  it("exports a readable UTF-8 markdown archive filtered by domain and redacts secrets", async () => {
    const service = createMemoryExportService({
      now: () => new Date("2026-06-25T10:00:00.000Z"),
      listCandidates: async () => [
        createCandidate({
          id: "candidate-user",
          domain: "user",
          status: "applied",
          title: "用户偏好",
          body: "用户希望先讲结论。token=sk-1234567890abcdef1234567890abcdef",
          evidenceIds: ["evidence-1"],
        }),
        createCandidate({
          id: "candidate-project",
          domain: "project",
          status: "applied",
          title: "项目事实",
          body: "项目使用本地优先记忆。",
        }),
      ],
    });

    const archive = await service.exportMemoryArchive({ domain: "user" });

    expect(archive.fileName).toBe("myclaw-memory-user-2026-06-25.md");
    expect(archive.candidateCount).toBe(1);
    expect(archive.content).toContain("# MyClaw Memory Archive");
    expect(archive.content).toContain("用户偏好");
    expect(archive.content).toContain("[REDACTED_SECRET]");
    expect(archive.content).not.toContain("sk-1234567890abcdef");
    expect(archive.content).not.toContain("项目事实");
  });
});
