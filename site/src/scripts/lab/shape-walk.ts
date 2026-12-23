import { all, announce, find, ready } from './shared';

interface Stage { name:string; shape:string; parameters:number; operation:string }
export function shapeWalk(root:HTMLElement) {
  const model=find<HTMLSelectElement>(root,'select');
  const range=find<HTMLInputElement>(root,'[data-step]');
  const back=find<HTMLButtonElement>(root,'[data-back]');
  const next=find<HTMLButtonElement>(root,'[data-next]');
  const reveal=find<HTMLDetailsElement>(root,'[data-first-match]');
  const sequences=Array.from(model.options,o => JSON.parse(o.dataset.sequence!) as Stage[]);
  const networks=all(root,'[data-network]');
  const bar=find<HTMLProgressElement>(root,'progress');
  const format=(n:number) => n.toLocaleString('en-GB');
  function render(speak=true) {
    const m=model.selectedIndex;
    const sequence=sequences[m];
    range.max=String(sequence.length-1);
    const step=range.valueAsNumber;
    const stage=sequence[step];
    range.setAttribute('aria-valuetext',`${stage.name}, step ${step+1} of ${sequence.length}`);
    networks.forEach((network,i) => { network.hidden=i!==m; });
    all(networks[m],'.network-stop').forEach((node,i) => node.toggleAttribute('data-active',i===step));
    root.dataset.model=model.value;
    find(root,'[data-name]').textContent=stage.name;
    find(root,'[data-shape]').textContent=stage.shape;
    find(root,'[data-operation]').textContent=stage.operation;
    bar.max=sequence.reduce((sum,s) => sum+s.parameters,0);
    bar.value=sequence.slice(0,step+1).reduce((sum,s) => sum+s.parameters,0);
    find(root,'[data-count]').textContent=`${format(stage.parameters)} here. ${format(bar.value)} of ${format(bar.max)} so far.`;
    back.disabled=step===0;
    next.disabled=step===sequence.length-1;
    if (speak) announce(root,`${model.selectedOptions[0].text}. ${stage.name}. ${stage.shape}. ${format(bar.value)} parameters so far.`);
  }
  function compareStages() {
    if (!reveal.open) return;
    model.value='resnet';
    range.value=reveal.dataset.stepIndex!;
    render();
  }
  reveal.addEventListener('toggle',compareStages);
  model.addEventListener('change',() => { range.value='0'; render(); });
  range.addEventListener('input',() => render(false));
  range.addEventListener('change',() => render());
  back.addEventListener('click',() => { range.stepDown(); render(); if (back.disabled) next.focus(); });
  next.addEventListener('click',() => { range.stepUp(); render(); if (next.disabled) back.focus(); });
  find(root,'[data-reset]').addEventListener('click',() => {
    reveal.open=false; model.selectedIndex=0; range.value='0'; render();
  });
  render(false);
  if (reveal.open) compareStages();
  ready(root);
}
