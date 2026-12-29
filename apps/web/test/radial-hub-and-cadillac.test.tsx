import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  buildRadialHubItems,
  computeAnnularWedgePath,
  polarToCartesian,
} from '../src/domain/radialHub.js';
import { createBlankDb, seedDemoDb } from '../src/domain/seed.js';
import { RadialCommandHub } from '../src/components/navigation/RadialCommandHub.js';

describe('Radial Command Hub (Shift+Tab) & Cadillac/Lunar Design System (TDD)', () => {
  it('calcula coordenadas polares, arcos SVG e itens filtrados por RBAC com contagens reais do ERP', () => {
    const pt = polarToCartesian(200, 200, 100, 0);
    expect(pt.x).toBeCloseTo(200, 2);
    expect(pt.y).toBeCloseTo(100, 2);

    const path = computeAnnularWedgePath(200, 200, 80, 140, 0, 45);
    expect(path).toContain('M ');
    expect(path).toContain('A 140 140');
    expect(path).toContain('A 80 80');
    expect(path).toContain('Z');

    const db = createBlankDb();
    seedDemoDb(db);

    const adminItems = buildRadialHubItems(db, '*', 3);
    expect(adminItems).toHaveLength(8);
    expect(adminItems.some((i) => i.id === 'ajustes')).toBe(true);
    expect(adminItems.find((i) => i.id === 'alertas')?.metricValue).toBe('3');
    expect(adminItems.every((i) => i.subActions.length >= 2)).toBe(true);

    // Operador só enxerga módulos permitidos no RBAC
    const opItems = buildRadialHubItems(db, ['overview', 'kanban', 'clientes'], 0);
    expect(opItems.map((i) => i.id)).toEqual(['overview', 'kanban', 'clientes']);
  });

  it('abre e fecha o dial radial via cápsula flutuante, Shift+Tab e Esc, e navega para módulos e sub-ações', () => {
    const db = createBlankDb();
    seedDemoDb(db);
    const onNavigate = vi.fn();
    const onOpenSearch = vi.fn();
    const onNewQuote = vi.fn();

    render(
      <RadialCommandHub
        db={db}
        allowedMods="*"
        alertCount={2}
        activeTab="overview"
        disabled={false}
        onNavigate={onNavigate}
        onOpenSearch={onOpenSearch}
        onNewQuote={onNewQuote}
      />,
    );

    const trigger = screen.getByTestId('radial-hub-trigger');
    expect(trigger).toBeInTheDocument();
    expect(screen.queryByTestId('radial-hub-dialog')).toBeNull();

    // 1. Abre clicando na cápsula flutuante
    fireEvent.click(trigger);
    expect(screen.getByTestId('radial-hub-dialog')).toBeInTheDocument();

    // 2. Seleciona uma pétala e verifica exibição das sub-ações externas
    const kanbanWedge = screen.getByTestId('radial-wedge-kanban');
    fireEvent.mouseEnter(kanbanWedge);
    expect(screen.getByTestId('radial-subaction-kanban-new')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('radial-subaction-kanban-new'));
    expect(onNewQuote).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('radial-hub-dialog')).toBeNull();

    // 3. Abre por atalho Shift+Tab no workspace
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(screen.getByTestId('radial-hub-dialog')).toBeInTheDocument();

    // 4. Navega com tecla ArrowRight e fecha com Esc
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('radial-hub-dialog')).toBeNull();

    // 5. Não sequestra Shift+Tab quando o foco está em um campo <input>
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    fireEvent.keyDown(input, { key: 'Tab', shiftKey: true, bubbles: true });
    expect(screen.queryByTestId('radial-hub-dialog')).toBeNull();
    input.remove();

    // 6. Clica direto no módulo Buscar (Search sub-action)
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    fireEvent.click(screen.getByTestId('radial-wedge-overview'));
    expect(onNavigate).toHaveBeenCalledWith('overview');
  });
});
