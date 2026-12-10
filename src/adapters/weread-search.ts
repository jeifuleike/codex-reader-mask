import type {
  CardBlock,
  ChapterItem,
  ContentBlock,
  SourceAdapter,
  ThemeMode
} from '../types/adapter';

const RECENT_KEY = 'cx_weread_recent_queries_v1';

interface SidebarRouteItem extends ChapterItem {
  url: string;
}

function loadRecentQueries(): string[] {
  try {
    const arr = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(arr) ? arr.slice(0, 8).map(String) : [];
  } catch {
    return [];
  }
}

function saveRecentQuery(q: string): void {
  if (!q) return;
  const list = [q, ...loadRecentQueries().filter((item) => item !== q)].slice(0, 8);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage errors
  }
}

function extractBookCards(): CardBlock[] {
  const cards: CardBlock[] = [];
  const seen = new Set<string>();

  const itemSelectors = [
    '.search_result_global_item',
    '.shelf_list .shelfBook',
    '.wr_bookList_item',
    '.bookList_item',
    'a[href*="/web/reader/"]',
    'a[href*="/web/bookDetail/"]'
  ];

  const nodes = document.querySelectorAll(itemSelectors.join(','));
  for (const node of nodes) {
    const linkEl = node.matches('a[href]')
      ? (node as HTMLAnchorElement)
      : node.querySelector<HTMLAnchorElement>(
          'a[href*="/web/reader/"], a[href*="/web/bookDetail/"], a[href]'
        );
    const href = linkEl ? linkEl.href : '';

    const titleEl = node.querySelector(
      '.search_result_global_bookTitle, .wr_bookList_item_title, .shelfBook_title, .bookTitle, .title'
    );
    const authorEl = node.querySelector(
      '.search_result_global_bookAuthor, .wr_bookList_item_author, .author'
    );
    const descEl = node.querySelector(
      '.search_result_global_bookDesc, .wr_bookList_item_desc, .desc, .intro'
    );

    const title = (titleEl ? titleEl.textContent : node.textContent || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!title || title.length > 80) continue;

    const key = `${title}|${href}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const author = authorEl?.textContent ? authorEl.textContent.replace(/\s+/g, ' ').trim() : '';
    const desc = descEl?.textContent ? descEl.textContent.replace(/\s+/g, ' ').trim() : '';

    cards.push({
      type: 'card',
      title,
      meta: author || 'WeRead',
      summary: desc || (href.includes('/web/reader/') ? '点击直接进入阅读' : '点击查看书籍详情'),
      href: href || undefined,
      onClick: !href
        ? () => {
            const clickable = (node.querySelector('a, button') || node) as HTMLElement;
            clickable.click();
          }
        : undefined
    });
  }

  return cards.slice(0, 30);
}

function buildSidebarItems(): SidebarRouteItem[] {
  const pathname = window.location.pathname;
  const base: SidebarRouteItem[] = [
    {
      index: 0,
      title: '我的书架',
      url: 'https://weread.qq.com/web/shelf',
      active: pathname.startsWith('/web/shelf')
    },
    {
      index: 1,
      title: '书城首页',
      url: 'https://weread.qq.com/',
      active: pathname === '/'
    },
    {
      index: 2,
      title: '搜书检索',
      url: 'https://weread.qq.com/web/search/books',
      active: pathname.startsWith('/web/search')
    }
  ];
  const recent: SidebarRouteItem[] = loadRecentQueries().map((q, i) => ({
    index: base.length + i,
    title: `搜索: ${q}`,
    url: `https://weread.qq.com/web/search/books?keyword=${encodeURIComponent(q)}`,
    active: decodeURIComponent(window.location.search).includes(q)
  }));
  return [...base, ...recent];
}

export const wereadSearchAdapter: SourceAdapter = {
  id: 'weread-search',
  name: '微信读书 · 搜索与书架',
  mode: 'search',
  disablePersistence: true,

  match(url: URL): boolean {
    return url.hostname === 'weread.qq.com' && !url.pathname.startsWith('/web/reader/');
  },

  getCurrentChapter(): string {
    const q = new URLSearchParams(window.location.search).get('keyword');
    if (q) return `搜索: ${q}`;
    if (window.location.pathname.startsWith('/web/shelf')) return '我的书架';
    return '书城首页';
  },

  async getChapters(): Promise<ChapterItem[]> {
    return buildSidebarItems();
  },

  selectChapter(index: number): void {
    const items = buildSidebarItems();
    const target = items[index];
    if (target?.url) {
      window.location.href = target.url;
    }
  },

  onQuery(keyword: string): void {
    saveRecentQuery(keyword);
    window.location.href = `https://weread.qq.com/web/search/books?keyword=${encodeURIComponent(keyword)}`;
  },

  getTheme(): ThemeMode {
    return document.body.classList.contains('wr_whiteTheme') ? 'light' : 'dark';
  },

  start(emitBlocks: (blocks: ContentBlock[]) => void): void {
    let lastSig = '';
    let timer: ReturnType<typeof setTimeout> | null = null;

    const emit = () => {
      const cards = extractBookCards();
      if (cards.length === 0) return;
      const sig = cards.map((c) => c.title).join('|');
      if (sig === lastSig) return;
      lastSig = sig;
      const heading = this.getCurrentChapter?.() || '搜书';
      emitBlocks([{ type: 'h', text: `${heading}（共 ${cards.length} 条）` }, ...cards]);
    };

    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(emit, 350);
    };

    schedule();
    setTimeout(emit, 1200);

    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
  },

  requestSnapshot(): void {
    window.location.reload();
  },

  next(): void {
    window.scrollBy({ top: Math.round(window.innerHeight * 1.2), behavior: 'smooth' });
  },

  prev(): void {
    window.history.back();
  }
};
