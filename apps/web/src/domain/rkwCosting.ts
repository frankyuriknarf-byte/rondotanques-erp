import { round2 } from './money.js';

export type NestingOrientation = 'normal' | 'rotacionado_90' | 'emenda';

export interface ReusableScrapSpec {
  available: boolean;
  widthCm: number;
  lengthCm: number;
  areaSqm: number;
}

export interface CoilNestingInput {
  /** Largura estruturada da bobina em cm (ex.: 106, 126, 100) ou metros (ex.: 1.06, 1.26, 1.00). */
  coilWidth: number;
  /** Largura da peça em cm (ex.: 40) ou metros se unit='m'. */
  pieceWidth: number;
  /** Altura/comprimento da peça em cm (ex.: 200) ou metros se unit='m'. */
  pieceHeight: number;
  /** Unidade das dimensões da peça (padrão: 'cm'). */
  pieceUnit?: 'cm' | 'm';
  /** Quantidade de peças idênticas. */
  quantity: number;
  /** Margem/sangria de corte em cm (padrão: 1 cm). */
  trimCm?: number;
  /** Custo por m² em centavos (ex.: 585 = R$ 5,85/m²). */
  costPerSqmCents?: number;
  /** Custo por metro linear em centavos (ex.: 620 = R$ 6,20/m linear). */
  costPerLinearMeterCents?: number;
}

export interface CoilNestingResult {
  coilWidthCm: number;
  orientation: NestingOrientation;
  piecesAcross: number;
  rows: number;
  linearMeters: number;
  consumedAreaSqm: number;
  usefulAreaSqm: number;
  wastePct: number;
  reusableScrap: ReusableScrapSpec;
  costPerSqmCents: number;
  costPerLinearMeterCents: number;
  totalMaterialCostCents: number;
}

export interface RkwCostingInput {
  /** Custo total de materiais em centavos (já com largura e perda). */
  materialsCostCents: number;
  /** Tempo padrão de execução em minutos. */
  laborMinutes: number;
  /** Custo/hora do aplicador em centavos (padrão: R$ 45,00/h = 4500). */
  laborHourlyRateCents?: number;
  /** Custo/hora de box/equipamento em centavos (padrão: R$ 25,00/h = 2500). */
  boxHourlyRateCents?: number;
  /** Percentual de despesas fixas rateadas sobre custo direto (padrão: 12%). */
  overheadRatePct?: number;
  /** Preço de venda final em centavos (após descontos). */
  salePriceCents: number;
  /** Margem líquida mínima permitida sem aprovação de administrador (padrão: 25%). */
  minMarginPct?: number;
}

export interface RkwCostingResult {
  materialsCostCents: number;
  laborCostCents: number;
  boxCostCents: number;
  directCostCents: number;
  overheadCostCents: number;
  totalRkwCostCents: number;
  breakevenPriceCents: number;
  minRecommendedPriceCents: number;
  salePriceCents: number;
  profitCents: number;
  marginPct: number;
  minMarginPct: number;
  belowMinMargin: boolean;
  requiresAdminApproval: boolean;
}

const MIN_REUSABLE_SCRAP_WIDTH_CM = 15;
const MIN_REUSABLE_SCRAP_LENGTH_CM = 30;

/** Normaliza largura da bobina: valores <= 5 são interpretados como metros (ex.: 1.06 -> 106 cm). */
export function normalizeCoilWidthCm(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 106;
  return raw <= 5 ? round2(raw * 100) : round2(raw);
}

/**
 * Converte custo entre m² e metro linear usando a largura real estruturada da bobina.
 * Evita confundir R$ 5,85/m² com R$ 6,20/m linear em bobina de 1,06 m.
 */
