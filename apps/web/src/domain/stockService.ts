import { appendAudit } from './audit.js';
import {
  effectiveMaterialMinStock,
  orderCode,
  resolveOrderItemMaterials,
} from './calc.js';
import { ADHESIVE_MATERIAL_CLASSES } from './constants.js';
import { addDaysIso, todayIso, uid } from './dates.js';
import { findDuplicateNf } from './duplicateCheck.js';
import { formatBrl, formatNum, round2 } from './money.js';
import { takeSeriesNumber } from './series.js';
import type {
  ErpDatabase,
  InvoiceAttachmentMeta,
  Material,
  MaterialDeficit,
  Order,
  OrderConsumption,
  OrderItem,
  Product,
  ServiceMaterialSpec,
  StockLot,
} from './types.js';

/** Identifica materiais da classe Adesivos/Películas/Vinil (excluindo equipamentos e insumos de uso diário). */
export function isAdhesiveMaterialClass(classe: string | undefined | null): boolean {
  const raw = (classe ?? '').trim();
  if (!raw) return false;
  if (ADHESIVE_MATERIAL_CLASSES.has(raw)) return true;
  const low = raw.toLowerCase();
  if (/(equipament|ferrament|uso\s*di[aá]rio|consum[ií]vel|fixa[cç][aã]o|ferrag|tinta|qu[ií]mic|substrato)/i.test(low)) {
    return false;
  }
  return /(adesiv|pel[ií]c|vinil|faixa|laminad)/i.test(low);
}

export interface MaterialRequirementPreview {
  materialId: string;
  materialNome: string;
  cor: string;
  corHex: string;
  unidade: string;
  qtdNecessaria: number;
  saldoAtual: number;
  saldoApos: number;
  deficitMeters: number;
  minStockMeters: number;
  belowMin5m: boolean;
  suficiente: boolean;
  hasAvulso: boolean;
  hasCatalog: boolean;
  custoUnitCents: number;
  valorBobinaCents: number;
  custoEstimadoCents: number;
}

export interface OrderMaterialPreview {
  items: MaterialRequirementPreview[];
  totalEstimatedCostCents: number;
  allSufficient: boolean;
  anyDeficit: boolean;
  hasRequirements: boolean;
}

/** Calcula custo unitário por m/m²/un a partir do valor pago na bobina e metragem total. */
export function computeCoilUnitCostCents(valorBobinaCents: number, metragemBobina: number): number {
  if (!Number.isFinite(valorBobinaCents) || !Number.isFinite(metragemBobina)) return 0;
  if (valorBobinaCents <= 0 || metragemBobina <= 0) return 0;
  return Math.round(valorBobinaCents / metragemBobina);
}

/** Retorna o custo unitário efetivo de um lote em centavos, com fallback para valor pago da bobina e material. */
export function computeLotUnitCostCents(
  lot: Pick<StockLot, 'qtdIni' | 'custoCents' | 'valorPagoCents'>,
  material?: Pick<Material, 'custoCents' | 'tamanhoBobina' | 'valorBobinaCents'>,
): number {
  if (lot.custoCents > 0) return Math.round(lot.custoCents);
  if (lot.valorPagoCents !== undefined && lot.valorPagoCents > 0 && lot.qtdIni > 0) {
    return Math.round(lot.valorPagoCents / lot.qtdIni);
  }
  if (material && material.custoCents > 0) return Math.round(material.custoCents);
  if (
    material?.valorBobinaCents !== undefined &&
    material.valorBobinaCents > 0 &&
    material.tamanhoBobina !== undefined &&
    material.tamanhoBobina > 0
  ) {
    return Math.round(material.valorBobinaCents / material.tamanhoBobina);
  }
  return 0;
}

/** Calcula o valor financeiro total em estoque (centavos) considerando todos os lotes ativos com saldo positivo. */
export function computeStockValueCents(db: Pick<ErpDatabase, 'lotes' | 'materiais'>): number {
  const materialById = new Map(db.materiais.map((m) => [m.id, m]));
  return db.lotes.reduce((acc, lot) => {
    if (lot.status !== 'ativo' || lot.qtd <= 0) return acc;
    const mat = materialById.get(lot.materialId);
    const unitCents = computeLotUnitCostCents(lot, mat);
    return acc + Math.round(lot.qtd * unitCents);
  }, 0);
}

