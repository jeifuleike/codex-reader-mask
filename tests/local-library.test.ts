import { describe, expect, it } from 'vitest';
import {
  FILE_STORE,
  LOCAL_LIBRARY_DB_NAME,
  LocalLibraryStore,
  PROGRESS_STORE,
  WORKSPACE_STORE,
  computeContentHash,
  createLocalLibraryStore,
  decodeTxtBytes,
  makeFileId,
  paginateBlocks,
  parseMarkdown,
  parseTxt,
  searchInBook
} from '../src/core/local-library';
import type {
  LocalFileRecord,
  LocalParsedDocument,
  LocalWorkspaceRecord
} from '../src/core/local-library';
import { computeBlocksSignature } from '../src/core/pagination';

const GBK_TXT = Uint8Array.from([
  0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x20, 0xd0, 0xf2, 0xd5, 0xc2, 0xb2, 0xe2, 0xca, 0xd4, 0x0a,
  0xd5, 0xe2, 0xca, 0xc7, 0xb9, 0xfa, 0xb1, 0xea, 0xb1, 0xe0, 0xc2, 0xeb, 0xd5, 0xfd, 0xce, 0xc4,
  0xc4, 0xda, 0xc8, 0xdd, 0xa1, 0xa3, 0x0a, 0xb5, 0xda, 0xb6, 0xfe, 0xd5, 0xc2, 0x20, 0xbc, 0xcc,
  0xd0, 0xf8
]);

function parsedText(doc: LocalParsedDocument): string {
  return doc.chapters
    .map((chapter) => chapter.blocks.map((block) => JSON.stringify(block)).join('\n'))
    .join('\n');
}

function makeFile(
  workspaceId: string,
  relativePath: string,
  doc: LocalParsedDocument
): LocalFileRecord {
  return {
    id: makeFileId(workspaceId, relativePath),
    workspaceId,
    relativePath,
    name: relativePath.split('/').pop() || relativePath,
    title: doc.title,
    chapters: doc.chapters,
    contentHash: computeContentHash(parsedText(doc)),
    charCount: doc.charCount,
    currentChapterIndex: 0,
    currentPageIndex: 0,
    updatedAt: 0
  };
}

interface FakeRequest<T> {
  result: T;
  error: Error | null;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
  onupgradeneeded: (() => void) | null;
}

function makeFakeRequest<T>(executor: (req: FakeRequest<T>) => void): FakeRequest<T> {
  const req: FakeRequest<T> = {
    result: undefined as T,
    error: null,
    onsuccess: null,
    onerror: null,
    onupgradeneeded: null
  };
  queueMicrotask(() => executor(req));
  return req;
}

