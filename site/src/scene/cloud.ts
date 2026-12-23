import { BufferAttribute, BufferGeometry, Points, ShaderMaterial, Vector2, Vector3, Vector4 } from 'three';
import cloudUrl from '../assets/scene/cloud.bin?url';
import metadata from '../data/scene.json';

const stateIds = [
  'pets', 'photo', 'block1', 'block2', 'block3', 'block4', 'pooled', 'scores', 'answers', 'relief',
] as const;

interface Entry {
  id: string;
  scale: number;
  point: number;
  center: number[];
  size: number[];
  labels: { id: string; text: string; at: number[] }[];
}

export interface Frame {
  id: string;
  center: Vector3;
  size: Vector3;
  point: number;
  labels: { text: string; at: Vector3 }[];
  positions: Float32Array;
  ink: Uint8Array;
  pitch: Vector2;
}

function vector(values: number[]): Vector3 {
  if (!Array.isArray(values) || values.length !== 3 || !values.every(Number.isFinite)) {
    throw new Error('Invalid scene coordinates');
  }
  return new Vector3(values[0], values[1], values[2]);
}

// Photo and relief share row-major pixel identity. Measure the lattice in its
// image plane. Relief depth is handled separately by the perspective projection.
function pixelPitch(id: string, pos: Float32Array, n: number): Vector2 {
  if (id !== 'photo' && id !== 'relief') return new Vector2();
  const side = Math.sqrt(n);
  let width = 0;
  let height = 0;
  for (let k = 0; k < side; k++) {
    const row = 3 * k * side;
    const col = 3 * k + 1;
    width += Math.abs(pos[row + 3 * (side - 1)]! - pos[row]!);
    height += Math.abs(pos[col + 3 * (side - 1) * side]! - pos[col]!);
  }
  return new Vector2(width, height).divideScalar(side * (side - 1));
}

export async function loadFrames(signal: AbortSignal): Promise<Frame[]> {
  const { n, version } = metadata;
  const entries: Entry[] = metadata.states;
  if (version !== 2 || n !== 9216 || entries.length !== stateIds.length) {
    throw new Error('Unsupported scene format');
  }
  const response = await fetch(cloudUrl, { signal });
  if (!response.ok) throw new Error(`Cloud request failed (${response.status})`);
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== entries.length * n * 10) throw new Error('Unexpected cloud length');
  const view = new DataView(bytes);
  return entries.map((entry, i) => {
    const { scale, point } = entry;
    if (entry.id !== stateIds[i] || !Number.isFinite(scale) || scale <= 0 ||
        !Number.isFinite(point) || point <= 0) throw new Error('Invalid cloud state');
    const start = i * n * 10;
    const positions = new Float32Array(n * 3);
    for (let k = 0; k < positions.length; k++) {
      positions[k] = view.getInt16(start + k * 2, true) * scale / 32767;
    }
    const size = vector(entry.size);
    if (Math.min(size.x, size.y, size.z) < 0) throw new Error('Invalid scene bounds');
    return {
      id: entry.id, center: vector(entry.center), size, point, positions,
      labels: entry.labels.map(label => ({ text: label.text, at: vector(label.at) })),
      ink: new Uint8Array(bytes, start + n * 6, n * 4),
      pitch: pixelPitch(entry.id, positions, n),
    };
  });
}

