import type { ContentBlock } from '../../types/adapter';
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
      return block.items.join('\n');
    default:
      return block.text;
  }
}

export function blocksToSearchText(blocks: readonly ContentBlock[]): string {
  return blocks
    .map(blockToSearchText)
    .filter((text) => text.trim().length > 0)
    .join('\n\n');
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

export function searchInBook(
  file: Pick<LocalFileRecord, 'chapters'>,
  keyword: string
): LocalSearchResult[] {
  const needle = keyword.trim().toLowerCase();
  if (!needle) return [];

  const results: LocalSearchResult[] = [];
  file.chapters.forEach((chapter, chapterIndex) => {
    const pages = chapter.pages.length > 0 ? chapter.pages : [chapter.blocks];
    pages.forEach((blocks, pageIndex) => {
      const text = blocksToSearchText(blocks);
      if (!text) return;
      const haystack = text.toLowerCase();
      let from = 0;
      while (from <= haystack.length - needle.length) {
        const matchStart = haystack.indexOf(needle, from);
        if (matchStart === -1) break;
        const matchEnd = matchStart + needle.length;
        results.push({
          chapterIndex,
          chapterTitle: chapter.title,
          pageIndex,
          snippet: buildSearchSnippet(text, matchStart, matchEnd),
          matchStart,
          matchEnd
        });
        from = matchEnd;
      }
    });
  });
  return results;
}
