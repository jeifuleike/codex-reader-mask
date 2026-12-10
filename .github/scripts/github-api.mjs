/**
 * Zero-dependency GitHub REST API client for GitHub Actions automation.
 */

const API_BASE = process.env.GITHUB_API_URL || 'https://api.github.com';

export function getRepoContext() {
  const full = process.env.GITHUB_REPOSITORY || '';
  const [owner, repo] = full.split('/');
  if (!owner || !repo) {
    throw new Error('GITHUB_REPOSITORY env var is required (expected "owner/repo").');
  }
  return { owner, repo, full };
}

export async function ghRequest(method, endpoint, body, token = process.env.GITHUB_TOKEN) {
  if (!token) {
    throw new Error('GITHUB_TOKEN is required for GitHub API requests.');
  }
  const url = endpoint.startsWith('http') ? endpoint : `${API_BASE}${endpoint}`;
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'codex-reader-mask-automation',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000)
  });

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const msg = typeof data === 'object' && data?.message ? data.message : text;
    const err = new Error(`GitHub API ${method} ${endpoint} failed (${res.status}): ${msg}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }

  return data;
}

export async function ensureLabel(owner, repo, name, color = 'd93f0b', description = '') {
  try {
    await ghRequest('POST', `/repos/${owner}/${repo}/labels`, { name, color, description });
  } catch (err) {
    if (err.status !== 422) throw err;
  }
}

export async function addLabels(owner, repo, issueNumber, labels) {
  if (!labels.length) return;
  await ghRequest('POST', `/repos/${owner}/${repo}/issues/${issueNumber}/labels`, { labels });
}

export async function removeLabel(owner, repo, issueNumber, label) {
  try {
    await ghRequest(
      'DELETE',
      `/repos/${owner}/${repo}/issues/${issueNumber}/labels/${encodeURIComponent(label)}`
    );
  } catch (err) {
    if (err.status !== 404) throw err;
  }
}

export async function listComments(owner, repo, issueNumber) {
  return ghRequest('GET', `/repos/${owner}/${repo}/issues/${issueNumber}/comments?per_page=100`);
}

export async function createComment(owner, repo, issueNumber, body) {
  return ghRequest('POST', `/repos/${owner}/${repo}/issues/${issueNumber}/comments`, { body });
}

export async function updateComment(owner, repo, commentId, body) {
  return ghRequest('PATCH', `/repos/${owner}/${repo}/issues/comments/${commentId}`, { body });
}

export async function upsertMarkedComment(owner, repo, issueNumber, marker, body) {
  const comments = await listComments(owner, repo, issueNumber);
  const existing = comments.find((c) => typeof c.body === 'string' && c.body.includes(marker));
  const fullBody = body.includes(marker) ? body : `${marker}\n${body}`;
  if (existing) {
    return updateComment(owner, repo, existing.id, fullBody);
  }
  return createComment(owner, repo, issueNumber, fullBody);
}

export async function getIssue(owner, repo, issueNumber) {
  return ghRequest('GET', `/repos/${owner}/${repo}/issues/${issueNumber}`);
}

export async function getPullRequest(owner, repo, prNumber) {
  return ghRequest('GET', `/repos/${owner}/${repo}/pulls/${prNumber}`);
}

export async function listOpenPullRequests(owner, repo) {
  return ghRequest('GET', `/repos/${owner}/${repo}/pulls?state=open&per_page=50`);
}

export async function findPrByHeadSha(owner, repo, sha) {
  const prs = await listOpenPullRequests(owner, repo);
  return prs.find((pr) => pr.head?.sha === sha) || null;
}

export async function createPullRequest(owner, repo, { title, body, head, base = 'main' }) {
  return ghRequest('POST', `/repos/${owner}/${repo}/pulls`, { title, body, head, base });
}

export async function listCheckRuns(owner, repo, ref) {
  const res = await ghRequest(
    'GET',
    `/repos/${owner}/${repo}/commits/${ref}/check-runs?per_page=100`
  );
  return res.check_runs || [];
}

export async function mergePullRequest(owner, repo, prNumber, sha, commitTitle) {
  return ghRequest('PUT', `/repos/${owner}/${repo}/pulls/${prNumber}/merge`, {
    sha,
    merge_method: 'squash',
    ...(commitTitle ? { commit_title: commitTitle } : {})
  });
}

export async function deleteBranch(owner, repo, branch) {
  if (!branch || branch === 'main' || branch === 'master') return;
  try {
    await ghRequest(
      'DELETE',
      `/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`
    );
  } catch (err) {
    if (err.status !== 404 && err.status !== 422) throw err;
  }
}
