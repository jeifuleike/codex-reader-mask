import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ContentBlock, PageRecord, TextBlock } from '../../types/adapter';
import { type TypewriterController, useTypewriter } from '../hooks/useTypewriter';
import { ContentCard } from './ContentCard';

interface MessageTurnProps {
  record: PageRecord;
  isCurrent: boolean;
  charsPerFrame: number;
  onRegisterStream?: (sig: string, controller: TypewriterController | null) => void;
  onNotify?: (message: string) => void;
}

function blocksToPlainText(blocks: readonly ContentBlock[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    let text: string;
    if (block.type === 'card') {
      text = [block.title, block.meta, block.summary]
        .filter((part): part is string => Boolean(part?.trim()))
        .join('\n');
    } else if (block.type === 'code') {
      text = block.code;
    } else if (block.type === 'list') {
      text = block.items.join(block.continuation ? '' : '\n');
    } else {
      text = block.text;
    }
    if (text.trim().length === 0) continue;
    if (block.type === 'list' && block.continuation && parts.length > 0) {
      parts[parts.length - 1] += text;
    } else {
      parts.push(text);
    }
  }
  return parts.join('\n\n');
}

async function copyToClipboard(text: string): Promise<boolean> {
  const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
  if (clipboard && typeof clipboard.writeText === 'function') {
    try {
      await clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to the legacy selection-based copy path.
    }
  }

  let textarea: HTMLTextAreaElement | null = null;
  try {
    textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const copied =
      typeof document.execCommand === 'function' && Boolean(document.execCommand('copy'));
    textarea.remove();
    textarea = null;
    return copied;
  } catch {
    textarea?.remove();
    return false;
  }
}

export function MessageTurn({
  record,
  isCurrent,
  charsPerFrame,
  onRegisterStream,
  onNotify
}: MessageTurnProps) {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasRichBlocks = useMemo(
    () => record.blocks.some((b) => b.type !== 'h' && b.type !== 'p'),
    [record.blocks]
  );
  const textBlocks = useMemo(
    () =>
      hasRichBlocks
        ? []
        : record.blocks.filter((b): b is TextBlock => b.type === 'h' || b.type === 'p'),
    [hasRichBlocks, record.blocks]
  );

  const registerCb = useMemo(() => {
    if (!onRegisterStream) return undefined;
    return (ctrl: TypewriterController | null) => onRegisterStream(record.sig, ctrl);
  }, [onRegisterStream, record.sig]);

  const renderedSlices = useTypewriter(
    textBlocks,
    record.animate && !hasRichBlocks,
    charsPerFrame,
    registerCb
  );

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const pageBadgeText = record.pageLabel || `ctx #${record.pageNum}`;
  const thoughtSeconds = 2 + (Math.abs(record.pageNum) % 4);

  const handleCopy = async () => {
    const plainText = blocksToPlainText(record.blocks);
    if (!plainText) return;
    const ok = await copyToClipboard(plainText);
    if (!ok) {
      onNotify?.('复制失败，请手动选择文本');
      return;
    }
    setCopied(true);
    onNotify?.('已复制当前回复');
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 1600);
  };

  const copyButton = (
    <button
      type="button"
      class="cx-copy-btn"
      title="复制当前回复"
      onClick={() => void handleCopy()}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );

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
            {copyButton}
          </div>
        ) : (
          <div class="cx-turn-head-inline">
            <span class="cx-page-tag">{pageBadgeText}</span>
            {copyButton}
          </div>
        )}

        <div class="cx-assistant-content">
          {hasRichBlocks
            ? record.blocks.map((block, idx) => {
                if (block.type === 'card') {
                  return <ContentCard key={`${record.sig}-c-${idx}`} block={block} />;
                }
                if (block.type === 'code') {
                  return (
                    <pre key={`${record.sig}-code-${idx}`} data-lang={block.lang || undefined}>
                      <code>{block.code}</code>
                    </pre>
                  );
                }
                if (block.type === 'quote') {
                  return <blockquote key={`${record.sig}-q-${idx}`}>{block.text}</blockquote>;
                }
                if (block.type === 'list') {
                  if (block.continuation) {
                    return (
                      <div
                        key={`${record.sig}-lc-${idx}`}
                        class="cx-list-continuation"
                        data-continuation="true"
                      >
                        {block.items.map((item, itemIdx) => (
                          <p key={`${record.sig}-lcp-${idx}-${itemIdx}`}>{item}</p>
                        ))}
                      </div>
                    );
                  }
                  const items = block.items.map((item, itemIdx) => (
                    <li key={`${record.sig}-li-${idx}-${itemIdx}`}>{item}</li>
                  ));
                  return block.ordered ? (
                    <ol key={`${record.sig}-ol-${idx}`}>{items}</ol>
                  ) : (
                    <ul key={`${record.sig}-ul-${idx}`}>{items}</ul>
                  );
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
