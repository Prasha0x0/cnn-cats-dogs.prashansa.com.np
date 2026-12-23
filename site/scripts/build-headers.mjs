import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';

const site = fileURLToPath(new URL('../', import.meta.url));
const cache = '  Cache-Control: public, max-age=0, must-revalidate';

function inspect(node, source, filename, hashes) {
  for (const { name, value } of node.attrs ?? []) {
    if (name === 'style' || /^on/i.test(name) ||
        /^javascript:/i.test(value.replace(/[\u0000-\u0020]/g, ''))) {
      throw Error(`${filename}: forbidden attribute ${name}`);
    }
  }
  if (node.tagName === 'style') throw Error(`${filename}: inline stylesheet`);
  if (node.tagName === 'script' && !node.attrs.some(attr => attr.name === 'src')) {
    const type = node.attrs.find(attr => attr.name === 'type')?.value;
    if (type !== 'application/ld+json') throw Error(`${filename}: inline script`);
    const { startTag, endTag } = node.sourceCodeLocation;
    const json = source.slice(startTag.endOffset, endTag.startOffset);
    JSON.parse(json);
    hashes.add(`'sha256-${createHash('sha256').update(json).digest('base64')}'`);
  }
  for (const child of node.childNodes ?? []) inspect(child, source, filename, hashes);
  if (node.content) inspect(node.content, source, filename, hashes);
}

export async function buildHeaders(dist, template) {
  const paths = new Set();
  const hashes = new Set();

  async function scan(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const filename = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (filename !== path.join(dist, '_astro')) await scan(filename);
      } else if (entry.isFile() && entry.name !== '_headers') {
        const url = '/' + path.relative(dist, filename).split(path.sep).join('/');
        paths.add(url.replace(/\/index\.html$/, '/'));
        if (url.endsWith('.html')) {
          const source = await readFile(filename, 'utf8');
          inspect(parse(source, { sourceCodeLocationInfo: true }), source, filename, hashes);
        }
      }
    }
  }

  await scan(dist);
  for (const section of ['paper', 'talk']) {
    const url = `/${section}/cats-and-dogs-${section}.pdf`;
    if (!paths.has(url)) throw Error(`PDF build did not produce ${url}`);
  }
  if (!template.includes(cache + '\n') || !template.includes("script-src 'self';")) {
    throw Error('Check the cache and script rules in public/_headers.');
  }
  const policy = template.replace(cache + '\n', '').replace(
    "script-src 'self';", ["script-src 'self'", ...[...hashes].sort()].join(' ') + ';',
  );
  const rules = [...paths].sort().map(url => `${url}\n${cache}\n`);
  await writeFile(path.join(dist, '_headers'), [policy, ...rules].join('\n'), 'utf8');
}

if (import.meta.main) {
  await buildHeaders(path.join(site, 'dist'), await readFile(path.join(site, 'public/_headers'), 'utf8'));
}
