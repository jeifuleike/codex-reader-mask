import { createContext } from 'preact';
import { useContext, useState } from 'preact/hooks';
import type { CardBlock, ImageShieldMode } from '../../types/adapter';

interface ContentCardProps {
  block: CardBlock;
}

/** Propagates the image shield mode without threading it through MessageTurn props. */
export const ImageShieldContext = createContext<ImageShieldMode>('off');

function mediaStateKey(block: CardBlock, imageShieldMode: ImageShieldMode): string {
  const media = block.media ?? [];
  return `${imageShieldMode}|${media.map((m) => `${m.src}\u0000${m.alt ?? ''}`).join('\u0001')}`;
}

export function ContentCard({ block }: ContentCardProps) {
  const imageShieldMode = useContext(ImageShieldContext);
  return (
    <ContentCardBody
      key={mediaStateKey(block, imageShieldMode)}
      block={block}
      imageShieldMode={imageShieldMode}
    />
  );
}

function ContentCardBody({
  block,
  imageShieldMode
}: {
  block: CardBlock;
  imageShieldMode: ImageShieldMode;
}) {
  const [mediaOpenOverride, setMediaOpenOverride] = useState<boolean | null>(null);
  const [shieldRevealed, setShieldRevealed] = useState(false);
  const [shieldExpanded, setShieldExpanded] = useState(false);
  const isClickable = Boolean(block.href || typeof block.onClick === 'function');
  const mediaCount = block.media?.length ?? 0;
  const mediaOpen = mediaOpenOverride ?? imageShieldMode === 'blur';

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
    const shielded = isBlur && !shieldRevealed;
    const gridClass = [
      'cx-media-grid',
      mediaOpen ? 'cx-open' : '',
      isBlur ? 'cx-media-shielded' : '',
      isBlur && shieldRevealed ? 'cx-media-revealed' : ''
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <div class={gridClass}>
        {block.media.map((m) =>
          shielded ? (
            <div key={m.src} class="cx-media-shield-placeholder" aria-hidden="true" />
          ) : (
            <img
              key={m.src}
              src={m.src}
              alt={m.alt || ''}
              loading="lazy"
              class={isBlur ? 'cx-media-shield-img' : undefined}
            />
          )
        )}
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
          ) : (
            <>
              <button
                type="button"
                class="cx-media-toggle"
                aria-expanded={mediaOpen}
                onClick={(e) => {
                  e.stopPropagation();
                  setMediaOpenOverride(!mediaOpen);
                }}
              >
                {mediaOpen
                  ? `[收起 ${mediaCount} 项媒体]`
                  : `[附件: ${mediaCount} 项媒体 · 点击展开]`}
              </button>
              {imageShieldMode === 'blur' && (
                <button
                  type="button"
                  class="cx-media-shield-btn"
                  aria-pressed={shieldRevealed}
                  onClick={(e) => {
                    e.stopPropagation();
                    setShieldRevealed((prev) => !prev);
                  }}
                >
                  {shieldRevealed ? '[隐藏图片]' : '[显示图片]'}
                </button>
              )}
              {renderMediaGrid()}
            </>
          )}
        </div>
      )}
    </div>
  );
}
