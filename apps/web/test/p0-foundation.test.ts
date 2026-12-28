import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appendAuditWithDiff, verifyAuditChain } from '../src/domain/audit.js';
import { evaluateClientInactivityAlert } from '../src/domain/alerts.js';
import { formatOrderPhase } from '../src/domain/constants.js';
import { formatDateBr, daysToIso, isoOfTs } from '../src/domain/dates.js';
import { buildNfseDpsDraft, evaluateNfseEligibility, formatNfseClipboardSummary } from '../src/domain/nfse.js';
import {
  calculateMaterialSubtotalCents,
  calculateOrderPricingSummary,
  calculateServicePricing,
  inferMaterialCategoryType,
} from '../src/domain/pricing.js';
import { computeLotUnitCostCents, computeStockValueCents } from '../src/domain/stockService.js';
import { createBlankDb } from '../src/domain/seed.js';
import { parseBackupEnvelope } from '../src/store/persistence.js';
import { mergeErpDatabases } from '../src/store/cloudMerge.js';
import {
  clearCloudSession,
  cloudLogin,
  cloudPull,
  cloudPushDb,
  cloudSyncUsers,
  getCloudToken,
  getStoredCloudRev,
  setCloudToken,
  setStoredCloudRev,
} from '../src/store/cloudSync.js';
import type { Order, OrderItem, StockLot } from '../src/domain/types.js';

