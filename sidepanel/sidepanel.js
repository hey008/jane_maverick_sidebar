'use strict';

// ── Element refs ───────────────────────────────────────
const frameShell      = document.getElementById('frame-shell');
const urlInput        = document.getElementById('url-input');
const btnBack         = document.getElementById('btn-back');
const btnForward      = document.getElementById('btn-forward');
const btnRefresh      = document.getElementById('btn-refresh');
const btnNewTab       = document.getElementById('btn-new-tab');
const btnAddSite      = document.getElementById('btn-add-site');
const btnSettings     = document.getElementById('btn-settings');
const btnNotes        = document.getElementById('btn-notes');
const sitesList       = document.getElementById('sites-list');
const sitesEmpty      = document.getElementById('sites-empty');
const managePanel     = document.getElementById('manage-panel');
const manageList      = document.getElementById('manage-list');
const btnManageClose  = document.getElementById('btn-manage-close');
const btnResetSites   = document.getElementById('btn-reset-sites');
const btnAddSeparator = document.getElementById('btn-add-separator');

// ── Frame pool ─────────────────────────────────────────
// Each slot (keyed by hostname or 'main') owns one <iframe>.
// Inactive slots use visibility:hidden so audio/video keeps running.
//
//   slot = { iframe, url, history: string[], histIdx: number }
//
const slots   = new Map();
let activeKey = null;

// ── Shared state ───────────────────────────────────────
let currentTabId = null;

function tabUrlKey(id) { return id ? `tabUrl_${id}` : 'tabUrl_default'; }

// ── Favicon helpers ────────────────────────────────────
function faviconUrl(hostname) {
  return `https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=https://${hostname}&size=128`;
}

function attachFaviconFallback(img, hostname, letter) {
  let stage = 0;
  img.addEventListener('error', () => {
    if (stage === 0) {
      stage = 1;
      img.src = `https://${hostname}/favicon.ico`;
    } else {
      img.style.display = 'none';
      letter.style.display = 'flex';
    }
  });
}

// ── Default sites (always shown, cannot be removed) ────
const DEFAULT_SITES = [
  {
    url:       'https://welovephuket.com',
    hostname:  'welovephuket.com',
    title:     'We Love Phuket',
    favicon:   faviconUrl('welovephuket.com'),
    isDefault: true
  }
];

// ── Default quick-sites preset (used by "Reset to default") ────
const RESET_QUICK_SITES = [
  { url: 'https://web.whatsapp.com',      hostname: 'web.whatsapp.com',  title: 'WhatsApp',      favicon: faviconUrl('web.whatsapp.com') },
  { url: 'https://www.messenger.com',      hostname: 'www.messenger.com', title: 'Messenger',     favicon: faviconUrl('www.messenger.com') },
  { type: 'separator' },
  { url: 'https://youtube.com',           hostname: 'youtube.com',       title: 'YouTube',       favicon: faviconUrl('youtube.com') },
  { url: 'https://music.youtube.com',     hostname: 'music.youtube.com', title: 'YouTube Music', favicon: faviconUrl('music.youtube.com') },
  { type: 'separator' },
  { url: 'https://facebook.com',          hostname: 'facebook.com',      title: 'Facebook',      favicon: faviconUrl('facebook.com') },
  { url: 'https://www.instagram.com',     hostname: 'www.instagram.com', title: 'Instagram',     favicon: faviconUrl('www.instagram.com') },
  { url: 'https://www.tiktok.com',        hostname: 'www.tiktok.com',    title: 'TikTok',        favicon: faviconUrl('www.tiktok.com') },
  { url: 'https://www.linkedin.com',      hostname: 'www.linkedin.com',  title: 'LinkedIn',      favicon: faviconUrl('www.linkedin.com') },
  { type: 'separator' },
  { url: 'https://translate.google.com',  hostname: 'translate.google.com', title: 'Google Translate', favicon: faviconUrl('translate.google.com') },
  { url: 'https://www.reddit.com',        hostname: 'www.reddit.com',    title: 'Reddit',        favicon: faviconUrl('www.reddit.com') },
  { url: 'https://www.blognone.com',      hostname: 'www.blognone.com',  title: 'Blognone',      favicon: faviconUrl('www.blognone.com') },
];

