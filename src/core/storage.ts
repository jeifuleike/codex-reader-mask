import type { ReaderSettings } from '../types/adapter';

const MASK_PREF_KEY = 'cx_reader_mask_chapters_v1';
const SETTINGS_KEY = 'cx_reader_settings_v1';

export const DEFAULT_SETTINGS: ReaderSettings = {
  maskChapters: true,
  enabled: true,
  typewriterCharsPerFrame: 4
};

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

export async function loadSettings(): Promise<ReaderSettings> {
  const fallback: ReaderSettings = {
    ...DEFAULT_SETTINGS,
    maskChapters: loadLocalMaskPref()
  };
  if (!hasChromeStorage()) return fallback;

  try {
    const result = await chrome.storage.local.get(SETTINGS_KEY);
    const stored = result?.[SETTINGS_KEY] as Partial<ReaderSettings> | undefined;
    if (!stored || typeof stored !== 'object') return fallback;
    return {
      maskChapters:
        typeof stored.maskChapters === 'boolean' ? stored.maskChapters : fallback.maskChapters,
      enabled: typeof stored.enabled === 'boolean' ? stored.enabled : DEFAULT_SETTINGS.enabled,
      typewriterCharsPerFrame:
        typeof stored.typewriterCharsPerFrame === 'number' && stored.typewriterCharsPerFrame >= 1
          ? Math.min(20, Math.round(stored.typewriterCharsPerFrame))
          : DEFAULT_SETTINGS.typewriterCharsPerFrame
    };
  } catch {
    return fallback;
  }
}

export async function saveSettings(patch: Partial<ReaderSettings>): Promise<ReaderSettings> {
  const current = await loadSettings();
  const next: ReaderSettings = { ...current, ...patch };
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
      onChange({ ...DEFAULT_SETTINGS, ...raw });
    }
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
