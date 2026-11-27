import { PluginRegistry, pluginReaderContextFields } from '@legado/pluginengine';
import { SubtitleCue } from '../subtitle/SubtitleText';

export interface PluginSubtitleRequest {
  bookUrl: string;
  bookName: string;
  author: string;
  chapterIndex: number;
  chapterTitle: string;
  mediaUrl: string;
  lang?: string;
  durationMs?: number;
}

export class PluginSubtitleBridge {
  static hasProviders(): boolean {
    return PluginRegistry.getInstance().getSubtitleProviders().length > 0;
  }

  private static matchesLang(supported: string[], requested: string): boolean {
    const req = (requested || '').trim().toLowerCase();
    if (!req || req === '*' || req === 'auto') return true;
    const reqPrimary = req.split('-')[0];
    for (const item of supported) {
      const s = item.trim().toLowerCase();
      if (s === '*' || s === 'auto' || s === req) return true;
      if (!s.startsWith('zh') && s.split('-')[0] === reqPrimary) return true;
      if (s === 'zh' && req.startsWith('zh')) return true;
    }
    return false;
  }

  static normalizeCues(rawData: unknown): SubtitleCue[] {
    let list: unknown[] = [];
    if (Array.isArray(rawData)) {
      list = rawData;
    } else if (rawData && typeof rawData === 'object') {
      const obj = rawData as Record<string, unknown>;
      if (Array.isArray(obj['cues'])) {
        list = obj['cues'] as unknown[];
      }
    }
    const out: SubtitleCue[] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const startMs = Math.max(0, Math.floor(Number(obj['startMs'])));
      const endMs = Math.floor(Number(obj['endMs']));
      const rawText = String(obj['text'] || '').trim();
      const speaker = String(obj['speaker'] || '').trim();
      if (!Number.isFinite(startMs) || !rawText) continue;
      const cue = new SubtitleCue();
      cue.startMs = startMs;
      cue.endMs = Number.isFinite(endMs) && endMs >= startMs ? endMs : startMs + 3000;
      cue.text = speaker ? `${speaker}：${rawText}` : rawText;
      out.push(cue);
      if (out.length >= 20000) break;
    }
    out.sort((a: SubtitleCue, b: SubtitleCue) => a.startMs - b.startMs);
    return out;
  }

  static async fetchCues(req: PluginSubtitleRequest): Promise<SubtitleCue[]> {
    const reg = PluginRegistry.getInstance();
    const providers = reg.getSubtitleProviders();
    if (providers.length === 0) return [];
    const requestedLang = req.lang || 'zh-CN';

    for (const bound of providers) {
      if (!PluginSubtitleBridge.matchesLang(bound.contribution.langs, requestedLang)) continue;
      try {
        const ctx = pluginReaderContextFields(bound.plugin.manifest, {
          bookUrl: req.bookUrl,
          bookName: req.bookName,
          author: req.author,
          chapterTitle: req.chapterTitle
        });
        const res = await reg.invokePlugin<unknown>(
          bound.plugin.manifest.id,
          bound.contribution.fetchHandler,
          {
            subtitleId: bound.contribution.id,
            bookUrl: ctx['bookUrl'],
            bookName: ctx['bookName'],
            author: ctx['author'],
            chapterIndex: req.chapterIndex,
            chapterTitle: ctx['chapterTitle'],
            mediaUrl: req.mediaUrl,
            lang: requestedLang,
            durationMs: req.durationMs ?? 0
          },
          { cpuTimeoutMs: 4000, wallTimeoutMs: 20000, interactive: false }
        );
        const cues = PluginSubtitleBridge.normalizeCues(res.data);
        if (cues.length > 0) return cues;
      } catch (_) {
        // 单个字幕源失败时顺延尝试下一个或回退本地 ASR
      }
    }
    return [];
  }
}
