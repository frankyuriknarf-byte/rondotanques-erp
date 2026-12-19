import React, { useEffect, useRef, useState } from 'react';
import { Moon, Palette, Sun } from 'lucide-react';
import { ACCENT_PRESETS, type AccentPreset, useTheme } from '../../store/useTheme.js';

const PRESET_KEYS: readonly Exclude<AccentPreset, 'custom'>[] = ['lime', 'mint', 'amber', 'periwinkle'];

export const ThemeSwitcher: React.FC = () => {
  const { prefs, toggleMode, setAccentPreset, setCustomHex } = useTheme();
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
        className="pressable inline-flex h-7 items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2 text-[11px] font-semibold text-[var(--ink-2)] hover:border-[var(--line-strong)] hover:text-[var(--ink)]"
      >
        {isDark ? <Sun className="h-3.5 w-3.5" strokeWidth={1.65} /> : <Moon className="h-3.5 w-3.5" strokeWidth={1.65} />}
        <span className="hidden sm:inline">{isDark ? 'Graphite' : 'Frost'}</span>
      </button>

      <button
        type="button"
        data-testid="accent-picker-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-label="Selecionar cor de destaque"
        aria-expanded={open}
        title="Cor de destaque (--accent)"
        className="pressable inline-flex h-7 items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2 text-[11px] font-semibold text-[var(--ink-2)] hover:border-[var(--line-strong)] hover:text-[var(--ink)]"
      >
        <span
          aria-hidden="true"
          className="h-3 w-3 rounded-full border border-black/15"
          style={{ backgroundColor: 'var(--accent)' }}
        />
        <Palette className="h-3 w-3" strokeWidth={1.65} />
      </button>

      {open ? (
        <div
          data-testid="accent-picker-popover"
          className="ui-glass-popover absolute top-full right-0 z-50 mt-2 w-[min(14rem,calc(100vw-1.5rem))] rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)] p-3 shadow-xl [transform-origin:top_right]"
        >
          <div className="text-[10px] font-semibold tracking-[0.08em] text-[var(--ink-3)] uppercase">
            Cor de destaque (--accent)
          </div>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            {PRESET_KEYS.map((key) => {
              const p = ACCENT_PRESETS[key];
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
                  className={`pressable flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left text-xs font-medium ${
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink)]'
                      : 'border-[var(--line)] bg-[var(--surface-muted)] text-[var(--ink-2)] hover:text-[var(--ink)]'
                  }`}
                >
                  <span
                    className="h-3 w-3 shrink-0 rounded-full border border-black/15"
                    style={{ backgroundColor: p.hex }}
                  />
                  <span>{p.label}</span>
                </button>
              );
            })}
          </div>
          <label className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--ink-2)]">
            <span>Personalizada</span>
            <input
              type="color"
              aria-label="Cor personalizada em hexadecimal"
              value={prefs.customHex}
              onChange={(e) => setCustomHex(e.target.value)}
              className="h-5 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
            />
          </label>
        </div>
      ) : null}
    </div>
  );
};
