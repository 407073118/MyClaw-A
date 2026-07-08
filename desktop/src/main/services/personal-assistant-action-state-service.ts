import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";

import type {
  PersonalAssistantActionOwner,
  PersonalAssistantActionState,
  PersonalAssistantActionStateHistoryEvent,
  PersonalAssistantActionStateStatus,
  PersonalAssistantActionSourceSnapshot,
  PersonalAssistantClearActionStateInput,
  PersonalAssistantUpdateActionStateInput,
} from "@shared/contracts";

export type PersonalAssistantActionStateServiceDeps = {
  filePath: string;
  now?: () => Date;
  retentionDays?: number;
};

type PersistedActionStateFile = {
  schemaVersion?: number;
  items?: PersonalAssistantActionState[];
};

const ACTION_STATE_SCHEMA_VERSION = 1;
const DEFAULT_ACTION_STATE_RETENTION_DAYS = 90;
const MAX_ACTION_STATE_HISTORY_EVENTS = 20;

const ACTION_STATE_STATUSES = new Set<PersonalAssistantActionStateStatus>([
  "dismissed",
  "snoozed",
  "resolved",
]);
const ACTION_OWNER_KINDS = new Set<PersonalAssistantActionOwner["kind"]>([
  "personal",
  "silicon_person",
  "workspace",
  "project",
  "workflow",
  "session",
]);
const ACTION_PRIORITIES = new Set<PersonalAssistantSourceSnapshotPriority>([
  "critical",
  "high",
  "medium",
  "low",
]);

type PersonalAssistantSourceSnapshotPriority = NonNullable<PersonalAssistantActionSourceSnapshot["priority"]>;

/** 判断未知值是否是普通对象，用于安全读取本地 JSON 文件。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

/** 判断字符串是否是受支持的行动项处理状态。 */
function isActionStateStatus(value: unknown): value is PersonalAssistantActionStateStatus {
  return typeof value === "string" && ACTION_STATE_STATUSES.has(value as PersonalAssistantActionStateStatus);
}

/** 判断字符串是否是受支持的行动项归属主体。 */
function isActionOwnerKind(value: unknown): value is PersonalAssistantActionOwner["kind"] {
  return typeof value === "string" && ACTION_OWNER_KINDS.has(value as PersonalAssistantActionOwner["kind"]);
}

/** 判断字符串是否是可持久化的行动项优先级。 */
function isActionPriority(value: unknown): value is PersonalAssistantSourceSnapshotPriority {
  return typeof value === "string" && ACTION_PRIORITIES.has(value as PersonalAssistantSourceSnapshotPriority);
}

/** 清洗行动项归属主体，坏数据跳过，避免旧文件污染跨助手过滤。 */
function normalizeActionOwner(value: unknown): PersonalAssistantActionOwner | undefined {
  if (!isRecord(value) || !isActionOwnerKind(value.kind)) return undefined;
  return {
    kind: value.kind,
    ...(typeof value.id === "string" ? { id: value.id } : value.id === null ? { id: null } : {}),
  };
}

/** 清洗行动项跳转动作，源快照只保存本地安全路由信息。 */
function normalizeNextAction(value: unknown): PersonalAssistantActionSourceSnapshot["nextAction"] | undefined {
  if (!isRecord(value)) return undefined;
  if (value.kind !== "open_route" || typeof value.route !== "string") return undefined;
  return {
    kind: "open_route",
    route: value.route,
  };
}

/** 清洗源快照，保留用户当时看到的标题、摘要、证据和跳转信息。 */
function normalizeSourceSnapshot(value: unknown): PersonalAssistantActionSourceSnapshot | undefined {
  if (!isRecord(value)) return undefined;
  const nextAction = normalizeNextAction(value.nextAction);
  const evidenceIds = Array.isArray(value.evidenceIds)
    ? value.evidenceIds.filter((item): item is string => typeof item === "string")
    : undefined;
  const snapshot: PersonalAssistantActionSourceSnapshot = {
    ...(typeof value.title === "string" ? { title: value.title } : {}),
    ...(typeof value.summary === "string" ? { summary: value.summary } : {}),
    ...(isActionPriority(value.priority) ? { priority: value.priority } : {}),
    ...(nextAction ? { nextAction } : {}),
    ...(evidenceIds && evidenceIds.length > 0 ? { evidenceIds } : {}),
    ...(typeof value.createdAt === "string" ? { createdAt: value.createdAt } : {}),
    ...(typeof value.updatedAt === "string" ? { updatedAt: value.updatedAt } : {}),
  };
  return Object.keys(snapshot).length > 0 ? snapshot : undefined;
}

