/**
 * ISO/IEC 23001-7（CENC / AES-128-CTR）MP4 / fMP4 原位解密器。
 *
 * 特性：
 * - 零外部依赖的 TypeScript 参考实现，供静态回归测试与纯 JS 环境使用；
 *   端侧媒体文件解密请使用 `Mp4CencDecryptTask.decryptFile`（底层为 `libmp4_cenc.so` 原生后台异步实现），
 *   严禁在 UI 主线程直接调用 `decryptInPlace` 解密大视频/音频，以免触发 `THREAD_BLOCK_6S`。
 * - 同时支持普通 MP4（moov/stbl: stsz/stsc/stco/co64 + senc 或 saio/saiz）
 *   与分片 fMP4（moof/traf: tfhd/trun + senc 或 saio/saiz）。
 * - 支持 8 字节与 16 字节 IV、defaultConstantIv 以及 H.264/HEVC subsample 加密。
 * - 等长原位改写箱体：enca/encv 改回 frma 原类型，sinf/pssh/senc/saiz/saio 原位改为 free 并清零，
 *   文件内所有偏移量（stco/co64/trun.data_offset）保持原样无需重算。
 */

export interface Mp4CencDecryptResult {
  decrypted: boolean;
  trackCount: number;
  sampleCount: number;
}

interface BoxSpan {
  type: string;
  start: number;
  headerSize: number;
  end: number;
}

interface SubsampleRange {
  clearBytes: number;
  encryptedBytes: number;
}

interface SampleAuxEntry {
  iv: Uint8Array;
  subsamples: SubsampleRange[] | null;
}

interface SampleLocation {
  offset: number;
  size: number;
}

class TrackEncryptionInfo {
  trackId: number = 0;
  originalFormat: string = '';
  schemeType: string = '';
  isProtected: boolean = false;
  perSampleIvSize: number = 0;
  constantIv: Uint8Array | null = null;
  entryBoxStart: number = 0;
  sinfBox: BoxSpan | null = null;
}

/* ==================== 32-bit T-Table AES-128 ==================== */

const AES_S: Uint8Array = new Uint8Array([
  0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
  0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
  0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
  0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
  0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
  0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
  0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
  0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
  0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
  0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
  0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
  0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
  0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
  0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
  0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
  0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16
]);

const TE0: Uint32Array = new Uint32Array(256);
const TE1: Uint32Array = new Uint32Array(256);
const TE2: Uint32Array = new Uint32Array(256);
const TE3: Uint32Array = new Uint32Array(256);

let aesTablesReady: boolean = false;

function ensureAesTables(): void {
  if (aesTablesReady) return;
  aesTablesReady = true;
  for (let i = 0; i < 256; i++) {
    const s = AES_S[i];
    const s2 = ((s << 1) ^ ((s & 0x80) !== 0 ? 0x1b : 0)) & 0xff;
    const s3 = s2 ^ s;
    const te = ((s2 << 24) | (s << 16) | (s << 8) | s3) >>> 0;
    TE0[i] = te;
    TE1[i] = ((te >>> 8) | (te << 24)) >>> 0;
    TE2[i] = ((te >>> 16) | (te << 16)) >>> 0;
    TE3[i] = ((te >>> 24) | (te << 8)) >>> 0;
  }
}

function expandAes128Key(key: Uint8Array): Uint32Array {
  ensureAesTables();
  const ek = new Uint32Array(44);
  for (let i = 0; i < 4; i++) {
    ek[i] = ((key[i * 4] << 24) | (key[i * 4 + 1] << 16) | (key[i * 4 + 2] << 8) | key[i * 4 + 3]) >>> 0;
  }
  let rcon = 1;
  for (let i = 4; i < 44; i++) {
    let t = ek[i - 1];
    if ((i & 3) === 0) {
      t = (
        ((AES_S[(t >>> 16) & 0xff] ^ rcon) << 24) |
        (AES_S[(t >>> 8) & 0xff] << 16) |
        (AES_S[t & 0xff] << 8) |
        AES_S[(t >>> 24) & 0xff]
      ) >>> 0;
      rcon = ((rcon << 1) ^ ((rcon & 0x80) !== 0 ? 0x1b : 0)) & 0xff;
    }
    ek[i] = (ek[i - 4] ^ t) >>> 0;
  }
  return ek;
}