/** Retorna o valor total pago pela bobina/lote em centavos. */
export function lotCoilPriceCents(
  lot: Pick<StockLot, 'qtdIni' | 'custoCents' | 'valorPagoCents'>,
  material?: Pick<Material, 'custoCents' | 'tamanhoBobina' | 'valorBobinaCents'>,
): number {
  if (lot.valorPagoCents !== undefined && lot.valorPagoCents > 0) {
    return Math.round(lot.valorPagoCents);
  }
  const unitCents = lot.custoCents > 0 ? lot.custoCents : material?.custoCents ?? 0;
  if (lot.qtdIni > 0 && unitCents > 0) {
    return Math.round(lot.qtdIni * unitCents);
  }
  if (material?.valorBobinaCents !== undefined && material.valorBobinaCents > 0) {
    return Math.round(material.valorBobinaCents);
  }
  return 0;
}

/** Lista a composição de materiais/cores configurada em um serviço pré-estabelecido. */
export function getProductMaterialsSpec(product: Product | undefined): ServiceMaterialSpec[] {
  if (!product) return [];
  if (product.composicao && product.composicao.length > 0) {
    return product.composicao.filter((c) => Boolean(c.materialId) && c.qtdPorUnidade > 0);
  }
  if (product.materialId && product.consumo > 0) {
    return [{ id: `legacy-${product.id}`, materialId: product.materialId, qtdPorUnidade: product.consumo }];
  }
  return [];
}

function getSortedActiveLots(db: ErpDatabase, materialId: string): StockLot[] {
  return db.lotes
    .filter((l) => l.materialId === materialId && l.status === 'ativo' && l.qtd > 0)
    .sort((a, b) => a.recebido - b.recebido || a.lote.localeCompare(b.lote));
}

/** Retorna saldo disponível considerando apenas lotes ativos com quantidade positiva. */
export function activeMaterialSaldo(db: ErpDatabase, materialId: string): number {
  return round2(getSortedActiveLots(db, materialId).reduce((acc, l) => acc + l.qtd, 0));
}

/** Estima custo FIFO e identifica valor da bobina ativa para uma quantidade de insumo/cor. */
export function fifoEstimateForMaterial(
  db: ErpDatabase,
  materialId: string,
  qtdNecessaria: number,
  mat?: Material,
): { costCents: number; unitCostCents: number; valorBobinaCents: number } {
  const lots = getSortedActiveLots(db, materialId);
  const firstLot = lots[0];
  const fallbackUnit = mat?.custoCents ?? 0;
  const fallbackCoil =
    mat?.valorBobinaCents !== undefined && mat.valorBobinaCents > 0
      ? Math.round(mat.valorBobinaCents)
      : mat?.tamanhoBobina && mat.tamanhoBobina > 0 && fallbackUnit > 0
        ? Math.round(mat.tamanhoBobina * fallbackUnit)
        : 0;

  let remaining = Math.max(0, qtdNecessaria);
  let costCents = 0;

  for (const lot of lots) {
    if (remaining <= 1e-6) break;
    const take = round2(Math.min(remaining, lot.qtd));
    if (take <= 0) continue;
    const unit = lot.custoCents > 0 ? lot.custoCents : fallbackUnit;
    costCents += Math.round(take * unit);
    remaining = round2(remaining - take);
  }

  if (remaining > 1e-6 && fallbackUnit > 0) {
    costCents += Math.round(remaining * fallbackUnit);
  }

  const unitCostCents = firstLot && firstLot.custoCents > 0 ? firstLot.custoCents : fallbackUnit;
  const valorBobinaCents = firstLot ? lotCoilPriceCents(firstLot, mat) : fallbackCoil;

  return { costCents, unitCostCents, valorBobinaCents };
}

export interface AggregatedMaterialReq {
  qtdTotal: number;
  hasCatalog: boolean;
  hasAvulso: boolean;
}

