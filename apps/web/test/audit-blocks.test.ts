import { describe, expect, it } from 'vitest';
import {
  AUDIT_BLOCKS_META,
  buildAuditBlocks,
  computeBlockChecksum,
  exportAuditBlockCsv,
  groupAuditBlockItems,
  listAuditMonths,
  neutralizeCsvCell,
} from '../src/domain/auditBlocks.js';
import { hasValidAppendOnlyAuditPrefix } from '../src/domain/audit.js';
import { todayIso } from '../src/domain/dates.js';
import { createBlankDb, seedDemoDb } from '../src/domain/seed.js';
import {
  FINANCIAL_CANCEL_REASONS,
  appendAudit,
  cancelFinancialEntry,
  settleFinancialEntry,
  verifyAuditChain,
} from '../src/domain/workflow.js';

// Local weekday 10:00 (comercial) vs Sunday 23:00 (fora do horário)
const BUSINESS_TS = new Date(2026, 11, 2, 10, 30, 0).getTime(); // Wed 2026-12-02 10:30 local
const OFF_HOURS_TS = new Date(2026, 11, 6, 23, 15, 0).getTime(); // Sun 2026-12-06 23:15 local
const PREV_MONTH_TS = new Date(2026, 10, 15, 14, 0, 0).getTime(); // Nov 2026

