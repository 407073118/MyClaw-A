/** @vitest-environment jsdom */

import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { LongRunRecord } from "@shared/contracts";

import LongRunActionRows from "../src/renderer/components/time/LongRunActionRows";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** 构造后台长运行记录，保持测试只关心用户可操作字段。 */
function createLongRunRecord(overrides: Partial<LongRunRecord>): LongRunRecord {
  return {
    id: "ledger-1",
    kind: "schedule_job",
    sourceId: "job-1",
    sourceTitle: "每日复盘",
    scope: { kind: "personal" },
    status: "running",
    startedAt: "2026-04-20T07:00:00.000Z",
    deliveryStatus: "not_required",
    createdAt: "2026-04-20T07:00:00.000Z",
    updatedAt: "2026-04-20T07:00:00.000Z",
    ...overrides,
  };
}

/** 安装 longRun IPC mock，让组件测试不依赖 Electron runtime。 */
function installLongRunApi(records: LongRunRecord[], overrides: {
  cancel?: ReturnType<typeof vi.fn>;
  retry?: ReturnType<typeof vi.fn>;
} = {}) {
  const list = vi.fn(async () => ({ items: records }));
  const cancel = overrides.cancel ?? vi.fn(async () => ({ ok: true, cancelledActiveRun: true }));
  const retry = overrides.retry ?? vi.fn(async () => ({ ok: true }));
  Object.defineProperty(window, "myClawAPI", {
    value: {
      longRun: { list, cancel, retry },
    },
    configurable: true,
  });
  return { list, cancel, retry };
}

describe("LongRunActionRows", () => {
  it("shows actionable long-run records and retries failed work", async () => {
    const failed = createLongRunRecord({
      id: "ledger-failed",
      sourceId: "job-failed",
      sourceTitle: "巡检日报",
      status: "failed",
      error: "模型超时",
    });
    const { retry } = installLongRunApi([failed]);

    render(<LongRunActionRows />);

    expect(await screen.findByText("巡检日报")).toBeTruthy();
    expect(screen.getByText("模型超时")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "重试" }));

    await waitFor(() => expect(retry).toHaveBeenCalledWith("ledger-failed"));
  });

  it("cancels running long-run records through the exposed API", async () => {
    const running = createLongRunRecord({
      id: "ledger-running",
      sourceId: "job-running",
      sourceTitle: "长任务复盘",
      status: "running",
    });
    const { cancel } = installLongRunApi([running]);

    render(<LongRunActionRows />);

    expect(await screen.findByText("长任务复盘")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "取消" }));

    await waitFor(() => expect(cancel).toHaveBeenCalledWith("ledger-running"));
  });

  it("shows an error when cancel returns an explicit failure", async () => {
    const running = createLongRunRecord({
      id: "ledger-running",
      sourceId: "workflow-run-missing",
      sourceTitle: "工作流巡检",
      kind: "workflow_run",
      status: "running",
    });
    installLongRunApi([running], {
      cancel: vi.fn(async () => ({ ok: false, error: "workflow run cancellation failed" })),
    });

    render(<LongRunActionRows />);

    expect(await screen.findByText("工作流巡检")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "取消" }));

    expect(await screen.findByText("workflow run cancellation failed")).toBeTruthy();
  });

  it("shows an error when retry returns an explicit failure", async () => {
    const failed = createLongRunRecord({
      id: "ledger-failed",
      sourceId: "workflow-run-failed",
      sourceTitle: "工作流失败",
      kind: "workflow_run",
      status: "failed",
    });
    installLongRunApi([failed], {
      retry: vi.fn(async () => ({ ok: false, error: "workflow run retry is not available" })),
    });

    render(<LongRunActionRows />);

    expect(await screen.findByText("工作流失败")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "重试" }));

    expect(await screen.findByText("workflow run retry is not available")).toBeTruthy();
  });
});
