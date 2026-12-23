#!/usr/bin/env node
// 插件 Cookie 按插件分库：plugin:// 来源各用一份 Cookie，书源仍走全局 ArkWeb 库。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { projectRoot, readEtsModule } from './lib/ets-module-staging.mjs';

const compile = (src) =>
  stripTypeScriptTypes(src.replace(/^import[\s\S]*?;\r?\n/gm, '').replace(/^export /gm, ''), { mode: 'strip' });
const readFile = (rel) => fs.readFileSync(path.join(projectRoot, rel), 'utf8');

let clock = Date.UTC(2026, 11, 10, 0, 0, 0);
const globalJar = { name: 'global-arkweb-jar' };
const ctx = vm.createContext({ console, Date: class extends Date { static now() { return clock; } } });
vm.runInContext(
  compile(readEtsModule('core/http/SetCookieParser.ts')) +
    '\nconst CookieStore = globalThis.__globalJar;\n' +
    compile(readFile('entry/src/main/ets/core/plugin/PluginCookieJar.ts')) +
    '\nglobalThis.api = { PluginCookieJar, PluginCookieJars };',
  Object.assign(ctx, { __globalJar: globalJar })
);
const { PluginCookieJar, PluginCookieJars } = ctx.api;

class MemoryStorage {
  constructor() { this.data = new Map(); }
  load(id) { return this.data.get(id) || ''; }
  save(id, json) { this.data.set(id, json); }
  remove(id) { this.data.delete(id); }
}

// 1. 来源分流：plugin:// 按插件分库，其余来源回落到全局库。
{
  const storage = new MemoryStorage();
  PluginCookieJars.configure(storage);
  assert.equal(PluginCookieJars.pluginIdOf('plugin://io.demo.a'), 'io.demo.a');
  assert.equal(PluginCookieJars.pluginIdOf('plugin://io.demo.a/comic'), 'io.demo.a');
  assert.equal(PluginCookieJars.pluginIdOf('https://example.com'), '');
  assert.equal(PluginCookieJars.forSource('https://www.qidian.com'), globalJar);
  assert.equal(PluginCookieJars.forSource(''), globalJar);
  const a = PluginCookieJars.forSource('plugin://io.demo.a');
  assert.equal(PluginCookieJars.forSource('plugin://io.demo.a/comic'), a, '影子内容源与插件共用一份 Cookie');
  const b = PluginCookieJars.forSource('plugin://io.demo.b');
  assert.notEqual(a, b);
  a.setCookies('https://api.example.com/login', 'sid=aaa; Path=/; Max-Age=3600');
  assert.equal(a.getCookie('https://api.example.com/books'), 'sid=aaa');
  assert.equal(b.getCookie('https://api.example.com/books'), '', '别的插件看不到');
}

// 2. Domain / Path / Secure / host-only 匹配。
{
  const jar = new PluginCookieJar('p', null, () => clock);
  jar.setCookies('https://www.example.com/a/b', 'host=1');                            // host-only, path /a
  jar.setCookies('https://www.example.com/', 'dom=2; Domain=.example.com; Path=/');
  jar.setCookies('https://www.example.com/', 'sec=3; Secure; Path=/');
  jar.setCookies('https://www.example.com/', 'evil=4; Domain=other.com');              // 不覆盖本主机，拒收
  jar.setCookies('https://www.example.com/', 'tld=5; Domain=com');                     // 公共后缀，拒收
  assert.equal(jar.getCookie('https://www.example.com/a/c'), 'host=1; dom=2; sec=3');
  assert.equal(jar.getCookie('https://www.example.com/x'), 'dom=2; sec=3', 'path 不匹配不发');
  assert.equal(jar.getCookie('https://api.example.com/'), 'dom=2', 'Domain Cookie 发给子域，host-only 不发');
  assert.equal(jar.getCookie('http://www.example.com/a/'), 'host=1; dom=2', 'Secure 只随 https');
  assert.equal(jar.getCookie('https://other.com/'), '');
  assert.equal(jar.getCookie('https://example.com/'), 'dom=2');
  assert.equal(jar.getCookie('https://notexample.com/'), '');
  assert.equal(jar.getCookieValue('https://www.example.com/a/', 'dom'), '2');
  // 逗号拼接的多条 Set-Cookie，Expires 里的逗号不拆开。
  jar.setCookies('https://m.site.cn/', 'a=1; Expires=Thu, 01 Jan 2099 00:00:00 GMT, b=2; Path=/');
  assert.equal(jar.getCookie('https://m.site.cn/'), 'a=1; b=2');
}

