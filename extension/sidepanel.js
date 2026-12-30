import {
  LANGUAGES,
  TARGET_LANGUAGES,
  LANGUAGE_NAMES,
  DEFAULT_SETTINGS,
  PAGE_STYLES,
  providerTypeLabel,
  defaultProviders,
  ensureBuiltInProviders,
  defaultWebServices,
  ocrTypeLabel,
  defaultOcrProviders,
  providerReadiness,
  ocrProviderReadiness,
  concurrencyForProvider,
  batchConfigForProvider,
  normalizePageStyle,
  fillTemplate,
  normalizePdfSourceUrl,
  isPdfDocumentUrl,
} from './lib.js';

const $ = (id) => document.getElementById(id);

let settings = { ...DEFAULT_SETTINGS };
let providers = [];
let webServices = [];
let availableProviders = [];
let ocrProviders = [];
let availableOcrProviders = [];

let activeTab = null;
let panelWindowId = null;
let pageState = idleState('');
let translating = false;
let lastTranslation = '';
let toastTimer = null;
let panelPort = null;
let panelPortStopped = false;


const shotState = {
  dataUrl: '',
  naturalWidth: 0,
  naturalHeight: 0,
  selection: null,
  cropDataUrl: '',
};
let shotDrag = null;
let shotCapturing = false;
let shotOcrRunning = false;
let shotTranslating = false;
let lastShotTranslation = '';

let seenPending = new Set();
let queuedPending = null;
let appReady = false;

function idleState(message = '') {
  return {
    status: 'idle',
    done: 0,
    total: 0,
    insertedBlocks: 0,
    message,
    mode: null,
    target: null,
    runId: null,
  };
}

function normalizePageState(raw) {
  return {
    status: raw?.status || 'idle',
    done: Number(raw?.done) || 0,
    total: Number(raw?.total) || 0,
    insertedBlocks: Number(raw?.insertedBlocks) || 0,
    message: raw?.message || '',
    mode: raw?.mode || settings.pageMode,
    target: raw?.target || settings.targetLang,
    runId: raw?.runId ?? null,
  };
}


function toast(message) {
  const element = $('toast');
  if (!element) return;
  element.textContent = String(message);
  element.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove('show'), 2800);
}

async function persist() {
  try {
    await chrome.storage.local.set({ settings, providers, webServices, ocrProviders });
  } catch (error) {
    toast(`保存设置失败：${error?.message || error}`);
  }
}


function getCurrentProvider() {
  return (
    providers.find(
      (provider) =>
        provider.id === settings.providerId &&
        provider.enabled !== false &&
        providerReadiness(provider).ready,
    ) || null
  );
}

function targetLanguageName(code) {
  return LANGUAGE_NAMES[code] || code;
}

function sourceLanguageName(code) {
  return LANGUAGE_NAMES[code] || code;
}

// ---------------------------------------------------------------------------
// Tabs & basic control sync
// ---------------------------------------------------------------------------

function switchTab(name) {
  document.querySelectorAll('.tab-btn').forEach((button) => {
    const active = button.dataset.tab === name;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  document.querySelectorAll('.panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `panel-${name}`);
  });
}

// ---------------------------------------------------------------------------
// PDF reader tab
// ---------------------------------------------------------------------------

async function openProvidersSettings() {
  try {
    await chrome.tabs.create({ url: chrome.runtime.getURL('options.html#providers') });
  } catch (error) {
    toast(`无法打开设置页面：${error?.message || error}`);
  }
}

function setPdfTabMessage(text = '', kind = '') {
  const element = $('pdfTabMessage');
  if (!element) return;
  element.textContent = String(text || '');
  element.classList.toggle('hidden', !text);
  element.classList.toggle('error', kind === 'error');
}

function pdfReaderUrl(fileUrl = '') {
  const base = chrome.runtime.getURL('pdfjs/web/viewer.html');
  if (!fileUrl) return base;
  const raw = String(fileUrl);
  let protocol = '';
  try {
    protocol = new URL(raw).protocol;
  } catch {
    protocol = '';
  }
  const clean = raw.includes('#') ? raw.slice(0, raw.indexOf('#')) : raw;
  // Local file:// PDFs must be read with XMLHttpRequest from the viewer page;
  // the bundled viewer receives them through tsbOpen (see pdf-viewer-bridge).
  return protocol === 'file:'
    ? `${base}?tsbOpen=${encodeURIComponent(clean)}`
    : `${base}?file=${encodeURIComponent(clean)}`;
}

async function openPdfReader(fileUrl = '') {
  const current = await chrome.windows.getCurrent();
  const windowId = Number.isInteger(current?.id) ? current.id : undefined;
  const url = pdfReaderUrl(fileUrl);
  await chrome.tabs.create({ ...(windowId != null ? { windowId } : {}), url, active: true });
  return url;
}

async function openCurrentTabPdf() {
  try {
    const current = await chrome.windows.getCurrent();
    const query = Number.isInteger(current?.id)
      ? { active: true, windowId: current.id }
      : { active: true, lastFocusedWindow: true };
    const [tab] = await chrome.tabs.query(query);
    const raw = String(tab?.url || '');
    if (!isPdfDocumentUrl(raw)) {
      setPdfTabMessage(
        '当前标签页不是以 .pdf 结尾的网址（支持 http/https 与本地 file:// PDF）。如果它是没有 .pdf 后缀的 PDF，请把网址粘贴到下方「输入 PDF 网址」里打开。',
        'error',
      );
      return;
    }
    setPdfTabMessage('');
    await openPdfReader(raw);
  } catch (error) {
    setPdfTabMessage(`无法读取当前标签页：${error?.message || error}`, 'error');
  }
}

async function openPdfFromInput() {
  const parsed = normalizePdfSourceUrl($('pdfUrlInput').value);
  if (!parsed.ok) {
    setPdfTabMessage(parsed.error, 'error');
    $('pdfUrlInput').focus();
    return;
  }
  setPdfTabMessage('');
  try {
    await openPdfReader(parsed.url);
  } catch (error) {
    setPdfTabMessage(`无法打开阅读器：${error?.message || error}`, 'error');
  }
}

function populateLanguageSelects() {
  for (const language of LANGUAGES) {
    const option = document.createElement('option');
    option.value = language.code;
    option.textContent = language.name;
    $('sourceLang').append(option);
  }
  for (const language of TARGET_LANGUAGES) {
    for (const id of ['targetLang', 'pageTargetLang']) {
      const option = document.createElement('option');
      option.value = language.code;
      option.textContent = language.name;
      $(id).append(option);
    }
  }
  const styleSelect = $('pageStyle');
  if (styleSelect) {
    for (const style of PAGE_STYLES) {
      const option = document.createElement('option');
      option.value = style.id;
      option.textContent = style.name;
      styleSelect.append(option);
    }
  }
}

function applySettingsToSelects() {
  $('sourceLang').value = settings.sourceLang;
  $('targetLang').value = settings.targetLang;
  $('pageTargetLang').value = settings.targetLang;
  $('pageMode').value = settings.pageMode;
  if ($('pageStyle')) $('pageStyle').value = normalizePageStyle(settings.pageStyle);
}

function setTargetLanguage(value) {
  if (!TARGET_LANGUAGES.some((language) => language.code === value)) return;
  settings.targetLang = value;
  $('targetLang').value = value;
  $('pageTargetLang').value = value;
  void persist();
}

function swapLanguages() {
  const oldSource = settings.sourceLang;
  const oldTarget = settings.targetLang;
  let newSource = oldTarget;
  let newTarget =
    oldSource === 'auto' ? (oldTarget === 'en' ? 'zh-CN' : 'en') : oldSource;
  if (newTarget === newSource) newTarget = newSource === 'en' ? 'zh-CN' : 'en';
  settings.sourceLang = newSource;
  settings.targetLang = newTarget;
  applySettingsToSelects();
  void persist();
}

function updateCharCount() {
  const count = $('inputText').value.length;
  $('charCount').textContent = `${count.toLocaleString()} 字`;
}

function updateTranslateButtonState() {
  const hasProvider = !!getCurrentProvider();
  const button = $('translateBtn');
  button.disabled = translating || !hasProvider;
  button.textContent = translating ? '翻译中…' : '翻译';
  button.classList.toggle('busy', translating);
  $('textProvider').disabled = translating || !availableProviders.length;
}

// ---------------------------------------------------------------------------
// Provider selects + service list rendering
// ---------------------------------------------------------------------------

function rebuildProviderSelects() {
  availableProviders = providers.filter(
    (provider) => provider.enabled !== false && providerReadiness(provider).ready,
  );
  let current = availableProviders.find((provider) => provider.id === settings.providerId);
  let changed = false;
  if (!current && availableProviders.length) {
    settings.providerId = availableProviders[0].id;
    current = availableProviders[0];
    changed = true;
    void persist();
  }

  for (const id of ['textProvider', 'pageProvider']) {
    const select = $(id);
    select.innerHTML = '';
    if (!availableProviders.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = '请先在设置页的「翻译服务」配置一个可用服务';
      select.append(option);
      select.disabled = true;
    } else {
      for (const provider of availableProviders) {
        const option = document.createElement('option');
        option.value = provider.id;
        option.textContent = provider.name;
        select.append(option);
      }
      select.disabled = false;
      select.value = current.id;
    }
  }

  updateTranslateButtonState();
  renderPageState();
}

function renderWebQuickLinks() {
  const container = $('webQuickLinks');
  container.innerHTML = '';
  if (!webServices.length) {
    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = '还没有网页版翻译，请到设置页的「翻译服务」里添加。';
    container.append(hint);
    return;
  }
  for (const service of webServices) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chip';
    button.textContent = service.name;
    button.title = service.template;
    button.dataset.action = 'open-web';
    button.dataset.id = service.id;
    container.append(button);
  }
}