export function aggregateOrderRequirements(
  order: Order,
  db: Pick<ErpDatabase, 'materiais' | 'produtos' | 'deficits'>,
  opts: { itemFilter?: (item: OrderItem) => boolean; subtractPriorConsumptions?: boolean } = {},
): Map<string, AggregatedMaterialReq> {
  const reqMap = new Map<string, AggregatedMaterialReq>();
  const sourceItems = opts.itemFilter ? order.itens.filter(opts.itemFilter) : order.itens;

  for (const item of sourceItems) {
    const resolved = resolveOrderItemMaterials(item, db);
    for (const line of resolved) {
      if (line.qtdTotal <= 0) continue;
      const cur = reqMap.get(line.materialId) ?? { qtdTotal: 0, hasCatalog: false, hasAvulso: false };
      reqMap.set(line.materialId, {
        qtdTotal: round2(cur.qtdTotal + line.qtdTotal),
        hasCatalog: cur.hasCatalog || !line.isAvulso,
        hasAvulso: cur.hasAvulso || line.isAvulso,
      });
    }
  }

  const shouldSubtract = opts.itemFilter ? false : (opts.subtractPriorConsumptions ?? true);
  if (shouldSubtract) {
    const alreadyCovered = new Map<string, number>();
    for (const c of order.consumos) {
      if (c.qtd <= 0) continue;
      alreadyCovered.set(c.materialId, round2((alreadyCovered.get(c.materialId) ?? 0) + c.qtd));
    }
    for (const d of db.deficits) {
      if (d.orderId === order.id && d.status === 'aberto' && d.qtdAberta > 0) {
        // Evita dupla subtração se já contabilizado como OrderConsumption 'deficit_provisorio'
        const hasProvisionalRow = order.consumos.some(
          (c) => c.materialId === d.materialId && c.origem === 'deficit_provisorio',
        );
        if (!hasProvisionalRow) {
          alreadyCovered.set(d.materialId, round2((alreadyCovered.get(d.materialId) ?? 0) + d.qtdAberta));
        }
      }
    }
    for (const [matId, prevQtd] of alreadyCovered.entries()) {
      const cur = reqMap.get(matId);
      if (!cur) continue;
      const net = round2(cur.qtdTotal - prevQtd);
      if (net <= 1e-6) reqMap.delete(matId);
      else reqMap.set(matId, { ...cur, qtdTotal: net });
    }
  }

  return reqMap;
}

/** Calcula prévia de todas as cores/metragens requeridas por um pedido e compara com estoque atual e meta de 5 m. */
export function previewOrderMaterialRequirements(order: Order, db: ErpDatabase): OrderMaterialPreview {
  const reqMap = aggregateOrderRequirements(order, db, { subtractPriorConsumptions: true });
  const items: MaterialRequirementPreview[] = [];

  for (const [materialId, req] of reqMap.entries()) {
    const mat = db.materiais.find((m) => m.id === materialId);
    const saldoAtual = activeMaterialSaldo(db, materialId);
    const saldoApos = Math.max(0, round2(saldoAtual - req.qtdTotal));
    const deficitMeters = round2(Math.max(0, req.qtdTotal - saldoAtual));
    const minStockMeters = mat ? effectiveMaterialMinStock(mat) : 5;
    const belowMin5m = Boolean(mat && minStockMeters > 0 && saldoApos < minStockMeters);
    const suficiente = Boolean(mat && !mat.inativo && saldoAtual + 1e-6 >= req.qtdTotal);
    const fifo = fifoEstimateForMaterial(db, materialId, req.qtdTotal, mat);

    items.push({
      materialId,
      materialNome: mat?.nome ?? 'Material não encontrado',
      cor: mat?.cor?.trim() || mat?.nome || 'Cor não informada',
      corHex: mat?.corHex?.trim() || '#71717A',
      unidade: mat?.unidade ?? 'm',
      qtdNecessaria: req.qtdTotal,
      saldoAtual,
      saldoApos,
      deficitMeters,
      minStockMeters,
      belowMin5m,
      suficiente,
      hasAvulso: req.hasAvulso,
      hasCatalog: req.hasCatalog,
      custoUnitCents: fifo.unitCostCents,
      valorBobinaCents: fifo.valorBobinaCents,
      custoEstimadoCents: fifo.costCents,
    });
  }

  const totalEstimatedCostCents = items.reduce((sum, item) => sum + item.custoEstimadoCents, 0);
  const allSufficient = items.length > 0 && items.every((item) => item.suficiente);
  const anyDeficit = items.some((item) => item.deficitMeters > 0);

  return {
    items,
    totalEstimatedCostCents,
    allSufficient,
    anyDeficit,
    hasRequirements: items.length > 0,
  };
}

