import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UpdatePanel } from '../entrypoints/popup/UpdatePanel';
import type { UpdateStorage } from '../src/core/update-checker';

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

function memoryStorage(): UpdateStorage {
  const data = new Map<string, unknown>();
  return {
    async get(key) {
      return data.get(key);
    },
    async set(key, value) {
      data.set(key, value);
    }
  };
}

const COMMIT_SHA = 'feedface1234';

const CHANGELOG = [
  '## [3.1.0] - 2025-01-02',
  '',
  '- 新增每日检查 GitHub main 分支更新',
  '- <img src=x onerror="window.__xss=1"> 纯文本安全渲染'
].join('\n');

function mockFetch(): typeof fetch {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('api.github.com')) {
      return new Response(
        JSON.stringify({
          sha: COMMIT_SHA,
          commit: {
            message: 'feat: 更新日志',
            committer: { date: '2025-01-02T03:04:05Z' }
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(CHANGELOG, { status: 200 });
  }) as unknown as typeof fetch;
}

describe('Popup UpdatePanel', () => {
  let root: HTMLDivElement;

  afterEach(() => {
    if (root) {
      render(null, root);
      root.remove();
    }
    vi.restoreAllMocks();
  });

  it('shows update status, renders changelog as plain text, and copies the update command', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true
    });

    root = document.createElement('div');
    document.body.appendChild(root);
    render(
      <UpdatePanel
        checkerOptions={{
          localVersion: '3.0.0',
          storage: memoryStorage(),
          fetchImpl: mockFetch()
        }}
      />,
      root
    );
    await flush();

    expect(root.textContent).toContain('发现新版本');
    expect(root.textContent).toContain('最新版本 v3.1.0');
    expect(root.textContent).toContain('新增每日检查 GitHub main 分支更新');

    // Malicious HTML from the remote changelog must stay inert text.
    expect(root.querySelector('.popup-changelog img')).toBeNull();
    expect((window as unknown as { __xss?: number }).__xss).toBeUndefined();

    const repoLink = root.querySelector<HTMLAnchorElement>('.popup-link');
    expect(repoLink?.getAttribute('href')).toBe('https://github.com/jeifuleike/codex-reader-mask');
    expect(repoLink?.getAttribute('rel')).toContain('noopener');

    const copyBtn = Array.from(root.querySelectorAll<HTMLButtonElement>('.popup-action')).find(
      (btn) => btn.textContent?.includes('复制更新命令')
    );
    expect(copyBtn).toBeTruthy();
    copyBtn?.click();
    await flush();

    expect(writeText).toHaveBeenCalledWith('git pull && pnpm install && pnpm run build');
    expect(root.textContent).toContain('已复制');
  });

  it('renders a readable error state when the update check fails', async () => {
    const failingFetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;

    root = document.createElement('div');
    document.body.appendChild(root);
    render(
      <UpdatePanel
        checkerOptions={{
          localVersion: '3.0.0',
          storage: memoryStorage(),
          fetchImpl: failingFetch
        }}
      />,
      root
    );
    await flush();

    expect(root.textContent).toContain('检查失败');
    expect(root.querySelector('.popup-alert')?.textContent).toContain('网络异常');
  });
});
