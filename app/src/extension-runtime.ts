import { getTaskflow, tfCall } from './bridge';

export type RuntimeCatalog = Awaited<ReturnType<NonNullable<ReturnType<typeof getTaskflow>>['getExtensionRuntimeCatalog']>>;
let catalog: RuntimeCatalog = { themes: [], languages: [], snippets: [] };

export async function refreshExtensionRuntime() {
  const tf = getTaskflow();
  if (!tf) return catalog;
  catalog = await tfCall(() => tf.getExtensionRuntimeCatalog());
  window.dispatchEvent(new CustomEvent('taskflow:extensions-refreshed', { detail: catalog }));
  return catalog;
}

export function extensionCatalog() { return catalog; }

export function extensionLanguage(path: string) {
  const lower = path.toLowerCase();
  return catalog.languages.find((language) => language.extensions.some((extension) => lower.endsWith(extension.toLowerCase())))?.id || '';
}

export function expandExtensionSnippet(path: string, source: string, cursor: number) {
  const language = extensionLanguage(path);
  const prefixText = source.slice(0, cursor).match(/[\w.:@-]+$/)?.[0] || '';
  if (!prefixText) return null;
  for (const contribution of catalog.snippets) {
    if (contribution.language && language && contribution.language !== language) continue;
    try {
      const parsed = JSON.parse(contribution.content) as Record<string, { prefix?: string | string[]; body?: string | string[] }>;
      for (const snippet of Object.values(parsed)) {
        const prefixes = Array.isArray(snippet.prefix) ? snippet.prefix : [snippet.prefix];
        if (!prefixes.includes(prefixText)) continue;
        const raw = Array.isArray(snippet.body) ? snippet.body.join('\n') : String(snippet.body || '');
        const body = raw.replace(/\$\{\d+:([^}]+)\}/g, '$1').replace(/\$\{?\d+\}?/g, '');
        return { start: cursor - prefixText.length, end: cursor, body };
      }
    } catch {}
  }
  return null;
}

export function applyExtensionTheme(id: string) {
  const root = document.documentElement;
  const theme = catalog.themes.find((item) => item.id === id);
  root.removeAttribute('data-extension-theme');
  if (!theme) { try { localStorage.removeItem('taskflow.extensionTheme'); } catch {} return false; }
  try {
    const data = JSON.parse(theme.content) as { colors?: Record<string, string> };
    const colors = data.colors || {};
    const mappings: Record<string, string> = {
      '--bg': colors['editor.background'], '--panel': colors['sideBar.background'], '--border': colors['panel.border'],
      '--text': colors['foreground'], '--muted': colors['descriptionForeground'],
    };
    for (const [variable, value] of Object.entries(mappings)) if (typeof value === 'string' && /^#[0-9a-f]{3,8}$/i.test(value)) root.style.setProperty(variable, value);
    if (colors['editor.background']) root.style.setProperty('--extension-editor-bg', colors['editor.background']);
    if (colors['editor.foreground']) root.style.setProperty('--extension-editor-fg', colors['editor.foreground']);
    root.dataset.extensionTheme = id;
    localStorage.setItem('taskflow.extensionTheme', id);
    return true;
  } catch { return false; }
}

export function storedExtensionTheme() { try { return localStorage.getItem('taskflow.extensionTheme') || ''; } catch { return ''; } }
