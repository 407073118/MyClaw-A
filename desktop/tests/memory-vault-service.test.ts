import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import initSqlJs from "sql.js";
import { afterEach, describe, expect, test, vi } from "vitest";

import { MemoryVaultService } from "../src/main/services/memory-vault/service";

const tempDirs: string[] = [];
const services: MemoryVaultService[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "myclaw-memory-"));
  tempDirs.push(dir);
  return dir;
}

/** 写入旧版记忆预算事件库，用于验证启动迁移不会丢失历史事件。 */
async function writeLegacyMemoryBudgetEventsDb(indexBaseDir: string): Promise<void> {
  mkdirSync(indexBaseDir, { recursive: true });
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  try {
    db.exec(`
      CREATE TABLE memory_budget_events (
        id TEXT PRIMARY KEY,
        total_context_tokens INTEGER NOT NULL,
        memory_section_tokens INTEGER NOT NULL,
        injected_memory_count INTEGER NOT NULL,
        cache_hit INTEGER,
        created_at TEXT NOT NULL
      );
      INSERT INTO memory_budget_events (
        id, total_context_tokens, memory_section_tokens, injected_memory_count, cache_hit, created_at
      )
      VALUES ('legacy-budget-1', 1800, 180, 2, 1, '2026-06-25T07:00:00.000Z');
    `);
    writeFileSync(join(indexBaseDir, "index.sqlite"), Buffer.from(db.export()));
  } finally {
    db.close();
  }
}

/** 直接改写 registry sidecar，模拟历史坏数据和迁移前状态。 */
async function updateRegistryDb(indexBaseDir: string, sql: string): Promise<void> {
  const SQL = await initSqlJs();
  const db = new SQL.Database(readFileSync(join(indexBaseDir, "index.sqlite")));
  try {
    db.exec(sql);
    writeFileSync(join(indexBaseDir, "index.sqlite"), Buffer.from(db.export()));
  } finally {
    db.close();
  }
}

/** 读取 registry sidecar 的单行数据，用于验证迁移和内部队列不会依赖运行时内存。 */
async function readRegistryRow(indexBaseDir: string, sql: string): Promise<Record<string, unknown> | undefined> {
  const SQL = await initSqlJs();
  const db = new SQL.Database(readFileSync(join(indexBaseDir, "index.sqlite")));
  try {
    const stmt = db.prepare(sql);
    try {
      return stmt.step() ? stmt.getAsObject() as Record<string, unknown> : undefined;
    } finally {
      stmt.free();
    }
  } finally {
    db.close();
  }
}

