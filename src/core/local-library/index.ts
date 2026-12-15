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
import { LOCAL_MAX_FILE_BYTES } from './folder-scanner';
import { parseMarkdown } from './md-parser';
import { decodeTxtBytes, parseTxt } from './txt-parser';
import type { LocalParsedDocument } from './types';

export type LocalBookFormat = 'txt' | 'markdown' | 'epub';

export function detectLocalBookFormat(fileName: string): LocalBookFormat | null {
  const basename = fileName.trim().split(/[\\/]/).pop() ?? '';
  const dot = basename.lastIndexOf('.');
  if (dot <= 0 || dot === basename.length - 1) return null;
  const extension = basename.slice(dot).toLowerCase();
  if (extension === '.epub') return 'epub';
  if (extension === '.md' || extension === '.markdown') return 'markdown';
  if (extension === '.txt') return 'txt';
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

  if (buffer.byteLength > LOCAL_MAX_FILE_BYTES) {
    throw new Error(
      `本地书籍文件过大（上限 ${Math.round(LOCAL_MAX_FILE_BYTES / (1024 * 1024))} MB）：「${fileName}」`
    );
  }

  const bytes = new Uint8Array(buffer);
  if (format === 'epub') return parseEpub(bytes);
  if (format === 'markdown') return parseMarkdown(decodeTxtBytes(bytes).text);
  return parseTxt(bytes);
}
