import type { LocalWorkspaceTreeEntry } from './types';

export const IGNORED_DIRECTORY_NAMES: ReadonlySet<string> = new Set([
  '.git',
  'node_modules',
  '.obsidian',
  '.trash',
  '__MACOSX'
]);

export const SUPPORTED_LOCAL_EXTENSIONS = [
  '.md',
  '.markdown',
  '.txt',
  '.epub',
  '.mobi',
  '.azw3'
] as const;
export const LOCAL_MAX_FILE_BYTES = 20 * 1024 * 1024;

export type FolderSkipReason =
  | 'ignored-directory'
  | 'hidden-entry'
  | 'unsupported-type'
  | 'too-large'
  | 'read-error';

export interface FolderSkipRecord {
  relativePath: string;
  reason: FolderSkipReason;
  size?: number;
  isRootFailure?: boolean;
}

export interface ScannedFolderFile {
  file: File;
  relativePath: string;
  name: string;
  size: number;
  lastModified: number;
}

export interface ScannedFolder {
  files: ScannedFolderFile[];
  skipped: FolderSkipRecord[];
  tree: LocalWorkspaceTreeEntry[];
  rootName?: string;
}

export interface FolderScanOptions {
  maxFileBytes?: number;
  ignoredDirectoryNames?: ReadonlySet<string>;
}

interface RawFileCandidate {
  file: File;
  rawPath: string;
}

interface TreeNode {
  name: string;
  relativePath: string;
  kind: 'file' | 'folder';
  size?: number;
  lastModified?: number;
  children: Map<string, TreeNode>;
}

const naturalCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

export function compareNaturalText(a: string, b: string): number {
  return naturalCollator.compare(a, b);
}

