# Codex Reader Mask

将网页阅读器、搜书页、论坛信息流以及本地电子书（TXT / Markdown / EPUB / MOBI / AZW3 / 文件夹）伪装为 **Codex / ChatGPT 单栏流式对话界面** 的 Chrome Manifest V3 浏览器扩展。基于 **WXT + TypeScript + Preact + Vitest + Biome** 构建，零额外第三方解析依赖，核心引擎与站点适配器完全解耦。

## 核心特性

- **全面去敏感化 Codex 单栏体验**：提取正文后在独立单栏对话流中呈现，支持打字机流式输出或设为 `0` 秒出；底部进度伪装为 Token Context 指标（`ctx 14.2k / 128k`），侧边栏支持一键折叠与会话别名伪装。
- **内置零依赖本地阅读器（`local-reader.html`）**：
  - 支持单文件与整文件夹工作区（模式 A 拖拽/快照入库 IndexedDB、模式 B `File System Access API` 本地目录句柄实时关联与增量刷新）。
  - 零第三方依赖解析 **TXT**（UTF-8 / GB18030 防乱码）、**Markdown**（纯 JSX 安全渲染代码块/引用/列表，无 `innerHTML`）、**EPUB**（原生 `DecompressionStream`）、**MOBI / AZW3 (KF8)**。
  - 提供左侧 `Files` / `Outline` 双视图、跨文件顺滑连读、按内容指纹断点续读与底部输入框全工作区检索。
- **老板键 2.0**：内置 5 套真实技术排查问答模板（TS / PostgreSQL / Go / K8s / React）每次打开自动轮换；支持 `Alt + Q`、双击 `Esc` 以及窗口失焦自动遮罩（可在 Popup 开启）。
- **键盘流操控**：`J` / `K` / 方向键平滑滚动、`Space` 秒出当前段或翻屏、`[` / `]` 切换章节、`⌘K` / `Ctrl+K` 刷新快照，输入态自动屏蔽。
- **Popup 实时控制与自动更新**：支持按站点启停、排版自定义（字号 / 行高 / 栏宽 / 主题覆盖 / 流式速度）、直达本地工作区，以及每日检查更新与一键前往 GitHub Releases 下载安装包。

## 快捷键速查

| 快捷键 | 功能 |
| --- | --- |
| `Alt + Q` / 双击 `Esc` | 拉起 / 关闭老板键代码遮罩（遮罩开启时单次 `Esc` 也可关闭） |
| `Alt + D` | 临时隐藏伪装外壳，恢复原站页面（看原目录、划线或调设置） |
| `J` / `ArrowDown`、`K` / `ArrowUp` | 正文区平滑向下 / 向上滚动（滚到底自动加载下一段） |
| `Space` / `Shift + Space` | 打字机生成中秒出当前段；已补全时向下 / 向上翻屏 |
| `[` / `]` | 上一章 / 下一章 |
| `Enter`（输入框聚焦） | 补全当前段 / 翻页；在本地工作区或搜书模式下按关键词检索 |
| `⌘K` / `Ctrl + K` | 新建对话并刷新当前页快照 |

## 安装方式

### 方式一：直接从 GitHub Releases 下载安装包（推荐非开发者）

1. 前往本仓库 [Releases 页面](https://github.com/jeifuleike/codex-reader-mask/releases/latest) 下载最新的 `codex-reader-mask-*-chrome.zip`（可配合 `SHA256SUMS.txt` 校验）。
2. 将 zip 解压到本地固定文件夹。
3. 打开 Chrome / Edge 的 `chrome://extensions/`，开启右上角 **开发者模式**。
4. 点击 **加载已解压的扩展程序**，选择解压后的目录即可使用。

### 方式二：从源码构建开发

```bash
# 1. 安装依赖（Node >= 20 / 22 + pnpm）
pnpm install

# 2. 构建 Chrome MV3 产物（输出至 .output/chrome-mv3）
pnpm run build

# 3. 打包可分发 zip（可选）
pnpm run zip

# 日常开发热更新模式
pnpm run dev
```

## 已支持场景与数据源

| 场景 / 站点 | 模式 | 匹配规则 / 入口 | 适配器 |
| --- | --- | --- | --- |
| 扩展内置本地阅读器 | `reader`（单文件 / 文件夹） | Popup 入口 → `local-reader.html` | `src/adapters/local-book.ts` |
| 微信读书阅读页 | `reader`（沉浸阅读） | `https://weread.qq.com/web/reader/*` | `src/adapters/weread.ts` |
| 微信读书搜书 & 书架 | `search`（搜书选书） | `https://weread.qq.com/*`（非阅读页） | `src/adapters/weread-search.ts` |
| X / Twitter | `feed`（论坛信息流） | `https://x.com/*`, `https://twitter.com/*` | `src/adapters/twitter.ts` |

## 项目架构

```text
.
├── wxt.config.ts                   # WXT MV3 清单与 Vite/Preact 构建配置
├── entrypoints/
│   ├── canvas-hook.content.ts      # MAIN-world Canvas fillText 文本提取器
│   ├── veil.content.ts             # document_start 主题变量与反闪烁遮罩
│   ├── reader.content.tsx          # document_idle 入口：匹配适配器并挂载 Preact UI
│   ├── local-reader/               # 扩展内置本地阅读器页面（WXT unlisted page）
│   └── popup/                      # 扩展右上角 Popup 实时设置与更新面板
├── src/
│   ├── types/adapter.ts            # SourceAdapter / ContentBlock 等强类型契约
│   ├── config/disguise.ts          # 伪装标题、图标、老板键 2.0 场景模板
│   ├── core/                       # 核心引擎（注册中心、分页、存储、更新检查、local-library 解析与书库）
│   ├── adapters/                   # 数据源适配器（weread、weread-search、twitter、local-book、_template）
│   ├── ui/                         # Preact UI 组件与 Hooks
│   └── styles/                     # 模块化 CSS（tokens / host-veil / layout / feed / composer / boss）
├── deploy/openhands/               # 云服务器 OpenHands Docker 自主开发部署模板
├── docs/
│   ├── ADDING_ADAPTER.md           # 新增网站数据源适配指南
│   ├── GIT_AUTOMATION.md           # 云服务器 OpenHands + GitHub 自动审查合并指南
│   └── LINEAR_CONTROL_PLANE.md     # Linear + AI 产品经理控制面板与云端单飞队列接入指南
└── tests/                          # Vitest + happy-dom 单元测试与自动化门禁测试
```

## 本地完整自检

```bash
pnpm run check
```

依次执行 TypeScript 类型检查、Biome 代码检查、Vitest DOM/组件单测、自动化门禁单测以及 WXT 生产构建。

## 更新日志

版本变更与自动更新弹窗的中文记录统一维护在 [CHANGELOG.md](CHANGELOG.md)。

## 适配新网站

详见 [docs/ADDING_ADAPTER.md](docs/ADDING_ADAPTER.md)。

## License

[MIT](LICENSE)
