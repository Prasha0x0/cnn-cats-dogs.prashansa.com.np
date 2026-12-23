// Default: run all checks. Run this script after npm run build.
// --skip-lighthouse skips speed and quality scores.
// --skip-axe skips accessibility scans. Browser interaction checks still run.
// --lighthouse-only runs the score checks without the browser interaction checks.
// Reports go in site/reports. Every failed gate sets a nonzero exit code.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { PDFDocument } from 'pdf-lib';
import lighthouse from 'lighthouse';
import desktop from 'lighthouse/core/config/desktop-config.js';
import * as chromeLauncher from 'chrome-launcher';
import { slides } from '../src/data/slides.ts';

const { values: flags } = parseArgs({
  options: Object.fromEntries(['skip-axe', 'skip-lighthouse', 'lighthouse-only'].map(key => [key, { type: 'boolean' }])),
});
assert.ok(!(flags['skip-lighthouse'] && flags['lighthouse-only']), 'Select one Lighthouse mode.');
const site = fileURLToPath(new URL('../', import.meta.url));
const reports = path.join(site, 'reports');
const chromePath = chromium.executablePath();
const routes = ['/', '/talk/', '/paper/', '/lab/', '/about/'];
const missing = '/release-check-missing-45903/';
const pdf = '/talk/cats-and-dogs-talk.pdf';
const ids = slides.map(slide => `s-${slide.id}`);
const problems = [];
const runtimeErrors = [];
const children = new Set();
let origin;
let worker;
let workerLog = '';
let browser;
let scoringChrome;
let closing;
let current = 'Start Wrangler';
await mkdir(reports, { recursive: true });

function report(name, data) {
  return writeFile(path.join(reports, `${name}.json`), JSON.stringify(data, null, 2), 'utf8');
}

async function portNumber() {
  const socket = createServer();
  await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return port;
}

async function start() {
  const port = await portNumber();
  const inspector = await portNumber();
  origin = `http://127.0.0.1:${port}`;
  const pkg = JSON.parse(await readFile(path.join(site, 'node_modules/wrangler/package.json'), 'utf8'));
  const cli = path.resolve(site, 'node_modules/wrangler', typeof pkg.bin === 'string' ? pkg.bin : pkg.bin.wrangler);
  worker = spawn(process.execPath, [cli, 'dev', '--local', '--ip', '127.0.0.1', '--port', String(port),
    '--inspector-port', String(inspector)], {
    cwd: site, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' },
  });
  let failure;
  worker.on('error', error => { failure = error; });
  for (const stream of [worker.stdout, worker.stderr]) {
    stream.setEncoding('utf8').on('data', text => { workerLog = (workerLog + text).slice(-32_000); });
  }
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (failure) throw failure;
    if (worker.exitCode !== null || worker.signalCode) throw Error(`Wrangler stopped.\n${workerLog}`);
    try {
      const res = await fetch(origin + '/about/', { signal: AbortSignal.timeout(1500) });
      if (res.ok && (await res.text()).includes('<main')) return;
    } catch { /* Wait for the first response. */ }
    await delay(250);
  }
  throw Error(`Wrangler did not start.\n${workerLog}`);
}

async function stopWorker() {
  if (!worker?.pid) return;
  if (process.platform === 'win32') {
    if (worker.exitCode === null && !worker.signalCode) {
      execFileSync('taskkill', ['/PID', String(worker.pid), '/T', '/F'], { stdio: 'ignore' });
    }
    return;
  }
  const signalGroup = signal => {
    try { process.kill(-worker.pid, signal); return true; }
    catch (error) { if (error.code !== 'ESRCH') throw error; return false; }
  };
  if (!signalGroup('SIGTERM')) return;
  for (let i = 0; i < 20 && signalGroup(0); i++) await delay(100);
  signalGroup('SIGKILL');
}

function shutdown() {
  closing ??= (async () => {
    try {
      await Promise.allSettled([browser?.close(), scoringChrome?.kill()]);
    } finally {
      await stopWorker();
    }
  })();
  return closing;
}
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.once(signal, () => { void shutdown().finally(() => process.exit(code)); });
}

async function response(route, status = 200) {
  const res = await fetch(origin + route, {
    headers: { Accept: route.endsWith('.pdf') ? 'application/pdf' : '*/*' },
    redirect: 'manual', signal: AbortSignal.timeout(15_000),
  });
  assert.equal(res.status, status, `${route} status`);
  return res;
}

