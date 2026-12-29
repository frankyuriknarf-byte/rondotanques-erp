import { describe, expect, it } from 'vitest';
import {
  buildBriefingText,
  buildClientSafeMultiPdfHtml,
  calculateMultiMaterialSummary,
  MAX_CALC_MATERIALS,
} from '../src/modules/calculadora-dinamica/domain/multiMaterial.js';

describe('Calculadora Multi-Material (até 15 insumos), Briefing e Sanitização (TDD)', () => {
  it('permite até 15 materiais diferentes com cálculo automático de área e bloqueia acima do limite', () => {
    const lines = Array.from({ length: 15 }, (_, idx) => ({
      id: `line-${idx + 1}`,
      label: `Material ${idx + 1}`,
      category: idx % 2 === 0 ? ('lona' as const) : ('vinil' as const),
      supplyMode: 'bobina' as const,
      widthCm: 100,
      heightCm: 50,
      quantity: 1,
    }));

    const summary = calculateMultiMaterialSummary(lines);
    expect(MAX_CALC_MATERIALS).toBe(15);
    expect(summary.items).toHaveLength(15);
    expect(summary.totalNetM2).toBeCloseTo(7.5, 4);
    expect(summary.totalGrossM2).toBeCloseTo(7.5, 4);
    // Custos e preços opcionais em serviços simples
    expect(summary.hasAnyPricing).toBe(false);
    expect(summary.totalSuggestedCents).toBe(0);

    const tooMany = [
      ...lines,
      {
        id: 'line-16',
        label: 'Material 16',
        category: 'acm' as const,
        supplyMode: 'chapa' as const,
        widthCm: 100,
        heightCm: 100,
        quantity: 1,
      },
    ];
    expect(() => calculateMultiMaterialSummary(tooMany)).toThrow(/15/);
  });

  it('calcula preço desejado por m², custo + margem e perda aceitável opcional', () => {
    const summary = calculateMultiMaterialSummary([
      {
        id: 'm-1',
        label: 'Vinil Refletivo',
        category: 'vinil',
        supplyMode: 'bobina',
        widthCm: 200,
        heightCm: 100,
        quantity: 1,
        wastePercent: 10,
        sellPricePerM2Cents: 8000, // R$ 80/m² desejado
      },
      {
        id: 'm-2',
        label: 'Lona 440g',
        category: 'lona',
        supplyMode: 'bobina',
        widthCm: 100,
        heightCm: 100,
        quantity: 2,
        wastePercent: 15,
        unitCostCents: 3000, // R$ 30/m² custo pago
        targetMarginPercent: 40, // preço = custo / 0.60
      },
    ]);

    expect(summary.hasAnyPricing).toBe(true);
    // Vinil: 2.0 m² net, 2.2 m² bruto, 2.0 * 8000 = 16000 (160,00)
    expect(summary.items[0]?.areaGrossM2).toBeCloseTo(2.2, 4);
    expect(summary.items[0]?.linePriceCents).toBe(16000);
    // Lona: 2.0 m² net, 2.3 m² bruto, custo 2.3 * 3000 = 6900, preço = round(6900 / 0.6) = 11500
    expect(summary.items[1]?.areaGrossM2).toBeCloseTo(2.3, 4);
    expect(summary.items[1]?.lineCostCents).toBe(6900);
    expect(summary.items[1]?.linePriceCents).toBe(11500);
    expect(summary.totalSuggestedCents).toBe(27500);
  });

  it('gera briefing e PDF do cliente sem expor custo, margem, perda ou markup', () => {
    const summary = calculateMultiMaterialSummary([
      {
        id: 'x1',
        label: 'ACM 3mm Escovado',
        category: 'acm',
        supplyMode: 'chapa',
        widthCm: 150,
        heightCm: 100,
        quantity: 1,
        wastePercent: 15,
        unitCostCents: 9500,
        targetMarginPercent: 35,
      },
    ]);

    const briefing = buildBriefingText(summary, { companyName: 'Rondotanques', clientMode: true });
    expect(briefing).toContain('ACM 3mm Escovado');
    expect(briefing).toContain('1.50 m');
    expect(briefing).not.toMatch(/custo|margem|perda|markup|95,00/i);

    const html = buildClientSafeMultiPdfHtml(summary, 'Rondotanques', 'Cliente Teste', null);
    expect(html).toContain('ACM 3mm Escovado');
    expect(html).not.toMatch(/custo|margem|perda|markup|95,00/i);
  });
});