// ── Embedding rules ────────────────────────────────────
// Session rules, because only those support tabIds. TAB_ID_NONE matches requests
// from outside browser tabs, which covers the side panel (including links clicked
// inside a framed site) and leaves normal browsing untouched.
const RULE_XFRAME   = 1;
const RULE_SECFETCH = 3;

async function applyEmbeddingRules() {
  // Versions before 1.3.0 saved these as dynamic rules covering every tab. The
  // cleanup in background.js can miss an update, so repeat it here.
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [RULE_XFRAME, RULE_SECFETCH]
  });

  const condition = {
    tabIds: [chrome.tabs.TAB_ID_NONE],
    resourceTypes: ['sub_frame']
  };
  return chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [RULE_XFRAME, RULE_SECFETCH],
    addRules: [
      // Let sites that forbid framing load in the panel
      {
        id: RULE_XFRAME,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          responseHeaders: [
            { header: 'X-Frame-Options', operation: 'remove' },
            { header: 'Content-Security-Policy', operation: 'remove' }
          ]
        },
        condition
      },
      // Some servers (e.g. Google) return 403 when these headers reveal an iframe
      {
        id: RULE_SECFETCH,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [
            { header: 'Sec-Fetch-Dest', operation: 'set', value: 'document' },
            { header: 'Sec-Fetch-Mode', operation: 'set', value: 'navigate' },
            { header: 'Sec-Fetch-Site', operation: 'set', value: 'none' },
            { header: 'Sec-Fetch-User', operation: 'set', value: '?1' }
          ]
        },
        condition: { ...condition, initiatorDomains: [chrome.runtime.id] }
      }
    ]
  });
}

// ── Init ───────────────────────────────────────────────
(async function init() {
  // Must finish before the first site loads
  await applyEmbeddingRules().catch(console.error);

  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTabId = tabs[0]?.id ?? null;

  const stored = await chrome.storage.local.get({
    [tabUrlKey(currentTabId)]: 'https://welovephuket.com',
    showNotesInBar: true
  });
  _showNotesInBar = stored.showNotesInBar;

  await renderSitesBar();
  switchToSlot('main', stored[tabUrlKey(currentTabId)]);
})();

// ── Slot management ────────────────────────────────────

function createSlot(key, url) {
  const iframe = document.createElement('iframe');
  iframe.className = 'browser-frame';
  iframe.allow = 'fullscreen; autoplay; camera; microphone';

  const slot = { iframe, url: url || 'about:blank', history: [url || 'about:blank'], histIdx: 0 };
  slots.set(key, slot);
  frameShell.appendChild(iframe);

  // Sync URL bar when this slot navigates internally (same-origin only)
  iframe.addEventListener('load', () => {
    if (activeKey !== key) return;
    try {
      const loc = iframe.contentWindow.location.href;
      if (loc && loc !== 'about:blank' && loc !== slot.url) {
        slot.url = loc;
        urlInput.value = loc;
        chrome.storage.local.set({ [tabUrlKey(currentTabId)]: loc });
        updateActiveSite();
      }
    } catch {
      // Cross-origin: location inaccessible, keep last known URL
    }
  });

  iframe.src = url || 'about:blank';
  return slot;
}

function switchToSlot(key, initialUrl) {
  // Hide every slot
  slots.forEach(s => s.iframe.classList.remove('active'));

  // Get or create the target slot
  const slot = slots.get(key) ?? createSlot(key, initialUrl);

  // Reveal it
  slot.iframe.classList.add('active');
  activeKey = key;

  urlInput.value = slot.url !== 'about:blank' ? slot.url : '';
  syncNavButtons();
  updateActiveSite();
  updateSlotIndicators();
}

