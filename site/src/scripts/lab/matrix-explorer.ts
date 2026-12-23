import { all, announce, find, ready } from './shared';

type Selection = {kind:'all'} | {kind:'cell';cell:number} | {kind:'recall'|'precision';label:number};
export function matrix(root: HTMLElement) {
  const model = find<HTMLSelectElement>(root,'[data-model]');
  const group = find<HTMLSelectElement>(root,'[data-group]');
  const cells = all<HTMLButtonElement>(root,'[data-cell]');
  const metrics = all<HTMLButtonElement>(root,'[data-metric]');
  const field = find(root,'[data-dots]');
  const labels = all(field,'b');
  const names = ['Cat','Dog'];
  const matrices = Array.from(model.options,o => JSON.parse(o.dataset.counts!) as number[][]);
  const total = matrices[0].flat().reduce((a,b) => a+b,0);
  const fragment = document.createDocumentFragment();
  const marks = Array.from({length:total},() => {
    const mark = document.createElement('i');
    fragment.append(mark);
    return mark;
  });
  field.append(fragment);
  let selected: Selection = {kind:'all'};
  let previousWidth = -1;

  function render(speak=true) {
    const counts = matrices[model.selectedIndex];
    const buckets: HTMLElement[][] = [[],[]];
    const mode = group.selectedIndex;
    const headings = mode===2?['Correct','Wrong']:names.map(n => `${mode===0?'Actual':'Predicted'} ${n}`);
    const choice = selected;
    let description = `${total} answers.`;
    let index = 0;
    for (let row=0; row<2; row++) {
      for (let col=0; col<2; col++) {
        const key = 2*row+col;
        const n = counts[row][col];
        const active = choice.kind==='cell' && key===choice.cell;
        cells[key].textContent = String(n);
        cells[key].setAttribute('aria-label',`Actual ${names[row]}, predicted ${names[col]}, ${n}.`);
        cells[key].setAttribute('aria-pressed',String(active));
        if (active) description = `${n} dots. Actual ${names[row]}, predicted ${names[col]}.`;
        const hidden = (choice.kind==='cell' && !active) || (choice.kind==='recall' && row!==choice.label) || (choice.kind==='precision' && col!==choice.label);
        const bucket = mode===0?row:mode===1?col:Number(row!==col);
        for (let j=0; j<n; j++) {
          const mark = marks[index++];
          mark.hidden = hidden;
          mark.classList.toggle('wrong',row!==col);
          if (!hidden) buckets[bucket].push(mark);
        }
      }
    }
    metrics.forEach(button => {
      const label = Number(button.dataset.class);
      const recall = button.dataset.metric==='recall';
      const denominator = recall?counts[label][0]+counts[label][1]:counts[0][label]+counts[1][label];
      const hits = counts[label][label];
      const percent = `${(100*hits/denominator).toFixed(1)}%`;
      button.textContent = percent;
      button.setAttribute('aria-label',`${names[label]} ${button.dataset.metric}, ${percent}`);
      const active = 'label' in choice && choice.kind===button.dataset.metric && choice.label===label;
      button.setAttribute('aria-pressed',String(active));
      if (active) description = `${hits} correct among ${denominator} ${recall?'actual':'predicted'} ${names[label]} answers. ${hits}/${denominator} = ${percent}.`;
    });
    const width = field.clientWidth;
    previousWidth = width;
    const cols = Math.max(1,Math.floor((width+3)/14));
    let top = 0;
    const summary: string[] = [];
    buckets.forEach((dots,i) => {
      const text = `${headings[i]} · ${dots.length}`;
      labels[i].textContent = text;
      labels[i].style.top = `${top}px`;
      summary.push(text);
      top += 32;
      dots.forEach((mark,j) => {
        mark.style.transform = `translate(${14*(j%cols)}px,${top+14*Math.floor(j/cols)}px)`;
      });
      top += Math.ceil(dots.length/cols)*14+14;
    });
    field.style.height = `${top}px`;
    field.setAttribute('aria-label',`${model.selectedOptions[0].text}. ${summary.join('. ')}.`);
    find(root,'[data-reading]').textContent = description;
    if (speak) announce(root,`${summary.join('. ')}. ${description}`);
  }
  cells.forEach((b,cell) => b.addEventListener('click',() => { selected={kind:'cell',cell}; render(); }));
  metrics.forEach(b => b.addEventListener('click',() => {
    const kind = b.dataset.metric==='recall'?'recall':'precision';
    selected={kind,label:Number(b.dataset.class)};
    group.selectedIndex=kind==='recall'?0:1;
    render();
  }));
  model.addEventListener('change',() => render());
  group.addEventListener('change',() => render());
  find(root,'[data-all]').addEventListener('click',() => { selected={kind:'all'}; render(); });
  find(root,'[data-reset]').addEventListener('click',() => {
    model.selectedIndex=group.selectedIndex=0;
    selected={kind:'all'};
    render();
  });
  ready(root);
  render(false);
  new ResizeObserver(() => {
    if (field.clientWidth!==previousWidth) render(false);
  }).observe(field);
}
