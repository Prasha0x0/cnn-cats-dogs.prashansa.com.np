export {};

function mount(root: HTMLElement) {
  const get = <T extends Element>(s: string) => root.querySelector<T>(s)!;
  const cases = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-input]'));
  const [original, overlay] = Array.from(root.querySelectorAll('svg image'));
  const range = get<HTMLInputElement>('input[type=range]');
  const line = get<SVGLineElement>('line');
  const rect = get<SVGRectElement>('clipPath rect');
  const caption = get<HTMLElement>('[data-caption-text]');
  const status = get<HTMLElement>('[role=status]');
  let selected = 0;
  let version = 0;

  function reveal() {
    rect.setAttribute('width', range.value);
    line.setAttribute('x1', range.value);
    line.setAttribute('x2', range.value);
    line.setAttribute('visibility', ['0', '100'].includes(range.value) ? 'hidden' : 'visible');
    get('[data-value]').textContent = `${range.value}%`;
    range.setAttribute('aria-valuetext', `${range.value}% overlay`);
    get('svg title').textContent = `Column ${selected + 1}. Saved overlay visible across ${range.value}% of the crop.`;
  }
  function announce() {
    status.textContent = `${caption.textContent} Overlay width ${range.value}%.`;
  }
  async function choose(index: number, reset = false) {
    const token = ++version;
    const button = cases[index];
    const inputUrl = button.dataset.input!;
    const overlayUrl = button.dataset.overlay!;
    try {
      const decoded = await Promise.all([inputUrl, overlayUrl].map(async src => {
        const img = new Image();
        img.src = src;
        await img.decode();
        return img;
      }));
      if (token !== version) return;
      if (decoded.some(img => img.width !== img.height || img.width !== decoded[0].width)) {
        throw new Error('Crop size mismatch');
      }
      original.setAttribute('href', inputUrl);
      overlay.setAttribute('href', overlayUrl);
      selected = index;
      cases.forEach((item, i) => item.setAttribute('aria-pressed', String(i === index)));
      caption.textContent = button.dataset.caption!;
      if (reset) range.value = '50';
      reveal();
      announce();
    } catch {
      if (token === version) status.textContent = 'This pair could not be displayed. The previous pair stays in view.';
    }
  }
  cases.forEach((button, i) => button.addEventListener('click', () => void choose(i)));
  range.addEventListener('input', reveal);
  range.addEventListener('change', announce);
  function endpoint(value: string) {
    range.value = value;
    reveal();
    announce();
  }
  get('[data-original]').addEventListener('click', () => endpoint('0'));
  get('[data-full]').addEventListener('click', () => endpoint('100'));
  get('[data-reset]').addEventListener('click', () => void choose(0, true));
  reveal();
  get<HTMLElement>('[data-work]').hidden = false;
  get<HTMLElement>('[data-cases]').hidden = false;
}

const root = document.querySelector<HTMLElement>('#grad-cam');
if (root) mount(root);
