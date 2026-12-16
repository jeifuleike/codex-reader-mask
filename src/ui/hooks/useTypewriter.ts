import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { TextBlock } from '../../types/adapter';

export interface TypewriterController {
  finish: () => void;
  isStreaming: () => boolean;
}

export interface TypewriterProgress {
  blockIdx: number;
  charIdx: number;
  done: boolean;
}

export interface RenderedTextSlice {
  type: 'h' | 'p';
  text: string;
  showCursor: boolean;
}

export function useTypewriterProgress(
  lengths: readonly number[],
  enabled: boolean,
  charsPerFrame: number,
  onRegisterController?: (controller: TypewriterController | null) => void
): TypewriterProgress {
  const isInstant = !enabled || lengths.length === 0 || charsPerFrame <= 0;
  const lengthsKey = useMemo(() => lengths.join(','), [lengths]);
  const charsPerFrameRef = useRef(charsPerFrame);
  charsPerFrameRef.current = charsPerFrame;
  const onRegisterRef = useRef(onRegisterController);
  onRegisterRef.current = onRegisterController;

  const [progress, setProgress] = useState<TypewriterProgress>(() => ({
    blockIdx: isInstant ? lengths.length : 0,
    charIdx: 0,
    done: isInstant
  }));

  const doneRef = useRef(progress.done);
  doneRef.current = progress.done;

  useEffect(() => {
    const activeLengths = lengthsKey ? lengthsKey.split(',').map(Number) : [];
    if (isInstant || activeLengths.length === 0) {
      const wasDone = doneRef.current;
      doneRef.current = true;
      if (!wasDone) setProgress({ blockIdx: activeLengths.length, charIdx: 0, done: true });
      return;
    }

    let blockIdx = 0;
    let charIdx = 0;
    let rafId: number | null = null;
    let cancelled = false;
    let lastTick = 0;

    doneRef.current = false;
    setProgress({ blockIdx: 0, charIdx: 0, done: false });

    const finish = () => {
      if (cancelled || doneRef.current) return;
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = null;
      doneRef.current = true;
      setProgress({ blockIdx: activeLengths.length, charIdx: 0, done: true });
    };

    const controller: TypewriterController = {
      finish,
      isStreaming: () => !doneRef.current
    };
    onRegisterRef.current?.(controller);

    const step = (ts: number) => {
      if (cancelled || doneRef.current) return;
      const speed = charsPerFrameRef.current;
      if (speed <= 0) {
        finish();
        return;
      }
      if (lastTick > 0 && ts - lastTick < 30) {
        rafId = requestAnimationFrame(step);
        return;
      }
      const frames = lastTick > 0 ? Math.min(4, Math.max(1, Math.round((ts - lastTick) / 16))) : 1;
      lastTick = ts;
      let budget = Math.max(1, speed * frames);
      while (budget > 0 && blockIdx < activeLengths.length) {
        const len = activeLengths[blockIdx];
        const nextIdx = Math.min(len, charIdx + budget);
        budget -= nextIdx - charIdx;
        charIdx = nextIdx;
        if (charIdx >= len) {
          blockIdx += 1;
          charIdx = 0;
        }
      }

      if (blockIdx >= activeLengths.length) {
        doneRef.current = true;
        setProgress({ blockIdx: activeLengths.length, charIdx: 0, done: true });
      } else {
        setProgress({ blockIdx, charIdx, done: false });
        rafId = requestAnimationFrame(step);
      }
    };

    rafId = requestAnimationFrame(step);

    return () => {
      cancelled = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      onRegisterRef.current?.(null);
    };
  }, [lengthsKey, isInstant]);

  return progress;
}

export function useTypewriter(
  blocks: readonly TextBlock[],
  enabled: boolean,
  charsPerFrame: number,
  onRegisterController?: (controller: TypewriterController | null) => void
): RenderedTextSlice[] {
  const lengths = useMemo(() => blocks.map((b) => b.text.length), [blocks]);

  const progress = useTypewriterProgress(lengths, enabled, charsPerFrame, onRegisterController);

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
