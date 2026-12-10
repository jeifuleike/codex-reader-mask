import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { normalizeReviewDecision } from '../.github/scripts/ai-review.mjs';
import { evaluateCheckRuns, extractLatestReviewMeta } from '../.github/scripts/auto-merge.mjs';
import { analyzeHighRisk } from '../.github/scripts/high-risk-guard.mjs';
import { extractJsonObject, normalizeChatEndpoint } from '../.github/scripts/llm-client.mjs';

const root = path.resolve(import.meta.dirname, '..');

// 1. Syntax-check all automation scripts under .github/scripts/
const scriptsDir = path.join(root, '.github/scripts');
const scriptFiles = fs
  .readdirSync(scriptsDir)
  .filter((f) => f.endsWith('.mjs'))
  .sort();
assert.ok(scriptFiles.length >= 5, 'Expected at least 5 automation scripts');
for (const file of scriptFiles) {
  execFileSync(process.execPath, ['--check', path.join(scriptsDir, file)], { stdio: 'inherit' });
}

// 2. Verify required workflow files and OpenHands cloud-server deploy templates exist
const requiredWorkflows = {
  'ci.yml': ['name: CI', 'name: verify', 'pnpm run check'],
  'ai-review.yml': ['name: AI Review', 'name: review', 'head.repo.full_name == github.repository'],
  'auto-merge.yml': ['name: Auto Merge', 'name: auto-merge']
};
for (const [file, tokens] of Object.entries(requiredWorkflows)) {
  const full = path.join(root, '.github/workflows', file);
  assert.ok(fs.existsSync(full), `Missing workflow: ${file}`);
  const content = fs.readFileSync(full, 'utf8');
  for (const token of tokens) {
    assert.ok(content.includes(token), `Workflow ${file} should include "${token}"`);
  }
}

const composePath = path.join(root, 'deploy/openhands/docker-compose.yml');
assert.ok(fs.existsSync(composePath), 'Missing deploy/openhands/docker-compose.yml');
const composeContent = fs.readFileSync(composePath, 'utf8');
assert.ok(
  composeContent.includes('127.0.0.1:'),
  'OpenHands port must bind to 127.0.0.1 by default for security'
);

// 3. Test high-risk-guard.mjs for WXT + TypeScript architecture
// 3a. Normal source/UI/adapter/test change is NOT high-risk
{
  const res = analyzeHighRisk({
    changedFiles: [
      'src/ui/ReaderApp.tsx',
      'src/adapters/weread.ts',
      'src/styles/feed.css',
      'tests/pagination.test.ts'
    ]
  });
  assert.equal(res.isHighRisk, false);
  assert.equal(res.reasons.length, 0);
}

// 3b. High-risk governance, deployment, dependency, manifest, MAIN hook & content entrypoint files
for (const [riskyFile, expectedRule] of [
  ['.github/workflows/ci.yml', 'automation-governance'],
  ['.githooks/pre-push', 'git-hooks'],
  ['deploy/openhands/docker-compose.yml', 'server-deploy-config'],
  ['AGENTS.md', 'agent-contract'],
  ['wxt.config.ts', 'wxt-manifest-config'],
  ['package.json', 'dependency-change'],
  ['pnpm-lock.yaml', 'dependency-change'],
  ['entrypoints/canvas-hook.content.ts', 'main-world-hook'],
  ['entrypoints/reader.content.tsx', 'content-script-entrypoint']
]) {
  const res = analyzeHighRisk({ changedFiles: [riskyFile] });
  assert.equal(res.isHighRisk, true, `Expected ${riskyFile} to be flagged high-risk`);
  assert.ok(
    res.reasons.some((r) => r.rule === expectedRule),
    `Expected ${riskyFile} to match rule ${expectedRule}`
  );
}

// 3c. Legacy manifest.json structural check remains protected
{
  const baseManifest = {
    manifest_version: 3,
    version: '3.0.0',
    content_scripts: [{ matches: ['https://weread.qq.com/*'], js: ['a.js'] }]
  };
  const expanded = structuredClone(baseManifest);
  expanded.content_scripts[0].matches.push('https://example.com/*');
  const res = analyzeHighRisk({
    changedFiles: ['manifest.json'],
    baseManifest,
    headManifest: expanded
  });
  assert.equal(res.isHighRisk, true);
  assert.ok(res.reasons.some((r) => r.rule === 'manifest-matches'));
}

// 4. Test llm-client.mjs helpers
assert.equal(
  normalizeChatEndpoint('https://api.openai.com/v1'),
  'https://api.openai.com/v1/chat/completions'
);
assert.equal(
  normalizeChatEndpoint('https://api.example.com/v1/'),
  'https://api.example.com/v1/chat/completions'
);
assert.equal(
  normalizeChatEndpoint('https://api.example.com/v1/chat/completions'),
  'https://api.example.com/v1/chat/completions'
);

assert.deepEqual(extractJsonObject('{"verdict":"approve","issues":[]}'), {
  verdict: 'approve',
  issues: []
});
assert.deepEqual(
  extractJsonObject(
    'Here is the result:\n```json\n{"verdict":"request_changes","issues":[{"severity":"major","message":"bug"}]}\n```'
  ),
  { verdict: 'request_changes', issues: [{ severity: 'major', message: 'bug' }] }
);

// 5. Test ai-review decision normalization
{
  const d1 = normalizeReviewDecision(
    { verdict: 'approve', summary: 'LGTM', issues: [{ severity: 'major', message: 'XSS' }] },
    true
  );
  assert.equal(d1.verdict, 'request_changes', 'Major issue must force request_changes');

  const d2 = normalizeReviewDecision({ verdict: 'approve', summary: 'LGTM', issues: [] }, false);
  assert.equal(d2.verdict, 'request_changes', 'Failed local verify must force request_changes');

  const d3 = normalizeReviewDecision(
    { verdict: 'approve', summary: 'LGTM', issues: [{ severity: 'minor', message: 'nit' }] },
    true
  );
  assert.equal(d3.verdict, 'approve');
}

// 6. Test auto-merge check-run & review metadata evaluation
{
  const checksReady = evaluateCheckRuns([
    { id: 1, name: 'verify', status: 'completed', conclusion: 'failure' },
    { id: 2, name: 'verify', status: 'completed', conclusion: 'success' },
    { id: 3, name: 'review', status: 'completed', conclusion: 'success' },
    { id: 4, name: 'auto-merge', status: 'in_progress', conclusion: null }
  ]);
  assert.equal(checksReady.ready, true);

  const checksPending = evaluateCheckRuns([
    { id: 2, name: 'verify', status: 'completed', conclusion: 'success' },
    { id: 3, name: 'review', status: 'in_progress', conclusion: null }
  ]);
  assert.equal(checksPending.ready, false);

  const metaApprove = extractLatestReviewMeta([
    { body: '<!-- ai-review-meta:{"sha":"old","verdict":"request_changes"} -->' },
    { body: '<!-- ai-review-meta:{"sha":"new123","verdict":"approve"} -->' }
  ]);
  assert.deepEqual(metaApprove, { sha: 'new123', verdict: 'approve' });

  const metaSkip = extractLatestReviewMeta([
    { body: '<!-- ai-review-meta:{"sha":"abc999","verdict":"skipped","model":null} -->' }
  ]);
  assert.deepEqual(metaSkip, { sha: 'abc999', verdict: 'skipped', model: null });
}

console.log(
  `All automation checks passed (${scriptFiles.length} scripts, ${Object.keys(requiredWorkflows).length} workflows).`
);