function activeSlot() { return slots.get(activeKey); }

// ── URL normalization ──────────────────────────────────
function normalizeUrl(raw) {
  const s = raw.trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[\w-]+(\.[\w-]+)+(\/|$)/.test(s)) return 'https://' + s;
  if (/^localhost(:\d+)?(\/|$)/.test(s) || /^\d{1,3}(\.\d{1,3}){3}/.test(s)) return 'http://' + s;
  return 'https://www.google.com/search?q=' + encodeURIComponent(s);
}

// ── Navigate (active slot) ─────────────────────────────
function navigate(url, push = true) {
  if (!url) return;
  const slot = activeSlot();
  if (!slot) return;

  slot.url = url;
  slot.iframe.src = url;
  urlInput.value = url;

  if (push) {
    slot.history = slot.history.slice(0, slot.histIdx + 1);
    slot.history.push(url);
    slot.histIdx = slot.history.length - 1;
  }

  syncNavButtons();
  updateActiveSite();
  chrome.storage.local.set({ [tabUrlKey(currentTabId)]: url });
}

function syncNavButtons() {
  const slot = activeSlot();
  btnBack.disabled    = !slot || slot.histIdx <= 0;
  btnForward.disabled = !slot || slot.histIdx >= slot.history.length - 1;
}

// ── Toolbar: nav buttons ───────────────────────────────
btnBack.addEventListener('click', () => {
  const slot = activeSlot();
  if (!slot || slot.histIdx <= 0) return;
  slot.histIdx--;
  const url = slot.history[slot.histIdx];
  slot.url = url;
  slot.iframe.src = url;
  urlInput.value = url;
  syncNavButtons();
  updateActiveSite();
});

btnForward.addEventListener('click', () => {
  const slot = activeSlot();
  if (!slot || slot.histIdx >= slot.history.length - 1) return;
  slot.histIdx++;
  const url = slot.history[slot.histIdx];
  slot.url = url;
  slot.iframe.src = url;
  urlInput.value = url;
  syncNavButtons();
  updateActiveSite();
});

btnRefresh.addEventListener('click', () => {
  const slot = activeSlot();
  if (slot) slot.iframe.src = slot.iframe.src;
});

// ── Toolbar: URL bar ───────────────────────────────────
urlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const url = normalizeUrl(urlInput.value);
    if (url) navigate(url);
    urlInput.blur();
  }
  if (e.key === 'Escape') {
    const slot = activeSlot();
    urlInput.value = slot?.url ?? '';
    urlInput.blur();
  }
});

urlInput.addEventListener('focus', () => urlInput.select());

// ── Open in new tab ────────────────────────────────────
btnNewTab.addEventListener('click', () => {
  const slot = activeSlot();
  if (slot?.url && slot.url !== 'about:blank') chrome.tabs.create({ url: slot.url });
});

// ── Quick-sites bar ────────────────────────────────────
function hostColor(hostname) {
  let h = 0;
  for (const ch of hostname) h = ((h << 5) - h + ch.charCodeAt(0)) | 0;
  return `hsl(${((Math.abs(h) % 36) * 10)}, 55%, 42%)`;
}

