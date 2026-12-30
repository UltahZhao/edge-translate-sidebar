// 译侧栏 · MV3 service worker
// Handles context menus, pending-selection handoff, and all translation API calls.

import {
  LANGUAGE_NAMES,
  buildTranslationChunks,
  maxChunkForProvider,
  batchConfigForProvider,
  concurrencyForProvider,
  normalizePageStyle,
  parseJsonStringArray,
  providerReadiness,
  providerTypeLabel,
  ocrProviderReadiness,
  ocrTypeLabel,
  normalizeOcrText,
  getByPath,
  fillTemplate,
  escapeJsonString,
  deepLSource,
  deepLTarget,
  baiduLang,
  youdaoLang,
  libreLang,
  microsoftLang,
  defaultProviders,
  ensureBuiltInProviders,
  md5,
  isPdfDocumentUrl,
} from './lib.js';

const MENU_OPEN = 'tsb-open-sidebar';
const MENU_SELECTION = 'tsb-translate-selection';
const MENU_OPEN_PDF_LINK = 'tsb-open-pdf-link';
const MENU_OPEN_PDF = 'tsb-open-pdf';

// v1.9.2: chrome.sidePanel.open() only works while the click's user gesture is
// still active. Edge's built-in PDF viewer (also when embedded in a page
// iframe) reports a virtual tab in the context-menu payload (id = -1, no
// windowId), so looking up the window asynchronously lost the gesture and the
// side panel never appeared. Fix: encode the window id in the menu item ids
// themselves ("tsb-open-pdf:<windowId>", ...) so the click payload always
// carries a window id synchronously — even after the service worker was
// restarted. lastKnownWindowId is still kept for tabs.create() and fallbacks.
let lastKnownWindowId = null;
let activeMenuWindowId = null;

function rememberWindowId(windowId) {
  if (Number.isInteger(windowId) && windowId >= 0) lastKnownWindowId = windowId;
}

function windowIdForMenus(windowId = null) {
  if (Number.isInteger(windowId) && windowId >= 0) return windowId;
  if (Number.isInteger(lastKnownWindowId) && lastKnownWindowId >= 0) return lastKnownWindowId;
  return null;
}

async function refreshLastKnownWindowId() {
  try {
    const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    rememberWindowId(win?.id);
    if (lastKnownWindowId != null) return;
  } catch {
    // ignore
  }
  try {
    const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    rememberWindowId(active?.windowId);
  } catch {
    // ignore
  }
}

function windowMenuIds(windowId) {
  return {
    openSidebar: `${MENU_OPEN}:${windowId}`,
    selection: `${MENU_SELECTION}:${windowId}`,
    openPdf: `${MENU_OPEN_PDF}:${windowId}`,
  };
}

function createContextMenuSafely(options) {
  try {
    chrome.contextMenus.create(options, () => {
      // Reading lastError swallows "duplicate id" (e.g. a fast focus change)
      // instead of surfacing it as an unchecked runtime error.
      void chrome.runtime.lastError;
    });
  } catch (error) {
    console.warn('contextMenus.create failed', error);
  }
}

function removeContextMenusSafely(ids) {
  for (const id of ids) {
    try {
      chrome.contextMenus.remove(id, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // ignore
    }
  }
}

// (Re)create the window-specific menu items. Only one window's variant lives
// in the browser's menu registry at a time; its id carries the window id so
// contextMenus.onClicked gives us the window synchronously.
async function refreshWindowMenus(windowId, force = false) {
  if (!Number.isInteger(windowId) || windowId < 0) return;
  let previousWindowId = activeMenuWindowId;
  if (!force) {
    if (windowId === activeMenuWindowId) return;
    if (previousWindowId == null) {
      try {
        previousWindowId = (await chrome.storage.session.get('menuWindowId')).menuWindowId ?? null;
      } catch {
        previousWindowId = null;
      }
    }
    if (previousWindowId === windowId) {
      activeMenuWindowId = windowId;
      return;
    }
  } else {
    previousWindowId = null;
  }
  const ids = windowMenuIds(windowId);
  createContextMenuSafely({
    id: ids.openSidebar,
    title: '打开「译侧栏」',
    contexts: ['action', 'page'],
  });
  createContextMenuSafely({
    id: ids.selection,
    title: '用「译侧栏」翻译所选文字',
    contexts: ['selection'],
  });
  createContextMenuSafely({
    id: ids.openPdf,
    title: '用「译侧栏」打开',
    contexts: ['page', 'frame', 'selection'],
  });
  if (Number.isInteger(previousWindowId) && previousWindowId >= 0 && previousWindowId !== windowId) {
    // Remove the previous window's items only after creating the new ones so
    // the menu entries do not vanish during a window switch.
    removeContextMenusSafely(Object.values(windowMenuIds(previousWindowId)));
  }
  activeMenuWindowId = windowId;
  rememberWindowId(windowId);
  chrome.storage.session.set({ menuWindowId: windowId }).catch(() => {});
}

async function ensureWindowMenus(force = false) {
  let windowId = null;
  try {
    windowId = (await chrome.windows.getLastFocused({ windowTypes: ['normal'] }))?.id ?? null;
  } catch {
    windowId = null;
  }
  if (windowId == null) windowId = windowIdForMenus();
  if (windowId == null && !force) {
    try {
      windowId = (await chrome.storage.session.get('menuWindowId')).menuWindowId ?? null;
    } catch {
      windowId = null;
    }
  }
  if (windowId == null) {
    try {
      windowId = (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.windowId ?? null;
    } catch {
      windowId = null;
    }
  }
  if (windowId != null) await refreshWindowMenus(windowId, force);
}

chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  rememberWindowId(windowId);
  void refreshWindowMenus(windowId);
});
chrome.windows.onRemoved.addListener(() => {
  activeMenuWindowId = null;
  void refreshLastKnownWindowId().then(() => ensureWindowMenus());
});
chrome.tabs.onActivated.addListener((info) => {
  rememberWindowId(info.windowId);
  void refreshWindowMenus(info.windowId);
});
chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (changeInfo.url || changeInfo.title || changeInfo.status === 'complete') {
    rememberWindowId(tab?.windowId);
  }
});
void refreshLastKnownWindowId();
void ensureWindowMenus();

// Clicking the toolbar icon opens the side panel (Edge / Chromium 114+).
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((error) => {
  console.warn('sidePanel.setPanelBehavior failed', error);
});

function setupMenus() {
  chrome.contextMenus.removeAll(() => {
    activeMenuWindowId = null;
    chrome.storage.session.remove('menuWindowId').catch(() => {});
    createContextMenuSafely({
      id: MENU_OPEN_PDF_LINK,
      title: '用「译侧栏」PDF 阅读器打开链接',
      contexts: ['link'],
      targetUrlPatterns: [
        '*://*/*.pdf',
        '*://*/*.pdf?*',
        '*://*/*.pdf#*',
        '*://*/*.PDF',
        '*://*/*.PDF?*',
        '*://*/*.PDF#*',
      ],
    });
    void ensureWindowMenus(true);
  });
}

// v1.8.0 adds the free Microsoft translator as the new default. Existing
// installs keep their providers array from the old version, which has no
// Microsoft entry, and a settings.providerId of "google-free" (the old
// default). Add the built-in entry and switch the old default once; a
// user-chosen provider is never overridden again afterwards.
async function migrateDefaultProvider() {
  try {
    const stored = await chrome.storage.local.get(['settings', 'providers']);
    const patch = {};
    if (Array.isArray(stored.providers)) {
      const providers = ensureBuiltInProviders(stored.providers);
      if (providers.length !== stored.providers.length) patch.providers = providers;
    }
    if (stored.settings && typeof stored.settings === 'object' && !stored.settings.microsoftDefaultApplied) {
      const settings = { ...stored.settings, microsoftDefaultApplied: true };
      if (!settings.providerId || settings.providerId === 'google-free') {
        settings.providerId = 'microsoft-free';
      }
      patch.settings = settings;
    }
    if (Object.keys(patch).length) await chrome.storage.local.set(patch);
  } catch {
    // Best effort only; default loading in the UI/background also injects the
    // built-in Microsoft provider.
  }
}

