# 本地 PDF.js 阅读器 + 划词翻译实施方案（v1.9.0 候选）

> 目标：在扩展自己的 PDF.js 阅读器里，像普通网页一样划词——侧栏打开时划词直接进入侧栏「文本翻译」；侧栏关闭时复用现有的小「译」按钮、双击空格快捷键、译文气泡、拖动等完整组件。
> 本文是设计文档，尚未开始代码实现；当前版本仍为 v1.8.4。
>
> **实施状态（2026-12-30，v1.9.0 已实现并交付）**：按「内嵌官方 PDF.js viewer」方案完成，以下为与初版设计不同的实际落地细节——
> - PDF.js 版本为 **6.5.438**。npm 的 `pdfjs-dist` 包从 4.x 起不再带 `viewer.html`，因此改用 GitHub Release 的 `pdfjs-6.5.438-dist.zip`（SHA-256 `fcbe9ba21d9911843e3502adc178a7f549a524a4055f887bedc942e5490c6ba1`）；`vendor/` 存档了发行包与 npm tgz。
> - `extension/pdfjs/` 只保留 `en-US` / `zh-CN` 两种界面语言（并裁剪 `locale.json`），不打包 source map、示例 PDF、调试器、types；`build` 保留非压缩的 4 个 `.mjs`。
> - `viewer.mjs` 有两处最小补丁：① `validateFileURL` 对 `chrome-extension://` 来源提前放行（否则远程 `?file=` 全部被拒）；② `AppOptions` 的 `defaultUrl` 由 `compressed.tracemonkey-pldi-09.pdf` 改为空字符串（否则无 `?file=` 时会请求已裁剪的示例 PDF，落地页出现 404/`ResponseException`）。
> - 官方 v6 viewer 加载失败时只在 console 报错、没有可见错误框，`pdf-viewer-bridge.js` 监听 `documenterror` 显示红色 toast 补足。
> - 侧栏最终仍是 **4 个页签**：用户确认去掉「翻译服务」页签（相关功能已在设置页），第 4 个改为「PDF 阅读」；侧栏里重复的服务列表/三个编辑对话框（HTML/CSS/JS）一并移除，缺服务时打开 `options.html#providers`（设置页新增 hash 直达）。
> - 划词文本清理按计划实现为 `normalizeViewerSelectionText()`：跨行合并、英文补空格、行尾连字符合并、中文直接拼接；只作用于阅读器模式。
> - **v1.9.1 补充（2026-12-30）**：按用户后续要求新增三条 PDF 入口与修复——① Edge 默认 PDF 阅读器（含本地 `file://`）与把 PDF 嵌在 iframe 的规格书网页（如立创商城）的右键菜单新增「用「译侧栏」打开」；② 本地 `file://` PDF 通过 `?tsbOpen=` 由阅读器页 XHR 读取（需开启「允许访问文件网址」，`viewer.html` meta CSP `connect-src` 增加 `file:`；清单 CSP 不变）；③ 落地页移入 `#mainContainer` 内复用官方拖放，并加 window 级拖放兜底。验证：lib.test 13/13；E2E 311 项（真实探测 313 项）全部通过；另在隔离无头 Edge 的真实内置 PDF 阅读器场景中打开用户本地 GD32F470 手册（125 页）验证菜单处理函数解析与 `?tsbOpen=file…` 阅读器加载成功（655 个文字层 span）。
> - **v1.9.2 补充（2026-12-30）**：修复右键「用「译侧栏」打开」后侧栏未自动出现。根因是 Edge 内置 PDF 阅读器（含立创商城 iframe 里的 PDF 阅读器）在 `contextMenus.onClicked` 中给的是虚拟 tab（`id=-1`、无 `windowId`），v1.9.1 异步查窗口后才调用 `sidePanel.open()`，点击的用户手势已失效。修复为：菜单项 id 携带窗口 id（随焦点重建，SW 冷启动后仍有效），点击回调里同步调用 `sidePanel.open({ windowId })`；右键项打开的阅读器 URL 追加 `&tsbMenu=1`，若侧栏仍未开，阅读器页显示一键打开提示。验证：lib.test 13/13；E2E 313 项（真实探测 315 项）通过；注意 `Runtime.evaluate` 无法模拟 `sidePanel.open` 所需的真实用户手势，所以 E2E 不能直接断言弹出；**2026-12-30 已在可见的隔离 Edge 159 中用真实鼠标右键 + 真实键盘菜单操作实测通过**：从 Edge 内置 PDF 阅读器打开本地 `file://` 的 `tests/fixtures/sample-text.pdf`，真实右键弹出原生菜单 →「译侧栏 · Translate Sidebar」→「用「译侧栏」打开」→ 右侧译侧栏自动弹出（`getContexts` 的 SIDE_PANEL=1），同窗口新标签页以 `?tsbOpen=file…&tsbMenu=1` 打开内置阅读器并加载 2 页/7 个文字 span；关闭侧栏与阅读器、等待 45 秒确认 Service Worker 已休眠（CDP 目标列表无 `service_worker`）后重复同一操作仍成功（冷启动有效）。截图：`docs/screenshot-v192-real-edge-verify.png`。立创商城 iframe 规格书页共用同一 `handleMenuClick`，但需联网/登录，本轮未重复做原生菜单点击。
> - 验证结果：`tests/lib.test.mjs` 13/13；`tests/e2e.mjs` 296 项断言全部通过（v1.9.0 当时）；带真实网络探测时 298 项全部通过。实际包大小、文件数、SHA-256 与功能说明以 [README.md](../README.md) 顶部为准。

