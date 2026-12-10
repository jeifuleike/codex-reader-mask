# Codex Reader Mask — AI 开发与审查契约（AGENTS.md）

本文件是本仓库所有自动化开发 Agent（如 OpenHands）、自动审查 Agent 与人工维护者共同遵守的工程红线。

## 1. 技术栈与架构原则

- **工程底座**：**WXT (MV3) + TypeScript (strict) + Preact + 模块化 CSS + Vitest (`happy-dom`) + Biome**。
- **包管理器**：统一使用 `pnpm`，严禁擅自引入未经人工确认的新第三方依赖（修改 `package.json` / `pnpm-lock.yaml` 会触发高危暂停）。
- **核心与适配器解耦**：
  - `entrypoints/`：WXT 扩展入口（`canvas-hook.content.ts`、`veil.content.ts`、`reader.content.tsx`、`popup/`）。
  - `src/types/`：强类型契约（`SourceAdapter`、`ContentBlock`、`PageRecord`、`ReaderSettings`）。
  - `src/config/`：伪装标题、图标、老板键代码模板与常量配置。
  - `src/core/`：站点无关的纯逻辑引擎（适配器注册器、Canvas 重建、分页签名与裁剪、设置存储、标题伪装）。
  - `src/adapters/`：各站点数据源适配器，统一在 `src/adapters/index.ts` 注册。
  - `src/ui/`：Preact 组件与 Hooks（严禁使用不安全的 `innerHTML` 拼接外部站点内容）。
  - `src/styles/`：按职责拆分的模块化 CSS，统一使用 `cx-` 前缀作用域，严禁污染原站全局样式。

## 2. 开发必须遵守的规范

1. **最小改动原则**：只修改与当前需求 / 审查意见直接相关的代码，不做无关重构。
2. **适配器规范**（详见 `docs/ADDING_ADAPTER.md`）：
   - 新增适配器须实现 `SourceAdapter` 接口并在 `src/adapters/index.ts` 注册。
   - 须在 `tests/adapter-registry.test.ts` 补充路由及提取断言。
   - 若涉及新增站点域名，须同步更新 `entrypoints/veil.content.ts` 与 `entrypoints/reader.content.tsx` 的 `matches`（会触发高危人工确认）。
3. **验证必过**：每次提交前必须运行 `pnpm run check`（涵盖 `tsc --noEmit`、`biome check .`、`vitest run`、`node tests/automation.test.mjs`、`wxt build`）并全部通过。
4. **提交规范**：遵循 Conventional Commits（`feat:`、`fix:`、`docs:`、`refactor:`、`test:`、`chore:`）。

## 3. 安全与高危红线（禁止 AI 绕过）

以下变更属于 **高危变更（High-Risk）**，CI 会自动打上 `needs-human` 标签并**暂停自动合并**，必须等待仓库所有者人工确认：

1. 修改 `.github/`、`.githooks/`、`deploy/` 或本文件 `AGENTS.md`（防止自动化流程削弱门禁或篡改服务器部署配置）。
2. 修改 `wxt.config.ts`、`package.json` 或 `pnpm-lock.yaml`（防止私自扩大权限或引入未审计依赖）。
3. 修改 `entrypoints/canvas-hook.content.ts`（`MAIN` world 脚本直接运行于页面主上下文，风险高）。
4. 修改任何 `entrypoints/*.content.ts(x)`（涉及 `matches` 站点权限或注入时机）。

## 4. 自动审查（AI Review）判定标准

审查 Agent 须保持独立、严格、只基于 Diff 与仓库实际代码判断，以下任意一项成立时必须判 `request_changes`：

- 类型检查、Biome 检查、Vitest 单测或 `wxt build` 未通过。
- 明显的空引用、死循环、未清理的事件监听 / `MutationObserver` / 定时器泄漏。
- 破坏既有适配器路由、老板键（`Alt + Q` / `Alt + D`）、微信读书原生目录对接或原站阅读进度同步逻辑。
- 使用不安全的 `innerHTML` / `dangerouslySetInnerHTML` 渲染外部站点未转义文本。
- 新增适配器或核心功能却未补充对应的 Vitest 测试用例。
- 未解决需求核心目标，或夹带无关大面积改动。
