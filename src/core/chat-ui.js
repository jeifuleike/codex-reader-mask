(() => {
  'use strict';

  const MASK_TITLE = 'Codex - Architecture & Refactoring';
  const MASK_FAVICON =
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
        '<rect x="4" y="4" width="56" height="56" rx="14" fill="#111317" stroke="#2d333b" stroke-width="3"/>' +
        '<path d="M18 23l11 9-11 9" fill="none" stroke="#34d399" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<line x1="33" y1="41" x2="46" y2="41" stroke="#e6edf3" stroke-width="4.5" stroke-linecap="round"/>' +
      '</svg>'
    );

  const HISTORY_GROUPS = [
    {
      label: '今天',
      items: [
        {
          title: '高并发重试幂等与退避策略',
          prompt: '请结合当前上下文，把这段架构演进与核心脉络整理成连贯说明，保留完整细节。'
        },
        {
          title: 'Redis 热点 Key 击穿排查',
          prompt: '大促压测时发现单分片 Redis CPU 飙升至 95%，请结合背景详细展开分析。'
        },
        {
          title: 'Go goroutine 泄漏 pprof 定位',
          prompt: '服务运行 12 小时后 goroutine 数量持续上涨，请逐步拆解排查过程与上下文。'
        }
      ]
    },
    {
      label: '昨天',
      items: [
        {
          title: 'Kafka 消费组 Rebalance 抖动',
          prompt: '线上消费组频繁触发 Rebalance 导致重复消费，请系统梳理完整经过与分析。'
        },
        {
          title: 'PostgreSQL 慢查询索引重构',
          prompt: '多条件筛选分页 SQL 走了全表扫描，请详细展开重构思路与边界分析。'
        }
      ]
    },
    {
      label: '近 7 天',
      items: [
        {
          title: 'K8s Pod OOMKilled 内存画像',
          prompt: '容器内存未到 limit 却偶发 OOMKilled，请完整梳理现象与底层成因。'
        },
        {
          title: 'gRPC 超时级联雪崩治理',
          prompt: '上游网关超时 3s 但下游链式调用累计超过 5s，请继续展开治理细节。'
        }
      ]
    }
  ];

  const FOLLOWUP_PROMPTS = [
    '继续往下展开下一部分细节。',
    '接着上面的脉络继续分析，不要省略细节。',
    '这一段后续是怎么演进的？继续补充完整。',
    '继续生成下文内容。'
  ];

  const BOSS_CODE = `// 带指数退避 + Full Jitter + 熔断预算的高并发重试执行器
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

  function createChatUI(adapter) {
    let isHidden = false;
    let isBossOpen = false;
    let originalTitle = document.title || 'Reader';
    let originalFavicons = [];
    let activePrompt = HISTORY_GROUPS[0].items[0].prompt;
    let pendingUserPrompt = null;
    let turnIndex = 0;
    let lastRenderedSig = '';
    let loadingEl = null;
    let activeStream = null;

    function captureOriginalFavicons() {
      const links = Array.from(document.querySelectorAll('link[rel*="icon"]'));
      originalFavicons = links.map((el) => ({
        rel: el.getAttribute('rel') || 'icon',
        href: el.getAttribute('href') || '',
        type: el.getAttribute('type') || ''
      }));
    }

    function applyTitleAndFavicon() {
      if (isHidden) {
        if (document.title !== originalTitle) document.title = originalTitle;
        document.querySelectorAll('link[data-cx-favicon="1"]').forEach((el) => el.remove());
        if (originalFavicons.length > 0 && !document.querySelector('link[rel*="icon"]')) {
          originalFavicons.forEach((info) => {
            const link = document.createElement('link');
            link.rel = info.rel;
            if (info.type) link.type = info.type;
            link.href = info.href;
            document.head.appendChild(link);
          });
        }
        return;
      }

      if (document.title !== MASK_TITLE) {
        if (document.title && document.title !== MASK_TITLE) {
          originalTitle = document.title;
        }
        document.title = MASK_TITLE;
      }

      if (!document.querySelector('link[data-cx-favicon="1"]')) {
        document.querySelectorAll('link[rel*="icon"]').forEach((el) => el.remove());
        const link = document.createElement('link');
        link.rel = 'icon';
        link.type = 'image/svg+xml';
        link.href = MASK_FAVICON;
        link.setAttribute('data-cx-favicon', '1');
        document.head.appendChild(link);
      }
    }

    function setTheme(theme) {
      document.documentElement.classList.toggle('cx-theme-light', theme === 'light');
    }

    function showLoading() {
      const feed = document.getElementById('cx-chat-feed');
      if (!feed) return;
      hideLoading();
      loadingEl = document.createElement('div');
      loadingEl.className = 'cx-loading-line';
      loadingEl.innerHTML =
        '<span class="cx-thought-icon">✦</span><span>Thinking &amp; generating next section…</span>';
      feed.appendChild(loadingEl);
      const scrollArea = document.getElementById('cx-chat-scroll');
      if (scrollArea) scrollArea.scrollTo({ top: scrollArea.scrollHeight, behavior: 'smooth' });
    }

    function hideLoading() {
      if (loadingEl && loadingEl.parentNode) loadingEl.parentNode.removeChild(loadingEl);
      loadingEl = null;
    }

    function streamBlocks(container, blocks) {
      if (activeStream) activeStream.finish();

      const cursor = document.createElement('span');
      cursor.className = 'cx-cursor';

      let blockIdx = 0;
      let charIdx = 0;
      let currentEl = null;
      let currentTextNode = null;
      let rafId = null;
      let done = false;

      function ensureCurrentEl() {
        if (currentEl) return;
        const b = blocks[blockIdx];
        currentEl = document.createElement(b.type === 'h' ? 'h3' : 'p');
        currentTextNode = document.createTextNode('');
        currentEl.append(currentTextNode, cursor);
        container.appendChild(currentEl);
      }

      function cleanup() {
        done = true;
        if (rafId) cancelAnimationFrame(rafId);
        rafId = null;
        if (cursor.parentNode) cursor.parentNode.removeChild(cursor);
        if (activeStream === controller) activeStream = null;
      }

      function finish() {
        if (done) return;
        if (currentEl && blockIdx < blocks.length) {
          currentTextNode.nodeValue = blocks[blockIdx].text;
          blockIdx += 1;
          currentEl = null;
          currentTextNode = null;
        }
        while (blockIdx < blocks.length) {
          const b = blocks[blockIdx];
          const el = document.createElement(b.type === 'h' ? 'h3' : 'p');
          el.textContent = b.text;
          container.appendChild(el);
          blockIdx += 1;
        }
        cleanup();
      }

      function tick() {
        if (done) return;
        let budget = 4;
        while (budget > 0 && blockIdx < blocks.length) {
          ensureCurrentEl();
          const text = blocks[blockIdx].text;
          const nextIdx = Math.min(text.length, charIdx + budget);
          budget -= nextIdx - charIdx;
          charIdx = nextIdx;
          currentTextNode.nodeValue = text.slice(0, charIdx);

          if (charIdx >= text.length) {
            blockIdx += 1;
            charIdx = 0;
            currentEl = null;
            currentTextNode = null;
          }
        }

        if (blockIdx >= blocks.length) {
          cleanup();
        } else {
          rafId = requestAnimationFrame(tick);
        }
      }

      const controller = { finish, cancel: cleanup };
      activeStream = controller;
      rafId = requestAnimationFrame(tick);
    }

    function appendBlocks(blocks) {
      const feed = document.getElementById('cx-chat-feed');
      if (!feed || !blocks || blocks.length === 0) return;

      const sig = blocks.map((b) => b.text).join('\n').slice(0, 300);
      if (sig === lastRenderedSig) return;
      lastRenderedSig = sig;

      hideLoading();

      const turn = document.createElement('div');
      turn.className = 'cx-turn';

      const shouldShowUserBubble = turnIndex === 0 || Boolean(pendingUserPrompt) || turnIndex % 2 === 0;
      if (shouldShowUserBubble) {
        const userWrap = document.createElement('div');
        userWrap.className = 'cx-user-bubble-wrap';
        const bubble = document.createElement('div');
        bubble.className = 'cx-user-bubble';
        bubble.textContent =
          turnIndex === 0
            ? pendingUserPrompt || activePrompt
            : pendingUserPrompt || FOLLOWUP_PROMPTS[(turnIndex - 1) % FOLLOWUP_PROMPTS.length];
        userWrap.appendChild(bubble);
        turn.appendChild(userWrap);
      }
      pendingUserPrompt = null;

      const assistant = document.createElement('div');
      assistant.className = 'cx-assistant-row';

      if (shouldShowUserBubble) {
        const meta = document.createElement('div');
        meta.className = 'cx-assistant-meta';
        const seconds = 2 + (turnIndex % 4);
        meta.innerHTML =
          '<span class="cx-brand-icon">&gt;_</span>' +
          `<span class="cx-thought-bar"><span class="cx-thought-icon">✦</span><span>Thought for ${seconds}s</span></span>`;
        assistant.appendChild(meta);
      }

      const content = document.createElement('div');
      content.className = 'cx-assistant-content';
      assistant.appendChild(content);
      turn.appendChild(assistant);
      feed.appendChild(turn);

      turnIndex += 1;
      if (turnIndex > 1) {
        turn.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }

      streamBlocks(content, blocks);
    }

    function requestNextSegment(customPrompt) {
      if (activeStream) {
        activeStream.finish();
        return;
      }

      const scrollArea = document.getElementById('cx-chat-scroll');
      if (!customPrompt && scrollArea) {
        const remaining = scrollArea.scrollHeight - (scrollArea.scrollTop + scrollArea.clientHeight);
        if (remaining > 120) {
          scrollArea.scrollBy({
            top: Math.max(240, Math.round(scrollArea.clientHeight * 0.72)),
            behavior: 'smooth'
          });
          return;
        }
      }

      if (customPrompt) pendingUserPrompt = customPrompt;
      showLoading();
      adapter.next();
    }

    function toggleBossOverlay() {
      isBossOpen = !isBossOpen;
      const overlay = document.getElementById('cx-boss-overlay');
      if (overlay) overlay.classList.toggle('cx-open', isBossOpen);
    }

    function toggleMaskVisibility() {
      isHidden = !isHidden;
      document.documentElement.classList.toggle('cx-mask-hidden', isHidden);
      applyTitleAndFavicon();
    }

    function buildShell() {
      if (document.getElementById('cx-app')) return;
      const app = document.createElement('div');
      app.id = 'cx-app';

      // Sidebar
      const sidebar = document.createElement('aside');
      sidebar.className = 'cx-sidebar';

      const sideTop = document.createElement('div');
      sideTop.className = 'cx-sidebar-top';

      const brand = document.createElement('div');
      brand.className = 'cx-brand-row';
      brand.innerHTML = '<span class="cx-brand-icon">&gt;_</span><span>Codex</span>';

      const newBtn = document.createElement('button');
      newBtn.type = 'button';
      newBtn.className = 'cx-new-chat-btn';
      newBtn.innerHTML = '<span>+ 新建对话</span><span class="cx-kbd">⌘K</span>';
      newBtn.addEventListener('click', () => {
        if (activeStream) activeStream.cancel();
        const feed = document.getElementById('cx-chat-feed');
        if (feed) feed.innerHTML = '';
        lastRenderedSig = '';
        turnIndex = 0;
        if (typeof adapter.requestSnapshot === 'function') adapter.requestSnapshot();
      });

      sideTop.append(brand, newBtn);

      const list = document.createElement('div');
      list.className = 'cx-history-list';
      HISTORY_GROUPS.forEach((group, gIdx) => {
        const gt = document.createElement('div');
        gt.className = 'cx-history-group';
        gt.textContent = group.label;
        list.appendChild(gt);

        group.items.forEach((item, iIdx) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'cx-history-item' + (gIdx === 0 && iIdx === 0 ? ' cx-active' : '');
          btn.textContent = item.title;
          btn.title = item.title;
          btn.addEventListener('click', () => {
            list.querySelectorAll('.cx-history-item').forEach((el) => el.classList.remove('cx-active'));
            btn.classList.add('cx-active');
            activePrompt = item.prompt;
            const firstBubble = document.querySelector('#cx-chat-feed .cx-user-bubble');
            if (firstBubble) firstBubble.textContent = activePrompt;
          });
          list.appendChild(btn);
        });
      });

      const footer = document.createElement('div');
      footer.className = 'cx-sidebar-footer';
      footer.innerHTML = `<span><span class="cx-status-dot"></span>prod-arch-repo</span><span>${adapter.id}</span>`;

      sidebar.append(sideTop, list, footer);

      // Main workspace
      const main = document.createElement('div');
      main.className = 'cx-main';

      const header = document.createElement('header');
      header.className = 'cx-header';
      header.innerHTML =
        '<div class="cx-header-left">' +
          '<span class="cx-model-name">Codex</span>' +
          '<span class="cx-reasoning-tag">Reasoning</span>' +
        '</div>';

      const actions = document.createElement('div');
      actions.className = 'cx-header-actions';

      const bossBtn = document.createElement('button');
      bossBtn.type = 'button';
      bossBtn.className = 'cx-header-btn';
      bossBtn.title = '切换代码视图 (Alt+Q)';
      bossBtn.innerHTML = '<span>Diff</span><span class="cx-kbd">Alt+Q</span>';
      bossBtn.addEventListener('click', toggleBossOverlay);

      const rawBtn = document.createElement('button');
      rawBtn.type = 'button';
      rawBtn.className = 'cx-header-btn';
      rawBtn.title = '临时切回原站 (Alt+D)';
      rawBtn.innerHTML = '<span>Raw</span><span class="cx-kbd">Alt+D</span>';
      rawBtn.addEventListener('click', toggleMaskVisibility);

      actions.append(bossBtn, rawBtn);
      header.appendChild(actions);

      const scrollArea = document.createElement('div');
      scrollArea.id = 'cx-chat-scroll';
      scrollArea.className = 'cx-chat-scroll';

      const feed = document.createElement('div');
      feed.id = 'cx-chat-feed';
      feed.className = 'cx-chat-feed';
      scrollArea.appendChild(feed);

      // Composer
      const composerWrap = document.createElement('div');
      composerWrap.className = 'cx-composer-wrap';

      const tools = document.createElement('div');
      tools.className = 'cx-composer-tools';

      const prevPill = document.createElement('button');
      prevPill.type = 'button';
      prevPill.className = 'cx-action-pill';
      prevPill.textContent = '↑ 上一段';
      prevPill.addEventListener('click', () => adapter.prev());

      const nextPill = document.createElement('button');
      nextPill.id = 'cx-next-pill';
      nextPill.type = 'button';
      nextPill.className = 'cx-action-pill';
      nextPill.textContent = '↓ 继续生成下文';
      nextPill.addEventListener('click', () => requestNextSegment());

      tools.append(prevPill, nextPill);

      const composer = document.createElement('div');
      composer.className = 'cx-composer';

      const plusBtn = document.createElement('button');
      plusBtn.type = 'button';
      plusBtn.className = 'cx-composer-plus';
      plusBtn.textContent = '+';

      const input = document.createElement('textarea');
      input.id = 'cx-composer-input';
      input.rows = 1;
      input.placeholder = '向 Codex 追问细节…（按 Enter 继续向下生成）';
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          const text = input.value.trim();
          input.value = '';
          requestNextSegment(text);
        }
      });

      const sendBtn = document.createElement('button');
      sendBtn.type = 'button';
      sendBtn.className = 'cx-send-btn';
      sendBtn.textContent = '↑';
      sendBtn.title = '继续生成下文';
      sendBtn.addEventListener('click', () => {
        const text = input.value.trim();
        input.value = '';
        requestNextSegment(text);
        input.focus();
      });

      composer.append(plusBtn, input, sendBtn);

      const hint = document.createElement('div');
      hint.className = 'cx-composer-hint';
      hint.textContent = 'Codex can make mistakes. Check important architectural assumptions.';

      composerWrap.append(tools, composer, hint);
      main.append(header, scrollArea, composerWrap);
      app.append(sidebar, main);
      document.body.appendChild(app);
    }

    function buildBossOverlay() {
      if (document.getElementById('cx-boss-overlay')) return;
      const overlay = document.createElement('div');
      overlay.id = 'cx-boss-overlay';

      const topbar = document.createElement('div');
      topbar.className = 'cx-boss-topbar';

      const left = document.createElement('div');
      left.className = 'cx-header-left';
      left.innerHTML =
        '<span class="cx-model-name">Codex</span>' +
        '<span class="cx-reasoning-tag">Reasoning</span>' +
        '<span style="font-size:12px;color:var(--cx-text-muted);margin-left:6px;">高并发重试幂等与退避策略</span>';

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'cx-header-btn';
      closeBtn.innerHTML = '<span>Close</span><span class="cx-kbd">Alt+Q</span>';
      closeBtn.addEventListener('click', toggleBossOverlay);

      topbar.append(left, closeBtn);

      const body = document.createElement('div');
      body.className = 'cx-boss-body';

      const container = document.createElement('div');
      container.className = 'cx-boss-container';

      const userWrap = document.createElement('div');
      userWrap.className = 'cx-user-bubble-wrap';
      const userBubble = document.createElement('div');
      userBubble.className = 'cx-user-bubble';
      userBubble.textContent =
        '高并发场景下调用下游支付/履约接口偶发 429 和 503，如何写一个不会引发重试风暴的幂等重试封装？';
      userWrap.appendChild(userBubble);

      const thought = document.createElement('div');
      thought.className = 'cx-thought-bar';
      thought.innerHTML = '<span class="cx-thought-icon">✦</span><span>Thought for 6s</span>';

      const answer = document.createElement('div');
      answer.className = 'cx-boss-answer';

      const intro = document.createElement('p');
      intro.textContent =
        '高并发重试的核心在于“限制总时间预算 + Full Jitter 打散并发波峰 + 透传幂等键”，避免固定间隔重试把下游打成级联雪崩：';

      const pre = document.createElement('pre');
      pre.className = 'cx-boss-pre';
      const code = document.createElement('code');
      code.textContent = BOSS_CODE;
      pre.appendChild(code);

      const h3 = document.createElement('h3');
      h3.textContent = '关键落地约束';

      const ul = document.createElement('ul');
      [
        '幂等键（Idempotency-Key）必须在首次发起前生成并透传至下游，禁止在重试循环内重新生成。',
        '仅对明确可重试的错误（网络超时、429、5xx）触发重试；400/401/403/409 等业务或鉴权错误应立即失败。',
        '结合总超时预算（totalBudgetMs）与上游 Deadline，防止单次请求耗尽线程池或连接池。',
        '当集群整体重试率超过 10% 时，应通过自适应熔断/Retry Budget 主动降级，避免放大流量。'
      ].forEach((text) => {
        const li = document.createElement('li');
        li.textContent = text;
        ul.appendChild(li);
      });

      answer.append(intro, pre, h3, ul);
      container.append(userWrap, thought, answer);
      body.appendChild(container);
      overlay.append(topbar, body);
      document.body.appendChild(overlay);
    }

    function bindShortcuts() {
      window.addEventListener(
        'keydown',
        (e) => {
          if (!e.altKey || e.ctrlKey || e.metaKey) return;
          if (e.code === 'KeyQ') {
            e.preventDefault();
            e.stopPropagation();
            toggleBossOverlay();
          } else if (e.code === 'KeyD') {
            e.preventDefault();
            e.stopPropagation();
            toggleMaskVisibility();
          }
        },
        true
      );
    }

    function mount() {
      captureOriginalFavicons();
      document.documentElement.classList.add('cx-app-open');
      applyTitleAndFavicon();
      buildShell();
      buildBossOverlay();
      bindShortcuts();

      if (document.head) {
        const headObserver = new MutationObserver(() => applyTitleAndFavicon());
        headObserver.observe(document.head, { childList: true, subtree: true, characterData: true });
      }

      if (typeof adapter.getTheme === 'function') {
        setTheme(adapter.getTheme());
      }
      if (typeof adapter.observeTheme === 'function') {
        adapter.observeTheme(setTheme);
      }

      showLoading();
    }

    return { mount, appendBlocks, setTheme };
  }

  window.__CX_CHAT_UI__ = { createChatUI };
})();
