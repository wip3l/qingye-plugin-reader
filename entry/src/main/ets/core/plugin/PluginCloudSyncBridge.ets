import { Context } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import {
  PluginRegistry,
  PluginSyncRouteTarget,
  PluginSyncRunResult,
  PluginSyncSummary
} from '@legado/pluginengine';
import { AccountSessionStore } from '../../account/AccountSessionStore';
import { CloudSyncCoordinator } from '../../account/CloudSyncCoordinator';
import { CloudSyncIssueStore } from '../../account/CloudSyncIssueStore';
import { CloudSyncSettingsStore } from '../../account/CloudSyncSettingsStore';

export interface CloudSyncPluginEffectiveState {
  syncManagerEnabled: boolean;
  fileSyncManagerEnabled: boolean;
}

/**
 * 官方云同步扩展状态桥接（插件驱动）。
 *
 * 未安装或未启用声明 `contributes.syncManager` 的插件（如 `io.qingye.cloudsync`）时：
 * - “我的 › 数据与存储”隐藏云同步设置与同步管理项，设置搜索隐藏云同步条目；
 * - 后台自动同步（CloudSyncCoordinator）与文件自动同步（CloudAutoSync）全部静默停用，不发起网络请求；
 * - 手动管理「我的云空间」（上传/下载/删除云端书籍、字体、主题）归属账号登录插件，不再依赖云同步插件；
 * - 本地已保存的同步配置与账号数据保持不变，重新启用插件后即刻恢复。
 */
export class PluginCloudSyncBridge {
  private static unsubscribeRegistry: (() => void) | null = null;
  private static panelCloseCallbacks: Set<() => void> = new Set();

  static computeEffectiveStates(
    hasActiveSyncManager: boolean,
    hasActiveFileSyncManager: boolean
  ): CloudSyncPluginEffectiveState {
    return {
      syncManagerEnabled: hasActiveSyncManager,
      fileSyncManagerEnabled: hasActiveSyncManager && hasActiveFileSyncManager
    };
  }

  static install(): void {
    if (PluginCloudSyncBridge.unsubscribeRegistry) {
      return;
    }
    CloudSyncSettingsStore.initializeStorage();
    PluginCloudSyncBridge.unsubscribeRegistry = PluginRegistry.getInstance().subscribe(() => {
      PluginCloudSyncBridge.syncFromPlugins();
    });
    PluginCloudSyncBridge.syncFromPlugins();
  }

  static syncFromPlugins(): CloudSyncPluginEffectiveState {
    const registry = PluginRegistry.getInstance();
    const state = PluginCloudSyncBridge.computeEffectiveStates(
      registry.hasActiveSyncManager(),
      registry.hasActiveFileSyncManager()
    );
    AppStorage.setOrCreate(CloudSyncSettingsStore.STORAGE_SYNC_MANAGER_ENABLED, state.syncManagerEnabled);
    AppStorage.setOrCreate(CloudSyncSettingsStore.STORAGE_FILE_SYNC_MANAGER_ENABLED, state.fileSyncManagerEnabled);
    if (!state.fileSyncManagerEnabled) {
      AppStorage.setOrCreate('cloudRemoteFontsRaw', '');
    }
    return state;
  }

  static isEnabled(): boolean {
    return CloudSyncSettingsStore.isSyncPluginEnabled();
  }

  static isFileSyncEnabled(): boolean {
    return CloudSyncSettingsStore.isFileSyncPluginEnabled();
  }

  static subscribePanelClose(fn: () => void): () => void {
    PluginCloudSyncBridge.panelCloseCallbacks.add(fn);
    return () => {
      PluginCloudSyncBridge.panelCloseCallbacks.delete(fn);
    };
  }

  private static requestClosePanels(): void {
    for (const fn of PluginCloudSyncBridge.panelCloseCallbacks) {
      try {
        fn();
      } catch (_) {}
    }
  }

  static async getSyncSummary(context: Context): Promise<PluginSyncSummary> {
    await AccountSessionStore.load(context);
    const loggedIn = AccountSessionStore.isLoggedIn();
    const userId = loggedIn ? AccountSessionStore.account().userId : '';
    const settings = await CloudSyncSettingsStore.load(context, userId);
    const issues = loggedIn ? await CloudSyncIssueStore.load(context, userId) : [];
    const isSuperMember = loggedIn && AccountSessionStore.activeMembershipSku() === 'SUPER_LIFETIME';
    const statusText = CloudSyncSettingsStore.statusSummary(
      loggedIn,
      settings.enabled,
      settings.status,
      settings.pendingCount,
      settings.lastSuccessAt
    );
    return {
      loggedIn,
      enabled: settings.enabled,
      fileSyncEnabled: PluginCloudSyncBridge.isFileSyncEnabled(),
      isSuperMember,
      status: settings.status,
      statusText,
      lastSuccessAt: settings.lastSuccessAt,
      pendingCount: settings.pendingCount,
      issueCount: issues.length,
      autoSyncEnabled: settings.autoSyncEnabled,
      wifiOnly: settings.wifiOnly,
      foregroundSyncEnabled: settings.foregroundSyncEnabled
    };
  }

  static async openSyncRoute(target: PluginSyncRouteTarget): Promise<boolean> {
    if (target === 'AccountCenter') {
      if (!AccountSessionStore.isAccountPluginEnabled()) {
        throw new Error('请先在“我的 › 插件管理”中安装并启用账号登录插件');
      }
      PluginCloudSyncBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/AccountCenter' });
      return true;
    }
    if (!PluginCloudSyncBridge.isEnabled()) {
      throw new Error('请先在“我的 › 插件管理”中启用官方云同步插件');
    }
    if (target === 'CloudFiles') {
      if (!AccountSessionStore.isAccountPluginEnabled()) {
        throw new Error('请先在“我的 › 插件管理”中安装并启用账号登录插件');
      }
      PluginCloudSyncBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/CloudFiles' });
      return true;
    }
    if (target === 'DataSync') {
      PluginCloudSyncBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/DataSync' });
      return true;
    }
    if (target === 'SyncDevices') {
      PluginCloudSyncBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/SyncDevices' });
      return true;
    }
    if (target === 'SyncIssues') {
      PluginCloudSyncBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/SyncIssues' });
      return true;
    }
    if (target === 'SyncSettingsHistory') {
      PluginCloudSyncBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/SyncSettingsHistory' });
      return true;
    }
    return false;
  }

  static async triggerSyncNow(context: Context): Promise<PluginSyncRunResult> {
    if (!PluginCloudSyncBridge.isEnabled()) {
      throw new Error('请先在“我的 › 插件管理”中启用官方云同步插件');
    }
    const res = await CloudSyncCoordinator.syncNow(context, 'cloud');
    return {
      uploaded: res.uploaded,
      downloaded: res.downloaded,
      conflicts: res.conflicts,
      skipped: res.skipped,
      warning: res.warning
    };
  }
}
