#!/usr/bin/env node
// 阅读菜单里的“登录”只在这一章要登录才看得到时出现；平时从书源信息卡登录。别的书源留下的网页验证不算本书的。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { readEtsModule } from './lib/ets-module-staging.mjs';

const root = path.resolve(import.meta.dirname, '..');
const strip = (source) => stripTypeScriptTypes(source, { mode: 'transform' });
const compile = (source) => strip(source
  .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '').replace(/^export /gm, ''));
const context = vm.createContext({ console });
vm.runInContext([compile(readEtsModule('core/book/ReaderActionMarker.ts')), compile(readEtsModule('core/book/ReaderLoginGate.ts')),
  'globalThis.api = { ReaderActionMarker, ReaderLoginGate };'].join('\n'), context);
const { ReaderActionMarker, ReaderLoginGate } = context.api;

const plainSource = { bookSourceUrl: 'https://www.novel.com' };
const source = { bookSourceUrl: 'https://www.novel.com', loginUrl: 'https://passport.novel.com/login' };
const novel = '第一章 山雨\n\n' + '他推开门，雨还在下。'.repeat(200);
const needed = (content, error = '', from = source) => ReaderLoginGate.needed(from, content, error);

// 能正常看的章节不列，书源支不支持登录都一样；正文中间提到登录的小说也不列。
assert.equal(needed(novel), false);
assert.equal(needed(`${novel}\n“请先登录游戏。”他说。\n${novel}`), false);
assert.equal(needed('第一章\n\n很短的一章。'), false);
assert.equal(needed(''), false);
assert.equal(needed('请先登录', '', null), false);
// 登录提示页、试读章节末尾的提示、书源自己的提示。
assert.equal(needed('第九章\n\n本章为付费章节，请先登录'), true);
assert.equal(needed('第九章\n\n登陆后可阅读全文'), true);
assert.equal(needed(`${novel}\n\n以上为试读内容，登录后继续阅读`), true);
assert.equal(needed(`今日免登录访问次数已达上限\n${novel}`), true);
assert.equal(needed('第九章\n\n登录信息已失效'), true);
// 书源没有能登录的地方，列出来也没用。
assert.equal(needed('第九章\n\n请先登录', '', plainSource), false);
assert.equal(needed('第九章\n\n请先登录', '', { ...plainSource, contentRule: { content: 'if(!x) "请先登录"' } }), true);
// 段评入口藏在标记里的地址带 login 字样，不当成提示；提示后面跟着长标记时照样找得到。
const marker = ReaderActionMarker.create('12', 'https://www.novel.com/comment?tip=登录后', '段评');
assert.ok(ReaderActionMarker.has(marker));
assert.equal(needed(`${novel}${marker}`), false);
assert.equal(needed(`${novel}\n登录后继续阅读${marker}`), true);

// 失败页的文字以 ReadBook 里实际写的为准。
const read = (file) => fs.readFileSync(path.join(root, 'entry/src/main/ets', file), 'utf8').replace(/\r\n/g, '\n');
const reader = read('pages/ReadBook.ets');
for (const text of ['章节正文加载失败。', '章节正文刷新失败。', '当前书源暂未解析出目录。', '书籍或目录加载失败。']) {
  assert.ok(reader.includes(text), `阅读页没有这句失败提示了：${text}`);
  assert.equal(needed(`第九章\n\n${text}`), true, text);
  assert.equal(needed(`第九章\n\n${text}`, '正文网络请求暂时失败（HTTP 502）'), false, text);
  assert.equal(needed(`第九章\n\n${text}`, '', plainSource), false, text);
}
assert.equal(needed('第九章\n\n章节正文加载失败。', '正文请求需要登录、验证或授权（HTTP 401）'), true);
for (const text of ['该书源需要先完成网页验证。', '当前书源需要先完成网页验证。']) {
  assert.ok(reader.includes(text), text);
  assert.equal(needed(`第九章\n\n${text}`, '', plainSource), true, '网页验证不要求书源声明登录');
}

