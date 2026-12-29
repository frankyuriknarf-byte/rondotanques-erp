import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { AuthLockStage3D } from '../src/components/auth/AuthLockStage3D.js';
import { ClayRadialGauge } from '../src/components/charts/ClayRadialGauge.js';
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

describe('Sistema Visual Dinâmico (Frost Laranja / Graphite Verde Limão), Auth 3D, Calendário & Gráfico', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  it('valida cores hex, aplica Laranja degradê no Claro e Verde Limão degradê no Preto', () => {
    expect(isValidHexColor('#FF6210')).toBe(true);
    expect(isValidHexColor('#B8F514')).toBe(true);
    expect(isValidHexColor('#123')).toBe(false);
    expect(isValidHexColor('invalid')).toBe(false);

    const defaults = loadThemePreferences();
    expect(defaults.mode).toBe('frost');
    expect(defaults.accentPreset).toBe('dynamic');

    // Frost (Claro) = Laranja degradê e dinâmico
    const lightDyn = resolveAccentColors({ mode: 'frost', accentPreset: 'dynamic', customHex: '#FF6210' });
    expect(lightDyn.hex).toBe('#FF6210');
    expect(lightDyn.ink).toBe('#FFFFFF');
    expect(lightDyn.gradient).toContain('#FF4D00');
    expect(lightDyn.gradient).toContain('#FFB347');

    // Graphite (Preto) = Verde limão degradê e dinâmico
    const darkDyn = resolveAccentColors({ mode: 'graphite', accentPreset: 'dynamic', customHex: '#B8F514' });
    expect(darkDyn.hex).toBe('#B8F514');
    expect(darkDyn.ink).toBe('#090B0E');
    expect(darkDyn.gradient).toContain('#D9FF5B');
    expect(darkDyn.gradient).toContain('#5FD100');

    // Migração segura de preset legado para dynamic
    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({ mode: 'graphite', accentPreset: 'lime', customHex: '#C4F82A' }));
    const migrated = loadThemePreferences();
    expect(migrated.mode).toBe('graphite');
    expect(migrated.accentPreset).toBe('dynamic');
    expect(migrated.customHex).toBe('#B8F514');

    applyThemeToDocument({ mode: 'frost', accentPreset: 'dynamic', customHex: '#FF6210' });
    expect(document.documentElement.getAttribute('data-theme')).toBe('frost');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#FF6210');
    expect(document.documentElement.style.getPropertyValue('--accent-grad')).toContain('#FF4D00');

    applyThemeToDocument({ mode: 'graphite', accentPreset: 'dynamic', customHex: '#B8F514' });
    expect(document.documentElement.getAttribute('data-theme')).toBe('graphite');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#B8F514');
    expect(document.documentElement.style.getPropertyValue('--lime')).toBe('#B8F514');

    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({ mode: 'frost', accentPreset: 'silver' }));
    const loadedSilver = loadThemePreferences();
    expect(loadedSilver.accentPreset).toBe('silver');
    expect(loadedSilver.customHex).toBe('#64748B');
  });

  it('ThemeSwitcher alterna Frost (Laranja) <-> Graphite (Limão) e permite trocar paleta', () => {
    render(<ThemeSwitcher />);
    expect(document.documentElement.getAttribute('data-theme')).toBe('frost');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#FF6210');

    fireEvent.click(screen.getByTestId('theme-mode-toggle'));
    expect(document.documentElement.getAttribute('data-theme')).toBe('graphite');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#B8F514');

    fireEvent.click(screen.getByTestId('accent-picker-toggle'));
    expect(screen.getByTestId('accent-picker-popover')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('accent-opt-steel'));
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#9CA3AF');

    fireEvent.click(screen.getByTestId('accent-picker-toggle'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('accent-picker-popover')).toBeNull();
  });

  it('AuthLockStage3D alterna cadeado 3D fosco com anel circular para selo verificado', () => {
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

  it('OverviewChart alterna entre halftone (dots), ridgelines (breakdown) e skyline (bars) com rockers LED', () => {
    const db = createBlankDb();
    seedDemoDb(db);

    const Harness: React.FC = () => {
      const [mode, setMode] = useState<ChartMode>('dots');
      return <OverviewChart db={db} period="7d" mode={mode} onModeChange={setMode} />;
    };

    render(<Harness />);
    expect(screen.getByTestId('overview-chart-canvas')).toHaveAttribute('data-chart-mode', 'dots');

    fireEvent.click(screen.getByTestId('chart-mode-spline'));
    expect(screen.getByTestId('overview-chart-canvas')).toHaveAttribute('data-chart-mode', 'spline');
    expect(screen.getByTestId('chart-spline')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('chart-mode-breakdown'));
    expect(screen.getByTestId('overview-chart-canvas')).toHaveAttribute('data-chart-mode', 'breakdown');
    expect(screen.getByTestId('chart-ridgelines')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('chart-mode-bars'));
    expect(screen.getByTestId('overview-chart-canvas')).toHaveAttribute('data-chart-mode', 'bars');
    expect(screen.getByTestId('chart-skyline')).toBeInTheDocument();
  });

  it('ClayRadialGauge renderiza porcentagem segura e rótulo central', () => {
    render(<ClayRadialGauge percent={76} valueLabel="76%" caption="aprovados" />);
    expect(screen.getByTestId('clay-radial-gauge')).toHaveAttribute('aria-label', '76% — aprovados');
    expect(screen.getByText('76%')).toBeInTheDocument();
    expect(screen.getByText('aprovados')).toBeInTheDocument();
  });
});
