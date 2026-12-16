import type { ContentBlock, ListBlock, TableBlock, TextBlock } from '../../types/adapter';
import { TXT_PAGE_MAX_CHARS, measureBlockChars, paginateBlocks } from './txt-parser';
import type { LocalParsedChapter, LocalParsedDocument } from './types';

interface FrontmatterResult {
  body: string;
  title?: string;
}

interface HeadingLine {
  level: number;
  text: string;
}

interface RawChapter {
  title: string;
  lines: string[];
}

const FENCE_PATTERN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const HEADING_PATTERN = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*$/;
const UNORDERED_LIST_PATTERN = /^ {0,3}[-*+][ \t]+(.*)$/;
const ORDERED_LIST_PATTERN = /^ {0,3}\d+[.)][ \t]+(.*)$/;
const BLOCKQUOTE_PATTERN = /^ {0,3}>[ \t]?(.*)$/;
const THEMATIC_BREAK_PATTERN = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

function stripBom(text: string): string {
  return text.replace(/^\uFEFF/, '');
}

function normalizeLineBreaks(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

function parseHeadingLine(line: string): HeadingLine | null {
  const match = line.match(HEADING_PATTERN);
  if (!match) return null;
  const text = match[2].replace(/[ \t]+#+[ \t]*$/, '').trim();
  if (!text) return null;
  return { level: match[1].length, text };
}

function parseFenceOpen(line: string): { char: '`' | '~'; length: number; info: string } | null {
  const match = line.match(FENCE_PATTERN);
  if (!match) return null;
  const marker = match[1];
  if (marker[0] === '`' && match[2].includes('`')) return null;
  return {
    char: marker[0] as '`' | '~',
    length: marker.length,
    info: match[2].trim()
  };
}

function isFenceClose(line: string, fence: { char: '`' | '~'; length: number }): boolean {
  const match = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
  return Boolean(match && match[1][0] === fence.char && match[1].length >= fence.length);
}

function unquoteYaml(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1).trim();
    }
  }
  return trimmed;
}

export function stripFrontmatter(markdown: string): FrontmatterResult {
  const lines = normalizeLineBreaks(stripBom(markdown)).split('\n');
  if (lines[0]?.trim() !== '---') return { body: lines.join('\n') };

  let closingIndex = -1;
  for (let i = 1; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed === '---' || trimmed === '...') {
      closingIndex = i;
      break;
    }
  }
  if (closingIndex === -1) return { body: lines.join('\n') };

  let title: string | undefined;
  for (let i = 1; i < closingIndex; i += 1) {
    const match = lines[i].match(/^title\s*:\s*(.+)$/i);
    if (match) {
      const value = unquoteYaml(match[1]);
      if (value) title = value;
      break;
    }
  }

  return {
    body: lines.slice(closingIndex + 1).join('\n'),
    ...(title ? { title } : {})
  };
}

function findHeadingLevels(lines: readonly string[]): number[] {
  const levels = new Set<number>();
  let fence: { char: '`' | '~'; length: number } | null = null;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx];
    if (fence) {
      if (isFenceClose(line, fence)) fence = null;
      continue;
    }
    const opened = parseFenceOpen(line);
    if (opened) {
      fence = { char: opened.char, length: opened.length };
      continue;
    }
    const heading = parseHeadingLine(line);
    if (heading) levels.add(heading.level);
  }
  return [...levels].sort((a, b) => a - b);
}

function pickSplitLevel(levels: readonly number[]): number | null {
  if (levels.includes(2)) return 2;
  if (levels.includes(1)) return 1;
  if (levels.includes(3)) return 3;
  return null;
}