## 1. 结论

**可行，而且划词组件大部分可以直接复用。**

原因：PDF.js 会把 PDF 的文字画成一层绝对定位的 DOM `<span>`（text layer，盖在 canvas 上方），浏览器原生的 `window.getSelection()`、`Range.getBoundingClientRect()`、`selectionchange` 对它能像普通网页一样工作。当前 `selection-ball.js` 正是基于这三样东西，所以不需要另写一套划词 UI。

主要工作量集中在三件事：

1. 把 PDF.js 引擎/阅读器作为**扩展自己的页面**打包进来（离线、无新权限）。
2. 给 `selection-ball.js` 加一个 **PDF 阅读器模式**（隐藏悬浮球，保留划词小按钮/气泡/快捷键；修一个滚动容器差异）。
3. 提供**把 PDF 交给这个阅读器打开**的入口（本地文件、当前标签页 PDF、PDF 链接），并在侧栏加一个「PDF 阅读」页签。

Edge 自带的 PDF 阅读器是浏览器保护页面，扩展无法注入脚本、也监听不到它的 DOM 选区；要自动划词进侧栏，必须换成扩展自己的阅读器。当前的「右键翻译所选文字 / 复制后用读剪贴板 / 截图 OCR」继续保留作为不退出的方案。

## 2. 总体架构

```text
Edge 窗口
├─ 侧边栏 sidepanel.html（保持打开）
│    ▲ chrome.storage.session.pendingSelection（现有 TSB_SEND_SELECTION_TO_PANEL 流程）
│    │
└─ 新标签页：扩展自己的 PDF 阅读器
     chrome-extension://<id>/pdfjs/web/viewer.html?file=<PDF 地址>
     ├─ PDF.js（本地打包，worker / cmaps / fonts 都在扩展内）
     ├─ text layer：DOM <span> ← window.getSelection() / Range
     └─ selection-ball.js（复用；PDF 阅读器模式下隐藏悬浮球）
          ├─ 侧栏已打开 → 选区文字直接进侧栏并自动翻译（现有逻辑）
          └─ 侧栏未打开 → 小「译」按钮 / 双击空格 / 自动模式 / 气泡 / 拖动（现有逻辑）
```

侧栏是按窗口常驻的：在同一窗口里新开 PDF 阅读器标签页，侧栏不会关闭。因此用户先点阅读器里的「打开译侧栏」（或扩展工具栏图标）打开侧栏，之后在 PDF 里每次划词都会直接填入侧栏并翻译。

