import { Context } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import fs from '@ohos.file.fs';
import {
  classifyPluginInstallError,
  InstalledPluginRecord,
  MAX_PLUGIN_INSTALL_PACKAGE_BYTES,
  PluginInstallPreview,
  PluginInstallRequest,
  PluginInstallResult,
  PluginManagerRouteOptions,
  PluginManagerRouteTarget,
  PluginRegistry,
  PluginSummary,
  PluginSummaryItem
} from '@legado/pluginengine';

export type PluginManagerPanelPoster = (pluginId: string, data: Object | null) => void;

export interface PendingPluginApiInstall {
  token: number;
  kind: 'preview' | 'url';
  callerPluginId: string;
  callerPluginName: string;
  sourceLabel: string;
  preview?: PluginInstallPreview;
  installUrl?: string;
}

interface PluginRegistryChangedEvent {
  type: string;
  summary: PluginSummary;
}

/**
 * 插件管理页受控桥接（plugin.manage）：
 * - 向已授权插件提供脱敏插件列表摘要；
 * - 受控路由到插件管理、安装预览、单个插件设置与调试台；
 * - 处理 plugin.install() 预检（含禁止自我升级、URL 域名白名单与 DNS 防护、64 MiB 配额）并在
 *   PluginManager 弹出权限审核预览 Sheet，等待用户确认/取消后回传结构化结果。
 */
export class PluginManagerBridge {
  static readonly PENDING_NONCE_KEY: string = 'pendingPluginApiInstallNonce';

  private static unsubscribeRegistry: (() => void) | null = null;
  private static panelCloseCallbacks: Set<() => void> = new Set();
  private static postPanelMessage: PluginManagerPanelPoster | null = null;
  private static nextToken: number = 1;
  private static pendingInstall: PendingPluginApiInstall | null = null;
  private static activeResolvers: Map<number, (result: PluginInstallResult) => void> = new Map();

  static install(postPanelMessage: PluginManagerPanelPoster): void {
    PluginManagerBridge.postPanelMessage = postPanelMessage;
    AppStorage.setOrCreate(PluginManagerBridge.PENDING_NONCE_KEY, 0);
    if (PluginManagerBridge.unsubscribeRegistry) return;
    PluginManagerBridge.unsubscribeRegistry = PluginRegistry.getInstance().subscribe((): void => {
      PluginManagerBridge.broadcastSummaryChange();
    });
  }

  static subscribePanelClose(fn: () => void): () => void {
    PluginManagerBridge.panelCloseCallbacks.add(fn);
    return (): void => {
      PluginManagerBridge.panelCloseCallbacks.delete(fn);
    };
  }

  private static requestClosePanels(): void {
    for (const fn of PluginManagerBridge.panelCloseCallbacks) {
      try {
        fn();
      } catch (_) {}
    }
  }

  private static bumpPendingNonce(): void {
    const cur = AppStorage.get<number>(PluginManagerBridge.PENDING_NONCE_KEY) || 0;
    AppStorage.setOrCreate(PluginManagerBridge.PENDING_NONCE_KEY, cur + 1);
  }

  private static broadcastSummaryChange(): void {
    const poster = PluginManagerBridge.postPanelMessage;
    if (!poster) return;
    const records = PluginRegistry.getInstance().listAll();
    const summary = PluginManagerBridge.buildSummaryFromRecords(records);
    const evt: PluginRegistryChangedEvent = { type: 'plugin.registry.changed', summary: summary };
    for (const rec of records) {
      if (rec.enabled && rec.manifest.permissions.includes('plugin.manage')) {
        try {
          poster(rec.manifest.id, evt);
        } catch (_) {}
      }
    }
  }

  static buildSummaryFromRecords(records: InstalledPluginRecord[]): PluginSummary {
    let enabledPlugins = 0;
    const items: PluginSummaryItem[] = [];
    for (const rec of records) {
      if (rec.enabled) enabledPlugins++;
      const item: PluginSummaryItem = {
        id: rec.manifest.id,
        name: rec.manifest.name,
        version: rec.manifest.version,
        author: rec.manifest.author,
        enabled: rec.enabled,
        signed: Boolean(rec.signer),
        signerFingerprint: rec.signer || '',
        runtime: rec.manifest.runtime,
        installedAt: rec.installedAt,
        updatedAt: rec.updatedAt
      };
      items.push(item);
    }
    return {
      totalPlugins: items.length,
      enabledPlugins: enabledPlugins,
      disabledPlugins: items.length - enabledPlugins,
      plugins: items
    };
  }

