import cloudUrl from '../assets/scene/cloud.bin?url';
import scene from '../data/scene.json';
import { stateNames, type FilmFrame } from './film-timeline';

export interface FilmState {
  xyz: Float32Array;
  /** Colours that read on light paper. */
  rgba: Uint8Array;
  /** The original colours, made for a dark ground. */
  night: Uint8Array;
  diameter: number;
  square: number;
}
export interface FilmData {
  n: number;
  states: FilmState[];
  flight: Float32Array;
  reliefAcross: Float32Array;
  reliefDown: Float32Array;
  pitch: number;
}
export interface FilmQuality {
  density: number;
  half: boolean;
}
export interface FilmOptions {
  quality: FilmQuality;
  night: boolean;
  onTooSlow(): void;
  gl?: WebGL2RenderingContext;
}
export interface FilmStage {
  resize(): void;
  setNight(night: boolean): void;
  draw(frame: FilmFrame, force?: boolean): void;
  dispose(): void;
}

export const ground = (night: boolean) => night ? '#141a21' : '#f8f4ea';
export const eye = 6;
export function sceneScale(w: number, h: number, v: FilmFrame['camera']) {
  return Math.min(w / v.width, h / v.height) * v.zoom;
}

function noise(index: number, salt: number) {
  let v = Math.imul(index + salt, 0x85ebca6b);
  v = Math.imul(v ^ (v >>> 13), 0xc2b2ae35);
  return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
}

const yieldTask = () => new Promise<void>(resolve => setTimeout(resolve, 0));
let cached: Promise<FilmData> | undefined;
export function loadFilmData() {
  return cached ??= decode().catch((error: unknown) => {
    cached = undefined;
    throw error;
  });
}

// Invert the two colour segments used by build-scene. This preserves the
// order of responses through the cream turning point in the original ramp.
function inkResponse(bytes: Uint8Array, c: number) {
  const r = bytes[c]!, g = bytes[c + 1]!, b = bytes[c + 2]!;
  const hot = r - g > 24;
  const t = Math.max(0, Math.min(1, hot ? (182 - b) / 123 : (r - 66) / 181));
  if (hot) {
    bytes[c] = 32 + 126 * t;
    bytes[c + 1] = 43 + 48 * t;
    bytes[c + 2] = 53 - 38 * t;
  } else {
    bytes[c] = 161 - 129 * t;
    bytes[c + 1] = 173 - 130 * t;
    bytes[c + 2] = 182 - 129 * t;
  }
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
  const reliefAcross = new Float32Array(n * 3);
  const reliefDown = new Float32Array(n * 3);
  const states: FilmState[] = [];
  let since = performance.now();
  for (const [s, entry] of entries.entries()) {
    if (entry.id !== stateNames[s]) throw Error('Unexpected film state.');
    const base = s * n * 10;
    const xyz = new Float32Array(n * 3);
    const rgba = new Uint8Array(bytes, base + n * 6, n * 4).slice();
    const block = s >= 2 && s <= 5;
    const diameter = block ? .0305 : entry.point * (s === 0 ? 1.18 : 1);
    // The pets, the photo, the two heads and the relief look the same in both themes.
    const night = block || s === 6 || s === 8 ? rgba.slice() : rgba;
    states.push({ xyz, rgba, night, square: Number(s === 1 || s === 9), diameter });
    for (let i = 0; i < n; i++) {
      const p = i * 3, c = i * 4;
      for (let axis = 0; axis < 3; axis++) {
        xyz[p + axis] = view.getInt16(base + 2 * (p + axis), true) * entry.scale / 32767 -
          entry.center[axis]!;
      }
      if (s === 0) {
        const u = (i % 96 - 47.5) / 48, v = (Math.floor(i / 96) - 47.5) / 48;
        flight[c] = .14 * Math.hypot(u, v) + .032 * noise(i, 917);
        flight[c + 1] = .22 * Math.sin(3 * v + 2 * u);
        flight[c + 2] = .12 + .16 * Math.cos(2 * u - 3 * v);
        flight[c + 3] = .23 * Math.sin(3 * u + v) + .045 * noise(i, 593);
      }
      if (block || s === 6) {
        inkResponse(rgba, c);
        if (block) rgba[c + 3] = night[c + 3] = 121 + .15 * rgba[c + 3]!;
      } else if (s === 8) {
        const r = rgba[c]!, g = rgba[c + 1]!, b = rgba[c + 2]!;
        const wrong = r > 1.55 * g, amber = r > b;
        rgba[c] = wrong ? 132 : amber ? 147 : 69;
        rgba[c + 1] = wrong ? 65 : amber ? 91 : 84;
        rgba[c + 2] = wrong ? 48 : amber ? 20 : 98;
      }
      if ((i & 127) === 127 && performance.now() - since > 6) {
        await yieldTask(); since = performance.now();
      }
    }
  }
  const relief = states[9]!.xyz;
  const side = Math.sqrt(n);
  for (let i = 0; i < n; i++) {
    const col = i % side, row = Math.floor(i / side);
    const l = col ? i - 1 : i, r = col < side - 1 ? i + 1 : i;
    const a = row ? i - side : i, b = row < side - 1 ? i + side : i;
    for (let axis = 0; axis < 3; axis++) {
      reliefAcross[3 * i + axis] = (relief[3 * r + axis]! - relief[3 * l + axis]!) / (r - l);
      reliefDown[3 * i + axis] = (relief[3 * b + axis]! - relief[3 * a + axis]!) / ((b - a) / side);
    }
    if ((i & 127) === 127 && performance.now() - since > 6) {
      await yieldTask(); since = performance.now();
    }
  }
  const pitch = entries[1]!.size[0]! / (side - 1);
  return { n, states, flight, reliefAcross, reliefDown, pitch };
}
