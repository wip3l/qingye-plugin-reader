import {
  getManifestShadowSourceEntries,
  isIpLiteralHost,
  isBlockedResolvedAddress,
  isPrivateOrLoopbackHost,
  matchesDomainAllowlist,
  splitHostPort,
  normalizeSafePluginRelPath,
  PluginHomeTabContribution,
  PluginManifest,
  PluginPermission,
  PluginSettingValue,
  requiresWebParseGate,
  resolveManifestContentSource
} from '../spec/PluginManifest';
import { PluginFileCache } from './PluginFileCache';
import {
  packSocketFrames,
  PluginBatchStream,
  PluginBatchStreamItem,
  PluginNetHandle,
  PluginNetSessions,
  PluginSseEvent,
  SseParser,
  Utf8StreamDecoder
} from './PluginNetSessions';
import {
  PluginAccountRouteTarget,
  PluginAesOptions,
  PluginAnnotationUpdate,
  PluginAiColorRouteTarget,
  PluginAiSubtitleRouteTarget,
  PluginAiSuperResRouteTarget,
  PluginAiTranslateRouteTarget,
  PluginAmbientAudioState,
  PluginAmbientPlaySpec,
  PluginAudioCoverSpec,
  PluginAudioPlaySpec,
  PluginAudioPlayerState,
  PluginAudioLazySource,
  PluginAudioTrackResolved,
  PluginAudioTrackSourceUpdate,
  PluginCancelToken,
  PluginCastRouteTarget,
  PluginDomainGrantRequest,
  PluginFontPickRequest,
  PluginEngineHostPort,
  PluginLoginWebResult,
  PluginLoginWebSpec,
  PluginPanelOpenSpec,
  PluginPickedFile,
  PluginPickedFolderFile,
  PluginVerifyWebSpec,
  PluginEyeTurnRouteTarget,
  PluginHttpError,
  pluginHttpErrorCode,
  PluginHttpRequest,
  PluginHttpResponse,
  PluginHttpStream,
  PluginInstallErrorCode,
  PluginInstallRequest,
  PluginManagerRouteOptions,
  PluginManagerRouteTarget,
  PluginMimoRouteTarget,
  PluginPickFileSource,
  PluginResolvedAudioSource,
  PluginSocket,
  PluginSocketFrame,
  PluginSourceRouteTarget,
  PluginSourceExploreOptions,
  PluginSourceOpenRequest,
  PluginSourceSearchRequest,
  PluginSpeechRequest,
  PluginStyleRule,
  PluginTextQuote,
  PluginSyncRouteTarget,
  PluginVideoDrmSpec,
  PluginVideoPlaySpec,
  PluginVideoPlayerState,
  PluginVideoSubtitleResolved,
  PluginVideoTrackResolved,
  PluginVideoTrackSourceUpdate
} from './PluginHostPort';

export interface PluginLogEntry {
  timestamp: number;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface PluginNetworkTrace {
  timestamp: number;
  method: string;
  url: string;
  status: number;
  durationMs: number;
  error?: string;
  /** 谁发的：缺省为插件自己的 qingye.http；source.search / source.explore / source.cover 为宿主替插件代发。 */
  via?: string;
  /** 宿主代发时的书源名等补充说明。 */
  note?: string;
  /** 重定向链中的第几跳（0 起）；只有一跳时省略。 */
  hop?: number;
  /** 3xx 的 Location（已脱敏）。 */
  location?: string;
  /** 与请求地址不同的最终地址（已脱敏）。 */
  finalUrl?: string;
  /** 响应头（已脱敏：Cookie / 授权类整值隐去，单值截断，最多 40 个）。 */
  responseHeaders?: Record<string, string>;
  /** HTTP / WebView（宿主代发时）。 */
  transport?: string;
}

export interface HostCallResult {
  metaJson: string;
  bytes?: Uint8Array;
}

export interface HostDispatchOptions {
  /** 是否处于用户前台交互上下文；后台管道传 false 时禁止弹出系统保存/分享框。 */
  interactive?: boolean;
  /** 正在正文处理链里（contentProcessor 或它的补全函数）。 */
  contentPipeline?: boolean;
  /** 后台脚本的这一次调用；面板直接发起的没有。 */
  run?: PluginRunContext;
}

export interface PluginRunContext {
  id: string;
  /** 到这个时刻还没跑完就会被中止。 */
  deadlineAt: number;
  cancel: PluginCancelToken;
}

const METHOD_REQUIRED_PERMISSION: ReadonlyMap<string, PluginPermission> = new Map<string, PluginPermission>([
  ['secrets.get', 'secrets'],
  ['secrets.set', 'secrets'],
  ['kv.get', 'storage'],
  ['kv.set', 'storage'],
  ['kv.delete', 'storage'],
  ['kv.keys', 'storage'],
  ['kv.deletePrefix', 'storage'],
  ['kv.usage', 'storage'],
  ['kv.getMany', 'storage'],
  ['kv.setMany', 'storage'],
  ['kv.deleteMany', 'storage'],
  ['cache.get', 'storage'],
  ['cache.getMany', 'storage'],
  ['cache.set', 'storage'],
  ['cache.setMany', 'storage'],
  ['cache.delete', 'storage'],
  ['cache.clear', 'storage'],
  ['cache.usage', 'storage'],
  ['fs.writeText', 'storage'],
  ['fs.writeBytes', 'storage'],
  ['fs.appendBytes', 'storage'],
  ['fs.mkdir', 'storage'],
  ['fs.rename', 'storage'],
  ['fs.remove', 'storage'],
  ['http.request', 'network'],
  ['http.batch', 'network'],
  ['http.clearCookies', 'network'],
  ['http.cookieNames', 'network'],
  ['http.cancel', 'network'],
  ['http.download', 'network'],
  ['http.open', 'network'],
  ['http.read', 'network'],
  ['http.close', 'network'],
  ['http.batchOpen', 'network'],
  ['http.batchNext', 'network'],
  ['ws.open', 'network'],
  ['ws.send', 'network'],
  ['ws.read', 'network'],
  ['ws.close', 'network'],
  ['network.requestDomain', 'network'],
  ['network.grantedDomains', 'network'],
  ['network.revokeDomain', 'network'],
  ['reader.getBookContext', 'bookshelf.read'],
  ['reader.getLastBookContext', 'bookshelf.read'],
  ['reader.getToc', 'bookshelf.read'],
  ['reader.getBookInfo', 'bookshelf.read'],
  ['reader.getChapterText', 'reader.content'],
  ['reader.peekChapters', 'reader.content'],
  ['bookshelf.list', 'bookshelf.list'],
  ['bookshelf.openBook', 'bookshelf.list'],
  ['bookshelf.has', 'bookshelf.read'],
  ['bookshelf.getReadingStats', 'bookshelf.stats'],
  ['bookshelf.getReadingSessions', 'bookshelf.stats'],
  ['reader.invalidateContent', 'reader.content'],
  ['reader.setStyleRules', 'reader.style'],
  ['reader.getStyleRules', 'reader.style'],
  ['reader.pickFont', 'reader.style'],
  ['reader.getContentTask', 'reader.content'],
  ['reader.getAnnotations', 'annotations.read'],
  ['reader.listAnnotations', 'annotations.list'],
  ['reader.addAnnotation', 'annotations.write'],
  ['reader.deleteAnnotation', 'annotations.write'],
  ['reader.addAnnotations', 'annotations.write'],
  ['reader.deleteAnnotations', 'annotations.write'],
  ['reader.updateAnnotation', 'annotations.write'],
  ['reader.updateAnnotations', 'annotations.write'],
  ['reader.getBookmarks', 'annotations.read'],
  ['reader.addBookmark', 'annotations.write'],
  ['ui.verifyWeb', 'webview.verify'],
  ['ui.loginWeb', 'webview.verify'],
  ['ui.pickFile', 'file.import'],
  ['ui.saveFile', 'file.export'],
  ['ui.share', 'file.export'],
  ['ui.copyText', 'clipboard.write'],
  ['ui.readText', 'clipboard.read'],
  ['ui.openUrl', 'ui.openUrl'],
  ['ui.tabs.getBottomBar', 'ui.tabs'],
  ['ui.tabs.isMounted', 'ui.tabs'],
  ['ui.tabs.openSettings', 'ui.tabs'],
  ['source.getSummary', 'source.manage'],
  ['source.openRoute', 'source.manage'],
  ['source.list', 'source.read'],
  ['source.exploreMenus', 'source.read'],
  ['source.exploreFilters', 'source.read'],
  ['source.setExploreFilter', 'source.read'],
  ['source.explore', 'source.read'],
  ['source.search', 'source.read'],
  ['source.openBook', 'source.read'],
  ['plugin.getSummary', 'plugin.manage'],
  ['plugin.openRoute', 'plugin.manage'],
  ['plugin.install', 'plugin.manage'],
  ['sync.getSummary', 'sync.manage'],
  ['sync.openRoute', 'sync.manage'],
  ['sync.syncNow', 'sync.manage'],
  ['account.getSummary', 'account.manage'],
  ['account.openRoute', 'account.manage'],
  ['account.logout', 'account.manage'],
  ['mimo.getSummary', 'mimo.manage'],
  ['mimo.openRoute', 'mimo.manage'],
  ['mimo.setEnabled', 'mimo.manage'],
  ['mimo.clearCache', 'mimo.manage'],
  ['cast.getSummary', 'cast.manage'],
  ['cast.openRoute', 'cast.manage'],
  ['cast.setEnabled', 'cast.manage'],
  ['aiSuperRes.getSummary', 'ai.superres.manage'],
  ['aiSuperRes.openRoute', 'ai.superres.manage'],
  ['aiColor.getSummary', 'ai.color.manage'],
  ['aiColor.openRoute', 'ai.color.manage'],
  ['aiTranslate.getSummary', 'ai.translate.manage'],
  ['aiTranslate.openRoute', 'ai.translate.manage'],
  ['aiSubtitle.getSummary', 'ai.subtitle.manage'],
  ['aiSubtitle.openRoute', 'ai.subtitle.manage'],
  ['eyeTurn.getSummary', 'ai.eyeturn.manage'],
  ['eyeTurn.openRoute', 'ai.eyeturn.manage'],
  ['speech.speak', 'speech'],
  ['speech.stop', 'speech'],
  ['speech.getState', 'speech'],
  ['speech.getVoices', 'speech'],
  ['tts.refreshVoices', 'tts'],
  ['audio.ambient.play', 'audio.ambient'],
  ['audio.ambient.setVolume', 'audio.ambient'],
  ['audio.ambient.setMasterVolume', 'audio.ambient'],
  ['audio.ambient.pause', 'audio.ambient'],
  ['audio.ambient.resume', 'audio.ambient'],
  ['audio.ambient.stop', 'audio.ambient'],
  ['audio.ambient.setFollowPrimary', 'audio.ambient'],
  ['audio.ambient.setTimer', 'audio.ambient'],
  ['audio.ambient.getState', 'audio.ambient'],
  ['audio.player.play', 'audio.playback'],
  ['audio.player.pause', 'audio.playback'],
  ['audio.player.resume', 'audio.playback'],
  ['audio.player.toggle', 'audio.playback'],
  ['audio.player.stop', 'audio.playback'],
  ['audio.player.seek', 'audio.playback'],
  ['audio.player.seekBy', 'audio.playback'],
  ['audio.player.next', 'audio.playback'],
  ['audio.player.previous', 'audio.playback'],
  ['audio.player.jumpTo', 'audio.playback'],
  ['audio.player.setQueue', 'audio.playback'],
  ['audio.player.setSpeed', 'audio.playback'],
  ['audio.player.setTimer', 'audio.playback'],
  ['audio.player.setVolume', 'audio.playback'],
  ['audio.player.updateTrackSource', 'audio.playback'],
  ['audio.player.getState', 'audio.playback'],
  ['audio.player.setLevelSampling', 'audio.playback'],
  ['video.player.play', 'video.playback'],
  ['video.player.pause', 'video.playback'],
  ['video.player.resume', 'video.playback'],
  ['video.player.toggle', 'video.playback'],
  ['video.player.stop', 'video.playback'],
  ['video.player.seek', 'video.playback'],
  ['video.player.seekBy', 'video.playback'],
  ['video.player.next', 'video.playback'],
  ['video.player.previous', 'video.playback'],
  ['video.player.jumpTo', 'video.playback'],
  ['video.player.setQueue', 'video.playback'],
  ['video.player.setSpeed', 'video.playback'],
  ['video.player.setMuted', 'video.playback'],
  ['video.player.setSubtitles', 'video.playback'],
  ['video.player.updateTrackSource', 'video.playback'],
  ['video.player.getState', 'video.playback']
]);

/** kv / cache 批量接口一次最多多少个键。 */
const MAX_BATCH_KEYS: number = 500;
const MAX_PLUGIN_TOC_ENTRIES: number = 20000;
const MAX_PLUGIN_SHELF_PAGE: number = 500;
const MAX_PLUGIN_PEEK_CHAPTERS: number = 10;
const DAY_MS: number = 24 * 3600 * 1000;
const DEFAULT_READING_RANGE_DAYS: number = 30;
/** 按天合计的结果小，放宽到三年；会话是逐条记录并出来的，只给一个季度。 */
const MAX_READING_STATS_DAYS: number = 1100;
const MAX_READING_SESSION_DAYS: number = 92;
const MAX_READING_SESSION_PAGE: number = 500;
const MAX_ANNOTATION_PAGE: number = 500;
const MAX_ANNOTATION_BATCH: number = 200;
const MAX_STYLE_RULES: number = 20;
const MAX_STYLE_PATTERN: number = 300;
const MAX_QUOTE_CHARS: number = 2000;
const MAX_QUOTE_CONTEXT: number = 64;

/** 整组检查 reader.setStyleRules 的规则：有一条不对就整组拒绝，原来的继续用。 */
export function parseStyleRules(raw: unknown): PluginStyleRule[] {
  if (!Array.isArray(raw)) throw new Error('reader.setStyleRules 需要规则数组');
  if (raw.length > MAX_STYLE_RULES) throw new Error(`正文样式规则最多 ${MAX_STYLE_RULES} 条`);
  const ids = new Set<string>();
  return raw.map((item: unknown, index: number): PluginStyleRule => {
    const label = `第 ${index + 1} 条样式规则`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(`${label}必须是对象`);
    const record = item as Record<string, unknown>;
    const id = typeof record['id'] === 'string' ? (record['id'] as string).trim() : '';
    if (!/^[\w.-]{1,64}$/.test(id)) throw new Error(`${label}的 id 只能用字母、数字、下划线、点和短横线，最多 64 个字符`);
    if (ids.has(id)) throw new Error(`样式规则的 id 重复：${id}`);
    ids.add(id);
    // 整个不写 pattern：这条规则只给正文处理函数返回的 styleRanges 用。写了就不能是空的，免得漏填了自己不知道。
    const rawPattern = record['pattern'];
    const ranged = rawPattern === undefined || rawPattern === null;
    const pattern = typeof rawPattern === 'string' ? rawPattern : '';
    if (!ranged && (!pattern.trim() || pattern.length > MAX_STYLE_PATTERN)) {
      throw new Error(`样式规则 ${id} 的 pattern 不能为空，最多 ${MAX_STYLE_PATTERN} 个字符；只按 styleRanges 使用的规则不要写 pattern`);
    }
    try {
      new RegExp(pattern, 'g');
    } catch (error) {
      throw new Error(`样式规则 ${id} 的正则写错了：${error instanceof Error ? error.message : String(error)}`);
    }
    const rule: PluginStyleRule = { id, pattern, crossParagraph: record['crossParagraph'] === true };
    const amount = (key: string, min: number, max: number, whole: boolean): number | undefined => {
      const value = record[key];
      if (value === undefined || value === null) return undefined;
      if (typeof value !== 'number' || !(value >= min && value <= max) || (whole && !Number.isInteger(value))) {
        throw new Error(`样式规则 ${id} 的 ${key} 须是 ${min}–${max} 的${whole ? '整数' : '数'}`);
      }
      return value;
    };
    const color = (key: string): string | undefined => {
      const value = record[key];
      if (value === undefined || value === null) return undefined;
      if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) {
        throw new Error(`样式规则 ${id} 的 ${key} 须写成 #RRGGBB`);
      }
      return value.toUpperCase();
    };
    rule.weight = amount('weight', 100, 900, true);
    rule.sizeScale = amount('sizeScale', 0.7, 1.6, false);
    rule.indent = amount('indent', 0, 4, true);
    const align = record['align'];
    if (align !== undefined && align !== null) {
      if (align !== 'left' && align !== 'center' && align !== 'right') {
        throw new Error(`样式规则 ${id} 的 align 须是 left、center 或 right`);
      }
      rule.align = align;
    }
    rule.color = color('color');
    rule.colorDark = color('colorDark');
    rule.highlight = color('highlight');
    rule.highlightDark = color('highlightDark');
    const fontId = record['fontId'];
    // 空串是用户选了“跟随正文”，和没写一样。
    if (fontId !== undefined && fontId !== null && fontId !== '') {
      if (typeof fontId !== 'string' || !/^[\w-]{1,64}$/.test(fontId)) {
        throw new Error(`样式规则 ${id} 的 fontId 须是 reader.pickFont 返回的标识`);
      }
      rule.fontId = fontId;
    }
    if ((rule.colorDark && !rule.color) || (rule.highlightDark && !rule.highlight)) {
      throw new Error(`样式规则 ${id} 只写了深色的颜色，还要写浅色的`);
    }
    // 用户选了“跟随正文”（fontId 为空串）的规则可能再没有别的样式：留着，不因此拒绝整组。
    if (rule.weight === undefined && rule.sizeScale === undefined && rule.indent === undefined && !rule.align &&
      !rule.color && !rule.highlight && typeof fontId !== 'string') {
      throw new Error(`样式规则 ${id} 没有写任何样式`);
    }
    return rule;
  });
}

/** 数字参数取整并夹在范围内；没给或不是数字时用默认值。 */
export function clampPluginInteger(raw: unknown, fallback: number, min: number, max: number): number {
  const value = raw === undefined || raw === null || raw === '' ? NaN : Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

/** bookshelf.openBook 的 quote；前后文只留挨着原文的那一截。 */
export function normalizePluginTextQuote(raw: unknown): PluginTextQuote | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('quote 必须是对象');
  const record = raw as Record<string, unknown>;
  const text = typeof record['text'] === 'string' ? (record['text'] as string).trim() : '';
  if (!text || text.length > MAX_QUOTE_CHARS) throw new Error(`quote.text 不能为空，最多 ${MAX_QUOTE_CHARS} 个字符`);
  const start = record['startOffset'];
  if (start !== undefined && start !== null && (typeof start !== 'number' || !Number.isInteger(start) || start < 0)) {
    throw new Error('quote.startOffset 须是非负整数');
  }
  return {
    text,
    prefix: typeof record['prefix'] === 'string' ? (record['prefix'] as string).slice(-MAX_QUOTE_CONTEXT) : '',
    suffix: typeof record['suffix'] === 'string' ? (record['suffix'] as string).slice(0, MAX_QUOTE_CONTEXT) : '',
    startOffset: typeof start === 'number' ? start : -1
  };
}

export function normalizePluginBookUrl(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

function normalizePluginTimestamp(raw: unknown, label: string, fallback: number): number {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > 8.64e15) {
    throw new Error(`${label} 必须是毫秒时间戳`);
  }
  return Math.floor(raw);
}

/** 阅读统计的时间范围：to 省略为现在，from 省略为再往前 30 天。 */
export function normalizePluginReadingRange(rawFrom: unknown, rawTo: unknown, method: string, maxDays: number): number[] {
  const to = normalizePluginTimestamp(rawTo, `${method} 的 to`, Date.now() + 1);
  const from = normalizePluginTimestamp(rawFrom, `${method} 的 from`, Math.max(0, to - DEFAULT_READING_RANGE_DAYS * DAY_MS));
  if (from >= to) throw new Error(`${method} 的 from 必须早于 to`);
  if (to - from > maxDays * DAY_MS) throw new Error(`${method} 一次最多查 ${maxDays} 天`);
  return [from, to];
}

/** 章节序号列表：去重、保持顺序，一次最多 10 章。 */
export function normalizePluginChapterIndexes(raw: unknown): number[] {
  const out: number[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const index = item === undefined || item === null || item === '' ? NaN : Number(item);
    if (!Number.isInteger(index) || index < 0) throw new Error('chapterIndex 必须是非负整数');
    if (out.indexOf(index) < 0) out.push(index);
  }
  if (out.length === 0) throw new Error('需要给出章节序号');
  if (out.length > MAX_PLUGIN_PEEK_CHAPTERS) throw new Error(`一次最多读取 ${MAX_PLUGIN_PEEK_CHAPTERS} 章`);
  return out;
}
const MAX_CLIPBOARD_TEXT_CHARS: number = 1024 * 1024;
export const MAX_HTTP_SLICE_BYTES: number = 16 * 1024 * 1024;
export const DEFAULT_HTTP_SLICE_BYTES: number = 256 * 1024;
export const MAX_PLUGIN_INSTALL_PACKAGE_BYTES: number = 64 * 1024 * 1024;
const PLUGIN_ID_RE: RegExp = /^[a-z0-9][a-z0-9._-]{2,63}$/;
const PLUGIN_MANAGER_ROUTE_TARGETS: ReadonlySet<string> = new Set<string>([
  'PluginManager',
  'PluginInstall',
  'PluginSettings',
  'PluginDebug'
]);

export function classifyPluginInstallError(err: unknown): PluginInstallErrorCode {
  const msg = err instanceof Error ? err.message : String(err || '');
  if (/自我升级|升级自身|自行升级|self_upgrade/i.test(msg)) return 'self_upgrade_forbidden';
  if (/签名|signature|Ed25519|公钥/i.test(msg)) return 'signature_mismatch';
  if (/降级|版本低于|downgrade/i.test(msg)) return 'downgrade_forbidden';
  if (/上限|体积|过大|配额|文件数|quota|too large|64\s*MiB|128\s*MiB/i.test(msg)) return 'quota_exceeded';
  if (/白名单|局域网|回环|network\.lan|network|SSRF|重定向|解析到|HTTP\s*[45]\d\d|网络请求失败|超时/i.test(msg)) return 'network_blocked';
  if (/不支持的插件\s*runtime|formatVersion|请升级应用|unsupported_runtime/i.test(msg)) return 'unsupported_runtime';
  if (/正在进行|busy/i.test(msg)) return 'busy';
  return 'invalid_package';
}

function normalizePluginManagerRouteTarget(raw: unknown): PluginManagerRouteTarget {
  const target = String(raw ?? '').trim();
  if (!PLUGIN_MANAGER_ROUTE_TARGETS.has(target)) {
    throw new Error(`不支持的插件管理目标页面: ${target}`);
  }
  return target as PluginManagerRouteTarget;
}

function normalizeOptionalPluginId(raw: unknown, required: boolean, label: string): string {
  const id = String(raw ?? '').trim();
  if (!id) {
    if (required) throw new Error(`${label} 必须提供目标 pluginId`);
    return '';
  }
  if (!PLUGIN_ID_RE.test(id)) {
    throw new Error(`${label} 的 pluginId 格式无效: ${id}`);
  }
  return id;
}
const MIN_AUDIO_LEVEL_INTERVAL_MS: number = 60;
const MAX_AUDIO_LEVEL_INTERVAL_MS: number = 1000;
const DEFAULT_AUDIO_LEVEL_INTERVAL_MS: number = 100;

interface NormalizedHttpSliceOptions {
  maxBytes?: number;
  truncateOnLimit: boolean;
  returnPartialOnTimeout: boolean;
}

/** 同一插件对同一主机的请求最小间隔上限：超过 30 秒的节流应由插件自己排期。 */
const MAX_HTTP_MIN_INTERVAL_MS: number = 30000;
/** 节流排队最长等多久；再往后排说明请求堆得太多，直接报错让插件降速，免得调用方卡死。 */
// 小于宿主调用默认墙钟（60 秒）：排得比调用本身还久的请求，调用方已经超时走了，再发出去没有意义。
const MAX_HTTP_THROTTLE_WAIT_MS: number = 50000;
/** qingye.sleep 单次上限；只计墙钟（宿主调用期间不计 CPU 预算），总时长仍受 handler 的墙钟超时约束。 */
const MAX_PLUGIN_SLEEP_MS: number = 10000;

const MAX_LOGIN_WEB_NAMES: number = 20;
const MAX_LOGIN_WEB_VALUE_CHARS: number = 8192;

export interface NormalizedLoginWebRequest {
  url: string;
  cookieUrl: string;
  cookieNames: string[];
  storageKeys: string[];
  callbackUrlPrefix: string;
}

function normalizeLoginWebNames(raw: unknown, label: string, pattern: RegExp): string[] {
  if (raw === undefined || raw === null) return [];
  const list: unknown[] = Array.isArray(raw) ? raw : [raw];
  if (list.length > MAX_LOGIN_WEB_NAMES) {
    throw new Error(`ui.loginWeb 的 ${label} 最多 ${MAX_LOGIN_WEB_NAMES} 个`);
  }
  const out: string[] = [];
  for (const item of list) {
    const name = typeof item === 'string' ? item.trim() : '';
    if (!name || !pattern.test(name)) {
      throw new Error(`ui.loginWeb 的 ${label} 含无效名称：${String(item).slice(0, 40)}`);
    }
    if (out.indexOf(name) < 0) out.push(name);
  }
  return out;
}

/**
 * ui.loginWeb 的参数：登录地址与取 Cookie 的地址都要过白名单；必须点名要哪些 Cookie / 存储键（不支持「全部」），
 * 这样插件只拿到它说明过的凭据。
 */
const LOGIN_WEB_COOKIE_NAME: RegExp = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/;

export function normalizeLoginWebRequest(manifest: PluginManifest, meta: Record<string, unknown>): NormalizedLoginWebRequest {
  const url = String(meta['url'] || '').trim();
  assertPluginUrlPermitted(manifest, url);
  const cookieUrlRaw = typeof meta['cookieUrl'] === 'string' ? meta['cookieUrl'].trim() : '';
  if (cookieUrlRaw) assertPluginUrlPermitted(manifest, cookieUrlRaw);
  const cookieNames = normalizeLoginWebNames(meta['cookieNames'], 'cookieNames', LOGIN_WEB_COOKIE_NAME);
  const storageKeys = normalizeLoginWebNames(meta['storageKeys'], 'storageKeys', /^[^\u0000-\u001f\u007f]{1,128}$/);
  if (cookieNames.length === 0 && storageKeys.length === 0) {
    throw new Error('ui.loginWeb 需要 cookieNames 或 storageKeys，写明要取回哪些登录凭据');
  }
  const prefix = typeof meta['callbackUrlPrefix'] === 'string' ? meta['callbackUrlPrefix'].trim() : '';
  if (prefix && (!/^[a-z][a-z0-9+.-]*:\/\//i.test(prefix) || /^(javascript|data|file|vbscript):/i.test(prefix))) {
    throw new Error('ui.loginWeb 的 callbackUrlPrefix 必须是合法且安全的 URL 前缀');
  }
  return { url, cookieUrl: cookieUrlRaw || url, cookieNames, storageKeys, callbackUrlPrefix: prefix };
}

/** 窗口里看到了哪些 Cookie：只给名字，方便插件弄清该点名要哪几个。 */
function seenCookieNames(source: Record<string, string> | undefined): string[] {
  return source ? Object.keys(source).filter((name: string): boolean => LOGIN_WEB_COOKIE_NAME.test(name)).slice(0, 100) : [];
}

/** 只留点名要的键，值截断；宿主多给的一概丢掉。 */
function pickLoginWebValues(source: Record<string, string> | undefined, names: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  if (!source) return out;
  for (const name of names) {
    if (!Object.prototype.hasOwnProperty.call(source, name)) continue;
    const value = source[name];
    if (typeof value !== 'string') continue;
    out[name] = value.length > MAX_LOGIN_WEB_VALUE_CHARS ? value.slice(0, MAX_LOGIN_WEB_VALUE_CHARS) : value;
  }
  return out;
}

/** 清单的副本，domains 追加若干条（运行时授权的域名）；没有可追加的就原样返回。 */
export function manifestWithDomains(manifest: PluginManifest, extraDomains: string[]): PluginManifest {
  if (!extraDomains || extraDomains.length === 0) return manifest;
  const extended: PluginManifest = { ...manifest, domains: manifest.domains.concat(extraDomains) };
  return extended;
}

/** 每个插件最多保留多少个运行时授权域名。 */
export const MAX_PLUGIN_DOMAIN_GRANTS: number = 32;

/**
 * network.requestDomain 的目标：可以是完整地址（取其主机与端口）或 `host[:port]`。
 * 只接受具体域名——不接受通配、IP 字面量与本机 / 局域网主机（后两者需 network.lan）。返回 `host` 或 `host:port`。
 */
export function normalizeGrantableDomain(raw: unknown, allowLan: boolean): string {
  let text = String(raw ?? '').trim();
  if (!text || text.length > 300) {
    throw new Error('network.requestDomain 需要一个域名，如 mirror.example.org');
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    const parsed = parsePluginUrl(text);
    text = parsed.hostPort;
  } else if (/[\/?#@\s]/.test(text)) {
    throw new Error(`"${text.slice(0, 64)}" 不是有效的域名`);
  }
  const hp = splitHostPort(text);
  const host = hp.host;
  if (host.includes('*')) {
    throw new Error('运行时授权只接受具体域名，不支持通配符');
  }
  if (!host || host.length > 253 || !/^[a-z0-9.-]+$/.test(host) || !host.includes('.') ||
    host.split('.').some((label: string): boolean => !label || label.length > 63 || label.startsWith('-') || label.endsWith('-'))) {
    if (!(allowLan && isIpLiteralHost(host))) {
      throw new Error(`"${host.slice(0, 64)}" 不是有效的域名`);
    }
  }
  if (hp.port && (!/^\d{1,5}$/.test(hp.port) || Number(hp.port) < 1 || Number(hp.port) > 65535)) {
    throw new Error(`端口 "${hp.port}" 无效`);
  }
  const value = hp.port ? `${host}:${hp.port}` : host;
  if (!allowLan && (isIpLiteralHost(host) || isPrivateOrLoopbackHost(value))) {
    throw new Error('IP 地址与本机 / 局域网主机不能运行时授权（需在清单声明 network.lan 并写进 domains）');
  }
  return value;
}

/** http.request / http.batch 的 minIntervalMs：0（默认，不节流）到 30000 毫秒。 */
export function normalizeHttpMinInterval(raw: unknown, label: string): number {
  if (raw === undefined || raw === null || raw === '') return 0;
  const value = Number(raw);
  if (typeof raw === 'boolean' || !Number.isFinite(value) || value < 0 || value > MAX_HTTP_MIN_INTERVAL_MS) {
    throw new Error(`${label} 必须是 0-${MAX_HTTP_MIN_INTERVAL_MS} 的毫秒数`);
  }
  return Math.floor(value);
}

/** qingye.sleep(ms)：0-10000 毫秒。 */
export function normalizePluginSleepMs(raw: unknown): number {
  const value = Number(raw);
  if (raw === undefined || raw === null || typeof raw === 'boolean' || !Number.isFinite(value) ||
    value < 0 || value > MAX_PLUGIN_SLEEP_MS) {
    throw new Error(`sleep 的时长必须是 0-${MAX_PLUGIN_SLEEP_MS} 毫秒`);
  }
  return Math.floor(value);
}

/** getMany / setMany / deleteMany 的键列表。 */
function normalizeKeyList(raw: unknown, label: string): string[] {
  if (!Array.isArray(raw)) throw new Error(`${label} 需要键名数组`);
  if (raw.length > MAX_BATCH_KEYS) throw new Error(`${label} 一次最多 ${MAX_BATCH_KEYS} 个键`);
  return raw.map((key: unknown): string => String(key ?? '')).filter((key: string): boolean => key.length > 0);
}

/** setMany 的键值对象；空键名报错，整批不写。 */
function normalizeEntryMap(raw: unknown, label: string): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${label} 需要键值对象`);
  const entries = raw as Record<string, unknown>;
  const keys = Object.keys(entries);
  if (keys.length > MAX_BATCH_KEYS) throw new Error(`${label} 一次最多 ${MAX_BATCH_KEYS} 个键`);
  if (keys.some((key: string): boolean => !key)) throw new Error(`${label} 键名无效`);
  return entries;
}

/** 没拿到响应的请求：http.batch 的失败项，以及 throwOnError: false 的 http.request。 */
function httpFailureEntry(err: unknown, startedAt: number): Record<string, unknown> {
  return {
    ok: false,
    status: 0,
    headers: {},
    text: '',
    finalUrl: '',
    durationMs: Date.now() - startedAt,
    error: err instanceof Error ? err.message : String(err),
    errorCode: pluginHttpErrorCode(err)
  };
}

function cacheKey(raw: unknown): string {
  const key = String(raw ?? '');
  if (!key || key.length > 512) throw new Error('cache 键名须为 1-512 个字符');
  return key;
}

/** http 的 cookieMode：jar（默认）用插件的 Cookie 库，manual 只发插件自己写在 headers 里的 Cookie。 */
function usesCookieJar(raw: unknown, label: string): boolean {
  if (raw === undefined || raw === null || raw === '' || raw === 'jar') return true;
  if (raw === 'manual') return false;
  throw new Error(`${label} 的 cookieMode 只能是 "jar" 或 "manual"`);
}

/** 一次读最多等多久。后台脚本读的时候整个 handler 停在那里，不宜太长。 */
const MAX_NET_READ_WAIT_MS: number = 30000;
const DEFAULT_NET_READ_WAIT_MS: number = 10000;
const MAX_NET_READ_BYTES: number = 1024 * 1024;
const MAX_STREAM_TOTAL_BYTES: number = 64 * 1024 * 1024;
const DEFAULT_STREAM_TOTAL_BYTES: number = 16 * 1024 * 1024;
const MAX_DOWNLOAD_BYTES: number = 256 * 1024 * 1024;
const DEFAULT_DOWNLOAD_BYTES: number = 64 * 1024 * 1024;
const MAX_STREAM_LIFETIME_MS: number = 600000;
const DEFAULT_STREAM_LIFETIME_MS: number = 120000;
const MAX_BATCH_STREAM_REQUESTS: number = 256;
const MAX_WS_MESSAGE_BYTES: number = 4 * 1024 * 1024;

type HttpStreamMode = 'text' | 'bytes' | 'sse';

function boundedInt(raw: unknown, label: string, min: number, max: number, fallback: number): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const value = Number(raw);
  if (typeof raw === 'boolean' || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${label} 必须是 ${min}-${max} 之间的数`);
  }
  return Math.floor(value);
}

