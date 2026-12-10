import '../src/styles/tokens.css';
import '../src/styles/host-veil.css';

export default defineContentScript({
  matches: ['https://weread.qq.com/*', 'https://x.com/*', 'https://twitter.com/*'],
  runAt: 'document_start',
  main() {
    // Styles are injected statically at document_start to prevent FOUC before reader.content mounts.
  }
});
