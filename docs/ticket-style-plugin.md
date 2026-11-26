# 票夹自定义票面样式插件开发指南

万象轻页支持通过标准 `.qyplugin` 插件包的 `contributes.ticketStyles` 扩展点，为「票夹」新增社区自定义票面样式（通用插件打包、签名与发布规范见 [插件开发指南](plugin-development.md)）。

票面采用**声明式 JSON 模板 + 原生 ArkUI 渲染**架构：

- **零代码、零权限**：不需要写脚本，也不需要申请任何隐私权限；宿主在渲染时按书填入只读展示字段。
- **原生特性全保留**：自定义票样自动复用宿主的封面 AI 超分、原始/书架封面切换、封面动态取色（`@accent`）、缺口/齿孔裁切、透明阴影、3D 翻面、标读过出票动画、以及高清透明底存图与分享。
- **一包多样式 + 可配置参数**：一个插件可包含多套票面样式，并可直接结合 `manifest.settings` 让用户自定义票面抬头、落款印字或开关元素。

完整可安装示例见仓库：
- [classic-ticket-styles](../tools/plugin-sdk/examples/classic-ticket-styles)（官方经典票样包：藏书卡、借书卡、车票）
- [sample-ticket-boarding](../tools/plugin-sdk/examples/sample-ticket-boarding)（社区示例：登机牌、拍立得）

## 目录

