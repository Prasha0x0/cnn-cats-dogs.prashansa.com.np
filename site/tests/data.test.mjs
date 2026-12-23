import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Astro accepts JSON imports without a type attribute. Supply it for Node.
registerHooks({
  load(url, context, next) {
    if (url.endsWith('.json')) {
      return next(url, { ...context, importAttributes: { ...context.importAttributes, type: 'json' } });
    }
    return next(url, context);
  },
});
const { models, run } = await import('../src/data/run.ts');
const read = file => readFile(new URL(file, import.meta.url));
const json = async file => JSON.parse((await read(file)).toString('utf8'));

test('published split, matrix cells and accuracy', async () => {
  const metrics = await json('../../outputs/metrics.json');
  assert.deepEqual(run.split, metrics.split);
  assert.equal(run.imgSize, metrics.img_size);
  assert.equal(run.imagesUsed, metrics.images_used);
  assert.equal(run.brokenFilesSkipped, metrics.broken_files_skipped);
  assert.deepEqual(models.map(m => m.matrix), [[[248, 59], [90, 203]], [[287, 20], [14, 279]]]);
  for (const model of models) {
    const [[a, b], [c, d]] = model.matrix;
    assert.equal(a + b + c + d, metrics.split.test);
    assert.equal(a + d, model.correct);
    assert.equal(Number(((a + d) / metrics.split.test).toFixed(4)), metrics.models[model.sourceName].test_accuracy);
  }
});

test('scene data and answer labels', async () => {
  const scene = await json('../src/data/scene.json');
  assert.equal(scene.version, 2);
  assert.equal(scene.n, 9216);
  assert.deepEqual(scene.states.map(s => s.id),
    ['pets', 'photo', 'block1', 'block2', 'block3', 'block4', 'pooled', 'scores', 'answers', 'relief']);
  assert.equal((await read('../src/assets/scene/cloud.bin')).length, 10 * 9216 * 10);
  const labels = scene.states.find(s => s.id === 'answers').labels.map(label => label.text).join(' ');
  for (const model of models) assert.match(labels, new RegExp(`\\b${model.correct}\\b`));
});

test('talk has sixteen distinct slides', async () => {
  const { slides } = await import('../src/data/slides.ts');
  assert.equal(slides.length, 16);
  assert.equal(new Set(slides.map(s => s.id)).size, 16);
});