## 3. 复用 `selection-ball.js` 需要做的最小改动

`selection-ball.js` 目前通过 `manifest.content_scripts` 注入普通网页，但它的代码没有依赖 content script 专属 API（只用了 `chrome.runtime`、`chrome.storage`、DOM），**扩展自己的页面也可以直接 `<script src>` 加载它**。需要处理以下差异：

| 问题 | 现状 | 处理 |
| --- | --- | --- |
| 悬浮球在 PDF 页无意义/会报错 | `buildUi()` 总会创建 `#tsb-ball`、图标条；主图标点击会调 `TSB_TOGGLE_PAGE_TRANSLATION`，对扩展页面注入整页翻译脚本没有意义；侧栏图标依赖 `sender.tab` | 在 `<html data-tsb-viewer="pdf">` 上打标记；`buildUi()` 末尾在阅读器模式下把 `#tsb-ball`、`#tsb-rail-side`、`#tsb-panel` 设为 `hidden`（或跳过创建）。划词小按钮、译文气泡、快捷键不受影响。 |
| 侧栏状态广播收不到 | `background.js` 的 `broadcastPanelState()` 用 `chrome.tabs.sendMessage(tab.id, {type:'TSB_PANEL_STATE'})`，只能到达 content script，扩展页面里的 `selection-ball.js` 收不到 | 主流程不依赖它：`handleStableSelection()` 每次划词都会调 `TSB_GET_SELECTION_CONTEXT` 重新查 `panelOpen`（现有代码第 871 行附近）。可再加一条 `chrome.runtime.sendMessage` 广播给扩展页面（可选，主要给阅读器工具栏显示状态用）。 |
| 双击空格兜底翻页用 `window.scrollBy` | `scheduleSpaceFallbackScroll()`（第 755–760 行）滚动的是 window | PDF.js 官方 viewer 的滚动容器是 `#viewerContainer`（不是 window）。阅读器模式下把兜底滚动改为 `document.querySelector('#viewerContainer')?.scrollBy(...)`，其余按键逻辑不动。 |
| 打开侧栏按钮依赖 `sender.tab` | 后台 `TSB_OPEN_SIDE_PANEL` 从 `_sender?.tab?.windowId/tabId` 取窗口；从扩展页面发消息时 `sender.tab` 可能为空 | 阅读器工具栏的「打开译侧栏」按钮直接调用 `chrome.sidePanel.open({ windowId })`（扩展页面有 sidePanel 权限，且在点击手势中调用）；或给后台加 `fallback: chrome.tabs.query({active:true,lastFocusedWindow:true})`。 |
| 划词直接进侧栏 | `handleStableSelection()` 发送 `TSB_SEND_SELECTION_TO_PANEL` → 后台 `publishPendingSelection(_sender?.tab, text)` → 写 `chrome.storage.session.pendingSelection` → 侧栏 `storage.onChanged` 消费并自动翻译 | **无需修改**。`publishPendingSelection()`（background.js 第 97 行）对 `tab=null` 已有兜底，`tabId/windowId` 为 null 也能工作；侧栏只关心 `text`。 |
| 划词文字里的 PDF 换行 | `readSelectionInfo()` 直接取 `selection.toString()`，保留换行和行尾连字符 | 可选优化：PDF 模式下把 `-\n` 合并、把跨行空白折叠成单个空格后再发给翻译服务；需单独测中英文换行。MVP 可先不做，仅做长度限制（现有 12000 字上限）。 |

划词小按钮的默认位置、译文框锚点、拖动、双击空格快捷键、自动翻译模式等**全部沿用现有实现**，PDF 模式不需要重写。

## 4. PDF.js 的打包方式

### 4.1 推荐：内嵌官方 viewer（最快得到稳定的文字选择）

把 `pdfjs-dist` 的预编译文件按原目录结构放进 `extension/pdfjs/`：