// 3. 过期、删除、覆盖、会话 Cookie 不持久化、重启后读回。
{
  const storage = new MemoryStorage();
  const jar = new PluginCookieJar('p', storage, () => clock);
  jar.setCookies('https://x.com/', 'keep=1; Max-Age=600; Path=/');
  jar.setCookies('https://x.com/', 'session=2; Path=/');
  jar.setCookies('https://x.com/', 'keep=9; Max-Age=600; Path=/');                     // 同名同域同路径覆盖
  jar.saveAsync();
  assert.equal(jar.getCookie('https://x.com/'), 'keep=9; session=2');
  const reloaded = new PluginCookieJar('p', storage, () => clock);
  assert.equal(reloaded.getCookie('https://x.com/'), 'keep=9', '会话 Cookie 不落盘');
  jar.setCookies('https://x.com/', 'keep=; Max-Age=0; Path=/');
  assert.equal(jar.getCookie('https://x.com/'), 'session=2', 'Max-Age=0 删除');
  jar.setCookies('https://x.com/', 'old=1; Expires=Thu, 01 Jan 2000 00:00:00 GMT; Path=/');
  assert.equal(jar.getCookie('https://x.com/'), 'session=2', '过去的 Expires 不存');
  jar.setCookies('https://x.com/', 'short=1; Max-Age=60; Path=/');
  clock += 61_000;
  assert.equal(jar.getCookie('https://x.com/'), 'session=2', '到期后不再发送');
  jar.removeCookie('https://x.com/', 'session');
  assert.equal(jar.getCookie('https://x.com/'), '');
  jar.saveSync();
  assert.equal(storage.load('p'), '', '没有持久 Cookie 时删掉存储');
}

// 4. replace / copy / importPairs / clearPlugin。
{
  const storage = new MemoryStorage();
  PluginCookieJars.configure(storage);
  const jar = PluginCookieJars.forPlugin('io.demo.c');
  jar.setCookies('https://a.com/', 'x=1; Max-Age=600; Path=/');
  jar.replaceCookies('https://a.com/', 'y=2; Max-Age=600; Path=/');
  assert.equal(jar.getCookie('https://a.com/'), 'y=2');
  jar.setCookies('https://a.com/', 'cf_clearance=cf; Max-Age=600; Path=/');
  jar.copyCookies('https://a.com/', 'https://b.com/');
  assert.equal(jar.getCookie('https://b.com/'), 'y=2', 'Cloudflare 放行 Cookie 不跨主机复制');
  assert.equal(jar.importPairs('https://login.site.com/', 'token=t1; uid=42; =bad; noeq'), 2);
  assert.equal(jar.getCookie('https://login.site.com/'), 'token=t1; uid=42');
  assert.equal(jar.getCookie('https://www.site.com/'), '', '导入的是 host-only Cookie');
  // 只在 https 下可见的 Cookie 导入后仍是 Secure：明文 http 请求不带
  assert.equal(jar.importPairs('https://sec.site.com/', 'sess=s1; plain=p1', ['sess']), 2);
  assert.equal(jar.getCookie('https://sec.site.com/'), 'sess=s1; plain=p1');
  assert.equal(jar.getCookie('http://sec.site.com/'), 'plain=p1', 'Secure imports are not sent over http');
  clock += 31 * 24 * 3600 * 1000;
  assert.equal(jar.getCookie('https://login.site.com/'), '', '导入的 Cookie 30 天后过期');
  assert.ok(storage.load('io.demo.c'));
  PluginCookieJars.clearPlugin('io.demo.c');
  assert.equal(storage.load('io.demo.c'), '');
  assert.equal(PluginCookieJars.forPlugin('io.demo.c').getCookie('https://a.com/'), '', '卸载后清空');
}

// 5. 条数上限：超出时丢最旧的。
{
  const jar = new PluginCookieJar('p', null, () => clock);
  for (let i = 0; i < 320; i++) {
    clock += 1;
    jar.setCookies('https://many.com/', `c${i}=v; Max-Age=600; Path=/`);
  }
  assert.equal(jar.size(), 300);
  assert.ok(!jar.getCookie('https://many.com/').includes('c0='));
  assert.ok(jar.getCookie('https://many.com/').includes('c319='));

  // 调试台只看得到名字：按域名分组，过期的不列。
  const named = new PluginCookieJar('p', null, () => clock);
  named.setCookies('https://a.com/', 'sid=secret; Path=/');
  named.setCookies('https://a.com/x/y', 'sid=other; Path=/x');
  named.setCookies('https://a.com/', 'tk=1; Path=/');
  named.setCookies('https://b.com/', 'old=1; Max-Age=1');
  clock += 2000;
  assert.equal(JSON.stringify(named.namesByDomain()), JSON.stringify(['a.com：sid、tk']));
}

