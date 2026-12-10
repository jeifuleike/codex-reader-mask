/**
 * Minimal template for adding a new DOM-based reading website adapter.
 *
 * Steps:
 * 1. Copy this file to `src/adapters/<site>.js`.
 * 2. Implement `match`, `extractBlocks`, `next`, and `prev` (plus optional chapter methods).
 * 3. Add the site URL pattern and `src/adapters/<site>.js` to `manifest.json`.
 */
(() => {
  'use strict';

  const registry = window.__CX_REGISTRY__;
  if (!registry) return;

  function extractBlocks() {
    const blocks = [];
    const title = document.querySelector('h1, .chapter-title');
    if (title && title.textContent.trim()) {
      blocks.push({ type: 'h', text: title.textContent.trim() });
    }
    document.querySelectorAll('.article-content p, .chapter-content p').forEach((p) => {
      const text = p.textContent.trim();
      if (text) blocks.push({ type: 'p', text });
    });
    return blocks;
  }

  registry.registerAdapter({
    id: 'example-site',
    name: 'Example Novel Site',

    match(url) {
      return url.hostname === 'example.com' && url.pathname.startsWith('/read/');
    },

    getBookId() {
      return 'example:' + window.location.pathname.split('/')[2];
    },

    getCurrentChapter() {
      const h = document.querySelector('h1, .chapter-title');
      return h ? h.textContent.trim() : '';
    },

    async getChapters() {
      return Array.from(document.querySelectorAll('.catalog-list a')).map((a, index) => ({
        index,
        title: a.textContent.trim(),
        active: a.classList.contains('active')
      }));
    },

    selectChapter(index) {
      const links = document.querySelectorAll('.catalog-list a');
      if (links[index]) links[index].click();
    },

    getTheme() {
      return 'dark';
    },

    start(emitBlocks) {
      const emit = () => {
        const blocks = extractBlocks();
        if (blocks.length > 0) emitBlocks(blocks);
      };
      emit();

      const observer = new MutationObserver(emit);
      observer.observe(document.body, { childList: true, subtree: true });
    },

    requestSnapshot() {
      // Optional: re-emit current DOM text when user clicks "+ 新建对话"
    },

    next() {
      const nextLink = document.querySelector('a.next-chapter');
      if (nextLink) nextLink.click();
    },

    prev() {
      const prevLink = document.querySelector('a.prev-chapter');
      if (prevLink) prevLink.click();
    }
  });
})();
