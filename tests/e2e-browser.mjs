import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.hdr': 'application/octet-stream'
};

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900, mobile: false },
  { name: 'tablet', width: 768, height: 1024, mobile: false },
  { name: 'mobile', width: 390, height: 844, mobile: true }
];

function parseScreenshotDir() {
  const arg = process.argv.find((a) => a.startsWith('--screenshots='));
  return arg ? arg.slice('--screenshots='.length) : null;
}

function findBrowserExecutable() {
  const localAppData = process.env.LOCALAPPDATA || '';
  const candidates = [];

  if (localAppData) {
    const msPlaywright = path.join(localAppData, 'ms-playwright');
    if (fs.existsSync(msPlaywright)) {
      const dirs = fs.readdirSync(msPlaywright).sort().reverse();
      for (const dir of dirs) {
        candidates.push(path.join(msPlaywright, dir, 'chrome-win64', 'chrome.exe'));
        candidates.push(path.join(msPlaywright, dir, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'));
      }
    }
  }

  candidates.push(
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  );

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  throw new Error('Could not locate Chromium or Edge executable for E2E tests.');
}

function startStaticServer() {
  const failedLocalRequests = [];
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    let relPath = decodeURIComponent(reqUrl.pathname);
    if (relPath === '/') relPath = '/index.html';
    const fullPath = path.resolve(ROOT_DIR, '.' + relPath);
    if (!fullPath.startsWith(ROOT_DIR)) {
      failedLocalRequests.push({ url: req.url, status: 403 });
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    fs.stat(fullPath, (err, stat) => {
      if (err || !stat.isFile()) {
        failedLocalRequests.push({ url: req.url, status: 404 });
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      fs.createReadStream(fullPath).pipe(res);
    });
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        failedLocalRequests
      });
    });
  });
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(`${msg.error.message} (${msg.error.code})`));
          else p.resolve(msg.result);
        }
      } else if (msg.method) {
        const set = this.listeners.get(msg.method);
        if (set) {
          for (const fn of set) fn(msg.params, msg.sessionId);
        }
      }
    });
  }

  on(method, fn) {
    let set = this.listeners.get(method);
    if (!set) {
      set = new Set();
      this.listeners.set(method, set);
    }
    set.add(fn);
    return () => set.delete(fn);
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }

  close() {
    try { this.ws.close(); } catch {}
  }
}

