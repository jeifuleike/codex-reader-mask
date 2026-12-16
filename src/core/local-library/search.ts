import type { ContentBlock } from '../../types/adapter';
import { flattenWorkspaceFiles } from './folder-scanner';
import { type LocalLibraryStore, localLibraryStore } from './store';
import type { LocalFileRecord, LocalSearchResult } from './types';

export const SEARCH_SNIPPET_RADIUS = 36;

function blockToSearchText(block: ContentBlock): string {
  switch (block.type) {
    case 'card':
      return [block.title, block.meta, block.summary].filter(Boolean).join('\n');
    case 'code':
      return block.code;
    case 'quote':
      return block.text;
    case 'list':
      return block.items.join(block.continuation ? '' : '\n');
    case 'table':
      return [block.headers.join(' | '), ...block.rows.map((row) => row.join(' | '))].join('\n');
    default:
      return block.text;
  }
}

export function blocksToSearchText(blocks: readonly ContentBlock[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    const text = blockToSearchText(block);
    if (text.trim().length === 0) continue;
    if (block.type === 'list' && block.continuation && parts.length > 0) {
      parts[parts.length - 1] += text;
    } else {
      parts.push(text);
    }
  }
  return parts.join('\n\n');
}

export function buildSearchSnippet(
  text: string,
  matchStart: number,
  matchEnd: number,
  radius: number = SEARCH_SNIPPET_RADIUS
): string {
  const start = Math.max(0, matchStart - radius);
  const end = Math.min(text.length, matchEnd + radius);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return `${prefix}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${suffix}`;
}

interface LoweredText {
  text: string;
  starts: number[];
  ends: number[];
}

function lowerCaseForSearch(text: string): LoweredText {
  const lowered = text.toLowerCase();
  const starts: number[] = [];
  const ends: number[] = [];
  let index = 0;
  while (index < text.length) {
    const codePoint = text.codePointAt(index) ?? 0;
    const char = String.fromCodePoint(codePoint);
    const lower = char.toLowerCase();
    for (let i = 0; i < lower.length; i += 1) {
      starts.push(index);
      ends.push(index + char.length);
    }
    index += char.length;
  }
  if (starts.length !== lowered.length) {
    starts.length = 0;
    ends.length = 0;
    for (let i = 0; i < lowered.length; i += 1) {
      starts.push(i);
      ends.push(i + 1);
    }
  }
  return { text: lowered, starts, ends };
}

export function searchInBook(
  file: Pick<LocalFileRecord, 'chapters'>,
  keyword: string
): LocalSearchResult[] {
  const needleText = keyword.trim();
  if (!needleText) return [];
  const needle = lowerCaseForSearch(needleText).text;

  const results: LocalSearchResult[] = [];
  file.chapters.forEach((chapter, chapterIndex) => {
    const pages = chapter.pages.length > 0 ? chapter.pages : [chapter.blocks];
    pages.forEach((blocks, pageIndex) => {
      const text = blocksToSearchText(blocks);
      if (!text) return;
      const haystack = lowerCaseForSearch(text);
      let from = 0;
      while (from <= haystack.text.length - needle.length) {
        const matchStart = haystack.text.indexOf(needle, from);
        if (matchStart === -1) break;
        const matchEndLower = matchStart + needle.length;
        const originalStart = haystack.starts[matchStart];
        const originalEnd = haystack.ends[matchEndLower - 1];
        results.push({
          chapterIndex,
          chapterTitle: chapter.title,
          pageIndex,
          snippet: buildSearchSnippet(text, originalStart, originalEnd),
          matchStart: originalStart,
          matchEnd: originalEnd
        });
        from = matchEndLower;
      }
    });
  });
  return results;
}

export interface WorkspaceSearchResult extends LocalSearchResult {
  relativePath: string;
  fileIndex: number;
  relevance: number;
}

export interface WorkspaceSearchOptions {
  store?: LocalLibraryStore;
}

function normalizeNeedle(keyword: string): string {
  return keyword.trim().toLowerCase();
}

function includesNeedle(text: string | undefined, needle: string): boolean {
  return Boolean(text?.toLowerCase().includes(needle));
}

export async function searchInWorkspace(
  workspaceId: string,
  keyword: string,
  limit?: number,
  options: WorkspaceSearchOptions = {}
): Promise<WorkspaceSearchResult[]> {
  const needle = normalizeNeedle(keyword);
  if (!needle) return [];
  if (typeof limit === 'number' && limit <= 0) return [];

  const store = options.store ?? localLibraryStore;
  const workspace = await store.getWorkspace(workspaceId);
  const files = await store.listFiles(workspaceId);
  if (files.length === 0) return [];

  const filesByPath = new Map(files.map((file) => [file.relativePath, file]));
  const orderedPaths: string[] = [];
  if (workspace && workspace.tree.length > 0) {
    for (const relativePath of flattenWorkspaceFiles(workspace.tree)) {
      if (filesByPath.has(relativePath) && !orderedPaths.includes(relativePath)) {
        orderedPaths.push(relativePath);
      }
    }
  }
  const remaining = files
    .map((file) => file.relativePath)
    .filter((relativePath) => !orderedPaths.includes(relativePath))
    .sort((a, b) => a.localeCompare(b));
  orderedPaths.push(...remaining);

  const collected: WorkspaceSearchResult[] = [];
  for (const [fileIndex, relativePath] of orderedPaths.entries()) {
    const file = filesByPath.get(relativePath);
    if (!file) continue;
    const matches = searchInBook(file, keyword);
    if (matches.length === 0) continue;

    const pathMatch =
      includesNeedle(file.relativePath, needle) || includesNeedle(file.name, needle);
    const titleMatch = includesNeedle(file.title, needle);
    for (const match of matches) {
      const chapterMatch = includesNeedle(match.chapterTitle, needle);
      const relevance =
        matches.length + (pathMatch ? 4 : 0) + (titleMatch ? 3 : 0) + (chapterMatch ? 2 : 0);
      collected.push({
        ...match,
        relativePath,
        fileIndex,
        relevance
      });
    }
  }

  collected.sort((a, b) => {
    if (b.relevance !== a.relevance) return b.relevance - a.relevance;
    if (a.fileIndex !== b.fileIndex) return a.fileIndex - b.fileIndex;
    if (a.chapterIndex !== b.chapterIndex) return a.chapterIndex - b.chapterIndex;
    if (a.pageIndex !== b.pageIndex) return a.pageIndex - b.pageIndex;
    return a.matchStart - b.matchStart;
  });

  if (typeof limit === 'number') return collected.slice(0, Math.floor(limit));
  return collected;
}

export function fileMatchesKeyword(file: LocalFileRecord, keyword: string): boolean {
  const needle = normalizeNeedle(keyword);
  if (!needle) return false;
  return searchInBook(file, keyword).length > 0;
}
