import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { PDFDocument } from 'pdf-lib';
import { slides } from '../src/data/slides.ts';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const filename = 'cats-and-dogs-talk.pdf';
const mime = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
}));

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    const name = decodeURIComponent(url.pathname);
    if (name.includes('\\') || name.includes('\0')) throw Error('Invalid path');
    let target = path.resolve(dist, `.${name}`);
    const relative = path.relative(dist, target);
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('Invalid path');
    if ((await stat(target)).isDirectory()) target = path.join(target, 'index.html');
    const bytes = await readFile(target);
    response.writeHead(200, { 'Content-Type': mime.get(path.extname(target)) ?? 'application/octet-stream' });
    response.end(bytes);
  } catch {
    response.writeHead(404);
    response.end();
  }
});

async function publish(directory, bytes) {
  const folder = path.join(dist, directory);
  await mkdir(folder, { recursive: true });
  const target = path.join(folder, filename);
  const temp = `${target}.${process.pid}.tmp`;
  try {
    await writeFile(temp, bytes, { flag: 'wx' });
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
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
  const page = await browser.newPage({
    javaScriptEnabled: false,
    colorScheme: 'light',
    viewport: { width: 1280, height: 720 },
    serviceWorkers: 'block',
  });
  const errors = [];
  await page.route(/^https?:/, async route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    errors.push(`Remote print resource ${route.request().url()}`);
    return route.abort();
  });
  page.on('response', response => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  page.on('requestfailed', request => {
    if (request.failure()?.errorText !== 'net::ERR_ABORTED') errors.push(`Failed request ${request.url()}`);
  });
  await page.emulateMedia({ media: 'print' });
  await page.goto(`${origin}/talk/`, { waitUntil: 'load' });
  const ids = slides.map(slide => `s-${slide.id}`);
  assert.equal(ids.length, 16);
  await page.evaluate(async expected => {
    const slides = [...document.querySelectorAll('section[id]')].filter(el => expected.includes(el.id));
    if (slides.map(el => el.id).join() !== expected.join()) throw Error('Check the printed slide order.');
    if (!slides.some(slide => slide.querySelector('img, image'))) throw Error('Missing talk images.');
    for (const img of document.images) img.loading = 'eager';
    await Promise.all([...document.images].map(async img => {
      try {
        await img.decode();
        if (!img.naturalWidth) throw Error();
      } catch {
        throw Error(`Cannot print image ${img.currentSrc || img.src}`);
      }
    }));
    await document.fonts.ready;
    for (const slide of slides) {
      const box = slide.getBoundingClientRect();
      if (Math.abs(box.width - 1280) > 2 || Math.abs(box.height - 720) > 2) {
        throw Error(`Check the print size of ${slide.id}: ${box.width} x ${box.height}`);
      }
      const walker = document.createTreeWalker(slide, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      while (walker.nextNode()) {
        if (!walker.currentNode.textContent.trim()) continue;
        range.selectNodeContents(walker.currentNode);
        for (const rect of range.getClientRects()) {
          if (rect.width && rect.height && (rect.bottom > box.bottom + 2 || rect.right > box.right + 2 ||
              rect.top < box.top - 2 || rect.left < box.left - 2)) {
            throw Error(`Text exceeds the page on ${slide.id}: ${range.toString().slice(0, 80)}`);
          }
        }
      }
    }
  }, ids);
  const raw = await page.pdf({
    preferCSSPageSize: true,
    printBackground: true,
    displayHeaderFooter: false,
    timeout: 60_000,
  });
  assert.deepEqual(errors, [], 'A print resource failed.');
  const doc = await PDFDocument.load(raw);
  doc.setTitle('Cats and dogs in 16 slides');
  doc.setAuthor('Prashansa Tuladhar');
  doc.setCreator('Prashansa Tuladhar');
  const bytes = await doc.save();
  const check = await PDFDocument.load(bytes, { updateMetadata: false });
  assert.equal(check.getPageCount(), 16, 'Expected 16 PDF pages.');
  for (const [i, page] of check.getPages().entries()) {
    const { width, height } = page.getMediaBox();
    assert.ok(Math.abs(width - 960) <= 1 && Math.abs(height - 540) <= 1,
      `PDF page ${i + 1} has size ${width} x ${height} pt.`);
  }
  await publish('talk', bytes);
  await publish('downloads', bytes);
  console.log(`Built dist/talk/${filename} with 16 pages.`);
} finally {
  try {
    await browser?.close();
  } finally {
    server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  }
}
