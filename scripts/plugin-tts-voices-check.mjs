#!/usr/bin/env node
// 插件朗读：运行时列音色与本机缓存、合成入参与时限、朗读事件、念一段文字（qingye.speech）。
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const compile = (source) => stripTypeScriptTypes(source
  .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '')
  .replace(/^export /gm, ''), { mode: 'strip' });
const plain = (value) => JSON.parse(JSON.stringify(value));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const storage = new Map();
const saved = new Map();
const calls = [];
let reply = async () => ({ data: [] });
let providers = [];
let registryListener = () => {};
const logs = [];
const registry = {
  getTtsProviders: () => providers,
  invokePlugin: async (id, handler, payload, options) => {
    calls.push({ id, handler, payload: plain(payload), options: plain(options) });
    return reply(handler, payload);
  },
  subscribe: (fn) => { registryListener = fn; return () => {}; },
  isInitialized: () => true,
  getPlugin: (id) => providers.some((item) => item.plugin.manifest.id === id) ? { enabled: true } : undefined,
  appendLog: (id, level, message) => logs.push(message)
};
const store = {
  getAll: async () => Object.fromEntries(saved),
  put: async (key, value) => { saved.set(key, value); },
  delete: async (key) => { saved.delete(key); },
  flush: async () => {}
};
const context = vm.createContext({
  console, setTimeout, clearTimeout, encodeURIComponent, decodeURIComponent,
  $r: (name) => name,
  AppStorage: { get: (key) => storage.get(key), setOrCreate: (key, value) => { storage.set(key, value); } },
  PluginRegistry: { getInstance: () => registry },
  preferences: { getPreferences: async () => store },
  HttpTTS: class { enabled = true; url = ''; name = ''; id = 0; },
  HttpTtsAudio: class {},
  TtsVoiceAvailability: {
    DEFAULT_KEY: 'default', isEnabled: () => true, systemKey: (id, online, lang) => id === 0 ? 'default' : `${id}|${online}|${lang}`
  },
  fs: {}
});
for (const name of ['Uint8Array', 'ArrayBuffer', 'Error', 'Map', 'Set', 'Promise']) context[name] = globalThis[name];

// 朗读引擎、悬浮会话与离线音色换成假的，只看会话怎么用它们。
const readers = [];
context.SystemTtsReader = class {
  constructor() { this.log = []; readers.push(this); }
  async start(text, options) { this.options = options; this.log.push(['start', text]); }
  stop() { this.log.push(['stop']); }
  shutdown() { this.log.push(['shutdown']); }
  static async listAvailableVoices() { return context.systemVoices; }
};
const floating = { log: [], hooks: [], primary: null };
context.ReaderTtsFloatingSession = {
  registerBeforePrimaryStart: (hook) => floating.hooks.push(hook),
  subscribePrimaryState: (fn) => { floating.primary = fn; },
  suspendForOtherAudio: async () => { floating.log.push('suspend'); },
  resumeAfterOtherAudio: () => { floating.log.push('resume'); }
};
context.LocalTtsModels = { selectableModels: () => [], memberAllowed: () => true };
context.LocalTtsSelection = { current: () => undefined };
const events = [];
context.PluginReaderEventBridge = {
  deliver: (event, book, index, title, count, extra) => events.push([event, book.bookUrl, index, plain(extra('io.voice'))])
};

vm.runInContext(['spec/PluginManifest.ts', 'host/PluginHostPort.ts', 'host/PluginFileCache.ts', 'host/PluginNetSessions.ts',
  'host/PluginCapabilityGuard.ts', 'utils/TtsVoiceModels.ets', 'utils/TtsVoiceCatalog.ets',
  'core/plugin/PluginTtsVoiceCache.ets', 'core/plugin/PluginTtsBridge.ets', 'core/plugin/PluginTtsEvents.ets',
  'core/plugin/PluginSpeechSession.ets'].map((file) => compile(readEtsModule(file))).join('\n') +
  `;globalThis.api = { validatePluginManifest, normalizePluginTtsVoices, normalizeSpeechRequest, PluginHostDispatcher,
    assertPluginCallPermitted, TtsCustomVoices, TtsVoiceOption, PluginTtsVoiceCache, PluginTtsBridge, PluginTtsEvents,
    PluginSpeechSession };`, context);
