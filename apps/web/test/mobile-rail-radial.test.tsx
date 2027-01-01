import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import {
  DollarSign,
  Kanban,
  LayoutDashboard,
  Package,
  Settings,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RadialCommandHub } from '../src/components/navigation/RadialCommandHub.js';
import { ThemeSwitcher } from '../src/components/layout/ThemeSwitcher.js';
import {
  SidebarNav,
  type SidebarLiveCounts,
  type SidebarNavItem,
  type SidebarQuickSummary,
} from '../src/components/layout/SidebarNav.js';
import { QuoteSummarySidebar } from '../src/components/orders/QuoteSummarySidebar.js';
import { createBlankDb, seedDemoDb } from '../src/domain/seed.js';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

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
  financeOverdueCount: 3,
  financePayableOpenCount: 2,
  financeReceivableOpenCount: 7,
  auditIntegrityOk: false,
  auditAlertCount: 1,
  usersPendingCount: 2,
  clientsIncompleteCount: 4,
  lowStockCount: 3,
  quotesCount: 4,
  inProdCount: 8,
};

describe('Mobile UI fixes: Radial, ThemeSwitcher, SidebarNav, QuoteSummarySidebar', () => {
  it('RadialCommandHub exibe strip horizontal de sub-ações no mobile e oculta atalho Shift+Tab no gatilho', async () => {
    const db = createBlankDb();
    seedDemoDb(db);
    const onNavigate = vi.fn();

    render(
      <RadialCommandHub
        db={db}
        allowedMods="*"
        alertCount={2}
        activeTab="overview"
        disabled={false}
        onNavigate={onNavigate}
        onOpenSearch={vi.fn()}
        onNewQuote={vi.fn()}
      />,
    );

    const trigger = screen.getByTestId('radial-hub-trigger');
    expect(trigger.className).toContain('right-3');
    expect(trigger.className).toContain('md:left-1/2');
    expect(trigger.className).toContain('bottom-[max(5.25rem,calc(env(safe-area-inset-bottom)+4.85rem))]');

    const kbd = within(trigger).getByText('Shift+Tab');
    expect(kbd.className).toContain('hidden');
    expect(kbd.className).toContain('md:inline');

    fireEvent.click(trigger);
    fireEvent.mouseEnter(screen.getByTestId('radial-wedge-relatorios'));

    const mobileStrip = screen.getByTestId('radial-mobile-subactions');
    expect(mobileStrip.className).toContain('flex');
    expect(mobileStrip.className).toContain('sm:hidden');

    const desktopPill = screen.getByTestId('radial-subaction-rep-go');
    expect(desktopPill.className).toContain('hidden');
    expect(desktopPill.className).toContain('sm:block');

    const hint = screen.getByText(/Passe ou use as setas/i);
    expect(hint.className).toContain('hidden');
    expect(hint.className).toContain('sm:inline');

    const activeLabel = screen.getByText('Relatórios');
    expect(activeLabel.className).toContain('truncate');
    expect(activeLabel.style.maxWidth).toBe('68px');

    fireEvent.click(screen.getByTestId('radial-mobile-subaction-rep-aud'));
    await vi.waitFor(() => {
      expect(onNavigate).toHaveBeenCalledWith('auditoria');
    });
  });

  it('ThemeSwitcher ancora popover à esquerda no mobile dentro da largura da viewport', () => {
    render(<ThemeSwitcher />);

    fireEvent.click(screen.getByTestId('accent-picker-toggle'));
    const popover = screen.getByTestId('accent-picker-popover');
    expect(popover.className).toContain('left-0');
    expect(popover.className).toContain('sm:left-auto');
    expect(popover.className).toContain('sm:right-0');
    expect(popover.className).toContain('max-w-[calc(100vw-1.5rem)]');
    expect(popover.className).toContain('[transform-origin:top_left]');
    expect(popover.className).toContain('sm:[transform-origin:top_right]');
  });

  it('SidebarNav posiciona botão > acima do avatar Y e abre aba morphing com abas Todos/Atenção', async () => {
    const onSelectTab = vi.fn();
    const menuRef = React.createRef<HTMLDivElement>();

    render(
      <SidebarNav
        activeTab="financeiro"
        onSelectTab={onSelectTab}
        visibleNav={NAV_FIXTURE}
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
    );

    const aside = screen.getByLabelText('Barra lateral de navegação');
    expect(aside).toHaveAttribute('data-sidebar-state', 'collapsed');
    expect(screen.queryByTestId('rail-sector-peek-toggle')).toBeNull();

    const toggle = screen.getByTestId('rail-quick-summary-toggle');
    const avatarBtn = screen.getByRole('button', { name: 'Yuri' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('data-placement', 'above-user');
    expect(Boolean(toggle.compareDocumentPosition(avatarBtn) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(menuRef.current?.contains(toggle)).toBe(true);
    expect(screen.getByTestId('rail-summary-urgent-dot')).toBeInTheDocument();

    const sectors = [
      'financeiro',
      'auditoria',
      'ajustes',
      'clientes',
      'almox',
      'kanban',
    ] as const;

    for (const sector of sectors) {
      fireEvent.click(toggle);
      const popover = await screen.findByTestId('rail-quick-summary-popover');
      expect(popover).toHaveTextContent('Resumo de Pendências');
      fireEvent.click(within(popover).getByTestId(`rail-summary-item-${sector}`));
      expect(onSelectTab).toHaveBeenCalledWith(sector);
      await vi.waitFor(() => {
        expect(screen.queryByTestId('rail-quick-summary-popover')).toBeNull();
      });
    }

    fireEvent.click(toggle);
    const openPanel = await screen.findByTestId('rail-quick-summary-popover');
    fireEvent.click(within(openPanel).getByTestId('rail-summary-tab-attention'));
    expect(within(openPanel).queryByTestId('rail-summary-item-kanban')).toBeNull();
    expect(within(openPanel).getByTestId('rail-summary-item-financeiro')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    await vi.waitFor(() => {
      expect(screen.queryByTestId('rail-quick-summary-popover')).toBeNull();
    });

    fireEvent.click(toggle);
    await screen.findByTestId('rail-quick-summary-popover');
    fireEvent.mouseDown(document.body);
    await vi.waitFor(() => {
      expect(screen.queryByTestId('rail-quick-summary-popover')).toBeNull();
    });
  });

  it('QuoteSummarySidebar usa linguagem simples sem TELEMETRIA, LIVE ou RKW', () => {
    const { container } = render(
      <QuoteSummarySidebar
        totals={{ subCents: 100000, totalCents: 100000, custoCents: 40000, margem: 60 }}
        warnings={[]}
        desconto={0}
        onChangeDesconto={vi.fn()}
        freteReais="0"
        onChangeFreteReais={vi.fn()}
        condicao="avista"
        onChangeCondicao={vi.fn()}
        formaPagamento="Pix"
        onChangeFormaPagamento={vi.fn()}
        prazoDias={5}
        onChangePrazoDias={vi.fn()}
        expectativaEntrega=""
        onChangeExpectativaEntrega={vi.fn()}
        prioridade="normal"
        onChangePrioridade={vi.fn()}
        entregaTipo="retirada"
        onChangeEntregaTipo={vi.fn()}
        obs=""
        onChangeObs={vi.fn()}
      />,
    );

    expect(container.textContent).toContain('RESUMO · PROPOSTA');
    expect(container.textContent).toContain('AO VIVO');
    expect(container.textContent).not.toMatch(/TELEMETRIA/i);
    expect(container.textContent).not.toMatch(/\bLIVE\b/);
    expect(container.textContent).not.toMatch(/\bRKW\b/i);

    fireEvent.click(screen.getByRole('button', { name: /Análise de custo e lucro interno/i }));
    expect(container.textContent).toContain('Preço mínimo (sem prejuízo)');
    expect(container.textContent).not.toMatch(/\bRKW\b/i);
  });
});
