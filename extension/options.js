// 译侧栏 · full-page settings (the floating ball's "设置" item and the side panel gear open this page)

import {
  LANGUAGES,
  TARGET_LANGUAGES,
  DEFAULT_SETTINGS,
  PAGE_STYLES,
  PROVIDER_TYPES,
  PROVIDER_FIELDS,
  OCR_FIELDS,
  providerTypeLabel,
  providerTypeHint,
  defaultProviders,
  ensureBuiltInProviders,
  defaultWebServices,
  ocrTypeLabel,
  ocrTypeHint,
  defaultOcrProviders,
  providerReadiness,
  ocrProviderReadiness,
  normalizePageStyle,
  DEFAULT_SELECTION_SHORTCUT,
  SELECTION_SHORTCUT_DOUBLE_WINDOW_MS,
  normalizeSelectionShortcut,
  selectionShortcutFromKeyboardEvent,
  selectionShortcutLabel,
} from './lib.js';

const $ = (id) => document.getElementById(id);

let settings = { ...DEFAULT_SETTINGS };
let providers = [];
let availableProviders = [];
let ocrProviders = [];
let webServices = [];
let toastTimer = null;

let editingProviderId = null;
let lastProviderType = 'google';
let editingOcrId = null;
let lastOcrType = 'windows';
let editingWebId = null;
let recordingShortcut = false;
let shortcutRecordLast = '';
let shortcutRecordLastAt = 0;

