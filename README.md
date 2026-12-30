# 译侧栏 · Translate Sidebar

译侧栏是一款面向 Microsoft Edge 的开源翻译扩展。它在浏览器右侧提供原生侧边栏，支持文本翻译、整页双语对照、划词气泡、PDF 阅读与翻译，以及截图 OCR。

[下载安装包](dist/edge-translate-sidebar-1.9.3.zip) · [安装](#安装) · [配置翻译服务](#配置翻译服务) · [隐私与数据](#隐私与数据)

## 界面预览

| 文本翻译 | 网页双语对照 |
| --- | --- |
| ![文本翻译界面](docs/screenshot-text.png) | ![网页双语对照界面](docs/screenshot-bilingual.png) |
| 快捷悬浮球 | PDF 阅读与翻译 |
| ![快捷悬浮球界面](docs/screenshot-ball-menu.png) | ![内置 PDF 阅读器界面](docs/screenshot-pdf-reader.png) |
| 设置页面 | 截图翻译 |
| ![设置页面](docs/screenshot-options.png) | ![截图翻译界面](docs/screenshot-pdf.png) |

> 预览图使用本地模拟翻译服务；实际使用时可自由选择已配置的翻译服务。

## 功能

- **右侧侧边栏**：点击工具栏图标或按 `Alt+Shift+T` 打开，可与当前浏览器窗口配合使用。
- **文本翻译**：自动检测或指定源语言，按 `Ctrl+Enter` 快速翻译，一键复制译文。
- **整页翻译**：支持“双语对照”和“仅翻译”。双语模式把译文显示在原文下方，提供 13 种译文样式；可切换显示模式、查看进度、取消任务或恢复原网页。
- **悬浮球**：在普通网页右下角快速翻译或恢复当前页面，悬停后展开侧边栏、显示模式、划词气泡和设置入口；可拖动并记住位置。
- **划词翻译**：侧栏打开时，选中的文字直接送入侧栏翻译；侧栏关闭时，可用小“译”按钮、默认双击空格或自动翻译模式显示译文气泡。气泡和按钮均可拖动。
- **PDF 阅读**：内置 PDF.js 阅读器，可打开本地 PDF、当前标签页 PDF 或 PDF 网址；支持选中文字翻译、拖放本地文件，以及从 Edge 的 PDF 页面右键转到内置阅读器。
- **截图 OCR 翻译**：截取当前可见区域，或在侧栏中粘贴截图，框选文字区域后识别并翻译；OCR 结果可先修改再翻译。支持 Windows 本地 OCR、RapidOCR、OCR.space 和 OpenAI 兼容视觉模型。
- **网页版翻译小窗**：可将 Google 翻译、DeepL、百度翻译等网页版作为独立窄窗打开，并管理与当前待翻译文字相关的网址模板。
- **本地存储**：设置、服务配置、API Key 和翻译缓存只保存在本机浏览器中，不启用云同步。

## 安装

1. 下载 [`edge-translate-sidebar-1.9.3.zip`](dist/edge-translate-sidebar-1.9.3.zip)，解压到一个**固定且不会随意移动或删除**的文件夹。解压后应能直接看到 `manifest.json`、`sidepanel.html` 等文件。
2. 在 Edge 地址栏打开 `edge://extensions/`，开启**开发人员模式**。
3. 点击**加载解压缩的扩展**，选择刚才解压出的文件夹。
4. 点击工具栏的扩展图标，将**译侧栏**固定到工具栏；点击图标即可打开右侧侧边栏。
5. 打开设置页，按需配置语言、显示模式、翻译服务或 OCR 服务。

提示：

- 要使用 Edge 自带的 PDF 阅读器右键打开本地 `file://` PDF，请在 `edge://extensions/` → 译侧栏 → 详细信息中开启**允许访问文件网址**。也可以直接在扩展的 PDF 阅读器中选择本地文件。
- 在 `edge://extensions/shortcuts` 可修改打开或关闭侧栏的浏览器快捷键。
- 升级时请把新版本解压覆盖到原文件夹，然后在扩展管理页点击**重新加载**，并刷新已经打开过旧脚本的标签页。Edge 未打包扩展的 ID 与文件夹路径相关，更换目录会被视为另一个扩展，原有设置和密钥不会自动迁移。

### 可选：本地 OCR 组件

浏览器扩展本身不内置 OCR 引擎。截图翻译不安装本地组件也可以使用 OCR.space 或 AI 视觉模型，但截图会上传到对应服务。偏好离线识别时，可使用以下本地方案：

**Windows 本地 OCR（免费，默认启用）**

1. 双击解压目录中的 `ocr-helper\start-windows-ocr.cmd`，保持弹出的助手窗口开启。
2. 在设置页的“OCR 识别”中选择 Windows 本地 OCR。
3. 如需登录后自动在后台启动，双击一次 `ocr-helper\install-windows-ocr-autostart.cmd`；停止或移除自启请运行 `ocr-helper\remove-ocr-autostart.cmd`。

**RapidOCR（开源，可离线）**

1. 安装 Python 3.9 或更高版本，然后在命令行执行 `pip install rapidocr_api`。
2. 双击 `ocr-helper\start-rapidocr-api.cmd`，在设置页选择 RapidOCR 本地服务。
3. 如需自动启动，可双击 `ocr-helper\install-rapidocr-autostart.cmd`；停止或移除自启请运行 `ocr-helper\remove-ocr-autostart.cmd`。

RapidOCR 首次运行可能需要联网下载模型，之后可离线使用。本地 OCR 服务只监听本机地址，不接受外部网络访问。

## 通过 GitHub Packages 安装

项目同时以 [`@ultahzhao/edge-translate-sidebar`](https://github.com/UltahZhao/edge-translate-sidebar/pkgs/npm/edge-translate-sidebar) 发布到 GitHub Packages。需要 Node.js 20+，以及一个具有 `read:packages` 权限并已获仓库访问授权的 GitHub 令牌。

```powershell
npm login --scope=@ultahzhao --registry=https://npm.pkg.github.com
npm install @ultahzhao/edge-translate-sidebar --registry=https://npm.pkg.github.com
```

安装后可直接加载 `node_modules/@ultahzhao/edge-translate-sidebar/extension`，或使用包内的 `dist/edge-translate-sidebar-1.9.3.zip`。npm 包包含扩展源码、安装包、README 和许可证，不包含测试、截图或第三方 PDF.js 存档。

维护者可以通过仓库的 Actions 页面手动运行 `Publish package to GitHub Packages`，或发布 GitHub Release 自动触发同一工作流。

## 配置翻译服务

扩展默认提供**微软翻译（免费）**、Google 翻译免费接口和 MyMemory。在设置页的“翻译服务”中点击相应服务的**编辑**，填写配置后可以先点**测试连接**，再保存并启用。也可以添加 OpenAI 兼容接口或自定义 HTTP 接口。

| 服务 | 需要填写 | 说明 |
| --- | --- | --- |
| 微软翻译（免费，默认） | 无 | 使用 Edge / 必应的免费翻译接口，无需 API Key；公共端点可能限流。 |
| Google 翻译（免费接口） | 无 | 使用 Google 的免费网页接口，可能限流；能否访问取决于网络环境。 |
| MyMemory（免费） | 可选邮箱 | 无需 API Key；不支持自动检测源语言，请手动指定，适合短文本。 |
| DeepL（API） | API Key、套餐 | 需在 [DeepL 开发者后台](https://www.deepl.com/pro-api) 创建 Key。 |
| 百度翻译（开放平台） | AppID、密钥 | 需在[百度翻译开放平台](https://fanyi-api.baidu.com/)创建文本翻译应用。 |
| 有道智云 | App Key、App Secret | 需在[有道智云](https://ai.youdao.com/)创建文本翻译应用。 |
| LibreTranslate | 接口地址、可选 API Key | 可使用公共实例，也可填写自建或局域网实例。 |
| OpenAI 兼容接口 | Base URL、模型名称、API Key | 支持 DeepSeek 等兼容服务及本地 Ollama；可能产生模型费用。 |
| 自定义 HTTP 接口 | 接口地址及请求配置 | 支持 GET/POST、JSON/表单请求体、自定义请求头、文本占位符和响应取值路径。 |

- **测试连接**会实际请求一次所选服务，部分服务可能计费。
- OpenAI 兼容接口的 Base URL 通常以 `/v1` 结尾，例如 DeepSeek 可填写 `https://api.deepseek.com/v1`、模型 `deepseek-chat`。本地 Ollama 可填写 `http://localhost:11434/v1`，API Key 可留空。
- 自定义接口的请求体和请求头可使用 `{text}`、`{source}`、`{target}` 占位符，响应取值路径示例：`data.translatedText`。
- 服务配置和 Key 只保存在本机，扩展只会把 Key 发送到对应的服务地址。

## 使用说明

### 翻译网页

1. 打开普通 `http://` 或 `https://` 网页。
2. 在侧边栏“网页翻译”中选择源语言、目标语言、显示模式、译文样式和翻译服务，然后点击**翻译当前网页**；也可以直接点击悬浮球主图标。
3. 翻译过程中可查看进度或取消；完成后可切换显示模式，或点击**恢复原网页**。

整页翻译只处理点击时页面中已经存在的文本，滚动后懒加载的内容需要再次触发。`edge://` 内置页、扩展商店、其他扩展页面等不允许注入脚本的页面无法进行整页翻译。代码块、输入框以及标记为不翻译的内容会被跳过。重复文本和同一页面的译文会优先复用本机缓存。

### 划词与悬浮球

- **侧栏已打开**：选中文字会直接进入侧栏“文本翻译”并自动翻译；每次选中都会请求所选服务，请注意 API 用量。可暂时关闭悬浮球的划词气泡，或收起侧栏。
- **侧栏未打开，默认模式**：选中文字后出现小“译”按钮，点击后显示译文气泡。
- **双击空格或自定义快捷键**：在设置页“快捷键”中配置；默认选中文字后连按两次空格即可翻译。
- **自动模式**：在设置页“通用”中选择选中文字后自动翻译。
- **右键菜单**：选中文字后右键，选择“用译侧栏翻译所选文字”，侧栏会打开并翻译。
- 划词气泡只作用于 `http/https` 顶层页面及扩展内置 PDF 阅读器，不处理输入框、可编辑区域或浏览器内部页面。

### PDF 阅读与翻译

1. 在侧栏打开“PDF 阅读”页签。
2. 选择**打开本地 PDF**、**打开当前标签页 PDF**，或输入 PDF 网址后打开。
3. 阅读器打开后，点击工具栏的**打开译侧栏**。之后在 PDF 文字层上选中文字，侧栏打开时会直接送入侧栏翻译；侧栏关闭时可使用小“译”按钮、双击空格或译文气泡。
4. 工具栏还提供**打开本地 PDF**，阅读器页面支持直接拖入本地 PDF。

在 Edge 自带的 PDF 页面（包括嵌套在网页中的 PDF）上，也可以选中文字后右键，选择**用「译侧栏」打开**，用内置阅读器打开并使用侧栏翻译。

说明：

- 内置阅读器基于随扩展分发的官方 PDF.js 构建，可处理官方阅读器支持的翻页、缩放、搜索、下载、打印和密码输入等操作。PDF 阅读资源均从扩展本地加载。
- 本地 PDF 只在本机读取和解析；远程 PDF 由阅读器向原网址请求，仍受该网站的登录状态和跨域规则约束。
- 扫描版 PDF 或图片型 PDF 没有可选的文字层，请使用截图翻译。

### 截图翻译

1. 在侧栏切换到“截图翻译”，让需要翻译的内容显示在当前视口中。
2. 点击**截取当前可见区域**，然后在侧栏截图上拖动框选要识别的局部；也可以点击**粘贴截图**，或在侧栏按 `Ctrl+V` 粘贴其他截图工具的图片。
3. 点击**识别并翻译所选区域**。识别结果可以修改后再翻译或重新翻译；只会识别并发送所选区域。
4. 截图只保存在当前侧栏内存中，不写入磁盘。

### 网页版翻译小窗

在“文本翻译”页底部或设置页的网页版翻译入口中，可以打开 Google 翻译、DeepL、百度翻译等网站的独立窄窗。窄窗不是嵌入侧栏的 iframe，能够保留目标网站自身的登录和交互功能。可在设置页管理网址模板，模板支持 `{text}`、`{textRaw}`、`{sl}`、`{tl}`、`{url}`、`{urlRaw}`、`{title}` 等占位符。

## 隐私与数据

- 本扩展没有自己的服务器，也不提供账号、会员、云同步、统计或遥测功能。
- 设置、服务配置、API Key 和网页翻译缓存保存在本机的 `chrome.storage.local`，不会自动同步到其他设备。API Key 以明文形式保存在浏览器扩展存储中，请勿在共享浏览器配置中保存敏感密钥。
- 只有以下操作会产生网络请求：
  - 翻译文本、测试连接或翻译网页时，待翻译文本会发送到你选择的翻译服务或自定义接口。
  - 使用在线 OCR 时，所选区域图片会发送到 OCR.space 或你配置的视觉模型接口；使用 Windows 本地 OCR 或 RapidOCR 时，图片只发送到本机服务。
  - 打开远程 PDF 时，阅读器会向该 PDF 的原网址发起请求。
  - 打开网页版翻译时，浏览器会访问你选择的翻译网站。
- 划词气泡只在你选中文字后读取选区，并通过扩展后台调用你配置的翻译服务；关闭划词气泡后，不再触发划词翻译。
- 扩展申请的权限用于显示侧边栏、保存设置、在用户操作后处理当前网页和选区、提供右键菜单、读取标签页信息、定位网页版翻译窗口，以及按需读写剪贴板。扩展不会申请下载、调试或网页请求监听权限，也不加载远程脚本。
- Windows OCR 助手源码位于 `extension/ocr-helper/`，只监听 `127.0.0.1`，可自行审阅。

## 项目结构

```text
extension/          可直接加载的扩展源码
  ocr-helper/       本地 OCR 助手、启动与自启动脚本
tests/              单元测试、端到端测试与测试夹具
docs/               界面截图
dist/               可下载的扩展安装包
vendor/             PDF.js 官方发行包存档
LICENSE             MIT 许可证
```

本地开发需要 Node.js 20+。运行测试：

```powershell
node tests/lib.test.mjs
node tests/e2e.mjs
```

`tests/e2e.mjs` 会启动独立的无头 Edge 实例，使用本地模拟翻译服务和临时浏览器配置，不读取日常浏览资料；本机需要安装 Edge。

## 许可

本项目代码以 [MIT License](LICENSE) 开源。

内置的 PDF.js 来自 Mozilla，按 Apache-2.0 许可分发，许可证见 [`extension/pdfjs/LICENSE`](extension/pdfjs/LICENSE)。`vendor/` 中保存的是未打包进扩展的官方发行包存档。
