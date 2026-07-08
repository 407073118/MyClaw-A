import type {
  MemoryCompilationDroppedItem,
  MemoryDomain,
  MemoryScopeKind,
  MemoryTrustLevel,
} from "./memory-domain";

export type MemoryRootMode = "managed" | "reference";

export type MemoryRootStatus = "idle" | "indexing" | "ready" | "error";

export type MemoryRootAutoIndexPolicy = "conservative" | "balanced" | "aggressive";

export type MemoryScope = {
  kind: MemoryScopeKind;
  id?: string | null;
};

export type MemoryRoot = {
  id: string;
  path: string;
  displayName: string;
  mode: MemoryRootMode;
  domain: MemoryDomain;
  scope: MemoryScope | null;
  memoryTrustLevel: MemoryTrustLevel;
  autoIndexPaused?: boolean;
  autoIndexPolicy?: MemoryRootAutoIndexPolicy;
  indexReason?: string | null;
  pendingFrontierDirectoryCount: number;
  status: MemoryRootStatus;
  fileCount: number;
  chunkCount: number;
  lastIndexedAt: string | null;
  createdAt: string;
  updatedAt: string;
  errorMessage?: string | null;
};

export type MemoryIndexStatus = {
  rootId: string;
  status: MemoryRootStatus;
  fileCount: number;
  chunkCount: number;
  pendingJobs: number;
  failedJobs: number;
  pendingFrontierDirectoryCount: number;
  autoIndexPaused?: boolean;
  lastIndexedAt: string | null;
  errorMessage?: string | null;
};

export type MemoryRescanRootInput = {
  rootId: string;
  maxFiles?: number;
  maxDirectories?: number;
};

export type MemoryContinueRootScansInput = {
  maxRoots?: number;
  maxFilesPerRoot?: number;
  maxDirectoriesPerRoot?: number;
};

export type MemoryContinueRootScansResult = {
  processedRootIds: string[];
  completedRootIds: string[];
  remainingPendingJobs: number;
};

export type AddMemoryRootInput = {
  path: string;
  mode: MemoryRootMode;
  displayName?: string;
  domain?: MemoryDomain;
  scope?: MemoryScope | null;
  memoryTrustLevel?: MemoryTrustLevel;
};

export type CreateMemoryMemoInput = {
  rootId: string;
  title: string;
  content: string;
};

export type CreateMemoryFileInput = {
  rootId: string;
  parentRelativePath?: string;
  title: string;
  content?: string;
};

export type CreateMemoryFolderInput = {
  rootId: string;
  parentRelativePath?: string;
  name: string;
};

export type MemoryMemo = {
  rootId: string;
  path: string;
  relativePath: string;
  title: string;
  createdAt: string;
};

export type MemoryFolder = {
  rootId: string;
  path: string;
  relativePath: string;
  name: string;
  createdAt: string;
};

export type MemoryFileNodeKind = "directory" | "file";

export type MemoryDocumentKind = "markdown" | "unsupported";

export type MemoryFileNode = {
  id: string;
  rootId: string;
  name: string;
  path: string;
  relativePath: string;
  kind: MemoryFileNodeKind;
  documentKind: MemoryDocumentKind | null;
  editable: boolean;
  children?: MemoryFileNode[];
};

export type MemoryFileTree = {
  root: MemoryRoot;
  children: MemoryFileNode[];
};

export type MemoryDocumentRequest = {
  rootId: string;
  relativePath: string;
};

export type MemoryDocument = {
  rootId: string;
  path: string;
  relativePath: string;
  title: string;
  content: string;
  documentKind: MemoryDocumentKind;
  editable: boolean;
  updatedAt: string;
};

export type UpdateMemoryDocumentInput = MemoryDocumentRequest & {
  content: string;
};

export type MemorySearchRequest = {
  query: string;
  rootIds?: string[];
  domains?: MemoryDomain[];
  scopeFilters?: MemoryScope[];
  memoryTrustLevel?: MemoryTrustLevel;
  limit?: number;
};

export type MemorySearchResult = {
  id: string;
  rootId: string;
  rootDisplayName: string;
  path: string;
  relativePath: string;
  title: string;
  headingPath: string | null;
  locator: string;
  snippet: string;
  score: number;
  sha256: string;
  mtime: string;
  trustLevel: "managed" | "reference";
  domain: MemoryDomain;
  scope: MemoryScope | null;
  memoryTrustLevel: MemoryTrustLevel;
};

export type MemorySearchResponse = {
  query: string;
  items: MemorySearchResult[];
};

export type MemoryContextEvidence = MemorySearchResult & {
  evidenceId: string;
};

export type MemoryContextPackRequest = MemorySearchRequest & {
  tokenBudget?: number;
};

export type MemoryContextPack = {
  enabled: boolean;
  query: string;
  promptBlock: string;
  evidence: MemoryContextEvidence[];
  tokenEstimate: number;
};

export type MemoryCandidateType =
  | "TodoCandidate"
  | "TagCandidate"
  | "SummaryCandidate"
  | "LongTermFactCandidate"
  | "AssistantSelfMemoryCandidate";

