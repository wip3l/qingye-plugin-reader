import { common } from '@kit.AbilityKit';
import { router, SymbolGlyphModifier } from '@kit.ArkUI';
import deviceInfo from '@ohos.deviceInfo';
import { HdsListItem, HdsSwipeActionOptions } from '../platform/Hds';
import { AppIconManager } from '../utils/AppIconManager';
import { AppIconSettingsStore } from '../utils/AppIconSettingsStore';
import { AppThemeSettings, AppThemeSettingsStore } from '../utils/AppThemeSettingsStore';
import { ReaderSettings, ReaderSettingsStore } from '../utils/ReaderSettingsStore';
import { ReaderFontBootstrap } from '../utils/ReaderFontBootstrap';
import { ReaderThemeHelper } from '../utils/ReaderThemeHelper';
import { syncSystemBars } from '../utils/SystemBars';
import { RecentReadCardUpdater } from '../utils/RecentReadCardUpdater';
import { BuiltinThemeRegistry } from '../theme/BuiltinThemeRegistry';
import { ImmersiveHeaderAction } from '../components/ImmersiveHeaderAction';
import { ThemeModeSwitch } from '../components/theme/ThemeModeSwitch';
import { ImmersiveBackButton } from '../components/ImmersiveBackButton';
import { ThemeRecentStore } from '../utils/ThemeRecentStore';
import { ReaderThemeBackground } from '../components/ReaderThemeBackground';
import { ThemeDetailScene } from '../components/theme/ThemeDetailScene';
import { ThemeAssetRegistry } from '../theme/ThemeAssetRegistry';
import {
  BubbleFrameBreak,
  BubbleFrameRepeat,
  normalizeChapterHead,
  ThemePackageBubble,
  ThemePackageChapterHead
} from '../theme/share/ThemePackageFormat';
import {
  ThemeChapterHeadSampleMetrics,
  ThemeChapterHeadTitle,
  ThemeDropCapParagraph
} from '../components/theme/ThemeChapterHeadSample';
import { ThemeBubbleFramePreview } from '../components/theme/ThemeBubbleFramePreview';
import { BubbleFramePreviewPart } from '../components/theme/BubbleFramePreviewPainter';
import { ThemeColorTokens, ThemeIds, ThemePack, ThemeRegexEmphasisModes, ThemeVariant } from '../theme/ThemeModels';
import { ThemeRuntime } from '../theme/ThemeRuntime';
import { InstalledThemePack, ResolvedBubbleFrame, ThemePackRegistry } from '../theme/ThemePackRegistry';
import {
  ReaderRegexBubbleStyleResolver,
  ReaderRegexEmphasisContext,
  ReaderResolvedRegexEmphasis
} from '../model/reader/ReaderRegexFontRule';
import {
  ReaderCommentBubbleImage,
  ReaderCommentBubblePainter,
  ReaderCommentBubbleStyles
} from '../core/reader/ReaderCommentBubble';
import { StartupCoverTextStore } from '../utils/StartupCoverTextStore';
import { HdsFeedback } from '../utils/HdsFeedback';
import { AdaptiveSwitch } from '../components/AdaptiveSwitch';
import { AppFontSize } from '../theme/AppFontSize';
import { AppSpacing } from '../theme/AppSpacing';
import { PageScaffold } from '../components/common/PageScaffold';
import { SystemDialogSession } from '../utils/SystemDialogSession';
import { DialogStyle } from '../theme/DialogStyle';

const ROW_THUMB_WIDTH = 44;
const ROW_THUMB_HEIGHT = 62;
const CURRENT_CARD_HERO_HEIGHT = 136;
const DETAIL_READER_FONT_SIZE = 17;
const DETAIL_READER_LINE_HEIGHT = 31;
const DETAIL_SCENE_RATIO = 9 / 15.5;
const DETAIL_READER_BAR_HEIGHT = 28;
const DETAIL_READER_TITLE_SIZE = 24;
const DETAIL_READER_TITLE_HEIGHT = 72;
const DETAIL_FULL_SCENES: string[] = ['shelf', 'reader', 'listen'];
const DETAIL_SHELF_LAYOUTS: string[] = ['compact', 'loose', 'tile', 'companion'];
const DETAIL_SCRIM = '#59000000';
const DETAIL_MODE_SWITCH_WIDTH: number = 128;

function detailShelfLayoutLabel(layout: string): string {
  if (layout === 'compact') return '紧凑';
  if (layout === 'loose') return '宽松';
  if (layout === 'tile') return '平铺';
  return '陪伴';
}

class ReaderPreviewSegment {
  text: string;
  emphasis: boolean;
  comment: boolean;

  constructor(text: string, emphasis: boolean = false, comment: boolean = false) {
    this.text = text;
    this.emphasis = emphasis;
    this.comment = comment;
  }
}

const READER_PREVIEW_SEGMENTS: ReaderPreviewSegment[] = [
  new ReaderPreviewSegment('\u3000\u3000雨停的时候，檐下还挂着水珠。她把灯芯拨亮了些，翻开那本旧书。'),
  new ReaderPreviewSegment('12', false, true),
  new ReaderPreviewSegment('\n\u3000\u3000纸页泛黄，墨迹却还清楚。窗外起了风，吹得帘子轻轻晃动，她没有抬头。\n\u3000\u3000'),
  new ReaderPreviewSegment('“长夜未尽，且慢慢读。”', true),
  new ReaderPreviewSegment('她轻声念道。\n\u3000\u3000远处传来更鼓，一声，又一声。灯花落了下来，书页翻过去，故事才刚刚开始。'),
  new ReaderPreviewSegment('8', false, true),
  new ReaderPreviewSegment('\n\u3000\u3000门外有人收了伞，在阶前跺了跺脚上的泥。\n\u3000\u3000'),
  new ReaderPreviewSegment('“这么晚了，还不歇息？”', true),
  new ReaderPreviewSegment('\n\u3000\u3000她合上书，指尖还压着方才读到的那一行，笑了笑：'),
  new ReaderPreviewSegment('“就差最后几页。”', true),
  new ReaderPreviewSegment('\n\u3000\u3000来人不再劝，只把一盏新茶搁在案角。茶烟细细地升起来，和灯影叠在一处，在墙上晃成一片淡淡的水纹。' +
    '\n\u3000\u3000夜更深了。巷口卖馄饨的担子早已收走，只剩一两声犬吠，隔着几重院墙传过来，又很快沉下去。\n\u3000\u3000'),
  new ReaderPreviewSegment('“你看这一句。”', true),
  new ReaderPreviewSegment('她忽然把书推过去，指给他看。那是一行极小的批注，墨色比正文浅些，像是很多年前，另一个同样不肯睡的人留下的。' +
    '\n\u3000\u3000他凑近看了许久，低声念出来：'),
  new ReaderPreviewSegment('“愿此夜长，愿此书不尽。”', true),
  new ReaderPreviewSegment('\n\u3000\u3000两人都没有再说话。灯芯爆了一声轻响，窗纸上映出第一线微白，天快要亮了。' +
    '\n\u3000\u3000她把书签夹回原处，将那盏已经凉透的茶端起来，慢慢喝完。新的一天，就从这一页之后开始。')
];

const READER_PREVIEW_LEAD = '雨停的时候，檐下还挂着水珠。她把灯芯拨亮了些，翻开那本旧书。';
const READER_PREVIEW_REST: ReaderPreviewSegment[] = READER_PREVIEW_SEGMENTS.slice(2).map(
  (segment: ReaderPreviewSegment, index: number): ReaderPreviewSegment => index === 0 ?
    new ReaderPreviewSegment(segment.text.substring(1), segment.emphasis, segment.comment) : segment);

class ThemeApplyChoice {
  usePresetLayout: boolean = false;
  applyCover: boolean = false;
  applyFrame: boolean = false;
  applyIcon: boolean = false;

  static preserve(): ThemeApplyChoice {
    return new ThemeApplyChoice();
  }
}

class ThemeListEntry {
  theme: ThemePack;
  installedPack: InstalledThemePack | null;

  constructor(theme: ThemePack, installedPack: InstalledThemePack | null = null) {
    this.theme = theme;
    this.installedPack = installedPack;
  }
}

class ThemeDetailPageSource implements IDataSource {
  private pages: string[] = [];
  private listeners: DataChangeListener[] = [];

  static themeIdOf(page: string): string {
    const separator = page.indexOf('|');
    return separator < 0 ? page : page.substring(0, separator);
  }

  totalCount(): number { return this.pages.length; }
  getData(index: number): string { return this.pages[index]; }

  registerDataChangeListener(listener: DataChangeListener): void {
    if (!this.listeners.includes(listener)) this.listeners.push(listener);
  }

  unregisterDataChangeListener(listener: DataChangeListener): void {
    const index = this.listeners.indexOf(listener);
    if (index >= 0) this.listeners.splice(index, 1);
  }

  replace(pages: string[]): void {
    if (pages.length === this.pages.length && pages.every((page: string, index: number) => page === this.pages[index])) {
      return;
    }
    this.pages = pages.slice();
    for (const listener of this.listeners) listener.onDataReloaded();
  }
}

@Entry
@Component
struct ThemeSettingsPage {
  @StorageLink('appDarkMode') appDarkMode: boolean = false;
  @StorageLink('appThemeId') appThemeId: string = AppThemeSettingsStore.DEFAULT_THEME_ID;
  @StorageLink('appIconId') appIconId: string = AppIconSettingsStore.DEFAULT_ICON_ID;
  @StorageLink('appThemeBookCoverEnabled') themeBookCoverEnabled: boolean = false;
  @StorageLink('appThemeBookFrameEnabled') themeBookFrameEnabled: boolean = false;
  @StorageLink('themeRevision') themeRevision: number = 0;
  @StorageLink('readerLightThemeIndex') readerLightThemeIndex: number = 0;
  @StorageLink('readerDarkThemeIndex') readerDarkThemeIndex: number = 0;
  @StorageLink('installedThemePacksRevision') @Watch('onThemePluginsChanged')
  installedThemePacksRevision: number = 0;
  @StorageProp('pluginRegistryRevision') @Watch('onThemePluginsChanged')
  pluginRegistryRevision: number = 0;
  @StorageLink('startupCoverTextsRevision') startupCoverTextsRevision: number = 0;
  @StorageProp('statusBarHeight') statusBarHeight: number = 0;
  @StorageProp('navBarHeight') navBarHeight: number = 0;

  @State applyingThemeId: string = '';
  @State typographyFollowsTheme: boolean = false;
  private boundLayoutSummaries: Map<string, string> = new Map<string, string>();
  @State boundLayoutRevision: number = 0;

  // 竖向详情页：同一列表内左右滑动预览全部主题
  @State detailOpen: boolean = false;
  @State detailThemeIds: string[] = [];
  @State detailIndex: number = 0;
  @State @Watch('syncDetailPages') detailDark: boolean = false;
  private detailPageSource: ThemeDetailPageSource = new ThemeDetailPageSource();
  @State detailCachedCount: number = 0;
  private detailCacheTimer: number = -1;
  @State detailTopSolid: boolean = false;
  private detailOffsets: Map<string, number> = new Map<string, number>();
  @State detailFullScene: string = '';
  @State detailShelfLayout: string = 'companion';
  @State viewportWidth: number = 360;
  @State viewportHeight: number = 780;

