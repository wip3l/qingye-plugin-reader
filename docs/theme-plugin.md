# 应用主题插件开发指南（`contributes.themes`）

本文档说明如何通过标准 `.qyplugin` 声明式插件为万象轻页（`io.qingye.modular`）提供完整应用主题：支持浅色 / 深色双模式配色、阅读页背景与角饰、正文对话气泡与边框、段评气泡、章首装饰、听书面板、导航图标、主题书封/书框/文件夹、书架与首页背景图、启动封面、自带字体与预设排版。

主题插件采用 `runtime: "declarative"`（也可由 `js` / `python` / `html` 插件附带提供），**无需任何运行时权限**，安装启用后立即出现在「我的 › 主题」中，并支持插件调试台热重载。

---

## 1. 目录结构

```text
my-theme-plugin/
├── manifest.json             # 必填：声明 runtime: "declarative" 与 contributes.themes
├── themes/
│   └── ink-garden.json       # 必填：主题配置 JSON（可声明多套主题）
└── assets/                   # 可选：图片（PNG/WebP/JPG/GIF/SVG）与字体（TTF/OTF/TTC）
    ├── logo.svg
    ├── preview.webp
    ├── reader_corner_light.svg
    ├── reader_corner_dark.svg
    ├── tts_light.svg
    └── tts_dark.svg
```

完整可运行示例请参考：[tools/plugin-sdk/examples/sample-theme-pack](../tools/plugin-sdk/examples/sample-theme-pack/)。

---

## 2. `manifest.json` 声明

```json
{
  "format": "qyplugin",
  "formatVersion": 1,
  "id": "io.qingye.sample.theme.inkgarden",
  "name": "墨韵茶笺主题",
  "version": "1.0.0",
  "runtime": "declarative",
  "author": "作者名",
  "description": "温润茶纸与青黛墨韵",
  "minAppVersion": "1.0.0",
  "permissions": [],
  "contributes": {
    "themes": [
      {
        "id": "ink-garden",
        "name": "墨韵茶笺",
        "description": "温润茶纸与青黛墨韵，静心悦读",
        "author": "作者名",
        "baseTheme": "plain-default",
        "theme": "themes/ink-garden.json"
      }
    ]
  }
}
```

### 字段说明

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | 主题 ID，正则 `/^[a-z0-9][a-z0-9._-]{0,31}$/i`，同一插件内不可重复；宿主运行期拼接为 `pack:<pluginId>~<themeId>`。 |
| `name` | 是 | 显示名称（不超过 24 字）。 |
| `theme` | 是 | 相对插件根目录的主题 JSON 路径（禁止 `..` 与绝对路径）。 |
| `description` | 否 | 主题简介，展示在主题列表与详情页。 |
| `author` | 否 | 主题作者；缺省时回退到插件顶层 `author`。 |
| `baseTheme` | 否 | 基底主题 ID（`plain-default` 或 `plain-base`，默认 `plain-default`）；未显式配置的部件与色值自动继承基底。 |

---

## 3. 主题 JSON 结构

主题 JSON 可以直接把各部件字段写在顶层，也兼容嵌套在 `parts` 对象下：

