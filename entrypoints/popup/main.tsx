import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { registerBuiltinAdapters } from '../../src/adapters';
import {
  DEFAULT_SETTINGS,
  SETTINGS_LIMITS,
  loadSettingsOrThrow,
  saveSettingsOrThrow
} from '../../src/core/storage';
import type { ReaderSettings, ThemeOverride } from '../../src/types/adapter';
import { UpdatePanel } from './UpdatePanel';
import './popup.css';

const registry = registerBuiltinAdapters();

const SITE_LABELS: Record<string, string> = {
  weread: '微信读书 · 阅读页',
  'weread-search': '微信读书 · 搜书 / 书架',
  twitter: 'X / Twitter'
};

const THEME_OPTIONS: ReadonlyArray<{ value: ThemeOverride; label: string }> = [
  { value: 'auto', label: '跟随原站' },
  { value: 'dark', label: '深色' },
  { value: 'light', label: '浅色' }
];

const WIDTH_PRESETS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 660, label: '紧凑' },
  { value: 780, label: '标准' },
  { value: 920, label: '宽屏' }
];

function siteLabel(adapterId: string): string {
  return SITE_LABELS[adapterId] || adapterId;
}

function resolveActiveSite(url: string | null): string | null {
  if (!url) return null;
  try {
    return registry.resolveAdapter(url)?.id ?? null;
  } catch {
    return null;
  }
}

/** Reads the active tab URL only when the browser exposes it; otherwise degrades to null. */
export async function detectActiveTabUrl(): Promise<string | null> {
  if (typeof chrome === 'undefined' || typeof chrome.tabs?.query !== 'function') return null;
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const url = tabs?.[0]?.url;
    return typeof url === 'string' && url.length > 0 ? url : null;
  } catch {
    return null;
  }
}

const LOAD_SETTINGS_ERROR = '读取设置失败，当前显示默认设置';
const SAVE_SETTINGS_ERROR = '保存设置失败，已恢复为上次保存的值';

export interface PopupAppProps {
  detectActiveUrl?: () => Promise<string | null>;
  loadSettingsImpl?: () => Promise<ReaderSettings>;
  saveSettingsImpl?: (patch: Partial<ReaderSettings>) => Promise<ReaderSettings>;
  openLocalReaderImpl?: () => void;
}

function readPopupVersion(): string {
  if (typeof chrome !== 'undefined') {
    try {
      const version = chrome.runtime?.getManifest?.().version;
      if (version) return `v${version}`;
    } catch {
      // Extension context unavailable; fall back to default.
    }
  }
  return 'v3.2';
}

function openLocalReaderPage(): void {
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
    const url = chrome.runtime.getURL('/local-reader.html');
    if (chrome.tabs?.create) {
      chrome.tabs.create({ url });
      return;
    }
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(url, '_blank', 'noopener');
    }
    return;
  }
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open('/local-reader.html', '_blank', 'noopener');
  }
}