chrome.runtime.onInstalled.addListener(() => {
  setupMenus();
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  void refreshLastKnownWindowId();
  void migrateDefaultProvider();
});

chrome.runtime.onStartup.addListener(() => {
  setupMenus();
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  void refreshLastKnownWindowId();
  void migrateDefaultProvider();
});

async function publishPendingSelection(tab, text) {
  const pending = {
    id: (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`),
    text,
    tabId: Number.isInteger(tab?.id) && tab.id >= 0 ? tab.id : null,
    windowId: Number.isInteger(tab?.windowId) && tab.windowId >= 0 ? tab.windowId : null,
    ts: Date.now(),
  };
  await chrome.storage.session.set({ pendingSelection: pending });
  // If the side panel is closed and the browser cannot open it for a PDF tab,
  // this badge reminds the user to click the toolbar button; the pending
  // selection is still kept and will be translated as soon as the panel opens.
  try {
    await chrome.action.setBadgeBackgroundColor({ color: '#0d9482' });
    await chrome.action.setBadgeText({ text: '译' });
  } catch {
    // Badge API is optional; ignore.
  }
}

async function openSidePanelFromMenuFallback() {
  try {
    const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (activeTab && Number.isInteger(activeTab.windowId) && activeTab.windowId >= 0) {
      await chrome.sidePanel.open({ windowId: activeTab.windowId });
      return;
    }
  } catch (error) {
    console.warn('sidePanel.open fallback failed', error);
  }
  try {
    const window = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    if (window && Number.isInteger(window.id) && window.id >= 0) {
      await chrome.sidePanel.open({ windowId: window.id });
    }
  } catch (error) {
    console.warn('sidePanel.open lastFocused fallback failed', error);
  }
}

function openSidePanelFromMenu(tab, menuWindowId = null) {
  const tabWindowId =
    Number.isInteger(tab?.windowId) && tab.windowId >= 0 ? tab.windowId : null;
  if (tabWindowId != null) rememberWindowId(tabWindowId);
  const explicitWindowId =
    Number.isInteger(menuWindowId) && menuWindowId >= 0 ? menuWindowId : null;
  if (explicitWindowId != null) rememberWindowId(explicitWindowId);
  // The menu item id carries the window id (see refreshWindowMenus), so this
  // works synchronously even when Edge reports a virtual PDF-viewer tab and
  // even after the service worker was restarted. The old async fallback lost
  // the click's user gesture and the side panel never appeared.
  const windowId = explicitWindowId ?? tabWindowId ?? windowIdForMenus();
  if (windowId != null) {
    // Must be called directly inside the user gesture.
    chrome.sidePanel.open({ windowId }).catch((error) => {
      console.warn('sidePanel.open failed; retrying with the active window', error);
      void openSidePanelFromMenuFallback();
    });
    // Keep the cache fresh for the next click without delaying this one.
    void refreshLastKnownWindowId();
    return;
  }
  void openSidePanelFromMenuFallback();
}

function handleMenuClick(info, tab) {
  if (!info || !info.menuItemId) return;
  const rawMenuId = String(info.menuItemId);
  // Menu ids for the side-panel items end with ":<windowId>" (see
  // refreshWindowMenus). Simulated/older payloads may use the bare base id.
  const match = /:(\d+)$/.exec(rawMenuId);
  const encodedWindowId = match && Number.isInteger(Number(match[1])) && Number(match[1]) >= 0
    ? Number(match[1])
    : null;
  const baseMenuId = rawMenuId.split(':')[0];
  if (encodedWindowId != null) rememberWindowId(encodedWindowId);

  if (baseMenuId === MENU_SELECTION) {
    const text = String(info.selectionText || '').trim();
    if (!text) return;
    // PDF viewer selections on Edge can arrive with tab.id = -1 and no URL.
    // Read info.selectionText and open the panel with the window id carried by
    // the menu item id.
    openSidePanelFromMenu(tab, encodedWindowId);
    publishPendingSelection(tab, text).catch((error) => {
      console.warn('publishPendingSelection failed', error);
    });
  } else if (baseMenuId === MENU_OPEN) {
    openSidePanelFromMenu(tab, encodedWindowId);
  } else if (baseMenuId === MENU_OPEN_PDF_LINK) {
    openPdfReaderTab(info.linkUrl, tab);
  } else if (baseMenuId === MENU_OPEN_PDF) {
    handleOpenPdfMenuItem(info, tab, encodedWindowId);
  }
}

function stripUrlHash(rawUrl) {
  const text = String(rawUrl || '').trim();
  const index = text.indexOf('#');
  return index >= 0 ? text.slice(0, index) : text;
}

function pdfReaderUrlFor(fileUrl) {
  const url = stripUrlHash(fileUrl);
  const base = chrome.runtime.getURL('pdfjs/web/viewer.html');
  let protocol = '';
  try {
    protocol = new URL(url).protocol;
  } catch {
    protocol = '';
  }
  // Extension pages cannot fetch file:// URLs through fetch(); the bundled
  // viewer reads them with XMLHttpRequest instead (the user must enable
  // "Allow access to file URLs" for this extension) via the tsbOpen parameter.
  return protocol === 'file:'
    ? `${base}?tsbOpen=${encodeURIComponent(url)}`
    : `${base}?file=${encodeURIComponent(url)}`;
}

// Right-clicking a .pdf link opens it in the extension's own PDF.js reader
// (same window, so the side panel stays open next to it).
function openPdfReaderTab(linkUrl, tab) {
  const url = String(linkUrl || '').trim();
  if (!/^https?:\/\//i.test(url)) return;
  const windowId = Number.isInteger(tab?.windowId) && tab.windowId >= 0 ? tab.windowId : undefined;
  chrome.tabs
    .create({ ...(windowId != null ? { windowId } : {}), url: pdfReaderUrlFor(url), active: true })
    .catch((error) => console.warn('open PDF reader tab failed', error));
}

// v1.9.1: the "用「译侧栏」打开" context-menu item. It works from Edge's
// built-in PDF reader (local file:// or remote; the click payload only carries
// the internal viewer URL and tab.id may be -1), from PDFs opened directly, and
// from pages that embed a PDF in an iframe (datasheet sites).
async function resolvePdfTargetFromContext(info, tab) {
  const direct = [info?.linkUrl, info?.frameUrl, info?.pageUrl, tab?.url];
  for (const candidate of direct) {
    const value = stripUrlHash(candidate);
    if (isPdfDocumentUrl(value)) return value;
  }
  // Edge's built-in PDF viewer reports its internal viewer page as the menu's
  // pageUrl and a virtual tab in the click payload. The real active tab still
  // knows the PDF's own URL.
  try {
    const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const activeUrl = stripUrlHash(active?.url);
    if (isPdfDocumentUrl(activeUrl)) return activeUrl;
  } catch {
    // ignore
  }
  // Pages that embed a PDF in an iframe (the datasheet site uses the browser's
  // built-in viewer inside the frame): ask the top-frame content script for
  // iframe/embed/object/.pdf-link candidates.
  const tabId = Number.isInteger(tab?.id) && tab.id >= 0 ? tab.id : null;
  if (tabId != null) {
    try {
      const response = await chrome.tabs.sendMessage(tabId, { type: 'TSB_FIND_PDF_URLS' });
      const urls = Array.isArray(response?.urls) ? response.urls : [];
      const found = urls.find((url) => isPdfDocumentUrl(stripUrlHash(url)));
      if (found) return stripUrlHash(found);
    } catch {
      // Content script not available (e.g. page loaded before an update).
    }
    // Fallback scanner for tabs whose content script predates the message
    // handler: inject a tiny scan into the top frame.
    try {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId },
        func: () => {
          const urls = [];
          const push = (value) => {
            if (!value) return;
            try {
              const url = new URL(String(value), location.href);
              if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
              if (!/\.pdf$/i.test(url.pathname)) return;
              url.hash = '';
              if (!urls.includes(url.href)) urls.push(url.href);
            } catch {
              // ignore
            }
          };
          for (const el of document.querySelectorAll('iframe[src], embed[src], object[data], a[href]')) {
            push(el.getAttribute('src') || el.getAttribute('data') || el.getAttribute('href'));
          }
          return urls;
        },
      });
      const urls = Array.isArray(result?.result) ? result.result : [];
      const found = urls.find((url) => isPdfDocumentUrl(stripUrlHash(url)));
      if (found) return stripUrlHash(found);
    } catch {
      // No access to this page (protected page etc.)
    }
  }
  return null;
}

function handleOpenPdfMenuItem(info, tab, menuWindowId = null) {
  const tabWindowId = Number.isInteger(tab?.windowId) && tab.windowId >= 0 ? tab.windowId : null;
  if (tabWindowId != null) rememberWindowId(tabWindowId);
  const explicitWindowId =
    Number.isInteger(menuWindowId) && menuWindowId >= 0 ? menuWindowId : null;
  if (explicitWindowId != null) rememberWindowId(explicitWindowId);
  const windowId = explicitWindowId ?? tabWindowId ?? windowIdForMenus();
  // Open the side panel inside the user gesture; the PDF tab needs an async
  // lookup, so the panel must not wait for it.
  openSidePanelFromMenu(tab, explicitWindowId);
  void (async () => {
    const target = await resolvePdfTargetFromContext(info, tab);
    if (!target) {
      // Best-effort feedback: the side panel shows this on its PDF tab.
      chrome.storage.session
        .set({
          pdfMenuNotice: {
            id: `notice_${Date.now()}`,
            ts: Date.now(),
            text: '没有在当前页面找到 PDF 链接。如果 PDF 是其它内嵌方式，请把 PDF 网址粘贴到侧栏「PDF 阅读」页的输入框，或用「打开本地 PDF」选择文件。',
          },
        })
        .catch(() => {});
      return;
    }
    chrome.tabs
      .create({
        ...(windowId != null ? { windowId } : {}),
        // tsbMenu=1 lets the viewer page remind the user if the panel did not
        // appear (e.g. the very first click after a cold service-worker start).
        url: `${pdfReaderUrlFor(target)}&tsbMenu=1`,
        active: true,
      })
      .catch((error) => console.warn('open PDF reader tab failed', error));
  })();
}

chrome.contextMenus.onClicked.addListener(handleMenuClick);
// Exposed for the automated end-to-end harness (which simulates Edge PDF
// context-menu payloads with tab.id = -1). Not used by the extension UI.
globalThis.__tsbContextMenuClick = handleMenuClick;
// Test hook: lets the E2E harness verify the cached window id used for the
// synchronous sidePanel.open() call from the PDF context-menu item.
globalThis.__tsbGetLastKnownWindowId = () => lastKnownWindowId;

// ---------------------------------------------------------------------------
// Network helpers
// ---------------------------------------------------------------------------

async function request(provider, url, options = {}, timeoutMs = 45000) {
  try {
    return await fetch(url, {
      ...options,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const message = String(error?.message || error || '');
    const timedOut =
      error?.name === 'TimeoutError' ||
      error?.name === 'AbortError' ||
      /timed out|timeout|超时/i.test(message);
    if (timedOut) {
      throw new Error(
        `连接「${provider.name || provider.type}」超时（${Math.round(timeoutMs / 1000)} 秒）。请检查网络或代理后重试。`,
      );
    }
    throw new Error(
      `无法连接「${provider.name || provider.type}」：${message || '网络错误'}。请检查网络/代理，或换一个在当前网络可访问的服务。`,
    );
  }
}

async function httpError(provider, response) {
  let raw = '';
  try {
    raw = await response.text();
  } catch {
    // ignore
  }
  let detail = '';
  try {
    const data = JSON.parse(raw);
    detail =
      data?.error?.message ||
      data?.message ||
      data?.error_msg ||
      data?.msg ||
      (typeof data?.error === 'string' ? data.error : '') ||
      data?.error_code ||
      data?.errorCode ||
      '';
  } catch {
    detail = raw.replace(/\s+/g, ' ').slice(0, 180);
  }
  const hints = {
    400: '请求参数有误',
    401: '认证失败，请检查 API Key / 密钥',
    402: '账户余额不足，请检查该服务的余额或套餐',
    403: '没有权限或访问被拒绝（可能是地区限制、IP 限制或密钥权限不足）',
    404: '接口地址不存在，请检查 Endpoint',
    429: '请求太频繁或额度已用完，请稍后再试',
    456: '服务额度已用完',
    500: '翻译服务内部错误',
    502: '翻译服务网关错误',
    503: '翻译服务暂时不可用',
  };
  const hint = hints[response.status] || '请求失败';
  const suffix = detail ? `：${String(detail).slice(0, 220)}` : '';
  throw new Error(`服务「${provider.name || provider.type}」${hint}（HTTP ${response.status}）${suffix}`);
}

function ensureResult(provider, result) {
  if (typeof result !== 'string' || !result.trim()) {
    throw new Error(`「${provider.name || provider.type}」返回了空译文，请检查服务配置或稍后重试。`);
  }
  return result;
}

async function readJson(provider, response) {
  try {
    return await response.json();
  } catch {
    throw new Error(`「${provider.name || provider.type}」返回了无法解析的内容，请检查接口地址或稍后重试。`);
  }
}

// ---------------------------------------------------------------------------
// Provider implementations
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Free Microsoft translator (Edge / Bing built-in endpoint)
// The old token endpoint (edge.microsoft.com/translate/auth) was retired in
// 2026; the replacement "translatetext" endpoint needs no key and accepts a
// bare JSON string array of texts. It has no markup mode and runs an HTML tag
// aligner on the input, so "<", ">" and "&" are escaped before sending and
// HTML entities are decoded once on the way back.
// ---------------------------------------------------------------------------

const MICROSOFT_TRANSLATE_URL = 'https://edge.microsoft.com/translate/translatetext';

function escapeMicrosoftText(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function decodeMicrosoftEntities(value) {
  return String(value ?? '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

async function translateMicrosoftTexts(provider, texts, source, target) {
  const items = (Array.isArray(texts) ? texts : [texts]).map((text) => String(text ?? ''));
  if (!items.length) return [];
  const from = microsoftLang(source);
  const to = microsoftLang(target) || 'zh-Hans';
  const url = `${MICROSOFT_TRANSLATE_URL}?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&isEnterpriseClient=false`;
  const payload = items.map(escapeMicrosoftText);
  let response;
  try {
    response = await request(
      provider,
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      60000,
    );
  } catch (error) {
    const message = String(error?.message || error || '请求失败');
    throw new Error(`${message}（请求地址：${MICROSOFT_TRANSLATE_URL}；目标语言：${to}）`);
  }
  if (!response.ok) await httpError(provider, response);
  const data = await readJson(provider, response);
  if (!Array.isArray(data)) {
    throw new Error('微软翻译返回了无法解析的内容，请稍后重试。');
  }
  if (data.length !== items.length) {
    throw new Error(
      `微软翻译返回的译文数量与请求不一致（请求 ${items.length} 段，返回 ${data.length} 段）。`,
    );
  }
  return data.map((item, index) => {
    const raw = item?.translations?.[0]?.text;
    if (typeof raw !== 'string') {
      throw new Error(`微软翻译返回异常：第 ${index + 1} 段缺少译文。`);
    }
    return decodeMicrosoftEntities(raw).trim();
  });
}

async function translateMicrosoft(provider, text, source, target) {
  const [result] = await translateMicrosoftTexts(provider, [text], source, target);
  return ensureResult(provider, result);
}

async function translateMicrosoftBatch(provider, texts, source, target) {
  return translateMicrosoftTexts(provider, texts, source, target);
}

async function translateGoogle(provider, text, source, target) {
  const params = new URLSearchParams({
    client: 'gtx',
    sl: source || 'auto',
    tl: target,
    dt: 't',
  });
  const response = await request(
    provider,
    `https://translate.googleapis.com/translate_a/single?${params.toString()}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: new URLSearchParams({ q: text }).toString(),
    },
    30000,
  );
  if (!response.ok) {
    if (response.status === 429) {
      throw new Error(
        'Google 免费接口返回 429（被限流）。请稍后再试，或在设置页的「翻译服务」里换用其他服务（例如百度、DeepL 或自建接口）。',
      );
    }
    await httpError(provider, response);
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error('Google 免费接口返回了无法解析的内容（可能被限流或需要可访问 Google 的网络）。');
  }
  const segments = Array.isArray(data?.[0]) ? data[0] : [];
  const translated = segments
    .map((segment) => (Array.isArray(segment) && typeof segment[0] === 'string' ? segment[0] : ''))
    .join('');
  return ensureResult(provider, translated);
}

