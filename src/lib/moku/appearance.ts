export type Appearance = "light" | "obsidian" | "system";

export const appearanceKey = "moku:appearance";

export const appearanceScript = `(() => {
  const root = document.documentElement;
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const read = () => {
    try { return localStorage.getItem('${appearanceKey}'); } catch { return null; }
  };
  const apply = () => {
    const choice = root.dataset.appearance || read();
    root.dataset.appearance = choice === 'light' || choice === 'obsidian' ? choice : 'system';
    root.dataset.theme = root.dataset.appearance === 'obsidian' || (root.dataset.appearance === 'system' && dark.matches) ? 'obsidian' : 'light';
  };
  window.addEventListener('${appearanceKey}', apply);
  window.addEventListener('storage', (event) => {
    if (event.key === '${appearanceKey}' || event.key === null) {
      delete root.dataset.appearance;
      apply();
    }
  });
  dark.addEventListener('change', apply);
  apply();
})();`;
