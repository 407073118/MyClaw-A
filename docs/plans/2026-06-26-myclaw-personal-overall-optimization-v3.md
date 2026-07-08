# MyClaw Personal Assistant Overall Optimization Plan v3

> Date: 2026-06-26
> Scope: MyClaw Personal, Desktop runtime, Today, Memory, Automation, Awareness, assistant self memory.

## 1. Executive Conclusion

MyClaw Personal should not be optimized as a smarter chat box. It should become a low-noise personal control plane that helps the user remember less manually, explain less repeatedly, recover from failures faster, and trust background work more.

The central correction from this round is:

> The assistant does not become better because it learns more. It becomes better only when the user needs to manage it less.

External products, public user feedback, and current code all point to the same direction:

- The competitive baseline is now memory plus scheduled actions plus project or workspace scope.
- Human users care less about model cleverness and more about reliability, editability, deletion, interruption control, and reversible actions.
- Real personal-assistant users repeatedly describe the same acceptance test: the assistant should remove small dangling chores without becoming a new thing to babysit.
- The current code already has meaningful main-process runtime foundations. The biggest gap is that the renderer control surface still exposes multiple subsystem projections instead of one attention and control plane.
- The biggest long-term risk is not only model context explosion. It is governance debt: too many candidates, reminders, notifications, ledgers, failures, and review queues for one person to manage.

## 2. Research Inputs

This plan integrates four parallel research lanes.

1. Competitor research: Hermes, OpenClaw, Manus, Open Interpreter, ChatGPT Memory/Tasks/Projects/Agent, Claude Memory/Projects/Artifacts, Gemini Scheduled Actions/Personal Context, Lindy, Zapier, IFTTT, Mem, Limitless, Raycast, Motion, Notion AI, Comet.
2. Human user feedback: Reddit, Hacker News, GitHub issues/discussions, Product Hunt, and public X search result signals, focusing on why people accept or reject personal AI assistants.
3. Code reality audit: Today aggregate, personal assistant action state, MemoryVault, memory candidates, assistant self memory, scheduler, awareness runtime, LongRunLedger, renderer control surfaces.
4. Critical review: failure modes around context growth, memory pollution, notification fatigue, automation reliability, privacy, assistant memory isolation, and multi-agent coordination cost.
5. Five-round theory stress test: memory growth, assistant/user memory bridging, self-learning review pressure, background-agent trust, and unified attention debt.

This is a qualitative synthesis, not a quantitative user study.

## 3. Competitor Lessons

### 3.1 Hermes

Hermes is closest to an agent runtime: persistent memory, user/profile files, skills, cron scheduling, subagents, tool access, and security controls such as command approval and isolation.

Useful for MyClaw:

- Memory, skills, cron, and subagents should form a loop.
- Cron tasks need self-contained context and delivery history.
- Procedural memory as skills is as important as factual memory.

Do not copy blindly:

- Self-improving skills or memory without review can create an opaque system.
- Powerful cron plus broad tools can become hard to audit for a personal user.

Sources:

- Hermes docs: https://hermes-agent.nousresearch.com/docs/
- Hermes cron: https://hermes-agent.nousresearch.com/docs/user-guide/features/cron
- Hermes cron guide: https://hermes-agent.nousresearch.com/docs/guides/automate-with-cron
- Hermes repository: https://github.com/NousResearch/hermes-agent

### 3.2 OpenClaw

OpenClaw is closest to a self-hosted personal assistant gateway. Its memory stack includes active memory, memory search, memory wiki, scheduled memory maintenance, and cron jobs.

Useful for MyClaw:

- Tasks and cron should not be confused. A task log is activity history; cron is a scheduler.
- Memory promotion should be opt-in, thresholded, reviewable, and written to human-readable artifacts.
- Multi-channel delivery needs one policy boundary.
- Background tasks must be first-class records, not inferred from chat transcripts.

Do not copy blindly:

- Headless, always-on cron can create dozens of background jobs that become hard to govern.
- Cron sessions without memory bridge can break continuity and trust.

Sources:

