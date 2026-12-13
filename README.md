# Codex Reader Mask

将网页阅读器、搜书页与论坛信息流伪装为 **Codex / ChatGPT 单栏流式对话界面** 的 Chrome Manifest V3 浏览器扩展。基于 **WXT + TypeScript + Preact + Vitest + Biome** 构建，核心引擎与站点适配器完全解耦。

## 核心特性

- **全新单栏对话渲染**：提取正文后在独立的 Codex 单栏界面中以打字机流式效果呈现，组件化 Preact 实现。
- **保留原站阅读进度**：翻页与下一章通过驱动底层原站实现，自动同步云端阅读进度。
- **扩展 Popup 实时控制**：点击浏览器扩展图标即可实时开关伪装外壳、切换章节标题伪装、调节流式打字机速度（通过 `chrome.storage.local` 跨标签页同步）。
- **多数据源强类型适配器架构**：基于 TypeScript `SourceAdapter` 接口解耦 UI 与站点提取层。
- **深浅色主题同步 & 极简细滚动条**：自动跟随原站主题切换 CSS 变量，支持 `document_start` 反闪烁遮罩。
- **内置老板键与一键还原**：
  - `Alt + Q`：全屏展示高并发重试代码问答遮罩，再按关闭。
  - `Alt + D`：临时隐藏外壳，完整恢复原站页面（用于看目录、划线或调设置）。
  - 输入框按 `Enter` / 点击 `↓ 继续生成下文`：打字机生成中会先立刻补全当前段；已补全时平滑向下滚动，滚到底自动加载下一段。

## 项目架构

```text
.
├── wxt.config.ts                   # WXT MV3 清单与 Vite/Preact 构建配置
├── entrypoints/
│   ├── canvas-hook.content.ts      # MAIN-world Canvas fillText 文本提取器
│   ├── veil.content.ts             # document_start 主题变量与反闪烁遮罩
│   ├── reader.content.tsx          # document_idle 入口：匹配适配器并挂载 Preact UI
│   └── popup/                      # 扩展右上角 Popup 实时设置面板
├── src/
│   ├── types/adapter.ts            # SourceAdapter / ContentBlock 等强类型契约
│   ├── config/disguise.ts          # 伪装标题、图标、老板键代码模板配置
│   ├── core/                       # 纯逻辑引擎（注册中心、Canvas 重建、分页、存储、标题伪装）
│   ├── adapters/                   # 站点适配器（weread、weread-search、twitter、_template）
│   ├── ui/                         # Preact UI 组件与 useTypewriter Hook
│   └── styles/                     # 模块化 CSS（tokens / host-veil / layout / feed / composer / boss）
├── deploy/openhands/               # 云服务器 OpenHands Docker 自主开发部署模板
├── docs/
│   ├── ADDING_ADAPTER.md           # 新增网站数据源适配指南
│   ├── GIT_AUTOMATION.md           # 云服务器 OpenHands + GitHub 自动审查合并指南
│   └── LINEAR_CONTROL_PLANE.md     # Linear + AI 产品经理控制面板与云端单飞队列接入指南
└── tests/                          # Vitest + happy-dom 单元测试与自动化门禁测试
```

## 开发与加载安装

```bash
# 1. 安装依赖（Node >= 20 / 22 + pnpm）
pnpm install

# 2. 构建 Chrome MV3 产物
pnpm run build

# 3. 打包可分发 zip（可选）
pnpm run zip
```

加载到浏览器：
1. 打开 Chrome / Edge 的 `chrome://extensions/`。
2. 开启右上角 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择构建生成的 `.output/chrome-mv3` 目录即可。

日常开发热更新模式：
```bash
pnpm run dev
```

## 已支持站点

| 站点 | 场景模式 | 匹配规则 | 适配器 |
| --- | --- | --- | --- |
| 微信读书阅读页 | `reader`（沉浸阅读） | `https://weread.qq.com/web/reader/*` | `src/adapters/weread.ts` |
| 微信读书搜书 & 书架 | `search`（搜书选书） | `https://weread.qq.com/*`（非阅读页） | `src/adapters/weread-search.ts` |
| X / Twitter | `feed`（论坛信息流） | `https://x.com/*`, `https://twitter.com/*` | `src/adapters/twitter.ts` |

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
