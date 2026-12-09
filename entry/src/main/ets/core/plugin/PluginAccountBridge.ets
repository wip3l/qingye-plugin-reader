import { Context } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import {
  PluginAccountRouteTarget,
  PluginAccountSummary,
  PluginRegistry
} from '@legado/pluginengine';
import { AccountCommerceConfig } from '../../account/AccountCommerceConfig';
import { AccountSessionStore } from '../../account/AccountSessionStore';
import { HuaweiAccountService } from '../../account/HuaweiAccountService';

export interface AccountPluginEffectiveState {
  accountManagerEnabled: boolean;
}

/**
 * 账号登录扩展状态桥接（插件驱动）。
 *
 * 未安装或未启用声明 `contributes.accountManager` 的插件（如 `io.qingye.account`）时：
 * - “我的”页隐藏账号登录卡片与「我的云空间」，账号中心 / 我的云空间 / 用户名登录 / 账号安全页面均不可直接进入；
 * - 后台会话续签、账号刷新及登录/注册操作全部停用；
 * - 本机已保存的账号会话与权益快照保留在本地存储中，重新启用插件后即刻恢复。
 */
export class PluginAccountBridge {
  private static unsubscribeRegistry: (() => void) | null = null;
  private static panelCloseCallbacks: Set<() => void> = new Set();

  static computeEffectiveStates(hasActiveAccountManager: boolean): AccountPluginEffectiveState {
    return {
      accountManagerEnabled: hasActiveAccountManager
    };
  }

  static install(): void {
    if (PluginAccountBridge.unsubscribeRegistry) {
      return;
    }
    AccountSessionStore.initializeStorage();
    PluginAccountBridge.unsubscribeRegistry = PluginRegistry.getInstance().subscribe(() => {
      PluginAccountBridge.syncFromPlugins();
    });
    PluginAccountBridge.syncFromPlugins();
  }

  static syncFromPlugins(): AccountPluginEffectiveState {
    const registry = PluginRegistry.getInstance();
    const state = PluginAccountBridge.computeEffectiveStates(registry.hasActiveAccountManager());
    AppStorage.setOrCreate(AccountSessionStore.STORAGE_ACCOUNT_MANAGER_ENABLED, state.accountManagerEnabled);
    AccountSessionStore.refreshEffectiveStorage();
    return state;
  }

  static isEnabled(): boolean {
    return AccountSessionStore.isAccountPluginEnabled();
  }

  static subscribePanelClose(fn: () => void): () => void {
    PluginAccountBridge.panelCloseCallbacks.add(fn);
    return () => {
      PluginAccountBridge.panelCloseCallbacks.delete(fn);
    };
  }

  private static requestClosePanels(): void {
    for (const fn of PluginAccountBridge.panelCloseCallbacks) {
      try {
        fn();
      } catch (_) {}
    }
  }

  static async getAccountSummary(context: Context): Promise<PluginAccountSummary> {
    await AccountSessionStore.load(context);
    const loggedIn = AccountSessionStore.isLoggedIn();
    const snapshot = AccountSessionStore.account();
    return {
      loggedIn,
      displayName: loggedIn ? snapshot.displayName : '',
      membershipSku: loggedIn ? AccountSessionStore.activeMembershipSku() : '',
      points: loggedIn ? snapshot.points : 0,
      serverConfigured: AccountCommerceConfig.isServerConfigured()
    };
  }

  static async openAccountRoute(target: PluginAccountRouteTarget): Promise<boolean> {
    if (!PluginAccountBridge.isEnabled()) {
      throw new Error('请先在“我的 › 插件管理”中安装并启用账号登录插件');
    }
    if (target === 'AccountCenter') {
      PluginAccountBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/AccountCenter' });
      return true;
    }
    if (target === 'AccountPasswordLogin') {
      PluginAccountBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/AccountPasswordLogin' });
      return true;
    }
    if (target === 'AccountSecurity') {
      PluginAccountBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/AccountSecurity' });
      return true;
    }
    if (target === 'CloudFiles') {
      PluginAccountBridge.requestClosePanels();
      await router.pushUrl({ url: 'pages/CloudFiles' });
      return true;
    }
    return false;
  }

  static async logout(context: Context): Promise<boolean> {
    if (!PluginAccountBridge.isEnabled()) {
      throw new Error('请先在“我的 › 插件管理”中安装并启用账号登录插件');
    }
    await HuaweiAccountService.logout(context);
    return true;
  }
}