- OpenClaw docs: https://docs.openclaw.ai/
- OpenClaw memory: https://docs.openclaw.ai/concepts/memory
- OpenClaw active memory: https://docs.openclaw.ai/concepts/active-memory
- OpenClaw cron jobs: https://docs.openclaw.ai/automation/cron-jobs

### 3.3 ChatGPT, Claude, Gemini

The large assistant products are converging on three product controls:

- Memory management: view, edit, delete, disable, source explanation.
- Scheduled actions or tasks: pause, resume, edit, delete, active task list.
- Projects or scoped workspaces: project knowledge, instructions, and memory boundaries.

Useful for MyClaw:

- Memory Center and Automation Center are not advanced settings. They are trust surfaces.
- Every personalized response should be able to explain which memories or sources influenced it.
- Scheduled work needs a list page and state transitions, not only chat prompts.

Sources:

- OpenAI Memory FAQ: https://help.openai.com/articles/8590148-memory-faq
- ChatGPT Scheduled Tasks: https://help.openai.com/en/articles/10291617-tasks-in-chatgpt
- ChatGPT Projects: https://help.openai.com/en/articles/10169521-projects-in-chatgpt
- Claude chat search and memory: https://support.claude.com/en/articles/11817273-use-claude-s-chat-search-and-memory-to-build-on-previous-context
- Claude Projects: https://support.claude.com/en/articles/9517075-what-are-projects
- Gemini personalization: https://support.google.com/gemini/answer/16598623
- Gemini scheduled actions: https://support.google.com/gemini/answer/16316416

### 3.4 Lindy, Zapier, IFTTT

These products show that execution reliability and audit are product features, not enterprise-only extras.

Useful for MyClaw:

- Workflow memory should be explicit snippets or settings, not hidden global context.
- Automation must have activity feed, approvals, permissions, and logs.
- Users need simple templates before complex builders.

Sources:

- Lindy docs: https://docs.lindy.ai/
- Lindy memory: https://docs.lindy.ai/fundamentals/lindy-101/memory
- Lindy agent steps: https://docs.lindy.ai/fundamentals/lindy-101/ai-agents
- Zapier audit log: https://help.zapier.com/hc/en-us/articles/13295074298125-Use-the-audit-log-to-review-your-account-activity
- Zapier schedule: https://help.zapier.com/hc/en-us/articles/8496288648461-Schedule-Zap-workflows-to-run-at-specific-intervals
- IFTTT activity feed: https://help.ifttt.com/hc/en-us/articles/115004914234-How-to-use-the-IFTTT-Activity-feed

### 3.5 Mem, Limitless, Raycast

This group is important because personal assistant value often starts from capture and recall, not full autonomy.

Useful for MyClaw:

- Low-friction capture may be more valuable than another chat feature.
- Users trust local, editable memory more than cloud black-box memory.
- Memory summaries need view/edit/clear, and ideally local storage or export.

Sources:

- Mem help center: https://help.mem.ai/
- Limitless: https://www.limitless.ai/new
- Raycast AI personalization: https://manual.raycast.com/ai/personalization
- Raycast AI privacy and security: https://manual.raycast.com/ai/raycast-ai-privacy-security

## 4. Human Usage Findings

Public user feedback is consistent across Reddit, Hacker News, Product Hunt, and public X signals.

### 4.1 Why people want a personal assistant

Users want help with repeated life and work administration:

- Email and inbox triage.
- Calendar and scheduling.
- Reminders and follow-ups.
- Meeting notes and action items.
- Browser, PDF, and web research.
- Notes, files, and memory recall.
- Daily and weekly briefs.

The user value is not "AI can talk". It is "I do not need to repeatedly collect, remember, sort, and follow up."

Examples:

- Reddit discussion on why there is no default personal AI assistant yet: https://www.reddit.com/r/AI_Agents/comments/1nw8k5o/tons_of_ai_personal_assistants_being_built_why/
- HN discussion on AI using Gmail, SMS, Slack, Calendar: https://news.ycombinator.com/item?id=42247133
- Product Hunt Poke review: https://www.producthunt.com/p/poke-by-interaction-co/a-week-with-poke-review-a-promising-start-for-a-proactive-ai-assistant

### 4.2 Why people reject personal assistants

