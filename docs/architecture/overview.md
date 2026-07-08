# 架构总览

## 1. 仓库定位

根仓库不直接承载单一业务运行时，它负责聚合 `desktop/`、`cloud/` 与 `realtime-bridge/` 三个运行面，并统一维护跨工作区的规范、文档目录和 Agent 入口。

## 2. 一级结构

### 2.1 `desktop/`

- 主产品工作区。
- 包含：
  - `src/main`：Electron 主进程、本地 runtime、IPC 注册、审批、工具执行、工作流、会议、日程与持久化。
  - `src/preload`：渲染端安全桥接层，向 UI 暴露 `window.myClawAPI`。
  - `src/renderer`：React UI、路由、页面、Zustand 状态。
  - `shared`：桌面端共享契约、时间工具和跨层类型。
  - `builtin-skills`：内置技能与面板资源。
  - `tests`：桌面端 runtime、IPC、UI 与集成测试。

### 2.2 `cloud/`

- 云端工作区。
- 包含：
  - `apps/cloud-api`：认证、Hub、工件、安装留痕 API。
  - `apps/cloud-web`：管理台。
  - `packages/shared`：云端共享契约。
  - `infra`：基础设施编排。
  - `tests`：workspace 级检查。

### 2.3 `realtime-bridge/`

- 企业实时消息桥接服务。
- 包含：
  - `src/modules`：入站、路由、投递、Desktop WebSocket、出站、审计和管理排障模块。
  - `src/contracts`：桥接事件、消息和状态契约。
  - `prisma`：桥接服务自己的 MySQL schema。
  - `tests`：桥接链路、协议、路由、投递和排障接口测试。

### 2.4 `docs/`

- 只放根层治理文档，不替代各工作区内部文档。
- 采用标准化目录：
  - `architecture/`
  - `product/`
  - `design/`
  - `processes/`
  - `agents/`

## 3. 根层职责

根层负责：

- 提供机器入口与人类入口。
- 定义跨工作区硬规则。
- 给出架构、流程、上下文索引。
- 指导 Agent 进入正确工作区而不是在根层盲改。

根层不负责：

- 描述某个工作区全部实现细节。
- 承载某个子项目的局部开发说明。
- 替代 `desktop/`、`cloud/` 或 `realtime-bridge/` 自己的 `AGENTS.md` 与 docs。
