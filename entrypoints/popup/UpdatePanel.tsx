import { useEffect, useState } from 'preact/hooks';
import {
  RELEASES_URL,
  REPO_URL,
  UPDATE_COMMAND,
  type UpdateCheckResult
} from '../../src/core/update-checker';
import { type UpdateCheckerOptions, useUpdateChecker } from '../../src/ui/hooks/useUpdateChecker';

function formatTime(ts: number | null): string {
  if (!ts || !Number.isFinite(ts)) return '尚未检查';
  try {
    return new Date(ts).toLocaleString('zh-CN', { hour12: false });
  } catch {
    return '尚未检查';
  }
}

function statusLabel(result: UpdateCheckResult | null, checking: boolean): string {
  if (checking) return '检查中…';
  if (!result) return '准备检查更新';
  if (result.status === 'error') return '检查失败';
  if (result.status === 'update-available') return '发现新版本';
  return '已是最新';
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy copy path.
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

export interface UpdatePanelProps {
  checkerOptions?: UpdateCheckerOptions;
}

export function UpdatePanel({ checkerOptions }: UpdatePanelProps) {
  const { result, checking, checkNow } = useUpdateChecker(checkerOptions);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  const copyCommand = async () => {
    const ok = await copyText(UPDATE_COMMAND);
    setCopied(ok);
  };

  const hasUpdate = result?.status === 'update-available';
  const changelog = result?.changelog ?? [];
  const fallbackTitle = result?.commitTitle ?? null;

  return (
    <div class="popup-card popup-update">
      <div class="popup-row">
        <div>
          <div class="popup-label">版本更新</div>
          <div class="popup-sub">
            本地 v{result?.localVersion ?? '—'} · {statusLabel(result, checking)}
          </div>
        </div>
        <button
          type="button"
          class="popup-action"
          disabled={checking}
          onClick={() => void checkNow()}
        >
          {checking ? '检查中' : '立即检查'}
        </button>
      </div>

      <div class="popup-sub">上次检查：{formatTime(result?.lastCheckedAt ?? null)}</div>

      {!hasUpdate && result?.commitTitle ? (
        <div class="popup-sub">main 最新提交：{result.commitTitle}</div>
      ) : null}

      {result?.status === 'error' ? (
        <div class="popup-alert">{result.error ?? '检查更新失败'}</div>
      ) : null}

      {hasUpdate ? (
        <div class="popup-update-body">
          <div class="popup-update-title">
            {result?.latestVersion ? `最新版本 v${result.latestVersion}` : 'main 分支有新提交'}
          </div>
          {changelog.length > 0 ? (
            <ul class="popup-changelog">
              {changelog.map((item, index) => (
                <li key={`${index}-${item}`}>{item}</li>
              ))}
            </ul>
          ) : fallbackTitle ? (
            <div class="popup-changelog-fallback">{fallbackTitle}</div>
          ) : null}
          <div class="popup-update-actions">
            <a class="popup-link" href={REPO_URL} target="_blank" rel="noreferrer noopener">
              查看 GitHub 仓库
            </a>
            <a
              class="popup-link"
              href={result?.releaseUrl ?? RELEASES_URL}
              target="_blank"
              rel="noreferrer noopener"
            >
              前往 Release 下载安装包
            </a>
            <button type="button" class="popup-action" onClick={() => void copyCommand()}>
              {copied ? '已复制' : '复制更新命令'}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
