/**
 * 浏览器端零依赖标准音频元数据解析器：
 * 支持 MP3（ID3v2.2 / v2.3 / v2.4）、FLAC（Vorbis Comment + PICTURE）、M4A/MP4（ilst ©nam / ©ART / covr）。
 * 用于后台上传磁带音频时自动提取歌名与内嵌专辑封面。
 */

export interface ExtractedAudioMeta {
  title: string | null;
  artist: string | null;
  coverFile: File | null;
}

const utf8Decoder = new TextDecoder('utf-8');
const latin1Decoder = new TextDecoder('iso-8859-1');

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  if (offset < 0 || offset + length > bytes.length) return '';
  let out = '';
  for (let i = 0; i < length; i++) out += String.fromCharCode(bytes[offset + i]);
  return out;
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  if (offset + 4 > bytes.length) return 0;
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  if (offset + 4 > bytes.length) return 0;
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function readSyncSafe32(bytes: Uint8Array, offset: number): number {
  if (offset + 4 > bytes.length) return 0;
  return (
    ((bytes[offset] & 0x7f) << 21) |
    ((bytes[offset + 1] & 0x7f) << 14) |
    ((bytes[offset + 2] & 0x7f) << 7) |
    (bytes[offset + 3] & 0x7f)
  );
}

function sniffImageMime(data: Uint8Array, fallback = 'image/jpeg'): string {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    data.length >= 8 &&
    data[0] === 0x89 &&
    data[1] === 0x50 &&
    data[2] === 0x4e &&
    data[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    data.length >= 12 &&
    readAscii(data, 0, 4) === 'RIFF' &&
    readAscii(data, 8, 4) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return fallback.startsWith('image/') ? fallback : 'image/jpeg';
}

function makeCoverFile(data: Uint8Array, mimeHint: string, baseName: string): File | null {
  if (data.length < 32) return null;
  const mime = sniffImageMime(data, mimeHint);
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return new File([copy], `${baseName}-cover.${ext}`, { type: mime });
}

function decodeId3Text(bytes: Uint8Array, encoding: number): string {
  if (bytes.length === 0) return '';
  let raw = '';
  if (encoding === 0) {
    raw = latin1Decoder.decode(bytes);
  } else if (encoding === 1) {
    // UTF-16 with BOM
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      raw = new TextDecoder('utf-16be').decode(bytes.subarray(2));
    } else if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      raw = new TextDecoder('utf-16le').decode(bytes.subarray(2));
    } else {
      raw = new TextDecoder('utf-16le').decode(bytes);
    }
  } else if (encoding === 2) {
    raw = new TextDecoder('utf-16be').decode(bytes);
  } else {
    raw = utf8Decoder.decode(bytes);
  }
  return raw.replace(/\0+$/g, '').trim();
}

