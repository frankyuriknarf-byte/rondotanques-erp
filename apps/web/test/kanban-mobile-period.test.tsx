import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ContextMenuProvider } from '../src/components/common/ContextMenu.js';
import { isoDate } from '../src/domain/dates.js';
import { createBlankDb } from '../src/domain/seed.js';
import type { Client, ErpDatabase, FinancialEntry, Order, Vehicle } from '../src/domain/types.js';
import { ErpProvider } from '../src/store/erpStore.js';
import { STORAGE_KEY } from '../src/store/persistence.js';
import { KanbanView } from '../src/views/KanbanView.js';
import { OverviewView } from '../src/views/OverviewView.js';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
});

function buildBaseDb(): { db: ErpDatabase; client: Client; vehicle: Vehicle } {
  const db = createBlankDb();
  const now = new Date();
  const client: Client = {
    id: 'cli-km',
    codigo: 'CLI-0001',
    tipo: 'PJ',
    nome: 'Expresso Madeira Norte',
    doc: '12345678000195',
    fone: '69999990000',
    email: 'ops@madeiranorte.com.br',
    cidade: 'Vilhena - RO',
    endereco: 'Av. Brasil, 500',
    criado: now.getTime(),
  };
  const vehicle: Vehicle = {
    id: 'vei-km',
    codigo: 'VEI-0001',
    clienteId: client.id,
    placa: 'RTQ1A23',
    tipo: 'Carreta tanque',
    comprimento: 18,
    modelo: 'Randon',
    ano: 2024,
    criado: now.getTime(),
  };
  db.clientes.push(client);
  db.veiculos.push(vehicle);
  return { db, client, vehicle };
}

function makeOrder(
  client: Client,
  vehicle: Vehicle,
  overrides: Partial<Order> & { id: string; codigo: string; fase: Order['fase']; criado: number },
): Order {
  const iso = isoDate(new Date(overrides.criado));
  const totalCents = overrides.totalCents ?? 120_000;
  return {
    ov: `OV-${overrides.codigo}`,
    clienteId: client.id,
    veiculoIds: [vehicle.id],
    itens: [
      {
        id: `it-${overrides.id}`,
        produtoId: '',
        desc: `Faixa refletiva ${overrides.codigo}`,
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
        custoCents: 40_000,
        veiculoId: vehicle.id,
        veiculoPlaca: vehicle.placa,
      },
    ],
    desconto: 0,
    freteCents: 0,
    condicao: 'avista',
    prazoDias: 5,
    validade: iso,
    entregaTipo: 'instalacao',
    prioridade: 'normal',
    obs: '',
    prodEtapa: 1,
    enviado: true,
    aprovadoEm: overrides.fase === 'orcamento' ? null : overrides.criado,
    totalCents,
    vendedor: 'Admin',
    retrabalhos: 0,
    historico: [],
    consumos: [],
    inspecoes: [],
    ...overrides,
  };
}

function renderWithProviders(ui: React.ReactElement, db: ErpDatabase) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  return render(
    <ErpProvider>
      <ContextMenuProvider>{ui}</ContextMenuProvider>
    </ErpProvider>,
  );
}

