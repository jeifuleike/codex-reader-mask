import {
  type ImportFolderOptions,
  type LinkLiveDirectoryOptions,
  type LocalFileRecord,
  type LocalLibraryStore,
  type LocalParsedDocument,
  LocalWorkspaceManager,
  type LocalWorkspaceRecord,
  TXT_PAGE_MAX_CHARS,
  type WorkspaceSearchResult,
  type WorkspaceSyncResult,
  compareNaturalText,
  computeContentHash,
  detectLocalBookFormat,
  ensureDirectoryPermission,
  flattenWorkspaceFiles,
  isDirectoryPickerSupported,
  localLibraryStore,
  localWorkspaceManager,
  makeFileId,
  paginateBlocks,
  parseLocalBookFile,
  searchInBook,
  searchInWorkspace
} from '../core/local-library';
import type {
  AdapterStartHelpers,
  CardBlock,
  ChapterItem,
  ContentBlock,
  SourceAdapter,
  ThemeMode
} from '../types/adapter';

export interface LocalBookAdapterOptions {
  store?: LocalLibraryStore;
  manager?: LocalWorkspaceManager;
  now?: () => number;
  searchLimit?: number;
  /** Resume the most recently updated workspace when `start()` finds no active file. */
  autoLoadLastWorkspace?: boolean;
  /** Whether flipping past the start/end of a file automatically loads the neighbor file. */
  autoContinueFiles?: boolean;
  /** Maximum characters per page when dynamically paginating chapter blocks. */
  pageMaxChars?: number;
  /** Debounce delay in ms before writing reading progress to IndexedDB. */
  persistDelayMs?: number;
}

export interface LocalBookState {
  workspace: LocalWorkspaceRecord | null;
  file: LocalFileRecord | null;
  chapterIndex: number;
  pageIndex: number;
  orderedPaths: string[];
  persistError: string | null;
}

export interface SearchJumpTarget {
  relativePath: string;
  chapterIndex: number;
  chapterTitle: string;
  pageIndex: number;
  snippet: string;
}

interface LoadFileOptions {
  restore: boolean;
  clearFeed: boolean;
  start?: { chapterIndex: number; pageIndex: number };
}

interface ParsedSearchResult extends SearchJumpTarget {}

function clampPosition(
  chapters: LocalFileRecord['chapters'],
  chapterIndex: number,
  pageIndex: number
): { chapterIndex: number; pageIndex: number } {
  const totalChapters = chapters.length;
  if (totalChapters === 0) return { chapterIndex: 0, pageIndex: 0 };
  const chapter = Math.max(0, Math.min(chapterIndex, totalChapters - 1));
  const pages = chapters[chapter]?.pages ?? [];
  const maxPage = Math.max(0, pages.length - 1);
  return {
    chapterIndex: chapter,
    pageIndex: Math.max(0, Math.min(pageIndex, maxPage))
  };
}

function blockFingerprintText(block: ContentBlock): string {
  if (block.type === 'card') {
    return [block.title, block.meta, block.summary].filter(Boolean).join('\n');
  }
  if (block.type === 'code') return block.code;
  if (block.type === 'quote') return block.text;
  if (block.type === 'list') return block.items.join('\n');
  if (block.type === 'table') {
    return [block.headers.join('|'), ...block.rows.map((row) => row.join('|'))].join('\n');
  }
  return block.text;
}

function documentFingerprint(doc: LocalParsedDocument): string {
  const text = doc.chapters
    .map((chapter) =>
      [chapter.title, ...chapter.blocks.map(blockFingerprintText)].join('\n').trim()
    )
    .join('\n\n');
  return computeContentHash(text);
}

function buildOrderedPaths(
  workspace: LocalWorkspaceRecord,
  filesByPath: ReadonlyMap<string, LocalFileRecord>
): string[] {
  const ordered = flattenWorkspaceFiles(workspace.tree).filter((path) => filesByPath.has(path));
  const remaining = Array.from(filesByPath.keys())
    .filter((path) => !ordered.includes(path))
    .sort(compareNaturalText);
  return [...ordered, ...remaining];
}

