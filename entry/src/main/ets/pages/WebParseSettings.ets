import { router } from '@kit.ArkUI';
import { syncSystemBars } from '../utils/SystemBars';
import { ThemeRuntime } from '../theme/ThemeRuntime';
import { PageScaffold } from '../components/common/PageScaffold';
import { SettingNavRow } from '../components/common/SettingRow';
import { AppSpacing } from '../theme/AppSpacing';

/**
 * 历史路由兼容页：在线阅读与书源管理已迁移至模块化插件（.qyplugin）。
 * 主界面不再提供手动开关，若旧外部深链进入此页则引导前往「插件管理」。
 */
@Entry
@Component
struct WebParseSettingsPage {
  @StorageLink('appDarkMode') appDarkMode: boolean = false;
  @StorageLink('themeRevision') themeRevision: number = 0;

  aboutToAppear(): void {
    this.syncBars();
  }

  onPageShow(): void {
    this.syncBars();
  }

  build() {
    Stack() {
      PageScaffold({ title: '在线扩展说明', content: () => {
        this.pageContent()
      } })
    }
    .width('100%')
    .height('100%')
    .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
  }

  @Builder
  pageContent() {
    Column() {
      SettingNavRow({
        title: '前往插件管理',
        description: '在线阅读与书源管理能力由外部 .qyplugin 扩展插件按需提供，可在插件管理中导入、启用或停用',
        onTap: () => {
          router.replaceUrl({ url: 'pages/PluginManager' });
        }
      })
      SettingNavRow({
        title: '使用须知',
        description: '查看在线内容扩展使用须知',
        showDivider: false,
        onTap: () => {
          router.pushUrl({ url: 'pages/WebParseNotice', params: { mode: 'view' } });
        }
      })
    }
    .width('calc(100% - 24vp)')
    .margin({ left: AppSpacing.LG, right: AppSpacing.LG, top: AppSpacing.LG })
    .borderRadius(ThemeRuntime.cardRadius())
    .clip(true)
    .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
  }

  syncBars(): void {
    syncSystemBars(getContext(this), this.appDarkMode, ThemeRuntime.pageColor(this.appDarkMode));
  }
}