function headers(res, immutable = false, checkCache = true) {
  const get = name => res.headers.get(name) ?? '';
  const label = `${new URL(res.url).pathname} headers`;
  assert.equal(get('x-content-type-options'), 'nosniff', label);
  assert.equal(get('x-frame-options'), 'DENY', label);
  assert.equal(get('referrer-policy'), 'strict-origin-when-cross-origin', label);
  assert.match(get('strict-transport-security'), /(?:^|;)\s*max-age=31536000\b/i, label);
  for (const item of ['camera=()', 'microphone=()', 'geolocation=()', 'fullscreen=(self)']) {
    assert.ok(get('permissions-policy').split(/\s*,\s*/).includes(item), `${label}: ${item}`);
  }
  const directives = new Map(get('content-security-policy').split(';').map(item => {
    const [name, ...values] = item.trim().split(/\s+/);
    return [name, values];
  }));
  for (const name of ['default-src', 'base-uri', 'object-src', 'frame-ancestors', 'form-action', 'frame-src']) {
    assert.deepEqual(directives.get(name), ["'none'"], `${label}: ${name}`);
  }
  for (const name of ['style-src', 'font-src', 'connect-src']) {
    assert.deepEqual(directives.get(name), ["'self'"], `${label}: ${name}`);
  }
  assert.deepEqual(directives.get('img-src')?.slice().sort(), ["'self'", 'blob:', 'data:'].sort(), label);
  const scripts = directives.get('script-src') ?? [];
  assert.ok(scripts.includes("'self'") && scripts.every(s => s === "'self'" || /^'sha256-[\w+/=]+'$/.test(s)), label);
  assert.ok(directives.has('upgrade-insecure-requests'), label);
  if (checkCache) {
    const cache = get('cache-control').split(',').map(token => token.trim().toLowerCase()).sort();
    const expected = immutable ? ['public', 'max-age=31536000', 'immutable'] : ['public', 'max-age=0', 'must-revalidate'];
    assert.deepEqual(cache, expected.sort(), `${label}: cache-control`);
  }
}

async function httpChecks() {
  for (const route of routes) headers(await response(route));
  const notFound = await response(missing, 404);
  headers(notFound, false, false);
  assert.match(await notFound.text(), /page not found/i);
  const download = await response(pdf);
  headers(download);
  assert.match(download.headers.get('content-type') ?? '', /^application\/pdf\b/i);
  const doc = await PDFDocument.load(await download.arrayBuffer(), { updateMetadata: false });
  assert.equal(doc.getPageCount(), 16);
  assert.equal(doc.getAuthor(), 'Prashansa Tuladhar');
  const page = await browser.newPage();
  try {
    await page.goto(origin);
    const resource = await page.locator('link[rel="stylesheet"][href*="/_astro/"]').first().getAttribute('href');
    headers(await response(new URL(resource, origin).pathname), true);
  } finally {
    await page.close();
  }
}

async function context(options = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block', ...options,
  });
  await ctx.exposeBinding('recordSitePolicyError', ({ page }, message) => {
    runtimeErrors.push(`${page?.url()} ${message}`);
  });
  await ctx.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', event => {
      void window.recordSitePolicyError(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  ctx.on('page', page => {
    page.setDefaultTimeout(7000);
    page.on('pageerror', error => runtimeErrors.push(`${page.url()} ${error.message}`));
  });
  return ctx;
}

async function unique(locator, description) {
  await locator.first().waitFor({ state: 'visible' }).catch(() => {
    throw Error(`Cannot find visible ${description}.`);
  });
  assert.equal(await locator.count(), 1, `Expected one ${description}.`);
  return locator;
}

async function axe(page, label) {
  if (flags['skip-axe']) return;
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  if (result.violations.length) {
    await report(`axe-${label}`, result);
    problems.push(`${label}: ${result.violations.map(v => v.id).join(', ')}`);
  }
}

