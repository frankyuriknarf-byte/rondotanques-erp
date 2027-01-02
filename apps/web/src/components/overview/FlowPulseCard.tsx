import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  History,
  RotateCcw,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { todayIso } from '../../domain/dates.js';
import {
  createDefaultFlowPulseQuery,
  evaluateFlowPulse,
  shiftFlowPulseMonth,
  type FlowPulsePeriodMode,
  type FlowPulseQuery,
  type FlowPulseVerdict,
} from '../../domain/flowPulse.js';
import { formatBrl, formatNum } from '../../domain/money.js';
import type { AlertItem, ErpDatabase } from '../../domain/types.js';
import { ClayRadialGauge, type ClayRadialGaugeTone } from '../charts/ClayRadialGauge.js';

interface FlowPulseCardProps {
  db: ErpDatabase;
  alerts: AlertItem[];
  onNavigate: (tab: string) => void;
}

const MODE_OPTIONS: ReadonlyArray<{ id: FlowPulsePeriodMode; label: string }> = [
  { id: 'day', label: 'Dia' },
  { id: 'month', label: 'Mês' },
  { id: 'year', label: 'Ano' },
  { id: 'range', label: 'Período' },
];

function verdictBadgeClasses(verdict: FlowPulseVerdict): string {
  if (verdict === 'good') {
    return 'border-[var(--accent)]/45 bg-[var(--accent-soft)] text-[var(--accent-text)]';
  }
  if (verdict === 'attention') {
    return 'border-amber-600/45 bg-amber-500/15 text-amber-800 dark:text-amber-300';
  }
  if (verdict === 'risk') {
    return 'border-[var(--red)]/45 bg-[var(--red-soft)] text-[var(--red-ink)]';
  }
  return 'border-[var(--line)] bg-[var(--surface-muted)] text-[var(--ink-3)]';
}

function gaugeToneFromVerdict(verdict: FlowPulseVerdict): ClayRadialGaugeTone {
  if (verdict === 'good') return 'good';
  if (verdict === 'attention') return 'attention';
  if (verdict === 'risk') return 'risk';
  return 'muted';
}

function formatDeltaPill(delta: number | null, suffix = '%'): string | null {
  if (delta === null) return null;
  const sign = delta > 0 ? '+' : '';
  return `${sign}${formatNum(delta, 0)}${suffix}`;
}

