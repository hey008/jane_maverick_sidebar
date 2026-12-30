// node tests/run.mjs [extension-dir]   (default: the repo root)
// EXPECTED_HOME sets the home page the extension should open on.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, startServer, input, until, wait } from './harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const extension = path.resolve(process.argv[2] ?? path.join(here, '..'));
const J = JSON.stringify;
const home = process.env.EXPECTED_HOME ?? 'https://welovephuket.com';

const suites = {
  // ── Header rules, in the real side panel ─────────────
  async security(check) {
    const server = await startServer();
    const browser = await launch(extension);
    // The browser-wide rules that versions before 1.3.0 left behind
    await browser.worker.eval(`chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [1, 3], addRules: [{
      id: 1, action: { type: 'modifyHeaders', responseHeaders: [{ header: 'Content-Security-Policy', operation: 'remove' }] },
      condition: { resourceTypes: ['main_frame', 'sub_frame'] } }] })`);
    const panel = await browser.openSidePanel();
    check('old browser-wide rules are removed', await panel.eval(`chrome.declarativeNetRequest.getDynamicRules().then(r => r.length)`), 0);

    await panel.eval(`navigate('http://127.0.0.1:${server.port}/strict')`);
    const frame = await browser.frame(url => url.endsWith('/strict'));
    check('sidebar loads a site that forbids framing',
      frame && await until(() => frame.eval(`document.getElementById('ok')?.textContent`), 'strict page', 3000).catch(() => null), '/strict');
    await frame?.eval(`document.getElementById('next').click()`, true);
    const next = await browser.frame(url => url.endsWith('/strict-next'));
    check('links inside that site also load',
      next && await until(() => next.eval(`document.getElementById('ok')?.textContent`), 'next page', 3000).catch(() => null), '/strict-next');

    const tab = await browser.open(`http://127.0.0.1:${server.port}/strict`);
    check('normal tabs keep Content-Security-Policy', await tab.eval(`document.title`), 'Page /strict');
    await browser.open(`http://127.0.0.1:${server.port}/embed`);
    const embedded = await browser.frame(url => url === `http://localhost:${server.port}/strict`);
    check('normal tabs keep X-Frame-Options', !!(embedded && await embedded.eval(`!!document.getElementById('ok')`)), false);
    await browser.close();
    server.close();
  },

  // ── Navigation, pinned sites, Manage Sites ───────────
  async sites(check) {
    const server = await startServer();
    const A = `http://localhost:${server.port}`, B = `http://127.0.0.1:${server.port}`;
    const browser = await launch(extension);
    const page = await browser.openPanelTab();
    const ui = input(page);
    const stored = () => page.eval(`chrome.storage.local.get({ quickSites: [] }).then(o => o.quickSites)`);
    const names = async () => (await stored()).map(s => s.type === 'separator' ? '---' : s.title);
    const enter = async text => {
      await ui.click('#url-input');
      await ui.key('a', 4, ['selectAll']);
      await ui.type(text);
      await ui.key('Enter');
    };
    const url = () => page.eval(`document.getElementById('url-input').value`);
    const visible = id => page.eval(`!document.getElementById('${id}').hidden`);
    const newTab = async click => {
      const before = new Set((await browser.targets()).map(t => t.targetId));
      await click();
      const target = await until(async () => (await browser.targets()).find(t => t.type === 'page' && !before.has(t.targetId) && t.url.startsWith('http')), 'a new tab');
      await browser.send('Target.closeTarget', { targetId: target.targetId });
      await page.send('Page.bringToFront');
      return target.url;
    };

    await until(async () => (await stored()).length, 'the default sites').catch(() => {});
    const preset = ['WhatsApp', 'Messenger', '---', 'YouTube', 'YouTube Music', '---', 'Facebook', 'Instagram', 'TikTok', 'LinkedIn', '---', 'Google Translate', 'Reddit'];
    check('new installs start with the default sites', await names(), preset);
    check('their icons are in the bar', await until(() => page.eval(`document.querySelectorAll('.site-item:not([data-default])').length === 10`), 'icons').catch(() => false), true);
    await page.eval(`chrome.storage.local.set({ quickSites: [] })`);
    await until(() => page.eval(`!document.querySelector('.site-item:not([data-default])')`), 'an empty bar');
    check('opens on the home page', await url(), home);
    await ui.click('.site-item[data-default]');
    check('default icon opens the home page', await url(), home);
    await ui.click('.site-item[data-default] .site-close-btn');
    check('address: full URL', (await enter(`${A}/one`), await url()), `${A}/one`);
    check('address: domain gets https', await page.eval(`normalizeUrl('example.com/x')`), 'https://example.com/x');
    check('address: words search Google', await page.eval(`normalizeUrl('phuket beach')`), 'https://www.google.com/search?q=phuket%20beach');
    await enter(`${A}/two`);
    check('back', (await ui.click('#btn-back'), await url()), `${A}/one`);
    check('forward', (await ui.click('#btn-forward'), await url()), `${A}/two`);
    await until(() => server.hits.includes('/two'), 'page two');
    await wait(300);
    const loads = server.hits.filter(h => h === '/two').length;
    await ui.click('#btn-refresh');
    check('reload', await until(() => server.hits.filter(h => h === '/two').length > loads, 'a reload').catch(() => false), true);
    check('open in new tab', await newTab(() => ui.click('#btn-new-tab')), `${A}/two`);

    // Pinning
    await ui.click('#btn-add-site');
    await until(async () => (await stored()).length === 1, 'the pinned site');
    await ui.click('#btn-add-site');
    await wait(150);
    check('+ pins the site once', (await stored()).map(s => s.url), [`${A}/two`]);
    await browser.worker.eval(`chrome.contextMenus.onClicked.dispatch({ menuItemId: 'add-to-sidebar' }, { url: '${B}/menu', title: 'From menu' })`);
    await until(async () => (await stored()).length === 2, 'the site from the page menu');
    await until(() => page.eval(`!!document.querySelector('.site-item[data-hostname="127.0.0.1"]')`), 'its icon');
    check('page menu "Add to Sidebar"', (await stored())[1].title, 'From menu');

    // Switching keeps pages alive
    await ui.click('.site-item[data-hostname="127.0.0.1"]');
    check('icon switches site', await url(), `${B}/menu`);
    await until(() => server.hits.includes('/menu'), 'the pinned page');
    await ui.click('.site-item[data-hostname="localhost"]');
    await ui.click('.site-item[data-hostname="127.0.0.1"]');
    await wait(300);
    check('switching back does not reload', server.hits.filter(h => h === '/menu').length, 1);
    check('hidden sites stay loaded', await page.eval(`[getComputedStyle(slots.get('localhost').iframe).visibility, getComputedStyle(slots.get('localhost').iframe).display]`), ['hidden', 'block']);
    check('running dot', await page.eval(`document.querySelector('.site-item[data-hostname="localhost"]').classList.contains('slot-running')`), true);
    await ui.hover('#url-input');
    await ui.hover('.site-item[data-hostname="127.0.0.1"]');
    check('hover label', await page.eval(`[document.getElementById('site-tooltip').hidden, document.getElementById('site-tooltip').textContent]`), [false, 'From menu']);
    await ui.click('.site-item[data-hostname="127.0.0.1"] .site-close-btn');
    check('× closes the running site', await page.eval(`[slots.has('127.0.0.1'), activeKey]`), [false, 'main']);
    check('icon menu: open in new tab', await newTab(async () => {
      await ui.click('.site-item[data-hostname="127.0.0.1"]', { button: 'right' });
    await wait(100); // the menu moves to fit the panel
      await ui.click('#ctx-new-tab');
    }), `${B}/menu`);
    await ui.click('.site-item[data-hostname="127.0.0.1"]', { button: 'right' });
    await wait(100); // the menu moves to fit the panel
    await ui.click('#ctx-remove');
    await until(async () => (await stored()).length === 1, 'removal');
    check('icon menu: remove', (await stored()).map(s => s.hostname), ['localhost']);
    await ui.click('.site-item[data-default]', { button: 'right' });
    await wait(100); // the menu moves to fit the panel
    check('default site has no remove option', await page.eval(`getComputedStyle(document.getElementById('ctx-remove')).display`), 'none');
    await page.eval(`closeCtxMenu()`);

    // Manage Sites
    await ui.click('#btn-settings');
    check('gear opens Manage Sites', await visible('manage-panel'), true);
    await ui.click('#btn-reset-sites');
    await until(async () => (await stored()).length === 13, 'the preset');
    await until(() => page.eval(`document.querySelectorAll('.manage-item[data-drag-idx]').length === 13`), 'the list');
    check('reset restores the default sites', await names(), preset);
    await ui.click('[aria-label="Edit WhatsApp"]');
    await ui.key('a', 4, ['selectAll']);
    await ui.type('Work chat');
    await ui.key('Enter');
    await until(async () => (await names())[0] === 'Work chat', 'the new name').catch(() => {});
    check('rename keeps the URL', [(await stored())[0].title, (await stored())[0].url], ['Work chat', 'https://web.whatsapp.com']);
    await until(() => page.eval(`!!document.querySelector('[aria-label="Edit Work chat"]')`), 'the row');
    await ui.click('[aria-label="Edit Work chat"]');
    await ui.click('.manage-edit-input[aria-label="URL"]');
    await ui.key('a', 4, ['selectAll']);
    await ui.type('example.org/chat');
    await ui.click('.manage-edit-save');
    await until(async () => (await stored())[0].hostname === 'example.org', 'the new URL').catch(() => {});
    check('edit URL', (await stored())[0].url, 'https://example.org/chat');
    await until(() => page.eval(`!!document.querySelector('[aria-label="Edit Work chat"]')`), 'the row');
    await ui.click('[aria-label="Edit Work chat"]');
    await ui.type('zzz');
    await ui.key('Escape');
    await wait(150);
    check('Escape cancels an edit', (await names())[0], 'Work chat');
    await page.eval(`(() => {
      const row = i => document.querySelector('.manage-item[data-drag-idx="' + i + '"]');
      const at = (type, el, y) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientY: y, dataTransfer: new DataTransfer() }));
      const src = row(0), box = row(3).getBoundingClientRect();
      src.querySelector('.manage-drag-handle').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      at('dragstart', src, 0); at('dragover', row(3), box.bottom - 2); at('drop', row(3), box.bottom - 2); at('dragend', src, 0);
    })()`);
    await until(async () => (await names())[3] === 'Work chat', 'the move').catch(() => {});
    check('drag to reorder', (await names()).slice(0, 4), ['Messenger', '---', 'YouTube', 'Work chat']);
    await until(() => page.eval(`!!document.querySelector('.manage-item[data-drag-idx="3"] [aria-label="Remove Work chat"]')`), 'the row');
    await ui.click('[aria-label="Remove Work chat"]');
    await until(async () => (await stored()).length === 12, 'removal').catch(() => {});
    check('trash removes a site', (await names()).includes('Work chat'), false);
    await ui.click('#btn-add-separator');
    await until(async () => (await stored()).length === 13, 'the separator').catch(() => {});
    check('add separator', (await names()).at(-1), '---');
    await until(() => page.eval(`!!document.querySelector('.manage-item[data-drag-idx="12"] .manage-sep-remove')`), 'the separator row');
    await ui.click('.manage-item[data-drag-idx="12"] .manage-sep-remove');
    await until(async () => (await stored()).length === 12, 'removal').catch(() => {});
    check('remove separator', (await names()).at(-1), 'Reddit');
    check('only Notes can be hidden', await page.eval(`[...document.querySelectorAll('.manage-section-vis-btn')].map(b => b.closest('.manage-item').querySelector('.manage-item-title').textContent)`), ['Notes']);
    const barHas = () => page.eval(`!!document.querySelector('#sites-list #btn-notes')`);
    await ui.click('.manage-section-vis-btn');
    check('hide Notes', await until(async () => !(await barHas()), 'Notes to hide').catch(() => false), true);
    await until(() => page.eval(`document.querySelector('.manage-section-vis-btn').title === 'Show in sidebar'`), 'the toggle');
    await ui.click('.manage-section-vis-btn');
    check('show Notes', await until(barHas, 'Notes to show').catch(() => false), true);
    await ui.click('#btn-manage-close');
    check('close Manage Sites', await visible('manage-panel'), false);
    check('Notes sits under the default site', await page.eval(`[...document.querySelectorAll('#sites-list > :not(#sites-empty)')].slice(0, 2).map(e => e.id || e.dataset.hostname)`), ['welovephuket.com', 'btn-notes']);

    // Per-tab URL is cleaned up with its tab
    const extra = await browser.open(`${A}/extra`);
    const tabId = await browser.worker.eval(`chrome.tabs.query({}).then(t => t.find(x => x.url?.endsWith('/extra')).id)`);
    await browser.worker.eval(`chrome.storage.local.set({ tabUrl_${tabId}: 'x' })`);
    await extra.close();
    check('closing a tab clears its saved URL', await until(() => browser.worker.eval(`chrome.storage.local.get('tabUrl_${tabId}').then(o => !Object.keys(o).length)`), 'clean-up').catch(() => false), true);
    await browser.close();
    server.close();
  },

  // ── Notes ────────────────────────────────────────────
  async notes(check) {
    const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'sidebar-downloads-'));
    let browser = await launch(extension);
    await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    let page = await browser.openPanelTab();
    let ui = input(page);
    const all = () => page.eval(`chrome.storage.local.get(null).then(o => Object.entries(o).filter(([k]) => k.startsWith('note_')).map(([, n]) => n).sort((a, b) => b.updatedAt - a.updatedAt))`);
    const setFormat = v => page.eval(`(() => { const f = document.getElementById('notes-format'); f.value = '${v}'; f.dispatchEvent(new Event('change')); })()`);
    const saved = (name, want) => until(async () => (await all())[0]?.text === want, name, 2000).catch(() => {})
      .then(async () => check(name, (await all())[0]?.text, want));
    const cmd = name => ui.click(`[data-cmd="${name}"]`);
    const selectAll = () => ui.key('a', 4, ['selectAll']);
    const style = v => page.eval(`(() => { const s = document.querySelector('#notes-toolbar select'); s.focus(); s.value = '${v}'; s.dispatchEvent(new Event('change')); })()`);
    const paste = (text, html) => page.eval(`(() => {
      const d = new DataTransfer();
      d.setData('text/plain', ${J(text)});
      if (${!!html}) d.setData('text/html', ${J(html ?? '')});
      document.getElementById('notes-rich').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
    })()`);
    const downloaded = async name => {
      await ui.click('#btn-note-download');
      const file = path.join(downloads, name);
      return until(() => fs.existsSync(file) && fs.readFileSync(file, 'utf8'), name).catch(() => fs.readdirSync(downloads));
    };

    // Plain text
    await ui.click('#btn-notes');
    check('opening a blank note stores nothing', (await all()).length, 0);
    await ui.type('Plain **note**');
    await saved('plain text autosaves', 'Plain **note**');
    check('download .txt', await downloaded('Plain --note--.txt'), 'Plain **note**');
    check('icons stay reachable', await page.eval(`document.getElementById('notes-panel').getBoundingClientRect().right <= document.getElementById('sites-bar').getBoundingClientRect().left`), true);
    await ui.click('#btn-notes');
    check('icon closes notes', await page.eval(`document.getElementById('notes-panel').hidden`), true);
    await ui.click('#btn-notes');
    await ui.click('.site-item[data-default]');
    check('site icon closes notes', await page.eval(`document.getElementById('notes-panel').hidden`), true);
    await ui.click('#btn-notes');
    await ui.click('#btn-settings');
    check('Manage Sites replaces notes', await page.eval(`[document.getElementById('notes-panel').hidden, document.getElementById('manage-panel').hidden]`), [true, false]);
    await ui.click('#btn-manage-close');
    await ui.click('#btn-notes');

    // Rich text
    const fresh = () => ui.click('#btn-note-new');
    await fresh();
    await setFormat('markdown');
    await ui.click('#notes-rich');
    await ui.type('# Trip');
    await ui.key('Enter');
    await ui.type('Hello ');
    await cmd('bold');
    await ui.type('bold');
    await cmd('bold');
    await ui.type(' end');
    await saved('heading and bold', '# Trip\n\nHello **bold** end');
    check('download .md', await downloaded('Trip.md'), '# Trip\n\nHello **bold** end');
    await fresh();
    await ui.type('- one');
    await ui.key('Enter');
    await ui.type('two');
    await ui.key('Tab');
    await ui.key('Enter');
    await ui.type('three');
    for (let i = 0; i < 3; i++) await ui.key('Enter');
    await ui.type('after');
    await saved('nested list', '- one\n  - two\n  - three\n\nafter');
    await fresh();
    await ui.type('[] a');
    await ui.key('Enter');
    await ui.type('b');
    await saved('checklist', '- [ ] a\n- [ ] b');
    await ui.click('#notes-rich li', { dx: -12, dy: 9 });
    await saved('tick a checkbox', '- [x] a\n- [ ] b');
    await fresh();
    await ui.type('1. x');
    await ui.key('Enter');
    await ui.type('y');
    await saved('numbered list', '1. x\n2. y');
    await fresh();
    await ui.type('``` l1');
    await ui.key('Enter');
    await ui.type('  l2');
    await ui.key('ArrowDown');
    await ui.key('ArrowDown');
    await ui.type('out');
    await saved('code block', '```\nl1\n  l2\n```\n\nout');
    await fresh();
    await ui.type('> quoted');
    await saved('quote', '> quoted');
    await style('p');
    await saved('quote to text', 'quoted');
    await style('h2');
    await saved('style menu', '## quoted');
    await style('p');
    await selectAll();
    await cmd('link');
    await ui.type('welovephuket.com');
    await ui.key('Enter');
    await saved('link', '[quoted](https://welovephuket.com/)');
    await selectAll();
    await cmd('italic');
    await cmd('strike');
    await saved('italic and strikethrough', '[_~~quoted~~_](https://welovephuket.com/)');
    await fresh();
    await ui.type('some code');
    await selectAll();
    await cmd('code');
    await saved('inline code', '`some code`');
    await fresh();
    await ui.type('undo me');
    await selectAll();
    await cmd('bold');
    await saved('bold selection', '**undo me**');
    await ui.key('z', 4, ['undo']);
    await saved('undo', 'undo me');
    await fresh();
    await paste('x', '<h2>T</h2><p style="color:red">a <b>b</b><img src=x onerror="window.pwned=1"></p><ul><li>l</li></ul>');
    await saved('paste from a website', '## T\n\na **b**\n\n- l');
    await fresh();
    await paste('# M\n\n- [x] d\n- e');
    await saved('paste Markdown', '# M\n\n- [x] d\n- e');
    await wait(100);
    check('pasted code never runs', await page.eval(`window.pwned ?? null`), null);
    await fresh();
    await ui.type('ภูเก็ต');
    await selectAll();
    await cmd('bold');
    await saved('Thai text', '**ภูเก็ต**');
    await ui.click('#btn-note-source');
    check('Markdown source view', await page.eval(`document.getElementById('notes-text').value`), '**ภูเก็ต**');
    await ui.click('#btn-note-source');

    // Managing notes
    const count = (await all()).length;
    await page.eval(`(() => { const s = document.getElementById('notes-select'); s.value = [...s.options].find(o => o.text === 'Trip').value; s.dispatchEvent(new Event('change')); })()`);
    check('switch notes', await page.eval(`document.querySelector('#notes-rich h1')?.textContent`), 'Trip');
    await wait(400);
    check('opening a note does not rewrite it', (await all()).find(n => n.text.startsWith('# Trip')).text, '# Trip\n\nHello **bold** end');
    await ui.click('#btn-note-delete');
    check('one delete click keeps the note', (await all()).length, count);
    await ui.click('#btn-note-delete');
    await until(async () => (await all()).length === count - 1, 'deletion').catch(() => {});
    check('second click deletes', (await all()).some(n => n.text.startsWith('# Trip')), false);
    const other = (await all())[0];
    await browser.worker.eval(`chrome.storage.local.set({ note_${other.id}: ${J({ ...other, text: 'From another window', updatedAt: other.updatedAt + 1e6, writer: 'other' })} })`.replace(`{ note_${other.id}:`, `{ 'note_${other.id}':`));
    await page.eval(`(() => { const s = document.getElementById('notes-select'); s.value = '${other.id}'; s.dispatchEvent(new Event('change')); })()`);
    check('edits from another window appear', await until(() => page.eval(`document.getElementById('notes-rich').textContent === 'From another window'`), 'the edit').catch(() => false), true);

    // Colours and text effect
    const pick = (id, v, type = 'change') => page.eval(`(() => { const e = document.getElementById('notes-style-${id}'); e.value = '${v}'; e.dispatchEvent(new Event('${type}')); })()`);
    // [text, background, number of shadows, shadow colour]
    const look = sel => page.eval(`(() => { const s = getComputedStyle(document.querySelector('${sel}')); const shadows = s.textShadow.match(/rgb\\([^)]*\\)/g) ?? []; return [s.color, s.backgroundColor, shadows.length, shadows[0] ?? 'none']; })()`);
    const notesStyle = () => page.eval(`chrome.storage.local.get('notesStyle').then(o => o.notesStyle ?? null)`);
    const [black, white, yellow, navy] = ['rgb(0, 0, 0)', 'rgb(255, 255, 255)', 'rgb(255, 255, 0)', 'rgb(0, 0, 128)'];
    const themed = async value => { await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] }); await wait(200); };
    await themed('light');
    check('no text effect by default', [(await look('#notes-rich'))[3], await notesStyle()], ['none', null]);
    await pick('effect', 'shadow');
    check('shadow is white on dark text', (await look('#notes-rich')).slice(2), [2, white]);
    await themed('dark');
    check('shadow turns black with the dark theme', (await look('#notes-rich')).slice(2), [2, black]);
    await pick('effect', 'stroke');
    await pick('text', '#ffff00');
    await pick('background', '#000080');
    for (const sel of ['#notes-rich', '#notes-text', '.notes-sample']) check(`stroke and colours on ${sel}`, await look(sel), [yellow, navy, 8, black]);
    await pick('text', '#000080', 'input');
    check('stroke follows the text colour while picking', [(await look('#notes-rich'))[3], (await notesStyle()).text], [white, '#ffff00']);
    await page.eval(`document.querySelector('[data-auto="text"]').click()`);
    await pick('background', '#ffff00');
    check('automatic text stays readable on a chosen background', await look('#notes-rich'), [black, yellow, 8, white]);
    await browser.worker.eval(`chrome.storage.local.set({ notesStyle: { effect: 'shadow', text: '#ffff00', background: '#000080' } })`);
    check('style changes from another window appear', await until(async () => J(await look('#notes-rich')) === J([yellow, navy, 2, black]), 'the style').catch(() => false), true);

    // Conversion both ways
    const conversion = await page.eval(fs.readFileSync(path.join(here, 'markdown-cases.js'), 'utf8'));
    check('Markdown conversion cases', conversion.failures, []);
    check('random documents keep their text (up to 0.5% symbol jumbles allowed)', conversion.changed <= conversion.total * 0.005, true);

    // Restart the whole browser
    await page.eval(`chrome.storage.local.set({ quickSites: [] })`);
    const before = await all();
    const { profile } = browser;
    await browser.close();
    browser = await launch(extension, profile);
    page = await browser.openPanelTab();
    check('notes survive a browser restart', await all(), before);
    check('note style survives a restart', await until(async () => J(await look('#notes-rich')) === J([yellow, navy, 2, black]), 'the style').catch(() => false), true);
    ui = input(page);
    await ui.click('#btn-settings');
    await until(() => page.eval(`document.querySelectorAll('.manage-item').length > 0`), 'Manage Sites');
    check('style settings show in Manage Sites', await page.eval(`[document.getElementById('notes-style-effect').checkVisibility(), document.getElementById('notes-style-effect').value]`), [true, 'shadow']);
    check('removed default sites stay removed', await page.eval(`chrome.storage.local.get('quickSites').then(o => o.quickSites)`), []);
    await browser.close();
  }
};

let failed = 0;
const started = Date.now();
await Promise.all(Object.entries(suites).map(async ([name, suite]) => {
  let passed = 0;
  const check = (label, got, want) => {
    if (J(got) === J(want)) { passed++; return; }
    failed++;
    console.log(`✗ ${name}: ${label}\n    got:  ${J(got)}\n    want: ${J(want)}`);
  };
  const timeout = new Promise((_, fail) => setTimeout(() => fail(new Error('took over 90 seconds')), 90000).unref());
  try {
    await Promise.race([suite(check), timeout]);
  } catch (err) {
    failed++;
    console.log(`✗ ${name}: stopped early: ${err.stack}`);
  }
  console.log(`${name}: ${passed} passed`);
}));
console.log(failed ? `\n${failed} FAILED` : `\nAll tests passed in ${((Date.now() - started) / 1000).toFixed(1)}s`);
process.exit(failed ? 1 : 0);
