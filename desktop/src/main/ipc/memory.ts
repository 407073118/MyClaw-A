import { ipcMain } from "electron";

import type {
  AddMemoryRootInput,
  BulkDismissMemoryCandidatesInput,
  MemoryContinueRootScansInput,
  CreateMemoryCandidateInput,
  CreateMemoryFileInput,
  CreateMemoryFolderInput,
  CreateMemoryMemoInput,
  ListMemoryCandidatesInput,
  MemoryContextPackRequest,
  MemoryDocumentRequest,
  MemoryExportArchiveInput,
  MemoryRootAutoIndexPolicy,
  MemoryRescanRootInput,
  MemorySearchRequest,
  QuarantineMemoryCandidateInput,
  UpdateMemoryCandidateInput,
  UpdateMemoryDocumentInput,
} from "@shared/contracts";
import type { RuntimeContext } from "../services/runtime-context";
import { applyMemoryCandidate, rollbackMemoryCandidate } from "../services/memory-candidate-apply-service";
import { createPersonalSkillDraftService } from "../services/personal-skill-draft-service";
import { saveSiliconPerson } from "../services/state-persistence";

/** 获取记忆库服务，缺失时抛出明确错误，避免 IPC 静默返回空数据。 */
function getMemoryVault(ctx: RuntimeContext) {
  const service = ctx.services.memoryVault;
  if (!service) {
    throw new Error("memory vault service is unavailable");
  }
  return service;
}

/** 获取个人 Skill 草稿服务；测试或精简运行时未配置 skillsDir 时保持可选，避免影响普通候选应用。 */
function getPersonalSkillDraftStore(ctx: RuntimeContext) {
  const skillsDir = ctx.runtime.paths.skillsDir;
  return skillsDir ? createPersonalSkillDraftService({ skillsDir }) : undefined;
}

