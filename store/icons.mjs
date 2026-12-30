// node store/icons.mjs: renders store/icon.svg to PNGs with a transparent background
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../tests/harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const svg = fs.readFileSync(path.join(here, 'icon.svg'), 'utf8');
const browser = await launch(path.join(here, '..'));
const page = await browser.open(browser.panelUrl);
const { frameTree } = await page.send('Page.getFrameTree');
await page.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });

for (const [size, file] of [[128, 'store-icon-128.png'], [300, 'edge-logo-300.png']]) {
  await page.send('Emulation.setDeviceMetricsOverride', { width: size, height: size, deviceScaleFactor: 1, mobile: false });
  await page.send('Page.setDocumentContent', {
    frameId: frameTree.frame.id,
    html: `<!DOCTYPE html><style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`
  });
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(here, 'images', file), Buffer.from(data, 'base64'));
}
await browser.close();
process.exit(0);
