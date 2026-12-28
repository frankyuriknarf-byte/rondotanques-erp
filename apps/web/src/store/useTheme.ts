import { useCallback, useEffect, useState } from 'react';

export type ThemeMode = 'frost' | 'graphite';
export type AccentPreset = 'obsidian' | 'graphite' | 'steel' | 'silver';

export interface ThemePreferences {
  mode: ThemeMode;
  accentPreset: AccentPreset;
  customHex: string;
}

export const THEME_STORAGE_KEY = 'rondotanques_theme_v1';

export const ACCENT_PRESETS: Record<
  AccentPreset,
  {
    label: string;
    light: { hex: string; strong: string; ink: string };
    dark: { hex: string; strong: string; ink: string };
  }
> = {
  obsidian: {
    label: 'Preto',
    light: { hex: '#141619', strong: '#0C0D0F', ink: '#FFFFFF' },
    dark: { hex: '#F3F4F6', strong: '#FFFFFF', ink: '#0D0F12' },
  },
  graphite: {
    label: 'Grafite',
    light: { hex: '#2A2F37', strong: '#1E2228', ink: '#FFFFFF' },
    dark: { hex: '#D1D5DB', strong: '#E5E7EB', ink: '#111315' },
  },
  steel: {
    label: 'Aço',
    light: { hex: '#4B5563', strong: '#374151', ink: '#FFFFFF' },
    dark: { hex: '#9CA3AF', strong: '#D1D5DB', ink: '#0D0F12' },
  },
  silver: {
    label: 'Branco',
    light: { hex: '#E5E7EB', strong: '#D1D5DB', ink: '#111315' },
    dark: { hex: '#FFFFFF', strong: '#E5E7EB', ink: '#0D0F12' },
  },
};

const DEFAULT_PREFS: ThemePreferences = {
  mode: 'frost',
  accentPreset: 'obsidian',
  customHex: '#141619',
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

/**
 * Resolve cores de destaque estritamente monocromáticas adaptadas ao modo Frost (claro)
 * e Graphite (escuro), garantindo contraste >= 4.5:1 em botões, ícones e selos.
 */
export function resolveAccentColors(prefs: ThemePreferences): {
  hex: string;
  strong: string;
  ink: string;
  soft: string;
  ring: string;
} {
  const validPreset: AccentPreset =
    prefs.accentPreset in ACCENT_PRESETS ? prefs.accentPreset : 'obsidian';
  const entry = ACCENT_PRESETS[validPreset];
  const palette = prefs.mode === 'graphite' ? entry.dark : entry.light;
  const { r, g, b } = hexToRgb(palette.hex);
  const softAlpha = prefs.mode === 'graphite' ? 0.16 : 0.1;
  const ringAlpha = prefs.mode === 'graphite' ? 0.45 : 0.32;

  return {
    hex: palette.hex,
    strong: palette.strong,
    ink: palette.ink,
    soft: `rgba(${r}, ${g}, ${b}, ${softAlpha})`,
    ring: `rgba(${r}, ${g}, ${b}, ${ringAlpha})`,
  };
}

/**
 * Lê preferências salvas migrando automaticamente presets legados com verde/lima
 * (`lime`, `mint`, `amber`, `periwinkle`, `custom`) para o padrão monocromático.
 */
export function loadThemePreferences(): ThemePreferences {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as { mode?: string; accentPreset?: string };
    const mode: ThemeMode = parsed.mode === 'graphite' ? 'graphite' : 'frost';
    const validPresets: readonly AccentPreset[] = ['obsidian', 'graphite', 'steel', 'silver'];
    const accentPreset: AccentPreset =
      parsed.accentPreset && validPresets.includes(parsed.accentPreset as AccentPreset)
        ? (parsed.accentPreset as AccentPreset)
        : 'obsidian';
    const resolved = ACCENT_PRESETS[accentPreset];
    const customHex = mode === 'graphite' ? resolved.dark.hex : resolved.light.hex;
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

  // Mantém aliases --lime sincronizados com o token monocromático (zero verde legado)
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
    (accentPreset: AccentPreset) =>
      commit((p) => {
        const entry = ACCENT_PRESETS[accentPreset];
        return {
          ...p,
          accentPreset,
          customHex: p.mode === 'graphite' ? entry.dark.hex : entry.light.hex,
        };
      }),
    [commit],
  );
  const setCustomHex = useCallback(
    (hex: string) =>
      commit((p) => ({
        ...p,
        accentPreset: 'obsidian',
        customHex: isValidHexColor(hex) ? hex.toUpperCase() : p.customHex,
      })),
    [commit],
  );

  return { prefs, setMode, toggleMode, setAccentPreset, setCustomHex };
}
