import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  LANGUAGES,
  TARGET_LANGUAGES,
  DEFAULT_SETTINGS,
  PAGE_STYLES,
  normalizePageStyle,
  defaultProviders,
  ensureBuiltInProviders,
  defaultWebServices,
  defaultOcrProviders,
  providerReadiness,
  ocrProviderReadiness,
  normalizeOcrText,
  providerTypeLabel,
  fillTemplate,
  escapeJsonString,
  getByPath,
  buildTranslationChunks,
  batchConfigForProvider,
  parseJsonStringArray,
  md5,
  deepLTarget,
  deepLSource,
  baiduLang,
  youdaoLang,
  libreLang,
  microsoftLang,
  DEFAULT_SELECTION_SHORTCUT,
  normalizeSelectionShortcutChord,
  normalizeSelectionShortcut,
  selectionShortcutFromKeyboardEvent,
  selectionShortcutLabel,
  normalizePdfSourceUrl,
  looksLikePdfUrl,
  isPdfDocumentUrl,
} from '../extension/lib.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const extensionDir = path.resolve(here, '../extension');

test('language list sanity', () => {
  assert.equal(LANGUAGES[0].code, 'auto');
  assert.ok(TARGET_LANGUAGES.every((language) => language.code !== 'auto'));
  assert.ok(TARGET_LANGUAGES.some((language) => language.code === 'zh-CN'));
  assert.equal(DEFAULT_SETTINGS.targetLang, 'zh-CN');
});

test('page translation styles and batch config', () => {
  assert.equal(DEFAULT_SETTINGS.pageStyle, 'dashed-border');
  assert.equal(PAGE_STYLES[0].id, 'dashed-border');
  assert.equal(PAGE_STYLES.length, 13);
  assert.equal(new Set(PAGE_STYLES.map((style) => style.id)).size, PAGE_STYLES.length);
  assert.equal(normalizePageStyle('highlight'), 'highlight');
  assert.equal(normalizePageStyle('unknown-style'), 'dashed-border');
  assert.equal(normalizePageStyle(undefined), 'dashed-border');
  assert.deepEqual(batchConfigForProvider('openai'), { maxItems: 12, maxChars: 6000 });
  assert.deepEqual(batchConfigForProvider('deepl'), { maxItems: 18, maxChars: 8000 });
  assert.deepEqual(batchConfigForProvider('google'), { maxItems: 1, maxChars: 0 });
});

test('selection shortcut normalization and labels', () => {
  assert.equal(DEFAULT_SELECTION_SHORTCUT, 'double-space');
  assert.equal(DEFAULT_SETTINGS.selectionShortcut, 'double-space');
  assert.equal(DEFAULT_SETTINGS.selectionShortcutEnabled, true);
  assert.equal(normalizeSelectionShortcut(undefined), 'double-space');
  assert.equal(normalizeSelectionShortcut('bogus'), 'double-space');
  assert.equal(normalizeSelectionShortcut('Double-Space'), 'double-space');
  assert.equal(normalizeSelectionShortcut('double-ctrl'), 'double-ctrl');
  assert.equal(normalizeSelectionShortcut('Alt+D'), 'alt+keyd');
  assert.equal(normalizeSelectionShortcut('shift+ctrl+s'), 'ctrl+shift+keys');
  assert.equal(normalizeSelectionShortcut('f2'), 'f2');
  assert.equal(normalizeSelectionShortcut('g'), 'double-space');
  assert.equal(normalizeSelectionShortcutChord('ctrl+alt+delete'), 'ctrl+alt+delete');
  assert.equal(normalizeSelectionShortcutChord('ctrl+key'), '');
  assert.equal(selectionShortcutFromKeyboardEvent({ code: 'KeyD', altKey: true }), 'alt+keyd');
  assert.equal(selectionShortcutFromKeyboardEvent({ code: 'ControlLeft', ctrlKey: true }), '');
  assert.equal(selectionShortcutLabel('double-space'), '双击空格');
  assert.equal(selectionShortcutLabel('alt+keyd'), 'Alt+D');
  assert.equal(selectionShortcutLabel('ctrl+shift+keys'), 'Ctrl+Shift+S');
  assert.equal(selectionShortcutLabel('f2'), 'F2');
});

