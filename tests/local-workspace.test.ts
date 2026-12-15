import { afterEach, describe, expect, it } from 'vitest';
import {
  IGNORED_DIRECTORY_NAMES,
  LOCAL_MAX_FILE_BYTES,
  LocalWorkspaceManager,
  buildWorkspaceTree,
  classifyFolderEntry,
  collectFilesFromDataTransfer,
  createLocalLibraryStore,
  ensureDirectoryPermission,
  flattenWorkspaceFiles,
  isDirectoryPickerSupported,
  isIgnoredSegment,
  isSupportedLocalFile,
  makeWorkspaceId,
  scanDirectoryHandle,
  scanFileList,
  searchInWorkspace
} from '../src/core/local-library';

function createFolderFile(relativePath: string, content: string): File {
  const name = relativePath.split('/').pop() || relativePath;
  const file = new File([content], name, { type: 'text/plain' });
  Object.defineProperty(file, 'webkitRelativePath', { value: relativePath, configurable: true });
  return file;
}

function markOversized(file: File, size = LOCAL_MAX_FILE_BYTES + 1): File {
  Object.defineProperty(file, 'size', { value: size, configurable: true });
  return file;
}

interface MockDirectory {
  kind: 'directory';
  name: string;
  children: Map<string, MockDirectory | MockFile>;
  unreadable?: boolean;
}

interface MockFile {
  kind: 'file';
  name: string;
  content: string;
  mtime?: number;
  unreadable?: boolean;
}

interface MockHandle {
  kind: 'directory' | 'file';
  name: string;
  entries?: () => AsyncGenerator<[string, MockHandle]>;
  values?: () => AsyncGenerator<MockHandle>;
  getFile?: () => Promise<File>;
  queryPermission?: (descriptor?: { mode?: string }) => Promise<PermissionState>;
  requestPermission?: (descriptor?: { mode?: string }) => Promise<PermissionState>;
}

function createMockFileHandle(node: MockFile): MockHandle {
  return {
    kind: 'file',
    name: node.name,
    async getFile() {
      if (node.unreadable) throw new Error('unreadable file');
      const file = new File([node.content], node.name, {
        type: 'text/plain',
        lastModified: node.mtime ?? 1
      });
      return file;
    }
  };
}

function createMockDirectoryHandle(
  node: MockDirectory,
  permission: { query: PermissionState; request: PermissionState }
): MockHandle {
  const childHandles = () => {
    const handles: MockHandle[] = [];
    for (const [name, child] of node.children) {
      handles.push(
        child.kind === 'directory'
          ? createMockDirectoryHandle(child, permission)
          : createMockFileHandle(child)
      );
    }
    return handles;
  };

  const handle: MockHandle = {
    kind: 'directory',
    name: node.name,
    async *entries() {
      if (node.unreadable) throw new Error('unreadable directory');
      for (const handle of childHandles()) yield [handle.name, handle];
    },
    async *values() {
      if (node.unreadable) throw new Error('unreadable directory');
      for (const handle of childHandles()) yield handle;
    },
    async queryPermission() {
      return permission.query;
    },
    async requestPermission() {
      return permission.request;
    }
  };
  return handle;
}

function directoryNode(name: string, children: Array<MockDirectory | MockFile>): MockDirectory {
  return {
    kind: 'directory',
    name,
    children: new Map(children.map((child) => [child.name, child]))
  };
}

function fileNode(name: string, content: string): MockFile {
  return { kind: 'file', name, content };
}

function asDirectoryHandle(handle: MockHandle): FileSystemDirectoryHandle {
  return handle as unknown as FileSystemDirectoryHandle;
}

const originalShowDirectoryPicker = (globalThis as { showDirectoryPicker?: unknown })
  .showDirectoryPicker;

afterEach(() => {
  const scope = globalThis as { showDirectoryPicker?: unknown };
  if (originalShowDirectoryPicker === undefined) {
    scope.showDirectoryPicker = undefined;
  } else {
    scope.showDirectoryPicker = originalShowDirectoryPicker;
  }
});

