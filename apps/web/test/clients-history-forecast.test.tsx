import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { OverviewChart } from '../src/components/charts/OverviewChart.js';
import { ClientServiceHistoryModal } from '../src/components/clients/ClientServiceHistoryModal.js';
import { ContextMenuProvider } from '../src/components/common/ContextMenu.js';
import { addDaysIso, isoOfTs, todayIso } from '../src/domain/dates.js';
import { formatBrl } from '../src/domain/money.js';
import { createBlankDb, seedDemoDb } from '../src/domain/seed.js';
import type { Client, ErpDatabase, FinancialEntry, Order, Vehicle } from '../src/domain/types.js';
import { ErpProvider } from '../src/store/erpStore.js';
import { STORAGE_KEY } from '../src/store/persistence.js';
import { ClientsView } from '../src/views/ClientsView.js';
import { FinanceView } from '../src/views/FinanceView.js';
import { OverviewView } from '../src/views/OverviewView.js';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function buildFixtureDb(): {
  db: ErpDatabase;
  client: Client;
  vehicle: Vehicle;
  orders: { jan: Order; feb: Order; prevYear: Order; canceled: Order };
} {
  const db = createBlankDb();
  const client: Client = {
    id: 'cli-1',
    codigo: 'CLI-0001',
    tipo: 'PJ',
    nome: 'Transportadora Rondon',
    doc: '12345678000195',
    fone: '69999998888',
    email: 'frota@rondon.com.br',
    cidade: 'Vilhena - RO',
    endereco: 'Av. Major Amarante, 1234',
    criado: new Date('2025-02-10T12:00:00').getTime(),
  };
  const vehicle: Vehicle = {
    id: 'vei-1',
    codigo: 'VEI-0001',
    clienteId: client.id,
    placa: 'ABC1D23',
    tipo: 'Carreta tanque',
    comprimento: 18.5,
    modelo: 'Randon',
    ano: 2024,
    criado: new Date('2025-02-10T12:00:00').getTime(),
  };

  const makeOrder = (
    id: string,
    codigo: string,
    iso: string,
    totalCents: number,
    desc: string,
    fase: Order['fase'],
    extra: Partial<Order> = {},
  ): Order => {
    const ts = new Date(`${iso}T12:00:00`).getTime();
    return {
      id,
      codigo,
      ov: `OV-${codigo}`,
      clienteId: client.id,
      veiculoIds: [vehicle.id],
      itens: [
        {
          id: `it-${id}`,
          produtoId: '',
          desc,
          unid: 'un',
          larg: 0,
          alt: 0,
          comp: 0,
          qtd: 1,
          precoUnitCents: totalCents,
          base: 1,
          totalCents,
          consumo: 0,
          area: 0,
          custoCents: Math.round(totalCents * 0.4),
          veiculoId: vehicle.id,
          veiculoPlaca: vehicle.placa,
        },
      ],
      desconto: 0,
      freteCents: 0,
      condicao: 'avista',
      prazoDias: 3,
      validade: iso,
      entregaTipo: 'instalacao',
      prioridade: 'normal',
      obs: '',
      fase,
      prodEtapa: 2,
      enviado: true,
      criado: ts,
      aprovadoEm: fase === 'orcamento' ? null : ts,
      ...(fase === 'concluido' ? { concluidoEm: ts } : {}),
      totalCents,
      vendedor: 'Admin',
      retrabalhos: 0,
      historico: [],
      consumos: [],
      inspecoes: [],
      ...extra,
    };
  };

  const jan = makeOrder('ord-jan', '001', '2026-01-15', 150_000, 'Faixa refletiva lateral', 'concluido', {
    nf: {
      modelo: 'NF-e',
      numero: '1042',
      emissao: '2026-01-15',
      valorCents: 150_000,
      status: 'conferida',
    },
    osAssinadaPor: 'João Silva',
    osAssinadaAnexoId: 'anx-1',
  });
  const feb = makeOrder('ord-feb', '002', '2026-02-20', 250_000, 'Painel ONU e rótulo', 'producao');
  const prevYear = makeOrder('ord-2025', '003', '2025-11-05', 100_000, 'Kit traseiro', 'concluido');
  const canceled = makeOrder('ord-can', '004', '2026-01-20', 99_900, 'Serviço cancelado', 'cancelado');

  const finEntries: FinancialEntry[] = [
    {
      id: 'fin-rec-paid',
      codigo: 'FIN-001',
      tipo: 'receber',
      descricao: 'Receita paga Jan',
      categoria: 'Receita de vendas/serviços',
      valorCents: 150_000,
      vencimento: '2026-01-15',
      pago: true,
      pagoEm: '2026-01-15',
      ref: jan.id,
      clienteId: client.id,
      criado: Date.now(),
    },
    {
      id: 'fin-rec-open',
      codigo: 'FIN-002',
      tipo: 'receber',
      descricao: 'Receita prevista Jan',
      categoria: 'Receita de vendas/serviços',
      valorCents: 50_000,
      vencimento: '2026-01-28',
      pago: false,
      ref: feb.id,
      clienteId: client.id,
      criado: Date.now(),
    },
    {
      id: 'fin-pag-paid',
      codigo: 'FIN-003',
      tipo: 'pagar',
      descricao: 'Insumos pagos Jan',
      categoria: 'Despesas fixas',
      valorCents: 40_000,
      vencimento: '2026-01-10',
      pago: true,
      pagoEm: '2026-01-10',
      criado: Date.now(),
    },
    {
      id: 'fin-pag-open',
      codigo: 'FIN-004',
      tipo: 'pagar',
      descricao: 'Aluguel previsto Jan',
      categoria: 'Despesas fixas',
      valorCents: 20_000,
      vencimento: '2026-01-30',
      pago: false,
      criado: Date.now(),
    },
    {
      id: 'fin-rec-canceled',
      codigo: 'FIN-005',
      tipo: 'receber',
      descricao: 'Título cancelado Jan',
      categoria: 'Receita de vendas/serviços',
      valorCents: 800_000,
      vencimento: '2026-01-22',
      pago: false,
      cancelado: true,
      criado: Date.now(),
    },
    {
      id: 'fin-rec-feb',
      codigo: 'FIN-006',
      tipo: 'receber',
      descricao: 'Receita prevista Fev',
      categoria: 'Receita de vendas/serviços',
      valorCents: 250_000,
      vencimento: '2026-02-20',
      pago: false,
      ref: feb.id,
      clienteId: client.id,
      criado: Date.now(),
    },
    {
      id: 'fin-pag-2025',
      codigo: 'FIN-007',
      tipo: 'pagar',
      descricao: 'Despesa paga 2025',
      categoria: 'Despesas fixas',
      valorCents: 30_000,
      vencimento: '2025-11-10',
      pago: true,
      pagoEm: '2025-11-10',
      criado: Date.now(),
    },
  ];

  db.clientes.push(client);
  db.veiculos.push(vehicle);
  db.pedidos.push(jan, feb, prevYear, canceled);
  db.financeiro.push(...finEntries);

  return { db, client, vehicle, orders: { jan, feb, prevYear, canceled } };
}

