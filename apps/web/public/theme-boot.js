// Runs before the first paint, so a saved theme doesn't flash. It is a file and not an inline
// script so it works under a strict Content-Security-Policy. src/theme/theme.ts writes the value.
(() => {
  const root = document.documentElement;
  let stored = {};
  try {
    stored = JSON.parse(localStorage.getItem('arrhub.theme')) ?? {};
  } catch {
    // Unreadable, so use the defaults.
  }
  const dark =
    stored.mode === 'dark' ||
    (stored.mode !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  root.dataset.theme = dark ? 'dark' : 'light';
  for (const [name, value] of Object.entries(stored.variables ?? {})) {
    root.style.setProperty(name, value);
  }
})();
