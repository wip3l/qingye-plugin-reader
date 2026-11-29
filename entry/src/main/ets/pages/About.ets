import { bundleManager, common } from '@kit.AbilityKit';
import { deviceInfo, pasteboard } from '@kit.BasicServicesKit';
import { syncSystemBars } from '../utils/SystemBars';
import { ThemeRuntime } from '../theme/ThemeRuntime';
import { HdsFeedback } from '../utils/HdsFeedback';
import { AppFontSize } from '../theme/AppFontSize';
import { AppSpacing } from '../theme/AppSpacing';
import { PageScaffold } from '../components/common/PageScaffold';
import { CommunityGroup } from '../utils/CommunityGroup';
import { CrashReportStore } from '../utils/CrashReportStore';
import { SystemDialogSession } from '../utils/SystemDialogSession';
import { AboutContent } from '../model/AboutContent';

@Entry
@Component
struct AboutPage {
  @StorageLink('appDarkMode') appDarkMode: boolean = false;
  @StorageLink('themeRevision') themeRevision: number = 0;
  @State appVersionName: string = '';
  @State appVersionCode: number = 0;
  @State bundleName: string = AboutContent.BUNDLE_NAME;
  @State crashReportCount: number = 0;
  @State noticesExpanded: boolean = false;
  @State dialogKind: string = 'feedback';
  @State viewportHeight: number = 640;
  private aboutDialog: SystemDialogSession = new SystemDialogSession();

  aboutToAppear(): void {
    this.syncBars();
    this.loadAppVersion();
    this.refreshCrashReportCount();
  }

  onPageShow(): void {
    this.syncBars();
    this.refreshCrashReportCount();
  }

  onPageHide(): void {
    this.closeDialog();
  }

  aboutToDisappear(): void {
    this.closeDialog();
  }

  @Builder
  hero() {
    Column() {
      Image($r('app.media.icon'))
        .width(84)
        .height(84)
        .borderRadius(23)
        .objectFit(ImageFit.Contain)
        .shadow(ThemeRuntime.floatingControlShadow(this.appDarkMode))
        .accessibilityText('万象轻页图标')
      Text(AboutContent.APP_NAME)
        .fontSize(AppFontSize.DISPLAY)
        .fontWeight(FontWeight.Medium)
        .fontColor(this.primaryTextColor())
        .letterSpacing(3)
        .margin({ top: 18 })
      Text(AboutContent.TAGLINE)
        .fontSize(AppFontSize.CAPTION)
        .fontColor(this.subTextColor())
        .letterSpacing(1)
        .margin({ top: AppSpacing.SM })
      Button({ type: ButtonType.Normal }) {
        Row({ space: AppSpacing.SM }) {
          Text(this.versionBadgeText())
            .fontSize(AppFontSize.CAPTION)
            .fontColor(this.subTextColor())
          SymbolGlyph($r('sys.symbol.rectangle_on_rectangle'))
            .fontSize(12)
            .fontColor([this.accentColor()])
        }
      }
      .padding({ left: AppSpacing.LG, right: AppSpacing.LG, top: AppSpacing.XS + 2, bottom: AppSpacing.XS + 2 })
      .backgroundColor(this.accentSurfaceColor())
      .borderRadius(20)
      .margin({ top: AppSpacing.XL })
      .accessibilityText(`${this.versionBadgeText()}，点按复制版本信息`)
      .onClick(() => {
        this.copyVersionInfo();
      })
    }
    .width('100%')
    .padding({ top: AppSpacing.XXXL, bottom: 26 })
  }

  @Builder
  introCard() {
    Column({ space: AppSpacing.MD }) {
      Text(AboutContent.INTRO_TITLE)
        .fontSize(AppFontSize.BODY_LARGE)
        .fontWeight(FontWeight.Medium)
        .fontColor(this.primaryTextColor())
      Text(AboutContent.INTRO_BODY)
        .fontSize(AppFontSize.CAPTION)
        .fontColor(this.subTextColor())
        .lineHeight(22)
        .width('100%')
    }
    .width('100%')
    .alignItems(HorizontalAlign.Start)
    .padding(AppSpacing.XXL)
    .backgroundColor(this.cardColor())
    .borderRadius(this.cardRadius())
  }

