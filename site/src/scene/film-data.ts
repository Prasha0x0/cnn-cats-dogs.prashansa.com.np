import cloudUrl from '../assets/scene/cloud.bin?url';
import scene from '../data/scene.json';
import { stateNames, type FilmFrame } from './film-timeline';

export interface FilmState {
  xyz: Float32Array;
  rgba: Uint8Array;
  diameter: number;
  square: number;
}
export interface FilmData {
  n: number;
  states: FilmState[];
  flight: Float32Array;
  dust: Float32Array;
}
export interface FilmQuality {
  density: number;
  half: boolean;
}
export interface FilmOptions {
  quality: FilmQuality;
  onTooSlow(): void;
  gl?: WebGL2RenderingContext;
}
export interface FilmStage {
  resize(): void;
  draw(frame: FilmFrame): void;
  dispose(): void;
}

export const paper = '#f8f4ea';
export const spanX = 3.68;
export const spanY = 2.66;
export const eye = 6;
export function sceneScale(w: number, h: number) {
  return Math.min(w / spanX, h / spanY);
}

function noise(index: number, salt: number) {
  let value = Math.imul(index + salt, 0x85ebca6b);
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

function yieldTask() {
  return new Promise<void>(resolve => setTimeout(resolve, 0));
}

let cached: Promise<FilmData> | undefined;
export function loadFilmData() {
  return cached ??= decode().catch((error: unknown) => {
    cached = undefined;
    throw error;
  });
}

async function decode(): Promise<FilmData> {
  const { n, states: entries } = scene;
  if (scene.version !== 2 || n !== 9216 || entries.length !== stateNames.length) {
    throw Error('Unsupported film scene.');
  }
  const response = await fetch(cloudUrl);
  if (!response.ok) throw Error(`Cannot load the points (${response.status}).`);
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== n * 10 * entries.length) throw Error('Incomplete point data.');
  const view = new DataView(bytes);
  const flight = new Float32Array(n * 4);
  const dust = new Float32Array(n * 4);
  const states: FilmState[] = [];
  let sliceStart = performance.now();
  for (const [s, entry] of entries.entries()) {
    if (entry.id !== stateNames[s]) throw Error('Unexpected film state.');
    const base = s * n * 10;
    const xyz = new Float32Array(n * 3);
    const rgba = new Uint8Array(bytes, base + n * 6, n * 4).slice();
    const square = Number(s === 1 || s === 9);
    states.push({ xyz, rgba, square, diameter: entry.point * (s === 0 ? 1.18 : 1) });
    for (let i = 0; i < n; i++) {
      const p = i * 3, c = i * 4;
      for (let axis = 0; axis < 3; axis++) {
        xyz[p + axis] = view.getInt16(base + 2 * (p + axis), true) * entry.scale / 32767 -
          entry.center[axis]!;
      }
      if (s === 0) {
        const u = (i % 96 - 47.5) / 48, v = (Math.floor(i / 96) - 47.5) / 48;
        const a = noise(i, 917), b = noise(i, 173), d = noise(i, 593);
        flight[c] = .15 * Math.hypot(u, v) + .045 * a;
        flight[c + 1] = Math.sin(3 * v + 2 * u) * .24 + (a - .5) * .09;
        flight[c + 2] = .13 + .16 * Math.cos(2 * u - 3 * v) + .06 * b;
        flight[c + 3] = .21 * Math.sin(3 * u + v) + .07 * d;
        dust[c] = 3.12 * (a - .5);
        dust[c + 1] = 2.20 * (b - .5);
        dust[c + 2] = 1.18 * (d - .5);
        dust[c + 3] = d;
      }
      if (s >= 2 && s <= 8) {
        const r = rgba[c]!, g = rgba[c + 1]!, b = rgba[c + 2]!;
        let red: number, green: number, blue: number;
        if (s === 8) {
          const wrong = r > g * 1.55;
          [red, green, blue] = wrong ? [132, 65, 48] :
            r > b ? [147, 91, 20] : [69, 84, 98];
        } else {
          const light = (.213 * r + .715 * g + .072 * b) / 255;
          const amber = Math.min(1, Math.max(0, (r - b - 44) / 110));
          red = 108 - 79 * light + 117 * amber;
          green = 125 - 84 * light + 48 * amber;
          blue = 138 - 91 * light - 31 * amber;
        }
        rgba[c] = red; rgba[c + 1] = green; rgba[c + 2] = blue;
      }
      if ((i & 127) === 127 && performance.now() - sliceStart > 6) {
        await yieldTask();
        sliceStart = performance.now();
      }
    }
  }
  return { n, states, flight, dust };
}
