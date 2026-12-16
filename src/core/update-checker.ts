const COMMITS_API_URL = 'https://api.github.com/repos/jeifuleike/codex-reader-mask/commits/main';
const CHANGELOG_URL =
  'https://raw.githubusercontent.com/jeifuleike/codex-reader-mask/main/CHANGELOG.md';
const STORAGE_KEY = 'cx-update-check-state';

export const REPO_URL = 'https://github.com/jeifuleike/codex-reader-mask';
export const RELEASES_URL = `${REPO_URL}/releases/latest`;
export const UPDATE_COMMAND = 'git pull && pnpm install && pnpm run build';
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const UPDATE_CHECK_TIMEOUT_MS = 10_000;

const ERROR_NETWORK = '网络异常，请检查网络连接后重试';
const ERROR_TIMEOUT = '检查更新超时，请稍后重试';
const ERROR_RATE_LIMIT = 'GitHub API 限流，请稍后重试';
const ERROR_NOT_FOUND = '无法访问 GitHub 仓库';
const ERROR_MALFORMED = 'GitHub 返回数据格式异常';
const ERROR_UNSUPPORTED = '当前环境不支持网络请求';

export type UpdateStatus = 'up-to-date' | 'update-available' | 'error';

export interface UpdateCheckResult {
  status: UpdateStatus;
  localVersion: string;
  latestVersion: string | null;
  latestSha: string | null;
  commitTitle: string | null;
  commitTime: string | null;
  changelog: string[];
  releaseUrl: string;
  checkedAt: number | null;
  lastCheckedAt: number | null;
  throttled: boolean;
  error: string | null;
}

export interface UpdateStorage {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

export interface UpdateCheckOptions {
  force?: boolean;
  now?: number;
  localVersion?: string;
  fetchImpl?: typeof fetch;
  storage?: UpdateStorage;
  timeoutMs?: number;
}

export interface ParsedChangelog {
  version: string;
  items: string[];
}

interface StoredState {
  lastCheckedAt: number;
  latestSha: string | null;
  latestVersion: string | null;
  latestCommitTitle: string | null;
  commitTime: string | null;
  changelog: string[];
  updateAvailable: boolean;
}

interface CommitInfo {
  sha: string;
  title: string;
  time: string | null;
}

class UpdateCheckError extends Error {}

export function getLocalVersion(): string {
  if (typeof chrome !== 'undefined') {
    try {
      const version = chrome.runtime?.getManifest?.().version;
      if (version) return version;
    } catch {
      // Extension context may be invalidated; fall through to the default.
    }
  }
  return '0.0.0';
}

function createDefaultStorage(): UpdateStorage {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    return {
      async get(key) {
        const result = await chrome.storage.local.get(key);
        return result?.[key];
      },
      async set(key, value) {
        await chrome.storage.local.set({ [key]: value });
      }
    };
  }

  if (typeof localStorage !== 'undefined') {
    return {
      async get(key) {
        const raw = localStorage.getItem(key);
        if (!raw) return undefined;
        try {
          return JSON.parse(raw);
        } catch {
          return undefined;
        }
      },
      async set(key, value) {
        localStorage.setItem(key, JSON.stringify(value));
      }
    };
  }

  const memory = new Map<string, unknown>();
  return {
    async get(key) {
      return memory.get(key);
    },
    async set(key, value) {
      memory.set(key, value);
    }
  };
}

async function safeStorageGet(storage: UpdateStorage): Promise<unknown> {
  try {
    return await storage.get(STORAGE_KEY);
  } catch {
    return undefined;
  }
}

async function safeStorageSet(storage: UpdateStorage, state: StoredState): Promise<void> {
  try {
    await storage.set(STORAGE_KEY, state);
  } catch {
    // Storage failures must not break the reader or popup flow.
  }
}

function readStoredState(raw: unknown): StoredState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.lastCheckedAt !== 'number' || !Number.isFinite(obj.lastCheckedAt)) {
    return null;
  }
  return {
    lastCheckedAt: obj.lastCheckedAt,
    latestSha: typeof obj.latestSha === 'string' ? obj.latestSha : null,
    latestVersion: typeof obj.latestVersion === 'string' ? obj.latestVersion : null,
    latestCommitTitle: typeof obj.latestCommitTitle === 'string' ? obj.latestCommitTitle : null,
    commitTime: typeof obj.commitTime === 'string' ? obj.commitTime : null,
    changelog: Array.isArray(obj.changelog)
      ? obj.changelog.filter((item): item is string => typeof item === 'string')
      : [],
    updateAvailable: obj.updateAvailable === true
  };
}

