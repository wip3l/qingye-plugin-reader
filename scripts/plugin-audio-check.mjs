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
const avSessions = [];
const activeAvSessions = new Set();
const permits = new Set();
const hintListeners = new Set();
const outputLostListeners = new Set();
const audioSessionOwners = new Set();

function createMockAvPlayer() {
  const callbacks = new Map();
  const p = {
    state: 'idle',
    loop: false,
    volume: 1,
    speed: 1,
    duration: 180000,
    audioRendererInfo: null,
    audioInterruptMode: -1,
    _fdSrc: null,
    _mediaSource: null,
    set fdSrc(val) {
      this._fdSrc = val;
      this.state = 'initialized';
    },
    async setMediaSource(src) {
      this._mediaSource = src;
      this.state = 'initialized';
    },
    async prepare() {
      this.state = 'prepared';
    },
    async play() {
      this.state = 'playing';
      const fn = callbacks.get('stateChange');
      if (fn) fn('playing');
    },
    async pause() {
      this.state = 'paused';
      const fn = callbacks.get('stateChange');
      if (fn) fn('paused');
    },
    async stop() {
      this.state = 'stopped';
    },
    async release() {
      this.state = 'released';
    },
    setVolume(v) {
      this.volume = v;
    },
    setPlaybackRate(s) {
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
  PlaybackLoudnessGain: { AUDIO: 'audio', trackAvPlayer() {}, untrackAvPlayer() {} },
  MediaCencCache: { async prepareFile(u) { return u; } },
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
    async waitForOtherAudioToEnd() { return false; }
  },
  fs: {
    OpenMode: { READ_ONLY: 0 },
    openSync(p) { return { fd: 42, path: p }; },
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
  'entry/src/main/ets/utils/PluginAmbientAudioService.ets',
  'entry/src/main/ets/utils/PluginAudioSession.ets'
]) {
  vm.runInContext(stripImportsAndExports(readProjectFile(rel)), runtimeSandbox);
}
vm.runInContext(
  'globalThis.rt = { ReaderTtsFloatingSession, RemoteAudioPlayback, PluginAmbientAudioService, PluginAudioSession };',
  runtimeSandbox
);

const {
  ReaderTtsFloatingSession,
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

const sampleDir = path.join(projectRoot, 'tools/plugin-sdk/examples/sample-html-whitenoise');
const sampleRes = validatePluginDirectory(sampleDir);
assert.equal(sampleRes.valid, true, `sample-html-whitenoise invalid: ${sampleRes.errors.join('; ')}`);

console.log('plugin-audio-check passed');
