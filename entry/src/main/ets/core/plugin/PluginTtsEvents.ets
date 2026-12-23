import { Book } from '@legado/sourceengine';
import { PluginReaderEventBridge } from './PluginReaderEventBridge';
import { PluginTtsBridge } from './PluginTtsBridge';

/**
 * 朗读开始、暂停、继续、换章、停止，作为 readerEvents 发给插件。
 * 两个阅读页在朗读状态每次刷新时都调 update（读一句就有一次），真有变化才发；
 * 换音色、改倍速、翻页都是先停再开，停止等一小会儿没有重新开始才发。
 */
export class PluginTtsEvents {
  private static readonly STOP_DELAY_MS: number = 1000;
  private static owner: string = '';
  private static book: Book | null = null;
  private static chapterIndex: number = -1;
  private static chapterTitle: string = '';
  private static chapterCount: number = 0;
  private static paused: boolean = false;
  private static stopTimer: number = -1;

  static update(owner: string, book: Book | null, chapterIndex: number, chapterTitle: string,
    chapterCount: number, paused: boolean): void {
    if (!book) return;
    const previous = PluginTtsEvents.book;
    if (previous && previous.bookUrl !== book.bookUrl) PluginTtsEvents.flushStop();
    PluginTtsEvents.cancelStop();
    const started = !PluginTtsEvents.book;
    const moved = !started && PluginTtsEvents.chapterIndex !== chapterIndex;
    const toggled = !started && PluginTtsEvents.paused !== paused;
    PluginTtsEvents.owner = owner;
    PluginTtsEvents.book = book;
    PluginTtsEvents.chapterIndex = chapterIndex;
    PluginTtsEvents.chapterTitle = chapterTitle;
    PluginTtsEvents.chapterCount = chapterCount;
    PluginTtsEvents.paused = paused;
    if (started) PluginTtsEvents.send('ttsStart');
    if (moved) PluginTtsEvents.send('ttsChapterChange');
    if (toggled) PluginTtsEvents.send(paused ? 'ttsPause' : 'ttsResume');
  }

  /** 朗读会话结束；别的页面已经接过去的不算。 */
  static ended(owner: string): void {
    if (!PluginTtsEvents.book || PluginTtsEvents.owner !== owner) return;
    PluginTtsEvents.cancelStop();
    PluginTtsEvents.stopTimer = setTimeout((): void => PluginTtsEvents.flushStop(), PluginTtsEvents.STOP_DELAY_MS);
  }

  private static flushStop(): void {
    PluginTtsEvents.cancelStop();
    if (!PluginTtsEvents.book) return;
    PluginTtsEvents.send('ttsStop');
    PluginTtsEvents.book = null;
    PluginTtsEvents.owner = '';
  }

  private static cancelStop(): void {
    if (PluginTtsEvents.stopTimer >= 0) clearTimeout(PluginTtsEvents.stopTimer);
    PluginTtsEvents.stopTimer = -1;
  }

  private static send(event: 'ttsStart' | 'ttsPause' | 'ttsResume' | 'ttsChapterChange' | 'ttsStop'): void {
    const book = PluginTtsEvents.book;
    if (!book) return;
    const paused = PluginTtsEvents.paused;
    PluginReaderEventBridge.deliver(event, book, PluginTtsEvents.chapterIndex, PluginTtsEvents.chapterTitle,
      PluginTtsEvents.chapterCount, (pluginId: string): Record<string, Object> => {
        // 只告诉插件“是不是在用你的音色”，用别家的音色时不说是谁。
        const voiceId = PluginTtsBridge.selectedVoiceOf(pluginId);
        const extra: Record<string, Object> = { 'paused': paused, 'ownVoice': voiceId.length > 0 };
        if (voiceId) extra['voiceId'] = voiceId;
        return extra;
      });
  }
}
