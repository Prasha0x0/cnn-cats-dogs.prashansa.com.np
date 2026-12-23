(() => {
  const root = document.documentElement;
  root.classList.add('js');
  let choice;
  let paused = false;
  try {
    choice = localStorage.getItem('cats-dogs-theme');
    paused = localStorage.getItem('cats-dogs-still') === '1';
  } catch { /* Use the system settings. */ }
  if (choice === 'light' || choice === 'dark') root.dataset.theme = choice;
  root.toggleAttribute('data-paused', paused);
  root.toggleAttribute('data-still', paused || matchMedia('(prefers-reduced-motion: reduce)').matches);
  const dark = root.dataset.theme === 'dark' ||
    (!root.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#141A21' : '#F8F4EA');
})();
