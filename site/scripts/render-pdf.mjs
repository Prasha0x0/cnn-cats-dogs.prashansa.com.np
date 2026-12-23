import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { PDFDocument, PDFName } from 'pdf-lib';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const canonical = 'https://cnn-cats-dogs.prashansa.com.np';
const author = 'Prashansa Tuladhar';
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.avif': 'image/avif', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

const server = createServer(async (request, response) => {
  try {
    const name = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (name.includes('\\') || name.includes('\0')) throw Error('Invalid path');
    let target = path.resolve(dist, `.${name}`);
    const relative = path.relative(dist, target);
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('Invalid path');
    if ((await stat(target)).isDirectory()) target = path.join(target, 'index.html');
    const bytes = await readFile(target);
    response.writeHead(200, { 'Content-Type': types[path.extname(target)] ?? 'application/octet-stream' });
    response.end(bytes);
  } catch {
    response.writeHead(404);
    response.end();
  }
});

async function publish(folder, name, bytes) {
  const directory = path.join(dist, folder);
  await mkdir(directory, { recursive: true });
  const target = path.join(directory, name);
  const temp = `${target}.${process.pid}.tmp`;
  try {
    await writeFile(temp, bytes, { flag: 'wx' });
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
}

async function checkSlideGeometry(frame, label) {
  const box = frame.getBoundingClientRect();
  const epsilon = 2;
  const heading = frame.querySelector('.slide-heading');
  const evidence = frame.querySelector('.slide-evidence');
  const foot = frame.querySelector('.slide-foot');
  const leaves = [];
  const range = document.createRange();
  const walker = document.createTreeWalker(frame, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode;
    if (!text.textContent.trim() || text.parentElement?.closest('svg,script,style')) continue;
    range.selectNodeContents(text);
    for (const rect of range.getClientRects()) {
      if (rect.width && rect.height) leaves.push({ rect, node: text.parentElement });
    }
  }
  for (const node of frame.querySelectorAll('img,svg')) {
    const rect = node.getBoundingClientRect();
    if (rect.width && rect.height) leaves.push({ rect, node });
  }

  function fail(reason, node) {
    throw Error(`${label} · ${frame.id}: ${reason} (${node.localName} ${node.textContent.trim().slice(0, 45)})`);
  }
  for (const { rect, node } of leaves) {
    if (rect.left < box.left - epsilon || rect.right > box.right + epsilon ||
        rect.top < box.top - epsilon || rect.bottom > box.bottom + epsilon) fail('content exceeds the slide', node);
    if (evidence.contains(node) && rect.bottom > foot.getBoundingClientRect().top + epsilon) fail('content overlaps the footer', node);
    const card = node.closest('.deck-card,.answer-field,.block-chart,.filter-demo');
    if (card && rect.bottom > card.getBoundingClientRect().bottom + epsilon) fail('content extends below its panel', node);
  }

  const band = frame.querySelector('.slide-band,.closing-link');
  if (band) {
    const top = band.getBoundingClientRect().top;
    for (const { rect, node } of leaves) {
      if (evidence.contains(node) && !band.contains(node) && rect.bottom > top + epsilon) fail('content overlaps the closing band', node);
    }
    for (const total of frame.querySelectorAll('tfoot')) {
      if (total.getBoundingClientRect().bottom > top - 1) fail('total row meets the closing band', total);
    }
  }

  // Compare visible text and graphics. Text ranges from the same element
  // and inline emphasis can share a line box at a typographic boundary.
  for (let i = 0; i < leaves.length; i++) {
    const a = leaves[i];
    for (const b of leaves.slice(i + 1)) {
      if (a.node.contains(b.node) || b.node.contains(a.node)) continue;
      if (a.node.closest('.plate-image') && a.node.closest('.plate-image') === b.node.closest('.plate-image')) continue;
      const w = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
      const h = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
      if (w > epsilon && h > Math.max(epsilon, Math.min(a.rect.height, b.rect.height) * .24)) {
        fail(`overlaps ${b.node.localName} ${b.node.textContent.trim().slice(0, 32)}`, a.node);
      }
    }
  }
  if (!heading.querySelector('h2')) throw Error(`${label}: missing slide heading`);
}

async function checkPresentation(browser, origin) {
  const page = await browser.newPage({ reducedMotion: 'reduce', serviceWorkers: 'block' });
  try {
    await page.goto(`${origin}/talk/`);
    await page.locator('.talk-ready').waitFor();
    await page.evaluate(async () => {
      for (const img of document.images) img.loading = 'eager';
      await Promise.all([document.fonts.ready, ...Array.from(document.images, img => img.decode())]);
    });
    const frames = page.locator('.talk-stack > .talk-slide:not([hidden]) .talk-frame');
    const ticks = page.locator('[data-tick]');
    assert.equal(await ticks.count(), 16, 'Expected 16 slide links.');

    async function inspectScreen(label, phone) {
      for (let i = 0; i < 16; i++) {
        await ticks.nth(i).click();
        await frames.evaluate(checkSlideGeometry, label);
        if (!phone) {
          const fits = await frames.evaluate(frame => {
            const r = frame.getBoundingClientRect();
            const stage = document.querySelector('.talk-stack').getBoundingClientRect();
            return Math.abs(r.width / r.height - 16 / 9) < .002 &&
              r.left >= -1 && r.right <= innerWidth + 1 &&
              r.top >= Math.max(0, stage.top) - 1 && r.bottom <= Math.min(innerHeight, stage.bottom) + 1;
          });
          assert.ok(fits, `${label}: slide ${i + 1} is outside the presentation area.`);
        }
      }
    }

    for (const [width, height] of [[1280,720],[1440,900],[1920,1080]]) {
      await page.setViewportSize({ width, height });
      await inspectScreen(`${width} × ${height}`, false);
      await page.locator('[data-action="full"]').click();
      await page.waitForFunction(() => document.fullscreenElement === document.querySelector('.talk'));
      await inspectScreen(`${width} × ${height}, full screen`, false);
      await page.locator('[data-action="full"]').click();
      await page.waitForFunction(() => document.fullscreenElement === null);
    }

    for (const width of [320,390]) {
      await page.setViewportSize({ width, height: 844 });
      const toolbar = await page.locator('.talk-toolbar').evaluate(el => {
        const buttons = [...el.querySelectorAll('button,a')].map(node => node.getBoundingClientRect());
        const rows = new Set(buttons.map(r => Math.round(r.top)));
        return { rows: rows.size, fits: buttons.every(r => r.left >= -1 && r.right <= innerWidth + 1) };
      });
      assert.ok(toolbar.rows <= 2 && toolbar.fits, `Talk controls at ${width}px need ${toolbar.rows} rows or exceed the viewport.`);
      await inspectScreen(`Phone ${width}px`, true);
    }
  } finally {
    await page.close();
  }
}

async function inspectPrint(page, route) {
  await page.evaluate(async ({ route, canonical }) => {
    const article = document.querySelector(route === 'talk' ? '.talk' : '.paper-reader');
    if (!article) throw Error(`Missing ${route} content`);
    for (const link of article.querySelectorAll('a[href]')) {
      const url = new URL(link.href);
      if (url.origin === location.origin && (url.pathname !== location.pathname || !url.hash)) {
        link.href = canonical + url.pathname + url.search + url.hash;
      }
    }
    for (const img of document.images) img.loading = 'eager';
    await Promise.all(Array.from(document.images, async img => {
      try { await img.decode(); } catch { throw Error(`Cannot decode ${img.currentSrc || img.src}`); }
    }));
    await document.fonts.ready;

    if (route === 'talk') {
      const slides = [...article.querySelectorAll('.talk-stack > [data-slide]')];
      if (slides.length !== 16) throw Error(`Expected 16 slides, found ${slides.length}`);
      slides.forEach((slide, i) => {
        if (slide.id !== `slide-${i + 1}`) throw Error(`Unexpected slide order at ${slide.id}`);
        const frame = slide.querySelector('.talk-frame');
        if (frame?.id !== `s-${slide.dataset.slide}`) throw Error(`Missing named anchor on ${slide.id}`);
        const rect = frame.getBoundingClientRect();
        if (Math.abs(rect.width - 1280) > 1 || Math.abs(rect.height - 720) > 1) {
          throw Error(`${slide.id} measures ${rect.width} × ${rect.height} CSS pixels`);
        }
      });
    } else {
      if (article.querySelectorAll('.paper-part').length !== 7 || article.querySelectorAll('.paper-inset').length !== 5) {
        throw Error('Expected seven paper sections and five figure plates');
      }
      const outside = rect => rect.width && rect.height && (rect.left < -2 || rect.right > innerWidth + 2);
      for (const node of article.querySelectorAll('figure,img,svg,table,pre')) {
        if (outside(node.getBoundingClientRect())) throw Error(`Paper: ${node.localName} exceeds the print width.`);
      }
      const range = document.createRange();
      const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const text = walker.currentNode;
        if (!text.textContent.trim() || text.parentElement?.closest('annotation,script,style')) continue;
        range.selectNodeContents(text);
        if ([...range.getClientRects()].some(outside)) throw Error(`Paper: text exceeds the print area: ${text.textContent.trim().slice(0,70)}`);
      }
      const printableHeight = (297 - 17 - 18) * 96 / 25.4;
      for (const el of article.querySelectorAll('table,figure,.paper-scroll,.paper-inset,.paper-cam,pre,.repeat-note')) {
        if (el.getBoundingClientRect().height > printableHeight - 1) throw Error(`Paper: ${el.id || el.localName} exceeds the A4 print height`);
        if (getComputedStyle(el).breakInside !== 'avoid') throw Error(`Paper: missing page-break protection on ${el.id || el.localName}`);
      }
    }
  }, { route, canonical });
  if (route === 'talk') {
    for (const frame of await page.locator('.talk-stack .talk-frame').all()) {
      await frame.evaluate(checkSlideGeometry, 'Print');
    }
  }
}

