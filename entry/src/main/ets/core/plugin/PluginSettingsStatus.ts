import { PluginManifest, PluginRegistry } from '@legado/pluginengine';

/** 设置页顶部的一行只读状态。 */
export interface PluginSettingsStatusLine {
  label: string;
  value: string;
  tone: 'normal' | 'ok' | 'warn';
}

/** 某个动作此刻的样子；description 为空时用清单里的说明。 */
export interface PluginSettingsActionState {
  description: string;
  enabled: boolean;
  visible: boolean;
}

/** 插件设置页的动态状态：“已启用 4 个来源”“已登录”之类，由插件的 settingsStatusHandler 给，宿主画。 */
export class PluginSettingsStatus {
  private static readonly MAX_LINES: number = 6;

  lines: PluginSettingsStatusLine[] = [];
  private actions: Map<string, PluginSettingsActionState> = new Map<string, PluginSettingsActionState>();

  action(id: string): PluginSettingsActionState {
    return this.actions.get(id) || { description: '', enabled: true, visible: true };
  }

  /** 没声明或没返回对象时为 null。只读状态不该弹窗，按后台调用处理。 */
  static async load(manifest: PluginManifest, reason: 'open' | 'save' | 'action'): Promise<PluginSettingsStatus | null> {
    const handler = manifest.settingsStatusHandler;
    if (!handler) return null;
    const result = await PluginRegistry.getInstance().invokePlugin<unknown>(manifest.id, handler, { reason },
      { cpuTimeoutMs: 1000, wallTimeoutMs: 15000, interactive: false });
    return PluginSettingsStatus.parse(result.data);
  }

  static parse(raw: unknown): PluginSettingsStatus | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const record = raw as Record<string, unknown>;
    const status = new PluginSettingsStatus();
    const lines = record['lines'];
    for (const item of (Array.isArray(lines) ? lines : []) as unknown[]) {
      if (status.lines.length >= PluginSettingsStatus.MAX_LINES) break;
      if (!item || typeof item !== 'object') continue;
      const line = item as Record<string, unknown>;
      const label = PluginSettingsStatus.text(line['label'], 16);
      const value = PluginSettingsStatus.text(line['value'], 60);
      const tone = line['tone'];
      if (label && value) status.lines.push({ label, value, tone: tone === 'ok' || tone === 'warn' ? tone : 'normal' });
    }
    const actions = record['actions'];
    if (actions && typeof actions === 'object' && !Array.isArray(actions)) {
      for (const id of Object.keys(actions)) {
        const item = (actions as Record<string, unknown>)[id];
        if (!item || typeof item !== 'object') continue;
        const state = item as Record<string, unknown>;
        status.actions.set(id, {
          description: PluginSettingsStatus.text(state['description'], 160),
          enabled: state['enabled'] !== false,
          visible: state['visible'] !== false
        });
      }
    }
    return status;
  }

  private static text(raw: unknown, limit: number): string {
    const value = typeof raw === 'number' ? `${raw}` : raw;
    return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : '';
  }
}