function buildSiteItem(site, idx) {
  const item = document.createElement('div');
  item.className = 'site-item';
  item.dataset.tooltip = site.title;
  item.setAttribute('aria-label', site.title);
  item.dataset.hostname = site.hostname;
  item.dataset.url      = site.url;
  item.dataset.idx      = String(idx);
  if (site.isDefault) item.dataset.default = 'true';

  const img = document.createElement('img');
  img.className = 'site-favicon';
  img.src = faviconUrl(site.hostname);
  img.alt = '';
  img.draggable = false;

  const letter = document.createElement('span');
  letter.className = 'site-letter';
  letter.textContent = (site.hostname[0] || '?').toUpperCase();
  letter.style.background = hostColor(site.hostname);
  letter.style.display = 'none';
  attachFaviconFallback(img, site.hostname, letter);

  // Green running dot
  const dot = document.createElement('span');
  dot.className = 'slot-dot';
  dot.setAttribute('aria-hidden', 'true');

  // Amber force-close (available for all sites including default)
  const closeBtn = document.createElement('button');
  closeBtn.className = 'site-close-btn';
  closeBtn.innerHTML = '&times;';
  closeBtn.dataset.tooltip = 'Force close tab';
  closeBtn.setAttribute('aria-label', `Force close ${site.title}`);
  closeBtn.addEventListener('click', (e) => { e.stopPropagation(); forceCloseSlot(site.hostname); });

  item.append(img, letter, dot, closeBtn);

  item.addEventListener('click', () => {
    switchToSlot(site.hostname, site.url);
  });

  // Right-click: context menu (default sites can't be removed)
  item.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    openCtxMenu(e.clientX, e.clientY, site.hostname, idx, site.url, !!site.isDefault);
  });

  return item;
}

function makeSeparatorEl() {
  const el = document.createElement('div');
  el.className = 'sites-separator';
  return el;
}

async function renderSitesBar() {
  const { quickSites = [] } = await chrome.storage.local.get({ quickSites: [] });

  // Clear all children except the empty hint
  [...sitesList.children].forEach(el => { if (el !== sitesEmpty) el.remove(); });

  DEFAULT_SITES.forEach(site => sitesList.appendChild(buildSiteItem(site, -1)));
  // Re-attach the same button element so the listeners from notes.js survive
  if (_showNotesInBar) sitesList.appendChild(btnNotes);
  sitesList.appendChild(makeSeparatorEl());

  const userSites = quickSites.filter(s => s.type !== 'separator');
  sitesEmpty.style.display = userSites.length === 0 ? '' : 'none';

  quickSites.forEach((site, idx) => {
    if (site.type === 'separator') {
      sitesList.appendChild(makeSeparatorEl());
    } else {
      sitesList.appendChild(buildSiteItem(site, idx));
    }
  });

  updateActiveSite();
  updateSlotIndicators();
}

/** Mark which site icons have a live iframe slot */
function updateSlotIndicators() {
  sitesList.querySelectorAll('.site-item').forEach(item => {
    item.classList.toggle('slot-running', slots.has(item.dataset.hostname));
  });
}

function updateActiveSite() {
  const slot = activeSlot();
  let currentHostname = '';
  try { currentHostname = new URL(slot?.url ?? '').hostname; } catch {}
  sitesList.querySelectorAll('.site-item').forEach(item => {
    item.classList.toggle('active', item.dataset.hostname === currentHostname);
  });
}

/** Destroy the iframe for a slot but keep its icon in the bar */
function forceCloseSlot(hostname) {
  const slot = slots.get(hostname);
  if (!slot) return;
  slot.iframe.remove();
  slots.delete(hostname);
  if (activeKey === hostname) switchToSlot('main', 'https://welovephuket.com');
  updateSlotIndicators();
}

/** Permanently remove site from bar and destroy its slot */
async function removeSite(idx, hostname) {
  if (idx < 0) return;
  const { quickSites = [] } = await chrome.storage.local.get({ quickSites: [] });
  quickSites.splice(idx, 1);
  await chrome.storage.local.set({ quickSites });
  const slot = slots.get(hostname);
  if (slot) { slot.iframe.remove(); slots.delete(hostname); }
  if (activeKey === hostname) switchToSlot('main', 'https://welovephuket.com');
  renderSitesBar();
}

// ── Manage panel ───────────────────────────────────────

// Drag-and-drop state — managed by container-level delegation
let _dragSrcIdx       = null;
let _dragOverEl       = null;
let _showNotesInBar   = true;