/** 注册记忆库 IPC 通道，renderer 只能通过这些结构化接口访问本地文件记忆。 */
export function registerMemoryHandlers(ctx: RuntimeContext): void {
  ipcMain.handle("memory:list-roots", async () => {
    console.info("[memory-ipc] 列出记忆根目录");
    return { items: getMemoryVault(ctx).listRoots() };
  });

  ipcMain.handle("memory:add-root", async (_event, input: AddMemoryRootInput) => {
    console.info("[memory-ipc] 添加记忆根目录", { path: input.path, mode: input.mode });
    const item = await getMemoryVault(ctx).addRoot(input);
    return { item };
  });

  ipcMain.handle("memory:remove-root", async (_event, rootId: string) => {
    console.info("[memory-ipc] 移除记忆根目录", { rootId });
    return await getMemoryVault(ctx).removeRoot(rootId);
  });

  ipcMain.handle("memory:rescan-root", async (_event, input: string | MemoryRescanRootInput) => {
    const rootId = typeof input === "string" ? input : input.rootId;
    const rescanOptions = typeof input === "string" ? undefined : { maxFiles: input.maxFiles, maxDirectories: input.maxDirectories };
    console.info("[memory-ipc] 重扫记忆根目录", {
      rootId,
      maxFiles: rescanOptions?.maxFiles ?? "all",
      maxDirectories: rescanOptions?.maxDirectories ?? "all",
    });
    return { status: rescanOptions
      ? await getMemoryVault(ctx).rescanRoot(rootId, rescanOptions)
      : await getMemoryVault(ctx).rescanRoot(rootId) };
  });

  ipcMain.handle("memory:pause-root-scan", async (_event, rootId: string) => {
    console.info("[memory-ipc] 暂停记忆根目录后台续扫", { rootId });
    return { status: await getMemoryVault(ctx).pauseRootScan(rootId) };
  });

  ipcMain.handle("memory:resume-root-scan", async (_event, rootId: string) => {
    console.info("[memory-ipc] 恢复记忆根目录后台续扫", { rootId });
    return { status: await getMemoryVault(ctx).resumeRootScan(rootId) };
  });

  ipcMain.handle("memory:set-root-auto-index-policy", async (_event, input: {
    rootId: string;
    policy: MemoryRootAutoIndexPolicy;
  }) => {
    console.info("[memory-ipc] 设置记忆根目录后台索引策略", {
      rootId: input.rootId,
      policy: input.policy,
    });
    return { item: await getMemoryVault(ctx).setRootAutoIndexPolicy(input.rootId, input.policy) };
  });

  ipcMain.handle("memory:continue-root-scans", async (_event, input?: MemoryContinueRootScansInput) => {
    console.info("[memory-ipc] 低优先级续扫记忆根目录", {
      maxRoots: input?.maxRoots ?? "default",
      maxFilesPerRoot: input?.maxFilesPerRoot ?? "default",
      maxDirectoriesPerRoot: input?.maxDirectoriesPerRoot ?? "all",
    });
    return await getMemoryVault(ctx).continuePendingRootScans(input ?? {});
  });

  ipcMain.handle("memory:create-memo", async (_event, input: CreateMemoryMemoInput) => {
    console.info("[memory-ipc] 创建记忆备忘录", { rootId: input.rootId, title: input.title });
    const item = await getMemoryVault(ctx).createMemo(input);
    return { item };
  });

  ipcMain.handle("memory:create-folder", async (_event, input: CreateMemoryFolderInput) => {
    console.info("[memory-ipc] 创建记忆库文件夹", {
      rootId: input.rootId,
      parentRelativePath: input.parentRelativePath ?? "",
      name: input.name,
    });
    const item = await getMemoryVault(ctx).createFolder(input);
    return { item };
  });

  ipcMain.handle("memory:create-file", async (_event, input: CreateMemoryFileInput) => {
    console.info("[memory-ipc] 创建记忆库 Markdown 文件", {
      rootId: input.rootId,
      parentRelativePath: input.parentRelativePath ?? "",
      title: input.title,
    });
    const item = await getMemoryVault(ctx).createFile(input);
    return { item };
  });

  ipcMain.handle("memory:list-files", async () => {
    console.info("[memory-ipc] 列出记忆库文件树");
    return { items: await getMemoryVault(ctx).listFiles() };
  });

  ipcMain.handle("memory:read-document", async (_event, input: MemoryDocumentRequest) => {
    console.info("[memory-ipc] 读取记忆库文档", { rootId: input.rootId, relativePath: input.relativePath });
    return { item: await getMemoryVault(ctx).readDocument(input) };
  });

  ipcMain.handle("memory:update-document", async (_event, input: UpdateMemoryDocumentInput) => {
    console.info("[memory-ipc] 保存记忆库文档", { rootId: input.rootId, relativePath: input.relativePath });
    return { item: await getMemoryVault(ctx).updateDocument(input) };
  });

  ipcMain.handle("memory:search", async (_event, input: MemorySearchRequest) => {
    console.info("[memory-ipc] 搜索记忆库", { query: input.query, limit: input.limit });
    return await getMemoryVault(ctx).search(input);
  });

  ipcMain.handle("memory:get-context-pack", async (_event, input: MemoryContextPackRequest) => {
    console.info("[memory-ipc] 生成记忆上下文证据包", { query: input.query, limit: input.limit });
    return await getMemoryVault(ctx).getContextPack(input);
  });

  ipcMain.handle("memory:list-candidates", async (_event, input?: ListMemoryCandidatesInput) => {
    console.info("[memory-ipc] 列出候选记忆", {
      limit: input?.limit ?? "all",
      offset: input?.offset ?? 0,
      statusCount: input?.statuses?.length ?? 0,
    });
    return { items: await getMemoryVault(ctx).listCandidates(input ?? {}) };
  });

  ipcMain.handle("memory:list-candidate-page", async (_event, input?: ListMemoryCandidatesInput) => {
    console.info("[memory-ipc] 分页列出候选记忆", {
      limit: input?.limit ?? "default",
      offset: input?.offset ?? 0,
      statusCount: input?.statuses?.length ?? 0,
    });
    return await getMemoryVault(ctx).listCandidatePage(input ?? {});
  });

  ipcMain.handle("memory:get-learning-metrics", async () => {
    console.info("[memory-ipc] 获取学习系统指标快照");
    return { snapshot: await getMemoryVault(ctx).getLearningMetricsSnapshot() };
  });

  ipcMain.handle("memory:export-archive", async (_event, input: MemoryExportArchiveInput | undefined) => {
    console.info("[memory-ipc] 导出记忆 archive", {
      domain: input?.domain ?? "all",
      scopeKind: input?.scope?.kind ?? null,
    });
    return { archive: await getMemoryVault(ctx).exportMemoryArchive(input ?? {}) };
  });

  ipcMain.handle("memory:get-candidate", async (_event, candidateId: string) => {
    console.info("[memory-ipc] 读取候选记忆详情", { candidateId });
    return { item: await getMemoryVault(ctx).getCandidate(candidateId) };
  });

  ipcMain.handle("memory:create-candidate", async (_event, input: CreateMemoryCandidateInput) => {
    console.info("[memory-ipc] 创建显式候选记忆", {
      type: input.type,
      domain: input.domain ?? null,
      scopeKind: input.scope?.kind ?? null,
    });
    return { item: await getMemoryVault(ctx).createCandidate(input) };
  });

  ipcMain.handle("memory:edit-candidate", async (_event, input: UpdateMemoryCandidateInput) => {
    console.info("[memory-ipc] 编辑候选记忆", { candidateId: input.candidateId });
    return { item: await getMemoryVault(ctx).updateCandidate(input) };
  });

  ipcMain.handle("memory:approve-candidate", async (_event, candidateId: string) => {
    console.info("[memory-ipc] 审批候选记忆", { candidateId });
    return { item: await getMemoryVault(ctx).approveCandidate(candidateId) };
  });

  ipcMain.handle("memory:apply-candidate", async (_event, candidateId: string) => {
    console.info("[memory-ipc] 应用候选记忆", { candidateId });
    const result = await applyMemoryCandidate({
      memoryVault: getMemoryVault(ctx),
      siliconPersons: ctx.state.siliconPersons,
      saveSiliconPerson: (siliconPerson) => saveSiliconPerson(ctx.runtime.paths, siliconPerson),
      timeStore: ctx.services.timeStore,
      standingOrderService: ctx.services.standingOrderService,
      skillDraftStore: getPersonalSkillDraftStore(ctx),
    }, candidateId);
    return {
      item: result.candidate,
      siliconPerson: result.siliconPerson,
      memoryMemo: result.memoryMemo,
      reminder: result.reminder,
      taskCommitment: result.taskCommitment,
      standingOrder: result.standingOrder,
      skillDraft: result.skillDraft,
    };
  });

  ipcMain.handle("memory:rollback-candidate", async (_event, candidateId: string) => {
    console.info("[memory-ipc] 回滚候选记忆", { candidateId });
    const result = await rollbackMemoryCandidate({
      memoryVault: getMemoryVault(ctx),
      siliconPersons: ctx.state.siliconPersons,
      saveSiliconPerson: (siliconPerson) => saveSiliconPerson(ctx.runtime.paths, siliconPerson),
      timeStore: ctx.services.timeStore,
      standingOrderService: ctx.services.standingOrderService,
      skillDraftStore: getPersonalSkillDraftStore(ctx),
    }, candidateId);
    return {
      item: result.candidate,
      siliconPerson: result.siliconPerson,
      memoryMemo: result.memoryMemo,
      reminder: result.reminder,
      taskCommitment: result.taskCommitment,
      standingOrder: result.standingOrder,
      skillDraft: result.skillDraft,
    };
  });

  ipcMain.handle("memory:reject-candidate", async (_event, candidateId: string) => {
    console.info("[memory-ipc] 拒绝候选记忆", { candidateId });
    return { item: await getMemoryVault(ctx).rejectCandidate(candidateId) };
  });

  ipcMain.handle("memory:bulk-dismiss-candidates", async (_event, input: BulkDismissMemoryCandidatesInput) => {
    console.info("[memory-ipc] 批量忽略候选记忆", { count: input.candidateIds.length });
    return await getMemoryVault(ctx).bulkDismissCandidates(input);
  });

  ipcMain.handle("memory:quarantine-candidate", async (_event, input: QuarantineMemoryCandidateInput) => {
    console.info("[memory-ipc] 隔离候选记忆", { candidateId: input.candidateId });
    return { item: await getMemoryVault(ctx).quarantineCandidate(input) };
  });
}
