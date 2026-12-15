export * from './types';
export * from './txt-parser';
export * from './md-parser';
export * from './zip-reader';
export * from './epub-parser';
export * from './search';
export * from './store';
export * from './folder-scanner';
export * from './workspace-manager';

import { parseEpub } from './epub-parser';
import { parseMarkdown } from './md-parser';
import { decodeTxtBytes, parseTxt } from './txt-parser';
import type { LocalParsedDocument } from './types';

export type LocalBookFormat = 'txt' | 'markdown' | 'epub';

export function detectLocalBookFormat(fileName: string): LocalBookFormat | null {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.epub')) return 'epub';
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'markdown';
  if (lower.endsWith('.txt')) return 'txt';
  return null;
}

export async function parseLocalBookFile(
  fileName: string,
  buffer: ArrayBuffer
): Promise<LocalParsedDocument> {
  const format = detectLocalBookFormat(fileName);
  if (!format) {
    throw new Error(
      `不支持的本地书籍格式：「${fileName}」（仅支持 .txt / .md / .markdown / .epub）`
    );
  }

  const bytes = new Uint8Array(buffer);
  if (format === 'epub') return parseEpub(bytes);
  if (format === 'markdown') return parseMarkdown(decodeTxtBytes(bytes).text);
  return parseTxt(bytes);
}