function _clearDragOver() {
  if (_dragOverEl) {
    _dragOverEl.classList.remove('drag-above', 'drag-below');
    _dragOverEl = null;
  }
}

// Container-level drag delegation (attached once, survives re-renders)
manageList.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (_dragSrcIdx === null) return;
  const row = e.target.closest('[data-drag-idx]');
  if (!row) return;
  if (_dragOverEl !== row) { _clearDragOver(); _dragOverEl = row; }
  const { top, height } = row.getBoundingClientRect();
  const above = e.clientY < top + height / 2;
  row.classList.toggle('drag-above', above);
  row.classList.toggle('drag-below', !above);
});

manageList.addEventListener('dragleave', (e) => {
  // Only clear when pointer truly leaves the list, not just crosses into a child
  if (!manageList.contains(e.relatedTarget)) _clearDragOver();
});

manageList.addEventListener('drop', async (e) => {
  e.preventDefault();
  const row = e.target.closest('[data-drag-idx]');
  _clearDragOver();
  if (!row || _dragSrcIdx === null) return;

  // Capture before any await — dragend fires between awaits and resets _dragSrcIdx
  const srcIdx    = _dragSrcIdx;
  _dragSrcIdx     = null;
  const targetIdx = +row.dataset.dragIdx;
  if (targetIdx === srcIdx) return;

  const { top, height } = row.getBoundingClientRect();
  const above = e.clientY < top + height / 2;
  let insertAt = above ? targetIdx : targetIdx + 1;

  const { quickSites = [] } = await chrome.storage.local.get({ quickSites: [] });
  const [moved] = quickSites.splice(srcIdx, 1);
  if (srcIdx < insertAt) insertAt--;
  quickSites.splice(insertAt, 0, moved);
  await chrome.storage.local.set({ quickSites });
  renderSitesBar();
  renderManagePanel();
});

// Attach drag only to the row, activated exclusively via the handle
function _attachDrag(el, arrayIdx) {
  el.dataset.dragIdx = String(arrayIdx);
  el.addEventListener('dragstart', (e) => {
    _dragSrcIdx = arrayIdx;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', ''); // required for Firefox
    requestAnimationFrame(() => el.classList.add('dragging'));
  });
  el.addEventListener('dragend', () => {
    el.draggable = false;
    el.classList.remove('dragging');
    _clearDragOver();
    _dragSrcIdx = null;
  });
}

function _makeDragHandle(row) {
  const h = document.createElement('span');
  h.className = 'manage-drag-handle';
  h.innerHTML = '<svg viewBox="0 0 24 24"><path d="M11 18c0 1.1-.9 2-2 2s-2-.9-2-2 .9-2 2-2 2 .9 2 2zm-2-8c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0-6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm6 4c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/></svg>';
  // Drag starts only when the user grabs the handle, not when clicking buttons
  h.addEventListener('pointerdown', () => { row.draggable = true; });
  return h;
}

function openManagePanel() {
  renderManagePanel();
  managePanel.hidden = false;
  btnSettings.classList.add('active');
}

function closeManagePanel() {
  managePanel.hidden = true;
  btnSettings.classList.remove('active');
}

async function renderManagePanel() {
  const { quickSites = [] } = await chrome.storage.local.get({ quickSites: [] });
  manageList.innerHTML = '';

  // Default sites — static section header, rows always visible
  const sectionHeader = document.createElement('div');
  sectionHeader.className = 'manage-section-header';
  const sectionLabel = document.createElement('span');
  sectionLabel.className = 'manage-section-label';
  sectionLabel.textContent = 'Default Sites';
  sectionHeader.appendChild(sectionLabel);
  manageList.appendChild(sectionHeader);

  DEFAULT_SITES.forEach(site => manageList.appendChild(buildManageRow(site, -1)));
  manageList.appendChild(buildManageNotesRow());

  // Visual divider (not interactive)
  const divider = document.createElement('div');
  divider.className = 'manage-separator';
  manageList.appendChild(divider);

  // User items — both sites and separators are draggable
  quickSites.forEach((site, idx) => {
    if (site.type === 'separator') {
      manageList.appendChild(buildManageSepRow(idx));
    } else {
      manageList.appendChild(buildManageRow({ ...site, idx }, idx));
    }
  });
}

