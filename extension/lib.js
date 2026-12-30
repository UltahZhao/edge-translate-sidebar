// 译侧栏 · shared pure helpers (used by the service worker, side panel and tests)

export const LANGUAGES = [
  { code: 'auto', name: '自动检测' },
  { code: 'zh-CN', name: '简体中文' },
  { code: 'zh-TW', name: '繁體中文' },
  { code: 'en', name: 'English' },
  { code: 'ja', name: '日本語' },
  { code: 'ko', name: '한국어' },
  { code: 'fr', name: 'Français' },
  { code: 'de', name: 'Deutsch' },
  { code: 'es', name: 'Español' },
  { code: 'ru', name: 'Русский' },
  { code: 'pt', name: 'Português' },
  { code: 'it', name: 'Italiano' },
  { code: 'ar', name: 'العربية' },
  { code: 'th', name: 'ไทย' },
  { code: 'vi', name: 'Tiếng Việt' },
];

export const TARGET_LANGUAGES = LANGUAGES.filter((item) => item.code !== 'auto');
export const LANGUAGE_NAMES = Object.fromEntries(LANGUAGES.map((item) => [item.code, item.name]));

export const DEFAULT_SETTINGS = Object.freeze({
  sourceLang: 'auto',
  targetLang: 'zh-CN',
  providerId: 'microsoft-free',
  ocrProviderId: 'windows-ocr',
  pageMode: 'bilingual',
  pageStyle: 'dashed-border',
  selectionEnabled: true,
  selectionMode: 'button',
  selectionShortcutEnabled: true,
  selectionShortcut: 'double-space',
});

// Selection translation keyboard shortcuts (v1.8.3). The default is a double
// tap of Space. Users can also record a chord such as Alt+D or a function key.
export const DEFAULT_SELECTION_SHORTCUT = 'double-space';
export const SELECTION_SHORTCUT_DOUBLE_WINDOW_MS = 450;
export const SELECTION_SHORTCUT_DOUBLE_KEYS = Object.freeze({
  'double-space': 'Space',
  'double-ctrl': 'Control',
  'double-alt': 'Alt',
  'double-shift': 'Shift',
});
const SELECTION_SHORTCUT_MODIFIERS = ['ctrl', 'alt', 'shift', 'meta'];
const SELECTION_SHORTCUT_KEY_PATTERN =
  /^(key[a-z]|digit[0-9]|f([1-9]|1[0-2])|space|enter|tab|backspace|delete|insert|home|end|pageup|pagedown|arrow(up|down|left|right)|minus|equal|bracket(left|right)|backslash|semicolon|quote|comma|period|slash|backquote)$/;

/** Normalize a chord like "Alt+D" / "ctrl+shift+s" to "alt+d"; "" if invalid. */
export function normalizeSelectionShortcutChord(raw) {
  const parts = String(raw || '')
    .toLowerCase()
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) return '';
  const modifiers = new Set();
  let key = '';
  for (const part of parts) {
    const normalized =
      part === 'control' ? 'ctrl' : part === 'win' || part === 'cmd' || part === 'command' ? 'meta' : part;
    if (SELECTION_SHORTCUT_MODIFIERS.includes(normalized)) {
      modifiers.add(normalized);
      continue;
    }
    if (key) return '';
    // Accept friendly "alt+d" / "ctrl+1" input too; the canonical form uses
    // KeyboardEvent.code names (KeyD, Digit1) so it is layout independent.
    key = /^[a-z]$/.test(normalized)
      ? `key${normalized}`
      : /^[0-9]$/.test(normalized)
        ? `digit${normalized}`
        : normalized;
  }
  if (!key || !SELECTION_SHORTCUT_KEY_PATTERN.test(key)) return '';
  // A plain key (other than a function key) would block typing/page keys, so
  // require double-tap form for those (double-space etc.) or a modifier.
  if (!modifiers.size && !/^f([1-9]|1[0-2])$/.test(key)) return '';
  return [...SELECTION_SHORTCUT_MODIFIERS.filter((modifier) => modifiers.has(modifier)), key].join('+');
}

/** Any stored value is coerced to a valid shortcut; the default is double-space. */
export function normalizeSelectionShortcut(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(SELECTION_SHORTCUT_DOUBLE_KEYS, raw)) return raw;
  return normalizeSelectionShortcutChord(raw) || DEFAULT_SELECTION_SHORTCUT;
}

/** Build the canonical chord for a keydown event; "" for modifier-only or unsupported keys. */
export function selectionShortcutFromKeyboardEvent(event) {
  const code = String(event?.code || '').toLowerCase();
  if (!code) return '';
  const modifiers = [];
  if (event.ctrlKey) modifiers.push('ctrl');
  if (event.altKey) modifiers.push('alt');
  if (event.shiftKey) modifiers.push('shift');
  if (event.metaKey) modifiers.push('meta');
  return normalizeSelectionShortcutChord([...modifiers, code].join('+'));
}