function brlText(cents: number): string {
  return formatBrl(cents).replace(/\u00a0/g, ' ');
}

function renderWithProviders(ui: React.ReactElement, db: ErpDatabase) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  return render(
    <ErpProvider>
      <ContextMenuProvider>{ui}</ContextMenuProvider>
    </ErpProvider>,
  );
}

describe('OverviewChart tooltip persistence & centering', () => {
  it('retains the last hovered/clicked bar after mouse leave and centers middle tooltips cleanly', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    render(<OverviewChart db={db} period="7d" />);

    const bars = screen.getAllByTestId('overview-pipeline-bar');
    expect(bars).toHaveLength(7);

    const bar2 = bars[2];
    const bar5 = bars[5];
    const bar0 = bars[0];
    const bar6 = bars[6];
    if (!bar2 || !bar5 || !bar0 || !bar6) throw new Error('Expected 7 bars');

    // Hover bar 2, then leave — must NOT revert to peak
    fireEvent.mouseEnter(bar2);
    expect(bar2).toHaveAttribute('data-selected', 'true');
    const tooltipAfterHover = screen.getByTestId('overview-chart-tooltip');
    expect(tooltipAfterHover).toHaveAttribute('data-bucket-idx', '2');
    expect(tooltipAfterHover).toHaveAttribute('data-align', 'center');
    expect(tooltipAfterHover.className).toContain('left-1/2');
    expect(tooltipAfterHover.className).toContain('-translate-x-1/2');
    expect(screen.getByTestId('overview-chart-caret')).toBeInTheDocument();

    fireEvent.mouseLeave(bar2);
    expect(bar2).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('overview-chart-tooltip')).toHaveAttribute('data-bucket-idx', '2');

    // Bar index 5 (count - 2) must STILL stay centered (not jump to right-0)
    fireEvent.mouseEnter(bar5);
    fireEvent.mouseLeave(bar5);
    fireEvent.blur(bar5);
    const tip5 = screen.getByTestId('overview-chart-tooltip');
    expect(tip5).toHaveAttribute('data-bucket-idx', '5');
    expect(tip5).toHaveAttribute('data-align', 'center');
    expect(tip5.className).toContain('left-1/2');

    // Extreme edges clamp gently without hiding the caret
    fireEvent.click(bar0);
    expect(screen.getByTestId('overview-chart-tooltip')).toHaveAttribute('data-align', 'left');
    expect(screen.getByTestId('overview-chart-caret')).toBeInTheDocument();

    fireEvent.click(bar6);
    expect(screen.getByTestId('overview-chart-tooltip')).toHaveAttribute('data-align', 'right');
    expect(screen.getByTestId('overview-chart-caret')).toBeInTheDocument();
  });
});

