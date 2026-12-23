import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CUSTOM_BOSS_SCENE_ID,
  MASK_TITLE,
  MASK_TITLE_MAX_LENGTH,
  createCustomBossScene,
  normalizeCustomMaskTitle,
  resolveMaskTitle
} from '../src/config/disguise';
import {
  DEFAULT_SETTINGS,
  SETTINGS_LIMITS,
  isShellEnabled,
  loadSettings,
  loadSettingsOrThrow,
  normalizeSettings,
  observeSettings,
  resolveTheme,
  saveSettings,
  saveSettingsOrThrow
} from '../src/core/storage';
import { TitleMaskController } from '../src/core/title-mask';
import type { ReaderSettings } from '../src/types/adapter';

type ChromeMock = {
  storage: {
    local: { get: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> };
    onChanged: { addListener: ReturnType<typeof vi.fn>; removeListener: ReturnType<typeof vi.fn> };
  };
};

let chromeMock: ChromeMock | null = null;

function installChrome(stored?: unknown): ChromeMock {
  const get = vi.fn(async (key: string) => (stored === undefined ? {} : { [key]: stored }));
  const set = vi.fn(async () => {});
  const mock: ChromeMock = {
    storage: {
      local: { get, set },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() }
    }
  };
  (globalThis as { chrome?: unknown }).chrome = mock;
  chromeMock = mock;
  return mock;
}

function installFailingChrome(failures: { get?: boolean; set?: boolean } = {}): ChromeMock {
  const failGet = failures.get ?? true;
  const failSet = failures.set ?? true;
  const get = vi.fn(async (key: string) => {
    if (failGet) throw new Error('storage read failed');
    return {};
  });
  const set = vi.fn(async () => {
    if (failSet) throw new Error('storage write failed');
  });
  const mock: ChromeMock = {
    storage: {
      local: { get, set },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() }
    }
  };
  (globalThis as { chrome?: unknown }).chrome = mock;
  chromeMock = mock;
  return mock;
}

afterEach(() => {
  (globalThis as { chrome?: unknown }).chrome = undefined;
  chromeMock = null;
  localStorage.clear();
});

const LEGACY: Partial<ReaderSettings> = {
  maskChapters: false,
  enabled: true,
  typewriterCharsPerFrame: 0
};

