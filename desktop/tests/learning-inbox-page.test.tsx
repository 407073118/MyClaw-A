/** @vitest-environment jsdom */

import { readFileSync } from "node:fs";

import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import LearningInboxPage from "../src/renderer/pages/LearningInboxPage";

const routeMocks = vi.hoisted(() => ({
  navigateMock: vi.fn(),
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => routeMocks.navigateMock,
}));

const baseCandidates = [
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
  {
    id: "candidate-2",
    type: "LongTermFactCandidate",
    status: "approved",
    title: "项目注释约定",
    body: "项目默认使用中文注释，并保留全面中文日志。",
    confidence: 0.9,
    evidenceIds: ["message-2"],
    domain: "project",
    scope: { kind: "project", id: "project-1" },
    candidateKind: "remember",
    trustLevel: "verified",
    riskLevel: "low",
    createdAt: "2026-05-14T08:31:00.000Z",
    updatedAt: "2026-05-14T08:31:00.000Z",
  },
] as const;

const memoryApi = {
  listCandidates: vi.fn(),
  listCandidatePage: vi.fn(),
  getLearningMetrics: vi.fn(),
  exportMemoryArchive: vi.fn(),
  editCandidate: vi.fn(),
  approveCandidate: vi.fn(),
  applyCandidate: vi.fn(),
  rollbackCandidate: vi.fn(),
  rejectCandidate: vi.fn(),
  bulkDismissCandidates: vi.fn(),
  quarantineCandidate: vi.fn(),
};

const zeroPromptBudget = {
  totalContextTokensP95: 0,
  totalContextTokensP99: 0,
  memorySectionTokensP95: 0,
  memorySectionTokensP99: 0,
  memorySectionRatioP95: 0,
  memorySectionRatioP99: 0,
  injectedMemoryCountP95: 0,
  injectedMemoryCountP99: 0,
  promptCacheHitRate: 0,
};

const mainChatPromptBudget = {
  totalContextTokensP95: 4000,
  totalContextTokensP99: 4000,
  memorySectionTokensP95: 400,
  memorySectionTokensP99: 400,
  memorySectionRatioP95: 0.1,
  memorySectionRatioP99: 0.1,
  injectedMemoryCountP95: 4,
  injectedMemoryCountP99: 4,
  promptCacheHitRate: 0.5,
};

