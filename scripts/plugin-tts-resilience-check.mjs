#!/usr/bin/env node
// Run with: node --experimental-strip-types scripts/plugin-tts-resilience-check.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { projectRoot } from './lib/ets-module-staging.mjs';

function readProjectFile(rel) {
  const abs = path.join(projectRoot, rel);
  assert.ok(fs.existsSync(abs), `Missing required file: ${rel}`);
  return fs.readFileSync(abs, 'utf8');
}

const compile = (src) =>
  stripTypeScriptTypes(
    src.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '').replace(/^export /gm, ''),
    { mode: 'strip' }
  );

// Build 16-bit PCM WAV buffers (mono, stereo, streaming 0xFFFFFFFF/0 data size, non-PCM format=3).
function makeWav({
  sampleRate = 24000,
  channels = 1,
  audioFormat = 1,
  bitsPerSample = 16,
  samples = [1000, -1000, 2000, -2000],
  dataChunkSizeOverride = null,
  extraChunk = false
}) {
  const pcmBytes = samples.length * 2;
  const extraBytes = extraChunk ? 12 : 0; // 'LIST' + size(4) + 4 bytes payload
  const total = 12 + 24 + extraBytes + 8 + pcmBytes;
  const buf = new ArrayBuffer(total);
  const view = new DataView(buf);
  const writeStr = (off, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, total - 8, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, audioFormat, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * (bitsPerSample / 8), true);
  view.setUint16(32, channels * (bitsPerSample / 8), true);
  view.setUint16(34, bitsPerSample, true);
  let off = 36;
  if (extraChunk) {
    writeStr(off, 'LIST');
    view.setUint32(off + 4, 4, true);
    writeStr(off + 8, 'INFO');
    off += 12;
  }
  writeStr(off, 'data');
  view.setUint32(off + 4, dataChunkSizeOverride === null ? pcmBytes : dataChunkSizeOverride, true);
  off += 8;
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(off + i * 2, samples[i], true);
  }
  return new Uint8Array(buf);
}

