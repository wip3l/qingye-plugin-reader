#!/usr/bin/env node
// 宿主接口与能力标记，在类型声明、Python 桩和开发文档里都要找得到。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const guard = read('pluginengine/src/main/ets/host/PluginCapabilityGuard.ts');
const dts = read('tools/plugin-sdk/types/qingye.d.ts');
const pyi = read('tools/plugin-sdk/stubs/qingye.pyi');
const docs = read('docs/plugin-development.md');

const block = guard.slice(guard.indexOf('            capabilities: {'));
const flags = [...block.slice(0, block.indexOf('\n            }')).matchAll(/^ {14}(\w+):/gm)].map((item) => item[1]);
assert.ok(flags.length > 30, 'capabilities 没解析出来');
const typed = dts.slice(dts.indexOf('capabilities?: {'));
const typedBlock = typed.slice(0, typed.indexOf('\n  }'));
assert.deepEqual(flags.filter((name) => !new RegExp(`\\b${name}\\??:`).test(typedBlock)), [], 'qingye.d.ts 缺能力标记');
assert.deepEqual(flags.filter((name) => !docs.includes(`\`${name}\``)), [], '开发文档缺能力标记');

// 打开连接后用返回对象操作的那些，以及对外换了名字的，不直接出现在公开接口里。
const internal = new Set(['http.request', 'http.open', 'http.read', 'http.close', 'http.batchOpen', 'http.batchNext', 'ws.read', 'ws.send',
  'ws.close', 'log.write']);
const methods = [...new Set([...guard.slice(guard.indexOf('  async dispatch(')).matchAll(/case '([a-z]\w*(?:\.\w+)+)'/g)]
  .map((item) => item[1]))].filter((name) => !internal.has(name));
assert.ok(methods.length > 150, '宿主方法没解析出来');
const last = (name) => name.slice(name.lastIndexOf('.') + 1);
const snake = (name) => name.replace(/[A-Z]/g, (char) => `_${char.toLowerCase()}`);
const missing = (text, form) => methods.filter((name) => !new RegExp(`\\b${form(last(name))}\\b`).test(text));
assert.deepEqual(missing(dts, (name) => name), [], 'qingye.d.ts 缺接口');
assert.deepEqual(missing(pyi, snake), [], 'qingye.pyi 缺接口');
assert.deepEqual(missing(docs, (name) => name), [], '开发文档缺接口');

// 文档内的锚点都指得到标题。
const anchors = new Set([...docs.matchAll(/^#{2,6} (.+)$/gm)].map((item) => item[1].trim().toLowerCase()
  .replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')));
const broken = [...docs.matchAll(/\]\(#([^)]+)\)/g)].map((item) => decodeURIComponent(item[1])).filter((name) => !anchors.has(name));
assert.deepEqual(broken, [], '文档锚点失效');

console.log(`plugin docs sync: ok (${flags.length} capabilities, ${methods.length} methods)`);
