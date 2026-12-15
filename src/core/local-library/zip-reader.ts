export type ZipInput = ArrayBuffer | Uint8Array;

export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipError';
  }
}

export interface ZipEntry {
  name: string;
  compressionMethod: number;
  flags: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const EOCD_MIN_SIZE = 22;
const MAX_ZIP_COMMENT = 0xffff;
const ZIP64_SENTINEL = 0xffffffff;

function toBytes(input: ZipInput): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

function normalizeEntryName(name: string): string {
  let normalized = name.replace(/\\/g, '/');
  while (normalized.startsWith('./')) normalized = normalized.slice(2);
  return normalized.replace(/^\/+/, '');
}

function decodeEntryName(bytes: Uint8Array): string {
  return normalizeEntryName(new TextDecoder('utf-8').decode(bytes));
}

function inflateRaw(compressed: Uint8Array, entryName: string): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'function') {
    return Promise.reject(
      new ZipError('当前环境不支持原生 DecompressionStream，无法解压 Deflate 压缩条目')
    );
  }

  const copy = new Uint8Array(compressed.length);
  copy.set(compressed);

  try {
    const stream = new Blob([copy.buffer])
      .stream()
      .pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(stream)
      .arrayBuffer()
      .then((buffer) => new Uint8Array(buffer))
      .catch(() => {
        throw new ZipError(`ZIP 条目解压失败：「${entryName}」数据可能已损坏`);
      });
  } catch {
    return Promise.reject(new ZipError(`ZIP 条目解压失败：「${entryName}」数据可能已损坏`));
  }
}

export class ZipReader {
  private readonly bytes: Uint8Array;
  private readonly view: DataView;
  private readonly entryMap: Map<string, ZipEntry>;
  readonly entries: readonly ZipEntry[];