const { validatePluginManifest, normalizePluginTtsVoices, normalizeSpeechRequest, PluginHostDispatcher, assertPluginCallPermitted,
  TtsCustomVoices, TtsVoiceOption, PluginTtsVoiceCache, PluginTtsBridge, PluginTtsEvents, PluginSpeechSession } = context.api;

const manifestOf = (tts, permissions = ['tts', 'speech', 'bookshelf.read'], readerEvents = undefined) => validatePluginManifest({
  format: 'qyplugin', formatVersion: 1, id: 'io.voice', name: '有声剧', version: '1.0.0', runtime: 'js', main: 'index.js', permissions,
  contributes: { tts: { id: 't', name: '有声剧', outputFormat: 'mp3', handler: 'synth', ...tts }, readerEvents }
});

{
  // 清单：有 voicesHandler 时不必写 voices；时限收到范围内；长 id 保留，过长的整条不要。
  const tts = manifestOf({ voicesHandler: 'list', wallTimeoutMs: 999999, cpuTimeoutMs: 10 }).contributes.tts;
  assert.deepEqual([tts.voices.length, tts.voicesHandler, tts.wallTimeoutMs, tts.cpuTimeoutMs], [0, 'list', 180000, 1000]);
  assert.throws(() => manifestOf({}), /voicesHandler/);
  const fixed = manifestOf({ voices: [{ id: 'a', name: '甲' }] }).contributes.tts;
  assert.deepEqual([fixed.wallTimeoutMs, fixed.voicesHandler, fixed.voices[0].lang], [undefined, undefined, 'zh-CN']);
  const long = 'x'.repeat(512);
  const voices = plain(normalizePluginTtsVoices([{ id: long, name: '长', gender: 'female', group: 'G', description: 'D', disabled: true },
    { id: `${long}y`, name: '过长' }, { id: long, name: '重复' }, { id: 'n' }, null, { id: 'b', name: '乙', gender: 'robot', disabled: 1 }]));
  assert.deepEqual(voices, [{ id: long, name: '长', lang: 'zh-CN', gender: 'female', description: 'D', group: 'G', disabled: true },
    { id: 'b', name: '乙', lang: 'zh-CN' }]);
  assert.equal(normalizePluginTtsVoices(Array.from({ length: 900 }, (_, i) => ({ id: `v${i}`, name: 'v' }))).length, 500);
  assert.deepEqual(plain(manifestOf({ voicesHandler: 'l' }, undefined, { handler: 'h', events: ['ttsStart', 'ttsStop'] })
    .contributes.readerEvents.events), ['ttsStart', 'ttsStop']);
  assert.throws(() => manifestOf({ voicesHandler: 'l' }, undefined, { handler: 'h', events: ['ttsWord'] }), /ttsChapterChange/);
}

const bind = (manifest) => ({ plugin: { manifest }, contribution: manifest.contributes.tts });
const list = () => [...TtsCustomVoices.parse('')];
const revision = () => storage.get('pluginTtsVoicesRevision') || 0;

