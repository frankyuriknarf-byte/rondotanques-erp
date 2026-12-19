import { useCallback, useEffect, useState } from 'react';

export type ThemeMode = 'frost' | 'graphite';
export type AccentPreset = 'lime' | 'mint' | 'amber' | 'periwinkle' | 'custom';

export interface ThemePreferences {
  mode: ThemeMode;
  accentPreset: AccentPreset;
  customHex: string;
}

export const THEME_STORAGE_KEY = 'rondotanques_theme_v1';

export const ACCENT_PRESETS: Record<
  Exclude<AccentPreset, 'custom'>,
  { label: string; hex: string; strong: string; ink: string }
> = {
  lime: { label: 'Lima', hex: '#C4F82A', strong: '#9FE014', ink: '#152400' },
  mint: { label: 'Menta', hex: '#34D399', strong: '#10B981', ink: '#042F2E' },
  amber: { label: 'Âmbar', hex: '#F59E0B', strong: '#D97706', ink: '#291700' },
  periwinkle: { label: 'Índigo', hex: '#818CF8', strong: '#6366F1', ink: '#0F1035' },
};

const DEFAULT_PREFS: ThemePreferences = {
  mode: 'frost',
  accentPreset: 'lime',
  customHex: '#C4F82A',
};

export function isValidHexColor(hex: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(hex.trim());
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function computeContrastInk(hex: string): string {
  const { r, g, b } = hexToRgb(hex);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.58 ? '#111315' : '#F5F7FA';
}

export function resolveAccentColors(prefs: ThemePreferences): {
  hex: string;
  strong: string;
  ink: string;
  soft: string;
  ring: string;
} {
  if (prefs.accentPreset === 'custom' && isValidHexColor(prefs.customHex)) {
    const hex = prefs.customHex.toUpperCase();
    const { r, g, b } = hexToRgb(hex);
    return {
      hex,
      strong: hex,
      ink: computeContrastInk(hex),
      soft: `rgba(${r}, ${g}, ${b}, 0.20)`,
      ring: `rgba(${r}, ${g}, ${b}, 0.72)`,
    };
  }
  const presetKey = prefs.accentPreset === 'custom' ? 'lime' : prefs.accentPreset;
  const preset = ACCENT_PRESETS[presetKey];
  const { r, g, b } = hexToRgb(preset.hex);
  return {
    hex: preset.hex,
    strong: preset.strong,
    ink: preset.ink,
    soft: `rgba(${r}, ${g}, ${b}, 0.22)`,
    ring: `rgba(${r}, ${g}, ${b}, 0.78)`,
  };
}

export function loadThemePreferences(): ThemePreferences {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<ThemePreferences>;
    const mode: ThemeMode = parsed.mode === 'graphite' ? 'graphite' : 'frost';
    const validPresets: readonly AccentPreset[] = ['lime', 'mint', 'amber', 'periwinkle', 'custom'];
    const accentPreset: AccentPreset =
      parsed.accentPreset && validPresets.includes(parsed.accentPreset) ? parsed.accentPreset : 'lime';
    const customHex =
      typeof parsed.customHex === 'string' && isValidHexColor(parsed.customHex)
        ? parsed.customHex.toUpperCase()
        : DEFAULT_PREFS.customHex;
    return { mode, accentPreset, customHex };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function applyThemeToDocument(prefs: ThemePreferences): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-theme', prefs.mode);
  root.style.colorScheme = prefs.mode === 'graphite' ? 'dark' : 'light';

  const accent = resolveAccentColors(prefs);
  root.style.setProperty('--accent', accent.hex);
  root.style.setProperty('--accent-strong', accent.strong);
  root.style.setProperty('--accent-ink', accent.ink);
  root.style.setProperty('--accent-soft', accent.soft);
  root.style.setProperty('--accent-ring', accent.ring);

  // Mantém aliases --lime sincronizados com --accent para coesão imediata em todo o ERP
  root.style.setProperty('--lime', accent.hex);
  root.style.setProperty('--lime-strong', accent.strong);
  root.style.setProperty('--lime-ink', accent.ink);
  root.style.setProperty('--lime-soft', accent.soft);
  root.style.setProperty('--lime-ring', accent.ring);
}

const THEME_CHANGE_EVENT = 'rondotanques-theme-change';

export function useTheme(): {
  prefs: ThemePreferences;
  setMode: (mode: ThemeMode) => void;
  toggleMode: () => void;
  setAccentPreset: (preset: AccentPreset) => void;
  setCustomHex: (hex: string) => void;
} {
  const [prefs, setPrefs] = useState<ThemePreferences>(() => loadThemePreferences());

  useEffect(() => {
    applyThemeToDocument(prefs);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // storage indisponivel
    }
  }, [prefs]);

  useEffect(() => {
    const onExternal = () => setPrefs(loadThemePreferences());
    window.addEventListener(THEME_CHANGE_EVENT, onExternal);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onExternal);
  }, []);

  const commit = useCallback((updater: (prev: ThemePreferences) => ThemePreferences) => {
    setPrefs((prev) => {
      const next = updater(prev);
      applyThemeToDocument(next);
      try {
        localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // storage indisponivel
      }
      window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
      return next;
    });
  }, []);

  const setMode = useCallback((mode: ThemeMode) => commit((p) => ({ ...p, mode })), [commit]);
  const toggleMode = useCallback(
    () => commit((p) => ({ ...p, mode: p.mode === 'frost' ? 'graphite' : 'frost' })),
    [commit],
  );
  const setAccentPreset = useCallback(
    (accentPreset: AccentPreset) => commit((p) => ({ ...p, accentPreset })),
    [commit],
  );
  const setCustomHex = useCallback(
    (hex: string) => {
      const clean = hex.trim().toUpperCase();
      if (!isValidHexColor(clean)) return;
      commit((p) => ({ ...p, accentPreset: 'custom', customHex: clean }));
    },
    [commit],
  );

  return { prefs, setMode, toggleMode, setAccentPreset, setCustomHex };
}
