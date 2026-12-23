import '../styles/journey-tiers.css';
import { Plates } from './journey-plates';
import type { Frame } from '../scene/data';
import type { RendererView } from '../scene/view';
import type { World } from '../scene/world';

interface Capture { ready:boolean; show(id:string):void; still():void }
declare global { interface Window { __scene?:Capture } }
type Tier='poster'|'still'|'full'|'lite';
type Hints=Navigator & {deviceMemory?:number;connection?:{saveData?:boolean}};
const ids=['pets','photo','block1','block2','block3','block4','pooled','scores','answers','photo','relief'];
const clamp=(x:number,lo=0,hi=1)=>Math.max(lo,Math.min(hi,x));
const ramp=(x:number,a:number,b:number)=>clamp((x-a)/(b-a));
function blockTarget(local:number,count:number) {
  const u=local*count,b=Math.round(u);
  if(b===0) return 2;
  if(b===count) return 1+count+ramp(u,count-.2,count);
  return 1+b+ramp(u,b-.2,b+.2);
}
function remembered(key:string) {
  try {return Math.max(0,Math.min(12,parseInt(sessionStorage.getItem('journey-'+key)??'0',10)||0));}
  catch {return 0;}
}
function remember(key:string,n:number) {
  try {sessionStorage.setItem('journey-'+key,String(n));} catch { /* Session storage is optional. */ }
}

