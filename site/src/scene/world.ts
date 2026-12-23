import { Box3, PerspectiveCamera, Scene, Vector3, Vector4, WebGLRenderer } from 'three';
import { Cloud } from './cloud';
import { Backdrop } from './backdrop';
import type { Frame } from './data';
import { clamp, mix, nightAt } from './projection';
import { SceneView, type RendererView } from './view';

function headCorners(frame:Frame) {
  const box=new Box3(),p=new Vector3(),corners:Vector3[]=[];
  for(let k=0,i=3;k<frame.positions.length;k+=3,i+=4) {
    if(!frame.ink[i]) continue;
    p.fromArray(frame.positions,k);
    if(p.x>frame.center[0]! && p.y>=frame.center[1]!+.17*frame.size[1]!) box.expandByPoint(p);
  }
  if(!box.isEmpty()) {
    box.expandByScalar(frame.point*.7);
    for(const x of [box.min.x,box.max.x]) for(const y of [box.min.y,box.max.y]) {
      for(const z of [box.min.z,box.max.z]) corners.push(new Vector3(x,y,z));
    }
  }
  return corners;
}

export class World implements RendererView {
  private readonly renderer:WebGLRenderer;
  private readonly scene=new Scene();
  private readonly camera=new PerspectiveCamera(33,1,.02,200);
  private readonly backdrop=new Backdrop();
  private readonly cloud:Cloud;
  private readonly view:SceneView;
  private readonly dog:Vector3[];
  private readonly head=new Vector4(.1,.35,.35,.65);
  private density=0;
  private width=0; private height=0;
  private step:number;
  private simple:boolean;
  private detail:number;

  constructor(private readonly canvas:HTMLCanvasElement,gl:WebGL2RenderingContext,labels:HTMLElement,
    private readonly frames:Frame[],private readonly cap:number,step:number,simple:boolean) {
    this.step=step; this.simple=simple; this.detail=simple?0:1;
    this.renderer=new WebGLRenderer({canvas,context:gl,alpha:false,antialias:false});
    this.renderer.debug.onShaderError=()=>{throw Error('Scene shader failed to link');};
    this.cloud=new Cloud(frames); this.view=new SceneView(canvas,frames,labels);
    this.dog=headCorners(frames[0]!);
    this.scene.add(this.backdrop.object,this.cloud.object);
    this.resize();
  }
  resize() {
    this.view.resize();
    const c=this.view.camera;
    const density=Math.max(.6,Math.min(devicePixelRatio||1,this.cap)*.8**this.step);
    if(this.density===density && this.width===c.width && this.height===c.height) return;
    this.width=c.width; this.height=c.height; this.density=density;
    this.renderer.setDrawingBufferSize(c.width,c.height,density);
  }
  reduce(): 'density'|'detail'|'minimum' {
    if(this.density>.60001) { this.step++; this.resize(); return 'density'; }
    if(!this.simple) { this.simple=true; return 'detail'; }
    return 'minimum';
  }
  draw(value:number,time:number,px:number,py:number,edge?:number,backgroundOnly=false) {
    const c=this.view.camera,i=Math.floor(value),t=value-i,a=this.frames[i]!,b=this.frames[i+1]??a;
    c.set(value,time,px,py,edge);
    const ax=c.axes,w=c.width,h=c.height;
    this.camera.position.set(c.x+c.distance*ax[6]!,c.y+c.distance*ax[7]!,c.z+c.distance*ax[8]!);
    this.camera.lookAt(c.x,c.y,c.z);
    this.camera.setViewOffset(w,h,w/2-c.cx,h/2-c.cy,w,h);
    this.camera.updateMatrixWorld();
    c.project(mix(a.center[0]!,b.center[0]!,t),mix(a.center[1]!,b.center[1]!,t)-mix(a.size[1]!,b.size[1]!,t)/2,
      mix(a.center[2]!,b.center[2]!,t));
    const footX=c.screenX/w,footY=1-c.screenY/h;
    const room=Math.max(.05,Math.min((c.right-c.left)/h*1.55,(c.bottom-c.top)/h*1.20));
    if(value<1 && this.dog.length) {
      this.head.set(Infinity,Infinity,-Infinity,-Infinity);
      for(const p of this.dog) {
        c.project(p.x,p.y,p.z);
        const x=(c.screenX/w-footX)*w/(h*room),y=(1-c.screenY/h-footY)/room;
        this.head.x=Math.min(this.head.x,x); this.head.y=Math.min(this.head.y,y);
        this.head.z=Math.max(this.head.z,x); this.head.w=Math.max(this.head.w,y);
      }
    }
    if(value===0 && edge!==undefined) this.view.rugEdge(footY,room);
    if(this.simple) this.detail=Math.max(0,this.detail-.08);
    this.backdrop.set(w,h,footX,footY,room,time,nightAt(value),clamp(1-value),this.head,this.detail);
    this.cloud.object.visible=!backgroundOnly;
    if(!backgroundOnly) {
      this.cloud.frame(this.canvas.width,this.canvas.height,2*c.left/w-1,1-2*c.bottom/h,2*c.right/w-1,1-2*c.top/h);
      this.cloud.set(i,t,time,this.canvas.height/(2*Math.tan(33*Math.PI/360)));
    }
    this.renderer.render(this.scene,this.camera);
    this.view.showLabels(backgroundOnly?-1:Math.round(value));
  }
  dispose() { this.view.dispose(); this.cloud.dispose(); this.backdrop.dispose(); this.renderer.dispose(); }
}
