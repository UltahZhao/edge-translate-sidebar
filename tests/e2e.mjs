// End-to-end smoke test for 译侧栏.
// Runs a local mock translation API + article page, launches an ISOLATED Edge profile
// with the unpacked extension, and drives the extension through the DevTools protocol.
//
// Run (needs to launch Edge outside the sandbox):
//   node tests/e2e.mjs

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { defaultProviders, defaultWebServices, defaultOcrProviders, md5 } from '../extension/lib.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(here, '..');
const extensionDir = path.join(projectDir, 'extension');
const docsDir = path.join(projectDir, 'docs');
const tmpRoot = path.join(projectDir, '.tmp');
const edgeExe = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let checks = 0;
function check(condition, message) {
  checks += 1;
  if (!condition) throw new Error(`CHECK FAILED: ${message}`);
}
function pass(message) {
  console.log(`  ✓ ${message}`);
}

// ---------------------------------------------------------------------------
// Local mock server
// ---------------------------------------------------------------------------

const ARTICLE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Translation Sidebar Test Article</title>
<style>
  body { font-family: "Segoe UI", sans-serif; max-width: 760px; margin: 36px auto; padding: 0 24px; line-height: 1.7; color: #1d2c29; }
  h1 { line-height: 1.25; } strong { color: #0a7668; }
  code { background: #eef3f1; padding: 2px 5px; }
  a { color: #0a7668; }
</style>
</head>
<body>
<article>
  <header>
    <h1>A Short Guide to Better Translation</h1>
    <p>Published by <a href="/about">Example Press</a> · 5 min read</p>
  </header>
  <p id="p1">Translation helps people understand ideas across languages. <strong>Good tools</strong> make reading the web easier.</p>
  <h2>Why bilingual reading works</h2>
  <p id="p2">When the translation appears right below the original paragraph, you can check meaning without leaving the page.</p>
  <ul>
    <li>Keep the original text visible.</li>
    <li>Preserve links and formatting.</li>
  </ul>
  <pre><code>const answer = 42; console.log("do not translate code");</code></pre>
  <p class="notranslate">Do not translate this line.</p>
  <p aria-hidden="true">Hidden label should not be translated.</p>
  <p>这是一段已经用中文写的文字，不应该再被翻译一次。</p>
  <footer><small>Copyright 2026 Example Press. All rights reserved.</small></footer>
</article>
</body>
</html>`;

const mockRequests = [];
const visionRequests = [];
const llmTextRequests = [];
const windowsOcrRequests = [];
let httpPort = 0;

function send(res, status, contentType, body) {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => resolve(raw));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/favicon.ico') {
    // Browsers request a favicon when a page reloads; answer with an empty
    // 204 so it does not show up as a 404 console error.
    res.writeHead(204, { 'Cache-Control': 'public, max-age=3600' });
    res.end();
    return;
  }
  if (url.pathname === '/article') {
    send(res, 200, 'text/html; charset=utf-8', ARTICLE_HTML);
    return;
  }
  if (url.pathname === '/sample-scan.pdf') {
    const pdf = fs.readFileSync(path.join(projectDir, 'tests', 'fixtures', 'sample-scan.pdf'));
    send(res, 200, 'application/pdf', pdf);
    return;
  }
  if (url.pathname === '/sample-text.pdf') {
    const pdf = fs.readFileSync(path.join(projectDir, 'tests', 'fixtures', 'sample-text.pdf'));
    send(res, 200, 'application/pdf', pdf);
    return;
  }
  if (url.pathname === '/broken.pdf') {
    // A 200 response with an invalid PDF body: the reader must surface an error.
    send(res, 200, 'application/pdf', 'this is not a real pdf file');
    return;
  }
  if (url.pathname === '/embedded-pdf') {
    // Mimics a datasheet page that shows its PDF inside a cross-origin-style
    // iframe (which lands in Edge's built-in PDF viewer and cannot host our
    // content script). The top frame is a normal page our scanner can read.
    send(
      res,
      200,
      'text/html; charset=utf-8',
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Embedded PDF Datasheet</title></head>' +
        '<body><h1>Embedded datasheet</h1>' +
        '<iframe id="embeddedPdf" src="/sample-text.pdf#page=1&amp;view=fitH" title="Datasheet PDF" style="width:640px;height:520px"></iframe>' +
        '</body></html>',
    );
    return;
  }
  if (url.pathname === '/translate') {
    if (req.method === 'GET') {
      const text = url.searchParams.get('text') || '';
      send(res, 200, 'application/json; charset=utf-8', JSON.stringify({ translatedText: `⟦中⟧ ${text}` }));
      return;
    }
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      try {
        const body = JSON.parse(raw);
        mockRequests.push({ kind: 'custom-json', body });
        send(
          res,
          200,
          'application/json; charset=utf-8',
          JSON.stringify({ translatedText: `⟦中⟧ ${body.text ?? ''}`, echoed: body }),
        );
      } catch (error) {
        send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: String(error) }));
      }
    });
    return;
  }
  if (url.pathname === '/mock-web') {
    const q = url.searchParams.get('q') || '';
    send(
      res,
      200,
      'text/html; charset=utf-8',
      `<!doctype html><meta charset="utf-8"><title>Mock web translator</title><h1>Mock web translator</h1><p id="q">${q}</p>`,
    );
    return;
  }
  if (url.pathname === '/v1/chat/completions' && req.method === 'POST') {
    try {
      const body = JSON.parse(await readRequestBody(req));
      let imageDataUrl = null;
      const textParts = [];
      for (const message of body.messages || []) {
        if (Array.isArray(message.content)) {
          for (const part of message.content) {
            if (part?.type === 'image_url') imageDataUrl = part.image_url?.url || null;
            if (part?.type === 'text') textParts.push(String(part.text || ''));
          }
        } else if (typeof message.content === 'string') {
          textParts.push(message.content);
        }
      }
      if (imageDataUrl) {
        visionRequests.push({ model: body.model, imageDataUrl, textParts });
        await sleep(80);
        send(
          res,
          200,
          'application/json; charset=utf-8',
          JSON.stringify({ choices: [{ message: { content: 'Recognized line one.\nRecognized line two.' } }] }),
        );
      } else {
        const messages = Array.isArray(body.messages) ? body.messages : [];
        const userMessage = [...messages].reverse().find((message) => message?.role === 'user');
        let userText = userMessage?.content ?? '';
        if (Array.isArray(userText)) {
          userText = userText.map((part) => (typeof part === 'string' ? part : part?.text || '')).join('');
        }
        userText = String(userText);
        let batch = null;
        try {
          const parsed = JSON.parse(userText);
          if (Array.isArray(parsed) && parsed.every((item) => typeof item === 'string')) batch = parsed;
        } catch {
          batch = null;
        }
        // Slow enough for the UI test to observe the "translating" ball state
        // (greyed ball with the check mark already shown).
        await sleep(320);
        const content = batch
          ? JSON.stringify(batch.map((item) => `⟦中⟧ ${item}`))
          : `⟦中⟧ ${userText}`;
        llmTextRequests.push({ model: body.model, batch, userText, content, messages });
        send(
          res,
          200,
          'application/json; charset=utf-8',
          JSON.stringify({ choices: [{ message: { content } }] }),
        );
      }
    } catch (error) {
      send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: String(error) }));
    }
    return;
  }
  if (url.pathname === '/mock-ocr' && req.method === 'POST') {
    try {
      const body = JSON.parse(await readRequestBody(req));
      windowsOcrRequests.push(body);
      await sleep(30);
      send(
        res,
        200,
        'application/json; charset=utf-8',
        JSON.stringify({ ok: true, text: 'Windows OCR 本 地 识 别 测 试', language: 'zh-Hans-CN' }),
      );
    } catch (error) {
      send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: String(error) }));
    }
    return;
  }
  send(res, 404, 'text/plain; charset=utf-8', 'not found');
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
httpPort = server.address().port;
const baseUrl = `http://127.0.0.1:${httpPort}`;

// ---------------------------------------------------------------------------
// Tiny CDP client
// ---------------------------------------------------------------------------

class CDP {
  constructor(wsUrl, label) {
    this.label = label;
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.exceptions = [];
    this.consoleErrors = [];
    this.opened = false;
    this.closed = false;

    this.ws.addEventListener('message', (event) => {
      let message;
      try {
        message = JSON.parse(typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString());
      } catch {
        return;
      }
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(`${pending.method}: ${JSON.stringify(message.error)}`));
        else pending.resolve(message.result);
        return;
      }
      if (message.method === 'Runtime.exceptionThrown') {
        const details = message.params?.exceptionDetails;
        this.exceptions.push(
          details?.exception?.description || details?.text || JSON.stringify(details).slice(0, 500),
        );
      }
      if (message.method === 'Runtime.consoleAPICalled' && message.params?.type === 'error') {
        this.consoleErrors.push(
          (message.params.args || [])
            .map((arg) => arg.value ?? arg.description ?? '')
            .join(' ')
            .slice(0, 1000),
        );
      }
      if (message.method === 'Log.entryAdded' && message.params?.entry?.level === 'error') {
        this.consoleErrors.push(String(message.params.entry.text || '').slice(0, 1000));
      }
    });

    this.ws.addEventListener('close', () => {
      this.closed = true;
      for (const pending of this.pending.values()) {
        pending.reject(new Error(`${pending.method}: websocket closed`));
      }
      this.pending.clear();
    });
  }

  async open() {
    if (this.ws.readyState === WebSocket.OPEN) {
      this.opened = true;
      return this;
    }
    await new Promise((resolve, reject) => {
      const onOpen = () => {
        this.ws.removeEventListener('error', onError);
        this.opened = true;
        resolve();
      };
      const onError = (event) => {
        this.ws.removeEventListener('open', onOpen);
        reject(new Error(`${this.label}: websocket error ${event?.message || ''}`));
      };
      this.ws.addEventListener('open', onOpen, { once: true });
      this.ws.addEventListener('error', onError, { once: true });
    });
    return this;
  }

  send(method, params = {}) {
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  async evaluate(expression, { awaitPromise = true } = {}) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      const details = result.exceptionDetails;
      throw new Error(
        `Runtime.evaluate exception: ${details.exception?.description || details.text || JSON.stringify(details)}`,
      );
    }
    return result.result?.value;
  }

  async waitFor(expression, { timeout = 15000, interval = 150, label = expression } = {}) {
    const start = Date.now();
    let last;
    while (Date.now() - start < timeout) {
      try {
        last = await this.evaluate(expression);
        if (last) return last;
      } catch (error) {
        last = error.message;
      }
      await sleep(interval);
    }
    throw new Error(`waitFor timed out (${timeout}ms): ${label}; last=${JSON.stringify(last)}`);
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

// ---------------------------------------------------------------------------
// Edge helpers
// ---------------------------------------------------------------------------

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}

const debugPort = await getFreePort();
fs.mkdirSync(tmpRoot, { recursive: true });
fs.mkdirSync(docsDir, { recursive: true });
const profileDir = fs.mkdtempSync(path.join(tmpRoot, 'e2e-profile-'));
const edgeLogPath = path.join(tmpRoot, `e2e-edge-${Date.now()}.log`);
const edgeLogFd = fs.openSync(edgeLogPath, 'a');

const edgeArgs = [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${profileDir}`,
  `--disable-extensions-except=${extensionDir}`,
  `--load-extension=${extensionDir}`,
  '--window-size=1280,960',
  '--force-device-scale-factor=1',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
  'about:blank',
];

console.log('Launching isolated headless Edge:', edgeExe);
const edge = spawn(edgeExe, edgeArgs, { stdio: ['ignore', 'ignore', edgeLogFd], windowsHide: true });
let edgeExit = null;
edge.on('exit', (code, signal) => {
  edgeExit = { code, signal };
});

const cdpConnections = [];
function track(cdp) {
  cdpConnections.push(cdp);
  return cdp;
}

async function listTargets() {
  const response = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
  return response.json();
}

async function newTabTarget() {
  const response = await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' });
  if (!response.ok) throw new Error(`/json/new failed: ${response.status}`);
  return response.json();
}

function edgeCdpTarget(target) {
  return target.webSocketDebuggerUrl || target.webSocketDebuggerUrl;
}

async function findExtensionWorker() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const targets = await listTargets();
    for (const target of targets.filter((item) => item.type === 'service_worker')) {
      let cdp;
      try {
        cdp = track(new CDP(target.webSocketDebuggerUrl, 'worker-probe'));
        await cdp.open();
        const manifest =
          'typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getManifest ? chrome.runtime.getManifest() : null';
        const info = await cdp.evaluate(
          `(() => { const m = ${manifest}; return m ? { name: m.name, id: chrome.runtime.id, version: m.version } : null; })()`,
        );
        if (info && String(info.name).includes('译侧栏')) {
          return { cdp, info };
        }
        cdp.close();
        cdpConnections.pop();
      } catch {
        if (cdp) cdp.close();
      }
    }
    await sleep(500);
  }
  throw new Error('extension service worker target was not found');
}

let exitCode = 0;
let stage = 'startup';
let panel = null;
let worker = null;
let article = null;
let extensionId = null;
let articleTabId = null;

try {
  // Wait for the DevTools endpoint.
  let ready = false;
  for (let i = 0; i < 80; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
      if (response.ok) {
        const version = await response.json();
        console.log('Browser:', version.Browser);
        ready = true;
        break;
      }
    } catch {
      // not up yet
    }
    await sleep(500);
  }
  if (!ready) throw new Error('DevTools endpoint did not become ready');

  stage = 'find service worker';
  const found = await findExtensionWorker();
  worker = found.cdp;
  extensionId = found.info.id;
  await worker.send('Runtime.enable');
  console.log('Extension:', found.info.name, found.info.version, extensionId);
  check(!!extensionId, 'extension id available');

  stage = 'sidePanel registration';
  const sidePanelInfo = await worker.evaluate(`(async () => {
    const behavior = await chrome.sidePanel.getPanelBehavior();
    let options = null;
    try { options = await chrome.sidePanel.getOptions({}); } catch (error) { options = { error: String(error) }; }
    return { behavior, options };
  })()`);
  console.log('  sidePanel:', JSON.stringify(sidePanelInfo));
  check(sidePanelInfo.behavior?.openPanelOnActionClick === true, 'toolbar click opens side panel');
  check(sidePanelInfo.options?.path === 'sidepanel.html', 'side panel path registered');

  // -------------------------------------------------------------------------
  // Configure storage for deterministic mock tests
  // -------------------------------------------------------------------------

  stage = 'configure storage';
  const mockProvider = {
    id: 'e2e-mock',
    type: 'custom',
    name: '自定义翻译（本地演示）',
    enabled: true,
    config: {
      endpoint: `${baseUrl}/translate`,
      method: 'POST',
      bodyType: 'json',
      headers: '',
      body: '{"text":"{text}","source":"{source}","target":"{target}"}',
      responsePath: 'translatedText',
    },
  };
  const providers = [mockProvider, ...defaultProviders()];
  const webServices = [
    ...defaultWebServices(),
    {
      id: 'web-mock',
      name: 'Mock 网页翻译',
      template: `${baseUrl}/mock-web?q={text}&sl={sl}&tl={tl}`,
    },
  ];
  const settings = {
    sourceLang: 'en',
    targetLang: 'zh-CN',
    providerId: 'e2e-mock',
    ocrProviderId: 'e2e-vision',
    pageMode: 'bilingual',
  };
  const mockOcrProvider = {
    id: 'e2e-vision',
    type: 'openaiVision',
    name: '本地模拟视觉 OCR',
    enabled: true,
    config: {
      baseUrl: `${baseUrl}/v1`,
      apiKey: 'test-key',
      model: 'mock-vision',
      prompt: '',
    },
  };
  const ocrProviders = [mockOcrProvider, ...defaultOcrProviders()];
  await worker.evaluate(`(async () => {
    await chrome.storage.local.set(${JSON.stringify({ settings, providers, webServices, ocrProviders })});
    return true;
  })()`);

  // -------------------------------------------------------------------------
  // Open the side panel UI (as a regular extension tab so CDP can inspect it)
  // -------------------------------------------------------------------------

  stage = 'open side panel UI';
  const panelTarget = await newTabTarget();
  panel = track(new CDP(edgeCdpTarget(panelTarget), 'sidepanel'));
  await panel.open();
  await panel.send('Page.enable');
  await panel.send('Runtime.enable');
  await panel.send('Log.enable');
  await panel.send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await panel.send('Page.navigate', { url: `chrome-extension://${extensionId}/sidepanel.html` });
  await panel.waitFor('document.readyState === "complete"', { label: 'side panel readyState complete' });
  await panel.waitFor('document.querySelectorAll("#textProvider option").length >= 2', {
    label: 'side panel initialized with providers',
    timeout: 20000,
  });
  await panel.waitFor('document.getElementById("textProvider").value === "e2e-mock"', {
    label: 'mock provider selected',
  });
  await panel.waitFor('document.querySelectorAll("#shotOcrProvider option").length >= 2', {
    label: 'OCR providers rendered',
  });
  await panel.waitFor('document.getElementById("shotOcrProvider").value === "e2e-vision"', {
    label: 'mock vision OCR provider selected',
  });
  await panel.waitFor('document.getElementById("pageTitle").textContent.length > 0', {
    label: 'page info populated',
  });
  const initialPanel = await panel.evaluate(`({
    title: document.title,
    tabs: [...document.querySelectorAll(".tab-btn")].map((b) => b.textContent),
    providerOptions: [...document.getElementById("textProvider").options].map((o) => o.textContent),
    ocrOptions: [...document.getElementById("shotOcrProvider").options].map((o) => o.textContent),
    webChips: [...document.querySelectorAll("#webQuickLinks .chip")].map((b) => b.textContent),
    heading: document.querySelector(".brand-text h1").textContent,
    removedServiceUi: !!document.querySelector('#tab-services, #panel-services, #providerList, #ocrProviderList, #webServiceList, #providerDialog, #ocrDialog, #webDialog'),
  })`);
  console.log('  panel:', JSON.stringify(initialPanel));
  check(initialPanel.heading === '译侧栏', 'brand heading rendered');
  check(initialPanel.providerOptions.length >= 2, 'ready providers are offered in the provider dropdown');
  check(initialPanel.providerOptions.includes('自定义翻译（本地演示）'), 'configured provider in dropdown');
  check(initialPanel.providerOptions.includes('微软翻译（免费）'), 'free Microsoft translator listed in the provider dropdown');
  check(initialPanel.webChips.includes('Mock 网页翻译'), 'web quick link rendered');
  check(
    JSON.stringify(initialPanel.tabs) === JSON.stringify(['文本翻译', '网页翻译', '截图翻译', 'PDF 阅读']),
    'v1.9.0: four tabs with PDF 阅读 replacing 翻译服务',
  );
  check(initialPanel.removedServiceUi === false, 'v1.9.0: service management UI is no longer rendered in the side panel');
  check(initialPanel.ocrOptions.length >= 2, 'ready OCR providers are offered in the OCR dropdown');
  check(initialPanel.ocrOptions.includes('本地模拟视觉 OCR'), 'configured OCR provider in dropdown');
  check(initialPanel.ocrOptions.includes('RapidOCR 本地服务（开源）'), 'RapidOCR provider listed in dropdown');

  // -------------------------------------------------------------------------
  // PDF tab smoke test (the old 翻译服务 tab moved to the settings page)
  // -------------------------------------------------------------------------

  stage = 'pdf tab UI';
  await panel.evaluate(`document.querySelector('.tab-btn[data-tab="pdf"]').click()`);
  await panel.waitFor('document.querySelector("#panel-pdf").classList.contains("active")');
  const pdfTabUi = await panel.evaluate(`({
    tabActive: document.querySelector('.tab-btn[data-tab="pdf"]').classList.contains('active'),
    text: document.getElementById('panel-pdf').innerText,
    buttons: [...document.querySelectorAll('#panel-pdf button')].map((b) => b.textContent.trim()),
    messageHidden: document.getElementById('pdfTabMessage').classList.contains('hidden'),
    urlInputType: document.getElementById('pdfUrlInput').type,
    oldServiceUi: !!document.querySelector('#panel-services, #providerDialog, #ocrDialog, #webDialog, #providerList, #ocrProviderList, #webServiceList'),
  })`);
  console.log('  pdf tab:', JSON.stringify({ ...pdfTabUi, text: pdfTabUi.text.slice(0, 200) }));
  check(pdfTabUi.tabActive, 'PDF tab activates');
  check(
    pdfTabUi.buttons.includes('打开本地 PDF') &&
      pdfTabUi.buttons.includes('打开当前标签页 PDF') &&
      pdfTabUi.buttons.includes('打开 PDF 网址'),
    'v1.9.0: PDF tab exposes local / current-tab / URL entry buttons',
  );
  check(pdfTabUi.urlInputType === 'url' && pdfTabUi.messageHidden, 'PDF URL input is ready and the message area starts hidden');
  check(pdfTabUi.oldServiceUi === false, 'v1.9.0: old services tab/dialog markup is gone from the side panel HTML');
  check(
    pdfTabUi.text.includes('文字层') && pdfTabUi.text.includes('截图翻译'),
    'PDF tab explains the text-layer requirement and points scanned PDFs to screenshot OCR',
  );
  pass('PDF tab replaces the old services tab in the side panel');
  await panel.evaluate(`document.querySelector('.tab-btn[data-tab="text"]').click()`);
  await panel.waitFor('document.querySelector("#panel-text").classList.contains("active")');

  // -------------------------------------------------------------------------
  // Text translation with the local custom HTTP provider
  // -------------------------------------------------------------------------

  stage = 'text translation';
  await panel.evaluate(`document.querySelector('.tab-btn[data-tab="text"]').click()`);
  await panel.waitFor('document.querySelector("#panel-text").classList.contains("active")');
  const sourceText = 'Hello world. This is a test.';
  await panel.evaluate(`(() => {
    const area = document.getElementById("inputText");
    area.value = ${JSON.stringify(sourceText)};
    area.dispatchEvent(new Event("input", { bubbles: true }));
    document.getElementById("translateBtn").click();
  })()`);
  await panel.waitFor(
    `document.getElementById("resultText").textContent === "⟦中⟧ ${sourceText}" && !document.getElementById("resultCard").classList.contains("hidden")`,
    { label: 'text translation result shown' },
  );
  const textResult = await panel.evaluate(`({
    text: document.getElementById("resultText").textContent,
    meta: document.getElementById("resultMeta").textContent,
    error: document.getElementById("resultCard").classList.contains("error"),
    chars: document.getElementById("charCount").textContent,
  })`);
  console.log('  text result:', JSON.stringify(textResult));
  check(!textResult.error, 'text result card is not error state');
  check(textResult.meta.includes('自定义翻译（本地演示）'), 'result meta shows provider');
  check(textResult.meta.includes('English') && textResult.meta.includes('简体中文'), 'result meta shows language pair');
  check(textResult.chars === `${sourceText.length} 字`, 'character count updated');
  check(mockRequests.length >= 1 && mockRequests[0].body.text === sourceText, 'mock API received text');
  check(mockRequests[0].body.source === 'en' && mockRequests[0].body.target === 'zh-CN', 'mock API received languages');
  pass('custom HTTP provider translated text and rendered result');

  // v1.8.2: the web-version shortcuts and their hint live in a footer pinned
  // to the very bottom of the text tab, well away from the result card.
  const textFooterLayout = await panel.evaluate(`(() => {
    const footer = document.getElementById("textPanelFooter");
    const result = document.getElementById("resultCard");
    const chips = document.getElementById("webQuickLinks");
    const hint = footer ? footer.querySelector(".hint") : null;
    const fr = footer.getBoundingClientRect();
    const rr = result.getBoundingClientRect();
    const cr = chips.getBoundingClientRect();
    const hr = hint ? hint.getBoundingClientRect() : null;
    return {
      footerExists: !!footer,
      chipsInsideFooter: !!footer && footer.contains(chips),
      hintInsideFooter: !!footer && !!hint && footer.contains(hint),
      heading: footer ? footer.querySelector("h2")?.textContent || "" : "",
      footerTop: fr.top,
      footerBottom: fr.bottom,
      resultTop: rr.top,
      resultBottom: rr.bottom,
      chipsTop: cr.top,
      chipsBottom: cr.bottom,
      hintTop: hr ? hr.top : 0,
      viewportHeight: window.innerHeight,
    };
  })()`);
  console.log('  text footer layout:', JSON.stringify(textFooterLayout));
  const textFooterGap = textFooterLayout.footerTop - textFooterLayout.resultBottom;
  check(
    textFooterLayout.footerExists && textFooterLayout.chipsInsideFooter && textFooterLayout.hintInsideFooter,
    'v1.8.2: web-version shortcuts and the hint live in the text-tab footer',
  );
  check(textFooterLayout.heading === '网页版翻译', 'text-tab footer keeps the 网页版翻译 heading');
  check(
    textFooterLayout.footerTop >= textFooterLayout.resultBottom && textFooterGap >= 16,
    `v1.8.2: translation result and the footer are separated (gap=${Math.round(textFooterGap)}px)`,
  );
  check(textFooterLayout.hintTop >= textFooterLayout.chipsBottom, 'web-version hint sits below the quick-link buttons');
  const textFooterBottomGap = textFooterLayout.viewportHeight - textFooterLayout.footerBottom;
  check(
    textFooterBottomGap >= 0 && textFooterBottomGap <= 40,
    `v1.8.2: text-tab footer is pinned to the bottom of the side panel (bottom gap=${Math.round(textFooterBottomGap)}px)`,
  );
  check(
    textFooterLayout.resultTop >= 0 && textFooterLayout.resultBottom < textFooterLayout.viewportHeight - 60,
    'v1.8.2: translation result stays in the main reading area above the footer',
  );

  // -------------------------------------------------------------------------
  // Pending selection (context-menu handoff path)
  // -------------------------------------------------------------------------

  stage = 'pending selection handoff';
  await panel.waitFor('document.getElementById("translateBtn").disabled === false');
  const pendingText = 'Good morning from the selection test.';
  await worker.evaluate(`(async () => {
    await chrome.storage.session.set({ pendingSelection: {
      id: "e2e-pending-1", text: ${JSON.stringify(pendingText)}, tabId: 0, windowId: 0, ts: Date.now()
    }});
    return true;
  })()`);
  await panel.waitFor(`document.getElementById("inputText").value === ${JSON.stringify(pendingText)}`, {
    label: 'pending selection filled textarea',
  });
  await panel.waitFor(
    `document.getElementById("resultText").textContent === "⟦中⟧ ${pendingText}"`,
    { label: 'pending selection auto-translated' },
  );
  const pendingLeft = await worker.evaluate(`(async () => (await chrome.storage.session.get("pendingSelection")).pendingSelection ?? null)()`);
  check(pendingLeft === null, 'pending selection consumed from session storage');
  pass('pending selection filled the textarea and auto-translated');

  // -------------------------------------------------------------------------
  // Screenshots for documentation / visual review
  // -------------------------------------------------------------------------

  stage = 'screenshots';
  await sleep(250);
  {
    const shot = await panel.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    fs.writeFileSync(path.join(docsDir, 'screenshot-text.png'), Buffer.from(shot.data, 'base64'));
  }
  await panel.evaluate(`document.querySelector('.tab-btn[data-tab="pdf"]').click()`);
  await panel.waitFor('document.querySelector("#panel-pdf").classList.contains("active")');
  await sleep(250);
  {
    const shot = await panel.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    fs.writeFileSync(path.join(docsDir, 'screenshot-pdf-tab.png'), Buffer.from(shot.data, 'base64'));
  }
  await panel.evaluate(`document.querySelector('.tab-btn[data-tab="text"]').click()`);
  await panel.waitFor('document.querySelector("#panel-text").classList.contains("active")');
  pass('screenshots saved');

  // -------------------------------------------------------------------------
  // Web-version quick link -> docked narrow popup window
  // -------------------------------------------------------------------------

  stage = 'web quick link popup';
  const clickedChip = await panel.evaluate(`(() => {
    const chip = [...document.querySelectorAll("#webQuickLinks .chip")].find((b) => b.textContent === "Mock 网页翻译");
    if (!chip) return false;
    chip.click();
    return true;
  })()`);
  check(clickedChip, 'mock web chip found');
  let mockWebTarget = null;
  for (let i = 0; i < 60; i += 1) {
    const targets = await listTargets();
    mockWebTarget = targets.find((target) => target.type === 'page' && target.url.startsWith(`${baseUrl}/mock-web`));
    if (mockWebTarget) break;
    await sleep(200);
  }
  if (!mockWebTarget) {
    const diag = await panel.evaluate('({toast: document.getElementById("toast").textContent})');
    throw new Error(`mock web window did not open: ${JSON.stringify(diag)}`);
  }
  const mockWebUrl = new URL(mockWebTarget.url);
  check(mockWebUrl.searchParams.get('q') === pendingText, 'web template received URL-encoded text');
  check(mockWebUrl.searchParams.get('sl') === 'en' && mockWebUrl.searchParams.get('tl') === 'zh-CN', 'web template received languages');
  const sideWin = await worker.evaluate(`(async () => (await chrome.storage.session.get("tsbSideWin")).tsbSideWin ?? null)()`);
  check(!!sideWin?.windowId, 'tracked side window id saved');
  if (sideWin?.windowId) {
    try {
      await worker.evaluate(`chrome.windows.remove(${sideWin.windowId})`);
    } catch {
      // ignore
    }
  }
  await sleep(400);
  pass('web-version link opened a popup at the local mock URL with templated text');

  // -------------------------------------------------------------------------
  // Whole-page translation: bilingual, restore, replace, restore
  // -------------------------------------------------------------------------

  stage = 'open article tab';
  await sleep(300);
  const articleUrl = `${baseUrl}/article`;
  const articleTab = await worker.evaluate(`(async () => {
    const panels = await chrome.tabs.query({ url: chrome.runtime.getURL("sidepanel.html") });
    if (!panels.length) throw new Error("side panel tab not found");
    const tab = await chrome.tabs.create({ windowId: panels[0].windowId, url: ${JSON.stringify(articleUrl)}, active: true });
    return { id: tab.id, windowId: tab.windowId };
  })()`);
  articleTabId = articleTab.id;
  let articleTarget = null;
  for (let i = 0; i < 60; i += 1) {
    const targets = await listTargets();
    articleTarget = targets.find((target) => target.type === 'page' && target.url === articleUrl);
    if (articleTarget) break;
    await sleep(200);
  }
  if (!articleTarget) throw new Error('article page target not found');
  article = track(new CDP(edgeCdpTarget(articleTarget), 'article'));
  await article.open();
  await article.send('Runtime.enable');
  await article.send('Page.enable');
  await article.waitFor('document.readyState === "complete" && !!document.querySelector("#p1")');
  await panel.waitFor('document.getElementById("pageTitle").textContent.includes("Translation Sidebar Test Article")', {
    label: 'panel sees the article tab',
    timeout: 15000,
  });
  await panel.waitFor('document.getElementById("translatePageBtn").disabled === false', {
    label: 'translate page button enabled',
    timeout: 15000,
  });
  const beforeText = await article.evaluate('document.body.innerText');
  check(beforeText.includes('Translation helps people understand ideas across languages.'), 'article initial text');

  stage = 'bilingual page translation';
  await panel.evaluate('document.getElementById("translatePageBtn").click()');
  await panel.waitFor(
    `(() => { const t = document.getElementById("pageStatusText").textContent; return t.startsWith("已完成") || t.startsWith("翻译出错"); })()`,
    { label: 'bilingual page translation finished', timeout: 30000 },
  );
  let pageStatus = await panel.evaluate('document.getElementById("pageStatusText").textContent');
  console.log('  bilingual status:', pageStatus);
  if (pageStatus.startsWith('翻译出错')) throw new Error(pageStatus);
  check(pageStatus.startsWith('已完成'), 'bilingual status is success');
  const bilingual = await article.evaluate(`(() => {
    const blocks = [...document.querySelectorAll(".tsb-translation-block")];
    return {
      count: blocks.length,
      texts: blocks.map((b) => b.textContent),
      displays: blocks.map((b) => getComputedStyle(b).display),
      inFlow: blocks.every((b) => document.body.contains(b)),
      p1blocks: document.querySelectorAll("#p1 .tsb-translation-block").length,
      h1blocks: document.querySelectorAll("h1 .tsb-translation-block").length,
      h2blocks: document.querySelectorAll("h2 .tsb-translation-block").length,
      strongText: document.querySelector("#p1 strong")?.textContent || null,
      linkHref: document.querySelector("header a")?.getAttribute("href") || null,
      inCode: document.querySelectorAll("pre .tsb-translation-block, code .tsb-translation-block").length,
      inNoTranslate: document.querySelectorAll(".notranslate .tsb-translation-block, [aria-hidden='true'] .tsb-translation-block").length,
      inChinese: blocks.filter((b) => b.textContent.includes("已经用中文")).length,
      hasCodeText: blocks.some((b) => b.textContent.includes("console.log")),
      hasNotranslateText: blocks.some((b) => b.textContent.includes("Do not translate this line")),
      bodyStillHasOriginal: document.body.innerText.includes("Translation helps people understand ideas across languages."),
    };
  })()`);
  console.log('  bilingual summary:', JSON.stringify({ ...bilingual, texts: bilingual.texts.slice(0, 2) }));
  check(bilingual.count === 8, `8 bilingual blocks expected, got ${bilingual.count}`);
  check(bilingual.texts.every((text) => text.startsWith('⟦中⟧ ')), 'all blocks contain mocked translation');
  check(bilingual.displays.every((display) => display === 'block'), 'translation blocks display as block');
  check(bilingual.inFlow, 'bilingual translations are appended in the normal document flow');
  check(bilingual.p1blocks === 1, 'paragraph receives one block translation below the original');
  check(bilingual.h1blocks === 1 && bilingual.h2blocks === 1, 'headings receive their translation blocks below the original text');
  check(bilingual.strongText === 'Good tools', 'inline <strong> preserved');
  check(bilingual.linkHref === '/about', 'link href preserved');
  check(bilingual.inCode === 0 && bilingual.inNoTranslate === 0, 'code/notranslate/aria-hidden skipped');
  check(bilingual.inChinese === 0 && !bilingual.hasCodeText && !bilingual.hasNotranslateText, 'Chinese/code/notranslate text not translated');
  check(bilingual.bodyStillHasOriginal, 'original text remains visible in bilingual mode');
  check(
    (await article.evaluate(
      '[...document.querySelectorAll(".tsb-translation-block")].every((block) => block.dataset.tsbStyle === "dashed-border") && getComputedStyle(document.querySelector(".tsb-translation-block")).borderTopStyle === "dashed"',
    )),
    'default dashed-border style is visibly applied',
  );
  {
    // Capture the in-flow bilingual layout for the README.
    const shot = await article.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    fs.writeFileSync(path.join(docsDir, 'screenshot-bilingual.png'), Buffer.from(shot.data, 'base64'));
  }
  const progressText = await panel.evaluate('document.getElementById("pageStatusExtra").textContent');
  check(progressText.includes('恢复原网页'), 'restore hint shown after completion');
  pass('bilingual page translation works and respects exclusions');

  // v1.8.2: the page-tab explanation block sits in a footer at the bottom of
  // the tab, below the action buttons and the status card.
  await panel.evaluate(`document.querySelector('.tab-btn[data-tab="page"]').click()`);
  await panel.waitFor('document.querySelector("#panel-page").classList.contains("active")');
  const pageFooterLayout = await panel.evaluate(`(() => {
    const footer = document.getElementById("pagePanelFooter");
    const notice = footer ? footer.querySelector(".notice") : null;
    const status = document.getElementById("pageStatusCard");
    const restore = document.getElementById("restorePageBtn");
    return {
      footerExists: !!footer,
      noticeInsideFooter: !!notice && footer.contains(notice),
      noticeText: notice ? notice.textContent : "",
      footerTop: footer ? footer.getBoundingClientRect().top : 0,
      footerBottom: footer ? footer.getBoundingClientRect().bottom : 0,
      noticeTop: notice ? notice.getBoundingClientRect().top : 0,
      statusBottom: status.getBoundingClientRect().bottom,
      restoreBottom: restore.getBoundingClientRect().bottom,
      viewportHeight: window.innerHeight,
    };
  })()`);
  console.log('  page footer layout:', JSON.stringify(pageFooterLayout));
  check(
    pageFooterLayout.footerExists && pageFooterLayout.noticeInsideFooter,
    'v1.8.2: page-tab explanation lives in the bottom footer',
  );
  check(
    pageFooterLayout.noticeText.includes('双语对照') && pageFooterLayout.noticeText.includes('仅显示译文'),
    'page-tab footer keeps the explanatory text',
  );
  check(pageFooterLayout.footerTop >= pageFooterLayout.statusBottom, 'page-tab footer sits below the status card');
  check(pageFooterLayout.noticeTop > pageFooterLayout.restoreBottom, 'page-tab explanation sits below the action buttons');
  const pageFooterBottomGap = pageFooterLayout.viewportHeight - pageFooterLayout.footerBottom;
  check(
    pageFooterBottomGap >= 0 && pageFooterBottomGap <= 40,
    `v1.8.2: page-tab footer is pinned to the bottom of the side panel (bottom gap=${Math.round(pageFooterBottomGap)}px)`,
  );

  // -------------------------------------------------------------------------
  // Full-page settings UI: default dashed-border style, multiple style cards,
  // service list, live style switch through storage, and dialog smoke test.
  // -------------------------------------------------------------------------
  stage = 'settings page and live translation style';
  const optionsTabId = await worker.evaluate(`(async () => {
    const tab = await chrome.tabs.create({
      windowId: ${articleTab.windowId},
      url: chrome.runtime.getURL("options.html"),
      active: false,
    });
    return tab.id;
  })()`);
  let optionsTarget = null;
  for (let i = 0; i < 60; i += 1) {
    const targets = await listTargets();
    optionsTarget = targets.find((target) => target.type === 'page' && target.url.includes('/options.html'));
    if (optionsTarget) break;
    await sleep(200);
  }
  if (!optionsTarget) throw new Error('options page target not found');
  const optionsPage = track(new CDP(optionsTarget.webSocketDebuggerUrl, 'options'));
  await optionsPage.open();
  await optionsPage.send('Page.enable');
  await optionsPage.send('Runtime.enable');
  await optionsPage.send('Log.enable');
  await optionsPage.waitFor('document.readyState === "complete"', { label: 'options page readyState complete' });
  await optionsPage.send('Emulation.setDeviceMetricsOverride', {
    width: 1180,
    height: 760,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await optionsPage.waitFor(
    'document.querySelectorAll("#styleGrid .style-card").length === 13 && document.querySelectorAll("#providerList .service-card").length === 10',
    { label: 'options page initialized', timeout: 20000 },
  );
  const optionsInfo = await optionsPage.evaluate(`(() => {
    const selectedStyles = [...document.querySelectorAll("#styleGrid .style-card.selected")].map((card) => card.dataset.style);
    const pageMode = [...document.querySelectorAll("#optPageMode .seg-btn.active")].map((button) => button.dataset.mode);
    const selectionMode = [...document.querySelectorAll("#optSelectionMode .seg-btn.active")].map((button) => button.dataset.mode);
    return {
      title: document.title,
      version: document.getElementById("optionsVersion").textContent,
      nav: [...document.querySelectorAll(".options-nav-btn")].map((button) => button.textContent),
      styleCards: document.querySelectorAll("#styleGrid .style-card").length,
      selectedStyles,
      pageMode,
      selectionMode,
      selectionEnabled: document.getElementById("optSelectionEnabled").checked,
      shortcut: document.getElementById("optSelectionShortcut").value,
      shortcutEnabled: document.getElementById("optShortcutEnabled").checked,
      providerCards: document.querySelectorAll("#providerList .service-card").length,
      ocrCards: document.querySelectorAll("#ocrProviderList .service-card").length,
      webCards: document.querySelectorAll("#webServiceList .service-card").length,
      defaultStyleVisible: getComputedStyle(
        document.querySelector('#styleGrid .style-card[data-style="dashed-border"] .preview-translation'),
      ).borderTopStyle,
    };
  })()`);
  console.log('  options info:', JSON.stringify(optionsInfo));
  check(optionsInfo.title === '译侧栏 · 设置', 'options page title');
  check(optionsInfo.version === 'v1.9.3', 'options page shows extension version');
  check(
    JSON.stringify(optionsInfo.nav) === JSON.stringify(['通用', '快捷键', '翻译服务', 'OCR 识别', '网页版翻译']),
    'settings navigation is focused on core features',
  );
  check(optionsInfo.styleCards === 13, 'multiple bilingual translation styles are offered');
  check(
    optionsInfo.selectedStyles.length === 1 && optionsInfo.selectedStyles[0] === 'dashed-border',
    'dashed-border is the default translation style',
  );
  check(
    optionsInfo.pageMode.includes('bilingual') && optionsInfo.selectionMode.includes('button'),
    'settings reflect default page and selection modes',
  );
  check(optionsInfo.selectionEnabled === true, 'selection bubble is enabled by default');
  check(optionsInfo.shortcut === '双击空格' && optionsInfo.shortcutEnabled === true,
    'v1.8.3: selection shortcut defaults to double-tap Space and is enabled');
  check(
    (await worker.evaluate('chrome.storage.local.get("settings").then((s) => s.settings?.selectionShortcut)')) === 'double-space',
    'v1.8.3: default selection shortcut is stored as double-space',
  );
  check(optionsInfo.providerCards === 10 && optionsInfo.ocrCards === 5 && optionsInfo.webCards === 5, 'settings lists are rendered');
  check(optionsInfo.defaultStyleVisible === 'dashed', 'default style preview uses a dashed border');

  // v1.9.0: the side panel no longer manages providers; it links to
  // options.html#providers instead. Verify both the hash deep-link and the
  // dialogs that moved out of the side panel.
  stage = 'settings hash navigation';
  await optionsPage.evaluate(`location.hash = '#providers'`);
  await optionsPage.waitFor("document.querySelector('.options-section.active')?.id === 'section-providers'", {
    label: 'options.html#providers activates the providers section',
  });
  const providerHash = await optionsPage.evaluate(`({
    active: document.querySelector('.options-section.active')?.id,
    navActive: document.querySelector('.options-nav-btn.active')?.dataset.section,
    hash: location.hash,
  })`);
  check(
    providerHash.active === 'section-providers' && providerHash.navActive === 'providers' && providerHash.hash === '#providers',
    'v1.9.0: options.html#providers opens and highlights 翻译服务',
  );

  stage = 'settings service dialogs';
  await optionsPage.evaluate(`document.getElementById('addProviderBtn').click()`);
  await optionsPage.waitFor('document.getElementById("providerDialog").open === true');
  const providerDialogBox = await optionsPage.evaluate(`(() => {
    const rect = document.getElementById('providerDialog').getBoundingClientRect();
    return { width: rect.width, height: rect.height, centerX: rect.left + rect.width / 2, viewportWidth: window.innerWidth };
  })()`);
  await optionsPage.evaluate(`(() => {
    const select = document.getElementById('providerType');
    select.value = 'openai';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await optionsPage.waitFor('document.querySelectorAll("#providerFields [data-key]").length === 4', {
    label: 'settings openai fields rendered',
  });
  const settingsProviderDialog = await optionsPage.evaluate(`({
    title: document.getElementById('providerDialogTitle').textContent,
    name: document.getElementById('providerName').value,
    keys: [...document.querySelectorAll('#providerFields [data-key]')].map((e) => e.dataset.key),
  })`);
  console.log('  settings add dialog:', JSON.stringify(settingsProviderDialog));
  check(
    settingsProviderDialog.title === '添加翻译服务' &&
      settingsProviderDialog.name.includes('OpenAI') &&
      JSON.stringify(settingsProviderDialog.keys) === JSON.stringify(['baseUrl', 'apiKey', 'model', 'systemPrompt']),
    'v1.9.0: translation service dialog remains on the settings page with type-specific fields',
  );
  check(
    providerDialogBox.width >= 430 && providerDialogBox.width <= 460 &&
      Math.abs(providerDialogBox.centerX - providerDialogBox.viewportWidth / 2) <= 3,
    `v1.9.3: settings dialog uses the restored 440px centred layout: ${JSON.stringify(providerDialogBox)}`,
  );
  await optionsPage.evaluate(`document.getElementById('providerCancelBtn').click()`);
  await optionsPage.waitFor('document.getElementById("providerDialog").open === false');
  await optionsPage.evaluate(`document.getElementById('addOcrProviderBtn').click()`);
  await optionsPage.waitFor('document.getElementById("ocrDialog").open === true');
  check(
    await optionsPage.evaluate(`document.getElementById('ocrDialogTitle').textContent === '添加 OCR 服务' && document.querySelectorAll('#ocrFields [data-ocr-key]').length === 2`),
    'v1.9.0: OCR service dialog remains on the settings page',
  );
  await optionsPage.evaluate(`document.getElementById('ocrCancelBtn').click()`);
  await optionsPage.waitFor('document.getElementById("ocrDialog").open === false');
  check(
    await optionsPage.evaluate(`!!document.getElementById('webDialog') && !!document.getElementById('webServiceList')`),
    'v1.9.0: web-version service management remains on the settings page',
  );

  // v1.9.3: v1.9.0 removed the side panel's old "翻译服务" tab CSS block, which
  // the settings page shares (service cards, tiny buttons, switches, badges,
  // form feedback and the three <dialog> editors). Verify the restored rules
  // actually apply in the rendered page instead of falling back to native
  // browser button/dialog styles.
  stage = 'settings shared component styles';
  await optionsPage.evaluate(`location.hash = '#providers'`);
  await optionsPage.waitFor("document.querySelector('.options-section.active')?.id === 'section-providers'", {
    label: 'providers section active for shared-style checks',
  });
  const settingsSharedStyles = await optionsPage.evaluate(`(() => {
    const pick = (selector, props) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const style = getComputedStyle(element);
      const out = {};
      for (const prop of props) out[prop] = style[prop];
      return out;
    };
    return {
      card: pick('#providerList .service-card', ['display', 'borderTopLeftRadius', 'borderTopStyle', 'boxShadow', 'alignItems']),
      tiny: pick('#providerList .tiny-btn', ['borderTopLeftRadius', 'fontSize', 'borderTopStyle', 'fontWeight', 'backgroundColor']),
      actions: pick('#providerList .service-actions', ['display', 'gap']),
      badge: pick('#providerList .badge', ['display', 'borderTopLeftRadius', 'fontSize']),
      track: pick('#providerList .switch .track', ['position', 'borderTopLeftRadius']),
      stack: pick('#providerList', ['display', 'flexDirection', 'gap', 'marginTop']),
      reset: pick('#resetOcrProvidersBtn', ['marginTop']),
      dialog: pick('#providerDialog', ['borderTopLeftRadius', 'padding', 'borderTopStyle']),
      dialogHead: pick('#providerDialog .dialog-head', ['display', 'justifyContent']),
      dialogFoot: pick('#providerDialog .dialog-foot', ['display', 'borderTopStyle']),
      formMessage: pick('#providerDialog .form-message', ['borderTopLeftRadius', 'fontSize']),
    };
  })()`);
  console.log('  settings shared styles:', JSON.stringify(settingsSharedStyles));
  check(
    !!settingsSharedStyles.card && settingsSharedStyles.card.display === 'flex' &&
      settingsSharedStyles.card.borderTopLeftRadius === '12px' &&
      settingsSharedStyles.card.borderTopStyle === 'solid' &&
      settingsSharedStyles.card.boxShadow !== 'none',
    'v1.9.3: settings service cards are styled again (flex, rounded border, shadow)',
  );
  check(
    !!settingsSharedStyles.tiny && settingsSharedStyles.tiny.borderTopLeftRadius === '7px' &&
      settingsSharedStyles.tiny.fontSize === '11px' &&
      settingsSharedStyles.tiny.borderTopStyle === 'solid' &&
      settingsSharedStyles.tiny.backgroundColor !== 'rgb(239, 239, 239)' &&
      settingsSharedStyles.tiny.backgroundColor !== 'buttonface',
    `v1.9.3: settings edit/delete buttons use the tiny-btn style, not native defaults: ${JSON.stringify(settingsSharedStyles.tiny)}`,
  );
  check(
    !!settingsSharedStyles.actions && settingsSharedStyles.actions.display === 'flex' &&
      settingsSharedStyles.actions.gap === '4px' &&
      !!settingsSharedStyles.badge && settingsSharedStyles.badge.display === 'flex' &&
      settingsSharedStyles.badge.borderTopLeftRadius === '99px' &&
      settingsSharedStyles.badge.fontSize === '9.5px',
    'v1.9.3: settings service actions and badges are styled',
  );
  check(
    !!settingsSharedStyles.track && settingsSharedStyles.track.position === 'absolute' &&
      settingsSharedStyles.track.borderTopLeftRadius === '99px' &&
      !!settingsSharedStyles.stack && settingsSharedStyles.stack.display === 'flex' &&
      settingsSharedStyles.stack.flexDirection === 'column' &&
      settingsSharedStyles.stack.gap === '7px' &&
      settingsSharedStyles.stack.marginTop === '9px',
    'v1.9.3: settings switches and the service stack are styled',
  );
  check(
    !!settingsSharedStyles.reset && settingsSharedStyles.reset.marginTop === '8px' &&
      !!settingsSharedStyles.dialog && settingsSharedStyles.dialog.borderTopLeftRadius === '16px' &&
      settingsSharedStyles.dialog.padding === '0px' &&
      settingsSharedStyles.dialog.borderTopStyle === 'solid' &&
      !!settingsSharedStyles.dialogHead && settingsSharedStyles.dialogHead.display === 'flex' &&
      settingsSharedStyles.dialogHead.justifyContent === 'space-between' &&
      !!settingsSharedStyles.dialogFoot && settingsSharedStyles.dialogFoot.display === 'flex' &&
      settingsSharedStyles.dialogFoot.borderTopStyle === 'solid' &&
      !!settingsSharedStyles.formMessage && settingsSharedStyles.formMessage.borderTopLeftRadius === '9px' &&
      settingsSharedStyles.formMessage.fontSize === '12px',
    `v1.9.3: settings dialogs and form feedback are styled: ${JSON.stringify({ dialog: settingsSharedStyles.dialog, formMessage: settingsSharedStyles.formMessage })}`,
  );
  pass('v1.9.3: settings page shared component styles are restored');
  await optionsPage.evaluate(`location.hash = '#shortcuts'`);
  await optionsPage.waitFor("document.querySelector('.options-section.active')?.id === 'section-shortcuts'", {
    label: 'hashchange switches settings sections',
  });
  const hashState = await optionsPage.evaluate(`({
    active: document.querySelector('.options-section.active')?.id,
    navActive: document.querySelector('.options-nav-btn.active')?.dataset.section,
    hash: location.hash,
  })`);
  check(
    hashState.active === 'section-shortcuts' && hashState.navActive === 'shortcuts' && hashState.hash === '#shortcuts',
    'v1.9.0: changing the hash switches the settings section and nav highlight',
  );
  await optionsPage.evaluate(`location.hash = '#general'`);
  await optionsPage.waitFor("document.querySelector('.options-section.active')?.id === 'section-general'");
  pass('settings hash deep-links and moved service dialogs work');

  // v1.8.3: the left settings tabs must stay fixed in place. Only the right
  // content column scrolls, and switching tabs (even after scrolling the
  // previous tab) must not move any of the nav buttons.
  stage = 'settings fixed navigation';
  await optionsPage.send('Page.bringToFront');
  const optionsNavSnapshot = () =>
    optionsPage.evaluate(`(() => {
      const nav = document.querySelector('.options-nav');
      const main = document.querySelector('.options-main');
      const navRect = nav.getBoundingClientRect();
      return {
        nav: { left: navRect.left, top: navRect.top },
        buttons: [...document.querySelectorAll('.options-nav-btn')].map((button) => {
          const rect = button.getBoundingClientRect();
          return { section: button.dataset.section, left: rect.left, top: rect.top, width: rect.width, height: rect.height };
        }),
        activeSection: document.querySelector('.options-section.active')?.id || '',
        mainScrollTop: main.scrollTop,
        mainScrollHeight: main.scrollHeight,
        mainClientHeight: main.clientHeight,
        bodyScrollTop: document.scrollingElement.scrollTop,
        navPosition: getComputedStyle(nav).position,
        mainOverflowY: getComputedStyle(main).overflowY,
      };
    })()`);
  const clickOptionsNav = async (section) => {
    const point = await optionsPage.evaluate(`(() => {
      const button = document.querySelector('.options-nav-btn[data-section=${JSON.stringify(section)}]');
      const rect = button.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`);
    await optionsPage.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
    await optionsPage.send('Input.dispatchMouseEvent', {
      type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1,
    });
    await optionsPage.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1,
    });
    await optionsPage.waitFor(
      `document.querySelector('.options-section.active')?.id === ${JSON.stringify(`section-${section}`)}`,
      { label: `settings section ${section} active after nav click` },
    );
  };
  const navBase = await optionsNavSnapshot();
  const navStates = [navBase];
  for (const section of ['providers', 'ocr', 'shortcuts', 'web', 'general']) {
    await clickOptionsNav(section);
    await sleep(120);
    navStates.push(await optionsNavSnapshot());
    if (section === 'providers') {
      await optionsPage.evaluate(`(() => { const main = document.querySelector('.options-main'); main.scrollTop = main.scrollHeight; return true; })()`);
      await sleep(120);
      navStates.push(await optionsNavSnapshot());
    }
  }
  const navButtonsBaseline = navBase.buttons;
  const navMoved = navStates.some(
    (state) =>
      state.buttons.length !== navButtonsBaseline.length ||
      Math.abs(state.nav.left - navBase.nav.left) > 0.5 ||
      Math.abs(state.nav.top - navBase.nav.top) > 0.5 ||
      state.buttons.some(
        (button, index) =>
          Math.abs(button.left - navButtonsBaseline[index].left) > 0.5 ||
          Math.abs(button.top - navButtonsBaseline[index].top) > 0.5 ||
          Math.abs(button.width - navButtonsBaseline[index].width) > 0.5 ||
          Math.abs(button.height - navButtonsBaseline[index].height) > 0.5,
      ),
  );
  console.log('  nav stability:', JSON.stringify({
    moved: navMoved,
    states: navStates.map((state) => ({ active: state.activeSection, scrollTop: state.mainScrollTop })),
    nav: navBase.nav,
    buttons: navBase.buttons,
    navPosition: navBase.navPosition,
    mainOverflowY: navBase.mainOverflowY,
    mainScrollHeight: navBase.mainScrollHeight,
    mainClientHeight: navBase.mainClientHeight,
  }));
  check(!navMoved, 'v1.8.3: settings nav buttons keep the exact same position while switching all tabs and scrolling');
  check(
    navBase.navPosition === 'static' && navBase.mainOverflowY === 'auto',
    'v1.8.3: settings nav is fixed in its column and only the content column scrolls',
  );
  check(navStates.some((state) => state.mainScrollTop > 0), 'v1.8.3: settings content column actually scrolls');
  check(navStates.every((state) => state.bodyScrollTop === 0), 'v1.8.3: the settings page itself never scrolls the nav away');
  pass('settings left navigation stays fixed while switching tabs and scrolling');

  // v1.8.3: the new shortcut tab records a chord and stores it; reset returns
  // to the default double-space binding.
  stage = 'selection shortcut settings';
  await clickOptionsNav('shortcuts');
  const shortcutUi = await optionsPage.evaluate(`(() => ({
    sectionActive: document.getElementById("section-shortcuts").classList.contains("active"),
    input: document.getElementById("optSelectionShortcut").value,
    enabled: document.getElementById("optShortcutEnabled").checked,
    recordLabel: document.getElementById("optShortcutRecordBtn").textContent,
    browserShortcut: document.getElementById("browserShortcutValue").textContent,
    heading: document.querySelector("#section-shortcuts h2")?.textContent || "",
    navCount: document.querySelectorAll(".options-nav-btn").length,
    status: document.getElementById("optShortcutStatus").textContent,
  }))()`);
  console.log('  shortcut settings:', JSON.stringify(shortcutUi));
  check(shortcutUi.sectionActive && shortcutUi.navCount === 5, 'v1.8.3: shortcut tab is present and opens');
  check(shortcutUi.heading === '划词翻译快捷键', 'v1.8.3: shortcut tab has the selection shortcut card');
  check(
    shortcutUi.input === '双击空格' && shortcutUi.enabled === true && shortcutUi.recordLabel === '录制快捷键',
    'v1.8.3: selection shortcut UI shows the enabled double-space default',
  );
  check(
    shortcutUi.browserShortcut.length > 0 &&
      !['读取中…', '读取失败', '读取失败。'].includes(shortcutUi.browserShortcut),
    `v1.8.3: browser-level shortcut is shown: ${shortcutUi.browserShortcut}`,
  );
  await optionsPage.evaluate('document.getElementById("optShortcutRecordBtn").click()');
  await optionsPage.waitFor('document.getElementById("optSelectionShortcut").value === "请按下快捷键…"', {
    label: 'shortcut recorder is listening',
  });
  await optionsPage.evaluate(
    `document.dispatchEvent(new KeyboardEvent("keydown", { key: "d", code: "KeyD", altKey: true, bubbles: true, cancelable: true }))`,
  );
  await worker.waitFor('chrome.storage.local.get("settings").then((s) => s.settings?.selectionShortcut === "alt+keyd")', {
    label: 'recorded Alt+D shortcut saved',
  });
  const recordedShortcut = await optionsPage.evaluate(`({
    input: document.getElementById("optSelectionShortcut").value,
    status: document.getElementById("optShortcutStatus").textContent,
    recordLabel: document.getElementById("optShortcutRecordBtn").textContent,
  })`);
  console.log('  recorded shortcut:', JSON.stringify(recordedShortcut));
  check(recordedShortcut.input === 'Alt+D' && recordedShortcut.recordLabel === '录制快捷键',
    'v1.8.3: recorded Alt+D chord is saved and shown in the shortcut field');
  await optionsPage.evaluate('document.getElementById("optShortcutResetBtn").click()');
  await worker.waitFor('chrome.storage.local.get("settings").then((s) => s.settings?.selectionShortcut === "double-space")', {
    label: 'shortcut reset to double-space',
  });
  const resetShortcut = await optionsPage.evaluate(`({
    input: document.getElementById("optSelectionShortcut").value,
    status: document.getElementById("optShortcutStatus").textContent,
  })`);
  check(resetShortcut.input === '双击空格', 'v1.8.3: reset restores the double-space shortcut');
  await optionsPage.evaluate('document.getElementById("optShortcutEnabled").click()');
  await worker.waitFor('chrome.storage.local.get("settings").then((s) => s.settings?.selectionShortcutEnabled === false)', {
    label: 'shortcut disabled from settings',
  });
  await optionsPage.evaluate('document.getElementById("optShortcutEnabled").click()');
  await worker.waitFor('chrome.storage.local.get("settings").then((s) => s.settings?.selectionShortcutEnabled === true)', {
    label: 'shortcut re-enabled from settings',
  });
  await clickOptionsNav('general');
  pass('shortcut tab records, persists, resets and toggles the selection shortcut');

  await optionsPage.evaluate('document.getElementById("addProviderBtn").click()');
  await optionsPage.waitFor('document.getElementById("providerDialog").open === true', {
    label: 'provider dialog opens from settings page',
  });
  check(
    (await optionsPage.evaluate('document.getElementById("providerType").options.length')) === 9,
    'provider dialog lists all provider types',
  );
  const addedProviderName = '设置页新增 API';
  await optionsPage.evaluate(`(() => {
    const type = document.getElementById("providerType");
    type.value = "openai";
    type.dispatchEvent(new Event("change", { bubbles: true }));
    document.getElementById("providerName").value = ${JSON.stringify(addedProviderName)};
    const setField = (key, value) => {
      const field = document.querySelector('#providerFields [data-key="' + key + '"]');
      if (field) field.value = value;
    };
    setField("baseUrl", ${JSON.stringify(`${baseUrl}/v1`)});
    setField("apiKey", "test-key");
    setField("model", "mock-chat");
    return true;
  })()`);
  await optionsPage.evaluate('document.getElementById("providerTestBtn").click()');
  await optionsPage.waitFor(
    'document.getElementById("providerDialogMsg").textContent.includes("测试成功")',
    { label: 'test connection succeeds from settings page', timeout: 15000 },
  );
  await optionsPage.evaluate(`(() => {
    document.getElementById("providerForm").requestSubmit();
    return true;
  })()`);
  await worker.waitFor(
    `chrome.storage.local.get("providers").then((s) => (s.providers || []).some((provider) => provider.name === ${JSON.stringify(addedProviderName)} && provider.type === "openai" && provider.config?.baseUrl === ${JSON.stringify(`${baseUrl}/v1`)} && provider.config?.model === "mock-chat"))`,
    { label: 'provider saved from settings page', timeout: 10000 },
  );
  await optionsPage.waitFor('document.getElementById("providerDialog").open === false');
  const addedProviderId = await worker.evaluate(
    `chrome.storage.local.get("providers").then((s) => (s.providers || []).find((provider) => provider.name === ${JSON.stringify(addedProviderName)})?.id || "")`,
  );
  check(!!addedProviderId, 'new API provider receives an id');
  if (!addedProviderId) throw new Error('provider saved from settings page had no id');
  await worker.evaluate(`(async () => {
    const stored = await chrome.storage.local.get(["providers", "settings"]);
    await chrome.storage.local.set({
      providers: (stored.providers || []).filter((provider) => provider.id !== ${JSON.stringify(addedProviderId)}),
      settings: { ...(stored.settings || {}), providerId: "e2e-mock" },
    });
    return true;
  })()`);
  await optionsPage.waitFor('document.querySelectorAll("#providerList .service-card").length === 10', {
    label: 'provider list refreshed after API save test',
  });
  // Optional real-network probe (set TSB_REAL_DEEPSEEK_PROBE=1 to run): sends
  // one request to the real DeepSeek endpoint with an invalid key. An HTTP 401
  // response proves that the extension service worker can reach DeepSeek and
  // that the request shape is accepted; without network access this is skipped.
  if (process.env.TSB_REAL_DEEPSEEK_PROBE === '1') {
    stage = 'real DeepSeek connectivity probe';
    const probe = await optionsPage.evaluate(`chrome.runtime.sendMessage({
      type: "TSB_TRANSLATE",
      text: "Hello",
      source: "en",
      target: "zh-CN",
      provider: {
        id: "__probe__",
        type: "openai",
        name: "DeepSeek 连通性探测",
        enabled: true,
        config: {
          baseUrl: "https://api.deepseek.com/v1",
          apiKey: "sk-invalid-connectivity-probe",
          model: "deepseek-chat",
        },
      },
    })`);
    console.log('  deepseek probe:', JSON.stringify(probe));
    check(
      probe?.ok === false && probe.error.includes('HTTP 401'),
      `real DeepSeek endpoint is reachable from the extension service worker: ${JSON.stringify(probe)}`,
    );
    pass('real DeepSeek API endpoint reachable from the extension (invalid key rejected with HTTP 401)');
  }
  // Optional real-network probe for the new free Microsoft translator.
  if (process.env.TSB_REAL_MICROSOFT_PROBE === '1') {
    stage = 'real Microsoft translator probe';
    // The free Edge translatetext endpoint occasionally resets a connection
    // (network/proxy flake), so give the live probe a few attempts.
    let probe = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      probe = await optionsPage.evaluate(`chrome.runtime.sendMessage({
        type: "TSB_TRANSLATE",
        text: "Hello world",
        source: "en",
        target: "zh-CN",
        provider: {
          id: "__probe_ms__",
          type: "microsoft",
          name: "微软翻译连通性探测",
          enabled: true,
          config: {},
        },
      })`);
      if (probe?.ok) break;
      console.log(`  microsoft probe attempt ${attempt + 1} failed:`, JSON.stringify(probe));
      await sleep(1500);
    }
    console.log('  microsoft probe:', JSON.stringify(probe));
    check(
      probe?.ok === true && typeof probe.text === 'string' && probe.text.length > 0,
      `real Microsoft translatetext endpoint works from the extension service worker: ${JSON.stringify(probe)}`,
    );
    pass('real free Microsoft translator endpoint reachable from the extension');
  }

  await optionsPage.evaluate('document.querySelector(\'#styleGrid .style-card[data-style="highlight"]\').click()');
  await worker.waitFor('chrome.storage.local.get("settings").then((s) => s.settings?.pageStyle === "highlight")', {
    label: 'style saved from settings page',
    timeout: 10000,
  });
  await article.waitFor(
    'document.querySelectorAll(".tsb-translation-block").length === 8 && [...document.querySelectorAll(".tsb-translation-block")].every((block) => block.dataset.tsbStyle === "highlight")',
    { label: 'live translation blocks switch to highlight', timeout: 15000 },
  );
  const highlightStyle = await article.evaluate(`(() => {
    const block = document.querySelector(".tsb-translation-block");
    const style = getComputedStyle(block);
    return { bg: style.backgroundColor, border: style.borderTopStyle };
  })()`);
  console.log('  highlight style:', JSON.stringify(highlightStyle));
  check(
    highlightStyle.bg !== 'rgba(0, 0, 0, 0)' && highlightStyle.border === 'none',
    'highlight style applied live without retranslating',
  );
  await optionsPage.evaluate('document.querySelector(\'#styleGrid .style-card[data-style="dashed-border"]\').click()');
  await worker.waitFor('chrome.storage.local.get("settings").then((s) => s.settings?.pageStyle === "dashed-border")', {
    label: 'default dashed style restored',
  });
  await article.waitFor(
    '[...document.querySelectorAll(".tsb-translation-block")].every((block) => block.dataset.tsbStyle === "dashed-border")',
    { label: 'live translation blocks restored to dashed border', timeout: 15000 },
  );
  check(
    (await article.evaluate('getComputedStyle(document.querySelector(".tsb-translation-block")).borderTopStyle')) === 'dashed',
    'live style switch restores the dashed border',
  );

  await optionsPage.evaluate('document.querySelector(\'#optSelectionMode .seg-btn[data-mode="auto"]\').click()');
  await worker.waitFor('chrome.storage.local.get("settings").then((s) => s.settings?.selectionMode === "auto")', {
    label: 'selection mode saved from settings page',
  });
  await optionsPage.evaluate('document.querySelector(\'#optSelectionMode .seg-btn[data-mode="button"]\').click()');
  await worker.waitFor('chrome.storage.local.get("settings").then((s) => s.settings?.selectionMode === "button")', {
    label: 'selection mode restored from settings page',
  });

  // Capture the full-page settings UI for the project README.
  await optionsPage.waitFor('!document.getElementById("toast").classList.contains("show")', {
    label: 'options toast cleared before screenshot',
    timeout: 5000,
  });
  await optionsPage.send('Page.bringToFront');
  await sleep(250);
  await optionsPage.send('Emulation.setDeviceMetricsOverride', {
    width: 1180,
    height: 1200,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await sleep(250);
  {
    const shot = await optionsPage.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    fs.writeFileSync(path.join(docsDir, 'screenshot-options.png'), Buffer.from(shot.data, 'base64'));
  }
  // v1.9.3: also capture the service management sections so the restored
  // service-card / tiny-button / dialog styles are visible in the repo.
  for (const [sectionHash, fileName] of [['providers', 'screenshot-options-services.png'], ['web', 'screenshot-options-web.png']]) {
    await optionsPage.evaluate(`location.hash = '#${sectionHash}'`);
    await optionsPage.waitFor(`document.querySelector('.options-section.active')?.id === 'section-${sectionHash}'`, {
      label: `options #${sectionHash} section active for screenshot`,
    });
    await sleep(250);
    const shot = await optionsPage.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    fs.writeFileSync(path.join(docsDir, fileName), Buffer.from(shot.data, 'base64'));
  }
  await optionsPage.evaluate(`location.hash = '#general'`);
  await optionsPage.waitFor("document.querySelector('.options-section.active')?.id === 'section-general'");
  await worker.evaluate(`chrome.tabs.update(${articleTabId}, { active: true })`);
  await sleep(400);

  console.log('  options exceptions:', JSON.stringify(optionsPage.exceptions));
  console.log('  options console errors:', JSON.stringify(optionsPage.consoleErrors));
  check(optionsPage.exceptions.length === 0, `options page has uncaught exceptions: ${optionsPage.exceptions.join(' | ')}`);
  check(optionsPage.consoleErrors.length === 0, `options page has console errors: ${optionsPage.consoleErrors.join(' | ')}`);
  pass('settings page supports style cards, service dialogs and live style changes');
  optionsPage.close();
  await worker.evaluate(`chrome.tabs.remove(${optionsTabId})`).catch(() => {});
  await sleep(400);
  await panel.waitFor('document.getElementById("restorePageBtn").disabled === false', {
    label: 'article restore control still available after settings page test',
    timeout: 15000,
  });

  stage = 'restore bilingual';
  await panel.evaluate('document.getElementById("restorePageBtn").click()');
  await panel.waitFor('document.getElementById("pageStatusText").textContent.startsWith("已恢复原网页")', {
    label: 'bilingual restore status',
  });
  const afterBilingualRestore = await article.evaluate(`({
    blocks: document.querySelectorAll(".tsb-translation-block").length,
    style: !!document.getElementById("tsb-page-style"),
    text: document.body.innerText,
  })`);
  check(afterBilingualRestore.blocks === 0 && !afterBilingualRestore.style, 'bilingual restore removes blocks + injected style');
  check(afterBilingualRestore.text === beforeText, 'bilingual restore brings exact original text back');
  pass('bilingual restore works');

  stage = 'replace page translation';
  await panel.evaluate(`(() => {
    const mode = document.getElementById("pageMode");
    mode.value = "replace";
    mode.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await panel.waitFor('document.getElementById("pageMode").value === "replace"');
  await panel.evaluate('document.getElementById("translatePageBtn").click()');
  await panel.waitFor(
    `document.getElementById("pageStatusText").textContent.startsWith("已完成")`,
    { label: 'replace translation finished', timeout: 30000 },
  );
  pageStatus = await panel.evaluate('document.getElementById("pageStatusText").textContent');
  console.log('  replace status:', pageStatus);
  const replaced = await article.evaluate(`(() => ({
    p1: document.querySelector("#p1").innerText,
    strongText: document.querySelector("#p1 strong")?.textContent || null,
    blocks: document.querySelectorAll(".tsb-translation-block").length,
    code: document.querySelector("pre code").textContent,
    notranslate: document.querySelector(".notranslate").textContent,
    hidden: document.querySelector("[aria-hidden='true']").textContent,
    chinese: [...document.querySelectorAll("p")].find((p) => p.textContent.includes("已经用中文"))?.textContent || "",
    title: document.querySelector("h1").textContent,
  }))()`);
  console.log('  replace summary:', JSON.stringify(replaced));
  check(replaced.p1.startsWith('⟦中⟧ Translation helps'), 'replace mode replaces text with mocked translation');
  check(replaced.strongText === '⟦中⟧ Good tools', 'replace mode keeps inline element structure');
  check(replaced.blocks === 0, 'replace mode adds no bilingual blocks');
  check(replaced.code.includes('console.log'), 'replace mode leaves code untouched');
  check(replaced.notranslate === 'Do not translate this line.', 'replace mode leaves .notranslate untouched');
  check(replaced.hidden === 'Hidden label should not be translated.', 'replace mode leaves aria-hidden untouched');
  check(replaced.chinese.includes('这是一段已经用中文'), 'replace mode leaves Chinese paragraph untouched');
  check(replaced.title.startsWith('⟦中⟧ A Short Guide'), 'replace mode translates headings');
  pass('replace mode translates text nodes while preserving markup and exclusions');

  stage = 'restore replace';
  await panel.evaluate('document.getElementById("restorePageBtn").click()');
  await panel.waitFor('document.getElementById("pageStatusText").textContent.startsWith("已恢复原网页")');
  const afterReplaceRestore = await article.evaluate('document.body.innerText');
  check(afterReplaceRestore === beforeText, 'replace restore brings exact original text back');
  check((await article.evaluate('document.querySelectorAll(".tsb-translation-block").length')) === 0, 'no blocks after replace restore');
  pass('replace restore works');

  // Put the mode back to bilingual for a consistent stored default and close the article tab.
  await panel.evaluate(`(() => {
    const mode = document.getElementById("pageMode");
    mode.value = "bilingual";
    mode.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);

  // -------------------------------------------------------------------------
  // Screenshot translation (same path used for Edge PDF viewer / scans)
  // -------------------------------------------------------------------------

  stage = 'screenshot translation';
  await panel.evaluate(`document.querySelector('.tab-btn[data-tab="shot"]').click()`);
  await panel.waitFor('document.querySelector("#panel-shot").classList.contains("active")');
  await panel.evaluate('document.getElementById("captureBtn").click()');
  await panel.waitFor(
    'document.getElementById("shotWorkspace").classList.contains("hidden") === false && document.getElementById("shotImage").src.startsWith("data:image/png")',
    { label: 'visible tab screenshot captured', timeout: 15000 },
  );
  const shotDims = await panel.evaluate(`(() => {
    const img = document.getElementById("shotImage");
    return { w: img.naturalWidth, h: img.naturalHeight, info: document.getElementById("shotInfo").textContent };
  })()`);
  console.log('  screenshot:', JSON.stringify(shotDims));
  check(shotDims.w >= 700 && shotDims.h >= 400, 'screenshot captured at a reasonable size');
  check(shotDims.info.includes('像素'), 'screenshot info shown');

  const dragResult = await panel.evaluate(`(() => {
    const stage = document.getElementById("shotStage");
    const rect = stage.getBoundingClientRect();
    const x1 = rect.left + rect.width * 0.06;
    const y1 = rect.top + rect.height * 0.08;
    const x2 = rect.left + rect.width * 0.94;
    const y2 = rect.top + rect.height * 0.55;
    const fire = (type, x, y, buttons) => stage.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 7, pointerType: "mouse", button: 0, buttons, clientX: x, clientY: y
    }));
    fire("pointerdown", x1, y1, 1);
    fire("pointermove", (x1 + x2) / 2, (y1 + y2) / 2, 1);
    fire("pointermove", x2, y2, 1);
    fire("pointerup", x2, y2, 0);
    const box = document.getElementById("shotSelection");
    return {
      selectionHidden: box.classList.contains("hidden"),
      boxWidth: box.style.width,
      boxHeight: box.style.height,
      ocrDisabled: document.getElementById("shotOcrBtn").disabled,
    };
  })()`);
  console.log('  selection:', JSON.stringify(dragResult));
  check(!dragResult.selectionHidden && dragResult.boxWidth !== '', 'drag selection box shown');
  check(dragResult.ocrDisabled === false, 'drag selection enables OCR button');

  await panel.evaluate('document.getElementById("shotOcrBtn").click()');
  await panel.waitFor(
    'document.getElementById("shotOcrText").value.includes("Recognized line one.") && document.getElementById("shotResultText").textContent.includes("⟦中⟧ Recognized line one.")',
    { label: 'screenshot OCR + translation done', timeout: 30000 },
  );
  const shotResult = await panel.evaluate(`({
    ocr: document.getElementById("shotOcrText").value,
    text: document.getElementById("shotResultText").textContent,
    meta: document.getElementById("shotResultMeta").textContent,
    error: document.getElementById("shotResultCard").classList.contains("error"),
  })`);
  console.log('  screenshot result:', JSON.stringify(shotResult));
  check(shotResult.ocr === 'Recognized line one.\nRecognized line two.', 'OCR text filled into editable textarea');
  check(!shotResult.error && shotResult.text.includes('⟦中⟧ Recognized line two.'), 'screenshot translation displayed');
  check(visionRequests.length >= 1, 'vision OCR endpoint called');
  const visionRequest = visionRequests.at(-1);
  check(visionRequest.imageDataUrl.startsWith('data:image/jpeg;base64,'), 'cropped JPEG data URL sent to OCR');
  check(visionRequest.imageDataUrl.length > 1000, 'cropped image has content');
  check(visionRequest.imageDataUrl.length < 1200000, 'cropped image fits OCR upload limits');
  check(visionRequest.model === 'mock-vision', 'vision model used');
  check(visionRequest.textParts.some((part) => part.includes('OCR')), 'vision OCR prompt present');

  await sleep(3000);
  await panel.send('Page.bringToFront');
  await sleep(250);
  {
    const metrics = await panel.send('Page.getLayoutMetrics');
    const shotHeight = Math.min(1700, Math.ceil(metrics.cssContentSize.height) + 2);
    await panel.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: shotHeight,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(150);
    const shot = await panel.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    fs.writeFileSync(path.join(docsDir, 'screenshot-shot.png'), Buffer.from(shot.data, 'base64'));
    await panel.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
  }
  pass('screenshot capture, drag selection, OCR and translation work');

  // -------------------------------------------------------------------------
  // Edge built-in PDF viewer: scripting is blocked there, but captureVisibleTab works
  // -------------------------------------------------------------------------
  stage = 'PDF viewer screenshot capture';
  await panel.evaluate(`window.__tsbOldShotSrc = document.getElementById("shotImage").src`);
  const pdfUrl = `${baseUrl}/sample-scan.pdf`;
  const pdfTab = await worker.evaluate(`(async () => {
    const panels = await chrome.tabs.query({ url: chrome.runtime.getURL("sidepanel.html") });
    if (!panels.length) throw new Error("side panel tab not found");
    const tab = await chrome.tabs.create({ windowId: panels[0].windowId, url: ${JSON.stringify(pdfUrl)}, active: true });
    return { id: tab.id, windowId: tab.windowId };
  })()`);
  await panel.waitFor(
    'document.getElementById("pageUrl").textContent.includes("sample-scan.pdf")',
    { label: 'panel sees the PDF tab', timeout: 15000 },
  );
  await sleep(2500);
  await panel.waitFor('document.getElementById("captureBtn").disabled === false', {
    label: 'capture button enabled on PDF tab',
  });
  await panel.evaluate('document.getElementById("captureBtn").click()');
  await panel.waitFor(
    'document.getElementById("shotImage").src !== window.__tsbOldShotSrc && document.getElementById("shotImage").src.startsWith("data:image/png") && document.getElementById("shotInfo").textContent.includes("像素")',
    { label: 'PDF visible area captured', timeout: 15000 },
  );
  const pdfCapture = await panel.evaluate(`(() => {
    const img = document.getElementById("shotImage");
    return { w: img.naturalWidth, h: img.naturalHeight, info: document.getElementById("shotInfo").textContent, src: img.src };
  })()`);
  console.log('  PDF capture:', JSON.stringify({ w: pdfCapture.w, h: pdfCapture.h, info: pdfCapture.info, bytes: pdfCapture.src.length }));
  check(pdfCapture.w >= 700 && pdfCapture.h >= 400, 'PDF visible area captured at a reasonable size');
  check(pdfCapture.src !== (await panel.evaluate('window.__tsbOldShotSrc')), 'PDF capture replaces the previous screenshot');
  const pdfCaptureBytes = Buffer.from(pdfCapture.src.split(',')[1], 'base64');
  fs.writeFileSync(path.join(tmpRoot, 'pdf-capture.png'), pdfCaptureBytes);
  {
    const shot = await panel.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    fs.writeFileSync(path.join(docsDir, 'screenshot-pdf.png'), Buffer.from(shot.data, 'base64'));
  }
  pass('Edge built-in PDF viewer visible area captured (captureVisibleTab, no script injection needed)');

  await worker.evaluate(`chrome.tabs.remove(${pdfTab.id})`);
  await sleep(500);
  await worker.evaluate(`chrome.tabs.remove(${articleTabId})`);
  articleTabId = null;
  await sleep(500);

  // -------------------------------------------------------------------------
  // PDF text-layer path: copied text goes through the clipboard fallback button
  // -------------------------------------------------------------------------
  stage = 'clipboard text translation';
  await panel.evaluate(`document.querySelector('.tab-btn[data-tab="text"]').click()`);
  await panel.waitFor('document.querySelector("#panel-text").classList.contains("active")');
  const clipboardText = 'Clipboard PDF text selection test.';
  const clipboardWrite = await panel.evaluate(`(async () => {
    try { await navigator.clipboard.writeText(${JSON.stringify(clipboardText)}); return true; }
    catch (error) { return String(error); }
  })()`);
  console.log('  clipboard write:', clipboardWrite);
  check(clipboardWrite === true, 'clipboard write works in the extension page');
  await panel.evaluate('document.getElementById("readClipboardBtn").click()');
  await panel.waitFor(`document.getElementById("inputText").value === ${JSON.stringify(clipboardText)}`, {
    label: 'clipboard text filled into textarea',
    timeout: 15000,
  });
  await panel.waitFor(
    `document.getElementById("resultText").textContent === "⟦中⟧ ${clipboardText}"`,
    { label: 'clipboard text auto-translated', timeout: 15000 },
  );
  check(
    await panel.evaluate('document.getElementById("resultCard").classList.contains("error") === false'),
    'clipboard translation result card is not an error',
  );
  pass('Ctrl+C text from a PDF can be read via 「读取剪贴板」 and translated');

  // -------------------------------------------------------------------------
  // Simulated Edge PDF context-menu payload: tab.id = -1, no URL, text in selectionText
  // -------------------------------------------------------------------------
  stage = 'simulated Edge PDF context-menu selection';
  const pdfSelectionText = 'Selected PDF text from the built-in viewer.';
  await worker.evaluate(`globalThis.__tsbContextMenuClick(${JSON.stringify({
    menuItemId: 'tsb-translate-selection',
    selectionText: pdfSelectionText,
    pageUrl: 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/edge_pdf/index.html',
  })}, ${JSON.stringify({ id: -1, windowId: -1, url: '' })})`);
  await panel.waitFor(`document.getElementById("inputText").value === ${JSON.stringify(pdfSelectionText)}`, {
    label: 'PDF selection text filled into textarea',
    timeout: 15000,
  });
  await panel.waitFor(
    `document.getElementById("resultText").textContent === "⟦中⟧ ${pdfSelectionText}"`,
    { label: 'PDF selection text auto-translated', timeout: 15000 },
  );
  check(
    (await worker.evaluate(`(async () => (await chrome.storage.session.get("pendingSelection")).pendingSelection ?? null)()`)) === null,
    'PDF pending selection consumed from session storage',
  );
  check((await worker.evaluate('chrome.action.getBadgeText({})')) === '', 'action badge cleared after PDF selection');
  pass('Edge PDF context-menu payload (tab.id=-1, selectionText) translated selected text');

  // -------------------------------------------------------------------------
  // Screenshot from another tool: clipboard image -> paste -> OCR -> translate
  // -------------------------------------------------------------------------
  stage = 'paste screenshot image';
  await panel.evaluate(`document.querySelector('.tab-btn[data-tab="shot"]').click()`);
  await panel.waitFor('document.querySelector("#panel-shot").classList.contains("active")');
  const clipboardImageWrite = await panel.evaluate(`(async () => {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 360;
      canvas.height = 120;
      const context = canvas.getContext("2d");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, 360, 120);
      context.fillStyle = "#111111";
      context.font = "24px sans-serif";
      context.fillText("PASTED IMAGE 123", 20, 70);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      return true;
    } catch (error) { return String(error); }
  })()`);
  console.log('  clipboard image write:', clipboardImageWrite);
  check(clipboardImageWrite === true, 'clipboard image write works in the extension page');
  await panel.evaluate('document.getElementById("pasteShotBtn").click()');
  await panel.waitFor(
    'document.getElementById("shotInfo").textContent.includes("来自剪贴板") && document.getElementById("shotImage").naturalWidth === 360 && document.getElementById("shotImage").naturalHeight === 120',
    { label: 'pasted clipboard image loaded', timeout: 15000 },
  );
  check(
    await panel.evaluate('document.getElementById("shotOcrBtn").disabled === true'),
    'pasted image requires a selection before OCR',
  );
  await panel.evaluate('document.getElementById("shotFullBtn").click()');
  await panel.waitFor('document.getElementById("shotOcrBtn").disabled === false');
  const visionCountBeforePaste = visionRequests.length;
  await panel.evaluate('document.getElementById("shotOcrBtn").click()');
  await panel.waitFor(
    'document.getElementById("shotOcrText").value.includes("Recognized line one.") && document.getElementById("shotResultText").textContent.includes("⟦中⟧ Recognized line one.")',
    { label: 'pasted screenshot OCR + translation finished', timeout: 30000 },
  );
  check(visionRequests.length === visionCountBeforePaste + 1, 'pasted screenshot sent to OCR endpoint');
  const pastedVision = visionRequests.at(-1);
  check(
    pastedVision.imageDataUrl.startsWith('data:image/jpeg;base64,') && pastedVision.imageDataUrl.length > 500,
    'pasted image cropped and sent as JPEG',
  );
  pass('clipboard screenshot can be pasted, selected, OCRed and translated');

  // -------------------------------------------------------------------------
  // Built-in provider request/response adapters, using a mocked fetch in the SW
  // -------------------------------------------------------------------------

  stage = 'built-in provider adapters';
  const installMockFetch = `(() => {
    if (!globalThis.__tsbOrigFetch) globalThis.__tsbOrigFetch = globalThis.fetch;
    globalThis.__tsbCaptured = [];
    globalThis.fetch = async (input, init = {}) => {
      const rawUrl = typeof input === "string" ? input : input.url;
      const url = new URL(rawUrl);
      const method = init.method || "GET";
      const body = init.body ? String(init.body) : "";
      const headers = Object.assign({}, init.headers || {});
      globalThis.__tsbCaptured.push({ url: rawUrl, method, headers, body });
      let payload;
      if (url.hostname === "translate.googleapis.com") {
        const q = new URLSearchParams(body).get("q") || "";
        payload = [[["MOCKED-GOOGLE:" + q, "source", null, null, 10]], null, "en"];
      } else if (url.hostname.endsWith("deepl.com")) {
        const parsed = JSON.parse(body);
        payload = { translations: [{ text: "MOCKED-DEEPL:" + parsed.text.join("") }] };
      } else if (url.hostname === "fanyi-api.baidu.com") {
        const params = new URLSearchParams(body);
        payload = { trans_result: [{ dst: "MOCKED-BAIDU:" + (params.get("q") || "") }] };
      } else if (url.hostname === "openapi.youdao.com") {
        const params = new URLSearchParams(body);
        payload = { errorCode: "0", translation: ["MOCKED-YOUDAO:" + (params.get("q") || "")] };
      } else if (url.hostname === "api.mymemory.translated.net") {
        payload = { responseData: { translatedText: "MOCKED-MYMEMORY:" + (url.searchParams.get("q") || "") }, responseStatus: 200 };
      } else if (url.hostname === "api.ocr.space") {
        payload = { OCRExitCode: 1, IsErroredOnProcessing: false, ParsedResults: [{ ParsedText: "OCRSPACE: 识 别 文 本" }] };
      } else if (url.pathname.endsWith("/chat/completions")) {
        const parsed = JSON.parse(body);
        const user = parsed.messages && parsed.messages[parsed.messages.length - 1];
        if (user && Array.isArray(user.content)) {
          const hasImage = user.content.some((part) => part.type === "image_url");
          payload = { choices: [{ message: { content: hasImage ? "MOCKED-VISION-OCR: 视 觉 识 别\\nSECOND LINE" : "MOCKED-LLM-VISION-TEXT" } }] };
        } else {
          payload = { choices: [{ message: { content: "MOCKED-LLM:" + (user ? user.content : "") } }] };
        }
      } else if (url.hostname === "edge.microsoft.com" && url.pathname.endsWith("/translatetext")) {
        const texts = JSON.parse(body);
        payload = texts.map((text) => ({ translations: [{ text: "MOCKED-MICROSOFT:" + text }] }));
      } else if (url.pathname.endsWith("/translate")) {
        const parsed = JSON.parse(body);
        payload = { translatedText: "MOCKED-LIBRE:" + parsed.q };
      } else if (url.pathname === "/ocr" && url.port === "9003") {
        payload = {
          "0": { rec_txt: "RAPID 识 别 文 本", dt_boxes: [[0, 0], [10, 0], [10, 10], [0, 10]], score: "0.98" },
          "1": { rec_txt: "SECOND LINE", dt_boxes: [[0, 20], [40, 20], [40, 30], [0, 30]], score: "0.97" },
        };
      } else if (url.pathname === "/mock-ocr" || url.pathname === "/ocr") {
        payload = { ok: true, text: "Windows OCR 本 地 识 别", language: "zh-Hans-CN" };
      } else {
        payload = { error: "unexpected url " + rawUrl };
      }
      return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
    };
    return true;
  })()`;
  await worker.evaluate(installMockFetch);

  const callProvider = (provider, text = 'Hello', source = 'en', target = 'zh-CN') =>
    panel.evaluate(
      `chrome.runtime.sendMessage(${JSON.stringify({ type: 'TSB_TRANSLATE', text, source, target, provider })})`,
    );
  const callOcr = (provider, imageDataUrl = 'data:image/jpeg;base64,AAAA') =>
    panel.evaluate(
      `chrome.runtime.sendMessage(${JSON.stringify({ type: 'TSB_OCR', provider, imageDataUrl })})`,
    );

  // Google
  {
    const result = await callProvider({ id: 't-google', type: 'google', name: 'Google', enabled: true, config: {} });
    check(result?.ok === true && result.text === 'MOCKED-GOOGLE:Hello', `Google adapter: ${JSON.stringify(result)}`);
    const captured = (await worker.evaluate('globalThis.__tsbCaptured')).at(-1);
    const params = new URL(captured.url).searchParams;
    check(captured.method === 'POST', 'Google uses POST');
    check(params.get('client') === 'gtx' && params.get('sl') === 'en' && params.get('tl') === 'zh-CN', 'Google params');
    check(new URLSearchParams(captured.body).get('q') === 'Hello', 'Google body q');
    pass('Google free endpoint adapter');
  }
  // DeepL free + pro endpoint routing
  {
    const result = await callProvider({ id: 't-deepl', type: 'deepl', name: 'DeepL', enabled: true, config: { apiKey: 'my-key:fx', plan: 'free' } });
    check(result?.ok === true && result.text === 'MOCKED-DEEPL:Hello', `DeepL adapter: ${JSON.stringify(result)}`);
    const captured = (await worker.evaluate('globalThis.__tsbCaptured')).at(-1);
    const headers = Object.fromEntries(Object.entries(captured.headers).map(([k, v]) => [k.toLowerCase(), v]));
    check(captured.url === 'https://api-free.deepl.com/v2/translate', 'DeepL free endpoint');
    check(headers.authorization === 'DeepL-Auth-Key my-key:fx', 'DeepL auth header');
    const body = JSON.parse(captured.body);
    check(body.target_lang === 'ZH-HANS' && body.source_lang === 'EN' && body.text[0] === 'Hello', 'DeepL payload');
    const pro = await callProvider({ id: 't-deepl', type: 'deepl', name: 'DeepL', enabled: true, config: { apiKey: 'my-key', plan: 'pro' } });
    check(pro?.ok === true, 'DeepL pro result');
    const proCaptured = (await worker.evaluate('globalThis.__tsbCaptured')).at(-1);
    check(proCaptured.url === 'https://api.deepl.com/v2/translate', 'DeepL pro endpoint');
    pass('DeepL adapter (free/pro endpoints, auth, target mapping)');
  }
  // Baidu
  {
    const result = await callProvider({ id: 't-baidu', type: 'baidu', name: '百度', enabled: true, config: { appid: 'app-test', secret: 'secret-test' } });
    check(result?.ok === true && result.text === 'MOCKED-BAIDU:Hello', `Baidu adapter: ${JSON.stringify(result)}`);
    const captured = (await worker.evaluate('globalThis.__tsbCaptured')).at(-1);
    const params = new URLSearchParams(captured.body);
    check(captured.url === 'https://fanyi-api.baidu.com/api/trans/vip/translate', 'Baidu endpoint');
    check(params.get('from') === 'en' && params.get('to') === 'zh' && params.get('q') === 'Hello', 'Baidu language params');
    check(params.get('appid') === 'app-test', 'Baidu appid');
    const salt = params.get('salt');
    check(!!salt && params.get('sign') === md5('app-test' + 'Hello' + salt + 'secret-test'), 'Baidu MD5 signature');
    pass('Baidu adapter and MD5 signature');
  }
  // Youdao
  {
    const result = await callProvider({ id: 't-youdao', type: 'youdao', name: '有道', enabled: true, config: { appKey: 'youdao-key', appSecret: 'youdao-secret' } });
    check(result?.ok === true && result.text === 'MOCKED-YOUDAO:Hello', `Youdao adapter: ${JSON.stringify(result)}`);
    const captured = (await worker.evaluate('globalThis.__tsbCaptured')).at(-1);
    const params = new URLSearchParams(captured.body);
    check(captured.url === 'https://openapi.youdao.com/api', 'Youdao endpoint');
    check(params.get('from') === 'en' && params.get('to') === 'zh-CHS' && params.get('q') === 'Hello', 'Youdao language params');
    check(params.get('signType') === 'v3' && params.get('appKey') === 'youdao-key', 'Youdao signature type/key');
    const input = 'Hello';
    const expected = crypto
      .createHash('sha256')
      .update('youdao-key' + input + params.get('salt') + params.get('curtime') + 'youdao-secret', 'utf8')
      .digest('hex');
    check(params.get('sign') === expected, 'Youdao v3 SHA-256 signature');
    pass('Youdao adapter and v3 SHA-256 signature');
  }
  // LibreTranslate
  {
    const result = await callProvider({
      id: 't-libre', type: 'libre', name: 'Libre', enabled: true,
      config: { endpoint: 'https://libretranslate.example/translate', apiKey: 'lk-test' },
    });
    check(result?.ok === true && result.text === 'MOCKED-LIBRE:Hello', `Libre adapter: ${JSON.stringify(result)}`);
    const captured = (await worker.evaluate('globalThis.__tsbCaptured')).at(-1);
    const body = JSON.parse(captured.body);
    check(captured.url === 'https://libretranslate.example/translate', 'Libre endpoint');
    check(body.q === 'Hello' && body.source === 'en' && body.target === 'zh' && body.format === 'text', 'Libre payload');
    check(body.api_key === 'lk-test', 'Libre api key');
    pass('LibreTranslate adapter');
  }
  // MyMemory
  {
    const result = await callProvider({ id: 't-mm', type: 'mymemory', name: 'MyMemory', enabled: true, config: { email: 'tester@example.com' } });
    check(result?.ok === true && result.text === 'MOCKED-MYMEMORY:Hello', `MyMemory adapter: ${JSON.stringify(result)}`);
    const captured = (await worker.evaluate('globalThis.__tsbCaptured')).at(-1);
    const params = new URL(captured.url).searchParams;
    check(captured.url.startsWith('https://api.mymemory.translated.net/get?'), 'MyMemory endpoint');
    check(params.get('q') === 'Hello' && params.get('langpair') === 'en|zh-CN' && params.get('de') === 'tester@example.com', 'MyMemory params');
    const auto = await callProvider({ id: 't-mm', type: 'mymemory', name: 'MyMemory', enabled: true, config: {} }, 'Hello', 'auto', 'zh-CN');
    check(auto?.ok === false && auto.error.includes('自动检测'), 'MyMemory rejects auto source with helpful message');
    pass('MyMemory adapter (incl. auto-detect hint)');
  }
  // OpenAI-compatible
  {
    const result = await callProvider({
      id: 't-openai', type: 'openai', name: 'OpenAI-compatible', enabled: true,
      config: { baseUrl: 'https://api.deepseek.example/v1', apiKey: 'sk-test', model: 'mock-model' },
    });
    check(result?.ok === true && result.text === 'MOCKED-LLM:Hello', `OpenAI adapter: ${JSON.stringify(result)}`);
    const captured = (await worker.evaluate('globalThis.__tsbCaptured')).at(-1);
    const headers = Object.fromEntries(Object.entries(captured.headers).map(([k, v]) => [k.toLowerCase(), v]));
    check(captured.url === 'https://api.deepseek.example/v1/chat/completions', 'OpenAI-compatible endpoint');
    check(captured.method === 'POST' && headers.authorization === 'Bearer sk-test', 'OpenAI-compatible auth');
    const body = JSON.parse(captured.body);
    check(body.model === 'mock-model' && body.stream === false && body.messages.length === 2, 'OpenAI-compatible body');
    check(body.messages[0].role === 'system' && body.messages[0].content.includes('简体中文'), 'system prompt requests Chinese');
    check(body.messages[1].content === 'Hello', 'user content');
    // Messy pasted values: a Base URL without a scheme / trailing slash and an
    // API key carrying invisible zero-width characters must still work.
    const messy = await callProvider({
      id: 't-openai', type: 'openai', name: 'OpenAI-compatible', enabled: true,
      config: {
        baseUrl: '\u200Bapi.deepseek.example/v1/',
        apiKey: '\uFEFFsk-test\u200B\n',
        model: ' mock-model ',
      },
    });
    check(messy?.ok === true && messy.text === 'MOCKED-LLM:Hello', `OpenAI adapter with messy input: ${JSON.stringify(messy)}`);
    const messyCaptured = (await worker.evaluate('globalThis.__tsbCaptured')).at(-1);
    const messyHeaders = Object.fromEntries(Object.entries(messyCaptured.headers).map(([k, v]) => [k.toLowerCase(), v]));
    check(messyCaptured.url === 'https://api.deepseek.example/v1/chat/completions', 'schemeless Base URL normalizes to https');
    check(messyHeaders.authorization === 'Bearer sk-test', 'invisible characters are stripped from the API key');
    check(JSON.parse(messyCaptured.body).model === 'mock-model', 'model name is trimmed');
    pass('OpenAI-compatible adapter (URL normalization, auth, messages)');
  }
  // Microsoft Translator (free, unauthenticated Edge translatetext endpoint)
  {
    const provider = { id: 't-ms', type: 'microsoft', name: '微软翻译', enabled: true, config: {} };
    const result = await callProvider(provider, 'Compare a < b & c > d', 'en', 'zh-CN');
    check(
      result?.ok === true && result.text === 'MOCKED-MICROSOFT:Compare a < b & c > d',
      `Microsoft adapter: ${JSON.stringify(result)}`,
    );
    const captured = (await worker.evaluate('globalThis.__tsbCaptured')).at(-1);
    check(
      captured.url === 'https://edge.microsoft.com/translate/translatetext?from=en&to=zh-Hans&isEnterpriseClient=false',
      `Microsoft translatetext endpoint: ${captured.url}`,
    );
    check(captured.method === 'POST', 'Microsoft uses POST');
    const headers = Object.fromEntries(Object.entries(captured.headers).map(([k, v]) => [k.toLowerCase(), v]));
    check(
      JSON.stringify(headers) === JSON.stringify({ 'content-type': 'application/json' }),
      `Microsoft request has no API key / auth header: ${JSON.stringify(headers)}`,
    );
    check(
      JSON.parse(captured.body)[0] === 'Compare a &lt; b &amp; c &gt; d',
      'Microsoft request escapes markup characters',
    );
    const tw = await callProvider(provider, 'Hello', 'auto', 'zh-TW');
    check(tw?.ok === true && tw.text === 'MOCKED-MICROSOFT:Hello', 'Microsoft adapter works with auto source / traditional Chinese');
    const capturedTw = (await worker.evaluate('globalThis.__tsbCaptured')).at(-1);
    check(
      capturedTw.url.includes('from=&to=zh-Hant&'),
      `Microsoft language mapping (auto / zh-TW): ${capturedTw.url}`,
    );
    const batch = await panel.evaluate(
      `chrome.runtime.sendMessage(${JSON.stringify({
        type: 'TSB_TRANSLATE_BATCH',
        texts: ['Hello', 'Good morning'],
        source: 'en',
        target: 'zh-CN',
        provider,
      })})`,
    );
    check(
      batch?.ok === true &&
        Array.isArray(batch.translations) &&
        batch.translations.join('|') === 'MOCKED-MICROSOFT:Hello|MOCKED-MICROSOFT:Good morning',
      `Microsoft batch adapter: ${JSON.stringify(batch)}`,
    );
    const capturedBatch = (await worker.evaluate('globalThis.__tsbCaptured')).at(-1);
    check(
      Array.isArray(JSON.parse(capturedBatch.body)) && JSON.parse(capturedBatch.body).length === 2,
      'Microsoft batch sends all texts in one request',
    );
    pass('Microsoft free translator adapter (translatetext endpoint, language mapping, escaping, batching)');
  }
  // Missing credentials should fail cleanly before any network call.
  {
    const result = await callProvider({ id: 't-empty', type: 'deepl', name: 'DeepL', enabled: true, config: { apiKey: '', plan: 'free' } });
    check(result?.ok === false && result.error.includes('尚未配置') && result.error.includes('API Key'), 'unconfigured provider error');
    pass('unconfigured provider reports a clear error');
  }
  // OCR adapters used by screenshot translation
  {
    const result = await callOcr(
      { id: 't-ocrspace', type: 'ocrspace', name: 'OCR.space', enabled: true, config: { apiKey: 'test-ocr-key', engine: '2' } },
      'data:image/jpeg;base64,AAAA',
    );
    check(result?.ok === true && result.text === 'OCRSPACE: 识别文本', `OCR.space adapter: ${JSON.stringify(result)}`);
    const captured = (await worker.evaluate('globalThis.__tsbCaptured')).at(-1);
    const params = new URLSearchParams(captured.body);
    const headers = Object.fromEntries(Object.entries(captured.headers).map(([k, v]) => [k.toLowerCase(), v]));
    check(captured.url === 'https://api.ocr.space/parse/image' && captured.method === 'POST', 'OCR.space endpoint');
    check(headers.apikey === 'test-ocr-key', 'OCR.space api key header');
    check(params.get('base64Image') === 'data:image/jpeg;base64,AAAA', 'OCR.space base64Image');
    check(params.get('OCREngine') === '2' && params.get('scale') === 'true', 'OCR.space engine/scale');
    pass('OCR.space adapter');
  }
  {
    const image = 'data:image/jpeg;base64,AAAA';
    const result = await callOcr(
      { id: 't-vision', type: 'openaiVision', name: 'Vision', enabled: true, config: { baseUrl: 'https://api.openai.example/v1', apiKey: 'sk-vision', model: 'mock-vl', prompt: '' } },
      image,
    );
    check(
      result?.ok === true && result.text === 'MOCKED-VISION-OCR: 视觉识别\nSECOND LINE',
      `vision OCR adapter: ${JSON.stringify(result)}`,
    );
    const captured = (await worker.evaluate('globalThis.__tsbCaptured')).at(-1);
    const headers = Object.fromEntries(Object.entries(captured.headers).map(([k, v]) => [k.toLowerCase(), v]));
    const body = JSON.parse(captured.body);
    const content = body.messages[0].content;
    check(captured.url === 'https://api.openai.example/v1/chat/completions', 'vision endpoint');
    check(headers.authorization === 'Bearer sk-vision' && body.model === 'mock-vl', 'vision auth/model');
    check(Array.isArray(content) && content.some((part) => part.type === 'image_url' && part.image_url.url === image), 'vision image_url content');
    check(content.some((part) => part.type === 'text' && part.text.includes('OCR')), 'vision OCR prompt');
    pass('OpenAI-compatible vision OCR adapter');
  }
  {
    const result = await callOcr(
      { id: 't-win', type: 'windows', name: 'Windows OCR', enabled: true, config: { endpoint: 'http://127.0.0.1:17890/ocr', language: 'auto' } },
      'data:image/jpeg;base64,QUJD',
    );
    check(result?.ok === true && result.text === 'Windows OCR 本地识别', `Windows OCR adapter: ${JSON.stringify(result)}`);
    const captured = (await worker.evaluate('globalThis.__tsbCaptured')).at(-1);
    const body = JSON.parse(captured.body);
    check(captured.url === 'http://127.0.0.1:17890/ocr' && captured.method === 'POST', 'Windows OCR helper endpoint');
    check(body.image === 'QUJD' && body.mimeType === 'image/jpeg' && body.language === 'auto', 'Windows OCR helper payload');
    pass('Windows OCR helper adapter (with CJK spacing normalization)');
  }
  {
    const result = await callOcr(
      { id: 't-rapid', type: 'rapidocr', name: 'RapidOCR', enabled: true, config: { endpoint: 'http://127.0.0.1:9003/ocr' } },
      'data:image/jpeg;base64,QUJD',
    );
    check(
      result?.ok === true && result.text === 'RAPID 识别文本\nSECOND LINE',
      `RapidOCR adapter: ${JSON.stringify(result)}`,
    );
    const captured = (await worker.evaluate('globalThis.__tsbCaptured')).at(-1);
    const params = new URLSearchParams(captured.body);
    check(captured.url === 'http://127.0.0.1:9003/ocr' && captured.method === 'POST', 'RapidOCR endpoint');
    check(params.get('image_data') === 'QUJD', 'RapidOCR form base64 payload');
    pass('RapidOCR API adapter (base64 form + dict response + CJK normalization)');
  }
  {
    const result = await callOcr(
      { id: 't-ocr-empty', type: 'ocrspace', name: 'OCR.space', enabled: true, config: { apiKey: '' } },
      'data:image/jpeg;base64,AAAA',
    );
    check(result?.ok === false && result.error.includes('尚未配置') && result.error.includes('API Key'), 'unconfigured OCR error');
    pass('unconfigured OCR provider reports a clear error');
  }
  // Restore fetch in the worker.
  await worker.evaluate(`(() => { if (globalThis.__tsbOrigFetch) globalThis.fetch = globalThis.__tsbOrigFetch; return true; })()`);

  // -------------------------------------------------------------------------
  // Web selection floating ball:
  //   side panel open  -> selection goes straight to the sidebar, no inline UI
  //   side panel closed -> small "译" button (button mode) or auto bubble
  //   ball menu toggles selection translation / auto mode through storage
  // -------------------------------------------------------------------------
  stage = 'web selection ball';
  const selectionUrl = `${baseUrl}/article?selection=1`;
  const selectionTabId = await worker.evaluate(
    `(async () => { const tab = await chrome.tabs.create({ url: ${JSON.stringify(selectionUrl)}, active: true }); return tab.id; })()`,
  );
  let selectionTarget = null;
  for (let i = 0; i < 60; i += 1) {
    const targets = await listTargets();
    selectionTarget = targets.find((target) => target.type === 'page' && target.url.includes('/article?selection=1'));
    if (selectionTarget) break;
    await sleep(200);
  }
  if (!selectionTarget) throw new Error('selection test page target not found');
  const selectionPage = track(new CDP(selectionTarget.webSocketDebuggerUrl, 'selection-page'));
  await selectionPage.open();
  await selectionPage.send('Page.enable');
  await selectionPage.send('Runtime.enable');
  await selectionPage.send('Log.enable');
  await selectionPage.waitFor('document.readyState === "complete"');
  await selectionPage.waitFor(
    '!!document.getElementById("tsb-selection-ui-host") && !!document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-ball")',
    { label: 'selection ball content script loaded', timeout: 15000 },
  );
  const defaultBall = await selectionPage.evaluate(`(() => {
    const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
    const ball = sr.getElementById("tsb-ball");
    const rect = ball.getBoundingClientRect();
    const style = getComputedStyle(ball);
    return {
      w: rect.width,
      h: rect.height,
      opacity: Number(style.opacity),
      rightGap: document.documentElement.clientWidth - rect.right,
      bottomGap: document.documentElement.clientHeight - rect.bottom,
      rightOverflow: rect.right - document.documentElement.clientWidth,
      innerWidth: window.innerWidth,
      clientWidth: document.documentElement.clientWidth,
      translated: ball.dataset.translated,
      translating: ball.dataset.translating,
      checkDisplay: getComputedStyle(sr.querySelector(".tsb-ball-check")).display,
      checkSize: parseFloat(getComputedStyle(sr.querySelector(".tsb-ball-check")).width),
      checkIconSize: parseFloat(getComputedStyle(sr.querySelector(".tsb-ball-check svg")).width),
      tip: ball.dataset.tip,
    };
  })()`);
  console.log('  default ball:', JSON.stringify(defaultBall));
  check(defaultBall.w === 34 && defaultBall.h === 34, 'default floating ball is smaller (34px)');
  check(defaultBall.opacity > 0.55 && defaultBall.opacity < 0.8, 'idle floating ball is pale/translucent');
  check(
    defaultBall.rightGap >= 0 && defaultBall.rightGap <= 12,
    `default ball is fully inside the layout viewport (rightGap=${defaultBall.rightGap}, innerWidth=${defaultBall.innerWidth}, clientWidth=${defaultBall.clientWidth})`,
  );
  check(defaultBall.rightOverflow <= 0.5, 'ball is never hidden under the vertical scrollbar');
  check(
    defaultBall.bottomGap >= 110 && defaultBall.bottomGap <= 150,
    `default ball sits near the bottom-right corner, high enough for the lower shortcut rail: ${defaultBall.bottomGap}`,
  );
  check(defaultBall.translated === 'false' && defaultBall.checkDisplay === 'none', 'idle ball shows no completion check mark');
  check(defaultBall.translating === 'false', 'idle ball is not in the translating state');
  check(
    defaultBall.checkSize >= 11 && defaultBall.checkSize <= 12.5 && defaultBall.checkIconSize <= 8.5,
    `completion check mark is slightly smaller: badge ${defaultBall.checkSize}px / icon ${defaultBall.checkIconSize}px`,
  );
  check(defaultBall.tip.includes('点击翻译为简体中文'), `ball tooltip shows the target language: ${defaultBall.tip}`);
  await selectionPage.send('Emulation.setDeviceMetricsOverride', {
    width: 1120,
    height: 760,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await sleep(300);
  const ballInfo = await selectionPage.evaluate(`(() => {
    const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
    const rect = sr.getElementById("tsb-ball").getBoundingClientRect();
    return {
      w: rect.width,
      h: rect.height,
      rightGap: document.documentElement.clientWidth - rect.right,
      tip: sr.getElementById("tsb-ball").dataset.tip,
    };
  })()`);
  check(
    ballInfo.w === 34 && ballInfo.h === 34 && ballInfo.rightGap <= 12,
    'floating ball is visible and re-anchored near the right edge after a viewport resize',
  );
  // Simulate the viewport shrinking (side panel opened) and growing again (side
  // panel closed): a default, never-dragged ball must return to the right edge.
  await selectionPage.send('Emulation.setDeviceMetricsOverride', {
    width: 820,
    height: 760,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await sleep(300);
  const narrowBall = await selectionPage.evaluate(`(() => {
    const rect = document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-ball").getBoundingClientRect();
    return { rightGap: document.documentElement.clientWidth - rect.right };
  })()`);
  check(narrowBall.rightGap >= 0 && narrowBall.rightGap <= 12, 'ball stays fully visible when the viewport narrows');
  await selectionPage.send('Emulation.setDeviceMetricsOverride', {
    width: 1120,
    height: 760,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await sleep(300);
  const restoredBall = await selectionPage.evaluate(`(() => {
    const rect = document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-ball").getBoundingClientRect();
    return { rightGap: document.documentElement.clientWidth - rect.right };
  })()`);
  check(
    restoredBall.rightGap >= 0 && restoredBall.rightGap <= 12,
    'ball returns to the right edge after the viewport widens again (side panel closed)',
  );
  // A dragged position is also saved relative to the right/bottom edges, so a
  // custom-placed ball keeps its gap and follows the edge when the panel
  // opens/closes too. Simulate the stored value the drag handler writes.
  const readBallGaps = () =>
    selectionPage.evaluate(`(() => {
      const r = document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-ball").getBoundingClientRect();
      return {
        rightGap: document.documentElement.clientWidth - r.right,
        bottomGap: document.documentElement.clientHeight - r.bottom,
      };
    })()`);
  await worker.evaluate(
    'chrome.storage.local.set({ selectionBallPos: { left: 500, top: 300, right: 120, bottom: 140 } })',
  );
  await sleep(300);
  let customBall = await readBallGaps();
  check(
    Math.abs(customBall.rightGap - 120) <= 2 && Math.abs(customBall.bottomGap - 140) <= 2,
    `saved custom ball position keeps its right/bottom gaps: ${JSON.stringify(customBall)}`,
  );
  await selectionPage.send('Emulation.setDeviceMetricsOverride', {
    width: 820,
    height: 760,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await sleep(300);
  customBall = await readBallGaps();
  check(
    Math.abs(customBall.rightGap - 120) <= 2,
    `saved custom ball position moves with the right edge when the viewport narrows: ${JSON.stringify(customBall)}`,
  );
  await selectionPage.send('Emulation.setDeviceMetricsOverride', {
    width: 1120,
    height: 760,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await sleep(300);
  customBall = await readBallGaps();
  check(
    Math.abs(customBall.rightGap - 120) <= 2,
    `saved custom ball position returns near the right edge when the viewport widens: ${JSON.stringify(customBall)}`,
  );
  await worker.evaluate('chrome.storage.local.remove("selectionBallPos")');
  await sleep(350);
  const resetBall = await readBallGaps();
  check(
    resetBall.rightGap >= 0 && resetBall.rightGap <= 12,
    `removing selectionBallPos resets the ball to the default right-anchored position: ${JSON.stringify(resetBall)}`,
  );

  const selectTextInPage = async (selector) =>
    selectionPage.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
      return selection.toString().trim();
    })()`);

  const hoverBall = async () => {
    await selectionPage.evaluate(`(() => {
      const ball = document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-ball");
      ball.dispatchEvent(new PointerEvent("pointerenter", { bubbles: false, pointerType: "mouse" }));
      return true;
    })()`);
    await selectionPage.waitFor(
      'document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-panel").hidden === false',
      { label: 'floating ball menu opens on hover', timeout: 5000 },
    );
  };

  const leaveBall = async () => {
    await selectionPage.evaluate(`(() => {
      const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
      sr.getElementById("tsb-ball").dispatchEvent(new PointerEvent("pointerleave", { bubbles: false, pointerType: "mouse" }));
      return true;
    })()`);
    await selectionPage.waitFor(
      'document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-panel").hidden === true',
      { label: 'floating ball menu closes after pointer leaves', timeout: 5000 },
    );
  };

  const ballCenter = async () =>
    selectionPage.evaluate(`(() => {
      const rect = document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-ball").getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`);
  const clickBallQuickly = async () => {
    const { x, y } = await ballCenter();
    await selectionPage.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await selectionPage.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    });
    await selectionPage.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'left',
      buttons: 0,
      clickCount: 1,
    });
  };

  const p2Text = await selectTextInPage('#p2');
  check(p2Text.startsWith('When the translation appears'), 'selected article paragraph');
  await panel.waitFor(`document.getElementById("inputText").value === ${JSON.stringify(p2Text)}`, {
    label: 'selection sent to the open side panel',
    timeout: 15000,
  });
  await panel.waitFor(
    `document.getElementById("resultText").textContent === ${JSON.stringify(`⟦中⟧ ${p2Text}`)}`,
    { label: 'selection translated in the side panel', timeout: 15000 },
  );
  const inlineWithPanelOpen = await selectionPage.evaluate(`(() => {
    const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
    return { quickHidden: sr.getElementById("tsb-quick").hidden, bubbleHidden: sr.getElementById("tsb-bubble").hidden };
  })()`);
  check(inlineWithPanelOpen.quickHidden && inlineWithPanelOpen.bubbleHidden, 'no quick button/bubble while the side panel is open');
  check(
    await panel.evaluate('document.querySelector("#panel-text").classList.contains("active")'),
    'open side panel switches to its text tab for selection translation',
  );
  pass('with side panel open, selected text appears directly in the side panel (no inline UI)');

  await panel.evaluate('window.__tsbPanelTestDisconnect()');
  await sleep(500);
  const h2Text = await selectTextInPage('h2');
  await selectionPage.waitFor(
    '(() => { const sr = document.getElementById("tsb-selection-ui-host").shadowRoot; return sr.getElementById("tsb-quick").hidden === false && sr.getElementById("tsb-bubble").hidden === true; })()',
    { label: 'quick translate button shown while panel is closed', timeout: 8000 },
  );
  const quickPlacement = await selectionPage.evaluate(`(() => {
    const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
    const qr = sr.getElementById("tsb-quick").getBoundingClientRect();
    const range = window.getSelection().getRangeAt(0);
    const sel = range.getBoundingClientRect();
    return {
      quick: { left: qr.left, top: qr.top, right: qr.right, bottom: qr.bottom },
      selection: { left: sel.left, top: sel.top, right: sel.right, bottom: sel.bottom },
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    };
  })()`);
  console.log('  quick button placement:', JSON.stringify(quickPlacement));
  check(
    quickPlacement.quick.bottom <= quickPlacement.selection.top + 1,
    'v1.8.2: quick translate button sits above the selected text block',
  );
  check(
    quickPlacement.quick.left >= quickPlacement.selection.right &&
      quickPlacement.quick.left <= quickPlacement.selection.right + 16 &&
      quickPlacement.quick.right <= quickPlacement.innerWidth + 0.5,
    'v1.8.4: quick translate button sits just to the right of the selection (shifted right, still inside the viewport)',
  );
  check(
    (await panel.evaluate('document.getElementById("resultText").textContent')) === `⟦中⟧ ${p2Text}`,
    'button mode does not translate until the small button is clicked',
  );
  // Click and read the loading bubble in the same JS task, so this always sees
  // the "正在翻译" state before the (fast) mock response arrives.
  const loadingPlacement = await selectionPage.evaluate(`(() => {
    const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
    const quick = sr.getElementById("tsb-quick");
    const quickRect = quick.getBoundingClientRect();
    quick.click();
    const bubble = sr.getElementById("tsb-bubble");
    const br = bubble.getBoundingClientRect();
    return {
      quick: { left: quickRect.left, top: quickRect.top, right: quickRect.right, bottom: quickRect.bottom },
      bubble: { left: br.left, top: br.top, right: br.right, bottom: br.bottom, width: br.width, height: br.height },
      hidden: bubble.hidden,
      bodyText: sr.getElementById("tsb-bubble-body").textContent,
    };
  })()`);
  await selectionPage.waitFor(
    `(() => { const sr = document.getElementById("tsb-selection-ui-host").shadowRoot; const bubble = sr.getElementById("tsb-bubble"); return bubble.hidden === false && sr.getElementById("tsb-bubble-body").textContent === ${JSON.stringify(`⟦中⟧ ${h2Text}`)}; })()`,
    { label: 'inline bubble shows the translation', timeout: 15000 },
  );
  const bubblePlacement = await selectionPage.evaluate(`(() => {
    const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
    const br = sr.getElementById("tsb-bubble").getBoundingClientRect();
    return {
      left: br.left,
      top: br.top,
      right: br.right,
      bottom: br.bottom,
      width: br.width,
      height: br.height,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    };
  })()`);
  console.log('  bubble placement:', JSON.stringify({ loading: loadingPlacement, final: bubblePlacement }));
  check(
    !loadingPlacement.hidden && loadingPlacement.bodyText.includes('正在翻译'),
    'v1.8.2: the loading translation box appears immediately after clicking the quick button',
  );
  check(
    Math.abs(loadingPlacement.bubble.left - quickPlacement.quick.left) <= 1.5 &&
      Math.abs(loadingPlacement.bubble.top - quickPlacement.quick.top) <= 1.5,
    'v1.8.2: translation box opens with its top-left corner at the quick button position',
  );
  check(
    Math.abs(bubblePlacement.left - loadingPlacement.bubble.left) <= 0.5 &&
      Math.abs(bubblePlacement.top - loadingPlacement.bubble.top) <= 0.5,
    'v1.8.2: translation box does not jump while loading or after the translation arrives',
  );
  check(
    bubblePlacement.right >= loadingPlacement.bubble.right - 0.5 &&
      bubblePlacement.right > quickPlacement.quick.right &&
      bubblePlacement.width > quickPlacement.quick.right - quickPlacement.quick.left,
    'v1.8.2: translation box expands to the right of the original quick button',
  );
  check(
    bubblePlacement.left >= 0 &&
      bubblePlacement.top >= 0 &&
      bubblePlacement.right <= bubblePlacement.innerWidth + 0.5 &&
      bubblePlacement.bottom <= bubblePlacement.innerHeight + 0.5,
    'v1.8.2: translation box stays inside the viewport',
  );
  // v1.8.4: the translated box can be dragged around by its header without
  // closing it, re-translating or losing its content.
  const bubbleDrag = await selectionPage.evaluate(`(() => {
    const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
    const bubble = sr.getElementById("tsb-bubble");
    const head = sr.getElementById("tsb-bubble-head");
    const br = bubble.getBoundingClientRect();
    const hr = head.getBoundingClientRect();
    const startX = hr.left + Math.min(40, hr.width / 2);
    const startY = hr.top + hr.height / 2;
    const opts = (x, y, buttons) => ({
      pointerId: 77, pointerType: "mouse", isPrimary: true, button: 0, buttons,
      clientX: x, clientY: y, bubbles: true, cancelable: true,
    });
    head.dispatchEvent(new PointerEvent("pointerdown", opts(startX, startY, 1)));
    head.dispatchEvent(new PointerEvent("pointermove", opts(startX - 60, startY - 30, 1)));
    head.dispatchEvent(new PointerEvent("pointerup", opts(startX - 60, startY - 30, 0)));
    const ar = bubble.getBoundingClientRect();
    return {
      before: { left: br.left, top: br.top, width: br.width },
      after: { left: ar.left, top: ar.top, width: ar.width },
      hidden: bubble.hidden,
      bodyText: sr.getElementById("tsb-bubble-body").textContent,
      headCursor: getComputedStyle(head).cursor,
      hasGrip: !!sr.querySelector(".tsb-bubble-grip"),
    };
  })()`);
  console.log('  bubble drag:', JSON.stringify(bubbleDrag));
  check(
    Math.abs(bubbleDrag.after.left - (bubbleDrag.before.left - 60)) <= 1.5 &&
      Math.abs(bubbleDrag.after.top - (bubbleDrag.before.top - 30)) <= 1.5 &&
      Math.abs(bubbleDrag.after.width - bubbleDrag.before.width) <= 0.5,
    'v1.8.4: translation box can be dragged by its header to a new position',
  );
  check(
    bubbleDrag.hidden === false &&
      bubbleDrag.bodyText === `⟦中⟧ ${h2Text}` &&
      bubbleDrag.headCursor === 'move' &&
      bubbleDrag.hasGrip === true,
    'v1.8.4: dragging the translation box keeps it open with the same translation and shows a drag grip/cursor',
  );
  check(
    (await panel.evaluate('document.getElementById("resultText").textContent')) === `⟦中⟧ ${p2Text}`,
    'inline bubble translation does not overwrite the side panel result',
  );
  pass('with side panel closed, selection shows a top-right translate button; clicking opens a stable translation box at the button position');

  // Clear the inline bubble/selection before capturing and exercising the
  // compact floating-ball menu.
  await selectionPage.evaluate('document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-bubble-close").click()');
  await sleep(120);
  await selectionPage.evaluate('(() => { window.getSelection()?.removeAllRanges(); document.dispatchEvent(new Event("selectionchange")); return true; })()');
  await sleep(180);

  // v1.8.4: the small "译" button itself can be dragged; clicking it afterwards
  // opens the translation box at the dragged position.
  stage = 'drag selection quick button';
  // Let the short "ignore selection changes from our own UI" window expire
  // after closing/dragging the bubble before starting a fresh selection.
  await sleep(800);
  await selectionPage.evaluate('(() => { window.getSelection()?.removeAllRanges(); document.dispatchEvent(new Event("selectionchange")); return true; })()');
  await sleep(200);
  const dragQuickText = await selectTextInPage('h2');
  await selectionPage.waitFor(
    '(() => { const sr = document.getElementById("tsb-selection-ui-host").shadowRoot; return sr.getElementById("tsb-quick").hidden === false && sr.getElementById("tsb-bubble").hidden === true; })()',
    { label: 'quick button shown before the drag test', timeout: 8000 },
  );
  const quickDrag = await selectionPage.evaluate(`(() => {
    const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
    const quick = sr.getElementById("tsb-quick");
    const r = quick.getBoundingClientRect();
    const opts = (x, y, buttons) => ({
      pointerId: 55, pointerType: "mouse", isPrimary: true, button: 0, buttons,
      clientX: x, clientY: y, bubbles: true, cancelable: true,
    });
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    quick.dispatchEvent(new PointerEvent("pointerdown", opts(x, y, 1)));
    quick.dispatchEvent(new PointerEvent("pointermove", opts(x + 42, y + 20, 1)));
    quick.dispatchEvent(new PointerEvent("pointerup", opts(x + 42, y + 20, 0)));
    const nr = quick.getBoundingClientRect();
    return {
      before: { left: r.left, top: r.top },
      after: { left: nr.left, top: nr.top },
      hidden: quick.hidden,
      cursor: getComputedStyle(quick).cursor,
      title: quick.title,
    };
  })()`);
  console.log('  quick drag:', JSON.stringify(quickDrag));
  check(
    Math.abs(quickDrag.after.left - (quickDrag.before.left + 42)) <= 1.5 &&
      Math.abs(quickDrag.after.top - (quickDrag.before.top + 20)) <= 1.5 &&
      quickDrag.hidden === false,
    'v1.8.4: selection quick button can be dragged with the mouse',
  );
  check(
    quickDrag.cursor === 'grab' && quickDrag.title.includes('可按住拖动'),
    'v1.8.4: quick button shows a drag cursor and a drag hint',
  );
  await sleep(80);
  await selectionPage.evaluate('document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-quick").click()');
  await selectionPage.waitFor(
    `(() => { const sr = document.getElementById("tsb-selection-ui-host").shadowRoot; const bubble = sr.getElementById("tsb-bubble"); return bubble.hidden === false && sr.getElementById("tsb-bubble-body").textContent === ${JSON.stringify(`⟦中⟧ ${dragQuickText}`)}; })()`,
    { label: 'dragged quick button still translates when clicked', timeout: 15000 },
  );
  const draggedAnchor = await selectionPage.evaluate(`(() => {
    const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
    const br = sr.getElementById("tsb-bubble").getBoundingClientRect();
    return { left: br.left, top: br.top, hidden: sr.getElementById("tsb-bubble").hidden };
  })()`);
  check(
    draggedAnchor.hidden === false &&
      Math.abs(draggedAnchor.left - quickDrag.after.left) <= 1.5 &&
      Math.abs(draggedAnchor.top - quickDrag.after.top) <= 1.5,
    `v1.8.4: translation box opens at the dragged quick button position: ${JSON.stringify(draggedAnchor)}`,
  );
  pass('selection quick button and translation box can be dragged');
  await selectionPage.evaluate('document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-bubble-close").click()');
  await sleep(120);
  await selectionPage.evaluate('(() => { window.getSelection()?.removeAllRanges(); document.dispatchEvent(new Event("selectionchange")); return true; })()');
  await sleep(180);

  // Floating-ball icon layout: the main translate ball is the 2nd of five
  // vertically arranged icons — the sidebar icon above it, and display mode /
  // selection bubble / settings below it. Icon-only, with status tooltips.
  await hoverBall();
  const ballUi = await selectionPage.evaluate(`(() => {
    const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
    const sideRail = sr.getElementById("tsb-rail-side");
    const lowerRail = sr.getElementById("tsb-panel");
    const buttons = [...sr.querySelectorAll(".tsb-rail-btn")];
    const ball = sr.getElementById("tsb-ball");
    const sideRect = sideRail.getBoundingClientRect();
    const lowerRect = lowerRail.getBoundingClientRect();
    const ballRect = ball.getBoundingClientRect();
    const tops = buttons.map((b) => b.getBoundingClientRect().top);
    const pseudo = (el) => getComputedStyle(el, "::after").content;
    return {
      ids: buttons.map((b) => b.id),
      tips: buttons.map((b) => b.dataset.tip),
      pseudoTips: buttons.map((b) => pseudo(b)),
      ballPseudoTip: pseudo(ball),
      ballTip: ball.dataset.tip,
      hasHeader: !!sr.querySelector(".tsb-panel-head") || !!sr.getElementById("tsb-panel-close"),
      sideAboveBall: sideRect.bottom <= ballRect.top + 1,
      lowerBelowBall: lowerRect.top >= ballRect.bottom - 1,
      ballIsSecond: sideRect.top < ballRect.top && ballRect.bottom < lowerRect.top,
      lowerVertical: lowerRect.height > lowerRect.width,
      verticalOrder: tops.every((top, index) => index === 0 || top > tops[index - 1]),
      sideButtons: sideRail.querySelectorAll(".tsb-rail-btn").length,
      lowerButtons: lowerRail.querySelectorAll(".tsb-rail-btn").length,
      buttonsCount: buttons.length,
      icons: buttons.every((b) => !!b.querySelector("svg")),
      ballHasIcon: !!ball.querySelector("svg.tsb-ball-icon"),
      ballIconSize: parseFloat(getComputedStyle(ball.querySelector("svg.tsb-ball-icon")).width),
      enabledState: sr.getElementById("tsb-enabled").dataset.state,
      mode: sr.getElementById("tsb-mode").dataset.mode,
    };
  })()`);
  console.log('  ball rail:', JSON.stringify(ballUi));
  check(
    ballUi.ids.join(',') === 'tsb-open-sidepanel,tsb-mode,tsb-enabled,tsb-open-settings',
    'the five shortcuts are ordered 侧边栏 → 网页翻译(主球) → 显示模式 → 划词气泡 → 设置',
  );
  check(ballUi.hasHeader === false, 'expanded ball rail has no title row');
  check(
    ballUi.buttonsCount === 4 && ballUi.sideButtons === 1 && ballUi.lowerButtons === 3 && ballUi.icons && ballUi.ballHasIcon,
    'rail shortcuts and the main ball are icon-only (1 sidebar icon + main ball + 3 lower icons)',
  );
  check(
    ballUi.sideAboveBall && ballUi.lowerBelowBall && ballUi.ballIsSecond && ballUi.lowerVertical && ballUi.verticalOrder,
    'the main translate icon is the 2nd of 5 vertically arranged icons: sidebar above it, display mode / selection bubble / settings below it',
  );
  check(
    ballUi.ballIconSize >= 19.5 && ballUi.ballIconSize <= 21,
    `the inner logo of the floating ball is larger without changing the 34px ball: ${ballUi.ballIconSize}px`,
  );
  check(ballUi.tips[0] === '侧边栏 · 点击打开', `sidebar tooltip: ${ballUi.tips[0]}`);
  check(ballUi.tips[1] === '显示模式 · 双语对照', `mode tooltip shows the current state: ${ballUi.tips[1]}`);
  check(ballUi.tips[2] === '划词气泡 · 开', `selection bubble tooltip shows the current state: ${ballUi.tips[2]}`);
  check(ballUi.tips[3] === '设置', 'settings tooltip');
  check(
    ballUi.pseudoTips.every((text, index) => text.includes(ballUi.tips[index])),
    'each icon tooltip text is wired to its CSS hover tooltip',
  );
  check(
    ballUi.ballPseudoTip.includes('网页翻译') && ballUi.ballTip.includes('点击翻译为简体中文'),
    'main ball tooltip describes the web-translate action and the configured target language',
  );
  {
    // Show a real tooltip in the README screenshot by hovering the mode icon.
    const modeCenter = await selectionPage.evaluate(`(() => {
      const rect = document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-mode").getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`);
    await selectionPage.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: modeCenter.x, y: modeCenter.y });
    await sleep(300);
    const tooltipOpacity = await selectionPage.evaluate(
      'getComputedStyle(document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-mode"), "::after").opacity',
    );
    check(Number(tooltipOpacity) > 0.5, 'hovering an icon reveals its status tooltip');
    const shot = await selectionPage.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    fs.writeFileSync(path.join(docsDir, 'screenshot-ball-menu.png'), Buffer.from(shot.data, 'base64'));
    await selectionPage.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 20, y: 20 });
    // The rail was opened with a synthetic pointerenter, so also send the
    // matching pointerleave (the real mouse never entered the ball itself).
    await selectionPage.evaluate(
      'document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-ball").dispatchEvent(new PointerEvent("pointerleave", { bubbles: false, pointerType: "mouse" }))',
    );
    await selectionPage.waitFor(
      'document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-panel").hidden === true',
      { label: 'floating ball rail closes after pointer leaves it', timeout: 5000 },
    );
  }
  await hoverBall();
  // Regression: hide the rail while the pointer is over one of its icons
  // (hidden elements do not reliably fire pointerleave); the next hover-leave
  // must still close it.
  await selectionPage.evaluate(`(() => {
    const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
    sr.getElementById("tsb-panel").dispatchEvent(new PointerEvent("pointerenter", { bubbles: false, pointerType: "mouse" }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    return true;
  })()`);
  await selectionPage.waitFor(
    'document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-panel").hidden === true',
    { label: 'floating ball rail hides on Escape while the pointer is over it' },
  );
  await hoverBall();
  await leaveBall();
  pass('hover-leave still closes the rail after the pointer had been over an icon');
  await hoverBall();
  // The display-mode icon cycles bilingual <-> only-translation; its tooltip
  // reports the active state.
  await selectionPage.evaluate('document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-mode").click()');
  await worker.waitFor('chrome.storage.local.get("settings").then((s) => s.settings?.pageMode === "replace")', {
    label: 'page mode saved from ball rail',
    timeout: 8000,
  });
  const modeAfterCycle = await selectionPage.evaluate(`(() => {
    const button = document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-mode");
    return { mode: button.dataset.mode, tip: button.dataset.tip };
  })()`);
  check(
    modeAfterCycle.mode === 'replace' && modeAfterCycle.tip === '显示模式 · 仅译文',
    `mode icon reflects only-translation mode in its state and tooltip: ${JSON.stringify(modeAfterCycle)}`,
  );
  // Re-rendering the page in the new mode briefly disables the mode icon;
  // wait until the rendering finished before clicking it again.
  await selectionPage.waitFor(
    'document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-mode").disabled === false',
    { label: 'mode icon is re-enabled after the only-translation rendering', timeout: 20000 },
  );
  await selectionPage.evaluate('document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-mode").click()');
  await worker.waitFor('chrome.storage.local.get("settings").then((s) => s.settings?.pageMode === "bilingual")', {
    label: 'bilingual mode restored from ball rail',
  });
  await selectionPage.evaluate('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
  await selectionPage.waitFor(
    'document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-panel").hidden === true',
    { label: 'floating ball rail closes with Escape' },
  );
  await sleep(850);

  // Selection auto mode still works (configured from the settings page).
  await worker.evaluate('chrome.storage.local.get("settings").then((s) => chrome.storage.local.set({ settings: { ...(s.settings || {}), selectionMode: "auto" } }))');
  await sleep(300);
  await selectTextInPage('#p2');
  await selectionPage.waitFor(
    `(() => { const sr = document.getElementById("tsb-selection-ui-host").shadowRoot; const bubble = sr.getElementById("tsb-bubble"); return bubble.hidden === false && sr.getElementById("tsb-bubble-body").textContent === ${JSON.stringify(`⟦中⟧ ${p2Text}`)} && sr.getElementById("tsb-quick").hidden === true; })()`,
    { label: 'auto mode shows translated bubble without a click', timeout: 15000 },
  );
  pass('selection auto mode still works when configured from the settings page');
  await worker.evaluate('chrome.storage.local.get("settings").then((s) => chrome.storage.local.set({ settings: { ...(s.settings || {}), selectionMode: "button" } }))');
  await sleep(250);
  await selectionPage.evaluate('(() => { window.getSelection()?.removeAllRanges(); document.dispatchEvent(new Event("selectionchange")); return true; })()');
  await sleep(180);

  // v1.8.3: the default selection shortcut is a double tap of Space. It starts
  // the translation bubble for the current selection without scrolling the page.
  stage = 'selection shortcut (double Space)';
  await worker.evaluate('chrome.storage.local.get("settings").then((s) => chrome.storage.local.set({ settings: { ...(s.settings || {}), selectionMode: "button", selectionShortcut: "double-space", selectionShortcutEnabled: true } }))');
  await sleep(250);
  await selectionPage.evaluate('window.scrollTo(0, 0)');
  await sleep(150);
  const shortcutH2Text = await selectTextInPage('h2');
  await selectionPage.waitFor(
    '(() => { const sr = document.getElementById("tsb-selection-ui-host").shadowRoot; return sr.getElementById("tsb-quick").hidden === false && sr.getElementById("tsb-bubble").hidden === true; })()',
    { label: 'quick button shown before the shortcut test', timeout: 8000 },
  );
  const scrollBeforeShortcut = await selectionPage.evaluate('window.scrollY');
  const pressCdpKey = async (key, code, vk, modifiers = 0) => {
    await selectionPage.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers,
    });
    await selectionPage.send('Input.dispatchKeyEvent', {
      type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers,
    });
  };
  await pressCdpKey(' ', 'Space', 32);
  await pressCdpKey(' ', 'Space', 32);
  await selectionPage.waitFor(
    `(() => { const sr = document.getElementById("tsb-selection-ui-host").shadowRoot; const bubble = sr.getElementById("tsb-bubble"); return bubble.hidden === false && sr.getElementById("tsb-bubble-body").textContent === ${JSON.stringify(`⟦中⟧ ${shortcutH2Text}`)}; })()`,
    { label: 'double-space shortcut shows the translated bubble', timeout: 15000 },
  );
  const shortcutAfterSpace = await selectionPage.evaluate(`(() => {
    const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
    const bubble = sr.getElementById("tsb-bubble");
    return {
      scrollY: window.scrollY,
      quickHidden: sr.getElementById("tsb-quick").hidden,
      bubbleHidden: bubble.hidden,
      bodyText: sr.getElementById("tsb-bubble-body").textContent,
    };
  })()`);
  console.log('  double-space shortcut:', JSON.stringify(shortcutAfterSpace));
  check(
    shortcutAfterSpace.bubbleHidden === false && shortcutAfterSpace.bodyText === `⟦中⟧ ${shortcutH2Text}`,
    'v1.8.3: default shortcut (double-tap Space) starts the selection bubble translation',
  );
  check(
    shortcutAfterSpace.scrollY === scrollBeforeShortcut,
    `v1.8.3: the double-space shortcut does not scroll the page (scrollY ${scrollBeforeShortcut} → ${shortcutAfterSpace.scrollY})`,
  );
  pass('selection translation shortcut works with the default double-space binding');

  // v1.8.3: a custom chord recorded in the settings page also triggers the
  // bubble translation for the current selection.
  stage = 'selection shortcut (custom chord)';
  await selectionPage.evaluate(`(() => {
    const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
    if (!sr.getElementById("tsb-bubble").hidden) sr.getElementById("tsb-bubble-close").click();
    return true;
  })()`);
  await sleep(150);
  await selectionPage.evaluate('(() => { window.getSelection()?.removeAllRanges(); document.dispatchEvent(new Event("selectionchange")); return true; })()');
  await sleep(200);
  await worker.evaluate('chrome.storage.local.get("settings").then((s) => chrome.storage.local.set({ settings: { ...(s.settings || {}), selectionShortcut: "alt+keyd" } }))');
  await sleep(250);
  const shortcutP1Text = await selectTextInPage('#p1');
  await selectionPage.waitFor(
    '(() => { const sr = document.getElementById("tsb-selection-ui-host").shadowRoot; return sr.getElementById("tsb-quick").hidden === false && sr.getElementById("tsb-bubble").hidden === true; })()',
    { label: 'quick button shown before the custom shortcut test', timeout: 8000 },
  );
  const scrollBeforeChord = await selectionPage.evaluate('window.scrollY');
  await selectionPage.send('Input.dispatchKeyEvent', {
    type: 'rawKeyDown', key: 'Alt', code: 'AltLeft', windowsVirtualKeyCode: 18, nativeVirtualKeyCode: 18,
  });
  await selectionPage.send('Input.dispatchKeyEvent', {
    type: 'rawKeyDown', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68, nativeVirtualKeyCode: 68, modifiers: 1,
  });
  await selectionPage.send('Input.dispatchKeyEvent', {
    type: 'keyUp', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68, nativeVirtualKeyCode: 68, modifiers: 1,
  });
  await selectionPage.send('Input.dispatchKeyEvent', {
    type: 'keyUp', key: 'Alt', code: 'AltLeft', windowsVirtualKeyCode: 18, nativeVirtualKeyCode: 18,
  });
  await selectionPage.waitFor(
    `(() => { const sr = document.getElementById("tsb-selection-ui-host").shadowRoot; const bubble = sr.getElementById("tsb-bubble"); return bubble.hidden === false && sr.getElementById("tsb-bubble-body").textContent === ${JSON.stringify(`⟦中⟧ ${shortcutP1Text}`)}; })()`,
    { label: 'Alt+D shortcut shows the translated bubble', timeout: 15000 },
  );
  const shortcutAfterChord = await selectionPage.evaluate(`(() => {
    const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
    return { bubbleHidden: sr.getElementById("tsb-bubble").hidden, scrollY: window.scrollY };
  })()`);
  check(
    shortcutAfterChord.bubbleHidden === false && shortcutAfterChord.scrollY === scrollBeforeChord,
    'v1.8.3: recorded chord shortcut (Alt+D) starts the selection bubble translation',
  );
  pass('custom selection shortcut chord works');

  // Restore the default shortcut for the remaining tests.
  await selectionPage.evaluate(`(() => {
    const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
    if (!sr.getElementById("tsb-bubble").hidden) sr.getElementById("tsb-bubble-close").click();
    return true;
  })()`);
  await sleep(120);
  await selectionPage.evaluate('(() => { window.getSelection()?.removeAllRanges(); document.dispatchEvent(new Event("selectionchange")); return true; })()');
  await worker.evaluate('chrome.storage.local.get("settings").then((s) => chrome.storage.local.set({ settings: { ...(s.settings || {}), selectionShortcut: "double-space", selectionShortcutEnabled: true, selectionMode: "button" } }))');
  await selectionPage.evaluate('window.scrollTo(0, 0)');
  await sleep(250);

  await hoverBall();
  await selectionPage.evaluate(`document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-enabled").click()`);
  await worker.waitFor('chrome.storage.local.get("settings").then((s) => s.settings?.selectionEnabled === false)', {
    label: 'selection translation disabled in settings',
    timeout: 8000,
  });
  check(
    await selectionPage.evaluate(
      'document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-enabled").dataset.state === "off" && document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-enabled").dataset.tip === "划词气泡 · 关"',
    ),
    'selection bubble icon state and tooltip reflect the disabled switch',
  );
  await selectionPage.waitFor(
    '(() => { const sr = document.getElementById("tsb-selection-ui-host").shadowRoot; return sr.getElementById("tsb-quick").hidden === true && sr.getElementById("tsb-bubble").hidden === true; })()',
    { label: 'inline UI cleared when selection translation is disabled' },
  );
  const resultBeforeDisabledSelection = await panel.evaluate('document.getElementById("resultText").textContent');
  await selectTextInPage('h2');
  await sleep(650);
  const inlineWhenDisabled = await selectionPage.evaluate(`(() => {
    const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
    return { quickHidden: sr.getElementById("tsb-quick").hidden, bubbleHidden: sr.getElementById("tsb-bubble").hidden };
  })()`);
  check(inlineWhenDisabled.quickHidden && inlineWhenDisabled.bubbleHidden, 'disabled selection translation shows no inline UI');
  check(
    (await panel.evaluate('document.getElementById("resultText").textContent')) === resultBeforeDisabledSelection,
    'disabled selection translation does not call the translation service',
  );
  pass('floating ball master switch disables selection translation');

  // Restore defaults for the remaining checks and reconnect the panel port.
  await selectionPage.evaluate(`document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-enabled").click()`);
  await worker.waitFor('chrome.storage.local.get("settings").then((s) => s.settings?.selectionEnabled === true)', {
    label: 'selection translation re-enabled',
  });
  // A selectionBall quick menu no longer has an auto-mode checkbox; it is
  // configured in the full settings page and restored above.
  await selectionPage.evaluate('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
  await selectionPage.waitFor(
    'document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-panel").hidden === true',
    { label: 'floating ball rail closes after the selection switch test' },
  );
  await sleep(200);

  // -------------------------------------------------------------------------
  // Whole-page translation from the floating ball, using an OpenAI-compatible
  // endpoint. Eight article paragraphs must be grouped into one batch request.
  // -------------------------------------------------------------------------
  stage = 'batched page translation via floating ball';
  const latestProviders = await worker.evaluate('chrome.storage.local.get("providers").then((s) => s.providers || [])');
  if (!latestProviders.some((provider) => provider.id === 'e2e-openai')) {
    latestProviders.unshift({
      id: 'e2e-openai',
      type: 'openai',
      name: '本地模拟 OpenAI 翻译',
      enabled: true,
      config: {
        baseUrl: `${baseUrl}/v1`,
        apiKey: 'test-key',
        model: 'mock-chat',
        systemPrompt: '',
      },
    });
    await worker.evaluate(`chrome.storage.local.set({ providers: ${JSON.stringify(latestProviders)} })`);
  }
  await worker.evaluate(`chrome.storage.local.get("settings").then((s) => chrome.storage.local.set({
    settings: {
      ...(s.settings || {}),
      providerId: "e2e-openai",
      pageMode: "bilingual",
      pageStyle: "dashed-border",
      selectionEnabled: true,
      selectionMode: "button",
    },
  }))`);
  await sleep(450);
  const llmBeforePage = llmTextRequests.length;
  await hoverBall();
  await selectionPage.waitFor(
    'document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-ball").dataset.tip === "网页翻译 · 点击翻译为简体中文"',
    { label: 'ball tooltip is ready to translate into the configured target language' },
  );
  await selectionPage.evaluate('document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-ball").click()');
  await selectionPage.waitFor(
    '(() => { const sr = document.getElementById("tsb-selection-ui-host").shadowRoot; const ball = sr.getElementById("tsb-ball"); const style = getComputedStyle(ball); return ball.dataset.translating === "true" && ball.dataset.translated === "false" && getComputedStyle(sr.querySelector(".tsb-ball-check")).display !== "none" && style.filter.includes("grayscale") && ball.dataset.tip === "网页翻译 · 正在翻译…"; })()',
    { label: 'during translation the ball is greyed with the check mark already visible', timeout: 10000 },
  );
  pass('while translating the ball is greyed out but already shows the completion check mark');
  await selectionPage.waitFor('document.querySelectorAll(".tsb-translation-block").length === 8', {
    label: 'page translation from the main floating ball finished',
    timeout: 30000,
  });
  await selectionPage.waitFor(
    '(() => { const sr = document.getElementById("tsb-selection-ui-host").shadowRoot; const ball = sr.getElementById("tsb-ball"); return ball.dataset.translated === "true" && getComputedStyle(sr.querySelector(".tsb-ball-check")).display !== "none" && ball.dataset.tip === "网页翻译 · 点击显示原文"; })()',
    { label: 'ball shows the translated state with its check mark and restore tooltip', timeout: 8000 },
  );
  pass('after translation the main ball turns into its active state with a check mark');
  const pageBatchRequests = llmTextRequests.slice(llmBeforePage);
  console.log('  page batch requests:', JSON.stringify(pageBatchRequests.map((request) => ({ batch: request.batch?.length || 0 }))));
  check(pageBatchRequests.length === 1, `one OpenAI-compatible request expected for 8 paragraphs, got ${pageBatchRequests.length}`);
  check(
    Array.isArray(pageBatchRequests[0].batch) && pageBatchRequests[0].batch.length === 8,
    'OpenAI-compatible batch contains all 8 paragraphs',
  );
  check(
    await selectionPage.evaluate(
      '[...document.querySelectorAll(".tsb-translation-block")].every((block) => block.dataset.tsbStyle === "dashed-border")',
    ),
    'page translation uses dashed-border as the default style',
  );
  pass('floating ball page translation batches paragraphs and uses the default dashed style');

  // -------------------------------------------------------------------------
  // Live display-mode switch from the floating ball, followed by restore.
  // -------------------------------------------------------------------------
  stage = 'ball display mode switch and restore';
  await hoverBall();
  await selectionPage.waitFor(
    'document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-ball").dataset.tip === "网页翻译 · 点击显示原文"',
    { label: 'main ball tooltip shows the restore action after translation', timeout: 8000 },
  );
  await selectionPage.evaluate('document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-mode").click()');
  await worker.waitFor('chrome.storage.local.get("settings").then((s) => s.settings?.pageMode === "replace")', {
    label: 'only-translation mode applied from ball rail',
  });
  await selectionPage.waitFor(
    `document.querySelectorAll(".tsb-translation-block").length === 0 && document.querySelector("#p1").textContent.startsWith("⟦中⟧ Translation helps")`,
    { label: 'live switch to only-translation mode', timeout: 30000 },
  );
  const llmAfterReplace = llmTextRequests.length;
  await selectionPage.evaluate('document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-mode").click()');
  await worker.waitFor('chrome.storage.local.get("settings").then((s) => s.settings?.pageMode === "bilingual")', {
    label: 'bilingual mode re-applied from ball rail',
  });
  await selectionPage.waitFor('document.querySelectorAll(".tsb-translation-block").length === 8', {
    label: 'live switch back to bilingual mode',
    timeout: 30000,
  });
  const llmAfterBilingual = llmTextRequests.length;
  check(llmAfterBilingual === llmAfterReplace, 'switching back to bilingual reuses cached translations without new model requests');
  await selectionPage.waitFor(
    'document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-ball").dataset.tip === "网页翻译 · 点击显示原文"',
    { label: 'main ball returns to the restore tooltip', timeout: 8000 },
  );
  await selectionPage.evaluate('document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-ball").click()');
  await selectionPage.waitFor(
    'document.querySelectorAll(".tsb-translation-block").length === 0 && document.querySelector("#p1").textContent.includes("Translation helps people understand ideas across languages.")',
    { label: 'page restored from the main floating ball', timeout: 15000 },
  );
  await selectionPage.waitFor(
    '(() => { const sr = document.getElementById("tsb-selection-ui-host").shadowRoot; const ball = sr.getElementById("tsb-ball"); return ball.dataset.tip === "网页翻译 · 点击翻译为简体中文" && ball.dataset.translated === "false" && ball.dataset.translating === "false" && getComputedStyle(sr.querySelector(".tsb-ball-check")).display === "none"; })()',
    { label: 'ball returns to the idle state after restore', timeout: 8000 },
  );
  pass('floating ball rail switches bilingual/only-translation modes and the main ball restores the page');

  // -------------------------------------------------------------------------
  // Persistent translation cache: translate once, reload the page, click the
  // ball again and the translations appear from chrome.storage.local without
  // any new model/API requests.
  // -------------------------------------------------------------------------
  stage = 'persistent translation cache across reload';
  await worker.waitFor(
    'chrome.storage.local.get("tsbPageCacheIndex").then((s) => Array.isArray(s.tsbPageCacheIndex) && s.tsbPageCacheIndex.length > 0)',
    { label: 'page translation cache persisted in extension storage', timeout: 8000 },
  );
  const requestsBeforeReload = llmTextRequests.length;
  const cachedEntries = await worker.evaluate(`chrome.storage.local.get(null).then((all) => {
    const key = Object.keys(all).find((name) => name.startsWith("tsbPageCache:") && name.includes("/article?selection=1"));
    const record = key ? all[key] : null;
    return record && record.entries ? Object.keys(record.entries).length : 0;
  })`);
  check(cachedEntries >= 8, `page cache stored all 8 translated paragraphs (got ${cachedEntries})`);
  await selectionPage.send('Page.reload', { ignoreCache: true });
  await selectionPage.waitFor('document.readyState === "complete"', { label: 'selection page reloaded' });
  await selectionPage.waitFor(
    '!!document.getElementById("tsb-selection-ui-host") && !!document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-ball")',
    { label: 'floating ball re-injected after page reload', timeout: 15000 },
  );
  await selectionPage.waitFor(
    'document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-ball").dataset.tip === "网页翻译 · 点击翻译为简体中文"',
    { label: 'reloaded floating ball is idle again', timeout: 8000 },
  );
  await selectionPage.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 20, y: 20 });
  await sleep(350);
  const cacheClickStartedAt = Date.now();
  await clickBallQuickly();
  await selectionPage.waitFor('document.querySelectorAll(".tsb-translation-block").length === 8', {
    label: 'translated overlays appear from cache after reload',
    timeout: 15000,
  });
  const cacheClickElapsed = Date.now() - cacheClickStartedAt;
  console.log('  cached translation appeared in', cacheClickElapsed, 'ms');
  check(cacheClickElapsed < 5000, `cached translation appears quickly after reload (${cacheClickElapsed}ms)`);
  const requestsAfterReload = llmTextRequests.length;
  check(
    requestsAfterReload === requestsBeforeReload,
    `refresh + translate reuses the persistent cache without new API requests (before=${requestsBeforeReload}, after=${requestsAfterReload})`,
  );
  await selectionPage.waitFor(
    '(() => { const sr = document.getElementById("tsb-selection-ui-host").shadowRoot; const ball = sr.getElementById("tsb-ball"); return ball.dataset.translated === "true" && getComputedStyle(sr.querySelector(".tsb-ball-check")).display !== "none"; })()',
    { label: 'ball shows the completion check mark after cached translation', timeout: 8000 },
  );
  pass('refreshing the page and clicking the ball again applies cached translations without new API requests');
  await clickBallQuickly();
  await selectionPage.waitFor(
    'document.querySelectorAll(".tsb-translation-block").length === 0 && document.querySelector("#p1").textContent.includes("Translation helps people understand ideas across languages.")',
    { label: 'cached translation is restored by the second click', timeout: 15000 },
  );
  await selectionPage.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 20, y: 20 });
  await sleep(420);
  pass('the restored page is back to its original text after the cached translation');

  // -------------------------------------------------------------------------
  // A direct click on the ball (without opening the rail) toggles whole-page
  // translation: translate when the page is original, restore once translated.
  // Real CDP mouse events are used so the pointerdown/pointerup/click sequence
  // matches a user's quick click even though hovering would open the rail.
  // -------------------------------------------------------------------------
  stage = 'floating ball direct click toggles page translation';
  const mouseMovedAway = await selectionPage.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: 20,
    y: 20,
  }).then(() => true);
  await sleep(420);
  await clickBallQuickly();
  await selectionPage.waitFor('document.querySelectorAll(".tsb-translation-block").length === 8', {
    label: 'direct ball click translates the whole page',
    timeout: 30000,
  });
  check(
    await selectionPage.evaluate(
      'document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-panel").hidden === true',
    ),
    'direct ball click translates the page without leaving the shortcut rail open',
  );
  await selectionPage.waitFor(
    '(() => { const sr = document.getElementById("tsb-selection-ui-host").shadowRoot; const ball = sr.getElementById("tsb-ball"); return ball.dataset.tip === "网页翻译 · 点击显示原文" && ball.dataset.translated === "true" && getComputedStyle(sr.querySelector(".tsb-ball-check")).display !== "none"; })()',
    { label: 'ball shows active/check-mark state after the direct click', timeout: 8000 },
  );
  pass('a direct click on the floating ball translates the page');
  await clickBallQuickly();
  await selectionPage.waitFor(
    'document.querySelectorAll(".tsb-translation-block").length === 0 && document.querySelector("#p1").textContent.includes("Translation helps people understand ideas across languages.")',
    { label: 'second direct ball click restores the page', timeout: 15000 },
  );
  await selectionPage.waitFor(
    '(() => { const sr = document.getElementById("tsb-selection-ui-host").shadowRoot; const ball = sr.getElementById("tsb-ball"); return ball.dataset.tip === "网页翻译 · 点击翻译为简体中文" && ball.dataset.translated === "false" && ball.dataset.translating === "false" && getComputedStyle(sr.querySelector(".tsb-ball-check")).display === "none"; })()',
    { label: 'ball returns to the idle state after the second click', timeout: 8000 },
  );
  if (!mouseMovedAway) throw new Error('mouse move away from the ball failed');
  await selectionPage.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 20, y: 20 });
  await sleep(420);
  pass('a second direct click on the floating ball restores the page');

  // -------------------------------------------------------------------------
  // "设置" opens the full-page settings UI.
  // -------------------------------------------------------------------------
  stage = 'ball settings action';
  await hoverBall();
  await selectionPage.evaluate('document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-open-settings").click()');
  let ballOptionsTab = null;
  for (let i = 0; i < 50; i += 1) {
    ballOptionsTab = await worker.evaluate(`chrome.tabs.query({ active: true, lastFocusedWindow: true }).then((tabs) => {
      const tab = tabs[0];
      return tab ? { id: tab.id, url: tab.url || "" } : null;
    })`);
    if (ballOptionsTab?.url.includes('/options.html')) break;
    await sleep(200);
  }
  check(ballOptionsTab?.url.includes('/options.html'), `settings item opens options page: ${JSON.stringify(ballOptionsTab)}`);
  if (ballOptionsTab?.id != null && ballOptionsTab.url.includes('/options.html')) {
    await worker.evaluate(`chrome.tabs.remove(${ballOptionsTab.id})`).catch(() => {});
    await worker.evaluate(`chrome.tabs.update(${selectionTabId}, { active: true })`).catch(() => {});
    await sleep(500);
  }
  pass('floating ball settings action opens the full settings page');

  // -------------------------------------------------------------------------
  // The sidebar icon opens the real side panel through the user-gesture-
  // activated API when it is closed, and closes it again when it is open.
  // -------------------------------------------------------------------------
  stage = 'ball side panel action';
  await hoverBall();
  await selectionPage.evaluate('document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-open-sidepanel").click()');
  await sleep(700);
  let sidePanelContexts = await worker.evaluate(
    'chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL"] }).then((contexts) => contexts.length)',
  );
  console.log('  side panel contexts after ball action:', sidePanelContexts);
  check(sidePanelContexts >= 1, 'floating ball opens the real side panel');
  await selectionPage.waitFor(
    'document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-open-sidepanel").dataset.tip === "侧边栏 · 点击关闭"',
    { label: 'sidebar icon switches to its close state while the panel is open', timeout: 8000 },
  );
  await hoverBall();
  await selectionPage.evaluate('document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-open-sidepanel").click()');
  await worker.waitFor(
    'chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL"] }).then((contexts) => contexts.length === 0)',
    { label: 'second click on the sidebar icon closes the side panel', timeout: 10000 },
  );
  await selectionPage.waitFor(
    'document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-open-sidepanel").dataset.tip === "侧边栏 · 点击打开"',
    { label: 'sidebar icon returns to its open state after closing the panel', timeout: 8000 },
  );
  sidePanelContexts = await worker.evaluate(
    'chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL"] }).then((contexts) => contexts.length)',
  );
  console.log('  side panel contexts after second click:', sidePanelContexts);
  check(sidePanelContexts === 0, 'sidebar icon closes the already-open real side panel');
  pass('floating ball sidebar icon toggles the real side panel open and closed');

  await panel.evaluate('window.__tsbPanelTestReconnect()');
  await sleep(400);
  console.log('  selection page exceptions:', JSON.stringify(selectionPage.exceptions));
  console.log('  selection page console errors:', JSON.stringify(selectionPage.consoleErrors));
  check(selectionPage.exceptions.length === 0, `selection page has uncaught exceptions: ${selectionPage.exceptions.join(' | ')}`);
  check(selectionPage.consoleErrors.length === 0, `selection page has console errors: ${selectionPage.consoleErrors.join(' | ')}`);
  selectionPage.close();
  await worker.evaluate(`chrome.tabs.remove(${selectionTabId})`).catch(() => {});
  await sleep(400);

  // -------------------------------------------------------------------------
  // v1.9.0: bundled PDF.js reader
  //   - official viewer loads from the extension with worker/cmaps/fonts
  //   - selection-ball.js is reused in reader mode (floating ball hidden)
  //   - side-panel-open selection goes straight to the side panel
  //   - panel-closed selection uses the small button / bubble / drag / space shortcut
  //   - PDF selection text has line breaks and hyphenation normalised
  //   - local file picker, invalid PDF error and sidebar/context-menu entries
  // -------------------------------------------------------------------------
  stage = 'pdf reader load';
  const pdfViewerBase = `chrome-extension://${extensionId}/pdfjs/web/viewer.html`;
  const pdfFixtureUrl = `${baseUrl}/sample-text.pdf`;
  const pdfFixturePath = path.join(projectDir, 'tests', 'fixtures', 'sample-text.pdf');
  const pdfFileUrl = pathToFileURL(pdfFixturePath).href;
  const pdfTabInfo = await worker.evaluate(`(async () => {
    const panels = await chrome.tabs.query({ url: chrome.runtime.getURL("sidepanel.html") });
    const tab = await chrome.tabs.create({
      windowId: panels[0].windowId,
      url: ${JSON.stringify(`${pdfViewerBase}?file=${encodeURIComponent(pdfFixtureUrl)}`)},
      active: true,
    });
    return { id: tab.id, windowId: tab.windowId };
  })()`);
  const pdfTabId = pdfTabInfo.id;
  const panelWindowId = pdfTabInfo.windowId;
  const listViewerTabs = () =>
    worker.evaluate(`chrome.tabs.query({}).then((tabs) => tabs
      .filter((tab) => String(tab.url || "").startsWith(${JSON.stringify(pdfViewerBase)}))
      .map((tab) => ({ id: tab.id, url: tab.url })))`);
  const viewerTabIds = async () => (await listViewerTabs()).map((tab) => tab.id);
  const waitForNewViewerTab = async (predicate, label, excludeIds = []) => {
    for (let i = 0; i < 60; i += 1) {
      const tabs = (await listViewerTabs()).filter((tab) => !excludeIds.includes(tab.id) && predicate(tab));
      if (tabs.length) return tabs[0];
      await sleep(200);
    }
    throw new Error(`new PDF viewer tab not found: ${label}`);
  };
  const closeViewerTabs = async () => {
    const tabs = await listViewerTabs();
    if (!tabs.length) return;
    await worker.evaluate(`chrome.tabs.remove(${JSON.stringify(tabs.map((tab) => tab.id))})`).catch(() => {});
    await sleep(400);
  };

  let pdfTarget = null;
  for (let i = 0; i < 80; i += 1) {
    const targets = await listTargets();
    pdfTarget = targets.find((target) => target.type === 'page' && target.url.startsWith(`${pdfViewerBase}?file=`));
    if (pdfTarget) break;
    await sleep(200);
  }
  if (!pdfTarget) throw new Error('PDF viewer target not found');
  const pdfViewerPage = track(new CDP(pdfTarget.webSocketDebuggerUrl, 'pdf-viewer'));
  await pdfViewerPage.open();
  await pdfViewerPage.send('Page.enable');
  await pdfViewerPage.send('Runtime.enable');
  await pdfViewerPage.send('Log.enable');
  await pdfViewerPage.send('Emulation.setDeviceMetricsOverride', {
    width: 1200,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await pdfViewerPage.waitFor('document.readyState === "complete" && !!window.PDFViewerApplication', {
    label: 'PDF viewer app loaded',
    timeout: 25000,
  });
  await pdfViewerPage.waitFor('window.PDFViewerApplication.initializedPromise && window.PDFViewerApplication.pdfDocument != null', {
    label: 'PDF document loaded',
    timeout: 30000,
  });
  await pdfViewerPage.waitFor('document.querySelectorAll(".textLayer span").length >= 5', {
    label: 'PDF text layer spans',
    timeout: 20000,
  });
  await pdfViewerPage.waitFor(
    '!!document.getElementById("tsb-selection-ui-host")?.shadowRoot?.getElementById("tsb-quick")',
    { label: 'selection UI loaded in the PDF viewer', timeout: 15000 },
  );
  await sleep(500);
  const pdfViewerInfo = await pdfViewerPage.evaluate(`(() => {
    const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
    const container = document.getElementById("viewerContainer");
    return {
      title: document.title,
      pages: window.PDFViewerApplication.pagesCount,
      spans: [...document.querySelectorAll(".textLayer span")].map((s) => s.textContent),
      marker: document.documentElement.getAttribute("data-tsb-viewer"),
      ballHidden: sr.getElementById("tsb-ball").hidden,
      ballDisplay: getComputedStyle(sr.getElementById("tsb-ball")).display,
      railHidden: sr.getElementById("tsb-rail-side").hidden,
      panelHidden: sr.getElementById("tsb-panel").hidden,
      quickHidden: sr.getElementById("tsb-quick").hidden,
      bubbleHidden: sr.getElementById("tsb-bubble").hidden,
      toolbarButtons: [...document.querySelectorAll("#tsb-pdf-toolbar-group button")].map((b) => b.textContent),
      landing: !!document.getElementById("tsb-pdf-landing"),
      workerSrc: window.PDFViewerApplicationOptions?.get("workerSrc") || "",
      containerScrollable: !!container && container.scrollHeight > container.clientHeight + 10,
    };
  })()`);
  console.log('  PDF viewer info:', JSON.stringify({ ...pdfViewerInfo, spans: pdfViewerInfo.spans.length }));
  check(pdfViewerInfo.pages === 2, 'v1.9.0: bundled PDF.js viewer loads the 2-page test PDF');
  check(
    JSON.stringify(pdfViewerInfo.spans) ===
      JSON.stringify([
        'Translation sidebar reads PDF files.',
        'Select this sentence to translate it.',
        'PDF hyphen-',
        'ation joins words.',
        'Last line on the first page.',
        'Second page of the PDF reader test.',
        'Scroll fallback checks this page.',
      ]),
    `v1.9.0: PDF text layer exposes selectable text lines: ${JSON.stringify(pdfViewerInfo.spans)}`,
  );
  check(pdfViewerInfo.marker === 'pdf', 'viewer.html is marked as the PDF reader mode');
  check(
    pdfViewerInfo.ballHidden && pdfViewerInfo.ballDisplay === 'none' && pdfViewerInfo.railHidden && pdfViewerInfo.panelHidden,
    'v1.9.0: floating ball and its rails are hidden inside the PDF reader',
  );
  check(
    pdfViewerInfo.quickHidden && pdfViewerInfo.bubbleHidden,
    'inline selection UI starts hidden in the PDF reader',
  );
  check(
    pdfViewerInfo.toolbarButtons.includes('打开译侧栏') && pdfViewerInfo.toolbarButtons.includes('打开本地 PDF'),
    'v1.9.0: reader toolbar exposes 打开译侧栏 and 打开本地 PDF',
  );
  check(pdfViewerInfo.landing === false, 'a viewer opened with ?file= has no local-file landing panel');
  check(pdfViewerInfo.workerSrc.includes('pdf.worker.mjs'), 'PDF.js worker is loaded from the extension bundle');
  check(pdfViewerInfo.containerScrollable, 'PDF viewer content scrolls inside #viewerContainer (needed for the space fallback test)');
  pass('bundled PDF.js viewer loads with worker, text layer and reader-mode selection UI');

  const pdfUiState = () =>
    pdfViewerPage.evaluate(`(() => {
      const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
      return {
        quickHidden: sr.getElementById("tsb-quick").hidden,
        bubbleHidden: sr.getElementById("tsb-bubble").hidden,
        bubbleText: sr.getElementById("tsb-bubble-body").textContent,
      };
    })()`);
  const selectPdfSpan = async (needle, endNeedle = null) =>
    pdfViewerPage.evaluate(`(() => {
      const spans = [...document.querySelectorAll(".textLayer span")];
      const firstText = (el) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        return walker.nextNode();
      };
      const startSpan = spans.find((span) => span.textContent.includes(${JSON.stringify(needle)}));
      if (!startSpan) return null;
      const range = document.createRange();
      if (${JSON.stringify(endNeedle)} === null) {
        range.selectNodeContents(startSpan);
      } else {
        const endSpan = spans.find((span) => span.textContent.includes(${JSON.stringify(endNeedle)}));
        if (!endSpan) return null;
        const startNode = firstText(startSpan);
        const endNode = firstText(endSpan);
        if (!startNode || !endNode) return null;
        range.setStart(startNode, 0);
        range.setEnd(endNode, endNode.textContent.length);
      }
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
      return selection.toString();
    })()`);
  const clearPdfSelection = async () => {
    await pdfViewerPage.evaluate(`(() => {
      window.getSelection()?.removeAllRanges();
      document.dispatchEvent(new Event("selectionchange"));
      return true;
    })()`);
    await sleep(150);
  };
  const pressPdfKey = async (key, code, vk) => {
    await pdfViewerPage.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk,
    });
    await pdfViewerPage.send('Input.dispatchKeyEvent', {
      type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk,
    });
  };

  stage = 'pdf selection to open side panel';
  const pdfFirstText = await selectPdfSpan('Select this sentence to translate it.');
  check(pdfFirstText === 'Select this sentence to translate it.', `selected a PDF text-layer line: ${JSON.stringify(pdfFirstText)}`);
  await panel.waitFor(`document.getElementById("inputText").value === ${JSON.stringify(pdfFirstText)}`, {
    label: 'PDF selection sent to the open side panel',
    timeout: 15000,
  });
  await panel.waitFor(`document.getElementById("resultText").textContent === ${JSON.stringify(`⟦中⟧ ${pdfFirstText}`)}`, {
    label: 'PDF selection auto-translated in the side panel',
    timeout: 15000,
  });
  const pdfInlineOpen = await pdfUiState();
  check(pdfInlineOpen.quickHidden && pdfInlineOpen.bubbleHidden, 'no in-page button/bubble while the side panel is open (PDF reader)');
  check(
    await panel.evaluate('document.querySelector("#panel-text").classList.contains("active")'),
    'PDF selection switches the side panel to its text tab',
  );
  pass('with the side panel open, PDF selections are translated directly in the side panel');

  stage = 'pdf selection quick button and bubble';
  await panel.evaluate('window.__tsbPanelTestDisconnect()');
  await sleep(600);
  await clearPdfSelection();
  const pdfLine2 = await selectPdfSpan('Translation sidebar reads PDF files.');
  check(pdfLine2 === 'Translation sidebar reads PDF files.', 'selected another PDF line with the panel closed');
  await pdfViewerPage.waitFor(
    '(() => { const sr = document.getElementById("tsb-selection-ui-host").shadowRoot; return sr.getElementById("tsb-quick").hidden === false && sr.getElementById("tsb-bubble").hidden === true; })()',
    { label: 'quick translate button shown in the PDF reader', timeout: 10000 },
  );
  const pdfQuickPlacement = await pdfViewerPage.evaluate(`(() => {
    const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
    const qr = sr.getElementById("tsb-quick").getBoundingClientRect();
    const sel = window.getSelection().getRangeAt(0).getBoundingClientRect();
    return {
      quick: { left: qr.left, top: qr.top, right: qr.right, bottom: qr.bottom },
      selection: { left: sel.left, top: sel.top, right: sel.right, bottom: sel.bottom },
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    };
  })()`);
  console.log('  PDF quick button placement:', JSON.stringify(pdfQuickPlacement));
  check(
    pdfQuickPlacement.quick.bottom <= pdfQuickPlacement.selection.top + 1,
    'v1.9.0: quick translate button sits above the PDF selection',
  );
  check(
    pdfQuickPlacement.quick.left >= pdfQuickPlacement.selection.right &&
      pdfQuickPlacement.quick.left <= pdfQuickPlacement.selection.right + 16 &&
      pdfQuickPlacement.quick.right <= pdfQuickPlacement.innerWidth + 0.5,
    'v1.9.0: quick translate button sits just to the right of the PDF selection',
  );
  const pdfQuickClick = await pdfViewerPage.evaluate(`(() => {
    const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
    sr.getElementById("tsb-quick").click();
    const bubble = sr.getElementById("tsb-bubble");
    return { bubbleHidden: bubble.hidden, bodyText: sr.getElementById("tsb-bubble-body").textContent };
  })()`);
  check(
    !pdfQuickClick.bubbleHidden && pdfQuickClick.bodyText.includes('正在翻译'),
    'v1.9.0: clicking the quick button shows the loading bubble immediately in the PDF reader',
  );
  await pdfViewerPage.waitFor(
    `(() => { const sr = document.getElementById("tsb-selection-ui-host").shadowRoot; return sr.getElementById("tsb-bubble").hidden === false && sr.getElementById("tsb-bubble-body").textContent === ${JSON.stringify(`⟦中⟧ ${pdfLine2}`)}; })()`,
    { label: 'PDF selection bubble translation', timeout: 15000 },
  );
  {
    const shot = await pdfViewerPage.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    fs.writeFileSync(path.join(docsDir, 'screenshot-pdf-reader.png'), Buffer.from(shot.data, 'base64'));
  }
  const pdfBubbleDrag = await pdfViewerPage.evaluate(`(() => {
    const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
    const bubble = sr.getElementById("tsb-bubble");
    const head = sr.getElementById("tsb-bubble-head");
    const br = bubble.getBoundingClientRect();
    const hr = head.getBoundingClientRect();
    const startX = hr.left + Math.min(40, hr.width / 2);
    const startY = hr.top + hr.height / 2;
    const opts = (x, y, buttons) => ({
      pointerId: 91, pointerType: "mouse", isPrimary: true, button: 0, buttons,
      clientX: x, clientY: y, bubbles: true, cancelable: true,
    });
    head.dispatchEvent(new PointerEvent("pointerdown", opts(startX, startY, 1)));
    head.dispatchEvent(new PointerEvent("pointermove", opts(startX - 50, startY - 24, 1)));
    head.dispatchEvent(new PointerEvent("pointerup", opts(startX - 50, startY - 24, 0)));
    const ar = bubble.getBoundingClientRect();
    return {
      before: { left: br.left, top: br.top },
      after: { left: ar.left, top: ar.top },
      hidden: bubble.hidden,
      bodyText: sr.getElementById("tsb-bubble-body").textContent,
    };
  })()`);
  console.log('  PDF bubble drag:', JSON.stringify(pdfBubbleDrag));
  check(
    Math.abs(pdfBubbleDrag.after.left - (pdfBubbleDrag.before.left - 50)) <= 2 &&
      Math.abs(pdfBubbleDrag.after.top - (pdfBubbleDrag.before.top - 24)) <= 2,
    'v1.9.0: translation bubble can be dragged by its header in the PDF reader',
  );
  check(
    pdfBubbleDrag.hidden === false && pdfBubbleDrag.bodyText === `⟦中⟧ ${pdfLine2}`,
    'dragging the PDF bubble keeps it open with the same translation',
  );
  await pdfViewerPage.evaluate('document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-bubble-close").click()');
  await pdfViewerPage.waitFor(
    'document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-bubble").hidden === true',
    { label: 'PDF bubble closed' },
  );
  await sleep(800);
  await clearPdfSelection();
  pass('PDF reader reuses the quick button, translation bubble and bubble dragging');

  stage = 'pdf space fallback scroll and double-space shortcut';
  const pdfLastLine = 'Last line on the first page.';
  const pdfLastSelected = await selectPdfSpan(pdfLastLine);
  check(pdfLastSelected === pdfLastLine, 'selected the last line on page 1');
  await pdfViewerPage.waitFor(
    'document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-quick").hidden === false',
    { label: 'quick button shown before the PDF space shortcut test', timeout: 10000 },
  );
  const pdfScrollBefore = await pdfViewerPage.evaluate(`(() => {
    const container = document.getElementById("viewerContainer");
    container.scrollTop = 0;
    return { container: container.scrollTop, window: window.scrollY };
  })()`);
  await pressPdfKey(' ', 'Space', 32);
  await sleep(750);
  const pdfScrollAfterSingle = await pdfViewerPage.evaluate(`(() => {
    const container = document.getElementById("viewerContainer");
    return { container: container.scrollTop, window: window.scrollY, clientHeight: container.clientHeight };
  })()`);
  console.log('  PDF single-space fallback:', JSON.stringify({ before: pdfScrollBefore, after: pdfScrollAfterSingle }));
  check(
    pdfScrollAfterSingle.container > pdfScrollBefore.container + 100,
    `v1.9.0: a lone Space scrolls #viewerContainer (${pdfScrollBefore.container} → ${pdfScrollAfterSingle.container})`,
  );
  check(pdfScrollAfterSingle.window === pdfScrollBefore.window, 'v1.9.0: the PDF space fallback does not scroll the outer window');
  const pdfScrollBeforeDouble = pdfScrollAfterSingle.container;
  await pressPdfKey(' ', 'Space', 32);
  await sleep(40);
  await pressPdfKey(' ', 'Space', 32);
  await pdfViewerPage.waitFor(
    `(() => { const sr = document.getElementById("tsb-selection-ui-host").shadowRoot; const bubble = sr.getElementById("tsb-bubble"); return bubble.hidden === false && sr.getElementById("tsb-bubble-body").textContent === ${JSON.stringify(`⟦中⟧ ${pdfLastLine}`)}; })()`,
    { label: 'PDF double-space shortcut shows the translated bubble', timeout: 15000 },
  );
  const pdfShortcutState = await pdfViewerPage.evaluate(`(() => {
    const sr = document.getElementById("tsb-selection-ui-host").shadowRoot;
    return {
      container: document.getElementById("viewerContainer").scrollTop,
      window: window.scrollY,
      quickHidden: sr.getElementById("tsb-quick").hidden,
      bubbleHidden: sr.getElementById("tsb-bubble").hidden,
      bubbleText: sr.getElementById("tsb-bubble-body").textContent,
    };
  })()`);
  console.log('  PDF double-space state:', JSON.stringify(pdfShortcutState));
  check(
    pdfShortcutState.bubbleHidden === false && pdfShortcutState.bubbleText === `⟦中⟧ ${pdfLastLine}`,
    'v1.9.0: double-tap Space translates the PDF selection into the bubble',
  );
  check(
    pdfShortcutState.container === pdfScrollBeforeDouble && pdfShortcutState.window === 0,
    'v1.9.0: the double-space shortcut itself does not scroll the PDF',
  );
  await pdfViewerPage.evaluate('document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-bubble-close").click()');
  await sleep(800);
  await clearPdfSelection();
  pass('PDF reader space fallback scrolls #viewerContainer and double-space translates the selection');

  stage = 'pdf selection text normalisation';
  const pdfHyphenRaw = await selectPdfSpan('PDF hyphen-', 'ation joins words.');
  check(
    typeof pdfHyphenRaw === 'string' && pdfHyphenRaw.includes('PDF hyphen-') && /\n/.test(pdfHyphenRaw) && pdfHyphenRaw.includes('ation joins words.'),
    `selected across two PDF lines with a hyphen: ${JSON.stringify(pdfHyphenRaw)}`,
  );
  await pdfViewerPage.waitFor(
    '(() => { const sr = document.getElementById("tsb-selection-ui-host").shadowRoot; return sr.getElementById("tsb-quick").hidden === false && sr.getElementById("tsb-bubble").hidden === true; })()',
    { label: 'quick button shown for the hyphenated PDF selection', timeout: 10000 },
  );
  await pdfViewerPage.evaluate('document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-quick").click()');
  await pdfViewerPage.waitFor(
    `document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-bubble-body").textContent === ${JSON.stringify('⟦中⟧ PDF hyphenation joins words.')}`,
    { label: 'hyphenated PDF selection is normalised before translation', timeout: 15000 },
  );
  const pdfNormalisedState = await pdfUiState();
  check(
    pdfNormalisedState.bubbleHidden === false && pdfNormalisedState.bubbleText === '⟦中⟧ PDF hyphenation joins words.',
    'v1.9.0: PDF line breaks/hyphenation are normalised (dehyphenated, joined) before translation',
  );
  await pdfViewerPage.evaluate('document.getElementById("tsb-selection-ui-host").shadowRoot.getElementById("tsb-bubble-close").click()');
  await sleep(800);
  await clearPdfSelection();
  pass('PDF selections are dehyphenated and joined into a paragraph before translation');

  stage = 'pdf local file picker';
  const localViewerTab = await worker.evaluate(`(async () => {
    const panels = await chrome.tabs.query({ url: chrome.runtime.getURL("sidepanel.html") });
    const tab = await chrome.tabs.create({ windowId: panels[0].windowId, url: ${JSON.stringify(pdfViewerBase)}, active: true });
    return { id: tab.id };
  })()`);
  let localTarget = null;
  for (let i = 0; i < 80; i += 1) {
    const targets = await listTargets();
    localTarget = targets.find((target) => target.type === 'page' && target.url === pdfViewerBase);
    if (localTarget) break;
    await sleep(200);
  }
  if (!localTarget) throw new Error('local-file PDF viewer target not found');
  const localViewerPage = track(new CDP(localTarget.webSocketDebuggerUrl, 'pdf-viewer-local'));
  await localViewerPage.open();
  await localViewerPage.send('Page.enable');
  await localViewerPage.send('Runtime.enable');
  await localViewerPage.send('Log.enable');
  await localViewerPage.send('Emulation.setDeviceMetricsOverride', {
    width: 1000, height: 800, deviceScaleFactor: 1, mobile: false,
  });
  await localViewerPage.waitFor('document.readyState === "complete" && !!window.PDFViewerApplication', {
    label: 'local PDF viewer app loaded', timeout: 25000,
  });
  await localViewerPage.waitFor('!!document.getElementById("tsb-pdf-landing") && !!document.getElementById("fileInput")', {
    label: 'local-file landing panel and hidden file input', timeout: 20000,
  });
  const localLanding = await localViewerPage.evaluate(`({
    title: document.querySelector("#tsb-pdf-landing h1")?.textContent || "",
    button: document.getElementById("tsb-pdf-landing-pick")?.textContent || "",
    hidden: document.getElementById("tsb-pdf-landing").classList.contains("hidden"),
  })`);
  check(
    localLanding.title.includes('打开一个 PDF') && localLanding.button.includes('选择本地 PDF 文件') && !localLanding.hidden,
    'v1.9.0: a viewer opened without ?file= shows the local-file landing panel',
  );
  // v1.9.1: dropping a local PDF onto the landing overlay must open it in this
  // reader (the official viewer's drop listener lives on #mainContainer, so the
  // overlay must be inside it) instead of Edge navigating to its built-in viewer.
  const localDrop = await localViewerPage.evaluate(`(async () => {
    const blob = await (await fetch(${JSON.stringify(pdfFixtureUrl)})).blob();
    const file = new File([blob], "dropped-local.pdf", { type: "application/pdf" });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    const target = document.getElementById("tsb-pdf-landing");
    const events = [];
    for (const type of ["dragenter", "dragover", "drop"]) {
      const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer });
      const notCanceled = target.dispatchEvent(event);
      events.push({ type, defaultPrevented: event.defaultPrevented, notCanceled });
    }
    return { parent: target.parentElement.id, events, files: transfer.files.length };
  })()`);
  console.log('  local PDF drop:', JSON.stringify(localDrop));
  check(
    localDrop.parent === 'mainContainer',
    'v1.9.1: landing overlay lives inside #mainContainer (the official drag & drop target)',
  );
  check(
    localDrop.files === 1 && localDrop.events.some((event) => event.type === 'drop' && event.defaultPrevented),
    'v1.9.1: dropping a PDF onto the landing overlay is handled by the reader',
  );
  await localViewerPage.waitFor('document.querySelectorAll(".textLayer span").length >= 5', {
    label: 'dropped PDF text layer rendered', timeout: 25000,
  });
  await localViewerPage.waitFor('document.getElementById("tsb-pdf-landing").classList.contains("hidden")', {
    label: 'landing panel hidden after the dropped PDF loads', timeout: 10000,
  });
  const dropInfo = await localViewerPage.evaluate(`({
    pages: window.PDFViewerApplication.pagesCount,
    spans: document.querySelectorAll(".textLayer span").length,
    title: document.title,
    landingHidden: document.getElementById("tsb-pdf-landing").classList.contains("hidden"),
  })`);
  console.log('  dropped PDF:', JSON.stringify(dropInfo));
  check(
    dropInfo.pages === 2 && dropInfo.spans >= 5 && dropInfo.landingHidden && dropInfo.title.includes('dropped-local'),
    'v1.9.1: dropping a local PDF opens it inside the bundled reader and hides the landing panel',
  );
  // The file picker path is still available after a document is already open.
  await localViewerPage.send('DOM.enable');
  const localDoc = await localViewerPage.send('DOM.getDocument');
  const localFileInput = await localViewerPage.send('DOM.querySelector', {
    nodeId: localDoc.root.nodeId,
    selector: '#fileInput',
  });
  check(localFileInput.nodeId > 0, 'PDF viewer hidden <input type=file> is present');
  await localViewerPage.send('DOM.setFileInputFiles', {
    nodeId: localFileInput.nodeId,
    files: [pdfFixturePath],
  });
  await localViewerPage.waitFor('document.title.includes("sample-text")', {
    label: 'file picker reopens the fixture PDF', timeout: 15000,
  });
  await localViewerPage.waitFor('document.querySelectorAll(".textLayer span").length >= 5', {
    label: 'local PDF text layer rendered', timeout: 25000,
  });
  await localViewerPage.waitFor('document.getElementById("tsb-pdf-landing").classList.contains("hidden")', {
    label: 'landing panel hidden after the picked file loads', timeout: 10000,
  });
  const localInfo = await localViewerPage.evaluate(`({
    pages: window.PDFViewerApplication.pagesCount,
    spans: document.querySelectorAll(".textLayer span").length,
    landingHidden: document.getElementById("tsb-pdf-landing").classList.contains("hidden"),
  })`);
  console.log('  local PDF:', JSON.stringify(localInfo));
  check(localInfo.pages === 2 && localInfo.spans >= 5 && localInfo.landingHidden, 'v1.9.0: choosing a local file renders the PDF and hides the landing panel');
  check(localViewerPage.exceptions.length === 0, `local PDF viewer has uncaught exceptions: ${localViewerPage.exceptions.join(' | ')}`);
  check(localViewerPage.consoleErrors.length === 0, `local PDF viewer has console errors: ${localViewerPage.consoleErrors.join(' | ')}`);
  localViewerPage.close();
  await worker.evaluate(`chrome.tabs.remove(${localViewerTab.id})`).catch(() => {});
  await sleep(400);
  pass('local PDF files can be dropped onto the landing page or chosen through the reader file picker');

  stage = 'pdf invalid URL error';
  const brokenUrl = `${baseUrl}/broken.pdf`;
  const brokenViewerTab = await worker.evaluate(`(async () => {
    const panels = await chrome.tabs.query({ url: chrome.runtime.getURL("sidepanel.html") });
    const tab = await chrome.tabs.create({
      windowId: panels[0].windowId,
      url: ${JSON.stringify(`${pdfViewerBase}?file=${encodeURIComponent(brokenUrl)}`)},
      active: true,
    });
    return { id: tab.id };
  })()`);
  let brokenTarget = null;
  for (let i = 0; i < 80; i += 1) {
    const targets = await listTargets();
    brokenTarget = targets.find((target) => target.type === 'page' && target.url.includes('broken.pdf'));
    if (brokenTarget) break;
    await sleep(200);
  }
  if (!brokenTarget) throw new Error('broken-PDF viewer target not found');
  const brokenViewerPage = track(new CDP(brokenTarget.webSocketDebuggerUrl, 'pdf-viewer-broken'));
  await brokenViewerPage.open();
  await brokenViewerPage.send('Page.enable');
  await brokenViewerPage.send('Runtime.enable');
  await brokenViewerPage.waitFor(
    '(() => { const toast = document.getElementById("tsb-pdf-toast"); return !!toast && toast.classList.contains("show") && toast.classList.contains("error"); })()',
    { label: 'invalid PDF error toast', timeout: 20000 },
  );
  const brokenInfo = await brokenViewerPage.evaluate(`({
    toastText: document.getElementById("tsb-pdf-toast").textContent,
    hasDocument: !!window.PDFViewerApplication?.pdfDocument,
    landing: !!document.getElementById("tsb-pdf-landing"),
  })`);
  console.log('  broken PDF:', JSON.stringify(brokenInfo));
  check(
    brokenInfo.toastText.includes('无法打开这个 PDF') && brokenInfo.hasDocument === false && brokenInfo.landing === false,
    `v1.9.0: an invalid PDF URL shows a visible error toast instead of a silent blank page: ${brokenInfo.toastText}`,
  );
  brokenViewerPage.close();
  await worker.evaluate(`chrome.tabs.remove(${brokenViewerTab.id})`).catch(() => {});
  await sleep(400);
  pass('invalid PDF URLs surface a visible error toast in the reader');

  stage = 'pdf tsbOpen loader';
  const openViewerPage = async (viewerUrl, label) => {
    const tab = await worker.evaluate(`(async () => {
      const panels = await chrome.tabs.query({ url: chrome.runtime.getURL("sidepanel.html") });
      const tab = await chrome.tabs.create({ windowId: panels[0].windowId, url: ${JSON.stringify(viewerUrl)}, active: true });
      return { id: tab.id };
    })()`);
    let target = null;
    for (let i = 0; i < 80; i += 1) {
      const targets = await listTargets();
      target = targets.find((item) => item.type === 'page' && item.url === viewerUrl);
      if (target) break;
      await sleep(200);
    }
    if (!target) throw new Error(`viewer target not found: ${label}`);
    const page = track(new CDP(target.webSocketDebuggerUrl, label));
    await page.open();
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    await page.send('Log.enable');
    await page.send('Emulation.setDeviceMetricsOverride', {
      width: 1000, height: 800, deviceScaleFactor: 1, mobile: false,
    });
    return { tab, page };
  };

  // tsbOpen with an http(s) PDF URL: used by the right-click flow for remote
  // PDFs opened in Edge's built-in viewer.
  const tsbHttpUrl = `${pdfViewerBase}?tsbOpen=${encodeURIComponent(pdfFixtureUrl)}`;
  const tsbHttp = await openViewerPage(tsbHttpUrl, 'pdf-viewer-tsb-http');
  await tsbHttp.page.waitFor(
    'window.PDFViewerApplication?.pdfDocument != null && document.querySelectorAll(".textLayer span").length >= 5',
    { label: 'tsbOpen http PDF loaded', timeout: 30000 },
  );
  const tsbHttpInfo = await tsbHttp.page.evaluate(`({
    pages: window.PDFViewerApplication.pagesCount,
    spans: document.querySelectorAll(".textLayer span").length,
    landingVisible: !!document.getElementById("tsb-pdf-landing") && !document.getElementById("tsb-pdf-landing").classList.contains("hidden"),
  })`);
  console.log('  tsbOpen http:', JSON.stringify(tsbHttpInfo));
  check(
    tsbHttpInfo.pages === 2 && tsbHttpInfo.spans >= 5 && !tsbHttpInfo.landingVisible,
    'v1.9.1: ?tsbOpen=<http(s) PDF> loads through PDFViewerApplication.open with no landing panel',
  );
  check(
    tsbHttp.page.exceptions.length === 0 && tsbHttp.page.consoleErrors.length === 0,
    `tsbOpen http viewer clean: ${tsbHttp.page.exceptions.join(' | ')} / ${tsbHttp.page.consoleErrors.join(' | ')}`,
  );
  tsbHttp.page.close();
  await worker.evaluate(`chrome.tabs.remove(${tsbHttp.tab.id})`).catch(() => {});
  await sleep(400);

  // tsbOpen with a local file:// PDF: the bridge reads it with XMLHttpRequest
  // (the extension has file access in this isolated profile) into a blob URL.
  const tsbFileUrl = `${pdfViewerBase}?tsbOpen=${encodeURIComponent(pdfFileUrl)}`;
  const tsbFile = await openViewerPage(tsbFileUrl, 'pdf-viewer-tsb-file');
  await tsbFile.page.waitFor(
    'window.PDFViewerApplication?.pdfDocument != null && document.querySelectorAll(".textLayer span").length >= 5',
    { label: 'tsbOpen file PDF loaded', timeout: 30000 },
  );
  const tsbFileInfo = await tsbFile.page.evaluate(`({
    pages: window.PDFViewerApplication.pagesCount,
    spans: document.querySelectorAll(".textLayer span").length,
    title: document.title,
  })`);
  console.log('  tsbOpen file:', JSON.stringify(tsbFileInfo));
  check(
    tsbFileInfo.pages === 2 && tsbFileInfo.spans >= 5 && tsbFileInfo.title.includes('sample-text'),
    'v1.9.1: ?tsbOpen=<file:// PDF> reads the local file with XHR and opens it in the bundled viewer',
  );
  check(
    tsbFile.page.exceptions.length === 0 && tsbFile.page.consoleErrors.length === 0,
    `tsbOpen file viewer clean: ${tsbFile.page.exceptions.join(' | ')} / ${tsbFile.page.consoleErrors.join(' | ')}`,
  );
  tsbFile.page.close();
  await worker.evaluate(`chrome.tabs.remove(${tsbFile.tab.id})`).catch(() => {});
  await sleep(400);

  // An unreadable local file must show the file-access guidance and toast.
  const tsbMissingUrl = `${pdfViewerBase}?tsbOpen=${encodeURIComponent('file:///C:/definitely-missing-directory-tsb/missing.pdf')}`;
  const tsbMissing = await openViewerPage(tsbMissingUrl, 'pdf-viewer-tsb-missing');
  await tsbMissing.page.waitFor(
    '!document.getElementById("tsb-pdf-landing")?.classList.contains("hidden") && !!document.getElementById("tsb-pdf-landing-warning") && !document.getElementById("tsb-pdf-landing-warning").hidden',
    { label: 'missing local file guidance', timeout: 20000 },
  );
  const tsbMissingInfo = await tsbMissing.page.evaluate(`({
    warning: document.getElementById("tsb-pdf-landing-warning").textContent,
    detailsHidden: document.getElementById("tsb-pdf-landing-details").hidden,
    toast: document.getElementById("tsb-pdf-toast")?.textContent || "",
    hasDocument: !!window.PDFViewerApplication?.pdfDocument,
    landingParent: document.getElementById("tsb-pdf-landing").parentElement.id,
  })`);
  console.log('  tsbOpen missing file:', JSON.stringify(tsbMissingInfo));
  check(
    tsbMissingInfo.warning.includes('允许访问文件网址') &&
      tsbMissingInfo.detailsHidden === false &&
      tsbMissingInfo.hasDocument === false &&
      tsbMissingInfo.toast.includes('无法读取本地 PDF'),
    'v1.9.1: an unreadable local PDF shows the file-access guidance and a toast instead of a blank page',
  );
  check(
    tsbMissingInfo.landingParent === 'mainContainer',
    'file-access guidance landing overlay stays inside #mainContainer',
  );
  tsbMissing.page.close();
  await worker.evaluate(`chrome.tabs.remove(${tsbMissing.tab.id})`).catch(() => {});
  await sleep(400);
  // v1.9.2: menu-opened viewer pages carry tsbMenu=1 and remind the user to
  // click 打开译侧栏 if the side panel still is not open (panel is disconnected
  // in the harness at this point, so the hint must appear).
  const tsbHintUrl = `${pdfViewerBase}?file=${encodeURIComponent(pdfFixtureUrl)}&tsbMenu=1`;
  const tsbHint = await openViewerPage(tsbHintUrl, 'pdf-viewer-menu-hint');
  await tsbHint.page.waitFor('document.querySelectorAll(".textLayer span").length >= 5', {
    label: 'menu-hint viewer PDF loaded', timeout: 25000,
  });
  await tsbHint.page.waitFor(
    '(() => { const toast = document.getElementById("tsb-pdf-toast"); return !!toast && toast.classList.contains("show") && toast.textContent.includes("如果右侧译侧栏没有自动出现"); })()',
    { label: 'menu viewer shows the side-panel hint while the panel is closed', timeout: 10000 },
  );
  check(
    true,
    'v1.9.2: menu-opened viewer pages hint to click 打开译侧栏 when the side panel is not open',
  );
  tsbHint.page.close();
  await worker.evaluate(`chrome.tabs.remove(${tsbHint.tab.id})`).catch(() => {});
  await sleep(400);
  pass('tsbOpen loader handles remote URLs, local file:// PDFs and unreadable files');

  stage = 'pdf sidebar tab actions';
  await panel.send('Emulation.setDeviceMetricsOverride', {
    width: 390, height: 900, deviceScaleFactor: 1, mobile: false,
  });
  await panel.evaluate(`document.querySelector('.tab-btn[data-tab="pdf"]').click()`);
  await panel.waitFor('document.querySelector("#panel-pdf").classList.contains("active")');
  await panel.evaluate(`(() => {
    const input = document.getElementById('pdfUrlInput');
    input.value = 'ftp://example.com/document.pdf';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('openPdfUrlBtn').click();
    return true;
  })()`);
  await panel.waitFor(
    '!document.getElementById("pdfTabMessage").classList.contains("hidden") && document.getElementById("pdfTabMessage").textContent.includes("http/https")',
    { label: 'invalid PDF URL inline error', timeout: 5000 },
  );
  check(
    await panel.evaluate('document.getElementById("pdfTabMessage").classList.contains("error")'),
    'v1.9.0: non-http(s) PDF URLs are rejected with an inline error',
  );
  await panel.evaluate(`(() => {
    const input = document.getElementById('pdfUrlInput');
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('openPdfUrlBtn').click();
    return true;
  })()`);
  await panel.waitFor('document.getElementById("pdfTabMessage").textContent.includes("请输入 PDF 网址")', {
    label: 'empty PDF URL inline error',
  });
  check(
    (await listViewerTabs()).length === 1,
    'invalid/empty PDF URLs do not open new viewer tabs (only the first test tab remains)',
  );
  const idsBeforeUrlOpen = await viewerTabIds();
  await panel.evaluate(`(() => {
    const input = document.getElementById('pdfUrlInput');
    input.value = ${JSON.stringify(pdfFixtureUrl)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('openPdfUrlBtn').click();
    return true;
  })()`);
  const urlOpenedTab = await waitForNewViewerTab(
    (tab) => tab.url === `${pdfViewerBase}?file=${encodeURIComponent(pdfFixtureUrl)}`,
    'PDF URL entry',
    idsBeforeUrlOpen,
  );
  check(
    urlOpenedTab.url === `${pdfViewerBase}?file=${encodeURIComponent(pdfFixtureUrl)}`,
    'v1.9.0: URL entry opens the bundled reader with the encoded ?file= URL',
  );
  await worker.evaluate(`chrome.tabs.remove(${urlOpenedTab.id})`).catch(() => {});
  await sleep(400);
  const idsBeforeLocalOpen = await viewerTabIds();
  await panel.evaluate(`document.getElementById('openPdfLocalBtn').click()`);
  const localOpenedTab = await waitForNewViewerTab((tab) => tab.url === pdfViewerBase, 'local PDF entry', idsBeforeLocalOpen);
  check(localOpenedTab.url === pdfViewerBase, 'v1.9.0: 打开本地 PDF opens the reader without a ?file= argument');
  await worker.evaluate(`chrome.tabs.remove(${localOpenedTab.id})`).catch(() => {});
  await sleep(400);
  // "打开当前标签页 PDF": activate a real .pdf tab, then click the button.
  const builtInPdfTab = await worker.evaluate(`(async () => {
    const panels = await chrome.tabs.query({ url: chrome.runtime.getURL("sidepanel.html") });
    const tab = await chrome.tabs.create({
      windowId: panels[0].windowId,
      url: ${JSON.stringify(pdfFixtureUrl)},
      active: true,
    });
    return { id: tab.id, windowId: tab.windowId };
  })()`);
  await sleep(700);
  const idsBeforeCurrentOpen = await viewerTabIds();
  await panel.evaluate(`document.getElementById('openCurrentPdfBtn').click()`);
  const currentOpenedTab = await waitForNewViewerTab(
    (tab) => tab.url === `${pdfViewerBase}?file=${encodeURIComponent(pdfFixtureUrl)}`,
    'current tab PDF entry',
    idsBeforeCurrentOpen,
  );
  check(
    currentOpenedTab.url === `${pdfViewerBase}?file=${encodeURIComponent(pdfFixtureUrl)}`,
    'v1.9.0: 打开当前标签页 PDF re-opens the active .pdf tab in the bundled reader',
  );
  await worker.evaluate(`chrome.tabs.remove(${currentOpenedTab.id})`).catch(() => {});
  await worker.evaluate(`chrome.tabs.remove(${builtInPdfTab.id})`).catch(() => {});
  await sleep(500);
  // v1.9.1: an active local file:// PDF tab (Edge's built-in viewer on a local
  // file) is re-opened through ?tsbOpen=<file URL> as well.
  const filePdfTab = await worker.evaluate(`(async () => {
    const panels = await chrome.tabs.query({ url: chrome.runtime.getURL("sidepanel.html") });
    const tab = await chrome.tabs.create({
      windowId: panels[0].windowId,
      url: ${JSON.stringify(pdfFileUrl)},
      active: true,
    });
    return { id: tab.id, windowId: tab.windowId };
  })()`);
  await sleep(700);
  const idsBeforeFileCurrentOpen = await viewerTabIds();
  await panel.evaluate(`document.getElementById('openCurrentPdfBtn').click()`);
  const fileCurrentOpenedTab = await waitForNewViewerTab(
    (tab) => tab.url === `${pdfViewerBase}?tsbOpen=${encodeURIComponent(pdfFileUrl)}`,
    'current tab local file PDF entry',
    idsBeforeFileCurrentOpen,
  );
  check(
    fileCurrentOpenedTab.url === `${pdfViewerBase}?tsbOpen=${encodeURIComponent(pdfFileUrl)}`,
    'v1.9.1: 打开当前标签页 PDF also handles an active local file:// .pdf tab via ?tsbOpen=',
  );
  await worker.evaluate(`chrome.tabs.remove(${fileCurrentOpenedTab.id})`).catch(() => {});
  await worker.evaluate(`chrome.tabs.remove(${filePdfTab.id})`).catch(() => {});
  await sleep(500);
  const panelTabInfo = await worker.evaluate(`chrome.tabs.query({ url: chrome.runtime.getURL("sidepanel.html") }).then((tabs) => {
    const tab = tabs.find((item) => item.url === chrome.runtime.getURL("sidepanel.html"));
    return tab ? { id: tab.id } : null;
  })`);
  if (panelTabInfo?.id != null) await worker.evaluate(`chrome.tabs.update(${panelTabInfo.id}, { active: true })`).catch(() => {});
  await sleep(300);
  // Non-PDF active tab: the button must explain instead of opening the reader.
  const nonPdfTab = await worker.evaluate(`(async () => {
    const panels = await chrome.tabs.query({ url: chrome.runtime.getURL("sidepanel.html") });
    const tab = await chrome.tabs.create({ windowId: panels[0].windowId, url: ${JSON.stringify(`${baseUrl}/article?notpdf=1`)}, active: true });
    return { id: tab.id };
  })()`);
  await sleep(700);
  await panel.evaluate(`(() => { document.getElementById('pdfTabMessage').classList.add('hidden'); document.getElementById('openCurrentPdfBtn').click(); return true; })()`);
  await panel.waitFor(
    '!document.getElementById("pdfTabMessage").classList.contains("hidden") && document.getElementById("pdfTabMessage").textContent.includes(".pdf")',
    { label: 'non-PDF current tab message', timeout: 5000 },
  );
  check(
    (await listViewerTabs()).length === 1,
    'v1.9.0: 打开当前标签页 PDF explains when the active tab is not a .pdf URL',
  );
  await worker.evaluate(`chrome.tabs.remove(${nonPdfTab.id})`).catch(() => {});
  if (panelTabInfo?.id != null) await worker.evaluate(`chrome.tabs.update(${panelTabInfo.id}, { active: true })`).catch(() => {});
  await sleep(300);
  await panel.evaluate(`document.querySelector('.tab-btn[data-tab="text"]').click()`);
  pass('PDF tab entry buttons open the reader with the right URL and reject bad input');

  stage = 'pdf link context menu';
  const viewerSlotsBeforeMenu = (await listViewerTabs()).length;
  const idsBeforeMenuOpen = await viewerTabIds();
  await worker.evaluate(`globalThis.__tsbContextMenuClick({
    menuItemId: 'tsb-open-pdf-link',
    linkUrl: ${JSON.stringify(pdfFixtureUrl)},
  }, { windowId: ${panelWindowId}, id: 1, url: ${JSON.stringify(`${baseUrl}/article`)}, title: 'article' })`);
  const menuOpenedTab = await waitForNewViewerTab(
    (tab) => tab.url === `${pdfViewerBase}?file=${encodeURIComponent(pdfFixtureUrl)}`,
    'PDF link context menu',
    idsBeforeMenuOpen,
  );
  check(
    menuOpenedTab.url === `${pdfViewerBase}?file=${encodeURIComponent(pdfFixtureUrl)}`,
    'v1.9.0: the PDF-link context-menu handler opens the link in the bundled reader',
  );
  const viewerSlotsAfterMenu = (await listViewerTabs()).length;
  check(viewerSlotsAfterMenu === viewerSlotsBeforeMenu + 1, 'the PDF-link menu opens exactly one new reader tab');
  await worker.evaluate(`chrome.tabs.remove(${menuOpenedTab.id})`).catch(() => {});
  await sleep(300);
  await worker.evaluate(`globalThis.__tsbContextMenuClick({
    menuItemId: 'tsb-open-pdf-link',
    linkUrl: 'javascript:alert(1)',
  }, { windowId: ${panelWindowId}, id: 2 })`);
  await sleep(500);
  check((await listViewerTabs()).length === viewerSlotsBeforeMenu, 'the PDF-link menu refuses non-http(s) link URLs');
  pass('PDF link context-menu handler opens http(s) .pdf links in the bundled reader');

  stage = 'pdf open context menu';
  const menuWindowState = await worker.evaluate(`(async () => {
    const win = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
    const stored = await chrome.storage.session.get("menuWindowId");
    return {
      real: win?.id ?? null,
      stored: stored?.menuWindowId ?? null,
      lastKnown: typeof __tsbGetLastKnownWindowId === "function" ? __tsbGetLastKnownWindowId() : null,
    };
  })()`);
  console.log('  menu window state:', JSON.stringify(menuWindowState));
  check(
    Number.isInteger(menuWindowState.real) &&
      menuWindowState.stored === menuWindowState.real &&
      menuWindowState.lastKnown === menuWindowState.real,
    'v1.9.2: context-menu items are tied to the focused window via an id suffix carrying its window id',
  );
  const menuIdSuffix = `:${menuWindowState.real}`;
  // 1) Datasheet-like page with an iframe PDF: the top-frame content script
  //    lists embedded PDF URLs, and the menu item opens the PDF in our reader.
  const embeddedTab = await worker.evaluate(`(async () => {
    const panels = await chrome.tabs.query({ url: chrome.runtime.getURL("sidepanel.html") });
    const tab = await chrome.tabs.create({ windowId: panels[0].windowId, url: ${JSON.stringify(`${baseUrl}/embedded-pdf`)}, active: true });
    return { id: tab.id, windowId: tab.windowId, url: tab.url || '' };
  })()`);
  let embeddedTarget = null;
  for (let i = 0; i < 60; i += 1) {
    const targets = await listTargets();
    embeddedTarget = targets.find((target) => target.type === 'page' && target.url === `${baseUrl}/embedded-pdf`);
    if (embeddedTarget) break;
    await sleep(200);
  }
  if (!embeddedTarget) throw new Error('embedded-PDF test page target not found');
  const embeddedPage = track(new CDP(embeddedTarget.webSocketDebuggerUrl, 'embedded-pdf-page'));
  await embeddedPage.open();
  await embeddedPage.send('Runtime.enable');
  await embeddedPage.waitFor('document.readyState === "complete" && !!document.getElementById("tsb-selection-ui-host")', {
    label: 'content script loaded on the embedded-PDF page', timeout: 15000,
  });
  const scanResponse = await worker.evaluate(
    `chrome.tabs.sendMessage(${embeddedTab.id}, { type: "TSB_FIND_PDF_URLS" }).catch((error) => ({ error: String(error?.message || error) }))`,
  );
  console.log('  TSB_FIND_PDF_URLS response:', JSON.stringify(scanResponse));
  check(
    Array.isArray(scanResponse?.urls) && scanResponse.urls.includes(pdfFixtureUrl),
    'v1.9.1: the content script finds a PDF embedded in an iframe',
  );
  const idsBeforeEmbeddedMenu = await viewerTabIds();
  await worker.evaluate(`globalThis.__tsbContextMenuClick(${JSON.stringify({
    menuItemId: `tsb-open-pdf${menuIdSuffix}`,
    pageUrl: `${baseUrl}/embedded-pdf`,
    frameUrl: 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/edge_pdf/index.html',
  })}, ${JSON.stringify({ id: embeddedTab.id, windowId: embeddedTab.windowId, url: embeddedTab.url })})`);
  const embeddedOpenedTab = await waitForNewViewerTab(
    (tab) => tab.url === `${pdfViewerBase}?file=${encodeURIComponent(pdfFixtureUrl)}&tsbMenu=1`,
    'embedded PDF from the context menu',
    idsBeforeEmbeddedMenu,
  );
  check(
    embeddedOpenedTab.url === `${pdfViewerBase}?file=${encodeURIComponent(pdfFixtureUrl)}&tsbMenu=1`,
    'v1.9.1: 用「译侧栏」打开 finds an iframe-embedded PDF on a datasheet page and opens it in the bundled reader',
  );
  await worker.evaluate(`chrome.tabs.remove(${embeddedOpenedTab.id})`).catch(() => {});
  embeddedPage.close();
  await worker.evaluate(`chrome.tabs.remove(${embeddedTab.id})`).catch(() => {});
  await sleep(400);

  // 2) Simulated Edge built-in PDF payload for a local file: pageUrl is Edge's
  //    internal PDF viewer page and tab.id is -1; the active tab URL resolves it.
  const localPdfActiveTab = await worker.evaluate(`(async () => {
    const panels = await chrome.tabs.query({ url: chrome.runtime.getURL("sidepanel.html") });
    const tab = await chrome.tabs.create({ windowId: panels[0].windowId, url: ${JSON.stringify(pdfFileUrl)}, active: true });
    return { id: tab.id, windowId: tab.windowId };
  })()`);
  await sleep(800);
  const idsBeforeLocalMenu = await viewerTabIds();
  await worker.evaluate(`globalThis.__tsbContextMenuClick(${JSON.stringify({
    menuItemId: `tsb-open-pdf${menuIdSuffix}`,
    pageUrl: 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/edge_pdf/index.html',
  })}, ${JSON.stringify({ id: -1, windowId: -1, url: '' })})`);
  const localMenuOpenedTab = await waitForNewViewerTab(
    (tab) => tab.url === `${pdfViewerBase}?tsbOpen=${encodeURIComponent(pdfFileUrl)}&tsbMenu=1`,
    'local built-in PDF tab from the context menu',
    idsBeforeLocalMenu,
  );
  check(
    localMenuOpenedTab.url === `${pdfViewerBase}?tsbOpen=${encodeURIComponent(pdfFileUrl)}&tsbMenu=1`,
    'v1.9.1: on a local PDF in the built-in viewer, 用「译侧栏」打开 resolves the real active-tab URL and opens ?tsbOpen=<file://>',
  );
  await worker.evaluate(`chrome.tabs.remove(${localMenuOpenedTab.id})`).catch(() => {});
  await worker.evaluate(`chrome.tabs.remove(${localPdfActiveTab.id})`).catch(() => {});
  await sleep(400);

  // 3) HTTP PDF payload (tab.id may also be -1 in Edge's viewer) resolves via the active tab URL.
  const remotePdfActiveTab = await worker.evaluate(`(async () => {
    const panels = await chrome.tabs.query({ url: chrome.runtime.getURL("sidepanel.html") });
    const tab = await chrome.tabs.create({ windowId: panels[0].windowId, url: ${JSON.stringify(pdfFixtureUrl)}, active: true });
    return { id: tab.id, windowId: tab.windowId };
  })()`);
  await sleep(800);
  const idsBeforeRemoteMenu = await viewerTabIds();
  await worker.evaluate(`globalThis.__tsbContextMenuClick(${JSON.stringify({
    menuItemId: `tsb-open-pdf${menuIdSuffix}`,
    pageUrl: 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/edge_pdf/index.html',
  })}, ${JSON.stringify({ id: -1, windowId: -1, url: '' })})`);
  const remoteMenuOpenedTab = await waitForNewViewerTab(
    (tab) => tab.url === `${pdfViewerBase}?file=${encodeURIComponent(pdfFixtureUrl)}&tsbMenu=1`,
    'remote PDF tab from the context menu',
    idsBeforeRemoteMenu,
  );
  check(
    remoteMenuOpenedTab.url === `${pdfViewerBase}?file=${encodeURIComponent(pdfFixtureUrl)}&tsbMenu=1`,
    'v1.9.1: on a remote PDF in the built-in viewer, 用「译侧栏」打开 resolves the active-tab PDF URL and opens ?file=<url>',
  );
  await worker.evaluate(`chrome.tabs.remove(${remoteMenuOpenedTab.id})`).catch(() => {});
  await worker.evaluate(`chrome.tabs.remove(${remotePdfActiveTab.id})`).catch(() => {});
  await sleep(400);
  pass('用「译侧栏」打开 resolves iframe-embedded PDFs and PDFs in the built-in viewer');

  await worker.evaluate(`chrome.tabs.remove(${pdfTabId})`).catch(() => {});
  await closeViewerTabs();
  await panel.evaluate('window.__tsbPanelTestReconnect()');
  await sleep(400);
  check(pdfViewerPage.exceptions.length === 0, `PDF viewer has uncaught exceptions: ${pdfViewerPage.exceptions.join(' | ')}`);
  check(pdfViewerPage.consoleErrors.length === 0, `PDF viewer has console errors: ${pdfViewerPage.consoleErrors.join(' | ')}`);

  // 4) A normal page with no PDF: the item opens no reader tab and the side
  //    panel shows a notice on its PDF tab (consumed from session storage).
  stage = 'pdf open context menu no-PDF page';
  const noPdfTab = await worker.evaluate(`(async () => {
    const panels = await chrome.tabs.query({ url: chrome.runtime.getURL("sidepanel.html") });
    const tab = await chrome.tabs.create({ windowId: panels[0].windowId, url: ${JSON.stringify(`${baseUrl}/article?menu-no-pdf=1`)}, active: true });
    return { id: tab.id, windowId: tab.windowId };
  })()`);
  await sleep(800);
  await worker.evaluate(`chrome.storage.session.remove('pdfMenuNotice')`);
  await worker.evaluate(`globalThis.__tsbContextMenuClick(${JSON.stringify({
    menuItemId: `tsb-open-pdf${menuIdSuffix}`,
    pageUrl: `${baseUrl}/article?menu-no-pdf=1`,
  })}, ${JSON.stringify({ id: noPdfTab.id, windowId: noPdfTab.windowId, url: `${baseUrl}/article?menu-no-pdf=1` })})`);
  await panel.waitFor(
    'document.querySelector("#panel-pdf").classList.contains("active") && !document.getElementById("pdfTabMessage").classList.contains("hidden") && document.getElementById("pdfTabMessage").textContent.includes("没有在当前页面找到 PDF")',
    { label: 'no-PDF notice shown on the side panel PDF tab', timeout: 8000 },
  );
  check(
    (await listViewerTabs()).length === 0,
    'v1.9.1: the menu item opens no reader tab when the page has no PDF',
  );
  await worker.evaluate(`chrome.tabs.remove(${noPdfTab.id})`).catch(() => {});
  await sleep(300);
  await panel.evaluate(`document.querySelector('.tab-btn[data-tab="text"]').click()`);
  // The evaluate()-driven menu clicks carry a user gesture; close any real side
  // panel they may have opened so the final console checks see a clean state.
  await worker.evaluate(`(async () => {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL"] });
    if (contexts.length) {
      await chrome.sidePanel.setOptions({ enabled: false });
      await new Promise((resolve) => setTimeout(resolve, 80));
      await chrome.sidePanel.setOptions({ enabled: true, path: "sidepanel.html" });
    }
    return contexts.length;
  })()`).catch(() => {});
  pass('no-PDF pages show a helpful notice on the side panel PDF tab and open no reader');

  // -------------------------------------------------------------------------
  // Final console error check
  // -------------------------------------------------------------------------
  stage = 'console diagnostics';
  console.log('  panel exceptions:', JSON.stringify(panel.exceptions));
  console.log('  panel console errors:', JSON.stringify(panel.consoleErrors));
  console.log('  worker exceptions:', JSON.stringify(worker.exceptions));
  check(panel.exceptions.length === 0, `panel has uncaught exceptions: ${panel.exceptions.join(' | ')}`);
  check(panel.consoleErrors.length === 0, `panel has console errors: ${panel.consoleErrors.join(' | ')}`);
  check(worker.exceptions.length === 0, `worker has uncaught exceptions: ${worker.exceptions.join(' | ')}`);

  console.log(`\nALL E2E CHECKS PASSED (${checks} assertions).`);
} catch (error) {
  exitCode = 1;
  console.error(`\nE2E FAILED during stage: ${stage}`);
  console.error(error?.stack || error);
  if (panel) {
    console.error('panel exceptions:', JSON.stringify(panel.exceptions));
    console.error('panel console errors:', JSON.stringify(panel.consoleErrors));
    try {
      console.error('panel text snapshot:', (await panel.evaluate('document.body.innerText')).slice(0, 2000));
    } catch {
      // ignore
    }
  }
  if (worker) {
    try {
      console.error('worker exceptions:', JSON.stringify(worker.exceptions));
      console.error('worker console errors:', JSON.stringify(worker.consoleErrors));
    } catch {
      // ignore
    }
  }
} finally {
  for (const connection of cdpConnections) connection.close();
  try {
    if (articleTabId != null && worker) {
      // Best-effort close of the article tab before the browser exits.
      await worker.evaluate(`chrome.tabs.remove(${articleTabId})`).catch(() => {});
    }
  } catch {
    // ignore
  }
  try {
    if (edgeExit === null) edge.kill();
  } catch {
    // ignore
  }
  await sleep(1500);
  try {
    if (edgeExit === null) edge.kill();
  } catch {
    // ignore
  }
  try {
    fs.closeSync(edgeLogFd);
  } catch {
    // ignore
  }
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
  // Keep the Edge log only on failure; profile is temporary.
  if (exitCode !== 0) {
    console.error('Edge log:', edgeLogPath);
    try {
      console.error(fs.readFileSync(edgeLogPath, 'utf8').slice(-4000));
    } catch {
      // ignore
    }
  } else {
    try {
      fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
      fs.rmSync(edgeLogPath, { force: true });
    } catch {
      // ignore
    }
  }
  console.log(`Checks: ${checks}, exit: ${exitCode}`);
  process.exit(exitCode);
}
