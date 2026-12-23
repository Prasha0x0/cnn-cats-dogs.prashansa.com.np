import { Box3, PerspectiveCamera, Scene, Vector3, Vector4, WebGLRenderer } from 'three';
import { Backdrop } from './backdrop';
import { Cloud, loadFrames, type Frame } from './cloud';

const tangent = Math.tan(33 * Math.PI / 360);
const radians = Math.PI / 180;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

const views: Record<string, readonly [number, number, number, number]> = {
  pets: [-4, 3, 0.85, 1.4], photo: [0, 0, 0.86, 0],
  block1: [-9, 5, 0.86, 2], block2: [-14, 7, 0.87, 2.2],
  block3: [-18, 9, 0.87, 2.4], block4: [-12, 7, 0.88, 2],
  pooled: [10, 5, 0.85, 1.6], scores: [3, 2, 0.85, 0.8],
  answers: [-2, 2, 0.88, 0.65], relief: [-9, 7, 0.86, 1.1],
};

interface Rig {
  pivot: Vector3;
  yaw: number;
  elevation: number;
  drift: number;
  distance: number;
}

function direction(yaw: number, elevation: number): Vector3 {
  const y = yaw * radians, e = elevation * radians;
  return new Vector3(Math.sin(y) * Math.cos(e), Math.sin(e), Math.cos(y) * Math.cos(e));
}

function fit(frame: Frame, width: number, height: number, focal: number, boost: number): Rig {
  const [yaw, elevation, fill, drift] = views[frame.id]!;
  const right = new Vector3(Math.cos(yaw * radians), 0, -Math.sin(yaw * radians));
  const back = direction(yaw, elevation);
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
  const sx = 2 * focal / Math.max(1, width * fill * boost);
  const sy = 2 * focal / Math.max(1, height * fill * boost);
  const diameter = frame.point * (frame.id === 'pets' ? 1.18 : 1);
  for (let k = 0; k < positions.length / 3; k++) {
    const size = frame.ink[k * 4 + 3]!;
    if (!size) continue;
    p.fromArray(positions, k * 3).sub(pivot);
    const radius = diameter * size / 256;
    distance = Math.max(distance, p.dot(back) + Math.max(
      (Math.abs(p.dot(right)) + radius) * sx, (Math.abs(p.dot(up)) + radius) * sy,
    ));
  }
  return { pivot, distance, yaw, elevation, drift };
}

function headCorners(pets: Frame): Vector3[] {
  const bounds = new Box3();
  const p = new Vector3();
  for (let i = 0; i < pets.positions.length / 3; i++) {
    if (!pets.ink[4 * i + 3]) continue;
    p.fromArray(pets.positions, 3 * i);
    if (p.x > pets.center.x && p.y >= pets.center.y + 0.17 * pets.size.y) bounds.expandByPoint(p);
  }
  if (bounds.isEmpty()) return [];
  bounds.expandByScalar(pets.point * 0.7);
  const corners: Vector3[] = [];
  for (const x of [bounds.min.x, bounds.max.x]) {
    for (const y of [bounds.min.y, bounds.max.y]) {
      for (const z of [bounds.min.z, bounds.max.z]) corners.push(new Vector3(x, y, z));
    }
  }
  return corners;
}

export async function createWorld(
  canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, labelHost: HTMLElement,
  dpr: number, signal: AbortSignal,
) {
  const frames = await loadFrames(signal);
  signal.throwIfAborted();

  const answers = frames.find(f => f.id === 'answers')!;
  for (const row of document.querySelectorAll<HTMLElement>('#answers [data-answer-label]')) {
    const label = answers.labels.find(l => l.id === row.dataset.model);
    if (label && row.dataset.answerLabel) label.text = row.dataset.answerLabel;
  }

  // The binary contains ten distinct states. Playback visits the very same
  // photo buffer twice, first at the input and again just before the relief.
  const route = [...frames.slice(0, -1), frames[1]!, frames.at(-1)!];
  return new World(canvas, gl, labelHost, dpr, route);
}

