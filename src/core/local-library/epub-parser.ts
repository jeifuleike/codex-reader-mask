import type { ContentBlock, TextBlock } from '../../types/adapter';
import { LOCAL_MAX_FILE_BYTES } from './folder-scanner';
import { TXT_PAGE_MAX_CHARS, measureBlockChars, paginateBlocks } from './txt-parser';
import type { LocalParsedChapter, LocalParsedDocument } from './types';
import { ZipError, ZipReader } from './zip-reader';

const CONTAINER_PATH = 'META-INF/container.xml';
const NCX_MEDIA_TYPE = 'application/x-dtbncx+xml';
const NAV_PROPERTY = 'nav';

interface OpfManifestItem {
  id: string;
  href: string;
  mediaType: string;
  properties: string[];
}

interface OpfPackage {
  rootPath: string;
  rootDir: string;
  title?: string;
  manifest: Map<string, OpfManifestItem>;
  spine: string[];
  tocId?: string;
}

interface XmlDocumentLike {
  getElementsByTagName(name: string): ArrayLike<Element>;
}

function parseXmlDocument(input: string): Document {
  if (typeof DOMParser !== 'function') {
    throw new ZipError('当前环境不支持原生 DOMParser，无法解析 EPUB 文档');
  }
  const parsed = new DOMParser().parseFromString(input, 'application/xml');
  if (!parsed?.documentElement || parsed.getElementsByTagName('parsererror').length > 0) {
    throw new ZipError('EPUB 文件已损坏：XML 文档解析失败');
  }
  return parsed;
}

function decodeText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
}

function localNameOf(element: Element): string {
  const local = (element as Element & { localName?: string }).localName;
  if (local) return local;
  const tag = element.tagName || element.nodeName || '';
  const colon = tag.indexOf(':');
  return colon >= 0 ? tag.slice(colon + 1) : tag;
}

function elementsByLocalName(root: XmlDocumentLike, name: string): Element[] {
  const result: Element[] = [];
  const all = root.getElementsByTagName('*');
  for (let i = 0; i < all.length; i += 1) {
    const element = all[i];
    if (localNameOf(element) === name) result.push(element);
  }
  return result;
}

function firstElementByLocalName(root: Document | Element, name: string): Element | null {
  if (root instanceof Element && localNameOf(root) === name) return root;
  const scope = root as unknown as XmlDocumentLike;
  if (typeof scope.getElementsByTagName !== 'function') return null;
  return elementsByLocalName(scope, name)[0] ?? null;
}

function attr(element: Element | null, name: string): string {
  if (!element) return '';
  const direct = element.getAttribute(name);
  if (direct !== null) return direct;
  const attributes = element.attributes;
  for (let i = 0; i < attributes.length; i += 1) {
    const attribute = attributes[i];
    const local = attribute.localName || attribute.name.split(':').pop() || attribute.name;
    if (local === name) return attribute.value;
  }
  return '';
}

function normalizeTitleText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function dirName(path: string): string {
  const index = path.lastIndexOf('/');
  return index >= 0 ? path.slice(0, index) : '';
}

function resolveZipPath(baseDir: string, href: string): string {
  const cleanHref = href.split('#')[0].split('?')[0].trim();
  if (!cleanHref) return '';
  let decoded = cleanHref;
  try {
    decoded = decodeURIComponent(cleanHref);
  } catch {
    decoded = cleanHref;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(decoded)) return '';

  const segments = [...baseDir.split('/').filter(Boolean), ...decoded.split('/')];
  const stack: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      stack.pop();
      continue;
    }
    stack.push(segment);
  }
  return stack.join('/');
}

function locateContainerPath(zip: ZipReader): string {
  const containerEntry =
    zip.getEntry(CONTAINER_PATH) ??
    zip.entries.find((entry) => entry.name.toLowerCase() === CONTAINER_PATH.toLowerCase());
  if (!containerEntry) {
    throw new ZipError('无效的 EPUB 文件：缺少 META-INF/container.xml');
  }
  return containerEntry.name;
}