  static async getSummary(): Promise<PluginSummary> {
    const registry = PluginRegistry.getInstance();
    await registry.ensureInitialized();
    return PluginManagerBridge.buildSummaryFromRecords(registry.listAll());
  }

  static formatSourceAttribution(callerPluginName: string, sourceLabel: string): string {
    const name = callerPluginName || '未知插件';
    const label = (sourceLabel || '').trim();
    if (label && label !== name) {
      return `由插件「${name}」发起（来源标注：${label}）`;
    }
    return `由插件「${name}」发起`;
  }

  static async openRoute(
    callerPluginId: string,
    callerPluginName: string,
    target: PluginManagerRouteTarget,
    options?: PluginManagerRouteOptions
  ): Promise<boolean> {
    const registry = PluginRegistry.getInstance();
    await registry.ensureInitialized();
    if (target === 'PluginManager') {
      PluginManagerBridge.requestClosePanels();
      const params: Record<string, string> = {};
      if (options && options.category) {
        params['category'] = options.category;
      }
      await router.pushUrl({ url: 'pages/PluginManager', params: params });
      return true;
    }
    if (target === 'PluginSettings') {
      const targetId = options && options.pluginId ? options.pluginId.trim() : '';
      if (!targetId || !registry.getPlugin(targetId)) {
        return false;
      }
      PluginManagerBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/PluginSettings', params: { pluginId: targetId } });
      return true;
    }
    if (target === 'PluginDebug') {
      PluginManagerBridge.requestClosePanels();
      const params: Record<string, string> = {};
      if (options && options.pluginId) {
        params['pluginId'] = options.pluginId;
      }
      await router.pushUrl({ url: 'pages/PluginDebug', params: params });
      return true;
    }
    if (target === 'PluginInstall') {
      PluginManagerBridge.requestClosePanels();
      const installUrl = options && options.installUrl ? options.installUrl.trim() : '';
      if (installUrl) {
        PluginManagerBridge.discardPendingQueueIfAny();
        const token = PluginManagerBridge.nextToken++;
        PluginManagerBridge.pendingInstall = {
          token: token,
          kind: 'url',
          callerPluginId: callerPluginId,
          callerPluginName: callerPluginName,
          sourceLabel: options && options.sourceLabel ? options.sourceLabel : '',
          installUrl: installUrl
        };
        PluginManagerBridge.bumpPendingNonce();
        await router.pushUrl({ url: 'pages/PluginManager' });
        return true;
      }
      await router.pushUrl({ url: 'pages/PluginManager', params: { openUrlImport: 'true' } });
      return true;
    }
    return false;
  }