function detectSingleDroppedFile(dataTransfer: DataTransfer): File | null {
  const items = dataTransfer?.items
    ? Array.from(dataTransfer.items as ArrayLike<DataTransferItem>)
    : [];
  if (items.length === 0) {
    const files = dataTransfer?.files ? Array.from(dataTransfer.files as ArrayLike<File>) : [];
    if (files.length !== 1) return null;
    return detectLocalBookFormat(files[0].name) ? files[0] : null;
  }
  if (items.length !== 1) return null;
  const item = items[0];
  if (!item || item.kind !== 'file') return null;

  try {
    const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
    if (entry?.isDirectory) return null;
  } catch {
    // Fall through to File-based detection.
  }

  const file = typeof item.getAsFile === 'function' ? item.getAsFile() : null;
  if (!file || !detectLocalBookFormat(file.name)) return null;
  return file;
}

export class LocalBookAdapter implements SourceAdapter {
  readonly id = 'local-reader';
  readonly name = '本地工作区';
  readonly mode = 'reader' as const;
  readonly disablePersistence = true;

  private readonly store: LocalLibraryStore;
  private readonly manager: LocalWorkspaceManager;
  private readonly now: () => number;
  private readonly searchLimit: number;
  private readonly autoLoadLastWorkspace: boolean;
  private readonly autoContinueFiles: boolean;
  private readonly persistDelayMs: number;
  private pageMaxChars: number;
  private pageCache = new Map<string, ContentBlock[][]>();

  private workspace: LocalWorkspaceRecord | null = null;
  private file: LocalFileRecord | null = null;
  private filesByPath = new Map<string, LocalFileRecord>();
  private orderedPaths: string[] = [];
  private currentChapterIndex = 0;
  private currentPageIndex = 0;

  private emitBlocks: ((blocks: ContentBlock[]) => void) | null = null;
  private helpers: AdapterStartHelpers | undefined;
  private readonly listeners = new Set<(state: LocalBookState) => void>();
  private readonly tasks = new Set<Promise<unknown>>();
  private persistQueue: Promise<void> = Promise.resolve();
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingPersistPayload: {
    workspaceId: string;
    relativePath: string;
    chapterIndex: number;
    pageIndex: number;
    updatedAt: number;
    workspaceChanged: boolean;
  } | null = null;
  private lastPersistedActivePath = new Map<string, string>();
  private transitionQueue: Promise<unknown> = Promise.resolve();
  private activationGeneration = 0;
  private readonly singleFileImportGen = new Map<string, number>();
  private persistError: string | null = null;

  constructor(options: LocalBookAdapterOptions = {}) {
    this.store = options.store ?? localLibraryStore;
    this.manager =
      options.manager ??
      (options.store ? new LocalWorkspaceManager({ store: options.store }) : localWorkspaceManager);
    this.now = options.now ?? (() => Date.now());
    this.searchLimit = options.searchLimit ?? 60;
    this.autoLoadLastWorkspace = options.autoLoadLastWorkspace ?? true;
    this.autoContinueFiles = options.autoContinueFiles ?? true;
    this.pageMaxChars = Math.max(800, Math.round(options.pageMaxChars ?? TXT_PAGE_MAX_CHARS));
    this.persistDelayMs = Math.max(0, Math.round(options.persistDelayMs ?? 0));
  }

  setPageMaxChars(maxChars: number): void {
    const next = Math.max(800, Math.min(12000, Math.round(maxChars)));
    if (next === this.pageMaxChars) return;
    this.pageMaxChars = next;
    this.pageCache.clear();
    if (!this.file) return;
    const chapter = this.currentChapter();
    const pages = this.chapterPages(chapter);
    this.currentPageIndex = Math.max(
      0,
      Math.min(this.currentPageIndex, Math.max(0, pages.length - 1))
    );
    this.helpers?.clearFeed?.();
    this.emitCurrentPage();
    this.notifyState();
  }

  private chapterPages(chapter: LocalFileRecord['chapters'][number] | undefined): ContentBlock[][] {
    if (!chapter) return [];
    if (this.pageMaxChars === TXT_PAGE_MAX_CHARS && chapter.pages.length > 0) {
      return chapter.pages;
    }
    const cacheKey = `${this.file?.id ?? ''}:${chapter.index}:${this.pageMaxChars}`;
    const cached = this.pageCache.get(cacheKey);
    if (cached) return cached;
    const computed = paginateBlocks(chapter.blocks, this.pageMaxChars);
    this.pageCache.set(cacheKey, computed);
    return computed;
  }

  match(url: URL): boolean {
    return (
      url.pathname.endsWith('/local-reader.html') || url.pathname.endsWith('local-reader.html')
    );
  }

  getBookId(): string {
    if (!this.workspace || !this.file) return 'local-reader';
    return `${this.workspace.id}::${this.file.relativePath}`;
  }

