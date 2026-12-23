import type { CustomBossScene } from '../types/adapter';

export const MASK_TITLE = 'Codex - Architecture & Refactoring';
export const MASK_TITLE_MAX_LENGTH = 80;

export const CUSTOM_BOSS_SCENE_LIMITS = {
  subtitle: { maxLength: 80 },
  language: { maxLength: 32 },
  userPrompt: { maxLength: 600 },
  code: { maxLength: 12000 }
} as const;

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

export interface BossScene {
  id: string;
  subtitle: string;
  language: string;
  thinkingSeconds: number;
  userPrompt: string;
  intro: string;
  code: string;
  constraints: readonly string[];
}

export const BOSS_SCENES: readonly BossScene[] = [
  {
    id: 'retry-budget-idempotency',
    subtitle: '高并发重试幂等与退避策略',
    language: 'TypeScript',
    thinkingSeconds: 6,
    userPrompt:
      '高并发场景下调用下游支付/履约接口偶发 429 和 503，如何写一个不会引发重试风暴的幂等重试封装？',
    intro:
      '高并发重试的核心在于“限制总时间预算 + Full Jitter 打散并发波峰 + 透传幂等键”，避免固定间隔重试把下游打成级联雪崩：',
    code: `// 带指数退避 + Full Jitter + 熔断预算的高并发重试执行器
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
}`,
    constraints: [
      '幂等键（Idempotency-Key）必须在首次发起前生成并透传至下游，禁止在重试循环内重新生成。',
      '仅对明确可重试的错误（网络超时、429、5xx）触发重试；400/401/403/409 等业务或鉴权错误应立即失败。',
      '结合总超时预算（totalBudgetMs）与上游 Deadline，防止单次请求耗尽线程池或连接池。',
      '当集群整体重试率超过 10% 时，应通过自适应熔断/Retry Budget 主动降级，避免放大流量。'
    ]
  },
  {
    id: 'postgres-slow-query-index',
    subtitle: 'PostgreSQL 慢查询与索引优化',
    language: 'SQL',
    thinkingSeconds: 8,
    userPrompt:
      '订单列表接口 P99 从 80ms 涨到 2.3s，pg_stat_statements 显示同一条 SQL 调用量激增，如何定位并优化这条慢查询？',
    intro:
      '先用 EXPLAIN (ANALYZE, BUFFERS) 判断瓶颈是顺序扫描、索引失效还是大量回表，再按“等值过滤列 + 排序列”建复合索引，并用部分索引控制写放大：',
    code: `-- 1) 用真实统计与 buffer 命中定位慢在扫描还是回表
EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)
SELECT id, user_id, status, created_at
FROM orders
WHERE user_id = $1
  AND status <> 'archived'
ORDER BY created_at DESC
LIMIT 20;

-- 2) 按“等值过滤列 + 排序列”建复合索引，并避开低区分度列
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_orders_user_created_active
ON orders (user_id, created_at DESC)
WHERE status <> 'archived';

-- 3) 刷新统计信息，让优化器重新评估代价
ANALYZE orders;`,
    constraints: [
      '生产环境建索引必须使用 CREATE INDEX CONCURRENTLY，避免长时间持锁阻塞写入。',
      '复合索引遵循最左前缀：过滤列在前、排序列在后；status 区分度低时优先考虑部分索引而非直接入列。',
      '对比 shared hit / read 与 actual rows，确认 Index Only Scan 是否生效，减少无谓回表。',
      '定期 ANALYZE 并巡检 pg_stat_user_indexes.idx_scan，及时清理冗余索引以降低写放大。'
    ]
  },
  {
    id: 'go-goroutine-leak-context',
    subtitle: 'Go goroutine 泄漏与 context 取消',
    language: 'Go',
    thinkingSeconds: 7,
    userPrompt:
      'Go 服务内存持续上涨，pprof 显示大量 goroutine 卡在 chan receive，如何定位泄漏并用 context 正确取消？',
    intro:
      'goroutine 泄漏通常来自无缓冲 channel 的阻塞收发或缺少退出信号；让 context 贯穿调用链，并为每个 worker 保留明确的退出路径：',
    code: `package worker

import (
	"context"
	"errors"
	"time"
)

var ErrQueueClosed = errors.New("queue closed")

// 带上下文取消与退出信号的消费循环，避免 goroutine 永久阻塞在 channel 上。
func consume(ctx context.Context, jobs <-chan Job, handle func(context.Context, Job) error) error {
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case job, ok := <-jobs:
			if !ok {
				return nil
			}
			jobCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
			err := handle(jobCtx, job)
			cancel()
			if err != nil && !errors.Is(err, context.Canceled) {
				return err
			}
		}
	}
}`,
    constraints: [
      '每个 goroutine 都必须有确定的退出条件，禁止裸 ci <- ch / <-ch 而不 select ctx.Done()。',
      'context 应作为函数首参逐层传递，不要存进结构体；WithCancel / WithTimeout 的 cancel 必须 defer 调用。',
      'worker pool 推荐 errgroup.WithContext，首个错误触发整体取消，避免部分协程继续持有资源。',
      '回归阶段用 goleak 或 pprof goroutine 曲线验证：关闭服务后 goroutine 数应回落到基线。'
    ]
  },
  {
    id: 'k8s-oomkilled-quota',
    subtitle: 'Kubernetes OOMKilled 资源配额诊断',
    language: 'YAML',
    thinkingSeconds: 9,
    userPrompt:
      'Kubernetes 里 Pod 反复 OOMKilled 重启，requests 和 limits 该怎么配？如何结合事件与 YAML 定位根因？',
    intro:
      'OOMKilled 表示容器内存超过 cgroup limit 被内核 OOM killer 终止；先看 kubectl describe 的 Last State 与 Events，再让运行时堆上限与 limit 对齐：',
    code: `# kubectl describe pod payment-api-7d9f8c6b5-x2k4m | grep -A6 "Last State"
# 关键信号：Reason: OOMKilled，Exit Code: 137
apiVersion: apps/v1
kind: Deployment
metadata:
  name: payment-api
spec:
  replicas: 3
  template:
    spec:
      containers:
        - name: payment-api
          image: registry.example.com/payment-api:2.14.3
          resources:
            requests:
              cpu: "500m"
              memory: "512Mi"
            limits:
              cpu: "1000m"
              memory: "768Mi"
          env:
            - name: JAVA_TOOL_OPTIONS
              value: "-XX:MaxRAMPercentage=70 -XX:+ExitOnOutOfMemoryError"`,
    constraints: [
      'requests 决定调度与节点资源预留，limits 决定 cgroup 上限；内存 limit 过低会直接触发 OOMKilled 而非优雅降级。',
      'JVM 配置 -XX:MaxRAMPercentage=70 左右，Go 关注 GOGC / GOMEMLIMIT，确保运行时堆峰值低于容器 limit。',
      '排查时用 kubectl describe pod 查看 Last State / OOMKilled 与 Events，并对照 container_memory_working_set_bytes 曲线。',
      '对延迟敏感服务将 requests == limits 设为 Guaranteed，减少节点内存竞争导致的驱逐与抖动。'
    ]
  },
  {
    id: 'react-debounce-race',
    subtitle: 'React 竞态请求防抖 Hook',
    language: 'TypeScript',
    thinkingSeconds: 7,
    userPrompt:
      'React 搜索框输入时请求乱序返回导致结果闪烁，如何用 AbortController + 防抖写一个不竞态的 Hook？',
    intro:
      '竞态根源是旧请求晚于新请求返回；用 AbortController 取消在途请求，在 effect cleanup 中同时清理定时器与请求，并丢弃过期响应：',
    code: `import { useEffect, useRef, useState } from 'react';

interface SearchState<T> {
  data: T | null;
  loading: boolean;
  error: Error | null;
}

export function useDebouncedSearch<T>(keyword: string, delayMs = 300): SearchState<T> {
  const [state, setState] = useState<SearchState<T>>({ data: null, loading: false, error: null });
  const latestRef = useRef(0);

  useEffect(() => {
    const trimmed = keyword.trim();
    if (!trimmed) {
      setState({ data: null, loading: false, error: null });
      return;
    }

    const controller = new AbortController();
    const requestId = latestRef.current + 1;
    latestRef.current = requestId;

    const timer = setTimeout(async () => {
      setState((prev) => ({ ...prev, loading: true, error: null }));
      try {
        const res = await fetch(\`/api/search?q=\${encodeURIComponent(trimmed)}\`, {
          signal: controller.signal
        });
        if (!res.ok) throw new Error(\`HTTP \${res.status}\`);
        const data = (await res.json()) as T;
        if (latestRef.current === requestId) {
          setState({ data, loading: false, error: null });
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        if (latestRef.current === requestId) {
          setState({ data: null, loading: false, error: err as Error });
        }
      }
    }, delayMs);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [keyword, delayMs]);

  return state;
}`,
    constraints: [
      '每次 effect cleanup 必须 clearTimeout 并 abort 在途请求，防止旧响应覆盖新状态。',
      '依赖数组只包含真正影响请求的参数，回调通过 ref 或 useCallback 稳定，避免重复触发。',
      '捕获 AbortError 后静默返回，不要把主动取消暴露成用户可见错误。',
      '输入为空时短路请求，并在 loading / error 状态上区分“已取消”和“真实失败”。'
    ]
  }
];

