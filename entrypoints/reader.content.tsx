import { render } from 'preact';
import '../src/styles/layout.css';
import '../src/styles/feed.css';
import '../src/styles/composer.css';
import '../src/styles/boss-overlay.css';
import { registerBuiltinAdapters } from '../src/adapters';
import { ReaderApp } from '../src/ui/ReaderApp';

declare global {
  interface Window {
    __CX_READER_BOOTSTRAPPED__?: boolean;
  }
}

export default defineContentScript({
  matches: ['https://weread.qq.com/*', 'https://x.com/*', 'https://twitter.com/*'],
  runAt: 'document_idle',
  main() {
    if (window.__CX_READER_BOOTSTRAPPED__) return;
    window.__CX_READER_BOOTSTRAPPED__ = true;

    const registry = registerBuiltinAdapters();
    const adapter = registry.resolveAdapter(window.location.href);
    if (!adapter) return;

    let container = document.getElementById('cx-root');
    if (!container) {
      container = document.createElement('div');
      container.id = 'cx-root';
      document.body.appendChild(container);
    }

    render(<ReaderApp adapter={adapter} />, container);
  }
});
