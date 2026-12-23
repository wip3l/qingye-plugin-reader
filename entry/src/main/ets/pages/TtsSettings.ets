import { router } from '@kit.ArkUI';
import { common } from '@kit.AbilityKit';
import picker from '@ohos.file.picker';
import fs from '@ohos.file.fs';
import { util } from '@kit.ArkTS';
import { HttpTTS, HttpClient } from '@legado/sourceengine';
import { syncSystemBars } from '../utils/SystemBars';
import { SystemTtsReader } from '../utils/SystemTtsReader';
import { TtsCustomVoices, TtsVoiceOption } from '../utils/TtsVoiceModels';
import { PluginTtsVoiceCache } from '../core/plugin/PluginTtsVoiceCache';
import { TtsVoiceCatalog } from '../utils/TtsVoiceCatalog';
import { AdaptiveIconButton } from '../components/AdaptiveIconButton';
import { TtsSettings, TtsSettingsStore } from '../utils/TtsSettingsStore';
import { MimoStore } from '../utils/mimo/MimoStore';
import { CastVoiceStore } from '../utils/mimo/CastVoiceStore';
import { MimoVoiceChoice } from '../core/mimo/MimoVoicePolicy';
import { ReaderTtsFloatingSession } from '../utils/ReaderTtsFloatingSession';
import { PlaybackSpeed } from '../utils/PlaybackSpeed';
import { ImmersiveMaterialRuntime } from '../utils/ImmersiveMaterialRuntime';
import { ThemeRuntime } from '../theme/ThemeRuntime';
import { HdsFeedback } from '../utils/HdsFeedback';
import { AppFontSize } from '../theme/AppFontSize';
import { AppSpacing } from '../theme/AppSpacing';
import { PageScaffold } from '../components/common/PageScaffold';
import { SettingNavRow, SettingRow } from '../components/common/SettingRow';
import { SettingSegment } from '../components/common/SettingSegment';
import { TtsTurnFollow } from '../utils/TtsTurnFollow';
import { LocalTtsModel, LocalTtsModels } from '../utils/localtts/LocalTtsModels';
import { LocalTtsSelection } from '../utils/localtts/LocalTtsSelection';
import { selectDocuments } from '../platform/Files';

interface TtsSettingsVoiceSelectOption extends SelectOption {
  key: string;
  selectVoice: () => void;
}

const TTS_CUSTOM_VOICE_IMPORT_LIMIT_BYTES: number = 2 * 1024 * 1024;

@Entry
@Component
struct TtsSettingsPage {
  @StorageProp('applicationFontFamily') applicationFontFamily: string = '';
  @StorageProp('immersiveLightLevel') immersiveLightLevel: string = 'adaptive';
  @StorageLink('ttsPerson') ttsPerson: number = 0;
  @StorageLink('ttsOnline') ttsOnline: number = 1;
  @StorageLink('ttsStyle') ttsStyle: string = '';
  @StorageLink('ttsLanguage') ttsLanguage: string = 'zh-CN';
  @StorageLink('ttsSpeed') ttsSpeed: number = 1;
  @StorageProp('ttsTurnFollow') ttsTurnFollow: string = 'off';
  @StorageLink('ttsInstalledVoiceKeys') ttsInstalledVoiceKeys: string = '';
  @StorageLink('ttsCustomVoiceId') @Watch('onCustomVoiceSelectionChanged') ttsCustomVoiceId: string = '';
  @StorageLink('ttsCustomVoices') @Watch('onCustomVoicesStorageChanged') ttsCustomVoices: string = '';
  @StorageProp('pluginTtsVoicesRevision') @Watch('onCustomVoicesStorageChanged') pluginVoicesRevision: number = 0;
  @StorageLink('ttsLocalVoiceId') @Watch('onCustomVoiceSelectionChanged') ttsLocalVoiceId: string = '';
  @StorageProp('localTtsInstalledIds') @Watch('onCustomVoiceSelectionChanged') localTtsInstalledIds: string = '';
  @StorageLink('ttsDisabledVoiceKeys') @Watch('onVoiceAvailabilityChanged') ttsDisabledVoiceKeys: string = '';
  @StorageLink('appDarkMode') appDarkMode: boolean = false;
  @StorageLink('themeRevision') themeRevision: number = 0;
  @StorageLink('appLightAccentColor') appLightAccentColor: string = '#007DFF';
  @StorageLink('appDarkAccentColor') appDarkAccentColor: string = '#4E9BFF';
  @StorageLink('appLightButtonColor') appLightButtonColor: string = '#007DFF';
  @StorageLink('appDarkButtonColor') appDarkButtonColor: string = '#3F8CFF';
  @StorageProp('statusBarHeight') statusBarHeight: number = 0;

