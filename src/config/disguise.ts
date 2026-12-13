export const MASK_TITLE = 'Codex - Architecture & Refactoring';

const MASK_FAVICON_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">',
  '<rect x="4" y="4" width="56" height="56" rx="14" fill="#111317" stroke="#2d333b" stroke-width="3"/>',
  '<path d="M18 23l11 9-11 9" fill="none" stroke="#34d399" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>',
  '<line x1="33" y1="41" x2="46" y2="41" stroke="#e6edf3" stroke-width="4.5" stroke-linecap="round"/>',
  '</svg>'
].join('');

export const MASK_FAVICON = `data:image/svg+xml;utf8,${encodeURIComponent(MASK_FAVICON_SVG)}`;

export const FAKE_CHAPTER_TITLES: readonly string[] = [
  '高并发重试幂等与退避策略',
  'Redis 热点 Key 击穿排查',
  'Go goroutine 泄漏 pprof 定位',
  'Kafka 消费组 Rebalance 抖动',
  'PostgreSQL 慢查询索引重构',
  'K8s Pod OOMKilled 内存画像',
  'gRPC 超时级联雪崩治理',
  '分布式锁续期与时钟漂移',
  'MySQL MVCC 幻读边界排查',
  'Netty 堆外内存泄漏追踪',
  'Elasticsearch 分片倾斜治理',
  'Sidecar 代理尾延迟优化'
];

export const FOLLOWUP_PROMPTS: readonly string[] = [
  '继续展开下一部分实现细节。',
  '沿着上面的思路继续分析，不要省略关键步骤。',
  '这段逻辑后续是如何演进的？继续补充完整。',
  '继续输出后续内容。'
];

export const INITIAL_PROMPT =
  '请结合当前上下文，把这段架构演进与核心脉络整理成连贯说明，保留完整细节。';

export const BOSS_USER_PROMPT =
  '高并发场景下调用下游支付/履约接口偶发 429 和 503，如何写一个不会引发重试风暴的幂等重试封装？';

export const BOSS_INTRO =
  '高并发重试的核心在于“限制总时间预算 + Full Jitter 打散并发波峰 + 透传幂等键”，避免固定间隔重试把下游打成级联雪崩：';

export const BOSS_CODE = `// 带指数退避 + Full Jitter + 熔断预算的高并发重试执行器
export async function executeWithRetry(fn, opts = {}) {
  const {
    maxAttempts = 4,
    baseDelayMs = 80,
    maxDelayMs = 2000,
    totalBudgetMs = 3500,
    idempotencyKey,
    shouldRetry = (err) => err?.retryable === true || err?.status === 429 || err?.status >= 500
  } = opts;

  const deadline = Date.now() + totalBudgetMs;
  let lastError;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new Error(\`Retry budget exhausted (\${totalBudgetMs}ms)\`, { cause: lastError });
    }

    try {
      return await fn({ attempt, remainingMs: remaining, idempotencyKey });
    } catch (err) {
      lastError = err;
      if (attempt === maxAttempts || !shouldRetry(err)) {
        throw err;
      }

      // Full Jitter 避免高并发下的重试风暴（Thundering Herd）
      const expCap = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
      const jitterDelay = Math.floor(Math.random() * expCap);
      const waitMs = Math.min(jitterDelay, Math.max(0, deadline - Date.now()));
      if (waitMs <= 0) break;

      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }

  throw lastError;
}`;

export const BOSS_CONSTRAINTS: readonly string[] = [
  '幂等键（Idempotency-Key）必须在首次发起前生成并透传至下游，禁止在重试循环内重新生成。',
  '仅对明确可重试的错误（网络超时、429、5xx）触发重试；400/401/403/409 等业务或鉴权错误应立即失败。',
  '结合总超时预算（totalBudgetMs）与上游 Deadline，防止单次请求耗尽线程池或连接池。',
  '当集群整体重试率超过 10% 时，应通过自适应熔断/Retry Budget 主动降级，避免放大流量。'
];

export const MAX_SESSION_PAGES = 80;

export function createDisguisedTitle(index: number): string {
  const base = FAKE_CHAPTER_TITLES[index % FAKE_CHAPTER_TITLES.length];
  const round = Math.floor(index / FAKE_CHAPTER_TITLES.length);
  return round === 0 ? base : `${base} #${round + 1}`;
}