function makeId(prefix) {
  const random =
    globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${String(random).replace(/-/g, '')}`;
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
  await chrome.storage.local.set({ settings, providers, webServices, ocrProviders });
}

function setFormMessage(element, text, kind = '') {
  element.textContent = text || '';
  element.className = 'form-message';
  if (kind === 'error') element.classList.add('error');
  if (kind === 'success') element.classList.add('success');
  if (!text) element.classList.add('hidden');
}

function normalizeProviders(raw) {
  const list = Array.isArray(raw)
    ? raw
        .filter((provider) => provider && typeof provider.id === 'string' && provider.type)
        .map((provider) => ({
          ...provider,
          name: provider.name || providerTypeLabel(provider.type),
          enabled: provider.enabled !== false,
          config: provider.config && typeof provider.config === 'object' ? provider.config : {},
        }))
    : defaultProviders();
  return ensureBuiltInProviders(list);
}

function normalizeOcrProviders(raw) {
  return Array.isArray(raw)
    ? raw
        .filter((provider) => provider && typeof provider.id === 'string' && provider.type)
        .map((provider) => ({
          ...provider,
          name: provider.name || ocrTypeLabel(provider.type),
          enabled: provider.enabled !== false,
          config: provider.config && typeof provider.config === 'object' ? provider.config : {},
        }))
    : defaultOcrProviders();
}

function normalizeWebServices(raw) {
  return Array.isArray(raw)
    ? raw.filter(
        (service) => service && typeof service.id === 'string' && typeof service.template === 'string',
      )
    : defaultWebServices();
}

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
  if (typeof settings.providerId !== 'string') settings.providerId = 'microsoft-free';
  if (typeof settings.ocrProviderId !== 'string') settings.ocrProviderId = 'windows-ocr';
  settings.selectionShortcut = normalizeSelectionShortcut(settings.selectionShortcut);
  settings.selectionShortcutEnabled = settings.selectionShortcutEnabled !== false;

  providers = normalizeProviders(stored.providers);
  ocrProviders = normalizeOcrProviders(stored.ocrProviders);
  webServices = normalizeWebServices(stored.webServices);
  if (write) await persist();
  renderAll();
}

function populateStaticControls() {
  for (const language of LANGUAGES) {
    const option = document.createElement('option');
    option.value = language.code;
    option.textContent = language.name;
    $('optSourceLang').append(option);
  }
  for (const language of TARGET_LANGUAGES) {
    const option = document.createElement('option');
    option.value = language.code;
    option.textContent = language.name;
    $('optTargetLang').append(option);
  }
  for (const [type, meta] of Object.entries(PROVIDER_TYPES)) {
    const option = document.createElement('option');
    option.value = type;
    option.textContent = meta.label;
    $('providerType').append(option);
  }
  for (const type of Object.keys(OCR_FIELDS)) {
    const option = document.createElement('option');
    option.value = type;
    option.textContent = ocrTypeLabel(type);
    $('ocrProviderType').append(option);
  }
  const styleGrid = $('styleGrid');
  styleGrid.innerHTML = '';
  for (const style of PAGE_STYLES) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'style-card';
    card.dataset.style = style.id;
    card.setAttribute('role', 'radio');
    card.setAttribute('aria-checked', 'false');
    card.innerHTML = [
      '<span class="style-preview">',
      '  <span class="preview-original">The quick brown fox jumps over the lazy dog.</span>',
      `  <span class="preview-translation" data-style="${style.id}">敏捷的棕色狐狸跳过了懒狗。</span>`,
      '</span>',
      `<span class="style-name">${style.name}</span>`,
      `<span class="style-hint">${style.hint}</span>`,
    ].join('');
    styleGrid.append(card);
  }
  $('optionsVersion').textContent = `v${chrome.runtime.getManifest().version}`;
}

function applyShortcutControls() {
  const input = $('optSelectionShortcut');
  if (!input) return;
  const selectionOn = settings.selectionEnabled !== false;
  const shortcutOn = settings.selectionShortcutEnabled !== false;
  settings.selectionShortcut = normalizeSelectionShortcut(settings.selectionShortcut);
  input.value = recordingShortcut ? '请按下快捷键…' : selectionShortcutLabel(settings.selectionShortcut);
  input.classList.toggle('recording', recordingShortcut);
  $('optShortcutEnabled').checked = shortcutOn;
  $('optShortcutEnabled').disabled = !selectionOn;
  $('optShortcutRecordBtn').disabled = !selectionOn || !shortcutOn;
  $('optShortcutRecordBtn').textContent = recordingShortcut ? '取消录制' : '录制快捷键';
  $('optShortcutRecordBtn').classList.toggle('primary', recordingShortcut);
  $('optShortcutResetBtn').disabled = !selectionOn || !shortcutOn;
  if (!recordingShortcut) {
    const label = selectionShortcutLabel(settings.selectionShortcut);
    $('optShortcutStatus').textContent = !shortcutOn
      ? '快捷键已关闭；仍可点击网页上的小「译」按钮翻译。'
      : selectionOn
        ? `当前快捷键：${label}`
        : '需要先在「通用」里启用划词气泡，快捷键才会生效。';
  }
}

function applySettingsToControls() {
  $('optSourceLang').value = settings.sourceLang;
  $('optTargetLang').value = settings.targetLang;
  for (const button of document.querySelectorAll('#optPageMode .seg-btn')) {
    const active = button.dataset.mode === settings.pageMode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  for (const card of document.querySelectorAll('#styleGrid .style-card')) {
    const active = card.dataset.style === normalizePageStyle(settings.pageStyle);
    card.classList.toggle('selected', active);
    card.setAttribute('aria-checked', active ? 'true' : 'false');
  }
  $('optSelectionEnabled').checked = settings.selectionEnabled !== false;
  for (const button of document.querySelectorAll('#optSelectionMode .seg-btn')) {
    const active = button.dataset.mode === (settings.selectionMode === 'auto' ? 'auto' : 'button');
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
    button.disabled = !(settings.selectionEnabled !== false);
  }
  if ($('optProviderId')) $('optProviderId').value = settings.providerId;
  applyShortcutControls();
}

function rebuildProviderSelect() {
  availableProviders = providers.filter(
    (provider) => provider.enabled !== false && providerReadiness(provider).ready,
  );
  let current = availableProviders.find((provider) => provider.id === settings.providerId);
  let changed = false;
  if (!current && availableProviders.length) {
    settings.providerId = availableProviders[0].id;
    current = availableProviders[0];
    changed = true;
  }
  const select = $('optProviderId');
  select.innerHTML = '';
  if (!availableProviders.length) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = '请先在「翻译服务」配置一个可用服务';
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
  if (changed) void persist();
}

function ensureOcrSelection() {
  const current = ocrProviders.find((provider) => provider.id === settings.ocrProviderId);
  if (current && current.enabled !== false && ocrProviderReadiness(current).ready) return;
  const ready = ocrProviders.find(
    (provider) => provider.enabled !== false && ocrProviderReadiness(provider).ready,
  );
  if (ready && ready.id !== settings.ocrProviderId) {
    settings.ocrProviderId = ready.id;
    void persist();
  }
}

function renderAll() {
  applySettingsToControls();
  rebuildProviderSelect();
  ensureOcrSelection();
  renderProviderList();
  renderOcrProviderList();
  renderWebServiceList();
}

function makeTinyButton(label, action, id, extraClass = '') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `tiny-btn ${extraClass}`.trim();
  button.textContent = label;
  button.dataset.action = action;
  button.dataset.id = id;
  return button;
}

function makeBadge(label, className = '') {
  const badge = document.createElement('span');
  badge.className = `badge ${className}`.trim();
  badge.textContent = label;
  return badge;
}

function renderProviderList() {
  const container = $('providerList');
  container.innerHTML = '';
  if (!providers.length) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = '还没有翻译服务。点击右上角「＋ 添加」新建一个，或恢复默认服务列表。';
    container.append(empty);
    return;
  }
  for (const provider of providers) {
    const readiness = providerReadiness(provider);
    const enabled = provider.enabled !== false;
    const card = document.createElement('div');
    card.className = 'service-card';

    const main = document.createElement('div');
    main.className = 'service-main';
    const nameRow = document.createElement('div');
    nameRow.className = 'service-name';
    nameRow.append(provider.name || providerTypeLabel(provider.type));
    if (!readiness.ready) nameRow.append(makeBadge('待配置', 'warn'));
    else if (!enabled) nameRow.append(makeBadge('已停用', 'off'));
    else if (provider.id === settings.providerId) nameRow.append(makeBadge('使用中'));

    const meta = document.createElement('div');
    meta.className = 'service-meta';
    meta.textContent = readiness.ready
      ? providerTypeLabel(provider.type)
      : `${providerTypeLabel(provider.type)} · 需要填写：${readiness.missing.join('、')}`;
    meta.title = meta.textContent;
    main.append(nameRow, meta);

    const actions = document.createElement('div');
    actions.className = 'service-actions';
    const switchLabel = document.createElement('label');
    switchLabel.className = 'switch';
    switchLabel.title = enabled ? '点击停用此服务' : '点击启用此服务';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = enabled;
    checkbox.dataset.action = 'toggle-provider';
    checkbox.dataset.id = provider.id;
    checkbox.setAttribute('aria-label', `${enabled ? '停用' : '启用'} ${provider.name}`);
    const track = document.createElement('span');
    track.className = 'track';
    switchLabel.append(checkbox, track);
    actions.append(
      switchLabel,
      makeTinyButton('编辑', 'edit-provider', provider.id),
      makeTinyButton('删除', 'delete-provider', provider.id, 'danger'),
    );
    card.append(main, actions);
    container.append(card);
  }
}

function renderOcrProviderList() {
  const container = $('ocrProviderList');
  container.innerHTML = '';
  if (!ocrProviders.length) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = '还没有 OCR 服务。点击右上角「＋ 添加」新建一个，或恢复默认 OCR 服务列表。';
    container.append(empty);
    return;
  }
  for (const provider of ocrProviders) {
    const readiness = ocrProviderReadiness(provider);
    const enabled = provider.enabled !== false;
    const card = document.createElement('div');
    card.className = 'service-card';

    const main = document.createElement('div');
    main.className = 'service-main';
    const nameRow = document.createElement('div');
    nameRow.className = 'service-name';
    nameRow.append(provider.name || ocrTypeLabel(provider.type));
    if (!readiness.ready) nameRow.append(makeBadge('待配置', 'warn'));
    else if (!enabled) nameRow.append(makeBadge('已停用', 'off'));
    else if (provider.id === settings.ocrProviderId) nameRow.append(makeBadge('使用中'));

    const meta = document.createElement('div');
    meta.className = 'service-meta';
    meta.textContent = readiness.ready
      ? ocrTypeLabel(provider.type)
      : `${ocrTypeLabel(provider.type)} · 需要填写：${readiness.missing.join('、')}`;
    meta.title = meta.textContent;
    main.append(nameRow, meta);

    const actions = document.createElement('div');
    actions.className = 'service-actions';
    const switchLabel = document.createElement('label');
    switchLabel.className = 'switch';
    switchLabel.title = enabled ? '点击停用此 OCR 服务' : '点击启用此 OCR 服务';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = enabled;
    checkbox.dataset.action = 'toggle-ocr';
    checkbox.dataset.id = provider.id;
    checkbox.setAttribute('aria-label', `${enabled ? '停用' : '启用'} ${provider.name}`);
    const track = document.createElement('span');
    track.className = 'track';
    switchLabel.append(checkbox, track);
    actions.append(
      switchLabel,
      makeTinyButton('编辑', 'edit-ocr', provider.id),
      makeTinyButton('删除', 'delete-ocr', provider.id, 'danger'),
    );
    card.append(main, actions);
    container.append(card);
  }
}

function renderWebServiceList() {
  const container = $('webServiceList');
  container.innerHTML = '';
  if (!webServices.length) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = '还没有网页版翻译。点击右上角「＋ 添加」新建一个，或恢复默认列表。';
    container.append(empty);
    return;
  }
  for (const service of webServices) {
    const card = document.createElement('div');
    card.className = 'service-card';

    const main = document.createElement('div');
    main.className = 'service-main';
    const name = document.createElement('div');
    name.className = 'service-name';
    name.textContent = service.name;
    const meta = document.createElement('div');
    meta.className = 'service-meta wrap';
    meta.textContent = service.template;
    meta.title = service.template;
    main.append(name, meta);

    const actions = document.createElement('div');
    actions.className = 'service-actions';
    actions.append(
      makeTinyButton('编辑', 'edit-web', service.id),
      makeTinyButton('删除', 'delete-web', service.id, 'danger'),
    );
    card.append(main, actions);
    container.append(card);
  }
}

function showSection(name) {
  for (const button of document.querySelectorAll('.options-nav-btn')) {
    button.classList.toggle('active', button.dataset.section === name);
  }
  for (const section of document.querySelectorAll('.options-section')) {
    section.classList.toggle('active', section.id === `section-${name}`);
  }
  // Only the content column scrolls; jump it back to the top for a new tab.
  const main = document.querySelector('.options-main');
  if (main) main.scrollTop = 0;
}

// Direct links such as options.html#providers (used by the side panel when a
// provider is missing) open the matching settings category.
function showSectionFromHash() {
  const name = decodeURIComponent(String(location.hash || '').replace(/^#/, ''));
  if (!name || !document.getElementById(`section-${name}`)) return false;
  showSection(name);
  return true;
}

function stopShortcutRecording(message = '') {
  if (!recordingShortcut) return;
  recordingShortcut = false;
  shortcutRecordLast = '';
  shortcutRecordLastAt = 0;
  applyShortcutControls();
  if (message) $('optShortcutStatus').textContent = message;
}

function startShortcutRecording() {
  if (settings.selectionEnabled === false || settings.selectionShortcutEnabled === false) return;
  recordingShortcut = true;
  shortcutRecordLast = '';
  shortcutRecordLastAt = 0;
  applyShortcutControls();
  $('optShortcutStatus').textContent = '正在录制：请按下想设置的快捷键…';
}

async function commitSelectionShortcut(value) {
  recordingShortcut = false;
  shortcutRecordLast = '';
  shortcutRecordLastAt = 0;
  settings.selectionShortcut = normalizeSelectionShortcut(value);
  await persist();
  applySettingsToControls();
  const label = selectionShortcutLabel(settings.selectionShortcut);
  $('optShortcutStatus').textContent = `已保存：${label}`;
  toast(`划词翻译快捷键已设置为「${label}」。`);
}

function handleShortcutRecorderKeydown(event) {
  if (!recordingShortcut) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    stopShortcutRecording('已取消录制。');
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat || event.isComposing) return;
  const code = String(event.code || '');
  let doubleKind = '';
  if (code === 'Space' && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) {
    doubleKind = 'space';
  } else if (code.startsWith('Control') && !event.altKey && !event.shiftKey && !event.metaKey) {
    doubleKind = 'ctrl';
  } else if (code.startsWith('Alt') && !event.ctrlKey && !event.shiftKey && !event.metaKey) {
    doubleKind = 'alt';
  } else if (code.startsWith('Shift') && !event.ctrlKey && !event.altKey && !event.metaKey) {
    doubleKind = 'shift';
  }
  if (doubleKind) {
    const now = Date.now();
    if (shortcutRecordLast === doubleKind && now - shortcutRecordLastAt <= SELECTION_SHORTCUT_DOUBLE_WINDOW_MS) {
      void commitSelectionShortcut(`double-${doubleKind}`);
    } else {
      shortcutRecordLast = doubleKind;
      shortcutRecordLastAt = now;
      $('optShortcutStatus').textContent = '再按一次同样的键（双击）即可保存，或按 Esc 取消。';
    }
    return;
  }
  const chord = selectionShortcutFromKeyboardEvent(event);
  if (chord) {
    void commitSelectionShortcut(chord);
    return;
  }
  shortcutRecordLast = '';
  shortcutRecordLastAt = 0;
  $('optShortcutStatus').textContent =
    '请双击空格 / Ctrl / Alt / Shift，或按带修饰键的组合（如 Alt+D），或按 F1–F12。';
}

async function renderBrowserShortcut() {
  const value = $('browserShortcutValue');
  if (!value) return;
  try {
    const commands = await new Promise((resolve) => {
      chrome.commands.getAll((list) => resolve(Array.isArray(list) ? list : []));
    });
    const action = commands.find((command) => command.name === '_execute_action');
    value.textContent =
      action?.shortcut || '未设置（默认建议 Alt+Shift+T，可在 Edge 快捷键页面指定）';
  } catch {
    value.textContent = '读取失败';
  }
}

function defaultsForType(type) {
  const config = {};
  for (const field of PROVIDER_FIELDS[type] || []) {
    if (field.defaultValue !== undefined) config[field.key] = field.defaultValue;
  }
  return config;
}

function renderProviderFields(type, config = {}) {
  const container = $('providerFields');
  container.innerHTML = '';
  const fields = PROVIDER_FIELDS[type] || [];
  if (!fields.length) {
    const note = document.createElement('p');
    note.className = 'hint';
    note.textContent = '这个服务不需要额外配置。';
    container.append(note);
    return;
  }
  for (const field of fields) {
    const wrapper = document.createElement('label');
    wrapper.className = 'field';
    const label = document.createElement('span');
    label.className = 'field-label';
    label.textContent = field.label;
    wrapper.append(label);
    let control;
    if (field.type === 'select') {
      control = document.createElement('select');
      for (const option of field.options || []) {
        const optionElement = document.createElement('option');
        optionElement.value = option.value;
        optionElement.textContent = option.label;
        control.append(optionElement);
      }
    } else if (field.type === 'textarea') {
      control = document.createElement('textarea');
      control.rows = field.rows || 3;
      control.spellcheck = false;
    } else {
      control = document.createElement('input');
      control.type = field.type || 'text';
      control.autocomplete = 'off';
      control.spellcheck = false;
      if (field.placeholder) control.placeholder = field.placeholder;
    }
    control.dataset.key = field.key;
    const raw = config[field.key];
    control.value = raw === undefined || raw === null ? field.defaultValue ?? '' : String(raw);
    wrapper.append(control);
    if (field.hint) {
      const hint = document.createElement('p');
      hint.className = 'field-hint';
      hint.textContent = field.hint;
      wrapper.append(hint);
    }
    container.append(wrapper);
  }
}

function readProviderFields(type) {
  const config = {};
  for (const field of PROVIDER_FIELDS[type] || []) {
    const control = $('providerFields').querySelector(`[data-key="${field.key}"]`);
    config[field.key] = control ? String(control.value).trim() : '';
  }
  return config;
}

function openProviderDialog(provider = null) {
  editingProviderId = provider?.id || null;
  const type = provider?.type || 'google';
  lastProviderType = type;
  $('providerDialogTitle').textContent = provider ? '编辑翻译服务' : '添加翻译服务';
  $('providerType').disabled = !!provider;
  $('providerType').value = type;
  $('providerName').value = provider?.name || providerTypeLabel(type);
  $('providerEnabled').checked = provider
    ? provider.enabled !== false || !providerReadiness(provider).ready
    : true;
  $('providerTypeHint').textContent = providerTypeHint(type);
  renderProviderFields(type, provider?.config || defaultsForType(type));
  setFormMessage($('providerDialogMsg'), '');
  $('providerTestBtn').disabled = false;
  $('providerTestBtn').textContent = '测试连接';
  $('providerDialog').showModal();
}

function handleProviderTypeChange() {
  const newType = $('providerType').value;
  const oldLabel = providerTypeLabel(lastProviderType);
  if (!$('providerName').value.trim() || $('providerName').value.trim() === oldLabel) {
    $('providerName').value = providerTypeLabel(newType);
  }
  lastProviderType = newType;
  $('providerTypeHint').textContent = providerTypeHint(newType);
  renderProviderFields(newType, defaultsForType(newType));
  setFormMessage($('providerDialogMsg'), '');
}

async function saveProviderFromDialog(event) {
  event.preventDefault();
  const type = $('providerType').value;
  const name = $('providerName').value.trim();
  const config = readProviderFields(type);
  const enabled = $('providerEnabled').checked;
  if (!name) {
    setFormMessage($('providerDialogMsg'), '请填写显示名称。', 'error');
    return;
  }
  const draft = { id: editingProviderId || '__draft__', type, name, enabled, config };
  const readiness = providerReadiness(draft);
  if (!readiness.ready) {
    setFormMessage($('providerDialogMsg'), `还需要填写：${readiness.missing.join('、')}`, 'error');
    return;
  }

  if (editingProviderId) {
    const index = providers.findIndex((provider) => provider.id === editingProviderId);
    if (index >= 0) {
      providers[index] = { ...providers[index], name, type, enabled, config };
    }
    if (enabled) settings.providerId = editingProviderId;
  } else {
    const newProvider = { id: makeId('p'), type, name, enabled, config };
    providers.push(newProvider);
    if (enabled) settings.providerId = newProvider.id;
  }
  await persist();
  $('providerDialog').close();
  rebuildProviderSelect();
  renderProviderList();
  applySettingsToControls();
  toast('已保存翻译服务。');
}

async function testProviderFromDialog() {
  const type = $('providerType').value;
  const config = readProviderFields(type);
  const name = $('providerName').value.trim() || providerTypeLabel(type);
  const draft = { id: editingProviderId || '__test__', type, name, enabled: true, config };
  const readiness = providerReadiness(draft);
  if (!readiness.ready) {
    setFormMessage($('providerDialogMsg'), `请先填写：${readiness.missing.join('、')}`, 'error');
    return;
  }
  const button = $('providerTestBtn');
  button.disabled = true;
  button.textContent = '测试中…';
  setFormMessage($('providerDialogMsg'), '正在测试把 “Hello” 翻译成简体中文…', '');
  try {
    const response = await chrome.runtime.sendMessage({
      type: 'TSB_TRANSLATE',
      text: 'Hello',
      source: 'en',
      target: 'zh-CN',
      provider: { ...draft, id: '__test__' },
    });
    if (!response?.ok) throw new Error(response?.error || '测试失败');
    setFormMessage($('providerDialogMsg'), `测试成功：Hello → ${response.text}`, 'success');
  } catch (error) {
    setFormMessage($('providerDialogMsg'), String(error?.message || error || '测试失败'), 'error');
  } finally {
    button.disabled = false;
    button.textContent = '测试连接';
  }
}

function defaultsForOcrType(type) {
  const config = {};
  for (const field of OCR_FIELDS[type] || []) {
    if (field.defaultValue !== undefined) config[field.key] = field.defaultValue;
  }
  return config;
}

function renderOcrFields(type, config = {}) {
  const container = $('ocrFields');
  container.innerHTML = '';
  const fields = OCR_FIELDS[type] || [];
  for (const field of fields) {
    const wrapper = document.createElement('label');
    wrapper.className = 'field';
    const label = document.createElement('span');
    label.className = 'field-label';
    label.textContent = field.label;
    wrapper.append(label);
    let control;
    if (field.type === 'select') {
      control = document.createElement('select');
      for (const option of field.options || []) {
        const optionElement = document.createElement('option');
        optionElement.value = option.value;
        optionElement.textContent = option.label;
        control.append(optionElement);
      }
    } else if (field.type === 'textarea') {
      control = document.createElement('textarea');
      control.rows = field.rows || 2;
      control.spellcheck = false;
    } else {
      control = document.createElement('input');
      control.type = field.type || 'text';
      control.autocomplete = 'off';
      control.spellcheck = false;
      if (field.placeholder) control.placeholder = field.placeholder;
    }
    control.dataset.ocrKey = field.key;
    const raw = config[field.key];
    control.value = raw === undefined || raw === null ? field.defaultValue ?? '' : String(raw);
    wrapper.append(control);
    if (field.hint) {
      const hint = document.createElement('p');
      hint.className = 'field-hint';
      hint.textContent = field.hint;
      wrapper.append(hint);
    }
    container.append(wrapper);
  }
}

function readOcrFields(type) {
  const config = {};
  for (const field of OCR_FIELDS[type] || []) {
    const control = $('ocrFields').querySelector(`[data-ocr-key="${field.key}"]`);
    config[field.key] = control ? String(control.value).trim() : '';
  }
  return config;
}

function openOcrDialog(provider = null) {
  editingOcrId = provider?.id || null;
  const type = provider?.type || 'windows';
  lastOcrType = type;
  $('ocrDialogTitle').textContent = provider ? '编辑 OCR 服务' : '添加 OCR 服务';
  $('ocrProviderType').disabled = !!provider;
  $('ocrProviderType').value = type;
  $('ocrName').value = provider?.name || ocrTypeLabel(type);
  $('ocrEnabled').checked = provider
    ? provider.enabled !== false || !ocrProviderReadiness(provider).ready
    : true;
  $('ocrTypeHint').textContent = ocrTypeHint(type);
  renderOcrFields(type, provider?.config || defaultsForOcrType(type));
  setFormMessage($('ocrDialogMsg'), '');
  $('ocrDialog').showModal();
}

function handleOcrTypeChange() {
  const newType = $('ocrProviderType').value;
  const oldLabel = ocrTypeLabel(lastOcrType);
  if (!$('ocrName').value.trim() || $('ocrName').value.trim() === oldLabel) {
    $('ocrName').value = ocrTypeLabel(newType);
  }
  lastOcrType = newType;
  $('ocrTypeHint').textContent = ocrTypeHint(newType);
  renderOcrFields(newType, defaultsForOcrType(newType));
  setFormMessage($('ocrDialogMsg'), '');
}

async function saveOcrFromDialog(event) {
  event.preventDefault();
  const type = $('ocrProviderType').value;
  const name = $('ocrName').value.trim();
  const config = readOcrFields(type);
  const enabled = $('ocrEnabled').checked;
  if (!name) {
    setFormMessage($('ocrDialogMsg'), '请填写显示名称。', 'error');
    return;
  }
  const draft = { id: editingOcrId || '__draft__', type, name, enabled, config };
  const readiness = ocrProviderReadiness(draft);
  if (!readiness.ready) {
    setFormMessage($('ocrDialogMsg'), `还需要填写：${readiness.missing.join('、')}`, 'error');
    return;
  }
  if (editingOcrId) {
    const index = ocrProviders.findIndex((provider) => provider.id === editingOcrId);
    if (index >= 0) {
      ocrProviders[index] = { ...ocrProviders[index], name, type, enabled, config };
    }
    if (enabled) settings.ocrProviderId = editingOcrId;
  } else {
    const newProvider = { id: makeId('ocr'), type, name, enabled, config };
    ocrProviders.push(newProvider);
    if (enabled) settings.ocrProviderId = newProvider.id;
  }
  await persist();
  $('ocrDialog').close();
  ensureOcrSelection();
  renderOcrProviderList();
  applySettingsToControls();
  toast('已保存 OCR 服务。');
}

function openWebDialog(service = null) {
  editingWebId = service?.id || null;
  $('webDialogTitle').textContent = service ? '编辑网页版翻译' : '添加网页版翻译';
  $('webName').value = service?.name || '';
  $('webTemplate').value = service?.template || '';
  setFormMessage($('webDialogMsg'), '');
  $('webDialog').showModal();
}

async function saveWebServiceFromDialog(event) {
  event.preventDefault();
  const name = $('webName').value.trim();
  const template = $('webTemplate').value.trim();
  if (!name) {
    setFormMessage($('webDialogMsg'), '请填写名称。', 'error');
    return;
  }
  if (!template) {
    setFormMessage($('webDialogMsg'), '请填写网址模板。', 'error');
    return;
  }
  try {
    const probe = template.replace(/\{\w+\}/g, 'test');
    const url = new URL(probe);
    if (!/^https?:$/.test(url.protocol)) throw new Error('只支持 http/https 网址');
  } catch (error) {
    setFormMessage($('webDialogMsg'), `网址模板无效：${error?.message || error}`, 'error');
    return;
  }
  if (editingWebId) {
    const service = webServices.find((item) => item.id === editingWebId);
    if (service) {
      service.name = name;
      service.template = template;
    }
  } else {
    webServices.push({ id: makeId('web'), name, template });
  }
  await persist();
  $('webDialog').close();
  renderWebServiceList();
  toast('已保存网页版翻译。');
}

function bindEvents() {
  for (const button of document.querySelectorAll('.options-nav-btn')) {
    button.addEventListener('click', () => {
      showSection(button.dataset.section);
      try {
        history.replaceState(null, '', `#${button.dataset.section}`);
      } catch {
        // history.replaceState is only a convenience; the tab switch works without it.
      }
    });
  }
  window.addEventListener('hashchange', () => showSectionFromHash());

  $('optSourceLang').addEventListener('change', () => {
    settings.sourceLang = $('optSourceLang').value;
    void persist();
  });
  $('optTargetLang').addEventListener('change', () => {
    settings.targetLang = $('optTargetLang').value;
    void persist();
  });
  $('optProviderId').addEventListener('change', () => {
    if (!$('optProviderId').value) return;
    settings.providerId = $('optProviderId').value;
    void persist().then(() => renderProviderList());
  });

  $('optPageMode').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-mode]');
    if (!button) return;
    settings.pageMode = button.dataset.mode === 'replace' ? 'replace' : 'bilingual';
    void persist();
    applySettingsToControls();
  });

  $('styleGrid').addEventListener('click', (event) => {
    const card = event.target.closest('.style-card[data-style]');
    if (!card) return;
    settings.pageStyle = normalizePageStyle(card.dataset.style);
    void persist();
    applySettingsToControls();
    toast(`已切换译文样式：${PAGE_STYLES.find((style) => style.id === settings.pageStyle)?.name || ''}`);
  });

  $('optSelectionEnabled').addEventListener('change', () => {
    settings.selectionEnabled = $('optSelectionEnabled').checked;
    void persist();
    applySettingsToControls();
  });
  $('optSelectionMode').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-mode]');
    if (!button || !(settings.selectionEnabled !== false)) return;
    settings.selectionMode = button.dataset.mode === 'auto' ? 'auto' : 'button';
    void persist();
    applySettingsToControls();
  });

  $('optShortcutEnabled').addEventListener('change', () => {
    settings.selectionShortcutEnabled = $('optShortcutEnabled').checked;
    if (!settings.selectionShortcutEnabled) stopShortcutRecording();
    void persist();
    applySettingsToControls();
  });
  $('optShortcutRecordBtn').addEventListener('click', () => {
    if (recordingShortcut) stopShortcutRecording('已取消录制。');
    else startShortcutRecording();
  });
  $('optShortcutResetBtn').addEventListener('click', async () => {
    stopShortcutRecording();
    settings.selectionShortcut = DEFAULT_SELECTION_SHORTCUT;
    await persist();
    applySettingsToControls();
    $('optShortcutStatus').textContent = `已恢复默认：${selectionShortcutLabel(settings.selectionShortcut)}`;
    toast('已恢复默认快捷键：双击空格。');
  });
  window.addEventListener('keydown', handleShortcutRecorderKeydown, true);
  $('openShortcutsPageBtn').addEventListener('click', () => {
    try {
      const result = chrome.tabs.create({ url: 'edge://extensions/shortcuts' });
      if (result && typeof result.catch === 'function') {
        result.catch(() => toast('无法自动打开，请在地址栏输入 edge://extensions/shortcuts。'));
      }
    } catch {
      toast('无法自动打开，请在地址栏输入 edge://extensions/shortcuts。');
    }
  });

  $('optResetBallBtn').addEventListener('click', async () => {
    await chrome.storage.local.remove('selectionBallPos');
    toast('已重置悬浮球位置，刷新网页后生效。');
  });

  $('providerList').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const provider = providers.find((item) => item.id === button.dataset.id);
    if (!provider) return;
    if (button.dataset.action === 'edit-provider') {
      openProviderDialog(provider);
    } else if (button.dataset.action === 'delete-provider') {
      if (!window.confirm(`确定删除翻译服务「${provider.name}」吗？其配置信息也会一并删除。`)) return;
      providers = providers.filter((item) => item.id !== provider.id);
      void persist().then(() => {
        rebuildProviderSelect();
        renderProviderList();
        applySettingsToControls();
        toast('已删除翻译服务。');
      });
    }
  });
  $('providerList').addEventListener('change', (event) => {
    const checkbox = event.target.closest('input[data-action="toggle-provider"]');
    if (!checkbox) return;
    const provider = providers.find((item) => item.id === checkbox.dataset.id);
    if (!provider) return;
    provider.enabled = checkbox.checked;
    void persist().then(() => {
      rebuildProviderSelect();
      renderProviderList();
      applySettingsToControls();
      toast(provider.enabled ? '已启用服务。' : '已停用服务。');
    });
  });
  $('addProviderBtn').addEventListener('click', () => openProviderDialog(null));
  $('resetProvidersBtn').addEventListener('click', () => {
    if (!window.confirm('确定恢复默认翻译服务列表吗？当前添加的服务和填写的信息会被替换。')) return;
    providers = defaultProviders();
    if (!providers.some((provider) => provider.id === settings.providerId)) {
      settings.providerId = 'microsoft-free';
    }
    void persist().then(() => {
      rebuildProviderSelect();
      renderProviderList();
      applySettingsToControls();
      toast('已恢复默认翻译服务列表。');
    });
  });

  $('ocrProviderList').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const provider = ocrProviders.find((item) => item.id === button.dataset.id);
    if (!provider) return;
    if (button.dataset.action === 'edit-ocr') {
      openOcrDialog(provider);
    } else if (button.dataset.action === 'delete-ocr') {
      if (!window.confirm(`确定删除 OCR 服务「${provider.name}」吗？其配置信息也会一并删除。`)) return;
      ocrProviders = ocrProviders.filter((item) => item.id !== provider.id);
      void persist().then(() => {
        ensureOcrSelection();
        renderOcrProviderList();
        toast('已删除 OCR 服务。');
      });
    }
  });
  $('ocrProviderList').addEventListener('change', (event) => {
    const checkbox = event.target.closest('input[data-action="toggle-ocr"]');
    if (!checkbox) return;
    const provider = ocrProviders.find((item) => item.id === checkbox.dataset.id);
    if (!provider) return;
    provider.enabled = checkbox.checked;
    void persist().then(() => {
      ensureOcrSelection();
      renderOcrProviderList();
      toast(provider.enabled ? '已启用 OCR 服务。' : '已停用 OCR 服务。');
    });
  });
  $('addOcrProviderBtn').addEventListener('click', () => openOcrDialog(null));
  $('resetOcrProvidersBtn').addEventListener('click', () => {
    if (!window.confirm('确定恢复默认 OCR 服务列表吗？当前添加的服务和填写的信息会被替换。')) return;
    ocrProviders = defaultOcrProviders();
    if (!ocrProviders.some((provider) => provider.id === settings.ocrProviderId)) {
      settings.ocrProviderId = 'windows-ocr';
    }
    void persist().then(() => {
      ensureOcrSelection();
      renderOcrProviderList();
      toast('已恢复默认 OCR 服务列表。');
    });
  });

  $('webServiceList').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const service = webServices.find((item) => item.id === button.dataset.id);
    if (!service) return;
    if (button.dataset.action === 'edit-web') {
      openWebDialog(service);
    } else if (button.dataset.action === 'delete-web') {
      if (!window.confirm(`确定删除网页版翻译「${service.name}」吗？`)) return;
      webServices = webServices.filter((item) => item.id !== service.id);
      void persist().then(() => {
        renderWebServiceList();
        toast('已删除网页版翻译。');
      });
    }
  });
  $('addWebServiceBtn').addEventListener('click', () => openWebDialog(null));
  $('resetWebServicesBtn').addEventListener('click', () => {
    if (!window.confirm('确定恢复默认网页版翻译列表吗？当前添加的网页服务会被替换。')) return;
    webServices = defaultWebServices();
    void persist().then(() => {
      renderWebServiceList();
      toast('已恢复默认网页版翻译。');
    });
  });

  $('providerType').addEventListener('change', handleProviderTypeChange);
  $('providerTestBtn').addEventListener('click', () => void testProviderFromDialog());
  $('providerCloseBtn').addEventListener('click', () => $('providerDialog').close());
  $('providerCancelBtn').addEventListener('click', () => $('providerDialog').close());
  $('providerForm').addEventListener('submit', (event) => void saveProviderFromDialog(event));
  $('ocrProviderType').addEventListener('change', handleOcrTypeChange);
  $('ocrCloseBtn').addEventListener('click', () => $('ocrDialog').close());
  $('ocrCancelBtn').addEventListener('click', () => $('ocrDialog').close());
  $('ocrForm').addEventListener('submit', (event) => void saveOcrFromDialog(event));
  $('webCloseBtn').addEventListener('click', () => $('webDialog').close());
  $('webCancelBtn').addEventListener('click', () => $('webDialog').close());
  $('webForm').addEventListener('submit', (event) => void saveWebServiceFromDialog(event));

  for (const dialog of [$('providerDialog'), $('ocrDialog'), $('webDialog')]) {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
  }
}

function registerChromeListeners() {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.settings?.newValue) {
      settings = { ...settings, ...changes.settings.newValue };
      applySettingsToControls();
      renderProviderList();
      renderOcrProviderList();
    }
    if (changes.providers || changes.ocrProviders || changes.webServices) {
      void loadData(false).catch((error) => console.warn('Could not refresh settings', error));
    }
  });
}

populateStaticControls();
bindEvents();
registerChromeListeners();
showSectionFromHash();
void renderBrowserShortcut();
loadData().catch((error) => {
  console.error(error);
  toast(`加载设置失败：${error?.message || error}`);
});
