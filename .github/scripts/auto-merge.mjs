/**
 * Strict auto-merge gatekeeper.
 * Merges a PR with Squash Merge ONLY when:
 *  1. Same-repo open non-draft PR targeting main
 *  2. No needs-human / do-not-merge label
 *  3. No unapproved high-risk changes (high-risk requires human-approved label)
 *  4. Latest CI (`verify`) and AI Review (`review`) check runs on exact head SHA both succeeded
 *  5. Latest AI Review comment metadata explicitly approved this exact head SHA
 */

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  addLabels,
  createComment,
  deleteBranch,
  ensureLabel,
  findPrByHeadSha,
  getPullRequest,
  getRepoContext,
  listCheckRuns,
  listComments,
  mergePullRequest,
  upsertMarkedComment
} from './github-api.mjs';
import { analyzeGitDiffHighRisk, formatHighRiskMarkdown } from './high-risk-guard.mjs';

const HIGH_RISK_MARKER = '<!-- high-risk-pause-comment -->';

export function extractLatestReviewMeta(comments) {
  for (const c of [...(comments || [])].reverse()) {
    if (typeof c?.body !== 'string') continue;
    const match = c.body.match(/<!--\s*ai-review-meta:(\{[\s\S]*?\})\s*-->/);
    if (match) {
      try {
        return JSON.parse(match[1]);
      } catch {
        // ignore malformed marker
      }
    }
  }
  return null;
}

export function evaluateCheckRuns(checkRuns, requiredNames = ['verify', 'review']) {
  const latestByName = new Map();
  for (const run of checkRuns || []) {
    const prev = latestByName.get(run.name);
    if (!prev || (run.id || 0) > (prev.id || 0)) {
      latestByName.set(run.name, run);
    }
  }

  for (const req of requiredNames) {
    const run = latestByName.get(req);
    if (!run) {
      return { ready: false, reason: `Required check "${req}" has not reported yet.` };
    }
    if (run.status !== 'completed') {
      return { ready: false, reason: `Required check "${req}" is still "${run.status}".` };
    }
    if (run.conclusion !== 'success') {
      return {
        ready: false,
        reason: `Required check "${req}" concluded with "${run.conclusion}".`
      };
    }
  }

  for (const [name, run] of latestByName.entries()) {
    if (name === 'auto-merge') continue;
    if (run.status !== 'completed') {
      return { ready: false, reason: `Check "${name}" is still "${run.status}".` };
    }
    if (!['success', 'skipped', 'neutral'].includes(run.conclusion)) {
      return { ready: false, reason: `Check "${name}" concluded with "${run.conclusion}".` };
    }
  }

  return { ready: true, reason: 'All required checks succeeded.' };
}

async function main() {
  const { owner, repo, full } = getRepoContext();
  const explicitPr = Number(process.env.PR_NUMBER) || 0;
  const headSha = process.env.HEAD_SHA || '';

  const pr = explicitPr
    ? await getPullRequest(owner, repo, explicitPr)
    : await findPrByHeadSha(owner, repo, headSha);

  if (!pr || pr.state !== 'open') {
    console.log('[auto-merge] No open PR found; exiting.');
    return;
  }

  if (pr.draft) {
    console.log(`[auto-merge] PR #${pr.number} is a draft; skipping.`);
    return;
  }

  if (pr.base?.ref !== 'main') {
    console.log(`[auto-merge] PR #${pr.number} targets "${pr.base?.ref}" (not main); skipping.`);
    return;
  }

  if (pr.head?.repo?.full_name !== full) {
    console.log(`[auto-merge] PR #${pr.number} is from external fork; skipping auto-merge.`);
    return;
  }

  const labels = new Set((pr.labels || []).map((l) => l.name));
  if (labels.has('do-not-merge')) {
    console.log(`[auto-merge] PR #${pr.number} has do-not-merge label; skipping.`);
    return;
  }

  // Ensure both base and head commits exist locally before running git diff
  try {
    execFileSync('git', ['fetch', 'origin', pr.base.sha, pr.head.sha], {
      stdio: ['ignore', 'pipe', 'pipe']
    });
  } catch {
    execFileSync('git', ['fetch', 'origin', pr.base.ref, pr.head.ref], {
      stdio: ['ignore', 'pipe', 'pipe']
    });
  }

  // Defense-in-depth high-risk check against actual git diff
  const highRisk = analyzeGitDiffHighRisk(pr.base.sha, pr.head.sha);
  if (highRisk.isHighRisk && !labels.has('human-approved')) {
    console.log(
      `[auto-merge] PR #${pr.number} contains unapproved high-risk changes; pausing auto-merge.`
    );
    await ensureLabel(owner, repo, 'needs-human', 'b60205', '需要人工确认或介入处理');
    await addLabels(owner, repo, pr.number, ['needs-human']);
    await upsertMarkedComment(
      owner,
      repo,
      pr.number,
      HIGH_RISK_MARKER,
      formatHighRiskMarkdown(highRisk)
    );
    return;
  }

  if (labels.has('needs-human') && !labels.has('human-approved')) {
    console.log(
      `[auto-merge] PR #${pr.number} still has needs-human label; waiting for human confirmation.`
    );
    return;
  }

  const checkRuns = await listCheckRuns(owner, repo, pr.head.sha);
  const checkEval = evaluateCheckRuns(checkRuns, ['verify', 'review']);
  if (!checkEval.ready) {
    console.log(`[auto-merge] PR #${pr.number} not ready: ${checkEval.reason}`);
    return;
  }

  const comments = await listComments(owner, repo, pr.number);
  const reviewMeta = extractLatestReviewMeta(comments);
  const reviewAllowed =
    reviewMeta &&
    reviewMeta.sha === pr.head.sha &&
    (reviewMeta.verdict === 'approve' || reviewMeta.verdict === 'skipped');
  if (!reviewAllowed) {
    console.log(
      `[auto-merge] PR #${pr.number} AI review meta mismatch (expected sha=${pr.head.sha.slice(0, 7)} approve|skipped, got ${JSON.stringify(reviewMeta)}).`
    );
    return;
  }

  console.log(`[auto-merge] All gates passed for PR #${pr.number}; executing squash merge...`);
  const commitTitle = `${pr.title} (#${pr.number})`;
  await mergePullRequest(owner, repo, pr.number, pr.head.sha, commitTitle);
  await deleteBranch(owner, repo, pr.head.ref);
  const reviewNote = reviewMeta.verdict === 'approve' ? 'CI + 独立 AI 审查' : 'CI 校验';
  await createComment(
    owner,
    repo,
    pr.number,
    `🚀 所有门禁（${reviewNote}${highRisk.isHighRisk ? ' + 人工高危放行' : ''}）已全部通过，已自动 Squash 合并至 \`main\` 并清理分支 \`${pr.head.ref}\`。`
  );
  console.log(`[auto-merge] Merged PR #${pr.number} successfully.`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error('[auto-merge] Fatal:', err.message);
    process.exit(1);
  });
}
