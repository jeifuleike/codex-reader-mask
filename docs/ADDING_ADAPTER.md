# 新增网站数据源适配器指南

本项目将「**Codex 对话 UI**」与「**网站文本提取**」完全解耦。所有适配器只需实现统一的 `SourceAdapter` 接口，向 UI 层推送标准文本块数组：

```js
// 标准块格式
[
  { type: 'h', text: '第一章 标题' },
  { type: 'p', text: '正文第一段……' },
  { type: 'p', text: '正文第二段……' }
]
```

## 适配器接口定义

```js
window.__CX_REGISTRY__.registerAdapter({
  id: 'my-site',                   // 必填：唯一标识
  name: '示例阅读站',               // 必填：站点名称
  match(url) { ... },              // 必填：接收 URL 对象，返回是否命中当前页
  start(emitBlocks) { ... },       // 必填：提取内容并调用 emitBlocks(blocks)
  next() { ... },                  // 必填：驱动原站翻到下一页 / 下一章
  prev() { ... },                  // 必填：驱动原站翻到上一页 / 上一章
  requestSnapshot() { ... },       // 可选：点击「新建对话」时重新推送当前页
  getTheme() { ... },              // 可选：返回 'light' | 'dark'
  observeTheme(onChange) { ... }   // 可选：原站切换深浅色时回调 onChange(theme)
});
```

## 3 步接入一个新网站

### 第 1 步：复制模板创建适配器

复制 `src/adapters/_template.js` 为 `src/adapters/<site>.js`：

- **普通 DOM 网站**（绝大多数小说站、文档站、专栏）：直接用 `document.querySelectorAll` 读取标题和段落，并用 `MutationObserver` 监听 SPA 切章。
- **Canvas 渲染网站**（类似微信读书）：在 `manifest.json` 的 `MAIN` world `content_scripts` 的 `matches` 中加入该站域名，然后在适配器里监听 `__cx_canvas_snapshot__` 事件并传入你站点的 canvas 选择器即可复用 `src/hooks/canvas-text-hook.js`。

### 第 2 步：在 `manifest.json` 注册

在 `manifest.json` 的第二个 `content_scripts` 中：
1. 将目标站点的 URL 模式加入 `matches`。
2. 在 `js` 数组中（`src/core/main.js` 之前）加入 `"src/adapters/<site>.js"`。

### 第 3 步：运行自检并刷新扩展

```bash
node tests/verify.mjs
```

确认通过后，在浏览器 `chrome://extensions/` 点击扩展刷新即可生效。
