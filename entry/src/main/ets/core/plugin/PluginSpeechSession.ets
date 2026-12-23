import { HttpTTS } from '@legado/sourceengine';
import {
  PluginRegistry,
  PluginSpeechRequest,
  PluginSpeechStart,
  PluginSpeechState,
  PluginSpeechVoice
} from '@legado/pluginengine';
import lazy { SystemTtsReader, TtsReadOptions } from '../../utils/SystemTtsReader';
import { ReaderTtsFloatingSession } from '../../utils/ReaderTtsFloatingSession';
import { TtsVoiceCatalog } from '../../utils/TtsVoiceCatalog';
import { TtsCustomVoices, TtsVoiceOption } from '../../utils/TtsVoiceModels';
import { LocalTtsModel, LocalTtsModels } from '../../utils/localtts/LocalTtsModels';
import { LocalTtsSelection } from '../../utils/localtts/LocalTtsSelection';
import { PluginTtsBridge } from './PluginTtsBridge';

/** 发给面板的状态：started 出声了，finished 念完，stopped 被停下或被下一条打断，failed 出错。 */
export interface PluginSpeechEvent {
  type: string;
  id: string;
  state: string;
  code: string;
  message: string;
}

export type PluginSpeechPoster = (pluginId: string, event: PluginSpeechEvent) => void;

/** 选定的音色：三种指定方式只会有一种，都没有就是用户现在选着的那个。 */
class SpeechVoice {
  id: string = '';
  system: TtsVoiceOption | null = null;
  local: LocalTtsModel | null = null;
  custom: HttpTTS | null = null;
}

/**
 * qingye.speech：念一小段文字（点词发音、只听这一句）。全应用同时只念一条，新的打断旧的；
 * 正在朗读或听书时先让它暂停，念完再接着放。不进播放器面板，也不占后台播放。
 */
export class PluginSpeechSession {
  private static readonly IDLE_RELEASE_MS: number = 30000;
  private static reader: SystemTtsReader | null = null;
  private static post: PluginSpeechPoster = (): void => {};
  /** 宿主自己的界面（划线想法弹层）也要知道念到哪了。 */
  private static watcher: ((event: PluginSpeechEvent) => void) | null = null;
  private static owner: string = '';
  private static currentId: string = '';
  private static serial: number = 0;
  private static releaseTimer: number = -1;

  static install(post: PluginSpeechPoster): void {
    PluginSpeechSession.post = post;
    // 朗读、听书要出声了：让给它。
    ReaderTtsFloatingSession.registerBeforePrimaryStart(async (): Promise<void> => {
      PluginSpeechSession.end('stopped', '', '', false);
    });
    ReaderTtsFloatingSession.subscribePrimaryState((active: boolean, paused: boolean): void => {
      if (active && !paused) PluginSpeechSession.end('stopped', '', '', false);
    });
    PluginRegistry.getInstance().subscribe((): void => {
      const owner = PluginSpeechSession.owner;
      if (owner && !PluginRegistry.getInstance().getPlugin(owner)?.enabled) {
        PluginSpeechSession.end('stopped', '', '', true);
      }
    });
  }

  static watch(watcher: ((event: PluginSpeechEvent) => void) | null): void {
    PluginSpeechSession.watcher = watcher;
  }

  static async speak(pluginId: string, request: PluginSpeechRequest): Promise<PluginSpeechStart> {
    // 被打断的那条不去恢复朗读：这一条马上又要出声。
    PluginSpeechSession.end('stopped', '', '', false);
    const serial = ++PluginSpeechSession.serial;
    const id = `speech-${serial}`;
    PluginSpeechSession.owner = pluginId;
    PluginSpeechSession.currentId = id;
    const live = (): boolean => PluginSpeechSession.currentId === id;
    const voice = await PluginSpeechSession.chooseVoice(pluginId, request);
    if (!voice) {
      const message = request.voiceId ? '这个音色现在不能用' :
        `没有可用的 ${request.lang || ''} 音色，可以到朗读设置里下载`;
      if (live()) PluginSpeechSession.end('failed', 'UNAVAILABLE', message, true);
      return { id, code: 'UNAVAILABLE', message };
    }
    if (!live()) return { id, voiceId: voice.id };
    await ReaderTtsFloatingSession.suspendForOtherAudio();
    if (!live()) {
      // 等暂停的工夫被停掉了：那时还没有可恢复的，现在补上。后面又来了一条就由它负责恢复。
      if (serial === PluginSpeechSession.serial && !PluginSpeechSession.currentId) {
        ReaderTtsFloatingSession.resumeAfterOtherAudio();
      }
      return { id, voiceId: voice.id };
    }
    PluginSpeechSession.cancelRelease();
    if (!PluginSpeechSession.reader) PluginSpeechSession.reader = new SystemTtsReader();
    const options: TtsReadOptions = {
      speed: request.rate,
      pitch: request.pitch,
      onAudioStart: (): void => {
        if (live()) PluginSpeechSession.announce('started', '', '');
      },
      onFinished: (): void => {
        if (live()) PluginSpeechSession.end('finished', '', '', true);
      },
      onError: (message: string): void => {
        if (!live()) return;
        const code = message.startsWith('TTS初始化失败') ? 'UNAVAILABLE' : 'FAILED';
        PluginSpeechSession.end('failed', code, message || '朗读失败', true);
      }
    };
    if (voice.local) options.localVoice = voice.local;
    if (voice.custom) options.customVoice = voice.custom;
    if (voice.system) {
      options.systemVoiceOnly = true;
      options.person = voice.system.id;
      options.online = voice.system.online;
      options.style = voice.system.style;
      options.language = voice.system.language;
    }
    // 不等念完：合成与播放的结果走上面几个回调。
    PluginSpeechSession.reader.start(request.text, options).catch((error: Error): void => {
      if (live()) PluginSpeechSession.end('failed', 'FAILED', error.message || '朗读失败', true);
    });
    return { id, voiceId: voice.id };
  }

