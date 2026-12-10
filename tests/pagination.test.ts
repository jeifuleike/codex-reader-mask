import { describe, expect, it } from 'vitest';
import { INITIAL_PROMPT } from '../src/config/disguise';
import {
  buildUserPrompt,
  computeBlocksSignature,
  computeNextPageNum,
  normalizeTitle,
  trimPages
} from '../src/core/pagination';
import type { PageRecord } from '../src/types/adapter';

function makePage(pageNum: number): PageRecord {
  return {
    pageNum,
    pageLabel: `P.${pageNum}`,
    sig: `sig-${pageNum}`,
    chapter: 'Ch1',
    blocks: [{ type: 'p', text: `Body ${pageNum}` }],
    userPrompt: '',
    animate: false
  };
}

describe('pagination helpers', () => {
  it('computes deterministic block signatures for text and cards', () => {
    const sig = computeBlocksSignature([
      { type: 'h', text: 'Title' },
      { type: 'card', title: '@dev', meta: '1m', summary: 'post body' }
    ]);
    expect(sig).toBe('Title\n@dev|1m|post body');
  });

  it('computes next and previous page numbers properly', () => {
    expect(computeNextPageNum([], 'next')).toBe(1);
    const pages = [makePage(1), makePage(2)];
    expect(computeNextPageNum(pages, 'next')).toBe(3);
    expect(computeNextPageNum(pages, 'prev')).toBe(0);
  });

  it('builds prompts for initial, odd, and custom turns', () => {
    expect(buildUserPrompt(true, 1)).toBe(INITIAL_PROMPT);
    expect(buildUserPrompt(false, 2)).toBe('');
    expect(buildUserPrompt(false, 3).length).toBeGreaterThan(0);
    expect(buildUserPrompt(false, 2, 'Custom query')).toBe('Custom query');
  });

  it('trims session pages to max capacity and normalizes titles', () => {
    const many = Array.from({ length: 10 }, (_, i) => makePage(i + 1));
    const trimmed = trimPages(many, 4);
    expect(trimmed.map((p) => p.pageNum)).toEqual([7, 8, 9, 10]);
    expect(normalizeTitle('  第一 章 \n 标题 ')).toBe('第一章标题');
  });
});
