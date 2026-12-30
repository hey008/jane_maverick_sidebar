// Runs the real extension in Chromium over the DevTools protocol. No dependencies.
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const wait = ms => new Promise(r => setTimeout(r, ms));

export async function until(fn, what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await wait(50);
  }
}

// Google Chrome ignores --load-extension, so this needs Chromium or Chrome for Testing
function findBrowser() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  const roots = [path.join(os.homedir(), 'Library/Caches/ms-playwright'), path.join(os.homedir(), '.cache/ms-playwright')];
  for (const root of roots.filter(fs.existsSync)) {
    const builds = fs.readdirSync(root).filter(d => /^chromium-\d+$/.test(d))
      .sort((a, b) => b.split('-')[1] - a.split('-')[1]);
    for (const build of builds) {
      for (const dir of fs.readdirSync(path.join(root, build)).filter(d => d.startsWith('chrome-'))) {
        const base = path.join(root, build, dir);
        const app = fs.readdirSync(base).find(d => d.endsWith('.app'));
        const bin = app ? path.join(base, app, 'Contents/MacOS', app.slice(0, -4)) : path.join(base, 'chrome');
        if (fs.existsSync(bin)) return bin;
      }
    }
  }
  throw new Error('No test browser found. Run "npx playwright install chromium" or set CHROME_BIN.');
}

// /strict* forbids framing and inline scripts; /embed frames /strict from another origin
export async function startServer() {
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url);
    const port = server.address().port;
    const headers = { 'content-type': 'text/html' };
    let body = `<title>Page ${req.url}</title><p id="ok">${req.url}</p>`;
    if (req.url.startsWith('/strict')) {
      headers['x-frame-options'] = 'DENY';
      headers['content-security-policy'] = "frame-ancestors 'none'; script-src 'none'";
      body += `<script>document.title = 'inline ran'</script><a id="next" href="http://localhost:${port}/strict-next">next</a>`;
    }
    if (req.url === '/embed') body = `<iframe src="http://localhost:${port}/strict"></iframe>`;
    res.writeHead(200, headers).end(body);
  });
  await new Promise(r => server.listen(0, r));
  return { port: server.address().port, hits, close: () => server.close() };
}

