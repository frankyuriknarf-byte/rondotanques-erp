import { describe, expect, it } from 'vitest';
import { filterFinancialEntries, parseFinancialQuery } from '../src/domain/financialSearch.js';
import { createBlankDb } from '../src/domain/seed.js';
import type { FinancialEntry } from '../src/domain/types.js';

function buildTestDb() {
  const db = createBlankDb();
  db.clientes.push(
    {
      id: 'cli-noronha',
      codigo: 'CLI-0001',
      tipo: 'PJ',
      nome: 'Transportes Noronha Ltda',
      doc: '11.222.333/0001-81',
      fone: '(69) 99999-0001',
      email: 'financeiro@noronha.demo',
      cidade: 'Vilhena/RO',
      endereco: 'BR-364',
      criado: new Date(2026, 11, 1).getTime(),
    },
    {
      id: 'cli-sertao',
      codigo: 'CLI-0002',
      tipo: 'PJ',
      nome: 'Caminhões Sertão S/A',
      doc: '22.333.444/0001-92',
      fone: '(69) 99999-0002',
      email: 'fin@sertao.demo',
      cidade: 'Cacoal/RO',
      endereco: 'Av. Brasil',
      criado: new Date(2026, 10, 1).getTime(),
    },
  );
  db.pedidos.push({
    id: 'ord-noronha',
    codigo: 'ORC-00101',
    ov: 'OV-00042',
    rastreio: 'RF-2612-0042',
    clienteId: 'cli-noronha',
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
    fase: 'concluido',
    prodEtapa: 2,
    enviado: true,
    criado: new Date(2026, 11, 2).getTime(),
    vendedor: 'Admin',
    retrabalhos: 0,
    historico: [],
    consumos: [],
    inspecoes: [],
    nf: {
      modelo: 'NFS-e',
      numero: '001482',
      emissao: '2026-12-03',
      valorCents: 45_045,
      status: 'conferida',
    },
  });

  const entries: FinancialEntry[] = [
    {
      id: 'f1',
      codigo: 'FIN-00101',
      recibo: 'REC-00010',
      tipo: 'receber',
      descricao: 'Faixas refletivas bitrem Noronha',
      categoria: 'Receita de vendas/serviços',
      valorCents: 45_045, // R$ 450,45
      vencimento: '2026-12-05',
      pago: true,
      pagoEm: '2026-12-06',
      forma: 'PIX',
      ref: 'ord-noronha',
      refCodigo: 'OV-00042',
      clienteId: 'cli-noronha',
      criado: new Date(2026, 11, 2).getTime(),
    },
    {
      id: 'f2',
      codigo: 'FIN-00102',
      tipo: 'receber',
      descricao: 'Adesivação manutenção frota',
      categoria: 'Receita de vendas/serviços',
      valorCents: 18_500, // R$ 185,00
      vencimento: '2026-11-20',
      pago: false,
      forma: 'Boleto',
      clienteId: 'cli-sertao',
      criado: new Date(2026, 10, 10).getTime(),
    },
    {
      id: 'f3',
      codigo: 'FIN-00103',
      tipo: 'receber',
      descricao: 'Sinalização completa tanque',
      categoria: 'Receita de vendas/serviços',
      valorCents: 125_000, // R$ 1.250,00
      vencimento: '2026-12-15',
      pago: true,
      pagoEm: '2026-12-15',
      forma: 'Cartão de crédito',
      clienteId: 'cli-noronha',
      criado: new Date(2026, 11, 10).getTime(),
    },
  ];
  db.financeiro = entries;
  return { db, entries };
}