async function launchBrowser() {
  const exe = findBrowserExecutable();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'windsim-e2e-'));
  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    'about:blank'
  ];

  const proc = spawn(exe, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error(`Browser launch timeout. Output:\n${buf}`)), 15000);
    const onData = (chunk) => {
      buf += chunk.toString();
      const match = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    };
    proc.stderr.on('data', onData);
    proc.stdout.on('data', onData);
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Browser exited early (${code}). Output:\n${buf}`));
    });
  });

  const cdp = new CDPClient(wsUrl);
  await cdp.connect();

  return {
    cdp,
    async newPage() {
      const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      await cdp.send('Page.enable', {}, sessionId);
      await cdp.send('Runtime.enable', {}, sessionId);
      await cdp.send('Network.enable', {}, sessionId);
      return { targetId, sessionId };
    },
    async close() {
      cdp.close();
      try { proc.kill('SIGTERM'); } catch {}
      await new Promise((r) => setTimeout(r, 250));
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    }
  };
}

function createPageHelper(cdp, sessionId, baseUrl) {
  const errors = [];
  const failedNetwork = [];

  const offException = cdp.on('Runtime.exceptionThrown', (params, sid) => {
    if (sid !== sessionId) return;
    const ex = params.exceptionDetails;
    const msg = ex.exception?.description || ex.text || 'Uncaught exception';
    errors.push(`pageerror: ${msg}`);
  });

  const offConsole = cdp.on('Runtime.consoleAPICalled', (params, sid) => {
    if (sid !== sessionId) return;
    if (params.type === 'error') {
      const txt = (params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      errors.push(`console.error: ${txt}`);
    }
  });

  const offResp = cdp.on('Network.responseReceived', (params, sid) => {
    if (sid !== sessionId) return;
    const url = params.response?.url || '';
    const status = params.response?.status || 0;
    if (url.startsWith(baseUrl) && status >= 400) {
      failedNetwork.push(`${status} ${url}`);
    }
  });

  const offFail = cdp.on('Network.loadingFailed', (params, sid) => {
    if (sid !== sessionId) return;
    // Ignore aborted requests caused by immediate navigation
    if (params.canceled) return;
    failedNetwork.push(`network-failed: ${params.errorText || 'unknown'}`);
  });

  async function evaluate(expression) {
    const res = await cdp.send('Runtime.evaluate', {
      expression: `(async () => { ${expression} })()`,
      awaitPromise: true,
      returnByValue: true
    }, sessionId);
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result?.value;
  }

  async function setViewport(vp) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: vp.width,
      height: vp.height,
      deviceScaleFactor: 1,
      mobile: vp.mobile
    }, sessionId);
    await new Promise((r) => setTimeout(r, 80));
  }

  async function navigate(url) {
    const loaded = new Promise((resolve) => {
      const off = cdp.on('Page.loadEventFired', (_p, sid) => {
        if (sid === sessionId) {
          off();
          resolve();
        }
      });
    });
    await cdp.send('Page.navigate', { url }, sessionId);
    await loaded;
    await new Promise((r) => setTimeout(r, 250));
  }

  async function waitForCondition(expr, timeoutMs = 15000, label = 'condition') {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const val = await evaluate(`return Boolean(${expr});`);
      if (val) return true;
      await new Promise((r) => setTimeout(r, 120));
    }
    throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`);
  }

  async function screenshot(filePath) {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
  }

  async function checkOverflow(label) {
    const res = await evaluate(`
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth
      };
    `);
    assert.ok(
      res.scrollWidth <= res.innerWidth,
      `${label}: horizontal overflow detected (scrollWidth=${res.scrollWidth} > innerWidth=${res.innerWidth})`
    );
  }

  async function checkWcagContrast(selectors, label) {
    const results = await evaluate(`
      const selectors = ${JSON.stringify(selectors)};
      function parseColor(str) {
        const m = str && str.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/);
        if (!m) return null;
        return { r: +m[1], g: +m[2], b: +m[3], a: m[4] !== undefined ? +m[4] : 1 };
      }
      function blend(fg, bg) {
        const a = fg.a;
        return {
          r: fg.r * a + bg.r * (1 - a),
          g: fg.g * a + bg.g * (1 - a),
          b: fg.b * a + bg.b * (1 - a),
          a: 1
        };
      }
      function effectiveBg(el) {
        const rect = el.getBoundingClientRect();
        const cx = Math.min(window.innerWidth - 1, Math.max(0, rect.left + rect.width / 2));
        const cy = Math.min(window.innerHeight - 1, Math.max(0, rect.top + rect.height / 2));
        const hitStack = document.elementsFromPoint(cx, cy);
        const startIdx = hitStack.indexOf(el);
        const layers = startIdx >= 0 ? hitStack.slice(startIdx) : [];
        if (layers.length === 0) {
          let cur = el;
          while (cur && cur.nodeType === 1) {
            layers.push(cur);
            cur = cur.parentElement;
          }
        }
        const stack = [];
        for (const node of layers) {
          const c = parseColor(getComputedStyle(node).backgroundColor);
          if (c && c.a > 0) stack.push(c);
        }
        let acc = { r: 255, g: 255, b: 255, a: 1 };
        for (let i = stack.length - 1; i >= 0; i--) {
          acc = blend(stack[i], acc);
        }
        return acc;
      }
      function lum(c) {
        const srgb = [c.r, c.g, c.b].map((v) => {
          const x = v / 255;
          return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * srgb[0] + 0.7152 * srgb[1] + 0.0722 * srgb[2];
      }
      const out = [];
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (!el) continue;
        const st = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0 || st.visibility === 'hidden' || st.display === 'none') continue;
        const fg = parseColor(st.color);
        const bg = effectiveBg(el);
        const fgOpaque = fg && fg.a < 1 ? blend(fg, bg) : fg;
        if (!fgOpaque) continue;
        const l1 = lum(fgOpaque);
        const l2 = lum(bg);
        const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        const size = parseFloat(st.fontSize) || 14;
        const weight = parseInt(st.fontWeight, 10) || 400;
        const isLarge = size >= 24 || (size >= 18.66 && weight >= 700);
        out.push({ sel, ratio, minRequired: isLarge ? 3.0 : 4.5, size, weight });
      }
      return out;
    `);
    assert.ok(results.length > 0, `${label}: no visible elements matched contrast selectors`);
    for (const item of results) {
      assert.ok(
        item.ratio >= item.minRequired,
        `${label} contrast failure on ${item.sel}: ${item.ratio.toFixed(2)}:1 < ${item.minRequired}:1 (font ${item.size}px w${item.weight})`
      );
    }
  }

  function cleanup() {
    offException();
    offConsole();
    offResp();
    offFail();
  }

  return {
    errors,
    failedNetwork,
    evaluate,
    setViewport,
    navigate,
    waitForCondition,
    screenshot,
    checkOverflow,
    checkWcagContrast,
    cleanup
  };
}

