// Use --external-list to also write reports/external-urls.txt for Lychee.
import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';
import { chromium } from 'playwright';

const site = fileURLToPath(new URL('../', import.meta.url));
const dist = path.join(site, 'dist');
const origin = 'https://cnn-cats-dogs.prashansa.com.np';
const routes = ['/', '/about/', '/lab/', '/paper/', '/talk/'];
const files = new Set();
const documents = new Map();
const external = new Set();
const errors = [];

async function scan(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) await scan(file);
    if (entry.isFile()) files.add('/' + path.relative(dist, file).split(path.sep).join('/'));
  }
}

function* elements(node) {
  if (node.tagName) yield node;
  for (const child of node.childNodes ?? []) yield* elements(child);
}

// A data URL can contain commas. A descriptor ends at the next comma.
function* candidates(value) {
  let offset = 0;
  while (offset < value.length) {
    const separator = /^[,\s]+/.exec(value.slice(offset));
    if (separator) offset += separator[0].length;
    const token = /^\S+/.exec(value.slice(offset))?.[0];
    if (!token) break;
    offset += token.length;
    yield token.replace(/,+$/, '');
    if (token.endsWith(',')) continue;
    const comma = value.indexOf(',', offset);
    offset = comma < 0 ? value.length : comma + 1;
  }
}

await scan(dist);
for (const file of [...files].filter(name => name.endsWith('.html'))) {
  const route = file.replace(/\/index\.html$/, '/');
  const source = await readFile(path.join(dist, file), 'utf8');
  const doc = { route, ids: new Set(), anchors: new Set(), refs: [], canonicals: [], noindex: false };
  documents.set(file, doc);
  for (const el of elements(parse(source))) {
    const attrs = Object.fromEntries(el.attrs.map(a => [a.name, a.value]));
    if ('id' in attrs) {
      if (doc.ids.has(attrs.id) || !attrs.id) errors.push(`${file}: duplicate or empty id "${attrs.id}"`);
      doc.ids.add(attrs.id);
    }
    if (el.tagName === 'a' && attrs.name) doc.anchors.add(attrs.name);
    if (el.tagName === 'base' && 'href' in attrs) errors.push(`${file}: base URL conflicts with the site policy`);
    if (el.tagName === 'link' && attrs.rel?.toLowerCase().split(/\s+/).includes('canonical')) {
      doc.canonicals.push(attrs.href);
    }
    if (el.tagName === 'meta' && attrs.name?.toLowerCase() === 'robots') {
      doc.noindex ||= /\bnoindex\b/i.test(attrs.content);
    }
    for (const key of ['href', 'src', 'action', 'formaction', 'poster', 'cite']) {
      if (key in attrs) doc.refs.push(attrs[key]);
    }
    if (el.tagName === 'object' && attrs.data) doc.refs.push(attrs.data);
    if (['og:image', 'og:url', 'twitter:image'].includes(attrs.property ?? attrs.name)) doc.refs.push(attrs.content);
    for (const key of ['srcset', 'imagesrcset']) {
      if (attrs[key]) doc.refs.push(...candidates(attrs[key]));
    }
  }
  if (file === '/404.html') {
    if (!doc.noindex || doc.canonicals.length) errors.push(`${file}: check noindex and canonical`);
  } else if (doc.canonicals.length !== 1 || doc.canonicals[0] !== origin + route || doc.noindex) {
    errors.push(`${file}: expected one indexable canonical at ${origin}${route}`);
  }
}

for (const [file, doc] of documents) {
  for (const ref of doc.refs) {
    try {
      assert.equal(typeof ref, 'string', 'Missing URL');
      const url = new URL(ref, origin + doc.route);
      if (['mailto:', 'tel:', 'blob:', 'data:'].includes(url.protocol)) continue;
      assert.ok(['http:', 'https:'].includes(url.protocol), `Unexpected scheme ${url.protocol}`);
      if (url.origin !== origin) {
        assert.notEqual(url.hostname, new URL(origin).hostname, 'Wrong site origin');
        external.add(url.href);
        continue;
      }
      const pathname = decodeURIComponent(url.pathname);
      const target = files.has(pathname) ? pathname : pathname.replace(/\/?$/, '/') + 'index.html';
      assert.ok(files.has(target), 'Missing local file');
      if (!url.hash || !documents.has(target)) continue;
      const fragment = decodeURIComponent(url.hash.slice(1));
      const page = documents.get(target);
      assert.ok(page.ids.has(fragment) || page.anchors.has(fragment) || fragment.toLowerCase() === 'top',
        `Missing fragment in ${target}`);
    } catch (error) {
      errors.push(`${file}: ${JSON.stringify(ref)}: ${error.message}`);
    }
  }
}

for (const route of routes) {
  if (!documents.has(route + 'index.html')) errors.push(`Missing route ${route}`);
}
if (!documents.has('/404.html')) errors.push('Missing /404.html');

const xml = await readFile(path.join(dist, 'sitemap.xml'), 'utf8');
const browser = await chromium.launch({ executablePath: chromium.executablePath() });
try {
  const page = await browser.newPage();
  const locations = await page.evaluate(text => {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const ns = 'http://www.sitemaps.org/schemas/sitemap/0.9';
    const root = doc.documentElement;
    if (root.localName !== 'urlset' || root.namespaceURI !== ns) throw Error('Invalid sitemap root');
    return Array.from(root.children, entry => {
      const loc = [...entry.children].filter(el => el.namespaceURI === ns && el.localName === 'loc');
      if (entry.localName !== 'url' || entry.namespaceURI !== ns || loc.length !== 1) throw Error('Invalid sitemap entry');
      return loc[0].textContent.trim();
    });
  }, xml);
  assert.deepEqual(locations.sort(), routes.map(route => origin + route).sort(), 'Check the sitemap URLs.');
} finally {
  await browser.close();
}

if (errors.length) throw Error(errors.join('\n'));
if (process.argv.includes('--external-list')) {
  assert.ok(external.size, 'Missing external links.');
  await mkdir(path.join(site, 'reports'), { recursive: true });
  await writeFile(path.join(site, 'reports/external-urls.txt'), [...external].sort().join('\n') + '\n', 'utf8');
}
console.log(`Checked ${documents.size} HTML documents and ${files.size} local files.`);
