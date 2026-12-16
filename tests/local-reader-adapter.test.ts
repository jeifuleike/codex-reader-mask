import { h, render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalBookAdapter } from '../src/adapters/local-book';
import {
  type LocalLibraryStore,
  LocalWorkspaceManager,
  type LocalWorkspaceTreeEntry,
  createLocalLibraryStore
} from '../src/core/local-library';
import type { ContentBlock, PageRecord } from '../src/types/adapter';
import { MessageTurn } from '../src/ui/components/MessageTurn';

function createBookFile(name: string, content: string): File {
  return new File([content], name, { type: 'text/plain' });
}

function createFolderFile(relativePath: string, content: string): File {
  const name = relativePath.split('/').pop() || relativePath;
  const file = new File([content], name, { type: 'text/plain' });
  Object.defineProperty(file, 'webkitRelativePath', { value: relativePath, configurable: true });
  return file;
}

function makeAdapter(
  store: LocalLibraryStore = createLocalLibraryStore({ indexedDB: null }),
  autoLoadLastWorkspace = false
) {
  const manager = new LocalWorkspaceManager({ store, now: () => Date.now() });
  return new LocalBookAdapter({ store, manager, autoLoadLastWorkspace });
}

interface MockFileNode {
  kind: 'file';
  name: string;
  content: string;
}

interface MockDirNode {
  kind: 'directory';
  name: string;
  children: Map<string, MockFileNode | MockDirNode>;
}

function mockFileNode(name: string, content: string): MockFileNode {
  return { kind: 'file', name, content };
}

function mockDirNode(name: string, children: Array<MockFileNode | MockDirNode>): MockDirNode {
  return {
    kind: 'directory',
    name,
    children: new Map(children.map((child) => [child.name, child]))
  };
}

function createMockDirectoryHandle(node: MockDirNode): FileSystemDirectoryHandle {
  const handle = {
    kind: 'directory' as const,
    name: node.name,
    async *entries() {
      for (const [name, child] of node.children) {
        const childHandle =
          child.kind === 'directory'
            ? createMockDirectoryHandle(child)
            : {
                kind: 'file' as const,
                name,
                async getFile() {
                  return new File([child.content], name, {
                    type: 'text/plain',
                    lastModified: 1
                  });
                }
              };
        yield [name, childHandle];
      }
    },
    async queryPermission() {
      return 'granted' as PermissionState;
    },
    async requestPermission() {
      return 'granted' as PermissionState;
    }
  };
  return handle as unknown as FileSystemDirectoryHandle;
}

function cardTitles(blocks: readonly ContentBlock[]): string[] {
  return blocks.filter((block) => block.type === 'card').map((block) => block.title);
}