function splitChapters(lines: readonly string[], splitLevel: number | null): RawChapter[] {
  if (splitLevel === null) {
    return [{ title: '', lines: [...lines] }];
  }

  const chapters: RawChapter[] = [];
  let preamble: string[] = [];
  let current: RawChapter | null = null;
  let fence: { char: '`' | '~'; length: number } | null = null;

  const flush = () => {
    if (!current) return;
    chapters.push(current);
    current = null;
  };

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx];
    if (fence) {
      if (current) current.lines.push(line);
      else preamble.push(line);
      if (isFenceClose(line, fence)) fence = null;
      continue;
    }
    const opened = parseFenceOpen(line);
    if (opened) {
      fence = { char: opened.char, length: opened.length };
      if (current) current.lines.push(line);
      else preamble.push(line);
      continue;
    }

    const heading = parseHeadingLine(line);
    if (heading && heading.level === splitLevel) {
      if (!current && preamble.some((entry) => entry.trim())) {
        chapters.push({ title: '', lines: preamble });
      }
      preamble = [];
      flush();
      current = { title: heading.text, lines: [] };
      continue;
    }

    if (current) current.lines.push(line);
    else preamble.push(line);
  }

  if (!current && preamble.some((entry) => entry.trim())) {
    chapters.push({ title: '', lines: preamble });
  }
  flush();
  return chapters;
}

function makeHeadingBlock(heading: HeadingLine): TextBlock {
  const level = Math.min(3, Math.max(1, heading.level)) as 1 | 2 | 3;
  return { type: 'h', text: heading.text, level };
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let current = '';
  let inCode = false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (ch === '`') {
      inCode = !inCode;
      current += ch;
      continue;
    }
    if (ch === '|' && !inCode) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function parseTableDelimiter(line: string): Array<'left' | 'center' | 'right' | null> | null {
  if (!line.includes('|') || !line.includes('-')) return null;
  const cells = splitTableRow(line);
  if (cells.length === 0) return null;
  const aligns: Array<'left' | 'center' | 'right' | null> = [];
  for (const cell of cells) {
    if (!/^:?-{3,}:?$/.test(cell)) return null;
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    aligns.push(left && right ? 'center' : right ? 'right' : left ? 'left' : null);
  }
  return aligns;
}

function normalizeTableCells(cells: string[], colCount: number): string[] {
  if (cells.length === colCount) return cells;
  if (cells.length > colCount) return cells.slice(0, colCount);
  return [...cells, ...Array.from({ length: colCount - cells.length }, () => '')];
}

function parseBlocks(lines: readonly string[]): ContentBlock[] {
  const blocks: ContentBlock[] = [];
  let paragraph: string[] = [];
  let fence: {
    char: '`' | '~';
    length: number;
    lang?: string;
    lines: string[];
  } | null = null;
  let list: { ordered: boolean; items: string[] } | null = null;
  let quote: string[] | null = null;

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    const text = paragraph.join('\n').trim();
    if (text) blocks.push({ type: 'p', text });
    paragraph = [];
  };

  const flushList = () => {
    if (!list) return;
    const block: ListBlock = { type: 'list', items: list.items };
    if (list.ordered) block.ordered = true;
    blocks.push(block);
    list = null;
  };

  const flushQuote = () => {
    if (!quote) return;
    const text = quote.join('\n').trim();
    if (text) blocks.push({ type: 'quote', text });
    quote = null;
  };

  const flushAll = () => {
    flushParagraph();
    flushList();
    flushQuote();
  };

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx];
    if (fence) {
      if (isFenceClose(line, fence)) {
        blocks.push({
          type: 'code',
          ...(fence.lang ? { lang: fence.lang } : {}),
          code: fence.lines.join('\n')
        });
        fence = null;
      } else {
        fence.lines.push(line);
      }
      continue;
    }

    const opened = parseFenceOpen(line);
    if (opened) {
      flushAll();
      const lang = opened.info.split(/\s+/)[0] || undefined;
      fence = {
        char: opened.char,
        length: opened.length,
        ...(lang ? { lang } : {}),
        lines: []
      };
      continue;
    }

    if (!line.trim()) {
      flushAll();
      continue;
    }

    const quoteMatch = line.match(BLOCKQUOTE_PATTERN);
    if (quoteMatch) {
      flushParagraph();
      flushList();
      if (!quote) quote = [];
      quote.push(quoteMatch[1]);
      continue;
    }

    if (THEMATIC_BREAK_PATTERN.test(line)) {
      flushAll();
      continue;
    }

    const unordered = line.match(UNORDERED_LIST_PATTERN);
    const ordered = unordered ? null : line.match(ORDERED_LIST_PATTERN);
    if (unordered || ordered) {
      flushParagraph();
      flushQuote();
      const isOrdered = Boolean(ordered);
      const content = (ordered ? ordered[1] : (unordered?.[1] ?? '')).trim();
      if (list && list.ordered !== isOrdered) flushList();
      if (!list) list = { ordered: isOrdered, items: [] };
      list.items.push(content);
      continue;
    }

    if (list && /^ {2,}\S/.test(line)) {
      const lastIndex = list.items.length - 1;
      if (lastIndex >= 0) {
        list.items[lastIndex] = `${list.items[lastIndex]} ${line.trim()}`.trim();
      }
      continue;
    }

    const heading = parseHeadingLine(line);
    if (heading) {
      flushAll();
      blocks.push(makeHeadingBlock(heading));
      continue;
    }

    if (line.includes('|') && lineIdx + 1 < lines.length) {
      const align = parseTableDelimiter(lines[lineIdx + 1]);
      if (align) {
        const headers = splitTableRow(line);
        if (headers.length === align.length && headers.some((cell) => cell.length > 0)) {
          flushAll();
          const rows: string[][] = [];
          lineIdx += 2;
          while (lineIdx < lines.length) {
            const rowLine = lines[lineIdx];
            if (
              !rowLine.trim() ||
              !rowLine.includes('|') ||
              parseFenceOpen(rowLine) ||
              parseHeadingLine(rowLine) ||
              BLOCKQUOTE_PATTERN.test(rowLine) ||
              THEMATIC_BREAK_PATTERN.test(rowLine)
            ) {
              lineIdx -= 1;
              break;
            }
            rows.push(normalizeTableCells(splitTableRow(rowLine), headers.length));
            lineIdx += 1;
          }
          const tableBlock: TableBlock = { type: 'table', headers, rows, align };
          blocks.push(tableBlock);
          continue;
        }
      }
    }

    if (quote) flushQuote();
    if (list) flushList();
    paragraph.push(line.trim());
  }

  if (fence) {
    blocks.push({
      type: 'code',
      ...(fence.lang ? { lang: fence.lang } : {}),
      code: fence.lines.join('\n')
    });
  }
  flushAll();
  return blocks;
}

