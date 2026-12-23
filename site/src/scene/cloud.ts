import { BufferAttribute, BufferGeometry, Points, ShaderMaterial, Vector2, Vector3, Vector4 } from 'three';
import type { Frame } from './data';
import { Flight, flightGLSL, restingBasis } from './projection';

const vertexShader=`
attribute vec3 destination, acrossA, downA, acrossB, downB;
attribute vec4 inkA, inkB, flight;
uniform float blend, clockTime, focal, diameterA, diameterB;
uniform vec2 bufferSize, imageEnds, petEnds;
uniform vec4 safeFrame;
uniform vec3 petCenter, petExtent;
varying vec3 pigment;
varying float coverage, squareMix, depthBulge, petMix;

vec2 projectedStep(vec4 clip, vec3 stepWorld) {
  vec4 other=clip+projectionMatrix*modelViewMatrix*vec4(stepWorld,0.0);
  return 0.5*bufferSize*(other.xy/max(0.01,other.w)-clip.xy/max(0.01,clip.w));
}
void main() {
  bool surface=imageEnds.x>0.5 && imageEnds.y>0.5;
  ${flightGLSL}
  vec3 p=mix(position,destination,t);
  squareMix=mix(imageEnds.x,imageEnds.y,t);
  petMix=mix(petEnds.x,petEnds.y,t);
  vec3 relative=(p-petCenter)/max(petExtent,vec3(0.001));
  float breath=petMix*sin(clockTime*0.73)*smoothstep(-0.42,0.15,relative.y);
  p.y+=0.0030*breath;
  p.z+=0.0035*breath;
  vec4 base=projectionMatrix*modelViewMatrix*vec4(p,1.0);
  vec4 mv=modelViewMatrix*vec4(p+bow,1.0);
  vec4 clip=projectionMatrix*mv;
  float normalSize=mix(inkA.a*diameterA,inkB.a*diameterB,t)*(255.0/128.0);
  float z=max(0.02,-mv.z);
  float pixels=normalSize*focal/z;
  if(squareMix>0.0) {
    vec2 dx=abs(projectedStep(clip,mix(acrossA,acrossB,t)));
    vec2 dy=abs(projectedStep(clip,mix(downA,downB,t)));
    vec2 footprint=dx+dy;
    pixels=mix(pixels,ceil(1.06*max(footprint.x,footprint.y)),squareMix);
  }
  gl_PointSize=clamp(pixels,1.0,96.0);
  gl_Position=clip;
  if(!surface && blend>0.0 && blend<1.0) {
    vec2 margin=gl_PointSize/bufferSize;
    vec2 lo=safeFrame.xy+margin, hi=max(lo,safeFrame.zw-margin);
    vec2 start=clamp(base.xy/max(0.01,base.w),lo,hi);
    vec2 travel=clip.xy/max(0.01,clip.w)-base.xy/max(0.01,base.w);
    vec2 room=mix(start-lo,hi-start,step(vec2(0.0),travel));
    vec2 limit=room/max(abs(travel),vec2(0.00001));
    gl_Position.xy=(start+travel*clamp(min(limit.x,limit.y),0.0,1.0))*clip.w;
  }
  coverage=clamp(pixels,0.0,1.0)*min(1.0,mix(inkA.a,inkB.a,t)*255.0);
  pigment=mix(inkA.rgb,inkB.rgb,t);
  float face=petMix*(1.0-smoothstep(-0.22,-0.04,relative.x))*smoothstep(0.0,0.19,relative.y);
  pigment+=0.12*face*pigment*(1.0-pigment);
  depthBulge=petMix*(-projectionMatrix[3][2])*normalSize*0.16/(z*z);
}`;
const fragmentShader=`
varying vec3 pigment;
varying float coverage,squareMix,depthBulge,petMix;
void main() {
  vec2 q=gl_PointCoord*2.0-1.0;
  float r2=dot(q,q);
  float alpha=coverage*mix(1.0-smoothstep(0.70,1.0,r2),1.0,squareMix);
  if(alpha<0.025) discard;
  gl_FragDepth=max(0.0,gl_FragCoord.z-depthBulge*sqrt(max(0.0,1.0-r2)));
  float light=1.025-0.052*r2-0.031*(q.x+q.y);
  gl_FragColor=vec4(pigment*mix(light,1.0,max(squareMix,petMix)),alpha);
}`;