async function selected(page, index, focused = false) {
  const id = ids[index];
  const slide = page.locator(`section#${id}`);
  await slide.waitFor({ state: 'visible' });
  const heading = await unique(slide.getByRole('heading', { name: slides[index].title, exact: true }), `heading for ${id}`);
  assert.equal(await page.locator('section[id^="s-"]:visible').count(), 1, `Inactive slides near ${id}`);
  if (focused) assert.ok(await heading.evaluate(el => el === document.activeElement), `Focus the heading on ${id}.`);
  return heading;
}

async function move(page, from, key, to) {
  const heading = await selected(page, from);
  await heading.focus();
  await page.keyboard.press(key);
  await page.waitForURL(url => url.hash === `#${ids[to]}`);
  return selected(page, to, true);
}

async function showNotes(page) {
  await page.getByText(slides[0].notes[0], { exact: false }).filter({ visible: true }).first().waitFor();
}

async function overview(page) {
  const links = [];
  for (const [i, id] of ids.entries()) {
    const link = page.getByRole('link', { name: new RegExp(slides[i].title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') })
      .and(page.locator(`a[href$="#${id}"]`));
    links.push(await unique(link, `overview link for ${id}`));
  }
  return links;
}

async function talk(page, theme) {
  await page.goto(origin + '/paper/');
  const entry = page.getByRole('link').and(page.locator('a[href*="/talk/#s-"]')).first();
  const url = new URL(await entry.getAttribute('href'), page.url());
  const start = ids.indexOf(url.hash.slice(1));
  assert.ok(start >= 0, 'Paper needs a deep link to a slide.');
  await entry.click();
  const next = start === 15 ? 14 : start + 1;
  await move(page, start, start === 15 ? 'ArrowLeft' : 'ArrowRight', next);
  await page.goBack();
  await selected(page, start);
  assert.equal(new URL(page.url()).hash, url.hash);
  await page.goBack();
  assert.equal(new URL(page.url()).pathname, '/paper/');
  await page.goForward();
  await selected(page, start);
  for (const [i, id] of ids.entries()) {
    await page.goto(`${origin}/talk/#${id}`);
    await selected(page, i);
    await axe(page, `${theme}-talk-${i + 1}`);
  }
  await page.goto(`${origin}/talk/#s-invalid-release-test`);
  await selected(page, 0);
  await move(page, 0, 'ArrowDown', 1);
  await move(page, 1, 'Space', 2);
  await move(page, 2, 'ArrowUp', 1);
  await move(page, 1, 'End', 15);
  const size = await page.evaluate(() => history.length);
  await page.keyboard.press('ArrowRight');
  await selected(page, 15);
  assert.equal(await page.evaluate(() => history.length), size);
  await move(page, 15, 'Home', 0);
  await page.keyboard.press('n');
  await showNotes(page);
  await axe(page, `${theme}-notes`);
  await page.keyboard.press('Escape');
  const note = page.getByText(slides[0].notes[0], { exact: false }).first();
  await note.waitFor({ state: 'hidden' });
  const notesControl = await unique(page.getByRole('button', { name: /notes/i }), 'Notes button');
  await notesControl.click();
  await showNotes(page);
  await page.keyboard.press('Escape');
  await note.waitFor({ state: 'hidden' });
  assert.ok(await notesControl.evaluate(el => el === document.activeElement), 'Restore the Notes button focus.');
  await (await selected(page, 0)).focus();
  await page.keyboard.press('o');
  await overview(page);
  await axe(page, `${theme}-overview`);
  await page.keyboard.press('Escape');
  const overviewButton = await unique(page.getByRole('button', { name: /overview/i }), 'Overview button');
  await overviewButton.click();
  await overview(page);
  await page.keyboard.press('Escape');
  assert.ok(await overviewButton.evaluate(el => el === document.activeElement), 'Restore the Overview button focus.');
  await overviewButton.click();
  await (await overview(page))[7].click();
  await selected(page, 7, true);
  const full = await unique(page.getByRole('button', { name: /full\s*screen/i }), 'Full screen button');
  if (await page.evaluate(() => document.fullscreenEnabled)) {
    await (await selected(page, 7)).focus();
    await page.keyboard.press('f');
    await page.waitForFunction(() => !!document.fullscreenElement);
    await page.evaluate(() => document.exitFullscreen());
    await page.waitForFunction(() => !document.fullscreenElement);
  } else {
    assert.ok(await full.isDisabled(), 'Disable Full screen when unavailable.');
  }
}

async function swipe() {
  const ctx = await context({ hasTouch: true });
  try {
    const page = await ctx.newPage();
    await page.goto(`${origin}/talk/#${ids[0]}`);
    const heading = await selected(page, 0);
    await heading.scrollIntoViewIfNeeded();
    const rect = await heading.boundingBox();
    assert.ok(rect && rect.width > 100, 'Need room for a slide swipe.');
    const x = Math.round(rect.x + rect.width * 0.85);
    const y = Math.round(rect.y + rect.height / 2);
    const cdp = await ctx.newCDPSession(page);
    for (const distance of [25, 100]) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let step = 1; step <= 5; step++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - distance * step / 5, y }] });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      if (distance === 100) await page.waitForURL(url => url.hash === `#${ids[1]}`);
      await selected(page, distance === 25 ? 0 : 1);
    }
  } finally {
    await ctx.close();
  }
}

