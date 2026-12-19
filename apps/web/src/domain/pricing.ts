import type { MaterialCategoryType, OrderItem, ServiceCostMaterialLine } from './types.js';

export interface ServicePricingResult {
  custoTotalMateriaisCents: number;
  custoMaoDeObraCents: number;
  custoTotalServicoCents: number;
  valorVendaTotalCents: number;
  lucroBrutoCents: number;
  margemLucroPercentual: number;
  markupPercentual: number;
}

/**
 * Calcula subtotal de um material: quantidade_utilizada * custo_unitario (em centavos).
 */
export function calculateMaterialSubtotalCents(quantidadeUtilizada: number, custoUnitarioCents: number): number {
  const qty = Number.isFinite(quantidadeUtilizada) && quantidadeUtilizada > 0 ? quantidadeUtilizada : 0;
  const unit = Number.isFinite(custoUnitarioCents) && custoUnitarioCents > 0 ? custoUnitarioCents : 0;
  return Math.round(qty * unit);
}

/**
 * Calcula composição de custos, lucro bruto, margem percentual e markup percentual
 * conforme especificação:
 * - custo_total_materiais = SOMATORIO(quantidade_utilizada * custo_unitario)
 * - custo_total_servico = custo_total_materiais + custo_mao_de_obra
 * - lucro_bruto = valor_venda_total - custo_total_servico
 * - margem_lucro_percentual = (lucro_bruto / valor_venda_total) * 100
 * - markup_percentual = (lucro_bruto / custo_total_servico) * 100
 */
export function calculateServicePricing(input: {
  materiais: readonly Pick<ServiceCostMaterialLine, 'quantidadeUtilizada' | 'custoUnitarioCents'>[];
  custoMaoDeObraCents: number;
  valorVendaTotalCents: number;
}): ServicePricingResult {
  const custoTotalMateriaisCents = input.materiais.reduce(
    (sum, m) => sum + calculateMaterialSubtotalCents(m.quantidadeUtilizada, m.custoUnitarioCents),
    0,
  );
  const custoMaoDeObraCents =
    Number.isFinite(input.custoMaoDeObraCents) && input.custoMaoDeObraCents > 0
      ? Math.round(input.custoMaoDeObraCents)
      : 0;
  const custoTotalServicoCents = custoTotalMateriaisCents + custoMaoDeObraCents;
  const valorVendaTotalCents =
    Number.isFinite(input.valorVendaTotalCents) && input.valorVendaTotalCents > 0
      ? Math.round(input.valorVendaTotalCents)
      : 0;
  const lucroBrutoCents = valorVendaTotalCents - custoTotalServicoCents;
  const margemLucroPercentual =
    valorVendaTotalCents > 0 ? Math.round(((lucroBrutoCents / valorVendaTotalCents) * 100) * 10) / 10 : 0;
  const markupPercentual =
    custoTotalServicoCents > 0 ? Math.round(((lucroBrutoCents / custoTotalServicoCents) * 100) * 10) / 10 : 0;

  return {
    custoTotalMateriaisCents,
    custoMaoDeObraCents,
    custoTotalServicoCents,
    valorVendaTotalCents,
    lucroBrutoCents,
    margemLucroPercentual,
    markupPercentual,
  };
}

/**
 * Soma composição de custos de todos os itens de um orçamento.
 */
export function calculateOrderPricingSummary(
  itens: readonly OrderItem[],
  valorVendaTotalCents: number,
): ServicePricingResult {
  let custoTotalMateriaisCents = 0;
  let custoMaoDeObraCents = 0;
  for (const it of itens) {
    if (it.materiaisComposicao && it.materiaisComposicao.length > 0) {
      custoTotalMateriaisCents += it.materiaisComposicao.reduce(
        (s, m) => s + calculateMaterialSubtotalCents(m.quantidadeUtilizada, m.custoUnitarioCents),
        0,
      );
    } else if (it.custoCents > 0) {
      custoTotalMateriaisCents += Math.round(it.custoCents);
    }
    if (it.custoMaoDeObraCents && it.custoMaoDeObraCents > 0) {
      custoMaoDeObraCents += Math.round(it.custoMaoDeObraCents);
    }
  }
  const custoTotalServicoCents = custoTotalMateriaisCents + custoMaoDeObraCents;
  const lucroBrutoCents = valorVendaTotalCents - custoTotalServicoCents;
  const margemLucroPercentual =
    valorVendaTotalCents > 0 ? Math.round(((lucroBrutoCents / valorVendaTotalCents) * 100) * 10) / 10 : 0;
  const markupPercentual =
    custoTotalServicoCents > 0 ? Math.round(((lucroBrutoCents / custoTotalServicoCents) * 100) * 10) / 10 : 0;

  return {
    custoTotalMateriaisCents,
    custoMaoDeObraCents,
    custoTotalServicoCents,
    valorVendaTotalCents,
    lucroBrutoCents,
    margemLucroPercentual,
    markupPercentual,
  };
}

/**
 * Infere a categoria operacional (consumivel | insumo | ferramenta) a partir da classe legada.
 */
export function inferMaterialCategoryType(classe: string, explicit?: MaterialCategoryType): MaterialCategoryType {
  if (explicit) return explicit;
  const norm = classe.toLowerCase();
  if (norm.includes('ferramenta') || norm.includes('equipamento')) return 'ferramenta';
  if (norm.includes('consumível') || norm.includes('consumivel') || norm.includes('uso diário') || norm.includes('uso diario')) {
    return 'consumivel';
  }
  return 'insumo';
}
