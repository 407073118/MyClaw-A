import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ListMemoryCandidatesInput, MemoryCandidateListResponse } from "@shared/contracts";

const handleMock = vi.fn();
const applyMemoryCandidateMock = vi.hoisted(() => vi.fn());
const rollbackMemoryCandidateMock = vi.hoisted(() => vi.fn());

vi.mock("electron", () => ({
  ipcMain: {
    handle: handleMock,
  },
}));

vi.mock("../src/main/services/memory-candidate-apply-service", () => ({
  applyMemoryCandidate: applyMemoryCandidateMock,
  rollbackMemoryCandidate: rollbackMemoryCandidateMock,
}));

function findHandler(channel: string) {
  const matched = handleMock.mock.calls.find(([registeredChannel]) => registeredChannel === channel);
  if (!matched) {
    throw new Error(`handler not found: ${channel}`);
  }
  return matched[1] as (...args: unknown[]) => Promise<unknown>;
}

describe("memory vault IPC", () => {
  beforeEach(() => {
    handleMock.mockClear();
    applyMemoryCandidateMock.mockReset();
    rollbackMemoryCandidateMock.mockReset();
  });

  it("registers root, memo, search, context and candidate channels", async () => {
    const memoryVault = {
      listRoots: vi.fn(() => [{ id: "root-1", path: "C:/memo", mode: "managed" }]),
      addRoot: vi.fn(async (input) => ({ id: "root-2", ...input })),
      removeRoot: vi.fn(async () => ({ ok: true })),
      rescanRoot: vi.fn(async (rootId) => ({ rootId, status: "ready" })),
      pauseRootScan: vi.fn(async (rootId) => ({ rootId, status: "indexing", autoIndexPaused: true })),
      resumeRootScan: vi.fn(async (rootId) => ({ rootId, status: "indexing", autoIndexPaused: false })),
      setRootAutoIndexPolicy: vi.fn(async (rootId, policy) => ({ id: rootId, autoIndexPolicy: policy })),
      createMemo: vi.fn(async (input) => ({ rootId: input.rootId, title: input.title })),
      createFile: vi.fn(async (input) => ({ ...input, title: `${input.title}.md`, content: input.content })),
      createFolder: vi.fn(async (input) => ({ ...input, relativePath: input.name })),
      listFiles: vi.fn(async () => [{ root: { id: "root-1" }, children: [] }]),
      readDocument: vi.fn(async (input) => ({ ...input, title: "roadmap.md", content: "# Roadmap", editable: true })),
      updateDocument: vi.fn(async (input) => ({ ...input, title: "roadmap.md", content: input.content, editable: true })),
      search: vi.fn(async (input) => ({ query: input.query, items: [] })),
      getContextPack: vi.fn(async (input) => ({ enabled: false, query: input.query, evidence: [], promptBlock: "" })),
      continuePendingRootScans: vi.fn(async () => ({
        processedRootIds: ["root-1"],
        completedRootIds: [],
        remainingPendingJobs: 1,
      })),
      listCandidates: vi.fn(async () => []),
      listCandidatePage: vi.fn(async (input?: ListMemoryCandidatesInput): Promise<MemoryCandidateListResponse> => ({
        items: [],
        limit: input?.limit ?? 100,
        offset: input?.offset ?? 0,
        hasMore: false,
      })),
      getCandidate: vi.fn(async (id) => ({ id, status: "pending" })),
      createCandidate: vi.fn(async (input) => ({ id: "cand-new", status: "pending", ...input })),
      updateCandidate: vi.fn(async (input) => ({ id: input.candidateId, status: "pending", title: input.title })),
      approveCandidate: vi.fn(async (id) => ({ id, status: "approved" })),
      rejectCandidate: vi.fn(async (id) => ({ id, status: "rejected" })),
      bulkDismissCandidates: vi.fn(async (input) => ({
        items: input.candidateIds.map((id: string) => ({ id, status: "dismissed" })),
        count: input.candidateIds.length,
      })),
      quarantineCandidate: vi.fn(async (input) => ({ id: input.candidateId, status: "quarantined" })),
    };
    applyMemoryCandidateMock.mockResolvedValue({
      candidate: { id: "cand-1", status: "applied" },
      siliconPerson: { id: "sp-1" },
      memoryMemo: null,
    });
    rollbackMemoryCandidateMock.mockResolvedValue({
      candidate: { id: "cand-1", status: "rolled_back" },
      siliconPerson: { id: "sp-1" },
      memoryMemo: null,
    });

    const { registerMemoryHandlers } = await import("../src/main/ipc/memory");
    const ctx = {
      services: { memoryVault },
      state: { siliconPersons: [{ id: "sp-1" }] },
      runtime: { paths: {} },
    };
    registerMemoryHandlers(ctx as any);

    expect(await findHandler("memory:list-roots")(null)).toEqual({ items: [expect.objectContaining({ id: "root-1" })] });
    expect(await findHandler("memory:add-root")(null, { path: "C:/memo", mode: "managed" })).toEqual({
      item: expect.objectContaining({ id: "root-2" }),
    });
    expect(await findHandler("memory:create-memo")(null, { rootId: "root-1", title: "T", content: "C" })).toEqual({
      item: expect.objectContaining({ title: "T" }),
    });
    expect(await findHandler("memory:create-folder")(null, { rootId: "root-1", parentRelativePath: "", name: "ideas" })).toEqual({
      item: expect.objectContaining({ relativePath: "ideas" }),
    });
    expect(await findHandler("memory:create-file")(null, {
      rootId: "root-1",
      parentRelativePath: "ideas",
      title: "decision",
      content: "",
    })).toEqual({
      item: expect.objectContaining({ title: "decision.md" }),
    });
    expect(await findHandler("memory:list-files")(null)).toEqual({ items: [expect.objectContaining({ root: { id: "root-1" } })] });
    expect(await findHandler("memory:read-document")(null, { rootId: "root-1", relativePath: "notes/roadmap.md" })).toEqual({
      item: expect.objectContaining({ content: "# Roadmap" }),
    });
    expect(await findHandler("memory:update-document")(null, {
      rootId: "root-1",
      relativePath: "notes/roadmap.md",
      content: "# Updated",
    })).toEqual({
      item: expect.objectContaining({ content: "# Updated" }),
    });
    expect(await findHandler("memory:search")(null, { query: "审批" })).toEqual({ query: "审批", items: [] });
    expect(await findHandler("memory:get-context-pack")(null, { query: "审批" })).toEqual(expect.objectContaining({ enabled: false }));
    expect(await findHandler("memory:list-candidates")(null)).toEqual({ items: [] });
    expect(memoryVault.listCandidates).toHaveBeenCalledWith({});
    expect(await findHandler("memory:list-candidates")(null, { statuses: ["pending"], limit: 20 })).toEqual({
      items: [],
    });
    expect(memoryVault.listCandidates).toHaveBeenCalledWith({ statuses: ["pending"], limit: 20 });
    expect(await findHandler("memory:list-candidate-page")(null, { statuses: ["pending"], limit: 20 })).toEqual({
      items: [],
      limit: 20,
      offset: 0,
      hasMore: false,
    });
    memoryVault.listCandidatePage.mockResolvedValueOnce({
      items: [],
      limit: 5,
      offset: 0,
      nextCursor: "cursor-next",
      hasMore: true,
      totalCount: 9,
      statusCounts: { pending: 9 },
    });
    expect(await findHandler("memory:list-candidate-page")(null, {
      cursor: "cursor-1",
      limit: 5,
      includeTotal: true,
    })).toEqual({
      items: [],
      limit: 5,
      offset: 0,
      nextCursor: "cursor-next",
      hasMore: true,
      totalCount: 9,
      statusCounts: { pending: 9 },
    });
    expect(await findHandler("memory:get-candidate")(null, "cand-1")).toEqual({
      item: expect.objectContaining({ id: "cand-1", status: "pending" }),
    });
    expect(await findHandler("memory:create-candidate")(null, {
      type: "LongTermFactCandidate",
      title: "偏好",
      body: "先讲核心判断",
    })).toEqual({ item: expect.objectContaining({ id: "cand-new", status: "pending" }) });
    expect(await findHandler("memory:edit-candidate")(null, {
      candidateId: "cand-1",
      title: "新标题",
      body: "新正文",
    })).toEqual({ item: expect.objectContaining({ id: "cand-1", title: "新标题" }) });
    expect(await findHandler("memory:apply-candidate")(null, "cand-1")).toEqual({
      item: expect.objectContaining({ id: "cand-1", status: "applied" }),
      siliconPerson: expect.objectContaining({ id: "sp-1" }),
      memoryMemo: null,
    });
    expect(await findHandler("memory:rollback-candidate")(null, "cand-1")).toEqual({
      item: expect.objectContaining({ id: "cand-1", status: "rolled_back" }),
      siliconPerson: expect.objectContaining({ id: "sp-1" }),
      memoryMemo: null,
    });
    await findHandler("memory:remove-root")(null, "root-1");
    await findHandler("memory:rescan-root")(null, "root-1");
    await findHandler("memory:rescan-root")(null, { rootId: "root-1", maxFiles: 2, maxDirectories: 10 });
    expect(await findHandler("memory:pause-root-scan")(null, "root-1")).toEqual({
      status: expect.objectContaining({ rootId: "root-1", autoIndexPaused: true }),
    });
    expect(await findHandler("memory:resume-root-scan")(null, "root-1")).toEqual({
      status: expect.objectContaining({ rootId: "root-1", autoIndexPaused: false }),
    });
    expect(await findHandler("memory:set-root-auto-index-policy")(null, {
      rootId: "root-1",
      policy: "aggressive",
    })).toEqual({
      item: expect.objectContaining({ id: "root-1", autoIndexPolicy: "aggressive" }),
    });
    expect(await findHandler("memory:continue-root-scans")(null, {
      maxRoots: 1,
      maxFilesPerRoot: 2,
      maxDirectoriesPerRoot: 8,
    })).toEqual({
      processedRootIds: ["root-1"],
      completedRootIds: [],
      remainingPendingJobs: 1,
    });
    await findHandler("memory:approve-candidate")(null, "cand-1");
    await findHandler("memory:reject-candidate")(null, "cand-1");
    expect(await findHandler("memory:bulk-dismiss-candidates")(null, {
      candidateIds: ["cand-1", "cand-2"],
      reason: "不需要",
    })).toEqual({
      items: [
        expect.objectContaining({ id: "cand-1", status: "dismissed" }),
        expect.objectContaining({ id: "cand-2", status: "dismissed" }),
      ],
      count: 2,
    });
    expect(await findHandler("memory:quarantine-candidate")(null, {
      candidateId: "cand-1",
      reason: "来源不足",
    })).toEqual({ item: expect.objectContaining({ id: "cand-1", status: "quarantined" }) });

    expect(memoryVault.removeRoot).toHaveBeenCalledWith("root-1");
    expect(memoryVault.rescanRoot).toHaveBeenCalledWith("root-1");
    expect(memoryVault.rescanRoot).toHaveBeenCalledWith("root-1", { maxFiles: 2, maxDirectories: 10 });
    expect(memoryVault.pauseRootScan).toHaveBeenCalledWith("root-1");
    expect(memoryVault.resumeRootScan).toHaveBeenCalledWith("root-1");
    expect(memoryVault.setRootAutoIndexPolicy).toHaveBeenCalledWith("root-1", "aggressive");
    expect(memoryVault.continuePendingRootScans).toHaveBeenCalledWith({
      maxRoots: 1,
      maxFilesPerRoot: 2,
      maxDirectoriesPerRoot: 8,
    });
    expect(memoryVault.createFolder).toHaveBeenCalledWith({ rootId: "root-1", parentRelativePath: "", name: "ideas" });
    expect(memoryVault.createFile).toHaveBeenCalledWith({
      rootId: "root-1",
      parentRelativePath: "ideas",
      title: "decision",
      content: "",
    });
    expect(memoryVault.readDocument).toHaveBeenCalledWith({ rootId: "root-1", relativePath: "notes/roadmap.md" });
    expect(memoryVault.updateDocument).toHaveBeenCalledWith({
      rootId: "root-1",
      relativePath: "notes/roadmap.md",
      content: "# Updated",
    });
    expect(memoryVault.getCandidate).toHaveBeenCalledWith("cand-1");
    expect(memoryVault.listCandidatePage).toHaveBeenCalledWith({ statuses: ["pending"], limit: 20 });
    expect(memoryVault.listCandidatePage).toHaveBeenCalledWith({ cursor: "cursor-1", limit: 5, includeTotal: true });
    expect(memoryVault.updateCandidate).toHaveBeenCalledWith({
      candidateId: "cand-1",
      title: "新标题",
      body: "新正文",
    });
    expect(memoryVault.approveCandidate).toHaveBeenCalledWith("cand-1");
    expect(memoryVault.rejectCandidate).toHaveBeenCalledWith("cand-1");
    expect(memoryVault.bulkDismissCandidates).toHaveBeenCalledWith({
      candidateIds: ["cand-1", "cand-2"],
      reason: "不需要",
    });
    expect(memoryVault.quarantineCandidate).toHaveBeenCalledWith({
      candidateId: "cand-1",
      reason: "来源不足",
    });
    expect(memoryVault.createCandidate).toHaveBeenCalledWith({
      type: "LongTermFactCandidate",
      title: "偏好",
      body: "先讲核心判断",
    });
    expect(applyMemoryCandidateMock).toHaveBeenCalledWith(expect.objectContaining({
      memoryVault,
      siliconPersons: [{ id: "sp-1" }],
    }), "cand-1");
    expect(rollbackMemoryCandidateMock).toHaveBeenCalledWith(expect.objectContaining({
      memoryVault,
      siliconPersons: [{ id: "sp-1" }],
    }), "cand-1");
  });
});
