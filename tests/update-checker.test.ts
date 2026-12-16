import { describe, expect, it, vi } from 'vitest';
import {
  RELEASES_URL,
  UPDATE_CHECK_INTERVAL_MS,
  type UpdateStorage,
  checkForUpdates,
  compareVersions,
  parseLatestChangelog
} from '../src/core/update-checker';

const STORAGE_KEY = 'cx-update-check-state';
const NOW = 1_700_000_000_000;
const COMMIT_SHA = 'abc123def456';

const CHANGELOG = [
  '# Changelog',
  '',
  '## [3.1.0] - 2025-01-02',
  '',
  '- 新增每日检查 GitHub main 分支更新',
  '- 优化 Popup 更新日志展示，**纯文本安全渲染**',
  '- 修复 `Alt + D` 切换原站时的闪烁问题',
  '',
  '## [3.0.0] - 2024-12-20',
  '',
  '- 历史版本更新'
].join('\n');

function createMemoryStorage(initial?: unknown): UpdateStorage & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  if (initial !== undefined) data.set(STORAGE_KEY, initial);
  return {
    data,
    async get(key) {
      return data.get(key);
    },
    async set(key, value) {
      data.set(key, value);
    }
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function textResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain' } });
}

function commitPayload(sha = COMMIT_SHA, message = 'feat: add update checker') {
  return {
    sha,
    commit: {
      message,
      committer: { date: '2025-01-02T03:04:05Z' }
    }
  };
}

function createFetch(options: {
  commit?: () => Response | Promise<Response>;
  changelog?: () => Response | Promise<Response>;
}) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('api.github.com')) {
      return options.commit ? options.commit() : jsonResponse(commitPayload());
    }
    if (url.includes('CHANGELOG.md')) {
      return options.changelog ? options.changelog() : textResponse(CHANGELOG);
    }
    throw new Error(`Unexpected fetch: ${url}`);
  });
}