function buildChapter(index: number, title: string, lines: readonly string[]): LocalParsedChapter {
  const blocks = parseBlocks(lines);
  const pages = paginateBlocks(blocks, TXT_PAGE_MAX_CHARS);
  const charCount = blocks.reduce((sum, block) => sum + measureBlockChars(block), 0);
  return { index, title, blocks, pages, charCount };
}

export function parseMarkdown(markdown: string): LocalParsedDocument {
  const { body, title: frontmatterTitle } = stripFrontmatter(markdown);
  const lines = normalizeLineBreaks(body).split('\n');
  const splitLevel = pickSplitLevel(findHeadingLevels(lines));
  const rawChapters = splitChapters(lines, splitLevel);

  let docTitle = frontmatterTitle;
  if (!docTitle && rawChapters.length > 1 && rawChapters[0].title === '') {
    const preambleLines = rawChapters[0].lines.filter((line) => line.trim().length > 0);
    const heading = preambleLines.length === 1 ? parseHeadingLine(preambleLines[0]) : null;
    if (heading && heading.level === 1) {
      docTitle = heading.text;
      rawChapters.shift();
    }
  }

  const chapters = rawChapters.map((chapter, index) => {
    const chapterTitle = chapter.title || docTitle || `Section ${index + 1}`;
    return buildChapter(index, chapterTitle, chapter.lines);
  });

  const charCount = chapters.reduce((sum, chapter) => sum + chapter.charCount, 0);
  return {
    ...(docTitle ? { title: docTitle } : {}),
    chapters,
    charCount
  };
}

export function computeContentHash(text: string): string {
  const normalized = normalizeLineBreaks(stripBom(text));
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < normalized.length; i += 1) {
    const code = normalized.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + ((i & 0xff) << 8);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  h1 = (h1 ^ (h1 >>> 16)) >>> 0;
  h2 = (h2 ^ (h2 >>> 16)) >>> 0;
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}
