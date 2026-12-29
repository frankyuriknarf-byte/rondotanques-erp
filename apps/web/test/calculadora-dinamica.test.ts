import { describe, expect, it, vi } from 'vitest';
import {
  buildDimensionedSvgPreview,
  hasWebGLSupport,
} from '../src/modules/calculadora-dinamica/visual3d/preview.js';
import {
  buildMetragemQuotePayload,
  calculateMetragem,
  sanitizeClientPayload,
  validateMetragemInput,
} from '../src/modules/calculadora-dinamica/domain/engine.js';
import {
  DEFAULT_FINISHES_CATALOG,
  DEFAULT_MACHINE_PROFILES,
  DEFAULT_MATERIAL_TEMPLATES,
  finishesForCategory,
} from '../src/modules/calculadora-dinamica/domain/catalog.js';
import {
  dispatchCalculadoraAction,
  registerHostAdapters,
} from '../src/modules/calculadora-dinamica/integrations/bridge.js';

describe('Módulo Independente — Calculadora Dinâmica (TDD)', () => {
  it('catálogo inicial possui templates estruturais sem nenhum preço fictício', () => {
    expect(DEFAULT_MATERIAL_TEMPLATES.length).toBeGreaterThanOrEqual(4);
    for (const tpl of DEFAULT_MATERIAL_TEMPLATES) {
      expect(tpl.unitCostCents).toBe(0);
    }
    for (const fin of DEFAULT_FINISHES_CATALOG) {
      expect(fin.unitCostCents).toBe(0);
    }
    for (const mach of DEFAULT_MACHINE_PROFILES) {
      expect(mach.hourCostCents).toBe(0);
    }

    const lonaFinishes = finishesForCategory('lona');
    expect(lonaFinishes.some((f) => f.id === 'ilhos')).toBe(true);
    expect(lonaFinishes.some((f) => f.id === 'cnc_router')).toBe(false);

    const acmFinishes = finishesForCategory('acm');
    expect(acmFinishes.some((f) => f.id === 'cnc_router')).toBe(true);
    expect(acmFinishes.some((f) => f.id === 'ilhos')).toBe(false);
  });

  it('bloqueia dimensões zero, negativas, NaN e valores absurdos (prevenção GPU/RAM)', () => {
    expect(validateMetragemInput({ widthMm: 0, heightMm: 1000, quantity: 1 }).ok).toBe(false);
    expect(validateMetragemInput({ widthMm: -10, heightMm: 1000, quantity: 1 }).ok).toBe(false);
    expect(validateMetragemInput({ widthMm: Number.NaN, heightMm: 1000, quantity: 1 }).ok).toBe(false);
    expect(validateMetragemInput({ widthMm: 200_000, heightMm: 1000, quantity: 1 }).ok).toBe(false);
    expect(validateMetragemInput({ widthMm: 1000, heightMm: 1000, quantity: 0 }).ok).toBe(false);
    expect(validateMetragemInput({ widthMm: 2000, heightMm: 1000, quantity: 2 }).ok).toBe(true);
  });

  it('calcula bobina com perda técnica padrão de 15%, acabamentos e composição Holdprint em centavos', () => {
    const result = calculateMetragem({
      materialCategory: 'lona',
      materialId: 'lona-frontlit-440',
      materialName: 'Lona Frontlit 440g',
      supplyMode: 'bobina',
      widthMm: 2000,
      heightMm: 1000,
      thicknessMm: 0.5,
      quantity: 2,
      stockWidthMm: 2200,
      stockHeightMm: 0,
      wastePercent: 15,
      materialCostPerM2Cents: 3000,
      inkCostPerM2Cents: 1200,
      machineHourCostCents: 6000,
      estimatedMinutes: 30,
      laborCostCents: 2500,
      thirdPartyCostCents: 0,
      taxesPercent: 6,
      feePercent: 3,
      commissionPercent: 5,
      targetMarginPercent: 30,
      minMarginPercent: 18,
      finishes: [
        { id: 'ilhos', label: 'Ilhós', billingUnit: 'unidade', unitCostCents: 100, spacingCm: 50 },
        { id: 'bainha', label: 'Bainha', billingUnit: 'metro_linear', unitCostCents: 400 },
      ],
      machineProfileId: 'plotter_solvente',
    });

    // Área líquida: 2m × 1m × 2 un = 4.0 m²; com 15% perda = 4.6 m²
    expect(result.areaNetM2).toBeCloseTo(4, 4);
    expect(result.wastePercent).toBe(15);
    expect(result.areaGrossM2).toBeCloseTo(4.6, 4);
    expect(Number.isInteger(result.pricingInternal.totalCostCents)).toBe(true);
    expect(Number.isInteger(result.pricingInternal.suggestedPriceCents)).toBe(true);
    expect(result.pricingInternal.suggestedPriceCents).toBeGreaterThan(result.pricingInternal.totalCostCents);
    expect(result.belowMinMargin).toBe(false);
    expect(result.finishes.find((f) => f.id === 'ilhos')?.units).toBeGreaterThan(0);
    expect(result.finishes.find((f) => f.id === 'bainha')?.units).toBeCloseTo(12, 2);
  });

  it('calcula aproveitamento de chapa ACM com rotação 2D e sobras reaproveitáveis', () => {
    const result = calculateMetragem({
      materialCategory: 'acm',
      materialId: 'acm-3mm',
      materialName: 'ACM 3mm',
      supplyMode: 'chapa',
      widthMm: 1200,
      heightMm: 1000,
      thicknessMm: 3,
      quantity: 3,
      stockWidthMm: 2440,
      stockHeightMm: 1220,
      wastePercent: 15,
      materialCostPerM2Cents: 9500,
      inkCostPerM2Cents: 0,
      machineHourCostCents: 12000,
      estimatedMinutes: 40,
      laborCostCents: 5000,
      thirdPartyCostCents: 0,
      taxesPercent: 6,
      feePercent: 2,
      commissionPercent: 5,
      targetMarginPercent: 32,
      minMarginPercent: 20,
      finishes: [
        { id: 'cnc_router', label: 'Corte Router CNC', billingUnit: 'm2', unitCostCents: 2500 },
      ],
      machineProfileId: 'router_cnc',
    });

    expect(result.sheetOrRollPlan.unitsUsed).toBeGreaterThanOrEqual(1);
    expect(result.sheetOrRollPlan.leftover.length).toBeGreaterThanOrEqual(1);
    expect(result.finishes[0]?.billingUnit).toBe('m2');
  });

  it('calcula margem real reversa e alerta quando valor aplicado fica abaixo do mínimo', () => {
    const result = calculateMetragem({
      materialCategory: 'vinil',
      materialId: 'vinil-refletivo',
      materialName: 'Vinil Refletivo',
      supplyMode: 'bobina',
      widthMm: 1000,
      heightMm: 1000,
      thicknessMm: 0.2,
      quantity: 1,
      stockWidthMm: 1220,
      stockHeightMm: 0,
      wastePercent: 15,
      materialCostPerM2Cents: 10000,
      inkCostPerM2Cents: 0,
      machineHourCostCents: 0,
      estimatedMinutes: 0,
      laborCostCents: 2000,
      thirdPartyCostCents: 0,
      taxesPercent: 6,
      feePercent: 4,
      commissionPercent: 5,
      targetMarginPercent: 30,
      minMarginPercent: 20,
      appliedPriceCents: 14000,
      finishes: [],
      machineProfileId: 'plotter_recorte',
    });

    expect(result.pricingInternal.appliedPriceCents).toBe(14000);
    expect(result.pricingInternal.marginPercent).toBeLessThan(20);
    expect(result.belowMinMargin).toBe(true);
  });

  it('sanitizeClientPayload remove completamente custos, perda, markup, comissão e margem', () => {
    const result = calculateMetragem({
      materialCategory: 'lona',
      materialId: 'lona-440',
      materialName: 'Lona 440g',
      supplyMode: 'bobina',
      widthMm: 3000,
      heightMm: 1000,
      thicknessMm: 0.5,
      quantity: 1,
      stockWidthMm: 3200,
      stockHeightMm: 0,
      wastePercent: 15,
      materialCostPerM2Cents: 3500,
      inkCostPerM2Cents: 1000,
      machineHourCostCents: 5000,
      estimatedMinutes: 20,
      laborCostCents: 2000,
      thirdPartyCostCents: 0,
      taxesPercent: 6,
      feePercent: 3,
      commissionPercent: 5,
      targetMarginPercent: 30,
      minMarginPercent: 15,
      finishes: [],
      machineProfileId: 'plotter_solvente',
    });

    const payload = buildMetragemQuotePayload('send_whatsapp', result, { type: 'svg_fallback', data: '<svg/>' });
    const sanitized = sanitizeClientPayload(payload);
    const serialized = JSON.stringify(sanitized);

    expect('pricingInternal' in sanitized).toBe(false);
    expect(serialized).not.toContain('costsCents');
    expect(serialized).not.toContain('wastePercent');
    expect(serialized).not.toContain('markupFactor');
    expect(serialized).not.toContain('commissionCents');
    expect(serialized).not.toContain('netProfitCents');
    expect(serialized).not.toContain('marginPercent');
    expect(sanitized.appliedPriceCents).toBe(payload.pricingInternal.appliedPriceCents);
  });

  it('gera SVG cotado de fallback 2D e detecta WebGL com segurança em ambiente sem GPU', () => {
    const result = calculateMetragem({
      materialCategory: 'lona',
      materialId: 'lona-440',
      materialName: 'Lona 440g',
      supplyMode: 'bobina',
      widthMm: 2000,
      heightMm: 1000,
      thicknessMm: 0.5,
      quantity: 1,
      stockWidthMm: 2200,
      stockHeightMm: 0,
      wastePercent: 15,
      materialCostPerM2Cents: 0,
      inkCostPerM2Cents: 0,
      machineHourCostCents: 0,
      estimatedMinutes: 0,
      laborCostCents: 0,
      thirdPartyCostCents: 0,
      taxesPercent: 0,
      feePercent: 0,
      commissionPercent: 0,
      targetMarginPercent: 0,
      minMarginPercent: 0,
      finishes: [{ id: 'ilhos', label: 'Ilhós', billingUnit: 'unidade', unitCostCents: 0, spacingCm: 50 }],
      machineProfileId: 'plotter_solvente',
    });

    const svg = buildDimensionedSvgPreview(result, 'studio');
    expect(svg).toContain('<svg');
    expect(svg).toContain('2.00 m');
    expect(svg).toContain('1.00 m');
    expect(hasWebGLSupport()).toBe(false);
  });

  it('bridge emite CustomEvent rta:calculadora-acao e informa fallback sem lançar exceção', async () => {
    const result = calculateMetragem({
      materialCategory: 'lona',
      materialId: 'lona-440',
      materialName: 'Lona 440g',
      supplyMode: 'bobina',
      widthMm: 1000,
      heightMm: 1000,
      thicknessMm: 0.5,
      quantity: 1,
      stockWidthMm: 1200,
      stockHeightMm: 0,
      wastePercent: 15,
      materialCostPerM2Cents: 0,
      inkCostPerM2Cents: 0,
      machineHourCostCents: 0,
      estimatedMinutes: 0,
      laborCostCents: 0,
      thirdPartyCostCents: 0,
      taxesPercent: 0,
      feePercent: 0,
      commissionPercent: 0,
      targetMarginPercent: 0,
      minMarginPercent: 0,
      finishes: [],
      machineProfileId: 'plotter_solvente',
    });

    const payload = buildMetragemQuotePayload('create_os', result, { type: null, data: null });
    const listener = vi.fn();
    window.addEventListener('rta:calculadora-acao', listener);

    registerHostAdapters({});
    const resUnconnected = await dispatchCalculadoraAction('create_os', payload);
    expect(resUnconnected.ok).toBe(false);
    expect(resUnconnected.message).toContain('Exportar JSON');
    expect(listener).toHaveBeenCalledTimes(1);

    const mockAdapter = vi.fn(() => ({ ok: true, message: 'OS criada no Kanban.' }));
    registerHostAdapters({ create_os: mockAdapter });
    const resConnected = await dispatchCalculadoraAction('create_os', payload);
    expect(resConnected.ok).toBe(true);
    expect(mockAdapter).toHaveBeenCalledTimes(1);

    window.removeEventListener('rta:calculadora-acao', listener);
    registerHostAdapters({});
  });
});
