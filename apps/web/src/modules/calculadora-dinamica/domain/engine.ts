import type {
  CalculatedFinishItem,
  CalculadoraAction,
  ClientSafeMetragemPayload,
  LeftoverPiece,
  MetragemInput,
  MetragemQuotePayload,
  MetragemResult,
  PreviewAsset,
  SheetOrRollPlan,
} from './types.js';

const MAX_DIMENSION_MM = 100_000;
const MAX_QUANTITY = 100_000;

export function validateMetragemInput(input: {
  widthMm: number;
  heightMm: number;
  quantity: number;
}): { ok: true } | { ok: false; error: string } {
  if (!Number.isFinite(input.widthMm) || input.widthMm <= 0 || input.widthMm > MAX_DIMENSION_MM) {
    return { ok: false, error: 'Largura inválida (informe valor entre 1 mm e 100.000 mm).' };
  }
  if (!Number.isFinite(input.heightMm) || input.heightMm <= 0 || input.heightMm > MAX_DIMENSION_MM) {
    return { ok: false, error: 'Altura inválida (informe valor entre 1 mm e 100.000 mm).' };
  }
  if (!Number.isFinite(input.quantity) || input.quantity <= 0 || input.quantity > MAX_QUANTITY) {
    return { ok: false, error: 'Quantidade inválida (informe valor maior que zero).' };
  }
  return { ok: true };
}

