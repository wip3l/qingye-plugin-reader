#!/usr/bin/env node
// 音频内容源的播放事件：状态换算、实际收听时长、合并拖动、按序投递与重试、重启补发、卸载丢弃。
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const compile = (source) => stripTypeScriptTypes(source
  .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '')
  .replace(/^export \* .*$/gm, '')
  .replace(/^export /gm, ''), { mode: 'strip' });
const source = [
  compile(readEtsModule('spec/PluginManifest.ts')),
  compile(readEtsModule('core/plugin/PluginPlaybackReporter.ts')),
  'globalThis.api = { PluginPlaybackReporter, validatePluginManifest };'
].join('\n');

const FILE = '/events/playback_events.json';
const files = new Map();
const contentSource = (mediaType, id) => ({ id, name: id, mediaType,
  handlers: { search: 's', detail: 'd', toc: 't', content: 'c', playback: 'onPlayback' } });

/** 每次调用相当于重启一次应用：定时器由测试推进，文件保留。 */
function boot(plugins, deliver) {
  let now = boot.now;
  let timerSeq = 0;
  const timers = new Map();
  const listeners = [];
  class FakeDate extends Date { static now() { return now; } }
  const records = new Map();
  const registry = {
    ensureInitialized: async () => {},
    getPlugin: (id) => records.get(id),
    subscribe: (fn) => listeners.push(fn),
    appendLog: () => {},
    invokePlugin: async (id, handler, payload) => deliver({ id, handler, ...payload })
  };
  const port = {
    isWebParseEnabled: () => true,
    mkdirs: async () => {},
    exists: async (path) => files.has(path),
    readFileText: async (path) => files.get(path),
    writeFileText: async (path, text) => { files.set(path, text); }
  };
  const context = vm.createContext({
    console: { ...console, warn() {} }, Date: FakeDate,
    setTimeout: (fn, ms) => { timers.set(++timerSeq, { fn, at: now + ms }); return timerSeq; },
    clearTimeout: (id) => timers.delete(id),
    PluginRegistry: { getInstance: () => registry }, PluginEngineHost: { port: () => port }
  });
  vm.runInContext(source, context);
  for (const raw of plugins) {
    records.set(raw.id, { enabled: true, manifest: context.api.validatePluginManifest(raw) });
  }
  const reporter = context.api.PluginPlaybackReporter;
  const settle = async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); };
  const advance = async (ms) => {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = Math.max(now, due[1].at);
      due[1].fn();
      await settle();
    }
    now = end;
    boot.now = now;
    await settle();
  };
  reporter.install('/events');
  return { reporter, records, listeners, settle, advance };
}
boot.now = 1_800_000_000_000;

const plugin = { format: 'qyplugin', formatVersion: 1, id: 'io.test.audio', name: '听', version: '1.0.0', runtime: 'js', main: 'index.js',
  permissions: ['network'], domains: ['a.test'],
  contributes: { contentSources: [contentSource('audio', 'fm'), contentSource('text', 'novel')] } };
const track = (index, origin = 'plugin://io.test.audio/fm') => ({ origin, bookUrl: 'album1', chapterUrl: `t${index}`,
  chapterIndex: index, chapterTitle: `第${index}集`, variable: 'v', offline: false });
const queued = () => JSON.parse(files.get(FILE)).queue;

