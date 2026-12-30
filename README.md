# 译侧栏 · Translate Sidebar

一个自包含的 Edge（Chromium）扩展：在浏览器右侧打开原生**侧边栏**，并在普通网页上提供仿沉浸式翻译的**快捷悬浮球**——主图标是「网页翻译」（未翻译时淡色；**点击开始翻译后球体先变灰并立即显示右下角小对号，翻译完成后恢复正常青绿显示**），鼠标悬停时 5 个图标竖排展开：**主图标排第 2 位**，上方是侧边栏图标，下方依次是显示模式、划词气泡、设置；图标悬停显示带当前状态的文字说明；直接点击主图标翻译网页，再点一次恢复原文。双语对照把译文**追加在原文下方**（原有段落—译文并排的阅读方式）。**新增免费的微软翻译并设为默认**（无需 API Key，同时也保留 Google 免费接口、MyMemory 等）。整页译文按页面 URL 缓存在本机，刷新页面后再点翻译可**秒出、不重复调用 API**；支持 13 种双语译文样式与 **PDF / 扫描件截图 OCR 翻译**（Windows 本地 OCR、RapidOCR、OCR.space、AI 视觉模型）；还可以把 Google 翻译、DeepL、百度翻译等**网页版**翻译作为贴边窄窗打开，找一找旧版 Edge 侧栏的感觉。设置页新增「**快捷键**」页签：**划词气泡翻译默认双击空格即可启动**（也可录制其他组合键），设置页左侧分类固定不动、只有右侧内容滚动。**v1.9.0 内置官方 PDF.js 6.5.438 阅读器**：侧栏第 4 个页签改为「PDF 阅读」（原「翻译服务」页签移除，服务管理统一在设置页），可打开本地 PDF、当前标签页 PDF 或输入 PDF 网址；在 PDF 文字层上划词，侧栏打开时直接进侧栏翻译，侧栏关闭时仍用小「译」按钮 / 双击空格 / 译文气泡。**v1.9.1**：在 Edge 默认 PDF 阅读器（含本地 `file://`）和把 PDF 嵌在 iframe 的规格书网页（如立创商城）上，右键新增「**用「译侧栏」打开**」——直接打开内置阅读器并显示右侧侧栏；点击「打开本地 PDF」后的阅读器落地页支持把本地 PDF **直接拖进来**；本地 `file://` PDF 需在扩展详情页开启「允许访问文件网址」（未开启时阅读器会给出明确指引，也可手动选择文件）。**v1.9.2**：修复从 Edge 内置 PDF 阅读器（含立创商城的 iframe 规格书）右键「用「译侧栏」打开」后**右侧译侧栏不自动出现**的问题——Edge 的 PDF 阅读器给右键回调的是一个虚拟标签页（没有窗口信息），旧实现异步查询窗口后才调用 `sidePanel.open()`，此时点击的用户手势已失效；现在把窗口 id 编进菜单项 id（`…:<windowId>`），点击时**同步**打开侧栏（Service Worker 冷启动也不受影响）；若仍有环境无法弹出，阅读器页会提示点「打开译侧栏」。**v1.9.3**：修复设置页显示异常——v1.9.0 移除侧栏旧「翻译服务」页签时，把设置页仍在使用的共享组件样式（服务卡片、迷你「编辑 / 删除」按钮、开关、状态徽标、表单提示、三个编辑对话框）一并删掉了，导致设置页的翻译服务 / OCR 识别 / 网页版翻译列表变成未加样式的原生按钮、复选框与裸对话框；现在把这批规则（38 个选择器）原样恢复到 `options.css`，设置页恢复为卡片 + 开关 + 圆角迷你按钮 + 居中圆角对话框。

