import { all, announce, find, ready } from './shared';

type Selection = { kind:'all' } | { kind:'cell'; cell:number } | { kind:'recall'|'precision'; label:number };
export function matrix(root: HTMLElement) {
  const model = find<HTMLSelectElement>(root,'[data-model]');
  const group = find<HTMLSelectElement>(root,'[data-group]');
  const cells = all<HTMLButtonElement>(root,'[data-cell]');
  const metrics = all<HTMLButtonElement>(root,'[data-metric]');
  const canvas = find<HTMLCanvasElement>(root,'[data-dots]');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const names = ['Cat','Dog'];
  const matrices = Array.from(model.options,o => JSON.parse(o.dataset.counts!) as number[][]);
  let selected: Selection = {kind:'all'};

  function render(speak = true) {
    const counts = matrices[model.selectedIndex];
    const buckets: boolean[][] = [[],[]];
    const mode = group.selectedIndex;
    const headings = mode === 2 ? ['Correct','Wrong'] : names.map(n => `${mode === 0 ? 'Actual' : 'Predicted'} ${n}`);
    const choice = selected;
    let description = 'All test answers are visible.';
    for (let row=0; row<2; row++) {
      for (let col=0; col<2; col++) {
        const key = 2*row+col;
        const n = counts[row][col];
        const active = choice.kind === 'cell' && key === choice.cell;
        cells[key].textContent = String(n);
        cells[key].setAttribute('aria-label',`Actual ${names[row]}, predicted ${names[col]}, ${n}.`);
        cells[key].setAttribute('aria-pressed',String(active));
        if (active) description = `${n} dots. Actual ${names[row]}, predicted ${names[col]}.`;
        if (choice.kind === 'cell' && !active) continue;
        if (choice.kind === 'recall' && row !== choice.label) continue;
        if (choice.kind === 'precision' && col !== choice.label) continue;
        const correct = row === col;
        const bucket = mode === 0 ? row : mode === 1 ? col : Number(!correct);
        for (let i=0; i<n; i++) buckets[bucket].push(correct);
      }
    }
    for (const button of metrics) {
      const label = Number(button.dataset.class);
      const recall = button.dataset.metric === 'recall';
      const denominator = recall ? counts[label][0]+counts[label][1] : counts[0][label]+counts[1][label];
      const hits = counts[label][label];
      const fraction = `${(100*hits/denominator).toFixed(1)}%`;
      const active = choice.kind === button.dataset.metric && 'label' in choice && choice.label === label;
      button.textContent = fraction;
      button.setAttribute('aria-label',`${names[label]} ${button.dataset.metric}, ${fraction}`);
      button.setAttribute('aria-pressed',String(active));
      if (active) description = `${names[label]} ${button.dataset.metric}. Of ${denominator} answers ${recall ? 'with folder label' : 'predicted as'} ${names[label]}, ${hits} are correct. ${hits}/${denominator} = ${fraction}.`;
    }

    ctx!.clearRect(0,0,canvas.width,canvas.height);
    buckets.forEach((dots,bucket) => {
      const y0 = 28+bucket*249;
      ctx!.fillStyle = '#fbf4e4';
      ctx!.font = '600 21px system-ui, sans-serif';
      ctx!.fillText(`${headings[bucket]} · ${dots.length}`,18,y0);
      ctx!.strokeStyle = '#566472';
      ctx!.beginPath();
      ctx!.moveTo(18,y0+12);
      ctx!.lineTo(702,y0+12);
      ctx!.stroke();
      dots.forEach((correct,i) => {
        const x = 24+(i%46)*15;
        const y = y0+28+Math.floor(i/46)*15;
        ctx!.beginPath();
        ctx!.fillStyle = correct ? '#9ed8b2' : '#ffb3a5';
        if (correct) ctx!.arc(x,y,4.6,0,2*Math.PI);
        else {
          ctx!.moveTo(x,y-6);
          ctx!.lineTo(x+6,y);
          ctx!.lineTo(x,y+6);
          ctx!.lineTo(x-6,y);
          ctx!.closePath();
        }
        ctx!.fill();
      });
    });
    const summary = `${model.selectedOptions[0].text}. ${headings[0]} ${buckets[0].length}. ${headings[1]} ${buckets[1].length}.`;
    canvas.setAttribute('aria-label',summary);
    find(root,'[data-reading]').textContent = `${summary} ${description}`;
    if (speak) announce(root,`${summary} ${description}`);
  }
  cells.forEach((button,cell) => button.addEventListener('click',() => { selected = {kind:'cell',cell}; render(); }));
  metrics.forEach(button => button.addEventListener('click',() => {
    const kind = button.dataset.metric === 'recall' ? 'recall' : 'precision';
    selected = {kind,label:Number(button.dataset.class)};
    group.selectedIndex = kind === 'recall' ? 0 : 1;
    render();
  }));
  model.addEventListener('change',() => render());
  group.addEventListener('change',() => render());
  find(root,'[data-all]').addEventListener('click',() => { selected = {kind:'all'}; render(); });
  find(root,'[data-reset]').addEventListener('click',() => {
    model.selectedIndex = group.selectedIndex = 0;
    selected = {kind:'all'};
    render();
  });
  render(false);
  ready(root);
}
