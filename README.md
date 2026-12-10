# Codex Reader Mask

将网页阅读器伪装为 **Codex / ChatGPT 单栏流式对话界面** 的 Chrome Manifest V3 浏览器扩展。零第三方依赖、无需打包构建，克隆即可直接加载。

## 核心特性

- **全新单栏对话渲染**：不再魔改原站易碎排版，提取正文后在独立的 Codex 单栏界面中以打字机流式效果呈现。
- **保留原站阅读进度**：翻页与下一章通过驱动底层原站实现，自动同步云端阅读进度。
- **多数据源适配器架构**：UI 渲染层与网站提取层完全解耦，新增任意阅读网站只需 1 个适配器文件 + `manifest.json` 2 行配置。
- **深浅色主题同步 & 极简细滚动条**：自动跟随原站主题切换 CSS 变量。
- **内置老板键与一键还原**：
  - `Alt + Q`：全屏展示高并发重试代码问答遮罩，再按关闭。
  - `Alt + D`：临时隐藏外壳，完整恢复原站页面（用于看目录、划线或调设置）。
  - 输入框按 `Enter` / 点击 `↓ 继续生成下文`：打字机生成中会先立刻补全当前段；已补全时平滑向下滚动，滚到底自动加载下一段。

## 项目架构

```text
.
├── manifest.json                   # MV3 扩展清单
├── src/
│   ├── core/
│   │   ├── adapter-registry.js     # 数据源适配器注册与 URL 路由
│   │   ├── chat-ui.js              # 站点无关的 Codex UI、打字机引擎、老板键
│   │   ├── main.js                 # 入口引导：匹配适配器并挂载 UI
│   │   └── styles.css              # 全局主题变量、细滚动条与布局样式
│   ├── hooks/
│   │   └── canvas-text-hook.js     # 可复用 MAIN-world Canvas fillText 文本提取器
│   └── adapters/
│       ├── weread.js               # 微信读书 (weread.qq.com) 适配器
│       └── _template.js            # 新网站适配器最小模板
├── docs/
│   └── ADDING_ADAPTER.md           # 新增网站数据源适配指南
└── tests/
    └── verify.mjs                  # 零依赖 Node 自检脚本
```

## 快速安装

1. 克隆或下载本仓库到本地。
2. 打开 Chrome / Edge / ego 浏览器的 `chrome://extensions/`。
3. 开启右上角 **开发者模式**。
4. 点击 **加载已解压的扩展程序**，选择本仓库根目录即可。

## 已支持站点

| 站点 | 场景模式 | 匹配规则 | 适配器 |
| --- | --- | --- | --- |
| 微信读书阅读页 | `reader`（沉浸阅读） | `https://weread.qq.com/web/reader/*` | `src/adapters/weread.js` |
| 微信读书搜书 & 书架 | `search`（搜书选书） | `https://weread.qq.com/*`（非阅读页） | `src/adapters/weread-search.js` |
| X / Twitter | `feed`（论坛信息流） | `https://x.com/*`, `https://twitter.com/*` | `src/adapters/twitter.js` |

## 适配新网站

只需复制 `src/adapters/_template.js` 并实现 `match`、`start`、`next`、`prev` 即可，详见 [docs/ADDING_ADAPTER.md](docs/ADDING_ADAPTER.md)。

## 本地自检

```bash
node tests/verify.mjs
```

## License

[MIT](LICENSE)
