import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Contrast, Moon, Sun } from 'lucide-react';
import { ACCENT_PRESETS, type AccentPreset, useTheme } from '../../store/useTheme.js';

const PRESET_KEYS: readonly AccentPreset[] = ['dynamic', 'obsidian', 'steel', 'silver'];
const WING_EASE: [number, number, number, number] = [0.23, 1, 0.32, 1];

export const ThemeSwitcher: React.FC = () => {
  const { prefs, toggleMode, setAccentPreset } = useTheme();
  const reduceMotion = useReducedMotion();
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
    <div className="relative inline-flex items-center gap-1.5" ref={popRef}>
      <button
        type="button"
        data-testid="theme-mode-toggle"
        onClick={toggleMode}
        aria-label={isDark ? 'Alternar para modo claro (Laranja)' : 'Alternar para modo escuro (Verde Limão)'}
        title={isDark ? 'Modo Claro (Laranja)' : 'Modo Escuro (Verde Limão)'}
        className="tactile-circle-btn inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
      >
        {isDark ? <Sun className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} /> : <Moon className="h-3.5 w-3.5" strokeWidth={1.75} />}
      </button>

      <button
        type="button"
        data-testid="accent-picker-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-label="Selecionar paleta dinâmica"
        aria-expanded={open}
        title="Paleta dinâmica (Laranja no Claro / Limão no Preto)"
        className="wing-trigger-btn inline-flex h-8 min-w-[32px] items-center justify-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold"
      >
        <span
          aria-hidden="true"
          className={`h-3 w-3 rounded-full shadow-[0_0_8px_var(--accent-glow)] ${
            open ? 'border border-white/85 ring-1 ring-black/20' : 'border border-black/10'
          }`}
          style={{ backgroundImage: 'var(--accent-grad)' }}
        />
        <Contrast className="h-3 w-3" strokeWidth={1.65} />
      </button>

      <AnimatePresence>
        {open ? (
          <motion.div
            key="accent-wing"
            data-testid="accent-picker-popover"
            initial={
              reduceMotion
                ? { opacity: 0 }
                : { opacity: 0, transform: 'translateY(-6px) scale(0.95)', clipPath: 'inset(0% 0% 100% 0% round 18px)' }
            }
            animate={
              reduceMotion
                ? { opacity: 1 }
                : { opacity: 1, transform: 'translateY(0px) scale(1)', clipPath: 'inset(0% 0% 0% 0% round 18px)' }
            }
            exit={
              reduceMotion
                ? { opacity: 0, transition: { duration: 0.12 } }
                : { opacity: 0, transform: 'translateY(-4px) scale(0.96)', clipPath: 'inset(0% 0% 90% 0% round 18px)', transition: { duration: 0.16, ease: WING_EASE } }
            }
            transition={reduceMotion ? { duration: 0.12 } : { duration: 0.22, ease: WING_EASE }}
            className="rail-sector-popover absolute top-full left-0 z-50 mt-2 w-[min(20.5rem,calc(100vw-1.5rem))] max-w-[calc(100vw-1.5rem)] rounded-[22px] p-3 [transform-origin:top_left] sm:right-0 sm:left-auto sm:[transform-origin:top_right]"
          >
            <div className="text-[11px] font-semibold tracking-[0.06em] text-[var(--ink-3)] uppercase">
              Paleta dinâmica
            </div>
            <div className="wing-segmented-track mt-2 grid grid-cols-2 gap-1.5 rounded-2xl p-1.5">
              {PRESET_KEYS.map((key, idx) => {
                const p = ACCENT_PRESETS[key];
                const swatchBg = isDark ? p.dark.gradient : p.light.gradient;
                const active = prefs.accentPreset === key;
                return (
                  <button
                    key={key}
                    type="button"
                    data-testid={`accent-opt-${key}`}
                    style={reduceMotion ? undefined : { animationDelay: `${idx * 25}ms` }}
                    onClick={() => {
                      setAccentPreset(key);
                      setOpen(false);
                    }}
                    className={`wing-row-reveal pressable flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-xs font-medium ${
                      active
                        ? 'wing-segmented-thumb border-[var(--accent)] text-[var(--ink)]'
                        : 'border-transparent text-[var(--ink-2)] hover:bg-[var(--surface)]/55 hover:text-[var(--ink)]'
                    }`}
                  >
                    <span
                      className="h-3 w-3 shrink-0 rounded-full border border-black/20"
                      style={{ backgroundImage: swatchBg }}
                    />
                    <span className="whitespace-nowrap">{p.label}</span>
                  </button>
                );
              })}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
};