async function translateDeepL(provider, text, source, target) {
  const config = provider.config || {};
  const apiKey = String(config.apiKey || '').trim();
  const endpoint =
    config.plan === 'pro'
      ? 'https://api.deepl.com/v2/translate'
      : 'https://api-free.deepl.com/v2/translate';
  const payload = { text: [text], target_lang: deepLTarget(target) };
  if (source && source !== 'auto') payload.source_lang = deepLSource(source);

  const response = await request(
    provider,
    endpoint,
    {
      method: 'POST',
      headers: {
        Authorization: `DeepL-Auth-Key ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    },
    45000,
  );
  if (!response.ok) await httpError(provider, response);
  const data = await readJson(provider, response);
  const translated = data?.translations?.[0]?.text;
  return ensureResult(provider, translated);
}

async function translateDeepLBatch(provider, texts, source, target) {
  const items = texts.map((item) => String(item ?? ''));
  if (!items.length) return [];
  const config = provider.config || {};
  const apiKey = String(config.apiKey || '').trim();
  const endpoint =
    config.plan === 'pro'
      ? 'https://api.deepl.com/v2/translate'
      : 'https://api-free.deepl.com/v2/translate';
  const payload = { text: items, target_lang: deepLTarget(target) };
  if (source && source !== 'auto') payload.source_lang = deepLSource(source);
  const response = await request(
    provider,
    endpoint,
    {
      method: 'POST',
      headers: {
        Authorization: `DeepL-Auth-Key ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    },
    90000,
  );
  if (!response.ok) await httpError(provider, response);
  const data = await readJson(provider, response);
  const translations = Array.isArray(data?.translations)
    ? data.translations.map((item) => item?.text).filter((item) => typeof item === 'string')
    : [];
  if (translations.length !== items.length) {
    const results = [];
    for (const item of items) {
      results.push(await translateDeepL(provider, item, source, target));
    }
    return results;
  }
  return translations;
}

async function translateBaidu(provider, text, source, target) {
  const config = provider.config || {};
  const appid = String(config.appid || '').trim();
  const secret = String(config.secret || '').trim();
  const salt = `${Date.now()}${Math.floor(100 + Math.random() * 900)}`;
  const sign = md5(`${appid}${text}${salt}${secret}`);
  const body = new URLSearchParams({
    q: text,
    from: baiduLang(source),
    to: baiduLang(target),
    appid,
    salt,
    sign,
  });

  const response = await request(
    provider,
    'https://fanyi-api.baidu.com/api/trans/vip/translate',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: body.toString(),
    },
    30000,
  );
  if (!response.ok) await httpError(provider, response);
  const data = await readJson(provider, response);
  if (data?.error_code && String(data.error_code) !== '52000') {
    const messages = {
      '52001': '请求超时，请重试',
      '52002': '系统错误，请重试',
      '52003': '未授权用户：请检查 AppID 是否正确，以及是否已开通通用文本翻译服务',
      '54000': '必填参数为空',
      '54001': '签名错误：请检查密钥是否正确',
      '54003': '访问频率受限，请稍后再试',
      '54004': '账户余额不足',
      '54005': '长文本请求过于频繁，请稍后再试',
      '58000': '客户端 IP 非法',
      '58001': '不支持的语言方向',
      '58002': '服务已关闭',
      '90107': '认证未通过或未生效',
    };
    throw new Error(
      `百度翻译返回错误（${data.error_code}）：${messages[String(data.error_code)] || data.error_msg || '未知错误'}`,
    );
  }
  const parts = Array.isArray(data?.trans_result) ? data.trans_result.map((item) => item?.dst || '') : [];
  return ensureResult(provider, parts.join('\n'));
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function translateYoudao(provider, text, source, target) {
  const config = provider.config || {};
  const appKey = String(config.appKey || '').trim();
  const appSecret = String(config.appSecret || '').trim();
  const salt =
    globalThis.crypto?.randomUUID?.().replace(/-/g, '') ||
    `${Date.now()}${Math.random().toString(36).slice(2)}`;
  const curtime = Math.floor(Date.now() / 1000);
  const input =
    text.length <= 20 ? text : `${text.slice(0, 10)}${text.length}${text.slice(-10)}`;
  const sign = await sha256Hex(`${appKey}${input}${salt}${curtime}${appSecret}`);
  const body = new URLSearchParams({
    q: text,
    from: youdaoLang(source),
    to: youdaoLang(target),
    appKey,
    salt,
    sign,
    signType: 'v3',
    curtime: String(curtime),
  });

  const response = await request(
    provider,
    'https://openapi.youdao.com/api',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: body.toString(),
    },
    30000,
  );
  if (!response.ok) await httpError(provider, response);
  const data = await readJson(provider, response);
  const code = String(data?.errorCode ?? '0');
  if (code !== '0') {
    const messages = {
      '101': '缺少必填参数',
      '102': '不支持的语言类型',
      '103': '翻译文本过长',
      '108': '应用 ID 无效',
      '110': '无相关服务的有效实例',
      '111': '开发者账号无效',
      '112': '请求服务无效',
      '113': '翻译文本不能为空',
      '202': '签名校验失败，请检查 App Secret',
      '203': '访问 IP 不在可访问 IP 列表',
      '301': '辞典查询失败',
      '302': '翻译查询失败',
      '303': '服务端异常',
      '401': '账户已经欠费',
      '411': '访问频率受限',
      '412': '长请求过于频繁',
    };
    throw new Error(`有道智云返回错误（${code}）：${messages[code] || '未知错误'}`);
  }
  const parts = Array.isArray(data?.translation) ? data.translation : [];
  return ensureResult(provider, parts.join('\n'));
}

