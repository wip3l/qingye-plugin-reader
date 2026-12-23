import fs from '@ohos.file.fs';
import { HttpTTS } from '@legado/sourceengine';
import {
  PLUGIN_TTS_CPU_TIMEOUT_MS,
  PLUGIN_TTS_WALL_TIMEOUT_MS,
  pluginReaderContextFields,
  PluginRegistry,
  PluginTtsVoiceSpec
} from '@legado/pluginengine';
import { HttpTtsAudio } from '../../utils/HttpTtsReader';
import { PluginVoiceInfo, TtsCustomVoices, TtsSpeechContext } from '../../utils/TtsVoiceModels';
import { PluginTtsVoiceCache } from './PluginTtsVoiceCache';

export const PLUGIN_TTS_URL_PREFIX: string = 'plugin-tts://';
const MAX_PLUGIN_TTS_TEMP_FILES: number = 64;

interface ParsedWavPcm {
  pcm: ArrayBuffer;
  sampleRate: number;
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

function looksLikeWav(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45;
}

function downmix16BitPcmToMono(view: DataView, dataOffset: number, dataSize: number, channels: number): ArrayBuffer {
  const frameCount = Math.floor(dataSize / (channels * 2));
  const output = new ArrayBuffer(frameCount * 2);
  const outView = new DataView(output);
  for (let frame = 0; frame < frameCount; frame++) {
    let sum = 0;
    for (let ch = 0; ch < channels; ch++) {
      sum += view.getInt16(dataOffset + (frame * channels + ch) * 2, true);
    }
    outView.setInt16(frame * 2, Math.max(-32768, Math.min(32767, Math.round(sum / channels))), true);
  }
  return output;
}

/**
 * 尝试将标准 16bit PCM WAV 解包为裸单声道 PCM，交由常驻 TtsPcmAudioPlayer 连续播放，
 * 避免落盘走 AVPlayer 逐句复位导致熄屏断流。压缩格式或非 16bit WAV 返回 null 退回文件播放。
 */
export function tryParsePluginWavPcm(bytes: Uint8Array): ParsedWavPcm | null {
  if (bytes.byteLength < 44 || !looksLikeWav(bytes)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let audioFormat = 0;
  let channels = 1;
  let sampleRate = 24000;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= bytes.byteLength) {
    const chunkId = readAscii(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkDataOffset = offset + 8;
    if (chunkId === 'fmt ' && chunkSize >= 16 && chunkDataOffset + 16 <= bytes.byteLength) {
      audioFormat = view.getUint16(chunkDataOffset, true);
      channels = view.getUint16(chunkDataOffset + 2, true);
      sampleRate = view.getUint32(chunkDataOffset + 4, true);
      bitsPerSample = view.getUint16(chunkDataOffset + 14, true);
    } else if (chunkId === 'data') {
      dataOffset = chunkDataOffset;
      const available = bytes.byteLength - chunkDataOffset;
      // 流式 WAV 头部常见 chunkSize 为 0 或 0xFFFFFFFF，此时按实际剩余字节解码。
      dataSize = chunkSize === 0 || chunkSize === 0xFFFFFFFF ? available : Math.min(chunkSize, available);
      break;
    }
    const step = chunkSize + (chunkSize % 2);
    if (step < 0 || chunkDataOffset + step <= offset) break;
    offset = chunkDataOffset + step;
  }
  if (audioFormat !== 1 || bitsPerSample !== 16 || channels < 1 || sampleRate <= 0 || dataOffset < 0) {
    return null;
  }
  const frameBytes = channels * 2;
  const alignedSize = dataSize - (dataSize % frameBytes);
  if (alignedSize <= 0) return null;
  const pcm = channels === 1
    ? (bytes.buffer.slice(bytes.byteOffset + dataOffset, bytes.byteOffset + dataOffset + alignedSize) as ArrayBuffer)
    : downmix16BitPcmToMono(view, dataOffset, alignedSize, channels);
  return { pcm, sampleRate };
}

function prunePluginTtsCache(dir: string, excludedPath: string): void {
  try {
    const names = fs.listFileSync(dir).filter((name: string): boolean => !!name);
    if (names.length <= MAX_PLUGIN_TTS_TEMP_FILES) return;
    const times = new Map<string, number>();
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      let mtime = 0;
      try {
        mtime = Number(fs.statSync(`${dir}/${name}`).mtime) || 0;
      } catch (_) {}
      times.set(name, mtime);
    }
    const sorted = names.slice().sort((left: string, right: string): number =>
      (times.get(left) || 0) - (times.get(right) || 0));
    const removeTarget = sorted.length - MAX_PLUGIN_TTS_TEMP_FILES;
    let removed = 0;
    for (let i = 0; i < sorted.length && removed < removeTarget; i++) {
      const fullPath = `${dir}/${sorted[i]}`;
      if (fullPath === excludedPath) continue;
      try {
        fs.unlinkSync(fullPath);
        removed++;
      } catch (_) {}
    }
  } catch (_) {}
}

function hashVoiceNumericId(pluginId: string, voiceId: string): number {
  const key = `${pluginId}:${voiceId}`;
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return -Math.max(1, Math.abs(h | 0));
}

function normalizeTtsFormat(raw: Object | null | undefined): 'pcm16le' | 'wav' | 'mp3' | '' {
  if (typeof raw !== 'string') return '';
  const clean = raw.trim().toLowerCase();
  if (clean === 'pcm16le' || clean === 'pcm' || clean === 'audio/pcm' || clean === 'audio/l16') {
    return 'pcm16le';
  }
  if (clean === 'wav' || clean === 'audio/wav' || clean === 'audio/x-wav') {
    return 'wav';
  }
  if (clean === 'mp3' || clean === 'audio/mpeg' || clean === 'audio/mp3') {
    return 'mp3';
  }
  return '';
}

export class PluginTtsBridge {
  private static specs: Map<string, PluginTtsVoiceSpec> = new Map<string, PluginTtsVoiceSpec>();

