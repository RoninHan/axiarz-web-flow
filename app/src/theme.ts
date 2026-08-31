export type AppTheme = 'dark' | 'light';

const STORAGE_KEY = 'taskflow.theme';

export function storedTheme(): AppTheme {
  try { return localStorage.getItem(STORAGE_KEY) === 'light' ? 'light' : 'dark'; } catch { return 'dark'; }
}

export function applyTheme(theme: AppTheme) {
  const root = document.documentElement;
  root.classList.toggle('theme-light', theme === 'light');
  root.classList.toggle('theme-dark', theme === 'dark');
  root.style.colorScheme = theme;
  try { localStorage.setItem(STORAGE_KEY, theme); } catch {}
}

export function initializeTheme() {
  if (/Mac/i.test(navigator.platform || navigator.userAgent)) document.documentElement.classList.add('platform-macos');
  applyTheme(storedTheme());
}
