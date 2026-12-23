import { all, announce, clamp, find, picture, ready } from './shared';

type Colour = 'brightness'|'contrast'|'saturation';
interface View { values:Record<string,number>; flip:boolean; order:Colour[] }
const colours: Colour[] = ['brightness','contrast','saturation'];
const uniform = (lo:number,hi:number) => lo+Math.random()*(hi-lo);

export async function augmentation(root: HTMLElement) {
  const canvas = find<HTMLCanvasElement>(root,'[data-result]');
  const side = canvas.width;
  const boundary = find<HTMLCanvasElement>(root,'[data-boundary]');
  const guide = boundary.getContext('2d');
  const result = canvas.getContext('2d',{willReadFrequently:true});
  const buffer = document.createElement('canvas');
  buffer.width = buffer.height = side;
  const crop = buffer.getContext('2d');
  if (!result || !guide || !crop) return;
  const contacts = all<HTMLButtonElement>(root,'[data-contact]');
  const knobs = all<HTMLInputElement>(root,'[data-key]');
  const control = Object.fromEntries(knobs.map(k => [k.dataset.key!,k])) as Record<string,HTMLInputElement>;
  const flip = find<HTMLInputElement>(root,'input[type=checkbox]');
  const chance = Number(find(root,'[data-flip-chance]').dataset.flipChance);
  const select = find<HTMLSelectElement>(root,'select');
  const strip = find(root,'[data-history]');
  const stored: View[] = [];
  let image: HTMLImageElement;
  let committed = select.value;
  let version = 0;
  let serial = 0;
  let order = [...colours];
  const random = (key:string) => uniform(+control[key].min,+control[key].max);
  function neutral(): View {
    return {values:Object.fromEntries(knobs.map(k => [k.dataset.key!,+k.defaultValue])),flip:false,order:[...colours]};
  }
  function sample(): View {
    const view = neutral();
    const v = view.values;
    for (let attempt=0; attempt<10; attempt++) {
      const area = random('area');
      const ratio = Math.exp(uniform(Math.log(+control.ratio.min),Math.log(+control.ratio.max)));
      if (area*ratio<=1 && area/ratio<=1) { v.area=area; v.ratio=ratio; break; }
    }
    for (const key of ['left','top','angle',...colours]) v[key] = random(key);
    view.flip = Math.random()<chance;
    for (let i=view.order.length-1; i>0; i--) {
      const j = Math.floor(Math.random()*(i+1));
      [view.order[i],view.order[j]] = [view.order[j],view.order[i]];
    }
    return view;
  }
  function read(): View {
    return {values:Object.fromEntries(knobs.map(k => [k.dataset.key!,k.valueAsNumber])),flip:flip.checked,order:[...order]};
  }
  function draw(view: View,context: CanvasRenderingContext2D) {
    const v = view.values;
    const ratio = clamp(v.ratio,v.area,1/v.area);
    const w = Math.sqrt(v.area*ratio);
    const h = Math.sqrt(v.area/ratio);
    const x = v.left*(1-w);
    const y = v.top*(1-h);
    crop!.save();
    crop!.clearRect(0,0,side,side);
    if (view.flip) { crop!.translate(side,0); crop!.scale(-1,1); }
    crop!.drawImage(image,x*image.width,y*image.height,w*image.width,h*image.height,0,0,side,side);
    crop!.restore();
    context.fillStyle = '#000';
    context.fillRect(0,0,side,side);
    context.save();
    context.translate(side/2,side/2);
    context.rotate(-v.angle*Math.PI/180);
    context.drawImage(buffer,-side/2,-side/2);
    context.restore();
    const frame = context.getImageData(0,0,side,side);
    const pixels = frame.data;
    const luma = (i:number) => .299*pixels[i]+.587*pixels[i+1]+.114*pixels[i+2];
    for (const op of view.order) {
      const factor = v[op];
      if (factor===1) continue;
      let mean = 0;
      if (op==='contrast') {
        for (let i=0; i<pixels.length; i+=4) mean += luma(i);
        mean /= side*side;
      }
      for (let i=0; i<pixels.length; i+=4) {
        const base = op==='saturation'?luma(i):mean;
        for (let c=0; c<3; c++) pixels[i+c] = base+factor*(pixels[i+c]-base);
      }
    }
    context.putImageData(frame,0,0);
    return {x,y,w,h};
  }
  function show(view:View,index=-1) {
    const rect = draw(view,result!);
    const size = boundary.width;
    guide!.drawImage(image,0,0,size,size);
    for (const [colour,line] of [['#10151c',4],['#ffce80',2]] as const) {
      guide!.strokeStyle = colour;
      guide!.lineWidth = line;
      guide!.strokeRect(rect.x*size+1,rect.y*size+1,rect.w*size-2,rect.h*size-2);
    }
    order = [...view.order];
    flip.checked = view.flip;
    for (const knob of knobs) {
      const key = knob.dataset.key!;
      const v = key==='ratio'?rect.w/rect.h:view.values[key];
      knob.valueAsNumber = v;
      const text = ['area','left','top'].includes(key)?`${(v*100).toFixed(1)}%`:key==='angle'?`${v.toFixed(1)}°`:v.toFixed(2);
      find(root,`[data-value="${key}"]`).textContent = text;
      knob.setAttribute('aria-valuetext',text);
      const gauge = root.querySelector<HTMLElement>(`[data-gauge="${key}"]`);
      if (gauge) {
        find(gauge,'[data-reading]').textContent = text;
        gauge.style.setProperty('--mark',`${100*(v-(+knob.min))/(+knob.max-(+knob.min))}%`);
      }
    }
    contacts.forEach((b,i) => b.setAttribute('aria-pressed',String(i===index)));
    find(root,'[data-order]').textContent = `Colour order: ${order.join(', ')}.`;
    find(root,'[data-frame-caption]').textContent = index<0?'Selected view':`Frame ${index+1} of ${contacts.length}`;
    strip.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
  }
  function save() {
    const view = read();
    const id = ++serial;
    const button = document.createElement('button');
    button.setAttribute('aria-label',`Restore view ${id}`);
    button.setAttribute('aria-pressed','true');
    const thumb = document.createElement('canvas');
    thumb.width = thumb.height = side;
    thumb.getContext('2d')?.drawImage(canvas,0,0);
    thumb.setAttribute('aria-hidden','true');
    button.append(thumb,document.createTextNode(String(id).padStart(2,'0')));
    button.addEventListener('click',() => {
      show(view);
      button.setAttribute('aria-pressed','true');
      announce(root,`Restored view ${id}.`);
    });
    strip.prepend(button);
    if (strip.children.length>8) strip.lastElementChild?.remove();
    strip.scrollLeft = 0;
  }
  function sheet(initial=false) {
    contacts.forEach((button,i) => {
      stored[i] = initial && i===0 ? neutral() : sample();
      const context = find<HTMLCanvasElement>(button,'canvas').getContext('2d',{willReadFrequently:true});
      if (context) draw(stored[i],context);
    });
    show(stored[0],0);
    save();
  }
  async function load() {
    const token = ++version;
    const url = select.value;
    try {
      const next = await picture(url);
      if (token!==version) return;
      image = next;
      committed = url;
      strip.replaceChildren();
      serial = 0;
      sheet(true);
      if (root.hasAttribute('data-ready')) announce(root,'New sheet. Frame one shows the original crop.');
      ready(root);
    } catch {
      if (token===version) { select.value=committed; announce(root,'Could not open this crop.'); }
    }
  }
  contacts.forEach((b,i) => b.addEventListener('click',() => { show(stored[i],i); save(); announce(root,`Frame ${i+1} selected.`); }));
  knobs.forEach(k => {
    k.addEventListener('input',() => show(read()));
    k.addEventListener('change',() => { save(); announce(root,`Saved view ${serial}.`); });
  });
  flip.addEventListener('change',() => { show(read()); save(); announce(root,`Saved view ${serial}.`); });
  select.addEventListener('change',() => void load());
  find(root,'[data-roll]').addEventListener('click',() => { sheet(); announce(root,'Nine fresh views. Frame one selected.'); });
  find(root,'[data-reset]').addEventListener('click',() => { select.selectedIndex=0; void load(); });
  await load();
}
