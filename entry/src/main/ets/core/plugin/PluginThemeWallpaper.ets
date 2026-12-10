import { Context } from '@kit.AbilityKit';
import fs from '@ohos.file.fs';
import { fileUri } from '../../platform/FileUri';
import { ThemeRuntime } from '../../theme/ThemeRuntime';
import { AnimatedImagePolicy } from '../../utils/AnimatedImagePolicy';

const MAX_WALLPAPER_BYTES: number = 16 * 1024 * 1024;

/**
 * 插件面板可用的主题壁纸（--qy-wallpaper-url）：与书架、透明插件页签垫的是同一张首页主题背景图。
 * 纯色背景（homeBackdropFill）、用户关了首页背景、主题没有背景图时没有壁纸；书架里另设的自定义背景只属于书架，不给插件。
 */
export class PluginThemeWallpaper {
  static shelfLayout(): string {
    return AppStorage.get<string>('bookshelfLayoutMode') || 'companion';
  }

  static current(darkMode: boolean): ResourceStr | null {
    const layout = PluginThemeWallpaper.shelfLayout();
    if (ThemeRuntime.homeBackdropFill(darkMode, layout)) return null;
    return ThemeRuntime.homeBackdrop(darkMode, layout);
  }

  static has(darkMode: boolean): boolean {
    return PluginThemeWallpaper.current(darkMode) !== null;
  }

  /** 换主题、深浅色、书架布局或动图开关后都会变，用作地址里的缓存版本。 */
  static version(darkMode: boolean): string {
    const themeRev = AppStorage.get<number>(ThemeRuntime.KEY_THEME_REVISION) || 0;
    const animRev = AppStorage.get<number>(AnimatedImagePolicy.KEY_REVISION) || 0;
    return `${themeRev}.${animRev}.${darkMode ? 'd' : 'l'}.${PluginThemeWallpaper.shelfLayout()}`;
  }

  /** 当前壁纸的原始字节；没有壁纸或读取失败时为 null。内置主题读应用资源，主题包读包内文件。 */
  static async loadBytes(context: Context, darkMode: boolean): Promise<Uint8Array | null> {
    const src = PluginThemeWallpaper.current(darkMode);
    if (src === null) return null;
    if (typeof src === 'string') {
      // 动图开关关着时 AnimatedImagePolicy 换成第一帧静图，和宿主自己显示的一致。
      const path = PluginThemeWallpaper.localPath(AnimatedImagePolicy.display(context, src));
      return path ? await PluginThemeWallpaper.readFile(path) : null;
    }
    try {
      const bytes = await context.resourceManager.getMediaContent(src as Resource);
      return bytes && bytes.byteLength > 0 && bytes.byteLength <= MAX_WALLPAPER_BYTES ? bytes : null;
    } catch (_) {
      return null;
    }
  }

  private static localPath(src: string): string {
    if (!src) return '';
    if (src.startsWith('/')) return src;
    if (!src.startsWith('file://')) return '';
    try {
      return new fileUri.FileUri(src).path;
    } catch (_) {
      return '';
    }
  }

  private static async readFile(path: string): Promise<Uint8Array | null> {
    let file: fs.File | null = null;
    try {
      const stat = await fs.stat(path);
      if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_WALLPAPER_BYTES) return null;
      file = await fs.open(path, fs.OpenMode.READ_ONLY);
      const buf = new ArrayBuffer(stat.size);
      const read = await fs.read(file.fd, buf);
      return new Uint8Array(buf, 0, read);
    } catch (_) {
      return null;
    } finally {
      if (file) {
        try {
          await fs.close(file);
        } catch (_) {}
      }
    }
  }
}
