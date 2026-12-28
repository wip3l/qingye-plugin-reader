# 万象轻页插件开发指南

本文档定义万象轻页（`io.qingye.modular`）的 `.qyplugin` 插件包规范、四种运行时（`js`、`python`、`html`、`declarative`）、宿主能力接口（`qingye.*` / `window.qingye.*`）、扩展点契约（`contributes`）以及 CLI 开发调试流程。

## 目录

- [1. 架构概览与快速开始](#1-架构概览与快速开始)
  - [1.1 四种运行时对比](#11-四种运行时对比)
  - [1.2 五分钟上手](#12-五分钟上手)
- [2. 插件包格式、配额与签名升级](#2-插件包格式配额与签名升级)
  - [2.1 目录结构](#21-目录结构)
  - [2.2 压缩包与运行配额限制](#22-压缩包与运行配额限制)
  - [2.3 签名、信任与升级规则](#23-签名信任与升级规则)
- [3. 清单规范（`manifest.json`）](#3-清单规范manifestjson)
  - [3.1 完整示例与顶层字段](#31-完整示例与顶层字段)
  - [3.2 声明式设置表单（`settings`）](#32-声明式设置表单settings)
  - [3.3 设置页快捷动作（`actions`）](#33-设置页快捷动作actions)
  - [3.4 权限模型与扩展点权限约束](#34-权限模型与扩展点权限约束)
  - [3.5 网络请求与 SSRF 防护规则](#35-网络请求与-ssrf-防护规则)
  - [3.6 在线内容扩展使用须知触发条件](#36-在线内容扩展使用须知触发条件)
- [4. 四种运行时与执行模型](#4-四种运行时与执行模型)
  - [4.1 JavaScript 运行时（`runtime: "js"`）](#41-javascript-运行时runtime-js)
  - [4.2 Python 运行时（`runtime: "python"`）](#42-python-运行时runtime-python)
  - [4.3 HTML 沙箱面板运行时（`runtime: "html"` 及混合面板）](#43-html-沙箱面板运行时runtime-html-及混合面板)
  - [4.4 声明式资源运行时（`runtime: "declarative"`）](#44-声明式资源运行时runtime-declarative)
  - [4.5 会话池、并发模型与二进制传参规范](#45-会话池并发模型与二进制传参规范)
- [5. 宿主 API 参考（`qingye.*`）](#5-宿主-api-参考qingye)
  - [接口从哪个版本起可用](#接口从哪个版本起可用)
  - [环境、配置、密钥与存储](#环境配置密钥与存储)
  - [沙箱文件系统（`qingye.fs`）](#沙箱文件系统qingyefs)
  - [网络请求（`qingye.http`）](#网络请求qingyehttp)
  - [解析与加解密（`qingye.parser` / `qingye.crypto`）](#解析与加解密qingyeparser--qingyecrypto)
  - [阅读器、插件管理、书源、UI 与日志](#阅读器插件管理书源ui-与日志)
  - [后台音频托管（`qingye.audio`）](#后台音频托管qingyeaudio)
  - [宿主视频播放托管（`qingye.video.player`）](#宿主视频播放托管qingyevideoplayer)
- [6. 扩展点契约详解（`contributes`）](#6-扩展点契约详解contributes)
  - [6.1 `translation`（翻译引擎）](#61-translation翻译引擎)
  - [6.2 `readerActions`（阅读器划词 / 菜单动作）](#62-readeractions阅读器划词--菜单动作)
  - [6.3 `contentProcessor`（章节正文后处理器）](#63-contentprocessor章节正文后处理器)
  - [6.4 `interaction`（段落互动气泡与面板）](#64-interaction段落互动气泡与面板)
  - [6.5 `tts`（自定义朗读合成引擎）](#65-tts自定义朗读合成引擎)
  - [6.6 `formatImporters`（本地电子书格式导入器）](#66-formatimporters本地电子书格式导入器)
  - [6.7 `catalogConnectors`（远程书库目录连接器）](#67-catalogconnectors远程书库目录连接器)
  - [6.8 `contentSource` / `contentSources`（在线内容源）](#68-contentsource--contentsources在线内容源)
  - [6.9 `sourceManager`（书源管理与在线阅读模块）](#69-sourcemanager书源管理与在线阅读模块)
    - [6.9.1 `syncManager`（官方云同步模块）](#691-syncmanager官方云同步模块)
    - [6.9.2 `accountManager`（账号登录模块）](#692-accountmanager账号登录模块)
    - [6.9.3 `mimoManager`（MiMo 朗读模块）](#693-mimomanagermimo-朗读模块)
    - [6.9.4 `castManager`（多角色朗读模块）](#694-castmanager多角色朗读模块)
    - [6.9.5 官方 AI 增强管理模块](#695-官方-ai-增强管理模块aisuperresmanager--aicolormanager--aitranslatemanager--aisubtitlemanager--eyeturnmanager)
  - [6.10 `tools`（独立工具面板）](#610-tools独立工具面板)
    - [6.10.1 `homeTabs`（首页底栏快捷面板与轻应用收纳）](#6101-hometabs首页底栏快捷面板与轻应用收纳)
    - [6.10.2 借用户书源做发现页（`source.read`）](#6102-借用户书源做发现页sourceread)
  - [6.11 `ticketStyles`（票夹自定义票面样式）](#611-ticketstyles票夹自定义票面样式)
  - [6.12 `exporters`（受控单书导出器）](#612-exporters受控单书导出器)
  - [6.13 `readerEvents`（低频阅读生命周期事件）](#613-readerevents低频阅读生命周期事件)
  - [6.14 `subtitle`（外挂字幕数据源）](#614-subtitle外挂字幕数据源)
  - [6.15 `videoRefresh`（视频直链过期刷新）](#615-videorefresh视频直链过期刷新)
  - [6.16 `bookCards`（书籍详情页信息卡）](#616-bookcards书籍详情页信息卡)
- [7. CLI 工具、真机联调与参考示例](#7-cli-工具真机联调与参考示例)
  - [7.1 `qyplugin` 命令行工具](#71-qyplugin-命令行工具)
  - [7.2 应用内插件调试台与热重载](#72-应用内插件调试台与热重载)
  - [7.3 安装方式与参考示例](#73-安装方式与参考示例)
- [8. 常见问题与最佳实践](#8-常见问题与最佳实践)

---

## 1. 架构概览与快速开始

万象轻页采用**最小权限沙箱 + 宿主能力代理**架构：插件脚本运行在独立 C++ 工作线程（QuickJS / PocketPy），界面面板运行在离线隔离的 ArkWeb 容器内，所有网络、存储、解析与阅读器操作都经过宿主的能力守卫（`PluginCapabilityGuard`）校验权限与白名单后执行。

```mermaid
flowchart LR
  Host["万象轻页宿主 (ArkTS / ArkUI)"] --> Guard["能力守卫 PluginCapabilityGuard\n(权限 / 域名白名单 / SSRF / 路径沙箱)"]
  Guard --> JS["QuickJS 线程\n(runtime: js)"]
  Guard --> PY["PocketPy 线程\n(runtime: python)"]
  Host --> Web["离线 ArkWeb 面板\n(https://plugin.qingye.local)"]
  Web <-->|"WebMessagePort\nwindow.qingye.*"| Guard
  Host --> Decl["原生声明式渲染\n(runtime: declarative)"]
```

### 1.1 四种运行时对比

| `runtime` | 引擎 / 容器 | 是否需要 `main` | 允许声明的扩展点 | 典型场景 |
| --- | --- | --- | --- | --- |
| `js` | 独立 C++ 线程 QuickJS（ES2020）+ 内置 WebAssembly（toywasm） | 必填 | 全部扩展点（可附带 HTML 面板） | 词典、翻译、在线内容源、书源管理、TTS、算法/Wasm 插件、工具面板 |
| `python` | 独立 C++ 线程 PocketPy v1.4.6 + 内置 `qingye.wasm`（toywasm） | 必填 | 全部扩展点（可附带 HTML 面板） | 文本排版净化、二进制格式解析（如 `.fb2`）、内容源与 Wasm 算法处理 |
| `html` | 离线强隔离 ArkWeb 面板 | 不可填后台入口 | 仅界面类：`readerActions`（须带 `panel`）、`tools`、`homeTabs`、`ticketStyles` 及官方管理模块面板（`sourceManager` 不可带 `preprocessImportHandler`） | 番茄钟、后台白噪音伴听、离线读书随记、纯前端轻应用 |
| `declarative` | 原生 ArkUI 声明式渲染 | 不可填 | 仅 `ticketStyles` | 零代码、零权限自定义票夹票面样式 |

### 1.2 五分钟上手

仓库内置零外部依赖的 Node.js CLI 工具 [qyplugin.mjs](../tools/plugin-sdk/cli/qyplugin.mjs)，四步即可完成开发与真机联调：

```bash
# 1. 初始化脚手架（--runtime 支持 js | python | html | declarative）
node tools/plugin-sdk/cli/qyplugin.mjs init ./my-plugin --runtime js --id io.example.wordcount

# 2. 校验 manifest.json、权限匹配、入口文件与体积配额
node tools/plugin-sdk/cli/qyplugin.mjs validate ./my-plugin

# 3. 打包为标准 .qyplugin 安装包（自动输出体积与 SHA-256）
node tools/plugin-sdk/cli/qyplugin.mjs pack ./my-plugin ./dist/my-plugin.qyplugin

# 4. 启动局域网开发服务，手机端「我的 › 插件管理 › 添加 › 从链接安装」或「插件调试台 › 热重载」拉取
node tools/plugin-sdk/cli/qyplugin.mjs serve ./my-plugin --port 8765
```

> [!TIP]
> 编写 JS / Python 插件时，可引入仓库自带的类型声明获得完整补全：
> - TypeScript / JS（JSDoc / `tsconfig`）：[qingye.d.ts](../tools/plugin-sdk/types/qingye.d.ts)
> - Python（Pyright / Pylance / mypy）：[qingye.pyi](../tools/plugin-sdk/stubs/qingye.pyi)

---

## 2. 插件包格式、配额与签名升级

`.qyplugin` 本质是标准 ZIP 压缩归档（UTF-8 文件名，仅支持 `Store(0)` 与 `Deflate(8)`；不支持 ZIP64、加密压缩包或大小写折叠后重名的条目）。安装器要求根目录存在 `manifest.json`；若压缩包最外层多包了一层唯一父目录（例如 `my-plugin/manifest.json`），安装器会自动剥离该单层目录。

### 2.1 目录结构

```text
my-plugin.qyplugin (ZIP)
├── manifest.json             # 必填：插件清单、权限与扩展点声明
├── META-INF/
│   └── qyplugin.sig.json     # 可选：由 qyplugin pack --sign 自动生成的 Ed25519 签名清单
├── src/
│   ├── index.js              # runtime="js" 入口（支持相对路径 ES Module import）
│   └── main.py               # runtime="python" 入口（支持包内相对/子模块 import）
├── assets/                   # 静态资源：HTML 面板、CSS/JS、图标、图片、字体（面板仅允许访问 assets/ 及根 HTML）
│   ├── icon.png
│   └── panel.html
└── styles/                   # 可选：ticketStyles 票面 JSON 模板目录

# 运行时由宿主自动创建并维护（不要打进 ZIP）：
# <installDir>/data/          # 插件私有可读写数据目录（升级保留，卸载清空）
```

### 2.2 压缩包与运行配额限制

| 限制项 | 上限 | 说明 |
| --- | --- | --- |
| `.qyplugin` 压缩包体积 | `64 MiB` | `qyplugin pack` 与安装预检同步校验 |
| 解压后总体积 | `128 MiB` | 防止 ZIP 炸弹 |
| 包内最大条目数 | `256` | ZIP 归档条目总数上限（手动压缩时含目录条目，`qyplugin pack` 仅写入文件条目）；禁止符号链接、`..`、绝对路径、盘符 `:` 与空字节 |
| 单脚本模块文件体积 | `8 MiB` | QuickJS / PocketPy 模块加载器强制限制 |
| 单次调用 / 返回二进制载荷 | `32 MiB` | `Uint8Array` / `ArrayBuffer` / Python `bytes` |
| 单插件 KV 存储总量 | `8 MiB` | 按 JSON 序列化后长度计算（可重新获取的大容量数据用 `qingye.cache`，其余用 `qingye.fs` 写入 `data/`） |
| 单插件文件缓存 | `64 MiB` / `2000` 项 | `qingye.cache`，单个值最大 `8 MiB`，满了淘汰最久没用的 |
| 单个 HTML 面板静态资源 / 代理图片 | `16 MiB` | `PluginSandboxWebView` 拦截读取与受控图片代理上限 |
| 面板 `WebMessagePort` 单条 RPC 载荷 | JSON `16 MiB` / 二进制 `32 MiB` | 二进制以 `ArrayBuffer` 单独传递、不经 Base64；单面板同时处理的 RPC 最多 `6` 个，其余排队；大图片请改用 `window.qingye.ui.proxyImageUrl()` |
| 脚本会话内存 / 栈上限 | `64 MiB` / `1 MiB` | 含内置 WebAssembly 线性内存与模块内存占用；每次调用结束后自动执行 GC |
| 并发脚本会话上限 | 单插件 `4` / 全局 `12` | 超出时按 FIFO 队列等待，防止多源并发搜索/抓图导致 OOM |

### 2.3 签名、信任与升级规则

签名是可选的（便于本地自用与调试），但**公开发布的插件强烈建议签名**。签名文件 `META-INF/qyplugin.sig.json` 由 `qyplugin pack --sign` 或 `qyplugin serve --sign` 自动生成，请勿手写：

- **算法与覆盖范围**：采用 `Ed25519`。签名覆盖包内除 `META-INF/qyplugin.sig.json` 以外每一个文件的相对路径与 SHA-256。安装时按解压后的实际文件逐一核对——多一个、少一个或字节不符都会拒绝安装，且**不会**降级当作未签名处理。
- **签名者身份**：SPKI DER 公钥的 SHA-256 指纹（安装预览展示前 24 位大写十六进制，每 4 位分组）。
- **首次安装绑定（TOFU）**：已签名插件首次安装后，签名者指纹即与插件 `id` 绑定。后续升级**必须**使用同一把私钥签名；更换密钥或去掉签名都会被拒绝（因为升级会继承原插件的 `data/`、KV 与 HUKS 凭据）。如需更换密钥，必须先卸载旧版（会清空该插件的全部持久化数据）。**请妥善离线备份私钥，丢失私钥将无法向存量用户推送升级。**
- **未签名升级策略**：
  - 旧版未签名 → 新版已签名：允许升级，升级后开始绑定签名者指纹。
  - 新旧均未签名：允许升级，但安装预览会明确提示无法确认作者来源。
- **版本与降级**：按语义化版本比较（`major.minor[.patch][-prerelease]`，预发布版低于同号正式版）。**禁止降级**；同版本允许覆盖重装（用于开发调试与修复）。
- **权限增量提示**：升级预览会单独高亮相对旧版本**新增**的 `permissions` 与 `domains`。
- **升级数据继承**：升级会保留原插件的 `settings`（按新清单裁剪并补齐新增默认值）、`kv` 存储、`data/` 目录与 HUKS `secrets`；卸载会彻底清除上述全部数据及影子书源。
- **官方命名空间**：`io.qingye.` 前缀为官方保留命名空间（应用配置官方签名指纹后，此类 `id` 仅接受官方签名）。社区插件请使用自己的反向域名（如 `com.yourname.myplugin`、`io.community.myplugin`）。

---

## 3. 清单规范（`manifest.json`）

### 3.1 完整示例与顶层字段

```json
{
  "format": "qyplugin",
  "formatVersion": 1,
  "id": "io.example.dict",
  "name": "示例随身词典",
  "version": "1.0.0",
  "author": "Developer",
  "description": "划词释义、生词本与离线英汉翻译",
  "icon": "assets/icon.png",
  "runtime": "js",
  "main": "src/index.js",
  "minAppVersion": "1.0.0",
  "permissions": ["storage", "reader.selection", "bookshelf.read", "annotations.write"],
  "domains": [],
  "settings": [
    {
      "key": "autoSave",
      "type": "boolean",
      "label": "自动保存查词记录",
      "description": "命中词条后自动写入插件生词本",
      "default": false
    }
  ],
  "actions": [
    {
      "id": "clear_cache",
      "label": "清空查词缓存",
      "handler": "clearCacheAction"
    }
  ],
  "contributes": {
    "readerActions": [
      {
        "id": "lookup",
        "title": "词典释义",
        "placement": "selection",
        "bookTypes": ["text", "epub"],
        "handler": "lookupWord",
        "panel": "assets/panel.html"
      }
    ]
  }
}
```

| 字段 | 类型 | 必填 | 格式与长度约束 / 说明 |
| --- | --- | --- | --- |
| `format` | `"qyplugin"` | 是 | 固定为 `"qyplugin"` |
| `formatVersion` | `1` | 是 | 固定为 `1` |
| `id` | `string` | 是 | 匹配 `/^[a-z0-9][a-z0-9._-]{2,63}$/`（3–64 位，小写字母/数字开头，推荐反向域名） |
| `name` | `string` | 是 | 插件显示名称（最多 40 字符） |
| `version` | `string` | 是 | 匹配 `/^\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?$/`（最多 32 字符，如 `1.0.0`、`1.2.0-beta.1`） |
| `author` | `string` | 否 | 作者名（最多 40 字符） |
| `description` | `string` | 否 | 插件简介（最多 200 字符） |
| `icon` | `string` | 否 | 包内相对图标路径（最多 128 字符，安装时会校验文件存在） |
| `runtime` | `"js" \| "python" \| "html" \| "declarative"` | 是 | 插件运行环境 |
| `main` | `string` | `js`/`python` 必填 | 包内相对入口脚本路径（如 `src/index.js`、`src/main.py`） |
| `minAppVersion` | `string` | 否 | 声明期望的最低宿主版本（最多 32 字符）；目前宿主不据此拦截安装，见 [接口从哪个版本起可用](#接口从哪个版本起可用) |
| `permissions` | `string[]` | 否 | 最小权限声明列表，未列入已知权限表会校验失败 |
| `domains` | `string[]` | 声明 `network` 时必填 | 允许请求的域名/主机白名单，支持精确域名、`*.example.org`、`localhost`、`IP[:port]` 或 `"*"` |
| `settings` | `object[]` | 否 | 声明式设置表单项，自动在「插件管理 › 插件设置」渲染 |
| `actions` | `object[]` | 否 | 设置页底部动作按钮，点击后调用后台导出函数（仅 `js`/`python`） |
| `settingsStatusHandler` | `string` | 否 | 给设置页提供只读状态行与动作状态的导出函数（仅 `js`/`python`，见 3.3） |
| `contributes` | `object` | 是 | 扩展点声明对象，至少包含一个有效扩展点 |
| `assets` | `object[]` | 否 | 可选额外素材完整性清单：`[{ path, sha256?, size? }]`，安装时校验存在性、字节数与 SHA-256 |
| `backup` | `object` | 否 | 数据备份策略：`{ includeKv?: boolean, kvKeys?: string[] }`（默认随应用备份保存 ≤ 512 KiB 的非敏感 KV，绝不备份 HUKS `secrets`） |

### 3.2 声明式设置表单（`settings`）

宿主会自动将 `settings` 渲染为原生设置页，并在读取 `qingye.config.get()` 时自动合并默认值、按 `min`/`max`/`step` 裁剪数值，以及按合法 `options` 过滤数组项。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `key` | `string` | 是 | 唯一配置键（最多 64 字符） |
| `label` | `string` | 是 | 显示标题（最多 48 字符） |
| `type` | `string` | 是 | `"text"` \| `"secret"` \| `"boolean"` \| `"number"` \| `"slider"` \| `"select"` \| `"multiselect"` \| `"sortable"` \| `"textarea"` |
| `description` | `string` | 否 | 辅助说明文字（最多 160 字符） |
| `placeholder` | `string` | 否 | 输入框占位提示（最多 80 字符） |
| `default` | `string \| number \| boolean \| string[]` | 否 | 默认值（`secret` 不支持明文默认值；`multiselect`/`sortable` 为 `string[]`） |
| `min` / `max` / `step` | `number` | 否 | `number` 与 `slider` 使用；`slider` 默认 `0` / `100` / `1`（要求 `max > min` 且 `step > 0`），自动按步长对齐并钳位 |
| `unit` | `string` | 否 | `slider` 数值后缀单位（最多 12 字符，如 `"%"`、`"x"`、`"ms"`），用于设置页实时回显 |
| `options` | `{ label, value }[]` | `select` / `multiselect` / `sortable` 必填 | 选项列表（自动按 `value` 去重） |
| `toggleable` | `boolean` | 否 | 仅 `sortable` 使用，默认 `true`（允许在排序列表中隐藏/恢复项）；设为 `false` 时仅排序不可隐藏，升级新增选项自动追加至末尾 |
| `group` | `string` | 否 | 小组名（最多 24 字符），显示在这一组第一项上方；同组的几项要连着写 |
| `dependsOn` | `string \| { key, values }` | 否 | 条件满足才显示这一项，见下 |

- 说明超过两行时先收起，读者点一下展开；重要的话写在前面。
- `"dependsOn": "enabled"`：`enabled` 必须是 `boolean` 项，开着才显示。`"dependsOn": { "key": "mode", "values": ["custom"] }`：`mode` 是 `select` 时选中其中一个值才显示，是 `multiselect` / `sortable` 时含有其中一个就显示。
- 读者一拨开关，跟着它的项立即收起或出现，不用先保存；上一级收起时，依赖它的也一起收起。收起的项保留原来的值，`config.get()` 照常能读到，是否生效由插件按总开关判断。
- 指向不存在的项、`values` 不是那一项的选项、几项互相依赖绕成圈，安装时报错。
- 改得和 `default` 不一样的项，标题右边出现「恢复默认」，只恢复这一项（`boolean` 点一下就能改回，`secret` 没有默认值，这两种不显示）；页面底部的「全部恢复默认」把除 `secret` 外的项都填回 `default`。两种都要读者点保存后才生效。
- 能力标记 `capabilities.settingsLayout`；旧宿主忽略这两个字段，所有项都显示、没有小组标题。

`slider`、`multiselect` 与 `sortable` 声明示例：

```json
"settings": [
  {
    "key": "volume",
    "type": "slider",
    "label": "播放音量",
    "min": 0,
    "max": 100,
    "step": 5,
    "unit": "%",
    "default": 80
  },
  {
    "key": "enabledSites",
    "type": "sortable",
    "label": "站点排序与显隐",
    "description": "调整展示顺序或隐藏不需要的站点",
    "toggleable": true,
    "options": [
      { "label": "起点", "value": "qidian" },
      { "label": "番茄", "value": "fanqie" },
      { "label": "晋江", "value": "jjwxc" }
    ],
    "default": ["qidian", "fanqie", "jjwxc"]
  }
]
```

> [!IMPORTANT]
> `type: "secret"` 的配置项**不会**出现在 `qingye.config.get()` 中，而是由宿主加密写入硬件级密钥库（HUKS）。插件代码必须声明 `"secrets"` 权限，并通过 `qingye.secrets.get(key)` 读取。

### 3.3 设置页快捷动作（`actions`）

仅 `runtime: "js"` 与 `runtime: "python"` 支持。在插件设置页底部显示为操作按钮，适合做「测试连接」「登录账号」「清空缓存」「打开管理页」等操作：

```json
"actions": [
  { "id": "test_conn", "label": "测试接口连通性", "handler": "testConnection", "description": "用上面填的地址试一次" },
  { "id": "logout", "label": "退出登录", "handler": "logout", "danger": true, "confirm": "本机保存的登录信息会删除，需要重新登录。" }
],
"settingsStatusHandler": "settingsStatus"
```

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` / `label` / `handler` | `string` | 是 | 标识（最多 48 字符）、标题（最多 32 字符）、导出函数名 |
| `description` | `string` | 否 | 标题下的一行说明（最多 160 字符） |
| `danger` | `boolean` | 否 | 不好撤销的操作：标题用警示色，执行前先让读者确认 |
| `confirm` | `string` | 否 | 确认框里的说明（最多 200 字符）；没写 `danger` 也会确认 |

- 用户点击按钮时，宿主会**先自动保存当前设置表单与密钥**，再调用 `handler({ actionId })`。
- 默认 CPU `3s` / 墙钟 `45s`；若插件声明了 `webview.verify` 权限，单次动作墙钟超时自动放宽至 `300s`（方便完成交互式登录/人机验证）。
- 若 `handler` 返回非空字符串，宿主直接以 Toast 展示给用户；否则提示「已执行：<label>」。
- 执行完宿主重新读一遍设置并刷新状态行；`handler` 里用 `config.set` 改的值会直接显示出来。

**状态行（`settingsStatusHandler`）**：让读者不用打开面板就知道插件现在的状态，例如「已启用 4 个来源」「已登录，尾号 1234」。打开设置页、保存之后、动作执行之后各调用一次，入参 `{ reason: "open" | "save" | "action" }`：

```js
export async function settingsStatus({ reason }) {
  const token = await qingye.secrets.get('token');
  return {
    lines: [
      { label: '账号', value: token ? '已登录' : '未登录', tone: token ? 'ok' : 'warn' },
      { label: '来源', value: '已启用 4 个' }
    ],
    actions: {
      logout: { visible: !!token },
      test_conn: { description: '上次测试：刚刚，通过' }
    }
  };
}
```

- `lines` 最多 6 行，`label` 最多 16 个字符，`value` 最多 60 个字符；`tone` 省略为普通颜色，`ok` 强调色，`warn` 警示色。
- `actions` 的键是动作的 `id`：`description` 替换清单里的说明，`enabled: false` 置灰，`visible: false` 不显示；没提到的照清单显示。
- 按后台调用处理，不能弹登录、授权等窗口；CPU `1s` / 墙钟 `15s`。返回 `null`、抛错或超时都沿用上次的显示，抛错会记入插件日志。
- 能力标记 `capabilities.settingsLayout`（`description` / `danger` / `confirm` 同）。旧宿主没有确认框，危险动作要兼容旧版本时在 `handler` 里先检查这个标记。

### 3.4 权限模型与扩展点权限约束

#### 全部已知权限

| 权限标识 | 对应能力与说明 |
| --- | --- |
| `storage` | `qingye.kv.*` 键值存储、`qingye.cache.*` 文件缓存、以及 `qingye.fs.*` 对私有 `data/` 目录的读写与删除（注：读取包内 `assets/` 不需要此权限） |
| `secrets` | `qingye.secrets.get` / `set`（HUKS 硬件级密钥库凭据读写） |
| `network` | `qingye.http.*` 发起外部 HTTP(S) 请求（必须在 `domains` 中声明白名单，默认拦截本机与局域网） |
| `network.lan` | 允许访问本机回环与局域网地址（配合 `network` 与 `domains` 使用，如自建 OPDS/本地 TTS） |
| `reader.selection` | 接收阅读器选区文本 `selectedText` |
| `reader.content` | 读取与改写章节正文、提供段落互动数据 |
| `bookshelf.read` | 调用 `qingye.reader.getBookContext()`，并在扩展点入参中接收 `bookUrl`、`bookName`、`author`、`chapterTitle`、`chapterCount` 与前后章名；读当前书的目录与书籍信息 |
| `bookshelf.list` | `qingye.bookshelf.*`：读取书架列表、阅读进度与时长，打开书架上的书；并让 `reader.getToc` / `getBookInfo` / `getChapterText` / `peekChapters` 能查书架上别的书。私密书籍一律不可见 |
| `bookshelf.stats` | `qingye.bookshelf.getReadingStats()` / `getReadingSessions()`：每天、每个时段、每本书读了多久，每次从几点读到几点。与 `bookshelf.list` 互不包含；私密书籍一律不可见 |
| `annotations.read` | 调用 `qingye.reader.getAnnotations()` 读取当前书籍的划线与笔记 |
| `annotations.list` | 调用 `qingye.reader.listAnnotations()` 读取所有书的划线、笔记与摘录（不含私密书籍） |
| `annotations.write` | 调用 `qingye.reader.addAnnotation()` 为当前书籍创建划线与笔记 |
| `reader.style` | `qingye.reader.setStyleRules` / `getStyleRules` / `pickFont`，正文处理返回的 `styleRanges`：按正则或按位置给部分正文加字体、字重、字号、颜色、缩进、对齐，不改文字；与 `reader.content` 互不包含，用户可单独关掉 |
| `tts` | 注册自定义朗读音色并接收待合成正文 |
| `speech` | 用用户的朗读音色念一小段文字（`qingye.speech.*`） |
| `audio.ambient` | 在后台托管最多 4 条循环白噪音/氛围音轨，可与听书/朗读/播客叠加混音（`qingye.audio.ambient.*`） |
| `audio.playback` | 在后台托管主音频/播客播放队列，接入系统锁屏播控、通知栏、首页悬浮条与实时包络电平（`qingye.audio.player.*`） |
| `video.playback` | 拉起宿主原生全屏视频播放器播放受控媒体流与外挂字幕，支持锁屏伴音交接与直链刷新（`qingye.video.player.*`、`contributes.videoRefresh`） |
| `book.import` | 通过 `formatImporters` 或 `catalogConnectors` 将书籍导入书架 |
| `file.import` | 让用户通过系统文件选择器亲自选文件交给插件读取（`qingye.ui.pickFile`） |
| `file.export` | 通过系统保存面板或系统分享导出文件（`qingye.ui.saveFile`、`qingye.ui.share`、`contributes.exporters`） |
| `clipboard.write` | 通过 `qingye.ui.copyText` 将文本复制到系统剪贴板（只写不读） |
| `clipboard.read` | 通过 `qingye.ui.readText` 弹出含系统安全粘贴控件（`PasteButton`）的确认框，仅在用户主动点击粘贴后一次性读取剪贴板文本 |
| `ui.openUrl` | 通过 `qingye.ui.openUrl` 经宿主确认弹窗后交由系统浏览器打开外部 `http://` / `https://` 网页（无需声明 `domains`，不支持自定义 Scheme 唤端） |
| `ui.tabs` | 通过 `qingye.ui.tabs.*` 只读查询首页底栏状态与插件页签挂载状态，或跳转「外观 › 底栏设置」（不提供任何底栏写入接口） |
| `webview.verify` | 调用 `qingye.ui.verifyWeb()` 打开受控人机验证网页窗口 |
| `source.read` | 调用 `qingye.source.list()`、`exploreMenus()`、`explore()`、`search()` 与 `openBook()`：借用户已启用的书源搜索、浏览发现并打开书籍详情（拿不到书源规则、变量、请求头与 Cookie） |
| `source.manage` | 挂载 `sourceManager`、调用 `qingye.source.getSummary()` 与 `qingye.source.openRoute()` |
| `plugin.manage` | 调用 `qingye.plugin.getSummary()`、`openRoute()` 与受控安装预览 `install()`（禁止静默安装、禁止自我升级） |
| `sync.manage` | 挂载 `syncManager`、调用 `qingye.sync.getSummary()`、`qingye.sync.openRoute()` 与 `qingye.sync.syncNow()` |
| `account.manage` | 挂载 `accountManager`、调用 `qingye.account.getSummary()`、`qingye.account.openRoute()` 与 `qingye.account.logout()` |
| `mimo.manage` | 挂载 `mimoManager`、调用 `qingye.mimo.getSummary()`、`qingye.mimo.openRoute()`、`qingye.mimo.setEnabled()` 与 `qingye.mimo.clearCache()` |
| `cast.manage` | 挂载 `castManager`、调用 `qingye.cast.getSummary()`、`qingye.cast.openRoute()` 与 `qingye.cast.setEnabled()` |
| `ai.superres.manage` | 挂载 `aiSuperResManager`、调用 `qingye.aiSuperRes.getSummary()` 与 `qingye.aiSuperRes.openRoute()` |
| `ai.color.manage` | 挂载 `aiColorManager`、调用 `qingye.aiColor.getSummary()` 与 `qingye.aiColor.openRoute()` |
| `ai.translate.manage` | 挂载 `aiTranslateManager`、调用 `qingye.aiTranslate.getSummary()` 与 `qingye.aiTranslate.openRoute()` |
| `ai.subtitle.manage` | 挂载 `aiSubtitleManager`、调用 `qingye.aiSubtitle.getSummary()` 与 `qingye.aiSubtitle.openRoute()` |
| `ai.eyeturn.manage` | 挂载 `eyeTurnManager`、调用 `qingye.eyeTurn.getSummary()` 与 `qingye.eyeTurn.openRoute()` |

#### 扩展点必需权限表

声明以下扩展点时，**必须**在 `permissions` 中同时声明对应权限，否则 `qyplugin validate` 与安装校验均会拒绝：

| 扩展点 | 必需权限 |
| --- | --- |
| `readerActions` 中存在 `placement: "selection"` 的项 | `reader.selection` |
| `contentProcessor` | `reader.content` |
| `interaction` | `reader.content` |
| `tts` | `tts` |
| `formatImporters` | `book.import` |
| `catalogConnectors` | `book.import` |
| `exporters` | `file.export` |
| `readerEvents` | `bookshelf.read` |
| `sourceManager` | `source.manage` |
| `syncManager` | `sync.manage` |
| `accountManager` | `account.manage` |
| `mimoManager` | `mimo.manage` |
| `castManager` | `cast.manage` |
| `aiSuperResManager` | `ai.superres.manage` |
| `aiColorManager` | `ai.color.manage` |
| `aiTranslateManager` | `ai.translate.manage` |
| `aiSubtitleManager` | `ai.subtitle.manage` |
| `eyeTurnManager` | `ai.eyeturn.manage` |
| `videoRefresh` | `video.playback` |
| `bookCards` | `bookshelf.read` |

#### 阅读上下文按权限裁剪

宿主向 `readerActions`、`contentProcessor` 传入阅读上下文时，会按声明的权限自动裁剪敏感字段，且**字段始终存在**（插件无需判断 `undefined`）：

- 未声明 `bookshelf.read`：`bookUrl`、`bookName`、`author`、`chapterTitle`、`prevChapterTitle`、`nextChapterTitle` 均为空字符串 `""`，`chapterCount` 为 `0`。
- 未声明 `reader.selection`：`selectedText` 为空字符串 `""`。

### 3.5 网络请求与 SSRF 防护规则

- **协议与 URL 规范**：仅允许 `http://` 与 `https://`；拒绝含空白字符、反斜杠 `\`、控制字符或内嵌凭据 `user:pass@host` 的 URL（凭据请通过 `Authorization` 等请求头发送）。
- **域名白名单（`domains`）**：
  - 精确域名（如 `api.example.com`）：忽略端口匹配该主机；若写成 `192.168.1.10:8080` 或 `localhost:8765` 则同时匹配端口。
  - 通配子域（如 `*.example.org`）：仅匹配子域名（如 `a.example.org`），不匹配裸域 `example.org`。
  - 全局通配（`"*"`）：匹配任意主机，会触发《在线内容扩展使用须知》并在安装预览高亮风险提示。
  - **漏声明检查**：声明了 `network` 且 `domains` 不含 `"*"` 时，`qyplugin validate` / `pack` / `serve` 会扫描包内 `.js` / `.mjs` / `.cjs` / `.py` / `.html` 里写死的地址（`http(s)://主机`，以及写在引号里的 `//主机`），按上面的规则与 `domains` 比对，把未声明的主机连同文件和行号列成警告，不阻塞打包。整行注释、主机名里带 `${…}` 插值的地址、IP 字面量与 `*.qingye.local` 不参与扫描；只用 `ui.openUrl` 打开的网页地址（不需要声明）会出现在警告里，可以忽略。
- **重定向安全校验**：宿主默认禁止底层静默跳转，由引擎逐跳跟随（最多 `5` 跳，检测循环重定向），每一跳都重新校验 `domains` 与局域网规则；跨域跳转时自动剥离 `Authorization`、`Cookie`、`Proxy-Authorization`；`303` 以及 `POST` 遇到 `301`/`302` 时改为 `GET` 并丢弃请求体和 `Content-Type`。
- **局域网与 DNS 重绑定防护**：未声明 `network.lan` 时，同时拦截：
  - 私有/保留/回环 IPv4 与 IPv6（涵盖简写、十进制整数、八进制、十六进制与 IPv4 映射 IPv6，如 `127.1`、`2130706433`、`0x7f.0.0.1`、`[::ffff:127.0.0.1]`、`100.64.0.0/10`、`169.254.0.0/16` 等）；
  - 本机与内网主机后缀：`localhost`、`.localhost`、`.local`、`.internal`、`.home.arpa`；
  - 解析到内网 IP 的普通公网域名（请求前执行 DNS 解析核查，结果缓存 `60` 秒；代理软件的 Fake-IP 网段 `198.18.0.0/15` 除外，见第 5 章「网络请求」）。
- **Cookie 隔离**：每个插件有自己的 Cookie 库（`qingye.http`、插件内容源的封面 / 正文图片下载共用），按 RFC 6265 处理 `Domain` / `Path` / `Expires` / `Max-Age` / `Secure`；插件请求**不会**带上用户在应用内（书源、网页登录）的 Cookie，插件响应写下的 Cookie 也不会进入应用或其他插件。会话 Cookie 只在内存中，重启应用即失效；带过期时间的持久保存，每个插件最多 `300` 条（超出丢最旧的）。卸载插件时清空。
  - **`ui.verifyWeb` 的登录态**：验证 / 登录窗口是系统 WebView 的**无痕会话**：打开时不带应用里书源登录、其他插件窗口留下的任何 Cookie 与页面存储，窗口里得到的 Cookie 也不写进应用的全局 Cookie 库。结束（含用户关闭）后宿主把验证地址所在主机、以及 `domains` 中与它同站的精确域名在窗口里可见的 Cookie 导入本插件的 Cookie 库（host-only、`Path=/`，只在 https 下可见的标为 Secure，保存 30 天，下次验证覆盖），随后清空无痕会话；只导入 `domains` 白名单内的主机。用户在应用里已登录过同一站点时，窗口里仍需登录一次。Cloudflare 放行与站点网页登录靠这一步对插件后续请求生效。
  - **升级说明**：此前插件 Cookie 与应用共用全局库；升级后插件 Cookie 库从空开始，依赖 Cookie 登录的插件需要用户重新登录一次。
- **已知系统限制**：HarmonyOS API 22 以下系统网络栈无法停在 `3xx`，重定向会由系统自动跟随；宿主在收到响应后对可观测的 `finalUrl` 事后复核，不合规即丢弃响应。

### 3.6 在线内容扩展使用须知触发条件

满足以下任一条件的插件属于**在线内容扩展**，首次在「我的 › 插件管理」安装预览时会内嵌展示《在线内容扩展使用须知》，勾选同意并启用后即生效：

- 声明 `contributes.sourceManager`、`contributes.contentSource` 或 `contributes.contentSources`
- 声明 `source.read`、`source.manage` 或 `webview.verify` 权限
- `domains` 中包含 `"*"`

---

## 4. 四种运行时与执行模型

### 4.1 JavaScript 运行时（`runtime: "js"`）

- **引擎**：独立 C++ 线程上的 QuickJS（ES2020）。
- **多文件 ES Module**：支持相对路径 `import`（如 `import { parse } from './parser.js'` 或省略 `.js` 后缀 `import { parse } from './parser'`），解析路径严格限制在插件根目录内（经 `realpath` 校验防逃逸）。
- **入口函数查找顺序**：调用 `handlerName` 时依次查找：
  1. 命名导出：`export function handlerName(payload, rawBytes) { ... }`
  2. 默认对象导出：`export default { handlerName(payload, rawBytes) { ... } }`
  3. 全局函数：`globalThis.handlerName`
- **内置对象**：
  - `qingye`：宿主能力命名空间（冻结不可篡改），**全部方法为同步调用**（在独立 C++ 工作线程内阻塞等待宿主异步结果，脚本直接同步写法即可，无需 `await`）。
  - `WebAssembly`：内置纯 C 解释执行引擎（toywasm v76.0.0，支持 WebAssembly 2.0、SIMD128、bulk-memory、reference-types、multi-value、tail-call、extended-const、multi-memory，不依赖 JIT/可执行内存页）。完整支持标准 JS API：`WebAssembly.validate`、`Module`（及 `Module.exports` / `Module.imports` / `Module.customSections`）、`Instance`、`Memory`（`buffer` 零拷贝视图，扩容时自动 detach 旧 `ArrayBuffer`）、`Table`、`Global`、`compile`、`instantiate` 与 `CompileError` / `LinkError` / `RuntimeError`。
    - 推荐将 `.wasm` 文件放在插件 `assets/` 目录并通过 `qingye.fs.readBytes('assets/codec.wasm')` 同步读取（无需额外权限）。后台 QuickJS 线程没有网络 `fetch`，不提供 `compileStreaming` / `instantiateStreaming`（这两个流式接口仅在 HTML 沙箱面板可用）。
    - 单模块字节码上限 `32 MiB`，JS↔Wasm 最大重入调用深度 `32`；`i64` 映射为 `BigInt`，`v128` 不可跨 JS/Wasm 边界，暂不支持 `shared: true` 共享内存（单线程解释执行）。
    - 模块字节码与线性内存均计入当前脚本会话的 `64 MiB` 内存配额，执行循环受与 JS 相同的 CPU 超时与取消中断保护（不可被 `try/catch` 吞掉）。
  - `console.log / info / warn / error`：转发至插件调试台日志。
  - `TextEncoder`、`TextDecoder`（仅支持 `utf-8`）、`URLSearchParams`。
- **关于 `async` / `Promise`**：支持已立即解决的微任务（`Promise.resolve`、`WebAssembly.compile` / `WebAssembly.instantiate` 等同步落定的 Promise，以及内部仅调用同步 `qingye.*` 的 `async` 函数），但沙箱**没有 `setTimeout` / `setInterval` 定时器**；返回未解决的挂起 Promise 会报错 `"Promise remained pending without timers"`。

后台 JS 脚本加载并调用 Wasm 示例：

```js
const wasmBytes = qingye.fs.readBytes('assets/calc.wasm');
const mod = new WebAssembly.Module(wasmBytes);
const inst = new WebAssembly.Instance(mod, {
  env: { logValue: (n) => qingye.log.info('wasm:', n) }
});

export function runCalc(payload) {
  return { sum: inst.exports.add(payload.a || 0, payload.b || 0) };
}
```

### 4.2 Python 运行时（`runtime: "python"`）

- **引擎**：独立 C++ 线程上的嵌入式 PocketPy v1.4.6（Python 3 核心语法子集）。
- **安全沙箱**：编译期关闭操作系统访问（`PK_ENABLE_OS=0`），禁用任意文件读写与进程启动；支持包内多文件 `import`（如 `from src.fb2_parser import parse_fb2_xml`），以及内置模块 `json`、`re`、`math`、`random`、`time`、`base64`、`hashlib`。
- **宿主调用**：通过 `import qingye` 调用宿主能力；同时提供 `snake_case` 与 `camelCase` 别名（如 `qingye.fs.read_text` 与 `qingye.fs.readText`）。`print()` 与 `stderr` 自动写入插件调试台日志。
- **内置 WebAssembly（`qingye.wasm`）**：与 JS 运行时共用同一套嵌入式 toywasm 沙箱引擎，受相同的 `64 MiB` 内存配额与硬中断超时保护（超时/取消不可被 `except Exception:` 捕获）：
  - `qingye.wasm.validate(data: bytes) -> bool`
  - `qingye.wasm.Module(data: bytes)`（支持 `.imports()`、`.exports()`、`.custom_sections(name)`）
  - `qingye.wasm.Instance(module_or_bytes, imports=None)` / `qingye.wasm.instantiate(...)`：通过 `inst.exports.fn(...)` 或 `inst.exports['fn'](...)` 调用导出函数，支持传入 Python 回调函数、共享 `Memory` / `Table` / `Global`
  - `qingye.wasm.Memory(initial=0, maximum=None)`：支持 `.size`（页数）、`.byte_length`、`.read(offset, length) -> bytes`、`.write(offset, data: bytes)`、`.grow(delta) -> int`
  - `qingye.wasm.Table`、`qingye.wasm.Global` 及异常类 `qingye.wasm.CompileError` / `LinkError` / `RuntimeError`
  - 单模块字节码上限 `32 MiB`，Python↔Wasm 最大重入深度 `32`；`i64` 直接映射为 Python `int`，暂不支持 `shared` 共享内存。
- **硬中断保护**：每 1024 条字节码（以及 Wasm 指令执行期间的协作中断点）检查一次取消标志、CPU 截止时间与堆内存估算；超时或超内存抛出 C++ 级 `PyHardAbort`，**不会被脚本内 `except Exception:` 捕获吞掉**。
- **入口函数签名**：在 `main` 指向的模块顶层定义函数 `def handler_name(payload):`（若有二进制入参则为 `def handler_name(payload, raw_bytes):`）。

后台 Python 脚本加载并调用 Wasm 示例：

```python
import qingye

_mod = qingye.wasm.Module(qingye.fs.read_bytes("assets/calc.wasm"))
_inst = qingye.wasm.Instance(_mod)

def run_calc(payload):
    a = int(payload.get("a", 0))
    b = int(payload.get("b", 0))
    return {"sum": _inst.exports.add(a, b)}
```

### 4.3 HTML 沙箱面板运行时（`runtime: "html"` 及混合面板）

无论是纯前端 `runtime: "html"` 插件，还是 `js`/`python` 插件通过 `panel` 字段打开的半模态/工具界面，都运行在同一个离线强隔离 ArkWeb 容器中：

- **强隔离网络与虚拟源**：
  - 开启 `incognitoMode`、`blockNetwork(true)`，禁用 `fileAccess`、`domStorageAccess`（`localStorage`/`sessionStorage` 不可用，请用 `window.qingye.kv`）、`databaseAccess`、`geolocationAccess`、弹窗（`alert`/`confirm`/`prompt`/`window.open`）、文件选择器与 `RTCPeerConnection`。
  - 因此 `<input type="file">` 与 `showOpenFilePicker` 在面板内无效（不弹选择器、`change` 不触发）。需要用户提供本地文件时，声明 `file.import` 并在点击事件中调用 `window.qingye.ui.pickFile()`，由宿主弹出系统选择器后把内容交给面板（见下表）；选图片时 `accept` 写图片类型即可得到“图库 / 拍照 / 文件”三选一，也可用 `source` 直接指定。
  - `indexedDB` 同样不可用。需要比 `qingye.kv`（单插件总量 `8 MiB`）更大的本地存储（如带图片的工程草稿）时，声明 `storage` 并用 `window.qingye.fs` 读写插件私有 `data/` 目录：`data/` 不计入 kv 总量，面板单次调用的 JSON 部分上限 `16 MiB` 字符，二进制部分（`fs.read` 的字节、`fs.write` 的入参等）不经 Base64、单独计 `32 MiB`；大内容请拆成多个文件分别读写（见下方示例）。
  - 仅通过 `onInterceptRequest` 将虚拟源 `https://plugin.qingye.local/<pluginId>/<relPath>` 映射到插件包内静态文件。
  - 图片加载（`imageAccess` / `onlineImageAccess`）保持开启，`<img>` 可显示包内 `assets/` 图片、`ui.proxyImageUrl()` 代理地址与 `data:image/...` 内联图片；其余外链图片在 `onInterceptRequest` 中直接返回 403（触发 `onerror`），不会真正发起网络请求。
- **静态资源访问策略**：
  - 允许读取 `assets/` 目录下的资源以及包根目录 `.html`/`.htm` 文件；**禁止**读取 `data/` 与 `manifest.json`。
  - 支持的扩展名：`html`、`htm`、`css`、`js`、`mjs`、`json`、`wasm`（`application/wasm`）、`svg`、`png`、`jpg`、`jpeg`、`webp`、`gif`、`woff2`、`woff`、`ttf`、`txt`（以及内联图片 `data:image/png|jpeg|webp|gif|svg+xml;` URL）。
- **自动注入的 CSP 与主题变量**：
  - 宿主会在主文档 `</head>` 前自动注入严格 CSP：
    ```text
    default-src 'self' data:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://theme.qingye.local; font-src 'self' data:; connect-src 'self'; frame-src 'none'; object-src 'none';
    ```
  - 面板内可直接使用标准 `WebAssembly`（含 `WebAssembly.instantiateStreaming(fetch('./codec.wasm'))` 流式编译同源 `assets/` 下的 `.wasm` 模块，或经 `window.qingye.fs.readBytes('assets/codec.wasm')` 读取后调用 `WebAssembly.instantiate`）；JS `eval` / `new Function` 仍保持禁用，且受控图片代理端点（`__proxy_image` / `__source_cover`）仅允许 `<img>` 类图片请求，拦截 `fetch` / `XHR` 直接读取。
  - 同时注入与应用浅/深色主题同步的 CSS 变量与 `color-scheme`：
    - `--qy-page-bg`、`--qy-card-bg`、`--qy-text`、`--qy-subtext`、`--qy-accent`、`--qy-divider`、`--qy-radius`（默认 `14px`）、`--qy-safe-bottom`（底栏/导航条安全避让高度）
    - 顶部导航相关（见 [6.10.1](#6101-hometabs首页底栏快捷面板与轻应用收纳) 的 `navigationStyle`）：`--qy-safe-top`（状态栏避让，仅 `custom`）、`--qy-nav-height`（宿主胶囊所在导航行高度）、`--qy-capsule-inset`（右上角胶囊占用宽度，仅 `custom`；`default` 下均为 `0px`；胶囊被 `capsule: false` 或 `setNavigation({ capsule: false })` 隐藏时为 `0px`，运行时切换会实时更新）
    - 根节点属性 `<html data-qy-nav="host | custom">`：`host` 表示宿主已画标题栏。带 `data-qy-nav-hide` 属性的元素在 `host` 下自动隐藏，同一份页面因此能同时适配两种模式
    - 主题壁纸：`--qy-wallpaper-url`（当前首页主题背景图，形如 `url("https://theme.qingye.local/wallpaper?v=…")`；主题没有背景图、背景是纯色或用户关了首页背景时为 `none`）、`--qy-wallpaper-aspect`（宿主显示这张图用的宽高比 `1080 / 1350`）、`--qy-wallpaper-blur`（宿主已应用的模糊，恒为 `0px`）、`--qy-wallpaper-dim`（宿主已应用的整体压暗，恒为 `0`；宿主只把图的下半部渐隐成 `--qy-page-bg`）。`<html data-qy-wallpaper="1|0">` 表示有没有壁纸。见 [6.10.1](#6101-hometabs首页底栏快捷面板与轻应用收纳) 的「自己画壁纸」
- **面板样式避坑**：
  - 强调色底上的文字不要写死白色：`--qy-accent` 跟着主题走，「简约」主题浅色下接近黑、深色下接近白，写死白字在深色下看不见。拿 `--qy-accent` 当文字、描边或淡色底最稳妥；要做实心按钮，把文字色设成 `var(--qy-page-bg)`。
  - 底部避让（固定底栏、悬浮按钮、底部弹层）一律用 `var(--qy-safe-bottom, 0px)`，顶部用 `var(--qy-safe-top, 0px)`，不要用 `env(safe-area-inset-*)`：宿主底栏、导航条的遮挡高度只算进了注入变量，`env()` 的取值与它无关，不能用来避让。
    ```css
    .dock { position: fixed; left: 12px; right: 12px; bottom: calc(var(--qy-safe-bottom, 0px) + 8px); }
    ```
  - `position: fixed` 的元素只要有祖先设了 `transform`、`filter`、`backdrop-filter`、`perspective` 或 `will-change: transform`，就会改成相对那个祖先定位，表现为底栏「掉到页面末尾」。固定底栏请放在 `body` 的直接子级。
  - 网格列宽写 `repeat(n, minmax(0, 1fr))`，卡片加 `min-width: 0`。只写 `1fr` 时，图片的原始宽度会把列撑开、整行横向溢出。封面比例可以放心用 `aspect-ratio`（参考 [sample-html-source-discover](../tools/plugin-sdk/examples/sample-html-source-discover) 的 `.cover`）。
- **异步桥接 API（`window.qingye`）**：经由 `WebMessagePort` 通信（端口就绪前调用会自动排队），**全部方法返回 `Promise`**（`ui.proxyImageUrl` 与 `onMessage` / `onStateChange` 注册本身除外），与宿主执行同样受 `manifest.json` 的 `permissions` 与 `domains` 约束：

| 方法 / 属性 | 说明 |
| --- | --- |
| `window.qingye.initData` | 打开面板时由宿主或前置 `handler` 传入的初始 JSON 数据（同 `window.__QINGYE_INIT__`） |
| `window.qingye.callPlugin(handler, payload?, { timeoutMs? })` | 调用同插件的 JS / Python 后台导出函数（`runtime: "html"` 不可用）。`timeoutMs` 是这次调用的总时长上限（`1000–300000`，默认 `45000`；声明了 `webview.verify` / `file.export` / `file.import` 的插件默认 `300000`） |
| `window.qingye.onMessage(listener)` | 监听宿主或后台脚本通过 `qingye.ui.postPanelMessage(data)` 主动推送的消息，返回取消订阅函数 |
| `window.qingye.env.info()` | 获取宿主平台、主题深浅色、插件版本信息与宿主能力标记 `capabilities` |
| `window.qingye.env.network()` | 当前网络，见后台 `qingye.env.network()` |
| `window.qingye.config.get(key?)` / `set(key, value)` | 读写插件设置项 |
| `window.qingye.kv.get(key)` / `set(key, value, opts?)` / `delete(key)` / `deletePrefix(prefix?)` / `usage()` / `keys()` | 读写插件私有 KV（需 `storage`），支持 `ttlMs` 过期与用量查询（注：面板版 `kv.get(key)` 不接收 `fallback` 第二参数，未命中或过期返回 `null`）。批量接口 `getMany` / `setMany` / `deleteMany` 与文件缓存 `window.qingye.cache.*` 和后台版同名，均返回 Promise |
| `window.qingye.fs.*` | `readText` / `readBytes` / `writeText` / `writeBytes`（支持 `Uint8Array`/`ArrayBuffer`）/ `appendBytes` / `list(path?, { recursive? })` / `stat` / `mkdir` / `rename` / `remove` |
| `window.qingye.http.stream(url, opts?)` / `batchStream(requests, opts?)` / `download(url, path, opts?)` / `cancel(key)`，`window.qingye.ws.open(spec)` | 边到边读、先到先得的批量、直接下载到 `data/`、按名字取消与 WebSocket，见 [网络请求](#网络请求qingyehttp) |
| `window.qingye.http.get(url, opts?)` / `post(url, body?, opts?)` / `batch(requests, opts?)` / `all(...)` | 经宿主权限与域名白名单代发单个或受控并发 HTTP(S) 请求（需 `network`；如需发送 `PUT` / `DELETE` / `HEAD` 或二进制 `POST` 请求体，请用 `window.qingye.invoke('http.request', opts, bytes)`） |
| `window.qingye.http.cookieNames(url)` / `clearCookies(url?)` | 查看、清掉插件自己的 Cookie，见 [网络请求](#网络请求qingyehttp) |
| `window.qingye.network.*` | `requestDomain(host, { reason? }?)`（须在用户手势中调用）、`grantedDomains()`、`revokeDomain(host)`：清单外域名的运行时授权（需 `network`） |
| `window.qingye.sleep(ms)` | 等待 `0–10000` 毫秒 |
| `window.qingye.reader.*` | `getBookContext()`、`getLastBookContext()`、`getToc(options?)`、`getBookInfo(options?)`、`getChapterText(index)`、`peekChapters(indexes)`、`invalidateContent({ chapterIndex?, scope? })`、`setStyleRules(rules, { bookUrl? }?)`、`getStyleRules()`、`getAnnotations(chapterIndex?)`、`addAnnotation(spec)`、`deleteAnnotation(id)`、`addAnnotations(specs)`、`deleteAnnotations(ids)`、`updateAnnotation(id, patch)`、`updateAnnotations(patches)`、`getContentTask(chapterIndex?)`、`getBookmarks()`、`addBookmark(spec)`（需对应 `bookshelf.read` / `annotations.*`） |
| `window.qingye.bookshelf.*` | `has(bookUrl)`（需 `bookshelf.read`）、`list(options?)`、`openBook(bookUrl, { chapterIndex?, quote? }?)`（需 `bookshelf.list`；`openBook` 须在用户手势中调用） |
| `window.qingye.plugin.*` | 受控插件管理桥接：`getSummary()`、`openRoute(target, options?)`、`install(spec, bytes?)`、`onChange(fn)`（需 `plugin.manage`；`openRoute` 与 `install` 须在用户手势中调用） |
| `window.qingye.source.*` | 借书源搜索与浏览：`list` / `search` / `exploreMenus` / `exploreFilters` / `setExploreFilter` / `explore` / `openBook`（需 `source.read`，见 [6.10.2](#6102-借用户书源做发现页sourceread)）；`openSearch` / `restore` / `invalidate`（无需权限）；`getSummary` / `openRoute`（需 `source.manage`） |
| `window.qingye.sync.*` / `account.*` / `mimo.*` / `cast.*` / `aiSuperRes.*` / `aiColor.*` / `aiTranslate.*` / `aiSubtitle.*` / `eyeTurn.*` | 官方可选功能管理桥接（需对应 `*.manage` 权限），都有 `getSummary()` 与 `openRoute(target)`；另有 `sync.syncNow()`、`account.logout()`、`mimo.setEnabled(enabled)` / `clearCache()`、`cast.setEnabled(enabled)`。返回字段见 [6.9.6](#696-getsummary-返回字段) |
| `window.qingye.speech.*` | 念一小段文字（点词发音、只听这一句）：`speak` / `stop` / `speaking` / `getState` / `getVoices` / `onStateChange`（需 `speech`，见 [朗读一段文字](#朗读一段文字qingyespeech)） |
| `window.qingye.tts.refreshVoices()` | 让宿主重新取 `contributes.tts.voicesHandler` 的音色列表（需 `tts`） |
| `window.qingye.audio.ambient.*` | 后台白噪音/听书伴音多轨托管：`play` / `setVolume` / `setMasterVolume` / `pause` / `resume` / `stop` / `setFollowPrimary` / `setTimer` / `getState` / `onStateChange`（需 `audio.ambient`） |
| `window.qingye.audio.player.*` | 后台主音频/播客队列托管：`play` / `pause` / `resume` / `toggle` / `stop` / `seek` / `seekBy` / `next` / `previous` / `jumpTo` / `setQueue` / `setSpeed` / `setVolume` / `setTimer` / `updateTrackSource` / `getState` / `setLevelSampling` / `onStateChange` / `onLevel`（需 `audio.playback`） |
| `window.qingye.video.player.*` | 宿主原生全屏视频播放队列托管：`play` / `pause` / `resume` / `toggle` / `stop` / `seek` / `seekBy` / `next` / `previous` / `jumpTo` / `setQueue` / `setSpeed` / `setMuted` / `setSubtitles` / `updateTrackSource` / `getState` / `onStateChange`（需 `video.playback`；`play` 须在用户手势中调用） |
| `window.qingye.ui.navigationStyle` | 当前顶栏模式：`"default"`（宿主画标题栏）或 `"custom"`（插件自绘顶栏） |
| `window.qingye.ui.backgroundStyle` / `hasBackdrop` | 面板底色模式 `"opaque"` / `"transparent"`（清单 `backgroundStyle`），以及宿主是否在面板下面垫了主题背景图；`<html>` 上同时有 `data-qy-background` 与 `data-qy-backdrop="1|0"` 便于写 CSS |
| `window.qingye.ui.setNavigation({ title?, canGoBack?, actions? })` | 上报导航状态，只合并传入的字段。`title`：宿主标题栏显示的标题（上限 32 字，空串恢复 `panelTitle`）；`canGoBack`：面板内有可返回的子页面时设为 `true`，宿主的返回按钮与系统返回手势会先触发 `onBack`，而不是直接关闭面板；`actions`：`[{ id, label, icon? }]`（最多 6 个，`label` 上限 12 字），显示在胶囊「更多」菜单顶部，`icon` 可选 `refresh` / `search` / `filter` / `sort` / `settings` / `share` / `add` / `edit` / `delete` / `download` / `star` / `bookmark` / `book` / `grid` / `discover` / `list` / `timer` / `info`。仅 `custom` 时还可传 `capsule`（`true` / `false`，显示或隐藏右上角胶囊，覆盖清单）与 `statusBar`（`auto` / `light` / `dark` / `hidden`，覆盖清单），见 [6.10.1](#6101-hometabs首页底栏快捷面板与轻应用收纳) |
| `window.qingye.ui.setTitle(title)` | `setNavigation({ title })` 的简写 |
| `window.qingye.ui.onBack(fn)` | 在 `canGoBack: true` 时接收宿主返回事件，返回取消订阅函数（没声明 `canGoBack` 时返回规则见表下说明） |
| `window.qingye.ui.onRefresh(fn)` | 注册后，宿主的「刷新」只调用 `fn` 让面板重新拉数据，不整页重载；全部取消订阅后恢复整页重载 |
| `window.qingye.ui.onAction(fn)` | 接收 `actions` 菜单项点击，`fn(id)`，返回取消订阅函数 |
| `window.qingye.ui.toast(message)` | 显示宿主轻提示 |
| `window.qingye.ui.pickFile(spec?)` | 弹出系统文件选择器、图库或相机让用户选文件（`multiple: true` 可一次选多个；需 `file.import`，必须在点击等用户交互中直接调用），参数与返回值同下文 `qingye.ui.pickFile` |
| `window.qingye.ui.saveFile(spec, bytes?)` / `share(spec, bytes?)` / `copyText(text)` | 系统保存面板、系统分享（需 `file.export`）与只写剪贴板（需 `clipboard.write`） |
| `window.qingye.ui.readText(opts?)` | 弹出带系统 `PasteButton` 的确认框一次性读取剪贴板文本（需 `clipboard.read`，必须在用户点击中调用，取消返回 `null`） |
| `window.qingye.ui.openUrl(url, opts?)` | 弹出含来源域名提示的确认框后交由系统浏览器打开外部 `http(s)` 网页（需 `ui.openUrl`，必须在用户点击中调用，无需 `domains`） |
| `window.qingye.ui.openPanel({ panel, title?, data?, handler? })` | 打开本插件包内另一个 HTML 面板（如设置页），必须在用户点击中调用；参数与后台 `qingye.ui.openPanel` 相同（含 `tabId`、`navigationStyle` 等）。首页插件页签、轻应用里调用时以全屏页打开。阅读页弹层里叠在当前面板上面，返回或关闭后回到原来那个，筛选和滚动位置都在（最多三层，再多会丢掉最早的）；不想叠就传 `replace: true` |
| `window.qingye.ui.tabs.*` | 只读查询与引导首页底栏：`getBottomBar()`、`isMounted(tabId?)`、`openSettings()`（需用户点击）、`onBottomBarChange(fn)`（均需 `ui.tabs`） |
| `window.qingye.ui.proxyImageUrl(url, headers?)` | 构造同源受控图片代理地址 `https://plugin.qingye.local/<pluginId>/__proxy_image?url=...`（**同步返回，无需 `await`**，可直接用于 `<img src>`；已是本插件代理地址（如 `source.explore` 的 `coverUrl`）原样返回，可放心统一套一层；走宿主 `network` / `domains` / SSRF 校验与 PNG/JPEG/GIF/BMP/WebP 魔数检测，URL 上限 `4096` 字、headers 最多 `12` 个且 JSON ≤ `4096` 字、单图超时 `15s`、上限 `16 MiB`；请求头默认透传，不收的见 6.8「图片请求头规则」） |
| `window.qingye.ui.proxyImageUrls(urls, headers?)` | 一批同步换成代理地址（逐项规则同上）。面板里渲染自己抓取的列表（`callPlugin` 返回的搜索结果等）时，外链封面**必须**经代理才能显示（沙箱拦截外链图片），用它一次处理整列：`const covers = qingye.ui.proxyImageUrls(items.map((i) => i.coverUrl), { Referer: 'https://site.example/' })` |
| `window.qingye.close(result?)` | 关闭当前面板。带上 `result`（JSON 不超过 256 KiB）时，本插件里被它盖住的那个面板在 `ui.onResume` 里收到 |
| `window.qingye.ui.onResume((result) => {})` | 盖在上面的本插件面板关掉、自己重新露出来时调用；`result` 是对方 `close(result)` 带回的值，没带为 `null`。例如设置页登录成功后，发现页据此刷新。返回取消函数 |
| `window.qingye.ui.verifyWeb(spec)` | 与后台同名接口相同（需 `webview.verify`，须由用户点击触发），总是返回 `detail` 形式的对象 |
| `window.qingye.ui.loginWeb(spec)` | 与后台同名接口相同（需 `webview.verify`，须由用户点击触发） |
| `window.qingye.ui.haptic(strength?)` | 轻震一下：`"light"`（默认）或 `"heavy"`，用于长按、拖到位、确认这类时刻。跟随系统触感设置；`40ms` 内连续调用只震一次 |
| `window.qingye.lifecycle.onBackground(fn)` / `onForeground(fn)` | 应用切到后台 / 回到前台。`onForeground` 带 `{ backgroundMs }`（离开了多久）。切后台后面板脚本随时可能被系统挂起，请在 `onBackground` 里只做存进度这类立刻能完成的事，回到前台再重连、重查。都返回取消函数 |
| `window.qingye.lifecycle.onNetworkChange((state) => {})` | 网络变化：`{ online, type, metered }`，含义同 `env.network()` |
| `window.qingye.invoke(method, payload?, bytes?)` | 底层通用 RPC 调用（支持全部宿主方法名，如 `http.request`、`parser.css`、`crypto.hash` 等） |

> [!IMPORTANT]
> **HTML 面板用户手势门禁**：以下 18 个会触发系统交互、页面跳转或媒体拉起的接口，在 HTML 面板中**必须由用户点击/触摸触发**（页面初始化、定时器或后台消息回调中直接调用会被拒绝）：
> `source.openSearch`、`source.setExploreFilter`、`source.openBook`、`source.restore`、`bookshelf.openBook`、`speech.speak`、`ui.pickFile`、`ui.openUrl`、`ui.openPanel`、`ui.readText`、`plugin.openRoute`、`plugin.install`、`video.player.play`、`ui.tabs.openSettings`、`network.requestDomain`、`reader.pickFont`、`ui.loginWeb`、`ui.verifyWeb`。
>
> 其中**打开类**接口——`source.openBook`、`bookshelf.openBook`、`source.restore`、`speech.speak`、`source.openSearch`、`source.setExploreFilter`、`ui.openPanel`、`plugin.openRoute`、`video.player.play`、`ui.tabs.openSettings`、`network.requestDomain`、`reader.pickFont`、`ui.loginWeb`、`ui.verifyWeb`——允许「点击后先做一段异步再打开」：用户真实点按（`click`、手指没有移动的抬起；键盘为非连发的 Enter / 空格）后 **10 秒内可调用一次**，调用后这次点按即作废，下一次打开需要新的点按。滚动、滑动结束不算点按。典型写法：
>
> ```js
> card.onclick = async () => {
>   const page = await qingye.source.search(title, 1);       // 先把标题解析成宿主条目
>   if (page.items[0]) await qingye.source.openBook(page.items[0].id);
> };
> ```
>
> 脚本派发的合成事件（`el.click()`、`dispatchEvent`）不算点击；`plugin.install`、`ui.openUrl`、`ui.pickFile`、`ui.readText` 仍必须在交互回调里**同步**调用。所有受门禁的接口都一次点按只放行一次（包括同步调用）。
>
> `callPlugin` 不受门禁，但只有在点按后 10 秒内调用时，后台 handler 才算「前台交互」；页面加载、定时器里调用的 handler 按后台处理，不能弹授权、登录、保存 / 分享等系统窗口。宿主前导脚本先于面板自己的任何脚本执行（注入在 `<!DOCTYPE>` 之后），面板改写 `Date.now`、`Reflect` 等不影响门禁。

**返回键与系统侧滑返回**（全屏页、Sheet、首页插件页签都一样）按以下顺序处理：

1. 面板用 `setNavigation({ canGoBack: true })` 声明了内部可返回页 → 触发 `onBack`，由面板自己退；
2. 否则，面板首页之后 WebView 还有历史（`history.pushState`、改 `location.hash`、包内页面之间跳转）→ WebView 后退一步，页面按 `popstate` 恢复视图；
3. 都没有 → 关闭面板（首页插件页签回到书架）。

插件管理里点卡片打开的工具 / 页签面板 Sheet 同样按此顺序处理。

所以多级目录用 `pushState` 记录、`popstate` 恢复即可逐级返回，不必自己监听触摸模拟返回；首次进入建议用 `replaceState` 写入根视图的 `state`。有历史可退时宿主页头也会显示返回钮。系统侧滑手势由系统识别，页面收不到这次触摸，这是正常现象。

面板内导入本地文件示例（`manifest.json` 需声明 `"permissions": ["file.import"]`）：

```html
<button id="pick">打开主题文件</button>
<script>
  document.getElementById('pick').onclick = async function () {
    try {
      const file = await window.qingye.ui.pickFile({ accept: ['.qytheme', '.zip'] });
      if (!file) return; // 用户取消
      console.log(file.name, file.size, file.bytes); // bytes 为 Uint8Array
    } catch (e) {
      window.qingye.ui.toast(e.message);
    }
  };
</script>
```

面板内把大草稿存到 `data/` 示例（需声明 `"permissions": ["storage"]`；路径必须位于 `data/` 下，父目录会自动创建）：

```js
const dir = 'data/drafts/' + draftId;

// 保存：结构化数据与图片分文件存放，避免单次调用超过 16 MiB 上限
await window.qingye.fs.writeText(dir + '/project.json', JSON.stringify(project));
await window.qingye.fs.writeBytes(dir + '/cover.png', coverBytes); // Uint8Array 或 ArrayBuffer

// 读取
const saved = JSON.parse(await window.qingye.fs.readText(dir + '/project.json'));
const cover = await window.qingye.fs.readBytes(dir + '/cover.png'); // Uint8Array

// 列出全部草稿（目录不存在时返回 []）
const draftIds = await window.qingye.fs.list('data/drafts');
```

### 4.4 声明式资源运行时（`runtime: "declarative"`）

用于零代码、零权限资源类插件，目前支持 `contributes.ticketStyles`（票夹自定义票面样式）：无需编写脚本，只需提供 `manifest.json`、模板 JSON 及可选图片/字体素材，由宿主原生 ArkUI 渲染。完整模板语法、节点清单、颜色令牌与插值变量请见 [票夹自定义票面样式插件开发指南](ticket-style-plugin.md)。

### 4.5 会话池、并发模型与二进制传参规范

- **CPU 时间与墙钟时间分离**：
  - 每次调用受 **CPU 预算**（默认 `3,000 ms`，入口加载至少 `5,000 ms`）与 **墙钟总超时**（默认 `45,000 ms`）双重保护。各扩展点的时限不同（CPU `1–12 s`，`tts` 可自行调到 `30 s`），写在第 6 节各扩展点里，没写的按默认。
  - **关键机制**：调用 `qingye.http.*`、`qingye.ui.verifyWeb()` 等宿主 I/O 的等待耗时**不计入 CPU 预算**（仅计入墙钟超时和 `hostTimeoutMs`，默认 `60s`；插件声明 `webview.verify`、`file.export` 或 `file.import` 任一权限时放宽至 `300s`）。因此网络慢或用户操作文件选择器不会误触发 CPU 超时。
- **会话复用与受控并发溢出**：
  - 主会话在空闲 `90` 秒后自动回收，系统内存紧张、插件停用或升级时立即释放。
  - 若同一插件在主会话忙碌期间收到并发调用（如多线程并发抓图/搜索），会话池会自动拉起独立的**临时溢出会话**并在该次调用结束后立即销毁；并发总数受**单插件上限 `4`、全局上限 `12`**保护，超出后进入 FIFO 队列等待，防止 OOM。
  - **开发建议**：**不要依赖模块级全局变量跨调用保存重要状态**；需要持久化或跨并发共享的状态请使用 `qingye.kv` 或 `data/`。
- **二进制入参与返回约定**（零 Base64 传输，上限 `32 MiB`）：
  - **入参**：当扩展点传入二进制数据时（如 `formatImporters`、`decodeImage`），处理函数会收到第二个参数：`function handler(meta, rawBytes)`（JS 为 `Uint8Array`，Python 为 `bytes`）。
  - **返回纯二进制**：JS 直接返回 `Uint8Array` / `ArrayBuffer`；Python 直接返回 `bytes`。
  - **同时返回元数据与二进制**：返回对象/字典并将二进制放入 `__bytes` 键（例如 TTS 返回 `{ outputFormat: 'mp3', __bytes: audioBytes }`，远程书库下载返回 `{ format: 'epub', __bytes: fileBytes }`）。

---

## 5. 宿主 API 参考（`qingye.*`）

以下为 JS 与 Python 运行时中 `qingye` 对象的实际接口与返回结构（Python 同时提供 `snake_case` 别名）。完整类型定义见 [qingye.d.ts](../tools/plugin-sdk/types/qingye.d.ts) 与 [qingye.pyi](../tools/plugin-sdk/stubs/qingye.pyi)。

### 接口从哪个版本起可用

按各次发版的代码统计；`1.0.2` 起就有的不列。

| 起始版本 | 接口与扩展点 |
| --- | --- |
| 1.0.4 | `http.batch`、`kv.deletePrefix` / `usage`、`fs.stat` / `mkdir` / `rename`、`contributes.homeTabs`、`mimo.*` / `cast.*` / `aiSuperRes.*` 等官方模块接口 |
| 1.0.5 | `audio.ambient.*`、`audio.player.*` |
| 1.0.6 | `source.list` / `search` / `explore` / `openBook` 等（`source.read`）、`ui.pickFile` |
| 1.1.2 | `video.player.*`、`contributes.videoRefresh`、`plugin.install` / `openRoute` / `getSummary`、`ui.openUrl`、`ui.readText`、`ui.tabs.*`、`audio.player.setLevelSampling` |
| 1.1.3 | `ui.loginWeb`、`network.requestDomain` / `grantedDomains` / `revokeDomain`、`env.sleep`；`env.info()` 开始带 `capabilities` |
| 1.1.6 | `source.invalidate` |
| 1.1.8 | `kv.getMany` / `setMany` / `deleteMany`、`cache.*`、`http.clearCookies`、`reader.invalidateContent`、正文处理的 `deferred` |
| 1.1.9 | `env.run` / `network`、`http.cancel` / `stream` / `batchStream` / `download` / `cookieNames`、`ws.open`、`fs.appendBytes`、`env.info().hostVersion`、`reader.getLastBookContext` / `getToc` / `getBookInfo` / `getChapterText` / `peekChapters` / `getContentTask` / `addAnnotations` / `deleteAnnotations` / `updateAnnotation` / `updateAnnotations`、正文处理的 `markerOffsets`、`bookshelf.*`、`ui.haptic`、`audio.player.setVolume` / `updateTrackSource`、`speech.*`、`tts.refreshVoices`、`source.restore`、`readerActions` 的 `stateHandler`、正文处理返回的 `titleInImage`、`invalidateContent` 的 `scope`、`reader.setStyleRules` / `getStyleRules`、`annotationClick` 返回的 `sheet`、阅读事件 `annotationClick`、`shelfAdd` / `shelfRemove`、`progressSave` 与 `ttsStart` 等朗读事件 |
| 1.1.10 | `reader.pickFont` 与样式规则的 `fontId`、`align`，正文处理返回的 `styleRanges`、`bookshelf.openBook` 的 `quote`、`bookshelf.getReadingStats` / `getReadingSessions`（`bookshelf.stats`）、`reader.listAnnotations`（`annotations.list`）、划线的 `origin` / `updatedAt` 与 `listed: 'hidden'`、`getChapterText` / `peekChapters` 的 `bookUrl`、`bookshelf.list` 的 `coverUrl` / `wordCount` / `workId`、阅读事件 `bookSourceChange` 与 `annotationChange` |
| 1.1.11 | 段落互动的 `nativeDetails`、`bookshelf.list` 的 `addedAt` / `startedAt` / `finishedAt` / `latestChapterUpdatedAt`、阅读事件 `bookFinished`、本地书的 `shelfAdd` / `shelfRemove`、`getChapterText` / `peekChapters` 的 `masked`、`ui.pickFile` 的 `folder`、设置项的 `group` / `dependsOn`、设置页动作的 `description` / `danger` / `confirm`、`settingsStatusHandler`、`contributes.bookCards` |

- 运行时判断用 `env.info().capabilities`：1.1.8 及以后新增的能力都有标记，键不存在就是不支持。更早的接口用 `typeof qingye.kv?.deletePrefix === 'function'` 这类写法判断。
- 非要比较版本时用 `env.info().hostBuild`（每次发版递增的整数，1.1.10 是 `1001010`，1.1.11 是 `1001011`），不要把 `hostVersion` 当字符串比大小：按字符串比，`"1.1.10"` 小于 `"1.1.9"`。
- **清单里写了宿主不认识的权限或阅读事件名，旧版本会拒绝安装**，在插件里判断能力也来不及。1.1.10 新增的权限 `bookshelf.stats`、`annotations.list` 和阅读事件 `bookSourceChange`、`annotationChange`，1.1.9 及更早的版本都不认识；1.1.11 新增的阅读事件 `bookFinished`，1.1.10 及更早的版本不认识。要兼顾旧版本，请另出一个不声明它们的包，或在插件简介里写明需要的版本（`1.1.10` 或 `1.1.11`）。
- `manifest.minAppVersion` 目前只是声明，**宿主安装时不检查**，不能靠它挡住旧版本；必须用新接口的插件，请在插件里判断能力并给出提示。

### 环境、配置、密钥与存储

| API | 必需权限 | 参数与返回值 |
| --- | --- | --- |
| `qingye.env.network()` | 无 | 当前网络 `{ online, type, metered }`：`type` 为 `wifi` / `cellular` / `ethernet` / `other` / `none`，`metered` 表示按流量计费。大文件预取前先看一眼 |
| `qingye.env.run()` | 无 | 仅后台脚本。这次调用的 `{ runId, deadlineAt, remainingMs, cancelled }`：长活开始下一段之前看一眼，时间不够或 `cancelled` 为 `true` 就存好进度返回。超时或被取消时，正在进行的网络请求会一并断开 |
| `qingye.env.info()` | 无 | 返回 `{ pluginId, version, hostVersion, hostBuild, platform, darkMode, locale, capabilities }`。`version` 是**插件自己的**版本；`hostVersion`（如 `1.1.10`）与 `hostBuild`（每次发版递增）是宿主的，缓存能力探测结果时请把 `hostBuild` 放进键里（HarmonyOS 上 `platform: "harmonyos"`，`locale: "zh-CN"`）。`capabilities` 是宿主能力标记，旧宿主没有此字段或缺少某个键时按「不支持」处理；目前有 `pluginImageReorder`（漫画图片条目支持 `reorder`，见 6.8）、`readerInvalidateContent`、`contentProcessorDeferred`（见 6.3）、`kvBatch`、`fileCache`、`httpCookieMode`、`httpErrorCode`、`annotationOwnership`、`audioPlaybackEvents`、`contentIntent`（见 6.8）、`runContext`、`contentTaskRounds`（见 6.3）、`panelOpenOptions`（`openPanel` 外观参数、面板叠层与 `onResume`）、`pickFileMultiple`、`verifyWebDetail`、`httpCookieNames`、`pluginImageReorderLarge`（`reorder` 支持到 16 Mi 像素）、`sourceOpenOptions`（`source.openBook` 指定章节与直接传书）、`audioLazyQueue`（`lazySource` 与 `updateTrackSource`）、`audioPlayerVolume`（`setVolume` 与 `fadeOutSeconds`）、`networkState`（`env.network` 与面板 `lifecycle`）、`haptic`、`speech`、`ttsDynamicVoices`（见 6.5）、`ttsEvents`（见 6.13）、`httpCancel`、`httpTransportOptions`、`httpAccessSignal`、`httpStream`、`httpDownload`、`webSocket`、`fsAppend`（见 [网络请求](#网络请求qingyehttp)）、`annotationBatch`、`annotationClick`、`readerOutline`、`readerChapterText`、`bookshelfList`、`annotationUpdate`、`contentOffsetMap`（见 6.3）、`styleRuleFont`（`reader.pickFont` 与样式规则的 `fontId`，见 6.3）、`styleRuleAlign`（样式规则的 `align`，见 6.3）、`styleRanges`（见 6.3）、`openBookQuote`（`bookshelf.openBook` 的 `quote`）、`commentCardOnly`、`interactionNativeDetails`（见 6.4）、`settingsLayout`（见 3.2、3.3）、`bookCards`（见 6.16）、`shelfEvents`、`progressEvents`、`bookFinishedEvent`（见 6.13）、`bookshelfTimeline`（书架的 `addedAt` 等时间）、`chapterTextMasked`（`getChapterText` / `peekChapters` 的 `masked`）、`pickFolder`（`ui.pickFile` 的 `folder`，看设备）、`sourceRestore`、`titleInImage`、`invalidateLoaded`（见 6.3）、`readerActionState`（见 6.2）、`styleRules`（见 6.3）、`annotationSheet`（见 6.13）、`chapterTextByBook`（取别的书的章节正文）、`shelfCover`（书架的 `coverUrl`、`wordCount`）、`workId`（作品标识与 `bookSourceChange`）、`readingStats`、`annotationList`（`listAnnotations`、划线的 `origin` / `updatedAt`、`annotationChange`）、`annotationHidden`（`listed: 'hidden'`） |
| `qingye.config.get(key?)` | 无 | 传入 `key` 返回对应设置值（合并默认值；不存在为 `null`）；省略或传空串返回完整非密钥设置对象 |
| `qingye.config.set(key, value)` | 无 | 更新单个设置值并持久化（按 `manifest.settings` 规范化），返回 `true` |
| `qingye.secrets.get(key)` | `secrets` | 从硬件级密钥库（HUKS）读取密钥字符串（未设置时返回 `""`） |
| `qingye.secrets.set(key, value)` | `secrets` | 写入加密密钥字符串，返回 `true` |
| `qingye.kv.get(key, fallback?)` | `storage` | 读取 JSON 值，未命中、已过期或为 `null` 时返回 `fallback`（默认 `null` / `None`） |
| `qingye.kv.set(key, value, options?)` | `storage` | 保存任意可 JSON 序列化值（单插件总量上限 `8 MiB`）；可选 `{ ttlMs }` 设置毫秒级过期时间，返回 `true`。超过总量上限时抛错，本次写入整个不生效，已有内容不受影响 |
| `qingye.kv.delete(key)` | `storage` | 删除指定键，返回 `true` |
| `qingye.kv.deletePrefix(prefix?)` | `storage` | 删除所有以 `prefix` 开头的键（传空串清空全部），返回删除数量 `number`。只按字符逐个比对，不认 `:`、`/` 这类分隔符：有 `book:1`、`book:10`、`book:1:toc` 三个键时，`deletePrefix("book:1")` 三个都删，`deletePrefix("book:1:")` 只删 `book:1:toc`。`cache.clear(prefix)` 相同 |
| `qingye.kv.usage()` | `storage` | 返回当前存储用量 `{ bytes, limitBytes, keyCount }` |
| `qingye.kv.keys()` | `storage` | 返回全部未过期键名数组 `string[]` |
| `qingye.kv.getMany(keys)` | `storage` | 一次读取多个键（最多 `500` 个），返回 `{ [key]: value }`，不存在的键不出现 |
| `qingye.kv.setMany(entries, options?)` | `storage` | 一次写入多个键值（最多 `500` 个），只写一次盘；超过总量上限时整批不生效。`{ ttlMs }` 对整批生效。KV 每次写入都要重写整份数据，循环里连续 `set` 请改用它 |
| `qingye.kv.deleteMany(keys)` | `storage` | 一次删除多个键，返回实际删除数量 |

#### 文件缓存（`qingye.cache`）

放可以重新获取的数据（章节附加内容、接口响应）。每个键一个文件，读写不影响其他键，也不占 KV 的 `8 MiB`。

| API | 必需权限 | 参数与返回值 |
| --- | --- | --- |
| `qingye.cache.get(key, fallback?)` | `storage` | 读取 JSON 值，没有、已过期或已被淘汰时返回 `fallback`（默认 `null`） |
| `qingye.cache.set(key, value, options?)` | `storage` | 写入；可选 `{ ttlMs }`。键名最长 `512` 字符，单个值最大 `8 MiB` |
| `qingye.cache.getMany(keys)` / `setMany(entries, options?)` | `storage` | 批量读写，一次最多 `500` 个键 |
| `qingye.cache.delete(key)` / `clear(prefix?)` | `storage` | 删除一项返回是否存在过；按前缀清理（省略则全部）返回删除数量 |
| `qingye.cache.usage()` | `storage` | 返回 `{ bytes, limitBytes, keyCount }`。是调用当时的实数：过期项先清掉再统计，写入、删除、淘汰之后立即反映 |

每个插件共 `64 MiB`、最多 `2000` 项，满了自动淘汰最久没用的。内容**随时可能消失**（系统或用户清理缓存、换机恢复备份后都没有），用户设置和不能重新获取的数据请放 `kv` 或 `fs`。

### 沙箱文件系统（`qingye.fs`）

| API | 必需权限 | 路径限制与说明 |
| --- | --- | --- |
| `qingye.fs.readText(path)` | 读 `assets/` 无需权限；读 `data/` 需 `storage` | 以 UTF-8 读取文本，仅限 `assets/...` 或 `data/...` |
| `qingye.fs.readBytes(path)` | 同上 | 返回二进制 `Uint8Array` / `bytes` |
| `qingye.fs.list(path?, options?)` | 同上（默认 `"assets"`） | 列出目录内文件名数组 `string[]`，目录不存在返回 `[]`；传 `{ recursive: true }`（Python `recursive=True`）可递归列出相对路径（上限深度 8、500 项） |
| `qingye.fs.stat(path)` | 同上 | 返回 `{ exists, isDirectory, size, mtimeMs }` |
| `qingye.fs.writeText(path, text)` | `storage` | 仅限写入 `data/...`（自动创建父目录），返回 `true` |
| `qingye.fs.writeBytes(path, bytes)` | `storage` | 仅限写入 `data/...`，返回 `true` |
| `qingye.fs.appendBytes(path, bytes)` | `storage` | 追加到文件末尾，文件不存在则新建；分块收的音频、日志不必读回整个文件再写 |
| `qingye.fs.mkdir(path)` | `storage` | 仅限在 `data/...` 下递归创建目录，返回 `true` |
| `qingye.fs.rename(from, to)` | `storage` | 仅限在 `data/...` 内重命名/移动文件或目录，返回 `true` |
| `qingye.fs.remove(path)` | `storage` | 仅限删除 `data/...` 下文件或目录，返回 `true` |

### 网络请求（`qingye.http`）

全部方法均需 `network` 权限与 `domains` 白名单（访问内网另需 `network.lan`）；用户自己填的镜像等清单外域名可用 `qingye.network.requestDomain` 运行时授权，见下文。

- `qingye.http.request(options, bodyBytes?)`
- `qingye.http.get(url, options?)`
- `qingye.http.post(url, body?, options?)`（`body` 可为 `string`、普通对象（自动序列化 JSON 并补 `Content-Type: application/json; charset=utf-8`）或二进制 `Uint8Array` / `bytes`）
- `qingye.http.batch(requests, options?)` / `qingye.http.all(requests, options?)`：由宿主侧并发执行多个请求并按原序返回数组。
  - `requests`：字符串 URL 或请求选项对象数组（单次最多 `16` 个，每项独立经过 `domains`/SSRF/重定向校验）。超过 16 个请分批循环调用；等待网络的时间不计 CPU 预算、只占墙钟，多批顺序执行不会触发 CPU 超时（例如 `toc` 里按年份拉取全部往期，注意总耗时别超过墙钟）：

    ```js
    const results = [];
    for (let i = 0; i < reqs.length; i += 16) {
      results.push(...qingye.http.batch(reqs.slice(i, i + 16), { concurrency: 6 })); // HTML 面板里加 await
    }
    ```
  - `options`：`{ concurrency?: number, minIntervalMs?: number }`（并发数自动钳位至 `1–6`，默认 `4`；`minIntervalMs` 是各项的默认节流间隔，单项可自己覆盖）。
  - 单项返回：`{ ok: boolean, status, headers, text, finalUrl, durationMs, queuedMs?, bytes?, error?, errorCode? }`（`durationMs` 为该项总耗时毫秒，不含节流排队，失败项也有，可用于线路测速）（单项网络/超时失败不中断整批；整批二进制响应累计上限 `16 MiB`）。
  - **线路测速 / 镜像挑选**：宿主不做自动故障转移（哪些请求在各镜像间等价只有插件知道），用 `batch` 的单项 `durationMs` 几行即可，结果存进 `kv` 下次直接用：

    ```js
    async function pickMirror(mirrors, path = '/') {           // mirrors: ['https://a.example.com', ...]
      const cached = await qingye.kv.get('mirror');
      if (cached && mirrors.includes(cached.url) && Date.now() - cached.at < 6 * 3600e3) return cached.url;
      const res = await qingye.http.batch(mirrors.map((m) => ({ url: m + path, timeoutMs: 5000 })), { concurrency: 6 });
      const ok = res.map((r, i) => ({ url: mirrors[i], r })).filter((x) => x.r.ok && x.r.status < 400)
        .sort((a, b) => a.r.durationMs - b.r.durationMs);
      const best = ok.length ? ok[0].url : mirrors[0];
      await qingye.kv.set('mirror', { url: best, at: Date.now() });
      return best;
    }
    // 请求失败（超时 / 5xx）时 qingye.kv.delete('mirror') 再 pickMirror，即可切到下一条可用线路。
    ```

**请求参数 `options`**：

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `url` | `string` | 必填 | `http://` 或 `https://` 地址 |
| `method` | `"GET" \| "POST" \| "PUT" \| "DELETE" \| "HEAD"` | `"GET"` | HTTP 请求方法 |
| `headers` | `Record<string, string>` | — | 自定义请求头 |
| `body` | `string \| object` | — | 文本或 JSON 请求体（若传了二进制 `bodyBytes` 则以二进制优先） |
| `responseType` | `"text" \| "bytes"` | `"text"` | `"bytes"` 时响应携带 `bytes: Uint8Array \| bytes`，`text` 为空串 |
| `timeoutMs` | `number` | `20000` | 单次请求超时（毫秒，宿主自动钳位至 `1000–60000`） |
| `maxBytes` | `number` | 常规二进制 `20 MiB`；流式切片 `262144`（`256 KiB`） | 响应体字节上限（整数，范围 `1–16777216`，即最高 `16 MiB`）。**与 `truncateOnLimit: true` 或 `returnPartialOnTimeout: true` 配合时**作为有界流式切片上限；两者均为 `false`/省略时仍走常规完整接收通道，超出 `maxBytes` 时抛错 |
| `truncateOnLimit` | `boolean` | `false` | 设为 `true` 时启用系统流式通道 `requestInStream`（未传 `maxBytes` 则默认 `256 KiB`），读满上限立即中止连接并按截断成功返回（`truncated: true`）；适合探测无 `Content-Length` 的直播流（ICY / MPEG-TS / FLV）或截取文件头 |
| `cookieMode` | `"jar" \| "manual"` | `"jar"` | `"jar"` 自动带上并保存插件自己的 Cookie；`"manual"` 不带也不存，只发送 `headers.Cookie` 里写的，响应的 `set-cookie` 由插件自己从 `headers` 读取（宿主跟随重定向时，途中各跳的 `set-cookie` 不会返回）。多账号切换、每个请求用不同 Cookie 时用 |
| `throwOnError` | `boolean` | `true` | `false` 时没拿到响应不抛错，返回 `{ ok: false, status: 0, error, errorCode, durationMs }`，成功时多带 `ok: true`。参数、权限与域名白名单错误仍然抛出；`http.batch` 本来就不抛，忽略此项 |
| `minIntervalMs` | `number` | `0` | 节流：与本插件上一个发往**同一主机**的请求至少间隔多少毫秒才发出（`0–30000`）。见下方「频控与节流」 |
| `cancelKey` | `string` | — | 给请求起个名字，别处（例如面板里的「停止」按钮）可用 `qingye.http.cancel(同名)` 立即断开；见下方「取消」 |
| `httpVersion` | `"1.1"` | 自动协商 | 强制 HTTP/1.1，少数站点的接口只认它 |
| `proxy` | `"system" \| "direct"` | `"system"` | `"direct"` 不走系统代理直接连。白名单、局域网与解析检查不变；适合同一条线路先走代理、失败后直连再试一次 |
| `cache` | `"default" \| "no-store"` | `"default"` | `"no-store"` 不读也不写系统的 HTTP 缓存 |
| `returnPartialOnTimeout` | `boolean` | `false` | 设为 `true` 时同样启用系统流式切片通道 `requestInStream`：当长连接在 `timeoutMs` 内未结束但已收到响应头/部分字节时，直接返回已读切片并标记 `timedOut: true`、`truncated: true`，而不是按超时失败抛错（适合短窗口 SSE 快照） |

**`errorCode`**（`http.batch` 失败项与 `throwOnError: false` 时）：`TIMEOUT` 超时、`DNS` 域名解析失败、`CONNECT` 连不上、`TLS` 证书或握手失败、`TOO_LARGE` 超过大小上限、`BLOCKED` 重定向到白名单外或解析到内网、`REDIRECT` 重定向过多或循环、`THROTTLED` 节流排队过久、`CANCELLED` 已取消、`NETWORK` 其他。前三种适合稍后重试，`BLOCKED` 重试没有意义。

**`qingye.http.cookieNames(url)`**：本插件 Cookie 库里会发往该地址的 Cookie 名（没有值），用来判断是否登录过。

**`qingye.http.clearCookies(url?)`**：清掉插件自己的 Cookie，给 `url` 时只清会发往该地址的那些（地址须在白名单内），返回 `boolean`。

**代理软件的 Fake-IP**：开着代理时，系统会把域名解析成 `198.18.0.0/15` 里的占位地址。白名单内的域名解析到这个网段照常放行，不需要 `network.lan`；直接请求 `198.18.x.x` 仍会被拦截。

**返回对象**：`{ status: number, headers: Record<string, string>, text: string, finalUrl: string, durationMs: number, queuedMs?: number, bytes?: Uint8Array | bytes, truncated?: boolean, bytesRead?: number, timedOut?: boolean, accessSignal?: "challenge_required" }`。普通请求遇到网络连接失败（`status === 0`）会直接抛出异常；流式切片模式（`truncateOnLimit: true` 或 `returnPartialOnTimeout: true`）仅支持单次 `http.request / get / post`（批量 `http.batch` 保持整包语义，且 `truncateOnLimit` 默认 `false`——探测直播流或 SSE 时**务必显式传入 `truncateOnLimit: true` 或 `returnPartialOnTimeout: true`**）。

**`accessSignal`**：响应是 `401` / `403` / `503`，并且带着 Cloudflare 的人机验证标记（`cf-mitigated: challenge` 或验证脚本）时为 `"challenge_required"`，其余情况没有这个字段。普通的 403 不会标，拿到它就可以直接提示用户用 `ui.verifyWeb` 验证，不必自己猜网页标题。

**取消（`cancelKey` / `qingye.http.cancel`）**：后台脚本发请求时停在那一行，自己取消不了自己，所以取消靠名字——发请求时带 `cancelKey`，由面板或另一次调用执行 `qingye.http.cancel(key)`，返回取消了几个。被取消的请求立即断开并按 `errorCode: "CANCELLED"` 失败。`batch`、`batchStream`、`stream`、`download`、`ws.open` 都认同一套名字，名字只在本插件内有效。停用或卸载插件时，还开着的连接和带 `cancelKey` 的请求会一起断开。

**先到先得的批量（`qingye.http.batchStream`）**：`http.batch` 要等整批回来。从很多候选里找一个（探测线路、找对应章节）时改用它，谁先回来先拿到谁，找到了就停：

```js
const jobs = qingye.http.batchStream(candidates.map((id) => ({ url: `${base}/${id}`, timeoutMs: 5000 })), { concurrency: 6 });
for (;;) {                                   // HTML 面板里 batchStream / next / cancel 都要 await
  const { item, done } = jobs.next();        // 可传最多等多久：jobs.next(3000)，0–30000，默认 10000
  if (done) break;
  if (!item) continue;                       // 这次没等到，接着等
  if (item.ok && isMatch(item.text)) {       // item.index 是它在请求数组里的下标
    jobs.cancel();                           // 没发的不再发，正在进行的断开
    break;
  }
}
```

- 返回的对象有 `total`（一共多少个），`next()` 的结果另有 `pending`（还有多少个没交出来），可用来显示进度。
- 一次最多 `256` 个请求，并发上限仍是 `6`；单项的字段与 `http.batch` 相同，失败项 `ok: false`，不抛错。没取走的二进制结果攒到 `16 MiB` 时先不发新的，取走后继续。每个插件同时最多 `2` 个。

**边到边读（`qingye.http.stream`）**：AI 接口的 `stream: true`、很长的响应不必等整包：

```js
const s = qingye.http.stream('https://api.example.com/v1/chat/completions', {
  method: 'POST', mode: 'sse', timeoutMs: 120000, cancelKey: 'chat',
  headers: { Authorization: `Bearer ${key}` }, body: { model, messages, stream: true }
});
let text = '';
for (;;) {                                   // HTML 面板里 stream / read / close 都要 await
  const { events, done, status } = s.read(); // 可传最多等多久，0–30000，默认 10000
  for (const e of events) if (e.data !== '[DONE]') text += JSON.parse(e.data).choices[0].delta.content || '';
  if (done) break;                           // 读完时 status 是真实状态码
}
```

- `mode`：`"text"`（默认，按 UTF-8 解码，不会把一个字符切成两半）返回 `{ text }`；`"sse"` 返回拆好的 `{ events: [{ event, data, id? }] }`；`"bytes"` 返回 `{ bytes }`。都带 `done`（读完）与 `timedOut`（这次没等到新内容，接着读即可）。
- **状态码**：系统网络库在响应结束前不一定给状态码，这时打开后的 `status` 为 `0`；很短的响应（多半是报错）宿主会多等一下拿到真实状态码。判断成败请看读完时的 `status`，或看内容是不是预期格式。
- `timeoutMs` 是整条连接的总时限（`1000–600000`，默认 `120000`）；`maxBytes` 是累计上限（默认 `16 MiB`，最高 `64 MiB`）。每个插件同时最多 `4` 条，`60` 秒没有读取自动关闭，不用了请 `close()`。积压超过 `8 MiB` 没读会断开。
- 流可以跨调用接着用：后台打开、面板用 `window.qingye.invoke('http.read', { id })` 读也行。注意后台脚本仍受所在扩展点的墙钟限制。

**直接下载到文件（`qingye.http.download(url, path, options?)`）**：需 `storage`。由宿主边收边写进 `data/`，字节不经过插件内存，适合字体、音频、资源包。返回 `{ ok, status, headers, finalUrl, path?, size, durationMs }`，状态码不是 2xx 时 `ok` 为 `false` 且不写文件；超时、超限、取消时抛错。收完才换成正式文件，中断不会留下半个，原来的同名文件也不动。`maxBytes` 默认 `64 MiB`，最高 `256 MiB`；`timeoutMs` 默认 `120000`；连续 `30` 秒收不到数据算超时。

**WebSocket（`qingye.ws`）**：双向长连接，需 `network`，主机按 `domains` 检查（与 http 同一套规则）：

```js
const ws = qingye.ws.open({ url: 'wss://tts.example.com/v1', headers: { Authorization: key }, timeoutMs: 120000 });
ws.send(JSON.stringify({ type: 'start', text }));      // 字符串发文本帧，Uint8Array 发二进制帧
const audio = [];
for (;;) {                                              // HTML 面板里都要 await
  const { frames, closed, error } = ws.read(5000);      // 没有新消息时 frames 为空，不抛错
  for (const f of frames) f.bytes ? audio.push(f.bytes) : handle(JSON.parse(f.text));
  if (closed) break;                                    // 另有 code / reason / error
}
ws.close();
```

- `timeoutMs` 是整个会话的总时限（`1000–600000`，默认 `120000`），握手最多 `20` 秒。单条消息最多 `4 MiB`；每个插件同时最多 `4` 条，`60` 秒没有收发自动断开；没读的消息积压超过 `16 MiB` 会断开。
- 另有 `protocols`、`cookieMode`、`proxy`、`cancelKey`，含义同 http。`ws.send(id, …)` / `ws.read(id, …)` / `ws.close(id)` 按 `id` 操作，供另一次调用或面板接着用同一条连接。

**网页登录取 token（`qingye.ui.loginWeb`）**：站点登录要 token / Cookie 时，不必自建登录表单、编码密码：

```js
// 需 permissions: ["network", "webview.verify", "secrets"]，domains 含登录站点
const r = await qingye.ui.loginWeb({
  url: 'https://passport.example.com/login',
  cookieNames: ['SESSDATA'],            // 要哪些 Cookie
  cookieUrl: 'https://api.example.com/', // 可选：读 Cookie 的地址，缺省为登录地址
  storageKeys: ['access_token']          // 可选：登录页 localStorage 里的 token
});
if (r.cookies.SESSDATA || r.storage.access_token) {
  await qingye.secrets.set('token', r.storage.access_token || r.cookies.SESSDATA);
}
```

- 窗口与 `ui.verifyWeb` 相同。用户登录后点「完成」（或页面跳到 `callbackUrlPrefix`）即结束。窗口是无痕会话，**`cookies` 只可能来自用户在这个窗口里的登录**（应用里其他登录态窗口看不到）；`storage` 只在用户点「完成」时读取（命中回调前缀时不读，OAuth 流程请从回调地址里取 code / token），读的是结束页的当前值。窗口里的 Cookie 照常导入本插件 Cookie 库，之后 `qingye.http` 请求同站点会自动带上，多数情况插件**不需要**自己拼 Cookie 头。只有要把 token 放进 `Authorization` 等请求头时才需要取回值。
- **只给点名的值**：`cookieNames` / `storageKeys` 至少给一个，各至多 20 个，不支持「全部」。不知道该点名什么时，看返回的 `cookieNamesSeen`（窗口里有哪些 Cookie，只有名字）。Cookie 只读白名单内的 `cookieUrl`；存储值只在结束页仍在白名单内时返回（用户点到别的站点则为空）。
- 用户直接关掉窗口时 `completed` 为 `false`，窗口里已得到的 Cookie 仍会返回，由插件判断是否登录成功。
- HTML 面板里须由用户点击触发；JS / Python 运行时在前台交互中调用。取回的值请存进 `qingye.secrets`，不要写进 KV 或日志。调试台日志只记录取回了哪些名字，不记录值。

**运行时授权域名（用户自定义镜像 / 线路）**：插件让用户填自己的镜像站时，不必为此把 `domains` 写成 `"*"`（那会触发《在线内容扩展使用须知》）。`domains` 照常写精确域名，用户填入新地址后调用：

```js
saveBtn.onclick = async () => {                      // HTML 面板里须由用户点击触发
  const host = input.value.trim();                   // 可以是 mirror.example.org、带端口或完整网址
  if (await qingye.network.requestDomain(host, { reason: '你填写的镜像站' })) {
    await qingye.kv.set('mirror', host);
  }
};
```

- 宿主弹窗写明插件名、目标网站与用途，用户点「允许」后该主机加入本插件白名单并持久保存，`http.*`、逐跳重定向、媒体地址、`ui.verifyWeb` 等所有白名单检查都认它；返回 `true`。用户拒绝返回 `false`。已在清单 `domains`（含 `*.example.com` 通配）或之前授权过的主机直接返回 `true`，不弹窗。
- 只授权具体主机，不接受通配符，子域名要分别授权；与清单 `domains` 一样，不带端口的授权不限端口，带端口（`host:8443`）则只放行该端口；IP 地址与本机 / 局域网主机不能运行时授权（需要的话在清单声明 `network.lan` 并写进 `domains`）。每个插件最多 32 个授权。
- 仅限用户前台交互：HTML 面板里须由点击触发（点击后 10 秒内的异步链也可，一次点击一次），后台管道调用会被拦截。
- `qingye.network.grantedDomains()` 列出已授权的主机，`qingye.network.revokeDomain(host)` 撤销。用户也可在「插件设置」里看到并撤销；卸载插件时全部清除。授权只存在本机，不随数据备份导出。
- 运行时授权不改变须知门禁：只声明精确域名的插件用了它也不需要确认在线内容扩展须知。

**频控与节流**：站点有频控（如「请求过于频繁，请 1 小时后再试」）时，不必自己数时间：

- 请求带 `minIntervalMs`：宿主按「插件 + 主机」排队，本次请求要与该主机上一个请求的**发出时刻**至少隔这么久。面板与后台脚本共用同一份排队记录；不带 `minIntervalMs` 的请求不等待，但会被记为「上一个请求」。`http.batch` 里同一主机的项会按间隔依次发出，并发数照样生效于不同主机。排队超过 50 秒直接抛错（短于宿主调用的默认墙钟 60 秒），提示降低并发；返回值的 `queuedMs` 是实际排队毫秒数，`durationMs` 不含排队。
- `qingye.sleep(ms)`（`0–10000` 毫秒）：在请求之间、重试退避时等待。后台 JS（QuickJS 没有 `setTimeout`）与 Python 插件里同步返回，由宿主计时，**只计墙钟、不计 CPU 预算**（Python 别用 `time.sleep`，那会耗掉 CPU 预算）；总时长仍受 handler 墙钟超时约束。HTML 面板里同名方法返回 `Promise`。

```js
// 每秒最多一个请求打到 api.example.com
const pages = [];
for (let p = 1; p <= 5; p++) {
  pages.push(qingye.http.get(`https://api.example.com/list?page=${p}`, { minIntervalMs: 1000 }));
}
// 遇到 429 时退避后重试
let resp = qingye.http.get(url, { minIntervalMs: 1000 });
for (let i = 0; resp.status === 429 && i < 3; i++) {
  qingye.sleep(2000 * (i + 1));
  resp = qingye.http.get(url, { minIntervalMs: 1000 });
}
```

**流式切片探测示例**（截取直播电台流头 / ICY 元数据或短窗口 SSE 快照，不会等到流断开或超时）：

```js
const probe = await window.qingye.http.get('https://radio.example.com/live.mp3', {
  headers: { 'Icy-MetaData': '1' },
  responseType: 'bytes',
  maxBytes: 32768,
  truncateOnLimit: true,
  returnPartialOnTimeout: true,
  timeoutMs: 8000
});
// probe.headers['icy-name'], probe.bytesRead, probe.truncated === true
```

**下载二进制文件示例**（字体、图片、压缩包等；需 `network` 与对应 `domains`，写入 `data/` 另需 `storage`）。JS / Python 脚本中为同步调用；HTML 面板中同名方法返回 `Promise`，在调用前加 `await` 即可：

```js
// manifest.json: "permissions": ["network", "storage"], "domains": ["cdn.example.com"]
const res = qingye.http.get('https://cdn.example.com/fonts/demo.ttf', {
  responseType: 'bytes',
  timeoutMs: 60000
});
if (res.status !== 200 || !res.bytes) {
  throw new Error('下载失败：HTTP ' + res.status);
}
qingye.fs.writeBytes('data/fonts/demo.ttf', res.bytes); // res.bytes 为 Uint8Array，res.text 为空串
```

```python
res = qingye.http.get('https://cdn.example.com/fonts/demo.ttf', {'responseType': 'bytes', 'timeoutMs': 60000})
if res['status'] != 200 or not res.get('bytes'):
    raise Exception('下载失败：HTTP %s' % res['status'])
qingye.fs.write_bytes('data/fonts/demo.ttf', res['bytes'])  # res['bytes'] 为 bytes
```

HTML 面板经宿主回传的二进制以 `ArrayBuffer` 原样传递（不经 Base64），单次上限 `32 MiB`；`http.batch` 各项的二进制合计上限 `16 MiB`。同一面板同时在宿主处理的调用最多 6 个，其余按顺序排队，一口气发起几十个下载不会同时占住内存。更大的文件请用 `http.download` 直接写入 `data/`；叫停类调用（`http.close` / `http.cancel` / `ws.close`）不占名额；面板里显示网络图片优先用 `ui.proxyImageUrl()`，不要用 `http.get` 取字节再转 Blob。

### 解析与加解密（`qingye.parser` / `qingye.crypto`）

均无需额外权限：

| API | 说明 |
| --- | --- |
| `qingye.parser.css(html, rule)` / `cssAll(html, rule)` | 复用书源引擎 `AnalyzeRule`（单次超时 `2s`），返回首个匹配字符串或字符串数组 |
| `qingye.parser.xpath(html, expr)` | XPath 解析（自动补全 `//` 前缀），返回 `string[]` |
| `qingye.parser.jsonpath(jsonOrObj, expr)` | JSONPath 求值（传入对象会自动 `JSON.stringify`），返回匹配结果 |
| `qingye.parser.regex(text, pattern, replacement?)` | 传入 `replacement` 时执行带 `1.5s` 预算保护的正则替换并返回 `string`；省略时执行全局匹配（优先返回第 1 捕获组，上限 10,000 条）并返回 `string[]` |
| `qingye.crypto.hash(algorithm, data)` | 支持 `MD5` / `SHA1` / `SHA256` / `SHA512`，`data` 可为字符串或二进制，返回小写十六进制摘要 |
| `qingye.crypto.hmac(algorithm, key, data)` | 支持 `SHA1` / `SHA256` / `SHA512`；`key` 可为字符串或 `{ utf8 \| hex \| base64 }`，返回小写十六进制 |
| `qingye.crypto.aesEncrypt(options, plainBytes)` / `aesDecrypt(options, cipherBytes)` | `options`: `{ mode: 'CBC' \| 'ECB' \| 'CTR', padding?: 'PKCS7' \| 'NoPadding', keyHex \| keyBase64 \| keyUtf8, ivHex \| ivBase64 \| ivUtf8 }`（密钥须 16/24/32 字节，ECB 无需 IV），返回二进制 |
| `qingye.crypto.base64Encode(data)` / `base64Decode(b64Text)` | Base64 编解码（编码支持字符串或二进制；解码返回二进制） |

### 阅读器、插件管理、书源、UI 与日志

| API | 必需权限 | 说明 |
| --- | --- | --- |
| `qingye.reader.getBookContext()` | `bookshelf.read` | 返回当前打开书籍 `{ bookUrl, name, author, origin, chapterIndex, chapterTitle, chapterCount, prevChapterTitle, nextChapterTitle, open, inShelf, workId }`。应用启动后还没开过书返回 `null`；书关掉后仍返回刚才那一本，此时 `open` 为 `false`。`chapterIndex` / `chapterTitle` 是读者**当前正在读**的章节，不是 `contentProcessor` 正在处理的章节 |
| `qingye.reader.getLastBookContext()` | `bookshelf.read` | 与上面相同，另外：应用刚启动还没开过书时，声明了 `bookshelf.list` 的插件会拿到书架里最近读的一本（不含私密书籍），没声明的为 `null` |
| `qingye.reader.getToc({ bookUrl?, offset?, limit? }?)` | `bookshelf.read`（别的书另需 `bookshelf.list`） | 目录 `[{ index, title, volume?, cached }]`，默认当前书；`volume` 是该章所在卷的卷名，只出现在一卷的第一章，`cached` 表示本机有正文。一次最多 `20000` 章，更多的用 `offset` 接着取 |
| `qingye.reader.getBookInfo({ bookUrl? }?)` | `bookshelf.read`（别的书另需 `bookshelf.list`） | `{ bookUrl, name, author, kind, status, intro, wordCount, origin, originName, isLocal, format, mediaType, chapterCount, chapterIndex, chapterTitle, latestChapterTitle, isbn, language, publisher, coverUrl, workId }`；`isbn`、`language`、`publisher` 取自 EPUB 文件，拿不到为空串，不联网补全；`coverUrl`、`workId` 见 `bookshelf.list` |
| `qingye.reader.getChapterText(chapterIndex, { bookUrl?, masked? }?)` / `peekChapters(chapterIndexes, { bookUrl?, masked? }?)` | `reader.content`（别的书另需 `bookshelf.list`） | 已缓存的章节正文，默认当前书，用于提前翻译或预热后面几章；给了 `bookUrl` 就取书架上那一本的，私密书籍取不到。返回的是替换净化之后、插件处理之前的文字，与 `contentProcessor` 收到的 `text` 相同，只是图片与互动标记已去掉而不是占位符；要连占位符也一样，加 `masked: true`（见表后说明）。本机没有时为 `null`，**不会联网下载**。`peekChapters` 一次最多 `10` 章，返回 `[{ chapterIndex, chapterTitle, text }]`，总量超过 `2 Mi` 字符时后面的章 `text` 为 `null`，分批再取 |
| `qingye.bookshelf.list({ offset?, limit?, startedOnly?, includeReadTime? }?)` | `bookshelf.list` | 书架上的书，按最近阅读时间倒序：`{ total, hasMore, books: [{ bookUrl, name, author, kind, status, originName, isLocal, mediaType, chapterIndex, chapterTitle, chapterCount, latestChapterTitle, started, reachedLastChapter, lastReadAt, readMs?, wordCount, coverUrl, workId, addedAt, startedAt, finishedAt, latestChapterUpdatedAt }] }`。`limit` 默认 `100`、最多 `500`；`includeReadTime` 时才有 `readMs`。私密书籍不在其中，也不计入 `total`。`wordCount` 是书源给的原文（如 `12.3万字`），没有为空串。`coverUrl`、`workId` 与几个时间见表后说明 |
| `qingye.bookshelf.getReadingStats({ from?, to?, bookUrl?, includeHours?, includeBooks? }?)` | `bookshelf.stats` | 每天读了多久：`{ totalMs, activeDays, untimedMs, days: [{ dayKey, durationMs, bookCount, hours?, books? }] }`，只列读过的日子，早的在前。`from`（含）与 `to`（不含）是毫秒时间戳，按它们落在的整天算，默认最近 `30` 天，一次最多 `1100` 天。`hours` 是 0–23 点各读了多久，`books` 是 `[{ bookUrl, name, author, onShelf, readMs }]`，要用时才设 `includeHours` / `includeBooks`。口径见表后说明 |
| `qingye.bookshelf.getReadingSessions({ from?, to?, bookUrl?, offset?, limit? }?)` | `bookshelf.stats` | 每次从几点读到几点，新的在前：`{ sessions: [{ bookUrl, name, author, onShelf, dayKey, startedAt, endedAt, durationMs }], hasMore, untimedMs }`。同一本书停顿不超过 5 分钟算一次，跨过零点接着算；`durationMs` 不含停顿。一次最多 `92` 天，`limit` 默认 `100`、最多 `500` |
| `qingye.bookshelf.has(bookUrl)` | `bookshelf.read` | 这本书在不在书架上，返回 `boolean`；试读、还没决定要不要加入的算不在。可以问当前书和本插件内容源的书；问别的书源的书另需 `bookshelf.list`，没有时抛错。私密书籍一律返回 `false`（正在读的那本除外） |
| `qingye.bookshelf.openBook(bookUrl, { chapterIndex?, quote? }?)` | `bookshelf.list` | 仅限用户前台交互。打开书架上的书；给了 `chapterIndex` 就从那一章开头读，否则接着上次的位置；上次就停在这一章时也接着读。用户正在阅读页里时换掉当前阅读页，正开着的就是这一本这一章则什么也不做（面板要自己收起）。面板是盖在阅读页上面的整页时，会先关掉整页退回阅读页再换书。<br>`quote: { text, prefix?, suffix?, startOffset? }`（能力标记 `capabilities.openBookQuote`，须同时写 `chapterIndex`）：打开后跳到那一章里的这句话并闪一下，`getAnnotations` / `listAnnotations` 给的原文和前后文可以直接传。先按原文加前后文找，再放宽到只差空白、标点；都找不到时停在 `startOffset` 附近，没给就停在章首（正读着这一章则不动），并提示读者。书正开着时不重新载入，读者可以点「返回原处」；面板是阅读页上的弹层时不会自动收起，等 `openBook` 返回后自己调 `window.qingye.close()`，免得挡住那句话。返回值仍是书有没有打开，不表示句子找没找到。漫画、PDF、听书和视频忽略 `quote` |
| `qingye.reader.getContentTask(chapterIndex?)` | `reader.content` | 本插件在当前书某一章的后台补全状态，见 6.3；没跑过为 `null` |
| `qingye.reader.invalidateContent({ chapterIndex?, scope? })` | `reader.content` | 让当前书的某一章（省略为当前阅读章节）重新走一遍正文处理并就地重排；`scope: "loaded"` 时连同已经处理好、缓存着的其他章一起（换风格、改选项后前后章保持一致，不会重刷整本书），这时不看 `chapterIndex`，整次算一次调用。返回是否受理（没有打开书、章节越界、插件没有 `contentProcessor` 时为 `false`）。每分钟最多 `20` 次；正文处理函数及其 `deferred` 函数里不能调用。能力标记 `capabilities.readerInvalidateContent` |
| `qingye.reader.getAnnotations(chapterIndex?)` | `annotations.read` | 默认 `-1` 读取全书；返回 `{ id, chapterIndex, chapterTitle, selectedText, noteText, color, createdAt, style, own, opacity, startOffset, endOffset, excerpt, listed, prefix, suffix, underlineWidth, userEdited, hidden, origin, updatedAt }[]`，`own` 表示是本插件创建的，`origin` 是 `user`（读者划的）、`self`（本插件画的）或 `plugin`（别的插件画的，不说是哪一个），`excerpt` 表示收进了「我的摘录」，`userEdited` 表示读者改过这条插件画的线（颜色、样式、笔记或摘录） |
| `qingye.reader.listAnnotations({ bookUrl?, from?, to?, updatedSince?, excerptOnly?, includeUnlisted?, offset?, limit? }?)` | `annotations.list` | 所有书的划线与摘录：`{ total, hasMore, annotations }`，每条在 `getAnnotations` 的字段之外还有 `bookUrl`、`bookName`、`author`。`from` / `to` 按创建时间筛，新划的在前；`limit` 默认 `100`、最多 `500`。不进划线列表的装饰线默认不给，`includeUnlisted: true` 才有。私密书籍不在其中；书已删掉、还没加入书架的只有摘录，与「我的摘录」一致。增量同步传上次最后一条的 `updatedAt` 作 `updatedSince`，这时按改动时间从早到晚排；删掉的不会出现，云同步带来的旧划线也可能早于 `updatedSince`，请隔一段时间整体核对一次 |
| `qingye.reader.setStyleRules(rules, { bookUrl? }?)` | `reader.style` | 整组替换本插件的正文样式规则（见 6.3「局部样式」），返回同 `getStyleRules()`。最多 `20` 条，有一条不对就整组拒绝，原来的继续用；和现有的一样时不重排。每分钟最多 `20` 次，正文处理函数里不能调用 |
| `qingye.reader.getStyleRules()` | `reader.style` | 规则在打开着的这本书上生效没有：`{ active, reason, rules: [{ id, active, reason, fontMissing }] }` |
| `qingye.reader.pickFont({ label? }?)` | `reader.style` | 让读者从已导入的字体里选一款给样式规则用，须由用户点击触发。返回 `{ fontId, name }`，取消返回 `null`（见 6.3「局部样式」） |
| `qingye.reader.addAnnotation(spec)` | `annotations.write` | 创建划线/笔记。`spec`: `{ selectedText (或 bookText), noteText? (或 content?), chapterIndex?, chapterTitle?, color?, startOffset?, endOffset?, excerpt?, style?, prefix?, suffix? }`，返回 `boolean`。`style`：`solid` / `wavy` / `dashed` / `bg`（默认）/ `text`；`color` 可写 `#RRGGBB`、`#RRGGBBAA`、`rgba()`；`opacity`（`0.1–1`）与 `underlineWidth`（`0.5–4` vp，省略时跟随字号）用来画更淡更细的线；`listed: false` 的划线只画在正文里，不进划线列表、统计、导出与票根（带笔记或收进摘录的照常列出），读者自己划的线也不会与它合并；`listed: 'hidden'` 时带笔记也不列出，适合把外部的批注投影到正文里，读者自己改过或收进摘录后才照常列出；`prefix` / `suffix` 是紧挨着原文的前后文（各取 16 字），同样的句子出现多次时用来认准位置。宿主会记下是哪个插件创建的（随备份与云同步保留），卸载插件时询问用户是否一并删除 |
| `qingye.reader.deleteAnnotation(id)` | `annotations.write` | 删除当前书籍中指定 `id` 的划线/笔记，返回 `boolean` |
| `qingye.reader.addAnnotations(specs)` / `deleteAnnotations(ids)` | `annotations.write` | 批量增删，一次写库、阅读页只重画一次；一章要画几十条线时用它，不要逐条 `addAnnotation`。`addAnnotations` 一次最多 `200` 条，要么全部写入要么都不写，返回各条的 `id`（没有原文的为 `null`）；`deleteAnnotations` 返回实际删掉的条数。能力标记 `capabilities.annotationBatch` |
| `qingye.reader.updateAnnotation(id, patch)` / `updateAnnotations([{ id, ...patch }])` | `annotations.write` | 改当前书的划线，`patch` 里没写的字段不动：`selectedText`、`noteText`、`color`、`opacity`、`style`、`underlineWidth`、`listed`、`excerpt`、`startOffset`、`endOffset`、`prefix`、`suffix`。单条返回 `boolean`；批量一次最多 `200` 条，要么全部写入要么都不写，返回各条是否找到。换样式、换位置请改原来的那条，不要删了重建：读者写的笔记和摘录就留在上面；`userEdited` 为 `true` 的不要删。能力标记 `capabilities.annotationUpdate` |
| `qingye.reader.getBookmarks()` | `annotations.read` | 读取当前书籍的书签列表 `{ id, chapterIndex, chapterTitle, pageIndex, startPos, endPos, content, createdAt }[]` |
| `qingye.reader.addBookmark(spec)` | `annotations.write` | 为当前书籍创建书签：`{ chapterIndex?, chapterTitle?, pageIndex?, startPos?, endPos?, content? }`，返回 `boolean` |
| `qingye.plugin.getSummary()` | `plugin.manage` | 返回已安装插件的非敏感摘要 `{ totalPlugins, enabledPlugins, disabledPlugins, plugins: [{ id, name, version, author, enabled, signed, signerFingerprint, runtime, installedAt, updatedAt }] }`（绝不暴露各插件的配置、密钥或私有数据） |
| `qingye.plugin.openRoute(target, options?)` | `plugin.manage`（`installUrl` 另需 `network` + `domains`） | 仅限前台交互调用。受控跳转到宿主插件页面：`target` 支持 `"PluginManager"`（可选 `category`：`all` / `translation` / `reader` / `tts` / `import` / `source` / `sync` / `account` / `ai` / `ticket` / `tool`）、`"PluginInstall"`（可传 `installUrl` + `sourceLabel`（上限 `40` 字）拉起远程包预览，或省略打开链接导入框）、`"PluginSettings"`（必传 `pluginId`）、`"PluginDebug"`（可选 `pluginId`） |
| `qingye.plugin.install(spec, bytes?)` | `plugin.manage`（按来源另需 `network` + `domains` 或 `storage`） | 仅限前台交互调用。必须在 `{ url }`（下载超时 `25s`）、`{ dataPath }` 或二进制包 `bytes`（可放 `spec.bytes` 或第二参数，直传 ≤ `32 MiB`、包体上限 `64 MiB`）中精确三选一，可选 `sourceLabel`（上限 `40` 字）。宿主先做格式、配额、签名/降级与防自升级预检，预检失败直接返回 `{ status: "rejected", code, message }`（`code` 取值：`invalid_package` / `signature_mismatch` / `downgrade_forbidden` / `self_upgrade_forbidden` / `quota_exceeded` / `network_blocked` / `unsupported_runtime` / `busy`）；通过后弹出带来源归属提示的原生安装预览，用户确认后返回 `{ status: "installed" \| "cancelled" \| "rejected", pluginId?, name?, version?, isUpgrade?, code?, message? }`（绝不静默安装）。HTML 面板还可监听 `window.qingye.plugin.onChange(fn)` 接收装卸/启停汇总变更 |
| `qingye.source.getSummary()` | `source.manage` | 返回 `{ totalSources, enabledSources, nativeSources, compatSources, pluginSources, groupCount, onlineBooks }` |
| `qingye.source.openRoute(target)` | `source.manage` | 受控打开宿主页面，`target` 仅限 `"BookSource"` \| `"SearchExploreSettings"` \| `"LegadoBackupImport"` \| `"WebParseNotice"` |
| `qingye.source.list()` | `source.read` | 已启用书源 `[{ id, name, group, mediaType, canSearch, canExplore, inDiscover, isPlugin }]`；`canExplore` 表示书源有发现能力（`exploreMenus` / `explore` 可用），`inDiscover` 表示它当前出现在宿主发现页——用户在书源管理里关掉某个书源的「发现」只影响发现页，插件仍可浏览；`id` 是按插件生成的稳定不透明标识，可存进 `kv` 下次直接用。详见 [6.10.2](#6102-借用户书源做发现页sourceread) |
| `qingye.source.exploreMenus(sourceId)` | `source.read` | 该书源的发现菜单 `[{ id, title, group }]` |
| `qingye.source.exploreFilters(sourceId)` | `source.read` | 该书源的平台与筛选项 `[{ title, options, selected, kind: "platform" \| "filter" }]`；没有时为空数组 |
| `qingye.source.setExploreFilter(sourceId, title, option)` | `source.read` | 切换平台或筛选（写入书源变量，与应用发现页共用同一份选择），返回切换后的平台与筛选项；菜单随之变化，需重新调用 `exploreMenus` |
| `qingye.source.explore(sourceId, menuId, page?, { url?, filters? }?)` | `source.read` | 浏览一页发现，返回 `{ items, notice, finished, hasMore, total?, pageCount? }`；`finished` 恒为 `true`，翻页看 `hasMore`。`url` / `filters` 只对本插件自己的内容源生效，用于组合筛选，见 6.10.2 |
| `qingye.source.search(keyword, options?)` | `source.read` | 用已启用书源搜索，`options`: `{ sourceIds?, page?, limit?, timeoutMs? }`，返回 `{ items, notice, finished }`；也接受 `search(sourceId, keyword, page?)` |
| `qingye.source.openBook(target, { chapterIndex?, chapterUrl?, startRead? }?)` | `source.read` | 打开宿主书籍详情页，返回 `boolean`。`target` 为 `items[].id`，或本插件自己内容源里的一本书 `{ contentSourceId?, name, bookUrl, author?, coverUrl?, … }`（字段同 `search` handler 返回的条目，不必先搜索拿 id）。指定了章节就直接从那一章开始读，`startRead: false` 时只停在详情页；没指定章节时 `startRead: true` 接着上次的位置读。`chapterUrl` 是 `toc` 返回的 `url`，优先于从 0 数的 `chapterIndex`；目录里找不到这一章时打开目录让用户自己选。用户正在读书时，这本书开始读后会换掉原来的阅读页，盖在它上面的整页面板随之关闭。Python：`open_book(target, start_read, chapter_index, chapter_url)` |
| `qingye.source.restore()` | 无 | 仅限用户前台交互。用户在书源管理里删掉了本插件提供的书源时，把它补回来，返回补回的个数（都在则为 `0`）。用户也可以在插件设置页点「恢复书源」，重启应用时同样会补回 |
| `qingye.source.openSearch(keyword)` | 无 | 收起插件面板，带关键词打开宿主全网搜索（使用用户已启用的书源，结果不回传给插件），返回 `boolean`。关键词会合并空白，须为 1-100 字符；仅限用户前台交互：HTML 面板须在点击等手势中调用，`contentProcessor` / `readerEvents` 等后台管道调用会被拦截；未启用在线阅读时抛错 |
| `qingye.source.invalidate(sourceId?)` | 无（清单须声明 `contentSource` / `contentSources`） | 本插件内容源的登录、退出、切换机构等状态变了时调用：宿主丢掉这些源缓存的发现菜单与发现结果（发现页的结果缓存最长保留 24 小时），通知发现页与搜索页重新加载，`exploreMenus` 给过的旧菜单 `id` 作废。`sourceId` 与宿主注入 handler 的 `sourceId` 相同（`contentSources` 每项的 `id`，省略时为 `mediaType`），省略则刷新本插件全部内容源；只能刷新本插件自己的源。不要求点击，后台脚本也可调用；同一插件 1 秒内的多次调用合并为一次重新加载。返回 `true`，宿主不支持时为 `false`。见 [6.8](#68-contentsource--contentsources在线内容源) 的「登录态与缓存」 |
| `qingye.ui.toast(message)` | 无 | 显示带插件名前缀的宿主 Toast 提示 |
| `qingye.ui.openPanel(spec)` | 无 | 主动打开包内 HTML 面板：`{ panel, title?, data?, handler?, tabId?, presentation?, navigationStyle?, capsule?, statusBar?, backgroundStyle?, replace? }`。`navigationStyle`、`capsule`、`statusBar`、`backgroundStyle` 与清单 [`homeTabs`](#6101-hometabs首页底栏快捷面板与轻应用收纳) 的同名字段含义相同，沉浸播放页用 `navigationStyle: "custom"` 加 `presentation: "page"`（一律全屏，不进阅读页弹层）；给 `tabId` 则打开清单里声明的那个页签面板，外观按它的清单走，`data` 盖在它的初始数据上。旧版宿主会忽略这些字段。有 `handler` 时宿主先调用它（入参为 `data`），返回对象作为面板初始数据；当前页面接不了面板时（如首页插件页签）以全屏页打开；后台管道（内容源 handler 等非前台交互）里调用时只交给已打开的接收页面，不会推新页。同一插件同一时刻只处理一个打开请求，`handler` 里再调用 `ui.openPanel` 会被忽略 |
| `qingye.ui.postPanelMessage(data)` | 无 | 向当前已打开的本插件 HTML 面板推送消息（由页面 `window.qingye.onMessage` 接收） |
| `qingye.ui.emitSearch(items)` | 无 | 在 `contentSource(s)` 的 `search` 执行期间增量推送一批搜索结果，无需等待全部分页结束 |
| `qingye.ui.verifyWeb(spec)` | `webview.verify`（且 `url` 须通过 `domains`/LAN 校验） | 打开人机验证窗口：`{ url, title?, waitForSelector?, callbackUrlPrefix?, detail?, cookieNames? }`（禁止 `javascript:`/`data:`/`file:`/`vbscript:` 回调前缀），返回验证完成后的页面 HTML 字符串。`waitForSelector`：页面里出现这个元素就自动完成，不用用户再点「完成」。`detail: true` 时改为返回 `{ completed, html, finalUrl?, userAgent, cookies, cookieNamesSeen, error? }`：用户直接关掉窗口不抛错而是 `completed: false`；`userAgent` 是窗口实际用的 UA，Cloudflare 的放行 Cookie 跟它绑定，后续请求请带同一个；`cookies` 只含 `cookieNames` 点名的，`cookieNamesSeen` 是窗口里全部 Cookie 的名字；停在白名单外的页面时 `html` 为空、没有 `finalUrl`。系统不提供 Cookie 的 `Domain` / `Path` / 过期时间。窗口里得到的 Cookie 会导入本插件的 Cookie 库（见 3.5「Cookie 隔离」） |
| `qingye.ui.loginWeb(spec)` | `webview.verify`（`url`、`cookieUrl` 须在白名单内），仅限前台交互 | 打开站点登录窗口，用户登录后点「完成」，返回 `{ completed, cookies, storage, url?, cookieNamesSeen }`：`cookies` 只含 `cookieNames` 点名且有值的 Cookie，`storage` 只含 `storageKeys` 点名的结束页 `localStorage`（没有再找 `sessionStorage`）值（单值上限 8192 字）。详见下文「网页登录取 token」 |
| `qingye.ui.pickFile(spec?)` | `file.import`（使用 `saveTo` 另需 `storage`） | 仅限前台交互调用。弹出系统文件选择器让用户选**一个**文件：`{ accept?: [".json", ".zip"], as?: "bytes" \| "text", saveTo?: "data/...", source?: "file" \| "image" \| "camera" }`。默认返回 `{ name, size, bytes }`；`as: "text"` 按 UTF-8 解码返回 `{ name, size, text }`；读入内存的单文件上限 `10 MiB`。指定 `saveTo` 时文件直接复制到 `data/` 下并返回 `{ name, size, dataPath }`（不回传内容，上限 `64 MiB`），适合大文件或之后用 `qingye.fs` 分段处理。`accept` 也可写图片 MIME（`image/*` 等同 `.png .jpg .jpeg .webp .gif .bmp`，或 `image/png`、`image/jpeg` 等）。`source` 选来源：`"file"` 系统文件选择器、`"image"` 系统图库、`"camera"` 系统相机现拍（照片不进图库）；省略时 `accept` 全是图片则弹“图库 / 拍照 / 文件”让用户挑，否则直接用文件选择器（`as: "text"` 总是文件选择器）。图库 / 拍照得到的 HEIC 等不在 `accept` 内的格式、或超过大小上限的照片，宿主按 EXIF 摆正、必要时缩小后转成 `accept` 允许的格式（JPEG / WebP / PNG），返回的 `name` 扩展名随之改变。`accept` 最多 `32` 项，所选文件扩展名不在其中时报错；用户取消返回 `null`。<br>**一次选多个**：`multiple: true` 返回数组，取消返回 `[]`。读入内存最多 `20` 个、合计 `30 MiB`；`saveTo` 写目录（如 `"data/import/"`），各文件存成 `<目录><序号>-<原文件名>` 并带各自的 `dataPath`，最多 `100` 个、合计 `1 GiB`（`1.1.10` 及更早为 `256 MiB`）；`maxCount` 可再收紧，选择器里就选不了更多。有一个文件不合要求就整批报错并写明是哪个，已复制的会清掉。看 `capabilities.pickFileMultiple`：旧版宿主忽略 `multiple`，仍返回单个对象。<br>**选整个文件夹**：`{ folder: true, saveTo: "data/music/", accept: [".mp3", ".flac"] }`，把里面（含子文件夹，最多 `5` 层）符合 `accept` 的文件都存到 `saveTo` 目录，返回 `{ name, files: [{ name, path, size, dataPath }], skipped: [{ path, reason }], skippedCount, truncated }`，取消返回 `null`。`path` 是相对所选文件夹的路径，按文件夹和文件名排好。最多 `500` 个（`maxCount` 可再收紧）、单个 `64 MiB`、合计 `1 GiB`，超出的不导入，记在 `skipped`（`reason` 为 `size` / `total` / `count`，最多列 `200` 条，总数看 `skippedCount`），请提示用户；`truncated` 表示文件夹太深或东西太多，没有看全。不能和 `multiple` 一起用。先看 `capabilities.pickFolder`：设备不支持选文件夹时为 `false`，请退回 `multiple` |
| `qingye.ui.saveFile(spec, bytes?)` | `file.export`（使用 `dataPath` 另需 `storage`） | 仅限前台交互调用。`spec`：`{ fileName, text?, dataPath?, mimeType? }`。弹出系统保存面板将 `text`、`bytes` 或 `data/...` 文件保存到用户自选目录；保存成功返回 `true`，用户取消返回 `false` |
| `qingye.ui.share(spec, bytes?)` | `file.export`（使用 `dataPath` 另需 `storage`） | 仅限前台交互调用。拉起系统分享面板分享文本或文件（`{ title?, text?, fileName?, dataPath?, utd? }`） |
| `qingye.ui.copyText(text)` | `clipboard.write` | 将文本写入系统剪贴板（只写不读，上限 `1 MiB` 字符） |
| `qingye.ui.readText(options?)` | `clipboard.read` | 仅限前台交互调用。宿主弹出带插件名与用途说明（`options.reason`，上限 `40` 字）的确认框并内嵌鸿蒙系统安全控件 `PasteButton`；仅当用户主动点击「粘贴并授权」后一次性读取纯文本（上限 `1 MiB` 字符），用户取消返回 `null`（不申请系统受限后台读剪贴板权限） |
| `qingye.ui.openUrl(url, options?)` | `ui.openUrl` | 仅限前台交互调用。仅允许 `http://` / `https://`（不含内嵌凭据、最长 `2048` 字符，**无需**配置 `domains` 白名单，不支持 `weixin://` 等自定义 Scheme）；可选 `options: { title?: string }`（上限 `60` 字，作为确认弹窗来源说明）；宿主弹窗明示目标域名并经用户确认后交由系统浏览器打开，确认并拉起返回 `true`，用户取消返回 `false` |
| `qingye.ui.tabs.getBottomBar()` | `ui.tabs` | 只读查询首页底栏状态：`{ locked: [{ id, title }], maxItems: 3, items: [{ id, title, pluginId?, pluginName?, visible, mounted }], available: [...] }`（只读，不提供任何底栏修改 API） |
| `qingye.ui.tabs.isMounted(tabId?)` | `ui.tabs` | 查询本插件指定 `homeTabs[].id`（省略则检查本插件任一页签）当前是否已添加到首页底栏且可见 |
| `qingye.ui.tabs.openSettings()` | `ui.tabs` | 仅限前台交互调用。收起当前插件弹层并跳转到宿主「外观 › 底栏设置」页，引导用户亲自固定、排序或隐藏底栏项；HTML 面板还可监听 `window.qingye.ui.tabs.onBottomBarChange(fn)` 实时同步底栏变化 |
| `qingye.log.info / warn / error(...args)` | 无 | 写入插件调试台日志（单插件保留最近 200 条、单条上限 2000 字，自动脱敏 `bearer`/`token=`/`password=`/`apikey=`/`secret=`） |
| `qingye.rawCall(method, meta?, bytes?)` | 视方法而定 | 底层宿主调用接口（Python 为 `qingye.raw_call`） |

提前处理后面的章节（`masked`，能力标记 `capabilities.chapterTextMasked`）：

- `reader.peekChapters([下一章], { masked: true })` 给出的 `text` 与 `markerOffsets`，和翻到那一章时 `contentProcessor` 收到的一字不差：图片、书源的段评气泡和热评卡同样是 `\uE000QYM_<n>_\uE001` 占位符。可以据此提前算好整章结果存起来，轮到 `contentProcessor` 时按 `text` 的哈希取出直接返回，第一次显示就是成品，不用 `deferred` 补全后再重排。
- `getChapterText` 加 `masked` 只返回文字，位置信息用 `peekChapters` 取。返回给宿主的结果里占位符要原样保留，规则同 [6.3](#63-contentprocessor章节正文后处理器)。
- 两种情况会对不上，请始终用哈希核对，不符就照常处理：还有别的插件的 `contentProcessor` 排在前面改了正文；读者在这之间改了替换净化规则。
- 仍然只给本机已有的正文；下一章还没缓存时为 `null`，稍后（如 `chapterChange` 之后）再取。

书架与阅读统计的几点说明：

- **`coverUrl`** 是宿主给的地址，只有本插件的面板能加载：直接写进 `<img src>` 或 CSS 背景，封面域名不用写进 `domains`，读者自己设的封面也能显示。`fetch` 取不到，后台脚本里也没有用。没有封面为空串；图片取不到时返回 404，请用 `onerror` 换成占位图。换过封面后地址会变，不要长期存着。书多时给图片加 `loading="lazy"`。
- **`workId`** 是作品标识，换书源、换设备都不变，适合当插件存数据的键。网络书按类型、书名、作者认，本地书按文件内容认；认不出（多半是缺作者）为空串，这时退回用 `bookUrl`。换源前后书名或作者写法不同，标识会变，用 `bookSourceChange` 接上。
- **书的几个时间**（毫秒时间戳，能力标记 `capabilities.bookshelfTimeline`）：不知道或还没有时都是 `0`，请显示成「未知」，不要当成 1970 年。
  - `addedAt`：加入书架的时间，本地书是导入时间。`startedAt`：第一次留下阅读进度的时间，打开看一眼就关的不算。`finishedAt`：第一次读到最后一章**末尾**的时间，之后不再变。
  - `latestChapterUpdatedAt`：应用检查更新时发现新章节的时间，不是网站的更新时间；本地书恒为 `0`。
  - 从有这个能力的版本起才开始记，不回填：旧书的 `addedAt`、`finishedAt` 多半是 `0`（本地书的导入时间以前就记着，能给出来），`startedAt` 从阅读统计里找得到就给。已经读完的旧书 `finishedAt` 为 `0` 而 `reachedLastChapter` 为 `true`，可以据此显示「读完时间未知」。
  - 只记在本机，换书源、恢复应用备份时保留，不随云同步：从别的设备同步来的书没有这几个时间。移出书架再加入，重新算。
- **阅读统计**与应用里的「阅读统计」是同一份数据：所有设备合计，听书也算，私密书籍既不列出也不计入总数。换源前读的时长记在旧地址上（`onShelf` 为 `false`），要合成一部作品请按书名和作者归并。`untimedMs` 是导入的、旧版本留下的记录，只知道哪天读的，不在 `hours` 和会话里。

**常见受控交互写法示例**（HTML 面板内均须在按钮点击回调中调用）：

```js
// 1) 安全粘贴剪贴板 / 外链浏览器跳转
pasteBtn.onclick = async () => {
  const text = await window.qingye.ui.readText({ reason: '导入订阅链接' });
  if (text) inputEl.value = text.trim();
};
docBtn.onclick = () => {
  window.qingye.ui.openUrl('https://docs.example.com/guide', { title: '查看使用说明' });
};

// 2) 插件市场类面板：监听已装列表并拉起原生安装预览
const offPlugins = window.qingye.plugin.onChange((summary) => renderInstalled(summary.plugins));
installBtn.onclick = async () => {
  const res = await window.qingye.plugin.install({
    url: 'https://repo.example.com/plugins/demo-1.2.0.qyplugin',
    sourceLabel: '社区插件库'
  });
  if (res.status === 'rejected') window.qingye.ui.toast(res.message || res.code);
};

// 3) 引导用户将本插件页签固定到首页底栏（只读检测 + 跳系统底栏设置）
const syncPinBanner = async () => {
  pinBanner.hidden = await window.qingye.ui.tabs.isMounted('my_tab');
};
const offTabs = window.qingye.ui.tabs.onBottomBarChange(() => syncPinBanner());
pinBtn.onclick = () => window.qingye.ui.tabs.openSettings();
```

### 后台音频托管（`qingye.audio`）

万象轻页在宿主进程层原生托管两类互不冲突的后台音频能力，彻底解决 WebView 面板关闭或锁屏后断音的问题：

- **`audio.ambient`（听书 / 朗读背景音与白噪音伴音）**：
  - 由宿主 `PluginAmbientAudioService` 托管，最多同时叠加 **4** 条 `AVPlayer` 循环音轨，在 `SHARE_MODE` 混音模式下与宿主听书、TTS 朗读、听视频及插件播客**自然叠音不抢焦点**。
  - 独立持有 `BackgroundPermit`（退后台/锁屏保活）；无主播放时自动注册兜底 `AVSession`，一旦听书/朗读/播客启动则通过 `beforePrimaryStart` 钩子平滑让出唯一 `AVSession` 而不中断自身声音，主播放停止后再自动收回兜底会话。
  - 伴音开启期间，宿主原生听书/朗读播放面板（`ReaderTtsPlayerPanel`）底部会自动显示紧凑的**伴音快捷控制条**（暂停/恢复与一键关闭），无需切回插件页面即可调控。
  - 开启 `followPrimary: true` 后，伴音会自动跟随听书 / 朗读 / 播客的暂停与恢复同步启停；同时响应系统来电/微信语音打断与耳机拔出自动暂停。
- **`audio.playback`（主音频 / 播客队列托管）**：
  - 由宿主 `PluginAudioSession` 复用进程级 `RemoteAudioPlayback` 托管，支持最多 **200** 条带地址的曲目（懒解析曲目合计最多 **5000** 条，见下）、倍速（`0.5–3.0`）、定时关闭（`0–480` 分钟）、打断恢复与耳机拔出暂停。
  - **加载失败自动跳集**（`autoNext` 为 `true` 时，默认开启）：某一集在出声前加载失败（`dataPath`/`assetPath` 文件不存在或损坏、`url` 打不开）时，宿主会先推送一次 `state: 'error'`（`index` 为失败那一集、`error` 为原因），再按切集方向自动跳到相邻一集（下一集/自动连播/`jumpTo`/`play` 向后跳，上一集向前跳）。本地文件失败不限次数；`url` 连续失败最多自动跳 **3** 集（多半是断网），之后停在出错的一集，用户手动切集或成功出声后重新计数。已在播放中途出错、对出错一集调用 `resume()` 重试、队列首尾没有可跳的集，都会停在 `error` 状态不跳。`autoNext: false` 时不自动跳集。
  - 起播时自动停止当前听书 / 朗读 / 听视频（保持伴音继续混音），接入系统锁屏/通知栏 `AVSession`（支持快进/快退 `±15s`、切集、封面展示）、首页底部悬浮播控条与原生播放详情面板，且**不会污染书架阅读时长与书架书籍统计**。
  - 若 `play()` 传入了 `panel` 或 `tabId`，原生播放面板底部会自动呈现**「回插件」**快捷按钮，点击即可回到播客插件页面。
- **生命周期与归属隔离**：
  - `ambient` 与 `player` 各自维护单一当前归属插件（`ownerPluginId`）；非归属插件调用 `pause`/`resume`/`stop` 等操作会被安全忽略并返回 `isOwner: false`。
  - 当插件在「插件管理」中被**停用或卸载**时，宿主自动监听 `PluginRegistry` 并停止归属该插件的全部伴音与主音频。

#### 统一音源对象 `source` 与封面规则

每条音轨/曲目必须在以下三项中**精确指定一项**（可嵌套在 `source: { ... }` 中，也可直接平铺在入参顶层）：

| 来源字段 | 额外权限要求 | 校验与说明 |
| --- | --- | --- |
| `assetPath` | 无（仅需对应 `audio.*`） | 插件包内 `assets/...` 相对路径，允许扩展名：`mp3`、`wav`、`ogg`、`m4a`、`aac`、`flac`、`opus`、`amr`、`webm` |
| `dataPath` | `storage` | 插件私有 `data/...` 相对路径（适合离线合成 WAV 或已缓存的本地播客单集），同上扩展名校验 |
| `url`（可选 `headers`） | `network` + `domains`（内网另需 `network.lan`） | `http://` / `https://` 远程音频流；走域名白名单、私网字面量与异步 DNS 重绑定校验，最多保留 8 个安全请求头（自动过滤 `Host`/`Proxy-*`/`Sec-*` 等危险头） |

**懒解析曲目（`lazySource`，仅 `audio.player`）**：几百上千集的专辑、逐集授权的付费内容不必起播前取好所有地址。曲目只给标题等信息，加上 `lazySource: { handler, payload? }`（`payload` 是对象，转成 JSON 最多 `2048` 个字符），宿主播到这一集时才调用后台脚本里的 `handler` 要地址，原生播放页照样显示整张专辑的集数与选集：

```js
// 面板或后台：988 集一次交给宿主
await qingye.audio.player.play({
  showTitle: album.title, index: 2,
  tracks: album.tracks.map((t) => ({ id: t.id, title: t.title, durationMs: t.durationMs,
    lazySource: { handler: 'resolveTrack', payload: { trackId: t.id } } }))
});

// 后台脚本
async function resolveTrack({ trackId, index, title, payload, reason, positionMs }) {
  const info = await fetchPlayInfo(payload.trackId);
  if (info.needLogin) return { error: { code: 'login_required', message: '请先登录', skip: false } };
  if (info.needPay) return { error: { code: 'paid', message: '这一集需要购买' } };
  return { url: info.url, headers: { Referer: 'https://www.example.com/' }, expiresAt: info.expiresAt };
}
```

- `reason`：`play` / `next` / `previous` / `jump` / `auto`（上一集播完）/ `retry`（出错后重试）/ `expired`（之前给的地址失效）。宿主**不提前取**下一集，按次计费的接口不会被多调。
- 返回 `{ url \| assetPath \| dataPath, headers?, expiresAt?, durationMs? }`，校验与直接给地址时相同。没给 `expiresAt` 的地址一直用到打不开为止，打不开时自动重新要一次。
- 返回 `{ error }` 时显示 `message`，`code` 原样放进状态的 `errorCode`；默认按加载失败自动跳集，`skip: false` 停在这一集，用户点播放会重新要。
- 单次限时 30 秒；期间上一集停声、状态为 `loading`，用户切集、暂停或停止后这次结果作废。
- `runtime: "html"` 没有后台脚本，不能用；可给曲目带 `url`，失效时在面板里调 `updateTrackSource(index, { url })`。

`audio.player` 单集还支持可选封面字段（三选一）：`coverAssetPath`（`assets/...`）、`coverDataPath`（`data/...`，需 `storage`）或 `coverUrl`（可配 `coverHeaders`，需 `network` + `domains` + DNS 校验）；本地封面支持 `png`/`jpg`/`jpeg`/`webp`/`gif`/`svg`（建议 `png`/`jpg` 以便系统锁屏卡片最佳解码）。

#### 朗读一段文字（`qingye.speech`）

需 `speech` 权限。点词发音、只听划线这一句用它，不必自带语音服务，也不要依赖网页的 `speechSynthesis`（真机上可能没有声音）。

```js
// 面板：念完才返回
try {
  const { status } = await qingye.speech.speak('serendipity', { lang: 'en-US', rate: 0.85 });   // finished / stopped
} catch (e) {
  if (e.code === 'UNAVAILABLE') hideSpeakerButton();   // 没有这种语言的音色
}
```

| API | 参数与说明 |
| --- | --- |
| `speak(text, { lang?, rate?, pitch?, voiceId? }?)` | 念一段文字，最多 `4000` 字，也可只传一个对象。`rate` 为 `0.5–3`、`pitch` 为 `0.5–2`（只对系统音色有效），默认都是 1。Python 还可以写 `speak(text, lang, rate, pitch, voice_id)` |
| `stop()` | 停下自己的那条；没有在念时返回 `false` |
| `getState()` | `{ speaking, id }`，只反映本插件的那条；面板另有同步的 `speech.speaking` |
| `getVoices()` | 现在能用的音色 `[{ id, name, lang, gender, source, current }]`。`source`：`system` / `local`（离线音色）/ `custom`（用户自己加的）/ `own`（本插件的）；`current` 是用户在朗读设置里选着的 |
| `onStateChange(listener)` | **仅 HTML 面板**：`{ id, state, code, message }`，`state` 为 `started` / `finished` / `stopped` / `failed` |

- **用哪个音色**：给了 `voiceId` 就用它。没给时用用户选着的音色；它的语言与 `lang` 对不上，就换成这种语言的系统音色，没有则失败，`code` 为 `UNAVAILABLE`。用户加的在线音色按中文算。
- **只在用户操作时能念**：后台管道（`readerEvents`、`contentProcessor` 等）里调用会被拦下；面板里须在点击中调用，否则 `code` 为 `GESTURE_REQUIRED`。上一条正在念，或刚自己念完两秒之内，可以直接接着念下一条，逐句朗读不用一直点。
- 同一时间只念一条，新的打断旧的（旧的以 `stopped` 结束）；开始朗读或听书时也会停。正在朗读、听书时先让它暂停，念完再接着放。
- 面板关掉就停。后台脚本里 `speak` 选好音色就返回 `{ id, voiceId }`，不等念完。
- 用户选着在线音色时，文字会发给那个音色的服务，也计入它的用量。

#### `qingye.audio.ambient` 接口（需 `audio.ambient` 权限）

| API | 参数与说明 |
| --- | --- |
| `play(spec)` | 启动或更新一条伴音轨：`{ id, title?, source \| assetPath \| dataPath \| url, headers?, volume?, loop? }`（`volume` 默认 `0.6`，`loop` 默认 `true`，最多 4 轨同时活跃；同 `id` 同音源会无缝更新音量与循环设置） |
| `setVolume(id, volume)` | 调节指定轨道音量（`0.0–1.0`） |
| `setMasterVolume(volume)` | 调节伴音总音量（`0.0–1.0`，与单轨音量相乘生效） |
| `pause()` / `resume()` | 暂停或恢复全部伴音轨 |
| `stop(id?)` | 传入 `id` 仅停止单轨；省略 `id` 停止全部伴音并释放后台保活许可 |
| `setFollowPrimary(enabled)` | 开启/关闭「跟随听书 / 朗读 / 播客同步暂停与恢复」 |
| `setTimer(minutes)` | 设置独立定时关闭（`0` 取消定时，上限 `480` 分钟） |
| `getState()` | 返回当前 `QingyeAmbientAudioState` 快照 |
| `onStateChange(listener)` | **仅 HTML 面板**（`window.qingye.audio.ambient.onStateChange`）：实时接收宿主推送的状态变更（如用户在听书面板点击暂停伴音或定时倒计时更新），返回取消订阅函数 |

**状态快照 `QingyeAmbientAudioState`**：
```json
{
  "active": true,
  "paused": false,
  "isOwner": true,
  "ownerPluginId": "io.qingye.sample.readingbgm",
  "ownerPluginName": "听书朗读背景音",
  "masterVolume": 0.45,
  "followPrimary": true,
  "timerMinutes": 30,
  "timerRemainingSeconds": 1785,
  "tracks": [
    { "id": "rain", "title": "夜雨", "volume": 0.55, "loop": true, "state": "playing" }
  ]
}
```

#### `qingye.audio.player` 接口（需 `audio.playback` 权限）

| API | 参数与说明 |
| --- | --- |
| `play(spec)` | 启动单曲或播客队列：`{ tracks \| track, index?, positionMs?, speed?, autoNext?, showTitle?, panel?, tabId? }`（单集字段：`id?, title, artist?, album?, description?, durationMs?, assetPath \| dataPath \| url, headers?, coverAssetPath \| coverDataPath \| coverUrl, coverHeaders?, expiresAt?, lazySource?`） |
| `pause()` / `resume()` / `toggle()` / `stop()` | 暂停、恢复、切换播放态、停止播放并释放锁屏与悬浮条 |
| `seek(positionMs)` / `seekBy(deltaMs)` | 精准跳转到毫秒位置，或相对快进/快退（如 `seekBy(15000)` / `seekBy(-15000)`） |
| `next()` / `previous()` / `jumpTo(index, positionMs?)` | 切下一集、上一集或跳转到队列指定索引（可选指定起播进度） |
| `setQueue(tracks, index?)` | 不断音更新播放队列（未传 `index` 时按当前曲目 `id` 自动保持索引对齐） |
| `setSpeed(speed)` | 设置倍速（宿主自动钳位至 `0.5–3.0`） |
| `setTimer(minutes, { fadeOutSeconds? }?)` | 设置定时关闭（`0–480` 分钟）；`fadeOutSeconds` 为停止前逐渐降低音量的秒数，不超过定时长度，用户在播放页延长定时后音量随之恢复（Python：`set_timer(minutes, fade_out_seconds)`） |
| `setVolume(volume)` | 主音频自己的音量（`0.0–1.0`，与系统音量相乘），切集后保持，停止后还原 |
| `updateTrackSource(index, { url \| assetPath \| dataPath, headers?, expiresAt?, durationMs? })` | 换掉队列里某一集的地址；正停在这一集的错误上时从原位置接着播，正在播的不受影响 |
| `getState()` | 返回当前 `QingyeAudioPlayerState` 快照（含实时归一化瞬时电平 `level: 0..1`） |
| `setLevelSampling(opts)` | 开启/关闭或调整 `AVPlayer` 包络电平采样：`{ enabled: boolean, intervalMs?: 60..1000 }`（默认 `100ms`；仅当前归属插件开启期间按需订阅，关闭面板或停止播放自动归零并释放） |
| `onStateChange(listener)` | **仅 HTML 面板**（`window.qingye.audio.player.onStateChange`）：实时接收播放状态、进度（约 1 秒节流推送）、切集与错误信息，返回取消订阅函数 |
| `onLevel(listener, opts?)` | **仅 HTML 面板**（`window.qingye.audio.player.onLevel`）：订阅系统 `AVPlayer` 振幅包络电平帧 `{ level, peak, samples, timestamp }`（`opts.intervalMs` 钳位 `60–1000ms`），内部自动引用计数调用 `setLevelSampling`，全部取消订阅或面板关闭后自动停采。*注：受 HarmonyOS `AVPlayer` 系统能力限制，仅提供实时包络电平与窗口采样点，不导出原始解码 PCM 或多频段 FFT* |

**状态快照 `QingyeAudioPlayerState`**：
```json
{
  "active": true,
  "isOwner": true,
  "ownerPluginId": "io.qingye.sample.podcast",
  "ownerPluginName": "轻页播客收音机",
  "state": "playing",
  "index": 0,
  "trackCount": 12,
  "currentTrack": {
    "id": "ep-01",
    "title": "第 1 期：声音里的书房",
    "artist": "轻页电台",
    "album": "轻页夜读电台",
    "description": "本期聊聊有声阅读与播客...",
    "durationMs": 1820000
  },
  "positionMs": 42500,
  "durationMs": 1820000,
  "speed": 1.25,
  "autoNext": true,
  "timerMinutes": 0,
  "timerRemainingSeconds": 0,
  "timerFadeOutSeconds": 0,
  "volume": 1,
  "level": 0.42,
  "error": "",
  "errorCode": ""
}
```

#### 播客与听书背景音典型写法示例

```js
// 示例 A：在播客 HTML 面板中启动节目队列，并绑定原生面板「回插件」入口
await window.qingye.audio.player.play({
  showTitle: '轻页夜读电台',
  panel: 'assets/index.html',
  tabId: 'podcast_tab',
  index: 0,
  positionMs: savedPositionMs,
  speed: 1.25,
  autoNext: true,
  tracks: episodes.map((ep) => ({
    id: ep.id,
    title: ep.title,
    artist: ep.author,
    album: feed.title,
    description: ep.shownotes,
    durationMs: ep.durationMs,
    url: ep.audioUrl,          // 或本地 dataPath / assetPath
    coverUrl: ep.coverUrl      // 或本地 coverAssetPath / coverDataPath
  }))
});

// 示例 B：在听书/朗读背景音插件中开启柔和双轨伴音并联动主播放
await window.qingye.audio.ambient.setFollowPrimary(true);
await window.qingye.audio.ambient.setMasterVolume(0.45);
await window.qingye.audio.ambient.play({
  id: 'rain',
  title: '细雨',
  dataPath: 'data/sounds/rain.wav',
  volume: 0.55,
  loop: true
});
await window.qingye.audio.ambient.play({
  id: 'fire',
  title: '壁炉',
  dataPath: 'data/sounds/fire.wav',
  volume: 0.4,
  loop: true
});
```

> [!TIP]
> 编写**播客插件**时，如果只对接固定的播客平台/自建 RSS 域名，请尽量在 `manifest.json` 的 `domains` 中填精确域名（如 `["feeds.example.com", "cdn.example.com"]`），这样**不会**触发《在线内容扩展使用须知》；通用 RSS 订阅器如需访问任意用户输入的地址，则声明 `"domains": ["*"]`。编写**听书/朗读背景音插件**时，优先将轻量化音频放入 `assets/` 或离线生成至 `data/`，无需 `network` 权限即可纯离线零门槛安装使用。

### 宿主视频播放托管（`qingye.video.player`）

声明 `video.playback` 权限后，插件可直接拉起宿主原生全屏视频播放器（复用 `VideoPlayer` 与硬件加速 `AVPlayer`），支持最多 **200** 条视频队列、防盗链请求头（最多 12 个安全头）、CENC（AES-128-CTR）解密、外挂 `.srt` / `.vtt` 字幕轨切换、临时直链过期刷新以及退出全屏时的后台伴音无缝交接（`keepAlive: true`）。

- **视频源与权限**：每条视频在 `assetPath`（`assets/...`，支持 `.mp4`/`.m4v`/`.mkv`/`.webm`/`.mov`/`.ts`/`.m3u8`）、`dataPath`（`data/...`，另需 `storage`）与 `url`（`http(s)://`，另需 `network` + `domains` + DNS 防护）中精确三选一；每条视频最多携带 **8** 条外挂字幕（`.srt` / `.vtt`），远程字幕同样走 `domains` / SSRF 校验并由宿主下载缓存（单字幕上限 `4 MiB`、超时 `15s`）。
- **单归属与交互门禁**：`video.player.play()` 必须在用户前台交互（HTML 面板点击手势）中调用；`presentation` 入参固定为 `"fullscreen"`，若启用 `keepAlive: true`，退出全屏后宿主自动将音频轨移交给后台音频会话并将运行态 `state.presentation` 切换为 `"background_audio"`。插件停用或卸载时宿主自动停止并关闭归属该插件的视频播放会话。

| API | 参数与说明 |
| --- | --- |
| `play(spec)` | 启动视频或队列并拉起全屏播放页：`{ tracks \| track, index?, positionMs?, autoNext?, loop?, speed?, startMuted?, keepAlive?, presentation?, showTitle?, panel?, tabId? }`（也可直接平铺单条曲目字段）；单条曲目支持 `{ id?, title, artist?, album?, description?, durationMs?, assetPath \| dataPath \| url, headers?, coverAssetPath \| coverDataPath \| coverUrl, coverHeaders?, drm?: { algorithm: "cenc", keyHex }, expiresAt?, subtitles?: [{ lang, label?, assetPath \| dataPath \| url, headers? }] }`（`expiresAt` 支持毫秒或秒级时间戳；字幕只认 `.srt` / `.vtt`，每条曲目最多 `8` 条，`lang` 不能重复，多出的和重复的会被忽略） |
| `pause()` / `resume()` / `toggle()` / `stop()` | 暂停、恢复、切换、停止视频播放 |
| `seek(positionMs)` / `seekBy(deltaMs)` | 精准跳转或相对快进/快退 |
| `next()` / `previous()` / `jumpTo(index, positionMs?)` | 切下一集、上一集或跳转到指定索引 |
| `setQueue(tracks, index?)` | 不断播更新视频队列 |
| `setSpeed(speed)` / `setMuted(muted)` | 调节倍速（钳位至 **`0.75–3.0`**；系统 `Video` 组件路径会吸附到 `0.75 / 1 / 1.25 / 1.75 / 2`，`AVPlayer` 路径支持最高 `3.0`）与静音状态 |
| `setSubtitles(lang)` | 切换指定语言码的外挂字幕轨，传空串 `""` 关闭字幕 |
| `updateTrackSource(index, spec)` | 热更新指定索引的临时直链、请求头与 `expiresAt`（毫秒或秒；适合纯 HTML 面板在收到 `state.expiring === true` 或鉴权过期后主动换链） |
| `getState()` / `onStateChange(fn)` | 查询或订阅 `QingyeVideoPlayerState`（含 `active`、`isOwner`、`ownerPluginId`、`ownerPluginName`、`index`、`trackCount`、`currentTrack`、`state`、`positionMs`、`durationMs`、`bufferedMs`、`speed`、`muted`、`presentation`、`subtitleLang`、`expiring`、`error`、`errorCode`） |

**视频播放与 HTML 面板续链示例**：

```js
const offVideo = window.qingye.video.player.onStateChange(async (state) => {
  if (state.isOwner && state.expiring) {
    const fresh = await fetchFreshVideoUrl(state.currentTrack.id);
    await window.qingye.video.player.updateTrackSource(state.index, {
      url: fresh.url,
      headers: fresh.headers,
      expiresAt: fresh.expiresAt
    });
  }
});

playBtn.onclick = () => window.qingye.video.player.play({
  keepAlive: true,
  panel: 'assets/index.html',
  tracks: [{
    id: 'ep-1',
    title: '第 1 集',
    url: 'https://video.example.com/ep1.m3u8',
    headers: { Referer: 'https://video.example.com/' },
    expiresAt: Date.now() + 1800 * 1000,
    subtitles: [{ lang: 'zh', label: '简体中文', url: 'https://video.example.com/ep1.vtt' }]
  }]
});
```

---

## 6. 扩展点契约详解（`contributes`）

一个插件可以在 `contributes` 中同时声明多个扩展点。以下列出全部 **15** 类通用扩展点以及 `sourceManager` 和官方可选功能管理模块（云同步 / 账号 / 朗读 / AI 增强）的精确清单格式、入参、返回值与超时预算。

### 6.1 `translation`（翻译引擎）

接入宿主翻译通道与阅读页选区「插件翻译」。

```json
"translation": {
  "id": "my_translator",
  "name": "示例在线翻译",
  "handler": "translateText",
  "languagePairs": [
    { "from": "en", "to": "zh", "label": "英 → 汉" },
    { "from": "*", "to": "zh", "label": "自动 → 汉" }
  ]
}
```

- **语言匹配规则**：`from`/`to` 支持 `"*"` 或 `"auto"` 通配；非中文语种按主语种码匹配（如 `en-US` 匹配 `en`），中文带区域码（如 `zh-TW`、`zh-CN`）则精确匹配。
- **入参**（CPU `5s` / 墙钟 `45s`）：
  ```json
  { "text": "Hello", "lines": ["Hello"], "sourceLanguage": "en", "targetLanguage": "zh", "sourceLang": "en", "targetLang": "zh" }
  ```
- **返回值**（任选一种格式）：直接返回译文 `string`，或 `{ "text": "..." }` / `{ "translatedText": "..." }` / `{ "lines": ["..."] }`。

### 6.2 `readerActions`（阅读器划词 / 菜单动作）

在阅读页长按选字菜单（`placement: "selection"`）或「更多操作」菜单（`placement: "menu"`）中新增按钮。

```json
"readerActions": [
  {
    "id": "lookup_word",
    "title": "词典释义",
    "placement": "selection",
    "bookTypes": ["text", "epub"],
    "handler": "lookupSelection",
    "panel": "assets/card.html"
  }
]
```

- **权限要求**：`placement: "selection"` 必须声明 `reader.selection`；若需读取书名/作者/章节名，需声明 `bookshelf.read`。
- **字段说明**：`bookTypes` 可选 `["text", "epub", "comic", "pdf"]`（省略表示全部类型）；`handler` 与 `panel` 至少提供其一（`runtime: "html"` 必须提供 `panel`）。
- **入参**（CPU `4s` / 墙钟 `30s`）：
  ```json
  { "actionId": "lookup_word", "bookUrl": "...", "bookName": "...", "author": "...", "chapterIndex": 3, "chapterTitle": "第四章", "selectedText": "ephemeral", "bookType": "epub" }
  ```
- **执行行为**：
  - 仅 `handler`：执行函数，若返回非空字符串则自动以 Toast 展示。
  - 仅 `panel`（或 `runtime: "html"`）：直接打开半模态 HTML 面板，并将上述上下文注入 `window.qingye.initData`。
  - 菜单项的标题、副标题要跟着状态变，声明 `stateHandler`，见下。
  - `handler` + `panel`：先执行 `handler`，若返回对象则作为 `window.qingye.initData` 打开面板；若返回基本类型则合并进上下文并写入 `result` 字段。
- **菜单项随状态变化**：`placement: "menu"` 的动作可以加 `"stateHandler": "menuState"`（需有脚本，`runtime: "html"` 不行）。每次打开「更多操作」时宿主调用它，入参同上（没有 `selectedText`）另加 `refresh`；菜单先按上次的结果显示，不等插件，返回后有变化再更新。
  - 返回 `{ title?, subtitle?, visible?, enabled?, refresh? }`：省略 `title` 用清单里的标题；`subtitle` 是标题下的小字（最多两行）；`visible: false` 不列出这一项；`enabled: false` 置灰不可点。返回 `null` 沿用上次的。
  - 状态要联网取时分两步：第一次入参 `refresh` 为 `false`，立即返回本机记着的状态并带上 `refresh: true`；宿主显示后再调用一次，这次入参 `refresh` 为 `true`，可以联网，返回最新的状态。墙钟分别是 `5s` 和 `15s`，CPU `1s`。
  - 抛错或超时沿用上次的显示，并记入插件日志。能力标记 `capabilities.readerActionState`；旧宿主忽略这个字段，一直显示清单里的标题。
  ```js
  export async function menuState({ bookUrl, refresh }) {
    if (refresh) await syncFavorite(bookUrl);
    const saved = qingye.kv.get(`fav:${bookUrl}`);
    return { title: saved?.on ? '移出官网书架' : '加入官网书架', subtitle: saved?.note || '', refresh: !refresh };
  }
  ```

### 6.3 `contentProcessor`（章节正文后处理器）

在阅读排版前对章节文本进行清洗、排版或格式规整（**单对象**，多个插件按 `order` 升序串联执行，默认 `100`）。

```json
"contentProcessor": {
  "id": "pangu_spacing",
  "title": "中西文间距优化",
  "order": 120,
  "handler": "polishTypography"
}
```

- **必需权限**：`reader.content`（如需书名/作者/书籍地址另需 `bookshelf.read`）。
- **入参**（CPU `4s` / 墙钟 `10s`）：
  ```json
  { "text": "本章正文...", "content": "本章正文...", "bookUrl": "...", "bookName": "...", "author": "...", "chapterIndex": 0, "chapterTitle": "...", "chapterCount": 120, "prevChapterTitle": "", "nextChapterTitle": "...", "markerOffsets": [] }
  ```
  `chapterIndex` / `chapterTitle` 是**正在处理的这一章**，宿主会提前处理相邻章节，它不一定是读者眼前的章节；需要章节信息时请用入参，不要用 `qingye.reader.getBookContext()`（那是当前阅读章节）。
- **返回值**：直接返回处理后的 `string`，或 `{ "content": "..." }` / `{ "text": "..." }`。
- **需要联网时不要让正文等网络**：返回 `{ text, deferred: { handler, payload? } }`，宿主立即显示 `text`，再在后台调用 `handler`。`handler` 把拿到的数据写进插件自己的存储，完成后宿主重新处理这一章，并按读到的文字就地重排，不跳页。
  ```js
  export async function process({ text, chapterIndex, bookUrl }) {
    const key = `notes:${bookUrl}:${chapterIndex}`;
    const notes = qingye.kv.get(key);
    if (!notes) return { text, deferred: { handler: 'fetchNotes', payload: { key } } };
    return mergeNotes(text, notes);
  }
  export async function fetchNotes({ key, chapterIndex }) {
    const res = qingye.http.get(`https://api.example.com/notes?chapter=${chapterIndex}`);
    const notes = JSON.parse(res.text);
    qingye.kv.set(key, notes, { ttlMs: 86400000 });
    return notes.length > 0; // 返回 false：没有新内容，不重排
  }
  ```
  - `handler` 的入参是 `payload` 加上宿主填写的 `bookUrl`、`bookName`、`author`、`chapterIndex`、`chapterTitle`、`chapterCount`、`prevChapterTitle`、`nextChapterTitle`（权限规则与处理器相同），CPU `4s` / 墙钟 `45s`，按后台调用处理（不能弹窗）。
  - **一轮做不完就分轮续跑**（长章翻译、分级改写）：`handler` 返回 `{ done: false }`，宿主隔开其他任务后自动再调，直到返回别的值。完整写法：
    ```js
    export async function translate({ key, from = 0, round }) {
      const parts = qingye.kv.get(key, []);
      while (from < TOTAL && qingye.env.run().remainingMs > 12000) {   // 时间不够做完下一段就先停
        parts[from] = translatePart(from);                             // 里面用 qingye.http
        from++;
        qingye.kv.set(key, parts);                                     // 每段都存，半路停下也不白做
      }
      if (from < TOTAL) {
        return { done: false, next: { payload: { key, from } }, rerender: true, progress: { completed: from, total: TOTAL } };
      }
      return { done: true };
    }
    ```
    - `next` 可换 `handler` 和 `payload`，省略则原样再来；`delayMs`（`0–30000`）隔一会儿再跑，适合遇到限流；`rerender: true` 先把已补上的部分显示出来（最多每 `5` 秒重排一次）；`{ done: true, rerender: false }` 表示做完了但不必重排。
    - 一次补全最多 `30` 轮、共 `20` 分钟，到上限按失败处理，已补上的部分照样显示。某一轮抛错时同理：先显示已有的，`15` 秒后再次进入该章从头调用处理器，请从自己存的进度接着做。
    - `qingye.reader.getContentTask(chapterIndex?)` 查这一章补全的状态：`{ phase: "queued" | "running" | "done" | "failed" | "cancelled", round, progress, startedAt, updatedAt, error? }`，没跑过为 `null`。面板想显示进度就隔几秒查一次。
  - **读者走远就停**：换到两章以外、关掉书、改了插件设置，或插件调用 `invalidateContent` 后返回了不同的 `deferred`，旧的补全会被取消：正在进行的网络请求立即断开，之后的请求和 `qingye.sleep` 直接失败，但 `kv` / `fs` 照常可用，请在 `catch` 里存好进度。下次进入该章会重新调用处理器。`qingye.env.run()` 返回 `{ runId, deadlineAt, remainingMs, cancelled }`，任何后台函数里都能用。
  - 重新处理时返回的 `deferred` 会被忽略，不会循环；`handler` 抛错则保留当前正文，`15` 秒后再次进入该章会重试。同一插件最多同时跑 `2` 个补全，其余排队。
  - 翻页、滚动、选中文字、朗读、打开评论面板时不会重排，等停下来再换；相邻章节的预加载同样适用。
  - 用 `(await qingye.env.info()).capabilities?.contentProcessorDeferred` 判断是否支持；旧版宿主会忽略 `deferred`，只显示 `text`。分轮续跑与 `afterReturn` 看 `contentTaskRounds`：旧版宿主会把 `{ done: false }` 当成做完。
- **不影响正文的事放到 `afterReturn`**：画原生划线、写统计、预取下一章这些会拖慢正文，返回 `{ text, afterReturn: { handler, payload? } }`，宿主显示正文之后再调用它（CPU `2s` / 墙钟 `10s`，入参规则同上）。可以和 `deferred` 一起返回，互不占用；做完不重排，失败只记日志。宿主沿用缓存好的正文时不会调用处理器，也就不会有 `afterReturn`。
- **章名画在头图里**：在正文最前面放一张带章名的图时，返回 `{ text, titleInImage: true }`，这一章就不再排原生标题，目录和章名本身不变。图片标记要独占第一行（前面只允许有书源的章评入口）。
  - 宿主会先确认图能显示：本机图片文件或 `data:image/...;base64,` 内联图能解出尺寸才算，网络图不算。图坏了、没有图、关掉插件时，照用户原来的设置显示标题。
  - 每一章分别判断，预先处理的前后章互不影响。能力标记 `capabilities.titleInImage`；旧宿主忽略它，会同时出现两个标题。
- **处理顺序**：用户的替换净化 → 各插件的 `contentProcessor`（插图和段评标记此时是占位符，处理后还原）→ 繁简转换 → 量图片尺寸 → 合并断行、段首缩进和对齐 → 样式（用户的正则字体 → 人名上色 → 插件的 `styleRanges` → 插件的样式规则）。
  - 只想删改文字的不用另外注册净化规则：在 `contentProcessor` 里用自己的正则处理就行，只对本插件生效的书起作用，随插件停用，不会留下副本，也不碰用户自己的规则和开关。
- **局部样式**（权限 `reader.style`，能力标记 `capabilities.styleRules`）：给命中的正文加字重、字号、颜色、底色，或改段落的缩进、对齐，文字本身不变，划线、书签和朗读都不受影响。
  ```js
  qingye.reader.setStyleRules([
    { id: 'system', pattern: '【[^】\\n]+】', weight: 600, color: '#2F6F9F', colorDark: '#8FC1E8' },
    { id: 'letter', pattern: '(?<=^|\\n)[　 ]*(见字如面|此致|敬礼)[^\\n]*', sizeScale: 0.95, indent: 0 },
    { id: 'scene', pattern: '(?<=^|\\n)[　 ]*[*＊◇]{3,}(?=\\n|$)', align: 'center' }
  ]);
  ```
  - 规则的字段（`weight`、`sizeScale`、`indent`、`align`、`color`、`highlight`、`fontId` 至少写一项，没写的跟随读者设置）：

    | 字段 | 说明 |
    | --- | --- |
    | `id` | 必填，本插件内不能重复；字母、数字、`_`、`.`、`-`，最多 `64` 个字符 |
    | `pattern` | 正则，最多 `300` 个字符；不写时这条规则只给 `styleRanges` 用，见下 |
    | `crossParagraph` | 默认 `false`，见下 |
    | `weight` | 字重，`100–900` 的整数 |
    | `sizeScale` | 相对正文字号的倍数，`0.7–1.6` |
    | `indent` | 以命中文字开头的段落，段首缩进几个字，`0–4` 的整数 |
    | `align` | 以命中文字开头的段落，`left` / `center` / `right`；居中、靠右又没写 `indent` 时不缩进。能力标记 `capabilities.styleRuleAlign` |
    | `color` / `colorDark` | 文字颜色，`#RRGGBB`；深色模式没写 `colorDark` 时也用 `color`，不能只写 `colorDark` |
    | `highlight` / `highlightDark` | 底色，写法同上 |
    | `fontId` | 读者用 `reader.pickFont()` 选的字体，见下 |

  - **字体由读者选**（能力标记 `capabilities.styleRuleFont`）：在按钮点击里调用 `pickFont`，宿主弹出已导入的字体，读者选好后返回 `{ fontId, name }`；取消返回 `null`。插件拿不到字体文件、路径，也看不到读者还装了哪些字体。
    ```js
    const picked = await qingye.reader.pickFont({ label: '诗句' });   // label 显示在弹窗标题里，最多 20 字
    if (picked) await qingye.kv.set('verseFont', picked);             // 换书、重启后都能接着用
    ```
    - 选了「跟随正文」时 `fontId` 是空串，原样写进规则就行，等于没写。
    - 标识只在这台设备、这个插件里有效。字体被删掉或标识认不出时，这条规则改用正文字体，颜色、字重等照常，`getStyleRules()` 里这条的 `fontMissing` 为 `true`；字体装回来又会用上。不会因此拒绝整组规则。
  - **按位置套样式**（能力标记 `capabilities.styleRanges`）：正则写不出来的（谁说的话、哪几段是信），在 `contentProcessor` 里算好位置，和正文一起返回：
    ```js
    // 面板或 bookOpen 里设一次：没写 pattern 的规则只在点了名的地方用
    qingye.reader.setStyleRules([
      { id: 'hero', color: '#945723', colorDark: '#D8A878' },
      { id: 'sign', align: 'right' }
    ]);

    export function process({ text }) {
      const at = text.indexOf('此致\n');
      return { text, styleRanges: at < 0 ? [] : [{ id: 'sign', start: at, end: at + 2 }] };
    }
    ```
    - `start`、`end` 是**你返回的那份正文**里的下标（JavaScript 字符串下标，含 `start` 不含 `end`），占位符也占位置。Python 的下标在表情等字符之后会对不上，按 `len(text[:i].encode('utf-16-le')) // 2` 换算。
    - `id` 是 `setStyleRules` 里的规则，写了 `pattern` 的也能点名；规则不存在、被用户关掉或本书停用了插件时不套用，位置留着，设好规则就会用上。
    - 需要同时有 `reader.content` 和 `reader.style`。一章最多 `2000` 处；`id` 或位置不对的那几处跳过，记在插件日志里，正文照常。
    - 可以跨段。`indent`、`align` 对从段首开始点名的段落、以及范围跨过去的后续段落生效；范围从段落中间开始时，那一段只改字的样子。
    - 后面的插件又改了正文、宿主去掉重复章名或合并断行时，位置会跟着挪；附近的文字也被改掉、认不出来的那几处不套用，不会套到别处。
    - 只改位置、不改文字时，调用 `reader.invalidateContent()` 或走 `deferred` 就会重排。
  - 缩进和对齐分别取第一条合适的规则：用户的正则字体先算，然后是 `styleRanges`，最后是插件的正则。只写了 `indent`、`align` 的规则不占文字，别的规则照样能给那段上色。
  - 居中、靠右的段落不做首字装饰；段末挂着段评气泡时，气泡算在那一行里一起对齐。章名的对齐只跟随读者设置。
  - 段评气泡不算正文：段末挂着气泡的那一段，`(?=\n|$)` 照样配得上，气泡也不会被染色。
  - 规则按插件单独保存，每次整组替换，升级后再设一遍不会重复；`{ bookUrl }` 给某一本书单独设一组，那本书就不再用通用的那组，最多记 `100` 本。卸载插件时清掉。
  - 正则是 JavaScript 语法，按 `g` 对着正文配，段与段之间是 `\n`，段首通常带着缩进用的全角空格：
    - `^` 和 `$` 认的是整段文字的开头和结尾，**不是每一段的**。要从段首配起写 `(?<=^|\n)[　 ]*`，不要写 `^`。
    - `.` 不会越过分段，但 `[^】]` 会，请写成 `[^】\n]`。
    - `crossParagraph: true` 时分段对正则就像一个普通字，`.` 也能越过，一处命中最多跨 `12` 段；这时不能再用 `\n` 找段首。
  - 捕获组不起作用，样式加在整处命中上。命中只在正文里算，不碰章名。
  - 同一处文字用户自己的正则字体、智能对话和人名上色先算数，插件的规则只落在没人认领的地方（`styleRanges` 排在插件的正则前面，几处重叠时写在前面的算数）；对话规则开着「显示其他规则」时，落在对话里的命中只换文字颜色和粗细。
  - 匹配太慢的规则会被停用，到应用重启为止，`getStyleRules()` 里标为 `slow`。漫画、PDF 和按文件排版的 EPUB 不套用。
  - 用户可以在插件设置里单独关掉样式，或在「本书插件」里对一本书停用整个插件。段间距目前不能按段设置。
- **读者可以对照处理前的正文**：「本书插件」里能让**当前这一章**先不经过某个插件，关书后恢复，读到的位置不变。
- **用户可以按书关掉**：阅读菜单的「本书插件」能单独关掉某个插件对这本书的正文处理和阅读事件（默认全开），随备份保留。面板、菜单等用户主动点的功能不受影响，插件不需要自己再做按书开关。
- 插件数据在别处变了（例如面板里改了选项），调用 `qingye.reader.invalidateContent({ chapterIndex? })` 让该章重新处理。
- **重要提示**：
  - 宿主会在调用前将章节内的插图与互动标记（`[[LEGADO_EPUB_IMAGE:...]]`、`[[LEGADO_READER_ACTION...]]`）临时替换为私有区占位符 `\uE000QYM_<数字>_\uE001`，调用后再还原。请**不要**用正则清除 `\uE000`–`\uE001` 区间字符。
  - 占位符比原标记短，要给划线算 `startOffset` / `endOffset` 时用入参里的 `markerOffsets`：`[{ maskedStart, maskedEnd, originalStart, originalEnd, type }]`，按先后排列、覆盖每个占位符，区间左闭右开。`masked*` 是在收到的 `text` 里的位置，`original*` 是还原标记之后的位置；`type` 为 `image`（插图）或 `action`（段评气泡、热评卡、书内链接），也可用来判断哪些位置不能动。没有占位符时是空数组，能力标记 `capabilities.contentOffsetMap`。
  - **划线原文可以跨过占位符**：`selectedText` / `prefix` / `suffix` 里直接带着占位符，或把占位符去掉，两种都能定位，宿主比对时会跳过它们。原标记的内容（评论地址等）不提供给插件。
  - 若处理器抛错或超时，宿主跳过这一步、显示处理前的正文，不中断阅读（超时的那次，还没回来的网络请求也一并断开），并在插件日志里记一条。这样的正文**不会被缓存**：`15` 秒后再次进入该章会重新调用处理器。修改插件设置后宿主会自动刷新正文缓存签名。

### 6.4 `interaction`（段落互动气泡与面板）

为阅读器章节段落提供可点击的互动角标（如社区段评、批注数）与专属详情面板。

```json
"interaction": {
  "id": "community_notes",
  "title": "段评互动",
  "fetchHandler": "fetchChapterInteractions",
  "panelHandler": "loadInteractionPanel",
  "panel": "assets/comments.html"
}
```

- **必需权限**：`reader.content`。
- **当前版本不会调用 `fetchHandler`**：字段仍是必填项（清单校验要求），但宿主没有任何流程执行它。正文里已有的 `plugin-interaction://` 互动点击仍会走下面的 `panelHandler` / `panel` 流程。
- **`fetchHandler` 入参**（预留，CPU `3s` / 墙钟 `20s`）：`{ sourceUrl, sourceName, bookId, chapterId }`。
- **`fetchHandler` 返回**：
  ```json
  {
    "actions": [
      { "order": 0, "paragraphId": "p_1", "count": 12, "target": "plugin-interaction://<pluginId>/p_1" }
    ]
  }
  ```
- **在正文里插入气泡**：正文处理器在段落末尾写 `[[LEGADO_READER_ACTION_V3:<encodeURIComponent(JSON)>]]`，JSON 为 `{ "label": "12", "url": "plugin-interaction://<pluginId>/<query>", "title": "段评", "preview"?: "热评原文", "likes"?: "33" }`。`label` 是气泡上的字，`preview` 会画成段落下方的热评卡。
  - **只要热评卡、不要气泡**：加 `"cardOnly": true`（必须带 `preview`，`label` 可以为空）。用 `capabilities.commentCardOnly` 判断；旧宿主会把空 `label` 画成「打开」气泡，请改成单独一段、`label` 与 `title` 都写「热评」的标记。
- **读者选「画线」时**：「设置 › 段评」的段评样式可选气泡、画线、不显示。选画线时不画气泡，改在这个标记前面、同一段的文字下画线，点画线的字和点气泡一样会打开你的面板，标记的写法不用改。`label` 末尾的数字当作评论条数（`99+` 算 100），默认只画每章条数最多的一部分段落，没写数字的都画；写成 `0` 的不画。`title` 和 `label` 里没有「段评」「评论」「热评」「神评」、`label` 末尾又没有数字、也没带 `preview` 的标记不算段评，仍显示成按钮；章节标题上的标记也仍是气泡。
- **段评按来源开关**：装了声明 `interaction` 的插件后，「本书插件」里可以对本书单独关掉这个插件的段评（气泡和画线都没有），或关掉书源自己的，免得两套叠在一起；热评卡片和本章说不受影响。宿主按 `url` 里的 `<pluginId>` 认来源，请写自己的插件 ID。段评样式选「不显示」时都不显示。
- **点击气泡流程**：当 `target` 以 `plugin-interaction://<pluginId>/<query>` 开头时，宿主截取 `<query>` 交给可选的 `panelHandler({ target: query })`（若未声明则直接传 `{ target: query }`），并用返回数据作为 `window.qingye.initData` 打开 `panel`。
- `panelHandler` 的时限是默认的 CPU `3s` / 墙钟 `45s`，面板要等它返回才打开；慢的请求请放到面板里再做。
- **评论交给宿主画（`nativeDetails`）**：不想自己画评论面板时，在 `interaction` 里加 `"nativeDetails": true`，让 `panelHandler` 返回 `{ sheet }`。宿主按读者在「设置 › 段评」里选的打开方式显示：整屏卡片或半屏面板，与书源的段评一样；点开的那段原文、复制、划线、写想法、摘录、从这里听也都由宿主给。用 `capabilities.interactionNativeDetails` 判断。
  ```javascript
  export async function loadInteractionPanel({ target, nativeDetails }) {
    const page = await fetchComments(target, '');
    if (!nativeDetails) return { target, comments: page.items }; // 旧宿主：照旧作为 initData 打开 panel
    return { sheet: {
      total: page.total,
      thoughts: page.items, // { id, author, avatar, time, content, images, likes, replyCount }
      hasMore: !!page.next,
      moreHandler: 'moreComments',
      repliesHandler: 'commentReplies',
      state: { cursor: page.next }
    } };
  }
  export async function moreComments({ target, state, loaded }) {
    const page = await fetchComments(target, state.cursor);
    return { thoughts: page.items, hasMore: !!page.next, state: { cursor: page.next } };
  }
  export async function commentReplies({ target, thoughtId }) {
    return { thoughts: await fetchReplies(target, thoughtId) };
  }
  ```
  - 只有这次能用原生界面时，入参里才有 `nativeDetails: true`，旧宿主不会带。没带时请返回原来的 `initData`，一个包就能兼顾新旧版本。
  - 每条评论的字段、图片地址的限制和 [6.13](#613-readerevents低频阅读生命周期事件) 里「划线想法」的一样：头像和图片只认 `data:` 图片，或清单 `domains` 里的 https 地址（需 `network`）；整屏卡片里每条最多显示 `3` 张图。`thoughts` 必须是数组，没有评论时给空数组。
  - `moreHandler`、`repliesHandler` 的时限是 CPU `2s` / 墙钟 `20s`。抛错时宿主提示读者重试；`hasMore` 为 `true` 却一条都没给，就当作没有了。
  - 界面先打开并显示加载中，再等 `panelHandler` 返回，不用担心点了没反应；抛错时显示原因和重试。
  - 返回的不是 `{ sheet }` 时，照常用返回值打开 `panel`，所以可以只对一部分标记用原生界面。清单里没写 `panel` 的插件，不返回 `{ sheet }` 就打不开。
  - 暂时没有最热、最新这类排序切换，回复一次给全、不分页。
- **弹层外观**：面板在阅读页里是半屏弹层，拖动条那一条由宿主画，颜色自动取面板最上沿的实际底色（没设底色时是 `--qy-page-bg`），面板切换自己的深浅色后也会跟着变，不用再刷成纯白或纯黑去凑。右上角的关闭按钮可以去掉：加 `"navigationStyle": "custom", "capsule": false`，由面板自己画，用 `window.qingye.close()` 关闭；下拉和返回键始终能关。窗口宽于 `600vp` 时换形状：横着的（平板、手机横屏）靠右、占满整个高度、宽 `360–440vp`，往右滑或点空白处关闭；竖着的仍从底部升起，最宽 `720vp`。请按面板自己的宽度排版，不要按屏幕宽度。

### 6.5 `tts`（自定义朗读合成引擎）

向「朗读设置 › 音色管理」注册自定义语音合成音色。

```json
"tts": {
  "id": "my_tts",
  "name": "示例神经网络朗读",
  "outputFormat": "mp3",
  "sampleRate": 24000,
  "concurrentRate": "2/1000",
  "handler": "synthesize",
  "voices": [
    { "id": "female_1", "name": "清亮女声", "lang": "zh-CN" },
    { "id": "male_pcm", "name": "低沉男声", "lang": "zh-CN", "outputFormat": "pcm16le", "sampleRate": 16000 }
  ]
}
```

- **必需权限**：`tts`（联网合成另需 `network` + `domains`）。
- **字段说明**：`outputFormat` 支持 `"pcm16le"` \| `"mp3"` \| `"wav"`；每个音色可单独覆写 `outputFormat`、`sampleRate`（`8000–96000`，默认 `24000`）与 `concurrentRate`。音色的 `id` 最多 `512` 个字符、`name` 最多 `100` 个；另可带 `gender`（`"male"` / `"female"`，多角色朗读据此分配）、`group`、`description`（显示在音色管理里）与 `disabled`。
- **`disabled: true`**：列表里置灰、不可选，选过它的地方保留，恢复后照常使用；停用期间朗读改用系统音色。音色只是暂时不可用时用它，不要从列表里去掉。
- **时限**：默认 CPU `6s` / 墙钟 `45s`，可用 `cpuTimeoutMs`（`1000–30000`）与 `wallTimeoutMs`（`5000–180000`）改。超过一分钟才返回的音色，熄屏时可能因长时间没有声音被系统冻结；失败重试连同第一次总共不超过 `3` 分钟。
- **入参**：`{ voiceId, text, speed }`，朗读书籍时另有 `{ bookUrl, bookName, chapterIndex, chapterTitle, prefetch }`（书名、地址与章名需 `bookshelf.read`，否则为空串）。`chapterIndex` 是**这段文字所在的章**，`prefetch: true` 表示在为下一章提前合成；按章查角色表请用它，不要用 `reader.getBookContext()`。
- **返回值**：直接返回音频二进制（JS `Uint8Array` / Python `bytes`），或返回含元数据与 `__bytes` 的对象：
  ```js
  return { outputFormat: 'pcm16le', sampleRate: 24000, __bytes: pcmUint8Array };
  ```
  > 注：单次返回的音频可覆盖声明的 `outputFormat`（或 `mimeType`）与 `sampleRate`；倍速由宿主播放器无变调实时处理（`speedMode = 'client'`，超过 2 倍速或渲染器不支持时的本地 WSOLA 变速由原生 C++ 后台线程执行）。
- **熄屏稳定与重试保护**：宿主对插件音色内置瞬断重试（最多 `5` 次，权限/域名拦截等不可重试错误立即失败，不空等）；句间等待合成超过 `250ms` 自动向 PCM 输出垫静音（上限 `60s`），避免熄屏时被系统判无声冻结；播放 MP3 等文件格式音色前自动停止垫静音，并在播完后即时清理一次性临时文件。

**运行时列音色（`voicesHandler`）**：音色来自账号、会增减，或按书不同时，在 `tts` 里写 `"voicesHandler": "listVoices"`，`voices` 可以省略（写了就在第一次取到列表之前用）。

```js
function listVoices({ scope, bookUrl, bookName, chapterIndex }) {   // CPU 4s / 墙钟 20s
  return [{ id: 'zh_female_xxx_emo_v2_mars_bigtts', name: '旁白女声', lang: 'zh-CN', gender: 'female', group: '本书角色' }];
}
```

- 返回数组或 `{ voices }`，最多 `500` 个，**每次都要返回完整列表**，它会整个替换上一次的。
- `scope` 为 `"book"` 时是从某本书的阅读页打开音色列表，带书与章；`"global"` 是朗读设置与音色管理，不带。
- 宿主在打开音色列表时调用，同一本书 5 分钟内不重复取；列表存在本机，离线或出错时接着用上一次的。列表变了想马上生效，调用 `qingye.tts.refreshVoices()`（Python：`refresh_voices()`）。
- 旧宿主（`1.1.8` 及更早）要求至少一个 `voices`，且 `id` 超过 48 个字符会被截断。宿主不检查 `minAppVersion`，用到这些请在插件简介里写明需要 `1.1.9` 或更新的版本。

### 6.6 `formatImporters`（本地电子书格式导入器）

扩展「我的 › 书籍导入 › 本地导入」支持的电子书文件格式（单文件大小上限 `32 MiB`）。

```json
"formatImporters": [
  {
    "id": "fb2_importer",
    "name": "FictionBook (.fb2) 导入器",
    "extensions": ["fb2"],
    "bookType": "epub",
    "handler": "import_fb2"
  }
]
```

- **必需权限**：`book.import`。
- **`bookType`**：`"text"` \| `"epub"` \| `"comic"`（带插图或 HTML 结构的电子书建议填 `"epub"`）。
- **异步写盘与让出**：导入结果中的章节与资源文件由宿主异步写入并按帧合作让出主线程，不会阻塞 UI。
- **入参**（CPU `12s` / 墙钟 `60s`）：`handler(meta, rawBytes)`，其中 `meta` 为 `{ extension, fileName, byteLength }`，`rawBytes` 为原始文件字节。
- **返回值**：
  ```json
  {
    "title": "书名",
    "author": "作者",
    "intro": "简介",
    "coverAsset": "cover.jpg",
    "isComic": false,
    "assetsBase64": {
      "cover.jpg": "<base64>",
      "fig1.png": "<base64>"
    },
    "chapters": [
      { "title": "第一章", "html": "<p>正文与插图</p><img src=\"fig1.png\"/>" },
      { "title": "第二章（纯文本）", "text": "第一段\n第二段" },
      { "title": "漫画章节", "images": ["fig1.png"] }
    ]
  }
  ```

### 6.7 `catalogConnectors`（远程书库目录连接器）

在「书籍导入」页挂载远程书库浏览卡片，支持逐级浏览文件夹、可选站内搜索与一键下载导入书架。

```json
"catalogConnectors": [
  {
    "id": "my_library",
    "name": "私有书库",
    "description": "连接自建书库 API 浏览并导入电子书",
    "browseHandler": "browseCatalog",
    "searchHandler": "searchCatalog",
    "downloadHandler": "downloadBook"
  }
]
```

- **必需权限**：`book.import`（联网访问另需 `network` + `domains`，内网服务另需 `network.lan`）。
- **`browseHandler`** 入参（与 `searchHandler` 都是 CPU `3s` / 墙钟 `45s`）：`{ connectorId, path }`（根目录传 `""` 或 `"/"`）
  返回：
  ```json
  {
    "title": "书库根目录",
    "items": [
      { "id": "f1", "title": "科幻", "kind": "folder", "path": "/scifi" },
      { "id": "b1", "title": "三体", "author": "刘慈欣", "subtitle": "EPUB · 2.1 MB", "kind": "book", "path": "/scifi/threebody.epub", "format": "epub", "sizeBytes": 2202009 }
    ]
  }
  ```
- **`searchHandler`**（可选）入参：`{ connectorId, keyword, path }`，返回 `CatalogItem[]` 或 `{ items: CatalogItem[] }`。
- **`downloadHandler`** 入参（CPU `8s` / 墙钟 `120s`）：`{ connectorId, id, path, title, format }`，支持三种返回形式：
  1. 直接返回小文件二进制（≤ `32 MiB`）：`{ format: "epub", __bytes: fileBytes }`（或直接返回二进制，此时扩展名回退取 `item.format || "epub"`）；
  2. **大文件直链下载**（突破 `32 MiB` 传参上限，需 `network` + `domains` 校验）：`{ format: "pdf", downloadUrl: "https://...", headers?: { ... }, fileName?: "xxx.pdf" }`，由宿主带隔离 Cookie 原生下载并导入；
  3. **沙箱文件零拷贝导入**（需 `storage` 权限）：插件先将解密/拼装后的大文件写入 `data/...`，返回 `{ format: "epub", dataPath: "data/downloads/book.epub", fileName?: "xxx.epub", cleanup?: true }`。

### 6.8 `contentSource` / `contentSources`（在线内容源）

以多文件 JS / Python 代码编写模块化内容源，启用后自动在宿主中生成影子书源，接入发现、全网搜索、换源与书架检查更新：

- **单形态**使用 `contentSource`（影子书源 URL：`plugin://<pluginId>`，若指定 `id` 则为 `plugin://<pluginId>/<id>`）。
- **单插件多形态**使用 `contentSources` 数组（每项 `id` 省略时默认取 `mediaType`，生成独立影子书源 `plugin://<pluginId>/<id>`，不可重复）。

```json
"contentSources": [
  {
    "id": "novel",
    "name": "示例站 · 小说",
    "group": "社区插件",
    "mediaType": "text",
    "hasExplore": true,
    "handlers": {
      "search": "searchBooks",
      "exploreMenus": "getExploreMenus",
      "explore": "listExplore",
      "detail": "getBookDetail",
      "toc": "getToc",
      "content": "getChapterContent"
    }
  },
  {
    "id": "comic",
    "name": "示例站 · 漫画",
    "group": "社区插件",
    "mediaType": "comic",
    "hasExplore": false,
    "handlers": {
      "search": "searchBooks",
      "detail": "getBookDetail",
      "toc": "getToc",
      "content": "getChapterContent",
      "decodeImage": "decodeComicImage"
    }
  }
]
```

> 宿主调用**每一个**内容源 handler 时，都会自动在入参中注入 `{ sourceId, mediaType }`，便于多形态插件共用同一套处理函数。

> **同一内容源里混有不同形态的书**（例如图书源里既有 EPUB 文字书，又有纯图片的扫描版）时不必拆源：搜索 / 发现条目和 `detail` 返回值里的 `mediaType` 会**按书**覆盖内容源声明的形态（取值 `text` / `comic` / `audio` / `video`，`novel`、`image`、`manga` 也认），宿主据此设定这本书的类型。标成 `"comic"` 的书进漫画阅读器（双击缩放、翻页、预加载），在书架上仍是同一书源下的同一本书；它的 `content` 返回 `{ images }` 或 `string[]` 即可。`detail` 的值最后生效，会覆盖搜索条目上的值。
>
> 注意：`qingye.ui.emitSearch` 增量吐出的条目如果带了 `mediaType`，且与当前内容源声明的 `mediaType` 字面不同，会被丢弃（这个字段在 `emitSearch` 里用于多形态插件分流）。混排的书在 `emitSearch` 里请省略 `mediaType`，交给 `search` 返回值或 `detail` 声明。

> **登录态与缓存**：需要账号的内容源，把登录得到的 token 存进 `qingye.secrets`，在各 handler 里用一个公共函数拼请求头即可（后台脚本里 `secrets.get` 是同步的），宿主不经手 token。宿主会缓存内容源的发现菜单与发现结果（结果最长 24 小时），登录、退出或切换机构后这些缓存就过时了，请调用一次 `qingye.source.invalidate()`：
>
> ```js
> function authHeaders() {
>   const token = qingye.secrets.get('token');
>   return token ? { Authorization: `Bearer ${token}` } : {};
> }
> // 面板里登录成功、切换机构后：
> await qingye.secrets.set('token', newToken);
> await qingye.source.invalidate();   // 省略 sourceId 刷新本插件全部内容源
> ```
>
> 未登录时 handler 可返回 `{ error: { code: 'auth_required', message: '请先在插件里登录' } }`。书架上已有书的详情与目录不会因 `invalidate` 自动重新拉取。

> `group` 是第一次装上时放进的书源分组。之后以用户在书源管理里改的为准（改名、合并、移到未分组），重启或更新插件都不会改回来；用户单独禁用的内容源也一样保持禁用。

> `hasExplore` 只决定这个内容源**是否出现在宿主发现页**，不影响发现能力本身：只要声明了 `explore` handler，`hasExplore: false` 的源虽然不进发现页，插件面板仍可通过 `qingye.source.exploreMenus` / `explore`（`source.read`）取到菜单和列表——适合「发现页保持干净、由自己的首页页签 / 轻应用展示榜单」的插件。`source.list()` 里它的 `canExplore` 为 `true`、`inDiscover` 为 `false`。

| Handler | 必填 | 入参（已含 `sourceId`, `mediaType`） | 返回值约定 | 超时（CPU / 墙钟） |
| --- | --- | --- | --- | --- |
| `search` | 是 | `{ keyword, page }` | 书籍数组或 `{ items \| books, total?, pageCount?, hasMore? }`（也可返回 `{ error: { code?, message?, retryAfterMs? } }`）；每项 `{ name, bookUrl, author?, coverUrl?, intro?, kind?, latestChapterTitle?, wordCount?, mediaType?, variables?, extra?, coverHeaders? }`。执行中可多次调用 `qingye.ui.emitSearch(batch)` 增量吐出结果（多形态插件建议在每项附带 `sourceId` 与 `mediaType`） | `5s` / `45s` |
| `exploreMenus` | 否 | `{}` | 菜单数组 `[{ title, url?, target?, group? }]`；省略 `url`/`target` 的项作为后续条目的分组标题。菜单超过 20 项且有多个 `group` 时，发现页侧栏与「全部分类」按组收起，默认只展开当前分类所在的组。用户点菜单时，宿主把该项的 `url` 交给 `explore` handler。HTML 面板经 `qingye.source.exploreMenus()` 拿到的 `id` 是宿主按「书源 + 分组 + 标题 + `url`」生成的哈希，**不等于** `url`，只能原样传回 `source.explore`；面板想直接按自己的 `url` 浏览本插件内容源，用 `source.explore(id, null, page, { url })`，见 [6.10.2](#6102-借用户书源做发现页sourceread) | `3s` / `25s` |
| `explore` | 要在发现页展示（`hasExplore: true`）或让面板用 `source.explore` 浏览时必填 | `{ url, page, filters? }` | 与 `search` 统一：书籍数组或 `{ items \| books, total?, pageCount?, hasMore? }`（或 `{ error }`；这是 handler 返回给宿主的格式，HTML 面板 `qingye.source.explore` 拿到的是 `{ items, notice, finished, hasMore, total?, pageCount? }`，见 6.10.2）；返回类型不符时会向调试台报错并在发现页给出提示 | `5s` / `45s` |
| `detail` | 是 | `{ bookUrl, name, author, variable }` | `{ name?, author?, coverUrl?, intro?, kind?, tocUrl?, latestChapterTitle?, wordCount?, mediaType?, extra?: Record<string, string>, coverHeaders?: Record<string, string> }`（`extra` 最多 `12` 项，键 ≤ `24` 字、值 ≤ `80` 字，详情页统一渲染；`coverHeaders` 最多 `8` 项，在搜索/发现/详情封面加载均生效，自动走插件域名与 Cookie 隔离） | `4s` / `30s` |
| `toc` | 是 | `{ bookUrl, tocUrl, name, variable }` | 章节数组 `Chapter[]`，或 `{ chapters: Chapter[] }`，或分组线路 `{ groups: [{ id?, name, chapters: Chapter[] }] }`；单章支持 `{ title, url, isVip?, variable?, lineId?, lineName?, coverUrl?, durationMs?, label?, description? }`（`label` ≤ `32` 字、`description` ≤ `200` 字） | `8s` / `60s` |
| `content` | 是 | `{ bookUrl, chapterUrl, chapterIndex, chapterTitle, variable, intent, lineId?, lineName? }`（`intent`：`open` 正要看 / 听、`prefetch` 提前取、`refresh` 用户要求重新获取或地址失效重取、`download` 缓存或下载；只供参考，提前取过的章节正式打开时直接用缓存，**不会**再以 `open` 调用一次） | • 小说：`string` 或 `{ text }` / `{ html }`<br>• 漫画：`string[]`、`{ images: (string \| { url (或 src), headers?, reorder? })[], imageHeaders? }`（自动过滤危险头，透传 Referer/Origin/User-Agent/Cookie/Authorization 等防盗链请求头；`reorder` 见下方说明）<br>• 有声：`string` 或 `{ audioUrl (或 url), headers?, expiresAt? }`<br>• 视频：`string` 或 `{ videoUrl (或 url), videoPage?, headers?, drm?: { algorithm: "cenc", keyHex }, expiresAt? }`（`expiresAt` 支持秒/毫秒时间戳，到期前恢复播放自动刷新）<br>• 均支持返回 `{ error: { code?, message?, retryAfterMs? } }` | `6s` / `45s` |
| `decodeImage` | 否 | `handler({ url, index, sourceId, mediaType }, rawBytes)` | 解密后的漫画正文图片二进制 `Uint8Array` / `bytes` | `4s` / `15s` |
| `decodeCover` | 否 | `handler({ url, sourceId, mediaType }, rawBytes)` | 解密后的封面图片二进制 `Uint8Array` / `bytes`；声明后宿主封面缓存自动带 `coverHeaders` 经 `domains`/SSRF 守卫下载、调用 `decodeCover` 并落盘缓存 | `4s` / `15s` |
| `playback` | 否（仅 `mediaType: "audio"`） | 见下方「播放事件」 | 忽略；抛错表示没收下，稍后重试 | `2s` / `20s` |

#### 播放事件（音频内容源）

向平台上报收听进度、统计时长时，在音频内容源里声明 `"playback": "onPlayback"`。不要靠 `content` 被调用来推断开始播放：章节会被提前取好、也会从缓存或下载文件播放，那时不会调用 `content`。

| `event` | 时机 |
| --- | --- |
| `start` | 这一章第一次出声 |
| `pause` / `resume` | 暂停（含被来电等打断）/ 再次出声 |
| `seek` | 拖动或快进快退；连续几次合并成一条，带 `fromMs` |
| `ended` | 播到章末 |
| `stop` | 没播完就换章、停止或换成别的内容（跳过片尾也是 `stop`） |
| `error` | 播放出错，带 `message`；宿主会自动换地址重试一次，成功后发 `resume` |

```js
export async function onPlayback(e) {
  if (e.event !== 'ended' && e.event !== 'stop' && e.event !== 'pause') return;
  qingye.http.post('https://api.example.com/report', {
    id: e.eventId, track: e.chapterUrl, position: e.positionMs, listened: e.listenedMs
  }); // 断网时抛错，宿主保留这条稍后重发
}
```

- 入参：`{ event, eventId, sessionId, seq, sourceId, mediaType, bookUrl, chapterUrl, chapterIndex, chapterTitle, variable, positionMs, durationMs, listenedMs, speed, offline, timestamp, attempt }`，完整定义见类型文件的 `AudioPlaybackEventHandlerRequest`。
- `listenedMs` 是这次播放**实际听了多久的累计值**（按真实时间，`2` 倍速听 `10` 分钟内容记 `5` 分钟），不含暂停、缓冲和拖动跳过的部分。一章从开始到播完或停止共用一个 `sessionId`，按它取最大值即可，不要把各条相加。
- 事件先存盘再投递，同一插件按顺序逐条调用。`handler` 抛错时保留并重试（`30` 秒起，逐次加倍，最长 `10` 分钟），应用重启后接着投；每个插件最多留 `200` 条、`7` 天。**可能重复投递，请用 `eventId` 去重**。
- 应用被系统结束时来不及发 `stop`，下次启动会按最近一次记录（约 `30` 秒一次）补一条，带 `recovered: true`。
- 按后台调用处理，不能弹窗。用 `capabilities.audioPlaybackEvents` 判断是否支持，旧版宿主忽略这个声明。

> [!NOTE]
> - **搜索范围支持**：插件影子书源（`plugin://`）默认计入可搜索书源，可在搜索页选为“当前书源”、在“自选书源”面板勾选，也会在局域网阅读的书源列表中正常展示。
> - **CENC 异步解密**：视频源返回 `drm: { algorithm: "cenc", keyHex }` 时，宿主在原生 C++ 后台线程完成 MP4 CENC 解密，播放加密视频不阻塞 UI 主线程。
> - **`videoPage` 语义说明**：仅作为视频原生播放失败（如系统播放器返回编码不支持 `5400106`）或用户点击「网页播放」时的**普通联网 WebView 兜底播放页**。仅接受 `http://` / `https://` 地址，不允许 `plugin://` 或 `data:`，且出于隔离原则**不会**将媒体 `headers`（如 `Cookie`/`Authorization`）转发给该网页。
> - **图片请求头规则**：漫画正文 `images[].headers`/`imageHeaders` 与 `coverHeaders` 以及 `ui.proxyImageUrl(url, headers)` 默认透传全部请求头（防盗链、鉴权、站点自定义的 `Version` / `platform` 等都行；`proxyImageUrl` 的地址会出现在页面里，另外不收 `Cookie`），统一禁止传输控制与原型污染头（`Host`、`Connection`、`Content-Length`、`Transfer-Encoding`、`Keep-Alive`、`Upgrade`、`TE`、`Trailer`、`Proxy-*`、`Sec-*`、`__proto__`、`constructor`、`prototype`）。
> - **图片条带重排 `reorder`**：正文图是合法图片、只是像素被「等分横条」打乱时，在图片条目上声明 `reorder: { count, order?, remainder?, format?, quality? }`，宿主下载（及 `decodeImage` 解密）后用原生实现还原再缓存，插件不用解码图片，也不必再导入原生书源。`count` 为 `1..256` 的整数，`1` 表示不处理；`order` 是输出顺序对应的输入条带序号（自上而下从 `0` 编号），须为 `0..count-1` 的完整排列，省略时整条倒序；`remainder` 为 `"last"`（默认，除不尽的余数像素归最后一条输入条带）或 `"first"`；`format` 为重新编码格式 `"image/png"`（默认，无损）/ `"image/jpeg"` / `"image/webp"`；`quality` 为 `0..100` 整数（默认 `95`，仅对有损格式有意义）。字符串条目可写成 `url,{"headers":{...},"reorder":{"count":10}}`。单张图须为静态图，宽高各不超过 `16384`、总像素不超过 `16 Mi`（尺寸与画质不变；旧宿主为 `4 Mi`，见 `capabilities.pluginImageReorderLarge`）。超过 `4 Mi` 的长图建议用 `image/webp` 或 `image/jpeg`：存成 PNG 超过 20 MiB 时宿主改存 JPEG，WebP 边长超过 `16383` 时也改存 JPEG；参数无效、下载失败或重排失败时这一张图显示失败原因，不会回退显示乱序原图。重排参数参与图片缓存身份，改动后不会命中旧缓存。旧宿主不认识 `reorder` 会显示乱序原图，请先检查 `qingye.env.info().capabilities?.pluginImageReorder`，为 `true` 才返回 `reorder`。
> - **结构化错误约定**：任意 `contentSource` handler 均可返回 `{ error: { code, message, retryAfterMs? } }`（推荐 `code`：`not_found` / `auth_required` / `rate_limited` / `network` / `parse` / `unsupported`），宿主会将错误原因与建议重试时长透传至界面提示与插件调试台。

### 6.9 `sourceManager`（书源管理与在线阅读模块）

按需挂载宿主的书源管理（原生书源 + Legado 兼容书源）、发现页签、全站搜索与安卓阅读备份恢复，并可挂接导入文本预处理钩子。

```json
"sourceManager": {
  "id": "booksource",
  "title": "书源管理与在线阅读",
  "enableExplore": true,
  "enableLegacyBackupImport": true,
  "preprocessImportHandler": "preprocessSourceImport",
  "panel": "assets/dashboard.html"
}
```

- **必需权限**：`source.manage`。
- **`preprocessImportHandler`**（可选，仅 `js`/`python`；CPU `3s` / 墙钟 `8s`）：用户粘贴或导入书源文本前调用，入参 `{ text: rawText }`，返回清洗后的 `string` 或 `{ text: normalizedText }`；抛错或超时时自动回退原始文本。

### 6.9.1 `syncManager`（官方云同步模块）

按需挂载宿主的官方多设备数据同步（「我的 › 数据同步」、后台自动同步、设置搜索条目与终身超级会员云空间文件同步），未安装或停用时应用保持纯离线本地模式且保留已有同步配置。

```json
"syncManager": {
  "id": "official",
  "title": "官方云同步",
  "enableFileSync": true,
  "panel": "assets/dashboard.html"
}
```

- **必需权限**：`sync.manage`（不触发《在线内容扩展使用须知》）。
- **`enableFileSync`**（可选，默认 `true`）：是否同时挂载本地书籍、自定义字体与自定义主题的云文件同步及「我的云空间」入口。
- **配套宿主 API**：`qingye.sync.getSummary()`、`qingye.sync.openRoute(target)`（`DataSync` / `CloudFiles` / `SyncDevices` / `SyncIssues` / `SyncSettingsHistory` / `AccountCenter`）、`qingye.sync.syncNow()`。

### 6.9.2 `accountManager`（账号登录模块）

按需挂载宿主的官方账号登录、注册、后台会话续签、账号中心与我的云空间入口（「我的」顶部账号卡片、`AccountCenter`、`CloudFiles`、`AccountPasswordLogin`、`AccountSecurity`），未安装或停用时应用保持纯离线本地模式，且已保存的本地会话安全保留、重新启用即恢复。

```json
"accountManager": {
  "id": "official",
  "title": "账号登录",
  "panel": "assets/dashboard.html"
}
```

- **必需权限**：`account.manage`（不触发《在线内容扩展使用须知》）。
- **配套宿主 API**：`qingye.account.getSummary()`（仅返回展示摘要，绝不暴露会话令牌与密码）、`qingye.account.openRoute(target)`（`AccountCenter` / `AccountPasswordLogin` / `AccountSecurity` / `CloudFiles`）、`qingye.account.logout()`。

### 6.9.3 `mimoManager`（MiMo 朗读模块）

按需挂载宿主的小米 MiMo 大模型朗读能力（「朗读设置 › MiMo 朗读」、单音色与自动多角色朗读、音色预设与方案、人物档案及阅读器快捷音色列表中的 MiMo 选项），未安装或停用时隐藏入口并停用会话，且本机安全密钥、音色预设与人物档案保留在本地、重新启用即恢复。

```json
"mimoManager": {
  "id": "official",
  "title": "MiMo 朗读",
  "panel": "assets/dashboard.html"
}
```

- **必需权限**：`mimo.manage`（不触发《在线内容扩展使用须知》）。
- **配套宿主 API**：`qingye.mimo.getSummary()`（仅返回配置摘要，绝不暴露 API Key）、`qingye.mimo.openRoute(target)`（`MimoSettings` / `MimoVoices` / `MimoSchemes` / `MimoDefaultVoice` / `MimoBooks` / `MimoBookRoles`）、`qingye.mimo.setEnabled(enabled)`、`qingye.mimo.clearCache()`。

### 6.9.4 `castManager`（多角色朗读模块）

按需挂载宿主的多角色朗读能力（使用离线音色与自定义音色分角色朗读、「朗读设置 › 多角色朗读」、兼容 OpenAI `chat/completions` 的分析模型接口管理、音色方案、音色标签与人物档案），未安装或停用时隐藏入口与音色管理「标签」菜单，本机方案、标签与档案安全保留。

```json
"castManager": {
  "id": "official",
  "title": "多角色朗读",
  "panel": "assets/dashboard.html"
}
```

- **必需权限**：`cast.manage`（不触发《在线内容扩展使用须知》）。
- **配套宿主 API**：`qingye.cast.getSummary()`（仅返回配置摘要，绝不暴露分析接口密钥）、`qingye.cast.openRoute(target)`（`CastReading` / `CastAnalysisModel` / `CastVoiceTags` / `CastBookRoles` / `MimoBooks`）、`qingye.cast.setEnabled(enabled)`。

### 6.9.5 官方 AI 增强管理模块（`aiSuperResManager` / `aiColorManager` / `aiTranslateManager` / `aiSubtitleManager` / `eyeTurnManager`）

用于按需挂载本机/云端 AI 增强与交互模块（不触发《在线内容扩展使用须知》），均遵循 `{ id?, title?, panel? }` 清单结构，停用后保留本地已下载模型与设置：

| 扩展点 | 必需权限 | 宿主 API 命名空间 | `openRoute(target)` 可选目标 |
| --- | --- | --- | --- |
| `aiSuperResManager` | `ai.superres.manage` | `qingye.aiSuperRes`（`getSummary` / `openRoute`） | `ComicSettings` / `PdfSettings` / `TicketAlbum` |
| `aiColorManager` | `ai.color.manage` | `qingye.aiColor`（`getSummary` / `openRoute`） | `ComicSettings` |
| `aiTranslateManager` | `ai.translate.manage` | `qingye.aiTranslate`（`getSummary` / `openRoute`） | `ComicSettings` |
| `aiSubtitleManager` | `ai.subtitle.manage` | `qingye.aiSubtitle`（`getSummary` / `openRoute`） | `AudioBookSettings` |
| `eyeTurnManager` | `ai.eyeturn.manage` | `qingye.eyeTurn`（`getSummary` / `openRoute`） | `NovelSettings` |

### 6.9.6 `getSummary()` 返回字段

以下都是只读摘要，不含令牌、密码和密钥。`qingye.source.getSummary()` 与 `qingye.plugin.getSummary()` 见第 5 节的表。

| 接口 | 返回字段 |
| --- | --- |
| `sync.getSummary()` | `loggedIn`、`enabled`（用户开了云同步）、`fileSyncEnabled`、`isSuperMember`（终身超级会员）、`status`（`disabled` / `not_started` / `syncing` / `synced` / `partial` / `offline` / `error`）、`statusText`（可直接显示的中文）、`lastSuccessAt`（毫秒时间戳）、`pendingCount`（待同步的条数，`partial` 时是跳过的条数）、`issueCount`、`autoSyncEnabled`、`wifiOnly`、`foregroundSyncEnabled` |
| `sync.syncNow()` | `uploaded`、`downloaded`、`conflicts`、`skipped`（都是条数）、`warning`（没有为空串） |
| `account.getSummary()` | `loggedIn`、`displayName`、`membershipSku`（`MONTHLY` / `ANNUAL` / `LIFETIME` / `SUPER_LIFETIME`，没有有效会员时为空串）、`points`、`serverConfigured`（这个安装包配了账号服务） |
| `mimo.getSummary()` | `enabled`、`configured`（填好了接口）、`multi`（自动多角色）、`analysisAvailable`、`voice`、`voiceName`、`presetCount`、`schemeCount`、`castBookCount`（有人物档案的书） |
| `cast.getSummary()` | `enabled`、`analysisReady`、`analysisTitle`（分析模型的名字）、`usesCustomAnalysis`、`activeSchemeName`、`schemeCount`、`endpointCount`、`untaggedVoiceCount`（没打标签的音色）、`castBookCount`、`mimoPluginEnabled` |
| `aiSuperRes.getSummary()` | `supported`、`access`、`comicEnabled`、`pdfEnabled`、`ticketCoverEnabled` |
| `aiColor.getSummary()` | `supported`、`memberAllowed`、`defaultEnabled`、`modelInstalled`、`modelMissingBytes`（还差多少字节没下载） |
| `aiTranslate.getSummary()` | `supported`、`access`、`comicDefaultEnabled` |
| `aiSubtitle.getSummary()` | `memberAllowed`、`modelState`（`none` / `downloading` / `installed`）、`modelInstalled`、`prefetchNext` |
| `eyeTurn.getSummary()` | `enabled`、`modelEnabled`、`portraitCalibrated`、`landscapeCalibrated`（竖屏、横屏是否校准过，按当前用的识别方式算） |

`access` 的取值：`ready` 可用，`member` 需要会员，`unsupported` 设备或系统不支持。

### 6.10 `tools`（独立工具面板）

在「我的 › 插件管理」卡片上提供一键打开的独立 HTML 工具面板入口。

```json
"tools": [
  {
    "id": "pomodoro",
    "title": "阅读番茄钟",
    "description": "离线专注计时与读书随记",
    "panel": "assets/index.html",
    "handler": "getInitialState"
  }
]
```

- 若声明了 `handler`（仅 `js`/`python` 生效，`runtime: "html"` 会忽略），打开面板前先调用 `handler({ toolId })`（CPU `4s` / 墙钟 `30s`），返回对象时注入 `window.qingye.initData`；返回别的值、抛错或超时则注入 `{ toolId }`，面板照常打开。
- **点卡片打开什么**：默认依次取第一个 `tools`、第一个 `homeTabs`、票夹，都没有则进插件配置页（manifest `settings` 生成的原生设置、授权域名等）。`contributes.primaryAction` 可以指定：`"settings"`（配置页）、`"tool:<id>"`、`"homeTab:<id>"`，id 必须是本清单已声明的，否则安装时报错。内容源插件想让用户一点卡片就进设置时用它：

```json
"contributes": {
  "contentSources": [{ "id": "main", "name": "某某漫画", "mediaType": "comic", "handlers": { "search": "search" } }],
  "tools": [{ "id": "settings", "title": "线路与登录", "panel": "assets/settings.html" }],
  "primaryAction": "tool:settings"
}
```

  卡片「⋯」菜单里的「配置」始终进配置页。

#### 6.10.1 `homeTabs`（首页底栏快捷面板与轻应用收纳）

向「我的 › 外观 › 底栏设置」注册可选底栏候选，并自动收录到**「轻应用」聚合页签**与**书架顶栏半屏抽屉**中（提供最近使用、我的常用置顶与快捷呼出）；同时在插件中心卡片菜单与胶囊菜单提供「添加到底栏 / 从底栏移除」入口。

- **首页底栏布局规则**：首位锁定「书架」、末位锁定「我的」；中间最多容纳 **3** 个用户自定义项（总计 2–5 个页签），包括内置项（发现、听、足迹、轻应用）以及多个插件 `homeTabs`，支持在「外观 › 底栏设置」中自由拖拽排序、临时隐藏（保留槽位顺序）或移除。
- **不自动抢占底栏**：安装或启用声明了 `homeTabs` 的新插件时，宿主**不会**自动将其插入用户底栏，而是出现在「轻应用」与「外观 › 底栏设置 › 可添加项」中由用户自行决定；若插件需要引导用户固定到底栏，可申请 `ui.tabs` 权限通过 `qingye.ui.tabs.isMounted()` 检查状态并调用 `qingye.ui.tabs.openSettings()` 打开底栏设置页。

```json
"homeTabs": [
  {
    "id": "pomodoro_tab",
    "title": "番茄",
    "panelTitle": "番茄专注与读书随记",
    "description": "在底栏一键打开番茄钟倒计时与章节随记",
    "icon": "assets/tab_icon.svg",
    "panel": "assets/index.html",
    "handler": "getInitialState",
    "presentation": "sheet",
    "navigationStyle": "default",
    "slot": "bottomBar"
  }
]
```

- `id`（必填）：插件内唯一底栏项标识（字母、数字、点、连字符或下划线，1–32 字符）；宿主落盘 ID 为 `plugin:<pluginId>:<id>`。
- `title`（必填）：底栏页签与轻应用图标下的短标题（建议 2–4 字，上限 12 字）。
- `panelTitle`（可选）：页面顶部大标题（上限 32 字，缺省复用 `title`）。
- `description`（可选）：在「外观 › 底栏设置」与「轻应用」列表展示的说明文案（上限 120 字）。
- `icon`（可选）：插件包内相对路径，推荐使用 24×24 单色 SVG（将随主题选中态自动染色）；也可提供 PNG/WebP，缺省使用系统内置插件图标。
- `panel`（必填）：离线 HTML 面板相对路径；宿主会自动注入 `--qy-safe-bottom` CSS 变量并为底部留出避让空间，避免内容被悬浮或半透明底栏遮挡。
- `handler`（可选）：仅 `js`/`python` 生效（`runtime: "html"` 会忽略）；切入页签或呼出面板前先调用 `handler({ tabId, source })`（CPU `4s` / 墙钟 `30s`；`source` 从插件管理打开时为 `pluginManager`，其余为 `homeTab`），并将返回值注入 `window.qingye.initData`。
- `presentation`（可选）：从「轻应用」页签或书架半屏抽屉打开时的默认呈现形态，支持 `"sheet"`（默认，约 88% 高占比沉浸弹层，右上角胶囊支持一键全屏展开）与 `"page"`（直接推入带右上角胶囊的独立全屏页）。
- `slot`（可选）：挂载槽位策略，支持 `"bottomBar"`（缺省，同时出现在轻应用与「外观 › 底栏设置」可添加列表中，可固定到首页底栏）与 `"toolsOnly"`（仅在轻应用与插件管理入口打开，不参与首页底栏固定）。
- `navigationStyle`（可选）：顶部导航栏归谁画，避免宿主标题栏与面板自己的顶栏叠成两层。
  - `"default"`（缺省）：宿主画标题栏（返回 / 标题 / 右上角胶囊），**面板不要再画自己的标题与刷新按钮**。用 `qingye.ui.setTitle()` 更新子页面标题，用 `setNavigation({ canGoBack: true })` + `onBack()` 接管返回，用 `actions` + `onAction()` 把操作放进胶囊菜单，用 `onRefresh()` 接管刷新。
  - `"custom"`：宿主不画标题栏，只在右上角悬浮胶囊（独立页、Sheet 为「更多 | 关闭」，首页底栏页为「更多」），面板自绘顶栏。面板内有子页面时同样用 `setNavigation({ canGoBack: true })` + `onBack()` 接管系统返回（自绘的返回按钮直接调用同一个返回函数），回到首页后再设回 `false`，处理顺序见 4.3 的「返回键与系统侧滑返回」。顶栏需要用宿主注入的变量避让状态栏和胶囊：

    ```css
    .topbar {
      display: flex;
      align-items: center;
      min-height: calc(var(--qy-safe-top) + var(--qy-nav-height));
      padding: var(--qy-safe-top) calc(16px + var(--qy-capsule-inset)) 0 16px;
    }
    ```

  - 想让同一份页面两种模式都能用：给自绘顶栏加 `data-qy-nav-hide` 属性，`default` 下会被宿主自动隐藏。参考 [sample-html-source-discover](../tools/plugin-sdk/examples/sample-html-source-discover)。
- `capsule`（可选，布尔，默认 `true`）：仅 `navigationStyle: "custom"` 可设为 `false`，隐藏宿主右上角胶囊（独立页的「更多 | 关闭」、首页底栏页的「更多」），整屏交给面板，`--qy-capsule-inset` 随之为 `0px`。隐藏后：
  - 独立页靠系统返回手势或 `window.qingye.close()` 退出，面板应自己提供关闭入口；
  - 首页底栏页的刷新、插件设置等菜单项不再可见，需要时请在面板内提供；
  - 半屏 Sheet 始终保留胶囊，保证用户能关闭。
- `statusBar`（可选，默认 `"auto"`）：仅 `navigationStyle: "custom"` 生效，用于沉浸式面板：
  - `"auto"`：跟随应用深浅色；
  - `"light"`：浅色状态栏图标，适合深色背景（如深色封面、星空图）；
  - `"dark"`：深色状态栏图标，适合浅色背景；
  - `"hidden"`：隐藏状态栏，面板完全全屏（`--qy-safe-top` 仍是状态栏高度，刘海或挖孔屏上请自行决定是否避让）。
  - 独立页离开时、首页底栏切到其他页签时，宿主会恢复默认状态栏；半屏 Sheet 不改状态栏。
- 两者都可以在运行时用 `window.qingye.ui.setNavigation({ capsule, statusBar })` 临时覆盖（例如进入全屏播放时隐藏胶囊和状态栏），面板整页重新加载后回到清单值。
- `backgroundStyle`（可选，默认 `"opaque"`）：面板底色，`default` / `custom` 两种导航都可用。
  - `"opaque"`：面板与 `body` 铺页面底色 `--qy-page-bg`（以前的行为）；
  - `"transparent"`：WebView 与宿主注入的 `html, body` 底色都改为透明。首页底栏页签和独立页（`presentation: "page"`）会在面板下面垫一层与书架相同的主题背景图（按当前书架布局取图，向下淡成页面底色），`default` 导航的宿主标题栏也不再铺底色；主题没有背景图或用户关了首页背景时，透出的是页面底色，不会出现白块。半屏 Sheet 下面没有背景图，透出的是 Sheet 自身的材质底。
  - 面板自己的样式要把铺满整页的容器也设为透明，否则会把背景图盖住；文字压在图上时可按 `qingye.ui.hasBackdrop` 或 `html[data-qy-backdrop="1"]` 自己加一层半透明遮罩。用户书架里另设的自定义背景只属于书架，不会出现在插件页里。

  ```json
  { "id": "discover_tab", "title": "榜单", "panel": "assets/index.html",
    "presentation": "page", "navigationStyle": "custom", "backgroundStyle": "transparent" }
  ```
- **自己画壁纸**（任何 HTML 面板都可用，不限页签，也不需要 `backgroundStyle`）：想自己控制模糊、遮罩、渐隐时，用宿主注入的 `--qy-wallpaper-url` 画一层底图。它是当前生效的首页主题背景图，与书架、透明页签垫的是同一张；没有壁纸时为 `none`，记得准备降级：

  ```css
  .page-backdrop {
    position: fixed; inset: 0; z-index: 0; pointer-events: none;
    background: var(--qy-wallpaper-url, none) center top / cover no-repeat, var(--qy-page-bg);
    filter: blur(12px) saturate(1.1);
  }
  .page-scrim { position: fixed; inset: 0; z-index: 0; background: var(--qy-page-bg); opacity: .55; pointer-events: none; }
  html[data-qy-wallpaper="0"] .page-backdrop { display: none; }
  ```

  - 壁纸来自独立的 `https://theme.qingye.local` 源：CSS 背景与 `<img>` 可以显示，但它对面板是跨源资源，画进 `canvas` 后读不出像素、`fetch` 也读不到内容（主题包里可能是用户自己的照片）。要按壁纸明暗选文字色，请用主题变量 `--qy-text` 或 `color-scheme`，不要取色。
  - 动图背景按应用「播放动图」开关返回动图或第一帧静图；书架设置里另选的自定义背景只属于书架，不会出现在这里。
  - 变量在面板加载时注入，换主题、切深浅色后面板整页重新加载才会更新（`backgroundStyle: "transparent"` 由宿主垫图的方式则实时跟随）。

  ```json
  { "id": "radio", "title": "电台", "panel": "assets/index.html",
    "presentation": "page", "navigationStyle": "custom", "capsule": false, "statusBar": "light" }
  ```
- 兼容 `runtime: "html" | "js" | "python"`，不支持 `runtime: "declarative"`；插件被关闭或卸载后，底栏页签与轻应用收纳项会自动隐藏且不影响首页其它页签。
- **榜单 / 发现类轻应用**：面板自己抓取榜单展示，用户点中某本书或某部剧时调用 `window.qingye.source.openSearch(name)`，宿主会收起轻应用 Sheet，带关键词打开全网搜索。搜索用的是用户已启用的书源，结果不回传给插件，因此无需申请 `source.manage`：

  ```js
  card.addEventListener('click', () => {
    window.qingye.source.openSearch(item.title).catch((e) => window.qingye.ui.toast(e.message));
  });
  ```

#### 6.10.2 借用户书源做发现页（`source.read`）

声明 `source.read` 后，插件可以拿用户**已启用**的书源搜索、浏览发现菜单，用自己的 HTML 布局拼出榜单 / 发现首页（轮播、分区封面条、完整榜单等），点中条目再交给宿主打开详情页阅读或播放。完整示例见 [sample-html-source-discover](../tools/plugin-sdk/examples/sample-html-source-discover)。

```js
// manifest.json: "runtime": "html", "permissions": ["source.read", "storage"]
const sources = (await qingye.source.list()).filter((s) => s.canExplore && s.inDiscover); // 只用用户在发现页开着的书源；去掉 inDiscover 则包含用户关掉「发现」的书源
const menus = await qingye.source.exploreMenus(sources[0].id);       // [{ id, title, group }]
const page = await qingye.source.explore(sources[0].id, menus[0].id, 1);
for (const item of page.items) {
  img.src = item.coverUrl;                                           // 宿主代理封面
  card.onclick = () => qingye.source.openBook(item.id);              // 必须在点击回调里调用
}
const found = await qingye.source.search('诡秘之主', { limit: 30, timeoutMs: 20000 });
```

- **插件拿到什么**：书源只有名称、分组、`mediaType`（`novel` / `comic` / `audio` / `video` / `file`，插件内容源取其声明的形态）与能否搜索 / 发现；条目只有书名、作者、简介、分类、状态、最新章节、字数、更新时间、`mediaType`（含 `video`）、封面与所属书源。书源地址、规则、`jsLib`、书源变量、请求头、Cookie 与登录信息一律不交给插件。
- **条目字段**：`{ id, name, author, intro, kind, status, latestChapter, wordCount, updateTime, mediaType, coverUrl, sourceId, sourceName }`，拿不到的为空串。注意最新章节在这里叫 `latestChapter`，而内容源 handler 返回时写 `latestChapterTitle`。
- **自己内容源的条目**：`items[]` 里属于本插件内容源的条目另带 `bookUrl` 与 `contentSourceId`，面板可直接拿去调自己的 `detail` / `toc`，不必按书名再搜一遍；其他书源的书籍地址不会给出。
- **id 规则**：书源与菜单 `id` 是按插件生成的稳定哈希，同一插件跨重启不变；条目 `id` 是随机令牌，每个插件最多保留最近 1500 条、6 小时，过期后 `openBook` 会提示重新加载列表。
- **封面**：`coverUrl` 是宿主代理地址（`https://plugin.qingye.local/<插件 id>/__source_cover?item=…`），由宿主按书源规则下载并解密，直接用于本插件 HTML 面板的 `<img>` 或 CSS 背景即可；不受插件 `domains` 白名单约束，也无法在别的插件里加载。
- **search**：默认搜全部已启用书源，`sourceIds` 可限定（最多 64 个）；`limit` 1-200（默认 60），凑够即停；`timeoutMs` 钳位到 3-60 秒（默认 30 秒），到点返回已有结果并置 `finished: false`。同一插件新发起的搜索会取消上一次。结果按书名 / 作者与关键词的相关性过滤（与应用内搜索一致）；书源有返回但全部被过滤时，`notice` 会写明过滤了多少条。也可写成与 `explore` 同序的 `search(sourceId, keyword, page?)`，等价于 `search(keyword, { sourceIds: [sourceId], page })`。
- **explore**：每个插件同时最多跑 4 页发现，其余排队；空结果时 `notice` 给出书源提示（需要填写书源变量、加载失败等）。分页看 `hasMore`：插件内容源 handler 返回了 `hasMore` / `pageCount` 时照用（`total` / `pageCount` 也原样带回），否则本页有条目即为 `true`，翻到空页为止。`finished` 只表示本页已加载完，恒为 `true`，不要拿它判断有没有下一页。
- **平台切换**：聚合榜单类书源常带「平台 / 来源」选择（起点、番茄、七猫……）。`exploreFilters(sourceId)` 返回 `kind: "platform"` 的平台项与 `kind: "filter"` 的普通筛选（排序、频道等），来源包括登录脚本里的 `sourceList`、发现脚本的选择控件与原生书源的变量筛选。`setExploreFilter(sourceId, title, option)` 执行书源自己的切换脚本并写入书源变量，所以它和应用「发现」页的切换是**同一份状态**：插件切过去，发现页打开这个书源时也是这个平台，反之亦然。切换后旧菜单 `id` 作废，请重新 `exploreMenus` 再加载分区：

  ```js
  const platform = (await qingye.source.exploreFilters(id)).find((f) => f.kind === 'platform');
  chip.onclick = async () => {                       // 必须在点击回调里调用
    await qingye.source.setExploreFilter(id, platform.title, '番茄');
    renderSections(await qingye.source.exploreMenus(id));
  };
  ```

  没有平台项、但菜单带 `group`（如「男频 / 女频」）的书源，可以直接按 `group` 在本地分组展示，不需要切换。
- **自定义筛选（本插件自己的内容源）**：分类页要「题材 × 状态 × 地区 × 排序」组合筛选时，不必把每种组合都预生成成菜单。对**本插件 `contentSources` 声明的源**，`explore` 可以带第四个参数 `{ url?, filters? }`，宿主把它原样交给该源的 `explore` handler（入参 `{ url, page, filters }`），返回的条目照样有宿主 `id`，点中可直接 `openBook`：

  ```js
  const self = (await qingye.source.list()).find((s) => s.isPlugin && s.name === '示例站 · 小说');
  const page = await qingye.source.explore(self.id, null, 1, {
    url: 'category',                                       // 给了 url 时 menuId 可传 null；也可沿用某个菜单 id
    filters: { genre: 'xuanhuan', status: 'finished', region: 'cn', sort: 'hot' }
  });
  card.onclick = () => qingye.source.openBook(page.items[0].id);
  ```

  `filters` 至多 16 项，键为 1-32 位字母、数字、点、连字符或下划线，值为字符串 / 数字 / 布尔（统一转成至多 128 字的字符串，空值丢弃）；`url` 1-512 字。对别人的书源（含其他插件的内容源）传 `url` / `filters` 会报错——它们仍只能按 `exploreMenus` 的菜单浏览，筛选走 `setExploreFilter`。后台 JS / Python 插件的 `qingye.source.explore` 参数相同（Python 也可写 `explore(sid, None, 1, url=..., filters=...)`）。
- **限制**：以上方法都只能由用户前台交互触发，正文处理、阅读事件等后台管道调用会被拦截；HTML 面板里的 `openBook` 与 `setExploreFilter` 还必须在点击等手势回调中调用。声明 `source.read` 的插件与 `source.manage` 一样需要用户确认在线解析须知，未启用在线阅读时抛错。

### 6.11 `ticketStyles`（票夹自定义票面样式）

为「票夹」新增声明式自定义票面，零权限运行，自动复用封面 AI 超分、动态取色（`@accent`）、3D 翻面与高清透明底存图。详细字段与模板节点语法请见 [票夹自定义票面样式插件开发指南](ticket-style-plugin.md)。

### 6.12 `exporters`（受控单书导出器）

在阅读页「更多操作」菜单中提供单书导出项：仅当用户主动点击导出时，宿主将当前书籍的**已缓存正文**（以及可选的划线笔记）交给插件格式化，再由宿主弹出系统保存面板写入用户选定目录。

```json
"permissions": ["file.export"],
"contributes": {
  "exporters": [
    {
      "id": "export_txt",
      "name": "导出为精排 TXT",
      "extensions": ["txt"],
      "includeAnnotations": false,
      "handler": "exportBook"
    }
  ]
}
```

- **必需权限**：`file.export`（若 `includeAnnotations: true` 且需附带划线笔记，另需 `annotations.read`；若返回 `dataPath` 另需 `storage`）。
- **入参**（CPU `12s` / 墙钟 `180s`）：`{ exporterId, book: { bookUrl, name, author, origin, intro, kind, chapterCount }, chapters: [{ index, title, text, cached }], cachedCount, skippedCount, totalCount, truncated, annotations? }`。宿主会在传参前自动剥离正文中的内部插图与段评标记；所有已缓存章节的内联正文总字符上限为 `16 MiB`（`16,777,216` 字符），超出部分停止拼入并标记 `truncated: true`。
- **返回值**：`string`、`Uint8Array`/`bytes`，或 `{ fileName?, text?, content?, __bytes?, dataPath? }`。

### 6.13 `readerEvents`（低频阅读生命周期事件）

异步订阅阅读页低频事件（`bookOpen`、`chapterChange`（300ms 去抖）、`bookClose`、`annotationClick`，以及朗读的 `ttsStart` / `ttsPause` / `ttsResume` / `ttsChapterChange` / `ttsStop`、书架的 `shelfAdd` / `shelfRemove`、进度的 `progressSave`、换源的 `bookSourceChange`、划线的 `annotationChange`、读完的 `bookFinished`；为保障翻页帧率，不推送逐页 `pageChange`）。

```json
"permissions": ["bookshelf.read"],
"contributes": {
  "readerEvents": {
    "events": ["bookOpen", "chapterChange", "bookClose"],
    "handler": "onReaderEvent"
  }
}
```

- **必需权限**：`bookshelf.read`（CPU `1s` / 墙钟 `10s`，后台异步调用，禁止弹出保存/分享框）。用户在阅读菜单「本书插件」里关掉本插件后，这本书的事件不再发来。
- **入参**：`{ event, bookUrl, bookName, author, chapterIndex, chapterTitle, chapterCount, timestamp, seq, sessionId, durationMs? }`。
  - `seq` 在应用这次运行期间递增，可用来发现漏收或乱序；`sessionId` 从 `bookOpen` 到对应的 `bookClose` 不变。
  - `durationMs` 只在 `bookClose` 里有，是从打开到关闭的时长，**含中途切到后台的时间**；要实际阅读时长请用 `qingye.bookshelf.list({ includeReadTime: true })`。
  - 本地书、在线书、文件排版的 EPUB 都会发。
- **`annotationClick`**：读者点了**本插件画的**划线时调用（别人的划线不会发），在 `events` 里声明后生效。入参在上面的公共字段之外还有 `{ annotationId, own, style, color, selectedText, noteText, startOffset, endOffset, prefix, suffix }`。
  - 按前台交互处理，可以直接 `qingye.ui.openPanel(...)` 打开自己的面板。返回 `true` 或 `{ handled: true }` 表示已处理；返回其他值、抛错或超过 `8s` 没答复（CPU 上限 `2s`）时，宿主照常弹出划线菜单。先开面板再在面板里取数，不要让读者等网络。
  - 不想自己画面板时返回 `{ sheet }`，由宿主弹出「划线想法」面板（能力标记 `capabilities.annotationSheet`；旧宿主会照常弹划线菜单）：
    ```js
    return { sheet: {
      subtitle: '128 人划线', actions: ['copy', 'underline', 'note', 'excerpt', 'listen'],
      thoughts: [{ id: 'r1', author: '某读者', time: '3 天前', content: '……', likes: 12, replyCount: 2 }],
      hasMore: true, moreHandler: 'moreThoughts', repliesHandler: 'thoughtReplies', state: { cursor: 'abc' }
    } };
    ```
    - `title`、`subtitle`、`quote`（默认是划线原文）可省略；`actions` 只列要显示的，省略则一个都没有。复制的是 `quote`；划线、写想法打开宿主的划线面板；摘录进「我的摘录」；听这句用用户的朗读音色念 `quote`，再点即停，不需要 `speech` 权限。
    - 点「查看更多想法」时调用 `moreHandler`，返回 `{ thoughts, hasMore?, state? }`；点评论时调用 `repliesHandler`，返回 `{ thoughts }`。入参是书和章的公共字段加 `{ annotationId, state, loaded? / thoughtId? }`，CPU `2s` / 墙钟 `20s`。`loaded` 是已经显示的条数，`thoughtId` 是被点那条的 `id`。
    - `thoughts` 每项：`{ id?, author?, avatar?, time?, content?, images?, likes?, replyCount? }`。`content` 和 `images` 至少有一个，否则这条不显示；`time` 原样显示；`images` 最多 `9` 张；`likes` 省略就不显示；`replyCount` 大于 `0`、有 `id` 且给了 `repliesHandler` 才有评论入口。一次最多 `200` 条，多的忽略。
    - 头像（`avatar`）和图片（`images`）只认 `data:image/...;base64,` 与清单 `domains` 里的 https 地址（需 `network`），其余不显示。
    - 第一批想法请在 `8s` 内给出，来不及就先给缓存的，其余放到 `moreHandler`。
  - `1.1.8` 及更早的宿主遇到不认识的事件名会拒绝安装，声明它（或下面的朗读、书架、进度事件）的插件请在简介里写明需要 `1.1.9` 或更新的版本；`bookSourceChange` 和 `annotationChange` 要 `1.1.10`，`bookFinished` 要 `1.1.11`。
- **朗读事件**：开始朗读、暂停、继续、朗读换到别的章、停止。公共字段里的章是**正在朗读的那章**，另有 `{ paused, ownVoice, voiceId? }`：`ownVoice` 表示在用本插件的音色，这时才有 `voiceId`。
  - 换音色、改倍速、翻页都会先停再开，这种不算停止；真正停止后约 1 秒才发 `ttsStop`。
  - 下一章没取到时宿主会自己重试，仍取不到就停在本章末尾、朗读还留着，发的是 `ttsPause`；读者再点播放接着进下一章，发 `ttsResume`。1.1.9 这时会结束朗读、发 `ttsStop`。
  - 听书（有声书）、`qingye.speech` 与音色试听不发。预热下一章可以在 `ttsStart` / `ttsChapterChange` 里做，清缓存放在 `ttsStop`。
- **书架事件**（墙钟 `20s`）：用户把书加入（含试读后保留）、移出书架，书架存好之后才发 `shelfAdd` / `shelfRemove`。公共字段之外有 `{ origin, started, chapterUrl?, addedAt? }`；没读过的书 `started` 为 `false`，`addedAt` 只在 `shelfAdd` 里有。
  - 本插件内容源的书都会收到；别的书源的书和本地书要另外声明 `bookshelf.list`。私密书籍、云同步、恢复备份和换源不发。
  - 本地书（`origin` 为 `local`）从 `1.1.11` 起才发：导入 TXT、EPUB、PDF 等文件，从 WebDAV、OPDS 书库下载，都算加入；重新导入已在书架上的同一个文件不算。
  - 收藏要同步到站点时，请在插件里记下待办：事件只投递一次，断网或超时不会重发。
- **进度事件** `progressSave`（墙钟 `20s`）：阅读进度写进本机之后发，字段有 `{ reason, origin, inShelf, chapterUrl?, chapterProgress, textOffset, textLength }`。
  - 换章、关书、退到后台马上发，同一章里最多约 `30` 秒一次；位置没变不发。`reason` 对应为 `chapterChange` / `close` / `background` / `reading`。刚换章时位置在新一章开头。
  - `chapterProgress` 是章内比例 `0`–`1`，读到最后一页为 `1`。`textOffset` / `textLength` 按字数算，不计标题、空白、插图和段评标记，换字号、换排版或开关段评都不变，适合拿去和站点对进度；划线的 `startOffset` 是另一套口径，不能混用。
  - `chapterUrl` 只给本插件内容源的书。PDF 与听书不发。
- **读完事件** `bookFinished`（墙钟 `20s`，能力标记 `capabilities.bookFinishedEvent`）：读者第一次读到最后一章的**末尾**时发，字段有 `{ origin, inShelf, status, finishedAt }`。
  - 每本书只发一次，再翻到末尾、追更后又读到新的末尾都不发；移出书架再加入的重新算。升级前就停在末章末尾的旧书不补发。
  - 连载书追平也会发。`status` 是书源给的连载状态原文（如「连载」「完结」，没有为空串），要区分「追平」和「读完全本」请看它。
  - 本地书、在线书、漫画、PDF 和文件排版的 EPUB 都会发，后台朗读念到末尾也算；听书和视频不发。
- **换源事件** `bookSourceChange`（需 `bookshelf.list`，墙钟 `20s`）：书架上的书换了书源、写好库之后发，字段有 `{ origin, previousBookUrl, previousOrigin, workId, previousWorkId }`，公共字段是换过之后的书。按 `bookUrl` 存了数据的插件在这里把旧地址改成新地址。私密书籍不发。
- **划线事件** `annotationChange`：划线、笔记、摘录增删改之后发，另有 `{ changes: [{ id, action, chapterIndex, origin }] }`，`action` 为 `add` / `update` / `delete`，`origin` 是这条线由谁画的（同 `getAnnotations`）。
  - 正在读的书需要 `annotations.read`；读者在「我的摘录」里改了别的书，要有 `annotations.list` 才收得到。
  - 只说是哪几条，不带原文和笔记，内容请再读一次。300ms 内的改动合成一次发。
  - 本插件自己增删改的不发给自己。云同步、恢复备份、删书、卸载插件带来的变化不发。

### 6.14 `subtitle`（外挂字幕数据源）

为听书/音频播放面板提供外部时间轴字幕（命中后无需加载本机 ASR 模型，未命中或失败时自动回退本地字幕识别）。

```json
"contributes": {
  "subtitle": {
    "id": "my_sub",
    "name": "外挂字幕源",
    "langs": ["zh", "en", "*"],
    "fetchHandler": "fetchSubtitle"
  }
}
```

- **入参**（CPU `4s` / 墙钟 `20s`）：`{ subtitleId, bookUrl, bookName, author, chapterIndex, chapterTitle, mediaUrl, lang, durationMs }`（`bookUrl`/`bookName`/`author`/`chapterTitle` 按 `bookshelf.read` 权限裁剪）。
- **返回值**：`{ cues: [{ startMs, endMs, text, speaker? }] }` 或直接返回数组（最多保留 `20,000` 条；`endMs` 缺失或 ≤ `startMs` 时默认按 `startMs + 3000` 处理；若提供 `speaker`，宿主会自动拼接为 `"<speaker>：<text>"`）。

### 6.15 `videoRefresh`（视频直链过期刷新）

配合 `qingye.video.player` 使用，为有时效签名的视频直链提供后台自动续签能力（仅 `runtime: "js"` / `"python"` 支持；纯 `html` 面板或未声明 `videoRefresh` 时，宿主会将 `state.expiring` 置为 `true` 并通过 `onStateChange` 通知面板调用 `video.player.updateTrackSource()`）。

```json
"permissions": ["video.playback", "network"],
"contributes": {
  "videoRefresh": {
    "handler": "refreshVideoUrl"
  }
}
```

- **必需权限**：`video.playback`。
- **触发时机**：曲目携带 `expiresAt` 时在到期前 `60` 秒（最短延迟 `1` 秒）自动触发，或在播放失败被判定为链接过期 / 鉴权失败（`expired` / `auth_required`）时自动触发。
- **入参**（CPU `4s` / 墙钟 `15s`）：`{ trackId, index, positionMs }`（`positionMs` 为当前播放进度毫秒数）。
- **返回值**：`{ url, headers?, expiresAt? }`（亦支持 `assetPath` / `dataPath` 或嵌套 `source` 对象，最多 `12` 个安全请求头；**注意 `expiresAt` 须为毫秒级时间戳**）。新地址同样经过 `domains` / SSRF 校验并无缝更新至当前播放器；若返回 `null` 或刷新失败，宿主将置 `state.expiring = true` 交由界面处理。

```js
export function refreshVideoUrl({ trackId, index, positionMs }) {
  const res = qingye.http.get('https://api.example.com/video/sign?id=' + encodeURIComponent(trackId));
  const data = JSON.parse(res.text);
  return {
    url: data.playUrl,
    headers: { Referer: 'https://video.example.com/' },
    expiresAt: Date.now() + 1800 * 1000 // 毫秒时间戳
  };
}
```

---

### 6.16 `bookCards`（书籍详情页信息卡）

在书籍详情页放一个入口，读者点开后由宿主用原生界面显示这本书的资料、评分、书评速览等。插件只返回数据，不用写 HTML；加载、空内容、失败重试、深色和字号都由宿主处理（仅 `runtime: "js"` / `"python"`）。

```json
"permissions": ["bookshelf.read", "network"],
"contributes": {
  "bookCards": [{ "id": "reviews", "title": "书评速览", "handler": "bookCard" }]
}
```

- `id`（最多 48 字符）、`title`（按钮上的字，最多 16 字符）、`handler` 都必填；每个插件最多 3 项。
- 读者点开才调用，打开详情页本身不会触发。关掉再点开显示上次的内容，不再调用；要新的由读者点右上角刷新。离开详情页后不保留。
- 卡片里的操作都调用同一个 `handler`，用 `reason` 区分。CPU `3s` / 墙钟 `30s`；声明了 `webview.verify` 时 `reason: "action"` 放宽到 `300s`。

```js
export async function bookCard(req) {
  // req: { cardId, reason, actionId?, bookUrl, bookName, author, sourceUrl, sourceName, inShelf, state, loaded? }
  if (req.reason === 'more') {
    const page = await loadReviews(req.state.bookId, req.state.page + 1);
    return { items: page.items, hasMore: page.hasMore, state: { ...req.state, page: req.state.page + 1 } };
  }
  if (req.reason === 'action' && req.actionId === 'all') {
    await qingye.ui.openPanel({ panel: 'assets/reviews.html', title: '全部书评', data: { bookId: req.state.bookId } });
    return null;
  }
  const book = await findBook(req.bookName, req.author);
  if (!book) return '没有找到这本书';
  return {
    title: book.name,
    subtitle: `${book.author} · 某某书城`,
    badge: '连载中',
    image: book.cover,
    blocks: [
      { type: 'metrics', items: [{ label: '评分', value: 8.7 }, { label: '书评', value: '3421' }] },
      { type: 'fields', items: [{ label: '更新时间', value: '昨天' }, { label: 'ISBN', value: book.isbn, copyable: true }] },
      { type: 'tags', items: ['玄幻', '升级'] },
      { type: 'text', title: '简介', content: book.intro, collapsed: true },
      { type: 'list', title: '热门书评', items: [{ title: '读者甲', badge: '9 分', content: '……', meta: '昨天 · 12 赞' }] }
    ],
    hasMore: true,
    actions: [{ id: 'shuffle', label: '换一批' }, { id: 'all', label: '查看全部', style: 'primary' }],
    state: { bookId: book.id, page: 1 }
  };
}
```

| `reason` | 什么时候 | 返回 |
| --- | --- | --- |
| `open` / `refresh` | 第一次打开（失败后重试也是）/ 点了刷新 | 整张卡。返回字符串或没有内容块的 `{ toast }` 时，把这句话显示在卡片中间，例如「请先登录」 |
| `more` | 点了「查看更多」；`loaded` 是列表已有的条数 | `{ items, hasMore?, state? }`，接在最后一个 `list` 块后面 |
| `action` | 点了底部按钮；`actionId` 是按钮的 `id` | 带 `blocks` 的对象换掉整张卡；字符串或 `{ toast }` 只提示一句；`null` 什么也不变 |

- **内容块**按 `blocks` 的顺序从上往下画，最多 20 块。数据为空的块和不认识的 `type` 跳过。

  | `type` | 内容 | 上限 |
  | --- | --- | --- |
  | `metrics` | `items: [{ label, value }]`，数字块 | 6 个，`value` 16 字符 |
  | `fields` | `title?`、`items: [{ label, value, copyable? }]`，键值行；`copyable` 时点一下复制 | 20 行，`value` 200 字符 |
  | `text` | `title?`、`content`、`collapsed?`；`collapsed` 时先显示 5 行，可展开 | 10000 字符 |
  | `tags` | `items: string[]` | 20 个，每个 16 字符 |
  | `list` | `title?`、`items: [{ title?, subtitle?, content?, meta?, badge?, image? }]`，`title` 与 `content` 至少一个 | 一次 50 条，合计 500 条 |

- `label` 最多 16 个字符，`badge` 最多 12 个字符，底部按钮最多 4 个、文字最多 12 个字符。`metrics` 与 `fields` 的 `value` 可以直接给数字。
- **都按纯文本显示**，HTML 标签会原样出现。图片只接受 `data:image/…;base64,` 与 `domains` 里网站的 https 地址，其他的不显示。
- `state` 可以是任意 JSON，原样带给下一次调用，适合放书的编号和翻页游标。`open` / `refresh` 没返回时清空，`more` 没返回时不变。
- 要做的事更复杂（输入、播放、海报墙）时，在按钮里用 `ui.openPanel` 打开网页面板：卡片先收起，读者返回后重新出现。
- 能力标记 `capabilities.bookCards`；旧宿主忽略这个扩展点。

## 7. CLI 工具、真机联调与参考示例

### 7.1 `qyplugin` 命令行工具

仓库自带零外部依赖的 [qyplugin.mjs](../tools/plugin-sdk/cli/qyplugin.mjs)（需 Node.js 18+）：

```bash
# 1. 初始化脚手架（runtime: js | python | html | declarative）
node tools/plugin-sdk/cli/qyplugin.mjs init ./my-plugin --runtime python --id io.example.myplugin

# 2. 校验清单、域名格式、权限匹配、设置与动作、扩展点字段、图标/面板/票样/assets 完整性、文件数与解压体积
node tools/plugin-sdk/cli/qyplugin.mjs validate ./my-plugin

# 3. 打包生成 .qyplugin 并输出体积与 SHA-256（自动忽略 .DS_Store / node_modules / __pycache__ / *.qyplugin）
node tools/plugin-sdk/cli/qyplugin.mjs pack ./my-plugin ./dist/my-plugin.qyplugin

# 4. 启动局域网开发服务（每次请求实时重新校验并打包，支持 --sign）
node tools/plugin-sdk/cli/qyplugin.mjs serve ./my-plugin --port 8765

# 5. 生成 Ed25519 签名密钥对（私钥文件名已加入 .gitignore，请妥善备份、切勿提交）
node tools/plugin-sdk/cli/qyplugin.mjs keygen ~/.qyplugin-keys

# 6. 签名打包 / 签名热重载联调
node tools/plugin-sdk/cli/qyplugin.mjs pack ./my-plugin ./dist/my-plugin.qyplugin --sign ~/.qyplugin-keys/qyplugin-signing-key.pem
node tools/plugin-sdk/cli/qyplugin.mjs serve ./my-plugin --port 8765 --sign ~/.qyplugin-keys/qyplugin-signing-key.pem

# 7. 查看私钥或公钥对应的 64 位 SHA-256 签名者指纹
node tools/plugin-sdk/cli/qyplugin.mjs fingerprint ~/.qyplugin-keys/qyplugin-signing-key.pub.pem
```

### 7.2 应用内插件调试台与热重载

在手机端「我的 › 插件管理」右上角菜单进入 **插件调试台**（`PluginDebug`）：

1. **一键热重载**：填入电脑 `qyplugin serve` 输出的局域网地址（如 `http://192.168.1.5:8765/plugin.qyplugin`），点击「热重载」即可跳过文件选择器直接覆盖安装并刷新运行会话。
2. **函数单步调用**：选中任意已安装插件，输入导出函数名与 JSON 入参，直接触发调用并查看返回结果（含二进制字节长度）。
3. **实时诊断指标**：
   - **运行指标**：会话常驻状态、累计调用次数、CPU 耗时、宿主 I/O 等待耗时、堆内存占用。
   - **控制台日志**：实时查看 `qingye.log.*`、JS `console.*` 与 Python `print()` 输出（自动脱敏常见凭据字段），并支持一键**导出日志**（经系统保存面板导出为 `plugin_debug_<id>_<ts>.log`）与**清空日志**。
   - **网络请求轨迹**：列出最近 80 次请求的方法、地址、状态码与耗时，点一条展开响应头；导出日志时一并导出。
     - **`qingye.http.*`**：重定向逐跳一行（`↪1`、`↪2`…），3xx 标出「重定向到」的地址；被白名单或内网检查拦下的那一跳也会记下错误；系统自己跟随了重定向时显示「最终地址」。
     - **宿主代发**（标 `[source.search]` / `[source.explore]` / `[source.cover]`）：`qingye.source.search / explore` 让书源引擎实际发出的请求——书源名、HTTP 或 WebView、状态码、错误阶段与响应头；封面代理只记失败的（地址与原因）。`source.search` 结束后控制台日志还有一行汇总：搜了哪些书源、返回几条、宿主请求几次、是否超时与 `notice`。搜索返回空时先看这里。
     - **脱敏**：地址去掉内嵌账号密码与 `#` 片段，`token`、`sign`、`password`、`session` 等凭据类查询参数只留参数名（值为 `[REDACTED]`），搜索词等普通参数保留；响应头里 Cookie / 授权类整值隐去，`Set-Cookie` 只留 Cookie 名。
   - **存储键名与 Cookie 名**：插件 KV 里有哪些键、各占多少、何时过期（最多列最大的 100 个），以及插件 Cookie 库里各域名下的 Cookie 名。只有名字，不显示也不导出内容。

插件管理页的卡片上会直接显示这个插件上一次调用的失败原因（下一次调用成功后消失），点它进入调试台。

> [!WARNING]
> **联调签名一致性**：如果手机上已安装过带签名的插件包，再用未签名的 `qyplugin serve` 热重载会被信任策略拒绝；开发期请统一使用无签名，或统一给 `serve` 传入同一把 `--sign` 私钥。

### 7.3 安装方式与参考示例

打包好的 `.qyplugin` 文件支持四种安装途径，都会进入同一份安装与权限审核预览（绝不静默安装）：

1. 在应用内「我的 › 插件管理」选择本地 `.qyplugin` 文件（支持一次多选最多 **50** 个安装包依次确认安装），或通过局域网 / HTTPS 链接安装；
2. 在系统文件管理、聊天应用中直接点开 `.qyplugin`，打开方式选择「万象轻页」；
3. 在其他应用中将 `.qyplugin` 分享给「万象轻页」；
4. 由声明 `plugin.manage` 的市场/合集类插件在用户点击时调用 `qingye.plugin.install(...)` 或 `qingye.plugin.openRoute("PluginInstall", { installUrl, sourceLabel })` 拉起带来源说明的宿主安装预览。

仓库在 [tools/plugin-sdk/examples](../tools/plugin-sdk/examples) 提供 **19** 个完整可打包运行的参考示例（含官方可选功能模块与社区开发示例）：

| 示例目录 | `runtime` | 演示能力与扩展点 |
| --- | --- | --- |
| [sample-js-podcast](../tools/plugin-sdk/examples/sample-js-podcast) | `js` | 播客收音机示例（`io.qingye.sample.podcast`）：`audio.playback` 主音频队列、RSS 2.0 订阅解析、离线体验电台、断点续播、倍速/快进快退/定时、锁屏播控、首页悬浮条与原生面板「回插件」 |
| [sample-js-reading-bgm](../tools/plugin-sdk/examples/sample-js-reading-bgm) | `js` | 听书/朗读背景音示例（`io.qingye.sample.readingbgm`）：纯离线 `audio.ambient` 多轨混音、阅读场景预设、默认跟随听书/朗读同步启停、`readerEvents` 按书自动匹配背景音、自定义混音方案与阅读器菜单快捷呼出 |
| [sample-html-whitenoise](../tools/plugin-sdk/examples/sample-html-whitenoise) | `html` | 极简纯前端后台白噪音示例（`io.qingye.sample.whitenoise`）：纯 HTML 面板直接调用 `window.qingye.audio.ambient` 四轨混音、关闭面板/锁屏保活与独立定时 |
| [sample-js-dict](../tools/plugin-sdk/examples/sample-js-dict) | `js` | 多文件 ES Module + HTML 卡片：`translation`、`readerActions`（`selection` & `menu`）、`tools`、`homeTabs`、`kv` 与 `annotations.write` |
| [sample-py-fb2](../tools/plugin-sdk/examples/sample-py-fb2) | `python` | 多文件 PocketPy 沙箱：`formatImporters`（`.fb2` 二进制解析）与 `contentProcessor`（中西文盘古排版） |
| [sample-html-pomodoro](../tools/plugin-sdk/examples/sample-html-pomodoro) | `html` | 纯离线 HTML 沙箱微应用：`tools`、`homeTabs`、主题 CSS 变量自适应、`window.qingye.kv` 与 `reader.addAnnotation` |
| [sample-html-source-discover](../tools/plugin-sdk/examples/sample-html-source-discover) | `html` | `source.read` 自定义榜单发现页：`homeTabs`（`page`）、书源切换、平台切换 / 菜单分组标签、发现菜单分区封面条、轮播、完整榜单分页、`openBook` 与 `openSearch` |
| [classic-ticket-styles](../tools/plugin-sdk/examples/classic-ticket-styles) | `declarative` | 官方经典票夹样式包（`io.qingye.ticket.classic`）：藏书卡、借书卡、车票三套纸质票面 |
| [sample-ticket-boarding](../tools/plugin-sdk/examples/sample-ticket-boarding) | `declarative` | 零代码零权限社区票样示例：登机牌与拍立得两套票面，演示自定义设置联动与 SVG 图标着色 |
| [online-booksource](../tools/plugin-sdk/examples/online-booksource) | `js` | 官方在线阅读与书源管理插件（`io.qingye.booksource`）：`sourceManager`、`preprocessImportHandler`、`actions`、`tools` 仪表盘面板、`qingye.source.*` |
| [official-cloud-sync](../tools/plugin-sdk/examples/official-cloud-sync) | `js` | 官方云同步可选插件（`io.qingye.cloudsync`）：`syncManager`、`actions`、`tools` 云同步工作台面板、`qingye.sync.*` |
| [official-account-login](../tools/plugin-sdk/examples/official-account-login) | `js` | 官方账号登录可选插件（`io.qingye.account`）：`accountManager`、`actions`、`tools` 账号中心工作台面板、`qingye.account.*` |
| [official-mimo-reading](../tools/plugin-sdk/examples/official-mimo-reading) | `js` | 官方 MiMo 朗读可选插件（`io.qingye.mimo`）：`mimoManager`、`actions`、`tools` MiMo 朗读工作台面板、`qingye.mimo.*` |
| [official-cast-reading](../tools/plugin-sdk/examples/official-cast-reading) | `js` | 官方多角色朗读可选插件（`io.qingye.castreading`）：`castManager`、`actions`、`tools` 多角色朗读工作台面板、`qingye.cast.*` |
| [official-ai-super-resolution](../tools/plugin-sdk/examples/official-ai-super-resolution) | `js` | 官方 AI 超分可选插件（`io.qingye.aisuperres`）：`aiSuperResManager`、`actions`、`tools` 工作台面板、`qingye.aiSuperRes.*` |
| [official-ai-colorization](../tools/plugin-sdk/examples/official-ai-colorization) | `js` | 官方 AI 着色可选插件（`io.qingye.aicolor`）：`aiColorManager`、`actions`、`tools` 工作台面板、`qingye.aiColor.*` |
| [official-ai-translation](../tools/plugin-sdk/examples/official-ai-translation) | `js` | 官方 AI 翻译可选插件（`io.qingye.aitranslate`）：`aiTranslateManager`、`actions`、`tools` 工作台面板、`qingye.aiTranslate.*` |
| [official-ai-subtitle](../tools/plugin-sdk/examples/official-ai-subtitle) | `js` | 官方 AI 字幕可选插件（`io.qingye.aisubtitle`）：`aiSubtitleManager`、`actions`、`tools` 工作台面板、`qingye.aiSubtitle.*` |
| [official-eye-turn](../tools/plugin-sdk/examples/official-eye-turn) | `js` | 官方眼动翻页可选插件（`io.qingye.eyeturn`）：`eyeTurnManager`、`actions`、`tools` 工作台面板、`qingye.eyeTurn.*` |

---

## 8. 常见问题与最佳实践

| 问题现象 / 报错 | 原因与解决方法 |
| --- | --- |
| 安装提示「扩展点需要声明对应权限」 | 对照 [3.4 节扩展点必需权限表](#扩展点必需权限表) 补齐权限（如 `placement: "selection"` 需 `reader.selection`，`contentProcessor` 需 `reader.content`）；打包前先跑 `qyplugin validate` 可提前拦截。 |
| `readerActions` 收到的 `bookName` / `selectedText` 为空串 | 宿主按权限裁剪上下文：读取书名/作者/章节名需声明 `bookshelf.read`，读取选中文字需声明 `reader.selection`。 |
| 报错「禁止访问局域网或本机回环地址」或域名解析被拦 | 目标是私网 IP、`localhost` / `.local`，或域名解析到了内网地址；确认确需访问局域网后，在 `permissions` 增加 `"network.lan"` 并将主机写入 `domains`。 |
| JS 报错 `Promise remained pending without timers` | QuickJS 沙箱无定时器事件循环。`qingye.*` 本身是同步 API，无需包装异步等待；若使用了 `async`，请确保函数内所有 Promise 都能在微任务队列内立即完成。 |
| HTML 面板里 `localStorage` 报错或数据刷新后丢失 | 沙箱 WebView 已关闭 `domStorageAccess`，请改用 `await window.qingye.kv.get/set(...)`（记得声明 `"storage"` 权限）。 |
| HTML 面板引入的 CSS/JS/图片报 403 | 静态资源必须放在 `assets/` 目录内（且扩展名在允许列表内、单文件 ≤ 16 MiB），不要引用外部 CDN、不要尝试通过相对路径访问 `data/` 或 `src/`。 |
| 在 HTML 面板用 `<audio>` 播放音频，关闭面板或锁屏后声音立刻中断 | WebView 销毁后会释放页面音频。请改用宿主原生托管接口 `window.qingye.audio.ambient.*`（背景音/白噪音）或 `window.qingye.audio.player.*`（播客/主音频），并在页面中监听 `onStateChange` 同步 UI。 |
| `audio.ambient.play` 报错「最多支持 4 条轨道」或「精确指定一项音源」 | 伴音同时最多叠放 4 条轨道，超出前请先调用 `stop(trackId)`；此外每条音轨的 `assetPath` / `dataPath` / `url` 必须三选一，不能同时传入多项。 |
| 播客播放后原生播放面板没有显示「回插件」按钮 | 调用 `audio.player.play` 时需同时传入包内 `panel` 路径（如 `"assets/index.html"`）或 `tabId`（对应 `contributes.homeTabs` 中的 `id`）。 |
| 并发搜索/抓图时模块全局变量丢失或互相看不到 | 并发调用会触发独立的临时溢出会话并在调用后销毁；跨调用持久化请始终使用 `qingye.kv` 或 `qingye.fs`（`data/`）。 |
| 升级时提示「签名者不同」或「不能降级」 | 已签名插件升级必须用同一私钥且版本号不低于当前已安装版本；开发阶段请保持签名方式一致，或在手机上先卸载旧版。 |
| `contentProcessor` 运行后章节里的插图或段评气泡消失 | 宿主用 `\uE000QYM_<idx>_\uE001` 保护内部标记，请勿使用过于宽泛的正则（如清除所有非打印/私有区字符）误删 `\uE000`–`\uE001`。 |
| `http.get` 传了 `maxBytes` 却仍在探测直播流/SSE 时卡住或报超出上限 | `truncateOnLimit` 默认为 `false`；必须显式传入 `truncateOnLimit: true`（或 `returnPartialOnTimeout: true`）才会进入 `requestInStream` 有界切片通道，单传 `maxBytes` 仅作为整包上限校验。 |
| HTML 面板调用 `ui.openUrl` / `ui.openPanel` / `ui.readText` / `ui.pickFile` / `plugin.install` / `video.player.play` / `ui.tabs.openSettings` 报非用户手势被拦截 | 这些受控交互接口受用户手势门禁保护，必须由点击/触摸触发，不要在页面初始化、定时器或后台推送回调中直接触发。打开类接口（`openBook`、`openPanel`、`video.player.play` 等）可在点击后 10 秒内的异步链里调用一次；同一次点击里已经打开过一次、或异步耗时超过 10 秒，都会被拦截。 |
| `plugin.install` 返回 `self_upgrade_forbidden` 或 `busy` | 宿主禁止插件通过 API 升级自身（请引导用户在插件管理页手动更新）；同一时间仅允许一个安装预览或系统交互弹窗，收到 `busy` 时请提示用户先完成当前弹窗。 |
| `video.player.setSpeed(0.5)` 生效后变成 `0.75` | 视频播放器倍速范围为 `0.75–3.0`（与音频播放器的 `0.5–3.0` 不同），低于 `0.75` 会自动钳位至 `0.75`。 |
| Wasm 编译或 `Memory.grow` 抛 `RangeError` / `CompileError` | 确认 `.wasm` 体积 ≤ `32 MiB` 且总内存未超出单会话 `64 MiB` 配额；当前引擎为单线程解释器，不支持 `Memory({ shared: true })`；HTML 面板中请勿使用 `eval` / `new Function`。 |
