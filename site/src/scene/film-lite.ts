import { eye, paper, sceneScale, type FilmData, type FilmOptions, type FilmStage } from './film-data';
import type { FilmFrame } from './film-timeline';

const buckets = 256;
const interval = 1000 / 30;
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => x * x * (3 - 2 * x);
const byte = (x: number) => (x + .5) | 0;

export function createFilmStage(canvas: HTMLCanvasElement, data: FilmData, _options: FilmOptions): FilmStage {
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!ctx) throw Error('Cannot start the paper canvas.');
  const { n, flight, dust, states } = data;
  const head = new Int32Array(buckets), next = new Int32Array(n);
  const px = new Float32Array(n), py = new Float32Array(n), radius = new Float32Array(n);
  const tile = new Float32Array(n), opacity = new Float32Array(n);
  const rgb = new Uint32Array(n);
  let w = 0, h = 0, scale = 1, due = -1, previous = -1;
  let image: ImageData, base: Uint32Array, pixels: Uint32Array;
  function resize() {
    const cssW = canvas.clientWidth, cssH = canvas.clientHeight;
    const cap = matchMedia('(max-width: 719px)').matches ? 560 : 860;
    const factor = Math.min(1, cap / Math.max(1, cssW, cssH));
    const width = Math.max(1, Math.round(cssW * factor));
    const height = Math.max(1, Math.round(cssH * factor));
    if (width === w && height === h) return;
    canvas.width = w = width; canvas.height = h = height;
    scale = sceneScale(w, h);
    ctx!.fillStyle = paper;
    ctx!.fillRect(0, 0, w, h);
    ctx!.save();
    ctx!.translate(w / 2, h / 2 + 1.09 * scale);
    ctx!.scale(1.24 * scale, .105 * scale);
    const shadow = ctx!.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (let i = 0; i <= 8; i++) {
      shadow.addColorStop(i / 8, `rgba(51,43,33,${.16 * (1 - i / 8) ** 2})`);
    }
    ctx!.fillStyle = shadow;
    ctx!.fillRect(-1, -1, 2, 2);
    ctx!.restore();
    image = ctx!.getImageData(0, 0, w, h);
    pixels = new Uint32Array(image.data.buffer);
    base = pixels.slice();
    due = -1;
  }
  resize();

  return {
    resize,
    draw(f: FilmFrame) {
      // Skips use film time. A seek, resize or wrap always draws immediately.
      const ms = f.time * 1000;
      if (ms > previous && ms - previous < 90 && ms + .25 < due) return;
      due = ms >= previous && ms - previous < 90 && due >= 0
        ? Math.max(due + interval, ms + 1) : ms + interval;
      previous = ms;
      pixels.set(base);
      head.fill(-1);
      const a = states[f.from]!, b = states[f.to]!;
      const ap = a.xyz, bp = b.xyz, ac = a.rgba, bc = b.rgba;
      const cam = f.camera, cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
      const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
      const focal = scale * cam.zoom * eye;
      const cx = w * cam.x, centreY = h * cam.y;
      for (let i = n - 1; i >= 0; i--) {
        const c = i * 4, p = i * 3, delay = flight[c]!;
        const k = smooth(clamp((f.mix - delay) / (1 - delay)));
        const bow = 4 * k * (1 - k);
        const d = smooth(clamp(f.dust * 1.18 - delay * .68));
        const speck = dust[c + 3]!;
        let alpha = clamp(1 - d * (1.04 + speck * 2));
        if (speck >= .996) alpha = Math.max(alpha, d * .65);
        if (alpha < .018) continue;
        const u = 1 - k;
        const x = (ap[p]! * u + bp[p]! * k + flight[c + 1]! * bow) * (1 - d) + dust[c]! * d;
        const y = (ap[p + 1]! * u + bp[p + 1]! * k + flight[c + 2]! * bow) * (1 - d) + dust[c + 1]! * d;
        const z = (ap[p + 2]! * u + bp[p + 2]! * k + flight[c + 3]! * bow) * (1 - d) + dust[c + 2]! * d;
        const back = x * sy + z * cy, depth = y * sp + back * cp;
        const perspective = focal / (eye - depth);
        px[i] = cx + (x * cy - z * sy) * perspective;
        py[i] = centreY - (y * cp - back * sp) * perspective;
        const diameter = (a.diameter * ac[c + 3]! * u + b.diameter * bc[c + 3]! * k) / 128;
        const size = diameter * perspective * (1 - d) + 1.2 * d;
        radius[i] = Math.max(.5, size * .5);
        tile[i] = (a.square * u + b.square * k) * (1 - d);
        opacity[i] = alpha * Math.min(1, size);
        const r = byte((ac[c]! * u + bc[c]! * k) * (1 - d) + 79 * d);
        const g = byte((ac[c + 1]! * u + bc[c + 1]! * k) * (1 - d) + 82 * d);
        const blue = byte((ac[c + 2]! * u + bc[c + 2]! * k) * (1 - d) + 82 * d);
        rgb[i] = (0xff000000 | blue << 16 | g << 8 | r) >>> 0;
        const bucket = Math.max(0, Math.min(buckets - 1, (128 + depth * 60) | 0));
        next[i] = head[bucket]!;
        head[bucket] = i;
      }
      for (let bucket = 0; bucket < buckets; bucket++) {
        for (let i = head[bucket]!; i >= 0; i = next[i]!) {
          const x = px[i]!, y = py[i]!, r = radius[i]!, colour = rgb[i]!;
          const left = Math.max(0, Math.ceil(x - r - .5));
          const right = Math.min(w - 1, Math.floor(x + r - .5));
          const top = Math.max(0, Math.ceil(y - r - .5));
          const bottom = Math.min(h - 1, Math.floor(y + r - .5));
          const inv = 1 / (r * r), square = tile[i]!, alpha = opacity[i]!;
          for (let row = top; row <= bottom; row++) {
            const dy = row + .5 - y, dy2 = dy * dy;
            for (let col = left; col <= right; col++) {
              const dx = col + .5 - x;
              const edge = clamp((1 - (dx * dx + dy2) * inv) / .37);
              const cover = alpha * (square + (1 - square) * smooth(edge));
              const j = row * w + col;
              if (cover >= .995) { pixels[j] = colour; continue; }
              if (cover < .018) continue;
              const old = pixels[j]!, bg = 1 - cover;
              pixels[j] = 0xff000000 |
                byte((old & 255) * bg + (colour & 255) * cover) |
                byte(((old >>> 8) & 255) * bg + ((colour >>> 8) & 255) * cover) << 8 |
                byte(((old >>> 16) & 255) * bg + ((colour >>> 16) & 255) * cover) << 16;
            }
          }
        }
      }
      ctx!.putImageData(image, 0, 0);
    },
    dispose() {
      canvas.width = canvas.height = 1;
    },
  };
}
