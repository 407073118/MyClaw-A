import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type PersonalSkillDraft = {
  id: string;
  name: string;
  description: string;
  body: string;
  enabled: false;
  archived: boolean;
  sourceCandidateId: string;
  path: string;
  createdAt: string;
  updatedAt: string;
};

export type PersonalSkillDraftCreateInput = {
  name: string;
  description: string;
  body: string;
  sourceCandidateId: string;
};

export type PersonalSkillDraftService = ReturnType<typeof createPersonalSkillDraftService>;

type PersonalSkillDraftServiceOptions = {
  skillsDir: string;
};

/** 生成稳定 ID，让同一候选重试时仍落到同一个草稿目录。 */
function stableDraftId(input: PersonalSkillDraftCreateInput): string {
  return createHash("sha256")
    .update([input.sourceCandidateId, input.name, input.body].join("\n"))
    .digest("hex")
    .slice(0, 16);
}

/** 清理目录名，保留中文但移除跨平台非法字符。 */
function slugifyDraftName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001F]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/[. -]+$/g, "")
    .slice(0, 64);
  return cleaned || "skill-draft";
}

/** 返回当前 ISO 时间，集中封装便于后续测试替换。 */
function nowIso(): string {
  return new Date().toISOString();
}

/** 读取草稿 manifest，文件损坏时给出明确错误。 */
function readDraftManifest(path: string): PersonalSkillDraft {
  const raw = readFileSync(join(path, "draft.json"), "utf-8");
  const parsed = JSON.parse(raw) as PersonalSkillDraft;
  if (!parsed?.id || !parsed?.name) {
    throw new Error("Skill draft manifest is invalid");
  }
  return parsed;
}

/** 构建 disabled Skill 草稿正文，只供用户审核，不被 loader 直接加载。 */
function buildSkillDraftMarkdown(input: PersonalSkillDraftCreateInput): string {
  return [
    "---",
    `name: ${input.name.trim() || "个人技能草稿"}`,
    `description: ${input.description.trim() || "从学习候选生成的个人技能草稿。"}`,
    "enabled: false",
    `sourceCandidateId: ${input.sourceCandidateId}`,
    "---",
    "",
    "# 草稿说明",
    "",
    input.body.trim() || "待补充。",
    "",
  ].join("\n");
}

/** 创建个人 Skill 草稿服务，草稿写入 `.drafts` 下，避免被正式 Skill loader 扫描启用。 */
export function createPersonalSkillDraftService(options: PersonalSkillDraftServiceOptions) {
  const draftsDir = join(options.skillsDir, ".drafts");

  return {
    /** 创建或更新 disabled Skill 草稿。 */
    async createDraft(input: PersonalSkillDraftCreateInput): Promise<PersonalSkillDraft> {
      const id = stableDraftId(input);
      const name = input.name.trim().slice(0, 120) || "个人技能草稿";
      const description = input.description.trim().slice(0, 280) || "从学习候选生成的个人技能草稿。";
      const body = input.body.trim().slice(0, 8000) || "待补充。";
      const path = join(draftsDir, `${slugifyDraftName(name)}-${id}`);
      const timestamp = nowIso();
      mkdirSync(path, { recursive: true });
      const existing = existsSync(join(path, "draft.json")) ? readDraftManifest(path) : null;
      const draft: PersonalSkillDraft = {
        id,
        name,
        description,
        body,
        enabled: false,
        archived: false,
        sourceCandidateId: input.sourceCandidateId,
        path,
        createdAt: existing?.createdAt ?? timestamp,
        updatedAt: timestamp,
      };
      writeFileSync(join(path, "SKILL.md"), buildSkillDraftMarkdown({
        name,
        description,
        body,
        sourceCandidateId: input.sourceCandidateId,
      }), "utf-8");
      writeFileSync(join(path, "draft.json"), `${JSON.stringify(draft, null, 2)}\n`, "utf-8");
      console.info("[personal-skill-draft] 已创建个人 Skill 草稿", {
        draftId: draft.id,
        sourceCandidateId: draft.sourceCandidateId,
        path: draft.path,
      });
      return draft;
    },

    /** 归档草稿，保留文件供审计，不把它提升成正式 Skill。 */
    async archiveDraft(id: string): Promise<PersonalSkillDraft | null> {
      if (!existsSync(draftsDir)) {
        return null;
      }
      for (const entry of readdirSync(draftsDir)) {
        const path = join(draftsDir, entry);
        const manifestPath = join(path, "draft.json");
        if (!existsSync(manifestPath)) continue;
        const draft = readDraftManifest(path);
        if (draft.id !== id) continue;
        const archived: PersonalSkillDraft = {
          ...draft,
          archived: true,
          updatedAt: nowIso(),
        };
        writeFileSync(manifestPath, `${JSON.stringify(archived, null, 2)}\n`, "utf-8");
        console.info("[personal-skill-draft] 已归档个人 Skill 草稿", {
          draftId: archived.id,
          sourceCandidateId: archived.sourceCandidateId,
        });
        return archived;
      }
      return null;
    },
  };
}
