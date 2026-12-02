// Loaded synchronously in <head> so the page never flashes the wrong theme.
(() => {
  let t = null;
  try { t = localStorage.getItem('omnibots-theme'); } catch {}
  if (!t) t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = t;
})();

window.omnibotsTheme = {
  toggle() {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('omnibots-theme', next); } catch {}
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = next === 'dark' ? '#0b0b0c' : '#f6f6f4';
  },
};
