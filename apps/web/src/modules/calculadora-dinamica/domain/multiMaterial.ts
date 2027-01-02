import type { MaterialCategory, SupplyMode } from './types.js';

export const MAX_CALC_MATERIALS = 15;

export interface CalcMaterialLineInput {
  id: string;
  label: string;
  category: MaterialCategory;
  supplyMode: SupplyMode;
  stockMaterialId?: string;
  widthCm: number;
  heightCm: number;
  quantity: number;
  /** Opcional em serviços simples (se omitido, 0%). */
  wastePercent?: number;
  /** Opcional: custo pago por m² em centavos (pode vir do estoque/caixa). */
  unitCostCents?: number;
  /** Opcional: valor desejado de venda por m² em centavos. */
  sellPricePerM2Cents?: number;
  /** Opcional: margem alvo % sobre o custo pago quando sellPricePerM2Cents não for informado. */
  targetMarginPercent?: number;
}

export interface CalcMaterialLineSummary {
  id: string;
  label: string;
  category: MaterialCategory;
  supplyMode: SupplyMode;
  stockMaterialId?: string;
  widthM: number;
  heightM: number;
  quantity: number;
  areaNetM2: number;
  wastePercent: number;
  areaGrossM2: number;
  lineCostCents: number;
  linePriceCents: number;
}