export interface DeductMaterialsOptions {
  allowDeficit?: boolean;
  allowSupplement?: boolean;
  itemFilter?: (item: OrderItem) => boolean;
}

/** Desconta cores em FIFO preservando StockLot >= 0 e registrando déficit reconciliável quando permitido. */
export function deductOrderMaterialsFromStock(
  db: ErpDatabase,
  orderId: string,
  user = 'Sistema',
  ts = Date.now(),
  opts: DeductMaterialsOptions = {},
): { ok: true; totalDeductedCostCents: number; consumedCount: number; deficitCount: number } | { ok: false; error: string } {
  const order = db.pedidos.find((x) => x.id === orderId);
  if (!order) return { ok: false, error: 'Pedido não encontrado.' };
  if (!['producao', 'qualidade', 'expedicao', 'concluido'].includes(order.fase)) {
    return { ok: false, error: 'Aprove o orçamento antes de descontar cores do estoque.' };
  }
  if (order.estoqueDescontadoEm && !opts.allowSupplement) {
    return { ok: false, error: 'As cores/insumos deste serviço já foram descontados do estoque.' };
  }

  const reqResolved = aggregateOrderRequirements(
    order,
    db,
    opts.itemFilter
      ? { itemFilter: opts.itemFilter, subtractPriorConsumptions: false }
      : { subtractPriorConsumptions: true },
  );

  if (reqResolved.size === 0) {
    if (opts.allowSupplement) {
      return { ok: true, totalDeductedCostCents: 0, consumedCount: 0, deficitCount: 0 };
    }
    return { ok: false, error: 'Nenhuma cor ou insumo configurado na composição dos serviços deste pedido.' };
  }

  interface LotDeductionPlan {
    lot: StockLot;
    mat: Material;
    take: number;
    saldoAntes: number;
    saldoDepois: number;
    costCents: number;
    coilPriceCents: number;
    origem: OrderConsumption['origem'];
  }

  interface DeficitPlan {
    mat: Material;
    missing: number;
    unitCostCents: number;
    origemTag: 'avulso_personalizado' | 'catalogo';
  }

  const plans: LotDeductionPlan[] = [];
  const deficitPlans: DeficitPlan[] = [];
  const failures: string[] = [];

  for (const [materialId, req] of reqResolved.entries()) {
    const mat = db.materiais.find((m) => m.id === materialId);
    if (!mat || mat.inativo) {
      failures.push(`Insumo "${materialId}" não cadastrado ou inativo no estoque`);
      continue;
    }

    const lots = getSortedActiveLots(db, materialId);
    let remaining = req.qtdTotal;
    let runningSaldo = activeMaterialSaldo(db, materialId);
    const initialSaldo = runningSaldo;
    const origemLine: OrderConsumption['origem'] = opts.allowSupplement
      ? 'suplemento'
      : req.hasAvulso && !req.hasCatalog
        ? 'avulso_personalizado'
        : 'catalogo';

    for (const lot of lots) {
      if (remaining <= 1e-6) break;
      const take = round2(Math.min(remaining, lot.qtd));
      if (take <= 0) continue;

      const saldoAntes = runningSaldo;
      runningSaldo = round2(Math.max(0, runningSaldo - take));
      const unitCost = lot.custoCents > 0 ? lot.custoCents : mat.custoCents;
      const costCents = Math.round(take * unitCost);
      const coilPriceCents = lotCoilPriceCents(lot, mat);

      plans.push({
        lot,
        mat,
        take,
        saldoAntes,
        saldoDepois: runningSaldo,
        costCents,
        coilPriceCents,
        origem: origemLine,
      });
      remaining = round2(remaining - take);
    }

    if (remaining > 1e-6) {
      if (!opts.allowDeficit) {
        const label = mat.cor?.trim() || mat.nome;
        failures.push(
          `${label}: precisa ${formatNum(req.qtdTotal, 2)} ${mat.unidade}, disponível ${formatNum(initialSaldo, 2)} ${mat.unidade}`,
        );
      } else {
        deficitPlans.push({
          mat,
          missing: remaining,
          unitCostCents: mat.custoCents,
          origemTag: req.hasAvulso ? 'avulso_personalizado' : 'catalogo',
        });
      }
    }
  }

  if (failures.length > 0) {
    return { ok: false, error: `Saldo insuficiente no estoque: ${failures.join(' · ')}` };
  }

  let totalDeductedCostCents = 0;
  let consumedCount = 0;
  let deficitCount = 0;
  const code = orderCode(order);

  for (const plan of plans) {
    const { lot, mat, take, saldoAntes, saldoDepois, costCents, coilPriceCents, origem } = plan;
    lot.qtd = round2(Math.max(0, lot.qtd - take));
    if (lot.qtd <= 0.0001) {
      lot.qtd = 0;
      lot.status = 'esgotado';
    }

    const corLabel = mat.cor?.trim() || mat.nome;
    const isAvulso = origem === 'avulso_personalizado';
    const tagPrefix = isAvulso ? '[Avulso / Personalizado] ' : '';

    order.consumos.push({
      id: uid(),
      ts,
      loteId: lot.id,
      lote: lot.lote,
      materialId: mat.id,
      materialNome: mat.nome,
      cor: corLabel,
      origem: origem ?? 'catalogo',
      qtd: take,
      unidade: mat.unidade,
      custoCents: costCents,
      valorBobinaCents: coilPriceCents,
      saldoRestante: saldoDepois,
      obs: `${tagPrefix}Desconto automático · ${code}`,
    });

    db.movEstoque.push({
      id: uid(),
      ts,
      tipo: 'consumo',
      origem: isAvulso ? 'avulso_personalizado' : 'catalogo',
      loteId: lot.id,
      lote: lot.lote,
      materialId: mat.id,
      qtd: -take,
      valorCents: costCents,
      saldoAntes,
      saldoDepois,
      ref: code,
      obs: `${tagPrefix}${corLabel} · -${formatNum(take, 2)} ${mat.unidade} · ${formatBrl(costCents)} (bobina ${formatBrl(coilPriceCents)})`,
      user,
    });

    totalDeductedCostCents += costCents;
    consumedCount += 1;
  }

  for (const defPlan of deficitPlans) {
    const { mat, missing, unitCostCents, origemTag } = defPlan;
    const corLabel = mat.cor?.trim() || mat.nome;
    const estCost = Math.round(missing * unitCostCents);
    const deficitRecord: MaterialDeficit = {
      id: uid(),
      ts,
      user,
      orderId: order.id,
      orderCode: code,
      materialId: mat.id,
      qtdOriginal: missing,
      qtdAberta: missing,
      qtdReconciliada: 0,
      custoEstimadoUnitCents: unitCostCents,
      status: 'aberto',
      reconciliacoes: [],
    };
    db.deficits.push(deficitRecord);

    order.consumos.push({
      id: uid(),
      ts,
      loteId: '',
      lote: 'DÉFICIT',
      materialId: mat.id,
      materialNome: mat.nome,
      cor: corLabel,
      origem: 'deficit_provisorio',
      qtd: missing,
      unidade: mat.unidade,
      custoCents: estCost,
      saldoRestante: 0,
      obs: `[Déficit ${origemTag === 'avulso_personalizado' ? 'Avulso / Personalizado' : 'Catálogo'}] Aguardando compra de ${formatNum(missing, 2)} ${mat.unidade}`,
    });

    totalDeductedCostCents += estCost;
    deficitCount += 1;
  }

  if (!order.estoqueDescontadoEm) {
    order.estoqueDescontadoEm = ts;
  }

  const summaryMsg =
    deficitCount > 0
      ? `${consumedCount} baixa(s) + ${deficitCount} déficit(s) registrado(s) para compra`
      : `${consumedCount} baixa(s) · ${formatBrl(totalDeductedCostCents)}`;

  order.historico.push({
    ts,
    fase: order.fase,
    acao: `Cores processadas no estoque · ${summaryMsg}`,
    user,
    tipo: deficitCount > 0 ? '' : 'ok',
  });
  appendAudit(db, 'CONSUMO_ESTOQUE', 'pedido', order.codigo, summaryMsg, user, ts, { refId: order.id });

  return { ok: true, totalDeductedCostCents, consumedCount, deficitCount };
}