describe('Fase P0 — Fundação: CloudSync, Estoque, Precificação e Auditoria Antes/Depois', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('calcula valor em estoque corretamente mesmo quando lot.custoCents=0 (fallback para valorPagoCents e material)', () => {
    const db = createBlankDb();
    db.materiais.push(
      {
        id: 'm1',
        codigo: 'MAT-1',
        sku: 'VIN-BRA-106',
        nome: 'Vinil Branco 1,06m',
        classe: 'Adesivos',
        cor: 'Branco',
        corHex: '#ffffff',
        unidade: 'm',
        largura: 106,
        custoCents: 620,
        tamanhoBobina: 50,
        valorBobinaCents: 31000,
        estoqueMin: 5,
        minRetro: 0,
        garantiaAnos: 3,
        fornecedorId: 'f1',
        inativo: false,
      },
      {
        id: 'm2',
        codigo: 'MAT-2',
        sku: 'REF-LAR-126',
        nome: 'Refletivo Laranja 1,26m',
        classe: 'Adesivos',
        cor: 'Laranja',
        corHex: '#f97316',
        unidade: 'm',
        largura: 126,
        custoCents: 0,
        tamanhoBobina: 50,
        valorBobinaCents: 150000,
        estoqueMin: 5,
        minRetro: 250,
        garantiaAnos: 7,
        fornecedorId: 'f1',
        inativo: false,
      },
    );

    const lotFromPaid: StockLot = {
      id: 'l1',
      lote: 'L-01',
      loteFab: 'FAB-01',
      materialId: 'm1',
      largura: 106,
      validade: '2027-12-31',
      fornecedorId: 'f1',
      nf: '1001',
      qtdIni: 50,
      qtd: 25,
      custoCents: 0,
      valorPagoCents: 30000, // R$ 6,00/m
      recebido: Date.now(),
      status: 'ativo',
    };
    const lotFromCoil: StockLot = {
      id: 'l2',
      lote: 'L-02',
      loteFab: 'FAB-02',
      materialId: 'm2',
      largura: 126,
      validade: '2027-12-31',
      fornecedorId: 'f1',
      nf: '1002',
      qtdIni: 50,
      qtd: 10,
      custoCents: 0, // fallback valorBobinaCents / tamanhoBobina = 3000 cents/m
      recebido: Date.now(),
      status: 'ativo',
    };
    const lotInactive: StockLot = {
      id: 'l3',
      lote: 'L-03',
      loteFab: 'FAB-03',
      materialId: 'm1',
      largura: 106,
      validade: '2027-12-31',
      fornecedorId: 'f1',
      nf: '1003',
      qtdIni: 50,
      qtd: 50,
      custoCents: 9999,
      recebido: Date.now(),
      status: 'esgotado',
    };
    db.lotes.push(lotFromPaid, lotFromCoil, lotInactive);

    expect(computeLotUnitCostCents(lotFromPaid, db.materiais[0])).toBe(600);
    expect(computeLotUnitCostCents(lotFromCoil, db.materiais[1])).toBe(3000);
    expect(computeLotUnitCostCents({ qtdIni: 0, custoCents: 0 }, undefined)).toBe(0);
    // 25 * 600 + 10 * 3000 = 15000 + 30000 = 45000 cents (R$ 450,00)
    expect(computeStockValueCents(db)).toBe(45000);
  });

  it('cobre todos os fluxos de cloudSync (login, pull, push, 409 conflict, 401 revoked, 503 offline e syncUsers)', async () => {
    const db = createBlankDb();
    expect(getCloudToken()).toBeNull();
    expect(getStoredCloudRev()).toBe(0);

    setStoredCloudRev(4.8);
    expect(getStoredCloudRev()).toBe(4);

    // 1. Login OK
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          token: 'tok.sig',
          usedMaster: false,
          rev: 7,
          updatedAt: 1700000000000,
          actor: { id: 'u1', codigo: 'USR-1', login: 'adm', nome: 'Adm', perfil: 'admin', ativo: true },
          users: [],
          db,
        }),
        { status: 200 },
      ),
    );
    const loginOk = await cloudLogin('adm', '1234', db, []);
    expect(loginOk.ok).toBe(true);
    expect(getCloudToken()).toBe('tok.sig');
    expect(getStoredCloudRev()).toBe(7);

    // 2. Login 401 + 503 + network throw
    globalThis.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: false, error: 'Inválido' }), { status: 401 }));
    const login401 = await cloudLogin('adm', 'bad', db, []);
    expect(login401.ok).toBe(false);

    globalThis.fetch = vi.fn().mockResolvedValue(new Response('', { status: 503 }));
    const login503 = await cloudLogin('adm', '1234', db, []);
    expect(login503.ok).toBe(false);
    if (!login503.ok) expect(login503.unavailable).toBe(true);

    globalThis.fetch = vi.fn().mockRejectedValue(new Error('net'));
    const loginErr = await cloudLogin('adm', '1234', db, []);
    expect(loginErr.ok).toBe(false);

    // 3. Pull changed + unchanged + 400 + 503 + throw + 401 revoked
    setCloudToken('tok.sig');
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, changed: false, rev: 7, updatedAt: 1700000000500 }), { status: 200 }),
    );
    const pullSame = await cloudPull(7);
    expect(pullSame.ok).toBe(true);

    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: false }), { status: 400 }),
    );
    const pull400 = await cloudPull(7);
    expect(pull400.ok).toBe(false);

    globalThis.fetch = vi.fn().mockResolvedValue(new Response('', { status: 503 }));
    const pull503 = await cloudPull(7);
    expect(pull503.ok).toBe(false);

    globalThis.fetch = vi.fn().mockRejectedValue(new Error('net'));
    const pullThrow = await cloudPull(7);
    expect(pullThrow.ok).toBe(false);

    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          changed: true,
          rev: 8,
          updatedAt: 1700000001000,
          updatedBy: 'adm',
          actor: { id: 'u1', codigo: 'USR-1', login: 'adm', nome: 'Adm', perfil: 'admin', ativo: true },
          users: [],
          db,
        }),
        { status: 200 },
      ),
    );
    const pullOk = await cloudPull(7);
    expect(pullOk.ok).toBe(true);
    if (pullOk.ok) expect(pullOk.rev).toBe(8);

    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: false, code: 'SESSION_REVOKED', error: 'Revogada' }), { status: 401 }),
    );
    const pullRevoked = await cloudPull(8);
    expect(pullRevoked.ok).toBe(false);
    if (!pullRevoked.ok) expect(pullRevoked.revoked).toBe(true);
    expect(getCloudToken()).toBeNull();

    // 4. Push OK + 400 + 409 Conflict + 401 + 500 + network error
    setCloudToken('tok.sig');
    globalThis.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: false }), { status: 400 }));
    const push400 = await cloudPushDb(8, db);
    expect(push400.ok).toBe(false);

    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, rev: 9, updatedAt: 1700000002000 }), { status: 200 }),
    );
    const pushOk = await cloudPushDb(8, db);
    expect(pushOk.ok).toBe(true);

    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: false, rev: 10, updatedAt: 1700000003000, users: [], db }), { status: 409 }),
    );
    const pushConflict = await cloudPushDb(8, db);
    expect(pushConflict.ok).toBe(false);
    if (!pushConflict.ok) expect(pushConflict.conflict).toBe(true);

    globalThis.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: false, code: 'SESSION_REVOKED' }), { status: 401 }));
    const push401 = await cloudPushDb(10, db);
    expect(push401.ok).toBe(false);

    setCloudToken('tok.sig');
    globalThis.fetch = vi.fn().mockResolvedValue(new Response('', { status: 500 }));
    const push500 = await cloudPushDb(10, db);
    expect(push500.ok).toBe(false);

    globalThis.fetch = vi.fn().mockRejectedValue(new Error('offline'));
    const pushNet = await cloudPushDb(10, db);
    expect(pushNet.ok).toBe(false);

    // 5. cloudSyncUsers OK + 403 + 400 + 503 + throw + no token
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, rev: 11, updatedAt: 1700000004000, users: [] }), { status: 200 }),
    );
    const usersOk = await cloudSyncUsers([]);
    expect(usersOk.ok).toBe(true);

    globalThis.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: false }), { status: 400 }));
    const users400 = await cloudSyncUsers([]);
    expect(users400.ok).toBe(false);

    globalThis.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: false, error: 'Proibido' }), { status: 403 }));
    const users403 = await cloudSyncUsers([]);
    expect(users403.ok).toBe(false);

    globalThis.fetch = vi.fn().mockResolvedValue(new Response('', { status: 503 }));
    const users503 = await cloudSyncUsers([]);
    expect(users503.ok).toBe(false);

    globalThis.fetch = vi.fn().mockRejectedValue(new Error('offline'));
    const usersNet = await cloudSyncUsers([]);
    expect(usersNet.ok).toBe(false);

    clearCloudSession();
    const pullNoTok = await cloudPull(0);
    const pushNoTok = await cloudPushDb(0, db);
    const usersNoTok = await cloudSyncUsers([]);
    expect(pullNoTok.ok).toBe(false);
    expect(pushNoTok.ok).toBe(false);
    expect(usersNoTok.ok).toBe(false);
  });

  it('calcula precificação completa de serviço, resumo de pedido e inferência de categoria', () => {
    expect(calculateMaterialSubtotalCents(-2, 500)).toBe(0);
    expect(calculateMaterialSubtotalCents(2, -500)).toBe(0);
    expect(calculateMaterialSubtotalCents(1.25, 620)).toBe(775);

    const svc = calculateServicePricing({
      materiais: [
        { quantidadeUtilizada: 0.95, custoUnitarioCents: 3000 },
        { quantidadeUtilizada: 0.71, custoUnitarioCents: 620 },
      ],
      custoMaoDeObraCents: 5000,
      valorVendaTotalCents: 45000,
    });
    expect(svc.custoTotalMateriaisCents).toBe(3290);
    expect(svc.custoTotalServicoCents).toBe(8290);
    expect(svc.lucroBrutoCents).toBe(36710);
    expect(svc.margemLucroPercentual).toBeGreaterThan(80);
    expect(svc.markupPercentual).toBeGreaterThan(400);

    const zeroSvc = calculateServicePricing({
      materiais: [],
      custoMaoDeObraCents: -10,
      valorVendaTotalCents: 0,
    });
    expect(zeroSvc.margemLucroPercentual).toBe(0);
    expect(zeroSvc.markupPercentual).toBe(0);

    const items: OrderItem[] = [
      {
        id: 'i1',
        produtoId: 'p1',
        desc: 'Painel 26m',
        unid: 'un',
        larg: 0,
        alt: 0,
        comp: 0,
        qtd: 1,
        precoUnitCents: 45000,
        base: 1,
        totalCents: 45000,
        consumo: 0.95,
        area: 0,
        custoCents: 4044,
        custoMaoDeObraCents: 5000,
        materiaisComposicao: [
          {
            materialId: 'm1',
            nome: 'Laranja',
            unidadeMedida: 'm',
            quantidadeUtilizada: 0.95,
            custoUnitarioCents: 3000,
            custoSubtotalCents: 2850,
          },
        ],
      },
      {
        id: 'i2',
        produtoId: 'p2',
        desc: 'Faixa extra',
        unid: 'un',
        larg: 0,
        alt: 0,
        comp: 0,
        qtd: 1,
        precoUnitCents: 5000,
        base: 1,
        totalCents: 5000,
        consumo: 1,
        area: 0,
        custoCents: 1000,
      },
    ];
    const orderSummary = calculateOrderPricingSummary(items, 50000);
    expect(orderSummary.custoTotalMateriaisCents).toBe(3850);
    expect(orderSummary.custoMaoDeObraCents).toBe(5000);
    expect(orderSummary.lucroBrutoCents).toBe(41150);

    expect(inferMaterialCategoryType('Adesivos', 'ferramenta')).toBe('ferramenta');
    expect(inferMaterialCategoryType('Equipamentos e Ferramentas')).toBe('ferramenta');
    expect(inferMaterialCategoryType('Uso Diário / Consumível')).toBe('consumivel');
    expect(inferMaterialCategoryType('Adesivos Refletivos')).toBe('insumo');
  });

  it('registra auditoria encadeada com snapshot antes/depois mantendo integridade da cadeia', () => {
    const db = createBlankDb();
    const entry = appendAuditWithDiff(
      db,
      'ATUALIZAR',
      'cliente',
      'CLI-001',
      'Atualizou telefone do cliente',
      'YURIKNARF',
      { fone: '69999990000' },
      { fone: '69999991111' },
    );
    expect(entry.extra).toMatchObject({
      antes: { fone: '69999990000' },
      depois: { fone: '69999991111' },
    });
    const nullDiff = appendAuditWithDiff(db, 'EXCLUIR', 'cliente', 'CLI-001', 'Movido para lixeira', 'YURIKNARF', undefined, undefined);
    expect(nullDiff.extra).toMatchObject({ antes: null, depois: null });
    expect(verifyAuditChain(db).ok).toBe(true);
  });

  it('valida NFS-e, mesclagem de conflito, inatividade de clientes e restauração de backup v6', () => {
    const remote = createBlankDb();
    const local = createBlankDb();
    remote.seq.cli = 10;
    local.seq.cli = 12;
    remote.alertas.ativos.push('a1');
    local.alertas.ativos.push('a2');
    const merged = mergeErpDatabases(remote, local);
    expect(merged.seq.cli).toBe(12);
    expect(merged.alertas.ativos).toEqual(['a1', 'a2']);

    expect(evaluateClientInactivityAlert(15).active).toBe(false);
    expect(evaluateClientInactivityAlert(30).active).toBe(true);
    expect(evaluateClientInactivityAlert(35).active).toBe(false);
    expect(evaluateClientInactivityAlert(61).cycleNumber).toBe(2);

    const backupText = JSON.stringify({ app: 'rondotanques-adesivos-erp', v: 6, exportado: new Date().toISOString(), state: merged });
    expect(parseBackupEnvelope(backupText).ok).toBe(true);
    expect(parseBackupEnvelope('not-json').ok).toBe(false);
    expect(parseBackupEnvelope(JSON.stringify({ invalid: true })).ok).toBe(false);

    const db = createBlankDb();
    db.veiculos.push({
      id: 'v1',
      codigo: 'VEI-1',
      clienteId: 'c1',
      placa: 'ABC1D23',
      modelo: 'Tanque 30m³',
      tipo: 'Tanque',
      comprimento: 14,
      ano: 2024,
      criado: Date.now(),
    });
    const order = {
      id: 'o1',
      codigo: 'ORC-1',
      os: 'OS-1',
      clienteId: 'c1',
      veiculoIds: ['v1'],
      fase: 'expedicao' as const,
      prodEtapa: 2,
      itens: [
        {
          id: 'i1',
          produtoId: 'p1',
          desc: 'Painel 26m',
          unid: 'un' as const,
          larg: 0,
          alt: 0,
          comp: 0,
          qtd: 1,
          precoUnitCents: 45000,
          base: 1,
          totalCents: 45000,
          consumo: 0.95,
          area: 0,
          custoCents: 4044,
          veiculoPlaca: 'ABC1D23',
        },
      ],
      desconto: 0,
      freteCents: 0,
      condicao: 'avista',
      prazoDias: 5,
      prazo: '2026-12-30',
      validade: '2026-12-31',
      entregaTipo: 'retirada' as const,
      criado: Date.now(),
      consumos: [],
      anexos: [],
      checklist: [],
      historico: [],
    } as unknown as Order;
    expect(evaluateNfseEligibility({ ...order, fase: 'cancelado' }).eligible).toBe(false);
    expect(evaluateNfseEligibility(order).eligible).toBe(true);
    const draft = buildNfseDpsDraft(order, db);
    expect(draft.discriminacao).toContain('ABC1D23');
    expect(formatNfseClipboardSummary(draft)).toContain('ORC-1');

    // Cobertura adicional de helpers de fase, datas e merge com chaves ausentes
    expect(formatOrderPhase('orcamento')).toBeTruthy();
    expect(formatOrderPhase('producao')).toBeTruthy();
    expect(formatOrderPhase('qualidade')).toBeTruthy();
    expect(formatOrderPhase('expedicao')).toBeTruthy();
    expect(formatOrderPhase('concluido')).toBeTruthy();
    expect(formatOrderPhase('cancelado')).toBeTruthy();
    expect(formatOrderPhase('perdido')).toBeTruthy();
    expect(formatDateBr('')).toBe('—');
    expect(formatDateBr('invalida')).toBe('invalida');
    expect(daysToIso('')).toBeNull();
    expect(daysToIso('2026-12-30')).not.toBeNull();
    expect(isoOfTs(Date.now())).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const sparseA = createBlankDb();
    const sparseB = createBlankDb();
    delete sparseA.seq.cli;
    sparseB.seq.cli = 4;
    expect(mergeErpDatabases(sparseA, sparseB).seq.cli).toBe(4);
    expect(mergeErpDatabases(sparseB, sparseA).seq.cli).toBe(4);
    expect(calculateOrderPricingSummary([], 0).margemLucroPercentual).toBe(0);
    expect(calculateOrderPricingSummary([], 10000).markupPercentual).toBe(0);
  });
});
