import { announce, find, ready } from './shared';

interface Stage { name: string; shape: string; parameters: number; operation: string }

export function shapeWalk(root: HTMLElement) {
  const model = find<HTMLSelectElement>(root,'select');
  const range = find<HTMLInputElement>(root,'[data-step]');
  const back = find<HTMLButtonElement>(root,'[data-back]');
  const next = find<HTMLButtonElement>(root,'[data-next]');
  const sequences = Array.from(model.options,o => JSON.parse(o.dataset.sequence!) as Stage[]);
  const svg = find<SVGSVGElement>(root,'svg');
  const stack = find<SVGGElement>(svg,'[data-stack]');
  const bar = find<HTMLProgressElement>(root,'progress');
  const inputSide = Number(sequences[0][0].shape.split('×')[1]);
  const format = (n: number) => n.toLocaleString('en-GB');

  function render(speak = true) {
    const sequence = sequences[model.selectedIndex];
    const step = range.valueAsNumber;
    const stage = sequence[step];
    range.max = String(sequence.length-1);
    range.setAttribute('aria-valuetext',`${stage.name}, step ${step+1} of ${sequence.length}`);
    const dims = stage.shape.split('×').map(Number);
    const sheets = dims.length === 3 ? dims[0] : parseInt(stage.shape,10);
    const half = dims.length === 3 ? 107*dims[2]/inputSide : 5;
    const depth = dims.length === 3 ? 50*dims[1]/inputSide : 2.5;
    const spread = Math.min(140,(sheets-1)*2.5);
    const shapes = document.createDocumentFragment();
    for (let i=0; i<sheets; i++) {
      const offset = sheets === 1 ? 0 : spread*i/(sheets-1);
      const x = 170 - half - spread/2 + offset;
      const y = 118 + spread/3 - offset*2/3;
      const path = document.createElementNS(svg.namespaceURI!,'path');
      path.setAttribute('d',`M${x} ${y} l${half} ${-depth} ${half} ${depth} ${-half} ${depth} Z`);
      shapes.append(path);
    }
    stack.replaceChildren(shapes);
    root.dataset.model = model.value;
    svg.setAttribute('aria-label',`${stage.name}. ${stage.shape}.`);
    find(root,'[data-name]').textContent = stage.name;
    find(root,'[data-shape]').textContent = stage.shape;
    find(root,'[data-operation]').textContent = stage.operation.replace('normalization','normalisation');
    bar.max = sequence.reduce((sum,s) => sum+s.parameters,0);
    bar.value = sequence.slice(0,step+1).reduce((sum,s) => sum+s.parameters,0);
    find(root,'[data-count]').textContent = `${format(stage.parameters)} in this stage. ${format(bar.value)} of ${format(bar.max)} through this stage.`;
    back.disabled = step === 0;
    next.disabled = step === sequence.length-1;
    if (speak) announce(root,`${model.selectedOptions[0].text}. ${stage.name}. ${stage.shape}. ${format(stage.parameters)} parameters.`);
  }
  model.addEventListener('change',() => { range.value = '0'; render(); });
  range.addEventListener('input',() => render(false));
  range.addEventListener('change',() => render());
  back.addEventListener('click',() => { range.stepDown(); render(); if (back.disabled) next.focus(); });
  next.addEventListener('click',() => { range.stepUp(); render(); if (next.disabled) back.focus(); });
  find(root,'[data-reset]').addEventListener('click',() => { model.selectedIndex = 0; range.value = '0'; render(); });
  render(false);
  ready(root);
}
