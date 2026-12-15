import type { ContentBlock } from '../../types/adapter';

export type LocalWorkspaceKind = 'file' | 'folder';
export type LocalSyncMode = 'snapshot' | 'live-handle';

export interface LocalWorkspaceTreeEntry {
  relativePath: string;
  name: string;
  kind: 'file' | 'folder';
  size?: number;
  lastModified?: number;
  children?: LocalWorkspaceTreeEntry[];
}

export interface LocalParsedChapter {
  index: number;
  title: string;
  blocks: ContentBlock[];
  pages: ContentBlock[][];
  charCount: number;
}

export interface LocalParsedDocument {
  title?: string;
  chapters: LocalParsedChapter[];
  charCount: number;
}

export interface LocalWorkspaceRecord {
  id: string;
  name: string;
  kind: LocalWorkspaceKind;
  syncMode: LocalSyncMode;
  dirHandle?: FileSystemDirectoryHandle;
  tree: LocalWorkspaceTreeEntry[];
  lastActiveFilePath?: string;
  updatedAt: number;
}

export interface LocalFileRecord {
  id: string;
  workspaceId: string;
  relativePath: string;
  name: string;
  title?: string;
  chapters: LocalParsedChapter[];
  contentHash: string;
  charCount: number;
  currentChapterIndex: number;
  currentPageIndex: number;
  updatedAt: number;
}

export interface LocalProgressRecord {
  contentHash: string;
  workspaceId: string;
  relativePath: string;
  currentChapterIndex: number;
  currentPageIndex: number;
  updatedAt: number;
}

export interface LocalSearchResult {
  chapterIndex: number;
  chapterTitle: string;
  pageIndex: number;
  snippet: string;
  matchStart: number;
  matchEnd: number;
}