function buildManageSepRow(arrayIdx) {
  const row = document.createElement('div');
  row.className = 'manage-item manage-sep-item';

  const label = document.createElement('span');
  label.className = 'manage-sep-label';
  label.textContent = 'Separator';

  const removeBtn = document.createElement('button');
  removeBtn.className = 'manage-sep-remove';
  removeBtn.title = 'Remove separator';
  removeBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>';
  removeBtn.addEventListener('click', async () => {
    const { quickSites = [] } = await chrome.storage.local.get({ quickSites: [] });
    quickSites.splice(arrayIdx, 1);
    await chrome.storage.local.set({ quickSites });
    renderSitesBar();
    renderManagePanel();
  });

  row.append(_makeDragHandle(row), label, removeBtn);
  _attachDrag(row, arrayIdx);
  return row;
}

// Eye button that shows or hides a built-in item in the sites bar
function _makeVisibilityBtn(visible, onToggle) {
  const EYE_ON  = '<path d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"/>';
  const EYE_OFF = '<path d="M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2 4.27l2.28 2.28.46.46C3.08 8.3 1.78 10.02 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78l3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z"/>';
  const btn = document.createElement('button');
  btn.className = `manage-section-vis-btn${visible ? '' : ' hidden'}`;
  btn.title = visible ? 'Hide from sidebar' : 'Show in sidebar';
  btn.innerHTML = `<svg viewBox="0 0 24 24">${visible ? EYE_ON : EYE_OFF}</svg>`;
  btn.addEventListener('click', async () => {
    await onToggle();
    renderSitesBar();
    renderManagePanel();
  });
  return btn;
}

function _makeLock() {
  const lock = document.createElement('span');
  lock.className = 'manage-item-lock';
  lock.title = 'Built in — cannot be removed';
  lock.innerHTML = '<svg viewBox="0 0 24 24"><path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z"/></svg>';
  return lock;
}

function buildManageNotesRow() {
  const row = document.createElement('div');
  row.className = 'manage-item';

  const icon = btnNotes.querySelector('svg').cloneNode(true);
  icon.classList.add('manage-item-notes-icon');

  const title = document.createElement('span');
  title.className = 'manage-item-title';
  title.textContent = 'Notes';

  const visBtn = _makeVisibilityBtn(_showNotesInBar, () => {
    _showNotesInBar = !_showNotesInBar;
    return chrome.storage.local.set({ showNotesInBar: _showNotesInBar });
  });
  row.append(icon, title, visBtn, _makeLock());
  return row;
}

function buildManageRow(site, arrayIdx) {
  const row = document.createElement('div');
  row.className = 'manage-item';

  const img = document.createElement('img');
  img.className = 'manage-item-favicon';
  img.src = faviconUrl(site.hostname);
  img.alt = '';
  img.draggable = false;

  const letter = document.createElement('span');
  letter.className = 'manage-item-letter';
  letter.textContent = (site.hostname[0] || '?').toUpperCase();
  letter.style.background = hostColor(site.hostname);
  attachFaviconFallback(img, site.hostname, letter);

  const title = document.createElement('span');
  title.className = 'manage-item-title';
  title.textContent = site.title;

  if (site.isDefault) {
    row.append(img, letter, title, _makeLock());
  } else {
    const editBtn = document.createElement('button');
    editBtn.className = 'manage-item-edit';
    editBtn.title = 'Edit title and URL';
    editBtn.setAttribute('aria-label', `Edit ${site.title}`);
    editBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>';
    editBtn.addEventListener('click', () => enterEditMode(row, site));

    const removeBtn = document.createElement('button');
    removeBtn.className = 'manage-item-remove';
    removeBtn.title = 'Remove from Sidebar';
    removeBtn.setAttribute('aria-label', `Remove ${site.title}`);
    removeBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>';
    removeBtn.addEventListener('click', async () => {
      await removeSite(site.idx, site.hostname);
      renderManagePanel();
    });

    row.append(_makeDragHandle(row), img, letter, title, editBtn, removeBtn);
    _attachDrag(row, arrayIdx);
  }

  return row;
}

