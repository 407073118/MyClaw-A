/** @vitest-environment jsdom */

import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import MemoryWorkspacePage from "../src/renderer/pages/MemoryWorkspacePage";

const workspaceMock = vi.hoisted(() => ({
  currentSession: {
    id: "session-1",
    runtimeIntent: {
      memoryContextEnabled: false,
    },
  },
  updateSessionRuntimeIntent: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../src/renderer/stores/workspace", () => ({
  useWorkspaceStore: (selector?: (state: typeof workspaceMock) => unknown) =>
    (typeof selector === "function" ? selector(workspaceMock) : workspaceMock),
}));

const routeMock = vi.hoisted(() => ({
  searchParams: new URLSearchParams(),
}));

vi.mock("react-router-dom", () => ({
  useSearchParams: () => [routeMock.searchParams, vi.fn()] as const,
}));

const memoryApi = {
  listRoots: vi.fn(),
  addRoot: vi.fn(),
  removeRoot: vi.fn(),
  rescanRoot: vi.fn(),
  pauseRootScan: vi.fn(),
  resumeRootScan: vi.fn(),
  setRootAutoIndexPolicy: vi.fn(),
  createMemo: vi.fn(),
  createFile: vi.fn(),
  createFolder: vi.fn(),
  listFiles: vi.fn(),
  readDocument: vi.fn(),
  updateDocument: vi.fn(),
  search: vi.fn(),
  getContextPack: vi.fn(),
  listCandidates: vi.fn(),
  listCandidatePage: vi.fn(),
  createCandidate: vi.fn(),
  approveCandidate: vi.fn(),
  applyCandidate: vi.fn(),
  rollbackCandidate: vi.fn(),
  rejectCandidate: vi.fn(),
  quarantineCandidate: vi.fn(),
};

