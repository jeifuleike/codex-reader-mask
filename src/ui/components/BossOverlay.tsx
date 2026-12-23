import { useState } from 'preact/hooks';
import { BOSS_SCENES, createCustomBossScene, resolveBossScene } from '../../config/disguise';
import type { BossScene, CustomBossScene } from '../../types/adapter';

interface BossOverlayProps {
  open: boolean;
  peeking?: boolean;
  onClose: () => void;
  customBossScene?: CustomBossScene | null;
}

export function BossOverlay({
  open,
  peeking = false,
  onClose,
  customBossScene = null
}: BossOverlayProps) {
  const [sceneIndex, setSceneIndex] = useState(-1);
  const [prevOpen, setPrevOpen] = useState(false);

  const customScene = createCustomBossScene(customBossScene);
  const scenes: readonly BossScene[] = customScene ? [customScene, ...BOSS_SCENES] : BOSS_SCENES;
  const sceneCount = scenes.length;

  const advance = () =>
    setSceneIndex((prev) => (((prev + 1) % sceneCount) + sceneCount) % sceneCount);

  // Advance to the next scene on each open, adjusted during render so no stale scene paints.
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) advance();
  }

  const normalizedIndex = ((sceneIndex % sceneCount) + sceneCount) % sceneCount;
  const scene = scenes[normalizedIndex] ?? resolveBossScene(sceneIndex);
  const overlayClass = open ? (peeking ? 'cx-open cx-peeking' : 'cx-open') : '';

  return (
    <div id="cx-boss-overlay" class={overlayClass} data-scene-id={scene.id}>
      <div class="cx-boss-topbar">
        <div class="cx-header-left">
          <span class="cx-model-name">Codex</span>
          <span class="cx-reasoning-tag">Reasoning</span>
          <span class="cx-boss-subtitle">{scene.subtitle}</span>
        </div>
        <div class="cx-boss-actions">
          <span class="cx-boss-peek-hint" title="按住空格键临时偷看正文，松手立即恢复遮罩">
            Hold Space
          </span>
          <button
            type="button"
            class="cx-boss-next"
            title="切换到下一套技术场景"
            aria-label="Next Scene"
            onClick={advance}
          >
            Next Scene
          </button>
          <button
            type="button"
            class="cx-header-btn"
            title="退出遮罩 (Alt+Q 或双击 Esc)"
            onClick={onClose}
          >
            <span>Close</span>
            <span class="cx-kbd">Alt+Q</span>
          </button>
        </div>
      </div>

      <div class="cx-boss-body">
        <div class="cx-boss-container">
          {scene.userPrompt && (
            <div class="cx-user-bubble-wrap">
              <div class="cx-user-bubble">{scene.userPrompt}</div>
            </div>
          )}

          <div class="cx-thought-bar">
            <span class="cx-thought-icon">✦</span>
            <span>Thought for {scene.thinkingSeconds}s</span>
          </div>

          <div class="cx-boss-answer">
            <p>{scene.intro}</p>
            {scene.code && (
              <>
                <div class="cx-boss-code-head">
                  <span>{scene.language}</span>
                </div>
                <pre class="cx-boss-pre">
                  <code>{scene.code}</code>
                </pre>
              </>
            )}
            {scene.constraints.length > 0 && (
              <>
                <h3>关键落地约束</h3>
                <ul>
                  {scene.constraints.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
