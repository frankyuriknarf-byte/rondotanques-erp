import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BarChart2,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Layers,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import { calcOrderTotals, isNfPending, isOrderActive, isOrderLate, isOrderParked, orderCode } from '../domain/calc.js';
import { buildOverviewTimeline, type CustomDateRange, type OverviewPeriod } from '../domain/chartData.js';
import { addDaysIso, daysSinceTs, formatDateBr, monthNamePt, todayIso } from '../domain/dates.js';
import { formatBrl, formatNum } from '../domain/money.js';
import type { FinancialEntry } from '../domain/types.js';
import { useErp } from '../store/erpStore.js';
import { useApprovalAuthorizer } from '../components/orders/ApprovalAuthorizerModal.js';
import { ClayRadialGauge } from '../components/charts/ClayRadialGauge.js';
import { OverviewChart } from '../components/charts/OverviewChart.js';
import { GlassContainer, GlassView } from '../components/ui/ExpoGlass.js';

interface OverviewViewProps {
  onOpenOrder: (orderId: string) => void;
  onNavigate: (tab: string) => void;
  onOpenSearch: () => void;
}

type ForecastMode = 'month' | 'year' | 'custom';

interface ForecastSummary {
  fromIso: string;
  toIso: string;
  label: string;
  receitasRealizadasCents: number;
  receitasPrevistasCents: number;
  custosRealizadosCents: number;
  custosPrevistosCents: number;
  resultadoLiquidoPrevistoCents: number;
  margemPrevistaPct: number;
  activeCount: number;
  canceledExcludedCount: number;
}

const FORECAST_MODE_LABELS: ReadonlyArray<readonly [ForecastMode, string]> = [
  ['month', 'Mês'],
  ['year', 'Ano'],
  ['custom', 'Período'],
];

function getMonthRange(ym: string): { fromIso: string; toIso: string } {
  const [yStr = '2026', mStr = '01'] = ym.split('-');
  const y = Number(yStr) || 2026;
  const m = Number(mStr) || 1;
  const lastDay = new Date(y, m, 0).getDate();
  const safeM = String(m).padStart(2, '0');
  return { fromIso: `${y}-${safeM}-01`, toIso: `${y}-${safeM}-${String(lastDay).padStart(2, '0')}` };
}

function resolveForecastRange(
  mode: ForecastMode,
  month: string,
  year: string,
  customFrom: string,
  customTo: string,
): { fromIso: string; toIso: string; label: string } {
  if (mode === 'month') {
    const r = getMonthRange(month);
    return { ...r, label: monthNamePt(month) };
  }
  if (mode === 'year') {
    return { fromIso: `${year}-01-01`, toIso: `${year}-12-31`, label: `Ano ${year}` };
  }
  const lo = customFrom <= customTo ? customFrom : customTo;
  const hi = customFrom <= customTo ? customTo : customFrom;
  return { fromIso: lo, toIso: hi, label: `${formatDateBr(lo)} a ${formatDateBr(hi)}` };
}

function computeForecastSummary(
  entries: FinancialEntry[],
  mode: ForecastMode,
  month: string,
  year: string,
  customFrom: string,
  customTo: string,
): ForecastSummary {
  const { fromIso, toIso, label } = resolveForecastRange(mode, month, year, customFrom, customTo);
  let receitasRealizadasCents = 0;
  let receitasPrevistasCents = 0;
  let custosRealizadosCents = 0;
  let custosPrevistosCents = 0;
  let activeCount = 0;
  let canceledExcludedCount = 0;

  for (const f of entries) {
    const rawDate = f.pago && f.pagoEm ? f.pagoEm : f.vencimento;
    const d = rawDate.slice(0, 10);
    if (!d || d < fromIso || d > toIso) continue;
    if (f.cancelado) {
      canceledExcludedCount += 1;
      continue;
    }
    activeCount += 1;
    if (f.tipo === 'receber') {
      if (f.pago) receitasRealizadasCents += f.valorCents;
      else receitasPrevistasCents += f.valorCents;
    } else if (f.pago) {
      custosRealizadosCents += f.valorCents;
    } else {
      custosPrevistosCents += f.valorCents;
    }
  }

  const totalReceitasCents = receitasRealizadasCents + receitasPrevistasCents;
  const totalCustosCents = custosRealizadosCents + custosPrevistosCents;
  const resultadoLiquidoPrevistoCents = totalReceitasCents - totalCustosCents;
  const margemPrevistaPct =
    totalReceitasCents > 0 ? Math.round((resultadoLiquidoPrevistoCents / totalReceitasCents) * 1000) / 10 : 0;

  return {
    fromIso,
    toIso,
    label,
    receitasRealizadasCents,
    receitasPrevistasCents,
    custosRealizadosCents,
    custosPrevistosCents,
    resultadoLiquidoPrevistoCents,
    margemPrevistaPct,
    activeCount,
    canceledExcludedCount,
  };
}

const PERIOD_LABELS: Record<OverviewPeriod, string> = {
  today: 'Hoje',
  '7d': '7 dias',
  '15d': '15 dias',
  '30d': '30 dias',
  '365d': '1 ano',
  custom: 'Personalizado',
};