  @State voices: TtsVoiceOption[] = [TtsVoiceCatalog.defaultVoice()];
  @StorageProp('mimoReadingManagerEnabled') @Watch('refreshMimoChoices') mimoReadingManagerEnabled: boolean = false;
  @StorageProp('castReadingManagerEnabled') @Watch('refreshMimoChoices') castReadingManagerEnabled: boolean = false;
  @StorageProp('mimoEnabled') mimoEnabled: boolean = false;
  @StorageProp('mimoMulti') mimoMulti: boolean = false;
  /** 有密钥且“使用 MiMo 朗读”开着：MiMo 留在音色列表里，用着别的音色时也能切回来。 */
  @StorageProp('mimoListed') @Watch('refreshMimoChoices') mimoListed: boolean = false;
  @StorageProp('castVoiceEnabled') @Watch('refreshMimoChoices') castVoiceEnabled: boolean = false;
  @StorageProp('castVoiceRevision') castVoiceRevision: number = 0;
  @StorageProp('mimoVoice') mimoVoice: string = '白桦';
  @StorageProp('mimoVoicesRevision') @Watch('refreshMimoChoices') mimoVoicesRevision: number = 0;
  @State mimoChoices: MimoVoiceChoice[] = [];
  @State selectedVoiceKey: string = '';
  private previewText: string = '这是一段朗读试听文字。点击试听后，会按照当前音色和倍速播放。';
  private previewReader: SystemTtsReader = new SystemTtsReader();
  @State isPreviewing: boolean = false;
  @State isLoadingVoices: boolean = false;
  @State downloadingVoiceKey: string = '';
  @State downloadProgressText: string = '';
  @State customVoices: HttpTTS[] = [];
  @State customVoiceImportUrl: string = '';
  @State isImportingCustomVoices: boolean = false;
  private speedSaveTimerId: number = -1;
  private context: common.UIAbilityContext = getContext(this) as common.UIAbilityContext;

  aboutToAppear(): void {
    this.syncBars();
    this.loadSettingsAndVoices();
  }

  onPageShow(): void {
    this.syncBars();
    this.refreshMimoChoices();
    this.loadSettingsAndVoices();
  }

