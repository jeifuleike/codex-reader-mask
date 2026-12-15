import { useRef, useState } from 'preact/hooks';
import type { AdapterMode } from '../../types/adapter';

interface ComposerProps {
  mode: AdapterMode;
  pagingLocked: boolean;
  onPrev: () => void;
  onNext: (customPrompt?: string) => void;
  onAttachClick?: () => void;
}

export function Composer({ mode, pagingLocked, onPrev, onNext, onAttachClick }: ComposerProps) {
  const [text, setText] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const placeholder =
    mode === 'search'
      ? '输入书名或关键词按 Enter 搜索…'
      : mode === 'feed'
        ? '输入关键词检索，或直接按 Enter 继续输出…'
        : '向 Codex 追问细节…（按 Enter 继续输出）';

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
          onClick={onPrev}
        >
          ↑ 加载更早上下文
        </button>
        <button
          id="cx-next-pill"
          type="button"
          class="cx-action-pill"
          disabled={pagingLocked}
          onClick={() => onNext()}
        >
          ↓ 继续输出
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