async function translateLibre(provider, text, source, target) {
  const config = provider.config || {};
  const endpoint = String(config.endpoint || '').trim();
  const payload = {
    q: text,
    source: libreLang(source),
    target: libreLang(target),
    format: 'text',
  };
  if (String(config.apiKey || '').trim()) payload.api_key = String(config.apiKey).trim();
  const response = await request(
    provider,
    endpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    60000,
  );
  if (!response.ok) await httpError(provider, response);
  const data = await readJson(provider, response);
  if (data?.error) throw new Error(`LibreTranslate 返回错误：${String(data.error).slice(0, 200)}`);
  return ensureResult(provider, data?.translatedText);
}

async function translateMyMemory(provider, text, source, target) {
  if (!source || source === 'auto') {
    throw new Error(
      'MyMemory 不支持自动检测源语言。请在侧栏的文本翻译页把「源语言」设为具体语言（例如 English）后再试，或换用其他服务。',
    );
  }
  const url = new URL('https://api.mymemory.translated.net/get');
  url.searchParams.set('q', text);
  url.searchParams.set('langpair', `${source}|${target}`);
  const email = String(provider.config?.email || '').trim();
  if (email) url.searchParams.set('de', email);

  const response = await request(provider, url.toString(), { method: 'GET' }, 30000);
  if (!response.ok) await httpError(provider, response);
  const data = await readJson(provider, response);
  const translated = data?.responseData?.translatedText;
  if (data?.quotaFinished) {
    throw new Error('MyMemory 今日免费额度已用完，请明天再试或换用其他服务。');
  }
  if (typeof translated === 'string' && /MYMEMORY WARNING/i.test(translated)) {
    throw new Error('MyMemory 返回配额提示：今日免费额度可能已用完，请稍后再试或换用其他服务。');
  }
  if (data?.responseStatus && Number(data.responseStatus) !== 200) {
    throw new Error(`MyMemory 返回错误：${translated || `状态 ${data.responseStatus}`}`);
  }
  return ensureResult(provider, translated);
}

