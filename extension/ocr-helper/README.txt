Windows 本地 OCR 助手（截图翻译用）
====================================

作用：调用 Windows 10/11 自带的 OCR 引擎（Windows.Media.Ocr）识别截图文字。
完全离线、免费、不需要 API Key，图片不会上传到任何服务器。

启动方法：
1. 双击本文件夹里的 start-windows-ocr.cmd。
2. 会弹出一个黑底小窗口，显示 “Windows OCR Helper is running” 就表示启动成功。
3. 保持这个小窗口打开，回到 Edge 的「译侧栏」→「截图翻译」开始使用。

停止：关闭该窗口，或在窗口中按 Ctrl+C。

说明：
- 只监听本机 127.0.0.1:17890，不对外网开放。
- 需要的 OCR 语言包来自 Windows 设置 → 时间和语言 → 语言和区域 →
  首选语言 → 语言选项 → 安装“光学字符识别(OCR)”。
  简体中文（zh-Hans-CN）和 English (en-US) 通常已经安装。
- 如果 17890 端口被占用，可以运行：start-windows-ocr.cmd 17891
  然后在扩展的「翻译服务 → OCR 识别服务 → Windows 本地 OCR → 编辑」里
  把“OCR 助手地址”改成 http://127.0.0.1:17891/ocr。
- 可以把 start-windows-ocr.cmd 的快捷方式放进启动文件夹
  （Win+R 输入 shell:startup），让助手随 Windows 自动启动。
- 这个助手是可选的：不使用 Windows 本地 OCR 时，可以在扩展里配置
  OCR.space 或 OpenAI 兼容的 AI 视觉模型来代替，无需运行本脚本。

RapidOCR 本地服务（可选，识别更准）
====================================

RapidOCR 是开源项目（Apache-2.0，GitHub: RapidAI/RapidOCR），使用 PaddleOCR
的模型做 ONNX 轻量部署，CPU 上也能快速离线运行。对中文、英文、混排小字通常
比 Windows 自带 OCR 更准。它需要 Python 环境，并且是一个独立的小服务。

首次安装（只需一次）：
1. 安装 Python 3.9 或更高版本（安装时勾选 “Add python.exe to PATH”）。
2. 打开新的命令提示符，执行：
       pip install rapidocr_api
3. 回到本文件夹，双击 start-rapidocr-api.cmd。
   看到服务启动在 http://127.0.0.1:9003/ocr 就表示成功，保持窗口打开。
4. 在扩展的「截图翻译 → OCR 识别服务」下拉框里选择
   “RapidOCR 本地服务（开源）”（默认已在列表里）。

说明：
- 首次运行可能会自动下载模型（需要联网）；之后可离线使用。
- 若端口 9003 被占用，可自行运行：rapidocr_api -ip 127.0.0.1 -p 9004
  然后在扩展的 OCR 服务编辑框里把地址改成 http://127.0.0.1:9004/ocr。
- 更准确但更重：PaddleOCR（PaddlePaddle/PaddleOCR，Apache-2.0）；
  GPU 用户或需要复杂表格/版面时可以考虑 PaddleOCR / PaddleOCR-VL。
- 不想装 Python 时：可使用扩展自带的 Windows 本地 OCR，或配置
  OCR.space / OpenAI 兼容的 AI 视觉模型（后两者会把图片发到网络服务）。


不想每次手动启动（可选，一次设置）
====================================

- Windows 本地 OCR：双击 install-windows-ocr-autostart.cmd 一次。
  它会在当前用户的启动文件夹创建快捷方式，并立刻用隐藏窗口启动助手；
  之后点“识别并翻译”即可，不用再看到或手动打开黑窗口。
  要取消：双击 remove-ocr-autostart.cmd（同时移除 Windows OCR 与 RapidOCR 的启动项）。
- RapidOCR：先按上文安装 rapidocr_api，再双击 install-rapidocr-autostart.cmd 一次。
  同样会隐藏启动并在登录时自动运行；取消用 remove-ocr-autostart.cmd。

提示：如果你不想安装任何本地组件，可以在扩展的 OCR 服务里改用
OCR.space（申请免费 API Key）或 AI 视觉模型（OpenAI 兼容接口），
配置一次后点击就能识别，不需要运行本文件夹里的脚本；但图片会上传到对应网络服务。
