#!/usr/bin/env node
/**
 * qyplugin CLI — 万象轻页 (.qyplugin) 插件脚手架、清单校验、ZIP 打包与局域网热重载工具
 * 零外部 npm 依赖，纯 Node.js 标准库实现，与 @legado/pluginengine 的 manifest.json 规范严格一致。
 *
 * 用法:
 *   node tools/plugin-sdk/cli/qyplugin.mjs init <dir> [--runtime js|python|html|declarative] [--id io.example.demo]
 *   node tools/plugin-sdk/cli/qyplugin.mjs validate <dir>
 *   node tools/plugin-sdk/cli/qyplugin.mjs pack <dir> [out.qyplugin] [--sign key.pem]
 *   node tools/plugin-sdk/cli/qyplugin.mjs serve <dir> [--port 8765] [--sign key.pem]
 *   node tools/plugin-sdk/cli/qyplugin.mjs keygen <out-dir>
 *   node tools/plugin-sdk/cli/qyplugin.mjs fingerprint <key.pem>
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9._-]{2,63}$/;
const VERSION_RE = /^\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?$/;
const DOMAIN_RE = /^(?:\*|\*\.[a-z0-9-]+(?:\.[a-z0-9-]+)+|[a-z0-9-]+(?:\.[a-z0-9-]+)+|(?:localhost|\d{1,3}(?:\.\d{1,3}){3})(?::\d{1,5})?)$/i;
const VALID_RUNTIMES = new Set(['js', 'python', 'html', 'declarative']);
const VALID_SETTING_TYPES = new Set([
  'text',
  'secret',
  'boolean',
  'number',
  'slider',
  'select',
  'multiselect',
  'sortable',
  'textarea'
]);
const VALID_PERMISSIONS = new Set([
  'storage',
  'secrets',
  'network',
  'network.lan',
  'reader.selection',
  'reader.content',
  'bookshelf.read',
  'bookshelf.list',
  'bookshelf.stats',
  'annotations.read',
  'annotations.list',
  'annotations.write',
  'reader.style',
  'tts',
  'speech',
  'audio.ambient',
  'audio.playback',
  'video.playback',
  'book.import',
  'file.import',
  'file.export',
  'clipboard.write',
  'clipboard.read',
  'ui.openUrl',
  'ui.tabs',
  'webview.verify',
  'source.read',
  'source.manage',
  'plugin.manage',
  'sync.manage',
  'account.manage',
  'mimo.manage',
  'cast.manage',
  'ai.superres.manage',
  'ai.color.manage',
  'ai.translate.manage',
  'ai.subtitle.manage',
  'ai.eyeturn.manage'
]);

// 与 pluginengine/src/main/ets/package/PluginSignature.ts 保持一致。
export const SIGNATURE_PATH = 'META-INF/qyplugin.sig.json';
const SIGNED_TEXT_HEADER = 'qyplugin-signature-v1';
const SIGNING_KEY_FILE = 'qyplugin-signing-key.pem';
const SIGNING_PUB_FILE = 'qyplugin-signing-key.pub.pem';

const MAX_PACKAGE_BYTES = 64 * 1024 * 1024;
const MAX_TOTAL_UNCOMPRESSED = 128 * 1024 * 1024;
const MAX_ENTRY_COUNT = 256;

function isSafeRelPath(rel) {
  if (typeof rel !== 'string' || !rel.trim()) return false;
  if (rel.startsWith('/') || rel.startsWith('\\') || rel.includes('\0') || rel.includes('\\') || rel.includes(':')) {
    return false;
  }
  const parts = rel.split('/');
  for (const seg of parts) {
    if (!seg || seg === '.' || seg === '..') return false;
  }
  return true;
}

// ==================== CRC32 & Pure Node ZIP Builder ====================

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function createZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.relPath, 'utf8');
    const rawData = entry.data;
    const crc = crc32(rawData);
    const deflated = zlib.deflateRawSync(rawData, { level: 9 });
    const useDeflate = deflated.length < rawData.length;
    const compData = useDeflate ? deflated : rawData;
    const method = useDeflate ? 8 : 0;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0x0021, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compData.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compData);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x0021, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compData.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compData.length;
  }

  const centralSize = centralParts.reduce((acc, b) => acc + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function collectPluginFiles(rootDir) {
  const results = [];
  function walk(currDir, relPrefix) {
    const items = fs.readdirSync(currDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const item of items) {
      if (item.name === '.DS_Store' || item.name === 'node_modules' || item.name === '__pycache__' || item.name.endsWith('.qyplugin')) {
        continue;
      }
      const abs = path.join(currDir, item.name);
      const rel = relPrefix ? `${relPrefix}/${item.name}` : item.name;
      // 旧的签名文件不进包：签名由 pack --sign 按本次内容重新生成。
      if (rel === SIGNATURE_PATH) continue;
      if (item.isSymbolicLink()) {
        throw new Error(`禁止包含符号链接: ${rel}`);
      }
      if (item.isDirectory()) {
        walk(abs, rel);
      } else if (item.isFile()) {
        results.push({ relPath: rel, absPath: abs, data: fs.readFileSync(abs) });
      }
    }
  }
  walk(rootDir, '');
  return results;
}

// ==================== domains 静态扫描（只出警告，不阻塞打包） ====================

const DOMAIN_SCAN_EXTS = new Set(['.js', '.mjs', '.cjs', '.py', '.html', '.htm']);
const DOMAIN_SCAN_MAX_FILE_BYTES = 4 * 1024 * 1024;
// 写死在代码里的 URL：http(s):// 开头，或紧跟在引号、反引号、左括号后的协议相对地址 //host。
// 主机名里带 ${...} 等插值的地址拼不出完整主机，不在扫描范围内。
const URL_IN_CODE_RE = /(?:\bhttps?:\/\/|(?<=['"`(])\/\/)([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)(?::(\d{1,5}))?/gi;
// 宿主虚拟源、XML 命名空间与文档示例域名：出现在代码里不代表会发请求。
const DOMAIN_SCAN_IGNORE = [
  /(?:^|\.)qingye\.local$/,
  /^(?:www\.)?w3\.org$/,
  /(?:^|\.)example\.(?:com|org|net)$/,
  /^json-schema\.org$/
];
// 末段是这些扩展名的多半是文件名（如 '//a.min.js'），不是主机。
const DOMAIN_SCAN_FILE_TLDS = new Set(['js', 'mjs', 'cjs', 'css', 'html', 'htm', 'json', 'png', 'jpg', 'jpeg', 'gif',
  'webp', 'svg', 'txt', 'py', 'md', 'wasm', 'woff', 'woff2', 'ttf']);

/** 与宿主 matchesDomainAllowlist 同一套规则：通配不含裸域，带端口的条目只放行该端口。 */
function hostMatchesDomains(host, port, domains) {
  const hostWithPort = port ? `${host}:${port}` : host;
  for (const raw of domains) {
    const pattern = String(raw || '').trim().toLowerCase();
    if (!pattern) continue;
    if (pattern === '*') return true;
    if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(1);
      if (host.endsWith(suffix) && host.length > suffix.length) return true;
    } else if (pattern.includes(':')) {
      if (hostWithPort === pattern) return true;
    } else if (host === pattern) {
      return true;
    }
  }
  return false;
}

function isCommentLine(line) {
  const t = line.trimStart();
  return t.startsWith('//') || t.startsWith('/*') || t.startsWith('*') || t.startsWith('#') || t.startsWith('<!--');
}

/**
 * 扫描插件源码里写死的 URL，找出不在 domains 白名单内的主机。
 * 返回 [{ host, hits: [{ file, line }] }]，按主机名排序。
 */