describe('auditBlocks — blocos investigativos, risco explicável, checksum e CSV seguro', () => {
  it('classifica os 7 blocos e flutua cancelamentos pós-pagamento sem estorno para o topo', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');

    // Pedido vinculado para testar resolveOrderRef e agrupamento por pedido
    const linkedOrder = db.pedidos[0];
    const paidFin = {
      id: 'fin-paid-1',
      codigo: 'FIN-90001',
      tipo: 'receber' as const,
      descricao: 'Serviço pago cliente alpha',
      categoria: 'Receita de vendas/serviços',
      valorCents: 650_000, // R$ 6.500,00 (alto valor)
      vencimento: '2026-12-02',
      pago: true,
      pagoEm: '2026-12-02',
      forma: 'PIX',
      ...(linkedOrder ? { ref: linkedOrder.id, refCodigo: linkedOrder.ov ?? linkedOrder.codigo } : {}),
      criado: BUSINESS_TS,
    };
    const unpaidFin = {
      id: 'fin-open-1',
      codigo: 'FIN-90002',
      tipo: 'receber' as const,
      descricao: 'Parcela pequena aberta',
      categoria: 'Receita de vendas/serviços',
      valorCents: 15_000,
      vencimento: '2026-12-02',
      pago: false,
      criado: BUSINESS_TS,
    };
    db.financeiro.push(paidFin, unpaidFin);

    // 1. Cancelamento comum (baixo risco, primeiro no log)
    expect(
      cancelFinancialEntry(db, unpaidFin.id, 'Lançamento aberto duplicado', 'Maria', BUSINESS_TS, {
        motivoTipo: 'duplicidade',
      }).ok,
    ).toBe(true);

    // 2. Cancelamento pós-pagamento via override ADM (sem estorno vinculado) fora do horário
    expect(
      cancelFinancialEntry(db, paidFin.id, 'Devolução solicitada pelo cliente', 'Carlos', OFF_HOURS_TS, {
        motivoTipo: 'ajuste_administrativo',
        adminOverride: true,
        adminOverrideJustificativa: 'Autorizado pela diretoria via protocolo 991',
      }).ok,
    ).toBe(true);

    // 3. Cancelamento com estorno vinculado (não deve marcar postPaymentNoReversal)
    const finWithEstorno = {
      id: 'fin-paid-2',
      codigo: 'FIN-90003',
      tipo: 'receber' as const,
      descricao: 'Serviço pago e estornado',
      categoria: 'Receita de vendas/serviços',
      valorCents: 120_000,
      vencimento: '2026-12-02',
      pago: true,
      pagoEm: '2026-12-02',
      forma: 'PIX',
      criado: BUSINESS_TS,
    };
    db.financeiro.push(finWithEstorno);
    expect(
      cancelFinancialEntry(db, finWithEstorno.id, 'Estorno confirmado', 'Carlos', BUSINESS_TS, {
        motivoTipo: 'estorno_pagamento',
        estornoRef: 'EST-2026-0001',
      }).ok,
    ).toBe(true);

    // Eventos dos outros blocos
    appendAudit(db, 'DESCONTO', 'pedido', linkedOrder?.codigo ?? 'ORC-1', 'Desconto de 20% fora do padrão R$ 400,00', 'Carlos', BUSINESS_TS, {
      refId: linkedOrder?.id,
      deltaCents: 40_000,
    });
    appendAudit(db, 'BAIXA', 'financeiro', 'FIN-90004', 'R$ 500,00 · Dinheiro', 'Carlos', OFF_HOURS_TS);
    appendAudit(db, 'CONSUMO', 'estoque', 'L2612-0001', 'Baixa de 5,00 m', 'Carlos', BUSINESS_TS);
    appendAudit(db, 'FRAUDE_BLOQUEIO', 'financeiro', 'SEM-OS', 'Tentativa bloqueada de gerar recebimento sem OS', 'Carlos', OFF_HOURS_TS);
    appendAudit(db, 'INSPECAO', 'pedido', linkedOrder?.codigo ?? 'ORC-1', 'REPROVADO · bolhas', 'Carlos', BUSINESS_TS);
    appendAudit(db, 'SISTEMA', 'config', '', '', '', BUSINESS_TS); // sem_registro real

    // Recorrência >= 5 no bloco cancelamentos para testar bônus de volume e motivo de volume
    appendAudit(db, 'CANCELAR', 'financeiro', 'FIN-90010', 'R$ 100,00 · x', 'Carlos', BUSINESS_TS);
    appendAudit(db, 'REABRIR', 'pedido', linkedOrder?.codigo ?? 'ORC-1', 'Reaberto em negociação', 'Carlos', PREV_MONTH_TS);
    appendAudit(db, 'CANCELAR', 'financeiro', 'FIN-90011', 'R$ 100,00 · Cancelado mediante autorização', 'Carlos', BUSINESS_TS);

    const blocks = buildAuditBlocks(db, { month: 'todos', groupBy: 'ator' });
    expect(blocks.map((b) => b.id)).toEqual(AUDIT_BLOCKS_META.map((m) => m.id));

    const cancelBlock = blocks.find((b) => b.id === 'cancelamentos');
    expect(cancelBlock).toBeDefined();
    if (!cancelBlock) return;
    expect(cancelBlock.count).toBeGreaterThanOrEqual(5);
    expect(cancelBlock.postPaymentNoReversalCount).toBeGreaterThanOrEqual(1);
    expect(cancelBlock.items[0]?.postPaymentNoReversal).toBe(true);
    expect(cancelBlock.items[0]?.entry.ref).toBe('FIN-90001');
    expect(cancelBlock.items[0]?.riskLevel).toBe('critico');
    expect(cancelBlock.items[0]?.riskReasons.join(' ')).toContain('Cancelamento pós-pagamento sem estorno vinculado');
    expect(cancelBlock.riskReasons.join(' ')).toContain('Volume elevado no bloco');
    expect(cancelBlock.valorEmRiscoCents).toBeGreaterThanOrEqual(650_000);
    expect(cancelBlock.checksum).toMatch(/^[0-9a-f]{16}$/);

    // Checksum determinístico
    expect(computeBlockChecksum('cancelamentos', cancelBlock.items)).toBe(cancelBlock.checksum);

    // Outros blocos populados
    const discountsBlock = blocks.find((b) => b.id === 'descontos_preco');
    const moneyBlock = blocks.find((b) => b.id === 'dinheiro');
    const stockBlock = blocks.find((b) => b.id === 'estoque_consumo');
    const fraudBlock = blocks.find((b) => b.id === 'tentativas_burla');
    const teamBlock = blocks.find((b) => b.id === 'erros_equipe');
    const missingBlock = blocks.find((b) => b.id === 'sem_registro');
    expect(discountsBlock?.count ?? 0).toBeGreaterThanOrEqual(1);
    expect(moneyBlock?.count ?? 0).toBeGreaterThanOrEqual(1);
    expect(moneyBlock?.items.some((i) => i.riskReasons.join(' ').includes('dinheiro físico'))).toBe(true);
    expect(stockBlock?.count ?? 0).toBeGreaterThanOrEqual(1);
    expect(fraudBlock?.count ?? 0).toBeGreaterThanOrEqual(1);
    expect(teamBlock?.count ?? 0).toBeGreaterThanOrEqual(1);
    expect(missingBlock?.count ?? 0).toBeGreaterThanOrEqual(1);

    // Agrupamentos alternativos (referência e pedido)
    const byRef = groupAuditBlockItems(cancelBlock.items, 'referencia');
    expect(byRef.some((g) => g.label === 'FIN-90001')).toBe(true);
    const byOrder = groupAuditBlockItems(cancelBlock.items, 'pedido');
    expect(byOrder.length).toBeGreaterThan(0);

    // Filtro mensal e lista de meses
    const months = listAuditMonths(db);
    expect(months).toContain('2026-12');
    expect(months).toContain('2026-11');
    const novBlocks = buildAuditBlocks(db, { month: '2026-11' });
    const novCancels = novBlocks.find((b) => b.id === 'cancelamentos');
    expect(novCancels).toBeDefined();
    expect(novCancels?.items.every((i) => new Date(i.entry.ts).getMonth() === 10)).toBe(true);

    // Integridade append-only intacta
    expect(verifyAuditChain(db).ok).toBe(true);
    expect(hasValidAppendOnlyAuditPrefix(db.audit.slice(0, -1), db.audit)).toBe(true);
  });

  it('detecta lacunas sintéticas sem registro na auditoria (cancelado, pago, pedido aprovado)', () => {
    const db = createBlankDb();
    db.financeiro.push(
      {
        id: 'fin-syn-cancel',
        codigo: 'FIN-S1',
        tipo: 'receber',
        descricao: 'Cancelado direto sem log',
        categoria: 'Receita de vendas/serviços',
        valorCents: 80_000,
        vencimento: todayIso(),
        pago: true,
        cancelado: true,
        canceladoEm: BUSINESS_TS,
        motivoCancel: 'sem log',
        criado: BUSINESS_TS,
      },
      {
        id: 'fin-syn-paid',
        codigo: 'FIN-S2',
        tipo: 'receber',
        descricao: 'Pago direto sem log',
        categoria: 'Receita de vendas/serviços',
        valorCents: 45_000,
        vencimento: todayIso(),
        pago: true,
        pagoEm: '2026-12-02',
        verificadoEm: BUSINESS_TS,
        criado: BUSINESS_TS,
      },
    );
    db.pedidos.push({
      id: 'ord-syn-1',
      codigo: 'ORC-S1',
      clienteId: 'cli-1',
      veiculoIds: [],
      itens: [],
      desconto: 0,
      freteCents: 0,
      condicao: 'avista',
      prazoDias: 5,
      validade: '2026-12-30',
      entregaTipo: 'retirada',
      prioridade: 'normal',
      obs: '',
      fase: 'producao',
      prodEtapa: 0,
      enviado: true,
      criado: BUSINESS_TS,
      aprovadoEm: BUSINESS_TS,
      totalCents: 250_000,
      vendedor: 'Sistema',
      retrabalhos: 0,
      historico: [],
      consumos: [],
      inspecoes: [],
    });

    const blocks = buildAuditBlocks(db);
    const missing = blocks.find((b) => b.id === 'sem_registro');
    expect(missing).toBeDefined();
    if (!missing) return;
    expect(missing.count).toBe(3);
    expect(missing.items.every((i) => i.synthetic)).toBe(true);
    expect(missing.items[0]?.entry.acao).toBe('SEM_LOG_CANCELAMENTO');
    expect(missing.items[0]?.postPaymentNoReversal).toBe(true);
    expect(missing.valorEmRiscoCents).toBe(375_000);

    // Filtro mensal exclui itens fora do mês
    const janMissing = buildAuditBlocks(db, { month: '2025-01' }).find((b) => b.id === 'sem_registro');
    expect(janMissing?.count).toBe(0);
  });

  it('neutraliza injeção de fórmulas no CSV e exporta bloco completo com checksum', () => {
    expect(neutralizeCsvCell('=CMD|"/C calc"!A0')).toBe('"\'=CMD|""/C calc""!A0"');
    expect(neutralizeCsvCell('+SUM(A1:A2)')).toBe('"\'+SUM(A1:A2)"');
    expect(neutralizeCsvCell('-1+2')).toBe('"\'-1+2"');
    expect(neutralizeCsvCell('@IMPORTXML()')).toBe('"\'@IMPORTXML()"');
    expect(neutralizeCsvCell('\tformula')).toBe('"\'\tformula"');
    expect(neutralizeCsvCell('  =leadingSpace()')).toBe('"\'  =leadingSpace()"');
    expect(neutralizeCsvCell('linha1\nlinha2')).toBe('"linha1 linha2"');
    expect(neutralizeCsvCell(null)).toBe('""');

    const db = createBlankDb();
    appendAudit(db, 'CANCELAR', 'financeiro', 'FIN-CSV-1', '=HYPERLINK("http://evil")', 'Admin', BUSINESS_TS, {
      valorCents: 12_345,
    });
    const block = buildAuditBlocks(db).find((b) => b.id === 'cancelamentos');
    expect(block).toBeDefined();
    if (!block) return;
    const csv = exportAuditBlockCsv(block, '2026-12');
    const lines = csv.split('\n');
    expect(lines.length).toBe(2);
    expect(lines[0]).toContain('Checksum Bloco');
    expect(lines[1]).toContain("'=HYPERLINK");
    expect(lines[1]).toContain(block.checksum);
  });
});

