# desktop AGENTS.md

本文件是 `desktop/` 的入口。未覆盖规则继承根 `AGENTS.md`。

## 作用范围

- 作用于 `desktop/` 及其子目录。
- 更深层 `AGENTS.md` 优先。
- 本工作区是 Electron 桌面端，不是纯 Web 应用。

## 先读什么

1. `../AGENTS.md`
2. 本文件
3. `package.json`
4. `src/main/index.ts`
5. `src/main/ipc/index.ts`
6. 目标功能最近的 `src/main`、`src/preload`、`src/renderer`、`shared` 或 `tests` 文件

涉及发布时，先读：

- `docs/releases/public-release-runbook.md`

涉及视觉或页面交互时，先读：

- `docs/ui-style-guide.md`

## 这里管什么

- `src/main`：Electron 主进程、本地 runtime、IPC、工具执行、MCP、模型、工作流、会议、日程、记忆库、项目能力和持久化。
- `src/preload`：渲染端桥接层，所有暴露给 UI 的 IPC API 都要和类型声明同步。
- `src/renderer`：React 页面、路由、组件、hooks、stores 和样式。
- `shared`：桌面端跨层契约、时间工具和通用类型。
- `builtin-skills`：内置 Skills、HTML 面板和相关资源。
- `tests`：Vitest 覆盖 runtime、IPC、UI、契约和集成路径。

## 改动规则

- 改 IPC 时同步 `src/preload/index.ts`、`src/renderer/types/electron.d.ts`、调用方和测试。
- 改共享契约时先改 `shared/contracts/*`，再改主进程、preload、渲染端和测试。
- 改模型 runtime 时优先看 `src/main/services/model-runtime`、`src/main/services/provider-adapters` 和 `tests/model-runtime`。
- 改项目能力时优先看 `shared/contracts/project-capability.ts`、`src/main/services/project-*`、`src/main/ipc/projects.ts` 和相关测试。
- 改实时桥接桌面端时优先看 `shared/contracts/realtime-bridge.ts`、`src/main/services/realtime-bridge-client.ts`、`src/main/ipc/realtime-bridge.ts`。
- 不直接导入 `cloud/` 或 `realtime-bridge/` 内部实现；跨工作区共享只能通过契约、HTTP/WebSocket 协议或包格式。
- 保持中文 UTF-8 可读；修改中文文件后按根层规则复读和扫描乱码。

## 验证

- `pnpm typecheck`
- `pnpm lint`
- `pnpm test`
- `pnpm build`

按改动范围选择最小充分验证；协议、IPC、模型 runtime、工作流、项目能力和持久化改动需要补充对应 Vitest 子集。
