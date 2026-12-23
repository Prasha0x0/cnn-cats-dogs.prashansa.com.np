import { all, announce, find, picture, ready } from './shared';

export function curveViewer(root: HTMLElement) {
  const steps = all(root,'.lab-guide-step');
  const plot = find<HTMLImageElement>(root,'[data-plot]');
  let version = 0;
  function apply(index: number) {
    const step = steps[index];
    const copy = find(step,'p').textContent!;
    plot.width = Number(step.dataset.w);
    plot.height = Number(step.dataset.h);
    plot.src = step.dataset.src!;
    plot.alt = copy;
    root.dataset.region = step.dataset.region;
    steps.forEach((s,i) => {
      find(s,'button').setAttribute('aria-pressed',String(i === index));
      find(s,'p').hidden = i !== index;
    });
  }
  async function select(index: number) {
    const token = ++version;
    try {
      await picture(steps[index].dataset.src!);
      if (token !== version) return;
      apply(index);
      announce(root,`Step ${index+1}. ${plot.alt}`);
    } catch { if (token === version) announce(root,'Could not open this plot panel.'); }
  }
  steps.forEach((s,i) => find(s,'button').addEventListener('click',() => void select(i)));
  find(root,'[data-reset]').addEventListener('click',() => void select(0));
  apply(0);
  ready(root);
}
