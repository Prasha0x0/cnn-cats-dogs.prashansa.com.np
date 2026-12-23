import { applyFilter } from '../../data/filter';
import { all, announce, clamp, find, picture, ready } from './shared';

const presets: Record<string, number[]> = {
  Edge: [-1,-1,-1,-1,8,-1,-1,-1,-1],
  Vertical: [-1,0,1,-2,0,2,-1,0,1],
  Horizontal: [-1,-2,-1,0,0,0,1,2,1],
  Sharpen: [0,-1,0,-1,5,-1,0,-1,0],
  Blur: Array<number>(9).fill(1),
  Emboss: [-2,-1,0,-1,1,1,0,1,2]
};

export async function convolution(root: HTMLElement) {
  const photo = find<HTMLCanvasElement>(root,'[data-photo]');
  const side = photo.width;
  const count = side * side;
  const source = photo.getContext('2d', {willReadFrequently: true});
  const greyContext = find<HTMLCanvasElement>(root,'[data-grey]').getContext('2d');
  const output = find<HTMLCanvasElement>(root,'[data-output]').getContext('2d');
  if (!source || !greyContext || !output) return;
  const surface = find(root,'[data-surface]');
  const cursor = find(root,'.lab-window');
  const terms = all(root,'[data-term]');
  const axes = all<HTMLInputElement>(root,'[data-axis]');
  const play = find<HTMLButtonElement>(root,'[data-play]');
  const file = find<HTMLInputElement>(root,'[data-file]');
  const sample = find<HTMLSelectElement>(root,'[data-sample]');
  const preset = find<HTMLSelectElement>(root,'[data-preset]');
  const inputs = all<HTMLInputElement>(root,'[data-weight]');
  const grey = new Uint8ClampedArray(count);
  let result = new Uint8ClampedArray(count) as Uint8ClampedArray;
  const raster = output.createImageData(side, side);
  let weights = [...presets.Edge];
  let position = Math.floor(side / 2) * (side + 1);
  let painted = count;
  let timer: number | undefined;
  let version = 0;
  let committed = sample.value;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const still = () => reduced.matches || document.documentElement.hasAttribute('data-still');

  function stop() {
    window.clearInterval(timer);
    timer = undefined;
    play.textContent = painted < count ? 'Continue sweep' : 'Play sweep';
    play.disabled = still();
    if (play.disabled) play.textContent = 'Sweep paused in still mode';
  }

  function inspect() {
    const x = position % side;
    const y = Math.floor(position / side);
    cursor.style.left = `${100 * (x + 0.5) / side}%`;
    cursor.style.top = `${100 * (y + 0.5) / side}%`;
    cursor.style.width = cursor.style.height = `${300 / side}%`;
    axes[0].value = String(x + 1);
    axes[1].value = String(y + 1);
    let sum = 0;
    terms.forEach((term, i) => {
      const col = clamp(x + i % 3 - 1, 0, side-1);
      const row = clamp(y + Math.floor(i / 3) - 1, 0, side-1);
      const pixel = grey[row * side + col];
      sum += pixel * weights[i];
      term.textContent = `${pixel} × ${preset.value === 'Blur' ? '⅑' : weights[i]}`;
    });
    find(root,'[data-sum]').textContent = `Sum ${Number(sum.toFixed(3))} → pixel ${result[position]}`;
    find(root,'[data-mapping]').textContent = `Row ${y+1}, column ${x+1}. ${absolute() ? 'Take the absolute sum.' : 'Keep the signed sum.'} Round and limit to 0 through 255.`;
  }

  function absolute() {
    return ['Edge','Horizontal','Vertical'].includes(preset.value);
  }

  function setRaster(image: ImageData, values: ArrayLike<number>) {
    for (let i=0; i<count; i++) {
      const offset = 4*i;
      image.data.fill(values[i],offset,offset+3);
      image.data[offset+3] = 255;
    }
  }

  function filter() {
    painted = count;
    stop();
    const divisor = preset.value === 'Blur' ? 9 : 1;
    weights = inputs.map(input => input.valueAsNumber / divisor);
    result = applyFilter(grey,side,side,weights,absolute() ? 'absolute' : 'signed');
    setRaster(raster,result);
    output!.putImageData(raster,0,0);
    inspect();
  }

  function choosePreset() {
    const values = presets[preset.value];
    if (values) inputs.forEach((input,i) => { input.value = String(values[i]); });
    else if (inputs.some(input => !Number.isFinite(input.valueAsNumber))) {
      inputs.forEach((input,i) => { input.value = String(weights[i]); });
    }
    filter();
  }

  async function load(choice: string, upload?: File, reset = false) {
    const token = ++version;
    let bitmap: ImageBitmap | undefined;
    stop();
    try {
      if (upload && !['image/jpeg','image/png','image/webp'].includes(upload.type)) throw new Error();
      const image = upload ? (bitmap = await createImageBitmap(upload)) : await picture(choice);
      if (token !== version) return;
      const width = image.width;
      const height = image.height;
      const extent = Math.min(width,height);
      source!.fillStyle = '#000';
      source!.fillRect(0,0,side,side);
      source!.drawImage(image,(width-extent)/2,(height-extent)/2,extent,extent,0,0,side,side);
      const rgb = source!.getImageData(0,0,side,side).data;
      for (let i=0; i<count; i++) grey[i] = 0.2126*rgb[4*i] + 0.7152*rgb[4*i+1] + 0.0722*rgb[4*i+2];
      const greyImage = greyContext!.createImageData(side,side);
      setRaster(greyImage,grey);
      greyContext!.putImageData(greyImage,0,0);
      sample.value = committed = choice;
      if (reset) {
        position = Math.floor(side/2)*(side+1);
        preset.value = 'Edge';
        choosePreset();
      } else filter();
      if (root.hasAttribute('data-ready')) announce(root, `${sample.selectedOptions[0].text}. Filter ready.`);
      ready(root);
    } catch {
      if (token === version) {
        sample.value = committed;
        announce(root,'Could not open the photo. Choose a JPEG, PNG or WebP image.');
      }
    } finally {
      bitmap?.close();
      if (token === version) file.value = '';
    }
  }

  function point(event: PointerEvent) {
    const box = surface.getBoundingClientRect();
    const x = clamp(Math.floor(side*(event.clientX-box.left)/box.width),0,side-1);
    const y = clamp(Math.floor(side*(event.clientY-box.top)/box.height),0,side-1);
    stop();
    position = y*side+x;
    inspect();
  }
  surface.addEventListener('pointerdown',point);
  surface.addEventListener('pointermove',event => {
    if (event.pointerType === 'mouse' || event.buttons) point(event);
  });
  surface.tabIndex = 0;
  surface.setAttribute('role','group');
  surface.setAttribute('aria-label','Pixel window. Move with the arrow keys.');
  surface.addEventListener('keydown',event => {
    const offsets: Record<string,[number,number]> = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
    const offset = offsets[event.key];
    if (!offset) return;
    event.preventDefault();
    stop();
    position = side*clamp(Math.floor(position/side)+offset[1],0,side-1) + clamp(position%side+offset[0],0,side-1);
    inspect();
    announce(root,`Column ${position%side+1}, row ${Math.floor(position/side)+1}. ${find(root,'[data-sum]').textContent}`);
  });
  axes.forEach(axis => axis.addEventListener('input',() => {
    stop();
    position = (axes[1].valueAsNumber-1)*side+axes[0].valueAsNumber-1;
    inspect();
  }));
  axes.forEach(axis => axis.addEventListener('change',() => announce(root,find(root,'[data-sum]').textContent!)));
  preset.addEventListener('change',choosePreset);
  inputs.forEach(input => input.addEventListener('input',() => {
    stop();
    const bound = inputs.reduce((n,el) => n + 255*Math.abs(el.valueAsNumber),0);
    if (!Number.isFinite(bound)) {
      announce(root,'Enter nine finite weights within the numeric range.');
      return;
    }
    preset.value = 'Custom';
    filter();
  }));
  play.addEventListener('click',() => {
    if (timer !== undefined || still()) { stop(); return; }
    if (painted === count) {
      painted = 0;
      output.clearRect(0,0,side,side);
    }
    play.textContent = 'Pause sweep';
    timer = window.setInterval(() => {
      if (still() || document.hidden) { stop(); return; }
      const x = painted % side;
      const y = Math.floor(painted/side);
      const batch = Math.min(12,side-x,count-painted);
      output.putImageData(raster,0,0,x,y,batch,1);
      painted += batch;
      position = painted-1;
      inspect();
      if (painted === count) { stop(); announce(root,'Sweep complete. All output pixels are visible.'); }
    },24);
  });
  reduced.addEventListener('change',stop);
  document.addEventListener('site:still',stop);
  document.addEventListener('visibilitychange',() => { if (document.hidden) stop(); });
  window.addEventListener('pagehide',stop);
  if ('IntersectionObserver' in window) new IntersectionObserver(entries => {
    if (!entries[0].isIntersecting) stop();
  }).observe(root);
  sample.addEventListener('change',() => void load(sample.value));
  file.addEventListener('change',() => { if (file.files?.[0]) void load('local',file.files[0]); });
  root.addEventListener('dragover',event => event.preventDefault());
  root.addEventListener('drop',event => {
    event.preventDefault();
    const dropped = event.dataTransfer?.files[0];
    if (dropped) void load('local',dropped);
  });
  find(root,'[data-reset]').addEventListener('click',() => void load(sample.options[0].value,undefined,true));
  await load(sample.value);
}
