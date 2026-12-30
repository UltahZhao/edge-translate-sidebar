// 译侧栏 · PDF 阅读器桥接（只由扩展自己的 pdfjs/web/viewer.html 加载）
// 职责很小：在官方 PDF.js viewer 工具栏加「打开译侧栏」「打开本地 PDF」按钮；
// 没有 file 参数时给出本地文件选择引导（并复用官方拖放）；处理右键/当前标签页
// 带来的 tsbOpen 请求（本地 file:// 用 XHR 读取后转成 blob URL 交给 viewer）。
// 划词小按钮/译文气泡/双击空格快捷键全部由 selection-ball.js 提供。
(() => {
  'use strict';

  if (window.top !== window) return;
  if (document.documentElement.getAttribute('data-tsb-viewer') !== 'pdf') return;
  if (window.__tsbPdfBridgeLoaded) return;
  window.__tsbPdfBridgeLoaded = true;

  const params = new URLSearchParams(window.location.search);
  const hasFile = Boolean(params.get('file'));
  const openRequest = params.get('tsbOpen') || '';
  const fromMenu = params.get('tsbMenu') === '1';
  let cachedWindowId = null;
  let toastTimer = null;
  let landing = null;
  let landingWarning = null;
  let landingDetails = null;

  function viewerApp() {
    return window.PDFViewerApplication || null;
  }

  function showToast(message, isError = false, duration = 0) {
    let toast = document.getElementById('tsb-pdf-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'tsb-pdf-toast';
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      document.body.appendChild(toast);
    }
    toast.textContent = String(message || '');
    toast.classList.toggle('error', !!isError);
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), duration || (isError ? 5200 : 3200));
  }

  // chrome.sidePanel.open() 必须在用户手势里调用：windowId 在页面加载时就缓存好，
  // 点击时同步调用 open()，不把 await 放在 open() 前面。
  async function rememberWindowId() {
    try {
      const win = await chrome.windows.getCurrent();
      if (Number.isInteger(win?.id) && win.id >= 0) cachedWindowId = win.id;
    } catch {
      cachedWindowId = null;
    }
  }

  function openSidePanelFromClick() {
    const windowId = cachedWindowId;
    if (Number.isInteger(windowId)) {
      try {
        const pending = chrome.sidePanel.open({ windowId });
        if (pending && typeof pending.then === 'function') {
          pending.then(
            () => showToast('已打开译侧栏：在 PDF 中划词即可直接翻译'),
            (error) => void retryOpenSidePanel(error),
          );
          return;
        }
        showToast('已打开译侧栏：在 PDF 中划词即可直接翻译');
        return;
      } catch (error) {
        void retryOpenSidePanel(error);
        return;
      }
    }
    void retryOpenSidePanel(new Error('找不到当前浏览器窗口。'));
  }

  async function retryOpenSidePanel(originalError) {
    try {
      const win = await chrome.windows.getCurrent();
      if (!Number.isInteger(win?.id)) throw originalError;
      cachedWindowId = win.id;
      await chrome.sidePanel.open({ windowId: win.id });
      showToast('已打开译侧栏：在 PDF 中划词即可直接翻译');
    } catch (error) {
      showToast(
        `无法打开译侧栏：${error?.message || error || '未知错误'}。请点浏览器工具栏的「译侧栏」图标。`,
        true,
      );
    }
  }

  function pickLocalFile() {
    const app = viewerApp();
    const input = app?._openFileInput || document.getElementById('fileInput');
    if (input && typeof input.click === 'function') {
      input.click();
      return;
    }
    const secondary = document.getElementById('secondaryOpenFile');
    if (secondary instanceof HTMLElement) {
      secondary.click();
      return;
    }
    showToast('阅读器还在初始化，请稍后再点「打开本地 PDF」。', true);
  }

  function isFileAccessAllowed() {
    return new Promise((resolve) => {
      try {
        if (!chrome.extension?.isAllowedFileSchemeAccess) {
          resolve(false);
          return;
        }
        chrome.extension.isAllowedFileSchemeAccess((allowed) => resolve(!!allowed));
      } catch {
        resolve(false);
      }
    });
  }

  // Extension pages cannot use fetch() on file:// URLs (only XHR works, and
  // only after the user enables "Allow access to file URLs" for this extension).
  function loadLocalFileWithXhr(url) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', url, true);
      xhr.responseType = 'arraybuffer';
      xhr.onload = () => {
        if (xhr.status === 200 || xhr.status === 0) {
          if (xhr.response && xhr.response.byteLength) resolve(xhr.response);
          else reject(new Error('文件为空或无法读取'));
        } else {
          reject(new Error(`读取本地文件失败（状态 ${xhr.status}）`));
        }
      };
      xhr.onerror = () => reject(new Error('无法读取本地文件（可能未开启「允许访问文件网址」）'));
      xhr.send();
    });
  }

  function fileNameFromUrl(url) {
    try {
      const raw = decodeURIComponent(String(url).split(/[\\/]/).pop() || 'document.pdf');
      return raw.split('?')[0] || 'document.pdf';
    } catch {
      return 'document.pdf';
    }
  }

  function openExtensionDetails() {
    const scheme = /Edg\//.test(navigator.userAgent) ? 'edge://extensions/?id=' : 'chrome://extensions/?id=';
    try {
      const pending = chrome.tabs.create({ url: scheme + chrome.runtime.id });
      if (pending && typeof pending.catch === 'function') {
        pending.catch(() => showToast('请手动打开 edge://extensions → 译侧栏 → 详细信息', true));
      }
    } catch {
      showToast('请手动打开 edge://extensions → 译侧栏 → 详细信息', true);
    }
  }

  function makeToolbarButton(id, label, title, primary, onClick) {
    const button = document.createElement('button');
    button.id = id;
    button.type = 'button';
    button.textContent = label;
    button.title = title;
    button.className = `tsb-pdf-toolbar-btn${primary ? ' tsb-pdf-primary' : ''}`;
    button.addEventListener('click', onClick);
    return button;
  }

  function installToolbarButtons() {
    const right = document.getElementById('toolbarViewerRight');
    if (!right) return;
    if (document.getElementById('tsb-pdf-toolbar-group')) return;
    const group = document.createElement('div');
    group.id = 'tsb-pdf-toolbar-group';
    group.className = 'tsb-pdf-toolbar-group';
    group.append(
      makeToolbarButton(
        'tsb-pdf-open-sidebar',
        '打开译侧栏',
        '打开「译侧栏」：保持侧栏打开后，在 PDF 中划词会直接填入侧栏并翻译',
        true,
        openSidePanelFromClick,
      ),
      makeToolbarButton(
        'tsb-pdf-open-local',
        '打开本地 PDF',
        '选择一个本地 PDF 文件（也可以把 PDF 拖进本页面）',
        false,
        pickLocalFile,
      ),
    );
    const toggle = document.getElementById('secondaryToolbarToggle');
    if (toggle && toggle.parentNode === right) right.insertBefore(group, toggle);
    else right.appendChild(group);
  }

  function hideLanding() {
    if (!landing) return;
    landing.classList.add('hidden');
  }

  function landingParent() {
    // #mainContainer is where the official viewer listens for PDF drag & drop;
    // keeping the landing overlay inside it lets users drop a local PDF here
    // instead of Edge navigating the tab to its own built-in viewer.
    return document.getElementById('mainContainer') || document.body;
  }

  function showLanding(message = '', options = {}) {
    const parent = landingParent();
    if (!parent) return;
    if (!landing) {
      const card = document.createElement('div');
      card.className = 'tsb-pdf-landing-card';
      const badge = document.createElement('div');
      badge.className = 'tsb-pdf-landing-badge';
      badge.textContent = '译侧栏 · PDF 阅读器';
      const title = document.createElement('h1');
      title.textContent = '打开一个 PDF 开始阅读';
      const desc = document.createElement('p');
      desc.textContent =
        '选择本地 PDF 文件后，在 PDF 中拖选文字：侧栏打开时直接填入侧栏并翻译；侧栏关闭时会出现小「译」按钮、双击空格快捷键和译文气泡。';
      landingWarning = document.createElement('p');
      landingWarning.id = 'tsb-pdf-landing-warning';
      landingWarning.className = 'tsb-pdf-landing-warning';
      landingWarning.hidden = true;
      const actions = document.createElement('div');
      actions.className = 'tsb-pdf-landing-actions';
      const pick = document.createElement('button');
      pick.id = 'tsb-pdf-landing-pick';
      pick.type = 'button';
      pick.className = 'tsb-pdf-landing-btn';
      pick.textContent = '选择本地 PDF 文件';
      pick.addEventListener('click', pickLocalFile);
      landingDetails = document.createElement('button');
      landingDetails.id = 'tsb-pdf-landing-details';
      landingDetails.type = 'button';
      landingDetails.className = 'tsb-pdf-landing-btn tsb-pdf-landing-btn-secondary';
      landingDetails.textContent = '打开扩展详情页开启文件访问';
      landingDetails.hidden = true;
      landingDetails.addEventListener('click', openExtensionDetails);
      actions.append(pick, landingDetails);
      const hint = document.createElement('p');
      hint.className = 'tsb-pdf-landing-hint';
      hint.textContent = '也可以把 PDF 文件直接拖到本页面，或使用上方工具栏的「打开本地 PDF」。';
      card.append(badge, title, desc, landingWarning, actions, hint);
      landing = document.createElement('div');
      landing.id = 'tsb-pdf-landing';
      landing.className = 'tsb-pdf-landing';
      landing.append(card);
    }
    if (landing.parentElement !== parent) parent.appendChild(landing);
    landing.classList.remove('hidden');
    if (landingWarning) {
      landingWarning.textContent = String(message || '');
      landingWarning.hidden = !message;
    }
    if (landingDetails) landingDetails.hidden = !options.fileAccessHelp;
  }

  async function loadRequestedUrl(rawUrl) {
    const app = viewerApp();
    const target = String(rawUrl || '').trim();
    if (!app || !target) return;
    let isFile = false;
    try {
      isFile = new URL(target).protocol === 'file:';
    } catch {
      isFile = /^file:/i.test(target);
    }
    if (isFile) {
      const allowed = await isFileAccessAllowed();
      if (!allowed) {
        showLanding(
          '无法读取本地 PDF：请点下方「打开扩展详情页开启文件访问」，在 译侧栏 → 详细信息 中开启「允许访问文件网址」后，重新右键该 PDF 选择「用「译侧栏」打开」；也可以现在点「选择本地 PDF 文件」手动选中它。',
          { fileAccessHelp: true },
        );
        showToast('无法读取本地 PDF：需要在扩展详情页开启「允许访问文件网址」', true);
        return;
      }
      let buffer;
      try {
        buffer = await loadLocalFileWithXhr(target);
      } catch (error) {
        showLanding(
          `无法读取本地 PDF：${error?.message || error}。请确认文件仍在原位置，并在扩展详情页开启「允许访问文件网址」；也可以用「选择本地 PDF 文件」手动选择。`,
          { fileAccessHelp: true },
        );
        showToast(`无法读取本地 PDF：${error?.message || error}`, true);
        return;
      }
      const blobUrl = URL.createObjectURL(new Blob([buffer], { type: 'application/pdf' }));
      hideLanding();
      try {
        await app.open({ url: blobUrl, originalUrl: encodeURIComponent(fileNameFromUrl(target)) });
      } catch {
        // The documenterror listener shows the visible error toast.
      }
      return;
    }
    hideLanding();
    try {
      await app.open({ url: target });
    } catch {
      // The documenterror listener shows the visible error toast.
    }
  }

  function dataTransferHasPdf(dataTransfer) {
    if (!dataTransfer) return false;
    const items = Array.from(dataTransfer.items || []);
    if (items.some((item) => item.type === 'application/pdf')) return true;
    const files = Array.from(dataTransfer.files || []);
    return files.some((file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name || ''));
  }

  // The official viewer handles drops on #mainContainer itself (our landing
  // now lives inside it). This window-level fallback covers drops elsewhere,
  // e.g. on the toolbar, and PDF files whose MIME type is empty.
  function installDropFallback() {
    window.addEventListener('dragover', (event) => {
      if (!dataTransferHasPdf(event.dataTransfer)) return;
      event.preventDefault();
      try {
        event.dataTransfer.dropEffect = event.dataTransfer.effectAllowed === 'copy' ? 'copy' : 'move';
      } catch {
        // ignore
      }
    });
    window.addEventListener('drop', (event) => {
      if (!dataTransferHasPdf(event.dataTransfer)) return;
      event.preventDefault();
      event.stopPropagation();
      const app = viewerApp();
      const files = Array.from(event.dataTransfer?.files || []);
      const file = files.find((item) => /\.pdf$/i.test(item.name || '') || item.type === 'application/pdf');
      if (!app || !file) return;
      try {
        app.eventBus.dispatch('fileinputchange', { source: app, fileInput: { files: [file] } });
      } catch {
        app
          .open({ url: URL.createObjectURL(file), originalUrl: encodeURIComponent(file.name) })
          .catch(() => {});
      }
    });
  }

  // Opened from the right-click item: if the side panel still is not open
  // (e.g. the very first click after a cold service-worker start lost the
  // gesture), tell the user how to bring it up with one click.
  async function hintIfPanelClosed() {
    try {
      const context = await chrome.runtime.sendMessage({ type: 'TSB_GET_SELECTION_CONTEXT' });
      if (context && context.ok && context.panelOpen === false) {
        showToast(
          'PDF 已打开。如果右侧译侧栏没有自动出现，请点上方「打开译侧栏」或浏览器工具栏的「译侧栏」图标；侧栏打开后划词即可直接翻译。',
          false,
          7000,
        );
      }
    } catch {
      // ignore
    }
  }

  function wireViewerEvents() {
    const app = viewerApp();
    if (!app) {
      setTimeout(wireViewerEvents, 60);
      return;
    }
    const afterInit = () => {
      if (app.pdfDocument) hideLanding();
      try {
        app.eventBus?.on('documentloaded', hideLanding);
        // The official viewer only logs loading errors to the console and has
        // no visible error dialog, which looks like a blank page. Surface a
        // clear toast (e.g. a 404, an HTML page, or an invalid PDF).
        app.eventBus?.on('documenterror', (event) => {
          const reason = String(event?.reason || event?.message || '')
            .trim()
            .replace(/[。.]+$/, '');
          showToast(
            `无法打开这个 PDF：${reason || '文件无效或无法读取'}。请检查网址，或改用「打开本地 PDF」。`,
            true,
          );
        });
      } catch {
        // Viewer internals changed; these listeners are only niceties.
      }
      if (openRequest) void loadRequestedUrl(openRequest);
    };
    if (app.initializedPromise && typeof app.initializedPromise.then === 'function') {
      app.initializedPromise.then(afterInit, afterInit);
    } else {
      afterInit();
    }
  }

  function init() {
    void rememberWindowId();
    installToolbarButtons();
    installDropFallback();
    if (!hasFile && !openRequest) showLanding();
    wireViewerEvents();
    if (fromMenu) setTimeout(() => void hintIfPanelClosed(), 1500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