test('parseJsonStringArray validates batched LLM responses', () => {
  assert.deepEqual(parseJsonStringArray('["你好","世界"]', 2), ['你好', '世界']);
  assert.deepEqual(parseJsonStringArray('```json\n["a", "b"]\n```', 2), ['a', 'b']);
  assert.deepEqual(parseJsonStringArray('{"translations":["甲","乙"]}', 2), ['甲', '乙']);
  assert.deepEqual(parseJsonStringArray('Here you go: ["x"]', 1), ['x']);
  assert.deepEqual(parseJsonStringArray('[]', 0), []);
  assert.equal(parseJsonStringArray('["only one"]', 2), null);
  assert.equal(parseJsonStringArray('not json', 1), null);
  assert.equal(parseJsonStringArray('[""]', 1), null);
  assert.equal(parseJsonStringArray('', 0), null);
});

test('default providers and web services', () => {
  const providers = defaultProviders();
  assert.equal(providers.length, 9);
  assert.equal(new Set(providers.map((provider) => provider.id)).size, providers.length);
  assert.ok(providers.every((provider) => providerTypeLabel(provider.type)));
  assert.deepEqual(
    providers
      .filter((provider) => provider.enabled !== false && providerReadiness(provider).ready)
      .map((provider) => provider.id),
    ['microsoft-free', 'google-free', 'mymemory'],
  );
  assert.equal(DEFAULT_SETTINGS.providerId, 'microsoft-free');
  assert.equal(providers.find((provider) => provider.id === 'microsoft-free').type, 'microsoft');
  // Existing provider lists from older versions get the built-in Microsoft
  // translator added without touching user-configured entries.
  const migrated = ensureBuiltInProviders([{ id: 'custom-1', type: 'custom', name: 'Mine', enabled: true, config: {} }]);
  assert.equal(migrated.length, 2);
  assert.equal(migrated[0].id, 'microsoft-free');
  assert.equal(migrated[1].id, 'custom-1');
  const untouched = ensureBuiltInProviders(providers);
  assert.equal(untouched.length, providers.length);

  // Fresh objects every time.
  providers[0].name = 'changed';
  assert.notEqual(defaultProviders()[0].name, 'changed');

  const services = defaultWebServices();
  assert.equal(services.length, 4);
  assert.ok(services.every((service) => service.template.startsWith('https://')));
});

test('provider readiness reports the missing fields', () => {
  const deepl = defaultProviders().find((provider) => provider.id === 'deepl');
  assert.deepEqual(providerReadiness(deepl), { ready: false, missing: ['API Key'] });
  deepl.config.apiKey = 'abc:fx';
  assert.deepEqual(providerReadiness(deepl), { ready: true, missing: [] });

  const baidu = defaultProviders().find((provider) => provider.id === 'baidu');
  assert.deepEqual(providerReadiness(baidu), { ready: false, missing: ['AppID', '密钥'] });
  baidu.config.appid = '1';
  baidu.config.secret = '2';
  assert.equal(providerReadiness(baidu).ready, true);

  const custom = defaultProviders().find((provider) => provider.id === 'custom');
  assert.deepEqual(providerReadiness(custom), { ready: false, missing: ['接口地址'] });
  custom.config.endpoint = 'http://localhost:9999/translate';
  assert.equal(providerReadiness(custom).ready, true);

  const openai = defaultProviders().find((provider) => provider.id === 'openai');
  assert.deepEqual(providerReadiness(openai), { ready: false, missing: ['API Key'] });
  openai.config.apiKey = 'sk-test';
  assert.equal(providerReadiness(openai).ready, true);
  openai.config.apiKey = '';
  openai.config.baseUrl = 'http://localhost:11434/v1';
  assert.equal(providerReadiness(openai).ready, true);
  openai.config.baseUrl = 'http://192.168.1.9:11434/v1';
  assert.equal(providerReadiness(openai).ready, true);
  assert.deepEqual(providerReadiness({ type: 'unknown', config: {} }), {
    ready: false,
    missing: ['可用的服务类型'],
  });
});