function cleanInlineMarkdown(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~]+/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseLatestChangelog(markdown: string): ParsedChangelog | null {
  if (typeof markdown !== 'string' || !markdown.trim()) return null;

  const lines = markdown.split(/\r?\n/);
  const headingPattern = /^##\s+(?:\[)?v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)(?:\])?/;
  let startIndex = -1;
  let version = '';

  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(headingPattern);
    if (match) {
      startIndex = i;
      version = match[1];
      break;
    }
  }

  if (startIndex === -1) return null;

  const items: string[] = [];
  for (let i = startIndex + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^##\s+/.test(line)) break;
    const bullet = line.match(/^\s*[-*+]\s+(.+)$/);
    if (!bullet) continue;
    const text = cleanInlineMarkdown(bullet[1]);
    if (text) items.push(text);
  }

  return { version, items };
}

function parseSemver(value: string): { core: number[]; prerelease: string[] } | null {
  const match = String(value)
    .trim()
    .replace(/^v/i, '')
    .match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
  if (!match) return null;
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] ? match[4].split('.') : []
  };
}

export function compareVersions(a: string, b: string): number {
  const left = parseSemver(a);
  const right = parseSemver(b);
  if (!left || !right) return 0;

  for (let i = 0; i < 3; i += 1) {
    if (left.core[i] !== right.core[i]) return left.core[i] > right.core[i] ? 1 : -1;
  }

  if (left.prerelease.length === 0 && right.prerelease.length === 0) return 0;
  if (left.prerelease.length === 0) return 1;
  if (right.prerelease.length === 0) return -1;

  const length = Math.max(left.prerelease.length, right.prerelease.length);
  for (let i = 0; i < length; i += 1) {
    const l = left.prerelease[i];
    const r = right.prerelease[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    if (l === r) continue;
    const lNum = /^\d+$/.test(l);
    const rNum = /^\d+$/.test(r);
    if (lNum && rNum) return Number(l) > Number(r) ? 1 : -1;
    if (lNum) return -1;
    if (rNum) return 1;
    return l > r ? 1 : -1;
  }

  return 0;
}

function httpError(status: number): UpdateCheckError {
  if (status === 403 || status === 429) return new UpdateCheckError(ERROR_RATE_LIMIT);
  if (status === 404) return new UpdateCheckError(ERROR_NOT_FOUND);
  return new UpdateCheckError(`GitHub 请求失败（HTTP ${status}）`);
}

function toUpdateError(error: unknown): UpdateCheckError {
  if (error instanceof UpdateCheckError) return error;
  if (
    error &&
    typeof error === 'object' &&
    'name' in error &&
    (error as { name?: string }).name === 'AbortError'
  ) {
    return new UpdateCheckError(ERROR_TIMEOUT);
  }
  return new UpdateCheckError(ERROR_NETWORK);
}

async function fetchWithTimeout(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  accept: string
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: accept },
      cache: 'no-store',
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLatestCommit(fetchImpl: typeof fetch, timeoutMs: number): Promise<CommitInfo> {
  let response: Response;
  try {
    response = await fetchWithTimeout(
      COMMITS_API_URL,
      fetchImpl,
      timeoutMs,
      'application/vnd.github+json'
    );
  } catch (error) {
    throw toUpdateError(error);
  }

  if (!response.ok) throw httpError(response.status);

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new UpdateCheckError(ERROR_MALFORMED);
  }

  if (!data || typeof data !== 'object') throw new UpdateCheckError(ERROR_MALFORMED);
  const payload = data as {
    sha?: unknown;
    commit?: { message?: unknown; committer?: { date?: unknown }; author?: { date?: unknown } };
  };
  if (typeof payload.sha !== 'string' || typeof payload.commit?.message !== 'string') {
    throw new UpdateCheckError(ERROR_MALFORMED);
  }

  const title = payload.commit.message.split('\n')[0].trim();
  const time = payload.commit.committer?.date ?? payload.commit.author?.date;

  return {
    sha: payload.sha,
    title: title || payload.sha.slice(0, 7),
    time: typeof time === 'string' ? time : null
  };
}

