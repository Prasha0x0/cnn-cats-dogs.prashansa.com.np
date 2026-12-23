import { mkdir, rename, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { withBrowser } from './preview.mjs';

// One transparent poster serves both themes. The script captures the opening frame on the light
// and on the dark ground. The difference between the two gives the opacity of each pixel.
const folder = new URL('../src/assets/scene/film/', import.meta.url);
const grounds = { light: [0xf8, 0xf4, 0xea], dark: [0x14, 0x1a, 0x21] };
const presets = [
  { name: 'wide', width: 1920, height: 1200, output: [1320, 1000] },
  { name: 'tall', width: 540, height: 1000, output: [960, 800] },
];

async function capture(browser, origin, { width, height, output }, colorScheme) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1, colorScheme });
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
    const png = await page.locator('#film .film-scene').screenshot({ animations: 'disabled' });
    return await sharp(png).resize(output[0], output[1], { fit: 'fill' }).removeAlpha().raw().toBuffer();
  } finally {
    await page.close();
  }
}

function matte(light, dark, pixels) {
  const out = Buffer.alloc(pixels * 4);
  for (let i = 0; i < pixels; i++) {
    let through = 0;
    for (let c = 0; c < 3; c++) {
      through += (light[i * 3 + c] - dark[i * 3 + c]) / (grounds.light[c] - grounds.dark[c]) / 3;
    }
    const alpha = Math.max(0, Math.min(1, 1 - through));
    if (alpha < .012) continue;
    for (let c = 0; c < 3; c++) {
      const value = (dark[i * 3 + c] - (1 - alpha) * grounds.dark[c]) / alpha;
      out[i * 4 + c] = Math.max(0, Math.min(255, Math.round(value)));
    }
    out[i * 4 + 3] = Math.round(alpha * 255);
  }
  return out;
}

await mkdir(folder, { recursive: true });
await withBrowser(async (origin, browser) => {
  for (const preset of presets) {
    const [width, height] = preset.output;
    const [light, dark] = await Promise.all([
      capture(browser, origin, preset, 'light'), capture(browser, origin, preset, 'dark'),
    ]);
    const image = sharp(matte(light, dark, width * height), { raw: { width, height, channels: 4 } });
    let encoded;
    for (const quality of [90, 84, 76, 68, 60, 50, 40, 30, 20]) {
      const bytes = await image.clone().webp({ quality, alphaQuality: 90, effort: 6 }).toBuffer();
      if (bytes.length < 90000) { encoded = bytes; break; }
    }
    if (!encoded) throw Error(`The ${preset.name} poster exceeds 90 KB.`);
    const temp = new URL(`.film-${preset.name}.${process.pid}.tmp`, folder);
    await writeFile(temp, encoded);
    await rename(temp, new URL(`film-${preset.name}.webp`, folder));
    console.log(`${preset.name}: ${encoded.length} bytes`);
  }
}, ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']);
