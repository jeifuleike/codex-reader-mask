(() => {
  'use strict';

  const registry = window.__CX_REGISTRY__;
  if (!registry) return;

  const CANVAS_SELECTOR = '.wr_canvasContainer canvas, .readerChapterContent canvas';

  registry.registerAdapter({
    id: 'weread',
    name: '微信读书 (WeRead)',

    match(url) {
      return url.hostname === 'weread.qq.com' && url.pathname.startsWith('/web/reader/');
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