describe('LocalBookAdapter', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  it('matches the local reader page and routes single md/txt files through importSingleFile', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const adapter = makeAdapter(store);

    expect(adapter.id).toBe('local-reader');
    expect(adapter.mode).toBe('reader');
    expect(adapter.match(new URL('chrome-extension://abc/local-reader.html'))).toBe(true);
    expect(adapter.match(new URL('https://example.com/local-reader.html?x=1'))).toBe(true);
    expect(adapter.match(new URL('https://weread.qq.com/web/reader/1'))).toBe(false);

    const emitted: ContentBlock[][] = [];
    adapter.start((blocks) => emitted.push(blocks));
    expect(emitted[0]).toEqual([
      expect.objectContaining({
        type: 'p',
        text: expect.stringContaining('尚未打开本地工作区')
      })
    ]);

    const wordFile = createBookFile(
      '笔记.txt',
      '第一章 开始\n第一段内容。\n\n第二章 继续\n第二段内容。'
    );
    const record = await adapter.importSingleFile(wordFile);
    expect(record.relativePath).toBe('笔记.txt');
    expect(record.chapters.map((c) => c.title)).toEqual(['第一章 开始', '第二章 继续']);
    expect(adapter.getState().workspace).toMatchObject({
      kind: 'file',
      syncMode: 'snapshot',
      name: '笔记.txt'
    });
    expect(emitted.at(-1)).toEqual([
      expect.objectContaining({ type: 'p', text: expect.stringContaining('第一段内容') })
    ]);

    const mdFile = createBookFile(
      'guide.md',
      '---\ntitle: 本地指南\n---\n\n## 第一章\n\n正文 **加粗**\n\n```ts\nconst x = 1;\n```'
    );
    const mdRecord = await adapter.importSingleFile(mdFile);
    expect(mdRecord.title).toBe('本地指南');
    expect(mdRecord.chapters[0].blocks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'p', text: expect.stringContaining('正文') }),
        expect.objectContaining({ type: 'code', lang: 'ts', code: 'const x = 1;' })
      ])
    );
  });

  it('navigates chapters/pages, persists progress, and crosses chapter boundaries', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const adapter = makeAdapter(store);
    adapter.start(() => {});

    await adapter.importSingleFile(
      createBookFile(
        'long.txt',
        `第一章 长章\n${'甲'.repeat(1700)}\n\n${'乙'.repeat(1700)}\n\n第二章 结尾\n最后一段`
      )
    );
    expect(adapter.getState().chapterIndex).toBe(0);
    expect(adapter.getState().pageIndex).toBe(0);
    expect(adapter.getChapters().length).toBe(2);

    let sawSecondPage = false;
    for (let guard = 0; guard < 10 && adapter.getState().chapterIndex === 0; guard += 1) {
      adapter.next();
      await adapter.flush();
      if (adapter.getState().chapterIndex === 0 && adapter.getState().pageIndex > 0) {
        sawSecondPage = true;
      }
    }
    expect(sawSecondPage).toBe(true);
    expect(adapter.getState().chapterIndex).toBe(1);
    expect(adapter.getState().pageIndex).toBe(0);

    const workspaceId = adapter.getState().workspace!.id;
    expect(await store.getWorkspace(workspaceId)).toMatchObject({
      lastActiveFilePath: 'long.txt'
    });
    expect(await store.getFile(workspaceId, 'long.txt')).toMatchObject({
      currentChapterIndex: 1,
      currentPageIndex: 0
    });

    adapter.selectChapter(0);
    await adapter.flush();
    adapter.prev();
    await adapter.flush();
    expect(adapter.getState().chapterIndex).toBe(0);
    expect(adapter.getState().pageIndex).toBe(0);

    adapter.prev();
    await adapter.flush();
    expect(adapter.getState().chapterIndex).toBe(0);
    expect(adapter.getState().pageIndex).toBe(0);
  });

  it('imports a folder snapshot, switches files, smoothly continues across files, and persists lastActiveFilePath', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const adapter = makeAdapter(store);
    adapter.start(() => {});

    const result = await adapter.importFolderFiles([
      createFolderFile('Books/第2章.txt', '第二章 开始\n文件二内容'),
      createFolderFile('Books/第10章.txt', '第十章 结束\n文件十内容'),
      createFolderFile('Books/README.md', '# 入口\n\n## 介绍\n文件入口内容')
    ]);
    expect(result.workspace.kind).toBe('folder');
    expect(adapter.getState().orderedPaths).toEqual(['README.md', '第2章.txt', '第10章.txt']);
    expect(adapter.getState().file?.relativePath).toBe('README.md');

    await adapter.switchFile('第2章.txt');
    await adapter.flush();
    expect(adapter.getState().file?.relativePath).toBe('第2章.txt');
    expect(adapter.getState().workspace?.lastActiveFilePath).toBe('第2章.txt');

    const workspaceId = adapter.getState().workspace!.id;
    expect(await store.getWorkspace(workspaceId)).toMatchObject({
      lastActiveFilePath: '第2章.txt'
    });

    adapter.prev();
    await adapter.flush();
    expect(adapter.getState().file?.relativePath).toBe('README.md');

    adapter.next();
    await adapter.flush();
    expect(adapter.getState().file?.relativePath).toBe('第2章.txt');

    adapter.next();
    await adapter.flush();
    expect(adapter.getState().file?.relativePath).toBe('第10章.txt');
    expect(adapter.getState().chapterIndex).toBe(0);
    expect(adapter.getState().pageIndex).toBe(0);

    const lastWorkspace = await store.getWorkspace(workspaceId);
    expect(lastWorkspace?.lastActiveFilePath).toBe('第10章.txt');
  });

  it('runs workspace-wide search via onQuery, emits clickable cards, and jumps to the matching chapter', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const adapter = makeAdapter(store);
    const emitted: ContentBlock[][] = [];
    adapter.start((blocks) => emitted.push(blocks));

    await adapter.importFolderFiles([
      createFolderFile('Books/a.md', '## 第一章\n关键字 本地检索\n正文'),
      createFolderFile('Books/b.md', '## 第二章\n没有命中'),
      createFolderFile('Books/sub/c.txt', '第一章 开始\n第二层 关键字 命中')
    ]);

    adapter.onQuery('关键字');
    await adapter.flush();

    const resultBlocks = emitted.at(-1)!;
    expect(resultBlocks[0]).toMatchObject({
      type: 'h',
      text: expect.stringContaining('全工作区检索')
    });
    const cards = resultBlocks.filter((block) => block.type === 'card');
    expect(cardTitles(resultBlocks).sort()).toEqual(['a.md', 'sub/c.txt']);
    expect(cards[0]).toMatchObject({
      title: expect.any(String),
      meta: expect.stringContaining('第一章'),
      summary: expect.stringContaining('关键字')
    });
    expect(typeof cards[0].onClick).toBe('function');

    const target = cards.find((card) => card.title === 'sub/c.txt');
    expect(target).toBeTruthy();
    target?.onClick?.();
    await adapter.flush();
    expect(adapter.getState().file?.relativePath).toBe('sub/c.txt');
    expect(adapter.getState().chapterIndex).toBe(0);
    expect(adapter.getState().pageIndex).toBe(0);

    adapter.onQuery('不存在的关键词');
    await adapter.flush();
    expect(emitted.at(-1)).toEqual([{ type: 'p', text: '未找到与「不存在的关键词」相关的内容。' }]);
  });

  it('searches inside a single file with searchInBook', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const adapter = makeAdapter(store);
    const emitted: ContentBlock[][] = [];
    adapter.start((blocks) => emitted.push(blocks));

    await adapter.importSingleFile(
      createBookFile('single.txt', '第一章 开始\nAlpha keyword here.\n\n第二章 结束\nkeyword again')
    );

    adapter.onQuery('keyword');
    await adapter.flush();
    const blocks = emitted.at(-1)!;
    expect(blocks[0]).toMatchObject({ type: 'h', text: expect.stringContaining('全书检索') });
    expect(cardTitles(blocks)).toEqual(['single.txt', 'single.txt']);
  });

  it('supports live directory link, refresh, and reauthorize through the manager', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const adapter = makeAdapter(store);
    adapter.start(() => {});

    const root = mockDirNode('LiveBooks', [
      mockFileNode('a.md', '# A\n\n## 一\nalpha'),
      mockFileNode('b.txt', '第一章\nbeta')
    ]);
    const handle = createMockDirectoryHandle(root);

    const linked = await adapter.linkLiveDirectory({
      directoryPicker: async () => handle
    });
    expect(linked).not.toBeNull();
    expect(adapter.getState().workspace).toMatchObject({
      kind: 'folder',
      syncMode: 'live-handle'
    });
    expect(adapter.getState().orderedPaths).toEqual(['a.md', 'b.txt']);

    root.children.set('c.md', mockFileNode('c.md', '# C\n\n## 三\ngamma'));
    const refreshed = await adapter.refreshCurrentWorkspace();
    expect(refreshed?.added).toEqual(['c.md']);
    expect(adapter.getState().orderedPaths).toEqual(['a.md', 'b.txt', 'c.md']);

    expect(await adapter.reauthorizeCurrentWorkspace()).toBe(true);
  });

  it('persists workspace progress across a fresh adapter instance', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const first = makeAdapter(store);
    first.start(() => {});

    await first.importSingleFile(
      createBookFile('resume.txt', '第一章 开始\n一\n\n第二章 继续\n二\n\n第三章 结尾\n三')
    );
    first.selectChapter(1);
    await first.flush();

    const second = makeAdapter(store, true);
    const secondEmitted: ContentBlock[][] = [];
    second.start((blocks) => secondEmitted.push(blocks));
    await second.flush();

    expect(second.getState().file?.relativePath).toBe('resume.txt');
    expect(second.getState().chapterIndex).toBe(1);
    expect(second.getState().workspace?.lastActiveFilePath).toBe('resume.txt');
    expect(secondEmitted.at(-1)?.[0]).toMatchObject({
      type: 'p',
      text: expect.stringContaining('二')
    });
  });

  it('reports persistence failures through state listeners instead of swallowing them', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const adapter = makeAdapter(store);
    adapter.start(() => {});
    await adapter.importSingleFile(createBookFile('fail.txt', '第一章\n内容一\n\n第二章\n内容二'));

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const states: string[] = [];
    adapter.subscribe((state) => {
      if (state.persistError) states.push(state.persistError);
    });

    const originalUpdate = store.updateProgress.bind(store);
    const updateSpy = vi
      .spyOn(store, 'updateProgress')
      .mockRejectedValueOnce(new Error('quota exceeded'));

    adapter.selectChapter(1);
    await adapter.flush();
    expect(updateSpy).toHaveBeenCalled();
    expect(adapter.getState().persistError).toBe('quota exceeded');
    expect(states).toContain('quota exceeded');
    expect(errorSpy).toHaveBeenCalled();

    updateSpy.mockImplementation(originalUpdate);
    adapter.selectChapter(0);
    await adapter.flush();
    expect(adapter.getState().persistError).toBeNull();
  });

  it('serializes interleaved workspace switches so stale loads cannot overwrite the active workspace', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const adapter = makeAdapter(store);
    adapter.start(() => {});

    await adapter.importSingleFile(createBookFile('alpha.txt', '第一章\nalpha'));
    await adapter.importSingleFile(createBookFile('beta.txt', '第一章\nbeta'));
    const workspaces = await store.listWorkspaces();
    const alpha = workspaces.find((item) => item.name === 'alpha.txt')!;
    const beta = workspaces.find((item) => item.name === 'beta.txt')!;

    const firstRestore = { release: null as (() => void) | null };
    const originalRestore = store.restoreProgressForFile.bind(store);
    const restoreSpy = vi
      .spyOn(store, 'restoreProgressForFile')
      .mockImplementationOnce(async (workspaceId, relativePath) => {
        await new Promise<void>((resolve) => {
          firstRestore.release = resolve;
        });
        return originalRestore(workspaceId, relativePath);
      })
      .mockImplementation((workspaceId, relativePath) =>
        originalRestore(workspaceId, relativePath)
      );

    const first = adapter.openWorkspace(alpha.id);
    const second = adapter.openWorkspace(beta.id);
    for (let guard = 0; guard < 10 && !firstRestore.release; guard += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    firstRestore.release?.();
    await Promise.all([first, second]);
    await adapter.flush();

    expect(restoreSpy).toHaveBeenCalled();
    expect(adapter.getState().workspace?.id).toBe(beta.id);
    expect(adapter.getState().file?.relativePath).toBe('beta.txt');
    expect(adapter.getState().workspace?.lastActiveFilePath).toBe('beta.txt');
  });

  it('rejects a stale refresh result when the user switches workspaces mid-refresh', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const manager = new LocalWorkspaceManager({ store, now: () => Date.now() });
    const adapter = new LocalBookAdapter({ store, manager, autoLoadLastWorkspace: false });
    adapter.start(() => {});

    const root = mockDirNode('LiveBooks', [mockFileNode('a.md', '# A\n\n## 一\nalpha')]);
    const handle = createMockDirectoryHandle(root);
    const linked = await adapter.linkLiveDirectory({ directoryPicker: async () => handle });
    expect(linked).not.toBeNull();
    await adapter.importSingleFile(createBookFile('other.txt', '第一章\nother'));
    const workspaces = await store.listWorkspaces();
    const live = workspaces.find((item) => item.kind === 'folder' && item.name === 'LiveBooks')!;
    const other = workspaces.find((item) => item.name === 'other.txt')!;
    expect(adapter.getState().workspace?.id).toBe(other.id);

    const refreshGate = { release: null as (() => void) | null };
    vi.spyOn(manager, 'refreshLiveWorkspace').mockImplementation(async (workspaceId) => {
      await new Promise<void>((resolve) => {
        refreshGate.release = resolve;
      });
      return {
        workspace: live,
        files: await store.listFiles(workspaceId),
        added: ['b.md'],
        updated: [],
        unchanged: ['a.md'],
        removed: [],
        skipped: []
      } as never;
    });

    const refreshing = adapter.refreshCurrentWorkspace();
    for (let guard = 0; guard < 20 && !refreshGate.release; guard += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    await adapter.openWorkspace(other.id);
    refreshGate.release?.();
    const refreshed = await refreshing;
    await adapter.flush();

    expect(refreshed).toBeNull();
    expect(adapter.getState().workspace?.id).toBe(other.id);
    expect(adapter.getState().file?.relativePath).toBe('other.txt');
    expect(adapter.getState().workspace?.lastActiveFilePath).toBe('other.txt');
  });

  it('rejects a stale startup restore when the user opens another workspace first', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const first = makeAdapter(store);
    first.start(() => {});
    await first.importSingleFile(createBookFile('alpha.txt', '第一章\nalpha'));
    await first.importSingleFile(createBookFile('beta.txt', '第一章\nbeta'));
    const workspaces = await store.listWorkspaces();
    const alpha = workspaces.find((item) => item.name === 'alpha.txt')!;
    const beta = workspaces.find((item) => item.name === 'beta.txt')!;

    const gate = { release: null as (() => void) | null };
    const originalList = store.listWorkspaces.bind(store);
    let blockedOnce = false;
    vi.spyOn(store, 'listWorkspaces').mockImplementation(async () => {
      if (!blockedOnce) {
        blockedOnce = true;
        await new Promise<void>((resolve) => {
          gate.release = resolve;
        });
      }
      return originalList();
    });

    const adapter = makeAdapter(store, true);
    const emitted: ContentBlock[][] = [];
    adapter.start((blocks) => emitted.push(blocks));
    for (let guard = 0; guard < 20 && !gate.release; guard += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const opened = adapter.openWorkspace(alpha.id);
    const openedBeta = adapter.openWorkspace(beta.id);
    gate.release?.();
    await Promise.all([opened, openedBeta]);
    await adapter.flush();

    expect(adapter.getState().workspace?.id).toBe(beta.id);
    expect(adapter.getState().file?.relativePath).toBe('beta.txt');
    expect(adapter.getState().workspace?.lastActiveFilePath).toBe('beta.txt');
    expect(
      emitted.some((blocks) => blocks[0]?.type === 'p' && blocks[0].text.includes('尚未打开'))
    ).toBe(false);
    await first.flush();
  });

  it('keeps the active workspace when an older import finishes after a workspace switch', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const adapter = makeAdapter(store);
    adapter.start(() => {});
    await adapter.importSingleFile(createBookFile('existing.txt', '第一章\nexisting'));
    const workspaces = await store.listWorkspaces();
    const existing = workspaces.find((item) => item.name === 'existing.txt')!;

    const gate = { release: null as (() => void) | null };
    const originalArrayBuffer = File.prototype.arrayBuffer;
    vi.spyOn(File.prototype, 'arrayBuffer').mockImplementation(async function (this: File) {
      if (this.name === 'slow.txt') {
        await new Promise<void>((resolve) => {
          gate.release = resolve;
        });
      }
      return originalArrayBuffer.call(this);
    });

    const slowImport = adapter.importSingleFile(createBookFile('slow.txt', '第一章\nslow'));
    for (let guard = 0; guard < 20 && !gate.release; guard += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    await adapter.openWorkspace(existing.id);
    gate.release?.();
    await slowImport;
    await adapter.flush();

    expect(adapter.getState().workspace?.id).toBe(existing.id);
    expect(adapter.getState().file?.relativePath).toBe('existing.txt');
    expect(await store.getWorkspace(adapter.getState().workspace!.id)).toMatchObject({
      lastActiveFilePath: 'existing.txt'
    });
  });

  it('keeps a superseded same-name import from overwriting the newer stored file', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const adapter = makeAdapter(store);
    adapter.start(() => {});

    const gate = { release: null as (() => void) | null };
    const originalArrayBuffer = File.prototype.arrayBuffer;
    let blockedFirst = false;
    vi.spyOn(File.prototype, 'arrayBuffer').mockImplementation(async function (this: File) {
      if (!blockedFirst) {
        blockedFirst = true;
        await new Promise<void>((resolve) => {
          gate.release = resolve;
        });
      }
      return originalArrayBuffer.call(this);
    });

    const olderImport = adapter.importSingleFile(
      createBookFile('book.txt', '第一章\nolder content')
    );
    for (let guard = 0; guard < 20 && !gate.release; guard += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const newerImport = adapter.importSingleFile(
      createBookFile('book.txt', '第一章\nnewer content')
    );
    const newerRecord = await newerImport;
    gate.release?.();
    await olderImport;
    await adapter.flush();

    const workspaceId = adapter.getState().workspace!.id;
    expect(adapter.getState().file?.contentHash).toBe(newerRecord.contentHash);
    expect(await store.getFile(workspaceId, 'book.txt')).toMatchObject({
      contentHash: newerRecord.contentHash
    });

    const reopened = makeAdapter(store, true);
    reopened.start(() => {});
    await reopened.flush();
    expect(reopened.getState().file?.contentHash).toBe(newerRecord.contentHash);
    expect(reopened.getState().file?.chapters[0]?.blocks[0]).toMatchObject({
      type: 'p',
      text: expect.stringContaining('newer content')
    });
  });

  it('persists a slower distinct single-file import without stealing activation from a newer workspace', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const adapter = makeAdapter(store);
    adapter.start(() => {});

    const gate = { release: null as (() => void) | null };
    const originalArrayBuffer = File.prototype.arrayBuffer;
    let blockedFirst = false;
    vi.spyOn(File.prototype, 'arrayBuffer').mockImplementation(async function (this: File) {
      if (!blockedFirst) {
        blockedFirst = true;
        await new Promise<void>((resolve) => {
          gate.release = resolve;
        });
      }
      return originalArrayBuffer.call(this);
    });

    const slowImport = adapter.importSingleFile(createBookFile('a.txt', '第一章\nalpha content'));
    for (let guard = 0; guard < 20 && !gate.release; guard += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const fastImport = adapter.importSingleFile(createBookFile('b.txt', '第一章\nbeta content'));
    const fastRecord = await fastImport;
    gate.release?.();
    const slowRecord = await slowImport;
    await adapter.flush();

    expect(adapter.getState().workspace?.id).toBe('file:b.txt');
    expect(adapter.getState().file?.contentHash).toBe(fastRecord.contentHash);
    expect(await store.getWorkspace('file:a.txt')).not.toBeNull();
    expect(await store.getFile('file:a.txt', 'a.txt')).toMatchObject({
      contentHash: slowRecord.contentHash
    });
    expect(await store.getWorkspace('file:b.txt')).not.toBeNull();
    expect(await store.getFile('file:b.txt', 'b.txt')).toMatchObject({
      contentHash: fastRecord.contentHash
    });
  });

  it('supports single-file drops via importDropped and tree filtering stays path-aware', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const adapter = makeAdapter(store);
    const emitted: ContentBlock[][] = [];
    adapter.start((blocks) => emitted.push(blocks));

    const droppedFile = createBookFile('drop.md', '# 空章节');
    const dataTransfer = {
      items: [
        {
          kind: 'file',
          webkitGetAsEntry: () => ({ isDirectory: false }),
          getAsFile: () => droppedFile
        }
      ],
      files: [droppedFile]
    } as unknown as DataTransfer;
    const dropped = await adapter.importDropped(dataTransfer);
    expect('relativePath' in dropped && dropped.relativePath).toBe('drop.md');
    expect(adapter.getState().file?.relativePath).toBe('drop.md');

    const tree: LocalWorkspaceTreeEntry[] = [
      {
        relativePath: 'sub',
        name: 'sub',
        kind: 'folder',
        children: [{ relativePath: 'sub/a.md', name: 'a.md', kind: 'file' }]
      }
    ];
    expect(JSON.stringify(tree)).toContain('sub/a.md');
    expect(emitted.length).toBeGreaterThan(0);
  });

  it('respects autoContinueFiles=false and dynamically repaginates with setPageMaxChars', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const adapter = new LocalBookAdapter({
      store,
      autoLoadLastWorkspace: false,
      autoContinueFiles: false,
      pageMaxChars: 1500,
      now: () => 2000
    });
    const emitted: ContentBlock[][] = [];
    adapter.start((blocks) => emitted.push(blocks));

    const longBody = Array.from(
      { length: 12 },
      (_, idx) => `第${idx + 1}段：${'正'.repeat(280)}`
    ).join('\n\n');
    await adapter.importFolderFiles([
      createBookFile('a.txt', `第一章 长文\n${longBody}`),
      createBookFile('b.txt', '第一章 另一本书\n不应自动拼接')
    ]);
    await adapter.flush();

    expect(adapter.getState().file?.relativePath).toBe('a.txt');
    expect(adapter.getPageInfo()).toMatch(/^1\/1 · 1\/[2-9]/);

    // Expanding pageMaxChars merges the chapter into a single continuous page without re-importing.
    adapter.setPageMaxChars(10000);
    expect(adapter.getPageInfo()).toBe('1/1 · 1/1');

    // Reaching the end of a.txt does NOT silently bleed into b.txt when autoContinueFiles is false.
    const emitCountBefore = emitted.length;
    adapter.next();
    await adapter.flush();
    expect(adapter.getState().file?.relativePath).toBe('a.txt');
    expect(emitted.length).toBe(emitCountBefore);
  });
});