The main blockers are reliability and trust:

- "80 percent works" is not enough for email, calendar, files, or external actions.
- Users dislike broad permissions before value is obvious.
- Users do not want another app that requires weeks of configuration.
- Users fear hidden memory, hidden data use, and invisible automation.
- Users tolerate wrong drafts more than wrong external actions.
- Users lose confidence when an agent says work is handled but background state, logs, or delivery prove otherwise.

Examples:

- HN "less capability, more reliability" discussion: https://news.ycombinator.com/item?id=43535653
- Reddit OpenClaw week test discussion: https://www.reddit.com/r/AI_Agents/comments/1qz9rip/i_spent_a_week_testing_openclaw_cool_demo_but_i/
- Reddit all-in-one assistant request: https://www.reddit.com/r/AI_Agents/comments/1udmt1b/looking_for_an_allinone_ai_personal_assistant/

### 4.3 Memory UX principles from users

Memory must be:

- Visible: show what is remembered.
- Explainable: show why it was used.
- Editable: allow corrections.
- Deletable: delete the actual memory, not only a UI summary.
- Exportable: user can take it out.
- Scoped: personal, assistant, project, workflow, and session memory stay separate.
- Selective: remember what matters, not everything seen.

### 4.4 Proactive UX principles from users

Proactive assistant value comes from preparation, not interruption:

- Default to Today, Inbox, or Digest.
- Escalate to system notification only for explicitly subscribed or high-risk events.
- Avoid repeated clarification questions for lightweight capture.
- Provide reactive/proactive mode boundaries.
- Show latency, cost, failure, and last run when relevant.

### 4.5 Five-round stress test

1. Hypothesis: more memory makes the assistant better.
   Counterexample: larger memory can reduce relevance, inflate review queues, and crowd out the current task.
   Revision: optimize useful-hit rate and attention tax, not memory count.
2. Hypothesis: one shared memory compiler is enough for main chat and assistants.
   Counterexample: compiler budgets do not automatically preserve role boundaries; assistant self memory is operational learning, not user identity.
   Revision: keep one compiler, but require domain, scope, bridge policy, and TTL before crossing user, assistant, project, workflow, or session memory.
3. Hypothesis: sending all self-learning into Learning Inbox is safe enough.
   Counterexample: review fatigue can hide high-value lessons behind low-value guesses.
   Revision: add write taxonomy and promotion thresholds before inbox creation; behavior-changing lessons require explicit approval.
4. Hypothesis: background agents mainly need better reliability.
   Counterexample: the user also needs to know why something ran, what it used, what changed, and how to undo it.
   Revision: treat Automation Center and Evidence Drawer as runtime features, not documentation.
5. Hypothesis: LongRun controls will naturally make the product calmer.
   Counterexample: if LongRun is another queue, it adds work.
   Revision: LongRun should be the backend control ledger; user-facing attention still collapses into Today and Automation with dedupe, owner, occurrence, and undo.

## 5. Current Code Reality

### 5.1 What is already real

The current desktop codebase already has strong runtime foundations.

- Today aggregate exists: `desktop/src/main/services/personal-assistant-aggregate-service.ts`.
- Action state exists with atomic JSON write, serialized mutation, dismiss/snooze/resolved, undo support, schema version, and TTL compaction: `desktop/src/main/services/personal-assistant-action-state-service.ts`.
- Personal assistant contract exists: `desktop/shared/contracts/personal-assistant.ts`.
- Memory domains and compiler budget exist: `desktop/shared/contracts/memory-domain.ts` and `desktop/src/main/services/memory-context-injection.ts`.
- Memory candidates can be approved, applied, and rolled back across memory roots, reminders, task commitments, standing orders, skill drafts, and assistant self memory: `desktop/src/main/services/memory-candidate-apply-service.ts`.
- Assistant self memory has a real domain and silicon person scope, and candidates are generated from explicit markers, user correction, and scoped stuck-session awareness signals. Repeated stuck signals are now counted through `occurrenceCount` and grouped by assistant scope before entering review: `desktop/src/main/services/memory-candidate-extractor.ts`, `desktop/src/main/services/awareness-signal-collector.ts`, `desktop/src/main/services/memory-review-service.ts`.
- Scheduler has tick, lease, renewal, retry, skip-missed, watchdog, timeout, execution runs, and ledger hooks: `desktop/src/main/services/time-scheduler.ts` and `desktop/src/main/services/time-orchestration-store.ts`.
- Awareness runtime has routine tick, signal collection, decision, policy, action execution, ledger, and delivery event paths: `desktop/src/main/services/awareness-runtime.ts`.
- LongRunLedger exists: `desktop/src/main/services/long-run-ledger.ts`.

