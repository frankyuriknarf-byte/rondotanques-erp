import { describe, expect, it } from 'vitest';
import { calcAdhesiveComposition } from '../src/domain/adhesiveCalculator.js';
import { isSafeExternalHttpsUrl, lookupCpfProfile } from '../src/domain/brLookup.js';
import { classifyOrderManchester } from '../src/domain/calc.js';
import { buildOverviewTimeline } from '../src/domain/chartData.js';
import { MAX_WARRANTY_MONTHS } from '../src/domain/constants.js';
import { addDaysIso, todayIso, uid } from '../src/domain/dates.js';
import { buildDeliveryWarrantyHtml } from '../src/domain/documents.js';
import { findDuplicateNf, findDuplicatePlate } from '../src/domain/duplicateCheck.js';
import { hasEntityHistory, inactivateOrDeleteEntity } from '../src/domain/inactivation.js';
import { extractInvoiceDataFromFile, parseBrazilianInvoiceText, validateInvoiceUpload } from '../src/domain/invoiceOcr.js';
import { createBlankDb, seedDemoDb } from '../src/domain/seed.js';
import { registerCoilLotInDb } from '../src/domain/stockService.js';
import type { Order, OrderAuthorizer, OrderItem } from '../src/domain/types.js';
import { approveOrder, concludeOrder, takeSeriesNumber } from '../src/domain/workflow.js';
import { normalizeLegacyCompany } from '../src/store/persistence.js';
import { persistIdleLock, readPersistedIdleLock } from '../src/store/useIdleLock.js';

const TEST_AUTHORIZER: OrderAuthorizer = {
  tipo: 'cliente',
  nome: 'Carlos Alberto',
  cargo: 'Gerente de Frota',
  documento: '529.982.247-25',
  contato: '(69) 99999-1234',
  autorizadoEm: Date.now(),
  registradoPor: 'Admin',
};

function sampleItem(overrides: Partial<OrderItem> = {}): OrderItem {
  return {
    id: overrides.id ?? uid(),
    produtoId: overrides.produtoId ?? '',
    custom: overrides.custom ?? true,
    desc: overrides.desc ?? 'Faixa Refletiva 26m',
    unid: overrides.unid ?? 'un',
    larg: overrides.larg ?? 0,
    alt: overrides.alt ?? 0,
    comp: overrides.comp ?? 0,
    qtd: overrides.qtd ?? 1,
    precoUnitCents: overrides.precoUnitCents ?? 45_000,
    base: overrides.base ?? 1,
    totalCents: overrides.totalCents ?? 45_000,
    consumo: overrides.consumo ?? 0,
    area: overrides.area ?? 0,
    custoCents: overrides.custoCents ?? 0,
    ...(overrides.composicaoAvulsa ? { composicaoAvulsa: overrides.composicaoAvulsa } : {}),
  };
}

function pushQuote(db: ReturnType<typeof createBlankDb>, clienteId: string, itens: OrderItem[], ts = Date.now()): Order {
  const order: Order = {
    id: uid(),
    codigo: '',
    clienteId,
    veiculoIds: [],
    itens,
    desconto: 0,
    freteCents: 0,
    condicao: 'avista',
    prazoDias: 2,
    validade: addDaysIso(todayIso(), 10),
    entregaTipo: 'instalacao',
    prioridade: 'normal',
    obs: '',
    fase: 'orcamento',
    prodEtapa: 0,
    enviado: false,
    criado: ts,
    vendedor: 'Admin',
    retrabalhos: 0,
    historico: [],
    consumos: [],
    inspecoes: [],
  };
  takeSeriesNumber(db, 'orc', order, 'Admin', ts);
  db.pedidos.push(order);
  return order;
}