  getCurrentChapter(): string {
    const chapter = this.currentChapter();
    if (chapter?.title) return chapter.title;
    return this.file?.title || this.file?.name || '';
  }

  getPageInfo(): string {
    if (!this.file) return '';
    const chapters = this.file.chapters;
    const chapter = this.currentChapter();
    const pages = this.chapterPages(chapter);
    const chapterPart =
      chapters.length > 0 ? `${this.currentChapterIndex + 1}/${chapters.length}` : '0/0';
    const pagePart = pages.length > 0 ? `${this.currentPageIndex + 1}/${pages.length}` : '0/0';
    return `${chapterPart} · ${pagePart}`;
  }

  getChapters(): ChapterItem[] {
    if (!this.file) return [];
    return this.file.chapters.map((chapter, index) => ({
      index,
      title: chapter.title,
      active: index === this.currentChapterIndex
    }));
  }

  getTheme(): ThemeMode {
    return 'dark';
  }

  start(emitBlocks: (blocks: ContentBlock[]) => void, helpers?: AdapterStartHelpers): void {
    this.emitBlocks = emitBlocks;
    this.helpers = helpers;
    if (this.file) {
      this.emitCurrentPage();
      return;
    }
    if (this.autoLoadLastWorkspace) {
      void this.trackTask(
        this.restoreLastWorkspace().then(({ workspace, stale }) => {
          if (!stale && (!workspace || !this.file)) this.emitWelcome();
        })
      );
    } else {
      this.emitWelcome();
    }
  }

  requestSnapshot(): void {
    if (this.file) {
      this.emitCurrentPage();
      return;
    }
    if (this.autoLoadLastWorkspace) {
      void this.trackTask(
        this.restoreLastWorkspace().then(({ workspace, stale }) => {
          if (!stale && (!workspace || !this.file)) this.emitWelcome();
        })
      );
    } else {
      this.emitWelcome();
    }
  }

  private emitWelcome(): void {
    this.emitBlocks?.([
      {
        type: 'p',
        text: '尚未打开本地工作区。点击顶部「工作区」按钮或底部 + 按钮，选择或拖入 .md / .txt / .epub / .mobi / .azw3 文件与文件夹开始阅读。'
      }
    ]);
  }

  selectChapter(index: number): void {
    if (!this.file) return;
    const position = clampPosition(this.file.chapters, index, 0);
    this.currentChapterIndex = position.chapterIndex;
    this.currentPageIndex = position.pageIndex;
    this.helpers?.clearFeed?.();
    this.emitCurrentPage();
    this.queuePersist();
    this.notifyState();
  }

  next(): void {
    if (!this.file) return;
    const chapters = this.file.chapters;
    const chapter = this.currentChapter();
    const pages = this.chapterPages(chapter);
    if (this.currentPageIndex + 1 < pages.length) {
      this.currentPageIndex += 1;
      this.afterNavigation();
      return;
    }
    if (this.currentChapterIndex + 1 < chapters.length) {
      this.currentChapterIndex += 1;
      this.currentPageIndex = 0;
      this.afterNavigation();
      return;
    }
    if (!this.autoContinueFiles) return;
    const nextPath = this.neighborFile(1);
    if (nextPath) {
      void this.trackTask(
        this.loadFileAtInternal(nextPath, {
          restore: false,
          clearFeed: false,
          start: { chapterIndex: 0, pageIndex: 0 }
        })
      );
    }
  }

  prev(): void {
    if (!this.file) return;
    if (this.currentPageIndex > 0) {
      this.currentPageIndex -= 1;
      this.afterNavigation();
      return;
    }
    if (this.currentChapterIndex > 0) {
      this.currentChapterIndex -= 1;
      const previousChapter = this.file.chapters[this.currentChapterIndex];
      const previousPages = this.chapterPages(previousChapter);
      this.currentPageIndex = Math.max(0, previousPages.length - 1);
      this.afterNavigation();
      return;
    }
    if (!this.autoContinueFiles) return;
    const prevPath = this.neighborFile(-1);
    const workspaceId = this.workspace?.id;
    if (!prevPath || !workspaceId) return;
    void this.trackTask(this.loadPreviousFileAtEnd(prevPath, workspaceId));
  }

  isAtStart(): boolean {
    if (!this.file) return true;
    return this.currentChapterIndex <= 0 && this.currentPageIndex <= 0;
  }