describe("LearningInboxPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    memoryApi.listCandidates.mockResolvedValue({ items: [...baseCandidates] });
    memoryApi.listCandidatePage.mockResolvedValue({
      items: [...baseCandidates],
      limit: 100,
      offset: 0,
      hasMore: false,
      nextCursor: null,
      totalCount: 2,
    });
    memoryApi.getLearningMetrics.mockResolvedValue({
      snapshot: {
        generatedAt: "2026-05-14T08:35:00.000Z",
        candidateTotal: 2,
        pendingBacklog: 1,
        averagePendingAgeHours: 1,
        adoptionRate: 0.5,
        rejectionRate: 0,
        dismissRate: 0,
        quarantineRate: 0,
        rollbackRate: 0.25,
        scopeInterferenceRate: 0,
        statusCounts: {
          pending: 1,
          approved: 1,
          rejected: 0,
          dismissed: 0,
          quarantined: 0,
          applied: 0,
          rolled_back: 0,
        },
        domainCounts: { assistant_self: 1, project: 1 },
        promptBudget: mainChatPromptBudget,
        promptBudgetBySource: {
          main_chat: mainChatPromptBudget,
          silicon_person_chat: {
            ...zeroPromptBudget,
            totalContextTokensP95: 5000,
            totalContextTokensP99: 5000,
            memorySectionTokensP95: 1000,
            memorySectionTokensP99: 1000,
            memorySectionRatioP95: 0.2,
            memorySectionRatioP99: 0.2,
            injectedMemoryCountP95: 6,
            injectedMemoryCountP99: 6,
          },
          plan_mode: zeroPromptBudget,
          schedule_job: zeroPromptBudget,
          awareness_review: zeroPromptBudget,
        },
        recommendations: [],
      },
    });
    memoryApi.exportMemoryArchive.mockResolvedValue({
      archive: {
        fileName: "myclaw-memory-all-2026-05-14.md",
        content: "# MyClaw Memory Archive",
        exportedAt: "2026-05-14T08:35:00.000Z",
        candidateCount: 2,
      },
    });
    memoryApi.editCandidate.mockImplementation(async (input) => ({
      item: {
        ...baseCandidates[0],
        title: input.title,
        body: input.body,
        structuredPayloadJson: input.structuredPayloadJson,
        updatedAt: "2026-05-14T08:40:00.000Z",
      },
    }));
    memoryApi.approveCandidate.mockResolvedValue({ item: { ...baseCandidates[0], status: "approved" } });
    memoryApi.applyCandidate.mockResolvedValue({
      item: {
        ...baseCandidates[1],
        status: "applied",
        appliedTargetKind: "memory_memo",
        appliedTargetId: "memo-1",
      },
    });
    memoryApi.rollbackCandidate.mockResolvedValue({ item: { ...baseCandidates[1], status: "rolled_back" } });
    memoryApi.rejectCandidate.mockResolvedValue({ item: { ...baseCandidates[0], status: "rejected" } });
    memoryApi.bulkDismissCandidates.mockImplementation(async (input) => ({
      items: input.candidateIds.map((id: string) => ({
        ...(baseCandidates.find((candidate) => candidate.id === id) ?? baseCandidates[0]),
        id,
        status: "dismissed",
      })),
      count: input.candidateIds.length,
    }));
    memoryApi.quarantineCandidate.mockResolvedValue({ item: { ...baseCandidates[0], status: "quarantined", candidateKind: "quarantine" } });
    Object.defineProperty(window, "myClawAPI", {
      value: { memory: memoryApi },
      configurable: true,
    });
  });

  afterEach(() => {
    cleanup();
    routeMocks.navigateMock.mockReset();
  });

  it("loads candidates grouped by memory domain", async () => {
    render(React.createElement(LearningInboxPage));

    expect(await screen.findByTestId("learning-candidate-candidate-1")).toBeTruthy();
    expect(screen.getAllByText("助手").length).toBeGreaterThan(0);
    expect(screen.getAllByText("项目").length).toBeGreaterThan(0);
    expect(screen.getByText("50%")).toBeTruthy();
    expect(screen.getByText("采纳率")).toBeTruthy();
    expect(screen.getByText("助手 p95")).toBeTruthy();
    expect(screen.getByText("20%")).toBeTruthy();
    expect(memoryApi.getLearningMetrics).toHaveBeenCalledTimes(1);
    expect(memoryApi.listCandidatePage).toHaveBeenCalledWith({ limit: 100, offset: 0, includeTotal: true });
    expect(screen.getByText("总候选")).toBeTruthy();
    expect(screen.getByText("用户纠正的服务方式")).toBeTruthy();
    expect(screen.getByText("项目注释约定")).toBeTruthy();
  });

  it("keeps inbox header metrics and actions from collapsing into vertical text", async () => {
    const { container } = render(React.createElement(LearningInboxPage));

    expect(await screen.findByTestId("learning-candidate-candidate-1")).toBeTruthy();
    expect(container.querySelector(".learning-inbox-actions .learning-inbox-metrics")).toBeTruthy();
    expect(container.querySelector(".learning-inbox-actions .learning-inbox-toolbar")).toBeTruthy();

    const cssText = container.querySelector("style")?.textContent ?? "";
    expect(cssText).toMatch(/\.learning-stat\s*\{[^}]*flex:\s*0 0 auto;[^}]*white-space:\s*nowrap;/);
    expect(cssText).toMatch(/\.learning-stat span\s*\{[^}]*white-space:\s*nowrap;/);
    expect(cssText).toMatch(/\.learning-inbox-toolbar \.btn-toolbar\s*\{[^}]*white-space:\s*nowrap;/);
    expect(cssText).toMatch(/\.learning-inbox-page \.page-header--sticky\s*\{[^}]*flex-direction:\s*column;/);
    expect(cssText).toMatch(/\.learning-inbox-actions\s*\{[^}]*width:\s*100%;[^}]*justify-content:\s*flex-start;/);
  });

  it("keeps shared toolbar button labels on one line inside flex layouts", () => {
    const globalCss = readFileSync("src/renderer/styles/global.css", "utf8");

    expect(globalCss).toMatch(/\.btn-primary\s*\{[^}]*flex-shrink:\s*0;[^}]*white-space:\s*nowrap;/);
    expect(globalCss).toMatch(/\.btn-toolbar\s*\{[^}]*flex-shrink:\s*0;[^}]*white-space:\s*nowrap;/);
    expect(globalCss).toMatch(/\.btn-ghost\s*\{[^}]*flex-shrink:\s*0;[^}]*white-space:\s*nowrap;/);
  });

  it("shows the exact assistant self-memory target before approval", async () => {
    render(React.createElement(LearningInboxPage));

    const row = await screen.findByTestId("learning-candidate-candidate-1");
    expect(within(row).getByText("写入：助手自我记忆 · silicon_person/person-1")).toBeTruthy();
  });

  it("shows manual automation recovery controls from awareness review payloads", async () => {
    memoryApi.listCandidatePage.mockResolvedValueOnce({
      items: [{
        ...baseCandidates[0],
        id: "candidate-recovery",
        type: "LongTermFactCandidate",
        title: "自动任务连续失败复盘",
        body: "自动任务「每日检查自动化」连续失败 3 次，需要人工复核。",
        domain: "workflow",
        candidateKind: "skill_draft",
        structuredPayloadJson: JSON.stringify({
          target: "skillDraft",
          source: "awareness_review",
          sourceKind: "schedule_job",
          requiresManualRecovery: true,
          recoveryTargetKind: "schedule_job",
          recoveryTargetId: "job-1",
          failureCount: 3,
          recommendedActions: ["inspect_last_failure", "check_configuration", "restore_when_fixed"],
          automationControlPath: "/time/jobs/job-1",
        }),
      }],
      limit: 100,
      offset: 0,
      hasMore: false,
      nextCursor: null,
      totalCount: 1,
    });

    render(React.createElement(LearningInboxPage));

    const row = await screen.findByTestId("learning-candidate-candidate-recovery");
    expect(within(row).getByText("自动化故障")).toBeTruthy();
    expect(within(row).getByText("连续失败 3 次")).toBeTruthy();

    fireEvent.click(within(row).getByTestId("learning-manual-recovery-candidate-recovery"));
    expect(routeMocks.navigateMock).toHaveBeenCalledWith("/time/jobs/job-1");
  });

  it("shows manual recovery metadata without a navigation action when automation path is unsafe", async () => {
    memoryApi.listCandidatePage.mockResolvedValueOnce({
      items: [{
        ...baseCandidates[0],
        id: "candidate-recovery-unsafe-path",
        type: "LongTermFactCandidate",
        title: "自动任务连续失败但路径异常",
        body: "自动任务「外部同步」连续失败 4 次，需要人工复核。",
        domain: "workflow",
        candidateKind: "skill_draft",
        structuredPayloadJson: JSON.stringify({
          target: "skillDraft",
          source: "awareness_review",
          sourceKind: "schedule_job",
          requiresManualRecovery: true,
          recoveryTargetKind: "schedule_job",
          recoveryTargetId: "job-unsafe",
          failureCount: 4,
          automationControlPath: "https://example.com/time/jobs/job-unsafe",
        }),
      }],
      limit: 100,
      offset: 0,
      hasMore: false,
      nextCursor: null,
      totalCount: 1,
    });

    render(React.createElement(LearningInboxPage));

    const row = await screen.findByTestId("learning-candidate-candidate-recovery-unsafe-path");
    expect(within(row).getByText("自动化故障")).toBeTruthy();
    expect(within(row).getByText("连续失败 4 次")).toBeTruthy();
    expect(within(row).queryByTestId("learning-manual-recovery-candidate-recovery-unsafe-path")).toBeNull();
    expect(routeMocks.navigateMock).not.toHaveBeenCalled();
  });

  it("loads and prioritizes cross-page manual recovery candidates on first inbox paint", async () => {
    const ordinaryCandidates = Array.from({ length: 100 }, (_, index) => ({
      ...baseCandidates[0],
      id: `candidate-ordinary-${index}`,
      title: `普通候选 ${index + 1}`,
      body: "普通学习候选，可以留在收件箱里按节奏处理。",
      createdAt: `2026-05-14T08:${String(index).padStart(2, "0")}:00.000Z`,
      updatedAt: `2026-05-14T08:${String(index).padStart(2, "0")}:00.000Z`,
    }));
    memoryApi.listCandidatePage.mockImplementation(async (input?: { cursor?: string | null }) => {
      if (input?.cursor === "cursor-urgent-recovery") {
        return {
          items: [{
            ...baseCandidates[0],
            id: "candidate-cross-page-recovery",
            type: "LongTermFactCandidate",
            status: "pending",
            title: "跨页自动任务连续失败复盘",
            body: "自动任务「夜间同步」连续失败 5 次，需要人工复核。",
            domain: "workflow",
            candidateKind: "skill_draft",
            structuredPayloadJson: JSON.stringify({
              target: "skillDraft",
              source: "awareness_review",
              sourceKind: "schedule_job",
              requiresManualRecovery: true,
              recoveryTargetKind: "schedule_job",
              recoveryTargetId: "job-cross-page",
              failureCount: 5,
              automationControlPath: "/time/jobs/job-cross-page",
            }),
            createdAt: "2026-05-14T07:30:00.000Z",
            updatedAt: "2026-05-14T07:30:00.000Z",
          }],
          limit: 100,
          hasMore: false,
          nextCursor: null,
        };
      }
      return {
        items: ordinaryCandidates,
        limit: 100,
        offset: 0,
        hasMore: true,
        nextCursor: "cursor-urgent-recovery",
        totalCount: 101,
      };
    });

    render(React.createElement(LearningInboxPage));

    const recoveryRow = await screen.findByTestId("learning-candidate-candidate-cross-page-recovery");
    expect(memoryApi.listCandidatePage).toHaveBeenNthCalledWith(2, {
      limit: 100,
      cursor: "cursor-urgent-recovery",
    });
    expect(within(recoveryRow).getByText("自动化故障")).toBeTruthy();
    expect(within(recoveryRow).getByText("连续失败 5 次")).toBeTruthy();
    const visibleTitles = Array.from(document.querySelectorAll(".learning-candidate-row .list-row__title"))
      .map((node) => node.textContent);
    expect(visibleTitles.slice(0, 2)).toEqual(["跨页自动任务连续失败复盘", "普通候选 1"]);

    fireEvent.click(within(recoveryRow).getByTestId("learning-manual-recovery-candidate-cross-page-recovery"));
    expect(routeMocks.navigateMock).toHaveBeenCalledWith("/time/jobs/job-cross-page");
  });

  it("shows skipped automation adjustment controls from awareness review payloads", async () => {
    memoryApi.listCandidatePage.mockResolvedValueOnce({
      items: [{
        ...baseCandidates[0],
        id: "candidate-skip-missed",
        type: "LongTermFactCandidate",
        title: "自动任务错过触发复盘",
        body: "自动任务「晨间巡检自动化」因错过触发策略连续跳过 2 次。",
        domain: "workflow",
        candidateKind: "skill_draft",
        trustLevel: "low",
        riskLevel: "medium",
        structuredPayloadJson: JSON.stringify({
          target: "skillDraft",
          source: "awareness_review",
          sourceKind: "schedule_job_skip_missed",
          requiresScheduleAdjustment: true,
          adjustmentTargetKind: "schedule_job",
          adjustmentTargetId: "job-2",
          skipCount: 2,
          recommendedActions: ["inspect_skip_history", "adjust_wake_policy", "convert_to_manual_confirmation"],
          automationControlPath: "/time/jobs/job-2",
        }),
      }],
      limit: 100,
      offset: 0,
      hasMore: false,
      nextCursor: null,
      totalCount: 1,
    });

    render(React.createElement(LearningInboxPage));

    const row = await screen.findByTestId("learning-candidate-candidate-skip-missed");
    expect(within(row).getByText("错过触发")).toBeTruthy();
    expect(within(row).getByText("连续错过触发 2 次")).toBeTruthy();

    fireEvent.click(within(row).getByTestId("learning-schedule-adjustment-candidate-skip-missed"));
    expect(routeMocks.navigateMock).toHaveBeenCalledWith("/time/jobs/job-2");
  });

  it("loads older candidates from the next inbox page", async () => {
    memoryApi.listCandidatePage
      .mockResolvedValueOnce({
        items: [baseCandidates[0]],
        limit: 100,
        offset: 0,
        hasMore: true,
        nextCursor: "cursor-1",
        totalCount: 2,
      })
      .mockResolvedValueOnce({
        items: [{
          ...baseCandidates[1],
          id: "candidate-older",
          title: "更早的项目约定",
        }],
        limit: 100,
        hasMore: false,
        nextCursor: null,
      });

    render(React.createElement(LearningInboxPage));

    expect(await screen.findByText("用户纠正的服务方式")).toBeTruthy();
    fireEvent.click(screen.getByTestId("learning-inbox-load-more"));

    await waitFor(() => expect(memoryApi.listCandidatePage).toHaveBeenLastCalledWith({ limit: 100, cursor: "cursor-1" }));
    expect(await screen.findByText("更早的项目约定")).toBeTruthy();
    expect(screen.queryByTestId("learning-inbox-load-more")).toBeNull();
  });

  it("keeps loaded candidates visible when loading the next page fails", async () => {
    memoryApi.listCandidatePage
      .mockResolvedValueOnce({
        items: [baseCandidates[0]],
        limit: 100,
        offset: 0,
        hasMore: true,
        nextCursor: "cursor-1",
        totalCount: 2,
      })
      .mockRejectedValueOnce(new Error("分页读取失败"));

    render(React.createElement(LearningInboxPage));

    expect(await screen.findByText("用户纠正的服务方式")).toBeTruthy();
    fireEvent.click(screen.getByTestId("learning-inbox-load-more"));

    expect(await screen.findByText("分页读取失败")).toBeTruthy();
    expect(screen.getByText("用户纠正的服务方式")).toBeTruthy();
  });

  it("exports the learning archive from the inbox toolbar", async () => {
    const createObjectURL = vi.fn(() => "blob:learning-archive");
    const revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    Object.defineProperty(URL, "createObjectURL", { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: revokeObjectURL, configurable: true });

    render(React.createElement(LearningInboxPage));

    await screen.findByTestId("learning-candidate-candidate-1");
    fireEvent.click(screen.getByText("导出"));

    await waitFor(() => expect(memoryApi.exportMemoryArchive).toHaveBeenCalledTimes(1));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:learning-archive");
    expect(await screen.findByText("已导出 2 条记忆候选")).toBeTruthy();
    clickSpy.mockRestore();
  });

  it("edits candidate content before applying long-term memory", async () => {
    render(React.createElement(LearningInboxPage));

    const row = await screen.findByTestId("learning-candidate-candidate-1");
    fireEvent.click(within(row).getByText("编辑"));
    fireEvent.change(screen.getByDisplayValue("用户纠正的服务方式"), {
      target: { value: "先讲核心判断" },
    });
    fireEvent.change(screen.getByDisplayValue("解释开发计划时先讲核心判断，再展开阶段。"), {
      target: { value: "复杂计划先给核心判断，再展开阶段。" },
    });
    fireEvent.click(screen.getByText("保存"));

    await waitFor(() => expect(memoryApi.editCandidate).toHaveBeenCalledWith({
      candidateId: "candidate-1",
      title: "先讲核心判断",
      body: "复杂计划先给核心判断，再展开阶段。",
      structuredPayloadJson: null,
    }));
    expect(await screen.findByText("先讲核心判断")).toBeTruthy();
  });

  it("bulk dismisses selected candidates from the review queue", async () => {
    render(React.createElement(LearningInboxPage));

    await screen.findByTestId("learning-candidate-candidate-1");
    fireEvent.click(screen.getByLabelText("选择候选 用户纠正的服务方式"));
    fireEvent.click(screen.getByLabelText("选择候选 项目注释约定"));
    fireEvent.click(screen.getByText("批量忽略"));

    await waitFor(() => expect(memoryApi.bulkDismissCandidates).toHaveBeenCalledWith({
      candidateIds: ["candidate-1", "candidate-2"],
      reason: "用户在学习收件箱批量忽略",
    }));
    expect(await screen.findByText("已忽略 2 条候选")).toBeTruthy();
  });

  it("applies approved candidates and quarantines suspicious ones", async () => {
    render(React.createElement(LearningInboxPage));

    const approvedRow = await screen.findByTestId("learning-candidate-candidate-2");
    fireEvent.click(within(approvedRow).getByText("应用"));

    await waitFor(() => expect(memoryApi.applyCandidate).toHaveBeenCalledWith("candidate-2"));
    expect((await screen.findAllByText("已应用")).length).toBeGreaterThan(0);

    const pendingRow = await screen.findByTestId("learning-candidate-candidate-1");
    fireEvent.click(within(pendingRow).getByText("隔离"));

    await waitFor(() => expect(memoryApi.quarantineCandidate).toHaveBeenCalledWith({
      candidateId: "candidate-1",
      reason: "用户在学习收件箱隔离该候选",
    }));
    expect((await screen.findAllByText("已隔离")).length).toBeGreaterThan(0);
  });

  it("blocks reminder apply until structured trigger time is provided", async () => {
    memoryApi.listCandidatePage.mockResolvedValueOnce({
      items: [{
        ...baseCandidates[1],
        id: "candidate-reminder",
        type: "TodoCandidate",
        title: "提醒候选",
        body: "提醒我复盘学习收件箱。",
        candidateKind: "reminder",
        structuredPayloadJson: JSON.stringify({
          target: "reminder",
          title: "复盘学习收件箱",
          body: "检查候选是否过多。",
        }),
      }],
    });

    render(React.createElement(LearningInboxPage));

    const row = await screen.findByTestId("learning-candidate-candidate-reminder");
    expect(within(row).getByText("需要补 triggerAt")).toBeTruthy();
    expect(within(row).getByText("待补充")).toBeTruthy();
    expect(within(row).queryByText("应用")).toBeNull();

    fireEvent.click(within(row).getByText("待补充"));
    expect(memoryApi.applyCandidate).not.toHaveBeenCalled();
  });

  it("blocks standing order apply until allowed actions are provided", async () => {
    memoryApi.listCandidatePage.mockResolvedValueOnce({
      items: [{
        ...baseCandidates[1],
        id: "candidate-order",
        title: "长期授权候选",
        body: "允许低风险日程通知。",
        candidateKind: "standing_order",
        structuredPayloadJson: JSON.stringify({
          target: "standingOrder",
          name: "允许低风险通知",
          intent: "值守发现低风险异常时通知用户。",
        }),
      }],
    });

    render(React.createElement(LearningInboxPage));

    const row = await screen.findByTestId("learning-candidate-candidate-order");
    expect(within(row).getByText("需要补 allowedActions")).toBeTruthy();
    expect(within(row).getByText("待补充")).toBeTruthy();
    expect(within(row).queryByText("应用")).toBeNull();
    expect(memoryApi.applyCandidate).not.toHaveBeenCalled();
  });
});
