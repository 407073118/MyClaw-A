# MyClaw Personal Assistant Memory Architecture Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 把 MyClaw 个人助手从“会话式执行工具”升级为“具备用户记忆、助手自我记忆、项目记忆和会话工作记忆的个人长期助手”，并确保这种学习不会导致上下文爆炸、记忆污染或审批疲劳。

**Architecture:** 以现有 Desktop 本地 runtime 为主，不推倒重写。第一阶段不新建第二套 LearningStore，而是收束现有 MemoryVault、memory_candidates、Personal Prompt、Silicon Person、Awareness、StandingOrder、LongRunLedger、Skills、Workflow 和 Time Orchestration，建立一个统一的 Memory Compiler。所有长期记忆都先外部化、分域、可审计，再由编译器按 scope / trust / budget / evidence top-K 注入。

**Tech Stack:** Electron 33、React 18、TypeScript 5.8、sql.js、Zustand、Vitest、现有 `desktop/shared/contracts/*`、`desktop/src/main/services/*`、`desktop/src/preload/index.ts`、`desktop/src/renderer/*`。

---

## 0. 多 Agent 调研后的整体优化方案

2026-06-26 复核结论：MyClaw Personal 不应该被设计成“更长上下文的聊天框”，而应该被设计成一个可治理的个人操作系统层。它的核心价值不是记住更多内容，而是让用户少重复解释、少维护任务、少查找旧上下文、少担心后台动作失控。

本轮调研并行拆成三条线：

- 同行产品线：Hermes、OpenClaw、ChatGPT Memory / Tasks、Claude Memory / Projects、Gemini Memory / Daily brief、Lindy、Zapier、IFTTT、Limitless / Rewind、Manus。
- 真实用户线：Reddit、Hacker News、OpenAI / Anthropic 社区、X 公开反馈，重点看用户为什么觉得好用或难用。
- 代码现实线：只读审计当前 `desktop` 主进程中的 memory、awareness、scheduler、agent task、workflow、long-run ledger。

三条线共同指向同一件事：个人助手“越用越好用”只有在外部化、分域、限额、可解释、可回滚、可停用的前提下成立。否则自学习会反过来制造上下文爆炸、错误记忆沉积、后台任务噪声和用户信任损耗。

### 0.1 产品北极星

MyClaw 的个人助手北极星应定义为：

> 帮用户把反复解释、反复查找、反复提醒、反复复盘的事情，变成可见、可控、可回滚的长期协作资产。

这和企业助手不同。企业助手优先是权限、审计、多人流程；个人助手优先是偏好、节律、连续性、少打扰和长期相处。企业可以接受“流程统一但冷冰冰”，个人不会；个人助手如果没有记忆，会像临时工具，如果乱记，会像不可信的人。

因此优化目标不是“让助手更主动”，而是“让助手的主动性有边界”：

- 主动前：知道为什么该做、是否有授权、是否会打扰。
- 主动中：能记录用到哪些记忆、工具、工作流和决策。
- 主动后：能展示结果、失败原因、下次触发、暂停/恢复/删除入口。
- 学习时：先成为候选，再由用户或受信策略批准，不直接污染长期系统。

### 0.2 同行启发

| 产品 | 最值得借鉴 | 对 MyClaw 的落点 | 不能照搬的地方 |
| --- | --- | --- | --- |
| Hermes | 记忆、skills、cron、subagents 组成闭环 | 学习不止写 memory，还要沉淀 skill、standing order、schedule job | 没有裁剪和审批会变成黑箱自改进 |
| OpenClaw | `MEMORY.md`、active memory、commitments、heartbeat、多渠道 | 长期事实、短期承诺、值守任务必须分层 | 多渠道触达会放大权限和骚扰风险 |
| ChatGPT | Memory 管理页、Tasks 统一页、active task limits | Memory Center + Automation Center 是信任入口 | 不能把 memory summary 当完整可审计存储 |
| Claude | 项目级记忆、chat search、可编辑 memory summary | project / assistant / user scope 必须清楚 | 全局记忆和项目记忆若边界不清会串台 |
| Gemini | Daily brief、connected apps、主动摘要 | Today 应成为个人助手每日入口 | Connected apps 的自动化必须默认保守 |
| Lindy / Zapier / IFTTT | run history、activity feed、任务监控、debugging | 后台任务要有运行历史和排障入口 | 无观测的跨应用 agent 很难信任 |
| Limitless / Rewind | ambient capture、会议摘要、时间线 | 可作为 capture 入口或外部 memory source | 录音同意、隐私、低质量捕捉不能默认开启 |
| Manus | sandbox、wide research、多 agent 大任务 | 适合研究/制作型任务拆分 | 对日常个人助手偏重，不能作为默认形态 |

关键取舍：MyClaw 应该吸收 Hermes 的闭环、OpenClaw 的文件化/本地化、ChatGPT/Claude 的用户控制面、Lindy/Zapier/IFTTT 的运行历史，而不是追求“所有东西都自动、所有渠道都接入、所有上下文都记住”。

### 0.3 真实用户视角

社区反馈可以归成六个用户任务：

1. **少重复解释。** 用户愿意让助手记住稳定偏好、项目背景、工作方式，因为这直接省时间。
2. **别乱记。** 用户不接受把临时情绪、一次性任务、旧项目变量写成长期事实。
3. **别偷偷用。** 用户要知道本轮回答用了哪些记忆，后台任务为什么触发。
4. **能停能删。** 记忆和自动化必须能暂停、删除、导出、回滚；删除不能只删 UI 摘要。
5. **别打扰。** 失败、候选、通知不能刷屏；低价值信息应进 digest 或 inbox。
6. **自动化要可排障。** 用户不怕任务失败，怕不知道失败在哪里，也不知道怎么恢复。

这意味着用户体验上必须先建五个控制面：

- **Today。** 每天打开先看今天要做什么、助手做了什么、哪里需要用户处理。
- **Learning Inbox。** 集中处理“要不要记住、要不要变成任务、要不要生成技能”。
- **Memory Center。** 查看、编辑、删除、导出用户记忆、助手自我记忆、项目记忆。
- **Automation Center。** 管理 schedule job、workflow、standing order、awareness routine、agent task。
- **Evidence Drawer。** 在回答和后台任务旁展示使用的记忆、文件、工具和决策理由。

### 0.4 当前代码现实

当前项目不是从零开始，底座相当多：

- `SiliconPerson` 已经有独立实体、工作区、模型配置、会话和 `assistantSelfMemory`。
- `memory_candidates` 已有 pending / approved / rejected / applied / rolled_back 等候选生命周期。
- Memory domain 已有 `session | user | assistant_self | project | workflow` 的方向。
- Time Orchestration 已有 reminder、schedule job、execution run、lease、retry、wake policy、startup recovery。
- Awareness 已有 routine、signal、decision、standing order、delivery、ledger、audit event。
- Agent Task 已能排队、执行、取消、追问、回写结果。

但代码审计也确认了几个关键缺口：

- schedule job 本地调度器较成熟，但它随 Electron 主进程启动/停止，不是强 SLA 的 always-on runner。
- awareness 能观察、能决策、能记账；`execute_schedule_job` 已接到 `TimeScheduler.executeJobNow`，`create_agent_task` 已接到 Agent Task 可复用运行桥，`trigger_workflow` 已接到 workflow:start-run 主链路，`notify_user` 已接到现有提醒通知服务并具备系统通知失败后的应用内兜底。
- delivery 服务理论上有 Today、chat card、dock badge、system notification，但 runtime 目前主要还是 broadcast event，触达链路不完整。
- 助手自我记忆结构上独立，但运行时仍默认桥接 `personal` scope，这更像软隔离，不是硬隔离。
- `approveCandidate()` 只改候选状态，真正应用要单独走 apply；“批准后自动变成可回滚行为补丁”的学习策略编译层还不存在。
- LongRunLedger 更偏审计账本，取消、重试、恢复还没有成为跨 schedule/workflow/session 的统一控制面。

所以当前判断是：MyClaw 已经有“观察、候选、调度、审计”的骨架，但还缺“编译、执行、投递、回滚”的闭环。

### 0.5 架构总路线

整体架构按五层收束：

1. **Memory Compiler。** 唯一的记忆注入入口，按 domain、scope、trust、TTL、sensitivity、budget、evidence top-K 编译上下文。禁止多条链路各自塞记忆。
2. **Learning Candidate Pipeline。** 所有学习先成为候选：用户偏好、助手服务教训、项目事实、skill draft、standing order、reminder、schedule adjustment。
3. **Assistant Workspace。** 每个助手拥有独立 `assistant_self` 记忆、skill drafts、commitments、失败教训和运行偏好；共享用户记忆必须通过显式 bridge。
4. **Automation Runtime。** schedule job、workflow、standing order、awareness routine、agent task 统一纳入 Automation Center 和 LongRunLedger。
5. **Evidence + Control UI。** 每次回答和后台执行都能解释“用了什么、做了什么、为什么、结果如何、如何撤销”。

最重要的约束是：记忆读取和记忆写入分权。普通后台任务默认可以读取必要的低风险记忆，但不能写长期记忆；写入必须进入候选箱，或由用户明确开启的 maintenance job 执行。

### 0.6 开发优先级

| 优先级 | 目标 | 直接价值 | 主要代码面 |
| --- | --- | --- | --- |
| P0 | Memory Compiler 硬预算 | 先防上下文爆炸和记忆串台 | `context-compiler`、memory injection、usage metadata |
| P0 | Automation Center | 用户能看后台任务、失败和恢复入口 | Time Center、awareness、workflow、standing order、LongRunLedger |
| P0 | Awareness 执行闭环 | 值守不只生成提醒，还能安全触发动作 | `awareness-runtime`、`awareness-action-executor`、risk gate |
| P1 | 助手独立记忆硬边界 | 防主聊天、用户画像、助手自我记忆混用 | `silicon-person`、sessions memory scope、assistant bridge |
| P1 | Evidence Drawer | 个性化和自动化可解释 | used memory ids、tool ids、workflow ids、dropped reason |
| P1 | Learning Strategy Compiler | 批准候选后生成可回滚行为补丁 | memory candidate apply、standing order、schedule patch |
| P2 | 打扰预算和负载预算 | 防审批疲劳和后台资源占用 | awareness backlog、candidate cooldown、root scan scheduler |
| P2 | Durable Runner 评估 | 应用关闭后仍可靠执行 | scheduler 外置服务或系统级 launch agent |
| P3 | 多渠道触达 | IM、邮件、浏览器、语音放大能力 | channel adapters、permissions、audit |

近期开发顺序应更具体：

1. 补完 `awareness -> action -> approval -> delivery`。`notify_user` 已经能通过现有提醒通知服务触达系统通知和聊天页应用内提醒；下一步补 Today 持久补看、dock/app badge 和全局通知中心控制面，所有动作继续走 risk gate。
2. 把 Time Center 升级为 Automation Center。把 schedule job、workflow、standing order、awareness routine、agent task 放到同一个按主体过滤的控制台。
3. 给 LongRunLedger 增加控制语义。取消要能取消底层任务，retry 要能重试底层任务，heartbeat 要能反映长任务真实存活。
4. 建 Memory Compiler 的 metadata 合同。每轮输出 used memory ids、dropped reason、budget usage、scope/trust 决策。
5. 改助手默认记忆策略。`assistant_self` 必须硬隔离；是否读取 `personal` 用户记忆由显式策略控制。
6. 做 approved candidate 到 runtime behavior patch 的编译器。把“批准候选”从改状态升级为生成可回滚的 prompt policy / standing order / schedule patch / assistant self memory patch。

2026-06-26 当前落地进展：Today 已接入个人助手聚合行动队列；当聚合快照存在时，旧版“待审批学习”区会隐藏，避免用户同时看到新行动队列和旧空态，保持学习候选只从一个主入口处理。

2026-06-26 追加落地进展：Today 行动队列已补第一版用户处理状态。主进程新增独立 `personal-assistant-action-states.json` 持久层，聚合服务会隐藏 dismissed、resolved 和仍在 snooze 窗口内的行动项，同时保留 sourceCounts 反映真实源系统积压。Renderer 侧已提供“忽略 / 稍后 / 今日已处理”入口；跨层已补 `clearActionState` 撤销底层能力，可清除指定 occurrence 的处理状态并刷新 Today 队列；Today 页面已补最近一次操作的“撤销”入口。持久层已写入 `schemaVersion: 1`，并在读取/更新/清除时串行压缩过期状态：过期 snooze 会清理，dismissed/resolved 默认保留 90 天后清理。后续继续补 owner、状态历史和源系统联动。

### 0.7 五轮反证评估

**第一轮：自学习一定会让助手更好用吗？**
不一定。只有稳定事实、长期偏好、可复用流程和失败教训适合长期化。临时上下文、一次性情绪、未验证推断进入长期记忆会污染后续任务。因此写入门槛必须高于读取门槛。

**第二轮：上下文越长越好吗？**
不是。长上下文会增加成本、延迟和注意力污染。MyClaw 必须坚持单个 memory section、3-5 条长期记忆、800-1024 tokens、最多 10% compile budget、dropped reason 可见。

**第三轮：助手需要独立记忆吗？**
需要，而且必须和用户画像分开。用户画像回答“用户是谁、偏好什么”；助手自我记忆回答“我作为这个用户的这个助手，学到了如何服务、犯过什么错、承诺了什么”。两者混在一起会导致主聊天和助手后台任务互相污染。

**第四轮：定时任务机制已经完善了吗？**
schedule job 层面已经具备 tick、lease、retry、wake policy、startup recovery、失败熔断和主体 active 上限，完成度中高。但个人助手自动化层还不完善，因为 awareness 动作、投递、审批、恢复和 ledger 控制还没完整闭环；同时 Electron 进程退出后不能提供强可靠值守。

