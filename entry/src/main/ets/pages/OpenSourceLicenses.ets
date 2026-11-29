import { common } from '@kit.AbilityKit';
import { util } from '@kit.ArkTS';
import { ThemeRuntime } from '../theme/ThemeRuntime';
import { syncSystemBars } from '../utils/SystemBars';
import { AppFontSize } from '../theme/AppFontSize';
import { AppSpacing } from '../theme/AppSpacing';
import { PageScaffold } from '../components/common/PageScaffold';

@Entry
@Component
struct OpenSourceLicensesPage {
  @StorageLink('appDarkMode') appDarkMode: boolean = false;
  @StorageLink('themeRevision') themeRevision: number = 0;
  @State licenseText: string = '正在加载开源许可…';

  aboutToAppear(): void {
    this.syncBars();
    this.loadLicenseText();
  }

  onPageShow(): void {
    this.syncBars();
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      PageScaffold({ title: '开源软件许可', bottomInset: 0, content: () => {
        this.pageContent()
      } })
    }
    .width('100%')
    .height('100%')
    .backgroundColor(this.pageColor())
    .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
  }

  @Builder
  pageContent() {
    Column() {
      Column() {
        Text('万象轻页采用 GPL-3.0 许可证，并包含 ohos_quickjs、QuickJS、PocketPy、acorn、OpenCC 简繁字典、Manga-Colorizer 着色模型、MediaPipe 人脸关键点模型和部分 OpenHarmony/Huawei N-API 封装代码。以下项目声明与第三方组件完整许可文本随应用一同分发。')
          .fontSize(AppFontSize.BODY)
          .fontColor(this.secondaryTextColor())
          .lineHeight(22)
          .width('100%')
      }
      .width('100%')
      .padding(AppSpacing.XL)
      .backgroundColor(this.cardColor())
      .borderRadius(ThemeRuntime.cardRadius())
      .margin({ left: AppSpacing.XL, right: AppSpacing.XL, bottom: AppSpacing.LG })
      .alignItems(HorizontalAlign.Start)

      Column() {
        Text(this.licenseText)
          .fontSize(AppFontSize.CAPTION)
          .fontColor(this.primaryTextColor())
          .lineHeight(19)
          .width('100%')
          .copyOption(CopyOptions.LocalDevice)
      }
      .width('100%')
      .padding(AppSpacing.XL)
      .backgroundColor(this.cardColor())
      .borderRadius(ThemeRuntime.cardRadius())
      .margin({ left: AppSpacing.XL, right: AppSpacing.XL, bottom: AppSpacing.XXXL })
      .alignItems(HorizontalAlign.Start)
    }
    .width('100%')
    .alignItems(HorizontalAlign.Center)
  }

  async loadLicenseText(): Promise<void> {
    const context = getContext(this) as common.UIAbilityContext;
    try {
      const gplBytes = await context.resourceManager.getRawFileContent('licenses/GPL-3.0.txt');
      const thirdPartyBytes = await context.resourceManager
        .getRawFileContent('licenses/THIRD_PARTY_LICENSES.txt');
      const projectNotice = 'OPEN SOURCE PROJECT INFORMATION\n' +
        '项目与许可信息\n\n' +
        'Project / 项目：万象轻页（io.qingye.modular）\n' +
        'Copyright (c) 2026 源码所有者\n' +
        'License / 许可证：GNU General Public License version 3 (GPL-3.0)，附 GPL-3.0 第 7 条附加许可' +
        '（Harmony Book AI Engine 链接例外，见 GPL 全文之后）\n' +
        'Source / 源码：源码仓库暂未公开，如需了解或依许可证申请对应版本源码，请通过“关于 › 交流与反馈”邮箱联系开发者。\n\n';
      const gplText = util.TextDecoder.create('utf-8').decodeWithStream(gplBytes, { stream: false });
      const permissionBytes = await context.resourceManager
        .getRawFileContent('licenses/GPL-3.0-ADDITIONAL-PERMISSION.txt');
      const permissionText = util.TextDecoder.create('utf-8')
        .decodeWithStream(permissionBytes, { stream: false });
      const thirdPartyText = util.TextDecoder.create('utf-8')
        .decodeWithStream(thirdPartyBytes, { stream: false });
      const openccBytes = await context.resourceManager.getRawFileContent('opencc/LICENSE');
      const openccText = util.TextDecoder.create('utf-8').decodeWithStream(openccBytes, { stream: false });
      const colorBytes = await context.resourceManager.getRawFileContent('comic-colorizer/LICENSE');
      const colorText = util.TextDecoder.create('utf-8').decodeWithStream(colorBytes, { stream: false });
      let faceLandmarkSection = '';
      try {
        const faceBytes = await context.resourceManager.getRawFileContent('face-landmarks/LICENSE');
        const faceText = util.TextDecoder.create('utf-8').decodeWithStream(faceBytes, { stream: false });
        faceLandmarkSection = '\n\nMediaPipe Face Landmarker v1 — Eye-turn gaze estimation\n' +
          'Authors: The MediaPipe Authors\n' + faceText;
      } catch (_faceErr) {
        faceLandmarkSection = '';
      }
      this.licenseText = projectNotice + gplText + '\n\n' + permissionText + '\n\n' + thirdPartyText +
        '\n\nOpenCC ver.1.1.9 — TSCharacters / TSPhrases / STCharacters / STPhrases / TWVariants\n' +
        'Authors: BYVoid and OpenCC contributors\n' +
        'https://github.com/BYVoid/OpenCC/tree/ver.1.1.9\n' + openccText +
        '\n\nManga-Colorizer — AlacGAN mobile preview\n' +
        'https://github.com/BinitDOX/Manga-Colorizer\n' +
        'Converted from latest_net_G_A.pth at commit 623f5a2a9dc3bb4fc0c8edbfa2d22de43f8f6ea7.\n' +
        'Modified: adaptive input up to 512px short / 768px long edge, FP16 weight storage, ink-detail compositing.\n' +
        colorText + faceLandmarkSection;
    } catch (error) {
      console.error('加载开源许可失败:', error);
      this.licenseText = '开源许可文本加载失败，请查看项目根目录 LICENSE、NOTICE 和 THIRD_PARTY_NOTICES.md。';
    }
  }

  pageColor(): string {
    return ThemeRuntime.pageColor(this.appDarkMode);
  }

  cardColor(): string {
    return ThemeRuntime.cardColor(this.appDarkMode);
  }

  primaryTextColor(): string {
    return ThemeRuntime.primaryTextColor(this.appDarkMode);
  }

  secondaryTextColor(): string {
    return ThemeRuntime.subTextColor(this.appDarkMode);
  }

  syncBars(): void {
    syncSystemBars(getContext(this), this.appDarkMode, this.pageColor());
  }
}