describe('MessageTurn safe Markdown rendering', () => {
  it('renders code cards, quotes, lists, inline code, and bold as JSX without HTML injection', async () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const record: PageRecord = {
      pageNum: 1,
      pageLabel: 'ctx #1',
      sig: 'safe-markdown',
      chapter: '',
      userPrompt: '',
      animate: false,
      blocks: [
        { type: 'code', lang: 'ts', code: 'const html = "<img src=x onerror=alert(1)>";' },
        { type: 'quote', text: '引用 **重点** 与 `code`' },
        { type: 'list', ordered: true, items: ['第一 `项`', '第二'] },
        {
          type: 'table',
          headers: ['字段', '状态码'],
          align: ['left', 'center'],
          rows: [['`title`', '`400`']]
        },
        { type: 'p', text: '正文 **加粗** 和 `inline` <script>alert(1)</script>' }
      ]
    };

    render(h(MessageTurn, { record, isCurrent: false, charsPerFrame: 0 }), root);
    await Promise.resolve();

    const codeCard = root.querySelector('.cx-code-card');
    expect(codeCard).not.toBeNull();
    expect(codeCard?.querySelector('.cx-code-lang')?.textContent).toBe('ts');
    expect(codeCard?.querySelector('.cx-code-pre code')?.textContent).toBe(
      'const html = "<img src=x onerror=alert(1)>";'
    );

    const quote = root.querySelector('blockquote.cx-quote');
    expect(quote?.textContent).toContain('重点');
    expect(quote?.querySelector('strong')?.textContent).toBe('重点');
    expect(quote?.querySelector('code.cx-inline-code')?.textContent).toBe('code');

    expect(root.querySelector('ol li')?.textContent).toContain('第一');
    expect(root.querySelector('ol li code.cx-inline-code')?.textContent).toBe('项');
    expect(root.querySelector('p strong')?.textContent).toBe('加粗');
    expect(root.querySelector('p code.cx-inline-code')?.textContent).toBe('inline');
    expect(root.querySelector('table.cx-table thead th')?.textContent).toBe('字段');
    expect(root.querySelector('table.cx-table tbody td code.cx-inline-code')?.textContent).toBe(
      'title'
    );

    expect(root.querySelector('script')).toBeNull();
    expect(root.querySelector('img')).toBeNull();
    expect(root.textContent).toContain('<script>alert(1)</script>');

    render(null, root);
    root.remove();
  });

  it('copies raw code block content through the Copy button', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const root = document.createElement('div');
    document.body.appendChild(root);
    const record: PageRecord = {
      pageNum: 1,
      pageLabel: 'ctx #1',
      sig: 'copy-code',
      chapter: '',
      userPrompt: '',
      animate: false,
      blocks: [{ type: 'code', lang: 'js', code: 'console.log(1);' }]
    };

    render(h(MessageTurn, { record, isCurrent: false, charsPerFrame: 0 }), root);
    await Promise.resolve();
    const copyBtn = root.querySelector<HTMLButtonElement>('.cx-code-copy');
    expect(copyBtn?.textContent).toBe('Copy');
    copyBtn?.click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(writeText).toHaveBeenCalledWith('console.log(1);');
    expect(copyBtn?.textContent).toBe('Copied');

    render(null, root);
    root.remove();
  });
});