export function normalizeRelativePath(input: string): string {
  return input
    .replace(/\\/g, '/')
    .split('/')
    .filter((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
    .join('/');
}

export function isIgnoredSegment(
  segment: string,
  ignored: ReadonlySet<string> = IGNORED_DIRECTORY_NAMES
): boolean {
  if (!segment) return true;
  return ignored.has(segment) || segment.startsWith('.');
}

export function isSupportedLocalFile(name: string): boolean {
  const lower = name.toLowerCase();
  return SUPPORTED_LOCAL_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

export function classifyFolderEntry(
  relativePath: string,
  size?: number,
  options: FolderScanOptions = {}
): FolderSkipRecord | null {
  const normalized = normalizeRelativePath(relativePath);
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0) return { relativePath: normalized, reason: 'hidden-entry' };

  const ignored = options.ignoredDirectoryNames ?? IGNORED_DIRECTORY_NAMES;
  const directories = segments.slice(0, -1);
  if (directories.some((segment) => isIgnoredSegment(segment, ignored))) {
    return { relativePath: normalized, reason: 'ignored-directory' };
  }

  const name = segments[segments.length - 1];
  if (isIgnoredSegment(name, ignored)) {
    return { relativePath: normalized, reason: 'hidden-entry' };
  }
  if (!isSupportedLocalFile(name)) {
    return { relativePath: normalized, reason: 'unsupported-type' };
  }

  const maxBytes = options.maxFileBytes ?? LOCAL_MAX_FILE_BYTES;
  if (typeof size === 'number' && size > maxBytes) {
    return { relativePath: normalized, reason: 'too-large', size };
  }
  return null;
}

function pinnedRank(name: string): number {
  const lower = name.toLowerCase();
  if (lower === 'readme.md') return 0;
  if (lower === '00-入口.md') return 1;
  return 2;
}

export function compareWorkspaceEntries(
  a: LocalWorkspaceTreeEntry,
  b: LocalWorkspaceTreeEntry
): number {
  if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
  if (a.kind === 'file') {
    const rankDiff = pinnedRank(a.name) - pinnedRank(b.name);
    if (rankDiff !== 0) return rankDiff;
  }
  return compareNaturalText(a.name, b.name);
}

function createTreeNode(
  name: string,
  relativePath: string,
  kind: 'file' | 'folder',
  meta?: { size?: number; lastModified?: number }
): TreeNode {
  return {
    name,
    relativePath,
    kind,
    ...(meta?.size !== undefined ? { size: meta.size } : {}),
    ...(meta?.lastModified !== undefined ? { lastModified: meta.lastModified } : {}),
    children: new Map()
  };
}

function toTreeEntries(nodes: readonly TreeNode[]): LocalWorkspaceTreeEntry[] {
  return nodes
    .map((node) => {
      const entry: LocalWorkspaceTreeEntry = {
        relativePath: node.relativePath,
        name: node.name,
        kind: node.kind,
        ...(node.size !== undefined ? { size: node.size } : {}),
        ...(node.lastModified !== undefined ? { lastModified: node.lastModified } : {})
      };
      if (node.kind === 'folder' && node.children.size > 0) {
        entry.children = toTreeEntries(Array.from(node.children.values()));
      }
      return entry;
    })
    .sort(compareWorkspaceEntries);
}

export function buildWorkspaceTree(
  files: readonly Pick<ScannedFolderFile, 'relativePath' | 'size' | 'lastModified'>[]
): LocalWorkspaceTreeEntry[] {
  const root = new Map<string, TreeNode>();

  for (const file of files) {
    const segments = normalizeRelativePath(file.relativePath).split('/').filter(Boolean);
    if (segments.length === 0) continue;

    let current = root;
    let prefix = '';
    for (let i = 0; i < segments.length; i += 1) {
      const segment = segments[i];
      prefix = prefix ? `${prefix}/${segment}` : segment;
      const isFile = i === segments.length - 1;
      let node = current.get(segment);
      if (!node) {
        node = createTreeNode(
          segment,
          prefix,
          isFile ? 'file' : 'folder',
          isFile ? { size: file.size, lastModified: file.lastModified } : undefined
        );
        current.set(segment, node);
      } else if (isFile) {
        node.size = file.size;
        node.lastModified = file.lastModified;
      }
      current = node.children;
    }
  }

  return toTreeEntries(Array.from(root.values()));
}

export function flattenWorkspaceFiles(tree: readonly LocalWorkspaceTreeEntry[]): string[] {
  const result: string[] = [];
  const walk = (entries: readonly LocalWorkspaceTreeEntry[]) => {
    const ordered = [...entries].sort(compareWorkspaceEntries);
    for (const entry of ordered) {
      if (entry.kind === 'file') {
        result.push(entry.relativePath);
      } else if (entry.children && entry.children.length > 0) {
        walk(entry.children);
      }
    }
  };
  walk(tree);
  return result;
}

function detectCommonRootName(candidates: readonly RawFileCandidate[]): string | null {
  const roots = new Set<string>();
  for (const candidate of candidates) {
    if (!candidate.rawPath.includes('/')) return null;
    roots.add(candidate.rawPath.split('/')[0]);
    if (roots.size > 1) return null;
  }
  return roots.size === 1 ? Array.from(roots)[0] : null;
}

function stripRoot(path: string, rootName?: string): string {
  if (rootName && path.startsWith(`${rootName}/`)) return path.slice(rootName.length + 1);
  return path;
}

function normalizeRawSkipped(
  rawSkipped: readonly FolderSkipRecord[],
  rootName?: string
): FolderSkipRecord[] {
  return rawSkipped.map((item) => {
    const relativePath = stripRoot(normalizeRelativePath(item.relativePath), rootName);
    return { ...item, relativePath };
  });
}

function finalizeScannedFiles(
  candidates: readonly RawFileCandidate[],
  options: FolderScanOptions = {},
  rawSkipped: readonly FolderSkipRecord[] = [],
  forcedRootName?: string,
  allowRootInference = true
): ScannedFolder {
  const normalizedCandidates = candidates
    .map((candidate) => ({
      file: candidate.file,
      rawPath: normalizeRelativePath(candidate.rawPath)
    }))
    .filter((candidate) => candidate.rawPath.length > 0);

  const rootName =
    forcedRootName ||
    (allowRootInference ? detectCommonRootName(normalizedCandidates) : null) ||
    undefined;
  const files: ScannedFolderFile[] = [];
  const skipped = normalizeRawSkipped(rawSkipped, rootName);
  const entries = normalizedCandidates.map((candidate) => ({
    candidate,
    relativePath: stripRoot(candidate.rawPath, rootName)
  }));

  for (const entry of entries) {
    const skip = classifyFolderEntry(entry.relativePath, entry.candidate.file.size, options);
    if (skip) {
      skipped.push(skip);
      continue;
    }
    files.push({
      file: entry.candidate.file,
      relativePath: entry.relativePath,
      name: entry.relativePath.split('/').pop() || entry.candidate.file.name,
      size: entry.candidate.file.size,
      lastModified: entry.candidate.file.lastModified
    });
  }

  skipped.sort((a, b) => compareNaturalText(a.relativePath, b.relativePath));

  const tree = buildWorkspaceTree(files);
  const fileByPath = new Map(files.map((file) => [file.relativePath, file]));
  const orderedFiles = flattenWorkspaceFiles(tree)
    .map((relativePath) => fileByPath.get(relativePath))
    .filter((file): file is ScannedFolderFile => Boolean(file));
  for (const file of files) {
    if (!orderedFiles.includes(file)) orderedFiles.push(file);
  }

  return {
    files: orderedFiles,
    skipped,
    tree,
    ...(rootName ? { rootName } : {})
  };
}

export function scanFileList(
  input: FileList | readonly File[],
  options: FolderScanOptions = {}
): ScannedFolder {
  const fileArray = Array.from(input as ArrayLike<File>);
  const candidates = fileArray.map((file) => ({
    file,
    rawPath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
  }));
  return finalizeScannedFiles(candidates, options);
}

export function collectFileList(
  input: FileList | readonly File[],
  options: FolderScanOptions = {}
): ScannedFolder {
  return scanFileList(input, options);
}

function readFileEntry(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

function readAllDirectoryEntries(entry: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const reader = entry.createReader();
    const entries: FileSystemEntry[] = [];
    const readBatch = () => {
      reader.readEntries(
        (batch) => {
          if (batch.length === 0) {
            resolve(entries);
            return;
          }
          entries.push(...batch);
          readBatch();
        },
        (error) => reject(error)
      );
    };
    readBatch();
  });
}

async function collectEntry(
  entry: FileSystemEntry,
  options: FolderScanOptions,
  candidates: RawFileCandidate[],
  rawSkipped: FolderSkipRecord[],
  relativePrefix = '',
  isRootEntry = false
): Promise<void> {
  const normalizedFullPath = normalizeRelativePath(entry.fullPath || entry.name);
  const relativePath = relativePrefix
    ? normalizeRelativePath(`${relativePrefix}/${entry.name}`)
    : normalizedFullPath || normalizeRelativePath(entry.name);

  if (entry.isDirectory) {
    const ignored = options.ignoredDirectoryNames ?? IGNORED_DIRECTORY_NAMES;
    if (isIgnoredSegment(entry.name, ignored)) {
      rawSkipped.push({
        relativePath: normalizedFullPath || relativePath,
        reason: 'ignored-directory'
      });
      return;
    }
    const directoryEntry = entry as FileSystemDirectoryEntry;
    let children: FileSystemEntry[];
    try {
      children = await readAllDirectoryEntries(directoryEntry);
    } catch {
      rawSkipped.push({
        relativePath: normalizedFullPath || relativePath,
        reason: 'read-error',
        ...(isRootEntry ? { isRootFailure: true } : {})
      });
      return;
    }
    for (const child of children) {
      await collectEntry(child, options, candidates, rawSkipped, relativePath);
    }
    return;
  }

  if (!entry.isFile) return;
  try {
    const file = await readFileEntry(entry as FileSystemFileEntry);
    candidates.push({ file, rawPath: normalizedFullPath || relativePath });
  } catch {
    rawSkipped.push({ relativePath: normalizedFullPath || relativePath, reason: 'read-error' });
  }
}

export async function collectFilesFromDataTransfer(
  dataTransfer: DataTransfer,
  options: FolderScanOptions = {}
): Promise<ScannedFolder> {
  const candidates: RawFileCandidate[] = [];
  const rawSkipped: FolderSkipRecord[] = [];
  const items = dataTransfer?.items
    ? Array.from(dataTransfer.items as ArrayLike<DataTransferItem>)
    : [];

  type CapturedDrop = { entry: FileSystemEntry } | { file: File };
  const captured: CapturedDrop[] = [];

  for (const item of items) {
    if (!item) continue;
    if (item.kind !== 'file' && typeof item.webkitGetAsEntry !== 'function') continue;
    let entry: FileSystemEntry | null = null;
    if (typeof item.webkitGetAsEntry === 'function') {
      try {
        entry = item.webkitGetAsEntry();
      } catch {
        entry = null;
      }
    }
    if (entry) {
      captured.push({ entry });
      continue;
    }
    const file = typeof item.getAsFile === 'function' ? item.getAsFile() : null;
    if (file) captured.push({ file });
  }

  const topLevelDirectoryName = (() => {
    if (captured.length !== 1) return undefined;
    const [only] = captured;
    if (!('entry' in only) || !only.entry.isDirectory) return undefined;
    return normalizeRelativePath(only.entry.name) || undefined;
  })();

  const allowRootInference = captured.length === 1;

  for (const drop of captured) {
    if ('entry' in drop) {
      await collectEntry(
        drop.entry,
        options,
        candidates,
        rawSkipped,
        '',
        topLevelDirectoryName !== undefined
      );
      continue;
    }
    candidates.push({ file: drop.file, rawPath: drop.file.name });
  }

  return finalizeScannedFiles(
    candidates,
    options,
    rawSkipped,
    topLevelDirectoryName,
    allowRootInference
  );
}

interface DirectoryHandleIterable {
  entries?: () => AsyncIterable<[string, FileSystemHandle]>;
  values?: () => AsyncIterable<FileSystemHandle>;
}

async function listDirectoryHandleChildren(
  handle: FileSystemDirectoryHandle
): Promise<FileSystemHandle[]> {
  const candidate = handle as unknown as DirectoryHandleIterable;
  const children: FileSystemHandle[] = [];
  if (typeof candidate.entries === 'function') {
    for await (const [, child] of candidate.entries()) children.push(child);
    return children;
  }
  if (typeof candidate.values === 'function') {
    for await (const child of candidate.values()) children.push(child);
  }
  return children;
}

async function scanHandleChildren(
  handle: FileSystemDirectoryHandle,
  rootName: string,
  parentRelativePath: string,
  options: FolderScanOptions,
  candidates: RawFileCandidate[],
  rawSkipped: FolderSkipRecord[],
  depth: number
): Promise<void> {
  if (depth > 64) return;
  let children: FileSystemHandle[];
  try {
    children = await listDirectoryHandleChildren(handle);
  } catch {
    rawSkipped.push({
      relativePath: parentRelativePath || handle.name,
      reason: 'read-error',
      ...(parentRelativePath === '' ? { isRootFailure: true } : {})
    });
    return;
  }

  const ignored = options.ignoredDirectoryNames ?? IGNORED_DIRECTORY_NAMES;
  for (const child of children) {
    const childPath = parentRelativePath ? `${parentRelativePath}/${child.name}` : child.name;
    if (child.kind === 'directory') {
      if (isIgnoredSegment(child.name, ignored)) {
        rawSkipped.push({
          relativePath: `${rootName}/${childPath}`,
          reason: 'ignored-directory'
        });
        continue;
      }
      await scanHandleChildren(
        child as FileSystemDirectoryHandle,
        rootName,
        childPath,
        options,
        candidates,
        rawSkipped,
        depth + 1
      );
      continue;
    }

    try {
      const file = await (child as FileSystemFileHandle).getFile();
      candidates.push({ file, rawPath: `${rootName}/${childPath}` });
    } catch {
      rawSkipped.push({ relativePath: `${rootName}/${childPath}`, reason: 'read-error' });
    }
  }
}

export async function scanDirectoryHandle(
  handle: FileSystemDirectoryHandle,
  options: FolderScanOptions = {}
): Promise<ScannedFolder> {
  const candidates: RawFileCandidate[] = [];
  const rawSkipped: FolderSkipRecord[] = [];
  const rootName = normalizeRelativePath(handle.name) || 'workspace';
  await scanHandleChildren(handle, rootName, '', options, candidates, rawSkipped, 0);
  return finalizeScannedFiles(candidates, options, rawSkipped, rootName);
}
