import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContentBlock, SourceAdapter } from '../src/types/adapter';
import { ReaderApp } from '../src/ui/ReaderApp';

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

describe('ReaderApp UI integration', () => {
  let root: HTMLDivElement;

  afterEach(() => {
    if (root) {
      render(null, root);
      root.remove();
    }
    document.documentElement.className = '';
  });

  it('renders emitted blocks, handles Alt+Q boss key, Alt+D raw toggle, and card media expansion', async () => {
    let emitRef: ((blocks: ContentBlock[]) => void) | null = null;
    const nextSpy = vi.fn();
    const prevSpy = vi.fn();

    const mockAdapter: SourceAdapter = {
      id: 'mock-site',
      name: 'Mock Reader',
      mode: 'feed',
      match: () => true,
      start: (emit) => {
        emitRef = emit;
      },
      next: nextSpy,
      prev: prevSpy,
      getCurrentChapter: () => 'Timeline',
      getPageInfo: () => '1/10'
    };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={mockAdapter} />, root);
    await flush();

    expect(root.querySelector('#cx-app')).not.toBeNull();
    expect(emitRef).not.toBeNull();

    // Emit card block with media attachment
    emitRef!([
      {
        type: 'card',
        title: '@codex_tester',
        meta: 'just now',
        summary: 'Testing modular Preact UI rendering',
        media: [{ src: 'https://example.com/a.png', alt: 'sample' }]
      }
    ]);
    await flush();

    expect(root.textContent).toContain('@codex_tester');
    expect(root.textContent).toContain('P.1 · 1/10');

    // Expand card media toggle
    const mediaBtn = root.querySelector<HTMLButtonElement>('.cx-media-toggle');
    expect(mediaBtn?.textContent).toContain('点击展开');
    mediaBtn?.click();
    await flush();
    expect(root.querySelector('.cx-media-grid.cx-open')).not.toBeNull();

    // Toggle Boss Key with Alt+Q
    window.dispatchEvent(
      new KeyboardEvent('keydown', { altKey: true, code: 'KeyQ', bubbles: true })
    );
    await flush();
    expect(root.querySelector('#cx-boss-overlay')?.classList.contains('cx-open')).toBe(true);

    // Close Boss Key with Alt+Q
    window.dispatchEvent(
      new KeyboardEvent('keydown', { altKey: true, code: 'KeyQ', bubbles: true })
    );
    await flush();
    expect(root.querySelector('#cx-boss-overlay')?.classList.contains('cx-open')).toBe(false);

    // Toggle Raw mode with Alt+D
    window.dispatchEvent(
      new KeyboardEvent('keydown', { altKey: true, code: 'KeyD', bubbles: true })
    );
    await flush();
    expect(document.documentElement.classList.contains('cx-mask-hidden')).toBe(true);

    // Toggle chapter mask button
    const maskBtn = root.querySelector<HTMLButtonElement>('.cx-mask-toggle-btn');
    const pillBefore = root.querySelector('#cx-mask-pill')?.textContent;
    maskBtn?.click();
    await flush();
    const pillAfter = root.querySelector('#cx-mask-pill')?.textContent;
    expect(pillAfter).not.toBe(pillBefore);
  });
});
