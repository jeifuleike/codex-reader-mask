import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: '.',
  entrypointsDir: 'entrypoints',
  manifest: {
    name: 'Codex Reader Mask',
    version: '3.0.0',
    description:
      '将网页阅读器、搜书页与论坛信息流伪装为 Codex / ChatGPT 单栏流式对话界面，支持多网站数据源适配器扩展。',
    permissions: ['storage']
  },
  vite: () => ({
    esbuild: {
      jsx: 'automatic',
      jsxImportSource: 'preact'
    }
  })
});