const activities = ['convolution', 'shape-walk', 'augmentation', 'matrix', 'grad-cam', 'curves'];

async function activity(page, id) {
  const anchor = page.locator(`#${id}`);
  await anchor.waitFor();
  const group = anchor.locator('xpath=ancestor-or-self::*[self::section or self::article or @role="region"][1]');
  return unique(group, `${id} activity region`);
}

async function pickOther(select) {
  const value = await select.inputValue();
  const choice = await select.locator('option:enabled').evaluateAll((opts, old) =>
    opts.find(option => option.value && option.value !== old)?.value, value);
  assert.ok(choice, 'The select needs a second option.');
  await select.selectOption(choice);
}

async function changeRange(range) {
  const before = Number(await range.inputValue());
  await range.focus();
  assert.ok(await range.evaluate(el => el === document.activeElement), 'Range needs keyboard focus.');
  const max = Number((await range.getAttribute('max')) ?? 100);
  await range.press(before >= max ? 'ArrowLeft' : 'ArrowRight');
  assert.notEqual(Number(await range.inputValue()), before, 'Arrow key must change the range.');
}

async function lab(page, theme) {
  await page.goto(origin + '/lab/');
  for (const id of activities) {
    current = `${theme} Lab ${id}`;
    const group = await activity(page, id);
    if (id === 'convolution') {
      const preset = await unique(group.getByRole('combobox').filter({ has: page.getByRole('option', { name: /blur/i }) }), 'filter select');
      await preset.selectOption({ label: await preset.getByRole('option', { name: /blur/i }).innerText() });
    } else if (id === 'shape-walk') {
      const next = await unique(group.getByRole('button', { name: /next/i }), 'Next stage button');
      await next.click();
      await group.getByText(/32\s*[×x]\s*48\s*[×x]\s*48/).filter({ visible: true }).first().waitFor();
    } else if (id === 'augmentation') {
      await changeRange(await unique(group.getByRole('slider', { name: /crop/i }), 'crop area range'));
    } else if (id === 'matrix') {
      await pickOther(await unique(group.getByRole('combobox'), 'matrix model select'));
      const dogError = group.getByRole('cell').getByRole('button', { name: /\b14\b/ });
      await (await unique(dogError, 'Dog to Cat count of 14')).click();
    } else if (id === 'grad-cam') {
      await changeRange(await unique(group.getByRole('slider'), 'overlay range'));
      await (await unique(group.getByRole('button', { name: /full overlay/i }), 'Full overlay button')).click();
      assert.equal(await group.getByRole('slider').inputValue(), '100');
    } else {
      const button = group.getByRole('button', { name: /accuracy/i });
      const radio = group.getByRole('radio', { name: /accuracy/i });
      if (await button.count()) await button.click();
      else if (await radio.count()) await radio.check();
      else {
        const select = await unique(group.getByRole('combobox'), 'curve panel select');
        const option = select.getByRole('option', { name: /accuracy/i });
        await select.selectOption({ label: await option.innerText() });
      }
    }
    await axe(page, `${theme}-lab-${id}`);
  }
}

