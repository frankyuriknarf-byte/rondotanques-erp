import { calcOrderTotals } from './calc.js';
import { addDaysIso, formatDateBr, isoOfTs, todayIso } from './dates.js';
import { isAdhesiveMaterialClass } from './stockService.js';
import type { ErpDatabase, Order } from './types.js';

export type OverviewPeriod = 'today' | '7d' | '15d' | '30d' | '365d' | 'custom';

export interface CustomDateRange {
  fromIso: string;
  toIso: string;
}

export interface ChartBucket {
  key: string;
  dateLabel: string;
  fullRangeLabel: string;
  count: number;
  revenueCents: number;
  adhesiveCostCents: number;
  orderCodes: string[];
  isHighlight: boolean;
}

export interface ChartCategorySummary {
  label: string;
  count: number;
  revenueCents: number;
  sharePct: number;
  highlight: boolean;
}

export interface PeriodAccountingSummary {
  fromIso: string;
  toIso: string;
  ordersCount: number;
  receitaGeradaCents: number;
  receitaAprovadaCents: number;
  receitaRecebidaCents: number;
  consumoAdesivosCents: number;
  custoAplicadoAdesivosCents: number;
  comprasAdesivosCents: number;
  gastoAdesivosCents: number;
  excluidosNaoAdesivosCents: number;
  resultadoAdesivosCents: number;
}

export interface OverviewTimeline {
  periodLabel: string;
  totalOrders: number;
  totalRevenueCents: number;
  openQuotesCount: number;
  openQuotesCents: number;
  peakIndex: number;
  buckets: ChartBucket[];
  categories: ChartCategorySummary[];
  accounting: PeriodAccountingSummary;
}

function orderRevenueCents(order: Order, db: ErpDatabase): number {
  return order.totalCents ?? calcOrderTotals(order, db).totalCents;
}

function orderEffectiveIso(order: Order): string {
  return isoOfTs(order.aprovadoEm ?? order.criado);
}

function isApprovedRevenueOrder(order: Order): boolean {
  return order.fase !== 'orcamento' && order.fase !== 'cancelado' && order.fase !== 'perdido';
}

function normalizeDateRange(period: OverviewPeriod, custom?: CustomDateRange): { fromIso: string; toIso: string } {
  const today = todayIso();
  if (period === 'custom' && (custom?.fromIso || custom?.toIso)) {
    const resolvedTo = custom.toIso || today;
    const resolvedFrom = custom.fromIso || addDaysIso(resolvedTo, -14);
    return resolvedFrom <= resolvedTo
      ? { fromIso: resolvedFrom, toIso: resolvedTo }
      : { fromIso: resolvedTo, toIso: resolvedFrom };
  }
  if (period === 'today') return { fromIso: today, toIso: today };
  if (period === '7d') return { fromIso: addDaysIso(today, -6), toIso: today };
  if (period === '15d') return { fromIso: addDaysIso(today, -14), toIso: today };
  if (period === '30d') return { fromIso: addDaysIso(today, -29), toIso: today };
  return { fromIso: addDaysIso(today, -364), toIso: today };
}

