/**
 * End-to-end test: real Chromium + real SuperDoc engine (from CDN) + the Node
 * reference backend. Proves the widget actually mounts, loads a DOCX, switches
 * modes, and saves the edited document back to the server.
 *
 * Run:  node tests/e2e.mjs
 */
import { chromium } from '/data/home/flower-web/node_modules/playwright-core/index.mjs';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 8177;
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME = '/data/home/.hermes/tools/chromium-1208/chrome-linux64/chrome';
const RESULTS = [];

function check(name, ok, detail = '') {
  RESULTS.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

async function waitForServer(url, ms = 15000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { method: 'GET' });
      if (res.ok) return true;
    } catch { /* not up yet */ }
    await sleep(250);
  }
  return false;
}

const server = spawn('node', [path.join(ROOT, 'examples/node/server.js'), String(PORT)], {
  cwd: path.join(ROOT, 'examples/node'),
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });

let browser;
try {
  const up = await waitForServer(`${BASE}/doc`);
  check('node backend reachable', up, up ? '' : serverLog.slice(-400));
  if (!up) process.exit(1);

  browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();

  const consoleErrors = [];
  const badResponses = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const loc = msg.location() || {};
      consoleErrors.push(`${msg.text()} @ ${loc.url || 'unknown'}`);
    }
  });
  page.on('pageerror', (err) => consoleErrors.push(String(err)));
  page.on('response', (res) => { if (res.status() >= 400) badResponses.push(`${res.status()} ${res.url()}`); });

  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });

  // 1) widget script loaded and auto-mounted
  const hasEmbed = await page.evaluate(() => typeof window.SuperDocEmbed === 'object');
  check('SuperDocEmbed global present', hasEmbed);

  const stateAttr = await page.getAttribute('#editor', 'data-sde-state');
  check('widget auto-mounted', stateAttr !== null, `data-sde-state=${stateAttr}`);

  // 2) engine loads from CDN and editor reaches ready (long: first CDN fetch)
  await page.waitForSelector('#editor[data-sde-state="ready"]', { timeout: 90000 });
  check('editor reached ready state', true);

  // 3) a real DOCX rendered: ProseMirror content exists with text
  const bodyText = await page.evaluate(() => {
    const pm = document.querySelector('#editor .sde-host [contenteditable="true"]')
      || document.querySelector('#editor .sde-host');
    return (pm && pm.textContent || '').trim();
  });
  check('DOCX content rendered in editor', bodyText.length > 50, `${bodyText.length} chars: "${bodyText.slice(0, 60)}…"`);

  // 4) toolbar buttons present (widget chrome)
  const buttons = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#editor .sde-bar .sde-btn')).map((b) => b.textContent));
  check('widget chrome buttons', buttons.length >= 3, buttons.join(' | '));

  // 5) mode switch: viewing -> editing (superdoc:mode event fires)
  const modeEvent = await page.evaluate(async () => {
    const el = document.getElementById('editor');
    const got = new Promise((resolve) =>
      el.addEventListener('superdoc:mode', (e) => resolve(e.detail.mode), { once: true }));
    Array.from(el.querySelectorAll('.sde-btn'))
      .find((b) => b.textContent === 'Lihat').click();
    return got;
  });
  check('mode switch event', modeEvent === 'viewing', `mode=${modeEvent}`);
  const pressed = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#editor .sde-btn[aria-pressed="true"]')).map((b) => b.textContent));
  check('mode button aria-pressed follows', pressed.includes('Lihat'), pressed.join('|'));

  // back to editing so save exercises the real edit path
  await page.evaluate(() => {
    Array.from(document.querySelectorAll('#editor .sde-btn'))
      .find((b) => b.textContent === 'Edit').click();
  });

  // 6) type into the document, then save -> POST must reach the server
  //    (SuperDoc v2 renders text as custom spans, not contenteditable)
  const textRun = await page.$('#editor .sde-host .superdoc-text-run');
  if (!textRun) throw new Error('no .superdoc-text-run found to click');
  await textRun.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' TES-E2E');
  const typedOk = await page.evaluate(() =>
    document.querySelector('#editor .sde-host').textContent.includes('TES-E2E'));
  check('typing into document', typedOk);

  const saveEvent = await page.evaluate(async () => {
    const el = document.getElementById('editor');
    const got = new Promise((resolve, reject) => {
      el.addEventListener('superdoc:save', (e) => resolve(e.detail.response), { once: true });
      el.addEventListener('superdoc:error', (e) =>
        reject(new Error(e.detail.phase + ': ' + (e.detail.error && e.detail.error.message))), { once: true });
    });
    Array.from(el.querySelectorAll('.sde-btn')).find((b) => b.textContent === 'Simpan').click();
    return got;
  });
  check('save round-trip to backend', saveEvent && saveEvent.ok === true,
    JSON.stringify(saveEvent));

  // 7) server really stored a DOCX on disk with PK magic
  const savedDir = path.join(ROOT, 'examples/node/saved');
  const saved = fs.existsSync(savedDir) ? fs.readdirSync(savedDir) : [];
  const lastSaved = saved.sort().at(-1);
  const magicOk = lastSaved &&
    fs.readFileSync(path.join(savedDir, lastSaved)).subarray(0, 2).toString() === 'PK';
  check('file stored on disk (zip magic)', Boolean(magicOk), lastSaved || 'no file');

  // 8) widget save state attribute reflects success
  const saveAttr = await page.getAttribute('#editor', 'data-sde-save');
  check('data-sde-save=saved', saveAttr === 'saved', saveAttr);

  // 9) no console/page errors from the widget or engine
  const realErrors = consoleErrors.filter((e) =>
    !/favicon|net::ERR_ABORTED/i.test(e));
  check('no console errors', realErrors.length === 0 && badResponses.length === 0,
    [...realErrors, ...badResponses].slice(0, 3).join(' | '));

  // 10) screenshot as evidence
  const shot = path.join(ROOT, 'tests/e2e-screenshot.png');
  await page.screenshot({ path: shot, fullPage: false });
  console.log('screenshot:', shot);
} catch (err) {
  check('e2e run completed', false, String(err && err.stack || err).slice(0, 800));
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill('SIGTERM');
}

const failed = RESULTS.filter((r) => !r.ok);
console.log(`=== E2E: ${RESULTS.length - failed.length}/${RESULTS.length} passed ===`);
process.exit(failed.length ? 1 : 0);
