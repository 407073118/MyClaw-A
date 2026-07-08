import { ipcMain, webContents } from "electron";
import { randomUUID } from "node:crypto";

import type { ChatSession, SiliconPerson } from "@shared/contracts";

import { invokeRegisteredSessionSendMessage } from "./sessions";
import { invokeRegisteredWorkflowStartRun } from "./workflows";
import type { RuntimeContext } from "../services/runtime-context";
import {
  createSiliconPersonSession,
  ensureSiliconPersonCurrentSession,
  markSiliconPersonSessionRead,
  resolveSiliconPersonApprovalPolicy,
  syncSiliconPersonExecutionResult,
  switchSiliconPersonCurrentSession,
} from "../services/silicon-person-session";
import type { McpServer, SkillDefinition } from "@shared/contracts";
import {
  createDefaultSiliconPersonAssistantSelfMemory,
  EventType,
  normalizeSiliconPersonAssistantSelfMemory,
} from "@shared/contracts";
import { saveSiliconPerson, deleteSiliconPersonFiles } from "../services/state-persistence";
import { initializeWorkspaceDirectories, getOrCreateWorkspace, refreshWorkspaceSkills, destroyWorkspace } from "../services/silicon-person-workspace";
import { deriveSiliconPersonPaths } from "../services/directory-service";

// ---------------------------------------------------------------------------
// 每个助手独立的消息队列：同一个人排队串行，不同人并发执行
// ---------------------------------------------------------------------------

interface QueuedMessage {
  id: string;
  content: string;
  signal?: AbortSignal;
  started: boolean;
  settled: boolean;
  removeAbortListener?: () => void;
  resolve: (result: { siliconPerson: SiliconPerson; session: ChatSession }) => void;
  reject: (error: unknown) => void;
}

const spMessageQueues = new Map<string, QueuedMessage[]>();
const spQueueRunning = new Set<string>();

/** 构建统一取消错误，供手动消息和定时任务复用一致的中文状态。 */
function createSiliconPersonQueueAbortError(): Error {
  return new Error("助手消息执行已取消");
}

/** 清理队列消息上的一次性资源，避免 signal listener 在长会话里泄漏。 */
function cleanupQueuedMessage(message: QueuedMessage): void {
  message.removeAbortListener?.();
  message.removeAbortListener = undefined;
}

/** 结算队列消息，确保 resolve / reject 只触发一次。 */
function settleQueuedMessage(
  message: QueuedMessage,
  result: { ok: true; value: { siliconPerson: SiliconPerson; session: ChatSession } } | { ok: false; error: unknown },
): void {
  if (message.settled) {
    return;
  }
  message.settled = true;
  cleanupQueuedMessage(message);
  if (result.ok) {
    message.resolve(result.value);
  } else {
    message.reject(result.error);
  }
}

/** 从指定助手队列移除尚未开始的消息，通常用于定时任务超时或租约取消。 */
function removePendingQueuedMessage(siliconPersonId: string, message: QueuedMessage): boolean {
  const queue = spMessageQueues.get(siliconPersonId);
  if (!queue) {
    return false;
  }
  const index = queue.indexOf(message);
  if (index === -1) {
    return false;
  }
  queue.splice(index, 1);
  return true;
}

/**
 * 入队一条助手消息，并在后台串行执行完成后返回最终会话。
 * UI 入口可以 fire-and-forget，定时任务入口则等待此 Promise 来记录真实执行结果。
 */
export function sendSiliconPersonQueuedMessage(
  ctx: RuntimeContext,
  input: {
    siliconPersonId: string;
    content: string;
    signal?: AbortSignal;
  },
): Promise<{ siliconPerson: SiliconPerson; session: ChatSession }> {
  if (input.signal?.aborted) {
    return Promise.reject(createSiliconPersonQueueAbortError());
  }

  return new Promise((resolve, reject) => {
    const message: QueuedMessage = {
      id: randomUUID(),
      content: input.content,
      signal: input.signal,
      started: false,
      settled: false,
      resolve,
      reject,
    };

    if (input.signal) {
      const onAbort = () => {
        if (message.started || message.settled) {
          return;
        }
        const removed = removePendingQueuedMessage(input.siliconPersonId, message);
        console.info("[silicon-person-queue] 待执行消息被取消", {
          siliconPersonId: input.siliconPersonId,
          messageId: message.id,
          removed,
        });
        settleQueuedMessage(message, { ok: false, error: createSiliconPersonQueueAbortError() });
      };
      input.signal.addEventListener("abort", onAbort, { once: true });
      message.removeAbortListener = () => input.signal?.removeEventListener("abort", onAbort);
    }

    let queue = spMessageQueues.get(input.siliconPersonId);
    if (!queue) {
      queue = [];
      spMessageQueues.set(input.siliconPersonId, queue);
    }
    queue.push(message);

    console.info("[silicon-person-queue] 消息已入队", {
      siliconPersonId: input.siliconPersonId,
      messageId: message.id,
      contentLength: input.content.length,
      queueLength: queue.length,
    });

    if (!spQueueRunning.has(input.siliconPersonId)) {
      void drainSiliconPersonQueue(ctx, input.siliconPersonId);
    }
  });
}

