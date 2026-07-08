export type PersonalAssistantActionPriority = "critical" | "high" | "medium" | "low";
export type PersonalAssistantActionStateStatus = "dismissed" | "snoozed" | "resolved";

export type PersonalAssistantActionSourceKind =
  | "today_brief"
  | "awareness_signal"
  | "awareness_ledger"
  | "learning_candidate"
  | "agent_task";

export type PersonalAssistantNextAction = {
  kind: "open_route";
  route: string;
};

export type PersonalAssistantActionItem = {
  id: string;
  sourceKind: PersonalAssistantActionSourceKind;
  sourceId: string;
  correlationKey?: string;
  occurrenceKey?: string;
  priority: PersonalAssistantActionPriority;
  title: string;
  summary?: string;
  nextAction: PersonalAssistantNextAction;
  evidenceIds: string[];
  createdAt: string;
  updatedAt?: string;
};

export type PersonalAssistantActionOwner = {
  kind: "personal" | "silicon_person" | "workspace" | "project" | "workflow" | "session";
  id?: string | null;
};

export type PersonalAssistantActionSourceSnapshot = {
  title?: string;
  summary?: string;
  priority?: PersonalAssistantActionPriority;
  nextAction?: PersonalAssistantNextAction;
  evidenceIds?: string[];
  createdAt?: string;
  updatedAt?: string;
};

export type PersonalAssistantActionStateHistoryEvent = {
  status: PersonalAssistantActionStateStatus;
  snoozedUntil?: string;
  reason?: string;
  createdAt: string;
};

export type PersonalAssistantActionState = {
  actionItemId: string;
  owner?: PersonalAssistantActionOwner;
  sourceKind?: PersonalAssistantActionSourceKind;
  sourceId?: string;
  correlationKey?: string;
  occurrenceKey?: string;
  status: PersonalAssistantActionStateStatus;
  snoozedUntil?: string;
  reason?: string;
  sourceSnapshot?: PersonalAssistantActionSourceSnapshot;
  history?: PersonalAssistantActionStateHistoryEvent[];
  createdAt: string;
  updatedAt: string;
};

export type PersonalAssistantUpdateActionStateInput = {
  actionItemId: string;
  owner?: PersonalAssistantActionOwner;
  sourceKind?: PersonalAssistantActionSourceKind;
  sourceId?: string;
  correlationKey?: string;
  occurrenceKey?: string;
  status: PersonalAssistantActionStateStatus;
  snoozedUntil?: string;
  reason?: string;
  sourceSnapshot?: PersonalAssistantActionSourceSnapshot;
};

export type PersonalAssistantClearActionStateInput = {
  actionItemId: string;
  occurrenceKey?: string;
};

export type PersonalAssistantAggregate = {
  generatedAt: string;
  timezone: string;
  actionItems: PersonalAssistantActionItem[];
  sourceCounts: {
    todayBrief: number;
    awarenessSignals: number;
    awarenessLedger: number;
    learningCandidates: number;
    agentTasks: number;
  };
  limits: {
    maxActionItems: number;
    learningCandidatePageLimit: number;
    maxLearningCandidateScan: number;
  };
  diagnostics: {
    truncated: boolean;
    learningCandidatesScanned: number;
    learningCandidateHasMore: boolean;
    hiddenActionItems?: number;
  };
};
