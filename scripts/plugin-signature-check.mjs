#!/usr/bin/env node
// 插件包签名与安装信任规则：签名校验、篡改检测、签名者绑定、降级与权限变化。
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { stripTypeScriptTypes } from 'node:module';
import { projectRoot, readEtsModule } from './lib/ets-module-staging.mjs';
import {
  buildSignedText as cliBuildSignedText,
  createZipBuffer,
  generateSigningKey,
  packPluginDirectory,
  SIGNATURE_PATH,
  signerFingerprintOf
} from '../tools/plugin-sdk/cli/qyplugin.mjs';

const compile = (src) =>
  stripTypeScriptTypes(
    src.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '').replace(/^export /gm, ''),
    { mode: 'strip' }
  );

const ctx = vm.createContext({ console });
vm.runInContext(
  [
    'spec/PluginManifest.ts',
    'package/ZipArchivePrecheck.ts',
    'host/PluginHostPort.ts',
    'package/PluginSignature.ts',
    'package/PluginTrustPolicy.ts',
    'package/PluginPackageInstaller.ts'
  ].map((m) => compile(readEtsModule(m))).join('\n') +
    '\nglobalThis.api = { PluginPackageInstaller, buildSignedText, evaluateInstallTrust, comparePluginVersions,' +
    ' validatePluginManifest, formatSignerFingerprint, PLUGIN_SIGNATURE_PATH };',
  ctx
);
const {
  PluginPackageInstaller,
  buildSignedText,
  evaluateInstallTrust,
  comparePluginVersions,
  validatePluginManifest,
  formatSignerFingerprint,
  PLUGIN_SIGNATURE_PATH
} = ctx.api;

assert.equal(PLUGIN_SIGNATURE_PATH, SIGNATURE_PATH, 'CLI 与应用的签名文件路径必须一致');
{
  const files = [
    { path: 'src/z.js', sha256: 'b'.repeat(64) },
    { path: 'manifest.json', sha256: 'a'.repeat(64) },
    { path: 'assets/中文.html', sha256: 'c'.repeat(64) }
  ];
  assert.equal(buildSignedText(files), cliBuildSignedText(files), 'CLI 与应用的签名文本必须逐字节一致');
}

