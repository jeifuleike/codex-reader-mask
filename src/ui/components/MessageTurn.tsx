import { useMemo } from 'preact/hooks';
import type { PageRecord, TextBlock } from '../../types/adapter';
import { type TypewriterController, useTypewriter } from '../hooks/useTypewriter';
import { ContentCard } from './ContentCard';

interface MessageTurnProps {
  record: PageRecord;
  isCurrent: boolean;
  charsPerFrame: number;
  onRegisterStream?: (sig: string, controller: TypewriterController | null) => void;
}

export function MessageTurn({
  record,
  isCurrent,
  charsPerFrame,
  onRegisterStream
}: MessageTurnProps) {
  const hasCards = useMemo(() => record.blocks.some((b) => b.type === 'card'), [record.blocks]);
  const textBlocks = useMemo(
    () => (hasCards ? [] : (record.blocks as TextBlock[])),
    [hasCards, record.blocks]
  );

  const registerCb = useMemo(() => {
    if (!onRegisterStream) return undefined;
    return (ctrl: TypewriterController | null) => onRegisterStream(record.sig, ctrl);
  }, [onRegisterStream, record.sig]);

  const renderedSlices = useTypewriter(
    textBlocks,
    record.animate && !hasCards,
    charsPerFrame,
    registerCb
  );

  const pageBadgeText = record.pageLabel || `ctx #${record.pageNum}`;
  const thoughtSeconds = 2 + (Math.abs(record.pageNum) % 4);

  return (
    <div
      class={isCurrent ? 'cx-turn cx-turn-current' : 'cx-turn'}
      data-sig={record.sig}
      data-page-num={String(record.pageNum)}
    >
      {record.userPrompt && (
        <div class="cx-user-bubble-wrap">
          <div class="cx-user-bubble">{record.userPrompt}</div>
        </div>
      )}

      <div class="cx-assistant-row">
        {record.userPrompt ? (
          <div class="cx-assistant-meta">
            <span class="cx-brand-icon">&gt;_</span>
            <span class="cx-thought-bar">
              <span class="cx-thought-icon">✦</span>
              <span>Thought for {thoughtSeconds}s</span>
            </span>
            <span class="cx-page-tag">{pageBadgeText}</span>
          </div>
        ) : (
          <div class="cx-turn-head-inline">
            <span class="cx-page-tag">{pageBadgeText}</span>
          </div>
        )}

        <div class="cx-assistant-content">
          {hasCards
            ? record.blocks.map((block, idx) => {
                if (block.type === 'card') {
                  return <ContentCard key={`${record.sig}-c-${idx}`} block={block} />;
                }
                if (block.type === 'h') {
                  return <h3 key={`${record.sig}-h-${idx}`}>{block.text}</h3>;
                }
                return <p key={`${record.sig}-p-${idx}`}>{block.text}</p>;
              })
            : renderedSlices.map((slice, idx) =>
                slice.type === 'h' ? (
                  <h3 key={`${record.sig}-th-${idx}`}>
                    {slice.text}
                    {slice.showCursor && <span class="cx-cursor" />}
                  </h3>
                ) : (
                  <p key={`${record.sig}-tp-${idx}`}>
                    {slice.text}
                    {slice.showCursor && <span class="cx-cursor" />}
                  </p>
                )
              )}
        </div>
      </div>
    </div>
  );
}
