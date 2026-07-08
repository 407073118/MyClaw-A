import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";

import { createPersonalSkillDraftService } from "../src/main/services/personal-skill-draft-service";
import { loadSkillsFromDisk } from "../src/main/services/skill-loader";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "myclaw-skill-drafts-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("personal skill draft service", () => {
  test("creates disabled skill drafts outside the loadable skill root and archives them", async () => {
    const skillsDir = makeTempDir();
    const service = createPersonalSkillDraftService({ skillsDir });

    const draft = await service.createDraft({
      name: "计划审查流程",
      description: "把重复计划审查沉淀成个人技能草稿。",
      body: "先核对目标，再列风险，最后给测试清单。",
      sourceCandidateId: "candidate-skill",
    });

    expect(draft.enabled).toBe(false);
    expect(draft.archived).toBe(false);
    expect(draft.path).toContain(".drafts");
    expect(existsSync(join(draft.path, "SKILL.md"))).toBe(true);
    expect(readFileSync(join(draft.path, "SKILL.md"), "utf-8")).toContain("先核对目标");
    expect(loadSkillsFromDisk(skillsDir).map((skill) => skill.name)).not.toContain("计划审查流程");

    const archived = await service.archiveDraft(draft.id);

    expect(archived?.archived).toBe(true);
    expect(JSON.parse(readFileSync(join(draft.path, "draft.json"), "utf-8"))).toMatchObject({
      id: draft.id,
      archived: true,
      sourceCandidateId: "candidate-skill",
    });
  });
});
