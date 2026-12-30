# Release procedure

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
2. Builds the zip from the committed files (only what the extension needs)
3. Runs every test against that zip's contents
4. Merges `main` into `release` and pushes both to GitHub
5. Saves the package as `dist/sidebar-vX.Y.Z.zip`

If a test fails, nothing is pushed. To test and package without pushing, use `scripts/release.sh --dry-run`.

Tests need Node 22+ and Chromium. To install Chromium: `npx playwright install chromium`.

## 3. Check by hand

The tests run offline with made-up pages, so check these in Chrome **and** Edge. Unzip the package and load it with **Load unpacked**.

- [ ] The toolbar icon opens the sidebar
- [ ] WhatsApp, YouTube and Facebook load, and you can sign in
- [ ] YouTube keeps playing after you switch to another site
- [ ] Right-click a page → **Add to Sidebar** works
- [ ] Notes work with a Thai keyboard
- [ ] **No Google Ads appear on welovephuket.com inside the sidebar**

## 4. Upload

Upload the zip and submit it for review:

- Chrome: <https://chrome.google.com/webstore/devconsole>
- Edge: <https://partner.microsoft.com/dashboard/microsoftedge>

Both stores need a privacy policy link, because the extension can access every site.

## If a release is bad

Stores don't accept an older version number. Fix or revert the change on `main`, raise the version, and release again.