function aes128EncryptBlock(ek: Uint32Array, inp: Uint8Array, out: Uint8Array): void {
  let s0 = (((inp[0] << 24) | (inp[1] << 16) | (inp[2] << 8) | inp[3]) ^ ek[0]) >>> 0;
  let s1 = (((inp[4] << 24) | (inp[5] << 16) | (inp[6] << 8) | inp[7]) ^ ek[1]) >>> 0;
  let s2 = (((inp[8] << 24) | (inp[9] << 16) | (inp[10] << 8) | inp[11]) ^ ek[2]) >>> 0;
  let s3 = (((inp[12] << 24) | (inp[13] << 16) | (inp[14] << 8) | inp[15]) ^ ek[3]) >>> 0;
  let k = 4;
  for (let r = 1; r < 10; r++) {
    const t0 = (TE0[(s0 >>> 24) & 0xff] ^ TE1[(s1 >>> 16) & 0xff] ^ TE2[(s2 >>> 8) & 0xff] ^ TE3[s3 & 0xff] ^ ek[k++]) >>> 0;
    const t1 = (TE0[(s1 >>> 24) & 0xff] ^ TE1[(s2 >>> 16) & 0xff] ^ TE2[(s3 >>> 8) & 0xff] ^ TE3[s0 & 0xff] ^ ek[k++]) >>> 0;
    const t2 = (TE0[(s2 >>> 24) & 0xff] ^ TE1[(s3 >>> 16) & 0xff] ^ TE2[(s0 >>> 8) & 0xff] ^ TE3[s1 & 0xff] ^ ek[k++]) >>> 0;
    const t3 = (TE0[(s3 >>> 24) & 0xff] ^ TE1[(s0 >>> 16) & 0xff] ^ TE2[(s1 >>> 8) & 0xff] ^ TE3[s2 & 0xff] ^ ek[k++]) >>> 0;
    s0 = t0;
    s1 = t1;
    s2 = t2;
    s3 = t3;
  }
  const f0 = (((AES_S[(s0 >>> 24) & 0xff] << 24) | (AES_S[(s1 >>> 16) & 0xff] << 16) | (AES_S[(s2 >>> 8) & 0xff] << 8) | AES_S[s3 & 0xff]) ^ ek[k++]) >>> 0;
  const f1 = (((AES_S[(s1 >>> 24) & 0xff] << 24) | (AES_S[(s2 >>> 16) & 0xff] << 16) | (AES_S[(s3 >>> 8) & 0xff] << 8) | AES_S[s0 & 0xff]) ^ ek[k++]) >>> 0;
  const f2 = (((AES_S[(s2 >>> 24) & 0xff] << 24) | (AES_S[(s3 >>> 16) & 0xff] << 16) | (AES_S[(s0 >>> 8) & 0xff] << 8) | AES_S[s1 & 0xff]) ^ ek[k++]) >>> 0;
  const f3 = (((AES_S[(s3 >>> 24) & 0xff] << 24) | (AES_S[(s0 >>> 16) & 0xff] << 16) | (AES_S[(s1 >>> 8) & 0xff] << 8) | AES_S[s2 & 0xff]) ^ ek[k++]) >>> 0;
  out[0] = (f0 >>> 24) & 0xff; out[1] = (f0 >>> 16) & 0xff; out[2] = (f0 >>> 8) & 0xff; out[3] = f0 & 0xff;
  out[4] = (f1 >>> 24) & 0xff; out[5] = (f1 >>> 16) & 0xff; out[6] = (f1 >>> 8) & 0xff; out[7] = f1 & 0xff;
  out[8] = (f2 >>> 24) & 0xff; out[9] = (f2 >>> 16) & 0xff; out[10] = (f2 >>> 8) & 0xff; out[11] = f2 & 0xff;
  out[12] = (f3 >>> 24) & 0xff; out[13] = (f3 >>> 16) & 0xff; out[14] = (f3 >>> 8) & 0xff; out[15] = f3 & 0xff;
}

class Aes128CtrStream {
  private readonly ek: Uint32Array;
  private readonly counter: Uint8Array = new Uint8Array(16);
  private readonly keystream: Uint8Array = new Uint8Array(16);
  private ksPos: number = 16;

  constructor(ek: Uint32Array) {
    this.ek = ek;
  }

  reset(iv: Uint8Array): void {
    this.counter.fill(0);
    const n = iv.length < 16 ? iv.length : 16;
    for (let i = 0; i < n; i++) this.counter[i] = iv[i];
    this.ksPos = 16;
  }

