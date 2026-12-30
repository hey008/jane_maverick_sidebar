'use strict';

importScripts('sidepanel/default-sites.js'); // faviconUrl, PRESET_SITES

// ── Toolbar button opens the side panel ───────────────
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch(console.error);

// ── On install / update ────────────────────────────────
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  // Versions before 1.3.0 stored header rules here that applied to every tab.
  // The side panel now registers its own and repeats this cleanup
  // (see applyEmbeddingRules in sidepanel.js).
  chrome.declarativeNetRequest
    .updateDynamicRules({ removeRuleIds: [1, 3] })
    .catch(console.error);

  // Context menu: "Add to Sidebar" when right-clicking any page
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'add-to-sidebar',
      title: 'Add to Sidebar',
      contexts: ['page']
    });
  });

  // New installs start with the default sites; updates keep the user's own list
  if (reason === 'install') {
    const { quickSites } = await chrome.storage.local.get('quickSites');
    if (!quickSites) await chrome.storage.local.set({ quickSites: PRESET_SITES });
  }
});

// ── Clean up per-tab URL key when a tab is closed ──────
chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.local.remove(`tabUrl_${tabId}`);
});

// ── Context menu click → save site to quick-sites list ─
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'add-to-sidebar' || !tab?.url) return;

  let hostname;
  try {
    const parsed = new URL(tab.url);
    // Skip internal browser pages
    if (!['http:', 'https:'].includes(parsed.protocol)) return;
    hostname = parsed.hostname;
  } catch { return; }

  const title   = tab.title || hostname;
  const favicon = faviconUrl(hostname);

  const PROTECTED = ['welovephuket.com'];
  const { quickSites = [] } = await chrome.storage.local.get({ quickSites: [] });
  if (PROTECTED.includes(hostname)) return;
  if (quickSites.some(s => s.hostname === hostname)) return; // already pinned

  quickSites.push({ url: tab.url, hostname, title, favicon });
  chrome.storage.local.set({ quickSites });
});

