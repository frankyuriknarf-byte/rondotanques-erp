import { useCallback, useEffect, useState } from 'react';

export type ThemeMode = 'frost' | 'graphite';
export type AccentPreset = 'dynamic' | 'obsidian' | 'steel' | 'silver';

export interface ThemePreferences {
  mode: ThemeMode;
  accentPreset: AccentPreset;
  customHex: string;
}

export const THEME_STORAGE_KEY = 'rondotanques_theme_v2';

interface AccentPalette {
  hex: string;
  strong: string;
  end: string;
  ink: string;
  text: string;
  soft: string;
  ring: string;
  glow: string;
  gradient: string;
  gradientAnimated: string;
}

export const ACCENT_PRESETS: Record<
  AccentPreset,
  {
    label: string;
    light: AccentPalette;
    dark: AccentPalette;
  }
> = {
  dynamic: {
    label: 'Laranja / Limão',
    light: {
      hex: '#FF6210',
      strong: '#E04800',
      end: '#FFB347',
      ink: '#FFFFFF',
      text: '#C2410C',
      soft: 'rgba(255, 98, 16, 0.13)',
      ring: 'rgba(255, 98, 16, 0.4)',
      glow: 'rgba(255, 98, 16, 0.34)',
      gradient: 'linear-gradient(135deg, #FF4D00 0%, #FF7A18 52%, #FFB347 100%)',
      gradientAnimated: 'linear-gradient(90deg, #FF4D00 0%, #FF7A18 35%, #FFB347 55%, #FF4D00 100%)',
    },
    dark: {
      hex: '#B8F514',
      strong: '#8EE000',
      end: '#D9FF5B',
      ink: '#090B0E',
      text: '#C4F82A',
      soft: 'rgba(184, 245, 20, 0.16)',
      ring: 'rgba(184, 245, 20, 0.46)',
      glow: 'rgba(184, 245, 20, 0.3)',
      gradient: 'linear-gradient(135deg, #D9FF5B 0%, #A3F000 50%, #5FD100 100%)',
      gradientAnimated: 'linear-gradient(90deg, #5FD100 0%, #A3F000 35%, #D9FF5B 55%, #5FD100 100%)',
    },
  },
  obsidian: {
    label: 'Preto / Branco',
    light: {
      hex: '#141619',
      strong: '#0C0D0F',
      end: '#374151',
      ink: '#FFFFFF',
      text: '#0F1114',
      soft: 'rgba(20, 22, 25, 0.1)',
      ring: 'rgba(20, 22, 25, 0.32)',
      glow: 'rgba(20, 22, 25, 0.22)',
      gradient: 'linear-gradient(135deg, #0C0D0F 0%, #1F2329 55%, #374151 100%)',
      gradientAnimated: 'linear-gradient(90deg, #0C0D0F 0%, #2A2F37 50%, #0C0D0F 100%)',
    },
    dark: {
      hex: '#F3F4F6',
      strong: '#FFFFFF',
      end: '#D1D5DB',
      ink: '#0D0F12',
      text: '#F9FAFB',
      soft: 'rgba(243, 244, 246, 0.16)',
      ring: 'rgba(243, 244, 246, 0.45)',
      glow: 'rgba(243, 244, 246, 0.22)',
      gradient: 'linear-gradient(135deg, #FFFFFF 0%, #E5E7EB 55%, #CBD5E1 100%)',
      gradientAnimated: 'linear-gradient(90deg, #D1D5DB 0%, #FFFFFF 50%, #D1D5DB 100%)',
    },
  },
  steel: {
    label: 'Aço',
    light: {
      hex: '#4B5563',
      strong: '#374151',
      end: '#6B7280',
      ink: '#FFFFFF',
      text: '#374151',
      soft: 'rgba(75, 85, 99, 0.12)',
      ring: 'rgba(75, 85, 99, 0.34)',
      glow: 'rgba(75, 85, 99, 0.24)',
      gradient: 'linear-gradient(135deg, #374151 0%, #4B5563 55%, #6B7280 100%)',
      gradientAnimated: 'linear-gradient(90deg, #374151 0%, #6B7280 50%, #374151 100%)',
    },
    dark: {
      hex: '#9CA3AF',
      strong: '#D1D5DB',
      end: '#6B7280',
      ink: '#0D0F12',
      text: '#D1D5DB',
      soft: 'rgba(156, 163, 175, 0.16)',
      ring: 'rgba(156, 163, 175, 0.45)',
      glow: 'rgba(156, 163, 175, 0.22)',
      gradient: 'linear-gradient(135deg, #D1D5DB 0%, #9CA3AF 55%, #6B7280 100%)',
      gradientAnimated: 'linear-gradient(90deg, #6B7280 0%, #D1D5DB 50%, #6B7280 100%)',
    },
  },
  silver: {
    label: 'Prata',
    light: {
      hex: '#64748B',
      strong: '#475569',
      end: '#94A3B8',
      ink: '#FFFFFF',
      text: '#334155',
      soft: 'rgba(100, 116, 139, 0.12)',
      ring: 'rgba(100, 116, 139, 0.34)',
      glow: 'rgba(100, 116, 139, 0.22)',
      gradient: 'linear-gradient(135deg, #475569 0%, #64748B 55%, #94A3B8 100%)',
      gradientAnimated: 'linear-gradient(90deg, #475569 0%, #94A3B8 50%, #475569 100%)',
    },
    dark: {
      hex: '#E2E8F0',
      strong: '#FFFFFF',
      end: '#94A3B8',
      ink: '#0D0F12',
      text: '#F1F5F9',
      soft: 'rgba(226, 232, 240, 0.16)',
      ring: 'rgba(226, 232, 240, 0.45)',
      glow: 'rgba(226, 232, 240, 0.24)',
      gradient: 'linear-gradient(135deg, #FFFFFF 0%, #E2E8F0 55%, #94A3B8 100%)',
      gradientAnimated: 'linear-gradient(90deg, #94A3B8 0%, #FFFFFF 50%, #94A3B8 100%)',
    },
  },
};

