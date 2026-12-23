#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { projectRoot, readEtsModule } from './lib/ets-module-staging.mjs';
import { validatePluginDirectory } from '../tools/plugin-sdk/cli/qyplugin.mjs';

function readProjectFile(rel) {
  const abs = path.join(projectRoot, rel);
  assert.ok(fs.existsSync(abs), `Missing required file: ${rel}`);
  return fs.readFileSync(abs, 'utf8');
}

const stripImportsAndExports = (src) =>
  stripTypeScriptTypes(
    src
      .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '')
      .replace(/^export\s+/gm, ''),
    { mode: 'strip' }
  );

// ==================== 1. Manifest + Capability Guard ====================
const guardCtx = vm.createContext({ console });
vm.runInContext(
  stripImportsAndExports(readEtsModule('spec/PluginManifest.ts')) +
    '\n' +
    stripImportsAndExports(readEtsModule('host/PluginHostPort.ts')) +
    stripImportsAndExports(readEtsModule('host/PluginFileCache.ts')) +
    stripImportsAndExports(readEtsModule('host/PluginNetSessions.ts')) +
    '\n' +
    stripImportsAndExports(readEtsModule('host/PluginCapabilityGuard.ts')) +
    '\nglobalThis.api = { validatePluginManifest, assertPluginCallPermitted, requiresWebParseGate, PluginHostDispatcher };',
  guardCtx
);

const {
  validatePluginManifest,
  assertPluginCallPermitted,
  requiresWebParseGate,
  PluginHostDispatcher
} = guardCtx.api;

const ambientOfflineManifest = validatePluginManifest({
  format: 'qyplugin',
  formatVersion: 1,
  id: 'io.qingye.test.ambient',
  name: '白噪音测试',
  version: '1.0.0',
  runtime: 'html',
  permissions: ['audio.ambient'],
  contributes: {
    tools: [{ id: 'wn', title: '白噪音', panel: 'assets/index.html' }]
  }
});
assert.equal(requiresWebParseGate(ambientOfflineManifest), false, 'offline audio.ambient must not require web-parse gate');

const podcastManifest = validatePluginManifest({
  format: 'qyplugin',
  formatVersion: 1,
  id: 'io.qingye.test.podcast',
  name: '播客测试',
  version: '1.0.0',
  runtime: 'js',
  main: 'src/index.js',
  permissions: ['audio.playback', 'network', 'storage'],
  domains: ['cdn.podcast.example.com'],
  contributes: {
    tools: [{ id: 'pod', title: '播客', panel: 'assets/podcast.html' }]
  }
});
assert.equal(requiresWebParseGate(podcastManifest), false, 'domain-scoped audio.playback must not require web-parse gate');