  static async requestInstall(context: Context, req: PluginInstallRequest): Promise<PluginInstallResult> {
    if (PluginManagerBridge.pendingInstall !== null || PluginManagerBridge.activeResolvers.size > 0) {
      return {
        status: 'rejected',
        code: 'busy',
        message: '已有正在进行的插件安装预览，请先完成当前确认'
      };
    }

    const tempZip = `${context.cacheDir}/plugin_api_install_${Date.now()}_${Math.floor(Math.random() * 10000)}.zip`;
    let preview: PluginInstallPreview | null = null;
    try {
      if (!fs.accessSync(context.cacheDir)) {
        fs.mkdirSync(context.cacheDir, true);
      }
      if (req.kind === 'url') {
        const bytes = await PluginRegistry.getInstance().fetchPluginPackageBytes(req.callerPluginId, req.url || '', 25000);
        await PluginManagerBridge.writeTempBytes(tempZip, bytes);
      } else if (req.kind === 'bytes') {
        const bytes = req.bytes || new Uint8Array(0);
        if (bytes.byteLength === 0) {
          throw new Error('安装包字节为空');
        }
        if (bytes.byteLength > MAX_PLUGIN_INSTALL_PACKAGE_BYTES) {
          throw new Error('插件包大小超过 64 MiB 上限');
        }
        await PluginManagerBridge.writeTempBytes(tempZip, bytes);
      } else {
        const srcPath = req.sourceAbsPath || '';
        if (!srcPath || !fs.accessSync(srcPath)) {
          throw new Error('指定的 data/ 安装包文件不存在');
        }
        const stat = await fs.stat(srcPath);
        if (!stat.isFile() || stat.size <= 0) {
          throw new Error('指定的安装包文件无效');
        }
        if (stat.size > MAX_PLUGIN_INSTALL_PACKAGE_BYTES) {
          throw new Error('插件包大小超过 64 MiB 上限');
        }
        await fs.copyFile(srcPath, tempZip);
      }

      preview = await PluginRegistry.getInstance().prepareInstall(tempZip);
      if (preview.manifest.id === req.callerPluginId) {
        const discarded = preview;
        preview = null;
        await PluginRegistry.getInstance().discardInstall(discarded).catch((): void => {});
        return {
          status: 'rejected',
          pluginId: discarded.manifest.id,
          name: discarded.manifest.name,
          version: discarded.manifest.version,
          code: 'self_upgrade_forbidden',
          message: '插件禁止通过 API 升级自身，请在插件管理中手动更新'
        };
      }
    } catch (err) {
      if (preview) {
        await PluginRegistry.getInstance().discardInstall(preview).catch((): void => {});
      }
      return {
        status: 'rejected',
        code: classifyPluginInstallError(err),
        message: err instanceof Error ? err.message : String(err)
      };
    } finally {
      try {
        if (fs.accessSync(tempZip)) fs.unlinkSync(tempZip);
      } catch (_) {}
    }

    const readyPreview = preview;
    const token = PluginManagerBridge.nextToken++;
    return await new Promise<PluginInstallResult>((resolve: (result: PluginInstallResult) => void): void => {
      PluginManagerBridge.activeResolvers.set(token, resolve);
      PluginManagerBridge.pendingInstall = {
        token: token,
        kind: 'preview',
        callerPluginId: req.callerPluginId,
        callerPluginName: req.callerPluginName,
        sourceLabel: req.sourceLabel || '',
        preview: readyPreview
      };
      PluginManagerBridge.requestClosePanels();
      PluginManagerBridge.bumpPendingNonce();
      router.pushUrl({ url: 'pages/PluginManager' }).catch((err: Object): void => {
        if (PluginManagerBridge.pendingInstall && PluginManagerBridge.pendingInstall.token === token) {
          PluginManagerBridge.pendingInstall = null;
        }
        PluginRegistry.getInstance().discardInstall(readyPreview).catch((): void => {});
        PluginManagerBridge.resolvePendingInstall(token, {
          status: 'rejected',
          code: 'invalid_package',
          message: err instanceof Error ? err.message : '打开插件管理页失败'
        });
      });
    });
  }

  static takePendingInstall(): PendingPluginApiInstall | null {
    const item = PluginManagerBridge.pendingInstall;
    PluginManagerBridge.pendingInstall = null;
    return item;
  }

  static resolvePendingInstall(token: number, result: PluginInstallResult): void {
    if (token <= 0) return;
    const resolver = PluginManagerBridge.activeResolvers.get(token);
    if (!resolver) return;
    PluginManagerBridge.activeResolvers.delete(token);
    resolver(result);
  }

  private static discardPendingQueueIfAny(): void {
    const prev = PluginManagerBridge.pendingInstall;
    PluginManagerBridge.pendingInstall = null;
    if (!prev) return;
    if (prev.preview) {
      PluginRegistry.getInstance().discardInstall(prev.preview).catch((): void => {});
    }
    PluginManagerBridge.resolvePendingInstall(prev.token, {
      status: 'cancelled',
      message: '已被新的插件安装请求替代'
    });
  }

  private static async writeTempBytes(destPath: string, bytes: Uint8Array): Promise<void> {
    const fd = await fs.open(destPath, fs.OpenMode.CREATE | fs.OpenMode.TRUNC | fs.OpenMode.WRITE_ONLY);
    try {
      const ab: ArrayBuffer = (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength)
        ? bytes.buffer as ArrayBuffer
        : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      await fs.write(fd.fd, ab);
    } finally {
      await fs.close(fd);
    }
  }
}
