# 更新日志

本文件记录 Codex Reader Mask 的所有重要变更，采用语义化版本并统一使用中文分组。

## [未发布]

### 新增

- 补齐 `⌘K` / `Ctrl+K` 全局快捷键，触发新建对话并重新抓取当前页快照。
- 扩展 `ReaderSettings` 设置模型：新增字号（`13..18px`）、行高（`1.5..2.2`）、正文栏宽（`620..980px`）、主题覆写（`auto` / `dark` / `light`）、侧边栏折叠状态与按站点禁用列表（`disabledAdapters`），并将 `typewriterCharsPerFrame` 的合法范围放宽到 `0..20`。

### 优化

- 全面去敏感化界面文案：侧边栏底部不再展示原始 `adapterId`，改为 `codex-workspace` / `sandbox · live` 等工作区标识。
- 将「伪装章节文本」开关改为中性的「会话别名」，并自然化边缘提示、翻页按钮与页码徽章文案（`↑ 加载更早上下文`、`↓ 继续输出`、`ctx #n`），保持既有 DOM ID 与交互不变。
- 排版参数改为通过 `--cx-font-size`、`--cx-line-height`、`--cx-chat-width` CSS 变量实时下发，设置变更后无需刷新即可生效；`themeOverride` 可强制覆盖原站明暗主题。
- `typewriterCharsPerFrame` 设为 `0` 时关闭打字机，正文整段直出且不再启动动画帧循环。
- 按站点禁用（`disabledAdapters`）只影响对应 `adapter.id`，自动隐藏伪装外壳并恢复原站标题与滚动，其余站点不受影响。

### 修复

- 暂无

### 工程与自动化

- 补充去敏感化渲染断言与 `Ctrl/Cmd+K` 快捷键单元测试。
- 新增 `docs/LINEAR_CONTROL_PLANE.md`，说明 Linear + AI 产品经理控制面板与私有云服务器单飞队列的接入方式及参考契约，并在 README 目录树中登记该文档。
- 新增 `tests/storage.test.ts`，覆盖旧版存储兼容、数值范围归一化、主题覆写、分站开关与 `chrome.storage` 变更订阅。

## [v3.0.0] - 2026-12-11

### 新增

- 新增每日检查 GitHub main 分支更新提醒，并在 Popup 展示中文更新日志与更新指引。
- 新增扩展 Popup 控制面板，可实时开关伪装外壳、切换章节标题伪装与调节流式打字机速度，并通过 `chrome.storage.local` 跨标签页同步。
- 新增强类型 `SourceAdapter` / `ContentBlock` 契约，站点数据源统一在 `src/adapters/index.ts` 注册。

### 优化

- 架构整体升级为 WXT (MV3) + Preact + TypeScript，核心引擎与站点适配器彻底解耦。
- UI 拆分为 Preact 组件与 Hooks，样式按职责拆分为模块化 CSS 并统一使用 `cx-` 前缀作用域，避免污染原站全局样式。

### 修复

- 暂无

### 工程与自动化

- 接入 Biome 代码检查与 Vitest（`happy-dom`）单元测试，新增 `pnpm run check` 统一执行 typecheck / lint / test / automation / build。
- 新增 OpenHands + GitHub AI 代码审查与自动合并工作流，并对高危文件变更加上人工确认门禁。

## [v2.2.0] - 2026-12-10

### 新增

- 新增微信读书搜书与书架适配器（`weread-search`），支持搜书页与书架页的卡片式浏览。
- 新增 X / Twitter 适配器（`twitter`），支持论坛信息流渲染。
- 新增 `card` 卡片类型与媒体折叠展示。
- 新增页码徽章与「无新内容」轻提示。

### 优化

- 入口脚本改为 `document_start` 注入反闪烁遮罩，减少页面闪屏。
- 翻页改为严格串行锁，避免并发翻页导致的内容错乱。

### 修复

- 移除跨刷新的 `localStorage` 旧页缓存，修复刷新后残留过期内容的问题。

### 工程与自动化

- 暂无

## [v2.1.0] - 2026-12-10

### 新增

- 解耦 UI 渲染层与多站点数据源适配器，为后续新增站点奠定基础。
- 新增微信读书原生目录贴合与「伪装章节文本」开关。
- 新增上下拉自动加载与打字机流式输出。

### 优化

- 暂无

### 修复

- 暂无

### 工程与自动化

- 暂无
