import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { createDisguisedTitle } from '../config/disguise';
import {
  buildUserPrompt,
  computeBlocksSignature,
  computeNextPageNum,
  normalizeTitle,
  trimPages
} from '../core/pagination';
import {
  DEFAULT_SETTINGS,
  isShellEnabled,
  loadLocalMaskPref,
  loadSettings,
  normalizeSettings,
  observeSettings,
  resolveTheme,
  saveSettings
} from '../core/storage';
import { TitleMaskController } from '../core/title-mask';
import type {
  ChapterItem,
  ContentBlock,
  PageDirection,
  PageRecord,
  ReaderSettings,
  SourceAdapter
} from '../types/adapter';
import { BossOverlay } from './components/BossOverlay';
import { Composer } from './components/Composer';
import { Header } from './components/Header';
import { MessageTurn } from './components/MessageTurn';
import { Sidebar } from './components/Sidebar';
import { Toast } from './components/Toast';
import type { TypewriterController } from './hooks/useTypewriter';

interface PaginationTx {
  direction: PageDirection;
  beforeSig: string;
  steps: number;
  maxSteps: number;
  timer: ReturnType<typeof setTimeout> | null;
}

interface SwitchingGuard {
  fromSig: string;
  until: number;
}

export interface ReaderAppProps {
  adapter: SourceAdapter;
}

const DEFAULT_TOP_HINT = '↑ 加载更早上下文';
const DEFAULT_BOTTOM_HINT = '↓ 继续输出';

function isEditableTarget(target: Element | null): boolean {
  if (!target) return false;
  return (
    (target instanceof HTMLElement && target.isContentEditable) ||
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    !!target.closest('[contenteditable="true"]')
  );
}

const INTERACTIVE_CONTROL_SELECTOR =
  'button, a[href], input, select, textarea, summary, [role="button"], [role="link"], [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

function isInteractiveTarget(target: Element | null): boolean {
  if (!target) return false;
  return Boolean(target.closest(INTERACTIVE_CONTROL_SELECTOR));
}

function estimateContextTokens(pages: readonly PageRecord[], adapter: SourceAdapter): number {
  let chars = 0;
  for (const page of pages) {
    chars += page.userPrompt.length;
    for (const block of page.blocks) {
      if (block.type === 'card') {
        chars +=
          (block.title?.length ?? 0) + (block.summary?.length ?? 0) + (block.meta?.length ?? 0);
      } else if (block.type === 'code') {
        chars += block.code.length;
      } else if (block.type === 'list') {
        chars += block.items.join('').length;
      } else {
        chars += block.text.length;
      }
    }
  }
  const localEstimate = Math.ceil(chars / 4) + pages.length * 120;
  const pageInfo = String(adapter.getPageInfo?.() || '');
  const progressMatch = pageInfo.match(/(\d+)\s*\/\s*(\d+)/);
  if (progressMatch) {
    const current = Number(progressMatch[1]);
    const total = Number(progressMatch[2]);
    if (Number.isFinite(current) && Number.isFinite(total) && total > 0) {
      const ratio = Math.max(0, Math.min(1, current / total));
      return Math.round(localEstimate * (0.5 + 0.5 * ratio));
    }
  }
  return localEstimate;
}

