import { mkdir, rename, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { withBrowser } from './preview.mjs';

const folder = new URL('../src/assets/scene/posters/', import.meta.url);
const states = ['pets', 'photo', 'block1', 'block2', 'block3', 'block4', 'scores', 'answers', 'relief'];
// The tall posters use the phone layout, where the scene sits above the text.
const sizes = { wide: { width: 1600, height: 900 }, tall: { width: 390, height: 844, scale: 2 } };

async function encode(png, name) {
  for (const quality of [90, 84, 76, 66, 56, 46, 36, 26, 16, 8, 1]) {
    const bytes = await sharp(png).webp({ quality, effort: 6 }).toBuffer();
    if (bytes.length < 90000) return bytes;
  }
  throw Error(`Cannot fit ${name} in 90 KB.`);
}

await mkdir(folder, { recursive: true });
await withBrowser(async (origin, browser) => {
  const files = new Map();
  for (const [shape, { scale = 1, ...viewport }] of Object.entries(sizes)) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: scale, bypassCSP: true });
    try {
      await page.goto(`${origin}/?shoot`);
      await page.waitForFunction(() => window.__scene?.ready === true, null, { timeout: 60000 });
      await page.addStyleTag({ content: `
        body * { visibility: hidden !important; }
        canvas { visibility: visible !important; }
        body { background: #10151c !important; }
      ` });
      for (const id of states) {
        await page.evaluate(async state => {
          await window.__scene.show(state);
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }, id);
        const name = `${id}-${shape}.webp`;
        files.set(name, await encode(await page.screenshot(), name));
      }
    } finally {
      await page.close();
    }
  }
  for (const [name, bytes] of files) {
    const temp = new URL(`.${name}.${process.pid}.tmp`, folder);
    await writeFile(temp, bytes);
    await rename(temp, new URL(name, folder));
    console.log(`${name} ${bytes.length} bytes`);
  }
}, ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']);
