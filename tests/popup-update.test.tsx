import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UpdatePanel } from '../entrypoints/popup/UpdatePanel';
import { PopupApp, type PopupAppProps } from '../entrypoints/popup/main';
import { normalizeSettings } from '../src/core/storage';
import type { UpdateStorage } from '../src/core/update-checker';
import type { ReaderSettings } from '../src/types/adapter';

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

const SETTINGS_KEY = 'cx_reader_settings_v1';

interface ChromeSettingsHarness {
  read: () => ReaderSettings;
  failures: { get: boolean; set: boolean };
}

/** Minimal chrome.storage.local double that persists what saveSettings writes. */
function installChromeSettings(
  initial: Partial<ReaderSettings> = {},
  failures: { get?: boolean; set?: boolean } = {}
): ChromeSettingsHarness {
  let stored = normalizeSettings(initial);
  const failureFlags = { get: Boolean(failures.get), set: Boolean(failures.set) };
  (globalThis as { chrome?: unknown }).chrome = {
    storage: {
      local: {
        get: async (key: string) => {
          if (failureFlags.get) throw new Error('storage read failed');
          return { [key]: stored };
        },
        set: async (values: Record<string, unknown>) => {
          if (failureFlags.set) throw new Error('storage write failed');
          const next = values[SETTINGS_KEY];
          if (next && typeof next === 'object') stored = normalizeSettings(next as ReaderSettings);
        }
      },
      onChanged: {
        addListener: () => {},
        removeListener: () => {}
      }
    }
  };
  return { read: () => stored, failures: failureFlags };
}

function findSegment(root: HTMLElement, selector: string): HTMLButtonElement | undefined {
  return Array.from(root.querySelectorAll<HTMLButtonElement>(selector)).find(Boolean);
}

function memoryStorage(): UpdateStorage {
  const data = new Map<string, unknown>();
  return {
    async get(key) {
      return data.get(key);
    },
    async set(key, value) {
      data.set(key, value);
    }
  };
}

const COMMIT_SHA = 'feedface1234';

const CHANGELOG = [
  '## [3.1.0] - 2025-01-02',
  '',
  '- 新增每日检查 GitHub main 分支更新',
  '- <img src=x onerror="window.__xss=1"> 纯文本安全渲染'
].join('\n');

function mockFetch(): typeof fetch {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('api.github.com')) {
      return new Response(
        JSON.stringify({
          sha: COMMIT_SHA,
          commit: {
            message: 'feat: 更新日志',
            committer: { date: '2025-01-02T03:04:05Z' }
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(CHANGELOG, { status: 200 });
  }) as unknown as typeof fetch;
}

describe('Popup UpdatePanel', () => {
  let root: HTMLDivElement;

  afterEach(() => {
    if (root) {
      render(null, root);
      root.remove();
    }
    vi.restoreAllMocks();
  });

  it('shows update status, renders changelog as plain text, and copies the update command', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true
    });

    root = document.createElement('div');
    document.body.appendChild(root);
    render(
      <UpdatePanel
        checkerOptions={{
          localVersion: '3.0.0',
          storage: memoryStorage(),
          fetchImpl: mockFetch()
        }}
      />,
      root
    );
    await flush();

    expect(root.textContent).toContain('发现新版本');
    expect(root.textContent).toContain('最新版本 v3.1.0');
    expect(root.textContent).toContain('新增每日检查 GitHub main 分支更新');

    // Malicious HTML from the remote changelog must stay inert text.
    expect(root.querySelector('.popup-changelog img')).toBeNull();
    expect((window as unknown as { __xss?: number }).__xss).toBeUndefined();

    const links = Array.from(root.querySelectorAll<HTMLAnchorElement>('.popup-link'));
    expect(links[0]?.getAttribute('href')).toBe('https://github.com/jeifuleike/codex-reader-mask');
    expect(links[0]?.getAttribute('rel')).toContain('noopener');

    const releaseLink = links.find((link) => link.textContent?.includes('前往 Release 下载安装包'));
    expect(releaseLink?.getAttribute('href')).toBe(
      'https://github.com/jeifuleike/codex-reader-mask/releases/latest'
    );
    expect(releaseLink?.getAttribute('target')).toBe('_blank');
    expect(releaseLink?.getAttribute('rel')).toContain('noopener');

    const copyBtn = Array.from(root.querySelectorAll<HTMLButtonElement>('.popup-action')).find(
      (btn) => btn.textContent?.includes('复制更新命令')
    );
    expect(copyBtn).toBeTruthy();
    copyBtn?.click();
    await flush();

    expect(writeText).toHaveBeenCalledWith('git pull && pnpm install && pnpm run build');
    expect(root.textContent).toContain('已复制');
  });

  it('renders a readable error state when the update check fails', async () => {
    const failingFetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;

    root = document.createElement('div');
    document.body.appendChild(root);
    render(
      <UpdatePanel
        checkerOptions={{
          localVersion: '3.0.0',
          storage: memoryStorage(),
          fetchImpl: failingFetch
        }}
      />,
      root
    );
    await flush();

    expect(root.textContent).toContain('检查失败');
    expect(root.querySelector('.popup-alert')?.textContent).toContain('网络异常');
  });
});