  constructor(input: ZipInput) {
    this.bytes = toBytes(input);
    this.view = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength);
    this.entries = this.readDirectory();
    this.entryMap = new Map(this.entries.map((entry) => [entry.name, entry]));
  }

  getEntry(name: string): ZipEntry | undefined {
    return this.entryMap.get(normalizeEntryName(name));
  }

  hasEntry(name: string): boolean {
    return this.entryMap.has(normalizeEntryName(name));
  }

  async readEntry(target: string | ZipEntry): Promise<Uint8Array> {
    const entry =
      typeof target === 'string' ? this.entryMap.get(normalizeEntryName(target)) : target;
    if (!entry) {
      throw new ZipError(`ZIP 中不存在条目：${typeof target === 'string' ? target : ''}`);
    }
    if ((entry.flags & 0x1) !== 0) {
      throw new ZipError(`ZIP 文件已加密，暂不支持读取条目：「${entry.name}」`);
    }

    const { start, end } = this.locateEntryData(entry);
    const compressed = this.bytes.subarray(start, end);

    if (entry.compressionMethod === 0) {
      if (compressed.length !== entry.uncompressedSize) {
        throw new ZipError(`ZIP 条目大小不一致：「${entry.name}」`);
      }
      return compressed.slice();
    }

    if (entry.compressionMethod === 8) {
      const output = await inflateRaw(compressed, entry.name);
      if (output.length !== entry.uncompressedSize) {
        throw new ZipError(`ZIP 条目解压后大小不一致：「${entry.name}」`);
      }
      return output;
    }

    throw new ZipError(`不支持的 ZIP 压缩方式（${entry.compressionMethod}）：「${entry.name}」`);
  }

  async readText(name: string): Promise<string> {
    const bytes = await this.readEntry(name);
    return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
  }

  private readDirectory(): ZipEntry[] {
    if (this.bytes.length < EOCD_MIN_SIZE) {
      throw new ZipError('无效的 ZIP 文件：文件过小或不是 ZIP 格式');
    }

    const eocdOffset = this.findEocdOffset();
    if (eocdOffset < 0) {
      throw new ZipError('无效的 ZIP 文件：未找到中央目录结束记录');
    }

    const diskNumber = this.view.getUint16(eocdOffset + 4, true);
    const centralDirectoryDisk = this.view.getUint16(eocdOffset + 6, true);
    const entriesOnDisk = this.view.getUint16(eocdOffset + 8, true);
    const totalEntries = this.view.getUint16(eocdOffset + 10, true);
    const centralDirectorySize = this.view.getUint32(eocdOffset + 12, true);
    const centralDirectoryOffset = this.view.getUint32(eocdOffset + 16, true);

    if (diskNumber !== 0 || centralDirectoryDisk !== 0 || entriesOnDisk !== totalEntries) {
      throw new ZipError('不支持的 ZIP 文件：暂不支持分卷压缩包');
    }
    if (
      centralDirectoryOffset === ZIP64_SENTINEL ||
      centralDirectorySize === ZIP64_SENTINEL ||
      totalEntries === 0xffff
    ) {
      throw new ZipError('不支持的 ZIP 文件：暂不支持 ZIP64 格式');
    }
    if (
      centralDirectoryOffset > eocdOffset ||
      centralDirectorySize > eocdOffset - centralDirectoryOffset
    ) {
      throw new ZipError('ZIP 文件已损坏：中央目录越界');
    }

    const entries: ZipEntry[] = [];
    const directoryEnd = centralDirectoryOffset + centralDirectorySize;
    let offset = centralDirectoryOffset;

    for (let index = 0; index < totalEntries; index += 1) {
      if (offset + 46 > directoryEnd || offset + 46 > this.bytes.length) {
        throw new ZipError('ZIP 文件已损坏：中央目录条目越界');
      }
      if (this.view.getUint32(offset, true) !== CENTRAL_DIRECTORY_SIGNATURE) {
        throw new ZipError('ZIP 文件已损坏：中央目录签名无效');
      }

      const flags = this.view.getUint16(offset + 8, true);
      const compressionMethod = this.view.getUint16(offset + 10, true);
      const compressedSize = this.view.getUint32(offset + 20, true);
      const uncompressedSize = this.view.getUint32(offset + 24, true);
      const nameLength = this.view.getUint16(offset + 28, true);
      const extraLength = this.view.getUint16(offset + 30, true);
      const commentLength = this.view.getUint16(offset + 32, true);
      const localHeaderOffset = this.view.getUint32(offset + 42, true);

      if (
        compressedSize === ZIP64_SENTINEL ||
        uncompressedSize === ZIP64_SENTINEL ||
        localHeaderOffset === ZIP64_SENTINEL
      ) {
        throw new ZipError('不支持的 ZIP 文件：暂不支持 ZIP64 格式');
      }

      const recordEnd = offset + 46 + nameLength + extraLength + commentLength;
      if (recordEnd > directoryEnd || recordEnd > this.bytes.length) {
        throw new ZipError('ZIP 文件已损坏：中央目录条目长度越界');
      }

      const name = decodeEntryName(this.bytes.subarray(offset + 46, offset + 46 + nameLength));
      entries.push({
        name,
        compressionMethod,
        flags,
        compressedSize,
        uncompressedSize,
        localHeaderOffset
      });
      offset = recordEnd;
    }

    return entries;
  }

  private findEocdOffset(): number {
    const earliest = Math.max(0, this.bytes.length - EOCD_MIN_SIZE - MAX_ZIP_COMMENT);
    for (let offset = this.bytes.length - EOCD_MIN_SIZE; offset >= earliest; offset -= 1) {
      if (this.view.getUint32(offset, true) !== EOCD_SIGNATURE) continue;
      const commentLength = this.view.getUint16(offset + 20, true);
      if (offset + EOCD_MIN_SIZE + commentLength === this.bytes.length) return offset;
    }
    return -1;
  }

  private locateEntryData(entry: ZipEntry): { start: number; end: number } {
    const offset = entry.localHeaderOffset;
    if (offset + 30 > this.bytes.length) {
      throw new ZipError(`ZIP 文件已损坏：条目「${entry.name}」本地文件头越界`);
    }
    if (this.view.getUint32(offset, true) !== LOCAL_HEADER_SIGNATURE) {
      throw new ZipError(`ZIP 文件已损坏：条目「${entry.name}」本地文件头签名无效`);
    }

    const localMethod = this.view.getUint16(offset + 8, true);
    if (localMethod !== entry.compressionMethod) {
      throw new ZipError(`ZIP 文件已损坏：条目「${entry.name}」压缩方式不一致`);
    }

    const nameLength = this.view.getUint16(offset + 26, true);
    const extraLength = this.view.getUint16(offset + 28, true);
    const dataStart = offset + 30 + nameLength + extraLength;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataStart > this.bytes.length || dataEnd > this.bytes.length || dataEnd < dataStart) {
      throw new ZipError(`ZIP 文件已损坏：条目「${entry.name}」数据越界`);
    }
    return { start: dataStart, end: dataEnd };
  }
}

export function createZipReader(input: ZipInput): ZipReader {
  return new ZipReader(input);
}

export function parseZipEntries(input: ZipInput): ZipEntry[] {
  return new ZipReader(input).entries.map((entry) => ({ ...entry }));
}