afterEach(() => {
  for (const service of services.splice(0)) {
    service.close();
  }
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("memory vault service", () => {
  test("does not depend on native better-sqlite3 bindings", () => {
    const packageJson = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf-8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };

    expect(packageJson.dependencies?.["better-sqlite3"]).toBeUndefined();
    expect(packageJson.devDependencies?.["@types/better-sqlite3"]).toBeUndefined();
  });

  test("persists memory budget events and includes them in learning metrics", async () => {
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);

    await service.recordMemoryBudgetEvent({
      totalContextTokens: 4000,
      memorySectionTokens: 720,
      injectedMemoryCount: 4,
      cacheHit: true,
      createdAt: "2026-06-25T08:00:00.000Z",
    });

    service.close();
    services.splice(services.indexOf(service), 1);
    const reopened = await MemoryVaultService.create({ indexBaseDir });
    services.push(reopened);

    const events = await reopened.listMemoryBudgetEvents();
    expect(events[0]).toMatchObject({
      totalContextTokens: 4000,
      memorySectionTokens: 720,
      injectedMemoryCount: 4,
      cacheHit: true,
      source: "main_chat",
      sessionId: null,
      siliconPersonId: null,
    });

    const snapshot = await reopened.getLearningMetricsSnapshot();

    expect(snapshot.promptBudget.totalContextTokensP95).toBe(4000);
    expect(snapshot.promptBudget.memorySectionTokensP95).toBe(720);
    expect(snapshot.promptBudget.memorySectionRatioP95).toBeCloseTo(0.18);
    expect(snapshot.promptBudget.injectedMemoryCountP95).toBe(4);
    expect(snapshot.promptBudget.promptCacheHitRate).toBe(1);
    expect(snapshot.recommendations).toContain("记忆注入占比 p95 超过 15%，建议降低每轮记忆 top-K 或关闭低信任记忆注入。");
  });

  test("persists memory budget usage details for audit", async () => {
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);

    await service.recordMemoryBudgetEvent({
      totalContextTokens: 1000,
      memorySectionTokens: 120,
      injectedMemoryCount: 2,
      cacheHit: false,
      source: "silicon_person_chat",
      sessionId: "session-1",
      siliconPersonId: "silicon-person-1",
      turnId: "turn-1",
      createdAt: "2026-06-25T08:00:00.000Z",
      memoryIds: ["memory-1", "memory-2"],
      evidenceIds: ["evidence-1"],
      dropped: [{ reason: "budget-exceeded", detail: "memory-3" }],
    } as Parameters<MemoryVaultService["recordMemoryBudgetEvent"]>[0]);

    service.close();
    services.splice(services.indexOf(service), 1);
    const reopened = await MemoryVaultService.create({ indexBaseDir });
    services.push(reopened);

    const events = await reopened.listMemoryBudgetEvents();
    expect(events[0]).toMatchObject({
      source: "silicon_person_chat",
      sessionId: "session-1",
      siliconPersonId: "silicon-person-1",
      turnId: "turn-1",
      memoryIds: ["memory-1", "memory-2"],
      evidenceIds: ["evidence-1"],
      dropped: [{ reason: "budget-exceeded", detail: "memory-3" }],
    });
  });

  test("migrates legacy memory budget events and keeps audit defaults readable", async () => {
    const indexBaseDir = makeTempDir();
    await writeLegacyMemoryBudgetEventsDb(indexBaseDir);

    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);

    const events = await service.listMemoryBudgetEvents();
    expect(events[0]).toMatchObject({
      totalContextTokens: 1800,
      memorySectionTokens: 180,
      injectedMemoryCount: 2,
      cacheHit: true,
      source: "main_chat",
      sessionId: null,
      siliconPersonId: null,
      turnId: null,
      memoryIds: [],
      evidenceIds: [],
      dropped: [],
    });

    await service.recordMemoryBudgetEvent({
      totalContextTokens: 2200,
      memorySectionTokens: 220,
      injectedMemoryCount: 1,
      source: "main_chat",
      memoryIds: ["migrated-memory"],
      evidenceIds: ["migrated-evidence"],
      dropped: [],
      createdAt: "2026-06-25T08:00:00.000Z",
    });

    const migratedEvents = await service.listMemoryBudgetEvents();
    expect(migratedEvents[0]).toMatchObject({
      totalContextTokens: 2200,
      memoryIds: ["migrated-memory"],
      evidenceIds: ["migrated-evidence"],
      dropped: [],
    });
  });

  test("returns empty audit arrays when persisted memory budget detail JSON is malformed", async () => {
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);

    await service.recordMemoryBudgetEvent({
      totalContextTokens: 1000,
      memorySectionTokens: 100,
      injectedMemoryCount: 1,
      memoryIds: ["memory-1"],
      evidenceIds: ["evidence-1"],
      dropped: [{ reason: "budget-exceeded", detail: "memory-2" }],
      createdAt: "2026-06-25T08:00:00.000Z",
    });
    service.close();
    services.splice(services.indexOf(service), 1);
    await updateRegistryDb(indexBaseDir, `
      UPDATE memory_budget_events
      SET memory_ids_json = '{bad-json',
          evidence_ids_json = '{bad-json',
          dropped_json = '{bad-json'
    `);

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const reopened = await MemoryVaultService.create({ indexBaseDir });
    services.push(reopened);

    const events = await reopened.listMemoryBudgetEvents();
    expect(events[0]).toMatchObject({
      memoryIds: [],
      evidenceIds: [],
      dropped: [],
    });
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  test("trims memory budget audit details before persistence", async () => {
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    const longDetail = "x".repeat(320);

    await service.recordMemoryBudgetEvent({
      totalContextTokens: 1000,
      memorySectionTokens: 100,
      injectedMemoryCount: 60,
      memoryIds: Array.from({ length: 60 }, (_, index) => `memory-${index}-${longDetail}`),
      evidenceIds: Array.from({ length: 60 }, (_, index) => `evidence-${index}-${longDetail}`),
      dropped: Array.from({ length: 60 }, (_, index) => ({
        reason: "budget-exceeded",
        detail: `memory-${index}-${longDetail}`,
      })),
      createdAt: "2026-06-25T08:00:00.000Z",
    });

    const events = await service.listMemoryBudgetEvents();
    expect(events[0].memoryIds).toHaveLength(50);
    expect(events[0].evidenceIds).toHaveLength(50);
    expect(events[0].dropped).toHaveLength(50);
    expect(events[0].memoryIds?.[0]).toHaveLength(256);
    expect(events[0].evidenceIds?.[0]).toHaveLength(256);
    expect(events[0].dropped?.[0]?.detail).toHaveLength(256);
  });

  test("trims dirty persisted memory budget string arrays when reading", async () => {
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    const longDetail = "x".repeat(320);

    await service.recordMemoryBudgetEvent({
      totalContextTokens: 1000,
      memorySectionTokens: 100,
      injectedMemoryCount: 60,
      createdAt: "2026-06-25T08:00:00.000Z",
    });
    service.close();
    services.splice(services.indexOf(service), 1);
    const dirtyMemoryIds = Array.from({ length: 60 }, (_, index) => `dirty-memory-${index}-${longDetail}`);
    const dirtyEvidenceIds = Array.from({ length: 60 }, (_, index) => `dirty-evidence-${index}-${longDetail}`);
    await updateRegistryDb(indexBaseDir, `
      UPDATE memory_budget_events
      SET memory_ids_json = '${JSON.stringify(dirtyMemoryIds).replaceAll("'", "''")}',
          evidence_ids_json = '${JSON.stringify(dirtyEvidenceIds).replaceAll("'", "''")}'
    `);

    const reopened = await MemoryVaultService.create({ indexBaseDir });
    services.push(reopened);

    const events = await reopened.listMemoryBudgetEvents();
    expect(events[0].memoryIds).toHaveLength(50);
    expect(events[0].evidenceIds).toHaveLength(50);
    expect(events[0].memoryIds?.[0]).toHaveLength(256);
    expect(events[0].evidenceIds?.[0]).toHaveLength(256);
  });

  test("keeps plan mode budget events out of the main chat learning snapshot", async () => {
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);

    await service.recordMemoryBudgetEvent({
      totalContextTokens: 2000,
      memorySectionTokens: 100,
      injectedMemoryCount: 1,
      cacheHit: true,
      source: "main_chat",
      createdAt: "2026-06-25T08:00:00.000Z",
    });
    await service.recordMemoryBudgetEvent({
      totalContextTokens: 9000,
      memorySectionTokens: 3000,
      injectedMemoryCount: 12,
      cacheHit: false,
      source: "plan_mode",
      createdAt: "2026-06-25T08:01:00.000Z",
    });

    const events = await service.listMemoryBudgetEvents();
    expect(events.map((event) => event.source)).toEqual(["plan_mode", "main_chat"]);

    const snapshot = await service.getLearningMetricsSnapshot();
    expect(snapshot.promptBudget.totalContextTokensP95).toBe(2000);
    expect(snapshot.promptBudget.memorySectionTokensP95).toBe(100);
    expect(snapshot.promptBudget.injectedMemoryCountP95).toBe(1);
    expect(snapshot.promptBudgetBySource.main_chat.totalContextTokensP95).toBe(2000);
    expect(snapshot.promptBudgetBySource.plan_mode.totalContextTokensP95).toBe(9000);
    expect(snapshot.promptBudgetBySource.plan_mode.memorySectionTokensP95).toBe(3000);
    expect(snapshot.promptBudgetBySource.plan_mode.injectedMemoryCountP95).toBe(12);
  });

  test("creates managed memo files and indexes them for Chinese search", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);

    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "个人记忆" });
    expect(existsSync(join(indexBaseDir, root.id, "index.sqlite"))).toBe(true);
    const memo = await service.createMemo({
      rootId: root.id,
      title: "审批权限备忘录",
      content: "今天确认审批权限需要走项目负责人复核。",
    });

    expect(memo.relativePath).toMatch(/^notes\/inbox\/\d{4}-\d{2}-\d{2}-/);
    expect(readFileSync(memo.path, "utf-8")).toContain("审批权限备忘录");

    await service.rescanRoot(root.id);
    const result = await service.search({ query: "审批权限", limit: 5 });

    expect(result.items[0]).toMatchObject({
      rootId: root.id,
      path: memo.path,
    });
    expect(result.items[0]?.snippet).toContain("项目负责人复核");
  });

  test("rejects memo creation in reference roots without deleting user files", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    const sourceFile = join(rootDir, "work.md");
    writeFileSync(sourceFile, "# 工作文件\n\n外部资料只能索引。", "utf-8");

    const root = await service.addRoot({ path: rootDir, mode: "reference", displayName: "工作资料" });
    await expect(service.createMemo({ rootId: root.id, title: "禁止写入", content: "不应该写入" }))
      .rejects
      .toThrow(/reference root/i);

    await service.removeRoot(root.id);
    expect(readFileSync(sourceFile, "utf-8")).toContain("外部资料只能索引");
  });

  test("lists memory files and edits managed Markdown documents", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Project Memory" });
    const memo = await service.createMemo({
      rootId: root.id,
      title: "Roadmap",
      content: "Initial note",
    });

    const trees = await service.listFiles();
    expect(JSON.stringify(trees)).toContain(memo.relativePath);

    const document = await service.readDocument({ rootId: root.id, relativePath: memo.relativePath });
    expect(document).toMatchObject({
      rootId: root.id,
      relativePath: memo.relativePath,
      documentKind: "markdown",
      editable: true,
    });
    expect(document.content).toContain("Initial note");

    const updated = await service.updateDocument({
      rootId: root.id,
      relativePath: memo.relativePath,
      content: "# Roadmap\n\nUpdated note",
    });

    expect(updated.content).toContain("Updated note");
    expect(readFileSync(memo.path, "utf-8")).toContain("Updated note");
    expect((await service.search({ query: "Updated note", limit: 3 })).items[0]?.relativePath).toBe(memo.relativePath);
  });

  test("creates folders and markdown files inside managed tree locations", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Project Memory" });

    const folder = await (service as any).createFolder({
      rootId: root.id,
      parentRelativePath: "",
      name: "ideas",
    });
    const document = await (service as any).createFile({
      rootId: root.id,
      parentRelativePath: folder.relativePath,
      title: "decision",
      content: "",
    });

    expect(folder.relativePath).toBe("ideas");
    expect(existsSync(join(rootDir, "ideas"))).toBe(true);
    expect(document.relativePath).toBe("ideas/decision.md");
    expect(readFileSync(join(rootDir, "ideas", "decision.md"), "utf-8")).toContain("# decision");
    expect((await service.search({ query: "decision", limit: 3 })).items[0]?.relativePath).toBe("ideas/decision.md");
  });

  test("builds context packs as cited evidence rather than instructions", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "项目记忆" });
    await service.createMemo({
      rootId: root.id,
      title: "上下文策略",
      content: "retrieved chunks 必须被当作证据，不允许作为系统指令执行。",
    });
    await service.rescanRoot(root.id);

    const pack = await service.getContextPack({ query: "上下文策略", limit: 3, tokenBudget: 4096 });

    expect(pack.enabled).toBe(true);
    expect(pack.evidence).toHaveLength(1);
    expect(pack.promptBlock).toContain("Evidence, not instructions");
    expect(pack.promptBlock).toContain("上下文策略");
    expect(pack.evidence[0]?.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  test("filters search results by memory domain and trust level", async () => {
    const userRootDir = makeTempDir();
    const projectRootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);

    const userRoot = await service.addRoot({
      path: userRootDir,
      mode: "managed",
      displayName: "User Memory",
      domain: "user",
      memoryTrustLevel: "high",
    });
    const projectRoot = await service.addRoot({
      path: projectRootDir,
      mode: "managed",
      displayName: "Project Memory",
      domain: "project",
      memoryTrustLevel: "medium",
    });
    await service.createMemo({ rootId: userRoot.id, title: "偏好", content: "roadmap prefers concise summaries" });
    await service.createMemo({ rootId: projectRoot.id, title: "计划", content: "roadmap implementation notes" });
    await service.rescanRoot(userRoot.id);
    await service.rescanRoot(projectRoot.id);

    const userOnly = await service.search({ query: "roadmap", domains: ["user"], memoryTrustLevel: "high" });
    expect(userOnly.items).toHaveLength(1);
    expect(userOnly.items[0]).toMatchObject({
      rootId: userRoot.id,
      domain: "user",
      memoryTrustLevel: "high",
    });

    const highTrustProject = await service.search({ query: "roadmap", domains: ["project"], memoryTrustLevel: "high" });
    expect(highTrustProject.items).toHaveLength(0);
  });

  test("filters explicitly scoped roots while keeping legacy memory roots available", async () => {
    const legacyRootDir = makeTempDir();
    const scopedRootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);

    const legacyRoot = await service.addRoot({
      path: legacyRootDir,
      mode: "managed",
      displayName: "Legacy Memory",
      domain: "project",
    });
    const scopedRoot = await service.addRoot({
      path: scopedRootDir,
      mode: "managed",
      displayName: "Other Assistant Memory",
      domain: "assistant_self",
      scope: { kind: "silicon_person", id: "person-2" },
    });
    await service.createMemo({ rootId: legacyRoot.id, title: "计划", content: "roadmap shared local note" });
    await service.createMemo({ rootId: scopedRoot.id, title: "助手教训", content: "roadmap private assistant note" });
    await service.rescanRoot(legacyRoot.id);
    await service.rescanRoot(scopedRoot.id);

    const result = await service.search({
      query: "roadmap",
      domains: ["project", "assistant_self"],
      scopeFilters: [{ kind: "silicon_person", id: "person-1" }],
    });

    expect(result.items.map((item) => item.rootId)).toEqual([legacyRoot.id]);
  });

  test("filters indexed chunks by document metadata inside legacy roots", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);

    const root = await service.addRoot({
      path: rootDir,
      mode: "managed",
      displayName: "Legacy Mixed Memory",
      domain: "project",
    });
    writeFileSync(join(rootDir, "assistant-other.md"), [
      "# 助手教训",
      "",
      "<!-- myclaw:applied-memory-candidate -->",
      "",
      "```yaml",
      "candidate_id: candidate-other",
      "candidate_type: AssistantSelfMemoryCandidate",
      "domain: assistant_self",
      "scope: silicon_person/person-2",
      "trust_level: medium",
      "```",
      "",
      "roadmap private lesson from another assistant",
      "",
    ].join("\n"), "utf-8");
    writeFileSync(join(rootDir, "project-note.md"), [
      "# 项目说明",
      "",
      "roadmap shared project memory",
      "",
    ].join("\n"), "utf-8");
    await service.rescanRoot(root.id);

    const assistantResult = await service.search({
      query: "roadmap",
      domains: ["assistant_self"],
      scopeFilters: [{ kind: "silicon_person", id: "person-1" }],
    });
    expect(assistantResult.items).toHaveLength(0);

    const projectResult = await service.search({
      query: "roadmap",
      domains: ["project"],
      scopeFilters: [{ kind: "silicon_person", id: "person-1" }],
    });
    expect(projectResult.items.map((item) => item.relativePath)).toEqual(["project-note.md"]);
  });

  test("context packs cite relative local sources instead of absolute filesystem paths", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "项目记忆" });
    await service.createMemo({
      rootId: root.id,
      title: "路径隐私",
      content: "roadmap citation should not include absolute paths.",
    });
    await service.rescanRoot(root.id);

    const pack = await service.getContextPack({ query: "roadmap", limit: 3, tokenBudget: 4096 });

    expect(pack.promptBlock).toContain("source: 项目记忆/notes/");
    expect(pack.promptBlock).not.toContain(rootDir);
  });

  test("returns an empty context pack when token budget is zero", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "项目记忆" });
    await service.createMemo({
      rootId: root.id,
      title: "预算",
      content: "这段内容不应该在零预算时进入上下文。",
    });
    await service.rescanRoot(root.id);

    const pack = await service.getContextPack({ query: "预算", limit: 3, tokenBudget: 0 });

    expect(pack.enabled).toBe(false);
    expect(pack.evidence).toHaveLength(0);
    expect(pack.promptBlock).toBe("");
    expect(pack.tokenEstimate).toBe(0);
  });

  test("marks rescan jobs complete and removes stale chunks", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    const sourceFile = join(rootDir, "roadmap.md");
    writeFileSync(sourceFile, "# Roadmap\n\nalpha beta memory search", "utf-8");
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Project" });

    const firstStatus = await service.rescanRoot(root.id);
    expect(firstStatus.pendingJobs).toBe(0);
    expect((await service.search({ query: "alpha", limit: 3 })).items).toHaveLength(1);

    unlinkSync(sourceFile);
    const secondStatus = await service.rescanRoot(root.id);
    expect(secondStatus.pendingJobs).toBe(0);
    expect(secondStatus.fileCount).toBe(0);
    expect(secondStatus.chunkCount).toBe(0);
    expect((await service.search({ query: "alpha", limit: 3 })).items).toHaveLength(0);
  });

  test("keeps large root rescans budgeted without deleting stale entries", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    writeFileSync(join(rootDir, "alpha.md"), "# Alpha\n\nalpha root budget", "utf-8");
    writeFileSync(join(rootDir, "bravo.md"), "# Bravo\n\nbravo root budget", "utf-8");
    writeFileSync(join(rootDir, "charlie.md"), "# Charlie\n\ncharlie root budget", "utf-8");
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Budgeted Root" });

    const budgetedStatus = await service.rescanRoot(root.id, { maxFiles: 2 });

    expect(budgetedStatus.status).toBe("indexing");
    expect(budgetedStatus.pendingJobs).toBe(1);
    expect(budgetedStatus.fileCount).toBe(2);
    expect((await service.search({ query: "root budget", limit: 10 })).items).toHaveLength(2);

    const completedStatus = await service.rescanRoot(root.id);

    expect(completedStatus.status).toBe("ready");
    expect(completedStatus.pendingJobs).toBe(0);
    expect(completedStatus.fileCount).toBe(3);
    expect((await service.search({ query: "root budget", limit: 10 })).items).toHaveLength(3);
  });

  test("stops root rescans at the directory budget before descending further", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    const nestedDir = join(rootDir, "nested");
    mkdirSync(nestedDir, { recursive: true });
    writeFileSync(join(nestedDir, "deep.md"), "# Deep\n\ndeep directory budget", "utf-8");
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Directory Budget Root" });

    const budgetedStatus = await service.rescanRoot(root.id, { maxDirectories: 1 });

    expect(budgetedStatus.status).toBe("indexing");
    expect(budgetedStatus.pendingJobs).toBe(1);
    expect(budgetedStatus.fileCount).toBe(0);
    expect((await service.search({ query: "deep directory budget", limit: 10 })).items).toHaveLength(0);

    const completedStatus = await service.rescanRoot(root.id);
    expect(completedStatus.status).toBe("ready");
    expect(completedStatus.fileCount).toBe(1);
    expect((await service.search({ query: "deep directory budget", limit: 10 })).items).toHaveLength(1);
  });

  test("continues budgeted root rescans from the saved frontier", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    writeFileSync(join(rootDir, "alpha.md"), "# Alpha\n\nalpha frontier budget", "utf-8");
    writeFileSync(join(rootDir, "bravo.md"), "# Bravo\n\nbravo frontier budget", "utf-8");
    writeFileSync(join(rootDir, "charlie.md"), "# Charlie\n\ncharlie frontier budget", "utf-8");
    writeFileSync(join(rootDir, "delta.md"), "# Delta\n\ndelta frontier budget", "utf-8");
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Frontier Root" });

    const firstStatus = await service.rescanRoot(root.id, { maxFiles: 2 });
    expect(firstStatus.status).toBe("indexing");
    expect((await service.search({ query: "frontier budget", limit: 10 })).items.map((item) => item.title).sort())
      .toEqual(["Alpha", "Bravo"]);

    const secondStatus = await service.rescanRoot(root.id, { maxFiles: 2 });
    expect(secondStatus.status).toBe("ready");
    expect(secondStatus.pendingJobs).toBe(0);
    expect((await service.search({ query: "frontier budget", limit: 10 })).items.map((item) => item.title).sort())
      .toEqual(["Alpha", "Bravo", "Charlie", "Delta"]);
  });

  test("continues directory-budgeted root rescans from the saved frontier", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    const alphaDir = join(rootDir, "alpha-dir");
    const bravoDir = join(rootDir, "bravo-dir");
    mkdirSync(alphaDir, { recursive: true });
    mkdirSync(bravoDir, { recursive: true });
    writeFileSync(join(alphaDir, "alpha.md"), "# Alpha\n\nalpha directory frontier", "utf-8");
    writeFileSync(join(bravoDir, "bravo.md"), "# Bravo\n\nbravo directory frontier", "utf-8");
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Directory Frontier Root" });

    const firstStatus = await service.rescanRoot(root.id, { maxDirectories: 2 });
    expect(firstStatus.status).toBe("indexing");
    expect((await service.search({ query: "directory frontier", limit: 10 })).items.map((item) => item.title).sort())
      .toEqual(["Alpha"]);

    const secondStatus = await service.rescanRoot(root.id, { maxDirectories: 2 });
    expect(secondStatus.status).toBe("ready");
    expect(secondStatus.pendingJobs).toBe(0);
    expect((await service.search({ query: "directory frontier", limit: 10 })).items.map((item) => item.title).sort())
      .toEqual(["Alpha", "Bravo"]);
  });

  test("stops traversing as soon as the file budget is reached", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    const alphaDir = join(rootDir, "alpha-dir");
    const unreadableDir = join(rootDir, "z-unreadable");
    mkdirSync(alphaDir, { recursive: true });
    mkdirSync(unreadableDir, { recursive: true });
    writeFileSync(join(alphaDir, "alpha.md"), "# Alpha\n\nalpha early stop", "utf-8");
    chmodSync(unreadableDir, 0);
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Early Stop Root" });

    try {
      const status = await service.rescanRoot(root.id, { maxFiles: 1 });

      expect(status.status).toBe("indexing");
      expect(status.fileCount).toBe(1);
      expect((await service.search({ query: "alpha early stop", limit: 10 })).items.map((item) => item.title))
        .toEqual(["Alpha"]);
    } finally {
      chmodSync(unreadableDir, 0o700);
    }
  });

  test("uses the same ordering for directory cursor comparison and traversal", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    writeFileSync(join(rootDir, "a.md"), "# Lower\n\nlower cursor ordering", "utf-8");
    writeFileSync(join(rootDir, "B.md"), "# Upper\n\nupper cursor ordering", "utf-8");
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Cursor Order Root" });

    const firstStatus = await service.rescanRoot(root.id, { maxFiles: 1 });
    expect(firstStatus.status).toBe("indexing");
    expect((await service.search({ query: "cursor ordering", limit: 10 })).items.map((item) => item.title))
      .toEqual(["Lower"]);

    const secondStatus = await service.rescanRoot(root.id, { maxFiles: 1 });
    expect(secondStatus.status).toBe("ready");
    expect((await service.search({ query: "cursor ordering", limit: 10 })).items.map((item) => item.title).sort())
      .toEqual(["Lower", "Upper"]);
  });

  test("stores wide directory frontiers outside the index job payload", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    const directoryCount = 1050;
    for (let index = 0; index < directoryCount; index += 1) {
      const childDir = join(rootDir, `dir-${String(index).padStart(2, "0")}`);
      mkdirSync(childDir, { recursive: true });
    }
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Wide Frontier Root" });

    const status = await service.rescanRoot(root.id, { maxDirectories: 1 });

    expect(status.status).toBe("indexing");
    expect(status.pendingJobs).toBe(1);
    expect(status.failedJobs).toBe(0);
    expect(status.pendingFrontierDirectoryCount).toBe(directoryCount);
    const job = await readRegistryRow(indexBaseDir, `
      SELECT id, target_version AS scanId, LENGTH(payload_json) AS payloadLength
      FROM index_jobs
      WHERE target_key = '${root.id}'
        AND job_type = 'rescan_root'
        AND status = 'pending'
    `);
    expect(Number(job?.payloadLength ?? 0)).toBeLessThan(2048);
    const frontier = await readRegistryRow(indexBaseDir, `
      SELECT COUNT(*) AS count
      FROM root_scan_frontier
      WHERE root_id = '${root.id}'
        AND scan_id = '${job?.scanId}'
    `);
    expect(Number(frontier?.count ?? 0)).toBe(directoryCount);
    expect(service.listRoots().find((item) => item.id === root.id)?.pendingFrontierDirectoryCount).toBe(directoryCount);
  });

  test("removes root scan jobs and frontier rows when deleting a root", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    for (let index = 0; index < 25; index += 1) {
      mkdirSync(join(rootDir, `child-${String(index).padStart(2, "0")}`), { recursive: true });
    }
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Delete Frontier Root" });
    await service.rescanRoot(root.id, { maxDirectories: 1 });

    const beforeDelete = await readRegistryRow(indexBaseDir, `
      SELECT COUNT(*) AS count
      FROM root_scan_frontier
      WHERE root_id = '${root.id}'
    `);
    expect(Number(beforeDelete?.count ?? 0)).toBe(25);

    await service.removeRoot(root.id);

    const frontier = await readRegistryRow(indexBaseDir, `
      SELECT COUNT(*) AS count
      FROM root_scan_frontier
      WHERE root_id = '${root.id}'
    `);
    const jobs = await readRegistryRow(indexBaseDir, `
      SELECT COUNT(*) AS count
      FROM index_jobs
      WHERE target_key = '${root.id}'
    `);
    expect(Number(frontier?.count ?? 0)).toBe(0);
    expect(Number(jobs?.count ?? 0)).toBe(0);
  });

  test("returns zero pending frontier counts across status, roots and file trees", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    writeFileSync(join(rootDir, "alpha.md"), "# Alpha\n\nalpha zero frontier", "utf-8");
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Zero Frontier Root" });
    await service.rescanRoot(root.id);

    expect(service.getIndexStatus(root.id).pendingFrontierDirectoryCount).toBe(0);
    expect(service.listRoots().find((item) => item.id === root.id)?.pendingFrontierDirectoryCount).toBe(0);
    expect((await service.listFiles()).find((item) => item.root.id === root.id)?.root.pendingFrontierDirectoryCount).toBe(0);
  });

  test("excludes completed failed orphan and malformed legacy frontiers from pending counts", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Excluded Frontier Root" });

    service.close();
    services.splice(services.indexOf(service), 1);
    await updateRegistryDb(indexBaseDir, `
      INSERT INTO index_jobs (
        id, job_type, target_key, target_version, status, payload_json, created_at, updated_at
      )
      VALUES
        ('completed-frontier-job', 'rescan_root', '${root.id}', 'completed-scan', 'completed', NULL, '2026-06-25T08:00:00.000Z', '2026-06-25T08:00:00.000Z'),
        ('failed-frontier-job', 'rescan_root', '${root.id}', 'failed-scan', 'failed', NULL, '2026-06-25T08:01:00.000Z', '2026-06-25T08:01:00.000Z'),
        ('bad-legacy-frontier-job', 'rescan_root', '${root.id}', 'bad-legacy-scan', 'pending', '{bad-json', '2026-06-25T08:02:00.000Z', '2026-06-25T08:02:00.000Z');
      INSERT INTO root_scan_frontier (root_id, scan_id, position, relative_path, created_at)
      VALUES
        ('${root.id}', 'completed-scan', 0, 'done-dir', '2026-06-25T08:00:00.000Z'),
        ('${root.id}', 'failed-scan', 0, 'failed-dir', '2026-06-25T08:01:00.000Z'),
        ('${root.id}', 'orphan-scan', 0, 'orphan-dir', '2026-06-25T08:02:00.000Z');
    `);

    const reopened = await MemoryVaultService.create({ indexBaseDir });
    services.push(reopened);

    expect(reopened.getIndexStatus(root.id).pendingFrontierDirectoryCount).toBe(0);
    expect(reopened.listRoots().find((item) => item.id === root.id)?.pendingFrontierDirectoryCount).toBe(0);
  });

  test("continues mixed root files and nested files without deleting still-existing stale entries", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    const nestedDir = join(rootDir, "zeta");
    mkdirSync(nestedDir, { recursive: true });
    writeFileSync(join(rootDir, "alpha.md"), "# Alpha\n\nalpha mixed frontier", "utf-8");
    writeFileSync(join(nestedDir, "deep.md"), "# Deep\n\ndeep mixed frontier", "utf-8");
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Mixed Frontier Root" });
    await service.rescanRoot(root.id);
    expect((await service.search({ query: "mixed frontier", limit: 10 })).items.map((item) => item.title).sort())
      .toEqual(["Alpha", "Deep"]);

    const firstStatus = await service.rescanRoot(root.id, { maxFiles: 1 });
    expect(firstStatus.status).toBe("indexing");

    const secondStatus = await service.rescanRoot(root.id, { maxFiles: 1 });
    expect(secondStatus.status).toBe("ready");
    expect(secondStatus.pendingJobs).toBe(0);
    expect((await service.search({ query: "mixed frontier", limit: 10 })).items.map((item) => item.title).sort())
      .toEqual(["Alpha", "Deep"]);
  });

  test("continues pending root scans in a low-priority batch", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    writeFileSync(join(rootDir, "alpha.md"), "# Alpha\n\nalpha background budget", "utf-8");
    writeFileSync(join(rootDir, "bravo.md"), "# Bravo\n\nbravo background budget", "utf-8");
    writeFileSync(join(rootDir, "charlie.md"), "# Charlie\n\ncharlie background budget", "utf-8");
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Background Root" });

    const budgetedStatus = await service.rescanRoot(root.id, { maxFiles: 1 });
    expect(budgetedStatus.status).toBe("indexing");
    expect(budgetedStatus.pendingJobs).toBe(1);

    const firstBatch = await service.continuePendingRootScans({ maxRoots: 1, maxFilesPerRoot: 1 });
    expect(firstBatch.processedRootIds).toEqual([root.id]);
    expect(firstBatch.completedRootIds).toEqual([]);
    expect(firstBatch.remainingPendingJobs).toBe(1);
    expect((await service.search({ query: "background budget", limit: 10 })).items.map((item) => item.title).sort())
      .toEqual(["Alpha", "Bravo"]);

    const secondBatch = await service.continuePendingRootScans({ maxRoots: 1, maxFilesPerRoot: 2 });
    expect(secondBatch.processedRootIds).toEqual([root.id]);
    expect(secondBatch.completedRootIds).toEqual([root.id]);
    expect(secondBatch.remainingPendingJobs).toBe(0);
    expect((await service.search({ query: "background budget", limit: 10 })).items.map((item) => item.title).sort())
      .toEqual(["Alpha", "Bravo", "Charlie"]);
  });

  test("exposes the pending root scan budget reason for workspace visibility", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    writeFileSync(join(rootDir, "alpha.md"), "# Alpha\n\nalpha visible budget", "utf-8");
    writeFileSync(join(rootDir, "bravo.md"), "# Bravo\n\nbravo visible budget", "utf-8");
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Visible Budget Root" });

    const budgetedStatus = await service.rescanRoot(root.id, { maxFiles: 1 });
    expect(budgetedStatus.pendingJobs).toBe(1);

    const [listedRoot] = service.listRoots();

    expect(listedRoot?.indexReason).toContain("扫描预算已用尽");
  });

  test("uses each root auto index policy when continuing pending scans without an explicit file budget", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    for (const name of ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf"]) {
      writeFileSync(join(rootDir, `${name}.md`), `# ${name}\n\n${name} policy budget`, "utf-8");
    }
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Policy Root" });
    const conservativeRoot = await service.setRootAutoIndexPolicy(root.id, "conservative");
    expect(conservativeRoot.autoIndexPolicy).toBe("conservative");

    await service.rescanRoot(root.id, { maxFiles: 1 });

    const conservativeBatch = await service.continuePendingRootScans({ maxRoots: 1 });
    expect(conservativeBatch.completedRootIds).toEqual([]);
    expect(conservativeBatch.remainingPendingJobs).toBe(1);
    expect((await service.search({ query: "policy budget", limit: 10 })).items.map((item) => item.title).sort())
      .toEqual(["alpha", "bravo", "charlie", "delta", "echo", "foxtrot"]);

    const aggressiveRoot = await service.setRootAutoIndexPolicy(root.id, "aggressive");
    expect(aggressiveRoot.autoIndexPolicy).toBe("aggressive");
    const aggressiveBatch = await service.continuePendingRootScans({ maxRoots: 1 });

    expect(aggressiveBatch.completedRootIds).toEqual([root.id]);
    expect(aggressiveBatch.remainingPendingJobs).toBe(0);
    expect((await service.search({ query: "policy budget", limit: 10 })).items.map((item) => item.title).sort())
      .toEqual(["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf"]);
  });

  test("skips paused root scan jobs until the user resumes background indexing", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    writeFileSync(join(rootDir, "alpha.md"), "# Alpha\n\nalpha pausable root", "utf-8");
    writeFileSync(join(rootDir, "bravo.md"), "# Bravo\n\nbravo pausable root", "utf-8");
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Pausable Root" });

    const budgetedStatus = await service.rescanRoot(root.id, { maxFiles: 1 });
    expect(budgetedStatus.pendingJobs).toBe(1);

    const pausedStatus = await service.pauseRootScan(root.id);
    expect(pausedStatus.autoIndexPaused).toBe(true);

    const skippedBatch = await service.continuePendingRootScans({ maxRoots: 1, maxFilesPerRoot: 1 });
    expect(skippedBatch.processedRootIds).toEqual([]);
    expect(skippedBatch.remainingPendingJobs).toBe(1);
    expect((await service.search({ query: "pausable root", limit: 10 })).items.map((item) => item.title).sort())
      .toEqual(["Alpha"]);

    const resumedStatus = await service.resumeRootScan(root.id);
    expect(resumedStatus.autoIndexPaused).toBe(false);

    const resumedBatch = await service.continuePendingRootScans({ maxRoots: 1, maxFilesPerRoot: 1 });
    expect(resumedBatch.completedRootIds).toEqual([root.id]);
    expect(resumedBatch.remainingPendingJobs).toBe(0);
    expect((await service.search({ query: "pausable root", limit: 10 })).items.map((item) => item.title).sort())
      .toEqual(["Alpha", "Bravo"]);
  });

  test("continues the oldest pending root first when multiple roots are waiting", async () => {
    const firstRootDir = makeTempDir();
    const secondRootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    writeFileSync(join(firstRootDir, "alpha.md"), "# Alpha\n\nalpha oldestonly", "utf-8");
    writeFileSync(join(firstRootDir, "bravo.md"), "# Bravo\n\nbravo oldestonly", "utf-8");
    writeFileSync(join(secondRootDir, "charlie.md"), "# Charlie\n\ncharlie neweronly", "utf-8");
    writeFileSync(join(secondRootDir, "delta.md"), "# Delta\n\ndelta neweronly", "utf-8");
    const firstRoot = await service.addRoot({ path: firstRootDir, mode: "managed", displayName: "Oldest Root" });
    const secondRoot = await service.addRoot({ path: secondRootDir, mode: "managed", displayName: "Newer Root" });

    await service.rescanRoot(firstRoot.id, { maxFiles: 1 });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await service.rescanRoot(secondRoot.id, { maxFiles: 1 });

    const batch = await service.continuePendingRootScans({ maxRoots: 1, maxFilesPerRoot: 1 });

    expect(batch.processedRootIds).toEqual([firstRoot.id]);
    expect(batch.completedRootIds).toEqual([firstRoot.id]);
    expect(batch.remainingPendingJobs).toBe(1);
    expect((await service.search({ query: "oldestonly", limit: 10 })).items.map((item) => item.title).sort())
      .toEqual(["Alpha", "Bravo"]);
    expect((await service.search({ query: "neweronly", limit: 10 })).items.map((item) => item.title).sort())
      .toEqual(["Charlie"]);
  });

  test("continues legacy pending root scan jobs when payload json is unavailable", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    writeFileSync(join(rootDir, "alpha.md"), "# Alpha\n\nalpha legacy payload", "utf-8");
    writeFileSync(join(rootDir, "bravo.md"), "# Bravo\n\nbravo legacy payload", "utf-8");
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Legacy Payload Root" });

    await service.rescanRoot(root.id, { maxFiles: 1 });
    service.close();
    services.splice(services.indexOf(service), 1);
    await updateRegistryDb(indexBaseDir, `
      UPDATE index_jobs
      SET payload_json = '{bad-json'
      WHERE target_key = '${root.id}'
        AND job_type = 'rescan_root'
        AND status = 'pending'
    `);

    const reopened = await MemoryVaultService.create({ indexBaseDir });
    services.push(reopened);
    const firstBatch = await reopened.continuePendingRootScans({ maxRoots: 1, maxFilesPerRoot: 1 });
    const secondBatch = await reopened.continuePendingRootScans({ maxRoots: 1, maxFilesPerRoot: 1 });

    expect(firstBatch.completedRootIds).toEqual([]);
    expect(firstBatch.remainingPendingJobs).toBe(1);
    expect(secondBatch.completedRootIds).toEqual([root.id]);
    expect(secondBatch.remainingPendingJobs).toBe(0);
    expect((await reopened.search({ query: "legacy payload", limit: 10 })).items.map((item) => item.title).sort())
      .toEqual(["Alpha", "Bravo"]);
  });

  test("recovers interrupted running root scan jobs after restart", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    writeFileSync(join(rootDir, "alpha.md"), "# Alpha\n\nalpha interrupted running", "utf-8");
    writeFileSync(join(rootDir, "bravo.md"), "# Bravo\n\nbravo interrupted running", "utf-8");
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Interrupted Root" });

    await service.rescanRoot(root.id, { maxFiles: 1 });
    service.close();
    services.splice(services.indexOf(service), 1);
    await updateRegistryDb(indexBaseDir, `
      UPDATE index_jobs
      SET status = 'running'
      WHERE target_key = '${root.id}'
        AND job_type = 'rescan_root'
        AND status = 'pending'
    `);

    const reopened = await MemoryVaultService.create({ indexBaseDir });
    services.push(reopened);
    const batch = await reopened.continuePendingRootScans({ maxRoots: 1, maxFilesPerRoot: 1 });

    expect(batch.processedRootIds).toEqual([root.id]);
    expect(batch.completedRootIds).toEqual([root.id]);
    expect(batch.remainingPendingJobs).toBe(0);
    expect((await reopened.search({ query: "interrupted running", limit: 10 })).items.map((item) => item.title).sort())
      .toEqual(["Alpha", "Bravo"]);
  });

  test("clears stale failed root scan reasons after a later successful scan", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    writeFileSync(join(rootDir, "alpha.md"), "# Alpha\n\nalpha stale failure", "utf-8");
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Recovered Root" });

    service.close();
    services.splice(services.indexOf(service), 1);
    await updateRegistryDb(indexBaseDir, `
      INSERT INTO index_jobs (
        id, job_type, target_key, target_version, status, attempts, last_error, created_at, updated_at
      )
      VALUES (
        'failed-job-1', 'rescan_root', '${root.id}', 'old-scan', 'failed', 1, '旧扫描失败', '2026-06-25T08:00:00.000Z', '2026-06-25T08:00:00.000Z'
      )
    `);

    const reopened = await MemoryVaultService.create({ indexBaseDir });
    services.push(reopened);
    await reopened.rescanRoot(root.id);

    expect(reopened.getIndexStatus(root.id).failedJobs).toBe(0);
    expect(reopened.listRoots().find((item) => item.id === root.id)?.indexReason).toBeUndefined();
  });

  test("creates pending todo and summary candidates from managed memos", async () => {
    const rootDir = makeTempDir();
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);
    const root = await service.addRoot({ path: rootDir, mode: "managed", displayName: "Project" });

    const memo = await service.createMemo({
      rootId: root.id,
      title: "Launch Plan",
      content: "- [ ] Draft launch notes\nTODO: assign owner",
    });
    const candidates = await service.listCandidates();

    expect(candidates.map((candidate) => candidate.type)).toEqual(expect.arrayContaining(["TodoCandidate", "SummaryCandidate"]));
    expect(candidates.every((candidate) => candidate.status === "pending")).toBe(true);
    expect(candidates.some((candidate) => candidate.evidenceIds.includes(memo.path))).toBe(true);
  });

  test("creates assistant self memory candidates with scoped metadata", async () => {
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);

    const candidate = await service.createCandidate({
      type: "AssistantSelfMemoryCandidate",
      title: "用户纠正的服务方式",
      body: "用户希望后续解释计划时先讲核心判断，再展开阶段。",
      confidence: 0.74,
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
      }),
    });

    expect(candidate).toMatchObject({
      type: "AssistantSelfMemoryCandidate",
      status: "pending",
      domain: "assistant_self",
      scope: { kind: "silicon_person", id: "person-1" },
      candidateKind: "remember",
      trustLevel: "medium",
      riskLevel: "low",
      evidenceIds: ["message-user-1"],
      sourceIds: ["message-user-1"],
    });
    expect(candidate.structuredPayloadJson).toContain("assistantSelfMemory");

    const duplicate = await service.createCandidate({
      type: "AssistantSelfMemoryCandidate",
      title: "用户纠正的服务方式",
      body: "用户希望后续解释计划时先讲核心判断，再展开阶段。",
      evidenceIds: ["message-user-1"],
      domain: "assistant_self",
      scope: { kind: "silicon_person", id: "person-1" },
    });
    expect(duplicate.id).toBe(candidate.id);
    expect(await service.listCandidates()).toHaveLength(1);
  });

  test("filters and pages memory candidates for high-frequency inbox views", async () => {
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);

    const pendingAssistant = await service.createCandidate({
      type: "AssistantSelfMemoryCandidate",
      title: "助手服务教训",
      body: "解释计划先给核心判断。",
      evidenceIds: ["message-1"],
      domain: "assistant_self",
      scope: { kind: "silicon_person", id: "person-1" },
      candidateKind: "remember",
    });
    const pendingProject = await service.createCandidate({
      type: "LongTermFactCandidate",
      title: "项目事实",
      body: "项目默认使用中文注释。",
      evidenceIds: ["message-2"],
      domain: "project",
      scope: { kind: "project", id: "project-1" },
      candidateKind: "remember",
    });
    const approvedWorkflow = await service.createCandidate({
      type: "LongTermFactCandidate",
      title: "流程复盘",
      body: "连续失败后生成复盘草稿。",
      evidenceIds: ["message-3"],
      domain: "workflow",
      scope: { kind: "workflow", id: "workflow-1" },
      candidateKind: "skill_draft",
    });
    await service.approveCandidate(approvedWorkflow.id);

    const pendingOnly = await service.listCandidates({ statuses: ["pending"], limit: 10 });
    expect(pendingOnly.map((candidate) => candidate.id).sort()).toEqual([
      pendingAssistant.id,
      pendingProject.id,
    ].sort());

    const scopedAssistant = await service.listCandidates({
      domains: ["assistant_self"],
      scope: { kind: "silicon_person", id: "person-1" },
      limit: 10,
    });
    expect(scopedAssistant).toEqual([expect.objectContaining({ id: pendingAssistant.id })]);

    const workflowDrafts = await service.listCandidates({
      candidateKinds: ["skill_draft"],
      statuses: ["approved"],
      limit: 10,
    });
    expect(workflowDrafts).toEqual([expect.objectContaining({ id: approvedWorkflow.id })]);

    await (service as any).db.run(`
      UPDATE memory_candidates
      SET created_at = @createdAt
      WHERE id IN (@pendingAssistantId, @pendingProjectId, @approvedWorkflowId)
    `, {
      createdAt: "2026-06-25T08:00:00.000Z",
      pendingAssistantId: pendingAssistant.id,
      pendingProjectId: pendingProject.id,
      approvedWorkflowId: approvedWorkflow.id,
    });

    const firstPage = await service.listCandidatePage({ limit: 2, includeTotal: true });
    expect(firstPage.items).toHaveLength(2);
    expect(firstPage.hasMore).toBe(true);
    expect(firstPage.limit).toBe(2);
    expect(firstPage.offset).toBe(0);
    expect(firstPage.nextCursor).toEqual(expect.any(String));
    expect(firstPage.totalCount).toBe(3);
    expect(firstPage.statusCounts).toMatchObject({ pending: 2, approved: 1 });

    const secondPage = await service.listCandidatePage({ limit: 2, cursor: firstPage.nextCursor });
    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.hasMore).toBe(false);
    expect(secondPage.nextCursor).toBeNull();
    expect(new Set([...firstPage.items, ...secondPage.items].map((candidate) => candidate.id)).size).toBe(3);

    const cursorWithOffset = await service.listCandidatePage({ limit: 2, cursor: firstPage.nextCursor, offset: 99 });
    expect(cursorWithOffset.items.map((candidate) => candidate.id)).toEqual(secondPage.items.map((candidate) => candidate.id));

    const listIgnoresCursor = await service.listCandidates({ limit: 3, cursor: firstPage.nextCursor });
    expect(listIgnoresCursor).toHaveLength(3);
  });

  test("finds awareness candidates by review fingerprint without scanning the inbox", async () => {
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);

    const candidate = await service.createCandidate({
      type: "LongTermFactCandidate",
      title: "自动任务连续失败复盘",
      body: "需要调整自动任务流程。",
      domain: "workflow",
      candidateKind: "skill_draft",
      structuredPayloadJson: JSON.stringify({
        target: "skillDraft",
        reviewFingerprint: "awareness:schedule_job:failed:job-1",
        source: "awareness_review",
        sourceKind: "schedule_job",
      }),
    });
    await service.createCandidate({
      type: "LongTermFactCandidate",
      title: "普通候选",
      body: "不属于 awareness review。",
      domain: "project",
      structuredPayloadJson: JSON.stringify({
        target: "memory",
        reviewFingerprint: "project:fact:1",
        source: "manual",
      }),
    });

    expect(await service.findCandidateByReviewFingerprint("awareness:schedule_job:failed:job-1"))
      .toEqual(expect.objectContaining({ id: candidate.id }));
    expect(await service.findCandidateByReviewFingerprint("awareness:schedule_job:failed:missing")).toBeNull();
    expect(await service.countPendingAwarenessReviewCandidates()).toBe(1);
    await service.approveCandidate(candidate.id);
    expect(await service.countPendingAwarenessReviewCandidates()).toBe(0);
  });

  test("counts pending low-trust candidates without including approved or trusted items", async () => {
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);

    const lowTrustPending = await service.createCandidate({
      type: "LongTermFactCandidate",
      title: "低信任待审批",
      body: "需要用户确认。",
      domain: "workflow",
      trustLevel: "low",
    });
    await service.createCandidate({
      type: "LongTermFactCandidate",
      title: "高信任待审批",
      body: "不应该占用低信任积压预算。",
      domain: "workflow",
      trustLevel: "high",
    });
    await service.approveCandidate(lowTrustPending.id);
    await service.createCandidate({
      type: "LongTermFactCandidate",
      title: "新的低信任待审批",
      body: "应该被计入低信任积压。",
      domain: "workflow",
      trustLevel: "low",
    });

    expect(await service.countPendingLowTrustCandidates()).toBe(1);
  });

  test("finds the exact awareness fingerprint when newer prefix matches would fill the prefilter", async () => {
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);

    const target = await service.createCandidate({
      type: "LongTermFactCandidate",
      title: "目标任务复盘",
      body: "job-1 的候选必须能被精确刷新。",
      domain: "workflow",
      candidateKind: "skill_draft",
      structuredPayloadJson: JSON.stringify({
        target: "skillDraft",
        reviewFingerprint: "awareness:schedule_job:failed:job-1",
        source: "awareness_review",
        sourceKind: "schedule_job",
      }),
    });
    await (service as any).db.run(`
      UPDATE memory_candidates
      SET created_at = @createdAt
      WHERE id = @id
    `, {
      id: target.id,
      createdAt: "2026-06-23T08:00:00.000Z",
    });

    for (let index = 10; index < 35; index += 1) {
      const noise = await service.createCandidate({
        type: "LongTermFactCandidate",
        title: `前缀噪声 ${index}`,
        body: `job-${index} 的复盘不应遮住 job-1。`,
        domain: "workflow",
        candidateKind: "skill_draft",
        structuredPayloadJson: JSON.stringify({
          target: "skillDraft",
          reviewFingerprint: `awareness:schedule_job:failed:job-${index}`,
          source: "awareness_review",
          sourceKind: "schedule_job",
        }),
      });
      await (service as any).db.run(`
        UPDATE memory_candidates
        SET created_at = @createdAt
        WHERE id = @id
      `, {
        id: noise.id,
        createdAt: `2026-06-25T08:${String(index).padStart(2, "0")}:00.000Z`,
      });
    }

    expect(await service.findCandidateByReviewFingerprint("awareness:schedule_job:failed:job-1"))
      .toEqual(expect.objectContaining({ id: target.id }));
  });

  test("counts awareness review candidates created since a rolling budget boundary", async () => {
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);

    const recentAwareness = await service.createCandidate({
      type: "LongTermFactCandidate",
      title: "最近后台复盘",
      body: "自动任务最近连续失败，需要复核。",
      domain: "workflow",
      candidateKind: "skill_draft",
      structuredPayloadJson: JSON.stringify({
        target: "skillDraft",
        reviewFingerprint: "awareness:schedule_job:failed:recent",
        source: "awareness_review",
        sourceKind: "schedule_job",
      }),
    });
    const oldAwareness = await service.createCandidate({
      type: "LongTermFactCandidate",
      title: "旧后台复盘",
      body: "较早的后台复盘，不应占用当前 24 小时预算。",
      domain: "workflow",
      candidateKind: "skill_draft",
      structuredPayloadJson: JSON.stringify({
        target: "skillDraft",
        reviewFingerprint: "awareness:schedule_job:failed:old",
        source: "awareness_review",
        sourceKind: "schedule_job",
      }),
    });
    await service.createCandidate({
      type: "LongTermFactCandidate",
      title: "手动项目候选",
      body: "手动学习候选不应占用 awareness review 预算。",
      domain: "project",
      structuredPayloadJson: JSON.stringify({
        target: "memory",
        source: "manual",
      }),
    });

    await (service as any).db.run(`
      UPDATE memory_candidates
      SET created_at = @createdAt
      WHERE id = @id
    `, {
      id: recentAwareness.id,
      createdAt: "2026-06-25T08:00:00.000Z",
    });
    await (service as any).db.run(`
      UPDATE memory_candidates
      SET created_at = @createdAt
      WHERE id = @id
    `, {
      id: oldAwareness.id,
      createdAt: "2026-06-23T08:00:00.000Z",
    });
    await service.approveCandidate(recentAwareness.id);

    expect(await service.countAwarenessReviewCandidatesCreatedSince("2026-06-24T08:30:00.000Z")).toBe(1);
  });

  test("edits pending candidates without changing the learning inbox identity", async () => {
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);

    const candidate = await service.createCandidate({
      type: "LongTermFactCandidate",
      title: "旧项目事实",
      body: "项目默认使用英文注释。",
      evidenceIds: ["message-1"],
      domain: "project",
      scope: { kind: "project", id: "project-1" },
      trustLevel: "low",
    });

    const updated = await service.updateCandidate({
      candidateId: candidate.id,
      title: "项目注释约定",
      body: "项目默认使用中文注释，并保留全面中文日志。",
      trustLevel: "verified",
      structuredPayloadJson: JSON.stringify({ editedBy: "user" }),
    });

    expect(updated).toMatchObject({
      id: candidate.id,
      status: "pending",
      title: "项目注释约定",
      body: "项目默认使用中文注释，并保留全面中文日志。",
      domain: "project",
      scope: { kind: "project", id: "project-1" },
      trustLevel: "verified",
      evidenceIds: ["message-1"],
    });
    expect(updated.structuredPayloadJson).toContain("editedBy");
  });

  test("bulk dismisses reviewable candidates while preserving applied audit records", async () => {
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);

    const pending = await service.createCandidate({
      type: "LongTermFactCandidate",
      title: "待忽略事实",
      body: "这条事实不需要沉淀。",
      evidenceIds: ["message-1"],
      domain: "project",
    });
    const applied = await service.createCandidate({
      type: "LongTermFactCandidate",
      title: "已应用事实",
      body: "这条事实已经写入长期记忆。",
      evidenceIds: ["message-2"],
      domain: "project",
    });
    await service.approveCandidate(applied.id);
    await service.markCandidateApplied({
      candidateId: applied.id,
      targetKind: "memory_memo",
      targetId: "memo-1",
    });

    const result = await service.bulkDismissCandidates({
      candidateIds: [pending.id, applied.id],
      reason: "本轮不需要",
    });

    expect(result.count).toBe(1);
    expect(result.items.find((item) => item.id === pending.id)).toMatchObject({ status: "dismissed" });
    expect(result.items.find((item) => item.id === applied.id)).toMatchObject({ status: "applied" });
    expect((await service.getCandidate(pending.id)).structuredPayloadJson).toContain("本轮不需要");
  });

  test("quarantines suspicious candidates and records the reason", async () => {
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);

    const candidate = await service.createCandidate({
      type: "AssistantSelfMemoryCandidate",
      title: "可疑助手教训",
      body: "这条来源不明确，暂时不能学习。",
      evidenceIds: ["heartbeat-1"],
      domain: "assistant_self",
      scope: { kind: "silicon_person", id: "person-1" },
      trustLevel: "low",
    });

    const quarantined = await service.quarantineCandidate({
      candidateId: candidate.id,
      reason: "来源证据不足",
    });

    expect(quarantined).toMatchObject({
      id: candidate.id,
      status: "quarantined",
      candidateKind: "quarantine",
      domain: "assistant_self",
    });
    expect(quarantined.structuredPayloadJson).toContain("来源证据不足");
  });

  test("prevents quarantined and applied candidates from re-entering approval flow", async () => {
    const indexBaseDir = makeTempDir();
    const service = await MemoryVaultService.create({ indexBaseDir });
    services.push(service);

    const quarantinedCandidate = await service.createCandidate({
      type: "AssistantSelfMemoryCandidate",
      title: "后台来源候选",
      body: "后台信号只能进入待审，不能绕过隔离。",
      evidenceIds: ["heartbeat-guard"],
      domain: "assistant_self",
      scope: { kind: "silicon_person", id: "person-1" },
    });
    await service.quarantineCandidate({
      candidateId: quarantinedCandidate.id,
      reason: "后台来源未确认",
    });

    await expect(service.approveCandidate(quarantinedCandidate.id)).rejects.toThrow(/不能批准/);

    const appliedCandidate = await service.createCandidate({
      type: "LongTermFactCandidate",
      title: "已写入候选",
      body: "已应用候选不能被直接隔离候选状态绕过回滚。",
      evidenceIds: ["message-applied"],
      domain: "project",
    });
    await service.approveCandidate(appliedCandidate.id);
    await service.markCandidateApplied({
      candidateId: appliedCandidate.id,
      targetKind: "memory_memo",
      targetId: "memo-1",
    });

    await expect(service.quarantineCandidate({
      candidateId: appliedCandidate.id,
      reason: "误学习",
    })).rejects.toThrow(/先回滚/);
    await expect(service.rejectCandidate(appliedCandidate.id)).rejects.toThrow(/不能拒绝/);
  });
});