  private incrementCounter(): void {
    // ISO/IEC 23001-7 §9.2：先递增低 64 位大端计数器，溢出时向高 64 位进位。
    for (let i = 15; i >= 0; i--) {
      const next = (this.counter[i] + 1) & 0xff;
      this.counter[i] = next;
      if (next !== 0) break;
    }
  }

  xorInPlace(buf: Uint8Array, offset: number, length: number): void {
    let pos = offset;
    let remaining = length;
    if (pos < 0 || remaining <= 0 || pos >= buf.length) return;
    if (pos + remaining > buf.length) remaining = buf.length - pos;

    while (remaining > 0) {
      if (this.ksPos >= 16) {
        aes128EncryptBlock(this.ek, this.counter, this.keystream);
        this.incrementCounter();
        this.ksPos = 0;
      }
      const avail = 16 - this.ksPos;
      const take = remaining < avail ? remaining : avail;
      for (let i = 0; i < take; i++) {
        buf[pos + i] ^= this.keystream[this.ksPos + i];
      }
      pos += take;
      this.ksPos += take;
      remaining -= take;
    }
  }
}

/* ==================== ISO BMFF Box 工具 ==================== */

function readU16(b: Uint8Array, o: number): number {
  return ((b[o] << 8) | b[o + 1]) >>> 0;
}

function readU32(b: Uint8Array, o: number): number {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}

function readI32(b: Uint8Array, o: number): number {
  return (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3];
}

function readU64(b: Uint8Array, o: number): number {
  const hi = readU32(b, o);
  const lo = readU32(b, o + 4);
  return hi * 4294967296 + lo;
}

function readFourCC(b: Uint8Array, o: number): string {
  return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
}

function writeFourCC(b: Uint8Array, o: number, fourcc: string): void {
  b[o] = fourcc.charCodeAt(0) & 0xff;
  b[o + 1] = fourcc.charCodeAt(1) & 0xff;
  b[o + 2] = fourcc.charCodeAt(2) & 0xff;
  b[o + 3] = fourcc.charCodeAt(3) & 0xff;
}

function iterBoxes(buf: Uint8Array, start: number, end: number): BoxSpan[] {
  const out: BoxSpan[] = [];
  let pos = start;
  while (pos + 8 <= end) {
    const size32 = readU32(buf, pos);
    const type = readFourCC(buf, pos + 4);
    let headerSize = 8;
    let boxEnd = 0;
    if (size32 === 0) {
      boxEnd = end;
    } else if (size32 === 1) {
      if (pos + 16 > end) break;
      const size64 = readU64(buf, pos + 8);
      if (size64 < 16) break;
      headerSize = 16;
      boxEnd = pos + size64;
    } else {
      if (size32 < 8) break;
      boxEnd = pos + size32;
    }
    if (boxEnd > end || boxEnd <= pos) break;
    out.push({ type, start: pos, headerSize, end: boxEnd });
    pos = boxEnd;
  }
  return out;
}

function findBox(boxes: BoxSpan[], type: string): BoxSpan | null {
  for (let i = 0; i < boxes.length; i++) {
    if (boxes[i].type === type) return boxes[i];
  }
  return null;
}

function overwriteWithFreeBox(buf: Uint8Array, box: BoxSpan): void {
  writeFourCC(buf, box.start + 4, 'free');
  const bodyStart = box.start + box.headerSize;
  if (bodyStart < box.end) {
    buf.fill(0, bodyStart, box.end);
  }
}

