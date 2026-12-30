# Release procedure

There are two versions of the home page:

| Version | Opens | Set in |
|---|---|---|
| Development (**Load unpacked** from this folder) | `https://welovephuket.com` | `sidepanel/config.js` |
| Store (the zip) | `https://welovephuket.com/ads_free/` | `STORE_HOME` in `scripts/release.sh` |

Always upload the zip from the script. Never zip this folder by hand, or the store gets the development version.

## 1. Prepare

1. Raise `version` in `manifest.json`. Stores reject a version they already have.
2. Add a matching `### vX.Y.Z — date` entry to the changelog in `README.md`.
3. Commit both to `main`.

## 2. Release

```bash
scripts/release.sh
```

The script stops at the first problem. In order, it:

1. Checks that `main` is committed and up to date, and that the version is new
2. Checks that the store home page, `https://welovephuket.com/ads_free/`, is up and has no Google Ads code
3. Builds the zip from the committed files, with that page as the home page
4. Runs every test against that zip's contents
5. Merges `main` into `release` and pushes both to GitHub
6. Saves the package as `dist/sidebar-vX.Y.Z.zip`

If a test fails, nothing is pushed. To test and package without pushing, use `scripts/release.sh --dry-run`.

Tests need Node 22+ and Chromium. To install Chromium: `npx playwright install chromium`.

## 3. Check by hand

The tests run offline with made-up pages, so check these in Chrome **and** Edge. Unzip the package and load it with **Load unpacked**.

- [ ] The toolbar icon opens the sidebar
- [ ] WhatsApp, YouTube and Facebook load, and you can sign in
- [ ] YouTube keeps playing after you switch to another site
- [ ] Right-click a page → **Add to Sidebar** works
- [ ] Notes work with a Thai keyboard
- [ ] **No Google Ads or affiliate links on the sidebar's home page, and its links open in normal tabs**

## 4. Upload

Upload the zip and submit it for review:

- Chrome: <https://chrome.google.com/webstore/devconsole>
- Edge: <https://partner.microsoft.com/dashboard/microsoftedge>

The description, permission reasons, privacy answers and images are in `store/LISTING.md`.

## If a release is bad

Stores don't accept an older version number. Fix or revert the change on `main`, raise the version, and release again.
