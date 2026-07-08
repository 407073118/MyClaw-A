# 数据结构设计入口

根层不直接拥有统一数据库，但需要说明各运行面的数据入口位置。

## 1. `desktop/`

- 本地状态与持久化由 `desktop/src/main/services` 下的数据库、store 和 state persistence 服务管理。
- 桌面端跨层数据契约以 `desktop/shared/contracts/*` 为准。
- 具体存储逻辑应以最近的 service 源码和对应测试为准，不在根层复制 SQLite/SQL.js 细节。

## 2. `cloud/`

- 云端数据库模型以 `cloud/apps/cloud-api/prisma/schema.prisma` 为准。
- 根层只做入口说明，不在这里复制 Prisma 细节。

## 3. `realtime-bridge/`

- 桥接服务数据库模型以 `realtime-bridge/prisma/schema.prisma` 为准。
- 该 schema 独立于 Cloud API schema，主要保存通道账号、会话绑定、入站消息、投递尝试、出站消息和审计日志。

## 4. 设计约束

- 根层不维护重复 schema。
- 如果跨工作区文档需要引用数据结构，优先链接到真实 schema 位置。
