import { describe, expect, it } from 'vitest';
import {
  MobiError,
  decompressPalmDoc,
  detectLocalBookFormat,
  parseLocalBookFile,
  parseMobi,
  stripTrailingBytes
} from '../src/core/local-library';

const encoder = new TextEncoder();

interface MobiFixtureOptions {
  dbName?: string;
  typeCreator?: string;
  compression?: number;
  encryptionType?: number;
  encoding?: number;
  fullName?: string;
  exthTitle?: string;
  kf8Boundary?: number;
  extraDataFlags?: number;
  textRecords: Uint8Array[];
  extraRecords?: Uint8Array[];
}

function buildSectionRecord0(
  options: Omit<MobiFixtureOptions, 'dbName' | 'typeCreator' | 'extraRecords'>
): Uint8Array {
  const mobiHeaderLength = 232;
  const exthEntries: Uint8Array[] = [];

  if (options.exthTitle) {
    const data = encoder.encode(options.exthTitle);
    const entry = new Uint8Array(8 + data.length);
    const view = new DataView(entry.buffer);
    view.setUint32(0, 503, false);
    view.setUint32(4, entry.length, false);
    entry.set(data, 8);
    exthEntries.push(entry);
  }

  if (options.kf8Boundary !== undefined) {
    const entry = new Uint8Array(12);
    const view = new DataView(entry.buffer);
    view.setUint32(0, 121, false);
    view.setUint32(4, 12, false);
    view.setUint32(8, options.kf8Boundary, false);
    exthEntries.push(entry);
  }

  const hasExth = exthEntries.length > 0;
  const exthBodyLen = exthEntries.reduce((sum, item) => sum + item.length, 0);
  const exthLength = hasExth ? 12 + exthBodyLen : 0;
  const fullNameBytes = options.fullName ? encoder.encode(options.fullName) : new Uint8Array(0);
  const fullNameOffset = 16 + mobiHeaderLength + exthLength;
  const totalLen = fullNameOffset + fullNameBytes.length;

  const rec = new Uint8Array(totalLen);
  const view = new DataView(rec.buffer);

  view.setUint16(0, options.compression ?? 1, false);
  view.setUint16(8, options.textRecords.length, false);
  view.setUint16(12, options.encryptionType ?? 0, false);

  rec.set(encoder.encode('MOBI'), 16);
  view.setUint32(20, mobiHeaderLength, false);
  view.setUint32(28, options.encoding ?? 65001, false);
  view.setUint32(84, fullNameBytes.length > 0 ? fullNameOffset : 0, false);
  view.setUint32(88, fullNameBytes.length, false);
  view.setUint32(128, hasExth ? 0x40 : 0, false);
  view.setUint16(242, options.extraDataFlags ?? 0, false);

  if (hasExth) {
    const exthStart = 16 + mobiHeaderLength;
    rec.set(encoder.encode('EXTH'), exthStart);
    view.setUint32(exthStart + 4, exthLength, false);
    view.setUint32(exthStart + 8, exthEntries.length, false);
    let cursor = exthStart + 12;
    for (const entry of exthEntries) {
      rec.set(entry, cursor);
      cursor += entry.length;
    }
  }

  if (fullNameBytes.length > 0) {
    rec.set(fullNameBytes, fullNameOffset);
  }

  return rec;
}

function buildPdbFixture(options: MobiFixtureOptions): Uint8Array {
  const rec0 = buildSectionRecord0(options);
  const allRecords = [rec0, ...options.textRecords, ...(options.extraRecords ?? [])];

  const headerSize = 78 + allRecords.length * 8;
  const payloadSize = allRecords.reduce((sum, rec) => sum + rec.length, 0);
  const out = new Uint8Array(headerSize + payloadSize);
  const view = new DataView(out.buffer);

  const dbName = encoder.encode(options.dbName ?? 'Test_Book').subarray(0, 31);
  out.set(dbName, 0);
  out.set(encoder.encode(options.typeCreator ?? 'BOOKMOBI').subarray(0, 8), 60);
  view.setUint16(76, allRecords.length, false);

  let offset = headerSize;
  for (let i = 0; i < allRecords.length; i += 1) {
    view.setUint32(78 + i * 8, offset, false);
    out.set(allRecords[i], offset);
    offset += allRecords[i].length;
  }

  return out;
}

function compressPalmDocLiteral(bytes: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    if (b === 0x20 && i + 1 < bytes.length && bytes[i + 1] >= 0x40 && bytes[i + 1] <= 0x7f) {
      out.push(bytes[i + 1] ^ 0x80);
      i += 2;
      continue;
    }
    if (b >= 0x09 && b <= 0x7f) {
      out.push(b);
      i += 1;
      continue;
    }
    const chunkLen = Math.min(8, bytes.length - i);
    out.push(chunkLen);
    for (let k = 0; k < chunkLen; k += 1) {
      out.push(bytes[i + k]);
    }
    i += chunkLen;
  }
  return Uint8Array.from(out);
}

