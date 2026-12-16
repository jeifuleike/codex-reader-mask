import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: '.',
  entrypointsDir: 'entrypoints',
  manifest: {
    name: 'Codex Reader Mask',
    version: '3.3.0',
    description:
      '将网页阅读器、搜书页与论坛信息流伪装为 Codex / ChatGPT 单栏流式对话界面，支持多网站数据源适配器扩展。',
    permissions: ['storage'],
    commands: {
      'boss-toggle': {
        suggested_key: {
          default: 'Alt+Q'
        },
        description: '老板键：跳转指定页面 / 跳回原阅读页'
      }
    }
  },
  vite: () => ({
    esbuild: {
      jsx: 'automatic',
      jsxImportSource: 'preact'
    }
  })
});