**第五轮：用户会接受主动助手吗？**
会，但条件苛刻。用户接受的是“少打扰、可解释、可暂停、可回滚、有历史”的主动助手，不接受黑箱后台脚本。主动性必须有预算、来源、运行历史和 kill switch。

最终结论：理论成立，但有明确最大限制。最大限制不是模型上下文大小，而是记忆治理、自动化可控性、用户信任和运行可靠性。只要这些限制不硬编码进产品，自学习就会从资产变负债。

### 0.8 必须做、可选做、暂不做

**必须做：**

- 分域记忆和唯一 Memory Compiler。
- Assistant Self Memory 的硬隔离和显式共享桥。
- Learning Inbox 的候选审批、编辑、回滚、忽略类似。
- Automation Center 的运行历史、失败原因、暂停/恢复/删除。
- Awareness 动作真实执行依赖和 risk gate。
- 每轮回答和后台任务的 evidence metadata。
- 打扰预算、候选预算、active task 上限和低信任候选降载。

**可选做：**

- 接 Mem0 / Zep / Limitless 作为外部 memory backend。
- 外置 durable runner，提供应用关闭后的长期值守。
- 多渠道 IM / 邮件 / 浏览器触达。
- 多 agent kanban / wide research 工作台。

**暂不做：**

- 默认 always-on 屏幕/录音捕捉。
- 静默写长期用户画像。
- 后台 agent 直接改用户长期记忆。
- 无审计的跨应用写操作。
- 全局无边界共享主聊天、助手、项目记忆。

### 0.9 2026-06-26 多代理复核后的整体优化方案 v2

本轮额外下发四类代理：竞品研究、用户声音研究、代码库审计、反方评估。综合结论是：MyClaw Personal 的下一阶段不应继续堆“更多记忆、更多任务、更多通知”，而应把已有 memory / scheduler / awareness / agent task 能力收束成一个低噪声、可解释、可撤销的个人助手控制面。

外部竞品给出的稳定方向：

