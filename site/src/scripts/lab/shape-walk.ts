export {};

interface Stage {
  name: string;
  shape: string;
  operation: string;
  parameters: number;
}

function mount(root: HTMLElement) {
  const get = <T extends HTMLElement>(s: string) => root.querySelector<T>(s)!;
  const model = get<HTMLSelectElement>('select');
  const previous = get<HTMLButtonElement>('[data-prev]');
  const next = get<HTMLButtonElement>('[data-next]');
  const track = Array.from(root.querySelectorAll('.lab-stage-track span'));
  const input: Stage = { name: 'RGB input', shape: '3 × 96 × 96', operation: 'Supply the three normalized color channels.', parameters: 0 };
  const sequences = Array.from(model.options, option => [input, ...JSON.parse(option.dataset.stages!) as Stage[]]);
  let step = 0;

  function render(announce = true) {
    const sequence = sequences[model.selectedIndex];
    const stage = sequence[step];
    const total = sequence.reduce((sum, s) => sum + s.parameters, 0);
    const position = `Stage ${step} of ${sequence.length - 1}`;
    root.dataset.model = model.value;
    previous.disabled = step === 0;
    next.disabled = step === sequence.length - 1;
    const phase = step === 0 ? 0 : next.disabled ? 2 : 1;
    track.forEach((node, i) => node.classList.toggle('is-current', i === phase));
    get('[data-index]').textContent = `${model.selectedOptions[0].text} · ${position}`;
    get('[data-stage]').textContent = stage.name;
    get('[data-shape]').textContent = stage.shape;
    get('[data-op]').textContent = stage.operation;
    const counts = `${stage.parameters.toLocaleString('en-US')} parameters in this stage. ${total.toLocaleString('en-US')} in the model.`;
    get('[data-params]').textContent = counts;
    if (announce) get('[role=status]').textContent = `${model.selectedOptions[0].text}. ${position}. ${stage.name}. ${stage.shape}. ${stage.operation} ${counts}`;
  }
  model.addEventListener('change', () => { step = 0; render(); });
  previous.addEventListener('click', () => {
    if (step > 0) step--;
    render();
    if (previous.disabled) next.focus();
  });
  next.addEventListener('click', () => {
    if (step < sequences[model.selectedIndex].length - 1) step++;
    render();
    if (next.disabled) previous.focus();
  });
  get('[data-reset]').addEventListener('click', () => {
    model.selectedIndex = 0;
    step = 0;
    render();
  });
  render(false);
  get('[data-work]').hidden = false;
}

const root = document.querySelector<HTMLElement>('#shape-walk');
if (root) mount(root);
