// 译侧栏 · content script (injected on demand into the active page's isolated world)
// Translates the page in place: bilingual (appends translation blocks) or replace mode.

(() => {
  if (globalThis.__tsbContentLoaded) return;
  globalThis.__tsbContentLoaded = true;

  const MAX_GROUPS = 1500;
  const LETTER_RE = /\p{L}/u;
  const CACHE_KEY_PREFIX = 'tsbPageCache:';
  const CACHE_INDEX_KEY = 'tsbPageCacheIndex';
  const CACHE_MAX_PAGES = 24;
  const CACHE_MAX_ENTRIES_PER_PAGE = 1600;
  const CACHE_MAX_CHARS_PER_PAGE = 1200000;
  const PAGE_CACHE_KEY = `${CACHE_KEY_PREFIX}${location.href.split('#')[0]}`;
  const PAGE_STYLE_IDS = new Set([
    'dashed-border',
    'dashed-underline',
    'thin-dashed',
    'dotted-underline',
    'underline',
    'highlight',
    'paper',
    'blockquote',
    'italic',
    'bold',
    'weaken',
    'blur',
    'none',
  ]);

  const SKIP_SELECTOR = [
    'script',
    'style',
    'noscript',
    'template',
    'textarea',
    'select',
    'option',
    'code',
    'pre',
    'kbd',
    'samp',
    'svg',
    'canvas',
    'iframe',
    'object',
    'embed',
    'video',
    'audio',
    'math',
    '[translate="no"]',
    '.notranslate',
    '[aria-hidden="true"]',
    '[data-tsb="translation"]',
  ].join(',');

  const INLINE_DISPLAY = new Set([
    'inline',
    'inline-block',
    'inline-flex',
    'inline-grid',
    'inline-table',
    'contents',
    'ruby',
    'ruby-base',
    'ruby-text',
    'ruby-base-container',
    'ruby-text-container',
  ]);

  const state = {
    runId: 0,
    status: 'idle',
    done: 0,
    total: 0,
    mode: null,
    target: null,
    message: '',
    truncated: false,
    insertedBlocks: 0,
    originals: new Map(),
    translations: new Map(),
    cacheHits: 0,
    cacheMisses: 0,
    style: 'dashed-border',
    provider: null,
    source: 'auto',
    concurrency: 2,
    batchSize: 1,
    batchChars: 0,
  };

  function normalizeStyle(value) {
    return PAGE_STYLE_IDS.has(value) ? value : 'dashed-border';
  }

  function publicStatus() {
    return {
      status: state.status,
      done: state.done,
      total: state.total,
      mode: state.mode,
      target: state.target,
      message: state.message,
      truncated: state.truncated,
      insertedBlocks: state.insertedBlocks,
      runId: state.runId,
    };
  }

  function publish() {
    chrome.runtime
      .sendMessage({ type: 'TSB_PAGE_PROGRESS', ...publicStatus() })
      .catch(() => {});
  }

  function isSkipped(element) {
    if (!element || element.nodeType !== 1) return true;
    if (element.closest(SKIP_SELECTOR)) return true;
    if (element.isContentEditable) return true;
    return false;
  }

  function looksLikeTarget(text, target) {
    if (!text) return true;
    const letters = text.match(/\p{L}/gu) || [];
    if (!letters.length) return true;
    const count = (regex) => (text.match(regex) || []).length;
    const ratio = (n) => n / letters.length;

    switch (target) {
      case 'zh-CN':
      case 'zh-TW':
        return ratio(count(/[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/g)) > 0.5;
      case 'ja':
        return ratio(count(/[\u3040-\u30FF]/g)) > 0.15;
      case 'ko':
        return ratio(count(/[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/g)) > 0.5;
      case 'ru':
        return ratio(count(/[\u0400-\u04FF]/g)) > 0.5;
      case 'ar':
        return ratio(count(/[\u0600-\u06FF\u0750-\u077F]/g)) > 0.5;
      case 'th':
        return ratio(count(/[\u0E00-\u0E7F]/g)) > 0.5;
      case 'en':
        return ratio(count(/[A-Za-z]/g)) > 0.85;
      default:
        return false;
    }
  }

  function ensureStyle() {
    if (document.getElementById('tsb-page-style')) return;
    const style = document.createElement('style');
    style.id = 'tsb-page-style';
    style.textContent = `
      [data-tsb="translation"].tsb-translation-block {
        display: block !important;
        margin: 0.35em 0 0.15em !important;
        padding: 0 !important;
        border: 0 !important;
        border-radius: 0 !important;
        background: transparent !important;
        color: inherit !important;
        font: inherit !important;
        font-size: 0.97em !important;
        line-height: 1.55 !important;
        text-decoration: none !important;
        white-space: pre-wrap !important;
        opacity: 1 !important;
        box-shadow: none !important;
        font-style: normal !important;
        font-weight: inherit !important;
      }
      [data-tsb="translation"].tsb-translation-block[data-tsb-style="dashed-border"] {
        border: 1px dashed #0d9482 !important;
        border-radius: 8px !important;
        padding: 0.38em 0.62em !important;
        background: rgba(13, 148, 130, 0.055) !important;
      }
      [data-tsb="translation"].tsb-translation-block[data-tsb-style="dashed-underline"] {
        border-bottom: 2px dashed #0d9482 !important;
        padding-bottom: 0.12em !important;
      }
      [data-tsb="translation"].tsb-translation-block[data-tsb-style="thin-dashed"] {
        border-bottom: 1px dashed rgba(13, 148, 130, 0.7) !important;
        padding-bottom: 0.1em !important;
      }
      [data-tsb="translation"].tsb-translation-block[data-tsb-style="dotted-underline"] {
        border-bottom: 2px dotted #0d9482 !important;
        padding-bottom: 0.12em !important;
      }
      [data-tsb="translation"].tsb-translation-block[data-tsb-style="underline"] {
        border-bottom: 1px solid #0d9482 !important;
        padding-bottom: 0.1em !important;
      }
      [data-tsb="translation"].tsb-translation-block[data-tsb-style="highlight"] {
        display: inline !important;
        padding: 0.04em 0.16em !important;
        border-radius: 2px !important;
        background: rgba(255, 232, 112, 0.72) !important;
        box-decoration-break: clone !important;
        -webkit-box-decoration-break: clone !important;
      }
      [data-tsb="translation"].tsb-translation-block[data-tsb-style="paper"] {
        margin-top: 0.45em !important;
        padding: 0.48em 0.68em !important;
        border: 1px solid #e5e7eb !important;
        border-radius: 9px !important;
        background: #ffffff !important;
        color: #1f2937 !important;
        box-shadow: 0 2px 8px rgba(15, 23, 42, 0.12) !important;
      }
      [data-tsb="translation"].tsb-translation-block[data-tsb-style="blockquote"] {
        border-left: 3px solid #0d9482 !important;
        padding: 0.04em 0 0.04em 0.72em !important;
        opacity: 0.95 !important;
      }
      [data-tsb="translation"].tsb-translation-block[data-tsb-style="italic"] {
        font-style: italic !important;
      }
      [data-tsb="translation"].tsb-translation-block[data-tsb-style="bold"] {
        font-weight: 700 !important;
      }
      [data-tsb="translation"].tsb-translation-block[data-tsb-style="weaken"] {
        opacity: 0.68 !important;
      }
      [data-tsb="translation"].tsb-translation-block[data-tsb-style="blur"] {
        filter: blur(4px) !important;
        transition: filter 0.15s ease !important;
      }
      [data-tsb="translation"].tsb-translation-block[data-tsb-style="blur"]:hover {
        filter: none !important;
      }
      [data-tsb="translation"].tsb-translation-block[data-tsb-style="none"] {
        padding: 0 !important;
      }
      @media (prefers-color-scheme: dark) {
        [data-tsb="translation"].tsb-translation-block[data-tsb-style="dashed-border"] {
          border-color: #2dd4bf !important;
          background: rgba(45, 212, 191, 0.07) !important;
        }
        [data-tsb="translation"].tsb-translation-block[data-tsb-style="dashed-underline"],
        [data-tsb="translation"].tsb-translation-block[data-tsb-style="thin-dashed"],
        [data-tsb="translation"].tsb-translation-block[data-tsb-style="dotted-underline"],
        [data-tsb="translation"].tsb-translation-block[data-tsb-style="underline"],
        [data-tsb="translation"].tsb-translation-block[data-tsb-style="blockquote"] {
          border-color: #2dd4bf !important;
        }
        [data-tsb="translation"].tsb-translation-block[data-tsb-style="highlight"] {
          background: rgba(250, 204, 21, 0.26) !important;
        }
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function applyStyleToExisting() {
    document.querySelectorAll('[data-tsb="translation"]').forEach((element) => {
      element.dataset.tsbStyle = state.style;
    });
  }

  function restoreDom() {
    for (const [node, original] of state.originals) {
      if (!node.isConnected) continue;
      try {
        node.nodeValue = original;
      } catch {
        // The node may have become read-only; nothing else to do.
      }
    }
    state.originals.clear();
    try {
      document.querySelectorAll('[data-tsb="translation"]').forEach((element) => element.remove());
      const style = document.getElementById('tsb-page-style');
      if (style) style.remove();
    } catch {
      // ignore
    }
    state.insertedBlocks = 0;
  }

  // -------------------------------------------------------------------------
  // Collecting text
  // -------------------------------------------------------------------------

  function collectBilingualGroups(target) {
    const displayCache = new WeakMap();
    const getDisplay = (element) => {
      if (!displayCache.has(element)) {
        displayCache.set(element, getComputedStyle(element).display);
      }
      return displayCache.get(element);
    };
    const findBlockRoot = (element) => {
      let current = element;
      while (current && current !== document.body && current !== document.documentElement) {
        const display = getDisplay(current);
        if (display === 'none') return null;
        if (!INLINE_DISPLAY.has(display)) return current;
        current = current.parentElement;
      }
      return null;
    };

    const buckets = new Map(); // block element -> text nodes directly owned by it
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const value = node.nodeValue || '';
      if (!value.trim() || !LETTER_RE.test(value)) continue;
      const parent = node.parentElement;
      if (!parent || isSkipped(parent)) continue;
      const block = findBlockRoot(parent);
      if (!block) continue;
      let bucket = buckets.get(block);
      if (!bucket) {
        bucket = [];
        buckets.set(block, bucket);
      }
      bucket.push(node);
    }

    const groups = new Map(); // key text -> { text, blocks: [] }
    for (const [block, nodes] of buckets) {
      if (!block.isConnected) continue;
      const text = nodes
        .map((textNode) => textNode.nodeValue || '')
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
      if (text.length < 2 || !LETTER_RE.test(text)) continue;
      if (looksLikeTarget(text, target)) continue;
      let group = groups.get(text);
      if (!group) {
        group = { text, blocks: [] };
        groups.set(text, group);
      }
      group.blocks.push(block);
    }
    return [...groups.values()];
  }

  function collectReplaceGroups(target) {
    const groups = new Map(); // core text -> { text, nodes: [] }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const value = node.nodeValue || '';
      if (!value.trim()) continue;
      const parent = node.parentElement;
      if (!parent || isSkipped(parent)) continue;
      const match = value.match(/^(\s*)([\s\S]*?)(\s*)$/);
      const core = match ? match[2] : value;
      if (!core || !LETTER_RE.test(core)) continue;
      if (looksLikeTarget(core, target)) continue;
      let group = groups.get(core);
      if (!group) {
        group = { text: core, nodes: [] };
        groups.set(core, group);
      }
      group.nodes.push(node);
    }
    return [...groups.values()];
  }

  // -------------------------------------------------------------------------
  // Applying translations
  // -------------------------------------------------------------------------

  function applyBilingual(task, translated) {
    const clean = String(translated || '').trim();
    if (!clean || clean === task.text) return;
    for (const block of task.blocks) {
      if (!block.isConnected) continue;
      if (block.querySelector(':scope > [data-tsb="translation"]')) continue;
      const span = document.createElement('span');
      span.className = 'tsb-translation-block';
      span.dataset.tsb = 'translation';
      span.dataset.tsbStyle = state.style;
      span.setAttribute('translate', 'no');
      span.lang = state.target || '';
      span.textContent = clean;
      block.appendChild(span);
      state.insertedBlocks += 1;
    }
  }

  function applyReplace(task, translated) {
    const clean = String(translated || '').trim();
    if (!clean) return;
    for (const node of task.nodes) {
      if (!node.isConnected || state.originals.has(node)) continue;
      const current = node.nodeValue || '';
      const match = current.match(/^(\s*)([\s\S]*?)(\s*)$/);
      const leading = match ? match[1] : '';
      const core = match ? match[2] : current;
      const trailing = match ? match[3] : '';
      if (clean === core.trim()) continue;
      state.originals.set(node, current);
      node.nodeValue = leading + clean + trailing;
      state.insertedBlocks += 1;
    }
  }

  // -------------------------------------------------------------------------
  // Orchestration
  // -------------------------------------------------------------------------

  function translationCacheKey(provider, source, target, text) {
    const config = provider?.config || {};
    const signature = [
      provider?.id || '',
      provider?.type || '',
      config.baseUrl || config.endpoint || '',
      config.model || '',
      config.systemPrompt || '',
      config.body || '',
      config.responsePath || '',
      config.plan || '',
    ].join('\u0002');
    return [signature, source || 'auto', target || '', text].join('\u0001');
  }

  // -------------------------------------------------------------------------
  // Persistent per-page translation cache (chrome.storage.local)
  //   - Keyed by the page URL (without the #hash); entries are keyed by the
  //     full provider/source/target/text signature above, so switching provider,
  //     model, prompt or target language never reuses stale translations.
  //   - After a refresh the in-memory map is empty again, but the content
  //     script reloads the record before translating, so repeated page
  //     translations are applied instantly without new API requests.
  //   - Records are bounded (entries / characters per page, number of pages);
  //     old pages are pruned and quota errors are tolerated.
  // -------------------------------------------------------------------------

  let persistTimer = null;

  async function loadPageCache() {
    try {
      const stored = await chrome.storage.local.get(PAGE_CACHE_KEY);
      const record = stored?.[PAGE_CACHE_KEY];
      const entries = record && typeof record === 'object' ? record.entries : null;
      if (!entries || typeof entries !== 'object') return;
      for (const [key, value] of Object.entries(entries)) {
        if (typeof value === 'string' && value.trim() && !state.translations.has(key)) {
          state.translations.set(key, value);
        }
      }
    } catch {
      // The cache is an optimization only; ignore storage failures.
    }
  }

  async function persistPageCache() {
    if (!state.translations.size) return;
    try {
      const entries = {};
      let count = 0;
      let chars = 0;
      const list = [...state.translations.entries()];
      for (let i = list.length - 1; i >= 0 && count < CACHE_MAX_ENTRIES_PER_PAGE; i -= 1) {
        const [key, value] = list[i];
        if (typeof value !== 'string' || !value.trim()) continue;
        const size = key.length + value.length;
        if (count > 0 && chars + size > CACHE_MAX_CHARS_PER_PAGE) continue;
        entries[key] = value;
        count += 1;
        chars += size;
      }
      const record = { url: PAGE_CACHE_KEY.slice(CACHE_KEY_PREFIX.length), updatedAt: Date.now(), entries };
      await chrome.storage.local.set({ [PAGE_CACHE_KEY]: record });
      const stored = await chrome.storage.local.get(CACHE_INDEX_KEY);
      const previous = Array.isArray(stored?.[CACHE_INDEX_KEY]) ? stored[CACHE_INDEX_KEY] : [];
      const index = previous.filter(
        (item) => item && typeof item.key === 'string' && item.key !== PAGE_CACHE_KEY,
      );
      index.unshift({ key: PAGE_CACHE_KEY, updatedAt: record.updatedAt });
      const keep = index.slice(0, CACHE_MAX_PAGES);
      const drop = index.slice(CACHE_MAX_PAGES).map((item) => item.key);
      if (drop.length) {
        try {
          await chrome.storage.local.remove(drop);
        } catch {
          // ignore pruning failures
        }
      }
      await chrome.storage.local.set({ [CACHE_INDEX_KEY]: keep });
    } catch {
      // Quota exceeded or storage unavailable: discard this page's record
      // rather than failing the translation that is already on screen.
      try {
        await chrome.storage.local.remove(PAGE_CACHE_KEY);
      } catch {
        // ignore
      }
    }
  }

  function schedulePersistCache() {
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      void persistPageCache();
    }, 900);
  }

  async function requestMissingTranslations(missing, batchMode, msg) {
    if (!missing.length) return [];
    if (batchMode) {
      let response;
      try {
        response = await chrome.runtime.sendMessage({
          type: 'TSB_TRANSLATE_BATCH',
          texts: missing.map((item) => item.task.text),
          source: msg.source,
          target: msg.target,
          provider: msg.provider,
        });
      } catch (error) {
        throw new Error(`无法连接翻译服务：${error?.message || error}`);
      }
      if (!response?.ok) throw new Error(response?.error || '翻译失败');
      if (!Array.isArray(response.translations) || response.translations.length !== missing.length) {
        throw new Error('翻译服务返回的批量译文数量不一致，请稍后重试。');
      }
      return response.translations;
    }

    const results = [];
    for (const item of missing) {
      let response;
      try {
        response = await chrome.runtime.sendMessage({
          type: 'TSB_TRANSLATE',
          text: item.task.text,
          source: msg.source,
          target: msg.target,
          provider: msg.provider,
        });
      } catch (error) {
        throw new Error(`无法连接翻译服务：${error?.message || error}`);
      }
      if (!response?.ok) throw new Error(response?.error || '翻译失败');
      results.push(response.text);
    }
    return results;
  }

  async function runWorkers(tasks, runId, msg) {
    let cursor = 0;
    let failed = null;
    const total = tasks.length;
    const concurrency = Math.max(1, Math.min(6, Number(msg.concurrency) || 2));
    const batchSize = Math.max(1, Math.min(24, Number(msg.batchSize) || 1));
    const batchChars = Math.max(0, Number(msg.batchChars) || 0);
    const batchMode = batchSize > 1;
    const provider = msg.provider;
    const source = msg.source || 'auto';
    const target = msg.target || '';

    const worker = async () => {
      while (true) {
        if (state.runId !== runId || failed) return;
        const batch = [];
        let chars = 0;
        while (cursor < total && batch.length < batchSize) {
          const task = tasks[cursor];
          if (batch.length > 0 && batchChars > 0 && chars + task.text.length > batchChars) break;
          batch.push(task);
          cursor += 1;
          chars += task.text.length;
        }
        if (!batch.length) return;

        const missing = [];
        for (const task of batch) {
          const key = translationCacheKey(provider, source, target, task.text);
          const cached = state.translations.get(key);
          if (typeof cached === 'string' && cached.trim()) {
            if (state.mode === 'replace') applyReplace(task, cached);
            else applyBilingual(task, cached);
            state.done += 1;
            state.cacheHits += 1;
          } else {
            missing.push({ task, key });
          }
        }

        const results = await requestMissingTranslations(missing, batchMode, msg);
        if (state.runId !== runId) return;
        state.cacheMisses += missing.length;
        for (let index = 0; index < missing.length; index += 1) {
          const clean = String(results[index] ?? '').trim();
          if (!clean) throw new Error('翻译服务返回了空译文。');
          state.translations.set(missing[index].key, clean);
          if (state.mode === 'replace') applyReplace(missing[index].task, clean);
          else applyBilingual(missing[index].task, clean);
          state.done += 1;
        }
        if (missing.length) schedulePersistCache();
        publish();
      }
    };

    const workers = [];
    for (let i = 0; i < Math.min(concurrency, total); i += 1) {
      workers.push(
        worker().catch((error) => {
          if (!failed) failed = error;
        }),
      );
    }
    await Promise.all(workers);

    if (state.runId !== runId) return;
    if (failed) {
      state.status = 'error';
      state.message = String(failed?.message || failed);
      publish();
      return;
    }

    state.status = 'done';
    if (state.insertedBlocks > 0) {
      const limitNote = state.truncated ? `（页面文本较多，仅处理了前 ${MAX_GROUPS} 段）` : '';
      const cacheNote =
        state.cacheMisses === 0 && state.cacheHits > 0 ? '（本页译文来自本地缓存）' : '';
      state.message = `已完成：处理 ${state.done} 段，插入 ${state.insertedBlocks} 处译文。${cacheNote}${limitNote}`;
    } else {
      state.message = '未产生新的译文（页面可能已经是目标语言）。';
    }
    // Persist before publishing the final status so a refresh right after
    // "done" is guaranteed to find the cached translations.
    await persistPageCache();
    publish();
  }

  async function startTranslation(msg) {
    const runId = String(msg.runId);
    state.runId = runId;
    state.status = 'collecting';
    state.done = 0;
    state.total = 0;
    state.insertedBlocks = 0;
    state.truncated = false;
    state.mode = msg.mode === 'replace' ? 'replace' : 'bilingual';
    state.target = msg.target;
    state.style = normalizeStyle(msg.style);
    state.provider = msg.provider || null;
    state.source = msg.source || 'auto';
    state.concurrency = Math.max(1, Math.min(6, Number(msg.concurrency) || 2));
    state.batchSize = Math.max(1, Math.min(24, Number(msg.batchSize) || 1));
    state.batchChars = Math.max(0, Number(msg.batchChars) || 0);
    state.cacheHits = 0;
    state.cacheMisses = 0;
    state.message = '正在分析页面文本…';

    restoreDom();
    publish();
    await loadPageCache();
    if (state.runId !== runId) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
    if (state.runId !== runId) return;

    let tasks =
      state.mode === 'replace'
        ? collectReplaceGroups(state.target)
        : collectBilingualGroups(state.target);
    if (state.runId !== runId) return;

    if (tasks.length > MAX_GROUPS) {
      tasks = tasks.slice(0, MAX_GROUPS);
      state.truncated = true;
    }
    state.total = tasks.length;
    state.done = 0;

    if (!tasks.length) {
      state.status = 'done';
      state.message = '未找到需要翻译的文本（页面可能已经是目标语言，或内容在受限区域）。';
      publish();
      return;
    }

    ensureStyle();
    state.status = 'running';
    state.message = '';
    publish();
    await runWorkers(tasks, runId, msg);
  }

  function cancelTranslation() {
    state.runId = `${state.runId}:cancelled`;
    state.status = 'cancelled';
    state.message = `已取消，保留已完成的 ${state.done}/${state.total} 段。`;
    publish();
  }

  function restorePage() {
    state.runId = `${state.runId}:restored`;
    restoreDom();
    state.status = 'restored';
    state.done = 0;
    state.total = 0;
    state.truncated = false;
    state.message = '已恢复原网页。';
    publish();
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== 'object') return undefined;

    switch (message.type) {
      case 'TSB_PING':
        sendResponse({ ok: true, ...publicStatus() });
        return undefined;
      case 'TSB_GET_PAGE_STATUS':
        sendResponse({ ok: true, ...publicStatus() });
        return undefined;
      case 'TSB_TRANSLATE_PAGE': {
        const myRunId = String(message.runId);
        startTranslation(message).catch((error) => {
          if (String(state.runId) === myRunId) {
            state.status = 'error';
            state.message = String(error?.message || error || '翻译失败');
            publish();
          }
        });
        sendResponse({ ok: true, runId: myRunId });
        return undefined;
      }
      case 'TSB_CANCEL_PAGE':
        cancelTranslation();
        sendResponse({ ok: true, ...publicStatus() });
        return undefined;
      case 'TSB_RESTORE_PAGE':
        restorePage();
        sendResponse({ ok: true, ...publicStatus() });
        return undefined;
      default:
        return undefined;
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.settings) return;
    const next = changes.settings.newValue || {};
    const nextStyle = normalizeStyle(next.pageStyle);
    if (nextStyle !== state.style) {
      state.style = nextStyle;
      applyStyleToExisting();
    }
    const nextMode = next.pageMode === 'replace' ? 'replace' : 'bilingual';
    if (nextMode === state.mode || !state.provider) return;
    if (!(state.insertedBlocks > 0 || state.status === 'running' || state.status === 'collecting')) return;

    const newRunId = `${state.runId}:mode-${Date.now()}`;
    startTranslation({
      runId: newRunId,
      source: state.source,
      target: state.target,
      mode: nextMode,
      style: nextStyle,
      provider: state.provider,
      concurrency: state.concurrency,
      batchSize: state.batchSize,
      batchChars: state.batchChars,
    }).catch((error) => {
      if (String(state.runId) !== newRunId) return;
      state.status = 'error';
      state.message = String(error?.message || error || '翻译失败');
      publish();
    });
  });
})();