export function resolveBossScene(index: number): BossScene {
  const length = BOSS_SCENES.length;
  const normalized = ((Math.trunc(index) % length) + length) % length;
  return BOSS_SCENES[normalized];
}

export const MAX_SESSION_PAGES = 80;

export function createDisguisedTitle(index: number): string {
  const base = FAKE_CHAPTER_TITLES[index % FAKE_CHAPTER_TITLES.length];
  const round = Math.floor(index / FAKE_CHAPTER_TITLES.length);
  return round === 0 ? base : `${base} #${round + 1}`;
}

function truncateText(value: string, maxLength: number): string {
  const chars = Array.from(value);
  return chars.length > maxLength ? chars.slice(0, maxLength).join('') : value;
}

function normalizeSceneField(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return truncateText(value.trim(), maxLength);
}

export function normalizeCustomMaskTitle(value: unknown): string {
  if (typeof value !== 'string') return '';
  return truncateText(value.trim(), MASK_TITLE_MAX_LENGTH);
}

/** Resolves the effective mask title, falling back to the built-in title when blank. */
export function resolveMaskTitle(customTitle?: string | null): string {
  const normalized = normalizeCustomMaskTitle(customTitle);
  return normalized || MASK_TITLE;
}

export function normalizeCustomBossScene(value: unknown): CustomBossScene | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const scene: CustomBossScene = {
    subtitle: normalizeSceneField(raw.subtitle, CUSTOM_BOSS_SCENE_LIMITS.subtitle.maxLength),
    language: normalizeSceneField(raw.language, CUSTOM_BOSS_SCENE_LIMITS.language.maxLength),
    userPrompt: normalizeSceneField(raw.userPrompt, CUSTOM_BOSS_SCENE_LIMITS.userPrompt.maxLength),
    code: normalizeSceneField(raw.code, CUSTOM_BOSS_SCENE_LIMITS.code.maxLength)
  };
  const hasContent = Boolean(scene.subtitle || scene.language || scene.userPrompt || scene.code);
  return hasContent ? scene : null;
}

export const CUSTOM_BOSS_SCENE_ID = 'custom';

export function createCustomBossScene(input: CustomBossScene | null | undefined): BossScene | null {
  const scene = normalizeCustomBossScene(input);
  if (!scene) return null;
  return {
    id: CUSTOM_BOSS_SCENE_ID,
    subtitle: scene.subtitle || '自定义技术场景',
    language: scene.language || 'TypeScript',
    thinkingSeconds: 6,
    userPrompt: scene.userPrompt,
    intro: '以下为自定义老板键场景：',
    code: scene.code,
    constraints: []
  };
}
