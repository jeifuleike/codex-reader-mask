import { createContext } from 'preact';
import { useContext, useState } from 'preact/hooks';
import type { CardBlock, ImageShieldMode } from '../../types/adapter';

interface ContentCardProps {
  block: CardBlock;
}

/** Propagates the image shield mode without threading it through MessageTurn props. */
export const ImageShieldContext = createContext<ImageShieldMode>('off');

export function ContentCard({ block }: ContentCardProps) {
  const imageShieldMode = useContext(ImageShieldContext);
  const [mediaOpen, setMediaOpen] = useState(false);
  const [shieldRevealed, setShieldRevealed] = useState(false);
  const [shieldExpanded, setShieldExpanded] = useState(false);
  const isClickable = Boolean(block.href || typeof block.onClick === 'function');
  const mediaCount = block.media?.length ?? 0;

  const handleCardClick = () => {
    if (typeof block.onClick === 'function') {
      block.onClick();
    } else if (block.href) {
      window.location.href = block.href;
    }
  };

  const renderMediaGrid = () => {
    if (!block.media) return null;
    const isBlur = imageShieldMode === 'blur';
    const gridClass = isBlur
      ? shieldRevealed
        ? 'cx-media-grid cx-open cx-media-shielded cx-media-revealed'
        : 'cx-media-grid cx-open cx-media-shielded'
      : mediaOpen
        ? 'cx-media-grid cx-open'
        : 'cx-media-grid';

    return (
      <div class={gridClass}>
        {block.media.map((m) => (
          <img
            key={m.src}
            src={m.src}
            alt={m.alt || ''}
            loading="lazy"
            class={isBlur ? 'cx-media-shield-img' : undefined}
            role={isBlur ? 'button' : undefined}
            tabIndex={isBlur ? 0 : undefined}
            onClick={
              isBlur
                ? (e) => {
                    e.stopPropagation();
                    setShieldRevealed((prev) => !prev);
                  }
                : undefined
            }
            onKeyDown={
              isBlur
                ? (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      setShieldRevealed((prev) => !prev);
                    }
                  }
                : undefined
            }
          />
        ))}
      </div>
    );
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
          {imageShieldMode === 'collapse' ? (
            <>
              <button
                type="button"
                class="cx-media-shield-btn"
                aria-expanded={shieldExpanded}
                onClick={(e) => {
                  e.stopPropagation();
                  setShieldExpanded((prev) => !prev);
                }}
              >
                {shieldExpanded ? 'Hide attachment' : 'View attachment'}
              </button>
              {shieldExpanded && renderMediaGrid()}
            </>
          ) : imageShieldMode === 'blur' ? (
            renderMediaGrid()
          ) : (
            <>
              <button
                type="button"
                class="cx-media-toggle"
                onClick={(e) => {
                  e.stopPropagation();
                  setMediaOpen((prev) => !prev);
                }}
              >
                {mediaOpen
                  ? `[收起 ${mediaCount} 项媒体]`
                  : `[附件: ${mediaCount} 项媒体 · 点击展开]`}
              </button>
              {renderMediaGrid()}
            </>
          )}
        </div>
      )}
    </div>
  );
}