export function findUndeclaredDomains(domains, files) {
  const found = new Map();
  for (const f of files) {
    if (f.relPath === 'manifest.json') continue;
    if (!DOMAIN_SCAN_EXTS.has(path.extname(f.relPath).toLowerCase())) continue;
    if (f.data.length > DOMAIN_SCAN_MAX_FILE_BYTES) continue;
    const lines = f.data.toString('utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (isCommentLine(line)) return;
      URL_IN_CODE_RE.lastIndex = 0;
      let m;
      while ((m = URL_IN_CODE_RE.exec(line)) !== null) {
        const host = m[1].toLowerCase();
        const port = m[2] || '';
        const labels = host.split('.');
        const tld = labels[labels.length - 1];
        if (/^\d+$/.test(tld)) continue; // IP 字面量走 network.lan 规则，不在这里提示
        if (!/^(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(tld) || DOMAIN_SCAN_FILE_TLDS.has(tld)) continue;
        if (DOMAIN_SCAN_IGNORE.some((re) => re.test(host))) continue;
        if (hostMatchesDomains(host, port, domains)) continue;
        const key = port ? `${host}:${port}` : host;
        if (!found.has(key)) found.set(key, []);
        found.get(key).push({ file: f.relPath, line: idx + 1 });
      }
    });
  }
  return [...found.keys()].sort().map((host) => ({ host, hits: found.get(host) }));
}

// ==================== Manifest & Directory Validator ====================

