import { router } from '@kit.ArkUI';
import { PageScaffold } from '../components/common/PageScaffold';
import {
  PluginCatalogBridge,
  PluginCatalogItem
} from '../core/plugin/PluginCatalogBridge';
import { AppFontSize } from '../theme/AppFontSize';
import { AppSpacing } from '../theme/AppSpacing';
import { ThemeRuntime } from '../theme/ThemeRuntime';
import { HdsFeedback } from '../utils/HdsFeedback';
import { syncSystemBars } from '../utils/SystemBars';

@Entry
@Component
struct PluginCatalogBrowsePage {
  @StorageLink('appDarkMode') appDarkMode: boolean = false;
  @StorageLink('themeRevision') themeRevision: number = 0;

  @State pluginId: string = '';
  @State connectorId: string = '';
  @State pageTitle: string = '扩展书库';
  @State pathStack: string[] = [''];
  @State items: PluginCatalogItem[] = [];
  @State keyword: string = '';
  @State loading: boolean = false;
  @State downloadingId: string = '';
  @State errorMessage: string = '';

  aboutToAppear(): void {
    this.syncBars();
    const params = router.getParams() as Record<string, Object> | undefined;
    this.pluginId = String(params?.['pluginId'] || '');
    this.connectorId = String(params?.['connectorId'] || '');
    this.pageTitle = String(params?.['title'] || '扩展书库');
    this.loadFolder('');
  }

  onPageShow(): void {
    this.syncBars();
  }

  private syncBars(): void {
    syncSystemBars(getContext(this), this.appDarkMode, ThemeRuntime.pageColor(this.appDarkMode));
  }

  private currentPath(): string {
    return this.pathStack[this.pathStack.length - 1] || '';
  }

  private async loadFolder(remotePath: string): Promise<void> {
    this.loading = true;
    this.errorMessage = '';
    try {
      const page = await PluginCatalogBridge.browse(this.pluginId, this.connectorId, remotePath);
      if (page.title) this.pageTitle = page.title;
      this.items = page.items;
    } catch (e) {
      this.errorMessage = e instanceof Error ? e.message : '加载目录失败';
    } finally {
      this.loading = false;
    }
  }

  private async runSearch(): Promise<void> {
    const kw = this.keyword.trim();
    if (!kw) {
      this.loadFolder(this.currentPath());
      return;
    }
    this.loading = true;
    this.errorMessage = '';
    try {
      this.items = await PluginCatalogBridge.search(this.pluginId, this.connectorId, kw, this.currentPath());
    } catch (e) {
      this.errorMessage = e instanceof Error ? e.message : '搜索失败';
    } finally {
      this.loading = false;
    }
  }

  private async handleItemClick(item: PluginCatalogItem): Promise<void> {
    if (item.kind === 'folder') {
      this.pathStack = [...this.pathStack, item.path];
      this.loadFolder(item.path);
      return;
    }
    if (this.downloadingId) return;
    this.downloadingId = item.id || item.path;
    try {
      await PluginCatalogBridge.downloadAndImport(getContext(this), this.pluginId, this.connectorId, item);
      AppStorage.setOrCreate('shelfUpdateTime', Date.now());
      HdsFeedback.showToast(`已导入书架：${item.title}`);
    } catch (e) {
      HdsFeedback.showToast(e instanceof Error ? e.message : '下载导入失败');
    } finally {
      this.downloadingId = '';
    }
  }

  @Builder
  headerActions() {
    Row({ space: AppSpacing.SM }) {
      if (this.pathStack.length > 1) {
        Button('上一级')
          .height(30)
          .fontSize(AppFontSize.CAPTION)
          .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
          .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
          .onClick(() => {
            const next = this.pathStack.slice(0, this.pathStack.length - 1);
            this.pathStack = next;
            this.loadFolder(this.currentPath());
          })
      }
      Button('配置')
        .height(30)
        .fontSize(AppFontSize.CAPTION)
        .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
        .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
        .onClick(() => {
          router.pushUrl({ url: 'pages/PluginSettings', params: { pluginId: this.pluginId } });
        })
    }
  }

