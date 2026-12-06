export interface ZipIndexEntry {
  filename: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  isDirectory: boolean;
}

export interface ZipIndexResult {
  entries: ZipIndexEntry[];
  isZip64: boolean;
  totalEntries: number;
  scannedFileCount: number;
  skippedFileCount: number;
}

export interface ZipIndexOptions {
  /**
   * Optional list of ASCII lowercase extensions (e.g. ['.json', '.txt']).
   * Entries not matching are skipped using zero-allocation byte checks before UTF-8 decoding.
   */
  onlyExtensions?: string[];
}

function encodeAsciiExtensions(exts: string[]): number[][] {
  return exts.map((ext) => {
    const lower = ext.toLowerCase();
    const arr: number[] = [];
    for (let i = 0; i < lower.length; i++) {
      arr.push(lower.charCodeAt(i));
    }
    return arr;
  });
}

function matchesAsciiSuffixBytes(
  bytes: Uint8Array,
  start: number,
  len: number,
  suffixes: number[][]
): boolean {
  for (let s = 0; s < suffixes.length; s++) {
    const sfx = suffixes[s];
    const sLen = sfx.length;
    if (len < sLen) continue;
    const base = start + len - sLen;
    let matched = true;
    for (let i = 0; i < sLen; i++) {
      let b = bytes[base + i];
      if (b >= 65 && b <= 90) b += 32; // ASCII A-Z -> a-z
      if (b !== sfx[i]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

async function safeSliceArrayBuffer(
  file: File,
  start: number,
  end: number
): Promise<ArrayBuffer> {
  try {
    return await file.slice(start, end).arrayBuffer();
  } catch {
    throw new Error(
      `Trình duyệt mất quyền đọc tệp "${file.name}" (${(file.size / 1e6).toFixed(1)} MB) sau khi chọn. Nguyên nhân thường gặp: tệp nằm trên ổ mạng/đồng bộ đám mây (OneDrive/Drive), tệp vừa bị sửa/xóa, hoặc trình duyệt khóa quyền đọc. Hãy chép tệp ra thư mục cục bộ (hoặc giải nén rồi dùng "Chọn thư mục") và thử lại.`
    );
  }
}

/**
 * Reads ONLY the End of Central Directory (64KB tail) and Central Directory of a large ZIP/ZIP64 file (>4GB supported)
 * using File.slice() so multi-gigabyte archives never exceed browser ArrayBuffer limits.
 */
export async function indexLargeZipFile(
  file: File,
  options?: ZipIndexOptions
): Promise<ZipIndexResult> {
  const fileSize = file.size;
  if (fileSize < 22) {
    throw new Error('Tệp ZIP quá nhỏ hoặc bị hỏng.');
  }

  const tailSize = Math.min(fileSize, 65557);
  const tailStart = fileSize - tailSize;
  const tailBuf = await safeSliceArrayBuffer(file, tailStart, fileSize);

  const tailDv = new DataView(tailBuf);
  let eocdOffsetInTail = -1;
  for (let i = tailBuf.byteLength - 22; i >= 0; i--) {
    if (tailDv.getUint32(i, true) === 0x06054b50) {
      const commentLen = tailDv.getUint16(i + 20, true);
      if (i + 22 + commentLen === tailBuf.byteLength) {
        eocdOffsetInTail = i;
        break;
      }
    }
  }

  if (eocdOffsetInTail === -1) {
    throw new Error('Không tìm thấy cấu trúc End of Central Directory (EOCD) hợp lệ trong tệp ZIP.');
  }

  let totalEntries = tailDv.getUint16(eocdOffsetInTail + 10, true);
  let cdSize = tailDv.getUint32(eocdOffsetInTail + 12, true);
  let cdOffset = tailDv.getUint32(eocdOffsetInTail + 16, true);
  let isZip64 = false;

  // Check for ZIP64 End of Central Directory Locator (20 bytes immediately before EOCD)
  if (eocdOffsetInTail >= 20 && tailDv.getUint32(eocdOffsetInTail - 20, true) === 0x07064b50) {
    isZip64 = true;
    const zip64EocdOffset = Number(tailDv.getBigUint64(eocdOffsetInTail - 20 + 8, true));
    const z64Buf = await safeSliceArrayBuffer(file, zip64EocdOffset, zip64EocdOffset + 56);
    const z64Dv = new DataView(z64Buf);
    if (z64Dv.getUint32(0, true) !== 0x06064b50) {
      throw new Error('Chữ ký ZIP64 EOCD không hợp lệ.');
    }
    totalEntries = Number(z64Dv.getBigUint64(32, true));
    cdSize = Number(z64Dv.getBigUint64(40, true));
    cdOffset = Number(z64Dv.getBigUint64(48, true));
  }

  if (cdOffset + cdSize > fileSize) {
    throw new Error('Central Directory vượt quá kích thước tệp ZIP.');
  }

  const cdBuf = await safeSliceArrayBuffer(file, cdOffset, cdOffset + cdSize);
  const cdDv = new DataView(cdBuf);
  const cdBytes = new Uint8Array(cdBuf);
  const decoder = new TextDecoder('utf-8');
  const filterSuffixes =
    options?.onlyExtensions && options.onlyExtensions.length > 0
      ? encodeAsciiExtensions(options.onlyExtensions)
      : null;

  const entries: ZipIndexEntry[] = [];
  let pos = 0;
  let scannedFileCount = 0;
  let skippedFileCount = 0;

  while (pos + 46 <= cdBuf.byteLength) {
    const sig = cdDv.getUint32(pos, true);
    if (sig !== 0x02014b50) break;

    const nameLen = cdDv.getUint16(pos + 28, true);
    const extraLen = cdDv.getUint16(pos + 30, true);
    const commentLen = cdDv.getUint16(pos + 32, true);
    const nameStart = pos + 46;
    const isDirByte = nameLen === 0 || cdBytes[nameStart + nameLen - 1] === 0x2f;

    if (!isDirByte) {
      scannedFileCount++;
    }

    if (filterSuffixes) {
      if (isDirByte) {
        pos += 46 + nameLen + extraLen + commentLen;
        continue;
      }
      if (!matchesAsciiSuffixBytes(cdBytes, nameStart, nameLen, filterSuffixes)) {
        skippedFileCount++;
        pos += 46 + nameLen + extraLen + commentLen;
        continue;
      }
    }

    const method = cdDv.getUint16(pos + 10, true);
    let compressedSize = cdDv.getUint32(pos + 20, true);
    let uncompressedSize = cdDv.getUint32(pos + 24, true);
    let localHeaderOffset = cdDv.getUint32(pos + 42, true);

    const filename = decoder.decode(cdBytes.subarray(nameStart, nameStart + nameLen));

    // Parse ZIP64 extra field (0x0001) if any 32-bit field is 0xFFFFFFFF
    if (
      uncompressedSize === 0xffffffff ||
      compressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff
    ) {
      let exPos = nameStart + nameLen;
      const exEnd = exPos + extraLen;
      while (exPos + 4 <= exEnd && exPos + 4 <= cdBuf.byteLength) {
        const headerId = cdDv.getUint16(exPos, true);
        const dataSize = cdDv.getUint16(exPos + 2, true);
        if (headerId === 0x0001) {
          let fPos = exPos + 4;
          if (uncompressedSize === 0xffffffff && fPos + 8 <= exPos + 4 + dataSize) {
            uncompressedSize = Number(cdDv.getBigUint64(fPos, true));
            fPos += 8;
          }
          if (compressedSize === 0xffffffff && fPos + 8 <= exPos + 4 + dataSize) {
            compressedSize = Number(cdDv.getBigUint64(fPos, true));
            fPos += 8;
          }
          if (localHeaderOffset === 0xffffffff && fPos + 8 <= exPos + 4 + dataSize) {
            localHeaderOffset = Number(cdDv.getBigUint64(fPos, true));
            fPos += 8;
          }
          break;
        }
        exPos += 4 + dataSize;
      }
    }

    entries.push({
      filename,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      isDirectory: isDirByte,
    });

    pos += 46 + nameLen + extraLen + commentLen;
  }

  return {
    entries,
    isZip64,
    totalEntries,
    scannedFileCount,
    skippedFileCount,
  };
}

/**
 * Extracts a single entry from a huge ZIP file by slicing ONLY its byte range.
 */
export async function extractSingleZipEntryBytes(
  file: File,
  entry: ZipIndexEntry,
  maxBytes = 250 * 1024 * 1024
): Promise<Uint8Array> {
  if (entry.uncompressedSize > maxBytes) {
    throw new Error(
      `Tệp "${entry.filename}" lớn (${(entry.uncompressedSize / (1024 * 1024)).toFixed(1)} MB) vượt quá giới hạn đọc an toàn trên trình duyệt (${(maxBytes / (1024 * 1024)).toFixed(0)} MB).`
    );
  }

  const lfhBuf = await safeSliceArrayBuffer(
    file,
    entry.localHeaderOffset,
    entry.localHeaderOffset + 30
  );
  const lfhDv = new DataView(lfhBuf);
  if (lfhDv.getUint32(0, true) !== 0x04034b50) {
    throw new Error(`Local File Header không hợp lệ cho "${entry.filename}".`);
  }
  const lNameLen = lfhDv.getUint16(26, true);
  const lExtraLen = lfhDv.getUint16(28, true);
  const dataStart = entry.localHeaderOffset + 30 + lNameLen + lExtraLen;

  if (entry.method === 0) {
    const ab = await safeSliceArrayBuffer(file, dataStart, dataStart + entry.compressedSize);
    return new Uint8Array(ab);
  }

  if (entry.method === 8) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Trình duyệt không hỗ trợ DecompressionStream("deflate-raw").');
    }
    const rawCompressed = await safeSliceArrayBuffer(file, dataStart, dataStart + entry.compressedSize);
    const ds = new DecompressionStream('deflate-raw');
    const decompressedStream = new Blob([rawCompressed]).stream().pipeThrough(ds);
    const ab = await new Response(decompressedStream).arrayBuffer();
    return new Uint8Array(ab);
  }

  throw new Error(`Phương thức nén ZIP (${entry.method}) chưa được hỗ trợ cho "${entry.filename}".`);
}

export async function extractSingleZipEntryText(
  file: File,
  entry: ZipIndexEntry,
  maxBytes = 250 * 1024 * 1024
): Promise<string> {
  const bytes = await extractSingleZipEntryBytes(file, entry, maxBytes);
  return new TextDecoder('utf-8').decode(bytes);
}