function createFakeIndexedDbFactory() {
  const opened: string[] = [];
  const created: string[] = [];
  const records = new Map<string, Map<string, unknown>>();

  const dataFor = (name: string) => {
    let data = records.get(name);
    if (!data) {
      data = new Map<string, unknown>();
      records.set(name, data);
    }
    return data;
  };

  const makeStore = (name: string) => ({
    createIndex() {
      return this;
    },
    put(value: Record<string, unknown>) {
      return makeFakeRequest<undefined>((req) => {
        const key = name === PROGRESS_STORE ? value.contentHash : value.id;
        dataFor(name).set(String(key), structuredClone(value));
        req.result = undefined;
        req.onsuccess?.();
      });
    },
    get(key: unknown) {
      return makeFakeRequest<unknown>((req) => {
        req.result = dataFor(name).get(String(key));
        req.onsuccess?.();
      });
    },
    getAll() {
      return makeFakeRequest<unknown[]>((req) => {
        req.result = Array.from(dataFor(name).values());
        req.onsuccess?.();
      });
    },
    delete(key: unknown) {
      return makeFakeRequest<undefined>((req) => {
        dataFor(name).delete(String(key));
        req.result = undefined;
        req.onsuccess?.();
      });
    },
    index(indexName: string) {
      return {
        getAll(query: unknown) {
          return makeFakeRequest<unknown[]>((req) => {
            req.result = Array.from(dataFor(name).values()).filter((row) => {
              return (row as Record<string, unknown>)[indexName] === query;
            });
            req.onsuccess?.();
          });
        },
        get(query: unknown[]) {
          return makeFakeRequest<unknown>((req) => {
            req.result = Array.from(dataFor(name).values()).find((row) => {
              const record = row as Record<string, unknown>;
              return record.workspaceId === query[0] && record.relativePath === query[1];
            });
            req.onsuccess?.();
          });
        }
      };
    }
  });

  const factory = {
    open(dbName: string) {
      opened.push(dbName);
      const storeNames = new Set<string>();
      return makeFakeRequest<unknown>((req) => {
        req.result = {
          objectStoreNames: { contains: (name: string) => storeNames.has(name) },
          createObjectStore: (name: string) => {
            storeNames.add(name);
            created.push(name);
            return makeStore(name);
          },
          transaction: (name: string) => {
            const store = makeStore(name);
            const tx: Record<string, unknown> = {
              objectStore: () => store,
              oncomplete: null,
              onerror: null,
              onabort: null
            };
            queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
            return tx;
          }
        };
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
    }
  };

  return { factory: factory as unknown as IDBFactory, opened, created };
}

describe('TXT parser', () => {
  it('decodes UTF-8 with BOM and detects Chinese and English chapter headings', () => {
    const source =
      '\uFEFF第一章 开端\n第一段内容。\n\n第二章 结尾\n第二段内容。\nChapter 3 Next\nEnglish body.';
    const parsed = parseTxt(source);

    expect(parsed.chapters.map((c) => c.title)).toEqual([
      '第一章 开端',
      '第二章 结尾',
      'Chapter 3 Next'
    ]);
    expect(parsed.chapters[0].blocks).toEqual([{ type: 'p', text: '第一段内容。' }]);
    expect(parsed.chapters[2].pages[0][0]).toEqual({ type: 'p', text: 'English body.' });
    expect(parsed.charCount).toBeGreaterThan(0);
  });

  it('detects prologue and epilogue headings', () => {
    const parsed = parseTxt('楔子\n引子正文\n\n番外篇 日常\n番外内容\n\n尾声\n结束');
    expect(parsed.chapters.map((c) => c.title)).toEqual(['楔子', '番外篇 日常', '尾声']);
  });

  it('falls back from invalid UTF-8 to GB18030 without mojibake', () => {
    const decoded = decodeTxtBytes(GBK_TXT);
    expect(decoded.encoding).toBe('gb18030');
    expect(decoded.text).toContain('第一章 序章测试');
    expect(decoded.text).toContain('这是国标编码正文内容。');
    expect(decoded.text).toContain('第二章 继续');

    const parsed = parseTxt(GBK_TXT);
    expect(parsed.chapters.map((c) => c.title)).toEqual(['第一章 序章测试', '第二章 继续']);
    expect(parsed.chapters[0].pages[0]).toEqual([{ type: 'p', text: '这是国标编码正文内容。' }]);
  });

  it('auto-slices long headingless text into Section NN and splits long chapters into pages', () => {
    const plain = Array.from({ length: 2500 }, (_, i) => (i % 50 === 0 ? '\n' : '字')).join('');
    const parsed = parseTxt(plain);
    expect(parsed.chapters.length).toBeGreaterThanOrEqual(2);
    expect(parsed.chapters[0].title).toBe('Section 01');
    expect(parsed.chapters[1].title).toBe('Section 02');
    expect(parsed.chapters[0].pages.length).toBeGreaterThan(1);
    expect(parsed.chapters[0].pages.flat().length).toBeGreaterThan(10);

    const longChapter = `第一章 长章\n${'甲'.repeat(1400)}\n\n${'乙'.repeat(1400)}`;
    const longParsed = parseTxt(longChapter);
    expect(longParsed.chapters).toHaveLength(1);
    expect(longParsed.chapters[0].pages.length).toBeGreaterThanOrEqual(2);
    expect(longParsed.chapters[0].charCount).toBeGreaterThan(1500);
  });
});

describe('Markdown parser', () => {
  const markdown = `---
title: 本地阅读架构
tags:
  - demo
---

\`\`\`ts
const x = 1;
\`\`\`

> 引用内容
> 第二行

- item a
- item b

1. first
2. second

## 第一章 解析器

正文段落。

### 子标题

- inside item
`;

  it('strips frontmatter and emits structured safe blocks', () => {
    const parsed = parseMarkdown(markdown);
    expect(parsed.title).toBe('本地阅读架构');
    expect(parsed.chapters.map((c) => c.title)).toEqual(['本地阅读架构', '第一章 解析器']);
    expect(parsed.chapters[0].blocks).toEqual([
      { type: 'code', lang: 'ts', code: 'const x = 1;' },
      { type: 'quote', text: '引用内容\n第二行' },
      { type: 'list', items: ['item a', 'item b'] },
      { type: 'list', ordered: true, items: ['first', 'second'] }
    ]);
    expect(parsed.chapters[1].blocks).toEqual([
      { type: 'p', text: '正文段落。' },
      { type: 'h', text: '子标题', level: 3 },
      { type: 'list', items: ['inside item'] }
    ]);
  });

  it('falls back to a single chapter and paginates long markdown content', () => {
    const long = `${'长段落'.repeat(900)}\n\n\`\`\`js\n${'console.log(1);\n'.repeat(100)}\`\`\``;
    const parsed = parseMarkdown(long);
    expect(parsed.chapters).toHaveLength(1);
    expect(parsed.chapters[0].pages.length).toBeGreaterThan(1);
  });

  it('keeps fenced headings inside code and does not split on them', () => {
    const doc = '## A\n```md\n## Not A Heading\n```\n## B\ntext';
    const parsed = parseMarkdown(doc);
    expect(parsed.chapters.map((c) => c.title)).toEqual(['A', 'B']);
    expect(parsed.chapters[0].blocks[0]).toEqual({
      type: 'code',
      lang: 'md',
      code: '## Not A Heading'
    });
  });

  it('splits on ### when no h1/h2 headings exist and defaults to one chapter', () => {
    const withH3 = parseMarkdown('### 小节一\n内容\n### 小节二\n内容');
    expect(withH3.chapters.map((c) => c.title)).toEqual(['小节一', '小节二']);

    const plain = parseMarkdown('Just a paragraph.\n\nAnother one.');
    expect(plain.chapters).toHaveLength(1);
    expect(plain.chapters[0].title).toBe('Section 1');
  });

  it('treats spaced thematic breaks as breaks instead of list items', () => {
    for (const rule of ['* * *', '- - -', '***']) {
      const parsed = parseMarkdown(`before\n\n${rule}\n\nafter`);
      expect(parsed.chapters[0].blocks).toEqual([
        { type: 'p', text: 'before' },
        { type: 'p', text: 'after' }
      ]);
    }
    const withList = parseMarkdown('* item\n- other');
    expect(withList.chapters[0].blocks).toEqual([{ type: 'list', items: ['item', 'other'] }]);
  });

  it('parses GFM pipe tables with alignment and inline code pipes', () => {
    const md = [
      '## 校验用例',
      '| 请求体 | 预期状态码 | 失败阶段 |',
      '| :--- | :---: | ---: |',
      '| `{"title":" "}` | `400` | Bean Validation |',
      '| `{"a":"x|y"}` | `201` | 全部通过 |'
    ].join('\n');
    const parsed = parseMarkdown(md);
    expect(parsed.chapters[0].blocks).toEqual([
      {
        type: 'table',
        headers: ['请求体', '预期状态码', '失败阶段'],
        align: ['left', 'center', 'right'],
        rows: [
          ['`{"title":" "}`', '`400`', 'Bean Validation'],
          ['`{"a":"x|y"}`', '`201`', '全部通过']
        ]
      }
    ]);
  });

  it('computes stable content hashes regardless of BOM and CRLF', () => {
    const a = computeContentHash('hello\r\nworld');
    const b = computeContentHash('\uFEFFhello\nworld');
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('pagination continuations', () => {
  it('marks oversized list item chunks as continuations without changing source blocks', () => {
    const doc = parseMarkdown(`- ${'a'.repeat(1501)}\n- tail`);
    const block = doc.chapters[0].blocks[0];
    expect(block).toEqual({ type: 'list', items: ['a'.repeat(1501), 'tail'] });

    const flat = doc.chapters[0].pages.flat();
    expect(
      flat.every(
        (piece) => piece.type !== 'list' || piece.items.every((item) => item.length <= 1500)
      )
    ).toBe(true);
    const listPieces = flat.filter((piece) => piece.type === 'list');
    expect(listPieces).toHaveLength(3);
    expect(listPieces[0]).toMatchObject({ items: ['a'.repeat(1500)] });
    expect(listPieces[0].continuation).toBeUndefined();
    expect(listPieces[1]).toMatchObject({ items: ['a'], continuation: true });
    expect(listPieces[2]).toMatchObject({ items: ['tail'] });
    expect(listPieces[2].continuation).toBeUndefined();
    expect(paginateBlocks(doc.chapters[0].blocks, 1500).flat()).toEqual(flat);
  });
});

describe('pagination signature', () => {
  it('handles code, quote, list, and heading level blocks deterministically', () => {
    const blocks = [
      { type: 'h' as const, text: 'Head', level: 2 as const },
      { type: 'code' as const, lang: 'ts', code: 'const a = 1;' },
      { type: 'quote' as const, text: 'quoted' },
      { type: 'list' as const, items: ['a', 'b'] },
      { type: 'list' as const, ordered: true, items: ['1', '2'] }
    ];
    const sig = computeBlocksSignature(blocks);
    expect(sig).toContain('Head');
    expect(sig).toContain('code:ts|const a = 1;');
    expect(sig).toContain('quote:quoted');
    expect(sig).toContain('ul:a\u001fb');
    expect(sig).toContain('ol:1\u001f2');
    expect(sig).toBe(computeBlocksSignature(blocks));
  });
});

describe('searchInBook', () => {
  it('returns chapter, page, and contextual snippets for repeated matches', () => {
    const doc = parseMarkdown('## 第一章\nAlpha keyword here and keyword again.');
    const file = makeFile('ws', 'a.md', doc);
    const results = searchInBook(file, 'keyword');
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({
      chapterIndex: 0,
      chapterTitle: '第一章',
      pageIndex: 0
    });
    expect(results[0].snippet).toContain('keyword');
    expect(results[0].matchStart).toBeLessThanOrEqual(results[0].matchEnd);
    expect(searchInBook(file, '')).toEqual([]);
  });

  it('maps unicode lowercase expansions to original offsets and snippets', () => {
    const shortDoc = parseTxt('İx');
    const shortFile = makeFile('ws', 'unicode.txt', shortDoc);
    const shortResults = searchInBook(shortFile, 'x');
    expect(shortResults).toHaveLength(1);
    expect(shortResults[0]).toMatchObject({ matchStart: 1, matchEnd: 2 });
    expect(shortResults[0].snippet).toContain('x');

    const longDoc = parseTxt(`${'İ'.repeat(40)} x`);
    const longFile = makeFile('ws', 'long-unicode.txt', longDoc);
    const longResults = searchInBook(longFile, 'x');
    expect(longResults).toHaveLength(1);
    expect(longResults[0]).toMatchObject({ matchStart: 41, matchEnd: 42 });
    expect(longResults[0].snippet).toContain('x');
    expect(longResults[0].snippet).not.toBe('…');
  });

  it('preserves context-sensitive lowercase matching for both query directions', () => {
    const upperDoc = makeFile('ws', 'sigma-upper.txt', parseTxt('ΟΣ'));
    expect(searchInBook(upperDoc, 'ος')).toEqual([
      expect.objectContaining({ matchStart: 0, matchEnd: 2, snippet: 'ΟΣ' })
    ]);

    const lowerDoc = makeFile('ws', 'sigma-lower.txt', parseTxt('ος'));
    expect(searchInBook(lowerDoc, 'ΟΣ')).toEqual([
      expect.objectContaining({ matchStart: 0, matchEnd: 2, snippet: 'ος' })
    ]);
  });
});

describe('LocalLibraryStore memory fallback', () => {
  it('supports workspace and file CRUD plus progress restore and search', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const workspace: LocalWorkspaceRecord = {
      id: 'ws-1',
      name: 'Books',
      kind: 'folder',
      syncMode: 'snapshot',
      tree: [{ relativePath: 'ch1.txt', name: 'ch1.txt', kind: 'file' }],
      lastActiveFilePath: 'ch1.txt',
      updatedAt: 1
    };
    await store.saveWorkspace(workspace);
    expect((await store.listWorkspaces()).map((w) => w.id)).toEqual(['ws-1']);

    const doc = parseMarkdown('# Title\n\n## One\nalpha beta gamma\n\n## Two\ndelta alpha');
    const file = makeFile('ws-1', 'nested/book.md', doc);
    const saved = await store.saveFile(file);
    expect(saved.id).toBe(makeFileId('ws-1', 'nested/book.md'));
    expect(await store.getFile('ws-1', 'nested/book.md')).toMatchObject({
      relativePath: 'nested/book.md',
      contentHash: file.contentHash
    });
    expect((await store.listFiles('ws-1')).map((f) => f.relativePath)).toEqual(['nested/book.md']);

    const updated = await store.updateProgress('ws-1', 'nested/book.md', 1, 0);
    expect(updated?.currentChapterIndex).toBe(1);
    expect((await store.getProgressByHash(file.contentHash))?.currentChapterIndex).toBe(1);

    // Cross-device re-upload: new workspace path, same content hash, fresh 0/0 position.
    const reuploaded = makeFile('ws-2', 'copy/book.md', doc);
    const restored = await store.saveFile(reuploaded);
    expect(restored.currentChapterIndex).toBe(1);
    expect(restored.currentPageIndex).toBe(0);

    const results = await store.searchFile('ws-1', 'nested/book.md', 'alpha');
    expect(results).toHaveLength(2);
    expect(results[0].chapterTitle).toBe('One');

    await store.deleteFile('ws-1', 'nested/book.md');
    expect(await store.getFile('ws-1', 'nested/book.md')).toBeNull();
    await store.deleteWorkspace('ws-1');
    expect(await store.getWorkspace('ws-1')).toBeNull();
  });

  it('clamps out-of-range progress updates and tolerates missing files', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    expect(await store.updateProgress('none', 'x.md', 3, 3)).toBeNull();

    const doc = parseMarkdown('## A\nshort');
    await store.saveFile(makeFile('ws', 'x.md', doc));
    const updated = await store.updateProgress('ws', 'x.md', 99, 99);
    expect(updated?.currentChapterIndex).toBe(0);
    expect(updated?.currentPageIndex).toBe(0);
  });

  it('looks up memory files by workspace path even with a custom record id', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const doc = parseMarkdown('## A\nhello');
    const custom = { ...makeFile('ws', 'a.txt', doc), id: 'custom' };
    await store.saveFile(custom);

    expect((await store.getFile('ws', 'a.txt'))?.id).toBe('custom');
    expect((await store.getFileById('custom'))?.id).toBe('custom');
    expect((await store.updateProgress('ws', 'a.txt', 0, 0))?.id).toBe('custom');

    await store.deleteFile('ws', 'a.txt');
    expect(await store.getFile('ws', 'a.txt')).toBeNull();
    expect(await store.getFileById('custom')).toBeNull();
  });

  it('rejects memory saves that collide on workspace and relative path', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const original = { ...makeFile('ws', 'a.txt', parseMarkdown('## A\nhello')), id: 'custom' };
    await store.saveFile(original);

    const conflicting = makeFile('ws', 'a.txt', parseMarkdown('## A\nworld'));
    await expect(store.saveFile(conflicting)).rejects.toMatchObject({ name: 'ConstraintError' });

    expect(await store.getFile('ws', 'a.txt')).toMatchObject({
      id: 'custom',
      relativePath: 'a.txt'
    });
    expect((await store.searchFile('ws', 'a.txt', 'hello')).length).toBe(1);
    expect(await store.searchFile('ws', 'a.txt', 'world')).toEqual([]);
    expect((await store.listFiles('ws')).length).toBe(1);

    const updated = await store.saveFile({ ...original, id: 'custom' });
    expect(updated.id).toBe('custom');

    await store.deleteFile('ws', 'a.txt');
    expect(await store.getFile('ws', 'a.txt')).toBeNull();
    expect(await store.getFileById(makeFileId('ws', 'a.txt'))).toBeNull();
  });

  it('does not overwrite hash progress when a duplicate-path save is rejected', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const doc = parseMarkdown('## A\none\n\n## B\ntwo\n\n## C\nthree');
    const original = {
      ...makeFile('ws', 'a.md', doc),
      id: 'custom',
      currentChapterIndex: 1,
      currentPageIndex: 0
    };
    await store.saveFile(original);

    const duplicate = {
      ...makeFile('ws', 'a.md', doc),
      id: 'other',
      currentChapterIndex: 2,
      currentPageIndex: 0
    };
    await expect(store.saveFile(duplicate)).rejects.toMatchObject({ name: 'ConstraintError' });

    expect(await store.getProgressByHash(original.contentHash)).toMatchObject({
      currentChapterIndex: 1,
      currentPageIndex: 0
    });
    const restored = await store.restoreProgressForFile('ws', 'a.md');
    expect(restored).toMatchObject({
      id: 'custom',
      currentChapterIndex: 1,
      currentPageIndex: 0
    });
  });

  it('clamps restored progress to the receiving file pages before persisting', async () => {
    const store = createLocalLibraryStore({ indexedDB: null });
    const doc = parseMarkdown('x'.repeat(1600));
    const original = makeFile('ws', 'long.md', doc);
    expect(doc.chapters[0].pages).toHaveLength(2);
    await store.saveFile(original);
    await store.updateProgress('ws', 'long.md', 0, 1);

    const repaginatedDoc: LocalParsedDocument = {
      ...doc,
      chapters: [
        {
          ...doc.chapters[0],
          pages: paginateBlocks(doc.chapters[0].blocks, 3000)
        }
      ]
    };
    expect(repaginatedDoc.chapters[0].pages).toHaveLength(1);
    const copy = makeFile('ws-2', 'copy.md', repaginatedDoc);
    const saved = await store.saveFile(copy);
    expect(saved.currentChapterIndex).toBe(0);
    expect(saved.currentPageIndex).toBe(0);
    expect((await store.getProgressByHash(copy.contentHash))?.currentPageIndex).toBe(0);

    const validStore = createLocalLibraryStore({ indexedDB: null });
    const validDoc = parseMarkdown('## A\none\n\n## B\ntwo');
    const validFile = makeFile('vws', 'valid.md', validDoc);
    await validStore.saveFile(validFile);
    await validStore.updateProgress('vws', 'valid.md', 1, 0);
    const validCopy = await validStore.saveFile(makeFile('vws-2', 'valid.md', validDoc));
    expect(validCopy.currentChapterIndex).toBe(1);
    expect(validCopy.currentPageIndex).toBe(0);
  });

  it('uses an injected IndexedDB factory and opens all three tables', async () => {
    const { factory, opened, created } = createFakeIndexedDbFactory();
    const store = new LocalLibraryStore({ indexedDB: factory });

    await store.saveWorkspace({
      id: 'ws',
      name: 'Fake',
      kind: 'file',
      syncMode: 'snapshot',
      tree: [],
      updatedAt: 1
    });
    expect(opened).toContain(LOCAL_LIBRARY_DB_NAME);
    expect(created).toEqual([WORKSPACE_STORE, FILE_STORE, PROGRESS_STORE]);
    expect(await store.getWorkspace('ws')).toMatchObject({ name: 'Fake' });

    const doc = parseMarkdown('## A\nhello alpha\n\n## B\nbeta alpha');
    const saved = await store.saveFile(makeFile('ws', 'book.md', doc));
    expect(saved.currentChapterIndex).toBe(0);
    await store.updateProgress('ws', 'book.md', 1, 0);
    expect((await store.getFile('ws', 'book.md'))?.currentChapterIndex).toBe(1);
    expect((await store.searchFile('ws', 'book.md', 'alpha')).length).toBe(2);
    expect((await store.listFiles('ws')).length).toBe(1);
    await store.deleteWorkspace('ws');
    expect(await store.getWorkspace('ws')).toBeNull();
    expect(await store.listFiles('ws')).toEqual([]);
  });
});
