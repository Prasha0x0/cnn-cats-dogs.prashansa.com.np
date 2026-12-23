import { models, run, stages } from '../data/run';

export const DURATION = 26;
export const POSTER_TIME = 3;
export const stateNames = [
  'pets', 'photo', 'block1', 'block2', 'block3', 'block4',
  'pooled', 'scores', 'answers', 'relief',
] as const;

export const cues = [
  'Cat or dog?',
  'You see a dog.',
  `A model sees ${(run.imgSize ** 2).toLocaleString('en-GB')} pixels.`,
  'It looks for patterns, block by block.',
  'Then it picks one answer.',
  `${run.split.test} test photos. Two models.`,
  'ResNet18 called this dog a cat.',
  'The strongest signal lay beside the dog.',
  'Cats and dogs',
] as const;

const cueStarts = [0, 3.4, 5.05, 7, 11.6, 14.4, 19, 20.95, 23, DURATION];
const mapCounts = stages.scratch.slice(0, 4).map(s => Number(s.shape.split(' ')[0]));
const blockNames = ['block 1', 'block 2', 'block 3', 'block 4'];

// Each row gives the departure time, arrival time and destination.
// The old pair stays bound until the next departure.
const legs = [
  [3.4, 4.55, 1],
  [7, 7.82, 2], [8.14, 8.91, 3], [9.28, 10.07, 4], [10.43, 11.22, 5],
  [11.6, 12.52, 6], [12.91, 13.82, 7], [14.4, 15.93, 8],
  [19, 19.92, 1], [20.55, 21.78, 9], [23, 24.03, 0],
] as const;

// Views use radians. Zoom is relative to the space reserved for the scene.
const yaw = [-.09, 0, -.22, -.32, -.39, -.24, .12, .035, -.04, -.26];
const pitch = [.055, 0, .10, .13, .17, .13, .085, .04, .18, .25];
const zoom = [1.1, 1.06, .99, 1.03, 1.045, 1.01, 1.02, .98, 1.01, 1.03];

export function clamp01(v: number) {
  return Math.min(1, Math.max(0, v));
}
export function ease(v: number) {
  const x = clamp01(v);
  return x * x * x * (x * (6 * x - 15) + 10);
}
export function mix(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

const result = {
  time: 0, from: 0, to: 0, next: 1, mix: 0, dust: 1,
  camera: { yaw: 0, pitch: 0, zoom: 1, x: 0, y: 0 },
  cue: 0, opacity: 0, maps: 0, scratch: 0, resnet: 0,
  label: 'dust', progress: 0,
};
export type FilmFrame = typeof result;

export function filmAt(seconds: number, tall: boolean): FilmFrame {
  const t = Number.isFinite(seconds) ? ((seconds % DURATION) + DURATION) % DURATION : 0;
  const f = result;
  let leg = -1;
  while (leg + 1 < legs.length && t >= legs[leg + 1]![0]) leg++;
  const row = legs[leg];
  f.from = leg <= 0 ? 0 : legs[leg - 1]![2];
  f.to = row?.[2] ?? 0;
  f.next = legs[leg + 1]?.[2] ?? 0;
  f.mix = row ? clamp01((t - row[0]) / (row[1] - row[0])) : 0;
  f.dust = t < 3.4 ? 1 - ease((t - .12) / 2.13) : ease((t - 24.93) / 1.07);
  const k = ease(f.mix);
  const drift = Math.sin(t * 2 * Math.PI / DURATION);
  const network = t < 11.6 ? ease((t - 7) / 1.2) : 1 - ease((t - 11.6) / 1.2);
  f.camera.yaw = mix(yaw[f.from]!, yaw[f.to]!, k) + .025 * drift + .09 * network * drift;
  f.camera.pitch = mix(pitch[f.from]!, pitch[f.to]!, k);
  f.camera.zoom = mix(zoom[f.from]!, zoom[f.to]!, k) - .035 * (4 * k * (1 - k));
  f.camera.x = .5 + (tall ? .008 : .018) * drift;
  f.camera.y = tall ? .50 : .49;
  let cue = 0;
  while (cue < cues.length - 1 && t >= cueStarts[cue + 1]!) cue++;
  f.cue = cue;
  f.opacity = ease((t - cueStarts[cue]!) / .29) *
    ease((cueStarts[cue + 1]! - t) / (cue === 8 ? .75 : .22));
  const block = Math.max(0, Math.min(3, leg - 1));
  f.maps = mapCounts[block]!;
  const count = ease((t - 14.55) / 2.55);
  f.scratch = Math.round(models[0].correct * count);
  f.resnet = Math.round(models[1].correct * count);
  f.label = cue === 0 || cue === 8 ? (f.dust > .7 ? 'dust' : 'pets')
    : cue < 3 ? 'pixels' : cue === 3 ? blockNames[block]!
    : cue === 4 ? (t < 12.91 ? 'map averages' : 'two scores')
    : cue === 5 ? 'answers' : cue === 6 ? 'test photo' : 'Grad-CAM';
  f.time = t;
  f.progress = t / DURATION;
  return f;
}
