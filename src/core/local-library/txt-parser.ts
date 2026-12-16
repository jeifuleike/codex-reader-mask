import type { ContentBlock, ListBlock, TextBlock } from '../../types/adapter';
import type { LocalParsedChapter, LocalParsedDocument } from './types';

export const TXT_AUTO_SECTION_CHARS = 2000;
export const TXT_PAGE_MAX_CHARS = 1500;

export type TxtEncoding = 'utf-8' | 'gb18030';

export interface DecodedTxt {
  text: string;
  encoding: TxtEncoding;
}

const CN_CHAPTER_PATTERN = /^第[零一二三四五六七八九十百千万两〇0-9０-９]+[章节回卷部篇节集].*$/;
const EN_CHAPTER_PATTERN = /^chapter\s+\d+\b.*$/i;
const SPECIAL_CHAPTER_PATTERN =
  /^(?:楔子|序章|番外(?:篇|[零一二三四五六七八九十0-9]+)?|尾声)(?:[\s:：、.\-—–·].*)?$/;

function stripBom(text: string): string {
  return text.replace(/^\uFEFF/, '');
}

function normalizeLineBreaks(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

function toBytes(input: ArrayBuffer | Uint8Array): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

export function decodeTxtBytes(input: ArrayBuffer | Uint8Array): DecodedTxt {
  const bytes = toBytes(input);
  const body =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? bytes.subarray(3)
      : bytes;

  let text: string;
  let encoding: TxtEncoding = 'utf-8';
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    encoding = 'gb18030';
    try {
      text = new TextDecoder('gb18030', { fatal: true }).decode(body);
    } catch {
      try {
        text = new TextDecoder('gb18030').decode(body);
      } catch {
        encoding = 'utf-8';
        text = new TextDecoder('utf-8').decode(body);
      }
    }
  }

  return { text: stripBom(text), encoding };
}

export function isTxtChapterHeading(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 72) return false;
  return (
    CN_CHAPTER_PATTERN.test(trimmed) ||
    EN_CHAPTER_PATTERN.test(trimmed) ||
    SPECIAL_CHAPTER_PATTERN.test(trimmed)
  );
}

function normalizeHeading(line: string): string {
  return line.replace(/\s+/g, ' ').trim();
}

export function measureBlockChars(block: ContentBlock): number {
  switch (block.type) {
    case 'card':
      return (block.title?.length ?? 0) + (block.meta?.length ?? 0) + (block.summary?.length ?? 0);
    case 'code':
      return block.code.length;
    case 'quote':
      return block.text.length;
    case 'list':
      return block.items.reduce((sum, item) => sum + item.length, 0);
    case 'table':
      return (
        block.headers.reduce((sum, cell) => sum + cell.length, 0) +
        block.rows.reduce(
          (rowSum, row) => rowSum + row.reduce((cellSum, cell) => cellSum + cell.length, 0),
          0
        )
      );
    default:
      return block.text.length;
  }
}

export function splitStringByChars(text: string, maxChars: number): string[] {
  if (maxChars <= 0 || text.length <= maxChars) return [text];
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + maxChars);
    if (end < text.length) {
      const code = text.charCodeAt(end - 1);
      if (code >= 0xd800 && code <= 0xdbff) end -= 1;
      if (end <= start) end = start + maxChars;
    }
    chunks.push(text.slice(start, end));
    start = end;
  }
  return chunks;
}

function splitBlockForPagination(block: ContentBlock, maxChars: number): ContentBlock[] {
  if (measureBlockChars(block) <= maxChars) return [block];

  switch (block.type) {
    case 'code':
      return splitStringByChars(block.code, maxChars).map((code) => ({
        type: 'code',
        ...(block.lang ? { lang: block.lang } : {}),
        code
      }));
    case 'quote':
      return splitStringByChars(block.text, maxChars).map((text) => ({ type: 'quote', text }));
    case 'list': {
      const pieces: ListBlock[] = [];
      let bucket: string[] = [];
      let bucketChars = 0;
      const makeList = (items: string[], continuation = false): ListBlock => {
        const piece: ListBlock = { type: 'list', items };
        if (block.ordered !== undefined) piece.ordered = block.ordered;
        if (continuation) piece.continuation = true;
        return piece;
      };
      const flush = () => {
        if (bucket.length === 0) return;
        pieces.push(makeList(bucket));
        bucket = [];
        bucketChars = 0;
      };
      for (const item of block.items) {
        if (item.length > maxChars) {
          flush();
          splitStringByChars(item, maxChars).forEach((chunk, chunkIndex) => {
            pieces.push(makeList([chunk], chunkIndex > 0));
          });
          continue;
        }
        if (bucket.length > 0 && bucketChars + item.length > maxChars) flush();
        bucket.push(item);
        bucketChars += item.length;
      }
      flush();
      return pieces;
    }
    case 'card':
    case 'table':
      return [block];
    default: {
      const pieces: ContentBlock[] = [];
      for (const text of splitStringByChars(block.text, maxChars)) {
        if (block.type === 'h') {
          const heading: TextBlock = { type: 'h', text };
          if (block.level) heading.level = block.level;
          pieces.push(heading);
        } else {
          pieces.push({ type: 'p', text });
        }
      }
      return pieces;
    }
  }
}