function readPackagePath(containerXml: string): string {
  const containerDoc = parseXmlDocument(containerXml);
  const rootfiles = elementsByLocalName(containerDoc, 'rootfile');
  let fallback: string | undefined;
  for (const rootfile of rootfiles) {
    const fullPath = attr(rootfile, 'full-path');
    if (!fullPath) continue;
    if (attr(rootfile, 'media-type') === 'application/oebps-package+xml') return fullPath;
    if (!fallback) fallback = fullPath;
  }
  if (fallback) return fallback;
  throw new ZipError('无效的 EPUB 文件：container.xml 未声明 OPF 根文件');
}

function parseOpfPackage(text: string, opfPath: string): OpfPackage {
  const normalizedOpfPath = opfPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const doc = parseXmlDocument(text);

  const metadata = firstElementByLocalName(doc, 'metadata');
  const titleElement = metadata ? firstElementByLocalName(metadata, 'title') : null;
  const titleText = normalizeTitleText(titleElement?.textContent ?? '');

  const manifest = new Map<string, OpfManifestItem>();
  const manifestElement = firstElementByLocalName(doc, 'manifest');
  if (manifestElement) {
    for (const item of elementsByLocalName(manifestElement, 'item')) {
      const id = attr(item, 'id');
      const href = attr(item, 'href');
      if (!id || !href) continue;
      manifest.set(id, {
        id,
        href,
        mediaType: attr(item, 'media-type'),
        properties: attr(item, 'properties').split(/\s+/).filter(Boolean)
      });
    }
  }

  const spineElement = firstElementByLocalName(doc, 'spine');
  const spine: string[] = [];
  if (spineElement) {
    for (const itemref of elementsByLocalName(spineElement, 'itemref')) {
      const idref = attr(itemref, 'idref');
      if (!idref) continue;
      if (attr(itemref, 'linear').toLowerCase() === 'no') continue;
      spine.push(idref);
    }
  }

  if (manifest.size === 0 || spine.length === 0) {
    throw new ZipError('无效的 EPUB 文件：OPF 缺少 manifest 或 spine');
  }

  const tocId = attr(spineElement, 'toc') || undefined;
  return {
    rootPath: normalizedOpfPath,
    rootDir: dirName(normalizedOpfPath),
    ...(titleText ? { title: titleText } : {}),
    manifest,
    spine,
    ...(tocId ? { tocId } : {})
  };
}

function extractNcxToc(ncxXml: string, ncxPath: string): Map<string, string> {
  const doc = parseXmlDocument(ncxXml);
  const labels = new Map<string, string>();
  const baseDir = dirName(ncxPath);
  for (const navPoint of elementsByLocalName(doc, 'navPoint')) {
    const navLabel = firstElementByLocalName(navPoint, 'navLabel');
    const textElement = navLabel ? firstElementByLocalName(navLabel, 'text') : null;
    const title = normalizeTitleText(textElement?.textContent ?? '');
    const content = firstElementByLocalName(navPoint, 'content');
    const src = attr(content, 'src');
    if (!title || !src) continue;
    const key = resolveZipPath(baseDir, src);
    if (key && !labels.has(key)) labels.set(key, title);
  }
  return labels;
}

function extractNavToc(navHtml: string, navPath: string): Map<string, string> {
  const labels = new Map<string, string>();
  if (typeof DOMParser !== 'function') return labels;
  const doc = new DOMParser().parseFromString(navHtml, 'text/html');
  const baseDir = dirName(navPath);
  const navs = Array.from(doc.getElementsByTagName('nav'));
  const target =
    navs.find((nav) => attr(nav, 'epub:type') === 'toc' || attr(nav, 'type') === 'toc') ?? navs[0];
  if (!target) return labels;
  for (const link of Array.from(target.getElementsByTagName('a'))) {
    const href = attr(link, 'href');
    const title = normalizeTitleText(link.textContent ?? '');
    if (!href || !title) continue;
    const key = resolveZipPath(baseDir, href);
    if (key && !labels.has(key)) labels.set(key, title);
  }
  return labels;
}

