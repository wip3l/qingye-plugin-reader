import { PluginBookScopeItem } from '../../core/plugin/PluginBookScope';
import { AdaptiveSwitch } from '../AdaptiveSwitch';

/** 阅读菜单“本书插件”：逐个开关自动处理本书的插件。 */
@Component
export struct ReaderBookPluginsPanel {
  @Prop items: PluginBookScopeItem[] = [];
  @Prop textColor: string;
  @Prop subTextColor: string;
  @Prop accentColor: string;
  @Prop controlColor: string;
  onToggle: (pluginId: string, on: boolean) => void = (_pluginId: string, _on: boolean): void => {};
  onClose: () => void = (): void => {};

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
          }
        }, (item: PluginBookScopeItem) => `${item.pluginId}:${item.on ? 1 : 0}`)
      }.width('100%').layoutWeight(1).scrollBar(BarState.Auto)
    }
    .width('100%').height('100%')
    .padding({ left: 20, right: 20, top: 12, bottom: 16 })
  }
}