describe('KanbanView mobile tabs, 1-tap Avançar, and monthly period cutoff', () => {
  it('renders mobile stage tabs, Avançar buttons (h-11), and wires guarded workflows', () => {
    const { db, client, vehicle } = buildBaseDb();
    const now = Date.now();
    const quote = makeOrder(client, vehicle, {
      id: 'ord-orc',
      codigo: 'ORC-101',
      ov: 'ORC-101',
      fase: 'orcamento',
      criado: now,
      validade: isoDate(new Date(now + 5 * 86_400_000)),
    });
    const prod = makeOrder(client, vehicle, {
      id: 'ord-prod',
      codigo: 'OV-202',
      ov: 'OV-202',
      fase: 'producao',
      criado: now - 10_000,
      prazo: isoDate(new Date(now + 5 * 86_400_000)),
      autorizador: {
        tipo: 'empresa',
        nome: 'Carlos',
        cargo: 'Gestor',
        documento: '12345678909',
        contato: '69999991111',
        autorizadoEm: now - 10_000,
        registradoPor: 'Admin',
      },
    });
    const exp = makeOrder(client, vehicle, {
      id: 'ord-exp',
      codigo: 'OV-303',
      ov: 'OV-303',
      fase: 'expedicao',
      criado: now - 20_000,
      prazo: isoDate(new Date(now + 5 * 86_400_000)),
      autorizador: {
        tipo: 'empresa',
        nome: 'Carlos',
        cargo: 'Gestor',
        documento: '12345678909',
        contato: '69999991111',
        autorizadoEm: now - 20_000,
        registradoPor: 'Admin',
      },
    });
    db.pedidos.push(quote, prod, exp);

    const onOpenOrder = vi.fn();
    renderWithProviders(<KanbanView onNewQuote={vi.fn()} onOpenOrder={onOpenOrder} />, db);

    // Mobile stage selector tabs switch visible column
    const tabOrc = screen.getByTestId('kanban-mobile-tab-orc');
    const tabExec = screen.getByTestId('kanban-mobile-tab-exec');
    const tabEnt = screen.getByTestId('kanban-mobile-tab-ent');
    expect(tabOrc).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('kanban-col-orc').className).toContain('flex');
    expect(screen.getByTestId('kanban-col-exec').className).toContain('hidden');

    fireEvent.click(tabExec);
    expect(tabExec).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('kanban-col-exec').className).toContain('flex');
    expect(screen.getByTestId('kanban-col-orc').className).toContain('hidden');

    fireEvent.click(tabEnt);
    expect(tabEnt).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('kanban-col-ent').className).toContain('flex');

    // Every visible card has a 44px (h-11) Avançar button
    const advButtons = screen.getAllByTestId('kanban-advance-btn');
    expect(advButtons).toHaveLength(3);
    for (const btn of advButtons) {
      expect(btn.className).toContain('h-11');
      expect(btn).toHaveTextContent('Avançar');
    }

    // 1-tap Avançar on expedicao opens order modal (mandatory NF / OS assinada gate)
    const entCol = screen.getByTestId('kanban-col-ent');
    fireEvent.click(within(entCol).getByTestId('kanban-advance-btn'));
    expect(onOpenOrder).toHaveBeenCalledWith(exp.id);

    // 1-tap Avançar on orcamento opens authorization dialog preserving authorizer rules
    const orcCol = screen.getByTestId('kanban-col-orc');
    fireEvent.click(within(orcCol).getByTestId('kanban-advance-btn'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getByText(/Autorizar/i)).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Cancelar/i }));

    // 1-tap Avançar on producao advances directly to Qualidade
    const execCol = screen.getByTestId('kanban-col-exec');
    fireEvent.click(within(execCol).getByTestId('kanban-advance-btn'));
    expect(within(execCol).getAllByText('Qualidade').length).toBeGreaterThanOrEqual(1);
    expect(within(execCol).getByTestId('kanban-advance-btn')).toHaveAttribute(
      'aria-label',
      'Avançar OV-202 — abrir conferência',
    );
  });

  it('defaults to Mês atual (23:59:59 cutoff), hides prior-month concluded orders, and reveals them on Mês anterior / Todos', () => {
    const { db, client, vehicle } = buildBaseDb();
    const now = new Date();
    const curStart = new Date(now.getFullYear(), now.getMonth(), 1, 10, 0, 0).getTime();
    const curLastSecond = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59).getTime();
    const prevLastSecond = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59).getTime();
    const prevMidTs = new Date(now.getFullYear(), now.getMonth() - 1, 15, 12, 0, 0).getTime();

    const prevConcluded = makeOrder(client, vehicle, {
      id: 'ord-prev-done',
      codigo: 'ANT-001',
      ov: 'ANT-001',
      fase: 'concluido',
      criado: prevMidTs,
      concluidoEm: prevLastSecond,
    });
    const prevOpenProd = makeOrder(client, vehicle, {
      id: 'ord-prev-open',
      codigo: 'ANT-OPEN',
      ov: 'ANT-OPEN',
      fase: 'producao',
      criado: prevMidTs,
      prazo: isoDate(now),
      autorizador: {
        tipo: 'empresa',
        nome: 'Carlos',
        cargo: 'Gestor',
        documento: '12345678909',
        contato: '69999991111',
        autorizadoEm: prevMidTs,
        registradoPor: 'Admin',
      },
    });
    const curConcluded = makeOrder(client, vehicle, {
      id: 'ord-cur-done',
      codigo: 'ATU-001',
      ov: 'ATU-001',
      fase: 'concluido',
      criado: curStart,
      concluidoEm: curLastSecond,
    });
    db.pedidos.push(prevConcluded, prevOpenProd, curConcluded);

    renderWithProviders(<KanbanView onNewQuote={vi.fn()} onOpenOrder={vi.fn()} />, db);

    // Default = Mês atual with "Incluir abertos de meses anteriores" checked
    expect(screen.getByTestId('kanban-period-currentMonth')).toHaveAttribute('aria-pressed', 'true');
    const prevToggle = screen.getByTestId('kanban-include-prev-open');
    expect(prevToggle).toBeChecked();

    // Current-month concluded (even at 23:59:59 of last day) is visible
    expect(screen.getByText('ATU-001')).toBeInTheDocument();
    // Previous-month concluded (23:59:59 of last day of prior month) is hidden
    expect(screen.queryByText('ANT-001')).not.toBeInTheDocument();
    // Previous-month OPEN job remains visible while carryover checkbox is ON
    expect(screen.getByText('ANT-OPEN')).toBeInTheDocument();

    // Uncheck carryover -> previous-month open job is hidden too
    fireEvent.click(prevToggle);
    expect(screen.queryByText('ANT-OPEN')).not.toBeInTheDocument();
    expect(screen.getByText('ATU-001')).toBeInTheDocument();

    // Switch to Mês anterior -> reveals previous-month concluded + open, hides current-month concluded
    fireEvent.click(screen.getByTestId('kanban-period-prevMonth'));
    expect(screen.getByText('ANT-001')).toBeInTheDocument();
    expect(screen.getByText('ANT-OPEN')).toBeInTheDocument();
    expect(screen.queryByText('ATU-001')).not.toBeInTheDocument();

    // Switch to Todos -> reveals all three
    fireEvent.click(screen.getByTestId('kanban-period-all'));
    expect(screen.getByText('ANT-001')).toBeInTheDocument();
    expect(screen.getByText('ANT-OPEN')).toBeInTheDocument();
    expect(screen.getByText('ATU-001')).toBeInTheDocument();
  });
});

