import type { RefObject } from 'preact';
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
          title="清空当前上下文并重新生成 (⌘K / Ctrl+K)"
          onClick={onNewChat}
        >
          <span>+ 新建对话</span>
          <span class="cx-kbd">⌘K</span>
        </button>

        <button
          type="button"
          class="cx-mask-toggle-btn"
          title="切换左侧目录显示原始标题或会话别名"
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
            <div class="cx-history-group">{isMaskChapters ? '最近排查会话' : '章节目录'}</div>
            {displayChapters.map((ch, idx) => {
              const isCurrent = Boolean(ch.active);
              const label = isMaskChapters ? createDisguisedTitle(idx) : ch.title;
              return (
                <button
                  key={`${ch.index}-${ch.title}`}
                  type="button"
                  class={isCurrent ? 'cx-history-item cx-active' : 'cx-history-item'}
                  title={label}
                  onClick={() => {
                    if (ch.synthetic) return;
                    onSelectChapter(ch.title, ch.index, isCurrent);
                  }}
                >
                  {label}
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
