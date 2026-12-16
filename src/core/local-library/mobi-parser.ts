import type { ContentBlock } from '../../types/adapter';
import { TXT_PAGE_MAX_CHARS, measureBlockChars, paginateBlocks, parseTxt } from './txt-parser';
import type { LocalParsedChapter, LocalParsedDocument } from './types';

const PDB_HEADER_SIZE = 78;
const MAX_DECOMPRESSED_BYTES = 64 * 1024 * 1024;

const COMPRESSION_NONE = 1;
const COMPRESSION_PALMDOC = 2;
const COMPRESSION_HUFF_CDIC = 17480;

const EXTH_TYPE_KF8_BOUNDARY = 121;
const EXTH_TYPE_UPDATED_TITLE = 503;

const SKIPPED_TAGS = new Set([
  'script',
  'style',
  'head',
  'title',
  'noscript',
  'svg',
  'iframe',
  'object',
  'meta',
  'link'
]);

const BLOCK_CONTAINER_TAGS = new Set([
  'p',
  'div',
  'section',
  'article',
  'header',
  'footer',
  'main',
  'aside',
  'figure',
  'figcaption',
  'dt',
  'dd',
  'tr'
]);

export class MobiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MobiError';
  }
}

interface PdbRecordRange {
  start: number;
  end: number;
}

interface PdbContainer {
  name: string;
  records: PdbRecordRange[];
}

interface MobiSectionHeader {
  compression: number;
  textRecordCount: number;
  encryptionType: number;
  encoding: number;
  extraDataFlags: number;
  title?: string;
  kf8Boundary?: number;
}

function toBytes(input: ArrayBuffer | Uint8Array): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

