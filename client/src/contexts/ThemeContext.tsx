import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { toColorTheme, type ColorThemeId } from '../lib/colorThemes';

export type ThemeMode = 'light' | 'dark' | 'auto';

interface ThemeContextType {
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  colorTheme: ColorThemeId;
  /** Applies a color theme on this device. AuthContext calls it with the profile's saved value. */
  setColorTheme: (colorTheme: ColorThemeId) => void;
}

const ThemeContext = createContext<ThemeContextType | null>(null);

const STORAGE_KEY = 'tasker-theme';
// Copy of the profile's setting, so index.html can apply it before the first paint
const COLOR_STORAGE_KEY = 'tasker-color-theme';

function getStoredTheme(): ThemeMode {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored === 'light' || stored === 'dark' || stored === 'auto') return stored;
  return 'auto';
}

function applyTheme(theme: ThemeMode, colorTheme: ColorThemeId) {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const isDark = theme === 'dark' || (theme === 'auto' && prefersDark);
  document.documentElement.classList.toggle('dark', isDark);
  document.documentElement.dataset.colorTheme = colorTheme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    const color = colorTheme === 'default'
      ? (isDark ? '#111827' : '#fafafa')
      : getComputedStyle(document.documentElement).backgroundColor;
    meta.setAttribute('content', color);
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>(getStoredTheme);
  const [colorTheme, setColorThemeState] = useState<ColorThemeId>(() => toColorTheme(localStorage.getItem(COLOR_STORAGE_KEY)));

  const setTheme = (newTheme: ThemeMode) => {
    localStorage.setItem(STORAGE_KEY, newTheme);
    setThemeState(newTheme);
  };

  const setColorTheme = useCallback((newColorTheme: ColorThemeId) => {
    localStorage.setItem(COLOR_STORAGE_KEY, newColorTheme);
    setColorThemeState(newColorTheme);
  }, []);

  useEffect(() => {
    applyTheme(theme, colorTheme);

    if (theme === 'auto') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const handler = () => applyTheme('auto', colorTheme);
      mq.addEventListener('change', handler);
      return () => mq.removeEventListener('change', handler);
    }
  }, [theme, colorTheme]);

  return (
    <ThemeContext.Provider value={{ theme, setTheme, colorTheme, setColorTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