export class Cloud {
  private readonly geometry=new BufferGeometry();
  private readonly u={
    blend:{value:0},clockTime:{value:0},focal:{value:1},diameterA:{value:1},diameterB:{value:1},
    imageEnds:{value:new Vector2()},petEnds:{value:new Vector2()},
    petCenter:{value:new Vector3()},petExtent:{value:new Vector3()},
    bufferSize:{value:new Vector2()},safeFrame:{value:new Vector4()},
  };
  private readonly material=new ShaderMaterial({
    uniforms:this.u,vertexShader,fragmentShader,transparent:true,depthTest:true,depthWrite:true,toneMapped:false,
  });
  readonly object=new Points(this.geometry,this.material);
  private readonly identity:Uint16Array;
  private readonly index:BufferAttribute;
  private readonly orders=new Map<string,Uint16Array>();
  private order:Uint16Array;
  private readonly flight:Flight;
  private pair=-1;
  constructor(private readonly frames:Frame[]) {
    const pets=frames[0]!,n=pets.positions.length/3;
    this.flight=new Flight(frames);
    this.identity=Uint16Array.from({length:n},(_,i)=>i);
    this.order=this.identity;
    this.index=new BufferAttribute(this.identity.slice(),1);
    this.geometry.setIndex(this.index);
    this.u.petCenter.value.fromArray(pets.center);
    this.u.petExtent.value.fromArray(pets.size);
    for(const name of ['position','destination','acrossA','acrossB','downA','downB']) {
      this.geometry.setAttribute(name,new BufferAttribute(new Float32Array(3*n),3));
    }
    for(const name of ['inkA','inkB']) this.geometry.setAttribute(name,new BufferAttribute(new Uint8Array(4*n),4,true));
    this.geometry.setAttribute('flight',new BufferAttribute(this.flight.data,4));
    const axes=new Float64Array(9);
    for(const f of frames) {
      if(!f.lattice || this.orders.has(f.id)) continue;
      restingBasis(f,axes);
      const depth=new Float32Array(n);
      for(let i=0;i<n;i++) depth[i]=f.positions[3*i]!*axes[6]!+f.positions[3*i+1]!*axes[7]!+f.positions[3*i+2]!*axes[8]!;
      this.orders.set(f.id,this.identity.slice().sort((a,b)=>depth[a]!-depth[b]! || a-b));
    }
    this.object.frustumCulled=false;
  }
  private upload(name:string,data:Float32Array|Uint8Array) {
    const attr=this.geometry.getAttribute(name) as BufferAttribute;
    attr.set(data);
    attr.needsUpdate=true;
  }
  frame(w:number,h:number,l:number,b:number,r:number,t:number) {
    this.u.bufferSize.value.set(w,h);
    this.u.safeFrame.value.set(l,b,r,t);
  }
  set(i:number,t:number,time:number,focal:number) {
    const a=this.frames[i]!,b=this.frames[i+1]??a;
    if(this.pair!==i) {
      this.pair=i;
      this.flight.set(i);
      (this.geometry.getAttribute('flight') as BufferAttribute).needsUpdate=true;
      this.upload('position',a.positions); this.upload('destination',b.positions);
      this.upload('inkA',a.ink); this.upload('inkB',b.ink);
      const ca=a.lattice??b.lattice,cb=b.lattice??ca;
      if(ca && cb) {
        this.upload('acrossA',ca.across); this.upload('downA',ca.down);
        this.upload('acrossB',cb.across); this.upload('downB',cb.down);
      }
      this.u.imageEnds.value.set(Number(!!a.lattice),Number(!!b.lattice));
      this.u.petEnds.value.set(Number(a.id==='pets'),Number(b.id==='pets'));
      this.u.diameterA.value=a.point*(a.id==='pets'?1.18:1);
      this.u.diameterB.value=b.point*(b.id==='pets'?1.18:1);
    }
    const image=a.lattice && t===0 ? a : b.lattice && (a.lattice || t===1) ? b : null;
    this.material.depthWrite=!image;
    const next=image ? this.orders.get(image.id)??this.identity : this.identity;
    if(next!==this.order) {
      this.index.set(next); this.index.needsUpdate=true; this.order=next;
    }
    this.u.blend.value=t; this.u.clockTime.value=time; this.u.focal.value=focal;
  }
  dispose() { this.geometry.dispose(); this.material.dispose(); }
}