describe('folder-scanner filtering and natural ordering', () => {
  it('ignores hidden/system directories and unsupported or oversized files', () => {
    expect(IGNORED_DIRECTORY_NAMES.has('.git')).toBe(true);
    expect(isIgnoredSegment('node_modules')).toBe(true);
    expect(isIgnoredSegment('.hidden')).toBe(true);
    expect(isIgnoredSegment('normal')).toBe(false);
    expect(isSupportedLocalFile('a.MD')).toBe(true);
    expect(isSupportedLocalFile('a.markdown')).toBe(true);
    expect(isSupportedLocalFile('a.TXT')).toBe(true);
    expect(isSupportedLocalFile('a.pdf')).toBe(false);
    expect(classifyFolderEntry('.github/workflows/ci.yml', 10)).toMatchObject({
      reason: 'ignored-directory'
    });
    expect(classifyFolderEntry('.secret.md', 10)).toMatchObject({ reason: 'hidden-entry' });
    expect(classifyFolderEntry('note.pdf', 10)).toMatchObject({ reason: 'unsupported-type' });

    const files = [
      createFolderFile('Books/第2章.txt', '第二章 正文'),
      createFolderFile('Books/第10章.txt', '第十章 正文'),
      createFolderFile('Books/README.md', '# 入口'),
      createFolderFile('Books/.secret.md', 'hidden file'),
      createFolderFile('Books/.git/config', 'git config'),
      createFolderFile('Books/.git/nested.md', 'nested git'),
      createFolderFile('Books/node_modules/pkg/readme.md', 'module doc'),
      createFolderFile('Books/.obsidian/app.json', '{}'),
      createFolderFile('Books/.trash/old.txt', 'old'),
      createFolderFile('Books/__MACOSX/._chapter.md', 'resource fork'),
      createFolderFile('Books/picture.png', 'binary'),
      markOversized(createFolderFile('Books/huge.txt', 'small placeholder'))
    ];

    const scanned = scanFileList(files);
    expect(scanned.rootName).toBe('Books');
    expect(scanned.files.map((item) => item.relativePath)).toEqual([
      'README.md',
      '第2章.txt',
      '第10章.txt'
    ]);
    expect(scanned.skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ relativePath: '.secret.md', reason: 'hidden-entry' }),
        expect.objectContaining({ relativePath: '.git/config', reason: 'ignored-directory' }),
        expect.objectContaining({
          relativePath: 'node_modules/pkg/readme.md',
          reason: 'ignored-directory'
        }),
        expect.objectContaining({
          relativePath: '.obsidian/app.json',
          reason: 'ignored-directory'
        }),
        expect.objectContaining({ relativePath: '.trash/old.txt', reason: 'ignored-directory' }),
        expect.objectContaining({
          relativePath: '__MACOSX/._chapter.md',
          reason: 'ignored-directory'
        }),
        expect.objectContaining({ relativePath: 'picture.png', reason: 'unsupported-type' }),
        expect.objectContaining({
          relativePath: 'huge.txt',
          reason: 'too-large',
          size: LOCAL_MAX_FILE_BYTES + 1
        })
      ])
    );
    expect(scanned.tree.map((entry) => entry.name)).toEqual([
      'README.md',
      '第2章.txt',
      '第10章.txt'
    ]);
  });

  it('sorts directories first with zh-CN natural numeric order and pinned files', () => {
    const tree = buildWorkspaceTree([
      { relativePath: '第10章.txt', size: 10, lastModified: 1 },
      { relativePath: '第2章.txt', size: 10, lastModified: 1 },
      { relativePath: 'z-folder/第10章.txt', size: 10, lastModified: 1 },
      { relativePath: 'z-folder/第2章.txt', size: 10, lastModified: 1 },
      { relativePath: '02-架构.md', size: 10, lastModified: 1 },
      { relativePath: '01-总览.md', size: 10, lastModified: 1 },
      { relativePath: 'README.md', size: 10, lastModified: 1 },
      { relativePath: '00-入口.md', size: 10, lastModified: 1 }
    ]);

    expect(tree[0]).toMatchObject({ name: 'z-folder', kind: 'folder' });
    const folderChildren = tree[0].children?.map((entry) => entry.name) ?? [];
    expect(folderChildren).toEqual(['第2章.txt', '第10章.txt']);

    const rootNames = tree.map((entry) => entry.name);
    expect(rootNames.indexOf('README.md')).toBeLessThan(rootNames.indexOf('01-总览.md'));
    expect(rootNames.indexOf('00-入口.md')).toBeLessThan(rootNames.indexOf('01-总览.md'));
    expect(rootNames.indexOf('01-总览.md')).toBeLessThan(rootNames.indexOf('02-架构.md'));
    expect(rootNames.indexOf('第2章.txt')).toBeLessThan(rootNames.indexOf('第10章.txt'));

    const flattened = flattenWorkspaceFiles(tree);
    expect(flattened).toEqual([
      'z-folder/第2章.txt',
      'z-folder/第10章.txt',
      'README.md',
      '00-入口.md',
      '01-总览.md',
      '02-架构.md',
      '第2章.txt',
      '第10章.txt'
    ]);
  });

  it('collects dragged directories recursively from DataTransfer entries', async () => {
    const fileEntries = new Map<string, File>([
      ['/DragBooks/第10章.txt', createFolderFile('第10章.txt', '第十章')],
      ['/DragBooks/第2章.txt', createFolderFile('第2章.txt', '第二章')],
      ['/DragBooks/sub/a.md', createFolderFile('a.md', '# A')],
      ['/DragBooks/.hidden.md', createFolderFile('.hidden.md', 'hidden')]
    ]);

    const makeEntry = (fullPath: string, isDir: boolean): Record<string, unknown> => {
      const name = fullPath.split('/').pop() || fullPath;
      if (isDir) {
        return {
          isDirectory: true,
          isFile: false,
          name,
          fullPath,
          createReader() {
            let served = false;
            const children = Array.from(fileEntries.keys())
              .filter((path) => path.startsWith(`${fullPath}/`))
              .filter((path) => path.slice(fullPath.length + 1).split('/').length === 1)
              .map((path) => makeEntry(path, false));
            const subDirs = fullPath === '/DragBooks' ? [makeEntry('/DragBooks/sub', true)] : [];
            const all = [...subDirs, ...children];
            return {
              readEntries(success: (entries: unknown[]) => void) {
                if (served) success([]);
                else {
                  served = true;
                  success(all);
                }
              }
            };
          }
        };
      }
      return {
        isDirectory: false,
        isFile: true,
        name,
        fullPath,
        file(success: (file: File) => void) {
          const file = fileEntries.get(fullPath);
          if (file) success(file);
        }
      };
    };

    const dataTransfer = {
      items: [
        {
          kind: 'file',
          webkitGetAsEntry: () => makeEntry('/DragBooks', true),
          getAsFile: () => null
        }
      ]
    } as unknown as DataTransfer;

    const scanned = await collectFilesFromDataTransfer(dataTransfer);
    expect(scanned.rootName).toBe('DragBooks');
    expect(scanned.files.map((item) => item.relativePath)).toEqual([
      'sub/a.md',
      '第2章.txt',
      '第10章.txt'
    ]);
    expect(scanned.skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ relativePath: '.hidden.md', reason: 'hidden-entry' })
      ])
    );
  });

  it('captures every dropped item before traversing the first directory asynchronously', async () => {
    const events: string[] = [];
    const makeDirEntry = (name: string, childFile: File): Record<string, unknown> => ({
      isDirectory: true,
      isFile: false,
      name,
      fullPath: `/${name}`,
      createReader() {
        let served = false;
        return {
          readEntries(success: (entries: unknown[]) => void) {
            events.push(`read:${name}`);
            if (served) {
              success([]);
              return;
            }
            served = true;
            setTimeout(() => {
              success([
                {
                  isDirectory: false,
                  isFile: true,
                  name: childFile.name,
                  fullPath: `/${name}/${childFile.name}`,
                  file: (done: (file: File) => void) => done(childFile)
                }
              ]);
            }, 0);
          }
        };
      }
    });

    const dataTransfer = {
      items: [
        (() => {
          const first = makeDirEntry('First', createFolderFile('First/a.md', '# A'));
          return {
            kind: 'file',
            webkitGetAsEntry: () => {
              events.push('entry:First');
              return first;
            },
            getAsFile: () => null
          };
        })(),
        {
          kind: 'file',
          webkitGetAsEntry: () => {
            events.push('entry:Second');
            return makeDirEntry('Second', createFolderFile('Second/b.md', '# B'));
          },
          getAsFile: () => null
        }
      ]
    } as unknown as DataTransfer;

    const scanned = await collectFilesFromDataTransfer(dataTransfer);
    expect(events.indexOf('entry:Second')).toBeLessThan(events.indexOf('read:First'));
    expect(scanned.files.map((item) => item.relativePath)).toEqual(['First/a.md', 'Second/b.md']);
  });

  it('keeps a dropped folder prefix when a loose file is dropped alongside it', async () => {
    let folderUnreadable = false;
    const folderEntry = {
      isDirectory: true,
      isFile: false,
      name: 'Books',
      fullPath: '/Books',
      createReader() {
        let served = false;
        return {
          readEntries(success: (entries: unknown[]) => void, error: (err: Error) => void) {
            if (served) {
              success([]);
              return;
            }
            served = true;
            if (folderUnreadable) {
              error(new Error('unreadable folder'));
              return;
            }
            success([
              {
                isDirectory: false,
                isFile: true,
                name: 'a.md',
                fullPath: '/Books/a.md',
                file: (done: (file: File) => void) => done(createFolderFile('Books/a.md', '# A'))
              }
            ]);
          }
        };
      }
    };
    const looseFileEntry = {
      isDirectory: false,
      isFile: true,
      name: 'note.md',
      fullPath: '/note.md',
      file: (done: (file: File) => void) => done(createFolderFile('note.md', '# Note'))
    };
    const dataTransfer = {
      items: [
        { kind: 'file', webkitGetAsEntry: () => folderEntry, getAsFile: () => null },
        { kind: 'file', webkitGetAsEntry: () => looseFileEntry, getAsFile: () => null }
      ]
    } as unknown as DataTransfer;

    const store = createLocalLibraryStore({ indexedDB: null });
    const manager = new LocalWorkspaceManager({ store, now: () => 11 });
    const first = await manager.importDroppedFolder(dataTransfer, { name: 'Dropped' });
    expect(first.workspace.id).toBe(makeWorkspaceId('snapshot', 'Dropped'));
    expect(first.added).toEqual(['Books/a.md', 'note.md']);

    folderUnreadable = true;
    const reimported = await manager.importDroppedFolder(dataTransfer, { name: 'Dropped' });
    expect(reimported.removed).toEqual([]);
    expect(reimported.skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ relativePath: 'Books', reason: 'read-error' })
      ])
    );
    expect(await store.getFile(first.workspace.id, 'Books/a.md')).not.toBeNull();
    expect(await store.getFile(first.workspace.id, 'note.md')).not.toBeNull();
  });

  it('keeps the dropped directory name when the folder has no readable files', async () => {
    const emptyEntry = {
      isDirectory: true,
      isFile: false,
      name: 'EmptyBooks',
      fullPath: '/EmptyBooks',
      createReader() {
        return {
          readEntries(success: (entries: unknown[]) => void) {
            success([]);
          }
        };
      }
    };
    const dataTransfer = {
      items: [
        {
          kind: 'file',
          webkitGetAsEntry: () => emptyEntry,
          getAsFile: () => null
        }
      ]
    } as unknown as DataTransfer;

    const scanned = await collectFilesFromDataTransfer(dataTransfer);
    expect(scanned.rootName).toBe('EmptyBooks');
    expect(scanned.files).toEqual([]);

    const store = createLocalLibraryStore({ indexedDB: null });
    const manager = new LocalWorkspaceManager({ store, now: () => 10 });
    const result = await manager.importDroppedFolder(dataTransfer);
    expect(result.workspace.id).toBe(makeWorkspaceId('snapshot', 'EmptyBooks'));
    expect(result.workspace.name).toBe('EmptyBooks');
  });
});

