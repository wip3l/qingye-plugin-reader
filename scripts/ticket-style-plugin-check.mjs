#!/usr/bin/env node
// 社区自定义票面样式插件的纯逻辑回归：模板 JSON 校验、节点/深度上限、路径逃逸拦截、
// 变量插值、when 条件、动态色令牌、shape 换算、示例插件模板加载及安装包校验。
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { stripTypeScriptTypes } from 'node:module';
import { projectRoot, readEtsModule } from './lib/ets-module-staging.mjs';
import { packPluginDirectory, validatePluginDirectory } from '../tools/plugin-sdk/cli/qyplugin.mjs';

const compile = (src) =>
  stripTypeScriptTypes(
    src.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '').replace(/^export /gm, ''),
    { mode: 'strip' }
  );

const tplCtx = vm.createContext({ console });
vm.runInContext(
  compile(readEtsModule('model/book/BookMark.ts')) +
    '\n' +
    compile(readEtsModule('core/ticket/ReadingTicket.ts')) +
    '\n' +
    compile(readEtsModule('core/ticket/TicketStyleTemplate.ts')) +
    '\nglobalThis.api = { BookMark, BookMarkStatus, ReadingTicket, ReadingTicketRules, TicketShapeRules, parseTicketTemplateDoc, TicketTemplateShapeRules, TicketTemplateContext, TicketTemplateBackInput, resolveTicketColor, normalizeTemplateAssetPath, TICKET_TEMPLATE_MAX_NODES, TICKET_TEMPLATE_MAX_DEPTH };',
  tplCtx
);

const {
  BookMark,
  BookMarkStatus,
  ReadingTicketRules,
  TicketShapeRules,
  parseTicketTemplateDoc,
  TicketTemplateShapeRules,
  TicketTemplateContext,
  TicketTemplateBackInput,
  resolveTicketColor,
  normalizeTemplateAssetPath,
  TICKET_TEMPLATE_MAX_NODES,
  TICKET_TEMPLATE_MAX_DEPTH
} = tplCtx.api;

const installerCtx = vm.createContext({ console });
vm.runInContext(
  compile(readEtsModule('spec/PluginManifest.ts')) +
    '\n' +
    compile(readEtsModule('package/ZipArchivePrecheck.ts')) +
    '\n' +
    compile(readEtsModule('host/PluginHostPort.ts')) +
    '\n' +
    compile(readEtsModule('package/PluginSignature.ts')) +
    '\n' +
    compile(readEtsModule('package/PluginTrustPolicy.ts')) +
    '\n' +
    compile(readEtsModule('package/PluginPackageInstaller.ts')) +
    '\nglobalThis.api = { PluginPackageInstaller };',
  installerCtx
);
const { PluginPackageInstaller } = installerCtx.api;

function sampleTicket() {
  const m = new BookMark();
  m.workKey = 'novel\u0001三体\u0001刘慈欣';
  m.bookName = '三体';
  m.author = '刘慈欣';
  m.bookUrl = 'local://santi';
  m.status = BookMarkStatus.READ;
  m.rating = 9;
  m.review = '宏大壮丽的科幻史诗';
  m.categories = ['科幻', '硬核'];
  m.createTime = new Date(2026, 10, 1).getTime();
  m.finishTime = new Date(2026, 10, 8).getTime();
  m.updateTime = m.finishTime;
  const ticket = ReadingTicketRules.compose(
    m,
    new Map([
      ['2026-11-01', 90 * 60000],
      ['2026-11-08', 60 * 60000]
    ]),
    42
  );
  ticket.quote = '给岁月以文明，而不是给文明以岁月。';
  ticket.accent = '#2B5B84';
  return ticket;
}

