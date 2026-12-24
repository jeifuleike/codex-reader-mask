import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { registerBuiltinAdapters } from '../../src/adapters';
import {
  DEFAULT_SETTINGS,
  SETTINGS_LIMITS,
  loadSettingsOrThrow,
  normalizeBossUrl,
  saveSettingsOrThrow
} from '../../src/core/storage';
import type {
  CustomBossScene,
  ImageShieldMode,
  ReaderSettings,
  ThemeOverride
} from '../../src/types/adapter';
import { UpdatePanel } from './UpdatePanel';
import './popup.css';

const registry = registerBuiltinAdapters();

const SITE_LABELS: Record<string, string> = {
  weread: '微信读书 · 阅读页',
  'weread-search': '微信读书 · 搜书 / 书架',
  twitter: 'X / Twitter'
};

const SITE_URLS: Record<string, string> = {
  weread: 'https://weread.qq.com/web/shelf',
  'weread-search': 'https://weread.qq.com/',
  twitter: 'https://x.com/'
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

const PAGE_CHARS_PRESETS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 1500, label: '1.5k' },
  { value: 3000, label: '3k' },
  { value: 6000, label: '6k' },
  { value: 10000, label: '10k' }
];

const IMAGE_SHIELD_OPTIONS: ReadonlyArray<{ value: ImageShieldMode; label: string }> = [
  { value: 'off', label: '关闭' },
  { value: 'blur', label: '模糊' },
  { value: 'collapse', label: '折叠' }
];

const EMPTY_BOSS_SCENE: CustomBossScene = {
  subtitle: '',
  language: '',
  userPrompt: '',
  code: ''
};

function draftFromScene(scene: CustomBossScene | null): CustomBossScene {
  return scene ? { ...EMPTY_BOSS_SCENE, ...scene } : { ...EMPTY_BOSS_SCENE };
}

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

