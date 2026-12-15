import { searchInBook } from './search';
import type {
  LocalFileRecord,
  LocalParsedChapter,
  LocalProgressRecord,
  LocalSearchResult,
  LocalWorkspaceRecord
} from './types';

export { searchInBook };

function clampFilePosition(
  chapters: readonly LocalParsedChapter[],
  chapterIndex: number,
  pageIndex: number
): { currentChapterIndex: number; currentPageIndex: number } {
  const currentChapterIndex = Math.max(0, Math.min(chapterIndex, Math.max(0, chapters.length - 1)));
  const chapter = chapters[currentChapterIndex];
  const maxPage = chapter ? Math.max(0, chapter.pages.length - 1) : 0;
  return {
    currentChapterIndex,
    currentPageIndex: Math.max(0, Math.min(pageIndex, maxPage))
  };
}

export const LOCAL_LIBRARY_DB_NAME = 'codex-reader-local-library';
export const WORKSPACE_STORE = 'workspaces';
export const FILE_STORE = 'files';
export const PROGRESS_STORE = 'progressByHash';

export interface LocalLibraryStoreOptions {
  indexedDB?: IDBFactory | null;
  dbName?: string;
}

export interface SaveFileOptions {
  /** When true, progress stored by content hash overrides a fresh 0/0 file's position. */
  applyHashProgress?: boolean;
  /** When true, merges the latest stored position before committing parsed content. */
  preserveLatestProgress?: boolean;
}

export function makeFileId(workspaceId: string, relativePath: string): string {
  return `${workspaceId}::${relativePath}`;
}

function cloneValue<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      return value;
    }
  }
  return value;
}

export class LocalLibraryStore {
  private readonly dbName: string;
  private readonly explicitFactory?: IDBFactory | null;
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private memoryOnly = false;

  private readonly workspaces = new Map<string, LocalWorkspaceRecord>();
  private readonly files = new Map<string, LocalFileRecord>();
  private readonly progress = new Map<string, LocalProgressRecord>();
  private readonly fileLocks = new Map<string, Promise<void>>();

  constructor(options: LocalLibraryStoreOptions = {}) {
    this.dbName = options.dbName || LOCAL_LIBRARY_DB_NAME;
    if ('indexedDB' in options) this.explicitFactory = options.indexedDB;
  }

  private getFactory(): IDBFactory | null {
    if (this.explicitFactory !== undefined) return this.explicitFactory;
    try {
      return typeof indexedDB === 'undefined' ? null : indexedDB;
    } catch {
      return null;
    }
  }

  private async openDb(): Promise<IDBDatabase | null> {
    if (this.memoryOnly) return null;
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise<IDBDatabase | null>((resolve) => {
      const factory = this.getFactory();
      if (!factory) {
        this.memoryOnly = true;
        resolve(null);
        return;
      }

      let request: IDBOpenDBRequest;
      try {
        request = factory.open(this.dbName, 1);
      } catch {
        this.memoryOnly = true;
        resolve(null);
        return;
      }

      let settled = false;
      const finish = (db: IDBDatabase | null) => {
        if (settled) return;
        settled = true;
        if (!db) this.memoryOnly = true;
        resolve(db);
      };

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(WORKSPACE_STORE)) {
          db.createObjectStore(WORKSPACE_STORE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(FILE_STORE)) {
          const store = db.createObjectStore(FILE_STORE, { keyPath: 'id' });
          store.createIndex('workspaceId', 'workspaceId', { unique: false });
          store.createIndex('workspacePath', ['workspaceId', 'relativePath'], { unique: true });
        }
        if (!db.objectStoreNames.contains(PROGRESS_STORE)) {
          db.createObjectStore(PROGRESS_STORE, { keyPath: 'contentHash' });
        }
      };
      request.onsuccess = () => finish(request.result);
      request.onerror = () => finish(null);
      request.onblocked = () => finish(null);
    });

