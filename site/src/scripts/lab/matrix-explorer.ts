export {};

function mount(root: HTMLElement) {
  const get = <T extends HTMLElement>(s: string) => root.querySelector<T>(s)!;
  const select = get<HTMLSelectElement>('select');
  const cells = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-row]'));
  const ratios = Array.from(root.querySelectorAll<HTMLTableCellElement>('.lab-ratios td'));
  const classes = ['Cat', 'Dog'];
  const plurals = ['cats', 'dogs'];
  const matrices: number[][][] = Array.from(select.options, option => JSON.parse(option.dataset.counts!));
  let selected = 0;
  const fraction = (a: number, b: number) => `${a}/${b} (${(100 * a / b).toFixed(1)}%)`;

  function render(announce = true) {
    const index = select.selectedIndex;
    const counts = matrices[index];
    const name = select.selectedOptions[0].text;
    root.dataset.model = index === 0 ? 'scratch' : 'resnet';
    get('.lab-counts caption').textContent = `${name} on the test set`;
    cells.forEach((button, i) => {
      const row = Number(button.dataset.row);
      const col = Number(button.dataset.col);
      const count = counts[row][col];
      button.textContent = String(count);
      button.setAttribute('aria-label', `Actual ${classes[row]}, predicted ${classes[col]}, ${count} photos`);
      button.setAttribute('aria-pressed', String(i === selected));
      button.dataset.level = String(Math.min(4, Math.floor(5 * count / 307)));
    });
    for (let i = 0; i < 2; i++) {
      const correct = counts[i][i];
      ratios[2 * i].textContent = fraction(correct, counts[0][i] + counts[1][i]);
      ratios[2 * i + 1].textContent = fraction(correct, counts[i][0] + counts[i][1]);
    }
    const row = Math.floor(selected / 2);
    const col = selected % 2;
    const total = counts[row][0] + counts[row][1];
    const subject = index === 0 ? 'The scratch CNN' : 'ResNet18';
    const sentence = `${subject} called ${counts[row][col]} of the ${total} ${plurals[row]} ${plurals[col]}.`;
    get('[data-reading]').textContent = sentence;
    if (announce) get('[role=status]').textContent = sentence;
  }
  cells.forEach((button, index) => button.addEventListener('click', () => { selected = index; render(); }));
  select.addEventListener('change', () => render());
  get('[data-reset]').addEventListener('click', () => {
    select.selectedIndex = 0;
    selected = 0;
    render();
  });
  render(false);
  get('[data-work]').hidden = false;
  get('[data-static]').hidden = true;
}

const root = document.querySelector<HTMLElement>('#matrix');
if (root) mount(root);
