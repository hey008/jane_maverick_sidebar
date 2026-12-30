// node store/icons.mjs: renders the extension and store icons, with transparent backgrounds
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../tests/harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const full = fs.readFileSync(path.join(here, 'icon.svg'), 'utf8');
const small = fs.readFileSync(path.join(here, 'icon-small.svg'), 'utf8');
// Toolbar and menu sizes drop the border that the store sizes need
const cropped = full.replace('viewBox="0 0 128 128"', 'viewBox="16 16 96 96"');
const browser = await launch(path.join(here, '..'));
const page = await browser.open(browser.panelUrl);
const { frameTree } = await page.send('Page.getFrameTree');
await page.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });

for (const [size, svg, file] of [
  [16, small, '../icons/icon16.png'],
  [32, cropped, '../icons/icon32.png'],
  [48, cropped, '../icons/icon48.png'],
  [128, full, '../icons/icon128.png'],
  [128, full, 'images/store-icon-128.png'],
  [300, full, 'images/edge-logo-300.png']
]) {
  await page.send('Emulation.setDeviceMetricsOverride', { width: size, height: size, deviceScaleFactor: 1, mobile: false });
  await page.send('Page.setDocumentContent', {
    frameId: frameTree.frame.id,
    html: `<!DOCTYPE html><style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`
  });
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(here, file), Buffer.from(data, 'base64'));
}
await browser.close();
process.exit(0);