/** Human-readable label shown in the settings page. */
export function selectionShortcutLabel(value) {
  const shortcut = normalizeSelectionShortcut(value);
  const doubleLabels = {
    'double-space': '双击空格',
    'double-ctrl': '双击 Ctrl',
    'double-alt': '双击 Alt',
    'double-shift': '双击 Shift',
  };
  if (doubleLabels[shortcut]) return doubleLabels[shortcut];
  const modifierLabels = { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', meta: 'Win' };
  const keyLabels = {
    space: 'Space',
    enter: 'Enter',
    tab: 'Tab',
    backspace: 'Backspace',
    delete: 'Delete',
    insert: 'Insert',
    home: 'Home',
    end: 'End',
    pageup: 'PageUp',
    pagedown: 'PageDown',
    arrowup: 'ArrowUp',
    arrowdown: 'ArrowDown',
    arrowleft: 'ArrowLeft',
    arrowright: 'ArrowRight',
    minus: '-',
    equal: '=',
    bracketleft: '[',
    bracketright: ']',
    backslash: '\\',
    semicolon: ';',
    quote: "'",
    comma: ',',
    period: '.',
    slash: '/',
    backquote: '`',
  };
  return shortcut
    .split('+')
    .map((part) => {
      if (modifierLabels[part]) return modifierLabels[part];
      if (keyLabels[part]) return keyLabels[part];
      if (part.startsWith('key')) return part.slice(3).toUpperCase();
      if (part.startsWith('digit')) return part.slice(5);
      if (part.startsWith('f')) return part.toUpperCase();
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join('+');
}

export const PAGE_STYLES = Object.freeze([
  { id: 'dashed-border', name: '虚线边框', hint: '默认样式，用虚线边框包围译文' },
  { id: 'dashed-underline', name: '虚线下划线', hint: '译文下方显示虚线' },
  { id: 'thin-dashed', name: '细虚线下划线', hint: '更轻的细虚线下划线' },
  { id: 'dotted-underline', name: '点状下划线', hint: '点状下划线，适合轻量阅读' },
  { id: 'underline', name: '直线下划线', hint: '经典的下划线样式' },
  { id: 'highlight', name: '高亮', hint: '像荧光笔一样标记译文' },
  { id: 'paper', name: '白纸阴影', hint: '译文显示在白纸卡片中' },
  { id: 'blockquote', name: '引用', hint: '左侧引用线样式' },
  { id: 'italic', name: '斜体', hint: '译文使用斜体' },
  { id: 'bold', name: '加粗', hint: '译文加粗显示' },
  { id: 'weaken', name: '弱化', hint: '降低译文透明度，减少干扰' },
  { id: 'blur', name: '模糊（悬停显示）', hint: '译文默认模糊，鼠标悬停后清晰显示' },
  { id: 'none', name: '无样式', hint: '只追加译文，不添加额外样式' },
]);

export function normalizePageStyle(value) {
  return PAGE_STYLES.some((style) => style.id === value) ? value : 'dashed-border';
}

export function pageStyleName(id) {
  return PAGE_STYLES.find((style) => style.id === id)?.name || PAGE_STYLES[0].name;
}

export const PROVIDER_TYPES = {
  microsoft: {
    label: '微软翻译（免费）',
    hint: '使用 Edge / 必应内置的微软在线翻译接口，无需 API Key、免费；国内网络通常可直接使用。属于公共免费端点，请求过多时可能限流。',
  },
  google: {
    label: 'Google 翻译（免费接口）',
    hint: '无需 API Key，使用 translate.googleapis.com 的免费网页接口。它不是正式 SLA 接口，请求过多时可能被限流。',
  },
  mymemory: {
    label: 'MyMemory（免费）',
    hint: '免费在线翻译记忆库。需要指定源语言（不支持“自动检测”），单次长度也有限，适合短文本。',
  },
  deepl: {
    label: 'DeepL（API）',
    hint: '在 DeepL 开发者后台创建 API Key。免费版 Key 通常以 :fx 结尾，请选择 Free 套餐。',
  },
  baidu: {
    label: '百度翻译（开放平台 API）',
    hint: '在百度翻译开放平台创建“通用文本翻译”应用，填写 AppID 与密钥。个人开发者有免费额度。',
  },
  youdao: {
    label: '有道智云（文本翻译 API）',
    hint: '在网易有道智云创建文本翻译应用，填写应用 ID（App Key）与应用密钥（App Secret）。',
  },
  libre: {
    label: 'LibreTranslate（自部署 / 公共实例）',
    hint: '填写 LibreTranslate 的 /translate 地址。公共实例可能要求 API Key；也可以填自己或局域网部署的地址。',
  },
  openai: {
    label: 'OpenAI 兼容接口（DeepSeek、Ollama 等）',
    hint: '使用 /chat/completions 接口。Base URL 通常以 /v1 结尾；本地 Ollama 可留空 API Key。整页翻译会逐段调用模型并产生费用。',
  },
  custom: {
    label: '自定义 HTTP 接口',
    hint: '适用于任意 JSON HTTP 翻译接口。模板占位符：{text}（请求体 JSON 中会转义）、{source}、{target}。GET 中占位符会做 URL 编码。',
  },
};

export function providerTypeLabel(type) {
  return PROVIDER_TYPES[type]?.label || type || '未知服务';
}

export function providerTypeHint(type) {
  return PROVIDER_TYPES[type]?.hint || '';
}

export function defaultProviders() {
  return [
    {
      id: 'microsoft-free',
      type: 'microsoft',
      name: '微软翻译（免费）',
      enabled: true,
      config: {},
    },
    {
      id: 'google-free',
      type: 'google',
      name: 'Google 翻译（免费接口）',
      enabled: true,
      config: {},
    },
    {
      id: 'mymemory',
      type: 'mymemory',
      name: 'MyMemory 免费翻译',
      enabled: true,
      config: {},
    },
    {
      id: 'deepl',
      type: 'deepl',
      name: 'DeepL',
      enabled: false,
      config: { apiKey: '', plan: 'free' },
    },
    {
      id: 'baidu',
      type: 'baidu',
      name: '百度翻译',
      enabled: false,
      config: { appid: '', secret: '' },
    },
    {
      id: 'youdao',
      type: 'youdao',
      name: '有道智云',
      enabled: false,
      config: { appKey: '', appSecret: '' },
    },
    {
      id: 'libre',
      type: 'libre',
      name: 'LibreTranslate',
      enabled: false,
      config: { endpoint: '', apiKey: '' },
    },
    {
      id: 'openai',
      type: 'openai',
      name: 'OpenAI 兼容接口（DeepSeek 等）',
      enabled: false,
      config: { baseUrl: 'https://api.deepseek.com/v1', apiKey: '', model: 'deepseek-chat' },
    },
    {
      id: 'custom',
      type: 'custom',
      name: '自定义 HTTP 接口',
      enabled: false,
      config: {
        endpoint: '',
        method: 'POST',
        bodyType: 'json',
        headers: '',
        body: '{"text":"{text}","source":"{source}","target":"{target}"}',
        responsePath: '',
      },
    },
  ];
}

/**
 * Make sure providers stored by an older version also contain the built-in
 * free Microsoft translator (added in v1.8.0 as the default provider).
 * Existing user-configured providers are left untouched.
 */
export function ensureBuiltInProviders(providers) {
  const list = Array.isArray(providers) ? providers.slice() : defaultProviders();
  if (!list.some((provider) => provider && (provider.type === 'microsoft' || provider.id === 'microsoft-free'))) {
    const microsoft = defaultProviders().find((provider) => provider.id === 'microsoft-free');
    if (microsoft) list.unshift(microsoft);
  }
  return list;
}

export function defaultWebServices() {
  return [
    {
      id: 'web-google',
      name: 'Google 翻译',
      template: 'https://translate.google.com/?sl={sl}&tl={tl}&text={text}&op=translate',
    },
    {
      id: 'web-deepl',
      name: 'DeepL',
      template: 'https://www.deepl.com/translator#auto/zh/{text}',
    },
    {
      id: 'web-baidu',
      name: '百度翻译',
      template: 'https://fanyi.baidu.com/#auto/zh/{text}',
    },
    {
      id: 'web-bing',
      name: '必应翻译',
      template: 'https://www.bing.com/translator?to=zh-Hans&text={text}',
    },
  ];
}

// ---------------------------------------------------------------------------
// OCR providers (used by the screenshot-translation tab)
// ---------------------------------------------------------------------------

export const OCR_PROVIDER_TYPES = {
  windows: {
    label: 'Windows 本地 OCR（Windows OCR 助手）',
    hint: '使用 Windows 自带的 OCR 引擎，离线、免费、不上传图片。需要先双击扩展文件夹里的 ocr-helper\\start-windows-ocr.cmd 启动本机 OCR 助手，并保持它的窗口打开。',
  },
  rapidocr: {
    label: 'RapidOCR 本地服务（开源、Apache-2.0）',
    hint: 'RapidOCR 是 PaddleOCR 模型的 ONNX 轻量部署，CPU 也能快速离线运行，中英文/混排识别通常明显好于 Windows 自带 OCR。先安装 Python 3.9+ 并执行 pip install rapidocr_api，再双击扩展文件夹里的 ocr-helper\\start-rapidocr-api.cmd 启动本地服务。',
  },
  ocrspace: {
    label: 'OCR.space（API Key）',
    hint: '在 ocr.space/ocrapi/freekey 免费申请 API Key。免费版每天有额度，单张图片不超过 1MB；图片会上传到 OCR.space 的服务器。',
  },
  openaiVision: {
    label: 'AI 视觉模型（OpenAI 兼容）',
    hint: '通过 OpenAI 兼容的视觉对话接口（/chat/completions + image_url）识别截图文字。支持 GPT-4o、通义千问 VL、本地 Ollama 视觉模型等；图片会发送到该接口。',
  },
};

export function ocrTypeLabel(type) {
  return OCR_PROVIDER_TYPES[type]?.label || type || '未知 OCR 服务';
}

export function ocrTypeHint(type) {
  return OCR_PROVIDER_TYPES[type]?.hint || '';
}

export function defaultOcrProviders() {
  return [
    {
      id: 'windows-ocr',
      type: 'windows',
      name: 'Windows 本地 OCR（免费）',
      enabled: true,
      config: { endpoint: 'http://127.0.0.1:17890/ocr', language: 'auto' },
    },
    {
      id: 'rapidocr-api',
      type: 'rapidocr',
      name: 'RapidOCR 本地服务（开源）',
      enabled: true,
      config: { endpoint: 'http://127.0.0.1:9003/ocr' },
    },
    {
      id: 'ocrspace',
      type: 'ocrspace',
      name: 'OCR.space',
      enabled: false,
      config: { apiKey: '', engine: '2' },
    },
    {
      id: 'openai-vision',
      type: 'openaiVision',
      name: 'AI 视觉模型（OpenAI 兼容）',
      enabled: false,
      config: { baseUrl: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-4o-mini', prompt: '' },
    },
  ];
}

export function ocrProviderReadiness(provider) {
  const config = provider?.config || {};
  const missing = [];
  const need = (key, label) => {
    if (!String(config[key] ?? '').trim()) missing.push(label);
  };

  switch (provider?.type) {
    case 'windows':
      need('endpoint', 'OCR 助手地址');
      break;
    case 'rapidocr':
      need('endpoint', 'RapidOCR 服务地址');
      break;
    case 'ocrspace':
      need('apiKey', 'API Key');
      break;
    case 'openaiVision':
      need('baseUrl', 'Base URL');
      need('model', '视觉模型名称');
      if (!String(config.apiKey ?? '').trim() && !isLocalEndpoint(config.baseUrl)) {
        missing.push('API Key');
      }
      break;
    default:
      missing.push('可用的 OCR 服务类型');
  }

  return { ready: missing.length === 0, missing };
}

/**
 * Clean up OCR output, especially Windows OCR which puts spaces between CJK glyphs
 * ("扫 描 版" -> "扫描版") while leaving Latin word spacing intact.
 */
export function normalizeOcrText(text) {
  const cjk = '\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uF900-\\uFAFF\\u3040-\\u30FF\\uAC00-\\uD7AF';
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(new RegExp(`(?<=[${cjk}])[ \\t]+(?=[${cjk}])`, 'g'), '')
    .replace(/[ \t]+(?=[，。！？；：、）》」』】])/g, '')
    .replace(/(?<=[（《「『【])[ \t]+/g, '')
    .replace(/(?<=[，。！？；：、）》」』】])[ \t]+/g, '')
    .trim();
}

/**
 * Returns which user-supplied fields are still missing for a provider.
 * Providers without credentials (Google free endpoint, MyMemory) are always "ready".
 */
export function providerReadiness(provider) {
  const config = provider?.config || {};
  const missing = [];
  const need = (key, label) => {
    if (!String(config[key] ?? '').trim()) missing.push(label);
  };

  switch (provider?.type) {
    case 'microsoft':
    case 'google':
    case 'mymemory':
      break;
    case 'deepl':
      need('apiKey', 'API Key');
      break;
    case 'baidu':
      need('appid', 'AppID');
      need('secret', '密钥');
      break;
    case 'youdao':
      need('appKey', 'App Key');
      need('appSecret', 'App Secret');
      break;
    case 'libre':
      need('endpoint', '接口地址');
      break;
    case 'openai':
      need('baseUrl', 'Base URL');
      need('model', '模型名称');
      if (!String(config.apiKey ?? '').trim() && !isLocalEndpoint(config.baseUrl)) {
        missing.push('API Key');
      }
      break;
    case 'custom':
      need('endpoint', '接口地址');
      break;
    default:
      missing.push('可用的服务类型');
  }

  return { ready: missing.length === 0, missing };
}

function isLocalEndpoint(value) {
  try {
    const host = new URL(String(value || '')).hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') return true;
    if (host === 'host.docker.internal' || host.endsWith('.local')) return true;
    if (/^10\./.test(host) || /^192\.168\./.test(host)) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
    return false;
  } catch {
    return false;
  }
}

export function maxChunkForProvider(type) {
  switch (type) {
    case 'microsoft':
      return 1500;
    case 'google':
      return 4000;
    case 'deepl':
      return 4000;
    case 'baidu':
      return 1500;
    case 'youdao':
      return 2000;
    case 'libre':
      return 2000;
    case 'mymemory':
      return 450;
    case 'openai':
      return 3000;
    case 'custom':
      return 2000;
    default:
      return 2000;
  }
}

export function concurrencyForProvider(type) {
  switch (type) {
    case 'microsoft':
      return 3;
    case 'google':
      return 4;
    case 'mymemory':
      return 2;
    case 'openai':
      return 3;
    case 'deepl':
      return 3;
    case 'custom':
      return 3;
    default:
      return 2;
  }
}

/**
 * Native batch sizes for whole-page requests. Only providers that accept a
 * JSON array / text array and return results in order are listed here; other
 * providers keep one text per request but may still run concurrently.
 */
export function batchConfigForProvider(type) {
  switch (type) {
    case 'microsoft':
      return { maxItems: 10, maxChars: 3000 };
    case 'openai':
      return { maxItems: 12, maxChars: 6000 };
    case 'deepl':
      return { maxItems: 18, maxChars: 8000 };
    default:
      return { maxItems: 1, maxChars: 0 };
  }
}

// ---------------------------------------------------------------------------
// Language code mapping for the various providers
// ---------------------------------------------------------------------------

const DEEPL_SOURCE = {
  'zh-CN': 'ZH',
  'zh-TW': 'ZH',
  en: 'EN',
  ja: 'JA',
  ko: 'KO',
  fr: 'FR',
  de: 'DE',
  es: 'ES',
  ru: 'RU',
  pt: 'PT',
  it: 'IT',
  ar: 'AR',
  th: 'TH',
  vi: 'VI',
};

const DEEPL_TARGET = {
  'zh-CN': 'ZH-HANS',
  'zh-TW': 'ZH-HANT',
  en: 'EN-US',
  ja: 'JA',
  ko: 'KO',
  fr: 'FR',
  de: 'DE',
  es: 'ES',
  ru: 'RU',
  pt: 'PT-PT',
  it: 'IT',
  ar: 'AR',
  th: 'TH',
  vi: 'VI',
};

export function deepLSource(code) {
  if (!code || code === 'auto') return undefined;
  return DEEPL_SOURCE[code] || String(code).toUpperCase();
}

export function deepLTarget(code) {
  return DEEPL_TARGET[code] || String(code).toUpperCase();
}

const BAIDU_LANG = {
  'zh-CN': 'zh',
  'zh-TW': 'cht',
  en: 'en',
  ja: 'jp',
  ko: 'kor',
  fr: 'fra',
  de: 'de',
  es: 'spa',
  ru: 'ru',
  pt: 'pt',
  it: 'it',
  ar: 'ara',
  th: 'th',
  vi: 'vie',
};

export function baiduLang(code) {
  if (!code || code === 'auto') return 'auto';
  return BAIDU_LANG[code] || code;
}

const YOUDAO_LANG = {
  'zh-CN': 'zh-CHS',
  'zh-TW': 'zh-CHT',
  en: 'en',
  ja: 'ja',
  ko: 'ko',
  fr: 'fr',
  de: 'de',
  es: 'es',
  ru: 'ru',
  pt: 'pt',
  it: 'it',
  ar: 'ar',
  th: 'th',
  vi: 'vi',
};

export function youdaoLang(code) {
  if (!code || code === 'auto') return 'auto';
  return YOUDAO_LANG[code] || code;
}

export function libreLang(code) {
  if (!code || code === 'auto') return 'auto';
  if (code === 'zh-CN') return 'zh';
  if (code === 'zh-TW') return 'zt';
  if (code === 'pt') return 'pt';
  return String(code).split('-')[0].toLowerCase();
}

const MICROSOFT_LANG = {
  'zh-CN': 'zh-Hans',
  'zh-TW': 'zh-Hant',
};

/** Language code for the free Microsoft translatetext endpoint ('' = auto). */
export function microsoftLang(code) {
  if (!code || code === 'auto') return '';
  return MICROSOFT_LANG[code] || String(code).toLowerCase();
}

// ---------------------------------------------------------------------------
// Small text helpers
// ---------------------------------------------------------------------------

/**
 * Replace {name} tokens. Unknown tokens are kept untouched.
 * Used for custom HTTP templates and page links.
 */
export function fillTemplate(template, values) {
  return String(template ?? '').replace(/\{(\w+)\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key] ?? '') : match,
  );
}

/** Escape a value for embedding inside a JSON string literal (without quotes). */
export function escapeJsonString(value) {
  return JSON.stringify(String(value)).slice(1, -1);
}

/**
 * Read a dotted / bracketed path from an object: data.items[0].text
 */
export function getByPath(root, path) {
  if (root == null || !path) return undefined;
  const tokens = String(path)
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .map((part) => part.trim())
    .filter(Boolean);
  let current = root;
  for (const token of tokens) {
    if (current == null) return undefined;
    current = current[token];
  }
  return current;
}

/**
 * Parse the JSON string array expected from a batched LLM translation prompt.
 * Returns null when the response is malformed or has the wrong number of
 * items, allowing the caller to fall back to one request per paragraph.
 */
export function parseJsonStringArray(raw, expectedLength) {
  const expected = Number.isInteger(expectedLength) ? expectedLength : null;
  const normalize = (value) => {
    const candidate = Array.isArray(value)
      ? value
      : value && Array.isArray(value.translations)
        ? value.translations
        : value && Array.isArray(value.items)
          ? value.items
          : null;
    if (!candidate || !candidate.every((item) => typeof item === 'string')) return null;
    const out = candidate.map((item) => item.trim());
    if (expected === 0) return out.length === 0 ? out : null;
    if (out.some((item) => !item)) return null;
    return expected === null || out.length === expected ? out : null;
  };

  const text = String(raw ?? '').replace(/^\uFEFF/, '').trim();
  if (!text) return null;
  const candidates = [text];
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) candidates.push(fenced[1].trim());
  for (const [open, close] of [['[', ']'], ['{', '}']]) {
    const start = text.indexOf(open);
    const end = text.lastIndexOf(close);
    if (start >= 0 && end > start) candidates.push(text.slice(start, end + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      const normalized = normalize(parsed);
      if (normalized) return normalized;
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

/**
 * Build the pieces sent to a provider.
 *
 * Whole lines/paragraphs are kept together for translation quality. Whitespace and
 * newlines are emitted as raw pieces so the original formatting survives. Overlong
 * lines are split at sentence punctuation or whitespace.
 *
 * @returns {{text: string, translate: boolean}[]}
 */
export function buildTranslationChunks(text, maxLen = 2000) {
  const source = String(text ?? '');
  const chunks = [];
  if (!source) return chunks;
  const limit = Math.max(40, Number(maxLen) || 2000);

  const push = (value, translate) => {
    if (value) chunks.push({ text: value, translate });
  };

  // Split on line breaks but keep the break characters as raw pieces.
  const lines = source.split(/(\r\n|\n|\r)/);
  for (const line of lines) {
    if (!line) continue;
    if (/^\r?\n$/.test(line) || /^\r$/.test(line)) {
      push(line, false);
      continue;
    }
    if (!line.trim()) {
      push(line, false);
      continue;
    }
    if (/^\s+$/.test(line)) {
      push(line, false);
      continue;
    }

    const match = line.match(/^(\s*)([\s\S]*?)(\s*)$/);
    const leading = match ? match[1] : '';
    const core = match ? match[2] : line;
    const trailing = match ? match[3] : '';
    push(leading, false);

    let rest = core;
    while (rest.length > limit) {
      const window = rest.slice(0, limit);
      let cut = -1;
      // Prefer ending after sentence punctuation.
      for (let i = window.length - 1; i >= Math.floor(limit * 0.4); i -= 1) {
        if ('。！？.!?；;…'.includes(window[i])) {
          cut = i + 1;
          break;
        }
      }
      if (cut <= 0) {
        const space = Math.max(window.lastIndexOf(' '), window.lastIndexOf('\t'));
        if (space > Math.floor(limit * 0.3)) cut = space;
      }
      if (cut <= 0) cut = limit;

      let piece = rest.slice(0, cut).trim();
      rest = rest.slice(cut);
      let glue = '';
      const seam = rest.match(/^\s+/);
      if (seam) {
        glue = seam[0];
        rest = rest.slice(glue.length);
      }
      push(piece, true);
      push(glue, false);
    }
    if (rest.trim()) push(rest.trim(), true);
    push(trailing, false);
  }

  return chunks;
}

// ---------------------------------------------------------------------------
// MD5 (needed by the Baidu API signature; Web Crypto has no MD5)
// ---------------------------------------------------------------------------

export function md5(input) {
  const bytes = new TextEncoder().encode(String(input));
  const len = bytes.length;
  const bitLen = len * 8;
  const paddedLen = (((len + 8) >>> 6) + 1) << 6;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLen >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  const shifts = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const table = new Uint32Array(64);
  for (let i = 0; i < 64; i += 1) {
    table[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  }

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let offset = 0; offset < paddedLen; offset += 64) {
    const words = new Uint32Array(16);
    for (let i = 0; i < 16; i += 1) {
      words[i] = view.getUint32(offset + i * 4, true);
    }
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i += 1) {
      let f;
      let g;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      const sum = ((f >>> 0) + a + table[i] + words[g]) >>> 0;
      const x = shifts[i];
      const rotated = ((sum << x) | (sum >>> (32 - x))) >>> 0;
      const next = (b + rotated) >>> 0;
      a = d;
      d = c;
      c = b;
      b = next;
    }
    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  return Array.from(out, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------------------
// Provider / OCR form-field metadata (shared by sidepanel and options page)
// ---------------------------------------------------------------------------

export const PROVIDER_FIELDS = {
  microsoft: [],
  google: [],
  mymemory: [
    {
      key: 'email',
      label: '邮箱（可选）',
      type: 'email',
      placeholder: 'you@example.com',
      hint: '填写后 MyMemory 的每日免费额度会更高；可留空。',
    },
  ],
  deepl: [
    {
      key: 'apiKey',
      label: 'API Key',
      type: 'password',
      placeholder: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx:fx',
      required: true,
      hint: '在 DeepL 开发者后台创建。Free 套餐的 Key 通常以 :fx 结尾。',
    },
    {
      key: 'plan',
      label: '套餐 / 接口',
      type: 'select',
      defaultValue: 'free',
      options: [
        { value: 'free', label: 'Free（api-free.deepl.com）' },
        { value: 'pro', label: 'Pro（api.deepl.com）' },
      ],
    },
  ],
  baidu: [
    {
      key: 'appid',
      label: 'AppID',
      type: 'text',
      placeholder: '百度翻译开放平台的 AppID',
      required: true,
      hint: '在百度翻译开放平台创建“通用文本翻译”应用后获取。',
    },
    {
      key: 'secret',
      label: '密钥',
      type: 'password',
      placeholder: '应用的密钥',
      required: true,
    },
  ],
  youdao: [
    {
      key: 'appKey',
      label: 'App Key（应用 ID）',
      type: 'text',
      placeholder: '有道智云应用的 App Key',
      required: true,
    },
    {
      key: 'appSecret',
      label: 'App Secret（应用密钥）',
      type: 'password',
      placeholder: '有道智云应用的 App Secret',
      required: true,
    },
  ],
  libre: [
    {
      key: 'endpoint',
      label: '接口地址（/translate）',
      type: 'url',
      placeholder: 'https://libretranslate.com/translate',
      required: true,
      hint: '填写完整的 /translate 地址，例如 https://libretranslate.com/translate。公共实例可能需要 API Key；自建实例填局域网地址也可以。',
    },
    {
      key: 'apiKey',
      label: 'API Key（可选）',
      type: 'password',
      placeholder: '公共实例或自建实例要求时填写',
    },
  ],
  openai: [
    {
      key: 'baseUrl',
      label: 'Base URL',
      type: 'url',
      placeholder: 'https://api.deepseek.com/v1',
      defaultValue: 'https://api.deepseek.com/v1',
      required: true,
      hint: '通常以 /v1 结尾，程序会自动补 /chat/completions。也可填本地 Ollama 的 http://localhost:11434/v1。',
    },
    {
      key: 'apiKey',
      label: 'API Key（本地 Ollama 可留空）',
      type: 'password',
      placeholder: 'sk-...',
    },
    {
      key: 'model',
      label: '模型名称',
      type: 'text',
      placeholder: 'deepseek-chat',
      defaultValue: 'deepseek-chat',
      required: true,
    },
    {
      key: 'systemPrompt',
      label: '系统提示词（可选）',
      type: 'textarea',
      placeholder: '留空使用内置翻译提示词',
      rows: 2,
      hint: '留空时：把文本翻译成目标语言，只输出译文。',
    },
  ],
  custom: [
    {
      key: 'endpoint',
      label: '接口地址',
      type: 'url',
      placeholder: 'https://api.example.com/translate',
      required: true,
      hint: 'GET 时可在地址中用 {text}、{source}、{target}（会被 URL 编码）。',
    },
    {
      key: 'method',
      label: '请求方法',
      type: 'select',
      defaultValue: 'POST',
      options: [
        { value: 'POST', label: 'POST' },
        { value: 'GET', label: 'GET' },
      ],
    },
    {
      key: 'bodyType',
      label: 'POST 请求体格式',
      type: 'select',
      defaultValue: 'json',
      options: [
        { value: 'json', label: 'JSON' },
        { value: 'form', label: '表单（x-www-form-urlencoded）' },
      ],
    },
    {
      key: 'headers',
      label: '请求头 JSON（可选）',
      type: 'textarea',
      placeholder: '{"Authorization":"Bearer xxx"}',
      rows: 2,
      hint: '必须是 JSON 对象。值里也能使用 {text}、{source}、{target}。',
    },
    {
      key: 'body',
      label: '请求体模板',
      type: 'textarea',
      defaultValue: '{"text":"{text}","source":"{source}","target":"{target}"}',
      rows: 3,
      hint: 'JSON 格式时，{text} 会自动做 JSON 字符串转义，必须放在引号内。表单格式时占位符会做 URL 编码。',
    },
    {
      key: 'responsePath',
      label: '响应取值路径（留空 = 纯文本）',
      type: 'text',
      placeholder: '例如 data.translatedText 或 data.translations.0.translatedText',
      hint: '支持点号和数组下标，例如 choices[0].text。路径为空时直接把整个响应正文当译文。',
    },
  ],
};

export const OCR_FIELDS = {
  windows: [
    {
      key: 'endpoint',
      label: 'OCR 助手地址',
      type: 'url',
      defaultValue: 'http://127.0.0.1:17890/ocr',
      placeholder: 'http://127.0.0.1:17890/ocr',
      required: true,
      hint: '先双击扩展文件夹里的 ocr-helper\\start-windows-ocr.cmd 启动本机 OCR 助手（保持它的小窗口打开）。',
    },
    {
      key: 'language',
      label: '识别语言',
      type: 'select',
      defaultValue: 'auto',
      options: [
        { value: 'auto', label: '自动（优先使用简体中文引擎）' },
        { value: 'zh-Hans-CN', label: '简体中文' },
        { value: 'en-US', label: 'English (US)' },
        { value: 'ja-JP', label: '日本語' },
        { value: 'ko-KR', label: '한국어' },
      ],
      hint: '需要在 Windows 设置里安装对应的 OCR 语言包；自动模式会优先使用已安装的简体中文引擎（它也能识别英文）。',
    },
  ],
  rapidocr: [
    {
      key: 'endpoint',
      label: 'RapidOCR API 地址',
      type: 'url',
      defaultValue: 'http://127.0.0.1:9003/ocr',
      placeholder: 'http://127.0.0.1:9003/ocr',
      required: true,
      hint: '先装好 rapidocr_api 并运行 ocr-helper\\start-rapidocr-api.cmd（默认端口 9003）。RapidOCR 开源免费、本地离线，中英文和混排小字通常明显好于 Windows 自带 OCR。',
    },
  ],
  ocrspace: [
    {
      key: 'apiKey',
      label: 'API Key',
      type: 'password',
      placeholder: 'OCR.space 免费 API Key',
      required: true,
      hint: '在 ocr.space/ocrapi/freekey 免费申请。免费版每天有额度，单文件不超过 1MB；选区图片会上传到 OCR.space。',
    },
    {
      key: 'engine',
      label: 'OCR 引擎',
      type: 'select',
      defaultValue: '2',
      options: [
        { value: '2', label: 'Engine 2（推荐，自动识别语言）' },
        { value: '3', label: 'Engine 3（更准但更慢，额度更少）' },
      ],
    },
  ],
  openaiVision: [
    {
      key: 'baseUrl',
      label: 'Base URL',
      type: 'url',
      defaultValue: 'https://api.openai.com/v1',
      placeholder: 'https://api.openai.com/v1',
      required: true,
      hint: 'OpenAI 兼容 /chat/completions 地址，程序会自动补 /chat/completions。国内模型可填通义千问的 https://dashscope.aliyuncs.com/compatible-mode/v1 等。',
    },
    {
      key: 'apiKey',
      label: 'API Key（本地 Ollama 可留空）',
      type: 'password',
      placeholder: 'sk-...',
    },
    {
      key: 'model',
      label: '视觉模型名称',
      type: 'text',
      defaultValue: 'gpt-4o-mini',
      placeholder: 'gpt-4o-mini / qwen-vl-plus / llava...',
      required: true,
      hint: '模型必须支持图片输入（image_url 内容块）。',
    },
    {
      key: 'prompt',
      label: '识别提示词（可选）',
      type: 'textarea',
      rows: 2,
      placeholder: '留空使用内置 OCR 提示词',
      hint: '留空时：识别图片全部文字，只输出纯文本，不翻译、不解释。',
    },
  ],
};

// ---------------------------------------------------------------------------
// PDF reader helpers (shared by the side panel and the unit tests)
// ---------------------------------------------------------------------------

// Accept the URL typed into the PDF tab: trim it, add https:// when the user
// omitted the scheme, and only allow http/https (the PDF.js viewer fetches it).
export function normalizePdfSourceUrl(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return { ok: false, error: '请输入 PDF 网址。' };
  if (/^[a-zA-Z]:[\\/]/.test(text)) {
    return { ok: false, error: '这是本地文件路径；请用「打开本地 PDF」选择文件。' };
  }
  let url;
  try {
    url = new URL(text.includes('://') ? text : `https://${text}`);
  } catch {
    return { ok: false, error: '网址格式不正确，请检查后重试。' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, error: '只支持 http/https 的 PDF 网址；本地文件请用「打开本地 PDF」。' };
  }
  return { ok: true, url: url.href };
}

// "打开当前标签页 PDF" is conservative: only URLs whose path ends with .pdf
// are recognised. A PDF served without the extension can still be opened by
// pasting its URL into the PDF tab input.
export function looksLikePdfUrl(raw) {
  try {
    const url = new URL(String(raw ?? ''));
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    return /\.pdf$/i.test(url.pathname);
  } catch {
    return false;
  }
}

// Stricter "this is a PDF document URL" check used by the context-menu /
// tab-URL resolution. Local file:// PDFs are recognised too (the side panel's
// manual URL input keeps rejecting them; there the file picker is used).
export function isPdfDocumentUrl(raw) {
  try {
    const url = new URL(String(raw ?? ''));
    if (url.protocol !== 'http:' && url.protocol !== 'https:' && url.protocol !== 'file:') {
      return false;
    }
    return /\.pdf$/i.test(url.pathname);
  } catch {
    return false;
  }
}