describe('OverviewView cycle sum parity, plain PT-BR labels, and rAF bar animation', () => {
  it('matches cycle badge to exact sum of the 4 bars (excluding parked quotes honestly) and removes jargon', () => {
    const rafQueue: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    const { db, client, vehicle } = buildBaseDb();
    const now = Date.now();
    const oldTs = now - 30 * 86_400_000;

    // 1 active quote, 2 parked quotes (must NOT inflate cycle total!), 1 producao, 1 qualidade, 2 entrega/concluido
    db.pedidos.push(
      makeOrder(client, vehicle, { id: 'q-act', codigo: 'Q-1', fase: 'orcamento', criado: now }),
      makeOrder(client, vehicle, { id: 'q-park-1', codigo: 'QP-1', fase: 'orcamento', criado: oldTs }),
      makeOrder(client, vehicle, { id: 'q-park-2', codigo: 'QP-2', fase: 'orcamento', criado: oldTs }),
      makeOrder(client, vehicle, { id: 'p-1', codigo: 'P-1', fase: 'producao', criado: now }),
      makeOrder(client, vehicle, { id: 'ql-1', codigo: 'QL-1', fase: 'qualidade', criado: now }),
      makeOrder(client, vehicle, { id: 'ex-1', codigo: 'EX-1', fase: 'expedicao', criado: now }),
      makeOrder(client, vehicle, { id: 'dn-1', codigo: 'DN-1', fase: 'concluido', criado: now, concluidoEm: now }),
    );

    const overdueEntry: FinancialEntry = {
      id: 'fin-ov-1',
      codigo: 'FIN-2026-0099',
      tipo: 'receber',
      descricao: 'Parcela vencida longa para validar truncamento em tela pequena',
      categoria: 'Receita de vendas/serviços',
      valorCents: 250_000,
      vencimento: isoDate(new Date(oldTs)),
      pago: false,
      clienteId: client.id,
      criado: oldTs,
    };
    db.financeiro.push(overdueEntry);

    renderWithProviders(
      <OverviewView onOpenOrder={vi.fn()} onNavigate={vi.fn()} onOpenSearch={vi.fn()} />,
      db,
    );

    const orcCount = Number(screen.getByTestId('pipeline-stage-count-orc').textContent);
    const prodCount = Number(screen.getByTestId('pipeline-stage-count-prod').textContent);
    const qualCount = Number(screen.getByTestId('pipeline-stage-count-qual').textContent);
    const doneCount = Number(screen.getByTestId('pipeline-stage-count-done').textContent);
    const sum = orcCount + prodCount + qualCount + doneCount;

    expect(orcCount).toBe(1);
    expect(prodCount).toBe(1);
    expect(qualCount).toBe(1);
    expect(doneCount).toBe(2);
    expect(sum).toBe(5);

    const cyclePill = screen.getByTestId('pipeline-cycle-total');
    expect(cyclePill).toHaveTextContent(`${sum} no ciclo`);
    expect(screen.getByText(/2 orçamento\(s\) parado\(s\) fora do quadro ativo/)).toBeInTheDocument();

    // Plain Brazilian Portuguese headings (zero Pipeline / Assertividade / Telemetria jargon)
    const section = screen.getByTestId('clay-pipeline-card');
    expect(within(section).getByText('Andamento dos serviços')).toBeInTheDocument();
    expect(screen.queryByText(/\bPipeline\b/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Assertividade/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Telemetria/i)).not.toBeInTheDocument();

    // Verify Prazos e pendências slide label exists
    expect(screen.getByTestId('hero-kpi-dot-pendencias')).toHaveAttribute('aria-label', 'Prazos e pendências');

    // Bars start collapsed (scaleY(0.06)) and animate to target ratio once rAF flushes
    const fill = section.querySelector('.clay-pipeline-fill');
    expect(fill).not.toBeNull();
    expect(fill?.getAttribute('style')).toContain('scaleY(0.06)');

    act(() => {
      while (rafQueue.length > 0) {
        const cb = rafQueue.shift();
        cb?.(16);
      }
    });
    expect(fill?.getAttribute('style')).not.toContain('scaleY(0.06)');

    // Precisa de você strip renders FIN-... cleanly with min-w-0 layout
    const strip = screen.getByTestId('needs-you-strip');
    expect(within(strip).getByText('FIN-2026-0099')).toBeInTheDocument();
  });
});
