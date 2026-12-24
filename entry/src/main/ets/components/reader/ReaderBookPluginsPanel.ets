import { PluginBookScopeItem } from '../../core/plugin/PluginBookScope';
import { AdaptiveSwitch } from '../AdaptiveSwitch';

/** 阅读菜单“本书插件”：逐个开关自动处理本书的插件，以及段评显示哪几家的。 */
@Component
export struct ReaderBookPluginsPanel {
  @Prop items: PluginBookScopeItem[] = [];
  @Prop sourceBubblesOn: boolean = true;
  @Prop textColor: string;
  @Prop subTextColor: string;
  @Prop accentColor: string;
  @Prop controlColor: string;
  /** 靠右的侧栏没有拖动条，顶部要多留的距离。 */
  @Prop topGap: number = 0;
  onToggle: (pluginId: string, on: boolean) => void = (_pluginId: string, _on: boolean): void => {};
  onSkipChapter: (pluginId: string, skip: boolean) => void = (_pluginId: string, _skip: boolean): void => {};
  /** source 是插件 id，空串表示书源自己的。 */
  onToggleBubbles: (source: string, on: boolean) => void = (_source: string, _on: boolean): void => {};
  onClose: () => void = (): void => {};

  @Builder
  optionRow(label: string, on: boolean, accessibility: string, onChange: (on: boolean) => void) {
    Row({ space: 12 }) {
      Text(label).fontSize(14).fontColor(this.subTextColor).layoutWeight(1)
      AdaptiveSwitch({
        isOn: on,
        selectedColor: this.accentColor,
        immersive: false,
        accessibilityLabel: accessibility,
        onChange: (next: boolean): void => {
          if (next !== on) onChange(next);
        }
      })
    }.width('100%').constraintSize({ minHeight: 44 }).padding({ left: 12 })
  }

  build() {
    Column({ space: 12 }) {
      Row({ space: 8 }) {
        Column({ space: 4 }) {
          Text('本书插件').fontSize(20).fontWeight(FontWeight.Medium).fontColor(this.textColor)
          Text('关掉的插件不再处理本书正文，也收不到本书的阅读事件').fontSize(12).fontColor(this.subTextColor).maxLines(2)
        }.alignItems(HorizontalAlign.Start).layoutWeight(1)
        Button({ type: ButtonType.Circle }) {
          SymbolGlyph($r('sys.symbol.chevron_down')).fontSize(20).fontColor([this.accentColor])
        }
        .width(44).height(44).backgroundColor(this.controlColor)
        .accessibilityText('收起本书插件').onClick(() => this.onClose())
      }.width('100%')

      List({ space: 4 }) {
        ForEach(this.items, (item: PluginBookScopeItem) => {
          ListItem() {
            Column() {
              Row({ space: 12 }) {
                Column({ space: 3 }) {
                  Text(item.name).fontSize(16).fontColor(this.textColor).maxLines(1)
                    .textOverflow({ overflow: TextOverflow.Ellipsis })
                  Text(item.description).fontSize(12).fontColor(this.subTextColor)
                }.alignItems(HorizontalAlign.Start).layoutWeight(1)
                AdaptiveSwitch({
                  isOn: item.on,
                  selectedColor: this.accentColor,
                  immersive: false,
                  accessibilityLabel: item.name,
                  onChange: (on: boolean): void => {
                    if (on !== item.on) this.onToggle(item.pluginId, on);
                  }
                })
              }.width('100%').constraintSize({ minHeight: 56 })
              if (item.on && item.processes) {
                this.optionRow('本章先不处理，看原来的正文', item.skipsChapter, `${item.name}，本章先不处理`,
                  (skip: boolean): void => this.onSkipChapter(item.pluginId, skip))
              }
              if (item.on && item.hasBubbles) {
                this.optionRow('显示它的段评', item.bubblesOn, `${item.name}，显示段评`,
                  (on: boolean): void => this.onToggleBubbles(item.pluginId, on))
              }
            }.width('100%')
          }
        }, (item: PluginBookScopeItem) => `${item.pluginId}:${item.on ? 1 : 0}${item.skipsChapter ? 1 : 0}${item.bubblesOn ? 1 : 0}`)
        if (this.items.some((item: PluginBookScopeItem): boolean => item.hasBubbles)) {
          ListItem() {
            Row({ space: 12 }) {
              Column({ space: 3 }) {
                Text('书源的段评').fontSize(16).fontColor(this.textColor)
                Text('只对本书；热评卡片和本章说照常显示').fontSize(12).fontColor(this.subTextColor)
              }.alignItems(HorizontalAlign.Start).layoutWeight(1)
              AdaptiveSwitch({
                isOn: this.sourceBubblesOn,
                selectedColor: this.accentColor,
                immersive: false,
                accessibilityLabel: '书源的段评',
                onChange: (on: boolean): void => {
                  if (on !== this.sourceBubblesOn) this.onToggleBubbles('', on);
                }
              })
            }.width('100%').constraintSize({ minHeight: 56 })
          }
        }
      }.width('100%').layoutWeight(1).scrollBar(BarState.Auto)
    }
    .width('100%').height('100%')
    .padding({ left: 20, right: 20, top: 12 + this.topGap, bottom: 16 })
  }
}
