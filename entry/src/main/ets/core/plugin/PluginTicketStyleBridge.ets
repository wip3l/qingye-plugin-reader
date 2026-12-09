import fs from '@ohos.file.fs';
import { util } from '@kit.ArkTS';
import { UIContext } from '@kit.ArkUI';
import {
  buildPluginTicketStyleId,
  InstalledPluginRecord,
  isPluginTicketStyleId,
  parsePluginTicketStyleId,
  PluginRegistry,
  PluginSettingValue,
  PluginTicketStyleContribution
} from '@legado/pluginengine';
import { fileUri } from '../../platform/FileUri';
import { TicketAlbumStore } from '../../utils/TicketAlbumStore';
import { TicketShapeSpec } from '../ticket/ReadingTicket';
import {
  normalizeTemplateAssetPath,
  parseTicketTemplateDoc,
  TicketTemplateDoc,
  TicketTemplateShapeRules
} from '../ticket/TicketStyleTemplate';

export class TicketStyleOption {
  id: string = '';
  name: string = '';
  isPlugin: boolean = false;
  pluginId: string = '';
  styleId: string = '';

  constructor(id: string, name: string, isPlugin: boolean = false, pluginId: string = '', styleId: string = '') {
    this.id = id;
    this.name = name;
    this.isPlugin = isPlugin;
    this.pluginId = pluginId;
    this.styleId = styleId;
  }
}

export class ResolvedPluginTicketStyle {
  fullId: string = '';
  pluginId: string = '';
  styleId: string = '';
  name: string = '';
  installDir: string = '';
  aspectRatio: number = 1.65;
  coverWidth: number = 100;
  frontDoc: TicketTemplateDoc = new TicketTemplateDoc();
  backDoc: TicketTemplateDoc | null = null;
  settings: Record<string, PluginSettingValue> = {};
  fontMap: Map<string, string> = new Map();
  fontFiles: Map<string, string> = new Map();
  revisionKey: string = '';
}

export class PluginTicketStyleBridge {
  private static unsubscribeRegistry: (() => void) | null = null;
  private static cacheRevision: number = -1;
  private static cache: Map<string, ResolvedPluginTicketStyle | null> = new Map();
  private static registeredFonts: Set<string> = new Set();

  static install(): void {
    TicketAlbumStore.setStyleNameResolver((style: string): string => PluginTicketStyleBridge.styleNameOf(style));
    if (PluginTicketStyleBridge.unsubscribeRegistry) return;
    PluginTicketStyleBridge.unsubscribeRegistry = PluginRegistry.getInstance().subscribe((rev: number) => {
      if (rev !== PluginTicketStyleBridge.cacheRevision) {
        PluginTicketStyleBridge.cache.clear();
        PluginTicketStyleBridge.cacheRevision = rev;
      }
    });
  }

  static listStyleOptions(): TicketStyleOption[] {
    const out: TicketStyleOption[] = [];
    for (let i = 0; i < TicketAlbumStore.STYLES.length; i++) {
      out.push(new TicketStyleOption(TicketAlbumStore.STYLES[i], TicketAlbumStore.STYLE_NAMES[i], false));
    }
    const contributed = PluginRegistry.getInstance().getTicketStyles();
    for (const item of contributed) {
      const fullId = buildPluginTicketStyleId(item.plugin.manifest.id, item.contribution.id);
      out.push(new TicketStyleOption(fullId, item.contribution.name, true, item.plugin.manifest.id,
        item.contribution.id));
    }
    return out;
  }

  static isAvailableStyle(style: string): boolean {
    if (TicketAlbumStore.STYLES.includes(style)) return true;
    if (!isPluginTicketStyleId(style)) return false;
    return PluginTicketStyleBridge.getResolvedStyle(style) !== null;
  }

  static resolveActiveStyle(style: string): string {
    if (PluginTicketStyleBridge.isAvailableStyle(style)) return style;
    return TicketAlbumStore.STYLE_PAPER;
  }

  static styleNameOf(style: string): string {
    const builtInIndex = TicketAlbumStore.STYLES.indexOf(style);
    if (builtInIndex >= 0) return TicketAlbumStore.STYLE_NAMES[builtInIndex];
    const resolved = PluginTicketStyleBridge.getResolvedStyle(style);
    if (resolved) return resolved.name;
    return TicketAlbumStore.STYLE_NAMES[0];
  }

  static aspectOf(style: string): number | null {
    const resolved = PluginTicketStyleBridge.getResolvedStyle(style);
    return resolved ? resolved.aspectRatio : null;
  }

  static coverWidthOf(style: string): number | null {
    const resolved = PluginTicketStyleBridge.getResolvedStyle(style);
    return resolved ? resolved.coverWidth : null;
  }

  static shapeSpecOf(style: string, width: number, height: number): TicketShapeSpec | null {
    const resolved = PluginTicketStyleBridge.getResolvedStyle(style);
    if (!resolved) return null;
    return TicketTemplateShapeRules.toShapeSpec(resolved.frontDoc.shape, width, height);
  }