function enterEditMode(row, site) {
  row.innerHTML = '';
  row.classList.add('manage-item--editing');

  const makeInput = (label, value) => {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'manage-edit-input';
    input.placeholder = label;
    input.setAttribute('aria-label', label);
    input.value = value;
    return input;
  };
  const titleInput = makeInput('Title', site.title);
  const urlField   = makeInput('URL', site.url);

  const fields = document.createElement('div');
  fields.className = 'manage-edit-fields';
  fields.append(titleInput, urlField);

  const saveBtn = document.createElement('button');
  saveBtn.className = 'manage-edit-save';
  saveBtn.title = 'Save';
  saveBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>';

  const cancelBtn = document.createElement('button');
  cancelBtn.className = 'manage-edit-cancel';
  cancelBtn.title = 'Cancel';
  cancelBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>';

  const doSave = () => saveEditedSite(site.idx, titleInput.value.trim(), urlField.value.trim());
  const doCancel = () => renderManagePanel();

  saveBtn.addEventListener('click', doSave);
  cancelBtn.addEventListener('click', doCancel);
  fields.addEventListener('keydown', (e) => {
    if (e.isComposing) return; // Enter is confirming IME text, not saving
    if (e.key === 'Enter')  { e.preventDefault(); doSave(); }
    if (e.key === 'Escape') { e.preventDefault(); doCancel(); }
  });

  row.append(fields, saveBtn, cancelBtn);
  titleInput.focus();
  titleInput.select();
}

async function saveEditedSite(idx, title, rawUrl) {
  if (!rawUrl) return;
  const normalized = normalizeUrl(rawUrl);
  if (!normalized) return;
  let hostname;
  try {
    const parsed = new URL(normalized);
    if (!['http:', 'https:'].includes(parsed.protocol)) return;
    hostname = parsed.hostname;
  } catch { return; }

  const { quickSites = [] } = await chrome.storage.local.get({ quickSites: [] });
  const site = quickSites[idx];
  if (!site || site.type === 'separator') return;

  site.title    = title || hostname;
  site.url      = normalized;
  site.hostname = hostname;
  site.favicon  = faviconUrl(hostname);

  await chrome.storage.local.set({ quickSites });
  renderSitesBar();
  renderManagePanel();
}

async function resetToDefaultSites() {
  await chrome.storage.local.set({ quickSites: RESET_QUICK_SITES });
  // Destroy all slots except main
  slots.forEach((slot, key) => {
    if (key !== 'main') { slot.iframe.remove(); slots.delete(key); }
  });
  if (activeKey !== 'main') switchToSlot('main', 'https://welovephuket.com');
  renderSitesBar();
  renderManagePanel();
}

btnSettings.addEventListener('click', () => {
  if (managePanel.hidden) openManagePanel();
  else closeManagePanel();
});

btnManageClose.addEventListener('click', closeManagePanel);
btnResetSites.addEventListener('click', resetToDefaultSites);
btnAddSeparator.addEventListener('click', async () => {
  const { quickSites = [] } = await chrome.storage.local.get({ quickSites: [] });
  quickSites.push({ type: 'separator' });
  await chrome.storage.local.set({ quickSites });
  renderSitesBar();
  renderManagePanel();
});