export function ReaderApp({ adapter }: ReaderAppProps) {
  const mode = adapter.mode || 'reader';

  const [pages, setPages] = useState<PageRecord[]>([]);
  const [currentSig, setCurrentSig] = useState('');
  const [chapters, setChapters] = useState<ChapterItem[]>([]);
  const [currentChapterTitle, setCurrentChapterTitle] = useState('');
  const [usesNativeSidebar, setUsesNativeSidebar] = useState(false);

  const [settings, setSettings] = useState<ReaderSettings>(() =>
    normalizeSettings({ ...DEFAULT_SETTINGS, maskChapters: loadLocalMaskPref() })
  );
  const isMaskChapters = settings.maskChapters;
  const charsPerFrame = settings.typewriterCharsPerFrame;
  const contextTokens = useMemo(() => estimateContextTokens(pages, adapter), [pages, adapter]);
  const [isHidden, setIsHidden] = useState(false);
  const [isBossOpen, setIsBossOpen] = useState(false);
  const [pagingLocked, setPagingLocked] = useState(false);

  const [loadingText, setLoadingText] = useState<string | null>(
    'Thinking & generating next section…'
  );
  const [topHint, setTopHint] = useState(DEFAULT_TOP_HINT);
  const [bottomHint, setBottomHint] = useState(DEFAULT_BOTTOM_HINT);
  const [toast, setToast] = useState<{ message: string; visible: boolean }>({
    message: '',
    visible: false
  });

  // Mutable refs for event callbacks / timers without stale closures
  const pagesRef = useRef<PageRecord[]>([]);
  pagesRef.current = pages;
  const chaptersRef = useRef<ChapterItem[]>([]);
  chaptersRef.current = chapters;
  const currentChapterRef = useRef('');
  currentChapterRef.current = currentChapterTitle;
  const usesNativeRef = useRef(false);
  usesNativeRef.current = usesNativeSidebar;
  const shellVisibleRef = useRef(true);
  const isBossRef = useRef(false);
  isBossRef.current = isBossOpen;
  const loadingRef = useRef<string | null>(loadingText);
  loadingRef.current = loadingText;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const siteThemeRef = useRef<'light' | 'dark'>('dark');

  const historySlotRef = useRef<HTMLDivElement>(null);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const feedRef = useRef<HTMLDivElement>(null);

  const titleMaskRef = useRef<TitleMaskController | null>(null);
  const paginationTxRef = useRef<PaginationTx | null>(null);
  const switchingGuardRef = useRef<SwitchingGuard | null>(null);
  const lastObservedSigRef = useRef('');
  const pendingDirectionRef = useRef<PageDirection>('next');
  const pendingUserPromptRef = useRef<string | null>(null);
  const chaptersLoadedRef = useRef(false);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const topHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bottomHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const streamControllersRef = useRef<Map<string, TypewriterController>>(new Map());

  const showToast = useCallback((message: string) => {
    setToast({ message, visible: true });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToast((prev) => ({ ...prev, visible: false }));
    }, 2400);
  }, []);

  const flashEdgeHint = useCallback((edge: 'top' | 'bottom', text: string) => {
    if (edge === 'top') {
      setTopHint(text);
      if (topHintTimerRef.current) clearTimeout(topHintTimerRef.current);
      topHintTimerRef.current = setTimeout(() => setTopHint(DEFAULT_TOP_HINT), 1800);
    } else {
      setBottomHint(text);
      if (bottomHintTimerRef.current) clearTimeout(bottomHintTimerRef.current);
      bottomHintTimerRef.current = setTimeout(() => setBottomHint(DEFAULT_BOTTOM_HINT), 1800);
    }
  }, []);

  const hideLoading = useCallback(() => {
    if (loadingTimerRef.current) {
      clearTimeout(loadingTimerRef.current);
      loadingTimerRef.current = null;
    }
    setLoadingText(null);
  }, []);

  const showLoading = useCallback(
    (withFallback = false) => {
      if (loadingTimerRef.current) clearTimeout(loadingTimerRef.current);
      setLoadingText('Thinking & generating next section…');

      requestAnimationFrame(() => {
        const el = scrollAreaRef.current;
        if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      });

      if (withFallback) {
        loadingTimerRef.current = setTimeout(() => {
          adapter.requestSnapshot?.();
          loadingTimerRef.current = setTimeout(() => {
            if (pagesRef.current.length === 0) {
              setLoadingText('上下文加载较慢，请重试或按 Alt+D 查看原始页面。');
            } else {
              hideLoading();
            }
          }, 700);
        }, 2800);
      }
    },
    [adapter, hideLoading]
  );

  const finishAllStreams = useCallback((): boolean => {
    let finishedAny = false;
    for (const ctrl of streamControllersRef.current.values()) {
      if (ctrl.isStreaming()) {
        ctrl.finish();
        finishedAny = true;
      }
    }
    return finishedAny;
  }, []);

  const hasActiveStream = useCallback((): boolean => {
    for (const ctrl of streamControllersRef.current.values()) {
      if (ctrl.isStreaming()) return true;
    }
    return false;
  }, []);

  const registerStream = useCallback((sig: string, ctrl: TypewriterController | null) => {
    if (ctrl) {
      streamControllersRef.current.set(sig, ctrl);
    } else {
      streamControllersRef.current.delete(sig);
    }
  }, []);

  const finishPaginationTx = useCallback(() => {
    const tx = paginationTxRef.current;
    if (tx?.timer) clearTimeout(tx.timer);
    paginationTxRef.current = null;
    setPagingLocked(false);
  }, []);

  const armPaginationTimeout = useCallback(
    (tx: PaginationTx) => {
      if (tx.timer) clearTimeout(tx.timer);
      tx.timer = setTimeout(() => {
        if (paginationTxRef.current !== tx) return;
        adapter.requestSnapshot?.();
        tx.timer = setTimeout(() => {
          if (paginationTxRef.current !== tx) return;
          const dir = tx.direction;
          finishPaginationTx();
          hideLoading();
          if (dir === 'prev') {
            flashEdgeHint('top', '↑ 已到上下文起点');
            showToast('没有更早的上下文可加载');
          } else {
            flashEdgeHint('bottom', '↓ 已到本次输出末尾');
            showToast('没有更多可继续输出的内容');
          }
        }, 350);
      }, 2600);
    },
    [adapter, finishPaginationTx, flashEdgeHint, hideLoading, showToast]
  );

  const beginPaginationTx = useCallback(
    (direction: PageDirection, runFlip: () => void): boolean => {
      if (paginationTxRef.current) {
        showToast('正在同步上下文，请稍候…');
        return false;
      }

      pendingDirectionRef.current = direction;
      setPagingLocked(true);
      flashEdgeHint(
        direction === 'prev' ? 'top' : 'bottom',
        direction === 'prev' ? '✦ 正在加载更早上下文…' : '✦ 正在继续输出…'
      );
      if (direction === 'next') showLoading(false);

      const tx: PaginationTx = {
        direction,
        beforeSig: lastObservedSigRef.current,
        steps: 0,
        maxSteps: 20,
        timer: null
      };
      paginationTxRef.current = tx;
      armPaginationTimeout(tx);
      runFlip();
      return true;
    },
    [armPaginationTimeout, flashEdgeHint, showLoading, showToast]
  );

  const syncNativeSidebarVisibility = useCallback(
    (hidden: boolean, bossOpen: boolean) => {
      if (usesNativeRef.current) {
        adapter.setNativeChapterVisible?.(
          !hidden && !bossOpen && !settingsRef.current.sidebarCollapsed
        );
      }
    },
    [adapter]
  );

  const scrollTurnIntoView = useCallback((sig: string) => {
    requestAnimationFrame(() => {
      const scrollArea = scrollAreaRef.current;
      const feed = feedRef.current;
      if (!scrollArea || !feed) return;
      const target = Array.from(feed.querySelectorAll<HTMLElement>('.cx-turn')).find(
        (el) => el.dataset.sig === sig
      );
      if (target) {
        scrollArea.scrollTo({ top: Math.max(0, target.offsetTop - 16), behavior: 'smooth' });
      }
    });
  }, []);

  const syncActiveChapter = useCallback((title: string) => {
    const norm = normalizeTitle(title);
    if (!norm) return;
    setCurrentChapterTitle(title.trim());
    setChapters((prev) => {
      if (prev.length === 0) return prev;
      const hasMatch = prev.some((ch) => normalizeTitle(ch.title) === norm);
      if (!hasMatch) return prev;
      return prev.map((ch) => ({
        ...ch,
        active: normalizeTitle(ch.title) === norm
      }));
    });
  }, []);

  const refreshCurrentChapter = useCallback(() => {
    if (typeof adapter.getCurrentChapter !== 'function') return;
    const detected = adapter.getCurrentChapter();
    if (detected && normalizeTitle(detected) !== normalizeTitle(currentChapterRef.current)) {
      syncActiveChapter(detected);
    }
  }, [adapter, syncActiveChapter]);

  const maybeLoadChapters = useCallback(() => {
    if (chaptersLoadedRef.current || typeof adapter.getChapters !== 'function') return;
    chaptersLoadedRef.current = true;
    Promise.resolve(adapter.getChapters())
      .then((list) => {
        if (Array.isArray(list) && list.length > 0) {
          setChapters(list);
          const active = list.find((c) => c.active);
          if (active) {
            setCurrentChapterTitle(active.title);
          } else if (currentChapterRef.current) {
            syncActiveChapter(currentChapterRef.current);
          }
        } else {
          chaptersLoadedRef.current = false;
        }
      })
      .catch(() => {
        chaptersLoadedRef.current = false;
      });
  }, [adapter, syncActiveChapter]);

  const handleChapterSelected = useCallback(
    (
      chapterTitle: string,
      chapterIndex: number,
      isAlreadyCurrent: boolean,
      triggerAdapterSelect: boolean
    ) => {
      if (isAlreadyCurrent && pagesRef.current.length > 0) {
        scrollAreaRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      const prevLastSig =
        pagesRef.current.length > 0 ? pagesRef.current[pagesRef.current.length - 1].sig : '';

      if (chaptersRef.current.length > 0) {
        setChapters((prev) =>
          prev.map((item) => ({ ...item, active: item.index === chapterIndex }))
        );
      }
      setCurrentChapterTitle(chapterTitle);

      finishAllStreams();
      finishPaginationTx();
      setPages([]);
      pagesRef.current = [];
      setCurrentSig('');
      lastObservedSigRef.current = '';
      pendingDirectionRef.current = 'next';
      switchingGuardRef.current = {
        fromSig: prevLastSig,
        until: Date.now() + 4500
      };

      showLoading(true);
      if (triggerAdapterSelect) {
        adapter.selectChapter?.(chapterIndex);
      }
    },
    [adapter, finishAllStreams, finishPaginationTx, showLoading]
  );

  const appendBlocks = useCallback(
    (blocks: ContentBlock[]) => {
      if (!blocks || blocks.length === 0) return;

      const sig = computeBlocksSignature(blocks);

      const guard = switchingGuardRef.current;
      if (guard) {
        if (Date.now() < guard.until && guard.fromSig && sig === guard.fromSig) {
          return;
        }
        switchingGuardRef.current = null;
      }

      const activeTx = paginationTxRef.current;
      if (activeTx?.beforeSig && sig === activeTx.beforeSig) {
        return;
      }

      lastObservedSigRef.current = sig;
      hideLoading();
      refreshCurrentChapter();
      maybeLoadChapters();

      const existingIdx = pagesRef.current.findIndex((p) => p.sig === sig);
      if (existingIdx !== -1) {
        setPages((prev) =>
          prev.map((item, idx) => (idx === existingIdx ? { ...item, blocks } : item))
        );
        setCurrentSig(sig);

        if (activeTx) {
          if (activeTx.steps >= activeTx.maxSteps) {
            finishPaginationTx();
            hideLoading();
            showToast('已达到最大上下文回溯步数');
          } else {
            activeTx.steps += 1;
            activeTx.beforeSig = sig;
            armPaginationTimeout(activeTx);
            const dir = activeTx.direction;
            setTimeout(() => {
              if (!paginationTxRef.current) return;
              if (dir === 'prev') adapter.prev();
              else adapter.next();
            }, 120);
          }
          return;
        }

        pendingDirectionRef.current = 'next';
        pendingUserPromptRef.current = null;
        return;
      }

      const direction: PageDirection = activeTx ? activeTx.direction : pendingDirectionRef.current;
      pendingDirectionRef.current = 'next';

      const existing = pagesRef.current;
      const pageNum = computeNextPageNum(existing, direction);
      const isFirst = existing.length === 0;
      const userPrompt = buildUserPrompt(isFirst, pageNum, pendingUserPromptRef.current);
      pendingUserPromptRef.current = null;

      const nativePageInfo = String(adapter.getPageInfo?.() || '').trim();
      const pageLabel = nativePageInfo ? `ctx #${pageNum} · ${nativePageInfo}` : `ctx #${pageNum}`;

      const record: PageRecord = {
        pageNum,
        pageLabel,
        sig,
        chapter: currentChapterRef.current,
        blocks,
        userPrompt,
        animate: direction === 'next'
      };

      const nextList = trimPages(
        direction === 'prev' ? [record, ...existing] : [...existing, record]
      );
      nextList.sort((a, b) => a.pageNum - b.pageNum);

      setPages(nextList);
      setCurrentSig(sig);
      finishPaginationTx();

      if (direction === 'prev' || nextList.length > 1) {
        scrollTurnIntoView(sig);
      }
    },
    [
      adapter,
      armPaginationTimeout,
      finishPaginationTx,
      hideLoading,
      maybeLoadChapters,
      refreshCurrentChapter,
      scrollTurnIntoView,
      showToast
    ]
  );

  const requestNextSegment = useCallback(
    (customPrompt?: string) => {
      if (customPrompt && typeof adapter.onQuery === 'function') {
        pendingUserPromptRef.current = `关联检索：${customPrompt}`;
        showLoading(true);
        adapter.onQuery(customPrompt);
        return;
      }

      if (finishAllStreams()) {
        return;
      }

      const scrollArea = scrollAreaRef.current;
      if (!customPrompt && scrollArea) {
        const remaining =
          scrollArea.scrollHeight - (scrollArea.scrollTop + scrollArea.clientHeight);
        if (remaining > 120) {
          scrollArea.scrollBy({
            top: Math.max(240, Math.round(scrollArea.clientHeight * 0.72)),
            behavior: 'smooth'
          });
          return;
        }
      }

      if (customPrompt) pendingUserPromptRef.current = customPrompt;
      beginPaginationTx('next', () => adapter.next());
    },
    [adapter, beginPaginationTx, finishAllStreams, showLoading]
  );

  const requestPrevSegment = useCallback(() => {
    finishAllStreams();
    beginPaginationTx('prev', () => adapter.prev());
  }, [adapter, beginPaginationTx, finishAllStreams]);

  const handleNewChat = useCallback(() => {
    finishAllStreams();
    finishPaginationTx();
    setPages([]);
    pagesRef.current = [];
    setCurrentSig('');
    lastObservedSigRef.current = '';
    pendingDirectionRef.current = 'next';
    showLoading(false);
    adapter.requestSnapshot?.();
  }, [adapter, finishAllStreams, finishPaginationTx, showLoading]);

  const updateSettings = useCallback((patch: Partial<ReaderSettings>) => {
    setSettings((prev) => normalizeSettings({ ...prev, ...patch }, prev));
    void saveSettings(patch);
  }, []);

  const handleToggleMask = useCallback(() => {
    updateSettings({ maskChapters: !settingsRef.current.maskChapters });
  }, [updateSettings]);

  const handleToggleBoss = useCallback(() => {
    setIsBossOpen((prev) => {
      const next = !prev;
      syncNativeSidebarVisibility(!shellVisibleRef.current, next);
      return next;
    });
  }, [syncNativeSidebarVisibility]);

  const handleToggleSidebar = useCallback(() => {
    updateSettings({ sidebarCollapsed: !settingsRef.current.sidebarCollapsed });
  }, [updateSettings]);

  const handleToggleRaw = useCallback(() => {
    setIsHidden((prev) => !prev);
  }, []);

  const scrollFeedStep = useCallback(
    (direction: 'up' | 'down') => {
      const scrollArea = scrollAreaRef.current;
      if (!scrollArea) {
        if (direction === 'down' && !hasActiveStream()) requestNextSegment();
        return;
      }

      const atBottom =
        scrollArea.scrollTop + scrollArea.clientHeight >= scrollArea.scrollHeight - 12;
      if (direction === 'down' && atBottom) {
        if (!hasActiveStream()) requestNextSegment();
        return;
      }

      const step = Math.max(120, Math.round(scrollArea.clientHeight * 0.45));
      scrollArea.scrollBy({
        top: direction === 'down' ? step : -step,
        behavior: 'smooth'
      });
    },
    [hasActiveStream, requestNextSegment]
  );

  const switchChapter = useCallback(
    (delta: number): boolean => {
      const list = chaptersRef.current.filter((ch) => !ch.synthetic);
      if (list.length === 0) return false;

      const currentNorm = normalizeTitle(currentChapterRef.current);
      let activeIdx = list.findIndex((ch) => normalizeTitle(ch.title) === currentNorm);
      if (activeIdx === -1) activeIdx = list.findIndex((ch) => ch.active);
      const nextIdx = activeIdx === -1 ? (delta > 0 ? 0 : list.length - 1) : activeIdx + delta;
      if (nextIdx < 0 || nextIdx >= list.length) {
        showToast(delta > 0 ? '已是最后一章' : '已是第一章');
        return true;
      }

      const target = list[nextIdx];
      handleChapterSelected(target.title, target.index, false, true);
      return true;
    },
    [handleChapterSelected, showToast]
  );

  // Mount lifecycle: host classes, title/favicon spoofing, theme, native sidebar, adapter start, settings sync
  useEffect(() => {
    document.documentElement.classList.add('cx-app-open');
    if (mode === 'reader') {
      document.documentElement.classList.add('cx-lock-scroll');
    }

    const titleMask = new TitleMaskController();
    titleMaskRef.current = titleMask;
    titleMask.start();

    const applySiteTheme = (theme: 'light' | 'dark') => {
      siteThemeRef.current = theme;
      document.documentElement.classList.toggle(
        'cx-theme-light',
        resolveTheme(settingsRef.current, theme) === 'light'
      );
    };
    if (adapter.getTheme) applySiteTheme(adapter.getTheme());
    adapter.observeTheme?.(applySiteTheme);

    const initialChapter = adapter.getCurrentChapter?.() || '';
    if (initialChapter) setCurrentChapterTitle(initialChapter);

    const mountedNative = Boolean(
      adapter.mountNativeChapterSidebar?.({
        slotEl: historySlotRef.current,
        isMasked: loadLocalMaskPref(),
        getDisguisedTitle: createDisguisedTitle,
        onChapterWillChange: (title, idx, isCurrent) => {
          handleChapterSelected(title, idx, isCurrent, false);
        }
      })
    );
    setUsesNativeSidebar(mountedNative);

    // Sync persisted extension settings (including changes from Popup)
    void loadSettings().then(setSettings);

    const stopObserveSettings = observeSettings(setSettings);

    const clearCurrentFeed = () => {
      finishAllStreams();
      finishPaginationTx();
      setPages([]);
      pagesRef.current = [];
      setCurrentSig('');
    };

    adapter.start(appendBlocks, { clearFeed: clearCurrentFeed });

    return () => {
      stopObserveSettings();
      titleMask.dispose();
      finishPaginationTx();
    };
  }, [adapter, appendBlocks, finishAllStreams, finishPaginationTx, handleChapterSelected, mode]);

  // Layout tokens + theme override + sidebar collapse react to settings changes
  const { fontSizePx, lineHeight, chatWidthPx, sidebarCollapsed } = settings;
  const effectiveTheme = resolveTheme(settings, siteThemeRef.current);
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--cx-font-size', `${fontSizePx}px`);
    root.style.setProperty('--cx-line-height', String(lineHeight));
    root.style.setProperty('--cx-chat-width', `${chatWidthPx}px`);
    root.classList.toggle('cx-sidebar-collapsed', sidebarCollapsed);
    root.classList.toggle('cx-theme-light', effectiveTheme === 'light');
  }, [chatWidthPx, effectiveTheme, fontSizePx, lineHeight, sidebarCollapsed]);

  const shellVisible = isShellEnabled(settings, adapter.id) && !isHidden;
  shellVisibleRef.current = shellVisible;

  // Per-site disable and the raw toggle share the same hidden state, restoring host title/scroll
  useEffect(() => {
    const hide = !shellVisible;
    document.documentElement.classList.toggle('cx-mask-hidden', hide);
    titleMaskRef.current?.setHidden(hide);
    if (usesNativeSidebar) {
      adapter.setNativeChapterVisible?.(!hide && !isBossRef.current && !settings.sidebarCollapsed);
    }
  }, [adapter, settings.sidebarCollapsed, shellVisible, usesNativeSidebar]);

  useEffect(() => {
    if (shellVisible) adapter.setNativeChapterMask?.(settings.maskChapters);
  }, [adapter, settings.maskChapters, shellVisible]);

  // Global shortcuts: Alt+Q (Boss Key), Alt+D (Raw page toggle), Cmd/Ctrl+K (New chat), double Esc (Boss Key)
  // Reader-only shortcuts: J/K/Arrows scroll, Space finishes stream or scrolls, [ / ] switch chapters.
  useEffect(() => {
    let lastEscAt = 0;
    const DOUBLE_ESC_WINDOW_MS = 400;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      const editableTarget = isEditableTarget(target);
      const interactiveTarget = isInteractiveTarget(target);

      if (e.key === 'Escape' || e.code === 'Escape') {
        // Held-key repeats must not count as additional physical presses.
        if (e.isComposing || e.repeat) return;
        const now = Date.now();
        if (isBossRef.current) {
          lastEscAt = 0;
          e.preventDefault();
          handleToggleBoss();
          return;
        }
        if (now - lastEscAt <= DOUBLE_ESC_WINDOW_MS) {
          lastEscAt = 0;
          e.preventDefault();
          e.stopPropagation();
          handleToggleBoss();
          return;
        }
        lastEscAt = now;
        return;
      }

      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.code === 'KeyK' &&
        shellVisibleRef.current &&
        !editableTarget
      ) {
        e.preventDefault();
        handleNewChat();
        return;
      }

      if (
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.isComposing &&
        shellVisibleRef.current &&
        !isBossRef.current &&
        !editableTarget &&
        !interactiveTarget
      ) {
        let handled = false;
        if (!e.shiftKey && (e.code === 'KeyJ' || e.code === 'ArrowDown')) {
          scrollFeedStep('down');
          handled = true;
        } else if (!e.shiftKey && (e.code === 'KeyK' || e.code === 'ArrowUp')) {
          scrollFeedStep('up');
          handled = true;
        } else if (e.code === 'Space') {
          if (e.shiftKey) {
            scrollFeedStep('up');
          } else if (!finishAllStreams()) {
            scrollFeedStep('down');
          }
          handled = true;
        } else if (!e.shiftKey && e.code === 'BracketLeft') {
          handled = switchChapter(-1);
        } else if (!e.shiftKey && e.code === 'BracketRight') {
          handled = switchChapter(1);
        }

        if (handled) {
          e.preventDefault();
          return;
        }
      }

      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.code === 'KeyQ') {
        e.preventDefault();
        e.stopPropagation();
        handleToggleBoss();
      } else if (e.code === 'KeyD') {
        e.preventDefault();
        e.stopPropagation();
        handleToggleRaw();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    finishAllStreams,
    handleNewChat,
    handleToggleBoss,
    handleToggleRaw,
    scrollFeedStep,
    switchChapter
  ]);

  // Optional Boss Key auto-open when the tab loses focus or the page is hidden.
  useEffect(() => {
    if (!settings.autoBossOnBlur) return;

    let lastTriggerAt = 0;
    const triggerAutoBoss = () => {
      if (isBossRef.current || !shellVisibleRef.current) return;
      // blur + visibilitychange can fire back to back; debounce so they act as one.
      const now = Date.now();
      if (now - lastTriggerAt < 600) return;
      lastTriggerAt = now;
      handleToggleBoss();
    };

    const onBlur = () => triggerAutoBoss();
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') triggerAutoBoss();
    };
    // A new focus cycle starts a new departure, so clear the previous dedupe window.
    const onFocus = () => {
      lastTriggerAt = 0;
    };

    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [handleToggleBoss, settings.autoBossOnBlur]);

  // Edge overscroll auto-load
  useEffect(() => {
    const scrollArea = scrollAreaRef.current;
    if (!scrollArea) return;

    let topOverscroll = 0;
    let bottomOverscroll = 0;
    let resetTimer: ReturnType<typeof setTimeout> | null = null;
    let cooldownUntil = 0;

    const clearAccum = () => {
      topOverscroll = 0;
      bottomOverscroll = 0;
    };

    const onWheel = (e: WheelEvent) => {
      const now = Date.now();
      if (now < cooldownUntil || loadingRef.current || paginationTxRef.current) return;

      if (resetTimer) clearTimeout(resetTimer);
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
          if (!finishAllStreams()) {
            beginPaginationTx('next', () => adapter.next());
          }
        }
      } else {
        clearAccum();
      }
    };

    scrollArea.addEventListener('wheel', onWheel, { passive: true });
    return () => {
      scrollArea.removeEventListener('wheel', onWheel);
      if (resetTimer) clearTimeout(resetTimer);
    };
  }, [adapter, beginPaginationTx, finishAllStreams, requestPrevSegment]);

  return (
    <>
      <div id="cx-app">
        <Sidebar
          pageCount={pages.length}
          contextTokens={contextTokens}
          isMaskChapters={isMaskChapters}
          usesNativeSidebar={usesNativeSidebar}
          chapters={chapters}
          currentChapterTitle={currentChapterTitle}
          historySlotRef={historySlotRef}
          onNewChat={handleNewChat}
          onToggleMask={handleToggleMask}
          onSelectChapter={(title, idx, isCurrent) =>
            handleChapterSelected(title, idx, isCurrent, true)
          }
        />

        <div class="cx-main">
          <Header
            sidebarCollapsed={sidebarCollapsed}
            onToggleSidebar={handleToggleSidebar}
            onToggleBoss={handleToggleBoss}
            onToggleRaw={handleToggleRaw}
          />

          <div id="cx-chat-scroll" class="cx-chat-scroll" ref={scrollAreaRef}>
            <button
              id="cx-edge-top"
              type="button"
              class="cx-edge-hint cx-edge-top"
              onClick={requestPrevSegment}
            >
              {topHint}
            </button>

            <div id="cx-chat-feed" class="cx-chat-feed" ref={feedRef}>
              {pages.map((record) => (
                <MessageTurn
                  key={record.sig}
                  record={record}
                  isCurrent={record.sig === currentSig}
                  charsPerFrame={charsPerFrame}
                  onRegisterStream={registerStream}
                  onNotify={showToast}
                />
              ))}

              {loadingText && (
                <div class="cx-loading-line">
                  <span class="cx-thought-icon">✦</span>
                  <span>{loadingText}</span>
                </div>
              )}
            </div>

            <button
              id="cx-edge-bottom"
              type="button"
              class="cx-edge-hint cx-edge-bottom"
              onClick={() => requestNextSegment()}
            >
              {bottomHint}
            </button>
          </div>

          <Composer
            mode={mode}
            pagingLocked={pagingLocked}
            onPrev={requestPrevSegment}
            onNext={requestNextSegment}
          />
        </div>
      </div>

      <BossOverlay open={isBossOpen} onClose={handleToggleBoss} />
      <Toast message={toast.message} visible={toast.visible} />
    </>
  );
}