// API keys and URLs copied from web pages sometimes carry zero-width
// characters (BOM/ZWSP) that are invisible in the form but make the request
// fail with 401 or "Failed to fetch". Strip them before building requests.
function cleanCredentialText(value) {
  return String(value ?? '').replace(/[\u200B-\u200D\uFEFF\u2060]/g, '').trim();
}

function normalizeChatEndpoint(baseUrl) {
  let url = cleanCredentialText(baseUrl).replace(/\/+$/, '');
  if (url && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `https://${url}`;
  if (/\/chat\/completions$/i.test(url)) return url;
  try {
    const parsed = new URL(url);
    if (parsed.pathname === '/' || parsed.pathname === '') {
      return `${url}/v1/chat/completions`;
    }
  } catch {
    // fall through
  }
  return `${url}/chat/completions`;
}

async function translateOpenAI(provider, text, source, target) {
  const config = provider.config || {};
  const endpoint = normalizeChatEndpoint(config.baseUrl);
  const apiKey = cleanCredentialText(config.apiKey);
  const model = cleanCredentialText(config.model);
  const languageName = LANGUAGE_NAMES[target] || target;
  const systemPrompt =
    cleanCredentialText(config.systemPrompt) ||
    `你是一名专业翻译。请把用户发来的文本翻译成${languageName}。只输出译文，不要解释、不要加引号或 Markdown。保留原文的换行、数字、专有名词和代码片段；如果原文已经是目标语言，请原样返回。`;
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  let response;
  try {
    response = await request(
      provider,
      endpoint,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: text },
          ],
          stream: false,
        }),
      },
      120000,
    );
  } catch (error) {
    const message = String(error?.message || error || '请求失败');
    throw new Error(`${message}（请求地址：${endpoint}；模型：${model || '未填写'}）`);
  }
  if (!response.ok) await httpError(provider, response);
  const data = await readJson(provider, response);
  let content = data?.choices?.[0]?.message?.content;
  if (Array.isArray(content)) {
    content = content.map((part) => (typeof part === 'string' ? part : part?.text || '')).join('');
  }
  if (typeof content !== 'string') {
    const apiMessage = data?.error?.message || data?.message;
    throw new Error(`OpenAI 兼容接口返回异常${apiMessage ? `：${String(apiMessage).slice(0, 200)}` : '：响应中没有 choices[0].message.content'}`);
  }
  // Reasoning models sometimes wrap the final answer in fenced code blocks; leave text otherwise untouched.
  const trimmed = content.trim();
  return ensureResult(provider, trimmed);
}

async function translateOpenAIBatch(provider, texts, source, target) {
  const items = texts.map((item) => String(item ?? ''));
  if (!items.length) return [];
  const config = provider.config || {};
  const endpoint = normalizeChatEndpoint(config.baseUrl);
  const apiKey = cleanCredentialText(config.apiKey);
  const model = cleanCredentialText(config.model);
  const languageName = LANGUAGE_NAMES[target] || target;
  const basePrompt =
    cleanCredentialText(config.systemPrompt) ||
    `你是一名专业翻译。请把用户发来的文本翻译成${languageName}。保留原文的换行、数字、专有名词和代码片段；如果原文已经是目标语言，请原样返回。`;
  const systemPrompt = `${basePrompt}

本次是批量翻译：用户会发送一个 JSON 字符串数组，每个元素是一个独立段落。请逐项翻译，只返回一个 JSON 字符串数组，长度和顺序与输入完全一致；不要使用 Markdown 代码块，不要解释，不要输出编号。每个元素单独翻译，不要把不同段落合并。`;
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  let response;
  try {
    response = await request(
      provider,
      endpoint,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: JSON.stringify(items) },
          ],
          stream: false,
        }),
      },
      180000,
    );
  } catch (error) {
    const message = String(error?.message || error || '请求失败');
    throw new Error(`${message}（请求地址：${endpoint}；模型：${model || '未填写'}）`);
  }
  if (!response.ok) await httpError(provider, response);
  const data = await readJson(provider, response);
  let content = data?.choices?.[0]?.message?.content;
  if (Array.isArray(content)) {
    content = content.map((part) => (typeof part === 'string' ? part : part?.text || '')).join('');
  }
  if (typeof content !== 'string') {
    const apiMessage = data?.error?.message || data?.message;
    throw new Error(`OpenAI 兼容接口返回异常${apiMessage ? `：${String(apiMessage).slice(0, 200)}` : '：响应中没有 choices[0].message.content'}`);
  }

  const parsed = parseJsonStringArray(content, items.length);
  if (parsed) return parsed;

  // Some compatible models ignore the JSON format. Fall back to the proven
  // single-text prompt rather than risking malformed text on the page.
  const results = [];
  for (const item of items) {
    results.push(await translateOpenAI(provider, item, source, target));
  }
  return results;
}

async function translateCustom(provider, text, source, target) {
  const config = provider.config || {};
  const endpoint = fillTemplate(String(config.endpoint || '').trim(), {
    text: encodeURIComponent(text),
    source: encodeURIComponent(source || 'auto'),
    target: encodeURIComponent(target),
  });
  const method = String(config.method || 'POST').toUpperCase() === 'GET' ? 'GET' : 'POST';
  const bodyType = String(config.bodyType || 'json') === 'form' ? 'form' : 'json';

  const headers = {};
  if (String(config.headers || '').trim()) {
    let parsed;
    try {
      parsed = JSON.parse(config.headers);
    } catch {
      throw new Error('自定义请求头不是合法 JSON，请填写形如 {"Authorization":"Bearer xxx"} 的内容。');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('自定义请求头必须是 JSON 对象。');
    }
    for (const [key, value] of Object.entries(parsed)) {
      headers[key] = fillTemplate(String(value), {
        text: String(text).replace(/[\r\n]+/g, ' '),
        source: source || 'auto',
        target,
      });
    }
  }

  let body;
  if (method !== 'GET') {
    const template =
      String(config.body ?? '').trim() ||
      '{"text":"{text}","source":"{source}","target":"{target}"}';
    if (bodyType === 'form') {
      body = fillTemplate(template, {
        text: encodeURIComponent(text),
        source: encodeURIComponent(source || 'auto'),
        target: encodeURIComponent(target),
      });
      if (!headers['Content-Type'] && !headers['content-type']) {
        headers['Content-Type'] = 'application/x-www-form-urlencoded;charset=UTF-8';
      }
    } else {
      body = fillTemplate(template, {
        text: escapeJsonString(text),
        source: escapeJsonString(source || 'auto'),
        target: escapeJsonString(target),
      });
      try {
        JSON.parse(body);
      } catch {
        throw new Error('自定义请求体不是合法 JSON。请检查模板：{text} 等占位符需要放在引号内，例如 {"text":"{text}"}。');
      }
      if (!headers['Content-Type'] && !headers['content-type']) {
        headers['Content-Type'] = 'application/json';
      }
    }
  }

  const response = await request(
    provider,
    endpoint,
    { method, headers, body: method === 'GET' ? undefined : body },
    60000,
  );
  if (!response.ok) await httpError(provider, response);
  const raw = await response.text();
  const responsePath = String(config.responsePath || '').trim();
  if (!responsePath) return ensureResult(provider, raw.trim());

  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('自定义接口返回的不是 JSON，无法按「响应路径」取值。若返回纯文本，请把响应路径留空。');
  }
  const value = getByPath(data, responsePath);
  if (value === undefined || value === null) {
    throw new Error(`自定义接口响应中找不到路径「${responsePath}」。`);
  }
  let out;
  if (typeof value === 'string') {
    out = value;
  } else if (typeof value === 'number') {
    out = String(value);
  } else if (Array.isArray(value)) {
    out = value
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') {
          return item.translatedText ?? item.translation ?? item.text ?? '';
        }
        return '';
      })
      .join('');
  } else {
    throw new Error(`响应路径「${responsePath}」取到的不是文本，请调整响应路径（例如 data.translations.0）。`);
  }
  return ensureResult(provider, out);
}

