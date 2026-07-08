import { ipcMain } from "electron";

import type {
  PersonalAssistantActionState,
  PersonalAssistantAggregate,
  PersonalAssistantClearActionStateInput,
  PersonalAssistantUpdateActionStateInput,
} from "@shared/contracts";

import type { RuntimeContext } from "../services/runtime-context";

/** 读取个人助手聚合服务，缺失时给出明确错误，避免 renderer 静默拿到空队列。 */
function requirePersonalAssistantAggregate(ctx: RuntimeContext) {
  if (!ctx.services.personalAssistantAggregate) {
    throw new Error("Personal assistant aggregate service is not available");
  }
  return ctx.services.personalAssistantAggregate;
}

/** 读取个人助手行动项状态服务，缺失时给 renderer 明确错误。 */
function requirePersonalAssistantActionState(ctx: RuntimeContext) {
  if (!ctx.services.personalAssistantActionState) {
    throw new Error("Personal assistant action state service is not available");
  }
  return ctx.services.personalAssistantActionState;
}

/** 注册个人助手聚合 IPC，让 renderer 通过统一通道读取 Today action queue。 */
export function registerPersonalAssistantHandlers(ctx: RuntimeContext): void {
  ipcMain.handle("personal-assistant:get-today-aggregate", async (): Promise<{ aggregate: PersonalAssistantAggregate }> => {
    console.info("[personal-assistant-ipc] 读取 Today 聚合队列");
    const aggregate = await requirePersonalAssistantAggregate(ctx).getTodayAggregate();
    return { aggregate };
  });

  ipcMain.handle(
    "personal-assistant:update-action-state",
    async (_event, input: PersonalAssistantUpdateActionStateInput): Promise<{ item: PersonalAssistantActionState }> => {
      console.info("[personal-assistant-ipc] 更新 Today 行动项处理状态", {
        actionItemId: input.actionItemId,
        status: input.status,
      });
      const item = await requirePersonalAssistantActionState(ctx).updateActionState(input);
      return { item };
    },
  );

  ipcMain.handle(
    "personal-assistant:clear-action-state",
    async (_event, input: PersonalAssistantClearActionStateInput): Promise<{ removed: boolean }> => {
      console.info("[personal-assistant-ipc] 清除 Today 行动项处理状态", {
        actionItemId: input.actionItemId,
        occurrenceKey: input.occurrenceKey,
      });
      return requirePersonalAssistantActionState(ctx).clearActionState(input);
    },
  );
}
