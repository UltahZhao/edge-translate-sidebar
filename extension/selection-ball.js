// 译侧栏 · 网页快捷悬浮球（top frame only, http/https）
// - The round ball shows the "translate page" icon: a pale/translucent ball when
//   the page is untranslated, a teal ball with a small check mark once the page
//   has translated content. Clicking it toggles whole-page translation directly.
// - Hovering the ball expands a vertical rail with the other shortcuts
//   (side panel, display mode, selection bubble, settings). Each icon shows a
//   status tooltip on hover; there is no title row.
// - When the side panel is open: selection goes straight to the side panel and
//   no in-page button/bubble is rendered.
// - When the side panel is closed: show a small "译" button (default) or show
//   the translated bubble automatically, depending on selectionMode.

(() => {
  if (window.top !== window) return;
  if (window.__tsbSelectionBallLoaded) return;
  window.__tsbSelectionBallLoaded = true;

  const HOST_ID = 'tsb-selection-ui-host';
  const MAX_SELECTION_CHARS = 12000;
  const BUBBLE_MAX_WIDTH = 350;
  // The translation box must stay anchored at the quick button's original
  // top-left corner and grow to the right. Only shrink it below this width
  // when the viewport leaves no other choice (keeps the anchor).
  const BUBBLE_MIN_WIDTH = 200;
  const BUBBLE_MIN_BODY_HEIGHT = 90;
  // Approximate height of the bubble head + foot + borders. Used to reserve
  // room for the body so a long translation scrolls inside the box instead of
  // making positionBubbleAt() flip the whole box above the selection again.
  const BUBBLE_CHROME_HEIGHT = 86;
  const QUICK_SIZE = 34;
  const QUICK_GAP = 6;
  const BALL_SIZE = 34;
  // PDF reader mode: the extension's own pdfjs/web/viewer.html marks <html>
  // with data-tsb-viewer="pdf". The page-level floating ball is meaningless in
  // a PDF (there is no whole-page injection), but the selection quick button,
  // translation bubble, dragging and shortcut are reused unchanged.
  const VIEWER_MODE = document.documentElement.getAttribute('data-tsb-viewer') === 'pdf';
  // Selection translation shortcut (v1.8.3): a double tap of Space by default,
  // or a recorded chord / function key. Formats match lib.js.
  const SHORTCUT_DOUBLE_WINDOW_MS = 450;
  const SHORTCUT_DOUBLE_KEYS = {
    'double-space': 'Space',
    'double-ctrl': 'Control',
    'double-alt': 'Alt',
    'double-shift': 'Shift',
  };
  const SHORTCUT_MODIFIERS = ['ctrl', 'alt', 'shift', 'meta'];
  const SHORTCUT_KEY_PATTERN =
    /^(key[a-z]|digit[0-9]|f([1-9]|1[0-2])|space|enter|tab|backspace|delete|insert|home|end|pageup|pagedown|arrow(up|down|left|right)|minus|equal|bracket(left|right)|backslash|semicolon|quote|comma|period|slash|backquote)$/;
  const RAIL_WIDTH = 36;
  const DEFAULT_RIGHT_GAP = 10;
  // The lower rail (display mode / selection bubble / settings) extends below
  // the main ball, so the resting ball sits high enough for that rail to fit
  // inside the viewport (8px gap + 114px rail + 8px bottom margin).
  const DEFAULT_BOTTOM_GAP = 130;
  const LANGUAGE_NAMES = {
    'zh-CN': '简体中文',
    'zh-TW': '繁體中文',
    en: 'English',
    ja: '日本語',
    ko: '한국어',
    fr: 'Français',
    de: 'Deutsch',
    es: 'Español',
    ru: 'Русский',
    pt: 'Português',
    it: 'Italiano',
    ar: 'العربية',
    th: 'ไทย',
    vi: 'Tiếng Việt',
  };

  let selectionEnabled = true;
  let selectionMode = 'button';
  let pageMode = 'bilingual';
  let targetLang = 'zh-CN';
  let pageState = { status: 'idle', insertedBlocks: 0, done: 0, total: 0, message: '' };
  let panelOpen = false;
  let ballPanelOpen = false;
  let uiReady = false;
  let selectionShortcut = 'double-space';
  let selectionShortcutEnabled = true;
  let lastShortcutKind = '';
  let lastShortcutAt = 0;
  let spaceFallbackTimer = null;

  let host = null;
  let shadow = null;
  let els = {};
  // ballLeft/ballTop are the desired (stored) position. ballRenderedLeft/Top
  // are the clamped on-screen position used for painting; separating them lets
  // a ball dragged to the right return to the same spot after the viewport
  // shrinks and grows again (e.g. opening and closing the side panel).
  let ballLeft = 0;
  let ballTop = 0;
  let ballRenderedLeft = 0;
  let ballRenderedTop = 0;
  let ballCustom = false;
  let customRightGap = DEFAULT_RIGHT_GAP;
  let customBottomGap = DEFAULT_BOTTOM_GAP;
  let dragState = null;
  let quickDragState = null;
  let bubbleDragState = null;
  let suppressQuickClick = false;
  let hoverOpenTimer = null;
  let hoverCloseTimer = null;
  let pointerInBall = false;
  let pointerInPanel = false;
  let pointerInTopRail = false;
  let lastBallPointerUpAt = 0;
  let selectionTimer = null;
  let selectionSeq = 0;
  let lastHandledKey = null;
  let dismissedKey = null;
  let pendingSelection = null;
  let quickVisible = false;
  let bubbleVisible = false;
  let currentBubbleText = '';
  let ignoreSelectionUntil = 0;
  let resizeObserver = null;

  const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

  function viewport() {
    const doc = document.documentElement;
    return {
      width: (doc && doc.clientWidth) || window.innerWidth,
      height: (doc && doc.clientHeight) || window.innerHeight,
    };
  }

  const CSS = `
    .tsb-root, .tsb-root * { box-sizing: border-box; }
    .tsb-root { pointer-events: none; --tsb-surface: #ffffff; --tsb-text: #142421; --tsb-muted: #61766f; --tsb-border: #dce7e4; --tsb-primary: #0d9482; --tsb-primary-strong: #0a7668; --tsb-soft: #e7f5f1; --tsb-track: rgba(97, 118, 111, 0.18); }
    @media (prefers-color-scheme: dark) {
      .tsb-root { --tsb-surface: #182321; --tsb-text: #e6f0ed; --tsb-muted: #96aaa4; --tsb-border: #2a3b37; --tsb-primary: #22ad98; --tsb-primary-strong: #63d2bf; --tsb-soft: #143732; --tsb-track: rgba(150, 170, 164, 0.22); }
    }
    .tsb-ball {
      position: fixed; z-index: 10; pointer-events: auto; display: flex; align-items: center; justify-content: center;
      width: 34px; height: 34px; padding: 0; border: 1px solid rgba(13, 148, 130, .3); border-radius: 50%;
      background: rgba(255, 255, 255, .9); color: #0d9482;
      box-shadow: 0 4px 14px rgba(7, 53, 46, .2); cursor: grab; user-select: none; touch-action: none;
      opacity: .68; transition: opacity .15s ease, filter .15s ease, transform .15s ease, background .2s ease, box-shadow .2s ease;
    }
    @media (prefers-color-scheme: dark) {
      .tsb-ball { background: rgba(24, 35, 33, .92); color: #63d2bf; border-color: rgba(99, 210, 191, .35); }
    }
    .tsb-ball:hover { opacity: 1; filter: brightness(1.03); transform: scale(1.05); box-shadow: 0 6px 18px rgba(7, 53, 46, .28); }
    .tsb-ball:active { cursor: grabbing; }
    .tsb-ball-icon { width: 20px; height: 20px; display: block; pointer-events: none; }
    .tsb-ball[data-translated="true"] { background: linear-gradient(145deg, #10a38c, #0a7668); color: #ffffff; border-color: rgba(255, 255, 255, .55); opacity: .94; }
    .tsb-ball[data-translated="true"]:hover { opacity: 1; }
    /* While a page translation is running the ball is greyed out, but the
       check mark already appears so the click has immediate feedback. */
    .tsb-ball[data-translating="true"] {
      background: rgba(255, 255, 255, .9); color: #0d9482; border-color: rgba(13, 148, 130, .3);
      opacity: .78; filter: grayscale(.85);
    }
    @media (prefers-color-scheme: dark) {
      .tsb-ball[data-translating="true"] { background: rgba(24, 35, 33, .92); color: #96aaa4; border-color: rgba(150, 170, 164, .35); }
    }
    .tsb-ball[data-translating="true"]:hover { opacity: .92; filter: grayscale(.85) brightness(1.03); }
    .tsb-ball[data-enabled="false"] { opacity: .45; filter: grayscale(.4); }
    .tsb-ball[data-enabled="false"]:hover { opacity: .72; }
    .tsb-ball-check {
      position: absolute; right: -2px; bottom: -2px; width: 12px; height: 12px; border-radius: 50%;
      background: #0b7f6f; color: #ffffff; display: none; align-items: center; justify-content: center;
      box-shadow: 0 0 0 1.2px #ffffff; pointer-events: none;
    }
    @media (prefers-color-scheme: dark) { .tsb-ball-check { box-shadow: 0 0 0 1.2px #182321; } }
    .tsb-ball[data-translated="true"] .tsb-ball-check,
    .tsb-ball[data-translating="true"] .tsb-ball-check { display: flex; }
    .tsb-ball-check svg { width: 8px; height: 8px; display: block; }
    .tsb-rail {
      position: fixed; z-index: 11; display: flex; flex-direction: column; align-items: center; gap: 4px;
      width: ${RAIL_WIDTH}px; padding: 5px 1px; border-radius: 18px; pointer-events: auto;
      border: 1px solid var(--tsb-border); background: var(--tsb-surface);
      box-shadow: 0 10px 28px rgba(4, 21, 18, .26);
    }
    .tsb-rail-btn {
      position: relative; display: flex; align-items: center; justify-content: center; width: 32px; height: 32px;
      padding: 0; border: none; border-radius: 50%; background: transparent; color: var(--tsb-primary-strong); cursor: pointer;
    }
    .tsb-rail-btn:hover, .tsb-rail-btn:focus-visible { background: var(--tsb-soft); }
    .tsb-rail-btn:disabled { opacity: .45; cursor: default; }
    .tsb-rail-btn svg { width: 17px; height: 17px; display: block; }
    .tsb-rail-btn[data-state="off"] { color: var(--tsb-muted); opacity: .6; }
    .tsb-rail-btn[data-active="true"] { background: var(--tsb-soft); }
    .tsb-rail-btn[data-tip]::after, .tsb-ball[data-tip]::after {
      content: attr(data-tip); position: absolute; right: calc(100% + 10px); top: 50%; transform: translateY(-50%);
      padding: 4px 8px; border-radius: 6px; background: #1f2937; color: #ffffff; z-index: 20;
      font: 500 11.5px/1.45 "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif; white-space: nowrap;
      opacity: 0; visibility: hidden; pointer-events: none; transition: opacity .12s ease;
      box-shadow: 0 4px 12px rgba(0, 0, 0, .25);
    }
    .tsb-rail-btn[data-tip]:hover::after, .tsb-rail-btn[data-tip]:focus-visible::after,
    .tsb-ball[data-tip]:hover::after, .tsb-ball[data-tip]:focus-visible::after { opacity: 1; visibility: visible; }
    @media (prefers-color-scheme: dark) {
      .tsb-rail-btn[data-tip]::after, .tsb-ball[data-tip]::after { background: #f1f5f9; color: #0f172a; }
    }
    .tsb-status {
      position: fixed; z-index: 12; pointer-events: none; max-width: 260px; padding: 6px 9px; border-radius: 8px;
      background: #1f2937; color: #ffffff; font: 12px/1.5 "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif;
      box-shadow: 0 6px 18px rgba(0, 0, 0, .28); overflow-wrap: anywhere;
    }
    .tsb-status:empty { display: none; }
    .tsb-status[data-kind="error"] { background: #7f1d1d; }
    .tsb-quick {
      position: fixed; z-index: 12; pointer-events: auto; width: 34px; height: 34px; padding: 0;
      border: 1px solid rgba(255,255,255,.5); border-radius: 50%; background: linear-gradient(145deg, #10a38c, #0a7668);
      color: #ffffff; font: 700 15px/1 "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", sans-serif;
      box-shadow: 0 4px 14px rgba(7, 53, 46, .3); cursor: grab; touch-action: none;
    }
    .tsb-quick:hover { filter: brightness(1.08); }
    .tsb-quick:active { cursor: grabbing; }
    .tsb-bubble {
      position: fixed; z-index: 13; pointer-events: auto; width: max-content; max-width: min(${BUBBLE_MAX_WIDTH}px, calc(100vw - 16px));
      border: 1px solid var(--tsb-border); border-radius: 12px; background: var(--tsb-surface); color: var(--tsb-text);
      box-shadow: 0 12px 34px rgba(4, 21, 18, .28); font: 12.5px/1.5 "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif;
    }
    .tsb-bubble.tsb-error { border-color: #d7928b; }
    @media (prefers-color-scheme: dark) { .tsb-bubble.tsb-error { border-color: #8e4a45; } }
    .tsb-bubble-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 10px 4px 12px; cursor: move; touch-action: none; user-select: none; }
    .tsb-bubble-drag { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1; }
    .tsb-bubble-grip { flex: none; color: var(--tsb-muted); font-size: 13px; line-height: 1; opacity: .85; }
    .tsb-bubble-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tsb-muted); font-size: 11px; font-weight: 600; }
    .tsb-bubble-close { flex: none; border: none; background: transparent; color: var(--tsb-muted); font-size: 18px; line-height: 1; padding: 0 2px; cursor: pointer; }
    .tsb-bubble-close:hover { color: var(--tsb-text); }
    .tsb-bubble-body { max-height: min(300px, 46vh); overflow-y: auto; padding: 0 12px 9px; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; font-size: 13.5px; line-height: 1.65; }
    .tsb-bubble.tsb-error .tsb-bubble-body { color: #b33a33; }
    @media (prefers-color-scheme: dark) { .tsb-bubble.tsb-error .tsb-bubble-body { color: #ff9a92; } }
    .tsb-bubble-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 0 10px 8px 12px; }
    .tsb-bubble-meta { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tsb-muted); font-size: 10.5px; }
    .tsb-bubble-copy { flex: none; border: 1px solid var(--tsb-border); border-radius: 6px; background: var(--tsb-soft); color: var(--tsb-primary-strong); font-size: 11px; font-weight: 600; padding: 3px 8px; cursor: pointer; }
    .tsb-bubble-copy:hover { border-color: var(--tsb-primary); }
    .tsb-bubble-copy:disabled { opacity: .5; cursor: default; }
    [hidden] { display: none !important; }
  `;

  function syncBallUi() {
    if (!uiReady) return;
    const running = ['running', 'collecting'].includes(pageState.status);
    const translated = !running && Number(pageState.insertedBlocks) > 0;
    const targetName = LANGUAGE_NAMES[targetLang] || targetLang || '目标语言';
    els.ball.dataset.enabled = selectionEnabled ? 'true' : 'false';
    els.ball.dataset.translated = translated ? 'true' : 'false';
    els.ball.dataset.translating = running ? 'true' : 'false';
    els.ball.dataset.tip = running
      ? '网页翻译 · 正在翻译…'
      : translated
        ? '网页翻译 · 点击显示原文'
        : `网页翻译 · 点击翻译为${targetName}`;
    els.ball.setAttribute('aria-label', els.ball.dataset.tip);
    els.openSidePanel.dataset.tip = panelOpen ? '侧边栏 · 点击关闭' : '侧边栏 · 点击打开';
    els.openSidePanel.dataset.active = panelOpen ? 'true' : 'false';
    els.openSidePanel.setAttribute('aria-label', els.openSidePanel.dataset.tip);
    const modeName = pageMode === 'replace' ? '仅译文' : '双语对照';
    els.modeButton.dataset.tip = `显示模式 · ${modeName}`;
    els.modeButton.dataset.mode = pageMode;
    els.modeButton.setAttribute('aria-label', els.modeButton.dataset.tip);
    els.modeButton.disabled = running;
    els.enabled.dataset.tip = `划词气泡 · ${selectionEnabled ? '开' : '关'}`;
    els.enabled.dataset.state = selectionEnabled ? 'on' : 'off';
    els.enabled.setAttribute('aria-label', els.enabled.dataset.tip);
    els.openSettings.dataset.tip = '设置';
    els.openSettings.setAttribute('aria-label', '设置');
    positionStatus();
  }

  function viewportSize() {
    return viewport();
  }

  function positionStatus() {
    if (VIEWER_MODE || !uiReady || !els.menuStatus || !els.menuStatus.textContent) return;
    const { width: vw, height: vh } = viewportSize();
    const width = els.menuStatus.offsetWidth || 220;
    const height = els.menuStatus.offsetHeight || 30;
    let left = ballRenderedLeft - width - 12;
    if (left < 8) left = ballRenderedLeft + BALL_SIZE + 12;
    left = clamp(left, 8, Math.max(8, vw - width - 8));
    const top = clamp(ballRenderedTop - height - 8, 8, Math.max(8, vh - height - 8));
    els.menuStatus.style.left = `${Math.round(left)}px`;
    els.menuStatus.style.top = `${Math.round(top)}px`;
  }

  function positionBall() {
    if (VIEWER_MODE || !uiReady) return;
    const { width: vw, height: vh } = viewport();
    if (dragState) {
      // While dragging, ballLeft/ballTop are the pointer-driven coordinates.
      ballRenderedLeft = clamp(ballLeft, 4, Math.max(4, vw - BALL_SIZE - 4));
      ballRenderedTop = clamp(ballTop, 4, Math.max(4, vh - BALL_SIZE - 4));
    } else if (ballCustom) {
      // A dragged ball remembers its gaps from the layout viewport's
      // right/bottom edges, so it still moves with the edge when the side
      // panel opens and returns towards the right when the panel closes.
      ballLeft = vw - BALL_SIZE - customRightGap;
      ballTop = vh - BALL_SIZE - customBottomGap;
      ballRenderedLeft = clamp(ballLeft, 4, Math.max(4, vw - BALL_SIZE - 4));
      ballRenderedTop = clamp(ballTop, 4, Math.max(4, vh - BALL_SIZE - 4));
    } else {
      // Default: anchored to the bottom-right of the *layout* viewport (the
      // document clientWidth excludes the vertical scrollbar, unlike
      // window.innerWidth), so the ball is never hidden under the scrollbar.
      // Recomputing it on every resize also makes it return to the right edge
      // after the side panel closes again.
      ballLeft = Math.max(DEFAULT_RIGHT_GAP, vw - BALL_SIZE - DEFAULT_RIGHT_GAP);
      ballTop = Math.max(10, vh - BALL_SIZE - DEFAULT_BOTTOM_GAP);
      ballRenderedLeft = clamp(ballLeft, 4, Math.max(4, vw - BALL_SIZE - 4));
      ballRenderedTop = clamp(ballTop, 4, Math.max(4, vh - BALL_SIZE - 4));
    }
    els.ball.style.left = `${Math.round(ballRenderedLeft)}px`;
    els.ball.style.top = `${Math.round(ballRenderedTop)}px`;
    positionBallPanel();
    positionStatus();
  }

  function positionBallPanel() {
    if (!uiReady) return;
    const { width: vw, height: vh } = viewport();
    // Lower rail: display mode / selection bubble / settings. It sits below
    // the main ball by default (main ball is the 2nd of the five icons); if
    // the ball is too close to the bottom it flips above the ball instead.
    const belowWidth = els.panel.offsetWidth || RAIL_WIDTH;
    const belowHeight = els.panel.offsetHeight || 114;
    const belowLeft = clamp(
      ballRenderedLeft + (BALL_SIZE - belowWidth) / 2,
      6,
      Math.max(6, vw - belowWidth - 6),
    );
    let belowTop = ballRenderedTop + BALL_SIZE + 8;
    let belowAbove = false;
    if (belowTop + belowHeight > vh - 6) {
      const above = ballRenderedTop - 8 - belowHeight;
      if (above >= 6) {
        belowTop = above;
        belowAbove = true;
      } else {
        belowTop = clamp(belowTop, 6, Math.max(6, vh - belowHeight - 6));
      }
    }
    if (!els.panel.hidden) {
      els.panel.style.left = `${Math.round(belowLeft)}px`;
      els.panel.style.top = `${Math.round(belowTop)}px`;
    }

    // Top rail: the sidebar icon. It sits above the main ball so the vertical
    // order is 侧边栏 → 网页翻译(主球) → 显示模式 → 划词气泡 → 设置.
    const sideWidth = els.railSide.offsetWidth || RAIL_WIDTH;
    const sideHeight = els.railSide.offsetHeight || 42;
    const sideLeft = clamp(
      ballRenderedLeft + (BALL_SIZE - sideWidth) / 2,
      6,
      Math.max(6, vw - sideWidth - 6),
    );
    let sideTop = ballRenderedTop - 8 - sideHeight;
    if (sideTop < 6) {
      if (belowAbove) {
        // Not enough room above the ball and the lower rail is already above:
        // keep the sidebar above the lower rail so the order is preserved.
        sideTop = Math.max(6, belowTop - 6 - sideHeight);
      } else {
        // Last resort when the ball is near the top edge: put the sidebar
        // under the lower rail instead of letting it leave the viewport.
        sideTop = belowTop + belowHeight + 6;
        if (sideTop + sideHeight > vh - 6) sideTop = Math.max(6, vh - sideHeight - 6);
      }
    }
    if (!els.railSide.hidden) {
      els.railSide.style.left = `${Math.round(sideLeft)}px`;
      els.railSide.style.top = `${Math.round(sideTop)}px`;
    }
  }

  function setMenuStatus(text, kind = '') {
    if (!uiReady) return;
    els.menuStatus.textContent = text || '';
    if (kind) els.menuStatus.dataset.kind = kind;
    else delete els.menuStatus.dataset.kind;
    positionStatus();
  }

  function closeBallPanel() {
    if (!uiReady) return;
    ballPanelOpen = false;
    // The rail may be hidden while the pointer is still over one of its
    // buttons (e.g. after clicking a shortcut or pressing Esc); hidden
    // elements do not reliably fire pointerleave, so reset the flag
    // explicitly. Otherwise the next hover-close check would think the
    // pointer is still inside the rail.
    pointerInPanel = false;
    pointerInTopRail = false;
    els.panel.hidden = true;
    els.railSide.hidden = true;
    setMenuStatus('');
  }

  function clearHoverTimers() {
    if (hoverOpenTimer) {
      clearTimeout(hoverOpenTimer);
      hoverOpenTimer = null;
    }
    if (hoverCloseTimer) {
      clearTimeout(hoverCloseTimer);
      hoverCloseTimer = null;
    }
  }

  function scheduleHoverOpen() {
    if (!uiReady || dragState || ballPanelOpen) return;
    if (hoverCloseTimer) {
      clearTimeout(hoverCloseTimer);
      hoverCloseTimer = null;
    }
    if (hoverOpenTimer) clearTimeout(hoverOpenTimer);
    hoverOpenTimer = setTimeout(() => {
      hoverOpenTimer = null;
      if (!dragState && !ballPanelOpen && (pointerInBall || pointerInPanel || pointerInTopRail)) openBallPanel();
    }, 160);
  }

  function scheduleHoverClose() {
    if (hoverOpenTimer) {
      clearTimeout(hoverOpenTimer);
      hoverOpenTimer = null;
    }
    if (hoverCloseTimer) clearTimeout(hoverCloseTimer);
    hoverCloseTimer = setTimeout(() => {
      hoverCloseTimer = null;
      if (!pointerInBall && !pointerInPanel && !pointerInTopRail) closeBallPanel();
    }, 320);
  }

  function openBallPanel() {
    if (VIEWER_MODE || !uiReady) return;
    clearHoverTimers();
    syncBallUi();
    setMenuStatus('');
    els.panel.hidden = false;
    els.railSide.hidden = false;
    ballPanelOpen = true;
    positionBallPanel();
    void refreshBallState();
  }

  async function updateSelectionSettings(patch) {
    try {
      const stored = await chrome.storage.local.get('settings');
      const next = { ...(stored.settings || {}), ...patch };
      await chrome.storage.local.set({ settings: next });
    } catch {
      // Storage may be unavailable after extension reload; the page will update on next load.
    }
  }

  async function refreshPageState() {
    if (VIEWER_MODE) {
      // Extension pages have no sender.tab, so there is no page translation
      // state to query; the floating ball that would display it is hidden.
      pageState = { ...pageState, status: 'idle' };
      syncBallUi();
      return;
    }
    try {
      const response = await chrome.runtime.sendMessage({ type: 'TSB_GET_ACTIVE_PAGE_STATUS' });
      if (response?.ok && response.state) pageState = response.state;
    } catch {
      pageState = { ...pageState, status: 'idle' };
    }
    syncBallUi();
  }

  async function refreshPanelState() {
    try {
      const context = await chrome.runtime.sendMessage({ type: 'TSB_GET_SELECTION_CONTEXT' });
      panelOpen = !!context?.panelOpen;
    } catch {
      // ignore
    }
    syncBallUi();
  }

  function refreshBallState() {
    void refreshPageState();
    void refreshPanelState();
  }

  async function setPageModeFromBall(mode) {
    pageMode = mode === 'replace' ? 'replace' : 'bilingual';
    setMenuStatus('');
    syncBallUi();
    await updateSelectionSettings({ pageMode });
  }

  async function cyclePageMode() {
    await setPageModeFromBall(pageMode === 'replace' ? 'bilingual' : 'replace');
  }

  async function toggleSelectionEnabled() {
    selectionEnabled = !selectionEnabled;
    if (!selectionEnabled) {
      clearInlineUi();
      lastHandledKey = null;
      dismissedKey = null;
    }
    syncBallUi();
    await updateSelectionSettings({ selectionEnabled });
  }

  async function runQuickPageAction() {
    setMenuStatus('');
    try {
      const response = await chrome.runtime.sendMessage({
        type: 'TSB_TOGGLE_PAGE_TRANSLATION',
        action: 'toggle',
      });
      if (!response?.ok) throw new Error(response?.error || '操作失败');
      if (response.state) pageState = response.state;
      closeBallPanel();
    } catch (error) {
      const message = String(error?.message || error || '操作失败');
      pageState = { ...pageState, status: 'error', message };
      if (uiReady) {
        openBallPanel();
        setMenuStatus(message, 'error');
      }
    } finally {
      syncBallUi();
    }
  }

  async function toggleSidePanelFromBall() {
    setMenuStatus('');
    try {
      const type = panelOpen ? 'TSB_CLOSE_SIDE_PANEL' : 'TSB_OPEN_SIDE_PANEL';
      const response = await chrome.runtime.sendMessage({ type });
      if (!response?.ok) throw new Error(response?.error || '无法切换侧边栏');
      panelOpen = type === 'TSB_OPEN_SIDE_PANEL';
      syncBallUi();
      if (!panelOpen) closeBallPanel();
    } catch (error) {
      setMenuStatus(String(error?.message || error || '无法切换侧边栏'), 'error');
    }
  }

  async function openOptionsFromBall() {
    setMenuStatus('');
    try {
      const response = await chrome.runtime.sendMessage({ type: 'TSB_OPEN_OPTIONS' });
      if (!response?.ok) throw new Error(response?.error || '无法打开设置页面');
      closeBallPanel();
    } catch (error) {
      setMenuStatus(String(error?.message || error || '无法打开设置页面'), 'error');
    }
  }

  function clearInlineUi() {
    if (selectionTimer) {
      clearTimeout(selectionTimer);
      selectionTimer = null;
    }
    selectionSeq += 1;
    pendingSelection = null;
    quickVisible = false;
    bubbleVisible = false;
    if (uiReady) {
      els.quick.hidden = true;
      els.bubble.hidden = true;
      els.bubble.classList.remove('tsb-error');
    }
  }

  // The translation box expands to the right from the exact spot where the
  // small "译" button sat: its top-left corner is the button's original
  // top-left corner. The position is resolved once, from that anchor and the
  // viewport, never from the box's own changing content size, so the loading
  // and translated states can never jump around.
  function positionBubbleAt(anchor) {
    if (!uiReady || els.bubble.hidden) return;
    const { width: vw, height: vh } = viewport();
    const minWidth = Math.min(BUBBLE_MIN_WIDTH, Math.max(120, vw - 16));
    let left = Math.round(anchor.left);
    if (left + minWidth > vw - 8) left = Math.max(8, vw - 8 - minWidth);
    left = Math.max(8, left);
    let top = Math.round(anchor.top);
    const minTotalHeight = BUBBLE_CHROME_HEIGHT + BUBBLE_MIN_BODY_HEIGHT;
    if (top + minTotalHeight > vh - 8) top = Math.max(8, vh - 8 - minTotalHeight);
    top = Math.max(8, top);
    els.bubble.style.left = `${left}px`;
    els.bubble.style.top = `${top}px`;
    els.bubble.style.maxWidth = `${Math.min(BUBBLE_MAX_WIDTH, Math.max(minWidth, vw - left - 8))}px`;
    const maxBody = Math.max(
      BUBBLE_MIN_BODY_HEIGHT,
      Math.min(300, Math.floor(vh * 0.46), vh - top - 8 - BUBBLE_CHROME_HEIGHT),
    );
    els.bubbleBody.style.maxHeight = `${maxBody}px`;
  }

  // The small translate button sits just above and to the right of the
  // selected text's upper-right corner (v1.8.4 shifted it further right so it
  // no longer overlaps the selected text's right edge). Only when the
  // selection is against the top edge does it fall back to the area below.
  function quickAnchorFor(rect) {
    const { width: vw, height: vh } = viewport();
    const left = clamp(rect.right + QUICK_GAP, 6, Math.max(6, vw - QUICK_SIZE - 6));
    let top = rect.top - QUICK_SIZE - QUICK_GAP;
    if (top < 6) {
      const below = rect.bottom + QUICK_GAP;
      top = below + QUICK_SIZE <= vh - 6
        ? below
        : clamp(rect.top, 6, Math.max(6, vh - QUICK_SIZE - 6));
    }
    return { left: Math.round(left), top: Math.round(top) };
  }

  function showQuickButton(info, seq) {
    if (seq !== selectionSeq) return;
    pendingSelection = info;
    quickVisible = true;
    bubbleVisible = false;
    els.bubble.hidden = true;
    els.quick.hidden = false;

    const anchor = quickAnchorFor(info.rect);
    els.quick.style.left = `${anchor.left}px`;
    els.quick.style.top = `${anchor.top}px`;
  }

  async function translateSelectionInline(info, seq) {
    if (seq !== selectionSeq || !selectionEnabled) return;
    // Resolve the box anchor before hiding the quick button: the translation
    // box's top-left corner is exactly where the button used to be.
    let anchor = null;
    if (quickVisible && !els.quick.hidden) {
      const quickRect = els.quick.getBoundingClientRect();
      if (quickRect.width > 0 || quickRect.height > 0) {
        anchor = { left: quickRect.left, top: quickRect.top };
      }
    }
    if (!anchor) anchor = quickAnchorFor(info.rect);
    pendingSelection = null;
    quickVisible = false;
    els.quick.hidden = true;
    bubbleVisible = true;
    els.bubble.hidden = false;
    els.bubble.classList.remove('tsb-error');
    els.bubbleTitle.textContent = '译侧栏 · 正在翻译…';
    els.bubbleBody.textContent = '正在翻译，请稍候…';
    els.bubbleMeta.textContent = '';
    els.copy.hidden = true;
    currentBubbleText = '';
    positionBubbleAt(anchor);

    try {
      const response = await chrome.runtime.sendMessage({
        type: 'TSB_TRANSLATE_SELECTION',
        text: info.text,
      });
      if (seq !== selectionSeq) return;
      if (!response?.ok) throw new Error(response?.error || '翻译失败');
      currentBubbleText = String(response.text || '');
      els.bubbleTitle.textContent = `译侧栏 · ${response.providerName || '翻译'}`;
      els.bubbleBody.textContent = currentBubbleText;
      els.bubbleMeta.textContent = response.targetLang
        ? `目标语言：${LANGUAGE_NAMES[response.targetLang] || response.targetLang}`
        : '';
      els.copy.hidden = false;
      els.copy.disabled = false;
      els.copy.textContent = '复制译文';
    } catch (error) {
      if (seq !== selectionSeq) return;
      els.bubble.classList.add('tsb-error');
      els.bubbleTitle.textContent = '翻译失败';
      els.bubbleBody.textContent = String(error?.message || error || '翻译失败');
      els.bubbleMeta.textContent = '';
      els.copy.hidden = true;
    }
  }

  // --- Selection translation keyboard shortcut (v1.8.3) --------------------
  // The format and normalization mirror lib.js. The content script is a
  // classic script, so these small helpers are duplicated here on purpose.

  function normalizeShortcutChord(raw) {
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
      if (SHORTCUT_MODIFIERS.includes(normalized)) {
        modifiers.add(normalized);
        continue;
      }
      if (key) return '';
      key = /^[a-z]$/.test(normalized)
        ? `key${normalized}`
        : /^[0-9]$/.test(normalized)
          ? `digit${normalized}`
          : normalized;
    }
    if (!key || !SHORTCUT_KEY_PATTERN.test(key)) return '';
    if (!modifiers.size && !/^f([1-9]|1[0-2])$/.test(key)) return '';
    return [...SHORTCUT_MODIFIERS.filter((modifier) => modifiers.has(modifier)), key].join('+');
  }

  function normalizeShortcutValue(value) {
    const raw = String(value || '').trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(SHORTCUT_DOUBLE_KEYS, raw)) return raw;
    return normalizeShortcutChord(raw) || 'double-space';
  }

  function shortcutChordFromEvent(event) {
    const code = String(event.code || '').toLowerCase();
    if (!code) return '';
    const modifiers = [];
    if (event.ctrlKey) modifiers.push('ctrl');
    if (event.altKey) modifiers.push('alt');
    if (event.shiftKey) modifiers.push('shift');
    if (event.metaKey) modifiers.push('meta');
    return normalizeShortcutChord([...modifiers, code].join('+'));
  }

  function doubleTapKind(event) {
    const code = String(event.code || '');
    if (code === 'Space' && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) return 'Space';
    if (code.startsWith('Control') && !event.altKey && !event.shiftKey && !event.metaKey) return 'Control';
    if (code.startsWith('Alt') && !event.ctrlKey && !event.shiftKey && !event.metaKey) return 'Alt';
    if (code.startsWith('Shift') && !event.ctrlKey && !event.altKey && !event.metaKey) return 'Shift';
    return '';
  }

  function isShortcutBlockedTarget(target) {
    if (!target || target.nodeType !== 1) return false;
    if (target.isContentEditable) return true;
    if (typeof target.closest !== 'function') return false;
    return !!target.closest(
      'input, textarea, select, button, option, summary, a[href], ' +
        '[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], ' +
        '[role="textbox"], [role="button"], [role="link"], [role="combobox"], [role="listbox"], ' +
        '[role="menu"], [role="menuitem"], [role="slider"], [role="switch"], [role="tab"], ' +
        '[role="checkbox"], [role="radio"]',
    );
  }

  function resetShortcutTap() {
    lastShortcutKind = '';
    lastShortcutAt = 0;
  }

  function cancelSpaceFallbackScroll() {
    if (spaceFallbackTimer) {
      clearTimeout(spaceFallbackTimer);
      spaceFallbackTimer = null;
    }
  }

  // The first Space is held back so the selection does not scroll away before
  // the second press. If the second press never comes, scroll a page manually
  // to keep the normal single-Space page scrolling behavior.
  function scheduleSpaceFallbackScroll() {
    cancelSpaceFallbackScroll();
    spaceFallbackTimer = setTimeout(() => {
      spaceFallbackTimer = null;
      resetShortcutTap();
      if (VIEWER_MODE) {
        // PDF.js scrolls inside #viewerContainer, not the window.
        const container = document.getElementById('viewerContainer');
        const height = container?.clientHeight || window.innerHeight;
        if (container && typeof container.scrollBy === 'function') {
          container.scrollBy({ top: Math.round(height * 0.875), behavior: 'auto' });
        } else {
          window.scrollBy({ top: Math.round(height * 0.875), behavior: 'auto' });
        }
        return;
      }
      window.scrollBy({ top: Math.round(window.innerHeight * 0.875), behavior: 'auto' });
    }, SHORTCUT_DOUBLE_WINDOW_MS + 10);
  }

  function triggerSelectionShortcut(info) {
    if (!uiReady || !selectionEnabled || !selectionShortcutEnabled) return false;
    if (panelOpen || bubbleVisible) return false;
    // A stale quick button for a different selection must not be used as the
    // translation box anchor.
    if (quickVisible && pendingSelection && pendingSelection.key !== info.key) clearInlineUi();
    if (selectionTimer) {
      clearTimeout(selectionTimer);
      selectionTimer = null;
    }
    // Invalidate an in-flight "selection settled" handler so auto mode does
    // not start a second translation for the same selection.
    selectionSeq += 1;
    const seq = selectionSeq;
    pendingSelection = info;
    ignoreSelectionUntil = Date.now() + 700;
    void translateSelectionInline(info, seq);
    return true;
  }

  function handleSelectionShortcutKeydown(event) {
    if (!uiReady || !selectionEnabled || !selectionShortcutEnabled) return;
    if (event.isComposing) return;
    if (event.repeat) {
      if (spaceFallbackTimer || lastShortcutKind) {
        cancelSpaceFallbackScroll();
        resetShortcutTap();
      }
      return;
    }
    if (event.defaultPrevented) {
      resetShortcutTap();
      cancelSpaceFallbackScroll();
      return;
    }
    if (event.key === 'Escape') return;
    if (host && event.composedPath().includes(host)) {
      resetShortcutTap();
      cancelSpaceFallbackScroll();
      return;
    }
    if (panelOpen || bubbleVisible) {
      resetShortcutTap();
      cancelSpaceFallbackScroll();
      return;
    }
    if (isShortcutBlockedTarget(event.target)) {
      resetShortcutTap();
      cancelSpaceFallbackScroll();
      return;
    }
    const shortcut = selectionShortcut;
    if (Object.prototype.hasOwnProperty.call(SHORTCUT_DOUBLE_KEYS, shortcut)) {
      const expected = SHORTCUT_DOUBLE_KEYS[shortcut];
      const kind = doubleTapKind(event);
      if (kind !== expected) {
        if (spaceFallbackTimer || lastShortcutKind) {
          cancelSpaceFallbackScroll();
          resetShortcutTap();
        }
        return;
      }
      const info = readSelectionInfo();
      if (!info) {
        cancelSpaceFallbackScroll();
        resetShortcutTap();
        return;
      }
      const now = Date.now();
      if (lastShortcutKind === kind && now - lastShortcutAt <= SHORTCUT_DOUBLE_WINDOW_MS) {
        event.preventDefault();
        event.stopPropagation();
        cancelSpaceFallbackScroll();
        resetShortcutTap();
        triggerSelectionShortcut(info);
      } else {
        lastShortcutKind = kind;
        lastShortcutAt = now;
        if (kind === 'Space') {
          event.preventDefault();
          scheduleSpaceFallbackScroll();
        }
      }
      return;
    }
    // Single chord / function key shortcut (e.g. Alt+D or F2).
    const chord = shortcutChordFromEvent(event);
    if (!chord || chord !== shortcut) {
      if (spaceFallbackTimer || lastShortcutKind) {
        cancelSpaceFallbackScroll();
        resetShortcutTap();
      }
      return;
    }
    const info = readSelectionInfo();
    if (!info) return;
    event.preventDefault();
    event.stopPropagation();
    cancelSpaceFallbackScroll();
    resetShortcutTap();
    triggerSelectionShortcut(info);
  }

  async function handleStableSelection(info, seq) {
    if (seq !== selectionSeq || !selectionEnabled) return;
    let context = null;
    try {
      context = await chrome.runtime.sendMessage({ type: 'TSB_GET_SELECTION_CONTEXT' });
    } catch {
      context = null;
    }
    if (seq !== selectionSeq || !selectionEnabled) return;

    const open = !!context?.panelOpen;
    panelOpen = open;
    syncBallUi();
    if (open) {
      // Requirement: when the side panel is open, send the selection straight
      // to it and do not show any in-page button or bubble.
      try {
        await chrome.runtime.sendMessage({ type: 'TSB_SEND_SELECTION_TO_PANEL', text: info.text });
      } catch {
        // ignore; the next selection will retry
      }
      return;
    }

    if (selectionMode === 'auto') {
      void translateSelectionInline(info, seq);
    } else {
      showQuickButton(info, seq);
    }
  }

  // PDF text-layer selections carry a newline (and often a trailing hyphen) at
  // every visual line break. Join the lines into one paragraph before sending
  // them to the sidebar / translation service: Latin words get a space between
  // them, CJK text and hyphenated words are joined directly.
  function normalizeViewerSelectionText(text) {
    const lines = String(text || '')
      .split(/\r?\n/)
      .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
      .filter(Boolean);
    let out = '';
    for (const line of lines) {
      if (!out) {
        out = line;
        continue;
      }
      const previous = out[out.length - 1];
      const next = line[0];
      if (/[A-Za-z]-$/.test(out) && /^[a-z]/.test(line)) {
        out = out.slice(0, -1) + line; // "trans-\nlation" -> "translation"
      } else if (
        /[A-Za-z0-9,.;:!?%)\]"'»”’]/.test(previous) &&
        /^[A-Za-z0-9,.;:!?%(\["'«“‘]/.test(next)
      ) {
        out += ` ${line}`;
      } else {
        out += line;
      }
    }
    return out;
  }

  // v1.9.1: list PDFs embedded by this page (iframe/embed/object first, then
  // PDF resources the page fetched, then plain PDF links). Used by the
  // background for the right-click item "用「译侧栏」打开" on pages such as
  // datasheet sites that show a PDF inside a cross-origin iframe.
  function findEmbeddedPdfUrls() {
    const toPdfUrl = (value) => {
      if (!value) return '';
      try {
        const url = new URL(String(value), location.href);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
        if (!/\.pdf$/i.test(url.pathname)) return '';
        url.hash = '';
        return url.href;
      } catch {
        return '';
      }
    };
    const urls = [];
    const add = (value) => {
      const url = toPdfUrl(value);
      if (url && !urls.includes(url)) urls.push(url);
    };
    for (const element of document.querySelectorAll('iframe[src], embed[src], object[data]')) {
      add(element.getAttribute('src') || element.getAttribute('data'));
    }
    try {
      for (const entry of performance.getEntriesByType('resource')) {
        if (String(entry?.name || '').toLowerCase().includes('.pdf')) add(entry.name);
      }
    } catch {
      // performance entries are only a bonus hint
    }
    for (const anchor of document.querySelectorAll('a[href]')) add(anchor.getAttribute('href'));
    return urls;
  }

  function readSelectionInfo() {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
    const anchor = selection.anchorNode;
    if (anchor && anchor.getRootNode && anchor.getRootNode() === shadow) return null;
    const focus = selection.focusNode;
    if (focus && focus.getRootNode && focus.getRootNode() === shadow) return null;

    let raw = selection.toString().replace(/\u200b/g, '').trim();
    if (VIEWER_MODE) raw = normalizeViewerSelectionText(raw);
    if (raw.length < 2 || raw.length > MAX_SELECTION_CHARS) return null;

    const anchorElement = anchor && anchor.nodeType === 1 ? anchor : anchor?.parentElement;
    if (anchorElement && anchorElement.closest && anchorElement.closest(
      'input, textarea, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]',
    )) {
      return null;
    }

    let rect = null;
    try {
      const range = selection.getRangeAt(0);
      rect = range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        const rects = range.getClientRects();
        rect = rects.length ? rects[rects.length - 1] : null;
      }
    } catch {
      return null;
    }
    if (!rect || (rect.width === 0 && rect.height === 0)) return null;

    return {
      text: raw,
      rect: {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      },
      key: `${raw}\u0001${Math.round(rect.left)}\u0001${Math.round(rect.top)}\u0001${Math.round(rect.width)}\u0001${Math.round(rect.height)}`,
    };
  }

  function onSelectionChange() {
    if (!uiReady) return;
    // A selection change cancels a half-finished double-tap so a lone Space
    // never starts a delayed scroll after the user moved on.
    cancelSpaceFallbackScroll();
    resetShortcutTap();
    if (Date.now() < ignoreSelectionUntil) return;

    if (!selectionEnabled) {
      if (quickVisible || bubbleVisible || selectionTimer) clearInlineUi();
      lastHandledKey = null;
      dismissedKey = null;
      return;
    }

    const info = readSelectionInfo();
    if (!info) {
      clearInlineUi();
      lastHandledKey = null;
      dismissedKey = null;
      return;
    }
    if (info.key === dismissedKey) return;
    if (info.key === lastHandledKey) return;

    lastHandledKey = info.key;
    dismissedKey = null;
    clearInlineUi();
    const seq = selectionSeq;
    selectionTimer = setTimeout(() => {
      selectionTimer = null;
      void handleStableSelection(info, seq);
    }, 320);
  }

  function hideInlineForOutsideInteraction() {
    if (!quickVisible && !bubbleVisible) return;
    if (bubbleVisible) dismissedKey = lastHandledKey;
    clearInlineUi();
  }

  function buildUi(storedPosition) {
    host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = [
      'all: initial',
      'position: fixed',
      'top: 0',
      'left: 0',
      'width: 0',
      'height: 0',
      'z-index: 2147483647',
      'pointer-events: none',
    ].join(' !important; ') + ' !important;';
    shadow = host.attachShadow({ mode: 'open' });

    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS);
      shadow.adoptedStyleSheets = [sheet];
    } catch {
      const style = document.createElement('style');
      style.textContent = CSS;
      shadow.appendChild(style);
    }

    const translateIcon =
      '<svg class="tsb-ball-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h9M8.5 3v2M6 5c.3 2.5 1.6 4.6 4 6.2M11 5c-.4 2.7-1.9 5-4.5 6.7"/><path d="M13 19l3.5-9 3.5 9M14.2 16h5.1"/></svg>';
    const sidebarIcon =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>';
    const modeIcon =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="7" rx="1.6"/><rect x="3" y="13" width="18" height="7" rx="1.6"/><path d="M7 7.5h7M7 16.5h4"/></svg>';
    const bubbleIcon =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 8.5h8M8 12h5"/></svg>';
    const settingsIcon =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1"/></svg>';
    const checkIcon =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7"/></svg>';

    const wrapper = document.createElement('div');
    wrapper.className = 'tsb-root';
    wrapper.innerHTML = [
      '<div class="tsb-rail tsb-rail-side" id="tsb-rail-side" role="toolbar" aria-label="侧边栏快捷操作" hidden>',
      `  <button class="tsb-rail-btn" id="tsb-open-sidepanel" type="button" data-tip="侧边栏">${sidebarIcon}</button>`,
      '</div>',
      '<div class="tsb-rail tsb-rail-below" id="tsb-panel" role="toolbar" aria-label="译侧栏快捷操作" hidden>',
      `  <button class="tsb-rail-btn" id="tsb-mode" type="button" data-tip="显示模式">${modeIcon}</button>`,
      `  <button class="tsb-rail-btn" id="tsb-enabled" type="button" data-tip="划词气泡">${bubbleIcon}</button>`,
      `  <button class="tsb-rail-btn" id="tsb-open-settings" type="button" data-tip="设置">${settingsIcon}</button>`,
      '</div>',
      '<div class="tsb-status" id="tsb-menu-status" role="status"></div>',
      `<button class="tsb-ball" id="tsb-ball" type="button" data-tip="网页翻译" aria-label="网页翻译">${translateIcon}<span class="tsb-ball-check" aria-hidden="true">${checkIcon}</span></button>`,
      '<button class="tsb-quick" id="tsb-quick" type="button" title="翻译所选文字（可按住拖动）" aria-label="翻译所选文字" hidden>译</button>',
      '<div class="tsb-bubble" id="tsb-bubble" hidden>',
      '  <div class="tsb-bubble-head" id="tsb-bubble-head" title="按住此处可拖动译文框"><span class="tsb-bubble-drag"><span class="tsb-bubble-grip" aria-hidden="true">⠿</span><span class="tsb-bubble-title" id="tsb-bubble-title">译侧栏</span></span><button class="tsb-bubble-close" id="tsb-bubble-close" type="button" title="关闭" aria-label="关闭">×</button></div>',
      '  <div class="tsb-bubble-body" id="tsb-bubble-body"></div>',
      '  <div class="tsb-bubble-foot"><span class="tsb-bubble-meta" id="tsb-bubble-meta"></span><button class="tsb-bubble-copy" id="tsb-bubble-copy" type="button" hidden>复制译文</button></div>',
      '</div>',
    ].join('');
    shadow.appendChild(wrapper);
    document.documentElement.appendChild(host);

    els.ball = shadow.getElementById('tsb-ball');
    els.ballCheck = shadow.querySelector('.tsb-ball-check');
    els.panel = shadow.getElementById('tsb-panel');
    els.railSide = shadow.getElementById('tsb-rail-side');
    els.openSidePanel = shadow.getElementById('tsb-open-sidepanel');
    els.modeButton = shadow.getElementById('tsb-mode');
    els.enabled = shadow.getElementById('tsb-enabled');
    els.openSettings = shadow.getElementById('tsb-open-settings');
    els.menuStatus = shadow.getElementById('tsb-menu-status');
    els.quick = shadow.getElementById('tsb-quick');
    els.bubble = shadow.getElementById('tsb-bubble');
    els.bubbleHead = shadow.getElementById('tsb-bubble-head');
    els.bubbleTitle = shadow.getElementById('tsb-bubble-title');
    els.bubbleBody = shadow.getElementById('tsb-bubble-body');
    els.bubbleMeta = shadow.getElementById('tsb-bubble-meta');
    els.copy = shadow.getElementById('tsb-bubble-copy');
    els.close = shadow.getElementById('tsb-bubble-close');

    if (VIEWER_MODE) {
      // Keep the selection UI (quick button + bubble) but never the page-level
      // floating ball, its rails or its status toast inside the PDF reader.
      els.ball.hidden = true;
      els.panel.hidden = true;
      els.railSide.hidden = true;
      els.menuStatus.hidden = true;
    }

    if (
      storedPosition &&
      Number.isFinite(storedPosition.left) &&
      Number.isFinite(storedPosition.top)
    ) {
      ballCustom = true;
      const { width: vw, height: vh } = viewport();
      if (Number.isFinite(storedPosition.right) && Number.isFinite(storedPosition.bottom)) {
        customRightGap = Math.max(4, storedPosition.right);
        customBottomGap = Math.max(4, storedPosition.bottom);
      } else {
        // Older saved positions only had left/top; convert them to gaps from
        // the right/bottom edges so they also follow viewport changes.
        customRightGap = Math.max(4, vw - storedPosition.left - BALL_SIZE);
        customBottomGap = Math.max(4, vh - storedPosition.top - BALL_SIZE);
      }
    } else {
      ballCustom = false;
    }

    // Keep pointer interactions inside our UI from starting a page selection,
    // and make selectionchange events caused by clicking our controls harmless.
    shadow.addEventListener(
      'pointerdown',
      (event) => {
        ignoreSelectionUntil = Date.now() + 700;
        event.stopPropagation();
      },
    );
    shadow.addEventListener('click', (event) => event.stopPropagation());

    els.ball.addEventListener('pointerenter', () => {
      pointerInBall = true;
      scheduleHoverOpen();
      void refreshPanelState();
    });
    els.ball.addEventListener('pointerleave', () => {
      pointerInBall = false;
      scheduleHoverClose();
    });
    els.panel.addEventListener('pointerenter', () => {
      pointerInPanel = true;
      if (hoverCloseTimer) {
        clearTimeout(hoverCloseTimer);
        hoverCloseTimer = null;
      }
    });
    els.panel.addEventListener('pointerleave', () => {
      pointerInPanel = false;
      scheduleHoverClose();
    });
    els.railSide.addEventListener('pointerenter', () => {
      pointerInTopRail = true;
      if (hoverCloseTimer) {
        clearTimeout(hoverCloseTimer);
        hoverCloseTimer = null;
      }
    });
    els.railSide.addEventListener('pointerleave', () => {
      pointerInTopRail = false;
      scheduleHoverClose();
    });

    els.openSidePanel.addEventListener('click', () => void toggleSidePanelFromBall());
    els.modeButton.addEventListener('click', () => void cyclePageMode());
    els.enabled.addEventListener('click', () => void toggleSelectionEnabled());
    els.openSettings.addEventListener('click', () => void openOptionsFromBall());
    // Dragging the small translate button; a click without movement still
    // triggers the translation (the click event is suppressed after a drag).
    els.quick.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !quickVisible) return;
      event.preventDefault();
      suppressQuickClick = false;
      ignoreSelectionUntil = Date.now() + 700;
      try {
        els.quick.setPointerCapture(event.pointerId);
      } catch {
        // ignore
      }
      const rect = els.quick.getBoundingClientRect();
      quickDragState = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startLeft: rect.left,
        startTop: rect.top,
        moved: false,
      };
    });
    els.quick.addEventListener('pointermove', (event) => {
      if (!quickDragState || event.pointerId !== quickDragState.id) return;
      const dx = event.clientX - quickDragState.startX;
      const dy = event.clientY - quickDragState.startY;
      if (!quickDragState.moved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) quickDragState.moved = true;
      if (!quickDragState.moved) return;
      const { width: vw, height: vh } = viewport();
      const left = clamp(quickDragState.startLeft + dx, 4, Math.max(4, vw - QUICK_SIZE - 4));
      const top = clamp(quickDragState.startTop + dy, 4, Math.max(4, vh - QUICK_SIZE - 4));
      els.quick.style.left = `${Math.round(left)}px`;
      els.quick.style.top = `${Math.round(top)}px`;
    });
    const finishQuickDrag = (event) => {
      if (!quickDragState || event.pointerId !== quickDragState.id) return;
      const moved = quickDragState.moved;
      quickDragState = null;
      try {
        els.quick.releasePointerCapture(event.pointerId);
      } catch {
        // ignore
      }
      if (moved) {
        // The click event fired right after pointerup belongs to the drag.
        suppressQuickClick = true;
        setTimeout(() => {
          suppressQuickClick = false;
        }, 0);
      }
    };
    els.quick.addEventListener('pointerup', finishQuickDrag);
    els.quick.addEventListener('pointercancel', finishQuickDrag);
    els.quick.addEventListener('click', () => {
      if (suppressQuickClick) {
        suppressQuickClick = false;
        return;
      }
      if (!pendingSelection || !quickVisible) return;
      // Programmatic clicks (tests/accessibility tools) do not go through
      // pointerdown, so also guard the selection here: focusing the button can
      // emit a selectionchange that would otherwise hide the loading bubble.
      ignoreSelectionUntil = Date.now() + 700;
      const info = pendingSelection;
      const seq = selectionSeq;
      void translateSelectionInline(info, seq);
    });
    // Dragging the translated box by its header; the body stays selectable.
    els.bubbleHead.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      if (event.target && typeof event.target.closest === 'function' && event.target.closest('button')) return;
      event.preventDefault();
      ignoreSelectionUntil = Date.now() + 700;
      try {
        els.bubbleHead.setPointerCapture(event.pointerId);
      } catch {
        // ignore
      }
      const rect = els.bubble.getBoundingClientRect();
      bubbleDragState = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startLeft: rect.left,
        startTop: rect.top,
        width: rect.width,
        height: rect.height,
        moved: false,
      };
    });
    els.bubbleHead.addEventListener('pointermove', (event) => {
      if (!bubbleDragState || event.pointerId !== bubbleDragState.id) return;
      const dx = event.clientX - bubbleDragState.startX;
      const dy = event.clientY - bubbleDragState.startY;
      if (!bubbleDragState.moved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) bubbleDragState.moved = true;
      if (!bubbleDragState.moved) return;
      const { width: vw, height: vh } = viewport();
      const width = els.bubble.offsetWidth || bubbleDragState.width;
      const height = els.bubble.offsetHeight || bubbleDragState.height;
      const left = clamp(bubbleDragState.startLeft + dx, 4, Math.max(4, vw - width - 4));
      const top = clamp(bubbleDragState.startTop + dy, 4, Math.max(4, vh - height - 4));
      els.bubble.style.left = `${Math.round(left)}px`;
      els.bubble.style.top = `${Math.round(top)}px`;
    });
    const finishBubbleDrag = (event) => {
      if (!bubbleDragState || event.pointerId !== bubbleDragState.id) return;
      bubbleDragState = null;
      try {
        els.bubbleHead.releasePointerCapture(event.pointerId);
      } catch {
        // ignore
      }
    };
    els.bubbleHead.addEventListener('pointerup', finishBubbleDrag);
    els.bubbleHead.addEventListener('pointercancel', finishBubbleDrag);
    els.close.addEventListener('click', () => {
      dismissedKey = lastHandledKey;
      clearInlineUi();
    });
    els.copy.addEventListener('click', async () => {
      if (!currentBubbleText) return;
      try {
        await navigator.clipboard.writeText(currentBubbleText);
        els.copy.textContent = '已复制';
        setTimeout(() => {
          if (!els.copy.hidden) els.copy.textContent = '复制译文';
        }, 1200);
      } catch {
        els.copy.textContent = '复制失败';
      }
    });

    // Dragging the ball and distinguishing a click from a drag.
    els.ball.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      clearHoverTimers();
      if (ballPanelOpen) closeBallPanel();
      try {
        els.ball.setPointerCapture(event.pointerId);
      } catch {
        // ignore
      }
      dragState = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startLeft: ballRenderedLeft,
        startTop: ballRenderedTop,
        moved: false,
      };
    });
    els.ball.addEventListener('pointermove', (event) => {
      if (!dragState || event.pointerId !== dragState.id) return;
      const dx = event.clientX - dragState.startX;
      const dy = event.clientY - dragState.startY;
      if (!dragState.moved && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) dragState.moved = true;
      if (dragState.moved) {
        ballCustom = true;
        ballLeft = dragState.startLeft + dx;
        ballTop = dragState.startTop + dy;
        positionBall();
      }
    });
    els.ball.addEventListener('pointerup', (event) => {
      if (!dragState || event.pointerId !== dragState.id) return;
      const moved = dragState.moved;
      dragState = null;
      lastBallPointerUpAt = Date.now();
      try {
        els.ball.releasePointerCapture(event.pointerId);
      } catch {
        // ignore
      }
      if (moved) {
        const { width: vw, height: vh } = viewport();
        customRightGap = Math.max(4, vw - ballRenderedLeft - BALL_SIZE);
        customBottomGap = Math.max(4, vh - ballRenderedTop - BALL_SIZE);
        positionBall();
        chrome.storage.local
          .set({
            selectionBallPos: {
              left: Math.round(ballRenderedLeft),
              top: Math.round(ballRenderedTop),
              right: Math.round(customRightGap),
              bottom: Math.round(customBottomGap),
            },
          })
          .catch(() => {});
      } else {
        void runQuickPageAction();
      }
    });
    els.ball.addEventListener('pointercancel', () => {
      dragState = null;
    });
    els.ball.addEventListener('click', (event) => {
      // Real mouse clicks already run on pointerup; avoid running twice if the
      // browser still dispatches the click. Programmatic/keyboard activation
      // has no preceding pointerup and runs here.
      if (Date.now() - lastBallPointerUpAt < 700) return;
      event.preventDefault();
      void runQuickPageAction();
    });
    els.ball.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowDown') return;
      event.preventDefault();
      openBallPanel();
    });

    uiReady = true;
    positionBall();
    syncBallUi();
  }

  document.addEventListener('selectionchange', onSelectionChange);
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (host && event.composedPath().includes(host)) return;
      cancelSpaceFallbackScroll();
      resetShortcutTap();
      closeBallPanel();
      hideInlineForOutsideInteraction();
    },
    true,
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape') return;
      if (ballPanelOpen || quickVisible || bubbleVisible) {
        closeBallPanel();
        hideInlineForOutsideInteraction();
        event.stopPropagation();
      }
    },
    true,
  );
  window.addEventListener(
    'scroll',
    (event) => {
      if (host && event.composedPath().includes(host)) return;
      cancelSpaceFallbackScroll();
      resetShortcutTap();
      if (quickVisible || bubbleVisible || selectionTimer) {
        clearInlineUi();
        lastHandledKey = null;
        dismissedKey = null;
      }
    },
    true,
  );
  // Bubble phase (not capture) so page-level shortcuts that call
  // preventDefault on Space keep working; we only act on unhandled keys.
  window.addEventListener('keydown', handleSelectionShortcutKeydown, false);
  window.addEventListener('resize', () => {
    positionBall();
  });
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      positionBall();
    });
    resizeObserver.observe(document.documentElement);
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message) return;
    if (message.type === 'TSB_FIND_PDF_URLS') {
      try {
        sendResponse({ urls: findEmbeddedPdfUrls() });
      } catch {
        sendResponse({ urls: [] });
      }
      return;
    }
    if (message.type === 'TSB_PAGE_STATE') {
      pageState = message.state || pageState;
      syncBallUi();
      return;
    }
    if (message.type !== 'TSB_PANEL_STATE') return;
    const open = !!message.panelOpen;
    if (open === panelOpen) return;
    panelOpen = open;
    syncBallUi();
    if (open) {
      clearInlineUi();
      lastHandledKey = null;
      dismissedKey = null;
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.selectionBallPos) {
      const next = changes.selectionBallPos.newValue;
      if (next && Number.isFinite(next.left) && Number.isFinite(next.top)) {
        if (!dragState) {
          ballCustom = true;
          const { width: vw, height: vh } = viewport();
          if (Number.isFinite(next.right) && Number.isFinite(next.bottom)) {
            customRightGap = Math.max(4, next.right);
            customBottomGap = Math.max(4, next.bottom);
          } else {
            customRightGap = Math.max(4, vw - next.left - BALL_SIZE);
            customBottomGap = Math.max(4, vh - next.top - BALL_SIZE);
          }
          positionBall();
        }
      } else {
        // The settings page's "重置悬浮球位置" removed the stored position.
        ballCustom = false;
        positionBall();
      }
    }
    if (!changes.settings) return;
    const next = changes.settings.newValue || {};
    const prevEnabled = selectionEnabled;
    const prevMode = selectionMode;
    const prevShortcut = selectionShortcut;
    const prevShortcutEnabled = selectionShortcutEnabled;
    selectionEnabled = next.selectionEnabled !== false;
    selectionMode = next.selectionMode === 'auto' ? 'auto' : 'button';
    selectionShortcut = normalizeShortcutValue(next.selectionShortcut);
    selectionShortcutEnabled = next.selectionShortcutEnabled !== false;
    pageMode = next.pageMode === 'replace' ? 'replace' : 'bilingual';
    targetLang = next.targetLang || 'zh-CN';
    if (prevShortcut !== selectionShortcut || prevShortcutEnabled !== selectionShortcutEnabled) {
      cancelSpaceFallbackScroll();
      resetShortcutTap();
    }
    if (prevEnabled !== selectionEnabled || prevMode !== selectionMode) {
      clearInlineUi();
      lastHandledKey = null;
      dismissedKey = null;
    }
    syncBallUi();
  });

  (async () => {
    let stored = null;
    try {
      stored = await chrome.storage.local.get(['settings', 'selectionBallPos']);
    } catch {
      stored = null;
    }
    const settings = stored?.settings || {};
    selectionEnabled = settings.selectionEnabled !== false;
    selectionMode = settings.selectionMode === 'auto' ? 'auto' : 'button';
    selectionShortcut = normalizeShortcutValue(settings.selectionShortcut);
    selectionShortcutEnabled = settings.selectionShortcutEnabled !== false;
    pageMode = settings.pageMode === 'replace' ? 'replace' : 'bilingual';
    targetLang = settings.targetLang || 'zh-CN';
    buildUi(stored?.selectionBallPos || null);
    void refreshPageState();
    void refreshPanelState();
  })();
})();