  @Builder
  actionCard(icon: Resource, title: string, subtitle: string, kind: string) {
    Button({ type: ButtonType.Normal }) {
      Row({ space: AppSpacing.MD }) {
        SymbolGlyph(icon)
          .fontSize(21)
          .fontColor([this.accentColor()])
        Column({ space: AppSpacing.XXS }) {
          Text(title)
            .fontSize(AppFontSize.BODY)
            .fontWeight(FontWeight.Medium)
            .fontColor(this.primaryTextColor())
          Text(subtitle)
            .fontSize(AppFontSize.CAPTION)
            .fontColor(this.subTextColor())
            .maxLines(2)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
        }
        .alignItems(HorizontalAlign.Start)
        .layoutWeight(1)
      }
      .width('100%')
    }
    .layoutWeight(1)
    .constraintSize({ minHeight: 84 })
    .padding({ left: AppSpacing.LG, right: AppSpacing.LG, top: AppSpacing.XL, bottom: AppSpacing.XL })
    .backgroundColor(this.cardColor())
    .borderRadius(this.cardRadius())
    .onClick(() => this.openDialog(kind))
  }

  @Builder
  noticeText(title: string, message: string) {
    Column({ space: AppSpacing.SM }) {
      Text(title)
        .fontSize(AppFontSize.BODY)
        .fontWeight(FontWeight.Medium)
        .fontColor(this.primaryTextColor())
      Text(message)
        .fontSize(AppFontSize.CAPTION)
        .lineHeight(21)
        .fontColor(this.subTextColor())
        .width('100%')
    }
    .width('100%')
    .alignItems(HorizontalAlign.Start)
  }

  @Builder
  notices() {
    Column() {
      Divider()
        .color(ThemeRuntime.dividerColor(this.appDarkMode))
      Button({ type: ButtonType.Normal }) {
        Row({ space: AppSpacing.MD }) {
          SymbolGlyph($r('sys.symbol.security_shield'))
            .fontSize(16)
            .fontColor([this.subTextColor()])
          Text('合规与使用说明')
            .fontSize(AppFontSize.BODY)
            .fontColor(this.primaryTextColor())
          Blank()
          SymbolGlyph(this.noticesExpanded ? $r('sys.symbol.chevron_up') : $r('sys.symbol.chevron_down'))
            .fontSize(12)
            .fontColor([this.subTextColor()])
        }
        .width('100%')
      }
      .width('100%')
      .constraintSize({ minHeight: 56 })
      .padding({ left: AppSpacing.XXS, right: AppSpacing.XXS, top: AppSpacing.LG, bottom: AppSpacing.LG })
      .backgroundColor(Color.Transparent)
      .accessibilityText(`合规与使用说明，${this.noticesExpanded ? '已展开' : '已收起'}`)
      .onClick(() => { this.noticesExpanded = !this.noticesExpanded; })
      if (this.noticesExpanded) {
        Column({ space: AppSpacing.XL }) {
          this.noticeText('应用说明', AboutContent.PROJECT_DESCRIPTION)
          this.noticeText('内容与合规声明', AboutContent.COMPLIANCE_NOTICE)
          this.noticeText('使用提醒', AboutContent.USAGE_NOTICE)
          this.noticeText('版权与投诉', AboutContent.COMPLAINT_NOTICE)
          Text('请仅使用自有、已获授权或明确允许访问的内容。')
            .fontSize(AppFontSize.CAPTION)
            .fontColor(this.subTextColor())
            .width('100%')
        }
        .width('100%')
        .padding({ bottom: AppSpacing.XL })
      }
    }
    .width('100%')
    .margin({ top: AppSpacing.XXL })
  }

  @Builder
  pageContent() {
    Column() {
      this.hero()
      this.introCard()
      Row({ space: AppSpacing.LG }) {
        this.actionCard(
          $r('sys.symbol.message'),
          '交流与反馈',
          this.crashReportCount > 0 ? `邮箱、QQ 群 · ${this.crashReportCount} 条崩溃记录` : '邮箱、QQ 群与崩溃记录',
          'feedback'
        )
        this.actionCard($r('sys.symbol.code_slash'), '开源与许可', 'GPL-3.0 · 第三方声明', 'licence')
      }
      .width('100%')
      .margin({ top: AppSpacing.LG })
      this.notices()
      Column({ space: AppSpacing.XS }) {
        Text(AboutContent.FOOTER_TEXT)
          .fontSize(AppFontSize.CAPTION)
          .fontColor(this.subTextColor())
        Text(this.bundleName)
          .fontSize(AppFontSize.MICRO + 1)
          .fontColor(this.subTextColor())
          .opacity(0.68)
      }
      .padding({ top: AppSpacing.XL, bottom: 32 })
    }
    .width('100%')
    .constraintSize({ maxWidth: 560 })
    .padding({ left: AppSpacing.XXL, right: AppSpacing.XXL })
  }