- [1. 快速开始](#1-快速开始)
- [2. `manifest.json` 声明](#2-manifestjson-声明)
- [3. 模板文件结构（`300` 设计宽度体系）](#3-模板文件结构300-设计宽度体系)
- [4. 支持的节点类型（`root` 及 `children`）](#4-支持的节点类型root-及-children)
- [5. 动态颜色令牌、条件表达式与插值变量](#5-动态颜色令牌条件表达式与插值变量)
- [6. 设计与调试建议](#6-设计与调试建议)

---

## 1. 快速开始

```bash
# 1. 初始化声明式票样脚手架
node tools/plugin-sdk/cli/qyplugin.mjs init ./my-ticket --runtime declarative --id io.example.myticket

# 2. 校验清单与模板 JSON
node tools/plugin-sdk/cli/qyplugin.mjs validate ./my-ticket

# 3. 打包生成 .qyplugin（公开发布建议加上 --sign <私钥.pem>）
node tools/plugin-sdk/cli/qyplugin.mjs pack ./my-ticket ./dist/my-ticket.qyplugin

# 4. 局域网联调：在手机「我的 › 插件管理 › 添加 › 从链接安装」或「插件调试台 › 热重载」拉取
node tools/plugin-sdk/cli/qyplugin.mjs serve ./my-ticket --port 8765
```

---

## 2. `manifest.json` 声明

纯票面样式包推荐设置 `"runtime": "declarative"`（无需 `main`，零权限）：

```json
{
  "format": "qyplugin",
  "formatVersion": 1,
  "id": "io.community.boarding-pass",
  "name": "登机牌与拍立得票样",
  "version": "1.0.0",
  "author": "YourName",
  "description": "为票夹新增两套定制票面",
  "runtime": "declarative",
  "permissions": [],
  "settings": [
    {
      "key": "airlineName",
      "type": "text",
      "label": "航空公司抬头",
      "default": "QINGYE AIRLINES"
    }
  ],
  "contributes": {
    "ticketStyles": [
      {
        "id": "boarding",
        "name": "登机牌",
        "aspectRatio": 1.88,
        "coverWidth": 88,
        "template": "styles/boarding.json",
        "backTemplate": "styles/boarding-back.json",
        "fonts": [
          { "family": "MyMono", "src": "assets/MyMono.ttf" }
        ]
      }
    ]
  }
}
```

### `ticketStyles` 字段说明

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string` | 是 | 1–32 位样式标识（匹配 `/^[a-z0-9][a-z0-9._-]{0,31}$/i`，包内唯一） |
| `name` | `string` | 是 | 显示在票夹样式切换栏的名称（最多 16 字符，建议 2–5 个汉字） |
| `template` | `string` | 是 | 正面模板 JSON 的包内相对路径 |
| `backTemplate` | `string` | 否 | 背面模板 JSON 的包内相对路径；**省略时自动使用宿主标准背面**（短评、摘录与 28 天阅读日历，自动匹配你的票面外形与纸色） |
| `aspectRatio` | `number` | 否 | 估算高宽比（`0.4`–`4.0`，默认 `1.65`），用于出票动画定宽 |
| `coverWidth` | `number` | 否 | 封面在 `300` 设计宽度中的显示宽（`32`–`300`，默认 `100`），用于封面解码清晰度与 AI 超分目标尺寸 |
| `fonts` | `{ family, src }[]` | 否 | 随包附带的 `.ttf`/`.otf` 字体（最多 4 个），模板 `text.fontFamily` 直接填 `family` 即可 |

---

## 3. 模板文件结构（`300` 设计宽度体系）

所有数值坐标、字号、间距、圆角均按 **`300` 逻辑宽度**编写，宿主会自动按实际 `cardWidth / 300` 等比缩放（从详情页 56vp 小票根到 320vp 高清大图保持一致比例）。

```json
{
  "version": 1,
  "backgroundColor": "#F8F5EE",
  "backgroundImage": "assets/paper.png",
  "backgroundFit": "cover",
  "backPaperColor": "#FBFAF6",
  "backEnglish": true,
  "shape": {
    "corner": 10,
    "notchFromBottom": 96,
    "notchR": 10,
    "scallopR": 6,
    "scallopStep": 18,
    "topScallops": false,
    "bottomScallops": true
  },
  "root": {
    "type": "column",
    "width": "full",
    "children": []
  }
}
```

### 顶层字段说明

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `version` | `1` | `1` | 模板版本号，固定为 `1` |
| `backgroundColor` | `string` | `"#F7F1E3"` | 票面底色（支持颜色令牌） |
| `backgroundImage` | `string` | — | 包内背景纹理图相对路径（可选） |
| `backgroundFit` | `"cover" \| "contain" \| "fill" \| "tile"` | `"cover"` | 背景图填充/平铺方式 |
| `backPaperColor` | `string` | `"#FBF8F1"` | 使用宿主标准背面时的纸张底色 |
| `backEnglish` | `boolean` | `false` | 宿主标准背面标签是否使用英文风格 |
| `shape` | `object` | `{}` | 外廓裁切参数（见下方） |
| `root` | `Node` | 必填 | 根节点对象 |

### 外廓裁切 `shape`

- `corner`：四角圆角半径（`0`–`80`）
- `notchY` / `notchFromBottom`：两侧半圆撕口圆心位置；`notchY` 相对顶边（`0`–`1200`），`notchFromBottom` 相对底边（`0`–`1200`，自适应高度票面优先推荐 `notchFromBottom`）
- `notchR`：撕口半圆半径（`0`–`40`）
- `scallopR` / `scallopStep` / `topScallops` / `bottomScallops`：顶边或底边等距半圆齿孔（`scallopR`: `0`–`24`，`scallopStep`: `0`–`80`）

---

## 4. 支持的节点类型（`root` 及 `children`）

单份模板节点总数上限 `200`，最大嵌套深度 `12`。

### 通用属性（所有节点可用）

- `when`：条件显示表达式（支持 `!` 取反，详见 [第 5 节](#条件显示表达式-when)）
- `width` / `height`：数字（300 设计单位，`0.5`–`2000`）或 `"full"` / `"100%"`（省略或 `0` 表示自适应）
- `aspectRatio`：宽高比（`0`–`10`）
- `weight`：在 `row`/`column` 中的 `layoutWeight`（`0`–`100`）
- `padding` / `margin`：数字、`[上下, 左右]`、`[上, 右, 下, 左]` 或 `{ top, right, bottom, left }`（每边 `-200`–`200`）
- `backgroundColor`、`gradient`（`{ angle?, repeating?, colors: string[], stops?: number[] }`，至少 2 色、最多 8 色）
- `borderRadius`（`0`–`150`）、`borderWidth`（`0`–`20`）、分边边框 `borderTop` / `borderRight` / `borderBottom` / `borderLeft`（`0`–`20`）、`borderColor`、`borderStyle`（`solid` / `dashed` / `dotted`）
- `opacity`（`0`–`1`）、`rotate`（`-360`–`360` 角度）、`clip`（是否按圆角裁切子节点）、`posX` / `posY`（`stack` 内绝对定位）
- `align`（`start` / `center` / `end`）、`justify`（`start` / `center` / `end` / `between` / `around`）、`space`（子节点间距，`0`–`120`）

### 节点清单

| `type` | 用途 | 专有字段 |
| --- | --- | --- |
| `column` / `row` / `stack` / `box` | 布局容器 | `children` |
| `spacer` | 弹性空白占位 | — |
| `text` | 文本与模板插值 | `text`、`fallback`（`text` 插值后为空白时回退）、`fontSize`（`6`–`96`，默认 `12`）、`fontWeight`（`normal`/`medium`/`bold`/`bolder`）、`fontFamily`（`"serif"` 为内置衬线体或包内自定义字体名）、`color`、`letterSpacing`（`-4`–`30`）、`lineHeight`、`maxLines`（`0`–`40`）、`textAlign`（`start`/`center`/`end`）、`tnum`（等宽数字）、`uppercase`（全大写） |
| `cover` | 书籍封面（直连宿主 `BookCover` 与 AI 超分） | `width`、`height`、`borderRadius`、`backgroundColor`（占位色） |
| `image` | 包内静态图片（PNG/JPG/WebP/SVG） | `src`（必填，包内相对路径）、`fit`（`contain`/`cover`/`fill`）、`tint`（单色 SVG 着色，支持颜色令牌） |
| `divider` | 实线 / 虚线 / 圆点撕口线 | `color`、`thickness`（`0.5`–`24`）、`dashed`、`dots`、`dotCount`（`4`–`48`）、`dotSize`（`1.5`–`16`） |
| `barcode` | 由书名生成的确定性装饰条码 | `color`、`height`、`count`（`10`–`60`，默认 `30`） |
| `qrcode` | 由书名生成的装饰二维码 | `color`、`bgColor`（默认 `#FFFFFF`）、`size`（`16`–`200`，默认 `48`）、`cells`（`7`–`15`，默认 `9`） |
| `stamp` | 状态印章（已读/在读/弃读） | `text`、`color`、`stampShape`（或 `shape`：`circle`/`rect`/`oval`）、`size`、`rotate` |
| `logTable` | 借书卡式每日阅读时长表 | `color`、`headerColor`、`lineColor`、`dateColor`、`maxRows`（`1`–`10`，默认 `6`）、`fixedRows`（`0`–`10` 固定行数补空行）、`showFinishRow`（布尔，末行显示完读标记）、`stampTilt`（布尔，印章微倾） |
| `heatmap` | 28 天阅读日历热力图（背面用） | `colors`（5 级色数组，长度须为 5）、`columns`（`7` 或 `14`） |

---

## 5. 动态颜色令牌、条件表达式与插值变量

### 颜色令牌

可用于任意 `color`、`backgroundColor`、`borderColor`、`tint`、`gradient.colors` 字段：

| 令牌 | 含义 |
| --- | --- |
| `@accent` | 宿主从书籍封面自动提取的主强调色（无封面或灰阶封面回退 `#B3352E`） |
| `@accentSoft` | 强调色浅透明版本（约 14% 不透明度） |
| `@accentMid` | 强调色中等透明版本（约 35% 不透明度） |
| `@statusColor` | 阅读状态色（已读 `#B3352E`、在读 `#2E5F9A`、弃读 `#7D7D7D`） |
| `@statusSoft` | 状态色浅透明版本（约 16% 不透明度） |
| `@notchColor` | 撕口/底板背景色（适合绘制拟真打孔或遮罩点） |

### 条件显示表达式 `when`

`when` 支持内置布尔标志、任意非空插值变量以及前缀 `!` 取反（如 `"!quote"`）：

- **状态与媒体类型**：`isRead`、`isReading`、`isDropped`、`isNovel`、`isAudio`、`isComic`
- **内容存在性**：`rating`、`number`、`review`、`quote`、`tags`、`log`、`author`、`endDate`、`duration`
- **插件设置**：`setting.<key>`（布尔取自身，数字非 `0` 为真，文本去空白非空为真）

### 插值变量（`{{变量名}}`）

- **书籍**：`bookName`、`author`（空时为「佚名」）、`authorRaw`（空时为空串）、`originName`、`typeLabel`、`tags`、`tagLine`
- **编号与状态**：`number`、`numberText`（如 `No.0042`）、`trainNumber`（如 `A0042`/`在途`/`已下车`）、`trainTripText`（`第42次`/`进行中`/`未到站`）、`status`（`read`/`reading`/`dropped`）、`stampText`、`checkText`、`arrivalStation`、`arrivalSub`
- **时长与评分**：`duration`（如 `12.5 小时`）、`durationValue`、`durationUnit`、`durationLabel`、`sessionLabel`、`borrowSummary`（如 `共 7 日 · 12.5 小时`）、`activeDays`、`activeDaysText`、`rating`、`ratingText`（如 `★ 4.5`）、`stars`
- **日期与摘要**：`startDate`、`endDate`、`startDateIso`、`endDateIso`、`startMonthDay`、`endMonthDay`、`year`、`rangeText`、`rangeBracketed`（`— 起止日期 —`）、`yearLine`、`summaryLine`
- **短评与摘录**：`review`、`quote`、`annotationCount`、`calendarEndDate`
- **插件设置**：`setting.<key>`（读取 `manifest.settings` 中用户的配置值）

---

## 6. 设计与调试建议

- **善用 `fallback` 与 `when`**：未打分、未写摘录或无阅读时长的书也会出票，建议用 `when: "rating"` 或 `text: "{{numberText}}", fallback: "{{stampText}}"` 避免空行或孤立分隔符。
- **合理设置 `coverWidth`**：该值决定封面解码与 AI 超分目标分辨率；若封面实际占宽 120 设计单位却把 `coverWidth` 留成默认值，高清存图时会略显模糊。
- **撕口与内边距协调**：使用 `notchFromBottom` 或 `topScallops`/`bottomScallops` 时，撕口附近文本/边框建议留出大于 `notchR` / `scallopR` 的内边距，避免被外廓裁切。
- **使用 `qyplugin serve` 快速预览**：修改 JSON 模板后无需重新打包拷贝，直接在手机端「插件调试台 › 热重载」拉取，切回票夹即可查看效果。