// 待完成的网页验证是不是这本书的。
const owns = (url, owner, from = source) => ReaderLoginGate.ownsVerification(from, url, owner);
assert.equal(owns('https://other.org/check', 'https://other.org'), false, '搜索别的书源留下的');
assert.equal(owns('https://tts.example.com/login', 'https://tts.example.com/api?text=1'), false, '自定义音色留下的');
assert.equal(owns('https://cdn-check.net/x', source.bookSourceUrl), true, '本书源写的，换了域名也算');
assert.equal(owns('https://m.novel.com/verify', 'https://other.org'), true, '没写书源，网址是本站的');
assert.equal(owns('https://novel.com/verify', 'https://other.org'), true);
assert.equal(owns('https://other.org/check', ''), true);
assert.equal(owns('https://b.com/x', 'https://b.com', { bookSourceUrl: 'https://a.com' }), false);

const method = (name) => {
  const found = reader.match(new RegExp(`\\n  (?:async )?${name}\\([^\\n]*\\{\\n[\\s\\S]*?\\n  \\}`));
  assert.ok(found, `找不到 ${name}`);
  return found[0];
};
assert.match(method('readerActionMenu'), /if \(this\.readerChapterNeedsLogin\(\)\) \{\s*this\.readerActionMenuItem\([\s\S]{0,80}'登录',\s*\(\) => this\.openReaderSourceLogin\(\),\s*true,\s*true,\s*this\.readerSourceDisplayName\(\)/);
assert.match(method('readerSourceCard'), /if \(this\.readerSourceCardShowsLogin\(\)\) \{\s*this\.readerSourceCardLogin\(\)/);
assert.match(method('readerSourceCardLogin'), /onClick\(\(\) => this\.openReaderSourceLogin\(\)\)/);

// 菜单里不列时，书源信息卡里总有一条路能登录：要么是“账号与其他设置”，要么是单独的“登录”。
const store = {};
const Page = vm.runInNewContext(`${strip(`class Page {${['readerChapterNeedsLogin', 'readerSourceCardShowsLogin', 'updatePendingVerification']
  .map(method).join('\n')}\n}`)}; Page`, { ReaderLoginGate, LocalBookService: { isLocalBook: (book) => book.origin === 'local' },
  AppStorage: { get: (key) => store[key] } });
const page = (quick, from = source, origin = 'x') => Object.assign(new Page(), { book: { origin }, content: novel, currentChapterIndex: 0,
  readerSourceQuick: { dynamic: false, otherCount: 0, ...quick }, currentReaderSource: () => from, readerEngine: () => ({ contentError: () => '' }) });
assert.equal(page({}).readerSourceCardShowsLogin(), true);
assert.equal(page({ otherCount: 2 }).readerSourceCardShowsLogin(), false);
assert.equal(page({ dynamic: true }).readerSourceCardShowsLogin(), false);
assert.equal(page({}, plainSource).readerSourceCardShowsLogin(), false);
assert.equal(page({}, source, 'local').readerSourceCardShowsLogin(), false);
assert.equal(page({}).readerChapterNeedsLogin(), false);
assert.equal(Object.assign(page({}, source, 'local'), { content: '请先登录' }).readerChapterNeedsLogin(), false);

const current = page({});
Object.assign(store, { pendingVerificationUrl: 'https://other.org/check', pendingVerificationSourceUrl: 'https://other.org' });
current.updatePendingVerification();
assert.equal(current.verificationUrl, '');
Object.assign(store, { pendingVerificationUrl: 'https://www.novel.com/check', pendingVerificationSourceUrl: source.bookSourceUrl });
current.updatePendingVerification();
assert.equal(current.verificationUrl, 'https://www.novel.com/check');
console.log('reader login gate checks passed');