describe('mobi-parser', () => {
  it('parses an uncompressed UTF-8 MOBI with EXTH title, HTML blocks, and pagebreak chapters', () => {
    const html = [
      '<html><body>',
      '<h1>第一章 启程</h1>',
      '<p>清晨的薄雾散去，长路向前延伸。</p>',
      '<blockquote>引文：行百里者半九十。</blockquote>',
      '<mbp:pagebreak/>',
      '<h2>第二章 远航</h2>',
      '<ul><li>风帆就绪</li><li>罗盘校准</li></ul>',
      '<script>alert("xss")</script>',
      '</body></html>'
    ].join('');

    const fixture = buildPdbFixture({
      fullName: '旧书名',
      exthTitle: '山海行记',
      textRecords: [encoder.encode(html)]
    });

    const parsed = parseMobi(fixture);
    expect(parsed.title).toBe('山海行记');
    expect(parsed.chapters).toHaveLength(2);
    expect(parsed.chapters[0].title).toBe('第一章 启程');
    expect(parsed.chapters[0].blocks).toEqual([
      { type: 'h', text: '第一章 启程', level: 1 },
      { type: 'p', text: '清晨的薄雾散去，长路向前延伸。' },
      { type: 'quote', text: '引文：行百里者半九十。' }
    ]);
    expect(parsed.chapters[1].title).toBe('第二章 远航');
    expect(parsed.chapters[1].blocks).toEqual([
      { type: 'h', text: '第二章 远航', level: 2 },
      { type: 'list', ordered: false, items: ['风帆就绪', '罗盘校准'] }
    ]);
    expect(JSON.stringify(parsed)).not.toContain('alert("xss")');
  });

  it('decompresses PalmDOC LZ77 streams including back-references and space+char encoding', () => {
    // Literal "abc ", then back-reference distance=4, length=4 ("abc "), then space+'x' (0xF8)
    const distance = 4;
    const lengthCode = 4 - 3; // 1
    const pair = 0x8000 | (distance << 3) | lengthCode;
    const encoded = Uint8Array.from([
      0x61,
      0x62,
      0x63,
      0x20,
      (pair >> 8) & 0xff,
      pair & 0xff,
      0x78 ^ 0x80
    ]);
    const decoded = new TextDecoder().decode(decompressPalmDoc(encoded));
    expect(decoded).toBe('abc abc  x');

    const chineseHtml =
      '<html><body><h1>第一回 初见</h1><p>中文内容 PalmDOC 压缩测试。</p></body></html>';
    const compressed = compressPalmDocLiteral(encoder.encode(chineseHtml));
    const fixture = buildPdbFixture({
      compression: 2,
      fullName: '压缩测试书',
      textRecords: [compressed]
    });
    const parsed = parseMobi(fixture);
    expect(parsed.title).toBe('压缩测试书');
    expect(parsed.chapters[0].title).toBe('第一回 初见');
    expect(parsed.chapters[0].blocks[1]).toEqual({
      type: 'p',
      text: '中文内容 PalmDOC 压缩测试。'
    });
  });

  it('prefers the KF8 (AZW3) section in a joint MOBI+KF8 container and strips trailing bytes', () => {
    const rawWithOverlap = Uint8Array.from([0x61, 0x62, 0x63, 0x01, 0x01]);
    expect(new TextDecoder().decode(stripTrailingBytes(rawWithOverlap, 1))).toBe('abc');

    const kf8Html = encoder.encode(
      '<html><body><h1>KF8 正文</h1><p>来自 AZW3 段的内容。</p></body></html>'
    );
    const kf8Rec0 = buildSectionRecord0({
      compression: 1,
      exthTitle: 'AZW3 精装版',
      textRecords: [kf8Html]
    });

    // Record 0: MOBI header pointing kf8Boundary to record 2
    // Record 1: legacy MOBI text
    // Record 2: KF8 header
    // Record 3: KF8 text
    const joint = buildPdbFixture({
      fullName: '旧版 MOBI',
      kf8Boundary: 2,
      textRecords: [encoder.encode('<p>legacy mobi text</p>')],
      extraRecords: [kf8Rec0, kf8Html]
    });

    const parsed = parseMobi(joint);
    expect(parsed.title).toBe('AZW3 精装版');
    expect(parsed.chapters[0].title).toBe('KF8 正文');
    expect(parsed.chapters[0].blocks[1]).toEqual({ type: 'p', text: '来自 AZW3 段的内容。' });
  });

  it('throws clear Chinese errors for DRM-encrypted, unsupported compression, or corrupt inputs', () => {
    const drmFixture = buildPdbFixture({
      encryptionType: 2,
      textRecords: [encoder.encode('secret')]
    });
    expect(() => parseMobi(drmFixture)).toThrow(/DRM 加密/);

    const huffFixture = buildPdbFixture({
      compression: 17480,
      textRecords: [encoder.encode('compressed')]
    });
    expect(() => parseMobi(huffFixture)).toThrow(/Huff\/CDIC/);

    expect(() => parseMobi(new Uint8Array(10))).toThrow(MobiError);
    expect(() => parseMobi(encoder.encode('not a valid mobi file at all'.repeat(4)))).toThrow(
      /BOOKMOBI/
    );
  });

  it('routes .mobi and .azw3 through detectLocalBookFormat and parseLocalBookFile', async () => {
    expect(detectLocalBookFormat('全集（共9册）.mobi')).toBe('mobi');
    expect(detectLocalBookFormat('全集（共9册）.AZW3')).toBe('azw3');

    const fixture = buildPdbFixture({
      exthTitle: '三体（共9册）',
      textRecords: [encoder.encode('<html><body><h1>序章</h1><p>测试内容</p></body></html>')]
    });
    const buffer = new Uint8Array(fixture).buffer;

    const mobiDoc = await parseLocalBookFile('book.mobi', buffer);
    const azw3Doc = await parseLocalBookFile('book.azw3', buffer);
    expect(mobiDoc.title).toBe('三体（共9册）');
    expect(azw3Doc.title).toBe('三体（共9册）');
    expect(azw3Doc.chapters[0].title).toBe('序章');
  });
});
