'use strict';

// Shared by the side panel and background.js (which loads it with importScripts)

function faviconUrl(hostname) {
  return `https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=https://${hostname}&size=128`;
}

// Pinned on first install, and restored by "Reset to default sites"
const PRESET_SITES = [
  ['https://web.whatsapp.com',     'WhatsApp'],
  ['https://www.messenger.com',    'Messenger'],
  null, // separator
  ['https://youtube.com',          'YouTube'],
  ['https://music.youtube.com',    'YouTube Music'],
  null,
  ['https://facebook.com',         'Facebook'],
  ['https://www.instagram.com',    'Instagram'],
  ['https://www.tiktok.com',       'TikTok'],
  ['https://www.linkedin.com',     'LinkedIn'],
  null,
  ['https://translate.google.com', 'Google Translate'],
  ['https://www.reddit.com',       'Reddit']
].map(site => {
  if (!site) return { type: 'separator' };
  const [url, title] = site;
  const { hostname } = new URL(url);
  return { url, hostname, title, favicon: faviconUrl(hostname) };
});