async function collectTocLabels(zip: ZipReader, pkg: OpfPackage): Promise<Map<string, string>> {
  const labels = new Map<string, string>();

  const ncxItem =
    (pkg.tocId ? pkg.manifest.get(pkg.tocId) : undefined) ??
    Array.from(pkg.manifest.values()).find((item) => item.mediaType === NCX_MEDIA_TYPE);
  if (ncxItem) {
    const ncxPath = resolveZipPath(pkg.rootDir, ncxItem.href);
    if (ncxPath && zip.hasEntry(ncxPath)) {
      try {
        const ncxLabels = extractNcxToc(await zip.readText(ncxPath), ncxPath);
        for (const [key, value] of ncxLabels) labels.set(key, value);
      } catch {
        // Fall through to the EPUB3 navigation document.
      }
    }
  }

  const navItem = Array.from(pkg.manifest.values()).find((item) =>
    item.properties.includes(NAV_PROPERTY)
  );
  if (navItem) {
    const navPath = resolveZipPath(pkg.rootDir, navItem.href);
    if (navPath && zip.hasEntry(navPath)) {
      try {
        const navLabels = extractNavToc(await zip.readText(navPath), navPath);
        for (const [key, value] of navLabels) {
          if (!labels.has(key)) labels.set(key, value);
        }
      } catch {
        // Fall back to headings in the spine documents.
      }
    }
  }

  return labels;
}

function parseXhtmlDocument(xhtml: string): Document | null {
  if (typeof DOMParser !== 'function') return null;
  const parser = new DOMParser();
  const xml = parser.parseFromString(xhtml, 'application/xml');
  if (xml?.documentElement && xml.getElementsByTagName('parsererror').length === 0) return xml;
  const html = parser.parseFromString(xhtml, 'text/html');
  return html?.documentElement ? html : null;
}

function extractHeadingTitle(doc: Document): string | undefined {
  for (const tag of ['h1', 'h2', 'title']) {
    const element = elementsByLocalName(doc, tag)[0];
    if (!element) continue;
    const title = normalizeTitleText(element.textContent ?? '');
    if (title) return title;
  }
  return undefined;
}

function isBlockTag(tag: string): boolean {
  return (
    tag === 'p' ||
    tag === 'div' ||
    tag === 'section' ||
    tag === 'article' ||
    tag === 'blockquote' ||
    tag === 'li' ||
    tag === 'ul' ||
    tag === 'ol' ||
    /^h[1-6]$/.test(tag) ||
    tag === 'pre' ||
    tag === 'table' ||
    tag === 'tr' ||
    tag === 'td' ||
    tag === 'th' ||
    tag === 'dt' ||
    tag === 'dd' ||
    tag === 'header' ||
    tag === 'footer' ||
    tag === 'figure' ||
    tag === 'figcaption'
  );
}

function isSkippedTag(tag: string): boolean {
  return (
    tag === 'script' ||
    tag === 'style' ||
    tag === 'noscript' ||
    tag === 'template' ||
    tag === 'noembed' ||
    tag === 'noframes' ||
    tag === 'svg' ||
    tag === 'head' ||
    tag === 'title' ||
    tag === 'meta' ||
    tag === 'link'
  );
}

interface TextCollector {
  blocks: string[];
  paragraph: string[];
}

function flushParagraph(collector: TextCollector): void {
  const text = collector.paragraph.join('').replace(/\s+/g, ' ').trim();
  if (text) collector.blocks.push(text);
  collector.paragraph = [];
}

