import type { MemoryContinueRootScansInput, MemoryContinueRootScansResult } from "@shared/contracts";

import type { MemoryVaultService } from "./memory-vault/service";

type MemoryRootScanVault = Pick<MemoryVaultService, "continuePendingRootScans">;

export type MemoryRootScanRunDecision = {
  allowed: boolean;
  reason?: string;
};

type MemoryRootScanIdleState = "active" | "idle" | "locked" | "unknown";

type MemoryRootScanSystemProbe = {
  isOnBatteryPower: () => boolean;
  getSystemIdleState: (idleThresholdSeconds: number) => MemoryRootScanIdleState;
};

type MemoryRootScanSchedulerDeps = {
  memoryVault?: MemoryRootScanVault | null;
  intervalMs?: number;
  batch?: MemoryContinueRootScansInput;
  shouldRun?: () => MemoryRootScanRunDecision | Promise<MemoryRootScanRunDecision>;
};

export type MemoryRootScanScheduler = {
  start: () => void;
  stop: () => void;
  tick: () => Promise<MemoryContinueRootScansResult | null>;
};

const DEFAULT_MEMORY_ROOT_SCAN_INTERVAL_MS = 2 * 60_000;
const DEFAULT_MEMORY_ROOT_SCAN_BATCH: MemoryContinueRootScansInput = {
  maxRoots: 1,
};
const DEFAULT_MEMORY_ROOT_SCAN_IDLE_THRESHOLD_SECONDS = 60;

/** 创建基于设备电源和系统空闲状态的 root 扫描策略，避免个人电脑使用中被后台索引打扰。 */
export function createMemoryRootScanSystemPolicy(
  probe: MemoryRootScanSystemProbe,
  options: { idleThresholdSeconds?: number } = {},
): () => MemoryRootScanRunDecision {
  const idleThresholdSeconds = normalizeIdleThresholdSeconds(options.idleThresholdSeconds);
  return () => {
    if (probe.isOnBatteryPower()) {
      return { allowed: false, reason: "on-battery" };
    }
    const idleState = probe.getSystemIdleState(idleThresholdSeconds);
    if (idleState === "active") {
      return { allowed: false, reason: "user-active" };
    }
    if (idleState === "unknown") {
      return { allowed: false, reason: "idle-state-unknown" };
    }
    return { allowed: true };
  };
}

/** 创建记忆根目录后台续扫调度器，用小批次补齐大目录索引，避免启动扫描阻塞主进程。 */
export function createMemoryRootScanScheduler(deps: MemoryRootScanSchedulerDeps): MemoryRootScanScheduler {
  const intervalMs = normalizeIntervalMs(deps.intervalMs);
  const batch = { ...DEFAULT_MEMORY_ROOT_SCAN_BATCH, ...(deps.batch ?? {}) };
  let timer: ReturnType<typeof setInterval> | null = null;
  let running = false;
  let runningStartedAt = 0;

  const api: MemoryRootScanScheduler = {
    /** 启动记忆根目录低优先级续扫轮询，已启动时保持幂等。 */
    start(): void {
      console.info("[memory-root-scan-scheduler] 启动记忆根目录续扫调度器", {
        intervalMs,
        batch,
        hasRunPolicy: Boolean(deps.shouldRun),
      });
      if (timer) {
        console.info("[memory-root-scan-scheduler] 续扫调度器已在运行，跳过重复启动");
        return;
      }
      timer = setInterval(() => {
        void api.tick();
      }, intervalMs);
      (timer as ReturnType<typeof setInterval> & { unref?: () => void }).unref?.();
    },

    /** 停止记忆根目录低优先级续扫轮询，应用退出前必须先调用。 */
    stop(): void {
      console.info("[memory-root-scan-scheduler] 停止记忆根目录续扫调度器");
      if (!timer) {
        return;
      }
      clearInterval(timer);
      timer = null;
    },

    /** 执行一次低优先级续扫批次，运行中则跳过以避免同一 SQLite 状态并发写入。 */
    async tick(): Promise<MemoryContinueRootScansResult | null> {
      if (!deps.memoryVault) {
        console.warn("[memory-root-scan-scheduler] 记忆库不可用，跳过本次续扫");
        return null;
      }
      if (running) {
        console.info("[memory-root-scan-scheduler] 上一轮续扫尚未结束，跳过本次续扫", {
          elapsedMs: Date.now() - runningStartedAt,
        });
        return null;
      }

      running = true;
      runningStartedAt = Date.now();
      try {
        const decision = await resolveRunDecision(deps.shouldRun);
        if (!decision.allowed) {
          console.info("[memory-root-scan-scheduler] 当前不适合后台续扫，跳过本次批次", {
            reason: decision.reason ?? "policy-denied",
          });
          return null;
        }

        console.info("[memory-root-scan-scheduler] 执行记忆根目录续扫批次", { batch });
        const result = await deps.memoryVault.continuePendingRootScans(batch);
        console.info("[memory-root-scan-scheduler] 记忆根目录续扫批次完成", {
          processedCount: result.processedRootIds.length,
          completedCount: result.completedRootIds.length,
          remainingPendingJobs: result.remainingPendingJobs,
        });
        return result;
      } catch (error) {
        console.warn("[memory-root-scan-scheduler] 记忆根目录续扫失败，将等待下一轮重试", {
          error: error instanceof Error ? error.message : String(error),
        });
        return null;
      } finally {
        running = false;
      }
    },
  };

  return api;
}

/** 规范化后台续扫间隔，非法值回落到保守默认值。 */
function normalizeIntervalMs(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_MEMORY_ROOT_SCAN_INTERVAL_MS;
  }
  const normalized = Math.floor(value);
  return normalized > 0 ? normalized : DEFAULT_MEMORY_ROOT_SCAN_INTERVAL_MS;
}

/** 规范化系统空闲阈值，非法值回落到 60 秒，避免频繁误判用户仍在操作。 */
function normalizeIdleThresholdSeconds(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_MEMORY_ROOT_SCAN_IDLE_THRESHOLD_SECONDS;
  }
  const normalized = Math.floor(value);
  return normalized > 0 ? normalized : DEFAULT_MEMORY_ROOT_SCAN_IDLE_THRESHOLD_SECONDS;
}

/** 执行后台续扫策略，缺省表示允许；策略异常时保守跳过，避免后台学习打扰用户。 */
async function resolveRunDecision(
  shouldRun: MemoryRootScanSchedulerDeps["shouldRun"],
): Promise<MemoryRootScanRunDecision> {
  if (!shouldRun) {
    return { allowed: true };
  }
  try {
    return await shouldRun();
  } catch (error) {
    console.warn("[memory-root-scan-scheduler] 续扫策略检查失败，保守跳过本次批次", {
      error: error instanceof Error ? error.message : String(error),
    });
    return { allowed: false, reason: "policy-error" };
  }
}
