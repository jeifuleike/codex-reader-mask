import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { createDisguisedTitle } from '../config/disguise';
import {
  buildUserPrompt,
  computeBlocksSignature,
  computeNextPageNum,
  normalizeTitle,
  trimPages,
  upsertPageBySlot
} from '../core/pagination';
import {
  DEFAULT_SETTINGS,
  SETTINGS_LIMITS,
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
import { CommandPalette, type CommandPaletteItem } from './components/CommandPalette';
import { Composer } from './components/Composer';
import { ImageShieldContext } from './components/ContentCard';
import { Header } from './components/Header';
import { MessageTurn } from './components/MessageTurn';
import { Sidebar } from './components/Sidebar';
import { Toast } from './components/Toast';
import type { TypewriterController } from './hooks/useTypewriter';

interface InlineNotice {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

interface PaginationTx {
  direction: PageDirection;
  beforeSig: string;
  targetPageNum: number | null;
  timer: ReturnType<typeof setTimeout> | null;
}

interface SwitchingGuard {
  fromSig: string;
  until: number;
}

export interface ReaderAppProps {
  adapter: SourceAdapter;
  onAttachClick?: () => void;
  emptyState?: ComponentChildren;
  extraPaletteItems?: readonly CommandPaletteItem[];
}

const WIDTH_CYCLE = [660, 780, 920] as const;
const WIDTH_CYCLE_LABELS: Record<number, string> = {
  660: '紧凑 (660px)',
  780: '标准 (780px)',
  920: '宽屏 (920px)'
};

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

function normalizeBlocksText(blocks: readonly ContentBlock[]): string {
  return blocks
    .map((b) => {
      if (b.type === 'card') return `${b.title}|${b.summary || ''}`;
      if (b.type === 'code') return b.code;
      if (b.type === 'list') return b.items.join('');
      if (b.type === 'table') {
        return `${b.headers.join('')}${b.rows.map((r) => r.join('')).join('')}`;
      }
      return b.text;
    })
    .join('')
    .replace(/\s+/g, '');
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
      } else if (block.type === 'table') {
        chars +=
          block.headers.join('').length +
          block.rows.reduce((sum, row) => sum + row.join('').length, 0);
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

export function ReaderApp({
  adapter,
  onAttachClick,
  emptyState,
  extraPaletteItems
}: ReaderAppProps) {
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
  const [isBossPeeking, setIsBossPeeking] = useState(false);
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const [pagingLocked, setPagingLocked] = useState(false);
  const [isChapterSwitching, setIsChapterSwitching] = useState(false);
  const [overscrollProgress, setOverscrollProgress] = useState(0);
  const [showScrollLatest, setShowScrollLatest] = useState(false);
  const [inlineNotice, setInlineNotice] = useState<InlineNotice | null>(null);

  const [loadingText, setLoadingText] = useState<string | null>(
    emptyState ? null : 'Thinking & generating next section…'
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
  const isPaletteRef = useRef(false);
  isPaletteRef.current = isPaletteOpen;
  const loadingRef = useRef<string | null>(loadingText);
  loadingRef.current = loadingText;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const siteThemeRef = useRef<'light' | 'dark'>('dark');
  const pendingChapterReplaceRef = useRef(false);
  const multiNextRemainingRef = useRef(0);

  const historySlotRef = useRef<HTMLDivElement>(null);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const feedRef = useRef<HTMLDivElement>(null);

  const titleMaskRef = useRef<TitleMaskController | null>(null);
  const paginationTxRef = useRef<PaginationTx | null>(null);
  const switchingGuardRef = useRef<SwitchingGuard | null>(null);
  const cursorPageNumRef = useRef<number | null>(null);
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

  const showInlineNotice = useCallback(
    (message: string, action?: { label: string; onAction: () => void }) => {
      setInlineNotice({
        message,
        actionLabel: action?.label,
        onAction: action?.onAction
      });
    },
    []
  );

  const clearInlineNotice = useCallback(() => {
    setInlineNotice(null);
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
        if (!el) return;
        const nearBottom = el.scrollHeight - (el.scrollTop + el.clientHeight) <= 120;
        if (pagesRef.current.length === 0 || nearBottom) {
          el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
        }
      });

      if (withFallback) {
        loadingTimerRef.current = setTimeout(() => {
          adapter.requestSnapshot?.();
          loadingTimerRef.current = setTimeout(() => {
            if (pendingChapterReplaceRef.current) {
              pendingChapterReplaceRef.current = false;
              setIsChapterSwitching(false);
              hideLoading();
              showInlineNotice('章节同步较慢，请重试', {
                label: '重试',
                onAction: () => {
                  clearInlineNotice();
                  showLoading(true);
                  adapter.requestSnapshot?.();
                }
              });
              return;
            }
            if (pagesRef.current.length === 0) {
              setLoadingText(null);
              showInlineNotice('上下文加载较慢，请重试或按 Alt+D 查看原始页面。', {
                label: '重试',
                onAction: () => {
                  clearInlineNotice();
                  showLoading(true);
                  adapter.requestSnapshot?.();
                }
              });
            } else {
              hideLoading();
            }
          }, 700);
        }, 2800);
      }
    },
    [adapter, clearInlineNotice, hideLoading, showInlineNotice]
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
          multiNextRemainingRef.current = 0;
          finishPaginationTx();
          hideLoading();
          if (dir === 'prev') {
            if (adapter.isAtStart?.()) {
              flashEdgeHint('top', '↑ 已到上下文起点');
              showInlineNotice('已到上下文起点');
            } else {
              flashEdgeHint('top', '↑ 上下文同步较慢');
              showInlineNotice('加载更早上下文超时', {
                label: '重试',
                onAction: () => {
                  clearInlineNotice();
                  beginPaginationTxRef.current?.('prev', () => adapter.prev());
                }
              });
            }
          } else {
            if (adapter.isAtEnd?.()) {
              flashEdgeHint('bottom', '↓ 已到本次输出末尾');
              const nextSrc = adapter.nextSource?.();
              if (nextSrc) {
                showInlineNotice('已到当前文件末尾', {
                  label: `下一本：${nextSrc.label}`,
                  onAction: () => {
                    clearInlineNotice();
                    nextSrc.open();
                  }
                });
              } else {
                showInlineNotice('已到末尾');
              }
            } else {
              flashEdgeHint('bottom', '↓ 同步较慢，可点击重试');
              showInlineNotice('上下文同步较慢，请稍后重试', {
                label: '重试',
                onAction: () => {
                  clearInlineNotice();
                  beginPaginationTxRef.current?.('next', () => adapter.next());
                }
              });
            }
          }
        }, 350);
      }, 2600);
    },
    [adapter, clearInlineNotice, finishPaginationTx, flashEdgeHint, hideLoading, showInlineNotice]
  );

  const beginPaginationTxRef = useRef<
    ((direction: PageDirection, runFlip: () => void) => boolean) | null
  >(null);

  const beginPaginationTx = useCallback(
    (direction: PageDirection, runFlip: () => void): boolean => {
      if (paginationTxRef.current) {
        showInlineNotice('正在同步上下文，请稍候…');
        return false;
      }

      clearInlineNotice();
      pendingDirectionRef.current = direction;
      setPagingLocked(true);
      flashEdgeHint(
        direction === 'prev' ? 'top' : 'bottom',
        direction === 'prev' ? '✦ 正在加载更早上下文…' : '✦ 正在继续输出…'
      );
      if (direction === 'next') showLoading(false);

      const targetPageNum =
        mode === 'reader'
          ? cursorPageNumRef.current !== null
            ? cursorPageNumRef.current + (direction === 'prev' ? -1 : 1)
            : 1
          : null;

      const tx: PaginationTx = {
        direction,
        beforeSig: lastObservedSigRef.current,
        targetPageNum,
        timer: null
      };
      paginationTxRef.current = tx;
      armPaginationTimeout(tx);
      runFlip();
      return true;
    },
    [armPaginationTimeout, clearInlineNotice, flashEdgeHint, mode, showInlineNotice, showLoading]
  );
  beginPaginationTxRef.current = beginPaginationTx;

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
      clearInlineNotice();
      multiNextRemainingRef.current = 0;
      if (pagesRef.current.length > 0) {
        setIsChapterSwitching(true);
        pendingChapterReplaceRef.current = true;
      }
      cursorPageNumRef.current = null;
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
    [adapter, clearInlineNotice, finishAllStreams, finishPaginationTx, showLoading]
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

      const replacingChapter = pendingChapterReplaceRef.current;
      if (replacingChapter) {
        pendingChapterReplaceRef.current = false;
        setIsChapterSwitching(false);
      }

      lastObservedSigRef.current = sig;
      hideLoading();
      clearInlineNotice();
      refreshCurrentChapter();
      maybeLoadChapters();

      const existing = replacingChapter ? [] : pagesRef.current;

      const existingIdx = existing.findIndex((p) => p.sig === sig);
      if (existingIdx !== -1) {
        const existingPage = existing[existingIdx];
        const blocksChanged =
          existingPage.blocks.length !== blocks.length ||
          JSON.stringify(existingPage.blocks) !== JSON.stringify(blocks);
        if (blocksChanged) {
          const updated = existing.map((item, idx) =>
            idx === existingIdx ? { ...item, blocks } : item
          );
          pagesRef.current = updated;
          setPages(updated);
        }
        cursorPageNumRef.current = existingPage.pageNum;
        setCurrentSig(sig);
        if (activeTx) {
          finishPaginationTx();
          scrollTurnIntoView(sig);
        }
        pendingDirectionRef.current = 'next';
        pendingUserPromptRef.current = null;
        return;
      }

      const incomingText = normalizeBlocksText(blocks);
      if (incomingText.length >= 24 && existing.length > 0) {
        for (let idx = existing.length - 1; idx >= 0; idx -= 1) {
          const prevText = normalizeBlocksText(existing[idx].blocks);
          if (prevText.length < 24) continue;
          if (prevText.includes(incomingText)) {
            if (activeTx && existing[idx].pageNum === activeTx.targetPageNum) {
              cursorPageNumRef.current = existing[idx].pageNum;
              setCurrentSig(existing[idx].sig);
              finishPaginationTx();
              scrollTurnIntoView(existing[idx].sig);
            }
            // Partial redraw of an already-rendered spread; ignore without duplicating.
            pendingDirectionRef.current = 'next';
            pendingUserPromptRef.current = null;
            return;
          }
          if (incomingText.includes(prevText)) {
            // Progressive multi-canvas paint completed; upgrade existing turn in-place.
            const updated = existing.map((item, i) =>
              i === idx ? { ...item, sig, blocks } : item
            );
            pagesRef.current = updated;
            cursorPageNumRef.current = existing[idx].pageNum;
            setPages(updated);
            setCurrentSig(sig);
            finishPaginationTx();
            pendingDirectionRef.current = 'next';
            pendingUserPromptRef.current = null;
            return;
          }
        }
      }

      // In reader mode, spontaneous canvas redraws without an active pagination transaction
      // refresh the current cursor slot in-place instead of appending a duplicate turn.
      if (mode === 'reader' && existing.length > 0 && !activeTx) {
        const activeNum = cursorPageNumRef.current ?? existing[existing.length - 1].pageNum;
        const slotIdx = existing.findIndex((p) => p.pageNum === activeNum);
        const targetIdx = slotIdx !== -1 ? slotIdx : existing.length - 1;
        const target = existing[targetIdx];
        const updated = existing.map((item, i) =>
          i === targetIdx
            ? {
                ...item,
                sig,
                chapter: currentChapterRef.current || item.chapter,
                blocks,
                animate: false
              }
            : item
        );
        pagesRef.current = updated;
        cursorPageNumRef.current = target.pageNum;
        setPages(updated);
        setCurrentSig(sig);
        pendingDirectionRef.current = 'next';
        pendingUserPromptRef.current = null;
        return;
      }

      const direction: PageDirection = activeTx ? activeTx.direction : pendingDirectionRef.current;
      pendingDirectionRef.current = 'next';

      const pageNum =
        mode === 'reader'
          ? existing.length === 0
            ? 1
            : (activeTx?.targetPageNum ??
              (cursorPageNumRef.current ?? existing[existing.length - 1].pageNum) +
                (direction === 'prev' ? -1 : 1))
          : computeNextPageNum(existing, direction);

      if (mode === 'reader') {
        const existingSlotIdx = existing.findIndex((p) => p.pageNum === pageNum);
        if (existingSlotIdx !== -1) {
          const updated = existing.map((item, i) =>
            i === existingSlotIdx
              ? {
                  ...item,
                  sig,
                  chapter: currentChapterRef.current || item.chapter,
                  blocks,
                  animate: false
                }
              : item
          );
          pagesRef.current = updated;
          cursorPageNumRef.current = pageNum;
          setPages(updated);
          setCurrentSig(sig);
          finishPaginationTx();
          pendingUserPromptRef.current = null;
          scrollTurnIntoView(sig);
          return;
        }
      }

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

      const nextList =
        mode === 'reader'
          ? upsertPageBySlot(existing, record)
          : trimPages(direction === 'prev' ? [record, ...existing] : [...existing, record]).sort(
              (a, b) => a.pageNum - b.pageNum
            );

      pagesRef.current = nextList;
      cursorPageNumRef.current = pageNum;
      setPages(nextList);
      setCurrentSig(sig);
      finishPaginationTx();

      if (direction === 'prev' || nextList.length > 1) {
        scrollTurnIntoView(sig);
      }

      if (multiNextRemainingRef.current > 0) {
        multiNextRemainingRef.current -= 1;
        setTimeout(() => {
          beginPaginationTxRef.current?.('next', () => adapter.next());
        }, 120);
      }
    },
    [
      adapter,
      clearInlineNotice,
      finishPaginationTx,
      hideLoading,
      maybeLoadChapters,
      mode,
      refreshCurrentChapter,
      scrollTurnIntoView
    ]
  );

  const runSlashCommand = useCallback(
    (raw: string): boolean => {
      const trimmed = raw.trim();
      if (!trimmed.startsWith('/')) return false;
      const [cmdRaw, ...rest] = trimmed.split(/\s+/);
      const cmd = cmdRaw.toLowerCase();
      const arg = rest.join(' ').trim();

      if (cmd === '/help') {
        showInlineNotice('可用命令：/ch <章节号或关键词> · /find <关键词> · /next [页数]');
        return true;
      }

      if (cmd === '/ch' || cmd === '/chapter') {
        const list = chaptersRef.current.filter((ch) => !ch.synthetic);
        if (list.length === 0) {
          showInlineNotice('当前页面暂无可跳转章节');
          return true;
        }
        if (!arg) {
          showInlineNotice(`用法：/ch <1–${list.length} 或关键词>`);
          return true;
        }
        const num = Number(arg);
        let target: ChapterItem | undefined;
        if (Number.isInteger(num) && num >= 1 && num <= list.length) {
          target = list[num - 1];
        } else {
          const needle = arg.toLowerCase();
          target = list.find((ch) => ch.title.toLowerCase().includes(needle));
        }
        if (!target) {
          showInlineNotice(`未找到匹配章节：${arg}`);
          return true;
        }
        handleChapterSelected(target.title, target.index, false, true);
        return true;
      }

      if (cmd === '/find') {
        if (!arg) {
          showInlineNotice('用法：/find <关键词>');
          return true;
        }
        if (typeof adapter.onQuery === 'function') {
          pendingUserPromptRef.current = `关联检索：${arg}`;
          showLoading(true);
          adapter.onQuery(arg);
          return true;
        }
        const needle = arg.toLowerCase();
        const found = pagesRef.current.find((p) =>
          normalizeBlocksText(p.blocks).toLowerCase().includes(needle)
        );
        if (found) {
          scrollTurnIntoView(found.sig);
          showInlineNotice(`已在当前上下文定位到「${arg}」`);
        } else {
          showInlineNotice(`当前已加载内容中未找到「${arg}」`);
        }
        return true;
      }

      if (cmd === '/next') {
        const count = arg ? Math.min(5, Math.max(1, Number.parseInt(arg, 10) || 1)) : 1;
        finishAllStreams();
        multiNextRemainingRef.current = count - 1;
        beginPaginationTx('next', () => adapter.next());
        return true;
      }

      showInlineNotice(`未知命令 ${cmd}，输入 /help 查看可用命令`);
      return true;
    },
    [
      adapter,
      beginPaginationTx,
      finishAllStreams,
      handleChapterSelected,
      scrollTurnIntoView,
      showInlineNotice,
      showLoading
    ]
  );

  const requestNextSegment = useCallback(
    (customPrompt?: string) => {
      if (customPrompt && runSlashCommand(customPrompt)) {
        return;
      }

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
    [adapter, beginPaginationTx, finishAllStreams, runSlashCommand, showLoading]
  );

  const requestPrevSegment = useCallback(() => {
    finishAllStreams();
    beginPaginationTx('prev', () => adapter.prev());
  }, [adapter, beginPaginationTx, finishAllStreams]);

  const handleNewChat = useCallback(() => {
    finishAllStreams();
    finishPaginationTx();
    clearInlineNotice();
    pendingChapterReplaceRef.current = false;
    setIsChapterSwitching(false);
    multiNextRemainingRef.current = 0;
    setPages([]);
    pagesRef.current = [];
    setCurrentSig('');
    lastObservedSigRef.current = '';
    pendingDirectionRef.current = 'next';
    showLoading(false);
    adapter.requestSnapshot?.();
  }, [adapter, clearInlineNotice, finishAllStreams, finishPaginationTx, showLoading]);

  const saveQueueRef = useRef<Promise<unknown>>(Promise.resolve());

  const updateSettings = useCallback((patch: Partial<ReaderSettings>) => {
    setSettings((prev) => normalizeSettings({ ...prev, ...patch }, prev));
    saveQueueRef.current = saveQueueRef.current.then(() => saveSettings(patch));
  }, []);

  const adjustFontSize = useCallback(
    (delta: number) => {
      const current = settingsRef.current.fontSizePx;
      const next = Math.min(
        SETTINGS_LIMITS.fontSizePx.max,
        Math.max(SETTINGS_LIMITS.fontSizePx.min, current + delta)
      );
      if (next === current) return;
      updateSettings({ fontSizePx: next });
      showToast(`字号 ${next}px`);
    },
    [showToast, updateSettings]
  );

  const cycleChatWidth = useCallback(() => {
    const current = settingsRef.current.chatWidthPx;
    const idx = WIDTH_CYCLE.indexOf(current as (typeof WIDTH_CYCLE)[number]);
    const next = WIDTH_CYCLE[(idx + 1) % WIDTH_CYCLE.length];
    updateSettings({ chatWidthPx: next });
    showToast(`栏宽：${WIDTH_CYCLE_LABELS[next] ?? `${next}px`}`);
  }, [showToast, updateSettings]);

  const handleToggleMask = useCallback(() => {
    updateSettings({ maskChapters: !settingsRef.current.maskChapters });
  }, [updateSettings]);

  const openBossOverlayOnly = useCallback(() => {
    setIsBossPeeking(false);
    setIsBossOpen((prev) => {
      if (prev) return prev;
      syncNativeSidebarVisibility(!shellVisibleRef.current, true);
      return true;
    });
  }, [syncNativeSidebarVisibility]);

  const handleToggleBoss = useCallback(() => {
    const targetUrl = settingsRef.current.bossUrl;
    if (targetUrl) {
      if (typeof chrome !== 'undefined' && typeof chrome.runtime?.sendMessage === 'function') {
        try {
          chrome.runtime.sendMessage(
            {
              type: 'cx-boss-jump',
              originUrl: window.location.href,
              bossUrl: targetUrl
            },
            () => {
              if (chrome.runtime?.lastError) {
                window.location.assign(targetUrl);
              }
            }
          );
          return;
        } catch {
          // Fall through to direct navigation.
        }
      }
      window.location.assign(targetUrl);
      return;
    }

    setIsBossPeeking(false);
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
    if (adapter.id === 'local-reader') {
      showInlineNotice('本地阅读器无原始网页可切换');
      return;
    }
    setIsHidden((prev) => !prev);
  }, [adapter.id, showInlineNotice]);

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
        showInlineNotice(delta > 0 ? '已是最后一章' : '已是第一章');
        return true;
      }

      const target = list[nextIdx];
      handleChapterSelected(target.title, target.index, false, true);
      return true;
    },
    [handleChapterSelected, showInlineNotice]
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
      chaptersLoadedRef.current = false;
      setChapters([]);
      chaptersRef.current = [];
      setCurrentChapterTitle('');
      currentChapterRef.current = '';
      setPages([]);
      pagesRef.current = [];
      cursorPageNumRef.current = null;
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

  // Keep the disguised tab title in sync with the configured custom mask title.
  useEffect(() => {
    titleMaskRef.current?.setMaskTitle(settings.customMaskTitle);
  }, [settings.customMaskTitle]);

  // Receive global Alt+Q command forwarded from background service worker
  useEffect(() => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.onMessage) return;
    const onMessage = (message: unknown) => {
      if (
        message &&
        typeof message === 'object' &&
        (message as { type?: unknown }).type === 'cx-boss-trigger'
      ) {
        handleToggleBoss();
      }
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => {
      chrome.runtime.onMessage.removeListener(onMessage);
    };
  }, [handleToggleBoss]);

  // Global shortcuts: Alt+Q (Boss Key), Alt+D (Raw page toggle), Cmd/Ctrl+K (Command Palette),
  // double Esc (Boss Key open/close), Hold Space (Peek while Boss Overlay is open),
  // Alt+=/−/W (typography shortcuts), J/K/Arrows/Space/[/] (reading flow).
  useEffect(() => {
    let lastEscAt = 0;
    const DOUBLE_ESC_WINDOW_MS = 400;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      const editableTarget = isEditableTarget(target);
      const interactiveTarget = isInteractiveTarget(target);

      // Hold Space to temporarily peek through the Boss Overlay; release restores cover immediately.
      if (
        isBossRef.current &&
        e.code === 'Space' &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey &&
        !e.isComposing &&
        !editableTarget
      ) {
        e.preventDefault();
        setIsBossPeeking(true);
        return;
      }

      if (e.key === 'Escape' || e.code === 'Escape') {
        // Held-key repeats must not count as additional physical presses.
        if (e.isComposing || e.repeat) return;
        if (isPaletteRef.current) {
          lastEscAt = 0;
          e.preventDefault();
          e.stopPropagation();
          setIsPaletteOpen(false);
          return;
        }
        const now = Date.now();
        // Asymmetric exit: both opening and closing via Esc require a deliberate double-tap.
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
        !isBossRef.current &&
        !editableTarget
      ) {
        e.preventDefault();
        setIsPaletteOpen((prev) => !prev);
        return;
      }

      if (
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.isComposing &&
        shellVisibleRef.current &&
        !isBossRef.current &&
        !isPaletteRef.current &&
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
      } else if (shellVisibleRef.current && !isBossRef.current) {
        if (e.code === 'Equal' || e.code === 'NumpadAdd') {
          e.preventDefault();
          adjustFontSize(1);
        } else if (e.code === 'Minus' || e.code === 'NumpadSubtract') {
          e.preventDefault();
          adjustFontSize(-1);
        } else if (e.code === 'KeyW') {
          e.preventDefault();
          cycleChatWidth();
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setIsBossPeeking(false);
      }
    };

    const onWindowBlur = () => {
      setIsBossPeeking(false);
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [
    adjustFontSize,
    cycleChatWidth,
    finishAllStreams,
    handleToggleBoss,
    handleToggleRaw,
    scrollFeedStep,
    switchChapter
  ]);

  // Optional Boss Key auto-open when the tab loses focus or the page is hidden.
  // Always uses the in-page Boss Overlay (never bossUrl navigation) so tab switches never hijack the page.
  useEffect(() => {
    if (!settings.autoBossOnBlur) return;

    let lastTriggerAt = 0;
    const triggerAutoBoss = () => {
      if (isBossRef.current || !shellVisibleRef.current) return;
      // blur + visibilitychange can fire back to back; debounce so they act as one.
      const now = Date.now();
      if (now - lastTriggerAt < 600) return;
      lastTriggerAt = now;
      openBossOverlayOnly();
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
  }, [openBossOverlayOnly, settings.autoBossOnBlur]);

  // Show floating "scroll to latest" button when scrolled away from bottom; never lock scroll during streaming.
  useEffect(() => {
    const scrollArea = scrollAreaRef.current;
    if (!scrollArea) return;

    const onScroll = () => {
      const distanceFromBottom =
        scrollArea.scrollHeight - (scrollArea.scrollTop + scrollArea.clientHeight);
      if (distanceFromBottom > 120) {
        setShowScrollLatest(true);
      } else if (distanceFromBottom <= 40) {
        setShowScrollLatest(false);
      }
    };

    scrollArea.addEventListener('scroll', onScroll, { passive: true });
    return () => scrollArea.removeEventListener('scroll', onScroll);
  }, []);

  const scrollToLatest = useCallback(() => {
    const scrollArea = scrollAreaRef.current;
    setShowScrollLatest(false);
    if (scrollArea) {
      scrollArea.scrollTo({ top: scrollArea.scrollHeight, behavior: 'smooth' });
    }
  }, []);

  // Bottom wheel overscroll auto-load (downward only, with visual fill bar)
  useEffect(() => {
    const scrollArea = scrollAreaRef.current;
    if (!scrollArea) return;

    let bottomOverscroll = 0;
    let resetTimer: ReturnType<typeof setTimeout> | null = null;
    let cooldownUntil = 0;

    const clearAccum = () => {
      bottomOverscroll = 0;
      setOverscrollProgress(0);
    };

    const onWheel = (e: WheelEvent) => {
      const now = Date.now();
      if (now < cooldownUntil || loadingRef.current || paginationTxRef.current) return;

      if (resetTimer) clearTimeout(resetTimer);
      resetTimer = setTimeout(clearAccum, 500);

      const atBottom =
        scrollArea.scrollTop + scrollArea.clientHeight >= scrollArea.scrollHeight - 12;

      if (atBottom && e.deltaY > 0) {
        bottomOverscroll += e.deltaY;
        setOverscrollProgress(Math.min(1, bottomOverscroll / 220));
        if (bottomOverscroll >= 220) {
          clearAccum();
          cooldownUntil = now + 1200;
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
  }, [adapter, beginPaginationTx, finishAllStreams]);

  const locateCurrentTurn = useCallback(() => {
    if (!currentSig) return;
    scrollTurnIntoView(currentSig);
  }, [currentSig, scrollTurnIntoView]);

  const paletteItems = useMemo<CommandPaletteItem[]>(() => {
    const actions: CommandPaletteItem[] = [
      {
        id: 'action:new-chat',
        group: '操作',
        label: '新建对话 / 刷新当前页快照',
        meta: 'Refresh',
        keywords: 'new chat refresh reload 重置 刷新',
        run: handleNewChat
      },
      {
        id: 'action:toggle-mask',
        group: '操作',
        label: isMaskChapters ? '关闭会话别名（显示真实目录）' : '开启会话别名（伪装目录）',
        meta: isMaskChapters ? 'ON → OFF' : 'OFF → ON',
        keywords: 'mask alias 别名 伪装 目录',
        run: handleToggleMask
      },
      {
        id: 'action:toggle-sidebar',
        group: '操作',
        label: sidebarCollapsed ? '展开侧边栏' : '折叠侧边栏',
        keywords: 'sidebar 侧边栏',
        run: handleToggleSidebar
      },
      {
        id: 'action:toggle-boss',
        group: '操作',
        label: '打开 / 关闭老板键代码遮罩',
        meta: 'Alt+Q',
        keywords: 'boss diff 老板键 遮罩',
        run: handleToggleBoss
      },
      {
        id: 'action:cycle-width',
        group: '排版',
        label: '切换正文栏宽（紧凑 / 标准 / 宽屏）',
        meta: 'Alt+W',
        keywords: 'width 栏宽 排版',
        run: cycleChatWidth
      }
    ];

    if (adapter.id !== 'local-reader') {
      actions.push({
        id: 'action:toggle-raw',
        group: '操作',
        label: '临时切换原始页面视图',
        meta: 'Alt+D',
        keywords: 'raw 原站',
        run: handleToggleRaw
      });
    }

    const chapterItems: CommandPaletteItem[] = chapters
      .filter((ch) => !ch.synthetic)
      .map((ch, idx) => ({
        id: `chapter:${ch.index}`,
        group: '章节',
        label: ch.title,
        meta: `#${idx + 1}`,
        keywords: `${idx + 1} ${ch.title} ${createDisguisedTitle(idx)}`,
        run: () => handleChapterSelected(ch.title, ch.index, Boolean(ch.active), true)
      }));

    return [...actions, ...(extraPaletteItems ?? []), ...chapterItems];
  }, [
    adapter.id,
    chapters,
    cycleChatWidth,
    extraPaletteItems,
    handleChapterSelected,
    handleNewChat,
    handleToggleBoss,
    handleToggleMask,
    handleToggleRaw,
    handleToggleSidebar,
    isMaskChapters,
    sidebarCollapsed
  ]);

  const showEmptyState = Boolean(emptyState) && pages.length === 0 && !loadingText;

  return (
    <ImageShieldContext.Provider value={settings.imageShieldMode}>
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
            {!showEmptyState && (
              <button
                id="cx-edge-top"
                type="button"
                class="cx-edge-hint cx-edge-top"
                onClick={requestPrevSegment}
              >
                {topHint}
              </button>
            )}

            <div
              id="cx-chat-feed"
              class={isChapterSwitching ? 'cx-chat-feed cx-feed-switching' : 'cx-chat-feed'}
              ref={feedRef}
            >
              {showEmptyState
                ? emptyState
                : pages.map((record) => (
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

              {inlineNotice && (
                <output id="cx-system-notice" class="cx-system-notice">
                  <span class="cx-system-notice-dot" aria-hidden="true" />
                  <span>{inlineNotice.message}</span>
                  {inlineNotice.actionLabel && inlineNotice.onAction && (
                    <button
                      type="button"
                      class="cx-system-notice-btn"
                      onClick={inlineNotice.onAction}
                    >
                      {inlineNotice.actionLabel}
                    </button>
                  )}
                </output>
              )}
            </div>

            {!showEmptyState && (
              <button
                id="cx-edge-bottom"
                type="button"
                class="cx-edge-hint cx-edge-bottom"
                onClick={() => requestNextSegment()}
              >
                <span>{bottomHint}</span>
                <span class="cx-overscroll-track" aria-hidden="true">
                  <span
                    class="cx-overscroll-fill"
                    style={{ width: `${Math.round(overscrollProgress * 100)}%` }}
                  />
                </span>
              </button>
            )}
          </div>

          {showScrollLatest && pages.length > 0 && (
            <button
              id="cx-scroll-latest"
              type="button"
              class="cx-scroll-latest-btn"
              title="回到最新内容"
              onClick={scrollToLatest}
            >
              ↓ 回到最新
            </button>
          )}

          <Composer
            mode={mode}
            adapterId={adapter.id}
            pagingLocked={pagingLocked}
            onPrev={requestPrevSegment}
            onNext={requestNextSegment}
            onLocateCurrent={currentSig ? locateCurrentTurn : undefined}
            onAttachClick={onAttachClick}
          />
        </div>
      </div>

      <CommandPalette
        open={isPaletteOpen}
        items={paletteItems}
        onClose={() => setIsPaletteOpen(false)}
      />
      <BossOverlay
        open={isBossOpen}
        peeking={isBossPeeking}
        onClose={handleToggleBoss}
        customBossScene={settings.customBossScene}
      />
      <Toast message={toast.message} visible={toast.visible} />
    </ImageShieldContext.Provider>
  );
}