describe('normalizeSettings', () => {
  it('returns the documented defaults when nothing is stored', () => {
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toMatchObject({
      maskChapters: true,
      enabled: true,
      typewriterCharsPerFrame: 4,
      fontSizePx: 15,
      lineHeight: 1.85,
      chatWidthPx: 780,
      themeOverride: 'auto',
      sidebarCollapsed: false,
      disabledAdapters: [],
      customMaskTitle: '',
      customBossScene: null,
      imageShieldMode: 'off',
      autoScrollSpeed: 36
    });
  });

  it('normalizes the new custom mask title, boss scene, image shield and auto-scroll fields', () => {
    expect(normalizeSettings({ customMaskTitle: '  Work Notes  ' }).customMaskTitle).toBe(
      'Work Notes'
    );
    expect(normalizeSettings({ customMaskTitle: 42 as unknown as string }).customMaskTitle).toBe(
      ''
    );
    expect(
      normalizeSettings({ customMaskTitle: 'x'.repeat(MASK_TITLE_MAX_LENGTH + 20) }).customMaskTitle
        .length
    ).toBe(MASK_TITLE_MAX_LENGTH);

    const scene = normalizeSettings({
      customBossScene: {
        subtitle: '  自定义标题  ',
        language: ' TypeScript ',
        userPrompt: '  解释这段代码  ',
        code: '  const a = 1;  '
      }
    }).customBossScene;
    expect(scene).toEqual({
      subtitle: '自定义标题',
      language: 'TypeScript',
      userPrompt: '解释这段代码',
      code: 'const a = 1;'
    });
    expect(
      normalizeSettings({ customBossScene: 'nope' as unknown as ReaderSettings['customBossScene'] })
        .customBossScene
    ).toBeNull();
    expect(
      normalizeSettings({
        customBossScene: { subtitle: ' ', language: '', userPrompt: ' ', code: '' }
      }).customBossScene
    ).toBeNull();

    expect(normalizeSettings({ imageShieldMode: 'blur' }).imageShieldMode).toBe('blur');
    expect(normalizeSettings({ imageShieldMode: 'collapse' }).imageShieldMode).toBe('collapse');
    expect(
      normalizeSettings({
        imageShieldMode: 'mosaic' as unknown as ReaderSettings['imageShieldMode']
      }).imageShieldMode
    ).toBe('off');

    expect(normalizeSettings({ autoScrollSpeed: 1 }).autoScrollSpeed).toBe(
      SETTINGS_LIMITS.autoScrollSpeed.min
    );
    expect(normalizeSettings({ autoScrollSpeed: 999 }).autoScrollSpeed).toBe(
      SETTINGS_LIMITS.autoScrollSpeed.max
    );
    expect(normalizeSettings({ autoScrollSpeed: 47.6 }).autoScrollSpeed).toBe(48);
    expect(
      normalizeSettings({ autoScrollSpeed: 'fast' as unknown as number }).autoScrollSpeed
    ).toBe(36);
    expect(normalizeSettings({ autoScrollSpeed: Number.POSITIVE_INFINITY }).autoScrollSpeed).toBe(
      36
    );
  });

  it('loads legacy records that only carry the original three fields', () => {
    const settings = normalizeSettings(LEGACY);
    expect(settings).toEqual({
      ...DEFAULT_SETTINGS,
      maskChapters: false,
      typewriterCharsPerFrame: 0
    });
  });

  it('keeps 0 for the typewriter but clamps every numeric field into range', () => {
    expect(normalizeSettings({ typewriterCharsPerFrame: 0 }).typewriterCharsPerFrame).toBe(0);
    expect(normalizeSettings({ typewriterCharsPerFrame: 99 }).typewriterCharsPerFrame).toBe(20);
    expect(normalizeSettings({ typewriterCharsPerFrame: -8 }).typewriterCharsPerFrame).toBe(0);
    expect(normalizeSettings({ fontSizePx: 9 }).fontSizePx).toBe(13);
    expect(normalizeSettings({ fontSizePx: 24 }).fontSizePx).toBe(18);
    expect(normalizeSettings({ lineHeight: 1.1 }).lineHeight).toBe(1.5);
    expect(normalizeSettings({ lineHeight: 3 }).lineHeight).toBe(2.2);
    expect(normalizeSettings({ chatWidthPx: 400 }).chatWidthPx).toBe(620);
    expect(normalizeSettings({ chatWidthPx: 2400 }).chatWidthPx).toBe(980);
  });

  it('falls back to defaults for malformed values instead of throwing', () => {
    const malformed = {
      maskChapters: 'yes',
      enabled: 1,
      typewriterCharsPerFrame: Number.NaN,
      fontSizePx: 'large',
      lineHeight: null,
      chatWidthPx: undefined,
      themeOverride: 'sepia',
      sidebarCollapsed: 'true',
      disabledAdapters: 'weread'
    } as unknown as Partial<ReaderSettings>;

    expect(normalizeSettings(malformed)).toEqual(DEFAULT_SETTINGS);
  });

  it('normalizes theme override and the disabled adapter list', () => {
    expect(normalizeSettings({ themeOverride: 'light' }).themeOverride).toBe('light');
    expect(normalizeSettings({ themeOverride: 'dark' }).themeOverride).toBe('dark');

    const cleaned = normalizeSettings({
      disabledAdapters: ['weread', '', '  ', 'twitter', 'weread', 42] as unknown as string[]
    });
    expect(cleaned.disabledAdapters).toEqual(['weread', 'twitter']);
  });
});

describe('settings gating helpers', () => {
  it('disables the shell per adapter id without affecting other sites', () => {
    const settings = normalizeSettings({ disabledAdapters: ['weread'] });
    expect(isShellEnabled(settings, 'weread')).toBe(false);
    expect(isShellEnabled(settings, 'twitter')).toBe(true);
    expect(isShellEnabled(normalizeSettings({ enabled: false }), 'twitter')).toBe(false);
  });

  it('lets a forced theme win over the source site theme', () => {
    expect(resolveTheme(normalizeSettings({}), 'light')).toBe('light');
    expect(resolveTheme(normalizeSettings({}), 'dark')).toBe('dark');
    expect(resolveTheme(normalizeSettings({ themeOverride: 'light' }), 'dark')).toBe('light');
    expect(resolveTheme(normalizeSettings({ themeOverride: 'dark' }), 'light')).toBe('dark');
  });
});

