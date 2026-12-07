import { useEffect, useState } from 'react';

function systemTheme() {
  if (typeof window === 'undefined' || !window.matchMedia) return 'dark';
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

/** Resolves the theme ('dark' | 'light' | 'system') and applies it to <html>. */
export function resolveTheme(mode, system = systemTheme()) {
  if (mode === 'light' || mode === 'dark') return mode;
  return system;
}

export function useAppearance({ themeMode = 'dark', reduceMotion = 'system' } = {}) {
  const [system, setSystem] = useState(systemTheme);

  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const query = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => setSystem(query.matches ? 'light' : 'dark');
    query.addEventListener?.('change', onChange);
    return () => query.removeEventListener?.('change', onChange);
  }, []);

  const theme = resolveTheme(themeMode, system);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.classList.toggle('dark', theme === 'dark');
    root.style.colorScheme = theme;
    // Shared with the quick-capture webview (same origin), which has no settings access.
    try { localStorage.setItem('caltemp-theme', theme); } catch { /* storage disabled */ }
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement;
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const apply = () => {
      const reduce = reduceMotion === 'always' || (reduceMotion === 'system' && query?.matches);
      if (reduce) root.dataset.motion = 'reduce';
      else delete root.dataset.motion;
    };
    apply();
    query?.addEventListener?.('change', apply);
    return () => query?.removeEventListener?.('change', apply);
  }, [reduceMotion]);

  return theme;
}