{
  // playback 只对音频内容源保留。
  const app = boot([plugin], () => null);
  const sources = app.records.get(plugin.id).manifest.contributes.contentSources;
  assert.equal(sources[0].handlers.playback, 'onPlayback');
  assert.equal(sources[1].handlers.playback, undefined);
}
{
  const got = [];
  const app = boot([plugin], (event) => { got.push(event); });
  const { reporter, advance } = app;
  const names = () => got.map((item) => item.event).join();
  // 每秒一次进度回调；倍速下进度走得快，时长按真实时间算。
  const play = async (from, seconds, speed = 1) => {
    for (let i = 1; i <= seconds; i++) {
      await advance(1000);
      reporter.onPosition(from + i * 1000 * speed, 600000, speed);
    }
    return from + seconds * 1000 * speed;
  };
  reporter.begin(track(0), 0);
  for (const state of ['loading', 'initialized', 'prepared', 'playing']) reporter.onState(state);
  let position = await play(0, 10);
  // 缓冲：时间过去了，进度没动。
  await advance(5000);
  reporter.onPosition(position, 600000, 1);
  position = await play(position, 10, 2);
  reporter.onState('paused');
  reporter.onState('stopped');
  await advance(60000);
  reporter.onState('playing');
  await advance(0);
  assert.equal(names(), 'start,pause,resume');
  assert.equal(got[1].listenedMs, 20000);
  assert.equal(got[1].positionMs, 30000);
  assert.equal(got[2].listenedMs, 20000, '暂停的一分钟不算');

  // 连续拖动合并成一条，跳过的部分不算。
  for (const target of [100000, 200000, 300000]) {
    reporter.onSeek();
    reporter.onReposition(target);
    await advance(300);
  }
  await advance(1000);
  reporter.onPosition(301000, 600000, 1);
  assert.equal(got.at(-1).event, 'seek');
  assert.equal(got.at(-1).fromMs, 30000);
  assert.equal(got.at(-1).positionMs, 300000);
  // 出错后换地址重试：同一次播放，成功后是 resume。
  reporter.onError('403');
  reporter.onState('error');
  reporter.begin(track(0), 301000);
  reporter.onPlayerPlay('album1', 0);
  reporter.onState('loading');
  reporter.onState('playing');
  await play(301000, 3);
  reporter.onState('completed');
  await advance(0);
  assert.equal(names(), 'start,pause,resume,seek,error,resume,ended');
  assert.equal(got[4].message, '403');
  assert.equal(got.at(-1).positionMs, 600000);
  assert.equal(new Set(got.map((item) => item.sessionId)).size, 1);
  assert.equal(new Set(got.map((item) => item.eventId)).size, got.length);
  assert.equal(got.map((item) => item.seq).join(), '0,1,2,3,4,5,6');
  assert.equal(got[0].handler, 'onPlayback');
  assert.equal(got[0].sourceId, 'fm');
  assert.equal(got[0].mediaType, 'audio');

  // 下一章：播完的不再报 stop；中途切章报 stop；播放器交给别人也报 stop。
  got.length = 0;
  reporter.begin(track(1), 5000);
  reporter.onState('loading');
  reporter.onState('playing');
  await play(5000, 2);
  reporter.begin(track(2), 0);
  reporter.onState('loading');
  reporter.onState('playing');
  reporter.onPlayerPlay('video', 0);
  reporter.onState('playing');
  await advance(0);
  assert.equal(got.map((item) => `${item.chapterIndex}${item.event}`).join(), '1start,1stop,2start,2stop');
  assert.equal(got[1].listenedMs, 2000);

  // 没出声就切走、没声明 playback 的内容源、普通书源：都没有事件。
  got.length = 0;
  reporter.begin(track(3), 0);
  reporter.onState('loading');
  for (const origin of ['plugin://io.test.audio/novel', 'https://source.test', 'local']) {
    reporter.begin(track(4, origin), 0);
    reporter.onState('playing');
    reporter.onPosition(1000, 2000, 1);
    reporter.onState('completed');
  }
  reporter.finish();
  await advance(0);
  assert.equal(got.length, 0);
  assert.equal(queued().length, 0);
}
{
  // 断网：第一条投不出去就停在那里，恢复后按原顺序补齐，同一条的 eventId 不变。
  let online = false;
  const got = [];
  const tried = [];
  const app = boot([plugin], (event) => {
    tried.push(event);
    if (!online) throw new Error('offline');
    got.push(event);
  });
  app.reporter.begin(track(0), 0);
  app.reporter.onState('playing');
  await app.settle();
  app.reporter.onState('paused');
  app.reporter.onState('playing');
  await app.settle();
  assert.equal(tried.length, 1, '退避期间新事件不打断');
  assert.equal(queued().length, 3);
  await app.advance(30000);
  assert.equal(tried.length, 2);
  online = true;
  await app.advance(60000);
  assert.equal(got.map((item) => item.event).join(), 'start,pause,resume');
  assert.equal(got[0].eventId, tried[0].eventId);
  assert.equal(got[0].attempt, 3);
  assert.equal(queued().length, 0);

  // 播了一阵后应用被系统结束：重启后按最近一次快照补 stop。
  for (let i = 1; i <= 45; i++) {
    await app.advance(1000);
    app.reporter.onPosition(i * 1000, 600000, 1);
  }
  const after = [];
  const next = boot([plugin], (event) => { after.push(event); });
  await next.settle();
  assert.equal(after.map((item) => item.event).join(), 'stop');
  assert.equal(after[0].recovered, true);
  assert.equal(after[0].sessionId, got[0].sessionId);
  assert.equal(after[0].listenedMs, 30000);
  const third = [];
  await boot([plugin], (event) => { third.push(event); }).settle();
  assert.equal(third.length, 0, '只补一次');
}
{
  // 每个插件最多留 200 条；停用时保留，卸载后丢掉。
  const app = boot([plugin], () => { throw new Error('down'); });
  app.reporter.begin(track(0), 0);
  for (let i = 0; i < 150; i++) {
    app.reporter.onState('playing');
    app.reporter.onState('paused');
  }
  await app.settle();
  assert.equal(queued().length, 200);
  const disabled = boot([plugin], () => assert.fail('停用的插件不投递'));
  disabled.records.get(plugin.id).enabled = false;
  await disabled.settle();
  assert.ok(queued().length > 0);
  disabled.records.clear();
  for (const listener of disabled.listeners) listener();
  for (let i = 0; i < 40; i++) await disabled.settle();
  assert.equal(queued().length, 0);
}

console.log('plugin playback events check passed');
