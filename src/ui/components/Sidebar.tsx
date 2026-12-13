import type { RefObject } from 'preact';
import { createDisguisedTitle } from '../../config/disguise';
import type { ChapterItem } from '../../types/adapter';

interface SidebarProps {
  pageCount: number;
  isMaskChapters: boolean;
  usesNativeSidebar: boolean;
  chapters: readonly ChapterItem[];
  currentChapterTitle: string;
  historySlotRef: RefObject<HTMLDivElement>;
  onNewChat: () => void;
  onToggleMask: () => void;
  onSelectChapter: (title: string, index: number, isCurrent: boolean) => void;
}

export function Sidebar({
  pageCount,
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
        <span class="cx-footer-workspace">
          <span class="cx-status-dot" />
          {isMaskChapters ? 'codex-workspace' : 'workspace'}
        </span>
        <span id="cx-footer-page" class={isMaskChapters ? 'cx-footer-status' : undefined}>
          {isMaskChapters ? `sandbox · live · ctx ${pageCount}` : `已读 ${pageCount} 页`}
        </span>
      </div>
    </aside>
  );
}
