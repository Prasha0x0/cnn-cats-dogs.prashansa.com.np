import type { Frame } from './data';
import { clamp, Flight, mix, nightAt, smooth } from './projection';
import { SceneView, type RendererView } from './view';

const buckets=256;
const littleEndian=new Uint8Array(new Uint32Array([1]).buffer)[0]===1;
const pack=littleEndian
  ? (r:number,g:number,b:number,a:number)=>(a<<24)|(b<<16)|(g<<8)|r
  : (r:number,g:number,b:number,a:number)=>(r<<24)|(g<<16)|(b<<8)|a;

export class Lite implements RendererView {
  private readonly ctx:CanvasRenderingContext2D;
  private readonly view:SceneView;
  private readonly flight:Flight;
  private image:ImageData;
  private pixels:Uint32Array;
  private readonly sx:Int16Array;
  private readonly sy:Int16Array;
  private readonly diameter:Uint8Array;
  private readonly square:Uint8Array;
  private readonly colour:Uint32Array;
  private readonly depth:Float32Array;
  private readonly next:Int16Array;
  private readonly heads=new Int16Array(buckets);
  private readonly inset=new Uint8Array(65*65);
  private lastNight=-1;

  constructor(private readonly canvas:HTMLCanvasElement,labels:HTMLElement,private readonly frames:Frame[],
    private readonly night:HTMLElement) {
    const ctx=canvas.getContext('2d',{alpha:true});
    if(!ctx) throw Error('Canvas 2D unavailable');
    this.ctx=ctx;
    this.view=new SceneView(canvas,frames,labels);
    this.flight=new Flight(frames);
    const n=frames[0]!.positions.length/3;
    this.sx=new Int16Array(n); this.sy=new Int16Array(n);
    this.diameter=new Uint8Array(n); this.square=new Uint8Array(n);
    this.colour=new Uint32Array(n); this.depth=new Float32Array(n); this.next=new Int16Array(n);
    for(let size=1;size<=64;size++) for(let row=0;row<size;row++) {
      const radius=size/2,dy=row+.5-radius;
      this.inset[65*size+row]=Math.max(0,Math.floor(radius-Math.sqrt(radius*radius-dy*dy)));
    }
    this.image=ctx.createImageData(1,1); this.pixels=new Uint32Array(this.image.data.buffer);
    this.resize();
  }

  resize() {
    this.view.resize();
    const c=this.view.camera;
    const scale=Math.min(1,(c.width<720?640:900)/Math.max(c.width,c.height));
    const w=Math.max(1,Math.round(c.width*scale)), h=Math.max(1,Math.round(c.height*scale));
    if(w===this.image.width && h===this.image.height) return;
    this.canvas.width=w; this.canvas.height=h;
    this.image=this.ctx.createImageData(w,h);
    this.pixels=new Uint32Array(this.image.data.buffer);
  }

