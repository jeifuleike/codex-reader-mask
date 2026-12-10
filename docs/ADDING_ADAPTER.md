# 新增网站数据源适配器指南

本项目将「**Preact Codex 对话 UI**」与「**网站文本提取**」完全解耦。所有适配器只需实现 TypeScript 接口 `SourceAdapter`（定义在 `src/types/adapter.ts`），向 UI 层推送标准 `ContentBlock[]` 数组即可：

```ts
// 文本块或卡片块
const blocks: ContentBlock[] = [
  { type: 'h', text: '第一章 标题' },
  { type: 'p', text: '正文第一段……' },
  { type: 'card', title: '条目标题', meta: '作者', summary: '摘要内容', href: 'https://...' }
];
```

## 4 步接入一个新网站

### 第 1 步：复制模板创建强类型适配器

复制 `src/adapters/_template.ts` 为 `src/adapters/<site>.ts`，实现 `SourceAdapter` 接口：

- **普通 DOM 网站**（小说站、文档站、专栏、论坛）：用 `document.querySelectorAll` 提取内容，并配合 `MutationObserver` 监听 SPA 切章。
- **Canvas 渲染网站**（类似微信读书）：在 `entrypoints/canvas-hook.content.ts` 的 `matches` 中加入该站域名，并在适配器中监听 `__cx_canvas_snapshot__` 事件即可复用 `reconstructCanvasBlocks` 提取器。

### 第 2 步：注册内置适配器

在 `src/adapters/index.ts` 中导入新适配器并加入 `BUILTIN_ADAPTERS` 数组。

### 第 3 步：声明站点匹配规则

在以下两个 WXT 入口文件的 `matches` 数组中加入目标站点匹配规则（注意：修改 `entrypoints/*.content.*` 属于高危权限变更，PR 合入时需人工确认）：
- `entrypoints/veil.content.ts`（`document_start` 反闪烁遮罩）
- `entrypoints/reader.content.tsx`（`document_idle` 主 UI 挂载）

### 第 4 步：补充单测并验证构建

1. 在 `tests/adapter-registry.test.ts` 中补充新站点的路由匹配与内容提取断言。
2. 运行完整验证：

```bash
pnpm run check
```

确认通过后，在 `chrome://extensions/` 点击刷新已加载的 `.output/chrome-mv3` 扩展即可生效。
