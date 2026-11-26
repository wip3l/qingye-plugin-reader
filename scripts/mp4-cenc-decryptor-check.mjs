#!/usr/bin/env node
/**
 * 回归验证：
 * 1. Mp4CencDecryptor 对非分片 MP4（senc 与 saio+saiz 两种布局）的 AES-128-CTR 解密、8/16 字节 IV、subsample 解密与箱体原位重写
 * 2. Mp4CencDecryptor 对分片 fMP4（moof/traf + trun + senc）多片段多样本解密
 * 3. 未加密 MP4 安全无改动返回 decrypted=false
 * 4. MediaDrmRegistry 校验与 LRU 内存表行为
 * 5. 5 MB CENC 音频原位解密性能检查
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const compile = (src) =>
  stripTypeScriptTypes(
    src.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '').replace(/^export /gm, ''),
    { mode: 'strip' }
  );

const ctx = vm.createContext({ console });
vm.runInContext(
  compile(readEtsModule('core/book/MediaDrmRegistry.ts')) +
    '\n' +
    compile(readEtsModule('core/book/Mp4CencDecryptor.ts')) +
    '\nglobalThis.api = { MediaDrmRegistry, MediaDrmSpec, Mp4CencDecryptor };',
  ctx
);
const { MediaDrmRegistry, Mp4CencDecryptor } = ctx.api;

/* ---- MP4 Box Builders for synthetic CENC test fixtures ---- */
function u16(v) { const b = Buffer.alloc(2); b.writeUInt16BE(v, 0); return b; }
function u32(v) { const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0, 0); return b; }
function i32(v) { const b = Buffer.alloc(4); b.writeInt32BE(v, 0); return b; }
function box(type, ...parts) {
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(8 + body.length), Buffer.from(type, 'ascii'), body]);
}
function fullBox(type, version, flags, ...parts) {
  const vf = Buffer.alloc(4);
  vf[0] = version & 0xff;
  vf[1] = (flags >> 16) & 0xff;
  vf[2] = (flags >> 8) & 0xff;
  vf[3] = flags & 0xff;
  return box(type, vf, ...parts);
}

function buildSinf(origFormat, ivSize) {
  const frma = box('frma', Buffer.from(origFormat, 'ascii'));
  const schm = fullBox('schm', 0, 0, Buffer.from('cenc', 'ascii'), u32(0x00010000));
  const tencBody = Buffer.concat([Buffer.from([0, 0, 1, ivSize]), Buffer.alloc(16, 0xaa)]);
  const tenc = fullBox('tenc', 0, 0, tencBody);
  const schi = box('schi', tenc);
  return box('sinf', frma, schm, schi);
}

function buildAudioStsd(origFormat, ivSize) {
  const audioFixed = Buffer.alloc(28, 0);
  audioFixed.writeUInt16BE(1, 6); // data_ref_index
  audioFixed.writeUInt16BE(2, 16); // channels
  audioFixed.writeUInt16BE(16, 18); // sampleSize
  const enca = box('enca', audioFixed, buildSinf(origFormat, ivSize));
  return fullBox('stsd', 0, 0, u32(1), enca);
}

function buildVideoStsd(origFormat, ivSize) {
  const videoFixed = Buffer.alloc(78, 0);
  videoFixed.writeUInt16BE(1, 6);
  videoFixed.writeUInt16BE(1080, 24);
  videoFixed.writeUInt16BE(1920, 26);
  const encv = box('encv', videoFixed, buildSinf(origFormat, ivSize));
  return fullBox('stsd', 0, 0, u32(1), encv);
}

function buildTkhd(trackId) {
  const body = Buffer.alloc(80, 0);
  body.writeUInt32BE(trackId, 8);
  return fullBox('tkhd', 0, 3, body);
}

function ctrEncryptSubsamples(key, iv, plain, subsamples) {
  const iv16 = Buffer.alloc(16, 0);
  iv.copy(iv16, 0, 0, Math.min(16, iv.length));
  const cipher = crypto.createCipheriv('aes-128-ctr', key, iv16);
  if (!subsamples) {
    return Buffer.concat([cipher.update(plain), cipher.final()]);
  }
  const out = Buffer.from(plain);
  let pos = 0;
  for (const [clearLen, encLen] of subsamples) {
    pos += clearLen;
    if (encLen > 0) {
      const encSlice = cipher.update(out.subarray(pos, pos + encLen));
      encSlice.copy(out, pos);
      pos += encLen;
    }
  }
  return out;
}