```text
extension/pdfjs/
├─ build/pdf.mjs, pdf.worker.mjs（或 .min 版本）
├─ web/viewer.html, viewer.mjs, viewer.css, pdf_viewer.mjs, pdf_viewer.css, ...
├─ cmaps/            （CJK 等字体映射）
├─ standard_fonts/   （标准 14 字体，缺失会回退）
├─ wasm/、image_decoders/、iccs/（新版本 PDF.js 可能需要）
└─ LICENSE           （Apache-2.0，必须随包附带）
```

- 阅读器页面直接打开 `chrome-extension://<id>/pdfjs/web/viewer.html?file=<encodeURIComponent(pdfUrl)>`。
- 官方 viewer 已自带：翻页、缩放、搜索、旋转、文本图层（可选中）、密码输入、下载等；文本层是经过长期验证的，尤其多栏、旋转文字的选区定位比自己写稳。
- 本地 PDF：viewer 自带「打开文件」按钮（`<input type=file>`）和拖放；在扩展页面里选择本地文件不需要 `file://` 主机权限。
- 需要改两处：
  1. 在 `viewer.html` 的末尾加上 `../../selection-ball.js`，并在 `<html>` 或 `<body>` 加 `data-tsb-viewer="pdf"` 标记（因 MV3 CSP 不能用内联脚本，用 HTML 属性最省事）。
  2. 加一个很小的 `pdf-viewer-bridge.js`（在 `viewer.mjs` 之后加载）：给工具栏加「打开译侧栏」按钮并调用 `chrome.sidePanel.open`（可选「译侧栏」状态提示）。
- 版本要**固定**（例如 `pdfjs-dist@4.x` 的 ESM/legacy 构建），把 `pdf.mjs`、worker、cmaps、standard_fonts 等一起随扩展打包，不运行时联网。
- 体积会从现在的约 0.12 MB 增加到**数 MB 量级**（以实际选用的版本和文件为准），zip 打包时间与 README 里的包信息随之更新。

### 4.2 备选：用 pdfjs-dist API 自建极简阅读器

只引入 `build/pdf.mjs`、`pdf.worker.mjs`、cmaps、standard_fonts，然后自己写约 200–300 行：

- `getDocument({ url/data, isEvalSupported: false, ... })` → 逐页建 `<canvas>` + `.textLayer` 容器；
- 用 PDF.js 的 `TextLayer`（v4+ 导出）或 `page.getTextContent()` + 复制官方 `text_layer_builder.css` 生成文字层；逐页用 `IntersectionObserver` 懒渲染；
- 自建页码/缩放/「打开文件」工具栏和密码输入。

优点：体积略小、CSP 完全可控、UI 更统一。缺点：文本层缩放/旋转/多栏的对齐和选区要自己踩坑，实现与测试成本更高。**建议先用 4.1 的官方 viewer 跑通。**

### 4.3 CSP / Worker / WASM 注意点（必须实测）

- MV3 扩展页面默认 CSP 是 `script-src 'self'; object-src 'self'`；PDF.js 的 worker 从扩展内 URL 加载，通常没问题。
- 新版 PDF.js 某些解码器/WASM 需要 `wasm-unsafe-eval`：若控制台报 CSP 拒绝 WebAssembly，在 manifest 里加：
  `"content_security_policy": { "extension_pages": "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'" }`（只加这一项，不放开 `unsafe-eval`）。
- 如果 PDF.js 走 `new Function` 路径报 CSP 错：用 `getDocument({ isEvalSupported: false })`；官方 viewer 需要在启动选项里关闭 eval（可用 legacy 构建或调整 `AppOptions` 默认值，需实测确认）。
- 在隔离 Edge 的 E2E 里开启 console 错误捕获，确保 worker 加载、字体/cmaps 读取、翻页、缩放、划词都没有 CSP 报错。

### 4.4 当前环境的现实阻塞

本次检查发现：当前执行环境访问 npm registry 超时、jsDelivr / unpkg / GitHub raw 均连接失败。**真正开始实现前，需要先拿到 pdfjs-dist 的压缩包**，可选：

- 你在本机用 Edge 访问 npm / GitHub 下载 `pdfjs-dist` 包（npm publish 的 tgz 或 GitHub Release 的源码包）放进项目目录，例如 `edge-translate-sidebar/vendor/pdfjs-dist-<version>.tgz`；或
- 恢复当前环境的网络后由我下载并校验版本/许可证。