  // 应用主题选项弹窗
  @State @Watch('syncShowThemeApplyDialog') showThemeApplyDialog: boolean = false;
  @State applyDialogThemeName: string = '';
  @State applyDialogApplyLayout: boolean = false;
  @State applyDialogApplyCover: boolean = false;
  @State applyDialogApplyFrame: boolean = false;
  @State applyDialogApplyIcon: boolean = false;
  @State applyDialogFirstUse: boolean = false;
  @State applyDialogHasCover: boolean = false;
  @State applyDialogHasFrame: boolean = false;
  @State applyDialogLayoutOnHint: string = '';
  @State applyDialogLayoutOffHint: string = '';
  private pendingApplyChoice: ((choice: ThemeApplyChoice | null) => void) | null = null;
  private themeApplyDialogSession: SystemDialogSession = new SystemDialogSession();

  // 启动文案编辑弹窗
  @State @Watch('syncShowStartupTextDialog') showStartupTextDialog: boolean = false;
  @State startupTextThemeId: string = '';
  @State startupTextTitle: string = '';
  @State startupTextSubtitle: string = '';
  private startupTextDialogSession: SystemDialogSession = new SystemDialogSession();

  private commentBubbleImages: Map<string, ReaderCommentBubbleImage | null> = new Map();

  aboutToAppear(): void {
    this.loadThemeSettings();
    this.refreshLayoutSummaries();
    this.loadAppIconSetting();
    this.syncBars();
  }

  aboutToDisappear(): void {
    if (this.detailCacheTimer >= 0) {
      clearTimeout(this.detailCacheTimer);
      this.detailCacheTimer = -1;
    }
    this.themeApplyDialogSession.close(this.getUIContext());
    this.startupTextDialogSession.close(this.getUIContext());
  }

  onPageShow(): void {
    this.loadThemeSettings();
    this.refreshLayoutSummaries();
    this.loadAppIconSetting();
    this.syncBars();
  }

  onBackPress(): boolean {
    if (this.detailFullScene) {
      this.detailFullScene = '';
      return true;
    }
    if (this.detailOpen) {
      this.closeDetail();
      return true;
    }
    return false;
  }

