# 更新日志

本文件记录 Codex Reader Mask 的所有重要变更，采用语义化版本并统一使用中文分组。

## [未发布]

### 新增

- 扩展设置模型：新增自定义伪装标题（`customMaskTitle`）、自定义老板键场景（`customBossScene`）、图片护盾模式（`imageShieldMode`：`off` / `blur` / `collapse`）与自动滚动速度（`autoScrollSpeed`，10–120 px/s），旧版存储自动补齐默认值并归一化越界或非法值。
- 伪装配置新增自定义标题解析与自定义老板键场景构造辅助函数（纯 JSX 安全渲染，无 `innerHTML`），`TitleMaskController` 支持运行时切换自定义伪装标题并在隐藏时恢复原站标题。
- 老板键自定义场景渲染落地：Popup 可将自定义场景优先展示并纳入 `Next Scene` 轮换；阅读页同步应用自定义伪装标题；Popup 新增「防穿帮高级配置」支持自定义标题、图片护盾三段切换（关闭 / 模糊 / 折叠）与自定义老板键场景编辑及重置，实时同步至已打开阅读页。

### 优化

- 暂无

### 修复

- 暂无

### 工程与自动化

- 暂无

## [v3.3.0] - 2026-12-16

### 新增

- 命令面板（`⌘K` / `Ctrl+K`）：支持模糊搜索并快速跳转章节、切换本地工作区文件以及执行常用操作（刷新快照、切换会话别名、折叠侧边栏、切换栏宽与老板键等）。
- 输入框斜杠命令：支持 `/ch <章节号或关键词>` 跳章、`/find <关键词>` 检索定位、`/next [N]` 连续翻页以及 `/help` 查看指令说明。
- 老板键偷看模式（Hold `Space`）与跨标签页跳转：遮罩开启时按住空格可临时透出正文、松手或失焦立即恢复；支持在 Popup 配置 `bossUrl` 跳转目标页与 `Alt+Q` 全局跳回。
- 页内排版快捷键：`Alt + =` / `Alt + -` 实时调字号、`Alt + W` 循环切换栏宽（紧凑 / 标准 / 宽屏），并串行持久化避免快速连按丢写。
- Markdown 表格与列表续段安全渲染：支持 `TableBlock` 纯 JSX 表格渲染与分页列表续段拼接。

### 优化

- 老板键退出不对称与失焦保护：遮罩开启时单次 `Esc` 不再误关，需 `Alt + Q` 或双击 `Esc` 退出；失焦自动遮罩始终使用页内遮罩，不再误触发 `bossUrl` 整页跳转。
- 翻页与切章体验：底部继续向下滚动时展示实时填充进度条；切换章节保留旧内容淡出直至新内容就绪再替换；加载中按钮展示旋转图标与“同步中…”；打字机输出期间不再锁死滚动条，滚离底部时右下角浮出 `↓ 回到最新` 按钮。
- 目录与状态提示：会话别名态下目录项末尾显示 `#序号`，悬停 900ms 或按住 `Alt` 临时查看真实章节名，当前章节自动滚入视野；阅读流状态提示改为 Codex 风格行内系统条，并区分同步超时（带重试按钮）与真正末尾（本地多文件提供下一本入口）。
- 本地阅读器与 Popup 体验：工作区抽屉支持 `Esc` 关闭；导入文件后文件树高亮反馈；首次无文件时展示 Codex 风格欢迎引导页并将“上传文件夹”改为“导入文件夹”；Popup 排版区新增实时同步状态提示并补全快捷键速查。

### 修复

- 修复微信读书 Canvas 重绘与游标翻页去重问题，避免重复插入对话轮次。
- 修复本地阅读器打字机输出时强行锁死滚动条到底部的问题。

### 工程与自动化

- 扩展 `tests/reader-ui.test.tsx`，覆盖命令面板、不对称 `Esc` 退出、按住 `Space` 偷看、失焦不跳转、斜杠命令、切章淡出、`Alt` 排版快捷键与行内系统提示。

## [v3.2.0] - 2026-12-16

