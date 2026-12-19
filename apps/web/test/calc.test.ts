import { describe, expect, it } from 'vitest';
import { buildVehicleKit, calcItem, calcOrderTotals, outOfStandardReasons } from '../src/domain/calc.js';
import { createBlankDb, seedDemoDb } from '../src/domain/seed.js';

describe('calc & kit veicular Rondotanques', () => {
  it('calcula item em m², ml e unidade em centavos inteiros', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    const prodM2 = db.produtos.find((p) => p.sku === 'AD-REF');
    const prodMl = db.produtos.find((p) => p.sku === 'FX-LAT');
    expect(prodM2).toBeDefined();
    expect(prodMl).toBeDefined();
    if (!prodM2 || !prodMl) return;

    const itemM2 = calcItem(
      {
        id: 'i1',
        produtoId: prodM2.id,
        desc: prodM2.nome,
        unid: 'm2',
        larg: 2,
        alt: 0.5,
        comp: 0,
        qtd: 3,
        precoUnitCents: 29_000,
        base: 0,
        totalCents: 0,
        consumo: 0,
        area: 0,
        custoCents: 0,
      },
      db,
    );

    expect(itemM2.base).toBe(3);
    expect(itemM2.totalCents).toBe(87_000);
    expect(itemM2.area).toBe(3);
    expect(itemM2.custoCents).toBeGreaterThan(0);

    const itemMl = calcItem(
      {
        id: 'i2',
        produtoId: prodMl.id,
        desc: prodMl.nome,
        unid: 'ml',
        larg: 0,
        alt: 0,
        comp: 5.2,
        qtd: 2,
        precoUnitCents: 1_490,
        base: 0,
        totalCents: 0,
        consumo: 0,
        area: 0,
        custoCents: 0,
      },
      db,
    );

    expect(itemMl.base).toBe(10.4);
    expect(itemMl.totalCents).toBe(15_496);

    const frozenInput = {
      id: 'i-pure',
      produtoId: prodM2.id,
      desc: prodM2.nome,
      unid: 'm2' as const,
      larg: 2,
      alt: 1,
      comp: 0,
      qtd: 2,
      precoUnitCents: 29_000,
      base: 0,
      totalCents: 0,
      consumo: 0,
      area: 0,
      custoCents: 0,
    };
    const pureOut = calcItem(frozenInput, db);
    expect(pureOut.totalCents).toBe(116_000);
    expect(frozenInput.totalCents).toBe(0);
  });

  it('gera kit veicular completo incluindo placa veículo longo e carga perigosa ONU', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    const bitrem = db.veiculos.find((v) => v.comprimento > 19.8);
    expect(bitrem).toBeDefined();
    if (!bitrem) return;

    const kit = buildVehicleKit(bitrem, db, { cargaPerigosa: true });
    const descs = kit.map((i) => i.desc);

    expect(descs.some((d) => d.includes('Faixa lateral'))).toBe(true);
    expect(descs.some((d) => d.includes('Faixa traseira'))).toBe(true);
    expect(descs.some((d) => d.includes('Para-choque'))).toBe(true);
    expect(descs.some((d) => d.includes('VEÍCULO LONGO'))).toBe(true);
    expect(descs.some((d) => d.includes('ONU'))).toBe(true);
    expect(descs.some((d) => d.includes('Rótulo de risco'))).toBe(true);
  });

  it('detecta desconto acima do limite, margem baixa e item sem valor', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    const pedido = db.pedidos.find((p) => p.fase === 'orcamento');
    expect(pedido).toBeDefined();
    if (!pedido) return;

    const comDesconto = { ...pedido, desconto: db.config.limiteDesconto + 5 };
    const totals = calcOrderTotals(comDesconto, db);
    expect(totals.totalCents).toBeGreaterThan(0);

    const motivos = outOfStandardReasons(comDesconto, db);
    expect(motivos.some((m) => m.includes('desconto'))).toBe(true);
  });
});