describe('cancelFinancialEntry — cancelamento controlado (§2.1)', () => {
  it('exige motivo obrigatório, protege títulos pagos sem estorno/override e preserva idempotência', () => {
    expect(FINANCIAL_CANCEL_REASONS.length).toBeGreaterThanOrEqual(6);

    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    const approvedOrder = db.pedidos.find((p) => p.fase === 'producao' || p.fase === 'concluido');
    expect(approvedOrder).toBeDefined();

    db.financeiro.push({
      id: 'fin-ctrl-open',
      codigo: 'FIN-C1',
      tipo: 'receber',
      descricao: 'Aberto para cancelar',
      categoria: 'Receita de vendas/serviços',
      valorCents: 50_000,
      vencimento: todayIso(),
      pago: false,
      ...(approvedOrder ? { ref: approvedOrder.id } : {}),
      criado: BUSINESS_TS,
    });

    expect(cancelFinancialEntry(db, 'missing', 'motivo válido', 'Admin').ok).toBe(false);
    expect(cancelFinancialEntry(db, 'fin-ctrl-open', '', 'Admin').ok).toBe(false);
    expect(cancelFinancialEntry(db, 'fin-ctrl-open', 'ab', 'Admin').ok).toBe(false);

    // Baixa e tenta cancelar sem estorno nem override -> bloqueia
    const settled = settleFinancialEntry(db, 'fin-ctrl-open', todayIso(), 'Dinheiro', 'Admin', BUSINESS_TS);
    expect(settled.ok).toBe(true);
    expect(cancelFinancialEntry(db, 'fin-ctrl-open', 'erro operacional', 'Admin', BUSINESS_TS).ok).toBe(false);
    expect(
      cancelFinancialEntry(db, 'fin-ctrl-open', 'erro operacional', 'Admin', BUSINESS_TS, {
        adminOverride: true,
        adminOverrideJustificativa: 'abcd',
      }).ok,
    ).toBe(false);

    // Override ADM válido -> cancela, preserva registro, registra anomalia crítica e auditoria
    const okOverride = cancelFinancialEntry(db, 'fin-ctrl-open', 'Devolução integral em espécie', 'Admin', BUSINESS_TS, {
      motivoTipo: 'ajuste_administrativo',
      adminOverride: true,
      adminOverrideJustificativa: 'Devolução assinada pelo cliente no balcão',
    });
    expect(okOverride.ok).toBe(true);

    const record = db.financeiro.find((f) => f.id === 'fin-ctrl-open');
    expect(record).toBeDefined();
    if (!record) return;
    expect(record.cancelado).toBe(true);
    expect(record.motivoCancelTipo).toBe('ajuste_administrativo');
    expect(record.cancelAdminOverride).toBe(true);
    expect(db.anomalias.some((a) => a.tipo === 'cancelamento_pos_pagamento')).toBe(true);

    // Idempotente
    const repeat = cancelFinancialEntry(db, 'fin-ctrl-open', 'repetido', 'Admin', BUSINESS_TS);
    expect(repeat.ok).toBe(true);
    if (repeat.ok) expect(repeat.alreadyCanceled).toBe(true);

    // Não entra nos ativos financeiros
    const activeTotal = db.financeiro.filter((f) => !f.cancelado).some((f) => f.id === 'fin-ctrl-open');
    expect(activeTotal).toBe(false);
  });
});
