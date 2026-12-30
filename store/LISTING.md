# Store listing

Text to paste into the Chrome Web Store and Microsoft Edge dashboards.

## Name

Jane Maverick's Sidebar

## Short description

Comes from `manifest.json`:

> Browse any website in a side panel, with pinned sites that keep playing in the background and built-in notes.

## Description

```
Keep a website or your notes open beside the page you're on.

Jane Maverick's Sidebar opens websites in your browser's side panel. Pin the ones you use most and switch between them with one click, without losing your place.

WEBSITES
• Open any address, or type words to search Google
• Pin sites to the icon bar, or right-click a page and choose "Add to Sidebar"
• Switch sites without reloading them, so music and video keep playing
• Rename, reorder and group your pinned sites

NOTES
• Write plain text or rich text with headings, lists, checklists, links and tables
• Notes save as you type
• Download a note as a .txt or .md file

PRIVACY
• Notes and pinned sites are stored on your computer, not on our servers
• No account needed
• To show site icons, the domain names of your pinned sites are sent to Google's icon service

GOOD TO KNOW
• Some websites may not work fully inside a side panel
• So that sites can load in the panel, the extension removes some of their security headers there. Pages in your normal tabs are not changed.
• The sidebar opens on We Love Phuket, a Phuket travel guide run by the developer. Its links open in normal tabs.

This extension is not affiliated with or endorsed by the websites shown in the screenshots.
```

The home page has no Google Ads or affiliate links. Keep it that way: Chrome doesn't allow AdSense in extensions and restricts [affiliate links](https://developer.chrome.com/docs/webstore/program-policies/affiliate-ads).

## Category and language

- Chrome: Tools. Edge: Productivity.
- Language: English

## Edge search terms

side panel, sidebar browser, pinned sites, web panel, notes, markdown notes

## Images (`store/images`)

| Image | Use |
|---|---|
| `1-home.png` to `4-manage-sites.png` | Screenshots, 1280 × 800, both stores |
| `promo-440x280.png` | Small promo tile, both stores |
| `store-icon-128.png` | Chrome store icon, 128 × 128 with a transparent border |
| `edge-logo-300.png` | Edge logo, 300 × 300 |

To remake the screenshots, run `node store/screenshots.mjs <unzipped store package>`. For the icons, edit `store/icon.svg` (and `icon-small.svg` for 16px) and run `node store/icons.mjs`.

# Privacy tab

## Single purpose

> Lets people keep websites and personal notes open in the browser's side panel while they browse.

## Permission reasons

**sidePanel**

> The extension's whole interface is shown in the browser's side panel.

**storage**

> Saves the user's pinned sites, notes, display settings and the last address opened in the sidebar for each tab. This is stored locally with chrome.storage.local and is not sent to the developer.

**contextMenus**

> Adds one item, "Add to Sidebar", to the page right-click menu. It pins the current page to the sidebar when the user clicks it.

**declarativeNetRequestWithHostAccess**

> Many websites send X-Frame-Options or Content-Security-Policy headers that stop them loading in the side panel. The extension removes these two response headers, and sets the Sec-Fetch request headers on pages it opens, so that the site the user chose can be displayed. The rules are session rules limited to sub-frame requests outside browser tabs (tabIds: [TAB_ID_NONE]), so pages in normal tabs keep all their security headers. No requests are blocked, redirected or logged.

**Host permission (all URLs)**

> The user can open any website in the side panel, so the sites can't be listed in advance. Access is needed to apply the header rules above to the site the user opens, and to read the address and title of a page when the user clicks "Add to Sidebar". The extension has no content scripts and doesn't read page content.

## Remote code

**No.** All code is included in the package. Websites opened in the side panel run in cross-origin frames and can't use extension APIs.

## Data usage

The form asks what the extension collects, and the labels may differ slightly between stores.

- Tick **Web history**. The extension saves the addresses of pinned and recently opened sites, and sends the domain names of pinned sites to Google to get their icons. Ticking this is the cautious choice.
- Leave the others unticked. Notes stay on the user's computer.
- Tick all the certifications about not selling data, unrelated use, and credit decisions. The extension meets them.

## Privacy policy link

`https://welovephuket.com/privacy`. The extension's section is live; `store/privacy-section.html` is a copy.

# Before submitting

- [x] Privacy section is live on the website (checked 2026-12-30)
- [x] Links on the ad-free page open in normal tabs (`<base target="_blank">`)
- [x] No affiliate links or Google Ads on the ad-free page
- [ ] Manual checks in `RELEASE.md` are done
