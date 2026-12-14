// React state for the appearance preference: persisted, cross-tab and OS-change aware.
import { useCallback, useEffect, useState } from 'react';
import {
  DARK_MEDIA_QUERY, THEME_KEY, applyTheme, normalizeTheme, readStoredTheme, writeStoredTheme,
  type ThemePreference,
} from '../lib/theme';

export type ThemeChange = (next: ThemePreference) => void;

export function useThemePreference(): readonly [ThemePreference, ThemeChange] {
  const [preference, setPreference] = useState<ThemePreference>(() => readStoredTheme());

  useEffect(() => {
    applyTheme(preference);
    let query: MediaQueryList | null = null;
    const onSystemChange = () => { if (preference === 'system') applyTheme(preference); };
    try {
      query = window.matchMedia(DARK_MEDIA_QUERY);
      query.addEventListener('change', onSystemChange);
    } catch { /* matchMedia unavailable */ }
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== THEME_KEY) return;
      const next = readStoredTheme();
      applyTheme(next);
      setPreference(next);
    };
    window.addEventListener('storage', onStorage);
    return () => {
      if (query) { try { query.removeEventListener('change', onSystemChange); } catch { /* older Safari */ } }
      window.removeEventListener('storage', onStorage);
    };
  }, [preference]);

  const changeTheme = useCallback<ThemeChange>((next) => {
    const normalized = normalizeTheme(next);
    writeStoredTheme(normalized);
    applyTheme(normalized);
    setPreference(normalized);
  }, []);

  return [preference, changeTheme] as const;
}