/** 清洗历史事件，缺少时间或状态的事件直接丢弃。 */
function normalizeHistoryEvent(value: unknown): PersonalAssistantActionStateHistoryEvent | null {
  if (!isRecord(value)) return null;
  if (!isActionStateStatus(value.status)) return null;
  if (typeof value.createdAt !== "string") return null;
  return {
    status: value.status,
    ...(typeof value.snoozedUntil === "string" ? { snoozedUntil: value.snoozedUntil } : {}),
    ...(typeof value.reason === "string" ? { reason: value.reason } : {}),
    createdAt: value.createdAt,
  };
}

/** 构建本次处理事件，用于审计用户为什么隐藏、稍后或完成某个行动项。 */
function buildHistoryEvent(
  input: PersonalAssistantUpdateActionStateInput,
  timestamp: string,
): PersonalAssistantActionStateHistoryEvent {
  return {
    status: input.status,
    ...(input.status === "snoozed" && input.snoozedUntil ? { snoozedUntil: input.snoozedUntil } : {}),
    ...(input.reason ? { reason: input.reason } : {}),
    createdAt: timestamp,
  };
}

/** 追加历史时保留最近事件，防止长期个人助手无限增长单条状态。 */
function appendHistory(
  history: PersonalAssistantActionStateHistoryEvent[] | undefined,
  event: PersonalAssistantActionStateHistoryEvent,
): PersonalAssistantActionStateHistoryEvent[] {
  return [...(history ?? []), event].slice(-MAX_ACTION_STATE_HISTORY_EVENTS);
}

/** 清洗持久化状态，坏数据只跳过，避免损坏文件拖垮 Today。 */
function normalizePersistedActionState(value: unknown): PersonalAssistantActionState | null {
  if (!isRecord(value)) return null;
  if (typeof value.actionItemId !== "string" || !value.actionItemId.trim()) return null;
  if (!isActionStateStatus(value.status)) return null;
  const createdAt = typeof value.createdAt === "string" ? value.createdAt : null;
  const updatedAt = typeof value.updatedAt === "string" ? value.updatedAt : null;
  const owner = normalizeActionOwner(value.owner);
  const sourceSnapshot = normalizeSourceSnapshot(value.sourceSnapshot);
  const history = Array.isArray(value.history)
    ? value.history.map(normalizeHistoryEvent).filter((item): item is PersonalAssistantActionStateHistoryEvent => Boolean(item))
    : undefined;
  if (!createdAt || !updatedAt) return null;
  return {
    actionItemId: value.actionItemId,
    ...(owner ? { owner } : {}),
    ...(typeof value.sourceKind === "string" ? { sourceKind: value.sourceKind as PersonalAssistantActionState["sourceKind"] } : {}),
    ...(typeof value.sourceId === "string" ? { sourceId: value.sourceId } : {}),
    ...(typeof value.correlationKey === "string" ? { correlationKey: value.correlationKey } : {}),
    ...(typeof value.occurrenceKey === "string" ? { occurrenceKey: value.occurrenceKey } : {}),
    status: value.status,
    ...(typeof value.snoozedUntil === "string" ? { snoozedUntil: value.snoozedUntil } : {}),
    ...(typeof value.reason === "string" ? { reason: value.reason } : {}),
    ...(sourceSnapshot ? { sourceSnapshot } : {}),
    ...(history && history.length > 0 ? { history: history.slice(-MAX_ACTION_STATE_HISTORY_EVENTS) } : {}),
    createdAt,
    updatedAt,
  };
}