// 1. MediaDrmRegistry validation & LRU
{
  MediaDrmRegistry.clear();
  assert.equal(MediaDrmRegistry.parse(null), null);
  assert.equal(MediaDrmRegistry.parse({ algorithm: 'widevine', keyHex: '00'.repeat(16) }), null);
  assert.equal(MediaDrmRegistry.parse({ algorithm: 'cenc', keyHex: 'invalid' }), null);
  const parsed = MediaDrmRegistry.parse({ algorithm: 'cenc-aes-ctr', keyHex: '0123456789ABCDEF0123456789ABCDEF' });
  assert.equal(parsed.algorithm, 'cenc');
  assert.equal(parsed.keyHex, '0123456789abcdef0123456789abcdef');
  MediaDrmRegistry.remember('https://cdn.example.com/a.m4a', parsed);
  assert.equal(MediaDrmRegistry.lookup('https://cdn.example.com/a.m4a')?.keyHex, parsed.keyHex);
  MediaDrmRegistry.remember('https://cdn.example.com/a.m4a', null);
  assert.equal(MediaDrmRegistry.lookup('https://cdn.example.com/a.m4a'), null);
}

// 2. Non-fragmented MP4 (8-byte IV, audio enca -> mp4a, senc inside stbl)
{
  const key = crypto.randomBytes(16);
  const keyHex = key.toString('hex');
  const s1 = crypto.randomBytes(513);
  const s2 = crypto.randomBytes(1024);
  const iv1 = crypto.randomBytes(8);
  const iv2 = crypto.randomBytes(8);
  const e1 = ctrEncryptSubsamples(key, iv1, s1, null);
  const e2 = ctrEncryptSubsamples(key, iv2, s2, null);

  const ftyp = box('ftyp', Buffer.from('isom\0\0\x02\0isommp41', 'binary'));
  const pssh = fullBox('pssh', 0, 0, Buffer.alloc(20, 0x11));
  const stsz = fullBox('stsz', 0, 0, u32(0), u32(2), u32(e1.length), u32(e2.length));
  const stsc = fullBox('stsc', 0, 0, u32(1), u32(1), u32(2), u32(1));
  const senc = fullBox('senc', 0, 0, u32(2), iv1, iv2);
  // Build moov twice to patch exact stco offset pointing into mdat
  const buildMoov = (chunkOffset) => {
    const stco = fullBox('stco', 0, 0, u32(1), u32(chunkOffset));
    const stbl = box('stbl', buildAudioStsd('mp4a', 8), stsz, stsc, stco, senc);
    const minf = box('minf', stbl);
    const mdia = box('mdia', minf);
    const trak = box('trak', buildTkhd(1), mdia);
    return box('moov', pssh, trak);
  };
  const moovDummy = buildMoov(0);
  const mdatPayloadOffset = ftyp.length + moovDummy.length + 8;
  const moov = buildMoov(mdatPayloadOffset);
  const mdat = box('mdat', e1, e2);
  const fileBuf = new Uint8Array(Buffer.concat([ftyp, moov, mdat]));
  const originalLen = fileBuf.length;

  const res = Mp4CencDecryptor.decryptInPlace(fileBuf, keyHex);
  assert.equal(res.decrypted, true);
  assert.equal(res.trackCount, 1);
  assert.equal(res.sampleCount, 2);
  assert.equal(fileBuf.length, originalLen);

  // Verify samples decrypted byte-for-byte
  assert.equal(Buffer.compare(Buffer.from(fileBuf.subarray(mdatPayloadOffset, mdatPayloadOffset + s1.length)), s1), 0);
  assert.equal(Buffer.compare(Buffer.from(fileBuf.subarray(mdatPayloadOffset + s1.length, mdatPayloadOffset + s1.length + s2.length)), s2), 0);
  // Verify enca rewritten to mp4a and sinf/pssh/senc replaced by free
  const ascii = Buffer.from(fileBuf.subarray(0, mdatPayloadOffset)).toString('latin1');
  assert.ok(ascii.includes('mp4a'), 'enca must be rewritten to mp4a');
  assert.ok(!ascii.includes('enca'), 'enca must be removed');
  assert.ok(!ascii.includes('sinf'), 'sinf must be overwritten with free');
  assert.ok(!ascii.includes('pssh'), 'pssh must be overwritten with free');
  assert.ok(!ascii.includes('senc'), 'senc must be overwritten with free');

  // Calling decryptInPlace on already-clear MP4 must be a safe no-op
  const second = Mp4CencDecryptor.decryptInPlace(fileBuf, keyHex);
  assert.equal(second.decrypted, false);
  assert.equal(second.sampleCount, 0);
}