// Permission & source checks
assertPluginCallPermitted(ambientOfflineManifest, 'audio.ambient.play', {
  id: 'rain',
  assetPath: 'assets/rain.mp3'
}, false);
assert.throws(() => assertPluginCallPermitted(ambientOfflineManifest, 'audio.player.play', {
  tracks: [{ id: 't1', title: 'T', assetPath: 'assets/a.mp3' }]
}, false), /audio\.playback/);
assert.throws(() => assertPluginCallPermitted(ambientOfflineManifest, 'audio.ambient.play', {
  id: 'rain',
  dataPath: 'data/rain.wav'
}, false), /storage/);
assert.throws(() => assertPluginCallPermitted(ambientOfflineManifest, 'audio.ambient.play', {
  id: 'rain',
  url: 'https://cdn.podcast.example.com/rain.mp3'
}, false), /network/);
assert.throws(() => assertPluginCallPermitted(ambientOfflineManifest, 'audio.ambient.play', {
  id: 'rain',
  assetPath: 'assets/index.html'
}, false), /不支持的本地音频格式/);
assert.throws(() => assertPluginCallPermitted(ambientOfflineManifest, 'audio.ambient.play', {
  id: 'rain',
  assetPath: 'src/rain.mp3'
}, false), /assets\//);
assert.throws(() => assertPluginCallPermitted(ambientOfflineManifest, 'audio.ambient.play', {
  id: 'rain',
  assetPath: 'assets/rain.mp3',
  url: 'https://cdn.podcast.example.com/rain.mp3'
}, false), /精确指定一项/);

// Podcast URL whitelist, SSRF, cover & panel checks
assertPluginCallPermitted(podcastManifest, 'audio.player.play', {
  tracks: [{
    id: 'ep1',
    title: '第一期',
    url: 'https://cdn.podcast.example.com/ep1.mp3',
    coverUrl: 'https://cdn.podcast.example.com/cover.jpg'
  }],
  panel: 'assets/podcast.html'
}, false);
assert.throws(() => assertPluginCallPermitted(podcastManifest, 'audio.player.play', {
  tracks: [{ id: 'ep1', title: '第一期', url: 'https://evil.example.net/ep1.mp3' }]
}, false), /白名单/);
assert.throws(() => assertPluginCallPermitted(podcastManifest, 'audio.player.play', {
  tracks: [{ id: 'ep1', title: '第一期', url: 'http://127.0.0.1:8080/ep1.mp3' }]
}, false));
assert.throws(() => assertPluginCallPermitted(podcastManifest, 'audio.player.play', {
  tracks: [{ id: 'ep1', title: '第一期', url: 'https://cdn.podcast.example.com/ep1.mp3' }],
  panel: 'data/evil.html'
}, false), /HTML/);

// Async DNS SSRF + header sanitization in PluginHostDispatcher
{
  let capturedPlaySpec = null;
  let dnsAnswer = ['93.184.216.34'];
  const dispatcher = new PluginHostDispatcher(
    {
      isWebParseEnabled: () => false,
      exists: async (p) => p.endsWith('assets/rain.mp3') || p.endsWith('data/ep1.mp3'),
      resolveHostAddresses: async () => dnsAnswer,
      ambientPlayTrack: async (_pid, _name, spec) => ({
        active: true, paused: false, isOwner: true, ownerPluginId: _pid, ownerPluginName: _name,
        masterVolume: 1, followPrimary: false, timerMinutes: 0, timerRemainingSeconds: 0,
        tracks: [{ id: spec.id, title: spec.title, volume: spec.volume, loop: spec.loop, state: 'playing' }]
      }),
      audioPlayerPlay: async (_pid, spec) => {
        capturedPlaySpec = spec;
        return {
          active: true, isOwner: true, ownerPluginId: _pid, ownerPluginName: spec.pluginName,
          state: 'playing', index: spec.index, trackCount: spec.tracks.length,
          currentTrack: {
            id: spec.tracks[0].id, title: spec.tracks[0].title, artist: spec.tracks[0].artist,
            album: spec.tracks[0].album, description: spec.tracks[0].description, durationMs: 0
          },
          positionMs: 0, durationMs: 0, speed: spec.speed, autoNext: spec.autoNext,
          timerMinutes: 0, timerRemainingSeconds: 0, error: ''
        };
      }
    },
    () => ({}),
    async () => {}
  );

  // Header hygiene
  await dispatcher.dispatch(
    podcastManifest,
    '/plugins/podcast',
    'audio.player.play',
    JSON.stringify({
      tracks: [{
        id: 'ep1',
        title: 'Episode 1',
        url: 'https://cdn.podcast.example.com/ep1.mp3',
        headers: {
          Referer: 'https://podcast.example.com/',
          Host: 'spoofed.internal',
          'Proxy-Authorization': 'Basic xxx'
        }
      }]
    })
  );
  assert.ok(capturedPlaySpec, 'audioPlayerPlay should be invoked');
  assert.deepEqual(
    JSON.parse(JSON.stringify(capturedPlaySpec.tracks[0].source.headers)),
    { Referer: 'https://podcast.example.com/' }
  );

  // DNS rebinding / private IP resolution must be blocked
  dnsAnswer = ['10.0.0.8'];
  const dnsBlockedManifest = validatePluginManifest({
    format: 'qyplugin',
    formatVersion: 1,
    id: 'io.qingye.test.podcast2',
    name: '播客DNS测试',
    version: '1.0.0',
    runtime: 'js',
    main: 'src/index.js',
    permissions: ['audio.playback', 'network'],
    domains: ['rebind.example.com'],
    contributes: { tools: [{ id: 'p', title: 'P', panel: 'assets/p.html' }] }
  });
  await assert.rejects(
    dispatcher.dispatch(
      dnsBlockedManifest,
      '/plugins/podcast2',
      'audio.player.play',
      JSON.stringify({
        tracks: [{ id: 'ep1', title: 'E1', url: 'https://rebind.example.com/a.mp3' }]
      })
    ),
    /局域网|本机/
  );
}

// ==================== 2. Native Services: Ambient + Primary + Single AVSession Handoff ====================
const storageMap = new Map();
const createdPlayers = [];
const avPlayerStateViolations = [];
const avSessions = [];
const activeAvSessions = new Set();
const permits = new Set();
const hintListeners = new Set();
const outputLostListeners = new Set();
const audioSessionOwners = new Set();
let deferPrepareDelayMs = 0;
let autoCompleteOnPlay = false;
const PREPARED_LIKE_STATES = new Set(['prepared', 'playing', 'paused', 'completed']);

function createMockAvPlayer() {
  const callbacks = new Map();
  const reportStateViolation = (op, state, message) => {
    const errMsg = `5400102 Operate Not Permit: ${message} (op=${op}, state=${state})`;
    avPlayerStateViolations.push(errMsg);
    const errFn = callbacks.get('error');
    if (errFn) errFn(new Error(errMsg));
  };
  const p = {
    state: 'idle',
    _loop: false,
    volume: 1,
    speed: 1,
    duration: 180000,
    _audioRendererInfo: null,
    _audioInterruptMode: -1,
    playedOnce: false,
    audioInterruptModeSetState: '',
    audioInterruptModeSetBeforeFirstPlay: false,
    _fdSrc: null,
    _mediaSource: null,
    get loop() {
      return this._loop;
    },
    set loop(val) {
      if (!PREPARED_LIKE_STATES.has(this.state)) {
        reportStateViolation('loop', this.state, 'current state is not prepared/playing/paused/completed');
        return;
      }
      this._loop = Boolean(val);
    },
    get audioRendererInfo() {
      return this._audioRendererInfo;
    },
    set audioRendererInfo(val) {
      if (this.state !== 'initialized') {
        reportStateViolation('audioRendererInfo', this.state, 'current state is not initialized');
        return;
      }
      this._audioRendererInfo = val;
    },
    get audioInterruptMode() {
      return this._audioInterruptMode;
    },
    set audioInterruptMode(val) {
      if (!PREPARED_LIKE_STATES.has(this.state)) {
        reportStateViolation(
          'audioInterruptMode',
          this.state,
          'current state is not prepared/playing/paused/completed, unsupport audio interrupt operation'
        );
        return;
      }
      this._audioInterruptMode = val;
      this.audioInterruptModeSetState = this.state;
      if (!this.playedOnce && this.state === 'prepared') {
        this.audioInterruptModeSetBeforeFirstPlay = true;
      }
    },
    set fdSrc(val) {
      this._fdSrc = val;
      this.state = 'initialized';
      const fn = callbacks.get('stateChange');
      if (fn) fn('initialized');
    },
    async setMediaSource(src) {
      if (String(src.url).includes('broken')) throw new Error('network unreachable');
      this._mediaSource = src;
      this.state = 'initialized';
      const fn = callbacks.get('stateChange');
      if (fn) fn('initialized');
    },
    async prepare() {
      const delay = deferPrepareDelayMs;
      if (delay > 0) {
        setTimeout(() => {
          if (this.state !== 'initialized') return;
          this.state = 'prepared';
          const fn = callbacks.get('stateChange');
          if (fn) fn('prepared');
        }, delay);
        return;
      }
      this.state = 'prepared';
      const fn = callbacks.get('stateChange');
      if (fn) fn('prepared');
    },
    async play() {
      if (!PREPARED_LIKE_STATES.has(this.state)) {
        reportStateViolation('play', this.state, 'Play operation only supports prepared/paused/completed');
        throw new Error(`5400102 Play operation invalid in state=${this.state}`);
      }
      this.playedOnce = true;
      this.state = 'playing';
      const fn = callbacks.get('stateChange');
      if (fn) fn('playing');
      if (autoCompleteOnPlay) {
        setTimeout(() => {
          if (this.state !== 'playing') return;
          this.state = 'completed';
          const doneFn = callbacks.get('stateChange');
          if (doneFn) doneFn('completed');
        }, 5);
      }
    },
    async pause() {
      this.state = 'paused';
      const fn = callbacks.get('stateChange');
      if (fn) fn('paused');
    },
    async stop() {
      this.state = 'stopped';
    },
    async reset() {
      this.state = 'idle';
      this.playedOnce = false;
      this._audioRendererInfo = null;
      this._audioInterruptMode = -1;
      this.audioInterruptModeSetState = '';
      this.audioInterruptModeSetBeforeFirstPlay = false;
    },
    async release() {
      this.state = 'released';
    },
    setVolume(v) {
      if (!PREPARED_LIKE_STATES.has(this.state)) {
        reportStateViolation('setVolume', this.state, 'current state is not prepared/playing/paused/completed');
        return;
      }
      this.volume = v;
    },
    setPlaybackRate(s) {
      if (!PREPARED_LIKE_STATES.has(this.state)) {
        reportStateViolation('setPlaybackRate', this.state, 'current state is not prepared/playing/paused/completed');
        return;
      }
      this.speed = s;
    },
    seek(pos) {
      const done = callbacks.get('seekDone');
      if (done) done();
      const tu = callbacks.get('timeUpdate');
      if (tu) tu(pos);
    },
    on(event, fn) {
      callbacks.set(event, fn);
    },
    off(event) {
      callbacks.delete(event);
    },
    emit(event, payload) {
      const fn = callbacks.get(event);
      if (fn) fn(payload);
    }
  };
  createdPlayers.push(p);
  return p;
}

const runtimeSandbox = vm.createContext({
  console: { info() {}, warn() {}, error() {} },
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  AppStorage: {
    setOrCreate(k, v) { storageMap.set(k, v); },
    get(k) { return storageMap.get(k); }
  },
  readStatsTracker: { setTtsActive() {} },
  PlaybackLoudnessGain: { AUDIO: 'audio', TTS: 'tts', trackAvPlayer() {}, untrackAvPlayer() {} },
  MediaCencCache: { async prepareFile(u) { return u; } },
  PluginPlaybackReporter: Object.fromEntries(['finish', 'onPlayerPlay', 'onState', 'onPosition', 'onError', 'onSeek', 'onReposition']
    .map((name) => [name, () => {}])),
  audio: {
    StreamUsage: {
      STREAM_USAGE_MUSIC: 1,
      STREAM_USAGE_AUDIOBOOK: 14,
      STREAM_USAGE_MOVIE: 10
    },
    ContentType: { CONTENT_TYPE_SPEECH: 1 },
    InterruptMode: { SHARE_MODE: 0, INDEPENDENT_MODE: 1 },
    InterruptHint: {
      INTERRUPT_HINT_PAUSE: 2,
      INTERRUPT_HINT_STOP: 3,
      INTERRUPT_HINT_RESUME: 1,
      INTERRUPT_HINT_DUCK: 4,
      INTERRUPT_HINT_UNDUCK: 5
    },
    InterruptForceType: { INTERRUPT_FORCE: 0, INTERRUPT_SHARE: 1 }
  },
  media: {
    SeekMode: { SEEK_CLOSEST: 2 },
    PlaybackSpeed: {
      SPEED_FORWARD_0_75_X: 0,
      SPEED_FORWARD_1_00_X: 1,
      SPEED_FORWARD_1_25_X: 2,
      SPEED_FORWARD_2_00_X: 4
    },
    async createAVPlayer() { return createMockAvPlayer(); },
    createMediaSourceWithUrl(url, headers) { return { url, headers }; }
  },
  avSession: {
    PlaybackState: {
      PLAYBACK_STATE_PLAY: 2,
      PLAYBACK_STATE_PAUSE: 3,
      PLAYBACK_STATE_STOP: 4,
      PLAYBACK_STATE_BUFFERING: 6
    },
    LoopMode: { LOOP_MODE_SEQUENCE: 0 },
    async createAVSession(_ctx, tag, type) {
      // 模拟 HarmonyOS 单 Ability 只能有一个 AVSession 的硬约束！
      if (activeAvSessions.size > 0) {
        throw new Error('session is existed');
      }
      const sess = {
        tag,
        type,
        destroyed: false,
        metadata: null,
        playbackState: null,
        handlers: new Map(),
        on(evt, fn) { this.handlers.set(evt, fn); },
        off(evt) { this.handlers.delete(evt); },
        async setLaunchAbility() {},
        async setAVMetadata(m) { this.metadata = m; },
        async setAVPlaybackState(s) { this.playbackState = s; },
        async activate() {},
        async deactivate() {},
        async destroy() {
          this.destroyed = true;
          activeAvSessions.delete(this);
        }
      };
      activeAvSessions.add(sess);
      avSessions.push(sess);
      return sess;
    }
  },
  createLaunchAgent: async (_ctx, code) => ({ code }),
  BackgroundPermit: {
    async acquire(_ctx, owner, mode) {
      permits.add(`${owner}:${mode}`);
      return true;
    },
    async release(owner) {
      for (const item of Array.from(permits)) {
        if (item.startsWith(`${owner}:`)) permits.delete(item);
      }
    },
    satisfies(owner) {
      return Array.from(permits).some((item) => item.startsWith(`${owner}:`));
    },
    debugState() { return Array.from(permits).join(','); }
  },
  TtsAudioSession: {
    async acquire(owner) { audioSessionOwners.add(owner); },
    release(owner) { audioSessionOwners.delete(owner); },
    addHintListener(fn) { hintListeners.add(fn); },
    removeHintListener(fn) { hintListeners.delete(fn); },
    addOutputLostListener(fn) { outputLostListeners.add(fn); },
    removeOutputLostListener(fn) { outputLostListeners.delete(fn); },
    outputLostRecently() { return false; },
    async waitForOtherAudioToEnd() { return false; }
  },
  fs: {
    OpenMode: { READ_ONLY: 0 },
    openSync(p) {
      if (String(p).includes('missing')) throw new Error('No such file or directory');
      return { fd: 42, path: p };
    },
    statSync() { return { size: 4096 }; },
    closeSync() {}
  },
  fileIo: {
    OpenMode: { READ_ONLY: 0, CREATE: 1, TRUNC: 2, WRITE_ONLY: 4 },
    accessSync: () => true,
    mkdirSync() {},
    async open() { return { fd: 99 }; },
    async write() {},
    async close() {}
  },
  image: {
    createImageSource() {
      return {
        async createPixelMap() { return { async release() {} }; },
        async release() {}
      };
    }
  }
});

for (const rel of [
  'entry/src/main/ets/utils/PlaybackSpeed.ts',
  'entry/src/main/ets/utils/ReaderTtsFloatingSession.ets',
  'entry/src/main/ets/utils/RemoteAudioPlayback.ets',
  'entry/src/main/ets/utils/TtsAvAudioPlayer.ets',
  'entry/src/main/ets/utils/PluginAmbientAudioService.ets',
  'entry/src/main/ets/utils/PluginAudioSession.ets'
]) {
  vm.runInContext(stripImportsAndExports(readProjectFile(rel)), runtimeSandbox);
}
vm.runInContext(
  'globalThis.rt = { ReaderTtsFloatingSession, RemoteAudioPlayback, TtsAvAudioPlayer, PluginAmbientAudioService, PluginAudioSession };',
  runtimeSandbox
);

const {
  ReaderTtsFloatingSession,
  RemoteAudioPlayback,
  TtsAvAudioPlayer,
  PluginAmbientAudioService,
  PluginAudioSession
} = runtimeSandbox.rt;

const fakeUiContext = { cacheDir: '/cache', abilityInfo: { bundleName: 'io.qingye.modular' } };
const ambientEvents = [];
const playerEvents = [];
let openedPluginTarget = null;

const ambient = PluginAmbientAudioService.get();
ambient.install(
  () => fakeUiContext,
  (pid, st) => ambientEvents.push({ pid, st })
);

const player = PluginAudioSession.get();
player.install(
  () => fakeUiContext,
  (pid, st) => playerEvents.push({ pid, st }),
  async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
  (pluginId, panel, tabId, title) => {
    openedPluginTarget = { pluginId, panel, tabId, title };
  }
);

const flush = async () => {
  for (let i = 0; i < 15; i++) await Promise.resolve();
};

// 2a. Start 4 concurrent ambient tracks, verify SHARE_MODE + loop + 5th track rejected
for (let i = 1; i <= 4; i++) {
  await ambient.playTrack('io.qingye.sample.whitenoise', '白噪音', {
    id: `t${i}`,
    title: `音轨${i}`,
    source: { kind: 'file', location: `/plugins/wn/data/t${i}.wav` },
    volume: 0.5,
    loop: true
  });
}
await flush();
assert.equal(ambient.getState('io.qingye.sample.whitenoise').tracks.length, 4);
assert.equal(storageMap.get('pluginAmbientActive'), true);
assert.equal(permits.has('plugin-ambient:audioPlayback'), true);
assert.equal(activeAvSessions.size, 1, 'Standalone ambient must acquire fallback AVSession for lock-screen playback');
assert.equal(Array.from(activeAvSessions)[0].tag, 'LegadoPluginAmbient');
assert.equal(createdPlayers.every((p) => p.audioInterruptMode === 0 && p.loop === true), true);

await assert.rejects(
  ambient.playTrack('io.qingye.sample.whitenoise', '白噪音', {
    id: 't5',
    title: '超出限制',
    source: { kind: 'file', location: '/plugins/wn/data/t5.wav' },
    volume: 0.5,
    loop: true
  }),
  /最多支持 4 条轨道/
);

// Master volume scaling
await ambient.setMasterVolume('io.qingye.sample.whitenoise', 0.5);
assert.equal(createdPlayers[0].volume, 0.25);

// 2b. Start primary Podcast player while ambient is running -> single AVSession handoff, NO collision, ambient keeps playing!
const playState = await player.play('io.qingye.sample.podcast', {
  pluginName: '示例播客',
  showTitle: '夜读电台',
  panel: 'assets/podcast.html',
  tabId: 'podcast_tab',
  index: 0,
  positionMs: 0,
  speed: 1.25,
  autoNext: true,
  tracks: [
    {
      id: 'ep1',
      title: '第一期：雨夜书声',
      artist: '主播甲',
      album: '夜读电台',
      description: 'Shownotes 1',
      durationMs: 180000,
      source: { kind: 'url', location: 'https://cdn.podcast.example.com/ep1.mp3' }
    },
    {
      id: 'ep2',
      title: '第二期：秋日漫谈',
      artist: '主播甲',
      album: '夜读电台',
      description: 'Shownotes 2',
      durationMs: 240000,
      source: { kind: 'url', location: 'https://cdn.podcast.example.com/ep2.mp3' }
    }
  ]
});
await flush();
assert.equal(playState.active, true);
assert.equal(playState.isOwner, true);
assert.equal(playState.state, 'playing');
assert.equal(storageMap.get('globalTtsMode'), 'plugin_audio');
assert.equal(storageMap.get('globalTtsBookUrl'), '', 'Plugin audio must not pollute bookshelf reading stats');
assert.equal(ReaderTtsFloatingSession.hasPluginTarget(), true);
ReaderTtsFloatingSession.openPlugin();
assert.deepEqual(openedPluginTarget, {
  pluginId: 'io.qingye.sample.podcast',
  panel: 'assets/podcast.html',
  tabId: 'podcast_tab',
  title: '夜读电台'
});
assert.equal(activeAvSessions.size, 1, 'Exactly one AVSession must be active after handoff');
assert.equal(Array.from(activeAvSessions)[0].tag, 'LegadoPluginAudio');
assert.equal(ambient.getState('io.qingye.sample.whitenoise').paused, false, 'Ambient keeps playing alongside podcast');

// 2c. followPrimary sync: pausing podcast pauses ambient, resuming resumes ambient
await ambient.setFollowPrimary('io.qingye.sample.whitenoise', true);
await player.pause('io.qingye.sample.podcast');
await flush();
assert.equal(ambient.getState('io.qingye.sample.whitenoise').paused, true, 'Ambient auto-pauses with primary');

await player.resume('io.qingye.sample.podcast');
await flush();
assert.equal(ambient.getState('io.qingye.sample.whitenoise').paused, false, 'Ambient auto-resumes with primary');

// 2d. Podcast queue operations & ownership isolation
const nonOwnerStop = await player.stop('io.other.plugin');
assert.equal(nonOwnerStop.active, true);
assert.equal(nonOwnerStop.isOwner, false, 'Other plugin must not stop owner podcast');

const nextState = await player.next('io.qingye.sample.podcast');
assert.equal(nextState.index, 1);
assert.equal(nextState.currentTrack.id, 'ep2');

const speedState = await player.setSpeed('io.qingye.sample.podcast', 1.5);
assert.equal(speedState.speed, 1.5);

// 2e. Turn off followPrimary, stop podcast -> ambient re-acquires fallback AVSession!
await ambient.setFollowPrimary('io.qingye.sample.whitenoise', false);

// 2d-2. 加载失败的一集自动跳过：本地缺失文件不限次数，网络地址连续失败最多跳 3 集
{
  const PID = 'io.qingye.sample.podcast';
  const fileTrack = (id) => ({
    id, title: id, artist: '', album: '', description: '', durationMs: 0,
    source: { kind: 'file', location: `/plugins/podcast/data/${id}.mp3` }
  });
  const urlTrack = (id) => ({
    id, title: id, artist: '', album: '', description: '', durationMs: 0,
    source: { kind: 'url', location: `https://cdn.podcast.example.com/${id}.mp3` }
  });

  await player.setQueue(PID, ['ok0', 'missing1', 'missing2', 'ok3'].map(fileTrack), 0);
  await player.jumpTo(PID, 0);
  let st = await player.next(PID);
  assert.equal(st.index, 3, 'next must skip consecutive missing local files');
  assert.equal(st.state, 'playing');
  assert.ok(playerEvents.some((e) => e.st.state === 'error' && e.st.index === 1),
    'plugin must be told which track failed before it is skipped');

  st = await player.previous(PID);
  assert.equal(st.index, 0, 'previous must skip missing files backwards');
  assert.equal(st.state, 'playing');

  await player.setQueue(PID, ['ok0', 'missing1'].map(fileTrack), 0);
  st = await player.jumpTo(PID, 1);
  assert.equal(st.index, 1, 'last track failure has nowhere to skip to');
  assert.equal(st.state, 'error');

  const urlQueue = ['broken0', 'broken1', 'broken2', 'broken3', 'broken4', 'broken5', 'ok6'].map(urlTrack);
  await player.setQueue(PID, urlQueue, 0);
  st = await player.jumpTo(PID, 0);
  assert.equal(st.index, 3, 'url failures stop after 3 consecutive skips');
  assert.equal(st.state, 'error');

  st = await player.resume(PID);
  assert.equal(st.index, 3, 'retrying a failed track must not skip it');
  assert.equal(st.state, 'error');

  st = await player.next(PID);
  assert.equal(st.index, 6, 'manual next resets the url failure budget');
  assert.equal(st.state, 'playing');
}

await player.stop('io.qingye.sample.podcast');
await flush();
assert.equal(player.getState('io.qingye.sample.podcast').active, false);
assert.equal(permits.has('plugin-audio:audioPlayback'), false);
assert.equal(permits.has('plugin-ambient:audioPlayback'), true);
assert.equal(activeAvSessions.size, 1, 'Ambient must reclaim fallback AVSession when primary stops');
assert.equal(Array.from(activeAvSessions)[0].tag, 'LegadoPluginAmbient');

// 2f. External interruption & headphone unplug on ambient
for (const fn of hintListeners) fn(2); // PAUSE
await flush();
assert.equal(ambient.getState('io.qingye.sample.whitenoise').paused, true);
for (const fn of hintListeners) fn(1); // RESUME
await flush();
assert.equal(ambient.getState('io.qingye.sample.whitenoise').paused, false);
for (const fn of outputLostListeners) fn();
await flush();
assert.equal(ambient.getState('io.qingye.sample.whitenoise').paused, true, 'Headphone unplug pauses ambient');

// 2g. Plugin disable/uninstall cleanup
await ambient.stopIfOwnedBy('io.qingye.sample.whitenoise');
await flush();
assert.equal(ambient.getState('io.qingye.sample.whitenoise').active, false);
assert.equal(storageMap.get('pluginAmbientActive'), false);
assert.equal(permits.size, 0, 'All BackgroundPermits must be released when audio stops');
assert.equal(activeAvSessions.size, 0, 'All AVSessions must be destroyed when audio stops');

// 2h. AVPlayer state-machine ordering (5400102 regression guard across all 3 host players)
{
  assert.deepEqual(
    avPlayerStateViolations,
    [],
    `No AVPlayer state-machine violation allowed: ${avPlayerStateViolations.join('; ')}`
  );
  const playedPlayers = createdPlayers.filter((p) => p.playedOnce);
  assert.ok(playedPlayers.length > 0, 'Expected at least one AVPlayer to have played');
  for (const p of playedPlayers) {
    assert.ok(p.audioRendererInfo !== null, 'audioRendererInfo must be configured in initialized state');
    assert.equal(p.audioInterruptMode, 0, 'audioInterruptMode must be SHARE_MODE');
    assert.equal(
      p.audioInterruptModeSetBeforeFirstPlay,
      true,
      'audioInterruptMode must be configured in prepared state before first play()'
    );
  }

  // Delayed prepare() race: prepare() resolves while player is still initialized, then transitions to prepared.
  deferPrepareDelayMs = 20;
  try {
    // (1) RemoteAudioPlayback
    const beforeRemote = createdPlayers.length;
    await RemoteAudioPlayback.get().play(
      'book://race',
      0,
      'https://cdn.podcast.example.com/race.mp3',
      {},
      0,
      1.25
    );
    const remoteMock = createdPlayers[beforeRemote];
    assert.equal(remoteMock.audioInterruptMode, 0);
    assert.equal(remoteMock.audioInterruptModeSetBeforeFirstPlay, true);
    await RemoteAudioPlayback.get().stop();

    // (2) PluginAmbientAudioService: also verify setVolume/setMasterVolume/sameSource playTrack during loading
    const beforeAmbient = createdPlayers.length;
    const loadingPromise = ambient.playTrack('io.qingye.sample.whitenoise', '白噪音', {
      id: 'race_rain',
      title: '异步缓冲雨声',
      source: { kind: 'url', location: 'https://cdn.podcast.example.com/rain.mp3' },
      volume: 0.4,
      loop: true
    });
    await flush();
    // While still initialized/loading, adjusting volume/loop must not call AVPlayer APIs out of state.
    await ambient.setVolume('io.qingye.sample.whitenoise', 'race_rain', 0.8);
    await ambient.setMasterVolume('io.qingye.sample.whitenoise', 0.5);
    await ambient.playTrack('io.qingye.sample.whitenoise', '白噪音', {
      id: 'race_rain',
      title: '异步缓冲雨声',
      source: { kind: 'url', location: 'https://cdn.podcast.example.com/rain.mp3' },
      volume: 0.8,
      loop: false
    });
    await loadingPromise;
    const ambientMock = createdPlayers[beforeAmbient];
    assert.equal(ambientMock.audioInterruptMode, 0);
    assert.equal(ambientMock.audioInterruptModeSetBeforeFirstPlay, true);
    assert.equal(ambientMock.loop, false, 'Updated loop value must take effect once prepared');
    assert.equal(ambientMock.volume, 0.4, 'Updated track * master volume must take effect once prepared');
    await ambient.stopIfOwnedBy('io.qingye.sample.whitenoise');
    await flush();

    // (3) TtsAvAudioPlayer: first play + resident player reuse after reset()
    autoCompleteOnPlay = true;
    const ttsPlayer = new TtsAvAudioPlayer();
    const beforeTts = createdPlayers.length;
    let chunk1Duration = 0;
    let chunk1InterruptModeOk = false;
    await ttsPlayer.play('/tmp/tts-chunk-1.mp3', 1.25, (d) => {
      chunk1Duration = d;
      const mock = createdPlayers[beforeTts];
      chunk1InterruptModeOk = Boolean(
        mock && mock.audioInterruptMode === 0 && mock.audioInterruptModeSetBeforeFirstPlay
      );
    });
    assert.equal(createdPlayers.length, beforeTts + 1);
    assert.ok(chunk1Duration > 0, 'TtsAvAudioPlayer chunk 1 must report duration');
    assert.equal(chunk1InterruptModeOk, true, 'TtsAvAudioPlayer chunk 1 must set SHARE_MODE in prepared before play()');

    // Second chunk reuses the resident AVPlayer after reset() -> idle -> initialized -> prepared
    let chunk2Duration = 0;
    let chunk2InterruptModeOk = false;
    await ttsPlayer.play('/tmp/tts-chunk-2.mp3', 1.0, (d) => {
      chunk2Duration = d;
      const mock = createdPlayers[beforeTts];
      chunk2InterruptModeOk = Boolean(
        mock && mock.audioInterruptMode === 0 && mock.audioInterruptModeSetBeforeFirstPlay
      );
    });
    assert.equal(createdPlayers.length, beforeTts + 1, 'TtsAvAudioPlayer should reuse resident AVPlayer');
    assert.ok(chunk2Duration > 0, 'TtsAvAudioPlayer chunk 2 must report duration');
    assert.equal(chunk2InterruptModeOk, true, 'TtsAvAudioPlayer chunk 2 must set SHARE_MODE in prepared before play()');
    ttsPlayer.release();
    await flush();
  } finally {
    deferPrepareDelayMs = 0;
    autoCompleteOnPlay = false;
  }

  assert.deepEqual(
    avPlayerStateViolations,
    [],
    `Delayed prepare / TTS reuse triggered AVPlayer state-machine violation: ${avPlayerStateViolations.join('; ')}`
  );
}

// ==================== 2c. 懒解析队列、音量与定时渐弱 ====================
{
  const PID = 'io.qingye.sample.album';
  const { PluginAudioResolveError } = vm.runInContext('({ PluginAudioResolveError })', runtimeSandbox);
  const plain = (value) => JSON.parse(JSON.stringify(value));
  const requests = [];
  let answer = async (request) => ({ source: { kind: 'url', location: `https://cdn.example.com/${request.trackId}.mp3` }, durationMs: 61000 });
  player.install(() => fakeUiContext, (pid, st) => playerEvents.push({ pid, st }), async () => new Uint8Array(), null, null,
    async (pluginId, handler, request) => {
      requests.push({ pluginId, handler, ...plain(request) });
      return answer(request);
    });
  const lazyTrack = (n) => ({ id: `e${n}`, title: `第 ${n} 集`, artist: '', album: '', description: '', durationMs: 0,
    source: { kind: 'url', location: '' }, lazy: { handler: 'resolveTrack', payload: { n } } });
  const spec = (tracks, extra = {}) => ({ pluginName: '长专辑', showTitle: '长专辑', panel: '', tabId: '', index: 0,
    positionMs: 0, speed: 1, autoNext: true, tracks, ...extra });
  const tracks = Array.from({ length: 988 }, (_, i) => lazyTrack(i + 1));

  let state = await player.play(PID, spec(tracks, { index: 2, positionMs: 5000 }));
  await flush();
  assert.equal(state.state, 'playing');
  assert.equal(state.trackCount, 988, '原生播放页看得到整张专辑');
  assert.equal(state.index, 2);
  assert.deepEqual(requests, [{ pluginId: PID, handler: 'resolveTrack', trackId: 'e3', index: 2, title: '第 3 集',
    payload: { n: 3 }, reason: 'play', positionMs: 5000 }], '起播只向插件要当前这一集');
  assert.equal(createdPlayers.at(-1)._mediaSource.url, 'https://cdn.example.com/e3.mp3');

  await player.next(PID);
  assert.equal(requests.at(-1).reason, 'next');
  assert.equal(requests.at(-1).trackId, 'e4');
  await player.previous(PID);
  assert.equal(requests.length, 2, '没过期的地址直接用，不重复要');
  createdPlayers.at(-1).state = 'completed';
  player.onPlaybackCompleted();
  await flush(); await flush();
  assert.equal(player.getState(PID).index, 3, '播完自动到下一集');

  // 要地址时上一集停声；暂停就丢掉结果，继续播放时重新要。
  let release;
  answer = () => new Promise((resolve) => { release = () => resolve({ source: { kind: 'url', location: 'https://cdn.example.com/slow.mp3' } }); });
  const jumping = player.jumpTo(PID, 10);
  await flush();
  assert.equal(createdPlayers.at(-1).state, 'paused', '等地址时上一集不再出声');
  assert.equal(player.getState(PID).state, 'loading');
  const made = createdPlayers.length;
  player.onPositionChanged(99999, 100000);
  assert.equal(player.getState(PID).positionMs, 0, '上一集的进度不会记到这一集');
  await player.pause(PID);
  assert.equal(player.getState(PID).state, 'paused');
  release();
  await jumping;
  await flush();
  assert.equal(createdPlayers.length, made, '暂停之后到的地址不会突然响起');
  answer = async (request) => ({ source: { kind: 'url', location: `https://cdn.example.com/${request.trackId}-b.mp3` }, expiresAt: Date.now() + 60000 });
  await player.resume(PID);
  assert.equal(player.getState(PID).state, 'playing');
  assert.equal(createdPlayers.at(-1)._mediaSource.url, 'https://cdn.example.com/e11-b.mp3');

  // 连续切集只认最后一次。
  const gates = [];
  answer = (request) => new Promise((resolve) => gates.push(() => resolve({ source: { kind: 'url', location: `https://cdn.example.com/${request.trackId}-c.mp3` } })));
  const first = player.jumpTo(PID, 20);
  await flush();
  const second = player.jumpTo(PID, 21);
  await flush();
  gates[1](); gates[0]();
  await Promise.all([first, second]);
  await flush();
  assert.equal(createdPlayers.at(-1)._mediaSource.url, 'https://cdn.example.com/e22-c.mp3');
  assert.equal(player.getState(PID).index, 21);

  // 之前要到的地址提前失效：自动重新要一次再播。
  const cachedTracks = [lazyTrack(1), lazyTrack(2)];
  cachedTracks[0].source = { kind: 'url', location: 'https://cdn.example.com/broken-old.mp3' };
  requests.length = 0;
  answer = async () => ({ source: { kind: 'url', location: 'https://cdn.example.com/fresh.mp3' } });
  state = await player.play(PID, spec(cachedTracks));
  assert.equal(state.state, 'playing');
  assert.deepEqual(requests.map((r) => r.reason), ['expired']);
  // 过了有效期的地址不再拿去试。
  cachedTracks[1].source = { kind: 'url', location: 'https://cdn.example.com/old.mp3' };
  cachedTracks[1].expiresAt = Date.now() - 1000;
  await player.next(PID);
  assert.equal(requests.length, 2);
  assert.equal(createdPlayers.at(-1)._mediaSource.url, 'https://cdn.example.com/fresh.mp3');

  // 插件说明原因：默认跳下一集，skip: false 停在这一集；重试时重新要。
  playerEvents.length = 0;
  answer = async (request) => {
    if (request.trackId === 'e1') throw new PluginAudioResolveError('这一集需要购买', 'paid', true);
    return { source: { kind: 'url', location: 'https://cdn.example.com/ok.mp3' } };
  };
  state = await player.play(PID, spec([lazyTrack(1), lazyTrack(2)]));
  assert.equal(state.index, 1);
  assert.equal(state.state, 'playing');
  assert.equal(state.errorCode, '');
  assert.ok(playerEvents.some(({ st }) => st.state === 'error' && st.index === 0 && st.errorCode === 'paid' && /购买/.test(st.error)));
  let loggedIn = false;
  answer = async () => {
    if (!loggedIn) throw new PluginAudioResolveError('请先登录', 'login_required', false);
    return { source: { kind: 'url', location: 'https://cdn.example.com/login-ok.mp3' } };
  };
  state = await player.play(PID, spec([lazyTrack(1), lazyTrack(2)]));
  assert.equal(state.state, 'error');
  assert.equal(state.index, 0, '登录失效时停在这一集');
  assert.equal(state.errorCode, 'login_required');
  loggedIn = true;
  state = await player.resume(PID);
  assert.equal(state.state, 'playing');
  assert.equal(requests.at(-1).reason, 'retry');

  // 插件主动换地址：停在错误上时从原位置接着播。
  answer = async () => { throw new PluginAudioResolveError('没有地址', '', false); };
  await player.play(PID, spec([lazyTrack(5)], { positionMs: 7000 }));
  assert.equal(player.getState(PID).state, 'error');
  state = await player.updateTrackSource(PID, 0, { source: { kind: 'url', location: 'https://cdn.example.com/pushed.mp3' } });
  assert.equal(state.state, 'playing');
  assert.equal(createdPlayers.at(-1)._mediaSource.url, 'https://cdn.example.com/pushed.mp3');
  assert.equal((await player.updateTrackSource('other.plugin', 0, { source: { kind: 'url', location: 'x' } })).isOwner, false);

  // 换队列时正在播的那一集不用再要地址。
  requests.length = 0;
  await player.setQueue(PID, [lazyTrack(4), lazyTrack(5), lazyTrack(6)]);
  assert.equal(player.getState(PID).index, 1);
  await player.jumpTo(PID, 1);
  assert.equal(requests.length, 0);

  // 音量：主音频自己的音量，切集后仍在；停止后还原。
  state = await player.setVolume(PID, 0.5);
  assert.equal(state.volume, 0.5);
  assert.equal(createdPlayers.at(-1).volume, 0.5);
  answer = async () => ({ source: { kind: 'url', location: 'https://cdn.example.com/n.mp3' } });
  await player.next(PID);
  assert.equal(createdPlayers.at(-1).volume, 0.5, '下一集沿用同样的音量');

  // 定时渐弱：剩余时间越少越轻，延长定时后恢复，停住之后音量还原。
  const playback = RemoteAudioPlayback.get();
  state = await player.setTimer(PID, 1, 30);
  assert.equal(state.timerFadeOutSeconds, 30);
  assert.equal(createdPlayers.at(-1).volume, 0.5);
  playback.sleepEndAt = Date.now() + 15000;
  playback.updateSleepFade();
  assert.ok(Math.abs(createdPlayers.at(-1).volume - 0.25) < 0.01, `渐弱到一半: ${createdPlayers.at(-1).volume}`);
  playback.extendSleepTimer(5);
  playback.updateSleepFade();
  assert.equal(createdPlayers.at(-1).volume, 0.5);
  playback.sleepEndAt = Date.now() - 1;
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(createdPlayers.at(-1).state, 'paused', '到点停下');
  assert.equal(createdPlayers.at(-1).volume, 0.5, '停住后音量还原，下次播放不是静音');

  // 上一集还在缓冲时切到要取地址的一集：半途的播放器作废；定时到点时也不会再开始播。
  deferPrepareDelayMs = 60;
  const direct = { ...lazyTrack(30), lazy: undefined, source: { kind: 'url', location: 'https://cdn.example.com/direct.mp3' } };
  let late;
  answer = () => new Promise((resolve) => { late = () => resolve({ source: { kind: 'url', location: 'https://cdn.example.com/late.mp3' } }); });
  const buffering = player.play(PID, spec([direct, lazyTrack(31)]));
  await flush();
  const pendingPlayer = createdPlayers.at(-1);
  const switching = player.next(PID);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.notEqual(pendingPlayer.state, 'playing', '半途的上一集不会随后响起');
  deferPrepareDelayMs = 0;
  await player.setTimer(PID, 1);
  playback.sleepEndAt = Date.now() - 1;
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const beforeLate = createdPlayers.length;
  late();
  await Promise.all([buffering, switching]);
  await flush();
  assert.equal(createdPlayers.length, beforeLate, '定时到点后要到的地址不再播放');
  assert.equal(player.getState(PID).state, 'paused');

  await player.stop(PID);
  assert.equal(player.getState(PID).volume, 1);
  assert.equal(playback.baseVolume, 1, '还给听书时音量已还原');
  assert.equal(avPlayerStateViolations.length, 0, avPlayerStateViolations.join('\n'));

  // 能力守卫：长队列只能是懒解析曲目。
  const lazySpec = (n) => ({ id: `e${n}`, title: `${n}`, lazySource: { handler: 'resolveTrack', payload: { n } } });
  const allow = (manifest, tracksMeta) => assertPluginCallPermitted(manifest, 'audio.player.play', { tracks: tracksMeta }, false);
  allow(podcastManifest, Array.from({ length: 4984 }, (_, i) => lazySpec(i)));
  assert.throws(() => allow(podcastManifest, Array.from({ length: 5001 }, (_, i) => lazySpec(i))), /最多允许 5000/);
  assert.throws(() => allow(podcastManifest, Array.from({ length: 201 }, (_, i) =>
    ({ title: `${i}`, url: 'https://cdn.podcast.example.com/a.mp3' }))), /lazySource/);
  assert.throws(() => allow(podcastManifest, [{ title: 'x', lazySource: { handler: 'a b' } }]), /函数名/);
  assert.throws(() => allow(podcastManifest, [{ title: 'x', lazySource: { handler: 'f', payload: { x: 'y'.repeat(3000) } } }]), /2048/);
  assert.throws(() => allow({ ...podcastManifest, runtime: 'html' }, [lazySpec(1)]), /后台脚本/);

  const calls = [];
  const dispatcher = new PluginHostDispatcher({
    isWebParseEnabled: () => false,
    exists: async (p) => p.endsWith('data/ok.mp3'),
    resolveHostAddresses: async () => ['93.184.216.34'],
    audioPlayerSetTimer: async (...args) => { calls.push(args); return {}; },
    audioPlayerSetVolume: async (...args) => { calls.push(args); return {}; },
    audioPlayerUpdateTrackSource: async (...args) => { calls.push(plain(args)); return {}; }
  }, () => ({}), async () => {});
  const send = (method, meta) => dispatcher.dispatch(podcastManifest, '/plugins/podcast', method, JSON.stringify(meta));
  await send('audio.player.setTimer', { minutes: 15, fadeOutSeconds: 90 });
  await send('audio.player.setTimer', { minutes: 1, fadeOutSeconds: 600 });
  await send('audio.player.setVolume', { volume: 3 });
  await send('audio.player.updateTrackSource', { index: 4, url: 'https://cdn.podcast.example.com/n.mp3', expiresAt: 1800000000 });
  assert.deepEqual(calls, [
    ['io.qingye.test.podcast', 15, 90],
    ['io.qingye.test.podcast', 1, 60],
    ['io.qingye.test.podcast', 1],
    ['io.qingye.test.podcast', 4, { source: { kind: 'url', location: 'https://cdn.podcast.example.com/n.mp3' }, expiresAt: 1800000000000 }]
  ]);
  await assert.rejects(send('audio.player.updateTrackSource', { index: 0, url: 'https://evil.example.net/n.mp3' }), /白名单/);
  await assert.rejects(send('audio.player.updateTrackSource', { index: 0, dataPath: 'data/none.mp3' }), /不存在/);
  assert.equal((await dispatcher.resolveAudioTrackSource(podcastManifest, '/plugins/podcast', { dataPath: 'data/ok.mp3', durationMs: 5 }, 'x')).durationMs, 5);
}

// ==================== 3. Cross-layer wiring & sample plugin validation ====================
const webViewSrc = readProjectFile('entry/src/main/ets/components/plugin/PluginSandboxWebView.ets');
assert.ok(webViewSrc.includes("invoke('audio.ambient.play'"), 'WebView bridge missing audio.ambient.play');
assert.ok(webViewSrc.includes("invoke('audio.player.play'"), 'WebView bridge missing audio.player.play');
assert.ok(webViewSrc.includes("msg.type === 'audio.ambient.state'"), 'WebView bridge missing ambient event hook');
assert.ok(webViewSrc.includes("msg.type === 'audio.player.state'"), 'WebView bridge missing player event hook');

const qjsSrc = readProjectFile('pluginengine/src/main/cpp/qjs_guest.cpp');
assert.ok(qjsSrc.includes("call('audio.ambient.play'"), 'QuickJS prelude missing audio.ambient');
assert.ok(qjsSrc.includes("call('audio.player.play'"), 'QuickJS prelude missing audio.player');

const pySrc = readProjectFile('pluginengine/src/main/cpp/py_guest.cpp');
assert.ok(pySrc.includes("_raw_call('audio.ambient.play'"), 'PocketPy prelude missing audio.ambient');
assert.ok(pySrc.includes("_raw_call('audio.player.play'"), 'PocketPy prelude missing audio.player');
const pyExportMatch = /for\s*\(\s*const char\*\s*attrName\s*:\s*\{([\s\S]*?)\}\s*\)/.exec(pySrc);
assert.ok(pyExportMatch && pyExportMatch[1].includes('"audio"'), 'PocketPy qyMod export list missing "audio"');

for (const sampleName of ['sample-html-whitenoise', 'sample-js-podcast', 'sample-js-reading-bgm']) {
  const sampleDir = path.join(projectRoot, 'tools/plugin-sdk/examples', sampleName);
  const sampleRes = validatePluginDirectory(sampleDir);
  assert.equal(sampleRes.valid, true, `${sampleName} invalid: ${sampleRes.errors.join('; ')}`);
  const runtimeParsed = validatePluginManifest(sampleRes.manifest);
  assert.equal(runtimeParsed.id, sampleRes.manifest.id);
}

// 3b. Functional check for sample-js-podcast (RSS parser + demo audio + playback orchestration)
{
  const podcastRssMod = await import(
    'file://' + path.join(projectRoot, 'tools/plugin-sdk/examples/sample-js-podcast/src/rss.js').replace(/\\/g, '/')
  );
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
    <channel>
      <title><![CDATA[示例播客 &amp; 书房]]></title>
      <itunes:author>轻页主播</itunes:author>
      <itunes:image href="https://cdn.example.com/show.jpg"/>
      <description>&lt;p&gt;一档关于阅读的播客&lt;/p&gt;</description>
      <item>
        <title>第一期：从纸书到听书</title>
        <guid>ep-001</guid>
        <pubDate>Mon, 16 Nov 2026 08:00:00 GMT</pubDate>
        <itunes:duration>01:02:05</itunes:duration>
        <description><![CDATA[<p>第一段</p><p>第二段</p>]]></description>
        <enclosure url="https://cdn.example.com/ep1.mp3" type="audio/mpeg" length="123456"/>
      </item>
    </channel>
  </rss>`;
  const parsedFeed = podcastRssMod.parsePodcastRss(sampleXml, 'https://feeds.example.com/rss.xml', 20);
  assert.equal(parsedFeed.title, '示例播客 & 书房');
  assert.equal(parsedFeed.author, '轻页主播');
  assert.equal(parsedFeed.coverUrl, 'https://cdn.example.com/show.jpg');
  assert.equal(parsedFeed.episodes.length, 1);
  assert.equal(parsedFeed.episodes[0].durationMs, (3600 + 120 + 5) * 1000);
  assert.equal(parsedFeed.episodes[0].url, 'https://cdn.example.com/ep1.mp3');
  assert.equal(podcastRssMod.parseDurationMs('45:30'), 2730000);
  assert.equal(podcastRssMod.parseDurationMs('180'), 180000);

  const podcastDemoMod = await import(
    'file://' + path.join(projectRoot, 'tools/plugin-sdk/examples/sample-js-podcast/src/demo_audio.js').replace(/\\/g, '/')
  );
  const wav = podcastDemoMod.synthesizeDemoWav(podcastDemoMod.DEMO_EPISODES[0]);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...wav.slice(8, 12)), 'WAVE');
  assert.ok(wav.byteLength > 100000);

  // Run sample-js-podcast src/index.js against mock qingye host
  const kvStore = new Map();
  const fsFiles = new Map();
  let lastPlayerCall = null;
  const prevQingye = globalThis.qingye;
  globalThis.qingye = {
    config: { get: () => ({ defaultSpeed: '1.25', skipSeconds: 15, autoResumeProgress: true, maxEpisodesPerFeed: 50 }) },
    kv: {
      get: (k, fb) => (kvStore.has(k) ? kvStore.get(k) : fb),
      set: (k, v) => { kvStore.set(k, v); return true; }
    },
    fs: {
      stat: (p) => ({ exists: fsFiles.has(p), isDirectory: false, size: fsFiles.has(p) ? fsFiles.get(p).byteLength : 0, mtimeMs: 0 }),
      writeBytes: (p, b) => { fsFiles.set(p, b); return true; }
    },
    http: {
      get: (url) => ({ status: 200, headers: {}, text: sampleXml, finalUrl: url })
    },
    audio: {
      player: {
        getState: () => ({ active: Boolean(lastPlayerCall), isOwner: Boolean(lastPlayerCall), speed: lastPlayerCall ? lastPlayerCall.speed : 1 }),
        play: (spec) => { lastPlayerCall = spec; return { active: true, isOwner: true, state: 'playing', index: spec.index, trackCount: spec.tracks.length, speed: spec.speed }; },
        stop: () => { lastPlayerCall = null; return { active: false, isOwner: false, state: 'idle' }; }
      }
    },
    log: { info() {}, warn() {}, error() {} }
  };
  try {
    const podcastMod = await import(
      'file://' + path.join(projectRoot, 'tools/plugin-sdk/examples/sample-js-podcast/src/index.js').replace(/\\/g, '/')
    );
    const boot = podcastMod.getInitialState();
    assert.equal(boot.feeds.length, 1);
    assert.equal(boot.feeds[0].episodes.length, 3);

    podcastMod.saveEpisodeProgress({ episodeId: 'demo_ep_01', positionMs: 8500, durationMs: 24000 });
    const playRes = podcastMod.playEpisode({ feedId: boot.feeds[0].id, episodeId: 'demo_ep_01' });
    assert.equal(playRes.playerState.state, 'playing');
    assert.equal(lastPlayerCall.panel, 'assets/index.html');
    assert.equal(lastPlayerCall.tabId, 'podcast_tab');
    assert.equal(lastPlayerCall.positionMs, 8500, 'Should auto-resume saved episode progress');
    assert.equal(lastPlayerCall.speed, 1.25);
    assert.equal(fsFiles.size, 3, 'Should materialize all 3 offline demo WAV tracks');

    const subRes = podcastMod.subscribeFeed({ url: 'https://feeds.example.com/rss.xml' });
    assert.equal(subRes.feeds.length, 2);
    assert.equal(subRes.feed.title, '示例播客 & 书房');
    const rmRes = podcastMod.removeFeed({ feedId: subRes.feed.id });
    assert.equal(rmRes.feeds.length, 1);
  } finally {
    globalThis.qingye = prevQingye;
  }
}

// 3c. Functional check for sample-js-reading-bgm (offline scenes, 4-track cap, bookOpen/bookClose binding)
{
  const bgmManifest = validatePluginManifest(
    JSON.parse(readProjectFile('tools/plugin-sdk/examples/sample-js-reading-bgm/manifest.json'))
  );
  assert.equal(requiresWebParseGate(bgmManifest), false, 'Offline reading BGM plugin must not require web-parse gate');

  const kvStore = new Map();
  const fsFiles = new Map();
  const activeTracks = new Map();
  let followPrimary = false;
  let masterVol = 1;
  const prevQingye = globalThis.qingye;
  const snap = () => ({
    active: activeTracks.size > 0,
    paused: false,
    isOwner: activeTracks.size > 0,
    masterVolume: masterVol,
    followPrimary,
    timerMinutes: 0,
    timerRemainingSeconds: 0,
    tracks: Array.from(activeTracks.values())
  });
  globalThis.qingye = {
    config: {
      get: () => ({
        defaultFollowPrimary: true,
        voiceSafeMasterVolume: 42,
        autoApplyBookScene: true,
        autoStopOnBookClose: true
      })
    },
    kv: {
      get: (k, fb) => (kvStore.has(k) ? kvStore.get(k) : fb),
      set: (k, v) => { kvStore.set(k, v); return true; }
    },
    fs: {
      stat: (p) => ({ exists: fsFiles.has(p), isDirectory: false, size: fsFiles.has(p) ? fsFiles.get(p).byteLength : 0, mtimeMs: 0 }),
      writeBytes: (p, b) => { fsFiles.set(p, b); return true; }
    },
    reader: {
      getBookContext: () => ({
        bookUrl: 'local://demo-book',
        name: '雨夜书话',
        author: '测试作者',
        origin: 'local',
        chapterIndex: 0,
        chapterTitle: '第一章'
      })
    },
    audio: {
      ambient: {
        getState: () => snap(),
        setFollowPrimary: (en) => { followPrimary = Boolean(en); return snap(); },
        setMasterVolume: (v) => { masterVol = Number(v); return snap(); },
        play: (spec) => {
          assert.ok(activeTracks.has(spec.id) || activeTracks.size < 4, 'Must never exceed 4 ambient tracks');
          activeTracks.set(spec.id, { id: spec.id, title: spec.title, volume: spec.volume, loop: spec.loop, state: 'playing' });
          return snap();
        },
        stop: (id) => {
          if (id) activeTracks.delete(id);
          else activeTracks.clear();
          return snap();
        }
      }
    },
    log: { info() {}, warn() {}, error() {} }
  };
  try {
    const bgmMod = await import(
      'file://' + path.join(projectRoot, 'tools/plugin-sdk/examples/sample-js-reading-bgm/src/index.js').replace(/\\/g, '/')
    );
    const boot = bgmMod.getInitialState();
    assert.equal(boot.layers.length, 6);
    assert.equal(boot.scenes.length, 5);

    const applied = bgmMod.applyScene({ sceneId: 'zen_temple' });
    assert.equal(applied.ambientState.tracks.length, 3);
    assert.equal(applied.ambientState.followPrimary, true);
    assert.ok(fsFiles.size >= 3);

    const saved = bgmMod.saveCustomScene({ name: '我的禅意书房' });
    assert.equal(saved.scenes.length, 6);

    const bound = bgmMod.bindSceneToBook({ sceneId: 'study_rain' });
    assert.equal(bound.boundSceneId, 'study_rain');

    // Stop, then trigger bookOpen -> should auto-apply study_rain; then bookClose -> should auto-stop!
    bgmMod.stopAllBgmAction();
    assert.equal(activeTracks.size, 0);

    const openRes = bgmMod.onReaderEvent({ event: 'bookOpen', bookUrl: 'local://demo-book' });
    assert.equal(openRes.handled, true);
    assert.equal(openRes.sceneId, 'study_rain');
    assert.equal(activeTracks.size, 2);

    const closeRes = bgmMod.onReaderEvent({ event: 'bookClose', bookUrl: 'local://demo-book' });
    assert.equal(closeRes.handled, true);
    assert.equal(closeRes.stopped, true);
    assert.equal(activeTracks.size, 0);
  } finally {
    globalThis.qingye = prevQingye;
  }
}

console.log('plugin-audio-check passed');