/** 串行消费指定助手的消息队列，直到队列为空。 */
async function drainSiliconPersonQueue(
  ctx: RuntimeContext,
  siliconPersonId: string,
): Promise<void> {
  if (spQueueRunning.has(siliconPersonId)) return;
  spQueueRunning.add(siliconPersonId);

  try {
    const queue = spMessageQueues.get(siliconPersonId);
    while (queue && queue.length > 0) {
      const message = queue.shift()!;
      if (message.settled) {
        continue;
      }
      if (message.signal?.aborted) {
        settleQueuedMessage(message, { ok: false, error: createSiliconPersonQueueAbortError() });
        continue;
      }
      try {
        message.started = true;
        console.info("[silicon-person-queue] 开始执行消息", {
          siliconPersonId,
          messageId: message.id,
          contentLength: message.content.length,
          remaining: queue.length,
        });

        const { siliconPerson, session } = await ensureSiliconPersonCurrentSession(ctx, {
          siliconPersonId,
        });

        const payload = await invokeRegisteredSessionSendMessage(session.id, {
          content: message.content,
          allowSiliconPersonSession: true,
          signal: message.signal,
        });

        const syncedSiliconPerson = await syncSiliconPersonExecutionResult(ctx, {
          siliconPersonId: siliconPerson.id,
          session: payload.session,
          forceCurrentSession: true,
        });

        console.info("[silicon-person-queue] 消息执行完成", {
          siliconPersonId,
          messageId: message.id,
          sessionId: session.id,
          remaining: queue.length,
        });
        settleQueuedMessage(message, {
          ok: true,
          value: {
            siliconPerson: syncedSiliconPerson,
            session: payload.session,
          },
        });
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.error("[silicon-person-queue] 消息执行失败", {
          siliconPersonId,
          messageId: message.id,
          error: errorMessage,
        });
        settleQueuedMessage(message, { ok: false, error });
        // 通知渲染层消息执行失败
        broadcastToRenderers("session:stream", {
          type: EventType.RuntimeStatus,
          siliconPersonId,
          error: errorMessage,
          message: `助手消息执行失败：${errorMessage}`,
        });
      }
    }
  } finally {
    spQueueRunning.delete(siliconPersonId);
    // 防止 finally 和新入队之间的竞态
    const queue = spMessageQueues.get(siliconPersonId);
    if (queue && queue.length > 0) {
      void drainSiliconPersonQueue(ctx, siliconPersonId);
    }
  }
}

/** 创建时冻结模型绑定快照，记录 profileId、模型名称和时间戳。 */
function buildModelBindingSnapshot(
  ctx: RuntimeContext,
  modelProfileId?: string,
): SiliconPerson["modelBindingSnapshot"] {
  if (!modelProfileId) return null;
  const profile = ctx.state.models.find((m) => m.id === modelProfileId);
  if (!profile) return null;
  return {
    modelProfileId: profile.id,
    modelName: profile.name || profile.id,
    frozenAt: new Date().toISOString(),
  };
}

/** 向所有渲染窗口广播消息。 */
function broadcastToRenderers(channel: string, payload: unknown): void {
  for (const wc of webContents.getAllWebContents()) {
    try {
      if (!wc.isDestroyed()) wc.send(channel, payload);
    } catch { /* 忽略已销毁的 webContents */ }
  }
}