### 新增

- 新增纯原生零依赖 MOBI / AZW3 (KF8) 电子书解析器（`src/core/local-library/mobi-parser.ts`）：支持 PalmDB 容器校验、PalmDOC 无压缩与 LZ77 解压、MOBI/EXTH 书名提取、复合文件 KF8 段优先解析与多字节尾部剥离，使用离线 `DOMParser` 将正文安全转为 `ContentBlock[]`（无 `innerHTML`），对 DRM 加密与 Huff/CDIC 压缩给出明确中文提示；同时将 `.epub` / `.mobi` / `.azw3` 全格式接入文件夹工作区、单文件选择器与 Popup 入口。
- 新增 GitHub Release 自动发版工作流（`.github/workflows/release.yml`）：推送 `v*` 标签或手动触发时自动运行 `pnpm run check` 与 `pnpm run zip`，从 `CHANGELOG.md` 提取对应版本说明并发布带 `.output/*.zip` 安装包及 `SHA256SUMS.txt` 校验值的 Release；同时更新检查结果补充 `releaseUrl`，Popup 发现新版本时新增「前往 Release 下载安装包」快捷外链按钮。
- 新增扩展内置本地阅读器页面（WXT unlisted page `local-reader.html`）与 `LocalBookAdapter`：支持单文件 `.md` / `.txt` / `.epub` 与文件夹工作区（模式 A 快照上传、模式 B `showDirectoryPicker` 本地目录句柄实时关联），提供 Files / Outline 双视图工作区抽屉、多级目录树与文件名过滤、整页拖放导入、单文件与跨文件平滑连读、底部输入框全工作区检索与命中卡片跳转，并在每次翻页 / 切章 / 切文件时持久化进度与 `lastActiveFilePath`。
- `MessageTurn` 升级为纯 JSX 安全渲染 Markdown 结构块：深色代码卡片带语言标签与一键 `Copy`、引用竖线样式、`<ul>` / `<ol>` 列表，以及行内代码 / 加粗解析，全程不使用 `innerHTML` / `dangerouslySetInnerHTML`；`Composer` 支持可选 `onAttachClick` 激活 `+` 附件按钮，Popup 新增「打开本地工作区（MD / TXT / EPUB / 文件夹）」直达入口。
- 新增纯原生零依赖 EPUB 解析器：基于浏览器 / Node 原生 `DecompressionStream('deflate-raw')` 解析 ZIP 中央目录并支持 Stored（0）与 Deflate（8）条目，读取 `META-INF/container.xml` 定位 OPF，解析书名、manifest 与 spine 阅读顺序；章节标题优先取 `toc.ncx` / EPUB3 `nav.xhtml`，回退到章节 XHTML 的 `<h1>` / `<h2>` / `<title>`，正文以纯文本 `ContentBlock[]` 安全提取并复用 TXT 分页逻辑；新增统一入口 `parseLocalBookFile` 按后缀分发 TXT / Markdown / EPUB，并对损坏压缩包抛出中文错误提示。
- 键盘流阅读操控：正文区支持 `J` / `ArrowDown` 与 `K` / `ArrowUp` 平滑翻屏 45%，到底自动触发下一段；`Space` 可秒出当前打字机段落或向下翻屏，`Shift + Space` 向上翻屏；`[` / `]` 在有章节目录时切换上一章 / 下一章。焦点位于输入框 / 可编辑区域或老板键 / 原站态开启时自动屏蔽。
- 侧边栏底部的阅读进度伪装为 Token Context 指标：根据已加载页面字数与页数（并参考原站可解析的页码进度）动态显示 `ctx 14.2k / 128k` 与极细占用进度条，关闭会话别名时仍显示清晰的已读页数。
- 新增本地 TXT / Markdown 结构化解析与 IndexedDB 双表书库底座（零新增第三方依赖）：TXT 自动识别 UTF-8 / GB18030 编码并剥离 BOM，支持中英文章节标题识别、无章节时按约 2000 字自动切片为 `Section NN`，单章超过约 1500 字自动分页；Markdown 自动剥离 YAML Frontmatter 并提取标题，支持将围栏代码块、引用、有序 / 无序列表与多级标题解析为安全的 `code` / `quote` / `list` / `h` / `p` 结构化块；新增 `LocalLibraryStore` 以 `workspaces`、`files`、`progressByHash` 三表存储单文件与文件夹工作区，按 `contentHash` 跨设备续读并按章节 / 页码返回上下文摘要检索结果，在不支持 IndexedDB 的环境自动降级为内存 Map。
- 新增本地文件夹工作区导入引擎（零新增第三方依赖）：支持模式 A（`<input webkitdirectory>` 快照上传与拖拽目录递归收集，按文件写入 IndexedDB 并在同名文件夹重传时增量同步、保留未改动文件阅读进度）与模式 B（`File System Access API` 只读目录句柄关联、权限确认与 `refreshLiveWorkspace` 增量刷新，不支持的环境优雅降级）；自动忽略 `.git`、`node_modules`、`.obsidian`、`.trash`、`__MACOSX` 及隐藏目录/文件，仅收录 `.md` / `.markdown` / `.txt` 并跳过超过 20MB 的大文件，目录树使用 `Intl.Collator('zh-CN', { numeric: true })` 自然排序（子目录优先，`README.md` / `00-入口.md` 置顶）并提供 `flattenWorkspaceFiles` 扁平有序文件列表；新增 `searchInWorkspace` 跨工作区全部文件全文检索，按匹配相关度与文件顺序返回命中条目。
- `ContentBlock` 向后兼容扩展 `CodeBlock`（`code` / 可选 `lang`）、`QuoteBlock`、`ListBlock`，并为 `h` 块增加可选 `level`，签名计算与正文完全只读渲染均不使用 `innerHTML`。
- 每条回复的元数据行新增极简 `Copy` 按钮，一键复制当前回复纯文本并弹出轻提示，缺少 Clipboard API 时自动降级为选区复制 / 失败提示。
- 老板键（BossOverlay）升级到 2.0：内置 5 套高逼真度技术问答场景模板（高并发重试幂等 TypeScript、PostgreSQL 慢查询索引 SQL、Go goroutine 泄漏与 context 取消、Kubernetes OOMKilled 资源配额 YAML、React 竞态请求防抖 Hook），每次打开自动轮换到下一套，避免反复切出同一屏幕露馅；顶栏新增低调用途的 `Next Scene` 手动切换按钮。
- 新增双击 `Esc` 快捷触发老板键：400ms 内连续两次 `Escape` 拉起遮罩，输入法组合态（`isComposing`）下的 `Esc` 会被忽略；老板键开启时单次 `Esc` 可直接关闭遮罩。
- `ReaderSettings` 新增 `autoBossOnBlur`（默认 `false`）：开启后窗口失焦（`blur`）或页面隐藏（`visibilitychange` → `hidden`）时自动拉起老板键并同步隐藏原生目录，事件监听在卸载或关闭开关时完整清理。
- 补齐 `⌘K` / `Ctrl+K` 全局快捷键，触发新建对话并重新抓取当前页快照。
- 扩展 `ReaderSettings` 设置模型：新增字号（`13..18px`）、行高（`1.5..2.2`）、正文栏宽（`620..980px`）、主题覆写（`auto` / `dark` / `light`）、侧边栏折叠状态与按站点禁用列表（`disabledAdapters`），并将 `typewriterCharsPerFrame` 的合法范围放宽到 `0..20`。