  onThemePluginsChanged(): void {
    this.commentBubbleImages.clear();
    this.refreshLayoutSummaries();
    this.syncDetailPages();
    this.syncBars();
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      PageScaffold({
        title: '主题',
        actions: () => {
          this.headerActions();
        },
        content: () => {
          this.homeContent();
        }
      })
      if (this.detailOpen) {
        this.detailOverlay()
      }
    }
    .id('theme_settings_root')
    .width('100%')
    .height('100%')
    .backgroundColor(this.pageColor())
    .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
    .onAreaChange((_oldArea: Area, newArea: Area) => {
      const width = Number(newArea.width);
      const height = Number(newArea.height);
      if (Number.isFinite(width) && width > 0) this.viewportWidth = width;
      if (Number.isFinite(height) && height > 0) this.viewportHeight = height;
    })
  }

  @Builder
  headerActions() {
    Row({ space: AppSpacing.SM }) {
      ImmersiveHeaderAction({
        label: '主题插件',
        tint: this.accentColor(),
        accessibilityLabel: '管理主题插件',
        onTap: () => {
          this.openThemePluginManager();
        }
      })
    }
    .margin({ right: AppSpacing.XL })
  }

  @Builder
  homeContent() {
    Column({ space: AppSpacing.MD }) {
      ForEach(this.currentThemeEntries(), (entry: ThemeListEntry) => {
        this.currentCard(entry)
      }, (entry: ThemeListEntry) => `current_${this.themeEntryKey(entry)}`)

      Row({ space: AppSpacing.SM }) {
        Text('已安装主题')
          .fontSize(AppFontSize.BODY_LARGE)
          .fontWeight(FontWeight.Bold)
          .fontColor(this.primaryTextColor())
        Text(`${this.allThemeEntries().length} 套`)
          .fontSize(AppFontSize.CAPTION)
          .fontColor(this.subTextColor())
          .layoutWeight(1)
        Text('管理插件')
          .fontSize(AppFontSize.CAPTION)
          .fontColor(this.accentColor())
          .height(30)
          .padding({ left: AppSpacing.MD, right: AppSpacing.MD })
          .borderRadius(15)
          .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
          .accessibilityRole(AccessibilityRoleType.BUTTON)
          .onClick(() => {
            this.openThemePluginManager();
          })
      }
      .width('100%')
      .padding({ left: AppSpacing.XXS, top: AppSpacing.SM })

      List() {
        ForEach(this.allThemeEntries(), (entry: ThemeListEntry, index: number) => {
          this.swipeThemeItem(entry, index > 0)
        }, (entry: ThemeListEntry) => `theme_row_${this.themeEntryKey(entry)}_${this.themeRowState(entry)}`)
      }
      .themeCardList(this.cardColor())

      if (this.pluginThemeEntries().length === 0) {
        this.emptyPluginThemeCard()
      } else {
        Text('主题由插件提供，可在“插件管理”中导入、启用或停用 .qyplugin 主题插件；左滑可快速应用。')
          .fontSize(AppFontSize.MICRO)
          .fontColor(this.subTextColor())
          .padding({ left: AppSpacing.XXS })
      }

      this.desktopIconCard()
    }
    .width('100%')
    .padding({ left: AppSpacing.LG, right: AppSpacing.LG, top: AppSpacing.XS })
    .alignItems(HorizontalAlign.Start)
  }

  @Builder
  emptyPluginThemeCard() {
    Column({ space: AppSpacing.SM }) {
      Row({ space: AppSpacing.SM }) {
        SymbolGlyph($r('sys.symbol.paintpalette'))
          .fontSize(20)
          .fontColor([this.accentColor()])
        Text('获取更多主题')
          .fontSize(AppFontSize.BODY_LARGE)
          .fontWeight(FontWeight.Medium)
          .fontColor(this.primaryTextColor())
      }
      Text('应用主题已作为声明式插件提供。你可以在插件管理中导入 .qyplugin 主题插件包，启用后即可在这里预览和应用。')
        .fontSize(AppFontSize.CAPTION)
        .lineHeight(18)
        .fontColor(this.subTextColor())
        .width('100%')
      Button('前往插件管理安装主题插件', { type: ButtonType.Normal })
        .width('100%')
        .height(40)
        .margin({ top: AppSpacing.XS })
        .borderRadius(ThemeRuntime.buttonRadius())
        .fontSize(AppFontSize.BODY)
        .fontColor(ThemeRuntime.onAccentColor(this.accentColor()))
        .backgroundColor(this.accentColor())
        .onClick(() => {
          this.openThemePluginManager();
        })
    }
    .width('100%')
    .padding(AppSpacing.LG)
    .borderRadius(ThemeRuntime.cardRadius())
    .backgroundColor(this.cardColor())
    .alignItems(HorizontalAlign.Start)
  }

  @Builder
  currentCard(entry: ThemeListEntry) {
    Column() {
      this.currentHero(entry)
      Row() {
        this.quickAction($r('sys.symbol.info_circle'), '详情', () => {
          this.openDetailFor(entry);
        })
        if (this.currentCanEditStartupText()) {
          this.quickAction($r('sys.symbol.square_and_pencil'), '启动文案', () => {
            this.openStartupTextDialog(this.appThemeId);
          })
        }
        this.quickAction($r('sys.symbol.dot_grid_1x2'), '主题插件', () => {
          this.openThemePluginManager();
        })
      }
      .width('100%')
      if (this.currentHasCoverSetting() || this.currentHasFrameSetting()) {
        if (this.currentHasCoverSetting()) {
          this.coverSwitchRow('cover')
        }
        if (this.currentHasFrameSetting()) {
          this.coverSwitchRow('frame')
        }
        Divider()
          .strokeWidth(0.5)
          .color(ThemeRuntime.dividerColor(this.appDarkMode))
          .margin({ left: AppSpacing.LG })
        Row() {
          Text('更多封面设置')
            .fontSize(AppFontSize.BODY)
            .fontColor(this.primaryTextColor())
            .layoutWeight(1)
          SymbolGlyph($r('sys.symbol.chevron_right'))
            .fontSize(18)
            .fontColor([this.subTextColor()])
        }
        .width('100%')
        .height(48)
        .padding({ left: AppSpacing.LG, right: AppSpacing.MD })
        .onClick(() => {
          router.pushUrl({ url: 'pages/CoverSettings' });
        })
      }
    }
    .width('100%')
    .borderRadius(ThemeRuntime.cardRadius())
    .backgroundColor(this.cardColor())
    .clip(true)
  }

  @Builder
  coverSwitchRow(kind: string) {
    Divider()
      .strokeWidth(0.5)
      .color(ThemeRuntime.dividerColor(this.appDarkMode))
      .margin({ left: AppSpacing.LG })
    Row({ space: AppSpacing.MD }) {
      Column({ space: 2 }) {
        Text(kind === 'frame' ? '主题边框' : '主题封面')
          .fontSize(AppFontSize.BODY_LARGE)
          .fontColor(this.primaryTextColor())
        Text(kind === 'frame' ? (this.themeBookFrameEnabled ? '书架上的封面套上主题的边框，原有封面也套' :
          '封面不加主题边框') : (this.themeBookCoverEnabled ? '书架换成主题的封面' :
          '保留每本书原有封面；可在封面设置里只给没有封面的书使用'))
          .fontSize(AppFontSize.CAPTION)
          .fontColor(this.subTextColor())
      }
      .layoutWeight(1)
      .alignItems(HorizontalAlign.Start)
      AdaptiveSwitch({
        isOn: kind === 'frame' ? this.themeBookFrameEnabled : this.themeBookCoverEnabled,
        onChange: (enabled: boolean) => {
          if (kind === 'frame') {
            this.setThemeBookFrameEnabled(enabled);
          } else {
            this.setThemeBookCoverEnabled(enabled);
          }
        }
      })
    }
    .width('100%')
    .constraintSize({ minHeight: 62 })
    .padding({ left: AppSpacing.LG, right: AppSpacing.MD, top: AppSpacing.SM, bottom: AppSpacing.SM })
  }

  @Builder
  currentHero(entry: ThemeListEntry) {
    Stack({ alignContent: Alignment.BottomStart }) {
      this.swatchArt(entry)
      Column()
        .width('100%')
        .height('100%')
        .linearGradient({ direction: GradientDirection.Right, colors: [['#B3000000', 0], ['#14000000', 0.75]] })
      Column({ space: AppSpacing.XS }) {
        Text('正在使用')
          .fontSize(AppFontSize.MICRO)
          .fontWeight(FontWeight.Bold)
          .fontColor(ThemeRuntime.onAccentColor(this.accentColor()))
          .padding({ left: AppSpacing.SM, right: AppSpacing.SM, top: 2, bottom: 2 })
          .borderRadius(10)
          .backgroundColor(this.accentColor())
        Text(entry.theme.name)
          .fontSize(24)
          .fontWeight(FontWeight.Bold)
          .fontFamily(entry.theme.typography.appFontFamily)
          .fontColor('#FFFFFF')
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(this.themeRowSubtitle(entry))
          .fontSize(AppFontSize.CAPTION)
          .fontColor('#E6FFFFFF')
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
      }
      .width('100%')
      .padding(AppSpacing.LG)
      .alignItems(HorizontalAlign.Start)
    }
    .width('100%')
    .height(CURRENT_CARD_HERO_HEIGHT)
    .accessibilityText(`正在使用「${entry.theme.name}」，查看详情`)
    .onClick(() => this.openDetailFor(entry))
  }

  @Builder
  quickAction(icon: Resource, label: string, action: () => void) {
    Column({ space: AppSpacing.XXS }) {
      SymbolGlyph(icon)
        .fontSize(20)
        .fontColor([this.primaryTextColor()])
      Text(label)
        .fontSize(AppFontSize.CAPTION)
        .fontColor(this.subTextColor())
        .maxLines(1)
    }
    .layoutWeight(1)
    .height(60)
    .justifyContent(FlexAlign.Center)
    .accessibilityGroup(true)
    .accessibilityText(label)
    .accessibilityRole(AccessibilityRoleType.BUTTON)
    .onClick(action)
  }

  @Builder
  swipeThemeItem(entry: ThemeListEntry, showDivider: boolean) {
    if (!this.themeRowCanApply(entry)) {
      ListItem() {
        this.themeRow(entry, showDivider)
      }
    } else if (deviceInfo.sdkApiVersion >= 26) {
      HdsListItem({
        customItemBuilder: (): void => {
          this.themeRow(entry, showDivider);
        },
        swipeActionOptions: this.themeRowSwipeActions(entry)
      })
    } else {
      ListItem() {
        this.themeRow(entry, showDivider)
      }
      .swipeAction({
        end: {
          builder: (): void => {
            this.themeRowFallbackSwipeActions(entry);
          }
        },
        edgeEffect: SwipeEdgeEffect.Spring
      })
    }
  }

  themeRowSwipeActions(entry: ThemeListEntry): HdsSwipeActionOptions {
    const options: HdsSwipeActionOptions = { icons: [] };
    if (this.themeRowCanApply(entry)) {
      options.icons?.push({
        icon: new SymbolGlyphModifier($r('sys.symbol.checkmark')),
        backgroundColor: this.accentColor(),
        iconOptions: { accessibilityText: `应用「${entry.theme.name}」` },
        onAction: () => {
          this.selectTheme(entry.theme.id);
        }
      });
    }
    return options;
  }

  @Builder
  themeRowFallbackSwipeActions(entry: ThemeListEntry) {
    Row() {
      Column({ space: AppSpacing.XS }) {
        SymbolGlyph($r('sys.symbol.checkmark'))
          .fontSize(22)
          .fontColor([ThemeRuntime.onAccentColor(this.accentColor())])
        Text('应用')
          .fontSize(AppFontSize.CAPTION)
          .fontColor(ThemeRuntime.onAccentColor(this.accentColor()))
      }
      .width(64)
      .height('100%')
      .justifyContent(FlexAlign.Center)
      .alignItems(HorizontalAlign.Center)
      .backgroundColor(this.accentColor())
      .accessibilityText('应用')
      .accessibilityRole(AccessibilityRoleType.BUTTON)
      .onClick(() => {
        this.selectTheme(entry.theme.id);
      })
    }
    .height('100%')
  }

  @Builder
  themeRow(entry: ThemeListEntry, showDivider: boolean) {
    Column() {
      if (showDivider) {
        Divider()
          .strokeWidth(0.5)
          .color(ThemeRuntime.dividerColor(this.appDarkMode))
          .margin({ left: AppSpacing.MD + ROW_THUMB_WIDTH + AppSpacing.MD })
      }
      Row({ space: AppSpacing.MD }) {
        Stack() {
          this.swatchArt(entry)
        }
        .width(ROW_THUMB_WIDTH)
        .height(ROW_THUMB_HEIGHT)
        .borderRadius(6)
        .clip(true)
        Column({ space: 2 }) {
          Row({ space: AppSpacing.XS }) {
            Text(entry.theme.name)
              .fontSize(AppFontSize.BODY_LARGE)
              .fontWeight(FontWeight.Medium)
              .fontFamily(entry.theme.typography.appFontFamily)
              .fontColor(this.primaryTextColor())
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
              .flexShrink(1)
            if (entry.installedPack) {
              Text('插件')
                .fontSize(AppFontSize.MICRO)
                .fontColor(this.accentColor())
                .padding({ left: AppSpacing.XS, right: AppSpacing.XS, top: 1, bottom: 1 })
                .borderRadius(ThemeRuntime.smallRadius())
                .backgroundColor(ThemeRuntime.inputColor(this.appDarkMode))
                .flexShrink(0)
            }
          }
          Text(this.themeRowSubtitle(entry))
            .fontSize(AppFontSize.CAPTION)
            .fontColor(this.subTextColor())
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
        }
        .layoutWeight(1)
        .alignItems(HorizontalAlign.Start)

        if (this.applyingThemeId === entry.theme.id && !this.isSelected(entry.theme)) {
          Text('应用中')
            .fontSize(AppFontSize.CAPTION)
            .fontColor(this.accentColor())
        } else if (this.isSelected(entry.theme)) {
          Text('使用中')
            .fontSize(AppFontSize.CAPTION)
            .fontWeight(FontWeight.Medium)
            .fontColor(this.accentColor())
        } else {
          SymbolGlyph($r('sys.symbol.chevron_right'))
            .fontSize(16)
            .fontColor([this.subTextColor()])
        }
      }
      .width('100%')
      .padding({ left: AppSpacing.MD, right: AppSpacing.LG, top: AppSpacing.SM, bottom: AppSpacing.SM })
      .accessibilityText(`查看「${entry.theme.name}」详情`)
      .onClick(() => this.openDetailFor(entry))
    }
    .width('100%')
  }

  @Builder
  desktopIconCard() {
    Row({ space: AppSpacing.MD }) {
      Image(AppIconManager.optionById(this.appIconId).preview)
        .width(28)
        .height(28)
        .borderRadius(7)
        .objectFit(ImageFit.Cover)
        .draggable(false)
        .accessibilityText('当前桌面图标')
      Text('桌面图标')
        .fontSize(AppFontSize.BODY_LARGE)
        .fontColor(this.primaryTextColor())
        .layoutWeight(1)
      SymbolGlyph($r('sys.symbol.chevron_right'))
        .fontSize(16)
        .fontColor([this.subTextColor()])
    }
    .width('100%')
    .height(54)
    .padding({ left: AppSpacing.LG, right: AppSpacing.MD })
    .margin({ top: AppSpacing.SM })
    .borderRadius(ThemeRuntime.cardRadius())
    .backgroundColor(this.cardColor())
    .accessibilityRole(AccessibilityRoleType.BUTTON)
    .onClick(() => {
      router.pushUrl({ url: 'pages/AppIconSettings' });
    })
  }

  @Builder
  swatchArt(entry: ThemeListEntry) {
    if (this.swatchImage(entry)) {
      Image(this.swatchImage(entry) as ResourceStr)
        .width('100%')
        .height('100%')
        .objectFit(ImageFit.Cover)
        .draggable(false)
    } else {
      Stack() {
        Image(entry.installedPack?.logo ? entry.installedPack.logo : $r('app.media.icon'))
          .width('46%')
          .aspectRatio(1)
          .objectFit(ImageFit.Contain)
          .draggable(false)
      }
      .width('100%')
      .height('100%')
      .backgroundColor(this.activeVariant(entry.theme).colors.inputColor)
    }
  }

  // ---- 竖向详情预览 ----

  @Builder
  detailOverlay() {
    Stack({ alignContent: Alignment.TopStart }) {
      Column() {
        Swiper() {
          LazyForEach(this.detailPageSource, (page: string) => {
            this.detailPage(this.resolveEntry(ThemeDetailPageSource.themeIdOf(page)))
          }, (page: string) => `detail_${page}`)
        }
        .index(this.detailIndex)
        .indicator(false)
        .loop(false)
        .duration(280)
        .cachedCount(this.detailCachedCount)
        .disableSwipe(this.detailThemeIds.length <= 1)
        .onChange((index: number) => {
          this.detailIndex = index;
          this.syncDetailTopSolid();
        })
        .width('100%')
        .layoutWeight(1)
        ForEach(this.currentDetailEntries(), (entry: ThemeListEntry) => {
          this.detailActionBar(entry)
        }, (entry: ThemeListEntry) => `detail_actions_${this.themeEntryKey(entry)}`)
      }
      .width('100%')
      .height('100%')
      this.detailTopBar()
      if (this.detailFullScene) {
        this.detailFullOverlay()
      }
    }
    .width('100%')
    .height('100%')
    .backgroundColor(this.detailPageColor())
    .transition(TransitionEffect.translate({ y: 64 })
      .combine(TransitionEffect.opacity(0))
      .animation({ duration: 260, curve: Curve.Friction }))
  }

  @Builder
  detailTopBar() {
    Row({ space: AppSpacing.SM }) {
      ImmersiveBackButton({
        iconColor: this.detailTextColor(),
        darkMode: this.variantDark(),
        buttonSize: 40,
        containerWidth: 56,
        materialScale: 0.83,
        compactLayout: true,
        accessibilityLabel: '返回主题',
        onBack: () => this.closeDetail()
      })
      Text(this.detailPositionLabel())
        .fontSize(AppFontSize.CAPTION)
        .fontColor('#FFFFFF')
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .height(28)
        .padding({ left: AppSpacing.MD, right: AppSpacing.MD })
        .borderRadius(14)
        .backgroundColor(DETAIL_SCRIM)
        .flexShrink(1)
      Blank()
      this.detailModeToggle()
    }
    .width('100%')
    .height(PageScaffold.BAR_HEIGHT + this.statusBarHeight)
    .padding({ right: AppSpacing.XL, top: this.statusBarHeight })
    .alignItems(VerticalAlign.Center)
    .backgroundColor(this.detailTopSolid ? this.detailPageColor() : Color.Transparent)
    .animation({ duration: 160, curve: Curve.Friction })
  }

  @Builder
  detailModeToggle() {
    ThemeModeSwitch({
      selectedDark: this.detailDark,
      darkMode: this.detailDark,
      accentColor: this.detailColors().accentColor,
      subTextColor: this.detailColors().subTextColor,
      fallbackColor: this.detailColors().cardColor,
      switchWidth: DETAIL_MODE_SWITCH_WIDTH,
      switchHeight: ImmersiveHeaderAction.SIZE,
      onChange: (dark: boolean) => {
        this.detailDark = dark;
      }
    })
  }

  @Builder
  detailPage(entry: ThemeListEntry) {
    Scroll() {
      Column({ space: AppSpacing.MD }) {
        this.detailHero(entry)
        Column({ space: AppSpacing.MD }) {
          this.detailInfoCard(entry)
          this.detailShelfTitle(entry.theme)
          this.detailSceneCard(entry, 'shelf')
          this.detailSectionTitle(entry.theme, '阅读页')
          this.detailSceneCard(entry, 'reader')
          this.detailSectionTitle(entry.theme, '听书面板')
          this.detailSceneCard(entry, 'listen')
        }
        .width('100%')
        .padding({ left: AppSpacing.LG, right: AppSpacing.LG, bottom: AppSpacing.XXL })
        .alignItems(HorizontalAlign.Start)
      }
      .width('100%')
    }
    .width('100%')
    .height('100%')
    .align(Alignment.TopStart)
    .scrollBar(BarState.Off)
    .edgeEffect(EdgeEffect.Spring)
    .backgroundColor(this.activeVariant(entry.theme).colors.pageColor)
    .onDidScroll(this.detailScrollTracker(entry.theme.id))
  }

  @Builder
  detailHero(entry: ThemeListEntry) {
    Stack({ alignContent: Alignment.BottomStart }) {
      this.swatchArt(entry)
      Column()
        .width('100%')
        .height('60%')
        .linearGradient({ direction: GradientDirection.Bottom, colors: [['#00000000', 0], ['#A6000000', 1]] })
      Column({ space: AppSpacing.SM }) {
        if (entry.installedPack) {
          Text(`主题插件 · ${entry.installedPack.pluginName || entry.installedPack.pluginId}`)
            .fontSize(AppFontSize.CAPTION)
            .fontColor('#E6FFFFFF')
        }
        Text(entry.theme.name)
          .fontSize(30)
          .fontWeight(FontWeight.Bold)
          .fontFamily(entry.theme.typography.appFontFamily)
          .fontColor('#FFFFFF')
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(this.detailHeroDescription(entry))
          .fontSize(AppFontSize.BODY)
          .fontColor('#E6FFFFFF')
          .maxLines(2)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
      }
      .width('100%')
      .padding({ left: AppSpacing.XL, right: AppSpacing.XL, bottom: AppSpacing.XL })
      .alignItems(HorizontalAlign.Start)
    }
    .width('100%')
    .height(this.detailHeroHeight())
  }

  @Builder
  detailInfoCard(entry: ThemeListEntry) {
    Row({ space: AppSpacing.MD }) {
      Image(this.stageIcon(entry))
        .width(44)
        .height(44)
        .borderRadius(11)
        .objectFit(ImageFit.Cover)
        .draggable(false)
        .accessibilityText(this.isSelected(entry.theme) ? '当前桌面图标' : `${entry.theme.name}图标`)
      Column({ space: 2 }) {
        Text(this.detailCaption(entry))
          .fontSize(AppFontSize.BODY_LARGE)
          .fontWeight(FontWeight.Bold)
          .fontColor(this.activeVariant(entry.theme).colors.accentColor)
        Text(this.themeLayoutSummary(entry.theme))
          .fontSize(AppFontSize.CAPTION)
          .fontColor(this.activeVariant(entry.theme).colors.subTextColor)
          .maxLines(2)
      }
      .layoutWeight(1)
      .alignItems(HorizontalAlign.Start)
    }
    .width('100%')
    .padding(AppSpacing.LG)
    .borderRadius(ThemeRuntime.cardRadius())
    .backgroundColor(this.activeVariant(entry.theme).colors.cardColor)
  }

  @Builder
  detailSectionTitle(theme: ThemePack, title: string) {
    Text(title)
      .fontSize(AppFontSize.CAPTION)
      .fontColor(this.activeVariant(theme).colors.subTextColor)
      .padding({ left: AppSpacing.XXS, top: AppSpacing.SM })
  }

  @Builder
  detailShelfTitle(theme: ThemePack) {
    Row() {
      Text('书架与导航')
        .fontSize(AppFontSize.CAPTION)
        .fontColor(this.activeVariant(theme).colors.subTextColor)
      Blank()
      Row({ space: AppSpacing.XXS }) {
        ForEach(DETAIL_SHELF_LAYOUTS, (layout: string) => {
          Text(detailShelfLayoutLabel(layout))
            .fontSize(AppFontSize.CAPTION)
            .fontWeight(this.detailShelfLayout === layout ? FontWeight.Bold : FontWeight.Normal)
            .fontColor(this.detailShelfLayout === layout ? this.activeVariant(theme).colors.accentColor :
              this.activeVariant(theme).colors.subTextColor)
            .height(28)
            .padding({ left: AppSpacing.LG, right: AppSpacing.LG })
            .borderRadius(14)
            .backgroundColor(this.detailShelfLayout === layout ? this.activeVariant(theme).colors.inputColor :
              Color.Transparent)
            .accessibilityText(`预览${detailShelfLayoutLabel(layout)}布局`)
            .accessibilityRole(AccessibilityRoleType.BUTTON)
            .accessibilitySelected(this.detailShelfLayout === layout)
            .onClick(() => {
              this.detailShelfLayout = layout;
            })
        }, (layout: string) => `detail_shelf_layout_${layout}`)
      }
    }
    .width('100%')
    .padding({ left: AppSpacing.XXS, top: AppSpacing.SM })
    .alignItems(VerticalAlign.Center)
  }

  @Builder
  detailSceneCard(entry: ThemeListEntry, scene: string) {
    Stack() {
      this.detailSceneContent(entry, scene, false)
    }
    .width('100%')
    .aspectRatio(DETAIL_SCENE_RATIO)
    .borderRadius(ThemeRuntime.cardRadius())
    .border({ width: 1, color: this.activeVariant(entry.theme).colors.dividerColor })
    .clip(true)
    .accessibilityText(`${scene === 'shelf' ? '书架' : (scene === 'reader' ? '阅读页' : '听书面板')}预览，点按放大`)
    .accessibilityRole(AccessibilityRoleType.BUTTON)
    .onClick(() => {
      this.openDetailFull(scene);
    })
  }

  @Builder
  detailSceneContent(entry: ThemeListEntry, scene: string, full: boolean) {
    if (scene === 'reader') {
      this.detailReaderScene(entry.theme, full)
    } else {
      ThemeDetailScene({
        themePack: entry.theme,
        previewDark: this.variantDark(),
        scene: scene,
        shelfLayout: this.detailShelfLayout,
        ttsThemeId: entry.theme.id,
        homeBackdropThemeId: this.detailBackdropThemeId(entry.theme),
        topInset: full ? this.statusBarHeight : 0,
        bottomInset: full ? this.navBarHeight : 0
      })
    }
  }

  @Builder
  detailReaderScene(theme: ThemePack, full: boolean) {
    Stack({ alignContent: Alignment.TopStart }) {
      ReaderThemeBackground({
        surfaceColor: this.activeVariant(theme).reader.backgroundColor,
        backgroundAssetId: this.activeVariant(theme).reader.backgroundAssetId,
        compact: false
      })
      Column() {
        Row() {
          Text('山野来信')
            .fontSize(AppFontSize.CAPTION)
            .fontColor(this.activeVariant(theme).reader.subTextColor)
          Blank()
          Text('第十二章 灯下')
            .fontSize(AppFontSize.CAPTION)
            .fontColor(this.activeVariant(theme).reader.subTextColor)
        }
        .width('100%')
        .height(DETAIL_READER_BAR_HEIGHT)
        Column() {
          ThemeChapterHeadTitle({
            head: this.detailChapterHead(theme),
            numberText: '第十二章',
            titleSize: DETAIL_READER_TITLE_SIZE,
            fontFamily: theme.typography.appFontFamily,
            titleWeight: FontWeight.Bold
          }) {
            Text(ThemeChapterHeadSampleMetrics.showsNumber(this.detailChapterHead(theme), '第十二章') ?
              '灯下' : '第十二章 灯下')
              .fontSize(DETAIL_READER_TITLE_SIZE)
              .fontWeight(FontWeight.Bold)
              .fontFamily(theme.typography.appFontFamily)
              .fontColor(this.activeVariant(theme).reader.textColor)
              .width('100%')
          }
        }
        .width('100%')
        .height(this.detailReaderTitleHeight(theme))
        .justifyContent(FlexAlign.Center)
        Column() {
          if (this.detailDropCap(theme)) {
            ThemeDropCapParagraph({
              text: READER_PREVIEW_LEAD,
              head: this.detailChapterHead(theme),
              fontSize: DETAIL_READER_FONT_SIZE,
              lineHeight: DETAIL_READER_LINE_HEIGHT,
              fontFamily: theme.typography.appFontFamily,
              textColor: this.activeVariant(theme).reader.textColor,
              capFontFamily: theme.typography.appFontFamily,
              capFontWeight: FontWeight.Bold
            })
          }
          this.readerSampleText(theme, DETAIL_READER_FONT_SIZE, DETAIL_READER_LINE_HEIGHT,
            this.detailReaderLines(theme, full), this.detailDropCap(theme))
        }
        .width('100%')
        .height(this.detailReaderLines(theme, full) * DETAIL_READER_LINE_HEIGHT)
        .alignItems(HorizontalAlign.Start)
        .clip(true)
        Blank()
        Row() {
          Text('21:07 · 电量 82%')
            .fontSize(AppFontSize.CAPTION)
            .fontColor(this.activeVariant(theme).reader.subTextColor)
          Blank()
          Text('12 / 38 · 31.5%')
            .fontSize(AppFontSize.CAPTION)
            .fontColor(this.activeVariant(theme).reader.subTextColor)
        }
        .width('100%')
        .height(DETAIL_READER_BAR_HEIGHT)
      }
      .width('100%')
      .height('100%')
      .padding({
        left: AppSpacing.XXXL,
        right: AppSpacing.XXXL,
        top: (full ? this.statusBarHeight : 0) + AppSpacing.MD,
        bottom: (full ? this.navBarHeight : 0) + AppSpacing.MD
      })
      .alignItems(HorizontalAlign.Start)
    }
    .width('100%')
    .height('100%')
  }

  @Builder
  readerSampleText(theme: ThemePack, fontSize: number, lineHeight: number, maxLines: number, rest: boolean) {
    if (this.themeBubbleFrame(theme)) {
      ForEach([this.frameSampleKey(theme, rest)], (_key: string) => {
        ThemeBubbleFramePreview({
          uri: this.themeBubbleFrame(theme)?.asset ?? '',
          capUri: this.themeBubbleCapUri(theme),
          settings: this.themeBubbleFrameSettings(theme),
          textColor: this.themeRegexPreview(theme).textColor,
          bubbleColor: this.themeRegexPreview(theme).backgroundColor,
          paperColor: '#00000000',
          normalTextColor: this.activeVariant(theme).reader.textColor,
          fontSize: fontSize,
          lineHeight: lineHeight,
          fontFamily: theme.typography.appFontFamily,
          indentChars: 0,
          paddingX: 0,
          paddingY: 0,
          maxLines: maxLines,
          cornerRadius: 0,
          partsProvider: (): BubbleFramePreviewPart[] => this.frameSampleParts(theme, fontSize, rest)
        })
      }, (key: string) => key)
    } else {
      this.readerSampleRichText(theme, fontSize, lineHeight, maxLines, rest)
    }
  }

  @Builder
  readerSampleRichText(theme: ThemePack, fontSize: number, lineHeight: number, maxLines: number, rest: boolean) {
    Text() {
      ForEach(this.previewSegments(rest), (segment: ReaderPreviewSegment) => {
        if (segment.comment) {
          Span('\u00A0')
          this.commentBubbleSpan(theme, segment.text, fontSize * 0.85,
            this.activeVariant(theme).reader.contentTone === 'dark')
        } else if (!segment.emphasis) {
          Span(segment.text)
        } else if (this.themeHasRegexBubbleCap(theme)) {
          ContainerSpan() {
            ImageSpan(ThemeAssetRegistry.regexBubbleCap(this.activeVariant(theme).regexEmphasis.bubbleStyle,
              this.variantDark()))
              .width(fontSize)
              .height(fontSize)
              .objectFit(ImageFit.Contain)
              .verticalAlign(ImageSpanAlignment.CENTER)
            Span(segment.text)
              .fontColor(this.themeRegexPreview(theme).textColor)
              .textShadow(this.themeRegexPreviewShadow(theme))
            ImageSpan(ThemeAssetRegistry.regexBubbleCap(this.activeVariant(theme).regexEmphasis.bubbleStyle,
              this.variantDark()))
              .width(fontSize)
              .height(fontSize)
              .objectFit(ImageFit.Contain)
              .verticalAlign(ImageSpanAlignment.CENTER)
              .rotate({ angle: 180 })
          }
          .textBackgroundStyle(this.themeRegexPreviewBackground(theme))
        } else {
          ContainerSpan() {
            Span(segment.text)
              .fontColor(this.themeRegexPreview(theme).textColor)
              .textShadow(this.themeRegexPreviewShadow(theme))
          }
          .textBackgroundStyle(this.themeRegexPreviewBackground(theme))
        }
      }, (_segment: ReaderPreviewSegment, index: number) =>
        `reader_preview_${theme.id}_${rest ? 'rest' : 'all'}_${index}`)
    }
    .fontSize(fontSize)
    .lineHeight(lineHeight)
    .fontFamily(theme.typography.appFontFamily)
    .fontColor(this.activeVariant(theme).reader.textColor)
    .maxLines(maxLines)
    .textOverflow({ overflow: TextOverflow.Clip })
    .width('100%')
  }

  @Builder
  commentBubbleSpan(theme: ThemePack, label: string, fontSizeVp: number, dark: boolean) {
    if (this.commentBubbleImage(theme, label, fontSizeVp, dark)) {
      ImageSpan((this.commentBubbleImage(theme, label, fontSizeVp, dark) as ReaderCommentBubbleImage).pixelMap)
        .width(this.commentBubbleImageWidth(this.commentBubbleImage(theme, label, fontSizeVp, dark)))
        .height(this.commentBubbleImageHeight(this.commentBubbleImage(theme, label, fontSizeVp, dark)))
        .objectFit(ImageFit.Contain)
        .verticalAlign(ImageSpanAlignment.CENTER)
    }
  }

  @Builder
  detailFullOverlay() {
    ForEach(this.currentDetailEntries(), (entry: ThemeListEntry) => {
      Swiper() {
        ForEach(DETAIL_FULL_SCENES, (scene: string) => {
          Stack() {
            this.detailSceneContent(entry, scene, true)
          }
          .width('100%')
          .height('100%')
        }, (scene: string) => `detail_full_scene_${scene}`)
      }
      .index(Math.max(0, DETAIL_FULL_SCENES.indexOf(this.detailFullScene)))
      .indicator(false)
      .loop(false)
      .duration(280)
      .onChange((index: number) => {
        this.detailFullScene = DETAIL_FULL_SCENES[index];
      })
      .width('100%')
      .height('100%')
      .backgroundColor(this.activeVariant(entry.theme).colors.pageColor)
      .accessibilityText('全屏预览，点按退出')
      .onClick(() => {
        this.detailFullScene = '';
      })
      .transition(TransitionEffect.OPACITY.animation({ duration: 180, curve: Curve.Friction }))
    }, (entry: ThemeListEntry) => `detail_full_${this.themeEntryKey(entry)}`)
  }

  @Builder
  detailActionBar(entry: ThemeListEntry) {
    Column() {
      Button(this.isSelected(entry.theme) ? '正在使用' :
        (this.applyingThemeId === entry.theme.id ? '应用中…' : '应用主题'), { type: ButtonType.Normal })
        .width('100%')
        .height(44)
        .borderRadius(Math.max(8, entry.theme.radius.button))
        .fontSize(AppFontSize.BODY_LARGE)
        .fontWeight(FontWeight.Medium)
        .fontColor(this.isSelected(entry.theme) ? this.activeVariant(entry.theme).colors.subTextColor :
          ThemeRuntime.onAccentColor(this.activeVariant(entry.theme).colors.buttonColor))
        .backgroundColor(this.isSelected(entry.theme) ? this.activeVariant(entry.theme).colors.inputColor :
          this.activeVariant(entry.theme).colors.buttonColor)
        .enabled(!this.isSelected(entry.theme) && !this.applyingThemeId)
        .onClick(() => {
          this.selectTheme(entry.theme.id);
        })
    }
    .width('100%')
    .padding({
      left: AppSpacing.LG,
      right: AppSpacing.LG,
      top: AppSpacing.MD,
      bottom: Math.max(AppSpacing.LG, this.navBarHeight + AppSpacing.SM)
    })
    .backgroundColor(this.activeVariant(entry.theme).colors.pageColor)
    .border({ width: { top: 0.5 }, color: this.activeVariant(entry.theme).colors.dividerColor })
  }

  // ---- 弹窗 ----

  @Builder
  themeApplyDialog() {
    Column({ space: AppSpacing.LG }) {
      Text(`应用「${this.applyDialogThemeName}」`)
        .fontSize(AppFontSize.SUBTITLE)
        .fontWeight(FontWeight.Bold)
        .fontColor(this.primaryTextColor())
      Text('选择要随主题一起应用的内容，关闭的选项会保留当前设置。')
        .fontSize(AppFontSize.BODY)
        .fontColor(this.subTextColor())
        .width('100%')
      if (this.applyDialogFirstUse) {
        this.themeApplyToggleRow('layout')
      }
      if (this.applyDialogHasCover) {
        this.themeApplyToggleRow('cover')
      }
      if (this.applyDialogHasFrame) {
        this.themeApplyToggleRow('frame')
      }
      if (AppIconManager.OPTIONS.length > 1) {
        this.themeApplyToggleRow('icon')
      }
      Row({ space: AppSpacing.LG }) {
        Button('取消', { type: ButtonType.Normal })
          .layoutWeight(1)
          .height(42)
          .borderRadius(ThemeRuntime.buttonRadius())
          .backgroundColor(DialogStyle.fill('cancel', this.appDarkMode))
          .fontColor(this.primaryTextColor())
          .onClick(() => this.cancelThemeApply())
        Button('应用', { type: ButtonType.Normal })
          .layoutWeight(1)
          .height(42)
          .borderRadius(ThemeRuntime.buttonRadius())
          .backgroundColor(DialogStyle.fill('primary', this.appDarkMode))
          .fontColor(DialogStyle.text('primary', this.appDarkMode))
          .onClick(() => this.confirmThemeApply())
      }
      .width('100%')
    }
    .width('100%')
    .padding(AppSpacing.XXL)
  }

  @Builder
  themeApplyToggleRow(category: string) {
    Row({ space: AppSpacing.LG }) {
      Column({ space: AppSpacing.XXS }) {
        Text(category === 'layout' ? '使用主题预设排版' : category === 'cover' ? '应用主题封面' :
          category === 'frame' ? '应用主题边框' : '应用主题图标')
          .fontSize(AppFontSize.BODY_LARGE)
          .fontColor(this.primaryTextColor())
        Text(category === 'layout' ? (this.applyDialogApplyLayout ? this.applyDialogLayoutOnHint :
          this.applyDialogLayoutOffHint) : category === 'cover' ? '书架换成主题的封面' :
          category === 'frame' ? '书架上的封面套上主题边框，原有封面也套' : AppIconManager.isSupported() ?
          '桌面图标同步更换为主题图标' : AppIconManager.UNSUPPORTED_MESSAGE)
          .fontSize(AppFontSize.CAPTION)
          .fontColor(this.subTextColor())
      }
      .layoutWeight(1)
      .alignItems(HorizontalAlign.Start)

      AdaptiveSwitch({
        isOn: category === 'layout' ? this.applyDialogApplyLayout :
          category === 'cover' ? this.applyDialogApplyCover :
          category === 'frame' ? this.applyDialogApplyFrame : this.applyDialogApplyIcon,
        onChange: (enabled: boolean) => {
          if (category === 'layout') {
            this.applyDialogApplyLayout = enabled;
          } else if (category === 'cover') {
            this.applyDialogApplyCover = enabled;
          } else if (category === 'frame') {
            this.applyDialogApplyFrame = enabled;
          } else {
            this.applyDialogApplyIcon = enabled;
          }
        }
      })
    }
    .width('100%')
    .padding({ top: AppSpacing.XXS, bottom: AppSpacing.XXS })
    .alignItems(VerticalAlign.Center)
  }

  syncShowThemeApplyDialog(): void {
    this.themeApplyDialogSession.sync(this.getUIContext(), this.showThemeApplyDialog, (): void => {
      this.themeApplyDialog();
    }, {
      autoCancel: true,
      maskColor: ThemeRuntime.scrimColor(this.appDarkMode),
      warnTag: '显示应用主题弹窗失败:',
      onDismiss: (): void => {
        this.cancelThemeApply();
      }
    });
  }

  @Builder
  startupTextDialog() {
    Column({ space: AppSpacing.LG }) {
      Text(`编辑「${BuiltinThemeRegistry.findById(this.startupTextThemeId).name}」启动文案`)
        .fontSize(AppFontSize.SUBTITLE)
        .fontWeight(FontWeight.Bold)
        .fontColor(this.primaryTextColor())
      Column({ space: AppSpacing.SM }) {
        Text('主标题')
          .fontSize(AppFontSize.CAPTION)
          .fontColor(this.subTextColor())
          .width('100%')
        TextInput({ placeholder: '可留空', text: this.startupTextTitle })
          .width('100%')
          .height(42)
          .maxLength(24)
          .fontColor(this.primaryTextColor())
          .placeholderColor(this.subTextColor())
          .backgroundColor(DialogStyle.rowFill(this.appDarkMode))
          .borderRadius(ThemeRuntime.mediumRadius())
          .onChange((value: string) => {
            this.startupTextTitle = value;
          })
      }
      .width('100%')
      .alignItems(HorizontalAlign.Start)
      Column({ space: AppSpacing.SM }) {
        Text('副标题')
          .fontSize(AppFontSize.CAPTION)
          .fontColor(this.subTextColor())
          .width('100%')
        TextInput({ placeholder: '可留空', text: this.startupTextSubtitle })
          .width('100%')
          .height(42)
          .maxLength(48)
          .fontColor(this.primaryTextColor())
          .placeholderColor(this.subTextColor())
          .backgroundColor(DialogStyle.rowFill(this.appDarkMode))
          .borderRadius(ThemeRuntime.mediumRadius())
          .onChange((value: string) => {
            this.startupTextSubtitle = value;
          })
      }
      .width('100%')
      .alignItems(HorizontalAlign.Start)
      Button('恢复默认文案', { type: ButtonType.Normal })
        .height(34)
        .borderRadius(ThemeRuntime.buttonRadius())
        .fontSize(AppFontSize.CAPTION)
        .fontColor(this.accentColor())
        .backgroundColor(DialogStyle.fill('cancel', this.appDarkMode))
        .onClick(() => {
          this.startupTextTitle = '开源轻页';
          this.startupTextSubtitle = StartupCoverTextStore.defaultSubtitle(this.startupTextThemeId);
        })
      Row({ space: AppSpacing.LG }) {
        Button('取消', { type: ButtonType.Normal })
          .layoutWeight(1)
          .height(42)
          .borderRadius(ThemeRuntime.buttonRadius())
          .backgroundColor(DialogStyle.fill('cancel', this.appDarkMode))
          .fontColor(this.primaryTextColor())
          .onClick(() => this.closeStartupTextDialog())
        Button('保存', { type: ButtonType.Normal })
          .layoutWeight(1)
          .height(42)
          .borderRadius(ThemeRuntime.buttonRadius())
          .backgroundColor(DialogStyle.fill('primary', this.appDarkMode))
          .fontColor(DialogStyle.text('primary', this.appDarkMode))
          .onClick(() => this.saveStartupText())
      }
      .width('100%')
    }
    .width('100%')
    .padding(AppSpacing.XXL)
  }

  syncShowStartupTextDialog(): void {
    this.startupTextDialogSession.sync(this.getUIContext(), this.showStartupTextDialog, (): void => {
      this.startupTextDialog();
    }, {
      autoCancel: true,
      maskColor: ThemeRuntime.scrimColor(this.appDarkMode),
      warnTag: '显示启动文字弹窗失败:',
      onDismiss: (): void => {
        this.closeStartupTextDialog();
      }
    });
  }

  // ---- 数据与交互 ----

  openThemePluginManager(): void {
    router.pushUrl({
      url: 'pages/PluginManager',
      params: { category: 'theme' }
    });
  }

  async loadThemeSettings(): Promise<void> {
    try {
      const settings = await AppThemeSettingsStore.load(getContext(this));
      const theme = BuiltinThemeRegistry.findById(settings.themeId);
      if (settings.themeBookCoverEnabled && !this.themeHasBookCover(theme)) {
        settings.themeBookCoverEnabled = false;
        await AppThemeSettingsStore.save(getContext(this), settings);
      }
      AppThemeSettingsStore.applyToStorage(settings);
      this.appThemeId = settings.themeId;
      this.themeBookCoverEnabled = settings.themeBookCoverEnabled;
      this.themeBookFrameEnabled = settings.themeBookFrameEnabled;
      const readerSettings = await ReaderSettingsStore.load(getContext(this));
      ReaderSettingsStore.applyToStorage(readerSettings);
    } catch (e) {
      console.warn('加载主题设置失败:', e);
    }
  }

  async loadAppIconSetting(): Promise<void> {
    try {
      const iconSettings = await AppIconSettingsStore.load(getContext(this));
      AppIconSettingsStore.applyToStorage(iconSettings);
      this.appIconId = iconSettings.iconId;
    } catch (e) {
      console.warn('加载桌面图标设置失败:', e);
    }
  }

  async refreshLayoutSummaries(): Promise<void> {
    try {
      const follows = await ReaderSettingsStore.typographyFollowsTheme(getContext(this));
      const summaries = new Map<string, string>();
      for (const entry of this.allThemeEntries()) {
        const profileId = ReaderSettingsStore.profileIdFor(entry.theme.id, '');
        if (!await ReaderSettingsStore.hasThemeTypography(getContext(this), profileId)) continue;
        const profile = await ReaderSettingsStore.loadProfile(getContext(this), profileId);
        summaries.set(profileId, `排版：字号 ${profile.fontSize} · 行距 ${profile.lineHeight} · ` +
          `边距 ${profile.marginLeft}/${profile.marginRight}`);
      }
      this.typographyFollowsTheme = follows;
      this.boundLayoutSummaries = summaries;
      this.boundLayoutRevision++;
    } catch (e) {
      console.warn('加载主题排版摘要失败:', e);
    }
  }

  pluginThemeEntries(): ThemeListEntry[] {
    const _rev = this.installedThemePacksRevision + this.pluginRegistryRevision;
    return ThemePackRegistry.all().map((installed: InstalledThemePack): ThemeListEntry =>
      new ThemeListEntry(BuiltinThemeRegistry.cloneTheme(installed.pack), installed));
  }

  allThemeEntries(): ThemeListEntry[] {
    const entries: ThemeListEntry[] = BuiltinThemeRegistry.all().map((theme: ThemePack): ThemeListEntry =>
      new ThemeListEntry(theme, null));
    for (const pluginEntry of this.pluginThemeEntries()) {
      entries.push(pluginEntry);
    }
    return entries;
  }

  currentThemeEntries(): ThemeListEntry[] {
    const _rev = this.themeRevision + this.installedThemePacksRevision + this.pluginRegistryRevision;
    const activeId = BuiltinThemeRegistry.normalizeId(this.appThemeId);
    const installed = ThemePackRegistry.isPackId(activeId) ? ThemePackRegistry.get(activeId) : null;
    const theme = installed ? BuiltinThemeRegistry.cloneTheme(installed.pack) : BuiltinThemeRegistry.findById(activeId);
    return [new ThemeListEntry(theme, installed)];
  }

  resolveEntry(themeId: string): ThemeListEntry {
    const installed = ThemePackRegistry.isPackId(themeId) ? ThemePackRegistry.get(themeId) : null;
    if (installed) {
      return new ThemeListEntry(BuiltinThemeRegistry.cloneTheme(installed.pack), installed);
    }
    return new ThemeListEntry(BuiltinThemeRegistry.findById(themeId), null);
  }

  async selectTheme(themeId: string, askApplyOptions: boolean = true): Promise<void> {
    if (this.applyingThemeId) return;
    if (themeId === this.appThemeId) return;
    this.applyingThemeId = themeId;
    try {
      const theme = BuiltinThemeRegistry.findById(themeId);
      const previous: AppThemeSettings = await AppThemeSettingsStore.load(getContext(this));
      const targetProfileId = ReaderSettingsStore.profileIdFor(themeId, '');
      const firstUse = await ReaderSettingsStore.typographyFollowsTheme(getContext(this)) &&
        !await ReaderSettingsStore.hasThemeTypography(getContext(this), targetProfileId);
      const currentReader = await ReaderSettingsStore.load(getContext(this));
      const choice: ThemeApplyChoice | null = askApplyOptions ?
        await this.promptThemeApplyOptions(theme, firstUse, currentReader) : ThemeApplyChoice.preserve();
      if (!choice) return;

      const previousProfileId = ReaderSettingsStore.activeProfileId();
      const settings: AppThemeSettings = AppThemeSettingsStore.activateTheme(themeId, previous);
      settings.themeBookCoverEnabled = choice.applyCover;
      settings.themeBookFrameEnabled = choice.applyFrame;
      AppThemeSettingsStore.applyToStorage(settings);
      await AppThemeSettingsStore.save(getContext(this), settings);
      this.appThemeId = settings.themeId;
      this.themeBookCoverEnabled = settings.themeBookCoverEnabled;
      this.themeBookFrameEnabled = settings.themeBookFrameEnabled;
      await ThemeRecentStore.record(getContext(this), themeId).catch(() => {});

      const readerSettings = await ReaderSettingsStore.switchThemeProfile(getContext(this), previousProfileId,
        ReaderSettingsStore.profileIdFor(settings.themeId, ''));
      if (firstUse && choice.usePresetLayout) {
        const layout = theme.readerLayout;
        await ReaderSettingsStore.restoreThemePreset(getContext(this), layout.fontSize, layout.lineHeight,
          layout.paragraphSpacing, layout.marginLeft, layout.marginRight, layout.marginTop, layout.marginBottom,
          layout.letterSpacing);
      }
      await ReaderSettingsStore.saveThemeSettings(getContext(this), ReaderThemeHelper.APP_THEME_INDEX,
        ReaderThemeHelper.APP_THEME_INDEX, readerSettings.lightCustomThemeBackgroundColor,
        readerSettings.lightCustomThemeTextColor, readerSettings.darkCustomThemeBackgroundColor,
        readerSettings.darkCustomThemeTextColor, this.appDarkMode, readerSettings.customThemesRaw);
      this.readerLightThemeIndex = ReaderThemeHelper.APP_THEME_INDEX;
      this.readerDarkThemeIndex = ReaderThemeHelper.APP_THEME_INDEX;

      await ReaderFontBootstrap.registerThemeFontFromSettings(getContext(this), this.getUIContext());
      ReaderFontBootstrap.applyApplicationFont(getContext(this), 'theme-settings');
      RecentReadCardUpdater.reload(getContext(this) as common.UIAbilityContext).catch(() => {});
      this.syncBars();

      let iconNotice = '';
      if (choice.applyIcon) {
        if (!AppIconManager.isSupported()) {
          iconNotice = `；桌面图标未更换，${AppIconManager.UNSUPPORTED_MESSAGE}`;
        } else {
          try {
            await AppIconManager.applyIcon(getContext(this), AppIconManager.optionForTheme(theme.id));
          } catch (error) {
            console.warn('应用主题桌面图标失败:', error);
            iconNotice = AppIconManager.isSetFailed(error) ?
              '；桌面图标未更换，可能是系统主题替换了本应用图标' : '；桌面图标切换失败，可在图标设置中重试';
          }
        }
      }
      const layoutNotice = !firstUse ? '' : choice.usePresetLayout ? '，使用主题预设排版' : '，沿用当前排版';
      HdsFeedback.showToast(`已应用「${theme.name}」主题${layoutNotice}${iconNotice}`);
      this.refreshLayoutSummaries();
    } catch (e) {
      console.error('应用主题失败:', e);
      HdsFeedback.showToast('应用主题失败，请稍后重试');
    } finally {
      this.applyingThemeId = '';
    }
  }

  promptThemeApplyOptions(theme: ThemePack, firstUse: boolean,
    currentReader: ReaderSettings): Promise<ThemeApplyChoice | null> {
    this.applyDialogThemeName = theme.name;
    this.applyDialogHasCover = this.themeHasBookCover(theme);
    this.applyDialogHasFrame = this.themeHasShelfFrame(theme);
    this.applyDialogFirstUse = firstUse;
    if (!firstUse && !this.applyDialogHasCover && !this.applyDialogHasFrame && AppIconManager.OPTIONS.length <= 1) {
      return Promise.resolve(ThemeApplyChoice.preserve());
    }
    if (firstUse) {
      const preset = theme.readerLayout;
      this.applyDialogLayoutOnHint = `第一次使用这套主题，排版换成主题预设：${this.layoutSummary(preset.fontSize,
        preset.lineHeight, preset.paragraphSpacing, preset.marginLeft, preset.marginRight)}`;
      this.applyDialogLayoutOffHint = `第一次使用这套主题，沿用当前排版：${this.layoutSummary(
        currentReader.fontSize, currentReader.lineHeight, currentReader.paragraphSpacing, currentReader.marginLeft,
        currentReader.marginRight)}`;
      this.applyDialogApplyLayout = false;
    }
    this.applyDialogApplyCover = this.applyDialogHasCover && theme.id !== ThemeIds.PLAIN_DEFAULT;
    this.applyDialogApplyFrame = this.applyDialogHasFrame && theme.id !== ThemeIds.PLAIN_DEFAULT;
    this.applyDialogApplyIcon = false;
    this.showThemeApplyDialog = true;
    return new Promise<ThemeApplyChoice | null>((resolve: (choice: ThemeApplyChoice | null) => void) => {
      this.pendingApplyChoice = resolve;
    });
  }

  confirmThemeApply(): void {
    const choice = new ThemeApplyChoice();
    choice.usePresetLayout = this.applyDialogFirstUse && this.applyDialogApplyLayout;
    choice.applyCover = this.applyDialogHasCover && this.applyDialogApplyCover;
    choice.applyFrame = this.applyDialogHasFrame && this.applyDialogApplyFrame;
    choice.applyIcon = this.applyDialogApplyIcon;
    const resolve = this.pendingApplyChoice;
    this.closeThemeApplyDialog();
    if (resolve) resolve(choice);
  }

  cancelThemeApply(): void {
    const resolve = this.pendingApplyChoice;
    this.closeThemeApplyDialog();
    if (resolve) resolve(null);
  }

  closeThemeApplyDialog(): void {
    this.showThemeApplyDialog = false;
    this.pendingApplyChoice = null;
    this.applyDialogThemeName = '';
    this.applyDialogLayoutOnHint = '';
    this.applyDialogLayoutOffHint = '';
    this.applyDialogFirstUse = false;
    this.applyDialogHasCover = false;
    this.applyDialogHasFrame = false;
  }

  async setThemeBookCoverEnabled(enabled: boolean): Promise<void> {
    try {
      const settings = await AppThemeSettingsStore.load(getContext(this));
      settings.themeBookCoverEnabled = enabled;
      AppThemeSettingsStore.applyToStorage(settings);
      await AppThemeSettingsStore.save(getContext(this), settings);
      this.themeBookCoverEnabled = enabled;
      HdsFeedback.showToast(enabled ? '已启用主题封面' : '已恢复图书原封面');
    } catch (e) {
      console.error('保存主题封面设置失败:', e);
      HdsFeedback.showToast('保存主题封面设置失败');
    }
  }

  async setThemeBookFrameEnabled(enabled: boolean): Promise<void> {
    try {
      const settings = await AppThemeSettingsStore.load(getContext(this));
      settings.themeBookFrameEnabled = enabled;
      AppThemeSettingsStore.applyToStorage(settings);
      await AppThemeSettingsStore.save(getContext(this), settings);
      this.themeBookFrameEnabled = enabled;
      HdsFeedback.showToast(enabled ? '已启用主题边框' : '已去掉主题边框');
    } catch (e) {
      console.error('保存主题边框设置失败:', e);
      HdsFeedback.showToast('保存主题边框设置失败');
    }
  }

  openStartupTextDialog(themeId: string): void {
    if (themeId === ThemeIds.PLAIN_DEFAULT) return;
    this.startupTextThemeId = themeId;
    this.startupTextTitle = StartupCoverTextStore.title(themeId, '开源轻页');
    this.startupTextSubtitle = StartupCoverTextStore.subtitle(
      themeId, StartupCoverTextStore.defaultSubtitle(themeId));
    this.showStartupTextDialog = true;
  }

  closeStartupTextDialog(): void {
    this.showStartupTextDialog = false;
    this.startupTextThemeId = '';
    this.startupTextTitle = '';
    this.startupTextSubtitle = '';
  }

  async saveStartupText(): Promise<void> {
    if (!this.startupTextThemeId) return;
    try {
      await StartupCoverTextStore.update(getContext(this), this.startupTextThemeId,
        this.startupTextTitle, this.startupTextSubtitle);
      this.closeStartupTextDialog();
      HdsFeedback.showToast('启动文案已更新');
    } catch (e) {
      console.error('保存启动文案失败:', e);
      HdsFeedback.showToast('保存启动文案失败，请重试');
    }
  }

  // ---- 详情页与预览辅助 ----

  openDetailFor(entry: ThemeListEntry): void {
    const ids = this.allThemeEntries().map((item: ThemeListEntry): string => item.theme.id);
    const index = ids.indexOf(entry.theme.id);
    this.detailDark = this.appDarkMode;
    this.detailThemeIds = index >= 0 ? ids : [entry.theme.id];
    this.detailIndex = Math.max(0, index);
    this.detailOffsets.clear();
    this.detailTopSolid = false;
    this.detailFullScene = '';
    this.detailShelfLayout = this.currentShelfLayout();
    this.detailCachedCount = 0;
    this.detailOpen = true;
    this.syncDetailPages();
    clearTimeout(this.detailCacheTimer);
    this.detailCacheTimer = setTimeout(() => {
      this.detailCacheTimer = -1;
      if (this.detailOpen) this.detailCachedCount = 1;
    }, 320);
  }

  syncDetailPages(): void {
    if (!this.detailOpen) return;
    const dark = this.variantDark() ? 'dark' : 'light';
    this.detailPageSource.replace(this.detailThemeIds.map((id: string): string =>
      `${id}|${dark}_${this.installedThemePacksRevision}_${this.pluginRegistryRevision}`));
  }

  closeDetail(): void {
    this.detailFullScene = '';
    this.detailOpen = false;
  }

  openDetailFull(scene: string): void {
    this.detailFullScene = scene;
    HdsFeedback.showToast('左右滑动换画面，点按退出');
  }

  currentDetailEntries(): ThemeListEntry[] {
    if (!this.detailOpen || this.detailThemeIds.length === 0) return [];
    const id = this.detailThemeIds[Math.min(this.detailIndex, this.detailThemeIds.length - 1)];
    return [this.resolveEntry(id)];
  }

  detailPageColor(): string {
    const entries = this.currentDetailEntries();
    return entries.length > 0 ? this.activeVariant(entries[0].theme).colors.pageColor : this.pageColor();
  }

  detailTextColor(): string {
    const entries = this.currentDetailEntries();
    return entries.length > 0 ? this.activeVariant(entries[0].theme).colors.primaryTextColor : this.primaryTextColor();
  }

  detailColors(): ThemeColorTokens {
    const entries = this.currentDetailEntries();
    if (entries.length > 0) return this.activeVariant(entries[0].theme).colors;
    const colors = new ThemeColorTokens();
    colors.accentColor = ThemeRuntime.accentColor(this.detailDark);
    colors.subTextColor = ThemeRuntime.subTextColor(this.detailDark);
    colors.cardColor = ThemeRuntime.cardColor(this.detailDark);
    return colors;
  }

  detailPositionLabel(): string {
    if (this.detailThemeIds.length <= 1) return '主题预览';
    return `主题预览 ${this.detailIndex + 1} / ${this.detailThemeIds.length}`;
  }

  detailHeroHeight(): number {
    return Math.min(this.viewportWidth * 1.3, this.viewportHeight * 0.56);
  }

  detailScrollTracker(key: string): (xOffset: number, yOffset: number) => void {
    return (_xOffset: number, yOffset: number): void => {
      this.detailOffsets.set(key, (this.detailOffsets.get(key) || 0) + yOffset);
      if (key === this.detailThemeIds[this.detailIndex]) this.syncDetailTopSolid();
    };
  }

  syncDetailTopSolid(): void {
    const offset = this.detailOffsets.get(this.detailThemeIds[this.detailIndex] || '') || 0;
    const solid = offset > this.detailHeroHeight() - PageScaffold.BAR_HEIGHT - this.statusBarHeight;
    if (solid !== this.detailTopSolid) this.detailTopSolid = solid;
  }

  detailHeroDescription(entry: ThemeListEntry): string {
    if (entry.theme.description) return entry.theme.description;
    if (entry.installedPack?.author) return `作者：${entry.installedPack.author}`;
    return '来自主题插件';
  }

  detailCaption(entry: ThemeListEntry): string {
    const source = entry.installedPack ?
      (entry.installedPack.author ? `插件主题 · ${entry.installedPack.author}` :
        `插件主题 · ${entry.installedPack.pluginName || entry.installedPack.pluginId}`) :
      '内置默认主题';
    return this.isSelected(entry.theme) ? `正在使用 · ${source}` : source;
  }

  themeRowSubtitle(entry: ThemeListEntry): string {
    if (entry.installedPack) {
      const parts: string[] = [];
      if (entry.installedPack.author) parts.push(entry.installedPack.author);
      if (entry.installedPack.pluginName) parts.push(entry.installedPack.pluginName);
      if (entry.installedPack.version) parts.push(`v${entry.installedPack.version}`);
      return parts.length > 0 ? parts.join(' · ') : (entry.theme.description || '主题插件');
    }
    return entry.theme.description || '内置默认主题';
  }

  themeLayoutSummary(theme: ThemePack): string {
    if (!this.typographyFollowsTheme) return '排版不跟随主题，所有主题共用当前排版和翻页设置';
    const saved = this.boundLayoutRevision >= 0 ?
      this.boundLayoutSummaries.get(ReaderSettingsStore.profileIdFor(theme.id, '')) : undefined;
    return saved ?? `预设排版：字号 ${theme.readerLayout.fontSize} · 行距 ${theme.readerLayout.lineHeight} · ` +
      `边距 ${theme.readerLayout.marginLeft}/${theme.readerLayout.marginRight}`;
  }

  layoutSummary(fontSize: number, lineHeight: number, paragraphSpacing: number, marginLeft: number,
    marginRight: number): string {
    return `字号 ${fontSize} · 行距 ${lineHeight} · 段距 ${paragraphSpacing} · 边距 ${marginLeft}/${marginRight}`;
  }

  currentShelfLayout(): string {
    const layout = AppStorage.get<string>('bookshelfLayoutMode') ?? '';
    return DETAIL_SHELF_LAYOUTS.indexOf(layout) >= 0 ? layout : 'companion';
  }

  detailBackdropThemeId(theme: ThemePack): string {
    if (AppStorage.get<boolean>(ThemeRuntime.KEY_HOME_BACKDROP_ENABLED) === false) return '';
    return theme.id;
  }

  detailChapterHead(theme: ThemePack): ThemePackageChapterHead {
    return normalizeChapterHead(this.activeVariant(theme).regexEmphasis.chapterHead);
  }

  detailDropCap(theme: ThemePack): boolean {
    return ThemeChapterHeadSampleMetrics.dropCapApplies(this.detailChapterHead(theme), READER_PREVIEW_LEAD);
  }

  detailReaderTitleHeight(theme: ThemePack): number {
    const estimate = ThemeChapterHeadSampleMetrics.estimateHeight(this.detailChapterHead(theme),
      DETAIL_READER_TITLE_SIZE, '第十二章');
    return Math.max(DETAIL_READER_TITLE_HEIGHT, Math.ceil(estimate + AppSpacing.LG));
  }

  detailReaderLines(theme: ThemePack, full: boolean): number {
    const height = full ? this.viewportHeight - this.statusBarHeight - this.navBarHeight :
      (this.viewportWidth - AppSpacing.LG * 2) / DETAIL_SCENE_RATIO;
    const fixed = AppSpacing.MD * 2 + DETAIL_READER_BAR_HEIGHT * 2 + this.detailReaderTitleHeight(theme) +
      AppSpacing.MD;
    return Math.max(4, Math.floor((height - fixed) / DETAIL_READER_LINE_HEIGHT));
  }

  stageIcon(entry: ThemeListEntry): ResourceStr {
    if (this.isSelected(entry.theme)) return AppIconManager.optionById(this.appIconId).preview;
    if (entry.installedPack?.logo) return entry.installedPack.logo;
    return AppIconManager.optionForTheme(entry.theme.id).preview;
  }

  swatchImage(entry: ThemeListEntry): ResourceStr | null {
    if (entry.installedPack?.preview) return entry.installedPack.preview;
    const styleId = entry.theme.startup.styleId;
    if (!styleId || styleId === ThemeIds.PLAIN_DEFAULT) return null;
    return ThemeAssetRegistry.startupBackground(styleId, this.variantDark());
  }

  currentHasCoverSetting(): boolean {
    return this.themeHasBookCover(BuiltinThemeRegistry.findById(this.appThemeId));
  }

  currentHasFrameSetting(): boolean {
    return this.themeHasShelfFrame(BuiltinThemeRegistry.findById(this.appThemeId));
  }

  currentCanEditStartupText(): boolean {
    const id = BuiltinThemeRegistry.normalizeId(this.appThemeId);
    if (id === ThemeIds.PLAIN_DEFAULT) return false;
    return !!ThemeAssetRegistry.startupBackground(id, false) || !!ThemeAssetRegistry.startupBackground(id, true);
  }

  themeHasBookCover(theme: ThemePack): boolean {
    return !!theme.book.coverAssetId &&
      ThemeAssetRegistry.themeBookCovers(theme.book.coverAssetId, this.variantDark()).length > 0;
  }

  themeHasShelfFrame(theme: ThemePack): boolean {
    const frameId = theme.book.shelfFrameAssetId;
    return !!frameId && (!!ThemeAssetRegistry.themeShelfFrame(frameId, false) ||
      !!ThemeAssetRegistry.themeShelfFrame(frameId, true));
  }

  isSelected(theme: ThemePack): boolean {
    const activeId = BuiltinThemeRegistry.normalizeId(this.appThemeId);
    if (ThemePackRegistry.isPackId(activeId) && !ThemePackRegistry.has(activeId)) {
      return theme.id === BuiltinThemeRegistry.DEFAULT_THEME_ID;
    }
    return theme.id === activeId;
  }

  themeRowCanApply(entry: ThemeListEntry): boolean {
    return !this.isSelected(entry.theme) && this.applyingThemeId !== entry.theme.id;
  }

  themeRowState(entry: ThemeListEntry): string {
    if (this.applyingThemeId === entry.theme.id && !this.isSelected(entry.theme)) return 'applying';
    return this.isSelected(entry.theme) ? 'selected' : 'idle';
  }

  themeEntryKey(entry: ThemeListEntry): string {
    return `${entry.theme.id}_${this.variantDark() ? 'dark' : 'light'}_${this.installedThemePacksRevision}_${this.pluginRegistryRevision}`;
  }

  variantDark(): boolean {
    return this.detailOpen ? this.detailDark : this.appDarkMode;
  }

  activeVariant(theme: ThemePack): ThemeVariant {
    return this.variantDark() ? theme.dark : theme.light;
  }

  // ---- 正文气泡与段评气泡渲染 ----

  previewSegments(rest: boolean): ReaderPreviewSegment[] {
    return rest ? READER_PREVIEW_REST : READER_PREVIEW_SEGMENTS;
  }

  themeBubbleFrame(theme: ThemePack): ResolvedBubbleFrame | null {
    const style = this.themeRegexPreview(theme);
    if (style.mode === 'none' || !style.bubbleDecorationEnabled) return null;
    return ThemePackRegistry.bubbleFrame(this.activeVariant(theme).regexEmphasis.bubbleStyle, this.variantDark());
  }

  themeBubbleCapUri(theme: ThemePack): string {
    if (!this.themeHasRegexBubbleCap(theme)) return '';
    const cap = ThemeAssetRegistry.regexBubbleCap(this.activeVariant(theme).regexEmphasis.bubbleStyle,
      this.variantDark());
    return typeof cap === 'string' ? cap : '';
  }

  themeBubbleFrameSettings(theme: ThemePack): ThemePackageBubble {
    const settings = new ThemePackageBubble();
    const frame = this.themeBubbleFrame(theme);
    if (!frame) return settings;
    settings.frameSlice = frame.slice;
    settings.frameRepeat = frame.round ? BubbleFrameRepeat.ROUND : '';
    settings.frameBreak = frame.cut ? BubbleFrameBreak.CUT : '';
    settings.frameTint = frame.tint;
    return settings;
  }

  frameSampleKey(theme: ThemePack, rest: boolean): string {
    return `reader_frame_sample_${theme.id}_${this.activeVariant(theme).reader.contentTone}_` +
      `${this.activeVariant(theme).regexEmphasis.bubbleStyle}_${rest ? 'rest' : 'all'}`;
  }

  frameSampleParts(theme: ThemePack, fontSize: number, rest: boolean): BubbleFramePreviewPart[] {
    const dark = this.activeVariant(theme).reader.contentTone === 'dark';
    const parts: BubbleFramePreviewPart[] = [];
    for (const segment of this.previewSegments(rest)) {
      if (!segment.comment) {
        parts.push(new BubbleFramePreviewPart(segment.text, segment.emphasis));
        continue;
      }
      const image = this.commentBubbleImage(theme, segment.text, fontSize * 0.85, dark);
      if (!image) continue;
      parts.push(new BubbleFramePreviewPart(' ', false));
      parts.push(BubbleFramePreviewPart.inlineImage(image.pixelMap, this.commentBubbleImageWidth(image),
        this.commentBubbleImageHeight(image)));
    }
    return parts;
  }

  themeHasRegexBubbleCap(theme: ThemePack): boolean {
    return ThemeAssetRegistry.hasRegexBubbleCap(this.activeVariant(theme).regexEmphasis.bubbleStyle,
      this.variantDark());
  }

  themeEmphasisContext(theme: ThemePack, mode: string): ReaderRegexEmphasisContext {
    const variant = this.activeVariant(theme);
    const context = new ReaderRegexEmphasisContext();
    context.inheritedMode = mode;
    context.inheritedBubbleStyleId = variant.regexEmphasis.bubbleStyle;
    context.inheritedColor = variant.regexEmphasis.emphasisColor;
    context.inheritedTextColor = variant.regexEmphasis.emphasisTextColor;
    context.accentColor = variant.colors.accentColor;
    context.surfaceColor = variant.reader.backgroundColor;
    context.normalTextColor = variant.reader.textColor;
    context.darkMode = variant.reader.contentTone === 'dark';
    return context;
  }

  themeRegexPreview(theme: ThemePack): ReaderResolvedRegexEmphasis {
    return ReaderRegexBubbleStyleResolver.resolve(null,
      this.themeEmphasisContext(theme, this.activeVariant(theme).regexEmphasis.emphasisMode), false);
  }

  themeCommentPreview(theme: ThemePack): ReaderResolvedRegexEmphasis {
    return ReaderRegexBubbleStyleResolver.resolve(null,
      this.themeEmphasisContext(theme, ThemeRegexEmphasisModes.BUBBLE), false);
  }

  commentBubbleImage(theme: ThemePack, label: string, fontSizeVp: number, dark: boolean): ReaderCommentBubbleImage | null {
    const preview = this.themeCommentPreview(theme);
    const variant = dark ? theme.dark : theme.light;
    const style = ReaderCommentBubbleStyles.resolveThemed(preview.bubbleStyleId, dark, variant.reader.textColor,
      variant.regexEmphasis.commentBubble, preview.backgroundColor, preview.textColor, preview.emphasisColor);
    const pxPerVp = this.getUIContext().vp2px(1);
    const key = `${style.identity()}_${label}_${fontSizeVp}_${pxPerVp}`;
    const cached = this.commentBubbleImages.get(key);
    if (cached !== undefined) return cached;
    const rendered = ReaderCommentBubblePainter.renderLabel(style, label, fontSizeVp * pxPerVp);
    this.commentBubbleImages.set(key, rendered);
    return rendered;
  }

  commentBubbleImageWidth(image: ReaderCommentBubbleImage | null): number {
    return image ? this.getUIContext().px2vp(image.width) : 0;
  }

  commentBubbleImageHeight(image: ReaderCommentBubbleImage | null): number {
    return image ? this.getUIContext().px2vp(image.height) : 0;
  }

  themeRegexPreviewBackground(theme: ThemePack): TextBackgroundStyle {
    const style = this.themeRegexPreview(theme);
    if (!style.backgroundEnabled) return {};
    return {
      color: style.backgroundColor,
      radius: {
        topLeft: style.radiusTopLeft,
        topRight: style.radiusTopRight,
        bottomLeft: style.radiusBottomLeft,
        bottomRight: style.radiusBottomRight
      }
    };
  }

  themeRegexPreviewShadow(theme: ThemePack): ShadowOptions | ShadowOptions[] {
    const style = this.themeRegexPreview(theme);
    if (style.textShadows.length > 0) return style.textShadows;
    return {
      radius: style.textShadowRadius,
      color: style.textShadowColor,
      offsetX: style.textShadowOffsetX,
      offsetY: style.textShadowOffsetY
    };
  }

  // ---- 页面颜色 ----

  pageColor(): string {
    return ThemeRuntime.pageColor(this.appDarkMode);
  }

  cardColor(): string {
    return ThemeRuntime.cardColor(this.appDarkMode);
  }

  primaryTextColor(): string {
    return ThemeRuntime.primaryTextColor(this.appDarkMode);
  }

  subTextColor(): string {
    return ThemeRuntime.subTextColor(this.appDarkMode);
  }

  accentColor(): string {
    return ThemeRuntime.accentColor(this.appDarkMode);
  }

  syncBars(): void {
    syncSystemBars(getContext(this), this.appDarkMode, this.pageColor());
  }
}

@Extend(List)
function themeCardList(background: ResourceColor) {
  .width('100%')
  .borderRadius(ThemeRuntime.cardRadius())
  .backgroundColor(background)
  .clip(true)
  .scrollBar(BarState.Off)
  .edgeEffect(EdgeEffect.None)
  .enableScrollInteraction(false)
}
