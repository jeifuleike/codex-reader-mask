import { normalizeCustomBossScene, normalizeCustomMaskTitle } from '../config/disguise';
import type { ReaderSettings, ThemeOverride } from '../types/adapter';

const MASK_PREF_KEY = 'cx_reader_mask_chapters_v1';
const SETTINGS_KEY = 'cx_reader_settings_v1';

export const SETTINGS_LIMITS = {
  typewriterCharsPerFrame: { min: 0, max: 20 },
  pageMaxChars: { min: 800, max: 12000 },
  fontSizePx: { min: 13, max: 18 },
  lineHeight: { min: 1.5, max: 2.2 },
  chatWidthPx: { min: 620, max: 980 },
  autoScrollSpeed: { min: 10, max: 120 }
} as const;

export const DEFAULT_SETTINGS: ReaderSettings = {
  maskChapters: true,
  enabled: true,
  typewriterCharsPerFrame: 4,
  pageMaxChars: 3000,
  fontSizePx: 15,
  lineHeight: 1.85,
  chatWidthPx: 780,
  themeOverride: 'auto',
  sidebarCollapsed: false,
  autoBossOnBlur: false,
  bossUrl: '',
  disabledAdapters: [],
  customMaskTitle: '',
  customBossScene: null,
  imageShieldMode: 'off',
  autoScrollSpeed: 36
};

const IMAGE_SHIELD_MODES = ['off', 'blur', 'collapse'] as const;

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function normalizeThemeOverride(value: unknown, fallback: ThemeOverride): ThemeOverride {
  return value === 'dark' || value === 'light' || value === 'auto' ? value : fallback;
}

export function normalizeBossUrl(value: unknown, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return '';
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch {
    // Reject malformed URLs.
  }
  return fallback;
}

function normalizeDisabledAdapters(value: unknown, fallback: readonly string[]): string[] {
  if (!Array.isArray(value)) return [...fallback];
  const ids = value.filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
  return Array.from(new Set(ids));
}

function normalizeImageShieldMode(value: unknown, fallback: ReaderSettings['imageShieldMode']) {
  return IMAGE_SHIELD_MODES.includes(value as ReaderSettings['imageShieldMode'])
    ? (value as ReaderSettings['imageShieldMode'])
    : fallback;
}

export function normalizeSettings(
  raw: Partial<ReaderSettings> | undefined,
  fallback: ReaderSettings = DEFAULT_SETTINGS
): ReaderSettings {
  const stored = raw && typeof raw === 'object' ? raw : {};
  return {
    maskChapters:
      typeof stored.maskChapters === 'boolean' ? stored.maskChapters : fallback.maskChapters,
    enabled: typeof stored.enabled === 'boolean' ? stored.enabled : fallback.enabled,
    typewriterCharsPerFrame: Math.round(
      clampNumber(
        stored.typewriterCharsPerFrame,
        SETTINGS_LIMITS.typewriterCharsPerFrame.min,
        SETTINGS_LIMITS.typewriterCharsPerFrame.max,
        fallback.typewriterCharsPerFrame
      )
    ),
    pageMaxChars: Math.round(
      clampNumber(
        stored.pageMaxChars,
        SETTINGS_LIMITS.pageMaxChars.min,
        SETTINGS_LIMITS.pageMaxChars.max,
        fallback.pageMaxChars
      )
    ),
    fontSizePx: Math.round(
      clampNumber(
        stored.fontSizePx,
        SETTINGS_LIMITS.fontSizePx.min,
        SETTINGS_LIMITS.fontSizePx.max,
        fallback.fontSizePx
      )
    ),
    lineHeight: Number(
      clampNumber(
        stored.lineHeight,
        SETTINGS_LIMITS.lineHeight.min,
        SETTINGS_LIMITS.lineHeight.max,
        fallback.lineHeight
      ).toFixed(2)
    ),
    chatWidthPx: Math.round(
      clampNumber(
        stored.chatWidthPx,
        SETTINGS_LIMITS.chatWidthPx.min,
        SETTINGS_LIMITS.chatWidthPx.max,
        fallback.chatWidthPx
      )
    ),
    themeOverride: normalizeThemeOverride(stored.themeOverride, fallback.themeOverride),
    sidebarCollapsed:
      typeof stored.sidebarCollapsed === 'boolean'
        ? stored.sidebarCollapsed
        : fallback.sidebarCollapsed,
    autoBossOnBlur:
      typeof stored.autoBossOnBlur === 'boolean' ? stored.autoBossOnBlur : fallback.autoBossOnBlur,
    bossUrl: normalizeBossUrl(stored.bossUrl, fallback.bossUrl),
    disabledAdapters: normalizeDisabledAdapters(stored.disabledAdapters, fallback.disabledAdapters),
    customMaskTitle:
      stored.customMaskTitle === undefined
        ? fallback.customMaskTitle
        : normalizeCustomMaskTitle(stored.customMaskTitle),
    customBossScene:
      stored.customBossScene === undefined
        ? fallback.customBossScene
        : normalizeCustomBossScene(stored.customBossScene),
    imageShieldMode: normalizeImageShieldMode(stored.imageShieldMode, fallback.imageShieldMode),
    autoScrollSpeed: Math.round(
      clampNumber(
        stored.autoScrollSpeed,
        SETTINGS_LIMITS.autoScrollSpeed.min,
        SETTINGS_LIMITS.autoScrollSpeed.max,
        fallback.autoScrollSpeed
      )
    )
  };
}

