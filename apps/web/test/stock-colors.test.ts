import { describe, expect, it } from 'vitest';
import { calcItem, materialSaldo } from '../src/domain/calc.js';
import { createBlankDb, seedDemoDb } from '../src/domain/seed.js';
import {
  activeMaterialSaldo,
  computeCoilUnitCostCents,
  deductOrderMaterialsFromStock,
  fifoEstimateForMaterial,
  getProductMaterialsSpec,
  lotCoilPriceCents,
  previewOrderMaterialRequirements,
  registerCoilLotInDb,
} from '../src/domain/stockService.js';
import type { Order, Product } from '../src/domain/types.js';
import { approveOrder, minRetroOfOrder, reviveOrder, takeSeriesNumber } from '../src/domain/workflow.js';

describe('Estoque por cor, custo de bobina e serviços compostos (TDD)', () => {
  it('calcula custo unitário a partir do valor pago na bobina e metragem total', () => {
    expect(computeCoilUnitCostCents(180_000, 45)).toBe(4_000);
    expect(computeCoilUnitCostCents(90_000, 50)).toBe(1_800);
    expect(computeCoilUnitCostCents(180_000, 0)).toBe(0);
    expect(computeCoilUnitCostCents(-500, 45)).toBe(0);
  });

  it('compõe serviço pré-estabelecido com múltiplas cores/metragens, desconta FIFO e grava valores na ordem', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Franciele');
    db.lotes = [];
    db.movEstoque = [];

    const addColorMaterial = (
      sku: string,
      nome: string,
      cor: string,
      corHex: string,
      metragem: number,
      valorBobinaCents: number,
    ) => {
      const unitCostCents = computeCoilUnitCostCents(valorBobinaCents, metragem);
      const mat = {
        id: `mat-${sku}`,
        codigo: '',
        sku,
        nome,
        classe: 'Película refletiva',
        unidade: 'm',
        cor,
        corHex,
        tamanhoBobina: metragem,
        valorBobinaCents,
        custoCents: unitCostCents,
        largura: 1.22,
        minRetro: 100,
        garantiaAnos: 7,
        estoqueMin: 5,
        fornecedorId: db.fornecedores[0]?.id ?? '',
        inativo: false,
      };
      takeSeriesNumber(db, 'mat', mat, 'Franciele');
      db.materiais.push(mat);

      const lot = {
        id: `lot-${sku}`,
        lote: '',
        loteFab: `FAB-${sku}`,
        materialId: mat.id,
        qtdIni: metragem,
        qtd: metragem,
        largura: 1.22,
        custoCents: unitCostCents,
        valorPagoCents: valorBobinaCents,
        validade: '2028-12-31',
        fornecedorId: mat.fornecedorId,
        nf: 'NF-100',
        recebido: 1_700_000_000_000,
        status: 'ativo' as const,
      };
      takeSeriesNumber(db, 'lote', lot, 'Franciele');
      db.lotes.push(lot);
      return { mat, lot };
    };

    const orange = addColorMaterial('LAR-45', 'Adesivo Laranja Refletivo', 'Laranja Refletivo', '#F97316', 45, 180_000);
    const white = addColorMaterial('BRA-45', 'Adesivo Branco Refletivo', 'Branco Refletivo', '#F8FAFC', 45, 135_000);
    const black = addColorMaterial('PRT-50', 'Adesivo Preto Fosco', 'Preto Fosco', '#18181B', 50, 90_000);

    expect(lotCoilPriceCents(orange.lot, orange.mat)).toBe(180_000);

    const painelProd: Product = {
      id: 'prd-painel-26',
      codigo: 'PRD-901',
      sku: 'PNL-26M',
      nome: 'Adesivo Refletivo Painel 26 Metros',
      categoria: 'Adesivos personalizados',
      unidade: 'un',
      materialId: '',
      consumo: 0,
      precoCents: 65_000,
      custoMOCents: 5_000,
      perda: 0,
      larguraPadrao: 0,
      alturaPadrao: 0,
      composicao: [
        { id: 'c1', materialId: orange.mat.id, qtdPorUnidade: 1.45 },
        { id: 'c2', materialId: white.mat.id, qtdPorUnidade: 1.2 },
        { id: 'c3', materialId: black.mat.id, qtdPorUnidade: 1.3 },
      ],
      inativo: false,
    };
    db.produtos.push(painelProd);

    const order: Order = {
      id: 'ord-painel-1',
      codigo: 'ORC-9001',
      ov: 'OV-9001',
      clienteId: db.clientes[0]?.id ?? '',
      veiculoIds: [],
      itens: [
        {
          id: 'it-1',
          produtoId: painelProd.id,
          desc: painelProd.nome,
          unid: 'un',
          larg: 1,
          alt: 1,
          comp: 1,
          qtd: 1,
          precoUnitCents: 65_000,
          base: 1,
          totalCents: 65_000,
          consumo: 3.95,
          area: 0,
          custoCents: 16_740,
        },
      ],
      desconto: 0,
      freteCents: 0,
      condicao: 'avista',
      prazoDias: 5,
      validade: '2026-12-30',
      entregaTipo: 'instalacao',
      prioridade: 'normal',
      obs: '',
      fase: 'producao',
      prodEtapa: 0,
      enviado: true,
      criado: Date.now(),
      vendedor: 'Franciele',
      retrabalhos: 0,
      historico: [],
      consumos: [],
      inspecoes: [],
    };
    db.pedidos.push(order);

    const preview = previewOrderMaterialRequirements(order, db);
    expect(preview.allSufficient).toBe(true);
    expect(preview.items).toHaveLength(3);
    expect(preview.totalEstimatedCostCents).toBe(5_800 + 3_600 + 2_340);

    const res = deductOrderMaterialsFromStock(db, order.id, 'Franciele');
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.totalDeductedCostCents).toBe(11_740);
    expect(materialSaldo(db, orange.mat.id)).toBe(43.55);
    expect(materialSaldo(db, white.mat.id)).toBe(43.8);
    expect(materialSaldo(db, black.mat.id)).toBe(48.7);

    expect(order.estoqueDescontadoEm).toBeTypeOf('number');
    expect(order.consumos).toHaveLength(3);
    expect(order.consumos[0]?.cor).toBe('Laranja Refletivo');
    expect(order.consumos[0]?.valorBobinaCents).toBe(180_000);
    expect(order.consumos[0]?.custoCents).toBe(5_800);
    expect(order.consumos[0]?.saldoRestante).toBe(43.55);

    expect(db.movEstoque).toHaveLength(3);
    expect(db.movEstoque[0]?.valorCents).toBe(5_800);
    expect(db.movEstoque[0]?.saldoAntes).toBe(45);
    expect(db.movEstoque[0]?.saldoDepois).toBe(43.55);

    // Impede desconto duplicado automático
    const duplicate = deductOrderMaterialsFromStock(db, order.id, 'Franciele');
    expect(duplicate.ok).toBe(false);
  });

  it('bloqueia desconto atomicamente quando cor não está cadastrada ou saldo é insuficiente', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Franciele');
    db.lotes = [];

    const mat1Id = db.materiais[0]?.id ?? '';
    const mat2Id = db.materiais[1]?.id ?? '';
    expect(mat1Id && mat2Id).toBeTruthy();

    // mat1 tem apenas 0.50 m, mat2 tem 10.00 m
    db.lotes.push(
      {
        id: 'lot-low-1',
        lote: 'LT-0001',
        loteFab: 'F1',
        materialId: mat1Id,
        qtdIni: 0.5,
        qtd: 0.5,
        largura: 1.22,
        custoCents: 4_000,
        valorPagoCents: 2_000,
        validade: '2028-01-01',
        fornecedorId: '',
        nf: '',
        recebido: 1000,
        status: 'ativo',
      },
      {
        id: 'lot-ok-2',
        lote: 'LT-0002',
        loteFab: 'F2',
        materialId: mat2Id,
        qtdIni: 10,
        qtd: 10,
        largura: 1.22,
        custoCents: 3_000,
        valorPagoCents: 30_000,
        validade: '2028-01-01',
        fornecedorId: '',
        nf: '',
        recebido: 1000,
        status: 'ativo',
      },
    );

    const p: Product = {
      id: 'prd-guard',
      codigo: 'PRD-902',
      sku: 'GRD-01',
      nome: 'Painel Teste Saldo',
      categoria: 'Adesivos personalizados',
      unidade: 'un',
      materialId: '',
      consumo: 0,
      precoCents: 50_000,
      custoMOCents: 0,
      perda: 0,
      larguraPadrao: 0,
      alturaPadrao: 0,
      composicao: [
        { id: 's1', materialId: mat1Id, qtdPorUnidade: 1.45 },
        { id: 's2', materialId: mat2Id, qtdPorUnidade: 1.2 },
      ],
      inativo: false,
    };
    db.produtos.push(p);

    const order: Order = {
      id: 'ord-guard',
      codigo: 'ORC-9002',
      clienteId: db.clientes[0]?.id ?? '',
      veiculoIds: [],
      itens: [
        {
          id: 'it-g',
          produtoId: p.id,
          desc: p.nome,
          unid: 'un',
          larg: 1,
          alt: 1,
          comp: 1,
          qtd: 1,
          precoUnitCents: 50_000,
          base: 1,
          totalCents: 50_000,
          consumo: 2.65,
          area: 0,
          custoCents: 0,
        },
      ],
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
      criado: Date.now(),
      vendedor: 'Franciele',
      retrabalhos: 0,
      historico: [],
      consumos: [],
      inspecoes: [],
    };
    db.pedidos.push(order);

    const res = deductOrderMaterialsFromStock(db, order.id, 'Franciele');
    expect(res.ok).toBe(false);
    // Atomicidade: nenhuma bobina deve ter sido alterada
    expect(materialSaldo(db, mat1Id)).toBe(0.5);
    expect(materialSaldo(db, mat2Id)).toBe(10);
    expect(order.consumos).toHaveLength(0);
  });

  it('consome múltiplas bobinas em ordem FIFO somando valores exatos de cada bobina', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Franciele');
    db.lotes = [];
    const mat = db.materiais[0];
    expect(mat).toBeDefined();
    if (!mat) return;

    db.lotes.push(
      {
        id: 'fifo-1',
        lote: 'LT-0100',
        loteFab: 'OLD',
        materialId: mat.id,
        qtdIni: 45,
        qtd: 1.0,
        largura: 1.22,
        custoCents: 3_000,
        valorPagoCents: 135_000,
        validade: '2028-01-01',
        fornecedorId: '',
        nf: '',
        recebido: 1000,
        status: 'ativo',
      },
      {
        id: 'fifo-2',
        lote: 'LT-0101',
        loteFab: 'NEW',
        materialId: mat.id,
        qtdIni: 45,
        qtd: 45.0,
        largura: 1.22,
        custoCents: 4_000,
        valorPagoCents: 180_000,
        validade: '2028-01-01',
        fornecedorId: '',
        nf: '',
        recebido: 2000,
        status: 'ativo',
      },
    );

    const p: Product = {
      id: 'prd-fifo',
      codigo: 'PRD-903',
      sku: 'FF-01',
      nome: 'Painel FIFO',
      categoria: 'Adesivos personalizados',
      unidade: 'un',
      materialId: '',
      consumo: 0,
      precoCents: 40_000,
      custoMOCents: 0,
      perda: 0,
      larguraPadrao: 0,
      alturaPadrao: 0,
      composicao: [{ id: 'f1', materialId: mat.id, qtdPorUnidade: 1.45 }],
      inativo: false,
    };
    db.produtos.push(p);

    const order: Order = {
      id: 'ord-fifo',
      codigo: 'ORC-9003',
      clienteId: db.clientes[0]?.id ?? '',
      veiculoIds: [],
      itens: [
        {
          id: 'it-f',
          produtoId: p.id,
          desc: p.nome,
          unid: 'un',
          larg: 1,
          alt: 1,
          comp: 1,
          qtd: 1,
          precoUnitCents: 40_000,
          base: 1,
          totalCents: 40_000,
          consumo: 1.45,
          area: 0,
          custoCents: 0,
        },
      ],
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
      criado: Date.now(),
      vendedor: 'Franciele',
      retrabalhos: 0,
      historico: [],
      consumos: [],
      inspecoes: [],
    };
    db.pedidos.push(order);

    const res = deductOrderMaterialsFromStock(db, order.id, 'Franciele');
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // 1.00 * 3000 + 0.45 * 4000 = 3000 + 1800 = 4800 centavos (R$ 48,00)
    expect(res.totalDeductedCostCents).toBe(4_800);
    expect(db.lotes.find((b) => b.id === 'fifo-1')?.status).toBe('esgotado');
    expect(materialSaldo(db, mat.id)).toBe(44.55);
    expect(order.consumos).toHaveLength(2);
  });

  it('registra nova bobina via registerCoilLotInDb, calcula calcItem composto e aprova com desconto automático', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Franciele');
    const mat = db.materiais[0];
    expect(mat).toBeDefined();
    if (!mat) return;

    const initialMovs = db.movEstoque.length;
    const lotRes = registerCoilLotInDb(db, {
      materialId: mat.id,
      qtdIni: 45,
      largura: 1.22,
      custoCents: 0,
      valorPagoCents: 180_000,
      loteFab: 'BOB-45M',
      nf: 'NF-777',
      validade: '2029-01-01',
      fornecedorId: mat.fornecedorId,
      updateMaterialCost: true,
    });
    expect(lotRes.ok).toBe(true);
    if (!lotRes.ok) return;
    expect(mat.custoCents).toBe(4_000);
    expect(mat.valorBobinaCents).toBe(180_000);
    expect(db.movEstoque.length).toBe(initialMovs + 1);
    expect(db.movEstoque[db.movEstoque.length - 1]?.valorCents).toBe(180_000);

    // Erro em entrada inválida
    expect(
      registerCoilLotInDb(db, {
        materialId: 'nao-existe',
        qtdIni: 10,
        largura: 1,
        custoCents: 1000,
        loteFab: '',
        nf: '',
        validade: '2029-01-01',
        fornecedorId: '',
      }).ok,
    ).toBe(false);
    expect(
      registerCoilLotInDb(db, {
        materialId: mat.id,
        qtdIni: 0,
        largura: 1,
        custoCents: 1000,
        loteFab: '',
        nf: '',
        validade: '2029-01-01',
        fornecedorId: '',
      }).ok,
    ).toBe(false);

    // calcItem soma composição e perda=0
    const compProd: Product = {
      id: 'prd-comp-calc',
      codigo: 'PRD-904',
      sku: 'CMP-01',
      nome: 'Serviço Composto Aprovação',
      categoria: 'Adesivos e comunicação visual',
      unidade: 'un',
      materialId: '',
      consumo: 0,
      composicao: [{ id: 's1', materialId: mat.id, qtdPorUnidade: 2 }],
      precoCents: 50_000,
      custoMOCents: 5_000,
      perda: 0,
      larguraPadrao: 0,
      alturaPadrao: 0,
      inativo: false,
    };
    db.produtos.push(compProd);

    const calculated = calcItem(
      {
        id: 'it-comp',
        produtoId: compProd.id,
        desc: compProd.nome,
        unid: 'un',
        larg: 1,
        alt: 1,
        comp: 1,
        qtd: 1,
        precoUnitCents: compProd.precoCents,
        base: 1,
        totalCents: compProd.precoCents,
        consumo: 0,
        area: 0,
        custoCents: 0,
      },
      db,
    );
    expect(calculated.consumo).toBe(2);
    expect(calculated.custoCents).toBe(8_000 + 5_000);

    // Aprovação com descontarEstoque: true
    const orc: Order = {
      id: 'ord-appr-stock',
      codigo: 'ORC-9099',
      clienteId: db.clientes[0]?.id ?? '',
      veiculoIds: [],
      itens: [calculated],
      desconto: 0,
      freteCents: 0,
      condicao: 'avista',
      prazoDias: 3,
      validade: '2026-12-30',
      entregaTipo: 'instalacao',
      prioridade: 'normal',
      obs: '',
      fase: 'orcamento',
      prodEtapa: 0,
      enviado: false,
      criado: Date.now(),
      vendedor: 'Franciele',
      retrabalhos: 0,
      historico: [],
      consumos: [],
      inspecoes: [],
    };
    db.pedidos.push(orc);

    const apprRes = approveOrder(
      db,
      orc.id,
      {
        descontarEstoque: true,
        autorizador: {
          tipo: 'empresa',
          nome: 'Franciele',
          cargo: 'Administradora',
          documento: '54.539.323/0001-87',
          contato: '(69) 98482-7767',
          autorizadoEm: Date.now(),
          registradoPor: 'Franciele',
        },
      },
      'Franciele',
    );
    expect(apprRes.ok).toBe(true);
    expect(orc.fase).toBe('producao');
    expect(orc.estoqueDescontadoEm).toBeTypeOf('number');
    expect(getProductMaterialsSpec(undefined)).toEqual([]);
    expect(fifoEstimateForMaterial(db, mat.id, 1, mat).unitCostCents).toBeGreaterThan(0);
  });

  it('impede baixa em orçamento/reativação após consumo, valida minRetro em composicao e ignora lote esgotado atomicamente', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Franciele');
    db.lotes = [];

    const mLow = db.materiais.find((m) => m.minRetro === 0) ?? db.materiais[0];
    const mHigh = db.materiais.find((m) => m.minRetro >= 400) ?? db.materiais[3] ?? db.materiais[1];
    expect(mLow && mHigh).toBeTruthy();
    if (!mLow || !mHigh) return;

    // Lote ativo para mLow e lote com status 'esgotado' (inconsistente) para mHigh
    db.lotes.push(
      {
        id: 'act-1',
        lote: 'LT-A1',
        loteFab: 'A1',
        materialId: mLow.id,
        qtdIni: 10,
        qtd: 10,
        largura: 1.22,
        custoCents: 2_000,
        valorPagoCents: 20_000,
        validade: '2029-01-01',
        fornecedorId: '',
        nf: '',
        recebido: 1000,
        status: 'ativo',
      },
      {
        id: 'stale-esg',
        lote: 'LT-E1',
        loteFab: 'E1',
        materialId: mHigh.id,
        qtdIni: 10,
        qtd: 5,
        largura: 1.22,
        custoCents: 10_000,
        validade: '2029-01-01',
        fornecedorId: '',
        nf: '',
        recebido: 1000,
        status: 'esgotado',
      },
    );

    expect(activeMaterialSaldo(db, mHigh.id)).toBe(0);

    const compProd: Product = {
      id: 'prd-multi-retro',
      codigo: 'PRD-990',
      sku: 'MRT-01',
      nome: 'Composto Dual Retro',
      categoria: 'Adesivos e comunicação visual',
      unidade: 'un',
      materialId: mLow.id,
      consumo: 1,
      composicao: [
        { id: 'r1', materialId: mLow.id, qtdPorUnidade: 1 },
        { id: 'r2', materialId: mHigh.id, qtdPorUnidade: 1 },
      ],
      precoCents: 60_000,
      custoMOCents: 0,
      perda: 0,
      larguraPadrao: 0,
      alturaPadrao: 0,
      inativo: false,
    };
    db.produtos.push(compProd);

    const orcOrder: Order = {
      id: 'ord-orc-guard',
      codigo: 'ORC-9901',
      clienteId: db.clientes[0]?.id ?? '',
      veiculoIds: [],
      itens: [
        {
          id: 'it-m',
          produtoId: compProd.id,
          desc: compProd.nome,
          unid: 'un',
          larg: 1,
          alt: 1,
          comp: 1,
          qtd: 1,
          precoUnitCents: 60_000,
          base: 1,
          totalCents: 60_000,
          consumo: 2,
          area: 0,
          custoCents: 12_000,
        },
      ],
      desconto: 0,
      freteCents: 0,
      condicao: 'avista',
      prazoDias: 5,
      validade: '2026-12-30',
      entregaTipo: 'instalacao',
      prioridade: 'normal',
      obs: '',
      fase: 'orcamento',
      prodEtapa: 0,
      enviado: false,
      criado: Date.now(),
      vendedor: 'Franciele',
      retrabalhos: 0,
      historico: [],
      consumos: [],
      inspecoes: [],
    };
    db.pedidos.push(orcOrder);

    // minRetroOfOrder considera toda a composição mesmo antes de haver consumo
    expect(minRetroOfOrder(db, orcOrder)).toBe(mHigh.minRetro);

    // Não permite descontar enquanto está em orçamento
    const orcDeduct = deductOrderMaterialsFromStock(db, orcOrder.id, 'Franciele');
    expect(orcDeduct.ok).toBe(false);

    // Passa para execução e tenta deduzir enquanto mHigh só tem lote 'esgotado' -> act-1 NÃO pode sofrer mutação parcial
    orcOrder.fase = 'producao';
    const failRes = deductOrderMaterialsFromStock(db, orcOrder.id, 'Franciele');
    expect(failRes.ok).toBe(false);
    expect(activeMaterialSaldo(db, mLow.id)).toBe(10);
    expect(orcOrder.consumos).toHaveLength(0);

    // Ativa bobina real para mHigh e desconta -> reviveOrder passa a bloquear volta ao orçamento
    registerCoilLotInDb(db, {
      materialId: mHigh.id,
      qtdIni: 10,
      largura: 1.22,
      custoCents: 10_000,
      valorPagoCents: 100_000,
      loteFab: 'REAL',
      nf: '',
      validade: '2029-01-01',
      fornecedorId: '',
    });
    const okRes = deductOrderMaterialsFromStock(db, orcOrder.id, 'Franciele');
    expect(okRes.ok).toBe(true);
    expect(reviveOrder(db, orcOrder.id, 'Franciele').ok).toBe(false);

    // Preserva tamanhoBobina quando valorPagoCents === 0
    mLow.tamanhoBobina = 45;
    mLow.valorBobinaCents = 180_000;
    registerCoilLotInDb(db, {
      materialId: mLow.id,
      qtdIni: 10,
      largura: 1.22,
      custoCents: 0,
      valorPagoCents: 0,
      loteFab: 'ZERO',
      nf: '',
      validade: '2029-01-01',
      fornecedorId: '',
      updateMaterialCost: true,
    });
    expect(mLow.tamanhoBobina).toBe(45);
  });
});