{
  // 列音色：先用清单里的，取到后整个替换并记到本机；五分钟内同一本书不重取，换书、插件要求时重取。
  const manifest = manifestOf({ voicesHandler: 'list', voices: [{ id: 'old', name: '内置' }], wallTimeoutMs: 120000 });
  providers = [bind(manifest)];
  saved.set('io.gone', JSON.stringify([{ id: 'z', name: 'z' }]));
  await PluginTtsVoiceCache.load({});
  PluginTtsBridge.install();
  assert.deepEqual(list().map((voice) => voice.name), ['内置（有声剧）']);
  reply = async () => ({ data: { voices: [{ id: 'hero', name: '主角', gender: 'male', group: '本书' }, { id: 'off', name: '停用', disabled: true }] } });
  const before = revision();
  const book = { bookUrl: 'b1', bookName: '书', chapterIndex: 3 };
  PluginTtsVoiceCache.refresh(book);
  PluginTtsVoiceCache.refresh(book);
  await wait(5);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].payload, { scope: 'book', bookUrl: 'b1', bookName: '书', chapterIndex: 3 });
  assert.equal(calls[0].options.interactive, false);
  assert.equal(revision(), before + 1);
  assert.deepEqual(list().map((voice) => [voice.name, voice.enabled]), [['主角（有声剧）', true], ['停用（有声剧）', false]]);
  assert.equal(TtsCustomVoices.sourceLabel(list()[0]), '插件提供 · 男声 · 本书');
  assert.equal(JSON.parse(saved.get('io.voice')).length, 2);
  PluginTtsVoiceCache.refresh(book);
  await wait(5);
  assert.equal(calls.length, 1);
  PluginTtsVoiceCache.refresh(null);
  await wait(5);
  assert.deepEqual(calls[1].payload, { scope: 'global' });
  assert.equal(revision(), before + 1, '内容没变不通知');
  // 出错或返回不对：留着上一次的，记日志。
  reply = async () => ({ data: 'oops' });
  assert.equal(PluginTtsVoiceCache.refreshPlugin('io.voice'), true);
  await wait(5);
  assert.equal(list().length, 2);
  assert.match(logs.at(-1), /voicesHandler/);
  assert.equal(PluginTtsVoiceCache.refreshPlugin('io.other'), false);
  registryListener();
  await wait(5);
  assert.equal(saved.has('io.gone'), false, '卸载的插件清掉缓存');
}

{
  // 合成：按声明的时限；书名按 bookshelf.read 裁剪，章号照给；没有上下文（试听）时入参不变。
  const audio = { bytes: new Uint8Array([1, 0]), data: { outputFormat: 'pcm16le', sampleRate: 16000 } };
  reply = async () => audio;
  const voice = list()[0];
  const where = { bookUrl: 'b1', bookName: '书', chapterIndex: 4, chapterTitle: '第五章', prefetch: true };
  await PluginTtsBridge.synthesize(voice, '你好', 1, where);
  assert.deepEqual(calls.at(-1).payload, { voiceId: 'hero', text: '你好', speed: 1, bookUrl: 'b1', bookName: '书',
    chapterTitle: '第五章', chapterIndex: 4, prefetch: true });
  assert.deepEqual([calls.at(-1).options.wallTimeoutMs, calls.at(-1).options.cpuTimeoutMs], [120000, 6000]);
  await PluginTtsBridge.synthesize(voice, '你好', 1);
  assert.deepEqual(calls.at(-1).payload, { voiceId: 'hero', text: '你好', speed: 1 });
  const kept = providers;
  providers = [bind(manifestOf({ voicesHandler: 'list' }, ['tts']))];
  await PluginTtsBridge.synthesize(voice, '你好', 1, where);
  assert.deepEqual([calls.at(-1).payload.bookUrl, calls.at(-1).payload.chapterTitle, calls.at(-1).payload.chapterIndex], ['', '', 4]);
  assert.equal(calls.at(-1).options.wallTimeoutMs, 45000);
  providers = kept;
}

