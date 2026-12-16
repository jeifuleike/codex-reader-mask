import { parseEpub } from './epub-parser';
import {
  type FolderScanOptions,
  type FolderSkipRecord,
  type ScannedFolder,
  collectFilesFromDataTransfer,
  compareWorkspaceEntries,
  flattenWorkspaceFiles,
  scanDirectoryHandle,
  scanFileList
} from './folder-scanner';
import { computeContentHash, parseMarkdown } from './md-parser';
import { parseMobi } from './mobi-parser';
import { type LocalLibraryStore, localLibraryStore, makeFileId } from './store';
import { decodeTxtBytes, parseTxt } from './txt-parser';
import type {
  LocalFileRecord,
  LocalParsedDocument,
  LocalSyncMode,
  LocalWorkspaceRecord,
  LocalWorkspaceTreeEntry
} from './types';

export interface WorkspaceProgress {
  processed: number;
  total: number;
  currentPath: string;
}

export type WorkspaceProgressCallback = (progress: WorkspaceProgress) => void;

export interface WorkspaceSyncResult {
  workspace: LocalWorkspaceRecord;
  files: LocalFileRecord[];
  skipped: FolderSkipRecord[];
  added: string[];
  updated: string[];
  unchanged: string[];
  removed: string[];
}

export interface ImportFolderOptions {
  name?: string;
  workspaceId?: string;
  onProgress?: WorkspaceProgressCallback;
  scanOptions?: FolderScanOptions;
}

export interface RefreshLiveWorkspaceOptions {
  onProgress?: WorkspaceProgressCallback;
  scanOptions?: FolderScanOptions;
}

export type DirectoryPicker = (options: {
  mode: 'read' | 'readwrite';
}) => Promise<FileSystemDirectoryHandle>;

export interface LinkLiveDirectoryOptions extends ImportFolderOptions {
  directoryPicker?: DirectoryPicker;
}

export interface LocalWorkspaceManagerOptions {
  store?: LocalLibraryStore;
  now?: () => number;
  directoryPicker?: DirectoryPicker;
}

interface ParsedLocalFile {
  doc: LocalParsedDocument;
  contentHash: string;
}

interface PermissionCapableHandle {
  queryPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>;
}

const READ_PERMISSION_DESCRIPTOR = { mode: 'read' as const };
const storeSyncQueues = new WeakMap<LocalLibraryStore, Promise<void>>();

async function withStoreSyncLock<T>(store: LocalLibraryStore, task: () => Promise<T>): Promise<T> {
  const previous = storeSyncQueues.get(store) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => current);
  storeSyncQueues.set(store, tail);

  await previous;
  try {
    return await task();
  } finally {
    release();
    if (storeSyncQueues.get(store) === tail) {
      storeSyncQueues.delete(store);
    }
  }
}

export function makeWorkspaceId(syncMode: LocalSyncMode, name: string): string {
  return `${syncMode === 'live-handle' ? 'live' : 'snapshot'}:${name}`;
}

function isCompatibleFolderWorkspace(
  workspace: LocalWorkspaceRecord | null | undefined,
  syncMode: LocalSyncMode
): workspace is LocalWorkspaceRecord {
  return Boolean(workspace && workspace.kind === 'folder' && workspace.syncMode === syncMode);
}

export function isDirectoryPickerSupported(): boolean {
  const scope = globalThis as { showDirectoryPicker?: unknown };
  return typeof scope.showDirectoryPicker === 'function';
}

export async function pickDirectoryHandle(
  picker?: DirectoryPicker
): Promise<FileSystemDirectoryHandle | null> {
  const scope = globalThis as { showDirectoryPicker?: DirectoryPicker };
  const pick = picker ?? scope.showDirectoryPicker;
  if (typeof pick !== 'function') return null;
  try {
    return await pick({ mode: 'read' });
  } catch {
    return null;
  }
}

export async function ensureDirectoryPermission(
  handle: FileSystemDirectoryHandle
): Promise<boolean> {
  if (!handle) return false;
  const candidate = handle as unknown as PermissionCapableHandle;
  const hasQuery = typeof candidate.queryPermission === 'function';
  const hasRequest = typeof candidate.requestPermission === 'function';
  if (!hasQuery && !hasRequest) return true;

  try {
    if (hasQuery) {
      const state = await candidate.queryPermission?.(READ_PERMISSION_DESCRIPTOR);
      if (state === 'granted') return true;
      if (!hasRequest) return false;
    }
    if (hasRequest) {
      const state = await candidate.requestPermission?.(READ_PERMISSION_DESCRIPTOR);
      return state === 'granted';
    }
  } catch {
    return false;
  }
  return false;
}

