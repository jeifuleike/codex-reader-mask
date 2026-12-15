import { describe, expect, it, vi } from 'vitest';
import { registerBuiltinAdapters } from '../src/adapters';
import { extractTweetCard } from '../src/adapters/twitter';
import { wereadAdapter } from '../src/adapters/weread';
import { AdapterRegistry } from '../src/core/adapter-registry';
import type { SourceAdapter } from '../src/types/adapter';

describe('AdapterRegistry & built-in adapters', () => {
  it('routes built-in URLs to the expected adapters', () => {
    const registry = registerBuiltinAdapters(new AdapterRegistry());
    expect(registry.listAdapters()).toHaveLength(3);

    const wereadReader = registry.resolveAdapter('https://weread.qq.com/web/reader/abc123kdef456');
    expect(wereadReader?.id).toBe('weread');
    expect(wereadReader?.mode).toBe('reader');
    expect(typeof wereadReader?.mountNativeChapterSidebar).toBe('function');
    expect(typeof wereadReader?.setNativeChapterMask).toBe('function');

    const wereadSearch = registry.resolveAdapter(
      'https://weread.qq.com/web/search/books?keyword=test'
    );
    expect(wereadSearch?.id).toBe('weread-search');
    expect(wereadSearch?.mode).toBe('search');
    expect(typeof wereadSearch?.onQuery).toBe('function');

    const wereadShelf = registry.resolveAdapter('https://weread.qq.com/web/shelf');
    expect(wereadShelf?.id).toBe('weread-search');

    const twitterFeed = registry.resolveAdapter('https://x.com/home');
    expect(twitterFeed?.id).toBe('twitter');
    expect(twitterFeed?.mode).toBe('feed');
    expect(typeof twitterFeed?.onQuery).toBe('function');

    const unmatched = registry.resolveAdapter('https://example.org/unknown');
    expect(unmatched).toBeNull();
  });

  it('rejects invalid adapters and prevents duplicate registrations', () => {
    const registry = new AdapterRegistry();
    expect(() => registry.registerAdapter({ id: 'broken' } as unknown as SourceAdapter)).toThrow(
      /Invalid adapter/
    );

    registerBuiltinAdapters(registry);
    registerBuiltinAdapters(registry);
    expect(registry.listAdapters()).toHaveLength(3);
  });

  it('exposes WeRead native catalog chapters and routes selection through catalog clicks', () => {
    const list = document.createElement('div');
    list.className = 'readerCatalog_list';
    const makeItem = (title: string, selected: boolean) => {
      const li = document.createElement('div');
      li.className = selected
        ? 'readerCatalog_list_item readerCatalog_list_item_selected'
        : 'readerCatalog_list_item';
      const inner = document.createElement('div');
      inner.className = 'readerCatalog_list_item_inner';
      const text = document.createElement('span');
      text.className = 'readerCatalog_list_item_title_text';
      text.textContent = title;
      inner.appendChild(text);
      li.appendChild(inner);
      list.appendChild(li);
    };
    makeItem('第一章', true);
    makeItem('第二章', false);
    document.body.appendChild(list);

    const onChapterWillChange = vi.fn();
    const clearCanvasCache = vi.fn();
    window.addEventListener('__cx_clear_canvas_cache__', clearCanvasCache);
    try {
      expect(wereadAdapter.getChapters?.()).toEqual([
        { index: 0, title: '第一章', active: true },
        { index: 1, title: '第二章', active: false }
      ]);

      const mounted = wereadAdapter.mountNativeChapterSidebar?.({
        slotEl: null,
        isMasked: false,
        getDisguisedTitle: (index) => `会话 ${index}`,
        onChapterWillChange
      });
      expect(mounted).toBe(true);

      wereadAdapter.selectChapter?.(1);
      expect(onChapterWillChange).toHaveBeenCalledWith('第二章', 1, false);
      expect(clearCanvasCache).toHaveBeenCalledTimes(1);

      wereadAdapter.selectChapter?.(0);
      expect(onChapterWillChange).toHaveBeenLastCalledWith('第一章', 0, true);
      expect(clearCanvasCache).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('__cx_clear_canvas_cache__', clearCanvasCache);
      list.remove();
      document.getElementById('cx-weread-dock-style')?.remove();
      document.documentElement.classList.remove('cx-wr-dock-visible', 'cx-wr-mask-titles');
    }
  });

  it('extracts tweet cards with handle, timestamp, text, and non-avatar media', () => {
    const article = document.createElement('article');
    article.innerHTML = `
      <div data-testid="User-Name">Alice @alice_dev</div>
      <a href="https://x.com/alice_dev/status/12345"><time>2h</time></a>
      <div data-testid="tweetText">Hello Codex Reader!</div>
      <div data-testid="tweetPhoto">
        <img src="https://pbs.twimg.com/media/photo1.jpg" alt="demo" />
        <img src="https://pbs.twimg.com/profile_images/avatar.jpg" alt="avatar" />
      </div>
    `;

    const parsed = extractTweetCard(article);
    expect(parsed).not.toBeNull();
    expect(parsed?.block.title).toBe('@alice_dev');
    expect(parsed?.block.meta).toBe('2h');
    expect(parsed?.block.summary).toBe('Hello Codex Reader!');
    expect(parsed?.block.media).toEqual([
      { src: 'https://pbs.twimg.com/media/photo1.jpg', alt: 'demo' }
    ]);
  });
});