describe('workspace manager mode A snapshot import', () => {
  it('imports, reports progress, skips oversized files, and keeps progress on re-upload', async () => {
    let clock = 10;
    const store = createLocalLibraryStore({ indexedDB: null });
    const manager = new LocalWorkspaceManager({
      store,
      now: () => {
        clock += 1;
        return clock;
      }
    });

    const makeFiles = (readmeText: string, chapterText: string) => [
      createFolderFile('Books/README.md', readmeText),
      createFolderFile('Books/第2章.txt', chapterText),
      createFolderFile('Books/第10章.txt', '第十章 结尾'),
      createFolderFile('Books/notes.bin', 'ignored binary'),
      markOversized(createFolderFile('Books/huge.txt', 'placeholder'))
    ];

    const progressEvents: Array<{ processed: number; total: number; currentPath: string }> = [];
    const first = await manager.importFolderSnapshot(
      makeFiles('# 总览\n\n初始 关键词', '第一章 起点\n内容\n\n第二章 继续\n关键词 内容'),
      {
        onProgress: (progress) => progressEvents.push(progress)
      }
    );

    expect(first.workspace.id).toBe(makeWorkspaceId('snapshot', 'Books'));
    expect(first.workspace.syncMode).toBe('snapshot');
    expect(first.added).toEqual(['README.md', '第2章.txt', '第10章.txt']);
    expect(first.skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ relativePath: 'notes.bin', reason: 'unsupported-type' }),
        expect.objectContaining({ relativePath: 'huge.txt', reason: 'too-large' })
      ])
    );
    expect(progressEvents).toHaveLength(3);
    expect(progressEvents[progressEvents.length - 1]).toMatchObject({
      processed: 3,
      total: 3
    });
    expect(progressEvents.map((event) => event.processed)).toEqual([1, 2, 3]);
    expect(first.files.map((file) => file.relativePath)).toContain('第2章.txt');
    expect(first.workspace.lastActiveFilePath).toBe('README.md');

    const chapter = first.files.find((file) => file.relativePath === '第2章.txt');
    expect(chapter?.chapters).toHaveLength(2);
    await store.updateProgress(first.workspace.id, '第2章.txt', 1, 0);

    const second = await manager.importFolderSnapshot(
      makeFiles('# 总览 已更新\n\n关键词', '第一章 起点\n内容\n\n第二章 继续\n关键词 内容'),
      {}
    );

    expect(second.workspace.id).toBe(first.workspace.id);
    expect(second.added).toEqual([]);
    expect(second.updated).toEqual(['README.md']);
    expect(second.unchanged).toEqual(expect.arrayContaining(['第2章.txt', '第10章.txt']));
    expect(second.removed).toEqual([]);
    const preserved = await store.getFile(first.workspace.id, '第2章.txt');
    expect(preserved).toMatchObject({ currentChapterIndex: 1, currentPageIndex: 0 });

    // A changed file still tries to preserve existing position while clamping to new chapters.
    const changed = await manager.importFolderSnapshot(
      [
        createFolderFile('Books/README.md', '# 总览 已更新\n\n关键词'),
        createFolderFile('Books/第2章.txt', '第一章 新内容\n关键词 内容\n\n第二章 继续\n结尾')
      ],
      {}
    );
    expect(changed.updated).toEqual(['第2章.txt']);
    expect(changed.removed).toEqual(['第10章.txt']);
    const updatedChapter = await store.getFile(first.workspace.id, '第2章.txt');
    expect(updatedChapter).toMatchObject({ currentChapterIndex: 1, currentPageIndex: 0 });
    expect(await store.getFile(first.workspace.id, '第10章.txt')).toBeNull();
    expect((await store.listWorkspaces()).filter((item) => item.name === 'Books')).toHaveLength(1);
  });

  it('does not reconcile snapshot imports with live or single-file workspaces via workspaceId', async () => {
    const permission = {
      query: 'granted' as PermissionState,
      request: 'granted' as PermissionState
    };
    const store = createLocalLibraryStore({ indexedDB: null });
    const manager = new LocalWorkspaceManager({ store, now: () => 20 });
    const root = directoryNode('Books', [fileNode('a.md', '# Live A')]);
    const linked = await manager.linkLiveDirectory({
      directoryPicker: async () => asDirectoryHandle(createMockDirectoryHandle(root, permission))
    });
    if (!linked) throw new Error('expected live workspace');
    const liveId = linked.workspace.id;
    const liveFile = await store.getFile(liveId, 'a.md');

    const singleFileWorkspace = {
      id: 'single-file',
      name: 'Single',
      kind: 'file' as const,
      syncMode: 'snapshot' as const,
      tree: [{ relativePath: 'one.md', name: 'one.md', kind: 'file' as const }],
      updatedAt: 1
    };
    await store.saveWorkspace(singleFileWorkspace);

    const snapshot = await manager.importFolderSnapshot(
      [
        createFolderFile('Books/a.md', '# Snapshot A'),
        createFolderFile('Books/b.md', '# Snapshot B')
      ],
      { workspaceId: liveId }
    );
    expect(snapshot.workspace.id).not.toBe(liveId);
    expect(snapshot.workspace).toMatchObject({ kind: 'folder', syncMode: 'snapshot' });
    expect(snapshot.workspace.dirHandle).toBeUndefined();
    expect(snapshot.added).toEqual(['a.md', 'b.md']);

    const liveAfter = await store.getWorkspace(liveId);
    expect(liveAfter).toMatchObject({ kind: 'folder', syncMode: 'live-handle' });
    expect(liveAfter?.dirHandle).toBe(linked.workspace.dirHandle);
    expect(await store.getFile(liveId, 'a.md')).toEqual(liveFile);
    expect(await store.getFile(liveId, 'b.md')).toBeNull();

    const fromSingleFile = await manager.importFolderSnapshot(
      [createFolderFile('Other/a.md', '# Other A')],
      { workspaceId: 'single-file', name: 'Other' }
    );
    expect(fromSingleFile.workspace.id).not.toBe('single-file');
    expect(fromSingleFile.workspace).toMatchObject({ kind: 'folder', syncMode: 'snapshot' });
    expect(await store.getWorkspace('single-file')).toEqual(singleFileWorkspace);
  });

  it('preserves progress updates that finish while a changed file is being parsed', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const manager = new LocalWorkspaceManager({ store, now: () => 1 });
    const initial = await manager.importFolderSnapshot([
      createFolderFile('Books/a.md', '# Original\n\n## One\nalpha\n\n## Two\nbeta')
    ]);
    const workspaceId = initial.workspace.id;
    const original = await store.getFile(workspaceId, 'a.md');
    expect(original).not.toBeNull();

    let markParseStarted: () => void = () => {};
    const parseStarted = new Promise<void>((resolve) => {
      markParseStarted = resolve;
    });
    let releaseParse: () => void = () => {};
    const parseGate = new Promise<void>((resolve) => {
      releaseParse = resolve;
    });

    const delayedFile = createFolderFile('Books/a.md', 'placeholder');
    Object.defineProperty(delayedFile, 'text', {
      configurable: true,
      value: async () => {
        markParseStarted();
        await parseGate;
        return '# Updated\n\n## One\nalpha\n\n## Two\nbeta';
      }
    });

    const importPromise = manager.importFolderSnapshot([delayedFile]);
    await parseStarted;
    await store.updateProgress(workspaceId, 'a.md', 1, 0);
    releaseParse();
    const result = await importPromise;

    expect(result.updated).toEqual(['a.md']);
    expect(await store.getFile(workspaceId, 'a.md')).toMatchObject({
      currentChapterIndex: 1,
      currentPageIndex: 0
    });
  });
});

