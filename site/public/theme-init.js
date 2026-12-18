(() => {
  const key = 'cats-dogs-theme';
  const root = document.documentElement;
  const media = matchMedia('(prefers-color-scheme: dark)');
  const themeColor = document.querySelector('meta[name="theme-color"]');
  let choice = 'system';
  try { choice = localStorage.getItem(key) || 'system'; } catch {}
  function apply(value) {
    choice = ['dark', 'light'].includes(value) ? value : 'system';
    if (choice === 'system') delete root.dataset.theme;
    else root.dataset.theme = choice;
    const dark = choice === 'dark' || (choice === 'system' && media.matches);
    themeColor?.setAttribute('content', dark ? '#151C24' : '#FAFAF6');
  }
  apply(choice);
  media.addEventListener('change', () => apply(choice));
  document.addEventListener('DOMContentLoaded', () => {
    const select = document.getElementById('theme-select');
    if (!(select instanceof HTMLSelectElement)) return;
    select.parentElement.hidden = false;
    select.value = choice;
    select.addEventListener('change', () => {
      apply(select.value);
      try {
        if (choice === 'system') localStorage.removeItem(key);
        else localStorage.setItem(key, choice);
      } catch {}
    });
  });
})();