function roundCents(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function planRoll(
  widthMm: number,
  heightMm: number,
  quantity: number,
  stockWidthMm: number,
): SheetOrRollPlan {
  const rollW = stockWidthMm > 0 ? stockWidthMm : Math.max(widthMm, heightMm);
  const normalFits = widthMm <= rollW;
  const rotFits = heightMm <= rollW;
  const rotated = !normalFits && rotFits;
  const pieceW = rotated ? heightMm : widthMm;
  const pieceH = rotated ? widthMm : heightMm;

  const colsPerRow = Math.max(1, Math.floor(rollW / pieceW));
  const rows = Math.ceil(quantity / colsPerRow);
  const consumedLengthMm = rows * pieceH;
  const sideLeftoverMm = Math.max(0, rollW - colsPerRow * pieceW);
  const leftover: LeftoverPiece[] = [];
  if (sideLeftoverMm >= 100) {
    leftover.push({
      widthMm: sideLeftoverMm,
      heightMm: consumedLengthMm,
      areaM2: round2((sideLeftoverMm * consumedLengthMm) / 1_000_000),
    });
  }

  return {
    stockWidthMm: rollW,
    stockHeightMm: consumedLengthMm,
    rotated,
    unitsUsed: 1,
    colsPerUnit: colsPerRow,
    rowsPerUnit: rows,
    leftover,
  };
}

function planSheet(
  widthMm: number,
  heightMm: number,
  quantity: number,
  stockWidthMm: number,
  stockHeightMm: number,
): SheetOrRollPlan {
  const sheetW = stockWidthMm > 0 ? stockWidthMm : 2440;
  const sheetH = stockHeightMm > 0 ? stockHeightMm : 1220;

  const colsN = Math.floor(sheetW / widthMm);
  const rowsN = Math.floor(sheetH / heightMm);
  const capN = Math.max(0, colsN * rowsN);

  const colsR = Math.floor(sheetW / heightMm);
  const rowsR = Math.floor(sheetH / widthMm);
  const capR = Math.max(0, colsR * rowsR);

  const useRotated = capR > capN;
  const cols = useRotated ? colsR : colsN;
  const rows = useRotated ? rowsR : rowsN;
  const cap = Math.max(1, useRotated ? capR : capN);
  const pieceW = useRotated ? heightMm : widthMm;
  const pieceH = useRotated ? widthMm : heightMm;

  const unitsUsed = Math.ceil(quantity / cap);
  const leftover: LeftoverPiece[] = [];
  const rightStrip = Math.max(0, sheetW - cols * pieceW);
  const bottomStrip = Math.max(0, sheetH - rows * pieceH);
  if (rightStrip >= 100) {
    leftover.push({
      widthMm: rightStrip,
      heightMm: sheetH,
      areaM2: round2((rightStrip * sheetH) / 1_000_000),
    });
  }
  if (bottomStrip >= 100) {
    leftover.push({
      widthMm: sheetW - rightStrip,
      heightMm: bottomStrip,
      areaM2: round2(((sheetW - rightStrip) * bottomStrip) / 1_000_000),
    });
  }

  return {
    stockWidthMm: sheetW,
    stockHeightMm: sheetH,
    rotated: useRotated,
    unitsUsed,
    colsPerUnit: Math.max(1, cols),
    rowsPerUnit: Math.max(1, rows),
    leftover,
  };
}

/**
 * Motor puro de metragem, perda técnica (15% padrão), acabamentos dependentes,
 * precificação Holdprint em centavos inteiros e cálculo reverso de margem real.
 * Sem DOM, window, fetch ou IndexedDB.
 */
export function calculateMetragem(input: MetragemInput): MetragemResult {
  const valid = validateMetragemInput(input);
  if (!valid.ok) {
    throw new Error(valid.error);
  }

  const areaSingleM2 = (input.widthMm * input.heightMm) / 1_000_000;
  const areaNetM2 = areaSingleM2 * input.quantity;
  const wastePercent = Number.isFinite(input.wastePercent) && input.wastePercent >= 0 ? input.wastePercent : 15;
  const areaGrossM2 = areaNetM2 * (1 + wastePercent / 100);
  const perimeterTotalM = ((input.widthMm + input.heightMm) * 2 * input.quantity) / 1000;

  const sheetOrRollPlan: SheetOrRollPlan =
    input.supplyMode === 'bobina'
      ? planRoll(input.widthMm, input.heightMm, input.quantity, input.stockWidthMm)
      : input.supplyMode === 'chapa'
        ? planSheet(input.widthMm, input.heightMm, input.quantity, input.stockWidthMm, input.stockHeightMm)
        : {
            stockWidthMm: input.widthMm,
            stockHeightMm: input.heightMm,
            rotated: false,
            unitsUsed: input.quantity,
            colsPerUnit: 1,
            rowsPerUnit: 1,
            leftover: [],
          };

  const finishes: CalculatedFinishItem[] = input.finishes.map((f) => {
    let units = 1;
    if (f.billingUnit === 'unidade') {
      if (f.fixedUnits && f.fixedUnits > 0) {
        units = f.fixedUnits;
      } else {
        const spacingM = Math.max(0.1, (f.spacingCm ?? 50) / 100);
        units = Math.max(4, Math.ceil(perimeterTotalM / spacingM));
      }
    } else if (f.billingUnit === 'metro_linear') {
      units = round2(perimeterTotalM);
    } else if (f.billingUnit === 'm2') {
      units = round2(areaNetM2);
    }
    const unitCost = Math.max(0, roundCents(f.unitCostCents));
    return {
      id: f.id,
      label: f.label,
      billingUnit: f.billingUnit,
      units,
      unitCostCents: unitCost,
      totalCostCents: roundCents(units * unitCost),
    };
  });

  const materialCostCents = roundCents(areaGrossM2 * Math.max(0, input.materialCostPerM2Cents));
  const inkCostCents = roundCents(areaNetM2 * Math.max(0, input.inkCostPerM2Cents));
  const finishesCostCents = finishes.reduce((acc, item) => acc + item.totalCostCents, 0);
  const machineCostCents = roundCents((Math.max(0, input.estimatedMinutes) / 60) * Math.max(0, input.machineHourCostCents));
  const laborCostCents = roundCents(Math.max(0, input.laborCostCents));
  const thirdPartyCostCents = roundCents(Math.max(0, input.thirdPartyCostCents));

  const totalCostCents =
    materialCostCents + inkCostCents + finishesCostCents + machineCostCents + laborCostCents + thirdPartyCostCents;

  const taxesRate = Math.max(0, input.taxesPercent) / 100;
  const feeRate = Math.max(0, input.feePercent) / 100;
  const commissionRate = Math.max(0, input.commissionPercent) / 100;
  const targetMarginRate = Math.max(0, Math.min(0.85, input.targetMarginPercent / 100));

  const denom = Math.max(0.05, 1 - (taxesRate + feeRate + commissionRate + targetMarginRate));
  const suggestedPriceCents = totalCostCents > 0 ? roundCents(totalCostCents / denom) : 0;
  const appliedPriceCents =
    input.appliedPriceCents !== undefined && Number.isFinite(input.appliedPriceCents) && input.appliedPriceCents >= 0
      ? roundCents(input.appliedPriceCents)
      : suggestedPriceCents;

  const taxesAndFeesCents = roundCents(appliedPriceCents * (taxesRate + feeRate));
  const commissionCents = roundCents(appliedPriceCents * commissionRate);
  const netProfitCents = appliedPriceCents - totalCostCents - taxesAndFeesCents - commissionCents;
  const marginPercent = appliedPriceCents > 0 ? round2((netProfitCents / appliedPriceCents) * 100) : 0;
  const markupFactor = totalCostCents > 0 ? round2(appliedPriceCents / totalCostCents) : 0;
  const belowMinMargin =
    input.minMarginPercent > 0 &&
    ((appliedPriceCents > 0 && marginPercent < input.minMarginPercent) ||
      (totalCostCents > 0 && appliedPriceCents === 0));

  return {
    materialCategory: input.materialCategory,
    materialId: input.materialId,
    materialName: input.materialName,
    supplyMode: input.supplyMode,
    dimensions: {
      widthMm: input.widthMm,
      heightMm: input.heightMm,
      thicknessMm: input.thicknessMm,
      quantity: input.quantity,
    },
    areaNetM2: round2(areaNetM2),
    wastePercent,
    areaGrossM2: round2(areaGrossM2),
    sheetOrRollPlan,
    finishes,
    machineProfileId: input.machineProfileId,
    pricingInternal: {
      costsCents: {
        material: materialCostCents,
        ink: inkCostCents,
        finishes: finishesCostCents,
        machine: machineCostCents,
        labor: laborCostCents,
        thirdParty: thirdPartyCostCents,
      },
      taxesAndFeesCents,
      commissionCents,
      totalCostCents,
      suggestedPriceCents,
      appliedPriceCents,
      netProfitCents,
      marginPercent,
      markupFactor,
    },
    belowMinMargin,
    deviationFromSuggestedCents: appliedPriceCents - suggestedPriceCents,
  };
}

export function buildMetragemQuotePayload(
  action: CalculadoraAction,
  result: MetragemResult,
  previewAsset: PreviewAsset,
): MetragemQuotePayload {
  return {
    schemaVersion: '1.0',
    action,
    createdAt: new Date().toISOString(),
    item: {
      source: 'calculadora_dinamica',
      materialCategory: result.materialCategory,
      materialId: result.materialId,
      materialName: result.materialName,
      supplyMode: result.supplyMode,
      dimensions: { ...result.dimensions },
      areaNetM2: result.areaNetM2,
      wastePercent: result.wastePercent,
      areaGrossM2: result.areaGrossM2,
      sheetOrRollPlan: {
        ...result.sheetOrRollPlan,
        leftover: result.sheetOrRollPlan.leftover.map((l) => ({ ...l })),
      },
      finishes: result.finishes.map((f) => ({ ...f })),
      machineProfileId: result.machineProfileId,
    },
    pricingInternal: {
      ...result.pricingInternal,
      costsCents: { ...result.pricingInternal.costsCents },
    },
    previewAsset: { ...previewAsset },
  };
}

/**
 * Remove integralmente custos internos, perda técnica, markup, comissão e margem
 * antes de exibir em Modo Cliente, PDF ou WhatsApp.
 */
export function sanitizeClientPayload(payload: MetragemQuotePayload): ClientSafeMetragemPayload {
  return {
    schemaVersion: payload.schemaVersion,
    action: payload.action,
    createdAt: payload.createdAt,
    item: {
      source: payload.item.source,
      materialCategory: payload.item.materialCategory,
      materialId: payload.item.materialId,
      materialName: payload.item.materialName,
      supplyMode: payload.item.supplyMode,
      dimensions: { ...payload.item.dimensions },
      areaNetM2: payload.item.areaNetM2,
      finishes: payload.item.finishes.map((f) => ({
        id: f.id,
        label: f.label,
        units: f.units,
      })),
      machineProfileId: payload.item.machineProfileId,
    },
    appliedPriceCents: payload.pricingInternal.appliedPriceCents,
    previewAsset: { ...payload.previewAsset },
  };
}