  @Builder
  pageContent() {
    Column({ space: AppSpacing.MD }) {
      Row({ space: AppSpacing.SM }) {
        TextInput({ placeholder: '在此书库中搜索…', text: this.keyword })
          .height(38)
          .layoutWeight(1)
          .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
          .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
          .onChange((v: string) => {
            this.keyword = v;
          })
        Button('搜索')
          .height(38)
          .fontColor(ThemeRuntime.onFillColor(ThemeRuntime.accentColor(this.appDarkMode)))
          .backgroundColor(ThemeRuntime.accentColor(this.appDarkMode))
          .onClick(() => {
            this.runSearch();
          })
      }
      .width('100%')

      if (this.loading) {
        Row({ space: AppSpacing.SM }) {
          LoadingProgress().width(22).height(22).color(ThemeRuntime.accentColor(this.appDarkMode))
          Text('正在读取远程书库…')
            .fontSize(AppFontSize.BODY)
            .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
        }
        .padding(AppSpacing.LG)
      } else if (this.errorMessage) {
        Column({ space: AppSpacing.SM }) {
          Text(this.errorMessage)
            .fontSize(AppFontSize.BODY)
            .fontColor(ThemeRuntime.dangerColor(this.appDarkMode))
          Button('重试')
            .height(34)
            .onClick(() => {
              this.loadFolder(this.currentPath());
            })
        }
        .width('100%')
        .padding(AppSpacing.LG)
        .borderRadius(ThemeRuntime.cardRadius())
        .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
      } else if (this.items.length === 0) {
        Text('当前目录为空')
          .fontSize(AppFontSize.BODY)
          .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
          .padding(AppSpacing.XL)
      } else {
        ForEach(this.items, (item: PluginCatalogItem) => {
          Row({ space: AppSpacing.MD }) {
            SymbolGlyph(item.kind === 'folder' ? $r('sys.symbol.folder') : $r('sys.symbol.book'))
              .fontSize(22)
              .fontColor([ThemeRuntime.accentColor(this.appDarkMode)])
            Column({ space: 2 }) {
              Text(item.title)
                .fontSize(AppFontSize.BODY_LARGE)
                .fontColor(ThemeRuntime.primaryTextColor(this.appDarkMode))
                .maxLines(1)
              Text(item.kind === 'folder'
                ? (item.subtitle || '文件夹')
                : `${item.author || '未知作者'} · ${(item.format || '').toUpperCase()}`)
                .fontSize(AppFontSize.CAPTION)
                .fontColor(ThemeRuntime.subTextColor(this.appDarkMode))
            }
            .alignItems(HorizontalAlign.Start)
            .layoutWeight(1)

            if (item.kind === 'book') {
              Text(this.downloadingId === (item.id || item.path) ? '下载中…' : '导入')
                .fontSize(AppFontSize.CAPTION)
                .fontColor(ThemeRuntime.accentColor(this.appDarkMode))
            }
          }
          .width('100%')
          .padding(AppSpacing.LG)
          .borderRadius(ThemeRuntime.cardRadius())
          .backgroundColor(ThemeRuntime.cardColor(this.appDarkMode))
          .onClick(() => {
            this.handleItemClick(item);
          })
        }, (item: PluginCatalogItem) => `${item.kind}:${item.path}:${item.id}`)
      }
    }
    .width('calc(100% - 24vp)')
    .margin({ left: AppSpacing.LG, right: AppSpacing.LG, top: AppSpacing.MD })
  }

  build() {
    Stack() {
      PageScaffold({
        title: this.pageTitle,
        content: () => {
          this.pageContent();
        },
        actions: () => {
          this.headerActions();
        }
      })
    }
    .width('100%')
    .height('100%')
  }
}