下载后不需要构建工具，直接解压拷贝到 `extension/pdfjs/` 即可。

## 5. 打开 PDF 的入口设计

用户无法用扩展替换 Edge 原生 PDF 处理方式，所以由用户选择「用译侧栏的阅读器打开」。建议的入口（按实现优先级）：

1. **侧栏新增「PDF 阅读」页签**（5 个页签，侧栏 `.tabs` 的 `grid-template-columns: repeat(4,1fr)` 改成 5 列；内容：
   - 「打开本地 PDF」→ 在当前窗口新标签页打开 `pdf-viewer.html`（阅读器里点「打开文件」选本地 PDF；也可在阅读器 landing 页直接显示文件选择按钮）；
   - 「打开当前标签页 PDF」→ `chrome.tabs.query` 取当前标签页 URL，若是 `http(s)` 的 PDF（URL 以 `.pdf` 结尾/包含 `.pdf?` 等）就以 `?file=` 打开；不确定时也允许尝试，PDF.js 加载失败时显示错误；
   - 「输入 PDF 网址打开」输入框 + 按钮。
   - 说明扫描版 PDF（没有文字层）请继续用「截图翻译」。
2. **阅读器工具栏**：「打开译侧栏」按钮（调用 `chrome.sidePanel.open({ windowId })`）；可选显示侧栏是否打开。
3. **右键菜单**：链接上右键「用译侧栏 PDF 阅读器打开链接」，用 `targetUrlPatterns: ['*://*/*.pdf', '*://*/*.pdf?*', '*://*/*.pdf#*']` 只在 PDF 链接出现；点击后 `chrome.tabs.create({ windowId, url: viewerUrl })`。
4. （可选）当前标签页就是 Edge 内置 PDF 阅读器时，侧栏「PDF 阅读」页的「打开当前标签页 PDF」可直接用该标签页的 URL 重新在扩展阅读器里打开。

为了让「打开译侧栏」后侧栏不消失，PDF 阅读器新标签页应使用**同一个窗口**（`chrome.windows.getCurrent()` 的 windowId，`chrome.tabs.create({ windowId, ... })`）。

现有「截图翻译」页继续保留，可用于扫描版 PDF；不改变它的行为。

## 6. 数据流：划词直接进侧栏（现有代码已验证一半）

```text
1. 用户在扩展 PDF 阅读器中打开 PDF，并让侧栏保持打开。
2. 用户在 PDF 文字层上拖选 → 触发 document selectionchange。
3. selection-ball.js 的 onSelectionChange() → 320ms 稳定 → handleStableSelection()。
4. TSB_GET_SELECTION_CONTEXT → background.isSidePanelOpen() → true。
5. TSB_SEND_SELECTION_TO_PANEL → background.publishPendingSelection(tab 或 null, text)
   → chrome.storage.session.set({ pendingSelection })。
6. sidepanel.js 的 chrome.storage.onChanged(session) → handlePendingSelection()
   → 填入「文本翻译」输入框 → doTranslate() → 结果卡片。
```

这条链路与当前普通网页打开侧栏时的路径完全一样；后台对 `tab=null` 已兼容，侧栏只关心 `text`。因此**“划词直接在侧边栏翻译”不需要新协议**。

侧栏没有打开时：

- 按钮模式：选区右上方出现小「译」按钮 → 点击 → `TSB_TRANSLATE_SELECTION` → 页面内译文气泡（现有）；
- 自动模式 / 双击空格快捷键：同现有行为；气泡可在阅读器页面内拖动；
- 阅读器工具栏的「打开译侧栏」打开后，后续划词自动走侧栏路径。

> 浏览器规则限制：`chrome.sidePanel.open()` 必须在用户手势中调用，不能在选区稳定后的定时器里可靠地自动唤起侧栏。所以“第一次需要手动点开侧栏（工具栏/阅读器按钮），之后划词即直接进侧栏”是稳妥流程；不建议承诺“无操作自动开侧栏”。