async function fetchChangelogText(
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<string | null> {
  try {
    const response = await fetchWithTimeout(CHANGELOG_URL, fetchImpl, timeoutMs, 'text/plain');
    if (!response.ok) return null;
    return await response.text();
  } catch {
    // Changelog is best-effort; fall back to the latest commit title.
    return null;
  }
}

function cachedResult(state: StoredState, localVersion: string): UpdateCheckResult {
  // Recompute from the installed version so a local upgrade clears stale notices.
  const updateAvailable = state.latestVersion
    ? compareVersions(state.latestVersion, localVersion) > 0
    : state.updateAvailable;
  return {
    status: updateAvailable ? 'update-available' : 'up-to-date',
    localVersion,
    latestVersion: state.latestVersion,
    latestSha: state.latestSha,
    commitTitle: state.latestCommitTitle,
    commitTime: state.commitTime,
    changelog: state.changelog,
    releaseUrl: RELEASES_URL,
    checkedAt: null,
    lastCheckedAt: state.lastCheckedAt,
    throttled: true,
    error: null
  };
}

export async function checkForUpdates(
  options: UpdateCheckOptions = {}
): Promise<UpdateCheckResult> {
  const now = options.now ?? Date.now();
  const localVersion = options.localVersion ?? getLocalVersion();
  const storage = options.storage ?? createDefaultStorage();
  const stored = readStoredState(await safeStorageGet(storage));

  if (
    !options.force &&
    stored &&
    now >= stored.lastCheckedAt &&
    now - stored.lastCheckedAt < UPDATE_CHECK_INTERVAL_MS
  ) {
    return cachedResult(stored, localVersion);
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return {
      status: 'error',
      localVersion,
      latestVersion: stored?.latestVersion ?? null,
      latestSha: stored?.latestSha ?? null,
      commitTitle: stored?.latestCommitTitle ?? null,
      commitTime: stored?.commitTime ?? null,
      changelog: stored?.changelog ?? [],
      releaseUrl: RELEASES_URL,
      checkedAt: now,
      lastCheckedAt: stored?.lastCheckedAt ?? null,
      throttled: false,
      error: ERROR_UNSUPPORTED
    };
  }

  const timeoutMs = options.timeoutMs ?? UPDATE_CHECK_TIMEOUT_MS;

  try {
    const commit = await fetchLatestCommit(fetchImpl, timeoutMs);
    const changelogText = await fetchChangelogText(fetchImpl, timeoutMs);
    const parsed = changelogText ? parseLatestChangelog(changelogText) : null;

    const latestVersion = parsed?.version ?? null;
    const changelog = parsed?.items ?? [];
    const versionIsNewer = latestVersion ? compareVersions(latestVersion, localVersion) > 0 : false;
    const shaChanged = Boolean(stored?.latestSha && stored.latestSha !== commit.sha);
    const updateAvailable = versionIsNewer || shaChanged;

    const state: StoredState = {
      lastCheckedAt: now,
      latestSha: commit.sha,
      latestVersion,
      latestCommitTitle: commit.title,
      commitTime: commit.time,
      changelog,
      updateAvailable
    };
    await safeStorageSet(storage, state);

    return {
      status: updateAvailable ? 'update-available' : 'up-to-date',
      localVersion,
      latestVersion,
      latestSha: commit.sha,
      commitTitle: commit.title,
      commitTime: commit.time,
      changelog,
      releaseUrl: RELEASES_URL,
      checkedAt: now,
      lastCheckedAt: now,
      throttled: false,
      error: null
    };
  } catch (error) {
    const message = error instanceof UpdateCheckError ? error.message : ERROR_NETWORK;
    return {
      status: 'error',
      localVersion,
      latestVersion: stored?.latestVersion ?? null,
      latestSha: stored?.latestSha ?? null,
      commitTitle: stored?.latestCommitTitle ?? null,
      commitTime: stored?.commitTime ?? null,
      changelog: stored?.changelog ?? [],
      releaseUrl: RELEASES_URL,
      checkedAt: now,
      lastCheckedAt: stored?.lastCheckedAt ?? null,
      throttled: false,
      error: message
    };
  }
}