export type MemoryCandidateStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "dismissed"
  | "quarantined"
  | "applied"
  | "rolled_back";

export type MemoryCandidateKind =
  | "remember"
  | "update"
  | "forget"
  | "quarantine"
  | "skill_draft"
  | "standing_order"
  | "task_commitment"
  | "reminder";

export type MemoryCandidateRiskLevel = "low" | "medium" | "high";

export type MemoryCandidateScope = MemoryScope;

export type CreateMemoryCandidateInput = {
  type: MemoryCandidateType;
  title: string;
  body: string;
  confidence?: number;
  evidenceIds?: string[];
  domain?: MemoryDomain;
  scope?: MemoryCandidateScope | null;
  candidateKind?: MemoryCandidateKind;
  trustLevel?: MemoryTrustLevel;
  riskLevel?: MemoryCandidateRiskLevel;
  expiresAt?: string | null;
  sourceIds?: string[];
  structuredPayloadJson?: string | null;
};

export type UpdateMemoryCandidateInput = {
  candidateId: string;
  title?: string;
  body?: string;
  confidence?: number;
  evidenceIds?: string[];
  domain?: MemoryDomain | null;
  scope?: MemoryCandidateScope | null;
  candidateKind?: MemoryCandidateKind;
  trustLevel?: MemoryTrustLevel;
  riskLevel?: MemoryCandidateRiskLevel;
  expiresAt?: string | null;
  sourceIds?: string[];
  structuredPayloadJson?: string | null;
};

export type BulkDismissMemoryCandidatesInput = {
  candidateIds: string[];
  reason?: string | null;
};

export type QuarantineMemoryCandidateInput = {
  candidateId: string;
  reason?: string | null;
};

export type ListMemoryCandidatesInput = {
  statuses?: MemoryCandidateStatus[];
  domains?: MemoryDomain[];
  candidateKinds?: MemoryCandidateKind[];
  scope?: MemoryCandidateScope | null;
  limit?: number;
  offset?: number;
  cursor?: string | null;
  includeTotal?: boolean;
};

export type MemoryCandidateListResponse = {
  items: MemoryCandidate[];
  limit?: number;
  offset?: number;
  nextCursor?: string | null;
  hasMore?: boolean;
  totalCount?: number;
  statusCounts?: Partial<Record<MemoryCandidateStatus, number>>;
};

export type MemoryCandidate = {
  id: string;
  type: MemoryCandidateType;
  status: MemoryCandidateStatus;
  title: string;
  body: string;
  confidence: number;
  evidenceIds: string[];
  domain?: MemoryDomain;
  scope?: MemoryCandidateScope | null;
  candidateKind?: MemoryCandidateKind;
  trustLevel?: MemoryTrustLevel;
  riskLevel?: MemoryCandidateRiskLevel;
  expiresAt?: string | null;
  sourceIds?: string[];
  structuredPayloadJson?: string | null;
  appliedTargetKind?: string | null;
  appliedTargetId?: string | null;
  appliedAt?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type MemoryLearningBudgetSource =
  | "main_chat"
  | "silicon_person_chat"
  | "plan_mode"
  | "schedule_job"
  | "awareness_review";

export type MemoryLearningBudgetEvent = {
  totalContextTokens: number;
  memorySectionTokens: number;
  injectedMemoryCount: number;
  cacheHit?: boolean;
  source?: MemoryLearningBudgetSource;
  sessionId?: string | null;
  siliconPersonId?: string | null;
  turnId?: string | null;
  memoryIds?: string[];
  evidenceIds?: string[];
  dropped?: MemoryCompilationDroppedItem[];
  createdAt: string;
};

export type MemoryLearningPromptBudgetMetrics = {
  totalContextTokensP95: number;
  totalContextTokensP99: number;
  memorySectionTokensP95: number;
  memorySectionTokensP99: number;
  memorySectionRatioP95: number;
  memorySectionRatioP99: number;
  injectedMemoryCountP95: number;
  injectedMemoryCountP99: number;
  promptCacheHitRate: number;
};

export type MemoryLearningPromptBudgetMetricsBySource = Record<
  MemoryLearningBudgetSource,
  MemoryLearningPromptBudgetMetrics
>;

export type MemoryLearningMetricsSnapshot = {
  generatedAt: string;
  candidateTotal: number;
  pendingBacklog: number;
  averagePendingAgeHours: number;
  adoptionRate: number;
  rejectionRate: number;
  dismissRate: number;
  quarantineRate: number;
  rollbackRate: number;
  scopeInterferenceRate: number;
  statusCounts: Record<MemoryCandidateStatus, number>;
  domainCounts: Partial<Record<MemoryDomain, number>>;
  promptBudget: MemoryLearningPromptBudgetMetrics;
  promptBudgetBySource: MemoryLearningPromptBudgetMetricsBySource;
  recommendations: string[];
};

export type MemoryExportArchiveInput = {
  domain?: MemoryDomain;
  scope?: MemoryScope | null;
  includeRejected?: boolean;
};

export type MemoryExportArchive = {
  fileName: string;
  content: string;
  exportedAt: string;
  candidateCount: number;
};
