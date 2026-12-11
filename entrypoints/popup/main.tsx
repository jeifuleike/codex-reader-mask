import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../../src/core/storage';
import type { ReaderSettings } from '../../src/types/adapter';
import { UpdatePanel } from './UpdatePanel';
import './popup.css';

function PopupApp() {
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_SETTINGS);

  useEffect(() => {
    void loadSettings().then(setSettings);
  }, []);

  const update = (patch: Partial<ReaderSettings>) => {
    void saveSettings(patch).then(setSettings);
  };

  return (
    <div class="popup-wrap">
      <div class="popup-head">
        <div class="popup-brand">
          <span class="popup-icon">&gt;_</span>
          <span>Codex Reader Mask</span>
        </div>
        <span class="popup-ver">v3.0</span>
      </div>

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

        <div class="popup-row">
          <div>
            <div class="popup-label">流式速度</div>
            <div class="popup-sub">{settings.typewriterCharsPerFrame} 字/帧</div>
          </div>
          <input
            type="range"
            class="popup-range"
            min={1}
            max={12}
            value={settings.typewriterCharsPerFrame}
            onInput={(e) =>
              update({ typewriterCharsPerFrame: Number((e.target as HTMLInputElement).value) })
            }
          />
        </div>
      </div>

      <UpdatePanel />

      <div class="popup-card popup-shortcuts">
        <div class="popup-row">
          <span>老板键（代码遮罩）</span>
          <span class="popup-kbd">Alt + Q</span>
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
