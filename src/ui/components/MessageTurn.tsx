import { Component, type ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { CodeBlock, ContentBlock, PageRecord } from '../../types/adapter';
import { type TypewriterController, useTypewriterProgress } from '../hooks/useTypewriter';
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
    } else if (block.type === 'table') {
      text = [block.headers.join('\t'), ...block.rows.map((row) => row.join('\t'))].join('\n');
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

function renderInline(text: string): ComponentChildren {
  if (!text.includes('`') && !text.includes('**')) return text;
  const nodes: ComponentChildren[] = [];
  let buffer = '';
  let index = 0;

  const flushBuffer = () => {
    if (!buffer) return;
    nodes.push(buffer);
    buffer = '';
  };

  while (index < text.length) {
    const char = text[index];
    if (char === '`') {
      const close = text.indexOf('`', index + 1);
      if (close > index + 1) {
        flushBuffer();
        nodes.push(
          <code key={`inline-code-${index}`} class="cx-inline-code">
            {text.slice(index + 1, close)}
          </code>
        );
        index = close + 1;
        continue;
      }
    }
    if (char === '*' && text[index + 1] === '*') {
      const close = text.indexOf('**', index + 2);
      if (close > index + 2) {
        flushBuffer();
        nodes.push(
          <strong key={`inline-bold-${index}`}>{renderInline(text.slice(index + 2, close))}</strong>
        );
        index = close + 2;
        continue;
      }
    }
    buffer += char;
    index += 1;
  }
  flushBuffer();
  return nodes;
}

function CodeBlockCard({
  block,
  onNotify
}: {
  block: CodeBlock;
  onNotify?: (message: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const copy = async () => {
    const ok = await copyToClipboard(block.code);
    if (!ok) {
      onNotify?.('复制失败，请手动选择文本');
      return;
    }
    setCopied(true);
    onNotify?.('已复制代码块');
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div class="cx-code-card">
      <div class="cx-code-head">
        <span class="cx-code-lang">{block.lang || 'code'}</span>
        <button type="button" class="cx-code-copy" title="复制代码块" onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre class="cx-code-pre" data-lang={block.lang || undefined}>
        <code>{block.code}</code>
      </pre>
    </div>
  );
}

function renderStaticBlock(
  block: ContentBlock,
  sig: string,
  idx: number,
  onNotify?: (message: string) => void
): ComponentChildren {
  if (block.type === 'card') {
    return <ContentCard key={`${sig}-c-${idx}`} block={block} />;
  }
  if (block.type === 'code') {
    return <CodeBlockCard key={`${sig}-code-${idx}`} block={block} onNotify={onNotify} />;
  }
  if (block.type === 'quote') {
    return (
      <blockquote key={`${sig}-q-${idx}`} class="cx-quote">
        {renderInline(block.text)}
      </blockquote>
    );
  }
  if (block.type === 'list') {
    if (block.continuation) {
      const paragraphs: ComponentChildren[] = [];
      for (let i = 0; i < block.items.length; i += 1) {
        paragraphs.push(<p key={`${sig}-lcp-${idx}-${i}`}>{renderInline(block.items[i])}</p>);
      }
      return (
        <div key={`${sig}-lc-${idx}`} class="cx-list-continuation" data-continuation="true">
          {paragraphs}
        </div>
      );
    }
    const items: ComponentChildren[] = [];
    for (let i = 0; i < block.items.length; i += 1) {
      items.push(<li key={`${sig}-li-${idx}-${i}`}>{renderInline(block.items[i])}</li>);
    }
    return block.ordered ? (
      <ol key={`${sig}-ol-${idx}`}>{items}</ol>
    ) : (
      <ul key={`${sig}-ul-${idx}`}>{items}</ul>
    );
  }
  if (block.type === 'table') {
    const headers: ComponentChildren[] = [];
    for (let col = 0; col < block.headers.length; col += 1) {
      const align = block.align?.[col] ?? undefined;
      headers.push(
        <th key={`${sig}-th-${idx}-${col}`} style={align ? { textAlign: align } : undefined}>
          {renderInline(block.headers[col])}
        </th>
      );
    }
    const bodyRows: ComponentChildren[] = [];
    for (let r = 0; r < block.rows.length; r += 1) {
      const cells: ComponentChildren[] = [];
      for (let col = 0; col < block.rows[r].length; col += 1) {
        const align = block.align?.[col] ?? undefined;
        cells.push(
          <td key={`${sig}-td-${idx}-${r}-${col}`} style={align ? { textAlign: align } : undefined}>
            {renderInline(block.rows[r][col])}
          </td>
        );
      }
      bodyRows.push(<tr key={`${sig}-tr-${idx}-${r}`}>{cells}</tr>);
    }
    return (
      <div key={`${sig}-tbl-${idx}`} class="cx-table-wrap">
        <table class="cx-table">
          <thead>
            <tr>{headers}</tr>
          </thead>
          <tbody>{bodyRows}</tbody>
        </table>
      </div>
    );
  }
  if (block.type === 'h') {
    return <h3 key={`${sig}-h-${idx}`}>{renderInline(block.text)}</h3>;
  }
  return <p key={`${sig}-p-${idx}`}>{renderInline(block.text)}</p>;
}

function renderStreamingBlock(block: ContentBlock, sig: string, idx: number, charIdx: number) {
  const cursor = <span class="cx-cursor" />;
  if (block.type === 'table') {
    const headers: ComponentChildren[] = [];
    for (let col = 0; col < block.headers.length; col += 1) {
      const align = block.align?.[col] ?? undefined;
      headers.push(
        <th key={`${sig}-th-${idx}-${col}`} style={align ? { textAlign: align } : undefined}>
          {renderInline(block.headers[col])}
        </th>
      );
    }
    const bodyRows: ComponentChildren[] = [];
    for (let r = 0; r < block.rows.length; r += 1) {
      const cells: ComponentChildren[] = [];
      for (let col = 0; col < block.rows[r].length; col += 1) {
        const align = block.align?.[col] ?? undefined;
        cells.push(
          <td key={`${sig}-td-${idx}-${r}-${col}`} style={align ? { textAlign: align } : undefined}>
            {renderInline(block.rows[r][col])}
          </td>
        );
      }
      bodyRows.push(<tr key={`${sig}-tr-${idx}-${r}`}>{cells}</tr>);
    }
    return (
      <div key={`${sig}-tbl-${idx}`} class="cx-table-wrap">
        <table class="cx-table">
          <thead>
            <tr>{headers}</tr>
          </thead>
          <tbody>{bodyRows}</tbody>
        </table>
      </div>
    );
  }
  if (block.type === 'h') {
    return (
      <h3 key={`${sig}-sh-${idx}`}>
        {renderInline(block.text.slice(0, charIdx))}
        {cursor}
      </h3>
    );
  }
  if (block.type === 'p') {
    return (
      <p key={`${sig}-sp-${idx}`}>
        {renderInline(block.text.slice(0, charIdx))}
        {cursor}
      </p>
    );
  }
  if (block.type === 'quote') {
    return (
      <blockquote key={`${sig}-sq-${idx}`} class="cx-quote">
        {renderInline(block.text.slice(0, charIdx))}
        {cursor}
      </blockquote>
    );
  }
  return renderStaticBlock(block, sig, idx);
}

function MessageTurnInner({
  record,
  isCurrent,
  charsPerFrame,
  onRegisterStream,
  onNotify
}: MessageTurnProps) {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasCards = useMemo(() => record.blocks.some((b) => b.type === 'card'), [record.blocks]);
  const blockLengths = useMemo(
    () =>
      hasCards
        ? []
        : record.blocks.map((b) => {
            if (b.type === 'h' || b.type === 'p' || b.type === 'quote') return b.text.length;
            if (b.type === 'code') return Math.min(b.code.length, 24);
            if (b.type === 'list') return Math.min(b.items.join('').length, 24);
            if (b.type === 'table') return 24;
            return 0;
          }),
    [hasCards, record.blocks]
  );

  const registerCb = useMemo(() => {
    if (!onRegisterStream) return undefined;
    return (ctrl: TypewriterController | null) => onRegisterStream(record.sig, ctrl);
  }, [onRegisterStream, record.sig]);

  const progress = useTypewriterProgress(
    blockLengths,
    record.animate && !hasCards,
    charsPerFrame,
    registerCb
  );

  const staticNodes = useMemo(
    () => record.blocks.map((block, idx) => renderStaticBlock(block, record.sig, idx, onNotify)),
    [record.blocks, record.sig, onNotify]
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
            <span
              class={isCurrent ? 'cx-page-tag is-current' : 'cx-page-tag'}
              title={isCurrent ? '原页面当前渲染位置' : undefined}
            >
              {isCurrent && <span class="cx-live-dot" aria-hidden="true" />}
              {pageBadgeText}
            </span>
            {copyButton}
          </div>
        ) : (
          <div class="cx-turn-head-inline">
            <span
              class={isCurrent ? 'cx-page-tag is-current' : 'cx-page-tag'}
              title={isCurrent ? '原页面当前渲染位置' : undefined}
            >
              {isCurrent && <span class="cx-live-dot" aria-hidden="true" />}
              {pageBadgeText}
            </span>
            {copyButton}
          </div>
        )}

        <div class="cx-assistant-content">
          {hasCards || progress.done ? (
            staticNodes
          ) : (
            <>
              {staticNodes.slice(0, progress.blockIdx)}
              {progress.blockIdx < record.blocks.length
                ? renderStreamingBlock(
                    record.blocks[progress.blockIdx],
                    record.sig,
                    progress.blockIdx,
                    progress.charIdx
                  )
                : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export class MessageTurn extends Component<MessageTurnProps> {
  shouldComponentUpdate(nextProps: MessageTurnProps): boolean {
    return (
      nextProps.record !== this.props.record ||
      nextProps.isCurrent !== this.props.isCurrent ||
      nextProps.charsPerFrame !== this.props.charsPerFrame
    );
  }

  render() {
    return <MessageTurnInner {...this.props} />;
  }
}