export async function launch(extension, profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sidebar-test-')), onlineHosts = []) {
  fs.rmSync(path.join(profile, 'DevToolsActivePort'), { force: true });
  const proc = spawn(findBrowser(), [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    `--disable-extensions-except=${extension}`, `--load-extension=${extension}`,
    // Offline: tests must never load the live site, which carries ads
    `--host-resolver-rules=${['MAP * ~NOTFOUND', ...['localhost', '127.0.0.1', ...onlineHosts].map(h => `EXCLUDE ${h}`)].join(', ')}`,
    'about:blank'
  ], { stdio: 'ignore' });
  const exited = new Promise(r => proc.on('exit', r));
  const kill = () => proc.kill('SIGKILL');
  process.on('exit', kill);

  const portFile = path.join(profile, 'DevToolsActivePort');
  const [port, wsPath] = await until(() => {
    const lines = fs.existsSync(portFile) && fs.readFileSync(portFile, 'utf8').split('\n');
    return lines && lines[1] && lines;
  }, 'the browser to start', 20000);
  const ws = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`);
  await new Promise((r, fail) => { ws.onopen = r; ws.onerror = fail; });

  let nextId = 0;
  const pending = new Map();
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    const call = pending.get(msg.id);
    if (!call) return;
    pending.delete(msg.id);
    if (msg.error) call.fail(new Error(`${call.method}: ${msg.error.message}`));
    else call.done(msg.result);
  };
  const send = (method, params = {}, sessionId) => new Promise((done, fail) => {
    pending.set(++nextId, { done, fail, method });
    ws.send(JSON.stringify({ id: nextId, method, params, sessionId }));
  });
  const targets = async () => (await send('Target.getTargets', { filter: [{}] })).targetInfos;

  async function attach(targetId) {
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const page = {
      targetId,
      send: (method, params) => send(method, params, sessionId),
      async eval(expression, userGesture = false) {
        const r = await page.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
        return r.result.value;
      },
      close: () => send('Target.closeTarget', { targetId })
    };
    return page;
  }

  async function open(url) {
    const { targetId } = await send('Target.createTarget', { url });
    const page = await attach(targetId);
    await until(() => page.eval(`location.href !== 'about:blank' && document.readyState === 'complete'`).catch(() => false), url);
    return page;
  }

  const worker = await attach((await until(async () => {
    for (const t of await targets()) {
      if (t.type !== 'service_worker' || !t.url.startsWith('chrome-extension://')) continue;
      const w = await attach(t.targetId);
      const isOurs = await w.eval(`!!chrome.sidePanel && !!chrome.runtime.getManifest().side_panel`).catch(() => false);
      if (isOurs) return t;
    }
  }, 'the extension to load')).targetId);
  const panelUrl = await worker.eval(`chrome.runtime.getURL('sidepanel/sidepanel.html')`);

  return {
    profile, send, targets, attach, open, worker, panelUrl,
    // The panel page in a normal tab: same UI, but framing rules don't apply there
    async openPanelTab() {
      const page = await open(panelUrl);
      await page.send('Emulation.setDeviceMetricsOverride', { width: 400, height: 760, deviceScaleFactor: 1, mobile: false });
      await page.send('Page.bringToFront');
      await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await until(() => page.eval(`!document.getElementById('btn-notes').disabled && slots.size > 0`), 'the panel to start');
      return page;
    },
    // The real side panel
    async openSidePanel() {
      const opener = await open(panelUrl);
      await opener.eval(`chrome.windows.getCurrent().then(w => chrome.sidePanel.open({ windowId: w.id }))`, true);
      const target = await until(async () =>
        (await targets()).find(t => t.url === panelUrl && t.targetId !== opener.targetId), 'the side panel');
      const page = await attach(target.targetId);
      await until(() => page.eval(`typeof slots !== 'undefined' && slots.size > 0`), 'the side panel to start');
      return page;
    },
    async frame(match) {
      const target = await until(async () => (await targets()).find(t => t.type === 'iframe' && match(t.url)), 'a frame', 4000)
        .catch(() => null);
      return target && attach(target.targetId);
    },
    async close() {
      await send('Browser.close').catch(() => {});
      await exited;
      process.off('exit', kill);
    }
  };
}

// Real mouse and keyboard input for a page
export function input(page) {
  const KEYS = { Enter: [13, '\r'], Tab: [9], ArrowDown: [40], Escape: [27], a: [65], z: [90] };
  return {
    async type(text) {
      for (const ch of text) await page.send('Input.dispatchKeyEvent', { type: 'char', text: ch });
    },
    async key(key, modifiers = 0, commands) {
      const [windowsVirtualKeyCode, text] = KEYS[key];
      const code = key.length === 1 ? `Key${key.toUpperCase()}` : key;
      const event = { key, code, windowsVirtualKeyCode, modifiers };
      await page.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...event, ...(text && { text }), ...(commands && { commands }) });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
    },
    async click(selector, { dx, dy, button = 'left' } = {}) {
      // Chrome routes clicks using the last drawn frame, so a panel that just opened
      // over a website isn't clickable until it has been painted
      await page.eval(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 30))))`);
      const box = await page.eval(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null;
        el.scrollIntoView({ block: 'nearest' });
        const r = el.getBoundingClientRect();
        return r.width ? [r.left, r.top, r.width, r.height] : null;
      })()`);
      if (!box) throw new Error(`Nothing visible to click: ${selector}`);
      const x = box[0] + (dx ?? box[2] / 2);
      const y = box[1] + (dy ?? box[3] / 2);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      for (const type of ['mousePressed', 'mouseReleased']) {
        await page.send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: 1 });
      }
    },
    async hover(selector) {
      const [x, y] = await page.eval(`(() => {
        const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
        return [r.left + r.width / 2, r.top + r.height / 2];
      })()`);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    }
  };
}