export function resolveCoilCostsCents(
  coilWidthCm: number,
  costPerSqmCents?: number,
  costPerLinearMeterCents?: number,
): { costPerSqmCents: number; costPerLinearMeterCents: number } {
  const widthM = normalizeCoilWidthCm(coilWidthCm) / 100;
  const rawSqm = costPerSqmCents ?? 0;
  const rawLinear = costPerLinearMeterCents ?? 0;
  const sqm = Number.isFinite(rawSqm) && rawSqm > 0 ? Math.round(rawSqm) : 0;
  const linear = Number.isFinite(rawLinear) && rawLinear > 0 ? Math.round(rawLinear) : 0;

  if (sqm > 0 && linear > 0) {
    return { costPerSqmCents: sqm, costPerLinearMeterCents: linear };
  }
  if (sqm > 0) {
    return { costPerSqmCents: sqm, costPerLinearMeterCents: Math.round(sqm * widthM) };
  }
  if (linear > 0) {
    return { costPerSqmCents: Math.round(linear / widthM), costPerLinearMeterCents: linear };
  }
  return { costPerSqmCents: 0, costPerLinearMeterCents: 0 };
}

/**
 * Simulador de aproveitamento de bobina (1,06 m / 1,26 m / 1,00 m).
 * Compara encaixe normal vs rotacionado 90°, calcula consumo linear, perda % e retalho reaproveitável.
 */
export function simulateCoilNesting(input: CoilNestingInput): CoilNestingResult {
  const coilWidthCm = normalizeCoilWidthCm(input.coilWidth);
  const scale = input.pieceUnit === 'm' ? 100 : 1;
  const pieceWCm = Math.max(0.1, (Number.isFinite(input.pieceWidth) ? input.pieceWidth : 0) * scale);
  const pieceHCm = Math.max(0.1, (Number.isFinite(input.pieceHeight) ? input.pieceHeight : 0) * scale);
  const qty = Math.max(1, Math.round(Number.isFinite(input.quantity) ? input.quantity : 1));
  const trimCm = Math.max(0, Number.isFinite(input.trimCm) ? (input.trimCm ?? 1) : 1);

  const evalOrientation = (
    acrossDimCm: number,
    alongDimCm: number,
    orientation: NestingOrientation,
  ): {
    orientation: NestingOrientation;
    piecesAcross: number;
    rows: number;
    linearCm: number;
    usedWidthCm: number;
  } | null => {
    const stepAcross = acrossDimCm + trimCm;
    if (acrossDimCm > coilWidthCm) return null;
    const piecesAcross = Math.max(1, Math.floor((coilWidthCm + trimCm) / stepAcross));
    const rows = Math.ceil(qty / piecesAcross);
    const linearCm = rows * (alongDimCm + trimCm);
    const usedWidthCm = Math.min(coilWidthCm, Math.min(qty, piecesAcross) * acrossDimCm + Math.max(0, Math.min(qty, piecesAcross) - 1) * trimCm);
    return { orientation, piecesAcross, rows, linearCm, usedWidthCm };
  };

  const normal = evalOrientation(pieceWCm, pieceHCm, 'normal');
  const rotated = evalOrientation(pieceHCm, pieceWCm, 'rotacionado_90');

  let best = normal;
  if (rotated && (!best || rotated.linearCm < best.linearCm)) {
    best = rotated;
  }

  if (!best) {
    // Peça excede largura da bobina em ambas orientações → calcula faixas emendadas pelo menor lado
    const minSide = Math.min(pieceWCm, pieceHCm);
    const maxSide = Math.max(pieceWCm, pieceHCm);
    const strips = Math.max(1, Math.ceil(minSide / coilWidthCm));
    const linearCm = strips * (maxSide + trimCm) * qty;
    best = {
      orientation: 'emenda',
      piecesAcross: 1,
      rows: strips * qty,
      linearCm,
      usedWidthCm: coilWidthCm,
    };
  }

  const linearMeters = round2(best.linearCm / 100);
  const coilWidthM = coilWidthCm / 100;
  const consumedAreaSqm = round2(linearMeters * coilWidthM);
  const usefulAreaSqm = round2((pieceWCm / 100) * (pieceHCm / 100) * qty);
  const wastePct =
    consumedAreaSqm > 0 ? round2(Math.max(0, ((consumedAreaSqm - usefulAreaSqm) / consumedAreaSqm) * 100)) : 0;

  const scrapWidthCm = round2(Math.max(0, coilWidthCm - best.usedWidthCm));
  const scrapLengthCm = round2(best.linearCm);
  const scrapAvailable =
    scrapWidthCm >= MIN_REUSABLE_SCRAP_WIDTH_CM && scrapLengthCm >= MIN_REUSABLE_SCRAP_LENGTH_CM;
  const reusableScrap: ReusableScrapSpec = {
    available: scrapAvailable,
    widthCm: scrapAvailable ? scrapWidthCm : 0,
    lengthCm: scrapAvailable ? scrapLengthCm : 0,
    areaSqm: scrapAvailable ? round2((scrapWidthCm / 100) * (scrapLengthCm / 100)) : 0,
  };

  const { costPerSqmCents, costPerLinearMeterCents } = resolveCoilCostsCents(
    coilWidthCm,
    input.costPerSqmCents,
    input.costPerLinearMeterCents,
  );
  const totalMaterialCostCents = Math.round(linearMeters * costPerLinearMeterCents);

  return {
    coilWidthCm,
    orientation: best.orientation,
    piecesAcross: best.piecesAcross,
    rows: best.rows,
    linearMeters,
    consumedAreaSqm,
    usefulAreaSqm,
    wastePct,
    reusableScrap,
    costPerSqmCents,
    costPerLinearMeterCents,
    totalMaterialCostCents,
  };
}