export function paginateBlocks(
  blocks: readonly ContentBlock[],
  maxChars: number = TXT_PAGE_MAX_CHARS
): ContentBlock[][] {
  const pages: ContentBlock[][] = [];
  let current: ContentBlock[] = [];
  let currentChars = 0;

  const flush = () => {
    if (current.length === 0) return;
    pages.push(current);
    current = [];
    currentChars = 0;
  };

  for (const block of blocks) {
    for (const piece of splitBlockForPagination(block, maxChars)) {
      const size = measureBlockChars(piece);
      if (size >= maxChars) {
        flush();
        pages.push([piece]);
        continue;
      }
      if (current.length > 0 && currentChars + size > maxChars) flush();
      current.push(piece);
      currentChars += size;
    }
  }
  flush();
  return pages;
}

function textToParagraphBlocks(content: string): ContentBlock[] {
  const normalized = content.trim();
  if (!normalized) return [];

  const rawParagraphs = normalized.split(/\n[ \t]*\n+/);
  const paragraphs =
    rawParagraphs.length === 1
      ? normalized
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean)
      : rawParagraphs.map((paragraph) =>
          paragraph
            .split('\n')
            .map((line) => line.trimEnd())
            .join('\n')
            .trim()
        );

  return paragraphs
    .filter((paragraph) => paragraph.length > 0)
    .map<ContentBlock>((text) => ({ type: 'p', text }));
}

export function chunkPlainText(text: string, maxChars: number = TXT_AUTO_SECTION_CHARS): string[] {
  const normalized = normalizeLineBreaks(text).trim();
  if (!normalized) return [];

  const chunks: string[] = [];
  let current: string[] = [];
  let currentChars = 0;

  const flush = () => {
    if (current.length === 0) return;
    const joined = current.join('\n').trim();
    if (joined) chunks.push(joined);
    current = [];
    currentChars = 0;
  };

  for (const rawLine of normalized.split('\n')) {
    const line = rawLine.trimEnd();
    if (!line.trim()) {
      if (current.length > 0) {
        current.push('');
        currentChars += 1;
      }
      continue;
    }

    if (line.length > maxChars) {
      flush();
      for (const piece of splitStringByChars(line, maxChars)) {
        chunks.push(piece);
      }
      continue;
    }

    const separator = current.length > 0 ? 1 : 0;
    if (current.length > 0 && currentChars + separator + line.length > maxChars) flush();
    current.push(line);
    currentChars += line.length + (current.length > 1 ? 1 : 0);
  }
  flush();
  return chunks;
}

function buildTxtChapter(index: number, title: string, content: string): LocalParsedChapter {
  const blocks = textToParagraphBlocks(content);
  const pages = paginateBlocks(blocks, TXT_PAGE_MAX_CHARS);
  const charCount = blocks.reduce((sum, block) => sum + measureBlockChars(block), 0);
  return { index, title, blocks, pages, charCount };
}

export function parseTxt(input: string | ArrayBuffer | Uint8Array): LocalParsedDocument {
  const raw = typeof input === 'string' ? stripBom(input) : decodeTxtBytes(input).text;
  const normalized = normalizeLineBreaks(raw);
  const lines = normalized.split('\n');

  const headingIndexes: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (isTxtChapterHeading(lines[i])) headingIndexes.push(i);
  }

  const specs: { title: string; content: string }[] = [];
  if (headingIndexes.length > 0) {
    const firstHeading = headingIndexes[0];
    const preamble = lines.slice(0, firstHeading).join('\n').trim();
    if (preamble) specs.push({ title: '前言', content: preamble });

    headingIndexes.forEach((lineIndex, position) => {
      const end =
        position + 1 < headingIndexes.length ? headingIndexes[position + 1] : lines.length;
      specs.push({
        title: normalizeHeading(lines[lineIndex]),
        content: lines
          .slice(lineIndex + 1, end)
          .join('\n')
          .trim()
      });
    });
  } else {
    const chunks = chunkPlainText(normalized, TXT_AUTO_SECTION_CHARS);
    chunks.forEach((chunk, position) => {
      specs.push({
        title: `Section ${String(position + 1).padStart(2, '0')}`,
        content: chunk
      });
    });
  }

  const chapters = specs.map((spec, index) => buildTxtChapter(index, spec.title, spec.content));
  const charCount = chapters.reduce((sum, chapter) => sum + chapter.charCount, 0);
  return { chapters, charCount };
}