/** Shell is active only when globally enabled and not disabled for this adapter id. */
export function isShellEnabled(settings: ReaderSettings, adapterId: string): boolean {
  return settings.enabled && !settings.disabledAdapters.includes(adapterId);
}

/** Resolves the effective theme, letting a forced override win over the source site theme. */
export function resolveTheme(
  settings: ReaderSettings,
  siteTheme: 'light' | 'dark'
): 'light' | 'dark' {
  return settings.themeOverride === 'auto' ? siteTheme : settings.themeOverride;
}

function hasChromeStorage(): boolean {
  return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
}

export function loadLocalMaskPref(): boolean {
  try {
    const val = localStorage.getItem(MASK_PREF_KEY);
    return val === null ? DEFAULT_SETTINGS.maskChapters : val === '1';
  } catch {
    return DEFAULT_SETTINGS.maskChapters;
  }
}

export function saveLocalMaskPref(val: boolean): void {
  try {
    localStorage.setItem(MASK_PREF_KEY, val ? '1' : '0');
  } catch {
    // Ignore storage quota / private mode errors
  }
}

function buildFallbackSettings(): ReaderSettings {
  return normalizeSettings({
    ...DEFAULT_SETTINGS,
    maskChapters: loadLocalMaskPref()
  });
}

/** Strict loader for callers (e.g. the popup) that need to surface storage read failures. */
export async function loadSettingsOrThrow(): Promise<ReaderSettings> {
  const fallback = buildFallbackSettings();
  if (!hasChromeStorage()) return fallback;

  const result = await chrome.storage.local.get(SETTINGS_KEY);
  const stored = result?.[SETTINGS_KEY] as Partial<ReaderSettings> | undefined;
  if (!stored || typeof stored !== 'object') return fallback;
  return normalizeSettings(stored, fallback);
}

export async function loadSettings(): Promise<ReaderSettings> {
  try {
    return await loadSettingsOrThrow();
  } catch {
    return buildFallbackSettings();
  }
}

/** Strict saver for callers (e.g. the popup) that need to surface storage write failures. */
export async function saveSettingsOrThrow(patch: Partial<ReaderSettings>): Promise<ReaderSettings> {
  const current = await loadSettingsOrThrow();
  const next = normalizeSettings({ ...current, ...patch }, current);
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  }
  saveLocalMaskPref(next.maskChapters);
  return next;
}

export async function saveSettings(patch: Partial<ReaderSettings>): Promise<ReaderSettings> {
  const current = await loadSettings();
  const next = normalizeSettings({ ...current, ...patch }, current);
  saveLocalMaskPref(next.maskChapters);
  if (hasChromeStorage()) {
    try {
      await chrome.storage.local.set({ [SETTINGS_KEY]: next });
    } catch {
      // Ignore extension context invalidation
    }
  }
  return next;
}

export function observeSettings(onChange: (settings: ReaderSettings) => void): () => void {
  if (!hasChromeStorage() || !chrome.storage?.onChanged) {
    return () => {};
  }
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string
  ): void => {
    if (areaName !== 'local' || !changes[SETTINGS_KEY]) return;
    const raw = changes[SETTINGS_KEY].newValue as Partial<ReaderSettings> | undefined;
    if (raw && typeof raw === 'object') {
      onChange(normalizeSettings(raw));
    }
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