async function translateChunk(provider, text, source, target) {
  switch (provider?.type) {
    case 'microsoft':
      return translateMicrosoft(provider, text, source, target);
    case 'google':
      return translateGoogle(provider, text, source, target);
    case 'deepl':
      return translateDeepL(provider, text, source, target);
    case 'baidu':
      return translateBaidu(provider, text, source, target);
    case 'youdao':
      return translateYoudao(provider, text, source, target);
    case 'libre':
      return translateLibre(provider, text, source, target);
    case 'mymemory':
      return translateMyMemory(provider, text, source, target);
    case 'openai':
      return translateOpenAI(provider, text, source, target);
    case 'custom':
      return translateCustom(provider, text, source, target);
    default:
      throw new Error(`未知的翻译服务类型：${provider?.type || '空'}`);
  }
}

async function translateWithProvider(provider, text, source, target) {
  const readiness = providerReadiness(provider);
  if (!readiness.ready) {
    throw new Error(
      `翻译服务「${provider?.name || providerTypeLabel(provider?.type)}」尚未配置：缺少 ${readiness.missing.join('、')}。请到设置页的「翻译服务」填写。`,
    );
  }
  if (!target || target === 'auto') throw new Error('目标语言不能是“自动检测”。');
  const input = String(text ?? '');
  if (!input.trim()) return { text: '', providerName: provider?.name || '' };

  const chunks = buildTranslationChunks(input, maxChunkForProvider(provider.type));
  let output = '';
  for (const chunk of chunks) {
    if (!chunk.translate) {
      output += chunk.text;
      continue;
    }
    const translated = await translateChunk(provider, chunk.text, source || 'auto', target);
    output += String(translated).trim();
  }
  return { text: output, providerName: provider?.name || providerTypeLabel(provider?.type) };
}

async function runConcurrent(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const count = Math.max(1, Math.min(items.length, Number(limit) || 1));
  const runners = [];
  for (let index = 0; index < count; index += 1) {
    runners.push(
      (async () => {
        while (true) {
          const current = cursor;
          cursor += 1;
          if (current >= items.length) return;
          results[current] = await worker(items[current], current);
        }
      })(),
    );
  }
  await Promise.all(runners);
  return results;
}

async function translateBatchWithProvider(provider, texts, source, target) {
  const readiness = providerReadiness(provider);
  if (!readiness.ready) {
    throw new Error(
      `翻译服务「${provider?.name || providerTypeLabel(provider?.type)}」尚未配置：缺少 ${readiness.missing.join('、')}。请到设置页的「翻译服务」填写。`,
    );
  }
  if (!target || target === 'auto') throw new Error('目标语言不能是“自动检测”。');
  const items = Array.isArray(texts) ? texts.map((text) => String(text ?? '')) : [];
  if (!items.length) {
    return { translations: [], providerName: provider?.name || providerTypeLabel(provider?.type) };
  }
  let translations;
  if (provider.type === 'openai') {
    translations = await translateOpenAIBatch(provider, items, source || 'auto', target);
  } else if (provider.type === 'deepl') {
    translations = await translateDeepLBatch(provider, items, source || 'auto', target);
  } else if (provider.type === 'microsoft') {
    translations = await translateMicrosoftBatch(provider, items, source || 'auto', target);
  } else {
    translations = await runConcurrent(items, concurrencyForProvider(provider.type), (text) =>
      translateChunk(provider, text, source || 'auto', target),
    );
  }
  if (!Array.isArray(translations) || translations.length !== items.length) {
    throw new Error('翻译服务返回的批量译文数量与请求不一致，请稍后重试。');
  }
  return {
    translations: translations.map((text) => String(text ?? '')),
    providerName: provider?.name || providerTypeLabel(provider?.type),
  };
}

// ---------------------------------------------------------------------------
// OCR adapters (screenshot translation)
// ---------------------------------------------------------------------------

async function ocrWithOcrSpace(provider, imageDataUrl) {
  const config = provider.config || {};
  const apiKey = String(config.apiKey || '').trim();
  const form = new URLSearchParams({
    base64Image: imageDataUrl,
    OCREngine: String(config.engine || '2') === '3' ? '3' : '2',
    scale: 'true',
    detectOrientation: 'true',
    isOverlayRequired: 'false',
  });
  const response = await request(
    provider,
    'https://api.ocr.space/parse/image',
    {
      method: 'POST',
      headers: {
        apikey: apiKey,
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
      },
      body: form.toString(),
    },
    60000,
  );
  if (!response.ok) await httpError(provider, response);
  const data = await readJson(provider, response);
  const errorMessage = Array.isArray(data?.ErrorMessage)
    ? data.ErrorMessage.filter(Boolean).join('; ')
    : data?.ErrorMessage || data?.ErrorDetails || '';
  if (data?.IsErroredOnProcessing || (data?.OCRExitCode != null && Number(data.OCRExitCode) > 2)) {
    throw new Error(`OCR.space 识别失败${errorMessage ? `：${String(errorMessage).slice(0, 240)}` : ''}`);
  }
  const results = Array.isArray(data?.ParsedResults) ? data.ParsedResults : [];
  const text = results.map((item) => String(item?.ParsedText || '')).join('\n');
  if (!text.trim()) {
    const pageError = results.map((item) => item?.ErrorMessage || item?.ErrorDetails || '').filter(Boolean).join('; ');
    throw new Error(`OCR.space 没有识别到文字${pageError || errorMessage ? `：${String(pageError || errorMessage).slice(0, 240)}` : '。请框选包含清晰文字的区域后重试。'}`);
  }
  return text;
}

async function ocrWithOpenAIVision(provider, imageDataUrl) {
  const config = provider.config || {};
  const endpoint = normalizeChatEndpoint(config.baseUrl);
  const apiKey = cleanCredentialText(config.apiKey);
  const model = cleanCredentialText(config.model);
  const prompt =
    String(config.prompt || '').trim() ||
    '你是一个 OCR 引擎。请识别图片中的所有文字，按原始阅读顺序输出为纯文本。保留换行和段落；不要翻译，不要解释，不要添加 Markdown 代码块或额外的引号。';
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  let response;
  try {
    response = await request(
      provider,
      endpoint,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: imageDataUrl } },
              ],
            },
          ],
          stream: false,
        }),
      },
      120000,
    );
  } catch (error) {
    const message = String(error?.message || error || '请求失败');
    throw new Error(`${message}（请求地址：${endpoint}；模型：${model || '未填写'}）`);
  }
  if (!response.ok) await httpError(provider, response);
  const data = await readJson(provider, response);
  let content = data?.choices?.[0]?.message?.content;
  if (Array.isArray(content)) {
    content = content.map((part) => (typeof part === 'string' ? part : part?.text || '')).join('');
  }
  if (typeof content !== 'string') {
    const apiMessage = data?.error?.message || data?.message;
    throw new Error(
      `AI 视觉接口返回异常${apiMessage ? `：${String(apiMessage).slice(0, 200)}` : '：响应中没有 choices[0].message.content'}`,
    );
  }
  return content;
}