export function validatePluginDirectory(pluginDir) {
  const errors = [];
  const absRoot = path.resolve(pluginDir);
  if (!fs.existsSync(absRoot) || !fs.statSync(absRoot).isDirectory()) {
    return { valid: false, errors: [`目录不存在: ${absRoot}`], manifest: null, files: [] };
  }

  const manifestPath = path.join(absRoot, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    return { valid: false, errors: ['缺少根目录 manifest.json'], manifest: null, files: [] };
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (e) {
    return { valid: false, errors: [`manifest.json JSON 解析失败: ${e.message}`], manifest: null, files: [] };
  }

  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    errors.push('manifest.json 顶层必须是对象');
    return { valid: false, errors, manifest: null, files: [] };
  }

  if (manifest.format !== 'qyplugin') errors.push('format 必须为 "qyplugin"');
  if ((manifest.formatVersion ?? 1) !== 1) errors.push('formatVersion 必须为 1');
  if (typeof manifest.id !== 'string' || !PLUGIN_ID_RE.test(manifest.id)) {
    errors.push('id 必须由 3-64 位小写字母、数字、点、连字符或下划线组成');
  }
  if (typeof manifest.name !== 'string' || !manifest.name.trim()) {
    errors.push('name 不能为空');
  }
  if (typeof manifest.version !== 'string' || !VERSION_RE.test(manifest.version)) {
    errors.push('version 版本号格式无效');
  }
  if (!VALID_RUNTIMES.has(manifest.runtime)) {
    errors.push('runtime 必须是 "js"、"python"、"html" 或 "declarative"');
  }

  if (manifest.runtime === 'js' || manifest.runtime === 'python') {
    if (!isSafeRelPath(manifest.main)) {
      errors.push(`runtime="${manifest.runtime}" 必须声明安全的相对入口路径 main`);
    } else if (!fs.existsSync(path.join(absRoot, manifest.main))) {
      errors.push(`入口文件不存在: ${manifest.main}`);
    }
  } else if ((manifest.runtime === 'html' || manifest.runtime === 'declarative') && manifest.main !== undefined && manifest.main !== '') {
    if (!isSafeRelPath(manifest.main)) errors.push('main 路径不合法');
  }

  if (manifest.icon !== undefined && manifest.icon !== '') {
    if (!isSafeRelPath(manifest.icon) || !fs.existsSync(path.join(absRoot, manifest.icon))) {
      errors.push(`图标文件不存在: ${manifest.icon}`);
    }
  }

  const perms = new Set();
  const rawPerms = Array.isArray(manifest.permissions) ? manifest.permissions : [];
  for (const p of rawPerms) {
    if (!VALID_PERMISSIONS.has(p)) {
      errors.push(`未知权限声明: ${String(p)}`);
    } else {
      perms.add(p);
    }
  }

  const rawDomains = Array.isArray(manifest.domains) ? manifest.domains : [];
  for (const d of rawDomains) {
    const dom = typeof d === 'string' ? d.trim().toLowerCase() : '';
    if (!dom || !DOMAIN_RE.test(dom)) {
      errors.push(`非法的域名白名单项: ${String(d)}`);
    }
  }
  if (perms.has('network')) {
    if (rawDomains.length === 0) {
      errors.push('声明 network 权限时必须提供非空的 domains 域名白名单');
    }
  }

  if (Array.isArray(manifest.settings)) {
    const seenKeys = new Set();
    manifest.settings.forEach((field, idx) => {
      if (!field || typeof field !== 'object' || Array.isArray(field)) return;
      const key = typeof field.key === 'string' ? field.key.trim() : '';
      const label = typeof field.label === 'string' ? field.label.trim() : '';
      const type = typeof field.type === 'string' ? field.type.trim() : '';
      if (!key || !label) {
        errors.push(`settings[${idx}] 缺少 key 或 label`);
        return;
      }
      if (seenKeys.has(key)) {
        errors.push(`settings 存在重复的配置键: ${key}`);
        return;
      }
      seenKeys.add(key);
      if (!VALID_SETTING_TYPES.has(type)) {
        errors.push(`设置项 ${key} 的类型无效: ${type}`);
      }
      if ((type === 'select' || type === 'multiselect' || type === 'sortable') &&
        (!Array.isArray(field.options) || field.options.length === 0)) {
        errors.push(`${type} 类型设置项 ${key} 必须提供非空 options`);
      }
      if (type === 'slider') {
        const min = typeof field.min === 'number' && Number.isFinite(field.min) ? field.min : 0;
        const max = typeof field.max === 'number' && Number.isFinite(field.max) ? field.max : 100;
        const step = typeof field.step === 'number' && Number.isFinite(field.step) ? field.step : 1;
        if (max <= min) {
          errors.push(`slider 设置项 ${key} 的 max 必须大于 min`);
        }
        if (step <= 0) {
          errors.push(`slider 设置项 ${key} 的 step 必须大于 0`);
        }
      }
    });
  }

  if (Array.isArray(manifest.settings)) {
    const fields = manifest.settings.filter((field) => field && typeof field === 'object' && typeof field.key === 'string');
    const byKey = new Map(fields.map((field) => [field.key.trim(), field]));
    const needOf = (field) => {
      const raw = field.dependsOn;
      if (raw === undefined || raw === null) return null;
      if (typeof raw === 'string' && raw.trim()) return { key: raw.trim(), values: null };
      if (typeof raw !== 'object' || Array.isArray(raw) || typeof raw.key !== 'string' || !raw.key.trim()) return undefined;
      return { key: raw.key.trim(), values: raw.values === undefined ? null : raw.values };
    };
    for (const field of fields) {
      const key = field.key.trim();
      const need = needOf(field);
      if (need === null) continue;
      if (need === undefined) {
        errors.push(`设置项 ${key} 的 dependsOn 必须是另一个设置项的 key，或 { key, values }`);
        continue;
      }
      const target = byKey.get(need.key);
      if (!target) {
        errors.push(`设置项 ${key} 的 dependsOn 指向不存在的设置项 ${need.key}`);
        continue;
      }
      if (need.values === null) {
        if (target.type !== 'boolean') errors.push(`设置项 ${key} 的 dependsOn 没写 values 时，${need.key} 必须是 boolean`);
      } else if (!Array.isArray(need.values) || need.values.length === 0) {
        errors.push(`设置项 ${key} 的 dependsOn.values 必须是非空的字符串数组`);
      } else {
        const options = (Array.isArray(target.options) ? target.options : []).map((option) => option && option.value);
        for (const value of need.values) {
          if (!options.includes(value)) errors.push(`设置项 ${key} 的 dependsOn.values 里的 "${value}" 不是 ${need.key} 的选项`);
        }
      }
      const seen = new Set([key]);
      for (let next = need.key; next; next = (byKey.has(next) && needOf(byKey.get(next)) || {}).key) {
        if (seen.has(next)) {
          errors.push(`设置项 ${key} 的 dependsOn 绕成了圈`);
          break;
        }
        seen.add(next);
      }
    }
  }

  if (manifest.settingsStatusHandler && (manifest.runtime === 'html' || manifest.runtime === 'declarative')) {
    errors.push(`runtime="${manifest.runtime}" 插件不支持 settingsStatusHandler`);
  }

  if (Array.isArray(manifest.actions) && manifest.actions.length > 0 &&
    (manifest.runtime === 'html' || manifest.runtime === 'declarative')) {
    errors.push(`runtime="${manifest.runtime}" 插件不支持后台脚本设置按钮 actions`);
  }

  const contributes = manifest.contributes;
  if (!contributes || typeof contributes !== 'object' || Array.isArray(contributes)) {
    errors.push('contributes 必须是非空对象');
  } else {
    let count = 0;
    for (const key of [
      'translation',
      'readerActions',
      'contentProcessor',
      'interaction',
      'tts',
      'formatImporters',
      'catalogConnectors',
      'contentSource',
      'contentSources',
      'sourceManager',
      'syncManager',
      'accountManager',
      'mimoManager',
      'castManager',
      'aiSuperResManager',
      'aiColorManager',
      'aiTranslateManager',
      'aiSubtitleManager',
      'eyeTurnManager',
      'tools',
      'homeTabs',
      'ticketStyles',
      'exporters',
      'readerEvents',
      'subtitle',
      'videoRefresh',
      'bookCards'
    ]) {
      if (Array.isArray(contributes[key])) count += contributes[key].length;
      else if (contributes[key] && typeof contributes[key] === 'object') count += 1;
    }
    if (count === 0) {
      errors.push('contributes 至少需要声明一个扩展项');
    }
    // 与应用内 PluginManifest.ts 的 CONTRIBUTION_PERMISSION_RULES 保持一致。
    const contributionRules = [
      ['readerActions（placement=selection）', 'reader.selection',
        Array.isArray(contributes.readerActions) && contributes.readerActions.some((a) => a && a.placement === 'selection')],
      ['contentProcessor', 'reader.content', !!contributes.contentProcessor],
      ['interaction', 'reader.content', !!contributes.interaction],
      ['tts', 'tts', !!contributes.tts],
      ['formatImporters', 'book.import', Array.isArray(contributes.formatImporters) && contributes.formatImporters.length > 0],
      ['catalogConnectors', 'book.import', Array.isArray(contributes.catalogConnectors) && contributes.catalogConnectors.length > 0],
      ['exporters', 'file.export', Array.isArray(contributes.exporters) && contributes.exporters.length > 0],
      ['readerEvents', 'bookshelf.read', !!contributes.readerEvents],
      ['sourceManager', 'source.manage', !!contributes.sourceManager],
      ['syncManager', 'sync.manage', !!contributes.syncManager],
      ['accountManager', 'account.manage', !!contributes.accountManager],
      ['mimoManager', 'mimo.manage', !!contributes.mimoManager],
      ['castManager', 'cast.manage', !!contributes.castManager],
      ['aiSuperResManager', 'ai.superres.manage', !!contributes.aiSuperResManager],
      ['aiColorManager', 'ai.color.manage', !!contributes.aiColorManager],
      ['aiTranslateManager', 'ai.translate.manage', !!contributes.aiTranslateManager],
      ['aiSubtitleManager', 'ai.subtitle.manage', !!contributes.aiSubtitleManager],
      ['eyeTurnManager', 'ai.eyeturn.manage', !!contributes.eyeTurnManager],
      ['videoRefresh', 'video.playback', !!contributes.videoRefresh],
      ['bookCards', 'bookshelf.read', Array.isArray(contributes.bookCards) && contributes.bookCards.length > 0]
    ];
    for (const [label, perm, applies] of contributionRules) {
      if (applies && !perms.has(perm)) {
        errors.push(`${label} 需要在 permissions 中声明 "${perm}"`);
      }
    }
    if (manifest.runtime === 'html') {
      for (const disallowed of [
        'translation',
        'contentProcessor',
        'interaction',
        'tts',
        'formatImporters',
        'catalogConnectors',
        'contentSource',
        'contentSources',
        'exporters',
        'readerEvents',
        'subtitle',
        'videoRefresh',
        'bookCards'
      ]) {
        if (contributes[disallowed] !== undefined) {
          errors.push(`runtime="html" 仅允许挂载面板界面（readerActions / tools / homeTabs / ticketStyles），禁止声明 ${disallowed}`);
        }
      }
    } else if (manifest.runtime === 'declarative') {
      for (const disallowed of [
        'translation',
        'readerActions',
        'contentProcessor',
        'interaction',
        'tts',
        'formatImporters',
        'catalogConnectors',
        'contentSource',
        'contentSources',
        'sourceManager',
        'syncManager',
        'accountManager',
        'mimoManager',
        'castManager',
        'aiSuperResManager',
        'aiColorManager',
        'aiTranslateManager',
        'aiSubtitleManager',
        'eyeTurnManager',
        'tools',
        'homeTabs',
        'exporters',
        'readerEvents',
        'subtitle',
        'videoRefresh',
        'bookCards'
      ]) {
        if (contributes[disallowed] !== undefined) {
          errors.push(`runtime="declarative" 仅允许声明式扩展点（ticketStyles），禁止声明 ${disallowed}`);
        }
      }
    }
    const validateContentSourceObj = (cs, defaultIdToMedia, label, seenIds) => {
      if (!cs || typeof cs !== 'object' || Array.isArray(cs)) {
        errors.push(`${label} 必须是对象`);
        return;
      }
      const validMedia = new Set(['text', 'comic', 'audio', 'video']);
      if (!validMedia.has(cs.mediaType)) {
        errors.push(`${label}.mediaType 必须是 text / comic / audio / video`);
      }
      const h = cs.handlers;
      if (!h || typeof h !== 'object' || Array.isArray(h)) {
        errors.push(`${label}.handlers 必须是对象`);
      } else {
        for (const reqKey of ['search', 'detail', 'toc', 'content']) {
          if (typeof h[reqKey] !== 'string' || !h[reqKey].trim()) {
            errors.push(`${label}.handlers 缺少必填处理函数 ${reqKey}`);
          }
        }
        if (h.playback !== undefined) {
          if (typeof h.playback !== 'string' || !h.playback.trim()) {
            errors.push(`${label}.handlers.playback 必须是处理函数名`);
          } else if (cs.mediaType !== 'audio') {
            errors.push(`${label}.handlers.playback 只用于 mediaType 为 audio 的内容源`);
          }
        }
      }
      const id = (typeof cs.id === 'string' ? cs.id.trim() : '') || (defaultIdToMedia ? String(cs.mediaType || '') : '');
      if (id && !/^[a-z0-9][a-z0-9._-]{0,31}$/i.test(id)) {
        errors.push(`${label}.id 格式无效: ${id}`);
      }
      if (seenIds.has(id)) {
        errors.push(`${label} 存在重复的源标识: "${id}"`);
      } else {
        seenIds.add(id);
      }
    };
    const seenCsIds = new Set();
    if (contributes.contentSource !== undefined) {
      validateContentSourceObj(contributes.contentSource, false, 'contributes.contentSource', seenCsIds);
    }
    if (contributes.contentSources !== undefined) {
      if (!Array.isArray(contributes.contentSources)) {
        errors.push('contributes.contentSources 必须是数组');
      } else {
        contributes.contentSources.forEach((cs, idx) => {
          validateContentSourceObj(cs, true, `contributes.contentSources[${idx}]`, seenCsIds);
        });
      }
    }
    if (Array.isArray(contributes.tools)) {
      for (const tp of contributes.tools) {
        if (!isSafeRelPath(tp.panel) || !fs.existsSync(path.join(absRoot, tp.panel))) {
          errors.push(`tools 面板文件不存在: ${tp.panel}`);
        }
      }
    }
    if (contributes.primaryAction !== undefined) {
      const action = typeof contributes.primaryAction === 'string' ? contributes.primaryAction.trim() : '';
      const colon = action.indexOf(':');
      const kind = colon > 0 ? action.slice(0, colon) : action;
      const targetId = colon > 0 ? action.slice(colon + 1) : '';
      const ids = (list) => (Array.isArray(list) ? list : []).map((item) => (item && typeof item.id === 'string' ? item.id.trim() : ''));
      const ok = action === 'settings' ||
        (kind === 'tool' && ids(contributes.tools).includes(targetId)) ||
        (kind === 'homeTab' && ids(contributes.homeTabs).includes(targetId));
      if (!ok) {
        errors.push(`contributes.primaryAction "${action}" 无效：只支持 settings、tool:<已声明的工具 id>、homeTab:<已声明的底栏 id>`);
      }
    }
    if (contributes.interaction && typeof contributes.interaction === 'object') {
      const nav = contributes.interaction.navigationStyle;
      if (nav !== undefined && nav !== '' && nav !== 'default' && nav !== 'custom') {
        errors.push(`contributes.interaction.navigationStyle 无效（仅支持 default | custom）: ${nav}`);
      }
      if (contributes.interaction.capsule === false && nav !== 'custom') {
        errors.push('contributes.interaction 的 capsule 只在 navigationStyle 为 custom 时可用');
      }
    }
    if (contributes.homeTabs !== undefined) {
      if (!Array.isArray(contributes.homeTabs)) {
        errors.push('contributes.homeTabs 必须是数组');
      } else {
        const seenHomeTabIds = new Set();
        contributes.homeTabs.forEach((tab, idx) => {
          if (!tab || typeof tab !== 'object' || Array.isArray(tab)) {
            errors.push(`contributes.homeTabs[${idx}] 必须是对象`);
            return;
          }
          const tabId = typeof tab.id === 'string' ? tab.id.trim() : '';
          const title = typeof tab.title === 'string' ? tab.title.trim() : '';
          if (!tabId || !/^[a-z0-9][a-z0-9._-]{0,31}$/i.test(tabId)) {
            errors.push(`contributes.homeTabs[${idx}].id 格式无效: ${tabId}`);
          } else if (seenHomeTabIds.has(tabId)) {
            errors.push(`contributes.homeTabs 存在重复的底栏项标识: "${tabId}"`);
          } else {
            seenHomeTabIds.add(tabId);
          }
          if (!title) {
            errors.push(`contributes.homeTabs[${idx}] 缺少显示名称 title`);
          }
          if (!isSafeRelPath(tab.panel) || !fs.existsSync(path.join(absRoot, tab.panel))) {
            errors.push(`homeTabs 面板文件不存在: ${tab.panel}`);
          }
          if (tab.icon !== undefined && tab.icon !== '') {
            if (!isSafeRelPath(tab.icon) || !fs.existsSync(path.join(absRoot, tab.icon))) {
              errors.push(`homeTabs 图标文件不存在: ${tab.icon}`);
            }
          }
          if (tab.presentation !== undefined && tab.presentation !== '') {
            if (tab.presentation !== 'sheet' && tab.presentation !== 'page') {
              errors.push(`contributes.homeTabs[${idx}].presentation 无效（仅支持 sheet | page）: ${tab.presentation}`);
            }
          }
          if (tab.navigationStyle !== undefined && tab.navigationStyle !== '') {
            if (tab.navigationStyle !== 'default' && tab.navigationStyle !== 'custom') {
              errors.push(`contributes.homeTabs[${idx}].navigationStyle 无效（仅支持 default | custom）: ${tab.navigationStyle}`);
            }
          }
          if (tab.capsule !== undefined && typeof tab.capsule !== 'boolean') {
            errors.push(`contributes.homeTabs[${idx}].capsule 必须是布尔值`);
          }
          if (tab.statusBar !== undefined && tab.statusBar !== '') {
            if (!['auto', 'light', 'dark', 'hidden'].includes(tab.statusBar)) {
              errors.push(`contributes.homeTabs[${idx}].statusBar 无效（仅支持 auto | light | dark | hidden）: ${tab.statusBar}`);
            }
          }
          if (tab.backgroundStyle !== undefined && tab.backgroundStyle !== '') {
            if (tab.backgroundStyle !== 'opaque' && tab.backgroundStyle !== 'transparent') {
              errors.push(`contributes.homeTabs[${idx}].backgroundStyle 无效（仅支持 opaque | transparent）: ${tab.backgroundStyle}`);
            }
          }
          if ((tab.capsule === false || (typeof tab.statusBar === 'string' && tab.statusBar !== '' && tab.statusBar !== 'auto')) &&
            tab.navigationStyle !== 'custom') {
            errors.push(`contributes.homeTabs[${idx}] 的 capsule / statusBar 只在 navigationStyle 为 custom 时可用`);
          }
          if (tab.slot !== undefined && tab.slot !== '') {
            if (tab.slot !== 'bottomBar' && tab.slot !== 'toolsOnly') {
              errors.push(`contributes.homeTabs[${idx}].slot 无效（仅支持 bottomBar | toolsOnly）: ${tab.slot}`);
            }
          }
        });
      }
    }
    if (contributes.translation && typeof contributes.translation === 'object') {
      const tr = contributes.translation;
      const handler = typeof tr.handler === 'string' ? tr.handler.trim() : '';
      const pairs = Array.isArray(tr.languagePairs) ? tr.languagePairs.filter((p) => p && typeof p.from === 'string' && p.from.trim() && typeof p.to === 'string' && p.to.trim()) : [];
      if (!handler || pairs.length === 0) {
        errors.push('contributes.translation 必须提供 handler 与至少一组有效 languagePairs');
      }
    }
    if (contributes.contentProcessor && typeof contributes.contentProcessor === 'object') {
      if (typeof contributes.contentProcessor.handler !== 'string' || !contributes.contentProcessor.handler.trim()) {
        errors.push('contributes.contentProcessor 必须提供 handler');
      }
    }
    if (contributes.interaction && typeof contributes.interaction === 'object') {
      const inter = contributes.interaction;
      if (typeof inter.fetchHandler !== 'string' || !inter.fetchHandler.trim()) {
        errors.push('contributes.interaction 必须提供 fetchHandler');
      }
      if (inter.nativeDetails === true && (typeof inter.panelHandler !== 'string' || !inter.panelHandler.trim())) {
        errors.push('contributes.interaction 的 nativeDetails 需要同时提供 panelHandler');
      }
      if (inter.panel && (!isSafeRelPath(inter.panel) || !fs.existsSync(path.join(absRoot, inter.panel)))) {
        errors.push(`interaction 面板文件不存在: ${inter.panel}`);
      }
    }
    if (contributes.tts && typeof contributes.tts === 'object') {
      const tts = contributes.tts;
      const fmt = typeof tts.outputFormat === 'string' ? tts.outputFormat.trim() : '';
      const hasVoicesHandler = typeof tts.voicesHandler === 'string' && !!tts.voicesHandler.trim();
      const validVoices = Array.isArray(tts.voices) ? tts.voices.filter((v) => v && typeof v.id === 'string' && v.id.trim() && typeof v.name === 'string' && v.name.trim()) : [];
      if (typeof tts.handler !== 'string' || !tts.handler.trim() || !['pcm16le', 'mp3', 'wav'].includes(fmt)) {
        errors.push('contributes.tts 必须提供 handler 与合法 outputFormat (pcm16le | mp3 | wav)');
      }
      if (validVoices.length === 0 && !hasVoicesHandler) {
        errors.push('contributes.tts 必须声明至少一个音色 voices，或用 voicesHandler 在运行时提供');
      }
      for (const v of validVoices) {
        if (v.id.trim().length > 512) errors.push(`contributes.tts 音色 id 不能超过 512 个字符: ${v.id.slice(0, 40)}…`);
      }
      for (const [key, least, most] of [['wallTimeoutMs', 5000, 180000], ['cpuTimeoutMs', 1000, 30000]]) {
        const value = tts[key];
        if (value !== undefined && (typeof value !== 'number' || value < least || value > most)) {
          errors.push(`contributes.tts.${key} 必须是 ${least}-${most} 之间的数字`);
        }
      }
    }
    if (Array.isArray(contributes.formatImporters)) {
      contributes.formatImporters.forEach((imp, idx) => {
        if (!imp || typeof imp !== 'object') return;
        const exts = Array.isArray(imp.extensions)
          ? imp.extensions.map((e) => String(e || '').trim().toLowerCase().replace(/^\./, '')).filter((e) => /^[a-z0-9]{1,12}$/.test(e))
          : [];
        if (!imp.id || !imp.name || !imp.handler || exts.length === 0 || !['text', 'epub', 'comic'].includes(imp.bookType)) {
          errors.push(`contributes.formatImporters[${idx}] 缺少必要字段或合法 bookType (text | epub | comic)`);
        }
      });
    }
    if (Array.isArray(contributes.catalogConnectors)) {
      contributes.catalogConnectors.forEach((cat, idx) => {
        if (!cat || typeof cat !== 'object') return;
        if (!cat.id || !cat.name || !cat.browseHandler || !cat.downloadHandler) {
          errors.push(`contributes.catalogConnectors[${idx}] 必须提供 id、name、browseHandler 与 downloadHandler`);
        }
      });
    }
    if (Array.isArray(contributes.exporters)) {
      const seenExpIds = new Set();
      contributes.exporters.forEach((exp, idx) => {
        if (!exp || typeof exp !== 'object') {
          errors.push(`contributes.exporters[${idx}] 必须是对象`);
          return;
        }
        const eid = typeof exp.id === 'string' ? exp.id.trim() : '';
        const exts = Array.isArray(exp.extensions)
          ? exp.extensions.map((e) => String(e || '').trim().toLowerCase().replace(/^\./, '')).filter((e) => /^[a-z0-9]{1,12}$/.test(e))
          : [];
        if (!eid || !/^[a-z0-9][a-z0-9._-]{0,47}$/i.test(eid)) {
          errors.push(`contributes.exporters[${idx}].id 格式无效: ${eid}`);
        } else if (seenExpIds.has(eid)) {
          errors.push(`contributes.exporters 中存在重复的导出器标识 "${eid}"`);
        } else {
          seenExpIds.add(eid);
        }
        if (!exp.name || !exp.handler || exts.length === 0) {
          errors.push(`contributes.exporters[${idx}] 必须包含 name、handler 与至少一个合法 extensions`);
        }
      });
    }
    if (contributes.readerEvents && typeof contributes.readerEvents === 'object') {
      const re = contributes.readerEvents;
      const validEvents = new Set(['bookOpen', 'chapterChange', 'bookClose', 'annotationClick',
        'ttsStart', 'ttsPause', 'ttsResume', 'ttsChapterChange', 'ttsStop', 'shelfAdd', 'shelfRemove', 'progressSave',
        'bookSourceChange', 'annotationChange', 'bookFinished']);
      const rawEvents = Array.isArray(re.events) ? re.events : [];
      const matched = [];
      for (const ev of rawEvents) {
        if (validEvents.has(ev)) matched.push(ev);
        else if (ev) errors.push(`contributes.readerEvents 不支持的事件名 "${String(ev)}"（仅支持 ${[...validEvents].join(' / ')}）`);
      }
      if (typeof re.handler !== 'string' || !re.handler.trim() || matched.length === 0) {
        errors.push('contributes.readerEvents 必须提供 handler 与至少一个合法 events');
      }
    }
    if (contributes.subtitle && typeof contributes.subtitle === 'object') {
      if (typeof contributes.subtitle.fetchHandler !== 'string' || !contributes.subtitle.fetchHandler.trim()) {
        errors.push('contributes.subtitle 必须提供 fetchHandler');
      }
    }
    if (contributes.bookCards !== undefined) {
      if (!Array.isArray(contributes.bookCards)) {
        errors.push('contributes.bookCards 必须是数组');
      } else {
        if (contributes.bookCards.length > 3) errors.push('contributes.bookCards 最多 3 项');
        const seenCards = new Set();
        for (const card of contributes.bookCards) {
          const filled = ['id', 'title', 'handler'].every((key) => card && typeof card[key] === 'string' && card[key].trim());
          if (!filled) {
            errors.push('contributes.bookCards 每项必须包含 id、title 与 handler');
            continue;
          }
          if (seenCards.has(card.id.trim())) errors.push(`contributes.bookCards 中存在重复的标识 "${card.id.trim()}"`);
          seenCards.add(card.id.trim());
        }
      }
    }
    if (contributes.videoRefresh !== undefined) {
      if (!contributes.videoRefresh || typeof contributes.videoRefresh !== 'object' || Array.isArray(contributes.videoRefresh)) {
        errors.push('contributes.videoRefresh 必须是对象');
      } else if (typeof contributes.videoRefresh.handler !== 'string' || !contributes.videoRefresh.handler.trim()) {
        errors.push('contributes.videoRefresh 必须提供 handler');
      }
    }
    if (Array.isArray(contributes.readerActions)) {
      for (const act of contributes.readerActions) {
        if (!act || typeof act !== 'object') continue;
        if (!act.id || !act.title || (act.placement !== 'selection' && act.placement !== 'menu')) {
          errors.push('contributes.readerActions 每项必须包含 id、title 与合法 placement (selection | menu)');
        }
        if (manifest.runtime === 'html' && !act.panel) {
          errors.push(`runtime="html" 的 readerAction "${act.id}" 必须指定 panel HTML 路径`);
        }
        if (!act.handler && !act.panel) {
          errors.push(`readerAction "${act.id}" 至少需要指定 handler 或 panel 之一`);
        }
        if (act.stateHandler && (act.placement !== 'menu' || manifest.runtime === 'html')) {
          errors.push(`readerAction "${act.id}" 的 stateHandler 只能用在有脚本的插件的 placement: "menu" 上`);
        }
        if (act.panel && (!isSafeRelPath(act.panel) || !fs.existsSync(path.join(absRoot, act.panel)))) {
          errors.push(`readerActions 面板文件不存在: ${act.panel}`);
        }
      }
    }
    if (contributes.sourceManager && typeof contributes.sourceManager === 'object') {
      const sm = contributes.sourceManager;
      if (manifest.runtime === 'html' && sm.preprocessImportHandler) {
        errors.push('runtime="html" 的 sourceManager 不支持声明后台 preprocessImportHandler');
      }
      if (sm.panel && (!isSafeRelPath(sm.panel) || !fs.existsSync(path.join(absRoot, sm.panel)))) {
        errors.push(`sourceManager 面板文件不存在: ${sm.panel}`);
      }
    }
    if (contributes.syncManager && typeof contributes.syncManager === 'object') {
      const sy = contributes.syncManager;
      if (sy.panel && (!isSafeRelPath(sy.panel) || !fs.existsSync(path.join(absRoot, sy.panel)))) {
        errors.push(`syncManager 面板文件不存在: ${sy.panel}`);
      }
    }
    if (contributes.accountManager && typeof contributes.accountManager === 'object') {
      const am = contributes.accountManager;
      if (am.panel && (!isSafeRelPath(am.panel) || !fs.existsSync(path.join(absRoot, am.panel)))) {
        errors.push(`accountManager 面板文件不存在: ${am.panel}`);
      }
    }
    if (contributes.mimoManager && typeof contributes.mimoManager === 'object') {
      const mm = contributes.mimoManager;
      if (mm.panel && (!isSafeRelPath(mm.panel) || !fs.existsSync(path.join(absRoot, mm.panel)))) {
        errors.push(`mimoManager 面板文件不存在: ${mm.panel}`);
      }
    }
    if (contributes.castManager && typeof contributes.castManager === 'object') {
      const cm = contributes.castManager;
      if (cm.panel && (!isSafeRelPath(cm.panel) || !fs.existsSync(path.join(absRoot, cm.panel)))) {
        errors.push(`castManager 面板文件不存在: ${cm.panel}`);
      }
    }
    for (const key of ['aiSuperResManager', 'aiColorManager', 'aiTranslateManager', 'aiSubtitleManager', 'eyeTurnManager']) {
      if (contributes[key] && typeof contributes[key] === 'object') {
        const item = contributes[key];
        if (item.panel && (!isSafeRelPath(item.panel) || !fs.existsSync(path.join(absRoot, item.panel)))) {
          errors.push(`${key} 面板文件不存在: ${item.panel}`);
        }
      }
    }
    if (contributes.ticketStyles !== undefined) {
      if (!Array.isArray(contributes.ticketStyles)) {
        errors.push('contributes.ticketStyles 必须是数组');
      } else {
        const seenStyleIds = new Set();
        contributes.ticketStyles.forEach((st, idx) => {
          const label = `contributes.ticketStyles[${idx}]`;
          if (!st || typeof st !== 'object' || Array.isArray(st)) {
            errors.push(`${label} 必须是对象`);
            return;
          }
          const sid = typeof st.id === 'string' ? st.id.trim() : '';
          if (!sid || !/^[a-z0-9][a-z0-9._-]{0,31}$/i.test(sid)) {
            errors.push(`${label}.id 格式无效: ${sid}`);
          } else if (seenStyleIds.has(sid)) {
            errors.push(`contributes.ticketStyles 中存在重复的样式标识 "${sid}"`);
          } else {
            seenStyleIds.add(sid);
          }
          if (typeof st.name !== 'string' || !st.name.trim()) {
            errors.push(`${label} 必须提供显示名称 name`);
          }
          if (!isSafeRelPath(st.template) || !fs.existsSync(path.join(absRoot, st.template))) {
            errors.push(`${label} 模板文件不存在: ${st.template}`);
          } else {
            try {
              const doc = JSON.parse(fs.readFileSync(path.join(absRoot, st.template), 'utf8'));
              if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !doc.root || typeof doc.root !== 'object') {
                errors.push(`${label} 模板 JSON 必须包含 root 节点对象: ${st.template}`);
              }
            } catch (e) {
              errors.push(`${label} 模板 JSON 解析失败 (${st.template}): ${e.message}`);
            }
          }
          if (st.backTemplate !== undefined && st.backTemplate !== '') {
            if (!isSafeRelPath(st.backTemplate) || !fs.existsSync(path.join(absRoot, st.backTemplate))) {
              errors.push(`${label} 背面模板文件不存在: ${st.backTemplate}`);
            } else {
              try {
                const doc = JSON.parse(fs.readFileSync(path.join(absRoot, st.backTemplate), 'utf8'));
                if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !doc.root || typeof doc.root !== 'object') {
                  errors.push(`${label} 背面模板 JSON 必须包含 root 节点对象: ${st.backTemplate}`);
                }
              } catch (e) {
                errors.push(`${label} 背面模板 JSON 解析失败 (${st.backTemplate}): ${e.message}`);
              }
            }
          }
          if (Array.isArray(st.fonts)) {
            for (const f of st.fonts) {
              if (!f || typeof f !== 'object') continue;
              if (!isSafeRelPath(f.src) || !fs.existsSync(path.join(absRoot, f.src))) {
                errors.push(`${label} 声明的字体文件不存在: ${f.src}`);
              }
            }
          }
        });
      }
    }
  }

  if (Array.isArray(manifest.assets)) {
    for (const asset of manifest.assets) {
      if (!asset || typeof asset !== 'object') continue;
      if (!isSafeRelPath(asset.path)) {
        errors.push(`assets 路径不合法: ${String(asset.path)}`);
        continue;
      }
      const assetAbs = path.join(absRoot, asset.path);
      if (!fs.existsSync(assetAbs) || !fs.statSync(assetAbs).isFile()) {
        errors.push(`清单登记的素材文件缺失: ${asset.path}`);
        continue;
      }
      if (typeof asset.size === 'number' || typeof asset.sha256 === 'string') {
        const data = fs.readFileSync(assetAbs);
        if (typeof asset.size === 'number' && data.length !== asset.size) {
          errors.push(`素材大小校验不匹配: ${asset.path}（期望 ${asset.size} B，实际 ${data.length} B）`);
        }
        if (typeof asset.sha256 === 'string' && asset.sha256.trim()) {
          const actual = crypto.createHash('sha256').update(data).digest('hex');
          if (actual !== asset.sha256.trim().toLowerCase()) {
            errors.push(`素材 SHA-256 校验失败: ${asset.path}`);
          }
        }
      }
    }
  }

  let files = [];
  try {
    files = collectPluginFiles(absRoot);
  } catch (e) {
    errors.push(e.message);
  }
  if (files.length > MAX_ENTRY_COUNT) {
    errors.push(`文件数量 (${files.length}) 超过上限 ${MAX_ENTRY_COUNT}`);
  }
  const totalBytes = files.reduce((acc, f) => acc + f.data.length, 0);
  if (totalBytes > MAX_TOTAL_UNCOMPRESSED) {
    errors.push(`解压总大小 (${totalBytes} B) 超过上限 ${MAX_TOTAL_UNCOMPRESSED} B`);
  }

  const warnings = [];
  const declaredDomains = rawDomains.filter((d) => typeof d === 'string');
  if (perms.has('network') && !declaredDomains.some((d) => d.trim() === '*')) {
    for (const { host, hits } of findUndeclaredDomains(declaredDomains, files)) {
      const where = hits.slice(0, 3).map((h) => `${h.file}:${h.line}`).join('、');
      const more = hits.length > 3 ? ` 等 ${hits.length} 处` : '';
      warnings.push(`代码中出现但 domains 未声明: ${host}（${where}${more}）`);
    }
  }

  return { valid: errors.length === 0, errors, warnings, manifest, files };
}