  @Builder
  closeDialogButton() {
    Button({ type: ButtonType.Circle }) {
      SymbolGlyph($r('sys.symbol.xmark'))
        .fontSize(16)
        .fontColor([this.primaryTextColor()])
    }
    .width(44)
    .height(44)
    .backgroundColor(ThemeRuntime.softFillColor(this.appDarkMode))
    .accessibilityText('关闭')
    .onClick(() => this.closeDialog())
  }

  @Builder
  contactRow(icon: Resource, title: string, detail: string, action: () => void) {
    Button({ type: ButtonType.Normal }) {
      Row({ space: AppSpacing.LG }) {
        SymbolGlyph(icon)
          .fontSize(20)
          .fontColor([this.accentColor()])
        Column({ space: AppSpacing.XS }) {
          Text(title)
            .fontSize(AppFontSize.BODY)
            .fontWeight(FontWeight.Medium)
            .fontColor(this.primaryTextColor())
          Text(detail)
            .fontSize(AppFontSize.CAPTION)
            .fontColor(this.accentColor())
            .wordBreak(WordBreak.BREAK_ALL)
        }
        .alignItems(HorizontalAlign.Start)
        .layoutWeight(1)
        SymbolGlyph($r('sys.symbol.chevron_right'))
          .fontSize(12)
          .fontColor([this.subTextColor()])
      }
      .width('100%')
    }
    .width('100%')
    .constraintSize({ minHeight: 64 })
    .padding(AppSpacing.XL)
    .backgroundColor(ThemeRuntime.softFillColor(this.appDarkMode))
    .borderRadius(ThemeRuntime.largeRadius())
    .onClick(action)
  }

  @Builder
  informationContent() {
    Column({ space: AppSpacing.LG }) {
      Row() {
        Text(this.dialogKind === 'feedback' ? '交流与反馈' : '开源与许可')
          .fontSize(AppFontSize.SUBTITLE)
          .fontWeight(FontWeight.Medium)
          .fontColor(this.primaryTextColor())
          .layoutWeight(1)
        this.closeDialogButton()
      }
      .width('100%')
      if (this.dialogKind === 'feedback') {
        Text('遇到问题或有改进建议，欢迎通过以下方式联系我们。')
          .fontSize(AppFontSize.BODY)
          .fontColor(this.subTextColor())
          .lineHeight(24)
          .width('100%')
        this.contactRow($r('sys.symbol.envelope'), '邮箱反馈', AboutContent.FEEDBACK_EMAIL, () => {
          this.closeDialog();
          this.openFeedbackEmail();
        })
        this.contactRow($r('sys.symbol.person_2'), 'QQ 交流群', CommunityGroup.QQ_GROUP_NUMBER, () => {
          this.closeDialog();
          CommunityGroup.open(this.getUIContext().getHostContext() as common.UIAbilityContext);
        })
        this.contactRow(
          $r('sys.symbol.stethoscope'),
          '崩溃记录',
          this.crashReportCount > 0 ?
            `本机已保存 ${this.crashReportCount} 条记录，可查看并分享排查` :
            '闪退或卡死后留下的本机记录，可分享给开发者',
          () => {
            this.closeDialog();
            this.pushPage('pages/CrashReports', '暂时无法打开崩溃记录');
          }
        )
        this.contactRow(
          $r('sys.symbol.rectangle_on_rectangle'),
          '复制版本信息',
          `${this.versionBadgeText()} · API ${deviceInfo.sdkApiVersion}`,
          () => {
            this.closeDialog();
            this.copyVersionInfo();
          }
        )
      } else {
        Text('GPL-3.0')
          .fontSize(AppFontSize.BODY_LARGE)
          .fontWeight(FontWeight.Medium)
          .fontColor(this.accentColor())
        Text(AboutContent.LICENSE_SUMMARY)
          .fontSize(AppFontSize.BODY)
          .fontColor(this.subTextColor())
          .lineHeight(24)
          .width('100%')
        this.contactRow($r('sys.symbol.doc_text'), '开源许可详情', '版权声明、许可说明与第三方组件完整文本', () => {
          this.closeDialog();
          this.pushPage('pages/OpenSourceLicenses', '暂时无法打开开源许可');
        })
      }
    }
    .width('100%')
    .alignItems(HorizontalAlign.Start)
    .padding(AppSpacing.XXXL)
  }

