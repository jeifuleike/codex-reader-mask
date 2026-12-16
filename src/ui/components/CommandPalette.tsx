import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

export interface CommandPaletteItem {
  id: string;
  group: string;
  label: string;
  meta?: string;
  keywords?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  items: readonly CommandPaletteItem[];
  onClose: () => void;
}

export function CommandPalette({ open, items, onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return items.slice(0, 60);
    const out: CommandPaletteItem[] = [];
    for (const item of items) {
      const hay =
        `${item.label} ${item.group} ${item.meta || ''} ${item.keywords || ''}`.toLowerCase();
      if (hay.includes(needle)) {
        out.push(item);
        if (out.length >= 60) break;
      }
    }
    return out;
  }, [items, query]);

  useEffect(() => {
    if (activeIndex >= filtered.length) {
      setActiveIndex(0);
    }
  }, [activeIndex, filtered.length]);

  if (!open) return null;

  const execute = (item: CommandPaletteItem | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };

  return (
    <div
      id="cx-cmd-palette"
      class="cx-palette-backdrop"
      role="presentation"
      onPointerDown={onClose}
    >
      <dialog
        open
        class="cx-palette-card"
        aria-label="命令面板"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div class="cx-palette-head">
          <span class="cx-palette-prompt">&gt;</span>
          <input
            ref={inputRef}
            id="cx-palette-input"
            type="text"
            class="cx-palette-input"
            placeholder="输入命令、章节名或文件名… (↑↓ 选择，Enter 执行，Esc 关闭)"
            value={query}
            onInput={(e) => {
              setQuery((e.target as HTMLInputElement).value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.isComposing) return;
              if (e.key === 'Escape' || e.code === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onClose();
                return;
              }
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (filtered.length > 0) {
                  setActiveIndex((prev) => (prev + 1) % filtered.length);
                }
                return;
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (filtered.length > 0) {
                  setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
                }
                return;
              }
              if (e.key === 'Enter') {
                e.preventDefault();
                execute(filtered[activeIndex]);
              }
            }}
          />
          <span class="cx-kbd">Esc</span>
        </div>

        <div class="cx-palette-list">
          {filtered.length === 0 ? (
            <div class="cx-palette-empty">未找到匹配的命令或章节</div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                aria-current={idx === activeIndex ? 'true' : undefined}
                class={idx === activeIndex ? 'cx-palette-item is-active' : 'cx-palette-item'}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => execute(item)}
              >
                <span class="cx-palette-group">{item.group}</span>
                <span class="cx-palette-label">{item.label}</span>
                {item.meta && <span class="cx-palette-meta">{item.meta}</span>}
              </button>
            ))
          )}
        </div>
      </dialog>
    </div>
  );
}
