import { TextTranslationProvider, TextTranslator } from '@legado/aiengine';
import { PluginLanguagePair, PluginRegistry } from '@legado/pluginengine';
import { AppAiHost } from '../../utils/AppAiHost';

export interface ActiveTranslationOption {
  pluginId: string;
  pluginName: string;
  from: string;
  to: string;
  label: string;
}

export class PluginTranslationBridge implements TextTranslationProvider {
  private static instance: PluginTranslationBridge | null = null;

  static install(): void {
    if (!PluginTranslationBridge.instance) {
      PluginTranslationBridge.instance = new PluginTranslationBridge();
    }
    AppAiHost.hasExternalTranslationProvider = (): boolean => PluginTranslationBridge.hasActiveTranslationPlugin();
    TextTranslator.setProvider(PluginTranslationBridge.instance);
  }

  static hasActiveTranslationPlugin(): boolean {
    return PluginRegistry.getInstance().getTranslationProviders().length > 0;
  }

  static listAvailablePairs(): ActiveTranslationOption[] {
    const out: ActiveTranslationOption[] = [];
    for (const bound of PluginRegistry.getInstance().getTranslationProviders()) {
      for (const pair of bound.contribution.languagePairs) {
        out.push({
          pluginId: bound.plugin.manifest.id,
          pluginName: bound.contribution.name || bound.plugin.manifest.name,
          from: pair.from,
          to: pair.to,
          label: pair.label || `${pair.from} → ${pair.to}（${bound.plugin.manifest.name}）`
        });
      }
    }
    return out;
  }

  static async translateLines(lines: string[], sourceLanguage: string, targetLanguage: string): Promise<string[]> {
    if (lines.length === 0) return [];
    const inst = PluginTranslationBridge.instance || new PluginTranslationBridge();
    const out: string[] = [];
    for (const line of lines) {
      const t = await inst.translate(line, sourceLanguage, targetLanguage, (): boolean => true);
      out.push(t);
    }
    return out;
  }

  supports(sourceLanguage: string, targetLanguage: string): boolean {
    const src = sourceLanguage.trim().toLowerCase();
    const tgt = targetLanguage.trim().toLowerCase();
    for (const bound of PluginRegistry.getInstance().getTranslationProviders()) {
      for (const pair of bound.contribution.languagePairs) {
        if (this.langMatches(pair.from, src) && this.langMatches(pair.to, tgt)) {
          return true;
        }
      }
    }
    return false;
  }

  async translate(
    text: string,
    sourceLanguage: string,
    targetLanguage: string,
    active: () => boolean
  ): Promise<string> {
    if (!text.trim()) return text;
    if (!active()) throw new Error('翻译已取消');

    const src = sourceLanguage.trim().toLowerCase();
    const tgt = targetLanguage.trim().toLowerCase();
    for (const bound of PluginRegistry.getInstance().getTranslationProviders()) {
      const matched = bound.contribution.languagePairs.some(
        (pair: PluginLanguagePair) => this.langMatches(pair.from, src) && this.langMatches(pair.to, tgt)
      );
      if (!matched) continue;

      const reqPayload: Record<string, Object> = {};
      reqPayload['text'] = text;
      reqPayload['lines'] = [text];
      reqPayload['sourceLanguage'] = sourceLanguage;
      reqPayload['targetLanguage'] = targetLanguage;
      reqPayload['sourceLang'] = sourceLanguage;
      reqPayload['targetLang'] = targetLanguage;
      const res = await PluginRegistry.getInstance().invokePlugin<Object | null>(
        bound.plugin.manifest.id,
        bound.contribution.handler,
        reqPayload,
        { cpuTimeoutMs: 5000, wallTimeoutMs: 45000 }
      );
      if (!active()) throw new Error('翻译已取消');
      if (typeof res.data === 'string') {
        return res.data;
      }
      if (res.data && typeof res.data === 'object') {
        const obj = res.data as Record<string, Object | null>;
        if (typeof obj['text'] === 'string') return obj['text'] as string;
        if (typeof obj['translatedText'] === 'string') return obj['translatedText'] as string;
        const linesOut = obj['lines'];
        if (Array.isArray(linesOut) && linesOut.length > 0 && typeof linesOut[0] === 'string') {
          return linesOut[0] as string;
        }
      }
      throw new Error('翻译插件未返回有效文本');
    }
    throw new Error(`未找到支持 ${sourceLanguage} → ${targetLanguage} 的已启用翻译插件`);
  }

  private langMatches(pattern: string, target: string): boolean {
    const p = pattern.trim().toLowerCase();
    if (p === '*' || p === 'auto' || p === target) return true;
    const pBase = p.split('-')[0];
    const tBase = target.split('-')[0];
    if (p === 'zh' || tBase === 'zh') {
      return p === target || (pBase === 'zh' && tBase === 'zh' && !p.includes('-') && !target.includes('-'));
    }
    return pBase === tBase;
  }
}