describe('workspace manager mode B live directory handle', () => {
  it('detects directory picker support and gracefully degrades', async () => {
    const scope = globalThis as { showDirectoryPicker?: unknown };
    scope.showDirectoryPicker = undefined;
    expect(isDirectoryPickerSupported()).toBe(false);
    const manager = new LocalWorkspaceManager({
      store: createLocalLibraryStore({ indexedDB: null })
    });
    expect(await manager.linkLiveDirectory()).toBeNull();

    scope.showDirectoryPicker = async () => {
      throw new Error('canceled');
    };
    expect(isDirectoryPickerSupported()).toBe(true);
    expect(await manager.linkLiveDirectory()).toBeNull();
  });

  it('checks and requests read permission on directory handles', async () => {
    const permission = {
      query: 'prompt' as PermissionState,
      request: 'granted' as PermissionState
    };
    const node = directoryNode('Books', [fileNode('a.md', '# A')]);
    const handle = asDirectoryHandle(createMockDirectoryHandle(node, permission));
    expect(await ensureDirectoryPermission(handle)).toBe(true);

    permission.query = 'granted';
    expect(await ensureDirectoryPermission(handle)).toBe(true);

    permission.query = 'prompt';
    permission.request = 'denied';
    expect(await ensureDirectoryPermission(handle)).toBe(false);
  });

  it('links a mock FileSystemDirectoryHandle, stores dirHandle, and refreshes changes', async () => {
    let clock = 100;
    const store = createLocalLibraryStore({ indexedDB: null });
    const permission = {
      query: 'granted' as PermissionState,
      request: 'granted' as PermissionState
    };
    const root = directoryNode('LiveBooks', [
      fileNode('第10章.txt', '第十章 关键词'),
      fileNode('第2章.txt', '第一章 开始\n正文\n\n第二章 关键词\n更多正文'),
      directoryNode('sub', [fileNode('a.md', '# A\n关联 关键词')]),
      directoryNode('.git', [fileNode('config', 'ignored')]),
      fileNode('.hidden.md', 'hidden')
    ]);
    const handle = createMockDirectoryHandle(root, permission);
    const manager = new LocalWorkspaceManager({
      store,
      now: () => {
        clock += 1;
        return clock;
      }
    });

    const linked = await manager.linkLiveDirectory({
      directoryPicker: async () => asDirectoryHandle(handle)
    });
    expect(linked).not.toBeNull();
    if (!linked) return;
    expect(linked.workspace.syncMode).toBe('live-handle');
    expect(linked.workspace.dirHandle).toBe(asDirectoryHandle(handle));
    expect(linked.added).toEqual(['sub/a.md', '第2章.txt', '第10章.txt']);
    expect(linked.skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ relativePath: '.git', reason: 'ignored-directory' }),
        expect.objectContaining({ relativePath: '.hidden.md', reason: 'hidden-entry' })
      ])
    );
    await store.updateProgress(linked.workspace.id, '第2章.txt', 1, 0);

    // Disk changes: file content changes, one file is deleted, one file is added.
    root.children.set(
      '第2章.txt',
      fileNode('第2章.txt', '第一章 更新\n正文\n\n第二章 关键词\n新正文')
    );
    root.children.delete('sub');
    root.children.set(
      'sub',
      directoryNode('sub', [
        fileNode('a.md', '# A\n关联 关键词'),
        fileNode('b.md', '# B\n新增 关键词')
      ])
    );

    const refreshed = await manager.refreshLiveWorkspace(linked.workspace.id);
    expect(refreshed).not.toBeNull();
    if (!refreshed) return;
    expect(refreshed.workspace.id).toBe(linked.workspace.id);
    expect(refreshed.updated).toEqual(['第2章.txt']);
    expect(refreshed.added).toEqual(['sub/b.md']);
    expect(refreshed.unchanged).toEqual(['sub/a.md', '第10章.txt']);
    expect(refreshed.removed).toEqual([]);
    expect(refreshed.workspace.dirHandle).toBe(asDirectoryHandle(handle));
    expect(await store.getFile(linked.workspace.id, '第2章.txt')).toMatchObject({
      currentChapterIndex: 1,
      currentPageIndex: 0
    });

    permission.query = 'prompt';
    permission.request = 'denied';
    expect(await manager.refreshLiveWorkspace(linked.workspace.id)).toBeNull();

    expect(await manager.refreshLiveWorkspace('missing-workspace')).toBeNull();
  });

  it('scans nested directory handles directly and handles deletion on refresh', async () => {
    const permission = {
      query: 'granted' as PermissionState,
      request: 'granted' as PermissionState
    };
    const root = directoryNode('Books', [
      directoryNode('chapters', [fileNode('第10章.txt', '10'), fileNode('第2章.txt', '2')])
    ]);
    const scanned = await scanDirectoryHandle(
      asDirectoryHandle(createMockDirectoryHandle(root, permission))
    );
    expect(scanned.files.map((item) => item.relativePath)).toEqual([
      'chapters/第2章.txt',
      'chapters/第10章.txt'
    ]);

    const store = createLocalLibraryStore({ indexedDB: null });
    const manager = new LocalWorkspaceManager({ store, now: () => 200 });
    const linked = await manager.linkLiveDirectory({
      directoryPicker: async () => asDirectoryHandle(createMockDirectoryHandle(root, permission))
    });
    if (!linked) throw new Error('expected workspace');
    (root.children.get('chapters') as MockDirectory | undefined)?.children.delete('第10章.txt');
    const refreshed = await manager.refreshLiveWorkspace(linked.workspace.id);
    expect(refreshed?.removed).toEqual(['chapters/第10章.txt']);
    expect(await store.getFile(linked.workspace.id, 'chapters/第10章.txt')).toBeNull();
  });

  it('keeps cached files and tree entries under unreadable scan paths', async () => {
    const permission = {
      query: 'granted' as PermissionState,
      request: 'granted' as PermissionState
    };
    const root = directoryNode('Books', [
      directoryNode('sub', [fileNode('a.md', '# A'), fileNode('b.md', '# B')]),
      fileNode('gone.md', '# Gone'),
      fileNode('keep.md', '# Keep')
    ]);
    const store = createLocalLibraryStore({ indexedDB: null });
    const manager = new LocalWorkspaceManager({ store, now: () => 300 });
    const linked = await manager.linkLiveDirectory({
      directoryPicker: async () => asDirectoryHandle(createMockDirectoryHandle(root, permission))
    });
    if (!linked) throw new Error('expected workspace');
    const workspaceId = linked.workspace.id;

    const sub = root.children.get('sub') as MockDirectory;
    sub.unreadable = true;
    root.children.delete('gone.md');

    const refreshed = await manager.refreshLiveWorkspace(workspaceId);
    expect(refreshed).not.toBeNull();
    if (!refreshed) return;
    expect(refreshed.removed).toEqual(['gone.md']);
    expect(refreshed.skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ relativePath: 'sub', reason: 'read-error' })
      ])
    );
    expect(await store.getFile(workspaceId, 'gone.md')).toBeNull();
    expect(await store.getFile(workspaceId, 'sub/a.md')).not.toBeNull();
    expect(await store.getFile(workspaceId, 'sub/b.md')).not.toBeNull();
    expect(await store.getFile(workspaceId, 'keep.md')).not.toBeNull();
    const tree = refreshed.workspace.tree;
    expect(
      tree.find((entry) => entry.name === 'sub')?.children?.map((entry) => entry.name)
    ).toEqual(['a.md', 'b.md']);
    expect(tree.find((entry) => entry.name === 'gone.md')).toBeUndefined();
  });

  it('keeps preserved tree entries in natural order when a cached file becomes unreadable', async () => {
    const permission = {
      query: 'granted' as PermissionState,
      request: 'granted' as PermissionState
    };
    const root = directoryNode('Books', [fileNode('a.md', '# A'), fileNode('b.md', '# B')]);
    const store = createLocalLibraryStore({ indexedDB: null });
    const manager = new LocalWorkspaceManager({ store, now: () => 350 });
    const linked = await manager.linkLiveDirectory({
      directoryPicker: async () => asDirectoryHandle(createMockDirectoryHandle(root, permission))
    });
    if (!linked) throw new Error('expected workspace');

    (root.children.get('a.md') as MockFile).unreadable = true;
    const refreshed = await manager.refreshLiveWorkspace(linked.workspace.id);
    expect(refreshed).not.toBeNull();
    if (!refreshed) return;
    expect(refreshed.removed).toEqual([]);
    expect(refreshed.unchanged).toEqual(['b.md']);
    expect(refreshed.workspace.tree.map((entry) => entry.name)).toEqual(['a.md', 'b.md']);
    expect(await store.getFile(linked.workspace.id, 'a.md')).not.toBeNull();
  });

  it('does not treat a same-named unreadable child folder as a root scan failure', async () => {
    const permission = {
      query: 'granted' as PermissionState,
      request: 'granted' as PermissionState
    };
    const nested = directoryNode('Books', [fileNode('x.md', '# X')]);
    const root = directoryNode('Books', [nested, fileNode('gone.md', '# Gone')]);
    const store = createLocalLibraryStore({ indexedDB: null });
    const manager = new LocalWorkspaceManager({ store, now: () => 360 });
    const linked = await manager.linkLiveDirectory({
      directoryPicker: async () => asDirectoryHandle(createMockDirectoryHandle(root, permission))
    });
    if (!linked) throw new Error('expected workspace');

    nested.unreadable = true;
    root.children.delete('gone.md');
    const refreshed = await manager.refreshLiveWorkspace(linked.workspace.id);
    expect(refreshed).not.toBeNull();
    if (!refreshed) return;
    expect(refreshed.skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ relativePath: 'Books', reason: 'read-error' })
      ])
    );
    expect(refreshed.removed).toEqual(['gone.md']);
    expect(await store.getFile(linked.workspace.id, 'gone.md')).toBeNull();
    expect(await store.getFile(linked.workspace.id, 'Books/x.md')).not.toBeNull();
    expect(refreshed.workspace.tree.map((entry) => entry.name)).toEqual(['Books']);
  });

  it('does not delete cached files when the root directory cannot be enumerated', async () => {
    const permission = {
      query: 'granted' as PermissionState,
      request: 'granted' as PermissionState
    };
    const root = directoryNode('Books', [fileNode('a.md', '# A')]);
    const store = createLocalLibraryStore({ indexedDB: null });
    const manager = new LocalWorkspaceManager({ store, now: () => 400 });
    const linked = await manager.linkLiveDirectory({
      directoryPicker: async () => asDirectoryHandle(createMockDirectoryHandle(root, permission))
    });
    if (!linked) throw new Error('expected workspace');
    const workspaceId = linked.workspace.id;

    root.unreadable = true;
    const refreshed = await manager.refreshLiveWorkspace(workspaceId);
    expect(refreshed).not.toBeNull();
    if (!refreshed) return;
    expect(refreshed.removed).toEqual([]);
    expect(refreshed.skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ relativePath: 'Books', reason: 'read-error' })
      ])
    );
    expect(await store.getFile(workspaceId, 'a.md')).not.toBeNull();
    expect(refreshed.workspace.tree.map((entry) => entry.name)).toEqual(['a.md']);
  });
});

