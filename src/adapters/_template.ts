import type { ContentBlock, SourceAdapter } from '../types/adapter';

/**
 * 新网站数据源适配器模板：
 * 1. 复制本文件为 src/adapters/<site>.ts 并实现下方接口；
 * 2. 在 src/adapters/index.ts 注册该适配器；
 * 3. 在 entrypoints/veil.content.ts 与 entrypoints/reader.content.tsx 的 matches 加入目标域名；
 * 4. 在 tests/adapter-registry.test.ts 补充路由单元测试并运行 pnpm run check。
 */
export const exampleSiteAdapter: SourceAdapter = {
  id: 'example-site',
  name: '示例阅读站',
  mode: 'reader',

  match(url: URL): boolean {
    return url.hostname === 'example.com' && url.pathname.startsWith('/read/');
  },

  getTheme(): 'light' | 'dark' {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  },

  start(emitBlocks: (blocks: ContentBlock[]) => void): void {
    const extract = () => {
      const blocks: ContentBlock[] = [];
      const title = document.querySelector('h1.chapter-title')?.textContent?.trim();
      if (title) blocks.push({ type: 'h', text: title });

      for (const p of document.querySelectorAll('.article-content p')) {
        const text = p.textContent?.trim();
        if (text) blocks.push({ type: 'p', text });
      }

      if (blocks.length > 0) emitBlocks(blocks);
    };

    extract();
    const observer = new MutationObserver(extract);
    observer.observe(document.body, { childList: true, subtree: true });
  },

  next(): void {
    document.querySelector<HTMLElement>('a.next-chapter')?.click();
  },

  prev(): void {
    document.querySelector<HTMLElement>('a.prev-chapter')?.click();
  }
};