/** Cancela ou reduz déficits em aberto de uma OS mantendo paridade com consumos provisórios. */
export function reduceOrCancelOrderDeficits(
  db: ErpDatabase,
  orderId: string,
  opts: { reason: string; reduceByMaterial?: Map<string, number> },
  user = 'Sistema',
  ts = Date.now(),
): void {
  const open = db.deficits.filter((d) => d.orderId === orderId && d.status === 'aberto');
  const order = db.pedidos.find((o) => o.id === orderId);
  let totalReduced = 0;

  for (const def of open) {
    if (opts.reduceByMaterial) {
      const dec = opts.reduceByMaterial.get(def.materialId) ?? 0;
      if (dec <= 1e-6) continue;
      const applied = round2(Math.min(def.qtdAberta, dec));
      def.qtdAberta = round2(Math.max(0, def.qtdAberta - applied));
      opts.reduceByMaterial.set(def.materialId, round2(dec - applied));
      totalReduced = round2(totalReduced + applied);
      if (def.qtdAberta <= 0.0001) {
        def.status = 'cancelado';
        def.canceladoEm = ts;
        def.motivoCancel = opts.reason;
      }
      if (order && applied > 0) {
        let remToCut = applied;
        const nextConsumos: OrderConsumption[] = [];
        for (const c of order.consumos) {
          if (c.materialId === def.materialId && c.origem === 'deficit_provisorio' && remToCut > 1e-6) {
            const cut = round2(Math.min(c.qtd, remToCut));
            const nextQtd = round2(Math.max(0, c.qtd - cut));
            remToCut = round2(remToCut - cut);
            if (nextQtd > 0.0001) {
              nextConsumos.push({
                ...c,
                qtd: nextQtd,
                custoCents: Math.round(nextQtd * def.custoEstimadoUnitCents),
              });
            }
          } else {
            nextConsumos.push(c);
          }
        }
        order.consumos = nextConsumos;
      }
    } else {
      def.qtdAberta = 0;
      def.status = 'cancelado';
      def.canceladoEm = ts;
      def.motivoCancel = opts.reason;
    }
  }
  if (open.length > 0 && !opts.reduceByMaterial) {
    if (order) {
      order.consumos = order.consumos.filter((c) => c.origem !== 'deficit_provisorio');
    }
    appendAudit(db, 'DEFICIT_CANCELADO', 'pedido', order?.codigo ?? orderId, opts.reason, user, ts, { refId: orderId });
  } else if (totalReduced > 0) {
    appendAudit(
      db,
      'DEFICIT_REDUZIDO',
      'pedido',
      order?.codigo ?? orderId,
      `${opts.reason} · -${formatNum(totalReduced, 2)}`,
      user,
      ts,
      { refId: orderId },
    );
  }
}

