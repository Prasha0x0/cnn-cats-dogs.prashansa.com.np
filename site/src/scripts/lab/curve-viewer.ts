import { all, announce, find, ready } from './shared';

export function curveViewer(root:HTMLElement) {
  const steps=all(root,'[data-guide-step]');
  const panels=all(root,'[data-panel-index]');
  const container=find(root,'.curve-panels');
  const back=find<HTMLButtonElement>(root,'[data-guide-back]');
  const next=find<HTMLButtonElement>(root,'[data-guide-next]');
  let current=0;

  function show(index:number,speak=true) {
    current=index;
    const region=steps[index].dataset.region!;
    const paired=region==='pair';
    root.dataset.region=region;
    container.classList.toggle('curve-pair',paired);
    panels.forEach((panel,i) => {
      panel.hidden=!paired && i!==(region==='short'?1:0);
      find(panel,'.epoch-line').hidden=!paired;
      find(panel,'.lab-highlight').hidden=paired || panel.hidden;
      find(panel,'[data-panel-caption]').textContent=paired
        ? `Solid blue · ${i===0?'Validation loss rose':'Validation accuracy fell'}`
        : i===0?'Loss':'Accuracy';
    });
    steps.forEach((step,i) => {
      find(step,'button').setAttribute('aria-pressed',String(i===index));
      find(step,'p').hidden=i!==index;
    });
    back.disabled=index===0;
    next.disabled=index===steps.length-1;
    if (speak) announce(root,`Step ${index+1}. ${find(steps[index],'p').textContent}`);
  }
  steps.forEach((step,i) => find(step,'button').addEventListener('click',() => show(i)));
  back.addEventListener('click',() => { show(current-1); if (back.disabled) next.focus(); });
  next.addEventListener('click',() => { show(current+1); if (next.disabled) back.focus(); });
  find(root,'[data-reset]').addEventListener('click',() => show(0));
  show(0,false);
  ready(root);
}
