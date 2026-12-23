import { mkdir, rename, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { withBrowser } from './preview.mjs';

const folder = new URL('../src/assets/scene/film/', import.meta.url);
const presets = [
  { name: 'wide', width: 1920, height: 1200, output: [1320, 1000] },
  { name: 'tall', width: 540, height: 1000, output: [960, 800] },
];

await mkdir(folder, { recursive: true });
await withBrowser(async (origin, browser) => {
  const images = [];
  for (const { name, width, height, output } of presets) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    try {
      await page.goto(`${origin}/?film=0`, { waitUntil: 'load' });
      await page.waitForSelector('#film .film-art[data-live]', { timeout: 60000 });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await window.__film.seek(0);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      const title = page.locator('.film-cue[data-cue="0"] .film-title');
      if (!(await title.isVisible()) || await title.textContent() !== 'Cat or dog?') {
        throw Error('The opening title is missing.');
      }
      await page.locator('.film-poster').evaluateAll(nodes => nodes.forEach(node => node.remove()));
      // The live title also serves as the poster title at every viewport width.
      const png = await page.locator('#film .film-scene').screenshot({ animations: 'disabled' });
      let encoded;
      for (const quality of [92, 87, 82, 76, 68, 60, 50, 40, 30, 20, 10, 1]) {
        const bytes = await sharp(png).resize(output[0], output[1], { fit: 'fill' })
          .webp({ quality, effort: 6 }).toBuffer();
        if (bytes.length < 70000) { encoded = bytes; break; }
      }
      if (!encoded) throw Error(`The ${name} poster exceeds 70 KB.`);
      images.push({ name, encoded });
    } finally {
      await page.close();
    }
  }
  for (const { name, encoded } of images) {
    const temp = new URL(`.film-${name}.${process.pid}.tmp`, folder);
    await writeFile(temp, encoded);
    await rename(temp, new URL(`film-${name}.webp`, folder));
    console.log(`${name}: ${encoded.length} bytes`);
  }
}, ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']);