/** 注册助手 IPC，由主线程统一处理写入和 currentSession 路由。 */
export function registerSiliconPersonHandlers(ctx: RuntimeContext): void {
  ipcMain.handle("silicon-person:list", async (): Promise<SiliconPerson[]> => {
    console.info("[silicon-person:list] 返回助手列表", {
      count: ctx.state.siliconPersons.length,
    });
    return ctx.state.siliconPersons;
  });

  ipcMain.handle(
    "silicon-person:get",
    async (_event, siliconPersonId: string): Promise<SiliconPerson> => {
      const siliconPerson = ctx.state.siliconPersons.find((item) => item.id === siliconPersonId);
      if (!siliconPerson) {
        throw new Error(`SiliconPerson not found: ${siliconPersonId}`);
      }
      console.info("[silicon-person:get] 读取助手详情", {
        siliconPersonId,
      });
      return siliconPerson;
    },
  );

  ipcMain.handle(
    "silicon-person:create",
    async (
      _event,
      input: { name: string; title?: string; description: string; [key: string]: unknown },
    ): Promise<{ siliconPerson: SiliconPerson; items: SiliconPerson[] }> => {
      // 入口契约：助手必须绑定一个有效的、已配置的模型；
      // 否则后续 buildSiliconPersonSession / callModel 都会撞到空 baseUrl，被折叠成 "fetch failed"。
      const rawModelProfileId = (input.modelProfileId as string | undefined)?.trim();
      if (!rawModelProfileId) {
        throw new Error("助手创建失败：必须指定有效的模型 (modelProfileId)");
      }
      if (!ctx.state.models.find((m) => m.id === rawModelProfileId)) {
        throw new Error(`助手创建失败：modelProfileId=${rawModelProfileId} 不在已配置模型列表中`);
      }

      const now = new Date().toISOString();
      const siliconPerson: SiliconPerson = {
        id: `sp-${randomUUID()}`,
        name: input.name.trim(),
        title: (input.title as string | undefined)?.trim() || input.name.trim(),
        description: input.description.trim(),
        status: "idle",
        source: "personal",
        approvalMode: "inherit",
        currentSessionId: null,
        sessions: [],
        unreadCount: 0,
        hasUnread: false,
        needsApproval: false,
        workflowIds: [],
        baseIdentity: (input.baseIdentity as string | undefined)?.trim() || undefined,
        rolePersona: (input.rolePersona as string | undefined)?.trim() || undefined,
        soul: (input.soul as string | undefined)?.trim() || undefined,
        assistantSelfMemory: createDefaultSiliconPersonAssistantSelfMemory({
          name: input.name.trim(),
          title: (input.title as string | undefined)?.trim() || input.name.trim(),
          soul: (input.soul as string | undefined)?.trim() || null,
          now,
        }),
        avatarDataUrl: (input.avatarDataUrl as string | undefined)?.trim() || null,
        modelProfileId: rawModelProfileId,
        modelBindingSnapshot: buildModelBindingSnapshot(ctx, rawModelProfileId),
        updatedAt: now,
      };

      console.info("[silicon-person:create] modelProfileId 已锁定", {
        siliconPersonId: siliconPerson.id,
        modelProfileId: rawModelProfileId,
      });

      // 初始化助手独立工作空间目录（skills/、sessions/、内置技能种子）
      initializeWorkspaceDirectories(ctx.runtime.paths, siliconPerson.id);

      ctx.state.siliconPersons.push(siliconPerson);
      try {
        await saveSiliconPerson(ctx.runtime.paths, siliconPerson);
      } catch (error) {
        // 写盘失败：回滚内存状态
        const rollbackIdx = ctx.state.siliconPersons.findIndex((item) => item.id === siliconPerson.id);
        if (rollbackIdx !== -1) ctx.state.siliconPersons.splice(rollbackIdx, 1);
        console.error("[silicon-person:create] 助手持久化失败，已回滚内存", {
          siliconPersonId: siliconPerson.id,
          error: error instanceof Error ? error.message : String(error),
        });
        throw new Error("助手创建失败：持久化异常");
      }

      console.info("[silicon-person:create] 已创建助手", {
        siliconPersonId: siliconPerson.id,
        name: siliconPerson.name,
      });

      return { siliconPerson, items: [...ctx.state.siliconPersons] };
    },
  );

  ipcMain.handle(
    "silicon-person:update",
    async (
      _event,
      siliconPersonId: string,
      input: Partial<SiliconPerson>,
    ): Promise<{ siliconPerson: SiliconPerson }> => {
      const index = ctx.state.siliconPersons.findIndex((item) => item.id === siliconPersonId);
      if (index === -1) {
        throw new Error(`SiliconPerson not found: ${siliconPersonId}`);
      }

      const current = ctx.state.siliconPersons[index]!;

      // 入口契约：若调用方显式传入 modelProfileId 字段（哪怕传空串），必须落在已配置模型列表里；
      // 未传则保持原值，避免静默清空。
      if (Object.prototype.hasOwnProperty.call(input, "modelProfileId")) {
        const incoming = (input.modelProfileId as string | undefined)?.trim();
        if (!incoming) {
          throw new Error("助手更新失败：modelProfileId 不能为空");
        }
        if (!ctx.state.models.find((m) => m.id === incoming)) {
          throw new Error(`助手更新失败：modelProfileId=${incoming} 不在已配置模型列表中`);
        }
        // 写回 trim 后的值，避免 spread 时把首尾空白带入磁盘
        (input as { modelProfileId?: string }).modelProfileId = incoming;
      }

      const siliconPerson: SiliconPerson = {
        ...current,
        ...input,
        id: siliconPersonId,
        updatedAt: new Date().toISOString(),
      };
      const hasAssistantSelfMemoryInput = Object.prototype.hasOwnProperty.call(input, "assistantSelfMemory");
      const assistantSelfMemoryInput = hasAssistantSelfMemoryInput
        ? {
          ...(current.assistantSelfMemory ?? {}),
          ...(input.assistantSelfMemory ?? {}),
        }
        : current.assistantSelfMemory;
      siliconPerson.assistantSelfMemory = normalizeSiliconPersonAssistantSelfMemory({
        name: siliconPerson.name,
        title: siliconPerson.title,
        soul: siliconPerson.soul,
        assistantSelfMemory: assistantSelfMemoryInput,
        now: siliconPerson.updatedAt,
      });
      ctx.state.siliconPersons[index] = siliconPerson;

      try {
        await saveSiliconPerson(ctx.runtime.paths, siliconPerson);
      } catch (error) {
        // 写盘失败：回滚内存状态
        ctx.state.siliconPersons[index] = current;
        console.error("[silicon-person:update] 助手持久化失败，已回滚内存", {
          siliconPersonId,
          error: error instanceof Error ? error.message : String(error),
        });
        throw new Error("助手更新失败：持久化异常");
      }

      console.info("[silicon-person:update] 已更新助手", {
        siliconPersonId,
      });

      return { siliconPerson };
    },
  );

  ipcMain.handle(
    "silicon-person:delete",
    async (
      _event,
      siliconPersonId: string,
    ): Promise<{ items: SiliconPerson[] }> => {
      const index = ctx.state.siliconPersons.findIndex((item) => item.id === siliconPersonId);
      if (index === -1) {
        throw new Error(`SiliconPerson not found: ${siliconPersonId}`);
      }

      // 清理内存中该助手的所有会话
      const relatedSessionIds = ctx.state.sessions
        .filter((s) => s.siliconPersonId === siliconPersonId)
        .map((s) => s.id);
      ctx.state.sessions = ctx.state.sessions.filter(
        (s) => s.siliconPersonId !== siliconPersonId,
      );

      // 清理消息队列
      spMessageQueues.delete(siliconPersonId);

      // 从内存中移除助手
      ctx.state.siliconPersons.splice(index, 1);

      // 清理磁盘文件（助手目录 + 工作空间缓存）
      try {
        await deleteSiliconPersonFiles(ctx.runtime.paths, siliconPersonId);
        destroyWorkspace(siliconPersonId);
      } catch (error) {
        console.warn("[silicon-person:delete] 磁盘清理部分失败（内存已移除）", {
          siliconPersonId,
          error: error instanceof Error ? error.message : String(error),
        });
      }

      console.info("[silicon-person:delete] 已删除助手", {
        siliconPersonId,
        removedSessions: relatedSessionIds.length,
      });

      return { items: [...ctx.state.siliconPersons] };
    },
  );

  ipcMain.handle(
    "silicon-person:create-session",
    async (
      _event,
      siliconPersonId: string,
      input?: { title?: string },
    ): Promise<{ siliconPerson: SiliconPerson; session: ChatSession }> => {
      console.info("[silicon-person:create-session] 请求新建助手会话", {
        siliconPersonId,
        title: input?.title?.trim() || null,
      });
      return createSiliconPersonSession(ctx, {
        siliconPersonId,
        title: input?.title,
      });
    },
  );

  ipcMain.handle(
    "silicon-person:switch-session",
    async (
      _event,
      siliconPersonId: string,
      sessionId: string,
    ): Promise<{ siliconPerson: SiliconPerson; session: ChatSession }> => {
      console.info("[silicon-person:switch-session] 请求切换助手 currentSession", {
        siliconPersonId,
        sessionId,
      });
      return switchSiliconPersonCurrentSession(ctx, {
        siliconPersonId,
        sessionId,
      });
    },
  );

  ipcMain.handle(
    "silicon-person:mark-session-read",
    async (
      _event,
      siliconPersonId: string,
      sessionId: string,
    ): Promise<{ siliconPerson: SiliconPerson; session: ChatSession }> => {
      console.info("[silicon-person:mark-session-read] 请求消费助手会话未读", {
        siliconPersonId,
        sessionId,
      });
      return markSiliconPersonSessionRead(ctx, {
        siliconPersonId,
        sessionId,
      });
    },
  );

  /** fire-and-forget：入队后立即返回，后台按队列串行执行。 */
  ipcMain.handle(
    "silicon-person:send-message",
    async (
      _event,
      siliconPersonId: string,
      input: { content: string },
    ): Promise<{ dispatched: true; siliconPersonId: string }> => {
      console.info("[silicon-person:send-message] 消息已入队（fire-and-forget）", {
        siliconPersonId,
        contentLength: input.content.length,
      });

      void sendSiliconPersonQueuedMessage(ctx, {
        siliconPersonId,
        content: input.content,
      }).catch((error) => {
        console.warn("[silicon-person:send-message] 后台队列执行失败，已通过 stream 通知渲染端", {
          siliconPersonId,
          error: error instanceof Error ? error.message : String(error),
        });
      });

      return { dispatched: true, siliconPersonId };
    },
  );

  ipcMain.handle(
    "silicon-person:start-workflow-run",
    async (
      _event,
      siliconPersonId: string,
      workflowId: string,
    ): Promise<{ siliconPerson: SiliconPerson; session: ChatSession; runId: string }> => {
      console.info("[silicon-person:start-workflow-run] 请求为助手启动工作流", {
        siliconPersonId,
        workflowId,
      });

      const { siliconPerson, session } = await ensureSiliconPersonCurrentSession(ctx, {
        siliconPersonId,
      });
      if (!siliconPerson.workflowIds.includes(workflowId)) {
        throw new Error(`Workflow ${workflowId} is not bound to SiliconPerson ${siliconPersonId}`);
      }

      const payload = await invokeRegisteredWorkflowStartRun({
        workflowId,
        initialState: {
          siliconPersonId: siliconPerson.id,
          sessionId: session.id,
        },
      });
      const latestSiliconPerson = ctx.state.siliconPersons.find((item) => item.id === siliconPerson.id) ?? siliconPerson;
      const latestSession = ctx.state.sessions.find((item) => item.id === session.id) ?? session;

      console.info("[silicon-person:start-workflow-run] 已通过共享工作流运行时启动 run", {
        siliconPersonId,
        workflowId,
        sessionId: latestSession.id,
        runId: payload.runId,
      });

      return {
        siliconPerson: latestSiliconPerson,
        session: latestSession,
        runId: payload.runId,
      };
    },
  );

  /** 获取助手工作空间路径信息。 */
  ipcMain.handle(
    "silicon-person:get-paths",
    async (_event, siliconPersonId: string): Promise<{ personDir: string; skillsDir: string; sessionsDir: string }> => {
      const personPaths = deriveSiliconPersonPaths(ctx.runtime.paths, siliconPersonId);
      return {
        personDir: personPaths.personDir,
        skillsDir: personPaths.skillsDir,
        sessionsDir: personPaths.sessionsDir,
      };
    },
  );

  // ---- 助手独立资源查询 ----

  /** 获取助手自己的技能列表。 */
  ipcMain.handle(
    "silicon-person:list-skills",
    async (_event, siliconPersonId: string): Promise<{ items: SkillDefinition[] }> => {
      const workspace = await getOrCreateWorkspace(ctx.runtime.paths, siliconPersonId);
      return { items: workspace.skills };
    },
  );

  /** 刷新助手的技能列表（重新从磁盘加载）。 */
  ipcMain.handle(
    "silicon-person:refresh-skills",
    async (_event, siliconPersonId: string): Promise<{ items: SkillDefinition[] }> => {
      const workspace = await getOrCreateWorkspace(ctx.runtime.paths, siliconPersonId);
      const skills = refreshWorkspaceSkills(workspace);
      return { items: skills };
    },
  );

  /** 获取助手自己的 MCP 服务列表。 */
  ipcMain.handle(
    "silicon-person:list-mcp-servers",
    async (_event, siliconPersonId: string): Promise<{ servers: McpServer[] }> => {
      const workspace = await getOrCreateWorkspace(ctx.runtime.paths, siliconPersonId);
      return { servers: workspace.mcpManager.listServers() };
    },
  );
}
