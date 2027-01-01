import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DollarSign, Kanban, LayoutDashboard, Users } from 'lucide-react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SidebarNav, type SidebarLiveCounts, type SidebarNavItem } from '../src/components/layout/SidebarNav.js';

afterEach(cleanup);

const NAV_FIXTURE: SidebarNavItem[] = [
  { id: 'overview', label: 'Visão Geral', group: 'workspace', icon: LayoutDashboard },
  { id: 'kanban', label: 'Fluxo', group: 'workspace', icon: Kanban },
  { id: 'financeiro', label: 'Financeiro', group: 'workspace', icon: DollarSign },
  { id: 'clientes', label: 'Clientes', group: 'controle', icon: Users },
];

const COUNTS: SidebarLiveCounts = {
  activeOrders: 12,
  quotes: 4,
  inProd: 8,
  lowStock: 2,
  alertCount: 5,
  criticalCount: 1,
  clients: 28,
  materials: 14,
  receivableOpen: 7,
  auditCount: 41,
};

function renderSidebar(activeTab = 'financeiro', onSelectTab = vi.fn()) {
  const menuRef = React.createRef<HTMLDivElement>();
  return render(
    <SidebarNav
      activeTab={activeTab}
      onSelectTab={onSelectTab}
      visibleNav={NAV_FIXTURE}
      counts={COUNTS}
      companyName="Rondotanques"
      user={{
        id: 'u1',
        codigo: 'USR-0001',
        login: 'admin',
        nome: 'Yuri',
        perfil: 'admin',
        ativo: true,
      }}
      onLogout={vi.fn()}
      userMenuOpen={false}
      setUserMenuOpen={vi.fn()}
      menuRef={menuRef}
    />,
  );
}

describe('SidebarNav expansão opcional de um único setor', () => {
  it('mantém a barra recolhida e exibe apenas um botão lateral para o setor selecionado', () => {
    renderSidebar('financeiro');

    const aside = screen.getByLabelText('Barra lateral de navegação');
    expect(aside).toHaveAttribute('data-sidebar-state', 'collapsed');

    const toggles = screen.getAllByTestId('rail-sector-peek-toggle');
    expect(toggles).toHaveLength(1);
    expect(toggles[0]).toHaveAttribute('aria-expanded', 'false');
    expect(toggles[0]).toHaveAttribute('aria-label', 'Expandir somente Financeiro');
    expect(screen.queryByTestId('rail-sector-popover')).not.toBeInTheDocument();
  });

  it('expande apenas o setor selecionado com métricas ao vivo e recolhe com Escape ou clique fora', () => {
    renderSidebar('financeiro');

    const toggle = screen.getByTestId('rail-sector-peek-toggle');
    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const panel = screen.getByTestId('rail-sector-popover');
    expect(panel).toHaveAttribute('data-sector-id', 'financeiro');
    expect(panel).toHaveTextContent('Financeiro');
    expect(panel).toHaveTextContent('7');
    expect(panel).toHaveTextContent('Em aberto');
    expect(panel).toHaveTextContent('5');
    expect(panel).toHaveTextContent('Alertas');
    expect(panel).not.toHaveTextContent('Clientes');

    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId('rail-sector-popover')).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(screen.getByTestId('rail-sector-popover')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('rail-sector-popover')).not.toBeInTheDocument();
  });

  it('permite fixar o cartão do setor selecionado e gera DESIGN.md compatível com Stitch', () => {
    const { rerender } = renderSidebar('kanban');
    fireEvent.click(screen.getByTestId('rail-sector-peek-toggle'));

    const pinBtn = screen.getByTestId('rail-sector-pin-btn');
    fireEvent.click(pinBtn);
    expect(pinBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('rail-sector-popover')).toHaveAttribute('data-pinned', 'true');

    // Clique fora com setor fixado não fecha
    fireEvent.mouseDown(document.body);
    expect(screen.getByTestId('rail-sector-popover')).toBeInTheDocument();

    // Trocar de setor fecha expansão não fixada no novo setor
    const menuRef = React.createRef<HTMLDivElement>();
    rerender(
      <SidebarNav
        activeTab="clientes"
        onSelectTab={vi.fn()}
        visibleNav={NAV_FIXTURE}
        counts={COUNTS}
        companyName="Rondotanques"
        user={{
          id: 'u1',
          codigo: 'USR-0001',
          login: 'admin',
          nome: 'Yuri',
          perfil: 'admin',
          ativo: true,
        }}
        onLogout={vi.fn()}
        userMenuOpen={false}
        setUserMenuOpen={vi.fn()}
        menuRef={menuRef}
      />,
    );
    expect(screen.getByTestId('rail-sector-peek-toggle')).toHaveAttribute(
      'aria-label',
      'Expandir somente Clientes',
    );
    expect(screen.queryByTestId('rail-sector-popover')).not.toBeInTheDocument();

    const designMdPath = path.resolve(import.meta.dirname, '../../../.stitch/DESIGN.md');
    expect(fs.existsSync(designMdPath)).toBe(true);
    const content = fs.readFileSync(designMdPath, 'utf8');
    expect(content).toContain('name: Rondotanques One Clay');
    expect(content).toContain("primary: '#f26419'");
    expect(content).toContain("tertiary: '#a8e818'");
  });
});