describe('cross-workspace full text search', () => {
  it('searches all files in a workspace with relevance and natural file ordering', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const manager = new LocalWorkspaceManager({ store, now: () => 1 });
    const imported = await manager.importFolderSnapshot([
      createFolderFile('SearchBooks/第10章.txt', '第十章 普通内容\n这里出现 关键词 一次'),
      createFolderFile(
        'SearchBooks/第2章.txt',
        '第一章 开始\n无关正文\n\n第二章 关键词 专章\n关键词 出现多次'
      ),
      createFolderFile('SearchBooks/sub/附录.md', '## 附录\n关键词 在子目录'),
      createFolderFile('SearchBooks/README.md', '# 总览\n没有匹配')
    ]);

    const results = await searchInWorkspace(imported.workspace.id, '关键词', undefined, { store });
    expect(results.length).toBeGreaterThanOrEqual(3);
    for (const result of results) {
      expect(result).toEqual(
        expect.objectContaining({
          relativePath: expect.any(String),
          chapterIndex: expect.any(Number),
          pageIndex: expect.any(Number),
          chapterTitle: expect.any(String),
          snippet: expect.stringContaining('关键词')
        })
      );
    }
    expect(results[0].relativePath).toBe('第2章.txt');
    expect(results[0].chapterTitle).toContain('关键词');

    const chapterOrder = results
      .filter((result) => result.relativePath === '第2章.txt')
      .map((result) => result.chapterIndex);
    expect(chapterOrder[0]).toBe(1);
    expect(chapterOrder).toEqual([...chapterOrder].sort((a, b) => a - b));

    const limited = await searchInWorkspace(imported.workspace.id, '关键词', 1, { store });
    expect(limited).toHaveLength(1);
    expect(limited[0].relativePath).toBe('第2章.txt');

    expect(await searchInWorkspace(imported.workspace.id, '', undefined, { store })).toEqual([]);
    expect(await searchInWorkspace(imported.workspace.id, '不存在', undefined, { store })).toEqual(
      []
    );
    expect(await searchInWorkspace(imported.workspace.id, '关键词', 0, { store })).toEqual([]);
  });

  it('allocates a free ID instead of overwriting a renamed workspace that still holds the canonical ID', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const manager = new LocalWorkspaceManager({ store, now: () => 500 });

    const first = await manager.importFolderSnapshot([
      createFolderFile('Books/a.md', '# A\nstale-token')
    ]);
    expect(first.workspace.id).toBe('snapshot:Books');

    const renamed = await manager.importFolderSnapshot(
      [createFolderFile('Books/a.md', '# A\nstale-token')],
      { workspaceId: first.workspace.id, name: 'Renamed' }
    );
    expect(renamed.workspace.id).toBe('snapshot:Books');
    expect(renamed.workspace.name).toBe('Renamed');

    const second = await manager.importFolderSnapshot([
      createFolderFile('Books/b.md', '# B\nfresh-token')
    ]);
    expect(second.workspace.id).not.toBe('snapshot:Books');
    expect(second.workspace.tree.map((entry) => entry.name)).toEqual(['b.md']);
    expect(
      await searchInWorkspace(second.workspace.id, 'stale-token', undefined, { store })
    ).toEqual([]);
    expect(
      (await searchInWorkspace(renamed.workspace.id, 'stale-token', undefined, { store })).map(
        (item) => item.relativePath
      )
    ).toEqual(['a.md']);
  });

  it('serializes overlapping imports for the same workspace so stored files match workspace.tree', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const manager = new LocalWorkspaceManager({ store, now: () => 600 });

    const [first, second] = await Promise.all([
      manager.importFolderSnapshot([createFolderFile('Books/a.md', '# A\nalpha')]),
      manager.importFolderSnapshot([createFolderFile('Books/b.md', '# B\nbeta')])
    ]);

    expect(first.workspace.id).toBe('snapshot:Books');
    expect(second.workspace.id).toBe('snapshot:Books');
    const savedWorkspace = await store.getWorkspace('snapshot:Books');
    expect(savedWorkspace).not.toBeNull();
    const treePaths = flattenWorkspaceFiles(savedWorkspace?.tree ?? []);
    const storedPaths = (await store.listFiles('snapshot:Books')).map((file) => file.relativePath);
    expect(storedPaths).toEqual(treePaths);
    expect(treePaths).toEqual(['b.md']);
  });
});
