import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  LOCAL_MAX_FILE_BYTES,
  ZipError,
  ZipReader,
  createZipReader,
  detectLocalBookFormat,
  parseEpub,
  parseLocalBookFile,
  parseZipEntries
} from '../src/core/local-library';

interface ZipFixtureEntry {
  name: string;
  data: string | Uint8Array;
  compress?: boolean;
  method?: number;
  /** Store `data` verbatim as the payload even when method is 8 (for corrupt fixtures). */
  precompressed?: boolean;
}

function encodeData(input: string | Uint8Array): Uint8Array {
  return typeof input === 'string' ? new TextEncoder().encode(input) : input;
}

function buildZip(entries: readonly ZipFixtureEntry[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = new TextEncoder().encode(entry.name);
    const raw = encodeData(entry.data);
    const method = entry.method ?? (entry.compress ? 8 : 0);
    const payload =
      method === 8 && !entry.precompressed ? new Uint8Array(deflateRawSync(raw)) : raw;

    const local = new Uint8Array(30 + name.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(8, method, true);
    localView.setUint32(18, payload.length, true);
    localView.setUint32(22, raw.length, true);
    localView.setUint16(26, name.length, true);
    local.set(name, 30);

    const centralEntry = new Uint8Array(46 + name.length);
    const centralView = new DataView(centralEntry.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0, true);
    centralView.setUint16(10, method, true);
    centralView.setUint32(20, payload.length, true);
    centralView.setUint32(24, raw.length, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint32(42, offset, true);
    centralEntry.set(name, 46);

    chunks.push(local, payload);
    central.push(centralEntry);
    offset += local.length + payload.length;
  }

  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, centralSize, true);
  eocdView.setUint32(16, offset, true);

  const result = new Uint8Array(offset + centralSize + eocd.length);
  let cursor = 0;
  for (const part of [...chunks, ...central, eocd]) {
    result.set(part, cursor);
    cursor += part.length;
  }
  return result;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

const CONTAINER_XML = `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

const OPF_XML = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="bookid" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>零依赖 EPUB 指南</dc:title>
    <dc:language>zh-CN</dc:language>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>
    <item id="c1" href="text/chapter-1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="text/chapter-2.xhtml" media-type="application/xhtml+xml"/>
    <item id="css" href="styles/book.css" media-type="text/css"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="cover" linear="no"/>
    <itemref idref="c1"/>
    <itemref idref="c2"/>
  </spine>
</package>`;

const NCX_XML = `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head/>
  <docTitle><text>零依赖 EPUB 指南</text></docTitle>
  <navMap>
    <navPoint id="p1" playOrder="1">
      <navLabel><text>第一章 解压 ZIP</text></navLabel>
      <content src="text/chapter-1.xhtml"/>
    </navPoint>
    <navPoint id="p2" playOrder="2">
      <navLabel><text>第二章 解析 OPF</text></navLabel>
      <content src="text/chapter-2.xhtml#start"/>
    </navPoint>
  </navMap>
</ncx>`;

const NAV_XHTML = `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <body>
    <nav epub:type="toc">
      <ol><li><a href="text/chapter-1.xhtml">导航标题一</a></li></ol>
    </nav>
  </body>
</html>`;

const CHAPTER_ONE = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第一章 解压 ZIP</title><style>p { color: red; }</style></head>
  <body>
    <h1>第一章 解压 ZIP</h1>
    <p>纯原生 <em>DecompressionStream</em> 可以解压 Deflate 条目。</p>
    <script>window.__evil = true;</script>
    <p>第二段正文 &amp; 安全文本。</p>
  </body>
</html>`;

const CHAPTER_TWO = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>别被标题覆盖</title></head>
  <body>
    <h1>OPF Spine 章节</h1>
    <p>第二章节的正文内容。</p>
    <p>${'长'.repeat(1700)}</p>
  </body>
</html>`;

function navOnlyFallbackOpf(): string {
  return OPF_XML.replace('<spine toc="ncx">', '<spine>')
    .replace('<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>', '')
    .replace(' properties="nav"', '')
    .replace(
      '<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>',
      '<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/><item id="missing" href="missing.xhtml" media-type="application/xhtml+xml"/>'
    )
    .replace('<spine>', '<spine><itemref idref="missing"/>');
}

function buildEpub(overrides: Partial<Record<string, string>> = {}): Uint8Array {
  const files: Record<string, string> = {
    'META-INF/container.xml': CONTAINER_XML,
    'OEBPS/content.opf': OPF_XML,
    'OEBPS/toc.ncx': NCX_XML,
    'OEBPS/nav.xhtml': NAV_XHTML,
    'OEBPS/cover.xhtml': '<html><body><h1>Cover</h1><p>不应出现在 spine 线性章节</p></body></html>',
    'OEBPS/text/chapter-1.xhtml': CHAPTER_ONE,
    'OEBPS/text/chapter-2.xhtml': CHAPTER_TWO,
    'OEBPS/styles/book.css': 'body { margin: 0; }',
    ...overrides
  };

  const entries: ZipFixtureEntry[] = [
    { name: 'mimetype', data: 'application/epub+zip', method: 0 },
    ...Object.entries(files).map(([name, data]) => ({ name, data, compress: true }))
  ];
  return buildZip(entries);
}

describe('ZipReader', () => {
  it('reads stored and deflated entries from a valid archive', async () => {
    const bytes = buildZip([
      { name: 'mimetype', data: 'application/epub+zip' },
      { name: 'OEBPS/hello.txt', data: '你好，EPUB', compress: true }
    ]);
    const reader = createZipReader(bytes);

    expect(reader.entries.map((entry) => entry.name)).toEqual(['mimetype', 'OEBPS/hello.txt']);
    expect(parseZipEntries(bytes)).toHaveLength(2);
    expect(await reader.readText('mimetype')).toBe('application/epub+zip');
    expect(await reader.readText('OEBPS/hello.txt')).toBe('你好，EPUB');
    expect(reader.getEntry('OEBPS/hello.txt')).toMatchObject({
      compressionMethod: 8,
      uncompressedSize: new TextEncoder().encode('你好，EPUB').length
    });
    await expect(reader.readEntry('missing.txt')).rejects.toBeInstanceOf(ZipError);
  });

  it('rejects corrupt archives, bad signatures, and unsupported compression methods', async () => {
    expect(() => new ZipReader(new Uint8Array([1, 2, 3]))).toThrow(ZipError);
    expect(() => new ZipReader(new Uint8Array(64))).toThrow(/未找到中央目录结束记录/);

    const valid = buildZip([{ name: 'a.txt', data: 'abc' }]);
    expect(() => new ZipReader(valid.slice(0, valid.length - 4))).toThrow(ZipError);

    const badCentral = valid.slice();
    badCentral[badCentral.length - 22 - 51] ^= 0xff;
    expect(() => new ZipReader(badCentral)).toThrow(/中央目录签名无效/);

    const unsupported = buildZip([{ name: 'a.txt', data: 'abc', method: 12 }]);
    await expect(new ZipReader(unsupported).readEntry('a.txt')).rejects.toThrow(
      /不支持的 ZIP 压缩方式/
    );

    const invalidOffset = valid.slice();
    const eocd = invalidOffset.length - 22;
    invalidOffset[eocd + 16] = 0;
    invalidOffset[eocd + 17] = 0;
    invalidOffset[eocd + 18] = 1;
    invalidOffset[eocd + 19] = 0;
    expect(() => new ZipReader(invalidOffset)).toThrow(/中央目录越界/);
  });
});

describe('EPUB parser', () => {
  it('extracts metadata, follows spine order, and prefers NCX chapter labels', async () => {
    const parsed = await parseEpub(buildEpub());

    expect(parsed.title).toBe('零依赖 EPUB 指南');
    expect(parsed.chapters.map((chapter) => chapter.index)).toEqual([0, 1]);
    expect(parsed.chapters.map((chapter) => chapter.title)).toEqual([
      '第一章 解压 ZIP',
      '第二章 解析 OPF'
    ]);
    expect(parsed.chapters[0].blocks).toEqual([
      { type: 'p', text: '第一章 解压 ZIP' },
      { type: 'p', text: '纯原生 DecompressionStream 可以解压 Deflate 条目。' },
      { type: 'p', text: '第二段正文 & 安全文本。' }
    ]);
    expect(JSON.stringify(parsed.chapters[0].blocks)).not.toContain('window.__evil');
    expect(JSON.stringify(parsed.chapters[0].blocks)).not.toContain('color: red');

    expect(parsed.chapters[1].blocks[0]).toEqual({ type: 'p', text: 'OPF Spine 章节' });
    expect(parsed.chapters[1].pages.length).toBeGreaterThan(1);
    expect(parsed.chapters.every((chapter) => chapter.pages.length > 0)).toBe(true);
    expect(parsed.charCount).toBe(
      parsed.chapters.reduce((sum, chapter) => sum + chapter.charCount, 0)
    );
  });

  it('supports the unified parseLocalBookFile entrypoint for epub, txt, and markdown', async () => {
    const epub = await parseLocalBookFile('guide.EPUB', toArrayBuffer(buildEpub()));
    expect(epub.title).toBe('零依赖 EPUB 指南');
    expect(epub.chapters).toHaveLength(2);

    const txt = await parseLocalBookFile(
      'note.txt',
      toArrayBuffer(new TextEncoder().encode('第一章 开始\n正文'))
    );
    expect(txt.chapters[0].title).toBe('第一章 开始');

    const md = await parseLocalBookFile(
      'note.md',
      toArrayBuffer(new TextEncoder().encode('---\ntitle: 文档\n---\n\n正文'))
    );
    expect(md.title).toBe('文档');

    const markdownAlias = await parseLocalBookFile(
      'docs/notes.MARKDOWN',
      toArrayBuffer(new TextEncoder().encode('---\ntitle: 别名\n---\n\n正文'))
    );
    expect(markdownAlias.title).toBe('别名');

    await expect(parseLocalBookFile('cover.jpg', new ArrayBuffer(4))).rejects.toThrow(
      /不支持的本地书籍格式/
    );
  });

  it('detects local book formats case-insensitively from the file name', () => {
    expect(detectLocalBookFormat('a.TXT')).toBe('txt');
    expect(detectLocalBookFormat('  a.md  ')).toBe('markdown');
    expect(detectLocalBookFormat('archive.MARKDOWN')).toBe('markdown');
    expect(detectLocalBookFormat('book.EPUB')).toBe('epub');
    expect(detectLocalBookFormat('docs/book.txt')).toBe('txt');
    expect(detectLocalBookFormat('archive.txt.zip')).toBeNull();
    expect(detectLocalBookFormat('folder.txt/file')).toBeNull();
    expect(detectLocalBookFormat('README')).toBeNull();
    expect(detectLocalBookFormat('')).toBeNull();
  });

  it('rejects oversized local book buffers with a clear error', async () => {
    const huge = { byteLength: LOCAL_MAX_FILE_BYTES + 1 } as ArrayBuffer;
    await expect(parseLocalBookFile('huge.txt', huge)).rejects.toThrow(/过大/);
    await expect(parseEpub(huge)).rejects.toBeInstanceOf(ZipError);
  });

  it('ignores inert template and noembed markup when extracting text', async () => {
    const parsed = await parseEpub(
      buildEpub({
        'OEBPS/text/chapter-1.xhtml': `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <body>
    <p>可见正文</p>
    <template><p>模板中的隐藏文本</p></template>
    <noembed>回退内容不应出现</noembed>
    <noframes>帧回退内容不应出现</noframes>
    <p>后续正文</p>
  </body>
</html>`
      })
    );
    const text = JSON.stringify(parsed.chapters[0].blocks);
    expect(text).toContain('可见正文');
    expect(text).toContain('后续正文');
    expect(text).not.toContain('模板中的隐藏文本');
    expect(text).not.toContain('回退内容不应出现');
    expect(text).not.toContain('帧回退内容不应出现');
  });

  it('throws readable Chinese errors for broken EPUB containers and XML', async () => {
    const noContainer = buildZip([{ name: 'mimetype', data: 'application/epub+zip' }]);
    await expect(parseEpub(noContainer)).rejects.toThrow(/缺少 META-INF\/container\.xml/);

    await expect(
      parseEpub(buildZip([{ name: 'META-INF/container.xml', data: '<container><rootfiles>' }]))
    ).rejects.toThrow(/XML 文档解析失败/);

    await expect(
      parseEpub(buildEpub({ 'META-INF/container.xml': '<container><rootfiles/></container>' }))
    ).rejects.toThrow(/未声明 OPF 根文件/);

    await expect(parseEpub(new Uint8Array([9, 9, 9]))).rejects.toBeInstanceOf(ZipError);
  });

  it('skips unreadable chapter documents instead of failing the whole book', async () => {
    const brokenChapter = buildZip([
      { name: 'mimetype', data: 'application/epub+zip' },
      { name: 'META-INF/container.xml', data: CONTAINER_XML, compress: true },
      { name: 'OEBPS/content.opf', data: OPF_XML, compress: true },
      {
        name: 'OEBPS/text/chapter-1.xhtml',
        data: 'not deflate data',
        method: 8,
        precompressed: true
      },
      { name: 'OEBPS/text/chapter-2.xhtml', data: CHAPTER_TWO, compress: true }
    ]);
    const parsed = await parseEpub(brokenChapter);
    expect(parsed.chapters).toHaveLength(1);
    expect(parsed.chapters[0].title).toBe('OPF Spine 章节');

    const fallbackSkipped = await parseEpub(
      buildZip([
        { name: 'mimetype', data: 'application/epub+zip' },
        { name: 'META-INF/container.xml', data: CONTAINER_XML, compress: true },
        {
          name: 'OEBPS/content.opf',
          data: navOnlyFallbackOpf(),
          compress: true
        },
        { name: 'OEBPS/cover.xhtml', data: '<html><body><p>封面</p></body></html>' },
        { name: 'OEBPS/text/chapter-1.xhtml', data: CHAPTER_TWO, compress: true }
      ])
    );
    expect(fallbackSkipped.chapters).toHaveLength(1);
    expect(fallbackSkipped.chapters[0].title).toBe('OPF Spine 章节');
  });

  it('falls back from NCX to EPUB3 nav labels and then to document headings', async () => {
    const navOnlyOpf = OPF_XML.replace('<spine toc="ncx">', '<spine>').replace(
      '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
      ''
    );
    const navOnly = await parseEpub(buildEpub({ 'OEBPS/content.opf': navOnlyOpf }));
    expect(navOnly.chapters.map((chapter) => chapter.title)).toEqual([
      '导航标题一',
      'OPF Spine 章节'
    ]);

    const headingOnly = await parseEpub(
      buildEpub({
        'OEBPS/content.opf': navOnlyOpf.replace(' properties="nav"', '')
      })
    );
    expect(headingOnly.chapters.map((chapter) => chapter.title)).toEqual([
      '第一章 解压 ZIP',
      'OPF Spine 章节'
    ]);

    const fallback = await parseEpub(
      buildEpub({
        'OEBPS/content.opf': navOnlyOpf.replace(' properties="nav"', ''),
        'OEBPS/text/chapter-1.xhtml':
          '<html xmlns="http://www.w3.org/1999/xhtml"><body><p>无标题正文</p></body></html>',
        'OEBPS/text/chapter-2.xhtml':
          '<html xmlns="http://www.w3.org/1999/xhtml"><body><p>无标题正文二</p></body></html>'
      })
    );
    expect(fallback.chapters.map((chapter) => chapter.title)).toEqual(['chapter-1', 'chapter-2']);
  });
});
