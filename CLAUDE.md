# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

A Manifest V3 Chrome/Edge (114+) side panel extension that loads arbitrary websites in iframes, with a bar of pinned sites. Plain JavaScript, HTML and CSS: no dependencies, build step, linter or test suite.

## Commands

- **Run**: open `chrome://extensions` (or `edge://extensions`), enable Developer mode, click **Load unpacked** and select the repo root.
- **Apply changes**: click ↻ on the extension card, then reopen the side panel.
- **Syntax check**: `node --check sidepanel/sidepanel.js` (or `background.js`).
- **Regenerate icons**: `python3 generate_icons.py` from the repo root (stdlib only; overwrites `icons/*.png`).

## Auto-commit hook

`.claude/settings.json` has a PostToolUse hook that runs `git add -A` and commits as `auto: <files>` after every Edit or Write. Each edit therefore becomes its own commit on the current branch and sweeps in any other uncommitted or untracked files. Changes made through Bash don't trigger it, but the next Edit/Write will include them.

## Architecture

`background.js` (service worker) and `sidepanel/sidepanel.js` (all UI logic except notes) never message each other. They communicate only through `chrome.storage.local`: the worker's "Add to Sidebar" context menu writes `quickSites`, and the panel re-renders from `storage.onChanged`.

### Storage keys

- `quickSites`: ordered array mixing sites `{ url, hostname, title, favicon }` and `{ type: 'separator' }`. Array indices identify items for removal, editing and drag-and-drop, so don't filter out separators before computing an index.
- `showDefaultInBar`, `showNotesInBar`: whether the default site and the notes button appear in the bar.
- `tabUrl_<tabId>`: last sidebar URL for a tab; the worker removes it when the tab closes.
- `note_<id>`: one note, `{ id, text, updatedAt, writer }`. `writer` identifies the panel that saved it, so a panel can ignore `storage.onChanged` events from its own writes.

### Notes editor

`sidepanel/notes.js` is a classic script loaded after `sidepanel.js` and uses its globals (`btnNotes`, toolbar elements, `sitesList`, `closeManagePanel`). The notes panel sits inside `#frame-shell`, so it covers the iframes but not the sites bar; Manage Sites covers both. Opening one closes the other, and clicking a site icon or using the navigation controls closes notes. `renderSitesBar()` re-attaches the existing `#btn-notes` element instead of rebuilding it, which keeps its listeners.

### Frame pool

`slots` in `sidepanel.js` maps a key to `{ iframe, url, history, histIdx }`. The key is a pinned site's `hostname`, or `'main'` for the initial slot and the fallback after a slot is closed.

- Inactive iframes are hidden with `visibility: hidden`, not `display: none`, and stay in the DOM so audio and video keep playing. Preserve this when changing the CSS or slot switching.
- `switchToSlot(key, initialUrl)` uses `initialUrl` only when creating the slot; an existing slot keeps its current page. `navigate()` changes the active slot's URL.
- Back/Forward use the slot's own `history` array. Link clicks inside cross-origin frames can't be observed, so they don't update the URL bar or history.
- Hostname is the identity for slots, duplicate checks and active-icon highlighting, so two pinned sites can't share one.

### Header rewriting

`background.js` registers dynamic `declarativeNetRequest` rules in `onInstalled`, so rule changes need an extension reload.

- The rule that removes `X-Frame-Options` and `Content-Security-Policy` has no initiator condition: it applies to all main-frame and sub-frame loads in the browser, not just the sidebar.
- The rule that overrides `Sec-Fetch-*` request headers is limited to requests initiated by the extension.

### Duplicated values to keep in sync

- The default site (`welovephuket.com`) is in `DEFAULT_SITES`, in hardcoded fallback URLs throughout `sidepanel.js`, and in `PROTECTED` in `background.js`.
- The favicon URL template is in `faviconUrl()` in `sidepanel.js` and inline in `background.js`.

### Drag-and-drop

In the Manage Sites drop handler, read `_dragSrcIdx` before any `await`: `dragend` resets it in between, which previously caused the wrong item to move.

## README discrepancies

- The README says switching browser tabs restores that tab's URL. The panel only reads the active tab ID once, in `init()`, and has no `tabs.onActivated` listener.
- The README changelog is at v1.2.0, but `manifest.json` still says `1.0.0`.
- The README describes the reset preset as 14 sites including X. `RESET_QUICK_SITES` has 11 sites and 3 separators, with Google Translate and no X.