function readAscii(bytes: Uint8Array, start: number, length: number): string {
  const end = Math.min(bytes.length, start + length);
  let out = '';
  for (let i = start; i < end; i += 1) {
    const code = bytes[i];
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

function decodeEncodedBytes(bytes: Uint8Array, encoding: number): string {
  const label = encoding === 1252 ? 'windows-1252' : 'utf-8';
  try {
    return new TextDecoder(label).decode(bytes).replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
  }
}

function parsePdbContainer(bytes: Uint8Array): PdbContainer {
  if (bytes.length < PDB_HEADER_SIZE) {
    throw new MobiError('无效的 MOBI/AZW3 文件：文件头长度不足');
  }

  const typeCreator = readAscii(bytes, 60, 8);
  if (typeCreator !== 'BOOKMOBI' && typeCreator !== 'TEXtREAd') {
    throw new MobiError('无效的 MOBI/AZW3 文件：缺少 BOOKMOBI / TEXtREAd 标识');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const recordCount = view.getUint16(76, false);
  const tableEnd = PDB_HEADER_SIZE + recordCount * 8;
  if (recordCount < 2 || tableEnd > bytes.length) {
    throw new MobiError('无效的 MOBI/AZW3 文件：Record 目录表损坏或越界');
  }

  const offsets: number[] = [];
  for (let i = 0; i < recordCount; i += 1) {
    const offset = view.getUint32(PDB_HEADER_SIZE + i * 8, false);
    if (offset > bytes.length || (i > 0 && offset < offsets[i - 1])) {
      throw new MobiError('无效的 MOBI/AZW3 文件：Record 偏移表异常');
    }
    offsets.push(offset);
  }

  const records: PdbRecordRange[] = offsets.map((start, index) => ({
    start,
    end: index + 1 < offsets.length ? offsets[index + 1] : bytes.length
  }));

  const name = readAscii(bytes, 0, 32).replace(/_/g, ' ').trim();
  return { name, records };
}

function parseSectionHeader(record: Uint8Array): MobiSectionHeader {
  if (record.length < 16) {
    throw new MobiError('无效的 MOBI/AZW3 文件：PalmDOC 头长度不足');
  }

  const view = new DataView(record.buffer, record.byteOffset, record.byteLength);
  const compression = view.getUint16(0, false);
  const textRecordCount = view.getUint16(8, false);
  const encryptionType = view.getUint16(12, false);

  let encoding = 65001;
  let extraDataFlags = 0;
  let title: string | undefined;
  let kf8Boundary: number | undefined;

  if (record.length >= 24 && readAscii(record, 16, 4) === 'MOBI') {
    const mobiHeaderLength = view.getUint32(20, false);
    if (record.length >= 32) {
      encoding = view.getUint32(28, false) || 65001;
    }
    if (record.length >= 92) {
      const fullNameOffset = view.getUint32(84, false);
      const fullNameLength = view.getUint32(88, false);
      if (
        fullNameLength > 0 &&
        fullNameOffset < record.length &&
        fullNameOffset + fullNameLength <= record.length
      ) {
        const candidate = decodeEncodedBytes(
          record.subarray(fullNameOffset, fullNameOffset + fullNameLength),
          encoding
        ).trim();
        if (candidate) title = candidate;
      }
    }
    if (mobiHeaderLength >= 228 && record.length >= 244) {
      extraDataFlags = view.getUint16(242, false);
    }

    const exthFlags = record.length >= 132 ? view.getUint32(128, false) : 0;
    const exthStart = 16 + mobiHeaderLength;
    if ((exthFlags & 0x40) !== 0 && exthStart + 12 <= record.length) {
      if (readAscii(record, exthStart, 4) === 'EXTH') {
        const exthCount = view.getUint32(exthStart + 8, false);
        let cursor = exthStart + 12;
        for (let i = 0; i < exthCount && cursor + 8 <= record.length; i += 1) {
          const type = view.getUint32(cursor, false);
          const length = view.getUint32(cursor + 4, false);
          if (length < 8 || cursor + length > record.length) break;
          const payload = record.subarray(cursor + 8, cursor + length);
          if (type === EXTH_TYPE_UPDATED_TITLE && payload.length > 0) {
            const updatedTitle = decodeEncodedBytes(payload, encoding).trim();
            if (updatedTitle) title = updatedTitle;
          } else if (type === EXTH_TYPE_KF8_BOUNDARY && payload.length >= 4) {
            const boundary = new DataView(
              payload.buffer,
              payload.byteOffset,
              payload.byteLength
            ).getUint32(0, false);
            if (boundary > 0 && boundary !== 0xffffffff) {
              kf8Boundary = boundary;
            }
          }
          cursor += length;
        }
      }
    }
  }

  return {
    compression,
    textRecordCount,
    encryptionType,
    encoding,
    extraDataFlags,
    title,
    kf8Boundary
  };
}

function readTrailingVarint(bytes: Uint8Array, end: number): number {
  let value = 0;
  let shift = 0;
  let pos = end - 1;
  let count = 0;
  while (pos >= 0 && count < 4) {
    const byte = bytes[pos];
    value |= (byte & 0x7f) << shift;
    shift += 7;
    count += 1;
    if ((byte & 0x80) !== 0) break;
    pos -= 1;
  }
  return value;
}

export function stripTrailingBytes(record: Uint8Array, extraDataFlags: number): Uint8Array {
  if (extraDataFlags === 0 || record.length === 0) return record;
  let end = record.length;
  let flags = extraDataFlags >> 1;
  while (flags > 0 && end > 0) {
    if ((flags & 1) !== 0) {
      const size = readTrailingVarint(record, end);
      if (size <= 0 || size > end) break;
      end -= size;
    }
    flags >>= 1;
  }
  if ((extraDataFlags & 1) !== 0 && end > 0) {
    const overlapSize = (record[end - 1] & 0x03) + 1;
    if (overlapSize <= end) {
      end -= overlapSize;
    }
  }
  return record.subarray(0, end);
}

export function decompressPalmDoc(input: Uint8Array): Uint8Array {
  const output: number[] = [];
  let i = 0;
  while (i < input.length) {
    const byte = input[i];
    i += 1;

    if (byte === 0 || (byte >= 0x09 && byte <= 0x7f)) {
      output.push(byte);
    } else if (byte >= 0x01 && byte <= 0x08) {
      const count = Math.min(byte, input.length - i);
      for (let k = 0; k < count; k += 1) {
        output.push(input[i + k]);
      }
      i += count;
    } else if (byte >= 0x80 && byte <= 0xbf) {
      if (i >= input.length) break;
      const next = input[i];
      i += 1;
      const pair = ((byte << 8) | next) & 0x3fff;
      const distance = pair >> 3;
      const length = (pair & 0x07) + 3;
      if (distance === 0 || distance > output.length) {
        throw new MobiError('MOBI/AZW3 文件解压失败：PalmDOC 回溯偏移越界');
      }
      for (let k = 0; k < length; k += 1) {
        output.push(output[output.length - distance]);
      }
    } else {
      output.push(0x20);
      output.push(byte ^ 0x80);
    }

    if (output.length > MAX_DECOMPRESSED_BYTES) {
      throw new MobiError('MOBI/AZW3 文件体积超出安全解压上限');
    }
  }
  return Uint8Array.from(output);
}

function concatChunks(chunks: readonly Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

function extractTextStream(
  bytes: Uint8Array,
  pdb: PdbContainer,
  headerRecordIndex: number,
  header: MobiSectionHeader
): string {
  if (header.encryptionType !== 0) {
    throw new MobiError('该 MOBI/AZW3 文件受 DRM 加密保护，暂不支持直接解析');
  }
  if (header.compression === COMPRESSION_HUFF_CDIC) {
    throw new MobiError('暂不支持 Huff/CDIC 压缩格式的 MOBI/AZW3 文件');
  }
  if (header.compression !== COMPRESSION_NONE && header.compression !== COMPRESSION_PALMDOC) {
    throw new MobiError(`不支持的 MOBI/AZW3 压缩类型：${header.compression}`);
  }

  const firstTextRecord = headerRecordIndex + 1;
  const available = Math.max(0, pdb.records.length - firstTextRecord);
  const count = Math.min(header.textRecordCount, available);
  if (count === 0) {
    throw new MobiError('无效的 MOBI/AZW3 文件：未找到可读取的正文记录');
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  for (let i = 0; i < count; i += 1) {
    const range = pdb.records[firstTextRecord + i];
    const raw = bytes.subarray(range.start, range.end);
    const trimmed = stripTrailingBytes(raw, header.extraDataFlags);
    const decoded =
      header.compression === COMPRESSION_PALMDOC ? decompressPalmDoc(trimmed) : trimmed;
    totalBytes += decoded.length;
    if (totalBytes > MAX_DECOMPRESSED_BYTES) {
      throw new MobiError('MOBI/AZW3 文件体积超出安全解压上限');
    }
    chunks.push(decoded);
  }

  const merged = concatChunks(chunks);
  return decodeEncodedBytes(merged, header.encoding).replace(/\0/g, '');
}

interface RawChapterDraft {
  title?: string;
  blocks: ContentBlock[];
}

function normalizeInlineText(text: string): string {
  return text
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractHtmlChapters(html: string): RawChapterDraft[] {
  if (typeof DOMParser !== 'function') return [];
  const normalizedHtml = html
    .replace(/<\s*mbp:pagebreak\b[^>]*\/?\s*>/gi, '<hr data-cx-pagebreak="1">')
    .replace(/<\s*\/\s*mbp:pagebreak\s*>/gi, '');
  const doc = new DOMParser().parseFromString(normalizedHtml, 'text/html');
  const root = doc.body ?? doc.documentElement;
  if (!root) return [];

  const chapters: RawChapterDraft[] = [];
  let current: RawChapterDraft = { blocks: [] };
  let inlineBuffer: string[] = [];

  const flushInline = () => {
    const text = normalizeInlineText(inlineBuffer.join(''));
    inlineBuffer = [];
    if (text) current.blocks.push({ type: 'p', text });
  };

  const startNewChapter = (title?: string) => {
    flushInline();
    if (current.blocks.length > 0 || current.title) {
      chapters.push(current);
    }
    current = { ...(title ? { title } : {}), blocks: [] };
  };

  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      inlineBuffer.push(node.nodeValue ?? '');
      return;
    }
    if (node.nodeType !== 1) return;

    const el = node as Element;
    const tag = (el.tagName || el.nodeName || '').toLowerCase();
    const localTag = tag.includes(':') ? tag.slice(tag.indexOf(':') + 1) : tag;

    if (SKIPPED_TAGS.has(localTag)) return;

    if (localTag === 'pagebreak' || (localTag === 'hr' && el.hasAttribute('data-cx-pagebreak'))) {
      startNewChapter();
      return;
    }

    if (localTag === 'br') {
      flushInline();
      return;
    }

    if (localTag === 'h1' || localTag === 'h2' || localTag === 'h3') {
      flushInline();
      const text = normalizeInlineText(el.textContent ?? '');
      if (!text) return;
      const level = localTag === 'h1' ? 1 : localTag === 'h2' ? 2 : 3;
      if (level <= 2 && current.blocks.length > 0) {
        startNewChapter(text);
      } else if (!current.title) {
        current.title = text;
      }
      current.blocks.push({ type: 'h', text, level });
      return;
    }

    if (localTag === 'pre') {
      flushInline();
      const code = (el.textContent ?? '').replace(/\r\n?/g, '\n').trimEnd();
      if (code.trim()) {
        current.blocks.push({ type: 'code', code });
      }
      return;
    }

    if (localTag === 'blockquote') {
      flushInline();
      const text = normalizeInlineText(el.textContent ?? '');
      if (text) {
        current.blocks.push({ type: 'quote', text });
      }
      return;
    }

    if (localTag === 'ul' || localTag === 'ol') {
      flushInline();
      const items: string[] = [];
      for (let i = 0; i < el.children.length; i += 1) {
        const child = el.children[i];
        const childTag = (child.tagName || '').toLowerCase();
        if (childTag !== 'li') continue;
        const itemText = normalizeInlineText(child.textContent ?? '');
        if (itemText) items.push(itemText);
      }
      if (items.length > 0) {
        current.blocks.push({ type: 'list', ordered: localTag === 'ol', items });
      }
      return;
    }

    const isBlock = BLOCK_CONTAINER_TAGS.has(localTag);
    if (isBlock) flushInline();
    for (let i = 0; i < el.childNodes.length; i += 1) {
      walk(el.childNodes[i]);
    }
    if (isBlock) flushInline();
  };

  walk(root);
  flushInline();
  if (current.blocks.length > 0 || current.title) {
    chapters.push(current);
  }

  return chapters.filter((chapter) => chapter.blocks.length > 0);
}

function looksLikeHtml(text: string): boolean {
  return /<\s*(?:html|body|p|div|h[1-3]|br|blockquote|ul|ol|pre|mbp:pagebreak)\b/i.test(text);
}

function buildParsedChapter(
  index: number,
  title: string,
  blocks: readonly ContentBlock[]
): LocalParsedChapter {
  const pages = paginateBlocks(blocks, TXT_PAGE_MAX_CHARS);
  const charCount = blocks.reduce((sum, block) => sum + measureBlockChars(block), 0);
  return { index, title, blocks: [...blocks], pages, charCount };
}

export function parseMobi(input: ArrayBuffer | Uint8Array): LocalParsedDocument {
  const bytes = toBytes(input);
  const pdb = parsePdbContainer(bytes);

  const primaryRange = pdb.records[0];
  const primaryHeader = parseSectionHeader(bytes.subarray(primaryRange.start, primaryRange.end));

  let activeIndex = 0;
  let activeHeader = primaryHeader;

  if (primaryHeader.kf8Boundary !== undefined && primaryHeader.kf8Boundary < pdb.records.length) {
    const kf8Range = pdb.records[primaryHeader.kf8Boundary];
    const kf8Header = parseSectionHeader(bytes.subarray(kf8Range.start, kf8Range.end));
    if (
      kf8Header.encryptionType === 0 &&
      (kf8Header.compression === COMPRESSION_NONE || kf8Header.compression === COMPRESSION_PALMDOC)
    ) {
      activeIndex = primaryHeader.kf8Boundary;
      activeHeader = kf8Header;
    }
  }

  const rawText = extractTextStream(bytes, pdb, activeIndex, activeHeader);
  const title = activeHeader.title || primaryHeader.title || pdb.name || undefined;

  if (looksLikeHtml(rawText)) {
    const htmlChapters = extractHtmlChapters(rawText);
    if (htmlChapters.length > 1 || (htmlChapters.length === 1 && htmlChapters[0].title)) {
      const chapters = htmlChapters.map((draft, index) =>
        buildParsedChapter(index, draft.title || `Chapter ${index + 1}`, draft.blocks)
      );
      const charCount = chapters.reduce((sum, chapter) => sum + chapter.charCount, 0);
      return {
        ...(title ? { title } : {}),
        chapters,
        charCount
      };
    }

    if (htmlChapters.length === 1) {
      const plainText = htmlChapters[0].blocks
        .map((block) => {
          if (block.type === 'code') return block.code;
          if (block.type === 'list') return block.items.join('\n');
          if (block.type === 'table') {
            return [block.headers.join(' | '), ...block.rows.map((row) => row.join(' | '))].join(
              '\n'
            );
          }
          if (block.type === 'card') return block.title;
          return block.text;
        })
        .join('\n\n');
      const parsed = parseTxt(plainText);
      return {
        ...(title ? { title } : parsed.title ? { title: parsed.title } : {}),
        chapters: parsed.chapters,
        charCount: parsed.charCount
      };
    }
  }

  const parsed = parseTxt(rawText);
  return {
    ...(title ? { title } : parsed.title ? { title: parsed.title } : {}),
    chapters: parsed.chapters,
    charCount: parsed.charCount
  };
}