function walkText(node: Node, collector: TextCollector): void {
  if (node.nodeType === 3) {
    collector.paragraph.push(node.nodeValue ?? '');
    return;
  }
  if (node.nodeType !== 1) return;

  const element = node as Element;
  const tag = (element.tagName || element.nodeName || '').toLowerCase();
  if (isSkippedTag(tag)) return;

  if (tag === 'br') {
    flushParagraph(collector);
    return;
  }

  const isBlock = isBlockTag(tag);
  if (isBlock) flushParagraph(collector);
  const children = element.childNodes;
  for (let i = 0; i < children.length; i += 1) {
    walkText(children[i], collector);
  }
  if (isBlock) flushParagraph(collector);
}

function extractBodyBlocks(doc: Document): ContentBlock[] {
  const body = doc.getElementsByTagName('body')[0] ?? doc.documentElement;
  const collector: TextCollector = { blocks: [], paragraph: [] };
  if (body) walkText(body, collector);
  flushParagraph(collector);

  const blocks: ContentBlock[] = [];
  for (const text of collector.blocks) {
    const safeText = text.replace(/\u00a0/g, ' ').trim();
    if (safeText) blocks.push({ type: 'p', text: safeText });
  }
  return blocks;
}

function buildChapter(
  index: number,
  title: string,
  blocks: readonly ContentBlock[]
): LocalParsedChapter {
  const safeBlocks = blocks.filter(
    (block): block is TextBlock => block.type === 'p' && block.text.length > 0
  );
  const pages = paginateBlocks(safeBlocks, TXT_PAGE_MAX_CHARS);
  const charCount = safeBlocks.reduce((sum, block) => sum + measureBlockChars(block), 0);
  return { index, title, blocks: safeBlocks, pages, charCount };
}

function fallbackTitle(spineIndex: number, path: string): string {
  const name = path.split('/').pop() ?? path;
  const stem = name.replace(/\.[^.]+$/, '').trim();
  return stem || `Chapter ${spineIndex + 1}`;
}

export async function parseEpub(input: ArrayBuffer | Uint8Array): Promise<LocalParsedDocument> {
  if (input.byteLength > LOCAL_MAX_FILE_BYTES) {
    throw new ZipError('EPUB 文件过大，超过本地书籍大小上限');
  }
  const zip = new ZipReader(input);
  const containerPath = locateContainerPath(zip);
  const containerXml = decodeText(await zip.readEntry(containerPath));
  const opfPath = readPackagePath(containerXml);
  const pkg = parseOpfPackage(await zip.readText(opfPath), opfPath);
  const tocLabels = await collectTocLabels(zip, pkg);

  const chapters: LocalParsedChapter[] = [];
  for (let spineIndex = 0; spineIndex < pkg.spine.length; spineIndex += 1) {
    const idref = pkg.spine[spineIndex];
    const href = pkg.manifest.get(idref)?.href;
    if (!href) continue;
    const documentPath = resolveZipPath(pkg.rootDir, href);
    if (!documentPath || !zip.hasEntry(documentPath)) continue;

    let xhtml: string;
    try {
      xhtml = decodeText(await zip.readEntry(documentPath));
    } catch {
      continue;
    }

    const doc = parseXhtmlDocument(xhtml);
    const blocks = doc ? extractBodyBlocks(doc) : [];
    const headingTitle = doc ? extractHeadingTitle(doc) : undefined;
    const title =
      tocLabels.get(documentPath) || headingTitle || fallbackTitle(spineIndex, documentPath);
    chapters.push(buildChapter(chapters.length, title, blocks));
  }

  if (chapters.length === 0) {
    throw new ZipError('无效的 EPUB 文件：spine 中没有可读取的章节文档');
  }

  const charCount = chapters.reduce((sum, chapter) => sum + chapter.charCount, 0);
  return {
    ...(pkg.title ? { title: pkg.title } : {}),
    chapters,
    charCount
  };
}
