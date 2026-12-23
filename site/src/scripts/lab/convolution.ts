import { applyFilter } from '../../data/filter';
import { kernels } from './kernels';
import { all, announce, clamp, find, picture, ready } from './shared';

export async function convolution(root: HTMLElement) {
  const [photo, output] = all<HTMLCanvasElement>(root, '[data-raster]');
  const source = photo.getContext('2d', {willReadFrequently:true});
  const target = output.getContext('2d');
  if (!source || !target) return;
  const side = photo.width;
  const total = side * side;
  const grey = new Uint8ClampedArray(total);
  const raster = target.createImageData(side,side);
  let filtered: Uint8ClampedArray = new Uint8ClampedArray(total);
  const surfaces = all(root,'[data-surface]');
  const windows = all(root,'.pixel-window');
  const grids = [0,1,2].map(i => all(root,`[data-grid="${i}"]`));
  const axes = all<HTMLInputElement>(root,'[data-axis]');
  const play = find<HTMLButtonElement>(root,'[data-play]');
  const compare = find<HTMLButtonElement>(root,'[data-compare]');
  const readings = find(root,'[data-readings]');
  const examples = all(readings,'[data-example]');
  const sumText = find(root,'[data-sum]');
  const levelText = find(root,'[data-current-output]');
  const swatch = find(root,'[data-swatch]');
  const presetButtons = all<HTMLButtonElement>(root,'[data-preset]');
  const inputs = all<HTMLInputElement>(root,'[data-weight]');
  const sample = find<HTMLSelectElement>(root,'[data-sample]');
  const file = find<HTMLInputElement>(root,'input[type=file]');
  const drop = find(root,'.drop-screen');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const still = () => reduced.matches || document.documentElement.hasAttribute('data-still');
  const dog = sample.options[0].value;
  const centre = Math.floor(side/2)*(side+1);
  let position = centre;
  let ear = centre;
  let fur = ear+1;
  let painted = total;
  let timer: number | undefined;
  let version = 0;
  let committed = dog;
  let preset = 'Edge';
  let weights = [...kernels.Edge];
  let weightIndex = 4;
  const format = (n:number) => String(Number(n.toPrecision(5))).replace('-', '−');
  const colour = (n:number) => `rgb(${n} ${n} ${n})`;
  const absolute = () => ['Edge','Vertical','Horizontal'].includes(preset);

  function stop() {
    window.clearInterval(timer);
    timer = undefined;
    play.textContent = still() ? 'Show full output' : painted<total ? 'Continue sweep' : 'Start sweep';
  }
  function full() {
    painted = total;
    stop();
    target!.putImageData(raster,0,0);
  }
  function patchAt(at:number) {
    const x = at%side, y = Math.floor(at/side);
    return weights.map((_,i) =>
      grey[side*clamp(y+Math.floor(i/3)-1,0,side-1)+clamp(x+i%3-1,0,side-1)]);
  }
  function signed(at:number) {
    return patchAt(at).reduce((sum,p,i) => sum+p*weights[i],0);
  }

  // Search only the left ear margin of the first bundled crop. Pair a bright
  // edge response with a quieter pixel one column towards the pale fur.
  function locatePair() {
    const firstX = Math.round(side*.24), lastX = Math.round(side*.38);
    const firstY = Math.round(side*.58), lastY = Math.round(side*.70);
    let best = -Infinity;
    for (let y=firstY; y<=lastY; y++) {
      for (let x=firstX; x<=lastX; x++) {
        const p = y*side+x;
        const edge = Math.abs(8*grey[p] - patchAt(p).reduce((s,v,i) => s+(i===4 ? 0 : v),0));
        const next = p+1;
        const interior = Math.abs(8*grey[next] - patchAt(next).reduce((s,v,i) => s+(i===4 ? 0 : v),0));
        const gain = Math.min(255,edge)-Math.min(255,interior)
          + .35*(grey[next]-grey[p]) - 2*Math.abs(x-side*.31) - 2*Math.abs(y-side*.64);
        if (gain>best) { best=gain; ear=p; fur=next; }
      }
    }
  }

  function inspect() {
    const x = position%side, y = Math.floor(position/side);
    for (const mark of windows) {
      mark.style.left = `${100*(x+.5)/side}%`;
      mark.style.top = `${100*(y+.5)/side}%`;
      mark.style.width = `${300/side}%`;
    }
    axes[0].valueAsNumber=x+1;
    axes[1].valueAsNumber=y+1;
    const level=filtered[position];
    swatch.style.backgroundColor=colour(level);
    levelText.textContent=`Output ${level} of 255. Row ${y+1}, column ${x+1}.`;
    examples.forEach((el,i) => el.toggleAttribute('data-current',position===(i===0?ear:fur)));
    let sum=0;
    patchAt(position).forEach((px,i) => {
      const product=px*weights[i];
      sum+=product;
      const tile=grids[0][i];
      tile.style.backgroundColor=colour(px);
      tile.style.color=px>117?'#000':'#fff';
      tile.textContent=String(px);
      grids[1][i].textContent=preset==='Blur'?'⅑':format(weights[i]);
      grids[2][i].textContent=format(product);
    });
    const display=absolute() ? `Its magnitude is ${format(Math.abs(sum))}.` : 'The filter keeps its sign.';
    sumText.textContent=`The sum is ${format(sum)}. ${display} Displayed value ${level}.`;
  }
  function calculate() {
    filtered=applyFilter(grey,side,side,weights,absolute()?'absolute':'signed');
    for (let i=0; i<total; i++) {
      raster.data.fill(filtered[i],4*i,4*i+3);
      raster.data[4*i+3]=255;
    }
    presetButtons.forEach(b => b.setAttribute('aria-pressed',String(b.dataset.preset===preset)));
    const hasPair=committed===dog;
    readings.hidden=compare.hidden=!hasPair;
    if (hasPair) examples.forEach((el,i) => {
      const at=i===0?ear:fur;
      find(el,'[data-signed]').textContent=`Signed sum ${format(signed(at))}`;
      find(el,'[data-level]').textContent=`${filtered[at]} of 255`;
      find(el,'.lab-swatch').style.backgroundColor=colour(filtered[at]);
    });
    find(root,'[data-challenge]').textContent=hasPair
      ? "Compare the ear rim with the next pixel in the fur. Which gives the brighter output?"
      : 'Move the window from a sharp edge into a smooth patch. Which gives the brighter output?';
    full();
    inspect();
  }
  function sweep() {
    if (still()) { full(); return; }
    if (painted===total) { painted=0; target!.clearRect(0,0,side,side); }
    play.textContent='Pause sweep';
    timer=window.setInterval(() => {
      if (still() || document.hidden) { stop(); return; }
      const x=painted%side;
      const batch=Math.min(8,side-x);
      target!.putImageData(raster,0,0,x,Math.floor(painted/side),batch,1);
      painted+=batch;
      position=painted-1;
      inspect();
      if (painted===total) { stop(); announce(root,'All output pixels are visible.'); }
    },32);
  }
  function setPreset(name:string) {
    preset=name;
    weights=[...kernels[name]];
    inputs.forEach((input,i) => { input.value=String(weights[i]); });
    calculate();
  }
  function edit() {
    stop();
    const values=inputs.map(input => input.valueAsNumber);
    if (!Number.isFinite(values.reduce((sum,w) => sum+255*Math.abs(w),0))) {
      announce(root,'Enter nine finite weights within the numeric range.');
      return;
    }
    preset='Custom';
    weights=values;
    calculate();
  }
  async function load(url:string, upload?:File, reset=false) {
    const token=++version;
    let bitmap:ImageBitmap|undefined;
    stop();
    try {
      if (upload && !['image/jpeg','image/png','image/webp'].includes(upload.type)) throw new Error();
      const img=upload ? (bitmap=await createImageBitmap(upload)) : await picture(url);
      if (token!==version) return;
      const extent=Math.min(img.width,img.height);
      source!.fillStyle='#000';
      source!.fillRect(0,0,side,side);
      source!.drawImage(img,(img.width-extent)/2,(img.height-extent)/2,extent,extent,0,0,side,side);
      const rgb=source!.getImageData(0,0,side,side).data;
      for (let i=0; i<total; i++) grey[i]=.2126*rgb[4*i]+.7152*rgb[4*i+1]+.0722*rgb[4*i+2];
      committed=sample.value=url;
      if (url===dog) locatePair();
      position=url===dog?ear:centre;
      if (reset) setPreset('Edge'); else calculate();
      if (root.hasAttribute('data-ready')) announce(root,`${sample.selectedOptions[0].text}. Full output ready.`);
      ready(root);
    } catch {
      if (token===version) { sample.value=committed; announce(root,'Could not open this photo. Choose a JPEG, PNG or WebP file.'); }
    } finally {
      bitmap?.close();
      if (token===version) file.value='';
    }
  }
  compare.addEventListener('click',() => {
    full();
    position=position===ear?fur:ear;
    inspect();
    announce(root,`${position===ear?'Ear rim':'Fur'}. ${sumText.textContent}`);
  });
  for (const surface of surfaces) {
    surface.tabIndex=0;
    surface.setAttribute('role','group');
    surface.setAttribute('aria-label',`${surface.querySelector('canvas')?.getAttribute('aria-label')} window. Use the arrow keys to move one pixel.`);
    function point(e:PointerEvent) {
      const rect=surface.getBoundingClientRect();
      const next=side*clamp(Math.floor(side*(e.clientY-rect.top)/rect.height),0,side-1)
        +clamp(Math.floor(side*(e.clientX-rect.left)/rect.width),0,side-1);
      if (next===position) return;
      full();
      position=next;
      inspect();
    }
    surface.addEventListener('pointerdown',point);
    surface.addEventListener('pointermove',e => { if (e.pointerType==='mouse' || e.buttons) point(e); });
    surface.addEventListener('keydown',e => {
      const moves:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
      const delta=moves[e.key];
      if (!delta) return;
      e.preventDefault();
      const row=clamp(Math.floor(position/side)+delta[1],0,side-1);
      const column=clamp(position%side+delta[0],0,side-1);
      const nextPosition=row*side+column;
      if (nextPosition===position) return;
      position=nextPosition;
      full(); inspect();
      announce(root,`${levelText.textContent} ${sumText.textContent}`);
    });
  }
  axes.forEach(axis => {
    axis.addEventListener('input',() => { full(); position=(axes[1].valueAsNumber-1)*side+axes[0].valueAsNumber-1; inspect(); });
    axis.addEventListener('change',() => announce(root,sumText.textContent!));
  });
  inputs.forEach((input,i) => {
    input.addEventListener('focus',() => { weightIndex=i; });
    input.addEventListener('input',edit);
  });
  all(root,'[data-adjust]').forEach(b => b.addEventListener('click',() => {
    const input=inputs[weightIndex];
    input.valueAsNumber=(input.valueAsNumber || 0)+Number(b.dataset.adjust);
    edit(); input.focus();
  }));
  presetButtons.forEach(b => b.addEventListener('click',() => setPreset(b.dataset.preset!)));
  play.addEventListener('click',() => {
    if (still()) { full(); announce(root,'All output pixels are visible.'); }
    else if (timer!==undefined) stop();
    else sweep();
  });
  reduced.addEventListener('change',stop);
  document.addEventListener('site:still',stop);
  document.addEventListener('visibilitychange',() => { if (document.hidden) stop(); });
  window.addEventListener('pagehide',stop);
  if ('IntersectionObserver' in window) new IntersectionObserver(entries => {
    if (!entries[0].isIntersecting) stop();
  }).observe(find(root,'.lab-view'));
  sample.addEventListener('change',() => void load(sample.value));
  file.addEventListener('change',() => { if (file.files?.[0]) void load('local',file.files[0]); });
  let depth=0;
  root.addEventListener('dragenter',e => {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault(); depth++; drop.hidden=false;
  });
  root.addEventListener('dragover',e => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
  root.addEventListener('dragleave',() => { depth=Math.max(0,depth-1); if (!depth) drop.hidden=true; });
  function hideDrop() { depth=0; drop.hidden=true; }
  window.addEventListener('dragend',hideDrop);
  root.addEventListener('drop',e => {
    e.preventDefault(); hideDrop();
    const f=e.dataTransfer?.files[0];
    if (f) void load('local',f);
  });
  find(root,'[data-reset]').addEventListener('click',() => void load(dog,undefined,true));
  await load(dog);
}