function parseMp3Id3v2(bytes: Uint8Array, baseName: string): ExtractedAudioMeta {
  const result: ExtractedAudioMeta = { title: null, artist: null, coverFile: null };
  if (bytes.length < 10 || readAscii(bytes, 0, 3) !== 'ID3') return result;

  const major = bytes[3];
  const flags = bytes[5];
  const tagSize = readSyncSafe32(bytes, 6);
  const tagEnd = Math.min(bytes.length, 10 + tagSize);
  let pos = 10;

  // Extended header
  if ((flags & 0x40) !== 0 && pos + 4 <= tagEnd) {
    const extSize = major >= 4 ? readSyncSafe32(bytes, pos) : readU32BE(bytes, pos);
    pos += major >= 4 ? extSize : extSize + 4;
  }

  while (pos < tagEnd) {
    let frameId = '';
    let frameSize = 0;
    let headerLen = 0;

    if (major === 2) {
      if (pos + 6 > tagEnd) break;
      frameId = readAscii(bytes, pos, 3);
      if (frameId === '\0\0\0') break;
      frameSize = (bytes[pos + 3] << 16) | (bytes[pos + 4] << 8) | bytes[pos + 5];
      headerLen = 6;
    } else {
      if (pos + 10 > tagEnd) break;
      frameId = readAscii(bytes, pos, 4);
      if (frameId === '\0\0\0\0') break;
      frameSize = major >= 4 ? readSyncSafe32(bytes, pos + 4) : readU32BE(bytes, pos + 4);
      headerLen = 10;
    }

    if (frameSize <= 0 || pos + headerLen + frameSize > tagEnd) break;
    const body = bytes.subarray(pos + headerLen, pos + headerLen + frameSize);
    pos += headerLen + frameSize;

    if ((frameId === 'TIT2' || frameId === 'TT2') && body.length > 1 && !result.title) {
      result.title = decodeId3Text(body.subarray(1), body[0]) || null;
    } else if ((frameId === 'TPE1' || frameId === 'TP1') && body.length > 1 && !result.artist) {
      result.artist = decodeId3Text(body.subarray(1), body[0]) || null;
    } else if ((frameId === 'APIC' || frameId === 'PIC') && body.length > 10 && !result.coverFile) {
      const encoding = body[0];
      let p = 1;
      let mime = 'image/jpeg';
      if (frameId === 'PIC') {
        const fmt = readAscii(body, p, 3).toLowerCase();
        mime = fmt === 'png' ? 'image/png' : 'image/jpeg';
        p += 3;
      } else {
        const mimeEnd = body.indexOf(0, p);
        if (mimeEnd < 0) continue;
        mime = readAscii(body, p, mimeEnd - p).toLowerCase() || 'image/jpeg';
        p = mimeEnd + 1;
      }
      // Picture type (1 byte)
      p += 1;
      // Description (null-terminated, 1 or 2 null bytes depending on encoding)
      if (encoding === 1 || encoding === 2) {
        while (p + 1 < body.length && !(body[p] === 0 && body[p + 1] === 0)) p += 2;
        p += 2;
      } else {
        const descEnd = body.indexOf(0, p);
        if (descEnd < 0) continue;
        p = descEnd + 1;
      }
      if (p < body.length) {
        result.coverFile = makeCoverFile(body.subarray(p), mime, baseName);
      }
    }
  }
  return result;
}

function parseFlac(bytes: Uint8Array, baseName: string): ExtractedAudioMeta {
  const result: ExtractedAudioMeta = { title: null, artist: null, coverFile: null };
  if (bytes.length < 8 || readAscii(bytes, 0, 4) !== 'fLaC') return result;

  let pos = 4;
  while (pos + 4 <= bytes.length) {
    const header = bytes[pos];
    const isLast = (header & 0x80) !== 0;
    const type = header & 0x7f;
    const len = (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3];
    pos += 4;
    if (pos + len > bytes.length) break;
    const block = bytes.subarray(pos, pos + len);
    pos += len;

    if (type === 4) {
      // VORBIS_COMMENT
      let p = 0;
      const vendorLen = readU32LE(block, p);
      p += 4 + vendorLen;
      if (p + 4 <= block.length) {
        const count = readU32LE(block, p);
        p += 4;
        for (let i = 0; i < count && p + 4 <= block.length; i++) {
          const itemLen = readU32LE(block, p);
          p += 4;
          if (p + itemLen > block.length) break;
          const entry = utf8Decoder.decode(block.subarray(p, p + itemLen));
          p += itemLen;
          const eq = entry.indexOf('=');
          if (eq < 0) continue;
          const key = entry.slice(0, eq).toUpperCase();
          const val = entry.slice(eq + 1).trim();
          if (key === 'TITLE' && val && !result.title) result.title = val;
          else if (key === 'ARTIST' && val && !result.artist) result.artist = val;
        }
      }
    } else if (type === 6 && !result.coverFile) {
      // PICTURE
      let p = 4; // skip picture type
      const mimeLen = readU32BE(block, p);
      p += 4;
      const mime = readAscii(block, p, mimeLen);
      p += mimeLen;
      const descLen = readU32BE(block, p);
      p += 4 + descLen + 16; // skip description + width/height/depth/colors
      const imgLen = readU32BE(block, p);
      p += 4;
      if (imgLen > 0 && p + imgLen <= block.length) {
        result.coverFile = makeCoverFile(block.subarray(p, p + imgLen), mime, baseName);
      }
    }

    if (isLast) break;
  }
  return result;
}

