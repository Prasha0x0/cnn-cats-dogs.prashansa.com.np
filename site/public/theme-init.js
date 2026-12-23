(() => {
  const root = document.documentElement;
  root.classList.add('js');
  let choice;
  let motion;
  try {
    choice = localStorage.getItem('cats-dogs-theme');
    motion = localStorage.getItem('cats-dogs-still');
  } catch { /* Use the system settings. */ }
  if (choice === 'light' || choice === 'dark') root.dataset.theme = choice;
  // The visitor's own choice comes first: 1 pauses, 0 plays. Without a choice, follow the system.
  root.toggleAttribute('data-motion', motion === '0');
  root.toggleAttribute('data-still', motion === '1' ||
    (motion !== '0' && matchMedia('(prefers-reduced-motion: reduce)').matches));
  const dark = root.dataset.theme === 'dark' ||
    (!root.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#141A21' : '#F8F4EA');
})();
