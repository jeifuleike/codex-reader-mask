import { MASK_FAVICON, MASK_TITLE, resolveMaskTitle } from '../config/disguise';

interface FaviconInfo {
  rel: string;
  href: string;
  type: string;
}

export class TitleMaskController {
  private originalTitle = 'Reader';
  private originalFavicons: FaviconInfo[] = [];
  private maskTitle = MASK_TITLE;
  private appliedMaskTitle: string | null = null;
  private ownsTitle = false;
  private isHidden = false;
  private observer: MutationObserver | null = null;

  start(): void {
    this.originalTitle = document.title || 'Reader';
    this.captureOriginalFavicons();
    this.apply();

    if (document.head && !this.observer) {
      this.observer = new MutationObserver(() => this.apply());
      this.observer.observe(document.head, {
        childList: true,
        subtree: true,
        characterData: true
      });
    }
  }

  setMaskTitle(title: string | null | undefined): void {
    this.maskTitle = resolveMaskTitle(title);
    this.apply();
  }

  setHidden(hidden: boolean): void {
    this.isHidden = hidden;
    this.apply();
  }

  dispose(): void {
    this.observer?.disconnect();
    this.observer = null;
    this.appliedMaskTitle = null;
    this.ownsTitle = false;
  }

  private captureOriginalFavicons(): void {
    const links = Array.from(document.querySelectorAll('link[rel*="icon"]'));
    this.originalFavicons = links.map((el) => ({
      rel: el.getAttribute('rel') || 'icon',
      href: el.getAttribute('href') || '',
      type: el.getAttribute('type') || ''
    }));
  }

  private apply(): void {
    if (this.isHidden) {
      this.appliedMaskTitle = null;
      this.ownsTitle = false;
      if (document.title !== this.originalTitle) {
        document.title = this.originalTitle;
      }
      for (const el of document.querySelectorAll('link[data-cx-favicon="1"]')) {
        el.remove();
      }
      if (this.originalFavicons.length > 0 && !document.querySelector('link[rel*="icon"]')) {
        for (const info of this.originalFavicons) {
          const link = document.createElement('link');
          link.rel = info.rel;
          if (info.type) link.type = info.type;
          link.href = info.href;
          document.head.appendChild(link);
        }
      }
      return;
    }

    if (this.ownsTitle && document.title !== this.appliedMaskTitle) {
      this.appliedMaskTitle = null;
      this.ownsTitle = false;
    }

    if (!this.ownsTitle) {
      if (document.title && document.title !== this.maskTitle) {
        this.originalTitle = document.title;
      }
      document.title = this.maskTitle;
      this.appliedMaskTitle = this.maskTitle;
      this.ownsTitle = true;
    } else if (document.title !== this.maskTitle) {
      document.title = this.maskTitle;
      this.appliedMaskTitle = this.maskTitle;
    }

    if (!document.querySelector('link[data-cx-favicon="1"]')) {
      for (const el of document.querySelectorAll('link[rel*="icon"]')) {
        el.remove();
      }
      const link = document.createElement('link');
      link.rel = 'icon';
      link.type = 'image/svg+xml';
      link.href = MASK_FAVICON;
      link.setAttribute('data-cx-favicon', '1');
      document.head.appendChild(link);
    }
  }
}
