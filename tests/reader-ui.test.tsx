import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeSettings } from '../src/core/storage';
import type { ContentBlock, ReaderSettings, SourceAdapter } from '../src/types/adapter';
import { ReaderApp } from '../src/ui/ReaderApp';
import { useTypewriter } from '../src/ui/hooks/useTypewriter';

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

type StorageListener = (changes: Record<string, { newValue?: unknown }>, area: string) => void;

const SETTINGS_KEY = 'cx_reader_settings_v1';

function installChromeSettings(settings: Partial<ReaderSettings>): {
  emit: (next: Partial<ReaderSettings>) => void;
  read: () => ReaderSettings;
} {
  let stored = normalizeSettings(settings);
  const listeners: StorageListener[] = [];
  (globalThis as { chrome?: unknown }).chrome = {
    storage: {
      local: {
        get: async (key: string) => ({ [key]: stored }),
        set: async (values: Record<string, unknown>) => {
          const next = values[SETTINGS_KEY];
          if (next && typeof next === 'object') {
            stored = normalizeSettings(next as ReaderSettings);
          }
        }
      },
      onChanged: {
        addListener: (listener: StorageListener) => listeners.push(listener),
        removeListener: (listener: StorageListener) => {
          const idx = listeners.indexOf(listener);
          if (idx >= 0) listeners.splice(idx, 1);
        }
      }
    }
  };
  return {
    read: () => stored,
    emit: (next) => {
      stored = normalizeSettings({ ...stored, ...next }, stored);
      for (const listener of listeners) {
        listener({ [SETTINGS_KEY]: { newValue: stored } }, 'local');
      }
    }
  };
}

function makeAdapter(id: string, emitRef: { current: ((blocks: ContentBlock[]) => void) | null }) {
  const adapter: SourceAdapter = {
    id,
    name: `Mock ${id}`,
    mode: 'feed',
    match: () => true,
    start: (emit) => {
      emitRef.current = emit;
    },
    next: () => {},
    prev: () => {},
    getTheme: () => 'dark'
  };
  return adapter;
}

function TypewriterHarness({
  text,
  animate,
  charsPerFrame,
  onRegister
}: {
  text: string;
  animate: boolean;
  charsPerFrame: number;
  onRegister?: (controller: unknown) => void;
}) {
  const slices = useTypewriter(
    [{ type: 'p', text }],
    animate,
    charsPerFrame,
    onRegister as Parameters<typeof useTypewriter>[3]
  );
  return (
    <div>
      {slices.map((slice) => (
        <p key={slice.text}>
          {slice.text}
          {slice.showCursor && <span class="cx-cursor" />}
        </p>
      ))}
    </div>
  );
}