function parseHexKey16(keyHex: string): Uint8Array {
  const clean = String(keyHex || '').trim();
  if (!/^[0-9a-f]{32}$/i.test(clean)) {
    throw new Error('CENC AES-128 密钥必须为 32 位十六进制字符串');
  }
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/* ==================== MP4 元数据解析 ==================== */

function parseTkhdTrackId(buf: Uint8Array, tkhd: BoxSpan): number {
  const p = tkhd.start + tkhd.headerSize;
  if (p + 20 > tkhd.end) return 0;
  const version = buf[p];
  const trackIdOffset = version === 1 ? p + 20 : p + 12;
  if (trackIdOffset + 4 > tkhd.end) return 0;
  return readU32(buf, trackIdOffset);
}

function parseSinf(buf: Uint8Array, sinf: BoxSpan, info: TrackEncryptionInfo): void {
  const children = iterBoxes(buf, sinf.start + sinf.headerSize, sinf.end);
  const frma = findBox(children, 'frma');
  if (frma && frma.start + frma.headerSize + 4 <= frma.end) {
    info.originalFormat = readFourCC(buf, frma.start + frma.headerSize);
  }
  const schm = findBox(children, 'schm');
  if (schm && schm.start + schm.headerSize + 8 <= schm.end) {
    info.schemeType = readFourCC(buf, schm.start + schm.headerSize + 4);
  }
  const schi = findBox(children, 'schi');
  if (schi) {
    const schiChildren = iterBoxes(buf, schi.start + schi.headerSize, schi.end);
    const tenc = findBox(schiChildren, 'tenc');
    if (tenc && tenc.start + tenc.headerSize + 24 <= tenc.end) {
      const p = tenc.start + tenc.headerSize;
      const version = buf[p];
      // FullBox: 4 bytes version+flags, then 1 reserved, 1 pattern(v>=1)/reserved(v==0), 1 isProtected, 1 ivSize, 16 KID
      info.isProtected = buf[p + 6] !== 0;
      info.perSampleIvSize = buf[p + 7];
      if (info.perSampleIvSize === 0 && version >= 1 && p + 25 <= tenc.end) {
        const constIvSize = buf[p + 24];
        if (constIvSize > 0 && p + 25 + constIvSize <= tenc.end) {
          info.constantIv = buf.slice(p + 25, p + 25 + constIvSize);
        }
      }
    }
  }
}

function parseStsdEncryption(buf: Uint8Array, stsd: BoxSpan, trackId: number): TrackEncryptionInfo | null {
  const p = stsd.start + stsd.headerSize;
  if (p + 8 > stsd.end) return null;
  const entryCount = readU32(buf, p + 4);
  const entries = iterBoxes(buf, p + 8, stsd.end);
  const limit = entryCount < entries.length ? entryCount : entries.length;
  for (let i = 0; i < limit; i++) {
    const entry = entries[i];
    if (entry.type !== 'enca' && entry.type !== 'encv') continue;
    let childOffset = 0;
    if (entry.type === 'enca') {
      // ISO BMFF AudioSampleEntry: 8-byte header + 28-byte fixed fields; QuickTime v1 adds 16 bytes, v2 adds 36 bytes
      const bodyStart = entry.start + entry.headerSize;
      if (bodyStart + 28 > entry.end) continue;
      const soundVersion = readU16(buf, bodyStart + 8);
      const extra = soundVersion === 1 ? 16 : (soundVersion === 2 ? 36 : 0);
      childOffset = bodyStart + 28 + extra;
    } else {
      // ISO BMFF VisualSampleEntry: 8-byte header + 78-byte fixed fields
      childOffset = entry.start + entry.headerSize + 78;
    }
    if (childOffset > entry.end) continue;
    const subBoxes = iterBoxes(buf, childOffset, entry.end);
    const sinf = findBox(subBoxes, 'sinf');
    if (!sinf) continue;
    const info = new TrackEncryptionInfo();
    info.trackId = trackId;
    info.entryBoxStart = entry.start;
    info.sinfBox = sinf;
    parseSinf(buf, sinf, info);
    if (info.originalFormat) return info;
  }
  return null;
}

function parseSencBox(buf: Uint8Array, senc: BoxSpan, defaultIvSize: number): SampleAuxEntry[] {
  const p = senc.start + senc.headerSize;
  if (p + 8 > senc.end) return [];
  const flags = ((buf[p + 1] << 16) | (buf[p + 2] << 8) | buf[p + 3]) >>> 0;
  const useSubsamples = (flags & 0x000002) !== 0;
  const sampleCount = readU32(buf, p + 4);
  const entries: SampleAuxEntry[] = [];
  let cursor = p + 8;
  for (let i = 0; i < sampleCount; i++) {
    if (cursor + defaultIvSize > senc.end) break;
    const iv = buf.slice(cursor, cursor + defaultIvSize);
    cursor += defaultIvSize;
    let subsamples: SubsampleRange[] | null = null;
    if (useSubsamples) {
      if (cursor + 2 > senc.end) break;
      const subCount = readU16(buf, cursor);
      cursor += 2;
      if (cursor + subCount * 6 > senc.end) break;
      subsamples = [];
      for (let s = 0; s < subCount; s++) {
        const clearBytes = readU16(buf, cursor);
        const encryptedBytes = readU32(buf, cursor + 2);
        cursor += 6;
        subsamples.push({ clearBytes, encryptedBytes });
      }
    }
    entries.push({ iv, subsamples });
  }
  return entries;
}

function parseSaizSizes(buf: Uint8Array, saiz: BoxSpan): number[] {
  const p = saiz.start + saiz.headerSize;
  if (p + 9 > saiz.end) return [];
  const flags = ((buf[p + 1] << 16) | (buf[p + 2] << 8) | buf[p + 3]) >>> 0;
  let cursor = p + 4;
  if ((flags & 1) !== 0) {
    if (cursor + 8 > saiz.end) return [];
    const auxType = readFourCC(buf, cursor);
    if (auxType !== 'cenc') return [];
    cursor += 8;
  }
  if (cursor + 5 > saiz.end) return [];
  const defaultSize = buf[cursor];
  const sampleCount = readU32(buf, cursor + 1);
  cursor += 5;
  const out: number[] = [];
  if (defaultSize > 0) {
    for (let i = 0; i < sampleCount; i++) out.push(defaultSize);
  } else {
    for (let i = 0; i < sampleCount && cursor < saiz.end; i++) {
      out.push(buf[cursor++]);
    }
  }
  return out;
}

function parseSaioOffsets(buf: Uint8Array, saio: BoxSpan): number[] {
  const p = saio.start + saio.headerSize;
  if (p + 8 > saio.end) return [];
  const version = buf[p];
  const flags = ((buf[p + 1] << 16) | (buf[p + 2] << 8) | buf[p + 3]) >>> 0;
  let cursor = p + 4;
  if ((flags & 1) !== 0) {
    if (cursor + 8 > saio.end) return [];
    const auxType = readFourCC(buf, cursor);
    if (auxType !== 'cenc') return [];
    cursor += 8;
  }
  if (cursor + 4 > saio.end) return [];
  const entryCount = readU32(buf, cursor);
  cursor += 4;
  const out: number[] = [];
  for (let i = 0; i < entryCount; i++) {
    if (version === 0) {
      if (cursor + 4 > saio.end) break;
      out.push(readU32(buf, cursor));
      cursor += 4;
    } else {
      if (cursor + 8 > saio.end) break;
      out.push(readU64(buf, cursor));
      cursor += 8;
    }
  }
  return out;
}

function parseAuxFromSaioSaiz(
  buf: Uint8Array,
  saio: BoxSpan,
  saiz: BoxSpan,
  baseOffset: number,
  ivSize: number
): SampleAuxEntry[] {
  const sizes = parseSaizSizes(buf, saiz);
  const offsets = parseSaioOffsets(buf, saio);
  if (sizes.length === 0 || offsets.length === 0) return [];
  const entries: SampleAuxEntry[] = [];
  const singleOffset = offsets.length === 1;
  let cursor = baseOffset + offsets[0];
  for (let i = 0; i < sizes.length; i++) {
    if (!singleOffset) {
      if (i >= offsets.length) break;
      cursor = baseOffset + offsets[i];
    }
    const entrySize = sizes[i];
    if (entrySize < ivSize || cursor < 0 || cursor + entrySize > buf.length) {
      entries.push({ iv: new Uint8Array(0), subsamples: null });
      cursor += entrySize;
      continue;
    }
    const iv = buf.slice(cursor, cursor + ivSize);
    let subsamples: SubsampleRange[] | null = null;
    if (entrySize > ivSize + 2) {
      const subCount = readU16(buf, cursor + ivSize);
      const subStart = cursor + ivSize + 2;
      if (subStart + subCount * 6 <= cursor + entrySize) {
        subsamples = [];
        for (let s = 0; s < subCount; s++) {
          const sp = subStart + s * 6;
          subsamples.push({
            clearBytes: readU16(buf, sp),
            encryptedBytes: readU32(buf, sp + 2)
          });
        }
      }
    }
    entries.push({ iv, subsamples });
    cursor += entrySize;
  }
  return entries;
}

function parseStblSampleLocations(buf: Uint8Array, stblChildren: BoxSpan[]): SampleLocation[] {
  const stsz = findBox(stblChildren, 'stsz');
  const stsc = findBox(stblChildren, 'stsc');
  const stco = findBox(stblChildren, 'stco');
  const co64 = findBox(stblChildren, 'co64');
  if (!stsz || !stsc || (!stco && !co64)) return [];

  // 1. Sample sizes
  const sp = stsz.start + stsz.headerSize;
  if (sp + 12 > stsz.end) return [];
  const uniformSize = readU32(buf, sp + 4);
  const sampleCount = readU32(buf, sp + 8);
  if (sampleCount === 0) return [];
  const sampleSizes: number[] = [];
  if (uniformSize > 0) {
    for (let i = 0; i < sampleCount; i++) sampleSizes.push(uniformSize);
  } else {
    let c = sp + 12;
    for (let i = 0; i < sampleCount && c + 4 <= stsz.end; i++) {
      sampleSizes.push(readU32(buf, c));
      c += 4;
    }
  }

  // 2. Chunk offsets
  const chunkOffsets: number[] = [];
  if (stco) {
    const cp = stco.start + stco.headerSize;
    if (cp + 8 <= stco.end) {
      const count = readU32(buf, cp + 4);
      let c = cp + 8;
      for (let i = 0; i < count && c + 4 <= stco.end; i++) {
        chunkOffsets.push(readU32(buf, c));
        c += 4;
      }
    }
  } else if (co64) {
    const cp = co64.start + co64.headerSize;
    if (cp + 8 <= co64.end) {
      const count = readU32(buf, cp + 4);
      let c = cp + 8;
      for (let i = 0; i < count && c + 8 <= co64.end; i++) {
        chunkOffsets.push(readU64(buf, c));
        c += 8;
      }
    }
  }
  if (chunkOffsets.length === 0) return [];

  // 3. Sample-to-chunk runs
  const scp = stsc.start + stsc.headerSize;
  if (scp + 8 > stsc.end) return [];
  const runCount = readU32(buf, scp + 4);
  const firstChunks: number[] = [];
  const samplesPerChunk: number[] = [];
  let rc = scp + 8;
  for (let i = 0; i < runCount && rc + 12 <= stsc.end; i++) {
    firstChunks.push(readU32(buf, rc));
    samplesPerChunk.push(readU32(buf, rc + 4));
    rc += 12;
  }
  if (firstChunks.length === 0) return [];

  const locations: SampleLocation[] = [];
  let sampleIdx = 0;
  for (let r = 0; r < firstChunks.length && sampleIdx < sampleSizes.length; r++) {
    const startChunk = firstChunks[r]; // 1-based
    const endChunk = (r + 1 < firstChunks.length) ? firstChunks[r + 1] : (chunkOffsets.length + 1);
    const spc = samplesPerChunk[r];
    for (let ch = startChunk; ch < endChunk && sampleIdx < sampleSizes.length; ch++) {
      const chunkIdx = ch - 1;
      if (chunkIdx < 0 || chunkIdx >= chunkOffsets.length) break;
      let offset = chunkOffsets[chunkIdx];
      for (let k = 0; k < spc && sampleIdx < sampleSizes.length; k++) {
        const sz = sampleSizes[sampleIdx++];
        locations.push({ offset, size: sz });
        offset += sz;
      }
    }
  }
  return locations;
}

function decryptSampleList(
  buf: Uint8Array,
  ctr: Aes128CtrStream,
  locations: SampleLocation[],
  auxEntries: SampleAuxEntry[],
  constantIv: Uint8Array | null
): number {
  let decryptedCount = 0;
  for (let i = 0; i < locations.length; i++) {
    const loc = locations[i];
    if (loc.size <= 0 || loc.offset < 0 || loc.offset + loc.size > buf.length) continue;
    const aux = i < auxEntries.length ? auxEntries[i] : null;
    const iv = (aux && aux.iv.length > 0) ? aux.iv : constantIv;
    if (!iv || iv.length === 0) continue;

    ctr.reset(iv);
    if (aux && aux.subsamples && aux.subsamples.length > 0) {
      let cursor = loc.offset;
      const sampleEnd = loc.offset + loc.size;
      for (let s = 0; s < aux.subsamples.length && cursor < sampleEnd; s++) {
        const sub = aux.subsamples[s];
        cursor += sub.clearBytes;
        if (cursor >= sampleEnd) break;
        const encLen = cursor + sub.encryptedBytes > sampleEnd ? (sampleEnd - cursor) : sub.encryptedBytes;
        if (encLen > 0) {
          ctr.xorInPlace(buf, cursor, encLen);
          cursor += encLen;
        }
      }
    } else {
      ctr.xorInPlace(buf, loc.offset, loc.size);
    }
    decryptedCount++;
  }
  return decryptedCount;
}

function decryptMoofFragment(
  buf: Uint8Array,
  moof: BoxSpan,
  tracksById: Map<number, TrackEncryptionInfo>,
  ctr: Aes128CtrStream
): number {
  const moofChildren = iterBoxes(buf, moof.start + moof.headerSize, moof.end);
  let decryptedSamples = 0;

  for (let i = 0; i < moofChildren.length; i++) {
    const traf = moofChildren[i];
    if (traf.type !== 'traf') continue;
    const trafChildren = iterBoxes(buf, traf.start + traf.headerSize, traf.end);
    const tfhd = findBox(trafChildren, 'tfhd');
    if (!tfhd) continue;

    const tp = tfhd.start + tfhd.headerSize;
    if (tp + 8 > tfhd.end) continue;
    const tfFlags = ((buf[tp + 1] << 16) | (buf[tp + 2] << 8) | buf[tp + 3]) >>> 0;
    const trackId = readU32(buf, tp + 4);
    const trackInfo = tracksById.get(trackId);
    if (!trackInfo || !trackInfo.isProtected) continue;

    let tc = tp + 8;
    let baseDataOffset = moof.start;
    if ((tfFlags & 0x000001) !== 0) {
      if (tc + 8 > tfhd.end) continue;
      baseDataOffset = readU64(buf, tc);
      tc += 8;
    }
    if ((tfFlags & 0x000002) !== 0) tc += 4; // sample_description_index
    if ((tfFlags & 0x000008) !== 0) tc += 4; // default_sample_duration
    let defaultSampleSize = 0;
    if ((tfFlags & 0x000010) !== 0) {
      if (tc + 4 > tfhd.end) continue;
      defaultSampleSize = readU32(buf, tc);
    }

    // Collect all sample locations across trun boxes
    const locations: SampleLocation[] = [];
    let runningOffset = baseDataOffset;
    for (let j = 0; j < trafChildren.length; j++) {
      const trun = trafChildren[j];
      if (trun.type !== 'trun') continue;
      const trp = trun.start + trun.headerSize;
      if (trp + 8 > trun.end) continue;
      const trFlags = ((buf[trp + 1] << 16) | (buf[trp + 2] << 8) | buf[trp + 3]) >>> 0;
      const sampleCount = readU32(buf, trp + 4);
      let c = trp + 8;
      if ((trFlags & 0x000001) !== 0) {
        if (c + 4 > trun.end) continue;
        runningOffset = baseDataOffset + readI32(buf, c);
        c += 4;
      }
      if ((trFlags & 0x000004) !== 0) c += 4; // first_sample_flags
      const hasDuration = (trFlags & 0x000100) !== 0;
      const hasSize = (trFlags & 0x000200) !== 0;
      const hasFlags = (trFlags & 0x000400) !== 0;
      const hasCto = (trFlags & 0x000800) !== 0;
      for (let s = 0; s < sampleCount; s++) {
        if (hasDuration) c += 4;
        let sz = defaultSampleSize;
        if (hasSize) {
          if (c + 4 > trun.end) break;
          sz = readU32(buf, c);
          c += 4;
        }
        if (hasFlags) c += 4;
        if (hasCto) c += 4;
        locations.push({ offset: runningOffset, size: sz });
        runningOffset += sz;
      }
    }

    // Parse per-sample IV & subsamples from senc or saio/saiz
    const senc = findBox(trafChildren, 'senc');
    const saio = findBox(trafChildren, 'saio');
    const saiz = findBox(trafChildren, 'saiz');
    let auxEntries: SampleAuxEntry[] = [];
    if (senc) {
      auxEntries = parseSencBox(buf, senc, trackInfo.perSampleIvSize);
    } else if (saio && saiz) {
      auxEntries = parseAuxFromSaioSaiz(buf, saio, saiz, baseDataOffset, trackInfo.perSampleIvSize);
    }

    decryptedSamples += decryptSampleList(buf, ctr, locations, auxEntries, trackInfo.constantIv);

    // Strip fragment encryption metadata in-place
    if (senc) overwriteWithFreeBox(buf, senc);
    if (saio) overwriteWithFreeBox(buf, saio);
    if (saiz) overwriteWithFreeBox(buf, saiz);
  }
  return decryptedSamples;
}

export class Mp4CencDecryptor {
  /**
   * 检测数据是否是带 CENC 加密轨道的 MP4，若存在加密轨道则使用 keyHex 原位解密并移除加密箱体。
   * 对未加密文件安全返回 `{ decrypted: false, trackCount: 0, sampleCount: 0 }`，不修改原字节。
   */
  static decryptInPlace(buf: Uint8Array, keyHex: string): Mp4CencDecryptResult {
    if (!buf || buf.length < 16) {
      return { decrypted: false, trackCount: 0, sampleCount: 0 };
    }
    const keyBytes = parseHexKey16(keyHex);
    const ek = expandAes128Key(keyBytes);
    const ctr = new Aes128CtrStream(ek);

    const topBoxes = iterBoxes(buf, 0, buf.length);
    const moov = findBox(topBoxes, 'moov');
    if (!moov) {
      return { decrypted: false, trackCount: 0, sampleCount: 0 };
    }

    const moovChildren = iterBoxes(buf, moov.start + moov.headerSize, moov.end);
    const tracksById: Map<number, TrackEncryptionInfo> = new Map();
    const psshBoxes: BoxSpan[] = [];
    const metadataToFree: BoxSpan[] = [];
    let totalSamples = 0;

    for (let i = 0; i < moovChildren.length; i++) {
      const child = moovChildren[i];
      if (child.type === 'pssh') {
        psshBoxes.push(child);
        continue;
      }
      if (child.type !== 'trak') continue;
      const trakChildren = iterBoxes(buf, child.start + child.headerSize, child.end);
      const tkhd = findBox(trakChildren, 'tkhd');
      const mdia = findBox(trakChildren, 'mdia');
      if (!tkhd || !mdia) continue;

      const trackId = parseTkhdTrackId(buf, tkhd);
      const mdiaChildren = iterBoxes(buf, mdia.start + mdia.headerSize, mdia.end);
      const minf = findBox(mdiaChildren, 'minf');
      if (!minf) continue;
      const minfChildren = iterBoxes(buf, minf.start + minf.headerSize, minf.end);
      const stbl = findBox(minfChildren, 'stbl');
      if (!stbl) continue;
      const stblChildren = iterBoxes(buf, stbl.start + stbl.headerSize, stbl.end);
      const stsd = findBox(stblChildren, 'stsd');
      if (!stsd) continue;

      const encInfo = parseStsdEncryption(buf, stsd, trackId);
      if (!encInfo) continue;
      if (encInfo.schemeType && encInfo.schemeType !== 'cenc') {
        throw new Error(`不支持的 MP4 加密方案: ${encInfo.schemeType}（仅支持 cenc）`);
      }

      tracksById.set(trackId, encInfo);

      // 非分片 MP4：直接在 moov/trak/stbl 解密全部样本
      const stblLocations = parseStblSampleLocations(buf, stblChildren);
      const senc = findBox(stblChildren, 'senc') || findBox(trakChildren, 'senc');
      const saio = findBox(stblChildren, 'saio') || findBox(trakChildren, 'saio');
      const saiz = findBox(stblChildren, 'saiz') || findBox(trakChildren, 'saiz');
      if (stblLocations.length > 0 && encInfo.isProtected) {
        let auxEntries: SampleAuxEntry[] = [];
        if (senc) {
          auxEntries = parseSencBox(buf, senc, encInfo.perSampleIvSize);
        } else if (saio && saiz) {
          auxEntries = parseAuxFromSaioSaiz(buf, saio, saiz, 0, encInfo.perSampleIvSize);
        }
        totalSamples += decryptSampleList(buf, ctr, stblLocations, auxEntries, encInfo.constantIv);
      }
      if (senc) metadataToFree.push(senc);
      if (saio) metadataToFree.push(saio);
      if (saiz) metadataToFree.push(saiz);
    }

    if (tracksById.size === 0) {
      return { decrypted: false, trackCount: 0, sampleCount: 0 };
    }

    // 分片 fMP4：遍历顶层 moof 逐片解密
    for (let i = 0; i < topBoxes.length; i++) {
      if (topBoxes[i].type === 'moof') {
        totalSamples += decryptMoofFragment(buf, topBoxes[i], tracksById, ctr);
      }
    }

    // 原位等长重写加密标记箱体：enca/encv -> frma，sinf/pssh/senc/saio/saiz -> free
    tracksById.forEach((info: TrackEncryptionInfo): void => {
      if (info.originalFormat.length === 4) {
        writeFourCC(buf, info.entryBoxStart + 4, info.originalFormat);
      }
      if (info.sinfBox) {
        overwriteWithFreeBox(buf, info.sinfBox);
      }
    });
    for (let i = 0; i < psshBoxes.length; i++) overwriteWithFreeBox(buf, psshBoxes[i]);
    for (let i = 0; i < metadataToFree.length; i++) overwriteWithFreeBox(buf, metadataToFree[i]);

    return {
      decrypted: true,
      trackCount: tracksById.size,
      sampleCount: totalSamples
    };
  }
}
