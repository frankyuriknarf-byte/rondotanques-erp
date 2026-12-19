import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { App } from '../src/App.js';
import { ackAlert, computeAlerts, snoozeAlert } from '../src/domain/alerts.js';
import { appendAudit, verifyAuditChain } from '../src/domain/audit.js';
import { buildMonochromeLogoSvgHtml, buildOrbitalEmblemWatermarkSvgHtml } from '../src/domain/brandLogo.js';
import {
  calcItem,
  classifyOrderManchester,
  deriveOrderPaymentState,
  effectiveMaterialMinStock,
  materialSaldo,
  resolveOrderItemMaterials,
} from '../src/domain/calc.js';
import { EMPRESA_FIXA, EMPRESA_PAGAMENTO, MEI_ANUAL_LIMITE_CENTS, formatOrderPhase } from '../src/domain/constants.js';
import { buildOverviewTimeline, computePeriodAccounting } from '../src/domain/chartData.js';
import { addDaysIso, isoOfTs, todayIso } from '../src/domain/dates.js';
import {
  buildDeliveryWarrantyHtml,
  buildProposalHtml,
  buildReportHtml,
  buildWorkOrderHtml,
} from '../src/domain/documents.js';
import { formatInstallmentLabel } from '../src/domain/money.js';
import { validateSettlementProof } from '../src/domain/pix.js';
import { createBlankDb, seedDemoDb } from '../src/domain/seed.js';
import { reduceOrCancelOrderDeficits, registerCoilLotInDb } from '../src/domain/stockService.js';
import type { Client, ErpDatabase, Material, Order, OrderAuthorizer, OrderItem, StockLot } from '../src/domain/types.js';
import {
  approveOrder,
  autoSettleOrderPayment,
  backOrderPhase,
  cancelOrder,
  changeOrderPaymentMethod,
  concludeOrder,
  inspectOrder,
  reopenOrder,
  reviveOrder,
  scheduleOrderDelivery,
  sendOrderToQuality,
  settleFinancialEntry,
  supplementOrderInExecution,
} from '../src/domain/workflow.js';
import { ErpProvider, useErp } from '../src/store/erpStore.js';
import { BACKUP_PRE_V6_KEY, SCHEMA_VERSION, isValidDbSnapshot, migrateDbSnapshot, parseBackupEnvelope, persistDb } from '../src/store/persistence.js';

const AUTHORIZER_CLIENT: OrderAuthorizer = {
  tipo: 'cliente',
  nome: 'Marcos Silva Frota',
  cargo: 'Gestor de Frotas',
  documento: '12345678909',
  contato: '(69) 99988-1122',
  autorizadoEm: 1_765_000_000_000,
  registradoPor: 'YURIKNARF',
};

function makeRollMaterial(overrides: Partial<Material> = {}): Material {
  return {
    id: overrides.id ?? 'mat-laranja',
    codigo: overrides.codigo ?? 'MAT-0001',
    sku: overrides.sku ?? 'COR-001',
    nome: overrides.nome ?? 'Adesivo Laranja Refletivo',
    cor: overrides.cor ?? 'Laranja Refletivo',
    corHex: overrides.corHex ?? '#F97316',
    classe: overrides.classe ?? 'Película refletiva',
    unidade: overrides.unidade ?? 'm',
    largura: overrides.largura ?? 1.22,
    minRetro: overrides.minRetro ?? 250,
    garantiaAnos: overrides.garantiaAnos ?? 7,
    estoqueMin: overrides.estoqueMin ?? 2,
    custoCents: overrides.custoCents ?? 4_000,
    fornecedorId: overrides.fornecedorId ?? '',
    inativo: overrides.inativo ?? false,
    ...overrides,
  };
}

function makeOrderItem(overrides: Partial<OrderItem> = {}): OrderItem {
  return {
    id: overrides.id ?? 'it-1',
    produtoId: overrides.produtoId ?? '',
    desc: overrides.desc ?? 'Serviço',
    unid: overrides.unid ?? 'un',
    larg: overrides.larg ?? 1,
    alt: overrides.alt ?? 1,
    comp: overrides.comp ?? 1,
    qtd: overrides.qtd ?? 1,
    precoUnitCents: overrides.precoUnitCents ?? 10_000,
    base: overrides.base ?? 1,
    totalCents: overrides.totalCents ?? 10_000,
    consumo: overrides.consumo ?? 0,
    area: overrides.area ?? 0,
    custoCents: overrides.custoCents ?? 0,
    ...overrides,
  };
}