describe('update-checker', () => {
  it('parses the latest Chinese changelog section and strips inline markdown', () => {
    const parsed = parseLatestChangelog(CHANGELOG);
    expect(parsed).toEqual({
      version: '3.1.0',
      items: [
        '新增每日检查 GitHub main 分支更新',
        '优化 Popup 更新日志展示，纯文本安全渲染',
        '修复 Alt + D 切换原站时的闪烁问题'
      ]
    });
    expect(parseLatestChangelog('no headings here')).toBeNull();
    expect(parseLatestChangelog('')).toBeNull();
  });

  it('compares semantic versions including prerelease tags', () => {
    expect(compareVersions('3.1.0', '3.0.0')).toBe(1);
    expect(compareVersions('3.0.0', '3.1.0')).toBe(-1);
    expect(compareVersions('v3.0.0', '3.0.0')).toBe(0);
    expect(compareVersions('3.0.0-beta.1', '3.0.0')).toBe(-1);
    expect(compareVersions('3.0.0', '3.0.0-beta.1')).toBe(1);
  });

  it('performs the first check, records state, and reports the latest release', async () => {
    const storage = createMemoryStorage();
    const fetchImpl = createFetch({});

    const result = await checkForUpdates({
      now: NOW,
      localVersion: '3.0.0',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      storage
    });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(result.status).toBe('update-available');
    expect(result.throttled).toBe(false);
    expect(result.localVersion).toBe('3.0.0');
    expect(result.latestVersion).toBe('3.1.0');
    expect(result.latestSha).toBe(COMMIT_SHA);
    expect(result.commitTitle).toBe('feat: add update checker');
    expect(result.changelog).toHaveLength(3);
    expect(result.releaseUrl).toBe(RELEASES_URL);
    expect(result.releaseUrl).toBe(
      'https://github.com/jeifuleike/codex-reader-mask/releases/latest'
    );
    expect(result.error).toBeNull();

    const state = storage.data.get(STORAGE_KEY) as Record<string, unknown>;
    expect(state.lastCheckedAt).toBe(NOW);
    expect(state.latestSha).toBe(COMMIT_SHA);
    expect(state.latestVersion).toBe('3.1.0');
    expect(state.updateAvailable).toBe(true);
  });

  it('skips the network check when the last check is within 24 hours', async () => {
    const storage = createMemoryStorage({
      lastCheckedAt: NOW - 60_000,
      latestSha: COMMIT_SHA,
      latestVersion: '3.1.0',
      latestCommitTitle: 'feat: add update checker',
      commitTime: '2025-01-02T03:04:05Z',
      changelog: ['新增每日检查 GitHub main 分支更新'],
      updateAvailable: true
    });
    const fetchImpl = createFetch({});

    const result = await checkForUpdates({
      now: NOW,
      localVersion: '3.0.0',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      storage
    });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.throttled).toBe(true);
    expect(result.status).toBe('update-available');
    expect(result.lastCheckedAt).toBe(NOW - 60_000);
    expect(result.releaseUrl).toBe(RELEASES_URL);
    expect(result.changelog).toEqual(['新增每日检查 GitHub main 分支更新']);
  });

  it('re-checks after 24 hours and force bypasses throttling', async () => {
    const staleState = {
      lastCheckedAt: NOW - UPDATE_CHECK_INTERVAL_MS - 1,
      latestSha: 'old-sha',
      latestVersion: '3.0.0',
      latestCommitTitle: 'chore: old',
      commitTime: null,
      changelog: [],
      updateAvailable: false
    };

    const storage = createMemoryStorage(staleState);
    const fetchImpl = createFetch({});

    const result = await checkForUpdates({
      now: NOW,
      localVersion: '3.0.0',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      storage
    });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(result.throttled).toBe(false);
    expect(result.latestVersion).toBe('3.1.0');
    expect(result.status).toBe('update-available');

    const forcedStorage = createMemoryStorage({
      ...staleState,
      lastCheckedAt: NOW - 1,
      latestSha: COMMIT_SHA,
      latestVersion: '3.1.0'
    });
    const forcedFetch = createFetch({});

    const forced = await checkForUpdates({
      force: true,
      now: NOW,
      localVersion: '3.1.0',
      fetchImpl: forcedFetch as unknown as typeof fetch,
      storage: forcedStorage
    });

    expect(forcedFetch).toHaveBeenCalledTimes(2);
    expect(forced.throttled).toBe(false);
    expect(forced.status).toBe('up-to-date');
  });

  it('degrades gracefully when the GitHub API is rate limited', async () => {
    const storage = createMemoryStorage({
      lastCheckedAt: NOW - UPDATE_CHECK_INTERVAL_MS * 2,
      latestSha: 'cached-sha',
      latestVersion: '3.0.0',
      latestCommitTitle: 'chore: cached',
      commitTime: null,
      changelog: ['缓存日志'],
      updateAvailable: false
    });
    const fetchImpl = createFetch({
      commit: () => jsonResponse({ message: 'API rate limit exceeded' }, 403)
    });

    const result = await checkForUpdates({
      now: NOW,
      localVersion: '3.0.0',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      storage
    });

    expect(result.status).toBe('error');
    expect(result.error).toContain('限流');
    expect(result.latestSha).toBe('cached-sha');
    expect(result.releaseUrl).toBe(RELEASES_URL);
    expect(result.changelog).toEqual(['缓存日志']);
  });

  it('degrades gracefully on network failures and timeouts', async () => {
    const networkStorage = createMemoryStorage();
    const networkFetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });

    const networkResult = await checkForUpdates({
      now: NOW,
      localVersion: '3.0.0',
      fetchImpl: networkFetch as unknown as typeof fetch,
      storage: networkStorage
    });

    expect(networkResult.status).toBe('error');
    expect(networkResult.error).toContain('网络异常');
    expect(networkResult.checkedAt).toBe(NOW);

    const abortError = new Error('aborted');
    abortError.name = 'AbortError';
    const timeoutFetch = vi.fn(async () => {
      throw abortError;
    });

    const timeoutResult = await checkForUpdates({
      now: NOW,
      localVersion: '3.0.0',
      fetchImpl: timeoutFetch as unknown as typeof fetch,
      storage: createMemoryStorage()
    });

    expect(timeoutResult.status).toBe('error');
    expect(timeoutResult.error).toContain('超时');
  });

  it('falls back to the commit title when the changelog cannot be parsed', async () => {
    const storage = createMemoryStorage();
    const fetchImpl = createFetch({
      commit: () => jsonResponse(commitPayload('sha-new', 'fix: 修复更新检查降级逻辑')),
      changelog: () => textResponse('No release notes yet', 200)
    });

    const result = await checkForUpdates({
      now: NOW,
      localVersion: '3.0.0',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      storage
    });

    expect(result.latestVersion).toBeNull();
    expect(result.changelog).toEqual([]);
    expect(result.commitTitle).toBe('fix: 修复更新检查降级逻辑');
    expect(result.status).toBe('up-to-date');
  });
});
