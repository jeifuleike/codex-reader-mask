import { useRef, useState } from 'preact/hooks';
import type { AdapterMode } from '../../types/adapter';

interface ComposerProps {
  mode: AdapterMode;
  adapterId?: string;
  pagingLocked: boolean;
  onPrev: () => void;
  onNext: (customPrompt?: string) => void;
  onLocateCurrent?: () => void;
  onAttachClick?: () => void;
}

export function Composer({
  mode,
  adapterId,
  pagingLocked,
  onPrev,
  onNext,
  onLocateCurrent,
  onAttachClick
}: ComposerProps) {
  const [text, setText] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const placeholder =
    mode === 'search'
      ? '输入书名或关键词按 Enter 搜索…'
      : adapterId === 'local-reader'
        ? '搜索全书，或输入 /ch、/find、/next 命令…'
        : mode === 'feed'
          ? '输入关键词检索，或直接按 Enter 继续输出…'
          : '按 Enter 继续输出，或输入 /ch、/find、/next 命令…';

  const submit = () => {
    const trimmed = text.trim();
    setText('');
    onNext(trimmed || undefined);
    inputRef.current?.focus();
  };

  return (
    <div class="cx-composer-wrap">
      <div class="cx-composer-tools">
        <button
          id="cx-prev-pill"
          type="button"
          class="cx-action-pill"
          disabled={pagingLocked}
          aria-busy={pagingLocked}
          onClick={onPrev}
        >
          {pagingLocked ? (
            <>
              <span class="cx-btn-spinner" aria-hidden="true" />
              <span>同步中…</span>
            </>
          ) : (
            '↑ 加载更早上下文'
          )}
        </button>
        {onLocateCurrent && (
          <button
            id="cx-locate-pill"
            type="button"
            class="cx-action-pill cx-locate-pill"
            title="定位到真实页面当前渲染位置（绿色竖线处）"
            onClick={onLocateCurrent}
          >
            <span class="cx-live-dot" aria-hidden="true" />
            <span>当前页</span>
          </button>
        )}
        <button
          id="cx-next-pill"
          type="button"
          class="cx-action-pill"
          disabled={pagingLocked}
          aria-busy={pagingLocked}
          onClick={() => onNext()}
        >
          {pagingLocked ? (
            <>
              <span class="cx-btn-spinner" aria-hidden="true" />
              <span>同步中…</span>
            </>
          ) : (
            '↓ 继续输出'
          )}
        </button>
      </div>

      <div class="cx-composer">
        <button type="button" class="cx-composer-plus" aria-label="Attach" onClick={onAttachClick}>
          +
        </button>
        <textarea
          ref={inputRef}
          id="cx-composer-input"
          rows={1}
          value={text}
          placeholder={placeholder}
          onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <button type="button" class="cx-send-btn" title="继续输出" onClick={submit}>
          ↑
        </button>
      </div>

      <div class="cx-composer-hint">
        Codex can make mistakes. Check important architectural assumptions.
      </div>
    </div>
  );
}