export class World {
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(33, 1, 0.02, 200);
  private readonly backdrop = new Backdrop();
  private readonly renderer: WebGLRenderer;
  private readonly cloud: Cloud;
  private readonly center = new Vector3();
  private readonly point = new Vector3();
  private readonly dog: Vector3[];
  private readonly head = new Vector4(0.1, 0.35, 0.35, 0.65);
  private readonly cache = new Map<string, Rig>();
  private readonly host: HTMLElement | null;
  private rugMeasured = false;
  private shown = -2;
  private tags: { el: HTMLElement; w: number; h: number }[] = [];
  private width = 0;
  private height = 0;
  private left = 0;
  private right = 1;
  private top = 60;
  private header = 60;
  private density = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement, gl: WebGL2RenderingContext,
    private readonly labelHost: HTMLElement, private readonly cap: number,
    private readonly frames: Frame[],
  ) {
    this.host = canvas.closest<HTMLElement>('.j-journey');
    this.renderer = new WebGLRenderer({ canvas, context: gl, alpha: false, antialias: false });
    this.renderer.debug.onShaderError = () => { throw new Error('Scene shader failed to link'); };
    this.cloud = new Cloud(frames);
    this.dog = headCorners(frames[0]!);
    for (const f of frames) {
      if (f.lattice) {
        const [yaw, elevation] = views[f.id]!;
        this.cloud.orderImage(f, direction(yaw, elevation));
      }
    }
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
    this.left = w < 720 ? 6 : w * 0.415;
    this.right = w < 720 ? w - 6 : w - (w >= 1100 ? 52 : 12);
    this.top = header + 4;
    this.renderer.setPixelRatio(density);
    this.renderer.setSize(w, h, false);
    this.cache.clear();
    this.shown = -2;
    this.rugMeasured = false;
    this.host?.style.removeProperty('--j-rug-bottom');
  }

  private rig(index: number, bottom: number): Rig {
    const key = `${index}/${bottom}`;
    const known = this.cache.get(key);
    if (known) return known;
    const boost = this.width < 720 ? 1.045 : index >= 2 && index <= 8 ? 1.09 : 1;
    const rig = fit(this.frames[index]!, this.right - this.left,
      Math.max(1, bottom - this.top), this.height / (2 * tangent), boost);
    if (this.cache.size >= 96) this.cache.clear();
    this.cache.set(key, rig);
    return rig;
  }

  draw(value: number, time: number, px: number, py: number, phoneEdge?: number): void {
    const i = Math.floor(value);
    const j = Math.min(i + 1, this.frames.length - 1);
    const a = this.frames[i]!;
    const b = this.frames[j]!;
    const t = value - i;
    const w = this.width, h = this.height;
    const phone = w < 720;
    const bottom = phone ? Math.round(clamp(phoneEdge ?? h * 0.54, this.top + 1, h * 0.65)) : h - 12;
    const ra = this.rig(i, bottom), rb = this.rig(j, bottom);
    this.center.lerpVectors(ra.pivot, rb.pivot, t);
    const drift = lerp(ra.drift, rb.drift, t);
    const yaw = radians * (lerp(ra.yaw, rb.yaw, t) + drift * (Math.sin(time * 0.17) + px * 0.45));
    const elevation = radians * (lerp(ra.elevation, rb.elevation, t) +
      drift * (0.38 * Math.sin(time * 0.13) + py * 0.25));
    const surface = !!a.lattice && !!b.lattice;
    const distance = lerp(ra.distance, rb.distance, t) * (surface ? 1 : 1 + 0.07 * Math.sin(t * Math.PI));
    this.camera.position.set(Math.sin(yaw) * Math.cos(elevation), Math.sin(elevation),
      Math.cos(yaw) * Math.cos(elevation)).multiplyScalar(distance).add(this.center);
    this.camera.lookAt(this.center);
    const network = clamp(Math.min(value - 1, 9 - value), 0, 1);
    const cx = (this.left + this.right) / 2;
    const cy = (this.top + bottom) / 2 - (phone ? 0 : network * h * 0.016);
    this.camera.setViewOffset(w, h, w / 2 - cx, h / 2 - cy, w, h);
    this.camera.updateMatrixWorld();

    this.point.lerpVectors(a.center, b.center, t);
    this.point.y -= lerp(a.size.y, b.size.y, t) / 2;
    this.point.project(this.camera);
    const footX = (this.point.x + 1) / 2, footY = (this.point.y + 1) / 2;
    const room = Math.max(0.05, Math.min((this.right - this.left) / h * 1.55, (bottom - this.top) / h * 1.20));
    if (value < 1 && this.dog.length) {
      this.head.set(Infinity, Infinity, -Infinity, -Infinity);
      for (const corner of this.dog) {
        this.point.copy(corner).project(this.camera);
        const x = ((this.point.x + 1) / 2 - footX) * w / (h * room);
        const y = ((this.point.y + 1) / 2 - footY) / room;
        this.head.x = Math.min(this.head.x, x);
        this.head.y = Math.min(this.head.y, y);
        this.head.z = Math.max(this.head.z, x);
        this.head.w = Math.max(this.head.w, y);
      }
    }
    if (phone && phoneEdge !== undefined && value === 0 && !this.rugMeasured) {
      // The front fringe lies at room coordinate y = -0.108.
      const rugBottom = Math.round(h * (1 - footY + 0.108 * room));
      this.host?.style.setProperty('--j-rug-bottom', `${rugBottom}px`);
      this.rugMeasured = true;
    }
    this.backdrop.set(w, h, footX, footY, room, time, network, clamp(1 - value, 0, 1), this.head);
    this.cloud.frame(this.canvas.width, this.canvas.height, 2 * this.left / w - 1,
      1 - 2 * bottom / h, 2 * this.right / w - 1, 1 - 2 * this.top / h);
    this.cloud.set(i, t, time, this.canvas.height / (2 * tangent));
    this.renderer.render(this.scene, this.camera);

    const labelIndex = Math.round(value);
    const labels = this.frames[labelIndex]!.labels;
    if (labelIndex !== this.shown) {
      this.shown = labelIndex;
      const elements = labels.map(label => {
        const el = document.createElement('span');
        el.textContent = label.text;
        return el;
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
    this.host?.style.removeProperty('--j-rug-bottom');
    this.labelHost.replaceChildren();
    this.cloud.dispose();
    this.backdrop.dispose();
    this.renderer.dispose();
  }
}