function chooseProviderFromSelect(event) {
  const value = event.target.value;
  if (!value) return;
  settings.providerId = value;
  $('textProvider').value = value;
  $('pageProvider').value = value;
  void persist();
  renderPageState();
}

// ---------------------------------------------------------------------------
// Active tab + page status
// ---------------------------------------------------------------------------

function isInjectableTab(tab) {
  return (
    !!tab &&
    tab.id != null &&
    typeof tab.url === 'string' &&
    /^(https?:|file:)/i.test(tab.url)
  );
}

async function refreshActiveTab() {
  if (panelWindowId == null) {
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tabs[0]?.windowId != null) panelWindowId = tabs[0].windowId;
    } catch {
      // ignore
    }
  }
  if (panelWindowId == null) {
    try {
      const window = await chrome.windows.getCurrent();
      panelWindowId = window?.id ?? null;
    } catch {
      // ignore
    }
  }

  let tab = null;
  try {
    if (panelWindowId != null) {
      const tabs = await chrome.tabs.query({ active: true, windowId: panelWindowId });
      tab = tabs[0] || null;
    }
  } catch {
    // ignore
  }
  if (!tab) {
    try {
      const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      tab = tabs[0] || null;
    } catch {
      // ignore
    }
  }
  activeTab = tab;
  updatePageInfo();
}

function updatePageInfo() {
  $('pageTitle').textContent = activeTab?.title || (activeTab ? '（无标题）' : '没有可用的标签页');
  $('pageUrl').textContent = activeTab?.url || '';
  $('pageTitle').title = activeTab?.title || '';
  $('pageUrl').title = activeTab?.url || '';
}

async function refreshPageStatus() {
  const tab = activeTab;
  if (!tab) {
    pageState = idleState('没有可用的标签页。');
    renderPageState();
    return;
  }
  if (!isInjectableTab(tab)) {
    pageState = idleState('当前页面是浏览器内置页或受保护页面，不能注入翻译脚本。请切换到普通网页（http/https）。');
    renderPageState();
    return;
  }
  try {
    const state = await chrome.tabs.sendMessage(tab.id, { type: 'TSB_GET_PAGE_STATUS' });
    if (!activeTab || activeTab.id !== tab.id) return;
    pageState = state?.ok ? normalizePageState(state) : idleState('');
  } catch {
    if (!activeTab || activeTab.id !== tab.id) return;
    pageState = idleState('');
  }
  renderPageState();
}

async function onActiveTabChanged() {
  pageState = idleState('');
  renderPageState();
  await refreshActiveTab();
  await refreshPageStatus();
}

function renderPageState() {
  const status = pageState.status || 'idle';
  const running = status === 'running' || status === 'collecting';
  const injectable = isInjectableTab(activeTab);
  const hasProvider = !!getCurrentProvider();

  $('translatePageBtn').disabled = running || !injectable || !hasProvider;
  $('translatePageBtn').textContent = running ? '翻译中…' : '翻译当前网页';
  $('cancelPageBtn').classList.toggle('hidden', !running);

  const canRestore =
    !running &&
    ['done', 'error', 'cancelled'].includes(status) &&
    (Number(pageState.insertedBlocks) || 0) > 0;
  $('restorePageBtn').disabled = !canRestore;
  $('refreshPageBtn').disabled = !injectable;
  $('pageTargetLang').disabled = running;
  $('pageMode').disabled = running;
  if ($('pageStyle')) $('pageStyle').disabled = running;
  $('pageProvider').disabled = running || !hasProvider;

  const card = $('pageStatusCard');
  const progress = $('pageProgressWrap');
  const bar = $('pageProgressBar');
  const textElement = $('pageStatusText');
  const extraElement = $('pageStatusExtra');

  card.classList.toggle('error', status === 'error');
  progress.classList.toggle('hidden', !running);
  progress.classList.toggle('indeterminate', status === 'collecting');

  if (status === 'collecting') {
    textElement.textContent = '正在分析页面文本…';
    extraElement.textContent = '';
    bar.style.width = '0%';
  } else if (status === 'running') {
    textElement.textContent = `正在翻译：${pageState.done} / ${pageState.total} 段…`;
    extraElement.textContent =
      pageState.insertedBlocks > 0
        ? `已在页面插入 ${pageState.insertedBlocks} 处译文`
        : '请保持当前标签页打开。';
    const percent = pageState.total > 0 ? Math.round((pageState.done / pageState.total) * 100) : 0;
    bar.style.width = `${percent}%`;
  } else if (status === 'done') {
    textElement.textContent = pageState.message || `已完成：处理 ${pageState.done} 段。`;
    extraElement.textContent =
      pageState.insertedBlocks > 0 ? '译文已写入当前页面；可以点「恢复原网页」还原。' : '';
    bar.style.width = '100%';
  } else if (status === 'error') {
    textElement.textContent = `翻译出错：${pageState.message || '未知错误'}`;
    extraElement.textContent =
      pageState.done > 0 ? `出错前已完成 ${pageState.done} / ${pageState.total} 段。` : '';
    bar.style.width = pageState.total > 0 ? `${Math.round((pageState.done / pageState.total) * 100)}%` : '0%';
  } else if (status === 'cancelled') {
    textElement.textContent = pageState.message || '已取消。';
    extraElement.textContent =
      pageState.insertedBlocks > 0 ? '可以点「恢复原网页」还原已翻译的内容。' : '';
  } else if (status === 'restored') {
    textElement.textContent = pageState.message || '已恢复原网页。';
    extraElement.textContent = '';
  } else {
    textElement.textContent =
      pageState.message ||
      (injectable
        ? '尚未开始。点击「翻译当前网页」，译文会显示在当前页面中。'
        : '当前页面不支持网页翻译。请切换到普通网页（http/https）。');
    extraElement.textContent = !hasProvider
      ? '没有可用的翻译服务，请到设置页的「翻译服务」配置并启用。'
      : '';
  }
}

