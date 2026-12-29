import React, { useMemo, useState } from 'react';
import { Activity, BarChart3, Calendar, Grip, Waves } from 'lucide-react';
import {
  buildOverviewTimeline,
  type CustomDateRange,
  type OverviewPeriod,
  type OverviewTimeline,
} from '../../domain/chartData.js';
import { formatBrl } from '../../domain/money.js';
import type { ErpDatabase } from '../../domain/types.js';

export type ChartMode = 'spline' | 'dots' | 'breakdown' | 'bars';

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

interface OverviewChartProps {
  db: ErpDatabase;
  period: OverviewPeriod;
  customRange?: CustomDateRange;
  timeline?: OverviewTimeline;
  mode: ChartMode;
  onModeChange: (mode: ChartMode) => void;
  onOpenAccounting?: () => void;
}

export const OverviewChart: React.FC<OverviewChartProps> = ({
  db,
  period,
  customRange,
  timeline,
  mode,
  onModeChange,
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
  const activeBucket =
    hoveredIdx !== null
      ? series.buckets[hoveredIdx]
      : series.buckets[series.peakIndex] ?? series.buckets[0];

  return (
    <div className="relative flex flex-col justify-between">
      {/* Cabeçalho explícito com período datado e valor R$ feito */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5 text-xs font-medium text-[var(--ink-2)]">
          <button
            type="button"
            onClick={onOpenAccounting}
            className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-muted)] px-3 py-1 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
          >
            <Calendar className="h-3.5 w-3.5 text-[var(--ink-3)]" />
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

        <div
          role="group"
          aria-label="Modo de visualização do gráfico"
          className="inline-flex items-center gap-1.5"
        >
          {(
            [
              ['spline', Activity, 'Curva', 'Curva contínua de receita', 'One Clay · Curva contínua com área suave'],
              ['dots', Grip, 'Matriz', 'Matriz de valores por dia', 'Halftone · Matriz de valores por dia'],
              ['breakdown', Waves, 'Fluxo', 'Detalhamento por tipo de serviço', 'Ridgelines · Detalhamento por tipo de serviço'],
              ['bars', BarChart3, 'Barras', 'Barras com datas e valores R$', 'Skyline 3D · Barras com datas e valores R$'],
            ] as const
          ).map(([id, Icon, shortLabel, ariaLabel, titleText]) => {
            const active = mode === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onModeChange(id)}
                title={titleText}
                aria-label={ariaLabel}
                aria-pressed={active}
                data-testid={`chart-mode-${id}`}
                className="cadillac-rocker inline-flex h-8 items-center gap-1.5 rounded-xl px-2.5 text-[11px] font-semibold"
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">{shortLabel}</span>
                <span className="cadillac-led" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      </div>

      {/* Área do gráfico polimórfico (halftone / ridgelines / skyline) */}
      <div data-testid="overview-chart-canvas" data-chart-mode={mode} className="relative min-h-[212px] w-full pt-8">
        {mode !== 'breakdown' && series.buckets.length > 16 ? (
          /* Grade de 30 mini-gráficos diários individuais (período 30d ou personalizado 17–31 dias) */
          <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-6 md:grid-cols-10">
            {series.buckets.map((bucket, colIdx) => {
              const revRatio =
                bucket.revenueCents <= 0
                  ? 0.08
                  : Math.max(0.2, Math.min(1, bucket.revenueCents / maxRevenueCents));
              const costRatio =
                bucket.adhesiveCostCents <= 0
                  ? 0
                  : Math.max(0.14, Math.min(1, bucket.adhesiveCostCents / maxRevenueCents));
              const isPeak = colIdx === series.peakIndex && bucket.revenueCents > 0;
              const isActive = hoveredIdx === colIdx;
              return (
                <button
                  key={bucket.key}
                  type="button"
                  data-testid="overview-day-minichart"
                  aria-label={`${bucket.fullRangeLabel}: ${bucket.count} pedido(s), ${formatBrl(bucket.revenueCents)}`}
                  onMouseEnter={() => setHoveredIdx(colIdx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  onFocus={() => setHoveredIdx(colIdx)}
                  onBlur={() => setHoveredIdx(null)}
                  className={`flex h-[68px] flex-col justify-between rounded-xl border p-1.5 text-left transition-[border-color,background-color] duration-150 outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)] ${
                    isActive
                      ? 'border-[var(--ink)] bg-[var(--surface-muted)]'
                      : isPeak
                        ? 'border-[var(--lime-strong)] bg-[var(--lime-soft)]/35'
                        : 'border-[var(--line)] bg-[var(--surface)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 text-[9.5px] leading-none">
                    <span className="num font-semibold text-[var(--ink-2)]">{bucket.dateLabel}</span>
                    {bucket.count > 0 ? (
                      <span className="num rounded bg-[var(--ink)] px-1 py-px text-[8.5px] font-bold text-[var(--accent-ink)]">
                        {bucket.count}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex h-7 items-end gap-1 pt-1">
                    <div className="relative h-full flex-1 overflow-hidden rounded-sm bg-[var(--surface-subtle)]">
                      <span
                        style={{ transform: `scaleY(${revRatio})` }}
                        className={`block h-full w-full origin-bottom rounded-sm transition-transform duration-150 ease-[var(--ease-out)] motion-reduce:transition-none ${
                          isPeak
                            ? 'accent-dynamic-bar'
                            : bucket.revenueCents > 0
                              ? 'bg-[var(--ink)]'
                              : 'bg-[var(--ink)]/18'
                        }`}
                      />
                    </div>
                    {costRatio > 0 ? (
                      <div className="relative h-full w-1.5 overflow-hidden rounded-sm bg-[var(--amber-soft)]">
                        <span
                          style={{ transform: `scaleY(${costRatio})` }}
                          className="block h-full w-full origin-bottom rounded-sm bg-[var(--amber)]"
                        />
                      </div>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <>
            {mode === 'spline' && (() => {
              const svgW = 640;
              const svgH = 148;
              const padX = 24;
              const padTop = 18;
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
              const focusIdx = hoveredIdx !== null ? hoveredIdx : series.peakIndex;
              const focusPt = pts[focusIdx] ?? lastPt;

              return (
                <div data-testid="chart-spline" className="relative h-[176px] w-full pt-2">
                  {focusPt ? (
                    <div
                      style={{
                        left: `${Math.min(82, Math.max(18, (focusPt.x / svgW) * 100))}%`,
                      }}
                      className="clay-nav-active-pill pointer-events-none absolute -top-1 z-20 -translate-x-1/2 rounded-full px-3 py-1 text-[11px] font-semibold whitespace-nowrap text-[var(--ink)]"
                    >
                      {focusPt.bucket.dateLabel} ·{' '}
                      <span className="num text-[var(--accent-text)]">{formatBrl(focusPt.bucket.revenueCents)}</span>
                    </div>
                  ) : null}

                  <svg
                    viewBox={`0 0 ${svgW} ${svgH}`}
                    preserveAspectRatio="none"
                    className="h-[144px] w-full overflow-visible"
                    aria-label="Gráfico de curva de receita"
                  >
                    <defs>
                      <linearGradient id="rtq-clay-spline-area" x1="0%" y1="0%" x2="0%" y2="100%">
                        <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.28" />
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
                      return (
                        <g
                          key={pt.bucket.key}
                          tabIndex={0}
                          role="group"
                          aria-label={`${pt.bucket.fullRangeLabel}: ${pt.bucket.count} pedido(s), ${formatBrl(pt.bucket.revenueCents)}`}
                          onMouseEnter={() => setHoveredIdx(pt.idx)}
                          onMouseLeave={() => setHoveredIdx(null)}
                          onFocus={() => setHoveredIdx(pt.idx)}
                          onBlur={() => setHoveredIdx(null)}
                          className="cursor-pointer outline-none"
                        >
                          <circle cx={pt.x} cy={pt.y} r={14} fill="transparent" />
                          {isFocus ? (
                            <circle cx={pt.x} cy={pt.y} r={9} fill="var(--accent)" fillOpacity="0.2" />
                          ) : null}
                          <circle
                            cx={pt.x}
                            cy={pt.y}
                            r={isFocus ? 5.2 : 3.8}
                            fill={isFocus ? 'var(--accent)' : 'var(--surface)'}
                            stroke="var(--accent)"
                            strokeWidth="2.2"
                          />
                        </g>
                      );
                    })}
                  </svg>

                  <div className="mt-1 flex items-center justify-between px-4">
                    {series.buckets.map((b) => (
                      <span key={b.key} className="num text-[10.5px] font-medium text-[var(--ink-3)]">
                        {b.dateLabel}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })()}

            {mode === 'dots' && (
          <div className="flex h-[168px] items-end justify-between gap-2 px-2">
            {series.buckets.map((bucket, colIdx) => {
              const rows =
                bucket.revenueCents <= 0
                  ? 1
                  : Math.min(8, Math.max(2, Math.round((bucket.revenueCents / maxRevenueCents) * 8)));
              const isPeak = colIdx === series.peakIndex && bucket.revenueCents > 0;
              const showCallout = hoveredIdx === colIdx || (hoveredIdx === null && isPeak);
              const pillAlign =
                colIdx === 0
                  ? 'left-0 translate-x-0'
                  : colIdx >= series.buckets.length - 2
                    ? 'right-0 translate-x-0'
                    : 'left-1/2 -translate-x-1/2';
              return (
                <div
                  key={bucket.key}
                  tabIndex={0}
                  role="group"
                  aria-label={`${bucket.fullRangeLabel}: ${bucket.count} pedido(s), ${formatBrl(bucket.revenueCents)}`}
                  onMouseEnter={() => setHoveredIdx(colIdx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  onFocus={() => setHoveredIdx(colIdx)}
                  onBlur={() => setHoveredIdx(null)}
                  className="group relative flex h-full flex-1 flex-col items-center justify-end gap-1 outline-none"
                >
                  {showCallout && (
                    <>
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute top-0 bottom-7 left-1/2 w-px -translate-x-1/2 border-l border-dashed border-[var(--ink)]/30"
                      />
                      <div
                        className={`expo-glass-dark absolute -top-8 z-20 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${pillAlign}`}
                      >
                        {bucket.dateLabel} · <span className="num text-[var(--accent)]">{formatBrl(bucket.revenueCents)}</span>
                      </div>
                    </>
                  )}
                  <div className="flex flex-col-reverse items-center gap-1">
                    {Array.from({ length: rows }).map((_, rowIdx) => {
                      const topDot = rowIdx === rows - 1 && isPeak;
                      const isAlertDot =
                        rowIdx === rows - 1 &&
                        !isPeak &&
                        bucket.adhesiveCostCents > 0 &&
                        bucket.adhesiveCostCents >= bucket.revenueCents;
                      const dotSize = rowIdx <= 1 ? 'h-2.5 w-2.5' : rowIdx <= 4 ? 'h-2 w-2' : 'h-1.5 w-1.5';
                      return (
                        <span
                          key={rowIdx}
                          className={`${dotSize} rounded-full transition-transform duration-150 ease-[var(--ease-out)] motion-reduce:transition-none ${
                            topDot
                              ? 'scale-125 bg-[var(--accent)] ring-4 ring-[var(--accent-soft)]'
                              : isAlertDot
                                ? 'bg-[#EF4444] ring-2 ring-[var(--red-soft)]'
                                : bucket.revenueCents === 0
                                  ? 'bg-[var(--ink)]/16'
                                  : hoveredIdx === colIdx
                                    ? 'scale-110 bg-[var(--ink)]'
                                    : 'bg-[var(--ink)]/85'
                          }`}
                        />
                      );
                    })}
                  </div>
                  <span className="num mt-1.5 max-w-full truncate text-xs font-medium text-[var(--ink-3)]">
                    {bucket.dateLabel}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {mode === 'breakdown' && (
          <div data-testid="chart-ridgelines" className="flex min-h-[168px] flex-col justify-between gap-2.5 py-1">
            {series.categories.length === 0 ? (
              <div className="grid h-full min-h-[150px] place-items-center text-xs text-[var(--ink-3)]">
                Nenhum serviço lançado neste período.
              </div>
            ) : (
              series.categories.map((cat, idx) => {
                const peak = Math.max(22, Math.min(92, cat.sharePct * 1.1 + 14));
                const midX = 28 + ((idx * 19) % 44);
                const ridgePath = `M 0 36 C ${midX - 18} 36, ${midX - 10} ${36 - peak * 0.32}, ${midX} ${36 - peak * 0.34} C ${midX + 10} ${36 - peak * 0.32}, ${midX + 18} 36, 100 36`;
                const fillPath = `${ridgePath} L 100 38 L 0 38 Z`;
                return (
                  <div key={cat.label} className="grid grid-cols-[165px_1fr_auto] items-center gap-3">
                    <div className="min-w-0">
                      <div className="truncate text-[12px] font-medium text-[var(--ink)]">{cat.label}</div>
                      <div className="mono num text-[10px] text-[var(--ink-3)]">{cat.count} pedido(s)</div>
                    </div>
                    <svg
                      viewBox="0 0 100 38"
                      preserveAspectRatio="none"
                      aria-hidden="true"
                      className="h-9 w-full overflow-visible"
                    >
                      <line x1="0" y1="36" x2="100" y2="36" stroke="var(--line-strong)" strokeWidth="0.6" />
                      <path
                        d={fillPath}
                        fill={cat.highlight ? 'var(--accent-soft)' : 'var(--surface-subtle)'}
                      />
                      <path
                        d={ridgePath}
                        fill="none"
                        stroke={cat.highlight ? 'var(--accent-strong)' : 'var(--ink)'}
                        strokeWidth="1.6"
                        strokeLinecap="round"
                      />
                    </svg>
                    <div className="mono num text-right text-[11px] font-semibold text-[var(--ink)]">
                      {formatBrl(cat.revenueCents)} <span className="text-[10px] text-[var(--ink-3)]">({cat.sharePct}%)</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {mode === 'bars' && (
          <div data-testid="chart-skyline" className="relative flex h-[168px] items-end justify-between gap-2 px-2">
            {series.buckets.map((bucket, colIdx) => {
              const scale =
                bucket.revenueCents <= 0
                  ? 0.08
                  : Math.max(0.18, Math.min(0.84, (bucket.revenueCents / maxRevenueCents) * 0.84));
              const pct = Math.round(scale * 100);
              const isPeak = colIdx === series.peakIndex && bucket.revenueCents > 0;
              const showVal = hoveredIdx === colIdx || (hoveredIdx === null && isPeak);
              const valAlign =
                colIdx === 0
                  ? 'left-0'
                  : colIdx >= series.buckets.length - 2
                    ? 'right-0'
                    : 'left-1/2 -translate-x-1/2';
              return (
                <div
                  key={bucket.key}
                  tabIndex={0}
                  role="group"
                  aria-label={`${bucket.fullRangeLabel}: ${bucket.count} pedido(s), ${formatBrl(bucket.revenueCents)}`}
                  onMouseEnter={() => setHoveredIdx(colIdx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  onFocus={() => setHoveredIdx(colIdx)}
                  onBlur={() => setHoveredIdx(null)}
                  className="relative flex h-full flex-1 flex-col items-center justify-end outline-none"
                >
                  <div className="relative flex min-h-0 w-full flex-1 items-end justify-center">
                    <div
                      style={{ transform: `scaleY(${scale})` }}
                      className={`relative h-full w-full max-w-[38px] origin-bottom rounded-t-[8px] border shadow-[inset_-6px_0_0_rgba(17,24,39,0.12),inset_0_4px_0_rgba(255,255,255,0.45)] transition-[transform,background-color,border-color] duration-200 ease-[var(--ease-out)] motion-reduce:transition-none ${
                        isPeak
                          ? 'diagonal-hatch-lime border-[var(--accent-strong)]'
                          : bucket.revenueCents > 0
                            ? 'diagonal-hatch border-[var(--line-strong)] bg-[var(--surface-muted)]'
                            : 'border-[var(--line)] bg-[var(--surface-subtle)] opacity-60'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute -top-[4px] right-[1px] left-[1px] h-[5px] skew-x-[-28deg] rounded-t-[3px]"
                        style={{
                          background: isPeak ? 'var(--accent-grad)' : 'var(--surface-subtle)',
                          opacity: bucket.revenueCents > 0 ? 0.92 : 0.4,
                        }}
                      />
                    </div>
                    {showVal && (
                      <div
                        style={{ bottom: `calc(${pct}% + 6px)` }}
                        className={`expo-glass-lime num absolute z-20 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold whitespace-nowrap shadow-sm ${valAlign}`}
                      >
                        <span className="h-1.5 w-1.5 rounded-full bg-[var(--red)]" />
                        {formatBrl(bucket.revenueCents)}
                      </div>
                    )}
                  </div>
                  <span className="num mt-1.5 max-w-full truncate text-xs font-medium text-[var(--ink-3)]">
                    {bucket.dateLabel}
                  </span>
                </div>
              );
            })}
          </div>
        )}
          </>
        )}
      </div>

      {/* Rodapé explicativo com data e valor exato do item ativo ou pico */}
      {mode !== 'breakdown' && activeBucket && (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--surface-muted)] px-3 py-2 text-xs">
          <span className="font-medium text-[var(--ink-2)]">
            <strong className="text-[var(--ink)]">{activeBucket.fullRangeLabel}:</strong>{' '}
            {activeBucket.count} {activeBucket.count === 1 ? 'pedido' : 'pedidos'}
            {activeBucket.orderCodes.length > 0 ? ` (${activeBucket.orderCodes.slice(0, 3).join(', ')})` : ''}
          </span>
          <span className="num font-bold text-[var(--ink)]">{formatBrl(activeBucket.revenueCents)}</span>
        </div>
      )}
    </div>
  );
};