  static install(): void {
    TtsCustomVoices.extraVoicesProvider = (): HttpTTS[] => PluginTtsBridge.listPluginVoices();
    TtsCustomVoices.pluginVoiceInfo = (url: string): PluginVoiceInfo | undefined => {
      const spec = PluginTtsBridge.specs.get(url);
      if (!spec) return undefined;
      const info: PluginVoiceInfo = {
        gender: spec.gender || '',
        note: [spec.group || '', spec.description || ''].filter((part: string): boolean => !!part).join(' · ')
      };
      return info;
    };
  }

  /** 朗读设置里现在选中的音色是这个插件的，返回它的 id，否则为空串。 */
  static selectedVoiceOf(pluginId: string): string {
    const selected = (AppStorage.get<string>('ttsCustomVoiceId') || '').trim();
    if (!selected) return '';
    for (const bound of PluginRegistry.getInstance().getTtsProviders()) {
      if (bound.plugin.manifest.id !== pluginId) continue;
      const spec = PluginTtsVoiceCache.voicesOf(bound)
        .find((item: PluginTtsVoiceSpec): boolean => String(hashVoiceNumericId(pluginId, item.id)) === selected);
      return spec ? spec.id : '';
    }
    return '';
  }

  /** 插件自己的某个音色；没有这个音色或它标了停用时返回 undefined。 */
  static ownVoice(pluginId: string, voiceId: string): HttpTTS | undefined {
    const id = hashVoiceNumericId(pluginId, voiceId);
    return PluginTtsBridge.listPluginVoices().find((voice: HttpTTS): boolean => voice.id === id && voice.enabled);
  }

  /** 是这个插件自己的音色就返回插件认得的 id，否则为空串。 */
  static ownVoiceIdOf(pluginId: string, voice: HttpTTS): string {
    const prefix = `${PLUGIN_TTS_URL_PREFIX}${encodeURIComponent(pluginId)}/`;
    return (voice.url || '').startsWith(prefix) ? decodeURIComponent(voice.url.slice(prefix.length)) : '';
  }

  /** 插件音色声明的语言；用户自己加的音色没有这一项，返回空串。 */
  static langOf(voice: HttpTTS): string {
    return PluginTtsBridge.specs.get(voice.url)?.lang || '';
  }

  static isPluginVoice(voice: HttpTTS | null | undefined): boolean {
    return Boolean(voice && voice.url && voice.url.startsWith(PLUGIN_TTS_URL_PREFIX));
  }

  static listPluginVoices(): HttpTTS[] {
    const out: HttpTTS[] = [];
    PluginTtsBridge.specs.clear();
    for (const bound of PluginRegistry.getInstance().getTtsProviders()) {
      const pluginId = bound.plugin.manifest.id;
      for (const spec of PluginTtsVoiceCache.voicesOf(bound)) {
        const fmt = spec.outputFormat || bound.contribution.outputFormat;
        const v = new HttpTTS();
        v.id = hashVoiceNumericId(pluginId, spec.id);
        v.name = `${spec.name}（${bound.contribution.name || bound.plugin.manifest.name}）`;
        v.url = `${PLUGIN_TTS_URL_PREFIX}${encodeURIComponent(pluginId)}/${encodeURIComponent(spec.id)}`;
        v.contentType = fmt === 'pcm16le'
          ? 'audio/pcm'
          : (fmt === 'wav' ? 'audio/wav' : 'audio/mpeg');
        v.concurrentRate = spec.concurrentRate || bound.contribution.concurrentRate || '';
        v.enabled = spec.disabled !== true;
        v.speedMode = 'client';
        PluginTtsBridge.specs.set(v.url, spec);
        out.push(v);
      }
    }
    return out;
  }

