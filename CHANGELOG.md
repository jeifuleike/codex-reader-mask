# 更新日志

本文件记录 Codex Reader Mask 的所有重要变更，采用语义化版本并统一使用中文分组。

## [未发布]

### 新增

- 暂无

### 优化

- 暂无

### 修复

- 暂无

### 工程与自动化

- 新增 `docs/LINEAR_CONTROL_PLANE.md`，说明 Linear + AI 产品经理控制面板与云服务器单飞队列的接入方式、队列契约与最小参考实现，并在 README 目录树中登记该文档。
- 加固 Linear 队列契约：补充 API Key 吊销/最小权限、flock 失效语义、systemd 运行用户与沙箱加固、GraphQL `errors` 处理、Webhook HMAC 参考实现、崩溃幂等恢复与分支重置说明，并新增 `tests/linear-control-plane.test.ts` 回归测试。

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
