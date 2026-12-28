import { describe, expect, it } from 'vitest';
import {
  calculateRkwCosting,
  normalizeCoilWidthCm,
  resolveCoilCostsCents,
  simulateCoilNesting,
} from '../src/domain/rkwCosting.js';

describe('Fase P1 (Etapa 2) — Custeio RKW Completo e Simulador de Aproveitamento de Bobina', () => {
  it('converte custo entre m² e metro linear sem confundir R$ 5,85/m² com R$ 6,20/m linear em bobina 1,06 m', () => {
    expect(normalizeCoilWidthCm(1.06)).toBe(106);
    expect(normalizeCoilWidthCm(126)).toBe(126);
    expect(normalizeCoilWidthCm(0)).toBe(106);

    const fromSqm = resolveCoilCostsCents(106, 585);
    expect(fromSqm.costPerSqmCents).toBe(585);
    expect(fromSqm.costPerLinearMeterCents).toBe(620); // 585 * 1.06 = 620.1 -> 620 cents/m linear

    const fromLinear = resolveCoilCostsCents(1.06, undefined, 620);
    expect(fromLinear.costPerLinearMeterCents).toBe(620);
    expect(fromLinear.costPerSqmCents).toBe(585); // 620 / 1.06 = 584.9 -> 585 cents/m²

    const both = resolveCoilCostsCents(100, 1000, 1000);
    expect(both).toEqual({ costPerSqmCents: 1000, costPerLinearMeterCents: 1000 });

    expect(resolveCoilCostsCents(100)).toEqual({ costPerSqmCents: 0, costPerLinearMeterCents: 0 });
  });

  it('simula melhor arranjo (normal, rotacionado 90° e emenda), perda % e retalho reaproveitável', () => {
    // 4 peças de 30cm × 50cm em bobina de 1,06m: rotacionado 90° coloca 2 peças de 50cm na largura (100cm + 1cm = 101cm),
    // consumindo 2 fileiras × 31cm = 0,62m linear (muito melhor que 3 peças de 30cm = 2 fileiras × 51cm = 1,02m)
    const rotated = simulateCoilNesting({
      coilWidth: 1.06,
      pieceWidth: 30,
      pieceHeight: 50,
      pieceUnit: 'cm',
      quantity: 4,
      trimCm: 1,
      costPerSqmCents: 585,
    });
    expect(rotated.orientation).toBe('rotacionado_90');
    expect(rotated.piecesAcross).toBe(2);
    expect(rotated.linearMeters).toBe(0.62);
    expect(rotated.totalMaterialCostCents).toBe(Math.round(0.62 * 620));
    expect(rotated.wastePct).toBeGreaterThanOrEqual(0);
    expect(rotated.reusableScrap.available).toBe(false); // sobra de 5cm < 15cm

    // 1 peça de 60cm × 100cm em bobina 1,26m (laranja refletivo): sobra lateral de 66cm × 101cm -> retalho reaproveitável!
    const withScrap = simulateCoilNesting({
      coilWidth: 126,
      pieceWidth: 0.6,
      pieceHeight: 1.0,
      pieceUnit: 'm',
      quantity: 1,
      trimCm: 1,
      costPerLinearMeterCents: 3000,
    });
    expect(withScrap.reusableScrap.available).toBe(true);
    expect(withScrap.reusableScrap.widthCm).toBeGreaterThanOrEqual(25);
    expect(withScrap.reusableScrap.areaSqm).toBeGreaterThan(0);

    // Peça maior que a bobina em ambos os lados (150cm × 200cm em bobina 1,00m) -> emenda em 2 faixas
    const spliced = simulateCoilNesting({
      coilWidth: 1.0,
      pieceWidth: 150,
      pieceHeight: 200,
      pieceUnit: 'cm',
      quantity: 1,
      trimCm: 1,
      costPerLinearMeterCents: 900,
    });
    expect(spliced.orientation).toBe('emenda');
    expect(spliced.rows).toBe(2);
    expect(spliced.linearMeters).toBe(4.02);
  });

  it('calcula custeio RKW completo do painel refletivo 26 m (R$ 450, insumos R$ 40,44) e trava desconto abaixo da margem mínima', () => {
    // Caso de referência do prompt: Painel 26m, venda R$ 450,00 (45000 cents), insumos R$ 40,44 (4044 cents)
    // 90 min de execução, aplicador R$ 45/h (6750), box R$ 25/h (3750), rateio 12% sobre 14544 = 1745 -> RKW total 16289 cents
    const painel26m = calculateRkwCosting({
      materialsCostCents: 4044,
      laborMinutes: 90,
      laborHourlyRateCents: 4500,
      boxHourlyRateCents: 2500,
      overheadRatePct: 12,
      salePriceCents: 45000,
      minMarginPct: 25,
    });
    expect(painel26m.materialsCostCents).toBe(4044);
    expect(painel26m.laborCostCents).toBe(6750);
    expect(painel26m.boxCostCents).toBe(3750);
    expect(painel26m.directCostCents).toBe(14544);
    expect(painel26m.overheadCostCents).toBe(1745);
    expect(painel26m.totalRkwCostCents).toBe(16289);
    expect(painel26m.breakevenPriceCents).toBe(16289);
    expect(painel26m.profitCents).toBe(45000 - 16289);
    expect(painel26m.marginPct).toBeGreaterThan(60);
    expect(painel26m.belowMinMargin).toBe(false);
    expect(painel26m.requiresAdminApproval).toBe(false);

    // Desconto agressivo derrubando venda para R$ 190,00 (margem ~14.3% < 25%) -> trava e exige aprovação ADM
    const discounted = calculateRkwCosting({
      materialsCostCents: 4044,
      laborMinutes: 90,
      salePriceCents: 19000,
      minMarginPct: 25,
    });
    expect(discounted.belowMinMargin).toBe(true);
    expect(discounted.requiresAdminApproval).toBe(true);
    expect(discounted.minRecommendedPriceCents).toBe(Math.ceil(16289 / 0.75));

    // Preço zero ou entradas inválidas não geram NaN
    const zeroSale = calculateRkwCosting({
      materialsCostCents: -100,
      laborMinutes: -5,
      salePriceCents: 0,
    });
    expect(zeroSale.totalRkwCostCents).toBe(0);
    expect(zeroSale.marginPct).toBe(0);
    expect(zeroSale.belowMinMargin).toBe(false);
  });
});