{
  // 朗读事件：状态没变不发；先停再开不算停；换书先发上一本的停止；换了接手的页面后旧页面结束不算。
  const a = { bookUrl: 'a' };
  const b = { bookUrl: 'b' };
  const take = () => events.splice(0).map((item) => item.slice(0, 3).join(':')).join(' ');
  storage.set('ttsCustomVoiceId', String(list()[0].id));
  PluginTtsEvents.update('page', a, 0, '一', 9, false);
  assert.deepEqual(events[0][3], { paused: false, ownVoice: true, voiceId: 'hero' });
  for (let i = 0; i < 3; i++) PluginTtsEvents.update('page', a, 0, '一', 9, false);
  assert.equal(take(), 'ttsStart:a:0');
  PluginTtsEvents.update('page', a, 0, '一', 9, true);
  PluginTtsEvents.update('page', a, 0, '一', 9, false);
  PluginTtsEvents.update('page', a, 1, '二', 9, false);
  assert.equal(take(), 'ttsPause:a:0 ttsResume:a:0 ttsChapterChange:a:1');
  PluginTtsEvents.ended('page');
  PluginTtsEvents.update('page2', a, 1, '二', 9, false);
  PluginTtsEvents.ended('page');
  await wait(1050);
  assert.equal(take(), '');
  storage.set('ttsCustomVoiceId', '');
  PluginTtsEvents.ended('page2');
  PluginTtsEvents.update('page2', b, 5, '六', 9, false);
  assert.deepEqual(events[0][3], { paused: false, ownVoice: false });
  assert.equal(take(), 'ttsStop:a:1 ttsStart:b:5');
  PluginTtsEvents.ended('page2');
  await wait(1050);
  assert.equal(take(), 'ttsStop:b:5');
}

{
  // 权限与参数。
  const manifest = manifestOf({ voicesHandler: 'list' });
  const done = [];
  const port = {
    isWebParseEnabled: () => true, isDarkMode: () => false, platformName: () => 'node',
    speechSpeak: async (id, request) => { done.push(plain(request)); return { id: 's1', voiceId: 'v' }; },
    speechStop: () => true, speechState: () => ({ speaking: true, id: 's1' }), speechVoices: async () => [{ id: 'v' }],
    refreshTtsVoices: () => true
  };
  const dispatcher = new PluginHostDispatcher(port, () => ({}), async () => {});
  const call = async (method, meta, options) => JSON.parse((await dispatcher.dispatch(manifest, '/p', method, JSON.stringify(meta), undefined, options)).metaJson);
  assert.deepEqual(await call('speech.speak', { text: ' hi ', lang: 'en_US', rate: 0.85 }), { id: 's1', voiceId: 'v' });
  assert.deepEqual(done, [{ text: 'hi', lang: 'en-US', rate: 0.85, pitch: 1, voiceId: '' }]);
  await assert.rejects(call('speech.speak', { text: 'hi' }, { interactive: false }), /前台交互/);
  assert.deepEqual([await call('speech.stop', {}), await call('tts.refreshVoices', {})], [true, true]);
  assert.equal((await call('speech.getState', {})).speaking, true);
  assert.equal((await call('speech.getVoices', {})).length, 1);
  const caps = (await call('env.info', {})).capabilities;
  assert.deepEqual([caps.speech, caps.ttsDynamicVoices, caps.ttsEvents], [true, true, true]);
  assert.throws(() => assertPluginCallPermitted(manifestOf({ voicesHandler: 'l' }, ['tts']), 'speech.speak', { text: 'a' }, true), /speech/);
  for (const meta of [{}, { text: ' ' }, { text: 'x'.repeat(4001) }, { text: 'a', lang: '中文' }, { text: 'a', rate: 9 }, { text: 'a', pitch: 'x' }]) {
    assert.throws(() => normalizeSpeechRequest(meta), /speech\.speak/);
  }
}

const system = (id, language, available = true) => Object.assign(new TtsVoiceOption(), { id, name: `v${id}`, language, available });
context.systemVoices = [system(13, 'zh-CN'), system(8, 'en-US', false)];
const posted = [];
PluginSpeechSession.install((id, event) => posted.push([id, event.id, event.state, event.code]));
const say = (extra = {}, id = 'io.voice') => PluginSpeechSession.speak(id, { text: '句子', lang: '', rate: 1, pitch: 1, voiceId: '', ...extra });
const reader = () => readers.at(-1);