// 1. PluginTtsBridge WAV decoding & MP3 file fallback
{
  const writtenFiles = new Map();
  let mockPluginResponse = null;
  const bridgeCtx = vm.createContext({
    console,
    Date,
    Math,
    encodeURIComponent,
    decodeURIComponent,
    AppStorage: { get: (k) => (k === 'appCacheDir' ? '/mock_cache' : '') },
    fs: {
      OpenMode: { CREATE: 1, TRUNC: 2, WRITE_ONLY: 4 },
      accessSync: () => true,
      mkdirSync: () => {},
      openSync: (p) => ({ fd: p }),
      writeSync: (fd, ab) => { writtenFiles.set(fd, new Uint8Array(ab)); },
      closeSync: () => {},
      open: async (p) => ({ fd: p }),
      write: async (fd, ab) => { writtenFiles.set(fd, new Uint8Array(ab)); return ab.byteLength; },
      close: async () => {},
      listFileSync: () => Array.from(writtenFiles.keys()).map((k) => k.split('/').pop()),
      statSync: () => ({ mtime: Date.now() }),
      unlinkSync: (p) => { writtenFiles.delete(p); }
    },
    HttpTTS: class HttpTTS {},
    HttpTtsAudio: class HttpTtsAudio {
      pcm = new ArrayBuffer(0);
      sampleRate = 16000;
      filePath = '';
      contentType = '';
      speed = 1;
      playerSpeed = false;
    },
    TtsCustomVoices: {},
    PLUGIN_TTS_CPU_TIMEOUT_MS: 6000,
    PLUGIN_TTS_WALL_TIMEOUT_MS: 45000,
    PluginTtsVoiceCache: { voicesOf: (bound) => bound.contribution.voices },
    PluginRegistry: {
      getInstance: () => ({
        getTtsProviders: () => [{
          plugin: { manifest: { id: 'com.test.soundbridge', name: '声桥' } },
          contribution: {
            id: 'sb',
            name: '声桥',
            handler: 'synthesize',
            outputFormat: 'wav',
            sampleRate: 24000,
            voices: [{ id: 'v1', name: '测试音色', lang: 'zh-CN' }]
          }
        }],
        invokePlugin: async () => mockPluginResponse
      })
    }
  });
  vm.runInContext(
    compile(readProjectFile('entry/src/main/ets/core/plugin/PluginTtsBridge.ets')) +
    '\nglobalThis.api = { PluginTtsBridge, tryParsePluginWavPcm };',
    bridgeCtx
  );
  const { PluginTtsBridge, tryParsePluginWavPcm } = bridgeCtx.api;

  // Mono WAV with LIST chunk
  const monoWav = makeWav({ sampleRate: 24000, channels: 1, samples: [120, -340, 560], extraChunk: true });
  const parsedMono = tryParsePluginWavPcm(monoWav);
  assert.ok(parsedMono, 'mono 16bit PCM WAV should unpack directly to PCM');
  assert.equal(parsedMono.sampleRate, 24000);
  assert.equal(parsedMono.pcm.byteLength, 6);

  // Stereo WAV downmixes to mono
  const stereoWav = makeWav({ sampleRate: 16000, channels: 2, samples: [1000, 3000, -2000, 0] });
  const parsedStereo = tryParsePluginWavPcm(stereoWav);
  assert.ok(parsedStereo, 'stereo 16bit PCM WAV should downmix to mono PCM');
  assert.equal(parsedStereo.sampleRate, 16000);
  assert.equal(parsedStereo.pcm.byteLength, 4);
  const stereoView = new DataView(parsedStereo.pcm);
  assert.equal(stereoView.getInt16(0, true), 2000);
  assert.equal(stereoView.getInt16(2, true), -1000);

  // Streaming WAV with 0xFFFFFFFF and 0 data chunk sizes
  const streamMax = tryParsePluginWavPcm(makeWav({ samples: [11, 22], dataChunkSizeOverride: 0xFFFFFFFF }));
  assert.equal(streamMax?.pcm.byteLength, 4);
  const streamZero = tryParsePluginWavPcm(makeWav({ samples: [33, 44, 55], dataChunkSizeOverride: 0 }));
  assert.equal(streamZero?.pcm.byteLength, 6);

  // Non-PCM WAV returns null
  assert.equal(tryParsePluginWavPcm(makeWav({ audioFormat: 3 })), null);

  // PluginTtsBridge.synthesize returns PCM (no disk file) for 16bit WAV
  mockPluginResponse = { data: { outputFormat: 'wav' }, bytes: monoWav };
  const wavOut = await PluginTtsBridge.synthesize({ url: 'plugin-tts://com.test.soundbridge/v1' }, '测试', 1.2);
  assert.equal(wavOut.filePath, '', '16bit WAV from plugin should play via PCM stream, not AVPlayer temp file');
  assert.equal(wavOut.pcm.byteLength, 6);
  assert.equal(wavOut.sampleRate, 24000);
  assert.equal(writtenFiles.size, 0);

  // PluginTtsBridge.synthesize falls back to temp file for MP3
  mockPluginResponse = { data: { outputFormat: 'mp3' }, bytes: new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00]) };
  const mp3Out = await PluginTtsBridge.synthesize({ url: 'plugin-tts://com.test.soundbridge/v1' }, '测试', 1);
  assert.ok(mp3Out.filePath.includes('/plugin_tts/ptts_') && mp3Out.filePath.endsWith('.mp3'));
  assert.equal(writtenFiles.size, 1);
}