function hashParsedDocument(doc: LocalParsedDocument): string {
  const sample = doc.chapters
    .map((chapter) => `${chapter.title}\n${chapter.blocks.length}:${chapter.charCount}`)
    .join('\n');
  return computeContentHash(`${doc.title ?? ''}\n${doc.charCount}\n${sample}`);
}

async function parseLocalFile(file: File, name: string): Promise<ParsedLocalFile> {
  const lower = name.toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
    const text = await file.text();
    return { doc: parseMarkdown(text), contentHash: computeContentHash(text) };
  }
  const buffer = await file.arrayBuffer();
  if (lower.endsWith('.epub')) {
    const doc = await parseEpub(buffer);
    return { doc, contentHash: hashParsedDocument(doc) };
  }
  if (lower.endsWith('.mobi') || lower.endsWith('.azw3')) {
    const doc = parseMobi(buffer);
    return { doc, contentHash: hashParsedDocument(doc) };
  }
  const decoded = decodeTxtBytes(new Uint8Array(buffer));
  return { doc: parseTxt(decoded.text), contentHash: computeContentHash(decoded.text) };
}

function mergePreservedTreeEntries(
  scanned: readonly LocalWorkspaceTreeEntry[],
  previous: readonly LocalWorkspaceTreeEntry[],
  shouldPreserve: (relativePath: string) => boolean
): LocalWorkspaceTreeEntry[] {
  const result = scanned.map((entry) => ({
    ...entry,
    ...(entry.children ? { children: [...entry.children] } : {})
  }));
  const byPath = new Map(result.map((entry) => [entry.relativePath, entry]));

  for (const old of previous) {
    if (shouldPreserve(old.relativePath)) {
      const existing = byPath.get(old.relativePath);
      if (!existing) {
        const copy = {
          ...old,
          ...(old.children ? { children: [...old.children] } : {})
        };
        result.push(copy);
        byPath.set(copy.relativePath, copy);
      } else if (existing.kind === 'folder' && old.kind === 'folder') {
        existing.children = mergePreservedTreeEntries(
          existing.children ?? [],
          old.children ?? [],
          () => true
        );
      }
      continue;
    }

    if (old.kind !== 'folder' || !old.children?.length) continue;
    const existingFolder = byPath.get(old.relativePath);
    if (existingFolder) {
      if (existingFolder.kind !== 'folder') continue;
      existingFolder.children = mergePreservedTreeEntries(
        existingFolder.children ?? [],
        old.children,
        shouldPreserve
      );
      continue;
    }
    const preservedChildren = mergePreservedTreeEntries([], old.children, shouldPreserve);
    if (preservedChildren.length > 0) {
      const folder: LocalWorkspaceTreeEntry = { ...old, children: preservedChildren };
      result.push(folder);
      byPath.set(folder.relativePath, folder);
    }
  }

  return result.sort(compareWorkspaceEntries);
}

export class LocalWorkspaceManager {
  private readonly store: LocalLibraryStore;
  private readonly now: () => number;
  private readonly directoryPicker?: DirectoryPicker;

  constructor(options: LocalWorkspaceManagerOptions = {}) {
    this.store = options.store ?? localLibraryStore;
    this.now = options.now ?? (() => Date.now());
    this.directoryPicker = options.directoryPicker;
  }

  private async allocateWorkspaceId(
    preferredId: string | undefined,
    syncMode: LocalSyncMode,
    name: string
  ): Promise<string> {
    if (preferredId) {
      const existing = await this.store.getWorkspace(preferredId);
      if (!existing) return preferredId;
    }
    const canonical = makeWorkspaceId(syncMode, name);
    const occupied = await this.store.getWorkspace(canonical);
    if (!occupied) return canonical;
    let suffix = 2;
    while (suffix < 1000) {
      const candidate = `${canonical}~${suffix}`;
      if (!(await this.store.getWorkspace(candidate))) return candidate;
      suffix += 1;
    }
    return `${canonical}~${this.now()}`;
  }

  private async resolveWorkspace(
    syncMode: LocalSyncMode,
    name: string,
    workspaceId?: string
  ): Promise<LocalWorkspaceRecord | null> {
    if (workspaceId) {
      const byId = await this.store.getWorkspace(workspaceId);
      if (isCompatibleFolderWorkspace(byId, syncMode)) return byId;
    }
    const workspaces = await this.store.listWorkspaces();
    return (
      workspaces.find(
        (item) => isCompatibleFolderWorkspace(item, syncMode) && item.name === name
      ) ?? null
    );
  }

