import { ipcMain } from "electron";

import type { RuntimeContext } from "../services/runtime-context";
import { createAwarenessPolicyEngine } from "../services/awareness-policy-engine";
import { cancelAgentTaskFromRuntime, retryAgentTaskFromRuntime } from "./agent-tasks";

export function registerAwarenessHandlers(ctx: RuntimeContext): void {
  const runtime = ctx.services.awarenessRuntime;
  const store = ctx.services.awarenessStore;
  const standingOrders = ctx.services.standingOrderService;
  const ledger = ctx.services.longRunLedger;

  if (!runtime || !store || !standingOrders || !ledger) {
    console.warn("[awareness-ipc] 部分服务未初始化，跳过 IPC 注册");
    return;
  }

  // ─── Routine ───

  ipcMain.handle("awareness:list-routines", async (_event, scope?: { kind: string; ownerId?: string }) => {
    const routines = await store.listRoutines(scope as any);
    return { items: routines };
  });

  ipcMain.handle("awareness:create-routine", async (_event, input: Record<string, unknown>) => {
    const routine = await store.createRoutine(input as any);
    broadcastAwarenessChanged(ctx);
    return { item: routine };
  });

  ipcMain.handle("awareness:update-routine", async (_event, id: string, input: Record<string, unknown>) => {
    const routine = await store.updateRoutine(id, input as any);
    broadcastAwarenessChanged(ctx);
    return { item: routine };
  });

  ipcMain.handle("awareness:pause-routine", async (_event, id: string) => {
    const routine = await store.updateRoutine(id, { status: "paused" });
    broadcastAwarenessChanged(ctx);
    return { item: routine };
  });

  ipcMain.handle("awareness:resume-routine", async (_event, id: string) => {
    const routine = await store.updateRoutine(id, { status: "enabled" });
    broadcastAwarenessChanged(ctx);
    return { item: routine };
  });

  ipcMain.handle("awareness:delete-routine", async (_event, id: string) => {
    await store.deleteRoutine(id);
    broadcastAwarenessChanged(ctx);
    return { ok: true };
  });

  ipcMain.handle("awareness:run-routine-now", async (_event, id: string) => {
    await runtime.runRoutineNow(id);
    return { ok: true };
  });

  ipcMain.handle("awareness:preview-routine", async (_event, id: string) => {
    const preview = await runtime.previewRoutine(id);
    return preview;
  });

  // ─── Signal ───

  ipcMain.handle("awareness:list-signals", async (_event, status?: string) => {
    const signals = await store.listSignals(status as any);
    return { items: signals };
  });

  ipcMain.handle("awareness:get-snapshot", async () => {
    const snapshot = await runtime.getSnapshot();
    return snapshot;
  });

  ipcMain.handle("awareness:dismiss-signal", async (_event, id: string) => {
    await store.updateSignalStatus(id, "dismissed", {
      dismissedAt: new Date().toISOString(),
      cooldownUntil: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    });
    broadcastAwarenessChanged(ctx);
    return { ok: true };
  });

  ipcMain.handle("awareness:acknowledge-signal", async (_event, id: string) => {
    await store.updateSignalStatus(id, "acknowledged");
    broadcastAwarenessChanged(ctx);
    return { ok: true };
  });

  // ─── Standing Orders ───

  ipcMain.handle("standing-order:list", async (_event, scope?: { kind: string; ownerId?: string }) => {
    const orders = await standingOrders.list(scope as any);
    return { items: orders };
  });

  ipcMain.handle("standing-order:evaluate-action", async (_event, input: Record<string, unknown>) => {
    const routineId = String(input.routineId ?? "");
    const routine = await store.getRoutine(routineId);
    if (!routine) return { ok: false, error: "routine not found" };
    const orders = await standingOrders.list(routine.scope);
    const policyEngine = createAwarenessPolicyEngine();
    const decision = policyEngine.evaluateAction(
      input.action as any,
      routine,
      orders,
      input.signalSource as any,
    );
    return { ok: true, decision };
  });

  ipcMain.handle("standing-order:create", async (_event, input: Record<string, unknown>) => {
    const order = await standingOrders.create(input as any);
    broadcastAwarenessChanged(ctx);
    return { item: order };
  });

  ipcMain.handle("standing-order:update", async (_event, id: string, input: Record<string, unknown>) => {
    const order = await standingOrders.update(id, input as any);
    broadcastAwarenessChanged(ctx);
    return { item: order };
  });

  ipcMain.handle("standing-order:delete", async (_event, id: string) => {
    await standingOrders.remove(id);
    broadcastAwarenessChanged(ctx);
    return { ok: true };
  });

  // ─── Long Run Ledger ───

  ipcMain.handle("long-run:list", async (_event, query?: { kind?: string; status?: string; limit?: number }) => {
    const records = await ledger.listRecords(query as any);
    return { items: records };
  });

  ipcMain.handle("long-run:detail", async (_event, id: string) => {
    const record = await ledger.getRecord(id);
    const auditEvents = record ? await ledger.listAuditEvents(id) : [];
    return { record, auditEvents };
  });

  ipcMain.handle("long-run:cancel", async (_event, id: string) => {
    const record = await ledger.getRecord(id);
    if (!record) {
      return { ok: false, error: "long-run record not found", cancelledActiveRun: false };
    }
    let cancelledActiveRun = false;
    let cancelledWorkflowRun = false;
    let shouldFinishRecord = false;
    if (record.kind === "schedule_job") {
      const scheduler = ctx.services.timeScheduler;
      if (scheduler?.cancelJob) {
        cancelledActiveRun = scheduler.cancelJob(record.sourceId, "用户取消");
        shouldFinishRecord = cancelledActiveRun;
      } else {
        console.warn("[long-run-ipc] 取消定时任务运行失败：时间调度服务不可用", {
          ledgerRecordId: id,
          sourceId: record.sourceId,
        });
        return {
          ok: false,
          error: "time scheduler service is not available",
          cancelledActiveRun,
        };
      }
      if (!cancelledActiveRun && record.workflowRunId) {
        const cancelWorkflowRun = ctx.services.cancelWorkflowRun;
        if (cancelWorkflowRun) {
          try {
            await cancelWorkflowRun(record.workflowRunId, "用户取消");
            cancelledWorkflowRun = true;
            shouldFinishRecord = true;
          } catch (error) {
            console.warn("[long-run-ipc] 取消定时任务关联工作流失败", {
              ledgerRecordId: id,
              workflowRunId: record.workflowRunId,
              error: error instanceof Error ? error.message : String(error),
            });
            return {
              ok: false,
              error: "workflow run cancellation failed",
              cancelledActiveRun,
            };
          }
        } else {
          console.warn("[long-run-ipc] 取消定时任务关联工作流失败：工作流取消服务不可用", {
            ledgerRecordId: id,
            workflowRunId: record.workflowRunId,
          });
          return {
            ok: false,
            error: "workflow cancellation service is not available",
            cancelledActiveRun,
          };
        }
      }
      if (!cancelledActiveRun && !record.workflowRunId) {
        console.warn("[long-run-ipc] 取消定时任务失败：未找到可取消的活跃运行或关联工作流", {
          ledgerRecordId: id,
          sourceId: record.sourceId,
        });
        return {
          ok: false,
          error: "schedule job run is not active",
          cancelledActiveRun,
        };
      }
    }
    if (record.kind === "agent_task") {
      await cancelAgentTaskFromRuntime(ctx, record.sourceId);
      shouldFinishRecord = true;
      console.info("[long-run-ipc] 通过长运行账本取消助手任务", {
        ledgerRecordId: id,
        taskId: record.sourceId,
      });
    }
    if (record.kind === "workflow_run") {
      const workflowRunId = record.workflowRunId ?? record.sourceId;
      const cancelWorkflowRun = ctx.services.cancelWorkflowRun;
      if (cancelWorkflowRun) {
        try {
          await cancelWorkflowRun(workflowRunId, "用户取消");
          cancelledWorkflowRun = true;
          shouldFinishRecord = true;
          console.info("[long-run-ipc] 通过长运行账本取消独立工作流运行", {
            ledgerRecordId: id,
            workflowRunId,
          });
        } catch (error) {
          console.warn("[long-run-ipc] 取消独立工作流运行失败", {
            ledgerRecordId: id,
            workflowRunId,
            error: error instanceof Error ? error.message : String(error),
          });
          return {
            ok: false,
            error: "workflow run cancellation failed",
            cancelledActiveRun,
          };
        }
      } else {
        console.warn("[long-run-ipc] 取消独立工作流运行失败：工作流取消服务不可用", {
          ledgerRecordId: id,
          workflowRunId,
        });
        return {
          ok: false,
          error: "workflow cancellation service is not available",
          cancelledActiveRun,
        };
      }
    }
    if (!shouldFinishRecord) {
      console.warn("[long-run-ipc] 取消长运行记录失败：该类型缺少取消运行时", {
        ledgerRecordId: id,
        kind: record.kind,
      });
      return {
        ok: false,
        error: "long-run cancellation is not available",
        cancelledActiveRun,
      };
    }
    await ledger.finishRecord(id, "cancelled", { summary: "用户取消" });
    return {
      ok: true,
      cancelledActiveRun,
      ...(cancelledWorkflowRun ? { cancelledWorkflowRun } : {}),
    };
  });

  ipcMain.handle("long-run:retry", async (_event, id: string) => {
    const record = await ledger.getRecord(id);
    if (!record) return { ok: false };
    if (record.kind === "awareness_routine") {
      await runtime.runRoutineNow(record.sourceId);
      return { ok: true };
    }
    if (record.kind === "schedule_job") {
      const scheduler = ctx.services.timeScheduler;
      const timeStore = ctx.services.timeStore;
      if (!scheduler?.executeJobNow || !timeStore?.listScheduleJobs) {
        console.warn("[long-run-ipc] 重试定时任务失败：时间调度服务不可用", {
          ledgerRecordId: id,
          sourceId: record.sourceId,
        });
        return { ok: false, error: "time scheduler service is not available" };
      }
      const jobs = await timeStore.listScheduleJobs();
      const job = jobs.find((item) => item.id === record.sourceId);
      if (!job) {
        console.warn("[long-run-ipc] 重试定时任务失败：找不到来源任务", {
          ledgerRecordId: id,
          sourceId: record.sourceId,
        });
        return { ok: false, error: "schedule job not found" };
      }
      console.info("[long-run-ipc] 通过长运行账本重试定时任务", {
        ledgerRecordId: id,
        jobId: job.id,
        title: job.title,
      });
      await scheduler.executeJobNow(job);
    }
    if (record.kind === "agent_task") {
      await retryAgentTaskFromRuntime(ctx, record.sourceId);
      console.info("[long-run-ipc] 通过长运行账本重试助手任务", {
        ledgerRecordId: id,
        taskId: record.sourceId,
      });
    }
    if (record.kind === "workflow_run") {
      console.warn("[long-run-ipc] 重试独立工作流失败：尚未定义安全的重试契约", {
        ledgerRecordId: id,
        workflowRunId: record.workflowRunId ?? record.sourceId,
      });
      return { ok: false, error: "workflow run retry is not available" };
    }
    return { ok: true };
  });
}

function broadcastAwarenessChanged(ctx: RuntimeContext): void {
  const { BrowserWindow } = require("electron") as { BrowserWindow: typeof Electron.BrowserWindow };
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send("session:stream", {
      id: `awareness-${Date.now()}`,
      type: "awareness.changed",
      createdAt: new Date().toISOString(),
      payload: {},
    });
  }
}