> **为什么不是 Edge 设置里的“自定义侧栏”？**
> 微软从 Edge 149 开始退役了旧版侧边栏里的“应用列表 / App Tower”（就是以前可以点 “+” 添加网站的那部分）；侧边栏和扩展的 `chrome.sidePanel` API 仍然保留。本扩展用官方 Side Panel API 实现，[微软 Q&A 的退役说明](https://learn.microsoft.com/en-us/answers/questions/5890399/retirement-of-sidebar-app-list-in-microsoft-edge-1)、[Edge 开发者文档](https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/sidebar)。

![文本翻译界面预览（v1.9.1：4 个页签为「文本翻译 / 网页翻译 / 截图翻译 / PDF 阅读」，翻译结果卡片在上方阅读区，网页版翻译入口与小提示贴到底部页脚，测试环境）](docs/screenshot-text.png)

![v1.9.3 设置页面预览（通用）：左侧「通用 / 快捷键 / 翻译服务 / OCR 识别 / 网页版翻译」导航固定；翻译、OCR 与网页版服务的管理都在这里（测试环境）](docs/screenshot-options.png)

![v1.9.3 设置页「翻译服务」预览：v1.9.0 移除侧栏旧翻译服务页签时误删的共享样式已恢复——服务卡片、启用开关、状态徽标（使用中 / 待配置）与圆角迷你「编辑 / 删除」按钮（测试环境）](docs/screenshot-options-services.png)

![v1.9.3 设置页「网页版翻译」预览：修复前这里是未加样式的原生「编辑 / 删除」按钮和纯文本列表，现在恢复为卡片 + 圆角迷你按钮（测试环境）](docs/screenshot-options-web.png)

![v1.8 悬浮球预览（鼠标悬停竖排展开，主翻译图标在第 2 位）：上方侧边栏、下方显示模式 / 划词气泡 / 设置，并显示状态提示（测试环境）](docs/screenshot-ball-menu.png)

![v1.8 双语对照预览：译文块追加在原文下方（测试环境）](docs/screenshot-bilingual.png)

![PDF 截图翻译界面预览：在侧栏里框选 Edge PDF 阅读器的可见区域（测试环境）](docs/screenshot-pdf.png)

![v1.9.1「PDF 阅读」页签预览：侧栏 4 个页签，原「翻译服务」页签由「PDF 阅读」替代；可打开本地 PDF、打开当前标签页 PDF 或输入 PDF 网址（测试环境）](docs/screenshot-pdf-tab.png)

![v1.9.1 内置 PDF.js 阅读器预览：官方 viewer 工具栏带「打开译侧栏」「打开本地 PDF」；在 PDF 文字层划词后出现小「译」按钮和译文气泡，网页悬浮球在阅读器里隐藏（测试环境）](docs/screenshot-pdf-reader.png)

> 截图是开发测试环境（使用本地模拟翻译接口）；你的界面默认会显示微软翻译（免费，默认）、Google 翻译（免费接口）、MyMemory 等可用服务。

## 功能

- **右侧原生侧边栏**：点击工具栏图标（或按 `Alt+Shift+T`）即打开，可随当前浏览器窗口常驻；在 `edge://extensions/shortcuts` 可改快捷键。
- **快捷悬浮球（仿沉浸式翻译）**：普通 `http/https` 网页右下角有一个 **34px** 的圆形悬浮球，**主图标是放大后的「网页翻译」SVG（20px，球体仍为 34px）**。未翻译时球体淡色、略透明（`opacity: 0.68`）；**点击开始翻译后（翻译中）球体先蒙上一层灰色，右下角的小对号立即出现作为“已开始”的反馈；翻译完成后球体恢复青绿色、对号正常显示**，表示本页已翻译；再点一次恢复原文后对号消失、回到淡色待机状态。对号徽标已缩小为 12px 圆形（内部 ✓ 8px）。**鼠标悬停**约 0.16 秒后 5 个图标**竖排**展开（没有标题行）：从上到下是 **侧边栏 → 网页翻译主图标（第 2 位，就是悬浮球本身）→ 显示模式 → 划词气泡 → 设置**；也就是说侧边栏图标在球上方，另外 3 个图标在球下方，移开约 0.32 秒自动收起。每个图标悬停时显示带当前状态的文字提示，如 `网页翻译 · 点击翻译为简体中文`、`显示模式 · 双语对照`、`划词气泡 · 开`、`侧边栏 · 点击打开/点击关闭`。**直接点击主图标**：未翻译时翻译当前网页，已翻译时再点一次恢复原页面（拖动只移动位置）。**侧边栏图标是开关**：侧栏未展开时点击打开，已展开时点击关闭。选中文字后，默认在**选区右上方（贴到选区右边缘外侧）**显示一个小「译」按钮；点击才显示译文气泡，**小「译」按钮和译文框都可以按住鼠标拖动**；也可以在设置页把划词方式改为**选中即自动翻译**。**侧栏打开时**，选中的文字会直接送入侧栏的文本翻译并翻译，页面内不再显示小按钮或气泡。
- **独立设置页面**：点击悬浮球的「设置」或侧栏右上角齿轮打开。包含通用（语言、默认服务、网页显示模式、译文样式、划词气泡、悬浮球位置）、**快捷键**、翻译服务、OCR 识别、网页版翻译**五个分类**；只保留本扩展的核心配置，不包含账号、会员、云同步或视频字幕功能。左侧分类导航固定在左边，切换分类或滚动右侧内容时不会移动。
- **多种双语译文样式**：双语对照支持 **13 种译文样式**——虚线边框（默认）、虚线下划线、细虚线下划线、点状下划线、直线下划线、高亮、白纸阴影、引用、斜体、加粗、弱化、模糊（悬停显示）、无样式；在设置页可预览并实时切换。
- **文本翻译**：源语言自动检测 / 指定语言；`Ctrl+Enter` 快速翻译；一键复制译文。
- **侧栏说明区贴底（v1.8.2）**：`文本翻译`页的「网页版翻译」入口（Google、DeepL、百度、必应等按钮）和小提示、以及`网页翻译`页的整段「说明」都移到了各自页签的**最底部页脚**（上方有分隔线；页面有富余高度时贴底显示，内容很长时排在内容之后）。翻译结果卡片／网页翻译的状态卡片与说明文字之间有明显的留白，不再像之前那样紧贴在结果下面挤占阅读区。
- **快捷键页签（v1.8.3）**：设置页新增「快捷键」分类，可以录制划词翻译快捷键。**默认双击空格**：在网页上选中文字后连按两次空格即直接启动译文气泡（不用点小「译」按钮；单击空格仍是正常翻页，触发双空格时不会滚动页面）。也支持双击 Ctrl / Alt / Shift、带修饰键的组合（如 Alt+D、Ctrl+Shift+S）以及 F1–F12 单键；可以关闭或一键恢复默认。浏览器级的「打开/关闭译侧栏」命令也会显示当前按键，并可直接打开 `edge://extensions/shortcuts` 修改。
- **设置页导航固定（v1.8.3）**：修复 v1.8.2 共享样式导致设置页整页滚动、切换分类时左侧导航跳动的问题。设置页现在是固定高度外壳：顶部栏和左侧 5 个分类按钮不滚动，只有右侧内容列独立滚动；切换分类时右侧内容回到顶部，左侧导航在所有分类和滚动位置下坐标完全不变。
- **划词按钮与译文框可拖动（v1.8.4）**：划词后出现的小「译」按钮可以**按住鼠标拖动**，松手后仍在拖动后的位置；随后点击它，译文框会以**拖动后的按钮位置**为左上角展开。翻译后的译文框可以**按住顶部标题栏（⠿ 拖动柄）拖动**，拖动不会关闭气泡、不会重新翻译、不会丢失译文，也不能拖出视口。默认位置也调整了：小「译」按钮从“对齐选区右边缘”改为**贴到选区右边缘外侧约 6px**，译文框随之整体右移。
- **右键打开时自动弹出侧栏（v1.9.2 修复）**：从 Edge 内置 PDF 阅读器或立创商城规格书页（iframe 里的 PDF 阅读器）右键「用「译侧栏」打开」时，右侧译侧栏会在同一手势内**同步打开**（菜单项 id 携带窗口 id，不依赖异步查询），随后阅读器在新标签页打开同一 PDF。若因浏览器环境限制侧栏仍未出现，新打开的阅读器页会在约 1.5 秒后提示「如果右侧译侧栏没有自动出现，请点上方『打开译侧栏』或浏览器工具栏的『译侧栏』图标」；点「打开译侧栏」即可，之后划词直译。
- **设置页组件样式修复（v1.9.3）**：v1.9.0 把侧栏的「翻译服务」页签（连同该页签的 CSS）移除后，设置页里仍在用的服务卡片、启用开关、状态徽标、迷你「编辑 / 删除」按钮、表单提示和三个编辑对话框（翻译服务 / OCR / 网页版）一度失去样式，显示为浏览器原生的灰底按钮、复选框和裸对话框。v1.9.3 已把 v1.8.4 中这批共享规则原样恢复到 `options.css`，设置页的「翻译服务」「OCR 识别」「网页版翻译」恢复为卡片 + 开关 + 圆角迷你按钮 + 居中圆角对话框；并新增回归测试防止再次丢失（见下方测试记录）。
- **右键「用「译侧栏」打开」与拖放（v1.9.1）**：在 Edge 默认 PDF 阅读器里（本地 `file://` 或远程 PDF）选中文字后右键 →「用「译侧栏」打开」（在 Edge 内置阅读器里，右键菜单由 Edge 的 PDF 阅读器提供，选中文字后出现；与现有「翻译所选文字」并列）：会**打开右侧译侧栏**，并用内置阅读器打开当前 PDF；随后在 PDF 中划词就会直接进侧栏翻译。网页里把 PDF 嵌在 iframe 里的规格书页面（例如立创商城的规格书页）也支持：右键 →「用「译侧栏」打开」，会自动找到页面里的 PDF（`iframe[src]` / `embed` / `object[data]`、页面加载过的 PDF 资源或 PDF 链接）并在内置阅读器中打开。**本地 `file://` PDF**：首次使用需要在 `edge://extensions/` → 译侧栏 → 详细信息 里打开「**允许访问文件网址**」（开启一次即可；之后右键就能自动打开）。未开启或文件读取失败时，阅读器会显示红色指引与「打开扩展详情页开启文件访问」按钮，仍可点「选择本地 PDF 文件」手动打开。点击侧栏「打开本地 PDF」后启动的阅读器落地页现在**可以把本地 PDF 直接拖进来**打开（落地页在官方 viewer 的 `#mainContainer` 范围内，复用官方拖放；拖到阅读器页面其它位置也有兜底），不会再被 Edge 自带的 PDF 阅读器抢走。页面中找不到 PDF 时，会在侧栏「PDF 阅读」页签给出提示，不会打开空白阅读器。
- **内置 PDF 阅读器（v1.9.0）**：侧栏第 4 个页签是「PDF 阅读」（替换了原来的「翻译服务」页签，翻译/OCR/网页版服务的管理都在设置页）。三个入口：**打开本地 PDF**、**打开当前标签页 PDF**（当前标签页是 `.pdf` 网址时）、**输入 PDF 网址**。阅读器是随扩展**离线打包**的官方 PDF.js 6.5.438 viewer（Apache-2.0）：翻页、缩放、搜索、下载、打印、密码输入、选择/拖放本地文件都由官方 viewer 提供，工具栏额外有「打开译侧栏」「打开本地 PDF」两个按钮。阅读器里**不显示网页悬浮球**；保持侧栏打开时，在 PDF 文字层上拖选即直接填入侧栏「文本翻译」并自动翻译；侧栏关闭时照常出现小「译」按钮、双击空格快捷键、译文气泡，且都能拖动。PDF 选区跨行时会自动拼成一段（英文换行补空格、行尾连字符 `-` 合并、中文直接拼接）。PDF 只在你的电脑上解析，不会上传到任何服务器；**扫描版/图片型 PDF 没有文字层，请继续用「截图翻译」**。PDF 链接右键菜单也有「用「译侧栏」PDF 阅读器打开链接」。
- **Edge 内置 PDF 阅读器的替代入口**：在 Edge 自带 PDF 阅读器里选中文字 → 右键 →「用译侧栏翻译所选文字」；或选中后 Ctrl+C，在侧栏「文本翻译」点「读取剪贴板」。Edge 内置 PDF 阅读器是受保护页面，扩展无法注入脚本或监听它的选区；想要“划词即直接进侧栏”，请用上面的内置 PDF 阅读器。
- **右键翻译选中文字**：网页里选中文字 → 右键 →「用译侧栏翻译所选文字」，侧栏打开并自动翻译。
- **整页翻译**：在当前网页内直接显示译文，两种模式：
  - **双语对照**（推荐）：与之前的版本一致，译文块**追加在原文下方**（插入在原文元素内部、原文文本之后），保留原文、链接、列表和图片；标题的译文同样紧跟在原文下方，后续内容会按正常文档流下移。译文块可选用 13 种样式，默认「虚线边框」（淡色半透明底 `rgba(13,148,130,0.055)`）；
  - **仅显示译文**：替换文字节点，保留 `<strong>`、`<a>` 等内联结构；
  - 可在悬浮球或侧栏切换双语/仅译文，随时点「恢复原网页」还原；有进度和取消按钮。
  - **速度优化**：OpenAI 兼容接口会自动按批发送整页文本（最多 12 段/组、约 6000 字符/组，默认 3 并发），DeepL 也支持一次请求多段；其他服务按各自并发策略发送。正文中重复出现的相同文本只请求一次，页内缓存也会在切换显示模式时复用已翻译的段落。
  - **跨刷新翻译缓存**：整页译文连同“翻译服务/模型/系统提示词/源语言/目标语言 + 原文”的签名一起保存到本机 `chrome.storage.local`（每个页面 URL 一条记录，最多保留 24 个页面、每页 1600 条 / 约 120 万字符，超出自动清理）。**同一网页翻译一次后，刷新页面再点悬浮球/翻译，会直接用本地缓存秒出，不会重新调用翻译 API**；切换服务、模型或目标语言不会误用旧缓存。缓存只存在本机，可在 Edge 扩展数据中清除。
- **PDF / 截图翻译**：在 Edge 内置 PDF 阅读器、扫描件、图片等无法注入整页翻译的页面上，截取当前可见区域 → 在侧栏截图上**拖动框选局部**（只识别选区，更快更准）→ OCR 识别 → 自动翻译。可先修改 OCR 结果再重新翻译；截图区域不会直接修改原 PDF。
- **粘贴截图直接识别**：在「截图翻译」页按 Ctrl+V（或点「粘贴截图」），可以读取其它截图工具（Windows 截图 Win+Shift+S、Snipaste 等）放到剪贴板里的图片，再拖动框选局部识别；不需要先截取当前可见区域。
- **自选 / 自定义翻译服务**（见下方表格）：**微软翻译（免费，默认）**、Google 免费接口、MyMemory、DeepL、百度翻译、有道智云、LibreTranslate、OpenAI 兼容接口（DeepSeek、Ollama 等）和任意 JSON/表单格式的自定义 HTTP 接口。
- **网页版翻译右侧小窗**：模板里支持 `{text}` 等占位符，可添加、编辑、删除自己的翻译网站；点击后自动创建一个窄的贴边 Edge 窗口，尽量贴在当前 Edge 窗口右侧，并复用同一个窗口切换网址。
- **本地存储**：设置、服务配置、API Key 全部只保存在本机 `chrome.storage.local`，不联网同步、不上报。

## 安装（加载解压缩扩展）

   1. 把 [`dist/edge-translate-sidebar-1.9.3.zip`](dist/edge-translate-sidebar-1.9.3.zip) 解压到一个**以后不会删除的固定文件夹**（例如 `D:\edge-translate-sidebar\`）。
   解压后的文件夹里应直接能看到 `manifest.json`、`sidepanel.html` 等文件。
   安装包信息：`3,209,570 bytes`，321 个文件，SHA-256 `568c52fbbe58d406d927878967a38bdbf5df846563d3a736c278882551ab37ac`。v1.9.0 起包含 `pdfjs/` 目录（官方 PDF.js 6.5.438 阅读器，解压后约 7.6 MB；zip 从约 0.12 MB 增至约 3.05 MB）。如果要用右键把**本地** PDF 交给内置阅读器，请在 `edge://extensions/` → 译侧栏 → 详细信息 中打开「允许访问文件网址」（只读取你主动打开的那个本地文件，不会上传）。
2. 在 Edge 地址栏打开 `edge://extensions/`。
3. 打开左侧（或页面右下角）的 **开发人员模式**。
4. 点击 **加载解压缩的扩展**，选择刚才解压出的文件夹。
5. 点击工具栏上的扩展（拼图）图标，把 **译侧栏** 固定（显示）到工具栏；点击它的图标，右侧就会打开侧边栏。
6. 打开悬浮球的 **设置** 或侧栏右上角齿轮，在设置页面配置你想用的 API 服务（见下一节）。
7. 想用免费的本地 OCR（推荐，适合这个中文环境）：双击解压文件夹里的 `ocr-helper\start-windows-ocr.cmd`，保持弹出的“Windows OCR Helper is running”小窗口开启；不启动它也可以用 OCR.space 或 AI 视觉模型。
   不想每次手动开着黑窗口：双击一次 `ocr-helper\install-windows-ocr-autostart.cmd`，它会创建当前用户的登录启动快捷方式并以隐藏窗口启动助手；以后点「识别并翻译」即可。卸载/停止用 `ocr-helper\remove-ocr-autostart.cmd`。
8. 觉得 Windows 自带 OCR 识别小字不准：安装 Python 3.9+，在命令行执行一次 `pip install rapidocr_api`，然后双击 `ocr-helper\start-rapidocr-api.cmd`，在「截图翻译 → OCR 识别服务」里选择 **RapidOCR 本地服务（开源）**。RapidOCR 免费、开源、可离线，对中英文小字/混排通常明显更好。也可以双击一次 `ocr-helper\install-rapidocr-autostart.cmd`，让 RapidOCR 服务隐藏启动并在登录时自动启动。

卸载/更新：

- 改了文件夹里的代码后，在 `edge://extensions/` 里点本扩展的「重新加载」按钮。
- 升级版本时，请把新 zip **解压覆盖到原来的固定文件夹**（保持文件夹路径不变，不要新建另一个目录）：Edge 未打包扩展的 ID 由文件夹路径决定，换目录会被当作另一个扩展，原有设置、API Key 与翻译缓存都留在旧扩展里，不会自动迁移。
- 更新扩展后，已经打开并注入过旧版脚本的标签页请刷新一下（浏览器会断开旧的 content script）。
- 这个扩展没有上架 Edge 加载项商店，属于本地加载的扩展；文件夹被删/移动后 Edge 会找不到它。

## 配置翻译服务

默认启用：**微软翻译（免费，默认选中）**、**Google 翻译（免费接口）** 和 **MyMemory 免费翻译**。其他服务在设置页「翻译服务」分类里显示“待配置”，点对应行的 **编辑** → 填写必要信息 → 可先点 **测试连接** → **保存**。保存时如果勾选了「启用此服务」，它会立刻出现在两个翻译页面的服务下拉框里。从旧版本升级时，如果之前用的是旧的默认服务 Google 翻译，扩展会自动切换一次到微软翻译并保留你填写的其他 API 服务配置；之后你手动选择的服务不会再被覆盖。**v1.9.0 起，侧栏里的「翻译服务」页签已移除，服务管理只在设置页进行**（设置页左侧「翻译服务 / OCR 识别 / 网页版翻译」三个分类）；侧栏「文本翻译 / 网页翻译 / 截图翻译」里只保留服务下拉框，缺服务时提示并跳转到设置页的对应分类。

| 服务 | 需要填写 | 说明 |
| --- | --- | --- |
| **微软翻译（免费，默认）** | 无 | 使用 Edge / 必应内置的微软免费翻译接口（`edge.microsoft.com/translate/translatetext`），**无需 API Key**，国内网络通常可直接使用；属公共免费端点，可能限流。支持整页批量（一次最多 10 段/约 3000 字符）和文本翻译。 |
| Google 翻译（免费接口） | 无 | 调用 `translate.googleapis.com` 的免费网页接口，不是正式 SLA 接口，可能被限流（429）。国内网络通常无法直连 Google。 |
| MyMemory（免费） | 可选邮箱 | 免费、无需 Key；**不支持“自动检测”源语言**，请把源语言设为具体语言；单次长度有限，适合短文本。 |
| DeepL（API） | API Key、Free/Pro 套餐 | 在 [DeepL 开发者后台](https://www.deepl.com/pro-api) 创建 Key；Free 套餐 Key 通常以 `:fx` 结尾。目标语言会自动映射为 `ZH-HANS` 等代码。 |
| 百度翻译（开放平台） | AppID、密钥 | 到 [百度翻译开放平台](https://fanyi-api.baidu.com/) 创建「通用文本翻译」应用；签名算法为 MD5。个人开发者有免费额度，以官网为准。 |
| 有道智云 | App Key、App Secret | 到 [有道智云](https://ai.youdao.com/) 创建文本翻译应用；使用 `signType=v3` 的 SHA-256 签名。 |
| LibreTranslate | `/translate` 地址；可选 API Key | 可填公共实例或自己的/局域网实例，例如 `http://192.168.1.10:5000/translate`。 |
| OpenAI 兼容接口 | Base URL、模型名称、API Key | Base URL 通常以 `/v1` 结尾，程序自动补 `/chat/completions`，例如 DeepSeek 的 `https://api.deepseek.com/v1` + `deepseek-chat`。本地 Ollama 可填 `http://localhost:11434/v1`，**API Key 可留空**（本机/局域网地址会被识别为本地服务）。整页翻译会自动把最多 12 段/约 6000 字符合并成一个请求（默认 3 并发）；如果某个兼容模型不按 JSON 数组返回，会自动退回逐段翻译。仍会产生模型费用。 |
| 自定义 HTTP 接口 | 接口地址等 | 见下方示例。 |

### 自定义 HTTP 接口怎么写

必填：**接口地址**。其余按接口需要填写：

- **请求方法**：`POST` 或 `GET`。
- **请求体格式**（POST）：`JSON` 或表单 `x-www-form-urlencoded`。
- **请求头 JSON**：例如 `{"Authorization":"Bearer YOUR_KEY"}`。
- **请求体模板**：使用 `{text}`、`{source}`、`{target}` 占位符。
  - JSON 格式下 `{text}` 会自动做 JSON 字符串转义，因此占位符要放在引号内：`{"text":"{text}"}`；
  - 表单格式和 GET 的占位符会做 URL 编码；
  - 请求头里也能使用这几个占位符。
- **响应取值路径**：留空表示把整个响应正文当纯文本；否则填路径，如 `data.translatedText`、`data.translations.0.translatedText`、`data.items[0].text`。路径支持点号和数组下标；若路径指向数组，会拼接其中的字符串/常见译文对象。

示例（一个假想的 JSON 接口）：

```text
接口地址：https://api.example.com/translate
方法：POST
请求体格式：JSON
请求头：{"Authorization":"Bearer YOUR_KEY"}
请求体：{"text":"{text}","source":"{source}","target":"{target}"}
响应取值路径：data.translatedText
```

示例响应：

```json
{ "data": { "translatedText": "你好" } }
```

> 选择「测试连接」会用 `Hello` → 简体中文 实际请求一次该服务，并显示译文或具体错误。**测试会产生一次真实请求**（OpenAI 兼容接口可能计费）。
> 配置只保存在本机；扩展不会把你的 API Key 发给除该服务地址之外的任何地方。

> **DeepSeek / OpenAI 兼容接口“测试连接”失败时怎么排查**
>
> v1.3.0 与 v1.5.0 的 OpenAI 兼容请求代码（`translateOpenAI` / `normalizeChatEndpoint` / `httpError`）是相同的；如果 v1.3.0 能通而新版本不通，请先看测试按钮下方显示的具体错误文字（v1.6.0 会在网络错误后附带“请求地址 / 模型”）：
>
> 1. **页面提示 HTTP 401 / 认证失败**：API Key 填错、已失效或过期。到 [DeepSeek 开放平台](https://platform.deepseek.com/api_keys) 重新复制 Key，确认粘贴完整、没有多余空格。
> 2. **页面提示 HTTP 402 / 余额不足**：账户余额不足，到 DeepSeek 开放平台充值或检查套餐。
> 3. **页面提示“无法连接 / Failed to fetch / 超时”**：检查网络或代理能否访问 `https://api.deepseek.com`，关闭代理软件后重试；也可用浏览器打开 `https://api.deepseek.com` 看是否被拦截。
> 4. **Base URL / 模型**：DeepSeek 填 `https://api.deepseek.com/v1`（或 `https://api.deepseek.com`，程序会自动补 `/v1/chat/completions`）+ 模型 `deepseek-chat`。v1.6.0 起，Base URL 漏写 `https://` 也会自动补全，从网页复制时夹带的零宽字符会自动剔除。
> 5. 仍不通时，把测试按钮下方显示的完整错误文字发给开发者；可在 PowerShell 里运行 `$env:TSB_REAL_DEEPSEEK_PROBE='1'; node tests/e2e.mjs` 检查扩展 Service Worker 能否连到真实的 DeepSeek 接口（用无效 Key 请求，收到 HTTP 401 即证明网络与请求格式正常）。

## 使用

### 文本翻译

- 「文本翻译」页选择源/目标语言，输入文字，点「翻译」或按 `Ctrl+Enter`。
- 已在网页中选中文字：点「读取选中文字」可填入输入框。
- 或者在网页中选中文字，右键 →「用译侧栏翻译所选文字」会自动填入并翻译。

### 快捷悬浮球与设置页面（v1.8.4）

在普通 `http/https` 网页右下角会出现一个 34px 的圆形悬浮球，**主图标是放大后的「网页翻译」SVG（20px，球体仍为 34px）**（不是“译”字）。可用鼠标拖动，位置会被记住：

- **待机状态**：未翻译页面时球体为淡色（白色半透明底 + 青绿色翻译图标，`opacity: 0.68`），右下角没有标记。
- **翻译中状态**：点击主图标开始翻译后，球体先蒙上一层灰色（灰化、略透明，提示“正在翻译”），**右下角的小对号 ✓ 立即打上**作为开始反馈；提示文字为 `网页翻译 · 正在翻译…`。翻译完成后自动变为正常的青绿色并保留对号。
- **已翻译状态**：翻译完成后球体变为青绿色，**右下角显示绿色小对号 ✓（12px 徽标、8px 对勾，比之前略小）**，代表本页已有译文；再点一次恢复原文后对号消失、回到淡色待机状态。
- **鼠标悬停**：约 0.16 秒后 5 个图标**竖排展开**（没有标题行）：**主图标排在 5 个图标的第 2 位**——上方是**侧边栏**图标，下方依次是**显示模式、划词气泡、设置**。也就是说主球本身不动，侧边栏图标在它上面，其余 3 个图标在它下面；移出约 0.32 秒自动收起。如果球被拖到页面顶部/底部导致一侧放不下，图标条会翻转到另一侧并保持可见。
- **图标与状态提示**：五个可选项都用图标表示，鼠标悬停在图标上会显示对应文字及当前状态：

| 图标 | 悬停提示（`data-tip`，即图中深色文字框） | 点击后的作用 |
| --- | --- | --- |
| **主图标 · 网页翻译**（悬浮球本身） | 未翻译：`网页翻译 · 点击翻译为简体中文`（目标语言跟随设置）；已翻译：`网页翻译 · 点击显示原文`；翻译中：`网页翻译 · 正在翻译…` | 未翻译时翻译当前网页；已翻译时再点一次恢复原页面。直接点击即可，不需要先展开图标条。 |
| **侧边栏** | `侧边栏 · 点击打开` / `侧边栏 · 点击关闭` | 侧边栏未展开时点击打开；**已经展开时点击关闭**。 |
| **显示模式** | `显示模式 · 双语对照` / `显示模式 · 仅译文`（原点后是当前实际状态） | 在双语对照与仅译文之间切换并写入设置；当前页面已翻译时会按新模式重新显示。 |
| **划词气泡** | `划词气泡 · 开` / `划词气泡 · 关` | 划词气泡总开关。关闭后图标变淡，选中文字不再显示小按钮、气泡或自动翻译。 |
| **设置** | `设置` | 打开完整设置页面。 |

- **位置与遮挡**：默认位置相对页面**可用宽度**（`document.documentElement.clientWidth`，不含纵向滚动条）距右 10px、**距底 130px**，所以**不会被右侧滚动条遮住右半边**；比之前高一些是为了给球下方的 3 个图标（显示模式 / 划词气泡 / 设置）留出展开空间。侧栏打开导致页面变窄时悬浮球会向左让位，**侧栏关闭后自动回到右下角**。即使用户手动拖动过，位置也按“相对右边/底边的距离”（`selectionBallPos.right/bottom`）保存，因此侧栏开关引起的页面变窄/变宽时同样会跟着右边缘移动、关闭侧栏后回到靠近右边的位置；只有被拖到很靠左时才会夹在左侧可见范围内。设置页的「重置悬浮球位置」会删除保存的位置并恢复默认右下角。

**设置页面**（`options.html`）采用完整页面布局，左侧分类：

- **通用**：源/目标语言、默认翻译服务、默认显示模式、13 种双语译文样式（带预览）、划词气泡开关与触发方式、重置悬浮球位置；
- **快捷键**：划词翻译快捷键（默认双击空格，可录制其他快捷键 / 关闭 / 恢复默认）；显示浏览器级「打开/关闭译侧栏」命令并可跳到 Edge 快捷键设置；
- **翻译服务**：添加/编辑/删除/启用/测试 API 服务，恢复默认列表；
- **OCR 识别**：管理 Windows 本地 OCR、RapidOCR、OCR.space、OpenAI 兼容视觉模型；
- **网页版翻译**：管理贴边窄窗的网址模板；
- 设置只保存在本机 `chrome.storage.local`，**没有账号、登录、会员、订阅、云同步、视频字幕、在线文档上传**等入口。

#### 划词行为

| 状态 | 选中文字后发生什么 |
| --- | --- |
| **划词气泡关闭** | 不显示任何页面选区 UI，也不请求翻译；悬浮球仍可悬停展开图标条重新开启。 |
| **侧栏已打开**（划词气泡开启，不论按钮/自动模式） | 选区文字自动送入侧栏「文本翻译」并立即翻译，结果出现在侧栏；页面选区旁不显示小按钮、气泡或其它按钮。 |
| **侧栏未打开 + 显示小按钮（默认）** | 选中文字块的**右上方**（贴到选区右边缘外侧）出现一个小「译」按钮；点击后译文气泡以按钮原来的位置为左上角、向右展开显示（带“复制译文”和关闭按钮）。**小「译」按钮和译文框都能按住鼠标拖动**；**也可以连按两次空格（默认划词快捷键）直接翻译**；翻译加载中和翻译完成后气泡位置都不变，译文较长时在气泡内部滚动。 |
| **侧栏未打开 + 自动翻译**（在设置页选择） | 选区稳定约 0.3 秒后自动翻译，直接在选区右上角区域（即按钮本来会出现的位置）显示译文气泡，无需点击。 |

说明：

- 悬浮球只注入 `http/https` 的顶层页面；`edge://` 内置页、Edge 原生 PDF 阅读器、其它扩展页面、页面内嵌 iframe 中的选区不处理。图片/Canvas 文字用「截图翻译」。**例外**：扩展自己打包的 PDF 阅读器页面（`chrome-extension://<id>/pdfjs/web/viewer.html`）会直接加载同一份 `selection-ball.js`，但以「阅读器模式」运行：隐藏悬浮球/图标条，只保留小「译」按钮、译文气泡、拖动与快捷键；可在阅读器里点「打开译侧栏」后直接划词翻译。
- 输入框、`textarea`、`contenteditable` 里的选区会被忽略；少于 2 个字或超过 12000 字的选区不触发。
- 气泡在滚动、点击空白或按 `Esc` 时隐藏；悬浮球本身不会隐藏。
- **气泡定位（v1.8.2；默认位置在 v1.8.4 进一步右移）**：小「译」按钮位于选中文字块的右上方，水平方向贴到选区右边缘外侧 6px（`left = rect.right + 6`），垂直方向在选区上方（选区贴近视口顶部时才回退到选区下方）；点击后的译文框左上角 = 按钮原位，向右、向下展开，加载中与翻译完成后使用同一位置，不会再上下翻转到选区另一侧。只有靠近视口边缘会放不下时才用最小宽度/高度夹紧，仍然保持在视口内。
- **气泡拖动（v1.8.4）**：小「译」按钮按住拖动即可移动，点击但没有移动时仍正常触发翻译（拖动后的点击会被忽略）；译文框按住顶部标题栏（左侧有 `⠿` 拖动柄）拖动即可移动，标题栏光标为 `move`，译文正文保持可选可滚动。两者都用 `pointerdown/pointermove/pointerup` + `setPointerCapture` 实现，拖动时夹紧在视口内（4px 边距），不会关闭气泡或重新请求翻译。
- **划词翻译快捷键（v1.8.3）**：在设置页「快捷键」里配置，默认**双击空格**。选中网页文字后连按两次空格会直接显示译文气泡；第一下空格会先被拦截，若 450ms 内没有第二下，会按浏览器默认幅度（约 0.875 个视口高度）向下翻页，所以普通的单次空格翻页仍然可用。输入框、可编辑区域、按钮/链接上不会触发；页面自己处理并阻止默认行为的按键也不会被抢占。侧栏已打开时按设计不显示页面内气泡，因此快捷键不会触发；自动翻译模式下如果气泡已经出现，也不会重复请求。快捷键只在 `http/https` 顶层网页和扩展自己的 PDF 阅读器里生效；在 PDF 阅读器里，单击空格的兜底滚动作用于官方 viewer 的内部滚动容器 `#viewerContainer`，不是整个窗口。
- **侧栏打开时每次选中都会自动翻译**（这是按需求实现的），可能会调用翻译服务 / 产生 API 费用；不想如此可关闭悬浮球的「划词气泡」或收起侧栏。侧栏关闭时默认按钮模式，不会为普通选中自动调用服务。
- 选区翻译使用当前设置中的**翻译服务**和**目标语言**；修改设置后，划词翻译也会跟随。
- 译文样式只作用于「双语对照」模式；「仅译文」直接替换原文，不应用译文样式。默认样式是「虚线边框」。

实现上，`selection-ball.js` 作为顶层 content script 运行（`http/https`），界面放在 Shadow DOM 里避免被网页 CSS 影响；它只把选中文字发给扩展后台，由后台使用用户配置的翻译服务。侧栏是否打开由侧栏页面与后台之间的长连接（`runtime.connect`）和 `runtime.getContexts({contextTypes:['SIDE_PANEL']})` 判断。悬浮球以「网页翻译」为主图标（20px SVG，球体 34px），悬停 160ms 后显示两条竖排图标条：`#tsb-rail-side`（1 个 `tsb-open-sidepanel`，位于主球上方）和 `#tsb-panel`（`tsb-mode`、`tsb-enabled`、`tsb-open-settings` 3 个按钮，位于主球下方），使主球成为 5 个图标中的第 2 位；按钮用 CSS `::after` 显示各自 `data-tip` 状态文字，无标题行。移出 320ms 关闭，用 `pointerenter/pointerleave` + 三个布尔标记（球 / 下图标条 / 侧边栏图标条）跟踪鼠标位置；`positionBallPanel()` 在主球靠边时把放不下的一侧翻转到另一侧以保持可见。真实点击走 `pointerdown → pointerup`：按下时清除悬停计时并收起图标条，松开时若未发生拖动（位移 ≤ 4px）则发送 `TSB_TOGGLE_PAGE_TRANSLATION`（`action: 'toggle'`）由后台根据当前页面状态决定翻译或恢复；球体通过 `data-translated` 切换淡色/青绿样式，右下角的 `.tsb-ball-check` 小对号仅在已翻译时显示。默认位置用 `document.documentElement.clientWidth/clientHeight`（不含滚动条）计算，距右 10px、距底 130px，并在 resize 时重新锚定；用户拖动后的位置按 `right/bottom` 间距保存在 `selectionBallPos`，默认和自定义位置在侧栏开关后都会回到靠近右边的位置。侧边栏图标发送 `TSB_OPEN_SIDE_PANEL` 或 `TSB_CLOSE_SIDE_PANEL`：关闭时后台先发 `TSB_CLOSE_SIDE_PANEL_PAGE` 让真正的侧栏文档 `window.close()`（侧栏页已打开时用 `tabs.getCurrent()` 判断自己不是普通标签页），若仍检测到侧栏则用 `chrome.sidePanel.setOptions({enabled:false})` → 重新 `enabled:true` 兜底。整页翻译的双语模式已退回追加式排版：`content.js` 的 `applyBilingual` 在原文块末尾 `appendChild` 一个 `span.tsb-translation-block`，译文位于原文下方，不再使用绝对定位浮层。整页译文仍以 `tsbPageCache:<页面URL去掉#hash>` 为键持久化到 `chrome.storage.local`（`tsbPageCacheIndex` 记录最近 24 个页面用于清理；每页最多 1600 条 / 约 120 万字符），刷新后再翻译会先 `loadPageCache()`，命中缓存时状态文字带「本页译文来自本地缓存」。v1.8.2 的选区定位：小「译」按钮由 `quickAnchorFor()` 放在选中文字块右上角正上方（`left = rect.right - 17`，`top = rect.top - 40`，只有选区贴顶时才回退到选区下方）；点击后 `translateSelectionInline()` 先读取按钮的 `getBoundingClientRect()` 作为锚点，`positionBubbleAt(anchor)` 只按锚点和视口计算一次气泡的 `left/top/max-width`，加载中、成功、失败都不再重新定位，气泡 body 用内联 `max-height` 把放不下的内容改为内部滚动；所以译文框左上角 = 按钮原位，只向右下展开，不会跳动。侧栏布局：`body`/`main`/`.panel.active` 改为纵向 flex，`#textPanelFooter`（「网页版翻译」标题、`#webQuickLinks`、小提示）与 `#pagePanelFooter`（说明 `.notice`）用 `.panel-footer { margin-top: auto; padding-top: 14px; border-top: 1px solid var(--border) }` 贴到各自页签最底部。

实现上（v1.8.3 快捷键与设置页导航）：`lib.js` 新增 `DEFAULT_SETTINGS.selectionShortcut = 'double-space'`、`selectionShortcutEnabled = true`，以及 `normalizeSelectionShortcut()` / `normalizeSelectionShortcutChord()` / `selectionShortcutFromKeyboardEvent()` / `selectionShortcutLabel()`。设置页「快捷键」页签用 `#optShortcutRecordBtn` 进入录制，捕获双击 Space/Ctrl/Alt/Shift 或带修饰键的组合（如 `alt+keyd`），保存到 `chrome.storage.local.settings`。`selection-ball.js` 是 classic content script，所以内置了一份同格式的规范化逻辑，并在 `window` 的 keydown 冒泡阶段监听（不抢占页面自己处理并 `preventDefault()` 的按键、输入框/可编辑区域/按钮/链接）。默认双击空格时第一次按下先 `preventDefault()` 并启动 460ms 的兜底计时，若没有第二下就 `window.scrollBy()` 模拟一次翻页；第二下在 450ms 内到达则调用 `triggerSelectionShortcut()`，复用按钮模式的气泡定位并走同一个 `translateSelectionInline()` / `TSB_TRANSLATE_SELECTION` 流程。设置页布局：v1.8.2 修改的共享 `sidepanel.css` 会给设置页的 `body/main` 也加上 flex，导致左侧 sticky 导航跟随整页滚动；v1.8.3 在 `options.css` 中把设置页改成 `body.options-body { height: 100vh; overflow: hidden; display:flex; flex-direction:column }`，`.options-layout` 填满剩余高度，`.options-nav { position: static }` 固定在左列，只有 `.options-main { overflow-y:auto }` 独立滚动，`showSection()` 切换分类时把内容列滚回顶部。E2E 实测：1180×760 下左侧 5 个导航按钮的坐标在所有分类切换与内容滚动后完全一致，右侧内容列可滚动（scrollHeight 1559 / clientHeight 668），整页 `scrollTop` 始终为 0。

实现上（v1.8.4 气泡拖动与默认位置）：`quickAnchorFor()` 的水平定位由 `rect.right - QUICK_SIZE/2` 改为 `rect.right + QUICK_GAP`（6px），小「译」按钮离开选区右边缘并整体右移；`translateSelectionInline()` 仍然读取按钮的 `getBoundingClientRect()` 作为译文框锚点，所以拖动按钮后再点击会在拖动后的位置展开译文框。`selection-ball.js` 为 `#tsb-quick` 增加 `pointerdown/pointermove/pointerup/pointercancel` 拖动：位移超过 3px 才视为拖动，位置用 `clamp(…, 4, vw - QUICK_SIZE - 4)` / `clamp(…, 4, vh - QUICK_SIZE - 4)` 夹在视口内；拖动结束后用一个 `setTimeout(..., 0)` 标记吞掉紧随其后的 click，普通点击仍走原来的 `translateSelectionInline()`。译文框的拖动绑定在 `#tsb-bubble-head`（标题栏，含 `.tsb-bubble-grip` 拖动柄，`cursor: move`），忽略关闭按钮上的 pointerdown；拖动只更新 `left/top`，不调用 `positionBubbleAt()`，因此收起/译文更新逻辑不受影响。E2E 实测：拖动后译文框从 (510,152) 移到 (450,122) 且宽度、正文、显示状态不变；小「译」按钮从 (510,152) 拖到 (552,172)，点击后译文框左上角同样为 (552,172)。

实现上（v1.9.0 内置 PDF 阅读器）：`extension/pdfjs/` 是官方 `pdfjs-6.5.438-dist.zip` 的裁剪版（`build/pdf.mjs`、`pdf.worker.mjs`、`pdf.renderer.mjs`、`pdf.sandbox.mjs`；`web/viewer.html`、`viewer.mjs`、`viewer.css`、`images/`、`cmaps/`、`standard_fonts/`、`wasm/`、`iccs/`、`locale/{locale.json,en-US,zh-CN}`；`LICENSE`）。`viewer.html` 上加了 `data-tsb-viewer="pdf"`、引入 `../../pdf-viewer-bridge.css`，并在末尾加载 `../../selection-ball.js` 与 `../../pdf-viewer-bridge.js`（MV3 扩展页 CSP 不允许内联脚本，所以不用内联）。`manifest.json` 增加 `content_security_policy.extension_pages = "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'"`，没有新增权限、没有 `web_accessible_resources`（阅读器只由扩展自己打开）。`pdf-viewer-bridge.js` 负责：在 `#toolbarViewerRight` 插入「打开译侧栏」「打开本地 PDF」按钮（`chrome.sidePanel.open({windowId})` 在点击手势里同步调用，windowId 在页面加载时缓存）、没有 `file` 参数时显示落地页与「选择本地 PDF 文件」按钮（点击官方 viewer 动态创建的 `#fileInput`）、`documentloaded` 时隐藏落地页、`documenterror` 时弹出可见的红色错误 toast（官方 v6 viewer 加载失败时只写 console，没有可见错误框）、`?file=` 时隐藏落地页。`viewer.mjs` 的 `validateFileURL` 对 `chrome-extension://` 来源提前放行（否则官方演示页的同源校验会拒绝任何远程 `?file=`）；`defaultUrl` 默认值由 `compressed.tracemonkey-pldi-09.pdf` 改为空字符串，无 `?file=` 时不再请求已裁剪的示例 PDF（否则落地页会出现 404 的 ResponseException/红色错误 toast）。`selection-ball.js` 在文件顶部读取 `document.documentElement.getAttribute('data-tsb-viewer') === 'pdf'` 作为 `VIEWER_MODE`：`buildUi()` 里把悬浮球/两条图标条/状态条设为 hidden，`positionBall*`/`openBallPanel`/`refreshPageState` 直接返回（扩展页没有 `sender.tab`，不查询整页翻译状态）；`scheduleSpaceFallbackScroll()` 的兜底滚动改滚 `#viewerContainer`；`readSelectionInfo()` 里的 `normalizeViewerSelectionText()` 把跨行选区拼成一段（`-\n` 仅在字母连字符处合并、拉丁字符之间补空格、其余直接拼接）。侧栏把「翻译服务」页签及其中重复的三个服务列表/编辑对话框（HTML、CSS、JS 共约 290 行 CSS 与 600+ 行 JS）删掉，改为「PDF 阅读」页签（`#panel-pdf`）：`#openPdfLocalBtn` 打开 `pdfjs/web/viewer.html`、`#openCurrentPdfBtn` 用 `chrome.tabs.query({active:true, windowId})` 取当前标签页并校验 `.pdf`、`#pdfUrlInput` + `#openPdfUrlBtn` 经 `normalizePdfSourceUrl()` 规范化后用 `?file=encodeURIComponent(url)` 打开；缺服务时的 `switchTab('services')` 全部改为在设置页打开 `options.html#providers`（`options.js` 新增 `showSectionFromHash()` 与 `hashchange` 监听，点击设置页左侧分类也会 `history.replaceState` 更新 hash）。`background.js` 新增 PDF 链接右键菜单 `tsb-open-pdf-link`（`contexts:['link']` + `targetUrlPatterns` 匹配 `.pdf`，点击时校验链接是 http/https、在同一窗口 `chrome.tabs.create` 用 `pdfjs/web/viewer.html?file=…` 打开），并给 `TSB_OPEN_SIDE_PANEL` 补了无 `sender.tab`（扩展页）时用 `tabs.query({active:true,lastFocusedWindow:true})` 取窗口的兜底。划词进侧栏的数据流没有新协议：复用 `TSB_GET_SELECTION_CONTEXT` → `TSB_SEND_SELECTION_TO_PANEL` → `chrome.storage.session.pendingSelection` → 侧栏 `storage.onChanged` 自动翻译，`publishPendingSelection()` 早就兼容 `tab=null`。

实现上（v1.9.1 右键「用「译侧栏」打开」/ 拖放 / 本地 file://）：`background.js` 新增常驻菜单 `tsb-open-pdf`（标题「用「译侧栏」打开」，上下文 `['page','frame','selection']`）。点击时先在用户手势内调用 `openSidePanelFromMenu(tab)`（复用既有 `sidePanel.open` 流程与兜底），再异步解析目标 PDF：① 依次检查 `info.linkUrl / info.frameUrl / info.pageUrl / tab.url` 是否 `isPdfDocumentUrl()`（新增于 `lib.js`，接受 http/https/file 的 `.pdf` 路径）；② 查询 `chrome.tabs.query({active:true,lastFocusedWindow:true}).url`——Edge 内置 PDF 阅读器给菜单回调的 `pageUrl` 是它内部的 `chrome-extension://mhjfb…/edge_pdf/index.html`，`tab.id=-1` 且没有 URL，但真实活动标签页的 `url` 仍是 PDF 自身（隔离 Edge 实测：用内置阅读器打开用户桌面上的 GD32F470 手册后，`tabs.query` 拿到 `file:///…/GD32F470xxDatasheet…pdf`）；③ 用 `tabs.sendMessage(tabId,{type:'TSB_FIND_PDF_URLS'})` 让 `selection-ball.js` 的 `findEmbeddedPdfUrls()` 返回页面内 `iframe[src]/embed[src]/object[data]`、`performance` 中的 `.pdf` 资源与 `.pdf` 链接（立创商城规格书页的跨域 iframe PDF 即由此命中），内容脚本较旧时再用 `chrome.scripting.executeScript` 注入同样的顶层扫描兜底。解析到后打开 `pdfjs/web/viewer.html?file=<编码 URL>`；`file://` 目标改用 `?tsbOpen=<编码 file URL>`（`pdfReaderUrlFor()`）。解析不到时写 `chrome.storage.session.pdfMenuNotice`，侧栏监听 `session` 的 `storage.onChanged` 切到「PDF 阅读」页签并显示提示（`handlePdfMenuNotice()` / `checkPdfMenuNotice()`）。`sidepanel.js` 的 `openCurrentTabPdf()` 改用 `isPdfDocumentUrl()`（含 file://），`pdfReaderUrl()` 对 `file:` 生成 `?tsbOpen=`。`pdf-viewer-bridge.js` 读取 `tsbOpen`：http(s) 直接 `PDFViewerApplication.open({url})`；`file://` 先 `chrome.extension.isAllowedFileSchemeAccess()`，允许时用 `XMLHttpRequest`（`responseType:'arraybuffer'`）读取本地文件，转成 `Blob` 的 object URL 后 `open({url, originalUrl})`（与官方文件选择同一路径），不允许/读取失败时显示带「打开扩展详情页开启文件访问」按钮的落地页警告与 toast（`#tsb-pdf-landing-warning` / `#tsb-pdf-landing-details`）。为让该 XHR 通过，`viewer.html` 的 meta CSP `connect-src` 增加了 `file:`（清单的 `extension_pages` CSP 不变，仍只多 `wasm-unsafe-eval`）。拖放方面：落地页从 `<body>` 移到官方 `#mainContainer` 内，复用官方挂在 `#mainContainer` 上的 `dragover/drop` 处理（其处理器检查 `dataTransfer.files[0].type === 'application/pdf'` 后派发 `fileinputchange`）；桥接另加 window 级 dragover/drop 兜底（覆盖落在 `#mainContainer` 之外的拖放与 MIME 为空的 `.pdf`），同样派发 `eventbus fileinputchange` 让官方 `onFileInputChange` 用 blob URL 打开。E2E 新增：合成 `DragEvent`+`DataTransfer` 拖放到落地页（断言落地页 parent 为 `mainContainer`、drop 被 preventDefault、`dropped-local.pdf` 2 页 7 span 且落地页隐藏，再验证 `DOM.setFileInputFiles` 仍可用）、`?tsbOpen=<http>`、`?tsbOpen=<file://>`（隔离 profile 中解压扩展默认可读文件，2 页 7 span）、不存在的本地文件（警告+详情按钮+toast）、侧栏「打开当前标签页 PDF」对活动 `file://` 标签页生成 `?tsbOpen=`、`TSB_FIND_PDF_URLS` 返回 iframe PDF、右键处理函数对 iframe 页面（`?file=`）、模拟 Edge 内置阅读器本地/远程回调（`?tsbOpen=file` 与 `?file=`）以及无 PDF 页面（提示且不新开标签页）。另外用隔离无头 Edge 实测：真正用 Edge 内置 PDF 阅读器打开用户本地的 GD32F470 手册后触发上述菜单处理函数，新建的 `?tsbOpen=file…` 阅读器成功加载 **125 页 / 655 个文字层 span**（无权限/加载告警）。

实现上（v1.9.2 侧栏自动打开修复）：`chrome.sidePanel.open()` 必须在点击的用户手势仍有效时调用；而 Edge 内置 PDF 阅读器（以及立创商城 iframe 里的同一个 PDF 阅读器）在 `contextMenus.onClicked` 里给的是一个**虚拟标签页**（`id=-1`、没有 `windowId`）。v1.9.1 遇到这种情况会走带 `await` 的兜底（先 `tabs.query`/`windows.getLastFocused` 再 `sidePanel.open`），手势在 `await` 之后已经失效，`sidePanel.open` 被浏览器拒绝（控制台 `sidePanel.open() may only be called in response to a user gesture`），所以侧栏不出现。v1.9.2 改为：① 把窗口 id 编进右键菜单项的 id——随窗口焦点/标签页激活重建三个会打开侧栏的菜单项（`tsb-open-sidebar:<windowId>`、`tsb-translate-selection:<windowId>`、`tsb-open-pdf:<windowId>`；id 存在浏览器的菜单注册表里，**Service Worker 冷启动后仍然带着窗口 id**，同时把当前窗口 id 记到 `chrome.storage.session.menuWindowId`）；② `handleMenuClick` 从 `info.menuItemId` 的 `:<数字>` 后缀同步解析出窗口 id，传给 `openSidePanelFromMenu(tab, menuWindowId)` / `handleOpenPdfMenuItem(info, tab, menuWindowId)`，在用户手势内**同步**调用 `chrome.sidePanel.open({ windowId })`（普通网页的右键仍优先用回调里的 `tab.windowId`；模拟/旧版无后缀的 id 仍兼容）；③ 右边栏与阅读器新标签页都用同一个窗口 id；④ 右键项打开的阅读器 URL 追加 `&tsbMenu=1`，`pdf-viewer-bridge.js` 在页面加载约 1.5 秒后通过 `TSB_GET_SELECTION_CONTEXT` 查询侧栏状态，若仍未打开就弹出提示「如果右侧译侧栏没有自动出现，请点上方『打开译侧栏』或浏览器工具栏的『译侧栏』图标」作为兜底（`hintIfPanelClosed()`）；⑤ 后台仍维护 `lastKnownWindowId` 缓存（聚焦/标签页激活/更新事件 + 启动刷新）用于无 windowId 时的 `tabs.create` 与 `TSB_OPEN_SIDE_PANEL` 兜底，并暴露 `__tsbGetLastKnownWindowId()` 测试钩子。E2E 新增断言：`chrome.storage.session.menuWindowId`、`__tsbGetLastKnownWindowId()` 与当前聚焦窗口 id 一致；右键菜单模拟调用改用带 `:<windowId>` 的 id；右键项打开的阅读器 URL 带 `&tsbMenu=1`；侧栏未连接时打开 `?file=…&tsbMenu=1` 阅读器会出现上述提示（关闭侧栏连接的状态下验证）。注意：CDP `Runtime.evaluate` 无法模拟真实用户手势，`sidePanel.open` 在自动化里会以手势错误被拒绝（因此 E2E 只断言菜单 id/窗口绑定/提示等可验证部分）；真实右键点击时该调用发生在 `contextMenus.onClicked` 回调的同步阶段，属于浏览器认可的用户手势路径（与 Chrome 官方 sidePanel 文档的 contextMenus 示例一致）。

实现上（v1.9.3 设置页样式修复）：v1.9.0 精简侧栏时删掉了 `sidepanel.css` 中旧「翻译服务」页签的整块 CSS（v1.8.4 的第 855–1143 行，共 38 个选择器），但 `options.html` 从 v1.8.4 起就依赖这些共享类来渲染服务列表和编辑对话框（设置页只额外加载了 `options.css`）。结果 `options.js` 里 `makeTinyButton()` 生成的 `tiny-btn`、`service-card / service-main / service-name / service-meta / service-actions`、`switch / track`、`badge`、`stack`、`mt`、`dialog / dialog-head / dialog-body / dialog-foot`、`form-stack / form-message / check-row / spacer` 等全部没有样式，按钮退回浏览器原生外观，开关变成裸复选框，对话框也没有圆角/遮罩/固定宽度（用户截图里正是这一现象）。v1.9.3 把这 38 个选择器的规则**原样**恢复到 `options.css`（`options.html` 本来就在加载它；侧栏不再需要这些样式），并加注释说明来历；没有改动 `options.js` / `options.html` 的结构与功能。回归测试：`tests/lib.test.mjs` 新增第 14 组——自动收集 `options.html` / `options.js` 用到的全部 class，要求它们在 `sidepanel.css` + `options.css` 中都有定义（缺失即失败），并逐个断言 38 个选择器存在；`tests/e2e.mjs` 在渲染后的设置页上断言计算样式（`.service-card` flex / 圆角 12px / 实线边框 / 非 none 阴影、`.tiny-btn` 圆角 7px / 字号 11px / 背景非原生 `rgb(239, 239, 239)`、`.service-actions` flex + gap 4px、`.badge` 圆角 99px / 字号 9.5px、`.switch .track` absolute / 圆角 99px、`.stack` column / gap 7px / margin-top 9px、`.mt` margin-top 8px、`.dialog` 圆角 16px / padding 0 / 实线边框、`.dialog-head` flex + space-between、`.dialog-foot` flex + 顶部实线、`.form-message` 圆角 9px / 字号 12px）以及打开的 `#providerDialog` 约 440px 宽且水平居中；同时生成 `docs/screenshot-options-services.png`、`docs/screenshot-options-web.png`（`screenshot-options.png` 重新生成，版本号 v1.9.3）。

**真实 Edge 验证（2026-12-30，不改代码）**：在可见的隔离 Edge 159.0.4402.78（独立 profile，`--load-extension` 加载 v1.9.2 的 `extension/`）中，用 Edge 内置 PDF 阅读器打开本地 `file://` 的 `tests/fixtures/sample-text.pdf`，以**真实鼠标**拖选一行文字并右键，Edge 原生菜单（可访问性树）出现「译侧栏 · Translate Sidebar」子菜单，内含「用「译侧栏」翻译所选文字」「用「译侧栏」打开」；以**真实键盘**（Down×9 → Right → Down → Enter）选中并执行「用「译侧栏」打开」后，约 3 秒内右侧出现 `chrome-extension://…/sidepanel.html` 侧栏（`chrome.runtime.getContexts({contextTypes:['SIDE_PANEL']})` 返回 1 个），同窗口新标签页打开 `pdfjs/web/viewer.html?tsbOpen=file%3A…&tsbMenu=1` 并加载本地 PDF（2 页/7 个文字 span，工具栏含「打开译侧栏」「打开本地 PDF」）。随后关闭侧栏与阅读器标签、等待 45 秒并用 CDP HTTP 列表确认**没有 service_worker 目标（SW 已休眠）**，再重复同一真实右键 + 键盘操作：侧栏仍自动弹出、阅读器仍加载成功，成功后 SW 目标重新出现——**冷启动场景有效**。截图：`docs/screenshot-v192-real-edge-verify.png`。补充说明：最后一下菜单项是由真实键盘在原生菜单中执行（CUA 的安全检查拒绝把系统鼠标移到被菜单弹窗覆盖的坐标；UIA Invoke 也成功一次，结果相同）；立创商城 iframe 规格书页共用同一 `handleMenuClick` 路径，但需要联网/登录，本轮未重复做原生菜单点击。

### 翻译当前网页

1. 切换到要翻译的普通网页（`http://` / `https://`；本地文件需在扩展详情里开启「允许访问文件网址」）。
2. 侧栏切到「网页翻译」，选择目标语言、显示方式、译文样式和翻译服务；也可以直接点击悬浮球主图标（网页翻译）或侧栏的「翻译当前网页」。
3. 点「翻译当前网页」。会显示 `已翻译 X / Y 段` 的进度；可随时「取消」。
4. 完成后可点「恢复原网页」还原。切回已翻译的页面，可点「刷新状态」重新读取任务状态。

限制与说明：

- 不能注入脚本的页面：`edge://` 内置页、其他扩展页面、Edge 加载项商店、PDF 阅读器等；浏览器会拒绝访问。
- 只翻译点击时当前页面上已存在的文本；滚动后懒加载出来的新内容需要再点一次。
- 不翻译 `script/style/code/pre/textarea/input`、`translate="no"`、`.notranslate`、`aria-hidden="true"` 内容；看起来已经是目标语言的段落会跳过。
- 单次最多处理前 1500 个文本分组（页面特别长时状态里会提示）；需要时可以再次点击。
- Google 免费接口/MyMemory 等免费服务可能限流或额度不足；长文建议临时换 DeepL、OpenAI 兼容接口或本地模型。
- 图片/Canvas 中的文字不会翻译。

**整页翻译的速度优化：**

- OpenAI 兼容接口不再“一段一次请求”，而是把当前批次中的多段文本组成一个 JSON 数组一次性发送（最多 12 段、约 6000 字符，默认 3 并发），模型返回 JSON 字符串数组；如果模型没有按格式返回，会自动退回逐段请求，避免页面显示错误内容。
- DeepL API 使用原生批量 `text` 数组（最多 18 段、约 8000 字符，默认 3 并发）；Google、百度、有道、LibreTranslate、MyMemory 等仍按各自接口限制逐段调用，但并发数有所提高。
- 页面内重复文本只翻译一次；内容脚本保留翻译结果缓存，切换双语/仅译文或再次翻译相同文本时直接复用；结果还会持久化到本机，刷新页面后再点翻译可直接秒出（见上方「跨刷新翻译缓存」）。
- 改变双语译文样式只是更新 CSS 属性，不会重新调用翻译服务。切换显示模式时，完全相同的文本会命中缓存；如果「仅译文」需要翻译的文本片段与「双语对照」不同，仍可能需要补译这些片段。
- 批量大小、并发和 6000/8000 字符上限是扩展内置值，不需要用户配置；不同模型/服务的限流和上下文长度仍可能影响实际速度。

### 有文字层的 PDF：直接选中文字翻译（不用 OCR）

像 Edge 自带“翻译”那样选中 PDF 中的文字翻译，适合**有文字层、可选中复制**的 PDF（例如你截图里的 GD32 数据手册）：

1. 在 Edge 内置 PDF 阅读器里选中要翻译的文字 → **右键** → 选择 **「用译侧栏翻译所选文字」**。浏览器会把选区文字交给扩展，即使这个 PDF 在受保护的 PDF 阅读器里（Edge 这时给扩展的 `tab.id` 可能是 `-1`，本扩展已做兼容），侧栏也会填入并自动翻译。
2. 或者：选中文字后按 **Ctrl+C** → 在侧栏「文本翻译」里点 **读取剪贴板**（会自动填入并翻译）；也可以直接在输入框按 Ctrl+V 粘贴。

如果侧栏当时是关闭的，右键菜单会自动尝试打开；万一浏览器不允许在 PDF 阅读器上自动打开，工具栏的「译侧栏」图标会显示一个 **译** 字徽标，点一下图标即可打开侧栏并自动翻译刚才暂存的选区。

> 扩展不能向 Edge 内置 PDF 阅读器注入普通网页脚本，所以无法自动监听 PDF 里的鼠标划选；上面两条是浏览器允许获取 PDF 选区文字的方式。**扫描版 PDF（没有文字层、选不中文字）不能右键取词**，请用下面的截图 OCR 翻译。

### 内置 PDF 阅读器（v1.9.0）

如果你想要“像网页一样在 PDF 里划词，直接进侧栏翻译”，用扩展自带的 PDF 阅读器（不用 OCR，也不用右键）：侧栏第 4 个页签「**PDF 阅读**」→ 选择入口：

1. **打开本地 PDF**：在新标签页打开阅读器，点「选择本地 PDF 文件」（或工具栏「打开本地 PDF」）选择本地文件；也可以把 PDF 拖进阅读器页面。本地文件不需要 `file://` 权限，也不会离开你的电脑。
2. **打开当前标签页 PDF**：当前标签页是以 `.pdf` 结尾的网址（包括 Edge 内置 PDF 阅读器正在显示的 PDF）时，点一下就在扩展阅读器里重新打开同一地址。没有 `.pdf` 后缀的 PDF 网址请用下面的输入框。
3. **输入 PDF 网址**：粘贴 `http://` 或 `https://` 的 PDF 网址（漏写协议会自动补 `https://`），点「打开 PDF 网址」。

打开后：

- 阅读器工具栏右侧有「**打开译侧栏**」和「**打开本地 PDF**」。浏览器规定侧栏只能由用户手势打开，所以第一次请点「打开译侧栏」（或浏览器工具栏的「译侧栏」图标）；侧栏打开后，在同一窗口的阅读器里**每次拖选文字都会直接进入侧栏「文本翻译」并自动翻译**，PDF 页面内不再出现小按钮。
- 侧栏没有打开时，拖选 PDF 文字会像普通网页一样出现小「**译**」按钮；点击显示译文气泡，可以按住按钮/气泡标题栏拖动；也可以选中后**连按两次空格**直接翻译。单击空格仍然翻页（阅读器里滚动的是 `#viewerContainer`，不是整个窗口）。
- PDF 的文字层跨行时会有换行和行尾连字符：扩展会先把选区拼成一段再发送——英文断行补一个空格，行尾 `-` 直接合并（`PDF hyphen-` / `ation` → `PDF hyphenation`），中文直接拼接。这样翻译结果不会在句中带换行或断词。
- 阅读器右上角的「工具」菜单里是官方 viewer 的其它按钮（下载、打印、文档属性等）；工具栏的打开文件/下载/打印入口与官方版一致。
- **扫描版/图片型 PDF 没有文字层**，在阅读器里选不了文字，请用「截图翻译」的 OCR。
- 远程 PDF 由阅读器页面直接向该网址请求（HTTP 缓存、登录 Cookie 和跨域规则与浏览器一致）；个别需要特殊认证、只允许内置阅读器、或服务器限制跨域的 PDF 可能加载失败，这时阅读器会弹出红色提示，可以先把文件下载到本地再用「打开本地 PDF」。
- PDF 链接右键菜单：在网页里的 `.pdf` 链接上右键 →「用「译侧栏」PDF 阅读器打开链接」，会在同一窗口的新标签页用内置阅读器打开。

> 说明：内置阅读器是随扩展打包的官方 PDF.js **6.5.438** 发行版（来自 [mozilla/pdf.js releases](https://github.com/mozilla/pdf.js/releases) 的 `pdfjs-6.5.438-dist.zip`，Apache-2.0，许可证随扩展附带在 `pdfjs/LICENSE` 及 `pdfjs/web/*/LICENSE*`）。为了控制体积，只保留 `zh-CN` 与 `en-US` 两种界面语言（其它语言的浏览器界面回退到英文），不打包 source map、示例 PDF 与调试器；`pdfjs/web/viewer.mjs` 只改了一处：扩展来源（`chrome-extension://`）跳过官方演示页的 `file` 同源检查，这样扩展阅读器才能打开 http/https 的远程 PDF。扩展页 CSP 仅额外允许 `'wasm-unsafe-eval'`，供 PDF.js 的 JPEG2000/JBIG2/色彩管理 WASM 解码器使用（没有放开 `unsafe-eval`，也没有远程脚本）。另外，为读取用户通过「允许访问文件网址」授权的本地 PDF，`viewer.html` 页面自身的 meta CSP 在 `connect-src` 中额外包含 `file:`（清单的 `extension_pages` CSP 不变）。离线加载的 worker、CMaps（中日韩等字符映射）、标准字体、WASM 与图标全部来自扩展本地文件。

### 右键「用「译侧栏」打开」与拖放（v1.9.1）

**在 Edge 默认 PDF 阅读器里**

1. 在 Edge 里正常打开一个 PDF（本地文件或 `https://…/x.pdf` 链接，都由 Edge 自带的 PDF 阅读器显示）。
2. 选中文字后右键 → 选择 **「用「译侧栏」打开」**（在 Edge 内置阅读器的菜单里，它与「用「译侧栏」翻译所选文字」并列出现；Edge 内置阅读器只对选中文字后的右键显示扩展项，所以请先选中文字）。
3. 扩展会立即打开右侧「译侧栏」，并在新标签页用内置阅读器打开同一个 PDF。之后在阅读器里划词，文字会直接进入侧栏「文本翻译」并翻译。**v1.9.2** 起侧栏是在右键点击的用户手势内同步打开的（不再等异步查询）；若在某些环境里侧栏仍没有自动出现，阅读器页会在约 1.5 秒后显示提示，点上方「打开译侧栏」或浏览器工具栏的「译侧栏」图标即可。**已在 Edge 159 实测**：从内置 PDF 阅读器右键并执行该项后，右侧译侧栏会自动弹出，同时在新标签页打开内置阅读器（详见下方测试记录）。
4. 第一次把**本地** `file://` PDF 交给内置阅读器时，需要打开扩展的「允许访问文件网址」：`edge://extensions/` → 译侧栏 → 详细信息 → 打开「允许访问文件网址」。如果没开启，阅读器页面会显示红色指引和「打开扩展详情页开启文件访问」按钮，也可以直接点「选择本地 PDF 文件」手动打开。开启一次后对其它本地 PDF 也一直有效；远程 `https://` PDF 不需要这个开关。

**在把 PDF 嵌在网页里的规格书页面（例如立创商城）**

立创商城的规格书页是在一个跨域 `<iframe>` 里直接放入 PDF 链接（`https://atta.szlcsc.com/upload/public/pdf/source/…pdf#page=1&view=fitH`），里面实际上是 Edge 自带的 PDF 阅读器（扩展脚本注入不进去，所以原来只能右键翻译所选文字或用截图 OCR）。v1.9.1 起：

1. 在该规格书页面（或页面里的 PDF 区域）上右键 → **「用「译侧栏」打开」**。
2. 扩展会扫描页面里的 `iframe[src]` / `embed` / `object[data]`、加载过的 PDF 资源和 PDF 链接，找到 PDF 后用内置阅读器打开（同一窗口），并打开右侧侧栏。
3. 之后在阅读器里划词即直接进侧栏翻译。如果右键的页面里没有任何可识别的 PDF，则不会打开阅读器，而是在侧栏「PDF 阅读」页签提示没有找到。
4. 已知限制：扫描只识别 `.pdf` 结尾的网址（含 `iframe` / `embed` / `object` 里的这些网址）。如果站点把 PDF 字节流藏在 `blob:`、`data:` 或没有 `.pdf` 后缀的接口后面，自动扫描找不到；这时可在「PDF 阅读」页签粘贴从开发者工具/网络面板拿到的 PDF 网址，或先下载文件再用「打开本地 PDF」。如果页面只是用 canvas/图片逐页绘制 PDF（没有 PDF 文件），请用「截图翻译」。

**拖放本地 PDF**

在侧栏「PDF 阅读」页签点「打开本地 PDF」后会打开译侧栏自己的阅读器落地页；此时直接把本地的 `.pdf` 文件从资源管理器拖到该页面：会在**译侧栏的 PDF 阅读器里打开**（拖到落地页或阅读器页面其它区域都支持），不会再被 Edge 自带的 PDF 阅读器打开。同样可以用落地页的「选择本地 PDF 文件」或工具栏的「打开本地 PDF」。

> 右键菜单项「用「译侧栏」打开」对所有页面可见（page / frame / selection 上下文）；页面里没有可识别的 PDF 时只会在侧栏给出提示，不会打开新标签页。

### PDF 与截图翻译（OCR）

Edge 的内置 PDF 阅读器不允许扩展注入 `content.js`，所以整页翻译无法处理 PDF；但扩展可以**截取当前可见区域**（`chrome.tabs.captureVisibleTab`）。截图翻译流程：

1. 打开 PDF / 扫描件（或任何文字无法直接选中的页面），让要翻译的部分显示在屏幕上。PDF 可以先用 Edge 阅读器的 `+` 放大文字。
2. 侧栏切到 **截图翻译** → 点 **截取当前可见区域**。只会截取当前视口里看得到的部分，不是整个 PDF；向下滚动或翻页后重新截取即可。
3. 在侧栏的截图里**按住鼠标左键拖动**，框选要翻译的那一小块区域。只识别选框内的内容，所以选区越小越快、小字识别也更准；不需要点 **全图（较慢）**。如果当前已经是整张全图高亮选区，直接在图上重新拖一个框即可替换它。
4. 点 **识别并翻译所选区域**。会先 OCR 识别文字（显示在上方“OCR 识别结果”文本框里，可直接修改），再用当前翻译服务翻译成上方“目标语言”。
5. 可点 **重新翻译** 或 **复制**。识别结果为空/有错时：重新框选更清晰的区域、放大 PDF、或换一个 OCR 服务。

**想直接截取鼠标框选的屏幕区域？** 在 Edge 内置 PDF 阅读器上，浏览器不允许扩展在真实 PDF 画面上放选区遮罩，所以没有“点击后在 PDF 上直接拉框”的一键方式；替代做法是：

- 直接在当前侧栏截图上拖动框选（OCR 实际只用选框内裁剪图，不会识别整张全图）；
- 用 Windows 自带截图（**Win+Shift+S**）或任意截图工具直接框选屏幕区域，然后回到「截图翻译」页按 **Ctrl+V**（或点「粘贴截图」）粘贴进来，再框选识别。粘贴的图片不会保存到磁盘。

> 截图里出现 **“无法连接 Windows OCR 助手 / Failed to fetch”**，通常不是 OCR 识别错了，而是 OCR 助手没有启动：先双击解压文件夹里的 `ocr-helper\start-windows-ocr.cmd`，保持黑底窗口开启再重试；或者运行一次 `install-windows-ocr-autostart.cmd` 让它隐藏启动并登录自启。同样，选 RapidOCR 时如提示连不上 `127.0.0.1:9003`，说明 `rapidocr_api` 尚未安装或服务未启动。截图翻译页的 OCR 下拉框下方也会显示当前服务的启动提示。
> 你给的那张 1921×1282 的整页 PDF 截图里，文字只占几个像素高；整页喂给 Windows 自带 OCR 效果差、速度慢是正常现象。**把 PDF 放大后只框选一段**，或者改用下面的 RapidOCR 会明显改善。

**能不能完全不启动任何本地程序、点击就用？** 浏览器扩展本身没有 OCR API；经实测，这台 Edge 159 也没有开放桌面端的 `TextDetector`（ScreenAI）图像文字识别接口。所以本地免费的 OCR 必须有一个可调用的引擎（Windows OCR 助手或 RapidOCR 的 Python 服务），无法凭空内置；上面的一键自启脚本把“每次手动启动”变成了“安装一次后自动后台运行”。如果希望完全不需要安装本地组件：在 OCR 服务里改用 **OCR.space**（申请免费 API Key）或 **AI 视觉模型**（填 OpenAI 兼容的地址、Key、视觉模型名），配置一次之后点识别即可直接联网识别，代价是截图会上传到对应服务、可能有额度/费用。

**OCR 识别服务**在设置页的「OCR 识别」分类里管理（v1.9.0 起侧栏「截图翻译」页只保留 OCR 服务下拉框与使用入口，缺服务时会跳转到设置页）。默认自带：

| OCR 服务 | 需要填写 | 说明 |
| --- | --- | --- |
| Windows 本地 OCR（免费，默认启用） | OCR 助手地址（默认 `http://127.0.0.1:17890/ocr`）、识别语言 | 使用 Windows 10/11 自带的 OCR 引擎（`Windows.Media.Ocr`），**完全离线、免费**，图片不上传。先双击 `ocr-helper\start-windows-ocr.cmd` 启动助手并保持窗口打开。自动模式优先使用已安装的简体中文引擎（它也能识别英文），识别语言取决于 Windows 已安装的 OCR 语言包（可在 Windows 设置 → 时间和语言 → 语言和区域 → 语言选项 中安装“光学字符识别”）。 |
| **RapidOCR 本地服务（开源，默认启用可选）** | RapidOCR API 地址（默认 `http://127.0.0.1:9003/ocr`） | [RapidOCR](https://github.com/RapidAI/RapidOCR) 是 PaddleOCR 模型的 ONNX 轻量部署（Apache-2.0），CPU 也能快速离线运行，对中英文/混排小字通常明显好于 Windows 自带 OCR。需要 Python 3.9+，执行一次 `pip install rapidocr_api`，之后每次双击 `ocr-helper\start-rapidocr-api.cmd` 启动本地服务（官方 [RapidOCRAPI](https://github.com/RapidAI/RapidOCRAPI)，默认端口 9003）。首次运行可能需要联网下载模型，之后可离线。 |
| OCR.space | API Key；Engine 2 / 3 | 到 [ocr.space 免费申请 API Key](https://ocr.space/ocrapi/freekey)。免费版有每日/每月额度和单文件 1MB 限制，**选区图片会上传到 OCR.space**。 |
| AI 视觉模型（OpenAI 兼容） | Base URL、API Key（本地 Ollama 可留空）、视觉模型名称；可选提示词 | 调用 OpenAI 兼容的视觉对话接口（`image_url`）。可选 GPT-4o、通义千问 VL（如 `https://dashscope.aliyuncs.com/compatible-mode/v1`）、本地 Ollama 视觉模型等。**图片会发送到该接口**。 |

关于 Windows OCR 助手：

- 它只监听本机 `127.0.0.1:17890`，不对外网开放，不需要管理员权限；关闭黑底窗口即停止。
- 如果 `17890` 端口被占用，可用 `start-windows-ocr.cmd 17891` 换端口，再在 Windows OCR 服务的编辑框里把“OCR 助手地址”改成 `http://127.0.0.1:17891/ocr`。
- 不想每次看到黑窗口：运行一次 `install-windows-ocr-autostart.cmd`（在当前用户的启动文件夹创建快捷方式，并用隐藏窗口启动助手；不需要管理员权限）。卸载/停止用 `remove-ocr-autostart.cmd`。
- 不想用本地助手时，可以在 OCR 服务列表里停用它，改用 OCR.space / AI 视觉模型（它们同样需要网络，可能产生费用）。

关于 RapidOCR：

- 默认地址 `http://127.0.0.1:9003/ocr`；`ocr-helper\start-rapidocr-api.cmd` 调用的官方服务命令是 `rapidocr_api -ip 127.0.0.1 -p 9003`。
- 这条路线需要你自己准备 Python 环境；如果没装过 Python，可以用 Windows 本地 OCR 或 OCR.space / AI 视觉模型，不需要额外安装。
- 端口冲突时，可以 `rapidocr_api -ip 127.0.0.1 -p 9004` 然后修改扩展里 RapidOCR 服务的“RapidOCR API 地址”。
- 不想每次手动启动：安装好 `rapidocr_api` 之后运行一次 `install-rapidocr-autostart.cmd`；同样可用 `remove-ocr-autostart.cmd` 取消。
- 识别质量仍需按你的 PDF 实测；对扫描件/小字，先放大 PDF（或放大截图区域的源页面）通常比整页识别好得多。

### GitHub 上的开源 OCR 选型（供参考）

以下 Star 数为 2026-12-29 通过 GitHub API 查到的量级，仅供选型参考：

| 项目 | Star / 许可证 | 特点 | 适合本扩展吗 |
| --- | --- | --- | --- |
| [RapidOCR](https://github.com/RapidAI/RapidOCR) | ≈8.9k / Apache-2.0 | PaddleOCR 模型的 ONNX 运行时部署，CPU 快、安装轻，中英文/混排支持；官方带 `rapidocr_api` HTTP 封装 | **首选，已接入**。默认端口 9003，适合截图这种“小块、要快”的场景 |
| [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) | ≈95k / Apache-2.0 | 大而全：PP-OCRv5/v6、100+ 语言、版面/表格，也有更强的 PaddleOCR-VL 文档模型；依赖 PaddlePaddle，安装和资源占用更重 | 追求更高准确率、愿意折腾环境或已有 GPU 时可选；需要自己包一个 HTTP 接口 |
| [Surya](https://github.com/datalab-to/surya) | ≈21.7k / 代码 Apache-2.0，权重有额外条款 | OCR + 版面分析 + 阅读顺序 + 表格；90+ 语言；依赖 PyTorch，模型较大 | 复杂 PDF 文档/表格流水线适合；单张截图实时翻译偏重 |
| [Tesseract](https://github.com/tesseract-ocr/tesseract) | ≈78k / Apache-2.0 | 老牌 OCR，轻量、生态广；中文小字、扫描噪声下准确率通常不如 PaddleOCR/RapidOCR | 不推荐作为“比 Windows OCR 更好”的主力；简单清晰英文还行 |
| [DeepSeek-OCR](https://github.com/deepseek-ai/DeepSeek-OCR) | ≈24k / MIT | 视觉语言模型 OCR（3B 级），复杂文档/结构化提取强；需要较强显卡，单张推理也更慢、占用显存 | 质量优先且有大显存可考虑；不适合作为默认的快速截图 OCR |
| [GOT-OCR2.0](https://github.com/Ucas-HaoranWei/GOT-OCR2.0) | ≈8.2k / 许可证未在仓库元数据声明 | 端到端通用 OCR 模型，公式/表格等较强；需 GPU 环境 | 适合研究/重文档；不是轻量本地截图的首选 |

结论：**想比 Windows 自带 OCR 更准、又要快和本地离线，优先用 RapidOCR（已经接进扩展）**；如果还不满意，可以再考虑 PaddleOCR 或视觉大模型。

### 网页版翻译（右侧小窗）

「文本翻译」页最底部页脚里的「网页版翻译」按钮（Google、DeepL、百度、必应…）以及设置页「翻译服务」分类里的网页版列表，点击后会在一个独立的窄 Edge 窗口中打开对应网站，并尽量贴到当前 Edge 窗口右侧。输入框里有待翻译文字时会填入（做 URL 编码后放进模板）；输入框为空时会尝试读取当前网页选中的文字；都没有就只打开该网站首页。

可以在设置页「翻译服务」的「网页版翻译（右侧小窗）」中添加、编辑、删除网址模板。可用占位符：

| 占位符 | 含义 |
| --- | --- |
| `{text}` | 当前文本（已 URL 编码） |
| `{textRaw}` | 当前文本（原始文本，谨慎用于网址里） |
| `{sl}` | 当前选中的源语言代码，如 `en`、`auto` |
| `{tl}` | 当前目标语言代码，如 `zh-CN` |
| `{url}` / `{urlRaw}` | 当前网页地址（编码/原始） |
| `{title}` | 当前网页标题（已 URL 编码） |

说明：**网页版翻译是单独的窄窗口，不是嵌入侧栏里的 iframe**。大型翻译网站普遍用 `X-Frame-Options` / CSP 禁止被嵌入，扩展无法可靠地把它们塞进侧栏；独立窄窗能保留网站的登录状态、复制粘贴等功能。这个窗口没有系统级“总在最前”权限，被其他窗口遮挡时再点一次侧栏按钮会重新聚焦/复用该窗口。

## 数据、权限与隐私

- 所有设置（含 API Key）只存在本机浏览器的 `chrome.storage.local`，不启用同步；**API Key 是明文保存在浏览器扩展存储里的**，请不要在共享电脑的浏览器资料里保存敏感 Key。
- 本扩展没有自己的服务器、账号体系、会员订阅、云同步、统计或遥测；**不包含视频字幕翻译、视频/音频上传、漫画翻译、在线 PDF/EPUB 文档上传等功能**。只有这些情况会产生网络请求：
  - 你点「翻译」/「测试连接」/整页翻译时，扩展把待翻译文本发送到你选中的翻译服务（或你填写的自定义接口）；
  - 你点截图翻译的「识别并翻译」时，选区图片会发送给你选择的 OCR 服务；如果选择 **Windows 本地 OCR**，图片只发给本机 `127.0.0.1` 的 OCR 助手，不离开电脑（OCR.space / AI 视觉模型会把图片发送到对应服务）；
  - 如果选择 **RapidOCR 本地服务**，选区图片只发给本机 `127.0.0.1:9003` 的 RapidOCR API，不离开电脑；该服务首次安装/下载模型时需要联网，由你自己的 Python 环境执行；
  - 你点网页版翻译时，打开你选择的网站；
  - 网页翻译时，扩展会向当前网页注入本地脚本（`scripting` 权限，点击后才注入）来读取/替换文字。
  - 网页划词悬浮球是 `http/https` 页面常驻的 content script（`selection-ball.js`）：它只在你选中文字时读取当前选区，并通过后台调用你配置的翻译服务；禁用悬浮球后不会再触发划词翻译。侧栏打开时选中文字会立即送入侧栏翻译；侧栏关闭时，默认只显示小按钮，点击后才发起翻译请求。
  - 你用内置 PDF 阅读器打开**远程** PDF 时，阅读器页面（扩展自己的页面）会直接向该 PDF 网址发起请求——与你用浏览器打开该链接相同，会带上你在该网站已有的登录 Cookie，并受服务器 CORS 规则影响；PDF 解析用的 worker、CMaps、标准字体、WASM 解码器与界面资源全部从扩展本地文件加载，不联网。打开**本地** PDF 时文件只在你的电脑上解析，不上传，也不会写入扩展存储。阅读器里划词后的翻译请求仍走你配置的翻译服务。
- 权限用途：
  - `sidePanel`：显示右侧原生侧边栏；
  - `storage`：保存设置；
  - `scripting` + `<all_urls>` 主机权限 + `activeTab`：在你点击后读取选中文字、翻译当前网页；同一主机权限也用于 `captureVisibleTab` 截取当前可见区域；
  - `<all_urls>` + `content_scripts`（仅 `http/https`）：在普通网页注入划词悬浮球并监听选区；选区文字由后台使用现有翻译服务翻译；
  - `contextMenus`：右键菜单；
  - `tabs` / `system.display`：读取当前活动标签页信息、截取当前标签页可见区域、定位网页版窄窗；
  - `clipboardRead` / `clipboardWrite`：仅在你点击「读取剪贴板」或复制按钮时读写系统剪贴板；用于读取你从 PDF 中 Ctrl+C 复制的文字（以及复制译文）。
  - 扩展页 CSP（`content_security_policy.extension_pages`）在 MV3 默认值之外只增加 `'wasm-unsafe-eval'`，用于 PDF.js 的 JPEG2000/JBIG2/色彩管理 WebAssembly 解码器；脚本仍只允许扩展自身（`script-src 'self'`），没有放开 `'unsafe-eval'`，也不加载远程脚本。v1.9.0 / v1.9.1 **没有新增任何 permission 或 host permission**。另外，`viewer.html` 页面自身的 meta CSP 在 `connect-src` 中额外包含 `file:`，仅用于在用户开启「允许访问文件网址」后由扩展页通过 XMLHttpRequest 读取用户主动打开的那个本地 PDF（不改变清单的 `extension_pages` CSP；不开启文件访问时该请求会被拒绝，页面会给出指引）。
  - 其余 `webRequest`、下载、调试等权限**没有申请**。
- Windows OCR 助手是可选组件，只使用 Windows 自带 OCR，不接受外部网络请求；源码在 `extension/ocr-helper/windows-ocr-helper.ps1`，可以自行审阅。
- `contextMenus` 在 Edge 内置 PDF 阅读器里拿到选区的 `selectionText`，但浏览器可能给扩展传入 `tab.id = -1`、无 URL 的虚拟标签页（[参考 issue](https://github.com/papihaj/margin/issues/11)）；本扩展对此做了兼容，并用 `chrome.storage.session` 暂存选区，侧栏打开后自动翻译。

## 项目结构与开发

```text
edge-translate-sidebar/
├─ extension/                 ← 可直接“加载解压缩的扩展”的目录
│  ├─ manifest.json           MV3 清单
│  ├─ lib.js                 共享纯逻辑：语言映射、分块、MD5、模板/路径解析等
│  ├─ background.js          service worker：菜单、翻译服务适配器、消息转发
│  ├─ sidepanel.html/.css/.js 侧栏 UI 与业务逻辑
│  ├─ options.html/.css/.js  完整设置页面：通用、翻译服务、OCR、网页版翻译
│  ├─ content.js             整页翻译（双语/替换/恢复）
│  ├─ selection-ball.js      快捷悬浮球 + 选区小按钮/译文气泡/快捷键；PDF 阅读器里以阅读器模式复用（隐藏悬浮球）
│  ├─ pdf-viewer-bridge.js/.css  PDF 阅读器工具栏按钮、本地文件落地页（支持拖放）、tsbOpen（http/file:// XHR）加载、错误提示（只由 viewer.html 加载）
│  ├─ pdfjs/                 官方 PDF.js 6.5.438 发行版（Apache-2.0）：build/、web/（viewer.html/mjs/css、cmaps、standard_fonts、wasm、iccs、images、en-US/zh-CN）
│  ├─ ocr-helper/            本地 OCR 助手：Windows OCR / RapidOCR 启动器、install-*-autostart.cmd 自启脚本
│  └─ icons/                 16/32/48/128 图标
├─ tests/lib.test.mjs        纯逻辑单元测试（14 组）
├─ tests/e2e.mjs             Edge 无头端到端测试（本地模拟接口 + 319 项断言）
├─ tests/fixtures/           PDF 测试夹具：sample-scan.pdf（截图 OCR）、sample-text.pdf（2 页可选文字，make-sample-text-pdf.py 可再生成）
├─ vendor/                   下载并存档的官方 pdf.js 发行包（pdfjs-dist-6.5.438.tgz、pdfjs-6.5.438-dist.zip 及解压目录，不打包进扩展）
├─ docs/                     界面截图
├─ dist/edge-translate-sidebar-1.9.3.zip
└─ LICENSE                   MIT 许可证（本项目代码）
```

实现要点（想自己改的话）：

- `manifest.json` 声明 `side_panel.default_path` 和 `options_ui`（`options.html`，在新标签页打开）；service worker 里 `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` 让点击工具栏图标直接开侧栏。
- 翻译 API 调用全部在 service worker 里 `fetch`，因此不受网页 CORS 限制；`TSB_TRANSLATE` 负责单段/长文本，`TSB_TRANSLATE_BATCH` 负责多段批量；OpenAI 兼容接口发送 JSON 字符串数组并校验返回 JSON 数组，DeepL 使用原生 `text` 数组，其他服务逐段并发。失败时 OpenAI 批量会回退到逐段请求。
- 整页翻译由 `chrome.scripting.executeScript({ files: ['content.js'] })` 按需注入，通过 `chrome.tabs.sendMessage` 发送 `TSB_TRANSLATE_PAGE`；内容脚本用 `TreeWalker` 找文字节点、按文本去重，并按批次调用后台翻译，再发 `TSB_PAGE_PROGRESS`；后台把它转发成 `TSB_PAGE_STATE` 给悬浮球，侧栏直接监听进度。双语模式（v1.8.0 按要求退回追加式排版）由 `applyBilingual` 创建一个 `span.tsb-translation-block[data-tsb="translation"]` 并用 `block.appendChild(span)` 追加在原文所在块的末尾，因此译文位于原文下方，`restoreDom` 移除所有译文块并恢复替换模式的原始文字节点。内容脚本保留内存翻译缓存 `state.translations`，并在开始/结束时读写 `chrome.storage.local` 的 `tsbPageCache:*`；样式更新只改 `data-tsb-style`，模式更新会用缓存重新渲染。
- 右键选中文字：`contextMenus` 点击时在用户手势中调用 `chrome.sidePanel.open({ windowId })`，把待翻译文本写进 `chrome.storage.session`，侧栏监听到后填入并自动翻译。Edge PDF 阅读器可能只给 `tab.id=-1`/无 URL 的虚拟 tab（`selectionText` 仍然有值），所以扩展不依赖 `tab.id`，会用 `info.selectionText`；打不开侧栏时会在工具栏显示「译」徽标提示，点图标打开后仍会自动翻译暂存的选区。
- 网页版翻译小窗：`chrome.windows.create({ type: 'popup', ... })` + `chrome.system.display` 定位到当前窗口右侧，`chrome.storage.session` 记录窗口 ID 以便复用。
- 截图翻译：`chrome.tabs.captureVisibleTab` 截取当前可见标签页 → 侧栏 `<canvas>` 按用户拖出的选区裁剪（最长边压到 2000px 的 JPEG）→ 后台 `TSB_OCR` 按 OCR 服务识别（Windows 本地 OCR / RapidOCR / OCR.space / OpenAI 兼容视觉）→ 复用 `TSB_TRANSLATE` 翻译。**不需要往 PDF 阅读器注入脚本。** 拖动时只发送选区裁剪图，点「全图（较慢）」才会发送整张截图。
- Windows OCR 助手是一个纯 PowerShell 的 `TcpListener` 小 HTTP 服务，调用 `Windows.Media.Ocr`；`normalizeOcrText` 会把 Windows OCR 在汉字之间插入的空格清理掉，并保留英文词间空格与换行。
- RapidOCR 适配：向 `rapidocr_api` 的 `/ocr` 发送 `application/x-www-form-urlencoded` 的 `image_data`（纯 base64），解析返回的 `{"0":{"rec_txt":"...","dt_boxes":[...],"score":...}, ...}` 字典并按行拼接；同时清理中文间的空格。
- 粘贴截图：监听侧栏文档的 `paste` 事件（焦点不在输入框时）和「粘贴截图」按钮的 `navigator.clipboard.read()`，把图片 Blob 读成 data URL 交给同一个 `<canvas>` 裁剪与 OCR 流程；截图只存在当前侧栏内存里，不写入磁盘。
- OCR 自启：`setup-ocr-autostart.ps1` 在当前用户的 Startup 文件夹创建 `.lnk`，并用隐藏窗口启动 helper；移除用 `remove-ocr-autostart.cmd`。需要“零启动”的本地 OCR 时这是目前浏览器扩展能做到的最接近方案。
- 快捷悬浮球：`manifest.json` 的 `content_scripts` 在 `http/https` 顶层文档注入 `selection-ball.js`。脚本用 `window.getSelection()` + `Range.getBoundingClientRect()` 读取选区和位置，界面放在 open Shadow DOM 里避免污染页面；`chrome.storage.local.settings` 保存 `selectionEnabled`、`selectionMode`（`button` / `auto`）、`pageMode`、`pageStyle`、`targetLang` 等。悬浮球尺寸由 `selection-ball.js` 顶部的 `BALL_SIZE = 34` 控制，内部 SVG `.tsb-ball-icon` 为 20px；默认位置使用视觉可用宽度/高度（`documentElement.clientWidth/clientHeight`，不含滚动条）距右 10px、距底 130px（给球下方 3 个图标留空间）；待机 `opacity: 0.68`，悬停变清晰；`data-translated` 为 true 时变青绿并显示右下角小对号。用户拖动后的位置保存在 `chrome.storage.local.selectionBallPos`（还包含 `right/bottom` 间距，默认位置和自定义位置都会随视口变化重新锚定）；设置页「重置悬浮球位置」删除该键后内容脚本监听 `storage.onChanged` 恢复默认。竖排图标分成两条：`#tsb-rail-side` 只有 `tsb-open-sidepanel`（在主球上方），`#tsb-panel` 放 `tsb-mode`、`tsb-enabled`、`tsb-open-settings`（在主球下方），从而主球是 5 个图标中的第 2 位；`positionBallPanel` 负责避让（球太靠下时下方图标翻到上方，太靠上时侧边栏图标翻到下方）。每条图标条都用 `data-tip` 设置状态提示；无标题行、无关闭按钮，靠移出/点击外部/Esc 收起。真实点击（非拖动）触发 `TSB_TOGGLE_PAGE_TRANSLATION` 的 `toggle` 动作，后台用 `getPageStatusFromTab` 判断页面状态后翻译或恢复；`TSB_PAGE_STATE` 广播更新球上的对号、提示文字与图标状态。侧栏图标在内容脚本记录 `panelOpen`（悬停/展开时用 `TSB_GET_SELECTION_CONTEXT` 刷新）后，选择发送 `TSB_OPEN_SIDE_PANEL` 或 `TSB_CLOSE_SIDE_PANEL`；关闭时后台先让真正的侧栏文档 `window.close()`（`TABS.getCurrent()` 判断不是普通标签页），若 `isSidePanelOpen()` 仍为真再用 `sidePanel.setOptions({enabled:false→true})` 兜底，最后广播状态。侧栏页面通过 `chrome.runtime.connect({name:'tsb-sidepanel'})` 连接后台，后台用连接集合 + `chrome.runtime.getContexts({contextTypes:['SIDE_PANEL']})` 判断侧栏是否打开，并把 `TSB_PANEL_STATE` 广播给内容脚本；侧栏打开时选区通过 `TSB_SEND_SELECTION_TO_PANEL` 写入现有 `pendingSelection`，复用侧栏的自动翻译。侧栏关闭时，按钮模式只显示小「译」按钮，点击后由 `TSB_TRANSLATE_SELECTION` 调用后台翻译并显示气泡；自动模式在同一处直接请求。content script 不接触 API Key（除了后台下发的当前 provider 配置，这是既有架构）。
- 翻译服务默认值：`lib.js` 的 `DEFAULT_SETTINGS.providerId` 为 `microsoft-free`，`defaultProviders()` 第一位是 `{ id: 'microsoft-free', type: 'microsoft', enabled: true, config: {} }`；`ensureBuiltInProviders()` 会给旧版本保存的服务列表补上微软翻译，`background.js` 的 `migrateDefaultProvider()` 在安装/升级/启动时只做一次“旧默认 `google-free` → `microsoft-free`”的迁移并写入 `settings.microsoftDefaultApplied` 标记。微软免费适配器 `translateMicrosoftTexts()` 向 `https://edge.microsoft.com/translate/translatetext?from=…&to=…&isEnterpriseClient=false` POST 一个 JSON 字符串数组（转义 `& < >`），不支持 HTML 模式；整页批量模式一次最多 10 段 / 约 3000 字符（`batchConfigForProvider('microsoft')`），单段分块上限 1500 字符。
- 设置页与侧栏共用 `lib.js` 里的字段元数据和默认值；两者通过 `chrome.storage.onChanged` 相互同步。译文样式的 ID 与 CSS 选择器在 `lib.js`、`content.js`、`options.css` 三处保持一致，单元测试会检查每个样式都有页面 CSS 和设置页预览。

开发命令（Node 20+）：

```powershell
cd edge-translate-sidebar
node --check extension/lib.js
node --check extension/background.js
node --check extension/sidepanel.js
node --check extension/content.js
node --check extension/selection-ball.js
node --check extension/options.js
node --check extension/pdf-viewer-bridge.js
node tests/lib.test.mjs          # 单元测试
node tests/e2e.mjs               # 启动独立无头 Edge 跑端到端测试
```

`tests/fixtures/sample-text.pdf` 可用 `python tests/fixtures/make-sample-text-pdf.py` 重新生成（只用 Python 标准库，无需第三方 PDF 库）。

端到端测试仅使用项目内的临时 Edge 配置、本机随机端口上的模拟翻译接口和模拟网页，不会读取你的日常浏览器资料；需要本机装有 Edge（默认路径 `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`），并允许它启动浏览器进程。

已验证环境：**Microsoft Edge 159.0.4402.78**，`tests/lib.test.mjs` 14 组单元测试通过，`tests/e2e.mjs` 319 项断言通过；再带上可选的真实网络探测 `TSB_REAL_DEEPSEEK_PROBE=1`（无效 Key 请求收到 HTTP 401，证明 Service Worker 能连到 `https://api.deepseek.com/v1/chat/completions`）和 `TSB_REAL_MICROSOFT_PROBE=1`（真实请求微软免费翻译 `Hello world` 得到 `你好，世界`）时共 321 项断言全部通过。侧栏、设置页、网页划词/悬浮球测试页面、内置 PDF 阅读器页面（主阅读页、本地文件页、tsbOpen 的 http/file 页）均无未捕获异常/控制台错误。

**真实 Edge 原生菜单验证（2026-12-30，v1.9.2，不改代码）**：除无头 E2E 外，还在**有界面的隔离 Edge 159**（独立 profile，`--load-extension` 加载 v1.9.2 的 `extension/` 目录，不触碰日常浏览数据）里用真实输入验证了此前唯一未验证的环节——从 Edge 内置 PDF 阅读器打开本地 `file://` 的 `tests/fixtures/sample-text.pdf`：① 真实鼠标拖选一行文字并右键 → 出现 Edge 原生菜单；② 可访问性树确认菜单含「译侧栏 · Translate Sidebar」子菜单，两项为「用「译侧栏」翻译所选文字」「用「译侧栏」打开」；③ 真实键盘（Down×9 → Right → Down → Enter）执行「用「译侧栏」打开」→ 约 3 秒内右侧出现 `chrome-extension://…/sidepanel.html` 侧栏（`getContexts` 的 SIDE_PANEL 从 0 变 1），同窗口新标签页打开 `viewer.html?tsbOpen=file%3A…&tsbMenu=1` 并加载本地 PDF（2 页/7 个文字 span）；④ 关闭侧栏与阅读器标签、等待 45 秒确认 Service Worker 已休眠（CDP 目标列表无 `service_worker`）后再重复同一操作，侧栏仍自动弹出、阅读器仍加载成功（冷启动有效；成功后 SW 目标重新出现，`menuWindowId`/`__tsbGetLastKnownWindowId()`/聚焦窗口 id 三者一致为 `2063114785`）。截图存于 `docs/screenshot-v192-real-edge-verify.png`。说明：最终菜单项由真实键盘在原生菜单中执行（CUA 安全层拒绝系统鼠标移动到被菜单弹窗覆盖的坐标；UIA Invoke 亦成功一次，结果一致）；立创商城 iframe 规格书页共用同一个 `handleMenuClick`，但需要联网/登录，本轮未重复做原生菜单点击。

端到端测试实际在隔离的 Edge 无头实例中验证了：

- **悬浮球**：默认 34px、内部翻译 SVG 为 20px（球体不变）、对号徽标 12px/对勾 8px、待机透明度 0.68、位于页面可用区域（不含滚动条）右下角（右边距 10px、底边距 130px，给下方图标留空间）；视口变窄/变宽模拟侧栏开关时球体会让位并回到右边；自定义保存位置保持 right/bottom 间距并随视口移动；悬停后 5 个图标竖排展开：**主球是第 2 位**（`tsb-rail-side` 的侧边栏图标在球上方，`tsb-panel` 的显示模式、划词气泡、设置 3 个图标在球下方，垂直位置严格递增）；**无标题行**；4 个按钮均为图标并带 `data-tip` 状态提示（`侧边栏 · 点击打开`、`显示模式 · 双语对照`、`划词气泡 · 开`、`设置`），主球提示 `网页翻译 · 点击翻译为简体中文`；悬停图标时 CSS tooltip 实际显示；**点击开始翻译后（翻译中）球体带 grayscale 灰化样式且对号已经显示，`data-translating="true"`、`data-translated="false"`、提示为 `网页翻译 · 正在翻译…`**；翻译完成后主球变青绿并出现 ✓ 对号、提示变为 `网页翻译 · 点击显示原文`，恢复后回到淡色待机（`data-translating="false"`、`data-translated="false"`）；用真实 CDP 鼠标事件直接点击主球可翻译当前网页、再点一次恢复；显示模式图标在双语/仅译文之间切换并更新提示；划词气泡图标可关闭/重新开启并更新提示；「设置」打开完整设置页；「侧边栏」图标第一次点击打开浏览器原生侧边栏，第二次点击关闭（`getContexts` 从 1 变 0）。
- **设置页**：13 种译文样式卡片，默认选中「虚线边框」；修改样式会实时更新已经翻译的页面；翻译服务、OCR、网页版翻译列表均渲染；可打开翻译服务编辑对话框，从设置页新增 OpenAI 兼容服务并“测试连接”成功；划词触发方式可从设置页保存。
- **OpenAI 兼容 / DeepSeek 配置健壮性**：Base URL 漏写 `https://` 或多了尾部 `/` 会自动规范化为 `https://…/v1/chat/completions`；从网页复制的 API Key / 模型名里夹带的零宽字符、BOM、首尾空白会在请求前剔除；网络级失败会在错误文字中附带实际请求地址与模型名，HTTP 402（余额不足）等状态也有明确提示。
- **双语对照排版（v1.8.0 已退回追加式）**：翻译后 8 个 `.tsb-translation-block` 都在正文文档流内（`document.body.contains` 为真），`#p1` / `h1` / `h2` 各有 1 个译文块且紧跟在原文之后；原文文字、`<strong>`、链接、代码/`notranslate`/`aria-hidden` 排除规则、中文段落跳过、恢复原网页后文本完全还原等均通过。
- **微软翻译（免费、默认）**：默认服务列表包含 `microsoft-free`（9 个默认服务，其中 3 个免费且已就绪：microsoft-free / google-free / mymemory）；侧栏与设置页显示“微软翻译（免费）”；适配器用模拟 fetch 验证 `POST https://edge.microsoft.com/translate/translatetext?from=en&to=zh-Hans&isEnterpriseClient=false`、无 API Key 请求头、请求体为裸 JSON 字符串数组、`& < >` 转义与输出实体解码、`zh-TW → zh-Hant` / 自动源语言映射、`TSB_TRANSLATE_BATCH` 一次请求返回多段译文；真实网络探测从扩展 Service Worker 请求微软免费接口得到 `你好，世界`。
- **跨刷新翻译缓存**：同一页面翻译完成后，`chrome.storage.local` 中有按 URL 保存的 8 条译文；`Page.reload` 刷新页面后再次点击悬浮球，8 段译文在约 0.2 秒内重新出现，**没有新的模拟 API 请求**（`llmTextRequests` 数量不变）；再点一次可恢复原页面。
- **批量翻译**：使用本地模拟的 OpenAI 兼容接口翻译 8 段文章时，只发出 **1 个** 包含 8 段文本的批量请求；翻译结果正确应用，默认「虚线边框」样式生效；在悬浮球/设置里切换显示模式后恢复页面正常。
- **网页选区（v1.8.2 增强）**：侧栏打开时选区直接进入侧栏且页面无按钮/气泡；侧栏关闭时默认出现小「译」按钮、点击才出现气泡；设置为自动模式后无需点击即出现气泡；关闭划词气泡后不再显示 UI。新增断言验证：小「译」按钮位于选中文字块右上角的正上方；点击后加载中的译文框左上角与按钮原位重合；mock 响应到达后（译文变长）气泡 `left/top` 完全不变、只向右扩展，且整体不超出视口。
- **侧栏页脚布局（v1.8.2 新增）**：`文本翻译`页的「网页版翻译」标题、`#webQuickLinks`、小提示都在 `#textPanelFooter` 内，页面有富余高度时贴到 390×900 侧栏底部（实测页脚底边距视口底 26px），译文结果卡片与页脚之间有约 210px 留白、结果卡片完整位于主阅读区；`网页翻译`页的说明 `.notice` 在 `#pagePanelFooter` 内、位于按钮和状态卡片之后并同样贴底（实测页脚底边距视口底 23px）。
- **设置页固定导航（v1.8.3 新增）**：设置页在 1180×760 视口下用真实鼠标事件依次点击「翻译服务 → OCR 识别 → 快捷键 → 网页版翻译 → 通用」，并在翻译服务页把右侧内容列滚到底；左侧导航容器与 5 个分类按钮的 left/top/width/height 在所有状态下误差均为 0，`position: static`，右侧内容列 `overflow-y: auto` 且确实可滚动（scrollHeight 1559 / clientHeight 668），整页 `scrollTop` 始终为 0。
- **快捷键页签与划词快捷键（v1.8.3 新增）**：默认 `selectionShortcut` 为 `double-space` 且 `selectionShortcutEnabled` 为 true，设置页输入框显示「双击空格」；点击「录制快捷键」后发送 Alt+D 键盘事件，设置页显示 `Alt+D`、存储为 `alt+keyd`；点「恢复默认」回到 `double-space`；启用开关可关/开并持久化。网页侧用真实 CDP 键盘事件验证：选中 h2 后连按两次空格，译文气泡立即出现（内容正确）且 `window.scrollY` 不变；把设置改为 `alt+keyd` 后选中 `#p1` 按 Alt+D 也能弹出正确译文；最后恢复默认。
- **气泡拖动与默认位置（v1.8.4 新增）**：选中 h2 后小「译」按钮位于选区右边缘外侧 6px（实测按钮 left=510，选区 right≈503.95，按钮上边仍在选区上方）；译文框标题栏光标为 `move` 且有 `⠿` 拖动柄。对译文框标题栏派发 `pointerdown → pointermove(-60,-30) → pointerup` 后，译文框从 (510,152) 移到 (450,122)，宽度 227.02 不变，正文仍是 `⟦中⟧ Why bilingual reading works` 且保持显示。对小「译」按钮派发 `pointerdown → pointermove(+42,+20) → pointerup` 后按钮从 (510,152) 移到 (552,172)，再点击它，译文框左上角同样为 (552,172)。
- **内置 PDF 阅读器（v1.9.0 新增）**：bundled viewer 打开 2 页测试 PDF，2 页共 7 个 `.textLayer span` 文字与 `tests/fixtures/sample-text.pdf` 完全一致；worker 从 `../build/pdf.worker.mjs` 加载、`#viewerContainer` 可滚动；悬浮球/图标条隐藏而小「译」按钮/气泡可用；工具栏有「打开译侧栏」「打开本地 PDF」。侧栏打开时选中 PDF 文字直接进入侧栏并自动翻译（`⟦中⟧ Select this sentence to translate it.`），PDF 页面内无小按钮/气泡；断开侧栏后选区出现小「译」按钮（left=选区 right+6.3px、位于选区上方），点击后立即显示加载气泡、随后显示译文，标题栏拖动（686,81 → 636,57）不关闭、不丢译文；单击空格后 `#viewerContainer.scrollTop` 从 0 变 760（`window.scrollY` 仍为 0），双击空格直接出译文且不再滚动；跨行选区 `PDF hyphen-\nation joins words.` 归一化为 `PDF hyphenation joins words.` 后再翻译；无 `?file=` 的落地页显示「选择本地 PDF 文件」，用 CDP `DOM.setFileInputFiles` 给官方 `#fileInput` 选择本地 fixture 后 2 页/7 个 span 渲染、落地页隐藏且页面无异常/控制台错误；坏 PDF 显示红色 toast「无法打开这个 PDF：Invalid PDF structure。请检查网址，或改用「打开本地 PDF」。」且没有文档/落地页；侧栏 PDF 页签的 3 个按钮存在、非 http(s) 与空网址显示内联错误且不新开标签页、输入网址和「打开本地 PDF」按钮分别以 `?file=…` 与无参数打开阅读器、「打开当前标签页 PDF」在激活 `.pdf` 标签页时重新打开同一网址、非 `.pdf` 标签页时给出提示；PDF 链接右键菜单处理函数（`tsb-open-pdf-link`）打开 http(s) PDF 链接且拒绝 `javascript:` 链接。
- **设置页（v1.9.0 新增断言）**：`options.html#providers` 直接打开并高亮「翻译服务」分类，`hashchange` 可在分类间切换；翻译服务（OpenAI 字段）与 OCR 服务编辑对话框仍可在设置页打开/取消；侧栏 HTML/JS 中已不存在旧「翻译服务」页签、服务列表与三个编辑对话框（服务下拉框仍正常渲染）。
- **右键「用「译侧栏」打开」与拖放（v1.9.1 新增）**：落地页的父元素是 `#mainContainer`；向落地页合成派发 `dragenter/dragover/drop`（`DataTransfer` + `application/pdf` File）后 dragover/drop 都被 `preventDefault()`，阅读器渲染 `dropped-local.pdf`（2 页、7 个 span）且落地页隐藏；之后再用 CDP `DOM.setFileInputFiles` 给 `#fileInput` 选择 fixture 仍能重新打开（标题变为 `sample-text.pdf`）。`?tsbOpen=<http(s) PDF>` 通过 `PDFViewerApplication.open({url})` 加载（2 页/7 span、无落地页）；`?tsbOpen=<file:// PDF>` 通过 XHR 读本地文件转 blob 后加载（2 页/7 span、标题 `sample-text.pdf`）；`?tsbOpen=<不存在的 file://>` 显示落地页警告（含「允许访问文件网址」）与「打开扩展详情页开启文件访问」按钮，并有「无法读取本地 PDF…」toast，不会白屏。侧栏「打开当前标签页 PDF」在活动标签页是 `file:///…pdf` 时生成 `?tsbOpen=<file>` 并打开阅读器。含 iframe PDF 的测试页响应 `TSB_FIND_PDF_URLS` 返回 PDF URL；右键处理函数在该页面打开 `?file=<PDF>` 阅读器；模拟 Edge 内置阅读器回调（`pageUrl` 为内部 `edge_pdf/index.html`、`tab.id=-1`）时，分别从活动 `file://` 与 `http://` PDF 标签页解析并打开 `?tsbOpen=<file>` / `?file=<http>` 阅读器；无 PDF 的页面不新开阅读器标签页，侧栏自动切到「PDF 阅读」页签并显示「没有在当前页面找到 PDF…」提示。
- **侧栏自动打开修复（v1.9.2 新增断言）**：`chrome.storage.session.menuWindowId`、`__tsbGetLastKnownWindowId()` 与当前聚焦窗口 id 三者一致（说明窗口相关的右键菜单项已按当前窗口创建）；右键项模拟调用改用 `tsb-open-pdf:<windowId>` 形式的菜单 id（验证从 id 后缀同步解析 windowId 的路径）；右键项打开的阅读器 URL 带 `&tsbMenu=1`（iframe 页面 `?file=…&tsbMenu=1`、内置阅读器本地 `?tsbOpen=file…&tsbMenu=1`、远程 `?file=…&tsbMenu=1`）；在侧栏连接断开的状态下打开 `?file=…&tsbMenu=1` 的阅读器，约 1.5 秒后出现「如果右侧译侧栏没有自动出现…」toast。说明：CDP `Runtime.evaluate` 无法满足 `sidePanel.open` 的真实用户手势要求（POC 实测返回 `sidePanel.open() may only be called in response to a user gesture`），所以这条路径不能由 E2E 直接断言；代码中该调用发生在 `contextMenus.onClicked` 回调的同步阶段（之前没有任何 `await`），windowId 取自菜单 id，与 Chrome 官方 sidePanel 文档的 contextMenus 示例一致。**该路径已于 2026-12-30 在可见的隔离 Edge 159 中用真实鼠标右键 + 真实键盘菜单操作实测通过**（侧栏自动弹出，阅读器以 `?tsbOpen=file…&tsbMenu=1` 打开并加载本地 2 页 PDF；确认 SW 休眠后重复仍成功，见上文「真实 Edge 原生菜单验证」与 `docs/screenshot-v192-real-edge-verify.png`）。
- **设置页组件样式修复（v1.9.3 新增断言）**：`tests/lib.test.mjs` 第 14 组「v1.9.3: settings page component styles stay defined」扫描 `options.html` / `options.js` 里用到的全部 class，逐个要求在 `sidepanel.css` + `options.css` 中有定义（修复前会列出 `tiny-btn / service-card / service-main / service-name / service-meta / service-actions / badge / switch / track / stack / mt / dialog / dialog-head / dialog-body / dialog-foot / form-stack / form-message / check-row / spacer / wrap / success / danger` 共 22 个缺失类），并断言从 v1.8.4 恢复的 38 个选择器全部存在；`tests/e2e.mjs` 在设置页 `#providers` 上读取计算样式：服务卡片是 flex + 圆角 12px + 实线边框 + 有阴影，`.tiny-btn` 圆角 7px、字号 11px、边框实线、背景为 `rgb(238, 244, 242)`（不是浏览器原生按钮的 `rgb(239, 239, 239)`），`.service-actions` 为 flex + gap 4px，`.badge` 圆角 99px + 字号 9.5px，`.switch .track` 为 absolute + 圆角 99px，`.stack` 为 column + gap 7px + margin-top 9px，`.mt` margin-top 8px，`.dialog` 圆角 16px + padding 0 + 实线边框，`.dialog-head` flex + space-between，`.dialog-foot` flex + 顶部实线，`.form-message` 圆角 9px + 字号 12px；打开 `#providerDialog` 时宽度在 430–460px 之间且水平居中（误差 ≤3px）。E2E 同时输出 `docs/screenshot-options-services.png`（翻译服务）与 `docs/screenshot-options-web.png`（网页版翻译），可直接看到修复效果。
- **原有功能**：文本翻译、自定义 HTTP API、DeepL/Google/百度/有道/LibreTranslate/MyMemory/OpenAI 兼容适配器、OCR.space/AI 视觉/Windows/RapidOCR OCR 适配器、截图区域 OCR 翻译、粘贴截图、PDF 右键选区与剪贴板取词等仍通过。Windows OCR 助手已在本机用真实 `Windows.Media.Ocr` 识别测试 PDF 截图，正确识别中英文。

另实测这台 Edge 159 的普通 localhost 页面里 `TextDetector` 为 `undefined`，因此没有可用的浏览器内置桌面 OCR。**本环境无法联网安装 `rapidocr_api`，所以真实模型推理/识别效果需按上面步骤在你本机实测**。真实翻译服务可用性取决于你的网络、密钥和额度，配置好后的「测试连接」会做一次真实调用（OCR 服务没有测试按钮，直接框选后点“识别并翻译”即可验证）。

## 许可

本项目以 [MIT License](LICENSE) 开源。内置的 PDF.js 6.5.438 来自 Mozilla，按 Apache-2.0 许可分发，许可证原文见 `extension/pdfjs/LICENSE`；`vendor/` 为官方发行包存档。

## 参考

- [Retirement of Sidebar App List in Microsoft Edge 149（Microsoft Q&A）](https://learn.microsoft.com/en-us/answers/questions/5890399/retirement-of-sidebar-app-list-in-microsoft-edge-1)
- [Develop an extension for the Microsoft Edge sidebar（Edge 开发者文档）](https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/sidebar)
- [chrome.sidePanel API（Chrome for Developers）](https://developer.chrome.com/docs/extensions/reference/api/sidePanel)
- [DeepL API 文档](https://developers.deepl.com/docs)
- [百度翻译开放平台](https://fanyi-api.baidu.com/) / [有道智云](https://ai.youdao.com/) / [LibreTranslate API](https://docs.libretranslate.com/api/operations/translate/)
- [RapidOCR](https://github.com/RapidAI/RapidOCR) / [RapidOCRAPI](https://github.com/RapidAI/RapidOCRAPI) / [RapidOCR 文档](https://rapidai.github.io/RapidOCRDocs/)
- [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) / [Surya](https://github.com/datalab-to/surya) / [Tesseract](https://github.com/tesseract-ocr/tesseract) / [DeepSeek-OCR](https://github.com/deepseek-ai/DeepSeek-OCR) / [GOT-OCR2.0](https://github.com/Ucas-HaoranWei/GOT-OCR2.0)