// 6. 宿主接线：启动安装端口、卸载清理、验证窗口只导入白名单主机的 Cookie。
{
  const entryAbility = readFile('entry/src/main/ets/entryability/EntryAbility.ets');
  const errorState = readFile('entry/src/main/ets/core/book/SourceErrorState.ts');
  const appHost = readFile('entry/src/main/ets/core/plugin/AppPluginHost.ets');
  const registry = readFile('pluginengine/src/main/ets/registry/PluginRegistry.ts');
  const doc = readFile('docs/plugin-development.md');
  assert.ok(entryAbility.includes('PluginCookieJars.configure(new PluginCookiePreferences(') &&
    entryAbility.includes('PluginCookieJars.forSource(sourceUrl)'), 'EntryAbility must install the plugin cookie port');
  assert.ok(errorState.includes('SourceEngineHost.install(adapter)'), 'SourceErrorState.install must keep other ports');
  assert.ok(appHost.includes('if (!host || !matchesDomainAllowlist(host, domains)) continue;'),
    'verifyWeb must import cookies only for allowlisted hosts');
  // 插件的验证 / 登录窗口是无痕会话：打开前清空无痕库，结束时只导入窗口交回（或无痕库里）目标主机的 Cookie，再清空
  const verifyFn = appHost.slice(appHost.indexOf('async openVerifyWeb('), appHost.indexOf('async openLoginWeb('));
  assert.ok(verifyFn.indexOf('beginIsolatedWindow(targets)') >= 0 &&
    verifyFn.indexOf('beginIsolatedWindow(targets)') < verifyFn.indexOf('handler.openBrowser(') &&
    verifyFn.includes('endIsolatedWindow(pluginId, targets)'), 'verifyWeb runs in an isolated session');
  const loginFn = appHost.slice(appHost.indexOf('async openLoginWeb('), appHost.indexOf('private static verifyCookieTargets('));
  assert.ok(loginFn.indexOf('beginIsolatedWindow(targets)') < loginFn.indexOf('handler.openBrowser(') &&
    loginFn.includes('imported = AppPluginHost.endIsolatedWindow(pluginId, targets);') &&
    !loginFn.includes('PluginCookieJars.forPlugin(pluginId).getCookie('),
    'loginWeb returns only cookies from its own isolated window, never the whole jar');
  assert.ok(appHost.includes('webview.WebCookieManager.clearAllCookiesSync(true);') &&
    appHost.includes('webview.WebStorage.deleteAllData(true);') &&
    appHost.includes('webview.WebCookieManager.fetchCookieSync(url, true)'), 'isolated cookies / storage are read and wiped from the incognito store');
  assert.ok(!appHost.includes('CookieStore.getRequestCookie('), 'plugin windows never read the app-wide cookie store');
  assert.ok(appHost.includes('if (plain[name] === undefined) secureNames.push(name);'));
  const verifyPage = readFile('entry/src/main/ets/pages/VerifyWeb.ets');
  assert.ok(verifyPage.includes('incognitoMode: this.isolatedSession'), 'plugin windows use an incognito WebView');
  assert.ok(/if \(!this\.isolatedSession\) \{\s+await this\.syncDocumentCookiesAwait\(verifyUrl\);/.test(verifyPage),
    'an isolated window never copies its cookies into the app-wide store');
  assert.ok(/publishBrowserAwaitResult\(body: string, error: string\): void \{\s+if \(!this\.browserAwaitToken\) return;\s+this\.captureIsolatedCookies\(\);/.test(verifyPage),
    'every exit path (done, back, callback, disappear) hands the isolated cookies back');
  assert.ok(verifyPage.includes('webview.WebCookieManager.fetchCookieSync(target, true)'));
  const panelSrc = readFile('entry/src/main/ets/components/plugin/PluginSandboxWebView.ets');
  const commentSrc = readFile('entry/src/main/ets/components/NativeCommentPageView.ets');
  assert.ok(panelSrc.includes('.domStorageAccess(false)') && commentSrc.includes('.domStorageAccess(false)'),
    'other incognito webviews keep DOM storage off, so wiping incognito storage cannot hurt them');
  assert.ok(!appHost.includes('importVerifyCookies('), 'the old import-everything path is gone');
  assert.ok(appHost.includes("cookieSource: `plugin://${pluginId}`"), 'plugin HTTP must keep its plugin:// cookie source');
  assert.ok(registry.includes('port.clearPluginCookies'), 'uninstall must clear plugin cookies');
  assert.ok(doc.includes('Cookie 隔离') && doc.includes('ui.verifyWeb') && doc.includes('30 天'),
    'docs must describe plugin cookie isolation and verifyWeb import');
}

console.log('plugin-cookie-isolation-check passed');
