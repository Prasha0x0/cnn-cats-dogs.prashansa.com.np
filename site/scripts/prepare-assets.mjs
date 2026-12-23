import { readFile, writeFile, copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { openSync as openFont } from 'fontkit';
import sharp from 'sharp';
import { applyFilter } from '../src/data/filter.ts';

const site = fileURLToPath(new URL('../', import.meta.url));
const gen = join(site, 'src/assets/generated');
const pub = join(site, 'public');
const fonts = join(site, 'node_modules');
const manifest = JSON.parse(await readFile(new URL('./crops.json', import.meta.url), 'utf8'));
for (const dir of [gen, join(pub, 'originals'), join(pub, 'licences')]) await mkdir(dir, { recursive: true });

const imports = [];
const rows = [];
for (const { id, file, width, height, variants } of manifest) {
  const path = join(site, '../outputs', file);
  const original = await sharp(path).metadata();
  if (original.width !== width || original.height !== height || original.format !== 'png') throw Error('Unexpected source: ' + file);
  await copyFile(path, join(pub, 'originals', file));
  const fields = [];
  for (const [variant, box] of Object.entries({ full: null, ...variants })) {
    const name = 'f' + id + '_' + variant.replaceAll('-', '_');
    const dest = join(gen, name + '.png');
    if (box) {
      const {left, top, width: w, height: h} = box;
      if (!Object.values(box).every(Number.isInteger) || left < 0 || top < 0 || w <= 0 || h <= 0 || left+w > width || top+h > height)
        throw Error('Invalid crop: ' + name);
      await sharp(path).extract(box).png().toFile(dest);
    } else await copyFile(path, dest);
    imports.push('import ' + name + ' from "./' + name + '.png";');
    fields.push(JSON.stringify(variant) + ': ' + name);
  }
  rows.push('  ' + id + ': { ' + fields.join(', ') + ' }');
}
const side = 96;
const pixels = await sharp(join(gen, 'f5_input_1.png')).resize(side, side).removeAlpha().toColourspace('srgb').raw().toBuffer();
const gray = Float64Array.from({ length: side*side }, (_,i) => pixels[3*i]*.2126 + pixels[3*i+1]*.7152 + pixels[3*i+2]*.0722);
const result = applyFilter(gray, side, side, [-1,-1,-1,-1,8,-1,-1,-1,-1], 'absolute');
await sharp(result, {raw:{width:side,height:side,channels:1}}).png().toFile(join(gen, 'edge.png'));
await writeFile(join(gen, 'registry.ts'), imports.join('\n') + '\nexport const imageRegistry = {\n' + rows.join(',\n') +
  '\n} as const;\nexport { default as edgeExample } from "./edge.png";\n');

for (const pack of ['@fontsource-variable/newsreader','@fontsource-variable/manrope','@fontsource/arimo','@fontsource/courier-prime']) {
  await copyFile(join(fonts,pack,'LICENSE'), join(pub,'licences',pack.split('/')[1] + '.txt'));
}
await copyFile(join(fonts,'three/LICENSE'), join(pub,'licences','three.txt'));
const mark = await readFile(join(pub,'favicon.svg'), 'utf8');
await sharp(Buffer.from(mark)).resize(180,180).png().toFile(join(pub,'apple-touch-icon.png'));

// Render local font outlines so social cards do not depend on system fonts.
const display = openFont(join(fonts,'@fontsource-variable/newsreader/files/newsreader-latin-wght-normal.woff2'));
const ui = openFont(join(fonts,'@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2'));
function lettering(face, words, x, y, size, fill) {
  const run = face.layout(words);
  let cursor = 0;
  const paths = run.glyphs.map((glyph,i) => {
    const pos = run.positions[i];
    const path = '<path transform="translate(' + (cursor+pos.xOffset) + ' ' + pos.yOffset + ')" d="' + glyph.path.toSVG() + '"/>';
    cursor += pos.xAdvance;
    return path;
  });
  const scale = size/face.unitsPerEm;
  return '<g fill="' + fill + '" transform="translate(' + x + ' ' + y + ') scale(' + scale + ' ' + -scale + ')">' + paths.join('') + '</g>';
}
// The social card shows the opening scene. Its text sits in the free area at the left.
const scene = await sharp(join(site,'src/assets/scene/posters/pets-wide.webp')).resize(1200,675).extract({ left:0, top:38, width:1200, height:630 }).toBuffer();
const card = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">' +
  '<defs><linearGradient id="s"><stop offset="0" stop-color="#10151c" stop-opacity=".94"/><stop offset=".42" stop-color="#10151c" stop-opacity=".7"/><stop offset=".62" stop-color="#10151c" stop-opacity="0"/></linearGradient></defs>' +
  '<path d="M0 0h1200v630H0z" fill="url(#s)"/>' +
  lettering(display,'Cat or',64,196,122,'#fbf4e4') + lettering(display,'dog?',64,310,122,'#fbf4e4') +
  lettering(ui,'Two models, the same 600 photos',66,378,27,'#e8e0cf') +
  lettering(ui,'Scratch CNN',66,452,25,'#cdd7df') + lettering(ui,'451 right',250,452,25,'#cdd7df') +
  lettering(ui,'ResNet18',66,492,25,'#ffce80') + lettering(ui,'566 right',250,492,25,'#ffce80') +
  '<path d="M66 526H400M66 530H400" stroke="#8b806b"/>' + lettering(ui,'cnn-cats-dogs.prashansa.com.np',66,570,21,'#c9c4b6') + '</svg>';
await sharp(scene).composite([{ input: Buffer.from(card) }]).png({ palette:true, quality:92 }).toFile(join(pub,'og.png'));
console.log('Prepared 5 originals, 38 measured crops, the edge example, 5 licence notices and 2 icons/cards.');