describe('chrome.storage persistence', () => {
  it('loads a legacy stored record without errors and fills missing fields', async () => {
    installChrome(LEGACY);
    await expect(loadSettings()).resolves.toEqual({
      ...DEFAULT_SETTINGS,
      maskChapters: false,
      typewriterCharsPerFrame: 0
    });
  });

  it('falls back to defaults when no chrome storage is available', async () => {
    await expect(loadSettings()).resolves.toEqual(DEFAULT_SETTINGS);
  });

  it('persists a normalized patch, allowing a 0 typewriter speed', async () => {
    const mock = installChrome(LEGACY);
    const saved = await saveSettings({ typewriterCharsPerFrame: 0, fontSizePx: 99 });
    expect(saved.typewriterCharsPerFrame).toBe(0);
    expect(saved.fontSizePx).toBe(18);
    expect(mock.storage.local.set).toHaveBeenCalledTimes(1);
  });

  it('keeps the tolerant loadSettings fallback when storage reads fail', async () => {
    installFailingChrome();
    await expect(loadSettings()).resolves.toEqual(DEFAULT_SETTINGS);
  });

  it('keeps the tolerant saveSettings fallback when storage writes fail', async () => {
    installFailingChrome();
    const saved = await saveSettings({ enabled: false });
    expect(saved.enabled).toBe(false);
  });

  it('loadSettingsOrThrow rejects so callers can surface read failures', async () => {
    installFailingChrome();
    await expect(loadSettingsOrThrow()).rejects.toThrow('storage read failed');
  });

  it('saveSettingsOrThrow rejects so callers can surface write failures', async () => {
    const mock = installFailingChrome({ get: false });
    await expect(saveSettingsOrThrow({ enabled: false, maskChapters: false })).rejects.toThrow(
      'storage write failed'
    );
    expect(mock.storage.local.set).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('cx_reader_mask_chapters_v1')).toBeNull();
  });

  it('normalizes settings pushed through the storage change observer', async () => {
    const mock = installChrome(LEGACY);
    await loadSettings();
    const settingsKey = mock.storage.local.get.mock.calls[0][0] as string;
    const onChange = vi.fn();
    const stop = observeSettings(onChange);
    const listener = mock.storage.onChanged.addListener.mock.calls[0][0] as (
      changes: Record<string, { newValue?: unknown }>,
      area: string
    ) => void;

    listener({ [settingsKey]: { newValue: LEGACY } }, 'local');
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        maskChapters: false,
        typewriterCharsPerFrame: 0,
        fontSizePx: 15,
        themeOverride: 'auto',
        disabledAdapters: []
      })
    );

    stop();
    expect(mock.storage.onChanged.removeListener).toHaveBeenCalledWith(listener);
  });

  it('normalizes bossUrl safely and clamps pageMaxChars bounds', () => {
    expect(normalizeSettings({ bossUrl: 'github.com/org/repo' }).bossUrl).toBe(
      'https://github.com/org/repo'
    );
    expect(normalizeSettings({ bossUrl: 'http://localhost:3000/docs' }).bossUrl).toBe(
      'http://localhost:3000/docs'
    );
    expect(normalizeSettings({ bossUrl: 'javascript:alert(1)' }).bossUrl).toBe('');
    expect(normalizeSettings({ bossUrl: '   ' }).bossUrl).toBe('');

    expect(normalizeSettings({ pageMaxChars: 100 }).pageMaxChars).toBe(800);
    expect(normalizeSettings({ pageMaxChars: 99999 }).pageMaxChars).toBe(12000);
    expect(normalizeSettings({ pageMaxChars: 6000 }).pageMaxChars).toBe(6000);
  });

  it('fills new fields with defaults for legacy stored records and persists custom values', async () => {
    installChrome(LEGACY);
    const loaded = await loadSettings();
    expect(loaded.customMaskTitle).toBe('');
    expect(loaded.customBossScene).toBeNull();
    expect(loaded.imageShieldMode).toBe('off');
    expect(loaded.autoScrollSpeed).toBe(36);

    const saved = await saveSettings({
      customMaskTitle: '  Weekly Sync  ',
      imageShieldMode: 'blur',
      autoScrollSpeed: 200,
      customBossScene: {
        subtitle: 'Code Review',
        language: 'Go',
        userPrompt: 'Explain this handler',
        code: 'func main() {}'
      }
    });
    expect(saved.customMaskTitle).toBe('Weekly Sync');
    expect(saved.imageShieldMode).toBe('blur');
    expect(saved.autoScrollSpeed).toBe(SETTINGS_LIMITS.autoScrollSpeed.max);
    expect(saved.customBossScene?.subtitle).toBe('Code Review');
  });
});