// ==================== Package Signing (Ed25519) ====================

function loadEd25519Key(keyPath, wantPrivate) {
  const pem = fs.readFileSync(path.resolve(keyPath), 'utf8');
  let key;
  if (wantPrivate) {
    key = crypto.createPrivateKey(pem);
  } else {
    try {
      key = crypto.createPublicKey(pem);
    } catch (_) {
      key = crypto.createPublicKey(crypto.createPrivateKey(pem));
    }
  }
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error(`签名密钥必须是 Ed25519（当前为 ${key.asymmetricKeyType}），请用 qyplugin keygen 生成`);
  }
  return key;
}

function spkiFingerprint(publicKey) {
  return crypto.createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex');
}

function comparePath(a, b) {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

export function buildSignedText(files) {
  return `${SIGNED_TEXT_HEADER}\n` + files.slice().sort(comparePath).map((f) => `${f.path}\t${f.sha256}\n`).join('');
}

/** 为待打包文件生成签名文件条目；files 为 collectPluginFiles 的结果。 */
export function signPluginFiles(files, privateKeyPath) {
  const privateKey = loadEd25519Key(privateKeyPath, true);
  const publicKey = crypto.createPublicKey(privateKey);
  const list = files
    .map((f) => ({ path: f.relPath, sha256: crypto.createHash('sha256').update(f.data).digest('hex') }))
    .sort(comparePath);
  const signature = crypto.sign(null, Buffer.from(buildSignedText(list), 'utf8'), privateKey);
  const doc = {
    format: 'qyplugin-signature',
    version: 1,
    algorithm: 'Ed25519',
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    files: list,
    signature: signature.toString('base64')
  };
  return {
    entry: { relPath: SIGNATURE_PATH, data: Buffer.from(JSON.stringify(doc, null, 2), 'utf8') },
    fingerprint: spkiFingerprint(publicKey)
  };
}

/** 在 outDir 生成 Ed25519 签名密钥对；已存在时拒绝覆盖，免得误删正在使用的私钥。 */
export function generateSigningKey(outDir) {
  const dir = path.resolve(outDir);
  fs.mkdirSync(dir, { recursive: true });
  const keyPath = path.join(dir, SIGNING_KEY_FILE);
  const pubPath = path.join(dir, SIGNING_PUB_FILE);
  if (fs.existsSync(keyPath) || fs.existsSync(pubPath)) {
    throw new Error(`${dir} 下已有签名密钥，拒绝覆盖`);
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  fs.writeFileSync(pubPath, publicKey.export({ type: 'spki', format: 'pem' }));
  return { keyPath, pubPath, fingerprint: spkiFingerprint(publicKey) };
}

/** 读取私钥或公钥文件，返回应用里显示与比对用的签名者指纹。 */
export function signerFingerprintOf(keyPath) {
  return spkiFingerprint(loadEd25519Key(keyPath, false));
}

function buildPackageBuffer(check, options) {
  const entries = check.files.slice();
  let fingerprint = '';
  if (options && options.signKey) {
    const signed = signPluginFiles(check.files, options.signKey);
    entries.push(signed.entry);
    fingerprint = signed.fingerprint;
  }
  return { zipBuf: createZipBuffer(entries), fingerprint };
}

export function packPluginDirectory(pluginDir, outPath, options = {}) {
  const check = validatePluginDirectory(pluginDir);
  if (!check.valid) {
    throw new Error(`插件校验未通过:\n  - ${check.errors.join('\n  - ')}`);
  }
  const { zipBuf, fingerprint } = buildPackageBuffer(check, options);
  if (zipBuf.length > MAX_PACKAGE_BYTES) {
    throw new Error(`打包体积 (${zipBuf.length} B) 超过上限 ${MAX_PACKAGE_BYTES} B`);
  }
  const target = outPath
    ? path.resolve(outPath)
    : path.resolve(process.cwd(), `${check.manifest.id}-${check.manifest.version}.qyplugin`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, zipBuf);
  const sha256 = crypto.createHash('sha256').update(zipBuf).digest('hex');
  return {
    outPath: target, sizeBytes: zipBuf.length, sha256, manifest: check.manifest, signerFingerprint: fingerprint,
    warnings: check.warnings || []
  };
}

function printValidationWarnings(warnings) {
  if (!warnings || warnings.length === 0) return;
  console.warn('警告（不影响打包）:');
  for (const w of warnings) console.warn(`  - ${w}`);
  console.warn('  未声明的主机在真机上会被拦截（「目标不在插件声明的 domains 白名单内」）。'
    + '只用于 ui.openUrl 打开的网页、或只出现在文案里的地址可以忽略；用户自填的地址用 qingye.network.requestDomain 运行时授权。');
}

function scaffoldPlugin(targetDir, runtime = 'js', pluginId = 'io.example.myplugin') {
  const absDir = path.resolve(targetDir);
  fs.mkdirSync(absDir, { recursive: true });

  if (runtime === 'python') {
    const manifest = {
      format: 'qyplugin',
      formatVersion: 1,
      id: pluginId,
      name: '示例 Python 插件',
      version: '1.0.0',
      author: 'Developer',
      description: '基于 PocketPy 沙箱的万象轻页插件模板',
      runtime: 'python',
      main: 'src/main.py',
      permissions: ['reader.content'],
      contributes: {
        contentProcessor: {
          id: 'clean_typo',
          title: '排版微调示例',
          order: 100,
          handler: 'process_chapter'
        }
      }
    };
    fs.mkdirSync(path.join(absDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(absDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    fs.writeFileSync(
      path.join(absDir, 'src/main.py'),
      `import qingye\n\ndef process_chapter(req):\n    content = req.get("content", "")\n    return {"content": content}\n`
    );
  } else if (runtime === 'declarative') {
    const manifest = {
      format: 'qyplugin',
      formatVersion: 1,
      id: pluginId,
      name: '自定义票夹样式',
      version: '1.0.0',
      author: 'Developer',
      description: '声明式票夹自定义票面样式模板',
      runtime: 'declarative',
      permissions: [],
      settings: [
        { key: 'brandTitle', type: 'text', label: '票面抬头文字', default: 'READING PASS' }
      ],
      contributes: {
        ticketStyles: [
          {
            id: 'custom_pass',
            name: '定制票',
            aspectRatio: 1.7,
            coverWidth: 92,
            template: 'styles/custom_pass.json'
          }
        ]
      }
    };
    const templateDoc = {
      version: 1,
      backgroundColor: '#F8F4EC',
      backPaperColor: '#FBF8F1',
      shape: { corner: 10, notchFromBottom: 72, notchR: 9, scallopR: 6, scallopStep: 18, bottomScallops: true },
      root: {
        type: 'column',
        padding: [18, 16, 20, 16],
        space: 12,
        children: [
          {
            type: 'row',
            align: 'center',
            justify: 'between',
            children: [
              { type: 'text', text: '{{setting.brandTitle}}', fontSize: 10, fontWeight: 'bold', letterSpacing: 2, color: '@accent' },
              { type: 'text', text: '{{numberText}}', fallback: '{{stampText}}', fontSize: 11, fontFamily: 'serif', color: '#4A4338', tnum: true }
            ]
          },
          {
            type: 'row',
            space: 12,
            align: 'start',
            children: [
              { type: 'cover', width: 88, height: 120, borderRadius: 6 },
              {
                type: 'column',
                weight: 1,
                space: 6,
                children: [
                  { type: 'text', text: '{{bookName}}', fontSize: 17, fontWeight: 'bold', maxLines: 2, color: '#221E18' },
                  { type: 'text', text: '{{author}}', fontSize: 11, maxLines: 1, color: '#6E6558' },
                  { type: 'text', text: '{{rangeText}}', fontSize: 10, color: '#8A8072', tnum: true },
                  { type: 'text', text: '{{duration}} · {{ratingText}}', fontSize: 10, fontWeight: 'medium', color: '@accent', tnum: true }
                ]
              }
            ]
          },
          { type: 'divider', dashed: true, color: '#CFC6B6', thickness: 1 },
          {
            type: 'row',
            align: 'center',
            justify: 'between',
            children: [
              { type: 'barcode', height: 24, color: '#2B2620', count: 28 },
              { type: 'stamp', size: 38 }
            ]
          }
        ]
      }
    };
    fs.mkdirSync(path.join(absDir, 'styles'), { recursive: true });
    fs.writeFileSync(path.join(absDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    fs.writeFileSync(path.join(absDir, 'styles/custom_pass.json'), JSON.stringify(templateDoc, null, 2) + '\n');
  } else if (runtime === 'html') {
    const manifest = {
      format: 'qyplugin',
      formatVersion: 1,
      id: pluginId,
      name: '示例 HTML 工具面板',
      version: '1.0.0',
      author: 'Developer',
      description: '纯前端沙箱工具面板插件模板',
      runtime: 'html',
      permissions: ['storage'],
      contributes: {
        tools: [{ id: 'main', title: '示例工具面板', panel: 'assets/index.html' }]
      }
    };
    fs.mkdirSync(path.join(absDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(absDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    fs.writeFileSync(
      path.join(absDir, 'assets/index.html'),
      `<!doctype html>\n<html lang="zh-CN">\n<head><meta charset="utf-8"><title>示例面板</title></head>\n<body style="padding:16px">\n  <h3>万象轻页 HTML 插件</h3>\n  <button id="btn">提示</button>\n  <script>\n    document.getElementById('btn').onclick = () => window.qingye.ui.toast('你好，万象轻页！');\n  </script>\n</body>\n</html>\n`
    );
  } else {
    const manifest = {
      format: 'qyplugin',
      formatVersion: 1,
      id: pluginId,
      name: '示例 JS 插件',
      version: '1.0.0',
      author: 'Developer',
      description: '基于 QuickJS ES Module 的万象轻页插件模板',
      runtime: 'js',
      main: 'src/index.js',
      permissions: ['reader.selection'],
      contributes: {
        readerActions: [
          {
            id: 'word_count',
            title: '统计选区字数',
            placement: 'selection',
            bookTypes: ['text', 'epub'],
            handler: 'countWords'
          }
        ]
      }
    };
    fs.mkdirSync(path.join(absDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(absDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    fs.writeFileSync(
      path.join(absDir, 'src/index.js'),
      `export function countWords(ctx) {\n  const text = (ctx.selectedText || '').trim();\n  return '选区长度：' + text.length + ' 字';\n}\n`
    );
  }
}

function getLanAddresses() {
  const nets = os.networkInterfaces();
  const addrs = [];
  for (const list of Object.values(nets)) {
    for (const iface of list || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        addrs.push(iface.address);
      }
    }
  }
  return addrs;
}

function servePlugin(pluginDir, port = 8765, signKey = '') {
  const absDir = path.resolve(pluginDir);
  let lastWarnKey = '';
  const server = http.createServer((req, res) => {
    try {
      const check = validatePluginDirectory(absDir);
      if (!check.valid) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`Validation failed:\n${check.errors.join('\n')}`);
        return;
      }
      const warnKey = (check.warnings || []).join('\n');
      if (warnKey !== lastWarnKey) {
        lastWarnKey = warnKey;
        printValidationWarnings(check.warnings);
      }
      const { zipBuf } = buildPackageBuffer(check, { signKey });
      const fileName = `${check.manifest.id}-${check.manifest.version}.qyplugin`;
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${fileName}"`,
        'Content-Length': String(zipBuf.length),
        'Cache-Control': 'no-store'
      });
      res.end(zipBuf);
      console.log(`[${new Date().toISOString()}] Served ${fileName} (${zipBuf.length} bytes)`);
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(String(e.message || e));
    }
  });

  server.listen(port, '0.0.0.0', () => {
    console.log(`qyplugin dev server listening on port ${port}:`);
    console.log(`  Local: http://127.0.0.1:${port}/plugin.qyplugin`);
    for (const ip of getLanAddresses()) {
      console.log(`  LAN:   http://${ip}:${port}/plugin.qyplugin`);
    }
  });
}

if (import.meta.url && path.resolve(process.argv[1] || '') === path.resolve(fileURLToPath(import.meta.url))) {
  const [, , cmd, ...rest] = process.argv;
  try {
    if (cmd === 'init') {
      const dir = rest[0];
      if (!dir) throw new Error('用法: qyplugin init <dir> [--runtime js|python|html|declarative] [--id io.example.demo]');
      const rtIdx = rest.indexOf('--runtime');
      const idIdx = rest.indexOf('--id');
      const runtime = rtIdx >= 0 && rest[rtIdx + 1] ? rest[rtIdx + 1] : 'js';
      const pluginId = idIdx >= 0 && rest[idIdx + 1] ? rest[idIdx + 1] : 'io.example.myplugin';
      scaffoldPlugin(dir, runtime, pluginId);
      console.log(`已初始化 ${runtime} 插件模板: ${path.resolve(dir)}`);
    } else if (cmd === 'validate') {
      const dir = rest[0] || '.';
      const res = validatePluginDirectory(dir);
      if (!res.valid) {
        console.error('插件校验失败:');
        for (const err of res.errors) console.error(`  - ${err}`);
        printValidationWarnings(res.warnings);
        process.exit(1);
      }
      console.log(`校验通过: ${res.manifest.name} (${res.manifest.id}@${res.manifest.version}, runtime=${res.manifest.runtime}, files=${res.files.length})`);
      printValidationWarnings(res.warnings);
    } else if (cmd === 'pack') {
      const signIdx = rest.indexOf('--sign');
      const signKey = signIdx >= 0 ? rest[signIdx + 1] : '';
      if (signIdx >= 0 && !signKey) throw new Error('用法: qyplugin pack <dir> [out.qyplugin] --sign <key.pem>');
      const positional = rest.filter((_, i) => signIdx < 0 || (i !== signIdx && i !== signIdx + 1));
      const dir = positional[0] || '.';
      const out = positional[1];
      const packed = packPluginDirectory(dir, out, { signKey });
      console.log(`打包完成: ${packed.outPath}`);
      console.log(`  体积: ${packed.sizeBytes} bytes`);
      console.log(`  SHA-256: ${packed.sha256}`);
      console.log(packed.signerFingerprint ? `  签名者指纹: ${packed.signerFingerprint}` : '  未签名（加 --sign <key.pem> 签名）');
      printValidationWarnings(packed.warnings);
    } else if (cmd === 'serve') {
      const dir = rest[0] || '.';
      const portIdx = rest.indexOf('--port');
      const port = portIdx >= 0 && rest[portIdx + 1] ? Number(rest[portIdx + 1]) : 8765;
      const signIdx = rest.indexOf('--sign');
      const signKey = signIdx >= 0 && rest[signIdx + 1] ? rest[signIdx + 1] : '';
      if (signKey) signerFingerprintOf(signKey);
      servePlugin(dir, port, signKey);
    } else if (cmd === 'keygen') {
      const dir = rest[0];
      if (!dir) throw new Error('用法: qyplugin keygen <out-dir>');
      const key = generateSigningKey(dir);
      console.log(`已生成签名密钥:\n  私钥: ${key.keyPath}（妥善保管，不要提交到仓库）\n  公钥: ${key.pubPath}`);
      console.log(`  签名者指纹: ${key.fingerprint}`);
    } else if (cmd === 'fingerprint') {
      const keyPath = rest[0];
      if (!keyPath) throw new Error('用法: qyplugin fingerprint <key.pem>');
      console.log(signerFingerprintOf(keyPath));
    } else {
      console.log('用法:\n  qyplugin init <dir> [--runtime js|python|html|declarative] [--id io.example.demo]\n  qyplugin validate <dir>\n  qyplugin pack <dir> [out.qyplugin] [--sign key.pem]\n  qyplugin serve <dir> [--port 8765] [--sign key.pem]\n  qyplugin keygen <out-dir>\n  qyplugin fingerprint <key.pem>');
      if (cmd) process.exit(1);
    }
  } catch (e) {
    console.error(e.message || e);
    process.exit(1);
  }
}
