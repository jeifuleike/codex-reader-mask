import type {
  AdapterStartHelpers,
  CardBlock,
  ChapterItem,
  ContentBlock,
  SourceAdapter,
  ThemeMode
} from '../types/adapter';

const RECENT_SEARCH_KEY = 'cx_twitter_recent_queries_v1';

const BASE_CHANNELS = [
  { title: 'Home', path: '/home' },
  { title: 'Explore', path: '/explore' },
  { title: 'Notifications', path: '/notifications' },
  { title: 'Bookmarks', path: '/i/bookmarks' }
] as const;

interface TwitterSidebarItem extends ChapterItem {
  href: string;
}

function loadRecentQueries(): string[] {
  try {
    const arr = JSON.parse(localStorage.getItem(RECENT_SEARCH_KEY) || '[]');
    return Array.isArray(arr) ? arr.slice(0, 6).map(String) : [];
  } catch {
    return [];
  }
}

function saveRecentQuery(q: string): void {
  if (!q) return;
  const list = [q, ...loadRecentQueries().filter((item) => item !== q)].slice(0, 6);
  try {
    localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage errors
  }
}

function buildSidebarItems(): TwitterSidebarItem[] {
  const url = new URL(window.location.href);
  const pathname = url.pathname;
  const query = url.searchParams.get('q') || '';
  const filter = url.searchParams.get('f') || '';
  const items: TwitterSidebarItem[] = [];

  for (const c of BASE_CHANNELS) {
    items.push({
      index: items.length,
      title: c.title,
      href: `${url.origin}${c.path}`,
      active: pathname.startsWith(c.path)
    });
  }

  if (pathname.startsWith('/search') && query) {
    items.push({
      index: items.length,
      title: `热门: ${query}`,
      href: `${url.origin}/search?q=${encodeURIComponent(query)}&src=typed_query`,
      active: !filter
    });
    items.push({
      index: items.length,
      title: `最新: ${query}`,
      href: `${url.origin}/search?q=${encodeURIComponent(query)}&src=typed_query&f=live`,
      active: filter === 'live'
    });
  }

  for (const q of loadRecentQueries()) {
    items.push({
      index: items.length,
      title: `Search: ${q}`,
      href: `${url.origin}/search?q=${encodeURIComponent(q)}&src=typed_query`,
      active: pathname.startsWith('/search') && query === q && !filter
    });
  }

  return items;
}

export function extractTweetCard(article: Element): { id: string; block: CardBlock } | null {
  const textNodes = Array.from(article.querySelectorAll('[data-testid="tweetText"]'));
  const mainText = textNodes
    .map((n) => (n.textContent || '').trim())
    .filter(Boolean)
    .join('\n\n');

  const userEl = article.querySelector('[data-testid="User-Name"]');
  const userRaw = userEl?.textContent ? userEl.textContent.replace(/\s+/g, ' ').trim() : '';
  const handleMatch = userRaw.match(/@[A-Za-z0-9_]+/);
  const handle = handleMatch ? handleMatch[0] : userRaw.slice(0, 28) || 'user';

  const timeEl = article.querySelector('time');
  const timeLabel = timeEl?.textContent?.trim() || '';

  const statusLink = article.querySelector<HTMLAnchorElement>('a[href*="/status/"]');
  const href = statusLink ? statusLink.href : '';

  const media = Array.from(
    article.querySelectorAll<HTMLImageElement>('[data-testid="tweetPhoto"] img')
  )
    .map((img) => ({ src: img.src, alt: img.alt || '' }))
    .filter((m) => m.src && !m.src.includes('profile_images'));

  if (!mainText && media.length === 0) return null;

  const id = href || `${handle}|${timeLabel}|${mainText.slice(0, 60)}`;
  return {
    id,
    block: {
      type: 'card',
      title: handle,
      meta: timeLabel || 'post',
      summary: mainText || '[仅媒体内容]',
      media: media.length > 0 ? media : undefined,
      href: href || undefined
    }
  };
}

function detectThemeFromBg(): ThemeMode {
  try {
    const bg = getComputedStyle(document.body).backgroundColor || '';
    const m = bg.match(/\d+/g);
    if (m && m.length >= 3) {
      const lum = 0.299 * Number(m[0]) + 0.587 * Number(m[1]) + 0.114 * Number(m[2]);
      return lum > 160 ? 'light' : 'dark';
    }
  } catch {
    // Fallback to dark
  }
  return 'dark';
}

export const twitterAdapter: SourceAdapter = {
  id: 'twitter',
  name: 'X / Twitter',
  mode: 'feed',
  disablePersistence: true,

  match(url: URL): boolean {
    return (
      url.hostname === 'x.com' ||
      url.hostname === 'www.x.com' ||
      url.hostname === 'twitter.com' ||
      url.hostname === 'www.twitter.com'
    );
  },

  getCurrentChapter(): string {
    const url = new URL(window.location.href);
    const q = url.searchParams.get('q');
    const f = url.searchParams.get('f');
    if (url.pathname.startsWith('/search') && q) {
      return f === 'live' ? `最新: ${q}` : `热门: ${q}`;
    }
    const found = BASE_CHANNELS.find((c) => url.pathname.startsWith(c.path));
    if (found) return found.title;
    if (url.pathname.includes('/status/')) return 'Thread Detail';
    return 'Timeline';
  },

  async getChapters(): Promise<ChapterItem[]> {
    return buildSidebarItems();
  },

  selectChapter(index: number): void {
    const items = buildSidebarItems();
    const target = items[index];
    if (target?.href) {
      window.location.href = target.href;
    }
  },

  onQuery(keyword: string): void {
    const q = String(keyword || '').trim();
    if (!q) return;
    saveRecentQuery(q);
    window.location.href = `${window.location.origin}/search?q=${encodeURIComponent(q)}&src=typed_query`;
  },

  getTheme(): ThemeMode {
    return detectThemeFromBg();
  },

  start(emitBlocks: (blocks: ContentBlock[]) => void, helpers: AdapterStartHelpers = {}): void {
    let seenIds = new Set<string>();
    let lastHref = window.location.href;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const scan = () => {
      if (window.location.href !== lastHref) {
        lastHref = window.location.href;
        seenIds = new Set();
        helpers.clearFeed?.();
      }

      const articles = Array.from(document.querySelectorAll('article[data-testid="tweet"]'));
      const freshBlocks: ContentBlock[] = [];
      for (const art of articles) {
        const parsed = extractTweetCard(art);
        if (!parsed || seenIds.has(parsed.id)) continue;
        seenIds.add(parsed.id);
        freshBlocks.push(parsed.block);
      }
      if (freshBlocks.length > 0) {
        emitBlocks(freshBlocks);
      }
    };

    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(scan, 350);
    };

    schedule();
    setTimeout(scan, 1500);

    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
  },

  requestSnapshot(): void {
    window.scrollTo({ top: 0 });
    window.location.reload();
  },

  next(): void {
    window.scrollBy({ top: Math.round(window.innerHeight * 1.6), behavior: 'auto' });
  },

  prev(): void {
    if (
      window.location.pathname.includes('/status/') ||
      window.location.pathname.startsWith('/search')
    ) {
      window.history.back();
    } else {
      window.scrollBy({ top: -Math.round(window.innerHeight * 1.2), behavior: 'auto' });
    }
  }
};
