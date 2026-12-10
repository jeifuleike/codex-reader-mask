import { useState } from 'preact/hooks';
import type { CardBlock } from '../../types/adapter';

interface ContentCardProps {
  block: CardBlock;
}

export function ContentCard({ block }: ContentCardProps) {
  const [mediaOpen, setMediaOpen] = useState(false);
  const isClickable = Boolean(block.href || typeof block.onClick === 'function');
  const mediaCount = block.media?.length ?? 0;

  const handleCardClick = () => {
    if (typeof block.onClick === 'function') {
      block.onClick();
    } else if (block.href) {
      window.location.href = block.href;
    }
  };

  return (
    <div
      class={isClickable ? 'cx-card cx-card-clickable' : 'cx-card'}
      role={isClickable ? 'button' : undefined}
      tabIndex={isClickable ? 0 : undefined}
      onClick={isClickable ? handleCardClick : undefined}
      onKeyDown={
        isClickable
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleCardClick();
              }
            }
          : undefined
      }
    >
      {(block.title || block.meta) && (
        <div class="cx-card-head">
          {block.title && <div class="cx-card-title">{block.title}</div>}
          {block.meta && <div class="cx-card-meta">{block.meta}</div>}
        </div>
      )}

      {block.summary && <div class="cx-card-summary">{block.summary}</div>}

      {mediaCount > 0 && block.media && (
        <div class="cx-card-media-wrap">
          <button
            type="button"
            class="cx-media-toggle"
            onClick={(e) => {
              e.stopPropagation();
              setMediaOpen((prev) => !prev);
            }}
          >
            {mediaOpen ? `[收起 ${mediaCount} 项媒体]` : `[附件: ${mediaCount} 项媒体 · 点击展开]`}
          </button>
          <div class={mediaOpen ? 'cx-media-grid cx-open' : 'cx-media-grid'}>
            {block.media.map((m) => (
              <img key={m.src} src={m.src} alt={m.alt || ''} loading="lazy" />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
