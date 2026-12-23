import { clamp, Projection } from './projection';
import type { Frame } from './data';

export interface RendererView {
  resize(): void;
  draw(value: number,time: number,px: number,py: number,edge?: number,backgroundOnly?: boolean): void;
  dispose(): void;
}

export class SceneView {
  readonly camera: Projection;
  private readonly labels: HTMLElement[][];
  private readonly host: HTMLElement | null;
  private selected = -1;
  private rug = false;

  constructor(readonly canvas: HTMLCanvasElement, readonly frames: Frame[], private readonly layer: HTMLElement) {
    this.camera=new Projection(frames);
    this.host=canvas.closest('.j-journey');
    this.labels=frames.map(f=>f.labels.map(l=>{
      const el=document.createElement('span');
      el.textContent=l.text;
      return el;
    }));
  }
  resize() {
    const w=Math.max(1,this.canvas.clientWidth), h=Math.max(1,this.canvas.clientHeight);
    if (w!==this.camera.width || h!==this.camera.height) this.rug=false;
    const header=Math.max(60,document.querySelector('body > header,.site-header')?.getBoundingClientRect().height??0);
    this.camera.resize(w,h,header);
  }
  rugEdge(footY: number,room: number) {
    if(this.rug || this.camera.width>=720) return;
    this.rug=true;
    this.host?.style.setProperty('--j-rug-bottom',`${Math.round(this.camera.height*(1-footY+.108*room))}px`);
  }
  showLabels(index: number) {
    if(this.selected!==index) {
      this.selected=index;
      this.layer.replaceChildren(...(this.labels[index]??[]));
    }
    if(index<0) return;
    const c=this.camera, labels=this.frames[index]!.labels, tags=this.labels[index]!;
    for(let k=0;k<labels.length;k++) {
      const p=labels[k]!.at, tag=tags[k]!;
      c.project(p[0]!,p[1]!,p[2]!);
      const w=tag.offsetWidth,h=tag.offsetHeight;
      const x=clamp(c.screenX-w/2,c.left,c.right-w),y=clamp(c.screenY-h-3,c.header+4,c.bottom-h);
      tag.style.transform=`translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
    }
  }
  dispose() {
    // The replacement renderer may already own the label layer.
    for(const group of this.labels) for(const el of group) el.remove();
  }
}