function normalizeStreamMode(raw: unknown): HttpStreamMode {
  if (raw === undefined || raw === null || raw === '' || raw === 'text') return 'text';
  if (raw === 'bytes' || raw === 'sse') return raw;
  throw new Error('http.stream 的 mode 只能是 "text"、"bytes" 或 "sse"');
}

/** 取消用的名字；不给就不能从别处取消。 */
function normalizeCancelKey(raw: unknown, label: string): string {
  if (raw === undefined || raw === null || raw === '') return '';
  const key = String(raw);
  if (key.length > 128) throw new Error(`${label} 的 cancelKey 最多 128 个字符`);
  return key;
}

/** 协议版本、线路与缓存三个选项；没写时请求照旧走原来的通道。 */
function applyHttpTransportOptions(req: PluginHttpRequest, meta: Record<string, unknown>, label: string): PluginHttpRequest {
  const version = meta['httpVersion'];
  if (version !== undefined && version !== null && version !== '') {
    if (String(version) !== '1.1') throw new Error(`${label} 的 httpVersion 只能是 "1.1"`);
    req.httpVersion = '1.1';
  }
  const proxy = meta['proxy'];
  if (proxy !== undefined && proxy !== null && proxy !== '' && proxy !== 'system') {
    if (proxy !== 'direct') throw new Error(`${label} 的 proxy 只能是 "system" 或 "direct"`);
    req.bypassProxy = true;
  }
  const cache = meta['cache'];
  if (cache !== undefined && cache !== null && cache !== '' && cache !== 'default') {
    if (cache !== 'no-store') throw new Error(`${label} 的 cache 只能是 "default" 或 "no-store"`);
    req.noStore = true;
  }
  return req;
}

const CHALLENGE_BODY: RegExp = /\/cdn-cgi\/challenge-platform\/|_cf_chl_opt|cf[-_]chl[-_]|cf-turnstile|challenges\.cloudflare\.com/i;

/**
 * 站点要求先过人机验证（目前只认 Cloudflare）。只看响应头里的明确标记或正文里的验证脚本，
 * 普通的 403 不算，免得插件叫用户去验证一个根本没有验证的页面。
 */
export function httpAccessSignal(status: number, headers: Record<string, string>, body: string): string {
  if (status !== 401 && status !== 403 && status !== 503) return '';
  if (/challenge/i.test(headerValue(headers, 'cf-mitigated'))) return 'challenge_required';
  if (!/cloudflare/i.test(headerValue(headers, 'server')) && !headerValue(headers, 'cf-ray')) return '';
  return CHALLENGE_BODY.test(body.slice(0, 65536)) ? 'challenge_required' : '';
}

function responseAccessSignal(resp: PluginHttpResponse): string {
  if (resp.status !== 401 && resp.status !== 403 && resp.status !== 503) return '';
  const body = resp.bytes ? new Utf8StreamDecoder().push(resp.bytes.subarray(0, 65536), true) : resp.text || '';
  return httpAccessSignal(resp.status, resp.headers, body);
}

/** ws:// 与 wss:// 地址按 http(s) 走同一套白名单、局域网与 DNS 检查。 */
export function webSocketCheckUrl(raw: unknown): string {
  const url = String(raw ?? '').trim();
  const match = /^(wss?):\/\//i.exec(url);
  if (!match) throw new Error('WebSocket 地址必须以 ws:// 或 wss:// 开头');
  return `${match[1].toLowerCase() === 'wss' ? 'https' : 'http'}${url.slice(match[1].length)}`;
}

function plainHeaders(raw: unknown): Record<string, string> | undefined {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, string> : undefined;
}

interface PluginStreamState {
  stream: PluginHttpStream;
  mode: HttpStreamMode;
  decoder: Utf8StreamDecoder;
  sse: SseParser;
  received: number;
  maxBytes: number;
}

interface PluginHttpHead {
  status: number;
  headers: Record<string, string>;
  finalUrl: string;
}

/** kv.set 的 ttlMs → 到期时刻；缺省、非数字或 ≤ 0 表示不过期，返回 0。 */
function kvExpiresAt(raw: unknown): number {
  const ttlMs = typeof raw === 'number' && Number.isFinite(raw) ? Math.floor(raw) : 0;
  return ttlMs > 0 ? Date.now() + ttlMs : 0;
}

function delayMs(ms: number): Promise<void> {
  return new Promise<void>((resolve: () => void) => {
    setTimeout(resolve, ms);
  });
}

function normalizeHttpSliceOptions(meta: Record<string, unknown>): NormalizedHttpSliceOptions {
  const truncateOnLimit = meta['truncateOnLimit'] === true;
  const returnPartialOnTimeout = meta['returnPartialOnTimeout'] === true;
  const rawMax = meta['maxBytes'];
  let maxBytes: number | undefined = undefined;
  if (rawMax !== undefined && rawMax !== null) {
    const n = Number(rawMax);
    if (!Number.isInteger(n) || n < 1 || n > MAX_HTTP_SLICE_BYTES) {
      throw new Error(`http.request 的 maxBytes 必须是 1-${MAX_HTTP_SLICE_BYTES} 之间的整数`);
    }
    maxBytes = n;
  } else if (truncateOnLimit || returnPartialOnTimeout) {
    maxBytes = DEFAULT_HTTP_SLICE_BYTES;
  }
  return { maxBytes, truncateOnLimit, returnPartialOnTimeout };
}

function normalizeAudioLevelInterval(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_AUDIO_LEVEL_INTERVAL_MS;
  return Math.max(MIN_AUDIO_LEVEL_INTERVAL_MS, Math.min(MAX_AUDIO_LEVEL_INTERVAL_MS, Math.round(n)));
}

function sanitizeUiPromptNote(raw: unknown, maxLen: number = 40): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}
/** ui.pickFile 读入内存的上限：字节经面板 RPC 以 ArrayBuffer 回传（单次 32 MiB），读入内存仍按 10 MiB 收口，更大的文件请用 saveTo。 */
export const MAX_PICK_FILE_INLINE_BYTES: number = 10 * 1024 * 1024;
/** ui.pickFile 通过 saveTo 直接复制到 data/ 的上限。 */
export const MAX_PICK_FILE_SAVE_BYTES: number = 64 * 1024 * 1024;
const MAX_PICK_FILE_EXTENSIONS: number = 32;
/** ui.pickFile({ multiple: true })：读入内存时合成一份回传，总量要在单次二进制上限（32 MiB）以内；存到 data/ 的放宽。 */
export const MAX_PICK_FILES_INLINE: number = 20;
export const MAX_PICK_FILES_SAVE: number = 100;
const MAX_PICK_FILES_INLINE_TOTAL_BYTES: number = 30 * 1024 * 1024;
const MAX_PICK_FILES_SAVE_TOTAL_BYTES: number = 1024 * 1024 * 1024;
/** ui.pickFile({ folder: true })：一个文件夹里最多导入多少个；没导入的最多列出多少条。 */
export const MAX_PICK_FOLDER_FILES: number = 500;
const MAX_PICK_FOLDER_SKIPPED: number = 200;

/** 多选存盘的文件名：序号加原名，去掉路径分隔与控制字符，太长时留住扩展名。 */
export function pickedFileSaveName(index: number, name: string): string {
  const clean = String(name || '').replace(/[\u0000-\u001f\u007f\/\\:*?"<>|]/g, '_').replace(/^\.+/, '').trim() || 'file';
  const dot = clean.lastIndexOf('.');
  const ext = dot > 0 && clean.length - dot <= 16 ? clean.slice(dot) : '';
  const stem = ext ? clean.slice(0, dot) : clean;
  return `${String(index + 1).padStart(2, '0')}-${stem.slice(0, 80)}${ext}`;
}

/** 多选的数量上限；插件可以用 maxCount 再收紧。 */
function normalizePickFileMaxCount(raw: unknown, saving: boolean): number {
  const most = saving ? MAX_PICK_FILES_SAVE : MAX_PICK_FILES_INLINE;
  if (raw === undefined || raw === null) return most;
  const count = Number(raw);
  if (!Number.isInteger(count) || count < 1 || count > most) {
    throw new Error(`ui.pickFile 的 maxCount 应为 1-${most} 的整数${saving ? '' : '（配合 saveTo 可到 ' + MAX_PICK_FILES_SAVE + '）'}`);
  }
  return count;
}

/** accept 写 image/* 时展开成的扩展名：网页里能直接显示的常见格式（HEIC 等由宿主转码后交出）。 */
export const PICK_FILE_WEB_IMAGE_EXTENSIONS: string[] = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'];
/** 视为图片的扩展名：accept 全在这里面且没指定 source 时，宿主让用户在图库 / 拍照 / 文件里挑。 */
const PICK_FILE_IMAGE_EXTENSIONS: string[] = PICK_FILE_WEB_IMAGE_EXTENSIONS.concat(['heic', 'heif', 'avif']);
const PICK_FILE_IMAGE_MIME_EXTENSIONS: Record<string, string[]> = {
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/jpg': ['jpg', 'jpeg'],
  'image/webp': ['webp'],
  'image/gif': ['gif'],
  'image/bmp': ['bmp'],
  'image/heic': ['heic'],
  'image/heif': ['heif'],
  'image/avif': ['avif']
};
const PICK_FILE_SOURCES: string[] = ['file', 'image', 'camera'];

function panelOption(meta: Record<string, unknown>, key: string, allowed: string[]): string {
  const raw = meta[key];
  if (raw === undefined || raw === null || raw === '') return '';
  if (typeof raw !== 'string' || !allowed.includes(raw)) {
    throw new Error(`ui.openPanel 的 ${key} 只能是 ${allowed.map((item: string): string => `"${item}"`).join('、')}`);
  }
  return raw;
}

/** ui.openPanel 的参数：panel 与 tabId 至少给一个；外观字段与清单 homeTabs 同义，给了 tabId 就按那个页签的清单走。 */
export function normalizePanelOpenSpec(manifest: PluginManifest, meta: Record<string, unknown>): PluginPanelOpenSpec {
  const tabId = typeof meta['tabId'] === 'string' ? meta['tabId'].trim() : '';
  const tab = tabId ? (manifest.contributes.homeTabs || []).find((item: PluginHomeTabContribution): boolean => item.id === tabId) : undefined;
  if (tabId && !tab) throw new Error(`ui.openPanel 的 tabId "${tabId.slice(0, 48)}" 不在本插件的 homeTabs 里`);
  const spec: PluginPanelOpenSpec = {
    pluginId: manifest.id,
    title: String(meta['title'] || manifest.name),
    panelPath: normalizeSafePluginRelPath(tab ? tab.panel : String(meta['panel'] || '')),
    initialData: meta['data'],
    handler: meta['handler'] ? String(meta['handler']) : undefined
  };
  if (tab) spec.tabId = tab.id;
  if (panelOption(meta, 'presentation', ['auto', 'page', 'sheet']) === 'page') spec.presentation = 'page';
  const navigationStyle = panelOption(meta, 'navigationStyle', ['default', 'custom']);
  if (navigationStyle === 'custom') spec.navigationStyle = 'custom';
  const statusBar = panelOption(meta, 'statusBar', ['auto', 'light', 'dark', 'hidden']);
  if ((meta['capsule'] === false || (statusBar && statusBar !== 'auto')) && navigationStyle !== 'custom' && !tab) {
    throw new Error('ui.openPanel 的 capsule / statusBar 只在 navigationStyle 为 "custom" 时可用');
  }
  if (meta['capsule'] === false) spec.capsule = false;
  if (statusBar === 'light' || statusBar === 'dark' || statusBar === 'hidden') spec.statusBar = statusBar;
  if (panelOption(meta, 'backgroundStyle', ['opaque', 'transparent']) === 'transparent') spec.backgroundStyle = 'transparent';
  if (meta['replace'] === true) spec.replace = true;
  return spec;
}

/**
 * 把 accept 规范成小写、不带点的扩展名列表；非法项直接报错，避免静默放宽过滤。
 * 除 ".ext" 外也认图片 MIME（image/*、image/png 等，和 <input accept> 的写法一致），按上表换成扩展名。
 */
export function normalizePickFileAccept(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new Error('ui.pickFile 的 accept 必须是扩展名数组，例如 [".json", ".zip"]');
  }
  if (raw.length > MAX_PICK_FILE_EXTENSIONS) {
    throw new Error(`ui.pickFile 的 accept 最多 ${MAX_PICK_FILE_EXTENSIONS} 项`);
  }
  const out: string[] = [];
  for (const item of raw) {
    const text = String(item ?? '').trim().toLowerCase();
    if (text.includes('/')) {
      const mapped = text === 'image/*' ? PICK_FILE_WEB_IMAGE_EXTENSIONS : PICK_FILE_IMAGE_MIME_EXTENSIONS[text];
      if (!mapped) {
        throw new Error(`ui.pickFile 的 accept 项 "${String(item)}" 不受支持（支持 ".ext" 扩展名，或 image/*、image/png 等图片类型）`);
      }
      for (const ext of mapped) {
        if (!out.includes(ext)) out.push(ext);
      }
      continue;
    }
    const ext = text.replace(/^\*?\./, '');
    if (!/^[a-z0-9][a-z0-9_-]{0,15}$/.test(ext)) {
      throw new Error(`ui.pickFile 的 accept 项 "${String(item)}" 不是合法扩展名（仅支持 ".ext" 形式或图片 MIME）`);
    }
    if (!out.includes(ext)) out.push(ext);
  }
  return out;
}

/** 校验 ui.pickFile 的 source；缺省返回空串。 */
export function normalizePickFileSource(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '') return '';
  const source = String(raw).trim().toLowerCase();
  if (!PICK_FILE_SOURCES.includes(source)) {
    throw new Error('ui.pickFile 的 source 只能是 "file"、"image" 或 "camera"');
  }
  return source;
}

/** 实际从哪里选：插件指定了就按它；没指定且 accept 全是图片时让用户挑，否则用文件选择器。 */
export function resolvePickFileSource(source: string, extensions: string[]): PluginPickFileSource {
  if (source === 'image' || source === 'camera' || source === 'file') return source;
  if (extensions.length > 0 && extensions.every((ext: string) => PICK_FILE_IMAGE_EXTENSIONS.includes(ext))) {
    return 'ask';
  }
  return 'file';
}
export const MAX_PLUGIN_SEARCH_KEYWORD_CHARS: number = 100;

/** source.openSearch / source.search 的关键词：控制字符与换行折成空格、合并空白；空词或超长直接报错，不静默截断。 */
export function normalizePluginSearchKeyword(raw: unknown, method: string = 'source.openSearch'): string {
  const text = String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) {
    throw new Error(`${method} 的关键词不能为空`);
  }
  if (text.length > MAX_PLUGIN_SEARCH_KEYWORD_CHARS) {
    throw new Error(`${method} 的关键词最多 ${MAX_PLUGIN_SEARCH_KEYWORD_CHARS} 个字符`);
  }
  return text;
}

const PLUGIN_SOURCE_TOKEN_RE: RegExp = /^[A-Za-z0-9_-]{1,64}$/;
export const MAX_PLUGIN_SOURCE_SEARCH_SOURCES: number = 64;
export const MAX_PLUGIN_SOURCE_SEARCH_LIMIT: number = 200;
export const DEFAULT_PLUGIN_SOURCE_SEARCH_LIMIT: number = 60;
export const DEFAULT_PLUGIN_SOURCE_SEARCH_TIMEOUT_MS: number = 30000;
const MIN_PLUGIN_SOURCE_SEARCH_TIMEOUT_MS: number = 3000;
const MAX_PLUGIN_SOURCE_SEARCH_TIMEOUT_MS: number = 60000;
const MAX_PLUGIN_SOURCE_PAGE: number = 999;

/** source.read 各方法传入的书源 / 菜单 / 条目 id：都是宿主发出的不透明令牌，格式不对直接拒绝。 */
export function normalizePluginSourceToken(raw: unknown, label: string): string {
  const text = String(raw ?? '').trim();
  if (!PLUGIN_SOURCE_TOKEN_RE.test(text)) {
    throw new Error(`${label} 无效，请使用宿主返回的 id`);
  }
  return text;
}

export function normalizePluginSourcePage(raw: unknown, method: string): number {
  if (raw === undefined || raw === null || raw === '') return 1;
  const page = Number(raw);
  if (!Number.isInteger(page) || page < 1 || page > MAX_PLUGIN_SOURCE_PAGE) {
    throw new Error(`${method} 的 page 必须是 1-${MAX_PLUGIN_SOURCE_PAGE} 的整数`);
  }
  return page;
}

/**
 * source.openBook 的入参：条目 id，或 { book } 描述本插件内容源里的一本书；
 * 指定了章节就直接从那一章开始读，除非明确 startRead: false。
 */
export function normalizePluginSourceOpenRequest(manifest: PluginManifest,
  meta: Record<string, unknown>): PluginSourceOpenRequest {
  const request: PluginSourceOpenRequest = { itemId: '', startRead: false, chapterIndex: -1, chapterUrl: '' };
  const book = meta['book'];
  if (book !== undefined && book !== null) {
    if (typeof book !== 'object' || Array.isArray(book)) throw new Error('source.openBook 的 book 必须是对象');
    const raw = book as Record<string, unknown>;
    const name = String(raw['name'] ?? '').trim();
    const bookUrl = String(raw['bookUrl'] ?? '').trim();
    if (!name || !bookUrl) throw new Error('source.openBook 的 book 必须带 name 与 bookUrl');
    if (name.length > 200 || bookUrl.length > 4096 || JSON.stringify(raw).length > 32768) {
      throw new Error('source.openBook 的 book 内容过长');
    }
    const contentSourceId = String(raw['contentSourceId'] ?? '').trim();
    if (!resolveManifestContentSource(manifest, contentSourceId)) {
      throw new Error('source.openBook 的 book 只能是本插件自己内容源里的书，请检查 contentSourceId');
    }
    request.book = { contentSourceId, raw };
  } else {
    request.itemId = normalizePluginSourceToken(meta['itemId'], 'source.openBook 的 itemId');
  }
  if (meta['chapterIndex'] !== undefined && meta['chapterIndex'] !== null) {
    const index = Number(meta['chapterIndex']);
    if (!Number.isInteger(index) || index < 0 || index > 100000) {
      throw new Error('source.openBook 的 chapterIndex 必须是从 0 开始的整数');
    }
    request.chapterIndex = index;
  }
  request.chapterUrl = String(meta['chapterUrl'] ?? '').trim();
  if (request.chapterUrl.length > 4096) throw new Error('source.openBook 的 chapterUrl 过长');
  const wantsChapter = request.chapterIndex >= 0 || Boolean(request.chapterUrl);
  request.startRead = meta['startRead'] === undefined || meta['startRead'] === null
    ? wantsChapter : meta['startRead'] === true;
  return request;
}

/** source.search 的选项：sourceIds 限定书源（省略则搜全部已启用书源），limit 截断条数，timeoutMs 到点返回已有结果。 */
export function normalizePluginSourceSearchRequest(meta: Record<string, unknown>): PluginSourceSearchRequest {
  const keyword = normalizePluginSearchKeyword(meta['keyword'], 'source.search');
  const sourceIds: string[] = [];
  const rawIds = meta['sourceIds'];
  if (rawIds !== undefined && rawIds !== null) {
    if (!Array.isArray(rawIds)) {
      throw new Error('source.search 的 sourceIds 必须是书源 id 数组');
    }
    if (rawIds.length > MAX_PLUGIN_SOURCE_SEARCH_SOURCES) {
      throw new Error(`source.search 单次最多指定 ${MAX_PLUGIN_SOURCE_SEARCH_SOURCES} 个书源`);
    }
    for (const item of rawIds) {
      const id = normalizePluginSourceToken(item, 'source.search 的 sourceIds 项');
      if (!sourceIds.includes(id)) sourceIds.push(id);
    }
  }
  let limit = DEFAULT_PLUGIN_SOURCE_SEARCH_LIMIT;
  if (meta['limit'] !== undefined && meta['limit'] !== null) {
    limit = Number(meta['limit']);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PLUGIN_SOURCE_SEARCH_LIMIT) {
      throw new Error(`source.search 的 limit 必须是 1-${MAX_PLUGIN_SOURCE_SEARCH_LIMIT} 的整数`);
    }
  }
  let timeoutMs = DEFAULT_PLUGIN_SOURCE_SEARCH_TIMEOUT_MS;
  if (meta['timeoutMs'] !== undefined && meta['timeoutMs'] !== null) {
    const raw = Number(meta['timeoutMs']);
    if (!Number.isFinite(raw)) {
      throw new Error('source.search 的 timeoutMs 必须是数字（毫秒）');
    }
    timeoutMs = Math.round(Math.max(MIN_PLUGIN_SOURCE_SEARCH_TIMEOUT_MS, Math.min(MAX_PLUGIN_SOURCE_SEARCH_TIMEOUT_MS, raw)));
  }
  return {
    keyword,
    sourceIds,
    page: normalizePluginSourcePage(meta['page'], 'source.search'),
    limit,
    timeoutMs
  };
}

/** source.setExploreFilter 的筛选项标题与选项：书源脚本给出的显示文字，只做非空与长度校验。 */
export function normalizePluginSourceFilterText(raw: unknown, label: string, maxLen: number): string {
  const text = String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!text || text.length > maxLen) {
    throw new Error(`${label} 必须是 1-${maxLen} 个字符的文字`);
  }
  return text;
}

const MAX_PLUGIN_SOURCE_EXPLORE_FILTERS: number = 16;
const MAX_PLUGIN_SOURCE_EXPLORE_URL_CHARS: number = 512;
const MAX_PLUGIN_SOURCE_FILTER_VALUE_CHARS: number = 128;
const PLUGIN_SOURCE_FILTER_KEY_RE: RegExp = /^[A-Za-z0-9_.-]{1,32}$/;
const RESERVED_FILTER_KEYS: ReadonlySet<string> = new Set<string>(['__proto__', 'constructor', 'prototype']);

/**
 * source.explore 的 { url?, filters? }：url 是 1-512 字的分类地址（替代 menuId）；filters 至多 16 个键，
 * 键为 1-32 位字母数字点连字符下划线，值为字符串 / 数字 / 布尔（统一转成至多 128 字的字符串，空值丢弃）。
 */
export function normalizePluginSourceExploreOptions(meta: Record<string, unknown>): PluginSourceExploreOptions {
  const out: PluginSourceExploreOptions = {};
  const rawUrl = meta['url'];
  if (rawUrl !== undefined && rawUrl !== null && rawUrl !== '') {
    const url = String(rawUrl).replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (!url || url.length > MAX_PLUGIN_SOURCE_EXPLORE_URL_CHARS) {
      throw new Error(`source.explore 的 url 必须是 1-${MAX_PLUGIN_SOURCE_EXPLORE_URL_CHARS} 个字符`);
    }
    out.url = url;
  }
  const rawFilters = meta['filters'];
  if (rawFilters === undefined || rawFilters === null) return out;
  if (typeof rawFilters !== 'object' || Array.isArray(rawFilters)) {
    throw new Error('source.explore 的 filters 必须是 { 键: 值 } 对象');
  }
  const record = rawFilters as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length > MAX_PLUGIN_SOURCE_EXPLORE_FILTERS) {
    throw new Error(`source.explore 的 filters 最多 ${MAX_PLUGIN_SOURCE_EXPLORE_FILTERS} 项`);
  }
  const filters: Record<string, string> = {};
  let count = 0;
  for (const key of keys) {
    if (!PLUGIN_SOURCE_FILTER_KEY_RE.test(key) || RESERVED_FILTER_KEYS.has(key)) {
      throw new Error(`source.explore 的 filters 键 "${key.slice(0, 40)}" 无效（1-32 位字母、数字、点、连字符或下划线）`);
    }
    const value = record[key];
    if (value === undefined || value === null || value === '') continue;
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
      throw new Error(`source.explore 的 filters.${key} 只能是字符串、数字或布尔值`);
    }
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new Error(`source.explore 的 filters.${key} 不是有效数字`);
    }
    const text = String(value).replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (text.length > MAX_PLUGIN_SOURCE_FILTER_VALUE_CHARS) {
      throw new Error(`source.explore 的 filters.${key} 超过 ${MAX_PLUGIN_SOURCE_FILTER_VALUE_CHARS} 个字符`);
    }
    if (!text) continue;
    filters[key] = text;
    count++;
  }
  if (count > 0) out.filters = filters;
  return out;
}

/**
 * source.invalidate 要刷新的影子书源地址：只能是调用方清单自己声明的内容源。
 * sourceId 与宿主注入 handler 的 sourceId 相同（contentSources 每项的 id，省略时为 mediaType）；省略则刷新全部。
 */
export function resolvePluginContentSourceInvalidateTargets(manifest: PluginManifest, rawSourceId: unknown): string[] {
  const entries = getManifestShadowSourceEntries(manifest);
  if (entries.length === 0) {
    throw new Error('source.invalidate 只能刷新本插件 contentSource / contentSources 声明的内容源，当前清单没有声明');
  }
  if (rawSourceId === undefined || rawSourceId === null || rawSourceId === '') {
    return entries.map((entry) => entry.shadowUrl);
  }
  if (typeof rawSourceId !== 'string') {
    throw new Error('source.invalidate 的 sourceId 必须是字符串');
  }
  const id = rawSourceId.trim();
  const hit = entries.find((entry) => entry.sourceId === id);
  if (!hit) {
    throw new Error(`本插件没有 id 为「${id.slice(0, 32)}」的内容源`);
  }
  return [hit.shadowUrl];
}

const PLUGIN_SOURCE_READ_METHODS: ReadonlySet<string> = new Set<string>([
  'source.list', 'source.exploreMenus', 'source.exploreFilters', 'source.setExploreFilter',
  'source.explore', 'source.search', 'source.openBook'
]);

const MAX_AUDIO_QUEUE_TRACKS: number = 200;
/** 队列总条数上限：超出 200 条的部分只能是懒解析曲目（只有标题等信息，播到时才要地址）。 */
const MAX_AUDIO_QUEUE_TOTAL: number = 5000;
const MAX_AUDIO_LAZY_PAYLOAD_CHARS: number = 2048;
const AUDIO_HANDLER_RE: RegExp = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/;
const MAX_VIDEO_QUEUE_TRACKS: number = 200;
const MAX_VIDEO_SUBTITLES_PER_TRACK: number = 8;
const MAX_AUDIO_TIMER_MINUTES: number = 480;
const ALLOWED_AUDIO_EXTENSIONS: ReadonlySet<string> = new Set<string>([
  'mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'opus', 'amr', 'webm'
]);
const ALLOWED_VIDEO_EXTENSIONS: ReadonlySet<string> = new Set<string>([
  'mp4', 'm4v', 'mov', 'webm', 'mkv', 'ts', 'm3u8'
]);
const ALLOWED_SUBTITLE_EXTENSIONS: ReadonlySet<string> = new Set<string>([
  'srt', 'vtt'
]);
const ALLOWED_COVER_EXTENSIONS: ReadonlySet<string> = new Set<string>([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'
]);

function fileExtensionOf(relPath: string): string {
  const dot = relPath.lastIndexOf('.');
  return dot >= 0 ? relPath.slice(dot + 1).toLowerCase() : '';
}

function sanitizeAudioHeaders(raw: unknown, maxHeaders: number = 8): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const clean: Record<string, string> = {};
  let count = 0;
  for (const rawKey of Object.keys(obj)) {
    if (count >= maxHeaders) break;
    const key = String(rawKey || '').replace(/[\r\n\u0000-\u001f\u007f]/g, '').trim();
    const val = String(obj[rawKey] ?? '').replace(/[\r\n\u0000-\u001f\u007f]/g, '').trim();
    if (!key || !val) continue;
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key)) continue;
    if (/^(?:host|connection|content-length|transfer-encoding|keep-alive|upgrade|te|trailer|proxy-.*|sec-.*|__proto__|constructor|prototype)$/i.test(key)) {
      continue;
    }
    clean[key] = val;
    count++;
  }
  return count > 0 ? clean : undefined;
}

function extractRawSourceContainer(raw: Record<string, unknown>): Record<string, unknown> {
  const nested = raw['source'];
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    return nested as Record<string, unknown>;
  }
  return raw;
}

function validateAndParseAudioSource(
  manifest: PluginManifest,
  rawContainer: Record<string, unknown>,
  pluginDir: string,
  label: string
): PluginResolvedAudioSource {
  const src = extractRawSourceContainer(rawContainer);
  const assetPathRaw = typeof src['assetPath'] === 'string' ? src['assetPath'].trim() : '';
  const dataPathRaw = typeof src['dataPath'] === 'string' ? src['dataPath'].trim() : '';
  const urlRaw = typeof src['url'] === 'string' ? src['url'].trim() : '';
  const providedCount = (assetPathRaw ? 1 : 0) + (dataPathRaw ? 1 : 0) + (urlRaw ? 1 : 0);
  if (providedCount !== 1) {
    throw new Error(`${label} 必须在 assetPath / dataPath / url 中精确指定一项音源`);
  }

  if (assetPathRaw) {
    const rel = normalizeSafePluginRelPath(assetPathRaw);
    if (!rel.startsWith('assets/') || rel === 'assets') {
      throw new Error(`${label} 的 assetPath 必须位于插件 assets/ 目录内`);
    }
    const ext = fileExtensionOf(rel);
    if (!ALLOWED_AUDIO_EXTENSIONS.has(ext)) {
      throw new Error(`${label} 不支持的本地音频格式: .${ext || '(无扩展名)'}`);
    }
    return { kind: 'file', location: pluginDir ? `${pluginDir}/${rel}` : rel };
  }

  if (dataPathRaw) {
    const rel = normalizeSafePluginRelPath(dataPathRaw);
    if (!rel.startsWith('data/') || rel === 'data') {
      throw new Error(`${label} 的 dataPath 必须位于插件私有 data/ 目录内`);
    }
    if (!manifest.permissions.includes('storage')) {
      throw new Error(`${label} 播放 data/ 目录音频需要声明 "storage" 权限`);
    }
    const ext = fileExtensionOf(rel);
    if (!ALLOWED_AUDIO_EXTENSIONS.has(ext)) {
      throw new Error(`${label} 不支持的本地音频格式: .${ext || '(无扩展名)'}`);
    }
    return { kind: 'file', location: pluginDir ? `${pluginDir}/${rel}` : rel };
  }

  if (!manifest.permissions.includes('network')) {
    throw new Error(`${label} 播放网络音频流需要声明 "network" 权限与 domains 白名单`);
  }
  assertPluginUrlPermitted(manifest, urlRaw);
  const headers = sanitizeAudioHeaders(src['headers'] ?? rawContainer['headers']);
  return { kind: 'url', location: urlRaw, headers };
}

