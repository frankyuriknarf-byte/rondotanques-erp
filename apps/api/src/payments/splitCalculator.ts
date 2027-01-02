import type {
  CommercialSplitRuleInput,
  ComputedCommercialSplit,
  ComputedTaxSplit,
  TaxSplitIbsCbsInput,
} from './types.js';

export function assertIntegerCents(value: number, fieldName: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`Valor monetário "${fieldName}" deve ser inteiro em centavos (recebido: ${String(value)}).`);
  }
}

/**
 * Valida e calcula Split Comercial (percentual ou valor fixo).
 * Garante que a soma das divisões nunca ultrapasse 100% do valor total e
 * aloca explicitamente taxas e responsabilidade de estorno.
 */
export function computeCommercialSplit(
  grossCents: number,
  feeCents: number,
  rules: readonly CommercialSplitRuleInput[],
): {
  splits: readonly ComputedCommercialSplit[];
  totalPartnersCents: number;
  printshopGrossCents: number;
} {
  assertIntegerCents(grossCents, 'grossCents');
  assertIntegerCents(feeCents, 'feeCents');
  if (grossCents <= 0) {
    throw new Error('Valor bruto para split deve ser maior que zero.');
  }
  if (feeCents < 0 || feeCents > grossCents) {
    throw new Error('Taxa inválida para cálculo de split.');
  }

  let totalPartnerGross = 0;
  let totalPctBps = 0;
  const computed: ComputedCommercialSplit[] = [];

  for (const rule of rules) {
    let valorCents = 0;
    if (rule.modoCalculo === 'percentual') {
      const bps = rule.percentualBps ?? -1;
      if (!Number.isInteger(bps) || bps <= 0 || bps > 10_000) {
        throw new Error(`Percentual de split inválido para ${rule.destinatarioNome}.`);
      }
      totalPctBps += bps;
      valorCents = Math.round((grossCents * bps) / 10_000);
    } else {
      const fixed = rule.valorFixoCents ?? -1;
      assertIntegerCents(fixed, 'valorFixoCents');
      if (fixed <= 0) {
        throw new Error(`Valor fixo de split inválido para ${rule.destinatarioNome}.`);
      }
      valorCents = fixed;
    }

    totalPartnerGross += valorCents;
    let taxaAlocadaCents = 0;
    if (rule.responsavelTaxas === 'proporcional') {
      taxaAlocadaCents = Math.round((feeCents * valorCents) / grossCents);
    }

    computed.push({
      destinatarioId: rule.destinatarioId,
      destinatarioNome: rule.destinatarioNome,
      valorCents,
      taxaAlocadaCents,
      liquidoDestinatarioCents: Math.max(0, valorCents - taxaAlocadaCents),
      responsavelTaxas: rule.responsavelTaxas,
      responsavelEstorno: rule.responsavelEstorno,
    });
  }

  // Rateia feeCents entre parceiros 'parceiro' para nunca cobrar MDR duplicado quando há >= 2
  const partnerFeeIndices = computed
    .map((s, idx) => (s.responsavelTaxas === 'parceiro' ? idx : -1))
    .filter((idx) => idx >= 0);
  if (partnerFeeIndices.length > 0) {
    const partnerPoolGross = partnerFeeIndices.reduce((sum, idx) => sum + (computed[idx]?.valorCents ?? 0), 0);
    let allocatedSoFar = 0;
    for (let i = 0; i < partnerFeeIndices.length; i += 1) {
      const idx = partnerFeeIndices[i];
      if (idx === undefined) continue;
      const item = computed[idx];
      if (!item) continue;
      const share =
        i === partnerFeeIndices.length - 1
          ? feeCents - allocatedSoFar
          : partnerPoolGross > 0
            ? Math.round((feeCents * item.valorCents) / partnerPoolGross)
            : 0;
      const capped = Math.min(item.valorCents, Math.max(0, share));
      allocatedSoFar += capped;
      computed[idx] = {
        ...item,
        taxaAlocadaCents: capped,
        liquidoDestinatarioCents: Math.max(0, item.valorCents - capped),
      };
    }
  }

  if (totalPctBps > 10_000 || totalPartnerGross > grossCents) {
    throw new Error('A soma das divisões de Split Comercial não pode ultrapassar 100% do valor total.');
  }

  return {
    splits: computed,
    totalPartnersCents: totalPartnerGross,
    printshopGrossCents: grossCents - totalPartnerGross,
  };
}

/**
 * Calcula Split Tributário (Reforma Tributária IBS e CBS) vinculado à chave NF-e (44 dígitos),
 * segregando valor bruto, IBS, CBS, tributos retidos e valor líquido da gráfica em centavos.
 */
export function computeTaxSplitIbsCbs(
  grossCents: number,
  tax: TaxSplitIbsCbsInput,
): ComputedTaxSplit {
  assertIntegerCents(grossCents, 'grossCents');
  if (grossCents <= 0) {
    throw new Error('Valor bruto para split tributário deve ser maior que zero.');
  }
  const cleanKey = tax.chaveNfe.replace(/\D/g, '');
  if (cleanKey.length !== 44) {
    throw new Error('Split Tributário (IBS/CBS) exige chave da Nota Fiscal com exatamente 44 dígitos.');
  }
  if (
    !Number.isInteger(tax.aliquotaIbsBps) ||
    !Number.isInteger(tax.aliquotaCbsBps) ||
    tax.aliquotaIbsBps < 0 ||
    tax.aliquotaCbsBps < 0 ||
    tax.aliquotaIbsBps + tax.aliquotaCbsBps > 10_000
  ) {
    throw new Error('Alíquotas de IBS/CBS inválidas.');
  }

  const ibsCents = Math.round((grossCents * tax.aliquotaIbsBps) / 10_000);
  const cbsCents = Math.round((grossCents * tax.aliquotaCbsBps) / 10_000);
  const tributosRetidosCents = ibsCents + cbsCents;
  const valorLiquidoGraficaCents = grossCents - tributosRetidosCents;

  return {
    chaveNfe: cleanKey,
    valorBrutoCents: grossCents,
    ibsCents,
    cbsCents,
    tributosRetidosCents,
    valorLiquidoGraficaCents,
  };
}
