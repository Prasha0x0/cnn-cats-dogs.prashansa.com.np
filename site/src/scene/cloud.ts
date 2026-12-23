import {
  BufferAttribute, BufferGeometry, Points, ShaderMaterial, Vector2, Vector3, Vector4,
} from 'three';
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

interface Lattice {
  across: Float32Array;
  down: Float32Array;
}

export interface Frame {
  id: string;
  center: Vector3;
  size: Vector3;
  point: number;
  labels: { id: string; text: string; at: Vector3 }[];
  positions: Float32Array;
  ink: Uint8Array;
  lattice: Lattice | null;
}

function vector(values: number[]): Vector3 {
  if (!Array.isArray(values) || values.length !== 3 || !values.every(Number.isFinite)) {
    throw new Error('Invalid scene coordinates');
  }
  return new Vector3(values[0], values[1], values[2]);
}

function lattice(id: string, positions: Float32Array, n: number): Lattice | null {
  if (id !== 'photo' && id !== 'relief') return null;
  const side = Math.sqrt(n);
  const across = new Float32Array(positions.length);
  const down = new Float32Array(positions.length);
  for (let i = 0; i < n; i++) {
    const x = i % side;
    const y = Math.floor(i / side);
    const left = x > 0 ? i - 1 : i;
    const right = x + 1 < side ? i + 1 : i;
    const top = y > 0 ? i - side : i;
    const bottom = y + 1 < side ? i + side : i;
    for (let axis = 0; axis < 3; axis++) {
      across[3 * i + axis] = (positions[3 * right + axis]! - positions[3 * left + axis]!) / (right - left);
      down[3 * i + axis] = (positions[3 * bottom + axis]! - positions[3 * top + axis]!) / ((bottom - top) / side);
    }
  }
  return { across, down };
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
      labels: entry.labels.map(label => ({
        id: label.id, text: label.text.replace(/(\d)\s*[xX]\s*(?=\d)/g, '$1 × '),
        at: vector(label.at),
      })),
      ink: new Uint8Array(bytes, start + n * 6, n * 4),
      lattice: lattice(entry.id, positions, n),
    };
  });
}

const vertexShader = `
attribute vec3 destination, acrossA, downA, acrossB, downB;
attribute vec4 inkA, inkB;
attribute float seed;
uniform float blend, clockTime, focal, diameterA, diameterB;
uniform vec2 bufferSize, imageEnds, petEnds;
uniform vec4 safeFrame;
uniform vec3 petCenter, petExtent;
varying vec3 pigment;
varying float coverage, squareMix, depthBulge, petMix;

vec2 projectedStep(vec4 clip, vec3 stepWorld) {
  vec4 other = clip + projectionMatrix * modelViewMatrix * vec4(stepWorld,0.0);
  return 0.5*bufferSize*(other.xy/max(0.01,other.w)-clip.xy/max(0.01,clip.w));
}

void main() {
  bool surface = imageEnds.x > 0.5 && imageEnds.y > 0.5;
  float phase = 6.2831853*seed;
  float t = surface ? smoothstep(0.0,1.0,blend)
    : smoothstep(0.0,1.0,clamp((blend-0.15*seed)/0.85,0.0,1.0));
  vec3 delta = destination-position;
  float arc = surface ? 0.0 : 4.0*t*(1.0-t)*min(length(delta)*0.14,0.14);
  vec3 p = mix(position,destination,t);
  squareMix = mix(imageEnds.x,imageEnds.y,t);
  petMix = mix(petEnds.x,petEnds.y,t);
  vec3 relative = (p-petCenter)/max(petExtent,vec3(0.001));
  float breath = petMix*sin(clockTime*0.73)*smoothstep(-0.42,0.15,relative.y);
  p.y += 0.0030*breath;
  p.z += 0.0035*breath;
  vec4 base = projectionMatrix*modelViewMatrix*vec4(p,1.0);
  vec3 bow = arc*vec3(cos(phase+t*2.1),0.5+0.45*sin(phase),sin(phase+t*2.1));
  vec4 mv = modelViewMatrix*vec4(p+bow,1.0);
  vec4 clip = projectionMatrix*mv;
  float normalSize = mix(inkA.a*diameterA,inkB.a*diameterB,t)*(255.0/128.0);
  float z = max(0.02,-mv.z);
  float pixels = normalSize*focal/z;
  if (squareMix > 0.0) {
    vec2 dx = abs(projectedStep(clip,mix(acrossA,acrossB,t)));
    vec2 dy = abs(projectedStep(clip,mix(downA,downB,t)));
    vec2 footprint = dx+dy;
    pixels = mix(pixels,ceil(1.06*max(footprint.x,footprint.y)),squareMix);
  }
  gl_PointSize = clamp(pixels,1.0,96.0);
  gl_Position = clip;
  if (!surface && blend > 0.0 && blend < 1.0) {
    vec2 margin = gl_PointSize/bufferSize;
    vec2 lo = safeFrame.xy+margin;
    vec2 hi = max(lo,safeFrame.zw-margin);
    vec2 start = clamp(base.xy/max(0.01,base.w),lo,hi);
    vec2 travel = clip.xy/max(0.01,clip.w)-base.xy/max(0.01,base.w);
    vec2 room = mix(start-lo,hi-start,step(vec2(0.0),travel));
    vec2 limit = room/max(abs(travel),vec2(0.00001));
    gl_Position.xy = (start+travel*clamp(min(limit.x,limit.y),0.0,1.0))*clip.w;
  }
  coverage = clamp(pixels,0.0,1.0)*min(1.0,mix(inkA.a,inkB.a,t)*255.0);
  pigment = mix(inkA.rgb,inkB.rgb,t);
  float face = petMix*(1.0-smoothstep(-0.22,-0.04,relative.x))*smoothstep(0.0,0.19,relative.y);
  pigment += 0.12*face*pigment*(1.0-pigment);
  depthBulge = petMix*(-projectionMatrix[3][2])*normalSize*0.16/(z*z);
}`;

