import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultFlowPulseQuery, evaluateFlowPulse, shiftFlowPulseMonth } from '../src/domain/flowPulse.js';
import { createBlankDb } from '../src/domain/seed.js';
import type { ErpDatabase, Order } from '../src/domain/types.js';
import { FlowPulseCard } from '../src/components/overview/FlowPulseCard.js';

afterEach(cleanup);

function makeOrder(overrides: Partial<Order> & { id: string; codigo: string; ts: number; priceCents: number; costCents: number }): Order {
  const { ts, priceCents, costCents, ...rest } = overrides;
  return {
    clienteId: 'cli-1',
    veiculoIds: [],
    itens: [
      {
        id: `it-${overrides.id}`,
        produtoId: '',
        desc: 'Adesivo personalizado',
        unid: 'un',
        larg: 1,
        alt: 1,
        comp: 1,
        qtd: 1,
        precoUnitCents: priceCents,
        base: 1,
        totalCents: priceCents,
        consumo: 1,
        area: 1,
        custoCents: costCents,
        custom: true,
      },
    ],
    desconto: 0,
    freteCents: 0,
    condicao: 'avista',
    prazoDias: 5,
    validade: '2027-01-31',
    prazo: '2027-01-10',
    entregaTipo: 'retirada',
    prioridade: 'normal',
    obs: '',
    fase: 'producao',
    prodEtapa: 0,
    enviado: false,
    criado: ts,
    aprovadoEm: ts,
    totalCents: priceCents,
    vendedor: 'YURIKNARF',
    retrabalhos: 0,
    historico: [{ ts, fase: 'producao', acao: 'Aprovado', user: 'YURIKNARF', tipo: 'ok' }],
    consumos: [],
    inspecoes: [],
    ...rest,
  };
}

function buildHealthyDb(): ErpDatabase {
  const db = createBlankDb();
  const janTs = new Date('2027-01-02T10:00:00').getTime();
  const decTs = new Date('2026-12-15T10:00:00').getTime();
  db.pedidos.push(
    makeOrder({ id: 'o1', codigo: 'OV-001', ts: janTs, priceCents: 200000, costCents: 90000 }),
    makeOrder({ id: 'o2', codigo: 'OV-002', ts: janTs, priceCents: 150000, costCents: 60000 }),
    makeOrder({ id: 'o-prev', codigo: 'OV-PREV', ts: decTs, priceCents: 100000, costCents: 55000, fase: 'concluido', concluidoEm: decTs }),
  );
  db.financeiro.push({
    id: 'f1',
    codigo: 'FIN-1',
    tipo: 'receber',
    descricao: 'Sinal OV-001',
    categoria: 'Serviços',
    valorCents: 200000,
    vencimento: '2027-01-05',
    pago: true,
    pagoEm: '2027-01-02',
    forma: 'Pix',
    criado: janTs,
  });
  return db;
}