// 2. HttpTtsReader plugin retry, non-retryable short-circuit, gapFill stop & temp file cleanup
{
  const httpSource = readProjectFile('entry/src/main/ets/utils/HttpTtsReader.ets');
  let synthCalls = 0;
  let synthBehavior = null;
  const deletedFiles = [];
  const audioEvents = [];
  const httpCtx = vm.createContext({
    console,
    Date,
    Math,
    setTimeout,
    clearTimeout,
    RegExp,
    router: { pushUrl: async () => {} },
    util: { TextEncoder, TextDecoder },
    http: {
      RequestMethod: { GET: 'GET', POST: 'POST', PUT: 'PUT', DELETE: 'DELETE', HEAD: 'HEAD' },
      HttpDataType: { ARRAY_BUFFER: 1 },
      createHttp: () => ({ destroy() {} })
    },
    fs: {
      accessSync: () => true,
      unlinkSync: (p) => { deletedFiles.push(p); },
      mkdirSync: () => {},
      openSync: () => ({ fd: 1 }),
      writeSync: () => {},
      closeSync: () => {},
      listFileSync: () => [],
      statSync: () => ({ mtime: 0 })
    },
    HttpTTS: class HttpTTS {},
    JsRuntime: class JsRuntime {},
    sleepMs: async () => {},
    AppCookies: { getCookie: () => '', setCookies: () => {}, saveAsync: () => {} },
    HdsFeedback: { showToast: () => {} },
    PcmTimeStretch: { stretch16BitMono: (pcm) => pcm, stretch16BitMonoAsync: async (pcm) => pcm },
    TtsPcmAudioPlayer: class FakePcmPlayer {
      static speedSupported() { return true; }
      async keepOutputRunning() { audioEvents.push('keepOutputRunning'); }
      startGapFill(ms) { audioEvents.push(`startGapFill:${ms ?? 'default'}`); }
      stopGapFill() { audioEvents.push('stopGapFill'); }
      setSpeed() {}
      async write() { audioEvents.push('pcmWrite'); }
      async drain() {}
      async pause() {}
      async resume() {}
      isPaused() { return false; }
      stop() {}
      release() {}
      debugState() { return ''; }
    },
    TtsAvAudioPlayer: class FakeAvPlayer {
      async play(filePath) { audioEvents.push(`avPlay:${filePath}`); }
      setLiveSpeed() {}
      async pause() {}
      async resume() {}
      isPaused() { return false; }
      stop() {}
      release() {}
      debugState() { return ''; }
    },
    PluginTtsBridge: {
      isPluginVoice: (v) => Boolean(v && v.url && v.url.startsWith('plugin-tts://')),
      synthesize: async (voice, text, speed) => {
        synthCalls++;
        return await synthBehavior(voice, text, speed, synthCalls);
      }
    },
    AppStorage: { get: () => '/mock_cache', setOrCreate: () => {} }
  });
  vm.runInContext(
    compile(httpSource) + '\nglobalThis.api = { HttpTtsReader, HttpTtsAudio };',
    httpCtx
  );
  const { HttpTtsReader, HttpTtsAudio } = httpCtx.api;
  const httpReader = new HttpTtsReader();
  const pluginVoice = { id: -1, name: '声桥测试', url: 'plugin-tts://com.test.soundbridge/v1', concurrentRate: '' };

  // Retries transient network timeout and succeeds on 3rd attempt
  synthCalls = 0;
  synthBehavior = async (_v, _t, _s, n) => {
    if (n < 3) throw new Error('请求超时 (2300028)');
    const a = new HttpTtsAudio();
    a.pcm = new ArrayBuffer(16);
    a.sampleRate = 24000;
    return a;
  };
  const recovered = await httpReader.synthesize(pluginVoice, '熄屏重试测试', 1.25);
  assert.equal(synthCalls, 3, 'plugin TTS should retry transient failures');
  assert.equal(recovered.pcm.byteLength, 16);
  assert.equal(recovered.playerSpeed, true);

  // Short-circuits non-retryable permission error without retrying
  synthCalls = 0;
  synthBehavior = async () => { throw new Error('禁止访问局域网或本机回环地址 "127.0.0.1"（需声明 network.lan 权限）'); };
  await assert.rejects(() => httpReader.synthesize(pluginVoice, '权限错误', 1), /network\.lan/);
  assert.equal(synthCalls, 1, 'non-retryable plugin errors must not retry');

  // Playing a plugin MP3 file stops gap fill before AVPlayer starts and cleans up the one-shot temp file afterwards
  synthCalls = 0;
  deletedFiles.length = 0;
  audioEvents.length = 0;
  synthBehavior = async () => {
    const a = new HttpTtsAudio();
    a.filePath = '/mock_cache/plugin_tts/ptts_12345.mp3';
    a.contentType = 'audio/mpeg';
    return a;
  };
  const mp3Audio = await httpReader.synthesize(pluginVoice, 'MP3 清理测试', 1);
  await httpReader.writeAudio(mp3Audio);
  assert.deepEqual(audioEvents, [
    'keepOutputRunning',
    'stopGapFill',
    'avPlay:/mock_cache/plugin_tts/ptts_12345.mp3'
  ]);
  assert.deepEqual(deletedFiles, ['/mock_cache/plugin_tts/ptts_12345.mp3'], 'played plugin temp file must be removed');
}