  private async syncScannedFolder(
    scanned: ScannedFolder,
    params: {
      syncMode: LocalSyncMode;
      name: string;
      workspaceId?: string;
      dirHandle?: FileSystemDirectoryHandle;
      onProgress?: WorkspaceProgressCallback;
    }
  ): Promise<WorkspaceSyncResult> {
    return withStoreSyncLock(this.store, async () => {
      const resolvedPrevious = await this.resolveWorkspace(
        params.syncMode,
        params.name,
        params.workspaceId
      );
      const existingWorkspace = isCompatibleFolderWorkspace(resolvedPrevious, params.syncMode)
        ? resolvedPrevious
        : null;
      let workspaceId = existingWorkspace?.id;
      if (!workspaceId) {
        workspaceId = await this.allocateWorkspaceId(
          params.workspaceId,
          params.syncMode,
          params.name
        );
      }

      const existingFiles = existingWorkspace
        ? await this.store.listFiles(existingWorkspace.id)
        : [];
      const existingByPath = new Map(existingFiles.map((file) => [file.relativePath, file]));

      const files: LocalFileRecord[] = [];
      const added: string[] = [];
      const updated: string[] = [];
      const unchanged: string[] = [];
      const removed: string[] = [];
      const readErrors: FolderSkipRecord[] = [];
      const total = scanned.files.length;
      let processed = 0;

      const report = (currentPath: string) => {
        processed += 1;
        params.onProgress?.({ processed, total, currentPath });
      };

      for (const entry of scanned.files) {
        let parsed: ParsedLocalFile;
        try {
          parsed = await parseLocalFile(entry.file, entry.name);
        } catch {
          readErrors.push({ relativePath: entry.relativePath, reason: 'read-error' });
          report(entry.relativePath);
          continue;
        }

        const existing = existingByPath.get(entry.relativePath);
        if (existing && existing.contentHash === parsed.contentHash) {
          unchanged.push(entry.relativePath);
          files.push(existing);
          report(entry.relativePath);
          continue;
        }

        const record: LocalFileRecord = {
          id: existing?.id ?? makeFileId(workspaceId, entry.relativePath),
          workspaceId,
          relativePath: entry.relativePath,
          name: entry.name,
          ...(parsed.doc.title ? { title: parsed.doc.title } : {}),
          chapters: parsed.doc.chapters,
          contentHash: parsed.contentHash,
          charCount: parsed.doc.charCount,
          currentChapterIndex: existing?.currentChapterIndex ?? 0,
          currentPageIndex: existing?.currentPageIndex ?? 0,
          updatedAt: this.now()
        };
        const saved = await this.store.saveFile(record, {
          applyHashProgress: true,
          preserveLatestProgress: true
        });
        files.push(saved);
        if (existing) {
          updated.push(entry.relativePath);
        } else {
          added.push(entry.relativePath);
        }
        report(entry.relativePath);
      }

      const rootScanFailed =
        scanned.skipped.some(
          (item) => item.reason === 'read-error' && item.isRootFailure === true
        ) &&
        scanned.files.length === 0 &&
        scanned.tree.length === 0;
      const failedScanPaths = [
        ...scanned.skipped
          .filter((item) => item.reason === 'read-error')
          .map((item) => item.relativePath),
        ...readErrors.map((item) => item.relativePath)
      ];
      const isCoveredByFailedPath = (relativePath: string): boolean => {
        if (rootScanFailed) return true;
        return failedScanPaths.some(
          (failedPath) =>
            failedPath.length > 0 &&
            (relativePath === failedPath || relativePath.startsWith(`${failedPath}/`))
        );
      };

      const presentPaths = new Set([
        ...scanned.files.map((entry) => entry.relativePath),
        ...readErrors.map((item) => item.relativePath)
      ]);
      for (const existing of existingFiles) {
        if (presentPaths.has(existing.relativePath)) continue;
        if (isCoveredByFailedPath(existing.relativePath)) continue;
        await this.store.deleteFile(workspaceId, existing.relativePath);
        removed.push(existing.relativePath);
      }

      const existingTreeEntries = existingWorkspace?.tree ?? [];
      const mergedTree = mergePreservedTreeEntries(
        scanned.tree,
        existingTreeEntries,
        isCoveredByFailedPath
      );

      const flattened = flattenWorkspaceFiles(mergedTree);
      const previousActive = existingWorkspace?.lastActiveFilePath;
      const lastActiveFilePath =
        previousActive && flattened.includes(previousActive)
          ? previousActive
          : (flattened[0] ?? undefined);
      const dirHandle =
        params.syncMode === 'live-handle'
          ? (params.dirHandle ?? existingWorkspace?.dirHandle)
          : undefined;

      const workspace: LocalWorkspaceRecord = {
        id: workspaceId,
        name: params.name,
        kind: 'folder',
        syncMode: params.syncMode,
        ...(dirHandle ? { dirHandle } : {}),
        tree: mergedTree,
        ...(lastActiveFilePath ? { lastActiveFilePath } : {}),
        updatedAt: this.now()
      };
      const savedWorkspace = await this.store.saveWorkspace(workspace);

      const skipped = [...scanned.skipped, ...readErrors].sort((a, b) =>
        a.relativePath.localeCompare(b.relativePath)
      );

      return {
        workspace: savedWorkspace,
        files,
        skipped,
        added,
        updated,
        unchanged,
        removed
      };
    });
  }

