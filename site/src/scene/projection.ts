import type { Frame } from './data';

export const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
export const mix = (a: number, b: number, t: number) => a + (b-a)*t;
export const nightAt = (v: number) => clamp(Math.min(v-1, 9-v));
export const smooth = (t: number) => t*t*(3-2*t);
const radians = Math.PI/180;
const tangent = Math.tan(33*radians/2);

const views: Record<string, readonly [number,number,number,number]> = {
  pets: [-4,3,.85,1.4], photo: [0,0,.86,0], block1: [-9,5,.86,2],
  block2: [-14,7,.87,2.2], block3: [-18,9,.87,2.4], block4: [-12,7,.88,2],
  pooled: [10,5,.85,1.6], scores: [3,2,.85,.8], answers: [-2,2,.88,.65], relief: [-9,7,.86,1.1],
};

export function basis(yaw: number, elevation: number, out: Float64Array) {
  const y = yaw*radians, e = elevation*radians;
  const cy = Math.cos(y), sy = Math.sin(y), ce = Math.cos(e), se = Math.sin(e);
  out[0]=cy; out[1]=0; out[2]=-sy;
  out[3]=-sy*se; out[4]=ce; out[5]=-cy*se;
  out[6]=sy*ce; out[7]=se; out[8]=cy*ce;
}

export function restingBasis(frame: Frame, out: Float64Array) {
  const v = views[frame.id]!;
  basis(v[0], v[1], out);
}

export class Projection {
  readonly axes = new Float64Array(9);
  private readonly rigs: Float64Array;
  private readonly edges: Float64Array;
  width = 1; height = 1; header = 60; focal = 1;
  left = 0; right = 1; top = 64; bottom = 1; cx = 0; cy = 0;
  x = 0; y = 0; z = 0; distance = 1;
  screenX = 0; screenY = 0; depth = 1;

  constructor(readonly frames: Frame[]) {
    this.rigs = new Float64Array(frames.length*4);
    this.edges = new Float64Array(frames.length).fill(-1);
  }

  resize(w: number, h: number, header: number) {
    if (w === this.width && h === this.height && header === this.header) return;
    this.width=w; this.height=h; this.header=header;
    this.left = w < 720 ? 6 : w*.415;
    this.right = w < 720 ? w-6 : w-(w >= 1100 ? 52 : 12);
    this.top = header+4;
    this.focal = h/(2*tangent);
    this.edges.fill(-1);
  }

  private fit(index: number) {
    if (this.edges[index] === this.bottom) return;
    this.edges[index] = this.bottom;
    const frame = this.frames[index]!, p = frame.positions, ink = frame.ink;
    const b = this.axes, r = index*4, v = views[frame.id]!;
    basis(v[0], v[1], b);
    let l=Infinity, h=-Infinity, u=-Infinity, d=Infinity;
    for (let k=0, s=3; k<p.length; k+=3,s+=4) {
      if (!ink[s]) continue;
      const x=p[k]!, y=p[k+1]!, z=p[k+2]!;
      const vx=x*b[0]!+z*b[2]!, vy=x*b[3]!+y*b[4]!+z*b[5]!;
      l=Math.min(l,vx); h=Math.max(h,vx); d=Math.min(d,vy); u=Math.max(u,vy);
    }
    const c = frame.center;
    const z0=c[0]!*b[6]!+c[1]!*b[7]!+c[2]!*b[8]!;
    const mx=(l+h)/2, my=(d+u)/2;
    const x0=Number.isFinite(mx) ? b[0]!*mx+b[3]!*my+b[6]!*z0 : c[0]!;
    const y0=Number.isFinite(mx) ? b[4]!*my+b[7]!*z0 : c[1]!;
    const cz=Number.isFinite(mx) ? b[2]!*mx+b[5]!*my+b[8]!*z0 : c[2]!;
    const boost=this.width<720 ? 1.045 : index>=2 && index<=8 ? 1.09 : 1;
    const sx=2*this.focal/Math.max(1,(this.right-this.left)*v[2]*boost);
    const sy=2*this.focal/Math.max(1,(this.bottom-this.top)*v[2]*boost);
    const diameter=frame.point*(frame.id==='pets'?1.18:1);
    let dist=Math.max(.15, frame.size[2]!*.25);
    for (let k=0,s=3; k<p.length; k+=3,s+=4) {
      if (!ink[s]) continue;
      const x=p[k]!-x0,y=p[k+1]!-y0,z=p[k+2]!-cz;
      const radius=diameter*ink[s]!/256;
      dist=Math.max(dist,x*b[6]!+y*b[7]!+z*b[8]!+Math.max(
        (Math.abs(x*b[0]!+z*b[2]!)+radius)*sx,
        (Math.abs(x*b[3]!+y*b[4]!+z*b[5]!)+radius)*sy));
    }
    this.rigs[r]=x0; this.rigs[r+1]=y0; this.rigs[r+2]=cz; this.rigs[r+3]=dist;
  }

