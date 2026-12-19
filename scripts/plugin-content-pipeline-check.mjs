#!/usr/bin/env node
// 正文处理链：失败不当成结果、冷却、章名按权限传入、标记保护。
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const compile = (source) => stripTypeScriptTypes(source
  .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '')
  .replace(/^export \* .*$/gm, '')
  .replace(/^export /gm, ''), { mode: 'strip' });

let now = 1_000_000;
class FakeDate extends Date { static now() { return now; } }
const processors = [];
const invocations = [];
const logs = [];
const registry = {
  getContentProcessors: () => processors,
  getInteractionProviders: () => [],
  contentProcessorSignature: () => 'sig',
  appendLog: (id, level, message) => logs.push({ id, level, message }),
  invokePlugin: async (id, handler, payload, options) => {
    invocations.push({ id, handler, payload: { ...payload }, options });
    const bound = processors.find((item) => item.plugin.manifest.id === id);
    return { data: await bound.run(payload, handler) };
  }
};
const context = vm.createContext({
  console: { ...console, warn() {} }, Date: FakeDate, setTimeout, clearTimeout,
  PluginRegistry: { getInstance: () => registry }
});
vm.runInContext([
  compile(readEtsModule('spec/PluginManifest.ts')),
  'class ReaderInteractionBundle {} class ReaderParagraphInteraction {} class ReaderInteractionProviderRegistry { static register() {} }',
  compile(readEtsModule('core/plugin/PluginContentBridge.ts')),
  'globalThis.api = { PluginContentBridge };'
].join('\n'), context);
const { PluginContentBridge } = context.api;

const processor = (id, run, permissions = ['reader.content']) => ({
  plugin: { manifest: { id, permissions }, settings: {} },
  contribution: { id: 'p', handler: 'process' },
  run
});
const book = { bookUrl: 'book://1', name: '书', author: '作者' };

{
  // 章名只给声明了 bookshelf.read 的插件。
  processors.push(processor('io.test.plain', ({ text }) => `${text}A`));
  processors.push(processor('io.test.ctx', ({ text }) => ({ text: `${text}B` }), ['reader.content', 'bookshelf.read']));
  const out = await PluginContentBridge.applyContentProcessors('正文', book, 3, '第四章');
  assert.equal(out.text, '正文AB');
  assert.equal(out.complete, true);
  assert.equal(invocations[0].payload.chapterTitle, '');
  assert.equal(invocations[0].payload.chapterIndex, 3);
  assert.equal(invocations[1].payload.chapterTitle, '第四章');
  assert.equal(invocations[1].payload.bookName, '书');
}
{
  // 一个插件失败：其余照常，结果标为不完整；冷却期内不再调用它，冷却过后重试成功即恢复完整。
  processors.length = 0;
  invocations.length = 0;
  let fail = true;
  processors.push(processor('io.test.flaky', ({ text }) => {
    if (fail) throw new Error('timeout');
    return `${text}F`;
  }));
  processors.push(processor('io.test.ok', ({ text }) => `${text}K`));
  const marked = '甲[[LEGADO_READER_ACTION:1]]乙';
  const first = await PluginContentBridge.applyContentProcessors(marked, book, 1, '');
  assert.equal(first.text, `${marked}K`);
  assert.equal(first.complete, false);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].id, 'io.test.flaky');

  now += 5000;
  const cooling = await PluginContentBridge.applyContentProcessors(marked, book, 1, '');
  assert.equal(cooling.complete, false);
  assert.equal(invocations.filter((item) => item.id === 'io.test.flaky').length, 1);
  // 冷却只管失败的那一章。
  await PluginContentBridge.applyContentProcessors(marked, book, 2, '');
  assert.equal(invocations.filter((item) => item.id === 'io.test.flaky').length, 2);

  now += 11000;
  fail = false;
  const retried = await PluginContentBridge.applyContentProcessors(marked, book, 1, '');
  assert.equal(retried.text, `${marked}FK`);
  assert.equal(retried.complete, true);
}

console.log('plugin content pipeline check passed');