## 7. 具体文件改动清单（预估）

| 文件 | 改动 |
| --- | --- |
| `extension/pdfjs/**`（新增） | 随扩展 vendor 的 PDF.js 文件（build、web、cmaps、standard_fonts、wasm 等）+ LICENSE |
| `extension/pdfjs/web/viewer.html`（改 vendored 文件） | 加 `data-tsb-viewer="pdf"`；末尾加 `../../selection-ball.js` 与 `pdf-viewer-bridge.js`；可加「打开译侧栏」按钮 |
| `extension/pdf-viewer-bridge.js`（新增，小文件） | 阅读器工具栏按钮 → `chrome.sidePanel.open` / 可选状态；不被 content_scripts 注入 |
| `extension/selection-ball.js` | 阅读器模式：隐藏球/图标条；`scheduleSpaceFallbackScroll` 对 `#viewerContainer` 滚动；可选 PDF 选区文本清理 |
| `extension/background.js` | 链接右键菜单（PDF 链接）；可选 panel 状态的 runtime 广播 / 打开侧栏的 sender.tab 兜底；现有 `TSB_SEND_SELECTION_TO_PANEL`/`publishPendingSelection` 已可用 |
| `extension/sidepanel.html/.css/.js` | 新增「PDF 阅读」页签（5 列 tabs）：打开本地 PDF、打开当前标签页 PDF、输入网址；页面说明扫描版用截图 OCR |
| `extension/manifest.json` | 若需要则加 `content_security_policy`（`wasm-unsafe-eval`）；版本号升 1.9.0；可选菜单无需新权限；`content_scripts` 仍只注入 http/https 普通网页（阅读器页自己加载 selection-ball.js） |
| `tests/fixtures/sample-text.pdf`（新增） | 带可选文字层的测试 PDF（现有 `sample-scan.pdf` 是扫描件，无文字层） |
| `tests/e2e.mjs` | 打开阅读器、等待 text layer、选区→侧栏、侧栏关闭→小按钮/气泡、快捷键、拖动、本地文件选择、错误 PDF、无 CSP/console 错误；更新版本与断言总数 |
| `README.md` / `HANDOFF.md` | 新功能说明、PDF 阅读器入口、安装包大小/哈希、验证记录、截图（新增 `docs/screenshot-pdf-reader.png`） |

## 8. 测试计划（E2E 重点）

1. **PDF.js 能加载**：用本地 mock server 提供 `sample-text.pdf`，打开 `pdfjs/web/viewer.html?file=<url>`，等待 canvas 与 `.textLayer span` 出现，断言没有 worker/CSP/console 错误。
2. **运行自定义本地 PDF**：用 CDP `DOM.setFileInputFiles` 给官方 viewer 的 `<input type=file>` 设置本地 fixture，断言页面渲染、文字层可读。
3. **侧栏打开时的划词直译**：在 text layer 上设置 Range（或真实鼠标选择），触发 `selectionchange`，断言侧栏 `#inputText` 变成所选文字、`#resultText` 得到 mock 译文（走现有 pendingSelection 流程）。
4. **侧栏关闭时的完整组件**：选区 → 小「译」按钮出现在选区右上；点击 → 气泡译文；拖动气泡；双击空格快捷键；关闭划词气泡后不显示 UI。
5. **PDF 链接/入口**：侧栏 PDF 页签的按钮存在并打开阅读器（新标签页）；「打开当前标签页 PDF」使用当前 PDF URL；错误 URL 显示错误而不是白屏。
6. **权限/打包审计**：确认没有新增权限（仍为 sidePanel/storage/activeTab/scripting/contextMenus/tabs/system.display/clipboardRead/clipboardWrite + `<all_urls>` host）；zip 包内包含 pdfjs LICENSE、版本固定；逐文件 sha256 校验。
7. **手动在真实 Edge**：加载解压扩展 → 打开本地 PDF → 侧栏保持打开 → 划词进侧栏；侧栏关闭 → 小按钮/双击空格气泡；扫描版 PDF 仍走截图 OCR。