function validateAndParseAudioCover(
  manifest: PluginManifest,
  rawTrack: Record<string, unknown>,
  pluginDir: string,
  label: string
): PluginAudioCoverSpec | undefined {
  const assetRaw = typeof rawTrack['coverAssetPath'] === 'string' ? rawTrack['coverAssetPath'].trim() : '';
  const dataRaw = typeof rawTrack['coverDataPath'] === 'string' ? rawTrack['coverDataPath'].trim() : '';
  const urlRaw = typeof rawTrack['coverUrl'] === 'string' ? rawTrack['coverUrl'].trim() : '';
  if (!assetRaw && !dataRaw && !urlRaw) return undefined;

  if (assetRaw) {
    const rel = normalizeSafePluginRelPath(assetRaw);
    if (!rel.startsWith('assets/') || rel === 'assets') {
      throw new Error(`${label} 的 coverAssetPath 必须位于 assets/ 目录内`);
    }
    if (!ALLOWED_COVER_EXTENSIONS.has(fileExtensionOf(rel))) {
      throw new Error(`${label} 不支持的封面图片格式`);
    }
    return { kind: 'file', location: pluginDir ? `${pluginDir}/${rel}` : rel };
  }

  if (dataRaw) {
    const rel = normalizeSafePluginRelPath(dataRaw);
    if (!rel.startsWith('data/') || rel === 'data') {
      throw new Error(`${label} 的 coverDataPath 必须位于 data/ 目录内`);
    }
    if (!manifest.permissions.includes('storage')) {
      throw new Error(`${label} 读取 data/ 封面需要声明 "storage" 权限`);
    }
    if (!ALLOWED_COVER_EXTENSIONS.has(fileExtensionOf(rel))) {
      throw new Error(`${label} 不支持的封面图片格式`);
    }
    return { kind: 'file', location: pluginDir ? `${pluginDir}/${rel}` : rel };
  }

  if (!manifest.permissions.includes('network')) {
    throw new Error(`${label} 加载网络封面需要声明 "network" 权限与 domains 白名单`);
  }
  assertPluginUrlPermitted(manifest, urlRaw);
  const headers = sanitizeAudioHeaders(rawTrack['coverHeaders']);
  return { kind: 'url', location: urlRaw, headers };
}

function normalizeAudioTrackList(
  manifest: PluginManifest,
  meta: Record<string, unknown>,
  pluginDir: string
): PluginAudioTrackResolved[] {
  let rawList: unknown[] = [];
  if (Array.isArray(meta['tracks'])) {
    rawList = meta['tracks'] as unknown[];
  } else if (meta['track'] && typeof meta['track'] === 'object' && !Array.isArray(meta['track'])) {
    rawList = [meta['track']];
  } else if (meta['source'] || meta['assetPath'] || meta['dataPath'] || meta['url']) {
    rawList = [meta];
  }
  if (rawList.length === 0) {
    throw new Error('audio.player 必须提供至少 1 条音频曲目（tracks）');
  }
  if (rawList.length > MAX_AUDIO_QUEUE_TOTAL) {
    throw new Error(`audio.player 单次队列最多允许 ${MAX_AUDIO_QUEUE_TOTAL} 条曲目`);
  }

  let resolvedCount = 0;
  const tracks: PluginAudioTrackResolved[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`tracks[${i}] 必须是对象`);
    }
    const obj = item as Record<string, unknown>;
    const label = `tracks[${i}]`;
    const lazy = parseAudioLazySource(manifest, obj, label);
    const source: PluginResolvedAudioSource = lazy && !hasAudioSourceField(obj)
      ? { kind: 'url', location: '' }
      : validateAndParseAudioSource(manifest, obj, pluginDir, label);
    if (!lazy && ++resolvedCount > MAX_AUDIO_QUEUE_TRACKS) {
      throw new Error(`audio.player 带地址的曲目最多 ${MAX_AUDIO_QUEUE_TRACKS} 条，更长的队列请给曲目声明 lazySource`);
    }
    const cover = validateAndParseAudioCover(manifest, obj, pluginDir, label);
    const rawId = typeof obj['id'] === 'string' ? obj['id'].trim() : '';
    const title = String(obj['title'] || '').trim().slice(0, 120) || `第 ${i + 1} 集`;
    const durationRaw = Number(obj['durationMs']);
    const track: PluginAudioTrackResolved = {
      id: (rawId || `track_${i + 1}`).slice(0, 64),
      title,
      artist: String(obj['artist'] || '').trim().slice(0, 80),
      album: String(obj['album'] || '').trim().slice(0, 80),
      description: String(obj['description'] || '').trim().slice(0, 2000),
      durationMs: Number.isFinite(durationRaw) && durationRaw > 0 ? Math.floor(durationRaw) : 0,
      source,
      cover
    };
    if (lazy) track.lazy = lazy;
    const expiresAt = normalizeSourceExpiresAt(obj['expiresAt']);
    if (expiresAt) track.expiresAt = expiresAt;
    tracks.push(track);
  }
  return tracks;
}

function hasAudioSourceField(rawTrack: Record<string, unknown>): boolean {
  const src = extractRawSourceContainer(rawTrack);
  return Boolean(src['assetPath'] || src['dataPath'] || src['url']);
}

/** 曲目的 lazySource：{ handler, payload? }。同时给了地址时先用地址，失效或打不开再调 handler。 */
function parseAudioLazySource(manifest: PluginManifest, rawTrack: Record<string, unknown>,
  label: string): PluginAudioLazySource | undefined {
  const raw = rawTrack['lazySource'];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${label} 的 lazySource 必须是对象`);
  }
  if (manifest.runtime === 'html' || manifest.runtime === 'declarative') {
    throw new Error(`${label} 的 lazySource 需要后台脚本，runtime 为 "${manifest.runtime}" 的插件不能使用`);
  }
  const rec = raw as Record<string, unknown>;
  const handler = typeof rec['handler'] === 'string' ? rec['handler'].trim() : '';
  if (!AUDIO_HANDLER_RE.test(handler)) {
    throw new Error(`${label} 的 lazySource.handler 必须是后台脚本的函数名`);
  }
  const payload = rec['payload'];
  if (payload === undefined || payload === null) return { handler, payload: {} };
  if (typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error(`${label} 的 lazySource.payload 必须是对象`);
  }
  if (JSON.stringify(payload).length > MAX_AUDIO_LAZY_PAYLOAD_CHARS) {
    throw new Error(`${label} 的 lazySource.payload 最多 ${MAX_AUDIO_LAZY_PAYLOAD_CHARS} 个字符`);
  }
  return { handler, payload: payload as Record<string, unknown> };
}

/** 秒或毫秒时间戳 → 毫秒；无效时返回 undefined。 */
export function normalizeSourceExpiresAt(raw: unknown): number | undefined {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return n < 10_000_000_000 ? Math.floor(n * 1000) : Math.floor(n);
}

/** 定时渐弱秒数：不超过定时本身的长度。 */
function clampAudioFadeSeconds(raw: unknown, minutes: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(minutes * 60, Math.round(n));
}

function clampAudioVolume(raw: unknown, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n));
}

function clampAudioTimerMinutes(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(MAX_AUDIO_TIMER_MINUTES, Math.round(n));
}

function defaultAmbientState(pluginId: string): PluginAmbientAudioState {
  return {
    active: false,
    paused: false,
    isOwner: false,
    ownerPluginId: '',
    ownerPluginName: '',
    masterVolume: 1,
    followPrimary: false,
    timerMinutes: 0,
    timerRemainingSeconds: 0,
    tracks: []
  };
}

function defaultPlayerState(pluginId: string): PluginAudioPlayerState {
  return {
    active: false,
    isOwner: false,
    ownerPluginId: '',
    ownerPluginName: '',
    state: 'idle',
    index: -1,
    trackCount: 0,
    currentTrack: null,
    positionMs: 0,
    durationMs: 0,
    speed: 1,
    autoNext: true,
    volume: 1,
    timerMinutes: 0,
    timerRemainingSeconds: 0,
    timerFadeOutSeconds: 0,
    level: 0,
    error: '',
    errorCode: ''
  };
}

export function defaultVideoPlayerState(_pluginId: string): PluginVideoPlayerState {
  return {
    active: false,
    isOwner: false,
    ownerPluginId: '',
    ownerPluginName: '',
    state: 'idle',
    index: -1,
    trackCount: 0,
    currentTrack: null,
    positionMs: 0,
    durationMs: 0,
    bufferedMs: 0,
    speed: 1,
    muted: false,
    presentation: 'fullscreen',
    subtitleLang: '',
    expiring: false,
    error: '',
    errorCode: ''
  };
}

export function validateAndParseVideoSource(
  manifest: PluginManifest,
  rawContainer: Record<string, unknown>,
  pluginDir: string,
  label: string
): PluginResolvedAudioSource {
  const src = extractRawSourceContainer(rawContainer);
  const assetPathRaw = typeof src['assetPath'] === 'string' ? src['assetPath'].trim() : '';
  const dataPathRaw = typeof src['dataPath'] === 'string' ? src['dataPath'].trim() : '';
  const urlRaw = typeof src['url'] === 'string' ? src['url'].trim() : '';
  const providedCount = (assetPathRaw ? 1 : 0) + (dataPathRaw ? 1 : 0) + (urlRaw ? 1 : 0);
  if (providedCount !== 1) {
    throw new Error(`${label} 必须在 assetPath / dataPath / url 中精确指定一项视频源`);
  }

  if (assetPathRaw) {
    const rel = normalizeSafePluginRelPath(assetPathRaw);
    if (!rel.startsWith('assets/') || rel === 'assets') {
      throw new Error(`${label} 的 assetPath 必须位于插件 assets/ 目录内`);
    }
    const ext = fileExtensionOf(rel);
    if (!ALLOWED_VIDEO_EXTENSIONS.has(ext)) {
      throw new Error(`${label} 不支持的本地视频格式: .${ext || '(无扩展名)'}`);
    }
    return { kind: 'file', location: pluginDir ? `${pluginDir}/${rel}` : rel };
  }

  if (dataPathRaw) {
    const rel = normalizeSafePluginRelPath(dataPathRaw);
    if (!rel.startsWith('data/') || rel === 'data') {
      throw new Error(`${label} 的 dataPath 必须位于插件私有 data/ 目录内`);
    }
    if (!manifest.permissions.includes('storage')) {
      throw new Error(`${label} 播放 data/ 目录视频需要声明 "storage" 权限`);
    }
    const ext = fileExtensionOf(rel);
    if (!ALLOWED_VIDEO_EXTENSIONS.has(ext)) {
      throw new Error(`${label} 不支持的本地视频格式: .${ext || '(无扩展名)'}`);
    }
    return { kind: 'file', location: pluginDir ? `${pluginDir}/${rel}` : rel };
  }

  if (!manifest.permissions.includes('network')) {
    throw new Error(`${label} 播放网络视频流需要声明 "network" 权限与 domains 白名单`);
  }
  assertPluginUrlPermitted(manifest, urlRaw);
  const headers = sanitizeAudioHeaders(src['headers'] ?? rawContainer['headers'], 12);
  return { kind: 'url', location: urlRaw, headers };
}

function validateAndParseVideoDrm(rawDrm: unknown, label: string): PluginVideoDrmSpec | undefined {
  if (rawDrm === undefined || rawDrm === null) return undefined;
  if (typeof rawDrm !== 'object' || Array.isArray(rawDrm)) {
    throw new Error(`${label} 的 drm 必须是对象`);
  }
  const obj = rawDrm as Record<string, unknown>;
  const alg = String(obj['algorithm'] || '').trim().toLowerCase();
  if (alg !== 'cenc') {
    throw new Error(`${label} 不支持的 DRM 算法 "${alg}"（仅支持 cenc）`);
  }
  const keyHex = String(obj['keyHex'] || '').trim().toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(keyHex)) {
    throw new Error(`${label} 的 drm.keyHex 必须是 32 位十六进制字符串`);
  }
  return { algorithm: 'cenc', keyHex };
}

function validateAndParseVideoSubtitles(
  manifest: PluginManifest,
  rawList: unknown,
  pluginDir: string,
  label: string
): PluginVideoSubtitleResolved[] {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];
  const out: PluginVideoSubtitleResolved[] = [];
  const seenLangs: Set<string> = new Set();
  for (let i = 0; i < Math.min(rawList.length, MAX_VIDEO_SUBTITLES_PER_TRACK); i++) {
    const item = rawList[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const lang = String(obj['lang'] || '').trim().slice(0, 24);
    if (!lang || seenLangs.has(lang)) continue;
    const subLabel = String(obj['label'] || lang).trim().slice(0, 40) || lang;
    const assetRaw = typeof obj['assetPath'] === 'string' ? obj['assetPath'].trim() : '';
    const dataRaw = typeof obj['dataPath'] === 'string' ? obj['dataPath'].trim() : '';
    const urlRaw = typeof obj['url'] === 'string' ? obj['url'].trim() : '';
    const provided = (assetRaw ? 1 : 0) + (dataRaw ? 1 : 0) + (urlRaw ? 1 : 0);
    if (provided !== 1) {
      throw new Error(`${label}.subtitles[${i}] 必须在 assetPath / dataPath / url 中精确指定一项`);
    }
    if (assetRaw) {
      const rel = normalizeSafePluginRelPath(assetRaw);
      if (!rel.startsWith('assets/') || rel === 'assets') {
        throw new Error(`${label}.subtitles[${i}] 的 assetPath 必须位于 assets/ 目录内`);
      }
      if (!ALLOWED_SUBTITLE_EXTENSIONS.has(fileExtensionOf(rel))) {
        throw new Error(`${label}.subtitles[${i}] 仅支持 .srt 或 .vtt 字幕文件`);
      }
      seenLangs.add(lang);
      out.push({ lang, label: subLabel, kind: 'file', location: pluginDir ? `${pluginDir}/${rel}` : rel });
    } else if (dataRaw) {
      const rel = normalizeSafePluginRelPath(dataRaw);
      if (!rel.startsWith('data/') || rel === 'data') {
        throw new Error(`${label}.subtitles[${i}] 的 dataPath 必须位于 data/ 目录内`);
      }
      if (!manifest.permissions.includes('storage')) {
        throw new Error(`${label}.subtitles[${i}] 读取 data/ 字幕需要声明 "storage" 权限`);
      }
      if (!ALLOWED_SUBTITLE_EXTENSIONS.has(fileExtensionOf(rel))) {
        throw new Error(`${label}.subtitles[${i}] 仅支持 .srt 或 .vtt 字幕文件`);
      }
      seenLangs.add(lang);
      out.push({ lang, label: subLabel, kind: 'file', location: pluginDir ? `${pluginDir}/${rel}` : rel });
    } else {
      if (!manifest.permissions.includes('network')) {
        throw new Error(`${label}.subtitles[${i}] 加载网络字幕需要声明 "network" 权限与 domains 白名单`);
      }
      assertPluginUrlPermitted(manifest, urlRaw);
      seenLangs.add(lang);
      out.push({
        lang,
        label: subLabel,
        kind: 'url',
        location: urlRaw,
        headers: sanitizeAudioHeaders(obj['headers'], 8)
      });
    }
  }
  return out;
}

function normalizeVideoTrackList(
  manifest: PluginManifest,
  meta: Record<string, unknown>,
  pluginDir: string
): PluginVideoTrackResolved[] {
  let rawList: unknown[] = [];
  if (Array.isArray(meta['tracks'])) {
    rawList = meta['tracks'] as unknown[];
  } else if (meta['track'] && typeof meta['track'] === 'object' && !Array.isArray(meta['track'])) {
    rawList = [meta['track']];
  } else if (meta['source'] || meta['assetPath'] || meta['dataPath'] || meta['url']) {
    rawList = [meta];
  }
  if (rawList.length === 0) {
    throw new Error('video.player 必须提供至少 1 条视频剧集（track / tracks）');
  }
  if (rawList.length > MAX_VIDEO_QUEUE_TRACKS) {
    throw new Error(`video.player 单次队列最多允许 ${MAX_VIDEO_QUEUE_TRACKS} 条剧集`);
  }

  const tracks: PluginVideoTrackResolved[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`tracks[${i}] 必须是对象`);
    }
    const obj = item as Record<string, unknown>;
    const label = `tracks[${i}]`;
    const source = validateAndParseVideoSource(manifest, obj, pluginDir, label);
    const cover = validateAndParseAudioCover(manifest, obj, pluginDir, label);
    const drm = validateAndParseVideoDrm(obj['drm'], label);
    const subtitles = validateAndParseVideoSubtitles(manifest, obj['subtitles'], pluginDir, label);
    const rawId = typeof obj['id'] === 'string' ? obj['id'].trim() : '';
    const title = String(obj['title'] || '').trim().slice(0, 120) || `第 ${i + 1} 集`;
    const durationRaw = Number(obj['durationMs']);
    const expiresRaw = Number(obj['expiresAt']);
    tracks.push({
      id: (rawId || `video_${i + 1}`).slice(0, 64),
      title,
      artist: String(obj['artist'] || '').trim().slice(0, 80),
      album: String(obj['album'] || '').trim().slice(0, 80),
      description: String(obj['description'] || '').trim().slice(0, 2000),
      durationMs: Number.isFinite(durationRaw) && durationRaw > 0 ? Math.floor(durationRaw) : 0,
      source,
      cover,
      drm,
      expiresAt: Number.isFinite(expiresRaw) && expiresRaw > 0
        ? (expiresRaw < 10_000_000_000 ? Math.floor(expiresRaw * 1000) : Math.floor(expiresRaw))
        : 0,
      subtitles
    });
  }
  return tracks;
}

export function sanitizeExportFileName(raw: string, fallback: string = 'export.txt'): string {
  const cleaned = (raw || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[/\\:*?"<>|]/g, '_')
    .replace(/^\.+/, '')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > 120 ? cleaned.slice(0, 120) : cleaned;
}

interface ParsedPluginUrl {
  scheme: string;
  hostPort: string;
  path: string;
  query: string;
}

/**
 * 只认 http(s)，并拒绝各网络栈解析可能不一致的写法：地址里的反斜杠、空白与控制字符、
 * 以及 `user:pass@host` 形式的凭据（凭据请放在请求头里）。
 */
function parsePluginUrl(rawUrl: string): ParsedPluginUrl {
  const urlText = rawUrl.trim();
  if (/[\s\\\u0000-\u001f\u007f]/.test(urlText)) {
    throw new Error('请求地址包含空白、反斜杠或控制字符');
  }
  const m = /^(https?):\/\/([^/?#]*)([^?#]*)(\?[^#]*)?/i.exec(urlText);
  if (!m) {
    throw new Error('仅允许发起 http:// 或 https:// 请求');
  }
  const authority = m[2];
  if (!authority) {
    throw new Error('请求地址缺少主机名');
  }
  if (authority.includes('@')) {
    throw new Error('请求地址不能内嵌用户名或密码，请改用请求头传递凭据');
  }
  return { scheme: m[1].toLowerCase(), hostPort: authority, path: m[3] || '/', query: m[4] || '' };
}

function parseUrlHost(rawUrl: string): { scheme: string; hostPort: string } {
  const parsed = parsePluginUrl(rawUrl);
  return { scheme: parsed.scheme, hostPort: parsed.hostPort };
}

function urlOrigin(rawUrl: string): string {
  const parsed = parsePluginUrl(rawUrl);
  const hp = splitHostPort(parsed.hostPort);
  const defaultPort = parsed.scheme === 'https' ? '443' : '80';
  return `${parsed.scheme}://${hp.host}:${hp.port || defaultPort}`;
}

function removeDotSegments(path: string): string {
  const out: string[] = [];
  const segments = path.split('/');
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg === '.') {
      if (i === segments.length - 1) out.push('');
      continue;
    }
    if (seg === '..') {
      if (out.length > 1) out.pop();
      if (i === segments.length - 1) out.push('');
      continue;
    }
    out.push(seg);
  }
  const joined = out.join('/');
  return joined.startsWith('/') ? joined : `/${joined}`;
}

/** 把 Location 头按请求地址解析成绝对地址；协议与主机是否允许由调用方再核对。 */
/** 轨迹用：解析失败时原样返回 Location，不抛错（真正的跳转仍由 resolveRedirectLocation 判定）。 */
function resolveRedirectLocationSafe(baseUrl: string, location: string): string {
  try {
    return resolveRedirectLocation(baseUrl, location);
  } catch (_) {
    return location;
  }
}

export function resolveRedirectLocation(baseUrl: string, location: string): string {
  const loc = location.trim();
  if (!loc) throw new Error('重定向缺少目标地址');
  if (/^[a-z][a-z0-9+.-]*:/i.test(loc)) return loc;
  const base = parsePluginUrl(baseUrl);
  const prefix = `${base.scheme}://${base.hostPort}`;
  if (loc.startsWith('//')) return `${base.scheme}:${loc}`;
  const hashIdx = loc.indexOf('#');
  const noHash = hashIdx >= 0 ? loc.slice(0, hashIdx) : loc;
  if (!noHash) return `${prefix}${base.path}${base.query}`;
  if (noHash.startsWith('?')) return `${prefix}${base.path}${noHash}`;
  const qIdx = noHash.indexOf('?');
  const relPath = qIdx >= 0 ? noHash.slice(0, qIdx) : noHash;
  const relQuery = qIdx >= 0 ? noHash.slice(qIdx) : '';
  const merged = relPath.startsWith('/')
    ? relPath
    : `${base.path.slice(0, base.path.lastIndexOf('/') + 1) || '/'}${relPath}`;
  return `${prefix}${removeDotSegments(merged)}${relQuery}`;
}

/** 单个地址的白名单与局域网字面量检查；http.request 的每一跳都要过一遍。 */
export function assertPluginUrlPermitted(manifest: PluginManifest, rawUrl: string): void {
  const parsed = parseUrlHost(rawUrl);
  if (!matchesDomainAllowlist(parsed.hostPort, manifest.domains)) {
    throw new Error(`目标主机 "${parsed.hostPort}" 不在插件声明的 domains 白名单内`);
  }
  if (isPrivateOrLoopbackHost(parsed.hostPort) && !manifest.permissions.includes('network.lan')) {
    throw new Error(`禁止访问局域网或本机回环地址 "${parsed.hostPort}"（需声明 network.lan 权限）`);
  }
}

/**
 * 查询参数名像凭据的：轨迹里只留参数名。按子串认（auth_token、authToken、X-Amz-Signature、PHPSESSID、api-key 都算），
 * 宁可多遮几个普通参数；搜索词这类 q / wd / keyword 照常保留，便于排查。
 */
const TRACE_SECRET_PARAM: RegExp =
  /token|secret|passw|pwd|sign|auth|sess|credential|ticket|cookie|otp|api[-_]?key|app[-_]?key|access[-_]?key|^key$|^sig$|^sid$|^uid$|^code$|^x-amz-/i;
const TRACE_SECRET_HEADER: RegExp = /cookie|authori[sz]ation|authentication|token|secret|passw|api[-_]?key|access[-_]?key|signature|session|credential/i;
/** 值里带地址的响应头：地址部分按查询参数规则脱敏。 */
const TRACE_URL_HEADER: RegExp = /^(location|content-location|refresh|link)$/i;
const MAX_TRACE_URL_CHARS: number = 1024;
const MAX_TRACE_HEADERS: number = 40;
const MAX_TRACE_HEADER_VALUE: number = 256;

/**
 * 网络轨迹里的地址：去掉内嵌账号密码与片段，凭据类查询参数的值换成 [REDACTED]，其余参数保留（搜索为空时要看得出实际发了什么词）。
 */