async function ocrWithWindowsHelper(provider, imageDataUrl) {
  const config = provider.config || {};
  const endpoint = String(config.endpoint || '').trim();
  const match = /^data:([^;]+);base64,(.*)$/s.exec(String(imageDataUrl || ''));
  if (!match) throw new Error('截图图片数据无效。');
  const payload = {
    image: match[2],
    mimeType: match[1],
    language: String(config.language || 'auto'),
  };

  let response;
  try {
    response = await request(
      provider,
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      60000,
    );
  } catch (error) {
    throw new Error(
      `无法连接 Windows OCR 助手（${endpoint}）。请先双击扩展文件夹里的 ocr-helper\\start-windows-ocr.cmd 启动它，并保持弹出的窗口打开，然后重试。`,
    );
  }
  if (!response.ok) await httpError(provider, response);
  const data = await readJson(provider, response);
  if (data?.ok === false || data?.error) {
    throw new Error(`Windows OCR 助手返回错误：${String(data.error || '未知错误').slice(0, 240)}`);
  }
  return String(data?.text || '');
}

function extractRapidOcrText(data) {
  if (!data) return '';
  if (typeof data === 'string') return data;
  if (typeof data.text === 'string') return data.text;
  if (Array.isArray(data.txts)) return data.txts.join('\n');
  if (Array.isArray(data.texts)) return data.texts.join('\n');

  let entries = [];
  if (Array.isArray(data)) {
    entries = data.map((value, index) => [String(index), value]);
  } else if (typeof data === 'object') {
    const keys = Object.keys(data).filter(
      (key) => data[key] && typeof data[key] === 'object',
    );
    if (keys.length && keys.every((key) => /^\d+$/.test(key))) {
      entries = keys
        .sort((a, b) => Number(a) - Number(b))
        .map((key) => [key, data[key]]);
    }
  }
  const texts = entries
    .map(([, value]) => {
      if (typeof value === 'string') return value;
      if (value && typeof value === 'object') {
        return value.rec_txt ?? value.text ?? value.txt ?? '';
      }
      return '';
    })
    .filter((value) => typeof value === 'string' && value.length);
  if (texts.length) return texts.join('\n');
  if (Array.isArray(data.results)) return extractRapidOcrText(data.results);
  return '';
}

async function ocrWithRapidOcrApi(provider, imageDataUrl) {
  const endpoint = String(provider.config?.endpoint || '').trim();
  const match = /^data:([^;]+);base64,(.*)$/s.exec(String(imageDataUrl || ''));
  if (!match) throw new Error('截图图片数据无效。');

  let response;
  try {
    response = await request(
      provider,
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: new URLSearchParams({ image_data: match[2] }).toString(),
      },
      60000,
    );
  } catch {
    throw new Error(
      `无法连接 RapidOCR 本地服务（${endpoint}）。请确认已安装并启动 rapidocr_api：首次使用先在命令行执行 pip install rapidocr_api，之后双击扩展文件夹里的 ocr-helper\\start-rapidocr-api.cmd 启动服务，并保持弹出的窗口打开，再重试。`,
    );
  }
  if (!response.ok) await httpError(provider, response);
  const data = await readJson(provider, response);
  return extractRapidOcrText(data);
}

async function performOcr(provider, imageDataUrl) {
  const readiness = ocrProviderReadiness(provider);
  if (!readiness.ready) {
    throw new Error(
      `OCR 服务「${provider?.name || ocrTypeLabel(provider?.type)}」尚未配置：缺少 ${readiness.missing.join('、')}。请到设置页的「翻译服务」→ OCR 识别服务区填写。`,
    );
  }
  if (!/^data:image\//i.test(String(imageDataUrl || ''))) {
    throw new Error('截图图片数据无效，请重新截取。');
  }

  let text;
  switch (provider?.type) {
    case 'ocrspace':
      text = await ocrWithOcrSpace(provider, imageDataUrl);
      break;
    case 'openaiVision':
      text = await ocrWithOpenAIVision(provider, imageDataUrl);
      break;
    case 'windows':
      text = await ocrWithWindowsHelper(provider, imageDataUrl);
      break;
    case 'rapidocr':
      text = await ocrWithRapidOcrApi(provider, imageDataUrl);
      break;
    default:
      throw new Error(`未知的 OCR 服务类型：${provider?.type || '空'}`);
  }

  const cleaned = normalizeOcrText(text);
  if (!cleaned) {
    throw new Error('没有识别到文字。请框选包含清晰文字的区域后重试，或换一个 OCR 服务。');
  }
  return { text: cleaned, providerName: provider?.name || ocrTypeLabel(provider?.type) };
}

// ---------------------------------------------------------------------------
// Message bridge
// ---------------------------------------------------------------------------

const panelPorts = new Set();

async function isSidePanelOpen() {
  if (panelPorts.size > 0) return true;
  try {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] });
    return contexts.some((context) => String(context.documentUrl || '').includes('/sidepanel.html'));
  } catch {
    return false;
  }
}

async function broadcastPanelState() {
  let open = false;
  try {
    open = await isSidePanelOpen();
  } catch {
    open = false;
  }
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (tab.id == null) continue;
      chrome.tabs
        .sendMessage(tab.id, { type: 'TSB_PANEL_STATE', panelOpen: open })
        .catch(() => {});
    }
  } catch {
    // No accessible tabs.
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'tsb-sidepanel') return;
  panelPorts.add(port);
  port.onDisconnect.addListener(() => {
    panelPorts.delete(port);
    void broadcastPanelState();
  });
  void broadcastPanelState();
});

async function translateSelectionText(text) {
  const stored = await chrome.storage.local.get(['settings', 'providers']);
  const settings = stored.settings || {};
  const providers = ensureBuiltInProviders(Array.isArray(stored.providers) ? stored.providers : []);
  let provider = providers.find(
    (item) =>
      item &&
      item.id === settings.providerId &&
      item.enabled !== false &&
      providerReadiness(item).ready,
  );
  if (!provider) {
    provider =
      providers.find(
        (item) => item && item.id === 'microsoft-free' && item.enabled !== false && providerReadiness(item).ready,
      ) ||
      providers.find((item) => item && item.enabled !== false && providerReadiness(item).ready);
  }
  if (!provider) {
    throw new Error('没有可用的翻译服务。请在设置页的「翻译服务」中配置并启用一个服务。');
  }
  const result = await translateWithProvider(
    provider,
    String(text || ''),
    settings.sourceLang || 'auto',
    settings.targetLang || 'zh-CN',
  );
  return {
    text: result.text,
    providerName: result.providerName,
    targetLang: settings.targetLang || 'zh-CN',
  };
}

async function readPageProviderAndSettings() {
  const stored = await chrome.storage.local.get(['settings', 'providers']);
  const settings = stored.settings || {};
  const providers = ensureBuiltInProviders(Array.isArray(stored.providers) ? stored.providers : []);
  let provider = providers.find(
    (item) =>
      item &&
      item.id === settings.providerId &&
      item.enabled !== false &&
      providerReadiness(item).ready,
  );
  if (!provider) {
    provider =
      providers.find(
        (item) => item && item.id === 'microsoft-free' && item.enabled !== false && providerReadiness(item).ready,
      ) ||
      providers.find((item) => item && item.enabled !== false && providerReadiness(item).ready);
  }
  return { settings, provider: provider || null };
}

async function getPageStatusFromTab(tabId) {
  if (!Number.isInteger(tabId) || tabId < 0) {
    return { ok: true, status: 'idle', done: 0, total: 0, insertedBlocks: 0 };
  }
  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: 'TSB_GET_PAGE_STATUS' });
    if (response?.ok) return response;
  } catch {
    // content.js is injected only after the first page translation.
  }
  return { ok: true, status: 'idle', done: 0, total: 0, insertedBlocks: 0 };
}