export const FlowPulseCard: React.FC<FlowPulseCardProps> = ({ db, alerts, onNavigate }) => {
  const shouldReduceMotion = useReducedMotion();
  const today = todayIso();

  const [query, setQuery] = useState<FlowPulseQuery>(() => createDefaultFlowPulseQuery(today));
  const [kpiSlide, setKpiSlide] = useState(0);
  const [showAllSignals, setShowAllSignals] = useState(false);

  const availableYears = useMemo(() => {
    const curYr = Number(today.slice(0, 4)) || 2026;
    const set = new Set<string>([String(curYr - 1), String(curYr)]);
    for (const p of db.pedidos) {
      const y = new Date(p.aprovadoEm ?? p.criado).getFullYear();
      if (y >= 2020 && y <= curYr + 1) set.add(String(y));
    }
    for (const f of db.financeiro) {
      const y = (f.pago && f.pagoEm ? f.pagoEm : f.vencimento).slice(0, 4);
      if (/^\d{4}$/.test(y)) set.add(y);
    }
    return [...set].sort((a, b) => b.localeCompare(a));
  }, [db.financeiro, db.pedidos, today]);

  const pulse = useMemo(() => {
    const critical = alerts.filter((a) => a.sev === 'critico').length;
    return evaluateFlowPulse(db, query, today, { total: alerts.length, critical });
  }, [alerts, db, query, today]);

  const slides = useMemo(() => {
    const flowPct =
      pulse.createdCount > 0
        ? Math.min(100, Math.round((pulse.approvedCount / Math.max(1, pulse.createdCount)) * 100))
        : pulse.approvedCount > 0
          ? 100
          : 0;
    const marginTone: ClayRadialGaugeTone =
      pulse.approvedCount === 0
        ? 'muted'
        : pulse.weightedMarginPct < 0
          ? 'risk'
          : pulse.weightedMarginPct < pulse.targetMarginPct
            ? 'attention'
            : 'good';
    const pendingTone: ClayRadialGaugeTone =
      pulse.lateCount > 0 || pulse.overdueReceivableCount > 0
        ? 'risk'
        : pulse.parkedCount > 0 || pulse.nfPendingCount > 0
          ? 'attention'
          : pulse.hasData
            ? 'good'
            : 'muted';
    const mensalPct =
      pulse.revenueReceivedCents + pulse.revenueForecastCents > 0
        ? Math.max(
            0,
            Math.min(
              100,
              Math.round(
                ((pulse.revenueReceivedCents +
                  pulse.revenueForecastCents -
                  (pulse.costsPaidCents + pulse.costsForecastCents)) /
                  (pulse.revenueReceivedCents + pulse.revenueForecastCents)) *
                  100,
              ),
            ),
          )
        : 0;
    const netFinanceCents =
      pulse.revenueReceivedCents +
      pulse.revenueForecastCents -
      (pulse.costsPaidCents + pulse.costsForecastCents);

    return [
      {
        id: 'fluxo',
        title: 'Pedidos no fluxo',
        percent: pulse.hasData ? flowPct : 0,
        tone: pulse.hasData ? gaugeToneFromVerdict(pulse.verdict) : ('muted' as const),
        valueLabel: String(pulse.approvedCount),
        caption: pulse.approvedCount === 1 ? 'aprovado' : 'aprovados',
        badge: formatBrl(pulse.revenueApprovedCents),
        badgeCaption: pulse.meta.shortLabel,
        delta: pulse.hasData ? pulse.revenueDeltaPct : null,
        rows: [
          { label: 'Em produção / entrega', value: String(pulse.activeCount) },
          { label: 'Orçamentos no período', value: String(pulse.openQuotesCount) },
          { label: 'Concluídos no período', value: String(pulse.concludedCount) },
        ],
      },
      {
        id: 'aprovacao',
        title: 'Taxa de aprovação',
        percent: Math.round(pulse.approvalRatePct),
        tone:
          !pulse.hasData
            ? ('muted' as const)
            : pulse.approvalRatePct >= 60
              ? ('good' as const)
              : pulse.approvalRatePct >= 35
                ? ('attention' as const)
                : ('risk' as const),
        valueLabel: `${formatNum(pulse.approvalRatePct, 0)}%`,
        caption: 'aprovados',
        badge: `${pulse.approvedCount}/${Math.max(0, pulse.createdCount)}`,
        badgeCaption: 'aprov. / criados',
        delta: pulse.hasData ? pulse.ordersDeltaPct : null,
        rows: [
          { label: 'Criados no período', value: String(pulse.createdCount) },
          { label: 'Perdidos / cancelados', value: String(pulse.canceledOrLostCount) },
          { label: 'Período anterior', value: `${pulse.prevApprovedCount} aprov.` },
        ],
      },
      {
        id: 'mensal',
        title: 'Receitas e custos',
        percent: mensalPct,
        tone:
          !pulse.hasData
            ? ('muted' as const)
            : netFinanceCents < 0
              ? ('risk' as const)
              : ('accent' as const),
        valueLabel: `${mensalPct}%`,
        caption: 'sobra líq.',
        badge: formatBrl(netFinanceCents),
        badgeCaption: pulse.meta.label,
        delta: pulse.hasData ? pulse.revenueDeltaPct : null,
        rows: [
          { label: 'Recebido / previsto', value: `${formatBrl(pulse.revenueReceivedCents)} / ${formatBrl(pulse.revenueForecastCents)}` },
          { label: 'Pago / a pagar', value: `${formatBrl(pulse.costsPaidCents)} / ${formatBrl(pulse.costsForecastCents)}` },
          { label: 'Recebimentos vencidos', value: formatBrl(pulse.overdueReceivableCents) },
        ],
      },
      {
        id: 'margem',
        title: 'Margem de lucro real',
        percent: Math.max(0, Math.min(100, Math.round(pulse.weightedMarginPct))),
        tone: marginTone,
        valueLabel: `${formatNum(pulse.weightedMarginPct, 0)}%`,
        caption: `meta ${formatNum(pulse.targetMarginPct, 0)}%`,
        badge: formatBrl(pulse.netProfitCents),
        badgeCaption: 'lucro estimado',
        delta: pulse.marginDeltaPts,
        deltaSuffix: ' pp',
        rows: [
          { label: 'Margem média (OS)', value: `${formatNum(pulse.avgMarginPct, 1)}%` },
          { label: 'Ticket médio', value: formatBrl(pulse.ticketMedioCents) },
          { label: 'Meta mínima', value: `${formatNum(pulse.targetMarginPct, 0)}%` },
        ],
      },
      {
        id: 'pendencias',
        title: 'Prazos e pendências',
        percent: pulse.activeCount > 0 ? pulse.onTimePct : pulse.hasData ? 100 : 0,
        tone: pendingTone,
        valueLabel: `${pulse.activeCount > 0 ? pulse.onTimePct : pulse.hasData ? 100 : 0}%`,
        caption: 'no prazo',
        badge: `${pulse.badSignals.length} atenção`,
        badgeCaption: `${pulse.criticalAlertsCount} crítico(s)`,
        delta: null,
        rows: [
          { label: 'Atrasados / parados 3d+', value: `${pulse.lateCount} / ${pulse.parkedCount}` },
          { label: 'Notas pendentes', value: String(pulse.nfPendingCount) },
          { label: 'Contas venc. (rec./pag.)', value: `${pulse.overdueReceivableCount} / ${pulse.overduePayableCount}` },
        ],
      },
    ];
  }, [pulse]);

  const safeSlideIdx = kpiSlide % slides.length;
  const activeSlide = slides[safeSlideIdx] ?? slides[0];
  const visibleSignals = showAllSignals ? pulse.signals : pulse.signals.slice(0, 2);
  const maxTrendRev = Math.max(1, ...pulse.trend.map((t) => Math.max(t.revenueCents, t.ordersCount * 100)));
  const maxFinBar = Math.max(
    1,
    pulse.revenueReceivedCents + pulse.revenueForecastCents,
    pulse.costsPaidCents + pulse.costsForecastCents,
  );
  const maxCompareRev = Math.max(1, pulse.revenueApprovedCents, pulse.prevRevenueCents);
  const deltaLabel = activeSlide ? formatDeltaPill(activeSlide.delta, activeSlide.deltaSuffix ?? '%') : null;

  const goCurrentMonth = () => {
    setQuery(createDefaultFlowPulseQuery(today));
  };

  const goPreviousMonth = () => {
    setQuery((prev) => ({
      ...prev,
      mode: 'month',
      monthYm: shiftFlowPulseMonth(prev.mode === 'month' ? prev.monthYm : today.slice(0, 7), -1),
    }));
  };

  return (
    <div className="flex min-w-0 flex-col justify-between border-b border-[var(--line)] pb-4 lg:border-r lg:border-b-0 lg:pr-6 lg:pb-0">
      <div>
        {/* Cabeçalho */}
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[13px] font-medium text-[var(--ink-2)]">
            {activeSlide?.title ?? 'Pedidos no fluxo'}
          </span>
          <span className="clay-nav-active-pill inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]">
            {pulse.meta.isHistorical ? (
              <>
                <History className="h-3 w-3 text-[var(--ink-3)]" />
                Histórico
              </>
            ) : (
              <>
                <Sparkles className="h-3 w-3 text-[var(--accent-text)]" />
                Tempo real
              </>
            )}
          </span>
        </div>

        {/* Autonomia de período: Dia · Mês · Ano · Período (padrão = mês atual com reinício automático) */}
        <div
          className="mt-2.5 grid grid-cols-4 gap-1 rounded-full border border-[var(--line)] bg-[var(--surface-recessed)] p-1"
          role="group"
          aria-label="Período do indicador principal"
        >
          {MODE_OPTIONS.map((opt) => {
            const active = query.mode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`pulse-mode-${opt.id}`}
                aria-pressed={active}
                onClick={() => setQuery((prev) => ({ ...prev, mode: opt.id }))}
                className={`pressable min-h-[28px] rounded-full px-1.5 text-[10.5px] font-semibold transition-colors ${
                  active
                    ? 'bg-[var(--surface)] text-[var(--ink)] shadow-[0_2px_6px_-2px_rgba(14,14,16,0.16)]'
                    : 'text-[var(--ink-3)] hover:text-[var(--ink)]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {/* Seletor dinâmico da janela escolhida */}
        <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5">
          {query.mode === 'month' ? (
            <div className="flex w-full min-w-0 items-center gap-1">
              <button
                type="button"
                data-testid="pulse-prev-month"
                aria-label="Mês anterior"
                onClick={() =>
                  setQuery((prev) => ({ ...prev, monthYm: shiftFlowPulseMonth(prev.monthYm, -1) }))
                }
                className="tactile-circle-btn grid h-10 w-10 shrink-0 place-items-center rounded-full sm:h-7 sm:w-7"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <input
                type="month"
                data-testid="pulse-month-input"
                aria-label="Selecionar mês do indicador"
                value={query.monthYm}
                onChange={(e) => {
                  if (e.target.value) setQuery((prev) => ({ ...prev, monthYm: e.target.value }));
                }}
                className="h-7 min-w-0 flex-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 text-center text-[11px] font-medium text-[var(--ink)]"
              />
              <button
                type="button"
                data-testid="pulse-next-month"
                aria-label="Próximo mês"
                onClick={() =>
                  setQuery((prev) => ({ ...prev, monthYm: shiftFlowPulseMonth(prev.monthYm, 1) }))
                }
                className="tactile-circle-btn grid h-10 w-10 shrink-0 place-items-center rounded-full sm:h-7 sm:w-7"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : null}

          {query.mode === 'day' ? (
            <input
              type="date"
              data-testid="pulse-day-input"
              aria-label="Selecionar dia do indicador"
              value={query.dayIso}
              onChange={(e) => {
                if (e.target.value) setQuery((prev) => ({ ...prev, dayIso: e.target.value }));
              }}
              className="h-7 w-full min-w-0 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 text-[11px] font-medium text-[var(--ink)]"
            />
          ) : null}

          {query.mode === 'year' ? (
            <select
              data-testid="pulse-year-select"
              aria-label="Selecionar ano do indicador"
              value={query.year}
              onChange={(e) => setQuery((prev) => ({ ...prev, year: e.target.value }))}
              className="h-7 w-full min-w-0 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 text-[11px] font-medium text-[var(--ink)]"
            >
              {availableYears.map((yr) => (
                <option key={yr} value={yr}>
                  Ano {yr}
                </option>
              ))}
            </select>
          ) : null}

          {query.mode === 'range' ? (
            <div className="grid w-full grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-1">
              <input
                type="date"
                data-testid="pulse-from-input"
                aria-label="Data inicial do indicador"
                value={query.fromIso}
                onChange={(e) => {
                  if (e.target.value) setQuery((prev) => ({ ...prev, fromIso: e.target.value }));
                }}
                className="h-7 w-full min-w-0 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2 text-[10.5px] font-medium text-[var(--ink)]"
              />
              <input
                type="date"
                data-testid="pulse-to-input"
                aria-label="Data final do indicador"
                value={query.toIso}
                onChange={(e) => {
                  if (e.target.value) setQuery((prev) => ({ ...prev, toIso: e.target.value }));
                }}
                className="h-7 w-full min-w-0 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2 text-[10.5px] font-medium text-[var(--ink)]"
              />
            </div>
          ) : null}
        </div>

        {/* Status de reinício mensal automático + atalho de histórico */}
        <div className="mt-2.5 flex items-center justify-between gap-2 text-[10.5px] text-[var(--ink-3)]">
          <span data-testid="pulse-reset-label" className="truncate">
            {pulse.meta.isCurrentMonth
              ? `Reinicia em ${pulse.meta.resetDateBr} (${pulse.meta.daysUntilReset}d)`
              : `Janela: ${pulse.meta.shortLabel}`}
          </span>
          {pulse.meta.isCurrentMonth ? (
            <button
              type="button"
              data-testid="pulse-open-history"
              onClick={goPreviousMonth}
              className="shrink-0 font-semibold text-[var(--accent-text)] hover:underline"
            >
              Ver anterior
            </button>
          ) : (
            <button
              type="button"
              data-testid="pulse-back-current"
              onClick={goCurrentMonth}
              className="inline-flex shrink-0 items-center gap-1 font-semibold text-[var(--accent-text)] hover:underline"
            >
              <RotateCcw className="h-2.5 w-2.5" />
              Mês atual
            </button>
          )}
        </div>

        {/* Veredito inteligente: "Estamos indo bem?" */}
        <div
          data-testid="pulse-verdict-banner"
          data-verdict={pulse.verdict}
          className={`mt-2.5 rounded-2xl border px-3 py-2 text-[11px] ${verdictBadgeClasses(pulse.verdict)}`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex min-w-0 items-center gap-1.5 font-bold">
              {pulse.verdict === 'good' ? (
                <TrendingUp className="h-3.5 w-3.5 shrink-0" />
              ) : pulse.verdict === 'risk' ? (
                <TrendingDown className="h-3.5 w-3.5 shrink-0" />
              ) : pulse.verdict === 'empty' ? (
                <Clock className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="truncate">{pulse.headline}</span>
            </span>
            {pulse.hasData ? (
              <span className="num shrink-0 rounded-full bg-black/5 px-1.5 py-0.5 text-[10px] font-bold dark:bg-white/10">
                {pulse.score}/100
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 leading-snug text-[var(--ink-2)]">{pulse.summary}</p>
        </div>

        {/* Dial radial + gráficos dinâmicos por aba */}
        <div className="lunar-dot-display mt-2.5 flex flex-col items-center rounded-2xl p-3">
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
                  tone={activeSlide.tone}
                  valueLabel={activeSlide.valueLabel}
                  caption={activeSlide.caption}
                  ariaLabel={`${activeSlide.title}: ${activeSlide.valueLabel} ${activeSlide.caption}`}
                />

                <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                  <span className="expo-glass-lime num inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold">
                    {activeSlide.delta !== null && activeSlide.delta < 0 ? (
                      <ArrowDownRight className="h-3 w-3" />
                    ) : (
                      <ArrowUpRight className="h-3 w-3" />
                    )}
                    {activeSlide.badge}
                  </span>
                  {deltaLabel ? (
                    <span
                      className={`num rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        (activeSlide.delta ?? 0) >= 0
                          ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                          : 'bg-[var(--red-soft)] text-[var(--red-ink)]'
                      }`}
                    >
                      {deltaLabel}
                    </span>
                  ) : (
                    <span className="text-[11px] text-[var(--ink-3)]">{activeSlide.badgeCaption}</span>
                  )}
                </div>

                {/* Gráfico dinâmico contextual (muda conforme novos serviços entram) */}
                {activeSlide.id === 'fluxo' && pulse.trend.length > 0 ? (
                  <div className="mt-3 w-full" data-testid="pulse-trend-bars">
                    <div className="flex h-11 items-end gap-1 rounded-xl bg-[var(--surface-recessed)]/70 px-2 pt-2 pb-1">
                      {pulse.trend.map((pt) => {
                        const weight = Math.max(pt.revenueCents, pt.ordersCount * 100);
                        const hPct = weight > 0 ? Math.max(16, Math.round((weight / maxTrendRev) * 100)) : 8;
                        return (
                          <div
                            key={pt.key}
                            title={`${pt.label}: ${pt.ordersCount} serv. · ${formatBrl(pt.revenueCents)}`}
                            className="flex h-full min-w-0 flex-1 flex-col items-center justify-end"
                          >
                            <span
                              style={{ height: `${hPct}%` }}
                              className={`w-full max-w-[14px] rounded-full transition-[height,background-color] duration-300 motion-reduce:transition-none ${
                                pt.isPeak
                                  ? 'bg-[var(--accent)] shadow-[0_0_8px_var(--accent-glow)]'
                                  : weight > 0
                                    ? 'bg-[var(--ink-2)]/55'
                                    : 'bg-[var(--ink-mark)]/22'
                              }`}
                            />
                          </div>
                        );
                      })}
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2 text-[9.5px] text-[var(--ink-3)]">
                      <span className="shrink-0">{pulse.trend[0]?.label}</span>
                      <span className="min-w-0 truncate text-center">
                        {pulse.serviceMix[0]
                          ? `${pulse.serviceMix[0].label} (${pulse.serviceMix[0].sharePct}%)`
                          : `${pulse.approvedCount} serv. no período`}
                      </span>
                      <span className="shrink-0">{pulse.trend[pulse.trend.length - 1]?.label}</span>
                    </div>
                  </div>
                ) : null}

                {activeSlide.id === 'aprovacao' ? (
                  <div className="mt-3 w-full space-y-1.5" data-testid="pulse-compare-bars">
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10px] text-[var(--ink-3)]">
                      <span>Atual ({formatBrl(pulse.revenueApprovedCents)})</span>
                      <span>Ant. ({formatBrl(pulse.prevRevenueCents)})</span>
                    </div>
                    <div className="space-y-1">
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-recessed)]">
                        <div
                          className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300 motion-reduce:transition-none"
                          style={{
                            width: `${pulse.revenueApprovedCents > 0 ? Math.max(8, Math.round((pulse.revenueApprovedCents / maxCompareRev) * 100)) : 0}%`,
                          }}
                        />
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-recessed)]">
                        <div
                          className="h-full rounded-full bg-[var(--ink-mark)]/55 transition-[width] duration-300 motion-reduce:transition-none"
                          style={{
                            width: `${pulse.prevRevenueCents > 0 ? Math.max(6, Math.round((pulse.prevRevenueCents / maxCompareRev) * 100)) : 0}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                ) : null}

                {activeSlide.id === 'mensal' ? (
                  <div className="mt-3 w-full space-y-1.5" data-testid="pulse-finance-bars">
                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px] text-[var(--ink-3)]">
                        <span>Receitas</span>
                        <span className="num font-semibold text-[var(--ink)]">
                          {formatBrl(pulse.revenueReceivedCents + pulse.revenueForecastCents)}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-recessed)]">
                        <div
                          className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300 motion-reduce:transition-none"
                          style={{
                            width: `${Math.round(((pulse.revenueReceivedCents + pulse.revenueForecastCents) / maxFinBar) * 100)}%`,
                          }}
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px] text-[var(--ink-3)]">
                        <span>Custos</span>
                        <span className="num font-semibold text-[var(--ink)]">
                          {formatBrl(pulse.costsPaidCents + pulse.costsForecastCents)}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-recessed)]">
                        <div
                          className="h-full rounded-full bg-[var(--red)]/75 transition-[width] duration-300 motion-reduce:transition-none"
                          style={{
                            width: `${Math.round(((pulse.costsPaidCents + pulse.costsForecastCents) / maxFinBar) * 100)}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                ) : null}

                {activeSlide.id === 'margem' ? (
                  <div className="mt-3 w-full" data-testid="pulse-margin-track">
                    <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-recessed)]">
                      <div
                        className={`h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none ${
                          pulse.weightedMarginPct < 0
                            ? 'bg-[var(--red)]'
                            : pulse.weightedMarginPct < pulse.targetMarginPct
                              ? 'bg-amber-500'
                              : 'bg-[var(--accent)]'
                        }`}
                        style={{
                          width: `${Math.max(0, Math.min(100, Math.round(pulse.weightedMarginPct)))}%`,
                        }}
                      />
                      <span
                        title={`Meta mínima: ${pulse.targetMarginPct}%`}
                        aria-hidden="true"
                        className="absolute inset-y-0 w-0.5 bg-[var(--ink)]"
                        style={{ left: `${Math.max(2, Math.min(98, pulse.targetMarginPct))}%` }}
                      />
                    </div>
                    <div className="mt-1 flex justify-between text-[9.5px] text-[var(--ink-3)]">
                      <span>0%</span>
                      <span>Meta {formatNum(pulse.targetMarginPct, 0)}%</span>
                      <span>100%</span>
                    </div>
                  </div>
                ) : null}

                {activeSlide.id === 'pendencias' ? (
                  <div className="mt-3 grid w-full grid-cols-2 gap-1.5 text-[10.5px]">
                    <button
                      type="button"
                      onClick={() => onNavigate('kanban')}
                      className="pressable rounded-xl border border-[var(--line)] bg-[var(--surface)]/85 px-2 py-1 text-left hover:border-[var(--accent)]/50"
                    >
                      <span className="block text-[var(--ink-3)]">Atrasos / 3d+</span>
                      <strong className="num text-[var(--ink)]">
                        {pulse.lateCount} / {pulse.parkedCount}
                      </strong>
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('financeiro')}
                      className="pressable rounded-xl border border-[var(--line)] bg-[var(--surface)]/85 px-2 py-1 text-left hover:border-[var(--accent)]/50"
                    >
                      <span className="block text-[var(--ink-3)]">Venc. a rec.</span>
                      <strong className="num text-[var(--ink)]">{pulse.overdueReceivableCount}</strong>
                    </button>
                  </div>
                ) : null}
              </motion.div>
            ) : null}
          </AnimatePresence>

          {/* Pontos de navegação entre abas do dial */}
          <div className="mt-3.5 flex w-full items-center justify-between gap-2 border-t border-[var(--line)] pt-2.5">
            <button
              type="button"
              aria-label="Métrica anterior"
              onClick={() => setKpiSlide((prev) => (prev - 1 + slides.length) % slides.length)}
              className="tactile-circle-btn grid h-7 w-7 place-items-center rounded-full"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <div className="flex items-center gap-1.5" role="group" aria-label="Alternar indicador principal">
              {slides.map((slide, idx) => {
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
              onClick={() => setKpiSlide((prev) => (prev + 1) % slides.length)}
              className="tactile-circle-btn grid h-7 w-7 place-items-center rounded-full"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Linhas sintéticas da métrica ativa */}
      <dl className="mt-3 space-y-1.5 border-t border-[var(--line)] pt-2.5 text-xs">
        {(activeSlide?.rows ?? []).map((row) => (
          <div key={row.label} className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
            <dt className="text-[var(--ink-3)]">{row.label}</dt>
            <dd className="num ml-auto text-right font-semibold text-[var(--ink)]">{row.value}</dd>
          </div>
        ))}
      </dl>

      {/* Alertas inteligentes: coisas boas e ruins */}
      {pulse.signals.length > 0 ? (
        <div className="mt-2.5 border-t border-[var(--line)] pt-2.5" data-testid="pulse-signals-list">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1 text-[10.5px]">
            <span className="font-semibold tracking-wide text-[var(--ink-3)] uppercase">
              Sinais do algoritmo
            </span>
            <span className="num text-[var(--ink-3)]">
              <strong className="text-[var(--accent-text)]">+{pulse.goodSignals.length}</strong> ·{' '}
              <strong className={pulse.badSignals.length > 0 ? 'text-[var(--red-ink)]' : 'text-[var(--ink-2)]'}>
                {pulse.badSignals.length} alerta(s)
              </strong>
            </span>
          </div>
          <ul className="space-y-1.5">
            {visibleSignals.map((sig) => (
              <li key={sig.id}>
                <button
                  type="button"
                  data-testid={`pulse-signal-${sig.id}`}
                  onClick={() => {
                    if (sig.actionTab) onNavigate(sig.actionTab);
                  }}
                  className={`pressable flex w-full items-start gap-2 rounded-xl border px-2.5 py-2 text-left transition-colors ${
                    sig.kind === 'good'
                      ? 'border-[var(--accent)]/25 bg-[var(--accent-soft)]/55 hover:border-[var(--accent)]/55'
                      : 'border-[var(--red)]/25 bg-[var(--red-soft)]/55 hover:border-[var(--red)]/55'
                  }`}
                >
                  {sig.kind === 'good' ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--red-ink)]" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[11px] font-semibold text-[var(--ink)]">
                      {sig.title}
                    </span>
                    <span className="block text-[10.5px] leading-snug text-[var(--ink-2)]">
                      {sig.detail}
                    </span>
                  </span>
                  {sig.actionTab ? (
                    <ArrowRight className="h-3 w-3 shrink-0 self-center text-[var(--ink-3)]" />
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
          {pulse.signals.length > 2 ? (
            <button
              type="button"
              onClick={() => setShowAllSignals((v) => !v)}
              className="mt-1.5 w-full rounded-full py-1 text-center text-[10.5px] font-semibold text-[var(--accent-text)] hover:underline"
            >
              {showAllSignals ? 'Recolher sinais' : `Ver todos (${pulse.signals.length})`}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