async function upload(page) {
  await page.goto(`${origin}/lab/#convolution`);
  const group = await activity(page, 'convolution');
  const input = group.locator('input[type=file]');
  assert.equal(await input.count(), 1, 'Convolution needs a file input.');
  const canvases = group.locator('canvas');
  assert.ok(await canvases.count(), 'Convolution needs a canvas.');
  const sample = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 96;
    const context = canvas.getContext('2d');
    context.fillStyle = '#0cdf26';
    context.fillRect(0, 0, 96, 96);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.waitForLoadState('networkidle');
  const traffic = [];
  const record = request => {
    if (/^https?:/.test(request.url())) traffic.push(`${request.method()} ${request.url()}`);
  };
  const socket = ws => traffic.push(`WebSocket ${ws.url()}`);
  page.context().on('request', record);
  page.on('websocket', socket);
  try {
    await input.setInputFiles({ name: 'green-square.png', mimeType: 'image/png', buffer: Buffer.from(sample, 'base64') });
    await page.waitForFunction(id => {
      const region = document.getElementById(id).closest('section,article,[role="region"]');
      return [...region.querySelectorAll('canvas')].some(canvas => {
        const [r, g, b] = canvas.getContext('2d').getImageData(48, 48, 1, 1).data;
        return r === 12 && g === 223 && b === 38;
      });
    }, 'convolution', { timeout: 7000 });
    await delay(500);
    assert.deepEqual(traffic, [], 'Upload started a network request.');
  } finally {
    page.context().off('request', record);
    page.off('websocket', socket);
  }
}

async function staticReading() {
  const ctx = await context({ javaScriptEnabled: false });
  try {
    const page = await ctx.newPage();
    for (const route of [...routes, missing]) {
      await page.goto(origin + route);
      const main = await unique(page.locator('main#main'), `main on ${route}`);
      await unique(main.getByRole('heading', { level: 1 }), `page title on ${route}`);
      if (route === '/talk/') {
        const visible = main.locator('section[id^="s-"]:visible');
        assert.deepEqual(await visible.evaluateAll(nodes => nodes.map(el => el.id)), ids);
        for (const [i, id] of ids.entries()) {
          const section = main.locator(`#${id}`);
          await unique(section.getByRole('heading', { name: slides[i].title, exact: true }), slides[i].title);
          const details = section.locator('details').filter({ hasText: slides[i].notes[0] });
          await (await unique(details.locator('summary'), `notes on ${id}`)).click();
          await details.getByText(slides[i].notes[0], { exact: false }).first().waitFor();
        }
      } else if (route === '/lab/') {
        for (const id of activities) {
          const region = await activity(page, id);
          assert.ok((await region.innerText()).trim().length > 30, `Missing static example in ${id}`);
        }
      } else if (route === '/paper/') {
        const text = (await main.innerText()).replaceAll(',', '');
        for (const value of ['1174690', '11177538', '451', '566', '600']) {
          assert.ok(text.includes(value), `Missing paper total ${value}`);
        }
        await main.locator('#results').waitFor();
      } else if (route === '/') {
        const note = main.locator('summary').filter({ hasText: /for ML students/i }).first();
        await note.focus();
        await note.press('Enter');
        assert.ok(await note.evaluate(el => el.closest('details').open), 'Open a story note with the keyboard.');
      }
    }
  } finally {
    await ctx.close();
  }
}

async function themePages(theme) {
  const system = theme === 'dark' ? 'light' : 'dark';
  const ctx = await context({ colorScheme: system });
  try {
    const page = await ctx.newPage();
    await page.goto(origin);
    const select = await unique(page.getByRole('combobox', { name: /theme|colou?r scheme|appearance/i }), 'theme select');
    const option = select.getByRole('option', { name: new RegExp(`^${theme}$`, 'i') });
    await select.selectOption({ label: await option.innerText() });
    for (const route of [...routes, missing]) {
      current = `${theme} ${route}`;
      await page.goto(origin + route);
      assert.equal(await page.evaluate(() => localStorage.getItem('cats-dogs-theme')), theme, 'Save the theme.');
      assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), theme, 'Apply the saved theme.');
      await axe(page, `${theme}-${routes.includes(route) ? route.replaceAll('/', '') || 'story' : '404'}`);
    }
    current = `${theme} talk controls`;
    await talk(page, theme);
    await lab(page, theme);
    if (theme === 'light') {
      current = 'Local file upload';
      await upload(page);
    }
  } finally {
    await ctx.close();
  }
}

