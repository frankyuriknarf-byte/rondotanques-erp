import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { DollarSign, Kanban, LayoutDashboard, Package, Settings, ShieldCheck, Users } from 'lucide-react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SidebarNav,
  type SidebarLiveCounts,
  type SidebarNavItem,
  type SidebarQuickSummary,
} from '../src/components/layout/SidebarNav.js';

afterEach(cleanup);

const NAV_FIXTURE: SidebarNavItem[] = [
  { id: 'overview', label: 'Visão Geral', group: 'workspace', icon: LayoutDashboard },
  { id: 'kanban', label: 'Fluxo', group: 'workspace', icon: Kanban },
  { id: 'financeiro', label: 'Financeiro', group: 'workspace', icon: DollarSign },
  { id: 'clientes', label: 'Clientes', group: 'controle', icon: Users },
  { id: 'almox', label: 'Almoxarifado', group: 'controle', icon: Package },
  { id: 'auditoria', label: 'Auditoria', group: 'controle', icon: ShieldCheck },
  { id: 'ajustes', label: 'Ajustes', group: 'controle', icon: Settings },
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

const QUICK_SUMMARY: SidebarQuickSummary = {
  financeOverdueCount: 2,
  financePayableOpenCount: 3,
  financeReceivableOpenCount: 7,
  auditIntegrityOk: false,
  auditAlertCount: 1,
  usersPendingCount: 1,
  clientsIncompleteCount: 4,
  lowStockCount: 2,
  quotesCount: 4,
  inProdCount: 8,
};

function renderSidebar(activeTab = 'financeiro', onSelectTab = vi.fn(), visibleNav = NAV_FIXTURE) {
  const menuRef = React.createRef<HTMLDivElement>();
  return {
    menuRef,
    ...render(
      <SidebarNav
        activeTab={activeTab}
        onSelectTab={onSelectTab}
        visibleNav={visibleNav}
        counts={COUNTS}
        quickSummary={QUICK_SUMMARY}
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
    ),
  };
}

describe('SidebarNav botão > centralizado no avatar e Resumo de Pendências', () => {
  it('mantém a barra recolhida e ancora um único botão > diretamente ao lado do avatar', () => {
    const { menuRef } = renderSidebar('financeiro');

    const aside = screen.getByLabelText('Barra lateral de navegação');
    expect(aside).toHaveAttribute('data-sidebar-state', 'collapsed');
    expect(screen.queryByTestId('rail-sector-peek-toggle')).not.toBeInTheDocument();

    const toggles = screen.getAllByTestId('rail-quick-summary-toggle');
    expect(toggles).toHaveLength(1);
    expect(toggles[0]).toHaveAttribute('aria-expanded', 'false');
    expect(toggles[0]).toHaveAttribute('aria-label', 'Expandir resumo de pendências');
    expect(menuRef.current?.contains(toggles[0] as Node)).toBe(true);
    expect(screen.queryByTestId('rail-quick-summary-popover')).not.toBeInTheDocument();
  });

  it('abre Resumo de Pendências com contadores reais e fecha com clique fora ou Escape', async () => {
    const onSelectTab = vi.fn();
    renderSidebar('financeiro', onSelectTab);

    const toggle = screen.getByTestId('rail-quick-summary-toggle');
    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const panel = await screen.findByTestId('rail-quick-summary-popover');
    expect(panel).toHaveTextContent('Resumo de Pendências');
    expect(panel).toHaveTextContent('2 vencido(s) · 3 a pagar · 7 em aberto');
    expect(panel).toHaveTextContent('Divergência na cadeia');
    expect(panel).toHaveTextContent('4 cadastro(s) incompleto(s)');

    fireEvent.click(within(panel).getByTestId('rail-summary-item-auditoria'));
    expect(onSelectTab).toHaveBeenCalledWith('auditoria');
    await waitFor(() => {
      expect(screen.queryByTestId('rail-quick-summary-popover')).not.toBeInTheDocument();
    });

    fireEvent.click(toggle);
    await screen.findByTestId('rail-quick-summary-popover');
    fireEvent.mouseDown(document.body);
    await waitFor(() => {
      expect(screen.queryByTestId('rail-quick-summary-popover')).not.toBeInTheDocument();
    });

    fireEvent.click(toggle);
    await screen.findByTestId('rail-quick-summary-popover');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByTestId('rail-quick-summary-popover')).not.toBeInTheDocument();
    });
  });

  it('respeita RBAC filtrando setores ocultos e mantém DESIGN.md compatível com Stitch', () => {
    const operadorNav = NAV_FIXTURE.filter((item) => item.id === 'kanban' || item.id === 'almox');
    renderSidebar('kanban', vi.fn(), operadorNav);

    fireEvent.click(screen.getByTestId('rail-quick-summary-toggle'));
    const panel = screen.getByTestId('rail-quick-summary-popover');
    expect(within(panel).getByTestId('rail-summary-item-kanban')).toBeInTheDocument();
    expect(within(panel).getByTestId('rail-summary-item-almox')).toBeInTheDocument();
    expect(within(panel).queryByTestId('rail-summary-item-financeiro')).not.toBeInTheDocument();
    expect(within(panel).queryByTestId('rail-summary-item-auditoria')).not.toBeInTheDocument();

    const designMdPath = path.resolve(import.meta.dirname, '../../../.stitch/DESIGN.md');
    expect(fs.existsSync(designMdPath)).toBe(true);
    const content = fs.readFileSync(designMdPath, 'utf8');
    expect(content).toContain('name: Rondotanques One Clay');
    expect(content).toContain("primary: '#f26419'");
    expect(content).toContain("tertiary: '#a8e818'");
  });
});