  static getResolvedStyle(fullId: string): ResolvedPluginTicketStyle | null {
    const parsed = parsePluginTicketStyleId(fullId);
    if (!parsed) return null;
    const reg = PluginRegistry.getInstance();
    const rev = reg.getRevision();
    if (rev !== PluginTicketStyleBridge.cacheRevision) {
      PluginTicketStyleBridge.cache.clear();
      PluginTicketStyleBridge.cacheRevision = rev;
    }
    if (PluginTicketStyleBridge.cache.has(fullId)) {
      return PluginTicketStyleBridge.cache.get(fullId) || null;
    }
    const found = reg.getTicketStyles().find((item) =>
      item.plugin.manifest.id === parsed.pluginId && item.contribution.id === parsed.styleId);
    if (!found) {
      PluginTicketStyleBridge.cache.set(fullId, null);
      return null;
    }
    const loaded = PluginTicketStyleBridge.loadStyleFromDisk(fullId, found.plugin, found.contribution);
    PluginTicketStyleBridge.cache.set(fullId, loaded);
    return loaded;
  }

  static resolveAssetUri(installDir: string, relPath: string): string {
    if (!installDir || !relPath) return '';
    try {
      const safe = normalizeTemplateAssetPath(relPath);
      const abs = `${installDir}/${safe}`;
      if (!fs.accessSync(abs)) return '';
      return fileUri.getUriFromPath(abs);
    } catch (_) {
      return '';
    }
  }

  static ensureFontsRegistered(uiContext: UIContext, style: ResolvedPluginTicketStyle): void {
    style.fontFiles.forEach((absPath: string, familyName: string): void => {
      const regKey = `${familyName}@${absPath}`;
      if (PluginTicketStyleBridge.registeredFonts.has(regKey)) return;
      PluginTicketStyleBridge.registeredFonts.add(regKey);
      try {
        if (!fs.accessSync(absPath)) return;
        uiContext.getFont().registerFont({
          familyName: familyName,
          familySrc: fileUri.getUriFromPath(absPath)
        });
      } catch (e) {
        console.warn('[PluginTicketStyle] 注册票面字体失败:', familyName, e instanceof Error ? e.message : String(e));
      }
    });
  }

  private static readTextSync(absPath: string): string {
    const stat = fs.statSync(absPath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > 1024 * 1024) {
      throw new Error(`模板文件大小异常: ${absPath}`);
    }
    const fd = fs.openSync(absPath, fs.OpenMode.READ_ONLY);
    try {
      const buf = new ArrayBuffer(stat.size);
      fs.readSync(fd.fd, buf);
      return util.TextDecoder.create('utf-8').decodeToString(new Uint8Array(buf));
    } finally {
      fs.closeSync(fd);
    }
  }

  private static loadStyleFromDisk(
    fullId: string,
    plugin: InstalledPluginRecord,
    contribution: PluginTicketStyleContribution
  ): ResolvedPluginTicketStyle | null {
    try {
      const frontRaw = PluginTicketStyleBridge.readTextSync(`${plugin.installDir}/${contribution.template}`);
      const frontDoc = parseTicketTemplateDoc(frontRaw);
      let backDoc: TicketTemplateDoc | null = null;
      if (contribution.backTemplate) {
        const backRaw = PluginTicketStyleBridge.readTextSync(`${plugin.installDir}/${contribution.backTemplate}`);
        backDoc = parseTicketTemplateDoc(backRaw);
      }
      const resolved = new ResolvedPluginTicketStyle();
      resolved.fullId = fullId;
      resolved.pluginId = plugin.manifest.id;
      resolved.styleId = contribution.id;
      resolved.name = contribution.name;
      resolved.installDir = plugin.installDir;
      resolved.aspectRatio = contribution.aspectRatio ?? 1.65;
      resolved.coverWidth = contribution.coverWidth ?? 100;
      resolved.frontDoc = frontDoc;
      resolved.backDoc = backDoc;
      resolved.settings = PluginRegistry.getInstance().getSettings(plugin.manifest.id);
      resolved.revisionKey = `${plugin.manifest.id}@${plugin.manifest.version}:${plugin.updatedAt}:${JSON.stringify(resolved.settings)}`;
      if (contribution.fonts) {
        for (const font of contribution.fonts) {
          const safeSrc = normalizeTemplateAssetPath(font.src);
          const uniqueFamily = `qy_pf_${plugin.manifest.id.replace(/[^a-zA-Z0-9]/g, '_')}_${font.family.replace(/[^a-zA-Z0-9]/g, '_')}`;
          resolved.fontMap.set(font.family, uniqueFamily);
          resolved.fontFiles.set(uniqueFamily, `${plugin.installDir}/${safeSrc}`);
        }
      }
      return resolved;
    } catch (e) {
      console.warn('[PluginTicketStyle] 加载票面模板失败:', fullId, e instanceof Error ? e.message : String(e));
      return null;
    }
  }
}