{
  // 用哪个音色：语言对得上用选着的；对不上找系统音色，没装就 UNAVAILABLE。
  const first = await say();
  assert.equal(first.voiceId, 'system:0:1:zh-CN:');
  assert.deepEqual([reader().options.systemVoiceOnly, reader().options.person], [true, 0]);
  const none = await say({ lang: 'en-US' });
  assert.equal(none.code, 'UNAVAILABLE');
  assert.deepEqual(posted.splice(0), [['io.voice', first.id, 'stopped', ''], ['io.voice', none.id, 'failed', 'UNAVAILABLE']]);
  context.systemVoices = [system(13, 'zh-CN'), system(8, 'en-US')];
  assert.equal((await say({ lang: 'en-GB' })).voiceId, 'system:8:1:en-US:');
  storage.set('ttsCustomVoiceId', String(list()[0].id));
  await say({ lang: 'zh-TW' });
  assert.equal(PluginTtsBridge.ownVoiceIdOf('io.voice', reader().options.customVoice), 'hero');
  assert.equal(reader().options.systemVoiceOnly, undefined);
  assert.equal((await say({ voiceId: 'off' })).code, 'UNAVAILABLE', '停用的音色不能指定');
  await say({ voiceId: 'system:13:1:zh-CN:' });
  assert.equal(reader().options.person, 13);
  const voices = plain(await PluginSpeechSession.voices('io.voice'));
  assert.deepEqual(voices.map((voice) => [voice.id, voice.source, voice.current]), [['system:0:1:zh-CN:', 'system', false],
    ['system:13:1:zh-CN:', 'system', false], ['system:8:1:en-US:', 'system', false], ['hero', 'own', true]]);
  storage.set('ttsCustomVoiceId', '');
}

{
  // 念完恢复先前的朗读；被打断不恢复；朗读自己开始时让给它；别的插件停不了。
  PluginSpeechSession.stop('io.voice');
  posted.length = 0;
  floating.log.length = 0;
  const one = await say();
  reader().options.onAudioStart();
  assert.equal(PluginSpeechSession.stop('io.other'), false);
  const two = await say({}, 'io.other');
  assert.equal(floating.log.join(), 'suspend,suspend');
  reader().options.onFinished();
  assert.equal(floating.log.at(-1), 'resume');
  assert.deepEqual(posted.splice(0), [['io.voice', one.id, 'started', ''], ['io.voice', one.id, 'stopped', ''], ['io.other', two.id, 'finished', '']]);
  assert.deepEqual(plain(PluginSpeechSession.state('io.other')), { speaking: false, id: '' });
  await say();
  await floating.hooks[0]();
  await say();
  floating.primary(true, false);
  assert.equal(floating.log.filter((item) => item === 'resume').length, 1);
  const last = await say();
  posted.length = 0;
  reader().options.onError('TTS初始化失败：x');
  reader().options.onFinished();
  assert.deepEqual(posted, [['io.voice', last.id, 'failed', 'UNAVAILABLE']]);
  // 选音色期间面板关了：不再开口。
  const startsBefore = reader().log.filter((item) => item[0] === 'start').length;
  const pending = say({ lang: 'en-US' });
  PluginSpeechSession.stop('io.voice');
  await pending;
  assert.equal(reader().log.filter((item) => item[0] === 'start').length, startsBefore);
  // 等朗读暂停的工夫被停掉：暂停落定后补一次恢复；其间又来一条就由后一条负责，只恢复一次。
  const suspend = context.ReaderTtsFloatingSession.suspendForOtherAudio;
  let settle = [];
  context.ReaderTtsFloatingSession.suspendForOtherAudio = () => new Promise((resolve) => settle.push(resolve));
  const until = async (count) => { while (settle.length < count) await wait(1); };
  const early = say();
  await until(1);
  PluginSpeechSession.stop('io.voice');
  floating.log.length = 0;
  settle[0]();
  await early;
  assert.deepEqual(floating.log, ['resume']);
  settle = [];
  const older = say();
  await until(1);
  const newer = say();
  await until(2);
  PluginSpeechSession.stop('io.voice');
  floating.log.length = 0;
  settle.forEach((done) => done());
  await Promise.all([older, newer]);
  assert.deepEqual(floating.log, ['resume']);
  context.ReaderTtsFloatingSession.suspendForOtherAudio = suspend;
}

