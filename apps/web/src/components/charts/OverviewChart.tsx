import React, { useEffect, useMemo, useState } from 'react';
import { Calendar } from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import {
  buildOverviewTimeline,
  type CustomDateRange,
  type OverviewPeriod,
  type OverviewTimeline,
} from '../../domain/chartData.js';
import { formatBrl } from '../../domain/money.js';
import type { ErpDatabase } from '../../domain/types.js';

export type ChartMode = 'pipeline';

interface OverviewChartProps {
  db: ErpDatabase;
  period: OverviewPeriod;
  customRange?: CustomDateRange;
  timeline?: OverviewTimeline;
  mode?: ChartMode;
  onModeChange?: (mode: ChartMode) => void;
  onOpenAccounting?: () => void;
}

/**
 * Gráfico único em cápsulas verticais rebaixadas (padrão Pipeline One Clay):
 * - Frost (Claro): destaque laranja degradê fosco
 * - Graphite (Escuro): destaque verde limão degradê fosco
 * Adaptativo para Hoje, 7d, 15d, 30d, 1 ano e Personalizado.
 * A seleção/hover persiste na última barra interagida após o mouse sair.
 */
export const OverviewChart: React.FC<OverviewChartProps> = ({
  db,
  period,
  customRange,
  timeline,
  onOpenAccounting,
}) => {
  const computedSeries = useMemo(
    () => (timeline ? null : buildOverviewTimeline(db, period, customRange)),
    [db, period, customRange, timeline],
  );
  const series = timeline ?? computedSeries ?? buildOverviewTimeline(db, period, customRange);
  const maxRevenueCents = useMemo(
    () => Math.max(1, ...series.buckets.map((b) => b.revenueCents)),
    [series.buckets],
  );

  const count = Math.max(1, series.buckets.length);
  const seriesKey = `${period}:${series.periodLabel}:${series.buckets.length}`;
  const defaultIdx = Math.min(Math.max(0, series.peakIndex), count - 1);

  const shouldReduceMotion = useReducedMotion();
  const [selection, setSelection] = useState<{ key: string; idx: number }>(() => ({
    key: seriesKey,
    idx: defaultIdx,
  }));
  const [readyKey, setReadyKey] = useState<string>(() => (shouldReduceMotion ? seriesKey : ''));
  const barsReady = Boolean(shouldReduceMotion) || readyKey === seriesKey;

  useEffect(() => {
    if (shouldReduceMotion) return;
    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setReadyKey(seriesKey);
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [seriesKey, shouldReduceMotion]);

  const rawSelectedIdx = selection.key === seriesKey ? selection.idx : defaultIdx;
  const focusIdx = Math.min(Math.max(0, rawSelectedIdx), count - 1);
  const activeBucket = series.buckets[focusIdx] ?? series.buckets[0];
  const labelStep = count > 24 ? 5 : count > 14 ? 3 : count > 10 ? 2 : 1;
  const isCompact = count > 16;

  const selectBar = (idx: number) => {
    const clamped = Math.min(Math.max(0, idx), count - 1);
    setSelection({ key: seriesKey, idx: clamped });
  };

  return (
    <div className="relative flex h-full flex-col gap-3">
      {/* Cabeçalho limpo com período datado e resumo do recorte */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] font-medium text-[var(--ink-2)] xl:text-xs">
          <button
            type="button"
            onClick={onOpenAccounting}
            className="clay-nav-active-pill pressable inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold text-[var(--ink)]"
          >
            <Calendar className="h-3.5 w-3.5 text-[var(--accent-text)]" />
            {series.periodLabel}
          </button>
          <span className="num font-semibold text-[var(--ink)]">
            {formatBrl(series.totalRevenueCents)}
          </span>
          <span className="text-[var(--ink-3)]">
            · Adesivos aplicados: <strong className="num text-[var(--ink)]">{formatBrl(series.accounting.consumoAdesivosCents)}</strong>
            {series.accounting.comprasAdesivosCents > 0
              ? ` · Compras: ${formatBrl(series.accounting.comprasAdesivosCents)}`
              : ''}
          </span>
          <span className="text-[var(--ink-3)]">· {series.totalOrders} aprovado(s)</span>
        </div>
      </div>

      {/* Barras verticais em cápsulas rebaixadas (padrão Pipeline) */}
      <div
        data-testid="overview-chart-canvas"
        data-chart-mode="pipeline"
        className="relative flex min-h-[260px] w-full flex-1 flex-col justify-end pt-12"
      >
        <div
          data-testid="chart-pipeline-bars"
          className={`flex min-h-[240px] w-full flex-1 items-end justify-between ${
            isCompact ? 'min-w-[520px] gap-1 sm:gap-1.5' : 'gap-2 sm:gap-4'
          }`}
        >
          {series.buckets.map((bucket, idx) => {
            const isFocus = idx === focusIdx;
            const isHighlight = isFocus && bucket.revenueCents > 0;
            const ratio =
              bucket.revenueCents <= 0
                ? 0.08
                : Math.max(0.18, Math.min(1, bucket.revenueCents / maxRevenueCents));
            const showLabel = !isCompact || idx === 0 || idx === count - 1 || idx % labelStep === 0;
            const pillAlignKey = idx === 0 ? 'left' : idx === count - 1 ? 'right' : 'center';
            const pillAlign =
              pillAlignKey === 'left'
                ? 'left-0 translate-x-0'
                : pillAlignKey === 'right'
                  ? 'right-0 translate-x-0'
                  : 'left-1/2 -translate-x-1/2';

            return (
              <div
                key={bucket.key}
                data-testid="overview-pipeline-bar"
                data-selected={isFocus ? 'true' : 'false'}
                tabIndex={0}
                role="group"
                aria-label={`${bucket.fullRangeLabel}: ${bucket.count} pedido(s), ${formatBrl(bucket.revenueCents)}`}
                onMouseEnter={() => selectBar(idx)}
                onFocus={() => selectBar(idx)}
                onClick={() => selectBar(idx)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    selectBar(idx);
                  }
                }}
                className="group relative flex h-full min-w-0 flex-1 cursor-pointer flex-col items-center justify-end gap-2 outline-none"
              >
                {isFocus ? (
                  <>
                    <div
                      data-testid="overview-chart-tooltip"
                      data-align={pillAlignKey}
                      data-bucket-idx={idx}
                      className={`clay-nav-active-pill pointer-events-none absolute bottom-[calc(100%+8px)] z-20 rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap text-[var(--ink)] transition-transform duration-150 motion-reduce:transition-none ${pillAlign}`}
                    >
                      {bucket.dateLabel} ·{' '}
                      <span className="num text-[var(--accent-text)]">{formatBrl(bucket.revenueCents)}</span>
                    </div>
                    <span
                      data-testid="overview-chart-caret"
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-[calc(100%+4px)] left-1/2 z-10 h-2 w-2 -translate-x-1/2 rotate-45 border-r border-b border-[var(--line-strong)] bg-[var(--surface)]"
                    />
                  </>
                ) : null}

                {!isCompact ? (
                  <span
                    className={`num text-[11px] font-medium transition-colors ${
                      isFocus ? 'font-semibold text-[var(--ink)]' : 'text-[var(--ink-2)] group-hover:text-[var(--ink)]'
                    }`}
                  >
                    {bucket.count}
                  </span>
                ) : null}

                <span
                  className={`clay-pipeline-track relative flex min-h-0 flex-1 items-end overflow-hidden rounded-full ${
                    isCompact ? 'w-full max-w-[18px] p-0.5' : 'w-8 max-w-full p-1 sm:w-9'
                  }`}
                >
                  <span
                    data-highlight={isHighlight ? 'true' : 'false'}
                    className="clay-pipeline-fill block h-full w-full origin-bottom rounded-full"
                    style={{ transform: `scaleY(${barsReady ? ratio : 0.06})` }}
                  />
                </span>

                <span
                  className={`num max-w-full truncate text-[10.5px] font-medium ${
                    isFocus ? 'font-semibold text-[var(--ink)]' : 'text-[var(--ink-3)]'
                  } ${showLabel ? '' : 'opacity-0'}`}
                >
                  {bucket.dateLabel}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Rodapé explicativo com data e valor exato da barra selecionada */}
      {activeBucket ? (
        <div
          data-testid="overview-chart-footer"
          className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--surface-muted)] px-3 py-2 text-xs"
        >
          <span className="min-w-0 font-medium text-[var(--ink-2)]">
            <strong className="text-[var(--ink)]">{activeBucket.fullRangeLabel}:</strong>{' '}
            {activeBucket.count} {activeBucket.count === 1 ? 'pedido' : 'pedidos'}
            {activeBucket.orderCodes.length > 0 ? ` (${activeBucket.orderCodes.slice(0, 3).join(', ')})` : ''}
          </span>
          <span className="num shrink-0 font-bold text-[var(--ink)]">{formatBrl(activeBucket.revenueCents)}</span>
        </div>
      ) : null}
    </div>
  );
};
