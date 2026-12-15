import type {
  ChapterItem,
  ContentBlock,
  NativeSidebarOptions,
  SourceAdapter,
  ThemeMode
} from '../types/adapter';

const CANVAS_SELECTOR = '.wr_canvasContainer canvas, .readerChapterContent canvas';
const DOCK_STYLE_ID = 'cx-weread-dock-style';

function injectDockedCatalogStyles(): void {
  if (document.getElementById(DOCK_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = DOCK_STYLE_ID;
  style.textContent = `
    html.cx-wr-dock-visible .readerCatalog {
      display: block !important;
      position: fixed !important;
      left: var(--cx-slot-left, 0px) !important;
      right: auto !important;
      top: var(--cx-slot-top, 124px) !important;
      bottom: auto !important;
      width: var(--cx-slot-width, 260px) !important;
      height: var(--cx-slot-height, calc(100vh - 164px)) !important;
      margin: 0 !important;
      padding: 0 !important;
      transform: none !important;
      z-index: 2147483100 !important;
      background: var(--cx-bg-sidebar, #131417) !important;
      border-right: 1px solid var(--cx-border, rgba(255,255,255,0.08)) !important;
      border-radius: 0 !important;
      box-shadow: none !important;
      overflow: hidden !important;
    }

    html.cx-wr-dock-visible .readerCatalog > :not(.readerCatalog_list_scroll_area),
    html.cx-wr-dock-visible .readerCatalog_list_item_meta,
    html.cx-wr-dock-visible .readerCatalog_list_item_bookmark,
    html.cx-wr-dock-visible .readerCatalog .ps__rail-x,
    html.cx-wr-dock-visible .readerCatalog .ps__rail-y,
    html.cx-wr-dock-visible .readerCatalog .ps__thumb-x,
    html.cx-wr-dock-visible .readerCatalog .ps__thumb-y,
    html.cx-wr-dock-visible .wr_mask_Show {
      display: none !important;
    }

    html.cx-wr-dock-visible .readerCatalog_list_scroll_area {
      height: 100% !important;
      max-height: 100% !important;
      overflow-y: auto !important;
      padding: 6px 10px 12px !important;
      box-sizing: border-box !important;
      scrollbar-width: thin !important;
      scrollbar-color: var(--cx-scroll-thumb, rgba(255,255,255,0.14)) transparent !important;
    }

    html.cx-wr-dock-visible .readerCatalog_list_scroll_area::-webkit-scrollbar {
      width: 6px !important;
    }
    html.cx-wr-dock-visible .readerCatalog_list_scroll_area::-webkit-scrollbar-track {
      background: transparent !important;
    }
    html.cx-wr-dock-visible .readerCatalog_list_scroll_area::-webkit-scrollbar-thumb {
      background: var(--cx-scroll-thumb, rgba(255,255,255,0.14)) !important;
      border-radius: 999px !important;
    }

    html.cx-wr-dock-visible .readerCatalog_list {
      padding: 0 !important;
      margin: 0 !important;
      list-style: none !important;
    }

    html.cx-wr-dock-visible .readerCatalog_list_item {
      padding: 0 !important;
      margin: 2px 0 !important;
      border: none !important;
      border-radius: 8px !important;
      background: transparent !important;
      cursor: pointer !important;
      transition: background 0.15s ease !important;
    }

    html.cx-wr-dock-visible .readerCatalog_list_item:hover {
      background: var(--cx-bg-hover, rgba(255,255,255,0.06)) !important;
    }

    html.cx-wr-dock-visible .readerCatalog_list_item_selected {
      background: var(--cx-bg-active, rgba(255,255,255,0.1)) !important;
    }

    html.cx-wr-dock-visible .readerCatalog_list_item_inner {
      padding: 8px 10px !important;
      height: auto !important;
      line-height: 1.4 !important;
      border: none !important;
      background: transparent !important;
    }

    html.cx-wr-dock-visible .readerCatalog_list_item_title_text {
      font-family: var(--cx-font-sans) !important;
      font-size: 13px !important;
      font-weight: 400 !important;
      color: var(--cx-text, #e8e9ec) !important;
      white-space: nowrap !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
      display: block !important;
    }

    html.cx-wr-dock-visible .readerCatalog_list_item_selected .readerCatalog_list_item_title_text {
      font-weight: 600 !important;
      color: var(--cx-text, #e8e9ec) !important;
    }

    /* Non-invasive chapter title masking via CSS ::before so Vue's DOM text nodes stay untouched */
    html.cx-wr-dock-visible.cx-wr-mask-titles .readerCatalog_list_item_title_text {
      font-size: 0 !important;
      color: transparent !important;
    }

    html.cx-wr-dock-visible.cx-wr-mask-titles .readerCatalog_list_item_title_text::before {
      content: attr(data-cx-mask);
      font-size: 13px !important;
      color: var(--cx-text, #e8e9ec) !important;
      display: block !important;
      white-space: nowrap !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
    }
  `;
  document.head.appendChild(style);
}

function applyMaskAttributes(getDisguisedTitle: (index: number) => string): void {
  const items = document.querySelectorAll('.readerCatalog_list .readerCatalog_list_item');
  items.forEach((li, idx) => {
    const titleEl = li.querySelector('.readerCatalog_list_item_title_text');
    if (titleEl && !titleEl.getAttribute('data-cx-mask')) {
      titleEl.setAttribute('data-cx-mask', getDisguisedTitle(idx));
    }
  });
}

function getCatalogItems(): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>('.readerCatalog_list .readerCatalog_list_item')
  );
}