test('OCR provider defaults, readiness and text normalization', () => {
  const ocrProviders = defaultOcrProviders();
  assert.deepEqual(
    ocrProviders.map((provider) => provider.id),
    ['windows-ocr', 'rapidocr-api', 'ocrspace', 'openai-vision'],
  );
  const windows = ocrProviders.find((provider) => provider.id === 'windows-ocr');
  const rapidocr = ocrProviders.find((provider) => provider.id === 'rapidocr-api');
  const ocrspace = ocrProviders.find((provider) => provider.id === 'ocrspace');
  const openaiVision = ocrProviders.find((provider) => provider.id === 'openai-vision');
  assert.equal(ocrProviderReadiness(windows).ready, true);
  assert.equal(ocrProviderReadiness(rapidocr).ready, true);
  assert.deepEqual(ocrProviderReadiness(ocrspace), { ready: false, missing: ['API Key'] });
  ocrspace.config.apiKey = 'k';
  assert.equal(ocrProviderReadiness(ocrspace).ready, true);
  assert.deepEqual(ocrProviderReadiness(openaiVision), { ready: false, missing: ['API Key'] });
  openaiVision.config.apiKey = 'sk-test';
  assert.equal(ocrProviderReadiness(openaiVision).ready, true);
  openaiVision.config.apiKey = '';
  openaiVision.config.baseUrl = 'http://localhost:11434/v1';
  assert.equal(ocrProviderReadiness(openaiVision).ready, true);
  assert.equal(
    ocrProviderReadiness({ type: 'windows', config: { endpoint: '' } }).missing[0],
    'OCR 助手地址',
  );
  assert.equal(
    ocrProviderReadiness({ type: 'rapidocr', config: { endpoint: '' } }).missing[0],
    'RapidOCR 服务地址',
  );

  assert.equal(
    normalizeOcrText('PDF screenshot translation test 123 扫 描 版 PDF 截 图 翻 译 测 试'),
    'PDF screenshot translation test 123 扫描版 PDF 截图翻译测试',
  );
  assert.equal(normalizeOcrText('Hello   world\n\n\n\nfoo。\n'), 'Hello world\n\nfoo。');
  assert.equal(normalizeOcrText('你 好 ， 世 界 ！'), '你好，世界！');
  assert.equal(normalizeOcrText('  '), '');
});

test('fillTemplate, JSON escaping and getByPath', () => {
  assert.equal(
    fillTemplate('https://x.test/?q={text}&sl={sl}&unknown={nope}', {
      text: encodeURIComponent('hi there'),
      sl: 'en',
    }),
    'https://x.test/?q=hi%20there&sl=en&unknown={nope}',
  );
  assert.equal(escapeJsonString('a"b\nc\\d'), 'a\\"b\\nc\\\\d');
  assert.equal(
    JSON.parse(`{"text":"${escapeJsonString('带 "引号" 与换行\n的文字')}"}`).text,
    '带 "引号" 与换行\n的文字',
  );
  const sample = { data: { translations: [{ translatedText: '你好' }] }, text: 'ok' };
  assert.equal(getByPath(sample, 'data.translations[0].translatedText'), '你好');
  assert.equal(getByPath(sample, 'data.translations.0.translatedText'), '你好');
  assert.equal(getByPath(sample, 'missing.path'), undefined);
  assert.equal(getByPath(sample, ''), undefined);
});