const vertexShader = `
attribute vec3 destination;
attribute vec4 inkA, inkB;
attribute float seed;
uniform float blend, clockTime, focal, diameterA, diameterB;
uniform vec2 pitchA, pitchB, bufferSize;
uniform vec4 safeFrame;
varying vec3 pigment;
varying float coverage, squareMix, spriteSize;

void main() {
  float phase = 6.2831853 * seed;
  float t = smoothstep(0.0, 1.0, clamp((blend - 0.15 * seed) / 0.85, 0.0, 1.0));
  vec3 delta = destination - position;
  float arc = 4.0*t*(1.0-t) * min(length(delta)*0.14, 0.14);
  vec3 p = mix(position, destination, t);
  float squareA = step(0.000001, pitchA.x);
  float squareB = step(0.000001, pitchB.x);
  squareMix = mix(squareA, squareB, t);
  p.y += (1.0-squareMix)*0.0016*sin(clockTime*0.64)*p.y;
  vec4 base = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  vec3 bow = arc * vec3(cos(phase + t*2.1), 0.5 + 0.45*sin(phase), sin(phase + t*2.1));
  vec4 mv = modelViewMatrix * vec4(p + bow, 1.0);
  vec4 clip = projectionMatrix * mv;

  float normalSize = mix(inkA.a * diameterA, inkB.a * diameterB, t) * (255.0/128.0);
  float projection = focal / max(0.02,-mv.z);
  float cellA = max(pitchA.x,pitchA.y);
  float cellB = max(pitchB.x,pitchB.y);
  float cell = mix(squareA*cellA, squareB*cellB, t) / max(0.00001,squareMix);
  // Slight overlap covers subpixel rasterisation at non-integer phone DPRs.
  float pixels = mix(normalSize*projection, cell*projection + 0.65, squareMix);
  spriteSize = clamp(pixels, 1.0, 96.0);
  gl_PointSize = spriteSize;
  gl_Position = clip;
  if (blend > 0.0 && blend < 1.0) {
    vec2 margin = spriteSize / bufferSize;
    vec2 lo = safeFrame.xy + margin;
    vec2 hi = max(lo, safeFrame.zw - margin);
    vec2 start = clamp(base.xy / max(0.01,base.w),lo,hi);
    vec2 travel = clip.xy / max(0.01,clip.w) - base.xy / max(0.01,base.w);
    vec2 room = mix(start-lo,hi-start,step(vec2(0.0),travel));
    vec2 limit = room / max(abs(travel),vec2(0.00001));
    gl_Position.xy = (start + travel*clamp(min(limit.x,limit.y),0.0,1.0))*clip.w;
  }
  coverage = clamp(pixels,0.0,1.0) * min(1.0,mix(inkA.a,inkB.a,t)*255.0);
  pigment = mix(inkA.rgb, inkB.rgb, t);
}`;

const fragmentShader = `
varying vec3 pigment;
varying float coverage, squareMix, spriteSize;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float radius = mix(length(q),max(abs(q.x),abs(q.y)),squareMix);
  float feather = mix(0.24,min(0.12,0.48/spriteSize),squareMix);
  float alpha = (1.0-smoothstep(1.0-feather,1.0,radius))*coverage;
  if (alpha < 0.02) discard;
  float light = 1.025 - 0.052*dot(q,q) - 0.031*(q.x+q.y);
  gl_FragColor = vec4(pigment*mix(light,1.0,squareMix),alpha);
}`;

export class Cloud {
  private readonly geometry = new BufferGeometry();
  private readonly uniforms = {
    blend: { value: 0 }, clockTime: { value: 0 }, focal: { value: 1 },
    diameterA: { value: 1 }, diameterB: { value: 1 },
    pitchA: { value: new Vector2() }, pitchB: { value: new Vector2() },
    bufferSize: { value: new Vector2(1, 1) }, safeFrame: { value: new Vector4(-1, -1, 1, 1) },
  };
  private readonly material = new ShaderMaterial({
    uniforms: this.uniforms, vertexShader, fragmentShader, transparent: true,
    depthWrite: true, toneMapped: false,
  });
  readonly object = new Points(this.geometry, this.material);
  private pair = -1;

  constructor(private readonly frames: Frame[]) {
    const n = frames[0]!.positions.length / 3;
    for (const name of ['position', 'destination']) {
      this.geometry.setAttribute(name, new BufferAttribute(new Float32Array(n * 3), 3));
    }
    for (const name of ['inkA', 'inkB']) {
      this.geometry.setAttribute(name, new BufferAttribute(new Uint8Array(n * 4), 4, true));
    }
    const seeds = Float32Array.from({ length: n }, (_, i) => (i * 0.61803398875) % 1);
    this.geometry.setAttribute('seed', new BufferAttribute(seeds, 1));
    this.object.frustumCulled = false;
  }

  frame(width: number, height: number, left: number, bottom: number, right: number, top: number): void {
    this.uniforms.bufferSize.value.set(width, height);
    this.uniforms.safeFrame.value.set(left, bottom, right, top);
  }

  set(index: number, blend: number, time: number, focal: number): void {
    if (this.pair !== index) {
      const a = this.frames[index]!;
      const b = this.frames[index + 1] ?? a;
      const upload = (name: string, values: Float32Array | Uint8Array) => {
        const attr = this.geometry.getAttribute(name) as BufferAttribute;
        attr.set(values);
        attr.needsUpdate = true;
      };
      upload('position', a.positions);
      upload('destination', b.positions);
      upload('inkA', a.ink);
      upload('inkB', b.ink);
      this.uniforms.diameterA.value = a.point;
      this.uniforms.diameterB.value = b.point;
      this.uniforms.pitchA.value.copy(a.pitch);
      this.uniforms.pitchB.value.copy(b.pitch);
      this.pair = index;
    }
    this.uniforms.blend.value = blend;
    this.uniforms.clockTime.value = time;
    this.uniforms.focal.value = focal;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