### 5.2 What is incomplete

The backend runtime is ahead of the UI and control plane.

- Today still has legacy learning candidate scanning and new aggregate path. The normal path is improved by hiding legacy schedule-job projections already promoted by the aggregate, but full migration to aggregate-only attention is not complete.
- Aggregate dedupe now has cross-source `correlationKey` support for schedule jobs, awareness signals, delivered ledger records, Today brief items, and learning recovery candidates. Remaining risk is that future source kinds can reintroduce duplicate attention unless they adopt the same correlation contract.
- LongRunLedger APIs exist, and Today now has a minimal action row for actionable records. Retry re-enters the real schedule job executor for `schedule_job` records. Cancel can abort an active scheduler run and, for workflow-backed schedule jobs, uses persisted `workflowRunId` as a fallback to cancel the spawned workflow runner. Workflow-backed schedule jobs now keep the LongRun record open until the spawned workflow reaches a terminal status, instead of marking the ledger succeeded at spawn time; workflow `waiting-input` is reflected as LongRun `waiting_user` without stamping `finishedAt`. The main-process scheduler wiring now preserves `ledgerRecordId` when handing work to the job executor, so workflow-backed schedule jobs can bind `sourceLongRunRecordId` before launch. Agent-task LongRun records now update by `agent_task + sourceId` instead of generating duplicate ledger rows, LongRun retry/cancel routes back to the real AgentTask runtime, and standalone `workflow_run` LongRun cancellation now routes to the workflow cancellation bridge by `workflowRunId` or `sourceId` when the runner is still active. Failed workflow cancellation no longer closes the ledger as cancelled, and standalone workflow retry now returns an explicit unsupported result instead of no-op success. Today suppresses the legacy AgentTask row when the same task is already surfaced through LongRun controls, and Time Center's background automation card now embeds the same LongRun controls. A full Automation Center still needs stronger control-surface plumbing.
- Standing orders have IPC/preload/store surfaces, but not a strong user-facing management surface.
- Awareness delivery targets exist, but some channels are still event broadcasts rather than full side effects.
- Scheduler is Electron main-process based, not an always-on OS-level runner.
- Startup immediate tick and power-resume catch-up tick now have runtime hooks. Active schedule-job cancellation has a cooperative abort registry, and workflow-backed schedule jobs now retain `workflowRunId` for LongRun cancellation fallback plus workflow terminal/non-terminal status writeback. The current workflow cancellation bridge is still hot-runner-only; cold resume/retry remains a separate workflow-engine capability, not a UI promise. User-visible recovery still needs to be treated as trust work, not only runtime polish.

### 5.3 Scheduler maturity assessment

The scheduler is meaningful runtime infrastructure, but not yet a complete personal scheduled-task product.

What is mature enough:

- It supports reminders and schedule jobs in one tick loop.
- It handles once, interval, and cron-style jobs.
- It records execution runs and long-running ledger entries.
- It has claim/finish lease hooks, lease renewal, abort on lost lease, active schedule-job cancellation, retry state, failure pause, skip-missed wake policy, a tick watchdog, optional execution timeout, and manual "run now".
- It can route jobs to workflow, silicon-person message, or assistant-prompt executors.
- It requests a catch-up tick on app scheduler start and system power resume, so due work does not wait for the next full interval.

What is still missing for a trusted personal assistant:

