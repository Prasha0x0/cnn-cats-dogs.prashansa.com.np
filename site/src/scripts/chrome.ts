const root = document.documentElement;
const themeButton = document.querySelector<HTMLButtonElement>('#theme-toggle');
const motionButton = document.querySelector<HTMLButtonElement>('#still-toggle');
const menu = document.querySelector<HTMLDetailsElement>('.mobile-menu');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const darkScheme = matchMedia('(prefers-color-scheme: dark)');
const themeKey = 'cats-dogs-theme';
const motionKey = 'cats-dogs-still';
let paused = root.hasAttribute('data-paused');

function store(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* Keep the choice for this page. */ }
}

function nextTheme() {
  if (root.dataset.theme === 'light') return 'dark';
  if (root.dataset.theme === 'dark') return 'system';
  return 'light';
}

function showTheme() {
  const current = root.dataset.theme ?? 'system';
  const label = `Theme: ${current}. Switch to ${nextTheme()} theme`;
  if (themeButton) {
    themeButton.hidden = false;
    themeButton.setAttribute('aria-label', label);
    themeButton.title = label;
  }
  const dark = current === 'dark' || (current === 'system' && darkScheme.matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#141A21' : '#F8F4EA');
}

function showMotion() {
  const still = paused || reduced.matches;
  root.toggleAttribute('data-still', still);
  root.toggleAttribute('data-paused', paused);
  if (motionButton) {
    motionButton.hidden = false;
    motionButton.disabled = reduced.matches;
    motionButton.setAttribute('aria-pressed', String(still));
    motionButton.title = reduced.matches ? 'Motion paused by system preference' : still ? 'Resume motion' : 'Pause motion';
    motionButton.setAttribute('aria-label', reduced.matches ? motionButton.title : 'Pause motion');
  }
  document.dispatchEvent(new CustomEvent('site:still', {detail: {still}}));
}

themeButton?.addEventListener('click', () => {
  const choice = nextTheme();
  if (choice === 'system') delete root.dataset.theme;
  else root.dataset.theme = choice;
  store(themeKey, choice === 'system' ? null : choice);
  showTheme();
});

motionButton?.addEventListener('click', () => {
  paused = !paused;
  store(motionKey, paused ? '1' : null);
  showMotion();
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menu?.open) {
    menu.open = false;
    menu.querySelector('summary')?.focus();
  }
});
document.addEventListener('click', event => {
  if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
});
matchMedia('(min-width: 860px)').addEventListener('change', () => {
  if (menu) menu.open = false;
});
darkScheme.addEventListener('change', showTheme);
reduced.addEventListener('change', showMotion);
showTheme();
showMotion();

const notes = document.querySelectorAll<HTMLDetailsElement>('details[data-reading-note]');
if (notes.length) {
  const margin = matchMedia('(min-width: 760px)');
  const syncNotes = () => {
    for (const note of notes) note.open = margin.matches;
  };
  syncNotes();
  margin.addEventListener('change', syncNotes);
  let previouslyOpen: boolean[] = [];
  window.addEventListener('beforeprint', () => {
    previouslyOpen = Array.from(notes, note => note.open);
    notes.forEach(note => { note.open = true; });
  });
  window.addEventListener('afterprint', () => {
    notes.forEach((note, index) => { note.open = previouslyOpen[index] ?? margin.matches; });
  });
}

if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      entry.target.toggleAttribute('data-in-view', entry.isIntersecting);
    }
  });
  document.querySelectorAll('.pixel-frieze').forEach(band => observer.observe(band));
}
export {};
