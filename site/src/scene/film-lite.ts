import { eye, ground, sceneScale, type FilmData, type FilmOptions, type FilmStage } from './film-data';

const buckets = 256;
const interval = 1000 / 30;
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => x * x * (3 - 2 * x);
const byte = (x: number) => (x + .5) | 0;

export function createFilmStage(canvas: HTMLCanvasElement, data: FilmData, options: FilmOptions): FilmStage {
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!ctx) throw Error('Cannot start the paper canvas.');
  const { n, flight, states, reliefAcross, reliefDown, pitch } = data;
  const head = new Int32Array(buckets), next = new Int32Array(n);
  const px = new Float32Array(n), py = new Float32Array(n), radius = new Float32Array(n);
  const tile = new Float32Array(n), opacity = new Float32Array(n);
  const rgb = new Uint32Array(n);
  let w = 0, h = 0, due = -1, previous = -1;
  let night = options.night;
  let image: ImageData, base: Uint32Array, pixels: Uint32Array;

  function resize() {
    const cssW = canvas.clientWidth, cssH = canvas.clientHeight;
    const cap = matchMedia('(max-width: 719px)').matches ? 560 : 860;
    const factor = Math.min(1, cap / Math.max(1, cssW, cssH));
    const width = Math.max(1, Math.round(cssW * factor));
    const height = Math.max(1, Math.round(cssH * factor));
    if (width === w && height === h) return;
    canvas.width = w = width; canvas.height = h = height;
    paintGround();
  }
  function paintGround() {
    ctx!.fillStyle = ground(night);
    ctx!.fillRect(0, 0, w, h);
    ctx!.save();
    ctx!.translate(w * .50, h * .92);
    ctx!.scale(w * .36, h * .0325);
    const shadow = ctx!.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (let i = 0; i <= 8; i++) {
      shadow.addColorStop(i / 8, `rgba(${night ? '158,133,102' : '51,43,33'},${(night ? .17 : .15) * (1 - i / 8) ** 2})`);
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
    setNight(value) {
      if (value === night) return;
      night = value;
      paintGround();
    },
    draw(f, force = false) {
      const ms = f.time * 1000;
      if (!force && ms > previous && ms - previous < 90 && ms + .25 < due) return;
      due = !force && ms >= previous && ms - previous < 90 && due >= 0
        ? Math.max(due + interval, ms + 1) : ms + interval;
      previous = ms;
      pixels.set(base);
      head.fill(-1);
      const a = states[f.from]!, b = states[f.to]!;
      const ap = a.xyz, bp = b.xyz, ac = night ? a.night : a.rgba, bc = night ? b.night : b.rgba;
      const cam = f.camera, cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
      const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
      const focal = sceneScale(w, h, cam) * eye;
      const cx = w * cam.x, centreY = h * cam.y;
      const reliefA = Number(f.from === 9), reliefB = Number(f.to === 9);
      for (let i = n - 1; i >= 0; i--) {
        const c = i * 4, p = i * 3, delay = flight[c]!;
        const k = f.mix === 0 || f.mix === 1 ? f.mix : smooth(clamp((f.mix - delay) / (1 - delay)));
        const bow = 4 * k * (1 - k) * (1 + f.dust), u = 1 - k;
        const x = ap[p]! * u + bp[p]! * k + flight[c + 1]! * bow;
        const y = ap[p + 1]! * u + bp[p + 1]! * k + flight[c + 2]! * bow;
        const z = ap[p + 2]! * u + bp[p + 2]! * k + flight[c + 3]! * bow;
        const back = x * sy + z * cy, depth = y * sp + back * cp;
        const vx = x * cy - z * sy, vy = y * cp - back * sp;
        const dist = eye - depth, scale = focal / dist;
        px[i] = cx + vx * scale;
        py[i] = centreY - vy * scale;
        let size = scale * (a.diameter * ac[c + 3]! * u + b.diameter * bc[c + 3]! * k) / 128;
        const square = a.square * u + b.square * k;
        const squareMix = smooth(clamp((square - .12) / .64));
        if (squareMix > 0) {
          const relief = (reliefA * u + reliefB * k) / square;
          const flat = (1 - relief) * pitch;
          let stepX = 0, stepY = 0;
          // Each square covers the projected column and row steps at this point.
          for (let axis = 0; axis < 2; axis++) {
            const direction = axis ? reliefDown : reliefAcross;
            const dx = (axis ? 0 : flat) + relief * direction[p]!;
            const dy = (axis ? -flat : 0) + relief * direction[p + 1]!;
            const dz = relief * direction[p + 2]!;
            const along = dx * sy + dz * cy, dzView = dy * sp + along * cp;
            const zRatio = dzView / dist, stepScale = scale / (1 - zRatio);
            stepX += Math.abs((dx * cy - dz * sy + vx * zRatio) * stepScale);
            stepY += Math.abs((dy * cp - along * sp + vy * zRatio) * stepScale);
          }
          const overlap = 1.08 * Math.max(stepX, stepY);
          size += squareMix * Math.max(0, overlap - size);
        }
        radius[i] = Math.max(.5, size * .5);
        tile[i] = squareMix;
        opacity[i] = Math.min(1, size);
        const red = byte(ac[c]! * u + bc[c]! * k);
        const green = byte(ac[c + 1]! * u + bc[c + 1]! * k);
        const blue = byte(ac[c + 2]! * u + bc[c + 2]! * k);
        rgb[i] = (0xff000000 | blue << 16 | green << 8 | red) >>> 0;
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
          const square = tile[i]!, alpha = opacity[i]!;
          if (square === 1 && alpha === 1 && right >= left) {
            for (let row = top; row <= bottom; row++) {
              pixels.fill(colour, row * w + left, row * w + right + 1);
            }
            continue;
          }
          const inv = 1 / (r * r);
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
    dispose() { canvas.width = canvas.height = 1; },
  };
}
