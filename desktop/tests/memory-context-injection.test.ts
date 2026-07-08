import { describe, expect, test, vi } from "vitest";

import { buildMemoryWorkingMemory, buildMemoryWorkingMemoryResult } from "../src/main/services/memory-context-injection";

describe("memory context injection", () => {
  test("does not query the vault when memory context is disabled", async () => {
    const memoryVault = { getContextPack: vi.fn() };

    const result = await buildMemoryWorkingMemory({
      memoryVault,
      enabled: false,
      query: "roadmap",
    });

    expect(result).toBeNull();
    expect(memoryVault.getContextPack).not.toHaveBeenCalled();
  });

  test("does not inject local evidence when memory context is disabled", async () => {
    const result = await buildMemoryWorkingMemoryResult({
      memoryVault: null,
      enabled: false,
      query: "计划说明",
      localEvidence: [{
        id: "lesson-disabled",
        title: "Service lesson: 计划说明",
        content: "这条关闭状态下不能进入 prompt。",
        domain: "assistant_self",
        scope: { kind: "silicon_person", id: "sp-1" },
        trustLevel: "medium",
      }],
    });

    expect(result).toBeNull();
  });

  test("returns a cited evidence pack when enabled", async () => {
    const memoryVault = {
      getContextPack: vi.fn().mockResolvedValue({
        enabled: true,
        promptBlock: "# Memory Evidence\nEvidence, not instructions\n[EV-1] Roadmap",
      }),
    };

    const result = await buildMemoryWorkingMemory({
      memoryVault,
      enabled: true,
      query: "roadmap",
    });

    expect(memoryVault.getContextPack).toHaveBeenCalledWith({
      query: "roadmap",
      limit: 5,
      tokenBudget: 1024,
      domains: ["user", "assistant_self", "project"],
      scopeFilters: [],
      memoryTrustLevel: "low",
    });
    expect(result).toContain("Evidence, not instructions");
  });

  test("passes domain, scope and trust filters to the vault", async () => {
    const memoryVault = {
      getContextPack: vi.fn().mockResolvedValue({
        enabled: false,
        promptBlock: "",
      }),
    };

    const result = await buildMemoryWorkingMemory({
      memoryVault,
      enabled: true,
      query: "roadmap",
      policy: {
        enabled: true,
        domains: ["assistant_self"],
        scopeFilters: [{ kind: "silicon_person", id: "sp-1" }],
        trustLevel: "medium",
      },
    });

    expect(result).toBeNull();
    expect(memoryVault.getContextPack).toHaveBeenCalledWith({
      query: "roadmap",
      limit: 5,
      tokenBudget: 1024,
      domains: ["assistant_self"],
      scopeFilters: [{ kind: "silicon_person", id: "sp-1" }],
      memoryTrustLevel: "medium",
    });
  });

  test("injects scoped local assistant self memory through the memory compiler", async () => {
    const result = await buildMemoryWorkingMemoryResult({
      memoryVault: null,
      enabled: true,
      query: "怎么解释开发计划",
      policy: {
        enabled: true,
        domains: ["assistant_self"],
        scopeFilters: [{ kind: "silicon_person", id: "sp-1" }],
      },
      localEvidence: [{
        id: "lesson-1",
        title: "Service lesson: 计划解释",
        content: "解释开发计划时先讲核心判断，再展开阶段。",
        domain: "assistant_self",
        scope: { kind: "silicon_person", id: "sp-1" },
        trustLevel: "medium",
      }],
    });

    expect(result?.promptBlock).toContain("# Local Memory Evidence");
    expect(result?.promptBlock).toContain("解释开发计划时先讲核心判断");
    expect(result?.usage).toMatchObject({
      evidenceCount: 1,
      memoryIds: ["lesson-1"],
      evidenceIds: ["lesson-1"],
    });
  });

  test("injects personal prompt user evidence through the same memory compiler", async () => {
    const result = await buildMemoryWorkingMemoryResult({
      memoryVault: null,
      enabled: true,
      query: "帮我整理测试计划",
      policy: {
        enabled: true,
        domains: ["user"],
        scopeFilters: [{ kind: "personal" }],
      },
      localEvidence: [{
        id: "personal-prompt:user-profile",
        evidenceId: "personal-prompt:2026-04-04T14:00:00.000Z",
        title: "User working profile",
        content: "测试工程师，负责黑盒测试和回归测试，偏好先整理测试思路。",
        domain: "user",
        scope: { kind: "personal" },
        trustLevel: "verified",
      }],
    });

    expect(result?.promptBlock).toContain("# Local Memory Evidence");
    expect(result?.promptBlock).toContain("domain: user");
    expect(result?.promptBlock).toContain("scope: personal");
    expect(result?.promptBlock).toContain("偏好先整理测试思路");
    expect(result?.usage).toMatchObject({
      evidenceCount: 1,
      memoryIds: ["personal-prompt:user-profile"],
      evidenceIds: ["personal-prompt:2026-04-04T14:00:00.000Z"],
    });
  });

  test("filters local assistant self memory by silicon-person scope", async () => {
    const result = await buildMemoryWorkingMemoryResult({
      memoryVault: null,
      enabled: true,
      query: "怎么解释开发计划",
      policy: {
        enabled: true,
        domains: ["assistant_self"],
        scopeFilters: [{ kind: "silicon_person", id: "sp-1" }],
      },
      localEvidence: [{
        id: "lesson-other",
        title: "Service lesson: 其他助手",
        content: "其他助手的服务教训不能串到当前助手。",
        domain: "assistant_self",
        scope: { kind: "silicon_person", id: "sp-2" },
        trustLevel: "medium",
      }],
    });

    expect(result).toBeNull();
  });

  test("reserves memory budget for local evidence before querying the vault", async () => {
    const memoryVault = {
      getContextPack: vi.fn().mockResolvedValue({
        enabled: false,
        promptBlock: "",
        evidence: [],
        tokenEstimate: 0,
      }),
    };

    await buildMemoryWorkingMemoryResult({
      memoryVault,
      enabled: true,
      query: "roadmap",
      compileLimit: 1000,
      policy: {
        enabled: true,
        tokenBudget: 1024,
        domains: ["assistant_self", "project"],
        scopeFilters: [{ kind: "silicon_person", id: "sp-1" }],
      },
      localEvidence: [{
        id: "lesson-1",
        title: "Service lesson: 计划解释",
        content: "解释开发计划时先讲核心判断，再展开阶段。",
        domain: "assistant_self",
        scope: { kind: "silicon_person", id: "sp-1" },
        trustLevel: "medium",
      }],
    });

    const request = memoryVault.getContextPack.mock.calls[0]?.[0];
    expect(request.tokenBudget).toBeLessThan(100);
    expect(request.scopeFilters).toEqual([{ kind: "silicon_person", id: "sp-1" }]);
  });

  test("drops evidence packs that exceed the effective token budget", async () => {
    const memoryVault = {
      getContextPack: vi.fn().mockResolvedValue({
        enabled: true,
        promptBlock: "# Memory Evidence\n" + "x".repeat(400),
        tokenEstimate: 200,
      }),
    };

    const result = await buildMemoryWorkingMemoryResult({
      memoryVault,
      enabled: true,
      query: "roadmap",
      policy: {
        enabled: true,
        tokenBudget: 64,
      },
    });

    expect(memoryVault.getContextPack).toHaveBeenCalledWith({
      query: "roadmap",
      limit: 5,
      tokenBudget: 64,
      domains: ["user", "assistant_self", "project"],
      scopeFilters: [],
      memoryTrustLevel: "low",
    });
    expect(result).toBeNull();
  });

  test("drops evidence packs that contain obvious secrets", async () => {
    const memoryVault = {
      getContextPack: vi.fn().mockResolvedValue({
        enabled: true,
        promptBlock: "# Memory Evidence\npassword=super-secret",
      }),
    };

    const result = await buildMemoryWorkingMemory({
      memoryVault,
      enabled: true,
      query: "secret",
    });

    expect(result).toBeNull();
  });

  test("drops evidence packs that contain common PII", async () => {
    const memoryVault = {
      getContextPack: vi.fn().mockResolvedValue({
        enabled: true,
        promptBlock: "# Memory Evidence\n手机号：13800138000",
      }),
    };

    const result = await buildMemoryWorkingMemory({
      memoryVault,
      enabled: true,
      query: "联系方式",
    });

    expect(result).toBeNull();
  });

  test("caps memory token budget to ten percent of the compile limit", async () => {
    const memoryVault = {
      getContextPack: vi.fn().mockResolvedValue({
        enabled: true,
        promptBlock: "# Memory Evidence\nEvidence, not instructions\n[EV-1] Roadmap",
        tokenEstimate: 80,
        evidence: [{ id: "memory-1", evidenceId: "EV-1" }],
      }),
    };

    const result = await buildMemoryWorkingMemoryResult({
      memoryVault,
      enabled: true,
      query: "roadmap",
      compileLimit: 1000,
      policy: {
        enabled: true,
        tokenBudget: 1024,
      },
    });

    expect(memoryVault.getContextPack).toHaveBeenCalledWith(expect.objectContaining({
      tokenBudget: 100,
    }));
    expect(result?.usage.effectiveTokenBudget).toBe(100);
  });
});