function readCatalogItemTitle(item: Element): string {
  return item.querySelector('.readerCatalog_list_item_title_text')?.textContent?.trim() || '';
}

export const wereadAdapter: SourceAdapter = {
  id: 'weread',
  name: '微信读书 (WeRead)',
  mode: 'reader',

  match(url: URL): boolean {
    return url.hostname === 'weread.qq.com' && url.pathname.startsWith('/web/reader/');
  },

  getBookId(): string {
    const seg = window.location.pathname.replace(/^\/web\/reader\//, '').split('/')[0] || 'default';
    return `weread:${seg.split('k')[0]}`;
  },

  getCurrentChapter(): string {
    const topChapter = document.querySelector('.readerTopBar_title_chapter');
    if (topChapter?.textContent?.trim()) {
      return topChapter.textContent.trim();
    }
    const selected = document.querySelector(
      '.readerCatalog_list_item_selected .readerCatalog_list_item_title_text'
    );
    return selected?.textContent?.trim() || '';
  },

  getPageInfo(): string {
    const pageNumEl = document.querySelector(
      '.renderTargetPageInfo_footer_pageNum, .readerFooter_progress, .readerCatalog_list_item_selected .readerCatalog_list_item_meta_progress'
    );
    return pageNumEl?.textContent ? pageNumEl.textContent.replace(/\s+/g, ' ').trim() : '';
  },

  getChapters(): ChapterItem[] {
    return getCatalogItems().map((item, index) => ({
      index,
      title: readCatalogItemTitle(item) || `第 ${index + 1} 章`,
      active: item.classList.contains('readerCatalog_list_item_selected')
    }));
  },

  selectChapter(index: number): void {
    const item = getCatalogItems()[index];
    if (!item) return;
    const clickTarget = item.querySelector<HTMLElement>('.readerCatalog_list_item_inner') ?? item;
    clickTarget.click();
  },

  mountNativeChapterSidebar({
    slotEl,
    isMasked,
    getDisguisedTitle,
    onChapterWillChange
  }: NativeSidebarOptions): boolean {
    const catalogList = document.querySelector('.readerCatalog_list');
    if (!catalogList) return false;

    injectDockedCatalogStyles();

    const syncSlotRect = () => {
      if (!slotEl) return;
      const rect = slotEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const root = document.documentElement.style;
      root.setProperty('--cx-slot-left', `${Math.round(rect.left)}px`);
      root.setProperty('--cx-slot-top', `${Math.round(rect.top)}px`);
      root.setProperty('--cx-slot-width', `${Math.round(rect.width)}px`);
      root.setProperty('--cx-slot-height', `${Math.round(rect.height)}px`);
    };

    syncSlotRect();
    if (slotEl && typeof ResizeObserver === 'function') {
      new ResizeObserver(syncSlotRect).observe(slotEl);
    }
    window.addEventListener('resize', syncSlotRect);

    document.documentElement.classList.add('cx-wr-dock-visible');
    document.documentElement.classList.toggle('cx-wr-mask-titles', Boolean(isMasked));

    applyMaskAttributes(getDisguisedTitle);

    const observer = new MutationObserver(() => applyMaskAttributes(getDisguisedTitle));
    observer.observe(catalogList, { childList: true, subtree: true });

    const scrollArea = document.querySelector<HTMLElement>('.readerCatalog_list_scroll_area');
    let lockedScrollTop = 0;
    let lockScrollUntil = 0;

    if (scrollArea) {
      scrollArea.addEventListener('scroll', () => {
        if (Date.now() < lockScrollUntil && Math.abs(scrollArea.scrollTop - lockedScrollTop) > 2) {
          scrollArea.scrollTop = lockedScrollTop;
        }
      });
      const releaseLock = () => {
        lockScrollUntil = 0;
      };
      scrollArea.addEventListener('wheel', releaseLock, { passive: true });
      scrollArea.addEventListener('pointerdown', releaseLock, { passive: true });
    }

    catalogList.addEventListener(
      'click',
      (e) => {
        const target = e.target as Element | null;
        const li = target?.closest?.('.readerCatalog_list_item');
        if (!li) return;
        const items = Array.from(catalogList.querySelectorAll('.readerCatalog_list_item'));
        const idx = items.indexOf(li);
        const titleEl = li.querySelector('.readerCatalog_list_item_title_text');
        const realTitle = titleEl?.textContent?.trim() || '';
        const isCurrent = li.classList.contains('readerCatalog_list_item_selected');

        if (scrollArea) {
          lockedScrollTop = scrollArea.scrollTop;
          lockScrollUntil = Date.now() + 2000;
        }

        if (!isCurrent) {
          window.dispatchEvent(new Event('__cx_clear_canvas_cache__'));
        }
        if (realTitle) {
          onChapterWillChange(realTitle, idx, isCurrent);
        }
      },
      true
    );

    setTimeout(() => {
      const selected = catalogList.querySelector<HTMLElement>('.readerCatalog_list_item_selected');
      if (selected && scrollArea) {
        scrollArea.scrollTop = Math.max(
          0,
          selected.offsetTop - Math.round(scrollArea.clientHeight / 2)
        );
      }
    }, 200);

    return true;
  },

  setNativeChapterMask(isMasked: boolean): void {
    document.documentElement.classList.toggle('cx-wr-mask-titles', Boolean(isMasked));
  },

  setNativeChapterVisible(visible: boolean): void {
    document.documentElement.classList.toggle('cx-wr-dock-visible', Boolean(visible));
  },

  getTheme(): ThemeMode {
    return document.body.classList.contains('wr_whiteTheme') ? 'light' : 'dark';
  },

  observeTheme(onChange: (theme: ThemeMode) => void): void {
    const observer = new MutationObserver(() => {
      onChange(this.getTheme?.() || 'dark');
    });
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  },

  start(emitBlocks: (blocks: ContentBlock[]) => void): void {
    window.addEventListener('__cx_canvas_snapshot__', (e: Event) => {
      const detail = (e as CustomEvent<{ blocks?: ContentBlock[] }>).detail;
      if (Array.isArray(detail?.blocks) && detail.blocks.length > 0) {
        emitBlocks(detail.blocks);
      }
    });

    this.requestSnapshot?.();
    setTimeout(() => this.requestSnapshot?.(), 1000);
  },

  requestSnapshot(): void {
    window.dispatchEvent(
      new CustomEvent('__cx_request_canvas_snapshot__', {
        detail: { selector: CANVAS_SELECTOR }
      })
    );
  },

  next(): void {
    document.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowRight',
        code: 'ArrowRight',
        keyCode: 39,
        which: 39,
        bubbles: true,
        cancelable: true
      })
    );
    setTimeout(() => this.requestSnapshot?.(), 650);
  },

  prev(): void {
    document.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowLeft',
        code: 'ArrowLeft',
        keyCode: 37,
        which: 37,
        bubbles: true,
        cancelable: true
      })
    );
    setTimeout(() => this.requestSnapshot?.(), 650);
  }
};
