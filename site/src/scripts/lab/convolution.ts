import { applyFilter } from '../../data/filter';

const side = 96;
const identity = [0, 0, 0, 0, 1, 0, 0, 0, 0];
const presets: Record<string, number[]> = {
  edge: [-1, -1, -1, -1, 8, -1, -1, -1, -1],
  blur: Array(9).fill(1 / 9),
  sharpen: [0, -1, 0, -1, 5, -1, 0, -1, 0],
};

async function mount(root: HTMLElement) {
  const get = <T extends Element>(s: string) => root.querySelector<T>(s)!;
  const status = get<HTMLElement>('[role=status]');
  const work = get<HTMLElement>('[data-work]');
  const sample = get<HTMLSelectElement>('[data-sample]');
  const preset = get<HTMLSelectElement>('[data-preset]');
  const file = get<HTMLInputElement>('[data-file]');
  const editor = get<HTMLFieldSetElement>('[data-editor]');
  const inputs = Array.from(editor.querySelectorAll('input'));
  const contexts = Array.from(root.querySelectorAll('canvas'), c => c.getContext('2d'));
  const [original, grayCanvas, result] = contexts;
  if (!original || !grayCanvas || !result) return;
  const buffer = document.createElement('canvas');
  buffer.width = buffer.height = side;
  const source = buffer.getContext('2d', { willReadFrequently: true });
  if (!source) return;
  let gray = new Float64Array(side * side);
  let custom = [...identity];
  let version = 0;
  let objectUrl = '';
  let committed = sample.value;
  let sourceName = sample.selectedOptions[0].text;

  function revoke() {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = '';
  }

  function paint(ctx: CanvasRenderingContext2D, values: ArrayLike<number>) {
    const pixels = ctx.createImageData(side, side);
    for (let i = 0; i < values.length; i++) {
      pixels.data.fill(values[i], i * 4, i * 4 + 3);
      pixels.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
    return pixels.data;
  }

  function grid(values: string[]) {
    return [0, 3, 6].map(i => values.slice(i, i + 3).join('  ')).join('\n');
  }

  function render() {
    const kind = preset.value;
    const weights = presets[kind] ?? custom;
    const absolute = kind === 'edge';
    const filtered = applyFilter(gray, side, side, weights, absolute ? 'absolute' : 'signed');
    const displayed = paint(result!, filtered);
    const center = 48 * side + 48;
    const patch = weights.map((_, i) => gray[center + (Math.floor(i / 3) - 1) * side + i % 3 - 1]);
    const raw = patch.reduce((sum, p, i) => sum + p * weights[i], 0);
    editor.hidden = kind !== 'custom';
    get('[data-mapping]').textContent = absolute
      ? 'Output shows the absolute response, limited to 255 and rounded to a gray pixel.'
      : 'Output clips the signed response to 0 through 255 and rounds it to a gray pixel.';
    get('[data-patch]').textContent = grid(patch.map(v => v.toFixed(2)));
    get('[data-weights]').textContent = grid(weights.map(v => kind === 'blur' ? '1/9' : String(v)));
    get('[data-math]').textContent = `Patch values rounded to two decimals. Raw weighted sum ${raw.toFixed(3)}. Displayed gray value ${displayed[center * 4]}.`;
  }

  async function load(choice: string, photo?: File) {
    const token = ++version;
    revoke();
    try {
      if (photo && !['image/jpeg', 'image/png', 'image/webp'].includes(photo.type)) {
        throw new Error('Choose a JPEG, PNG or WebP photo.');
      }
      const img = new Image();
      const url = photo ? URL.createObjectURL(photo) : choice;
      if (photo) objectUrl = url;
      img.src = url;
      await img.decode();
      if (token !== version) return;
      const extent = Math.min(img.naturalWidth, img.naturalHeight);
      source!.clearRect(0, 0, side, side);
      source!.fillStyle = '#000';
      source!.fillRect(0, 0, side, side);
      source!.drawImage(img, (img.naturalWidth - extent) / 2, (img.naturalHeight - extent) / 2, extent, extent, 0, 0, side, side);
      const pixels = source!.getImageData(0, 0, side, side);
      gray = Float64Array.from({ length: side * side }, (_, i) =>
        0.2126 * pixels.data[i * 4] + 0.7152 * pixels.data[i * 4 + 1] + 0.0722 * pixels.data[i * 4 + 2]);
      original!.putImageData(pixels, 0, 0);
      paint(grayCanvas!, gray);
      render();
      committed = choice;
      sample.value = choice;
      sourceName = sample.selectedOptions[0].text;
      work.hidden = false;
      get<HTMLElement>('[data-static]').hidden = true;
      status.textContent = `${sourceName}. ${preset.selectedOptions[0].text} filter applied.`;
    } catch (error) {
      if (token !== version) return;
      sample.value = committed;
      const message = error instanceof Error && error.message.startsWith('Choose a JPEG')
        ? error.message : 'This image could not be opened.';
      status.textContent = `${message} The previous photo stays in view.`;
    } finally {
      if (token === version) {
        revoke();
        file.value = '';
      }
    }
  }

  sample.addEventListener('change', () => void load(sample.value));
  file.addEventListener('change', () => {
    const photo = file.files?.[0];
    if (photo) void load('local', photo);
  });
  preset.addEventListener('change', () => {
    render();
    status.textContent = `${preset.selectedOptions[0].text} filter applied to ${sourceName}.`;
  });
  get('[data-apply]').addEventListener('click', () => {
    const invalid = inputs.find(input => !input.validity.valid || !Number.isFinite(input.valueAsNumber));
    if (invalid) {
      invalid.reportValidity();
      status.textContent = 'Enter a finite number for each weight.';
      return;
    }
    const weights = inputs.map(input => input.valueAsNumber);
    if (!Number.isFinite(weights.reduce((sum, w) => sum + 255 * Math.abs(w), 0))) {
      status.textContent = 'These weights exceed the numeric range. Use smaller weights.';
      return;
    }
    custom = weights;
    render();
    status.textContent = 'Applied the nine custom weights.';
  });
  get('[data-reset]').addEventListener('click', () => {
    custom = [...identity];
    inputs.forEach((input, i) => { input.value = String(custom[i]); });
    preset.value = 'edge';
    render();
    void load(sample.options[0].value);
  });
  await load(sample.value);
}

const root = document.querySelector<HTMLElement>('#convolution');
if (root) void mount(root);
