import { describe, expect, it } from 'vitest';
import { registerBuiltinAdapters } from '../src/adapters';
import { extractTweetCard } from '../src/adapters/twitter';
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