## 9. 风险与决策点

| 风险/决策 | 说明 | 建议 |
| --- | --- | --- |
| PDF.js 版本与 CSP | worker 模块 / `isEvalSupported` / wasm 在扩展页的兼容性 | 先做最小 POC；必要时 `isEvalSupported:false`、加 `wasm-unsafe-eval`、用 legacy 构建；E2E 捕获 console/CSP 错误 |
| 包体积 | 从约 0.12 MB 增至数 MB | 先量实际值；必要时裁剪 locales / 只留 zh-CN、en-US，或换极简 viewer |
| 官方 viewer vs 自建 | 官方稳但带完整 UI 和更多资源；自建小但文本层对齐要自己负责 | **先官方 viewer** 跑通选区/翻译，再决定是否换自建 |
| 认证/跨域 PDF | 扩展页 `fetch` 受 CORS/cookie/SameSite 影响；大 PDF 需流式加载；本地 `file://` URL 不能直接 fetch | 本地文件用文件选择器；远程 PDF 用 host_permissions + `withCredentials`（需要时），不支持时给出清晰错误；不承诺所有内网认证 PDF |
| 扫描版 PDF | 无文字层，选不了字 | 继续用现有截图翻译 OCR；在 PDF 页签说明 |
| 多页/多栏选区 | `Range.getBoundingClientRect()` 得到一个并集矩形；PDF.js 原始文本包含换行/连字符 | 先沿用现有逻辑；后续可对多页选区限制/用最后一行的 rect 放小按钮；可选文本清理 |
| 快捷键翻页 | `window.scrollBy` 对 PDF.js 内部滚动容器无效 | 阅读器模式改为滚动 `#viewerContainer` |
| 自动打开侧栏 | `sidePanel.open()` 需要用户手势，选区定时器不可靠 | 打开阅读器后引导点「打开译侧栏」；之后划词直进侧栏 |
| 当前环境网络 | npm/CDN/GitHub 均不可达，拿不到 pdfjs-dist | 需要你提供 pdfjs-dist 包或恢复网络；这是开始实现前唯一的前置阻塞 |
| 是否新增第 5 个侧栏页签 | 侧栏 4 个页签已较满 | 推荐加「PDF 阅读」第 5 页签（tabs 改 5 列）；若不想加，可放到「截图翻译」页顶部作为卡片 |

## 10. 建议实施顺序（约 2–3 个开发批次）

1. **POC（最大未知先验证）**：把 pdfjs-dist 官方 viewer 放进 `extension/pdfjs/`，打开测试 PDF，确认扩展页 CSP/worker/cmaps/字体、`.textLayer` 可选中；加 `data-tsb-viewer` + 引入 `selection-ball.js`，验证选区→小按钮/气泡（先不接侧栏）。
2. **接侧栏**：复用现有 pendingSelection 路径验证侧栏打开时划词直译；阅读器工具栏「打开译侧栏」；PDF 模式下隐藏悬浮球并修 `#viewerContainer` 滚动兜底。
3. **入口与收尾**：侧栏「PDF 阅读」页签（本地/当前标签页/URL）、PDF 链接右键菜单、测试 fixture + E2E、截图、README/版本 v1.9.0、打包校验。

## 11. 与当前版本的关系

- 当前 v1.8.4 的所有功能（划词气泡及拖动、双击空格快捷键、设置页 5 个分类、侧栏页脚贴底、悬浮球、微软翻译默认、追加式双语、跨刷新缓存、PDF 截图 OCR）**都不受影响**。
- 现有 Edge 内置 PDF 阅读器上的替代方案继续可用：选中文字右键「用译侧栏翻译所选文字」、Ctrl+C 后侧栏「读取剪贴板」、扫描版用「截图翻译」。
- 开始实现前需要你确认的点：
  1. 是否按推荐方案用官方 PDF.js viewer 内嵌（包体积变大）；
  2. 是否加第 5 个侧栏页签「PDF 阅读」；
  3. 提供 pdfjs-dist 文件（或恢复当前环境的网络）。