function makeOrder(db: ErpDatabase, overrides: Partial<Order> = {}): Order {
  const existingCli = db.clientes[0];
  let cli: Client;
  if (existingCli) {
    cli = existingCli;
  } else {
    cli = {
      id: 'cli-test',
      codigo: 'CLI-0001',
      nome: 'Transportadora Rondônia Ltda',
      tipo: 'PJ',
      doc: '11222333000181',
      fone: '(69) 99988-1122',
      email: 'frota@rondonia.test',
      cidade: 'Vilhena - RO',
      endereco: 'BR-364 Km 10',
      criado: Date.now(),
    };
    db.clientes.push(cli);
  }

  const codigo = overrides.codigo ?? 'OV-00099';
  const ord: Order = {
    id: overrides.id ?? 'ord-v2-1',
    codigo,
    ov: overrides.ov ?? codigo,
    rastreio: overrides.rastreio ?? `RT-${codigo.replace(/[^0-9]/g, '') || '00099'}`,
    clienteId: overrides.clienteId ?? cli.id,
    veiculoIds: overrides.veiculoIds ?? [],
    itens: overrides.itens ?? [],
    desconto: overrides.desconto ?? 0,
    freteCents: overrides.freteCents ?? 0,
    condicao: overrides.condicao ?? 'avista',
    formaPagamento: overrides.formaPagamento ?? 'PIX',
    prazoDias: overrides.prazoDias ?? 5,
    validade: overrides.validade ?? addDaysIso(todayIso(), 15),
    entregaTipo: overrides.entregaTipo ?? 'instalacao',
    prioridade: overrides.prioridade ?? 'normal',
    obs: overrides.obs ?? 'Ordem de auditoria v2',
    fase: overrides.fase ?? 'orcamento',
    prodEtapa: overrides.prodEtapa ?? 0,
    enviado: overrides.enviado ?? false,
    criado: overrides.criado ?? Date.now(),
    vendedor: overrides.vendedor ?? 'YURIKNARF',
    retrabalhos: overrides.retrabalhos ?? 0,
    historico: overrides.historico ?? [],
    consumos: overrides.consumos ?? [],
    inspecoes: overrides.inspecoes ?? [],
    ...overrides,
  };
  db.pedidos.push(ord);
  return ord;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('Auditoria Funcional Persistente — Rondotanques ERP v2', () => {
  it('Pilar 1: impõe meta mínima de 5m, calcula consumo fixo vs proporcional, permite déficit não-bloqueante com reconciliação FIFO e exige cor em serviço avulso', () => {
    const db = createBlankDb();
    const laranja = makeRollMaterial({ id: 'm-lar', sku: 'COR-LAR', nome: 'Laranja Refletivo', cor: 'Laranja', estoqueMin: 1 });
    const preto = makeRollMaterial({ id: 'm-pre', codigo: 'MAT-0002', sku: 'COR-PRE', nome: 'Preto Fosco', cor: 'Preto Fosco', estoqueMin: 8, custoCents: 2_500 });
    const espatula = makeRollMaterial({
      id: 'm-ferr',
      codigo: 'MAT-0003',
      sku: 'FER-001',
      nome: 'Espátula de Feltro',
      classe: 'Equipamento / Ferramenta',
      unidade: 'un',
      largura: 0,
      estoqueMin: 3,
      custoCents: 1_500,
    });
    db.materiais.push(laranja, preto, espatula);

    // Regra de meta mínima unificada de 5,00 m para adesivos/lineares, preservando mínimos maiores ou por unidade em ferramentas
    expect(effectiveMaterialMinStock(laranja)).toBe(5);
    expect(effectiveMaterialMinStock(preto)).toBe(8);
    expect(effectiveMaterialMinStock(espatula)).toBe(3);

    // Serviço pré-estabelecido fixo vs proporcional
    db.produtos.push(
      {
        id: 'prod-fixo',
        codigo: 'PRD-0001',
        sku: 'SRV-FIXO',
        nome: 'Painel Refletivo 26m Fixo',
        categoria: 'Sinalização',
        unidade: 'un',
        materialId: laranja.id,
        consumo: 1.45,
        larguraPadrao: 1.22,
        alturaPadrao: 0.5,
        precoCents: 45_000,
        custoMOCents: 5_000,
        perda: 0,
        consumoModo: 'fixo_servico',
        composicao: [
          { id: 'sp1', materialId: laranja.id, qtdPorUnidade: 1.45 },
          { id: 'sp2', materialId: preto.id, qtdPorUnidade: 1.0 },
        ],
        inativo: false,
      },
      {
        id: 'prod-prop',
        codigo: 'PRD-0002',
        sku: 'SRV-PROP',
        nome: 'Faixa Lateral Proporcional',
        categoria: 'Faixa Refletiva',
        unidade: 'ml',
        materialId: laranja.id,
        consumo: 1.1,
        larguraPadrao: 0.05,
        alturaPadrao: 0.05,
        precoCents: 6_000,
        custoMOCents: 500,
        perda: 0,
        consumoModo: 'proporcional_base',
        composicao: [{ id: 'sp3', materialId: laranja.id, qtdPorUnidade: 1.1 }],
        inativo: false,
      },
    );

    const fixedCalc = calcItem(
      makeOrderItem({
        id: 'it-f',
        produtoId: 'prod-fixo',
        desc: 'Painel Fixo',
        unid: 'un',
        qtd: 2,
        larg: 5,
        alt: 4,
        precoUnitCents: 45_000,
        totalCents: 90_000,
      }),
      db,
    );
    const fixedMats = resolveOrderItemMaterials(fixedCalc, db);
    expect(fixedMats.find((x) => x.materialId === laranja.id)?.qtdTotal).toBe(2.9);
    expect(fixedMats.find((x) => x.materialId === preto.id)?.qtdTotal).toBe(2.0);

    const propCalc = calcItem(
      makeOrderItem({ id: 'it-p', produtoId: 'prod-prop', desc: 'Faixa 3m', unid: 'ml', qtd: 1, comp: 3, precoUnitCents: 6_000, totalCents: 18_000 }),
      db,
    );
    expect(resolveOrderItemMaterials(propCalc, db)[0]?.qtdTotal).toBe(3.3);

    // Serviço avulso sem cor/metragem deve ser bloqueado na aprovação
    const customNoColor = makeOrderItem({
      id: 'it-av-0',
      produtoId: '',
      custom: true,
      desc: 'Plotagem personalizada sem cor',
      precoUnitCents: 20_000,
      totalCents: 20_000,
    });
    const ordBadAvulso = makeOrder(db, { id: 'ord-bad-av', codigo: 'OV-00010', itens: [customNoColor] });
    const badApprove = approveOrder(db, ordBadAvulso.id, { autorizador: AUTHORIZER_CLIENT, descontarEstoque: true }, 'YURIKNARF');
    expect(badApprove.ok).toBe(false);

    // Aprovação de item avulso COM composicaoAvulsa grava origem 'avulso_personalizado'
    ordBadAvulso.itens = [
      {
        ...customNoColor,
        composicaoAvulsa: [{ id: 'ca-1', materialId: preto.id, qtdPorUnidade: 1.5 }],
      },
    ];
    registerCoilLotInDb(db, {
      materialId: preto.id,
      qtdIni: 10,
      largura: 1.22,
      custoCents: 2_500,
      loteFab: 'BOB-PRETO-01',
      nf: 'NF-100',
      validade: addDaysIso(todayIso(), 180),
      fornecedorId: '',
    });
    const okAvulso = approveOrder(db, ordBadAvulso.id, { autorizador: AUTHORIZER_CLIENT, descontarEstoque: true }, 'YURIKNARF');
    expect(okAvulso.ok).toBe(true);
    expect(db.movEstoque.some((m) => m.ref === ordBadAvulso.codigo && m.origem === 'avulso_personalizado')).toBe(true);

    // Déficit não-bloqueante + reconciliação FIFO de pequenos fornecedores (lote nunca negativo)
    registerCoilLotInDb(db, {
      materialId: laranja.id,
      qtdIni: 0.8,
      largura: 1.22,
      custoCents: 4_000,
      loteFab: 'PEQ-FORN-1',
      nf: 'NF-001',
      validade: addDaysIso(todayIso(), 90),
      fornecedorId: '',
    });
    const fixedSingle = calcItem(
      makeOrderItem({ id: 'it-f1', produtoId: 'prod-fixo', desc: 'Painel 26m', qtd: 1, precoUnitCents: 45_000, totalCents: 45_000 }),
      db,
    );
    const ordDef = makeOrder(db, { id: 'ord-def-1', codigo: 'OV-00011', itens: [fixedSingle] });
    const defApprove = approveOrder(db, ordDef.id, { autorizador: AUTHORIZER_CLIENT, descontarEstoque: true, allowDeficit: true }, 'YURIKNARF');
    expect(defApprove.ok).toBe(true);
    expect(materialSaldo(db, laranja.id)).toBe(0);
    expect(db.lotes.every((l) => l.qtd >= 0)).toBe(true);

    const openDef = db.deficits.find((d) => d.orderId === ordDef.id && d.materialId === laranja.id);
    expect(openDef?.status).toBe('aberto');
    expect(openDef?.qtdAberta).toBe(0.65);

    // Pequeno fornecedor entrega 0.40 m -> liquida parcial e deixa 0.25 m em aberto
    const entry1 = registerCoilLotInDb(db, {
      materialId: laranja.id,
      qtdIni: 0.4,
      largura: 1.22,
      custoCents: 4_200,
      loteFab: 'PEQ-FORN-2',
      nf: 'NF-002',
      validade: addDaysIso(todayIso(), 90),
      fornecedorId: '',
    });
    expect(entry1.ok).toBe(true);
    if (entry1.ok) expect(entry1.reconciledMeters).toBe(0.4);
    expect(openDef?.qtdAberta).toBe(0.25);
    expect(openDef?.status).toBe('aberto');

    // Segundo fornecedor entrega 1.00 m -> liquida 0.25 m restantes e mantém 0.75 m em saldo
    const entry2 = registerCoilLotInDb(db, {
      materialId: laranja.id,
      qtdIni: 1.0,
      largura: 1.22,
      custoCents: 4_100,
      loteFab: 'PEQ-FORN-3',
      nf: 'NF-003',
      validade: addDaysIso(todayIso(), 90),
      fornecedorId: '',
    });
    expect(entry2.ok).toBe(true);
    if (entry2.ok) expect(entry2.reconciledMeters).toBe(0.25);
    expect(openDef?.status).toBe('reconciliado');
    expect(openDef?.qtdAberta).toBe(0);
    expect(materialSaldo(db, laranja.id)).toBe(0.75);
    expect(db.movEstoque.filter((m) => m.tipo === 'reconciliacao_deficit').length).toBe(2);

    // Cancelamento anula déficits em aberto
    const ordVoid = makeOrder(db, { id: 'ord-void-def', codigo: 'OV-00012', itens: [fixedSingle] });
    approveOrder(db, ordVoid.id, { autorizador: AUTHORIZER_CLIENT, descontarEstoque: true, allowDeficit: true }, 'YURIKNARF');
    const voidDefBefore = db.deficits.find((d) => d.orderId === ordVoid.id);
    expect(voidDefBefore?.status).toBe('aberto');
    expect(voidDefBefore?.qtdAberta).toBe(0.7);
    cancelOrder(db, ordVoid.id, 'Cliente desistiu antes da compra', 'YURIKNARF');
    expect(voidDefBefore?.status).toBe('cancelado');
    expect(voidDefBefore?.qtdAberta).toBe(0);
  });

  it('Pilar 2: alertas diários de estoque mínimo (<5m) retornam automaticamente na virada de dia após ciência', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T14:00:00Z'));

    const db = createBlankDb();
    const branco = makeRollMaterial({ id: 'm-alerta', sku: 'COR-ALT', nome: 'Branco Refletivo', estoqueMin: 2 });
    db.materiais.push(branco);
    registerCoilLotInDb(db, {
      materialId: branco.id,
      qtdIni: 3.5,
      largura: 1.22,
      custoCents: 3_900,
      loteFab: 'BOB-LOW',
      nf: 'NF-LOW',
      validade: addDaysIso(todayIso(), 60),
      fornecedorId: '',
    });

    const day1Alerts = computeAlerts(db);
    const stockAlertKey = `estoque:min:${branco.id}`;
    expect(day1Alerts.some((a) => a.key === stockAlertKey && a.titulo.includes('Estoque baixo'))).toBe(true);

    // Operador reconhece o alerta no dia 06/12 -> oculto no mesmo dia
    ackAlert(db, stockAlertKey, 'Compra solicitada hoje');
    expect(computeAlerts(db).some((a) => a.key === stockAlertKey)).toBe(false);

    // Virada do dia em Porto Velho (07/12/2026) -> alerta diário volta automaticamente enquanto < 5m
    vi.setSystemTime(new Date('2026-12-07T14:00:00Z'));
    expect(computeAlerts(db).some((a) => a.key === stockAlertKey)).toBe(true);
  });

  it('Pilar 3: exige autorizador completo, permite 1 suplemento até Execução e bloqueia permanentemente em Qualidade/Retrabalho', () => {
    const db = createBlankDb();
    const laranja = makeRollMaterial({ id: 'm-sup', sku: 'COR-SUP', nome: 'Laranja Refletivo', estoqueMin: 5 });
    db.materiais.push(laranja);
    registerCoilLotInDb(db, {
      materialId: laranja.id,
      qtdIni: 50,
      largura: 1.22,
      custoCents: 4_000,
      loteFab: 'BOB-50',
      nf: 'NF-50',
      validade: addDaysIso(todayIso(), 365),
      fornecedorId: '',
    });
    db.produtos.push({
      id: 'p-sup',
      codigo: 'PRD-0010',
      sku: 'SRV-SUP',
      nome: 'Faixa Base',
      categoria: 'Faixa Refletiva',
      unidade: 'un',
      materialId: laranja.id,
      consumo: 2,
      larguraPadrao: 1.22,
      alturaPadrao: 0.5,
      precoCents: 30_000,
      custoMOCents: 2_000,
      perda: 0,
      consumoModo: 'fixo_servico',
      composicao: [{ id: 's1', materialId: laranja.id, qtdPorUnidade: 2 }],
      inativo: false,
    });

    const item1 = calcItem(
      makeOrderItem({ id: 'i-1', produtoId: 'p-sup', desc: 'Faixa Base', qtd: 1, precoUnitCents: 30_000, totalCents: 30_000 }),
      db,
    );
    const ord = makeOrder(db, { id: 'ord-sup', codigo: 'OV-00020', itens: [item1], condicao: '30_60_90', formaPagamento: 'Boleto' });

    // Falha sem autorizador ou com campos incompletos
    expect(approveOrder(db, ord.id, {}, 'YURIKNARF').ok).toBe(false);
    expect(
      approveOrder(db, ord.id, { autorizador: { ...AUTHORIZER_CLIENT, documento: '' } }, 'YURIKNARF').ok,
    ).toBe(false);

    // Aprovação válida fixa modalidade Parcelado (1 de 3)
    const okApprove = approveOrder(
      db,
      ord.id,
      {
        autorizador: AUTHORIZER_CLIENT,
        condicao: '30_60_90',
        modalidade: 'parcelado',
        parcelasTotal: 3,
        formaPagamento: 'Boleto',
        descontarEstoque: true,
      },
      'YURIKNARF',
    );
    expect(okApprove.ok).toBe(true);
    const finRecs = db.financeiro.filter((f) => f.ref === ord.id && f.tipo === 'receber');
    expect(finRecs.length).toBe(3);
    const firstRec = finRecs[0];
    expect(firstRec).toBeDefined();
    if (firstRec) {
      expect(formatInstallmentLabel(firstRec)).toBe('1 de 3');
    }
    expect(deriveOrderPaymentState(ord, db).parcelasLabel).toContain('1 de 3');

    // Primeiro suplemento em Execução funciona (acréscimo positivo gera lançamento 'suplemento_execucao')
    const addedItem = makeOrderItem({
      id: 'i-sup-2',
      produtoId: '',
      desc: 'Emblema adicional',
      precoUnitCents: 12_000,
      totalCents: 12_000,
      composicaoAvulsa: [{ id: 'ca-sup', materialId: laranja.id, qtdPorUnidade: 0.5 }],
    });
    const sup1 = supplementOrderInExecution(db, ord.id, { addedItems: [addedItem], motivo: 'Cliente incluiu emblema na porta' }, 'YURIKNARF');
    expect(sup1.ok).toBe(true);
    if (sup1.ok) expect(sup1.deltaCents).toBe(12_000);
    expect(db.financeiro.some((f) => f.ref === ord.id && f.origem === 'suplemento_execucao' && !f.cancelado)).toBe(true);

    // Segundo acréscimo em Execução consolida no MESMO único lançamento suplementar em aberto (nunca prolifera boletos extras)
    const sup2Merged = supplementOrderInExecution(
      db,
      ord.id,
      {
        addedItems: [{ ...addedItem, id: 'i-sup-3', desc: 'Número extra', precoUnitCents: 8_000, totalCents: 8_000 }],
        motivo: 'Segundo acréscimo ainda em execução',
      },
      'YURIKNARF',
    );
    expect(sup2Merged.ok).toBe(true);
    const unpaidSupps = db.financeiro.filter(
      (f) => f.ref === ord.id && f.origem === 'suplemento_execucao' && !f.cancelado && !f.pago,
    );
    expect(unpaidSupps.length).toBe(1);
    expect(unpaidSupps[0]?.valorCents).toBe(20_000);

    // Quita o único suplemento acumulado e tenta redução abaixo do valor já pago -> deve bloquear
    const supFin = unpaidSupps[0];
    expect(supFin).toBeDefined();
    if (supFin) {
      expect(settleFinancialEntry(db, supFin.id, todayIso(), 'Dinheiro', 'YURIKNARF', Date.now(), '').ok).toBe(true);
    }
    const badNegSup = supplementOrderInExecution(
      db,
      ord.id,
      {
        updatedItems: [{ ...item1, precoUnitCents: 5_000, totalCents: 5_000 }],
        motivo: 'Tentativa redução abaixo do pago',
      },
      'YURIKNARF',
    );
    expect(badNegSup.ok).toBe(false);

    // Avançar para Qualidade ativa trava permanente (postExecutionLockedAt)
    sendOrderToQuality(db, ord.id, 'YURIKNARF');
    expect(ord.postExecutionLockedAt).toBeTruthy();

    // Mesmo após reprovação em Qualidade (retorno para Execução / retrabalho), a trava permanece imutável
    inspectOrder(db, ord.id, { leitura: 150, checklist: [true, false, true, true], obs: 'Ajustar canto', aprovado: false }, 'YURIKNARF');
    expect(ord.fase).toBe('producao');
    expect(ord.retrabalhos).toBe(1);
    expect(
      supplementOrderInExecution(db, ord.id, { addedItems: [{ ...addedItem, id: 'i-sup-late' }], motivo: 'Pós-qualidade' }, 'YURIKNARF').ok,
    ).toBe(false);
    expect(changeOrderPaymentMethod(db, ord.id, 'avista', 'PIX', true, 'YURIKNARF').ok).toBe(false);
    expect(reopenOrder(db, ord.id, 'Tentativa voltar orçamento', 'YURIKNARF').ok).toBe(false);
    expect(reviveOrder(db, ord.id, 'YURIKNARF').ok).toBe(false);
  });

  it('Pilar 4: bloqueia comprovantes sintéticos ou reutilizados entre pedidos e aplica Escala Manchester de 4 cores com saída do Verde', () => {
    const db = createBlankDb();
    const ord1 = makeOrder(db, {
      id: 'ord-m-1',
      codigo: 'OV-00031',
      itens: [makeOrderItem({ id: 'im1', desc: 'Kit A', precoUnitCents: 20_000, totalCents: 20_000, composicaoAvulsa: [] })],
    });
    const ord2 = makeOrder(db, {
      id: 'ord-m-2',
      codigo: 'OV-00032',
      itens: [makeOrderItem({ id: 'im2', desc: 'Kit B', precoUnitCents: 20_000, totalCents: 20_000, composicaoAvulsa: [] })],
    });

    // Azul = Orçamento
    expect(classifyOrderManchester(ord1, db).color).toBe('azul');
    expect(classifyOrderManchester(ord1, db).isExecutedArchive).toBe(false);

    // Amarelo = Execução / Entrega / Concluído sem quitação verificada
    approveOrder(db, ord1.id, { autorizador: AUTHORIZER_CLIENT, formaPagamento: 'PIX', descontarEstoque: false }, 'YURIKNARF');
    expect(classifyOrderManchester(ord1, db).color).toBe('amarelo');

    approveOrder(db, ord2.id, { autorizador: AUTHORIZER_CLIENT, formaPagamento: 'PIX', descontarEstoque: false }, 'YURIKNARF');

    // Comprovantes sintéticos ou curtos devem ser bloqueados
    expect(validateSettlementProof('PIX', 'PIX-12345', db).ok).toBe(false);
    expect(validateSettlementProof('PIX', 'CARTAO-99', db).ok).toBe(false);
    expect(validateSettlementProof('PIX', 'BAIXA-01', db).ok).toBe(false);
    expect(validateSettlementProof('PIX', '123', db).ok).toBe(false);
    expect(autoSettleOrderPayment(db, ord1.id, 'PIX', 'PIX-MANUAL-1', 'YURIKNARF').ok).toBe(false);

    // Comprovante real valida ord1
    const okPay1 = autoSettleOrderPayment(db, ord1.id, 'PIX', 'E2E0003816620261206123456', 'YURIKNARF');
    expect(okPay1.ok).toBe(true);

    // Replay do mesmo comprovante E2E em ord2 deve ser bloqueado
    const replayPay2 = autoSettleOrderPayment(db, ord2.id, 'PIX', 'E2E0003816620261206123456', 'YURIKNARF');
    expect(replayPay2.ok).toBe(false);

    // Concluir ord2 SEM pagamento verificado -> permanece AMARELO no quadro (não sai como Verde)
    sendOrderToQuality(db, ord2.id, 'YURIKNARF');
    inspectOrder(db, ord2.id, { leitura: 310, checklist: [true, true, true, true], aprovado: true }, 'YURIKNARF');
    scheduleOrderDelivery(db, ord2.id, { tipo: 'retirada', data: todayIso(), hora: '15:00', responsavel: 'Pedro' }, 'YURIKNARF');
    concludeOrder(db, ord2.id, { recebedor: 'Motorista', checklist: [true, true, true] }, 'YURIKNARF');
    const man2 = classifyOrderManchester(ord2, db);
    expect(man2.color).toBe('amarelo');
    expect(man2.isExecutedArchive).toBe(false);

    // Concluir ord1 COM pagamento verificado -> VERDE + saída automática do quadro ativo
    sendOrderToQuality(db, ord1.id, 'YURIKNARF');
    inspectOrder(db, ord1.id, { leitura: 310, checklist: [true, true, true, true], aprovado: true }, 'YURIKNARF');
    scheduleOrderDelivery(db, ord1.id, { tipo: 'retirada', data: todayIso(), hora: '15:30', responsavel: 'Pedro' }, 'YURIKNARF');
    concludeOrder(db, ord1.id, { recebedor: 'Motorista', checklist: [true, true, true] }, 'YURIKNARF');
    const man1 = classifyOrderManchester(ord1, db);
    expect(man1.color).toBe('verde');
    expect(man1.isExecutedArchive).toBe(true);

    // Vermelho = cancelado / pausado
    const ordRed = makeOrder(db, { id: 'ord-m-red', codigo: 'OV-00033' });
    cancelOrder(db, ordRed.id, 'Cancelado pelo cliente', 'YURIKNARF');
    expect(classifyOrderManchester(ordRed, db).color).toBe('vermelho');
  });

  it('Pilar 5: separa custo aplicado de adesivo vs compra de bobina, normaliza 30d/hoje sem orçamentos, aplica dual-logo A4 e respeita teto MEI', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'YURIKNARF');

    const nowTs = Date.now();
    const today = isoOfTs(nowTs);
    const todayBefore = buildOverviewTimeline(db, 'today').buckets.reduce((s, b) => s + b.revenueCents, 0);

    // Orçamento aberto inserido hoje NÃO deve somar na receita aprovada nem no gráfico "Hoje"
    makeOrder(db, {
      id: 'ord-quote-excluded',
      codigo: 'OV-QUOTE',
      fase: 'orcamento',
      criado: nowTs,
      totalCents: 999_000,
      itens: [makeOrderItem({ id: 'iq1', desc: 'Orçamento Aberto Gigante', precoUnitCents: 999_000, totalCents: 999_000 })],
    });

    const timeline30 = buildOverviewTimeline(db, '30d');
    expect(timeline30.buckets.length).toBe(30); // 30 colunas diárias individuais
    expect(timeline30.openQuotesCount).toBeGreaterThanOrEqual(1);

    const todayAfter = buildOverviewTimeline(db, 'today').buckets.reduce((s, b) => s + b.revenueCents, 0);
    expect(todayAfter).toBe(todayBefore);

    // Compra de bobina R$ 1.800 em Adesivos + Equipamento separado R$ 500
    const stickerMat = db.materiais.find((m) => m.unidade === 'm');
    expect(stickerMat).toBeDefined();
    if (stickerMat) {
      registerCoilLotInDb(
        db,
        {
          materialId: stickerMat.id,
          qtdIni: 45,
          largura: 1.22,
          custoCents: 4_000,
          valorPagoCents: 180_000,
          loteFab: 'BOB-AUDIT',
          nf: 'NF-AUDIT',
          validade: addDaysIso(today, 365),
          fornecedorId: '',
        },
        'YURIKNARF',
        nowTs,
      );
    }

    db.ativos.push({
      id: 'at-equip',
      codigo: 'PAT-0099',
      nome: 'Plotter de Recorte Industrial',
      tipo: 'equipamento',
      marca: 'Roland',
      modelo: 'GS-24',
      serie: 'RL-99',
      valorCents: 50_000,
      aquisicao: today,
      fornecedorId: '',
      local: 'Bancada Principal',
      responsavel: 'YURIKNARF',
      proxManutencao: addDaysIso(today, 180),
      estado: 'em uso',
    });

    const acct = computePeriodAccounting(db, { fromIso: addDaysIso(today, -30), toIso: today });
    expect(acct.comprasAdesivosCents).toBeGreaterThanOrEqual(180_000);
    expect(acct.excluidosNaoAdesivosCents).toBeGreaterThanOrEqual(50_000);
    expect(acct.custoAplicadoAdesivosCents).not.toBe(acct.comprasAdesivosCents);
    expect(MEI_ANUAL_LIMITE_CENTS).toBe(8_100_000);

    // Documentos A4 têm dupla marca (logo_1 marca d'água 0.055 + logo_2 cabeçalho), ocultam margem do cliente e são 100% PT-BR
    const approvedOrder = db.pedidos.find((p) => p.fase === 'concluido');
    expect(approvedOrder).toBeDefined();
    if (approvedOrder) {
      const proposalHtml = buildProposalHtml(db, approvedOrder.id, 'YURIKNARF');
      const osHtml = buildWorkOrderHtml(db, approvedOrder.id, 'YURIKNARF');
      const warrantyHtml = buildDeliveryWarrantyHtml(db, approvedOrder.id, 'YURIKNARF');
      const reportHtml = buildReportHtml(
        'Resultado & Custos',
        'Auditoria',
        ['Métrica', 'Valor'],
        [['Receita', 'R$ 100,00']],
        undefined,
        'YURIKNARF',
        db,
      );

      for (const html of [proposalHtml, osHtml, warrantyHtml, reportHtml]) {
        expect(html).toContain('a4-watermark');
        expect(html).toContain('opacity:0.055');
        expect(html).toContain('RONDOTANQUES');
        expect(html).toContain("font-family:'Poppins'");
        expect(html).not.toMatch(/\b(TXID|BR Code|SKU|Checklist|Ops workspace|Workspace|Kanban)\b/i);
      }
      expect(proposalHtml).not.toMatch(/Margem|Custo aplicado/i);
      expect(warrantyHtml).not.toMatch(/Margem|Custo aplicado/i);
    }
    expect(formatOrderPhase('producao')).toBe('Execução');
    expect(formatOrderPhase('expedicao')).toBe('Entrega');
  });

  it('Pilar 6: migra v5->v6 preservando hashFnv e tolerando QuotaExceededError, trava config MEI/Sicoob e mantém interface 100% PT-BR sem segredos expostos', async () => {
    // Cria snapshot v5 válido com cadeia hashFnv íntegra e rolo em m² (Película refletiva)
    const v5Base = createBlankDb();
    (v5Base as unknown as { v: number }).v = 5;
    (v5Base as unknown as Record<string, unknown>).deficits = undefined;
    const matM2 = makeRollMaterial({
      id: 'mat-v5',
      classe: 'Película refletiva',
      unidade: 'm²',
      largura: 1.2,
      custoCents: 3_000,
      estoqueMin: 2,
    });
    v5Base.materiais = [matM2];
    const lotM2: StockLot = {
      id: 'lot-v5',
      lote: 'L25-001',
      loteFab: 'FAB-01',
      materialId: matM2.id,
      fornecedorId: '',
      nf: '123',
      validade: '2027-01-01',
      qtdIni: 12,
      qtd: 6,
      largura: 1.2,
      custoCents: 3_000,
      recebido: 1_760_000_000_000,
      status: 'ativo',
    };
    v5Base.lotes = [lotM2];
    v5Base.pedidos = [
      {
        id: 'ord-v5',
        codigo: 'OV-00001',
        clienteId: 'cli-v5',
        veiculoIds: [],
        itens: [],
        desconto: 0,
        freteCents: 0,
        condicao: 'avista',
        prazoDias: 5,
        validade: '2026-12-30',
        entregaTipo: 'instalacao',
        prioridade: 'normal',
        obs: 'Legado v5',
        fase: 'qualidade',
        prodEtapa: 2,
        enviado: true,
        criado: 1_760_000_000_000,
        aprovadoEm: 1_760_000_000_100,
        vendedor: 'YURIKNARF',
        retrabalhos: 0,
        historico: [],
        consumos: [],
        inspecoes: [],
      },
    ];
    appendAudit(v5Base, 'CRIACAO', 'pedido', 'OV-00001', 'Registro histórico v5', 'YURIKNARF', 1_760_000_000_000);

    // Simula QuotaExceededError durante escrita de BACKUP_PRE_V6_KEY: migração NÃO pode abortar!
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation((key: string) => {
      if (key === BACKUP_PRE_V6_KEY) {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
    });
    const migrated = migrateDbSnapshot(v5Base) as ErpDatabase;
    setItemSpy.mockRestore();

    expect(migrated.v).toBe(SCHEMA_VERSION);
    expect(migrated.materiais[0]?.unidade).toBe('m');
    expect(migrated.materiais[0]?.estoqueMin).toBe(5);
    expect(migrated.lotes[0]?.qtd).toBe(5); // 6 m² / 1.2m largura = 5.00 m
    expect(migrated.pedidos[0]?.autorizador?.legado).toBe(true);
    expect(migrated.pedidos[0]?.postExecutionLockedAt).toBeTruthy();
    expect(verifyAuditChain(migrated).ok).toBe(true);
    expect(migrated.audit.some((a) => a.acao === 'MIGRACAO_V6')).toBe(true);

    // Lock de Config MEI / Sicoob no ErpProvider
    const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => React.createElement(ErpProvider, null, children);
    const { result, unmount } = renderHook(() => useErp(), { wrapper });
    await act(async () => {
      await result.current.login('YURIKNARF', '*159753');
    });
    act(() => {
      result.current.updateConfig({
        empresa: 'EMPRESA FALSA',
        regime: 'Simples Nacional',
        cnpj: '00.000.000/0001-00',
        pixChave: 'outro@pix.com',
        pixTitular: 'TERCEIRO',
        perda: 9,
      });
    });
    expect(result.current.db.config.empresa).toBe(EMPRESA_FIXA.empresa);
    expect(result.current.db.config.regime).toBe('Optante - Microempreendedor Individual (MEI)');
    expect(result.current.db.config.pixChave).toBe(EMPRESA_PAGAMENTO.pixChave);
    expect(result.current.db.config.pixTitular).toBe(EMPRESA_PAGAMENTO.pixTitular);
    expect(result.current.db.config.perda).toBe(9);
    unmount();
    localStorage.clear();

    // Render completo da interface: confirma zero texto em inglês e bloqueio visual em Ajustes
    render(React.createElement(App));
    fireEvent.change(screen.getByLabelText('Usuário'), { target: { value: 'YURIKNARF' } });
    fireEvent.change(screen.getByLabelText(/Senha ou chave mestra/i), { target: { value: '*159753' } });
    fireEvent.click(screen.getByRole('button', { name: /Acessar sistema/i }));
    expect(await screen.findByRole('heading', { name: 'Visão Geral' })).toBeInTheDocument();

    const bodyText = document.body.textContent;
    expect(bodyText).not.toContain('*159753');
    expect(bodyText).not.toContain('Ops workspace');
    expect(bodyText).not.toContain('24H');
    expect(bodyText).not.toMatch(/\bWorkspace\b/i);
    expect(bodyText).not.toMatch(/\bLive\b/i);

    const nav = screen.getByRole('navigation', { name: 'Navegação principal' });
    fireEvent.click(within(nav).getByRole('button', { name: 'Ajustes' }));
    expect(screen.getByText(/Optante - Microempreendedor Individual \(MEI\)/)).toBeInTheDocument();
    expect(screen.getByText(/Titular oficial e chave Pix bloqueados/i)).toBeInTheDocument();
  });

  it('Pilar 7 (bordas e integridade): suplemento redutor cancela déficit parcial e parcela zerada, snooze diário de déficit e backfill v5', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T14:00:00Z'));

    // 1. Backfill de pagamento legado v5 e rejeição de backup inválido/adulterado
    const v5Paid = createBlankDb();
    (v5Paid as unknown as { v: number }).v = 5;
    v5Paid.financeiro.push({
      id: 'fin-v5-paid',
      codigo: 'FIN-V5-1',
      tipo: 'receber',
      descricao: 'Legado pago v5',
      categoria: 'Receita de vendas/serviços',
      valorCents: 15_000,
      vencimento: '2026-11-10',
      pago: true,
      pagoEm: '2026-11-10',
      forma: 'PIX',
      documento: '',
      ref: 'ord-leg',
      criado: 1_760_000_000_000,
    });
    appendAudit(v5Paid, 'CRIACAO', 'sistema', 'v5', 'Legado', 'Sistema', 1_760_000_000_000);
    const migPaid = migrateDbSnapshot(v5Paid) as ErpDatabase;
    expect(migPaid.financeiro[0]?.verificadoEm).toBe(1_760_000_000_000);
    expect(migPaid.financeiro[0]?.verificacaoRef).toBe('LEGADO-V5-FIN-V5-1');
    expect(parseBackupEnvelope('{invalido').ok).toBe(false);
    const tampered = { ...migPaid, audit: [...migPaid.audit.map((a, idx) => (idx === 0 ? { ...a, hash: 'FAKE' } : a))] };
    (tampered as unknown as { v: number }).v = 5;
    expect(parseBackupEnvelope(JSON.stringify({ state: tampered })).ok).toBe(false);

    // 2. Suplemento negativo reduz déficit aberto proporcionalmente e zera parcela em aberto
    const db = createBlankDb();
    const cor = makeRollMaterial({ id: 'm-neg', sku: 'COR-NEG', nome: 'Amarelo Refletivo', estoqueMin: 5 });
    db.materiais.push(cor);
    const ordNeg = makeOrder(db, {
      id: 'ord-neg-sup',
      codigo: 'OV-00077',
      itens: [
        makeOrderItem({
          id: 'it-neg-1',
          produtoId: '',
          custom: true,
          desc: 'Faixa 4m',
          qtd: 1,
          precoUnitCents: 40_000,
          totalCents: 40_000,
          composicaoAvulsa: [{ id: 'ca-n1', materialId: cor.id, qtdPorUnidade: 4.0 }],
        }),
        makeOrderItem({
          id: 'it-neg-2',
          produtoId: '',
          custom: true,
          desc: 'Emblema extra',
          qtd: 1,
          precoUnitCents: 20_000,
          totalCents: 20_000,
          composicaoAvulsa: [{ id: 'ca-n2', materialId: cor.id, qtdPorUnidade: 2.0 }],
        }),
      ],
      condicao: '50_50',
      formaPagamento: 'Boleto',
    });
    const appRes = approveOrder(
      db,
      ordNeg.id,
      { autorizador: AUTHORIZER_CLIENT, condicao: '50_50', formaPagamento: 'Boleto', descontarEstoque: true, allowDeficit: true },
      'YURIKNARF',
    );
    expect(appRes.ok).toBe(true);
    expect(db.deficits[0]?.qtdAberta).toBe(6.0);

    // Snooze diário em alerta de déficit e ciência em anomalia
    const deficitKey = `estoque:deficit:${cor.id}`;
    expect(computeAlerts(db).some((a) => a.key === deficitKey)).toBe(true);
    snoozeAlert(db, deficitKey, 1);
    expect(computeAlerts(db).some((a) => a.key === deficitKey)).toBe(false);
    vi.setSystemTime(new Date('2026-12-07T14:00:00Z'));
    expect(computeAlerts(db).some((a) => a.key === deficitKey)).toBe(true);

    // Ciência de anomalia gerada por ausência/aprovação fora do padrão
    const anomAlert = computeAlerts(db).find((a) => a.classe === 'anomalia');
    if (anomAlert) {
      ackAlert(db, anomAlert.key, 'Revisado em auditoria');
      expect(db.anomalias.some((an) => an.status === 'resolvida')).toBe(true);
    }

    // Suplemento reduz total de R$ 600 para R$ 200 -> reduz déficit em 4,0m (resta 2,0m) e cancela segunda parcela
    const firstItem = ordNeg.itens[0];
    expect(firstItem).toBeDefined();
    if (firstItem) {
      const negRes = supplementOrderInExecution(
        db,
        ordNeg.id,
        {
          updatedItems: [{ ...firstItem, precoUnitCents: 20_000, totalCents: 20_000, composicaoAvulsa: [{ id: 'ca-n1b', materialId: cor.id, qtdPorUnidade: 2.0 }] }],
          motivo: 'Cliente reduziu metragens do serviço',
        },
        'YURIKNARF',
      );
      expect(negRes.ok).toBe(true);
    }
    expect(db.deficits[0]?.qtdAberta).toBe(2.0);
    expect(db.financeiro.some((f) => f.ref === ordNeg.id && f.cancelado)).toBe(true);

    // Edges de formatação de fase
    expect(formatOrderPhase(null)).toBe('—');
    expect(formatOrderPhase('custom_stage')).toBe('custom_stage');

    // 3. Store updateConfig apenas chaves bloqueadas + saveLotDirect + supplementOrder
    vi.useRealTimers();
    const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => React.createElement(ErpProvider, null, children);
    const { result, unmount } = renderHook(() => useErp(), { wrapper });
    await act(async () => {
      await result.current.login('YURIKNARF', '*159753');
    });
    act(() => {
      result.current.updateConfig({ pixChave: 'locked-attempt', regime: 'locked-attempt' });
      const matRes = result.current.saveMaterial({
        nome: 'Azul Refletivo',
        cor: 'Azul',
        corHex: '#2563EB',
        classe: 'Película refletiva',
        unidade: 'm',
        largura: 1.22,
        minRetro: 250,
        garantiaAnos: 7,
        estoqueMin: 5,
        fornecedorId: '',
        sku: 'AZ-01',
        custoCents: 4_000,
      });
      const o = result.current.saveOrder({
        clienteId: '',
        veiculoIds: [],
        itens: [makeOrderItem({ id: 'is1', desc: 'Faixa Azul', custom: true, precoUnitCents: 15_000, totalCents: 15_000, composicaoAvulsa: [{ id: 'cs1', materialId: matRes.id, qtdPorUnidade: 2 }] })],
        desconto: 0,
        freteCents: 0,
        condicao: 'avista',
        prazoDias: 5,
        validade: addDaysIso(todayIso(), 10),
        entregaTipo: 'instalacao',
        prioridade: 'normal',
        obs: '',
      });
      result.current.approve(o.id, { autorizador: AUTHORIZER_CLIENT, descontarEstoque: true, allowDeficit: true });
      result.current.supplementOrder(o.id, {
        addedItems: [makeOrderItem({ id: 'is2', desc: 'Extra Azul', custom: true, precoUnitCents: 5_000, totalCents: 5_000, composicaoAvulsa: [{ id: 'cs2', materialId: matRes.id, qtdPorUnidade: 1 }] })],
        motivo: 'Acréscimo na loja',
      });
      result.current.saveLotDirect({
        materialId: matRes.id,
        qtdIni: 5,
        qtd: 5,
        largura: 1.22,
        custoCents: 4_000,
        loteFab: 'RECON-1',
        nf: 'NF-RECON',
        validade: addDaysIso(todayIso(), 90),
        fornecedorId: '',
      });
    });
    expect(result.current.db.deficits.every((d) => d.status === 'reconciliado')).toBe(true);
    expect(result.current.db.pedidos[0]?.suplementosCount).toBe(1);
    unmount();

    // 4. Bordas de persistência, redução total de déficit, pausado/perdido Manchester e watermark fallback
    expect(isValidDbSnapshot(null)).toBe(false);
    expect(isValidDbSnapshot({ v: 6, config: {} })).toBe(false);
    expect((migrateDbSnapshot(tampered) as ErpDatabase).v).toBe(5);
    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    expect(persistDb(db).ok).toBe(false);
    setSpy.mockRestore();

    reduceOrCancelOrderDeficits(db, ordNeg.id, { reason: 'Zerado em revisão', reduceByMaterial: new Map([[cor.id, 5.0]]) }, 'YURIKNARF');
    expect(db.deficits[0]?.status).toBe('cancelado');
    expect(buildOrbitalEmblemWatermarkSvgHtml({ sizePx: Number.NaN, opacity: Number.NaN })).toContain('width:280px');
    expect(buildOrbitalEmblemWatermarkSvgHtml({ sizePx: 240, opacity: 0.08 })).toContain('width:240px');
    expect(buildMonochromeLogoSvgHtml({ maxWidthPx: 280, opacity: 0.9, wordmarkOnly: false })).toContain('820 116');
    expect(classifyOrderManchester({ ...ordNeg, fase: 'perdido' }, db).color).toBe('vermelho');
    expect(
      classifyOrderManchester(
        { ...ordNeg, pausado: { ts: Date.now(), motivo: 'Falta energia', user: 'YURIKNARF' } },
        db,
      ).color,
    ).toBe('vermelho');
    expect(settleFinancialEntry(db, 'inexistente', todayIso(), 'PIX', 'YURIKNARF').ok).toBe(false);
    const settledRec = db.financeiro.find((f) => f.ref === ordNeg.id && !f.cancelado);
    const canceledRec = db.financeiro.find((f) => f.ref === ordNeg.id && f.cancelado);
    if (canceledRec) {
      expect(settleFinancialEntry(db, canceledRec.id, todayIso(), 'Dinheiro', 'YURIKNARF').ok).toBe(false);
    }
    if (settledRec) {
      settleFinancialEntry(db, settledRec.id, todayIso(), 'Dinheiro', 'YURIKNARF');
      expect(settleFinancialEntry(db, settledRec.id, todayIso(), 'Dinheiro', 'YURIKNARF').ok).toBe(false);
    }
    expect(changeOrderPaymentMethod(db, 'inexistente', 'avista', 'PIX', true, 'YURIKNARF').ok).toBe(false);
    expect(changeOrderPaymentMethod(db, ordNeg.id, 'avista', 'PIX', false, 'YURIKNARF').ok).toBe(false);
    const ordNoDef = makeOrder(db, {
      id: 'ord-strict-stock',
      codigo: 'OV-00088',
      itens: [
        makeOrderItem({
          id: 'ist-1',
          custom: true,
          desc: 'Faixa estrita',
          composicaoAvulsa: [{ id: 'cas1', materialId: cor.id, qtdPorUnidade: 12 }],
        }),
      ],
    });
    expect(
      approveOrder(db, ordNoDef.id, { autorizador: AUTHORIZER_CLIENT, descontarEstoque: true, allowDeficit: false }, 'YURIKNARF').ok,
    ).toBe(false);
    const swappedPeriod = computePeriodAccounting(db, { fromIso: todayIso(), toIso: addDaysIso(todayIso(), -10) });
    expect(swappedPeriod.fromIso <= swappedPeriod.toIso).toBe(true);
  });

  it('Pilar 8 (revisão segurança e atomicidade): bloqueia replay case-insensitive/mesma ordem, garante paridade déficit->aumento, bloqueia backOrderPhase pós-execução e valida RBAC/atomicidade do store', async () => {
    const db = createBlankDb();
    const laranja = makeRollMaterial({ id: 'm-p8', sku: 'COR-P8', nome: 'Laranja P8', estoqueMin: 5 });
    db.materiais.push(laranja);

    // 1. Paridade order.consumos <-> db.deficits: reduz 4m e depois aumenta +2m
    const ord = makeOrder(db, {
      id: 'ord-p8-1',
      codigo: 'OV-00101',
      condicao: '50_50',
      formaPagamento: 'PIX',
      itens: [
        makeOrderItem({
          id: 'p8-it1',
          custom: true,
          desc: 'Painel P8',
          precoUnitCents: 30_000,
          totalCents: 30_000,
          composicaoAvulsa: [{ id: 'p8c1', materialId: laranja.id, qtdPorUnidade: 10 }],
        }),
      ],
    });
    expect(
      approveOrder(
        db,
        ord.id,
        { autorizador: AUTHORIZER_CLIENT, condicao: '50_50', modalidade: 'parcelado', parcelasTotal: 2, formaPagamento: 'PIX', descontarEstoque: true, allowDeficit: true },
        'YURIKNARF',
      ).ok,
    ).toBe(true);

    // Reduz para 6m
    const firstItem = ord.itens[0];
    expect(firstItem).toBeDefined();
    if (firstItem) {
      expect(
        supplementOrderInExecution(
          db,
          ord.id,
          {
            updatedItems: [{ ...firstItem, precoUnitCents: 20_000, totalCents: 20_000, composicaoAvulsa: [{ id: 'p8c2', materialId: laranja.id, qtdPorUnidade: 6 }] }],
            motivo: 'Reduz metragens para 6m',
          },
          'YURIKNARF',
        ).ok,
      ).toBe(true);
      expect(ord.consumos.filter((c) => c.origem === 'deficit_provisorio').reduce((s, c) => s + c.qtd, 0)).toBe(6);

      // Aumenta para 9m -> deve gerar novo déficit de +3m totalizando 9m
      expect(
        supplementOrderInExecution(
          db,
          ord.id,
          {
            updatedItems: [{ ...firstItem, precoUnitCents: 25_000, totalCents: 25_000, composicaoAvulsa: [{ id: 'p8c3', materialId: laranja.id, qtdPorUnidade: 9 }] }],
            motivo: 'Aumentou novamente para 9m',
          },
          'YURIKNARF',
        ).ok,
      ).toBe(true);
    }
    expect(db.deficits.filter((d) => d.orderId === ord.id && d.status === 'aberto').reduce((s, d) => s + d.qtdAberta, 0)).toBe(9);

    // Reconciliação FIFO em múltiplos lotes de pequenos fornecedores cria consumos por lote exatos
    registerCoilLotInDb(db, { materialId: laranja.id, qtdIni: 4, largura: 1.22, custoCents: 3_500, loteFab: 'L-MINI-1', nf: 'NF-M1', validade: addDaysIso(todayIso(), 90), fornecedorId: '' });
    registerCoilLotInDb(db, { materialId: laranja.id, qtdIni: 5, largura: 1.22, custoCents: 4_200, loteFab: 'L-MINI-2', nf: 'NF-M2', validade: addDaysIso(todayIso(), 90), fornecedorId: '' });
    expect(ord.consumos.some((c) => c.lote === 'L00001' || c.custoCents === 14_000)).toBe(true);
    expect(ord.consumos.filter((c) => c.origem === 'deficit_provisorio').length).toBe(0);

    // 2. Comprovante Pix case-insensitive e bloqueio entre parcelas da mesma ordem + formato estrito
    const recList = db.financeiro.filter((f) => f.ref === ord.id && f.tipo === 'receber' && !f.cancelado);
    expect(recList.length).toBe(3);
    expect(recList.reduce((s, r) => s + r.valorCents, 0)).toBe(25_000);
    const p1 = recList[0];
    const p2 = recList[1];
    const p3 = recList[2];
    expect(validateSettlementProof('PIX', 'PIX_123456', db).ok).toBe(false);
    expect(validateSettlementProof('PIX', '......', db).ok).toBe(false);
    if (p1 && p2 && p3) {
      expect(autoSettleOrderPayment(db, ord.id, 'PIX', 'E2E2026UNICO777', 'YURIKNARF', Date.now(), p1.id).ok).toBe(true);
      // Mesma ordem, parcela 2, tentando reutilizar o MESMO comprovante (inclusive minúsculo) deve falhar!
      expect(autoSettleOrderPayment(db, ord.id, 'PIX', 'e2e2026unico777', 'YURIKNARF', Date.now(), p2.id).ok).toBe(false);
      // Comprovantes distintos quitam parcelas 2 e 3
      expect(autoSettleOrderPayment(db, ord.id, 'PIX', 'E2E2026PARCELA2', 'YURIKNARF', Date.now(), p2.id).ok).toBe(true);
      expect(autoSettleOrderPayment(db, ord.id, 'PIX', 'E2E2026PARCELA3', 'YURIKNARF', Date.now(), p3.id).ok).toBe(true);
    }

    // 3. Bloqueio de backOrderPhase para orcamento/concluido e após postExecutionLockedAt
    expect(sendOrderToQuality(db, ord.id, 'YURIKNARF').ok).toBe(true);
    expect(sendOrderToQuality(db, ord.id, 'YURIKNARF').ok).toBe(false);
    expect(backOrderPhase(db, ord.id, 'orcamento', 'Bypass tentativa', 'YURIKNARF').ok).toBe(false);
    expect(backOrderPhase(db, ord.id, 'producao', 'Bypass trava', 'YURIKNARF').ok).toBe(false);
    inspectOrder(db, ord.id, { leitura: 320, checklist: [true, true, true, true], aprovado: true }, 'YURIKNARF');
    scheduleOrderDelivery(db, ord.id, { tipo: 'retirada', data: todayIso(), hora: '10:00', responsavel: 'Pedro' }, 'YURIKNARF');
    concludeOrder(db, ord.id, { recebedor: 'Motorista', checklist: [true, true, true] }, 'YURIKNARF');
    expect(backOrderPhase(db, ord.id, 'qualidade', 'Reabrir concluído', 'YURIKNARF').ok).toBe(false);

    // 4. Atomicidade no store + RBAC operador em supplementOrder/backPhase/toQuality/removeAttachment/createFinEntry
    const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => React.createElement(ErpProvider, null, children);
    const { result, unmount } = renderHook(() => useErp(), { wrapper });
    await act(async () => {
      await result.current.login('YURIKNARF', '*159753');
    });
    const ovBefore = result.current.db.seq.ov ?? 0;
    let draftId = '';
    act(() => {
      const created = result.current.saveOrder({
        clienteId: '',
        veiculoIds: [],
        itens: [makeOrderItem({ id: 'at-1', desc: 'Sem cor estoque', custom: true, composicaoAvulsa: [] })],
        desconto: 0,
        freteCents: 0,
        condicao: 'avista',
        prazoDias: 5,
        validade: addDaysIso(todayIso(), 5),
        entregaTipo: 'instalacao',
        prioridade: 'normal',
        obs: '',
      });
      draftId = created.id;
      // Falha na aprovação NÃO deve consumir numeração OV nem gravar alterações parciais no estado
      expect(result.current.approve(draftId, { descontarEstoque: true })).toBe(false);
    });
    expect(result.current.db.seq.ov ?? 0).toBe(ovBefore);

    // Criação de lançamento pago sem valor positivo ou com Pix sintético bloqueada
    const finCountBefore = result.current.db.financeiro.length;
    act(() => {
      result.current.createFinEntry({
        tipo: 'receber',
        categoria: 'Serviço',
        descricao: 'Inválido zero',
        valorCents: 0,
        vencimento: todayIso(),
        pago: false,
      });
      result.current.createFinEntry({
        tipo: 'receber',
        categoria: 'Serviço',
        descricao: 'Pix sintético pago',
        valorCents: 10_000,
        vencimento: todayIso(),
        pago: true,
        forma: 'PIX',
        verificacaoRef: 'PIX-9999',
      });
    });
    expect(result.current.db.financeiro.length).toBe(finCountBefore);

    // Troca para operador e valida RBAC em ações restritas
    await act(async () => {
      await result.current.addUser({ nome: 'Op Teste', login: 'optst', perfil: 'operador', senha: 'OpPassword@9' });
      result.current.logout();
      await result.current.login('optst', 'OpPassword@9');
    });
    await act(async () => {
      expect(result.current.supplementOrder(draftId, { motivo: 'Operador tentando' }).ok).toBe(false);
      result.current.backPhase(draftId, 'qualidade', 'Operador');
      result.current.toQuality('nao-existe');
      result.current.moveOrderItemVehicle('nao-existe', 'i1', null);
      await result.current.removeOrderAttachment(draftId, 'att-1');
    });
    unmount();
  });
});
