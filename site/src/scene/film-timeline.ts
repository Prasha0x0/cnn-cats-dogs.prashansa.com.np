import { models, run, stages } from '../data/run';

export const DURATION = 26;
export const POSTER_TIME = 0;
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

// The four blocks each travel for .55 s and rest for .60 s.
const legs = [
  [3.05, 3.85, 1],
  [6.82, 7.37, 2], [7.97, 8.52, 3], [9.12, 9.67, 4], [10.27, 10.82, 5],
  [11.42, 12.14, 6], [12.85, 13.63, 7], [14.52, 15.52, 8],
  [19.04, 20.00, 1], [20.68, 21.70, 9], [23.08, 24.12, 0],
] as const;
const midpoint = (leg: number) => (legs[leg]![0] + legs[leg]![1]) / 2;
export const ticks = [0, ...legs.map(leg => leg[1])];
const changes = [
  [midpoint(0), 1], [5.12, 2], [midpoint(1), 3], [midpoint(5), 4],
  [midpoint(7), 5], [midpoint(8), 6], [midpoint(9), 7], [midpoint(10), 8],
  [DURATION - .17, 0],
] as const;
const labels = [
  'pets', 'pixels', 'block 1', 'block 2', 'block 3', 'block 4',
  'map averages', 'two scores', 'answers', 'Grad-CAM',
];
const maps = stages.scratch.slice(0, 4).map(stage => Number(stage.shape.split(' ')[0]));

export function clamp01(v: number) {
  return Math.max(0, Math.min(1, v));
}
export function ease(v: number) {
  const x = clamp01(v);
  return x * x * x * (10 + x * (-15 + 6 * x));
}
export function mix(a: number, b: number, t: number) {
  return a + (b - a) * t;
}
const yaw = [-.085, 0, -.09, -.09, -.09, -.09, .10, .025, -.055, -.25];
const pitch = [.048, 0, .075, .095, .11, .13, .09, .035, .12, .43];
// Full world-space spans, including room for the near-facing points.
const widths = [2.63, 2.30, 3.12, 3.12, 3.17, 3.19, 3.06, 3.42, 3.07, 2.58];
const heights = [2.47, 2.55, 2.64, 2.65, 2.62, 2.60, 2.43, 1.90, 2.47, 2.51];

const frame = {
  time: 0, progress: 0, from: 0, to: 0, next: 1, mix: 0, dust: 0,
  camera: { yaw: 0, pitch: 0, zoom: 1, x: .5, y: .5, width: 1, height: 1 },
  cue: 0, otherCue: 0, opacity: 1, maps: 0, scratch: 0, resnet: 0, label: 'pets',
};
export type FilmFrame = typeof frame;

export function filmAt(seconds: number, tall: boolean): FilmFrame {
  const t = Number.isFinite(seconds) ? ((seconds % DURATION) + DURATION) % DURATION : 0;
  const f = frame;
  let leg = -1;
  while (leg + 1 < legs.length && t >= legs[leg + 1]![0]) leg++;
  const row = legs[leg];
  f.from = leg < 1 ? 0 : legs[leg - 1]![2];
  f.to = row?.[2] ?? 0;
  f.next = legs[leg + 1]?.[2] ?? 0;
  f.mix = row ? clamp01((t - row[0]) / (row[1] - row[0])) : 0;
  const k = ease(f.mix);
  f.dust = .085 * 4 * k * (1 - k);

  const petPush = ease(t / 3.05) * (1 - ease((t - 3.05) / .80));
  const glide = ease((t - 6.82) / 4.60) * (1 - ease((t - 11.42) / .72));
  const rise = ease((t - 14.52) / 3.05) * (1 - ease((t - 19.04) / .96));
  f.camera.yaw = mix(yaw[f.from]!, yaw[f.to]!, k) - .24435 * glide + .036 * petPush;
  f.camera.pitch = mix(pitch[f.from]!, pitch[f.to]!, k) + .135 * rise;
  f.camera.zoom = 1 + .045 * petPush - .018 * 4 * k * (1 - k);
  f.camera.x = .5 + .010 * glide;
  f.camera.y = .49 - .013 * rise;
  f.camera.width = mix(widths[f.from]!, widths[f.to]!, k);
  f.camera.height = mix(heights[f.from]!, heights[f.to]!, k) * (tall ? .93 : 1);

  // The new line becomes dominant at the middle of the flight.
  // The first half of the change takes the old line away, the second half brings the new one.
  let old = 0;
  f.cue = 0; f.otherCue = 0; f.opacity = 1;
  for (let i = 0; i < changes.length; i++) {
    const change = changes[i]!;
    const start = change[0] - .16, end = change[0] + .16;
    if (t < start) break;
    f.cue = change[1];
    if (t < end) {
      f.otherCue = old;
      f.opacity = ease((t - start) / .32);
      break;
    }
    old = change[1];
    f.otherCue = old;
    f.opacity = 1;
  }
  const arrived = f.mix >= 1 ? f.to : f.from;
  const seen = f.mix >= .5 ? f.to : f.from;
  f.maps = arrived >= 2 && arrived <= 5 ? maps[arrived - 2]! : 0;
  f.label = labels[seen >= 2 && seen <= 5 && f.maps ? arrived : seen]!;
  const count = ease((t - midpoint(7)) / 1.92);
  f.scratch = Math.round(count * models[0].correct);
  f.resnet = Math.round(count * models[1].correct);
  f.time = t;
  f.progress = t / DURATION;
  return f;
}