test('buildTranslationChunks keeps formatting and limits chunk size', () => {
  const simple = buildTranslationChunks('Hello world.', 100);
  assert.deepEqual(simple, [{ text: 'Hello world.', translate: true }]);

  const formatted = '  Hello world  \n\nSecond line.\t\n第三行';
  const chunks = buildTranslationChunks(formatted, 100);
  assert.equal(chunks.map((chunk) => chunk.text).join(''), formatted);
  assert.ok(chunks.some((chunk) => !chunk.translate && chunk.text.includes('\n')));
  assert.deepEqual(
    chunks.filter((chunk) => chunk.translate).map((chunk) => chunk.text),
    ['Hello world', 'Second line.', '第三行'],
  );

  const long =
    'This is the first sentence of a long paragraph, with some extra words. ' +
    'Here comes another sentence that should be split because it is long. ' +
    'And a third one to make sure the limit is reached, plus some trailing words. ' +
    'Finally the end of the paragraph.';
  const longChunks = buildTranslationChunks(long, 95);
  assert.equal(longChunks.map((chunk) => chunk.text).join(''), long);
  const translatable = longChunks.filter((chunk) => chunk.translate);
  assert.ok(translatable.length > 1);
  assert.ok(translatable.every((chunk) => chunk.text.length <= 95));
  assert.equal(translatable.map((chunk) => chunk.text).join(' ').replace(/\s+/g, ' '), long.replace(/\s+/g, ' '));

  const hard = 'x'.repeat(250);
  const hardChunks = buildTranslationChunks(hard, 80);
  assert.equal(hardChunks.map((chunk) => chunk.text).join(''), hard);
  assert.ok(hardChunks.every((chunk) => chunk.text.length <= 80));
  assert.deepEqual(buildTranslationChunks('', 100), []);
});

test('md5 matches Node crypto for ASCII, Unicode and long input', () => {
  const samples = [
    '',
    'abc',
    'message digest',
    'abcdefghijklmnopqrstuvwxyz',
    '1234567890'.repeat(16),
    '中文测试：百度翻译签名',
    'emoji 😀 and spaces \n\t',
    'a'.repeat(1000),
  ];
  for (const sample of samples) {
    assert.equal(md5(sample), createHash('md5').update(sample, 'utf8').digest('hex'), sample.slice(0, 30));
  }
});

test('provider language code mappings', () => {
  assert.equal(deepLTarget('zh-CN'), 'ZH-HANS');
  assert.equal(deepLTarget('zh-TW'), 'ZH-HANT');
  assert.equal(deepLTarget('en'), 'EN-US');
  assert.equal(deepLSource('auto'), undefined);
  assert.equal(deepLSource('zh-CN'), 'ZH');
  assert.equal(baiduLang('ja'), 'jp');
  assert.equal(baiduLang('auto'), 'auto');
  assert.equal(youdaoLang('zh-CN'), 'zh-CHS');
  assert.equal(youdaoLang('auto'), 'auto');
  assert.equal(libreLang('zh-CN'), 'zh');
  assert.equal(libreLang('zh-TW'), 'zt');
  assert.equal(libreLang('en'), 'en');
  assert.equal(microsoftLang('zh-CN'), 'zh-Hans');
  assert.equal(microsoftLang('zh-TW'), 'zh-Hant');
  assert.equal(microsoftLang('en'), 'en');
  assert.equal(microsoftLang('auto'), '');
});

test('PDF URL helpers normalise input and detect .pdf tabs', () => {
  assert.deepEqual(normalizePdfSourceUrl('https://example.com/a.pdf'), {
    ok: true,
    url: 'https://example.com/a.pdf',
  });
  assert.deepEqual(normalizePdfSourceUrl('  http://127.0.0.1:8080/sample-text.pdf  '), {
    ok: true,
    url: 'http://127.0.0.1:8080/sample-text.pdf',
  });
  assert.deepEqual(normalizePdfSourceUrl('example.com/doc.pdf'), {
    ok: true,
    url: 'https://example.com/doc.pdf',
  });
  assert.equal(normalizePdfSourceUrl('').ok, false);
  assert.match(normalizePdfSourceUrl('').error, /请输入 PDF 网址/);
  assert.equal(normalizePdfSourceUrl('not a url').ok, false);
  assert.equal(normalizePdfSourceUrl('ftp://example.com/a.pdf').ok, false);
  assert.equal(normalizePdfSourceUrl('file:///C:/a.pdf').ok, false);
  assert.equal(normalizePdfSourceUrl('C:\\docs\\a.pdf').ok, false);
  assert.match(normalizePdfSourceUrl('C:\\docs\\a.pdf').error, /打开本地 PDF/);
  assert.equal(normalizePdfSourceUrl('javascript:alert(1)').ok, false);
  assert.equal(normalizePdfSourceUrl('data:application/pdf,abc').ok, false);

  assert.equal(looksLikePdfUrl('https://example.com/a.pdf'), true);
  assert.equal(looksLikePdfUrl('https://example.com/A.PDF'), true);
  assert.equal(looksLikePdfUrl('https://example.com/a.pdf?download=1'), true);
  assert.equal(looksLikePdfUrl('http://127.0.0.1:8080/sample-text.pdf#page=2'), true);
  assert.equal(looksLikePdfUrl('https://example.com/download?id=1'), false);
  assert.equal(looksLikePdfUrl('https://example.com/pdf'), false);
  assert.equal(looksLikePdfUrl('chrome-extension://abc/pdfjs/web/viewer.html?file=https://example.com/a.pdf'), false);
  assert.equal(looksLikePdfUrl('file:///C:/a.pdf'), false);
  assert.equal(looksLikePdfUrl(''), false);
  assert.equal(looksLikePdfUrl('not a url'), false);

  assert.equal(isPdfDocumentUrl('https://example.com/a.pdf'), true);
  assert.equal(isPdfDocumentUrl('http://127.0.0.1:8080/a.PDF?x=1'), true);
  assert.equal(isPdfDocumentUrl('file:///C:/docs/manual.pdf'), true);
  assert.equal(isPdfDocumentUrl('file:///C:/docs/MANUAL.PDF'), true);
  assert.equal(isPdfDocumentUrl('file:///C:/docs/manual.html'), false);
  assert.equal(isPdfDocumentUrl('ftp://example.com/a.pdf'), false);
  assert.equal(isPdfDocumentUrl('chrome-extension://abc/pdfjs/web/viewer.html?file=https://example.com/a.pdf'), false);
  assert.equal(isPdfDocumentUrl('C:\\docs\\a.pdf'), false);
  assert.equal(isPdfDocumentUrl(''), false);
});

