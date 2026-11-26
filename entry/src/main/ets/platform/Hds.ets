// 沉浸光感组件库的统一出口。共用代码只从这里取 HDS 符号，不直接引用 @kit.UIDesignKit。
// HdsTabs 例外：它带专属属性，转一手导出后编译器认不出配对的属性类，使用处直接从 @kit.UIDesignKit 引入。
export {
  HdsAnimationMode,
  HdsBarWidthRangeOptions,
  HdsColorPicker,
  HdsColorPickerOptions,
  HdsColorPickerTabType,
  HdsListItem,
  HdsSnackBar,
  HdsSwipeActionOptions,
  HdsTabsController,
  SnackBarIconOptions,
  SnackBarMessageOptions,
  SnackBarOperationOptions,
  SnackBarOperationType,
  hdsMaterial
} from '@kit.UIDesignKit';