function parseMp4Atoms(
  bytes: Uint8Array,
  start: number,
  end: number,
  baseName: string,
  result: ExtractedAudioMeta
): void {
  let pos = start;
  while (pos + 8 <= end) {
    let size = readU32BE(bytes, pos);
    const type = readAscii(bytes, pos + 4, 4);
    let headerSize = 8;
    if (size === 0) size = end - pos;
    else if (size === 1 && pos + 16 <= end) {
      size = readU32BE(bytes, pos + 12);
      headerSize = 16;
    }
    if (size < headerSize || pos + size > end) break;

    const bodyStart = pos + headerSize;
    const bodyEnd = pos + size;

    if (type === 'moov' || type === 'udta' || type === 'ilst') {
      parseMp4Atoms(bytes, bodyStart, bodyEnd, baseName, result);
    } else if (type === 'meta') {
      // FullBox: 4 bytes version+flags before child atoms
      parseMp4Atoms(bytes, bodyStart + 4, bodyEnd, baseName, result);
    } else if (type === '\xa9nam' || type === '\xa9ART' || type === 'covr') {
      // Look for child 'data' atom
      let p = bodyStart;
      while (p + 16 <= bodyEnd) {
        const cSize = readU32BE(bytes, p);
        const cType = readAscii(bytes, p + 4, 4);
        if (cSize < 16 || p + cSize > bodyEnd) break;
        if (cType === 'data') {
          const dataFlag = readU32BE(bytes, p + 8);
          const payload = bytes.subarray(p + 16, p + cSize);
          if (type === '\xa9nam' && !result.title) {
            result.title = utf8Decoder.decode(payload).trim() || null;
          } else if (type === '\xa9ART' && !result.artist) {
            result.artist = utf8Decoder.decode(payload).trim() || null;
          } else if (type === 'covr' && !result.coverFile) {
            const mime = dataFlag === 14 ? 'image/png' : 'image/jpeg';
            result.coverFile = makeCoverFile(payload, mime, baseName);
          }
          break;
        }
        p += cSize;
      }
    }
    pos += size;
  }
}

function parseMp4(bytes: Uint8Array, baseName: string): ExtractedAudioMeta {
  const result: ExtractedAudioMeta = { title: null, artist: null, coverFile: null };
  if (bytes.length < 12 || readAscii(bytes, 4, 4) !== 'ftyp') return result;
  parseMp4Atoms(bytes, 0, bytes.length, baseName, result);
  return result;
}

/**
 * 从标准音频文件（MP3 / FLAC / M4A）中提取歌名、歌手与内嵌封面图。
 * 解析失败或无内嵌信息时静默回退，不阻断上传。
 */
export async function extractAudioMetadata(file: File): Promise<ExtractedAudioMeta> {
  const baseName = file.name.replace(/\.[^.]+$/, '') || 'tape';
  try {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let meta: ExtractedAudioMeta = { title: null, artist: null, coverFile: null };

    if (readAscii(bytes, 0, 3) === 'ID3') {
      meta = parseMp3Id3v2(bytes, baseName);
    } else if (readAscii(bytes, 0, 4) === 'fLaC') {
      meta = parseFlac(bytes, baseName);
    } else if (bytes.length >= 12 && readAscii(bytes, 4, 4) === 'ftyp') {
      meta = parseMp4(bytes, baseName);
    }

    if (!meta.title) {
      meta.title = baseName.trim().slice(0, 60) || null;
    }
    return meta;
  } catch {
    return { title: baseName.trim().slice(0, 60) || null, artist: null, coverFile: null };
  }
}
