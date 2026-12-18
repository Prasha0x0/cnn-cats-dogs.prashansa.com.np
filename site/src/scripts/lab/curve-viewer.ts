export {};

function mount(root: HTMLElement) {
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-panel]'));
  const img = root.querySelector('img')!;
  const summary = root.querySelector<HTMLElement>('[data-summary]:not(button)')!;
  const status = root.querySelector<HTMLElement>('[role=status]')!;
  let version = 0;
  async function show(button: HTMLButtonElement) {
    const token = ++version;
    const panel = new Image();
    panel.src = button.dataset.src!;
    try {
      await panel.decode();
      if (token !== version) return;
      img.width = Number(button.dataset.width);
      img.height = Number(button.dataset.height);
      img.src = panel.src;
      img.alt = button.dataset.summary!;
      summary.textContent = img.alt;
      buttons.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
      status.textContent = `${button.dataset.panel} panel. ${img.alt}`;
    } catch {
      if (token === version) status.textContent = 'This chart panel could not be opened.';
    }
  }
  buttons.forEach(button => button.addEventListener('click', () => void show(button)));
  root.querySelector('[data-reset]')!.addEventListener('click', () => void show(buttons[0]));
  root.querySelector<HTMLElement>('[data-work]')!.hidden = false;
}

const root = document.querySelector<HTMLElement>('#curves');
if (root) mount(root);
