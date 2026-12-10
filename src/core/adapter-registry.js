(() => {
  'use strict';

  const adapters = [];

  /**
   * Register a site data-source adapter.
   *
   * Adapter contract:
   * - id: string                          Unique adapter id (e.g. 'weread')
   * - name: string                        Human-readable site name
   * - match(url: URL): boolean            Return true if this adapter handles current page
   * - start(emitBlocks): void             Extract content; call emitBlocks([{ type: 'h'|'p', text }])
   * - next(): void                        Advance underlying site to next page/chapter
   * - prev(): void                        Go back to previous page/chapter
   * - getBookId?(): string                Optional: stable book identifier for localStorage persistence
   * - getCurrentChapter?(): string        Optional: current chapter title
   * - getChapters?(): Promise<Array<{ index: number, title: string, active?: boolean }>>
   * - selectChapter?(index: number): void Optional: navigate underlying site to chapter by index
   * - mountNativeChapterSidebar?(opts): boolean  Optional: dock site's native chapter list into UI slotEl
   * - setNativeChapterMask?(masked: boolean): void
   * - setNativeChapterVisible?(visible: boolean): void
   * - requestSnapshot?(): void            Optional: re-emit current content
   * - getTheme?(): 'light' | 'dark'       Optional: detect underlying site theme
   * - observeTheme?(cb): void             Optional: notify cb('light'|'dark') on theme changes
   */
  function registerAdapter(adapter) {
    if (!adapter || typeof adapter.match !== 'function' || typeof adapter.start !== 'function') {
      throw new Error('[CodexReader] Invalid adapter: match() and start() are required.');
    }
    adapters.push(adapter);
  }

  function resolveAdapter(href = window.location.href) {
    const url = new URL(href);
    return (
      adapters.find((adapter) => {
        try {
          return Boolean(adapter.match(url));
        } catch (_) {
          return false;
        }
      }) || null
    );
  }

  window.__CX_REGISTRY__ = {
    registerAdapter,
    resolveAdapter,
    listAdapters: () => adapters.slice()
  };
})();