describe('disguise helpers', () => {
  it('trims and length-limits the custom mask title with a safe fallback', () => {
    expect(normalizeCustomMaskTitle('  Hello  ')).toBe('Hello');
    expect(normalizeCustomMaskTitle(undefined)).toBe('');
    expect(normalizeCustomMaskTitle('x'.repeat(MASK_TITLE_MAX_LENGTH + 5))).toBe(
      'x'.repeat(MASK_TITLE_MAX_LENGTH)
    );
    expect(resolveMaskTitle('')).toBe(MASK_TITLE);
    expect(resolveMaskTitle('   ')).toBe(MASK_TITLE);
    expect(resolveMaskTitle('  Custom Title ')).toBe('Custom Title');
  });

  it('builds a custom boss scene without requiring HTML injection', () => {
    const scene = createCustomBossScene({
      subtitle: '  Debug Session ',
      language: 'Rust',
      userPrompt: '  Why does this borrow fail? ',
      code: 'fn main() {}'
    });
    expect(scene).not.toBeNull();
    expect(scene?.id).toBe(CUSTOM_BOSS_SCENE_ID);
    expect(scene?.subtitle).toBe('Debug Session');
    expect(scene?.language).toBe('Rust');
    expect(scene?.userPrompt).toBe('Why does this borrow fail?');
    expect(scene?.code).toBe('fn main() {}');
    expect(createCustomBossScene(null)).toBeNull();
    expect(
      createCustomBossScene({ subtitle: '', language: '', userPrompt: '', code: '' })
    ).toBeNull();
  });

  it('does not capture a coincidental mask title as the original title after remasking', () => {
    document.title = 'Original Host';
    const controller = new TitleMaskController();
    controller.start();
    expect(document.title).toBe(MASK_TITLE);

    controller.setHidden(true);
    expect(document.title).toBe('Original Host');

    document.title = MASK_TITLE;
    controller.setHidden(false);
    expect(document.title).toBe(MASK_TITLE);

    controller.setHidden(true);
    expect(document.title).toBe('Original Host');
    controller.dispose();
  });

  it('keeps the original title when the host coincidentally sets the mask title while hidden', () => {
    document.title = 'Original Host';
    const controller = new TitleMaskController();
    controller.start();
    controller.setHidden(true);

    document.title = MASK_TITLE;
    controller.setHidden(false);
    controller.setMaskTitle('Custom Mask');
    expect(document.title).toBe('Custom Mask');

    controller.setHidden(true);
    expect(document.title).toBe('Original Host');
    controller.dispose();
  });

  it('tracks only titles written by the controller across mask title changes', () => {
    document.title = 'Original Host';
    const controller = new TitleMaskController();
    controller.start();

    controller.setMaskTitle('Custom Mask');
    expect(document.title).toBe('Custom Mask');

    document.title = 'Host Title Changed';
    controller.setMaskTitle('Another Mask');
    expect(document.title).toBe('Another Mask');

    controller.setHidden(true);
    expect(document.title).toBe('Host Title Changed');
    controller.dispose();
  });

  it('applies a custom mask title through TitleMaskController and restores the original title', () => {
    document.title = 'Original Host';
    const controller = new TitleMaskController();
    controller.start();
    expect(document.title).toBe(MASK_TITLE);

    controller.setMaskTitle('  Custom Mask  ');
    expect(document.title).toBe('Custom Mask');

    controller.setHidden(true);
    expect(document.title).toBe('Original Host');

    controller.setHidden(false);
    controller.setMaskTitle('   ');
    expect(document.title).toBe(MASK_TITLE);
    controller.dispose();
  });
});
