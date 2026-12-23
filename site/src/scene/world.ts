import { PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { Backdrop } from './backdrop';
import { Cloud, loadFrames, type Frame } from './cloud';

const tangent = Math.tan(33 * Math.PI / 360);
const radians = Math.PI / 180;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

// Yaw, elevation, fraction of the available rectangle, and idle yaw amplitude.
const views: Record<string, readonly [number, number, number, number]> = {
  pets: [-4, 3, 0.85, 1.4], photo: [0, 0, 0.86, 0.18],
  block1: [-9, 5, 0.86, 2], block2: [-14, 7, 0.87, 2.2],
  block3: [-18, 9, 0.87, 2.4], block4: [-12, 7, 0.88, 2],
  pooled: [10, 5, 0.85, 1.6], scores: [5, 3, 0.85, 1],
  answers: [-2, 2, 0.88, 0.65], relief: [-9, 7, 0.86, 1.4],
};

interface Rig {
  pivot: Vector3;
  distance: number;
  yaw: number;
  elevation: number;
  drift: number;
}

// A deep box can have empty front corners. Fit the occupied positions in this
// view once on resize. The manifest centre is the origin for the fit.
function fit(frame: Frame, width: number, height: number, focal: number): Rig {
  const [yaw, elevation, fill, drift] = views[frame.id]!;
  const y = yaw * radians;
  const e = elevation * radians;
  const right = new Vector3(Math.cos(y), 0, -Math.sin(y));
  const back = new Vector3(Math.sin(y) * Math.cos(e), Math.sin(e), Math.cos(y) * Math.cos(e));
  const up = new Vector3().crossVectors(back, right);
  const p = new Vector3();
  let left = Infinity, bottom = Infinity, top = -Infinity, edge = -Infinity;
  const positions = frame.positions;
  for (let k = 0; k < positions.length / 3; k++) {
    if (!frame.ink[k * 4 + 3]) continue;
    p.fromArray(positions, k * 3).sub(frame.center);
    const vx = p.dot(right), vy = p.dot(up);
    left = Math.min(left, vx);
    edge = Math.max(edge, vx);
    bottom = Math.min(bottom, vy);
    top = Math.max(top, vy);
  }
  const pivot = frame.center.clone();
  if (Number.isFinite(left)) {
    pivot.addScaledVector(right, (left + edge) / 2).addScaledVector(up, (bottom + top) / 2);
  }
  let distance = Math.max(0.15, frame.size.z * 0.25);
  const sx = 2 * focal / Math.max(1, width * fill);
  const sy = 2 * focal / Math.max(1, height * fill);
  for (let k = 0; k < positions.length / 3; k++) {
    const size = frame.ink[k * 4 + 3]!;
    if (!size) continue;
    p.fromArray(positions, k * 3).sub(pivot);
    const radius = Math.max(frame.point * size / 128, frame.pitch.x, frame.pitch.y) * 0.5;
    distance = Math.max(distance, p.dot(back) + Math.max(
      (Math.abs(p.dot(right)) + radius) * sx,
      (Math.abs(p.dot(up)) + radius) * sy,
    ));
  }
  return { pivot, distance, yaw, elevation, drift };
}

export async function createWorld(
  canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, labelHost: HTMLElement,
  dpr: number, signal: AbortSignal,
) {
  const frames = await loadFrames(signal);
  signal.throwIfAborted();
  return new World(canvas, gl, labelHost, dpr, frames);
}

export class World {
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(33, 1, 0.02, 200);
  private readonly backdrop = new Backdrop();
  private readonly renderer: WebGLRenderer;
  private readonly cloud: Cloud;
  private readonly center = new Vector3();
  private readonly point = new Vector3();
  private readonly buffer = { w: 1, h: 1 };
  private rigs: Rig[] = [];
  private openingRig: Rig[] = [];
  private shown = -2;
  private tags: { el: HTMLElement; w: number; h: number }[] = [];
  private width = 0;
  private height = 0;
  private left = 0;
  private right = 1;
  private top = 60;
  private bottom = 1;
  private compactBottom = 1;
  private header = 60;
  private density = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement, gl: WebGL2RenderingContext,
    private readonly labelHost: HTMLElement, private readonly cap: number,
    private readonly frames: Frame[],
  ) {
    this.renderer = new WebGLRenderer({ canvas, context: gl, alpha: false, antialias: false });
    this.renderer.debug.onShaderError = () => { throw new Error('Scene shader failed to link'); };
    this.cloud = new Cloud(frames);
    this.scene.add(this.backdrop.object, this.cloud.object);
    this.resize();
  }

  indexOf(id: string): number {
    return this.frames.findIndex(f => f.id === id);
  }

  resize(): void {
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    const density = Math.min(devicePixelRatio || 1, this.cap);
    const header = Math.max(60, document.querySelector('body > header, .site-head')?.getBoundingClientRect().height ?? 0);
    if (w === this.width && h === this.height && density === this.density && header === this.header) return;
    this.width = w;
    this.height = h;
    this.density = density;
    this.header = header;
    const phone = w < 720;
    this.left = phone ? 6 : w * 0.415;
    this.right = phone ? w - 6 : w - (w >= 1100 ? 52 : 12);
    this.top = header + 4;
    this.bottom = phone ? h * 0.50 : h - 12;
    this.compactBottom = phone ? this.bottom - 44 : this.bottom;
    this.renderer.setPixelRatio(density);
    this.renderer.setSize(w, h, false);
    this.buffer.w = this.canvas.width;
    this.buffer.h = this.canvas.height;
    const make = (f: Frame, bottom: number) => fit(f, this.right - this.left,
      Math.max(1, bottom - this.top), h / (2 * tangent));
    this.rigs = this.frames.map(f => make(f, this.bottom));
    this.openingRig = phone ? this.frames.slice(0, 2).map(f => make(f, this.compactBottom)) : this.rigs;
    this.shown = -2;
  }

  draw(value: number, time: number, px: number, py: number, opening = false): void {
    const i = Math.floor(value);
    const a = this.frames[i]!;
    const b = this.frames[i + 1] ?? a;
    const t = value - i;
    const compact = opening && this.width < 720;
    const bottom = compact ? this.compactBottom : this.bottom;
    const rigs = compact ? this.openingRig : this.rigs;
    const ra = rigs[i] ?? this.rigs[i]!;
    const rb = rigs[i + 1] ?? this.rigs[i + 1] ?? ra;
    this.center.lerpVectors(ra.pivot, rb.pivot, t);
    const drift = lerp(ra.drift, rb.drift, t);
    const yaw = radians * (lerp(ra.yaw, rb.yaw, t) + drift * (Math.sin(time * 0.17) + px * 0.45));
    const elevation = radians * (lerp(ra.elevation, rb.elevation, t) +
      drift * (0.38 * Math.sin(time * 0.13) + py * 0.25));
    const distance = lerp(ra.distance, rb.distance, t) * (1 + 0.07 * Math.sin(t * Math.PI));
    this.camera.position.set(Math.sin(yaw) * Math.cos(elevation), Math.sin(elevation),
      Math.cos(yaw) * Math.cos(elevation)).multiplyScalar(distance).add(this.center);
    this.camera.lookAt(this.center);
    const w = this.width, h = this.height;
    const cx = (this.left + this.right) / 2, cy = (this.top + bottom) / 2;
    this.camera.setViewOffset(w, h, w / 2 - cx, h / 2 - cy, w, h);
    this.camera.updateMatrixWorld();
    this.point.lerpVectors(a.center, b.center, t);
    this.point.y -= lerp(a.size.y, b.size.y, t) / 2;
    this.point.project(this.camera);
    const night = clamp(Math.min(value - 1, 9 - value), 0, 1);
    this.backdrop.set(w, h, (this.point.x + 1) / 2, (this.point.y + 1) / 2,
      Math.min((this.right - this.left) / h * 1.55, (bottom - this.top) / h * 1.20),
      time, night);
    this.cloud.frame(this.buffer.w, this.buffer.h, 2 * this.left / w - 1,
      1 - 2 * bottom / h, 2 * this.right / w - 1, 1 - 2 * this.top / h);
    this.cloud.set(i, t, time, this.buffer.h / (2 * tangent));
    this.renderer.render(this.scene, this.camera);

    const labelIndex = t < 0.12 ? i : t > 0.88 ? i + 1 : -1;
    const labels = this.frames[labelIndex]?.labels ?? [];
    if (labelIndex !== this.shown) {
      this.shown = labelIndex;
      const elements = labels.map(label => {
        const span = document.createElement('span');
        span.textContent = label.text;
        return span;
      });
      this.labelHost.replaceChildren(...elements);
      this.tags = elements.map(el => ({ el, w: el.offsetWidth, h: el.offsetHeight }));
    }
    labels.forEach((label, k) => {
      const pos = this.point.copy(label.at).project(this.camera);
      const tag = this.tags[k]!;
      const left = clamp((pos.x + 1) * w / 2 - tag.w / 2, this.left, this.right - tag.w);
      const top = clamp((1 - pos.y) * h / 2 - tag.h - 3, this.header + 4, bottom - tag.h);
      tag.el.style.transform = `translate(${left.toFixed(1)}px,${top.toFixed(1)}px)`;
    });
  }

  dispose(): void {
    this.labelHost.replaceChildren();
    this.cloud.dispose();
    this.backdrop.dispose();
    this.renderer.dispose();
  }
}