async function startPageTranslationInTab(tab, settings, provider) {
  if (!tab || !Number.isInteger(tab.id) || tab.id < 0) {
    throw new Error('找不到当前标签页。');
  }
  if (!/^(https?:|file:)/i.test(String(tab.url || ''))) {
    throw new Error('当前页面不支持网页翻译，请切换到普通网页（http/https）。');
  }
  const runId = `tsb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const batch = batchConfigForProvider(provider.type);
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
  const response = await chrome.tabs.sendMessage(tab.id, {
    type: 'TSB_TRANSLATE_PAGE',
    runId,
    source: settings.sourceLang || 'auto',
    target: settings.targetLang || 'zh-CN',
    mode: settings.pageMode === 'replace' ? 'replace' : 'bilingual',
    style: normalizePageStyle(settings.pageStyle),
    provider,
    concurrency: concurrencyForProvider(provider.type),
    batchSize: batch.maxItems,
    batchChars: batch.maxChars,
  });
  if (!response?.ok) throw new Error(response?.error || '页面脚本没有响应');
  return {
    runId,
    state: {
      status: 'collecting',
      done: 0,
      total: 0,
      insertedBlocks: 0,
      mode: settings.pageMode === 'replace' ? 'replace' : 'bilingual',
      target: settings.targetLang || 'zh-CN',
      message: '正在分析页面文本…',
    },
  };
}

async function restorePageInTab(tab) {
  if (tab && Number.isInteger(tab.id) && tab.id >= 0) {
    try {
      const response = await chrome.tabs.sendMessage(tab.id, { type: 'TSB_RESTORE_PAGE' });
      if (response?.ok) return response;
    } catch {
      // No translator is loaded on this page; nothing to restore.
    }
  }
  return { ok: true, status: 'restored', done: 0, total: 0, insertedBlocks: 0 };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') return undefined;
  if (message.type === 'TSB_PAGE_PROGRESS' && _sender?.tab?.id != null && _sender.tab.id >= 0) {
    chrome.tabs
      .sendMessage(_sender.tab.id, { type: 'TSB_PAGE_STATE', state: { ...message, ok: true } })
      .catch(() => {});
    return undefined;
  }
  if (message.type === 'TSB_GET_ACTIVE_PAGE_STATUS') {
    getPageStatusFromTab(_sender?.tab?.id)
      .then((state) => sendResponse({ ok: true, state }))
      .catch((error) => sendResponse({ ok: false, error: String(error?.message || error) }));
    return true;
  }
  if (message.type === 'TSB_OPEN_SIDE_PANEL') {
    const windowId = _sender?.tab?.windowId;
    const tabId = _sender?.tab?.id;
    const options =
      Number.isInteger(windowId) && windowId >= 0
        ? { windowId }
        : Number.isInteger(tabId) && tabId >= 0
          ? { tabId }
          : null;
    if (!options) {
      // Extension pages (such as the bundled PDF reader) have no sender.tab.
      // Prefer the synchronously cached window so the click gesture is kept;
      // otherwise fall back to the active-tab lookup.
      const cachedWindowId = windowIdForMenus();
      if (cachedWindowId != null) {
        chrome.sidePanel
          .open({ windowId: cachedWindowId })
          .then(() => sendResponse({ ok: true }))
          .catch(() => {
            chrome.tabs
              .query({ active: true, lastFocusedWindow: true })
              .then(([activeTab]) => {
                if (!Number.isInteger(activeTab?.windowId)) throw new Error('找不到当前浏览器窗口。');
                return chrome.sidePanel.open({ windowId: activeTab.windowId });
              })
              .then(() => sendResponse({ ok: true }))
              .catch((error) => sendResponse({ ok: false, error: String(error?.message || error) }));
          });
        return true;
      }
      chrome.tabs
        .query({ active: true, lastFocusedWindow: true })
        .then(([activeTab]) => {
          if (!Number.isInteger(activeTab?.windowId)) throw new Error('找不到当前浏览器窗口。');
          return chrome.sidePanel.open({ windowId: activeTab.windowId });
        })
        .then(() => sendResponse({ ok: true }))
        .catch((error) => sendResponse({ ok: false, error: String(error?.message || error) }));
      return true;
    }
    // Call immediately (before any await) so the click's user gesture is kept.
    chrome.sidePanel
      .open(options)
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: String(error?.message || error) }));
    return true;
  }
  if (message.type === 'TSB_CLOSE_SIDE_PANEL') {
    (async () => {
      // Ask the side panel document to close itself first.
      try {
        await chrome.runtime.sendMessage({ type: 'TSB_CLOSE_SIDE_PANEL_PAGE' });
      } catch {
        // No receiver is fine; fall through to the options fallback.
      }
      await new Promise((resolve) => setTimeout(resolve, 180));
      if (await isSidePanelOpen()) {
        // Fallback for browsers where window.close() is ignored for side
        // panel documents: disable the panel globally (closes it), then
        // re-enable it without opening so the next sidePanel.open() works.
        try {
          await chrome.sidePanel.setOptions({ enabled: false });
          await new Promise((resolve) => setTimeout(resolve, 60));
          await chrome.sidePanel.setOptions({ enabled: true, path: 'sidepanel.html' });
        } catch (error) {
          throw new Error(`无法关闭侧边栏：${error?.message || error}`);
        }
      }
      await broadcastPanelState();
      return { ok: true };
    })()
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse({ ok: false, error: String(error?.message || error) }));
    return true;
  }
  if (message.type === 'TSB_OPEN_OPTIONS') {
    chrome.runtime
      .openOptionsPage()
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: String(error?.message || error) }));
    return true;
  }
  if (message.type === 'TSB_TOGGLE_PAGE_TRANSLATION') {
    (async () => {
      const tab = _sender?.tab;
      if (!tab) throw new Error('找不到当前标签页。');
      if (message.action === 'restore') {
        return { state: await restorePageInTab(tab) };
      }
      if (message.action === 'toggle') {
        const state = await getPageStatusFromTab(tab.id);
        if (state.status === 'running' || state.status === 'collecting') {
          return { state };
        }
        if (Number(state.insertedBlocks) > 0) {
          return { state: await restorePageInTab(tab) };
        }
      } else if (message.action !== 'start') {
        throw new Error('未知的网页翻译操作。');
      }
      const { settings, provider } = await readPageProviderAndSettings();
      if (!provider) {
        throw new Error('没有可用的翻译服务，请先到设置页配置并启用一个 API 服务。');
      }
      return startPageTranslationInTab(tab, settings, provider);
    })()
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => sendResponse({ ok: false, error: String(error?.message || error) }));
    return true;
  }
  if (message.type === 'TSB_GET_SELECTION_CONTEXT') {
    isSidePanelOpen()
      .then((panelOpen) => sendResponse({ ok: true, panelOpen }))
      .catch(() => sendResponse({ ok: true, panelOpen: false }));
    return true;
  }
  if (message.type === 'TSB_TRANSLATE_SELECTION') {
    translateSelectionText(message.text)
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => sendResponse({ ok: false, error: String(error?.message || error || '翻译失败') }));
    return true;
  }
  if (message.type === 'TSB_SEND_SELECTION_TO_PANEL') {
    publishPendingSelection(_sender?.tab || null, String(message.text || '').trim())
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: String(error?.message || error) }));
    return true;
  }
  if (message.type === 'TSB_TRANSLATE') {
    translateWithProvider(message.provider, message.text, message.source, message.target)
      .then((result) => {
        sendResponse({ ok: true, text: result.text, providerName: result.providerName });
      })
      .catch((error) => {
        sendResponse({ ok: false, error: String(error?.message || error || '翻译失败') });
      });
    return true; // keep the message channel open for the async response
  }
  if (message.type === 'TSB_TRANSLATE_BATCH') {
    translateBatchWithProvider(message.provider, message.texts, message.source, message.target)
      .then((result) => {
        sendResponse({ ok: true, translations: result.translations, providerName: result.providerName });
      })
      .catch((error) => {
        sendResponse({ ok: false, error: String(error?.message || error || '翻译失败') });
      });
    return true;
  }
  if (message.type === 'TSB_OCR') {
    performOcr(message.provider, message.imageDataUrl)
      .then((result) => {
        sendResponse({ ok: true, text: result.text, providerName: result.providerName });
      })
      .catch((error) => {
        sendResponse({ ok: false, error: String(error?.message || error || 'OCR 识别失败') });
      });
    return true;
  }
  return undefined;
});
