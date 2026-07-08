import { describe, expect, it, vi, afterEach } from "vitest";

import type { MemoryContinueRootScansResult } from "@shared/contracts";
import { createMemoryRootScanScheduler, createMemoryRootScanSystemPolicy } from "../src/main/services/memory-root-scan-scheduler";

afterEach(() => {
  vi.useRealTimers();
});

describe("memory root scan scheduler", () => {
  it("skips automatic scans while the device is on battery power", () => {
    const shouldRun = createMemoryRootScanSystemPolicy({
      isOnBatteryPower: () => true,
      getSystemIdleState: () => "idle",
    });

    expect(shouldRun()).toEqual({ allowed: false, reason: "on-battery" });
  });

  it("skips automatic scans while the user is active", () => {
    const shouldRun = createMemoryRootScanSystemPolicy({
      isOnBatteryPower: () => false,
      getSystemIdleState: () => "active",
    });

    expect(shouldRun()).toEqual({ allowed: false, reason: "user-active" });
  });

  it("allows automatic scans when the device is plugged in and idle", () => {
    const shouldRun = createMemoryRootScanSystemPolicy({
      isOnBatteryPower: () => false,
      getSystemIdleState: () => "idle",
    });

    expect(shouldRun()).toEqual({ allowed: true });
  });

  it("skips automatic scans when idle state cannot be determined", () => {
    const shouldRun = createMemoryRootScanSystemPolicy({
      isOnBatteryPower: () => false,
      getSystemIdleState: () => "unknown",
    });

    expect(shouldRun()).toEqual({ allowed: false, reason: "idle-state-unknown" });
  });

  it("starts one low-priority interval and continues pending root scans", async () => {
    vi.useFakeTimers();
    const continuePendingRootScans = vi.fn(async () => ({
      processedRootIds: ["root-1"],
      completedRootIds: [],
      remainingPendingJobs: 1,
    }));
    const scheduler = createMemoryRootScanScheduler({
      memoryVault: { continuePendingRootScans },
      intervalMs: 1_000,
      batch: { maxRoots: 1, maxFilesPerRoot: 3, maxDirectoriesPerRoot: 9 },
    });

    scheduler.start();
    scheduler.start();
    await vi.advanceTimersByTimeAsync(1_000);

    expect(continuePendingRootScans).toHaveBeenCalledTimes(1);
    expect(continuePendingRootScans).toHaveBeenCalledWith({
      maxRoots: 1,
      maxFilesPerRoot: 3,
      maxDirectoriesPerRoot: 9,
    });
  });

  it("skips overlapping ticks so background indexing cannot race the same sqlite state", async () => {
    let resolveFirst: ((value: MemoryContinueRootScansResult) => void) | undefined;
    const continuePendingRootScans = vi.fn((): Promise<MemoryContinueRootScansResult> => new Promise((resolve) => {
      resolveFirst = resolve;
    }));
    const scheduler = createMemoryRootScanScheduler({
      memoryVault: { continuePendingRootScans },
      intervalMs: 1_000,
    });

    const firstTick = scheduler.tick();
    const secondTick = await scheduler.tick();

    expect(secondTick).toBeNull();
    expect(continuePendingRootScans).toHaveBeenCalledTimes(1);

    resolveFirst?.({
      processedRootIds: ["root-1"],
      completedRootIds: ["root-1"],
      remainingPendingJobs: 0,
    });
    await expect(firstTick).resolves.toEqual({
      processedRootIds: ["root-1"],
      completedRootIds: ["root-1"],
      remainingPendingJobs: 0,
    });
  });

  it("skips overlapping ticks while the run policy is still resolving", async () => {
    let resolvePolicy: ((value: { allowed: boolean }) => void) | undefined;
    const continuePendingRootScans = vi.fn(async () => ({
      processedRootIds: ["root-1"],
      completedRootIds: [],
      remainingPendingJobs: 1,
    }));
    const scheduler = createMemoryRootScanScheduler({
      memoryVault: { continuePendingRootScans },
      intervalMs: 1_000,
      shouldRun: () => new Promise((resolve) => {
        resolvePolicy = resolve;
      }),
    });

    const firstTick = scheduler.tick();
    const secondTick = await scheduler.tick();

    expect(secondTick).toBeNull();
    expect(continuePendingRootScans).not.toHaveBeenCalled();

    resolvePolicy?.({ allowed: true });
    await expect(firstTick).resolves.toEqual({
      processedRootIds: ["root-1"],
      completedRootIds: [],
      remainingPendingJobs: 1,
    });
    expect(continuePendingRootScans).toHaveBeenCalledTimes(1);
  });

  it("leaves the default file budget to each root auto index policy", async () => {
    const continuePendingRootScans = vi.fn(async () => ({
      processedRootIds: ["root-1"],
      completedRootIds: [],
      remainingPendingJobs: 1,
    }));
    const scheduler = createMemoryRootScanScheduler({
      memoryVault: { continuePendingRootScans },
      intervalMs: 1_000,
    });

    await scheduler.tick();

    expect(continuePendingRootScans).toHaveBeenCalledWith({ maxRoots: 1 });
  });

  it("skips background root scans when the run policy says the user is active", async () => {
    const continuePendingRootScans = vi.fn(async () => ({
      processedRootIds: ["root-1"],
      completedRootIds: [],
      remainingPendingJobs: 1,
    }));
    const scheduler = createMemoryRootScanScheduler({
      memoryVault: { continuePendingRootScans },
      intervalMs: 1_000,
      shouldRun: () => ({ allowed: false, reason: "user-active" }),
    });

    await expect(scheduler.tick()).resolves.toBeNull();

    expect(continuePendingRootScans).not.toHaveBeenCalled();
  });

  it("skips background root scans when the run policy throws", async () => {
    const continuePendingRootScans = vi.fn(async () => ({
      processedRootIds: ["root-1"],
      completedRootIds: [],
      remainingPendingJobs: 1,
    }));
    const scheduler = createMemoryRootScanScheduler({
      memoryVault: { continuePendingRootScans },
      intervalMs: 1_000,
      shouldRun: () => {
        throw new Error("power monitor unavailable");
      },
    });

    await expect(scheduler.tick()).resolves.toBeNull();

    expect(continuePendingRootScans).not.toHaveBeenCalled();
  });

  it("stops its interval before the memory vault is closed", async () => {
    vi.useFakeTimers();
    const continuePendingRootScans = vi.fn(async () => ({
      processedRootIds: [],
      completedRootIds: [],
      remainingPendingJobs: 0,
    }));
    const scheduler = createMemoryRootScanScheduler({
      memoryVault: { continuePendingRootScans },
      intervalMs: 1_000,
    });

    scheduler.start();
    scheduler.stop();
    await vi.advanceTimersByTimeAsync(3_000);

    expect(continuePendingRootScans).not.toHaveBeenCalled();
  });
});
