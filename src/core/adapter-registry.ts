import type { SourceAdapter } from '../types/adapter';

export class AdapterRegistry {
  private readonly adapters: SourceAdapter[] = [];

  registerAdapter(adapter: SourceAdapter): void {
    if (!adapter || typeof adapter.match !== 'function' || typeof adapter.start !== 'function') {
      throw new Error('[CodexReader] Invalid adapter: match() and start() are required.');
    }
    if (this.adapters.some((a) => a.id === adapter.id)) {
      return;
    }
    this.adapters.push(adapter);
  }

  resolveAdapter(href: string = window.location.href): SourceAdapter | null {
    const url = new URL(href);
    return (
      this.adapters.find((adapter) => {
        try {
          return Boolean(adapter.match(url));
        } catch {
          return false;
        }
      }) || null
    );
  }

  listAdapters(): SourceAdapter[] {
    return this.adapters.slice();
  }
}

export const defaultRegistry = new AdapterRegistry();