  set(value: number,time: number,px: number,py: number,phoneEdge?: number) {
    const i=Math.floor(value), j=Math.min(i+1,this.frames.length-1), t=value-i;
    const a=this.frames[i]!, b=this.frames[j]!, av=views[a.id]!, bv=views[b.id]!;
    const phone=this.width<720;
    this.bottom=phone ? Math.round(clamp(phoneEdge??this.height*.54,this.top+1,this.height*.65)) : this.height-12;
    this.fit(i); this.fit(j);
    const r=i*4,s=j*4, rigs=this.rigs;
    this.x=mix(rigs[r]!,rigs[s]!,t); this.y=mix(rigs[r+1]!,rigs[s+1]!,t);
    this.z=mix(rigs[r+2]!,rigs[s+2]!,t);
    this.distance=mix(rigs[r+3]!,rigs[s+3]!,t)*(a.lattice && b.lattice ? 1 : 1+.07*Math.sin(t*Math.PI));
    const drift=mix(av[3],bv[3],t);
    basis(mix(av[0],bv[0],t)+drift*(Math.sin(time*.17)+px*.45),
      mix(av[1],bv[1],t)+drift*(.38*Math.sin(time*.13)+py*.25),this.axes);
    this.cx=(this.left+this.right)/2;
    this.cy=(this.top+this.bottom)/2-(phone?0:nightAt(value)*this.height*.016);
  }

  project(x: number,y: number,z: number) {
    x-=this.x; y-=this.y; z-=this.z;
    const b=this.axes;
    this.depth=Math.max(.02,this.distance-(x*b[6]!+y*b[7]!+z*b[8]!));
    const f=this.focal/this.depth;
    this.screenX=this.cx+f*(x*b[0]!+z*b[2]!);
    this.screenY=this.cy-f*(x*b[3]!+y*b[4]!+z*b[5]!);
  }
}

// The GPU and CPU consume the same per-particle delay, phase and arc length.
// A small lookup table samples the same smoothstep and winding angle for Lite.
export const turn = 2.1;
export const flightGLSL = `
  float q = surface ? blend : clamp((blend-flight.x)*${1/.85},0.0,1.0);
  float t = q*q*(3.0-2.0*q);
  float arc = surface ? 0.0 : 4.0*t*(1.0-t)*flight.w;
  float sn=sin(t*${turn}), cs=cos(t*${turn});
  vec3 bow=arc*vec3(flight.y*cs-flight.z*sn,0.5+0.45*flight.z,flight.z*cs+flight.y*sn);
`;

export class Flight {
  readonly data: Float32Array;
  readonly curve = new Float32Array(4097*4);
  private pair = -1;
  constructor(private readonly frames: Frame[]) {
    const n=frames[0]!.positions.length/3;
    this.data=new Float32Array(4*n);
    for(let i=0;i<n;i++) {
      const seed=(i*.61803398875)%1, phase=2*Math.PI*seed;
      this.data[4*i]=.15*seed; this.data[4*i+1]=Math.cos(phase); this.data[4*i+2]=Math.sin(phase);
    }
    for(let i=0;i<=4096;i++) {
      const t=smooth(i/4096), arc=4*t*(1-t);
      this.curve[4*i]=t; this.curve[4*i+1]=arc*Math.cos(turn*t);
      this.curve[4*i+2]=arc*Math.sin(turn*t); this.curve[4*i+3]=arc;
    }
  }

  set(i: number) {
    if (this.pair===i) return;
    this.pair=i;
    const a=this.frames[i]!.positions,b=(this.frames[i+1]??this.frames[i]!).positions;
    for(let k=0,s=3;k<a.length;k+=3,s+=4) {
      const x=b[k]!-a[k]!, y=b[k+1]!-a[k+1]!, z=b[k+2]!-a[k+2]!;
      this.data[s]=.14*Math.min(1,Math.sqrt(x*x+y*y+z*z));
    }
  }

  sample(blend: number, delay: number, surface: boolean) {
    return 4*Math.round(4096*(surface?blend:clamp((blend-delay)/.85)));
  }
}