  /** 只停这个插件自己的那条。 */
  static stop(pluginId: string): boolean {
    if (!pluginId || PluginSpeechSession.owner !== pluginId) return false;
    PluginSpeechSession.end('stopped', '', '', true);
    return true;
  }

  static state(pluginId: string): PluginSpeechState {
    const mine = !!pluginId && PluginSpeechSession.owner === pluginId;
    return { speaking: mine, id: mine ? PluginSpeechSession.currentId : '' };
  }

  static async voices(pluginId: string): Promise<PluginSpeechVoice[]> {
    const current = PluginSpeechSession.currentVoice(pluginId).id;
    const out: PluginSpeechVoice[] = [];
    const add = (id: string, name: string, lang: string, gender: string, source: string): void => {
      out.push({ id, name, lang, gender, source, current: id === current });
    };
    for (const voice of await PluginSpeechSession.systemVoices()) {
      add(PluginSpeechSession.systemId(voice), voice.name, TtsVoiceCatalog.normalizeLanguage(voice.language),
        PluginSpeechSession.genderOf(voice), 'system');
    }
    for (const model of LocalTtsModels.selectableModels()) add(`local:${model.id}`, model.name, 'zh-CN', '', 'local');
    for (const voice of PluginSpeechSession.customVoices()) {
      add(PluginSpeechSession.customId(pluginId, voice), voice.name || '未命名音色', PluginTtsBridge.langOf(voice),
        TtsCustomVoices.infoOf(voice)?.gender || '', PluginTtsBridge.ownVoiceIdOf(pluginId, voice) ? 'own' : 'custom');
    }
    return out;
  }

  /** 结束当前这条并通知面板；resume 表示让先前为它暂停的朗读、听书接着放。 */
  private static end(state: string, code: string, message: string, resume: boolean): void {
    if (!PluginSpeechSession.currentId) return;
    PluginSpeechSession.announce(state, code, message);
    PluginSpeechSession.owner = '';
    PluginSpeechSession.currentId = '';
    // 自己念完的那条已经收好尾了。
    if (state !== 'finished') PluginSpeechSession.reader?.stop();
    if (resume) ReaderTtsFloatingSession.resumeAfterOtherAudio();
    PluginSpeechSession.cancelRelease();
    PluginSpeechSession.releaseTimer = setTimeout((): void => {
      PluginSpeechSession.releaseTimer = -1;
      PluginSpeechSession.reader?.shutdown();
      PluginSpeechSession.reader = null;
    }, PluginSpeechSession.IDLE_RELEASE_MS);
  }

  private static cancelRelease(): void {
    if (PluginSpeechSession.releaseTimer >= 0) clearTimeout(PluginSpeechSession.releaseTimer);
    PluginSpeechSession.releaseTimer = -1;
  }

  private static announce(state: string, code: string, message: string): void {
    const event: PluginSpeechEvent = {
      type: 'speech.state', id: PluginSpeechSession.currentId, state, code, message
    };
    PluginSpeechSession.post(PluginSpeechSession.owner, event);
    PluginSpeechSession.watcher?.(event);
  }

  // ---- 选音色 ----

  /** 没指定音色：语言对得上就用用户选着的那个，对不上找这种语言的系统音色。 */
  private static async chooseVoice(pluginId: string, request: PluginSpeechRequest): Promise<SpeechVoice | null> {
    if (request.voiceId) return await PluginSpeechSession.voiceById(pluginId, request.voiceId);
    const current = PluginSpeechSession.currentVoice(pluginId);
    if (!request.lang || PluginSpeechSession.primaryLang(request.lang) ===
      PluginSpeechSession.primaryLang(PluginSpeechSession.langOf(current))) {
      return current;
    }
    const voices = await PluginSpeechSession.systemVoices();
    const lang = request.lang;
    const match = voices.find((voice: TtsVoiceOption): boolean => TtsVoiceCatalog.sameLanguage(voice.language, lang)) ||
      voices.find((voice: TtsVoiceOption): boolean =>
        PluginSpeechSession.primaryLang(voice.language) === PluginSpeechSession.primaryLang(lang));
    return match ? PluginSpeechSession.ofSystem(match) : null;
  }

