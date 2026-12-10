## 变更说明

<!-- 简述本次改动的目的与实现方式；若是 Issue 驱动请保留 Closes #编号 -->

## 影响范围

- [ ] 核心引擎 / UI 组件（`src/core/`、`src/ui/`、`src/styles/`）
- [ ] 站点适配器（`src/adapters/`）
- [ ] Popup 面板（`entrypoints/popup/`）
- [ ] MAIN World Hook / 入口匹配规则 / 权限配置（`entrypoints/*.content.*`、`wxt.config.ts` — 高危，需人工确认）
- [ ] 依赖变更（`package.json`、`pnpm-lock.yaml` — 高危，需人工确认）
- [ ] 文档或测试（`docs/`、`tests/`）

## 自检清单

- [ ] 已运行 `pnpm run check`（typecheck + biome + vitest + automation + wxt build）且全部通过
- [ ] 未残留 `debugger` 或临时调试代码
- [ ] 未引入不安全的 `innerHTML` / `dangerouslySetInnerHTML`
- [ ] 新增适配器或核心逻辑已补充 Vitest 单元测试
