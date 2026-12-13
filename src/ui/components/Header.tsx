interface HeaderProps {
  onToggleBoss: () => void;
  onToggleRaw: () => void;
}

export function Header({ onToggleBoss, onToggleRaw }: HeaderProps) {
  return (
    <header class="cx-header">
      <div class="cx-header-left">
        <span class="cx-model-name">Codex</span>
        <span class="cx-reasoning-tag">Reasoning</span>
      </div>
      <div class="cx-header-actions">
        <button
          type="button"
          class="cx-header-btn"
          title="切换 Codex 代码视图 (Alt+Q)"
          onClick={onToggleBoss}
        >
          <span>Diff</span>
          <span class="cx-kbd">Alt+Q</span>
        </button>
        <button
          type="button"
          class="cx-header-btn"
          title="切换原始页面视图 (Alt+D)"
          onClick={onToggleRaw}
        >
          <span>Raw</span>
          <span class="cx-kbd">Alt+D</span>
        </button>
      </div>
    </header>
  );
}