function daysBetweenIso(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso}T12:00:00`).getTime();
  const b = new Date(`${toIso}T12:00:00`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 7;
  return Math.max(1, Math.round((b - a) / 86_400_000) + 1);
}

/** Calcula contabilidade do período considerando apenas pedidos aprovados e separando consumo aplicado vs compras de adesivos. */
export function computePeriodAccounting(db: ErpDatabase, rawRange: CustomDateRange): PeriodAccountingSummary {
  const fromIso = rawRange.fromIso <= rawRange.toIso ? rawRange.fromIso : rawRange.toIso;
  const toIso = rawRange.fromIso <= rawRange.toIso ? rawRange.toIso : rawRange.fromIso;

  const approvedOrders = db.pedidos.filter(isApprovedRevenueOrder);
  const periodOrders = approvedOrders.filter((p) => {
    const d = orderEffectiveIso(p);
    return d >= fromIso && d <= toIso;
  });
  const receitaAprovadaCents = periodOrders.reduce((acc, p) => acc + orderRevenueCents(p, db), 0);

  const receitaRecebidaCents = db.financeiro
    .filter((f) => {
      if (f.cancelado || f.tipo !== 'receber' || !f.pago) return false;
      const d = f.pagoEm ?? f.vencimento;
      return d >= fromIso && d <= toIso;
    })
    .reduce((acc, f) => acc + f.valorCents, 0);

  const matMap = new Map(db.materiais.map((m) => [m.id, m]));

  // Custo direto de adesivos aplicados em ordens aprovadas no período
  let consumoAdesivosCents = 0;
  for (const p of approvedOrders) {
    for (const cn of p.consumos) {
      const cnDay = isoOfTs(cn.ts);
      if (cnDay < fromIso || cnDay > toIso) continue;
      const mat = matMap.get(cn.materialId);
      if (isAdhesiveMaterialClass(mat?.classe)) {
        consumoAdesivosCents += cn.custoCents;
      }
    }
  }

  // Entradas/compras de estoque no período separadas por classe Adesivos vs Equipamentos/Uso diário
  let comprasAdesivosCents = 0;
  let excluidosNaoAdesivosCents = 0;
  for (const mov of db.movEstoque) {
    if (mov.tipo !== 'entrada') continue;
    const movDay = isoOfTs(mov.ts);
    if (movDay < fromIso || movDay > toIso) continue;
    const mat = matMap.get(mov.materialId);
    const valCents =
      mov.valorCents && mov.valorCents > 0
        ? mov.valorCents
        : Math.round(Math.abs(mov.qtd) * (mat?.custoCents ?? 0));
    if (mat && isAdhesiveMaterialClass(mat.classe)) {
      comprasAdesivosCents += valCents;
    } else {
      excluidosNaoAdesivosCents += valCents;
    }
  }

  for (const ativo of db.ativos) {
    if (ativo.aquisicao && ativo.aquisicao >= fromIso && ativo.aquisicao <= toIso) {
      excluidosNaoAdesivosCents += ativo.valorCents;
    }
  }

  // Não mistura compra de bobina fechada como gasto do dia se houver apenas estoque parado; prioriza consumo real aplicado no período.
  const gastoAdesivosCents = consumoAdesivosCents;

  return {
    fromIso,
    toIso,
    ordersCount: periodOrders.length,
    receitaGeradaCents: receitaAprovadaCents,
    receitaAprovadaCents,
    receitaRecebidaCents,
    consumoAdesivosCents,
    custoAplicadoAdesivosCents: consumoAdesivosCents,
    comprasAdesivosCents,
    gastoAdesivosCents,
    excluidosNaoAdesivosCents,
    resultadoAdesivosCents: receitaAprovadaCents - consumoAdesivosCents,
  };
}

function adhesiveAppliedCostInRange(db: ErpDatabase, fromIso: string, toIso: string): number {
  return computePeriodAccounting(db, { fromIso, toIso }).consumoAdesivosCents;
}

export function buildOverviewTimeline(
  db: ErpDatabase,
  period: OverviewPeriod,
  customRange?: CustomDateRange,
): OverviewTimeline {
  const approvedOrders = db.pedidos.filter(isApprovedRevenueOrder);
  const openQuotes = db.pedidos.filter((p) => p.fase === 'orcamento');
  const openQuotesCount = openQuotes.length;
  const openQuotesCents = openQuotes.reduce((acc, p) => acc + orderRevenueCents(p, db), 0);

  const today = todayIso();
  const { fromIso, toIso } = normalizeDateRange(period, customRange);

  let buckets: ChartBucket[] = [];
  let periodLabel = '';

  if (period === 'today') {
    const activeOrTodayConcluded = approvedOrders.filter(
      (p) =>
        p.fase === 'producao' ||
        p.fase === 'qualidade' ||
        p.fase === 'expedicao' ||
        (p.fase === 'concluido' && (p.concluidoEm ? isoOfTs(p.concluidoEm) === today : orderEffectiveIso(p) === today)),
    );
    const phases: ReadonlyArray<{ key: string; label: string; full: string; test: (p: Order) => boolean }> = [
      { key: 'prod', label: 'Execução', full: `Em execução · ${formatDateBr(today)}`, test: (p) => p.fase === 'producao' },
      { key: 'qual', label: 'Qualidade', full: `Em inspeção · ${formatDateBr(today)}`, test: (p) => p.fase === 'qualidade' },
      { key: 'exp', label: 'Entrega', full: `Entrega agendada · ${formatDateBr(today)}`, test: (p) => p.fase === 'expedicao' },
      { key: 'conc', label: 'Concluídos', full: `Concluídos hoje · ${formatDateBr(today)}`, test: (p) => p.fase === 'concluido' },
    ];
    buckets = phases.map((ph) => {
      const list = activeOrTodayConcluded.filter(ph.test);
      return {
        key: ph.key,
        dateLabel: ph.label,
        fullRangeLabel: ph.full,
        count: list.length,
        revenueCents: list.reduce((a, p) => a + orderRevenueCents(p, db), 0),
        adhesiveCostCents: 0,
        orderCodes: list.map((p) => p.ov || p.codigo),
        isHighlight: false,
      };
    });
    periodLabel = `Fluxo ativo de hoje (${formatDateBr(today)})`;
  } else if (period === '7d' || period === '15d') {
    const len = period === '7d' ? 7 : 15;
    periodLabel = `Últimos ${len} dias (${formatDateBr(fromIso).slice(0, 5)} a ${formatDateBr(toIso)})`;
    buckets = Array.from({ length: len }).map((_, i) => {
      const dayIso = addDaysIso(fromIso, i);
      const list = approvedOrders.filter((p) => orderEffectiveIso(p) === dayIso);
      return {
        key: dayIso,
        dateLabel: formatDateBr(dayIso).slice(0, 5),
        fullRangeLabel: formatDateBr(dayIso),
        count: list.length,
        revenueCents: list.reduce((a, p) => a + orderRevenueCents(p, db), 0),
        adhesiveCostCents: adhesiveAppliedCostInRange(db, dayIso, dayIso),
        orderCodes: list.map((p) => p.ov || p.codigo),
        isHighlight: false,
      };
    });
  } else if (period === '30d') {
    periodLabel = `Últimos 30 dias (${formatDateBr(fromIso).slice(0, 5)} a ${formatDateBr(toIso)})`;
    buckets = Array.from({ length: 30 }).map((_, i) => {
      const dayIso = addDaysIso(fromIso, i);
      const list = approvedOrders.filter((p) => orderEffectiveIso(p) === dayIso);
      return {
        key: dayIso,
        dateLabel: formatDateBr(dayIso).slice(0, 5),
        fullRangeLabel: formatDateBr(dayIso),
        count: list.length,
        revenueCents: list.reduce((a, p) => a + orderRevenueCents(p, db), 0),
        adhesiveCostCents: adhesiveAppliedCostInRange(db, dayIso, dayIso),
        orderCodes: list.map((p) => p.ov || p.codigo),
        isHighlight: false,
      };
    });
  } else if (period === '365d') {
    periodLabel = `Último ano (${formatDateBr(fromIso)} a ${formatDateBr(toIso)})`;
    const baseDate = new Date(`${toIso}T12:00:00`);
    const monthNames = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    buckets = Array.from({ length: 12 }).map((_, i) => {
      const offset = 11 - i;
      const d = new Date(baseDate.getFullYear(), baseDate.getMonth() - offset, 1, 12, 0, 0);
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const mStart = `${ym}-01`;
      const mEndDate = new Date(d.getFullYear(), d.getMonth() + 1, 0, 12, 0, 0);
      const mEnd = `${ym}-${String(mEndDate.getDate()).padStart(2, '0')}`;
      const list = approvedOrders.filter((p) => orderEffectiveIso(p).startsWith(ym));
      return {
        key: ym,
        dateLabel: `${monthNames[d.getMonth()] ?? ''}/${String(d.getFullYear()).slice(2)}`,
        fullRangeLabel: `${monthNames[d.getMonth()] ?? ''} de ${d.getFullYear()}`,
        count: list.length,
        revenueCents: list.reduce((a, p) => a + orderRevenueCents(p, db), 0),
        adhesiveCostCents: adhesiveAppliedCostInRange(db, mStart, mEnd),
        orderCodes: list.map((p) => p.ov || p.codigo),
        isHighlight: false,
      };
    });
  } else {
    const totalDays = daysBetweenIso(fromIso, toIso);
    const numBuckets =
      totalDays <= 31
        ? totalDays
        : Math.min(12, Math.max(4, Math.ceil(totalDays / Math.ceil(totalDays / 10))));
    const step = Math.max(1, Math.ceil(totalDays / numBuckets));
    periodLabel = `Período personalizado (${formatDateBr(fromIso)} a ${formatDateBr(toIso)})`;
    for (let cursor = 0; cursor < totalDays; cursor += step) {
      const bFrom = addDaysIso(fromIso, cursor);
      const endOffset = Math.min(totalDays - 1, cursor + step - 1);
      const bTo = addDaysIso(fromIso, endOffset);
      const list = approvedOrders.filter((p) => {
        const d = orderEffectiveIso(p);
        return d >= bFrom && d <= bTo;
      });
      buckets.push({
        key: `${bFrom}_${bTo}`,
        dateLabel: formatDateBr(bFrom).slice(0, 5),
        fullRangeLabel:
          bFrom === bTo
            ? formatDateBr(bFrom)
            : `${formatDateBr(bFrom).slice(0, 5)} – ${formatDateBr(bTo).slice(0, 5)}`,
        count: list.length,
        revenueCents: list.reduce((a, p) => a + orderRevenueCents(p, db), 0),
        adhesiveCostCents: adhesiveAppliedCostInRange(db, bFrom, bTo),
        orderCodes: list.map((p) => p.ov || p.codigo),
        isHighlight: false,
      });
    }
  }

  let peakIndex = 0;
  let peakRevenue = -1;
  buckets.forEach((b, i) => {
    if (b.revenueCents > peakRevenue) {
      peakRevenue = b.revenueCents;
      peakIndex = i;
    }
  });
  buckets = buckets.map((b, i) => ({ ...b, isHighlight: i === peakIndex && b.revenueCents > 0 }));

  const totalOrders = buckets.reduce((a, b) => a + b.count, 0);
  const totalRevenueCents = buckets.reduce((a, b) => a + b.revenueCents, 0);
  const accounting = computePeriodAccounting(db, { fromIso, toIso });

  const inPeriodOrders =
    period === 'today'
      ? approvedOrders.filter(
          (p) =>
            p.fase === 'producao' ||
            p.fase === 'qualidade' ||
            p.fase === 'expedicao' ||
            (p.fase === 'concluido' && (p.concluidoEm ? isoOfTs(p.concluidoEm) === today : orderEffectiveIso(p) === today)),
        )
      : approvedOrders.filter((p) => {
          const d = orderEffectiveIso(p);
          return d >= fromIso && d <= toIso;
        });

  const prodMap = new Map(db.produtos.map((pr) => [pr.id, pr]));
  const catAcc = new Map<string, { orderIds: Set<string>; revenueCents: number }>();

  for (const ord of inPeriodOrders) {
    const totals = calcOrderTotals(ord, db);
    const ordRevenue = orderRevenueCents(ord, db);
    const factor = totals.subCents > 0 ? ordRevenue / totals.subCents : 0;
    for (const item of ord.itens) {
      const pr = item.produtoId ? prodMap.get(item.produtoId) : undefined;
      const label = item.custom
        ? 'Avulso / Personalizado'
        : pr?.categoria || 'Outros serviços';
      const itemRev = Math.round((item.totalCents || 0) * factor);
      const entry = catAcc.get(label) ?? { orderIds: new Set<string>(), revenueCents: 0 };
      entry.orderIds.add(ord.id);
      entry.revenueCents += itemRev;
      catAcc.set(label, entry);
    }
  }

  const catRaw = [...catAcc.entries()]
    .map(([label, v]) => ({ label, count: v.orderIds.size, revenueCents: v.revenueCents }))
    .sort((a, b) => b.revenueCents - a.revenueCents)
    .slice(0, 6);

  const maxCatRev = Math.max(1, ...catRaw.map((c) => c.revenueCents));
  const totalCatRev = Math.max(1, catRaw.reduce((acc, c) => acc + c.revenueCents, 0));
  const categories: ChartCategorySummary[] = catRaw.map((c) => ({
    ...c,
    sharePct: c.revenueCents > 0 ? Math.round((c.revenueCents / totalCatRev) * 100) : 0,
    highlight: c.revenueCents > 0 && c.revenueCents === maxCatRev,
  }));

  return {
    periodLabel,
    totalOrders,
    totalRevenueCents,
    openQuotesCount,
    openQuotesCents,
    peakIndex,
    buckets,
    categories,
    accounting,
  };
}