  aboutToDisappear(): void {
    this.flushPendingSpeedSettings();
    this.previewReader.shutdown();
    this.isPreviewing = false;
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      PageScaffold({ title: '朗读设置', content: () => {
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
    Column({ space: AppSpacing.LG }) {
      Column() {
        SettingRow({ title: '朗读音色' }) {
          this.voiceDropdownSelector()
        }
        SettingNavRow({ title: '音色管理', description: '离线音色 / 系统音色 / 自定义音色', showDivider: false,
          onTap: (): void => {
            this.stopPreview();
            this.getUIContext().getRouter().pushUrl({ url: 'pages/CustomTtsVoiceManager' });
          } })
      }.width('100%').backgroundColor(this.cardColor()).borderRadius(ThemeRuntime.cardRadius())

      if (this.castReadingManagerEnabled || this.mimoReadingManagerEnabled) {
        Column() {
          if (this.castReadingManagerEnabled) {
            SettingNavRow({ title: '多角色朗读', description: this.castVoiceEnabled ?
              `已启用 · ${CastVoiceStore.title().replace('多角色 · ', '')}` : '识别人物与旁白，用离线音色和自定义音色分别朗读',
              showDivider: this.mimoReadingManagerEnabled,
              onTap: (): void => { this.stopPreview(); router.pushUrl({ url: 'pages/CastReading' }); } })
          }
          if (this.mimoReadingManagerEnabled) {
            SettingNavRow({ title: 'MiMo 朗读', description: this.castVoiceEnabled && this.mimoEnabled ?
              '多角色朗读开着，MiMo 朗读暂不生效' : this.mimoEnabled ?
              (this.mimoMulti ? '已启用 · 自动多角色 · 自带 API Key' : '已启用 · 单音色 · 自带 API Key') :
              '使用自己的 API Key，自动识别人物与旁白', showDivider: false,
              onTap: (): void => { this.stopPreview(); router.pushUrl({ url: 'pages/MimoSettings' }); } })
          }
        }.width('100%').backgroundColor(this.cardColor()).borderRadius(ThemeRuntime.cardRadius())
      }

      Column({ space: AppSpacing.MD }) {
        Row() {
          Text('朗读倍速').fontSize(AppFontSize.BODY_LARGE).fontWeight(FontWeight.Medium)
            .fontColor(this.primaryTextColor()).layoutWeight(1)
          Text(`${PlaybackSpeed.label(this.ttsSpeed)}×`).fontSize(AppFontSize.BODY_LARGE).fontWeight(FontWeight.Medium)
            .fontColor(this.accentColor())
        }.width('100%')
        Row({ space: AppSpacing.MD }) {
          this.speedStepButton($r('sys.symbol.minus'), '降低朗读倍速', this.ttsSpeed > PlaybackSpeed.MIN + 0.001, () => {
            this.applySpeed(this.ttsSpeed - PlaybackSpeed.STEP);
          })
          Slider({ value: this.ttsSpeed, min: PlaybackSpeed.MIN, max: PlaybackSpeed.MAX, step: PlaybackSpeed.STEP })
            .layoutWeight(1).selectedColor(this.accentColor())
            .sliderInteractionMode(SliderInteraction.SLIDE_ONLY)
            .onChange((value: number) => { this.applySpeed(value); })
          this.speedStepButton($r('sys.symbol.plus'), '提高朗读倍速', this.ttsSpeed < PlaybackSpeed.MAX - 0.001, () => {
            this.applySpeed(this.ttsSpeed + PlaybackSpeed.STEP);
          })
        }.width('100%')
        Row({ space: AppSpacing.MD }) {
          ForEach(PlaybackSpeed.PRESETS, (value: number) => {
            this.speedChip(value)
          }, (value: number) => value.toString())
        }.width('100%')
      }.width('100%').padding(AppSpacing.XL).backgroundColor(this.cardColor())
        .borderRadius(ThemeRuntime.cardRadius())

      Column() {
        SettingRow({ title: '手动翻页后，朗读', description: TtsTurnFollow.description(this.ttsTurnFollow),
          showDivider: false })
        SettingSegment({
          labels: TtsTurnFollow.LABELS,
          selected: TtsTurnFollow.indexOf(this.ttsTurnFollow),
          onSelect: (index: number) => {
            TtsTurnFollow.save(getContext(this), TtsTurnFollow.valueAt(index));
          }
        })
      }.width('100%').backgroundColor(this.cardColor()).borderRadius(ThemeRuntime.cardRadius())

      if (this.mimoEnabled) {
        Text('MiMo 的倍速用于指导合成语速，实际节奏会随内容变化。用量计入你的小米账号。')
          .fontSize(AppFontSize.CAPTION).fontColor(this.subTextColor()).width('100%')
      }

      Column({ space: AppSpacing.LG }) {
        Text('试听').fontSize(AppFontSize.BODY_LARGE).fontWeight(FontWeight.Medium)
          .fontColor(this.primaryTextColor()).width('100%')
        Text(this.getPreviewText()).fontSize(AppFontSize.BODY).lineHeight(22)
          .fontColor(this.subTextColor()).width('100%')
        Button(this.isPreviewing ? '停止试听' : '开始试听').width('100%').height(44)
          .backgroundColor(this.isPreviewing ? ThemeRuntime.dangerColor(this.appDarkMode) : this.buttonColor())
          .fontColor(ThemeRuntime.onAccentColor(this.isPreviewing ? ThemeRuntime.dangerColor(this.appDarkMode) : this.buttonColor()))
          .onClick(() => { this.togglePreview(); })
      }.width('100%').padding(AppSpacing.XL).backgroundColor(this.cardColor())
        .borderRadius(ThemeRuntime.cardRadius())
    }.width('100%').constraintSize({ maxWidth: 760 }).padding({ left: AppSpacing.XL, right: AppSpacing.XL, top: AppSpacing.LG })
  }

  private stopPreview(): void {
    if (this.isPreviewing) this.previewReader.stop();
    this.isPreviewing = false;
  }

  onPageHide(): void {
    this.flushPendingSpeedSettings();
    this.stopPreview();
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

  subTextColor(): string {
    return ThemeRuntime.subTextColor(this.appDarkMode);
  }

  inputColor(): string {
    return ThemeRuntime.inputColor(this.appDarkMode);
  }

  accentColor(): string {
    return ThemeRuntime.accentColor(this.appDarkMode);
  }

  buttonColor(): string {
    return ThemeRuntime.buttonColor(this.appDarkMode);
  }

  syncBars(): void {
    syncSystemBars(getContext(this), this.appDarkMode, this.pageColor());
  }

  onCustomVoicesStorageChanged(): void {
    this.customVoices = SystemTtsReader.parseCustomVoices(this.ttsCustomVoices);
    this.selectedVoiceKey = this.currentVoiceKey();
  }

  onCustomVoiceSelectionChanged(): void {
    this.selectedVoiceKey = this.currentVoiceKey();
  }

  onVoiceAvailabilityChanged(): void {
    this.voices = this.voices.filter((voice: TtsVoiceOption): boolean =>
      TtsVoiceCatalog.systemEnabled(voice, this.ttsDisabledVoiceKeys));
    this.selectedVoiceKey = this.currentVoiceKey();
  }

  enabledCustomVoices(): HttpTTS[] {
    return this.customVoices.filter((voice: HttpTTS) => voice.enabled !== false);
  }

  disabledCustomVoices(): HttpTTS[] {
    return this.customVoices.filter((voice: HttpTTS) => voice.enabled === false);
  }

  selectedVoiceTitle(): string {
    if (this.castVoiceEnabled) return CastVoiceStore.title();
    if (this.mimoEnabled) return MimoStore.selectedVoiceTitle();
    const localVoice = this.currentLocalVoice();
    if (localVoice) {
      return LocalTtsModels.voiceTitle(localVoice);
    }
    const customVoice = this.findCurrentCustomVoice();
    if (customVoice && customVoice.enabled !== false) {
      return TtsVoiceCatalog.customVoiceTitle(customVoice);
    }
    const systemVoice = this.findCurrentVoice();
    if (systemVoice) {
      return this.voiceTitle(systemVoice);
    }
    return this.isLoadingVoices ? '正在加载音色...' : '默认音色';
  }

  voiceSelectOptions(): TtsSettingsVoiceSelectOption[] {
    const options: TtsSettingsVoiceSelectOption[] = [];
    // 多角色朗读开着时它是当前“音色”，排在最前；选下面任何一个常规音色就关掉它。
    if (this.castVoiceEnabled) {
      options.push({ value: CastVoiceStore.title(), key: 'cast',
        selectVoice: (): void => { this.stopPreview(); router.pushUrl({ url: 'pages/CastReading' }); } });
    }
    this.mimoChoices.forEach((choice: MimoVoiceChoice): void => {
      options.push({ value: choice.label, key: choice.key, selectVoice: (): void => this.selectMimoVoice(choice) });
    });
    if (this.mimoListed) {
      options.push({ value: 'MiMo 朗读设置', key: 'mimo',
        selectVoice: (): void => { this.stopPreview(); router.pushUrl({ url: 'pages/MimoSettings' }); } });
    }
    LocalTtsModels.selectableModels().forEach((model: LocalTtsModel): void => {
      options.push({ value: LocalTtsModels.voiceTitle(model), key: LocalTtsModels.voiceKey(model),
        selectVoice: (): void => { this.applyLocalVoice(model); } });
    });
    this.enabledCustomVoices().forEach((voice: HttpTTS): void => {
      options.push({ value: TtsVoiceCatalog.customVoiceTitle(voice),
        key: TtsVoiceCatalog.customVoiceKey(voice),
        selectVoice: (): void => { this.applyCustomVoice(voice); } });
    });
    this.voices.forEach((voice: TtsVoiceOption): void => {
      options.push({ value: this.voiceTitle(voice), key: TtsVoiceCatalog.voiceKey(voice),
        selectVoice: (): void => { this.selectVoice(voice); } });
    });
    return options;
  }

  refreshMimoChoices(): void {
    // Built-in MiMo presets exist before MiMo is set up; list them only with a key and the MiMo switch on.
    try { this.mimoChoices = MimoStore.listed() ? MimoStore.voiceChoices().slice() : []; this.selectedVoiceKey = this.currentVoiceKey(); }
    catch (error) { HdsFeedback.showToast((error as Error).message); }
  }

  selectMimoVoice(choice: MimoVoiceChoice): void {
    if (!MimoStore.isConfigured()) { router.pushUrl({ url: 'pages/MimoSettings' }); return; }
    const activeBook = ReaderTtsFloatingSession.isActive() ? (AppStorage.get<string>('globalTtsBookUrl') || '') : '';
    this.stopPreview();
    ReaderTtsFloatingSession.stop();
    try {
      if (MimoStore.selectVoice(choice, activeBook)) { CastVoiceStore.setEnabled(false); this.refreshMimoChoices(); }
      else router.pushUrl({ url: 'pages/MimoSettings' });
    } catch (error) { HdsFeedback.showToast((error as Error).message); }
  }

  @Builder
  voiceDropdownSelector() {
    Select(this.voiceSelectOptions())
      .selected(this.voiceSelectOptions().findIndex((option: TtsSettingsVoiceSelectOption): boolean =>
        option.key === this.selectedVoiceKey))
      .value(this.selectedVoiceTitle())
      .font({ size: AppFontSize.BODY, family: this.applicationFontFamily })
      .optionFont({ family: this.applicationFontFamily })
      .selectedOptionFont({ family: this.applicationFontFamily })
      .fontColor(this.subTextColor())
      .backgroundColor(Color.Transparent)
      .arrowPosition(ArrowPosition.END)
      .constraintSize({ maxWidth: '65%' })
      .margin({ left: AppSpacing.MD })
      .padding({ left: 0, right: 0 })
      .borderRadius(16)
      .border({ width: 0 })
      .divider(null)
      .optionBgColor(Color.Transparent)
      .optionFontColor(this.primaryTextColor())
      .selectedOptionFontColor(this.accentColor())
      .selectedOptionBgColor(ThemeRuntime.accentSurfaceColor(this.appDarkMode))
      .menuBackgroundColor(ThemeRuntime.dropdownPanelColor(this.appDarkMode))
      .menuBackgroundBlurStyle(BlurStyle.NONE)
      .attributeModifier(ImmersiveMaterialRuntime.selectMenuModifier(this.immersiveLightLevel))
      .accessibilityText('朗读音色，' + this.selectedVoiceTitle())
      .onSelect((index: number): void => {
        const option = this.voiceSelectOptions()[index];
        if (option) option.selectVoice();
      })
  }

  normalizeDefaultOnlineVoice(): void {
    if (this.ttsOnline === 0 && this.ttsPerson === 0 && !this.ttsStyle &&
      TtsVoiceCatalog.sameLanguage(this.ttsLanguage || 'zh-CN', 'zh-CN')) {
      this.ttsOnline = 1;
      this.saveSettings();
    }
  }

  async loadSettingsAndVoices(): Promise<void> {
    try {
      const settings = await TtsSettingsStore.load(getContext(this));
      this.applySettings(settings);
    } catch (e) {
      console.warn('加载朗读设置失败:', e);
    }
    this.normalizeDefaultOnlineVoice();
    this.selectedVoiceKey = this.currentVoiceKey();
    PluginTtsVoiceCache.refresh(null);
    this.loadVoices();
  }

  applySettings(settings: TtsSettings): void {
    this.ttsPerson = settings.person;
    this.ttsOnline = settings.online;
    this.ttsStyle = settings.style;
    this.ttsLanguage = settings.language;
    this.ttsSpeed = settings.speed;
    this.ttsInstalledVoiceKeys = settings.installedVoiceKeys;
    this.ttsCustomVoiceId = settings.customVoiceId;
    this.ttsCustomVoices = settings.customVoices;
    this.ttsDisabledVoiceKeys = settings.disabledVoiceKeys;
    this.customVoices = SystemTtsReader.parseCustomVoices(settings.customVoices);
  }

  currentSettings(): TtsSettings {
    const settings = new TtsSettings();
    settings.person = this.ttsPerson;
    settings.online = this.ttsOnline;
    settings.style = this.ttsStyle;
    settings.language = this.ttsLanguage;
    settings.speed = this.ttsSpeed;
    settings.installedVoiceKeys = this.ttsInstalledVoiceKeys;
    settings.customVoiceId = this.ttsCustomVoiceId;
    settings.customVoices = this.ttsCustomVoices;
    settings.disabledVoiceKeys = this.ttsDisabledVoiceKeys;
    return settings;
  }

  saveSettings(): void {
    const settings = this.currentSettings();
    TtsSettingsStore.applyToStorage(settings);
    TtsSettingsStore.save(getContext(this), settings).catch((e: Error) => {
      console.warn('保存朗读设置失败:', e);
    });
  }

  async loadVoices(): Promise<void> {
    if (this.isLoadingVoices) {
      return;
    }
    this.isLoadingVoices = true;
    try {
      const voices = await SystemTtsReader.listAvailableVoices();
      this.voices = this.applyInstalledOverrides(TtsVoiceCatalog.mergeWithDefault(voices))
        .filter((voice: TtsVoiceOption): boolean => TtsVoiceCatalog.systemEnabled(voice, this.ttsDisabledVoiceKeys));
      const currentCustomVoice = this.findCurrentCustomVoice();
      if (currentCustomVoice) {
        this.selectedVoiceKey = TtsVoiceCatalog.customVoiceKey(currentCustomVoice);
        return;
      }
      // 选着离线音色时 findCurrentVoice 恒为空，不能当成“系统音色不可用”回退默认，否则会把离线选择清掉。
      const currentLocalVoice = this.currentLocalVoice();
      if (currentLocalVoice) {
        this.selectedVoiceKey = LocalTtsModels.voiceKey(currentLocalVoice);
        return;
      }
      const currentVoice = this.findCurrentVoice();
      if (!currentVoice || !currentVoice.available) {
        const defaultVoice = this.firstAvailableVoice();
        this.applyVoice(defaultVoice, false);
      } else {
        this.selectedVoiceKey = TtsVoiceCatalog.voiceKey(currentVoice);
      }
    } catch (_) {
      this.voices = [TtsVoiceCatalog.defaultVoice()];
      this.ttsPerson = 0;
      this.ttsOnline = 1;
      this.ttsStyle = '';
      this.ttsLanguage = 'zh-CN';
      this.ttsCustomVoiceId = '';
      this.saveSettings();
      this.selectedVoiceKey = this.currentVoiceKey();
    } finally {
      this.isLoadingVoices = false;
    }
  }

  firstAvailableVoice(): TtsVoiceOption {
    return this.voices.find((voice: TtsVoiceOption) => voice.available) || this.voices[0] ||
      TtsVoiceCatalog.defaultVoice();
  }

  async selectVoice(voice: TtsVoiceOption): Promise<void> {
    if (!voice.available) {
      if (voice.downloadable) {
        await this.downloadAndSelectVoice(voice);
      } else {
        HdsFeedback.showToast('该系统音色当前不可用');
      }
      return;
    }
    this.applyVoice(voice, true);
  }

  applyVoice(voice: TtsVoiceOption, stopPreview: boolean): void {
    if (!TtsVoiceCatalog.systemEnabled(voice, this.ttsDisabledVoiceKeys)) return;
    if (stopPreview && this.mimoEnabled) MimoStore.setEnabled(false); if (stopPreview) CastVoiceStore.setEnabled(false);
    if (stopPreview && this.isPreviewing) {
      this.previewReader.stop();
      this.isPreviewing = false;
    }
    this.ttsPerson = voice.id;
    this.ttsOnline = voice.online;
    this.ttsStyle = voice.style;
    this.ttsLanguage = voice.language;
    this.ttsCustomVoiceId = '';
    LocalTtsSelection.clear(this.context);
    this.selectedVoiceKey = TtsVoiceCatalog.voiceKey(voice);
    this.saveSettings();
  }

  currentLocalVoice(): LocalTtsModel | undefined {
    if (!this.ttsLocalVoiceId || this.localTtsInstalledIds === undefined) return undefined;
    return LocalTtsSelection.current();
  }

  applyLocalVoice(model: LocalTtsModel): void {
    if (!LocalTtsModels.memberAllowed()) {
      HdsFeedback.showToast('当前账号暂不支持离线音色');
      return;
    }
    if (this.mimoEnabled) MimoStore.setEnabled(false); CastVoiceStore.setEnabled(false);
    if (this.isPreviewing) {
      this.previewReader.stop();
      this.isPreviewing = false;
    }
    LocalTtsSelection.select(this.context, model.id);
    this.ttsCustomVoiceId = '';
    this.selectedVoiceKey = LocalTtsModels.voiceKey(model);
    this.saveSettings();
    HdsFeedback.showToast(`已启用 ${model.name}`);
  }

  applyCustomVoice(voice: HttpTTS): void {
    if (voice.enabled === false) {
      HdsFeedback.showToast('该自定义音色已禁用');
      return;
    }
    if (this.mimoEnabled) MimoStore.setEnabled(false); CastVoiceStore.setEnabled(false);
    if (this.isPreviewing) {
      this.previewReader.stop();
      this.isPreviewing = false;
    }
    this.ttsCustomVoiceId = String(voice.id);
    LocalTtsSelection.clear(this.context);
    this.selectedVoiceKey = TtsVoiceCatalog.customVoiceKey(voice);
    this.saveSettings();
    HdsFeedback.showToast(`已启用 ${voice.name}`);
  }

  async downloadAndSelectVoice(voice: TtsVoiceOption): Promise<void> {
    if (this.downloadingVoiceKey) {
      HdsFeedback.showToast('正在下载音色，请稍候');
      return;
    }
    const key = TtsVoiceCatalog.voiceKey(voice);
    this.downloadingVoiceKey = key;
    this.downloadProgressText = '';
    try {
      HdsFeedback.showToast(`开始下载 ${voice.name}`);
      await SystemTtsReader.downloadVoice(voice, {
        onStart: (_message: string) => {
          this.downloadProgressText = '准备中';
        },
        onProgress: (progress: string) => {
          this.downloadProgressText = this.formatDownloadProgress(progress);
        }
      });
      this.markVoiceInstalled(voice);
      await this.loadVoices();
      let downloaded = this.findMatchingVoice(voice, true);
      if (!downloaded) {
        downloaded = TtsVoiceCatalog.markInstalled(voice);
        this.voices = this.applyInstalledOverrides(TtsVoiceCatalog.mergeWithDefault(this.voices.concat([downloaded])));
      }
      this.applyVoice(downloaded, true);
      HdsFeedback.showToast(`已启用 ${downloaded.name}`);
    } catch (error) {
      HdsFeedback.showToast(`音色下载失败：${this.shortErrorMessage(error as Object)}`);
    } finally {
      this.downloadingVoiceKey = '';
      this.downloadProgressText = '';
    }
  }

  isVoiceSelected(voice: TtsVoiceOption): boolean {
    return this.isCurrentVoice(voice);
  }

  applyInstalledOverrides(voices: TtsVoiceOption[]): TtsVoiceOption[] {
    const options: TtsVoiceOption[] = [];
    for (const voice of voices) {
      options.push(this.isLocallyInstalledVoice(voice) ? TtsVoiceCatalog.markInstalled(voice) : voice);
    }
    return options;
  }

  markVoiceInstalled(voice: TtsVoiceOption): void {
    const key = TtsVoiceCatalog.installedKey(voice);
    if (!key || this.installedVoiceKeyExists(key)) {
      return;
    }
    this.ttsInstalledVoiceKeys = this.ttsInstalledVoiceKeys ?
      `${this.ttsInstalledVoiceKeys}\n${key}` : key;
    this.saveSettings();
  }

  isLocallyInstalledVoice(voice: TtsVoiceOption): boolean {
    return this.installedVoiceKeyExists(TtsVoiceCatalog.installedKey(voice));
  }

  installedVoiceKeyExists(key: string): boolean {
    if (!key) {
      return false;
    }
    const keys = this.ttsInstalledVoiceKeys.split('\n');
    return keys.includes(key);
  }

  voiceTitle(voice: TtsVoiceOption): string {
    if (voice.status !== 'default' && this.isVoiceDownloading(voice)) {
      const progress = this.downloadProgressText ? ` · ${this.downloadProgressText}` : '';
      return `${voice.name} · 下载中${progress}`;
    }
    return TtsVoiceCatalog.voiceTitle(voice);
  }

  currentVoiceKey(): string {
    if (CastVoiceStore.enabled()) return 'cast';
    if (MimoStore.isEnabled()) return MimoStore.selectedVoiceKey();
    const localVoice = this.currentLocalVoice();
    if (localVoice) {
      return LocalTtsModels.voiceKey(localVoice);
    }
    const customVoice = this.findCurrentCustomVoice();
    if (customVoice) {
      return TtsVoiceCatalog.customVoiceKey(customVoice);
    }
    const matched = this.findCurrentVoice();
    return matched ? TtsVoiceCatalog.voiceKey(matched) :
      `${this.ttsPerson}_${this.ttsOnline}_${this.ttsLanguage || 'zh-CN'}_${this.ttsStyle || ''}_`;
  }

  findCurrentVoice(): TtsVoiceOption | undefined {
    return this.voices.find((voice: TtsVoiceOption) => this.isCurrentVoice(voice));
  }

  isCurrentVoice(voice: TtsVoiceOption): boolean {
    if (this.ttsCustomVoiceId || this.currentLocalVoice()) {
      return false;
    }
    return voice.id === this.ttsPerson && voice.online === this.ttsOnline &&
      (voice.style || '') === (this.ttsStyle || '') &&
      TtsVoiceCatalog.sameLanguage(voice.language || 'zh-CN', this.ttsLanguage || 'zh-CN');
  }

  findCurrentCustomVoice(): HttpTTS | undefined {
    const selectedId = (this.ttsCustomVoiceId || '').trim();
    if (!selectedId) {
      return undefined;
    }
    return this.customVoices.find((voice: HttpTTS) => String(voice.id) === selectedId);
  }

  isCustomVoiceSelected(voice: HttpTTS): boolean {
    return (this.ttsCustomVoiceId || '') === String(voice.id);
  }

  customVoiceSummary(): string {
    return this.customVoices.length > 0 ? `已导入 ${this.customVoices.length} 个自定义音色` : '暂无自定义音色';
  }

  async importCustomVoicesFromUrl(): Promise<void> {
    const url = this.customVoiceImportUrl.trim();
    if (!url) {
      HdsFeedback.showToast('请输入音色 JSON URL');
      return;
    }
    if (this.isImportingCustomVoices) {
      return;
    }
    this.isImportingCustomVoices = true;
    try {
      const response = await new HttpClient(15000).execute({
        url,
        method: 'GET',
        headers: {},
        maxResponseBytes: TTS_CUSTOM_VOICE_IMPORT_LIMIT_BYTES
      });
      if (!response.success) {
        throw new Error(response.error || `HTTP ${response.statusCode}`);
      }
      this.importCustomVoicesFromJson(response.body);
    } catch (error) {
      HdsFeedback.showToast(`导入失败：${this.shortErrorMessage(error as Object)}`);
    } finally {
      this.isImportingCustomVoices = false;
    }
  }

  async importCustomVoicesFromFile(): Promise<void> {
    if (this.isImportingCustomVoices) {
      return;
    }
    try {
      const options: picker.DocumentSelectOptions = new picker.DocumentSelectOptions();
      options.maxSelectNumber = 1;
      options.fileSuffixFilters = ['JSON|.json', '文本|.txt'];
      const result: Array<string> = await selectDocuments(getContext(this), options);
      if (!result || result.length === 0) {
        return;
      }
      this.isImportingCustomVoices = true;
      const content = await this.readTextFile(result[0]);
      this.importCustomVoicesFromJson(content);
    } catch (error) {
      HdsFeedback.showToast(`导入失败：${this.shortErrorMessage(error as Object)}`);
    } finally {
      this.isImportingCustomVoices = false;
    }
  }

  importCustomVoicesFromJson(content: string): void {
    const incoming = TtsCustomVoices.parseImport(content);
    if (incoming.length === 0) {
      HdsFeedback.showToast('未识别到有效自定义音色');
      return;
    }
    const result = TtsCustomVoices.mergeImported(this.customVoices, incoming);
    this.customVoices = result.voices;
    this.ttsCustomVoices = SystemTtsReader.serializeCustomVoices(result.voices);
    const first = result.voices.find((voice: HttpTTS): boolean => voice.id === result.importedIds[0]);
    if (!this.ttsCustomVoiceId && first) {
      this.ttsCustomVoiceId = String(first.id);
      this.selectedVoiceKey = TtsVoiceCatalog.customVoiceKey(first);
    }
    this.saveSettings();
    HdsFeedback.showToast(TtsCustomVoices.importSummary(result));
  }

  async readTextFile(filePath: string): Promise<string> {
    let file: fs.File | null = null;
    try {
      const stat = await fs.stat(filePath);
      if (stat.size <= 0) {
        return '';
      }
      if (stat.size > TTS_CUSTOM_VOICE_IMPORT_LIMIT_BYTES) {
        throw new Error('文件过大，请选择 2MB 以内的音色文件');
      }
      file = await fs.open(filePath, fs.OpenMode.READ_ONLY);
      const buffer = new ArrayBuffer(stat.size);
      await fs.read(file.fd, buffer, { offset: 0, length: stat.size });
      return util.TextDecoder.create('utf-8').decodeWithStream(new Uint8Array(buffer), { stream: false })
        .replace(/^\uFEFF/, '');
    } finally {
      if (file) {
        await fs.close(file);
      }
    }
  }

  findMatchingVoice(target: TtsVoiceOption, availableOnly: boolean): TtsVoiceOption | undefined {
    const exact = this.voices.find((voice: TtsVoiceOption) => voice.id === target.id && voice.online === target.online &&
      (voice.style || '') === (target.style || '') &&
      TtsVoiceCatalog.sameLanguage(voice.language || 'zh-CN', target.language || 'zh-CN') &&
      (!availableOnly || voice.available));
    if (exact) {
      return exact;
    }
    const sameModule = this.voices.find((voice: TtsVoiceOption) => voice.id === target.id &&
      voice.online === target.online && TtsVoiceCatalog.sameLanguage(voice.language || 'zh-CN', target.language || 'zh-CN') &&
      (!availableOnly || voice.available));
    if (sameModule) {
      return sameModule;
    }
    return this.voices.find((voice: TtsVoiceOption) => voice.id === target.id &&
      (!availableOnly || voice.available));
  }

  isVoiceDownloading(voice: TtsVoiceOption): boolean {
    return this.downloadingVoiceKey === TtsVoiceCatalog.voiceKey(voice);
  }

  formatDownloadProgress(progress: string): string {
    const value = (progress || '').trim();
    if (!value) {
      return '下载中';
    }
    return value;
  }

  shortErrorMessage(error: Object | undefined): string {
    if (!error) {
      return '未知错误';
    }
    const anyError = error as Record<string, Object>;
    const message = anyError['message'];
    if (message !== undefined) {
      return String(message);
    }
    return String(error);
  }

  async togglePreview(): Promise<void> {
    if (this.isPreviewing) {
      this.previewReader.stop();
      this.isPreviewing = false;
      return;
    }
    try {
      if (this.mimoEnabled) ReaderTtsFloatingSession.stop();
      this.isPreviewing = true;
      await this.previewReader.start(this.getPreviewText(), {
        mimo: this.mimoEnabled,
        mimoBook: 'preview',
        person: this.ttsPerson,
        online: this.ttsOnline,
        style: this.ttsStyle,
        language: this.ttsLanguage,
        speed: this.ttsSpeed,
        onFinished: () => {
          this.isPreviewing = false;
        },
        onError: (message: string) => {
          this.isPreviewing = false;
          HdsFeedback.showToast(message);
        }
      });
    } catch (e) {
      this.isPreviewing = false;
      HdsFeedback.showToast('试听失败');
    }
  }

  getPreviewText(): string {
    const language = (this.ttsLanguage || '').toLowerCase();
    if (language.startsWith('en')) {
      return 'This is a short text for voice preview. The current voice and speed will be used for playback.';
    }
    return this.previewText;
  }

  @Builder
  speedChip(value: number) {
    Stack({ alignContent: Alignment.Center }) {
      Text(`${PlaybackSpeed.label(value)}x`)
        .fontSize(AppFontSize.BODY)
        .fontColor(Math.abs(this.ttsSpeed - value) < 0.01 ?
          ThemeRuntime.selectedChipTextColor(this.appDarkMode) : this.primaryTextColor())
    }
        .layoutWeight(1)
      .height(40)
      .borderRadius(ThemeRuntime.buttonRadius())
      .backgroundColor(Math.abs(this.ttsSpeed - value) < 0.01 ? ThemeRuntime.selectedChipColor(this.appDarkMode) :
        this.inputColor())
      .onClick(() => {
        this.applySpeed(value);
      })
  }

  @Builder
  speedStepButton(icon: Resource, accessibilityText: string, enabled: boolean, action: () => void) {
    AdaptiveIconButton({
      icon: icon,
      accessibilityLabel: accessibilityText,
      buttonEnabled: enabled,
      buttonSize: 34,
      iconSize: 16,
      fillColor: this.inputColor(),
      iconColor: this.primaryTextColor(),
      disabledIconColor: this.subTextColor(),
      action: action
    })
  }

  applySpeed(value: number): void {
    const nextSpeed = PlaybackSpeed.normalize(value);
    if (Math.abs(this.ttsSpeed - nextSpeed) < 0.01) {
      return;
    }
    this.ttsSpeed = nextSpeed;
    this.scheduleSpeedSettingsSave();
  }

  scheduleSpeedSettingsSave(): void {
    if (this.speedSaveTimerId >= 0) {
      clearTimeout(this.speedSaveTimerId);
    }
    this.speedSaveTimerId = setTimeout(() => {
      this.speedSaveTimerId = -1;
      this.saveSettings();
    }, 300);
  }

  flushPendingSpeedSettings(): void {
    if (this.speedSaveTimerId >= 0) {
      clearTimeout(this.speedSaveTimerId);
      this.speedSaveTimerId = -1;
      this.saveSettings();
    }
  }

}
