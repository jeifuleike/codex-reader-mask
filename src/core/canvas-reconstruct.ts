import type { TextBlock } from '../types/adapter';

export interface CanvasTextItem {
  t: string;
  x: number;
  y: number;
  s: number;
}

export function parseFontSize(fontStr: string | null | undefined): number {
  if (!fontStr) return 16;
  const match = String(fontStr).match(/(\d+(?:\.\d+)?)px/);
  return match ? Number.parseFloat(match[1]) : 16;
}

/**
 * Reconstructs ordered heading/paragraph blocks from raw CanvasRenderingContext2D.fillText calls.
 */
export function reconstructCanvasBlocks(items: readonly CanvasTextItem[] | undefined): TextBlock[] {
  if (!items || items.length === 0) return [];

  const sizes = items.map((it) => it.s).sort((a, b) => a - b);
  const bodySize = sizes[Math.floor(sizes.length / 2)] || 16;
  const lineTol = Math.max(4, bodySize * 0.45);

  const sorted = items.slice().sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: Array<{ y: number; items: CanvasTextItem[] }> = [];

  for (const it of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(it.y - last.y) <= lineTol) {
      last.items.push(it);
    } else {
      lines.push({ y: it.y, items: [it] });
    }
  }

  const parsedLines = lines
    .map((ln) => {
      ln.items.sort((a, b) => a.x - b.x);
      const text = ln.items
        .map((it) => it.t)
        .join('')
        .trim();
      const avgSize = ln.items.reduce((acc, it) => acc + it.s, 0) / ln.items.length;
      return { y: ln.y, minX: ln.items[0].x, size: avgSize, text };
    })
    .filter((ln) => ln.text.length > 0);

  if (parsedLines.length === 0) return [];

  const xs = parsedLines.map((l) => l.minX).sort((a, b) => a - b);
  const leftMargin = xs[Math.floor(xs.length * 0.2)] || 0;

  const gaps: number[] = [];
  for (let i = 1; i < parsedLines.length; i++) {
    const g = parsedLines[i].y - parsedLines[i - 1].y;
    if (g > 2 && g < bodySize * 4) gaps.push(g);
  }
  gaps.sort((a, b) => a - b);
  const normalGap = gaps[Math.floor(gaps.length / 2)] || bodySize * 1.6;

  const blocks: TextBlock[] = [];
  let currentPara = '';

  function flushPara() {
    const trimmed = currentPara.trim();
    if (trimmed) blocks.push({ type: 'p', text: trimmed });
    currentPara = '';
  }

  for (let i = 0; i < parsedLines.length; i++) {
    const ln = parsedLines[i];
    const prev = i > 0 ? parsedLines[i - 1] : null;
    const isHeading = ln.size >= bodySize * 1.22 && ln.text.length <= 40;

    if (isHeading) {
      flushPara();
      blocks.push({ type: 'h', text: ln.text });
      continue;
    }

    const gap = prev ? ln.y - prev.y : 0;
    const isIndented = ln.minX - leftMargin >= bodySize * 1.1;
    const isBigGap = prev !== null && gap > normalGap * 1.35;

    if (currentPara && (isIndented || isBigGap)) {
      flushPara();
    }
    currentPara += ln.text;
  }
  flushPara();

  return blocks;
}