  draw(value:number,time:number,px:number,py:number,edge?:number) {
    const c=this.view.camera,i=Math.floor(value),blend=value-i;
    const a=this.frames[i]!,b=this.frames[i+1]??a;
    c.set(value,time,px,py,edge);
    this.flight.set(i);
    const night=nightAt(value);
    if(night!==this.lastNight) { this.night.style.opacity=String(night); this.lastNight=night; }
    const w=this.image.width,h=this.image.height,scale=w/c.width,scaleY=h/c.height;
    const path=this.flight.data,curve=this.flight.curve;
    const ap=a.positions,bp=b.positions,ai=a.ink,bi=b.ink;
    const petA=Number(a.id==='pets'),petB=Number(b.id==='pets');
    const imageA=Number(!!a.lattice),imageB=Number(!!b.lattice),surface=!!(imageA&&imageB);
    const da=a.point*(1+.18*petA)/128,db=b.point*(1+.18*petB)/128;
    const pets=this.frames[0]!,breath=Math.sin(time*.73);
    const first=a.lattice??b.lattice,second=b.lattice??first;
    const ax=c.axes;
    let minDepth=Infinity,maxDepth=-Infinity;

    for(let n=0,k=0,s=0;n<this.depth.length;n++,k+=3,s+=4) {
      const sample=this.flight.sample(blend,path[s]!,surface),t=curve[sample]!;
      const size=mix(ai[s+3]!,bi[s+3]!,t);
      if(size<.025) { this.diameter[n]=0; continue; }
      let x=mix(ap[k]!,bp[k]!,t),y=mix(ap[k+1]!,bp[k+1]!,t),z=mix(ap[k+2]!,bp[k+2]!,t);
      const pet=mix(petA,petB,t);
      let face=0;
      if(pet>0) {
        const ry=(y-pets.center[1]!)/pets.size[1]!;
        const breathe=pet*breath*smooth(clamp((ry+.42)/.57));
        face=pet*(1-smooth(clamp(((x-pets.center[0]!)/pets.size[0]!+.22)/.18)))*smooth(clamp(ry/.19));
        y+=.003*breathe; z+=.0035*breathe;
      }
      if(!surface && blend>0 && blend<1) {
        const cs=path[s+1]!,sn=path[s+2]!,arc=path[s+3]!;
        x+=arc*(cs*curve[sample+1]!-sn*curve[sample+2]!);
        y+=arc*curve[sample+3]!*(.5+.45*sn);
        z+=arc*(sn*curve[sample+1]!+cs*curve[sample+2]!);
      }
      c.project(x,y,z);
      const projection=c.focal/c.depth;
      let diameter=mix(ai[s+3]!*da,bi[s+3]!*db,t)*projection*scale;
      const square=mix(imageA,imageB,t);
      if(square>0 && first && second) {
        // Project both local lattice tangents, including their depth terms.
        const tx=(c.screenX-c.cx)/c.focal,ty=(c.cy-c.screenY)/c.focal;
        const rx=ax[0]!+tx*ax[6]!, ry=tx*ax[7]!, rz=ax[2]!+tx*ax[8]!;
        const ux=ax[3]!+ty*ax[6]!, uy=ax[4]!+ty*ax[7]!, uz=ax[5]!+ty*ax[8]!;
        const dx=mix(first.across[k]!,second.across[k]!,t),dy=mix(first.across[k+1]!,second.across[k+1]!,t);
        const dz=mix(first.across[k+2]!,second.across[k+2]!,t);
        const ex=mix(first.down[k]!,second.down[k]!,t),ey=mix(first.down[k+1]!,second.down[k+1]!,t);
        const ez=mix(first.down[k+2]!,second.down[k+2]!,t);
        const pitch=Math.max(Math.abs(rx*dx+ry*dy+rz*dz)+Math.abs(rx*ex+ry*ey+rz*ez),
          Math.abs(ux*dx+uy*dy+uz*dz)+Math.abs(ux*ex+uy*ey+uz*ez));
        diameter=mix(diameter,Math.ceil(pitch*projection*scale*1.06),square);
      }
      const d=clamp(Math.round(diameter),1,64);
      const bounded=!surface && blend>0 && blend<1;
      const cx=bounded?clamp(c.screenX*scale,c.left*scale+d/2,c.right*scale-d/2):c.screenX*scale;
      const cy=bounded?clamp(c.screenY*scaleY,c.top*scaleY+d/2,c.bottom*scaleY-d/2):c.screenY*scaleY;
      this.sx[n]=Math.round(cx-d/2); this.sy[n]=Math.round(cy-d/2);
      this.diameter[n]=d; this.square[n]=Number(square>=.5);
      this.depth[n]=c.depth;
      minDepth=Math.min(minDepth,c.depth); maxDepth=Math.max(maxDepth,c.depth);
      let r=mix(ai[s]!,bi[s]!,t),g=mix(ai[s+1]!,bi[s+1]!,t),blue=mix(ai[s+2]!,bi[s+2]!,t);
      if(face>0) {
        r+=.12*face*r*(1-r/255); g+=.12*face*g*(1-g/255); blue+=.12*face*blue*(1-blue/255);
      }
      this.colour[n]=pack(r|0,g|0,blue|0,Math.round(255*Math.min(1,size,diameter)));
    }

    this.heads.fill(-1);
    const factor=(buckets-1)/Math.max(.00001,maxDepth-minDepth);
    for(let n=this.depth.length-1;n>=0;n--) {
      if(!this.diameter[n]) continue;
      const bucket=clamp(Math.floor((this.depth[n]!-minDepth)*factor),0,buckets-1);
      this.next[n]=this.heads[bucket]!; this.heads[bucket]=n;
    }
    const pixels=this.pixels;
    pixels.fill(0);
    for(let bucket=buckets-1;bucket>=0;bucket--) {
      for(let n=this.heads[bucket]!;n>=0;n=this.next[n]!) {
        const d=this.diameter[n]!,x=this.sx[n]!,y=this.sy[n]!,rgb=this.colour[n]!;
        const end=Math.min(d,h-y);
        for(let row=Math.max(0,-y);row<end;row++) {
          const pad=this.square[n]?0:this.inset[65*d+row]!;
          let start=Math.max(0,x+pad), stop=Math.min(w,x+d-pad);
          const base=(y+row)*w;
          start+=base; stop+=base;
          while(start<stop) pixels[start++]=rgb;
        }
      }
    }
    this.ctx.putImageData(this.image,0,0);
    if(value===0 && edge!==undefined) {
      c.project(a.center[0]!,a.center[1]!-a.size[1]!/2,a.center[2]!);
      this.view.rugEdge(1-c.screenY/c.height,Math.min((c.right-c.left)/c.height*1.55,(c.bottom-c.top)/c.height*1.2));
    }
    this.view.showLabels(Math.round(value));
  }
  dispose() { this.view.dispose(); }
}
