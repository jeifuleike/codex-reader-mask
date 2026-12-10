import { BOSS_CODE, BOSS_CONSTRAINTS, BOSS_INTRO, BOSS_USER_PROMPT } from '../../config/disguise';

interface BossOverlayProps {
  open: boolean;
  onClose: () => void;
}

export function BossOverlay({ open, onClose }: BossOverlayProps) {
  return (
    <div id="cx-boss-overlay" class={open ? 'cx-open' : ''}>
      <div class="cx-boss-topbar">
        <div class="cx-header-left">
          <span class="cx-model-name">Codex</span>
          <span class="cx-reasoning-tag">Reasoning</span>
          <span class="cx-boss-subtitle">高并发重试幂等与退避策略</span>
        </div>
        <button type="button" class="cx-header-btn" onClick={onClose}>
          <span>Close</span>
          <span class="cx-kbd">Alt+Q</span>
        </button>
      </div>

      <div class="cx-boss-body">
        <div class="cx-boss-container">
          <div class="cx-user-bubble-wrap">
            <div class="cx-user-bubble">{BOSS_USER_PROMPT}</div>
          </div>

          <div class="cx-thought-bar">
            <span class="cx-thought-icon">✦</span>
            <span>Thought for 6s</span>
          </div>

          <div class="cx-boss-answer">
            <p>{BOSS_INTRO}</p>
            <pre class="cx-boss-pre">
              <code>{BOSS_CODE}</code>
            </pre>
            <h3>关键落地约束</h3>
            <ul>
              {BOSS_CONSTRAINTS.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