    return this.dbPromise;
  }

  private async idbGet<T>(storeName: string, key: IDBValidKey): Promise<T | undefined> {
    const db = await this.openDb();
    if (!db) return undefined;
    return new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const request = tx.objectStore(storeName).get(key);
      request.onsuccess = () => resolve(request.result as T | undefined);
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB get failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB get aborted'));
    });
  }

  private async idbGetAll<T>(storeName: string): Promise<T[]> {
    const db = await this.openDb();
    if (!db) return [];
    return new Promise<T[]>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const request = tx.objectStore(storeName).getAll();
      request.onsuccess = () => resolve((request.result as T[]) || []);
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB getAll failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB getAll aborted'));
    });
  }

  private async idbGetByIndex<T>(
    storeName: string,
    indexName: string,
    query: IDBValidKey | IDBKeyRange
  ): Promise<T[]> {
    const db = await this.openDb();
    if (!db) return [];
    return new Promise<T[]>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const index = tx.objectStore(storeName).index(indexName);
      const request = index.getAll(query);
      request.onsuccess = () => resolve((request.result as T[]) || []);
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB index read failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB index read aborted'));
    });
  }

  private async idbGetByIndexOne<T>(
    storeName: string,
    indexName: string,
    query: IDBValidKey | IDBKeyRange
  ): Promise<T | undefined> {
    const db = await this.openDb();
    if (!db) return undefined;
    return new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const index = tx.objectStore(storeName).index(indexName);
      const request = index.get(query);
      request.onsuccess = () => resolve(request.result as T | undefined);
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB index get failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB index get aborted'));
    });
  }

  private async idbPut<T>(storeName: string, value: T): Promise<void> {
    const db = await this.openDb();
    if (!db) return;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB put failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB put aborted'));
    });
  }

  private async idbDelete(storeName: string, key: IDBValidKey): Promise<void> {
    const db = await this.openDb();
    if (!db) return;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB delete aborted'));
    });
  }

  private async dbOperation<T>(idb: () => Promise<T>, memory: () => T): Promise<T> {
    if (this.memoryOnly) return memory();
    const db = await this.openDb();
    if (!db) return memory();
    return idb();
  }

  async saveWorkspace(record: LocalWorkspaceRecord): Promise<LocalWorkspaceRecord> {
    const next: LocalWorkspaceRecord = {
      ...record,
      tree: Array.isArray(record.tree) ? record.tree : [],
      updatedAt: record.updatedAt || Date.now()
    };
    await this.dbOperation(
      () => this.idbPut(WORKSPACE_STORE, next),
      () => {
        this.workspaces.set(next.id, cloneValue(next));
      }
    );
    return next;
  }

  async getWorkspace(id: string): Promise<LocalWorkspaceRecord | null> {
    return this.dbOperation(
      async () => (await this.idbGet<LocalWorkspaceRecord>(WORKSPACE_STORE, id)) ?? null,
      () => {
        const found = this.workspaces.get(id);
        return found ? cloneValue(found) : null;
      }
    );
  }

  async listWorkspaces(): Promise<LocalWorkspaceRecord[]> {
    return this.dbOperation(
      async () => {
        const list = await this.idbGetAll<LocalWorkspaceRecord>(WORKSPACE_STORE);
        return list.sort((a, b) => b.updatedAt - a.updatedAt);
      },
      () =>
        Array.from(this.workspaces.values())
          .map((item) => cloneValue(item))
          .sort((a, b) => b.updatedAt - a.updatedAt)
    );
  }

  async deleteWorkspace(id: string): Promise<void> {
    const files = await this.listFiles(id);
    await this.dbOperation(
      async () => {
        for (const file of files) {
          await this.idbDelete(FILE_STORE, file.id);
        }
        await this.idbDelete(WORKSPACE_STORE, id);
      },
      () => {
        this.workspaces.delete(id);
        this.files.forEach((file, key) => {
          if (file.workspaceId === id) this.files.delete(key);
        });
      }
    );
  }

  private async withFileLock<T>(
    workspaceId: string,
    relativePath: string,
    task: () => Promise<T>
  ): Promise<T> {
    const key = `${workspaceId}\u0000${relativePath}`;
    const previous = this.fileLocks.get(key) ?? Promise.resolve();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.fileLocks.set(key, tail);
    await previous;
    try {
      return await task();
    } finally {
      release();
      if (this.fileLocks.get(key) === tail) this.fileLocks.delete(key);
    }
  }

  async saveFile(file: LocalFileRecord, options: SaveFileOptions = {}): Promise<LocalFileRecord> {
    return this.withFileLock(file.workspaceId, file.relativePath, () =>
      this.saveFileLocked(file, options)
    );
  }

  private async saveFileLocked(
    file: LocalFileRecord,
    options: SaveFileOptions = {}
  ): Promise<LocalFileRecord> {
    const applyHashProgress = options.applyHashProgress !== false;
    const preserveLatestProgress = options.preserveLatestProgress === true;
    const id = file.id || makeFileId(file.workspaceId, file.relativePath);
    let next: LocalFileRecord = {
      ...file,
      id,
      chapters: Array.isArray(file.chapters) ? file.chapters : [],
      updatedAt: Date.now()
    };

    if (preserveLatestProgress) {
      const latest = await this.getFile(next.workspaceId, next.relativePath);
      if (latest) {
        next = {
          ...next,
          currentChapterIndex: latest.currentChapterIndex,
          currentPageIndex: latest.currentPageIndex
        };
      }
    }

    if (applyHashProgress && next.contentHash) {
      const stored = await this.getProgressByHash(next.contentHash);
      const isFresh = next.currentChapterIndex === 0 && next.currentPageIndex === 0;
      if (stored && isFresh) {
        next = {
          ...next,
          currentChapterIndex: stored.currentChapterIndex,
          currentPageIndex: stored.currentPageIndex
        };
      }
      const position = clampFilePosition(
        next.chapters,
        next.currentChapterIndex,
        next.currentPageIndex
      );
      next = { ...next, ...position };
    }

    await this.dbOperation(
      () => this.idbPut(FILE_STORE, next),
      () => {
        this.assertMemoryFileUnique(next);
        this.files.set(next.id, cloneValue(next));
      }
    );

    if (applyHashProgress && next.contentHash) {
      await this.saveProgressByHash({
        contentHash: next.contentHash,
        workspaceId: next.workspaceId,
        relativePath: next.relativePath,
        currentChapterIndex: next.currentChapterIndex,
        currentPageIndex: next.currentPageIndex,
        updatedAt: next.updatedAt
      });
    }
    return next;
  }

  private assertMemoryFileUnique(file: LocalFileRecord): void {
    for (const existing of this.files.values()) {
      if (
        existing.id !== file.id &&
        existing.workspaceId === file.workspaceId &&
        existing.relativePath === file.relativePath
      ) {
        const error = new Error(`File already exists at ${file.workspaceId}/${file.relativePath}`);
        error.name = 'ConstraintError';
        throw error;
      }
    }
  }

  private findMemoryFile(workspaceId: string, relativePath: string): LocalFileRecord | undefined {
    for (const file of this.files.values()) {
      if (file.workspaceId === workspaceId && file.relativePath === relativePath) return file;
    }
    return undefined;
  }

  async getFile(workspaceId: string, relativePath: string): Promise<LocalFileRecord | null> {
    return this.dbOperation(
      async () =>
        (await this.idbGetByIndexOne<LocalFileRecord>(FILE_STORE, 'workspacePath', [
          workspaceId,
          relativePath
        ])) ?? null,
      () => {
        const found = this.findMemoryFile(workspaceId, relativePath);
        return found ? cloneValue(found) : null;
      }
    );
  }

  async getFileById(id: string): Promise<LocalFileRecord | null> {
    return this.dbOperation(
      async () => (await this.idbGet<LocalFileRecord>(FILE_STORE, id)) ?? null,
      () => {
        const found = this.files.get(id);
        return found ? cloneValue(found) : null;
      }
    );
  }

  async listFiles(workspaceId: string): Promise<LocalFileRecord[]> {
    return this.dbOperation(
      async () => {
        const list = await this.idbGetByIndex<LocalFileRecord>(
          FILE_STORE,
          'workspaceId',
          workspaceId
        );
        return list.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
      },
      () =>
        Array.from(this.files.values())
          .filter((file) => file.workspaceId === workspaceId)
          .map((file) => cloneValue(file))
          .sort((a, b) => a.relativePath.localeCompare(b.relativePath))
    );
  }

  async deleteFile(workspaceId: string, relativePath: string): Promise<void> {
    const existing = await this.getFile(workspaceId, relativePath);
    if (!existing) return;
    await this.dbOperation(
      () => this.idbDelete(FILE_STORE, existing.id),
      () => {
        this.files.delete(existing.id);
      }
    );
  }

  async saveProgressByHash(progress: LocalProgressRecord): Promise<LocalProgressRecord> {
    const next: LocalProgressRecord = {
      ...progress,
      updatedAt: progress.updatedAt || Date.now()
    };
    await this.dbOperation(
      () => this.idbPut(PROGRESS_STORE, next),
      () => {
        this.progress.set(next.contentHash, cloneValue(next));
      }
    );
    return next;
  }

  async getProgressByHash(contentHash: string): Promise<LocalProgressRecord | null> {
    return this.dbOperation(
      async () => (await this.idbGet<LocalProgressRecord>(PROGRESS_STORE, contentHash)) ?? null,
      () => {
        const found = this.progress.get(contentHash);
        return found ? cloneValue(found) : null;
      }
    );
  }

  async updateProgress(
    workspaceId: string,
    relativePath: string,
    currentChapterIndex: number,
    currentPageIndex: number
  ): Promise<LocalFileRecord | null> {
    return this.withFileLock(workspaceId, relativePath, async () => {
      const file = await this.getFile(workspaceId, relativePath);
      if (!file) return null;
      const { currentChapterIndex: chapterIndex, currentPageIndex: pageIndex } = clampFilePosition(
        file.chapters,
        currentChapterIndex,
        currentPageIndex
      );
      const updated: LocalFileRecord = {
        ...file,
        currentChapterIndex: chapterIndex,
        currentPageIndex: pageIndex,
        updatedAt: Date.now()
      };
      await this.dbOperation(
        () => this.idbPut(FILE_STORE, updated),
        () => {
          this.files.set(updated.id, cloneValue(updated));
        }
      );
      await this.saveProgressByHash({
        contentHash: updated.contentHash,
        workspaceId,
        relativePath,
        currentChapterIndex: chapterIndex,
        currentPageIndex: pageIndex,
        updatedAt: updated.updatedAt
      });
      return updated;
    });
  }

  async restoreProgressForFile(
    workspaceId: string,
    relativePath: string
  ): Promise<LocalFileRecord | null> {
    const file = await this.getFile(workspaceId, relativePath);
    if (!file || !file.contentHash) return file;
    const stored = await this.getProgressByHash(file.contentHash);
    if (!stored) return file;
    const { currentChapterIndex: chapterIndex, currentPageIndex: pageIndex } = clampFilePosition(
      file.chapters,
      stored.currentChapterIndex,
      stored.currentPageIndex
    );
    if (chapterIndex === file.currentChapterIndex && pageIndex === file.currentPageIndex) {
      return file;
    }
    return this.updateProgress(workspaceId, relativePath, chapterIndex, pageIndex);
  }

  async searchFile(
    workspaceId: string,
    relativePath: string,
    keyword: string
  ): Promise<LocalSearchResult[]> {
    const file = await this.getFile(workspaceId, relativePath);
    if (!file) return [];
    return searchInBook(file, keyword);
  }
}

export function createLocalLibraryStore(options?: LocalLibraryStoreOptions): LocalLibraryStore {
  return new LocalLibraryStore(options);
}

export const localLibraryStore = new LocalLibraryStore();
