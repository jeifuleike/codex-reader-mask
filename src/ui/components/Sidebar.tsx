import type { RefObject } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { createDisguisedTitle } from '../../config/disguise';
import type { ChapterItem } from '../../types/adapter';

interface SidebarProps {
  pageCount: number;
  contextTokens: number;
  isMaskChapters: boolean;
  usesNativeSidebar: boolean;
  chapters: readonly ChapterItem[];
  currentChapterTitle: string;
  historySlotRef: RefObject<HTMLDivElement>;
  onNewChat: () => void;
  onToggleMask: () => void;
  onSelectChapter: (title: string, index: number, isCurrent: boolean) => void;
}

const CONTEXT_WINDOW_TOKENS = 128_000;

function formatTokenCount(tokens: number): string {
  const safe = Math.max(0, Math.round(tokens));
  if (safe >= 1000) {
    const k = safe / 1000;
    return k >= 100 ? `${Math.round(k)}k` : `${k.toFixed(1)}k`;
  }
  return String(safe);
}

export function Sidebar({
  pageCount,
  contextTokens,
  isMaskChapters,
  usesNativeSidebar,
  chapters,
  currentChapterTitle,
  historySlotRef,
  onNewChat,
  onToggleMask,
  onSelectChapter
}: SidebarProps) {
  const [altHeld, setAltHeld] = useState(false);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!isMaskChapters) {
      setAltHeld(false);
      setRevealedKey(null);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Alt') setAltHeld(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Alt') setAltHeld(false);
    };
    const onBlur = () => setAltHeld(false);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
      if (hoverTimerRef.current) {
        clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = null;
      }
    };
  }, [isMaskChapters]);

  const activeChapterKey = `${currentChapterTitle}:${chapters.findIndex((ch) => Boolean(ch.active))}`;
  useEffect(() => {
    if (usesNativeSidebar || !activeChapterKey) return;
    const container = historySlotRef.current;
    const activeEl = container?.querySelector<HTMLElement>('.cx-history-item.cx-active');
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [activeChapterKey, historySlotRef, usesNativeSidebar]);

  const scheduleReveal = (itemKey: string) => {
    if (!isMaskChapters) return;
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = setTimeout(() => {
      setRevealedKey(itemKey);
    }, 900);
  };

  const cancelReveal = () => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setRevealedKey(null);
  };

  const displayChapters: readonly ChapterItem[] =
    chapters.length > 0
      ? chapters
      : [
          {
            index: 0,
            title: currentChapterTitle || '当前上下文',
            active: true,
            synthetic: true
          }
        ];

  const MAX_VISIBLE_CHAPTERS = 160;
  const totalChapters = displayChapters.length;
  let windowStart = 0;
  let visibleChapters = displayChapters;
  if (totalChapters > MAX_VISIBLE_CHAPTERS) {
    const activePos = Math.max(
      0,
      displayChapters.findIndex((ch) => Boolean(ch.active))
    );
    windowStart = Math.max(0, Math.min(activePos - 60, totalChapters - MAX_VISIBLE_CHAPTERS));
    visibleChapters = displayChapters.slice(windowStart, windowStart + MAX_VISIBLE_CHAPTERS);
  }

  return (
    <aside class="cx-sidebar">
      <div class="cx-sidebar-top">
        <div class="cx-brand-row">
          <span class="cx-brand-icon">&gt;_</span>
          <span>Codex</span>
        </div>

        <button
          type="button"
          class="cx-new-chat-btn"
          title="打开命令面板 / 刷新当前页快照 (⌘K / Ctrl+K)"
          onClick={onNewChat}
        >
          <span>+ 新建对话</span>
          <span class="cx-kbd">⌘K</span>
        </button>

        <button
          type="button"
          class="cx-mask-toggle-btn"
          title="切换左侧目录显示原始标题或会话别名（别名态下悬停或按住 Alt 可查看原标题）"
          onClick={onToggleMask}
        >
          <span>会话别名</span>
          <span id="cx-mask-pill" class={isMaskChapters ? 'cx-mask-pill' : 'cx-mask-pill cx-off'}>
            {isMaskChapters ? 'ON' : 'OFF'}
          </span>
        </button>
      </div>

      <div id="cx-history-list" class="cx-history-list" ref={historySlotRef}>
        {!usesNativeSidebar && (
          <>
            <div class="cx-history-group">
              {isMaskChapters ? '最近排查会话' : '章节目录'}
              {totalChapters > MAX_VISIBLE_CHAPTERS
                ? ` (${windowStart + 1}–${windowStart + visibleChapters.length}/${totalChapters})`
                : ''}
            </div>
            {visibleChapters.map((ch, localIdx) => {
              const idx = windowStart + localIdx;
              const isCurrent = Boolean(ch.active);
              const itemKey = `${ch.index}-${ch.title}`;
              const isRevealed = !isMaskChapters || altHeld || revealedKey === itemKey;
              const label = isRevealed ? ch.title : createDisguisedTitle(idx);
              return (
                <button
                  key={itemKey}
                  type="button"
                  class={isCurrent ? 'cx-history-item cx-active' : 'cx-history-item'}
                  title={
                    isRevealed ? ch.title : `${label} (#${idx + 1}，悬停或按住 Alt 查看原标题)`
                  }
                  onMouseEnter={() => scheduleReveal(itemKey)}
                  onMouseLeave={cancelReveal}
                  onClick={() => {
                    if (ch.synthetic) return;
                    onSelectChapter(ch.title, ch.index, isCurrent);
                  }}
                >
                  <span class="cx-history-label">{label}</span>
                  {isMaskChapters && !ch.synthetic && (
                    <span class="cx-chapter-seq">#{idx + 1}</span>
                  )}
                </button>
              );
            })}
          </>
        )}
      </div>

      <div class="cx-sidebar-footer">
        <div class="cx-footer-topline">
          <span class="cx-footer-workspace">
            <span class="cx-status-dot" />
            {isMaskChapters ? 'codex-workspace' : 'workspace'}
          </span>
          {isMaskChapters && <span class="cx-footer-live">sandbox · live</span>}
        </div>
        {isMaskChapters ? (
          <div class="cx-footer-context">
            <span id="cx-footer-page" class="cx-footer-status">
              ctx {formatTokenCount(contextTokens)} / 128k
            </span>
            <span
              class="cx-ctx-meter"
              role="progressbar"
              tabIndex={-1}
              aria-valuemin={0}
              aria-valuemax={CONTEXT_WINDOW_TOKENS}
              aria-valuenow={Math.min(Math.round(contextTokens), CONTEXT_WINDOW_TOKENS)}
              aria-label="Context window usage"
            >
              <span
                class="cx-ctx-meter-fill"
                style={{
                  width: `${Math.min(100, (contextTokens / CONTEXT_WINDOW_TOKENS) * 100).toFixed(1)}%`
                }}
              />
            </span>
          </div>
        ) : (
          <span id="cx-footer-page" class="cx-footer-pages">
            已读 {pageCount} 页
          </span>
        )}
      </div>
    </aside>
  );
}
