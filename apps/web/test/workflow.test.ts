import { describe, expect, it } from 'vitest';
import {
  approveOrder,
  backOrderPhase,
  cancelFinancialEntry,
  cancelOrder,
  consumeOrderLot,
  inspectOrder,
  receivePurchaseOrder,
  reopenOrder,
  reverseFinancialEntry,
  sendOrderToQuality,
  setOrderProdStage,
  settleFinancialEntry,
  takeSeriesNumber,
  verifyAuditChain,
} from '../src/domain/workflow.js';
import { createBlankDb, seedDemoDb } from '../src/domain/seed.js';

const TEST_AUTH = {
  tipo: 'cliente' as const,
  nome: 'Paulo Henrique',
  cargo: 'Encarregado de Frota',
  documento: '123.456.789-00',
  contato: '(31) 99911-2200',
  autorizadoEm: Date.now(),
  registradoPor: 'Tester',
};

describe('workflow, numeração, estoque e auditoria encadeada', () => {
  it('aprova orçamento gerando OV, rastreio, parcelas financeiras e cadeia de auditoria íntegra', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    const orc = db.pedidos.find((p) => p.fase === 'orcamento');
    expect(orc).toBeDefined();
    if (!orc) return;

    const res = approveOrder(db, orc.id, { condicao: '30_60', prazoDias: 5, autorizador: TEST_AUTH }, 'Tester');
    expect(res.ok).toBe(true);
    expect(orc.fase).toBe('producao');
    expect(orc.ov).toMatch(/^OV-\d{5}$/);
    expect(orc.rastreio).toMatch(/^RF-\d{4}-\d{4}$/);

    const fin = db.financeiro.filter((f) => f.ref === orc.id && !f.cancelado);
    expect(fin.length).toBe(2);
    expect(verifyAuditChain(db).ok).toBe(true);
  });

  it('impede reabrir orçamento se houver parcela paga ou material consumido', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    const orc = db.pedidos.find((p) => p.fase === 'orcamento');
    const lote = db.lotes.find((l) => l.qtd > 5);
    expect(orc && lote).toBeTruthy();
    if (!orc || !lote) return;

    approveOrder(db, orc.id, { autorizador: TEST_AUTH }, 'Tester');
    const cons = consumeOrderLot(db, orc.id, lote.id, 1, 'teste', 'Tester');
    expect(cons.ok).toBe(true);

    const reopen = reopenOrder(db, orc.id, 'cliente pediu alteração', 'Tester');
    expect(reopen.ok).toBe(false);
    if (!reopen.ok) {
      expect(reopen.error).toContain('material consumido');
    }
  });

  it('reprova qualidade abaixo da retrorrefletância mínima e incrementa retrabalhos', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    const qual = db.pedidos.find((p) => p.fase === 'qualidade');
    expect(qual).toBeDefined();
    if (!qual) return;

    const beforeRetrabalho = qual.retrabalhos;
    const aprovado = inspectOrder(
      db,
      qual.id,
      { leitura: 50, checklist: [true, true, true, true], obs: 'Abaixo do mínimo', aprovado: true },
      'Tester',
    );
    expect(aprovado).toBe(false);
    expect(qual.fase).toBe('producao');
    expect(qual.retrabalhos).toBe(beforeRetrabalho + 1);
  });

  it('recebe ordem de compra criando lote no almoxarifado e conta a pagar', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    const oc = db.compras.find((c) => c.status === 'aberto');
    expect(oc).toBeDefined();
    if (!oc) return;

    const lotesAntes = db.lotes.length;
    receivePurchaseOrder(
      db,
      oc.id,
      {
        nf: '99123',
        itens: oc.itens.map((it) => ({ qtd: it.qtd, conforme: true, lote: 'LFAB-99' })),
      },
      'Tester',
    );

    expect(oc.status).toBe('recebido');
    expect(db.lotes.length).toBeGreaterThan(lotesAntes);
    expect(db.financeiro.some((f) => f.ref === oc.id && f.tipo === 'pagar')).toBe(true);
    expect(verifyAuditChain(db).ok).toBe(true);
  });

  it('recebe ordem de compra de equipamentos com divergência, cria ativos e realiza cancelamento/estorno financeiro', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    const ocEquip = db.compras.find((c) => c.status === 'aberto' && c.itens.some((i) => i.tipo !== 'insumo'));
    expect(ocEquip).toBeDefined();
    if (!ocEquip) return;

    const ativosAntes = db.ativos.length;
    receivePurchaseOrder(
      db,
      ocEquip.id,
      {
        nf: '88001',
        itens: ocEquip.itens.map((it) => ({ qtd: it.qtd + 1, conforme: false, obs: 'Embalagem avariada' })),
      },
      'Tester',
    );
    expect(db.ativos.length).toBeGreaterThan(ativosAntes);
    expect((ocEquip.divergencias ?? []).length).toBeGreaterThan(0);

    const payable = db.financeiro.find((f) => f.ref === ocEquip.id && !f.pago);
    expect(payable).toBeDefined();
    if (payable) {
      expect(verifyAuditChain(db).ok).toBe(true);
    }

    const orc = db.pedidos.find((p) => p.fase === 'orcamento');
    if (orc) {
      orc.desconto = db.config.limiteDesconto + 5;
      approveOrder(db, orc.id, { entregaTipo: 'instalacao', autorizador: TEST_AUTH }, 'Tester');
      expect(db.anomalias.some((a) => a.tipo === 'aprovacao' && a.refId === orc.id)).toBe(true);

      setOrderProdStage(db, orc.id, 1, 'Tester');
      setOrderProdStage(db, orc.id, 0, 'Tester');
      const reopenedBeforeQuality = reopenOrder(db, orc.id, 'renegociação antes da qualidade', 'Tester');
      expect(reopenedBeforeQuality.ok).toBe(true);
      expect(orc.fase).toBe('orcamento');

      approveOrder(db, orc.id, { autorizador: TEST_AUTH }, 'Tester');
      sendOrderToQuality(db, orc.id, 'Tester');
      backOrderPhase(db, orc.id, 'producao', 'Ajuste em produção', 'Tester');
      const blockedAfterQuality = reopenOrder(db, orc.id, 'tentativa após qualidade', 'Tester');
      expect(blockedAfterQuality.ok).toBe(false);

      const finOfOrc = db.financeiro.find((f) => f.ref === orc.id && !f.cancelado);
      if (finOfOrc) {
        const setOk = settleFinancialEntry(db, finOfOrc.id, '2026-12-06', 'Pix', 'Tester', Date.now(), 'E2E-TEST-001');
        expect(setOk.ok).toBe(true);
        expect(settleFinancialEntry(db, finOfOrc.id, '2026-12-06', 'Pix', 'Tester', Date.now(), 'E2E-TEST-002').ok).toBe(false);
        expect(cancelOrder(db, orc.id, 'bloqueado por baixa', 'Tester').ok).toBe(false);
        expect(reopenOrder(db, orc.id, 'bloqueado por baixa', 'Tester').ok).toBe(false);
        reverseFinancialEntry(db, finOfOrc.id, 'Tester');
        reverseFinancialEntry(db, finOfOrc.id, 'Tester'); // idempotente se já em aberto
        cancelFinancialEntry(db, finOfOrc.id, 'estornado e cancelado', 'Tester');
        cancelFinancialEntry(db, finOfOrc.id, 'repetido', 'Tester'); // idempotente
      }
      const orcCancelOpen = db.pedidos.find((p) => p.fase === 'orcamento' && p.id !== orc.id);
      if (orcCancelOpen) {
        approveOrder(db, orcCancelOpen.id, { autorizador: TEST_AUTH }, 'Tester');
        expect(cancelOrder(db, orcCancelOpen.id, 'cancelamento com parcelas abertas', 'Tester').ok).toBe(true);
      }
      expect(cancelOrder(db, orc.id, 'cancelamento válido', 'Tester').ok).toBe(true);
    }

    const orcZero = db.pedidos.find((p) => p.fase === 'orcamento');
    if (orcZero) {
      orcZero.itens = [];
      orcZero.freteCents = 0;
      expect(approveOrder(db, orcZero.id, {}, 'Tester').ok).toBe(false);
    }

    const activeOrder = db.pedidos.find((p) => p.fase === 'producao');
    const lot = db.lotes.find((l) => l.qtd > 2);
    if (activeOrder && lot) {
      expect(consumeOrderLot(db, activeOrder.id, lot.id, 0, '', 'Tester').ok).toBe(false);
      expect(consumeOrderLot(db, activeOrder.id, lot.id, lot.qtd, 'esgotamento', 'Tester').ok).toBe(true);
      expect(lot.status).toBe('esgotado');
    }

    const dupObj: Record<string, unknown> = { id: 'c1', codigo: '' };
    const nextCode = takeSeriesNumber(db, 'cli', dupObj, 'Tester');
    expect(nextCode).toMatch(/^CLI-/);
    db.seq.cli = Math.max(0, (db.seq.cli ?? 1) - 1);
    const avoided = takeSeriesNumber(db, 'cli', { id: 'c2', codigo: '' }, 'Tester');
    expect(avoided).not.toBe(nextCode);

    expect(approveOrder(db, 'inexistente', {}, 'Tester').ok).toBe(false);
    expect(consumeOrderLot(db, 'inexistente', 'missing', 1, '', 'Tester').ok).toBe(false);
    expect(cancelOrder(db, 'inexistente', 'm', 'Tester').ok).toBe(false);
    expect(reopenOrder(db, 'inexistente', 'm', 'Tester').ok).toBe(false);

    if (db.audit[0]) {
      db.audit[0].n = 99;
      expect(verifyAuditChain(db).ok).toBe(false);
      db.audit[0].n = 1;
      db.audit[0].hash = 'corrompido';
      expect(verifyAuditChain(db).ok).toBe(false);
    }
  });
});
