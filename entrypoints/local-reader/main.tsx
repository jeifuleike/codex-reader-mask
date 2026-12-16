import { render } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { LocalBookAdapter } from '../../src/adapters/local-book';
import {
  type LocalFileRecord,
  type LocalWorkspaceRecord,
  type LocalWorkspaceTreeEntry,
  computeContentHash,
  isDirectoryPickerSupported
} from '../../src/core/local-library';
import {
  DEFAULT_SETTINGS,
  loadLocalMaskPref,
  loadSettings,
  observeSettings
} from '../../src/core/storage';
import { ReaderApp } from '../../src/ui/ReaderApp';
import type { CommandPaletteItem } from '../../src/ui/components/CommandPalette';
import '../../src/styles/tokens.css';
import '../../src/styles/layout.css';
import '../../src/styles/feed.css';
import '../../src/styles/composer.css';
import '../../src/styles/boss-overlay.css';
import './local-reader.css';

const adapter = new LocalBookAdapter({
  autoContinueFiles: false,
  pageMaxChars: DEFAULT_SETTINGS.pageMaxChars,
  persistDelayMs: 600
});

interface TreeProps {
  entries: readonly LocalWorkspaceTreeEntry[];
  activePath?: string;
  highlightedPath?: string | null;
  depth: number;
  masked: boolean;
  collapsed: Set<string>;
  onToggleFolder: (path: string) => void;
  onSelectFile: (relativePath: string) => void;
}

function maskedSlug(seed: string, prefix: string): string {
  return `${prefix}-${computeContentHash(seed).slice(0, 6)}`;
}

function fileDisplayLabel(entry: LocalWorkspaceTreeEntry, masked: boolean): string {
  if (!masked) return entry.name;
  return `${maskedSlug(entry.relativePath, 'mod')}.ts`;
}

