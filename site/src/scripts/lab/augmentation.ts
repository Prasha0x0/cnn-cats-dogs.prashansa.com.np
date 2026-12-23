export {};

type Jitter = 'brightness' | 'contrast' | 'saturation';
interface Crop { x: number; y: number; width: number; height: number }
const uniform = (low: number, high: number) => low + Math.random() * (high - low);
const clamp = (value: number, max: number) => Math.max(0, Math.min(value, max));

function mount(root: HTMLElement) {
  const get = <T extends HTMLElement>(s: string) => root.querySelector<T>(s)!;
  const select = get<HTMLSelectElement>('select');
  const sliders = Array.from(root.querySelectorAll<HTMLInputElement>('input[type=range]'));
  const control = (key: string) => get<HTMLInputElement>(`[data-key="${key}"]`);
  const value = (key: string) => control(key).valueAsNumber;
  const flip = get<HTMLInputElement>('input[type=checkbox]');
  const [originalCanvas, viewCanvas] = Array.from(root.querySelectorAll('canvas'));
  const original = originalCanvas.getContext('2d');
  const result = viewCanvas.getContext('2d', { willReadFrequently: true });
  const intermediate = document.createElement('canvas');
  const side = viewCanvas.width;
  intermediate.width = intermediate.height = side;
  const cropped = intermediate.getContext('2d');
  if (!original || !result || !cropped) return;
  let image: HTMLImageElement | undefined;
  let committed = select.value;
  let version = 0;
  let ratio = 1;
  let left = 0;
  let top = 0;
  const defaultOrder: Jitter[] = ['brightness', 'contrast', 'saturation'];
  let order = [...defaultOrder];

  function rectangle(): Crop {
    const area = value('area');
    ratio = Math.max(area, Math.min(1 / area, ratio));
    const width = Math.min(1, Math.sqrt(area * ratio));
    const height = Math.min(1, Math.sqrt(area / ratio));
    left = clamp(left, 1 - width);
    top = clamp(top, 1 - height);
    return { x: left, y: top, width, height };
  }

  function jitter(pixels: Uint8ClampedArray) {
    const luma = (i: number) => pixels[i] * 0.299 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.114;
    for (const op of order) {
      const factor = value(op);
      if (factor === 1) continue;
      let mean = 0;
      if (op === 'contrast') {
        for (let i = 0; i < pixels.length; i += 4) mean += luma(i);
        mean /= pixels.length / 4;
      }
      for (let i = 0; i < pixels.length; i += 4) {
        const base = op === 'saturation' ? luma(i) : mean;
        for (let c = 0; c < 3; c++) pixels[i + c] = base + factor * (pixels[i + c] - base);
      }
    }
  }

  function render() {
    if (!image) return;
    const rect = rectangle();
    const size = originalCanvas.width;
    original!.drawImage(image, 0, 0, size, size);
    const x = rect.x * size + 1.5;
    const y = rect.y * size + 1.5;
    original!.lineWidth = 3;
    original!.strokeStyle = '#1f2a33';
    original!.strokeRect(x, y, rect.width * size - 3, rect.height * size - 3);
    original!.lineWidth = 1.5;
    original!.strokeStyle = '#fbebd3';
    original!.strokeRect(x, y, rect.width * size - 3, rect.height * size - 3);

    cropped!.save();
    if (flip.checked) {
      cropped!.translate(side, 0);
      cropped!.scale(-1, 1);
    }
    cropped!.drawImage(image, rect.x * image.width, rect.y * image.height, rect.width * image.width, rect.height * image.height, 0, 0, side, side);
    cropped!.restore();
    result!.fillStyle = '#000';
    result!.fillRect(0, 0, side, side);
    result!.save();
    result!.translate(side / 2, side / 2);
    result!.rotate(-value('angle') * Math.PI / 180);
    result!.drawImage(intermediate, -side / 2, -side / 2);
    result!.restore();
    const pixels = result!.getImageData(0, 0, side, side);
    jitter(pixels.data);
    result!.putImageData(pixels, 0, 0);
    for (const slider of sliders) {
      const key = slider.dataset.key!;
      const formatted = key === 'angle' ? `${slider.value}°` : key === 'area' ? `${+(slider.valueAsNumber * 100).toFixed(1)}%` : `${slider.value}×`;
      get(`[data-value="${key}"]`).textContent = formatted;
      slider.setAttribute('aria-valuetext', formatted);
    }
    get('[data-summary]').textContent = `Crop starts ${(rect.x * 100).toFixed(1)}% from the left and ${(rect.y * 100).toFixed(1)}% from the top. Area ${(value('area') * 100).toFixed(1)}%. Width to height ${ratio.toFixed(2)} to 1. Flip ${flip.checked ? 'on' : 'off'}. Rotation ${value('angle')}°. Color order and factors: ${order.map(op => `${op} ${value(op)}`).join(', ')}.`;
  }

  function announce(prefix: string) {
    get('[role=status]').textContent = `${prefix} ${get('[data-summary]').textContent}`;
  }

  function neutral() {
    for (const slider of sliders) slider.value = slider.defaultValue;
    flip.checked = false;
    ratio = 1;
    left = top = 0;
    order = [...defaultOrder];
  }

  function randomize() {
    let fits = false;
    for (let attempt = 0; attempt < 10; attempt++) {
      control('area').valueAsNumber = uniform(0.7, 1);
      ratio = Math.exp(uniform(Math.log(0.75), Math.log(4 / 3)));
      const width = Math.sqrt(value('area') * ratio);
      const height = Math.sqrt(value('area') / ratio);
      if (width > 1 || height > 1) continue;
      left = uniform(0, 1 - width);
      top = uniform(0, 1 - height);
      fits = true;
      break;
    }
    if (!fits) {
      ratio = 1;
      left = top = 0;
      control('area').value = '1';
    }
    flip.checked = Math.random() < 0.5;
    control('angle').valueAsNumber = uniform(-10, 10);
    order = [...defaultOrder];
    for (const op of order) control(op).valueAsNumber = uniform(0.8, 1.2);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    render();
    announce('Sampled a view.');
  }

  async function load(message: string) {
    const token = ++version;
    const choice = select.value;
    const next = new Image();
    next.src = choice;
    try {
      await next.decode();
      if (token !== version) return;
      image = next;
      committed = choice;
      render();
      get('[data-work]').hidden = false;
      get('[data-static]').hidden = true;
      if (message) announce(message);
    } catch {
      if (token !== version) return;
      select.value = committed;
      get('[role=status]').textContent = 'This saved crop could not be opened.';
    }
  }
  select.addEventListener('change', () => void load(`${select.selectedOptions[0].text}.`));
  sliders.forEach(slider => {
    slider.addEventListener('input', render);
    slider.addEventListener('change', () => announce('View updated.'));
  });
  flip.addEventListener('change', () => { render(); announce('View updated.'); });
  get('[data-random]').addEventListener('click', randomize);
  get('[data-reset]').addEventListener('click', () => {
    select.selectedIndex = 0;
    neutral();
    render();
    void load('View reset.');
  });
  void load('');
}

const root = document.querySelector<HTMLElement>('#augmentation');
if (root) mount(root);