async function narrowReading() {
  const ctx = await context({ reducedMotion: 'reduce', viewport: { width: 320, height: 640 } });
  try {
    const page = await ctx.newPage();
    for (const route of [...routes, missing]) {
      await page.goto(origin + route);
      await page.evaluate(() => document.fonts.ready);
      const issues = await page.evaluate(() => {
        const issues = [];
        if (document.documentElement.scrollWidth > innerWidth + 1) issues.push('Page scrolls sideways');
        const seconds = value => value.endsWith('ms') ? parseFloat(value) / 1000 : parseFloat(value);
        for (const el of document.querySelectorAll('*')) {
          if (!el.getClientRects().length) continue;
          const css = getComputedStyle(el);
          if (css.scrollBehavior === 'smooth' ||
              (css.transitionProperty !== 'none' && css.transitionDuration.split(',').some(s => seconds(s.trim()) > 0.001)) ||
              (css.animationName !== 'none' && css.animationDuration.split(',').some(s => seconds(s.trim()) > 0.001))) {
            issues.push(`${el.tagName} ${el.id}: motion enabled`);
            break;
          }
        }
        return issues;
      });
      assert.deepEqual(issues, [], `${route} at 320 px with reduced motion`);
    }
  } finally {
    await ctx.close();
  }
}

async function scores() {
  const gates = { performance: 95, accessibility: 100, 'best-practices': 100, seo: 100 };
  for (const route of routes) {
    for (const preset of ['mobile', 'desktop']) {
      current = `Lighthouse ${route} ${preset}`;
      console.log(current);
      const runs = [];
      for (let i = 0; i < 3; i++) {
        // Each launch gets a fresh temporary profile. kill() removes it.
        scoringChrome = await chromeLauncher.launch({
          chromePath, handleSIGINT: false,
          chromeFlags: ['--headless', '--disable-dev-shm-usage', '--no-first-run', '--no-sandbox'],
        });
        try {
          const result = await lighthouse(origin + route, {
            port: scoringChrome.port, hostname: '127.0.0.1', logLevel: 'error',
            output: 'json', onlyCategories: Object.keys(gates), disableStorageReset: false,
          }, preset === 'desktop' ? desktop : undefined);
          assert.ok(result?.lhr, `${current}: missing run ${i + 1}`);
          runs.push(result.lhr);
          if (result.lhr.runtimeError) throw Error(result.lhr.runtimeError.message);
          assert.equal(new URL(result.lhr.finalDisplayedUrl).pathname, route, 'Lighthouse final route');
        } catch (error) {
          await report(`lighthouse-error-${preset}-${route.replaceAll('/', '') || 'home'}`, {
            run: i + 1, error: error.stack, runs,
          });
          throw error;
        } finally {
          await scoringChrome.kill();
          scoringChrome = undefined;
        }
      }
      const medians = {};
      for (const [category, minimum] of Object.entries(gates)) {
        const values = runs.map(run => run.categories[category]?.score);
        assert.ok(values.every(Number.isFinite), `${current}: missing ${category} score`);
        medians[category] = 100 * values.sort((a, b) => a - b)[1];
        if (medians[category] < minimum) problems.push(`${current}: ${category} ${medians[category]} < ${minimum}`);
      }
      console.log(JSON.stringify(medians));
      if (Object.entries(gates).some(([key, minimum]) => medians[key] < minimum)) {
        const label = `lighthouse-${route.replaceAll('/', '') || 'home'}-${preset}`;
        for (const [index, run] of runs.entries()) await report(`${label}-${index + 1}`, run);
      }
    }
  }
}

try {
  assert.equal(ids.length, 16);
  await start();
  if (!flags['lighthouse-only']) {
    browser = await chromium.launch({ executablePath: chromePath });
    current = 'HTTP routes and headers';
    await httpChecks();
    current = 'Reading with scripts off';
    await staticReading();
    current = 'Narrow layout and reduced motion';
    await narrowReading();
    current = 'Touch navigation';
    await swipe();
    for (const theme of ['light', 'dark']) await themePages(theme);
    await browser.close();
    browser = undefined;
  }
  if (!flags['skip-lighthouse']) await scores();
  problems.push(...runtimeErrors);
  if (problems.length) throw Error(problems.join('\n'));
  console.log('All selected audit checks passed.');
} catch (error) {
  await report('audit-failure', { check: current, error: error.stack, problems, runtimeErrors, workerLog });
  throw error;
} finally {
  await shutdown();
}