function mount(host:HTMLElement) {
  const root=document.documentElement;
  const fullCanvas=host.querySelector<HTMLCanvasElement>('canvas')!;
  fullCanvas.dataset.surface='full';
  const liteCanvas=document.createElement('canvas');
  liteCanvas.dataset.surface='lite';
  liteCanvas.setAttribute('aria-hidden','true');
  fullCanvas.after(liteCanvas);
  const labels=host.querySelector<HTMLElement>('.j-labels')!;
  const plates=new Plates(host,host.querySelector<HTMLElement>('.j-stills')!);
  const controls=host.querySelector<HTMLElement>('.j-controls')!;
  const range=controls.querySelector('input')!, replay=controls.querySelector('button')!;
  const follow=host.querySelector<HTMLAnchorElement>('.j-actions a')!;
  const blocks=[...host.querySelectorAll<HTMLElement>('[data-block]')];
  const headings=[...host.querySelectorAll<HTMLElement>('[data-step-heading]')];
  const terms=[...host.querySelectorAll<HTMLElement>('[data-term]')];
  const intro=host.querySelector<HTMLElement>('[data-filter-intro]')!;
  const progress=host.querySelector<HTMLElement>('.j-progress')!;
  const buttons=[...progress.querySelectorAll('button')];
  const links=[...host.querySelectorAll<HTMLAnchorElement>('[data-stop]')];
  const acts=[...host.querySelectorAll<HTMLElement>('[data-act]')].map(el=>({
    el,pin:el.querySelector<HTMLElement>('.j-pin')!,copy:el.querySelector<HTMLElement>('.j-copy')!,
    top:0,height:1,pinHeight:1,copyTop:0,
  }));
  const sheet=document.getElementById('sheet');
  const query=new URLSearchParams(location.search), shoot=query.has('shoot');
  const allowSoftware=shoot || query.get('gl')==='software';
  const hints=navigator as Hints, save=!!hints.connection?.saveData && !shoot;
  const end=new AbortController(),{signal}=end;
  let tier:Tier='poster',still=root.hasAttribute('data-still'),extended=false;
  let preferLite=!shoot && (save || query.get('tier')==='lite' || query.get('gl')==='off' || !!remembered('lite'));
  let interacted=false, saveActivated=false, idle=false, loading=false, fatal=false;
  let data:Promise<Frame[]>|undefined,gl:WebGL2RenderingContext|null=null;
  let full:World|undefined,lite:RendererView|undefined;
  let renderer:RendererView|undefined;
  let active=0,mark=-1,block=-1,flatBlock:number|null=null,viewport=innerHeight;
  let covered=false,target=0,value=0,speed=0,clock=0,manual:number|null=null,replayTime=-1;
  let px=0,py=0,x=0,y=0,capture:number|null=null,backgroundOnly=false;
  let raf=0,last=0,dirty=true,lastValue=NaN,lastEdge=NaN;
  let warm=20,samples=0,total=0;
  let densityStep=shoot?0:remembered('density'),simple=!shoot && !!remembered('simple');

  function sampleReset() {warm=20;samples=0;total=0;}
  function stop() {cancelAnimationFrame(raf);raf=0;last=0;sampleReset();}
  function setTier(next:Tier) {
    tier=next;
    host.dataset.tier=next;
    host.toggleAttribute('data-live',next==='full'||next==='lite');
  }
  function controlState() {
    const hide=still || fatal;
    if(hide && controls.contains(document.activeElement)) follow.focus({preventScroll:true});
    controls.hidden=hide;
    range.disabled=save && !saveActivated;
  }
  function measure() {
    viewport=fullCanvas.clientHeight||innerHeight;
    for(const a of acts) {
      const rect=a.el.getBoundingClientRect();
      a.top=scrollY+rect.top;a.height=rect.height;a.pinHeight=a.pin.offsetHeight;a.copyTop=a.copy.offsetTop;
      a.pin.style.top=`${Math.min(0,viewport-a.pinHeight)}px`;
    }
  }
  function layout(long:boolean) {
    if(extended===long) return;
    const y0=scrollY,idx=acts.findLastIndex(a=>a.top<=y0+1),a=acts[idx],tail=acts.at(-1)!;
    const endY=tail.top+tail.height, fraction=a?clamp((y0-a.top)/a.height):0;
    extended=long;host.toggleAttribute('data-extended',long);measure();
    if(a) {
      const next=y0>=endY?tail.top+tail.height+y0-endY:a.top+fraction*a.height;
      if(Math.abs(scrollY-next)>1) scrollTo({top:next,behavior:'instant'});
    }
  }
  function showBlock(k:number) {
    if(k===block) return;
    block=k;intro.hidden=k!==0;
    blocks.forEach((el,i)=>{
      el.hidden=i!==k;headings[i]!.hidden=i!==k;terms[i]!.toggleAttribute('data-current',i===k);
      buttons[i]!.setAttribute('aria-pressed',String(k===i));
    });
  }
  function edge() {return active===0?viewport*.50-44:acts[active]!.copyTop-6;}
  function wake() {
    if(!raf && renderer && !covered && !document.hidden && (!still||shoot)) raf=requestAnimationFrame(frame);
  }
  function track() {
    const line=scrollY+viewport*.5;
    active=Math.max(0,acts.findLastIndex(a=>a.top<=line));
    const a=acts[active]!;
    const local=clamp((line-a.top)/a.height,0,.99999);
    const sheetTop=sheet?.getBoundingClientRect().top??host.getBoundingClientRect().bottom;
    // The film above the journey has the paper look, so the glass header starts with the journey.
    const hostTop=host.getBoundingClientRect().top;
    covered=sheetTop<=0 || hostTop>=innerHeight;
    root.toggleAttribute('data-glass',hostTop<=60 && sheetTop>60);
    host.toggleAttribute('data-covered',covered);
    host.toggleAttribute('data-offscreen',sheetTop<=viewport*.5 || hostTop>viewport*.5);
    if(mark!==active) {
      mark=active;dirty=true;sampleReset();
      if(active!==2) flatBlock=null;
      acts.forEach((item,i)=>item.el.toggleAttribute('data-current-act',i===active));
      links.forEach((l,i)=>{if(i===active) l.setAttribute('aria-current','step'); else l.removeAttribute('aria-current');});
    }
    if(extended) {
      const incoming=active===0?1:clamp((line-a.top)/(.15*viewport));
      const leaving=clamp((a.top+a.height-line)/(.15*viewport));
      const outgoing=active===2?Math.min(leaving,1-ramp(local,.935,.966)):leaving;
      const top=Math.max(a.top-scrollY,Math.min(0,a.top+a.height-scrollY-a.pinHeight));
      const slide=(a.pinHeight<=viewport+1?-top:0)+7*(outgoing-incoming);
      a.pin.style.setProperty('--j-opacity',Math.min(incoming,outgoing).toFixed(3));
      a.pin.style.setProperty('--j-slide',`${slide.toFixed(2)}px`);
    }
    switch(active) {
      case 0: target=manual??(extended?ramp((scrollY-a.top)/Math.max(1,a.height-viewport),.16,.95):0);break;
      case 1: target=extended?1+ramp(local,.78,1):1;break;
      case 2: target=extended?blockTarget(local,blocks.length):2+(flatBlock??Math.floor(local*blocks.length));break;
      case 3: target=6+ramp(local,.38,.62);break;
      case 4: target=extended?7+ramp(local,0,.18)+ramp(local,.80,1):8;break;
      default: target=9+ramp(local,.32,.68);
    }
    if(tier==='poster'||tier==='still') {
      plates.show(ids[Math.round(target)]!);
      if(active===2) showBlock(clamp(Math.round(target)-2,0,3));
    }
    if(covered || document.hidden) stop();
    else {wake();void boot();}
  }
  function frames() {
    return data??=import('../scene/data').then(m=>m.loadRoute(signal));
  }
  function releaseFull() {
    full?.dispose();full=undefined;
    const old=gl;gl=null;
    if(old && !old.isContextLost()) old.getExtension('WEBGL_lose_context')?.loseContext();
  }
  function sample(ms:number) {
    if(shoot || !full || preferLite) return;
    if(ms<=0 || ms>250) {sampleReset();return;}
    if(warm>0) {warm--;return;}
    total+=ms;
    if(++samples<40) return;
    const mean=total/samples;samples=0;total=0;
    if(mean<=24) return;
    const change=full.reduce();
    if(change==='density') remember('density',++densityStep);
    else if(change==='detail') {simple=true;remember('simple',1);}
    else if(mean>45) {remember('lite',1);toLite(false);}
    sampleReset();
  }
  function toLite(lost:boolean) {
    if(signal.aborted || preferLite && !full && !gl) return;
    preferLite=true;
    // Keep a valid GL image on screen until the 2D replacement has drawn.
    // A lost context cannot supply that image, so uncover the current poster.
    if(lost) {
      renderer=undefined;stop();
      setTier(still?'still':'poster');
      plates.show(ids[Math.round(value)]!);
      releaseFull();
    }
    if(!save) interacted=true;
    dirty=true;
    if(!loading) void boot();
  }
  async function boot() {
    if(loading || fatal || signal.aborted || covered || document.hidden || (still&&!shoot)) return;
    if(renderer && !(preferLite && renderer===full)) return;
    if(!idle && !interacted && !shoot) return;
    if(preferLite && !(save?saveActivated:interacted)) return;
    loading=true;
    try {
      if(!preferLite) {
        gl=fullCanvas.getContext('webgl2',{alpha:false,antialias:false,stencil:false,depth:true,
          failIfMajorPerformanceCaveat:!allowSoftware,powerPreference:'default'});
        if(gl && !allowSoftware) {
          const ext=gl.getExtension('WEBGL_debug_renderer_info');
          const name=String(gl.getParameter(ext?ext.UNMASKED_RENDERER_WEBGL:gl.RENDERER));
          if(/swiftshader|llvmpipe|softpipe|software rasterizer|basic render driver/i.test(name)) {
            releaseFull();
          }
        }
        if(!gl) preferLite=true;
      }
      if(preferLite && !(save?saveActivated:interacted)) return;
      if(!preferLite && gl) {
        const [m,route]=await Promise.all([import('../scene/world'),frames()]);
        if(signal.aborted) return;
        if(!preferLite && gl && !gl.isContextLost()) {
          const low=(hints.deviceMemory??8)<=4 || (navigator.hardwareConcurrency||4)<=4;
          const cap=low?1:matchMedia('(pointer:coarse)').matches?1.4:1.8;
          full=new m.World(fullCanvas,gl,labels,route,cap,densityStep,simple);
          renderer=full;
        } else preferLite=true;
      }
      if(preferLite) {
        const [m,route]=await Promise.all([import('../scene/lite'),frames()]);
        if(signal.aborted) return;
        plates.prepare();
        lite=new m.Lite(liteCanvas,labels,route,plates.night);
        renderer=lite;
      }
      if(!renderer) return;
      if(!full || renderer===full) value=replayTime>=0?0:target;
      dirty=true;
      if(still && !shoot) {setTier('still');return;}
      wake();
    } catch {
      if(signal.aborted) return;
      if(!preferLite && !shoot) {toLite(true);}
      else {
        renderer=undefined;fatal=true;releaseFull();lite?.dispose();lite=undefined;
        setTier(still?'still':'poster');controlState();layout(false);track();
      }
    } finally {
      loading=false;
      if(preferLite && !fatal && !lite && (save?saveActivated:interacted) && !signal.aborted) void boot();
    }
  }
  function frame(now:number) {
    raf=0;
    if(!renderer || covered || document.hidden || (still&&!shoot)) return;
    const elapsed=last?now-last:0,dt=elapsed?Math.min(.06,elapsed/1000):1/60;
    last=now;
    const isLite=renderer===lite;
    if(!isLite) sample(elapsed);
    if(replayTime>=0 && active===0) {
      replayTime+=dt;manual=target=clamp(replayTime/3.6);
      if(manual>=1) replayTime=-1;
    }
    if(capture!==null || still) {value=capture??Math.round(target);speed=x=y=0;}
    else {
      const difference=value-target,slope=speed+12*difference,decay=Math.exp(-12*dt);
      value=clamp(target+(difference+slope*dt)*decay,0,10);
      speed=(speed-12*slope*dt)*decay;
      if(Math.abs(value-target)+Math.abs(speed)<.0001) {value=target;speed=0;}
      if(!isLite) {
        clock+=dt;
        const k=1-Math.exp(-3.5*dt);
        x+=(px-x)*k;y+=(py-y)*k;
      }
    }
    const moving=value!==target || speed!==0 || replayTime>=0;
    const boundary=Math.round(value),viewEdge=capture===null?edge():undefined;
    try {
      if(active===2) showBlock(clamp(boundary-2,0,3));
      if(!isLite || dirty || value!==lastValue || lastEdge!==viewEdge) {
        renderer.draw(value,isLite||capture!==null||still?0:clock,isLite?0:x,isLite?0:y,viewEdge,backgroundOnly);
        dirty=false;lastValue=value;lastEdge=viewEdge??NaN;
      }
      const next=isLite?'lite':'full';
      if(tier!==next) {
        setTier(next);
        if(isLite) releaseFull();
        if(window.__scene) window.__scene.ready=!isLite;
      }
      if(isLite && !moving && Math.abs(value-boundary)<.001) plates.show(ids[boundary]!,true);
      else plates.clear();
      if(active===0) {
        const percent=Math.round(clamp(manual??value)*100);
        if(range.valueAsNumber!==percent) range.valueAsNumber=percent;
      }
    } catch {
      if(!isLite && !shoot) {toLite(true);return;}
      fatal=true;renderer=undefined;stop();releaseFull();lite?.dispose();lite=undefined;
      setTier(still?'still':'poster');layout(false);controlState();track();return;
    }
    if(capture===null && !still && (!isLite || moving)) wake();
    else last=0;
  }

  function motion(initial=false) {
    const before=still;
    still=root.hasAttribute('data-still');
    if(!initial && before===still) return;
    if(!initial && !still) interacted=true;
    stop();manual=null;replayTime=-1;speed=0;
    host.toggleAttribute('data-paused',still);
    if(still&&!shoot) setTier('still');
    else setTier('poster');
    controlState();layout(!still && !fatal);track();value=target;dirty=true;wake();
  }
  function activate(fromScrollOrReplay:boolean) {
    interacted=true;
    if(fromScrollOrReplay && !saveActivated) {saveActivated=true;controlState();}
    void boot();
  }

  if(shoot) window.__scene={
    ready:false,
    show(id) {
      if(!full || !window.__scene?.ready) throw Error('Capture renderer unavailable');
      backgroundOnly=id==='room'||id==='night';
      const index=id==='room'?0:id==='night'?2:ids.indexOf(id);
      if(index<0) throw RangeError(`Unknown scene state ${id}`);
      capture=index;stop();
      host.setAttribute('data-capture','');
      host.toggleAttribute('data-background-only',backgroundOnly);
      full.resize();full.draw(index,0,0,0,undefined,backgroundOnly);
    },
    still() {
      if(!full) throw Error('Capture renderer unavailable');
      capture??=Math.round(value);stop();full.draw(capture,0,0,0,undefined,backgroundOnly);
    },
  };
  buttons.forEach((button,k)=>button.addEventListener('click',()=>{
    if(extended) {
      const a=acts[2]!;
      scrollTo({top:a.top+a.height*(k+.46)/blocks.length-viewport*.5,behavior:'instant'});
    } else flatBlock=k;
    activate(false);track();
  },{signal}));
  range.addEventListener('input',()=>{
    replayTime=-1;manual=target=range.valueAsNumber/100;
    activate(false);wake();
  },{signal});
  replay.addEventListener('click',()=>{
    if(still) return;
    replayTime=manual=target=value=speed=0;range.valueAsNumber=0;
    activate(true);dirty=true;wake();
  },{signal});
  host.addEventListener('focusin',event=>{
    if(!extended || !(event.target instanceof HTMLElement)) return;
    const section=event.target.closest<HTMLElement>('[data-act]');
    if(section && section!==acts[active]!.el) {
      section.scrollIntoView({block:'start',behavior:'instant'});track();
    }
  },{signal});
  addEventListener('scroll',()=>{
    manual=null;replayTime=-1;activate(true);track();
  },{passive:true,signal});
  addEventListener('pointermove',e=>{
    if(tier!=='full'||still||covered||capture!==null||e.pointerType==='touch') return;
    px=clamp(2*e.clientX/innerWidth-1,-1,1);py=clamp(1-2*e.clientY/viewport,-1,1);
  },{passive:true,signal});
  document.addEventListener('site:still',()=>motion(),{signal});
  document.addEventListener('visibilitychange',()=>{stop();dirty=true;track();},{signal});
  fullCanvas.addEventListener('webglcontextlost',()=>{if(gl?.isContextLost()) toLite(true);},{signal});
  function resize() {
    measure();renderer?.resize();dirty=true;sampleReset();track();
  }
  function watchDensity() {
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change',()=>{
      resize();watchDensity();
    },{once:true,signal});
  }
  watchDensity();
  const observer=new ResizeObserver(resize);
  observer.observe(host);
  for(const a of acts) {observer.observe(a.pin);observer.observe(a.copy);}
  addEventListener('resize',resize,{signal});
  addEventListener('pageshow',resize,{signal});
  addEventListener('pagehide',e=>{
    stop();
    if(!e.persisted) {end.abort();observer.disconnect();releaseFull();lite?.dispose();renderer=undefined;}
  },{signal});
  host.setAttribute('data-script','');
  progress.hidden=false;showBlock(0);measure();motion(true);
  const afterPaint=()=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
    const begin=()=>{idle=true;void boot();};
    if(typeof requestIdleCallback==='function') requestIdleCallback(begin,{timeout:2400});
    else window.setTimeout(begin,400);
  }));
  if(document.readyState==='complete') afterPaint();else addEventListener('load',afterPaint,{once:true,signal});
}
const journey=document.getElementById('journey');
if(journey) mount(journey);