export const OverviewView: React.FC<OverviewViewProps> = ({
  onOpenOrder,
  onNavigate,
  onOpenSearch,
}) => {
  const { db, alerts, approve, acknowledgeAlert, snoozeAlertItem, notify, syncNow } = useErp();
  const { requestAuthorization, authorizerModal } = useApprovalAuthorizer();
  const shouldReduceMotion = useReducedMotion();

  const [period, setPeriod] = useState<OverviewPeriod>('7d');
  const [customFrom, setCustomFrom] = useState(() => addDaysIso(todayIso(), -14));
  const [customTo, setCustomTo] = useState(() => todayIso());
  const [forecastMode, setForecastMode] = useState<ForecastMode>('month');
  const [forecastMonth, setForecastMonth] = useState(() => todayIso().slice(0, 7));
  const [forecastYear, setForecastYear] = useState(() => todayIso().slice(0, 4));
  const [forecastFrom, setForecastFrom] = useState(() => `${todayIso().slice(0, 7)}-01`);
  const [forecastTo, setForecastTo] = useState(() => getMonthRange(todayIso().slice(0, 7)).toIso);
  const [accountingOpen, setAccountingOpen] = useState(true);
  const [kpiSlide, setKpiSlide] = useState(0);
  const [listTab, setListTab] = useState<'ativos' | 'pausados' | 'orcamentos'>('ativos');
  const [approvingIds, setApprovingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [spinning, setSpinning] = useState(false);
  const [readyAnimKey, setReadyAnimKey] = useState<string>(() => (shouldReduceMotion ? 'init' : ''));
  const timersRef = useRef<number[]>([]);

  const pipelineAnimKey = `${period}:${customFrom}:${customTo}`;
  const barsReady = Boolean(shouldReduceMotion) || readyAnimKey === pipelineAnimKey;

  useEffect(() => {
    if (shouldReduceMotion) return;
    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setReadyAnimKey(pipelineAnimKey);
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [pipelineAnimKey, shouldReduceMotion]);

  const customRange: CustomDateRange | undefined = useMemo(
    () => (period === 'custom' ? { fromIso: customFrom, toIso: customTo } : undefined),
    [period, customFrom, customTo],
  );

  const timeline = useMemo(
    () => buildOverviewTimeline(db, period, customRange),
    [db, period, customRange],
  );

  const forecastYears = useMemo(() => {
    const curYr = Number(todayIso().slice(0, 4)) || 2026;
    const set = new Set<string>([String(curYr - 1), String(curYr), String(curYr + 1)]);
    for (const f of db.financeiro) {
      const y = (f.pago && f.pagoEm ? f.pagoEm : f.vencimento).slice(0, 4);
      if (/^\d{4}$/.test(y)) set.add(y);
    }
    return [...set].sort((a, b) => b.localeCompare(a));
  }, [db.financeiro]);

  const forecast = useMemo(
    () => computeForecastSummary(db.financeiro, forecastMode, forecastMonth, forecastYear, forecastFrom, forecastTo),
    [db.financeiro, forecastMode, forecastMonth, forecastYear, forecastFrom, forecastTo],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      timers.length = 0;
    };
  }, []);

  const metrics = useMemo(() => {
    const validOrders = db.pedidos.filter((p) => p.fase !== 'cancelado' && p.fase !== 'perdido');
    const approvedOrders = validOrders.filter((p) => p.fase !== 'orcamento');
    const activeOrders = db.pedidos.filter(isOrderActive);
    const quotes = db.pedidos.filter((p) => p.fase === 'orcamento' && !isOrderParked(p, db));
    const paused = db.pedidos.filter((p) => Boolean(p.pausado));
    const lateCount = db.pedidos.filter(isOrderLate).length;
    const nfPendCount = db.pedidos.filter(isNfPending).length;

    const totalOrdersCount = db.pedidos.length;
    const approvedCount = db.pedidos.filter((p) => Boolean(p.aprovadoEm)).length;
    const approvalRate = totalOrdersCount > 0 ? Math.round((approvedCount / totalOrdersCount) * 1000) / 10 : 0;

    const margins = approvedOrders.map((p) => calcOrderTotals(p, db).margem).filter((m) => m > 0);
    const avgMargin = margins.length > 0 ? margins.reduce((a, b) => a + b, 0) / margins.length : 0;

    const totalRevenueCents = approvedOrders.reduce(
      (acc, p) => acc + (p.totalCents ?? calcOrderTotals(p, db).totalCents),
      0,
    );

    const parkedQuotesCount = db.pedidos.filter((p) => p.fase === 'orcamento' && isOrderParked(p, db)).length;
    const pipelineStages = [
      { key: 'orc', label: 'Orçam.', count: quotes.length, highlight: false },
      { key: 'prod', label: 'Execução', count: db.pedidos.filter((p) => p.fase === 'producao').length, highlight: false },
      { key: 'qual', label: 'Qualidade', count: db.pedidos.filter((p) => p.fase === 'qualidade').length, highlight: false },
      {
        key: 'done',
        label: 'Entrega',
        count: db.pedidos.filter((p) => p.fase === 'expedicao' || p.fase === 'concluido').length,
        highlight: true,
      },
    ];
    const pipelineCycleTotal = pipelineStages.reduce((acc, st) => acc + st.count, 0);

    return {
      validOrders,
      approvedOrders,
      activeOrders,
      quotes,
      parkedQuotesCount,
      paused,
      lateCount,
      nfPendCount,
      approvalRate,
      avgMargin,
      totalRevenueCents,
      pipelineStages,
      pipelineCycleTotal,
    };
  }, [db]);

  const heroSlides = useMemo(() => {
    const onTimePct =
      metrics.activeOrders.length > 0
        ? Math.max(0, Math.min(100, Math.round(((metrics.activeOrders.length - metrics.lateCount) / metrics.activeOrders.length) * 100)))
        : 100;
    const flowPct =
      metrics.validOrders.length > 0
        ? Math.round((metrics.approvedOrders.length / metrics.validOrders.length) * 100)
        : 0;
    const criticalAlerts = alerts.filter((a) => a.sev === 'critico').length;

    return [
      {
        id: 'fluxo',
        title: 'Pedidos no fluxo',
        percent: flowPct,
        valueLabel: String(metrics.approvedOrders.length),
        caption: 'aprovados',
        badge: formatBrl(metrics.totalRevenueCents),
        badgeCaption: 'receita aprovada',
        rows: [
          { label: 'Em produção / entrega', value: String(metrics.activeOrders.length) },
          { label: 'Orçamentos abertos', value: String(metrics.quotes.length) },
          { label: 'Notas pendentes', value: String(metrics.nfPendCount) },
        ],
      },
      {
        id: 'aprovacao',
        title: 'Taxa de aprovação',
        percent: metrics.approvalRate,
        valueLabel: `${formatNum(metrics.approvalRate, 0)}%`,
        caption: 'aprovados',
        badge: `${metrics.approvedOrders.length}/${Math.max(1, db.pedidos.length)}`,
        badgeCaption: 'sobre total lançado',
        rows: [
          { label: 'Aprovados ativos', value: String(metrics.approvedOrders.length) },
          { label: 'Orçamentos em análise', value: String(metrics.quotes.length) },
          { label: 'Taxa de aprovação', value: `${formatNum(metrics.approvalRate, 1)}%` },
        ],
      },
      {
        id: 'mensal',
        title: 'Receitas e custos',
        percent: Math.max(0, Math.min(100, Math.round(forecast.margemPrevistaPct))),
        valueLabel: `${Math.round(forecast.margemPrevistaPct)}%`,
        caption: 'margem prev.',
        badge: formatBrl(forecast.resultadoLiquidoPrevistoCents),
        badgeCaption: forecast.label,
        rows: [
          { label: 'Receitas realizadas / prev.', value: `${formatBrl(forecast.receitasRealizadasCents)} / ${formatBrl(forecast.receitasPrevistasCents)}` },
          { label: 'Custos realizados / prev.', value: `${formatBrl(forecast.custosRealizadosCents)} / ${formatBrl(forecast.custosPrevistosCents)}` },
          { label: 'Resultado líquido previsto', value: formatBrl(forecast.resultadoLiquidoPrevistoCents) },
        ],
      },
      {
        id: 'margem',
        title: 'Margem de lucro real',
        percent: metrics.avgMargin,
        valueLabel: `${formatNum(metrics.avgMargin, 0)}%`,
        caption: 'margem média',
        badge: formatBrl(metrics.totalRevenueCents),
        badgeCaption: 'base aprovada',
        rows: [
          { label: 'Margem média', value: `${formatNum(metrics.avgMargin, 1)}%` },
          { label: 'Receita recebida', value: formatBrl(timeline.accounting.receitaRecebidaCents) },
          { label: 'Excluídos (equip.)', value: formatBrl(timeline.accounting.excluidosNaoAdesivosCents) },
        ],
      },
      {
        id: 'pendencias',
        title: 'Prazos e pendências',
        percent: onTimePct,
        valueLabel: `${onTimePct}%`,
        caption: 'no prazo',
        badge: `${alerts.length} alerta(s)`,
        badgeCaption: `${criticalAlerts} crítico(s)`,
        rows: [
          { label: 'Atrasos ativos', value: String(metrics.lateCount) },
          { label: 'Notas pendentes', value: String(metrics.nfPendCount) },
          { label: 'Alertas críticos', value: String(criticalAlerts) },
        ],
      },
    ];
  }, [alerts, db.pedidos.length, forecast, metrics, timeline]);

  const safeSlideIdx = kpiSlide % heroSlides.length;
  const activeSlide = heroSlides[safeSlideIdx] ?? heroSlides[0];

  const listItems = useMemo(() => {
    const source =
      listTab === 'ativos'
        ? metrics.activeOrders
        : listTab === 'pausados'
          ? metrics.paused
          : metrics.quotes;
    return source.slice(0, 5);
  }, [listTab, metrics]);

  // Fila "Precisa de você": mistura orçamentos abertos + alertas críticos reais
  const queueItems = useMemo(() => {
    const items: Array<{
      uid: string;
      kind: 'approve-quote' | 'alert';
      code: string;
      age: string;
      title: string;
      subtitle: string;
      orderId?: string;
      alertKey?: string;
    }> = [];

    for (const q of metrics.quotes.slice(0, 2)) {
      const cli = db.clientes.find((c) => c.id === q.clienteId)?.nome ?? '—';
      const tot = calcOrderTotals(q, db).totalCents;
      items.push({
        uid: `orc-${q.id}`,
        kind: 'approve-quote',
        code: q.codigo,
        age: `${Math.max(1, daysSinceTs(q.criado))}d`,
        title: `Aprovar ${cli}`,
        subtitle: `${q.itens.length} item(ns) · ${formatBrl(tot)}`,
        orderId: q.id,
      });
    }

    for (const al of alerts.slice(0, 4)) {
      if (items.length >= 4) break;
      items.push({
        uid: `al-${al.key}`,
        kind: 'alert',
        code: al.ref || al.classe.toUpperCase(),
        age: al.sev === 'critico' ? 'Crítico' : 'Atenção',
        title: al.titulo,
        subtitle: al.detalhe,
        alertKey: al.key,
        ...(al.targetId ? { orderId: al.targetId } : {}),
      });
    }

    return items;
  }, [alerts, db, metrics.quotes]);

  const handleQuickApprove = (item: (typeof queueItems)[number]): void => {
    if (item.kind === 'approve-quote' && item.orderId) {
      const ord = db.pedidos.find((x) => x.id === item.orderId);
      if (!ord) return;
      requestAuthorization({
        order: ord,
        initialDescontarEstoque: true,
        onConfirm: (authPayload) => approve(ord.id, authPayload),
      });
      return;
    }
    if (approvingIds.has(item.uid)) return;
    setApprovingIds((prev) => new Set(prev).add(item.uid));
    const id = window.setTimeout(() => {
      if (item.alertKey) {
        acknowledgeAlert(item.alertKey, 'Resolvido na fila Visão Geral');
        notify('Pendência marcada como ciente');
      }
      setApprovingIds((prev) => {
        const next = new Set(prev);
        next.delete(item.uid);
        return next;
      });
      timersRef.current = timersRef.current.filter((t) => t !== id);
    }, shouldReduceMotion ? 60 : 240);
    timersRef.current.push(id);
  };

  const handleSnooze = (item: (typeof queueItems)[number]): void => {
    if (item.kind === 'alert' && item.alertKey) {
      snoozeAlertItem(item.alertKey, 1);
    } else if (item.orderId) {
      onOpenOrder(item.orderId);
    }
  };

  const mainAlertBanner = alerts.find((a) => a.sev === 'critico') ?? alerts[0];
  const todayLabel = new Date().toLocaleDateString('pt-BR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  return (
    <div className="space-y-4">
      {/* Header do Canvas */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-[var(--ink)]">
            Visão Geral
          </h1>
          <span className="text-[13px] capitalize text-[var(--ink-3)]">{todayLabel}</span>
        </div>

        <div className="flex max-w-full flex-wrap items-center gap-2">
          {/* Zoom de datas em Expo Glass Container com pílula deslizante */}
          <div data-scroll-x="true" className="max-w-full overflow-x-auto [scrollbar-width:none]">
          <GlassContainer spacing="tight" className="flex-nowrap whitespace-nowrap">
            {(['today', '7d', '15d', '30d', '365d', 'custom'] as const).map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={period === p}
                onClick={() => {
                  setPeriod(p);
                  setAccountingOpen(true);
                }}
                className={`pressable relative shrink-0 rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors duration-150 ${
                  period === p
                    ? 'font-semibold text-[var(--ink)]'
                    : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                {period === p ? (
                  <motion.span
                    layoutId="overview-period-pill"
                    transition={shouldReduceMotion ? { duration: 0 } : { type: 'spring', duration: 0.3, bounce: 0.14 }}
                    aria-hidden="true"
                    className="liquid-glass-nav-pill absolute inset-0 rounded-full"
                  />
                ) : null}
                <span className="relative z-10">{PERIOD_LABELS[p]}</span>
              </button>
            ))}
          </GlassContainer>
          </div>

          <GlassView
            glassEffectStyle={accountingOpen ? 'dark' : 'regular'}
            onClick={() => setAccountingOpen((v) => !v)}
            title="Abrir / recolher contabilidade pormenorizada do período"
            aria-label="Contabilidade pormenorizada do período"
            className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold"
          >
            <BarChart2 className="h-3.5 w-3.5" />
            Contabilidade
          </GlassView>

          {/* Pequeno botão circular em Expo Glass Effect */}
          <GlassView
            glassEffectStyle="regular"
            onClick={() => {
              setSpinning(true);
              void syncNow().finally(() => {
                notify('Sincronização e indicadores atualizados', 'info');
                const id = window.setTimeout(() => setSpinning(false), 380);
                timersRef.current.push(id);
              });
            }}
            aria-label="Atualizar dados"
            className="grid h-9 w-9 place-items-center rounded-full text-[var(--ink-2)] hover:text-[var(--ink)]"
          >
            <RefreshCw className={`h-4 w-4 ${spinning && !shouldReduceMotion ? 'animate-spin' : ''}`} />
          </GlassView>
        </div>
      </div>

      {period === 'custom' ? (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-4 py-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ink)]">
            <Calendar className="h-3.5 w-3.5 text-[var(--ink-3)]" /> Zoom personalizado:
          </span>
          <label className="inline-flex items-center gap-1.5">
            <span className="text-[var(--ink-3)]">De</span>
            <input
              type="date"
              aria-label="Data inicial do período"
              value={customFrom}
              onChange={(e) => {
                setCustomFrom(e.target.value);
                setAccountingOpen(true);
              }}
              className="h-8 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-xs"
            />
          </label>
          <label className="inline-flex items-center gap-1.5">
            <span className="text-[var(--ink-3)]">Até</span>
            <input
              type="date"
              aria-label="Data final do período"
              value={customTo}
              onChange={(e) => {
                setCustomTo(e.target.value);
                setAccountingOpen(true);
              }}
              className="h-8 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-xs"
            />
          </label>
        </div>
      ) : null}

      {/* Hero Bento Card: Pedidos & Fluxo em largura total (calendário movido para a Roda de Atalhos Shift+Tab) */}
      <div>
      <section className="studio-panel min-w-0 rounded-[26px] p-5">
        <div className="grid gap-6 lg:grid-cols-[290px_minmax(0,1fr)]">
          {/* Coluna de KPIs com dial radial + pontos para navegar entre métricas reais */}
          <div className="flex min-w-0 flex-col justify-between border-b border-[var(--line)] pb-4 lg:border-r lg:border-b-0 lg:pr-6 lg:pb-0">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[13px] font-medium text-[var(--ink-2)]">
                  {activeSlide?.title ?? 'Pedidos no fluxo'}
                </span>
                <span className="clay-nav-active-pill inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]">
                  <Sparkles className="h-3 w-3 text-[var(--accent-text)]" />
                  Tempo real
                </span>
              </div>

              <div className="lunar-dot-display mt-2.5 flex flex-col items-center rounded-2xl p-4">
                <AnimatePresence mode="wait" initial={false}>
                  {activeSlide ? (
                    <motion.div
                      key={activeSlide.id}
                      data-testid={`hero-kpi-slide-${activeSlide.id}`}
                      initial={shouldReduceMotion ? false : { opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                      className="flex w-full flex-col items-center"
                    >
                      <ClayRadialGauge
                        percent={activeSlide.percent}
                        valueLabel={activeSlide.valueLabel}
                        caption={activeSlide.caption}
                        ariaLabel={`${activeSlide.title}: ${activeSlide.valueLabel} ${activeSlide.caption}`}
                      />
                      <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                        <span className="expo-glass-lime num inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold">
                          <ArrowUpRight className="h-3 w-3" />
                          {activeSlide.badge}
                        </span>
                        <span className="text-[11px] text-[var(--ink-3)]">{activeSlide.badgeCaption}</span>
                      </div>
                    </motion.div>
                  ) : null}
                </AnimatePresence>

                {/* Pontos de navegação entre abas do dial (Pedidos / Aprovação / Receitas / Margem / Pendências) */}
                <div className="mt-3.5 flex w-full items-center justify-between gap-2 border-t border-[var(--line)] pt-2.5">
                  <button
                    type="button"
                    aria-label="Métrica anterior"
                    onClick={() => setKpiSlide((prev) => (prev - 1 + heroSlides.length) % heroSlides.length)}
                    className="tactile-circle-btn grid h-7 w-7 place-items-center rounded-full"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <div className="flex items-center gap-1.5" role="group" aria-label="Alternar indicador principal">
                    {heroSlides.map((slide, idx) => {
                      const active = idx === safeSlideIdx;
                      return (
                        <button
                          key={slide.id}
                          type="button"
                          data-testid={`hero-kpi-dot-${slide.id}`}
                          aria-label={slide.title}
                          aria-pressed={active}
                          title={slide.title}
                          onClick={() => setKpiSlide(idx)}
                          className={`pressable h-2 rounded-full transition-[width,background-color] duration-200 ${
                            active
                              ? 'w-5 bg-[var(--accent)] shadow-[0_0_8px_var(--accent-glow)]'
                              : 'w-2 bg-[var(--ink-mark)]/45 hover:bg-[var(--ink-2)]'
                          }`}
                        />
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    aria-label="Próxima métrica"
                    onClick={() => setKpiSlide((prev) => (prev + 1) % heroSlides.length)}
                    className="tactile-circle-btn grid h-7 w-7 place-items-center rounded-full"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>

            <dl className="mt-4 space-y-2 border-t border-[var(--line)] pt-3 text-xs">
              {(activeSlide?.rows ?? []).map((row) => (
                <div key={row.label} className="flex items-center justify-between gap-2">
                  <dt className="truncate text-[var(--ink-3)]">{row.label}</dt>
                  <dd className="num shrink-0 font-semibold text-[var(--ink)]">{row.value}</dd>
                </div>
              ))}
            </dl>
          </div>

          {/* Gráfico único em curva contínua adaptativo ao período */}
          <div className="min-w-0 overflow-hidden">
            <OverviewChart
              db={db}
              period={period}
              timeline={timeline}
              {...(customRange ? { customRange } : {})}
              onOpenAccounting={() => setAccountingOpen((v) => !v)}
            />
          </div>
        </div>

        {accountingOpen ? (
          <div className="mt-4 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)]/60 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-bold tracking-wider text-[var(--ink)] uppercase">
                  Contabilidade pormenorizada · {timeline.periodLabel}
                </h2>
                <p className="text-[11px] text-[var(--ink-3)]">
                  Recorte automático entre receita gerada e insumos da <b>Classe Adesivos</b> ({formatDateBr(timeline.accounting.fromIso)} a {formatDateBr(timeline.accounting.toIso)}). Equipamentos e uso diário não entram no cálculo de material produtivo.
                </p>
              </div>
              <span className="num rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink)]">
                {timeline.accounting.ordersCount} pedido(s) no intervalo
              </span>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3">
                <div className="text-[10.5px] font-medium text-[var(--ink-3)]">Receita gerada</div>
                <div className="num mt-1 text-base font-bold text-[var(--ink)]">
                  {formatBrl(timeline.accounting.receitaGeradaCents)}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3">
                <div className="text-[10.5px] font-medium text-[var(--ink-3)]">Receita recebida</div>
                <div className="num mt-1 text-base font-bold text-[var(--green-ink)]">
                  {formatBrl(timeline.accounting.receitaRecebidaCents)}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3">
                <div className="text-[10.5px] font-medium text-[var(--ink-3)]">Gastos com insumos (Adesivos)</div>
                <div className="num mt-1 text-base font-bold text-[var(--red-ink)]">
                  {formatBrl(timeline.accounting.gastoAdesivosCents)}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3">
                <div className="text-[10.5px] font-medium text-[var(--ink-3)]">Equipamentos / uso diário (excluídos)</div>
                <div className="num mt-1 text-base font-semibold text-[var(--ink-2)]">
                  {formatBrl(timeline.accounting.excluidosNaoAdesivosCents)}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--accent-strong)]/45 bg-[var(--accent-soft)] p-3">
                <div className="text-[10.5px] font-medium text-[var(--ink-2)]">Resultado (Receita − Adesivos)</div>
                <div className="num mt-1 text-base font-bold text-[var(--ink)]">
                  {formatBrl(timeline.accounting.resultadoAdesivosCents)}
                </div>
              </div>
            </div>

            {/* Previsão financeira consolidada (Mês | Ano | Período) */}
            <div
              data-testid="overview-forecast-panel"
              className="mt-4 border-t border-[var(--line)] pt-4"
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold tracking-wider text-[var(--ink)] uppercase">
                    Receitas e custos · Realizado e previsão ({forecast.label})
                  </h3>
                  <p className="text-[11px] text-[var(--ink-3)]">
                    Soma automática de títulos pagos e em aberto no período selecionado (lançamentos cancelados ficam fora).
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div
                    role="group"
                    aria-label="Filtrar previsão financeira"
                    className="liquid-glass-pill-panel inline-flex rounded-full p-0.5"
                  >
                    {FORECAST_MODE_LABELS.map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={forecastMode === key}
                        onClick={() => setForecastMode(key)}
                        className={`pressable rounded-full px-3 py-1 text-[11px] font-medium transition-colors duration-150 ${
                          forecastMode === key
                            ? 'clay-nav-active-pill font-semibold text-[var(--ink)]'
                            : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {forecastMode === 'month' ? (
                    <input
                      type="month"
                      aria-label="Mês da previsão financeira"
                      value={forecastMonth}
                      onChange={(e) => setForecastMonth(e.target.value)}
                      className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                    />
                  ) : null}
                  {forecastMode === 'year' ? (
                    <select
                      aria-label="Ano da previsão financeira"
                      value={forecastYear}
                      onChange={(e) => setForecastYear(e.target.value)}
                      className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                    >
                      {forecastYears.map((yr) => (
                        <option key={yr} value={yr}>
                          {yr}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  {forecastMode === 'custom' ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <label className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-3)]">
                        De
                        <input
                          type="date"
                          aria-label="Data inicial da previsão financeira"
                          value={forecastFrom}
                          onChange={(e) => setForecastFrom(e.target.value)}
                          className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                        />
                      </label>
                      <label className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-3)]">
                        Até
                        <input
                          type="date"
                          aria-label="Data final da previsão financeira"
                          value={forecastTo}
                          onChange={(e) => setForecastTo(e.target.value)}
                          className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                        />
                      </label>
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3">
                  <div className="text-[10.5px] font-medium text-[var(--ink-3)]">Receitas realizadas</div>
                  <div data-testid="overview-forecast-rec-real" className="num mt-1 text-base font-bold text-[var(--green-ink)]">
                    {formatBrl(forecast.receitasRealizadasCents)}
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3">
                  <div className="text-[10.5px] font-medium text-[var(--ink-3)]">Receitas previstas</div>
                  <div data-testid="overview-forecast-rec-prev" className="num mt-1 text-base font-bold text-[var(--ink)]">
                    {formatBrl(forecast.receitasPrevistasCents)}
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3">
                  <div className="text-[10.5px] font-medium text-[var(--ink-3)]">Custos/Despesas realizados</div>
                  <div data-testid="overview-forecast-pag-real" className="num mt-1 text-base font-bold text-[var(--red-ink)]">
                    {formatBrl(forecast.custosRealizadosCents)}
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3">
                  <div className="text-[10.5px] font-medium text-[var(--ink-3)]">Custos/Despesas previstos</div>
                  <div data-testid="overview-forecast-pag-prev" className="num mt-1 text-base font-bold text-[var(--ink-2)]">
                    {formatBrl(forecast.custosPrevistosCents)}
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--accent-strong)]/45 bg-[var(--accent-soft)] p-3">
                  <div className="text-[10.5px] font-medium text-[var(--ink-2)]">Resultado líquido previsto</div>
                  <div data-testid="overview-forecast-net" className="num mt-1 text-base font-bold text-[var(--ink)]">
                    {formatBrl(forecast.resultadoLiquidoPrevistoCents)}
                  </div>
                  <div className="num mt-0.5 text-[10.5px] font-semibold text-[var(--accent-text)]">
                    Margem prevista: {formatNum(forecast.margemPrevistaPct, 1)}%
                  </div>
                </div>
              </div>
              {forecast.canceledExcludedCount > 0 ? (
                <p className="mt-2 text-[11px] text-[var(--ink-3)]">
                  {forecast.activeCount} título(s) ativo(s) considerado(s) · {forecast.canceledExcludedCount} cancelado(s) excluído(s) do cálculo.
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Barra de atenção operacional no rodapé do Hero com botões Expo Glass */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5 text-xs">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-xl bg-[var(--rail-bg)] text-[var(--rail-ink)]">
              <AlertTriangle className="h-3.5 w-3.5" />
            </span>
            <span className="truncate font-medium text-[var(--ink)]">
              {mainAlertBanner
                ? `${mainAlertBanner.titulo} — ${mainAlertBanner.detalhe}`
                : 'Operação dentro dos prazos e padrões configurados.'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {mainAlertBanner?.targetId ? (
              <GlassView
                glassEffectStyle="dark"
                onClick={() => {
                  if (!mainAlertBanner.targetId) return;
                  if (mainAlertBanner.actionType === 'order' || mainAlertBanner.actionType === 'fiscal') {
                    onOpenOrder(mainAlertBanner.targetId);
                  } else if (mainAlertBanner.actionType === 'finance') {
                    onNavigate('financeiro');
                  } else if (
                    mainAlertBanner.actionType === 'lot' ||
                    mainAlertBanner.actionType === 'purchase' ||
                    mainAlertBanner.actionType === 'asset'
                  ) {
                    onNavigate('almox');
                  } else if (mainAlertBanner.actionType === 'legal' || mainAlertBanner.actionType === 'settings') {
                    onNavigate('ajustes');
                  }
                }}
                className="rounded-full px-3.5 py-1.5 text-[11px] font-semibold"
              >
                Abrir ocorrência
              </GlassView>
            ) : null}
            <GlassView
              glassEffectStyle="regular"
              onClick={onOpenSearch}
              className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-semibold text-[var(--ink)]"
            >
              <Search className="h-3 w-3" />
              Rastrear
            </GlassView>
            <button
              type="button"
              onClick={() => onNavigate('kanban')}
              aria-label="Abrir quadro de fluxo"
              title="Abrir quadro de fluxo"
              className="clay-cta-circle grid h-8 w-8 shrink-0 place-items-center rounded-full"
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </section>
      </div>

      {/* Faixa horizontal compacta "Precisa de você" (sem truncar FIN-... em telas estreitas) */}
      <section
        data-testid="needs-you-strip"
        aria-label="Precisa de você"
        className="studio-panel rounded-[22px] px-3.5 py-2.5 sm:px-4"
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2.5">
          <div className="flex items-center justify-between gap-2 sm:contents">
            <div className="flex shrink-0 items-center gap-2 pr-1">
              <h2 className="text-xs font-bold tracking-wide text-[var(--ink)] uppercase">Precisa de você</h2>
              <span className="expo-glass-lime num grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-bold">
                {queueItems.length}
              </span>
            </div>

            <GlassView
              glassEffectStyle="clear"
              onClick={() => onNavigate('alertas')}
              className="inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold text-[var(--ink-2)] hover:text-[var(--ink)] sm:order-3"
            >
              Abrir fila <ArrowRight className="h-3 w-3" />
            </GlassView>
          </div>

          <div className="flex min-w-0 flex-1 flex-col gap-2 py-0.5 sm:order-2 sm:flex-row sm:items-center sm:overflow-x-auto">
            <AnimatePresence mode="popLayout" initial={false}>
              {queueItems.length === 0 ? (
                <motion.span
                  key="empty-strip"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="text-xs text-[var(--ink-3)]"
                >
                  Nenhuma pendência imediata — {metrics.lateCount} atraso(s) ativo(s).
                </motion.span>
              ) : (
                queueItems.map((item) => {
                  const isApproving = approvingIds.has(item.uid);
                  return (
                    <motion.div
                      key={item.uid}
                      layout={!shouldReduceMotion}
                      initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.96 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95 }}
                      transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                      className={`flex w-full min-w-0 flex-wrap items-center justify-between gap-2 rounded-2xl border px-3 py-2 text-xs sm:w-auto sm:shrink-0 sm:flex-nowrap sm:justify-start sm:rounded-full sm:px-2.5 sm:py-1 ${
                        isApproving
                          ? 'accent-flash border-[var(--accent)] bg-[var(--accent-soft)]'
                          : item.age === 'Crítico'
                            ? 'border-[var(--red)]/35 bg-[var(--red-soft)]/50'
                            : 'border-[var(--line)] bg-[var(--surface-muted)]'
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:flex-none">
                        <Clock className="h-3 w-3 shrink-0 text-[var(--ink-3)]" />
                        <span className="mono shrink-0 font-bold text-[var(--ink)]">{item.code}</span>
                        <span
                          className="min-w-0 flex-1 truncate text-[var(--ink-2)] sm:max-w-[180px] sm:flex-none"
                          title={`${item.title} — ${item.subtitle}`}
                        >
                          {item.title}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isApproving}
                          onClick={() => handleQuickApprove(item)}
                          className="pressable inline-flex h-7 items-center gap-1 rounded-full bg-[var(--rail-bg)] px-2.5 text-[11px] font-semibold text-white disabled:opacity-50 sm:h-6"
                        >
                          {item.kind === 'approve-quote' ? 'Aprovar' : (
                            <>
                              <Check className="h-2.5 w-2.5 text-white" /> Ciente
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSnooze(item)}
                          title={item.kind === 'approve-quote' ? 'Abrir e revisar orçamento' : 'Adiar 1 dia (Esc)'}
                          className="pressable h-7 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-[10.5px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)] sm:h-auto sm:px-2 sm:py-0.5"
                        >
                          {item.kind === 'approve-quote' ? 'Revisar' : 'Adiar'}
                        </button>
                      </div>
                    </motion.div>
                  );
                })
              )}
            </AnimatePresence>
          </div>
        </div>
      </section>

      {/* Andamento dos serviços em largura integral (soma exata das 4 barras + animação rAF) */}
      <section
        data-testid="clay-pipeline-card"
        aria-label="Andamento dos serviços"
        className="studio-panel flex flex-col justify-between rounded-[26px] p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[13px] font-medium text-[var(--ink-2)]">Andamento dos serviços</h2>
            <p className="text-[11px] text-[var(--ink-3)]">
              Distribuição instantânea das ordens por etapa
              {metrics.parkedQuotesCount > 0
                ? ` · ${metrics.parkedQuotesCount} orçamento(s) parado(s) fora do quadro ativo`
                : ''}
            </p>
          </div>
          <span
            data-testid="pipeline-cycle-total"
            className="clay-nav-active-pill num rounded-full px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)]"
          >
            {metrics.pipelineCycleTotal} no ciclo
          </span>
        </div>

        {(() => {
          const maxStage = Math.max(1, ...metrics.pipelineStages.map((s) => s.count));
          return (
            <div className="mt-4 grid grid-cols-4 items-end gap-3 sm:gap-8">
              {metrics.pipelineStages.map((stage) => {
                const pct = stage.count <= 0 ? 0.08 : Math.max(0.18, stage.count / maxStage);
                const scaleVal = barsReady ? pct : 0.06;
                return (
                  <button
                    key={stage.key}
                    type="button"
                    onClick={() => onNavigate('kanban')}
                    className="pressable group flex flex-col items-center gap-2 text-center outline-none"
                  >
                    <span
                      data-testid={`pipeline-stage-count-${stage.key}`}
                      className="num text-base font-medium text-[var(--ink)]"
                    >
                      {stage.count}
                    </span>
                    <span className="clay-pipeline-track relative flex h-[92px] w-7 items-end overflow-hidden rounded-full p-1 sm:w-9">
                      <span
                        data-highlight={stage.highlight ? 'true' : 'false'}
                        className="clay-pipeline-fill block h-full w-full origin-bottom rounded-full"
                        style={{ transform: `scaleY(${scaleVal})` }}
                      />
                    </span>
                    <span className="text-[11px] font-medium text-[var(--ink-3)] transition-colors group-hover:text-[var(--ink)]">
                      {stage.label}
                    </span>
                  </button>
                );
              })}
            </div>
          );
        })()}
      </section>

      {/* Lista de Pedidos Ativos em largura integral */}
      <div className="grid gap-4">
        {/* Workflows / Pedidos Ativos com Sparkbars */}
        <section className="studio-panel rounded-[26px] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              <h2 className="text-[15px] font-semibold text-[var(--ink)]">Pedidos ativos</h2>
              <div className="inline-flex max-w-full flex-wrap rounded-2xl bg-[var(--surface-subtle)] p-0.5 text-[11px] sm:rounded-full">
                {(
                  [
                    ['ativos', 'Ativos', metrics.activeOrders.length],
                    ['pausados', 'Pausados', metrics.paused.length],
                    ['orcamentos', 'Orçamentos', metrics.quotes.length],
                  ] as const
                ).map(([k, label, count]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setListTab(k)}
                    className={`pressable rounded-full px-2.5 py-1 font-medium ${
                      listTab === k ? 'bg-[var(--surface)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                    }`}
                  >
                    {label} <span className="num ml-0.5 opacity-70">{count}</span>
                  </button>
                ))}
              </div>
            </div>

            <GlassView
              glassEffectStyle="clear"
              onClick={() => onNavigate('kanban')}
              className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold text-[var(--ink-2)] hover:text-[var(--ink)]"
            >
              Ver todos <ArrowRight className="h-3 w-3" />
            </GlassView>
          </div>

          {listItems.length > 0 ? (
            <div className="hidden grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-4 border-b border-[var(--line)] pb-2 text-[10px] font-semibold tracking-[0.08em] text-[var(--ink-3)] uppercase sm:grid">
              <span>Fluxo / Ordem</span>
              <span>Progresso da etapa</span>
              <span className="text-right">Status</span>
            </div>
          ) : null}

          <div className="space-y-2">
            {listItems.length === 0 ? (
              <div className="py-10 text-center text-xs text-[var(--ink-3)]">Nenhum pedido nesta lista.</div>
            ) : (
              listItems.map((p) => {
                const cli = db.clientes.find((c) => c.id === p.clienteId)?.nome ?? '—';
                const late = isOrderLate(p);
                const waiting = p.fase === 'qualidade' || p.fase === 'orcamento';
                const filledBars =
                  p.fase === 'orcamento'
                    ? 6
                    : p.fase === 'producao'
                      ? 10 + p.prodEtapa * 3
                      : p.fase === 'qualidade'
                        ? 20
                        : 24;

                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onOpenOrder(p.id)}
                    className="studio-pill-row grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-2xl px-3 py-2.5 text-left sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:gap-4 sm:rounded-full"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="tactile-circle-btn grid h-7 w-7 shrink-0 place-items-center rounded-full text-[var(--ink-2)]">
                        <Layers className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium text-[var(--ink)]">{cli}</div>
                        <div className="mono text-[11px] text-[var(--ink-3)]">
                          {orderCode(p)} · {p.itens.length} item(ns)
                        </div>
                      </div>
                    </div>

                    {/* Matriz de 24 traços verticais (Mullion Neo-Industrial) */}
                    <div className="hidden items-end gap-[2px] sm:flex" aria-hidden="true">
                      {Array.from({ length: 24 }).map((_, idx) => {
                        const isFilled = idx < filledBars;
                        const isWaitingTip = waiting && idx >= filledBars - 3 && idx < filledBars;
                        const isLateTip = late && idx >= filledBars - 2 && idx < filledBars;
                        return (
                          <span
                            key={idx}
                            className={`w-[2.5px] rounded-full ${
                              isLateTip
                                ? 'h-4 bg-[var(--red)]'
                                : isWaitingTip
                                  ? 'h-4 bg-[var(--accent)]'
                                  : isFilled
                                    ? 'h-3.5 bg-[var(--ink)]/80'
                                    : 'h-2.5 bg-[var(--ink)]/14'
                            }`}
                          />
                        );
                      })}
                    </div>

                    <div>
                      {late ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--red-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--red)]">
                          <span className="h-1.5 w-1.5 rounded-full bg-[var(--red)]" />
                          Atrasado
                        </span>
                      ) : waiting ? (
                        <span className="expo-glass-lime inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold">
                          Aguardando você
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface-muted)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--ink-2)]">
                          <span className="h-2 w-2 rounded-full border-2 border-[var(--lime-strong)]" />
                          No prazo
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Barra de progresso semanal (Workspace Studio) */}
          <div className="mt-4 border-t border-[var(--line)] pt-3">
            <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-[var(--ink-3)]">
              <span>Progresso operacional</span>
              <span className="num font-semibold text-[var(--ink)]">
                {metrics.approvedOrders.length - metrics.activeOrders.length} / {Math.max(1, metrics.approvedOrders.length)}
              </span>
            </div>
            <div className="studio-progress-track h-1.5 w-full overflow-hidden rounded-full">
              <div
                className="studio-progress-bar h-full w-full rounded-full"
                style={{
                  transform: `scaleX(${
                    metrics.approvedOrders.length > 0
                      ? Math.min(1, Math.max(0.04, (metrics.approvedOrders.length - metrics.activeOrders.length) / metrics.approvedOrders.length))
                      : 0.04
                  })`,
                }}
              />
            </div>
          </div>
        </section>
      </div>
      {authorizerModal}
    </div>
  );
};