  @Builder
  dialogContent() {
    Scroll() {
      Column() {
        this.informationContent()
      }
      .width('100%')
    }
    .width('100%')
    .constraintSize({ maxHeight: Math.max(120, this.viewportHeight * 0.82) })
    .scrollBar(BarState.Off)
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      PageScaffold({ title: '关于', bottomInset: 0, content: () => {
        this.pageContent()
      } })
    }
    .width('100%')
    .height('100%')
    .backgroundColor(this.pageColor())
    .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
    .onAreaChange((_oldArea: Area, area: Area): void => {
      const nextHeight = Number(area.height);
      if (nextHeight > 0) this.viewportHeight = nextHeight;
    })
  }

  openDialog(kind: string): void {
    if (this.aboutDialog.isOpen()) return;
    this.dialogKind = kind;
    this.aboutDialog.open(this.getUIContext(), (): void => {
      this.dialogContent();
    }, {
      darkMode: this.appDarkMode,
      backgroundColor: this.cardColor(),
      autoCancel: true,
      maskColor: ThemeRuntime.scrimColor(this.appDarkMode),
      warnTag: '显示关于页弹窗失败:'
    });
  }

  closeDialog(): void {
    this.aboutDialog.close(this.getUIContext());
  }

  versionBadgeText(): string {
    const version = this.appVersionName || '-';
    if (this.appVersionCode > 0) {
      return `v${version} (${this.appVersionCode})`;
    }
    return `v${version}`;
  }

  refreshCrashReportCount(): void {
    try {
      this.crashReportCount = CrashReportStore.list().length;
    } catch (_error) {
      this.crashReportCount = 0;
    }
  }

  pushPage(url: string, fallbackMessage: string): void {
    this.getUIContext().getRouter().pushUrl({ url: url }).catch((error: Error) => {
      console.warn(`打开页面失败(${url}):`, error);
      HdsFeedback.showToast(fallbackMessage);
    });
  }

  copyVersionInfo(): void {
    const lines: string[] = [
      `${AboutContent.APP_NAME} ${this.versionBadgeText()}`,
      `包名：${this.bundleName}`,
      `系统：${deviceInfo.displayVersion || 'HarmonyOS'} · API ${deviceInfo.sdkApiVersion}`
    ];
    this.copyText(lines.join('\n'), '已复制版本信息');
  }

  openFeedbackEmail(): void {
    const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
    context.startAbility({
      action: 'ohos.want.action.viewData',
      uri: `mailto:${AboutContent.FEEDBACK_EMAIL}`
    }).catch((error: Error) => {
      console.warn('打开邮件应用失败:', error);
      this.copyText(AboutContent.FEEDBACK_EMAIL, `未找到邮件应用，已复制邮箱 ${AboutContent.FEEDBACK_EMAIL}`);
    });
  }

  copyText(text: string, successToast: string): void {
    try {
      const data = pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, text);
      pasteboard.getSystemPasteboard().setData(data).then(() => {
        HdsFeedback.showToast(successToast);
      }).catch((error: Error) => {
        console.warn('写入剪贴板失败:', error);
        HdsFeedback.showToast('复制失败，请稍后重试');
      });
    } catch (error) {
      console.warn('写入剪贴板失败:', error);
      HdsFeedback.showToast('复制失败，请稍后重试');
    }
  }

  pageColor(): string { return ThemeRuntime.pageColor(this.appDarkMode); }
  cardColor(): string { return ThemeRuntime.cardColor(this.appDarkMode); }
  primaryTextColor(): string { return ThemeRuntime.primaryTextColor(this.appDarkMode); }
  subTextColor(): string { return ThemeRuntime.subTextColor(this.appDarkMode); }
  accentColor(): string { return ThemeRuntime.accentColor(this.appDarkMode); }
  accentSurfaceColor(): string { return ThemeRuntime.accentSurfaceColor(this.appDarkMode); }
  cardRadius(): number { return Math.max(22, ThemeRuntime.cardRadius()); }

  syncBars(): void {
    syncSystemBars(this.getUIContext().getHostContext() as common.UIAbilityContext, this.appDarkMode, this.pageColor());
  }

  loadAppVersion(): void {
    try {
      const info = bundleManager.getBundleInfoForSelfSync(bundleManager.BundleFlag.GET_BUNDLE_INFO_DEFAULT);
      this.appVersionName = info.versionName || '';
      this.appVersionCode = info.versionCode || 0;
      this.bundleName = info.name || AboutContent.BUNDLE_NAME;
    } catch (error) {
      console.warn('获取应用版本信息失败:', error);
      this.appVersionName = '';
      this.appVersionCode = 0;
    }
  }
}