export function PopupApp({
  detectActiveUrl = detectActiveTabUrl,
  loadSettingsImpl = loadSettingsOrThrow,
  saveSettingsImpl = saveSettingsOrThrow,
  openLocalReaderImpl = openLocalReaderPage
}: PopupAppProps) {
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_SETTINGS);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [activeUrl, setActiveUrl] = useState<string | null>(null);
  const [detected, setDetected] = useState(false);
  const pendingSettingsRef = useRef<ReaderSettings>(DEFAULT_SETTINGS);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    let cancelled = false;
    void loadSettingsImpl()
      .then((loaded) => {
        if (cancelled) return;
        pendingSettingsRef.current = loaded;
        setSettings(loaded);
      })
      .catch(() => {
        if (cancelled) return;
        setSettingsError(LOAD_SETTINGS_ERROR);
      });
    return () => {
      cancelled = true;
    };
  }, [loadSettingsImpl]);

  useEffect(() => {
    let cancelled = false;
    void detectActiveUrl()
      .then((url) => {
        if (cancelled) return;
        setActiveUrl(url);
        setDetected(true);
      })
      .catch(() => {
        if (cancelled) return;
        setActiveUrl(null);
        setDetected(true);
      });
    return () => {
      cancelled = true;
    };
  }, [detectActiveUrl]);

  const queueUpdate = (apply: (current: ReaderSettings) => Partial<ReaderSettings>) => {
    saveQueueRef.current = saveQueueRef.current.then(async () => {
      try {
        const patch = apply(pendingSettingsRef.current);
        if (Object.keys(patch).length === 0) return;
        const next = await saveSettingsImpl(patch);
        pendingSettingsRef.current = next;
        setSettings(next);
        setSettingsError(null);
      } catch {
        // Roll the UI back to the last persisted value so it never shows an unsaved change.
        setSettings(pendingSettingsRef.current);
        setSettingsError(SAVE_SETTINGS_ERROR);
      }
    });
  };

  const update = (patch: Partial<ReaderSettings>) => {
    queueUpdate(() => patch);
  };

  const activeSiteId = resolveActiveSite(activeUrl);
  const statusText = !detected
    ? '正在检测当前标签页…'
    : activeSiteId
      ? `已识别：${siteLabel(activeSiteId)}`
      : activeUrl
        ? '当前站点暂未内置适配器'
        : '无法读取当前标签页 URL';

  const speedLabel =
    settings.typewriterCharsPerFrame === 0
      ? '关闭 / 秒出'
      : `${settings.typewriterCharsPerFrame} 字/帧`;

  const setFontSize = (delta: number) => {
    queueUpdate((current) => {
      const next = Math.min(
        SETTINGS_LIMITS.fontSizePx.max,
        Math.max(SETTINGS_LIMITS.fontSizePx.min, current.fontSizePx + delta)
      );
      return next === current.fontSizePx ? {} : { fontSizePx: next };
    });
  };

  const toggleSite = (adapterId: string) => {
    queueUpdate((current) => {
      const disabled = current.disabledAdapters;
      const next = disabled.includes(adapterId)
        ? disabled.filter((id) => id !== adapterId)
        : [...disabled, adapterId];
      return { disabledAdapters: next };
    });
  };

  return (
    <div class="popup-wrap">
      <div class="popup-head">
        <div class="popup-brand">
          <span class="popup-icon">&gt;_</span>
          <span>Codex Reader Mask</span>
        </div>
        <span class="popup-ver">{readPopupVersion()}</span>
      </div>

      {settingsError ? (
        <div class="popup-alert popup-settings-error" role="alert">
          {settingsError}
        </div>
      ) : null}

      <div class="popup-card">
        <div class="popup-row">
          <div>
            <div class="popup-label">启用伪装外壳</div>
            <div class="popup-sub">关闭后立即恢复原站视图</div>
          </div>
          <button
            type="button"
            class={settings.enabled ? 'popup-toggle is-on' : 'popup-toggle'}
            onClick={() => update({ enabled: !settings.enabled })}
          >
            {settings.enabled ? 'ON' : 'OFF'}
          </button>
        </div>

        <div class="popup-row">
          <div>
            <div class="popup-label">伪装章节标题</div>
            <div class="popup-sub">替换为技术排查会话标题</div>
          </div>
          <button
            type="button"
            class={settings.maskChapters ? 'popup-toggle is-on' : 'popup-toggle'}
            onClick={() => update({ maskChapters: !settings.maskChapters })}
          >
            {settings.maskChapters ? 'ON' : 'OFF'}
          </button>
        </div>

        <div class="popup-row popup-autoboss-row">
          <div>
            <div class="popup-label">失焦自动遮罩</div>
            <div class="popup-sub">窗口切走时自动拉起老板键</div>
          </div>
          <button
            type="button"
            aria-label="窗口失焦时自动打开老板键"
            class={settings.autoBossOnBlur ? 'popup-toggle is-on' : 'popup-toggle'}
            onClick={() => update({ autoBossOnBlur: !settings.autoBossOnBlur })}
          >
            {settings.autoBossOnBlur ? 'ON' : 'OFF'}
          </button>
        </div>
      </div>

      <div class="popup-card">
        <div class="popup-card-title">当前站点</div>
        <div class="popup-site-status">
          <span class={activeSiteId ? 'popup-status-dot is-active' : 'popup-status-dot'} />
          <span class="popup-site-current">{statusText}</span>
        </div>

        <div class="popup-site-list">
          {registry.listAdapters().map((adapter) => {
            const disabled = settings.disabledAdapters.includes(adapter.id);
            const isCurrent = adapter.id === activeSiteId;
            return (
              <div class="popup-row popup-site-row" data-adapter-id={adapter.id} key={adapter.id}>
                <div class="popup-site-meta">
                  <span class="popup-label">{siteLabel(adapter.id)}</span>
                  {isCurrent && <span class="popup-badge">当前</span>}
                </div>
                <button
                  type="button"
                  class={disabled ? 'popup-toggle' : 'popup-toggle is-on'}
                  title={disabled ? '点击在该站点启用伪装外壳' : '点击在该站点停用伪装外壳'}
                  aria-label={`${siteLabel(adapter.id)}：${disabled ? '启用' : '停用'}伪装外壳`}
                  onClick={() => toggleSite(adapter.id)}
                >
                  {disabled ? 'OFF' : 'ON'}
                </button>
              </div>
            );
          })}
        </div>

        {detected && !activeUrl && (
          <div class="popup-hint">未获得标签页读取权限，可按站点单独启停伪装外壳。</div>
        )}
      </div>

      <div class="popup-card">
        <div class="popup-card-title">排版与显示</div>

        <div class="popup-row">
          <div>
            <div class="popup-label">流式速度</div>
            <div class="popup-sub popup-speed-value">{speedLabel}</div>
          </div>
          <input
            type="range"
            class="popup-range"
            min={0}
            max={12}
            step={1}
            value={settings.typewriterCharsPerFrame}
            onInput={(e) =>
              update({ typewriterCharsPerFrame: Number((e.target as HTMLInputElement).value) })
            }
          />
        </div>

        <div class="popup-field">
          <div class="popup-label">主题模式</div>
          <div class="popup-segmented">
            {THEME_OPTIONS.map((option) => (
              <button
                type="button"
                key={option.value}
                data-theme={option.value}
                class={
                  settings.themeOverride === option.value
                    ? 'popup-segment is-active'
                    : 'popup-segment'
                }
                aria-pressed={settings.themeOverride === option.value}
                onClick={() => update({ themeOverride: option.value })}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div class="popup-field popup-field-inline">
          <div class="popup-label">字号</div>
          <div class="popup-stepper">
            <button
              type="button"
              class="popup-step-btn"
              aria-label="减小字号"
              disabled={settings.fontSizePx <= SETTINGS_LIMITS.fontSizePx.min}
              onClick={() => setFontSize(-1)}
            >
              −
            </button>
            <span class="popup-step-value">{settings.fontSizePx}px</span>
            <button
              type="button"
              class="popup-step-btn"
              aria-label="增大字号"
              disabled={settings.fontSizePx >= SETTINGS_LIMITS.fontSizePx.max}
              onClick={() => setFontSize(1)}
            >
              +
            </button>
          </div>
        </div>

        <div class="popup-field">
          <div class="popup-label">正文宽度</div>
          <div class="popup-segmented">
            {WIDTH_PRESETS.map((preset) => (
              <button
                type="button"
                key={preset.value}
                data-width={preset.value}
                class={
                  settings.chatWidthPx === preset.value
                    ? 'popup-segment is-active'
                    : 'popup-segment'
                }
                aria-pressed={settings.chatWidthPx === preset.value}
                title={`${preset.value}px`}
                onClick={() => update({ chatWidthPx: preset.value })}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div class="popup-card">
        <button
          type="button"
          class="popup-action popup-local-reader"
          onClick={() => openLocalReaderImpl()}
        >
          打开本地工作区（MD / TXT / EPUB / MOBI / AZW3 / 文件夹）
        </button>
      </div>

      <UpdatePanel />

      <div class="popup-card popup-shortcuts">
        <div class="popup-row">
          <span>老板键（代码遮罩）</span>
          <span class="popup-kbd">Alt + Q</span>
        </div>
        <div class="popup-row">
          <span>双击 Esc 唤起代码遮罩</span>
          <span class="popup-kbd">Esc ×2</span>
        </div>
        <div class="popup-row">
          <span>临时切换原站页面</span>
          <span class="popup-kbd">Alt + D</span>
        </div>
        <div class="popup-row">
          <span>补全当前段 / 翻页</span>
          <span class="popup-kbd">Enter</span>
        </div>
      </div>
    </div>
  );
}

const mountEl = document.getElementById('app');
if (mountEl) {
  render(<PopupApp />, mountEl);
}