describe('PopupApp control panel', () => {
  let root: HTMLDivElement;

  afterEach(() => {
    if (root) {
      render(null, root);
      root.remove();
    }
    (globalThis as { chrome?: unknown }).chrome = undefined;
    localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function mount(
    detect: () => Promise<string | null>,
    overrides: Pick<PopupAppProps, 'loadSettingsImpl' | 'saveSettingsImpl'> = {}
  ): Promise<void> {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('offline');
      })
    );
    root = document.createElement('div');
    document.body.appendChild(root);
    render(<PopupApp detectActiveUrl={detect} {...overrides} />, root);
    await flush();
  }

  it('detects the active site, flags it, and toggles per-site switches via disabledAdapters', async () => {
    const harness = installChromeSettings();
    await mount(async () => 'https://weread.qq.com/web/reader/abc123');

    expect(root.textContent).toContain('已识别：微信读书 · 阅读页');
    const rows = Array.from(root.querySelectorAll<HTMLElement>('.popup-site-row'));
    expect(rows.map((row) => row.dataset.adapterId)).toEqual([
      'weread',
      'weread-search',
      'twitter'
    ]);
    const currentRow = rows.find((row) => row.dataset.adapterId === 'weread');
    expect(currentRow?.textContent).toContain('当前');

    const wereadToggle = currentRow?.querySelector<HTMLButtonElement>('.popup-toggle');
    expect(wereadToggle?.textContent).toBe('ON');
    wereadToggle?.click();
    await flush();

    expect(harness.read().disabledAdapters).toEqual(['weread']);
    expect(wereadToggle?.textContent).toBe('OFF');

    wereadToggle?.click();
    await flush();
    expect(harness.read().disabledAdapters).toEqual([]);
    expect(wereadToggle?.textContent).toBe('ON');
  });

  it('degrades gracefully to the built-in site list when the tab URL is unavailable', async () => {
    installChromeSettings();
    await mount(async () => null);

    expect(root.textContent).toContain('无法读取当前标签页 URL');
    expect(root.textContent).toContain('未获得标签页读取权限');
    expect(root.querySelectorAll('.popup-site-row')).toHaveLength(3);
    expect(root.querySelectorAll('.popup-badge')).toHaveLength(0);
  });

  it('syncs theme, width, font size, and typewriter speed controls to settings', async () => {
    const harness = installChromeSettings({ typewriterCharsPerFrame: 0 });
    await mount(async () => null);

    const speedInput = root.querySelector<HTMLInputElement>('.popup-range');
    expect(speedInput?.min).toBe('0');
    expect(speedInput?.max).toBe('12');
    expect(root.querySelector('.popup-speed-value')?.textContent).toBe('关闭 / 秒出');

    findSegment(root, '.popup-segment[data-theme="light"]')?.click();
    await flush();
    expect(harness.read().themeOverride).toBe('light');
    expect(
      findSegment(root, '.popup-segment[data-theme="light"]')?.classList.contains('is-active')
    ).toBe(true);

    findSegment(root, '.popup-segment[data-width="920"]')?.click();
    await flush();
    expect(harness.read().chatWidthPx).toBe(920);

    const beforeFont = harness.read().fontSizePx;
    findSegment(root, 'button[aria-label="增大字号"]')?.click();
    await flush();
    expect(harness.read().fontSizePx).toBe(Math.min(18, beforeFont + 1));

    findSegment(root, 'button[aria-label="减小字号"]')?.click();
    await flush();
    expect(harness.read().fontSizePx).toBe(beforeFont);

    if (speedInput) {
      speedInput.value = '7';
      speedInput.dispatchEvent(new Event('input', { bubbles: true }));
      await flush();
      expect(harness.read().typewriterCharsPerFrame).toBe(7);
      expect(root.querySelector('.popup-speed-value')?.textContent).toBe('7 字/帧');
    }
  });

  it('syncs custom mask title, image shield mode, and custom boss scene fields in real time', async () => {
    const harness = installChromeSettings();
    await mount(async () => null);

    const titleInput = root.querySelector<HTMLInputElement>('input[aria-label="自定义伪装标题"]');
    expect(titleInput).toBeTruthy();
    if (titleInput) {
      titleInput.value = 'Infra Review Notes';
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
      await flush();
      expect(harness.read().customMaskTitle).toBe('Infra Review Notes');
    }

    const blurBtn = findSegment(root, '.popup-segment[data-image-shield="blur"]');
    blurBtn?.click();
    await flush();
    expect(harness.read().imageShieldMode).toBe('blur');
    expect(
      findSegment(root, '.popup-segment[data-image-shield="blur"]')?.classList.contains('is-active')
    ).toBe(true);

    findSegment(root, '.popup-segment[data-image-shield="collapse"]')?.click();
    await flush();
    expect(harness.read().imageShieldMode).toBe('collapse');

    const subtitle = root.querySelector<HTMLInputElement>('input[aria-label="自定义场景副标题"]');
    const language = root.querySelector<HTMLInputElement>('input[aria-label="自定义场景语言"]');
    const prompt = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="自定义场景提问"]');
    const code = root.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="自定义场景代码片段"]'
    );
    expect(subtitle && language && prompt && code).toBeTruthy();

    if (subtitle && language && prompt && code) {
      subtitle.value = '支付对账排查';
      subtitle.dispatchEvent(new Event('input', { bubbles: true }));
      await flush();
      language.value = 'SQL';
      language.dispatchEvent(new Event('input', { bubbles: true }));
      await flush();
      prompt.value = '如何定位对账差异？';
      prompt.dispatchEvent(new Event('input', { bubbles: true }));
      await flush();
      code.value = 'SELECT 1;';
      code.dispatchEvent(new Event('input', { bubbles: true }));
      await flush();

      expect(harness.read().customBossScene).toEqual({
        subtitle: '支付对账排查',
        language: 'SQL',
        userPrompt: '如何定位对账差异？',
        code: 'SELECT 1;'
      });
    }

    const resetBtn = root.querySelector<HTMLButtonElement>('.popup-scene-reset');
    resetBtn?.click();
    await flush();
    expect(harness.read().customBossScene).toBeNull();
    expect(
      root.querySelector<HTMLInputElement>('input[aria-label="自定义场景副标题"]')?.value
    ).toBe('');

    // Clearing the custom mask title falls back to an empty stored value.
    const titleAfter = root.querySelector<HTMLInputElement>('input[aria-label="自定义伪装标题"]');
    if (titleAfter) {
      titleAfter.value = '';
      titleAfter.dispatchEvent(new Event('input', { bubbles: true }));
      await flush();
      expect(harness.read().customMaskTitle).toBe('');
    }
  });

  it('keeps in-progress draft edits when the settings load resolves late', async () => {
    const harness = installChromeSettings({
      customMaskTitle: 'Stored Mask Title',
      customBossScene: {
        subtitle: 'Stored Subtitle',
        language: 'Python',
        userPrompt: 'Stored Prompt',
        code: 'print(1)'
      }
    });
    const staleLoaded = harness.read();
    let resolveLoad: (settings: ReaderSettings) => void = () => {};
    const loadPromise = new Promise<ReaderSettings>((resolve) => {
      resolveLoad = resolve;
    });

    await mount(async () => null, {
      loadSettingsImpl: () => loadPromise
    });

    const titleInput = root.querySelector<HTMLInputElement>('input[aria-label="自定义伪装标题"]');
    const subtitleInput = root.querySelector<HTMLInputElement>(
      'input[aria-label="自定义场景副标题"]'
    );
    expect(titleInput && subtitleInput).toBeTruthy();
    if (!titleInput || !subtitleInput) return;

    titleInput.value = 'Typed Title';
    titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    subtitleInput.value = 'Typed Subtitle';
    subtitleInput.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();

    resolveLoad(staleLoaded);
    await flush();

    expect(root.querySelector<HTMLInputElement>('input[aria-label="自定义伪装标题"]')?.value).toBe(
      'Typed Title'
    );
    expect(
      root.querySelector<HTMLInputElement>('input[aria-label="自定义场景副标题"]')?.value
    ).toBe('Typed Subtitle');
    expect(harness.read().customMaskTitle).toBe('Typed Title');
    expect(harness.read().customBossScene?.subtitle).toBe('Typed Subtitle');
  });

  it('clamps the font size stepper at the 13px and 18px bounds', async () => {
    const harness = installChromeSettings({ fontSizePx: 18 });
    await mount(async () => null);

    const increase = findSegment(root, 'button[aria-label="增大字号"]');
    expect(increase?.disabled).toBe(true);
    increase?.click();
    await flush();
    expect(harness.read().fontSizePx).toBe(18);

    findSegment(root, 'button[aria-label="减小字号"]')?.click();
    await flush();
    expect(harness.read().fontSizePx).toBe(17);
  });

  it('surfaces a load failure instead of leaving an unhandled rejection', async () => {
    installChromeSettings({}, { get: true });
    await mount(async () => null);

    expect(root.querySelector('.popup-settings-error')?.textContent).toContain('读取设置失败');
    // Defaults stay rendered so the panel remains usable.
    expect(root.querySelector('.popup-speed-value')?.textContent).toBe('4 字/帧');
  });

  it('rolls back the UI and reports a failed save, then keeps the queue usable', async () => {
    const harness = installChromeSettings({ enabled: true }, { set: true });
    await mount(async () => null);

    const findEnabledToggle = () =>
      Array.from(root.querySelectorAll<HTMLButtonElement>('.popup-toggle')).find(
        (btn) => btn.textContent === 'ON'
      );

    const toggle = findEnabledToggle();
    expect(toggle).toBeTruthy();
    toggle?.click();
    await flush();

    expect(root.querySelector('.popup-settings-error')?.textContent).toContain('保存设置失败');
    // The rejected change must not be shown as applied, and storage stays untouched.
    expect(findEnabledToggle()).toBeTruthy();
    expect(harness.read().enabled).toBe(true);

    // Recover once storage writes succeed again so the queued chain stays usable.
    harness.failures.set = false;

    findEnabledToggle()?.click();
    await flush();

    expect(root.querySelector('.popup-settings-error')).toBeNull();
    expect(harness.read().enabled).toBe(false);
    expect(
      Array.from(root.querySelectorAll<HTMLButtonElement>('.popup-toggle')).some(
        (btn) => btn.textContent === 'OFF'
      )
    ).toBe(true);
  });
});