- A single Automation Center where users can inspect, pause, resume, retry, cancel, delete, and understand every scheduled item and background run. Today now exposes a small long-run action row, but it is not yet the complete control center.
- Clear user-facing distinction between reminder, recurring prompt, monitoring task, workflow automation, and awareness routine.
- Capacity-aware scheduling like Motion, and meaningful-change monitoring like ChatGPT Tasks.
- Stronger notification policy: digest by default, interrupt only for explicit or high-risk cases.
- A shared renderer predicate for delivered ledger visibility, so future UI panels do not drift from the aggregate service.

## 6. Product Positioning

MyClaw Personal should be positioned as:

> A local-first personal control plane for memory, daily action, and safe automation.

It should not compete by saying "the agent does everything". It should compete by being calmer, more inspectable, more reversible, and more locally controllable.

The product promise should be:

- Fewer repeated explanations.
- Fewer lost commitments.
- Fewer noisy reminders.
- More reliable recovery when automation fails.
- Clearer boundaries between user memory, assistant self memory, project memory, workflow memory, and current session memory.

## 7. Target Product Surfaces

### 7.1 Today

Today is the default daily entrance. It should answer:

- What needs my attention now?
- What did the assistant already do?
- What failed and needs recovery?
- What should be learned or ignored?
- What can I safely dismiss, snooze, resolve, or undo?

Today must be a bounded action queue, not a feed.

### 7.2 Memory Center

Memory Center should show:

- User memory.
- Assistant self memory.
- Project memory.
- Workflow memory.
- Session-derived candidates.
- Source evidence, trust level, last used time, last modified time.
- Edit, delete, export, quarantine, rollback, and "do not use again".

### 7.3 Automation Center

Automation Center should unify:

- Schedule jobs.
- Reminders.
- Workflows.
- Awareness routines.
- Standing orders.
- Agent tasks.
- LongRunLedger records.
- Failed, running, skipped, paused, suppressed, and delivered states.

The user should be able to pause, resume, retry, cancel running work, delete, inspect evidence, and understand next trigger.

### 7.4 Evidence Drawer

Evidence Drawer should appear beside chat answers and background actions.

It should show:

- Used memory ids.
- Dropped memory reasons.
- Token budget usage.
- Tool calls.
- Files or routes used.
- Automation policy or standing order that allowed an action.
- Rollback or feedback options.

### 7.5 Learning Inbox

Learning Inbox should remain the approval surface, but must not become an endless chores list.

It should:

- Batch low-risk candidates.
- Auto-expire stale low-confidence candidates.
- Group duplicates.
- Ask for one-click decisions.
- Capture rejection reasons as learning signals.

## 8. Architecture Direction

### 8.1 One Attention Plane

All user attention should flow through a single attention plane:

`PersonalAssistantAggregate + LongRunLedger + ActionState`

Each action item should have:

- Stable id.
- Source kind and source id.
- Occurrence key.
- Correlation key.
- Owner scope.
- Priority.
- Evidence ids.
- Current action state.
- Status history.
- Next action route.
- Undo path.

### 8.2 One Memory Compiler

All long-term memory injection must go through Memory Compiler.

Required metadata:

- Domains considered.
- Scope filters.
- Trust threshold.
- Requested and effective token budget.
- Memory ids used.
- Evidence ids used.
- Dropped reasons.
- Sensitive content rejection result.
- Last used update.

No assistant self memory, project memory, or local evidence should bypass this compiler.

### 8.3 Hard Assistant Memory Isolation

Assistant self memory is not user profile memory.

- User memory answers: who the user is and what they prefer.
- Assistant self memory answers: how this assistant has learned to serve this user, what mistakes it should avoid, what commitments it has made, and what operational preferences it has.

Default assistant sessions should inject:

- `assistant_self` scoped to the `silicon_person`.
- Explicitly bridged user or project memory only when policy allows it.

Awareness-generated stuck-session lessons must preserve the same boundary. The collector now scopes stuck silicon-person sessions through the owning `ChatSession.siliconPersonId`, the runtime refreshes repeated active signals instead of dropping their occurrence count, and the review step groups stuck lessons by fingerprint plus assistant scope. This lets repeated failure lessons enter the assistant self-memory approval path without being mistaken for main-chat personal memory or another assistant's memory.

### 8.4 Safe Automation Runtime

Automation must be split into risk tiers:

- Observe: read and summarize.
- Draft: prepare but do not send.
- Suggest: recommend user action.
- Execute reversible: can run with standing order.
- Execute irreversible or external: requires explicit approval unless a high-trust standing order exists.

Automation runtime must record:

- Why it ran.
- Who or what authorized it.
- What source data it used.
- What it changed.
- Whether it can be undone.
- Next trigger.

## 9. Development Roadmap

### P0. Reduce Noise First

Goal: make the product feel calmer before adding more autonomy.

1. Remove Today legacy learning scan as the normal path. Keep it only as emergency fallback if aggregate service is unavailable.
2. Add correlation keys in `PersonalAssistantAggregate` so the same underlying schedule job or awareness issue does not appear multiple times.
3. Add action state owner and status history to make dismiss/snooze/resolve auditable.
4. Add source snapshot to action state so hidden/resolved items can be explained later.
5. Show hidden count and truncated reason in Today in plain language.

Primary files:

- `desktop/shared/contracts/personal-assistant.ts`
- `desktop/src/main/services/personal-assistant-aggregate-service.ts`
- `desktop/src/main/services/personal-assistant-action-state-service.ts`
- `desktop/src/renderer/pages/TodayPage.tsx`
- `desktop/tests/personal-assistant-action-state-service.test.ts`
- `desktop/tests/today-learning-review.test.tsx`

Success criteria:

- One real-world failure creates one primary Today item.
- User can dismiss, snooze, resolve, and undo without repeated resurfacing.
- Today remains bounded even with more than 100 pending candidates.

### P1. Make Automation Recoverable

Goal: turn existing runtime records into a user-control surface.

1. Add LongRunLedger panel to Time Center or Automation Center.
2. Add standing order management panel.
3. Expand the new Today LongRun action row into Time Center / AutomationHealthCard so users do not have to rely on Today to control background runs. The Time Center side rail now embeds the same LongRun controls; a dedicated Automation Center remains open.
4. Extend `long-run:cancel` beyond schedule-job active runs. Schedule-job cancellation now calls `timeScheduler.cancelJob`, and workflow-backed schedule jobs fall back to `workflowRunId` cancellation after the short schedule active-run window closes. Their LongRun records stay running until workflow terminal writeback closes them, and `waiting-input` keeps the workflow runner active for later resume/cancel. Agent-task cancellation now routes to the AgentTask runtime. Standalone workflow-run cancellation now calls the workflow cancellation bridge, using `workflowRunId` when present and `sourceId` as the run id fallback, and failed downstream cancellation keeps the ledger open instead of falsely marking it cancelled.
5. Make `long-run:retry` route to the correct executor for every supported source. Schedule-job retry already re-enters `timeScheduler.executeJobNow`; agent-task retry now reuses the AgentTask retry runtime. Standalone workflow retry now returns an explicit unsupported result until workflow cold retry/resume semantics are defined.
6. Wire delivery targets beyond broadcast-only paths where product behavior claims them.
7. Keep startup immediate tick and power resume tick covered by regression tests as scheduler trust infrastructure evolves.

Primary files:

- `desktop/src/main/services/time-scheduler.ts`
- `desktop/src/main/services/long-run-ledger.ts`
- `desktop/src/main/ipc/awareness.ts`
- `desktop/src/preload/index.ts`
- `desktop/src/renderer/stores/workspace.ts`
- `desktop/src/renderer/pages/TimeCenterPage.tsx`
- `desktop/src/renderer/components/time/*`

Success criteria:

- User can see every running, failed, skipped, and delivered background item.
- Cancel means underlying work stops where technically possible.
- Retry re-enters the real execution path.
- App wake and app start do not wait up to one full interval for obvious due work.

### P2. Make Memory Governed

Goal: make self-learning useful without creating hidden user-model drift.

1. Add Memory Center view for user, assistant self, project, workflow, and session-derived memory.
2. Add source, trust, scope, last used, last updated, and applied target display.
3. Add Evidence Drawer for chat and background actions.
4. Add candidate batching, duplicate grouping, stale candidate expiry, and low-trust backlog cap.
5. Add last-used updates from Memory Compiler usage metadata.
6. Enforce stricter default assistant self memory isolation. Stuck-session awareness signals now retain silicon-person scope, repeated active signals keep accumulating `occurrenceCount`, and memory review no longer merges stuck lessons across assistants; the next check is ensuring all generated candidates show that target clearly in Learning Inbox before approval.