function readZipEntries(zipBuf) {
  let eocd = -1;
  for (let i = zipBuf.length - 22; i >= 0; i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  const total = zipBuf.readUInt16LE(eocd + 10);
  let cd = zipBuf.readUInt32LE(eocd + 16);
  const out = [];
  for (let i = 0; i < total; i++) {
    const method = zipBuf.readUInt16LE(cd + 10);
    const compSize = zipBuf.readUInt32LE(cd + 20);
    const nameLen = zipBuf.readUInt16LE(cd + 28);
    const extraLen = zipBuf.readUInt16LE(cd + 30);
    const commentLen = zipBuf.readUInt16LE(cd + 32);
    const lfh = zipBuf.readUInt32LE(cd + 42);
    const name = zipBuf.subarray(cd + 46, cd + 46 + nameLen).toString('utf8');
    cd += 46 + nameLen + extraLen + commentLen;
    const start = lfh + 30 + zipBuf.readUInt16LE(lfh + 26) + zipBuf.readUInt16LE(lfh + 28);
    const comp = zipBuf.subarray(start, start + compSize);
    out.push({ relPath: name, data: method === 0 ? Buffer.from(comp) : zlib.inflateRawSync(comp) });
  }
  return out;
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qyplugin-signature-test-'));
try {
  const tempRoot = path.join(tmpRoot, 'temp').replaceAll('\\', '/');
  fs.mkdirSync(tempRoot, { recursive: true });
  const makePort = (withVerify = true) => {
    const port = {
      pluginsRootDir: () => path.join(tmpRoot, 'plugins').replaceAll('\\', '/'),
      tempRootDir: () => tempRoot,
      readFileBytes: async (p) => new Uint8Array(fs.readFileSync(p)),
      readFileText: async (p) => fs.readFileSync(p, 'utf8'),
      exists: async (p) => fs.existsSync(p),
      mkdirs: async (p) => fs.mkdirSync(p, { recursive: true }),
      removePath: async (p) => fs.rmSync(p, { recursive: true, force: true }),
      listDir: async (p) => fs.readdirSync(p),
      extractZip: async (zipPath, destDir) => {
        for (const e of readZipEntries(fs.readFileSync(zipPath))) {
          const out = path.join(destDir, e.relPath);
          fs.mkdirSync(path.dirname(out), { recursive: true });
          fs.writeFileSync(out, e.data);
        }
      },
      sha256Hex: async (d) => crypto.createHash('sha256').update(d).digest('hex'),
      base64Decode: (b64) => new Uint8Array(Buffer.from(b64, 'base64'))
    };
    if (withVerify) {
      port.verifyEd25519 = async (spki, data, sig) =>
        crypto.verify(null, Buffer.from(data), crypto.createPublicKey({ key: Buffer.from(spki), format: 'der', type: 'spki' }),
          Buffer.from(sig));
    }
    return port;
  };
  const sampleDir = path.join(projectRoot, 'tools', 'plugin-sdk', 'examples', 'sample-py-fb2');
  const keyA = generateSigningKey(path.join(tmpRoot, 'keyA'));
  const keyB = generateSigningKey(path.join(tmpRoot, 'keyB'));
  assert.equal(signerFingerprintOf(keyA.pubPath), keyA.fingerprint);
  assert.throws(() => generateSigningKey(path.join(tmpRoot, 'keyA')), /拒绝覆盖/);

  const signedZip = path.join(tmpRoot, 'signed.qyplugin');
  const packed = packPluginDirectory(sampleDir, signedZip, { signKey: keyA.keyPath });
  assert.equal(packed.signerFingerprint, keyA.fingerprint);
  const unsignedZip = path.join(tmpRoot, 'unsigned.qyplugin');
  packPluginDirectory(sampleDir, unsignedZip);
  const noBaseline = new Map();

  // 1. 有效签名：预览带上签名者指纹，没有“未签名”提示
  {
    const preview = await PluginPackageInstaller.prepareFromZipFile(signedZip, makePort(), noBaseline);
    assert.equal(preview.signed, true);
    assert.equal(preview.signerFingerprint, keyA.fingerprint);
    assert.deepEqual(Array.from(preview.trustNotes), []);
  }

  // 2. 未签名：可以安装，但提示无法确认作者
  {
    const preview = await PluginPackageInstaller.prepareFromZipFile(unsignedZip, makePort(), noBaseline);
    assert.equal(preview.signed, false);
    assert.equal(preview.signerFingerprint, '');
    assert.ok(preview.trustNotes.some((n) => n.includes('未签名')));
  }

  // 3. 签名后篡改、增删文件、损坏签名、平台不能验签：全部拒绝，且清理临时目录
  const original = readZipEntries(fs.readFileSync(signedZip));
  const rezip = (name, entries) => {
    const p = path.join(tmpRoot, name);
    fs.writeFileSync(p, createZipBuffer(entries));
    return p;
  };
  const tampered = rezip('tampered.qyplugin', original.map((e) =>
    e.relPath === 'src/main.py' ? { relPath: e.relPath, data: Buffer.concat([e.data, Buffer.from('\n# evil\n')]) } : e));
  const extra = rezip('extra.qyplugin', [...original, { relPath: 'src/backdoor.py', data: Buffer.from('x = 1\n') }]);
  const missing = rezip('missing.qyplugin', original.filter((e) => e.relPath !== 'src/fb2_parser.py'));
  const badSig = rezip('badsig.qyplugin', original.map((e) => {
    if (e.relPath !== SIGNATURE_PATH) return e;
    const doc = JSON.parse(e.data.toString('utf8'));
    const sig = Buffer.from(doc.signature, 'base64');
    sig[0] ^= 0xff;
    doc.signature = sig.toString('base64');
    return { relPath: e.relPath, data: Buffer.from(JSON.stringify(doc)) };
  }));
  const swappedKey = rezip('swapped.qyplugin', original.map((e) => {
    if (e.relPath !== SIGNATURE_PATH) return e;
    const doc = JSON.parse(e.data.toString('utf8'));
    doc.publicKey = crypto.createPublicKey(fs.readFileSync(keyB.pubPath)).export({ type: 'spki', format: 'der' }).toString('base64');
    return { relPath: e.relPath, data: Buffer.from(JSON.stringify(doc)) };
  }));
  for (const [zip, pattern] of [
    [tampered, /内容与签名不符/],
    [extra, /未签名的文件/],
    [missing, /文件缺失/],
    [badSig, /签名无效/],
    [swappedKey, /签名无效/]
  ]) {
    const before = fs.readdirSync(tempRoot).length;
    await assert.rejects(() => PluginPackageInstaller.prepareFromZipFile(zip, makePort(), noBaseline), pattern);
    assert.equal(fs.readdirSync(tempRoot).length, before, `${path.basename(zip)} 失败后应清理临时目录`);
  }
  await assert.rejects(
    () => PluginPackageInstaller.prepareFromZipFile(signedZip, makePort(false), noBaseline),
    /无法校验插件签名/
  );
  await PluginPackageInstaller.prepareFromZipFile(unsignedZip, makePort(false), noBaseline);

  // 4. 已签名的插件只接受同一签名者的升级
  const manifest = validatePluginManifest(JSON.parse(fs.readFileSync(path.join(sampleDir, 'manifest.json'), 'utf8')));
  const baseline = (over = {}) => ({
    version: manifest.version,
    signer: keyA.fingerprint,
    permissions: manifest.permissions.slice(),
    domains: manifest.domains.slice(),
    ...over
  });
  {
    const byA = new Map([[manifest.id, baseline()]]);
    const preview = await PluginPackageInstaller.prepareFromZipFile(signedZip, makePort(), byA);
    assert.equal(preview.isUpgrade, true);
    assert.deepEqual(Array.from(preview.trustNotes), []);
    await assert.rejects(() => PluginPackageInstaller.prepareFromZipFile(unsignedZip, makePort(), byA), /没有签名/);
    const byB = new Map([[manifest.id, baseline({ signer: keyB.fingerprint })]]);
    await assert.rejects(() => PluginPackageInstaller.prepareFromZipFile(signedZip, makePort(), byB), /签名者.*不同/);
  }

  // 5. 信任规则细节
  {
    const notesOf = (signer, base) => Array.from(evaluateInstallTrust(manifest, signer, base, new Set()).notes);
    assert.ok(notesOf('', baseline({ signer: '' })).some((n) => n.includes('都未签名')));
    assert.ok(notesOf(keyA.fingerprint, baseline({ signer: '' })).some((n) => n.includes('绑定')));
    assert.throws(() => evaluateInstallTrust(manifest, keyA.fingerprint, baseline({ version: '9.0.0' }), new Set()), /不能降级/);
    evaluateInstallTrust(manifest, keyA.fingerprint, baseline(), new Set());

    const diff = evaluateInstallTrust(manifest, keyA.fingerprint, baseline({ permissions: ['book.import'], version: '0.9.0' }), new Set());
    assert.deepEqual(Array.from(diff.addedPermissions), Array.from(manifest.permissions.filter((p) => p !== 'book.import')));
    const netManifest = validatePluginManifest({
      format: 'qyplugin', formatVersion: 1, id: 'io.example.net', name: 'Net', version: '2.0.0', runtime: 'js', main: 'a.js',
      permissions: ['network'], domains: ['a.example.com', 'b.example.com'],
      contributes: { tools: [{ id: 't', title: 'T', panel: 'p.html' }] }
    });
    const domainDiff = evaluateInstallTrust(netManifest, '', {
      version: '1.0.0', signer: '', permissions: ['network'], domains: ['a.example.com']
    }, new Set());
    assert.deepEqual(Array.from(domainDiff.addedDomains), ['b.example.com']);
    assert.deepEqual(Array.from(domainDiff.addedPermissions), []);

    // 官方命名空间：配置了官方指纹后，io.qingye.* 只接受官方签名，首次安装也不例外
    const official = new Set([keyA.fingerprint]);
    evaluateInstallTrust(manifest, keyA.fingerprint, undefined, official);
    assert.throws(() => evaluateInstallTrust(manifest, keyB.fingerprint, undefined, official), /官方插件命名空间/);
    assert.throws(() => evaluateInstallTrust(manifest, '', undefined, official), /官方插件命名空间/);
    evaluateInstallTrust(netManifest, '', undefined, official);
  }

  // 6. 版本比较
  for (const [a, b, sign] of [
    ['1.0.0', '1.0.0', 0], ['1.0.1', '1.0.0', 1], ['1.2', '1.10', -1], ['1.0.0-beta', '1.0.0', -1],
    ['1.0.0-beta.2', '1.0.0-beta.10', -1], ['1.0.0-alpha', '1.0.0-beta', -1], ['1.0.0-1', '1.0.0-alpha', -1],
    ['2.0.0', '1.9.9', 1]
  ]) {
    assert.equal(Math.sign(comparePluginVersions(a, b)), sign, `${a} vs ${b}`);
  }
  assert.equal(formatSignerFingerprint('ab'.repeat(32)), 'ABAB ABAB ABAB ABAB ABAB ABAB');
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

console.log('plugin-signature-check passed');
