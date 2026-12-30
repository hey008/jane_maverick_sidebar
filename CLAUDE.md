# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

A Manifest V3 Chrome/Edge (114+) side panel extension that loads arbitrary websites in iframes, with a bar of pinned sites. Plain JavaScript, HTML and CSS: no dependencies, build step or linter.

## Commands

- **Test**: `node tests/run.mjs [extension-dir]` drives the real extension in Chromium (about 15 seconds). It finds Playwright's Chromium or uses `CHROME_BIN`; Google Chrome itself won't work because it ignores `--load-extension`. Tests run offline on purpose: the default site carries ads that automated runs must not load.
- **Release**: `scripts/release.sh` (`--dry-run` pushes nothing). See `RELEASE.md`. It pushes `main` and `release`, so run it only when asked.
- **Store images**: `node store/screenshots.mjs <unzipped store package>`. When permissions, stored data or outside requests change, update `store/LISTING.md` and `store/privacy-section.html` to match; stores check them against the code.
- **Run**: open `chrome://extensions` (or `edge://extensions`), enable Developer mode, click **Load unpacked** and select the repo root.
- **Apply changes**: click ↻ on the extension card, then reopen the side panel.
- **Syntax check**: `node --check <file>`.
- **Regenerate icons**: edit `store/icon.svg` (`store/icon-small.svg` for 16px), then run `node store/icons.mjs`. It overwrites `icons/*.png` and the store icons.

## Auto-commit hook

`.claude/settings.json` has a PostToolUse hook that runs `git add -A` and commits as `auto: <files>` after every Edit or Write. Each edit therefore becomes its own commit on the current branch and sweeps in any other uncommitted or untracked files. Changes made through Bash don't trigger it, but the next Edit/Write will include them.

## Architecture

`background.js` (service worker) and `sidepanel/sidepanel.js` (all UI logic except notes) never message each other. They communicate only through `chrome.storage.local`: the worker's "Add to Sidebar" context menu writes `quickSites`, and the panel re-renders from `storage.onChanged`.

Panel scripts are classic scripts sharing one global scope, so their order in `sidepanel.html` matters: `config.js`, `default-sites.js`, `sidepanel.js`, `markdown.js`, `richtext.js`, `notes.js`, `notes-style.js`. `background.js` also loads `default-sites.js`, so that file can't use the DOM.

`scripts/release.sh` packages only `manifest.json`, `background.js`, `sidepanel/` and `icons/`. Add any new top-level runtime file to its `git archive` line.

### Storage keys

- `quickSites`: ordered array mixing sites `{ url, hostname, title, favicon }` and `{ type: 'separator' }`. Array indices identify items for removal, editing and drag-and-drop, so don't filter out separators before computing an index. `background.js` fills it with `PRESET_SITES` (`sidepanel/default-sites.js`) on first install only, never on update.
- `showNotesInBar`: whether the notes button appears in the bar. The default site is always shown.
- `notesStyle`: `{ effect, text, background }` for notes; a null colour follows the theme. `notes-style.js` applies it by overriding the theme variables (`--text`, `--bg`) on the note editors, so style note content with those variables, not fixed colours. Its settings element is static HTML that `renderManagePanel()` re-attaches.
- `tabUrl_<tabId>`: last sidebar URL for a tab; the worker removes it when the tab closes.
- `note_<id>`: one note, `{ id, text, format, updatedAt, writer }`. `format` is `'text'` or `'markdown'`; older notes lack it and count as text. `writer` identifies the panel that saved it, so a panel can ignore `storage.onChanged` events from its own writes.

### Notes editor

Rich text notes are stored as Markdown (`format: 'markdown'`) and converted on load and on every edit:

- `sidepanel/markdown.js`: `renderMarkdown(text)` builds DOM and `toMarkdown(element)` reverses it. A change to one usually needs a matching change in the other, or notes lose content when saved. Never assign note text or pasted HTML to `innerHTML`; this runs in the privileged extension page.
- `sidepanel/richtext.js`: `createRichEditor()`, a `contenteditable` driven by `execCommand`. Checklist state is `data-task="todo|done"` on the `<li>`, and its checkbox is a CSS pseudo-element.
- Opening a note must not rewrite it: `toMarkdown` runs only after an edit.

`sidepanel/notes.js` is a classic script loaded after `sidepanel.js` and uses its globals (`btnNotes`, toolbar elements, `sitesList`, `closeManagePanel`). The notes panel sits inside `#frame-shell`, so it covers the iframes but not the sites bar; Manage Sites covers both. Opening one closes the other, and clicking a site icon or using the navigation controls closes notes. `renderSitesBar()` re-attaches the existing `#btn-notes` element instead of rebuilding it, which keeps its listeners.

### Frame pool

`slots` in `sidepanel.js` maps a key to `{ iframe, url, history, histIdx }`. The key is a pinned site's `hostname`, or `'main'` for the initial slot and the fallback after a slot is closed.

- Inactive iframes are hidden with `visibility: hidden`, not `display: none`, and stay in the DOM so audio and video keep playing. Preserve this when changing the CSS or slot switching.
- `switchToSlot(key, initialUrl)` uses `initialUrl` only when creating the slot; an existing slot keeps its current page. `navigate()` changes the active slot's URL.
- Back/Forward use the slot's own `history` array. Link clicks inside cross-origin frames can't be observed, so they don't update the URL bar or history.
- Hostname is the identity for slots, duplicate checks and active-icon highlighting, so two pinned sites can't share one.

### Header rewriting

Permissions are deliberately minimal: `declarativeNetRequestWithHostAccess` plus `<all_urls>` covers these rules and reading tab URLs, so don't add `tabs` or `declarativeNetRequest` back.

`applyEmbeddingRules()` in `sidepanel.js` registers `declarativeNetRequest` session rules before the first iframe loads. They remove `X-Frame-Options`/`Content-Security-Policy` and override `Sec-Fetch-*`.

- `tabIds: [TAB_ID_NONE]` limits them to requests outside browser tabs. Keep it: without it, every website the user visits loses these protections. Only session rules support `tabIds`.
- Don't use `initiatorDomains` to scope the header-removal rule. Links clicked inside a framed site are initiated by that site, so they would be blocked.
- Versions before 1.3.0 left browser-wide dynamic rules (IDs 1 and 3). Both `background.js` and `applyEmbeddingRules()` delete them, because `onInstalled` cleanup alone didn't remove them in an upgrade test.

### Home page: development and store versions

`HOME_URL` comes from `sidepanel/config.js`. `scripts/release.sh` overwrites that file in the store package with the ad-free page (`STORE_HOME`), because AdSense isn't allowed inside a published extension. Use `HOME_URL` rather than writing the address in code, and don't add other development/store differences without updating the tests (`EXPECTED_HOME`).

The ad-free page lives in the website's own project, not here. It must have no AdSense code or affiliate links, and needs `<base target="_blank">` so its links leave the sidebar. The release script checks for AdSense code (stops) and the base tag (warns), but not for affiliate links.

### Duplicated values to keep in sync

- The default site's hostname (`welovephuket.com`) is in `DEFAULT_SITES` and in `PROTECTED` in `background.js`.

### Drag-and-drop

In the Manage Sites drop handler, read `_dragSrcIdx` before any `await`: `dragend` resets it in between, which previously caused the wrong item to move.

## README discrepancies

- The README says switching browser tabs restores that tab's URL. The panel only reads the active tab ID once, in `init()`, and has no `tabs.onActivated` listener.