describe('ReaderApp UI integration', () => {
  let root: HTMLDivElement;

  afterEach(() => {
    if (root) {
      render(null, root);
      root.remove();
    }
    document.documentElement.className = '';
    document.documentElement.removeAttribute('style');
    document.title = '';
    Reflect.deleteProperty(navigator, 'clipboard');
    Reflect.deleteProperty(document, 'execCommand');
    (globalThis as { chrome?: unknown }).chrome = undefined;
    localStorage.clear();
    vi.restoreAllMocks();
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

  it('binds Ctrl/Cmd+K to open the command palette without breaking Alt shortcuts', async () => {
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
    expect(root.querySelector('#cx-cmd-palette')).not.toBeNull();

    // Executing the first item ("新建对话 / 刷新当前页快照") resets the chat and requests a snapshot
    const firstItem = root.querySelector<HTMLButtonElement>('.cx-palette-item');
    firstItem?.click();
    await flush();
    expect(root.querySelector('#cx-cmd-palette')).toBeNull();
    expect(requestSnapshot).toHaveBeenCalledTimes(1);
    expect(root.querySelectorAll('.cx-turn')).toHaveLength(0);

    // Cmd+K toggles the palette open and closed
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        metaKey: true,
        code: 'KeyK',
        bubbles: true,
        cancelable: true
      })
    );
    await flush();
    expect(root.querySelector('#cx-cmd-palette')).not.toBeNull();
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        metaKey: true,
        code: 'KeyK',
        bubbles: true,
        cancelable: true
      })
    );
    await flush();
    expect(root.querySelector('#cx-cmd-palette')).toBeNull();

    // Shift-modified and editable-target key presses must not open the palette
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
    expect(root.querySelector('#cx-cmd-palette')).toBeNull();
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

    // While the reader is hidden, Cmd/Ctrl+K must not open the palette
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        ctrlKey: true,
        code: 'KeyK',
        bubbles: true,
        cancelable: true
      })
    );
    await flush();
    expect(root.querySelector('#cx-cmd-palette')).toBeNull();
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

    root.querySelector<HTMLButtonElement>('.cx-new-chat-btn')?.click();
    await flush();

    expect(requestSnapshot).toHaveBeenCalledTimes(1);
    expect(root.querySelectorAll('.cx-turn')).toHaveLength(1);
    expect(root.textContent).toContain('Context turn one');
  });

  it('renders full text instantly when the typewriter speed is 0 without starting a stream', async () => {
    const onRegister = vi.fn();
    root = document.createElement('div');
    document.body.appendChild(root);
    render(
      <TypewriterHarness
        text="Instant body text"
        animate
        charsPerFrame={0}
        onRegister={onRegister}
      />,
      root
    );
    await flush();

    expect(root.textContent).toBe('Instant body text');
    expect(root.querySelector('.cx-cursor')).toBeNull();
    // No controller is registered, so no animation loop is scheduled for this turn.
    expect(onRegister).not.toHaveBeenCalled();

    render(null, root);
    document.body.removeChild(root);

    const streamed = vi.fn();
    root = document.createElement('div');
    document.body.appendChild(root);
    render(
      <TypewriterHarness
        text="Animated body text"
        animate
        charsPerFrame={2}
        onRegister={streamed}
      />,
      root
    );
    await flush();

    expect(streamed).toHaveBeenCalled();
  });

  it('applies typography tokens and theme override live when settings change', async () => {
    const { emit } = installChromeSettings({
      fontSizePx: 17,
      lineHeight: 2,
      chatWidthPx: 900,
      themeOverride: 'light'
    });
    const emitRef: { current: ((blocks: ContentBlock[]) => void) | null } = { current: null };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={makeAdapter('mock-site', emitRef)} />, root);
    await flush();

    const html = document.documentElement;
    expect(html.style.getPropertyValue('--cx-font-size')).toBe('17px');
    expect(html.style.getPropertyValue('--cx-line-height')).toBe('2');
    expect(html.style.getPropertyValue('--cx-chat-width')).toBe('900px');
    expect(html.classList.contains('cx-theme-light')).toBe(true);

    emit({ fontSizePx: 13, lineHeight: 1.5, chatWidthPx: 620, themeOverride: 'dark' });
    await flush();

    expect(html.style.getPropertyValue('--cx-font-size')).toBe('13px');
    expect(html.style.getPropertyValue('--cx-line-height')).toBe('1.5');
    expect(html.style.getPropertyValue('--cx-chat-width')).toBe('620px');
    expect(html.classList.contains('cx-theme-light')).toBe(false);
  });

  it('toggles the sidebar collapsed class from settings', async () => {
    const { emit } = installChromeSettings({ sidebarCollapsed: true });
    const emitRef: { current: ((blocks: ContentBlock[]) => void) | null } = { current: null };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={makeAdapter('mock-site', emitRef)} />, root);
    await flush();

    expect(document.documentElement.classList.contains('cx-sidebar-collapsed')).toBe(true);

    emit({ sidebarCollapsed: false });
    await flush();
    expect(document.documentElement.classList.contains('cx-sidebar-collapsed')).toBe(false);
  });

  it('toggles the sidebar from the header button and persists the collapse state', async () => {
    const { read } = installChromeSettings({});
    const setNativeChapterVisible = vi.fn();
    const emitRef: { current: ((blocks: ContentBlock[]) => void) | null } = { current: null };

    const nativeAdapter: SourceAdapter = {
      id: 'weread',
      name: 'WeRead',
      mode: 'reader',
      match: () => true,
      start: (emit) => {
        emitRef.current = emit;
      },
      next: () => {},
      prev: () => {},
      mountNativeChapterSidebar: () => true,
      setNativeChapterVisible
    };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={nativeAdapter} />, root);
    await flush();

    const toggle = root.querySelector<HTMLButtonElement>('#cx-sidebar-toggle');
    expect(toggle).not.toBeNull();
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    expect(document.documentElement.classList.contains('cx-sidebar-collapsed')).toBe(false);
    expect(setNativeChapterVisible).toHaveBeenLastCalledWith(true);

    toggle?.click();
    await flush();
    expect(document.documentElement.classList.contains('cx-sidebar-collapsed')).toBe(true);
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(read().sidebarCollapsed).toBe(true);
    expect(setNativeChapterVisible).toHaveBeenLastCalledWith(false);

    toggle?.click();
    await flush();
    expect(document.documentElement.classList.contains('cx-sidebar-collapsed')).toBe(false);
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    expect(read().sidebarCollapsed).toBe(false);
    expect(setNativeChapterVisible).toHaveBeenLastCalledWith(true);
  });

  it('hides the shell only for a disabled adapter while restoring the host title', async () => {
    document.title = 'Original WeRead Page';
    const { emit } = installChromeSettings({ disabledAdapters: ['weread'] });
    const emitRef: { current: ((blocks: ContentBlock[]) => void) | null } = { current: null };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={makeAdapter('weread', emitRef)} />, root);
    await flush();

    expect(root.querySelector('#cx-app')).not.toBeNull();
    expect(document.documentElement.classList.contains('cx-mask-hidden')).toBe(true);
    expect(document.title).toBe('Original WeRead Page');

    emit({ disabledAdapters: [] });
    await flush();
    expect(document.documentElement.classList.contains('cx-mask-hidden')).toBe(false);
    expect(document.title).toBe('Codex - Architecture & Refactoring');
  });

  it('keeps a disabled adapter isolated from other sites', async () => {
    installChromeSettings({ disabledAdapters: ['weread'] });
    const emitRef: { current: ((blocks: ContentBlock[]) => void) | null } = { current: null };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={makeAdapter('twitter', emitRef)} />, root);
    await flush();

    expect(document.documentElement.classList.contains('cx-mask-hidden')).toBe(false);
    expect(root.querySelector('#cx-app')).not.toBeNull();
  });

  it('rotates through the five boss scenes on every open and via the Next Scene button', async () => {
    const emitRef: { current: ((blocks: ContentBlock[]) => void) | null } = { current: null };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={makeAdapter('mock-site', emitRef)} />, root);
    await flush();

    const overlay = () => root.querySelector<HTMLElement>('#cx-boss-overlay');
    const seen: string[] = [];

    for (let i = 0; i < 5; i++) {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { altKey: true, code: 'KeyQ', bubbles: true })
      );
      await flush();
      expect(overlay()?.classList.contains('cx-open')).toBe(true);

      const sceneId = overlay()?.dataset.sceneId ?? '';
      expect(sceneId).not.toBe('');
      seen.push(sceneId);
      // Every scene renders a non-empty prompt, code block and constraints list.
      expect(overlay()?.querySelector('.cx-user-bubble')?.textContent?.length).toBeGreaterThan(0);
      expect(overlay()?.querySelector('.cx-boss-pre code')?.textContent?.length).toBeGreaterThan(
        20
      );
      expect(overlay()?.querySelectorAll('.cx-boss-answer li').length).toBeGreaterThan(0);

      window.dispatchEvent(
        new KeyboardEvent('keydown', { altKey: true, code: 'KeyQ', bubbles: true })
      );
      await flush();
      expect(overlay()?.classList.contains('cx-open')).toBe(false);
    }

    expect(new Set(seen).size).toBe(5);

    // The top-bar Next Scene button manually advances the scene without closing the overlay.
    window.dispatchEvent(
      new KeyboardEvent('keydown', { altKey: true, code: 'KeyQ', bubbles: true })
    );
    await flush();
    const before = overlay()?.dataset.sceneId;
    overlay()?.querySelector<HTMLButtonElement>('.cx-boss-next')?.click();
    await flush();
    expect(overlay()?.dataset.sceneId).not.toBe(before);
    expect(overlay()?.classList.contains('cx-open')).toBe(true);
  });

  it('prioritizes a custom boss scene, rotates it with Next Scene, and renders it as plain text', async () => {
    const emitRef: { current: ((blocks: ContentBlock[]) => void) | null } = { current: null };
    const { emit } = installChromeSettings({
      customBossScene: {
        subtitle: '支付对账脚本排查',
        language: 'SQL',
        userPrompt: '<img src=x onerror=alert(1)> 如何排查对账差异？',
        code: 'SELECT * FROM ledger WHERE diff <> 0;'
      }
    });

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={makeAdapter('mock-site', emitRef)} />, root);
    await flush();

    const overlay = () => root.querySelector<HTMLElement>('#cx-boss-overlay');
    window.dispatchEvent(
      new KeyboardEvent('keydown', { altKey: true, code: 'KeyQ', bubbles: true })
    );
    await flush();

    expect(overlay()?.dataset.sceneId).toBe('custom');
    expect(overlay()?.querySelector('.cx-boss-subtitle')?.textContent).toBe('支付对账脚本排查');
    expect(overlay()?.querySelector('.cx-user-bubble')?.textContent).toContain(
      '<img src=x onerror=alert(1)>'
    );
    expect(overlay()?.querySelector('.cx-boss-pre code')?.textContent).toBe(
      'SELECT * FROM ledger WHERE diff <> 0;'
    );
    // External-looking prompt text must never be parsed into HTML nodes.
    expect(overlay()?.querySelector('img')).toBeNull();

    // Next Scene leaves the custom scene and cycles through built-in scenes.
    overlay()?.querySelector<HTMLButtonElement>('.cx-boss-next')?.click();
    await flush();
    const nextId = overlay()?.dataset.sceneId;
    expect(nextId).not.toBe('custom');
    expect(nextId).not.toBe('');

    // The custom scene joins the full rotation: advancing through all scenes returns to it.
    const seen = new Set([nextId]);
    for (let i = 0; i < 50; i++) {
      const before = overlay()?.dataset.sceneId;
      overlay()?.querySelector<HTMLButtonElement>('.cx-boss-next')?.click();
      await flush();
      const after = overlay()?.dataset.sceneId ?? '';
      if (after === 'custom') break;
      expect(seen.has(after), `scene ${after} repeated before returning to custom`).toBe(false);
      seen.add(after);
      expect(after).not.toBe(before);
    }
    expect(overlay()?.dataset.sceneId).toBe('custom');

    // Clearing the custom scene falls back to the built-in rotation.
    emit({ customBossScene: null });
    await flush();
    expect(overlay()?.dataset.sceneId).not.toBe('custom');
  });

  it('Syncs customMaskTitle to the disguised document title and restores it on hide', async () => {
    document.title = 'Original WeRead Page';
    const emitRef: { current: ((blocks: ContentBlock[]) => void) | null } = { current: null };
    const { emit } = installChromeSettings({
      customMaskTitle: 'Infra Notes',
      disabledAdapters: ['weread']
    });

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={makeAdapter('weread', emitRef)} />, root);
    await flush();

    // Disabled adapter keeps the host title even with a custom mask title configured.
    expect(document.title).toBe('Original WeRead Page');

    emit({ disabledAdapters: [] });
    await flush();
    expect(document.title).toBe('Infra Notes');

    emit({ customMaskTitle: '' });
    await flush();
    expect(document.title).toBe('Codex - Architecture & Refactoring');

    emit({ customMaskTitle: 'Weekly Sync' });
    await flush();
    expect(document.title).toBe('Weekly Sync');
  });

  it('applies image shield blur and collapse modes to card media', async () => {
    const emitRef: { current: ((blocks: ContentBlock[]) => void) | null } = { current: null };
    const { emit } = installChromeSettings({ imageShieldMode: 'blur' });

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={makeAdapter('mock-site', emitRef)} />, root);
    await flush();

    emitRef.current!([
      {
        type: 'card',
        title: 'media card',
        media: [{ src: 'https://example.com/a.png', alt: 'a' }]
      }
    ]);
    await flush();

    const card = () => root.querySelector('.cx-card')!;
    // Blur mode: media visible by default, but no `img` or `src` is rendered until revealed.
    expect(card().querySelector('.cx-media-grid.cx-open.cx-media-shielded')).not.toBeNull();
    expect(card().querySelector('.cx-media-shield-placeholder')).not.toBeNull();
    expect(card().querySelector('img')).toBeNull();
    expect(card().querySelector('[src]')).toBeNull();
    const toggle = card().querySelector<HTMLButtonElement>('.cx-media-toggle');
    expect(toggle?.textContent).toContain('收起');
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    const revealBtn = card().querySelector<HTMLButtonElement>('.cx-media-shield-btn');
    expect(revealBtn?.getAttribute('aria-pressed')).toBe('false');
    revealBtn?.click();
    await flush();
    expect(card().querySelector('.cx-media-grid.cx-media-revealed')).not.toBeNull();
    expect(card().querySelectorAll('img')).toHaveLength(1);
    for (const img of card().querySelectorAll('img')) {
      expect(img.getAttribute('role')).toBeNull();
      expect(img.getAttribute('tabindex')).toBeNull();
    }
    expect(
      card().querySelector<HTMLButtonElement>('.cx-media-shield-btn')?.getAttribute('aria-pressed')
    ).toBe('true');

    // Blur mode still lets users collapse the media list.
    card().querySelector<HTMLButtonElement>('.cx-media-toggle')?.click();
    await flush();
    expect(card().querySelector('.cx-media-grid.cx-open')).toBeNull();

    // Collapse mode: media hidden behind a minimal placeholder button, and stale reveal/collapse
    // state from the previous mode must not leak into the new shield mode.
    emit({ imageShieldMode: 'collapse' });
    await flush();
    const shieldBtn = card().querySelector<HTMLButtonElement>('.cx-media-shield-btn');
    expect(shieldBtn?.textContent).toBe('View attachment');
    expect(card().querySelector('img')).toBeNull();
    expect(card().querySelector('.cx-media-grid')).toBeNull();
    shieldBtn?.click();
    await flush();
    expect(card().querySelectorAll('img')).toHaveLength(1);

    // Switching back to blur starts from the blur default (open + shielded, not revealed).
    emit({ imageShieldMode: 'blur' });
    await flush();
    expect(card().querySelector('.cx-media-grid.cx-open.cx-media-shielded')).not.toBeNull();
    expect(card().querySelector('.cx-media-grid.cx-media-revealed')).toBeNull();
    expect(card().querySelector('img')).toBeNull();

    // Off mode keeps the existing toggle behavior.
    emit({ imageShieldMode: 'off' });
    await flush();
    expect(card().querySelector('.cx-media-toggle')).not.toBeNull();
    expect(card().querySelector('.cx-media-shield-btn')).toBeNull();
    expect(card().querySelector('.cx-media-grid.cx-media-shielded')).toBeNull();
  });

  it('toggles the boss key with a double Escape and ignores IME composition', async () => {
    const emitRef: { current: ((blocks: ContentBlock[]) => void) | null } = { current: null };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={makeAdapter('mock-site', emitRef)} />, root);
    await flush();

    const overlay = () => root.querySelector<HTMLElement>('#cx-boss-overlay');

    const esc = (init: KeyboardEventInit = {}) =>
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, ...init })
      );

    // A single Escape does nothing while the overlay is closed.
    esc();
    await flush();
    expect(overlay()?.classList.contains('cx-open')).toBe(false);

    // Composition-state Escape presses are ignored entirely.
    esc({ isComposing: true } as KeyboardEventInit);
    esc({ isComposing: true } as KeyboardEventInit);
    await flush();
    expect(overlay()?.classList.contains('cx-open')).toBe(false);

    // Two Escapes within the 400ms window open the overlay.
    esc();
    esc();
    await flush();
    expect(overlay()?.classList.contains('cx-open')).toBe(true);

    // A single Escape closes it again.
    esc();
    await flush();
    expect(overlay()?.classList.contains('cx-open')).toBe(false);
  });

  it('ignores held Escape key repeats so one press cannot toggle the overlay repeatedly', async () => {
    const emitRef: { current: ((blocks: ContentBlock[]) => void) | null } = { current: null };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={makeAdapter('mock-site', emitRef)} />, root);
    await flush();

    const overlay = () => root.querySelector<HTMLElement>('#cx-boss-overlay');
    const esc = (init: KeyboardEventInit = {}) =>
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, ...init })
      );

    // Repeated keydowns from a single held Escape must not open the overlay.
    esc();
    esc({ repeat: true });
    esc({ repeat: true });
    await flush();
    expect(overlay()?.classList.contains('cx-open')).toBe(false);

    // Two physical presses still open it.
    esc();
    await flush();
    expect(overlay()?.classList.contains('cx-open')).toBe(true);

    // Held repeats must not close it either; asymmetric exit requires a deliberate double Escape.
    esc({ repeat: true });
    esc({ repeat: true });
    await flush();
    expect(overlay()?.classList.contains('cx-open')).toBe(true);

    // A single Escape must not accidentally reveal the reading content.
    esc();
    await flush();
    expect(overlay()?.classList.contains('cx-open')).toBe(true);

    // Second Escape within the window closes the overlay.
    esc();
    await flush();
    expect(overlay()?.classList.contains('cx-open')).toBe(false);
  });

  it('auto-opens the boss overlay on window blur only when autoBossOnBlur is enabled', async () => {
    const { emit } = installChromeSettings({ autoBossOnBlur: true });
    const setNativeChapterVisible = vi.fn();
    const emitRef: { current: ((blocks: ContentBlock[]) => void) | null } = { current: null };

    const nativeAdapter: SourceAdapter = {
      id: 'weread',
      name: 'WeRead',
      mode: 'reader',
      match: () => true,
      start: (emitBlocks) => {
        emitRef.current = emitBlocks;
      },
      next: () => {},
      prev: () => {},
      mountNativeChapterSidebar: () => true,
      setNativeChapterVisible
    };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={nativeAdapter} />, root);
    await flush();

    const overlay = () => root.querySelector<HTMLElement>('#cx-boss-overlay');
    const pressBossKey = () =>
      window.dispatchEvent(
        new KeyboardEvent('keydown', { altKey: true, code: 'KeyQ', bubbles: true })
      );

    window.dispatchEvent(new Event('blur'));
    await flush();
    expect(overlay()?.classList.contains('cx-open')).toBe(true);
    expect(setNativeChapterVisible).toHaveBeenLastCalledWith(false);

    // Disabling the setting unregisters both listeners; blur no longer opens the overlay.
    emit({ autoBossOnBlur: false });
    await flush();
    pressBossKey();
    await flush();
    expect(overlay()?.classList.contains('cx-open')).toBe(false);

    window.dispatchEvent(new Event('blur'));
    await flush();
    expect(overlay()?.classList.contains('cx-open')).toBe(false);

    // Page visibility changes are also honoured once re-enabled.
    emit({ autoBossOnBlur: true });
    await flush();
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden'
    });
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(overlay()?.classList.contains('cx-open')).toBe(true);
    Reflect.deleteProperty(document, 'visibilityState');
  });

  it('resets auto-open deduplication for each new focus cycle', async () => {
    installChromeSettings({ autoBossOnBlur: true });
    const emitRef: { current: ((blocks: ContentBlock[]) => void) | null } = { current: null };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={makeAdapter('mock-site', emitRef)} />, root);
    await flush();

    const overlay = () => root.querySelector<HTMLElement>('#cx-boss-overlay');
    const open = () => overlay()?.classList.contains('cx-open') === true;
    const pressBossKey = () =>
      window.dispatchEvent(
        new KeyboardEvent('keydown', { altKey: true, code: 'KeyQ', bubbles: true })
      );

    window.dispatchEvent(new Event('blur'));
    await flush();
    expect(open()).toBe(true);

    pressBossKey();
    await flush();
    expect(open()).toBe(false);

    // Same departure: a second blur within the 600ms window is deduplicated.
    window.dispatchEvent(new Event('blur'));
    await flush();
    expect(open()).toBe(false);

    // Returning focus starts a new cycle, so the next departure triggers again.
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('blur'));
    await flush();
    expect(open()).toBe(true);
  });

  it('supports J/K/Space/[/] keyboard reading flow and ignores editable targets', async () => {
    installChromeSettings({ typewriterCharsPerFrame: 0 });
    const emitRef: { current: ((blocks: ContentBlock[]) => void) | null } = { current: null };
    const next = vi.fn();
    const prev = vi.fn();
    const selectChapter = vi.fn();
    const mockAdapter: SourceAdapter = {
      id: 'mock-site',
      name: 'Mock Reader',
      mode: 'reader',
      match: () => true,
      start: (emit) => {
        emitRef.current = emit;
      },
      next,
      prev,
      getCurrentChapter: () => '第一章',
      getChapters: () => [
        { index: 0, title: '第一章', active: true },
        { index: 1, title: '第二章' }
      ],
      selectChapter
    };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={mockAdapter} />, root);
    await flush();

    emitRef.current!([{ type: 'p', text: 'Body paragraph' }]);
    await flush();

    const scrollArea = root.querySelector<HTMLElement>('#cx-chat-scroll')!;
    const scrollBy = vi.fn();
    Object.defineProperty(scrollArea, 'scrollHeight', { configurable: true, value: 2000 });
    Object.defineProperty(scrollArea, 'clientHeight', { configurable: true, value: 1000 });
    Object.defineProperty(scrollArea, 'scrollTop', {
      configurable: true,
      writable: true,
      value: 0
    });
    scrollArea.scrollBy = scrollBy;

    const press = (init: KeyboardEventInit) => {
      const event = new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        ...init
      });
      window.dispatchEvent(event);
      return event;
    };

    const jDown = press({ code: 'KeyJ' });
    expect(jDown.defaultPrevented).toBe(true);
    expect(scrollBy).toHaveBeenLastCalledWith({ top: 450, behavior: 'smooth' });

    press({ code: 'ArrowUp' });
    expect(scrollBy).toHaveBeenLastCalledWith({ top: -450, behavior: 'smooth' });

    const shiftSpace = press({ code: 'Space', shiftKey: true });
    expect(shiftSpace.defaultPrevented).toBe(true);
    expect(scrollBy).toHaveBeenLastCalledWith({ top: -450, behavior: 'smooth' });

    press({ code: 'Space' });
    expect(scrollBy).toHaveBeenLastCalledWith({ top: 450, behavior: 'smooth' });

    // Bracket keys switch chapters once chapters are loaded.
    press({ code: 'BracketRight' });
    await flush();
    expect(selectChapter).toHaveBeenCalledWith(1);

    press({ code: 'BracketLeft' });
    await flush();
    expect(selectChapter).toHaveBeenCalledWith(0);

    // Typing in the composer textarea must never scroll or switch chapters.
    const scrollCalls = scrollBy.mock.calls.length;
    const nextCalls = next.mock.calls.length;
    const selectCalls = selectChapter.mock.calls.length;
    const textarea = root.querySelector<HTMLTextAreaElement>('#cx-composer-input')!;
    for (const code of ['KeyJ', 'KeyK', 'Space', 'BracketLeft', 'BracketRight']) {
      textarea.dispatchEvent(
        new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true })
      );
    }
    await flush();
    expect(scrollBy.mock.calls.length).toBe(scrollCalls);
    expect(next.mock.calls.length).toBe(nextCalls);
    expect(selectChapter.mock.calls.length).toBe(selectCalls);

    // Reaching the bottom with no active stream triggers the next segment.
    (scrollArea as unknown as { scrollTop: number }).scrollTop = 1000;
    press({ code: 'KeyJ' });
    await flush();
    expect(next).toHaveBeenCalledTimes(1);

    // Unmounting removes the keyboard listener cleanly.
    const afterLoad = scrollBy.mock.calls.length;
    render(null, root);
    root.remove();
    root = document.createElement('div');
    document.body.appendChild(root);
    window.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyJ', bubbles: true, cancelable: true })
    );
    expect(scrollBy.mock.calls.length).toBe(afterLoad);
  });

  it('leaves Space activation to focused interactive controls while keeping reading-surface shortcuts', async () => {
    installChromeSettings({ typewriterCharsPerFrame: 0 });
    const emitRef: { current: ((blocks: ContentBlock[]) => void) | null } = { current: null };
    const cardClick = vi.fn();
    const mockAdapter: SourceAdapter = {
      ...makeAdapter('mock-site', emitRef),
      getChapters: () => [
        { index: 0, title: '第一章', active: true },
        { index: 1, title: '第二章' }
      ],
      selectChapter: vi.fn()
    };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={mockAdapter} />, root);
    await flush();

    emitRef.current!([
      { type: 'p', text: 'Body paragraph' },
      { type: 'card', title: 'Card title', summary: 'Card body', onClick: cardClick }
    ]);
    await flush();

    const scrollArea = root.querySelector<HTMLElement>('#cx-chat-scroll')!;
    const scrollBy = vi.fn();
    Object.defineProperty(scrollArea, 'scrollHeight', { configurable: true, value: 2000 });
    Object.defineProperty(scrollArea, 'clientHeight', { configurable: true, value: 1000 });
    Object.defineProperty(scrollArea, 'scrollTop', {
      configurable: true,
      writable: true,
      value: 0
    });
    scrollArea.scrollBy = scrollBy;

    const interactiveTargets = [
      root.querySelector<HTMLElement>('.cx-mask-toggle-btn')!,
      root.querySelector<HTMLElement>('.cx-header-btn span')!,
      root.querySelector<HTMLElement>('#cx-edge-top')!,
      root.querySelector<HTMLElement>('.cx-copy-btn')!,
      root.querySelector<HTMLElement>('#cx-sidebar-toggle')!,
      root.querySelector<HTMLElement>('.cx-card-title')!
    ];

    for (const target of interactiveTargets) {
      const event = new KeyboardEvent('keydown', {
        key: ' ',
        code: 'Space',
        bubbles: true,
        cancelable: true
      });
      target.dispatchEvent(event);
      expect(scrollBy).not.toHaveBeenCalled();
    }
    expect(cardClick).toHaveBeenCalledTimes(1);

    const feed = root.querySelector<HTMLElement>('#cx-chat-feed')!;
    const feedSpace = new KeyboardEvent('keydown', {
      key: ' ',
      code: 'Space',
      bubbles: true,
      cancelable: true
    });
    feed.dispatchEvent(feedSpace);
    expect(feedSpace.defaultPrevented).toBe(true);
    expect(scrollBy).toHaveBeenCalledWith({ top: 450, behavior: 'smooth' });
  });

  it('finishes the active typewriter stream on Space before scrolling', async () => {
    installChromeSettings({ typewriterCharsPerFrame: 1 });
    const emitRef: { current: ((blocks: ContentBlock[]) => void) | null } = { current: null };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={makeAdapter('mock-site', emitRef)} />, root);
    await flush();

    emitRef.current!([{ type: 'p', text: 'A long streaming paragraph '.repeat(40) }]);
    await flush();

    const scrollArea = root.querySelector<HTMLElement>('#cx-chat-scroll')!;
    const scrollBy = vi.fn();
    Object.defineProperty(scrollArea, 'scrollHeight', { configurable: true, value: 2000 });
    Object.defineProperty(scrollArea, 'clientHeight', { configurable: true, value: 1000 });
    Object.defineProperty(scrollArea, 'scrollTop', {
      configurable: true,
      writable: true,
      value: 0
    });
    scrollArea.scrollBy = scrollBy;

    expect(root.querySelector('.cx-cursor')).not.toBeNull();

    window.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'Space', bubbles: true, cancelable: true })
    );
    await flush();

    expect(root.querySelector('.cx-cursor')).toBeNull();
    expect(root.textContent).toContain('A long streaming paragraph');
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it('renders a dynamic token context disguise and keeps readable page counts when mask is off', async () => {
    const emitRef: { current: ((blocks: ContentBlock[]) => void) | null } = { current: null };
    const mockAdapter: SourceAdapter = {
      ...makeAdapter('mock-site', emitRef),
      getPageInfo: () => '5/10'
    };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={mockAdapter} />, root);
    await flush();

    const footer = () => root.querySelector<HTMLElement>('#cx-footer-page');
    expect(footer()?.textContent).toContain('ctx 0 / 128k');
    expect(root.querySelector('.cx-ctx-meter')).not.toBeNull();
    expect(root.querySelector('.cx-ctx-meter-fill')?.getAttribute('style')).toContain('width: 0');

    emitRef.current!([{ type: 'p', text: 'Token context payload '.repeat(200) }]);
    await flush();

    const maskedText = footer()?.textContent ?? '';
    expect(maskedText).toContain('ctx ');
    expect(maskedText).toContain('/ 128k');
    expect(maskedText).not.toContain('ctx 0 / 128k');
    expect(root.textContent).toContain('sandbox · live');
    expect(root.querySelector('.cx-ctx-meter-fill')?.getAttribute('style')).not.toContain(
      'width: 0%'
    );

    root.querySelector<HTMLButtonElement>('.cx-mask-toggle-btn')?.click();
    await flush();
    expect(footer()?.textContent).toContain('已读 1 页');
    expect(root.querySelector('.cx-ctx-meter')).toBeNull();
  });

  it('copies the current reply as plain text with toast and degrades without clipboard API', async () => {
    installChromeSettings({ typewriterCharsPerFrame: 0 });
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true
    });
    const emitRef: { current: ((blocks: ContentBlock[]) => void) | null } = { current: null };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={makeAdapter('mock-site', emitRef)} />, root);
    await flush();

    emitRef.current!([
      { type: 'h', text: 'Heading text' },
      { type: 'p', text: 'Paragraph text' }
    ]);
    await flush();

    const copyBtn = root.querySelector<HTMLButtonElement>('.cx-copy-btn');
    expect(copyBtn?.textContent).toContain('Copy');
    copyBtn?.click();
    await flush();

    expect(writeText).toHaveBeenCalledWith('Heading text\n\nParagraph text');
    expect(copyBtn?.textContent).toContain('Copied');
    expect(root.querySelector('#cx-toast')?.textContent).toContain('已复制');

    // Without a clipboard API, fall back to execCommand and never throw.
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', {
      value: execCommand,
      configurable: true
    });
    copyBtn?.click();
    await flush();
    expect(execCommand).toHaveBeenCalledWith('copy');

    Object.defineProperty(document, 'execCommand', { value: undefined, configurable: true });
    copyBtn?.click();
    await flush();
    expect(root.querySelector('#cx-toast')?.textContent).toContain('复制失败');
  });

  it('joins split list continuations when copying and keeps continuation markup', async () => {
    installChromeSettings({ typewriterCharsPerFrame: 0 });
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true
    });
    const emitRef: { current: ((blocks: ContentBlock[]) => void) | null } = { current: null };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={makeAdapter('mock-site', emitRef)} />, root);
    await flush();

    emitRef.current!([
      { type: 'list', items: ['first half'] },
      { type: 'list', items: [' second half'], continuation: true },
      { type: 'p', text: 'After' }
    ]);
    await flush();

    expect(root.querySelector('.cx-list-continuation')?.getAttribute('data-continuation')).toBe(
      'true'
    );
    root.querySelector<HTMLButtonElement>('.cx-copy-btn')?.click();
    await flush();
    expect(writeText).toHaveBeenCalledWith('first half second half\n\nAfter');
  });

  it('tracks reader cursor across repeated prev/next flips and spontaneous redraws without duplicating turns', async () => {
    installChromeSettings({ typewriterCharsPerFrame: 0 });
    let emitBlocks: ((blocks: ContentBlock[]) => void) | null = null;
    const pages = [
      [{ type: 'p' as const, text: 'Page one unique content for cursor verification' }],
      [{ type: 'p' as const, text: 'Page two unique content for cursor verification' }],
      [{ type: 'p' as const, text: 'Page three unique content for cursor verification' }]
    ];
    let idx = 0;

    const adapter: SourceAdapter = {
      id: 'weread',
      name: 'Mock WeRead',
      mode: 'reader',
      match: () => true,
      start: (emit) => {
        emitBlocks = emit;
      },
      next: () => {
        if (idx < pages.length - 1) {
          idx += 1;
          // Simulate slight canvas redraw drift on revisit of page 3
          const variant =
            idx === 2 && revisitCount > 0
              ? [{ type: 'p' as const, text: 'Page three redrawn slightly differently on revisit' }]
              : pages[idx];
          emitBlocks?.(variant);
        }
      },
      prev: () => {
        if (idx > 0) {
          idx -= 1;
          emitBlocks?.(pages[idx]);
        }
      },
      getCurrentChapter: () => '第一章',
      getTheme: () => 'dark'
    };

    let revisitCount = 0;
    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={adapter} />, root);
    await flush();

    // Initial page 1
    emitBlocks!(pages[0]);
    await flush();

    const nextBtn = () => root.querySelector<HTMLButtonElement>('#cx-next-pill');
    const prevBtn = () => root.querySelector<HTMLButtonElement>('#cx-prev-pill');

    // Flip forward to page 2 and page 3
    nextBtn()?.click();
    await flush();
    nextBtn()?.click();
    await flush();
    expect(root.querySelectorAll('.cx-turn')).toHaveLength(3);

    // Flip back to page 2, then forward to page 3 with slightly altered canvas text
    revisitCount += 1;
    prevBtn()?.click();
    await flush();
    nextBtn()?.click();
    await flush();

    // Must still have exactly 3 turns in order 1 -> 2 -> 3, with slot 3 updated in-place
    const turns = Array.from(root.querySelectorAll('.cx-turn'));
    expect(turns).toHaveLength(3);
    expect(turns[0].textContent).toContain('ctx #1');
    expect(turns[1].textContent).toContain('ctx #2');
    expect(turns[2].textContent).toContain('ctx #3');
    expect(turns[2].textContent).toContain('redrawn slightly differently');

    // Spontaneous redraw without pagination must refresh slot 3 in-place, not append #4
    emitBlocks!([{ type: 'p', text: 'Page three spontaneous repaint without user flip' }]);
    await flush();
    const afterRedraw = Array.from(root.querySelectorAll('.cx-turn'));
    expect(afterRedraw).toHaveLength(3);
    expect(afterRedraw[2].textContent).toContain('spontaneous repaint');
  });

  it('supports hold-Space peek while boss overlay is open and keeps blur auto-boss in-page', async () => {
    installChromeSettings({ autoBossOnBlur: true, bossUrl: 'https://example.com/work' });
    const emitRef: { current: ((blocks: ContentBlock[]) => void) | null } = { current: null };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={makeAdapter('mock-site', emitRef)} />, root);
    await flush();

    // Blur auto-boss must open the in-page overlay even when bossUrl is configured.
    window.dispatchEvent(new Event('blur'));
    await flush();
    const overlay = root.querySelector<HTMLElement>('#cx-boss-overlay');
    expect(overlay?.classList.contains('cx-open')).toBe(true);
    expect(overlay?.classList.contains('cx-peeking')).toBe(false);

    // Hold Space to peek, release Space to cover immediately.
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
    await flush();
    expect(overlay?.classList.contains('cx-peeking')).toBe(true);

    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', bubbles: true }));
    await flush();
    expect(overlay?.classList.contains('cx-peeking')).toBe(false);
  });

  it('supports slash commands, chapter cross-fade, Alt typography shortcuts, and inline boundary notices', async () => {
    const { read } = installChromeSettings({
      fontSizePx: 15,
      chatWidthPx: 780,
      typewriterCharsPerFrame: 0
    });
    let emitRef: ((blocks: ContentBlock[]) => void) | null = null;
    const selectChapter = vi.fn();
    const openNextBook = vi.fn();

    const mockAdapter: SourceAdapter = {
      id: 'local-reader',
      name: 'Local Reader',
      mode: 'reader',
      match: () => true,
      start: (emit) => {
        emitRef = emit;
      },
      next: () => {},
      prev: () => {},
      isAtEnd: () => true,
      nextSource: () => ({ label: 'book-2.epub', open: openNextBook }),
      getChapters: () => [
        { index: 0, title: '第一章 起源', active: true },
        { index: 1, title: '第二章 演进', active: false }
      ],
      selectChapter
    };

    root = document.createElement('div');
    document.body.appendChild(root);
    render(<ReaderApp adapter={mockAdapter} />, root);
    await flush();

    emitRef!([{ type: 'p', text: '第一章正文内容' }]);
    await flush();

    // Slash command /ch 2 triggers chapter switch while keeping previous content faded until new blocks arrive
    const input = root.querySelector<HTMLTextAreaElement>('#cx-composer-input')!;
    input.value = '/ch 2';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flush();

    expect(selectChapter).toHaveBeenCalledWith(1);
    expect(root.querySelector('#cx-chat-feed')?.classList.contains('cx-feed-switching')).toBe(true);
    expect(root.querySelectorAll('.cx-turn')).toHaveLength(1);

    // Emitting chapter 2 blocks replaces old turns and clears switching state
    emitRef!([{ type: 'p', text: '第二章全新正文' }]);
    await flush();
    expect(root.querySelector('#cx-chat-feed')?.classList.contains('cx-feed-switching')).toBe(
      false
    );
    expect(root.textContent).toContain('第二章全新正文');
    expect(root.textContent).not.toContain('第一章正文内容');

    // Alt+= increases font size and Alt+W cycles chat width
    window.dispatchEvent(
      new KeyboardEvent('keydown', { altKey: true, code: 'Equal', bubbles: true })
    );
    window.dispatchEvent(
      new KeyboardEvent('keydown', { altKey: true, code: 'KeyW', bubbles: true })
    );
    await flush();
    expect(document.documentElement.style.getPropertyValue('--cx-font-size')).toBe('16px');
    expect(document.documentElement.style.getPropertyValue('--cx-chat-width')).toBe('920px');
    expect(read().fontSizePx).toBe(16);
    expect(read().chatWidthPx).toBe(920);

    // Slash command /help renders inline system notice
    input.value = '/help';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flush();
    expect(root.querySelector('#cx-system-notice')?.textContent).toContain('/ch');
  });
});
