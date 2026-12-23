import { mkdir, rename, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { withBrowser } from './preview.mjs';

const folder = new URL('../src/assets/scene/film/', import.meta.url);
const presets = [
  { name: 'wide', width: 1920, height: 1280, scale: 1, output: [1920, 1080] },
  { name: 'tall', width: 540, height: 940, scale: 2, output: [1080, 1350] },
];

await mkdir(folder, { recursive: true });
await withBrowser(async (origin, browser) => {
  const images = [];
  for (const { name, width, height, scale, output } of presets) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
    try {
      await page.goto(`${origin}/?film=3`, { waitUntil: 'load' });
      await page.waitForSelector('#film .film-art[data-live]', { timeout: 60000 });
      await page.evaluate(async () => {
        await window.__film.seek(3);
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      // An existing poster may still be fading when the capture starts.
      await page.locator('.film-poster').evaluateAll(nodes => nodes.forEach(node => node.remove()));
      const art = page.locator('#film .film-art');
      const png = await art.screenshot({ animations: 'disabled' });
      const meta = await sharp(png).metadata();
      if (meta.width !== output[0] || meta.height !== output[1]) {
        throw Error(`Unexpected ${name} poster size ${meta.width} x ${meta.height}.`);
      }
      let encoded;
      for (const quality of [90, 84, 78, 70, 60, 50, 40, 30, 20, 10, 1]) {
        const bytes = await sharp(png).webp({ quality, effort: 6 }).toBuffer();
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