const DEFAULT_PREFS: ThemePreferences = {
  mode: 'frost',
  accentPreset: 'dynamic',
  customHex: '#FF6210',
};

export function isValidHexColor(hex: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(hex.trim());
}

/**
 * Resolve cores dinâmicas adaptadas ao modo:
 * - Claro (frost): Laranja degradê e dinâmico (#FF4D00 -> #FF7A18 -> #FFB347)
 * - Preto (graphite): Verde limão degradê e dinâmico (#D9FF5B -> #A3F000 -> #5FD100)
 */
export function resolveAccentColors(prefs: ThemePreferences): AccentPalette {
  const validPreset: AccentPreset =
    prefs.accentPreset in ACCENT_PRESETS ? prefs.accentPreset : 'dynamic';
  const entry = ACCENT_PRESETS[validPreset];
  return prefs.mode === 'graphite' ? entry.dark : entry.light;
}

/**
 * Lê preferências salvas mantendo `dynamic` (Laranja no Claro / Limão no Preto) como padrão.
 */
export function loadThemePreferences(): ThemePreferences {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as { mode?: string; accentPreset?: string };
    const mode: ThemeMode = parsed.mode === 'graphite' ? 'graphite' : 'frost';
    const validPresets: readonly AccentPreset[] = ['dynamic', 'obsidian', 'steel', 'silver'];
    const accentPreset: AccentPreset =
      parsed.accentPreset && validPresets.includes(parsed.accentPreset as AccentPreset)
        ? (parsed.accentPreset as AccentPreset)
        : 'dynamic';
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
  root.style.setProperty('--accent-end', accent.end);
  root.style.setProperty('--accent-ink', accent.ink);
  root.style.setProperty('--accent-text', accent.text);
  root.style.setProperty('--accent-soft', accent.soft);
  root.style.setProperty('--accent-ring', accent.ring);
  root.style.setProperty('--accent-glow', accent.glow);
  root.style.setProperty('--accent-grad', accent.gradient);
  root.style.setProperty('--accent-grad-animated', accent.gradientAnimated);

  // Sincroniza aliases --lime com o accent dinâmico ativo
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
        accentPreset: 'dynamic',
        customHex: isValidHexColor(hex) ? hex.toUpperCase() : p.customHex,
      })),
    [commit],
  );

  return { prefs, setMode, toggleMode, setAccentPreset, setCustomHex };
}
