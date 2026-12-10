import { describe, expect, it } from 'vitest';
import {
  type CanvasTextItem,
  parseFontSize,
  reconstructCanvasBlocks
} from '../src/core/canvas-reconstruct';

describe('canvas-reconstruct', () => {
  it('parses font sizes safely with default fallback', () => {
    expect(parseFontSize('600 22.5px PingFang SC')).toBe(22.5);
    expect(parseFontSize('16px sans-serif')).toBe(16);
    expect(parseFontSize('')).toBe(16);
    expect(parseFontSize(undefined)).toBe(16);
  });

  it('groups characters into headings and paragraphs by font size, indentation, and vertical gap', () => {
    const items: CanvasTextItem[] = [
      // Heading (larger font)
      { t: '第一章 ', x: 40, y: 50, s: 24 },
      { t: '启程', x: 110, y: 50, s: 24 },
      // Paragraph 1 (indented first line + wrapped line)
      { t: '这是第一段', x: 72, y: 100, s: 16 },
      { t: '继续同一段内容。', x: 40, y: 126, s: 16 },
      // Paragraph 2 (indented new paragraph)
      { t: '这是第二段开头。', x: 72, y: 152, s: 16 }
    ];

    const blocks = reconstructCanvasBlocks(items);
    expect(blocks).toEqual([
      { type: 'h', text: '第一章 启程' },
      { type: 'p', text: '这是第一段继续同一段内容。' },
      { type: 'p', text: '这是第二段开头。' }
    ]);
  });

  it('returns empty array for empty inputs', () => {
    expect(reconstructCanvasBlocks([])).toEqual([]);
    expect(reconstructCanvasBlocks(undefined)).toEqual([]);
  });
});
