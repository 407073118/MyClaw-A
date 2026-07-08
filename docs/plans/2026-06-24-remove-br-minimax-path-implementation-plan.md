# Remove BR MiniMax Path Implementation Plan

## 目标

直接删除当前个人版项目里的 active `br-minimax` 专属路径。当前项目没有需要保留的旧 `br-minimax` 配置，因此本次不做旧配置迁移、不保留 BR 私有诊断、不保留 `br-private` 分支。

普通 MiniMax 仍然保留：

- `vendorFamily="minimax"` 用于公开 MiniMax 能力识别。
- `adapterId="minimax"` 用于公开 MiniMax 的供应商补丁。
- OpenAI-compatible / Anthropic-compatible 路径继续按现有能力解析。

## 删除范围

- 删除 `desktop/shared/br-minimax.ts` 以及所有 BR helper 引用。
- 删除 main process 中 BR runtime probe、diagnostics、managed profile、provider adapter 分支。
- 删除 renderer 中 BR provider preset、设置页诊断入口、模型详情页 BR 参数面板。
- 删除 model-runtime 中 `providerFamily="br-minimax"`、`deploymentProfile="br-private"`、`cybotforge` 推断与专属策略。
- 删除 BR 专属测试；把仍有价值的覆盖改成公开 MiniMax 或通用 OpenAI-compatible 覆盖。
- 清理构建产物，避免 `dist` 保留已删源码的旧 JS。

## 非目标

- 不删除公开 MiniMax。
- 不新增迁移脚本。
- 不新增第三方依赖。
- 不处理历史文档里的 BR 背景记录，除非它们会进入运行时或打包产物。

## 验证

- `pnpm --dir desktop typecheck`
- BR/MiniMax/provider/model-runtime 相关 Vitest 子集
- `pnpm --dir desktop build`
- active source/test/build artifact 残留扫描：

```bash
rg -n "br-minimax|BR_MINIMAX|BrMiniMax|brMiniMax|br-private|cybotforge|api-cybotforge-pre|BR MiniMax" \
  README.md desktop/src desktop/shared desktop/scripts desktop/tests desktop/dist
```

- 本次修改文件乱码检查。
