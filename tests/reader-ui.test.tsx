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
    localStorage.clear();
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
    expect(root.textContent).toContain('ctx #1 · 1/10');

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

  it('hides raw adapter ids and sensitive wording in the default disguised view', async () => {
    const requestSnapshot = vi.fn();
    const mockAdapter: SourceAdapter = {
      id: 'weread',
      name: 'WeRead',
      mode: 'reader',
      match: () => true,
      start: () => {},
      next: () => {},
      prev: () => {},
      getCurrentChapter: () => '第一章',
      requestSnapshot
    };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={mockAdapter} />, root);
    await flush();

    const text = root.textContent ?? '';
    for (const token of ['weread', 'weread-search', 'twitter', '伪装']) {
      expect(text).not.toContain(token);
    }
    expect(text).toContain('codex-workspace');
    expect(text).toContain('sandbox · live');

    // Sensitive toggle wording is replaced while keeping the DOM id for existing tests
    expect(root.querySelector('#cx-mask-pill')).not.toBeNull();
    expect(root.querySelector('.cx-mask-toggle-btn')?.textContent).toContain('会话别名');

    // Edge hints and composer actions use Codex context wording
    expect(root.querySelector('#cx-edge-top')?.textContent).toContain('加载更早上下文');
    expect(root.querySelector('#cx-edge-bottom')?.textContent).toContain('继续输出');
    expect(root.querySelector('#cx-prev-pill')?.textContent).toContain('加载更早上下文');
    expect(root.querySelector('#cx-next-pill')?.textContent).toContain('继续输出');
  });

  it('binds Ctrl/Cmd+K to start a new chat without breaking Alt shortcuts', async () => {
    const requestSnapshot = vi.fn();
    let emitRef: ((blocks: ContentBlock[]) => void) | null = null;
    const mockAdapter: SourceAdapter = {
      id: 'mock-site',
      name: 'Mock Reader',
      mode: 'feed',
      match: () => true,
      start: (emit) => {
        emitRef = emit;
      },
      next: () => {},
      prev: () => {},
      requestSnapshot
    };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={mockAdapter} />, root);
    await flush();

    emitRef!([{ type: 'p', text: 'Context turn one' }]);
    await flush();
    expect(root.querySelectorAll('.cx-turn')).toHaveLength(1);

    const metaKey = new KeyboardEvent('keydown', {
      ctrlKey: true,
      code: 'KeyK',
      bubbles: true,
      cancelable: true
    });
    window.dispatchEvent(metaKey);
    await flush();

    expect(metaKey.defaultPrevented).toBe(true);
    expect(requestSnapshot).toHaveBeenCalledTimes(1);
    expect(root.querySelectorAll('.cx-turn')).toHaveLength(0);

    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        metaKey: true,
        code: 'KeyK',
        bubbles: true,
        cancelable: true
      })
    );
    await flush();
    expect(requestSnapshot).toHaveBeenCalledTimes(2);

    // Shift-modified and editable-target key presses must not clear the chat
    const beforeGuarded = requestSnapshot.mock.calls.length;
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        ctrlKey: true,
        shiftKey: true,
        code: 'KeyK',
        bubbles: true,
        cancelable: true
      })
    );
    await flush();
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        ctrlKey: true,
        code: 'KeyK',
        bubbles: true,
        cancelable: true
      })
    );
    await flush();
    expect(requestSnapshot).toHaveBeenCalledTimes(beforeGuarded);
    input.remove();

    // Alt shortcuts still work after the Cmd/Ctrl+K binding
    window.dispatchEvent(
      new KeyboardEvent('keydown', { altKey: true, code: 'KeyQ', bubbles: true })
    );
    await flush();
    expect(root.querySelector('#cx-boss-overlay')?.classList.contains('cx-open')).toBe(true);

    window.dispatchEvent(
      new KeyboardEvent('keydown', { altKey: true, code: 'KeyD', bubbles: true })
    );
    await flush();
    expect(document.documentElement.classList.contains('cx-mask-hidden')).toBe(true);

    // While the reader is hidden, Cmd/Ctrl+K must not reset the reader or
    // request a fresh snapshot from the unmodified source page.
    const afterHide = requestSnapshot.mock.calls.length;
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        ctrlKey: true,
        code: 'KeyK',
        bubbles: true,
        cancelable: true
      })
    );
    await flush();
    expect(requestSnapshot).toHaveBeenCalledTimes(afterHide);
  });

  it('keeps the page when a snapshot returns synchronously after a new-chat reset', async () => {
    let emitRef: ((blocks: ContentBlock[]) => void) | null = null;
    const blocks: ContentBlock[] = [{ type: 'p', text: 'Context turn one' }];
    const requestSnapshot = vi.fn(() => emitRef?.(blocks));
    const mockAdapter: SourceAdapter = {
      id: 'mock-site',
      name: 'Mock Reader',
      mode: 'feed',
      match: () => true,
      start: (emit) => {
        emitRef = emit;
      },
      next: () => {},
      prev: () => {},
      requestSnapshot
    };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={mockAdapter} />, root);
    await flush();

    emitRef!(blocks);
    await flush();
    expect(root.querySelectorAll('.cx-turn')).toHaveLength(1);

    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        ctrlKey: true,
        code: 'KeyK',
        bubbles: true,
        cancelable: true
      })
    );
    await flush();

    expect(requestSnapshot).toHaveBeenCalledTimes(1);
    expect(root.querySelectorAll('.cx-turn')).toHaveLength(1);
    expect(root.textContent).toContain('Context turn one');
  });
});
