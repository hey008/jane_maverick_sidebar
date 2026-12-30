// node store/screenshots.mjs <extension-dir>
// Makes the store images from the real side panel. Pass the unzipped store package.
// Only the hosts below are reachable, so no ads or analytics load.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, input, until, wait } from '../tests/harness.mjs';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), 'images');
const ONLINE = ['welovephuket.com', 't1.gstatic.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sidebar-test-'));
const browser = await launch(path.resolve(process.argv[2]), profile, ONLINE);
const panel = await browser.openSidePanel();
const ui = input(panel);

const setTheme = value => panel.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
const capture = async () => (await panel.send('Page.captureScreenshot', { format: 'png' })).data;
await panel.send('Emulation.setDeviceMetricsOverride', { width: 420, height: 720, deviceScaleFactor: 2, mobile: false });
await panel.send('Emulation.setFocusEmulationEnabled', { enabled: true });
await setTheme('dark');
await panel.eval(`resetToDefaultSites()`);
await until(() => panel.eval(`[...document.querySelectorAll('.site-favicon')].length > 10 && [...document.querySelectorAll('.site-favicon')].every(i => i.complete)`), 'site icons', 15000);
await wait(3000); // let the home page finish drawing
// Two frames have this address: the side panel's, and a blocked one in the tab that opened it
for (const target of (await browser.targets()).filter(t => t.type === 'iframe' && t.url.startsWith('https://welovephuket.com'))) {
  await (await browser.attach(target.targetId)).eval(`document.getElementById('cookie-decline')?.click()`);
}
await wait(1000);
const shots = {};

shots.home = await capture();
await ui.hover('.site-item[data-hostname="music.youtube.com"]');
await wait(200);
shots.label = await capture();
await ui.hover('#url-input');

await ui.click('#btn-notes');
await panel.eval(`(() => {
  const format = document.getElementById('notes-format');
  format.value = 'markdown'; format.dispatchEvent(new Event('change'));
  document.getElementById('btn-note-source').click();
  const source = document.getElementById('notes-text');
  source.value = ${JSON.stringify('# Phuket weekend\n\nLand on **Friday at 14:20**, then taxi to Kata.\n\n## Before we go\n\n- [x] Book the hotel\n- [x] Airport transfer\n- [ ] Rent a scooter\n- [ ] Pack sunscreen\n\n## Places to see\n\n1. Old Town in the morning\n2. Big Buddha\n3. Sunset at _Promthep Cape_\n\n> Bring cash for the night market.\n\n| Item | Budget |\n| --- | --: |\n| Food | 2,400 |\n| Scooter | 750 |')};
  source.dispatchEvent(new Event('input'));
  document.getElementById('btn-note-source').click();
})()`);
await wait(600);
shots.notes = await capture();

await setTheme('light');
await ui.click('#btn-settings');
await wait(500);
shots.manage = await capture();

const page = await browser.open('about:blank#compose').catch(() => null) ?? await browser.open(browser.panelUrl);
const render = async (file, width, height, body) => {
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const { frameTree } = await page.send('Page.getFrameTree');
  await page.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html: `<!DOCTYPE html><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; }
    body { width: ${width}px; height: ${height}px; overflow: hidden; background: #10314d; color: #fff; font-family: -apple-system, 'Segoe UI', sans-serif; }
    .shot { display: grid; grid-template-columns: 1fr 420px; gap: 70px; height: 100%; padding: 40px 80px; align-items: center; }
    h1 { font-size: 62px; line-height: 1.08; letter-spacing: -1.5px; text-wrap: balance; }
    p { margin-top: 26px; font-size: 27px; line-height: 1.4; color: #c4dbea; text-wrap: pretty; }
    img { display: block; width: 420px; height: 720px; border-radius: 12px; box-shadow: 0 18px 50px rgba(0, 0, 0, .4); }
  </style>${body}` });
  await page.eval(`Promise.all([...document.images].map(i => i.decode()))`);
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(out, file), Buffer.from(data, 'base64'));
};
const shot = (file, key, title, text) =>
  render(file, 1280, 800, `<div class="shot"><div><h1>${title}</h1><p>${text}</p></div><img src="data:image/png;base64,${shots[key]}"></div>`);

await shot('1-home.png', 'home', 'Any website, beside your page', 'Open a site in the side panel and keep it there while you browse.');
await shot('2-pinned-sites.png', 'label', 'Pinned sites, one click away', 'Switch between sites without reloading. Music and video keep playing.');
await shot('3-notes.png', 'notes', 'Notes with checklists and headings', 'They save as you type and stay on your computer.');
await shot('4-manage-sites.png', 'manage', 'Set it up your way', 'Rename, reorder and group your sites. Works in light and dark mode.');
await render('promo-440x280.png', 440, 280, `<div style="display:flex;height:100%;padding:0 0 0 34px;align-items:center;gap:26px">
  <div style="flex:1"><h1 style="font-size:35px;letter-spacing:-.8px">Websites and notes in your side panel</h1></div>
  <div style="width:150px;height:280px;overflow:hidden;padding-top:30px"><img style="width:180px;height:309px;border-radius:8px" src="data:image/png;base64,${shots.notes}"></div></div>`);
await browser.close();
console.log(fs.readdirSync(out).join('\n'));
process.exit(0);