  async importScannedFolder(
    scanned: ScannedFolder,
    options: ImportFolderOptions = {}
  ): Promise<WorkspaceSyncResult> {
    const name = options.name?.trim() || scanned.rootName || '本地文件夹';
    return this.syncScannedFolder(scanned, {
      syncMode: 'snapshot',
      name,
      workspaceId: options.workspaceId,
      onProgress: options.onProgress
    });
  }

  async importFolderSnapshot(
    files: FileList | readonly File[],
    options: ImportFolderOptions = {}
  ): Promise<WorkspaceSyncResult> {
    const scanned = scanFileList(files, options.scanOptions);
    return this.importScannedFolder(scanned, options);
  }

  async importDroppedFolder(
    dataTransfer: DataTransfer,
    options: ImportFolderOptions = {}
  ): Promise<WorkspaceSyncResult> {
    const scanned = await collectFilesFromDataTransfer(dataTransfer, options.scanOptions);
    return this.importScannedFolder(scanned, options);
  }

  async linkLiveDirectory(
    options: LinkLiveDirectoryOptions = {}
  ): Promise<WorkspaceSyncResult | null> {
    const picker = options.directoryPicker ?? this.directoryPicker;
    if (!picker && !isDirectoryPickerSupported()) return null;

    const handle = await pickDirectoryHandle(picker);
    if (!handle) return null;
    if (!(await ensureDirectoryPermission(handle))) return null;

    try {
      const scanned = await scanDirectoryHandle(handle, options.scanOptions);
      const name = options.name?.trim() || scanned.rootName || handle.name || '本地文件夹';
      return await this.syncScannedFolder(scanned, {
        syncMode: 'live-handle',
        name,
        workspaceId: options.workspaceId,
        dirHandle: handle,
        onProgress: options.onProgress
      });
    } catch {
      return null;
    }
  }

  async refreshLiveWorkspace(
    workspaceId: string,
    options: RefreshLiveWorkspaceOptions = {}
  ): Promise<WorkspaceSyncResult | null> {
    const workspace = await this.store.getWorkspace(workspaceId);
    if (!isCompatibleFolderWorkspace(workspace, 'live-handle') || !workspace.dirHandle) return null;
    if (!(await ensureDirectoryPermission(workspace.dirHandle))) return null;

    try {
      const scanned = await scanDirectoryHandle(workspace.dirHandle, options.scanOptions);
      return await this.syncScannedFolder(scanned, {
        syncMode: 'live-handle',
        name: workspace.name,
        workspaceId: workspace.id,
        dirHandle: workspace.dirHandle,
        onProgress: options.onProgress
      });
    } catch {
      return null;
    }
  }
}

export const localWorkspaceManager = new LocalWorkspaceManager();

export function importFolderSnapshot(
  files: FileList | readonly File[],
  options: ImportFolderOptions = {}
): Promise<WorkspaceSyncResult> {
  return localWorkspaceManager.importFolderSnapshot(files, options);
}

export function importDroppedFolder(
  dataTransfer: DataTransfer,
  options: ImportFolderOptions = {}
): Promise<WorkspaceSyncResult> {
  return localWorkspaceManager.importDroppedFolder(dataTransfer, options);
}

export function linkLiveDirectory(
  options: LinkLiveDirectoryOptions = {}
): Promise<WorkspaceSyncResult | null> {
  return localWorkspaceManager.linkLiveDirectory(options);
}

export function refreshLiveWorkspace(
  workspaceId: string,
  options: RefreshLiveWorkspaceOptions = {}
): Promise<WorkspaceSyncResult | null> {
  return localWorkspaceManager.refreshLiveWorkspace(workspaceId, options);
}
