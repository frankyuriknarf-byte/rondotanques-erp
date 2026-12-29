import React, { useEffect, useRef, useState } from 'react';
import { Contrast, Moon, Sun } from 'lucide-react';
import { ACCENT_PRESETS, type AccentPreset, useTheme } from '../../store/useTheme.js';

const PRESET_KEYS: readonly AccentPreset[] = ['dynamic', 'obsidian', 'steel', 'silver'];

export const ThemeSwitcher: React.FC = () => {
  const { prefs, toggleMode, setAccentPreset } = useTheme();
  const [open, setOpen] = useState(false);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[data-idle-lock]') !== null) return;
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const isDark = prefs.mode === 'graphite';

  return (
    <div className="relative inline-flex items-center gap-1" ref={popRef}>
      <button
        type="button"
        data-testid="theme-mode-toggle"
        onClick={toggleMode}
        aria-label={isDark ? 'Alternar para tema Frost (Claro)' : 'Alternar para tema Graphite (Escuro)'}
        title={isDark ? 'Tema Frost (Claro)' : 'Tema Graphite (Escuro)'}
        className="pressable inline-flex h-8 min-w-[32px] items-center justify-center gap-1 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-[11px] font-semibold text-[var(--ink-2)] hover:text-[var(--ink)]"
      >
        {isDark ? <Sun className="h-3.5 w-3.5" strokeWidth={1.65} /> : <Moon className="h-3.5 w-3.5" strokeWidth={1.65} />}
        <span className="hidden sm:inline">{isDark ? 'Graphite' : 'Frost'}</span>
      </button>

      <button
        type="button"
        data-testid="accent-picker-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-label="Selecionar paleta dinâmica"
        aria-expanded={open}
        title="Paleta dinâmica (Laranja no Claro / Limão no Preto)"
        className="pressable inline-flex h-8 min-w-[32px] items-center justify-center gap-1 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-[11px] font-semibold text-[var(--ink-2)] hover:text-[var(--ink)]"
      >
        <span
          aria-hidden="true"
          className="h-3 w-3 rounded-full border border-black/20 dark:border-white/25"
          style={{ backgroundImage: 'var(--accent-grad)' }}
        />
        <Contrast className="h-3 w-3" strokeWidth={1.65} />
      </button>

      {open ? (
        <div
          data-testid="accent-picker-popover"
          className="ui-glass-popover absolute top-full right-0 z-50 mt-2 w-[min(15.5rem,calc(100vw-1.5rem))] rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)] p-3 shadow-xl [transform-origin:top_right]"
        >
          <div className="text-[11px] font-semibold tracking-[0.06em] text-[var(--ink-3)] uppercase">
            Paleta dinâmica
          </div>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            {PRESET_KEYS.map((key) => {
              const p = ACCENT_PRESETS[key];
              const swatchBg = isDark ? p.dark.gradient : p.light.gradient;
              const active = prefs.accentPreset === key;
              return (
                <button
                  key={key}
                  type="button"
                  data-testid={`accent-opt-${key}`}
                  onClick={() => {
                    setAccentPreset(key);
                    setOpen(false);
                  }}
                  className={`pressable flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-xs font-medium ${
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink)]'
                      : 'border-[var(--line)] bg-[var(--surface-muted)] text-[var(--ink-2)] hover:text-[var(--ink)]'
                  }`}
                >
                  <span
                    className="h-3 w-3 shrink-0 rounded-full border border-black/20"
                    style={{ backgroundImage: swatchBg }}
                  />
                  <span className="truncate">{p.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
};