```json
{
  "baseTheme": "plain-default",
  "light": {
    "colors": {
      "pageColor": "#F4EFE6",
      "cardColor": "#FBF8F2",
      "inputColor": "#EAE2D3",
      "primaryTextColor": "#27241F",
      "subTextColor": "#726A5E",
      "dividerColor": "#DDD3C2",
      "accentColor": "#2D5F5D",
      "buttonColor": "#2D5F5D",
      "dangerColor": "#B8423B"
    },
    "reader": {
      "backgroundColor": "#F5EFE3",
      "textColor": "#2A2621",
      "subTextColor": "#7E7568",
      "contentTone": "light",
      "backgroundMode": "ornaments",
      "leading": "assets/reader_corner_light.svg",
      "trailing": "assets/reader_corner_light.svg",
      "leadingScale": 1.0,
      "trailingScale": 1.0,
      "leadingInset": 1.0,
      "trailingInset": 1.0
    },
    "emphasis": {
      "mode": "bubble",
      "bubbleStyle": "paper",
      "color": "#DCE8E5",
      "textColor": "#1F4745"
    },
    "commentBubble": {
      "shape": "pill",
      "fill": "#DCE8E5",
      "text": "#1F4745",
      "stroke": "#9BBAB4"
    },
    "titleEmphasis": {
      "mode": "none"
    },
    "chapterHead": {
      "numberColor": "#2D5F5D",
      "dropCapLines": 2,
      "dropCapStyle": "boxed",
      "dropCapColor": "#2D5F5D"
    }
  },
  "dark": { "...同 light 结构..." },
  "ttsPanel": {
    "light": {
      "artwork": "assets/tts_light.svg",
      "skyColor": "#F4EFE6",
      "surfaceColor": "#FBF8F2",
      "glowColor": "#1F2D5F5D"
    },
    "dark": {
      "artwork": "assets/tts_dark.svg",
      "skyColor": "#141817",
      "surfaceColor": "#1C2220",
      "glowColor": "#2878B8B2"
    }
  },
  "navigation": {
    "bookshelf": "assets/nav_shelf.svg",
    "explore": "assets/nav_explore.svg",
    "mine": "assets/nav_mine.svg",
    "labels": "hidden"
  },
  "book": {
    "covers": ["assets/cover_01.webp", "assets/cover_02.webp"],
    "shelfFrame": "assets/frame.svg",
    "shelfFolder": "assets/folder.webp"
  },
  "startup": {
    "light": {
      "image": "assets/startup_light.webp",
      "title": "墨韵茶笺",
      "subtitle": "一灯一卷"
    },
    "dark": {
      "image": "assets/startup_dark.webp",
      "title": "墨韵茶笺",
      "subtitle": "一灯一卷"
    }
  },
  "bubble": { "cap": "assets/bubble_cap.png", "frame": "assets/bubble_frame.png" },
  "homeBackdrop": { "light": "assets/home_light.webp", "dark": "assets/home_dark.webp" },
  "logo": "assets/logo.svg",
  "preview": "assets/preview.webp",
  "typography": { "appFont": "assets/theme.ttf" },
  "radius": { "small": 6, "medium": 12, "large": 18, "card": 16, "button": 20, "bubble": 8 },
  "readerLayout": {
    "fontSize": 20,
    "letterSpacing": 0.4,
    "lineHeight": 15,
    "paragraphSpacing": 6,
    "marginLeft": 24,
    "marginRight": 24,
    "marginTop": 24,
    "marginBottom": 24
  }
}
```

### 安全与配额限制

- **素材路径**：所有引用的图片/字体必须是插件包内的安全相对路径（禁止 `..`、绝对路径、`file://`、`http://`、`https://` 等）。
- **SVG 安全校验**：所有 `.svg` 素材在加载时会校验，禁止 `<script>`、`<image>`、`<use>`、`<filter>`、`href=`、`url(` 等不安全特性。
- **包体积配额**：单个 `.qyplugin` 压缩包上限 `64 MiB`，解压总大小上限 `128 MiB`，最多 `256` 个文件。

---

## 4. 校验、打包与热重载

```bash
# 校验清单、主题 JSON 与目录结构
node tools/plugin-sdk/cli/qyplugin.mjs validate tools/plugin-sdk/examples/sample-theme-pack

# 打包为 .qyplugin 安装包
node tools/plugin-sdk/cli/qyplugin.mjs pack tools/plugin-sdk/examples/sample-theme-pack ./dist/ink-garden.qyplugin

# 局域网实时热重载调试
node tools/plugin-sdk/cli/qyplugin.mjs serve tools/plugin-sdk/examples/sample-theme-pack --port 8765
```

在手机端「我的 › 插件管理」导入或通过链接安装并启用插件后，前往「我的 › 主题」即可实时预览并应用主题。停用或卸载插件时，若当前正在使用该插件主题，应用会自动回退至内置默认主题「素笺」。
