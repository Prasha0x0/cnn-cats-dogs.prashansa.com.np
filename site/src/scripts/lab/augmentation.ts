import { all, announce, clamp, find, picture, ready } from './shared';

type Colour = 'brightness' | 'contrast' | 'saturation';
interface View {
  values: Record<string,number>;
  flip: boolean;
  order: Colour[];
}

export async function augmentation(root: HTMLElement) {
  const canvas = find<HTMLCanvasElement>(root,'[data-result]');
  const result = canvas.getContext('2d',{willReadFrequently:true});
  const boundary = find<HTMLCanvasElement>(root,'[data-boundary]');
  const guide = boundary.getContext('2d');
  const buffer = document.createElement('canvas');
  const side = buffer.width = buffer.height = canvas.width;
  const crop = buffer.getContext('2d');
  if (!result || !guide || !crop) return;
  const knobs = all<HTMLInputElement>(root,'[data-key]');
  const control = Object.fromEntries(knobs.map(k => [k.dataset.key!,k])) as Record<string,HTMLInputElement>;
  const flip = find<HTMLInputElement>(root,'input[type=checkbox]');
  const chance = Number(find(root,'[data-flip-chance]').dataset.flipChance);
  const select = find<HTMLSelectElement>(root,'select');
  const strip = find(root,'[data-history]');
  const colours: Colour[] = ['brightness','contrast','saturation'];
  let order = [...colours];
  let image: HTMLImageElement;
  let committed = select.value;
  let version = 0;
  let serial = 0;
  const uniform = (low: number, high: number) => low + Math.random()*(high-low);
  const read = (key: string) => control[key].valueAsNumber;
  const random = (key: string) => uniform(Number(control[key].min),Number(control[key].max));

  function state(): View {
    return {values:Object.fromEntries(knobs.map(k => [k.dataset.key!,k.valueAsNumber])),flip:flip.checked,order:[...order]};
  }

  function render() {
    const area = read('area');
    const ratio = clamp(read('ratio'),area,1/area);
    control.ratio.value = String(ratio);
    const w = Math.sqrt(area*ratio);
    const h = Math.sqrt(area/ratio);
    const x = read('left')*(1-w);
    const y = read('top')*(1-h);
    guide!.drawImage(image,0,0,boundary.width,boundary.height);
    for (const [colour,line] of [['#10151c',4],['#ffce80',2]] as const) {
      guide!.strokeStyle = colour;
      guide!.lineWidth = line;
      guide!.strokeRect(x*boundary.width+1,y*boundary.height+1,w*boundary.width-2,h*boundary.height-2);
    }
    crop!.save();
    crop!.clearRect(0,0,side,side);
    if (flip.checked) { crop!.translate(side,0); crop!.scale(-1,1); }
    crop!.drawImage(image,x*image.width,y*image.height,w*image.width,h*image.height,0,0,side,side);
    crop!.restore();
    result!.fillStyle = '#000';
    result!.fillRect(0,0,side,side);
    result!.save();
    result!.translate(side/2,side/2);
    result!.rotate(-read('angle')*Math.PI/180);
    result!.drawImage(buffer,-side/2,-side/2);
    result!.restore();
    const frame = result!.getImageData(0,0,side,side);
    const pixels = frame.data;
    const luma = (i: number) => .299*pixels[i]+.587*pixels[i+1]+.114*pixels[i+2];
    for (const op of order) {
      const factor = read(op);
      if (factor === 1) continue;
      let mean = 0;
      if (op === 'contrast') {
        for (let i=0; i<pixels.length; i+=4) mean += luma(i);
        mean /= side*side;
      }
      for (let i=0; i<pixels.length; i+=4) {
        const base = op === 'saturation' ? luma(i) : mean;
        for (let c=0; c<3; c++) pixels[i+c] = base + factor*(pixels[i+c]-base);
      }
    }
    result!.putImageData(frame,0,0);
    for (const k of knobs) {
      const key = k.dataset.key!;
      const val = k.valueAsNumber;
      const text = ['area','top','left'].includes(key) ? `${(val*100).toFixed(1)}%` :
        key === 'angle' ? `${val.toFixed(1)}°` : val.toFixed(2);
      find(root,`[data-value="${key}"]`).textContent = text;
      k.setAttribute('aria-valuetext',text);
    }
    find(root,'[data-order]').textContent = `Colour order: ${order.join(', ')}.`;
    strip.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
  }

  function save() {
    const snapshot = state();
    const index = ++serial;
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label',`Restore view ${index}`);
    button.setAttribute('aria-pressed','true');
    const thumb = document.createElement('canvas');
    thumb.width = thumb.height = side;
    thumb.getContext('2d')?.drawImage(canvas,0,0);
    thumb.setAttribute('aria-hidden','true');
    button.append(thumb,document.createTextNode(String(index).padStart(2,'0')));
    button.addEventListener('click',() => {
      knobs.forEach(k => { k.valueAsNumber = snapshot.values[k.dataset.key!]; });
      order = [...snapshot.order];
      flip.checked = snapshot.flip;
      render();
      button.setAttribute('aria-pressed','true');
      announce(root,`Restored view ${index}.`);
    });
    strip.prepend(button);
    if (strip.children.length > 8) strip.lastElementChild?.remove();
    strip.scrollLeft = 0;
  }

  function roll() {
    let area = 1;
    let ratio = 1;
    for (let attempt=0; attempt<10; attempt++) {
      const a = random('area');
      const r = Math.exp(uniform(Math.log(+control.ratio.min),Math.log(+control.ratio.max)));
      if (a*r <= 1 && a/r <= 1) { area = a; ratio = r; break; }
    }
    control.area.valueAsNumber = area;
    control.ratio.valueAsNumber = ratio;
    for (const key of ['left','top','angle',...colours]) control[key].valueAsNumber = random(key);
    flip.checked = Math.random() < chance;
    order = [...colours];
    for (let i=order.length-1; i>0; i--) {
      const j = Math.floor(Math.random()*(i+1));
      [order[i],order[j]] = [order[j],order[i]];
    }
    render();
    save();
    announce(root,`View ${serial}. Crop ${(area*100).toFixed(0)}%. Rotation ${read('angle').toFixed(1)} degrees.`);
  }

  async function load(reset = false) {
    const token = ++version;
    const url = select.value;
    try {
      const next = await picture(url);
      if (token !== version) return;
      committed = url;
      image = next;
      strip.replaceChildren();
      serial = 0;
      if (reset) {
        knobs.forEach(k => { k.value = k.defaultValue; });
        flip.checked = false;
        order = [...colours];
      }
      render();
      save();
      if (root.hasAttribute('data-ready')) announce(root,`${select.selectedOptions[0].text}. New strip started.`);
      ready(root);
    } catch {
      if (token === version) {
        select.value = committed;
        announce(root,'Could not open this crop.');
      }
    }
  }
  knobs.forEach(k => {
    k.addEventListener('input',render);
    k.addEventListener('change',() => { save(); announce(root,`Saved view ${serial}.`); });
  });
  flip.addEventListener('change',() => { render(); save(); announce(root,`Saved view ${serial}.`); });
  select.addEventListener('change',() => void load(true));
  find(root,'[data-roll]').addEventListener('click',roll);
  find(root,'[data-reset]').addEventListener('click',() => { select.selectedIndex = 0; void load(true); });
  await load();
}