Primary files:

- `desktop/shared/contracts/memory-domain.ts`
- `desktop/src/main/services/memory-context-injection.ts`
- `desktop/src/main/services/memory-vault/service.ts`
- `desktop/src/main/services/memory-candidate-apply-service.ts`
- `desktop/src/main/ipc/memory.ts`
- `desktop/src/renderer/pages/LearningInboxPage.tsx`
- New or expanded Memory Center renderer surfaces.

Success criteria:

- User can answer "what does it know about me" and "why did it use this".
- User can remove or quarantine a bad memory and see it stop affecting future work.
- Assistant self memory does not bleed across assistants or main chat unless explicitly bridged.

### P3. Add Safe Proactivity

Goal: expand initiative only after the control plane is trustworthy.

1. Add shadow mode for new standing orders, schedules, and automations.
2. Add dry-run reports that show what would have happened.
3. Add daily and weekly digest generation.
4. Add email/calendar/file connectors only with read-only first mode.
5. Add write actions only behind approval or high-trust standing order.

Success criteria:

- New automation proves usefulness before it acts.
- Read-only value works before write authority is requested.
- Proactive work reduces repeated user effort without increasing notification fatigue.

## 10. Metrics That Can Prove or Disprove the Direction

The optimization direction is wrong if memory count, automation count, and notification count grow while human burden grows too.

Track these metrics:

- Repeated explanation rate: user restates already-approved preferences within 14 days.
- Memory net harm rate: rollback plus quarantine plus delete divided by applied candidates.
- Scope confusion rate: corrections caused by wrong user/project/assistant/workflow scope.
- Memory useful hit rate: injected memories that were actually relevant and not later contradicted.
- Attention tax: time spent managing Today, Learning, Automation, and Memory divided by estimated time saved.
- Notification fatigue rate: dismiss plus snooze divided by total surfaced items.
- Automation regret rate: automated action reverted, paused, deleted, or rule-edited within 24 hours.
- Silent failure discovery delay: median time from failed job to user awareness.
- Authorization shrink rate: user disables memory, notification, connector, or automation after enabling it.
- Pending debt growth: pending candidates plus snoozed actions plus unresolved failed records over time.
- Multi-agent coordination tax: duplicate items, conflicting suggestions, and handoff count per user goal.

## 11. What Not To Do

- Do not make longer context the product strategy.
- Do not silently write long-term memory.
- Do not let background jobs directly mutate user memory.
- Do not ship broad email/calendar/file write permissions before read-only workflows are trusted.
- Do not create separate Today, Learning, Awareness, Schedule, and Ledger queues that all demand attention independently.
- Do not treat audit logs as enough. Users need plain recovery actions.
- Do not add always-on recording or screen capture by default.
- Do not let each assistant freely read all personal memory by default.

## 12. Immediate Next Development Slice

The next slice should be:

> Unify Today attention and remove duplicate projections.

Implementation tasks:

1. Add `correlationKey`, `owner`, `sourceSnapshot`, and status `history` to personal assistant action contracts.
2. Teach aggregate service to correlate schedule job related signals, ledger entries, recovery candidates, and agent tasks.
3. Keep action state filtering occurrence-aware.
4. Make Today render one primary item per correlated issue.
5. Move legacy learning candidate scan behind aggregate-unavailable fallback.
6. Add tests proving duplicate source events collapse into one Today action.
7. Add tests proving dismiss/snooze/resolve history survives reload and TTL compaction.

This is the highest leverage because it directly reduces user-facing noise without inventing a new subsystem.

## 13. Final Product Principle

The product should feel like this:

> MyClaw remembers enough to stop asking me the same things, acts only when the boundary is clear, explains what it used, and gives me a simple way to undo or quiet anything I do not want.

That is a stronger personal assistant than one that merely has more memory, more agents, and more scheduled jobs.
