import type {
  MemoryCandidate,
  MemoryExportArchive,
  MemoryExportArchiveInput,
} from "@shared/contracts";

type MemoryExportServiceDeps = {
  listCandidates: () => Promise<MemoryCandidate[]>;
  now?: () => Date;
};

/** 将 Markdown 中有特殊含义的竖线转义，避免表格被候选正文破坏。 */
function escapeTableText(value: string | undefined | null): string {
  return redactSecretLikeText(value ?? "")
    .replace(/\|/g, "\\|")
    .replace(/\s+/g, " ")
    .trim();
}

/** 对导出内容做基础密钥脱敏，避免 archive 直接泄漏令牌。 */
function redactSecretLikeText(value: string): string {
  return value
    .replace(/\b((?:api[_-]?key|secret|password|passwd|token|access[_-]?key))\s*[:=]\s*\S+/gi, "$1=[REDACTED_SECRET]")
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, "[REDACTED_SECRET]")
    .replace(/\b[A-Za-z0-9_/-]{24,}\.[A-Za-z0-9_/-]{16,}\.[A-Za-z0-9_/-]{16,}\b/g, "[REDACTED_SECRET]");
}

/** 判断候选是否命中导出过滤条件，默认排除已拒绝/隔离的噪声候选。 */
function shouldExportCandidate(candidate: MemoryCandidate, input: MemoryExportArchiveInput): boolean {
  if (!input.includeRejected && (
    candidate.status === "rejected" ||
    candidate.status === "dismissed" ||
    candidate.status === "quarantined"
  )) {
    return false;
  }
  if (input.domain && candidate.domain !== input.domain) return false;
  if (input.scope) {
    const scope = candidate.scope ?? null;
    if (!scope || scope.kind !== input.scope.kind || (scope.id ?? null) !== (input.scope.id ?? null)) {
      return false;
    }
  }
  return true;
}

/** 生成稳定文件名，方便用户把导出 archive 归档或迁移。 */
function buildArchiveFileName(input: MemoryExportArchiveInput, exportedAt: Date): string {
  const date = exportedAt.toISOString().slice(0, 10);
  const domain = input.domain ?? "all";
  const scope = input.scope?.id ? `-${input.scope.kind}-${input.scope.id}` : input.scope?.kind ? `-${input.scope.kind}` : "";
  return `myclaw-memory-${domain}${scope}-${date}.md`;
}

/** 将单条候选渲染为人工可读 Markdown，保留证据和应用目标。 */
function renderCandidate(candidate: MemoryCandidate): string {
  const lines = [
    `## ${redactSecretLikeText(candidate.title)}`,
    "",
    `- ID: \`${candidate.id}\``,
    `- 状态: \`${candidate.status}\``,
    `- Domain: \`${candidate.domain ?? "project"}\``,
    `- Scope: \`${candidate.scope ? `${candidate.scope.kind}${candidate.scope.id ? `/${candidate.scope.id}` : ""}` : "global"}\``,
    `- 类型: \`${candidate.type}\``,
    `- 候选类型: \`${candidate.candidateKind ?? "remember"}\``,
    `- 信任/风险: \`${candidate.trustLevel ?? "low"}\` / \`${candidate.riskLevel ?? "low"}\``,
    `- Confidence: \`${candidate.confidence}\``,
    `- Evidence: ${candidate.evidenceIds.length > 0 ? candidate.evidenceIds.map((id) => `\`${id}\``).join(", ") : "无"}`,
    `- Source: ${candidate.sourceIds && candidate.sourceIds.length > 0 ? candidate.sourceIds.map((id) => `\`${id}\``).join(", ") : "无"}`,
    `- Applied: ${candidate.appliedTargetKind ? `\`${candidate.appliedTargetKind}:${candidate.appliedTargetId ?? ""}\`` : "否"}`,
    "",
    redactSecretLikeText(candidate.body),
  ];
  if (candidate.structuredPayloadJson) {
    lines.push("", "<details><summary>结构化 Payload</summary>", "", "```json", redactSecretLikeText(candidate.structuredPayloadJson), "```", "", "</details>");
  }
  return lines.join("\n");
}

/** 创建记忆导出服务，输出 UTF-8 Markdown archive 字符串。 */
export function createMemoryExportService(deps: MemoryExportServiceDeps) {
  /** 按 domain/scope 导出学习候选 archive，不直接触碰用户文件系统。 */
  async function exportMemoryArchive(input: MemoryExportArchiveInput = {}): Promise<MemoryExportArchive> {
    const exportedAt = deps.now?.() ?? new Date();
    const candidates = (await deps.listCandidates())
      .filter((candidate) => shouldExportCandidate(candidate, input))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const content = [
      "# MyClaw Memory Archive",
      "",
      `- Exported at: \`${exportedAt.toISOString()}\``,
      `- Domain: \`${input.domain ?? "all"}\``,
      `- Scope: \`${input.scope ? `${input.scope.kind}${input.scope.id ? `/${input.scope.id}` : ""}` : "all"}\``,
      `- Candidate count: \`${candidates.length}\``,
      "",
      "| 状态 | Domain | Scope | 标题 |",
      "| --- | --- | --- | --- |",
      ...candidates.map((candidate) => (
        `| ${candidate.status} | ${candidate.domain ?? "project"} | ${candidate.scope ? `${candidate.scope.kind}${candidate.scope.id ? `/${candidate.scope.id}` : ""}` : "global"} | ${escapeTableText(candidate.title)} |`
      )),
      "",
      ...candidates.flatMap((candidate) => [renderCandidate(candidate), ""]),
    ].join("\n");
    const archive: MemoryExportArchive = {
      fileName: buildArchiveFileName(input, exportedAt),
      content,
      exportedAt: exportedAt.toISOString(),
      candidateCount: candidates.length,
    };
    console.info("[memory-export] 已生成记忆导出 archive", {
      fileName: archive.fileName,
      candidateCount: archive.candidateCount,
      domain: input.domain ?? "all",
    });
    return archive;
  }

  return { exportMemoryArchive };
}
