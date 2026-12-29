import React, { useMemo, useState } from 'react';
import { Calendar } from 'lucide-react';
import {
  buildOverviewTimeline,
  type CustomDateRange,
  type OverviewPeriod,
  type OverviewTimeline,
} from '../../domain/chartData.js';
import { formatBrl } from '../../domain/money.js';
import type { ErpDatabase } from '../../domain/types.js';

export type ChartMode = 'spline';

interface OverviewChartProps {
  db: ErpDatabase;
  period: OverviewPeriod;
  customRange?: CustomDateRange;
  timeline?: OverviewTimeline;
  mode?: ChartMode;
  onModeChange?: (mode: ChartMode) => void;
  onOpenAccounting?: () => void;
}

function buildSmoothSplinePath(pts: ReadonlyArray<{ x: number; y: number }>): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0]?.x.toFixed(2) ?? 0} ${pts[0]?.y.toFixed(2) ?? 0}`;
  const parts: string[] = [`M ${pts[0]?.x.toFixed(2) ?? 0} ${pts[0]?.y.toFixed(2) ?? 0}`];
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[Math.max(0, i - 1)] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)] ?? p2;
    if (!p0 || !p1 || !p2 || !p3) continue;
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    parts.push(`C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`);
  }
  return parts.join(' ');
}

/**
 * Gráfico único em curva contínua (One Clay) adaptativo para Hoje, 7d, 15d, 30d, 1 ano e Personalizado.
 * Mantém leitura limpa com redução automática de rótulos no eixo X em séries longas.
 */
export const OverviewChart: React.FC<OverviewChartProps> = ({
  db,
  period,
  customRange,
  timeline,
  onOpenAccounting,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const computedSeries = useMemo(
    () => (timeline ? null : buildOverviewTimeline(db, period, customRange)),
    [db, period, customRange, timeline],
  );
  const series = timeline ?? computedSeries ?? buildOverviewTimeline(db, period, customRange);
  const maxRevenueCents = useMemo(
    () => Math.max(1, ...series.buckets.map((b) => b.revenueCents)),
    [series.buckets],
  );

  const focusIdx = hoveredIdx !== null && hoveredIdx < series.buckets.length ? hoveredIdx : series.peakIndex;
  const activeBucket = series.buckets[focusIdx] ?? series.buckets[0];

  const svgW = 680;
  const svgH = 166;
  const padX = 24;
  const padTop = 22;
  const padBottom = 18;
  const usableW = svgW - padX * 2;
  const usableH = svgH - padTop - padBottom;
  const count = Math.max(1, series.buckets.length);

  const pts = series.buckets.map((bucket, idx) => ({
    x: count === 1 ? svgW / 2 : padX + (idx / (count - 1)) * usableW,
    y: padTop + (1 - Math.max(0, bucket.revenueCents) / maxRevenueCents) * usableH,
    bucket,
    idx,
  }));

  const linePath = buildSmoothSplinePath(pts);
  const firstPt = pts[0];
  const lastPt = pts[pts.length - 1];
  const areaPath =
    firstPt && lastPt
      ? `${linePath} L ${lastPt.x.toFixed(2)} ${svgH - padBottom} L ${firstPt.x.toFixed(2)} ${svgH - padBottom} Z`
      : '';
  const avgRatio =
    series.buckets.length > 0
      ? series.buckets.reduce((s, b) => s + b.revenueCents, 0) / series.buckets.length / maxRevenueCents
      : 0;
  const baselineY = padTop + (1 - avgRatio) * usableH;
  const focusPt = pts[focusIdx] ?? lastPt;

  const labelStep = count > 24 ? 5 : count > 14 ? 3 : count > 10 ? 2 : 1;

  return (
    <div className="relative flex h-full flex-col justify-between">
      {/* Cabeçalho limpo com período datado e resumo do recorte */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5 text-xs font-medium text-[var(--ink-2)]">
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

      {/* Área da curva contínua adaptativa */}
      <div
        data-testid="overview-chart-canvas"
        data-chart-mode="spline"
        className="relative min-h-[212px] w-full pt-8"
      >
        <div data-testid="chart-spline" className="relative h-[196px] w-full pt-2">
          {focusPt ? (
            <div
              style={{
                left: `${Math.min(82, Math.max(18, (focusPt.x / svgW) * 100))}%`,
              }}
              className="clay-nav-active-pill pointer-events-none absolute -top-2 z-20 -translate-x-1/2 rounded-full px-3 py-1 text-[11px] font-semibold whitespace-nowrap text-[var(--ink)]"
            >
              {focusPt.bucket.dateLabel} ·{' '}
              <span className="num text-[var(--accent-text)]">{formatBrl(focusPt.bucket.revenueCents)}</span>
            </div>
          ) : null}

          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            preserveAspectRatio="none"
            className="h-[164px] w-full overflow-visible"
            aria-label={`Gráfico de curva de receita (${series.periodLabel})`}
          >
            <defs>
              <linearGradient id="rtq-clay-spline-area" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.3" />
                <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.01" />
              </linearGradient>
            </defs>

            <line
              x1={padX}
              y1={baselineY}
              x2={svgW - padX}
              y2={baselineY}
              stroke="var(--leader)"
              strokeDasharray="3 5"
              strokeWidth="1.2"
            />
            {areaPath ? <path d={areaPath} fill="url(#rtq-clay-spline-area)" /> : null}
            {linePath ? (
              <path
                d={linePath}
                fill="none"
                stroke="var(--accent)"
                strokeWidth="2.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}
            {pts.map((pt) => {
              const isFocus = pt.idx === focusIdx;
              const isCompact = count > 16;
              return (
                <g
                  key={pt.bucket.key}
                  data-testid="overview-spline-point"
                  tabIndex={0}
                  role="group"
                  aria-label={`${pt.bucket.fullRangeLabel}: ${pt.bucket.count} pedido(s), ${formatBrl(pt.bucket.revenueCents)}`}
                  onMouseEnter={() => setHoveredIdx(pt.idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  onFocus={() => setHoveredIdx(pt.idx)}
                  onBlur={() => setHoveredIdx(null)}
                  className="cursor-pointer outline-none"
                >
                  <circle cx={pt.x} cy={pt.y} r={isCompact ? 9 : 14} fill="transparent" />
                  {isFocus ? (
                    <circle cx={pt.x} cy={pt.y} r={isCompact ? 7 : 10} fill="var(--accent)" fillOpacity="0.22" />
                  ) : null}
                  {!isCompact || isFocus || pt.bucket.revenueCents > 0 ? (
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={isFocus ? 5.2 : isCompact ? 2.4 : 3.8}
                      fill={isFocus ? 'var(--accent)' : 'var(--surface)'}
                      stroke="var(--accent)"
                      strokeWidth={isCompact ? 1.6 : 2.2}
                    />
                  ) : null}
                </g>
              );
            })}
          </svg>

          {/* Rótulos do eixo X adaptativos (sem sobreposição em 30d/longos intervalos) */}
          <div className="mt-1 flex items-center justify-between px-3">
            {series.buckets.map((b, idx) => {
              const show = idx === 0 || idx === series.buckets.length - 1 || idx % labelStep === 0;
              return (
                <span
                  key={b.key}
                  className={`num text-[10.5px] font-medium text-[var(--ink-3)] ${show ? '' : 'hidden sm:inline opacity-0'}`}
                >
                  {b.dateLabel}
                </span>
              );
            })}
          </div>
        </div>
      </div>

      {/* Rodapé explicativo com data e valor exato do ponto ativo ou pico */}
      {activeBucket ? (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--surface-muted)] px-3 py-2 text-xs">
          <span className="font-medium text-[var(--ink-2)]">
            <strong className="text-[var(--ink)]">{activeBucket.fullRangeLabel}:</strong>{' '}
            {activeBucket.count} {activeBucket.count === 1 ? 'pedido' : 'pedidos'}
            {activeBucket.orderCodes.length > 0 ? ` (${activeBucket.orderCodes.slice(0, 3).join(', ')})` : ''}
          </span>
          <span className="num font-bold text-[var(--ink)]">{formatBrl(activeBucket.revenueCents)}</span>
        </div>
      ) : null}
    </div>
  );
};