  static async synthesize(voice: HttpTTS, text: string, speed: number,
    context?: TtsSpeechContext): Promise<HttpTtsAudio> {
    const rest = voice.url.slice(PLUGIN_TTS_URL_PREFIX.length);
    const slash = rest.indexOf('/');
    if (slash <= 0) {
      throw new Error('无效的插件音色标识');
    }
    const pluginId = decodeURIComponent(rest.slice(0, slash));
    const voiceId = decodeURIComponent(rest.slice(slash + 1));

    const bound = PluginRegistry.getInstance()
      .getTtsProviders()
      .find((p) => p.plugin.manifest.id === pluginId);
    if (!bound) {
      throw new Error('朗读音色所属插件未启用');
    }
    const voiceSpec = PluginTtsVoiceCache.voicesOf(bound).find((v) => v.id === voiceId);
    const request: Record<string, Object> = { 'voiceId': voiceId, 'text': text, 'speed': speed };
    if (context) {
      const fields = pluginReaderContextFields(bound.plugin.manifest, {
        bookUrl: context.bookUrl, bookName: context.bookName, author: '', chapterTitle: context.chapterTitle
      });
      request['bookUrl'] = fields['bookUrl'];
      request['bookName'] = fields['bookName'];
      request['chapterTitle'] = fields['chapterTitle'];
      request['chapterIndex'] = context.chapterIndex;
      request['prefetch'] = context.prefetch;
    }

    const res = await PluginRegistry.getInstance().invokePlugin<Record<string, Object | null>>(
      pluginId,
      bound.contribution.handler,
      request,
      {
        cpuTimeoutMs: bound.contribution.cpuTimeoutMs || PLUGIN_TTS_CPU_TIMEOUT_MS,
        wallTimeoutMs: bound.contribution.wallTimeoutMs || PLUGIN_TTS_WALL_TIMEOUT_MS,
        interactive: false
      }
    );

    const audioBytes = res.bytes;
    if (!audioBytes || audioBytes.byteLength === 0) {
      throw new Error('朗读插件未返回音频字节数据');
    }

    const out = new HttpTtsAudio();
    out.speed = speed;
    out.playerSpeed = true;

    const fmt = normalizeTtsFormat(res.data?.['outputFormat'])
      || normalizeTtsFormat(res.data?.['mimeType'])
      || voiceSpec?.outputFormat
      || bound.contribution.outputFormat;
    if (fmt === 'pcm16le') {
      const sampleRate = typeof res.data?.['sampleRate'] === 'number'
        ? Number(res.data['sampleRate'])
        : (voiceSpec?.sampleRate || bound.contribution.sampleRate || 24000);
      const alignedLength = audioBytes.byteLength - (audioBytes.byteLength % 2);
      const copy = audioBytes.buffer.slice(
        audioBytes.byteOffset,
        audioBytes.byteOffset + alignedLength
      ) as ArrayBuffer;
      out.pcm = copy;
      out.sampleRate = sampleRate;
      out.contentType = 'audio/pcm';
      return out;
    }

    if (fmt === 'wav' || looksLikeWav(audioBytes)) {
      const parsedWav = tryParsePluginWavPcm(audioBytes);
      if (parsedWav) {
        out.pcm = parsedWav.pcm;
        out.sampleRate = parsedWav.sampleRate;
        out.contentType = 'audio/wav';
        return out;
      }
    }

    const cacheRoot = AppStorage.get<string>('appCacheDir') || '';
    if (!cacheRoot) {
      throw new Error('音频缓存目录不可用');
    }
    const dir = `${cacheRoot}/plugin_tts`;
    try {
      if (!fs.accessSync(dir)) fs.mkdirSync(dir, true);
    } catch (_) {}
    const ext = fmt === 'wav' ? 'wav' : 'mp3';
    const filePath = `${dir}/ptts_${Date.now()}_${Math.floor(Math.random() * 100000)}.${ext}`;
    const fd = await fs.open(filePath, fs.OpenMode.CREATE | fs.OpenMode.TRUNC | fs.OpenMode.WRITE_ONLY);
    try {
      const slice: ArrayBuffer = (audioBytes.byteOffset === 0 && audioBytes.byteLength === audioBytes.buffer.byteLength)
        ? audioBytes.buffer as ArrayBuffer
        : audioBytes.buffer.slice(audioBytes.byteOffset, audioBytes.byteOffset + audioBytes.byteLength) as ArrayBuffer;
      if (slice.byteLength > 0) await fs.write(fd.fd, slice);
    } finally {
      await fs.close(fd);
    }
    prunePluginTtsCache(dir, filePath);
    out.filePath = filePath;
    out.contentType = fmt === 'wav' ? 'audio/wav' : 'audio/mpeg';
    return out;
  }
}
