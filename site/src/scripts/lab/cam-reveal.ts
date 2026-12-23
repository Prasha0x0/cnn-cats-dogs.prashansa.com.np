import { all, announce, find, picture, ready } from './shared';

export function camReveal(root: HTMLElement) {
  const frames = all<HTMLButtonElement>(root,'[data-frame]');
  const original = find<HTMLImageElement>(root,'[data-before]');
  const overlay = find<HTMLImageElement>(root,'[data-after]');
  const layer = find(root,'[data-layer]');
  const divider = find(root,'.lab-divider');
  const range = find<HTMLInputElement>(root,'.lab-wipe');
  const box = find(root,'.lab-compare');
  const reveal = find<HTMLButtonElement>(root,'[data-reveal]');
  const caption = find(root,'[data-caption]');
  let version = 0;
  let index = 0;
  let open = false;

  function width() {
    box.style.setProperty('--cut',`${range.value}%`);
    range.setAttribute('aria-valuetext',`${range.value}% saved overlay`);
  }
  function display() {
    const frame = frames[index];
    frames.forEach((f,i) => f.setAttribute('aria-pressed',String(i === index)));
    find(root,'[data-answer]').textContent = frame.dataset.answer!;
    layer.hidden = divider.hidden = range.hidden = find(root,'[data-help]').hidden = !open;
    reveal.textContent = open ? 'Hide map' : 'Reveal map';
    reveal.setAttribute('aria-expanded',String(open));
    caption.textContent = open ? frame.dataset.observation! : `Column ${index+1}. Where would you look?`;
    width();
  }
  async function choose(i: number) {
    const token = ++version;
    const src = find<HTMLImageElement>(frames[i],'img').src;
    try {
      await picture(src);
      if (token !== version) return;
      index = i;
      original.src = src;
      original.alt = `${frames[i].dataset.actual} in column ${i+1} of the saved gallery.`;
      open = false;
      range.value = '50';
      display();
      announce(root,`Column ${i+1}. ${frames[i].dataset.answer} Where would you look?`);
    } catch { if (token === version) announce(root,'Could not open this crop.'); }
  }
  frames.forEach((frame,i) => frame.addEventListener('click',() => void choose(i)));
  reveal.addEventListener('click',async () => {
    const token = ++version;
    if (!open) {
      const src = frames[index].dataset.overlay!;
      try { await picture(src); }
      catch { if (token === version) announce(root,'Could not open the saved map.'); return; }
      if (token !== version) return;
      overlay.src = src;
    }
    open = !open;
    display();
    announce(root,caption.textContent!);
    if (open) range.focus();
  });
  range.addEventListener('input',width);
  find(root,'[data-reset]').addEventListener('click',() => void choose(0));
  display();
  ready(root);
}
