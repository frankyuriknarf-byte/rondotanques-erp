import React from 'react';
import { polarToCartesian } from '../../domain/radialHub.js';

interface ClayRadialGaugeProps {
  percent: number;
  valueLabel: string;
  caption: string;
  ariaLabel?: string;
}

const TOTAL_TICKS = 48;
const SIZE = 160;
const CENTER = SIZE / 2;
const INNER_R = 54;
const OUTER_R = 69;

/**
 * Dial radial tátil One Clay (ref. SaveInta...AQP0YTFXZP):
 * anel externo elevado, miolo rebaixado e traços acesos no sinal do tema
 * (laranja fosco no Frost / verde limão fosco no Graphite).
 */
export const ClayRadialGauge: React.FC<ClayRadialGaugeProps> = ({
  percent,
  valueLabel,
  caption,
  ariaLabel,
}) => {
  const safePct = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  const activeTicks = Math.round((safePct / 100) * TOTAL_TICKS);

  return (
    <div
      data-testid="clay-radial-gauge"
      role="img"
      aria-label={ariaLabel ?? `${valueLabel} — ${caption}`}
      className="clay-gauge-outer relative grid aspect-square w-[164px] shrink-0 place-items-center rounded-full"
    >
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="h-full w-full" aria-hidden="true">
        {Array.from({ length: TOTAL_TICKS }).map((_, idx) => {
          const angle = idx * (360 / TOTAL_TICKS);
          const p1 = polarToCartesian(CENTER, CENTER, INNER_R, angle);
          const p2 = polarToCartesian(CENTER, CENTER, OUTER_R, angle);
          const lit = idx < activeTicks;
          return (
            <line
              key={idx}
              x1={p1.x}
              y1={p1.y}
              x2={p2.x}
              y2={p2.y}
              stroke={lit ? 'var(--accent)' : 'var(--ink-mark)'}
              strokeOpacity={lit ? 0.96 : 0.28}
              strokeWidth={lit ? 2.6 : 1.9}
              strokeLinecap="round"
            />
          );
        })}
      </svg>

      <div className="clay-gauge-inner pointer-events-none absolute inset-[23%] flex flex-col items-center justify-center rounded-full px-2 text-center">
        <span className="studio-display-num text-[26px] font-medium text-[var(--ink)]">{valueLabel}</span>
        <span className="mt-0.5 text-[10px] leading-tight text-[var(--ink-3)]">{caption}</span>
      </div>
    </div>
  );
};
