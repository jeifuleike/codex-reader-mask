import { FOLLOWUP_PROMPTS, INITIAL_PROMPT, MAX_SESSION_PAGES } from '../config/disguise';
import type { ContentBlock, PageDirection, PageRecord } from '../types/adapter';

export function computeBlocksSignature(blocks: readonly ContentBlock[]): string {
  return blocks
    .map((b) => {
      if (b.type === 'card') {
        return `${b.title || ''}|${b.meta || ''}|${b.summary || ''}`;
      }
      if (b.type === 'code') {
        return `code:${b.lang || ''}|${b.code || ''}`;
      }
      if (b.type === 'quote') {
        return `quote:${b.text || ''}`;
      }
      if (b.type === 'list') {
        const prefix = b.continuation ? 'cont:' : '';
        return `${prefix}${b.ordered ? 'ol' : 'ul'}:${(b.items || []).join('\u001f')}`;
      }
      if (b.type === 'table') {
        const head = (b.headers || []).join('|');
        const body = (b.rows || []).map((row) => row.join('|')).join('\n');
        return `table:${head}\n${body}`;
      }
      return b.text || '';
    })
    .join('\n')
    .slice(0, 300);
}

export function normalizeTitle(str: string | null | undefined): string {
  return String(str || '')
    .replace(/\s+/g, '')
    .trim();
}

export function computeNextPageNum(
  existingPages: readonly PageRecord[],
  direction: PageDirection
): number {
  if (existingPages.length === 0) return 1;
  return direction === 'prev'
    ? existingPages[0].pageNum - 1
    : existingPages[existingPages.length - 1].pageNum + 1;
}

export function buildUserPrompt(
  isFirst: boolean,
  pageNum: number,
  customPrompt?: string | null
): string {
  const shouldShowBubble = isFirst || Boolean(customPrompt) || Math.abs(pageNum) % 2 === 1;
  if (!shouldShowBubble) return '';
  if (customPrompt) return customPrompt;
  if (isFirst) return INITIAL_PROMPT;
  return FOLLOWUP_PROMPTS[Math.abs(pageNum) % FOLLOWUP_PROMPTS.length];
}

export function trimPages(
  pages: readonly PageRecord[],
  maxPages: number = MAX_SESSION_PAGES
): PageRecord[] {
  if (pages.length <= maxPages) return pages.slice();
  return pages.slice(pages.length - maxPages);
}

export function upsertPageBySlot(
  existing: readonly PageRecord[],
  record: PageRecord,
  maxPages: number = MAX_SESSION_PAGES
): PageRecord[] {
  const idx = existing.findIndex((p) => p.pageNum === record.pageNum);
  const next =
    idx !== -1
      ? existing.map((item, i) => (i === idx ? record : item))
      : [...existing, record].sort((a, b) => a.pageNum - b.pageNum);
  if (next.length <= maxPages) return next;
  const activeIdx = next.findIndex((p) => p.pageNum === record.pageNum);
  if (activeIdx !== -1 && activeIdx < next.length - 1 - activeIdx) {
    return next.slice(0, maxPages);
  }
  return next.slice(next.length - maxPages);
}
