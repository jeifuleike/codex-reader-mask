import { useEffect, useRef, useState } from 'preact/hooks';
import type { TextBlock } from '../../types/adapter';

export interface TypewriterController {
  finish: () => void;
  isStreaming: () => boolean;
}

export interface RenderedTextSlice {
  type: 'h' | 'p';
  text: string;
  showCursor: boolean;
}

export function useTypewriter(
  blocks: readonly TextBlock[],
  enabled: boolean,
  charsPerFrame: number,
  onRegisterController?: (controller: TypewriterController | null) => void
): RenderedTextSlice[] {
  const isInstant = !enabled || blocks.length === 0 || charsPerFrame <= 0;
  const [progress, setProgress] = useState<{ blockIdx: number; charIdx: number; done: boolean }>(
    () => ({
      blockIdx: isInstant ? blocks.length : 0,
      charIdx: 0,
      done: isInstant
    })
  );

  const doneRef = useRef(progress.done);
  doneRef.current = progress.done;

  useEffect(() => {
    if (!enabled || blocks.length === 0 || charsPerFrame <= 0) {
      const wasDone = doneRef.current;
      doneRef.current = true;
      if (!wasDone) setProgress({ blockIdx: blocks.length, charIdx: 0, done: true });
      return;
    }

    let blockIdx = 0;
    let charIdx = 0;
    let rafId: number | null = null;
    let cancelled = false;

    const finish = () => {
      if (cancelled || doneRef.current) return;
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = null;
      doneRef.current = true;
      setProgress({ blockIdx: blocks.length, charIdx: 0, done: true });
    };

    const controller: TypewriterController = {
      finish,
      isStreaming: () => !doneRef.current
    };
    onRegisterController?.(controller);

    const step = () => {
      if (cancelled || doneRef.current) return;
      let budget = Math.max(1, charsPerFrame);
      while (budget > 0 && blockIdx < blocks.length) {
        const text = blocks[blockIdx].text;
        const nextIdx = Math.min(text.length, charIdx + budget);
        budget -= nextIdx - charIdx;
        charIdx = nextIdx;
        if (charIdx >= text.length) {
          blockIdx += 1;
          charIdx = 0;
        }
      }

      if (blockIdx >= blocks.length) {
        doneRef.current = true;
        setProgress({ blockIdx: blocks.length, charIdx: 0, done: true });
      } else {
        setProgress({ blockIdx, charIdx, done: false });
        rafId = requestAnimationFrame(step);
      }
    };

    rafId = requestAnimationFrame(step);

    return () => {
      cancelled = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      onRegisterController?.(null);
    };
  }, [blocks, enabled, charsPerFrame, onRegisterController]);

  if (progress.done) {
    return blocks.map((b) => ({ type: b.type, text: b.text, showCursor: false }));
  }

  const out: RenderedTextSlice[] = [];
  for (let i = 0; i < blocks.length; i++) {
    if (i < progress.blockIdx) {
      out.push({ type: blocks[i].type, text: blocks[i].text, showCursor: false });
    } else if (i === progress.blockIdx) {
      out.push({
        type: blocks[i].type,
        text: blocks[i].text.slice(0, progress.charIdx),
        showCursor: true
      });
    }
  }
  return out;
}
