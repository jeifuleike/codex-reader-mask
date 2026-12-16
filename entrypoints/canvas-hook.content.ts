import {
  type CanvasTextItem,
  parseFontSize,
  reconstructCanvasBlocks
} from '../src/core/canvas-reconstruct';

declare global {
  interface Window {
    __CX_CANVAS_HOOK_INSTALLED__?: boolean;
  }
}

export default defineContentScript({
  matches: ['https://weread.qq.com/web/reader/*'],
  runAt: 'document_start',
  world: 'MAIN',
  main() {
    if (window.__CX_CANVAS_HOOK_INSTALLED__) return;
    window.__CX_CANVAS_HOOK_INSTALLED__ = true;

    const canvasItems = new WeakMap<HTMLCanvasElement, CanvasTextItem[]>();
    let emitTimer: ReturnType<typeof setTimeout> | null = null;

    const origClearRect = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function (
      x: number,
      y: number,
      w: number,
      h: number
    ) {
      const canvas = this.canvas;
      if (canvas && w >= canvas.width * 0.5 && h >= canvas.height * 0.5) {
        canvasItems.set(canvas, []);
      }
      return origClearRect.call(this, x, y, w, h);
    };

    for (const prop of ['width', 'height'] as const) {
      const desc = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, prop);
      if (desc?.set && desc.get) {
        Object.defineProperty(HTMLCanvasElement.prototype, prop, {
          configurable: true,
          enumerable: desc.enumerable,
          get: desc.get,
          set(val: number) {
            canvasItems.set(this, []);
            return desc.set!.call(this, val);
          }
        });
      }
    }

    const origFillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (
      text: string,
      x: number,
      y: number,
      maxWidth?: number
    ) {
      try {
        const canvas = this.canvas;
        if (canvas && typeof text === 'string' && text.length > 0) {
          let list = canvasItems.get(canvas);
          if (!list) {
            list = [];
            canvasItems.set(canvas, list);
          }
          list.push({
            t: text,
            x: Number(x) || 0,
            y: Number(y) || 0,
            s: parseFontSize(this.font)
          });
          scheduleEmit();
        }
      } catch {
        // Never interfere with native canvas drawing
      }
      return maxWidth === undefined
        ? origFillText.call(this, text, x, y)
        : origFillText.call(this, text, x, y, maxWidth);
    };

    function isCanvasVisible(c: HTMLCanvasElement): boolean {
      const rect = c.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      if (
        rect.bottom <= 0 ||
        rect.top >= window.innerHeight ||
        rect.right <= 0 ||
        rect.left >= window.innerWidth
      ) {
        return false;
      }
      const style = window.getComputedStyle(c);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        Number(style.opacity) === 0
      ) {
        return false;
      }
      return true;
    }

    function collectAllBlocks(selector?: string) {
      const query = selector || '.wr_canvasContainer canvas, .readerChapterContent canvas';
      const canvases = Array.from(document.querySelectorAll<HTMLCanvasElement>(query)).filter(
        (c) => {
          const list = canvasItems.get(c);
          if (!list || list.length === 0) return false;
          return isCanvasVisible(c);
        }
      );

      canvases.sort((a, b) => {
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        if (Math.abs(ra.top - rb.top) > 40) return ra.top - rb.top;
        return ra.left - rb.left;
      });

      return canvases.flatMap((c) => reconstructCanvasBlocks(canvasItems.get(c)));
    }

    function emitSnapshot(selector?: string) {
      const blocks = collectAllBlocks(selector);
      if (blocks.length === 0) return;
      window.dispatchEvent(
        new CustomEvent('__cx_canvas_snapshot__', {
          detail: { blocks, ts: Date.now() }
        })
      );
    }

    function scheduleEmit() {
      if (emitTimer) clearTimeout(emitTimer);
      emitTimer = setTimeout(() => {
        emitTimer = null;
        emitSnapshot();
      }, 280);
    }

    window.addEventListener('__cx_request_canvas_snapshot__', (e: Event) => {
      const detail = (e as CustomEvent<{ selector?: string }>).detail;
      emitSnapshot(detail?.selector);
    });

    window.addEventListener('__cx_clear_canvas_cache__', () => {
      if (emitTimer) {
        clearTimeout(emitTimer);
        emitTimer = null;
      }
      for (const c of document.querySelectorAll('canvas')) {
        canvasItems.set(c, []);
      }
    });

    function observeCanvasSwaps() {
      if (!document.body) return;
      const observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
          const targetEl = m.target.nodeType === 1 ? (m.target as Element) : m.target.parentElement;
          if (targetEl?.closest('#cx-app, #cx-boss-overlay, #codex-mask-root')) continue;
          if (m.type === 'childList') {
            const added = Array.from(m.addedNodes);
            if (
              added.some(
                (n) =>
                  n.nodeType === 1 &&
                  ((n as Element).tagName === 'CANVAS' ||
                    Boolean((n as Element).querySelector?.('canvas')))
              )
            ) {
              scheduleEmit();
              return;
            }
          } else if (m.type === 'attributes') {
            const t = m.target as Element | null;
            if (
              t &&
              t.nodeType === 1 &&
              (t.tagName === 'CANVAS' ||
                (typeof t.className === 'string' &&
                  (t.className.includes('canvas') || t.className.includes('renderTarget'))))
            ) {
              scheduleEmit();
              return;
            }
          }
        }
      });
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class']
      });
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', observeCanvasSwaps, { once: true });
    } else {
      observeCanvasSwaps();
    }
  }
});