### 优化

- Popup 控制面板升级：新增当前站点识别与状态提示，内置站点（`weread`、`weread-search`、`twitter`）可按站点独立启停伪装外壳，无法读取标签页 URL 时优雅降级为内置站点列表。
- Popup 新增「排版与显示」控制组：流式速度滑块支持 `0`（关闭 / 秒出）到 `12` 字/帧，主题模式三段切换（跟随原站 / 深色 / 浅色），字号 `13–18px` 步进调节与正文宽度预设（紧凑 660px / 标准 780px / 宽屏 920px），全部实时同步到已打开的阅读页。
- 页面顶栏新增侧边栏一键折叠按钮，折叠状态持久化到 `saveSettings`；微信读书原生目录在折叠时同步隐藏，展开时恢复，避免悬浮目录残留。
- 全面去敏感化界面文案：侧边栏底部不再展示原始 `adapterId`，改为 `codex-workspace` / `sandbox · live` 等工作区标识。
- 将「伪装章节文本」开关改为中性的「会话别名」，并自然化边缘提示、翻页按钮与页码徽章文案（`↑ 加载更早上下文`、`↓ 继续输出`、`ctx #n`），保持既有 DOM ID 与交互不变。
- 排版参数改为通过 `--cx-font-size`、`--cx-line-height`、`--cx-chat-width` CSS 变量实时下发，设置变更后无需刷新即可生效；`themeOverride` 可强制覆盖原站明暗主题。
- `typewriterCharsPerFrame` 设为 `0` 时关闭打字机，正文整段直出且不再启动动画帧循环。
- 按站点禁用（`disabledAdapters`）只影响对应 `adapter.id`，自动隐藏伪装外壳并恢复原站标题与滚动，其余站点不受影响。
- Popup 新增「失焦自动遮罩」开关，实时同步 `autoBossOnBlur`；老板键场景改为结构化 `BOSS_SCENES` 配置，代码与文案全部以 Preact 文本节点渲染。