/** Reconcilia automaticamente déficits abertos em ordem FIFO ao dar entrada de nova bobina/lote. */
export function reconcileMaterialDeficitsFIFO(
  db: ErpDatabase,
  lot: StockLot,
  user = 'Sistema',
  ts = Date.now(),
): { reconciledMeters: number; reconciledOrders: number } {
  const mat = db.materiais.find((m) => m.id === lot.materialId);
  if (!mat || lot.qtd <= 0) return { reconciledMeters: 0, reconciledOrders: 0 };

  const openDeficits = db.deficits
    .filter((d) => d.materialId === lot.materialId && d.status === 'aberto' && d.qtdAberta > 0)
    .sort((a, b) => a.ts - b.ts);

  if (openDeficits.length === 0) return { reconciledMeters: 0, reconciledOrders: 0 };

  let reconciledMeters = 0;
  const affectedOrderIds = new Set<string>();
  let runningSaldo = activeMaterialSaldo(db, lot.materialId);
  const unitCost = lot.custoCents > 0 ? lot.custoCents : mat.custoCents;
  const corLabel = mat.cor?.trim() || mat.nome;

  for (const def of openDeficits) {
    if (lot.qtd <= 1e-6) break;
    const take = round2(Math.min(lot.qtd, def.qtdAberta));
    if (take <= 0) continue;

    const saldoAntes = runningSaldo;
    lot.qtd = round2(Math.max(0, lot.qtd - take));
    if (lot.qtd <= 0.0001) {
      lot.qtd = 0;
      lot.status = 'esgotado';
    }
    runningSaldo = round2(Math.max(0, runningSaldo - take));

    def.qtdAberta = round2(Math.max(0, def.qtdAberta - take));
    def.qtdReconciliada = round2(def.qtdReconciliada + take);
    def.reconciliacoes.push({
      lotId: lot.id,
      lotCode: lot.lote,
      qtd: take,
      unitCostCents: unitCost,
      ts,
    });
    if (def.qtdAberta <= 0.0001) {
      def.qtdAberta = 0;
      def.status = 'reconciliado';
      def.reconciliadoEm = ts;
    }

    const order = db.pedidos.find((p) => p.id === def.orderId);
    if (order) {
      const provIdx = order.consumos.findIndex(
        (c) => c.materialId === lot.materialId && c.origem === 'deficit_provisorio',
      );
      if (provIdx >= 0) {
        const prov = order.consumos[provIdx];
        if (prov) {
          const nextProvQtd = round2(Math.max(0, prov.qtd - take));
          if (nextProvQtd <= 0.0001) {
            order.consumos.splice(provIdx, 1);
          } else {
            prov.qtd = nextProvQtd;
            prov.custoCents = Math.round(nextProvQtd * def.custoEstimadoUnitCents);
            prov.obs = `Déficit parcial (${formatNum(def.qtdAberta, 2)} ${mat.unidade} pendente)`;
          }
        }
      }
      order.consumos.push({
        id: uid(),
        ts,
        loteId: lot.id,
        lote: lot.lote,
        materialId: lot.materialId,
        materialNome: mat.nome,
        cor: corLabel,
        origem: 'catalogo',
        qtd: take,
        unidade: mat.unidade,
        custoCents: Math.round(take * unitCost),
        valorBobinaCents: lotCoilPriceCents(lot, mat),
        saldoRestante: lot.qtd,
        obs: `Reconciliação FIFO de déficit (${lot.lote}) · ${def.orderCode}`,
      });
    }

    db.movEstoque.push({
      id: uid(),
      ts,
      tipo: 'reconciliacao_deficit',
      origem: 'reconciliacao',
      loteId: lot.id,
      lote: lot.lote,
      materialId: lot.materialId,
      qtd: -take,
      valorCents: Math.round(take * unitCost),
      saldoAntes,
      saldoDepois: runningSaldo,
      ref: def.orderCode,
      obs: `Reconciliação FIFO de déficit (${corLabel} · ${def.orderCode})`,
      user,
    });

    reconciledMeters = round2(reconciledMeters + take);
    affectedOrderIds.add(def.orderId);
  }

  if (reconciledMeters > 0) {
    appendAudit(
      db,
      'RECONCILIACAO_DEFICIT',
      'lote',
      lot.lote,
      `${corLabel} · ${formatNum(reconciledMeters, 2)} ${mat.unidade} liquidados em ${affectedOrderIds.size} pedido(s)`,
      user,
      ts,
      { materialId: lot.materialId, lotId: lot.id },
    );
  }

  return { reconciledMeters, reconciledOrders: affectedOrderIds.size };
}