test('template parser rejects unknown node types, unsafe asset paths, excessive depth and node count', () => {
  assert.throws(() => parseTicketTemplateDoc('not json'), /解析失败/);
  assert.throws(
    () => parseTicketTemplateDoc(JSON.stringify({ version: 2, root: { type: 'box' } })),
    /版本/
  );
  assert.throws(
    () => parseTicketTemplateDoc(JSON.stringify({ version: 1, root: { type: 'script' } })),
    /不支持/
  );
  assert.throws(
    () => parseTicketTemplateDoc(JSON.stringify({ version: 1, backgroundImage: '../secret.png', root: { type: 'box' } })),
    /上级目录跳转/
  );
  assert.throws(
    () => parseTicketTemplateDoc(JSON.stringify({ version: 1, root: { type: 'image', src: '/etc/passwd' } })),
    /不合法/
  );
  assert.equal(normalizeTemplateAssetPath('assets/plane.svg'), 'assets/plane.svg');

  // Exceed depth limit
  let nested = { type: 'text', text: 'leaf' };
  for (let i = 0; i <= TICKET_TEMPLATE_MAX_DEPTH + 1; i++) {
    nested = { type: 'box', children: [nested] };
  }
  assert.throws(
    () => parseTicketTemplateDoc(JSON.stringify({ version: 1, root: nested })),
    /嵌套层级/
  );

  // Exceed node count limit
  const many = [];
  for (let i = 0; i < TICKET_TEMPLATE_MAX_NODES + 2; i++) {
    many.push({ type: 'text', text: 'x' });
  }
  assert.throws(
    () => parseTicketTemplateDoc(JSON.stringify({ version: 1, root: { type: 'column', children: many } })),
    /节点总数/
  );
});

test('template variables, when conditions, settings and color tokens resolve accurately', () => {
  const ticket = sampleTicket();
  const back = new TicketTemplateBackInput();
  back.quote = ticket.quote;
  back.annotationCount = 12;
  back.calendarEndKey = '2026-11-08';
  const ctx = TicketTemplateContext.build(ticket, { airlineName: 'STARBOOK AIR', showNote: false }, back);

  assert.equal(ctx.interpolate('{{bookName}} · {{author}}'), '三体 · 刘慈欣');
  assert.equal(ctx.interpolate('{{numberText}} / {{trainNumber}}'), 'No.0042 / A0042');
  assert.equal(ctx.interpolate('{{duration}} ({{activeDaysText}})'), '2.5 小时 (2 天)');
  assert.equal(ctx.interpolate('{{ratingText}} {{stars}}'), '★ 4.5 ★★★★☆');
  assert.equal(ctx.interpolate('{{setting.airlineName}}'), 'STARBOOK AIR');
  assert.equal(ctx.interpolate('{{missingVar}}', '{{stampText}}'), '已读');
  assert.equal(ctx.evaluateWhen('isRead'), true);
  assert.equal(ctx.evaluateWhen('!isRead'), false);
  assert.equal(ctx.evaluateWhen('quote'), true);
  assert.equal(ctx.evaluateWhen('setting.airlineName'), true);
  assert.equal(ctx.evaluateWhen('setting.showNote'), false);
  assert.equal(ctx.evaluateWhen('!setting.showNote'), true);

  assert.equal(resolveTicketColor('@accent', ticket), '#2B5B84');
  assert.equal(resolveTicketColor('@accentSoft', ticket), '#242B5B84');
  assert.equal(resolveTicketColor('@statusColor', ticket), '#B3352E');
  assert.equal(resolveTicketColor('@notchColor', ticket, '', '#EAE6DD'), '#EAE6DD');
  assert.equal(resolveTicketColor('#123456', ticket), '#123456');
  assert.equal(ctx.interpolate('{{trainTripText}}'), '第42次');
  assert.equal(ctx.interpolate('{{borrowSummary}}'), '共 2 日 · 2.5 小时');
  assert.equal(ctx.interpolate('{{rangeBracketed}}'), '— 2026.11.01 至 11.08 —');
});

test('template shape scales notchFromBottom and scallops cleanly to TicketShapeSpec', () => {
  const doc = parseTicketTemplateDoc(
    JSON.stringify({
      version: 1,
      shape: { corner: 10, notchFromBottom: 96, notchR: 10, scallopR: 6, scallopStep: 18, bottomScallops: true },
      root: { type: 'box' }
    })
  );
  const spec = TicketTemplateShapeRules.toShapeSpec(doc.shape, 150, 300);
  assert.ok(spec);
  // k = 150 / 300 = 0.5 -> notchY = 300 - 96 * 0.5 = 252
  assert.equal(spec.notchY, 252);
  assert.equal(spec.corner, 5);
  assert.equal(spec.notchR, 5);
  const svgPath = TicketShapeRules.path(spec);
  assert.match(svgPath, /^M5 0 /);
  assert.match(svgPath, /Z$/);
});