export interface MultiMaterialSummary {
  items: CalcMaterialLineSummary[];
  totalNetM2: number;
  totalGrossM2: number;
  totalCostCents: number;
  totalSuggestedCents: number;
  hasAnyPricing: boolean;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatCentsPtBr(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/**
 * Calcula até 15 materiais/insumos diferentes em uma única ficha técnica.
 * Custos, perda aceitável, margem e preço desejado/m² são 100% opcionais
 * para agilizar serviços simples e orçamentos por briefing.
 */
export function calculateMultiMaterialSummary(
  lines: readonly CalcMaterialLineInput[],
): MultiMaterialSummary {
  if (lines.length > MAX_CALC_MATERIALS) {
    throw new Error(`Limite máximo de ${String(MAX_CALC_MATERIALS)} materiais por cálculo.`);
  }

  let totalNetM2 = 0;
  let totalGrossM2 = 0;
  let totalCostCents = 0;
  let totalSuggestedCents = 0;
  let hasAnyPricing = false;

  const items: CalcMaterialLineSummary[] = lines.map((line) => {
    const wCm = Number.isFinite(line.widthCm) && line.widthCm > 0 ? Math.min(10_000, line.widthCm) : 0;
    const hCm = Number.isFinite(line.heightCm) && line.heightCm > 0 ? Math.min(10_000, line.heightCm) : 0;
    const qty = Number.isFinite(line.quantity) && line.quantity > 0 ? Math.min(10_000, Math.round(line.quantity)) : 0;
    const wastePercent =
      line.wastePercent !== undefined && Number.isFinite(line.wastePercent) && line.wastePercent >= 0
        ? Math.min(80, line.wastePercent)
        : 0;

    const widthM = round2(wCm / 100);
    const heightM = round2(hCm / 100);
    // Preserva precisão antes de multiplicar (evita que peças pequenas como 5x5 cm virem R$ 0,00)
    const rawAreaNetM2 = (wCm * hCm * qty) / 10_000;
    const rawAreaGrossM2 = rawAreaNetM2 * (1 + wastePercent / 100);
    const areaNetM2 = round2(rawAreaNetM2);
    const areaGrossM2 = round2(rawAreaGrossM2);

    const unitCost =
      line.unitCostCents !== undefined && Number.isFinite(line.unitCostCents) && line.unitCostCents > 0
        ? Math.round(line.unitCostCents)
        : 0;
    const sellPerM2 =
      line.sellPricePerM2Cents !== undefined && Number.isFinite(line.sellPricePerM2Cents) && line.sellPricePerM2Cents > 0
        ? Math.round(line.sellPricePerM2Cents)
        : 0;
    const marginPct =
      line.targetMarginPercent !== undefined && Number.isFinite(line.targetMarginPercent) && line.targetMarginPercent >= 0
        ? Math.min(85, line.targetMarginPercent)
        : 0;

    const lineCostCents = unitCost > 0 ? Math.round(rawAreaGrossM2 * unitCost) : 0;
    let linePriceCents = 0;
    if (sellPerM2 > 0) {
      linePriceCents = Math.round(rawAreaNetM2 * sellPerM2);
      hasAnyPricing = true;
    } else if (lineCostCents > 0) {
      const denom = Math.max(0.15, 1 - marginPct / 100);
      linePriceCents = Math.round(lineCostCents / denom);
      hasAnyPricing = true;
    }

    totalNetM2 += rawAreaNetM2;
    totalGrossM2 += rawAreaGrossM2;
    totalCostCents += lineCostCents;
    totalSuggestedCents += linePriceCents;

    return {
      id: line.id,
      label: line.label.trim() || 'Material sem nome',
      category: line.category,
      supplyMode: line.supplyMode,
      ...(line.stockMaterialId ? { stockMaterialId: line.stockMaterialId } : {}),
      widthM,
      heightM,
      quantity: qty,
      areaNetM2,
      wastePercent,
      areaGrossM2,
      lineCostCents,
      linePriceCents,
    };
  });

  return {
    items,
    totalNetM2: round2(totalNetM2),
    totalGrossM2: round2(totalGrossM2),
    totalCostCents,
    totalSuggestedCents,
    hasAnyPricing,
  };
}

/**
 * Gera briefing formatado para WhatsApp/OS/Cliente.
 * Em clientMode, nunca inclui custo, margem, perda ou markup.
 */
export function buildBriefingText(
  summary: MultiMaterialSummary,
  opts: { companyName: string; clientName?: string; clientMode: boolean },
): string {
  const header = [
    `*${opts.companyName} — Ficha Técnica*`,
    opts.clientName ? `Cliente: ${opts.clientName}` : null,
    '',
    'Materiais / Medidas:',
  ].filter((x): x is string => x !== null);

  const lines = summary.items.map((it, idx) => {
    const base = `${String(idx + 1)}. ${it.label} — ${it.widthM.toFixed(2)} m × ${it.heightM.toFixed(2)} m (${String(it.quantity)} un) · ${it.areaNetM2.toFixed(2)} m²`;
    if (opts.clientMode) {
      return it.linePriceCents > 0 ? `${base} · ${formatCentsPtBr(it.linePriceCents)}` : base;
    }
    const extra = it.wastePercent > 0 ? ` · Bruta (+${String(it.wastePercent)}%): ${it.areaGrossM2.toFixed(2)} m²` : '';
    const cost = it.lineCostCents > 0 ? ` · Custo: ${formatCentsPtBr(it.lineCostCents)}` : '';
    const price = it.linePriceCents > 0 ? ` · Venda: ${formatCentsPtBr(it.linePriceCents)}` : '';
    return `${base}${extra}${cost}${price}`;
  });

  const footer = [
    '',
    `Área total: ${summary.totalNetM2.toFixed(2)} m²`,
    summary.hasAnyPricing && summary.totalSuggestedCents > 0
      ? `Total estimado: ${formatCentsPtBr(summary.totalSuggestedCents)}`
      : null,
  ].filter((x): x is string => x !== null);

  return [...header, ...lines, ...footer].join('\n');
}

/**
 * Gera HTML A4 seguro para o cliente (sem custo, perda, markup ou margem).
 */
export function buildClientSafeMultiPdfHtml(
  summary: MultiMaterialSummary,
  companyName: string,
  clientName: string,
  svgDataUri: string | null,
): string {
  const rows = summary.items
    .map(
      (it) => `<tr>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb;">${escapeHtml(it.label)}</td>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:center;">${it.widthM.toFixed(2)} m × ${it.heightM.toFixed(2)} m</td>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:center;">${String(it.quantity)}</td>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:right;">${it.areaNetM2.toFixed(2)} m²</td>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:right;">${it.linePriceCents > 0 ? formatCentsPtBr(it.linePriceCents) : 'A confirmar'}</td>
      </tr>`,
    )
    .join('');

  const previewImg = svgDataUri
    ? `<div style="margin:14px 0;text-align:center;"><img src="${svgDataUri}" alt="Esquema cotado" style="max-width:420px;width:100%;border:1px solid #d1d5db;border-radius:10px;" /></div>`
    : '';

  return `<div style="font-family:Poppins,sans-serif;color:#111827;padding:8px;">
    <div style="border-bottom:2px solid #111827;padding-bottom:8px;margin-bottom:12px;">
      <h2 style="margin:0;font-size:16px;">${escapeHtml(companyName)}</h2>
      <div style="font-size:11px;color:#4b5563;">Briefing Técnico · Cliente: ${escapeHtml(clientName || 'Não informado')}</div>
    </div>
    ${previewImg}
    <table style="width:100%;border-collapse:collapse;font-size:11px;">
      <thead>
        <tr style="background:#f3f4f6;">
          <th style="padding:8px;text-align:left;">Material</th>
          <th style="padding:8px;text-align:center;">Dimensões</th>
          <th style="padding:8px;text-align:center;">Qtd</th>
          <th style="padding:8px;text-align:right;">Área útil</th>
          <th style="padding:8px;text-align:right;">Valor</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    <div style="margin-top:12px;text-align:right;font-size:12px;">
      <div><strong>Área total:</strong> ${summary.totalNetM2.toFixed(2)} m²</div>
      ${summary.hasAnyPricing && summary.totalSuggestedCents > 0 ? `<div><strong>Total estimado:</strong> ${formatCentsPtBr(summary.totalSuggestedCents)}</div>` : ''}
    </div>
  </div>`;
}
