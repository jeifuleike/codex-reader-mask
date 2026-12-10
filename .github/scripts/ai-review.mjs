/**
 * Independent AI Code Reviewer for Pull Requests.
 * Evaluates git diff against AGENTS.md and outputs a hard PASS/FAIL gate.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  addLabels,
  ensureLabel,
  getPullRequest,
  getRepoContext,
  upsertMarkedComment
} from './github-api.mjs';
import { analyzeGitDiffHighRisk, formatHighRiskMarkdown } from './high-risk-guard.mjs';
import { chatCompletion, extractJsonObject } from './llm-client.mjs';

const REVIEW_MARKER = '<!-- ai-review-comment -->';

function runLocalVerify() {
  const cmds = [
    ['pnpm', ['run', 'typecheck']],
    ['pnpm', ['run', 'lint']],
    ['pnpm', ['run', 'test']],
    ['pnpm', ['run', 'test:automation']]
  ];
  const outputs = [];
  let passed = true;
  for (const [bin, args] of cmds) {
    const label = `${bin} ${args.join(' ')}`;
    try {
      const out = execFileSync(bin, args, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: process.platform === 'win32'
      });
      outputs.push(`[PASS] ${label}\n${out.trim()}`);
    } catch (err) {
      passed = false;
      outputs.push(
        `[FAIL] ${label}\n${[err.stdout, err.stderr, err.message].filter(Boolean).join('\n').trim()}`
      );
    }
  }
  return { passed, output: outputs.join('\n\n') };
}

function getPrDiff(baseSha, headSha) {
  const diff = execFileSync('git', ['diff', `${baseSha}...${headSha}`], {
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024
  });
  const maxChars = 60_000;
  if (diff.length > maxChars) {
    return `${diff.slice(0, maxChars)}\n\n... [Diff truncated at ${maxChars} chars]`;
  }
  return diff;
}

export function normalizeReviewDecision(parsed, localVerifyPassed) {
  const issues = Array.isArray(parsed?.issues)
    ? parsed.issues
        .map((item) => ({
          severity: ['blocker', 'major', 'minor'].includes(item?.severity)
            ? item.severity
            : 'minor',
          file: String(item?.file || '(general)'),
          line: item?.line ?? null,
          message: String(item?.message || '').trim(),
          suggestion: String(item?.suggestion || '').trim()
        }))
        .filter((i) => i.message)
    : [];

  const hasBlockingIssue = issues.some((i) => i.severity === 'blocker' || i.severity === 'major');
  let verdict = parsed?.verdict === 'approve' ? 'approve' : 'request_changes';
  if (hasBlockingIssue || !localVerifyPassed) {
    verdict = 'request_changes';
  }

  return {
    verdict,
    summary: String(
      parsed?.summary || (verdict === 'approve' ? '审查通过。' : '发现需要修复的问题。')
    ).trim(),
    issues
  };
}

async function main() {
  const prNumber = Number(process.env.PR_NUMBER);
  if (!prNumber) {
    throw new Error('PR_NUMBER environment variable is required.');
  }

  const baseUrl = process.env.LLM_BASE_URL || 'https://api.openai.com/v1';
  const apiKey = process.env.LLM_API_KEY || '';
  const model = process.env.LLM_REVIEW_MODEL || process.env.LLM_MODEL || '';

  const { owner, repo } = getRepoContext();
  const pr = await getPullRequest(owner, repo, prNumber);
  const baseSha = process.env.BASE_SHA || pr.base.sha;
  const headSha = process.env.HEAD_SHA || pr.head.sha;

  const highRisk = analyzeGitDiffHighRisk(baseSha, headSha);
  const prLabels = new Set((pr.labels || []).map((l) => l.name));

  // Always enforce high-risk label early if not human-approved yet
  if (highRisk.isHighRisk && !prLabels.has('human-approved')) {
    await ensureLabel(owner, repo, 'needs-human', 'b60205', '需要人工确认或介入处理');
    await addLabels(owner, repo, prNumber, ['needs-human']);
  }

  // If GitHub-side LLM_API_KEY is not configured (e.g. model only runs on cloud server OpenHands),
  // cleanly skip cloud LLM review while preserving CI + High-Risk Guard gates.
  if (!apiKey) {
    const metaTag = `<!-- ai-review-meta:${JSON.stringify({ sha: headSha, verdict: 'skipped', model: null })} -->`;
    const skipLines = [
      REVIEW_MARKER,
      metaTag,
      '## 🤖 GitHub 侧 AI 审查：已跳过（未配置 `LLM_API_KEY`）',
      '',
      `- **Commit**: \`${headSha.slice(0, 7)}\``,
      '- 当前以 **CI 校验 + 高危变更守卫** 作为合并门禁；如需开启 GitHub 侧独立模型交叉审查，请在仓库 Secrets 配置 `LLM_API_KEY` 与 `LLM_REVIEW_MODEL`（或 `LLM_MODEL`）。'
    ];
    if (highRisk.isHighRisk) {
      skipLines.push('', '---', '', formatHighRiskMarkdown(highRisk));
    }
    await upsertMarkedComment(owner, repo, prNumber, REVIEW_MARKER, skipLines.join('\n'));
    console.log(`[ai-review] Skipped LLM call for PR #${prNumber} (LLM_API_KEY not set).`);
    return;
  }

  const localVerify = runLocalVerify();
  const diff = getPrDiff(baseSha, headSha);
  const agentsDoc = fs.existsSync('AGENTS.md') ? fs.readFileSync('AGENTS.md', 'utf8') : '';

  const systemPrompt = [
    '你是 codex-reader-mask 仓库的独立代码审查专家（Code Reviewer）。',
    '你的职责是严格把关合并质量，绝不因为是 AI 写的代码而放水。',
    '',
    '项目契约（AGENTS.md）：',
    agentsDoc,
    '',
    '请仅返回合法的 JSON 对象，不要附加额外解释文字，格式如下：',
    '{',
    '  "verdict": "approve" 或 "request_changes",',
    '  "summary": "简明中文审查总结",',
    '  "issues": [',
    '    {',
    '      "severity": "blocker" | "major" | "minor",',
    '      "file": "相对文件路径",',
    '      "line": 行号或null,',
    '      "message": "清晰描述问题根因",',
    '      "suggestion": "具体可执行的修改建议"',
    '    }',
    '  ]',
    '}',
    '',
    '判定原则：',
    '- 存在任何 blocker 或 major 问题时，verdict 必须为 "request_changes"。',
    '- 只有风格偏好或微小优化建议（minor）且核心逻辑正确、测试通过时，verdict 可为 "approve"。',
    '- 注意：命中高危文件保护并不等于代码有 bug；如果代码本身质量正确，仍可按代码质量判 "approve"（高危变更会由自动合并门禁单独暂停等待人工确认）。'
  ].join('\n');

  const userPrompt = [
    `PR #${prNumber}: ${pr.title}`,
    `分支: ${pr.head.ref} -> ${pr.base.ref}`,
    `PR 描述:\n${pr.body || '(无)'}`,
    '',
    `变更文件 (${highRisk.changedFiles.length}):`,
    highRisk.changedFiles.map((f) => `- ${f}`).join('\n') || '(none)',
    '',
    `本地自检结果: ${localVerify.passed ? 'PASS' : 'FAIL'}`,
    localVerify.output,
    '',
    `高危检查结果: ${highRisk.isHighRisk ? 'HIGH_RISK' : 'NORMAL'}`,
    highRisk.isHighRisk ? highRisk.reasons.map((r) => `- ${r.file}: ${r.detail}`).join('\n') : '无',
    '',
    'Git Diff:',
    '```diff',
    diff || '(empty diff)',
    '```'
  ].join('\n');

  const { message } = await chatCompletion({
    baseUrl,
    apiKey,
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ],
    temperature: 0.1,
    maxTokens: 2500
  });

  const parsed = extractJsonObject(message.content || '');
  const decision = normalizeReviewDecision(parsed, localVerify.passed);

  const metaTag = `<!-- ai-review-meta:${JSON.stringify({ sha: headSha, verdict: decision.verdict, model })} -->`;
  const badge =
    decision.verdict === 'approve' ? '✅ PASS（审查通过）' : '❌ REQUEST CHANGES（需修改）';

  const lines = [
    REVIEW_MARKER,
    metaTag,
    `## 🤖 AI 自动代码审查：${badge}`,
    '',
    `- **Commit**: \`${headSha.slice(0, 7)}\``,
    `- **模型**: \`${model}\``,
    `- **本地自检**: ${localVerify.passed ? '通过' : '失败'}`,
    '',
    `**审查结论**：${decision.summary}`
  ];

  if (decision.issues.length > 0) {
    lines.push('', '### 发现的问题', '');
    for (const issue of decision.issues) {
      const loc = issue.line ? `\`${issue.file}:${issue.line}\`` : `\`${issue.file}\``;
      lines.push(`- **[${issue.severity.toUpperCase()}]** ${loc}：${issue.message}`);
      if (issue.suggestion) {
        lines.push(`  - 建议：${issue.suggestion}`);
      }
    }
  } else {
    lines.push('', '未发现阻塞或主要问题。');
  }

  if (highRisk.isHighRisk) {
    lines.push('', '---', '', formatHighRiskMarkdown(highRisk));
  }

  await upsertMarkedComment(owner, repo, prNumber, REVIEW_MARKER, lines.join('\n'));
  console.log(
    `[ai-review] Verdict for PR #${prNumber} (${headSha.slice(0, 7)}): ${decision.verdict}`
  );

  if (decision.verdict !== 'approve') {
    process.exit(1);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error('[ai-review] Fatal:', err.message);
    process.exit(1);
  });
}