export function sanitizeUrlForTrace(rawUrl: string): string {
  let text = String(rawUrl || '');
  const hashIdx = text.indexOf('#');
  if (hashIdx >= 0) text = text.slice(0, hashIdx);
  text = text.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#@]*@/i, '$1');
  // 查询串与路径里的 ;name=value（如 ;jsessionid=）都按参数处理，& 与 ; 两种分隔都认。
  text = text.replace(/([?&;])([^=&;?#]+)=([^&;#?]*)/g, (whole: string, sep: string, rawName: string): string => {
    let name = rawName;
    try {
      name = decodeURIComponent(rawName);
    } catch (_) {}
    return TRACE_SECRET_PARAM.test(name.trim()) ? `${sep}${rawName}=[REDACTED]` : whole;
  });
  return text.length > MAX_TRACE_URL_CHARS ? `${text.slice(0, MAX_TRACE_URL_CHARS)}…` : text;
}

/** 头部值里出现的 http(s) 地址逐个脱敏（Refresh: 0; url=…、Link: <…>; rel=…）。 */
function sanitizeEmbeddedUrls(value: string): string {
  return value.replace(/https?:\/\/[^\s<>"',]+/gi, (url: string): string => sanitizeUrlForTrace(url));
}

/** 轨迹里的响应头：凭据类整值隐去（Set-Cookie 只留名字），单值截断，最多 40 个。 */
export function sanitizeHeadersForTrace(headers: Record<string, string> | undefined): Record<string, string> | undefined {
  if (!headers) return undefined;
  const out: Record<string, string> = {};
  let count = 0;
  for (const key of Object.keys(headers)) {
    if (count >= MAX_TRACE_HEADERS) break;
    const raw: unknown = headers[key];
    const value = Array.isArray(raw) ? raw.map((v: unknown): string => String(v)).join(', ') :
      (raw === undefined || raw === null ? '' : String(raw));
    let shown: string;
    if (key.toLowerCase() === 'set-cookie') {
      shown = value.split(/,(?=\s*[^;,=\s]+=)/).map((c: string): string => `${c.trim().split('=')[0]}=[REDACTED]`).join(', ');
    } else if (TRACE_SECRET_HEADER.test(key)) {
      shown = '[REDACTED]';
    } else {
      shown = TRACE_URL_HEADER.test(key) ? sanitizeEmbeddedUrls(value) : value;
    }
    out[key] = shown.length > MAX_TRACE_HEADER_VALUE ? `${shown.slice(0, MAX_TRACE_HEADER_VALUE)}…` : shown;
    count++;
  }
  return count > 0 ? out : undefined;
}

export function assertPluginCallPermitted(
  manifest: PluginManifest,
  method: string,
  meta: Record<string, unknown>,
  webParseEnabled: boolean,
  options?: HostDispatchOptions
): void {
  if (requiresWebParseGate(manifest) && !webParseEnabled) {
    throw new Error('该插件涉及在线网页内容解析，请先在插件管理中确认使用须知并启用对应插件');
  }

  const requiredPerm = METHOD_REQUIRED_PERMISSION.get(method);
  if (requiredPerm && !manifest.permissions.includes(requiredPerm)) {
    throw new Error(`插件 "${manifest.name}" 未声明权限 "${requiredPerm}"，已拦截调用 ${method}`);
  }

  if (method === 'fs.readText' || method === 'fs.readBytes' || method === 'fs.list' || method === 'fs.stat') {
    const rel = normalizeSafePluginRelPath(String(meta['path'] || 'assets'));
    const inAssets = rel === 'assets' || rel.startsWith('assets/');
    const inData = rel === 'data' || rel.startsWith('data/');
    if (!inAssets && !inData) {
      throw new Error('插件文件读取仅限于 assets/ 或 data/ 目录');
    }
    if (inData && !manifest.permissions.includes('storage')) {
      throw new Error(`读取 data/ 目录需要声明 "storage" 权限`);
    }
  }

  if (method === 'http.download' && !manifest.permissions.includes('storage')) {
    throw new Error(`插件 "${manifest.name}" 未声明权限 "storage"，已拦截调用 http.download`);
  }

  if (method === 'fs.writeText' || method === 'fs.writeBytes' || method === 'fs.appendBytes' ||
    method === 'fs.remove' || method === 'fs.mkdir' || method === 'http.download') {
    const rel = normalizeSafePluginRelPath(String(meta['path'] || ''));
    if (!rel.startsWith('data/') || rel === 'data') {
      throw new Error('插件仅允许在私有 data/ 目录下写入或删除文件');
    }
  }

  if (method === 'fs.rename') {
    const fromRel = normalizeSafePluginRelPath(String(meta['from'] || ''));
    const toRel = normalizeSafePluginRelPath(String(meta['to'] || ''));
    if (!fromRel.startsWith('data/') || fromRel === 'data' || !toRel.startsWith('data/') || toRel === 'data') {
      throw new Error('fs.rename 的源路径和目标路径都必须位于私有 data/ 目录下');
    }
  }

  if (method === 'ui.openPanel') {
    normalizePanelOpenSpec(manifest, meta);
  }

  if (method === 'ui.loginWeb') {
    if (options && options.interactive === false) {
      throw new Error('ui.loginWeb 仅允许在用户前台交互中调用');
    }
    normalizeLoginWebRequest(manifest, meta);
  }

  if (method === 'http.request' || method === 'ui.verifyWeb') {
    assertPluginUrlPermitted(manifest, String(meta['url'] || ''));
    if (method === 'http.request') {
      normalizeHttpSliceOptions(meta);
      normalizeHttpMinInterval(meta['minIntervalMs'], 'http.request 的 minIntervalMs');
    }
  }

  if (method === 'http.open' || method === 'http.download') {
    assertPluginUrlPermitted(manifest, String(meta['url'] || ''));
  }

  if (method === 'ws.open') {
    assertPluginUrlPermitted(manifest, webSocketCheckUrl(meta['url']));
  }

  if (method === 'env.sleep') {
    normalizePluginSleepMs(meta['ms']);
  }

  if (method === 'network.requestDomain') {
    if (options && options.interactive === false) {
      throw new Error('network.requestDomain 仅允许在用户前台交互中调用');
    }
    normalizeGrantableDomain(meta['host'], manifest.permissions.includes('network.lan'));
  }

  if (method === 'http.batch' || method === 'http.batchOpen') {
    const reqs = meta['requests'];
    if (!Array.isArray(reqs)) {
      throw new Error('http.batch 必须提供 requests 数组');
    }
    // 边到边取的批量不用等整批回来，也不会把全部响应同时攒在内存里，放宽到 256 个。
    const most = method === 'http.batch' ? 16 : MAX_BATCH_STREAM_REQUESTS;
    if (reqs.length > most) {
      throw new Error(`${method === 'http.batch' ? 'http.batch' : 'http.batchStream'} 单次最多允许 ${most} 个请求`);
    }
    for (let i = 0; i < reqs.length; i++) {
      const item = reqs[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new Error(`http.batch.requests[${i}] 必须是请求对象`);
      }
      assertPluginUrlPermitted(manifest, String((item as Record<string, unknown>)['url'] || ''));
      normalizeHttpMinInterval((item as Record<string, unknown>)['minIntervalMs'],
        `http.batch.requests[${i}] 的 minIntervalMs`);
    }
    normalizeHttpMinInterval(meta['minIntervalMs'], 'http.batch 的 minIntervalMs');
  }

  if (method === 'ui.pickFile') {
    if (options && options.interactive === false) {
      throw new Error(`${method} 仅允许在用户前台交互中调用`);
    }
    const pickExtensions = normalizePickFileAccept(meta['accept']);
    const asRaw = meta['as'];
    if (asRaw !== undefined && asRaw !== null && asRaw !== 'bytes' && asRaw !== 'text') {
      throw new Error('ui.pickFile 的 as 只能是 "bytes" 或 "text"');
    }
    const pickSource = normalizePickFileSource(meta['source']);
    if ((pickSource === 'image' || pickSource === 'camera') && asRaw === 'text') {
      throw new Error(`ui.pickFile 的 source 为 "${pickSource}" 时不能用 as: "text"`);
    }
    if (pickSource === 'image' || pickSource === 'camera') {
      const notImage = pickExtensions.filter((ext: string) => !PICK_FILE_IMAGE_EXTENSIONS.includes(ext));
      if (notImage.length > 0) {
        throw new Error(`ui.pickFile 的 source 为 "${pickSource}" 时 accept 只能是图片类型，"${notImage[0]}" 不是图片`);
      }
    }
    const saveToRaw = typeof meta['saveTo'] === 'string' ? meta['saveTo'].trim() : '';
    if (meta['saveTo'] !== undefined && meta['saveTo'] !== null && !saveToRaw) {
      throw new Error('ui.pickFile 的 saveTo 必须是 data/ 下的文件路径');
    }
    if (saveToRaw) {
      const rel = normalizeSafePluginRelPath(saveToRaw);
      if (!rel.startsWith('data/') || rel === 'data') {
        throw new Error('ui.pickFile 的 saveTo 仅限于插件私有 data/ 目录');
      }
      if (!manifest.permissions.includes('storage')) {
        throw new Error('ui.pickFile 使用 saveTo 需要声明 "storage" 权限');
      }
    }
  }

  if (method === 'ui.saveFile' || method === 'ui.share') {
    if (options && options.interactive === false) {
      throw new Error(`${method} 仅允许在用户前台交互中调用`);
    }
    const dataPathRaw = typeof meta['dataPath'] === 'string' ? meta['dataPath'].trim() : '';
    if (dataPathRaw) {
      const rel = normalizeSafePluginRelPath(dataPathRaw);
      if (!rel.startsWith('data/') || rel === 'data') {
        throw new Error('导出文件路径仅限于插件私有 data/ 目录');
      }
      if (!manifest.permissions.includes('storage')) {
        throw new Error('从 data/ 目录导出文件需要声明 "storage" 权限');
      }
    }
  }

  if (method === 'reader.pickFont') {
    if (options && options.interactive === false) {
      throw new Error('reader.pickFont 仅允许在用户前台交互中调用');
    }
  }

  if (method === 'source.openSearch') {
    // 只跳转到宿主搜索页、不回传任何书源数据，因此不要求权限；但后台管道不得借此抢占用户界面。
    if (options && options.interactive === false) {
      throw new Error(`${method} 仅允许在用户前台交互中调用`);
    }
    normalizePluginSearchKeyword(meta['keyword']);
  }

  if (method === 'source.restore') {
    // 只补回本插件自己声明的书源；书源是用户删的，要用户点了才能补。
    if (options && options.interactive === false) {
      throw new Error('source.restore 仅限用户前台交互时调用');
    }
  }

  if (method === 'source.invalidate') {
    // 只动本插件自己内容源的宿主缓存，不读任何书源数据，因此不要求权限，后台脚本也可调用。
    resolvePluginContentSourceInvalidateTargets(manifest, meta['sourceId']);
  }

  if (PLUGIN_SOURCE_READ_METHODS.has(method)) {
    // 借用户书源联网抓取、或推页面打开书籍，都只能由用户在插件界面里触发；正文处理、阅读事件等后台管道一律拦截。
    if (options && options.interactive === false) {
      throw new Error(`${method} 仅允许在用户前台交互中调用`);
    }
    if (method === 'source.exploreMenus' || method === 'source.explore' ||
      method === 'source.exploreFilters' || method === 'source.setExploreFilter') {
      normalizePluginSourceToken(meta['sourceId'], `${method} 的 sourceId`);
    }
    if (method === 'source.setExploreFilter') {
      normalizePluginSourceFilterText(meta['title'], 'source.setExploreFilter 的 title', 64);
      normalizePluginSourceFilterText(meta['option'], 'source.setExploreFilter 的 option', 128);
    }
    if (method === 'source.explore') {
      // 给了自定义 url 时 menuId 可以省略；否则仍须是 exploreMenus 返回过的菜单 id。
      if (!normalizePluginSourceExploreOptions(meta).url) {
        normalizePluginSourceToken(meta['menuId'], 'source.explore 的 menuId');
      }
      normalizePluginSourcePage(meta['page'], method);
    }
    if (method === 'source.search') {
      normalizePluginSourceSearchRequest(meta);
    }
    if (method === 'source.openBook') {
      normalizePluginSourceOpenRequest(manifest, meta);
    }
  }

  if (method === 'ui.copyText') {
    const text = String(meta['text'] ?? '');
    if (text.length > MAX_CLIPBOARD_TEXT_CHARS) {
      throw new Error('剪贴板写入文本超过 1 MiB 字符上限');
    }
  }

  if (method === 'ui.openUrl') {
    if (options && options.interactive === false) {
      throw new Error('ui.openUrl 仅允许在用户前台交互中调用');
    }
    const rawUrl = String(meta['url'] || '').trim();
    if (rawUrl.length > 2048) {
      throw new Error('ui.openUrl 链接长度不能超过 2048 个字符');
    }
    parsePluginUrl(rawUrl);
  }

  if (method === 'ui.readText') {
    if (options && options.interactive === false) {
      throw new Error('ui.readText 仅允许在用户前台交互中调用');
    }
  }

  if (method === 'ui.tabs.openSettings') {
    if (options && options.interactive === false) {
      throw new Error('ui.tabs.openSettings 仅允许在用户前台交互中调用');
    }
  }

  if (method === 'ui.tabs.isMounted') {
    const tabId = String(meta['tabId'] ?? '').trim();
    if (tabId.length > 128) {
      throw new Error('ui.tabs.isMounted 的 tabId 不能超过 128 个字符');
    }
  }

  if (method === 'plugin.openRoute') {
    if (options && options.interactive === false) {
      throw new Error('plugin.openRoute 仅允许在用户前台交互中调用');
    }
    const target = normalizePluginManagerRouteTarget(meta['target']);
    if (target === 'PluginSettings') {
      normalizeOptionalPluginId(meta['pluginId'], true, 'plugin.openRoute(PluginSettings)');
    } else if (target === 'PluginDebug' && meta['pluginId'] !== undefined && meta['pluginId'] !== null && String(meta['pluginId']).trim()) {
      normalizeOptionalPluginId(meta['pluginId'], false, 'plugin.openRoute(PluginDebug)');
    }
    if (target === 'PluginInstall') {
      const installUrl = typeof meta['installUrl'] === 'string' ? meta['installUrl'].trim() : '';
      if (installUrl) {
        if (!manifest.permissions.includes('network')) {
          throw new Error('plugin.openRoute(PluginInstall) 传入 installUrl 需要声明 "network" 权限与 domains 白名单');
        }
        assertPluginUrlPermitted(manifest, installUrl);
      }
    }
  }

  if (method === 'plugin.install') {
    if (options && options.interactive === false) {
      throw new Error('plugin.install 仅允许在用户前台交互中调用');
    }
    const urlRaw = typeof meta['url'] === 'string' ? meta['url'].trim() : '';
    const dataPathRaw = typeof meta['dataPath'] === 'string' ? meta['dataPath'].trim() : '';
    if (urlRaw && dataPathRaw) {
      throw new Error('plugin.install 只能在 url / dataPath / bytes 中精确指定一项');
    }
    if (urlRaw) {
      if (!manifest.permissions.includes('network')) {
        throw new Error('plugin.install 通过 url 安装需要声明 "network" 权限与 domains 白名单');
      }
      assertPluginUrlPermitted(manifest, urlRaw);
    }
    if (dataPathRaw) {
      const rel = normalizeSafePluginRelPath(dataPathRaw);
      if (!rel.startsWith('data/') || rel === 'data') {
        throw new Error('plugin.install 的 dataPath 必须位于插件私有 data/ 目录内');
      }
      if (!manifest.permissions.includes('storage')) {
        throw new Error('plugin.install 读取 data/ 目录安装包需要声明 "storage" 权限');
      }
    }
  }

  if (method === 'speech.speak') {
    if (options && options.interactive === false) {
      throw new Error('speech.speak 仅允许在用户前台交互中调用');
    }
    normalizeSpeechRequest(meta);
  }

  if (method === 'audio.ambient.play') {
    const id = String(meta['id'] || '').trim();
    if (!id || id.length > 64) {
      throw new Error('audio.ambient.play 必须提供 1-64 字符的轨道 id');
    }
    validateAndParseAudioSource(manifest, meta, '', `audio.ambient.play(${id})`);
  }

  if (method === 'audio.player.play' || method === 'audio.player.setQueue') {
    normalizeAudioTrackList(manifest, meta, '');
    if (method === 'audio.player.play') {
      const panelRaw = typeof meta['panel'] === 'string' ? meta['panel'].trim() : '';
      if (panelRaw) {
        const cleanPanel = normalizeSafePluginRelPath(panelRaw);
        const ext = fileExtensionOf(cleanPanel);
        if (cleanPanel.startsWith('data/') || cleanPanel === 'manifest.json' || (ext !== 'html' && ext !== 'htm')) {
          throw new Error('audio.player.play 的 panel 必须是插件包内 HTML 文件');
        }
      }
    }
  }

  if (method === 'video.player.play' || method === 'video.player.setQueue') {
    if (method === 'video.player.play' && options && options.interactive === false) {
      throw new Error('video.player.play 仅允许在用户前台交互中调用');
    }
    normalizeVideoTrackList(manifest, meta, '');
    if (method === 'video.player.play') {
      const pres = typeof meta['presentation'] === 'string' ? meta['presentation'].trim() : '';
      if (pres && pres !== 'fullscreen') {
        throw new Error(`video.player.play 当前仅支持 presentation="fullscreen"（收到 "${pres}"）`);
      }
      const panelRaw = typeof meta['panel'] === 'string' ? meta['panel'].trim() : '';
      if (panelRaw) {
        const cleanPanel = normalizeSafePluginRelPath(panelRaw);
        const ext = fileExtensionOf(cleanPanel);
        if (cleanPanel.startsWith('data/') || cleanPanel === 'manifest.json' || (ext !== 'html' && ext !== 'htm')) {
          throw new Error('video.player.play 的 panel 必须是插件包内 HTML 文件');
        }
      }
    }
  }

  if (method === 'video.player.updateTrackSource') {
    const idxRaw = Number(meta['index']);
    if (!Number.isInteger(idxRaw) || idxRaw < 0 || idxRaw >= MAX_VIDEO_QUEUE_TRACKS) {
      throw new Error('video.player.updateTrackSource 需要合法的非负整数 index');
    }
    validateAndParseVideoSource(manifest, meta, '', 'video.player.updateTrackSource');
  }
}

const MAX_SPEECH_CHARS: number = 4000;

function speechNumber(raw: unknown, name: string, least: number, most: number): number {
  if (raw === undefined || raw === null) return 1;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < least || value > most) {
    throw new Error(`speech.speak 的 ${name} 必须是 ${least}-${most} 之间的数字`);
  }
  return value;
}

export function normalizeSpeechRequest(meta: Record<string, unknown>): PluginSpeechRequest {
  const text = typeof meta['text'] === 'string' ? meta['text'].trim() : '';
  if (!text) throw new Error('speech.speak 必须提供要念的文字 text');
  if (text.length > MAX_SPEECH_CHARS) throw new Error(`speech.speak 一次最多念 ${MAX_SPEECH_CHARS} 个字符`);
  const lang = typeof meta['lang'] === 'string' ? meta['lang'].trim().replace(/_/g, '-') : '';
  if (lang && !/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/.test(lang)) {
    throw new Error('speech.speak 的 lang 必须是 zh-CN、en-US 这样的语言代码');
  }
  const voiceId = typeof meta['voiceId'] === 'string' ? meta['voiceId'].trim() : '';
  if (voiceId.length > 512) throw new Error('speech.speak 的 voiceId 不能超过 512 个字符');
  return {
    text,
    lang,
    rate: speechNumber(meta['rate'], 'rate', 0.5, 3),
    pitch: speechNumber(meta['pitch'], 'pitch', 0.5, 2),
    voiceId
  };
}

const REDIRECT_STATUSES: ReadonlySet<number> = new Set<number>([301, 302, 303, 307, 308]);
const CROSS_ORIGIN_STRIPPED_HEADERS: ReadonlySet<string> = new Set<string>([
  'authorization',
  'cookie',
  'proxy-authorization'
]);

function headerValue(headers: Record<string, string> | undefined, name: string): string {
  if (!headers) return '';
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) {
      const val: unknown = headers[key];
      if (Array.isArray(val)) return val.length > 0 ? String(val[0]) : '';
      return val === undefined || val === null ? '' : String(val);
    }
  }
  return '';
}

interface DnsVerdict {
  blockedAddress: string;
  expiresAt: number;
}

function utf8Bytes(str: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const c2 = str.charCodeAt(++i);
      const cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
      out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  return new Uint8Array(out);
}

/** 插件存储里的一个键：只有名字和占用。 */
export interface PluginKvKeyInfo {
  key: string;
  /** JSON 串长度。 */
  size: number;
  /** 过期时刻（毫秒），0 表示不过期。 */
  expiresAt: number;
}

export class PluginHostDispatcher {
  private readonly port: PluginEngineHostPort;
  private readonly getConfigMap: (pluginId: string) => Record<string, PluginSettingValue>;
  private readonly setConfigValue: (pluginId: string, key: string, value: unknown) => Promise<void>;
  private readonly kvCache: Map<string, Record<string, unknown>> = new Map();
  private readonly fileCache: PluginFileCache;
  private readonly kvLoading: Map<string, Promise<void>> = new Map();
  private readonly logs: Map<string, PluginLogEntry[]> = new Map();
  private readonly traces: Map<string, PluginNetworkTrace[]> = new Map();
  private readonly dnsVerdicts: Map<string, DnsVerdict> = new Map();
  /** 插件 id + 主机 → 该主机最近一个请求（含已排队的）的发出时刻，minIntervalMs 节流用。 */
  private readonly hostSlots: Map<string, number> = new Map();
  /** 插件 id → 最近一分钟内每次刷新正文的时刻。 */
  private readonly invalidateTimes: Map<string, number[]> = new Map();
  private interactiveDialogActive: boolean = false;
  private lastHapticAt: number = 0;
  private readonly net: PluginNetSessions = new PluginNetSessions();
  /** 插件 id + cancelKey → 正在进行的请求。 */
  private readonly cancelTokens: Map<string, Set<PluginCancelToken>> = new Map();

  private static readonly MAX_REDIRECTS: number = 5;
  private static readonly DNS_VERDICT_TTL_MS: number = 60000;
  private static readonly MAX_DNS_VERDICTS: number = 256;
  private static readonly MAX_HOST_SLOTS: number = 256;
  private static readonly MAX_INVALIDATES_PER_MINUTE: number = 20;
  private static readonly MAX_LOGS_PER_PLUGIN: number = 200;
  private static readonly MAX_TRACES_PER_PLUGIN: number = 80;
  private static readonly MAX_KV_JSON_BYTES: number = 8 * 1024 * 1024;
  private static readonly KV_TTL_META_KEY: string = '__qy_ttl_v1__';
  private static readonly MAX_BATCH_REQUESTS: number = 16;
  private static readonly MAX_BATCH_CONCURRENCY: number = 6;
  private static readonly MAX_BATCH_TOTAL_BYTES: number = 16 * 1024 * 1024;
  private static readonly MAX_RECURSIVE_LIST_DEPTH: number = 8;
  private static readonly MAX_RECURSIVE_LIST_ENTRIES: number = 500;

  constructor(
    port: PluginEngineHostPort,
    getConfigMap: (pluginId: string) => Record<string, PluginSettingValue>,
    setConfigValue: (pluginId: string, key: string, value: unknown) => Promise<void>
  ) {
    this.port = port;
    this.fileCache = new PluginFileCache(port);
    this.getConfigMap = getConfigMap;
    this.setConfigValue = setConfigValue;
  }

  getLogs(pluginId: string): PluginLogEntry[] {
    return (this.logs.get(pluginId) || []).slice();
  }

  clearLogs(pluginId: string): void {
    this.logs.delete(pluginId);
    this.traces.delete(pluginId);
  }

  getNetworkTraces(pluginId: string): PluginNetworkTrace[] {
    return (this.traces.get(pluginId) || []).slice();
  }

  /**
   * 宿主替插件代发的请求（source.search / source.explore 走书源引擎、封面代理等）也记进该插件的网络轨迹。
   * 地址与响应头在这里统一脱敏，调用方不必自己处理。
   */
  recordHostTraces(pluginId: string, traces: PluginNetworkTrace[]): void {
    if (!pluginId || !traces || traces.length === 0) return;
    for (const trace of traces.slice(-PluginHostDispatcher.MAX_TRACES_PER_PLUGIN)) {
      const clean: PluginNetworkTrace = {
        timestamp: Number(trace.timestamp) || Date.now(),
        method: String(trace.method || 'GET').slice(0, 16),
        url: sanitizeUrlForTrace(trace.url),
        status: Number(trace.status) || 0,
        durationMs: Math.max(0, Number(trace.durationMs) || 0),
        via: String(trace.via || 'host').slice(0, 32)
      };
      if (trace.error) clean.error = String(trace.error).slice(0, 500);
      if (trace.note) clean.note = String(trace.note).slice(0, 120);
      if (trace.finalUrl && trace.finalUrl !== trace.url) clean.finalUrl = sanitizeUrlForTrace(trace.finalUrl);
      if (trace.location) clean.location = sanitizeUrlForTrace(trace.location);
      if (trace.transport) clean.transport = String(trace.transport).slice(0, 16);
      const headers = sanitizeHeadersForTrace(trace.responseHeaders);
      if (headers) clean.responseHeaders = headers;
      this.appendTrace(pluginId, clean);
    }
  }