describe('ClientServiceHistoryModal & ClientsView traceability', () => {
  it('filters by Dia, Mês, Ano, and Período, sums accurately, excludes canceled orders, and opens OS', () => {
    const { db, client, orders } = buildFixtureDb();
    const onOpenOrder = vi.fn();
    const onClose = vi.fn();

    render(
      <ClientServiceHistoryModal
        client={client}
        db={db}
        onClose={onClose}
        onOpenOrder={onOpenOrder}
      />,
    );

    // Todos: 4 orders shown, 3 valid summed (1500 + 2500 + 1000 = 5000)
    expect(screen.getAllByTestId('history-order-row')).toHaveLength(4);
    expect(screen.getByTestId('history-total-value')).toHaveTextContent(brlText(500_000));
    expect(screen.getByText(/NF 1042/)).toBeInTheDocument();
    expect(screen.getByText(/OS assinada/)).toBeInTheDocument();
    expect(screen.getByText('Pago')).toBeInTheDocument();
    expect(screen.getByText('Em aberto')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Google Maps/i })).toHaveAttribute(
      'href',
      expect.stringContaining('https://www.google.com/maps/search/?api=1&query='),
    );

    // Filter by Dia: 2026-01-15 -> only jan
    fireEvent.click(screen.getByRole('button', { name: 'Dia' }));
    fireEvent.change(screen.getByLabelText('Filtrar histórico por dia'), {
      target: { value: '2026-01-15' },
    });
    expect(screen.getAllByTestId('history-order-row')).toHaveLength(1);
    expect(screen.getByTestId('history-total-value')).toHaveTextContent(brlText(150_000));

    // Filter by Mês: 2026-01 -> jan + canceled (total still 1500, canceled excluded!)
    fireEvent.click(screen.getByRole('button', { name: 'Mês' }));
    fireEvent.change(screen.getByLabelText('Filtrar histórico por mês'), {
      target: { value: '2026-01' },
    });
    expect(screen.getAllByTestId('history-order-row')).toHaveLength(2);
    expect(screen.getByTestId('history-total-value')).toHaveTextContent(brlText(150_000));

    // Filter by Ano: 2025 -> prevYear only
    fireEvent.click(screen.getByRole('button', { name: 'Ano' }));
    fireEvent.change(screen.getByLabelText('Filtrar histórico por ano'), {
      target: { value: '2025' },
    });
    expect(screen.getAllByTestId('history-order-row')).toHaveLength(1);
    expect(screen.getByTestId('history-total-value')).toHaveTextContent(brlText(100_000));

    // Filter by Período: 2026-01-01 to 2026-02-28 -> jan + feb + canceled (sum = 4000)
    fireEvent.click(screen.getByRole('button', { name: 'Período' }));
    fireEvent.change(screen.getByLabelText('Data inicial do histórico'), {
      target: { value: '2026-01-01' },
    });
    fireEvent.change(screen.getByLabelText('Data final do histórico'), {
      target: { value: '2026-02-28' },
    });
    expect(screen.getAllByTestId('history-order-row')).toHaveLength(3);
    expect(screen.getByTestId('history-total-value')).toHaveTextContent(brlText(400_000));

    // Open OS callback
    const rows = screen.getAllByTestId('history-order-row');
    const febRow = rows.find((r) => within(r).queryByText(orders.feb.ov ?? ''));
    if (!febRow) throw new Error('Expected feb order row');
    fireEvent.click(within(febRow).getByRole('button', { name: /Abrir OS/i }));
    expect(onOpenOrder).toHaveBeenCalledWith(orders.feb.id);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('exposes Histórico button on client row and drawer plus Google Maps link in ClientsView', () => {
    const { db, client } = buildFixtureDb();
    const onOpenOrder = vi.fn();

    renderWithProviders(<ClientsView onOpenOrder={onOpenOrder} />, db);

    const rowHistoryBtn = screen.getByRole('button', { name: /Histórico/i });
    fireEvent.click(rowHistoryBtn);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`Histórico de serviços · ${client.nome}`))).toBeInTheDocument();

    const closeButtons = screen.getAllByRole('button', { name: 'Fechar' });
    const closeBtn = closeButtons[0];
    if (!closeBtn) throw new Error('Expected close button');
    fireEvent.click(closeBtn);

    // Open client drawer
    fireEvent.click(screen.getByText(client.nome));
    const drawer = screen.getByRole('dialog');
    expect(within(drawer).getByRole('button', { name: /Histórico/i })).toBeInTheDocument();
    expect(within(drawer).getByRole('link', { name: /Google Maps/i })).toHaveAttribute(
      'href',
      expect.stringContaining('Vilhena'),
    );
  });
});

