(() => {
  'use strict';

  if (window.__CX_READER_BOOTSTRAPPED__) return;
  window.__CX_READER_BOOTSTRAPPED__ = true;

  function bootstrap() {
    const registry = window.__CX_REGISTRY__;
    const uiFactory = window.__CX_CHAT_UI__;
    if (!registry || !uiFactory) return;

    const adapter = registry.resolveAdapter(window.location.href);
    if (!adapter) return;

    const ui = uiFactory.createChatUI(adapter);
    ui.mount();
    adapter.start((blocks) => ui.appendBlocks(blocks), {
      clearFeed: () => ui.clearCurrentFeed()
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
  } else {
    bootstrap();
  }
})();
