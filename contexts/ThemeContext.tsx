import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { getSetting, setSetting } from '@/database/db';
import { useColorScheme } from '@/hooks/use-color-scheme';

export type AppThemeMode = 'light' | 'dark' | 'system';

const SETTING_APP_THEME = 'app_theme_mode';

export interface AppThemeColors {
  bg: string;
  card: string;
  cardAlt: string;
  border: string;
  text: string;
  textSub: string;
  textMuted: string;
  inputBg: string;
  tabBg: string;
  tabBorder: string;
}

const LIGHT_COLORS: AppThemeColors = {
  bg: '#f1f5f9',
  card: '#ffffff',
  cardAlt: '#f8fafc',
  border: '#e2e8f0',
  text: '#0f172a',
  textSub: '#334155',
  textMuted: '#64748b',
  inputBg: '#f8fafc',
  tabBg: '#ffffff',
  tabBorder: '#e2e8f0',
};

const DARK_COLORS: AppThemeColors = {
  bg: '#0f172a',
  card: '#1e293b',
  cardAlt: '#0f172a',
  border: '#334155',
  text: '#f8fafc',
  textSub: '#cbd5e1',
  textMuted: '#94a3b8',
  inputBg: '#0f172a',
  tabBg: '#0f172a',
  tabBorder: '#1e293b',
};

interface ThemeContextValue {
  themeMode: AppThemeMode;
  isDark: boolean;
  colors: AppThemeColors;
  setThemeMode: (mode: AppThemeMode) => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue>({
  themeMode: 'light',
  isDark: false,
  colors: LIGHT_COLORS,
  setThemeMode: async () => {},
});

export function AppThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [themeMode, setThemeModeState] = useState<AppThemeMode>('light');

  useEffect(() => {
    let mounted = true;
    getSetting(SETTING_APP_THEME).then((raw) => {
      if (!mounted) return;
      if (raw === 'light' || raw === 'dark' || raw === 'system') {
        setThemeModeState(raw);
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  const setThemeMode = useCallback(async (mode: AppThemeMode) => {
    setThemeModeState(mode);
    await setSetting(SETTING_APP_THEME, mode);
  }, []);

  const isDark = themeMode === 'dark' || (themeMode === 'system' && systemScheme === 'dark');
  const colors = isDark ? DARK_COLORS : LIGHT_COLORS;

  const value = useMemo(
    () => ({ themeMode, isDark, colors, setThemeMode }),
    [themeMode, isDark, colors, setThemeMode]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useAppTheme() {
  return useContext(ThemeContext);
}