describe('ERP v3 Domain — 18 Requisitos (TDD)', () => {
  it('Req #15: limita toda garantia de serviço e certificado a no máximo 3 meses (90 dias)', () => {
    expect(MAX_WARRANTY_MONTHS).toBe(3);

    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    db.config.garantiaPadrao = 12;
    const mat = db.materiais[0];
    expect(mat).toBeDefined();
    if (!mat) return;
    mat.garantiaAnos = 7;

    normalizeLegacyCompany(db);
    expect(db.config.garantiaPadrao).toBeLessThanOrEqual(3);

    const cli = db.clientes[0];
    expect(cli).toBeDefined();
    if (!cli) return;

    const order = pushQuote(db, cli.id, [
      sampleItem({
        composicaoAvulsa: [{ id: 'c1', materialId: mat.id, qtdPorUnidade: 1 }],
      }),
    ]);

    const appRes = approveOrder(
      db,
      order.id,
      {
        autorizador: TEST_AUTHORIZER,
        descontarEstoque: true,
        allowDeficit: true,
      },
      'Admin',
    );
    expect(appRes.ok).toBe(true);
    concludeOrder(db, order.id, { recebedor: 'Carlos', checklist: [true, true, true] }, 'Admin');

    expect(order.garantiaMeses).toBeLessThanOrEqual(3);
    expect(order.garantiaAnos).toBeLessThanOrEqual(0.25);
    const maxVenc = addDaysIso(todayIso(), 90);
    expect(order.garantiaAte && order.garantiaAte <= maxVenc).toBe(true);

    const html = buildDeliveryWarrantyHtml(db, order.id, 'Admin');
    expect(html).toContain('3 meses');
    expect(html).not.toContain('7 ano');
  });

  it('Req #1: approveOrder aceita avulsoSpecsByItemId ou semConsumoMaterial sem travar aprovação', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    const cli = db.clientes[0];
    const mat = db.materiais[0];
    expect(cli && mat).toBeTruthy();
    if (!cli || !mat) return;

    const item = sampleItem({ id: 'it-inline' });
    const ord1 = pushQuote(db, cli.id, [item]);
    const res1 = approveOrder(
      db,
      ord1.id,
      {
        autorizador: TEST_AUTHORIZER,
        descontarEstoque: true,
        allowDeficit: true,
        avulsoSpecsByItemId: { 'it-inline': [{ id: 'sp-1', materialId: mat.id, qtdPorUnidade: 1.5 }] },
      },
      'Admin',
    );
    expect(res1.ok).toBe(true);

    const ord2 = pushQuote(db, cli.id, [sampleItem({ id: 'it-no-mat', desc: 'Mão de obra de remoção' })]);
    const res2 = approveOrder(
      db,
      ord2.id,
      {
        autorizador: TEST_AUTHORIZER,
        descontarEstoque: true,
        semConsumoMaterial: true,
      },
      'Admin',
    );
    expect(res2.ok).toBe(true);
  });

  it('Req #9: Visão Geral 30d gera exatamente 30 buckets diários individuais', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    const timeline30 = buildOverviewTimeline(db, '30d');
    expect(timeline30.buckets).toHaveLength(30);
    expect(timeline30.buckets.every((b) => /^\d{4}-\d{2}-\d{2}$/.test(b.key))).toBe(true);
  });

  it('Req #3: Manchester classifica orçamento sem retorno/parado como vermelho', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    const cli = db.clientes[0];
    expect(cli).toBeDefined();
    if (!cli) return;

    const oldTs = Date.now() - 10 * 86_400_000;
    const order = pushQuote(db, cli.id, [sampleItem()], oldTs);
    order.enviado = true;
    order.enviadoEm = oldTs;

    const manchester = classifyOrderManchester(order, db);
    expect(manchester.color).toBe('vermelho');
  });

  it('Req #4: Calculadora de adesivo calcula custo multi-cor e margem líquida', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    const m1 = db.materiais[0];
    const m2 = db.materiais[1];
    expect(m1 && m2).toBeTruthy();
    if (!m1 || !m2) return;
    m1.unidade = 'm';
    m1.largura = 1.22;
    m1.custoCents = 4_000; // R$ 40,00 / m
    m2.unidade = 'm';
    m2.largura = 1.22;
    m2.custoCents = 2_000; // R$ 20,00 / m

    const calc = calcAdhesiveComposition(
      [
        {
          id: 'l1',
          materialId: m1.id,
          modoMedida: 'dimensoes',
          larguraM: 1,
          comprimentoM: 1,
          metrosLineares: 1,
          qtdPecas: 1,
        },
        {
          id: 'l2',
          materialId: m2.id,
          modoMedida: 'linear',
          larguraM: 0,
          comprimentoM: 0,
          metrosLineares: 1.5,
          qtdPecas: 1,
        },
      ],
      db,
      20_000, // Venda R$ 200,00
    );

    expect(calc.custoTotalMateriaisCents).toBe(7_000);
    expect(calc.lucroCents).toBe(13_000);
    expect(calc.margemPct).toBe(65);
    expect(calc.specs).toHaveLength(2);
  });

  it('Req #5: lookupCpfProfile valida DV, identifica UF/Região Fiscal e localiza cliente local', async () => {
    const db = createBlankDb();
    db.clientes.push({
      id: 'cli-cpf-1',
      codigo: 'CLI-0099',
      tipo: 'PF',
      nome: 'João da Silva RO',
      doc: '52998224725',
      fone: '(69) 99999-0001',
      email: 'joao@ro.com.br',
      cidade: 'Vilhena/RO',
      endereco: 'Av. Major Amarante, 100',
      criado: Date.now(),
    });

    const invalid = await lookupCpfProfile('111.111.111-11', db);
    expect(invalid.ok).toBe(false);

    const valid = await lookupCpfProfile('529.982.247-25', db);
    expect(valid.ok).toBe(true);
    if (!valid.ok) return;
    expect(valid.cpf).toBe('52998224725');
    expect(valid.regiaoFiscal).toContain('7ª Região Fiscal');
    expect(valid.localMatch?.nome).toBe('João da Silva RO');
  });

  it('Req #7: validateInvoiceUpload bloqueia SVG/HTML e parseBrazilianInvoiceText extrai NF, CNPJ e valor', () => {
    const svgBytes = new TextEncoder().encode('<svg onload="alert(1)"></svg>');
    const blocked = validateInvoiceUpload({
      name: 'malicious.svg',
      type: 'image/svg+xml',
      size: svgBytes.byteLength,
      headerBytes: svgBytes,
    });
    expect(blocked.ok).toBe(false);

    const pdfHeader = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]); // %PDF-1.4
    const allowedPdf = validateInvoiceUpload({
      name: 'danfe-12345.pdf',
      type: 'application/pdf',
      size: 120_000,
      headerBytes: pdfHeader,
    });
    expect(allowedPdf.ok).toBe(true);

    const parsed = parseBrazilianInvoiceText(
      'DANFE NF-e Nº 000.123.456 Série 1 CNPJ 11.222.333/0001-81 Emissão 05/12/2026 VALOR TOTAL DA NOTA R$ 1.850,90',
    );
    expect(parsed.nfNumero).toBe('123456');
    expect(parsed.emitCnpj).toBe('11222333000181');
    expect(parsed.dataEmissao).toBe('2026-12-05');
    expect(parsed.valorTotalCents).toBe(185_090);
  });

  it('Reqs #8 e #16b: inativação opaca de material zera saldo estragado preservando vendas passadas e registra auditoria', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    const mat = db.materiais[0];
    const cli = db.clientes[0];
    expect(mat && cli).toBeTruthy();
    if (!mat || !cli) return;

    db.lotes = db.lotes.filter((l) => l.materialId !== mat.id);
    registerCoilLotInDb(
      db,
      {
        materialId: mat.id,
        qtdIni: 30,
        largura: 1.22,
        custoCents: 4_000,
        valorPagoCents: 120_000,
        loteFab: 'AZUL-30M',
        nf: 'NF-9001',
      },
      'Admin',
    );

    const order = pushQuote(db, cli.id, [
      sampleItem({
        precoUnitCents: 90_000,
        totalCents: 90_000,
        composicaoAvulsa: [{ id: 'c-12m', materialId: mat.id, qtdPorUnidade: 12 }],
      }),
    ]);
    const appRes = approveOrder(
      db,
      order.id,
      {
        autorizador: TEST_AUTHORIZER,
        descontarEstoque: true,
      },
      'Admin',
    );
    expect(appRes.ok).toBe(true);
    expect(hasEntityHistory(db, 'material', mat.id)).toBe(true);

    const revBefore = db.financeiro
      .filter((f) => f.ref === order.id && !f.cancelado)
      .reduce((s, f) => s + f.valorCents, 0);

    // Tentativa de hard_delete em item com histórico é bloqueada
    const denyHard = inactivateOrDeleteEntity(db, {
      entityType: 'material',
      id: mat.id,
      motivo: 'Tentativa indevida',
      mode: 'hard_delete',
      user: 'Admin',
    });
    expect(denyHard.ok).toBe(false);

    // Restante (18m) molhou -> inativa com motivo obrigatório
    const inact = inactivateOrDeleteEntity(db, {
      entityType: 'material',
      id: mat.id,
      motivo: 'Restante de 18m molhou na chuva e perdeu cola',
      mode: 'inactivate',
      user: 'Admin',
    });
    expect(inact.ok).toBe(true);
    expect(mat.inativo).toBe(true);
    expect(mat.motivoInativacao).toBe('Restante de 18m molhou na chuva e perdeu cola');

    const saldoRestante = db.lotes.filter((l) => l.materialId === mat.id).reduce((s, l) => s + l.qtd, 0);
    expect(saldoRestante).toBe(0);

    const revAfter = db.financeiro
      .filter((f) => f.ref === order.id && !f.cancelado)
      .reduce((s, f) => s + f.valorCents, 0);
    expect(revAfter).toBe(revBefore);
    expect(order.consumos.reduce((s, c) => s + c.qtd, 0)).toBe(12);

    expect(db.audit.some((a) => a.acao === 'INATIVAR' && a.detalhe.includes('molhou na chuva'))).toBe(true);
  });

  it('Req #10 e #14: findDuplicateNf e findDuplicatePlate detectam NF e placas (1..3) duplicadas', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    const mat = db.materiais[0];
    const cli = db.clientes[0];
    expect(mat && cli).toBeTruthy();
    if (!mat || !cli) return;

    registerCoilLotInDb(
      db,
      {
        materialId: mat.id,
        qtdIni: 10,
        largura: 1.22,
        custoCents: 3_000,
        valorPagoCents: 30_000,
        nf: '0004567',
      },
      'Admin',
    );

    const dup = findDuplicateNf(db, '4567');
    expect(dup).not.toBeNull();
    expect(dup?.origem).toBe('lote');
    expect(findDuplicateNf(db, '999999')).toBeNull();

    db.veiculos.push({
      id: 'v-kit-3',
      codigo: 'VEI-999',
      clienteId: cli.id,
      placa: 'ROA1B23',
      tipoConjunto: 'reboque_3',
      placasAdicionais: ['ROB4C56', 'ROC7D89'],
      tipo: 'Rodotrem',
      comprimento: 25,
      modelo: 'Scania R500',
      ano: 2025,
      criado: Date.now(),
    });
    expect(findDuplicatePlate(db, ['ROC7D89'])?.vehicleCodigo).toBe('VEI-999');
  });

  it('Cobertura completa de inativação e exclusão (lote, cliente, veículo, fornecedor, produto e validações)', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');

    // Motivo curto rejeitado
    expect(
      inactivateOrDeleteEntity(db, { entityType: 'cliente', id: 'x', motivo: 'ab', mode: 'inactivate' }).ok,
    ).toBe(false);

    // Cliente sem histórico -> hard_delete + inativação
    db.clientes.push({
      id: 'cli-tmp-1',
      codigo: 'CLI-TMP1',
      tipo: 'PF',
      nome: 'Cliente Temporário 1',
      doc: '',
      fone: '',
      email: '',
      cidade: '',
      endereco: '',
      criado: Date.now(),
    });
    expect(hasEntityHistory(db, 'cliente', 'cli-tmp-1')).toBe(false);
    expect(
      inactivateOrDeleteEntity(db, { entityType: 'cliente', id: 'cli-tmp-1', motivo: 'Cadastro teste', mode: 'inactivate' }).ok,
    ).toBe(true);
    expect(
      inactivateOrDeleteEntity(db, { entityType: 'cliente', id: 'cli-tmp-1', motivo: 'Remover definitivamente', mode: 'hard_delete' }).ok,
    ).toBe(true);
    expect(
      inactivateOrDeleteEntity(db, { entityType: 'cliente', id: 'nao-existe', motivo: 'Motivo valido', mode: 'inactivate' }).ok,
    ).toBe(false);

    // Veículo sem histórico -> inativar e depois excluir
    db.veiculos.push({
      id: 'veh-tmp-1',
      codigo: 'VEI-TMP1',
      clienteId: db.clientes[0]?.id ?? '',
      placa: 'ZZZ9A99',
      tipo: 'Tanque',
      comprimento: 15,
      modelo: 'FH',
      ano: 2024,
      criado: Date.now(),
    });
    expect(hasEntityHistory(db, 'veiculo', 'veh-tmp-1')).toBe(false);
    expect(
      inactivateOrDeleteEntity(db, { entityType: 'veiculo', id: 'veh-tmp-1', motivo: 'Vendido pelo cliente', mode: 'inactivate' }).ok,
    ).toBe(true);
    expect(
      inactivateOrDeleteEntity(db, { entityType: 'veiculo', id: 'veh-tmp-1', motivo: 'Remover teste', mode: 'hard_delete' }).ok,
    ).toBe(true);
    expect(
      inactivateOrDeleteEntity(db, { entityType: 'veiculo', id: 'nao-existe', motivo: 'Motivo valido', mode: 'inactivate' }).ok,
    ).toBe(false);

    // Fornecedor sem histórico -> inativar e excluir
    db.fornecedores.push({
      id: 'forn-tmp-1',
      codigo: 'FOR-TMP1',
      nome: 'Fornecedor Temporário',
      doc: '',
      fone: '',
      email: '',
      cidade: '',
      categoria: 'Insumos',
    });
    expect(hasEntityHistory(db, 'fornecedor', 'forn-tmp-1')).toBe(false);
    expect(
      inactivateOrDeleteEntity(db, { entityType: 'fornecedor', id: 'forn-tmp-1', motivo: 'Encerrou atividades', mode: 'inactivate' }).ok,
    ).toBe(true);
    expect(
      inactivateOrDeleteEntity(db, { entityType: 'fornecedor', id: 'forn-tmp-1', motivo: 'Remover teste', mode: 'hard_delete' }).ok,
    ).toBe(true);
    expect(
      inactivateOrDeleteEntity(db, { entityType: 'fornecedor', id: 'nao-existe', motivo: 'Motivo valido', mode: 'inactivate' }).ok,
    ).toBe(false);

    // Produto sem histórico -> inativar e excluir
    db.produtos.push({
      id: 'prd-tmp-1',
      codigo: 'PRD-TMP1',
      sku: 'TMP-1',
      nome: 'Serviço Temporário',
      categoria: 'Serviços gerais',
      unidade: 'un',
      materialId: '',
      consumo: 0,
      precoCents: 10_000,
      custoMOCents: 0,
      perda: 0,
      larguraPadrao: 0,
      alturaPadrao: 0,
      inativo: false,
    });
    expect(hasEntityHistory(db, 'produto', 'prd-tmp-1')).toBe(false);
    expect(
      inactivateOrDeleteEntity(db, { entityType: 'produto', id: 'prd-tmp-1', motivo: 'Fora de linha', mode: 'inactivate' }).ok,
    ).toBe(true);
    expect(
      inactivateOrDeleteEntity(db, { entityType: 'produto', id: 'prd-tmp-1', motivo: 'Remover teste', mode: 'hard_delete' }).ok,
    ).toBe(true);
    expect(
      inactivateOrDeleteEntity(db, { entityType: 'produto', id: 'nao-existe', motivo: 'Motivo valido', mode: 'inactivate' }).ok,
    ).toBe(false);

    // Lote sem histórico -> inativar (baixa saldo) e excluir
    const mat = db.materiais[0];
    expect(mat).toBeDefined();
    if (mat) {
      const reg = registerCoilLotInDb(db, { materialId: mat.id, qtdIni: 15, largura: 1.22, custoCents: 2_000, nf: 'NF-TMP-LOT' }, 'Admin');
      expect(reg.ok).toBe(true);
      if (reg.ok) {
        expect(hasEntityHistory(db, 'lote', reg.lot.id)).toBe(false);
        expect(
          inactivateOrDeleteEntity(db, { entityType: 'lote', id: reg.lot.id, motivo: 'Bobina danificada', mode: 'inactivate' }).ok,
        ).toBe(true);
        expect(reg.lot.qtd).toBe(0);
        expect(
          inactivateOrDeleteEntity(db, { entityType: 'lote', id: reg.lot.id, motivo: 'Remover lote teste', mode: 'hard_delete' }).ok,
        ).toBe(true);
      }
    }
    expect(
      inactivateOrDeleteEntity(db, { entityType: 'lote', id: 'nao-existe', motivo: 'Motivo valido', mode: 'inactivate' }).ok,
    ).toBe(false);

    // Material sem histórico -> hard_delete + not found
    db.materiais.push({
      id: 'mat-tmp-1',
      codigo: 'MAT-TMP1',
      sku: 'MTMP',
      nome: 'Material Temporário',
      classe: 'Adesivos',
      unidade: 'm',
      custoCents: 1_000,
      largura: 1.22,
      minRetro: 0,
      garantiaAnos: 0.25,
      estoqueMin: 5,
      fornecedorId: '',
      inativo: false,
    });
    expect(
      inactivateOrDeleteEntity(db, { entityType: 'material', id: 'mat-tmp-1', motivo: 'Remover teste', mode: 'hard_delete' }).ok,
    ).toBe(true);
    expect(
      inactivateOrDeleteEntity(db, { entityType: 'material', id: 'nao-existe', motivo: 'Motivo valido', mode: 'inactivate' }).ok,
    ).toBe(false);
  });

  it('Cobertura completa de invoiceOcr (magic bytes PNG/JPG/WEBP/PDF/XML, limites e duplicidade em compras/pedidos)', () => {
    // Vazio e excedendo 10MB
    expect(validateInvoiceUpload({ name: 'ok.pdf', type: 'application/pdf', size: 0 }).ok).toBe(false);
    expect(validateInvoiceUpload({ name: 'huge.pdf', type: 'application/pdf', size: 20 * 1024 * 1024 }).ok).toBe(false);
    expect(validateInvoiceUpload({ name: 'doc.txt', type: 'text/plain', size: 100 }).ok).toBe(false);

    // XML válido vs XXE bloqueado
    expect(
      validateInvoiceUpload({
        name: 'nfe.xml',
        type: 'application/xml',
        size: 500,
        headerBytes: new TextEncoder().encode('<?xml version="1.0"?><nfeProc/>'),
      }).ok,
    ).toBe(true);
    expect(
      validateInvoiceUpload({
        name: 'xxe.xml',
        type: 'application/xml',
        size: 500,
        headerBytes: new TextEncoder().encode('<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>'),
      }).ok,
    ).toBe(false);

    // PNG válido vs assinatura falsa
    expect(
      validateInvoiceUpload({ name: 'foto.png', type: 'image/png', size: 1000, headerBytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) }).ok,
    ).toBe(true);
    expect(
      validateInvoiceUpload({ name: 'fake.png', type: 'image/png', size: 1000, headerBytes: new Uint8Array([0x00, 0x00, 0x00, 0x00]) }).ok,
    ).toBe(false);

    // JPEG válido vs assinatura falsa
    expect(
      validateInvoiceUpload({ name: 'foto.jpg', type: 'image/jpeg', size: 1000, headerBytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) }).ok,
    ).toBe(true);
    expect(
      validateInvoiceUpload({ name: 'fake.jpg', type: 'image/jpeg', size: 1000, headerBytes: new Uint8Array([0x00, 0x00, 0x00]) }).ok,
    ).toBe(false);

    // WEBP válido vs assinatura falsa
    const webpHdr = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
    expect(validateInvoiceUpload({ name: 'foto.webp', type: 'image/webp', size: 1000, headerBytes: webpHdr }).ok).toBe(true);
    expect(
      validateInvoiceUpload({ name: 'fake.webp', type: 'image/webp', size: 1000, headerBytes: new Uint8Array(12) }).ok,
    ).toBe(false);

    // PDF assinatura falsa
    expect(
      validateInvoiceUpload({ name: 'fake.pdf', type: 'application/pdf', size: 1000, headerBytes: new Uint8Array([1, 2, 3, 4]) }).ok,
    ).toBe(false);

    // Parse com chave de 44 dígitos e RAZÃO SOCIAL
    const withKey = parseBrazilianInvoiceText(
      'RAZÃO SOCIAL: Adesivos Norte Ltda\nChave: 1126 1211 2223 3300 0181 5500 1000 0123 4510 0001 2345\nDATA: 01/12/2026\nR$ 500,00',
    );
    expect(withKey.chaveAcesso).toHaveLength(44);
    expect(withKey.emitNome).toContain('Adesivos Norte');
    expect(withKey.valorTotalCents).toBe(50_000);

    // Duplicidade em compras e pedidos
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    db.compras.push({
      id: 'cmp-dup-1',
      codigo: 'OC-999',
      fornecedorId: db.fornecedores[0]?.id ?? '',
      status: 'recebido',
      criado: Date.now(),
      previsao: todayIso(),
      prazoPgto: 28,
      nf: '778899',
      itens: [],
    });
    expect(findDuplicateNf(db, '778899', { scope: 'entrada' })?.origem).toBe('compra');
    expect(findDuplicateNf(db, '')).toBeNull();
    expect(findDuplicatePlate(db, [])).toBeNull();
    const firstOrder = db.pedidos[0];
    if (firstOrder) {
      firstOrder.nf = {
        modelo: 'NFS-e',
        numero: '554433',
        chave: '11261211222333000181550010000123451000012345',
        emissao: todayIso(),
        valorCents: 10_000,
        status: 'conferida',
      };
      expect(findDuplicateNf(db, '554433', { scope: 'saida' })?.origem).toBe('pedido');
      expect(
        findDuplicateNf(db, '', {
          scope: 'saida',
          chaveNfe: '11261211222333000181550010000123451000012345',
        })?.origem,
      ).toBe('pedido');
    }
  });

  it('Cobertura adicional de CPF (tamanho inválido, autorizador local e fallback de API externa)', async () => {
    const db = createBlankDb();
    expect((await lookupCpfProfile('12345', db)).ok).toBe(false);

    // Match em autorizador de pedido anterior
    const ord = pushQuote(db, 'cli-x', [sampleItem()]);
    ord.autorizador = {
      tipo: 'cliente',
      nome: 'Marcos Autorizador',
      cargo: 'Encarregado',
      documento: '52998224725',
      contato: '(69) 98888-7777',
      autorizadoEm: Date.now(),
      registradoPor: 'Admin',
    };
    const matchAuth = await lookupCpfProfile('52998224725', db);
    expect(matchAuth.ok).toBe(true);
    if (matchAuth.ok) {
      expect(matchAuth.localMatch?.origem).toBe('autorizador');
      expect(matchAuth.localMatch?.nome).toBe('Marcos Autorizador');
    }

    // Sem match local -> retorna região fiscal (9º dígito 2 = RO)
    const dbEmpty = createBlankDb();
    const roRes = await lookupCpfProfile('11144477735', dbEmpty);
    expect(roRes.ok).toBe(true);
    if (roRes.ok) {
      expect(roRes.localMatch).toBeNull();
    }
  });

  it('Hardening de segurança v3: SSRF URL, persistência de idle lock, lote em material inativo e XML XXE', async () => {
    expect(isSafeExternalHttpsUrl('https://api.serpro.gov.br/cpf/{cpf}')).toBe(true);
    expect(isSafeExternalHttpsUrl('http://api.serpro.gov.br/cpf')).toBe(false);
    expect(isSafeExternalHttpsUrl('https://user:pass@api.serpro.gov.br/cpf')).toBe(false);
    expect(isSafeExternalHttpsUrl('https://127.0.0.1/cpf')).toBe(false);
    expect(isSafeExternalHttpsUrl('https://localhost/cpf')).toBe(false);
    expect(isSafeExternalHttpsUrl('https://169.254.169.254/latest')).toBe(false);
    expect(isSafeExternalHttpsUrl('https://10.0.0.5/cpf')).toBe(false);
    expect(isSafeExternalHttpsUrl('https://192.168.1.1/cpf')).toBe(false);
    expect(isSafeExternalHttpsUrl('https://interno.internal/cpf')).toBe(false);
    expect(isSafeExternalHttpsUrl('not-a-url')).toBe(false);

    persistIdleLock(true);
    expect(readPersistedIdleLock()).toBe(true);
    persistIdleLock(false);
    expect(readPersistedIdleLock()).toBe(false);

    const db = createBlankDb();
    seedDemoDb(db);
    const mat = db.materiais[0];
    expect(mat).toBeDefined();
    if (mat) {
      mat.inativo = true;
      const blockedLot = registerCoilLotInDb(db, {
        materialId: mat.id,
        qtdIni: 5,
        largura: 1.22,
        custoCents: 1000,
        loteFab: 'INAT-01',
        nf: '999888',
        validade: addDaysIso(todayIso(), 365),
        fornecedorId: db.fornecedores[0]?.id ?? '',
      });
      expect(blockedLot.ok).toBe(false);
    }

    const padding = ' '.repeat(300);
    const xxeXml = new File(
      [`<?xml version="1.0"?>${padding}<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><nfeProc/>`],
      'evil.xml',
      { type: 'application/xml' },
    );
    const xxeRes = await extractInvoiceDataFromFile(xxeXml);
    expect(xxeRes.ok).toBe(false);

    const invalidXml = new File(['<notNfe><hello/></notNfe>'], 'bad.xml', { type: 'application/xml' });
    expect((await extractInvoiceDataFromFile(invalidXml)).ok).toBe(false);

    const svgFile = new File(['<svg/>'], 'xss.svg', { type: 'image/svg+xml' });
    expect((await extractInvoiceDataFromFile(svgFile)).ok).toBe(false);

    // Chave de 44 dígitos com DV Mod-11 válido
    const base43 = '1126121122233300018155001000012345100001234';
    let sum = 0;
    let weight = 2;
    for (let i = base43.length - 1; i >= 0; i--) {
      sum += Number(base43[i]) * weight;
      weight = weight === 9 ? 2 : weight + 1;
    }
    const mod = sum % 11;
    const dv = mod < 2 ? 0 : 11 - mod;
    const validKey44 = `${base43}${dv}`;
    const parsedValid = parseBrazilianInvoiceText(`DANFE\nCHAVE: ${validKey44}\nVALOR TOTAL: R$ 120,00`);
    expect(parsedValid.chaveAcesso).toBe(validKey44);
    expect(parsedValid.nfNumero).toBe('12345');
    expect(parsedValid.emitCnpj).toBe('11222333000181');
  });
});