test('classic-ticket-styles and sample-ticket-boarding templates parse cleanly and pass installer preview', async () => {
  const classicDir = path.join(projectRoot, 'tools', 'plugin-sdk', 'examples', 'classic-ticket-styles');
  const classicCheck = validatePluginDirectory(classicDir);
  assert.equal(classicCheck.valid, true, classicCheck.errors.join('; '));
  assert.deepEqual(
    classicCheck.manifest.contributes.ticketStyles.map((s) => s.id),
    ['card', 'borrow', 'train']
  );
  for (const style of classicCheck.manifest.contributes.ticketStyles) {
    const raw = fs.readFileSync(path.join(classicDir, style.template), 'utf8');
    const doc = parseTicketTemplateDoc(raw);
    assert.ok(doc.root.children.length > 0);
  }

  const sampleDir = path.join(projectRoot, 'tools', 'plugin-sdk', 'examples', 'sample-ticket-boarding');
  const cliCheck = validatePluginDirectory(sampleDir);
  assert.equal(cliCheck.valid, true, cliCheck.errors.join('; '));

  for (const style of cliCheck.manifest.contributes.ticketStyles) {
    const raw = fs.readFileSync(path.join(sampleDir, style.template), 'utf8');
    const doc = parseTicketTemplateDoc(raw);
    assert.ok(doc.root.children.length > 0);
  }

  // Also run full installer preview to confirm contributionLabels & template file check
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qyplugin-ticket-test-'));
  try {
    const zipPath = path.join(tmpRoot, 'sample-ticket.qyplugin').replaceAll('\\', '/');
    packPluginDirectory(sampleDir, zipPath);
    const extractPureZip = (zipBuf, destDir) => {
      let eocdPos = -1;
      for (let i = zipBuf.length - 22; i >= 0; i--) {
        if (zipBuf.readUInt32LE(i) === 0x06054b50) {
          eocdPos = i;
          break;
        }
      }
      const total = zipBuf.readUInt16LE(eocdPos + 10);
      let cdOffset = zipBuf.readUInt32LE(eocdPos + 16);
      for (let idx = 0; idx < total; idx++) {
        const method = zipBuf.readUInt16LE(cdOffset + 10);
        const compSize = zipBuf.readUInt32LE(cdOffset + 20);
        const nameLen = zipBuf.readUInt16LE(cdOffset + 28);
        const extraLen = zipBuf.readUInt16LE(cdOffset + 30);
        const commentLen = zipBuf.readUInt16LE(cdOffset + 32);
        const lfhOffset = zipBuf.readUInt32LE(cdOffset + 42);
        const name = zipBuf.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8');
        cdOffset += 46 + nameLen + extraLen + commentLen;
        if (name.endsWith('/')) continue;
        const lfhNameLen = zipBuf.readUInt16LE(lfhOffset + 26);
        const lfhExtraLen = zipBuf.readUInt16LE(lfhOffset + 28);
        const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
        const compData = zipBuf.subarray(dataStart, dataStart + compSize);
        const raw = method === 0 ? compData : zlib.inflateRawSync(compData);
        const outFile = path.join(destDir, name);
        fs.mkdirSync(path.dirname(outFile), { recursive: true });
        fs.writeFileSync(outFile, raw);
      }
    };
    const hostPort = {
      pluginsRootDir: () => path.join(tmpRoot, 'plugins').replaceAll('\\', '/'),
      tempRootDir: () => path.join(tmpRoot, 'temp').replaceAll('\\', '/'),
      readFileBytes: async (p) => new Uint8Array(fs.readFileSync(p)),
      readFileText: async (p) => fs.readFileSync(p, 'utf8'),
      exists: async (p) => fs.existsSync(p),
      mkdirs: async (p) => fs.mkdirSync(p, { recursive: true }),
      removePath: async (p) => fs.rmSync(p, { recursive: true, force: true }),
      extractZip: async (zp, dest) => extractPureZip(fs.readFileSync(zp), dest),
      sha256Hex: async (d) => crypto.createHash('sha256').update(d).digest('hex')
    };
    const preview = await PluginPackageInstaller.prepareFromZipFile(zipPath, hostPort, new Map());
    assert.equal(preview.requiresWebParse, false);
    assert.equal(preview.highRiskNotes.length, 0);
    assert.ok(preview.contributionLabels.some((l) => l.includes('票夹样式') && l.includes('登机牌') && l.includes('拍立得')));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
