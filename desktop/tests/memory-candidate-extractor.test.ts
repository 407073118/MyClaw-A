import { describe, expect, test } from "vitest";

import { extractTurnMemoryCandidates } from "../src/main/services/memory-candidate-extractor";

describe("memory candidate extractor", () => {
  test("extracts explicit user preferences only when the user asks the assistant to remember them", () => {
    const candidates = extractTurnMemoryCandidates({
      sessionId: "session-1",
      userMessage: {
        id: "message-user-1",
        content: "请记住：我习惯先看核心判断，再看细节。",
      },
      assistantMessage: {
        id: "message-assistant-1",
        content: "收到。",
      },
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      type: "LongTermFactCandidate",
      title: "用户偏好",
      domain: "user",
      scope: { kind: "session", id: "session-1" },
      evidenceIds: ["message-user-1"],
      sourceIds: ["message-user-1"],
    });
    expect(candidates[0].body).toContain("先看核心判断");
  });

  test("does not turn ordinary user chat into long-term preference candidates", () => {
    const candidates = extractTurnMemoryCandidates({
      sessionId: "session-ordinary",
      userMessage: {
        id: "message-user-ordinary",
        content: "这个方案听起来还可以，我们继续看实现。",
      },
      assistantMessage: {
        id: "message-assistant-ordinary",
        content: "好的。",
      },
    });

    expect(candidates).toEqual([]);
  });

  test("extracts assistant self memory from user service corrections for a bound silicon person", () => {
    const candidates = extractTurnMemoryCandidates({
      sessionId: "session-2",
      siliconPersonId: "person-1",
      userMessage: {
        id: "message-user-2",
        content: "第一部分你没讲明白啊，以后先讲核心判断，再展开阶段。",
      },
      assistantMessage: {
        id: "message-assistant-2",
        content: "我会调整。",
      },
    });

    expect(candidates).toHaveLength(2);
    expect(candidates[0]).toMatchObject({
      type: "AssistantSelfMemoryCandidate",
      title: "用户纠正的服务方式",
      domain: "assistant_self",
      scope: { kind: "silicon_person", id: "person-1" },
      evidenceIds: ["message-user-2"],
      candidateKind: "remember",
    });
    expect(candidates[0].structuredPayloadJson).toContain("failureLessons");
    expect(candidates[1]).toMatchObject({
      title: "用户偏好",
      domain: "user",
    });
  });

  test("extracts explicit project facts as project-domain candidates", () => {
    const candidates = extractTurnMemoryCandidates({
      sessionId: "session-3",
      userMessage: {
        id: "message-user-3",
        content: "项目约定：所有方法必须写中文注释。",
      },
      assistantMessage: {
        id: "message-assistant-3",
        content: "已记录到候选。",
      },
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      type: "LongTermFactCandidate",
      title: "项目事实",
      domain: "project",
      scope: { kind: "session", id: "session-3" },
      evidenceIds: ["message-user-3"],
    });
    expect(candidates[0].body).toContain("中文注释");
  });

  test("extracts reminder signals as bounded session reminder candidates", () => {
    const candidates = extractTurnMemoryCandidates({
      sessionId: "session-4",
      userMessage: {
        id: "message-user-4",
        content: "每周五提醒我复盘助手候选。",
      },
      assistantMessage: {
        id: "message-assistant-4",
        content: "明白。",
      },
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      type: "TodoCandidate",
      title: "提醒候选",
      domain: "session",
      scope: { kind: "session", id: "session-4" },
      candidateKind: "reminder",
      trustLevel: "low",
      riskLevel: "medium",
    });
    expect(candidates[0].structuredPayloadJson).toContain("\"target\":\"reminder\"");
    expect(candidates[0].structuredPayloadJson).not.toContain("triggerAt");
  });

  test("adds structured trigger time when a reminder contains explicit date time", () => {
    const candidates = extractTurnMemoryCandidates({
      sessionId: "session-reminder-time",
      userMessage: {
        id: "message-reminder-time",
        content: "提醒我 2026-06-26 09:30 复盘助手候选。",
      },
      assistantMessage: {
        id: "message-assistant-reminder-time",
        content: "收到。",
      },
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      type: "TodoCandidate",
      candidateKind: "reminder",
    });
    expect(JSON.parse(candidates[0].structuredPayloadJson ?? "{}")).toMatchObject({
      target: "reminder",
      triggerAt: "2026-06-26T09:30:00",
      timezone: "Asia/Shanghai",
    });
  });

  test("extracts explicit task commitments with due time payload", () => {
    const candidates = extractTurnMemoryCandidates({
      sessionId: "session-task",
      userMessage: {
        id: "message-task",
        content: "任务承诺：2026-06-27T18:00 完成个人助手学习闭环 Phase 6。",
      },
      assistantMessage: {
        id: "message-assistant-task",
        content: "收到。",
      },
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      type: "TodoCandidate",
      title: "任务承诺候选",
      domain: "workflow",
      scope: { kind: "session", id: "session-task" },
      candidateKind: "task_commitment",
      trustLevel: "low",
      riskLevel: "medium",
    });
    expect(JSON.parse(candidates[0].structuredPayloadJson ?? "{}")).toMatchObject({
      target: "taskCommitment",
      dueAt: "2026-06-27T18:00:00",
      timezone: "Asia/Shanghai",
    });
  });

  test("drops secret-like text instead of storing it as memory", () => {
    const candidates = extractTurnMemoryCandidates({
      sessionId: "session-secret",
      userMessage: {
        id: "message-user-secret",
        content: "请记住 api_key sk-abcdefghijklmnopqrstuvwxyz123456",
      },
      assistantMessage: {
        id: "message-assistant-secret",
        content: "不会保存密钥。",
      },
    });

    expect(candidates).toEqual([]);
  });

  test("respects maxCandidates to keep a single turn from flooding the inbox", () => {
    const candidates = extractTurnMemoryCandidates({
      sessionId: "session-limit",
      siliconPersonId: "person-limit",
      maxCandidates: 2,
      userMessage: {
        id: "message-user-limit",
        content: "请记住：我偏好先讲结论。项目约定：所有方法必须写中文注释。每周五提醒我复盘候选。",
      },
      assistantMessage: {
        id: "message-assistant-limit",
        content: "服务教训：以后对计划先说核心判断。",
      },
    });

    expect(candidates).toHaveLength(2);
    expect(candidates.map((candidate) => candidate.evidenceIds[0])).toContain("message-assistant-limit");
  });
});
