(() => {
  'use strict';

  if (window.__CX_CANVAS_HOOK_INSTALLED__) return;
  window.__CX_CANVAS_HOOK_INSTALLED__ = true;

  const canvasItems = new WeakMap();
  let emitTimer = null;

  function parseFontSize(fontStr) {
    if (!fontStr) return 16;
    const m = String(fontStr).match(/(\d+(?:\.\d+)?)px/);
    return m ? parseFloat(m[1]) : 16;
  }

  const origClearRect = CanvasRenderingContext2D.prototype.clearRect;
  CanvasRenderingContext2D.prototype.clearRect = function (x, y, w, h) {
    const canvas = this.canvas;
    if (canvas && w >= canvas.width * 0.5 && h >= canvas.height * 0.5) {
      canvasItems.set(canvas, []);
    }
    return origClearRect.call(this, x, y, w, h);
  };

  // Reset buffer when a site clears/resizes canvas via width/height setters (spec-guaranteed pixel wipe)
  ['width', 'height'].forEach((prop) => {
    const desc = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, prop);
    if (desc && desc.set && desc.get) {
      Object.defineProperty(HTMLCanvasElement.prototype, prop, {
        configurable: true,
        enumerable: desc.enumerable,
        get: desc.get,
        set(val) {
          canvasItems.set(this, []);
          return desc.set.call(this, val);
        }
      });
    }
  });

  const origFillText = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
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
    } catch (_) {
      // Never interfere with native canvas drawing
    }
    return origFillText.apply(this, arguments);
  };

  function reconstructCanvasBlocks(items) {
    if (!items || items.length === 0) return [];

    const sizes = items.map((it) => it.s).sort((a, b) => a - b);
    const bodySize = sizes[Math.floor(sizes.length / 2)] || 16;
    const lineTol = Math.max(4, bodySize * 0.45);

    const sorted = items.slice().sort((a, b) => a.y - b.y || a.x - b.x);
    const lines = [];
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
        const text = ln.items.map((it) => it.t).join('').trim();
        const avgSize = ln.items.reduce((acc, it) => acc + it.s, 0) / ln.items.length;
        return { y: ln.y, minX: ln.items[0].x, size: avgSize, text };
      })
      .filter((ln) => ln.text.length > 0);

    if (parsedLines.length === 0) return [];

    const xs = parsedLines.map((l) => l.minX).sort((a, b) => a - b);
    const leftMargin = xs[Math.floor(xs.length * 0.2)] || 0;

    const gaps = [];
    for (let i = 1; i < parsedLines.length; i++) {
      const g = parsedLines[i].y - parsedLines[i - 1].y;
      if (g > 2 && g < bodySize * 4) gaps.push(g);
    }
    gaps.sort((a, b) => a - b);
    const normalGap = gaps[Math.floor(gaps.length / 2)] || bodySize * 1.6;

    const blocks = [];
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
      const isBigGap = prev && gap > normalGap * 1.35;

      if (currentPara && (isIndented || isBigGap)) {
        flushPara();
      }
      currentPara += ln.text;
    }
    flushPara();

    return blocks;
  }

  function collectAllBlocks(selector) {
    const query = selector || '.wr_canvasContainer canvas, .readerChapterContent canvas';
    const canvases = Array.from(document.querySelectorAll(query)).filter((c) => {
      const list = canvasItems.get(c);
      if (!list || list.length === 0) return false;
      const rect = c.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });

    // Top-to-bottom, left-to-right reading order (handles 2-column layouts automatically)
    canvases.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      if (Math.abs(ra.top - rb.top) > 40) return ra.top - rb.top;
      return ra.left - rb.left;
    });

    const blocks = [];
    for (const c of canvases) {
      blocks.push(...reconstructCanvasBlocks(canvasItems.get(c)));
    }
    return blocks;
  }

  function emitSnapshot(selector) {
    const blocks = collectAllBlocks(selector);
    if (blocks.length === 0) return;
    window.dispatchEvent(
      new CustomEvent('__cx_canvas_snapshot__', {
        detail: { blocks, ts: Date.now() }
      })
    );
  }

  function scheduleEmit() {
    clearTimeout(emitTimer);
    emitTimer = setTimeout(() => {
      emitSnapshot();
      // Safety follow-up in case the canvas is attached/made visible slightly after fillText completes
      setTimeout(() => emitSnapshot(), 320);
    }, 220);
  }

  window.addEventListener('__cx_request_canvas_snapshot__', (e) => {
    emitSnapshot(e?.detail?.selector);
  });

  window.addEventListener('__cx_clear_canvas_cache__', () => {
    document.querySelectorAll('canvas').forEach((c) => canvasItems.set(c, []));
  });

  // Emit snapshot when a site swaps/mounts OR unhides pre-rendered <canvas> nodes
  function observeCanvasSwaps() {
    if (!document.body) return;
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'childList') {
          const added = Array.from(m.addedNodes);
          if (
            added.some(
              (n) =>
                n.nodeType === 1 &&
                (n.tagName === 'CANVAS' || (n.querySelector && n.querySelector('canvas')))
            )
          ) {
            scheduleEmit();
            return;
          }
        } else if (m.type === 'attributes') {
          const t = m.target;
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
})();