/** 原子写入行动项状态文件，防止崩溃时留下半截 JSON。 */
async function atomicWriteJson(filePath: string, payload: PersistedActionStateFile): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${randomUUID().slice(0, 8)}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify({
    schemaVersion: ACTION_STATE_SCHEMA_VERSION,
    ...payload,
  }, null, 2)}\n`, "utf-8");
  await rename(tmpPath, filePath);
}

/** 判断行动项处理状态是否已经超过保留窗口，可以安全压缩掉。 */
function shouldPruneActionState(item: PersonalAssistantActionState, referenceDate: Date, retentionDays: number): boolean {
  if (item.status === "snoozed") {
    const snoozedUntilMs = Date.parse(item.snoozedUntil ?? "");
    return Number.isFinite(snoozedUntilMs) && snoozedUntilMs <= referenceDate.getTime();
  }
  const updatedAtMs = Date.parse(item.updatedAt);
  if (!Number.isFinite(updatedAtMs)) {
    return true;
  }
  const retentionMs = Math.max(1, retentionDays) * 24 * 60 * 60 * 1_000;
  return referenceDate.getTime() - updatedAtMs > retentionMs;
}

/** 创建个人助手行动项状态服务，保存用户 dismiss/snooze/resolve 等降噪选择。 */
export function createPersonalAssistantActionStateService(deps: PersonalAssistantActionStateServiceDeps) {
  const now = deps.now ?? (() => new Date());
  const retentionDays = Math.max(1, Math.trunc(deps.retentionDays ?? DEFAULT_ACTION_STATE_RETENTION_DAYS));
  let cache: PersonalAssistantActionState[] | null = null;
  let mutationQueue: Promise<void> = Promise.resolve();

  /** 从磁盘读取处理状态；文件缺失或损坏时降级为空，并写中文日志便于排查。 */
  async function loadItems(): Promise<PersonalAssistantActionState[]> {
    if (cache) return cache;
    try {
      const raw = await readFile(deps.filePath, "utf-8");
      const parsed = JSON.parse(raw) as PersistedActionStateFile;
      const items = Array.isArray(parsed.items)
        ? parsed.items.map(normalizePersistedActionState).filter((item): item is PersonalAssistantActionState => Boolean(item))
        : [];
      cache = items;
      console.info("[personal-assistant-action-state] 已加载行动项处理状态", {
        count: items.length,
      });
      return items;
    } catch (error) {
      const code = isRecord(error) && typeof error.code === "string" ? error.code : null;
      if (code !== "ENOENT") {
        console.warn("[personal-assistant-action-state] 读取行动项处理状态失败，降级为空状态", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
      cache = [];
      return cache;
    }
  }

  /** 保存内存中的处理状态到磁盘。 */
  async function saveItems(items: PersonalAssistantActionState[]): Promise<void> {
    cache = items;
    await atomicWriteJson(deps.filePath, { items });
    console.info("[personal-assistant-action-state] 已保存行动项处理状态", {
      count: items.length,
    });
  }

  /** 压缩过期处理状态，避免个人助手长期运行后降噪文件无限增长。 */
  async function compactItemsIfNeeded(items: PersonalAssistantActionState[], reason: string): Promise<PersonalAssistantActionState[]> {
    const referenceDate = now();
    const compacted = items.filter((item) => !shouldPruneActionState(item, referenceDate, retentionDays));
    if (compacted.length === items.length) {
      return items;
    }
    await saveItems(compacted);
    console.info("[personal-assistant-action-state] 已压缩过期行动项处理状态", {
      reason,
      removedCount: items.length - compacted.length,
      retainedCount: compacted.length,
      retentionDays,
    });
    return compacted;
  }

  /** 串行化读改写流程，避免 renderer 连续点击时后写请求覆盖先写状态。 */
  async function runExclusiveMutation<T>(operation: () => Promise<T>): Promise<T> {
    const previousMutation = mutationQueue;
    let releaseMutation: () => void = () => {};
    mutationQueue = new Promise<void>((resolve) => {
      releaseMutation = resolve;
    });
    await previousMutation;
    try {
      return await operation();
    } finally {
      releaseMutation();
    }
  }

  /** 校验稍后处理时间，防止无效或过期状态把行动项永久藏起来。 */
  function assertValidSnooze(input: PersonalAssistantUpdateActionStateInput, referenceDate: Date): void {
    if (input.status !== "snoozed") return;
    if (!input.snoozedUntil) {
      throw new Error("snoozedUntil is required when snoozing an action item");
    }
    const snoozedUntilMs = Date.parse(input.snoozedUntil);
    if (!Number.isFinite(snoozedUntilMs) || snoozedUntilMs <= referenceDate.getTime()) {
      throw new Error("snoozedUntil must be a valid future timestamp");
    }
  }

  /** 判断清除请求是否命中指定行动项状态，带 occurrenceKey 时只清当前发生实例。 */
  function matchesClearInput(item: PersonalAssistantActionState, input: PersonalAssistantClearActionStateInput): boolean {
    if (item.actionItemId !== input.actionItemId) return false;
    if (input.occurrenceKey) return item.occurrenceKey === input.occurrenceKey;
    return !item.occurrenceKey;
  }

  return {
    /** 列出所有仍保留的行动项处理状态，供聚合层过滤 Today 队列。 */
    async listActionStates(): Promise<PersonalAssistantActionState[]> {
      return runExclusiveMutation(async () => {
        const items = await loadItems();
        const compacted = await compactItemsIfNeeded(items, "list");
        return [...compacted];
      });
    },

    /** 更新单个行动项处理状态；同一个 actionItemId 只保留最新状态。 */
    async updateActionState(input: PersonalAssistantUpdateActionStateInput): Promise<PersonalAssistantActionState> {
      return runExclusiveMutation(async () => {
        const actionItemId = input.actionItemId.trim();
        if (!actionItemId) {
          throw new Error("actionItemId is required");
        }
        if (!isActionStateStatus(input.status)) {
          throw new Error("status is not supported");
        }
        const referenceDate = now();
        assertValidSnooze(input, referenceDate);
        const currentItems = await compactItemsIfNeeded(await loadItems(), "update");
        const existing = currentItems.find((item) => item.actionItemId === actionItemId);
        const timestamp = referenceDate.toISOString();
        const owner = normalizeActionOwner(input.owner) ?? existing?.owner;
        const sourceSnapshot = normalizeSourceSnapshot(input.sourceSnapshot) ?? existing?.sourceSnapshot;
        const history = appendHistory(existing?.history, buildHistoryEvent(input, timestamp));
        const next: PersonalAssistantActionState = {
          actionItemId,
          ...(owner ? { owner } : {}),
          ...(input.sourceKind ? { sourceKind: input.sourceKind } : existing?.sourceKind ? { sourceKind: existing.sourceKind } : {}),
          ...(input.sourceId ? { sourceId: input.sourceId } : existing?.sourceId ? { sourceId: existing.sourceId } : {}),
          ...(input.correlationKey ? { correlationKey: input.correlationKey } : existing?.correlationKey ? { correlationKey: existing.correlationKey } : {}),
          ...(input.occurrenceKey ? { occurrenceKey: input.occurrenceKey } : existing?.occurrenceKey ? { occurrenceKey: existing.occurrenceKey } : {}),
          status: input.status,
          ...(input.status === "snoozed" && input.snoozedUntil ? { snoozedUntil: input.snoozedUntil } : {}),
          ...(input.reason ? { reason: input.reason } : {}),
          ...(sourceSnapshot ? { sourceSnapshot } : {}),
          history,
          createdAt: existing?.createdAt ?? timestamp,
          updatedAt: timestamp,
        };
        await saveItems([
          next,
          ...currentItems.filter((item) => item.actionItemId !== actionItemId),
        ]);
        console.info("[personal-assistant-action-state] 已更新行动项处理状态", {
          actionItemId,
          status: input.status,
        });
        return next;
      });
    },

    /** 清除用户处理状态，用于撤销 Today 队列中的忽略、稍后或今日已处理操作。 */
    async clearActionState(input: PersonalAssistantClearActionStateInput): Promise<{ removed: boolean }> {
      return runExclusiveMutation(async () => {
        const actionItemId = input.actionItemId.trim();
        if (!actionItemId) {
          throw new Error("actionItemId is required");
        }
        const currentItems = await compactItemsIfNeeded(await loadItems(), "clear");
        const nextItems = currentItems.filter((item) => !matchesClearInput(item, {
          actionItemId,
          ...(input.occurrenceKey ? { occurrenceKey: input.occurrenceKey } : {}),
        }));
        const removed = nextItems.length !== currentItems.length;
        if (removed) {
          await saveItems(nextItems);
        }
        console.info("[personal-assistant-action-state] 已清除行动项处理状态", {
          actionItemId,
          occurrenceKey: input.occurrenceKey,
          removed,
        });
        return { removed };
      });
    },
  };
}

export type PersonalAssistantActionStateService = ReturnType<typeof createPersonalAssistantActionStateService>;