// 3. SystemTtsReader.awaitCustomAudioJob arms gap fill only when synthesis actually stalls (>250ms)
{
  const sysSource = readProjectFile('entry/src/main/ets/utils/SystemTtsReader.ets');
  const awaitStart = sysSource.indexOf('  private async awaitCustomAudioJob(');
  assert.ok(awaitStart >= 0, 'SystemTtsReader.awaitCustomAudioJob must exist');
  const awaitMethod = sysSource.slice(awaitStart, sysSource.indexOf('\n  }', awaitStart) + 4);
  const gapCalls = [];
  let stopGapCalls = 0;
  const sysCtx = vm.createContext({ setTimeout, clearTimeout, HttpTtsReader: { SYNTHESIS_GAP_FILL_MAX_MS: 60000 }, gapCalls, onStop: () => { stopGapCalls++; } });
  const SysStub = vm.runInContext(
    stripTypeScriptTypes(`class SystemTtsReader {
      static readonly SYNTHESIS_WAIT_GAP_FILL_DELAY_MS: number = 25;
      static readonly SYNTHESIS_WAIT_GAP_FILL_MAX_MS: number = 60000;
      readGeneration: number = 1;
      active: boolean = true;
      paused: boolean = false;
      httpReader = {
        startGapFill: (ms?: number) => { gapCalls.push(ms); },
        stopGapFill: () => { onStop(); }
      };
      ${awaitMethod}
    }; SystemTtsReader`),
    sysCtx
  );
  const sysStub = new SysStub();
  // Fast/prefetched job must NOT trigger gap fill
  await sysStub.awaitCustomAudioJob(1, { promise: Promise.resolve({ audio: {} }) });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(gapCalls.length, 0, 'prefetched job must not inject silence');
  // Slow synthesis job (> delay) MUST arm gap fill with 60s budget
  await sysStub.awaitCustomAudioJob(1, {
    promise: new Promise((r) => setTimeout(() => r({ audio: {} }), 60))
  });
  assert.deepEqual(gapCalls, [60000], 'slow synthesis wait must start gap fill');
  // A stale generation returning after a chapter/sentence switch MUST NOT stop the new round's gap fill
  stopGapCalls = 0;
  sysStub.readGeneration = 2;
  sysStub.active = true;
  await sysStub.awaitCustomAudioJob(1, { promise: Promise.resolve({ audio: {} }) });
  assert.equal(stopGapCalls, 0, 'stale generation must not stop gap fill owned by newer generation');
  // Stopping the same generation MUST clean up gap fill
  sysStub.active = false;
  await sysStub.awaitCustomAudioJob(2, { promise: Promise.resolve({ audio: {} }) });
  assert.equal(stopGapCalls, 1, 'stopping active generation must stop gap fill');
  // Neither playCustomQueue nor playLocalQueue may call stopGapFill on a stale-generation early return
  assert.ok(
    !/await this\.awaitCustomAudioJob\(generation, job\);\s*if \(this\.readGeneration !== generation \|\| !this\.active\)\s*\{\s*this\.httpReader\.stopGapFill\(\);/.test(sysSource),
    'playCustomQueue/playLocalQueue must not stop gap fill when exiting on a stale generation'
  );
}

console.log('plugin-tts-resilience-check passed');
