import { readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const template = await readFile(new URL('../public/_headers', import.meta.url), 'utf8');
const init = await readFile(new URL('../public/theme-init.js', import.meta.url), 'utf8');
const hashes = new Set();
const paths = new Set();
function inspect(node, source, file) {
  for (const {name, value} of node.attrs ?? []) {
    if (name === 'style' || /^on/i.test(name) || /^javascript:/i.test(value.replace(/[\u0000-\u0020]/g,'')))
      throw Error(file + ': forbidden attribute ' + name);
  }
  if (node.tagName === 'style') throw Error(file + ': inline stylesheet');
  if (node.tagName === 'script' && !node.attrs.some(a => a.name === 'src')) {
    const loc = node.sourceCodeLocation;
    const bytes = source.slice(loc.startTag.endOffset, loc.endTag.startOffset);
    const type = node.attrs.find(a => a.name === 'type')?.value;
    if (type !== 'application/ld+json' && bytes !== init) throw Error(file + ': unexpected inline script');
    hashes.add("'sha256-" + createHash('sha256').update(bytes).digest('base64') + "'");
  }
  for (const child of node.childNodes ?? []) inspect(child,source,file);
  if (node.content) inspect(node.content,source,file);
}
async function scan(dir) {
  for (const entry of await readdir(dir, {withFileTypes:true})) {
    const file = join(dir,entry.name);
    if (entry.isDirectory()) { if (entry.name !== '_astro') await scan(file); continue; }
    const path = '/' + relative(dist,file);
    if (path === '/_headers') continue;
    paths.add(path.replace(/index\.html$/, ''));
    if (path.endsWith('.html')) {
      const source = await readFile(file,'utf8');
      inspect(parse(source,{sourceCodeLocationInfo:true}),source,file);
    }
  }
}
await scan(dist);
const revalidate = '  Cache-Control: public, max-age=0, must-revalidate';
const policy = template.replace(revalidate + '\n','')
  .replace("script-src 'self';", ["script-src 'self'", ...[...hashes].sort()].join(' ') + ';');
await writeFile(join(dist,'_headers'), policy + '\n' + [...paths].sort().map(p => p + '\n' + revalidate + '\n').join('\n'));
console.log('Built headers for ' + paths.size + ' stable paths and ' + hashes.size + ' script hashes.');