describe('financialSearch — parser acento-insensível e busca indexada (§2.3)', () => {
  it('faz parse de números, faixas, operadores, datas, meses e preserva códigos', () => {
    const p1 = parseFinancialQuery('450 noronha');
    expect(p1.numericFilters).toHaveLength(1);
    expect(p1.numericFilters[0]?.kind).toBe('approx');
    expect(p1.textTokens).toEqual(['noronha']);

    const p2 = parseFinancialQuery('400-500 pix dezembro');
    expect(p2.numericFilters[0]).toMatchObject({ kind: 'range', minCents: 40_000, maxCents: 50_000 });
    expect(p2.months).toEqual([12]);
    expect(p2.textTokens).toEqual(['pix']);

    const p3 = parseFinancialQuery('>= 1.000 <= 2.000 OV-00042 2026-12-06 12/2026 2026-11 06/12');
    expect(p3.numericFilters).toHaveLength(2);
    expect(p3.numericFilters[0]?.kind).toBe('gte');
    expect(p3.numericFilters[1]?.kind).toBe('lte');
    expect(p3.textTokens).toContain('ov-00042');
    expect(p3.dateTokens).toEqual(['06/12/2026', '06/12']);
    expect(p3.yearMonths).toEqual(['2026-12', '2026-11']);

    const p4 = parseFinancialQuery('R$ 450,45 11222333000181');
    expect(p4.numericFilters[0]).toMatchObject({ kind: 'approx', valueCents: 45_045, toleranceCents: 1 });
    expect(p4.textTokens).toEqual(['11222333000181']);
  });

  it('retorna todos os itens e total agregado para busca vazia', () => {
    const { db, entries } = buildTestDb();
    const res = filterFinancialEntries(entries, '   ', db);
    expect(res.count).toBe(3);
    expect(res.totalCents).toBe(188_545);
  });

  it('encontra R$ 450,45 por proximidade com "450" e combina texto, faixa e operadores', () => {
    const { db, entries } = buildTestDb();

    const approx = filterFinancialEntries(entries, '450', db);
    expect(approx.items.map((i) => i.id)).toEqual(['f1']);
    expect(approx.totalCents).toBe(45_045);

    const exact = filterFinancialEntries(entries, '450,45', db);
    expect(exact.items.map((i) => i.id)).toEqual(['f1']);

    const range = filterFinancialEntries(entries, '400-500', db);
    expect(range.items.map((i) => i.id)).toEqual(['f1']);

    const reversedRange = filterFinancialEntries(entries, '500 - 400', db);
    expect(reversedRange.items.map((i) => i.id)).toEqual(['f1']);

    const gt = filterFinancialEntries(entries, '>500', db);
    expect(gt.items.map((i) => i.id)).toEqual(['f3']);

    const lt = filterFinancialEntries(entries, '<200', db);
    expect(lt.items.map((i) => i.id)).toEqual(['f2']);

    const combined = filterFinancialEntries(entries, '450 noronha', db);
    expect(combined.items.map((i) => i.id)).toEqual(['f1']);

    const pixDez = filterFinancialEntries(entries, 'pix dezembro', db);
    expect(pixDez.items.map((i) => i.id)).toEqual(['f1']);
  });

  it('busca por acento-insensibilidade, códigos OV/FIN/NF, documento e datas', () => {
    const { db, entries } = buildTestDb();

    expect(filterFinancialEntries(entries, 'manutencao', db).items.map((i) => i.id)).toEqual(['f2']);
    expect(filterFinancialEntries(entries, 'cartao', db).items.map((i) => i.id)).toEqual(['f3']);
    expect(filterFinancialEntries(entries, 'OV-00042', db).items.map((i) => i.id)).toEqual(['f1']);
    expect(filterFinancialEntries(entries, 'FIN-00102', db).items.map((i) => i.id)).toEqual(['f2']);
    expect(filterFinancialEntries(entries, '001482', db).items.map((i) => i.id)).toEqual(['f1']);
    expect(filterFinancialEntries(entries, '22333444000192', db).items.map((i) => i.id)).toEqual(['f2']);
    expect(filterFinancialEntries(entries, '12/2026', db).items.map((i) => i.id)).toEqual(['f1', 'f3']);
    expect(filterFinancialEntries(entries, '06/12', db).items.map((i) => i.id)).toEqual(['f1']);
    expect(filterFinancialEntries(entries, '2026-11-20', db).items.map((i) => i.id)).toEqual(['f2']);
    expect(filterFinancialEntries(entries, 'aberto', db).items.map((i) => i.id)).toEqual(['f2']);
  });
});