const fragmentShader = `
varying vec3 pigment;
varying float coverage, squareMix, depthBulge, petMix;
void main() {
  vec2 q = gl_PointCoord*2.0-1.0;
  float r2 = dot(q,q);
  float alpha = coverage*mix(1.0-smoothstep(0.70,1.0,r2),1.0,squareMix);
  if (alpha < 0.025) discard;
  gl_FragDepth = max(0.0,gl_FragCoord.z-depthBulge*sqrt(max(0.0,1.0-r2)));
  float light = 1.025-0.052*r2-0.031*(q.x+q.y);
  gl_FragColor = vec4(pigment*mix(light,1.0,max(squareMix,petMix)),alpha);
}`;

export class Cloud {
  private readonly geometry = new BufferGeometry();
  private readonly uniforms = {
    blend: { value: 0 }, clockTime: { value: 0 }, focal: { value: 1 },
    diameterA: { value: 1 }, diameterB: { value: 1 },
    imageEnds: { value: new Vector2() }, petEnds: { value: new Vector2() },
    petCenter: { value: new Vector3() }, petExtent: { value: new Vector3() },
    bufferSize: { value: new Vector2(1, 1) }, safeFrame: { value: new Vector4(-1, -1, 1, 1) },
  };
  private readonly material = new ShaderMaterial({
    uniforms: this.uniforms, vertexShader, fragmentShader, transparent: true,
    depthTest: true, depthWrite: true, toneMapped: false,
  });
  readonly object = new Points(this.geometry, this.material);
  private pair = -1;
  private readonly identity: Uint16Array;
  private readonly drawIndex: BufferAttribute;
  private readonly imageOrders = new Map<string, Uint16Array>();
  private activeOrder: Uint16Array;

  constructor(private readonly frames: Frame[]) {
    const pets = frames[0]!;
    const n = pets.positions.length / 3;
    this.identity = Uint16Array.from({ length: n }, (_, i) => i);
    this.activeOrder = this.identity;
    this.drawIndex = new BufferAttribute(this.identity.slice(), 1);
    this.geometry.setIndex(this.drawIndex);
    this.uniforms.petCenter.value.copy(pets.center);
    this.uniforms.petExtent.value.copy(pets.size);
    for (const name of ['position', 'destination', 'acrossA', 'downA', 'acrossB', 'downB']) {
      this.geometry.setAttribute(name, new BufferAttribute(new Float32Array(n * 3), 3));
    }
    for (const name of ['inkA', 'inkB']) {
      this.geometry.setAttribute(name, new BufferAttribute(new Uint8Array(n * 4), 4, true));
    }
    const seeds = Float32Array.from({ length: n }, (_, i) => (i * 0.61803398875) % 1);
    this.geometry.setAttribute('seed', new BufferAttribute(seeds, 1));
    this.object.frustumCulled = false;
  }

  orderImage(frame: Frame, direction: Vector3): void {
    if (!frame.lattice || this.imageOrders.has(frame.id)) return;
    const order = this.identity.slice();
    const depth = new Float32Array(order.length);
    for (let i = 0; i < order.length; i++) {
      depth[i] = frame.positions[i * 3]! * direction.x +
        frame.positions[i * 3 + 1]! * direction.y + frame.positions[i * 3 + 2]! * direction.z;
    }
    order.sort((a, b) => depth[a]! - depth[b]! || a - b);
    this.imageOrders.set(frame.id, order);
  }

  frame(width: number, height: number, left: number, bottom: number, right: number, top: number): void {
    this.uniforms.bufferSize.value.set(width, height);
    this.uniforms.safeFrame.value.set(left, bottom, right, top);
  }

  set(index: number, blend: number, time: number, focal: number): void {
    const a = this.frames[index]!;
    const b = this.frames[index + 1] ?? a;
    if (this.pair !== index) {
      const upload = (name: string, values: Float32Array | Uint8Array) => {
        const attr = this.geometry.getAttribute(name) as BufferAttribute;
        attr.set(values);
        attr.needsUpdate = true;
      };
      upload('position', a.positions);
      upload('destination', b.positions);
      upload('inkA', a.ink);
      upload('inkB', b.ink);
      const first = a.lattice ?? b.lattice;
      const second = b.lattice ?? first;
      if (first && second) {
        upload('acrossA', first.across);
        upload('downA', first.down);
        upload('acrossB', second.across);
        upload('downB', second.down);
      }
      this.uniforms.imageEnds.value.set(Number(!!a.lattice), Number(!!b.lattice));
      this.uniforms.petEnds.value.set(Number(a.id === 'pets'), Number(b.id === 'pets'));
      this.uniforms.diameterA.value = a.point * (a.id === 'pets' ? 1.18 : 1);
      this.uniforms.diameterB.value = b.point * (b.id === 'pets' ? 1.18 : 1);
      this.pair = index;
    }

    let image: Frame | null = null;
    if (a.lattice && blend === 0) image = a;
    else if (b.lattice && (a.lattice || blend === 1)) image = b;
    this.material.depthWrite = !image;
    const order = image ? this.imageOrders.get(image.id) ?? this.identity : this.identity;
    if (order !== this.activeOrder) {
      this.drawIndex.set(order);
      this.drawIndex.needsUpdate = true;
      this.activeOrder = order;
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