  appendLog(pluginId: string, level: 'info' | 'warn' | 'error', message: string): void {
    const list = this.logs.get(pluginId) || [];
    const redacted = message.replace(/(bearer\s+|token=|password=|apikey=|secret=)[^\s&"']+/gi, '$1[REDACTED]');
    list.push({ timestamp: Date.now(), level, message: redacted.slice(0, 2000) });
    while (list.length > PluginHostDispatcher.MAX_LOGS_PER_PLUGIN) list.shift();
    this.logs.set(pluginId, list);
  }

  /** qingye.http 的一跳：状态、耗时、重定向目标、最终地址与（脱敏后的）响应头。 */
  private appendHttpTrace(pluginId: string, req: PluginHttpRequest, hop: number, startedAt: number, status: number,
    resp?: PluginHttpHead, err?: unknown, location?: string): void {
    const trace: PluginNetworkTrace = {
      timestamp: startedAt,
      method: req.method || 'GET',
      url: sanitizeUrlForTrace(req.url),
      status: status,
      durationMs: Date.now() - startedAt
    };
    if (hop > 0) trace.hop = hop;
    if (err !== undefined) trace.error = err instanceof Error ? err.message : String(err);
    if (location) trace.location = sanitizeUrlForTrace(location);
    if (resp) {
      if (resp.finalUrl && resp.finalUrl !== req.url) trace.finalUrl = sanitizeUrlForTrace(resp.finalUrl);
      const headers = sanitizeHeadersForTrace(resp.headers);
      if (headers) trace.responseHeaders = headers;
    }
    this.appendTrace(pluginId, trace);
  }

  private appendTrace(pluginId: string, trace: PluginNetworkTrace): void {
    const list = this.traces.get(pluginId) || [];
    list.push(trace);
    while (list.length > PluginHostDispatcher.MAX_TRACES_PER_PLUGIN) list.shift();
    this.traces.set(pluginId, list);
  }

  private async ensureKv(pluginId: string): Promise<Record<string, unknown>> {
    if (!this.kvCache.has(pluginId)) {
      // 并发的首次读取共用一次加载，否则后完成的那次会把前一次之后写入的内容盖掉。
      let loading = this.kvLoading.get(pluginId);
      if (!loading) {
        loading = this.loadKv(pluginId).finally((): void => {
          if (this.kvLoading.get(pluginId) === loading) this.kvLoading.delete(pluginId);
        });
        this.kvLoading.set(pluginId, loading);
      }
      await loading;
    }
    return this.currentKv(pluginId);
  }

  private async loadKv(pluginId: string): Promise<void> {
    const raw = await this.port.loadPluginKvJson(pluginId);
    let parsed: Record<string, unknown> = {};
    if (raw) {
      try {
        const obj: unknown = JSON.parse(raw);
        if (typeof obj === 'object' && obj !== null && !Array.isArray(obj)) {
          parsed = obj as Record<string, unknown>;
        }
      } catch (_) {
        parsed = {};
      }
    }
    this.kvCache.set(pluginId, parsed);
  }

  private currentKv(pluginId: string): Record<string, unknown> {
    let store = this.kvCache.get(pluginId);
    if (!store) {
      store = {};
      this.kvCache.set(pluginId, store);
    }
    return store;
  }

  /**
   * KV 写入的唯一入口：在副本上改，通过配额检查后才换成正式内容。超额的写入整个不生效，
   * 内存里不留痕迹，后面的读写照常。从取当前内容到换上新内容之间没有 await，并发写入不会互相覆盖。
   * change 返回 false 表示没有改动，不落盘（过期清理本身算改动）。
   */
  private async mutateKv(pluginId: string,
    change: (store: Record<string, unknown>, ttlMap: Record<string, number>) => boolean): Promise<void> {
    await this.ensureKv(pluginId);
    const before = this.currentKv(pluginId);
    const draft: Record<string, unknown> = { ...before };
    const hadTtl = draft[PluginHostDispatcher.KV_TTL_META_KEY] !== undefined;
    const ttlMap: Record<string, number> = { ...this.readKvTtlMap(before) };
    if (hadTtl) draft[PluginHostDispatcher.KV_TTL_META_KEY] = ttlMap;
    const pruned = this.pruneExpiredKv(draft);
    if (!change(draft, ttlMap) && !pruned) return;
    if (Object.keys(ttlMap).length > 0) {
      draft[PluginHostDispatcher.KV_TTL_META_KEY] = ttlMap;
    } else {
      delete draft[PluginHostDispatcher.KV_TTL_META_KEY];
    }
    const serialized = JSON.stringify(draft);
    // 只拦让内容变大的写入：已经超额（旧版本遗留）时，删除和改小必须还能做。
    if (serialized.length > PluginHostDispatcher.MAX_KV_JSON_BYTES &&
      serialized.length >= JSON.stringify(before).length) {
      throw new Error('插件 KV 存储超过 8 MiB 配额上限');
    }
    this.kvCache.set(pluginId, draft);
    await this.port.savePluginKvJson(pluginId, serialized);
  }

  /** 取当前内容并顺带清掉过期项；返回值只读。 */
  private async readKv(pluginId: string): Promise<Record<string, unknown>> {
    const store = await this.ensureKv(pluginId);
    if (!this.hasExpiredKv(store)) return store;
    await this.mutateKv(pluginId, (): boolean => false);
    return this.currentKv(pluginId);
  }

  /** 调试台用：各个键名和占用，不含内容；大的排前面。 */
  async listKvKeys(pluginId: string): Promise<PluginKvKeyInfo[]> {
    const store = await this.readKv(pluginId);
    const ttlMap = this.readKvTtlMap(store);
    return Object.keys(store)
      .filter((key: string): boolean => key !== PluginHostDispatcher.KV_TTL_META_KEY)
      .map((key: string): PluginKvKeyInfo => ({
        key,
        size: (JSON.stringify(store[key]) ?? '').length,
        expiresAt: Number(ttlMap[key]) || 0
      }))
      .sort((a: PluginKvKeyInfo, b: PluginKvKeyInfo): number => b.size - a.size);
  }

  private hasExpiredKv(store: Record<string, unknown>): boolean {
    if (store[PluginHostDispatcher.KV_TTL_META_KEY] === undefined) return false;
    const ttlMap = this.readKvTtlMap(store);
    const now = Date.now();
    return Object.keys(ttlMap).some((key: string): boolean => !(Number(ttlMap[key]) > now));
  }

  /** 插件卸载：内存里的 KV 也要丢掉，重装后不能读到旧内容。 */
  forgetPlugin(pluginId: string): void {
    this.releaseConnections(pluginId);
    this.clearLogs(pluginId);
    this.kvCache.delete(pluginId);
    this.kvLoading.delete(pluginId);
    this.invalidateTimes.delete(pluginId);
  }

  /** 停用或卸载：断开插件还开着的连接和带 cancelKey 的请求。 */
  releaseConnections(pluginId: string): void {
    this.net.closePlugin(pluginId);
    const prefix = `${pluginId}\n`;
    const tokens: PluginCancelToken[] = [];
    this.cancelTokens.forEach((set: Set<PluginCancelToken>, key: string): void => {
      if (key.startsWith(prefix)) set.forEach((token: PluginCancelToken): void => { tokens.push(token); });
    });
    for (const token of tokens) token.cancel();
  }

  /** 卸载时删掉插件的文件缓存目录。 */
  async removePluginCache(pluginId: string): Promise<void> {
    await this.fileCache.forget(pluginId);
  }

  /** 备份恢复后持久化内容整体换了，内存里的旧 KV 作废，否则下一次写入会把恢复的内容盖掉。 */
  forgetAllKv(): void {
    this.kvCache.clear();
    this.kvLoading.clear();
  }

  private readKvTtlMap(store: Record<string, unknown>): Record<string, number> {
    const raw = store[PluginHostDispatcher.KV_TTL_META_KEY];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return raw as Record<string, number>;
  }

  private pruneExpiredKv(store: Record<string, unknown>, now: number = Date.now()): boolean {
    const raw = store[PluginHostDispatcher.KV_TTL_META_KEY];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
    const ttlMap = raw as Record<string, unknown>;
    let changed = false;
    const keys = Object.keys(ttlMap);
    for (const k of keys) {
      const exp = Number(ttlMap[k]);
      if (!Number.isFinite(exp) || exp <= now || store[k] === undefined) {
        delete ttlMap[k];
        if (store[k] !== undefined) {
          delete store[k];
        }
        changed = true;
      }
    }
    if (Object.keys(ttlMap).length === 0) {
      delete store[PluginHostDispatcher.KV_TTL_META_KEY];
      changed = true;
    }
    return changed;
  }

  private async listDirRecursive(absDir: string, prefix: string, depth: number, out: string[]): Promise<void> {
    if (depth > PluginHostDispatcher.MAX_RECURSIVE_LIST_DEPTH || out.length >= PluginHostDispatcher.MAX_RECURSIVE_LIST_ENTRIES) {
      return;
    }
    const names = await this.port.listDir(absDir);
    for (const name of names) {
      if (out.length >= PluginHostDispatcher.MAX_RECURSIVE_LIST_ENTRIES) break;
      const rel = prefix ? `${prefix}/${name}` : name;
      const childAbs = `${absDir}/${name}`;
      let isDir = false;
      if (this.port.statPath) {
        const st = await this.port.statPath(childAbs);
        isDir = Boolean(st && st.exists && st.isDirectory);
      }
      if (isDir) {
        await this.listDirRecursive(childAbs, rel, depth + 1, out);
      } else {
        out.push(rel);
      }
    }
  }

  /**
   * 引擎自己逐跳跟随重定向，每一跳都重新核对白名单、局域网字面量与 DNS 解析结果。
   * 宿主做不到停在 3xx 时（老系统）会自己跟到底，这时用它报告的 finalUrl 事后核对，不合规就丢弃响应。
   */
  private performHttpRequest(manifest: PluginManifest, initial: PluginHttpRequest): Promise<PluginHttpResponse> {
    return this.followHttp<PluginHttpResponse>(manifest, initial,
      (req: PluginHttpRequest): Promise<PluginHttpResponse> => this.port.httpRequest(manifest.id, req),
      (resp: PluginHttpResponse): PluginHttpHead => resp, (): void => {});
  }

  /** 流式请求与普通请求走同一套逐跳核对；中间跳和不合规的响应由 discard 关掉。 */
  private async followHttp<T>(manifest: PluginManifest, initial: PluginHttpRequest,
    send: (req: PluginHttpRequest) => Promise<T>, headOf: (resp: T) => PluginHttpHead,
    discard: (resp: T) => void): Promise<T> {
    let req: PluginHttpRequest = initial;
    const token = initial.cancel;
    const visited: Set<string> = new Set();
    for (let hop = 0; ; hop++) {
      try {
        if (hop > 0) assertPluginUrlPermitted(manifest, req.url);
        await this.assertResolvedHostPermitted(manifest, req.url);
      } catch (err) {
        // 重定向到白名单外 / 解析到内网：请求没有发出，但调试时要看得到是哪一跳被拦下。
        if (hop > 0) this.appendHttpTrace(manifest.id, req, hop, Date.now(), 0, undefined, err);
        throw new PluginHttpError(err instanceof Error ? err.message : String(err), 'BLOCKED');
      }
      visited.add(req.url);

      const t0 = Date.now();
      let result: T;
      try {
        if (token) {
          if (token.cancelled) throw new PluginHttpError('请求已取消', 'CANCELLED');
          const pending = send(req);
          // 取消之后才连上的，没有人会再用它。
          pending.then((late: T): void => { if (token.cancelled) discard(late); }).catch((): void => {});
          result = await token.race(pending);
        } else {
          result = await send(req);
        }
      } catch (err) {
        this.appendHttpTrace(manifest.id, req, hop, t0, 0, undefined, err);
        throw err;
      }

      const resp = headOf(result);
      const location = REDIRECT_STATUSES.has(resp.status) ? headerValue(resp.headers, 'location') : '';
      this.appendHttpTrace(manifest.id, req, hop, t0, resp.status, resp, undefined,
        location ? resolveRedirectLocationSafe(req.url, location) : '');
      if (!location) {
        if (resp.finalUrl && resp.finalUrl !== req.url) {
          try {
            assertPluginUrlPermitted(manifest, resp.finalUrl);
            await this.assertResolvedHostPermitted(manifest, resp.finalUrl);
          } catch (err) {
            discard(result);
            const reason = err instanceof Error ? err.message : String(err);
            throw new PluginHttpError(`请求被重定向到不允许的地址，已丢弃响应：${reason}`, 'BLOCKED');
          }
        }
        return result;
      }

      discard(result);
      if (hop >= PluginHostDispatcher.MAX_REDIRECTS) {
        throw new PluginHttpError(`重定向超过 ${PluginHostDispatcher.MAX_REDIRECTS} 次，已停止`, 'REDIRECT');
      }
      const nextUrl = resolveRedirectLocation(req.url, location);
      if (visited.has(nextUrl)) {
        throw new PluginHttpError('检测到重定向循环，已停止', 'REDIRECT');
      }

      const method = req.method || 'GET';
      const switchToGet = (resp.status === 303 && method !== 'HEAD') ||
        ((resp.status === 301 || resp.status === 302) && method === 'POST');
      const crossOrigin = urlOrigin(nextUrl) !== urlOrigin(req.url);
      let headers: Record<string, string> | undefined = req.headers;
      if (headers && (crossOrigin || switchToGet)) {
        const kept: Record<string, string> = {};
        for (const key of Object.keys(headers)) {
          const lower = key.toLowerCase();
          if (crossOrigin && CROSS_ORIGIN_STRIPPED_HEADERS.has(lower)) continue;
          if (switchToGet && lower === 'content-type') continue;
          kept[key] = headers[key];
        }
        headers = kept;
      }
      req = {
        ...req,
        url: nextUrl,
        method: switchToGet ? 'GET' : req.method,
        headers,
        body: switchToGet ? undefined : req.body,
        bodyBytes: switchToGet ? undefined : req.bodyBytes
      };
    }
  }

  /**
   * 域名白名单管不住“公网域名解析到内网地址”。没有 network.lan 的插件在发请求前先解析一次，
   * 任何一个地址落在本机或局域网就拦截。结果缓存一分钟；解析失败交给真正的请求去报错。
   * 解析与连接之间仍有时间差（DNS 重绑定），这里挡的是静态配置与大多数重绑定尝试。
   */
  /**
   * 按插件 + 主机排队：本次请求要与该主机上一个请求的发出时刻至少隔 minIntervalMs。
   * 不带 minIntervalMs 的请求不等待，但也记下发出时刻，后面带间隔的请求照样与它隔开。
   * 面板与后台脚本共用同一份记录（同一插件）。返回排队等了多少毫秒。
   */
  private async waitHostSlot(pluginId: string, rawUrl: string, minIntervalMs: number): Promise<number> {
    let host = '';
    try {
      host = splitHostPort(parseUrlHost(rawUrl).hostPort).host.toLowerCase();
    } catch (_) {
      return 0;
    }
    if (!host) return 0;
    const key = `${pluginId}\n${host}`;
    const now = Date.now();
    const prev = this.hostSlots.get(key);
    const at = minIntervalMs > 0 && prev !== undefined ? Math.max(now, prev + minIntervalMs) : Math.max(now, prev ?? 0);
    const wait = minIntervalMs > 0 ? at - now : 0;
    if (wait > MAX_HTTP_THROTTLE_WAIT_MS) {
      throw new PluginHttpError(
        `对 ${host} 的请求节流排队已超过 ${MAX_HTTP_THROTTLE_WAIT_MS / 1000} 秒，请减少并发请求或缩短 minIntervalMs`, 'THROTTLED');
    }
    this.hostSlots.set(key, minIntervalMs > 0 ? at : Math.max(now, prev ?? 0));
    if (this.hostSlots.size > PluginHostDispatcher.MAX_HOST_SLOTS) {
      const cutoff = now - MAX_HTTP_MIN_INTERVAL_MS;
      this.hostSlots.forEach((slot: number, slotKey: string) => {
        if (slot < cutoff) this.hostSlots.delete(slotKey);
      });
    }
    if (wait > 0) await delayMs(wait);
    return wait;
  }

  /** 校验插件给出的一条音源：白名单、DNS、本地文件是否存在。懒解析 handler 的返回值也走这里。 */
  async resolveAudioTrackSource(manifest: PluginManifest, pluginDir: string, raw: Record<string, unknown>,
    label: string): Promise<PluginAudioTrackSourceUpdate> {
    const effective = this.effectiveManifest(manifest);
    const source = validateAndParseAudioSource(effective, raw, pluginDir, label);
    if (source.kind === 'url') {
      await this.assertResolvedHostPermitted(effective, source.location);
    } else if (!(await this.port.exists(source.location))) {
      throw new Error('音频文件不存在');
    }
    const update: PluginAudioTrackSourceUpdate = { source };
    const expiresAt = normalizeSourceExpiresAt(raw['expiresAt']);
    if (expiresAt) update.expiresAt = expiresAt;
    const duration = Number(raw['durationMs']);
    if (Number.isFinite(duration) && duration > 0) update.durationMs = Math.floor(duration);
    return update;
  }

  private async assertResolvedHostPermitted(manifest: PluginManifest, rawUrl: string): Promise<void> {
    if (manifest.permissions.includes('network.lan') || !this.port.resolveHostAddresses) return;
    const host = splitHostPort(parseUrlHost(rawUrl).hostPort).host;
    if (!host || isIpLiteralHost(host)) return;

    const now = Date.now();
    let verdict = this.dnsVerdicts.get(host);
    if (!verdict || verdict.expiresAt <= now) {
      let addresses: string[] = [];
      try {
        addresses = await this.port.resolveHostAddresses(host);
      } catch (_) {
        return;
      }
      const blocked = addresses.find((addr) => isBlockedResolvedAddress(addr)) || '';
      verdict = { blockedAddress: blocked, expiresAt: now + PluginHostDispatcher.DNS_VERDICT_TTL_MS };
      if (this.dnsVerdicts.size >= PluginHostDispatcher.MAX_DNS_VERDICTS) {
        const oldest = this.dnsVerdicts.keys().next();
        if (!oldest.done) this.dnsVerdicts.delete(oldest.value);
      }
      this.dnsVerdicts.set(host, verdict);
    }
    if (verdict.blockedAddress) {
      throw new Error(`目标主机 "${host}" 解析到局域网或本机地址 ${verdict.blockedAddress}（需声明 network.lan 权限）`);
    }
  }

  /** ui.pickFile({ multiple: true })：读入内存的合成一份二进制，各文件按 offset / length 取自己那段。 */
  private async pickManyFiles(manifest: PluginManifest, pluginDir: string, meta: Record<string, unknown>, saveTo: string,
    extensions: string[]): Promise<HostCallResult> {
    if (!this.port.pickImportFiles) throw new Error('当前环境不支持一次选择多个文件');
    if (saveTo && !saveTo.endsWith('/')) {
      throw new Error('ui.pickFile 多选时 saveTo 要写目录，例如 "data/import/"');
    }
    const maxCount = normalizePickFileMaxCount(meta['maxCount'], saveTo !== '');
    const readAs: 'bytes' | 'text' = meta['as'] === 'text' ? 'text' : 'bytes';
    const source: PluginPickFileSource = readAs === 'text' ? 'file' :
      resolvePickFileSource(normalizePickFileSource(meta['source']), extensions);
    const relPaths: string[] = [];
    this.interactiveDialogActive = true;
    try {
      const picked = await this.port.pickImportFiles(manifest.id, {
        extensions,
        as: readAs,
        maxBytes: saveTo ? MAX_PICK_FILE_SAVE_BYTES : MAX_PICK_FILE_INLINE_BYTES,
        source
      }, maxCount, saveTo ? MAX_PICK_FILES_SAVE_TOTAL_BYTES : MAX_PICK_FILES_INLINE_TOTAL_BYTES,
      saveTo ? (index: number, name: string): string => {
        const rel = normalizeSafePluginRelPath(`${saveTo}${pickedFileSaveName(index, name)}`);
        relPaths[index] = rel;
        return this.resolvePluginPath(pluginDir, rel);
      } : undefined);
      let total = 0;
      const files = picked.map((file: PluginPickedFile, index: number): Record<string, unknown> => {
        const out: Record<string, unknown> = { name: file.name, size: file.size };
        if (saveTo) {
          out['dataPath'] = relPaths[index];
        } else if (readAs === 'text') {
          out['text'] = file.text ?? '';
        } else {
          const length = file.bytes ? file.bytes.byteLength : 0;
          out['offset'] = total;
          out['length'] = length;
          total += length;
        }
        return out;
      });
      const metaJson = JSON.stringify({ files });
      if (saveTo || readAs === 'text') return { metaJson };
      const bytes = new Uint8Array(total);
      let at = 0;
      for (const file of picked) {
        if (!file.bytes) continue;
        bytes.set(file.bytes, at);
        at += file.bytes.byteLength;
      }
      return { metaJson, bytes };
    } finally {
      this.interactiveDialogActive = false;
    }
  }

  /** ui.pickFile({ folder: true })：选一个文件夹，里面符合 accept 的文件存到 saveTo 目录；放不下的跳过并列出来。 */
  private async pickFolder(manifest: PluginManifest, pluginDir: string, meta: Record<string, unknown>, saveTo: string,
    extensions: string[]): Promise<HostCallResult> {
    if (meta['multiple'] === true) throw new Error('ui.pickFile 的 folder 与 multiple 不能同时用');
    if (!saveTo.endsWith('/')) throw new Error('ui.pickFile 选文件夹时 saveTo 要写目录，例如 "data/import/"');
    if (!this.port.pickImportFolder || !this.port.canPickFolder?.()) {
      throw new Error('这台设备不支持选择文件夹，请改用 multiple 一次选多个文件');
    }
    let maxFiles = MAX_PICK_FOLDER_FILES;
    if (meta['maxCount'] !== undefined && meta['maxCount'] !== null) {
      maxFiles = Number(meta['maxCount']);
      if (!Number.isInteger(maxFiles) || maxFiles < 1 || maxFiles > MAX_PICK_FOLDER_FILES) {
        throw new Error(`ui.pickFile 选文件夹时 maxCount 应为 1-${MAX_PICK_FOLDER_FILES} 的整数`);
      }
    }
    // 路径不合法要在弹出选择器之前报错。
    this.resolvePluginPath(pluginDir, `${saveTo}file`);
    const relPaths: string[] = [];
    this.interactiveDialogActive = true;
    try {
      const picked = await this.port.pickImportFolder(manifest.id, {
        extensions,
        maxFiles,
        maxBytes: MAX_PICK_FILE_SAVE_BYTES,
        maxTotalBytes: MAX_PICK_FILES_SAVE_TOTAL_BYTES
      }, (index: number, name: string): string => {
        const rel = normalizeSafePluginRelPath(`${saveTo}${pickedFileSaveName(index, name)}`);
        relPaths[index] = rel;
        return this.resolvePluginPath(pluginDir, rel);
      });
      if (!picked) return { metaJson: 'null' };
      return {
        metaJson: JSON.stringify({
          name: picked.name,
          files: picked.files.map((file: PluginPickedFolderFile, index: number): Record<string, unknown> => ({
            name: file.name, path: file.path, size: file.size, dataPath: relPaths[index]
          })),
          skipped: picked.skipped.slice(0, MAX_PICK_FOLDER_SKIPPED),
          skippedCount: picked.skipped.length,
          truncated: picked.truncated
        })
      };
    } finally {
      this.interactiveDialogActive = false;
    }
  }

  /** 登记 cancelKey，并跟着所在的脚本调用一起取消；work 结束后撤掉。两样都没有时不用令牌。 */
  private async withCancelKey<T>(pluginId: string, key: string, run: PluginRunContext | undefined,
    work: (token: PluginCancelToken | undefined) => Promise<T>): Promise<T> {
    if (!key) return await work(run?.cancel);
    const token = new PluginCancelToken();
    const release = this.trackCancelKey(pluginId, key, token);
    const detach = run ? run.cancel.onCancel((): void => token.cancel()) : (): void => {};
    try {
      return await work(token);
    } finally {
      detach();
      release();
    }
  }

  /** 句柄本身跨调用有效；这里只管“等的这一会儿”：所在的脚本调用取消了就不再等。 */
  private async waitInRun<T>(run: PluginRunContext | undefined, work: Promise<T>): Promise<T> {
    return run ? await run.cancel.race(work) : await work;
  }

  private trackCancelKey(pluginId: string, key: string, token: PluginCancelToken): () => void {
    if (!key) return (): void => {};
    const full = `${pluginId}\n${key}`;
    const set = this.cancelTokens.get(full) || new Set<PluginCancelToken>();
    set.add(token);
    this.cancelTokens.set(full, set);
    return (): void => {
      set.delete(token);
      if (set.size === 0 && this.cancelTokens.get(full) === set) this.cancelTokens.delete(full);
    };
  }

  /** http.batch 与 http.batchStream 的一项；失败也返回结果，不抛错。 */
  private async runBatchItem(manifest: PluginManifest, item: Record<string, unknown>, label: string, batchInterval: number,
    token?: PluginCancelToken): Promise<PluginBatchStreamItem> {
    const responseType = item['responseType'] === 'bytes' ? 'bytes' : 'text';
    let startedAt = Date.now();
    try {
      const req: PluginHttpRequest = applyHttpTransportOptions({
        url: String(item['url'] || ''),
        method: (String(item['method'] || 'GET').toUpperCase()) as PluginHttpRequest['method'],
        headers: plainHeaders(item['headers']),
        body: item['body'] as string | Record<string, unknown> | undefined,
        responseType,
        timeoutMs: typeof item['timeoutMs'] === 'number' ? item['timeoutMs'] : 20000,
        followRedirects: false
      }, item, label);
      if (!usesCookieJar(item['cookieMode'], label)) req.useCookieJar = false;
      if (token) req.cancel = token;
      const itemInterval = item['minIntervalMs'] === undefined || item['minIntervalMs'] === null ?
        batchInterval : normalizeHttpMinInterval(item['minIntervalMs'], `${label} 的 minIntervalMs`);
      const slot = this.waitHostSlot(manifest.id, req.url, itemInterval);
      const queuedMs = token ? await token.race(slot) : await slot;
      startedAt = Date.now();
      const resp = await this.performHttpRequest(manifest, req);
      const entry: Record<string, unknown> = {
        ok: true,
        status: resp.status,
        headers: resp.headers,
        text: resp.text,
        finalUrl: resp.finalUrl,
        durationMs: Date.now() - startedAt
      };
      if (queuedMs > 0) entry['queuedMs'] = queuedMs;
      const signal = responseAccessSignal(resp);
      if (signal) entry['accessSignal'] = signal;
      return responseType === 'bytes' && resp.bytes ? { entry, bytes: resp.bytes } : { entry };
    } catch (err) {
      return { entry: httpFailureEntry(err, startedAt) };
    }
  }

  private async openStream(manifest: PluginManifest, req: PluginHttpRequest): Promise<PluginHttpStream> {
    if (!this.port.openHttpStream) throw new Error('当前环境不支持流式请求');
    return await this.followHttp<PluginHttpStream>(manifest, req,
      (next: PluginHttpRequest): Promise<PluginHttpStream> => this.port.openHttpStream!(manifest.id, next),
      (stream: PluginHttpStream): PluginHttpHead => (
        { status: stream.status(), headers: stream.headers, finalUrl: stream.finalUrl }),
      (stream: PluginHttpStream): void => stream.close());
  }

  private streamRequest(meta: Record<string, unknown>, bytes: Uint8Array | undefined, label: string): PluginHttpRequest {
    const req: PluginHttpRequest = applyHttpTransportOptions({
      url: String(meta['url'] || ''),
      method: (String(meta['method'] || 'GET').toUpperCase()) as PluginHttpRequest['method'],
      headers: plainHeaders(meta['headers']),
      body: meta['body'] as string | Record<string, unknown> | undefined,
      bodyBytes: bytes,
      timeoutMs: boundedInt(meta['timeoutMs'], `${label} 的 timeoutMs`, 1000, MAX_STREAM_LIFETIME_MS, DEFAULT_STREAM_LIFETIME_MS),
      followRedirects: false
    }, meta, label);
    if (!usesCookieJar(meta['cookieMode'], label)) req.useCookieJar = false;
    return req;
  }

  private async openPluginStream(manifest: PluginManifest, meta: Record<string, unknown>, bytes?: Uint8Array,
    run?: PluginRunContext): Promise<HostCallResult> {
    const mode = normalizeStreamMode(meta['mode']);
    const maxBytes = boundedInt(meta['maxBytes'], 'http.stream 的 maxBytes', 1, MAX_STREAM_TOTAL_BYTES, DEFAULT_STREAM_TOTAL_BYTES);
    const minIntervalMs = normalizeHttpMinInterval(meta['minIntervalMs'], 'http.stream 的 minIntervalMs');
    const cancelKey = normalizeCancelKey(meta['cancelKey'], 'http.stream');
    const req = this.streamRequest(meta, bytes, 'http.stream');
    if (mode === 'sse') {
      const headers = { ...(req.headers || {}) };
      if (!headerValue(headers, 'accept')) headers['Accept'] = 'text/event-stream';
      req.headers = headers;
      req.noStore = true;
    }
    const handle: PluginNetHandle<PluginStreamState> = this.net.reserve<PluginStreamState>(manifest.id, 'stream');
    req.cancel = handle.token;
    const release = this.trackCancelKey(manifest.id, cancelKey, handle.token);
    handle.token.onCancel((): void => {
      release();
      this.net.close(manifest.id, handle.id);
    });
    const detachRun = run ? run.cancel.onCancel((): void => handle.token.cancel()) : (): void => {};
    try {
      await handle.token.race(this.waitHostSlot(manifest.id, req.url, minIntervalMs));
      const stream = await this.openStream(manifest, req);
      handle.token.onCancel((): void => stream.close());
      this.net.attach(handle, {
        stream, mode, decoder: new Utf8StreamDecoder(), sse: new SseParser(), received: 0, maxBytes
      });
      const out: Record<string, unknown> = {
        id: handle.id, status: stream.status(), headers: stream.headers, finalUrl: stream.finalUrl || req.url
      };
      const signal = httpAccessSignal(stream.status(), stream.headers, '');
      if (signal) out['accessSignal'] = signal;
      return { metaJson: JSON.stringify(out) };
    } catch (err) {
      this.net.close(manifest.id, handle.id);
      throw err;
    } finally {
      detachRun();
    }
  }

  private async readPluginStream(manifest: PluginManifest, meta: Record<string, unknown>): Promise<HostCallResult> {
    const id = String(meta['id'] ?? '');
    const waitMs = boundedInt(meta['timeoutMs'], 'read 的 timeoutMs', 0, MAX_NET_READ_WAIT_MS, DEFAULT_NET_READ_WAIT_MS);
    return await this.net.use<PluginStreamState, HostCallResult>(manifest.id, id, 'stream',
      async (state: PluginStreamState, handle: PluginNetHandle<PluginStreamState>): Promise<HostCallResult> => {
        const deadline = Date.now() + waitMs;
        try {
          while (true) {
            const chunk = await handle.token.race(
              state.stream.read(Math.max(0, deadline - Date.now()), MAX_NET_READ_BYTES));
            const done = chunk === null;
            const data = chunk || new Uint8Array(0);
            state.received += data.byteLength;
            if (state.received > state.maxBytes) {
              throw new PluginHttpError(`响应超过 ${state.maxBytes} 字节上限`, 'TOO_LARGE');
            }
            const out: Record<string, unknown> = { done, timedOut: !done && data.byteLength === 0 };
            const status = state.stream.status();
            if (status > 0) out['status'] = status;
            let empty = data.byteLength === 0;
            if (state.mode !== 'bytes') {
              const text = state.decoder.push(data, done);
              if (state.mode === 'sse') {
                const events: PluginSseEvent[] = state.sse.push(text, done);
                out['events'] = events;
                empty = events.length === 0;
              } else {
                out['text'] = text;
                empty = text.length === 0;
              }
            }
            // 收到了字节但还拼不出一个字符或一个完整事件：接着等，别让插件白跑一趟。
            if (empty && !done && Date.now() < deadline) continue;
            if (empty && !done) out['timedOut'] = true;
            if (done) this.net.close(manifest.id, id);
            return state.mode === 'bytes' ? { metaJson: JSON.stringify(out), bytes: data } : { metaJson: JSON.stringify(out) };
          }
        } catch (err) {
          this.net.close(manifest.id, id);
          throw err;
        }
      });
  }

  /** 宿主直接写进 data/：先写到旁边的临时文件，收完再改名，中断时不会留下半个文件。 */
  private async downloadToData(manifest: PluginManifest, pluginDir: string, meta: Record<string, unknown>, bytes?: Uint8Array,
    run?: PluginRunContext): Promise<HostCallResult> {
    if (!this.port.appendFileBytes) throw new Error('当前环境不支持下载到文件');
    const rel = normalizeSafePluginRelPath(String(meta['path'] || ''));
    const target = this.resolvePluginPath(pluginDir, rel);
    if ((await this.port.statPath?.(target))?.isDirectory) throw new Error(`http.download 的 path 是已有的文件夹：${rel}`);
    const maxBytes = boundedInt(meta['maxBytes'], 'http.download 的 maxBytes', 1, MAX_DOWNLOAD_BYTES, DEFAULT_DOWNLOAD_BYTES);
    const minIntervalMs = normalizeHttpMinInterval(meta['minIntervalMs'], 'http.download 的 minIntervalMs');
    const req = this.streamRequest(meta, bytes, 'http.download');
    req.noStore = true;
    const handle = this.net.reserve<PluginHttpStream>(manifest.id, 'stream');
    req.cancel = handle.token;
    const release = this.trackCancelKey(manifest.id, normalizeCancelKey(meta['cancelKey'], 'http.download'), handle.token);
    const detachRun = run ? run.cancel.onCancel((): void => handle.token.cancel()) : (): void => {};
    const temp = `${target}.${handle.id}.part`;
    const startedAt = Date.now();
    let stream: PluginHttpStream | null = null;
    let size = 0;
    try {
      await handle.token.race(this.waitHostSlot(manifest.id, req.url, minIntervalMs));
      stream = await this.openStream(manifest, req);
      const declared = Number(headerValue(stream.headers, 'content-length') || '0');
      if (declared > maxBytes) throw new PluginHttpError(`文件大小超过 ${maxBytes} 字节上限`, 'TOO_LARGE');
      const slash = target.lastIndexOf('/');
      if (slash > 0) await this.port.mkdirs(target.slice(0, slash));
      await this.port.writeFileBytes(temp, new Uint8Array(0));
      while (true) {
        const chunk = await handle.token.race(stream.read(MAX_NET_READ_WAIT_MS, MAX_NET_READ_BYTES));
        if (chunk === null) break;
        if (chunk.byteLength === 0) throw new PluginHttpError('下载超时：30 秒没有收到数据', 'TIMEOUT');
        size += chunk.byteLength;
        if (size > maxBytes) throw new PluginHttpError(`文件大小超过 ${maxBytes} 字节上限`, 'TOO_LARGE');
        await this.port.appendFileBytes(temp, chunk);
      }
      const status = stream.status();
      const ok = status >= 200 && status < 300;
      if (ok) {
        // 改名会直接盖掉同名旧文件；先删再改的话，改名失败就新旧都没了。
        await this.port.renamePath(temp, target);
      } else {
        await this.port.removePath(temp);
      }
      const out: Record<string, unknown> = {
        ok, status, headers: stream.headers, finalUrl: stream.finalUrl || req.url, size: ok ? size : 0,
        durationMs: Date.now() - startedAt
      };
      if (ok) out['path'] = rel;
      const signal = httpAccessSignal(status, stream.headers, '');
      if (signal) out['accessSignal'] = signal;
      return { metaJson: JSON.stringify(out) };
    } catch (err) {
      try {
        await this.port.removePath(temp);
      } catch (_) {}
      throw err;
    } finally {
      if (stream) stream.close();
      detachRun();
      release();
      this.net.close(manifest.id, handle.id);
    }
  }

  private async openPluginSocket(manifest: PluginManifest, meta: Record<string, unknown>, run?: PluginRunContext): Promise<HostCallResult> {
    if (!this.port.openWebSocket) throw new Error('当前环境不支持 WebSocket');
    const url = String(meta['url'] ?? '').trim();
    const checkUrl = webSocketCheckUrl(url);
    const lifetimeMs = boundedInt(meta['timeoutMs'], 'ws.open 的 timeoutMs', 1000, MAX_STREAM_LIFETIME_MS, DEFAULT_STREAM_LIFETIME_MS);
    const transport = applyHttpTransportOptions({ url: checkUrl }, { proxy: meta['proxy'] }, 'ws.open');
    const protocols = Array.isArray(meta['protocols']) ?
      (meta['protocols'] as unknown[]).map(String).filter((item: string): boolean => /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,64}$/.test(item)).slice(0, 8) : [];
    await this.assertResolvedHostPermitted(manifest, checkUrl);
    const handle = this.net.reserve<PluginSocket>(manifest.id, 'socket');
    const release = this.trackCancelKey(manifest.id, normalizeCancelKey(meta['cancelKey'], 'ws.open'), handle.token);
    const lifetime = setTimeout((): void => {
      this.net.close(manifest.id, handle.id);
    }, lifetimeMs);
    handle.token.onCancel((): void => {
      clearTimeout(lifetime);
      release();
      this.net.close(manifest.id, handle.id);
    });
    const detachRun = run ? run.cancel.onCancel((): void => handle.token.cancel()) : (): void => {};
    const startedAt = Date.now();
    const traceReq: PluginHttpRequest = { url: checkUrl, method: 'GET' };
    try {
      const pending = this.port.openWebSocket(manifest.id, {
        url,
        headers: plainHeaders(meta['headers']),
        protocols,
        connectTimeoutMs: Math.min(lifetimeMs, 20000),
        useCookieJar: usesCookieJar(meta['cookieMode'], 'ws.open'),
        bypassProxy: transport.bypassProxy === true,
        cancel: handle.token
      });
      pending.then((late: PluginSocket): void => { if (handle.token.cancelled) late.close(); }).catch((): void => {});
      const socket = await handle.token.race(pending);
      handle.token.onCancel((): void => socket.close());
      this.net.attach(handle, socket);
      this.appendHttpTrace(manifest.id, traceReq, 0, startedAt, 101);
      return { metaJson: JSON.stringify({ id: handle.id }) };
    } catch (err) {
      this.appendHttpTrace(manifest.id, traceReq, 0, startedAt, 0, undefined, err);
      this.net.close(manifest.id, handle.id);
      throw err;
    } finally {
      detachRun();
    }
  }

  /**
   * 仅供宿主内部受控流程代表插件下载二进制（例如 .qyplugin 包），完整复用域名白名单、逐跳重定向与 DNS 防护。
   */
  async fetchProtectedBinaryForPlugin(
    declaredManifest: PluginManifest,
    url: string,
    maxBytes: number = MAX_PLUGIN_INSTALL_PACKAGE_BYTES,
    timeoutMs: number = 25000
  ): Promise<Uint8Array> {
    // 与 dispatch 一致：用户运行时授权的域名也算白名单。
    const manifest = this.effectiveManifest(declaredManifest);
    if (!manifest.permissions.includes('network')) {
      throw new Error(`插件 "${manifest.name}" 未声明 "network" 权限`);
    }
    assertPluginUrlPermitted(manifest, url);
    const resp = await this.performHttpRequest(manifest, {
      url,
      method: 'GET',
      responseType: 'bytes',
      timeoutMs,
      followRedirects: false,
      maxBytes
    });
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`下载失败 (HTTP ${resp.status})`);
    }
    const out = resp.bytes || new Uint8Array(0);
    if (out.byteLength === 0) {
      throw new Error('下载内容为空');
    }
    if (out.byteLength > maxBytes) {
      throw new Error(`文件大小超过 ${Math.floor(maxBytes / 1024 / 1024)} MiB 上限`);
    }
    return out;
  }

  /** 每次刷新都要重跑整条处理链并重新排版，限到每分钟 20 次。 */
  private takeInvalidateQuota(pluginId: string, method: string = 'reader.invalidateContent'): void {
    const now = Date.now();
    const key = `${method}|${pluginId}`;
    const recent = (this.invalidateTimes.get(key) || []).filter((at: number): boolean => now - at < 60000);
    if (recent.length >= PluginHostDispatcher.MAX_INVALIDATES_PER_MINUTE) {
      throw new Error(`${method} 每分钟最多 ${PluginHostDispatcher.MAX_INVALIDATES_PER_MINUTE} 次`);
    }
    recent.push(now);
    this.invalidateTimes.set(key, recent);
  }

  private resolvePluginPath(pluginDir: string, relRaw: string): string {
    const cleanRel = normalizeSafePluginRelPath(relRaw);
    return `${pluginDir}/${cleanRel}`;
  }

  /** 用户运行时授权的域名；宿主不支持时为空。 */
  private domainGrants(pluginId: string): string[] {
    if (!this.port.getPluginDomainGrants) return [];
    try {
      return this.port.getPluginDomainGrants(pluginId) || [];
    } catch (_) {
      return [];
    }
  }

  /**
   * 本次调用实际生效的清单：domains 追加用户运行时授权的域名。所有白名单检查（请求、逐跳重定向、
   * 媒体地址、安装包地址……）都从这里拿到同一份名单；授权只会是具体域名，不会引入 "*"，不改变须知门禁。
   */
  private effectiveManifest(manifest: PluginManifest): PluginManifest {
    return manifestWithDomains(manifest, this.domainGrants(manifest.id));
  }

  async dispatch(
    declaredManifest: PluginManifest,
    pluginDir: string,
    method: string,
    metaJson: string,
    bytes?: Uint8Array,
    options?: HostDispatchOptions
  ): Promise<HostCallResult> {
    const manifest = this.effectiveManifest(declaredManifest);
    const meta: Record<string, unknown> = metaJson ? (JSON.parse(metaJson) as Record<string, unknown>) : {};
    assertPluginCallPermitted(manifest, method, meta, this.port.isWebParseEnabled(), options);

    switch (method) {
      case 'network.grantedDomains':
        return { metaJson: JSON.stringify(this.domainGrants(manifest.id)) };

      case 'network.revokeDomain': {
        const host = normalizeGrantableDomain(meta['host'], true);
        const current = this.domainGrants(manifest.id);
        const next = current.filter((item: string): boolean => item !== host);
        if (next.length === current.length || !this.port.setPluginDomainGrants) {
          return { metaJson: 'false' };
        }
        await this.port.setPluginDomainGrants(manifest.id, next);
        return { metaJson: 'true' };
      }

      case 'network.requestDomain': {
        const host = normalizeGrantableDomain(meta['host'], manifest.permissions.includes('network.lan'));
        // 清单里已经声明过（含 *.example.com 通配）或之前授权过：直接放行，不再打扰用户。
        if (matchesDomainAllowlist(host, manifest.domains)) {
          return { metaJson: 'true' };
        }
        if (!this.port.confirmPluginDomainGrant || !this.port.setPluginDomainGrants) {
          throw new Error('当前环境不支持运行时授权域名');
        }
        const current = this.domainGrants(manifest.id);
        if (current.length >= MAX_PLUGIN_DOMAIN_GRANTS) {
          throw new Error(`已授权的域名达到上限 ${MAX_PLUGIN_DOMAIN_GRANTS} 个，请先用 network.revokeDomain 撤销不用的`);
        }
        if (this.interactiveDialogActive) {
          throw new Error('已有正在进行的系统交互弹窗，请等待完成后重试');
        }
        const request: PluginDomainGrantRequest = {
          pluginId: manifest.id,
          pluginName: manifest.name,
          host,
          reason: sanitizeUiPromptNote(meta['reason'], 60)
        };
        this.interactiveDialogActive = true;
        let granted = false;
        try {
          granted = await this.port.confirmPluginDomainGrant(request);
        } finally {
          this.interactiveDialogActive = false;
        }
        if (!granted) return { metaJson: 'false' };
        const latest = this.domainGrants(manifest.id);
        if (latest.indexOf(host) < 0) {
          await this.port.setPluginDomainGrants(manifest.id, latest.concat([host]).slice(0, MAX_PLUGIN_DOMAIN_GRANTS));
        }
        // 新授权的主机可能刚被 DNS 检查判过；让下一次请求重新解析。
        this.dnsVerdicts.delete(host.split(':')[0]);
        return { metaJson: 'true' };
      }

      case 'env.sleep': {
        const ms = normalizePluginSleepMs(meta['ms']);
        if (ms > 0) await this.waitInRun(options?.run, delayMs(ms));
        return { metaJson: 'true' };
      }

      case 'env.run': {
        const run = options?.run;
        return {
          metaJson: JSON.stringify(run ? {
            runId: run.id,
            deadlineAt: run.deadlineAt,
            remainingMs: Math.max(0, run.deadlineAt - Date.now()),
            cancelled: run.cancel.cancelled
          } : null)
        };
      }

      case 'env.info': {
        const hostVersion = this.port.hostVersion?.() || { name: '', code: 0 };
        return {
          metaJson: JSON.stringify({
            pluginId: manifest.id,
            version: manifest.version,
            hostVersion: hostVersion.name,
            hostBuild: hostVersion.code,
            platform: this.port.platformName(),
            darkMode: this.port.isDarkMode(),
            locale: 'zh-CN',
            // 宿主能力标记：插件据此决定是否返回依赖新宿主的字段，旧宿主上没有对应键。
            capabilities: {
              // contentSources 漫画图片条目支持 reorder（原生条带重排）
              pluginImageReorder: true,
              // reader.invalidateContent
              readerInvalidateContent: true,
              // contentProcessor 返回 { text, deferred: { handler, payload } }
              contentProcessorDeferred: true,
              // kv.getMany / setMany / deleteMany
              kvBatch: true,
              // qingye.cache
              fileCache: Boolean(this.port.pluginCacheDir),
              // http 的 cookieMode、throwOnError: false、errorCode 与 http.clearCookies
              httpCookieMode: true,
              httpErrorCode: true,
              // ui.openPanel 的 tabId / presentation / navigationStyle / capsule / statusBar / backgroundStyle / replace，以及面板叠层与 ui.onResume
              panelOpenOptions: true,
              // ui.pickFile 的 multiple / maxCount
              pickFileMultiple: Boolean(this.port.pickImportFiles),
              // ui.pickFile 的 folder；看设备，不支持选文件夹的为 false
              pickFolder: Boolean(this.port.pickImportFolder) && this.port.canPickFolder?.() === true,
              // ui.verifyWeb 的 detail、waitForSelector 自动完成，面板里的 ui.verifyWeb，以及 loginWeb 的 cookieNamesSeen
              verifyWebDetail: Boolean(this.port.openVerifyWebDetail),
              // source.openBook 的第二个参数（指定章节、直接开读）与 { book } 写法；自己内容源的条目带 bookUrl
              sourceOpenOptions: true,
              // 图片条目的 reorder 支持到 16 Mi 像素（旧宿主为 4 Mi）
              pluginImageReorderLarge: true,
              // audio.player 曲目的 lazySource、updateTrackSource，队列最多 5000 条
              audioLazyQueue: Boolean(this.port.audioPlayerUpdateTrackSource),
              // audio.player.setVolume 与 setTimer 的 fadeOutSeconds
              audioPlayerVolume: Boolean(this.port.audioPlayerSetVolume),
              // http.cookieNames
              httpCookieNames: Boolean(this.port.pluginCookieNames),
              // env.network 与面板 lifecycle.onForeground / onBackground / onNetworkChange
              networkState: Boolean(this.port.networkState),
              haptic: Boolean(this.port.haptic),
              // qingye.speech（需 speech）
              speech: Boolean(this.port.speechSpeak),
              // contributes.tts 的 voicesHandler、wallTimeoutMs / cpuTimeoutMs、音色的 gender / description / group / disabled，
              // 合成入参里的书与章，以及 tts.refreshVoices
              ttsDynamicVoices: Boolean(this.port.refreshTtsVoices),
              // readerEvents 的 ttsStart / ttsPause / ttsResume / ttsChapterChange / ttsStop
              ttsEvents: true,
              // env.run：这次调用还剩多少时间、是否已被取消
              runContext: true,
              // deferred 的分轮续跑、afterReturn 与 reader.getContentTask
              contentTaskRounds: Boolean(this.port.getContentTask),
              // cancelKey 与 http.cancel、httpVersion / proxy / cache 选项、accessSignal
              httpCancel: true,
              httpTransportOptions: true,
              httpAccessSignal: true,
              // http.stream、http.batchStream、http.download、ws.open
              httpStream: Boolean(this.port.openHttpStream),
              httpDownload: Boolean(this.port.openHttpStream && this.port.appendFileBytes),
              webSocket: Boolean(this.port.openWebSocket),
              fsAppend: Boolean(this.port.appendFileBytes),
              // 划线带 style / own，addAnnotation 接受 style、prefix、suffix
              annotationOwnership: true,
              // 音频内容源的 handlers.playback 与 content 入参里的 intent
              audioPlaybackEvents: true,
              contentIntent: true,
              // reader.addAnnotations / deleteAnnotations，以及划线的 opacity、underlineWidth、listed
              annotationBatch: Boolean(this.port.addBookAnnotations),
              // readerEvents 的 annotationClick
              annotationClick: true,
              // reader.getLastBookContext / getToc / getBookInfo，以及上下文里的 chapterCount、前后章名
              readerOutline: Boolean(this.port.getBookToc),
              // reader.getChapterText / peekChapters
              readerChapterText: Boolean(this.port.getChapterTexts),
              // qingye.bookshelf（需 bookshelf.list）
              bookshelfList: Boolean(this.port.listShelfBooks),
              // getChapterText / peekChapters 的 bookUrl
              chapterTextByBook: Boolean(this.port.getChapterTexts),
              // getChapterText / peekChapters 的 masked
              chapterTextMasked: Boolean(this.port.getChapterTexts),
              // bookshelf.list 的 addedAt / startedAt / finishedAt / latestChapterUpdatedAt，本地书的 shelfAdd / shelfRemove
              bookshelfTimeline: Boolean(this.port.listShelfBooks),
              // readerEvents 的 bookFinished
              bookFinishedEvent: true,
              // bookshelf.list 的 coverUrl、wordCount 与 getBookInfo 的 coverUrl
              shelfCover: Boolean(this.port.listShelfBooks),
              // 书架列表、书籍信息、上下文里的 workId，readerEvents 的 bookSourceChange
              workId: Boolean(this.port.listShelfBooks),
              // bookshelf.getReadingStats / getReadingSessions（需 bookshelf.stats）
              readingStats: Boolean(this.port.getReadingStats),
              // reader.updateAnnotation(s)，getAnnotations 带 prefix / suffix / underlineWidth / userEdited
              annotationUpdate: Boolean(this.port.updateBookAnnotations),
              // reader.listAnnotations（需 annotations.list），划线带 origin / updatedAt，readerEvents 的 annotationChange
              annotationList: Boolean(this.port.listAnnotations),
              // 划线的 listed: 'hidden'
              annotationHidden: Boolean(this.port.listAnnotations),
              // readerEvents 的 shelfAdd / shelfRemove，上下文里的 inShelf，bookshelf.has
              shelfEvents: Boolean(this.port.isBookOnShelf),
              // readerEvents 的 progressSave
              progressEvents: true,
              // contentProcessor 返回的 titleInImage
              titleInImage: true,
              // reader.invalidateContent 的 scope: 'loaded'
              invalidateLoaded: true,
              // reader.setStyleRules / getStyleRules
              styleRules: Boolean(this.port.setPluginStyleRules),
              // reader.pickFont 与样式规则的 fontId
              styleRuleFont: Boolean(this.port.pickPluginFont),
              // 样式规则的 align
              styleRuleAlign: Boolean(this.port.setPluginStyleRules),
              // contentProcessor 返回的 styleRanges，样式规则可以不写 pattern
              styleRanges: Boolean(this.port.setPluginStyleRules),
              // bookshelf.openBook 的 quote
              openBookQuote: Boolean(this.port.openShelfBook),
              // annotationClick 返回 { sheet }
              annotationSheet: true,
              // readerActions 的 stateHandler
              readerActionState: true,
              // source.restore
              sourceRestore: Boolean(this.port.restorePluginSources),
              // contentProcessor 入参的 markerOffsets，划线原文可以跨过占位符
              contentOffsetMap: true,
              // 互动标记的 cardOnly：只画热评卡，不画气泡
              commentCardOnly: true,
              // contributes.interaction 的 nativeDetails，panelHandler 返回 { sheet }
              interactionNativeDetails: true,
              // settings 的 group / dependsOn，actions 的 description / danger / confirm，settingsStatusHandler
              settingsLayout: true,
              // contributes.bookCards
              bookCards: true
            }
          })
        };
      }

      case 'config.get': {
        const cfg = this.getConfigMap(manifest.id);
        const key = String(meta['key'] || '');
        return { metaJson: JSON.stringify(key ? (cfg[key] ?? null) : cfg) };
      }

      case 'config.set': {
        const key = String(meta['key'] || '');
        if (!key) throw new Error('config.set 缺少 key');
        await this.setConfigValue(manifest.id, key, meta['value']);
        return { metaJson: 'true' };
      }

      case 'secrets.get': {
        const val = await this.port.getSecret(manifest.id, String(meta['key'] || ''));
        return { metaJson: JSON.stringify(val) };
      }

      case 'secrets.set': {
        await this.port.setSecret(manifest.id, String(meta['key'] || ''), String(meta['value'] ?? ''));
        return { metaJson: 'true' };
      }

      case 'kv.get': {
        const store = await this.readKv(manifest.id);
        const k = String(meta['key'] || '');
        if (k === PluginHostDispatcher.KV_TTL_META_KEY) {
          return { metaJson: 'null' };
        }
        return { metaJson: JSON.stringify(store[k] !== undefined ? store[k] : null) };
      }

      case 'kv.set': {
        const k = String(meta['key'] || '');
        if (!k || k === PluginHostDispatcher.KV_TTL_META_KEY) {
          throw new Error('kv.set 键名无效');
        }
        const expiresAt = kvExpiresAt(meta['ttlMs']);
        await this.mutateKv(manifest.id, (store: Record<string, unknown>, ttlMap: Record<string, number>): boolean => {
          store[k] = meta['value'];
          if (expiresAt > 0) ttlMap[k] = expiresAt;
          else delete ttlMap[k];
          return true;
        });
        return { metaJson: 'true' };
      }

      case 'kv.delete': {
        const k = String(meta['key'] || '');
        if (k && k !== PluginHostDispatcher.KV_TTL_META_KEY) {
          await this.mutateKv(manifest.id, (store: Record<string, unknown>, ttlMap: Record<string, number>): boolean => {
            const existed = store[k] !== undefined;
            delete store[k];
            delete ttlMap[k];
            return existed;
          });
        }
        return { metaJson: 'true' };
      }

      case 'kv.keys': {
        const store = await this.readKv(manifest.id);
        return {
          metaJson: JSON.stringify(
            Object.keys(store).filter((k) => k !== PluginHostDispatcher.KV_TTL_META_KEY)
          )
        };
      }

      case 'kv.deletePrefix': {
        const prefix = String(meta['prefix'] || '');
        let removed = 0;
        await this.mutateKv(manifest.id, (store: Record<string, unknown>, ttlMap: Record<string, number>): boolean => {
          for (const k of Object.keys(store)) {
            if (k === PluginHostDispatcher.KV_TTL_META_KEY) continue;
            if (!prefix || k.startsWith(prefix)) {
              delete store[k];
              delete ttlMap[k];
              removed++;
            }
          }
          return removed > 0;
        });
        return { metaJson: JSON.stringify(removed) };
      }

      case 'kv.usage': {
        const store = await this.readKv(manifest.id);
        const serialized = JSON.stringify(store);
        const keyCount = Object.keys(store).filter((k) => k !== PluginHostDispatcher.KV_TTL_META_KEY).length;
        return {
          metaJson: JSON.stringify({
            bytes: serialized.length,
            limitBytes: PluginHostDispatcher.MAX_KV_JSON_BYTES,
            keyCount
          })
        };
      }

      case 'kv.getMany': {
        const keys = normalizeKeyList(meta['keys'], 'kv.getMany');
        const store = await this.readKv(manifest.id);
        const out: Record<string, unknown> = {};
        for (const k of keys) {
          if (k !== PluginHostDispatcher.KV_TTL_META_KEY && store[k] !== undefined) out[k] = store[k];
        }
        return { metaJson: JSON.stringify(out) };
      }

      case 'kv.setMany': {
        const entries = normalizeEntryMap(meta['entries'], 'kv.setMany');
        if (entries[PluginHostDispatcher.KV_TTL_META_KEY] !== undefined) throw new Error('kv.setMany 键名无效');
        const expiresAt = kvExpiresAt(meta['ttlMs']);
        // 一次写盘：要么全部生效，要么（超额时）全部不生效。
        await this.mutateKv(manifest.id, (store: Record<string, unknown>, ttlMap: Record<string, number>): boolean => {
          for (const k of Object.keys(entries)) {
            store[k] = entries[k];
            if (expiresAt > 0) ttlMap[k] = expiresAt;
            else delete ttlMap[k];
          }
          return Object.keys(entries).length > 0;
        });
        return { metaJson: 'true' };
      }

      case 'kv.deleteMany': {
        const keys = normalizeKeyList(meta['keys'], 'kv.deleteMany');
        let removed = 0;
        await this.mutateKv(manifest.id, (store: Record<string, unknown>, ttlMap: Record<string, number>): boolean => {
          for (const k of keys) {
            if (k === PluginHostDispatcher.KV_TTL_META_KEY || store[k] === undefined) continue;
            delete store[k];
            delete ttlMap[k];
            removed++;
          }
          return removed > 0;
        });
        return { metaJson: JSON.stringify(removed) };
      }

      case 'cache.get': {
        return { metaJson: await this.fileCache.get(manifest.id, cacheKey(meta['key'])) ?? 'null' };
      }

      case 'cache.getMany': {
        const parts: string[] = [];
        for (const key of normalizeKeyList(meta['keys'], 'cache.getMany')) {
          const value = await this.fileCache.get(manifest.id, cacheKey(key));
          if (value !== null) parts.push(`${JSON.stringify(key)}:${value}`);
        }
        return { metaJson: `{${parts.join(',')}}` };
      }

      case 'cache.set': {
        await this.fileCache.set(manifest.id, cacheKey(meta['key']), JSON.stringify(meta['value'] ?? null),
          kvExpiresAt(meta['ttlMs']));
        return { metaJson: 'true' };
      }

      case 'cache.setMany': {
        const entries = normalizeEntryMap(meta['entries'], 'cache.setMany');
        const expiresAt = kvExpiresAt(meta['ttlMs']);
        for (const key of Object.keys(entries)) cacheKey(key);
        for (const key of Object.keys(entries)) {
          await this.fileCache.set(manifest.id, key, JSON.stringify(entries[key] ?? null), expiresAt);
        }
        return { metaJson: 'true' };
      }

      case 'cache.delete': {
        const removed = await this.fileCache.delete(manifest.id, [cacheKey(meta['key'])]);
        return { metaJson: JSON.stringify(removed > 0) };
      }

      case 'cache.clear': {
        return { metaJson: JSON.stringify(await this.fileCache.clear(manifest.id, String(meta['prefix'] ?? ''))) };
      }

      case 'cache.usage': {
        return { metaJson: JSON.stringify(await this.fileCache.usage(manifest.id)) };
      }

      case 'fs.readText': {
        const target = this.resolvePluginPath(pluginDir, String(meta['path'] || ''));
        const text = await this.port.readFileText(target);
        return { metaJson: JSON.stringify(text) };
      }

      case 'fs.readBytes': {
        const target = this.resolvePluginPath(pluginDir, String(meta['path'] || ''));
        const rawBytes = await this.port.readFileBytes(target);
        return { metaJson: 'null', bytes: rawBytes };
      }

      case 'fs.writeText': {
        const target = this.resolvePluginPath(pluginDir, String(meta['path'] || ''));
        const slash = target.lastIndexOf('/');
        if (slash > 0) await this.port.mkdirs(target.slice(0, slash));
        await this.port.writeFileText(target, String(meta['text'] ?? ''));
        return { metaJson: 'true' };
      }

      case 'fs.writeBytes': {
        const target = this.resolvePluginPath(pluginDir, String(meta['path'] || ''));
        const slash = target.lastIndexOf('/');
        if (slash > 0) await this.port.mkdirs(target.slice(0, slash));
        await this.port.writeFileBytes(target, bytes || new Uint8Array(0));
        return { metaJson: 'true' };
      }

      case 'fs.appendBytes': {
        if (!this.port.appendFileBytes) throw new Error('当前环境不支持追加写入');
        const target = this.resolvePluginPath(pluginDir, String(meta['path'] || ''));
        const slash = target.lastIndexOf('/');
        if (slash > 0) await this.port.mkdirs(target.slice(0, slash));
        await this.port.appendFileBytes(target, bytes || new Uint8Array(0));
        return { metaJson: 'true' };
      }

      case 'fs.list': {
        const rel = String(meta['path'] || 'assets');
        const target = this.resolvePluginPath(pluginDir, rel);
        if (!(await this.port.exists(target))) return { metaJson: '[]' };
        if (meta['recursive'] === true) {
          const out: string[] = [];
          await this.listDirRecursive(target, '', 0, out);
          return { metaJson: JSON.stringify(out) };
        }
        const names = await this.port.listDir(target);
        return { metaJson: JSON.stringify(names) };
      }

      case 'fs.stat': {
        const target = this.resolvePluginPath(pluginDir, String(meta['path'] || ''));
        if (this.port.statPath) {
          const st = await this.port.statPath(target);
          if (!st) {
            return { metaJson: JSON.stringify({ exists: false, isDirectory: false, size: 0, mtimeMs: 0 }) };
          }
          return { metaJson: JSON.stringify(st) };
        }
        const ex = await this.port.exists(target);
        return { metaJson: JSON.stringify({ exists: ex, isDirectory: false, size: 0, mtimeMs: 0 }) };
      }

      case 'fs.mkdir': {
        const target = this.resolvePluginPath(pluginDir, String(meta['path'] || ''));
        await this.port.mkdirs(target);
        return { metaJson: 'true' };
      }

      case 'fs.rename': {
        const fromAbs = this.resolvePluginPath(pluginDir, String(meta['from'] || ''));
        const toAbs = this.resolvePluginPath(pluginDir, String(meta['to'] || ''));
        await this.port.renamePath(fromAbs, toAbs);
        return { metaJson: 'true' };
      }

      case 'fs.remove': {
        const target = this.resolvePluginPath(pluginDir, String(meta['path'] || ''));
        await this.port.removePath(target);
        return { metaJson: 'true' };
      }

      case 'http.request': {
        const sliceOpts = normalizeHttpSliceOptions(meta);
        const req: PluginHttpRequest = {
          url: String(meta['url'] || ''),
          method: (String(meta['method'] || 'GET').toUpperCase()) as PluginHttpRequest['method'],
          headers: (meta['headers'] && typeof meta['headers'] === 'object')
            ? (meta['headers'] as Record<string, string>)
            : undefined,
          body: meta['body'] as string | Record<string, unknown> | undefined,
          bodyBytes: bytes,
          responseType: meta['responseType'] === 'bytes' ? 'bytes' : 'text',
          timeoutMs: typeof meta['timeoutMs'] === 'number' ? meta['timeoutMs'] : 20000,
          followRedirects: false,
          maxBytes: sliceOpts.maxBytes,
          truncateOnLimit: sliceOpts.truncateOnLimit || undefined,
          returnPartialOnTimeout: sliceOpts.returnPartialOnTimeout || undefined
        };
        if (!usesCookieJar(meta['cookieMode'], 'http.request')) req.useCookieJar = false;
        applyHttpTransportOptions(req, meta, 'http.request');
        const cancelKey = normalizeCancelKey(meta['cancelKey'], 'http.request');
        const softErrors = meta['throwOnError'] === false;
        const minIntervalMs = normalizeHttpMinInterval(meta['minIntervalMs'], 'http.request 的 minIntervalMs');
        let queuedMs = 0;
        let startedAt = Date.now();
        let resp: PluginHttpResponse;
        try {
          resp = await this.withCancelKey(manifest.id, cancelKey, options?.run, async (token?: PluginCancelToken): Promise<PluginHttpResponse> => {
            if (token) req.cancel = token;
            const slot = this.waitHostSlot(manifest.id, req.url, minIntervalMs);
            queuedMs = token ? await token.race(slot) : await slot;
            startedAt = Date.now();
            return await this.performHttpRequest(manifest, req);
          });
        } catch (err) {
          if (!softErrors) throw err;
          return { metaJson: JSON.stringify(httpFailureEntry(err, startedAt)) };
        }
        const outMeta: Record<string, unknown> = {
          status: resp.status,
          headers: resp.headers,
          text: resp.text,
          finalUrl: resp.finalUrl,
          // 含逐跳重定向的总耗时（毫秒），插件测速 / 选线路用。
          durationMs: Date.now() - startedAt
        };
        if (softErrors) outMeta['ok'] = true;
        if (queuedMs > 0) outMeta['queuedMs'] = queuedMs;
        if (resp.truncated !== undefined) outMeta['truncated'] = resp.truncated;
        if (resp.bytesRead !== undefined) outMeta['bytesRead'] = resp.bytesRead;
        if (resp.timedOut !== undefined) outMeta['timedOut'] = resp.timedOut;
        const signal = responseAccessSignal(resp);
        if (signal) outMeta['accessSignal'] = signal;
        return {
          metaJson: JSON.stringify(outMeta),
          bytes: resp.bytes
        };
      }

      case 'http.batch': {
        const rawReqs = Array.isArray(meta['requests']) ? (meta['requests'] as Record<string, unknown>[]) : [];
        const total = Math.min(rawReqs.length, PluginHostDispatcher.MAX_BATCH_REQUESTS);
        const rawConc = typeof meta['concurrency'] === 'number' && Number.isFinite(meta['concurrency'])
          ? Math.floor(meta['concurrency'])
          : 4;
        const concurrency = Math.min(Math.max(rawConc, 1), PluginHostDispatcher.MAX_BATCH_CONCURRENCY);
        // 批量级 minIntervalMs 作为每项的默认值，单项可自己覆盖；同一主机的项按间隔依次发出。
        const batchInterval = normalizeHttpMinInterval(meta['minIntervalMs'], 'http.batch 的 minIntervalMs');
        const results: Record<string, unknown>[] = new Array(total);
        let nextIndex = 0;
        let totalBinaryBytes = 0;

        const runWorker = async (token?: PluginCancelToken): Promise<void> => {
          while (true) {
            const idx = nextIndex++;
            if (idx >= total) return;
            const startedAt = Date.now();
            const done = await this.runBatchItem(manifest, rawReqs[idx], `http.batch.requests[${idx}]`, batchInterval, token);
            results[idx] = done.entry;
            if (!done.bytes) continue;
            totalBinaryBytes += done.bytes.byteLength;
            if (totalBinaryBytes > PluginHostDispatcher.MAX_BATCH_TOTAL_BYTES) {
              results[idx] = httpFailureEntry(
                new PluginHttpError('http.batch 二进制响应总大小超过 16 MiB 上限', 'TOO_LARGE'), startedAt);
            } else {
              done.entry['bytesBase64'] = this.port.base64Encode(done.bytes);
            }
          }
        };

        await this.withCancelKey(manifest.id, normalizeCancelKey(meta['cancelKey'], 'http.batch'), options?.run,
          async (token?: PluginCancelToken): Promise<void> => {
            const workers: Promise<void>[] = [];
            const workerCount = Math.min(concurrency, Math.max(total, 0));
            for (let w = 0; w < workerCount; w++) {
              workers.push(runWorker(token));
            }
            await Promise.all(workers);
          });
        return { metaJson: JSON.stringify(results) };
      }

      case 'http.batchOpen': {
        const requests = meta['requests'] as Record<string, unknown>[];
        const concurrency = boundedInt(meta['concurrency'], 'http.batchStream 的 concurrency', 1,
          PluginHostDispatcher.MAX_BATCH_CONCURRENCY, 4);
        const interval = normalizeHttpMinInterval(meta['minIntervalMs'], 'http.batchStream 的 minIntervalMs');
        const cancelKey = normalizeCancelKey(meta['cancelKey'], 'http.batchStream');
        const handle = this.net.reserve<PluginBatchStream>(manifest.id, 'batch');
        const release = this.trackCancelKey(manifest.id, cancelKey, handle.token);
        handle.token.onCancel((): void => {
          release();
          this.net.close(manifest.id, handle.id);
        });
        this.net.attach(handle, new PluginBatchStream(requests.length, concurrency, handle.token,
          async (index: number, token: PluginCancelToken): Promise<PluginBatchStreamItem> => {
            const item = await this.runBatchItem(manifest, requests[index], `http.batchStream.requests[${index}]`, interval, token);
            item.entry['index'] = index;
            return item;
          }));
        return { metaJson: JSON.stringify({ id: handle.id, total: requests.length }) };
      }

      case 'http.batchNext': {
        const id = String(meta['id'] ?? '');
        const waitMs = boundedInt(meta['timeoutMs'], 'next 的 timeoutMs', 0, MAX_NET_READ_WAIT_MS, DEFAULT_NET_READ_WAIT_MS);
        return await this.net.use<PluginBatchStream, HostCallResult>(manifest.id, id, 'batch',
          async (batch: PluginBatchStream): Promise<HostCallResult> => {
            const item = await this.waitInRun(options?.run, batch.next(waitMs));
            const pending = batch.pending();
            // 最后一条交出去就关掉；插件再取会从自己这边得到 done。
            if (pending === 0) this.net.close(manifest.id, id);
            const out: Record<string, unknown> = {
              item: item ? item.entry : null, pending, done: item === null && pending === 0
            };
            return item && item.bytes ? { metaJson: JSON.stringify(out), bytes: item.bytes } : { metaJson: JSON.stringify(out) };
          });
      }

      case 'http.open':
        return await this.openPluginStream(manifest, meta, bytes, options?.run);

      case 'http.read':
        return await this.waitInRun(options?.run, this.readPluginStream(manifest, meta));

      case 'http.close':
      case 'ws.close':
        return { metaJson: JSON.stringify(this.net.close(manifest.id, String(meta['id'] ?? ''))) };

      case 'http.cancel': {
        const key = normalizeCancelKey(meta['cancelKey'], 'http.cancel');
        if (!key) throw new Error('http.cancel 需要 cancelKey');
        const active = this.cancelTokens.get(`${manifest.id}\n${key}`);
        const tokens: PluginCancelToken[] = active ? Array.from(active) : [];
        for (const token of tokens) token.cancel();
        return { metaJson: JSON.stringify(tokens.length) };
      }

      case 'http.download':
        return await this.downloadToData(manifest, pluginDir, meta, bytes, options?.run);

      case 'ws.open':
        return await this.openPluginSocket(manifest, meta, options?.run);

      case 'ws.send': {
        const text = String(meta['text'] ?? '');
        if ((bytes ? bytes.byteLength : text.length) > MAX_WS_MESSAGE_BYTES) {
          throw new Error('ws.send 单条消息最多 4 MiB');
        }
        return await this.net.use<PluginSocket, HostCallResult>(manifest.id, String(meta['id'] ?? ''), 'socket',
          async (socket: PluginSocket, handle: PluginNetHandle<PluginSocket>): Promise<HostCallResult> => {
            await handle.token.race(socket.send(bytes || text));
            return { metaJson: 'true' };
          });
      }

      case 'ws.read': {
        const id = String(meta['id'] ?? '');
        const waitMs = boundedInt(meta['timeoutMs'], 'ws.read 的 timeoutMs', 0, MAX_NET_READ_WAIT_MS, DEFAULT_NET_READ_WAIT_MS);
        return await this.net.use<PluginSocket, HostCallResult>(manifest.id, id, 'socket',
          async (socket: PluginSocket): Promise<HostCallResult> => {
            const got = await this.waitInRun(options?.run, socket.read(waitMs));
            const packed = packSocketFrames(got.frames as PluginSocketFrame[]);
            const out: Record<string, unknown> = { frames: packed.list, closed: got.closed };
            if (got.code !== undefined) out['code'] = got.code;
            if (got.reason) out['reason'] = got.reason;
            if (got.error) out['error'] = got.error;
            if (got.closed) this.net.close(manifest.id, id);
            return packed.bytes ? { metaJson: JSON.stringify(out), bytes: packed.bytes } : { metaJson: JSON.stringify(out) };
          });
      }

      case 'http.clearCookies': {
        const url = String(meta['url'] ?? '').trim();
        if (!url) {
          if (!this.port.clearPluginCookies) return { metaJson: 'false' };
          await this.port.clearPluginCookies(manifest.id);
          return { metaJson: 'true' };
        }
        assertPluginUrlPermitted(manifest, url);
        if (!this.port.clearPluginCookiesForUrl) return { metaJson: 'false' };
        await this.port.clearPluginCookiesForUrl(manifest.id, url);
        return { metaJson: 'true' };
      }

      case 'parser.css': {
        const out = await this.port.cssSelect(String(meta['html'] || ''), String(meta['rule'] || ''), false);
        return { metaJson: JSON.stringify(out) };
      }

      case 'parser.cssAll': {
        const out = await this.port.cssSelect(String(meta['html'] || ''), String(meta['rule'] || ''), true);
        return { metaJson: JSON.stringify(out) };
      }

      case 'parser.xpath': {
        const out = await this.port.xpathSelect(String(meta['html'] || ''), String(meta['expr'] || ''));
        return { metaJson: JSON.stringify(out) };
      }

      case 'parser.jsonpath': {
        const out = await this.port.jsonPathSelect(String(meta['json'] || ''), String(meta['expr'] || ''));
        return { metaJson: JSON.stringify(out) };
      }

      case 'parser.regex': {
        const rep = meta['replacement'] === null || meta['replacement'] === undefined
          ? null
          : String(meta['replacement']);
        const out = await this.port.regexTransform(
          String(meta['text'] || ''),
          String(meta['pattern'] || ''),
          rep
        );
        return { metaJson: JSON.stringify(out) };
      }

      case 'crypto.hash': {
        const inputBytes = bytes ?? utf8Bytes(String(meta['text'] ?? ''));
        const hex = await this.port.digestHex(String(meta['algorithm'] || 'SHA256'), inputBytes);
        return { metaJson: JSON.stringify(hex) };
      }

      case 'crypto.hmac': {
        let keyBytes: Uint8Array;
        const keyBase64 = typeof meta['keyBase64'] === 'string' ? meta['keyBase64'].trim() : '';
        const keyHex = typeof meta['keyHex'] === 'string' ? meta['keyHex'].trim() : '';
        if (keyBase64) {
          keyBytes = this.port.base64Decode(keyBase64);
        } else if (keyHex) {
          const out = new Uint8Array(Math.floor(keyHex.length / 2));
          for (let i = 0; i < out.length; i++) {
            out[i] = parseInt(keyHex.slice(i * 2, i * 2 + 2), 16) || 0;
          }
          keyBytes = out;
        } else {
          keyBytes = utf8Bytes(String(meta['key'] ?? ''));
        }
        const inputBytes = bytes ?? utf8Bytes(String(meta['text'] ?? ''));
        const hex = await this.port.hmacHex(String(meta['algorithm'] || 'SHA256'), keyBytes, inputBytes);
        return { metaJson: JSON.stringify(hex) };
      }

      case 'crypto.aesEncrypt': {
        const encrypted = await this.port.aesEncrypt(meta as unknown as PluginAesOptions, bytes || new Uint8Array(0));
        return { metaJson: 'null', bytes: encrypted };
      }

      case 'crypto.aesDecrypt': {
        const decrypted = await this.port.aesDecrypt(meta as unknown as PluginAesOptions, bytes || new Uint8Array(0));
        return { metaJson: 'null', bytes: decrypted };
      }

      case 'crypto.base64Encode': {
        const inputBytes = bytes ?? utf8Bytes(String(meta['text'] ?? ''));
        return { metaJson: JSON.stringify(this.port.base64Encode(inputBytes)) };
      }

      case 'crypto.base64Decode': {
        const decoded = this.port.base64Decode(String(meta['text'] || ''));
        return { metaJson: 'null', bytes: decoded };
      }

      case 'reader.getBookContext': {
        const ctx = await this.port.getActiveBookContext();
        return { metaJson: JSON.stringify(ctx) };
      }

      case 'reader.getLastBookContext': {
        const ctx = this.port.getLastBookContext
          ? await this.port.getLastBookContext(manifest.permissions.includes('bookshelf.list'))
          : await this.port.getActiveBookContext();
        return { metaJson: JSON.stringify(ctx) };
      }

      case 'reader.getToc': {
        if (!this.port.getBookToc) throw new Error('当前环境不支持读取目录');
        const toc = await this.port.getBookToc(normalizePluginBookUrl(meta['bookUrl']),
          manifest.permissions.includes('bookshelf.list'));
        const offset = clampPluginInteger(meta['offset'], 0, 0, Number.MAX_SAFE_INTEGER);
        const limit = clampPluginInteger(meta['limit'], MAX_PLUGIN_TOC_ENTRIES, 1, MAX_PLUGIN_TOC_ENTRIES);
        return { metaJson: JSON.stringify(toc.slice(offset, offset + limit)) };
      }

      case 'reader.getBookInfo': {
        if (!this.port.getBookInfo) throw new Error('当前环境不支持读取书籍信息');
        const info = await this.port.getBookInfo(normalizePluginBookUrl(meta['bookUrl']),
          manifest.permissions.includes('bookshelf.list'), manifest.id);
        return { metaJson: JSON.stringify(info) };
      }

      case 'reader.getChapterText': {
        if (!this.port.getChapterTexts) throw new Error('当前环境不支持读取章节正文');
        const texts = await this.port.getChapterTexts(normalizePluginChapterIndexes([meta['chapterIndex']]),
          normalizePluginBookUrl(meta['bookUrl']), manifest.permissions.includes('bookshelf.list'), meta['masked'] === true);
        return { metaJson: JSON.stringify(texts[0] ? texts[0].text : null) };
      }

      case 'reader.peekChapters': {
        if (!this.port.getChapterTexts) throw new Error('当前环境不支持读取章节正文');
        const texts = await this.port.getChapterTexts(normalizePluginChapterIndexes(meta['chapterIndexes']),
          normalizePluginBookUrl(meta['bookUrl']), manifest.permissions.includes('bookshelf.list'), meta['masked'] === true);
        return { metaJson: JSON.stringify(texts) };
      }

      case 'bookshelf.list': {
        if (!this.port.listShelfBooks) throw new Error('当前环境不支持读取书架');
        const page = await this.port.listShelfBooks({
          offset: clampPluginInteger(meta['offset'], 0, 0, Number.MAX_SAFE_INTEGER),
          limit: clampPluginInteger(meta['limit'], 100, 1, MAX_PLUGIN_SHELF_PAGE),
          startedOnly: meta['startedOnly'] === true,
          includeReadTime: meta['includeReadTime'] === true
        }, manifest.id);
        return { metaJson: JSON.stringify(page) };
      }

      case 'bookshelf.getReadingStats': {
        if (!this.port.getReadingStats) throw new Error('当前环境不支持读取阅读统计');
        const range = normalizePluginReadingRange(meta['from'], meta['to'], method, MAX_READING_STATS_DAYS);
        return {
          metaJson: JSON.stringify(await this.port.getReadingStats({
            from: range[0],
            to: range[1],
            bookUrl: normalizePluginBookUrl(meta['bookUrl']),
            includeHours: meta['includeHours'] === true,
            includeBooks: meta['includeBooks'] === true
          }))
        };
      }

      case 'bookshelf.getReadingSessions': {
        if (!this.port.getReadingSessions) throw new Error('当前环境不支持读取阅读统计');
        const range = normalizePluginReadingRange(meta['from'], meta['to'], method, MAX_READING_SESSION_DAYS);
        return {
          metaJson: JSON.stringify(await this.port.getReadingSessions({
            from: range[0],
            to: range[1],
            bookUrl: normalizePluginBookUrl(meta['bookUrl']),
            limit: clampPluginInteger(meta['limit'], 100, 1, MAX_READING_SESSION_PAGE),
            offset: clampPluginInteger(meta['offset'], 0, 0, Number.MAX_SAFE_INTEGER)
          }))
        };
      }

      case 'bookshelf.has': {
        if (!this.port.isBookOnShelf) throw new Error('当前环境不支持读取书架');
        const target = normalizePluginBookUrl(meta['bookUrl']);
        if (!target) throw new Error('bookshelf.has 需要 bookUrl');
        return { metaJson: JSON.stringify(await this.port.isBookOnShelf(target, manifest.id,
          manifest.permissions.includes('bookshelf.list'))) };
      }

      case 'bookshelf.openBook': {
        if (options && options.interactive === false) {
          throw new Error('bookshelf.openBook 仅限用户前台交互时调用');
        }
        if (!this.port.openShelfBook) throw new Error('当前环境不支持打开书籍');
        const bookUrl = normalizePluginBookUrl(meta['bookUrl']);
        if (!bookUrl) throw new Error('bookshelf.openBook 需要 bookUrl');
        const rawIndex = meta['chapterIndex'];
        const chapterIndex = rawIndex === undefined || rawIndex === null
          ? -1 : normalizePluginChapterIndexes([rawIndex])[0];
        const quote = normalizePluginTextQuote(meta['quote']);
        if (quote && chapterIndex < 0) throw new Error('bookshelf.openBook 写了 quote 时还要写 chapterIndex');
        return { metaJson: JSON.stringify(Boolean(await this.port.openShelfBook(bookUrl, chapterIndex, quote))) };
      }

      case 'reader.getContentTask': {
        const raw = meta['chapterIndex'];
        const index = raw === undefined || raw === null ? -1 : boundedInt(raw, 'reader.getContentTask 的 chapterIndex', 0, 1000000, 0);
        const task = this.port.getContentTask ? await this.port.getContentTask(manifest.id, index) : null;
        return { metaJson: JSON.stringify(task) };
      }

      case 'reader.invalidateContent': {
        if (options?.contentPipeline === true) {
          throw new Error('正文处理函数里不能调用 reader.invalidateContent；需要稍后补全正文请返回 deferred');
        }
        const raw = meta['chapterIndex'];
        const chapterIndex = raw === undefined || raw === null ? -1 : Number(raw);
        if (!Number.isInteger(chapterIndex) || chapterIndex < -1) {
          throw new Error('reader.invalidateContent 的 chapterIndex 必须是非负整数');
        }
        const scope = meta['scope'];
        if (scope !== undefined && scope !== null && scope !== 'chapter' && scope !== 'loaded') {
          throw new Error('reader.invalidateContent 的 scope 只能是 chapter 或 loaded');
        }
        // 没有正文处理器的插件刷新正文没有意义。
        if (!manifest.contributes.contentProcessor || !this.port.invalidateReaderContent) {
          return { metaJson: 'false' };
        }
        this.takeInvalidateQuota(manifest.id);
        const accepted = await this.port.invalidateReaderContent(chapterIndex, manifest.id, scope === 'loaded');
        return { metaJson: JSON.stringify(Boolean(accepted)) };
      }

      case 'reader.setStyleRules': {
        if (options?.contentPipeline === true) {
          throw new Error('正文处理函数里不能调用 reader.setStyleRules');
        }
        const rules = parseStyleRules(meta['rules']);
        const target = meta['bookUrl'];
        if (target !== undefined && target !== null && (typeof target !== 'string' || !target || target.length > 4096)) {
          throw new Error('reader.setStyleRules 的 bookUrl 必须是书籍地址');
        }
        if (!this.port.setPluginStyleRules) throw new Error('当前环境不支持正文样式规则');
        this.takeInvalidateQuota(manifest.id, 'reader.setStyleRules');
        return { metaJson: JSON.stringify(await this.port.setPluginStyleRules(manifest.id,
          typeof target === 'string' ? target : '', rules)) };
      }

      case 'reader.getStyleRules': {
        if (!this.port.getPluginStyleState) throw new Error('当前环境不支持正文样式规则');
        return { metaJson: JSON.stringify(await this.port.getPluginStyleState(manifest.id)) };
      }

      case 'reader.pickFont': {
        if (!this.port.pickPluginFont) throw new Error('当前环境不支持选择字体');
        if (this.interactiveDialogActive) {
          throw new Error('已有正在进行的系统交互弹窗，请等待完成后重试');
        }
        const request: PluginFontPickRequest = {
          pluginId: manifest.id,
          pluginName: manifest.name,
          label: sanitizeUiPromptNote(meta['label'], 20)
        };
        this.interactiveDialogActive = true;
        try {
          return { metaJson: JSON.stringify(await this.port.pickPluginFont(request)) };
        } finally {
          this.interactiveDialogActive = false;
        }
      }

      case 'reader.getAnnotations': {
        const idx = typeof meta['chapterIndex'] === 'number' ? meta['chapterIndex'] : -1;
        const list = await this.port.getBookAnnotations(idx, manifest.id);
        return { metaJson: JSON.stringify(list) };
      }

      case 'reader.listAnnotations': {
        if (!this.port.listAnnotations) throw new Error('当前环境不支持跨书读取划线');
        const page = await this.port.listAnnotations({
          bookUrl: normalizePluginBookUrl(meta['bookUrl']),
          from: normalizePluginTimestamp(meta['from'], `${method} 的 from`, 0),
          to: normalizePluginTimestamp(meta['to'], `${method} 的 to`, 0),
          updatedSince: normalizePluginTimestamp(meta['updatedSince'], `${method} 的 updatedSince`, 0),
          excerptOnly: meta['excerptOnly'] === true,
          includeUnlisted: meta['includeUnlisted'] === true,
          offset: clampPluginInteger(meta['offset'], 0, 0, Number.MAX_SAFE_INTEGER),
          limit: clampPluginInteger(meta['limit'], 100, 1, MAX_ANNOTATION_PAGE)
        }, manifest.id);
        return { metaJson: JSON.stringify(page) };
      }

      case 'reader.addAnnotation': {
        const added = await this.port.addBookAnnotation(meta, manifest.id);
        return { metaJson: JSON.stringify(added) };
      }

      case 'reader.deleteAnnotation': {
        if (!this.port.deleteBookAnnotation) {
          return { metaJson: 'false' };
        }
        const ok = await this.port.deleteBookAnnotation(String(meta['id'] || ''), manifest.id);
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'reader.addAnnotations': {
        const specs = Array.isArray(meta['annotations']) ? meta['annotations'] as unknown[] : [];
        if (specs.length > MAX_ANNOTATION_BATCH) throw new Error(`一次最多添加 ${MAX_ANNOTATION_BATCH} 条划线`);
        if (!this.port.addBookAnnotations) throw new Error('当前环境不支持批量添加划线');
        if (specs.length === 0) return { metaJson: '[]' };
        const ids = await this.port.addBookAnnotations(specs.map((item): Record<string, Object | null> =>
          (item && typeof item === 'object' && !Array.isArray(item) ? item : {}) as Record<string, Object | null>), manifest.id);
        return { metaJson: JSON.stringify(ids.map((id: string): string | null => id || null)) };
      }

      case 'reader.deleteAnnotations': {
        const ids = Array.isArray(meta['ids']) ? (meta['ids'] as unknown[]).map((id): string => String(id ?? '')) : [];
        if (!this.port.deleteBookAnnotations) throw new Error('当前环境不支持批量删除划线');
        const removed = ids.length > 0 ? await this.port.deleteBookAnnotations(ids, manifest.id) : 0;
        return { metaJson: JSON.stringify(removed) };
      }

      case 'reader.updateAnnotation':
      case 'reader.updateAnnotations': {
        const single = method === 'reader.updateAnnotation';
        const items = single ? [meta] : (Array.isArray(meta['updates']) ? meta['updates'] as unknown[] : []);
        if (items.length > MAX_ANNOTATION_BATCH) throw new Error(`一次最多修改 ${MAX_ANNOTATION_BATCH} 条划线`);
        if (!this.port.updateBookAnnotations) throw new Error('当前环境不支持修改划线');
        const updates = items.map((item): PluginAnnotationUpdate => {
          const patch = (item && typeof item === 'object' && !Array.isArray(item) ? { ...item } : {}) as Record<string, Object | null>;
          const id = String(patch['id'] ?? '');
          delete patch['id'];
          return { id, patch };
        });
        const changed = updates.length > 0 ? await this.port.updateBookAnnotations(updates, manifest.id) : [];
        return { metaJson: JSON.stringify(single ? changed[0] === true : changed) };
      }

      case 'reader.getBookmarks': {
        if (!this.port.getBookBookmarks) {
          return { metaJson: '[]' };
        }
        const list = await this.port.getBookBookmarks();
        return { metaJson: JSON.stringify(list) };
      }

      case 'reader.addBookmark': {
        if (!this.port.addBookBookmark) {
          return { metaJson: 'false' };
        }
        const ok = await this.port.addBookBookmark(meta);
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'ui.toast': {
        this.port.showToast(manifest.name, String(meta['message'] || ''));
        return { metaJson: 'true' };
      }

      case 'ui.openPanel': {
        const spec = normalizePanelOpenSpec(manifest, meta);
        spec.background = options !== undefined && options.interactive === false;
        await this.port.openPluginPanel(spec);
        return { metaJson: 'true' };
      }

      case 'ui.haptic': {
        const now = Date.now();
        // 连着震没有意义，还费电：太密的直接略过。
        if (!this.port.haptic || (options && options.interactive === false) || now - this.lastHapticAt < 40) {
          return { metaJson: 'false' };
        }
        this.lastHapticAt = now;
        this.port.haptic(meta['strength'] === 'heavy' ? 'heavy' : 'light');
        return { metaJson: 'true' };
      }

      case 'env.network': {
        const state = this.port.networkState ? this.port.networkState() : null;
        return { metaJson: JSON.stringify(state) };
      }

      case 'http.cookieNames': {
        const url = String(meta['url'] ?? '').trim();
        assertPluginUrlPermitted(manifest, url);
        return { metaJson: JSON.stringify(this.port.pluginCookieNames ? this.port.pluginCookieNames(manifest.id, url) : []) };
      }

      case 'ui.postPanelMessage': {
        this.port.postMessageToOpenPanel(manifest.id, meta['data']);
        return { metaJson: 'true' };
      }

      case 'ui.emitSearch': {
        const items = Array.isArray(meta['items']) ? (meta['items'] as Record<string, unknown>[]) : [];
        this.port.emitSearchBatch(manifest.id, items);
        return { metaJson: 'true' };
      }

      case 'ui.verifyWeb': {
        const rawPrefix = typeof meta['callbackUrlPrefix'] === 'string' ? meta['callbackUrlPrefix'].trim() : '';
        if (rawPrefix && !/^(https?:\/\/|[a-z][a-z0-9+.-]*:\/\/)/i.test(rawPrefix)) {
          throw new Error('ui.verifyWeb 的 callbackUrlPrefix 必须是合法的 URL 前缀');
        }
        if (rawPrefix && /^(javascript|data|file|vbscript):/i.test(rawPrefix)) {
          throw new Error('ui.verifyWeb 禁止使用不安全的 callbackUrlPrefix 协议');
        }
        const selector = meta['waitForSelector'] ? String(meta['waitForSelector']).trim() : '';
        if (selector.length > 300) throw new Error('ui.verifyWeb 的 waitForSelector 最多 300 字');
        const verifySpec: PluginVerifyWebSpec = {
          url: String(meta['url'] || ''),
          title: meta['title'] ? String(meta['title']) : manifest.name,
          waitForSelector: selector || undefined,
          callbackUrlPrefix: rawPrefix || undefined
        };
        if (meta['detail'] !== true || !this.port.openVerifyWebDetail) {
          return { metaJson: JSON.stringify(await this.port.openVerifyWeb(manifest.id, verifySpec)) };
        }
        const cookieNames = normalizeLoginWebNames(meta['cookieNames'], 'cookieNames', LOGIN_WEB_COOKIE_NAME);
        const verified = await this.port.openVerifyWebDetail(manifest.id, verifySpec);
        const detail: Record<string, unknown> = {
          completed: verified.completed === true,
          html: verified.html || '',
          userAgent: verified.userAgent || '',
          cookies: pickLoginWebValues(verified.cookies, cookieNames),
          cookieNamesSeen: seenCookieNames(verified.cookies)
        };
        if (verified.finalUrl) {
          try {
            assertPluginUrlPermitted(manifest, verified.finalUrl);
            detail['finalUrl'] = verified.finalUrl;
          } catch (_) {
            // 停在白名单外的页面：那一页的内容和地址都不交给插件。
            detail['html'] = '';
          }
        }
        if (verified.error) detail['error'] = String(verified.error).slice(0, 200);
        return { metaJson: JSON.stringify(detail) };
      }

      case 'ui.loginWeb': {
        if (!this.port.openLoginWeb) {
          throw new Error('当前环境不支持网页登录');
        }
        if (this.interactiveDialogActive) {
          throw new Error('已有正在进行的系统交互弹窗，请等待完成后重试');
        }
        const login = normalizeLoginWebRequest(manifest, meta);
        const title = sanitizeUiPromptNote(meta['title'], 30);
        const spec: PluginLoginWebSpec = {
          url: login.url,
          title: title || `登录 · ${manifest.name}`,
          pluginName: manifest.name,
          callbackUrlPrefix: login.callbackUrlPrefix || undefined,
          cookieNames: login.cookieNames,
          cookieUrl: login.cookieUrl,
          storageKeys: login.storageKeys
        };
        this.interactiveDialogActive = true;
        let result: PluginLoginWebResult;
        try {
          result = await this.port.openLoginWeb(manifest.id, spec);
        } finally {
          this.interactiveDialogActive = false;
        }
        // 结束页面不在白名单内（用户点到了别的站）：存储值不交给插件。
        let storageAllowed = false;
        if (result.storageUrl) {
          try {
            assertPluginUrlPermitted(manifest, result.storageUrl);
            storageAllowed = true;
          } catch (_) {
            storageAllowed = false;
          }
        }
        const out: Record<string, unknown> = {
          completed: result.completed === true,
          cookies: pickLoginWebValues(result.cookies, login.cookieNames),
          storage: storageAllowed ? pickLoginWebValues(result.storage, login.storageKeys) : {},
          cookieNamesSeen: seenCookieNames(result.cookies)
        };
        if (result.finalUrl) {
          try {
            assertPluginUrlPermitted(manifest, result.finalUrl);
            out['url'] = result.finalUrl;
          } catch (_) {}
        }
        if (result.error) out['error'] = String(result.error).slice(0, 200);
        this.appendLog(manifest.id, 'info',
          `ui.loginWeb ${result.completed ? '完成' : '未完成'}：取回 Cookie ` +
          `${Object.keys(out['cookies'] as Record<string, string>).join(', ') || '无'}；存储 ` +
          `${Object.keys(out['storage'] as Record<string, string>).join(', ') || '无'}`);
        return { metaJson: JSON.stringify(out) };
      }

      case 'ui.pickFile': {
        if (!this.port.pickImportFile) {
          throw new Error('当前环境不支持选择本地文件');
        }
        if (this.interactiveDialogActive) {
          throw new Error('已有系统文件选择、导出或分享弹窗正在打开，请稍后再试');
        }
        const extensions = normalizePickFileAccept(meta['accept']);
        const saveToRaw = typeof meta['saveTo'] === 'string' ? meta['saveTo'].trim() : '';
        if (meta['folder'] === true) return await this.pickFolder(manifest, pluginDir, meta, saveToRaw, extensions);
        if (meta['multiple'] === true) return await this.pickManyFiles(manifest, pluginDir, meta, saveToRaw, extensions);
        const destAbsPath = saveToRaw ? this.resolvePluginPath(pluginDir, saveToRaw) : undefined;
        const readAs: 'bytes' | 'text' = meta['as'] === 'text' ? 'text' : 'bytes';
        // as: "text" 读的是文本，不弹图库 / 拍照。
        const source: PluginPickFileSource = readAs === 'text' ? 'file' :
          resolvePickFileSource(normalizePickFileSource(meta['source']), extensions);
        this.interactiveDialogActive = true;
        try {
          const picked = await this.port.pickImportFile(manifest.id, {
            extensions,
            as: readAs,
            maxBytes: destAbsPath ? MAX_PICK_FILE_SAVE_BYTES : MAX_PICK_FILE_INLINE_BYTES,
            destAbsPath,
            source
          });
          if (!picked) {
            return { metaJson: 'null' };
          }
          const out: Record<string, unknown> = { name: picked.name, size: picked.size };
          if (destAbsPath) {
            out['dataPath'] = normalizeSafePluginRelPath(saveToRaw);
            return { metaJson: JSON.stringify(out) };
          }
          if (readAs === 'text') {
            out['text'] = picked.text ?? '';
            return { metaJson: JSON.stringify(out) };
          }
          return { metaJson: JSON.stringify(out), bytes: picked.bytes ?? new Uint8Array(0) };
        } finally {
          this.interactiveDialogActive = false;
        }
      }

      case 'ui.saveFile': {
        if (!this.port.saveExportFile) {
          throw new Error('当前环境不支持保存导出文件');
        }
        if (this.interactiveDialogActive) {
          throw new Error('已有系统导出或分享弹窗正在打开，请稍后再试');
        }
        const dataPathRaw = typeof meta['dataPath'] === 'string' ? meta['dataPath'].trim() : '';
        const sourceAbsPath = dataPathRaw ? this.resolvePluginPath(pluginDir, dataPathRaw) : undefined;
        const text = typeof meta['text'] === 'string' ? meta['text'] : undefined;
        if (!sourceAbsPath && text === undefined && (!bytes || bytes.byteLength === 0)) {
          throw new Error('ui.saveFile 必须提供 text、bytes 或 dataPath 之一');
        }
        const fileName = sanitizeExportFileName(String(meta['fileName'] || ''), 'export.txt');
        const mimeType = typeof meta['mimeType'] === 'string' ? meta['mimeType'].trim() : undefined;
        this.interactiveDialogActive = true;
        try {
          const saved = await this.port.saveExportFile(manifest.id, {
            fileName,
            text,
            sourceAbsPath,
            mimeType: mimeType || undefined
          }, bytes);
          return { metaJson: JSON.stringify(Boolean(saved)) };
        } finally {
          this.interactiveDialogActive = false;
        }
      }

      case 'ui.share': {
        if (!this.port.shareContent) {
          throw new Error('当前环境不支持系统分享');
        }
        if (this.interactiveDialogActive) {
          throw new Error('已有系统导出或分享弹窗正在打开，请稍后再试');
        }
        const dataPathRaw = typeof meta['dataPath'] === 'string' ? meta['dataPath'].trim() : '';
        const sourceAbsPath = dataPathRaw ? this.resolvePluginPath(pluginDir, dataPathRaw) : undefined;
        const text = typeof meta['text'] === 'string' ? meta['text'] : undefined;
        if (!sourceAbsPath && !text && (!bytes || bytes.byteLength === 0)) {
          throw new Error('ui.share 必须提供 text、bytes 或 dataPath 之一');
        }
        const rawFileName = typeof meta['fileName'] === 'string' ? meta['fileName'].trim() : '';
        const fileName = rawFileName ? sanitizeExportFileName(rawFileName, 'share.txt') : undefined;
        const title = typeof meta['title'] === 'string' ? meta['title'].trim().slice(0, 80) : undefined;
        const utd = typeof meta['utd'] === 'string' ? meta['utd'].trim() : undefined;
        this.interactiveDialogActive = true;
        try {
          const ok = await this.port.shareContent(manifest.id, {
            title: title || undefined,
            text,
            fileName,
            sourceAbsPath,
            utd: utd || undefined
          }, bytes);
          return { metaJson: JSON.stringify(Boolean(ok)) };
        } finally {
          this.interactiveDialogActive = false;
        }
      }

      case 'ui.copyText': {
        if (!this.port.copyToClipboard) {
          return { metaJson: 'false' };
        }
        const ok = await this.port.copyToClipboard(String(meta['text'] ?? ''));
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'ui.openUrl': {
        if (!this.port.openExternalUrl) {
          throw new Error('当前环境不支持打开外部浏览器链接');
        }
        if (this.interactiveDialogActive) {
          throw new Error('已有正在进行的系统交互弹窗，请等待完成后重试');
        }
        const urlText = String(meta['url'] || '').trim();
        if (urlText.length > 2048) {
          throw new Error('ui.openUrl 链接长度不能超过 2048 个字符');
        }
        parsePluginUrl(urlText);
        const title = sanitizeUiPromptNote(meta['title'], 60);
        this.interactiveDialogActive = true;
        try {
          const ok = await this.port.openExternalUrl(manifest.id, {
            url: urlText,
            title: title || undefined,
            pluginName: manifest.name
          });
          return { metaJson: JSON.stringify(Boolean(ok)) };
        } finally {
          this.interactiveDialogActive = false;
        }
      }

      case 'ui.readText': {
        if (!this.port.readFromClipboard) {
          throw new Error('当前环境不支持读取剪贴板');
        }
        if (this.interactiveDialogActive) {
          throw new Error('已有正在进行的系统交互弹窗，请等待完成后重试');
        }
        const reason = sanitizeUiPromptNote(meta['reason'], 40);
        this.interactiveDialogActive = true;
        try {
          const text = await this.port.readFromClipboard(manifest.id, {
            reason: reason || undefined,
            pluginName: manifest.name
          });
          if (text === null || text === undefined) {
            return { metaJson: 'null' };
          }
          const safe = text.length > MAX_CLIPBOARD_TEXT_CHARS ? text.slice(0, MAX_CLIPBOARD_TEXT_CHARS) : text;
          return { metaJson: JSON.stringify(safe) };
        } finally {
          this.interactiveDialogActive = false;
        }
      }

      case 'ui.tabs.getBottomBar': {
        if (!this.port.getBottomBarState) {
          return {
            metaJson: JSON.stringify({
              locked: [
                { id: 'bookshelf', title: '书架' },
                { id: 'mine', title: '我的' }
              ],
              maxItems: 3,
              items: [],
              available: []
            })
          };
        }
        const state = await this.port.getBottomBarState();
        return { metaJson: JSON.stringify(state) };
      }

      case 'ui.tabs.isMounted': {
        if (!this.port.isBottomBarTabMounted) {
          return { metaJson: 'false' };
        }
        const tabId = String(meta['tabId'] ?? '').trim();
        const mounted = await this.port.isBottomBarTabMounted(manifest.id, tabId);
        return { metaJson: JSON.stringify(Boolean(mounted)) };
      }

      case 'ui.tabs.openSettings': {
        if (!this.port.openBottomBarSettings) {
          return { metaJson: 'false' };
        }
        const ok = await this.port.openBottomBarSettings();
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'log.write': {
        const lvlRaw = String(meta['level'] || 'info');
        const level: 'info' | 'warn' | 'error' =
          lvlRaw === 'error' ? 'error' : (lvlRaw === 'warn' ? 'warn' : 'info');
        this.appendLog(manifest.id, level, String(meta['message'] || ''));
        return { metaJson: 'true' };
      }

      case 'source.getSummary': {
        if (!this.port.getSourceSummary) {
          return {
            metaJson: JSON.stringify({
              totalSources: 0,
              enabledSources: 0,
              nativeSources: 0,
              compatSources: 0,
              pluginSources: 0,
              groupCount: 0,
              onlineBooks: 0
            })
          };
        }
        const summary = await this.port.getSourceSummary();
        return { metaJson: JSON.stringify(summary) };
      }

      case 'source.openRoute': {
        const targetRaw = String(meta['target'] || '').trim();
        if (
          targetRaw !== 'BookSource' &&
          targetRaw !== 'SearchExploreSettings' &&
          targetRaw !== 'LegadoBackupImport' &&
          targetRaw !== 'WebParseNotice'
        ) {
          throw new Error(`不支持的书源管理目标页面: ${targetRaw}`);
        }
        if (!this.port.openSourceRoute) {
          return { metaJson: 'false' };
        }
        const ok = await this.port.openSourceRoute(targetRaw as PluginSourceRouteTarget);
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'source.openSearch': {
        const keyword = normalizePluginSearchKeyword(meta['keyword']);
        if (!this.port.openGlobalSearch) {
          return { metaJson: 'false' };
        }
        const ok = await this.port.openGlobalSearch(keyword);
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'source.invalidate': {
        const sourceUrls = resolvePluginContentSourceInvalidateTargets(manifest, meta['sourceId']);
        if (!this.port.invalidatePluginContentSources) {
          return { metaJson: 'false' };
        }
        await this.port.invalidatePluginContentSources(manifest.id, sourceUrls);
        return { metaJson: 'true' };
      }

      case 'source.restore': {
        const restored = this.port.restorePluginSources ? await this.port.restorePluginSources(manifest.id) : 0;
        return { metaJson: JSON.stringify(restored) };
      }

      case 'source.list': {
        if (!this.port.listPluginSources) {
          return { metaJson: '[]' };
        }
        const sources = await this.port.listPluginSources(manifest.id);
        return { metaJson: JSON.stringify(sources) };
      }

      case 'source.exploreMenus': {
        const sourceId = normalizePluginSourceToken(meta['sourceId'], 'source.exploreMenus 的 sourceId');
        if (!this.port.getPluginSourceExploreMenus) {
          return { metaJson: '[]' };
        }
        const menus = await this.port.getPluginSourceExploreMenus(manifest.id, sourceId);
        return { metaJson: JSON.stringify(menus) };
      }

      case 'source.exploreFilters': {
        const sourceId = normalizePluginSourceToken(meta['sourceId'], 'source.exploreFilters 的 sourceId');
        if (!this.port.getPluginSourceExploreFilters) {
          return { metaJson: '[]' };
        }
        const filters = await this.port.getPluginSourceExploreFilters(manifest.id, sourceId);
        return { metaJson: JSON.stringify(filters) };
      }

      case 'source.setExploreFilter': {
        const sourceId = normalizePluginSourceToken(meta['sourceId'], 'source.setExploreFilter 的 sourceId');
        const title = normalizePluginSourceFilterText(meta['title'], 'source.setExploreFilter 的 title', 64);
        const option = normalizePluginSourceFilterText(meta['option'], 'source.setExploreFilter 的 option', 128);
        if (!this.port.setPluginSourceExploreFilter) {
          throw new Error('当前宿主不支持切换书源发现平台');
        }
        const filters = await this.port.setPluginSourceExploreFilter(manifest.id, sourceId, title, option);
        return { metaJson: JSON.stringify(filters) };
      }

      case 'source.explore': {
        const sourceId = normalizePluginSourceToken(meta['sourceId'], 'source.explore 的 sourceId');
        const exploreOptions = normalizePluginSourceExploreOptions(meta);
        const menuId = exploreOptions.url ? '' : normalizePluginSourceToken(meta['menuId'], 'source.explore 的 menuId');
        const page = normalizePluginSourcePage(meta['page'], 'source.explore');
        if (!this.port.explorePluginSource) {
          return { metaJson: JSON.stringify({ items: [], notice: '', finished: true, hasMore: false }) };
        }
        const result = await this.port.explorePluginSource(manifest.id, sourceId, menuId, page, exploreOptions);
        return { metaJson: JSON.stringify(result) };
      }

      case 'source.search': {
        const request = normalizePluginSourceSearchRequest(meta);
        if (!this.port.searchPluginSources) {
          return { metaJson: JSON.stringify({ items: [], notice: '', finished: true }) };
        }
        const result = await this.port.searchPluginSources(manifest.id, request);
        return { metaJson: JSON.stringify(result) };
      }

      case 'source.openBook': {
        const request = normalizePluginSourceOpenRequest(manifest, meta);
        if (!this.port.openPluginSourceBook) {
          return { metaJson: 'false' };
        }
        const ok = await this.port.openPluginSourceBook(manifest.id, request);
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'plugin.getSummary': {
        if (!this.port.getPluginSummary) {
          return {
            metaJson: JSON.stringify({
              totalPlugins: 0,
              enabledPlugins: 0,
              disabledPlugins: 0,
              plugins: []
            })
          };
        }
        const summary = await this.port.getPluginSummary();
        return { metaJson: JSON.stringify(summary) };
      }

      case 'plugin.openRoute': {
        const target = normalizePluginManagerRouteTarget(meta['target']);
        if (!this.port.openPluginManagerRoute) {
          return { metaJson: 'false' };
        }
        const routeOpts: PluginManagerRouteOptions = {};
        const pluginIdOpt = normalizeOptionalPluginId(
          meta['pluginId'],
          target === 'PluginSettings',
          `plugin.openRoute(${target})`
        );
        if (pluginIdOpt) routeOpts.pluginId = pluginIdOpt;
        const categoryOpt = sanitizeUiPromptNote(meta['category'], 24);
        if (categoryOpt) routeOpts.category = categoryOpt;
        const sourceLabelOpt = sanitizeUiPromptNote(meta['sourceLabel'], 40);
        if (sourceLabelOpt) routeOpts.sourceLabel = sourceLabelOpt;
        if (target === 'PluginInstall') {
          const installUrl = typeof meta['installUrl'] === 'string' ? meta['installUrl'].trim() : '';
          if (installUrl) {
            await this.assertResolvedHostPermitted(manifest, installUrl);
            routeOpts.installUrl = installUrl;
          }
        }
        const ok = await this.port.openPluginManagerRoute(manifest.id, manifest.name, target, routeOpts);
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'plugin.install': {
        if (!this.port.requestPluginInstall) {
          return {
            metaJson: JSON.stringify({
              status: 'rejected',
              code: 'invalid_package',
              message: '当前宿主不支持从插件拉起安装'
            })
          };
        }
        if (this.interactiveDialogActive) {
          return {
            metaJson: JSON.stringify({
              status: 'rejected',
              code: 'busy',
              message: '已有正在进行的系统交互弹窗，请等待完成后重试'
            })
          };
        }
        const urlRaw = typeof meta['url'] === 'string' ? meta['url'].trim() : '';
        const dataPathRaw = typeof meta['dataPath'] === 'string' ? meta['dataPath'].trim() : '';
        const hasBytes = Boolean(bytes && bytes.byteLength > 0);
        const providedCount = (urlRaw ? 1 : 0) + (dataPathRaw ? 1 : 0) + (hasBytes ? 1 : 0);
        if (providedCount !== 1) {
          throw new Error('plugin.install 必须在 url / dataPath / bytes 中精确指定一项');
        }
        const sourceLabel = sanitizeUiPromptNote(meta['sourceLabel'], 40);
        const installReq: PluginInstallRequest = {
          callerPluginId: manifest.id,
          callerPluginName: manifest.name,
          kind: urlRaw ? 'url' : (dataPathRaw ? 'file' : 'bytes'),
          sourceLabel: sourceLabel || undefined
        };
        if (urlRaw) {
          try {
            await this.assertResolvedHostPermitted(manifest, urlRaw);
          } catch (err) {
            return {
              metaJson: JSON.stringify({
                status: 'rejected',
                code: 'network_blocked',
                message: err instanceof Error ? err.message : String(err)
              })
            };
          }
          installReq.url = urlRaw;
        } else if (dataPathRaw) {
          installReq.sourceAbsPath = this.resolvePluginPath(pluginDir, dataPathRaw);
        } else if (bytes) {
          if (bytes.byteLength > MAX_PLUGIN_INSTALL_PACKAGE_BYTES) {
            return {
              metaJson: JSON.stringify({
                status: 'rejected',
                code: 'quota_exceeded',
                message: '插件包大小超过 64 MiB 上限'
              })
            };
          }
          installReq.bytes = bytes;
        }
        this.interactiveDialogActive = true;
        try {
          const result = await this.port.requestPluginInstall(installReq);
          return { metaJson: JSON.stringify(result) };
        } finally {
          this.interactiveDialogActive = false;
        }
      }

      case 'sync.getSummary': {
        if (!this.port.getSyncSummary) {
          return {
            metaJson: JSON.stringify({
              loggedIn: false,
              enabled: false,
              fileSyncEnabled: false,
              isSuperMember: false,
              status: 'disabled',
              statusText: '未开启',
              lastSuccessAt: 0,
              pendingCount: 0,
              issueCount: 0,
              autoSyncEnabled: true,
              wifiOnly: false,
              foregroundSyncEnabled: false
            })
          };
        }
        const summary = await this.port.getSyncSummary();
        return { metaJson: JSON.stringify(summary) };
      }

      case 'sync.openRoute': {
        const targetRaw = String(meta['target'] || '').trim();
        if (
          targetRaw !== 'DataSync' &&
          targetRaw !== 'CloudFiles' &&
          targetRaw !== 'SyncDevices' &&
          targetRaw !== 'SyncIssues' &&
          targetRaw !== 'SyncSettingsHistory' &&
          targetRaw !== 'AccountCenter'
        ) {
          throw new Error(`不支持的云同步目标页面: ${targetRaw}`);
        }
        if (!this.port.openSyncRoute) {
          return { metaJson: 'false' };
        }
        const ok = await this.port.openSyncRoute(targetRaw as PluginSyncRouteTarget);
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'sync.syncNow': {
        if (!this.port.triggerSyncNow) {
          throw new Error('当前环境不支持执行官方云同步');
        }
        const res = await this.port.triggerSyncNow();
        return { metaJson: JSON.stringify(res) };
      }

      case 'account.getSummary': {
        if (!this.port.getAccountSummary) {
          return {
            metaJson: JSON.stringify({
              loggedIn: false,
              displayName: '',
              membershipSku: '',
              points: 0,
              serverConfigured: false
            })
          };
        }
        const summary = await this.port.getAccountSummary();
        return { metaJson: JSON.stringify(summary) };
      }

      case 'account.openRoute': {
        const targetRaw = String(meta['target'] || '').trim();
        if (
          targetRaw !== 'AccountCenter' &&
          targetRaw !== 'AccountPasswordLogin' &&
          targetRaw !== 'AccountSecurity' &&
          targetRaw !== 'CloudFiles'
        ) {
          throw new Error(`不支持的账号管理目标页面: ${targetRaw}`);
        }
        if (!this.port.openAccountRoute) {
          return { metaJson: 'false' };
        }
        const ok = await this.port.openAccountRoute(targetRaw as PluginAccountRouteTarget);
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'account.logout': {
        if (!this.port.logoutAccount) {
          return { metaJson: 'false' };
        }
        const ok = await this.port.logoutAccount();
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'mimo.getSummary': {
        if (!this.port.getMimoSummary) {
          return {
            metaJson: JSON.stringify({
              enabled: false,
              configured: false,
              multi: false,
              analysisAvailable: false,
              voice: '白桦',
              voiceName: '白桦',
              presetCount: 0,
              schemeCount: 0,
              castBookCount: 0
            })
          };
        }
        const summary = await this.port.getMimoSummary();
        return { metaJson: JSON.stringify(summary) };
      }

      case 'mimo.openRoute': {
        const targetRaw = String(meta['target'] || '').trim();
        if (
          targetRaw !== 'MimoSettings' &&
          targetRaw !== 'MimoVoices' &&
          targetRaw !== 'MimoSchemes' &&
          targetRaw !== 'MimoDefaultVoice' &&
          targetRaw !== 'MimoBooks' &&
          targetRaw !== 'MimoBookRoles'
        ) {
          throw new Error(`不支持的 MiMo 朗读目标页面: ${targetRaw}`);
        }
        if (!this.port.openMimoRoute) {
          return { metaJson: 'false' };
        }
        const ok = await this.port.openMimoRoute(targetRaw as PluginMimoRouteTarget);
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'mimo.setEnabled': {
        if (!this.port.setMimoEnabled) {
          return { metaJson: 'false' };
        }
        const ok = await this.port.setMimoEnabled(Boolean(meta['enabled']));
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'mimo.clearCache': {
        if (!this.port.clearMimoCache) {
          return { metaJson: 'false' };
        }
        const ok = await this.port.clearMimoCache();
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'cast.getSummary': {
        if (!this.port.getCastSummary) {
          return {
            metaJson: JSON.stringify({
              enabled: false,
              analysisReady: false,
              analysisTitle: '未配置',
              usesCustomAnalysis: false,
              activeSchemeName: '',
              schemeCount: 0,
              endpointCount: 0,
              untaggedVoiceCount: 0,
              castBookCount: 0,
              mimoPluginEnabled: false
            })
          };
        }
        const summary = await this.port.getCastSummary();
        return { metaJson: JSON.stringify(summary) };
      }

      case 'cast.openRoute': {
        const targetRaw = String(meta['target'] || '').trim();
        if (
          targetRaw !== 'CastReading' &&
          targetRaw !== 'CastAnalysisModel' &&
          targetRaw !== 'CastVoiceTags' &&
          targetRaw !== 'CastBookRoles' &&
          targetRaw !== 'MimoBooks'
        ) {
          throw new Error(`不支持的多角色朗读目标页面: ${targetRaw}`);
        }
        if (!this.port.openCastRoute) {
          return { metaJson: 'false' };
        }
        const ok = await this.port.openCastRoute(targetRaw as PluginCastRouteTarget);
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'cast.setEnabled': {
        if (!this.port.setCastEnabled) {
          return { metaJson: 'false' };
        }
        const ok = await this.port.setCastEnabled(Boolean(meta['enabled']));
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'aiSuperRes.getSummary': {
        if (!this.port.getAiSuperResSummary) {
          return {
            metaJson: JSON.stringify({
              supported: false,
              access: 'unsupported',
              comicEnabled: false,
              pdfEnabled: false,
              ticketCoverEnabled: false
            })
          };
        }
        const summary = await this.port.getAiSuperResSummary();
        return { metaJson: JSON.stringify(summary) };
      }

      case 'aiSuperRes.openRoute': {
        const targetRaw = String(meta['target'] || '').trim();
        if (
          targetRaw !== 'ComicSettings' &&
          targetRaw !== 'PdfSettings' &&
          targetRaw !== 'TicketAlbum'
        ) {
          throw new Error(`不支持的 AI 超分目标页面: ${targetRaw}`);
        }
        if (!this.port.openAiSuperResRoute) {
          return { metaJson: 'false' };
        }
        const ok = await this.port.openAiSuperResRoute(targetRaw as PluginAiSuperResRouteTarget);
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'aiColor.getSummary': {
        if (!this.port.getAiColorSummary) {
          return {
            metaJson: JSON.stringify({
              supported: false,
              memberAllowed: false,
              defaultEnabled: false,
              modelInstalled: false,
              modelMissingBytes: 0
            })
          };
        }
        const summary = await this.port.getAiColorSummary();
        return { metaJson: JSON.stringify(summary) };
      }

      case 'aiColor.openRoute': {
        const targetRaw = String(meta['target'] || '').trim();
        if (targetRaw !== 'ComicSettings') {
          throw new Error(`不支持的 AI 着色目标页面: ${targetRaw}`);
        }
        if (!this.port.openAiColorRoute) {
          return { metaJson: 'false' };
        }
        const ok = await this.port.openAiColorRoute(targetRaw as PluginAiColorRouteTarget);
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'aiTranslate.getSummary': {
        if (!this.port.getAiTranslateSummary) {
          return {
            metaJson: JSON.stringify({
              supported: false,
              access: 'unsupported',
              comicDefaultEnabled: false
            })
          };
        }
        const summary = await this.port.getAiTranslateSummary();
        return { metaJson: JSON.stringify(summary) };
      }

      case 'aiTranslate.openRoute': {
        const targetRaw = String(meta['target'] || '').trim();
        if (targetRaw !== 'ComicSettings') {
          throw new Error(`不支持的 AI 翻译目标页面: ${targetRaw}`);
        }
        if (!this.port.openAiTranslateRoute) {
          return { metaJson: 'false' };
        }
        const ok = await this.port.openAiTranslateRoute(targetRaw as PluginAiTranslateRouteTarget);
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'aiSubtitle.getSummary': {
        if (!this.port.getAiSubtitleSummary) {
          return {
            metaJson: JSON.stringify({
              memberAllowed: false,
              modelState: 'none',
              modelInstalled: false,
              prefetchNext: true
            })
          };
        }
        const summary = await this.port.getAiSubtitleSummary();
        return { metaJson: JSON.stringify(summary) };
      }

      case 'aiSubtitle.openRoute': {
        const targetRaw = String(meta['target'] || '').trim();
        if (targetRaw !== 'AudioBookSettings') {
          throw new Error(`不支持的 AI 字幕目标页面: ${targetRaw}`);
        }
        if (!this.port.openAiSubtitleRoute) {
          return { metaJson: 'false' };
        }
        const ok = await this.port.openAiSubtitleRoute(targetRaw as PluginAiSubtitleRouteTarget);
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'eyeTurn.getSummary': {
        if (!this.port.getEyeTurnSummary) {
          return {
            metaJson: JSON.stringify({
              enabled: false,
              modelEnabled: false,
              portraitCalibrated: false,
              landscapeCalibrated: false
            })
          };
        }
        const summary = await this.port.getEyeTurnSummary();
        return { metaJson: JSON.stringify(summary) };
      }

      case 'eyeTurn.openRoute': {
        const targetRaw = String(meta['target'] || '').trim();
        if (targetRaw !== 'NovelSettings') {
          throw new Error(`不支持的眼动翻页目标页面: ${targetRaw}`);
        }
        if (!this.port.openEyeTurnRoute) {
          return { metaJson: 'false' };
        }
        const ok = await this.port.openEyeTurnRoute(targetRaw as PluginEyeTurnRouteTarget);
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'speech.speak': {
        if (!this.port.speechSpeak) throw new Error('当前宿主不支持 speech.speak');
        return { metaJson: JSON.stringify(await this.port.speechSpeak(manifest.id, normalizeSpeechRequest(meta))) };
      }

      case 'speech.stop':
        return { metaJson: this.port.speechStop && this.port.speechStop(manifest.id) ? 'true' : 'false' };

      case 'speech.getState':
        return {
          metaJson: JSON.stringify(this.port.speechState ? this.port.speechState(manifest.id) : { speaking: false, id: '' })
        };

      case 'speech.getVoices':
        return { metaJson: JSON.stringify(this.port.speechVoices ? await this.port.speechVoices(manifest.id) : []) };

      case 'tts.refreshVoices':
        return { metaJson: this.port.refreshTtsVoices && this.port.refreshTtsVoices(manifest.id) ? 'true' : 'false' };

      case 'audio.ambient.play': {
        if (!this.port.ambientPlayTrack) {
          throw new Error('当前环境不支持插件托管伴音播放');
        }
        const id = String(meta['id'] || '').trim().slice(0, 64);
        const source = validateAndParseAudioSource(manifest, meta, pluginDir, `audio.ambient.play(${id})`);
        if (source.kind === 'url') {
          await this.assertResolvedHostPermitted(manifest, source.location);
        } else if (!(await this.port.exists(source.location))) {
          throw new Error(`伴音文件不存在: ${String(extractRawSourceContainer(meta)['assetPath'] || extractRawSourceContainer(meta)['dataPath'] || '')}`);
        }
        const spec: PluginAmbientPlaySpec = {
          id,
          title: String(meta['title'] || id).trim().slice(0, 48) || id,
          source,
          volume: clampAudioVolume(meta['volume'], 0.6),
          loop: meta['loop'] !== false
        };
        const state = await this.port.ambientPlayTrack(manifest.id, manifest.name, spec);
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.ambient.setVolume': {
        if (!this.port.ambientSetVolume) {
          return { metaJson: JSON.stringify(defaultAmbientState(manifest.id)) };
        }
        const id = String(meta['id'] || '').trim();
        if (!id) throw new Error('audio.ambient.setVolume 缺少轨道 id');
        const state = await this.port.ambientSetVolume(manifest.id, id, clampAudioVolume(meta['volume'], 0.6));
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.ambient.setMasterVolume': {
        if (!this.port.ambientSetMasterVolume) {
          return { metaJson: JSON.stringify(defaultAmbientState(manifest.id)) };
        }
        const state = await this.port.ambientSetMasterVolume(manifest.id, clampAudioVolume(meta['volume'], 1));
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.ambient.pause': {
        if (!this.port.ambientPause) {
          return { metaJson: JSON.stringify(defaultAmbientState(manifest.id)) };
        }
        const state = await this.port.ambientPause(manifest.id);
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.ambient.resume': {
        if (!this.port.ambientResume) {
          return { metaJson: JSON.stringify(defaultAmbientState(manifest.id)) };
        }
        const state = await this.port.ambientResume(manifest.id);
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.ambient.stop': {
        if (!this.port.ambientStop) {
          return { metaJson: JSON.stringify(defaultAmbientState(manifest.id)) };
        }
        const trackId = typeof meta['id'] === 'string' && meta['id'].trim() ? meta['id'].trim() : undefined;
        const state = await this.port.ambientStop(manifest.id, trackId);
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.ambient.setFollowPrimary': {
        if (!this.port.ambientSetFollowPrimary) {
          return { metaJson: JSON.stringify(defaultAmbientState(manifest.id)) };
        }
        const state = await this.port.ambientSetFollowPrimary(manifest.id, Boolean(meta['enabled']));
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.ambient.setTimer': {
        if (!this.port.ambientSetTimer) {
          return { metaJson: JSON.stringify(defaultAmbientState(manifest.id)) };
        }
        const state = await this.port.ambientSetTimer(manifest.id, clampAudioTimerMinutes(meta['minutes']));
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.ambient.getState': {
        if (!this.port.ambientGetState) {
          return { metaJson: JSON.stringify(defaultAmbientState(manifest.id)) };
        }
        const state = await this.port.ambientGetState(manifest.id);
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.player.play': {
        if (!this.port.audioPlayerPlay) {
          throw new Error('当前环境不支持插件托管主音频播放');
        }
        const tracks = normalizeAudioTrackList(manifest, meta, pluginDir);
        const rawIndex = Number(meta['index'] ?? 0);
        const index = Number.isFinite(rawIndex) ? Math.max(0, Math.min(tracks.length - 1, Math.floor(rawIndex))) : 0;
        for (let i = 0; i < tracks.length; i++) {
          const t = tracks[i];
          if (t.source.kind === 'url') {
            if (t.source.location) await this.assertResolvedHostPermitted(manifest, t.source.location);
          } else if (i === index && !(await this.port.exists(t.source.location))) {
            throw new Error(`音频文件不存在: ${t.title}`);
          }
          if (t.cover && t.cover.kind === 'url') {
            await this.assertResolvedHostPermitted(manifest, t.cover.location);
          }
        }
        const rawPos = Number(meta['positionMs'] ?? 0);
        const rawSpeed = Number(meta['speed'] ?? 1);
        const panelRaw = typeof meta['panel'] === 'string' ? meta['panel'].trim() : '';
        const panel = panelRaw ? normalizeSafePluginRelPath(panelRaw) : '';
        const tabId = typeof meta['tabId'] === 'string' ? meta['tabId'].trim().slice(0, 64) : '';
        const spec: PluginAudioPlaySpec = {
          pluginName: manifest.name,
          tracks,
          index,
          positionMs: Number.isFinite(rawPos) && rawPos > 0 ? Math.floor(rawPos) : 0,
          speed: Number.isFinite(rawSpeed) && rawSpeed > 0 ? Math.max(0.5, Math.min(3.0, rawSpeed)) : 1,
          autoNext: meta['autoNext'] !== false,
          showTitle: String(meta['showTitle'] || tracks[index].album || manifest.name).trim().slice(0, 80),
          panel,
          tabId
        };
        const state = await this.port.audioPlayerPlay(manifest.id, spec);
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.player.pause': {
        if (!this.port.audioPlayerPause) {
          return { metaJson: JSON.stringify(defaultPlayerState(manifest.id)) };
        }
        const state = await this.port.audioPlayerPause(manifest.id);
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.player.resume': {
        if (!this.port.audioPlayerResume) {
          return { metaJson: JSON.stringify(defaultPlayerState(manifest.id)) };
        }
        const state = await this.port.audioPlayerResume(manifest.id);
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.player.toggle': {
        if (!this.port.audioPlayerToggle) {
          return { metaJson: JSON.stringify(defaultPlayerState(manifest.id)) };
        }
        const state = await this.port.audioPlayerToggle(manifest.id);
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.player.stop': {
        if (!this.port.audioPlayerStop) {
          return { metaJson: JSON.stringify(defaultPlayerState(manifest.id)) };
        }
        const state = await this.port.audioPlayerStop(manifest.id);
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.player.seek': {
        if (!this.port.audioPlayerSeek) {
          return { metaJson: JSON.stringify(defaultPlayerState(manifest.id)) };
        }
        const pos = Number(meta['positionMs']);
        const state = await this.port.audioPlayerSeek(manifest.id, Number.isFinite(pos) && pos > 0 ? Math.floor(pos) : 0);
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.player.seekBy': {
        if (!this.port.audioPlayerSeekBy) {
          return { metaJson: JSON.stringify(defaultPlayerState(manifest.id)) };
        }
        const delta = Number(meta['deltaMs']);
        const state = await this.port.audioPlayerSeekBy(manifest.id, Number.isFinite(delta) ? Math.floor(delta) : 0);
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.player.next': {
        if (!this.port.audioPlayerNext) {
          return { metaJson: JSON.stringify(defaultPlayerState(manifest.id)) };
        }
        const state = await this.port.audioPlayerNext(manifest.id);
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.player.previous': {
        if (!this.port.audioPlayerPrevious) {
          return { metaJson: JSON.stringify(defaultPlayerState(manifest.id)) };
        }
        const state = await this.port.audioPlayerPrevious(manifest.id);
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.player.jumpTo': {
        if (!this.port.audioPlayerJumpTo) {
          return { metaJson: JSON.stringify(defaultPlayerState(manifest.id)) };
        }
        const idxRaw = Number(meta['index']);
        if (!Number.isFinite(idxRaw) || idxRaw < 0) {
          throw new Error('audio.player.jumpTo 需要非负整数 index');
        }
        const posRaw = meta['positionMs'] !== undefined ? Number(meta['positionMs']) : undefined;
        const pos = posRaw !== undefined && Number.isFinite(posRaw) && posRaw >= 0 ? Math.floor(posRaw) : undefined;
        const state = await this.port.audioPlayerJumpTo(manifest.id, Math.floor(idxRaw), pos);
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.player.setQueue': {
        if (!this.port.audioPlayerSetQueue) {
          return { metaJson: JSON.stringify(defaultPlayerState(manifest.id)) };
        }
        const tracks = normalizeAudioTrackList(manifest, meta, pluginDir);
        for (const t of tracks) {
          if (t.source.kind === 'url' && t.source.location) {
            await this.assertResolvedHostPermitted(manifest, t.source.location);
          }
          if (t.cover && t.cover.kind === 'url') {
            await this.assertResolvedHostPermitted(manifest, t.cover.location);
          }
        }
        const idxRaw = meta['index'] !== undefined ? Number(meta['index']) : undefined;
        const idx = idxRaw !== undefined && Number.isFinite(idxRaw)
          ? Math.max(0, Math.min(tracks.length - 1, Math.floor(idxRaw)))
          : undefined;
        const state = await this.port.audioPlayerSetQueue(manifest.id, tracks, idx);
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.player.setSpeed': {
        if (!this.port.audioPlayerSetSpeed) {
          return { metaJson: JSON.stringify(defaultPlayerState(manifest.id)) };
        }
        const spd = Number(meta['speed']);
        const normalized = Number.isFinite(spd) && spd > 0 ? Math.max(0.5, Math.min(3.0, spd)) : 1;
        const state = await this.port.audioPlayerSetSpeed(manifest.id, normalized);
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.player.setTimer': {
        if (!this.port.audioPlayerSetTimer) {
          return { metaJson: JSON.stringify(defaultPlayerState(manifest.id)) };
        }
        const timerMinutes = clampAudioTimerMinutes(meta['minutes']);
        const state = await this.port.audioPlayerSetTimer(manifest.id, timerMinutes,
          clampAudioFadeSeconds(meta['fadeOutSeconds'], timerMinutes));
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.player.setVolume': {
        if (!this.port.audioPlayerSetVolume) {
          return { metaJson: JSON.stringify(defaultPlayerState(manifest.id)) };
        }
        const state = await this.port.audioPlayerSetVolume(manifest.id, clampAudioVolume(meta['volume'], 1));
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.player.updateTrackSource': {
        if (!this.port.audioPlayerUpdateTrackSource) {
          return { metaJson: JSON.stringify(defaultPlayerState(manifest.id)) };
        }
        const trackIndex = Number(meta['index']);
        if (!Number.isInteger(trackIndex) || trackIndex < 0) {
          throw new Error('audio.player.updateTrackSource 的 index 必须是非负整数');
        }
        const update = await this.resolveAudioTrackSource(manifest, pluginDir, meta, 'audio.player.updateTrackSource');
        const state = await this.port.audioPlayerUpdateTrackSource(manifest.id, trackIndex, update);
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.player.getState': {
        if (!this.port.audioPlayerGetState) {
          return { metaJson: JSON.stringify(defaultPlayerState(manifest.id)) };
        }
        const state = await this.port.audioPlayerGetState(manifest.id);
        return { metaJson: JSON.stringify(state) };
      }

      case 'audio.player.setLevelSampling': {
        if (!this.port.audioPlayerSetLevelSampling) {
          return { metaJson: 'false' };
        }
        const enabled = Boolean(meta['enabled']);
        const intervalMs = normalizeAudioLevelInterval(meta['intervalMs']);
        const ok = await this.port.audioPlayerSetLevelSampling(manifest.id, enabled, intervalMs);
        return { metaJson: JSON.stringify(Boolean(ok)) };
      }

      case 'video.player.play': {
        if (!this.port.videoPlayerPlay) {
          throw new Error('当前环境不支持插件视频播放器');
        }
        const tracks = normalizeVideoTrackList(manifest, meta, pluginDir);
        const rawIndex = Number(meta['index'] ?? 0);
        const index = Number.isFinite(rawIndex) ? Math.max(0, Math.min(tracks.length - 1, Math.floor(rawIndex))) : 0;
        for (let i = 0; i < tracks.length; i++) {
          const t = tracks[i];
          if (t.source.kind === 'url') {
            await this.assertResolvedHostPermitted(manifest, t.source.location);
          } else if (i === index && !(await this.port.exists(t.source.location))) {
            throw new Error(`视频文件不存在: ${t.title}`);
          }
          if (t.cover && t.cover.kind === 'url') {
            await this.assertResolvedHostPermitted(manifest, t.cover.location);
          }
          for (const sub of t.subtitles) {
            if (sub.kind === 'url') {
              await this.assertResolvedHostPermitted(manifest, sub.location);
            } else if (i === index && !(await this.port.exists(sub.location))) {
              throw new Error(`字幕文件不存在: ${sub.label}`);
            }
          }
        }
        const rawPos = Number(meta['positionMs'] ?? 0);
        const rawSpeed = Number(meta['speed'] ?? 1);
        const panelRaw = typeof meta['panel'] === 'string' ? meta['panel'].trim() : '';
        const panel = panelRaw ? normalizeSafePluginRelPath(panelRaw) : '';
        const tabId = typeof meta['tabId'] === 'string' ? meta['tabId'].trim().slice(0, 64) : '';
        const spec: PluginVideoPlaySpec = {
          pluginName: manifest.name,
          tracks,
          index,
          positionMs: Number.isFinite(rawPos) && rawPos > 0 ? Math.floor(rawPos) : 0,
          autoNext: meta['autoNext'] !== false,
          loop: meta['loop'] === true,
          speed: Number.isFinite(rawSpeed) && rawSpeed > 0 ? Math.max(0.75, Math.min(3.0, rawSpeed)) : 1,
          startMuted: meta['startMuted'] === true,
          keepAlive: meta['keepAlive'] === true,
          presentation: 'fullscreen',
          showTitle: String(meta['showTitle'] || tracks[index].album || manifest.name).trim().slice(0, 80),
          panel,
          tabId
        };
        const state = await this.port.videoPlayerPlay(manifest.id, spec);
        return { metaJson: JSON.stringify(state) };
      }

      case 'video.player.pause': {
        if (!this.port.videoPlayerPause) {
          return { metaJson: JSON.stringify(defaultVideoPlayerState(manifest.id)) };
        }
        const state = await this.port.videoPlayerPause(manifest.id);
        return { metaJson: JSON.stringify(state) };
      }

      case 'video.player.resume': {
        if (!this.port.videoPlayerResume) {
          return { metaJson: JSON.stringify(defaultVideoPlayerState(manifest.id)) };
        }
        const state = await this.port.videoPlayerResume(manifest.id);
        return { metaJson: JSON.stringify(state) };
      }

      case 'video.player.toggle': {
        if (!this.port.videoPlayerToggle) {
          return { metaJson: JSON.stringify(defaultVideoPlayerState(manifest.id)) };
        }
        const state = await this.port.videoPlayerToggle(manifest.id);
        return { metaJson: JSON.stringify(state) };
      }

      case 'video.player.stop': {
        if (!this.port.videoPlayerStop) {
          return { metaJson: JSON.stringify(defaultVideoPlayerState(manifest.id)) };
        }
        const state = await this.port.videoPlayerStop(manifest.id);
        return { metaJson: JSON.stringify(state) };
      }

      case 'video.player.seek': {
        if (!this.port.videoPlayerSeek) {
          return { metaJson: JSON.stringify(defaultVideoPlayerState(manifest.id)) };
        }
        const pos = Number(meta['positionMs']);
        const state = await this.port.videoPlayerSeek(manifest.id, Number.isFinite(pos) && pos > 0 ? Math.floor(pos) : 0);
        return { metaJson: JSON.stringify(state) };
      }

      case 'video.player.seekBy': {
        if (!this.port.videoPlayerSeekBy) {
          return { metaJson: JSON.stringify(defaultVideoPlayerState(manifest.id)) };
        }
        const delta = Number(meta['deltaMs']);
        const state = await this.port.videoPlayerSeekBy(manifest.id, Number.isFinite(delta) ? Math.floor(delta) : 0);
        return { metaJson: JSON.stringify(state) };
      }

      case 'video.player.next': {
        if (!this.port.videoPlayerNext) {
          return { metaJson: JSON.stringify(defaultVideoPlayerState(manifest.id)) };
        }
        const state = await this.port.videoPlayerNext(manifest.id);
        return { metaJson: JSON.stringify(state) };
      }

      case 'video.player.previous': {
        if (!this.port.videoPlayerPrevious) {
          return { metaJson: JSON.stringify(defaultVideoPlayerState(manifest.id)) };
        }
        const state = await this.port.videoPlayerPrevious(manifest.id);
        return { metaJson: JSON.stringify(state) };
      }

      case 'video.player.jumpTo': {
        if (!this.port.videoPlayerJumpTo) {
          return { metaJson: JSON.stringify(defaultVideoPlayerState(manifest.id)) };
        }
        const idxRaw = Number(meta['index']);
        if (!Number.isFinite(idxRaw) || idxRaw < 0) {
          throw new Error('video.player.jumpTo 需要非负整数 index');
        }
        const posRaw = meta['positionMs'] !== undefined ? Number(meta['positionMs']) : undefined;
        const pos = posRaw !== undefined && Number.isFinite(posRaw) && posRaw >= 0 ? Math.floor(posRaw) : undefined;
        const state = await this.port.videoPlayerJumpTo(manifest.id, Math.floor(idxRaw), pos);
        return { metaJson: JSON.stringify(state) };
      }

      case 'video.player.setQueue': {
        if (!this.port.videoPlayerSetQueue) {
          return { metaJson: JSON.stringify(defaultVideoPlayerState(manifest.id)) };
        }
        const tracks = normalizeVideoTrackList(manifest, meta, pluginDir);
        for (const t of tracks) {
          if (t.source.kind === 'url') {
            await this.assertResolvedHostPermitted(manifest, t.source.location);
          }
          if (t.cover && t.cover.kind === 'url') {
            await this.assertResolvedHostPermitted(manifest, t.cover.location);
          }
          for (const sub of t.subtitles) {
            if (sub.kind === 'url') {
              await this.assertResolvedHostPermitted(manifest, sub.location);
            }
          }
        }
        const idxRaw = meta['index'] !== undefined ? Number(meta['index']) : undefined;
        const idx = idxRaw !== undefined && Number.isFinite(idxRaw)
          ? Math.max(0, Math.min(tracks.length - 1, Math.floor(idxRaw)))
          : undefined;
        const state = await this.port.videoPlayerSetQueue(manifest.id, tracks, idx);
        return { metaJson: JSON.stringify(state) };
      }

      case 'video.player.setSpeed': {
        if (!this.port.videoPlayerSetSpeed) {
          return { metaJson: JSON.stringify(defaultVideoPlayerState(manifest.id)) };
        }
        const spd = Number(meta['speed']);
        const normalized = Number.isFinite(spd) && spd > 0 ? Math.max(0.75, Math.min(3.0, spd)) : 1;
        const state = await this.port.videoPlayerSetSpeed(manifest.id, normalized);
        return { metaJson: JSON.stringify(state) };
      }

      case 'video.player.setMuted': {
        if (!this.port.videoPlayerSetMuted) {
          return { metaJson: JSON.stringify(defaultVideoPlayerState(manifest.id)) };
        }
        const state = await this.port.videoPlayerSetMuted(manifest.id, Boolean(meta['muted']));
        return { metaJson: JSON.stringify(state) };
      }

      case 'video.player.setSubtitles': {
        if (!this.port.videoPlayerSetSubtitles) {
          return { metaJson: JSON.stringify(defaultVideoPlayerState(manifest.id)) };
        }
        const lang = typeof meta['lang'] === 'string' ? meta['lang'].trim().slice(0, 24) : '';
        const state = await this.port.videoPlayerSetSubtitles(manifest.id, lang);
        return { metaJson: JSON.stringify(state) };
      }

      case 'video.player.updateTrackSource': {
        if (!this.port.videoPlayerUpdateTrackSource) {
          return { metaJson: JSON.stringify(defaultVideoPlayerState(manifest.id)) };
        }
        const idx = Math.floor(Number(meta['index']));
        const source = validateAndParseVideoSource(manifest, meta, pluginDir, 'video.player.updateTrackSource');
        if (source.kind === 'url') {
          await this.assertResolvedHostPermitted(manifest, source.location);
        } else if (!(await this.port.exists(source.location))) {
          throw new Error('更新的视频文件不存在');
        }
        const expRaw = Number(meta['expiresAt']);
        const update: PluginVideoTrackSourceUpdate = {
          source,
          expiresAt: Number.isFinite(expRaw) && expRaw > 0
            ? (expRaw < 10_000_000_000 ? Math.floor(expRaw * 1000) : Math.floor(expRaw))
            : undefined
        };
        const state = await this.port.videoPlayerUpdateTrackSource(manifest.id, idx, update);
        return { metaJson: JSON.stringify(state) };
      }

      case 'video.player.getState': {
        if (!this.port.videoPlayerGetState) {
          return { metaJson: JSON.stringify(defaultVideoPlayerState(manifest.id)) };
        }
        const state = await this.port.videoPlayerGetState(manifest.id);
        return { metaJson: JSON.stringify(state) };
      }

      default:
        throw new Error(`未知的宿主方法调用: ${method}`);
    }
  }
}