{
  // 面板里的 speak：念完才 resolve；一次点按换一次，念完两秒内可接着念；结果消息先到也认得。
  const panel = readEtsModule('components/plugin/PluginSandboxWebView.ets');
  const from = panel.indexOf('  var speechWaiting = new Map();');
  const code = panel.slice(from, panel.indexOf('  function publicInvoke(', from));
  const run = vm.createContext({ Promise, Map, Error, Object });
  run.listeners = new Set();
  run.clock = 10000;
  run.gesture = true;
  run.nowMs = () => run.clock;
  run.takeGesture = () => { const ok = run.gesture; run.gesture = false; return ok; };
  let answer = async () => ({ id: 's1', voiceId: 'v' });
  run.invoke = (method, spec) => answer(spec);
  vm.runInContext(`${code};globalThis.speakFn = speak; globalThis.busy = speechBusy;`, run);
  const push = (msg) => run.listeners.forEach((fn) => fn({ type: 'speech.state', code: '', message: '', ...msg }));
  const first = run.speakFn('hi', { lang: 'en-US' });
  await wait(1);
  push({ id: 's1', state: 'started' });
  assert.equal(run.busy(), true);
  push({ id: 's1', state: 'finished' });
  assert.deepEqual(plain(await first), { status: 'finished', voiceId: 'v' });
  assert.equal(run.busy(), false);
  answer = async () => { push({ id: 's2', state: 'stopped' }); return { id: 's2', voiceId: 'v' }; };
  assert.equal((await run.speakFn('next')).status, 'stopped');
  await assert.rejects(run.speakFn('again'), (error) => error.code === 'GESTURE_REQUIRED');
  run.gesture = true;
  answer = async () => ({ id: 's3', code: 'UNAVAILABLE', message: '没有' });
  await assert.rejects(run.speakFn('x'), (error) => error.code === 'UNAVAILABLE' && error.message === '没有');
  run.gesture = true;
  answer = async () => { throw new Error('bad'); };
  await assert.rejects(run.speakFn('x'), /bad/);
  assert.equal(run.busy(), false);
}

{
  // 连着念几句：上一句刚完、朗读还没来得及恢复就又念一句，最后一句完了照样恢复；用户停掉的不恢复。
  const kept = new Map();
  const run = vm.createContext({ console, setTimeout, clearTimeout, readStatsTracker: { setTtsActive() {} },
    AppStorage: { get: (key) => kept.get(key), setOrCreate: (key, value) => kept.set(key, value) } });
  vm.runInContext(`${compile(readEtsModule('utils/ReaderTtsFloatingSession.ets'))};globalThis.Session = ReaderTtsFloatingSession;`, run);
  const Session = run.Session;
  let paused = false;
  let toggles = 0;
  Session.attach('reader', 'b', '书', '一', false, async () => { paused = !paused; toggles++; Session.update('reader', '书', '一', paused); },
    () => paused, () => {});
  await Session.suspendForOtherAudio();
  assert.equal(paused, true);
  Session.resumeAfterOtherAudio(20);
  await Session.suspendForOtherAudio();
  await wait(40);
  assert.deepEqual([paused, toggles], [true, 1], '第二句期间不恢复');
  Session.resumeAfterOtherAudio(5);
  await wait(20);
  assert.deepEqual([paused, toggles], [false, 2]);
  const both = [Session.suspendForOtherAudio(), Session.suspendForOtherAudio()];
  await Promise.all(both);
  assert.deepEqual([paused, toggles], [true, 3], '同时要求暂停只切换一次');
  Session.resumeAfterOtherAudio(1);
  await wait(20);
  toggles = 2;
  await Session.suspendForOtherAudio();
  Session.resumeAfterOtherAudio(20);
  Session.clear('reader');
  await Session.suspendForOtherAudio();
  Session.resumeAfterOtherAudio(1);
  await wait(30);
  assert.equal(toggles, 3);
}

console.log('plugin tts voices: ok');
process.exit(0);