test('manifest and referenced extension files are coherent', () => {
  const manifest = JSON.parse(readFileSync(path.join(extensionDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background.type, 'module');
  assert.equal(manifest.side_panel.default_path, 'sidepanel.html');
  assert.equal(manifest.options_ui.page, 'options.html');
  assert.equal(manifest.options_ui.open_in_tab, true);
  for (const permission of ['sidePanel', 'storage', 'scripting', 'activeTab', 'contextMenus', 'tabs', 'clipboardRead', 'clipboardWrite']) {
    assert.ok(manifest.permissions.includes(permission), permission);
  }
  assert.deepEqual(manifest.host_permissions, ['<all_urls>']);
  const referenced = [
    manifest.background.service_worker,
    manifest.side_panel.default_path,
    manifest.options_ui.page,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
  ];
  for (const file of referenced) {
    assert.ok(existsSync(path.join(extensionDir, file)), `missing ${file}`);
  }
  const html = readFileSync(path.join(extensionDir, manifest.side_panel.default_path), 'utf8');
  assert.match(html, /<script type="module" src="sidepanel\.js"><\/script>/);
  assert.match(html, /href="sidepanel\.css"/);
  assert.ok(
    manifest.content_scripts?.some(
      (entry) =>
        entry.js?.includes('selection-ball.js') &&
        entry.matches?.includes('http://*/*') &&
        entry.matches?.includes('https://*/*'),
    ),
    'selection-ball content script is registered for http/https',
  );
  assert.ok(existsSync(path.join(extensionDir, 'selection-ball.js')));
  assert.match(html, /data-tab="pdf"/);
  assert.doesNotMatch(html, /data-tab="services"/);
  assert.match(html, /id="openPdfLocalBtn"/);
  assert.match(html, /id="openCurrentPdfBtn"/);
  assert.match(html, /id="pdfUrlInput"/);
  assert.equal(
    manifest.content_security_policy?.extension_pages,
    "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
  );
  const pdfViewerPath = path.join(extensionDir, 'pdfjs', 'web', 'viewer.html');
  const pdfViewerHtml = readFileSync(pdfViewerPath, 'utf8');
  assert.match(pdfViewerHtml, /data-tsb-viewer="pdf"/);
  assert.match(pdfViewerHtml, /src="\.\.\/\.\.\/selection-ball\.js"/);
  assert.match(pdfViewerHtml, /src="\.\.\/\.\.\/pdf-viewer-bridge\.js"/);
  assert.match(pdfViewerHtml, /pdf-viewer-bridge\.css/);
  for (const file of [
    'pdfjs/web/viewer.html',
    'pdfjs/web/viewer.mjs',
    'pdfjs/web/viewer.css',
    'pdfjs/build/pdf.mjs',
    'pdfjs/build/pdf.worker.mjs',
    'pdfjs/build/pdf.renderer.mjs',
    'pdfjs/build/pdf.sandbox.mjs',
    'pdfjs/web/locale/locale.json',
    'pdfjs/web/locale/zh-CN/viewer.ftl',
    'pdfjs/web/locale/en-US/viewer.ftl',
    'pdfjs/web/cmaps/UniGB-UCS2-H.bcmap',
    'pdfjs/web/standard_fonts/LiberationSans-Regular.ttf',
    'pdfjs/web/wasm/openjpeg.wasm',
    'pdfjs/web/iccs/CGATS001Compat-v2-micro.icc',
    'pdfjs/LICENSE',
    'pdf-viewer-bridge.js',
    'pdf-viewer-bridge.css',
  ]) {
    assert.ok(existsSync(path.join(extensionDir, file)), `missing bundled PDF.js file ${file}`);
  }
  const pdfLocales = JSON.parse(
    readFileSync(path.join(extensionDir, 'pdfjs', 'web', 'locale', 'locale.json'), 'utf8'),
  );
  assert.deepEqual(Object.keys(pdfLocales).sort(), ['en-us', 'zh-cn']);
  const pdfViewerSource = readFileSync(path.join(extensionDir, 'pdfjs', 'web', 'viewer.mjs'), 'utf8');
  assert.match(pdfViewerSource, /viewerOrigin\.startsWith\("chrome-extension:\/\/"\)/);
  assert.match(pdfViewerHtml, /connect-src \* blob: data: file:;/);
  assert.match(pdfViewerSource, /译侧栏：不打包官方示例 PDF/);
  const bridgeSource = readFileSync(path.join(extensionDir, 'pdf-viewer-bridge.js'), 'utf8');
  assert.match(bridgeSource, /chrome\.sidePanel\.open/);
  assert.match(bridgeSource, /documenterror/);
  assert.match(bridgeSource, /tsbOpen/);
  assert.match(bridgeSource, /isAllowedFileSchemeAccess/);
  assert.match(bridgeSource, /XMLHttpRequest/);
  assert.match(bridgeSource, /mainContainer/);
  assert.match(bridgeSource, /tsbMenu/);
  assert.match(bridgeSource, /hintIfPanelClosed/);
  const sidepanelSource = readFileSync(path.join(extensionDir, 'sidepanel.js'), 'utf8');
  assert.match(sidepanelSource, /pdfjs\/web\/viewer\.html/);
  assert.match(sidepanelSource, /options\.html#providers/);
  assert.match(sidepanelSource, /pdfMenuNotice/);
  assert.match(sidepanelSource, /tsbOpen/);
  const backgroundSource = readFileSync(path.join(extensionDir, 'background.js'), 'utf8');
  assert.match(backgroundSource, /tsb-open-pdf-link/);
  assert.match(backgroundSource, /targetUrlPatterns/);
  assert.match(backgroundSource, /tsb-open-pdf'/);
  assert.match(backgroundSource, /TSB_FIND_PDF_URLS/);
  assert.match(backgroundSource, /tsbOpen/);
  assert.match(backgroundSource, /windowMenuIds/);
  assert.match(backgroundSource, /menuWindowId/);
  assert.match(backgroundSource, /tsbMenu=1/);
  const selectionSource = readFileSync(path.join(extensionDir, 'selection-ball.js'), 'utf8');
  assert.match(selectionSource, /data-tsb-viewer/);
  assert.match(selectionSource, /viewerContainer/);
  assert.match(selectionSource, /normalizeViewerSelectionText/);
  assert.match(selectionSource, /TSB_FIND_PDF_URLS/);
  assert.match(selectionSource, /findEmbeddedPdfUrls/);
  const optionsHtml = readFileSync(path.join(extensionDir, 'options.html'), 'utf8');
  assert.match(optionsHtml, /<script type="module" src="options\.js"><\/script>/);
  assert.match(optionsHtml, /href="options\.css"/);
  assert.ok(existsSync(path.join(extensionDir, 'options.js')));
  const content = readFileSync(path.join(extensionDir, 'content.js'), 'utf8');
  const optionsCss = readFileSync(path.join(extensionDir, 'options.css'), 'utf8');
  for (const style of PAGE_STYLES) {
    assert.ok(content.includes(`[data-tsb-style="${style.id}"]`), `content style ${style.id}`);
    assert.ok(optionsCss.includes(`[data-style="${style.id}"]`), `settings preview ${style.id}`);
  }
  const background = readFileSync(path.join(extensionDir, manifest.background.service_worker), 'utf8');
  assert.match(background, /TSB_TRANSLATE/);
  assert.match(background, /TSB_OCR/);
  assert.match(background, /sidePanel\.open/);
  assert.match(background, /openPanelOnActionClick/);
  assert.ok(existsSync(path.join(extensionDir, 'ocr-helper', 'windows-ocr-helper.ps1')));
  assert.ok(existsSync(path.join(extensionDir, 'ocr-helper', 'start-windows-ocr.cmd')));
  assert.ok(existsSync(path.join(extensionDir, 'ocr-helper', 'start-rapidocr-api.cmd')));
});

test('v1.9.3: settings page component styles stay defined', () => {
  // The settings page is the only place that manages translation/OCR/web
  // services since v1.9.0. Its service cards, tiny edit/delete buttons,
  // switches, form feedback and the three <dialog> editors are rendered with
  // classes the page does not style itself, so options.html loads
  // sidepanel.css too. v1.9.0 removed the side panel's old "翻译服务" tab
  // together with that shared CSS block and left the settings page unstyled.
  // Guard every class the page uses against both stylesheets.
  const optionsHtml = readFileSync(path.join(extensionDir, 'options.html'), 'utf8');
  const optionsJs = readFileSync(path.join(extensionDir, 'options.js'), 'utf8');
  const css = ['sidepanel.css', 'options.css']
    .map((file) => readFileSync(path.join(extensionDir, file), 'utf8'))
    .join('\n');
  const defined = new Set([...css.matchAll(/\.([a-zA-Z_][\w-]*)/g)].map((match) => match[1]));

  const used = new Set();
  for (const match of optionsJs.matchAll(/className\s*=\s*(['"`])([^'"`]+)\1/g)) {
    for (const token of match[2].split(/\s+/)) {
      if (/^[a-zA-Z][\w-]*$/.test(token)) used.add(token);
    }
  }
  for (const match of optionsJs.matchAll(/classList\.(?:add|remove|toggle)\(\s*['"]([a-zA-Z][\w-]*)['"]/g)) {
    used.add(match[1]);
  }
  for (const match of optionsHtml.matchAll(/class="([^"]+)"/g)) {
    for (const token of match[1].split(/\s+/)) {
      if (/^[a-zA-Z][\w-]*$/.test(token)) used.add(token);
    }
  }
  const missing = [...used].filter((name) => !defined.has(name)).sort();
  assert.deepEqual(missing, [], `settings page classes without CSS: ${missing.join(', ')}`);

  // Explicit guards for the block restored in v1.9.3 from v1.8.4's sidepanel.css.
  for (const selector of [
    '.stack', '.service-card', '.service-main', '.service-name', '.service-meta',
    '.service-meta.wrap', '.service-actions', '.tiny-btn', '.tiny-btn:hover',
    '.tiny-btn.danger:hover', '.badge', '.badge.warn', '.badge.off', '.switch',
    '.switch input', '.switch .track', '.switch .track::after',
    '.switch input:checked + .track', '.switch input:checked + .track::after',
    '.switch input:focus-visible + .track', '.mt', '.dialog', '.dialog::backdrop',
    '.dialog[open]', '.dialog form', '.dialog-head', '.dialog-head h2', '.dialog-body',
    '.dialog-body .hint', '.dialog-foot', '.dialog-foot .btn.small', '.spacer',
    '.form-stack', '.check-row', '.check-row input', '.form-message',
    '.form-message.error', '.form-message.success',
  ]) {
    assert.ok(css.includes(selector), `settings page style missing: ${selector}`);
  }
});
