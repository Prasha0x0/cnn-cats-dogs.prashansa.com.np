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
const card = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">' +
  '<rect width="1200" height="630" fill="#1f2a33"/><g transform="translate(1028 55) scale(1.6)">' + mark.replace(/<\/?svg[^>]*>/g,'') + '</g>' +
  lettering(display,'Cats and dogs',62,150,92,'#fbebd3') +
  lettering(ui,'451 vs 566 right out of 600',66,222,37,'#ffffff') +
  lettering(ui,'Scratch CNN',66,330,27,'#cdd7df') + '<rect x="300" y="309" width="564" height="24" fill="#a9b6c2"/>' +
  lettering(ui,'451',880,331,27,'#cdd7df') + lettering(ui,'ResNet18',66,407,27,'#ffce80') +
  '<rect x="300" y="386" width="708" height="24" fill="#f1b34f"/>' + lettering(ui,'566',1024,408,27,'#ffce80') +
  '<path d="M65 504H1135" stroke="#687580"/>' + lettering(ui,'cnn-cats-dogs.prashansa.com.np',66,565,24,'#fafaf6') + '</svg>';
await sharp(Buffer.from(card)).png().toFile(join(pub,'og.png'));
console.log('Prepared 5 originals, 38 measured crops, the edge example, 4 font notices and 2 icons/cards.');