export interface RegisterCoilLotInput {
  materialId: string;
  qtdIni: number;
  largura: number;
  custoCents: number;
  valorPagoCents?: number;
  loteFab?: string;
  nf?: string;
  chaveNfe?: string;
  anexoNf?: InvoiceAttachmentMeta;
  compraId?: string;
  validade?: string;
  fornecedorId?: string;
  updateMaterialCost?: boolean;
  refObs?: string;
  allowDuplicateNfAuthorized?: boolean;
  duplicateAuthorizedBy?: string;
}

/** Registra entrada única de bobina/lote e reconcilia déficits pendentes em FIFO. */
export function registerCoilLotInDb(
  db: ErpDatabase,
  input: RegisterCoilLotInput,
  user = 'Sistema',
  ts = Date.now(),
): { ok: true; lot: StockLot; reconciledMeters: number } | { ok: false; error: string } {
  const mat = db.materiais.find((m) => m.id === input.materialId);
  if (!mat) return { ok: false, error: 'Material/cor não encontrado.' };
  if (mat.inativo) return { ok: false, error: 'Material/cor inativado não aceita novas entradas de lote.' };
  const qtdIni = round2(input.qtdIni);
  if (qtdIni <= 0) return { ok: false, error: 'Informe uma metragem/quantidade maior que zero.' };

  const nfClean = (input.nf ?? '').trim();
  const chaveClean = (input.chaveNfe ?? '').trim();
  const dup = findDuplicateNf(db, nfClean, {
    scope: 'entrada',
    materialId: mat.id,
    ...(chaveClean ? { chaveNfe: chaveClean } : {}),
    ...(input.fornecedorId ? { fornecedorId: input.fornecedorId } : {}),
    ...(input.compraId ? { ignoreCompraId: input.compraId, excludePurchaseId: input.compraId } : {}),
  });
  if (dup && !input.allowDuplicateNfAuthorized) {
    return {
      ok: false,
      error: `Nota fiscal duplicada: ${dup.detalhe}. Prosseguir exige autorização com senha administrativa.`,
    };
  }

  const valorPagoCents =
    input.valorPagoCents !== undefined && input.valorPagoCents > 0
      ? Math.round(input.valorPagoCents)
      : Math.round(qtdIni * Math.max(0, input.custoCents));
  const unitCents =
    input.custoCents > 0 ? Math.round(input.custoCents) : computeCoilUnitCostCents(valorPagoCents, qtdIni);

  const saldoAntes = activeMaterialSaldo(db, mat.id);
  const lot: StockLot = {
    id: uid(),
    lote: '',
    loteFab: (input.loteFab ?? '').trim(),
    materialId: mat.id,
    qtdIni,
    qtd: qtdIni,
    largura: input.largura > 0 ? input.largura : mat.largura,
    custoCents: unitCents,
    valorPagoCents,
    validade: input.validade || addDaysIso(todayIso(), 730),
    fornecedorId: input.fornecedorId || mat.fornecedorId,
    nf: nfClean,
    ...(chaveClean ? { chaveNfe: chaveClean } : {}),
    ...(input.anexoNf ? { anexoNf: input.anexoNf } : {}),
    ...(input.compraId?.trim() ? { compraId: input.compraId.trim() } : {}),
    recebido: ts,
    status: 'ativo',
  };
  takeSeriesNumber(db, 'lote', lot, user, ts);
  db.lotes.push(lot);
  if (dup && input.allowDuplicateNfAuthorized) {
    appendAudit(
      db,
      'DUPLICIDADE_AUTORIZADA',
      'lote',
      lot.lote,
      `NF duplicada (${nfClean || chaveClean}) autorizada por ${input.duplicateAuthorizedBy ?? user} · ${dup.detalhe}`,
      input.duplicateAuthorizedBy ?? user,
      ts,
      { refId: lot.id, anteriorRef: dup.refCodigo },
    );
  }

  if (input.updateMaterialCost ?? true) {
    if (unitCents > 0) mat.custoCents = unitCents;
    if (valorPagoCents > 0) {
      mat.valorBobinaCents = valorPagoCents;
      mat.tamanhoBobina = qtdIni;
    }
  }

  const saldoDepois = round2(saldoAntes + qtdIni);
  const corLabel = mat.cor?.trim() || mat.nome;
  db.movEstoque.push({
    id: uid(),
    ts,
    tipo: 'entrada',
    origem: 'entrada',
    loteId: lot.id,
    lote: lot.lote,
    materialId: mat.id,
    qtd: qtdIni,
    valorCents: valorPagoCents,
    saldoAntes,
    saldoDepois,
    ref: nfClean || lot.lote,
    obs: input.refObs?.trim() || `Entrada material · ${corLabel} · ${formatNum(qtdIni, 2)} ${mat.unidade} · Pago ${formatBrl(valorPagoCents)}`,
    user,
  });

  appendAudit(
    db,
    'ENTRADA_MATERIAL',
    'lote',
    lot.lote,
    `${corLabel} · +${formatNum(qtdIni, 2)} ${mat.unidade} · Total ${formatBrl(valorPagoCents)}${nfClean ? ` · NF ${nfClean}` : ''}`,
    user,
    ts,
    { materialId: mat.id, ...(input.chaveNfe?.trim() ? { chaveNfe: input.chaveNfe.trim() } : {}) },
  );

  const rec = reconcileMaterialDeficitsFIFO(db, lot, user, ts);
  return { ok: true, lot, reconciledMeters: rec.reconciledMeters };
}