// 3. Fragmented fMP4 Video (16-byte IV, encv -> avc1, multi-subsample crossing 16-byte CTR boundaries!)
{
  const key = crypto.randomBytes(16);
  const keyHex = key.toString('hex');
  // Subsamples intentionally NOT 16-byte aligned (clear=5, enc=23, clear=4, enc=37) to test continuous keystream carry!
  const sub1 = [[5, 23], [4, 37]];
  const sub2 = [[6, 19], [3, 41]];
  const p1 = crypto.randomBytes(5 + 23 + 4 + 37);
  const p2 = crypto.randomBytes(6 + 19 + 3 + 41);
  const iv1 = crypto.randomBytes(16);
  const iv2 = crypto.randomBytes(16);
  const e1 = ctrEncryptSubsamples(key, iv1, p1, sub1);
  const e2 = ctrEncryptSubsamples(key, iv2, p2, sub2);

  const ftyp = box('ftyp', Buffer.from('iso5\0\0\x02\0iso5mp41', 'binary'));
  const stbl = box('stbl', buildVideoStsd('avc1', 16));
  const moov = box('moov', box('trak', buildTkhd(2), box('mdia', box('minf', stbl))));

  const sencEntry = (iv, subs) => Buffer.concat([
    iv, u16(subs.length), ...subs.map(([c, e]) => Buffer.concat([u16(c), u32(e)]))
  ]);
  const senc = fullBox('senc', 0, 0x000002, u32(2), sencEntry(iv1, sub1), sencEntry(iv2, sub2));
  const tfhd = fullBox('tfhd', 0, 0x020000, u32(2)); // default-base-is-moof

  const buildMoof = (dataOffset) => {
    // trun flags: data-offset-present (0x01) | sample-size-present (0x200)
    const trun = fullBox('trun', 0, 0x000201, u32(2), i32(dataOffset), u32(e1.length), u32(e2.length));
    const traf = box('traf', tfhd, trun, senc);
    return box('moof', fullBox('mfhd', 0, 0, u32(1)), traf);
  };
  const moofDummy = buildMoof(0);
  const moof = buildMoof(moofDummy.length + 8);
  const mdat = box('mdat', e1, e2);

  const fileBuf = new Uint8Array(Buffer.concat([ftyp, moov, moof, mdat]));
  const mdatStart = ftyp.length + moov.length + moof.length + 8;

  const res = Mp4CencDecryptor.decryptInPlace(fileBuf, keyHex);
  assert.equal(res.decrypted, true);
  assert.equal(res.trackCount, 1);
  assert.equal(res.sampleCount, 2);
  assert.equal(Buffer.compare(Buffer.from(fileBuf.subarray(mdatStart, mdatStart + p1.length)), p1), 0, 'fMP4 subsample 1 mismatch');
  assert.equal(Buffer.compare(Buffer.from(fileBuf.subarray(mdatStart + p1.length, mdatStart + p1.length + p2.length)), p2), 0, 'fMP4 subsample 2 mismatch');
  const moovAscii = Buffer.from(fileBuf.subarray(ftyp.length, ftyp.length + moov.length)).toString('latin1');
  assert.ok(moovAscii.includes('avc1') && !moovAscii.includes('encv'));
}

// 4. Non-fragmented MP4 using saio + saiz (without senc box) + 5 MB speed benchmark
{
  const key = crypto.randomBytes(16);
  const keyHex = key.toString('hex');
  const plain = crypto.randomBytes(5 * 1024 * 1024);
  const iv = crypto.randomBytes(8);
  const enc = ctrEncryptSubsamples(key, iv, plain, null);

  const ftyp = box('ftyp', Buffer.from('isom\0\0\x02\0isommp41', 'binary'));
  const stsz = fullBox('stsz', 0, 0, u32(0), u32(1), u32(enc.length));
  const stsc = fullBox('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1));
  const saiz = fullBox('saiz', 0, 0, Buffer.from([8]), u32(1));
  const buildMoov = (chunkOffset, auxOffset) => {
    const stco = fullBox('stco', 0, 0, u32(1), u32(chunkOffset));
    const saio = fullBox('saio', 0, 0, u32(1), u32(auxOffset));
    const stbl = box('stbl', buildAudioStsd('mp4a', 8), stsz, stsc, stco, saiz, saio);
    return box('moov', box('trak', buildTkhd(1), box('mdia', box('minf', stbl))));
  };
  const dummyMoov = buildMoov(0, 0);
  const mdatPayloadOffset = ftyp.length + dummyMoov.length + 8;
  const auxOffset = mdatPayloadOffset + enc.length;
  const moov = buildMoov(mdatPayloadOffset, auxOffset);
  const mdat = box('mdat', enc, iv);
  const fileBuf = new Uint8Array(Buffer.concat([ftyp, moov, mdat]));

  const t0 = performance.now();
  const res = Mp4CencDecryptor.decryptInPlace(fileBuf, keyHex);
  const elapsed = performance.now() - t0;
  assert.equal(res.decrypted, true);
  assert.equal(res.sampleCount, 1);
  assert.equal(Buffer.compare(Buffer.from(fileBuf.subarray(mdatPayloadOffset, mdatPayloadOffset + plain.length)), plain), 0);
  console.log(`MP4 CENC 5MB decryptInPlace: ${elapsed.toFixed(1)} ms`);
  assert.ok(elapsed < 1000, `CENC decrypt too slow: ${elapsed} ms`);
}

console.log('mp4-cenc-decryptor-check passed');