async function run() {
  const screenshotDir = parseScreenshotDir();
  const { server, baseUrl, failedLocalRequests } = await startStaticServer();
  const browser = await launchBrowser();

  try {
    const { sessionId } = await browser.newPage();
    const page = createPageHelper(browser.cdp, sessionId, baseUrl);

    try {
      // 1. Entry Page across 3 viewports + DOM budget + WCAG AA + Keyboard/Pointer navigation
      console.log('1) Testing index.html across 1440x900, 768x1024, 390x844...');
      for (const vp of VIEWPORTS) {
        await page.setViewport(vp);
        await page.navigate(`${baseUrl}/index.html`);
        await page.checkOverflow(`index.html (${vp.name})`);

        const domInfo = await page.evaluate(`
          return {
            count: document.querySelectorAll('*').length,
            hasSandbox: Boolean(document.querySelector('#panel-sandbox')),
            hasCfd: Boolean(document.querySelector('#panel-cfd')),
            hasMain: Boolean(document.querySelector('main'))
          };
        `);
        assert.ok(domInfo.count < 250, `index.html DOM count ${domInfo.count} must be < 250`);
        assert.ok(domInfo.hasSandbox && domInfo.hasCfd && domInfo.hasMain);

        await page.checkWcagContrast([
          '.top-brand',
          '.top-link',
          '#panel-sandbox .panel-title',
          '#panel-sandbox .panel-body',
          '#panel-sandbox .cta',
          '#panel-cfd .panel-title',
          '#panel-cfd .panel-body',
          '#panel-cfd .cta'
        ], `index.html (${vp.name})`);

        if (screenshotDir) {
          await page.screenshot(path.join(screenshotDir, `index-${vp.name}.png`));
        }
      }

      // Keyboard Enter navigation from index.html -> Sandbox
      console.log('2) Testing keyboard Enter navigation from index.html -> Sandbox -> CFD Lab -> Home...');
      await page.setViewport(VIEWPORTS[0]);
      await page.navigate(`${baseUrl}/index.html`);
      await page.evaluate(`document.getElementById('panel-sandbox').focus();`);
      await browser.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, sessionId);
      await browser.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, sessionId);
      await page.waitForCondition(`location.pathname.endsWith('/pages/sandbox.html')`, 8000, 'Enter navigation to sandbox.html');

      // Switch Sandbox -> CFD Lab via topbar link
      await page.waitForCondition(`Boolean(document.querySelector('.ws-mode-switch a[href="./cfd.html"]'))`, 8000, 'Sandbox topbar ready');
      await page.evaluate(`document.querySelector('.ws-mode-switch a[href="./cfd.html"]').click();`);
      await page.waitForCondition(`location.pathname.endsWith('/pages/cfd.html')`, 8000, 'Lab switch to cfd.html');

      // Return Home via WINDSIM brand link
      await page.waitForCondition(`Boolean(document.querySelector('#btn-home'))`, 8000, 'CFD home link ready');
      await page.evaluate(`document.querySelector('#btn-home').click();`);
      await page.waitForCondition(`location.pathname.endsWith('/index.html') || location.pathname === '/'`, 8000, 'Return to index.html');

      // Pointer click from index.html -> CFD Lab
      await page.evaluate(`document.getElementById('panel-cfd').click();`);
      await page.waitForCondition(`location.pathname.endsWith('/pages/cfd.html')`, 8000, 'Pointer navigation to cfd.html');

      // 3. Sandbox Multi-Viewport, Preset, Telemetry, Collapsed <details>, WCAG AA
      console.log('3) Testing pages/sandbox.html across 1440x900, 768x1024, 390x844...');
      for (const vp of VIEWPORTS) {
        await page.setViewport(vp);
        await page.navigate(`${baseUrl}/pages/sandbox.html`);
        await page.waitForCondition(`Boolean(window.WindSimApp && window.WindSimApp.state && window.WindSimApp.state.body)`, 15000, 'WindSimApp boot');
        await page.checkOverflow(`sandbox.html (${vp.name})`);

        if (vp.name === 'desktop') {
          const detailsCheck = await page.evaluate(`
            const adv = ['sec-launch', 'sec-wind-field', 'sec-chamber', 'sec-test-mode', 'sec-environment', 'sec-physics', 'sec-measurements', 'sec-playback', 'sec-sweep', 'sec-validation', 'sec-scenarios', 'sec-camera'];
            return {
              presetsOpen: document.getElementById('sec-presets').open,
              primaryOpen: document.getElementById('sec-primary').open,
              anyAdvOpen: adv.some((id) => document.getElementById(id)?.open)
            };
          `);
          assert.equal(detailsCheck.presetsOpen, true, 'Sandbox Guided Presets must be open initially');
          assert.equal(detailsCheck.primaryOpen, true, 'Sandbox Primary Controls must be open initially');
          assert.equal(detailsCheck.anyAdvOpen, false, 'Sandbox advanced <details> must be collapsed initially');

          await page.checkWcagContrast([
            '.ws-brand',
            '.ws-mode-switch a[aria-current="page"]',
            '#topbarPauseBtn',
            '#topbarResetBtn',
            '#applyPresetBtn',
            '#pauseBtn',
            '#resetBtn',
            '#hud .hl',
            '#hud .hv'
          ], `sandbox.html (${vp.name})`);

          // Select a preset and step simulation for finite telemetry
          await page.evaluate(`
            const sel = document.getElementById('presetSelect');
            sel.value = 'crosswind';
            sel.dispatchEvent(new Event('change'));
          `);
          await page.waitForCondition(`window.WindSimApp.state.time > 0.25 && window.WindSimApp.state.telemetry.length >= 4`, 8000, 'Sandbox simulation telemetry');

          const simState = await page.evaluate(`
            const b = window.WindSimApp.state.body;
            const row = window.WindSimApp.state.telemetry[window.WindSimApp.state.telemetry.length - 1];
            return {
              time: window.WindSimApp.state.time,
              telemetryCount: window.WindSimApp.state.telemetry.length,
              finiteBody: Number.isFinite(b.pos.x) && Number.isFinite(b.pos.y) && Number.isFinite(b.vel.x) && Number.isFinite(b.metrics.Cd),
              finiteRow: Number.isFinite(row.speed_ms) && Number.isFinite(row.drag_N) && Number.isFinite(row.mach),
              spdText: document.getElementById('hSpd').textContent
            };
          `);
          assert.ok(simState.finiteBody && simState.finiteRow, 'Sandbox body and telemetry must remain finite');
          assert.ok(!simState.spdText.includes('NaN'), `Sandbox HUD showed NaN: ${simState.spdText}`);

          // Regression: Sandbox kinematic solver records telemetry during live run
          await page.evaluate(`
            const solverSel = document.getElementById('solverSelect');
            solverSel.value = 'kinematic';
            solverSel.dispatchEvent(new Event('change'));
          `);
          await page.waitForCondition(
            `window.WindSimApp.cfg.solverKey === 'kinematic' && window.WindSimApp.state.time > 0.25 && window.WindSimApp.state.telemetry.length >= 4`,
            8000,
            'Sandbox kinematic solver live telemetry'
          );
          const kinLive = await page.evaluate(`
            const tel = window.WindSimApp.state.telemetry;
            const last = tel[tel.length - 1];
            const tcountText = document.getElementById('tcount')?.textContent || '';
            return {
              solverKey: window.WindSimApp.cfg.solverKey,
              telemetryCount: tel.length,
              forceHistoryCount: window.WindSimApp.state.forceHistory.length,
              lastSolverKey: last ? last.solver_key : null,
              tcountValue: parseInt(tcountText.replace(/[^0-9]/g, ''), 10) || 0,
              tcountText
            };
          `);
          assert.equal(kinLive.solverKey, 'kinematic');
          assert.ok(kinLive.telemetryCount > 0, 'Kinematic solver must record telemetry in live Sandbox run');
          assert.ok(kinLive.forceHistoryCount > 0, 'Kinematic solver must record forceHistory in live Sandbox run');
          assert.equal(kinLive.lastSolverKey, 'kinematic');
          assert.ok(kinLive.tcountValue > 0, `Expected #tcount > 0 for kinematic solver, got "${kinLive.tcountText}"`);

          // Verify new game camera modes, bounding-sphere auto-framing, and live metric scale bar
          const camScaleCheck = await page.evaluate(`
            document.querySelector('.ws-cam-btn[data-cam-mode="chase"]').click();
            const chaseMode = window.WindSimApp.cfg.camera.mode;
            document.querySelector('.ws-cam-btn[data-cam-mode="arc"]').click();
            const arcMode = window.WindSimApp.cfg.camera.mode;
            document.querySelector('.ws-cam-btn[data-cam-mode="orbit"]').click();
            const objSel = document.getElementById('objSelect');
            objSel.value = 'pingpong';
            objSel.dispatchEvent(new Event('change'));
            const pingDist = window.WindSimApp.cfg.camera.distance;
            const scaleLabel = document.getElementById('scaleBarLabel')?.textContent?.trim() || '';
            const gridLabel = document.getElementById('scaleGridLabel')?.textContent?.trim() || '';
            return { chaseMode, arcMode, pingDist, scaleLabel, gridLabel };
          `);
          assert.equal(camScaleCheck.chaseMode, 'chase');
          assert.equal(camScaleCheck.arcMode, 'arc');
          assert.ok(camScaleCheck.pingDist < 2.0, `Ping pong ball should auto-frame < 2.0 m, got ${camScaleCheck.pingDist}`);
          assert.ok(camScaleCheck.scaleLabel.length > 0, 'Dynamic metric scale bar label must be populated');
          assert.ok(camScaleCheck.gridLabel.includes('GRID'), 'Dynamic grid step readout must be populated');

          await page.checkWcagContrast([
            '.ws-cam-btn.is-active',
            '.ws-cam-btn--action',
            '#scaleBarLabel'
          ], 'sandbox.html camera dock & scale bar (desktop)');
        } else {
          if (vp.name === 'mobile') {
            const sandboxHome = await page.evaluate(`
              const el = document.querySelector('#btn-home') || document.querySelector('a.ws-brand[href="../index.html"]');
              if (!el) return null;
              const r = el.getBoundingClientRect();
              const st = getComputedStyle(el);
              return {
                text: el.textContent.trim(),
                display: st.display,
                visibility: st.visibility,
                width: r.width,
                height: r.height
              };
            `);
            assert.ok(sandboxHome, 'WINDSIM home link must exist on mobile sandbox.html');
            assert.equal(sandboxHome.text, 'WINDSIM');
            assert.notEqual(sandboxHome.display, 'none', 'WINDSIM home link must not be display:none on mobile sandbox.html');
            assert.notEqual(sandboxHome.visibility, 'hidden', 'WINDSIM home link must be visible on mobile sandbox.html');
            assert.ok(sandboxHome.width > 0 && sandboxHome.height >= 44, `sandbox.html WINDSIM mobile tap target must be width>0, height>=44 (got ${sandboxHome.width}x${sandboxHome.height})`);
          }

          // Verify controls drawer opens cleanly on tablet/mobile
          await page.evaluate(`document.getElementById('ws-toggle-controls').click();`);
          await page.waitForCondition(`document.getElementById('sidebar').classList.contains('is-open')`, 3000, 'Sandbox mobile drawer open');
          await page.checkOverflow(`sandbox.html (${vp.name} drawer open)`);
          await page.evaluate(`document.getElementById('ws-close-controls').click();`);
          await page.waitForCondition(`!document.getElementById('sidebar').classList.contains('is-open')`, 3000, 'Sandbox mobile drawer close');
        }

        if (screenshotDir) {
          await page.screenshot(path.join(screenshotDir, `sandbox-${vp.name}.png`));
        }
      }

      // 4. CFD Lab Setup & Run, non-blocking UI, finite Cd/Cl/Cs, #conv-graph, and Results drawer on 768 & 390
      console.log('4) Testing pages/cfd.html Setup & Run, results, and mobile/tablet drawers...');
      await page.setViewport(VIEWPORTS[0]);
      await page.navigate(`${baseUrl}/pages/cfd.html`);
      await page.waitForCondition(`Boolean(window.CFDEngine && document.getElementById('btn-setup-run'))`, 15000, 'CFDEngine boot');
      await page.checkOverflow('cfd.html (desktop initial)');

      await page.checkWcagContrast([
        '.ws-brand',
        '.ws-mode-switch a[aria-current="page"]',
        '#btn-quick-run',
        '#btn-setup-run',
        '#s-preset',
        '#p-geometry summary'
      ], 'cfd.html (desktop)');

      // Trigger Sphere in Wind (Quick) via Setup & Run and verify UI thread stays responsive
      const rafMaxGapPromise = page.evaluate(`
        return new Promise((resolve) => {
          let maxGap = 0;
          let last = performance.now();
          let frames = 0;
          function tick(now) {
            maxGap = Math.max(maxGap, now - last);
            last = now;
            frames++;
            if (frames >= 20) resolve(maxGap);
            else requestAnimationFrame(tick);
          }
          requestAnimationFrame(tick);
        });
      `);
      await page.evaluate(`document.getElementById('btn-setup-run').click();`);
      const maxGapMs = await rafMaxGapPromise;
      assert.ok(maxGapMs < 500, `UI stalled during CFD Setup & Run (max rAF gap ${maxGapMs.toFixed(1)} ms)`);

      // Wait until solver finishes settling (600 iterations on sphere_quick -> finite Cd/Cl/Cs)
      await page.waitForCondition(`
        (() => {
          const cd = document.getElementById('r-coeff-drag')?.textContent?.trim();
          const cl = document.getElementById('r-coeff-lift')?.textContent?.trim();
          const cs = document.getElementById('r-coeff-side')?.textContent?.trim();
          return cd && cl && cs && !isNaN(Number(cd)) && !isNaN(Number(cl)) && !isNaN(Number(cs));
        })()
      `, 30000, 'CFD finite Cd/Cl/Cs display');

      const cfdResults = await page.evaluate(`
        const canvas = document.getElementById('conv-graph');
        const ctx = canvas.getContext('2d');
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let nonBgPixels = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) nonBgPixels++;
        }
        return {
          iter: window.CFDEngine.state.solver.iteration,
          cd: Number(document.getElementById('r-coeff-drag').textContent),
          cl: Number(document.getElementById('r-coeff-lift').textContent),
          cs: Number(document.getElementById('r-coeff-side').textContent),
          nonBgPixels
        };
      `);
      assert.ok(Number.isFinite(cfdResults.cd) && cfdResults.cd > 0, `Expected positive finite Cd, got ${cfdResults.cd}`);
      assert.ok(Number.isFinite(cfdResults.cl) && Number.isFinite(cfdResults.cs));
      assert.ok(cfdResults.nonBgPixels > 20, `Expected #conv-graph to be drawn, non-bg pixels=${cfdResults.nonBgPixels}`);

      if (screenshotDir) {
        await page.screenshot(path.join(screenshotDir, 'cfd-desktop.png'));
      }

      // Check Tablet & Mobile Results drawer, .cfd-viz-btn touch targets, and #btn-home visibility
      for (const vp of [VIEWPORTS[1], VIEWPORTS[2]]) {
        await page.setViewport(vp);
        await page.checkOverflow(`cfd.html (${vp.name})`);

        const vizBtns = await page.evaluate(`
          return Array.from(document.querySelectorAll('.cfd-viz-btn')).map((btn) => {
            const r = btn.getBoundingClientRect();
            return { mode: btn.dataset.mode, width: r.width, height: r.height };
          });
        `);
        assert.ok(vizBtns.length > 0, `Expected .cfd-viz-btn elements on cfd.html (${vp.name})`);
        for (const vb of vizBtns) {
          assert.ok(vb.width > 0 && vb.height >= 44, `cfd.html (${vp.name}) .cfd-viz-btn[data-mode="${vb.mode}"] must have width>0, height>=44 (got ${vb.width}x${vb.height})`);
        }

        await page.evaluate(`document.getElementById('ws-toggle-results').click();`);
        await page.waitForCondition(`
          (() => {
            const el = document.getElementById('cfd-results');
            if (!el || !el.classList.contains('is-open')) return false;
            const r = el.getBoundingClientRect();
            return r.right <= window.innerWidth + 1 && r.left >= 0;
          })()
        `, 3000, `CFD results drawer open (${vp.name})`);

        const drawerCheck = await page.evaluate(`
          const el = document.getElementById('cfd-results');
          const r = el.getBoundingClientRect();
          const st = getComputedStyle(el);
          return {
            display: st.display,
            visibility: st.visibility,
            left: r.left,
            right: r.right,
            width: r.width,
            innerWidth: window.innerWidth,
            cdText: document.getElementById('r-coeff-drag').textContent.trim()
          };
        `);
        assert.notEqual(drawerCheck.display, 'none', `CFD Results drawer hidden on ${vp.name}`);
        assert.equal(drawerCheck.visibility, 'visible', `CFD Results drawer not visible on ${vp.name}`);
        assert.ok(drawerCheck.right <= drawerCheck.innerWidth + 1 && drawerCheck.left >= 0, `CFD Results drawer outside viewport on ${vp.name}`);
        assert.ok(!isNaN(Number(drawerCheck.cdText)), `Cd missing in Results drawer on ${vp.name}`);

        if (screenshotDir) {
          await page.screenshot(path.join(screenshotDir, `cfd-${vp.name}.png`));
        }

        await page.evaluate(`document.getElementById('ws-close-results').click();`);
        await page.waitForCondition(`!document.getElementById('cfd-results').classList.contains('is-open')`, 3000, `CFD results drawer close (${vp.name})`);

        if (vp.name === 'mobile') {
          const cfdHome = await page.evaluate(`
            const el = document.querySelector('#btn-home');
            if (!el) return null;
            const r = el.getBoundingClientRect();
            const st = getComputedStyle(el);
            return {
              text: el.textContent.trim(),
              display: st.display,
              visibility: st.visibility,
              width: r.width,
              height: r.height
            };
          `);
          assert.ok(cfdHome, '#btn-home must exist on mobile cfd.html');
          assert.equal(cfdHome.text, 'WINDSIM');
          assert.notEqual(cfdHome.display, 'none', '#btn-home must not be display:none on mobile cfd.html');
          assert.notEqual(cfdHome.visibility, 'hidden', '#btn-home must be visible on mobile cfd.html');
          assert.ok(cfdHome.width > 0 && cfdHome.height >= 44, `cfd.html #btn-home mobile tap target must be width>0, height>=44 (got ${cfdHome.width}x${cfdHome.height})`);
        }
      }

      // Regression: rapid CFD preset switch (cube_bluff laminar -> #btn-reset -> cylinder_wake les -> #btn-setup-run) preserves mode === 'les'
      console.log('5) Testing rapid CFD preset switch solverEpoch race non-regression...');
      await page.setViewport(VIEWPORTS[0]);
      await page.evaluate(`
        const sel = document.getElementById('s-preset');
        sel.value = 'cube_bluff';
        sel.dispatchEvent(new Event('change'));
        document.getElementById('btn-setup-run').click();
      `);
      await page.waitForCondition(
        `window.CFDEngine.state.solver.running === true && window.CFDEngine.state.solver.iteration > 0`,
        15000,
        'cube_bluff laminar solver active before reset'
      );
      await page.evaluate(`document.getElementById('btn-reset').click();`);
      await page.waitForCondition(
        `document.getElementById('status-text')?.textContent?.trim() === 'Reset Complete'`,
        8000,
        'CFD reset complete'
      );
      await page.evaluate(`
        const sel = document.getElementById('s-preset');
        sel.value = 'cylinder_wake';
        sel.dispatchEvent(new Event('change'));
        document.getElementById('btn-setup-run').click();
      `);
      await page.waitForCondition(
        `window.CFDEngine.state.solver.running === true && window.CFDEngine.state.solver.iteration >= 12`,
        30000,
        'cylinder_wake les solver stepping after rapid switch'
      );
      const raceCheck = await page.evaluate(`
        return {
          mode: window.CFDEngine.state.solver.mode,
          selectMode: document.getElementById('s-solver-mode')?.value,
          sbMode: document.getElementById('sb-mode')?.textContent?.trim(),
          resMode: document.getElementById('r-solver-mode')?.textContent?.trim()
        };
      `);
      assert.equal(raceCheck.mode, 'les', `Expected solver.mode === 'les' after rapid switch, got ${raceCheck.mode}`);
      assert.equal(raceCheck.selectMode, 'les', `Expected #s-solver-mode === 'les', got ${raceCheck.selectMode}`);
      assert.equal(raceCheck.sbMode, 'LES', `Expected #sb-mode === 'LES', got ${raceCheck.sbMode}`);
      assert.equal(raceCheck.resMode, 'LES', `Expected #r-solver-mode === 'LES', got ${raceCheck.resMode}`);
      await page.evaluate(`document.getElementById('btn-pause').click();`);

      // Verify clicking #btn-home from mobile pages/cfd.html navigates back to index.html
      await page.setViewport(VIEWPORTS[2]);
      await page.evaluate(`document.querySelector('#btn-home').click();`);
      await page.waitForCondition(`location.pathname.endsWith('/index.html') || location.pathname === '/'`, 8000, 'Mobile #btn-home navigation to index.html');

      assert.equal(page.errors.length, 0, `Uncaught page/console errors:\n${page.errors.join('\n')}`);
      assert.equal(page.failedNetwork.length, 0, `Failed local network requests:\n${page.failedNetwork.join('\n')}`);
      assert.equal(failedLocalRequests.length, 0, `Server 4xx/5xx responses:\n${JSON.stringify(failedLocalRequests)}`);

      console.log('PASS: All browser E2E checks succeeded across 1440x900, 768x1024, and 390x844.');
    } finally {
      page.cleanup();
    }
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

run().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
