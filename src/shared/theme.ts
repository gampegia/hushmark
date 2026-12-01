// Theme mode definitions and helpers shared between main, preload and renderer (no Electron dependency).
export const THEME_MODES = ['system', 'light', 'dark'] as const
export type ThemeMode = (typeof THEME_MODES)[number]
export type ResolvedTheme = 'light' | 'dark'
export const DEFAULT_THEME: ThemeMode = 'system'

export const WINDOW_BG = {
  light: '#ffffff',
  dark: '#181a1f'
} as const

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'system' || value === 'light' || value === 'dark'
}

export function normalizeTheme(value: unknown): ThemeMode {
  return isThemeMode(value) ? value : DEFAULT_THEME
}

export function windowBackground(isDark: boolean): string {
  return isDark ? WINDOW_BG.dark : WINDOW_BG.light
}