  isAtEnd(): boolean {
    if (!this.file) return true;
    const chapters = this.file.chapters;
    const chapter = this.currentChapter();
    const pages = this.chapterPages(chapter);
    const atLastPage = this.currentPageIndex + 1 >= pages.length;
    const atLastChapter = this.currentChapterIndex + 1 >= chapters.length;
    if (!atLastPage || !atLastChapter) return false;
    return !this.autoContinueFiles || !this.neighborFile(1);
  }

  nextSource(): { label: string; open: () => void } | null {
    const nextPath = this.neighborFile(1);
    if (!nextPath) return null;
    const label = nextPath.split('/').pop() || nextPath;
    return {
      label,
      open: () => {
        void this.switchFile(nextPath);
      }
    };
  }

  onQuery(keyword: string): void {
    const trimmed = keyword.trim();
    if (!trimmed || !this.workspace || !this.file) return;
    const workspace = this.workspace;
    const currentFile = this.file;
    const limit = this.searchLimit;

    void this.trackTask(
      (async () => {
        const results = await this.searchWorkspace(workspace, currentFile, trimmed, limit);
        if (results.length === 0) {
          this.emitBlocks?.([{ type: 'p', text: `未找到与「${trimmed}」相关的内容。` }]);
          return;
        }

        const cards: CardBlock[] = results.map((result) => ({
          type: 'card',
          title: result.relativePath,
          meta: `${result.chapterTitle || `第 ${result.chapterIndex + 1} 章`} · 第 ${
            result.chapterIndex + 1
          } 章 · 第 ${result.pageIndex + 1} 页`,
          summary: result.snippet,
          onClick: () => {
            void this.trackTask(
              this.jumpTo(result.relativePath, result.chapterIndex, result.pageIndex)
            );
          }
        }));

        const scope = workspace.kind === 'folder' ? '全工作区检索' : '全书检索';
        this.emitBlocks?.([
          { type: 'h', text: `${scope}「${trimmed}」· 共 ${results.length} 条`, level: 2 },
          ...cards
        ]);
      })()
    );
  }

