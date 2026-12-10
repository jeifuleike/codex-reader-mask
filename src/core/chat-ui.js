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

  const FAKE_CHAPTER_TITLES = [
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

  const FOLLOWUP_PROMPTS = [
    '继续往下展开下一部分细节。',
    '接着上面的脉络继续分析，不要省略细节。',
    '这一段后续是怎么演进的？继续补充完整。',
    '继续生成下文内容。'
  ];

  const INITIAL_PROMPT =
    '请结合当前上下文，把这段架构演进与核心脉络整理成连贯说明，保留完整细节。';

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

  const MASK_PREF_KEY = 'cx_reader_mask_chapters_v1';
  const MAX_SESSION_PAGES = 80;

  function createDisguisedTitle(index) {
    const base = FAKE_CHAPTER_TITLES[index % FAKE_CHAPTER_TITLES.length];
    const round = Math.floor(index / FAKE_CHAPTER_TITLES.length);
    return round === 0 ? base : `${base} #${round + 1}`;
  }

  function createChatUI(adapter) {
    const mode = adapter.mode || 'reader';

    let isHidden = false;
    let isBossOpen = false;
    let isMaskChapters = loadMaskPref();
    let usesNativeSidebar = false;
    let originalTitle = document.title || 'Reader';
    let originalFavicons = [];
    let pendingUserPrompt = null;
    let pendingDirection = 'next';
    let loadingEl = null;
    let loadingTimeout = null;
    let activeStream = null;
    let chaptersLoaded = false;
    let switchingGuard = null;
    let paginationTx = null; // Strict lock: { direction, beforeSig, timer }
    let lastObservedSig = '';
    let toastTimer = null;

    function showToast(message) {
      let el = document.getElementById('cx-toast');
      if (!el) {
        el = document.createElement('div');
        el.id = 'cx-toast';
        document.body.appendChild(el);
      }
      el.textContent = message;
      el.classList.add('cx-show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        el.classList.remove('cx-show');
      }, 2400);
    }

    function setPagingLockedUI(locked) {
      const prevBtn = document.getElementById('cx-prev-pill');
      const nextBtn = document.getElementById('cx-next-pill');
      if (prevBtn) prevBtn.disabled = locked;
      if (nextBtn) nextBtn.disabled = locked;
    }

    function finishPaginationTx() {
      if (paginationTx && paginationTx.timer) {
        clearTimeout(paginationTx.timer);
      }
      paginationTx = null;
      setPagingLockedUI(false);
    }

    function armPaginationTimeout(tx) {
      if (tx.timer) clearTimeout(tx.timer);
      tx.timer = setTimeout(() => {
        if (paginationTx !== tx) return;
        if (typeof adapter.requestSnapshot === 'function') {
          adapter.requestSnapshot();
        }
        tx.timer = setTimeout(() => {
          if (paginationTx !== tx) return;
          const dir = tx.direction;
          finishPaginationTx();
          hideLoading();
          if (dir === 'prev') {
            setEdgeHint('top', '↑ 已到最前，没有更早内容');
            showToast('没有获取到更早的新页面数据');
          } else {
            setEdgeHint('bottom', '↓ 暂无更多新内容');
            showToast('暂未获取到新页面数据，可能已到末尾');
          }
        }, 350);
      }, 2600);
    }

    function beginPaginationTx(direction, runFlip) {
      // Strictly forbid starting another flip while a previous flip/seek has not finished reconciling
      if (paginationTx) {
        showToast('正在获取并校对数据，请稍候…');
        return false;
      }

      pendingDirection = direction;
      setPagingLockedUI(true);
      setEdgeHint(
        direction === 'prev' ? 'top' : 'bottom',
        direction === 'prev' ? '✦ 正在获取并校对上一段…' : '✦ 正在获取并校对下文…'
      );
      if (direction === 'next') showLoading(false);

      const tx = {
        direction,
        beforeSig: lastObservedSig,
        steps: 0,
        maxSteps: 20,
        timer: null
      };

      paginationTx = tx;
      armPaginationTimeout(tx);
      runFlip();
      return true;
    }

    // Pure in-memory session pages (cleared cleanly on page refresh or chapter switch)
    let savedPages = [];
    let chapters = [];
    let currentChapterTitle = '';

    function loadMaskPref() {
      try {
        const val = localStorage.getItem(MASK_PREF_KEY);
        return val === null ? true : val === '1';
      } catch (_) {
        return true;
      }
    }

    function saveMaskPref(val) {
      try {
        localStorage.setItem(MASK_PREF_KEY, val ? '1' : '0');
      } catch (_) {
        // Ignore storage quota / private mode errors
      }
    }

    function trimSessionPages() {
      if (savedPages.length > MAX_SESSION_PAGES) {
        savedPages = savedPages.slice(savedPages.length - MAX_SESSION_PAGES);
      }
      updateFooterStatus();
    }

    function updateFooterStatus() {
      const status = document.getElementById('cx-footer-page');
      if (!status) return;
      const count = savedPages.length;
      status.textContent = isMaskChapters ? `ctx ${count}p` : `已读 ${count} 页`;
    }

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

    function showLoading(withFallback = false) {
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

      if (withFallback) {
        loadingTimeout = setTimeout(() => {
          if (!loadingEl) return;
          if (typeof adapter.requestSnapshot === 'function') {
            adapter.requestSnapshot();
          }
          setTimeout(() => {
            const feedNow = document.getElementById('cx-chat-feed');
            if (feedNow && feedNow.querySelectorAll('.cx-turn').length === 0) {
              if (savedPages.length > 0) {
                restoreSavedPagesToFeed();
              } else if (loadingEl) {
                loadingEl.innerHTML =
                  '<span class="cx-thought-icon">!</span><span>章节加载较慢，请再点一次左侧章节或按 Alt+D 查看原站。</span>';
              }
              return;
            }
            hideLoading();
          }, 700);
        }, 2800);
      }
    }

    function hideLoading() {
      if (loadingTimeout) {
        clearTimeout(loadingTimeout);
        loadingTimeout = null;
      }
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

    function createCardElement(b) {
      const card = document.createElement('div');
      const isClickable = Boolean(b.href || typeof b.onClick === 'function');
      card.className = 'cx-card' + (isClickable ? ' cx-card-clickable' : '');

      if (b.title || b.meta) {
        const head = document.createElement('div');
        head.className = 'cx-card-head';
        if (b.title) {
          const title = document.createElement('div');
          title.className = 'cx-card-title';
          title.textContent = b.title;
          head.appendChild(title);
        }
        if (b.meta) {
          const meta = document.createElement('div');
          meta.className = 'cx-card-meta';
          meta.textContent = b.meta;
          head.appendChild(meta);
        }
        card.appendChild(head);
      }

      if (b.summary) {
        const summary = document.createElement('div');
        summary.className = 'cx-card-summary';
        summary.textContent = b.summary;
        card.appendChild(summary);
      }

      if (Array.isArray(b.media) && b.media.length > 0) {
        const wrap = document.createElement('div');
        wrap.className = 'cx-card-media-wrap';

        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'cx-media-toggle';
        toggle.textContent = `[附件: ${b.media.length} 项媒体 · 点击展开]`;

        const grid = document.createElement('div');
        grid.className = 'cx-media-grid';
        b.media.forEach((m) => {
          const img = document.createElement('img');
          img.src = m.src;
          img.alt = m.alt || '';
          img.loading = 'lazy';
          grid.appendChild(img);
        });

        toggle.addEventListener('click', (e) => {
          e.stopPropagation();
          const open = grid.classList.toggle('cx-open');
          toggle.textContent = open
            ? `[收起 ${b.media.length} 项媒体]`
            : `[附件: ${b.media.length} 项媒体 · 点击展开]`;
        });

        wrap.append(toggle, grid);
        card.appendChild(wrap);
      }

      if (isClickable) {
        card.addEventListener('click', () => {
          if (typeof b.onClick === 'function') {
            b.onClick();
          } else if (b.href) {
            window.location.href = b.href;
          }
        });
      }

      return card;
    }

    function createTurnElement(pageRecord, animate) {
      const turn = document.createElement('div');
      turn.className = 'cx-turn';
      turn.dataset.sig = pageRecord.sig;
      turn.dataset.pageNum = String(pageRecord.pageNum);

      if (pageRecord.userPrompt) {
        const userWrap = document.createElement('div');
        userWrap.className = 'cx-user-bubble-wrap';
        const bubble = document.createElement('div');
        bubble.className = 'cx-user-bubble';
        bubble.textContent = pageRecord.userPrompt;
        userWrap.appendChild(bubble);
        turn.appendChild(userWrap);
      }

      const assistant = document.createElement('div');
      assistant.className = 'cx-assistant-row';

      const pageBadgeText = pageRecord.pageLabel || `P.${pageRecord.pageNum}`;

      if (pageRecord.userPrompt) {
        const meta = document.createElement('div');
        meta.className = 'cx-assistant-meta';
        const seconds = 2 + (Math.abs(pageRecord.pageNum) % 4);
        meta.innerHTML =
          '<span class="cx-brand-icon">&gt;_</span>' +
          `<span class="cx-thought-bar"><span class="cx-thought-icon">✦</span><span>Thought for ${seconds}s</span></span>`;
        const badge = document.createElement('span');
        badge.className = 'cx-page-tag';
        badge.textContent = pageBadgeText;
        meta.appendChild(badge);
        assistant.appendChild(meta);
      } else {
        const inlineHead = document.createElement('div');
        inlineHead.className = 'cx-turn-head-inline';
        const badge = document.createElement('span');
        badge.className = 'cx-page-tag';
        badge.textContent = pageBadgeText;
        inlineHead.appendChild(badge);
        assistant.appendChild(inlineHead);
      }

      const content = document.createElement('div');
      content.className = 'cx-assistant-content';
      assistant.appendChild(content);
      turn.appendChild(assistant);

      const hasCards = pageRecord.blocks.some((b) => b.type === 'card');
      if (animate && !hasCards) {
        streamBlocks(content, pageRecord.blocks);
      } else {
        pageRecord.blocks.forEach((b) => {
          if (b.type === 'card') {
            content.appendChild(createCardElement(b));
          } else {
            const el = document.createElement(b.type === 'h' ? 'h3' : 'p');
            el.textContent = b.text;
            content.appendChild(el);
          }
        });
      }

      return turn;
    }

    function markCurrentTurn(sig) {
      const feed = document.getElementById('cx-chat-feed');
      if (!feed) return;
      feed.querySelectorAll('.cx-turn.cx-turn-current').forEach((el) => {
        el.classList.remove('cx-turn-current');
      });
      if (!sig) return;
      const current = feed.querySelector(`.cx-turn[data-sig="${CSS.escape(sig)}"]`);
      if (current) current.classList.add('cx-turn-current');
    }

    function handleChapterSelected(chapterTitle, chapterIndex, isAlreadyCurrent, triggerAdapterSelect) {
      if (isAlreadyCurrent && savedPages.length > 0) {
        const scrollArea = document.getElementById('cx-chat-scroll');
        if (scrollArea) scrollArea.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      const prevChapterNorm = normalizeTitle(currentChapterTitle);
      const prevLastSig = savedPages.length > 0 ? savedPages[savedPages.length - 1].sig : '';

      if (chapters.length > 0 && typeof chapterIndex === 'number') {
        chapters = chapters.map((item) => ({
          ...item,
          active: item.index === chapterIndex
        }));
      }
      currentChapterTitle = chapterTitle;
      if (!usesNativeSidebar) renderChapterList();

      if (activeStream) activeStream.cancel();
      finishPaginationTx();
      const feed = document.getElementById('cx-chat-feed');
      if (feed) feed.innerHTML = '';

      savedPages = [];
      lastObservedSig = '';
      pendingDirection = 'next';
      switchingGuard = {
        fromChapter: prevChapterNorm,
        toChapter: normalizeTitle(chapterTitle),
        fromSig: prevLastSig,
        until: Date.now() + 4500
      };

      updateFooterStatus();
      showLoading(true);
      if (triggerAdapterSelect && typeof adapter.selectChapter === 'function') {
        adapter.selectChapter(chapterIndex);
      }
    }

    function renderChapterList() {
      if (usesNativeSidebar) return;
      const list = document.getElementById('cx-history-list');
      if (!list) return;
      list.innerHTML = '';

      const groupTitle = document.createElement('div');
      groupTitle.className = 'cx-history-group';
      groupTitle.textContent = isMaskChapters ? '最近排查会话' : '章节目录';
      list.appendChild(groupTitle);

      // Build display list: real chapters if available, otherwise current chapter / fallback
      const displayChapters =
        chapters.length > 0
          ? chapters
          : [
              {
                index: 0,
                title: currentChapterTitle || '当前阅读章节',
                active: true,
                synthetic: true
              }
            ];

      let activeBtn = null;
      displayChapters.forEach((ch, idx) => {
        const isCurrent = Boolean(ch.active);

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cx-history-item' + (isCurrent ? ' cx-active' : '');
        const label = isMaskChapters ? createDisguisedTitle(idx) : ch.title;
        btn.textContent = label;
        btn.title = label;

        btn.addEventListener('click', () => {
          if (ch.synthetic || typeof adapter.selectChapter !== 'function') return;
          handleChapterSelected(ch.title, ch.index, isCurrent, true);
        });

        list.appendChild(btn);
        if (isCurrent) activeBtn = btn;
      });

      if (activeBtn) {
        activeBtn.scrollIntoView({ block: 'nearest' });
      }
    }

    function normalizeTitle(str) {
      return String(str || '').replace(/\s+/g, '').trim();
    }

    function syncActiveChapter(title) {
      const norm = normalizeTitle(title);
      if (!norm) return;
      currentChapterTitle = title.trim();
      if (chapters.length === 0) {
        renderChapterList();
        return;
      }
      const hasMatch = chapters.some((ch) => normalizeTitle(ch.title) === norm);
      if (hasMatch) {
        chapters = chapters.map((ch) => ({
          ...ch,
          active: normalizeTitle(ch.title) === norm
        }));
      }
      renderChapterList();
    }

    function refreshCurrentChapter() {
      if (typeof adapter.getCurrentChapter !== 'function') return;
      const detected = adapter.getCurrentChapter();
      if (detected && normalizeTitle(detected) !== normalizeTitle(currentChapterTitle)) {
        syncActiveChapter(detected);
      }
    }

    function maybeLoadChapters() {
      if (chaptersLoaded || typeof adapter.getChapters !== 'function') return;
      chaptersLoaded = true;
      Promise.resolve(adapter.getChapters())
        .then((list) => {
          if (Array.isArray(list) && list.length > 0) {
            chapters = list;
            const active = chapters.find((c) => c.active);
            if (active) {
              currentChapterTitle = active.title;
            } else if (currentChapterTitle) {
              syncActiveChapter(currentChapterTitle);
              return;
            }
            renderChapterList();
          } else {
            chaptersLoaded = false;
          }
        })
        .catch(() => {
          chaptersLoaded = false;
        });
    }

    function scrollTurnIntoChat(el, smooth = true) {
      const scrollArea = document.getElementById('cx-chat-scroll');
      if (!scrollArea || !el) return;
      const top = Math.max(0, el.offsetTop - 16);
      scrollArea.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
    }

    function insertTurnSorted(feed, turnEl, pageNum) {
      const existingTurns = Array.from(feed.querySelectorAll('.cx-turn'));
      const insertBeforeEl = existingTurns.find((el) => Number(el.dataset.pageNum) > pageNum);
      if (insertBeforeEl) {
        feed.insertBefore(turnEl, insertBeforeEl);
      } else {
        feed.appendChild(turnEl);
      }
    }

    function syncSavedPagesIntoFeed() {
      const feed = document.getElementById('cx-chat-feed');
      if (!feed) return;
      savedPages.sort((a, b) => a.pageNum - b.pageNum);
      savedPages.forEach((record) => {
        const exists = feed.querySelector(`.cx-turn[data-sig="${CSS.escape(record.sig)}"]`);
        if (!exists) {
          insertTurnSorted(feed, createTurnElement(record, false), record.pageNum);
        }
      });
    }

    function appendBlocks(blocks) {
      const feed = document.getElementById('cx-chat-feed');
      if (!feed || !blocks || blocks.length === 0) return;

      const sig = blocks
        .map((b) => (b.type === 'card' ? `${b.title || ''}|${b.meta || ''}|${b.summary || ''}` : b.text || ''))
        .join('\n')
        .slice(0, 300);

      // Ignore stale redraws of the exact pre-switch page while a chapter switch is in flight
      if (switchingGuard) {
        const now = Date.now();
        const isOldPage = Boolean(switchingGuard.fromSig) && sig === switchingGuard.fromSig;
        if (now < switchingGuard.until && isOldPage) {
          return;
        }
        switchingGuard = null;
      }

      // While waiting for a flip to complete, ignore premature snapshots of the pre-flip page
      if (paginationTx && paginationTx.beforeSig && sig === paginationTx.beforeSig) {
        return;
      }

      lastObservedSig = sig;
      hideLoading();
      refreshCurrentChapter();
      maybeLoadChapters();

      // Reconcile incoming data against existing savedPages before deciding next step
      const existingIdx = savedPages.findIndex((p) => p.sig === sig);
      if (existingIdx !== -1) {
        // Refresh cached record blocks & keep DOM synced without clearing
        savedPages[existingIdx].blocks = blocks;
        syncSavedPagesIntoFeed();
        markCurrentTurn(sig);

        // If inside a pagination transaction, strictly step to the next page AFTER this page has been reconciled
        if (paginationTx) {
          if (paginationTx.steps >= paginationTx.maxSteps) {
            const dir = paginationTx.direction;
            finishPaginationTx();
            hideLoading();
            showToast(dir === 'prev' ? '已达到最大自动跳过步数' : '已达到最大自动跳过步数');
          } else {
            paginationTx.steps += 1;
            paginationTx.beforeSig = sig;
            armPaginationTimeout(paginationTx);
            const dir = paginationTx.direction;
            setTimeout(() => {
              if (!paginationTx) return;
              if (dir === 'prev') adapter.prev();
              else adapter.next();
            }, 120);
          }
          return;
        }

        pendingDirection = 'next';
        pendingUserPrompt = null;
        return;
      }

      const direction = paginationTx ? paginationTx.direction : pendingDirection;
      pendingDirection = 'next';

      let pageNum = 1;
      if (savedPages.length > 0) {
        pageNum =
          direction === 'prev'
            ? savedPages[0].pageNum - 1
            : savedPages[savedPages.length - 1].pageNum + 1;
      }

      const isFirst = savedPages.length === 0;
      const shouldShowBubble =
        isFirst || Boolean(pendingUserPrompt) || Math.abs(pageNum) % 2 === 1;
      const userPrompt = shouldShowBubble
        ? pendingUserPrompt ||
          (isFirst
            ? INITIAL_PROMPT
            : FOLLOWUP_PROMPTS[Math.abs(pageNum) % FOLLOWUP_PROMPTS.length])
        : '';
      pendingUserPrompt = null;

      const nativePageInfo =
        typeof adapter.getPageInfo === 'function' ? String(adapter.getPageInfo() || '').trim() : '';
      const pageLabel = nativePageInfo ? `P.${pageNum} · ${nativePageInfo}` : `P.${pageNum}`;

      const record = {
        pageNum,
        pageLabel,
        sig,
        chapter: currentChapterTitle,
        blocks,
        userPrompt
      };

      if (direction === 'prev') {
        savedPages.unshift(record);
        const turnEl = createTurnElement(record, false);
        insertTurnSorted(feed, turnEl, record.pageNum);
        scrollTurnIntoChat(turnEl, true);
      } else {
        savedPages.push(record);
        const turnEl = createTurnElement(record, true);
        insertTurnSorted(feed, turnEl, record.pageNum);
        if (savedPages.length > 1) {
          scrollTurnIntoChat(turnEl, true);
        }
      }

      markCurrentTurn(sig);
      trimSessionPages();
      finishPaginationTx();
    }

    function restoreSavedPagesToFeed(scrollToTop = false) {
      const feed = document.getElementById('cx-chat-feed');
      if (!feed || savedPages.length === 0) return;

      hideLoading();
      savedPages.forEach((record) => {
        if (record.chapter) currentChapterTitle = record.chapter;
        feed.appendChild(createTurnElement(record, false));
      });
      updateFooterStatus();

      const scrollArea = document.getElementById('cx-chat-scroll');
      if (!scrollArea) return;
      if (scrollToTop) {
        requestAnimationFrame(() => {
          scrollArea.scrollTop = 0;
        });
      } else {
        const lastTurn = feed.lastElementChild;
        if (lastTurn) {
          requestAnimationFrame(() => {
            scrollArea.scrollTop = Math.max(0, lastTurn.offsetTop - 16);
          });
        }
      }
    }

    function requestNextSegment(customPrompt) {
      // In search/feed modes, non-empty composer text executes an in-site search query
      if (customPrompt && typeof adapter.onQuery === 'function') {
        pendingUserPrompt = `检索相关记录：${customPrompt}`;
        showLoading(true);
        adapter.onQuery(customPrompt);
        return;
      }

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
      beginPaginationTx('next', () => adapter.next());
    }

    function requestPrevSegment() {
      if (activeStream) activeStream.finish();
      beginPaginationTx('prev', () => adapter.prev());
    }

    function setEdgeHint(edge, text) {
      const el = document.getElementById(edge === 'top' ? 'cx-edge-top' : 'cx-edge-bottom');
      if (!el) return;
      el.textContent = text;
      clearTimeout(el.__resetTimer);
      el.__resetTimer = setTimeout(() => {
        el.textContent =
          edge === 'top'
            ? '↑ 顶部继续上滚加载上一段'
            : '↓ 底部继续下滚自动生成下文';
      }, 1800);
    }

    function bindEdgeAutoLoad(scrollArea) {
      let topOverscroll = 0;
      let bottomOverscroll = 0;
      let resetTimer = null;
      let cooldownUntil = 0;

      const clearAccum = () => {
        topOverscroll = 0;
        bottomOverscroll = 0;
      };

      scrollArea.addEventListener(
        'wheel',
        (e) => {
          const now = Date.now();
          if (now < cooldownUntil || loadingEl || paginationTx) return;

          clearTimeout(resetTimer);
          resetTimer = setTimeout(clearAccum, 600);

          const atTop = scrollArea.scrollTop <= 4;
          const atBottom =
            scrollArea.scrollTop + scrollArea.clientHeight >= scrollArea.scrollHeight - 12;

          if (atTop && e.deltaY < 0) {
            bottomOverscroll = 0;
            topOverscroll += Math.abs(e.deltaY);
            if (topOverscroll >= 140) {
              clearAccum();
              cooldownUntil = now + 1500;
              requestPrevSegment();
            }
          } else if (atBottom && e.deltaY > 0) {
            topOverscroll = 0;
            bottomOverscroll += e.deltaY;
            if (bottomOverscroll >= 140) {
              clearAccum();
              cooldownUntil = now + 1500;
              if (activeStream) {
                activeStream.finish();
              } else {
                beginPaginationTx('next', () => adapter.next());
              }
            }
          } else {
            clearAccum();
          }
        },
        { passive: true }
      );
    }

    function toggleMaskChapters() {
      isMaskChapters = !isMaskChapters;
      saveMaskPref(isMaskChapters);
      const pill = document.getElementById('cx-mask-pill');
      if (pill) {
        pill.textContent = isMaskChapters ? 'ON' : 'OFF';
        pill.classList.toggle('cx-off', !isMaskChapters);
      }
      if (usesNativeSidebar && typeof adapter.setNativeChapterMask === 'function') {
        adapter.setNativeChapterMask(isMaskChapters);
      } else {
        renderChapterList();
      }
      updateFooterStatus();
    }

    function syncNativeSidebarVisibility() {
      if (usesNativeSidebar && typeof adapter.setNativeChapterVisible === 'function') {
        adapter.setNativeChapterVisible(!isHidden && !isBossOpen);
      }
    }

    function toggleBossOverlay() {
      isBossOpen = !isBossOpen;
      const overlay = document.getElementById('cx-boss-overlay');
      if (overlay) overlay.classList.toggle('cx-open', isBossOpen);
      syncNativeSidebarVisibility();
    }

    function toggleMaskVisibility() {
      isHidden = !isHidden;
      document.documentElement.classList.toggle('cx-mask-hidden', isHidden);
      applyTitleAndFavicon();
      syncNativeSidebarVisibility();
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
      newBtn.title = '清空本地已记录的阅读页并重新开始当前页';
      newBtn.innerHTML = '<span>+ 新建对话</span><span class="cx-kbd">⌘K</span>';
      newBtn.addEventListener('click', () => {
        if (activeStream) activeStream.cancel();
        finishPaginationTx();
        savedPages = [];
        lastObservedSig = '';
        trimSessionPages();
        const feed = document.getElementById('cx-chat-feed');
        if (feed) feed.innerHTML = '';
        pendingDirection = 'next';
        showLoading();
        if (typeof adapter.requestSnapshot === 'function') adapter.requestSnapshot();
      });

      const maskBtn = document.createElement('button');
      maskBtn.type = 'button';
      maskBtn.className = 'cx-mask-toggle-btn';
      maskBtn.title = '切换左侧章节列表显示真实章节名或伪装技术会话标题';
      maskBtn.innerHTML =
        '<span>伪装章节文本</span>' +
        `<span id="cx-mask-pill" class="cx-mask-pill${isMaskChapters ? '' : ' cx-off'}">${isMaskChapters ? 'ON' : 'OFF'}</span>`;
      maskBtn.addEventListener('click', toggleMaskChapters);

      sideTop.append(brand, newBtn, maskBtn);

      const list = document.createElement('div');
      list.id = 'cx-history-list';
      list.className = 'cx-history-list';

      const footer = document.createElement('div');
      footer.className = 'cx-sidebar-footer';
      footer.innerHTML =
        `<span><span class="cx-status-dot"></span>${adapter.id}</span>` +
        `<span id="cx-footer-page"></span>`;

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

      const topHint = document.createElement('div');
      topHint.id = 'cx-edge-top';
      topHint.className = 'cx-edge-hint cx-edge-top';
      topHint.textContent = '↑ 顶部继续上滚加载上一段';
      topHint.addEventListener('click', requestPrevSegment);

      const feed = document.createElement('div');
      feed.id = 'cx-chat-feed';
      feed.className = 'cx-chat-feed';

      const bottomHint = document.createElement('div');
      bottomHint.id = 'cx-edge-bottom';
      bottomHint.className = 'cx-edge-hint cx-edge-bottom';
      bottomHint.textContent = '↓ 底部继续下滚自动生成下文';
      bottomHint.addEventListener('click', () => requestNextSegment());

      scrollArea.append(topHint, feed, bottomHint);
      bindEdgeAutoLoad(scrollArea);

      // Composer
      const composerWrap = document.createElement('div');
      composerWrap.className = 'cx-composer-wrap';

      const tools = document.createElement('div');
      tools.className = 'cx-composer-tools';

      const prevPill = document.createElement('button');
      prevPill.id = 'cx-prev-pill';
      prevPill.type = 'button';
      prevPill.className = 'cx-action-pill';
      prevPill.textContent = '↑ 上一段';
      prevPill.addEventListener('click', requestPrevSegment);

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
      input.placeholder =
        mode === 'search'
          ? '输入书名或关键词按 Enter 搜索…'
          : mode === 'feed'
            ? '输入关键词搜贴，或直接按 Enter 加载更多…'
            : '向 Codex 追问细节…（按 Enter 继续向下生成）';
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

    function clearCurrentFeed() {
      if (activeStream) activeStream.cancel();
      finishPaginationTx();
      savedPages = [];
      const feed = document.getElementById('cx-chat-feed');
      if (feed) feed.innerHTML = '';
      updateFooterStatus();
    }

    function mount() {
      captureOriginalFavicons();
      document.documentElement.classList.add('cx-app-open');
      if (mode === 'reader') {
        document.documentElement.classList.add('cx-lock-scroll');
      }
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

      const initialChapter =
        typeof adapter.getCurrentChapter === 'function' ? adapter.getCurrentChapter() : '';
      if (initialChapter) {
        currentChapterTitle = initialChapter;
      }

      if (typeof adapter.mountNativeChapterSidebar === 'function') {
        usesNativeSidebar = Boolean(
          adapter.mountNativeChapterSidebar({
            slotEl: document.getElementById('cx-history-list'),
            isMasked: isMaskChapters,
            getDisguisedTitle: createDisguisedTitle,
            onChapterWillChange: (title, idx, isCurrent) => {
              handleChapterSelected(title, idx, isCurrent, false);
            }
          })
        );
      }

      if (!usesNativeSidebar) {
        renderChapterList();
      }
      updateFooterStatus();
      showLoading();
    }

    return { mount, appendBlocks, setTheme, clearCurrentFeed };
  }

  window.__CX_CHAT_UI__ = { createChatUI };
})();
