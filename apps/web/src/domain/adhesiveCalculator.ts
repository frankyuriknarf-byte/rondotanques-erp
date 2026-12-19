import { round2 } from './money.js';
import type { ErpDatabase, ServiceMaterialSpec } from './types.js';

export type MeasureMode = 'dimensoes' | 'linear';

export interface AdhesiveCalcLineInput {
  id: string;
  materialId: string;
  modoMedida: MeasureMode;
  larguraM: number;
  comprimentoM: number;
  metrosLineares: number;
  qtdPecas: number;
}

export interface AdhesiveCalcLineResult extends AdhesiveCalcLineInput {
  materialNome: string;
  cor: string;
  corHex: string;
  unidade: string;
  custoUnitCents: number;
  metrosConsumidos: number;
  custoLinhaCents: number;
}

export interface AdhesiveCalcSummary {
  linhas: AdhesiveCalcLineResult[];
  metrosTotais: number;
  custoTotalMateriaisCents: number;
  precoVendaCents: number;
  lucroCents: number;
  margemPct: number;
  specs: ServiceMaterialSpec[];
}

/**
 * Calcula metragem e custo real de cada cor/material utilizado em um serviço,
 * somando o denominador total de custo de insumos e a margem líquida sobre o preço de venda.
 */
export function calcAdhesiveComposition(
  lines: readonly AdhesiveCalcLineInput[],
  db: ErpDatabase,
  precoVendaCents: number,
): AdhesiveCalcSummary {
  const safeSaleCents = Math.max(0, Math.round(precoVendaCents));
  const resolved: AdhesiveCalcLineResult[] = [];

  for (const line of lines) {
    const mat = db.materiais.find((m) => m.id === line.materialId);
    const qtdPecas = Math.max(1, Number.isFinite(line.qtdPecas) ? line.qtdPecas : 1);
    const larguraBobina = mat && mat.largura > 0 ? mat.largura : 1.22;

    let metrosConsumidos = 0;
    if (line.modoMedida === 'dimensoes') {
      const larg = Math.max(0, Number.isFinite(line.larguraM) ? line.larguraM : 0);
      const comp = Math.max(0, Number.isFinite(line.comprimentoM) ? line.comprimentoM : 0);
      if (mat?.unidade === 'm²') {
        metrosConsumidos = round2(larg * comp * qtdPecas);
      } else {
        // Consumo em metros lineares da bobina: se a largura usada exceder a bobina, calcula faixas proporcionais
        const faixas = larg > 0 ? Math.max(1, Math.ceil((larg - 0.0001) / larguraBobina)) : 1;
        metrosConsumidos = round2(comp * faixas * qtdPecas);
      }
    } else {
      const linear = Math.max(0, Number.isFinite(line.metrosLineares) ? line.metrosLineares : 0);
      metrosConsumidos = round2(linear * qtdPecas);
    }

    const custoUnitCents = mat ? Math.max(0, Math.round(mat.custoCents)) : 0;
    const custoLinhaCents = Math.round(metrosConsumidos * custoUnitCents);

    resolved.push({
      ...line,
      materialNome: mat?.nome ?? 'Material não selecionado',
      cor: mat?.cor ?? mat?.nome ?? '—',
      corHex: mat?.corHex ?? '#71717A',
      unidade: mat?.unidade ?? 'm',
      custoUnitCents,
      metrosConsumidos,
      custoLinhaCents,
    });
  }

  const metrosTotais = round2(resolved.reduce((acc, item) => acc + item.metrosConsumidos, 0));
  const custoTotalMateriaisCents = resolved.reduce((acc, item) => acc + item.custoLinhaCents, 0);
  const lucroCents = safeSaleCents - custoTotalMateriaisCents;
  const margemPct =
    safeSaleCents > 0 ? round2((lucroCents / safeSaleCents) * 100) : 0;

  const specs: ServiceMaterialSpec[] = resolved
    .filter((item) => Boolean(item.materialId) && item.metrosConsumidos > 0)
    .map((item) => ({
      id: item.id,
      materialId: item.materialId,
      qtdPorUnidade: item.metrosConsumidos,
      ...(item.modoMedida === 'dimensoes' && item.larguraM > 0 && item.comprimentoM > 0
        ? { obs: `${item.larguraM}m × ${item.comprimentoM}m (${item.qtdPecas}x)` }
        : {}),
    }));

  return {
    linhas: resolved,
    metrosTotais,
    custoTotalMateriaisCents,
    precoVendaCents: safeSaleCents,
    lucroCents,
    margemPct,
    specs,
  };
}
