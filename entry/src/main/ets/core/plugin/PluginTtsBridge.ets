import fs from '@ohos.file.fs';
import { HttpTTS } from '@legado/sourceengine';
import { PluginRegistry } from '@legado/pluginengine';
import { HttpTtsAudio } from '../../utils/HttpTtsReader';
import { TtsCustomVoices } from '../../utils/TtsVoiceModels';

export const PLUGIN_TTS_URL_PREFIX: string = 'plugin-tts://';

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
  static install(): void {
    TtsCustomVoices.extraVoicesProvider = (): HttpTTS[] => PluginTtsBridge.listPluginVoices();
  }

  static isPluginVoice(voice: HttpTTS | null | undefined): boolean {
    return Boolean(voice && voice.url && voice.url.startsWith(PLUGIN_TTS_URL_PREFIX));
  }

  static listPluginVoices(): HttpTTS[] {
    const out: HttpTTS[] = [];
    for (const bound of PluginRegistry.getInstance().getTtsProviders()) {
      const pluginId = bound.plugin.manifest.id;
      for (const spec of bound.contribution.voices) {
        const fmt = spec.outputFormat || bound.contribution.outputFormat;
        const v = new HttpTTS();
        v.id = hashVoiceNumericId(pluginId, spec.id);
        v.name = `${spec.name}（${bound.contribution.name || bound.plugin.manifest.name}）`;
        v.url = `${PLUGIN_TTS_URL_PREFIX}${encodeURIComponent(pluginId)}/${encodeURIComponent(spec.id)}`;
        v.contentType = fmt === 'pcm16le'
          ? 'audio/pcm'
          : (fmt === 'wav' ? 'audio/wav' : 'audio/mpeg');
        v.concurrentRate = spec.concurrentRate || bound.contribution.concurrentRate || '';
        v.enabled = true;
        v.speedMode = 'client';
        out.push(v);
      }
    }
    return out;
  }

  static async synthesize(voice: HttpTTS, text: string, speed: number): Promise<HttpTtsAudio> {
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
    const voiceSpec = bound.contribution.voices.find((v) => v.id === voiceId);

    const res = await PluginRegistry.getInstance().invokePlugin<Record<string, Object | null>>(
      pluginId,
      bound.contribution.handler,
      {
        voiceId,
        text,
        speed
      },
      { cpuTimeoutMs: 6000, wallTimeoutMs: 45000, interactive: false }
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
      const copy = audioBytes.buffer.slice(
        audioBytes.byteOffset,
        audioBytes.byteOffset + audioBytes.byteLength
      ) as ArrayBuffer;
      out.pcm = copy;
      out.sampleRate = sampleRate;
      out.contentType = 'audio/pcm';
      return out;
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
    const fd = fs.openSync(filePath, fs.OpenMode.CREATE | fs.OpenMode.TRUNC | fs.OpenMode.WRITE_ONLY);
    try {
      const slice = audioBytes.buffer.slice(
        audioBytes.byteOffset,
        audioBytes.byteOffset + audioBytes.byteLength
      );
      fs.writeSync(fd.fd, slice);
    } finally {
      fs.closeSync(fd);
    }
    out.filePath = filePath;
    out.contentType = fmt === 'wav' ? 'audio/wav' : 'audio/mpeg';
    return out;
  }
}
