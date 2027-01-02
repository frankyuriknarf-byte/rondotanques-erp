import {
  calcOrderTotals,
  isNfPending,
  isOrderActive,
  isOrderLate,
  isOrderParked,
  lastOrderMove,
} from './calc.js';
import { addDaysIso, formatDateBr, isoOfTs, monthNamePt, todayIso } from './dates.js';
import { formatBrl, formatNum } from './money.js';
import type { ErpDatabase, Order } from './types.js';

export type FlowPulsePeriodMode = 'day' | 'month' | 'year' | 'range';

export interface FlowPulseQuery {
  mode: FlowPulsePeriodMode;
  dayIso: string;
  monthYm: string;
  year: string;
  fromIso: string;
  toIso: string;
}

export type FlowPulseVerdict = 'empty' | 'good' | 'attention' | 'risk';

export interface FlowPulseSignal {
  id: string;
  kind: 'good' | 'bad' | 'info';
  title: string;
  detail: string;
  actionTab?: string;
}

export interface FlowPulseTrendPoint {
  key: string;
  label: string;
  ordersCount: number;
  revenueCents: number;
  costCents: number;
  marginPct: number;
  isPeak: boolean;
}

export interface FlowPulseMixItem {
  label: string;
  count: number;
  revenueCents: number;
  sharePct: number;
}

export interface FlowPulsePeriodMeta {
  mode: FlowPulsePeriodMode;
  fromIso: string;
  toIso: string;
  prevFromIso: string;
  prevToIso: string;
  label: string;
  shortLabel: string;
  isCurrentMonth: boolean;
  isHistorical: boolean;
  resetDateBr: string;
  daysUntilReset: number;
  currentMonthYm: string;
}

export interface FlowPulseReport {
  meta: FlowPulsePeriodMeta;
  hasData: boolean;
  score: number;
  verdict: FlowPulseVerdict;
  verdictLabel: string;
  headline: string;
  summary: string;
  targetMarginPct: number;
  // Pedidos / fluxo
  createdCount: number;
  approvedCount: number;
  concludedCount: number;
  openQuotesCount: number;
  activeCount: number;
  canceledOrLostCount: number;
  validOrdersCount: number;
  approvalRatePct: number;
  reworkCount: number;
  // Receita / custos / margem real
  revenueApprovedCents: number;
  revenueReceivedCents: number;
  costsPaidCents: number;
  costsForecastCents: number;
  revenueForecastCents: number;
  netProfitCents: number;
  avgMarginPct: number;
  weightedMarginPct: number;
  ticketMedioCents: number;
  // Comparação vs período anterior equivalente
  prevRevenueCents: number;
  prevApprovedCount: number;
  prevWeightedMarginPct: number;
  revenueDeltaPct: number | null;
  ordersDeltaPct: number | null;
  marginDeltaPts: number | null;
  // Riscos e pendências
  lateCount: number;
  parkedCount: number;
  nfPendingCount: number;
  overdueReceivableCount: number;
  overdueReceivableCents: number;
  overduePayableCount: number;
  overduePayableCents: number;
  criticalAlertsCount: number;
  totalAlertsCount: number;
  onTimePct: number;
  // Visuais dinâmicos
  trend: FlowPulseTrendPoint[];
  serviceMix: FlowPulseMixItem[];
  // Inteligência
  goodSignals: FlowPulseSignal[];
  badSignals: FlowPulseSignal[];
  signals: FlowPulseSignal[];
}