async function render(browser, origin, route) {
  const talk = route === 'talk';
  const page = await browser.newPage({
    javaScriptEnabled: false, serviceWorkers: 'block', colorScheme: 'light',
    viewport: talk ? { width: 1280, height: 720 } : { width: Math.floor((210 - 32) * 96 / 25.4), height: 1123 },
  });
  try {
    const failures = [];
    await page.route(/^https?:/, async request => {
      if (new URL(request.request().url()).origin === origin) return request.continue();
      failures.push(`Remote resource ${request.request().url()}`);
      return request.abort();
    });
    page.on('response', response => { if (response.status() >= 400) failures.push(`${response.status()} ${response.url()}`); });
    page.on('requestfailed', request => {
      if (request.failure()?.errorText !== 'net::ERR_ABORTED') failures.push(`Failed request ${request.url()}`);
    });
    await page.emulateMedia({ media: 'print', colorScheme: 'light' });
    const response = await page.goto(`${origin}/${route}/`, { waitUntil: 'load' });
    if (!response?.ok()) throw Error(`Cannot load dist/${route}/index.html`);
    await inspectPrint(page, route);
    const raw = await page.pdf({
      preferCSSPageSize: true, printBackground: true, tagged: true, outline: true,
      displayHeaderFooter: false, timeout: 60_000,
    });
    assert.deepEqual(failures, [], `${route}: a print resource failed: ${failures.join(', ')}`);
    const pdf = await PDFDocument.load(raw, { updateMetadata: false });
    pdf.setTitle(talk ? 'Cats and dogs in 16 slides' : 'Cats vs dogs: a scratch CNN and ResNet18 transfer learning', { showInWindowTitleBar: true });
    pdf.setAuthor(author);
    pdf.setCreator(author);
    pdf.setSubject(talk ? 'A comparison of two PyTorch classifiers on the same test photos' : 'Methods, test counts, Grad-CAM maps and limitations of one training run');
    pdf.setKeywords(['Cats and dogs','PyTorch','ResNet18','Grad-CAM']);
    const bytes = await pdf.save();
    const check = await PDFDocument.load(bytes, { updateMetadata: false });
    assert.equal(check.getAuthor(), author, `${route}: incorrect author metadata`);
    for (const key of ['StructTreeRoot','Outlines']) assert.ok(check.catalog.lookup(PDFName.of(key)), `${route}: missing PDF ${key}`);
    const count = check.getPageCount();
    if (talk) assert.equal(count, 16, `Talk: expected 16 landscape pages, got ${count}`);
    else assert.ok(count >= 2 && count <= 32, `Paper: unexpected pagination (${count} pages). Check the A4 layout.`);
    const [w,h] = talk ? [960,540] : [595.28,841.89];
    check.getPages().forEach((sheet, i) => {
      const { width,height } = sheet.getSize();
      assert.ok(Math.abs(width-w) < 2 && Math.abs(height-h) < 2,
        `${route} page ${i+1}: expected ${w} × ${h} pt, got ${width} × ${height} pt`);
    });
    return { bytes, count, filename: `cats-and-dogs-${route}.pdf` };
  } finally {
    await page.close();
  }
}

let browser;
try {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ executablePath: chromium.executablePath() });
  await checkPresentation(browser, origin);
  const talk = await render(browser, origin, 'talk');
  const paper = await render(browser, origin, 'paper');
  for (const [folder,result] of [['talk',talk],['paper',paper],['downloads',talk]]) {
    await publish(folder, result.filename, result.bytes);
    console.log(`Built dist/${folder}/${result.filename} (${result.count} pages)`);
  }
} finally {
  try { await browser?.close(); } finally {
    server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  }
}