/**
 * Custeio completo tipo RKW em centavos exatos:
 * Material + Mão de Obra + Hora Box/Equipamento + Rateio Fixo = Custo RKW (Ponto de Equilíbrio).
 * Bloqueia descontos abaixo da margem mínima configurável exigindo aprovação de administrador.
 */
export function calculateRkwCosting(input: RkwCostingInput): RkwCostingResult {
  const materialsCostCents = Math.max(0, Math.round(Number.isFinite(input.materialsCostCents) ? input.materialsCostCents : 0));
  const laborMinutes = Math.max(0, Number.isFinite(input.laborMinutes) ? input.laborMinutes : 0);
  const laborHourlyRateCents = Math.max(
    0,
    Math.round(Number.isFinite(input.laborHourlyRateCents) ? (input.laborHourlyRateCents ?? 4500) : 4500),
  );
  const boxHourlyRateCents = Math.max(
    0,
    Math.round(Number.isFinite(input.boxHourlyRateCents) ? (input.boxHourlyRateCents ?? 2500) : 2500),
  );
  const overheadRatePct = Math.max(
    0,
    Math.min(80, Number.isFinite(input.overheadRatePct) ? (input.overheadRatePct ?? 12) : 12),
  );
  const salePriceCents = Math.max(0, Math.round(Number.isFinite(input.salePriceCents) ? input.salePriceCents : 0));
  const minMarginPct = Math.max(
    0,
    Math.min(90, Number.isFinite(input.minMarginPct) ? (input.minMarginPct ?? 25) : 25),
  );

  const laborCostCents = Math.round((laborMinutes / 60) * laborHourlyRateCents);
  const boxCostCents = Math.round((laborMinutes / 60) * boxHourlyRateCents);
  const directCostCents = materialsCostCents + laborCostCents + boxCostCents;
  const overheadCostCents = Math.round(directCostCents * (overheadRatePct / 100));
  const totalRkwCostCents = directCostCents + overheadCostCents;
  const breakevenPriceCents = totalRkwCostCents;

  const divisor = 1 - minMarginPct / 100;
  const minRecommendedPriceCents = divisor > 0 ? Math.ceil(totalRkwCostCents / divisor) : totalRkwCostCents;

  const profitCents = salePriceCents - totalRkwCostCents;
  const marginPct = salePriceCents > 0 ? round2((profitCents / salePriceCents) * 100) : 0;
  const belowMinMargin =
    totalRkwCostCents > 0 && (salePriceCents <= 0 || marginPct < minMarginPct);

  return {
    materialsCostCents,
    laborCostCents,
    boxCostCents,
    directCostCents,
    overheadCostCents,
    totalRkwCostCents,
    breakevenPriceCents,
    minRecommendedPriceCents,
    salePriceCents,
    profitCents,
    marginPct,
    minMarginPct,
    belowMinMargin,
    requiresAdminApproval: belowMinMargin,
  };
}