function TreeView({
  entries,
  activePath,
  highlightedPath,
  depth,
  masked,
  collapsed,
  onToggleFolder,
  onSelectFile
}: TreeProps) {
  return (
    <div class="lr-tree-level" data-depth={String(depth)}>
      {entries.map((entry) => {
        const isFolder = entry.kind === 'folder';
        const isCollapsed = collapsed.has(entry.relativePath);
        const isHighlighted = !isFolder && entry.relativePath === highlightedPath;
        const label = isFolder
          ? masked
            ? maskedSlug(entry.relativePath, 'pkg')
            : entry.name
          : fileDisplayLabel(entry, masked);
        return (
          <div key={entry.relativePath} class="lr-tree-node">
            <button
              type="button"
              class={
                isFolder
                  ? 'lr-tree-row lr-tree-folder'
                  : [
                      'lr-tree-row',
                      'lr-tree-file',
                      entry.relativePath === activePath ? 'is-active' : '',
                      isHighlighted ? 'is-just-imported' : ''
                    ]
                      .filter(Boolean)
                      .join(' ')
              }
              style={{ paddingLeft: `${10 + depth * 14}px` }}
              title={label}
              aria-expanded={isFolder ? !isCollapsed : undefined}
              onClick={() => {
                if (isFolder) onToggleFolder(entry.relativePath);
                else onSelectFile(entry.relativePath);
              }}
            >
              <span class="lr-tree-glyph" aria-hidden="true">
                {isFolder ? (isCollapsed ? '▸' : '▾') : '·'}
              </span>
              <span class="lr-tree-label">{label}</span>
            </button>
            {isFolder && !isCollapsed && entry.children && entry.children.length > 0 && (
              <TreeView
                entries={entry.children}
                activePath={activePath}
                highlightedPath={highlightedPath}
                depth={depth + 1}
                masked={masked}
                collapsed={collapsed}
                onToggleFolder={onToggleFolder}
                onSelectFile={onSelectFile}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function filterTree(
  entries: readonly LocalWorkspaceTreeEntry[],
  keyword: string
): LocalWorkspaceTreeEntry[] {
  const needle = keyword.trim().toLowerCase();
  if (!needle) return [...entries];
  const result: LocalWorkspaceTreeEntry[] = [];
  for (const entry of entries) {
    if (entry.kind === 'file') {
      if (entry.name.toLowerCase().includes(needle)) result.push(entry);
      continue;
    }
    const children = filterTree(entry.children ?? [], keyword);
    if (children.length > 0 || entry.name.toLowerCase().includes(needle)) {
      result.push({ ...entry, children });
    }
  }
  return result;
}

function buildOutline(file: LocalFileRecord | null) {
  if (!file) return [];
  return file.chapters.map((chapter, index) => ({
    index,
    title: chapter.title || `Section ${index + 1}`,
    active: index === file.currentChapterIndex
  }));
}

interface WorkspaceDrawerProps {
  open: boolean;
  onClose: () => void;
  workspace: LocalWorkspaceRecord | null;
  file: LocalFileRecord | null;
  highlightedPath: string | null;
  workspaces: readonly LocalWorkspaceRecord[];
  activeChapterIndex: number;
  masked: boolean;
  liveSupported: boolean;
  busy: string | null;
  notice: string | null;
  onSelectFile: (relativePath: string) => void;
  onSelectChapter: (index: number) => void;
  onPickFile: () => void;
  onPickFolder: () => void;
  onLinkDirectory: () => void;
  onRefresh: () => void;
  onReauthorize: () => void;
  onOpenWorkspace: (workspaceId: string) => void;
}

function WorkspaceDrawer({
  open,
  onClose,
  workspace,
  file,
  highlightedPath,
  workspaces,
  activeChapterIndex,
  masked,
  liveSupported,
  busy,
  notice,
  onSelectFile,
  onSelectChapter,
  onPickFile,
  onPickFolder,
  onLinkDirectory,
  onRefresh,
  onReauthorize,
  onOpenWorkspace
}: WorkspaceDrawerProps) {
  const [view, setView] = useState<'files' | 'outline'>('files');
  const [filter, setFilter] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  // Close drawer on Escape before ReaderApp's double-Esc boss key handler sees it.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.key === 'Escape' || e.code === 'Escape') && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose, open]);

  const entries = filterTree(workspace?.tree ?? [], filter);
  const outline = buildOutline(file);
  const isLive = workspace?.syncMode === 'live-handle';

  if (!open) return null;

  const toggleFolder = (path: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  return (
    <div class="lr-drawer-backdrop" role="presentation" onPointerDown={onClose}>
      <aside
        class="lr-drawer"
        aria-label="Workspace 抽屉"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div class="lr-drawer-head">
          <div>
            <div class="lr-drawer-title">Workspace</div>
            <div class="lr-drawer-sub">
              {workspace
                ? `${masked ? maskedSlug(workspace.id, 'workspace') : workspace.name} · ${
                    isLive
                      ? '本地目录实时关联'
                      : workspace.kind === 'folder'
                        ? '快照文件夹'
                        : '单文件'
                  }`
                : '尚未打开本地书籍或文件夹'}
            </div>
          </div>
          <button
            type="button"
            class="lr-drawer-close"
            aria-label="关闭工作区抽屉"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div class="lr-drawer-actions">
          <button type="button" class="lr-btn" disabled={busy !== null} onClick={onPickFile}>
            {busy === 'file' ? '解析中…' : '打开文件'}
          </button>
          <button type="button" class="lr-btn" disabled={busy !== null} onClick={onPickFolder}>
            {busy === 'folder' ? '导入中…' : '导入文件夹'}
          </button>
          {liveSupported && (
            <button type="button" class="lr-btn" disabled={busy !== null} onClick={onLinkDirectory}>
              {busy === 'live' ? '关联中…' : '关联本地目录'}
            </button>
          )}
        </div>

        {busy && (
          <div class="lr-drawer-notice">{busy === 'refresh' ? '正在刷新目录…' : '正在读取…'}</div>
        )}
        {notice && <div class="lr-drawer-notice">{notice}</div>}

        {workspace && (
          <div class="lr-drawer-workspace-meta">
            <div class="lr-workspace-pill">
              {workspace.kind === 'folder' ? '文件夹工作区' : '单文件'} ·{' '}
              {isLive ? '关联目录（自动同步）' : '快照导入（离线可用）'}
            </div>
            {isLive && (
              <div class="lr-drawer-inline-actions">
                <button
                  type="button"
                  class="lr-btn lr-btn-mini"
                  disabled={busy !== null}
                  onClick={onRefresh}
                >
                  一键刷新
                </button>
                <button
                  type="button"
                  class="lr-btn lr-btn-mini"
                  disabled={busy !== null}
                  onClick={onReauthorize}
                >
                  一键重授权
                </button>
              </div>
            )}
          </div>
        )}

        {workspaces.length > 0 && (
          <div class="lr-workspace-switcher">
            <label class="lr-workspace-switcher-label" for="lr-workspace-select">
              已导入工作区
            </label>
            <select
              id="lr-workspace-select"
              class="lr-select"
              value={workspace?.id ?? ''}
              onChange={(event) => {
                const value = (event.target as HTMLSelectElement).value;
                if (value) onOpenWorkspace(value);
              }}
            >
              {workspaces.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} ({item.kind === 'folder' ? '文件夹' : '文件'})
                </option>
              ))}
            </select>
          </div>
        )}

        <div class="lr-drawer-tabs" role="tablist" aria-label="工作区视图">
          <button
            type="button"
            role="tab"
            aria-selected={view === 'files'}
            class={view === 'files' ? 'lr-tab is-active' : 'lr-tab'}
            onClick={() => setView('files')}
          >
            Files
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'outline'}
            class={view === 'outline' ? 'lr-tab is-active' : 'lr-tab'}
            onClick={() => setView('outline')}
          >
            Outline
          </button>
        </div>

        {view === 'files' ? (
          <div class="lr-drawer-body">
            <input
              type="search"
              class="lr-filter-input"
              placeholder="过滤文件名…"
              value={filter}
              onInput={(event) => setFilter((event.target as HTMLInputElement).value)}
            />
            {entries.length > 0 ? (
              <TreeView
                entries={entries}
                activePath={file?.relativePath}
                highlightedPath={highlightedPath}
                depth={0}
                masked={masked}
                collapsed={collapsed}
                onToggleFolder={toggleFolder}
                onSelectFile={onSelectFile}
              />
            ) : (
              <div class="lr-drawer-empty">
                {workspace
                  ? '没有匹配的文件'
                  : '拖入或选择 .md / .txt / .epub / .mobi / .azw3 文件与文件夹开始阅读'}
              </div>
            )}
          </div>
        ) : (
          <div class="lr-drawer-body">
            {outline.length > 0 ? (
              outline.map((chapter) => (
                <button
                  key={`${chapter.index}-${chapter.title}`}
                  type="button"
                  class={
                    chapter.index === activeChapterIndex
                      ? 'lr-outline-item is-active'
                      : 'lr-outline-item'
                  }
                  title={chapter.title}
                  onClick={() => onSelectChapter(chapter.index)}
                >
                  {chapter.title}
                </button>
              ))
            ) : (
              <div class="lr-drawer-empty">当前文件暂无章节大纲</div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}

function LocalReaderApp() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [workspace, setWorkspace] = useState<LocalWorkspaceRecord | null>(null);
  const [file, setFile] = useState<LocalFileRecord | null>(null);
  const [workspaces, setWorkspaces] = useState<LocalWorkspaceRecord[]>([]);
  const [chapterIndex, setChapterIndex] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [highlightedPath, setHighlightedPath] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [masked, setMasked] = useState<boolean>(() => loadLocalMaskPref());
  const [liveSupported, setLiveSupported] = useState(false);
  const [orderedPaths, setOrderedPaths] = useState<string[]>([]);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPersistErrorRef = useRef<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    folderInputRef.current?.setAttribute('webkitdirectory', 'true');
    folderInputRef.current?.setAttribute('directory', 'true');
  }, []);

  useEffect(() => {
    const sync = () => {
      const state = adapter.getState();
      setWorkspace(state.workspace);
      setFile(state.file);
      setChapterIndex(state.chapterIndex);
      setOrderedPaths(state.orderedPaths);
      if (state.persistError && state.persistError !== lastPersistErrorRef.current) {
        showNotice(`保存阅读进度失败：${state.persistError}`);
      }
      lastPersistErrorRef.current = state.persistError;
    };
    const unsubscribe = adapter.subscribe(sync);
    sync();

    setLiveSupported(isDirectoryPickerSupported());

    void loadSettings().then((loaded) => {
      setMasked(loaded.maskChapters);
      adapter.setPageMaxChars(loaded.pageMaxChars);
    });
    const stopObserveSettings = observeSettings((next) => {
      setMasked(next.maskChapters);
      adapter.setPageMaxChars(next.pageMaxChars);
    });

    return () => {
      unsubscribe();
      stopObserveSettings();
    };
  }, []);

  const flashImportedFile = (relativePath: string | undefined) => {
    if (!relativePath) return;
    setHighlightedPath(relativePath);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      highlightTimerRef.current = null;
      setHighlightedPath((prev) => (prev === relativePath ? null : prev));
    }, 2200);
  };

  const showNotice = (message: string) => {
    setNotice(message);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => {
      noticeTimerRef.current = null;
      setNotice((prev) => (prev === message ? null : prev));
    }, 3200);
  };

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  const refreshWorkspaces = async () => {
    try {
      setWorkspaces(await adapter.listWorkspaces());
    } catch {
      setWorkspaces([]);
    }
  };

  const handlePickFile = () => fileInputRef.current?.click();
  const handlePickFolder = () => folderInputRef.current?.click();

  const handleFileChange = async (event: Event) => {
    const input = event.target as HTMLInputElement;
    const picked = input.files ? Array.from(input.files as ArrayLike<File>) : [];
    input.value = '';
    if (picked.length === 0) return;

    setBusy('file');
    try {
      let lastImported: LocalFileRecord | null = null;
      for (const item of picked) {
        lastImported = await adapter.importSingleFile(item);
      }
      await refreshWorkspaces();
      flashImportedFile(lastImported?.relativePath);
      showNotice(`已打开：${picked[picked.length - 1].name}`);
    } catch (error) {
      showNotice(error instanceof Error ? error.message : '无法解析选择的文件');
    } finally {
      setBusy(null);
    }
  };

  const handleFolderChange = async (event: Event) => {
    const input = event.target as HTMLInputElement;
    const picked = input.files ? Array.from(input.files as ArrayLike<File>) : [];
    input.value = '';
    if (picked.length === 0) return;

    setBusy('folder');
    try {
      const result = await adapter.importFolderFiles(picked);
      await refreshWorkspaces();
      flashImportedFile(adapter.getCurrentFile()?.relativePath);
      showNotice(
        `已导入文件夹「${result.workspace.name}」：新增 ${result.added.length}，更新 ${result.updated.length}`
      );
    } catch {
      showNotice('导入文件夹失败，请检查目录内是否存在 .md / .txt / .epub / .mobi / .azw3 文件');
    } finally {
      setBusy(null);
    }
  };

  const handleLinkDirectory = async () => {
    setBusy('live');
    try {
      const result = await adapter.linkLiveDirectory();
      if (!result) {
        showNotice('未能关联本地目录（已取消或浏览器不支持）');
        return;
      }
      await refreshWorkspaces();
      showNotice(`已关联本地目录「${result.workspace.name}」`);
    } catch {
      showNotice('关联本地目录失败');
    } finally {
      setBusy(null);
    }
  };

  const handleRefresh = async () => {
    setBusy('refresh');
    try {
      const result = await adapter.refreshCurrentWorkspace();
      if (!result) {
        showNotice('刷新失败：请重新授权目录或确认目录仍存在');
        return;
      }
      await refreshWorkspaces();
      showNotice(`已刷新：新增 ${result.added.length}，更新 ${result.updated.length}`);
    } catch (error) {
      showNotice(
        error instanceof Error && error.message ? `刷新失败：${error.message}` : '刷新目录失败'
      );
    } finally {
      setBusy(null);
    }
  };

  const handleReauthorize = async () => {
    setBusy('refresh');
    try {
      const ok = await adapter.reauthorizeCurrentWorkspace();
      if (!ok) {
        showNotice('重授权未完成');
        return;
      }
      await refreshWorkspaces();
      showNotice('已重新授权并刷新目录');
    } catch (error) {
      showNotice(
        error instanceof Error && error.message ? `重授权失败：${error.message}` : '重授权失败'
      );
    } finally {
      setBusy(null);
    }
  };

  const handleOpenWorkspace = async (workspaceId: string) => {
    try {
      await adapter.openWorkspace(workspaceId);
    } catch {
      showNotice('打开工作区失败');
    }
  };

  const handleSelectFile = async (relativePath: string) => {
    await adapter.switchFile(relativePath);
  };

  const handleSelectChapter = (index: number) => {
    adapter.selectChapter(index);
  };

  const handleDrop = async (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    const dataTransfer = event.dataTransfer;
    if (!dataTransfer) return;

    setBusy('drop');
    try {
      const result = await adapter.importDropped(dataTransfer);
      if ('workspace' in result) {
        await refreshWorkspaces();
        flashImportedFile(adapter.getCurrentFile()?.relativePath);
        showNotice(`已导入文件夹「${result.workspace.name}」：${result.added.length} 个新文件`);
      } else {
        await refreshWorkspaces();
        flashImportedFile(result.relativePath);
        showNotice(`已打开：${result.name}`);
      }
    } catch (error) {
      showNotice(
        error instanceof Error && error.message
          ? error.message
          : '拖入的内容无法解析（仅支持 .md / .txt / .epub / .mobi / .azw3 与文件夹）'
      );
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    const loadWorkspaces = async () => {
      try {
        const list = await adapter.listWorkspaces();
        setWorkspaces(list);
        const currentId = adapter.getState().workspace?.id;
        if (list.length > 0 && (!currentId || !list.some((item) => item.id === currentId))) {
          await adapter.openWorkspace(list[0].id);
        }
      } catch {
        setWorkspaces([]);
      }
    };
    void loadWorkspaces();
  }, []);

  const filePaletteItems = useMemo<CommandPaletteItem[]>(() => {
    return orderedPaths.map((relativePath) => ({
      id: `file:${relativePath}`,
      group: '文件',
      label: masked ? `${maskedSlug(relativePath, 'mod')}.ts` : relativePath,
      meta: relativePath === file?.relativePath ? '当前' : undefined,
      keywords: relativePath,
      run: () => {
        void adapter.switchFile(relativePath);
      }
    }));
  }, [file?.relativePath, masked, orderedPaths]);

  const emptyWelcome = !file ? (
    <div class="lr-empty-welcome">
      <div class="lr-empty-icon">&gt;_</div>
      <h2 class="lr-empty-title">Codex Local Workspace</h2>
      <p class="lr-empty-desc">
        拖入本地文件或文件夹，或点击下方入口导入（全程本地解析，不上传任何数据）。
      </p>
      <div class="lr-empty-actions">
        <button type="button" class="lr-btn lr-btn-primary" onClick={handlePickFile}>
          打开文件
        </button>
        <button type="button" class="lr-btn" onClick={handlePickFolder}>
          导入文件夹
        </button>
        {liveSupported && (
          <button type="button" class="lr-btn" onClick={handleLinkDirectory}>
            关联本地目录
          </button>
        )}
      </div>
      <div class="lr-empty-formats">支持 .md · .txt · .epub · .mobi · .azw3</div>
    </div>
  ) : undefined;

  return (
    <div
      class={dragging ? 'lr-page is-dragging' : 'lr-page'}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) setDragging(false);
      }}
      onDrop={handleDrop}
    >
      <ReaderApp
        adapter={adapter}
        onAttachClick={() => setDrawerOpen(true)}
        emptyState={emptyWelcome}
        extraPaletteItems={filePaletteItems}
      />
      <div class="lr-toolbar">
        <span class="lr-toolbar-status">
          {file
            ? masked
              ? `${maskedSlug(file.relativePath, 'mod')}.ts`
              : `${workspace?.name ?? ''} / ${file.relativePath}`
            : 'Ready · Drop files to load'}
        </span>
        <button
          type="button"
          class="lr-toolbar-btn"
          title="打开工作区抽屉（文件 / 大纲 / 导入）"
          onClick={() => setDrawerOpen((prev) => !prev)}
        >
          工作区
        </button>
      </div>
      {notice && !drawerOpen && <output class="lr-page-notice">{notice}</output>}
      <input
        ref={fileInputRef}
        id="lr-file-input"
        class="lr-hidden-input"
        type="file"
        accept=".md,.markdown,.txt,.epub,.mobi,.azw3"
        multiple
        onChange={handleFileChange}
      />
      <input
        ref={folderInputRef}
        id="lr-folder-input"
        class="lr-hidden-input"
        type="file"
        multiple
        onChange={handleFolderChange}
      />
      <WorkspaceDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        workspace={workspace}
        file={file}
        highlightedPath={highlightedPath}
        workspaces={workspaces}
        activeChapterIndex={chapterIndex}
        masked={masked}
        liveSupported={liveSupported}
        busy={busy}
        notice={notice}
        onSelectFile={handleSelectFile}
        onSelectChapter={handleSelectChapter}
        onPickFile={handlePickFile}
        onPickFolder={handlePickFolder}
        onLinkDirectory={handleLinkDirectory}
        onRefresh={handleRefresh}
        onReauthorize={handleReauthorize}
        onOpenWorkspace={handleOpenWorkspace}
      />
      {dragging && <div class="lr-drop-overlay">松开以导入本地书籍或文件夹</div>}
    </div>
  );
}

const mountEl = document.getElementById('app');
if (mountEl) {
  render(<LocalReaderApp />, mountEl);
}
