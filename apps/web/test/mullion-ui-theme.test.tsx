import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { AuthLockStage3D } from '../src/components/auth/AuthLockStage3D.js';
import { OverviewChart, type ChartMode } from '../src/components/charts/OverviewChart.js';
import { ThemeSwitcher } from '../src/components/layout/ThemeSwitcher.js';
import { createBlankDb, seedDemoDb } from '../src/domain/seed.js';
import {
  applyThemeToDocument,
  isValidHexColor,
  loadThemePreferences,
  resolveAccentColors,
  THEME_STORAGE_KEY,
} from '../src/store/useTheme.js';

describe('Mullion Neo-Industrial Theme, 3D Auth Stage & Polymorphic Chart (TDD)', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  it('valida cores hex, resolve presets de accent e aplica data-theme frost/graphite no documento', () => {
    expect(isValidHexColor('#C4F82A')).toBe(true);
    expect(isValidHexColor('#123')).toBe(false);
    expect(isValidHexColor('invalid')).toBe(false);

    const defaults = loadThemePreferences();
    expect(defaults.mode).toBe('frost');
    expect(defaults.accentPreset).toBe('lime');

    const mint = resolveAccentColors({ mode: 'graphite', accentPreset: 'mint', customHex: '#C4F82A' });
    expect(mint.hex).toBe('#34D399');

    const customDark = resolveAccentColors({ mode: 'frost', accentPreset: 'custom', customHex: '#1E293B' });
    expect(customDark.hex).toBe('#1E293B');
    expect(customDark.ink).toBe('#F5F7FA');

    const customLight = resolveAccentColors({ mode: 'graphite', accentPreset: 'custom', customHex: '#FEF08A' });
    expect(customLight.ink).toBe('#111315');

    const invalidCustomFallback = resolveAccentColors({ mode: 'frost', accentPreset: 'custom', customHex: 'bad' });
    expect(invalidCustomFallback.hex).toBe('#C4F82A');

    applyThemeToDocument({ mode: 'graphite', accentPreset: 'periwinkle', customHex: '#C4F82A' });
    expect(document.documentElement.getAttribute('data-theme')).toBe('graphite');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#818CF8');

    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({ mode: 'graphite', accentPreset: 'amber', customHex: '#FF7AD9' }));
    const loaded = loadThemePreferences();
    expect(loaded.mode).toBe('graphite');
    expect(loaded.accentPreset).toBe('amber');
    expect(loaded.customHex).toBe('#FF7AD9');
  });

  it('ThemeSwitcher alterna Frost <-> Graphite, aplica accent Mint e cor personalizada', () => {
    render(<ThemeSwitcher />);
    expect(document.documentElement.getAttribute('data-theme')).toBe('frost');

    fireEvent.click(screen.getByTestId('theme-mode-toggle'));
    expect(document.documentElement.getAttribute('data-theme')).toBe('graphite');

    fireEvent.click(screen.getByTestId('accent-picker-toggle'));
    expect(screen.getByTestId('accent-picker-popover')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('accent-opt-mint'));
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#34D399');

    fireEvent.click(screen.getByTestId('accent-picker-toggle'));
    fireEvent.change(screen.getByLabelText(/Cor personalizada em hexadecimal/i), { target: { value: '#ff7ad9' } });
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#FF7AD9');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('accent-picker-popover')).toBeNull();
  });

  it('AuthLockStage3D alterna cadeado 3D fosco para selo circular verde verificado', () => {
    const { rerender } = render(<AuthLockStage3D verified={false} isDark={false} companyName="Rondotanques" />);
    expect(screen.getByTestId('auth-3d-stage')).toHaveAttribute('data-verified', 'false');
    expect(screen.getByText('ACESSO SEGURO')).toBeInTheDocument();

    rerender(<AuthLockStage3D verified={true} isDark={true} companyName="Rondotanques" />);
    expect(screen.getByTestId('auth-3d-stage')).toHaveAttribute('data-verified', 'true');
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