function openExternalUrl(url: string): void {
  if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
    chrome.tabs.create({ url });
    return;
  }
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(url, '_blank', 'noopener');
  }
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
  const [bossUrlDraft, setBossUrlDraft] = useState('');
  const [maskTitleDraft, setMaskTitleDraft] = useState('');
  const [sceneDraft, setSceneDraft] = useState<CustomBossScene>({ ...EMPTY_BOSS_SCENE });
  const sceneDraftRef = useRef<CustomBossScene>({ ...EMPTY_BOSS_SCENE });
  const dirtyDraftsRef = useRef({ bossUrl: false, maskTitle: false, scene: false });
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [syncedVisible, setSyncedVisible] = useState(false);
  const [activeUrl, setActiveUrl] = useState<string | null>(null);
  const [detected, setDetected] = useState(false);
  const pendingSettingsRef = useRef<ReaderSettings>(DEFAULT_SETTINGS);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const syncedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (syncedTimerRef.current) clearTimeout(syncedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadSettingsImpl()
      .then((loaded) => {
        if (cancelled) return;
        pendingSettingsRef.current = loaded;
        setSettings(loaded);
        const dirty = dirtyDraftsRef.current;
        if (!dirty.bossUrl) setBossUrlDraft(loaded.bossUrl);
        if (!dirty.maskTitle) setMaskTitleDraft(loaded.customMaskTitle);
        if (!dirty.scene) {
          const scene = draftFromScene(loaded.customBossScene);
          sceneDraftRef.current = scene;
          setSceneDraft(scene);
        }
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
        setSyncedVisible(true);
        if (syncedTimerRef.current) clearTimeout(syncedTimerRef.current);
        syncedTimerRef.current = setTimeout(() => {
          syncedTimerRef.current = null;
          setSyncedVisible(false);
        }, 1600);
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

  const commitBossUrl = (raw: string) => {
    const normalized = normalizeBossUrl(raw, settings.bossUrl);
    dirtyDraftsRef.current.bossUrl = true;
    setBossUrlDraft(normalized);
    if (normalized !== settings.bossUrl) {
      update({ bossUrl: normalized });
    }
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

  const editBossUrl = (value: string) => {
    dirtyDraftsRef.current.bossUrl = true;
    setBossUrlDraft(value);
  };

  const updateMaskTitle = (value: string) => {
    dirtyDraftsRef.current.maskTitle = true;
    setMaskTitleDraft(value);
    update({ customMaskTitle: value });
  };

  const updateSceneField = (field: keyof CustomBossScene, value: string) => {
    dirtyDraftsRef.current.scene = true;
    const next = { ...sceneDraftRef.current, [field]: value };
    sceneDraftRef.current = next;
    setSceneDraft(next);
    update({ customBossScene: next });
  };

  const resetCustomScene = () => {
    dirtyDraftsRef.current.scene = true;
    const empty = { ...EMPTY_BOSS_SCENE };
    sceneDraftRef.current = empty;
    setSceneDraft(empty);
    update({ customBossScene: null });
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
            <div class="popup-label">会话别名</div>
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

        <div class="popup-field popup-boss-url">
          <div class="popup-label">老板键跳转页面</div>
          <div class="popup-input-row">
            <input
              type="url"
              class="popup-text-input"
              aria-label="老板键跳转网址"
              placeholder="留空用代码遮罩，如 https://github.com"
              value={bossUrlDraft}
              onInput={(e) => editBossUrl((e.target as HTMLInputElement).value)}
              onBlur={() => commitBossUrl(bossUrlDraft)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitBossUrl(bossUrlDraft);
                }
              }}
            />
            <button type="button" class="popup-action" onClick={() => commitBossUrl(bossUrlDraft)}>
              保存
            </button>
          </div>
          <div class="popup-sub">填网址后按 Alt+Q / 双击 Esc 直接跳转，再按 Alt+Q 跳回阅读页</div>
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
            const siteUrl = SITE_URLS[adapter.id];
            return (
              <div class="popup-row popup-site-row" data-adapter-id={adapter.id} key={adapter.id}>
                <div class="popup-site-meta">
                  <span class="popup-label">{siteLabel(adapter.id)}</span>
                  {isCurrent && <span class="popup-badge">当前</span>}
                </div>
                <div class="popup-site-actions">
                  {siteUrl && (
                    <button
                      type="button"
                      class="popup-open-btn"
                      title={`打开 ${siteUrl}`}
                      aria-label={`打开 ${siteLabel(adapter.id)}`}
                      onClick={() => openExternalUrl(siteUrl)}
                    >
                      打开 ↗
                    </button>
                  )}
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
              </div>
            );
          })}
        </div>

        {detected && !activeUrl && (
          <div class="popup-hint">未获得标签页读取权限，可按站点单独启停伪装外壳。</div>
        )}
      </div>

      <div class="popup-card">
        <div class="popup-card-head">
          <div class="popup-card-title">排版与显示</div>
          <span class={syncedVisible ? 'popup-sync-pill is-visible' : 'popup-sync-pill'}>
            {syncedVisible ? '已实时同步' : '改动即时生效'}
          </span>
        </div>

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

        <div class="popup-field">
          <div class="popup-label">单次输出上限（本地阅读器）</div>
          <div class="popup-segmented">
            {PAGE_CHARS_PRESETS.map((preset) => (
              <button
                type="button"
                key={preset.value}
                data-page-chars={preset.value}
                class={
                  settings.pageMaxChars === preset.value
                    ? 'popup-segment is-active'
                    : 'popup-segment'
                }
                aria-pressed={settings.pageMaxChars === preset.value}
                title={`${preset.value} 字/页`}
                onClick={() => update({ pageMaxChars: preset.value })}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div class="popup-card popup-anti-leak">
        <div class="popup-card-title">防穿帮高级配置</div>

        <div class="popup-field">
          <div class="popup-label">自定义伪装标题</div>
          <input
            type="text"
            class="popup-text-input"
            aria-label="自定义伪装标题"
            placeholder="留空使用默认伪装标题"
            value={maskTitleDraft}
            onInput={(e) => updateMaskTitle((e.target as HTMLInputElement).value)}
          />
        </div>

        <div class="popup-field">
          <div class="popup-label">图片防穿帮护盾</div>
          <div class="popup-segmented">
            {IMAGE_SHIELD_OPTIONS.map((option) => (
              <button
                type="button"
                key={option.value}
                data-image-shield={option.value}
                class={
                  settings.imageShieldMode === option.value
                    ? 'popup-segment is-active'
                    : 'popup-segment'
                }
                aria-pressed={settings.imageShieldMode === option.value}
                onClick={() => update({ imageShieldMode: option.value })}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div class="popup-field">
          <div class="popup-label">自定义老板键场景</div>
          <input
            type="text"
            class="popup-text-input"
            aria-label="自定义场景副标题"
            placeholder="副标题（如：支付对账脚本排查）"
            value={sceneDraft.subtitle}
            onInput={(e) => updateSceneField('subtitle', (e.target as HTMLInputElement).value)}
          />
          <input
            type="text"
            class="popup-text-input"
            aria-label="自定义场景语言"
            placeholder="语言标签（如：TypeScript）"
            value={sceneDraft.language}
            onInput={(e) => updateSceneField('language', (e.target as HTMLInputElement).value)}
          />
          <textarea
            class="popup-textarea"
            aria-label="自定义场景提问"
            placeholder="提问 / 场景描述"
            rows={2}
            value={sceneDraft.userPrompt}
            onInput={(e) => updateSceneField('userPrompt', (e.target as HTMLTextAreaElement).value)}
          />
          <textarea
            class="popup-textarea"
            aria-label="自定义场景代码片段"
            placeholder="代码片段"
            rows={4}
            value={sceneDraft.code}
            onInput={(e) => updateSceneField('code', (e.target as HTMLTextAreaElement).value)}
          />
          <button type="button" class="popup-open-btn popup-scene-reset" onClick={resetCustomScene}>
            重置自定义场景
          </button>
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
          <span>老板键（开关遮罩）</span>
          <span class="popup-kbd">Alt + Q / Esc ×2</span>
        </div>
        <div class="popup-row">
          <span>遮罩态按住偷看正文</span>
          <span class="popup-kbd">Hold Space</span>
        </div>
        <div class="popup-row">
          <span>命令面板（跳章 / 切文件）</span>
          <span class="popup-kbd">⌘K / Ctrl+K</span>
        </div>
        <div class="popup-row">
          <span>快速调字号 / 切换栏宽</span>
          <span class="popup-kbd">Alt +=/− · Alt+W</span>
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