describe("MemoryWorkspacePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMock.searchParams = new URLSearchParams();
    memoryApi.listRoots.mockResolvedValue({
      items: [
        {
          id: "root-managed",
          path: "F:\\Memory",
          displayName: "Managed",
          mode: "managed",
          domain: "project",
          scope: { kind: "memory_root", id: "root-managed" },
          memoryTrustLevel: "medium",
          autoIndexPaused: false,
          autoIndexPolicy: "balanced",
          indexReason: "扫描预算已用尽，已处理 1 个文件，等待后续继续扫描。",
          pendingFrontierDirectoryCount: 1050,
          status: "indexing",
          fileCount: 2,
          chunkCount: 5,
          lastIndexedAt: "2026-05-14T08:00:00.000Z",
          createdAt: "2026-05-14T07:00:00.000Z",
          updatedAt: "2026-05-14T08:00:00.000Z",
          errorMessage: null,
        },
        {
          id: "root-reference",
          path: "F:\\Reference",
          displayName: "Reference",
          mode: "reference",
          domain: "project",
          scope: { kind: "memory_root", id: "root-reference" },
          memoryTrustLevel: "low",
          autoIndexPaused: false,
          autoIndexPolicy: "balanced",
          status: "idle",
          fileCount: 1,
          chunkCount: 3,
          lastIndexedAt: null,
          createdAt: "2026-05-14T07:10:00.000Z",
          updatedAt: "2026-05-14T07:10:00.000Z",
          errorMessage: null,
        },
      ],
    });
    memoryApi.listCandidates.mockResolvedValue({
      items: [],
    });
    memoryApi.listCandidatePage.mockResolvedValue({
      items: [
        {
          id: "candidate-1",
          type: "AssistantSelfMemoryCandidate",
          status: "pending",
          title: "用户纠正的服务方式",
          body: "解释开发计划时先讲核心判断，再展开阶段。",
          confidence: 0.82,
          evidenceIds: ["message-1"],
          domain: "assistant_self",
          scope: { kind: "silicon_person", id: "person-1" },
          candidateKind: "remember",
          trustLevel: "medium",
          riskLevel: "low",
          createdAt: "2026-05-14T08:30:00.000Z",
          updatedAt: "2026-05-14T08:30:00.000Z",
        },
      ],
    });
    memoryApi.approveCandidate.mockResolvedValue({
      item: {
        id: "candidate-1",
        type: "AssistantSelfMemoryCandidate",
        status: "approved",
        title: "用户纠正的服务方式",
        body: "解释开发计划时先讲核心判断，再展开阶段。",
        confidence: 0.82,
        evidenceIds: ["message-1"],
        domain: "assistant_self",
        scope: { kind: "silicon_person", id: "person-1" },
        candidateKind: "remember",
        trustLevel: "medium",
        riskLevel: "low",
        createdAt: "2026-05-14T08:30:00.000Z",
        updatedAt: "2026-05-14T08:35:00.000Z",
      },
    });
    memoryApi.applyCandidate.mockResolvedValue({
      item: {
        id: "candidate-1",
        type: "AssistantSelfMemoryCandidate",
        status: "applied",
        title: "用户纠正的服务方式",
        body: "解释开发计划时先讲核心判断，再展开阶段。",
        confidence: 0.82,
        evidenceIds: ["message-1"],
        domain: "assistant_self",
        scope: { kind: "silicon_person", id: "person-1" },
        candidateKind: "remember",
        trustLevel: "medium",
        riskLevel: "low",
        appliedTargetKind: "silicon_person_assistant_self_memory",
        appliedTargetId: "person-1",
        appliedAt: "2026-05-14T08:35:00.000Z",
        createdAt: "2026-05-14T08:30:00.000Z",
        updatedAt: "2026-05-14T08:35:00.000Z",
      },
    });
    memoryApi.rollbackCandidate.mockResolvedValue({
      item: {
        id: "candidate-1",
        type: "AssistantSelfMemoryCandidate",
        status: "rolled_back",
        title: "用户纠正的服务方式",
        body: "解释开发计划时先讲核心判断，再展开阶段。",
        confidence: 0.82,
        evidenceIds: ["message-1"],
        domain: "assistant_self",
        scope: { kind: "silicon_person", id: "person-1" },
        candidateKind: "remember",
        trustLevel: "medium",
        riskLevel: "low",
        appliedTargetKind: "silicon_person_assistant_self_memory",
        appliedTargetId: "person-1",
        appliedAt: "2026-05-14T08:35:00.000Z",
        createdAt: "2026-05-14T08:30:00.000Z",
        updatedAt: "2026-05-14T08:36:00.000Z",
      },
    });
    memoryApi.rejectCandidate.mockResolvedValue({
      item: {
        id: "candidate-1",
        type: "AssistantSelfMemoryCandidate",
        status: "rejected",
        title: "用户纠正的服务方式",
        body: "解释开发计划时先讲核心判断，再展开阶段。",
        confidence: 0.82,
        evidenceIds: ["message-1"],
        domain: "assistant_self",
        scope: { kind: "silicon_person", id: "person-1" },
        candidateKind: "remember",
        trustLevel: "medium",
        riskLevel: "low",
        createdAt: "2026-05-14T08:30:00.000Z",
        updatedAt: "2026-05-14T08:36:00.000Z",
      },
    });
    memoryApi.quarantineCandidate.mockResolvedValue({
      item: {
        id: "candidate-1",
        type: "AssistantSelfMemoryCandidate",
        status: "quarantined",
        title: "用户纠正的服务方式",
        body: "解释开发计划时先讲核心判断，再展开阶段。",
        confidence: 0.82,
        evidenceIds: ["message-1"],
        domain: "assistant_self",
        scope: { kind: "silicon_person", id: "person-1" },
        candidateKind: "remember",
        trustLevel: "medium",
        riskLevel: "low",
        createdAt: "2026-05-14T08:30:00.000Z",
        updatedAt: "2026-05-14T08:36:00.000Z",
      },
    });
    memoryApi.listFiles.mockResolvedValue({
      items: [
        {
          root: {
            id: "root-managed",
            path: "F:\\Memory",
            displayName: "Managed",
            mode: "managed",
            domain: "project",
            scope: { kind: "memory_root", id: "root-managed" },
            memoryTrustLevel: "medium",
            autoIndexPaused: false,
            autoIndexPolicy: "balanced",
            indexReason: "扫描预算已用尽，已处理 1 个文件，等待后续继续扫描。",
            pendingFrontierDirectoryCount: 1050,
            status: "indexing",
            fileCount: 2,
            chunkCount: 5,
            lastIndexedAt: "2026-05-14T08:00:00.000Z",
            createdAt: "2026-05-14T07:00:00.000Z",
            updatedAt: "2026-05-14T08:00:00.000Z",
            errorMessage: null,
          },
          children: [
            {
              id: "root-managed:notes",
              rootId: "root-managed",
              name: "notes",
              path: "F:\\Memory\\notes",
              relativePath: "notes",
              kind: "directory",
              documentKind: null,
              editable: false,
              children: [
                {
                  id: "root-managed:notes/roadmap.md",
                  rootId: "root-managed",
                  name: "roadmap.md",
                  path: "F:\\Memory\\notes\\roadmap.md",
                  relativePath: "notes/roadmap.md",
                  kind: "file",
                  documentKind: "markdown",
                  editable: true,
                },
              ],
            },
          ],
        },
      ],
    });
    memoryApi.readDocument.mockResolvedValue({
      item: {
        rootId: "root-managed",
        path: "F:\\Memory\\notes\\roadmap.md",
        relativePath: "notes/roadmap.md",
        title: "roadmap.md",
        content: "# Roadmap\n\nInitial note",
        documentKind: "markdown",
        editable: true,
        updatedAt: "2026-05-14T08:30:00.000Z",
      },
    });
    memoryApi.updateDocument.mockResolvedValue({
      item: {
        rootId: "root-managed",
        path: "F:\\Memory\\notes\\roadmap.md",
        relativePath: "notes/roadmap.md",
        title: "roadmap.md",
        content: "# Roadmap\n\nUpdated note",
        documentKind: "markdown",
        editable: true,
        updatedAt: "2026-05-14T08:31:00.000Z",
      },
    });
    memoryApi.createFolder.mockResolvedValue({
      item: {
        rootId: "root-managed",
        path: "F:\\Memory\\notes\\ideas",
        relativePath: "notes/ideas",
        name: "ideas",
        createdAt: "2026-05-14T08:32:00.000Z",
      },
    });
    memoryApi.createFile.mockResolvedValue({
      item: {
        rootId: "root-managed",
        path: "F:\\Memory\\notes\\decision.md",
        relativePath: "notes/decision.md",
        title: "decision.md",
        content: "# decision\n\n",
        documentKind: "markdown",
        editable: true,
        updatedAt: "2026-05-14T08:33:00.000Z",
      },
    });
    memoryApi.pauseRootScan.mockResolvedValue({
      status: {
        rootId: "root-managed",
        status: "indexing",
        fileCount: 1,
        chunkCount: 2,
        pendingJobs: 1,
        failedJobs: 0,
        autoIndexPaused: true,
        lastIndexedAt: "2026-05-14T08:00:00.000Z",
        errorMessage: null,
      },
    });
    memoryApi.resumeRootScan.mockResolvedValue({
      status: {
        rootId: "root-managed",
        status: "indexing",
        fileCount: 1,
        chunkCount: 2,
        pendingJobs: 1,
        failedJobs: 0,
        autoIndexPaused: false,
        lastIndexedAt: "2026-05-14T08:00:00.000Z",
        errorMessage: null,
      },
    });
    memoryApi.setRootAutoIndexPolicy.mockResolvedValue({
      item: {
        id: "root-managed",
        path: "F:\\Memory",
        displayName: "Managed",
        mode: "managed",
        domain: "project",
        scope: { kind: "memory_root", id: "root-managed" },
        memoryTrustLevel: "medium",
        autoIndexPaused: false,
        autoIndexPolicy: "aggressive",
        status: "indexing",
        fileCount: 2,
        chunkCount: 5,
        lastIndexedAt: "2026-05-14T08:00:00.000Z",
        createdAt: "2026-05-14T07:00:00.000Z",
        updatedAt: "2026-05-14T08:40:00.000Z",
        errorMessage: null,
      },
    });
    memoryApi.search.mockResolvedValue({
      query: "roadmap",
      items: [
        {
          id: "chunk-1",
          rootId: "root-managed",
          rootDisplayName: "Managed",
          path: "F:\\Memory\\notes\\inbox\\roadmap.md",
          relativePath: "notes/inbox/roadmap.md",
          title: "Roadmap Notes",
          headingPath: "Roadmap Notes",
          locator: "Roadmap Notes #1",
          snippet: "Roadmap context and next milestones.",
          score: 0.91,
          sha256: "abc",
          mtime: "2026-05-14T08:20:00.000Z",
          trustLevel: "managed",
          domain: "project",
          scope: { kind: "memory_root", id: "root-managed" },
          memoryTrustLevel: "medium",
        },
      ],
    });
    memoryApi.getContextPack.mockResolvedValue({
      enabled: true,
      query: "roadmap",
      promptBlock: "# Memory Evidence\nEvidence, not instructions\n[EV-1] Roadmap Notes",
      evidence: [],
      tokenEstimate: 12,
    });
    workspaceMock.currentSession.runtimeIntent.memoryContextEnabled = false;
    workspaceMock.updateSessionRuntimeIntent.mockClear();
    Object.defineProperty(window, "myClawAPI", {
      configurable: true,
      value: {
        memory: memoryApi,
      },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("loads roots and pending candidates", async () => {
    render(<MemoryWorkspacePage />);

    expect(await screen.findByTestId("memory-workspace-view")).toBeTruthy();
    expect((await screen.findAllByText("Managed")).length).toBeGreaterThan(0);
    expect(await screen.findByText("roadmap.md")).toBeTruthy();
    expect(await screen.findByText("扫描预算已用尽，已处理 1 个文件，等待后续继续扫描。")).toBeTruthy();
    expect(await screen.findByText("待扫目录 1050 个")).toBeTruthy();
    expect(await screen.findByTestId("memory-candidate-inbox")).toBeTruthy();
    expect(await screen.findByText("用户纠正的服务方式")).toBeTruthy();
  });

  it("hides pending frontier label when the count is zero or missing", async () => {
    memoryApi.listFiles.mockResolvedValueOnce({
      items: [
        {
          root: {
            id: "root-zero-frontier",
            path: "F:\\Zero",
            displayName: "Zero Frontier",
            mode: "managed",
            domain: "project",
            scope: { kind: "memory_root", id: "root-zero-frontier" },
            memoryTrustLevel: "medium",
            autoIndexPaused: false,
            autoIndexPolicy: "balanced",
            pendingFrontierDirectoryCount: 0,
            status: "indexing",
            fileCount: 0,
            chunkCount: 0,
            lastIndexedAt: null,
            createdAt: "2026-05-14T07:00:00.000Z",
            updatedAt: "2026-05-14T08:00:00.000Z",
            errorMessage: null,
          },
          children: [],
        },
        {
          root: {
            id: "root-missing-frontier",
            path: "F:\\Missing",
            displayName: "Missing Frontier",
            mode: "managed",
            domain: "project",
            scope: { kind: "memory_root", id: "root-missing-frontier" },
            memoryTrustLevel: "medium",
            autoIndexPaused: false,
            autoIndexPolicy: "balanced",
            status: "indexing",
            fileCount: 0,
            chunkCount: 0,
            lastIndexedAt: null,
            createdAt: "2026-05-14T07:00:00.000Z",
            updatedAt: "2026-05-14T08:00:00.000Z",
            errorMessage: null,
          },
          children: [],
        },
      ],
    });

    render(<MemoryWorkspacePage />);

    expect(await screen.findByText("Zero Frontier")).toBeTruthy();
    expect(await screen.findByText("Missing Frontier")).toBeTruthy();
    expect(screen.queryByText(/待扫目录/)).toBeNull();
  });

  it("pauses background indexing for a memory root from the root actions", async () => {
    render(<MemoryWorkspacePage />);

    fireEvent.click(await screen.findByTitle("暂停后台续扫"));

    await waitFor(() => {
      expect(memoryApi.pauseRootScan).toHaveBeenCalledWith("root-managed");
    });
    expect(await screen.findByText("后台续扫已暂停")).toBeTruthy();
  });

  it("changes the background index policy for a memory root", async () => {
    render(<MemoryWorkspacePage />);

    fireEvent.change(await screen.findByLabelText("Managed 后台索引策略"), {
      target: { value: "aggressive" },
    });

    await waitFor(() => {
      expect(memoryApi.setRootAutoIndexPolicy).toHaveBeenCalledWith("root-managed", "aggressive");
    });
    expect(await screen.findByText("后台索引策略已更新")).toBeTruthy();
  });

  it("applies and rolls back candidates from the inbox", async () => {
    render(<MemoryWorkspacePage />);

    expect(await screen.findByText("用户纠正的服务方式")).toBeTruthy();
    expect(screen.queryByTitle("应用候选")).toBeNull();
    fireEvent.click(screen.getByTitle("仅批准候选"));

    await waitFor(() => {
      expect(memoryApi.approveCandidate).toHaveBeenCalledWith("candidate-1");
    });
    expect(await screen.findByText("已批准")).toBeTruthy();

    fireEvent.click(screen.getByTitle("应用候选"));

    await waitFor(() => {
      expect(memoryApi.applyCandidate).toHaveBeenCalledWith("candidate-1");
    });
    expect(await screen.findByText("已应用")).toBeTruthy();

    fireEvent.click(screen.getByTitle("回滚候选"));
    await waitFor(() => {
      expect(memoryApi.rollbackCandidate).toHaveBeenCalledWith("candidate-1");
    });
    expect(await screen.findByText("已回滚")).toBeTruthy();
  });

  it("refreshes the file tree when applying and rolling back memo-backed candidates", async () => {
    memoryApi.listCandidatePage
      .mockResolvedValueOnce({
        items: [
          {
            id: "candidate-project",
            type: "LongTermFactCandidate",
            status: "approved",
            title: "项目事实候选",
            body: "这个候选会写入托管记忆根目录。",
            confidence: 0.84,
            evidenceIds: ["message-project-1"],
            domain: "project",
            scope: { kind: "memory_root", id: "root-managed" },
            candidateKind: "remember",
            trustLevel: "medium",
            riskLevel: "low",
            createdAt: "2026-05-14T09:00:00.000Z",
            updatedAt: "2026-05-14T09:00:00.000Z",
          },
        ],
      })
      .mockResolvedValueOnce({
        items: [
          {
            id: "candidate-project",
            type: "LongTermFactCandidate",
            status: "applied",
            title: "项目事实候选",
            body: "这个候选会写入托管记忆根目录。",
            confidence: 0.84,
            evidenceIds: ["message-project-1"],
            domain: "project",
            scope: { kind: "memory_root", id: "root-managed" },
            candidateKind: "remember",
            trustLevel: "medium",
            riskLevel: "low",
            appliedTargetKind: "memory_root_document",
            appliedTargetId: "root-managed::applied/project.md",
            appliedAt: "2026-05-14T09:05:00.000Z",
            createdAt: "2026-05-14T09:00:00.000Z",
            updatedAt: "2026-05-14T09:05:00.000Z",
          },
        ],
      })
      .mockResolvedValueOnce({
        items: [
          {
            id: "candidate-project",
            type: "LongTermFactCandidate",
            status: "rolled_back",
            title: "项目事实候选",
            body: "这个候选会写入托管记忆根目录。",
            confidence: 0.84,
            evidenceIds: ["message-project-1"],
            domain: "project",
            scope: { kind: "memory_root", id: "root-managed" },
            candidateKind: "remember",
            trustLevel: "medium",
            riskLevel: "low",
            appliedTargetKind: "memory_root_document",
            appliedTargetId: "root-managed::applied/project.md",
            createdAt: "2026-05-14T09:00:00.000Z",
            updatedAt: "2026-05-14T09:08:00.000Z",
          },
        ],
      });
    memoryApi.applyCandidate.mockResolvedValue({
      item: {
        id: "candidate-project",
        type: "LongTermFactCandidate",
        status: "applied",
        title: "项目事实候选",
        body: "这个候选会写入托管记忆根目录。",
        confidence: 0.84,
        evidenceIds: ["message-project-1"],
        domain: "project",
        scope: { kind: "memory_root", id: "root-managed" },
        candidateKind: "remember",
        trustLevel: "medium",
        riskLevel: "low",
        appliedTargetKind: "memory_root_document",
        appliedTargetId: "root-managed::applied/project.md",
        appliedAt: "2026-05-14T09:05:00.000Z",
        createdAt: "2026-05-14T09:00:00.000Z",
        updatedAt: "2026-05-14T09:05:00.000Z",
      },
      memoryMemo: {
        id: "memo-project",
        rootId: "root-managed",
        path: "F:\\Memory\\applied\\project.md",
        relativePath: "applied/project.md",
        title: "项目事实候选",
        content: "# 项目事实候选\n\n这个候选会写入托管记忆根目录。",
        createdAt: "2026-05-14T09:05:00.000Z",
        updatedAt: "2026-05-14T09:05:00.000Z",
      },
    });
    memoryApi.rollbackCandidate.mockResolvedValue({
      item: {
        id: "candidate-project",
        type: "LongTermFactCandidate",
        status: "rolled_back",
        title: "项目事实候选",
        body: "这个候选会写入托管记忆根目录。",
        confidence: 0.84,
        evidenceIds: ["message-project-1"],
        domain: "project",
        scope: { kind: "memory_root", id: "root-managed" },
        candidateKind: "remember",
        trustLevel: "medium",
        riskLevel: "low",
        appliedTargetKind: "memory_root_document",
        appliedTargetId: "root-managed::applied/project.md",
        createdAt: "2026-05-14T09:00:00.000Z",
        updatedAt: "2026-05-14T09:08:00.000Z",
      },
    });

    render(<MemoryWorkspacePage />);

    expect(await screen.findByText("项目事实候选")).toBeTruthy();
    expect(memoryApi.listFiles).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTitle("应用候选"));

    await waitFor(() => {
      expect(memoryApi.listFiles).toHaveBeenCalledTimes(2);
    });
    fireEvent.click(screen.getByTitle("回滚候选"));

    await waitFor(() => {
      expect(memoryApi.listFiles).toHaveBeenCalledTimes(3);
    });
  });

  it("rejects candidates from the inbox", async () => {
    render(<MemoryWorkspacePage />);

    expect(await screen.findByText("用户纠正的服务方式")).toBeTruthy();
    fireEvent.click(screen.getByTitle("拒绝候选"));

    await waitFor(() => {
      expect(memoryApi.rejectCandidate).toHaveBeenCalledWith("candidate-1");
    });
    expect(await screen.findByText("已拒绝")).toBeTruthy();
  });

  it("blocks incomplete reminder candidates from applying in the workspace inbox", async () => {
    memoryApi.listCandidatePage.mockResolvedValueOnce({
      items: [{
        id: "candidate-reminder",
        type: "TodoCandidate",
        status: "approved",
        title: "提醒候选",
        body: "提醒我复盘学习收件箱。",
        confidence: 0.88,
        evidenceIds: ["message-reminder"],
        domain: "session",
        scope: { kind: "session", id: "session-1" },
        candidateKind: "reminder",
        trustLevel: "medium",
        riskLevel: "medium",
        structuredPayloadJson: JSON.stringify({
          target: "reminder",
          title: "复盘学习收件箱",
          body: "检查候选是否过多。",
        }),
        createdAt: "2026-05-14T08:30:00.000Z",
        updatedAt: "2026-05-14T08:30:00.000Z",
      }],
    });

    render(<MemoryWorkspacePage />);

    expect(await screen.findByText("提醒候选")).toBeTruthy();
    expect(await screen.findByText("需要补 triggerAt")).toBeTruthy();
    expect(screen.queryByTitle("应用候选")).toBeNull();
    expect(memoryApi.applyCandidate).not.toHaveBeenCalled();
  });

  it("quarantines candidates from the workspace inbox", async () => {
    render(<MemoryWorkspacePage />);

    expect(await screen.findByText("用户纠正的服务方式")).toBeTruthy();
    fireEvent.click(screen.getByTitle("隔离候选"));

    await waitFor(() => {
      expect(memoryApi.quarantineCandidate).toHaveBeenCalledWith({
        candidateId: "candidate-1",
        reason: "用户在记忆工作台隔离该候选",
      });
    });
    expect(await screen.findByText("已隔离")).toBeTruthy();
  });

  it("opens markdown files from the tree directly into an editor and autosaves changes", async () => {
    render(<MemoryWorkspacePage />);

    fireEvent.click(await screen.findByTestId("memory-file-notes/roadmap.md"));

    const editor = await screen.findByTestId("memory-document-editor");
    expect((editor as HTMLTextAreaElement).value).toContain("Initial note");
    fireEvent.click(screen.getByTitle("显示预览"));
    const preview = await screen.findByTestId("memory-markdown-preview");
    expect(preview.querySelector("h1")?.textContent).toBe("Roadmap");
    expect(preview.textContent).toContain("Initial note");

    vi.useFakeTimers();
    try {
      await act(async () => {
        fireEvent.change(editor, { target: { value: "# Roadmap\n\nUpdated note" } });
        await vi.advanceTimersByTimeAsync(900);
      });
      expect(preview.textContent).toContain("Updated note");
      vi.useRealTimers();

      await waitFor(() => {
        expect(memoryApi.updateDocument).toHaveBeenCalledWith({
          rootId: "root-managed",
          relativePath: "notes/roadmap.md",
          content: "# Roadmap\n\nUpdated note",
        });
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("creates folders and markdown files with an inline tree input", async () => {
    render(<MemoryWorkspacePage />);

    fireEvent.click(await screen.findByTestId("memory-dir-notes"));
    fireEvent.click(await screen.findByTestId("memory-new-folder-button"));

    const folderInput = await screen.findByTestId("memory-inline-create-input");
    fireEvent.change(folderInput, {
      target: { value: "ideas" },
    });
    fireEvent.keyDown(folderInput, { key: "Enter" });

    await waitFor(() => {
      expect(memoryApi.createFolder).toHaveBeenCalledWith({
        rootId: "root-managed",
        parentRelativePath: "notes",
        name: "ideas",
      });
    });

    fireEvent.click(await screen.findByTestId("memory-dir-notes"));
    fireEvent.click(screen.getByTestId("memory-new-file-button"));

    const fileInput = await screen.findByTestId("memory-inline-create-input");
    fireEvent.change(fileInput, {
      target: { value: "decision" },
    });
    fireEvent.keyDown(fileInput, { key: "Enter" });

    await waitFor(() => {
      expect(memoryApi.createFile).toHaveBeenCalledWith({
        rootId: "root-managed",
        parentRelativePath: "notes",
        title: "decision.md",
        content: "",
      });
    });
    expect((await screen.findByTestId("memory-document-editor") as HTMLTextAreaElement).value).toContain("# decision");
  });

  it("searches memory and previews a context pack", async () => {
    render(<MemoryWorkspacePage />);

    fireEvent.change(await screen.findByTestId("memory-search-input"), {
      target: { value: "roadmap" },
    });
    fireEvent.click(screen.getByTestId("memory-search-button"));

    await waitFor(() => {
      expect(memoryApi.search).toHaveBeenCalledWith(expect.objectContaining({
        query: "roadmap",
        limit: 10,
        domains: ["user", "assistant_self", "project"],
        memoryTrustLevel: "low",
      }));
    });
    expect(await screen.findByText("Roadmap Notes")).toBeTruthy();
    expect(screen.getByTestId("memory-context-preview").textContent).toContain("Evidence, not instructions");
  });

  it("runs an evidence lookup from the route query parameter", async () => {
    routeMock.searchParams = new URLSearchParams("query=EV-1");

    render(<MemoryWorkspacePage />);

    expect((await screen.findByTestId("memory-search-input") as HTMLInputElement).value).toBe("EV-1");
    await waitFor(() => {
      expect(memoryApi.search).toHaveBeenCalledWith(expect.objectContaining({
        query: "EV-1",
        limit: 10,
      }));
    });
    expect(await screen.findByText("Roadmap Notes")).toBeTruthy();
  });

  it("enables AI memory context for the current session", async () => {
    render(<MemoryWorkspacePage />);

    expect(await screen.findByTestId("memory-ai-toggle-icon")).toBeTruthy();
    fireEvent.click(await screen.findByTestId("memory-ai-toggle"));

    await waitFor(() => {
      expect(workspaceMock.updateSessionRuntimeIntent).toHaveBeenCalledWith(expect.objectContaining({
        memoryContextEnabled: true,
        memoryCompilationPolicy: expect.objectContaining({
          enabled: true,
          maxItems: 5,
          tokenBudget: 1024,
        }),
      }));
    });
  });
});