- ChatGPT Memory / Tasks / Projects 证明用户接受跨会话记忆和定时任务，但前提是有 memory 管理页、任务管理页、删除/暂停/恢复/编辑入口。参考：[OpenAI Memory FAQ](https://help.openai.com/articles/8590148-memory-faq)、[Tasks in ChatGPT](https://help.openai.com/en/articles/10291617-tasks-in-chatgpt)、[Projects in ChatGPT](https://help.openai.com/en/articles/10169521-projects-in-chatgpt)。
- Claude 的记忆和 Projects 更强调按需检索、项目边界和用户开关，说明 personal assistant 的记忆应该是 scoped retrieval，不是全局混检。参考：[Claude chat search and memory](https://support.claude.com/en/articles/11817273-use-claude-s-chat-search-and-memory-to-build-on-previous-context)、[Claude Projects](https://www.anthropic.com/news/projects)。
- Gemini / Perplexity / Comet 把 scheduled actions、connected apps、browser agent 和后台任务组合起来，说明“主动性”会成为个人助手核心能力，但权限面和通知面必须被治理。参考：[Gemini Scheduled Actions](https://blog.google/products-and-platforms/products/gemini/scheduled-actions-gemini-app/)、[Gemini Personal Context](https://gemini.google.com/personal-context)、[Perplexity Tasks](https://www.perplexity.ai/help-center/en/articles/11521526-perplexity-tasks.html)、[Comet Privacy](https://comet-help.perplexity.ai/en/articles/12867415-comet-assistant-privacy-data-use)。
- Hermes 和 OpenClaw 证明本地、自托管、多入口、多 agent、cron、skills、persistent memory 的闭环有吸引力；但也暴露出自学习 hype、cron 上下文丢失、运维复杂度和权限放大的风险。参考：[Hermes docs](https://hermes-agent.nousresearch.com/docs/)、[Hermes Persistent Memory](https://hermes-agent.nousresearch.com/docs/user-guide/features/memory)、[Hermes Profiles](https://github.com/NousResearch/hermes-agent/blob/main/website/docs/user-guide/profiles.md)、[OpenClaw docs](https://docs.clawdbot.com/)、[OpenClaw GitHub](https://github.com/openclaw/openclaw)。
- Limitless / Mem / Recall / Raycast 说明个人助手的“好用”经常来自低摩擦捕捉、自动回流、命令面板和知识复习，而不是一个万能聊天入口。参考：[Limitless](https://www.limitless.ai/)、[Mem Heads Up](https://get.mem.ai/features/heads-up)、[Recall docs](https://docs.getrecall.ai/)、[Raycast AI Memory](https://manual.raycast.com/ai/chat)。

真实用户声音给出的强约束：

- 用户要的是替自己吞掉邮件、日历、提醒、跟进、周报等杂务；只会聊天的助手会被视为玩具。参考：[Reddit personal assistant comparison](https://www.reddit.com/r/automation/comments/1tubjzq/i_tried_every_single_personal_ai_assistant_for/)、[HN OpenClaw discussion](https://news.ycombinator.com/item?id=47783940)。
- 用户愿意给记忆，但记忆必须可见、可改、可删、可导出、可解释；黑盒记忆一旦记错，信任会快速下降。参考：[Reddit AI memory discussion](https://www.reddit.com/r/ArtificialInteligence/comments/1u9fzls/is_ai_memory_a_real_problem_or_just_bloated_up/)、[Reddit ChatGPT memory issues](https://www.reddit.com/r/ChatGPTPro/comments/1lu3unm/serious_ongoing_memory_issues_in_chatgpt_anyone/)。
- 主动提醒有价值，但高频低价值提醒会直接变成 spam；默认应进入 Today / Inbox / Digest，只有高风险或用户订阅事项升级为系统通知。参考：[Reddit proactive AI discussion](https://www.reddit.com/r/roastmystartup/comments/1rm7myj/would_you_use_an_ai_that_doesnt_wait_for_prompts/)。
- 自动化不是“80% 能做就行”，个人邮件、日历、文件、外发动作错一次就会伤信任；因此观察、建议、执行必须拆开，并且高风险动作先 shadow run 或审批。参考：[HN AI using Gmail/SMS/Slack/Calendar](https://news.ycombinator.com/item?id=42247133)、[Reddit AI agents adoption discussion](https://www.reddit.com/r/AI_Agents/comments/1nw8k5o/tons_of_ai_personal_assistants_being_built_why/)。
- 上下文窗口不是最大瓶颈。最大瓶颈是用户注意力、检索相关性、作用域隔离、误触发和可恢复性。参考：[HN Claude 1M context discussion](https://news.ycombinator.com/item?id=44878147)。

结合当前代码审计，MyClaw 的落地路线应改成四个产品面：

1. **Today Action Queue。** 继续强化 `personal-assistant-aggregate-service`，把 Today、awareness、learning candidates、agent task、schedule failures 聚成唯一行动队列。下一步不只是展示，还要给 action item 增加 `ack / dismiss / snooze / resolved / sourceSnapshot` 生命周期，避免用户每天重复看到同一件事。
2. **Memory Control Plane。** 以现有 `MemoryVault` 和 `memory_candidates` 为主，不新造 LearningStore。新增 memory evidence drawer、usage metadata、TTL、lastUsedAt、scope/trust/dropped reason 展示；助手自我记忆必须继续使用 `assistant_self` domain 和 `silicon_person` scope，主聊天读取 personal memory 必须显式 bridge。
3. **Automation Control Plane。** 现有 scheduler 已具备 tick、lease、retry、wake policy、startup recovery、watchdog 和 ledger；下一步补的是语义化操作：pause/resume/cancel-running/retry-from-ledger、失败恢复入口、运行原因、下次触发、权限边界。Time Center 应升级为 Automation Center。
4. **Learning Governance Loop。** 自学习不能直接等于写长期记忆。所有后台学习先进入候选；低信任候选有积压上限；高风险候选需要证据门槛；批准后由 compiler 生成可回滚 patch，目标可以是 user memory、assistant self memory、standing order、skill draft、reminder 或 schedule adjustment。

最小可交付路线应按“先减噪，再闭环，再增强主动性”推进：

1. P0：把 Today 行动队列变成用户唯一的每日入口，隐藏重复 legacy 区块，显示 sourceCounts、截断原因、处理状态和跳转路径。
2. P0：补 action item 生命周期和持久状态，支持 snooze、dismiss、resolved，并把用户负反馈写回 ranking/learning policy。
3. P0：补 Automation Center 的语义操作和失败恢复，不再只依赖 ledger 记录“发生过什么”。
4. P1：补 Memory Compiler metadata，把每轮使用/丢弃的记忆、scope、trust、token budget 展示给用户和测试。
5. P1：把助手自我记忆从“结构存在”推进到“独立审计、独立注入、独立回滚”，避免主聊天和助手后台任务互相污染。
6. P2：加入 shadow mode / dry run，用真实运行数据评估新 standing order、schedule job、automation 是否值得开启。
7. P2：做打扰预算和注意力预算，按日/周限制通知、候选、后台模型调用和 Today 可见项。

这版方案的判定标准不是“助手学到了多少”，而是：

- 用户重复解释次数下降。
- Today 未处理项和低价值通知不增长。
- 记忆批准率上升，回滚率和隔离率可控。
- 自动化失败能被定位、重试、暂停或修复。
- 每次主动行为都能解释来源、原因、权限和撤销路径。

### 0.10 2026-06-26 多代理调研后的执行版修正

本轮三类代理输出形成一个更硬的结论：MyClaw Personal 的差异化不应该是“更自主”，而应该是“更可控、更可见、更可撤销”。竞品侧，ChatGPT / Claude / Gemini 证明记忆、项目边界、定时任务正在成为个人助手标配；Hermes / OpenClaw / Manus / Lindy 证明后台任务、技能生成、审批和权限控制是行动型助手的关键；Mem / Raycast / Limitless 证明个人用户真正需要低摩擦捕捉和高质量回流，而不是企业式工作流配置。

真实用户声音把优先级进一步压实：用户会接受记忆，但要求能查看、编辑、删除、导出；用户会接受定时任务，但 read-only 与 write action 必须分开；用户会接受主动提醒，但默认要进 Today / Inbox / Digest，只有高风险或明确订阅事项才能打断；用户不会接受上下文无限堆叠、黑箱学习、发送/删除/改日程这类不可撤销动作。参考来源包括 Reddit / Hacker News / Product Hunt 上关于 ChatGPT memory、scheduled tasks、proactive assistant、notification fatigue、OpenClaw reliability 的讨论。

结合代码审计，当前已经完成的开发目标是：

- 助手具备独立工作空间、独立会话归属和 `assistantSelfMemory` 结构。
- Today 已有个人助手聚合队列，并用分页、扫描上限、最大可见项和 legacy 区块隐藏避免上下文爆炸。
- 学习候选默认进入审批流，不直接写长期记忆。
- 定时任务已有 lease、renew、retry、timeout、startup recovery、wake policy 和 execution run 记录。
- Today action-state 已完成第一版：独立 JSON 持久化、dismissed / snoozed / resolved 过滤、并发写串行化、snooze 时间校验、`occurrenceKey` 防止周期事项被永久误隐藏。

下一阶段的 P0 / P1 调整：

1. P0：把 Today Action Queue 做成唯一每日入口。继续补 `稍后 / 已处理 / 撤销` UI、sourceSnapshot、状态历史、源系统联动，避免只是“隐藏投影”。
2. P0：为 action-state 补 owner、schemaVersion、GC / TTL 和 source occurrence 策略。当前 JSON 可继续作为轻量起点，但当需要统计、同步、审计时迁入 SQLite。
3. P1：把“助手有独立自我记忆”升级为“助手记忆默认严格隔离”。默认只注入 `assistant_self + silicon_person`；用户画像、workspace、project 记忆通过显式 bridge 开启。
4. P1：定时任务补启动即 tick 和系统 resume tick，减少启动/唤醒后的延迟补跑窗口。
5. P1：Memory Control Plane 补 evidence drawer、usage metadata、lastUsedAt、trust、scope、dropped reason、导出/删除/回滚入口。
6. P2：上线 shadow mode / dry run，让新 standing order、schedule job、automation 先积累运行证据，再允许自动执行。

## 1. 背景与修正判断

个人助手和企业助手的关键差异不在模型，而在“长期相处”：

- 企业助手优先解决权限、审计、流程一致性、多人协作。
- 个人助手优先解决偏好、习惯、上下文、时间节律、低摩擦捕捉、自我迭代。
- 个人助手必须让用户感觉“它越来越懂我”，但不能偷偷学习、误学习或难以忘记。

本计划相对早期版本有一个关键修正：

> 主聊天不是唯一主体。个人助手必须同时考虑用户记忆、助手自我记忆、项目记忆和当前会话工作记忆。

如果只优化主聊天上下文，会得到一个“每次对话更长”的系统；如果只做用户画像，会得到一个“知道用户偏好但不会反省自己服务方式”的系统。真正的个人助手还需要独立的助手自我记忆，用来保存它作为某个用户助手的身份、服务教训、失败经验、技能草稿、长期承诺和运行状态。

竞品调研给出的共同结论：

- Hermes Agent 的强项是自学习闭环：官方描述包括从经验创建 skills、使用中改进 skills、主动提示沉淀知识、搜索过去会话、建立用户模型，并支持 cron 式 scheduled automations。参考：[Hermes Agent GitHub](https://github.com/nousresearch/hermes-agent)、[Hermes docs](https://hermes-agent.nousresearch.com/docs/)。
- OpenClaw 的强项是本地长期运行和多渠道触达：它是运行在用户设备上的 personal assistant，连接 WhatsApp、Telegram、Slack、Discord、iMessage 等渠道；官方 personal assistant guide 明确提醒要设置 `allowFrom`、使用专用号码、谨慎开启 heartbeat。参考：[OpenClaw GitHub](https://github.com/openclaw/openclaw)、[OpenClaw personal assistant setup](https://docs.openclaw.ai/start/openclaw)。
- ChatGPT 的强项是把记忆和任务做成用户可管理能力：Memory 区分 saved memories 与 reference chat history，支持查看、删除、优先级、历史版本；Tasks 支持统一任务页、暂停/恢复/编辑/删除、monitoring tasks 和 active task limits。参考：[OpenAI Memory FAQ](https://help.openai.com/en/articles/8590148-memory-faq)、[Scheduled Tasks in ChatGPT](https://help.openai.com/en/articles/10291617-tasks-in-chatgpt)。
- Claude 的强项是文件型、可编辑、按需读取的记忆：Claude Code auto memory 使用 `MEMORY.md` 索引，启动时只加载前 200 行或 25KB，topic files 按需读取；Claude API memory tool 强调 client-side memory directory 和 just-in-time retrieval。参考：[Claude Code memory](https://code.claude.com/docs/en/memory)、[Claude memory tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool)。
- Lindy 的强项是跨应用执行真实事务：邮件、日程、会议记录、行动项、集成、审批和安全控制组合成“替用户跑流程”的体验。参考：[Lindy](https://www.lindy.ai/)。
- Mem 的强项是 capture-first：语音、会议、网页、即时消息都能进入知识库，再自动组织、关联和召回。参考：[Mem](https://get.mem.ai/)。
- Limitless/Rewind 证明“记录一切”有吸引力，也证明它会遇到隐私、社会许可、导出、产品承诺和长期信任问题；控制项如停止/删除录音是底线，不是亮点。参考：[Limitless Privacy Policy](https://www.limitless.ai/privacy-policy)、[Rewind timeline](https://rewind.ai/what-happened-to-rewind/)。
- Browser-use、Open Interpreter、OpenManus、OWL 更像通用 agent/tool harness，能给 MyClaw 的浏览器、电脑控制、多 agent 执行提供技术参考，但不能直接替代个人助手的记忆治理和用户体验。参考：[Browser Use](https://browser-use.com/)、[Open Interpreter](https://www.openinterpreter.com/)、[OpenManus](https://openmanus.github.io/)、[OWL](https://github.com/camel-ai/OWL)。

研究与反方评估给出的硬约束：

- 长上下文不是万能，信息位置和上下文污染会影响模型表现。
- 纯 RAG 也不是银弹；资源足够时长上下文可能更强，但日常个人助手需要成本、延迟和污染可控。
- 记忆不能无限注入 prompt，必须外部化、分域、top-K 检索、可追溯。
- 后台 heartbeat / awareness 不能直接晋升长期记忆，否则会产生静默记忆污染。
- 记忆上限必须是运行时硬拒绝，不是文档建议。

MyClaw 当前已经具备底座：

- MemoryVault 可以维护文件型记忆和 evidence pack。
- memory_candidates 已经是候选审批入口的雏形。
- Personal Prompt 可以注入用户长期工作画像。
- Silicon Person 已经具备助手身份、工作区、会话和 workflow 基础。
- AwarenessRoutine、StandingOrder、LongRunLedger 已具备值守、授权、审计的雏形。
- Skills / Workflow / AgentTask 已具备流程复用和后台任务基础。

当前缺口不是“没有记忆”，而是缺少统一的多主体记忆架构和有界编译器。

### 1.1 真实用户反馈修订

社区调研把方向修正得更具体：用户要的不是“多记”，而是“少而准、能解释、能停掉、能删除、别打扰”。

来自 Reddit、Hacker News、GitHub issues 和 Product Hunt 的共性反馈：

- ChatGPT Memory 正反馈集中在“不用重复解释自己”；负反馈集中在旧记忆乱入、记忆过泛、记错、不可预测。
- ChatGPT Tasks 的真实阻力不是能否创建任务，而是任务是否可停、可查、可改、通知是否可信。
- Claude/MCP 用户常抱怨跨会话断层：新会话、压缩、MCP 失败后，规则和项目状态没有被系统级恢复。
- Rewind/Limitless 类 always-on capture 的核心阻力是隐私和社会许可，不只是技术准确率。
- Lindy 类产品的 PMF 来自“能跨应用做事”，但用户会追问多步 workflow 的准确性、审批和回滚。
- 高频生产力用户讨厌啰嗦和过度解释；风格偏好需要结构化设置，而不是每轮 prompt。

产品推论：

- 记忆写入必须比记忆读取更严格。读取错了可以忽略，写错了会长期污染。
- 候选学习应该默认进入 Review Inbox，而不是静默落库。
- 主动任务必须有控制台，能看到触发原因、下次运行、最近结果、暂停/删除。
- 记忆使用必须可解释，回答侧要能显示“本轮引用了哪些记忆”。
- 删除必须包括原文、索引、摘要、embedding/cache 和派生画像。
- 助手自我记忆必须独立于用户画像；后台 agent 的推断不能直接升级成用户长期事实。

### 1.2 当前项目已具备的开发底座

代码盘点确认，MyClaw 当前不是从零开始：

- 主聊天与助手会话已有逻辑分区：`siliconPersonId`、`currentSession`、会话归属校验和助手摘要回写已经存在。
- 每个 Silicon Person 已有独立配置基础：模型 profile、reasoning effort、approval mode、workspace skills/MCP。
- `assistantSelfMemory` 已进入契约，包含 `identityCore`、`serviceLessons`、`failureLessons`、`skillDraftIds`、`commitmentIds`、`operatingPreferences`。
- Memory domain/scope/trust/budget 已有雏形：`user`、`assistant_self`、`project`、`workflow`、`session`，以及 `low | medium | high | verified`。
- Memory context injection 已有硬预算、scope filter、trust filter、敏感信息拒注入和 usage metadata。
- Memory candidates 已有生命周期：pending、approved、rejected、dismissed、quarantined、applied、rolled_back。
- Candidate apply service 已能把候选写到助手自我记忆、MemoryRoot、提醒、任务承诺、Standing Order、Skill draft。
- Time Orchestration 已有 reminders、schedule jobs、execution runs、lease、retry、wake policy、startup recovery、skip missed 记录。

所以后续优化不应该新造一套“LearningStore”，而应该把这些已有部件收束为用户能理解的产品闭环。

### 1.3 最大限制模型

自学习收益会在这些条件下反转成负收益：

- 用户目标高频变化，记忆却默认长期有效。
- 短任务和临时情绪被当成稳定偏好。
- 写入门槛低于读取门槛。
- 检索召回不看 scope、trust、TTL、来源。
- 后台助手和主聊天共享一个全局记忆池。
- 记忆不可见、不可解释、不可删除或删除不彻底。
- 每轮把太多历史塞进上下文，造成延迟、成本和注意力污染。

硬约束：

- 每轮最多 1 个 memory section。
- 长期记忆最多 3-5 条、800-1024 tokens，且不超过 compile limit 的 10%。
- `identityCore` 常驻但极短；`serviceLessons`、`failureLessons`、`project facts` 只按需 top-K。
- 高影响记忆必须用户确认；后台来源只能生成低 trust 候选。
- 每条记忆都有来源、适用范围、置信度、过期策略、最近使用记录。
- 任何基于记忆的主动行为都必须能暂停、撤销、查看原因。

### 1.4 同行与社区证据补充

2026-06-25 追加调研后，整体方案需要更明确地站在人类使用侧：

- OpenClaw 把记忆拆成 `MEMORY.md`、每日工作记忆和 `DREAMS.md`，并明确 `MEMORY.md` 不是原始 transcript，也不是穷尽档案；如果超出 bootstrap 预算，只截断注入副本而保留磁盘原文。这证明“外部化 + 有界注入 + 人可审阅”比“无限上下文”更可靠。
- OpenClaw Active Memory 是可选、可 scoped 的 blocking memory sub-agent，默认只在 direct / persistent session 跑；文档明确说它不适合 automation、internal workers、one-shot API tasks。这正好支持 MyClaw 的原则：主聊天、助手后台任务和内部 worker 不能共享同一个记忆注入策略。
- Hermes Agent 的公开材料把闭环拆成 memory nudges、skill creation、session search、scheduled automations 和 subagents；但其 GitHub issue 也暴露出同一个张力：cron 需要读 memory，但默认写 memory 会污染长期记忆。因此 MyClaw 的自动化任务应默认“可读、不可写”，只有用户批准的 maintenance job 才能写入。
- ChatGPT Memory 新版强调 memory summary、sources、delete / disable / history restore；Tasks 强调统一 Scheduled page、pause / resume / edit / delete、active task limits。这说明个人助手的信任体验不是隐藏在模型能力里，而是集中控制台和可解释来源。
- Claude Projects 与 RAG 的方向是 project-contained memory 和按需检索，而不是把项目所有文件塞进上下文。MyClaw 的 project memory 也应按项目/助手/workflow scope 检索。
- Reddit 反馈把真实痛点说得很直接：用户在多个 AI 和多个 chat 间切换会丢上下文、反复解释、花时间找旧对话；另一个 memory 讨论也提醒，irrelevant memories 会把助手带偏，记忆必须像人脑一样有相关性过滤。
- Reddit 对 OpenClaw / always-on assistant 的反方意见也很关键：如果 persistent agent 记忆不可靠，用户每次都要核查输出，它就只是“多了步骤的聊天机器人”；所以 MyClaw 不能先追求完全自主，必须先交付可追溯、可暂停、可回滚。

2026-06-26 对自动化同类产品和用户讨论的复核进一步支持“轻量 action queue”路线：

- Zapier / IFTTT / Lindy / ChatGPT Tasks 的共同模式不是把失败变成高频通知，而是提供 run history、activity feed、replay / autoreplay、task history 或统一任务页，让用户能查原因、重试、暂停或修配置。参考：[Zapier history](https://help.zapier.com/hc/en-us/articles/8496291148685-View-and-manage-your-Zap-history)、[IFTTT Activity feed](https://help.ifttt.com/hc/en-us/articles/115004914234-How-to-use-the-IFTTT-Activity-feed)、[Lindy task debugging](https://docs.lindy.ai/fundamentals/lindy-101/tasks)、[ChatGPT Tasks](https://help.openai.com/en/articles/10291617-tasks-in-chatgpt)。
- Reddit / 社区反馈里对个人助手的负面体验集中在三类：记忆漂移或丢失、自动化静默失败、主动提醒变成噪声。因此 MyClaw 的自动化恢复入口应默认进入 Today / Learning Inbox / Time Center 的低噪声待处理队列，只在高风险或用户明确订阅时升级为通知。
- Limitless / wearable memory 的正反馈是“我不用再记会议笔记”；负反馈是设备不可靠、识别不准、记录无用内容。这对 MyClaw 的启发是：capture 入口可以扩，但低质量捕捉必须先进入短期层和 review 层，不能直接污染长期画像。

归纳成人类使用原则：

1. 用户愿意让助手记住“长期稳定、能省重复解释”的东西，不愿意让它把临时语境当成人设。
2. 用户接受主动任务，但前提是能查到触发原因、运行历史、下次时间、失败原因和停止入口。
3. 用户更信任能展示来源的个性化，不信任无法解释的“我记得你……”。
4. 用户需要跨工具连续性，但不想被单一平台锁死；MyClaw 的记忆应可导出、可审计、可迁移。
5. 模型上下文不是越大越好；正确策略是短常驻身份 + scope 检索 + evidence top-K + dropped reason。

---

## 2. 设计原则

1. **多主体记忆优先。** 用户记忆、助手自我记忆、项目记忆、会话工作记忆必须分开建模、分开预算、分开审计。
2. **助手自我记忆是一等公民。** 助手需要记住自己的身份、服务教训、失败经验、长期承诺和技能草稿，但这些记忆不能隐藏、不能无限注入。
3. **先候选，后写入。** 助手可以自动提出学习建议，但默认进入候选收件箱，不静默污染长期记忆。
4. **事实记忆和流程记忆分离。** 用户偏好、项目事实、会议决策属于 memory；做事步骤、检查清单、自动化套路属于 skill / workflow / standing order。
5. **引用优先。** 注入模型的记忆必须能追溯来源，MemoryVault evidence pack 继续声明“Evidence, not instructions”。
6. **单一注入路径。** 记忆、个人 prompt、助手自我记忆、项目上下文必须由一个 canonical Memory Compiler 编译，禁止多链路重复注入。
7. **预算硬上限。** 超过 token 预算时直接不注入，不做静默截断后继续伪装完整。
8. **主动性必须可授权。** 所有主动行为绑定 schedule / awareness routine / standing order / approval policy。
9. **成功静默，异常提醒。** 周期任务和例行学习不要刷屏；只有候选学习、失败、冲突、高风险动作需要提醒。
10. **可见、可改、可忘。** 用户必须能看到助手记住了什么、为什么记住、何时使用、如何删除。

---

## 3. 目标用户体验

### 3.1 会话结束后

用户完成一次长对话或任务后，助手展示“本次可以沉淀的经验”：

- 发现 2 条用户偏好。
- 发现 1 条项目事实。
- 发现 1 条助手服务教训，例如“以后解释计划时先讲清核心判断，再展开阶段”。
- 发现 1 个可复用流程，可以生成 Skill 草稿。
- 发现 1 个后续事项，可以生成 TaskCommitment 或 Reminder。

用户可以逐条批准、编辑、拒绝、永久忽略类似建议。

### 3.2 下次使用时

用户进入同类任务，助手不需要重新问：

- 自动引用已批准的用户偏好和项目约定。
- 自动召回相关的助手服务教训，例如用户偏好的计划说明方式。
- 推荐已有 skill / workflow。
- 对高风险动作继续走审批。
- 回答里标注“基于哪些记忆或证据”。

### 3.3 每天打开时

Today / Review 入口显示：

- 今天到期任务、会议、提醒。
- 待审批学习候选。
- 最近应用的用户记忆、助手自我记忆、项目记忆和 skill。
- 后台任务和助手值守结果。
- 需要用户处理的失败、冲突、过期记忆。

### 3.4 查看助手自我记忆时

用户可以进入某个 Silicon Person / 助手详情页，看到：

- 助手身份核心：它是谁、长期职责是什么、服务边界是什么。
- 服务教训：它从互动中学到的“如何更好服务这个用户”。
- 失败教训：曾经误判、过度主动、解释不清、审批噪声等经验。
- 技能草稿：从重复任务中提炼出的可复用流程。
- 承诺和运行状态：后台任务、长期目标、未完成 follow-up。

所有条目都可以暂停、删除、回滚或标记为过期。

---

## 4. 领域模型

### 4.1 MemoryDomain

统一描述记忆属于哪个主体。

建议枚举：

- `session`: 当前会话工作记忆，短期有效，主要由 context compiler 和 compaction 管理。
- `user`: 用户长期偏好、沟通方式、稳定目标、禁忌和授权偏好。
- `assistant_self`: 助手自己的身份、服务教训、失败教训、技能草稿、承诺和运行状态。
- `project`: 项目、代码库、工作区、客户或主题域内的事实和决策。
- `workflow`: 某个 workflow / standing order / routine 的过程状态和复盘。

第一阶段不要把 scope 做成自由文本。可以兼容现有 `personal | silicon_person | workspace`，但需要在编译层映射到上述 domain。

### 4.2 MemoryRecord

表示可以被检索、引用、注入或展示的一条记忆。

建议字段：

- `id`
- `domain`: `session | user | assistant_self | project | workflow`
- `scopeKind`: `personal | silicon_person | workspace | project | memory_root | workflow`
- `scopeId`
- `kind`: `preference | fact | service_lesson | failure_lesson | commitment | summary | skill_recipe | standing_order | ignore_rule`
- `title`
- `body`
- `structuredPayloadJson`
- `sourceKind`: `session | memory_file | meeting | workflow_run | agent_task | awareness_signal | manual`
- `sourceIds`
- `evidenceIds`
- `trustLevel`: `low | medium | high | verified`
- `sensitivity`: `normal | sensitive | secret_like`
- `expiresAt`
- `status`: `active | quarantined | archived | deleted`
- `createdAt`
- `updatedAt`
- `lastUsedAt`

第一阶段可以不新建统一表，但所有候选和注入 metadata 都要向这个模型收敛。

### 4.3 AssistantSelfMemory

助手自我记忆不是用户画像，也不是项目知识库。

建议分区：

- `identityCore`: 助手身份、长期职责、风格边界。常驻但必须很小，建议不超过 300 tokens。
- `serviceLessons`: 如何服务这个用户的经验，例如解释深度、计划格式、协作节奏。
- `failureLessons`: 助手过去失败或被纠正的模式，例如误学习、过度主动、没有讲清第一部分。
- `skillDrafts`: 尚未启用的个人 skill / workflow 草稿。
- `commitmentLedger`: 助手承诺要跟进的长期事项和后台任务状态。
- `operatingPreferences`: 哪些 routine 可静默执行，哪些必须提醒用户。

注入策略：

- `identityCore` 可常驻，但必须短。
- `serviceLessons` 和 `failureLessons` 只能 top-K 检索。
- `skillDrafts` 只有触发时加载。
- `commitmentLedger` 只在 Today / Review / 相关任务中加载。

### 4.4 LearningCandidate

本计划保留 LearningCandidate 作为产品语言，但第一阶段不要新建第二套 LearningStore。

落地策略：

- 优先复用或扩展现有 `memory_candidates`。
- 如果现有候选表无法承载，需要先写兼容适配层，而不是并行造一套审批状态机。
- 候选必须能映射到 `MemoryRecord`。

建议字段：

- `id`
- `recordDraft`: MemoryRecord draft。
- `candidateKind`: `remember | update | forget | quarantine | skill_draft | standing_order | reminder`
- `reason`
- `sourceIds`
- `evidenceIds`
- `confidence`
- `riskLevel`: `low | medium | high`
- `status`: `pending | approved | rejected | applied | superseded | ignored | expired`
- `createdAt`
- `updatedAt`
- `appliedAt`
- `appliedTargetKind`
- `appliedTargetId`

### 4.5 MemoryCompilationPolicy

每轮请求进入模型前必须通过统一编译策略。

硬上限：

- 每轮最多 1 个 memory section。
- 外部记忆最多 3-5 条。
- 外部记忆总量最多 800-1024 tokens，且不超过 compile limit 的 10%。
- 助手身份核心最多 300 tokens。
- 用户稳定偏好最多 500 tokens。
- 动态个性化总量不超过总上下文 15%。
- 会话压缩达到止损阈值时，不再追加学习记忆，只保留当前任务必要上下文。

必须输出 metadata：

- 本轮使用了哪些 memory ids。
- 每条 memory 属于哪个 domain / scope。
- 每条 memory 的 evidence ids。
- 哪些候选因预算、scope、trust、sensitivity 被拒绝注入。

### 4.6 SkillCandidate

LearningCandidate 的一种具体 payload，用于沉淀流程记忆。

建议字段：

- `name`
- `description`
- `triggerExamples`
- `inputs`
- `steps`
- `safetyNotes`
- `verification`
- `sourceExamples`

SkillCandidate 第一阶段只生成 disabled draft，不自动启用。

---

## 5. 数据归属

优先保持 Desktop 本地优先。

- `User Memory`：继续兼容 Personal Prompt，但逐步拆成结构化 profile。常驻注入只保留极小摘要。
- `Assistant Self Memory`：绑定 Silicon Person，存储在 MemoryVault 管理的 assistant/self root 或 silicon_person scoped memory 中，不混入用户画像。
- `Project Memory`：与项目能力、workspace root 或 MemoryVault root 绑定。
- `Session Working Memory`：由 context compiler、compaction、session database 管理，默认不晋升长期记忆。
- `Workflow Memory`：绑定 workflow / standing order / routine / AgentTask，由 LongRunLedger 和 workflow run metadata 辅助审计。
- `LearningCandidate`：优先复用现有 `memory_candidates`，不要在 M1 新建第二套 LearningStore。
- `SkillCandidate`：先进入候选表；批准后写入个人 skill draft 目录。
- `StandingOrderCandidate`：批准后进入现有 StandingOrderService。
- `TaskCommitment` / `Reminder`：批准后进入 Time Orchestration。

Cloud 不作为第一阶段依赖。后续企业版可以同步模板、审计或策略，但个人学习闭环先本地跑通。

### 5.1 产品优先级修订

从人类使用角度，开发优先级不是“先把所有记忆能力做满”，而是先把信任闭环跑通：

1. **先可见。** Today / Review / Learning Inbox 必须让用户看见：助手学到了什么、准备写到哪里、后台任务做了什么、什么失败了。
2. **再可控。** 每条候选都能编辑、批准、拒绝、忽略类似、隔离、回滚；每个定时任务都能暂停、恢复、删除、查看最近运行。
3. **再少量自动。** 只有低风险、高重复、可回滚任务进入自动执行；跨应用写操作默认先草稿或 dry-run。
4. **再增强学习。** 先用规则提取稳定偏好和失败教训，模型提炼放到后面；没有指标前不扩大自动写入。
5. **最后扩展渠道。** WhatsApp/Telegram/邮件/浏览器自动化是放大器，不是底座；没有记忆治理和任务控制台时，渠道越多越危险。

体验路径应按这个顺序交付：

- 入口 1：Today。用户每天打开先看到今天要处理什么、助手后台做了什么、哪里需要确认。
- 入口 2：Learning Inbox。用户集中处理“要不要记住、要不要变成任务、要不要生成技能”。
- 入口 3：Assistant Workspace。用户能看每个助手自己的记忆、技能草稿、承诺、失败教训。
- 入口 4：Memory Evidence。用户在回答旁边看到本轮用了哪些记忆，并能一键停用或删除。
- 入口 5：Automation Control。所有 reminder、schedule job、standing order、monitoring task 都能集中管理。

### 5.2 整体优化方案：从“聊天助手”到“个人操作系统”

同行和社区反馈给出的共同方向很明确：用户不是要一个更会说话的聊天框，而是要一个能减少解释、减少查找、减少维护、减少重复操作的长期助手。

产品优化按五层推进：

1. **记住正确的事。** 先做低噪声学习候选，而不是自动写长期记忆。稳定偏好、项目事实、助手服务教训、失败教训、后续承诺必须分域、分 scope、分 trust。
2. **在正确的地方记。** 主聊天只保留会话工作记忆；用户画像进入 `user` domain；每个助手自己的身份、服务教训、失败教训进入 `assistant_self` domain；项目事实进入 `project` domain；后台 routine 状态进入 `workflow` domain。
3. **在正确的时候用。** 记忆使用必须走 Memory Compiler，按 scope / trust / TTL / evidence top-K 检索。默认不把全历史塞进 prompt。
4. **替用户完成闭环。** 定时任务、standing order、workflow、skill draft 负责把重复动作变成可控自动化；低风险动作可静默，高风险动作先草稿或审批。
5. **让用户能管住它。** Today、Learning Inbox、Assistant Workspace、Automation Control 和 Memory Evidence 是同一个信任系统的不同入口，不能散落在聊天和设置里。

开发顺序按“先防爆、再学习、再自动化、再扩渠道”：

1. M1 先实现 Canonical Memory Compiler 和硬预算，防止上下文爆炸。
2. M2 收束 Memory Domain 和 Assistant Self Memory，防止主聊天、用户画像、助手自我记忆串台。
3. M3 跑通候选生成、审批、应用、回滚，防止静默污染。
4. M4 显示本轮引用的记忆和 dropped reason，让用户知道助手为什么这么回答。
5. M5 把 Today / Review / Automation Control 打通，让用户每天看到“助手做了什么、学了什么、哪里需要我处理”。
6. 最后再扩 WhatsApp、Telegram、邮件、浏览器自动化等触达面；没有前五步时，渠道越多越像失控的后台脚本。

### 5.2.1 调研后的产品优化总路线

2026-06-25 追加竞品和社区调研后，MyClaw 的整体优化不应再表达为“增强记忆能力”，而应表达为五个用户可感知的控制面：

1. **Memory Center。** 对齐 ChatGPT Memory、Claude Code memory、Mem、OpenClaw 文件记忆的共同方向：用户能看到助手记住了什么、来源是什么、最近何时使用、如何编辑/删除/导出。记忆不是黑箱能力，而是用户可治理资产。
2. **Task / Automation Center。** 对齐 ChatGPT Tasks、Hermes cron、OpenClaw heartbeat、Lindy workflow 的真实使用需求：用户能看到所有定时任务、监控任务、standing order、最近运行、下次触发、暂停原因、失败原因和权限范围。
3. **Assistant Workspace。** 每个 Silicon Person 必须有独立的 assistant_self memory、skill drafts、承诺账本、失败教训和运行偏好。共享用户画像只能作为低体积、高信任、可编辑的公共层，不能替代助手自己的记忆。
4. **Evidence Drawer。** 回答、任务执行、自动建议都要能展示本轮使用了哪些记忆、文件、工具轨迹和外部来源。社区反馈里“不知道助手看了什么”是信任缺口，不是 UI 小问题。
5. **Quiet Control。** 主动性要有预算。默认少打扰、低风险静默、高风险草稿或审批、低价值候选合并到 digest。用户不应该为了让助手学习而反过来照顾助手。

对应的开发顺序：

1. 先补“可见和可控”：Memory Center、Learning Inbox、Automation Center 统一入口。
2. 再补“可信和可解释”：memory evidence、source lineage、used-memory metadata、dropped reason。
3. 再补“稳定和防爆”：长会话切卷、原始 transcript 归档、memory budget 指标、scope 串扰检测。
4. 再补“自动化提效”：重复批准生成 standing order 候选，重复失败生成 skill/workflow 复盘候选，定时任务支持读/写记忆权限分离。
5. 最后扩“触达和环境入口”：浏览器、邮件、IM、语音和会议捕捉。没有前四层时，渠道扩展会放大风险。

### 5.2.2 用户侧痛点到开发主题映射

| 社区高频痛点 | 产品表现 | MyClaw 开发主题 |
| --- | --- | --- |
| 反复解释背景 | 新会话重新开始、项目状态丢失 | 分域长期记忆、项目/助手 scope、会话摘要切卷 |
| 胡说且自信 | 记忆错用、工具日志污染、RAG 漂移 | evidence drawer、工具输出隔离、置信度和验证步骤 |
| 隐私不安 | 不知道谁能看、是否训练、是否外传 | 本地优先、导出/删除、敏感记忆拦截、可关闭记忆 |
| 上下文爆炸 | 越聊越慢、越贵、越乱 | 单 memory section、top-K、硬预算、长会话归档 |
| 被打扰 | 通知、审批、建议过多 | 打扰预算、digest、候选去重、自动过期 |
| 自动化出错 | 邮件、日历、文件真实状态被改坏 | 分级授权、dry-run、可撤销、LongRunLedger 审计 |

### 5.3 定时任务机制评估

代码审查结论：当前定时任务机制已经不是原始轮询脚本，具备可继续建设个人助手操作环的底座，但还不是完整的个人助手任务系统。

已具备能力：

- `desktop/src/main/services/time-scheduler.ts` 以 60 秒 tick 扫描 reminders 和 schedule jobs，并有 5 分钟 tick watchdog，避免某轮卡死后永久停摆。
- `buildNextScheduleJobState` 已支持一次性、interval、cron 和失败短重试；`retryPolicy` / `retryState` 已进入 `ScheduleJob` 契约。
- `wakePolicy` 已支持 `skip_missed`，休眠后可跳过过期触发并写入 cancelled execution run，避免用户误以为任务执行过。
- `claimScheduleJobRun`、`renewScheduleJobRun`、`finishScheduleJobRun` 已提供运行租约，长任务每分钟续租，旧执行者丢租后会中止并避免覆盖新状态。
- `recoverInterruptedScheduleJobRuns` 会在启动时恢复中断 running job，把旧 run 标成 cancelled，释放租约。
- `retryPolicy` 耗尽后，重复 schedule job 会自动进入 `paused` 而不是回到长期 cadence；一次性任务最终失败会刷新最新 `retryState.lastError`，claimed run 若最终 execution run 写失败则不提交 lease finish，避免历史记录永久卡在 running。
- `time-job-executor.ts` 会把 `workflow` / `silicon_person` 任务路由到对应 `siliconPersonId`，不是所有任务都走主聊天。
- `listScheduleJobs(filter)` 和本轮新增的 `listExecutionRuns(filter)` 已支持按 `ownerScope` / `ownerId` 隔离，助手工作台可以只看自己的任务和运行历史。

本轮已完成的开发目标：

- 增加 `TimeExecutionRunFilter`，把执行记录过滤能力扩展到 contracts、IPC、preload、renderer type 和 workspace store。
- `TimeOrchestrationStore.listExecutionRuns` 兼容旧的数字 limit 调用，同时支持 `personal`、指定助手、全部助手三类 owner 查询。
- 新增回归测试，证明个人任务、助手 sp-1、助手 sp-2 的 execution runs 不会互相泄漏。
- Time Center / Automation Control 已新增“按主体筛选”，全局定时任务列表可以按全部主体、我、每个助手拆开查看，避免用户在一个混杂列表里误判哪个后台任务属于谁。
- 已补 IPC 与详情页保护网：`time:list-schedule-jobs` / `time:list-execution-runs` 会归一化 owner filter，助手任务详情页会用自己的 `ownerScope` / `ownerId` 刷新运行历史。
- Time Center 切换自动化主体时已触发 owner-scoped `refreshScheduleJobs` 和 `refreshExecutionRuns`，store 会按主体桶合并刷新结果，避免局部刷新抹掉其它主体任务。
- Schedule job 已补 retry 耗尽熔断：显式启用 `retryPolicy` 的 interval / cron 在短重试耗尽后会自动暂停并保留最新错误；once 任务不暂停但会记录最终失败原因，claimed run 的最终 execution run 写入失败时不会提交 lease finish。
- 记忆 root index 已补低优先级后台续扫：`memoryRootScanScheduler` 在主进程启动后小批推进 pending root jobs，退出前先 stop，再关闭 `memoryVault`，避免大目录索引卡住启动或与数据库 close 竞争。
- 记忆 root index 已补基础空闲/电源门控：后台续扫接入 Electron `powerMonitor`，设备电池供电、用户仍 active 或 idle state 不明时跳过自动批次；手动重扫不受影响，避免个人电脑使用中被后台索引打扰。
- Memory Workspace 已补 root 级后台续扫暂停/恢复：`autoIndexPaused` 进入契约、sidecar 迁移、IPC、preload 和 UI，后台调度会跳过暂停 root，用户仍可手动重扫。
- Memory Workspace 已展示 root index 原因：预算命中、等待续扫或失败原因会从 `index_jobs.last_error` 透出为 `indexReason`，让用户知道为什么目录仍在 `indexing`。
- Memory Workspace 已补 root 级后台索引策略：`autoIndexPolicy` 支持 `conservative`、`balanced`、`aggressive` 三档，定时续扫默认只限制 root 数量，每个 root 用自己的策略决定单轮文件预算，用户可以按目录负载选择保守或激进。
- MemoryVault 启动时已回收上次进程中断留下的 `running` root scan job，把它们恢复为 `pending`，避免应用崩溃或退出后 auto-index 永久失去续扫闭环。
- root 成功重扫后已清理同 root 的旧 `failed` scan job 错误，避免 UI 在目录已经 `ready` 后继续展示过期失败原因。
- Memory Workspace 已在 memo-backed 候选应用或回滚后刷新文件树，避免用户看到候选已应用但新记忆文档仍需手动刷新才出现。
- root index 已补目录/文件 frontier：scan job payload 只保存轻量 cursor，待扫目录队列进入 `root_scan_frontier` registry 表；cursor 比较与目录项排序使用同一规则，`maxFiles` 命中后立即停，不再为了 slice 结果继续扫完整棵树；`maxDirectories` 多轮续扫也能从待扫目录继续前进。
- root frontier 已补外置存储和溢出保护：宽目录树不会把目录队列塞进单条 `payload_json`，超过安全上限时也不会执行 completed / stale cleanup，避免静默截断 frontier 后误删未扫文件索引。
- Memory Workspace 已展示 pending frontier 规模：`pendingFrontierDirectoryCount` 在 root 列表、文件树和 index status 中保持数字口径，用户可以看到后台索引还剩多少目录待扫，0/缺失时不展示噪声文案。
- Schedule job 已补主体级 active 上限：同一个 personal / silicon_person 主体最多 20 个 `scheduled` / `running` 计划任务，暂停、完成、失败和取消任务不占额度，防止个人助手持续自建后台任务导致注意力和本机资源爆炸。
- Schedule job 已补默认连续失败熔断：未显式配置 `retryPolicy` 的 interval / cron 任务会保留 `retryState`，连续 3 次失败后自动进入 `paused`，避免长期任务在模型配置缺失、权限过期等情况下按原 cadence 无限失败；once 任务和显式 `retryPolicy` 语义保持不变。
- Time Center / 任务详情页 / 编辑器已补默认失败熔断解释与基础处理入口：可靠性文案会展示“连续失败 N/3”，达到阈值暂停时展示“连续失败 3/3，已自动暂停”，并继续显示首次失败和最近错误；Time Center 定时任务页可“仅看需要处理”的连续失败自动暂停任务，详情页会提示先检查模型配置、权限、网络和最近失败原因，再提供“查看最近一次失败”“恢复任务”和“检查配置”；进入编辑器后，可靠性区会提示先检查任务内容、模型配置、权限或网络，并可按需启用失败重试或调整错过触发策略，避免用户只看到一个不明原因的 `paused` 状态。
- Time Center 已补后台自动化控制摘要：顶部“异常”汇总会把 schedule job 异常和值守 routine 异常合并计数，同时单独展示“值守”规则数量；右侧“后台自动化”控制卡会展示定时任务和值守规则状态，失败值守会以“值守规则异常 / 连续失败 N 次”提示，并提供直达定时任务页和值守页的入口。
- 值守规则页已补失败排障细节：失败 routine 进入值守页后会继续展示“连续失败 N 次”和最近 `lastDecisionSummary`，顶部状态也会把 failed routine 计入“需要关注”，避免用户从 Automation Control 跳转后丢失故障上下文。
- LongRunLedger 已补值守投递回写：awareness routine 生成决策并成功投递后，会把对应 ledger record 从 `pending` 标记为 `delivered`，避免后续 Automation Center 或补看入口重复展示已投递的后台值守记录。
- Awareness action executor 已补 `execute_schedule_job`、`create_agent_task`、`trigger_workflow` 和 `notify_user` 真实执行依赖：值守决策通过 risk gate 后，定时任务会经 runtime 调用主进程 TimeScheduler 的 `executeJobNow`，助手任务会经 Agent Task 可复用运行桥创建并排队执行，工作流会复用 `workflow:start-run` 主链路触发，用户通知会复用现有 `timeNotificationService.deliverReminder`，并在原生系统通知失败后继续广播聊天页应用内提醒；关键值守信号在 routine 允许时可穿透静默时段。
- Awareness review 的连续失败候选已补人工恢复元数据：同一 schedule job 的失败复盘候选会带 `requiresManualRecovery`、`recoveryTargetId`、`failureCount`、推荐动作和 `/time/jobs/:id` 控制路径；Today 和 Learning Inbox 已把它展示成轻量“自动化故障 / 连续失败 N 次 / 处理”入口，Time Center 也会把这类 pending / approved 候选计入顶部“异常”汇总和“仅看需要处理”的定时任务筛选，而不是只显示抽象的 skill draft。
- Awareness review 的 `skip_missed` 候选已补低噪声调整元数据：重复错过触发会带 `requiresScheduleAdjustment`、`adjustmentTargetId`、`skipCount`、推荐动作和 `/time/jobs/:id` 控制路径；Today / Learning Inbox / Time Center 会把它展示成“错过触发 / 连续错过触发 N 次 / 查看详情”，Time Center 还会单独进入待优化筛选，不计入红色“异常”，Today 首屏最多展示 1 条这类低噪声建议，其余留在 Learning Inbox，避免把策略性跳过误报成故障或刷屏。
- Today / Learning Inbox / Time Center 已补候选跨页保护：Today 每页加载 20 条、最多扫描 100 条 pending 候选，并把人工恢复候选排在普通候选前；Learning Inbox 首屏仍以 100 条分页为主，但当第一页被普通候选占满且还有更早候选时，会最多扫描 300 条寻找人工恢复项，并把 pending / approved 人工恢复候选稳定置顶；Time Center 每页加载 50 条、最多扫描 200 条 pending / approved `skill_draft` 候选，避免连续失败恢复项因为排在第一页之后而从首屏、收件箱或“仅看需要处理”筛选里消失。
- 自动化恢复候选解析已补边界保护：`requiresManualRecovery` 只有在 payload 明确来自 `schedule_job` 或 `recoveryTargetKind: "schedule_job"` 时才会被识别为定时任务人工恢复；`automationControlPath` 只接受本地 `/time/jobs/...` 路径，路径异常时仍展示“自动化故障 / 连续失败 N 次”元数据，但不展示跳转按钮。
- Awareness review 已补 rolling 24h 新候选预算：默认过去 24 小时最多新增 5 个 `awareness_review` 学习候选；刷新已有同 fingerprint 候选不占新增额度，避免用户快速处理后后台继续刷屏。
- Awareness runtime 已补 pending review 积压前置降载：当 `awareness_review` 待审批候选达到 20 条时，本轮后台学习复盘会在读取 signals / LongRunLedger 前直接跳过，避免值守系统在用户尚未处理候选时继续扫描和制造新审批压力。
- MemoryVault 已补 pending low-trust 候选索引计数，Awareness runtime 会优先看全局低信任候选积压；当低信任待审批候选达到 20 条时，即使 `awareness_review` 自身未满，也会跳过本轮后台学习复盘，避免个人助手在用户尚未处理旧候选时继续制造新的低信任建议。

仍不完善的地方：

- `getSnapshot()` 仍默认拉全量 `scheduleJobs` / `executionRuns`，用于首屏全局时间中心可以接受；后续如果任务量明显增长，应把初始快照也改成按主体/视图懒加载。
- 执行记录 owner 过滤目前只覆盖 schedule job runs；reminder runs 没有 owner join，这符合当前实现，但后续若 reminder 也进入助手空间，需要补 reminder owner 过滤。
- UI 的 Automation Control 还不够集中：用户需要在一个地方看到所有后台任务的触发原因、下次运行、最近结果、失败、暂停、删除；当前 Time Center 已能按主体刷新任务和 runs，并能跨页扫描 pending / approved schedule review 候选，把 schedule job 的人工恢复候选并入异常汇总和需要处理筛选，把重复 `skip_missed` 候选并入低噪声待优化筛选；Today / Learning Inbox 也能结构化展示这两类候选，Learning Inbox 会在首屏扫描紧急人工恢复项，Time Center 已把 failed awareness routine 并入后台自动化摘要，值守页也能继续展示失败次数和最近决策摘要，但 workflow / standing order 仍未纳入同一个控制面。
- retry / wake policy 已有契约、执行逻辑、显式 retry 耗尽自动暂停、默认连续失败熔断、基础暂停原因解释、Time Center 需要处理筛选、待优化筛选、详情页恢复/配置入口、最近失败定位、编辑器配置建议、连续失败候选的人工恢复元数据、错过触发候选的调整元数据，以及 Today / Learning Inbox / Time Center 的直达处理入口。剩余缺口是更深的失败处理流：在 Automation Center 聚合 workflow / standing order 失败诊断，并进一步消费 awareness routine 和 schedule job 的恢复元数据做一键暂停、配置检查、wakePolicy 调整或人工复核。
- 定时任务结果已经开始接到 Learning Inbox：连续失败可生成带人工恢复元数据的 workflow 改进候选，并已在 Today / Learning Inbox / Time Center 以轻量入口展示；`skip_missed` 现在会写 cancelled execution run 和 LongRunLedger，重复跳过后生成低信任 skill_draft 候选，并已在 Today / Learning Inbox / Time Center 以“错过触发 / 待优化自动任务”展示；failed awareness routine 已在 Time Center 控制卡里可见。剩余缺口是把 workflow / standing order 的候选也用用户能理解的语言展示，并给出一键暂停、调整 wakePolicy 或转为手动确认。
- 全局预算仍未完全闭合：每个主体 active schedule job 已有 20 个硬上限；Awareness review 已有 rolling 24h 新候选上限、pending backlog 前置降载和全局低信任候选前置降载；无显式 retryPolicy 的 recurring schedule job 已有连续 3 次失败自动暂停、基础解释、Time Center 需要处理筛选、详情页恢复/配置入口、最近失败定位、编辑器配置建议、低信任人工复核候选和候选驱动异常汇总；Today 已限制低噪声错过触发建议的首屏数量。剩余缺口是失败后最多提醒几次、候选跨天重复露出是否按用户处理状态降频。
- 单个长任务超时保护已经有测试和显式 `jobExecutionTimeoutMs` 入口；Desktop 主进程已启用 30 分钟保守默认超时。剩余缺口是按 executor 类型区分超时，以及超时后是否自动暂停或进入人工复核。
- Awareness action executor 已接入四类核心真实副作用依赖：`execute_schedule_job` 经 TimeScheduler 执行，`create_agent_task` 经 Agent Task 运行桥创建并排队执行，`trigger_workflow` 经 workflow 主链路启动，`notify_user` 经提醒通知服务触达系统通知和聊天页应用内提醒；Today 已接入持久值守补看，`awarenessRuntime.getSnapshot()` 会额外保证已投递的 `awareness_routine` 账本进入快照，避免被普通后台任务挤出。剩余缺口集中在 dock/app badge、全局通知中心和跨 workflow / standing order 的统一控制面。
- Time 触发 SiliconPerson 消息已经统一进入 per-SP 队列，并返回最终 `sessionId` / 输出摘要给 execution run；普通 `session:send-message` 已增加服务端硬闸门，拒绝直接写入助手归属会话，避免绕过队列。
- 长会话压缩链路已为 checkpoint / 本地上下文记忆召回增加 200 条消息窗口上限，避免压缩后又把完整历史拿去扫描。候选收件箱已拆出分页 API：Learning Inbox 首屏 100 条并支持 cursor/keyset 加载更早候选，同时在首屏满载且缺少人工恢复项时以 300 条硬上限扫描 urgent recovery；Today 以 20 条分页、100 条硬上限扫描 pending 候选并优先展示人工恢复项，Time Center 以 50 条分页、200 条硬上限扫描 pending / approved schedule review 候选，Memory Workspace 只拉 20 条待处理摘要，learning metrics 只采样最近 2000 条候选，Awareness review 使用 fingerprint 定向查重和 pending 积压计数。候选分页已补 `created_at + id` 稳定游标、总数/按状态计数和分页索引；root index 已支持 `maxFiles` / `maxDirectories` 扫描预算，预算命中时复用稳定 `scanId`、外置目录 frontier 和文件 cursor 续扫，保留 pending job 且不做 stale 清理，并由后台调度器小批自动续扫；用户已能在 Memory Workspace 暂停/恢复单个 root 的后台续扫、选择 root 默认预算策略，并看到预算命中原因和待扫目录规模；后台自动续扫已经在电池供电、用户 active、idle state 不明时保守跳过。剩余缺口是按 CPU/IO 负载动态降级后台索引频率，以及 frontier 队列压缩/限流。
- LongRunLedger 当前更偏审计账本，取消、重试、恢复还没有形成跨 schedule/workflow/session 的统一运行控制面。

下一步最小开发顺序：

1. Time Center 升级为 Automation Center：主体视图扩展到 workflow、standing order、awareness routine，不只区分我和每个助手。
2. 给 schedule job 增强失败处理闭环：连续失败提醒上限、调整 retryPolicy 或 wakePolicy 的引导、暂停后转入人工复核。
3. 在 run history 中记录 used memory ids / skill ids / workflow ids，后续能追溯“这个任务为什么这么做”。
4. 为自动化任务补 read-memory / write-memory 权限分离：默认可读必要偏好，不可写长期记忆；写入必须走候选审批或受信 maintenance job。
5. 补齐值守触达控制面：在 Today 中持久展示关键值守通知，为 dock/app badge 接入真实未读计数，并给用户提供关闭、降噪和追溯入口。
6. 给 root index 扫描补负载动态降级与 frontier 限流：root 级暂停/恢复、策略档位、崩溃恢复、目录/文件 frontier、frontier 外置存储、溢出保护、预算原因解释、pending frontier 规模展示和基础空闲/电源门控已具备，下一步按 CPU/IO 负载动态调整后台扫描频率，并在极宽目录树下做 frontier 压缩或分段持久化。

### 5.4 2026-06-26 整体优化方案 v2

追加五路 agent 调研、公开网页复核和本仓代码审查后，整体判断需要从“增强记忆能力”再收敛到“建立个人助手运行聚合层”：

- 同行产品线：Hermes 的价值在 `memory + skills + cron` 闭环，OpenClaw 的价值在本地 / 多渠道 / 文件化状态，ChatGPT Tasks 的价值在统一任务页与 monitoring task，Claude Projects 的价值在项目舱和成果物，Lindy / MultiOn 的价值在可控执行编排。它们共同说明：记忆、任务、技能、执行历史必须分层，不应混成一个聊天上下文。
- 真实用户线：Reddit / HN / GitHub / Product Hunt 的共性不是“想要更会聊天”，而是“少重复解释、少误记、少打扰、能排障、能导出删除”。用户会容忍任务失败，但不能容忍不知道为什么失败、为什么提醒、为什么记住。
- 代码现实线：当前已经具备主聊天与助手会话隔离、per-assistant queue、`assistantSelfMemory`、MemoryVault / Learning Inbox、Awareness / schedule job / LongRunLedger、Today Review。最大缺口不是缺组件，而是 Today、Learning、Awareness、Automation、Session 仍主要由 renderer 或多平面拼接，缺主进程一等聚合契约。
- 反方评估线：个人助手“越用越好用”不是自然规律。只有在硬预算、存储衰减、scope 隔离、候选审批、来源解释、可撤销和熔断机制都存在时，自学习才是资产；否则会变成上下文爆炸、审批疲劳、错误学习和通知噪声。

因此，下一阶段不应优先追求更多渠道、更多模型或更长上下文，而应优先建设 **Personal Assistant Aggregate**：

1. 在主进程提供一个统一聚合接口，产出 Today / Notification / Automation / Learning 的同一事实视图。
2. 让 renderer 从“跨 store 拼状态”退回“展示聚合结果 + 触发处理动作”，减少页面层自行分页扫描和跨域推理。
3. 给每条待处理事项统一附带 `sourceKind`、`sourceId`、`ownerScope`、`priority`、`nextAction`、`evidenceIds`、`createdAt`、`expiresAt`、`dismiss/snooze/mute` 能力。
4. 保持主聊天、助手、项目、workflow、自动化的记忆边界；跨边界共享必须显式 bridge，并输出 used memory / dropped reason。

新的优先级：

| 优先级 | 目标 | 用户价值 | 代码主题 |
| --- | --- | --- | --- |
| P0 | Personal Assistant Aggregate | Today 真正成为每天入口，不再靠页面拼盘 | 主进程聚合服务、IPC、workspace store、`TodayPage` |
| P0 | 通知中心与低噪声 action queue | 用户知道什么需要处理、什么只是回执 | awareness delivery、time notification、LongRunLedger、Today catch-up |
| P0 | Automation Center 控制台 | 后台任务可查、可停、可恢复、可排障 | schedule job、workflow、standing order、awareness routine、agent task |
| P1 | 存储层预算 / 衰减 / 熔断 | 防候选、账本、日志无限增长 | `memory_candidates`、`memory_budget_events`、`long_run_ledger`、metrics |
| P1 | 助手独立记忆硬边界 | 主聊天、用户画像、助手自我记忆不串味 | `assistant_self`、session scope、bridge policy、candidate apply |
| P1 | Evidence Drawer | 个性化和自动化可解释 | used memory ids、tool ids、skill ids、workflow ids、dropped reason |
| P2 | Learning Strategy Compiler | 批准候选后生成可回滚行为补丁 | candidate apply、standing order、schedule patch、skill draft |
| P2 | notificationWindows / focusBlocks 落地 | 主动性有节律预算，不打扰用户 | `AvailabilityPolicy`、notification delivery、digest |
| P3 | 多渠道 / 浏览器 / 语音 | 放大能力，但只在控制面成熟后扩展 | channels、browser sessions、meeting capture |

当前最小开发顺序：

1. **先做主进程聚合接口。** 聚合 Today、pending learning、blocked agent tasks、failed runs、delivered awareness ledger、assistant memory review，给每条 item 明确处理路径。
2. **再做通知中心。** 将 `notify_user`、awareness delivery、time notification、agent task 回执收束到同一个通知 / 补看 / 静默策略，支持 snooze、mute、dismiss 和跳转原记录。
3. **再升级 Automation Center。** Time Center 继续扩成后台自动化控制面，把 workflow、standing order、awareness routine 和 agent task 纳入同一运行历史和故障恢复语言。
4. **再补存储衰减。** 为候选、预算事件、LongRunLedger、root scan frontier 增加归档、TTL、上限和异常熔断，而不是只控制 prompt token。
5. **再补可解释学习。** 每次回答和后台任务记录 used memory ids / dropped reasons / tool trace，Learning Inbox 展示候选将写入哪里、为何建议、如何回滚。
6. **最后扩渠道。** Telegram、WhatsApp、邮件、浏览器和语音是放大器，不是底座；没有控制面时扩渠道只会放大误触达和权限风险。

2026-06-26 开发切片状态：

- 已新增 `desktop/src/main/services/personal-assistant-aggregate-service.ts`，先把 Today、Awareness、pending learning candidates、blocked agent tasks 聚合成有上限的 `actionItems`。
- 已用 `desktop/tests/personal-assistant-aggregate-service.test.ts` 锁定两条行为：人类可处理的 Today action queue，以及学习候选扫描 / 输出硬上限，防止自学习把 Today 或后续模型上下文撑爆。
- 已接通共享契约、`RuntimeContext.services.personalAssistantAggregate`、`personal-assistant:get-today-aggregate` IPC、preload `personalAssistant.getTodayAggregate`、renderer 类型、workspace `personalAssistantTodayAggregate` 缓存，以及 `TodayPage` 打开时的聚合刷新。
- `TodayPage` 已新增“个人助手行动队列”区域，直接渲染 `personalAssistantTodayAggregate.actionItems`，支持按 `nextAction.route` 处理；当聚合快照存在时，页面会跳过 legacy 学习候选分页扫描，避免 Today 与主进程聚合层重复拉取候选。
- 当前仍保留 `TodayPage` 原三路展示兼容路径作为降级：下一切片把待审批学习、异常后台任务和值守补看逐步从旧 section 合并到 action queue，并删除重复 UI。

关键产品原则：

- 用户每天需要的是一个低噪声 action queue，不是一堆学习建议。
- 成功的后台任务应该静默可查；失败、冲突、高风险才进入 Today / Notification / Automation Center。
- 助手学习必须像版本化配置，而不是像模型心情；能导出、能 diff、能回滚、能删除。
- 后台任务默认可读必要记忆，不可写长期记忆；写入只能走候选审批或显式授权的 maintenance job。
- 如果某个优化不能降低用户重复解释、重复查找、重复维护或重复操作，它就不是个人助手核心优化。

---

## 6. Implementation Phases

### Phase 0: 现状对齐与保护网

**目标:** 在不改行为的前提下确认现有记忆、上下文、值守、任务、skill 入口。

**Files:**

- Read: `desktop/AGENTS.md`
- Read: `desktop/src/main/ipc/sessions.ts`
- Read: `desktop/src/main/services/context-compiler.ts`
- Read: `desktop/src/main/services/model-runtime/prompt-composer.ts`
- Read: `desktop/src/main/services/memory-vault/service.ts`
- Read: `desktop/src/main/services/memory-context-injection.ts`
- Read: `desktop/src/main/services/memory-service.ts`
- Read: `desktop/src/main/services/personal-prompt-profile.ts`
- Read: `desktop/src/main/services/silicon-person-session.ts`
- Read: `desktop/src/main/services/awareness-runtime.ts`
- Read: `desktop/src/main/services/standing-order-service.ts`
- Read: `desktop/src/main/services/long-run-ledger.ts`
- Read: `desktop/tests/memory-vault-ui.test.tsx`
- Read: `desktop/tests/model-runtime/unit/prompt-composer.test.ts`
- Read: `desktop/tests/personal-prompt-layout-regression.test.ts`

**Steps:**

1. 梳理 MemoryVault、旧 MemoryService、Personal Prompt、Context Compiler、Prompt Composer 的真实调用链。
2. 列出所有可把记忆或个性化文本放进 prompt 的入口。
3. 明确当前 `memoryContextEnabled` 只作为兼容开关，不能作为最终授权模型。
4. 确认是否存在同一记忆在 system prompt 和 canonical sections 中重复注入。
5. 补充或确认测试：默认关闭、开启后注入、含敏感信息时拒绝注入。
6. 写一页内部 notes，列出“已接入主链”和“旁路能力”。

**Verification:**

- `cd desktop && pnpm test -- memory-vault-ui prompt-composer personal-prompt-layout-regression`
- 不改变现有 UI 和运行行为。

**Acceptance Criteria:**

- 明确当前记忆何时进入 prompt。
- 明确旧 MemoryService 是否仍在运行时链路中。
- 明确 assistant / silicon_person 相关上下文何时进入 prompt。
- 明确 awareness / standing order / ledger 当前可复用范围。

---

### Phase 1: Canonical Memory Compiler 与硬预算

**目标:** 先解决上下文爆炸风险，再谈学习。所有长期记忆只通过一个编译入口进入模型。

**Files:**

- Modify: `desktop/src/main/services/context-compiler.ts`
- Modify: `desktop/src/main/services/model-runtime/prompt-composer.ts`
- Modify: `desktop/src/main/ipc/sessions.ts`
- Modify: `desktop/shared/contracts/session-runtime.ts`
- Modify: `desktop/shared/contracts/context.ts`
- Create: `desktop/tests/memory-compiler-budget.test.ts`
- Create: `desktop/tests/memory-compiler-single-path.test.ts`

**Steps:**

1. 定义 `MemoryCompilationPolicy` 类型，包含 `enabled`、`domains`、`scopeFilters`、`trustLevel`、`maxItems`、`tokenBudget`、`maxDynamicPersonalizationRatio`。
2. 保留 `memoryContextEnabled` 兼容字段，但内部转换为 policy。
3. 在 compiler 层强制每轮最多 1 个 memory section。
4. 强制外部记忆最多 3-5 条。
5. 强制外部记忆最多 800-1024 tokens，且不超过 compile limit 的 10%。
6. 强制用户偏好、助手身份核心、项目证据分别有独立预算。
7. 超预算时记录 dropped reason，不做静默截断后伪装完整。
8. 在 prompt metadata 中记录 memory section token count、memory ids、evidence ids、dropped reasons。
9. 测试同一轮不能通过多个路径重复注入同一 memory。

**Acceptance Criteria:**

- 任何 provider 路径下，长期记忆都只经过 canonical memory section。
- 超预算候选不会进入 prompt。
- prompt metadata 能解释注入了什么、拒绝了什么。
- 稳定 prefix 不被动态记忆打乱，动态记忆靠后放置。

**Verification:**

- `cd desktop && pnpm test -- memory-compiler-budget memory-compiler-single-path prompt-composer`
- `cd desktop && pnpm typecheck`

---

### Phase 2: Memory Domain 契约与现有候选收件箱收敛

**目标:** 建立多主体记忆契约，但不新建第二套审批系统。

**Files:**

- Create or Modify: `desktop/shared/contracts/memory-domain.ts`
- Modify: `desktop/shared/contracts/memory.ts`
- Modify: `desktop/shared/contracts/index.ts`
- Modify: `desktop/src/main/services/memory-vault/service.ts`
- Modify: `desktop/src/main/services/session-database.ts`
- Create: `desktop/tests/memory-domain-contract.test.ts`
- Create: `desktop/tests/memory-candidate-compat.test.ts`

**Steps:**

1. 定义 `MemoryDomain`、`MemoryRecordDraft`、`MemoryCandidateDraft`、`MemoryCompilationPolicy`。
2. 将现有 `personal | silicon_person | workspace` scope 映射到 `user | assistant_self | project` domain。
3. 扩展现有 `memory_candidates`，使候选能表达 `remember | update | forget | quarantine | skill_draft`。
4. 为候选增加 `evidenceIds`、`trustLevel`、`expiresAt`、`domain`、`scopeId`。
5. 增加 fingerprint 去重，避免同一候选重复刷屏。
6. 写兼容测试，确保旧候选数据能读取或迁移。

**Acceptance Criteria:**

- 没有新增并行 LearningStore。
- 所有学习候选都能落在统一候选收件箱。
- 用户记忆、助手自我记忆、项目记忆可以从类型上区分。
- 旧数据兼容，不影响现有 MemoryVault UI。

**Verification:**

- `cd desktop && pnpm test -- memory-domain-contract memory-candidate-compat memory-vault-ui`
- `cd desktop && pnpm typecheck`

---

### Phase 3: Assistant Self Memory 层

**目标:** 让助手拥有独立记忆，但这些记忆可见、可控、可预算。

**Files:**

- Modify: `desktop/shared/contracts/silicon-person.ts`
- Modify: `desktop/src/main/ipc/silicon-persons.ts`
- Modify: `desktop/src/main/services/silicon-person-session.ts`
- Modify: `desktop/src/main/services/silicon-person-workspace.ts`
- Modify: `desktop/src/main/services/memory-vault/service.ts`
- Modify: `desktop/src/renderer/pages/SiliconPersonWorkspacePage.tsx`
- Modify: `desktop/src/renderer/pages/SiliconPersonEntryPage.tsx`
- Create: `desktop/tests/assistant-self-memory.test.ts`
- Create: `desktop/tests/silicon-person-memory-ui.test.tsx`

**Assistant Self Memory 分区:**

- `identityCore`
- `serviceLessons`
- `failureLessons`
- `skillDrafts`
- `commitmentLedger`
- `operatingPreferences`

**Steps:**

1. 为 Silicon Person 增加 assistant_self memory root 或等价引用。
2. 在 MemoryVault 中标记 assistant_self domain，不混入 user profile。
3. 在助手详情页显示“助手记住了什么”。
4. 支持新增、编辑、暂停、删除助手自我记忆。
5. 支持把服务教训转成候选，而不是直接写入。
6. Memory Compiler 只常驻短 `identityCore`，其他分区 top-K 检索。
7. 写测试验证 assistant_self 不会串到 user memory 或 project memory。

**Acceptance Criteria:**

- 每个助手可以有独立自我记忆。
- 用户可以查看和删除助手自我记忆。
- 助手自我记忆不会默认全量注入。
- 不同 Silicon Person 的记忆不串台。

**Verification:**

- `cd desktop && pnpm test -- assistant-self-memory silicon-person-memory-ui silicon-person-session-routing`
- 手动查看 Silicon Person 页面，确认中文展示正常。

---

### Phase 4: 候选生成 Shadow Mode

**目标:** 从会话、任务、workflow、awareness 中提取候选，但先只记录影子评估，不默认提醒用户。

**Files:**

- Create: `desktop/src/main/services/memory-candidate-extractor.ts`
- Create: `desktop/src/main/services/memory-review-service.ts`
- Modify: `desktop/src/main/ipc/sessions.ts`
- Modify: `desktop/src/main/ipc/agent-tasks.ts`
- Modify: `desktop/src/main/services/silicon-person-workflow.ts`
- Modify: `desktop/src/main/services/long-run-ledger.ts`
- Create: `desktop/tests/memory-candidate-extractor.test.ts`
- Create: `desktop/tests/memory-review-service.test.ts`

**Extractor 初版规则:**

- 用户明确说“以后都”“我习惯”“不要再”“优先用”时，生成 `user.preference` 候选。
- 用户纠正助手服务方式时，生成 `assistant_self.service_lesson` 或 `assistant_self.failure_lesson` 候选。
- 会话中多次出现同一项目约定，生成 `project.fact` 候选。
- assistant 完成多步骤任务且包含稳定步骤，生成 `skill_draft` 候选。
- 出现明确时间承诺，生成 `task_commitment` 或 `reminder` 候选。
- 出现“下次提醒我”“每天/每周检查”，生成 `standing_order` 或 `awareness_routine` 候选。

**Steps:**

1. 写纯规则 extractor，第一版不调用模型。
2. 写 review service，把 session / agent task / workflow run 转成 review input。
3. 写入候选收件箱，但标记 `shadow` 或 `pending_shadow`。
4. 给每个候选保存 source ids 和 evidence excerpt。
5. 每个 source 一次 review 最多生成 5 条候选。
6. 背景 heartbeat / awareness 只能生成候选，不能直接晋升长期记忆。
7. 写测试覆盖中文偏好、助手失败教训、项目事实、任务承诺、流程候选、误判忽略。

**Acceptance Criteria:**

- 候选必须带来源和 evidence。
- 没有明确证据时不生成高信心候选。
- Shadow mode 不打扰用户主流程。
- 后台信号不会直接写长期记忆。

**Verification:**

- `cd desktop && pnpm test -- memory-candidate-extractor memory-review-service`

---

### Phase 5: Review Inbox 与审批减噪

**目标:** 增加统一记忆收件箱，用户能批准、编辑、拒绝、批量忽略候选。

**Files:**

- Modify: `desktop/src/preload/index.ts`
- Modify: `desktop/src/renderer/types/electron.d.ts`
- Create: `desktop/src/main/ipc/memory-candidates.ts`
- Modify: `desktop/src/main/ipc/index.ts`
- Create or Modify: `desktop/src/renderer/pages/LearningInboxPage.tsx`
- Modify: `desktop/src/renderer/router/index.tsx`
- Modify: `desktop/src/renderer/layouts/AppShell.tsx`
- Create: `desktop/tests/memory-candidates-ipc.test.ts`
- Create: `desktop/tests/learning-inbox-page.test.tsx`

**Steps:**

1. 暴露 IPC：list candidates、get review、approve、reject、edit、apply、bulk dismiss、quarantine。
2. 在 renderer 类型中同步 API。
3. 新建或改造 Learning Inbox 页面。
4. UI 分组：用户记忆、助手自我记忆、项目记忆、任务/提醒、skill 草稿。
5. 候选卡展示：类型、domain、scope、置信度、来源、正文、将写入哪里。
6. 支持编辑候选正文和结构化 payload。
7. 支持拒绝并选择“以后忽略类似建议”。
8. 支持候选自动过期和批量 dismiss。
9. 写 IPC 和 UI 测试。

**Acceptance Criteria:**

- 用户能看懂助手为什么建议记住。
- 用户能在应用前修改。
- 用户能拒绝并留下 ignore rule。
- 页面不会把候选直接写入长期系统，除非用户点击应用。
- 每日待审候选有上限，避免审批疲劳。

**Verification:**

- `cd desktop && pnpm test -- memory-candidates-ipc learning-inbox-page`
- 手动打开页面，确认中文显示正常。

---

### Phase 6: Apply、Quarantine、Rollback

**目标:** 批准后的候选能写入正确系统，并且误学习可隔离和回滚。

**Files:**

- Create: `desktop/src/main/services/memory-candidate-apply-service.ts`
- Modify: `desktop/src/main/services/personal-prompt-profile.ts`
- Modify: `desktop/src/main/services/memory-vault/service.ts`
- Modify: `desktop/src/main/services/time-orchestration-store.ts`
- Modify: `desktop/src/main/services/standing-order-service.ts`
- Modify: `desktop/src/main/services/skill-loader.ts`
- Create: `desktop/src/main/services/personal-skill-draft-service.ts`
- Create: `desktop/tests/memory-candidate-apply-service.test.ts`
- Create: `desktop/tests/personal-skill-draft-service.test.ts`

**Apply Mapping:**

- `user.preference` -> structured user profile / Personal Prompt 兼容层。
- `assistant_self.service_lesson` -> Silicon Person assistant_self memory root。
- `assistant_self.failure_lesson` -> assistant_self failureLessons，默认较高权重但有限期。
- `project.fact` -> managed MemoryVault root 下的项目 memory markdown。
- `session.summary` -> MemoryVault memo 或 session checkpoint，不默认长期化。
- `task_commitment` -> Time Orchestration TaskCommitment。
- `reminder` -> Time Orchestration Reminder。
- `standing_order` -> StandingOrderService。
- `skill_draft` -> 个人 skill draft，默认 disabled。

**Steps:**

1. 实现 `applyCandidate(candidateId)`。
2. 按 domain + kind 分发到目标服务。
3. 每次 apply 写 `appliedTargetKind` 和 `appliedTargetId`。
4. 对写文件、写 skill、写 standing order 的高风险候选要求二次确认或 approval gate。
5. 实现 `quarantineMemory(recordId, reason)`。
6. 实现 `rollbackAppliedCandidate(candidateId)`。
7. 写测试覆盖每种 mapping、重复应用、回滚、隔离。

**Acceptance Criteria:**

- 所有候选应用后可追溯。
- 重复应用不会产生重复长期记忆。
- 高风险候选不会静默写入。
- Apply 失败时 candidate 保持 pending 或 failed-like 状态，并显示错误。
- 错误记忆可以 quarantine，不只能永久删除。

**Verification:**

- `cd desktop && pnpm test -- memory-candidate-apply-service personal-skill-draft-service`
- `cd desktop && pnpm typecheck`

---

### Phase 7: 记忆注入可视化与引用

**目标:** 用户能知道本轮助手用了哪些用户记忆、助手自我记忆和项目记忆。

**Files:**

- Modify: `desktop/src/main/services/memory-context-injection.ts`
- Modify: `desktop/src/main/services/context-compiler.ts`
- Modify: `desktop/src/main/services/model-runtime/prompt-composer.ts`
- Modify: `desktop/src/main/ipc/sessions.ts`
- Modify: `desktop/src/renderer/pages/ChatPage.tsx`
- Create: `desktop/tests/memory-injection-policy.test.ts`
- Create: `desktop/tests/memory-evidence-display.test.tsx`

**Policy:**

- 全局默认仍保守。
- 用户可按 session / project / silicon_person 开启。
- 只注入与当前 query、project、session、assistant scope 匹配的 evidence。
- 高敏感内容继续拦截。
- 模型回答中能显示“使用了哪些记忆证据”。

**Steps:**

1. 使用 Phase 1 的 `MemoryCompilationPolicy`。
2. 增加 domain、scope、limit、tokenBudget、trustLevel filters。
3. 在 context compiler metadata 中记录 injected evidence ids。
4. 在 Chat UI 显示本轮使用的 memory evidence。
5. 用户可以从引用跳到原始记忆或候选来源。
6. 写测试覆盖默认关闭、scope filter、assistant_self filter、敏感拦截、metadata。

**Acceptance Criteria:**

- 记忆注入可解释。
- 不同项目不会串记忆。
- 不同助手不会串自我记忆。
- 用户可以关闭某个 scope 的记忆使用。
- Prompt budget 不被记忆挤爆。

**Verification:**

- `cd desktop && pnpm test -- memory-injection-policy memory-evidence-display`

---

### Phase 8: Today / Review 操作台

**目标:** 把个人助手体验从“聊天页”扩展到“今天、复盘、助手状态”。

**Files:**

- Modify: `desktop/src/renderer/pages/TimeCenterPage.tsx`
- Create or Modify: `desktop/src/renderer/pages/TodayPage.tsx`
- Modify: `desktop/src/renderer/pages/SiliconPersonWorkspacePage.tsx`
- Modify: `desktop/src/renderer/layouts/AppShell.tsx`
- Modify: `desktop/src/renderer/stores/workspace.ts`
- Create: `desktop/tests/today-learning-review.test.tsx`
- Create: `desktop/tests/assistant-memory-review.test.tsx`

**UI Sections:**

- 今日任务和提醒。
- 待审批记忆候选。
- 最近应用的用户记忆、助手自我记忆、项目记忆和 skill。
- 卡住的后台任务。
- 值守发现的问题。
- 过期、冲突、被隔离的记忆。

**Steps:**

1. 聚合 Time Orchestration、候选收件箱、Awareness Signals、LongRunLedger、Assistant Self Memory。
2. 增加 Today/Review badge。
3. 点击候选进入 Learning Inbox。
4. 点击助手记忆进入 Silicon Person 详情页。
5. 点击后台任务进入对应详情。
6. 写 UI 测试覆盖空状态、有候选、有失败任务、有助手自我记忆。

**Acceptance Criteria:**

- 用户每天打开能看到“需要我处理什么”。
- 学习候选不会藏在设置页深处。
- 不用读长对话也能知道助手学到了什么。
- 用户能区分“我自己的记忆”和“助手自己的记忆”。

**Verification:**

- `cd desktop && pnpm test -- today-learning-review assistant-memory-review`
- 使用现有 UI 测试或 Playwright 截图检查主要视口。

---

### Phase 9: Awareness + Learning 联动

**目标:** 让值守系统参与学习闭环，但不允许后台内容直接写长期记忆。

**Files:**

- Modify: `desktop/src/main/services/awareness-runtime.ts`
- Modify: `desktop/src/main/services/awareness-signal-collector.ts`
- Modify: `desktop/src/main/services/memory-review-service.ts`
- Modify: `desktop/src/main/services/long-run-ledger.ts`
- Create: `desktop/tests/awareness-memory-review.test.ts`
- Create: `desktop/tests/heartbeat-memory-pollution-guard.test.ts`

**Scenarios:**

- 定时任务连续失败 -> 生成“需要调整流程/提醒策略”的候选，并携带人工恢复目标、推荐动作和控制路径。
- 用户多次 dismiss 同类 signal -> 生成 ignore rule 候选。
- 用户多次批准同类低风险动作 -> 生成 standing order 候选。
- 某助手任务反复卡住 -> 生成 assistant_self.failure_lesson 或 skill/workflow 改进候选。
- heartbeat 接触外部内容 -> 只能生成低 trust 候选，不能自动进入长期记忆。

**Steps:**

1. 从 LongRunLedger 和 AwarenessSignal 中提取 pattern。
2. 只在阈值满足时生成候选。
3. 候选默认 pending。
4. 与 existing cooldown / fingerprint 结合去重。
5. 对 background source 设置更低 trustLevel 和更严格审批。
6. 写测试覆盖 approve/dismiss/failure pattern 和 heartbeat 污染防护。

**Acceptance Criteria:**

- 值守不只是提醒，还能帮助系统改进。
- 用户重复行为能转成明确规则候选。
- 不因单次偶发失败生成噪声。
- 后台不可信内容不会静默污染助手记忆。

**Verification:**

- `cd desktop && pnpm test -- awareness-memory-review heartbeat-memory-pollution-guard`

---

### Phase 10: 可观测性、指标与导出

**目标:** 让学习系统可解释、可调试、可迁移，并用指标判断是否真的越用越好。

**Files:**

- Modify: `desktop/src/main/services/memory-vault/service.ts`
- Modify: `desktop/src/main/services/long-run-ledger.ts`
- Create: `desktop/src/main/services/memory-learning-metrics.ts`
- Create: `desktop/src/main/services/memory-export-service.ts`
- Modify: `desktop/src/renderer/pages/LearningInboxPage.tsx`
- Create: `desktop/tests/memory-learning-metrics.test.ts`
- Create: `desktop/tests/memory-export-service.test.ts`

**Metrics:**

- 单轮总上下文 token 的 p95 / p99。
- memory section 占总上下文比例的 p95 / p99。
- 单轮注入记忆条数。
- prompt cache hit rate。
- 候选采纳率、编辑率、批量拒绝率。
- 记忆后续有效命中率。
- 错误记忆撤销率 / quarantine 率。
- scope 串扰率。
- 审批队列 backlog、平均处理时长。

**Steps:**

1. 每次候选生成、编辑、审批、应用、回滚都写 audit event。
2. 每轮 prompt 编译记录 memory budget metrics。
3. 支持按 domain / scope 导出 memory archive。
4. 支持删除某条记忆并标记“不再使用”。
5. 支持回滚 skill draft / standing order / memory memo。
6. UI 显示“这条记忆最近被使用在哪些会话”。
7. 指标不达标时提供降级建议，例如关闭自动候选或降低注入预算。

**Acceptance Criteria:**

- 用户可以知道助手为什么这么回答。
- 用户可以删除、隔离或回滚误学习。
- 导出文件为 UTF-8，可人工阅读。
- 审计不包含明文密钥。
- 能用指标判断学习系统是否改善体验，而不是只增加复杂度。

**Verification:**

- `cd desktop && pnpm test -- memory-learning-metrics memory-export-service`
- 执行乱码检查。

---

## 7. Cross-Cutting Testing Strategy

### Unit Tests

- `memory-compiler-budget`
- `memory-compiler-single-path`
- `memory-domain-contract`
- `memory-candidate-extractor`
- `memory-review-service`
- `memory-candidate-apply-service`
- `assistant-self-memory`
- `memory-learning-metrics`

### Integration Tests

- session 完成后生成 shadow memory review。
- AgentTask 完成后生成 shadow memory review。
- 用户候选应用到 User Memory。
- 助手服务教训应用到 Assistant Self Memory。
- 项目事实应用到 Project Memory。
- SkillCandidate 生成草稿并启用。
- Memory Compiler 不重复注入，不越过预算。
- Heartbeat / Awareness 不能直接晋升长期记忆。

### UI Tests

- Learning Inbox 页面。
- Today / Review badge。
- Silicon Person 自我记忆页面。
- Memory evidence 使用提示。
- 候选编辑、批准、拒绝、批量 dismiss、quarantine。

### Manual UAT

1. 用户说“以后代码计划都先给我中文摘要，再给步骤”。
2. 会话结束后出现 `user.preference` 候选。
3. 用户批准。
4. 新会话中助手自动遵循，并可显示来源。
5. 用户纠正“第一部分没讲明白”。
6. 会话结束后出现 `assistant_self.failure_lesson` 候选。
7. 用户批准。
8. 未来解释复杂计划时，助手先讲核心判断，再展开阶段，并可显示来源。
9. 用户删除该助手教训后，新会话不再引用。

### Commands

按阶段选择最小测试：

```bash
cd desktop
pnpm test -- memory-compiler-budget memory-compiler-single-path
pnpm test -- memory-domain-contract memory-candidate-compat
pnpm test -- assistant-self-memory silicon-person-memory-ui
pnpm test -- memory-candidate-extractor memory-review-service
pnpm test -- memory-candidates-ipc learning-inbox-page
pnpm test -- memory-candidate-apply-service
pnpm typecheck
pnpm lint
```

最终合并前：

```bash
cd desktop
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

---

## 8. Risks and Mitigations

### Risk 1: 误学习污染长期画像

**Mitigation:**

- 默认候选审批。
- 高风险候选二次确认。
- 支持回滚、删除、quarantine、ignore rule。
- 候选必须带 evidence source。
- Shadow mode 指标不达标时不进入用户可见自动候选。

### Risk 2: 助手自我记忆变成隐藏人格

**Mitigation:**

- 助手自我记忆必须可见、可删、可导出。
- `identityCore` 小而明确，不允许无限扩写。
- 服务教训和失败教训必须带来源。
- 用户可以对某个 Silicon Person 一键暂停自我记忆。

### Risk 3: 记忆串项目或串助手

**Mitigation:**

- domain + scope-first 检索。
- user / assistant_self / project / workflow 分开存储和注入。
- 不同 Silicon Person 的 assistant_self memory root 隔离。
- 所有注入 metadata 记录 domain 和 scope。

### Risk 4: 上下文爆炸

**Mitigation:**

- 每轮最多 1 个 memory section。
- 外部记忆最多 3-5 条。
- 外部记忆最多 800-1024 tokens 或 compile limit 的 10%。
- 动态个性化总量不超过总上下文 15%。
- 超预算硬拒绝注入。

### Risk 5: UI 噪声和审批疲劳

**Mitigation:**

- 每次 review 限制候选数量。
- 相似候选合并。
- 候选自动过期。
- 支持批量 dismiss。
- 今日只显示待处理摘要。
- 成功静默，异常或待审才提醒。

### Risk 6: 自动生成 skill 质量低

**Mitigation:**

- 先生成 disabled draft。
- 必须包含验证步骤和安全边界。
- 用户编辑后才能启用。
- 启用后可回滚。

### Risk 7: 学习系统阻塞主链

**Mitigation:**

- review generation 非阻塞。
- 失败只写日志，不影响会话结果。
- 大模型提炼作为后续增强，第一版先纯规则。

### Risk 8: 后台静默记忆污染

**Mitigation:**

- Heartbeat / Awareness 只能生成低 trust 候选。
- 后台来源不能直接写长期记忆。
- 外部内容必须标记 source 和 trust。
- 用户未确认前不进入 assistant_self 或 user memory。

### Risk 9: 隐私和敏感信息泄漏

**Mitigation:**

- 继续使用 secret pattern 拦截。
- evidence pack 不把密钥注入 prompt。
- 导出和 audit 做脱敏。
- managed/reference root 继续沿用路径授权。

---

## 9. Milestone Plan

### M1: Safe Memory Compiler Foundation

范围：Phase 0-1。

交付：

- 现有记忆链路审计。
- Canonical Memory Compiler。
- 记忆注入硬预算。
- 单一路径注入测试。

成功标准：

- 任何长期记忆都不会绕过 compiler 进入 prompt。
- 记忆注入不会超过预算。
- prompt metadata 可解释注入和拒绝原因。

### M2: Multi-Domain Memory Contract

范围：Phase 2-3。

交付：

- User / Assistant Self / Project / Session / Workflow 领域模型。
- 现有 `memory_candidates` 收敛。
- Assistant Self Memory 页面和基础 API。

成功标准：

- 用户记忆和助手自我记忆能明确区分。
- 不同助手的自我记忆不串台。
- 不新建第二套候选状态机。

### M3: Controlled Candidate Loop

范围：Phase 4-6。

交付：

- Shadow mode 候选生成。
- Learning Inbox / Memory Candidates Inbox。
- Apply、Quarantine、Rollback。
- Skill draft 默认 disabled。

成功标准：

- 用户能完整控制“助手学什么”和“助手自己学了什么”。
- 误学习可拒绝、隔离、回滚，不会进入长期系统。

### M4: Trustworthy Memory Use

范围：Phase 7。

交付：

- Scope-aware memory injection。
- 引用展示。
- 记忆使用 metadata。

成功标准：

- 用户、项目、助手记忆不串台。
- 用户知道本轮用了哪些记忆。
- Prompt budget 不被记忆挤爆。

### M5: Personal Assistant Operating Loop

范围：Phase 8-10。

交付：

- Today / Review 入口。
- Awareness + Learning 联动。
- 指标、导出、审计、回滚。

成功标准：

- 用户每天能看到助手学到了什么、需要处理什么、后台做了什么。
- 长期使用后，助手能稳定减少重复提问和重复配置。
- 指标能证明学习带来收益，而不是只增加成本和噪声。

---

## 10. Recommended Execution Strategy

建议不要一次性开全量实现。按里程碑执行，每个里程碑独立验证。

### Solo Path

适合 M1、M2 这种需要主线一致性的工作。

推荐角色：

- `architect`: 先审领域模型和边界。
- `executor`: 实现 compiler、contracts、service。
- `test-engineer`: 补测试。
- `verifier`: 验证行为没有破坏现有会话。

### Team Path

适合 M3-M5，能并行拆分：

- Lane A: memory compiler + metadata。
- Lane B: contracts + candidate compatibility。
- Lane C: assistant self memory。
- Lane D: renderer UI。
- Lane E: awareness integration。
- Lane F: tests / verification。

注意：

- 不要让多个 agent 同时改 `desktop/shared/contracts/index.ts`、`desktop/src/preload/index.ts`、`desktop/src/main/ipc/index.ts`。
- UI lane 和 service lane 可以并行，但契约要先定。
- 每个 lane 都要明确写入范围。

---

## 11. Definition of Done

功能完成必须满足：

- 用户能看到、编辑、批准、拒绝、隔离学习候选。
- 助手自我记忆可见、可控、可删除、可回滚。
- 候选应用后能追溯到来源。
- 记忆注入可按 domain / scope 控制，并能展示引用。
- 每轮最多 1 个 memory section。
- 外部记忆注入不超过 800-1024 tokens 或 compile limit 的 10%。
- SkillCandidate 不会自动启用。
- Heartbeat / Awareness 不会直接写长期记忆。
- 主会话失败不会因为学习系统失败而失败。
- 测试覆盖 compiler、contracts、assistant self memory、extractor、apply、IPC、UI、session trigger。
- `pnpm typecheck`、`pnpm lint`、相关 `pnpm test` 通过。
- 本次修改文件通过乱码检查。

---

## 12. Non-Goals

第一阶段不做：

- 全渠道消息矩阵。
- 云端同步个人记忆。
- 自动无审批写 skill。
- 向量数据库依赖。
- 后台无限自我改写。
- 多用户共享个人记忆。
- 大规模企业审计报表。
- 让助手隐藏维护不可见人格。
- 让 heartbeat 或外部网页内容直接晋升长期记忆。

这些都可以后续做，但不是个人助手“越用越好用”的第一性路径。第一性路径是：多主体记忆清晰、编译预算有界、来源可追溯、用户能控制、错误可回滚。