### 修复

- 暂无

### 工程与自动化

- 新增 `tests/local-reader-adapter.test.ts`，覆盖 `LocalBookAdapter` 单文件 / 文件夹工作区切换、章节与分页导航、跨文件续翻、工作区检索卡片与跳章、模式 B 实时目录关联 / 刷新 / 重授权，以及进度与 `lastActiveFilePath` 持久化。
- 扩展 `tests/reader-ui.test.tsx`：覆盖 `J` / `K` / `Arrow` / `Space` / `[` / `]` 键盘流（含底部输入框屏蔽、到底续写与卸载监听清理）、Space 秒出打字机当前段、侧边栏 Token Context 动态指标与别名关闭提示，以及段落 `Copy` 按钮的 Clipboard 成功与降级路径。
- 补充去敏感化渲染断言与 `Ctrl/Cmd+K` 快捷键单元测试。
- 新增 Popup 控制面板单测，覆盖当前站点识别、分站开关、主题 / 宽度 / 字号 / 打字机速度同步与降级路径，并补充顶栏侧边栏折叠与原生目录可见性联动的 Vitest 用例。
- 新增 `docs/LINEAR_CONTROL_PLANE.md`，说明 Linear + AI 产品经理控制面板与私有云服务器单飞队列的接入方式及参考契约，并在 README 目录树中登记该文档。
- 新增 `tests/local-library.test.ts`，覆盖 UTF-8 / GBK TXT 解码分章分页、Markdown Frontmatter 剥离与结构化块输出、内容指纹稳定性、IndexedDB 三表初始化 / 内存降级 CRUD、按 `contentHash` 续读与单书上下文检索。
- 新增 `tests/local-workspace.test.ts`，覆盖目录过滤与 20MB 超大文件跳过、`zh-CN` 中文自然排序（`第2章` / `第10章`、`01-总览` / `02-架构` 与置顶文件）、拖拽目录递归收集、模式 A 快照入库 / 同名重传保留进度、模式 B mock `FileSystemDirectoryHandle` 关联 / 权限确认 / 增量刷新与跨全文件夹关键词检索。
- 新增 `tests/storage.test.ts`，覆盖旧版存储兼容、数值范围归一化、主题覆写、分站开关与 `chrome.storage` 变更订阅。
- 扩展 `tests/reader-ui.test.tsx`：覆盖老板键 5 套场景轮换与 `Next Scene` 手动切换、双击 `Esc` 开关（含 `isComposing` 忽略）以及 `autoBossOnBlur` 失焦 / 页面隐藏自动拉起与监听清理。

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
