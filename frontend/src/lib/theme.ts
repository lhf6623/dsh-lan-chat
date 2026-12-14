// Three-way appearance preference. "system" follows the OS; light/dark pin the UI.
export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_KEY = 'lan-chat:theme';
export const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)';

const THEME_COLORS: Record<ResolvedTheme, string> = { light: '#edf0f3', dark: '#0b1218' };

export function normalizeTheme(value: unknown): ThemePreference {
  return value === 'light' || value === 'dark' ? value : 'system';
}

export function readStoredTheme(): ThemePreference {
  try { return normalizeTheme(localStorage.getItem(THEME_KEY)); } catch { return 'system'; }
}

export function writeStoredTheme(preference: ThemePreference): void {
  try { localStorage.setItem(THEME_KEY, normalizeTheme(preference)); } catch { /* private mode */ }
}

function systemTheme(): ResolvedTheme {
  try { return window.matchMedia(DARK_MEDIA_QUERY).matches ? 'dark' : 'light'; } catch { return 'light'; }
}

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
  return preference === 'system' ? systemTheme() : preference;
}

// Set the root attribute before React mounts, and keep UA chrome (theme-color) in sync.
export function applyTheme(preference: ThemePreference): ResolvedTheme {
  const normalized = normalizeTheme(preference);
  const resolved = resolveTheme(normalized);
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.dataset.themePreference = normalized;
  root.style.colorScheme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEME_COLORS[resolved]);
  return resolved;
}