describe('flowPulse domain engine', () => {
  it('retorna estado honesto sem dados quando o banco está vazio no período', () => {
    const db = createBlankDb();
    const report = evaluateFlowPulse(db, createDefaultFlowPulseQuery('2027-01-02'), '2027-01-02');

    expect(report.hasData).toBe(false);
    expect(report.verdict).toBe('empty');
    expect(report.score).toBe(0);
    expect(report.meta.isCurrentMonth).toBe(true);
    expect(report.meta.resetDateBr).toBe('01/02/2027');
    expect(report.goodSignals).toHaveLength(0);
    expect(report.badSignals).toHaveLength(0);
  });

  it('classifica como saudável ("Estamos indo bem") quando margem, crescimento, prazos e caixa estão em dia', () => {
    const db = buildHealthyDb();
    const report = evaluateFlowPulse(db, createDefaultFlowPulseQuery('2027-01-02'), '2027-01-02');

    expect(report.hasData).toBe(true);
    expect(report.verdict).toBe('good');
    expect(report.headline).toBe('Estamos indo bem');
    expect(report.score).toBeGreaterThanOrEqual(75);
    expect(report.revenueDeltaPct).toBe(250);
    expect(report.goodSignals.some((s) => s.id === 'margin-healthy')).toBe(true);
    expect(report.goodSignals.some((s) => s.id === 'revenue-growth')).toBe(true);
    expect(report.serviceMix[0]?.label).toBe('Avulso / Sob medida');
  });

  it('emite alertas ruins para margem negativa, atrasos, recebimentos vencidos e pedidos parados', () => {
    const db = createBlankDb();
    const oldTs = new Date('2026-12-20T09:00:00').getTime();
    const janTs = new Date('2027-01-02T09:00:00').getTime();
    db.pedidos.push(
      makeOrder({
        id: 'bad-1',
        codigo: 'OV-BAD',
        ts: oldTs,
        aprovadoEm: janTs,
        priceCents: 100000,
        costCents: 140000,
        prazo: '2026-12-28',
        historico: [{ ts: oldTs, fase: 'producao', acao: 'Parado', user: 'ADM', tipo: '' }],
      }),
    );
    db.financeiro.push(
      {
        id: 'ov1',
        codigo: 'FIN-OV1',
        tipo: 'receber',
        descricao: 'Parcela vencida 1',
        categoria: 'Serviços',
        valorCents: 80000,
        vencimento: '2026-12-15',
        pago: false,
        forma: 'Pix',
        criado: oldTs,
      },
      {
        id: 'ov2',
        codigo: 'FIN-OV2',
        tipo: 'receber',
        descricao: 'Parcela vencida 2',
        categoria: 'Serviços',
        valorCents: 50000,
        vencimento: '2026-12-20',
        pago: false,
        forma: 'Boleto',
        criado: oldTs,
      },
    );

    const report = evaluateFlowPulse(db, createDefaultFlowPulseQuery('2027-01-02'), '2027-01-02');
    expect(report.verdict).toBe('risk');
    expect(report.badSignals.some((s) => s.id === 'margin-negative')).toBe(true);
    expect(report.badSignals.some((s) => s.id === 'overdue-receivables')).toBe(true);
    expect(report.badSignals.some((s) => s.id === 'orders-parked')).toBe(true);
  });

  it('alterna corretamente entre Dia, Mês anterior (histórico), Ano e Período personalizado', () => {
    const db = buildHealthyDb();
    const prevMonth = shiftFlowPulseMonth('2027-01', -1);
    expect(prevMonth).toBe('2026-12');

    const hist = evaluateFlowPulse(
      db,
      { mode: 'month', dayIso: '2027-01-02', monthYm: '2026-12', year: '2026', fromIso: '2026-12-01', toIso: '2026-12-31' },
      '2027-01-02',
    );
    expect(hist.meta.isHistorical).toBe(true);
    expect(hist.approvedCount).toBe(1);
    expect(hist.revenueApprovedCents).toBe(100000);

    const day = evaluateFlowPulse(
      db,
      { mode: 'day', dayIso: '2027-01-02', monthYm: '2027-01', year: '2027', fromIso: '2027-01-02', toIso: '2027-01-02' },
      '2027-01-02',
    );
    expect(day.trend).toHaveLength(6);
    expect(day.approvedCount).toBe(2);

    const year = evaluateFlowPulse(
      db,
      { mode: 'year', dayIso: '2027-01-02', monthYm: '2027-01', year: '2027', fromIso: '2027-01-01', toIso: '2027-12-31' },
      '2027-01-02',
    );
    expect(year.trend).toHaveLength(12);
    expect(year.approvedCount).toBe(2);
  });
});

describe('FlowPulseCard UI', () => {
  it('permite navegar entre Dia/Mês/Ano/Período, consultar histórico e clicar nos alertas', async () => {
    const db = createBlankDb();
    const nowTs = Date.now();
    const curYm = new Date(nowTs).toISOString().slice(0, 7);
    const prevYm = shiftFlowPulseMonth(curYm, -1);
    const prevTs = new Date(`${prevYm}-15T10:00:00`).getTime();
    db.pedidos.push(
      makeOrder({ id: 'cur-1', codigo: 'OV-CUR', ts: nowTs, priceCents: 180000, costCents: 90000 }),
      makeOrder({ id: 'old-1', codigo: 'OV-OLD', ts: prevTs, priceCents: 95000, costCents: 50000, fase: 'concluido', concluidoEm: prevTs }),
    );

    const onNavigate = vi.fn();
    render(<FlowPulseCard db={db} alerts={[]} onNavigate={onNavigate} />);

    // Estado inicial = mês atual com indicação de reinício mensal e veredito saudável
    expect(screen.getByTestId('pulse-reset-label')).toHaveTextContent(/Reinicia em/i);
    expect(screen.getByTestId('pulse-verdict-banner')).toHaveAttribute('data-verdict', 'good');
    expect(screen.getByTestId('pulse-trend-bars')).toBeInTheDocument();

    // Vai para o mês anterior pelo atalho "Ver anterior"
    fireEvent.click(screen.getByTestId('pulse-open-history'));
    expect(screen.getByText('Histórico')).toBeInTheDocument();
    expect(screen.getByTestId('pulse-back-current')).toBeInTheDocument();

    // Volta ao mês atual
    fireEvent.click(screen.getByTestId('pulse-back-current'));
    expect(screen.getByText('Tempo real')).toBeInTheDocument();

    // Alterna para Dia, Ano e Período
    fireEvent.click(screen.getByTestId('pulse-mode-day'));
    expect(screen.getByTestId('pulse-day-input')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('pulse-mode-year'));
    expect(screen.getByTestId('pulse-year-select')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('pulse-mode-range'));
    expect(screen.getByTestId('pulse-from-input')).toBeInTheDocument();
    expect(screen.getByTestId('pulse-to-input')).toBeInTheDocument();

    // Alterna para aba de Margem e verifica barra de meta
    fireEvent.click(screen.getByTestId('hero-kpi-dot-margem'));
    expect(await screen.findByTestId('pulse-margin-track')).toBeInTheDocument();

    // Clica em um sinal gerado pelo algoritmo
    fireEvent.click(screen.getByTestId('pulse-signal-margin-healthy'));
    await waitFor(() => expect(onNavigate).toHaveBeenCalledWith('relatorios'));
  });
});
