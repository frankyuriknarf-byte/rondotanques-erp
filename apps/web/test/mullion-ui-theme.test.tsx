import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { AuthLockStage3D } from '../src/components/auth/AuthLockStage3D.js';
import { OverviewChart, type ChartMode } from '../src/components/charts/OverviewChart.js';
import { ThemeSwitcher } from '../src/components/layout/ThemeSwitcher.js';
import { AdaptiveCalendar } from '../src/components/ui/AdaptiveCalendar.js';
import { createBlankDb, seedDemoDb } from '../src/domain/seed.js';
import {
  applyThemeToDocument,
  isValidHexColor,
  loadThemePreferences,
  resolveAccentColors,
  THEME_STORAGE_KEY,
} from '../src/store/useTheme.js';

describe('Sistema Visual Monocromático (Frost / Graphite), Auth 3D, Calendário & Gráfico', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  it('valida cores hex, aplica tokens monocromáticos adaptativos e migra presets legados com verde', () => {
    expect(isValidHexColor('#141619')).toBe(true);
    expect(isValidHexColor('#123')).toBe(false);
    expect(isValidHexColor('invalid')).toBe(false);

    const defaults = loadThemePreferences();
    expect(defaults.mode).toBe('frost');
    expect(defaults.accentPreset).toBe('obsidian');

    // Mode-aware: Obsidian é preto no Frost e branco cromático no Graphite
    const lightObs = resolveAccentColors({ mode: 'frost', accentPreset: 'obsidian', customHex: '#141619' });
    expect(lightObs.hex).toBe('#141619');
    expect(lightObs.ink).toBe('#FFFFFF');

    const darkObs = resolveAccentColors({ mode: 'graphite', accentPreset: 'obsidian', customHex: '#141619' });
    expect(darkObs.hex).toBe('#F3F4F6');
    expect(darkObs.ink).toBe('#0D0F12');

    // Migração segura: presets legados com verde/lima caem automaticamente para monocromático
    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({ mode: 'graphite', accentPreset: 'lime', customHex: '#C4F82A' }));
    const migrated = loadThemePreferences();
    expect(migrated.mode).toBe('graphite');
    expect(migrated.accentPreset).toBe('obsidian');
    expect(migrated.customHex).toBe('#F3F4F6');

    applyThemeToDocument({ mode: 'graphite', accentPreset: 'steel', customHex: '#9CA3AF' });
    expect(document.documentElement.getAttribute('data-theme')).toBe('graphite');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#9CA3AF');
    expect(document.documentElement.style.getPropertyValue('--lime')).toBe('#9CA3AF');

    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({ mode: 'frost', accentPreset: 'silver' }));
    const loadedSilver = loadThemePreferences();
    expect(loadedSilver.accentPreset).toBe('silver');
    expect(loadedSilver.customHex).toBe('#E5E7EB');
  });

  it('ThemeSwitcher alterna Frost <-> Graphite e aplica tons monocromáticos sem verde', () => {
    render(<ThemeSwitcher />);
    expect(document.documentElement.getAttribute('data-theme')).toBe('frost');

    fireEvent.click(screen.getByTestId('theme-mode-toggle'));
    expect(document.documentElement.getAttribute('data-theme')).toBe('graphite');

    fireEvent.click(screen.getByTestId('accent-picker-toggle'));
    expect(screen.getByTestId('accent-picker-popover')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('accent-opt-steel'));
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#9CA3AF');

    fireEvent.click(screen.getByTestId('accent-picker-toggle'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('accent-picker-popover')).toBeNull();
  });

  it('AuthLockStage3D alterna cadeado 3D fosco com anel circular para selo monocromático verificado', () => {
    const { rerender } = render(
      <AuthLockStage3D verified={false} isDark={false} companyName="Rondotanques" busy={false} hasError={false} />,
    );
    expect(screen.getByTestId('auth-3d-stage')).toHaveAttribute('data-verified', 'false');
    expect(screen.getByText('ACESSO SEGURO')).toBeInTheDocument();

    rerender(
      <AuthLockStage3D verified={true} isDark={true} companyName="Rondotanques" busy={false} hasError={false} />,
    );
    expect(screen.getByTestId('auth-3d-stage')).toHaveAttribute('data-verified', 'true');
  });

  it('AdaptiveCalendar alterna Semana <-> Mês e navega entre meses exibindo eventos reais', () => {
    const db = createBlankDb();
    seedDemoDb(db);
    let pickedIso = '';
    render(
      <AdaptiveCalendar
        db={db}
        onSelectDate={(iso) => {
          pickedIso = iso;
        }}
      />,
    );
    expect(screen.getByTestId('adaptive-calendar')).toBeInTheDocument();

    const monthTab = screen.getByRole('tab', { name: 'Mês' });
    fireEvent.click(monthTab);
    expect(monthTab).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Próximo mês' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mês anterior' }));

    const weekTab = screen.getByRole('tab', { name: 'Semana' });
    fireEvent.click(weekTab);
    expect(weekTab).toHaveAttribute('aria-selected', 'true');
    expect(pickedIso).toBe('');
  });

  it('OverviewChart alterna entre halftone (dots), ridgelines (breakdown) e skyline (bars)', () => {
    const db = createBlankDb();
    seedDemoDb(db);

    const Harness: React.FC = () => {
      const [mode, setMode] = useState<ChartMode>('dots');
      return <OverviewChart db={db} period="7d" mode={mode} onModeChange={setMode} />;
    };

    render(<Harness />);
    expect(screen.getByTestId('overview-chart-canvas')).toHaveAttribute('data-chart-mode', 'dots');

    fireEvent.click(screen.getByTestId('chart-mode-breakdown'));
    expect(screen.getByTestId('overview-chart-canvas')).toHaveAttribute('data-chart-mode', 'breakdown');
    expect(screen.getByTestId('chart-ridgelines')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('chart-mode-bars'));
    expect(screen.getByTestId('overview-chart-canvas')).toHaveAttribute('data-chart-mode', 'bars');
    expect(screen.getByTestId('chart-skyline')).toBeInTheDocument();
  });
});
