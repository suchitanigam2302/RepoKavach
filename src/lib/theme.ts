import type { Account } from '@/context/AuthContext';

type Theme = Account['preferences']['theme'];

const KEY = 'repokavach-theme';
const systemLight = window.matchMedia('(prefers-color-scheme: light)');
let current: Theme = 'dark';

const paint = () => {
  document.documentElement.dataset.theme = current === 'light' || (current === 'system' && systemLight.matches) ? 'light' : 'dark';
};

/** Shows a theme, and remembers it so the next page load starts with it. */
export function applyTheme(theme: Theme) {
  current = theme;
  try { localStorage.setItem(KEY, theme); } catch { /* storage is blocked: the account setting still applies after sign-in */ }
  paint();
}

/** Called once, before the first render. The account setting takes over after sign-in. */
export function startTheme() {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'light' || saved === 'system') current = saved;
  } catch { /* storage is blocked: start dark */ }
  systemLight.addEventListener('change', paint);
  paint();
}