  private static async voiceById(pluginId: string, voiceId: string): Promise<SpeechVoice | null> {
    const picked = new SpeechVoice();
    picked.id = voiceId;
    const own = PluginTtsBridge.ownVoice(pluginId, voiceId);
    if (own) {
      picked.custom = own;
      return picked;
    }
    if (voiceId.startsWith('system:')) {
      const system = (await PluginSpeechSession.systemVoices())
        .find((voice: TtsVoiceOption): boolean => PluginSpeechSession.systemId(voice) === voiceId);
      return system ? PluginSpeechSession.ofSystem(system) : null;
    }
    if (voiceId.startsWith('local:')) {
      const local = LocalTtsModels.memberAllowed() ? LocalTtsModels.selectableModels()
        .find((model: LocalTtsModel): boolean => `local:${model.id}` === voiceId) : undefined;
      if (!local) return null;
      picked.local = local;
      return picked;
    }
    const custom = PluginSpeechSession.customVoices().find((voice: HttpTTS): boolean => `custom:${voice.id}` === voiceId);
    if (!custom) return null;
    picked.custom = custom;
    return picked;
  }

  /** 用户在朗读设置里选着的音色；取舍顺序与朗读一致（离线、自定义、系统）。 */
  private static currentVoice(pluginId: string): SpeechVoice {
    const voice = new SpeechVoice();
    const local = LocalTtsSelection.current();
    if (local) {
      voice.id = `local:${local.id}`;
      voice.local = local;
      return voice;
    }
    const selected = (AppStorage.get<string>('ttsCustomVoiceId') || '').trim();
    const custom = selected ? PluginSpeechSession.customVoices()
      .find((item: HttpTTS): boolean => String(item.id) === selected) : undefined;
    if (custom) {
      voice.id = PluginSpeechSession.customId(pluginId, custom);
      voice.custom = custom;
      return voice;
    }
    const system = TtsVoiceCatalog.defaultVoice();
    system.id = AppStorage.get<number>('ttsPerson') || 0;
    system.online = AppStorage.get<number>('ttsOnline') ?? 1;
    system.style = AppStorage.get<string>('ttsStyle') || '';
    system.language = AppStorage.get<string>('ttsLanguage') || 'zh-CN';
    return PluginSpeechSession.ofSystem(system);
  }

  /** 插件自己的音色用它自己认得的 id，别的只给编号。 */
  private static customId(pluginId: string, voice: HttpTTS): string {
    return PluginTtsBridge.ownVoiceIdOf(pluginId, voice) || `custom:${voice.id}`;
  }

  private static ofSystem(system: TtsVoiceOption): SpeechVoice {
    const voice = new SpeechVoice();
    voice.id = PluginSpeechSession.systemId(system);
    voice.system = system;
    return voice;
  }

  private static customVoices(): HttpTTS[] {
    return TtsCustomVoices.parse(AppStorage.get<string>('ttsCustomVoices') || '')
      .filter((voice: HttpTTS): boolean => voice.enabled !== false);
  }

  /** 已经装好、能直接用的系统音色。 */
  private static async systemVoices(): Promise<TtsVoiceOption[]> {
    const listed = await SystemTtsReader.listAvailableVoices();
    const disabled = AppStorage.get<string>('ttsDisabledVoiceKeys') || '';
    return TtsVoiceCatalog.applyInstalledOverrides(TtsVoiceCatalog.mergeWithDefault(listed),
      AppStorage.get<string>('ttsInstalledVoiceKeys') || '')
      .filter((voice: TtsVoiceOption): boolean => voice.available && TtsVoiceCatalog.systemEnabled(voice, disabled));
  }

  private static systemId(voice: TtsVoiceOption): string {
    return `system:${voice.id}:${voice.online}:${TtsVoiceCatalog.normalizeLanguage(voice.language)}:${voice.style || ''}`;
  }

  private static genderOf(voice: TtsVoiceOption): string {
    const text = TtsVoiceCatalog.genderText(voice);
    return text.includes('男') ? 'male' : (text.includes('女') ? 'female' : '');
  }

  private static langOf(voice: SpeechVoice): string {
    if (voice.system) return voice.system.language;
    return voice.custom ? PluginTtsBridge.langOf(voice.custom) || 'zh-CN' : 'zh-CN';
  }

  private static primaryLang(lang: string): string {
    return TtsVoiceCatalog.normalizeLanguage(lang).split('-')[0].toLowerCase();
  }
}
