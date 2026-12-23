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
    response.writeHead(200, { 'Content-Type': types[path.extname(target)] ?? 'application/octet-stream' });
    response.end(await readFile(target));
  } catch {
    if (!response.headersSent) response.writeHead(404);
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

async function inspect(page, route) {
  await page.evaluate(async ({ route, canonical }) => {
    const article = route === 'talk' ? document.querySelector('.talk') : document.querySelector('.paper-reader');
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
    const active = rect => rect.width > 0 && rect.height > 0;
    function inspectBox(node, bounds, label, vertical) {
      function outside(rect) {
        return active(rect) && (rect.left < bounds.left - 2 || rect.right > bounds.right + 2 ||
          (vertical && (rect.top < bounds.top - 2 || rect.bottom > bounds.bottom + 2)));
      }
      for (const el of node.querySelectorAll('figure,img,svg,table,pre,.deck-card,.block-chart,.slide-band')) {
        if (outside(el.getBoundingClientRect())) throw Error(`${label}: ${el.localName} exceeds the print area.`);
      }
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      while (walker.nextNode()) {
        const text = walker.currentNode;
        if (!text.textContent.trim() || text.parentElement?.closest('annotation,script,style')) continue;
        range.selectNodeContents(text);
        if ([...range.getClientRects()].some(outside)) {
          throw Error(`${label}: text exceeds the print area: ${text.textContent.trim().slice(0, 70)}`);
        }
      }
    }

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
        inspectBox(frame, rect, slide.id, true);
        const foot = frame.querySelector('.slide-foot').getBoundingClientRect();
        const evidence = frame.querySelector('.slide-evidence');
        for (const el of evidence.querySelectorAll('p,h3,svg,img,figcaption,li,table,pre,.slide-band,.cover-object')) {
          const box = el.getBoundingClientRect();
          if (active(box) && box.bottom > foot.top - 1) throw Error(`${slide.id}: ${el.localName} overlaps the footer`);
        }
      });
    } else {
      const sections = article.querySelectorAll('.paper-part');
      if (sections.length !== 7 || article.querySelectorAll('.paper-inset').length !== 5) {
        throw Error('Expected seven paper sections and five figure plates');
      }
      inspectBox(article, { left: 0, right: innerWidth }, 'Paper', false);
      const printableHeight = (297 - 17 - 18) * 96 / 25.4;
      for (const el of article.querySelectorAll('table,figure,.paper-scroll,.paper-inset,.paper-cam,pre')) {
        if (el.getBoundingClientRect().height > printableHeight - 1) {
          throw Error(`Paper: ${el.id || el.localName} is taller than an A4 print area`);
        }
        if (getComputedStyle(el).breakInside !== 'avoid') throw Error(`Paper: missing page-break protection on ${el.id || el.localName}`);
      }
    }
  }, { route, canonical });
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
    page.on('response', response => {
      if (response.status() >= 400) failures.push(`${response.status()} ${response.url()}`);
    });
    page.on('requestfailed', request => {
      if (request.failure()?.errorText !== 'net::ERR_ABORTED') failures.push(`Failed request ${request.url()}`);
    });

    await page.emulateMedia({ media: 'print', colorScheme: 'light' });
    const response = await page.goto(`${origin}/${route}/`, { waitUntil: 'load' });
    if (!response?.ok()) throw Error(`Cannot load dist/${route}/index.html`);
    await inspect(page, route);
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
    pdf.setKeywords(['Cats and dogs', 'PyTorch', 'ResNet18', 'Grad-CAM']);
    const bytes = await pdf.save();
    const check = await PDFDocument.load(bytes, { updateMetadata: false });
    assert.equal(check.getAuthor(), author, `${route}: incorrect author metadata`);
    for (const key of ['StructTreeRoot', 'Outlines']) {
      assert.ok(check.catalog.lookup(PDFName.of(key)), `${route}: missing PDF ${key}`);
    }
    const count = check.getPageCount();
    if (talk) assert.equal(count, 16, `Talk: expected 16 landscape pages, got ${count}`);
    else assert.ok(count >= 2 && count <= 32, `Paper: unexpected pagination (${count} pages). Check the A4 layout.`);
    const [w, h] = talk ? [960, 540] : [595.28, 841.89];
    check.getPages().forEach((sheet, i) => {
      const { width, height } = sheet.getSize();
      assert.ok(Math.abs(width - w) < 2 && Math.abs(height - h) < 2,
        `${route} page ${i + 1}: expected ${w} × ${h} pt, got ${width} × ${height} pt`);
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
  const talk = await render(browser, origin, 'talk');
  const paper = await render(browser, origin, 'paper');
  for (const [folder, result] of [['talk', talk], ['paper', paper], ['downloads', talk]]) {
    await publish(folder, result.filename, result.bytes);
    console.log(`Built dist/${folder}/${result.filename} (${result.count} pages)`);
  }
} finally {
  try { await browser?.close(); } finally {
    server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  }
}
