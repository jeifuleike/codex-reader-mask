/**
 * High-risk change detector for codex-reader-mask.
 * Any matched rule pauses auto-merge and requires human confirmation.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addLabels, ensureLabel, getPullRequest, getRepoContext } from './github-api.mjs';

const SENSITIVE_MANIFEST_KEYS = [
  'permissions',
  'optional_permissions',
  'host_permissions',
  'optional_host_permissions',
  'background',
  'web_accessible_resources',
  'externally_connectable',
  'content_security_policy',
  'sandbox',
  'oauth2',
  'commands'
];

function normalizePath(p) {
  return String(p || '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
}

function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function extractContentScriptSecuritySurface(manifest) {
  const scripts = Array.isArray(manifest?.content_scripts) ? manifest.content_scripts : [];
  const matches = new Set();
  const excludeMatches = new Set();
  const mainWorldEntries = [];
  const worlds = [];
  const allFrames = [];

  for (const entry of scripts) {
    for (const m of entry?.matches || []) matches.add(m);
    for (const em of entry?.exclude_matches || []) excludeMatches.add(em);
    worlds.push(entry?.world || 'ISOLATED');
    allFrames.push(Boolean(entry?.all_frames));
    if (entry?.world === 'MAIN') {
      mainWorldEntries.push({
        matches: [...(entry.matches || [])].sort(),
        js: [...(entry.js || [])],
        run_at: entry.run_at || ''
      });
    }
  }

  return {
    matches: [...matches].sort(),
    excludeMatches: [...excludeMatches].sort(),
    worlds,
    allFrames,
    mainWorldEntries
  };
}

export function analyzeHighRisk({
  changedFiles = [],
  baseManifest = null,
  headManifest = null,
  manifestParseError = null
}) {
  const reasons = [];
  const files = changedFiles.map(normalizePath).filter(Boolean);

  for (const file of files) {
    if (file === '.github' || file.startsWith('.github/')) {
      reasons.push({
        rule: 'automation-governance',
        file,
        detail: '修改了 GitHub Actions 工作流、自动化脚本或模板（防止流程自改）'
      });
    } else if (file === '.githooks' || file.startsWith('.githooks/')) {
      reasons.push({
        rule: 'git-hooks',
        file,
        detail: '修改了本地 Git Hook 校验脚本'
      });
    } else if (file === 'AGENTS.md') {
      reasons.push({
        rule: 'agent-contract',
        file,
        detail: '修改了 AI 开发与审查契约 AGENTS.md'
      });
    } else if (file === 'deploy' || file.startsWith('deploy/')) {
      reasons.push({
        rule: 'server-deploy-config',
        file,
        detail: '修改了云服务器部署配置 deploy/（防止容器/权限配置被私自篡改）'
      });
    } else if (file === 'wxt.config.ts') {
      reasons.push({
        rule: 'wxt-manifest-config',
        file,
        detail: '修改了 wxt.config.ts（涉及 MV3 清单权限与构建配置）'
      });
    } else if (file === 'package.json' || file === 'pnpm-lock.yaml') {
      reasons.push({
        rule: 'dependency-change',
        file,
        detail: '修改了项目依赖或构建脚本（需人工确认新增依赖安全性）'
      });
    } else if (
      file === 'entrypoints/canvas-hook.content.ts' ||
      file === 'src/hooks' ||
      file.startsWith('src/hooks/')
    ) {
      reasons.push({
        rule: 'main-world-hook',
        file,
        detail: '修改了运行在 MAIN world 的页面主上下文 Hook 脚本'
      });
    } else if (
      file.startsWith('entrypoints/') &&
      (file.endsWith('.content.ts') || file.endsWith('.content.tsx'))
    ) {
      reasons.push({
        rule: 'content-script-entrypoint',
        file,
        detail: '修改了 WXT content script 入口（涉及 matches 域名权限或执行时机）'
      });
    }
  }

  if (files.includes('manifest.json')) {
    if (manifestParseError) {
      reasons.push({
        rule: 'manifest-invalid',
        file: 'manifest.json',
        detail: `manifest.json 解析失败：${manifestParseError}`
      });
    } else if (!baseManifest || !headManifest) {
      reasons.push({
        rule: 'manifest-structural',
        file: 'manifest.json',
        detail: '无法对比 manifest.json 变更前后内容，保守按高危处理'
      });
    } else {
      for (const key of SENSITIVE_MANIFEST_KEYS) {
        if (
          stableStringify(baseManifest[key] ?? null) !== stableStringify(headManifest[key] ?? null)
        ) {
          reasons.push({
            rule: `manifest-${key}`,
            file: 'manifest.json',
            detail: `修改了 manifest.json 敏感权限/安全字段 "${key}"`
          });
        }
      }

      const baseCs = extractContentScriptSecuritySurface(baseManifest);
      const headCs = extractContentScriptSecuritySurface(headManifest);

      if (stableStringify(baseCs.matches) !== stableStringify(headCs.matches)) {
        reasons.push({
          rule: 'manifest-matches',
          file: 'manifest.json',
          detail: `变更了 content_scripts 站点匹配范围 matches（${baseCs.matches.join(', ')} -> ${headCs.matches.join(', ')}）`
        });
      }
      if (stableStringify(baseCs.excludeMatches) !== stableStringify(headCs.excludeMatches)) {
        reasons.push({
          rule: 'manifest-exclude-matches',
          file: 'manifest.json',
          detail: '变更了 content_scripts 排除范围 exclude_matches'
        });
      }
      if (stableStringify(baseCs.worlds) !== stableStringify(headCs.worlds)) {
        reasons.push({
          rule: 'manifest-world',
          file: 'manifest.json',
          detail: '变更了 content_scripts 的执行环境 world（如 MAIN / ISOLATED）'
        });
      }
      if (stableStringify(baseCs.allFrames) !== stableStringify(headCs.allFrames)) {
        reasons.push({
          rule: 'manifest-all-frames',
          file: 'manifest.json',
          detail: '变更了 content_scripts 的 all_frames 注入范围'
        });
      }
      if (stableStringify(baseCs.mainWorldEntries) !== stableStringify(headCs.mainWorldEntries)) {
        reasons.push({
          rule: 'manifest-main-world-script',
          file: 'manifest.json',
          detail: '变更了 MAIN world 注入脚本配置'
        });
      }
    }
  }

  return {
    isHighRisk: reasons.length > 0,
    changedFiles: files,
    reasons
  };
}

function readGitFile(ref, filePath) {
  try {
    return execFileSync('git', ['show', `${ref}:${filePath}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
  } catch {
    return null;
  }
}

export function analyzeGitDiffHighRisk(baseRef, headRef = 'HEAD') {
  const output = execFileSync('git', ['diff', '--name-only', `${baseRef}...${headRef}`], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const changedFiles = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  let baseManifest = null;
  let headManifest = null;
  let manifestParseError = null;

  if (changedFiles.includes('manifest.json')) {
    try {
      const baseText = readGitFile(baseRef, 'manifest.json');
      const headText =
        headRef === 'WORKTREE'
          ? fs.readFileSync(path.resolve('manifest.json'), 'utf8')
          : readGitFile(headRef, 'manifest.json');
      baseManifest = baseText ? JSON.parse(baseText) : null;
      headManifest = headText ? JSON.parse(headText) : null;
    } catch (err) {
      manifestParseError = err.message;
    }
  }

  return analyzeHighRisk({ changedFiles, baseManifest, headManifest, manifestParseError });
}

export function formatHighRiskMarkdown(report) {
  if (!report.isHighRisk) {
    return '高危检查：未命中高危规则。';
  }
  const lines = [
    '### ⚠️ 命中高危变更保护，已暂停自动合并',
    '',
    '检测到以下高危修改，按仓库策略必须等待人工确认后方可合并：',
    ''
  ];
  for (const r of report.reasons) {
    lines.push(`- \`${r.file}\`（\`${r.rule}\`）：${r.detail}`);
  }
  lines.push(
    '',
    '**人工放行方式（二选一）**：',
    '1. 审查无误后，直接在 GitHub 页面点击 **Squash and merge**；',
    '2. 或直接给本 PR 添加 `human-approved` 标签，CI 与 AI 审查全绿后即自动合并。'
  );
  return lines.join('\n');
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--base') args.base = argv[++i];
    else if (a === '--head') args.head = argv[++i];
    else if (a === '--pr') args.pr = Number(argv[++i]);
    else if (a === '--apply-label') args.applyLabel = true;
  }
  return args;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  const base = args.base || process.env.BASE_SHA || 'origin/main';
  const head = args.head || process.env.HEAD_SHA || 'HEAD';
  const report = analyzeGitDiffHighRisk(base, head);

  console.log(JSON.stringify(report, null, 2));

  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `is_high_risk=${report.isHighRisk}\n`);
  }

  if (args.applyLabel && report.isHighRisk && args.pr && process.env.GITHUB_TOKEN) {
    const { owner, repo } = getRepoContext();
    const pr = await getPullRequest(owner, repo, args.pr);
    const prLabels = new Set((pr.labels || []).map((l) => l.name));
    if (!prLabels.has('human-approved')) {
      await ensureLabel(owner, repo, 'needs-human', 'b60205', '需要人工确认或介入处理');
      await addLabels(owner, repo, args.pr, ['needs-human']);
    }
  }
}