  /** Wait until all queued I/O, search and persistence operations settle. */
  async flush(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
      this.drainPendingPersist();
    }
    for (let guard = 0; guard < 100; guard += 1) {
      if (this.tasks.size === 0) {
        await Promise.resolve();
        if (this.tasks.size === 0) return;
      }
      await Promise.allSettled(Array.from(this.tasks));
    }
  }

  subscribe(listener: (state: LocalBookState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getState(): LocalBookState {
    return {
      workspace: this.workspace,
      file: this.file,
      chapterIndex: this.currentChapterIndex,
      pageIndex: this.currentPageIndex,
      orderedPaths: [...this.orderedPaths],
      persistError: this.persistError
    };
  }

  getCurrentWorkspace(): LocalWorkspaceRecord | null {
    return this.workspace;
  }

  getCurrentFile(): LocalFileRecord | null {
    return this.file;
  }

  getOrderedPaths(): string[] {
    return [...this.orderedPaths];
  }

  async importSingleFile(file: File): Promise<LocalFileRecord> {
    const workspaceId = `file:${file.name}`;
    const generation = this.beginActivation();
    const importGen = (this.singleFileImportGen.get(workspaceId) ?? 0) + 1;
    this.singleFileImportGen.set(workspaceId, importGen);
    return this.trackTask(
      (async () => {
        const buffer = await file.arrayBuffer();
        const doc = await parseLocalBookFile(file.name, buffer);
        const now = this.now();
        const relativePath = file.name;
        const workspace: LocalWorkspaceRecord = {
          id: workspaceId,
          name: file.name,
          kind: 'file',
          syncMode: 'snapshot',
          tree: [
            {
              relativePath,
              name: file.name,
              kind: 'file',
              size: file.size,
              lastModified: file.lastModified
            }
          ],
          lastActiveFilePath: relativePath,
          updatedAt: now
        };
        const record: LocalFileRecord = {
          id: makeFileId(workspaceId, relativePath),
          workspaceId,
          relativePath,
          name: file.name,
          ...(doc.title ? { title: doc.title } : {}),
          chapters: doc.chapters,
          contentHash: documentFingerprint(doc),
          charCount: doc.charCount,
          currentChapterIndex: 0,
          currentPageIndex: 0,
          updatedAt: now
        };
        const saved = await this.enqueueTransition(async () => {
          if (this.singleFileImportGen.get(workspaceId) !== importGen) return null;
          const savedWorkspace = await this.store.saveWorkspace(workspace);
          await this.store.saveFile(record);
          if (!this.isActivationCurrent(generation)) return null;
          return this.activateWorkspaceInternal(savedWorkspace.id, relativePath, generation);
        });
        if (saved && this.isActivationCurrent(generation) && this.file) {
          return this.file;
        }
        return record;
      })()
    );
  }

  async importFolderFiles(
    files: FileList | readonly File[],
    options: ImportFolderOptions = {}
  ): Promise<WorkspaceSyncResult> {
    const generation = this.beginActivation();
    return this.trackTask(
      (async () => {
        const result = await this.manager.importFolderSnapshot(files, options);
        if (!this.isActivationCurrent(generation)) return result;
        await this.enqueueTransition(async () => {
          if (!this.isActivationCurrent(generation)) return null;
          return this.activateWorkspaceInternal(result.workspace.id, undefined, generation);
        });
        return result;
      })()
    );
  }

  async importDropped(
    dataTransfer: DataTransfer,
    options: ImportFolderOptions = {}
  ): Promise<LocalFileRecord | WorkspaceSyncResult> {
    const single = detectSingleDroppedFile(dataTransfer);
    if (single) return this.importSingleFile(single);
    const generation = this.beginActivation();
    const result = await this.trackTask(
      (async () => {
        const imported = await this.manager.importDroppedFolder(dataTransfer, options);
        if (!this.isActivationCurrent(generation)) return imported;
        await this.enqueueTransition(async () => {
          if (!this.isActivationCurrent(generation)) return null;
          return this.activateWorkspaceInternal(imported.workspace.id, undefined, generation);
        });
        return imported;
      })()
    );
    return result;
  }

  async linkLiveDirectory(
    options: LinkLiveDirectoryOptions = {}
  ): Promise<WorkspaceSyncResult | null> {
    const generation = this.beginActivation();
    return this.trackTask(
      (async () => {
        const result = await this.manager.linkLiveDirectory(options);
        if (!result) return null;
        if (!this.isActivationCurrent(generation)) return result;
        await this.enqueueTransition(async () => {
          if (!this.isActivationCurrent(generation)) return null;
          return this.activateWorkspaceInternal(result.workspace.id, undefined, generation);
        });
        return result;
      })()
    );
  }

  async refreshCurrentWorkspace(): Promise<WorkspaceSyncResult | null> {
    const workspace = this.workspace;
    if (!workspace) return null;
    const currentPath = this.file?.relativePath ?? workspace.lastActiveFilePath;
    const generation = this.beginActivation();
    return this.trackTask(
      (async () => {
        if (!this.isActivationCurrent(generation)) return null;
        const result = await this.manager.refreshLiveWorkspace(workspace.id);
        if (!result || !this.isActivationCurrent(generation)) return null;
        const filesByPath = new Map(result.files.map((record) => [record.relativePath, record]));
        const ordered = buildOrderedPaths(result.workspace, filesByPath);
        const target =
          currentPath && ordered.includes(currentPath)
            ? currentPath
            : result.workspace.lastActiveFilePath;
        const activated = await this.enqueueTransition(async () => {
          if (!this.isActivationCurrent(generation)) return null;
          return this.activateWorkspaceInternal(result.workspace.id, target, generation);
        });
        return activated ? result : null;
      })()
    );
  }

  async reauthorizeCurrentWorkspace(): Promise<boolean> {
    const workspace = this.workspace;
    if (!workspace?.dirHandle) return false;
    const generation = this.beginActivation();
    return this.trackTask(
      (async () => {
        if (!this.isActivationCurrent(generation)) return false;
        const granted = await ensureDirectoryPermission(
          workspace.dirHandle as FileSystemDirectoryHandle
        );
        if (!granted || !this.isActivationCurrent(generation)) return false;
        const refreshed = await this.refreshCurrentWorkspace();
        return refreshed !== null;
      })()
    );
  }

  isLiveWorkspaceSupported(): boolean {
    return isDirectoryPickerSupported();
  }

  listWorkspaces(): Promise<LocalWorkspaceRecord[]> {
    return this.store.listWorkspaces();
  }

  async openWorkspace(
    workspaceId: string,
    relativePath?: string
  ): Promise<LocalWorkspaceRecord | null> {
    return this.trackTask(
      this.enqueueActivation<LocalWorkspaceRecord | null>(null, (generation) =>
        this.activateWorkspaceInternal(workspaceId, relativePath, generation)
      )
    );
  }

  async switchFile(relativePath: string): Promise<LocalFileRecord | null> {
    return this.trackTask(
      this.loadFileAtInternal(relativePath, { restore: true, clearFeed: true })
    );
  }

  async jumpTo(
    relativePath: string,
    chapterIndex: number,
    pageIndex: number
  ): Promise<LocalFileRecord | null> {
    return this.trackTask(
      this.loadFileAtInternal(relativePath, {
        restore: false,
        clearFeed: true,
        start: { chapterIndex, pageIndex }
      })
    );
  }

  private currentChapter(): LocalFileRecord['chapters'][number] | undefined {
    if (!this.file) return undefined;
    return this.file.chapters[this.currentChapterIndex];
  }

  private currentBlocks(): ContentBlock[] {
    const chapter = this.currentChapter();
    if (!chapter) return [];
    const pages = this.chapterPages(chapter);
    return pages[this.currentPageIndex] ?? chapter.blocks ?? [];
  }

  private emitCurrentPage(): void {
    if (!this.emitBlocks) return;
    const chapter = this.currentChapter();
    const blocks = this.currentBlocks();
    if (chapter && blocks.length === 0) {
      this.emitBlocks([{ type: 'p', text: '（此章节暂无正文）' }]);
      return;
    }
    this.emitBlocks(blocks.map((block) => ({ ...block })));
  }

  private afterNavigation(): void {
    this.emitCurrentPage();
    this.queuePersist();
    this.notifyState();
  }

  private neighborFile(delta: 1 | -1): string | null {
    if (!this.file) return null;
    const currentIndex = this.orderedPaths.indexOf(this.file.relativePath);
    if (currentIndex === -1) return null;
    const targetIndex = currentIndex + delta;
    if (targetIndex < 0 || targetIndex >= this.orderedPaths.length) return null;
    return this.orderedPaths[targetIndex] ?? null;
  }

  private loadPreviousFileAtEnd(
    relativePath: string,
    workspaceId: string
  ): Promise<LocalFileRecord | null> {
    return this.enqueueActivation<LocalFileRecord | null>(null, async (generation) => {
      if (this.workspace?.id !== workspaceId) return null;
      const record = await this.store.getFile(workspaceId, relativePath);
      if (!this.isActivationCurrent(generation) || this.workspace?.id !== workspaceId) return null;
      if (!record) return null;
      const lastChapter = Math.max(0, record.chapters.length - 1);
      const lastChapterPages = record.chapters[lastChapter]?.pages ?? [];
      const lastPage = Math.max(0, lastChapterPages.length - 1);
      return this.loadFileInternal(
        relativePath,
        {
          restore: false,
          clearFeed: false,
          start: { chapterIndex: lastChapter, pageIndex: lastPage }
        },
        generation,
        workspaceId
      );
    });
  }

  private restoreLastWorkspace(): Promise<{
    workspace: LocalWorkspaceRecord | null;
    stale: boolean;
  }> {
    const generation = this.beginActivation();
    return this.enqueueTransition(async () => {
      if (!this.isActivationCurrent(generation)) {
        return { workspace: null, stale: true };
      }
      try {
        const workspaces = await this.store.listWorkspaces();
        if (!this.isActivationCurrent(generation)) {
          return { workspace: null, stale: true };
        }
        for (const workspace of workspaces) {
          const files = await this.store.listFiles(workspace.id);
          if (!this.isActivationCurrent(generation)) {
            return { workspace: null, stale: true };
          }
          if (files.length === 0) continue;
          const opened = await this.activateWorkspaceInternal(workspace.id, undefined, generation);
          return {
            workspace: opened,
            stale: !this.isActivationCurrent(generation)
          };
        }
      } catch {
        if (!this.isActivationCurrent(generation)) {
          return { workspace: null, stale: true };
        }
        return { workspace: null, stale: false };
      }
      return { workspace: null, stale: false };
    });
  }

  private beginActivation(): number {
    this.activationGeneration += 1;
    return this.activationGeneration;
  }

  private isActivationCurrent(generation: number): boolean {
    return this.activationGeneration === generation;
  }

  private enqueueActivation<T>(
    staleValue: T,
    task: (generation: number) => Promise<T>
  ): Promise<T> {
    const generation = this.beginActivation();
    return this.enqueueTransition(async () => {
      if (!this.isActivationCurrent(generation)) return staleValue;
      return task(generation);
    });
  }

  private enqueueTransition<T>(task: () => Promise<T>): Promise<T> {
    const run = this.transitionQueue.then(task, task);
    this.transitionQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private async activateWorkspaceInternal(
    workspaceId: string,
    relativePath: string | undefined,
    generation: number
  ): Promise<LocalWorkspaceRecord | null> {
    if (!this.isActivationCurrent(generation)) return null;
    const workspace = await this.store.getWorkspace(workspaceId);
    if (!this.isActivationCurrent(generation)) return null;
    if (!workspace) return null;
    const files = await this.store.listFiles(workspaceId);
    if (!this.isActivationCurrent(generation)) return null;
    const filesByPath = new Map(files.map((record) => [record.relativePath, record]));
    const ordered = buildOrderedPaths(workspace, filesByPath);
    const preferred =
      relativePath && filesByPath.has(relativePath)
        ? relativePath
        : workspace.lastActiveFilePath && filesByPath.has(workspace.lastActiveFilePath)
          ? workspace.lastActiveFilePath
          : (ordered[0] ?? files[0]?.relativePath);

    let record: LocalFileRecord | undefined;
    if (preferred) {
      record = filesByPath.get(preferred);
      if (!record) {
        record = (await this.store.getFile(workspaceId, preferred)) ?? undefined;
        if (!this.isActivationCurrent(generation)) return null;
      }
      if (record) {
        const restored = await this.store.restoreProgressForFile(workspaceId, preferred);
        if (!this.isActivationCurrent(generation)) return null;
        if (restored) record = restored;
      }
    }

    if (!this.isActivationCurrent(generation)) return null;

    this.workspace = workspace;
    this.filesByPath = filesByPath;
    this.orderedPaths = ordered;
    this.file = null;
    this.currentChapterIndex = 0;
    this.currentPageIndex = 0;

    if (preferred && record) {
      this.file = record;
      this.filesByPath.set(preferred, record);
      if (!this.orderedPaths.includes(preferred)) {
        this.orderedPaths = [...this.orderedPaths, preferred];
      }
      const position = clampPosition(
        record.chapters,
        record.currentChapterIndex,
        record.currentPageIndex
      );
      this.currentChapterIndex = position.chapterIndex;
      this.currentPageIndex = position.pageIndex;
      this.workspace = {
        ...workspace,
        lastActiveFilePath: preferred,
        updatedAt: this.now()
      };
      this.helpers?.clearFeed?.();
      this.emitCurrentPage();
      this.queuePersist();
      this.notifyState();
    } else if (!preferred) {
      this.notifyState();
    }
    return this.workspace;
  }

  private loadFileAtInternal(
    relativePath: string,
    options: LoadFileOptions
  ): Promise<LocalFileRecord | null> {
    const workspaceId = this.workspace?.id;
    if (!workspaceId) return Promise.resolve(null);
    return this.enqueueActivation<LocalFileRecord | null>(null, (generation) => {
      if (this.workspace?.id !== workspaceId) return Promise.resolve(null);
      return this.loadFileInternal(relativePath, options, generation, workspaceId);
    });
  }

  private async loadFileInternal(
    relativePath: string,
    options: LoadFileOptions,
    generation: number,
    expectedWorkspaceId?: string
  ): Promise<LocalFileRecord | null> {
    if (!this.isActivationCurrent(generation)) return null;
    if (!this.workspace) return null;
    const workspaceId = this.workspace.id;
    if (expectedWorkspaceId && workspaceId !== expectedWorkspaceId) return null;
    let record = this.filesByPath.get(relativePath);
    if (!record) {
      record = (await this.store.getFile(workspaceId, relativePath)) ?? undefined;
      if (!this.isActivationCurrent(generation)) return null;
      if (!this.workspace || this.workspace.id !== workspaceId) return null;
    }
    if (!record) return null;

    if (options.restore && !options.start) {
      const restored = await this.store.restoreProgressForFile(workspaceId, relativePath);
      if (!this.isActivationCurrent(generation)) return null;
      if (!this.workspace || this.workspace.id !== workspaceId) return null;
      if (restored) record = restored;
    }

    if (!this.isActivationCurrent(generation)) return null;
    if (!this.workspace || this.workspace.id !== workspaceId) return null;

    this.file = record;
    this.filesByPath.set(relativePath, record);
    if (!this.orderedPaths.includes(relativePath)) {
      this.orderedPaths = [...this.orderedPaths, relativePath];
    }

    const target = options.start ?? {
      chapterIndex: record.currentChapterIndex,
      pageIndex: record.currentPageIndex
    };
    const position = clampPosition(record.chapters, target.chapterIndex, target.pageIndex);
    this.currentChapterIndex = position.chapterIndex;
    this.currentPageIndex = position.pageIndex;
    this.workspace = {
      ...this.workspace,
      lastActiveFilePath: relativePath,
      updatedAt: this.now()
    };

    if (options.clearFeed) {
      this.helpers?.clearFeed?.();
    }
    this.emitCurrentPage();
    this.queuePersist();
    this.notifyState();
    return this.file;
  }

  private queuePersist(): void {
    const workspace = this.workspace;
    const file = this.file;
    if (!workspace || !file) return;
    const workspaceId = workspace.id;
    const relativePath = file.relativePath;
    const chapterIndex = this.currentChapterIndex;
    const pageIndex = this.currentPageIndex;
    const updatedAt = this.now();
    const workspaceChanged = this.lastPersistedActivePath.get(workspaceId) !== relativePath;

    this.pendingPersistPayload = {
      workspaceId,
      relativePath,
      chapterIndex,
      pageIndex,
      updatedAt,
      workspaceChanged
    };

    if (this.persistDelayMs > 0) {
      if (this.persistTimer) clearTimeout(this.persistTimer);
      this.persistTimer = setTimeout(() => {
        this.persistTimer = null;
        this.drainPendingPersist();
      }, this.persistDelayMs);
      return;
    }

    this.drainPendingPersist();
  }

  private drainPendingPersist(): void {
    const payload = this.pendingPersistPayload;
    if (!payload) return;
    this.pendingPersistPayload = null;

    const run = this.persistQueue
      .then(async () => {
        await this.store.updateProgress(
          payload.workspaceId,
          payload.relativePath,
          payload.chapterIndex,
          payload.pageIndex
        );
        if (payload.workspaceChanged) {
          const latest = await this.store.getWorkspace(payload.workspaceId);
          if (latest) {
            await this.store.saveWorkspace({
              ...latest,
              lastActiveFilePath: payload.relativePath,
              updatedAt: payload.updatedAt
            });
            this.lastPersistedActivePath.set(payload.workspaceId, payload.relativePath);
          }
        }
        this.setPersistError(null);
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error || '未知错误');
        console.error('[local-book] 保存阅读进度失败:', error);
        this.setPersistError(message);
      });
    this.persistQueue = run;
    this.trackTask(run);
  }

  private async searchWorkspace(
    workspace: LocalWorkspaceRecord,
    file: LocalFileRecord,
    keyword: string,
    limit: number
  ): Promise<ParsedSearchResult[]> {
    if (workspace.kind === 'folder') {
      const results: WorkspaceSearchResult[] = await searchInWorkspace(
        workspace.id,
        keyword,
        limit,
        { store: this.store }
      );
      return results.map((result) => ({
        relativePath: result.relativePath,
        chapterIndex: result.chapterIndex,
        chapterTitle: result.chapterTitle,
        pageIndex: result.pageIndex,
        snippet: result.snippet
      }));
    }

    const latest = (await this.store.getFile(workspace.id, file.relativePath)) ?? file;
    return searchInBook(latest, keyword)
      .slice(0, limit)
      .map((result) => ({
        relativePath: latest.relativePath,
        chapterIndex: result.chapterIndex,
        chapterTitle: result.chapterTitle,
        pageIndex: result.pageIndex,
        snippet: result.snippet
      }));
  }

  private setPersistError(message: string | null): void {
    if (this.persistError === message) return;
    this.persistError = message;
    this.notifyState();
  }

  private trackTask<T>(promise: Promise<T>): Promise<T> {
    this.tasks.add(promise as Promise<unknown>);
    const cleanup = () => {
      this.tasks.delete(promise as Promise<unknown>);
    };
    promise.then(cleanup, cleanup);
    return promise;
  }

  private notifyState(): void {
    if (this.listeners.size === 0) return;
    const state = this.getState();
    for (const listener of this.listeners) {
      try {
        listener(state);
      } catch {
        // Isolate UI subscriber failures from adapter state updates.
      }
    }
  }
}

export function createLocalBookAdapter(options?: LocalBookAdapterOptions): LocalBookAdapter {
  return new LocalBookAdapter(options);
}
