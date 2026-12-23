import { applyFilter } from '../../data/filter';
import { kernels } from './kernels';
import { all, announce, clamp, find, picture, ready } from './shared';

export async function convolution(root: HTMLElement) {
  const [photo,output] = all<HTMLCanvasElement>(root,'[data-raster]');
  const source = photo.getContext('2d',{willReadFrequently:true});
  const target = output.getContext('2d');
  if (!source || !target) return;
  const side = photo.width;
  const total = side*side;
  const grey = new Uint8ClampedArray(total);
  const raster = target.createImageData(side,side);
  let filtered: Uint8ClampedArray = new Uint8ClampedArray(total);
  const surfaces = all(root,'[data-surface]');
  const windows = all(root,'.pixel-window');
  const grids = [0,1,2].map(i => all(root,`[data-grid="${i}"]`));
  const axes = all<HTMLInputElement>(root,'[data-axis]');
  const play = find<HTMLButtonElement>(root,'[data-play]');
  const presetButtons = all<HTMLButtonElement>(root,'[data-preset]');
  const inputs = all<HTMLInputElement>(root,'[data-weight]');
  const sample = find<HTMLSelectElement>(root,'[data-sample]');
  const file = find<HTMLInputElement>(root,'input[type=file]');
  const drop = find(root,'.drop-screen');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const still = () => reduced.matches || document.documentElement.hasAttribute('data-still');
  const centre = Math.floor(side/2)*(side+1);
  let position = centre;
  let painted = 0;
  let timer: number | undefined;
  let autoPending = true;
  let visible = false;
  let version = 0;
  let committed = sample.value;
  let preset = 'Edge';
  let weights = [...kernels.Edge];
  let weightIndex = 4;
  const format = (n: number) => Number(n.toPrecision(4)).toString();

  function stop() {
    window.clearInterval(timer);
    timer = undefined;
    play.textContent = still() ? 'Show full output' : painted > 0 && painted < total ? 'Continue sweep' : 'Play sweep';
  }
  function interact() { autoPending = false; stop(); }
  function inspect() {
    const x = position%side;
    const y = Math.floor(position/side);
    for (const mark of windows) {
      mark.style.left = `${100*(x+.5)/side}%`;
      mark.style.top = `${100*(y+.5)/side}%`;
      mark.style.width = `${300/side}%`;
    }
    axes[0].valueAsNumber = x+1;
    axes[1].valueAsNumber = y+1;
    find(root,'[data-position]').textContent = `Row ${y+1} · Column ${x+1}`;
    let sum = 0;
    weights.forEach((weight,i) => {
      const px = grey[side*clamp(y+Math.floor(i/3)-1,0,side-1)+clamp(x+i%3-1,0,side-1)];
      const product = px*weight;
      sum += product;
      const tile = grids[0][i];
      tile.style.backgroundColor = `rgb(${px} ${px} ${px})`;
      tile.style.color = px > 117 ? '#000' : '#fff';
      tile.textContent = String(px);
      grids[1][i].textContent = preset === 'Blur' ? '⅑' : format(weight);
      grids[2][i].textContent = format(product);
    });
    find(root,'[data-sum]').textContent = `Sum ${format(sum)} → output ${filtered[position]}`;
  }
  function full() {
    painted = total;
    stop();
    target!.putImageData(raster,0,0);
  }
  function calculate() {
    const absolute = ['Edge','Horizontal','Vertical'].includes(preset);
    filtered = applyFilter(grey,side,side,weights,absolute?'absolute':'signed');
    for (let i=0; i<total; i++) {
      raster.data.fill(filtered[i],i*4,i*4+3);
      raster.data[i*4+3] = 255;
    }
    presetButtons.forEach(b => b.setAttribute('aria-pressed',String(b.dataset.preset===preset)));
    full();
    inspect();
  }
  function sweep() {
    if (still()) { full(); return; }
    if (painted === total || painted === 0) {
      target!.clearRect(0,0,side,side);
      painted = 0;
    }
    play.textContent = 'Pause sweep';
    timer = window.setInterval(() => {
      if (still() || document.hidden || !visible) { stop(); return; }
      const x = painted%side;
      const batch = Math.min(8,side-x);
      target!.putImageData(raster,0,0,x,Math.floor(painted/side),batch,1);
      painted += batch;
      position = painted-1;
      inspect();
      if (painted === total) { stop(); announce(root,'All output pixels are visible.'); }
    },32);
  }
  function auto() {
    if (!visible || document.hidden || !autoPending || !root.hasAttribute('data-ready')) return;
    autoPending = false;
    if (!still()) sweep();
  }
  function setPreset(name: string) {
    preset = name;
    weights = [...kernels[name]];
    inputs.forEach((input,i) => { input.value = String(weights[i]); });
    calculate();
  }
  function edit() {
    interact();
    const values = inputs.map(input => input.valueAsNumber);
    if (!Number.isFinite(values.reduce((sum,w) => sum+255*Math.abs(w),0))) {
      announce(root,'Enter nine finite weights within the numeric range.');
      return;
    }
    preset = 'Custom';
    weights = values;
    calculate();
  }
  async function load(url: string, upload?: File, reset = false) {
    const token = ++version;
    let bitmap: ImageBitmap | undefined;
    stop();
    try {
      if (upload && !['image/jpeg','image/png','image/webp'].includes(upload.type)) throw new Error();
      const img = upload ? (bitmap = await createImageBitmap(upload)) : await picture(url);
      if (token !== version) return;
      const extent = Math.min(img.width,img.height);
      source!.fillStyle = '#000';
      source!.fillRect(0,0,side,side);
      source!.drawImage(img,(img.width-extent)/2,(img.height-extent)/2,extent,extent,0,0,side,side);
      const rgb = source!.getImageData(0,0,side,side).data;
      for (let i=0; i<total; i++) grey[i] = .2126*rgb[4*i]+.7152*rgb[4*i+1]+.0722*rgb[4*i+2];
      committed = sample.value = url;
      position = centre;
      if (reset) setPreset('Edge'); else calculate();
      if (root.hasAttribute('data-ready')) announce(root,`${sample.selectedOptions[0].text}. Filter ready.`);
      ready(root);
      auto();
    } catch {
      if (token === version) {
        sample.value = committed;
        announce(root,'Could not open this photo. Choose a JPEG, PNG or WebP file.');
      }
    } finally {
      bitmap?.close();
      if (token === version) file.value = '';
    }
  }
  for (const surface of surfaces) {
    surface.tabIndex = 0;
    surface.setAttribute('role','group');
    surface.setAttribute('aria-label',`${surface.querySelector('canvas')?.getAttribute('aria-label')} window. Use the arrow keys to move one pixel.`);
    function point(e: PointerEvent) {
      interact();
      const rect = surface.getBoundingClientRect();
      position = side*clamp(Math.floor(side*(e.clientY-rect.top)/rect.height),0,side-1)
        +clamp(Math.floor(side*(e.clientX-rect.left)/rect.width),0,side-1);
      inspect();
    }
    surface.addEventListener('pointerdown',point);
    surface.addEventListener('pointermove',e => { if (e.pointerType==='mouse' || e.buttons) point(e); });
    surface.addEventListener('keydown',e => {
      const moves: Record<string,[number,number]> = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
      const delta = moves[e.key];
      if (!delta) return;
      e.preventDefault();
      interact();
      position = side*clamp(Math.floor(position/side)+delta[1],0,side-1)+clamp(position%side+delta[0],0,side-1);
      inspect();
      announce(root,`${find(root,'[data-position]').textContent}. ${find(root,'[data-sum]').textContent}`);
    });
  }
  axes.forEach(axis => {
    axis.addEventListener('input',() => { interact(); position = (axes[1].valueAsNumber-1)*side+axes[0].valueAsNumber-1; inspect(); });
    axis.addEventListener('change',() => announce(root,find(root,'[data-sum]').textContent!));
  });
  inputs.forEach((input,i) => {
    input.addEventListener('focus',() => { weightIndex = i; });
    input.addEventListener('input',edit);
  });
  all(root,'[data-adjust]').forEach(b => b.addEventListener('click',() => {
    const input = inputs[weightIndex];
    input.valueAsNumber = (input.valueAsNumber || 0)+Number(b.dataset.adjust);
    edit();
    input.focus();
  }));
  presetButtons.forEach(b => b.addEventListener('click',() => { interact(); setPreset(b.dataset.preset!); }));
  play.addEventListener('click',() => {
    autoPending = false;
    if (still()) { full(); announce(root,'All output pixels are visible.'); }
    else if (timer !== undefined) stop();
    else sweep();
  });
  function motionChanged() { if (still()) autoPending = false; stop(); }
  reduced.addEventListener('change',motionChanged);
  document.addEventListener('site:still',motionChanged);
  document.addEventListener('visibilitychange',() => { if (document.hidden) stop(); else auto(); });
  window.addEventListener('pagehide',stop);
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(entries => {
      visible = entries[0].isIntersecting;
      if (visible) auto(); else stop();
    }).observe(find(root,'.lab-view'));
  } else visible = true;
  sample.addEventListener('change',() => { interact(); void load(sample.value); });
  file.addEventListener('change',() => { if (file.files?.[0]) { interact(); void load('local',file.files[0]); } });
  let depth = 0;
  root.addEventListener('dragenter',e => {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault(); depth++; drop.hidden = false;
  });
  root.addEventListener('dragover',e => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
  root.addEventListener('dragleave',() => { depth = Math.max(0,depth-1); if (!depth) drop.hidden = true; });
  function hideDrop() { depth = 0; drop.hidden = true; }
  window.addEventListener('dragend',hideDrop);
  root.addEventListener('drop',e => {
    e.preventDefault(); hideDrop();
    const f = e.dataTransfer?.files[0];
    if (f) { interact(); void load('local',f); }
  });
  find(root,'[data-reset]').addEventListener('click',() => { interact(); void load(sample.options[0].value,undefined,true); });
  await load(sample.value);
}
