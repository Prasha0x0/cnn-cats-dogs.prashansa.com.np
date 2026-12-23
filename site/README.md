# Cats and dogs showcase

Follow one photo through a classifier. Compare two models on the same 600 test photos. The site includes the journey, a lab, a talk and a paper. Astro builds static pages. The lab processes photos in the browser.

## Build and test

Use Node 26. Run these commands in `site/`.

```sh
npm ci
npx playwright install --with-deps chromium
npm run verify
```

`npm test` checks the published counts, scene data, slide count and header builder. `verify` also checks types, builds the site and checks local links. The build prepares assets, builds HTML, prints both PDFs with Chromium and writes the headers to `dist/`.

Use `npm run dev` while you edit. Use `npm run preview` to read the built site with its deployment headers.

## Check a page

Run `npm run audit` after a build on Linux. For a smaller job, choose one check, route and device.

```sh
npm run audit -- --only=axe --route=/talk/ --preset=mobile
npm run audit -- --only=layout --route=/ --preset=desktop
npm run audit -- --only=scripts --route=/lab/ --preset=mobile
npm run audit -- --only=lighthouse --route=/paper/ --preset=desktop
```

The mobile layout check uses widths of 320 and 390 pixels. The desktop check uses 768, 1024 and 1440 pixels. Each Lighthouse job runs three passes in sequence. It checks the median for each score. Run one Lighthouse job per machine. In GitHub Actions, select the Lighthouse input under **Run workflow** to include it.

For a design review, run `npm run shoot`. The script saves full pages and contact sheets in `reports/shoot/`. To capture six positions on the home page, run `npm run shoot -- --route=/ --preset=mobile --theme=dark --steps=6`.

## Scene data and posters

`scripts/build-scene.mjs` builds `src/data/scene.json` and `src/assets/scene/cloud.bin`. Each state has 9,216 points. The photo and relief come from the first column of the saved Grad-CAM figure. Fixed example filters supply the feature map brightness. The test counts come from the saved confusion matrices. The recovered relief shows a coarse map for the ResNet18 Cat score.

After a scene change, build the site and run `npm run posters` on Linux. The script opens the built journey and saves wide and tall stills under `src/assets/scene/posters/`. Commit the scene data and posters. Build again to include the new stills.

## Deploy

Run `npm run verify` before release. From `site/`, the release owner runs `npm run deploy`. Wrangler uploads the local `dist/` to the custom domain in `wrangler.toml`. Cloudflare serves those files directly.

## Licences

The repository code uses the BSD Zero Clause licence. Three.js uses the MIT licence. The build copies the font notices to `dist/licences/`. The photos in the published figures come from Microsoft Cats and Dogs. The dataset has separate terms. [Dataset source](https://www.kaggle.com/datasets/shaunthesheep/microsoft-catsvsdogs-dataset)

## The film and the journey

`src/components/Film.astro` is the opening film. `src/scene/film-timeline.ts` holds its script: the lines, the times and the camera. `film-stage.ts` draws it with three.js. The scroll journey below it uses `world.ts`. Both use the same points.

Both measure their frame time. They lower the resolution first. Without a usable GPU, `film-lite.ts` and `lite.ts` draw the same points on the CPU.

Useful addresses for a review:

- `/?film=12.5` holds the film at 12.5 seconds.
- `/?film=lite` and `/?tier=lite` use the CPU renderers.
- `/?gl=off` starts without WebGL.

After a change to the scene, run `npm run build`, `npm run posters` and `npm run film-poster`. Then build again and commit the pictures.
