(() => {
  'use strict';

  const registry = window.__CX_REGISTRY__;
  if (!registry) return;

  const CANVAS_SELECTOR = '.wr_canvasContainer canvas, .readerChapterContent canvas';

  function scrapeCatalogFromDom() {
    const items = Array.from(
      document.querySelectorAll('.readerCatalog_list .chapterItem, .readerCatalog_list li')
    );
    return items
      .map((el, index) => {
        const textEl = el.querySelector('.chapterItem_text') || el;
        const title = (textEl.textContent || '').trim();
        const active =
          el.classList.contains('chapterItem_current') ||
          el.classList.contains('readerCatalog_list_item_selected') ||
          Boolean(el.querySelector('.chapterItem_current, .chapterItem_link_current'));
        return { index, title, active };
      })
      .filter((c) => c.title.length > 0);
  }

  function clickCatalogButton() {
    const btn = document.querySelector('.readerControls_item.catalog');
    if (btn) btn.click();
    return Boolean(btn);
  }

  registry.registerAdapter({
    id: 'weread',
    name: '微信读书 (WeRead)',

    match(url) {
      return url.hostname === 'weread.qq.com' && url.pathname.startsWith('/web/reader/');
    },

    getBookId() {
      // /web/reader/<bookId>k<chapterId> -> extract bookId prefix before 'k' when present
      const seg = window.location.pathname.replace(/^\/web\/reader\//, '').split('/')[0] || 'default';
      return 'weread:' + seg.split('k')[0];
    },

    getCurrentChapter() {
      const el = document.querySelector(
        '.readerTopBar_title_chapter, .readerChapterContent_header, .chapterItem_current .chapterItem_text'
      );
      return el ? el.textContent.trim() : '';
    },

    getChapters() {
      return new Promise((resolve) => {
        const existing = scrapeCatalogFromDom();
        if (existing.length > 0) {
          resolve(existing);
          return;
        }

        // Briefly open WeRead's hidden catalog panel to populate chapters, then close it
        if (!clickCatalogButton()) {
          resolve([]);
          return;
        }

        setTimeout(() => {
          const chapters = scrapeCatalogFromDom();
          // Close the catalog drawer underneath so native WeRead stays clean
          const mask = document.querySelector('.readerCatalog_mask, .wr_mask');
          if (mask) mask.click();
          else clickCatalogButton();
          resolve(chapters);
        }, 320);
      });
    },

    selectChapter(index) {
      const tryClick = () => {
        const items = Array.from(
          document.querySelectorAll('.readerCatalog_list .chapterItem, .readerCatalog_list li')
        );
        const target = items[index];
        if (!target) return false;
        const clickable = target.querySelector('.chapterItem_link, a, button') || target;
        clickable.click();
        return true;
      };

      if (tryClick()) return;
      if (clickCatalogButton()) {
        setTimeout(() => {
          tryClick();
        }, 280);
      }
    },

    getTheme() {
      return document.body.classList.contains('wr_whiteTheme') ? 'light' : 'dark';
    },

    observeTheme(onChange) {
      const observer = new MutationObserver(() => {
        onChange(this.getTheme());
      });
      observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    },

    start(emitBlocks) {
      window.addEventListener('__cx_canvas_snapshot__', (e) => {
        const blocks = e?.detail?.blocks;
        if (Array.isArray(blocks) && blocks.length > 0) {
          emitBlocks(blocks);
        }
      });

      this.requestSnapshot();
      setTimeout(() => this.requestSnapshot(), 1000);
    },

    requestSnapshot() {
      window.dispatchEvent(
        new CustomEvent('__cx_request_canvas_snapshot__', {
          detail: { selector: CANVAS_SELECTOR }
        })
      );
    },

    next() {
      const nextPager = document.querySelector('.renderTarget_pager_button_right');
      if (nextPager) {
        nextPager.click();
        return;
      }
      const nextChapter = document.querySelector('.readerFooter_button');
      if (nextChapter) {
        nextChapter.click();
        return;
      }
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39, bubbles: true })
      );
    },

    prev() {
      const prevBtn = document.querySelector('.renderTarget_pager_button:not(.renderTarget_pager_button_right)');
      if (prevBtn) {
        prevBtn.click();
        return;
      }
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37, bubbles: true })
      );
    }
  });
})();