const MONTH_NAMES_SHORT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function round1(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

function isApprovedOrder(order: Order): boolean {
  return order.fase !== 'orcamento' && order.fase !== 'cancelado' && order.fase !== 'perdido';
}

function orderRevenueCents(order: Order, db: ErpDatabase): number {
  return order.totalCents ?? calcOrderTotals(order, db).totalCents;
}

function orderApprovedIso(order: Order): string {
  return isoOfTs(order.aprovadoEm ?? order.criado);
}

function orderCreatedIso(order: Order): string {
  return isoOfTs(order.criado);
}

function inRange(iso: string, fromIso: string, toIso: string): boolean {
  return iso >= fromIso && iso <= toIso;
}

function monthBounds(ym: string): { fromIso: string; toIso: string } {
  const match = /^(\d{4})-(\d{2})/.exec(ym);
  const year = match ? Number(match[1]) : Number(todayIso().slice(0, 4));
  const month = match ? Number(match[2]) : Number(todayIso().slice(5, 7));
  const lastDay = new Date(year, month, 0).getDate();
  const safeYm = `${year}-${String(month).padStart(2, '0')}`;
  return {
    fromIso: `${safeYm}-01`,
    toIso: `${safeYm}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function shiftFlowPulseMonth(ym: string, delta: number): string {
  const match = /^(\d{4})-(\d{2})/.exec(ym);
  const year = match ? Number(match[1]) : Number(todayIso().slice(0, 4));
  const month = match ? Number(match[2]) : Number(todayIso().slice(5, 7));
  const d = new Date(year, month - 1 + delta, 1, 12, 0, 0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function createDefaultFlowPulseQuery(today: string = todayIso()): FlowPulseQuery {
  const monthYm = today.slice(0, 7);
  const bounds = monthBounds(monthYm);
  return {
    mode: 'month',
    dayIso: today,
    monthYm,
    year: today.slice(0, 4),
    fromIso: bounds.fromIso,
    toIso: bounds.toIso,
  };
}

function diffDaysInclusive(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso}T12:00:00`).getTime();
  const b = new Date(`${toIso}T12:00:00`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 1;
  return Math.max(1, Math.round((b - a) / 86_400_000) + 1);
}

export function resolveFlowPulseRange(
  query: FlowPulseQuery,
  today: string = todayIso(),
): FlowPulsePeriodMeta {
  const currentMonthYm = today.slice(0, 7);
  const nextMonthYm = shiftFlowPulseMonth(currentMonthYm, 1);
  const resetIso = `${nextMonthYm}-01`;
  const resetDateBr = formatDateBr(resetIso);
  const resetTs = new Date(`${resetIso}T00:00:00`).getTime();
  const todayTs = new Date(`${today}T00:00:00`).getTime();
  const daysUntilReset = Math.max(0, Math.round((resetTs - todayTs) / 86_400_000));

  if (query.mode === 'day') {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(query.dayIso) ? query.dayIso : today;
    const prev = addDaysIso(day, -1);
    return {
      mode: 'day',
      fromIso: day,
      toIso: day,
      prevFromIso: prev,
      prevToIso: prev,
      label: day === today ? `Hoje (${formatDateBr(day)})` : formatDateBr(day),
      shortLabel: day === today ? 'Hoje' : formatDateBr(day).slice(0, 5),
      isCurrentMonth: false,
      isHistorical: day < today,
      resetDateBr,
      daysUntilReset,
      currentMonthYm,
    };
  }

  if (query.mode === 'year') {
    const yr = /^\d{4}$/.test(query.year) ? query.year : today.slice(0, 4);
    const prevYr = String(Number(yr) - 1);
    return {
      mode: 'year',
      fromIso: `${yr}-01-01`,
      toIso: `${yr}-12-31`,
      prevFromIso: `${prevYr}-01-01`,
      prevToIso: `${prevYr}-12-31`,
      label: `Ano ${yr}`,
      shortLabel: yr,
      isCurrentMonth: false,
      isHistorical: yr < today.slice(0, 4),
      resetDateBr,
      daysUntilReset,
      currentMonthYm,
    };
  }

  if (query.mode === 'range') {
    const rawFrom = /^\d{4}-\d{2}-\d{2}$/.test(query.fromIso) ? query.fromIso : `${currentMonthYm}-01`;
    const rawTo = /^\d{4}-\d{2}-\d{2}$/.test(query.toIso) ? query.toIso : today;
    const fromIso = rawFrom <= rawTo ? rawFrom : rawTo;
    const toIso = rawFrom <= rawTo ? rawTo : rawFrom;
    const span = diffDaysInclusive(fromIso, toIso);
    const prevToIso = addDaysIso(fromIso, -1);
    const prevFromIso = addDaysIso(prevToIso, -(span - 1));
    return {
      mode: 'range',
      fromIso,
      toIso,
      prevFromIso,
      prevToIso,
      label: `${formatDateBr(fromIso)} a ${formatDateBr(toIso)}`,
      shortLabel: `${formatDateBr(fromIso).slice(0, 5)}–${formatDateBr(toIso).slice(0, 5)}`,
      isCurrentMonth: false,
      isHistorical: toIso < `${currentMonthYm}-01`,
      resetDateBr,
      daysUntilReset,
      currentMonthYm,
    };
  }

  const ym = /^\d{4}-\d{2}$/.test(query.monthYm) ? query.monthYm : currentMonthYm;
  const bounds = monthBounds(ym);
  const prevYm = shiftFlowPulseMonth(ym, -1);
  const prevBounds = monthBounds(prevYm);
  const isCurrentMonth = ym === currentMonthYm;
  return {
    mode: 'month',
    fromIso: bounds.fromIso,
    toIso: bounds.toIso,
    prevFromIso: prevBounds.fromIso,
    prevToIso: prevBounds.toIso,
    label: monthNamePt(ym),
    shortLabel: monthNamePt(ym),
    isCurrentMonth,
    isHistorical: !isCurrentMonth && ym < currentMonthYm,
    resetDateBr,
    daysUntilReset,
    currentMonthYm,
  };
}

function computeOrderMarginStats(
  orders: Order[],
  db: ErpDatabase,
): {
  revenueCents: number;
  costCents: number;
  profitCents: number;
  avgMarginPct: number;
  weightedMarginPct: number;
} {
  if (orders.length === 0) {
    return { revenueCents: 0, costCents: 0, profitCents: 0, avgMarginPct: 0, weightedMarginPct: 0 };
  }
  let revenueCents = 0;
  let costCents = 0;
  let marginSum = 0;
  let marginCount = 0;
  for (const ord of orders) {
    const totals = calcOrderTotals(ord, db);
    const rev = orderRevenueCents(ord, db);
    revenueCents += rev;
    costCents += totals.custoCents;
    if (rev > 0) {
      marginSum += totals.margem;
      marginCount += 1;
    }
  }
  const profitCents = revenueCents - costCents;
  const avgMarginPct = marginCount > 0 ? round1(marginSum / marginCount) : 0;
  const weightedMarginPct = revenueCents > 0 ? round1((profitCents / revenueCents) * 100) : 0;
  return { revenueCents, costCents, profitCents, avgMarginPct, weightedMarginPct };
}

function pctDelta(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? null : 0;
  return round1(((current - previous) / previous) * 100);
}

function buildTrendSeries(
  approvedInRange: Order[],
  db: ErpDatabase,
  meta: FlowPulsePeriodMeta,
): FlowPulseTrendPoint[] {
  const bucketOrders = new Map<string, Order[]>();
  const defs: Array<{ key: string; label: string }> = [];

  if (meta.mode === 'day') {
    for (let h = 0; h < 24; h += 4) {
      const key = String(h);
      defs.push({ key, label: `${String(h).padStart(2, '0')}h` });
      bucketOrders.set(key, []);
    }
    for (const ord of approvedInRange) {
      const hour = new Date(ord.aprovadoEm ?? ord.criado).getHours();
      const slot = String(Math.floor(hour / 4) * 4);
      bucketOrders.get(slot)?.push(ord);
    }
  } else if (meta.mode === 'year') {
    const year = meta.fromIso.slice(0, 4);
    for (let m = 0; m < 12; m += 1) {
      const ym = `${year}-${String(m + 1).padStart(2, '0')}`;
      defs.push({ key: ym, label: MONTH_NAMES_SHORT[m] ?? String(m + 1) });
      bucketOrders.set(ym, []);
    }
    for (const ord of approvedInRange) {
      const ym = orderApprovedIso(ord).slice(0, 7);
      bucketOrders.get(ym)?.push(ord);
    }
  } else if (meta.mode === 'month') {
    const totalDays = diffDaysInclusive(meta.fromIso, meta.toIso);
    const numWeeks = Math.ceil(totalDays / 7);
    for (let w = 0; w < numWeeks; w += 1) {
      const key = `w${w + 1}`;
      defs.push({ key, label: `S${w + 1}` });
      bucketOrders.set(key, []);
    }
    for (const ord of approvedInRange) {
      const dayNum = Number(orderApprovedIso(ord).slice(8, 10)) || 1;
      const wIdx = Math.min(numWeeks - 1, Math.floor((dayNum - 1) / 7));
      bucketOrders.get(`w${wIdx + 1}`)?.push(ord);
    }
  } else {
    const totalDays = diffDaysInclusive(meta.fromIso, meta.toIso);
    const maxBuckets = Math.min(8, Math.max(4, totalDays));
    const step = Math.max(1, Math.ceil(totalDays / maxBuckets));
    const ranges: Array<{ key: string; from: string; to: string }> = [];
    for (let offset = 0; offset < totalDays; offset += step) {
      const bFrom = addDaysIso(meta.fromIso, offset);
      const bTo = addDaysIso(meta.fromIso, Math.min(totalDays - 1, offset + step - 1));
      const key = `${bFrom}_${bTo}`;
      defs.push({ key, label: formatDateBr(bFrom).slice(0, 5) });
      ranges.push({ key, from: bFrom, to: bTo });
      bucketOrders.set(key, []);
    }
    for (const ord of approvedInRange) {
      const d = orderApprovedIso(ord);
      const found = ranges.find((r) => d >= r.from && d <= r.to);
      if (found) bucketOrders.get(found.key)?.push(ord);
    }
  }

  const raw = defs.map((def) => {
    const list = bucketOrders.get(def.key) ?? [];
    const stats = computeOrderMarginStats(list, db);
    return {
      key: def.key,
      label: def.label,
      ordersCount: list.length,
      revenueCents: stats.revenueCents,
      costCents: stats.costCents,
      marginPct: stats.weightedMarginPct,
      isPeak: false,
    };
  });

  const maxRev = Math.max(0, ...raw.map((r) => r.revenueCents));
  const peakIdx = maxRev > 0 ? raw.findIndex((r) => r.revenueCents === maxRev) : -1;
  return raw.map((r, i) => ({ ...r, isPeak: i === peakIdx }));
}

function buildServiceMix(approvedInRange: Order[], db: ErpDatabase): FlowPulseMixItem[] {
  const prodMap = new Map(db.produtos.map((p) => [p.id, p]));
  const acc = new Map<string, { ids: Set<string>; revenueCents: number }>();

  for (const ord of approvedInRange) {
    const totals = calcOrderTotals(ord, db);
    const ordRev = orderRevenueCents(ord, db);
    const factor = totals.subCents > 0 ? ordRev / totals.subCents : 0;
    for (const item of ord.itens) {
      const pr = item.produtoId ? prodMap.get(item.produtoId) : undefined;
      const label = item.custom ? 'Avulso / Sob medida' : pr?.categoria || 'Outros serviços';
      const entry = acc.get(label) ?? { ids: new Set<string>(), revenueCents: 0 };
      entry.ids.add(ord.id);
      entry.revenueCents += Math.round((item.totalCents || 0) * factor);
      acc.set(label, entry);
    }
  }

  const sorted = [...acc.entries()]
    .map(([label, v]) => ({ label, count: v.ids.size, revenueCents: v.revenueCents }))
    .sort((a, b) => b.revenueCents - a.revenueCents)
    .slice(0, 4);

  const totalRev = sorted.reduce((sum, item) => sum + item.revenueCents, 0);
  if (totalRev <= 0) return [];
  return sorted.map((item) => ({
    ...item,
    sharePct: Math.round((item.revenueCents / totalRev) * 100),
  }));
}

/**
 * Motor puro de inteligência operacional ("Estamos indo bem?"):
 * avalia margem real, caixa/inadimplência, prazos e conversão dentro do período
 * escolhido (padrão = mês atual com reinício mensal automático).
 */
export function evaluateFlowPulse(
  db: ErpDatabase,
  query: FlowPulseQuery,
  today: string = todayIso(),
  extraAlerts?: { total: number; critical: number },
): FlowPulseReport {
  const meta = resolveFlowPulseRange(query, today);
  const targetMarginPct = Math.max(5, db.config.margemMinima || 25);
  const idleDaysThreshold = Math.max(1, db.config.diasParado || 3);
  const isLiveScope = !meta.isHistorical;

  // Pedidos no período selecionado
  const createdInRange = db.pedidos.filter((p) => inRange(orderCreatedIso(p), meta.fromIso, meta.toIso));
  const approvedInRange = db.pedidos.filter(
    (p) => isApprovedOrder(p) && inRange(orderApprovedIso(p), meta.fromIso, meta.toIso),
  );
  const concludedInRange = db.pedidos.filter((p) => {
    if (p.fase !== 'concluido') return false;
    const doneIso = p.concluidoEm ? isoOfTs(p.concluidoEm) : orderApprovedIso(p);
    return inRange(doneIso, meta.fromIso, meta.toIso);
  });
  const canceledOrLostInRange = createdInRange.filter(
    (p) => p.fase === 'cancelado' || p.fase === 'perdido',
  );
  const openQuotesInRange = createdInRange.filter(
    (p) => p.fase === 'orcamento' && !isOrderParked(p, db),
  );
  const validOrdersInRange = createdInRange.filter(
    (p) => p.fase !== 'cancelado' && p.fase !== 'perdido',
  );

  // Período anterior equivalente (comparativo honesto)
  const prevApproved = db.pedidos.filter(
    (p) => isApprovedOrder(p) && inRange(orderApprovedIso(p), meta.prevFromIso, meta.prevToIso),
  );
  const curMarginStats = computeOrderMarginStats(approvedInRange, db);
  const prevMarginStats = computeOrderMarginStats(prevApproved, db);

  // Fluxo financeiro dentro da janela
  let revenueReceivedCents = 0;
  let revenueForecastCents = 0;
  let costsPaidCents = 0;
  let costsForecastCents = 0;
  let overdueReceivableCount = 0;
  let overdueReceivableCents = 0;
  let overduePayableCount = 0;
  let overduePayableCents = 0;

  for (const f of db.financeiro) {
    if (f.cancelado) continue;
    const paidIso = f.pago ? (f.pagoEm ?? f.vencimento).slice(0, 10) : '';
    const dueIso = f.vencimento.slice(0, 10);

    if (f.pago && inRange(paidIso, meta.fromIso, meta.toIso)) {
      if (f.tipo === 'receber') revenueReceivedCents += f.valorCents;
      else costsPaidCents += f.valorCents;
    }

    if (!f.pago && inRange(dueIso, meta.fromIso, meta.toIso)) {
      if (f.tipo === 'receber') revenueForecastCents += f.valorCents;
      else costsForecastCents += f.valorCents;
    }

    // Inadimplência: no escopo ao vivo considera tudo vencido até hoje; no histórico, o que venceu no período e segue aberto
    const checkOverdue = isLiveScope ? dueIso < today : inRange(dueIso, meta.fromIso, meta.toIso) && dueIso < today;
    if (!f.pago && checkOverdue) {
      if (f.tipo === 'receber') {
        overdueReceivableCount += 1;
        overdueReceivableCents += f.valorCents;
      } else {
        overduePayableCount += 1;
        overduePayableCents += f.valorCents;
      }
    }
  }

  // Riscos operacionais (ativos no período ao vivo ou criados no período histórico)
  const riskPool = isLiveScope ? db.pedidos : createdInRange;
  const activeOrders = riskPool.filter(isOrderActive);
  const lateCount = riskPool.filter(isOrderLate).length;
  const todayEndTs = new Date(`${today}T23:59:59`).getTime();
  const parkedCount = activeOrders.filter((p) => {
    const movedDays = Math.floor((todayEndTs - lastOrderMove(p)) / 86_400_000);
    return movedDays >= idleDaysThreshold;
  }).length;
  const nfPendingCount = riskPool.filter(isNfPending).length;
  const reworkCount = approvedInRange.reduce((acc, p) => acc + Math.max(0, p.retrabalhos || 0), 0);

  const onTimePct =
    activeOrders.length > 0
      ? clampPct(((activeOrders.length - lateCount) / activeOrders.length) * 100)
      : 100;

  const approvedCount = approvedInRange.length;
  const approvalRatePct =
    createdInRange.length > 0
      ? round1((createdInRange.filter((p) => Boolean(p.aprovadoEm) || isApprovedOrder(p)).length / createdInRange.length) * 100)
      : approvedCount > 0
        ? 100
        : 0;

  const ticketMedioCents =
    approvedCount > 0 ? Math.round(curMarginStats.revenueCents / approvedCount) : 0;

  const revenueDeltaPct = pctDelta(curMarginStats.revenueCents, prevMarginStats.revenueCents);
  const ordersDeltaPct = pctDelta(approvedCount, prevApproved.length);
  const marginDeltaPts =
    approvedCount > 0 && prevApproved.length > 0
      ? round1(curMarginStats.weightedMarginPct - prevMarginStats.weightedMarginPct)
      : null;

  const hasData =
    createdInRange.length > 0 ||
    approvedInRange.length > 0 ||
    revenueReceivedCents > 0 ||
    costsPaidCents > 0 ||
    revenueForecastCents > 0 ||
    costsForecastCents > 0;

  const goodSignals: FlowPulseSignal[] = [];
  const badSignals: FlowPulseSignal[] = [];

  // Sinais de margem
  if (approvedCount > 0) {
    if (curMarginStats.weightedMarginPct < 0) {
      badSignals.push({
        id: 'margin-negative',
        kind: 'bad',
        title: 'Margem negativa no período',
        detail: `Prejuízo estimado de ${formatBrl(Math.abs(curMarginStats.profitCents))} (${formatNum(curMarginStats.weightedMarginPct, 1)}%). Revise custos e descontos.`,
        actionTab: 'relatorios',
      });
    } else if (curMarginStats.weightedMarginPct < targetMarginPct) {
      badSignals.push({
        id: 'margin-below-target',
        kind: 'bad',
        title: 'Margem abaixo da meta',
        detail: `${formatNum(curMarginStats.weightedMarginPct, 1)}% real vs meta de ${formatNum(targetMarginPct, 0)}% (${formatBrl(curMarginStats.profitCents)} de margem).`,
        actionTab: 'relatorios',
      });
    } else {
      goodSignals.push({
        id: 'margin-healthy',
        kind: 'good',
        title: 'Margem acima da meta',
        detail: `${formatNum(curMarginStats.weightedMarginPct, 1)}% real (meta ${formatNum(targetMarginPct, 0)}%) gerando ${formatBrl(curMarginStats.profitCents)}.`,
        actionTab: 'relatorios',
      });
    }
  }

  // Sinais de inadimplência e caixa
  if (overdueReceivableCount > 0) {
    badSignals.push({
      id: 'overdue-receivables',
      kind: 'bad',
      title: `${overdueReceivableCount} recebimento(s) vencido(s)`,
      detail: `${formatBrl(overdueReceivableCents)} em aberto após o vencimento.`,
      actionTab: 'financeiro',
    });
  } else if (revenueReceivedCents > 0 || approvedCount > 0) {
    goodSignals.push({
      id: 'cash-clean',
      kind: 'good',
      title: 'Recebimentos em dia',
      detail: 'Nenhuma conta a receber vencida neste acompanhamento.',
      actionTab: 'financeiro',
    });
  }

  if (overduePayableCount > 0) {
    badSignals.push({
      id: 'overdue-payables',
      kind: 'bad',
      title: `${overduePayableCount} conta(s) a pagar vencida(s)`,
      detail: `${formatBrl(overduePayableCents)} pendente(s) com atraso.`,
      actionTab: 'financeiro',
    });
  }

  // Sinais de prazo e fluxo
  if (lateCount > 0) {
    badSignals.push({
      id: 'orders-late',
      kind: 'bad',
      title: `${lateCount} pedido(s) atrasado(s)`,
      detail: 'Revise prioridades no fluxo para liberar entregas.',
      actionTab: 'kanban',
    });
  } else if (activeOrders.length > 0) {
    goodSignals.push({
      id: 'ontime-clean',
      kind: 'good',
      title: 'Prazos sob controle',
      detail: `${activeOrders.length} ordem(ns) ativa(s) sem atraso.`,
      actionTab: 'kanban',
    });
  }

  if (parkedCount > 0) {
    badSignals.push({
      id: 'orders-parked',
      kind: 'bad',
      title: `${parkedCount} parado(s) há ${idleDaysThreshold}d+`,
      detail: 'Sem movimentação recente na produção.',
      actionTab: 'kanban',
    });
  }

  if (nfPendingCount > 0) {
    badSignals.push({
      id: 'nf-pending',
      kind: 'bad',
      title: `${nfPendingCount} nota(s) fiscal(is) pendente(s)`,
      detail: 'OS assinada ou encerrada aguardando anexo/emissão fiscal.',
      actionTab: 'kanban',
    });
  }

  if (reworkCount > 0) {
    badSignals.push({
      id: 'rework',
      kind: 'bad',
      title: `${reworkCount} retrabalho(s) registrado(s)`,
      detail: 'Verifique qualidade e desperdício de material.',
      actionTab: 'kanban',
    });
  }

  // Cancelamentos / perdas
  if (createdInRange.length >= 2 && canceledOrLostInRange.length > 0) {
    const cancelPct = Math.round((canceledOrLostInRange.length / createdInRange.length) * 100);
    if (cancelPct >= 20) {
      badSignals.push({
        id: 'cancel-rate',
        kind: 'bad',
        title: `Perdas/cancelamentos em ${cancelPct}%`,
        detail: `${canceledOrLostInRange.length} de ${createdInRange.length} pedidos não avançaram.`,
        actionTab: 'kanban',
      });
    }
  }

  // Tendência vs período anterior
  if (revenueDeltaPct !== null) {
    if (revenueDeltaPct >= 10) {
      goodSignals.push({
        id: 'revenue-growth',
        kind: 'good',
        title: `Faturamento +${formatNum(revenueDeltaPct, 0)}%`,
        detail: `${formatBrl(curMarginStats.revenueCents)} vs ${formatBrl(prevMarginStats.revenueCents)} no período anterior.`,
        actionTab: 'relatorios',
      });
    } else if (revenueDeltaPct <= -15 && prevMarginStats.revenueCents > 0) {
      badSignals.push({
        id: 'revenue-drop',
        kind: 'bad',
        title: `Faturamento ${formatNum(revenueDeltaPct, 0)}%`,
        detail: `${formatBrl(curMarginStats.revenueCents)} vs ${formatBrl(prevMarginStats.revenueCents)} no período anterior.`,
        actionTab: 'relatorios',
      });
    }
  }

  if (createdInRange.length >= 2 && approvalRatePct >= 65) {
    goodSignals.push({
      id: 'approval-strong',
      kind: 'good',
      title: `Aprovação forte (${formatNum(approvalRatePct, 0)}%)`,
      detail: `${approvedCount} serviço(s) aprovado(s) no período.`,
      actionTab: 'kanban',
    });
  }

  const criticalAlertsCount = extraAlerts?.critical ?? 0;
  const totalAlertsCount = extraAlerts?.total ?? 0;

  // Score honesto (0–100) ponderado em 4 pilares
  let score = 0;
  let verdict: FlowPulseVerdict = 'empty';
  let verdictLabel = 'Sem dados';
  let headline = 'Aguardando movimentação';
  let summary = 'Lance um orçamento ou pedido para acompanhar saúde, margens e alertas automáticos.';

  if (hasData) {
    // Pilar 1: Margem (35 pts)
    let marginPts = 22;
    if (approvedCount > 0) {
      if (curMarginStats.weightedMarginPct < 0) marginPts = 0;
      else if (curMarginStats.weightedMarginPct < targetMarginPct) {
        marginPts = Math.round((curMarginStats.weightedMarginPct / targetMarginPct) * 20);
      } else {
        const bonus = Math.min(10, Math.round(curMarginStats.weightedMarginPct - targetMarginPct));
        marginPts = Math.min(35, 25 + bonus);
      }
    }

    // Pilar 2: Prazos e fluxo (25 pts)
    const flowPenalty = lateCount * 7 + parkedCount * 3 + Math.min(6, reworkCount * 2);
    const flowPts = Math.max(0, 25 - flowPenalty);

    // Pilar 3: Caixa e inadimplência (25 pts)
    const cashPenalty = overdueReceivableCount * 8 + overduePayableCount * 5;
    const cashPts = Math.max(0, 25 - cashPenalty);

    // Pilar 4: Conversão e tendência (15 pts)
    let convPts = Math.round((approvalRatePct / 100) * 10);
    if (revenueDeltaPct !== null && revenueDeltaPct >= 10) convPts += 5;
    else if (revenueDeltaPct === null && approvedCount > 0) convPts += 3;
    else if (revenueDeltaPct !== null && revenueDeltaPct > -10) convPts += 2;
    if (createdInRange.length >= 2 && canceledOrLostInRange.length / createdInRange.length >= 0.2) {
      convPts = Math.max(0, convPts - 5);
    }
    convPts = Math.min(15, convPts);

    score = Math.max(0, Math.min(100, marginPts + flowPts + cashPts + convPts));

    const hasSevereBlocker =
      (approvedCount > 0 && curMarginStats.weightedMarginPct < 0) ||
      overdueReceivableCount >= 2 ||
      lateCount >= 3;

    if (score >= 75 && !hasSevereBlocker) {
      verdict = 'good';
      verdictLabel = 'Saudável';
      headline = 'Estamos indo bem';
      summary =
        badSignals.length > 0
          ? `Bom desempenho geral (${score}/100), com ${badSignals.length} ponto(s) para acompanhar.`
          : `Margem e operação sob controle em ${meta.shortLabel} (${score}/100).`;
    } else if (score >= 48 && !hasSevereBlocker) {
      verdict = 'attention';
      verdictLabel = 'Atenção';
      headline = 'Pede ajustes pontuais';
      summary =
        badSignals[0]?.title
          ? `Priorize: ${badSignals[0].title.toLowerCase()}.`
          : `Ritmo moderado em ${meta.shortLabel} (${score}/100).`;
    } else {
      verdict = 'risk';
      verdictLabel = 'Alerta';
      headline = 'Ação necessária';
      summary = badSignals[0]
        ? `${badSignals[0].title} — revise antes de avançar novos descontos.`
        : `Indicadores pressionados em ${meta.shortLabel} (${score}/100).`;
    }
  }

  // Intercala ruins primeiro se houver risco, senão boas e ruins equilibradas
  const signals =
    verdict === 'risk'
      ? [...badSignals, ...goodSignals]
      : [...goodSignals.slice(0, 1), ...badSignals, ...goodSignals.slice(1)];

  return {
    meta,
    hasData,
    score,
    verdict,
    verdictLabel,
    headline,
    summary,
    targetMarginPct,
    createdCount: createdInRange.length,
    approvedCount,
    concludedCount: concludedInRange.length,
    openQuotesCount: openQuotesInRange.length,
    activeCount: activeOrders.length,
    canceledOrLostCount: canceledOrLostInRange.length,
    validOrdersCount: validOrdersInRange.length,
    approvalRatePct,
    reworkCount,
    revenueApprovedCents: curMarginStats.revenueCents,
    revenueReceivedCents,
    costsPaidCents,
    costsForecastCents,
    revenueForecastCents,
    netProfitCents: curMarginStats.profitCents,
    avgMarginPct: curMarginStats.avgMarginPct,
    weightedMarginPct: curMarginStats.weightedMarginPct,
    ticketMedioCents,
    prevRevenueCents: prevMarginStats.revenueCents,
    prevApprovedCount: prevApproved.length,
    prevWeightedMarginPct: prevMarginStats.weightedMarginPct,
    revenueDeltaPct,
    ordersDeltaPct,
    marginDeltaPts,
    lateCount,
    parkedCount,
    nfPendingCount,
    overdueReceivableCount,
    overdueReceivableCents,
    overduePayableCount,
    overduePayableCents,
    criticalAlertsCount,
    totalAlertsCount,
    onTimePct,
    trend: buildTrendSeries(approvedInRange, db, meta),
    serviceMix: buildServiceMix(approvedInRange, db),
    goodSignals,
    badSignals,
    signals,
  };
}