function describePageError(error, tab) {
  const raw = String(error?.message || error || '未知错误');
  if (tab?.url && /^file:/i.test(tab.url)) {
    return '无法访问本地文件：请到 edge://extensions 打开本扩展的详情，开启「允许访问文件网址」，然后刷新页面重试。';
  }
  if (
    /Cannot access|Cannot access contents|Extension manifest|gallery cannot be scripted|chrome:\/\/|edge:\/\/|permission/i.test(
      raw,
    )
  ) {
    return '此页面不允许扩展运行脚本（可能是浏览器内置页、扩展页、应用商店或 PDF 阅读器）。请换一个普通网页。';
  }
  if (/No tab with id|tab was closed/i.test(raw)) {
    return '标签页已关闭或已切换，请重新打开要翻译的网页。';
  }
  return `无法执行网页翻译：${raw}`;
}

async function startPageTranslation() {
  if (pageState.status === 'running' || pageState.status === 'collecting') return;
  const tab = activeTab;
  if (!isInjectableTab(tab)) {
    toast('当前页面不支持网页翻译，请切换到普通网页（http/https）。');
    return;
  }
  const provider = getCurrentProvider();
  if (!provider) {
    toast('没有可用的翻译服务，请先在设置页的「翻译服务」配置并启用一个服务。');
    void openProvidersSettings();
    return;
  }

  const runId = `tsb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  pageState = {
    status: 'collecting',
    done: 0,
    total: 0,
    insertedBlocks: 0,
    message: '',
    mode: settings.pageMode,
    target: settings.targetLang,
    runId,
  };
  renderPageState();

  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    const batch = batchConfigForProvider(provider.type);
    const response = await chrome.tabs.sendMessage(tab.id, {
      type: 'TSB_TRANSLATE_PAGE',
      runId,
      source: settings.sourceLang,
      target: settings.targetLang,
      mode: settings.pageMode,
      style: normalizePageStyle(settings.pageStyle),
      provider,
      concurrency: concurrencyForProvider(provider.type),
      batchSize: batch.maxItems,
      batchChars: batch.maxChars,
    });
    if (!response?.ok) throw new Error(response?.error || '页面脚本没有响应');
  } catch (error) {
    pageState = {
      ...idleState(''),
      status: 'error',
      message: describePageError(error, tab),
    };
    renderPageState();
    toast('无法在此页面启动网页翻译，详情见状态卡片。');
  }
}

async function cancelPageTranslation() {
  if (!activeTab || !isInjectableTab(activeTab)) return;
  try {
    const response = await chrome.tabs.sendMessage(activeTab.id, { type: 'TSB_CANCEL_PAGE' });
    if (response?.ok) {
      pageState = normalizePageState(response);
      renderPageState();
    }
  } catch {
    toast('当前页面没有正在进行的翻译任务。');
    await refreshPageStatus();
  }
}

async function restorePage() {
  if (!activeTab || !isInjectableTab(activeTab)) return;
  try {
    const response = await chrome.tabs.sendMessage(activeTab.id, { type: 'TSB_RESTORE_PAGE' });
    if (response?.ok) {
      pageState = normalizePageState(response);
      renderPageState();
      toast('已恢复原网页。');
    }
  } catch {
    toast('页面已刷新或已切换，无需恢复。');
    await refreshPageStatus();
  }
}

// ---------------------------------------------------------------------------
// Reading selection / text translation
// ---------------------------------------------------------------------------

async function getSelectionFromActiveTab() {
  if (!activeTab || !isInjectableTab(activeTab)) return '';
  try {
    const [entry] = await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      func: () => String(window.getSelection?.()?.toString?.() || ''),
    });
    return String(entry?.result || '');
  } catch (error) {
    throw new Error(describePageError(error, activeTab));
  }
}

async function readSelectionIntoInput() {
  try {
    const text = (await getSelectionFromActiveTab()).trim();
    if (!text) {
      toast('当前页面没有选中的文字。先在网页中选中文字，再点这里。');
      return;
    }
    $('inputText').value = text;
    updateCharCount();
    $('inputText').focus();
    toast('已把选中文字填入输入框。');
  } catch (error) {
    toast(error?.message || String(error));
  }
}

async function readClipboardIntoInput() {
  try {
    const text = String(await navigator.clipboard.readText()).trim();
    if (!text) {
      toast('剪贴板里没有文字。请先在 PDF 或网页中选中文字并按 Ctrl+C。');
      return;
    }
    $('inputText').value = text;
    updateCharCount();
    $('inputText').focus();
    if (translating) {
      toast('已填入剪贴板文字。当前翻译完成后，请再点一次「翻译」。');
      return;
    }
    toast('已读取剪贴板文字，正在翻译…');
    await doTranslate();
  } catch (error) {
    toast('读取剪贴板失败：请确认已允许剪贴板权限，或直接在输入框按 Ctrl+V 粘贴。');
  }
}

function showResultLoading(provider) {
  const card = $('resultCard');
  card.classList.remove('hidden');
  card.classList.remove('error');
  $('resultMeta').textContent = `${provider.name} · 正在翻译…`;
  $('resultText').textContent = '正在翻译，请稍候…';
  $('copyBtn').disabled = true;
}

function showResultSuccess(text, meta) {
  const card = $('resultCard');
  card.classList.remove('hidden');
  card.classList.remove('error');
  $('resultMeta').textContent = meta;
  $('resultText').textContent = text;
  $('copyBtn').disabled = false;
}

function showResultError(message) {
  const card = $('resultCard');
  card.classList.remove('hidden');
  card.classList.add('error');
  $('resultMeta').textContent = '翻译失败';
  $('resultText').textContent = message;
  $('copyBtn').disabled = true;
  lastTranslation = '';
}

async function doTranslate() {
  if (translating) return;
  const text = $('inputText').value.trim();
  if (!text) {
    toast('请先输入或粘贴要翻译的文字。');
    $('inputText').focus();
    return;
  }
  const provider = getCurrentProvider();
  if (!provider) {
    toast('没有可用的翻译服务，请先到设置页的「翻译服务」配置。');
    void openProvidersSettings();
    return;
  }

  translating = true;
  updateTranslateButtonState();
  showResultLoading(provider);

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'TSB_TRANSLATE',
      text,
      source: settings.sourceLang,
      target: settings.targetLang,
      provider,
    });
    if (!response?.ok) throw new Error(response?.error || '翻译失败');
    lastTranslation = String(response.text || '');
    showResultSuccess(
      lastTranslation,
      `${provider.name} · ${sourceLanguageName(settings.sourceLang)} → ${targetLanguageName(settings.targetLang)}`,
    );
  } catch (error) {
    showResultError(String(error?.message || error || '翻译失败'));
  } finally {
    translating = false;
    updateTranslateButtonState();
  }
}

async function copyTranslation() {
  if (!lastTranslation) return;
  let copied = false;
  try {
    await navigator.clipboard.writeText(lastTranslation);
    copied = true;
  } catch {
    try {
      const helper = document.createElement('textarea');
      helper.value = lastTranslation;
      helper.style.position = 'fixed';
      helper.style.opacity = '0';
      document.body.append(helper);
      helper.select();
      copied = document.execCommand('copy');
      helper.remove();
    } catch {
      copied = false;
    }
  }
  toast(copied ? '已复制译文。' : '复制失败，请手动选中译文后复制。');
}

// ---------------------------------------------------------------------------
// Docked "web version" translation window
// ---------------------------------------------------------------------------

async function computeDockedBounds() {
  let win = null;
  try {
    if (panelWindowId != null) win = await chrome.windows.get(panelWindowId);
    else win = await chrome.windows.getCurrent();
  } catch {
    win = null;
  }
  let area = null;
  try {
    const displays = await chrome.system.display.getInfo();
    if (win && typeof win.left === 'number') {
      let best = null;
      let bestOverlap = -1;
      for (const display of displays) {
        const work = display.workArea;
        const x1 = Math.max(work.left, win.left);
        const x2 = Math.min(work.left + work.width, win.left + win.width);
        const y1 = Math.max(work.top, win.top);
        const y2 = Math.min(work.top + work.height, win.top + win.height);
        const overlap = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          best = work;
        }
      }
      area = best || displays[0]?.workArea || null;
    } else {
      area = displays[0]?.workArea || null;
    }
  } catch {
    area = null;
  }

  const winLeft = Number.isFinite(win?.left) ? win.left : area?.left ?? 0;
  const winTop = Number.isFinite(win?.top) ? win.top : area?.top ?? 0;
  const winWidth = Number.isFinite(win?.width) ? win.width : area?.width ?? 1000;
  const winHeight = Number.isFinite(win?.height) ? win.height : area?.height ?? 800;
  const areaLeft = area?.left ?? 0;
  const areaTop = area?.top ?? 0;
  const areaWidth = area?.width ?? 1920;
  const areaHeight = area?.height ?? 1080;

  const width = Math.max(320, Math.min(440, Math.round(winWidth * 0.34), areaWidth));
  const top = Math.max(areaTop, Math.min(winTop + 48, areaTop + areaHeight - 360));
  const maxBottom = Math.min(areaTop + areaHeight, winTop + winHeight);
  let height = Math.max(380, Math.min(winHeight - 64, maxBottom - top));
  height = Math.min(height, areaTop + areaHeight - top);
  height = Math.max(300, height);
  let left = winLeft + winWidth - width - 8;
  left = Math.max(areaLeft, Math.min(left, areaLeft + areaWidth - width));

  return {
    left: Math.max(0, Math.round(left)),
    top: Math.max(0, Math.round(top)),
    width: Math.round(width),
    height: Math.round(height),
  };
}

async function openWebService(id) {
  const service = webServices.find((item) => item.id === id);
  if (!service) return;

  let text = $('inputText').value.trim();
  if (!text) {
    try {
      const selection = (await getSelectionFromActiveTab()).trim();
      if (selection) {
        text = selection;
        $('inputText').value = selection;
        updateCharCount();
      }
    } catch {
      // A protected page may not allow selection access; open the site without text.
    }
  }

  const tabUrl = activeTab?.url || '';
  const filled = fillTemplate(service.template, {
    text: encodeURIComponent(text),
    textRaw: text,
    sl: encodeURIComponent(settings.sourceLang),
    tl: encodeURIComponent(settings.targetLang),
    url: encodeURIComponent(tabUrl),
    urlRaw: tabUrl,
    title: encodeURIComponent(activeTab?.title || ''),
  });

  let parsed;
  try {
    parsed = new URL(filled);
    if (!/^https?:$/.test(parsed.protocol)) throw new Error('只支持 http/https 网址');
  } catch (error) {
    toast(`网址模板无效：${error?.message || error}`);
    return;
  }

  try {
    const bounds = await computeDockedBounds();
    const stored = await chrome.storage.session.get('tsbSideWin');
    const tracked = stored?.tsbSideWin?.windowId;
    let reused = false;
    if (tracked != null) {
      try {
        const existing = await chrome.windows.get(tracked, { populate: true });
        const targetTab = existing.tabs?.find((tab) => tab.active) || existing.tabs?.[0];
        if (existing.type === 'popup' && targetTab?.id != null) {
          await chrome.tabs.update(targetTab.id, { url: parsed.toString() });
          await chrome.windows.update(existing.id, {
            left: bounds.left,
            top: bounds.top,
            width: bounds.width,
            height: bounds.height,
            focused: true,
          });
          reused = true;
        }
      } catch {
        // The tracked window was closed; fall through and create a new one.
      }
    }
    if (!reused) {
      const created = await chrome.windows.create({
        url: parsed.toString(),
        type: 'popup',
        focused: true,
        left: bounds.left,
        top: bounds.top,
        width: bounds.width,
        height: bounds.height,
      });
      await chrome.storage.session.set({ tsbSideWin: { windowId: created.id, ts: Date.now() } });
    }
  } catch (error) {
    toast(`无法打开右侧小窗：${error?.message || error}`);
  }
}

// ---------------------------------------------------------------------------
// OCR providers
// ---------------------------------------------------------------------------

function getCurrentOcrProvider() {
  return (
    ocrProviders.find(
      (provider) =>
        provider.id === settings.ocrProviderId &&
        provider.enabled !== false &&
        ocrProviderReadiness(provider).ready,
    ) || null
  );
}

function updateOcrServiceNote() {
  const note = $('ocrServiceNote');
  if (!note) return;
  const provider = getCurrentOcrProvider();
  if (!provider) {
    note.textContent = '还没有可用的 OCR 服务：请到「翻译服务 → OCR 识别服务」配置并启用。';
    return;
  }
  switch (provider.type) {
    case 'windows':
      note.textContent =
        '当前为 Windows 本地 OCR：请先双击扩展文件夹里的 ocr-helper\\start-windows-ocr.cmd 启动助手，并保持弹出的窗口打开；否则会提示“无法连接”。';
      break;
    case 'rapidocr':
      note.textContent =
        '当前为 RapidOCR 本地服务（开源、免费、离线）：首次使用请执行 pip install rapidocr_api，再双击 ocr-helper\\start-rapidocr-api.cmd 启动服务；中英文小字通常比 Windows OCR 更准。';
      break;
    case 'ocrspace':
      note.textContent = 'OCR.space 需要 API Key，选区图片会上传到 OCR.space 服务器。';
      break;
    case 'openaiVision':
      note.textContent = 'AI 视觉模型会把选区图片发送到你填写的接口，可能产生费用。';
      break;
    default:
      note.textContent = '';
  }
}

function rebuildOcrProviderSelects() {
  availableOcrProviders = ocrProviders.filter(
    (provider) => provider.enabled !== false && ocrProviderReadiness(provider).ready,
  );
  let current = availableOcrProviders.find((provider) => provider.id === settings.ocrProviderId);
  let changed = false;
  if (!current && availableOcrProviders.length) {
    settings.ocrProviderId = availableOcrProviders[0].id;
    current = availableOcrProviders[0];
    changed = true;
    void persist();
  }

  const select = $('shotOcrProvider');
  select.innerHTML = '';
  if (!availableOcrProviders.length) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = '请先在设置页的「翻译服务」配置一个 OCR 服务';
    select.append(option);
    select.disabled = true;
  } else {
    for (const provider of availableOcrProviders) {
      const option = document.createElement('option');
      option.value = provider.id;
      option.textContent = provider.name;
      select.append(option);
    }
    select.disabled = false;
    select.value = current.id;
  }
  updateOcrServiceNote();
  updateShotButtons();
}

function chooseOcrProviderFromSelect(event) {
  const value = event.target.value;
  if (!value) return;
  settings.ocrProviderId = value;
  void persist();
  updateOcrServiceNote();
  toast(`已切换 OCR 服务：${event.target.selectedOptions[0]?.textContent || value}`);
}

// ---------------------------------------------------------------------------
// Screenshot translation
// ---------------------------------------------------------------------------

function updateShotButtons() {
  const busy = shotCapturing || shotOcrRunning || shotTranslating;
  const valid =
    !!shotState.selection &&
    shotState.selection.w >= 6 &&
    shotState.selection.h >= 6;
  const captureButton = $('captureBtn');
  captureButton.disabled = busy;
  captureButton.textContent = shotCapturing ? '正在截取…' : '截取当前可见区域';
  $('pasteShotBtn').disabled = busy;
  $('shotRecaptureBtn').disabled = busy;
  $('shotFullBtn').disabled = busy || !shotState.dataUrl;
  $('shotOcrBtn').disabled = busy || !valid;
  $('shotRetranslateBtn').disabled = busy;
  $('shotOcrText').disabled = busy;
  $('shotOcrProvider').disabled = busy || !availableOcrProviders.length;
  $('shotCopyBtn').disabled = !lastShotTranslation;
}

function describeCaptureError(error) {
  const raw = String(error?.message || error || '未知错误');
  if (/MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND|quota/i.test(raw)) {
    return '截图调用太频繁，请稍等一秒再试。';
  }
  if (/permission|activeTab|cannot|not allowed|not accessible/i.test(raw)) {
    return '浏览器不允许截取这个页面（请确认要翻译的标签页在当前 Edge 窗口处于活动状态，并且不是受保护的浏览器页面）。';
  }
  return raw;
}

function paintShotSelection() {
  const box = $('shotSelection');
  const selection = shotState.selection;
  if (!selection || selection.w < 1 || selection.h < 1) {
    box.classList.add('hidden');
  } else {
    box.classList.remove('hidden');
    box.style.left = `${selection.x}px`;
    box.style.top = `${selection.y}px`;
    box.style.width = `${selection.w}px`;
    box.style.height = `${selection.h}px`;
  }
  const hint = $('shotDragHint');
  if (hint) hint.classList.toggle('hidden', !shotState.dataUrl || !!selection);
}

async function loadShotImage(dataUrl, sourceLabel = '') {
  const image = $('shotImage');
  image.src = dataUrl;
  await image.decode();
  shotState.dataUrl = dataUrl;
  shotState.naturalWidth = image.naturalWidth;
  shotState.naturalHeight = image.naturalHeight;
  shotState.selection = null;
  shotState.cropDataUrl = '';
  shotDrag = null;
  paintShotSelection();
  $('shotEmpty').classList.add('hidden');
  $('shotWorkspace').classList.remove('hidden');
  $('shotOcrCard').classList.add('hidden');
  $('shotResultCard').classList.add('hidden');
  $('shotResultCard').classList.remove('error');
  $('shotOcrText').value = '';
  $('shotOcrText').placeholder = '识别出的文字会显示在这里';
  $('shotResultText').textContent = '';
  $('shotResultMeta').textContent = '';
  lastShotTranslation = '';
  const source = sourceLabel ? `${sourceLabel} · ` : '';
  $('shotInfo').textContent = `${source}${image.naturalWidth} × ${image.naturalHeight} 像素 · 在图片上拖动框选要翻译的区域`;
}

async function captureShot() {
  if (shotCapturing || shotOcrRunning || shotTranslating) return;
  shotCapturing = true;
  updateShotButtons();
  try {
    if (panelWindowId == null) await refreshActiveTab();
    let windowId = panelWindowId;
    if (windowId == null) {
      try {
        const window = await chrome.windows.getCurrent();
        windowId = window?.id ?? null;
      } catch {
        windowId = null;
      }
    }
    if (windowId == null) throw new Error('找不到当前 Edge 窗口。');
    const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
    if (!dataUrl) throw new Error('没有获取到截图数据。');
    await loadShotImage(dataUrl);
  } catch (error) {
    toast(`截图失败：${describeCaptureError(error)}`);
  } finally {
    shotCapturing = false;
    updateShotButtons();
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('读取图片失败'));
    reader.readAsDataURL(blob);
  });
}

async function pasteShotFromFile(file) {
  if (!file || !String(file.type || '').startsWith('image/')) {
    toast('剪贴板里没有图片。请先在其它截图工具里截屏并复制（Ctrl+C）。');
    return;
  }
  if (shotCapturing || shotOcrRunning || shotTranslating) return;
  shotCapturing = true;
  switchTab('shot');
  updateShotButtons();
  try {
    const dataUrl = await blobToDataUrl(file);
    await loadShotImage(dataUrl, '来自剪贴板');
    toast('已粘贴剪贴板截图：在图片上拖动框选要识别的区域。');
  } catch (error) {
    toast(`读取剪贴板图片失败：${error?.message || error}`);
  } finally {
    shotCapturing = false;
    updateShotButtons();
  }
}

async function pasteShotFromClipboard() {
  if (shotCapturing || shotOcrRunning || shotTranslating) return;
  try {
    if (!navigator.clipboard?.read) {
      throw new Error('当前浏览器不支持读取剪贴板图片，请直接在侧栏按 Ctrl+V。');
    }
    const items = await navigator.clipboard.read();
    let imageBlob = null;
    for (const item of items) {
      const imageType = item.types.find((type) => type.startsWith('image/'));
      if (imageType) {
        imageBlob = await item.getType(imageType);
        break;
      }
    }
    if (!imageBlob) {
      toast('剪贴板里没有图片。请先用 Windows 截图（Win+Shift+S）或其它截图工具框选并复制。');
      return;
    }
    await pasteShotFromFile(imageBlob);
  } catch (error) {
    toast(`读取剪贴板图片失败：${error?.message || error}。也可以直接在侧栏按 Ctrl+V 粘贴截图。`);
  }
}

function shotPoint(event) {
  const rect = $('shotStage').getBoundingClientRect();
  return {
    x: Math.min(Math.max(event.clientX - rect.left, 0), rect.width),
    y: Math.min(Math.max(event.clientY - rect.top, 0), rect.height),
  };
}

function onShotPointerDown(event) {
  if (event.button !== 0 || shotCapturing || shotOcrRunning || shotTranslating) return;
  if (!shotState.dataUrl) return;
  shotDrag = { pointerId: event.pointerId, start: shotPoint(event) };
  try {
    event.currentTarget.setPointerCapture(event.pointerId);
  } catch {
    // Synthetic events in tests may not support pointer capture.
  }
  shotState.selection = { x: shotDrag.start.x, y: shotDrag.start.y, w: 0, h: 0 };
  paintShotSelection();
  updateShotButtons();
  event.preventDefault();
}

function onShotPointerMove(event) {
  if (!shotDrag || event.pointerId !== shotDrag.pointerId) return;
  const point = shotPoint(event);
  const start = shotDrag.start;
  shotState.selection = {
    x: Math.min(start.x, point.x),
    y: Math.min(start.y, point.y),
    w: Math.abs(point.x - start.x),
    h: Math.abs(point.y - start.y),
  };
  paintShotSelection();
}

function onShotPointerUp(event) {
  if (!shotDrag || event.pointerId !== shotDrag.pointerId) return;
  try {
    event.currentTarget.releasePointerCapture(event.pointerId);
  } catch {
    // ignore
  }
  shotDrag = null;
  const selection = shotState.selection;
  if (selection && selection.w >= 6 && selection.h >= 6) {
    shotState.cropDataUrl = '';
    paintShotSelection();
  } else {
    shotState.selection = null;
    paintShotSelection();
  }
  updateShotButtons();
}

function onShotPointerCancel(event) {
  if (!shotDrag || event.pointerId !== shotDrag.pointerId) return;
  shotDrag = null;
  const selection = shotState.selection;
  if (!selection || selection.w < 6 || selection.h < 6) {
    shotState.selection = null;
    paintShotSelection();
  }
  updateShotButtons();
}

function selectFullShot() {
  if (shotCapturing || shotOcrRunning || shotTranslating || !shotState.dataUrl) return;
  const rect = $('shotStage').getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return;
  shotState.selection = { x: 0, y: 0, w: rect.width, h: rect.height };
  shotState.cropDataUrl = '';
  paintShotSelection();
  updateShotButtons();
}

function cropShotSelection() {
  const image = $('shotImage');
  const selection = shotState.selection;
  if (!selection || selection.w < 6 || selection.h < 6) return '';
  if (!image.clientWidth || !image.clientHeight) throw new Error('截图尚未显示完成。');
  const scaleX = image.naturalWidth / image.clientWidth;
  const scaleY = image.naturalHeight / image.clientHeight;
  let sx = Math.max(0, Math.floor(selection.x * scaleX));
  let sy = Math.max(0, Math.floor(selection.y * scaleY));
  let sw = Math.round(selection.w * scaleX);
  let sh = Math.round(selection.h * scaleY);
  sw = Math.max(1, Math.min(sw, image.naturalWidth - sx));
  sh = Math.max(1, Math.min(sh, image.naturalHeight - sy));

  const maxSide = 2000;
  let outWidth = sw;
  let outHeight = sh;
  if (Math.max(sw, sh) > maxSide) {
    const factor = maxSide / Math.max(sw, sh);
    outWidth = Math.max(1, Math.round(sw * factor));
    outHeight = Math.max(1, Math.round(sh * factor));
  }
  const canvas = document.createElement('canvas');
  canvas.width = outWidth;
  canvas.height = outHeight;
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, outWidth, outHeight);
  context.drawImage(image, sx, sy, sw, sh, 0, 0, outWidth, outHeight);
  return canvas.toDataURL('image/jpeg', 0.92);
}

function showShotResultLoading(provider) {
  const card = $('shotResultCard');
  card.classList.remove('hidden');
  card.classList.remove('error');
  $('shotResultMeta').textContent = `${provider.name} · 正在翻译…`;
  $('shotResultText').textContent = '正在翻译，请稍候…';
  $('shotCopyBtn').disabled = true;
}

function showShotResultSuccess(text, meta) {
  const card = $('shotResultCard');
  card.classList.remove('hidden');
  card.classList.remove('error');
  $('shotResultMeta').textContent = meta;
  $('shotResultText').textContent = text;
  $('shotCopyBtn').disabled = false;
}

function showShotResultError(message) {
  const card = $('shotResultCard');
  card.classList.remove('hidden');
  card.classList.add('error');
  $('shotResultMeta').textContent = '翻译失败';
  $('shotResultText').textContent = message;
  lastShotTranslation = '';
  $('shotCopyBtn').disabled = true;
}

async function translateShotText() {
  if (shotTranslating || shotOcrRunning || shotCapturing) return;
  const text = $('shotOcrText').value.trim();
  if (!text) {
    toast('请先识别出文字，或在识别结果文本框里输入要翻译的文字。');
    return;
  }
  const provider = getCurrentProvider();
  if (!provider) {
    toast('没有可用的翻译服务，请先到设置页的「翻译服务」配置。');
    void openProvidersSettings();
    return;
  }
  shotTranslating = true;
  lastShotTranslation = '';
  updateShotButtons();
  showShotResultLoading(provider);
  try {
    const response = await chrome.runtime.sendMessage({
      type: 'TSB_TRANSLATE',
      text,
      source: settings.sourceLang,
      target: settings.targetLang,
      provider,
    });
    if (!response?.ok) throw new Error(response?.error || '翻译失败');
    lastShotTranslation = String(response.text || '');
    showShotResultSuccess(
      lastShotTranslation,
      `${provider.name} · ${sourceLanguageName(settings.sourceLang)} → ${targetLanguageName(settings.targetLang)}`,
    );
  } catch (error) {
    showShotResultError(String(error?.message || error || '翻译失败'));
  } finally {
    shotTranslating = false;
    updateShotButtons();
  }
}

async function performShotOcrAndTranslate() {
  if (shotOcrRunning || shotTranslating || shotCapturing) return;
  const selection = shotState.selection;
  if (!shotState.dataUrl || !selection || selection.w < 6 || selection.h < 6) {
    toast('请先在截图上拖动框选要翻译的区域。');
    return;
  }
  const ocrProvider = getCurrentOcrProvider();
  if (!ocrProvider) {
    toast('没有可用的 OCR 服务，请到设置页的「翻译服务」配置并启用 OCR 识别服务。');
    void openProvidersSettings();
    return;
  }
  const textProvider = getCurrentProvider();
  if (!textProvider) {
    toast('没有可用的翻译服务，请到设置页的「翻译服务」配置。');
    void openProvidersSettings();
    return;
  }

  let cropDataUrl;
  try {
    cropDataUrl = cropShotSelection();
  } catch (error) {
    toast(`裁剪截图失败：${error?.message || error}`);
    return;
  }
  if (!cropDataUrl) return;

  shotOcrRunning = true;
  shotState.cropDataUrl = cropDataUrl;
  lastShotTranslation = '';
  const ocrButton = $('shotOcrBtn');
  const previousLabel = ocrButton.textContent;
  ocrButton.textContent = '正在识别文字…';
  $('shotOcrCard').classList.remove('hidden');
  $('shotOcrText').value = '';
  $('shotOcrText').placeholder = '正在识别文字…';
  $('shotResultCard').classList.add('hidden');
  $('shotResultCard').classList.remove('error');
  $('shotResultText').textContent = '';
  $('shotResultMeta').textContent = '';
  updateShotButtons();

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'TSB_OCR',
      provider: ocrProvider,
      imageDataUrl: cropDataUrl,
      sourceLang: settings.sourceLang,
      targetLang: settings.targetLang,
    });
    if (!response?.ok) throw new Error(response?.error || 'OCR 识别失败');
    const text = String(response.text || '').trim();
    if (!text) throw new Error('没有识别到文字，请重新框选清晰的文字区域后再试。');
    $('shotOcrText').value = text;
    $('shotOcrText').placeholder = '识别出的文字会显示在这里';
    shotOcrRunning = false;
    updateShotButtons();
    await translateShotText();
  } catch (error) {
    $('shotOcrCard').classList.add('hidden');
    $('shotResultCard').classList.remove('hidden');
    $('shotResultCard').classList.add('error');
    $('shotResultMeta').textContent = '识别失败';
    $('shotResultText').textContent = String(error?.message || error || 'OCR 识别失败');
    lastShotTranslation = '';
  } finally {
    shotOcrRunning = false;
    ocrButton.textContent = previousLabel;
    updateShotButtons();
  }
}

async function copyShotTranslation() {
  if (!lastShotTranslation) return;
  let copied = false;
  try {
    await navigator.clipboard.writeText(lastShotTranslation);
    copied = true;
  } catch {
    try {
      const helper = document.createElement('textarea');
      helper.value = lastShotTranslation;
      helper.style.position = 'fixed';
      helper.style.opacity = '0';
      document.body.append(helper);
      helper.select();
      copied = document.execCommand('copy');
      helper.remove();
    } catch {
      copied = false;
    }
  }
  toast(copied ? '已复制截图译文。' : '复制失败，请手动选中译文后复制。');
}

function bindShotAndOcrListeners() {
  $('shotOcrProvider').addEventListener('change', chooseOcrProviderFromSelect);
  $('captureBtn').addEventListener('click', () => void captureShot());
  $('pasteShotBtn').addEventListener('click', () => void pasteShotFromClipboard());
  $('shotRecaptureBtn').addEventListener('click', () => void captureShot());
  $('shotFullBtn').addEventListener('click', selectFullShot);
  $('shotOcrBtn').addEventListener('click', () => void performShotOcrAndTranslate());
  $('shotRetranslateBtn').addEventListener('click', () => void translateShotText());
  $('shotCopyBtn').addEventListener('click', () => void copyShotTranslation());
  $('shotOcrText').addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      void translateShotText();
    }
  });

  const stage = $('shotStage');
  stage.addEventListener('pointerdown', onShotPointerDown);
  stage.addEventListener('pointermove', onShotPointerMove);
  stage.addEventListener('pointerup', onShotPointerUp);
  stage.addEventListener('pointercancel', onShotPointerCancel);

  document.addEventListener('paste', (event) => {
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest('input, textarea, [contenteditable="true"]')
    ) {
      return;
    }
    const items = Array.from(event.clipboardData?.items || []);
    const imageItem = items.find(
      (item) => item.kind === 'file' && String(item.type || '').startsWith('image/'),
    );
    if (!imageItem) return;
    const file = imageItem.getAsFile();
    if (!file) return;
    event.preventDefault();
    void pasteShotFromFile(file);
  });

}

// ---------------------------------------------------------------------------
// Pending selection (context-menu handoff)
// ---------------------------------------------------------------------------

// v1.9.1: "用「译侧栏」打开" could not find a PDF on the current page. The
// background writes this notice into session storage; show it on the PDF tab.
async function handlePdfMenuNotice(notice) {
  if (!notice || !notice.text) return;
  if (Date.now() - Number(notice.ts || 0) > 60000) {
    try {
      const stored = await chrome.storage.session.get('pdfMenuNotice');
      if (stored?.pdfMenuNotice?.id === notice.id) await chrome.storage.session.remove('pdfMenuNotice');
    } catch {
      // ignore
    }
    return;
  }
  switchTab('pdf');
  setPdfTabMessage(notice.text, 'error');
  try {
    const stored = await chrome.storage.session.get('pdfMenuNotice');
    if (stored?.pdfMenuNotice?.id === notice.id) await chrome.storage.session.remove('pdfMenuNotice');
  } catch {
    // ignore
  }
}

async function checkPdfMenuNotice() {
  try {
    const stored = await chrome.storage.session.get('pdfMenuNotice');
    if (stored?.pdfMenuNotice) await handlePdfMenuNotice(stored.pdfMenuNotice);
  } catch {
    // ignore
  }
}

async function handlePendingSelection(pending) {
  if (!pending || !pending.text || !pending.id) return;
  if (seenPending.has(pending.id)) return;
  if (Date.now() - Number(pending.ts || 0) > 120000) {
    try {
      const stored = await chrome.storage.session.get('pendingSelection');
      if (stored?.pendingSelection?.id === pending.id) {
        await chrome.storage.session.remove('pendingSelection');
      }
      try {
        await chrome.action.setBadgeText({ text: '' });
      } catch {
        // ignore
      }
    } catch {
      // ignore
    }
    return;
  }
  seenPending.add(pending.id);

  $('inputText').value = String(pending.text).trim();
  updateCharCount();
  switchTab('text');

  try {
    const stored = await chrome.storage.session.get('pendingSelection');
    if (stored?.pendingSelection?.id === pending.id) {
      await chrome.storage.session.remove('pendingSelection');
    }
    try {
      await chrome.action.setBadgeText({ text: '' });
    } catch {
      // ignore
    }
  } catch {
    // ignore
  }

  if (translating) {
    toast('已填入所选的文字。当前翻译完成后，请再点一次「翻译」。');
    return;
  }
  await doTranslate();
}

async function checkPendingSelection() {
  try {
    const stored = await chrome.storage.session.get('pendingSelection');
    const pending = stored?.pendingSelection || queuedPending;
    queuedPending = null;
    if (pending) await handlePendingSelection(pending);
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// Data loading, global listeners, initialization
// ---------------------------------------------------------------------------

async function loadData(write = true) {
  const stored = await chrome.storage.local.get([
    'settings',
    'providers',
    'webServices',
    'ocrProviders',
  ]);
  settings = { ...DEFAULT_SETTINGS, ...(stored.settings || {}) };
  if (!LANGUAGES.some((language) => language.code === settings.sourceLang)) {
    settings.sourceLang = 'auto';
  }
  if (!TARGET_LANGUAGES.some((language) => language.code === settings.targetLang)) {
    settings.targetLang = 'zh-CN';
  }
  if (!['bilingual', 'replace'].includes(settings.pageMode)) settings.pageMode = 'bilingual';
  settings.pageStyle = normalizePageStyle(settings.pageStyle);

  providers = ensureBuiltInProviders(
    Array.isArray(stored.providers)
      ? stored.providers
        .filter((provider) => provider && typeof provider.id === 'string' && provider.type)
        .map((provider) => ({
          ...provider,
          name: provider.name || providerTypeLabel(provider.type),
          enabled: provider.enabled !== false,
          config: provider.config && typeof provider.config === 'object' ? provider.config : {},
        }))
      : defaultProviders(),
  );

  webServices = Array.isArray(stored.webServices)
    ? stored.webServices.filter(
        (service) => service && typeof service.id === 'string' && typeof service.template === 'string',
      )
    : defaultWebServices();

  ocrProviders = Array.isArray(stored.ocrProviders)
    ? stored.ocrProviders
        .filter((provider) => provider && typeof provider.id === 'string' && provider.type)
        .map((provider) => ({
          ...provider,
          name: provider.name || ocrTypeLabel(provider.type),
          enabled: provider.enabled !== false,
          config: provider.config && typeof provider.config === 'object' ? provider.config : {},
        }))
    : defaultOcrProviders();

  if (typeof settings.providerId !== 'string') settings.providerId = 'microsoft-free';
  if (typeof settings.ocrProviderId !== 'string') settings.ocrProviderId = 'windows-ocr';
  if (write) await chrome.storage.local.set({ settings, providers, webServices, ocrProviders });
}

async function syncListsFromStorage() {
  await loadData(false);
  applySettingsToSelects();
  rebuildProviderSelects();
  renderWebQuickLinks();
  rebuildOcrProviderSelects();
  updateTranslateButtonState();
  updateShotButtons();
  renderPageState();
}

function bindStaticListeners() {
  document.querySelectorAll('.tab-btn').forEach((button) => {
    button.addEventListener('click', () => switchTab(button.dataset.tab));
  });
  $('openSettingsBtn').addEventListener('click', async () => {
    try {
      await chrome.runtime.openOptionsPage();
    } catch (error) {
      toast(`无法打开设置页面：${error?.message || error}`);
    }
  });

  $('sourceLang').addEventListener('change', () => {
    settings.sourceLang = $('sourceLang').value;
    void persist();
  });
  $('targetLang').addEventListener('change', () => setTargetLanguage($('targetLang').value));
  $('pageTargetLang').addEventListener('change', () =>
    setTargetLanguage($('pageTargetLang').value),
  );
  $('pageMode').addEventListener('change', () => {
    settings.pageMode = $('pageMode').value;
    void persist();
  });
  if ($('pageStyle')) {
    $('pageStyle').addEventListener('change', () => {
      settings.pageStyle = normalizePageStyle($('pageStyle').value);
      void persist();
    });
  }
  $('swapBtn').addEventListener('click', swapLanguages);

  $('textProvider').addEventListener('change', chooseProviderFromSelect);
  $('pageProvider').addEventListener('change', chooseProviderFromSelect);

  $('inputText').addEventListener('input', updateCharCount);
  $('inputText').addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      void doTranslate();
    }
  });
  $('readSelectionBtn').addEventListener('click', () => void readSelectionIntoInput());
  $('readClipboardBtn').addEventListener('click', () => void readClipboardIntoInput());
  $('clearBtn').addEventListener('click', () => {
    $('inputText').value = '';
    lastTranslation = '';
    updateCharCount();
    $('resultCard').classList.add('hidden');
    $('inputText').focus();
  });
  $('translateBtn').addEventListener('click', () => void doTranslate());
  $('copyBtn').addEventListener('click', () => void copyTranslation());

  $('translatePageBtn').addEventListener('click', () => void startPageTranslation());
  $('cancelPageBtn').addEventListener('click', () => void cancelPageTranslation());
  $('restorePageBtn').addEventListener('click', () => void restorePage());
  $('refreshPageBtn').addEventListener('click', () => void refreshPageStatus());

  $('webQuickLinks').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-id]');
    if (button) void openWebService(button.dataset.id);
  });

  $('openPdfLocalBtn').addEventListener('click', () => {
    setPdfTabMessage('');
    void openPdfReader().catch((error) => {
      setPdfTabMessage(`无法打开阅读器：${error?.message || error}`, 'error');
    });
  });
  $('openCurrentPdfBtn').addEventListener('click', () => void openCurrentTabPdf());
  $('openPdfUrlBtn').addEventListener('click', () => void openPdfFromInput());
  $('pdfUrlInput').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void openPdfFromInput();
  });

}

function registerChromeListeners() {
  window.addEventListener('pagehide', () => {
    panelPortStopped = true;
    try {
      panelPort?.disconnect();
    } catch {
      // ignore
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings?.newValue) {
      settings = { ...settings, ...changes.settings.newValue };
      applySettingsToSelects();
    }
    if (
      area === 'local' &&
      (changes.providers || changes.ocrProviders || changes.webServices)
    ) {
      void syncListsFromStorage().catch((error) => {
        console.warn('Could not refresh lists from storage', error);
      });
    }
    if (area !== 'session') return;
    if (changes.pdfMenuNotice?.newValue) {
      if (appReady) void handlePdfMenuNotice(changes.pdfMenuNotice.newValue);
      return;
    }
    if (!changes.pendingSelection) return;
    const pending = changes.pendingSelection.newValue;
    if (!pending) return;
    if (!appReady) {
      queuedPending = pending;
      return;
    }
    void handlePendingSelection(pending);
  });

  chrome.runtime.onMessage.addListener((message, sender) => {
    if (message?.type === 'TSB_CLOSE_SIDE_PANEL_PAGE') {
      // Only the real Side Panel document closes itself. The same page opened
      // as a normal tab (tests, detached windows) must stay open.
      try {
        chrome.tabs.getCurrent().then((tab) => {
          if (!tab) {
            try {
              window.close();
            } catch {
              // ignore; the background falls back to sidePanel options
            }
          }
        }).catch(() => {});
      } catch {
        // ignore; the background will fall back to closing via sidePanel options
      }
      return;
    }
    if (message?.type !== 'TSB_PAGE_PROGRESS') return;
    if (!activeTab || sender?.tab?.id !== activeTab.id) return;
    pageState = normalizePageState(message);
    renderPageState();
  });

  chrome.tabs.onActivated.addListener((info) => {
    if (panelWindowId != null && info.windowId !== panelWindowId) return;
    void onActiveTabChanged();
  });

  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (!activeTab || tabId !== activeTab.id) return;
    if (changeInfo.title || changeInfo.url) {
      activeTab = { ...activeTab, ...tab };
      updatePageInfo();
    }
    if (changeInfo.status === 'loading') {
      pageState = idleState('页面正在加载…');
      renderPageState();
    }
    if (changeInfo.status === 'complete' || changeInfo.url) {
      void refreshPageStatus();
    }
  });
}

function connectPanelPort() {
  if (panelPortStopped) return;
  try {
    const port = chrome.runtime.connect({ name: 'tsb-sidepanel' });
    panelPort = port;
    port.onDisconnect.addListener(() => {
      if (panelPort === port) panelPort = null;
      if (!panelPortStopped) setTimeout(connectPanelPort, 1000);
    });
  } catch {
    if (!panelPortStopped) setTimeout(connectPanelPort, 1000);
  }
}

// Test hooks used by the isolated end-to-end harness to simulate closing the
// real side panel and reopening it without destroying the test page.
window.__tsbPanelTestDisconnect = () => {
  panelPortStopped = true;
  try {
    panelPort?.disconnect();
  } catch {
    // ignore
  }
};
window.__tsbPanelTestReconnect = () => {
  panelPortStopped = false;
  connectPanelPort();
};

async function init() {
  populateLanguageSelects();
  bindStaticListeners();
  bindShotAndOcrListeners();
  await loadData();
  applySettingsToSelects();
  rebuildProviderSelects();
  renderWebQuickLinks();
  rebuildOcrProviderSelects();
  updateCharCount();
  updateShotButtons();

  await refreshActiveTab();
  await refreshPageStatus();

  appReady = true;
  await checkPendingSelection();
  await checkPdfMenuNotice();
}

registerChromeListeners();
connectPanelPort();
init().catch((error) => {
  console.error(error);
  toast(`初始化失败：${error?.message || error}`);
});