// ── Sites bar hover label ──────────────────────────────
// One shared element, positioned from JS because the scrolling list clips
// anything drawn outside it. Any [data-tooltip] in the bar gets a label.
const sitesBar    = document.getElementById('sites-bar');
const siteTooltip = document.getElementById('site-tooltip');

function hideTooltip() { siteTooltip.hidden = true; }

sitesBar.addEventListener('mouseover', (e) => {
  const target = e.target.closest('[data-tooltip]');
  if (!target) { hideTooltip(); return; }
  const { top, height } = target.getBoundingClientRect();
  siteTooltip.textContent = target.dataset.tooltip;
  siteTooltip.style.top   = `${top + height / 2}px`;
  siteTooltip.style.right = `${window.innerWidth - sitesBar.getBoundingClientRect().left + 6}px`;
  siteTooltip.hidden = false;
});
sitesBar.addEventListener('mouseleave', hideTooltip);
sitesBar.addEventListener('pointerdown', hideTooltip);
sitesList.addEventListener('scroll', hideTooltip);

// ── Context menu ───────────────────────────────────────
const ctxMenu     = document.getElementById('site-ctx-menu');
const ctxNewTab   = document.getElementById('ctx-new-tab');
const ctxRemove   = document.getElementById('ctx-remove');
const ctxSep      = ctxMenu.querySelector('.ctx-sep');
let ctxTarget     = null; // { hostname, idx, url, isDefault }

function openCtxMenu(x, y, hostname, idx, url, isDefault = false) {
  ctxTarget = { hostname, idx, url, isDefault };
  // Default sites cannot be removed — hide those menu items
  ctxSep.style.display    = isDefault ? 'none' : '';
  ctxRemove.style.display = isDefault ? 'none' : '';
  ctxMenu.style.display = 'block';
  ctxMenu.style.left = x + 'px';
  ctxMenu.style.top  = y + 'px';
  // Clamp so the menu doesn't overflow the panel
  requestAnimationFrame(() => {
    const r = ctxMenu.getBoundingClientRect();
    if (r.right  > window.innerWidth)  ctxMenu.style.left = (x - r.width)  + 'px';
    if (r.bottom > window.innerHeight) ctxMenu.style.top  = (y - r.height) + 'px';
  });
}

function closeCtxMenu() {
  ctxMenu.style.display = 'none';
  ctxTarget = null;
}

ctxNewTab.addEventListener('click', () => {
  if (ctxTarget) chrome.tabs.create({ url: ctxTarget.url });
  closeCtxMenu();
});

ctxRemove.addEventListener('click', () => {
  if (ctxTarget) removeSite(ctxTarget.idx, ctxTarget.hostname);
  closeCtxMenu();
});

// Close context menu on any click outside it
document.addEventListener('click',       (e) => { if (!ctxMenu.contains(e.target)) closeCtxMenu(); });
document.addEventListener('contextmenu', (e) => {
  // The right-click that opens the menu also bubbles up to here
  if (!ctxMenu.contains(e.target) && !e.target.closest('.site-item')) closeCtxMenu();
});

async function addCurrentSite() {
  const slot = activeSlot();
  const url = slot?.url;
  if (!url || url === 'about:blank') return;

  let hostname;
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) return;
    hostname = parsed.hostname;
  } catch { return; }

  let title = hostname;
  try { title = slot.iframe.contentWindow.document.title || hostname; } catch {}

  const favicon = faviconUrl(hostname);
  const { quickSites = [] } = await chrome.storage.local.get({ quickSites: [] });
  if (DEFAULT_SITES.some(s => s.hostname === hostname)) return;
  if (quickSites.some(s => s.hostname === hostname)) return;

  quickSites.push({ url, hostname, title, favicon });
  await chrome.storage.local.set({ quickSites });
  renderSitesBar();
}

btnAddSite.addEventListener('click', addCurrentSite);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.quickSites) {
    renderSitesBar();
    if (!managePanel.hidden) renderManagePanel();
  }
});