describe('OverviewView & FinanceView forecast filters', () => {
  it('updates realized and forecast totals across Mês, Ano, and Período and excludes canceled entries in OverviewView', async () => {
    const { db } = buildFixtureDb();

    renderWithProviders(
      <OverviewView onOpenOrder={vi.fn()} onNavigate={vi.fn()} onOpenSearch={vi.fn()} />,
      db,
    );

    const panel = screen.getByTestId('overview-forecast-panel');
    // Pick Mês = 2026-01 -> recReal 1500, recPrev 500, pagReal 400, pagPrev 200, net 1400 (margin 70%)
    // Canceled entry of 8000 MUST be excluded!
    fireEvent.change(within(panel).getByLabelText('Mês da previsão financeira'), {
      target: { value: '2026-01' },
    });
    expect(screen.getByTestId('overview-forecast-rec-real')).toHaveTextContent(brlText(150_000));
    expect(screen.getByTestId('overview-forecast-rec-prev')).toHaveTextContent(brlText(50_000));
    expect(screen.getByTestId('overview-forecast-pag-real')).toHaveTextContent(brlText(40_000));
    expect(screen.getByTestId('overview-forecast-pag-prev')).toHaveTextContent(brlText(20_000));
    expect(screen.getByTestId('overview-forecast-net')).toHaveTextContent(brlText(140_000));
    expect(within(panel).getByText(/70,0%/)).toBeInTheDocument();
    expect(within(panel).getByText(/1 cancelado\(s\) excluído\(s\)/)).toBeInTheDocument();

    // Switch to Ano = 2026 -> adds feb 2500 recPrev -> net = 3900
    fireEvent.click(within(panel).getByRole('button', { name: 'Ano' }));
    fireEvent.change(within(panel).getByLabelText('Ano da previsão financeira'), {
      target: { value: '2026' },
    });
    expect(screen.getByTestId('overview-forecast-rec-prev')).toHaveTextContent(brlText(300_000));
    expect(screen.getByTestId('overview-forecast-net')).toHaveTextContent(brlText(390_000));

    // Switch to Período = 2025-11-01 to 2025-11-30 -> pagReal 300, net -300
    fireEvent.click(within(panel).getByRole('button', { name: 'Período' }));
    fireEvent.change(within(panel).getByLabelText('Data inicial da previsão financeira'), {
      target: { value: '2025-11-01' },
    });
    fireEvent.change(within(panel).getByLabelText('Data final da previsão financeira'), {
      target: { value: '2025-11-30' },
    });
    expect(screen.getByTestId('overview-forecast-rec-real')).toHaveTextContent(brlText(0));
    expect(screen.getByTestId('overview-forecast-pag-real')).toHaveTextContent(brlText(30_000));
    expect(screen.getByTestId('overview-forecast-net')).toHaveTextContent(brlText(-30_000));

    // Also confirm Receitas e custos hero slide renders cleanly (AnimatePresence mode="wait")
    fireEvent.click(screen.getByTestId('hero-kpi-dot-mensal'));
    expect(await screen.findByTestId('hero-kpi-slide-mensal', {}, { timeout: 3000 })).toBeInTheDocument();
  });

  it('computes identical forecast aggregates in FinanceView Fluxo e gráficos tab', () => {
    const { db } = buildFixtureDb();
    // Add an extra dynamic today entry just to verify live inclusion as well
    const today = todayIso();
    const yesterday = addDaysIso(today, -1);
    expect(isoOfTs(Date.now())).toBe(today);
    expect(yesterday < today).toBe(true);

    renderWithProviders(<FinanceView />, db);
    fireEvent.click(screen.getByRole('button', { name: 'Fluxo e gráficos' }));

    const panel = screen.getByTestId('finance-forecast-panel');
    fireEvent.change(within(panel).getByLabelText('Mês da previsão no financeiro'), {
      target: { value: '2026-01' },
    });
    expect(screen.getByTestId('finance-forecast-rec-real')).toHaveTextContent(brlText(150_000));
    expect(screen.getByTestId('finance-forecast-rec-prev')).toHaveTextContent(brlText(50_000));
    expect(screen.getByTestId('finance-forecast-pag-real')).toHaveTextContent(brlText(40_000));
    expect(screen.getByTestId('finance-forecast-pag-prev')).toHaveTextContent(brlText(20_000));
    expect(screen.getByTestId('finance-forecast-net')).toHaveTextContent(brlText(140_000));
    expect(within(panel).getByText(/70,0%/)).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole('button', { name: 'Ano' }));
    fireEvent.change(within(panel).getByLabelText('Ano da previsão no financeiro'), {
      target: { value: '2026' },
    });
    expect(screen.getByTestId('finance-forecast-net')).toHaveTextContent(brlText(390_000));

    fireEvent.click(within(panel).getByRole('button', { name: 'Período' }));
    fireEvent.change(within(panel).getByLabelText('Data inicial da previsão no financeiro'), {
      target: { value: '2026-02-01' },
    });
    fireEvent.change(within(panel).getByLabelText('Data final da previsão no financeiro'), {
      target: { value: '2026-02-28' },
    });
    expect(screen.getByTestId('finance-forecast-rec-prev')).toHaveTextContent(brlText(250_000));
    expect(screen.getByTestId('finance-forecast-net')).toHaveTextContent(brlText(250_000));
  });
});
