// Streaming ZIP / ZIP64 (>4GB) reader using File.slice() for MV3 Extension.
// Never loads multi-gigabyte archives into a single ArrayBuffer.

async function safeSliceArrayBuffer(file, start, end) {
  try {
    return await file.slice(start, end).arrayBuffer();
  } catch {
    throw new Error(
      `Không thể đọc phần dữ liệu của "${file.name}" (${(file.size / 1e9).toFixed(2)} GB). Nếu tệp đang nằm trên OneDrive/Google Drive chưa tải về máy hoặc mở từ Popup bị đóng, hãy bấm "Mở tab nạp tệp" và chọn tệp từ ổ đĩa cục bộ.`
    );
  }
}

export async function indexZip64File(file) {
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
    throw new Error('Không tìm thấy cấu trúc End of Central Directory (EOCD) trong tệp ZIP.');
  }

  let cdSize = tailDv.getUint32(eocdOffsetInTail + 12, true);
  let cdOffset = tailDv.getUint32(eocdOffsetInTail + 16, true);
  let isZip64 = false;

  if (eocdOffsetInTail >= 20 && tailDv.getUint32(eocdOffsetInTail - 20, true) === 0x07064b50) {
    isZip64 = true;
    const z64EocdOffset = Number(tailDv.getBigUint64(eocdOffsetInTail - 20 + 8, true));
    const z64Buf = await safeSliceArrayBuffer(file, z64EocdOffset, z64EocdOffset + 56);
    const z64Dv = new DataView(z64Buf);
    if (z64Dv.getUint32(0, true) !== 0x06064b50) {
      throw new Error('Chữ ký ZIP64 EOCD không hợp lệ.');
    }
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

  const entries = [];
  let pos = 0;

  while (pos + 46 <= cdBuf.byteLength) {
    if (cdDv.getUint32(pos, true) !== 0x02014b50) break;

    const method = cdDv.getUint16(pos + 10, true);
    let compressedSize = cdDv.getUint32(pos + 20, true);
    let uncompressedSize = cdDv.getUint32(pos + 24, true);
    const nameLen = cdDv.getUint16(pos + 28, true);
    const extraLen = cdDv.getUint16(pos + 30, true);
    const commentLen = cdDv.getUint16(pos + 32, true);
    let localHeaderOffset = cdDv.getUint32(pos + 42, true);

    const nameStart = pos + 46;
    const isDir = nameLen === 0 || cdBytes[nameStart + nameLen - 1] === 0x2f;
    const filename = isDir ? '' : decoder.decode(cdBytes.subarray(nameStart, nameStart + nameLen));

    if (
      !isDir &&
      (uncompressedSize === 0xffffffff ||
        compressedSize === 0xffffffff ||
        localHeaderOffset === 0xffffffff)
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

    if (!isDir && filename) {
      entries.push({
        filename,
        method,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      });
    }

    pos += 46 + nameLen + extraLen + commentLen;
  }

  return { entries, isZip64 };
}

export async function extractZip64EntryBytes(file, entry, maxBytes = 200 * 1024 * 1024) {
  if (entry.uncompressedSize > maxBytes) {
    throw new Error(
      `Tệp "${entry.filename}" (${(entry.uncompressedSize / 1e6).toFixed(1)} MB) vượt quá giới hạn đọc trực tiếp (${(maxBytes / 1e6).toFixed(0)} MB).`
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
    const rawCompressed = await safeSliceArrayBuffer(file, dataStart, dataStart + entry.compressedSize);
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([rawCompressed]).stream().pipeThrough(ds);
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }

  throw new Error(`Phương thức nén ZIP (${entry.method}) chưa được hỗ trợ cho "${entry.filename}".`);
}
