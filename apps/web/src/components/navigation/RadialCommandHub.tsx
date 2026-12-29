import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Bell,
  Calendar,
  Compass,
  KanbanSquare,
  LayoutGrid,
  Package,
  Settings,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  buildRadialHubItems,
  computeAnnularWedgePath,
  polarToCartesian,
  type RadialSubAction,
} from '../../domain/radialHub.js';
import type { ErpDatabase } from '../../domain/types.js';

interface RadialCommandHubProps {
  db: ErpDatabase;
  allowedMods: '*' | readonly string[];
  alertCount: number;
  activeTab: string;
  disabled: boolean;
  onNavigate: (tab: string) => void;
  onOpenSearch: () => void;
  onNewQuote: () => void;
  onOpenCalendar?: () => void;
}

const DIAL_SIZE = 420;
const CENTER = DIAL_SIZE / 2;
const INNER_R = 92;
const OUTER_R = 148;
const TICK_INNER_R = 158;
const SUB_PILL_R = 190;

const ICON_BY_ID: Record<string, React.ComponentType<{ className?: string }>> = {
  overview: LayoutGrid,
  kanban: KanbanSquare,
  clientes: Users,
  almox: Package,
  financeiro: Wallet,
  relatorios: BarChart3,
  alertas: Bell,
  ajustes: Settings,
};

function isEditableOrDialogActive(target: EventTarget | null): boolean {
  if (typeof document !== 'undefined' && document.querySelector('[role="dialog"]') !== null) {
    return true;
  }
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}

/**
 * Atalho Central Radial (Shift+Tab + cápsula flutuante Preto Cadillac Premium).
 * Fiel ao vídeo SaveInta...AQNUsyN..., adaptado ao padrão Branco Premium Lunar / Preto Cadillac.
 * Sem animação lenta em abertura por teclado (review-animations: Regra #2).
 */
export const RadialCommandHub: React.FC<RadialCommandHubProps> = ({
  db,
  allowedMods,
  alertCount,
  activeTab,
  disabled,
  onNavigate,
  onOpenSearch,
  onNewQuote,
  onOpenCalendar,
}) => {
  const [open, setOpen] = useState(false);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const items = useMemo(
    () => buildRadialHubItems(db, allowedMods, alertCount),
    [alertCount, allowedMods, db],
  );

  const activeIdx = hoveredIdx !== null && hoveredIdx < items.length ? hoveredIdx : null;
  const focusedItem = activeIdx !== null ? items[activeIdx] : undefined;

  const executeSubAction = useCallback(
    (sub: RadialSubAction) => {
      setOpen(false);
      setHoveredIdx(null);
      if (sub.action === 'search') onOpenSearch();
      else if (sub.action === 'new-quote') onNewQuote();
      else if (sub.action === 'calendar') onOpenCalendar?.();
      else if (sub.tab) onNavigate(sub.tab);
    },
    [onNavigate, onNewQuote, onOpenCalendar, onOpenSearch],
  );

  const executeModule = useCallback(
    (tabId: string) => {
      setOpen(false);
      setHoveredIdx(null);
      onNavigate(tabId);
    },
    [onNavigate],
  );

  useEffect(() => {
    if (disabled) {
      setOpen(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.shiftKey && e.key === 'Tab') {
        if (!open && isEditableOrDialogActive(e.target)) return;
        e.preventDefault();
        setOpen((prev) => {
          const next = !prev;
          if (next) {
            const idx = items.findIndex((i) => i.id === activeTab);
            setHoveredIdx(idx >= 0 ? idx : 0);
          } else {
            setHoveredIdx(null);
          }
          return next;
        });
        return;
      }

      if (!open) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        setHoveredIdx(null);
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        setHoveredIdx((prev) => ((prev ?? -1) + 1) % Math.max(1, items.length));
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        setHoveredIdx((prev) => ((prev ?? 0) - 1 + items.length) % Math.max(1, items.length));
      } else if (e.key === 'Enter' && activeIdx !== null && items[activeIdx]) {
        e.preventDefault();
        executeModule(items[activeIdx].id);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIdx, activeTab, disabled, executeModule, items, open]);

  const gapDeg = items.length > 1 ? 4.5 : 0;
  const sectorDeg = 360 / Math.max(1, items.length);

  return (
    <>
      {/* Cápsula flutuante Preto Cadillac Premium (acessível por toque no iOS/Android ou clique no desktop) */}
      {!disabled && !open ? (
        <button
          type="button"
          data-testid="radial-hub-trigger"
          aria-label="Abrir atalho central (Shift+Tab)"
          title="Atalho central (Shift+Tab)"
          onClick={() => {
            const idx = items.findIndex((i) => i.id === activeTab);
            setHoveredIdx(idx >= 0 ? idx : null);
            setOpen(true);
          }}
          className="cadillac-capsule fixed bottom-[max(4.75rem,calc(env(safe-area-inset-bottom)+4.35rem))] left-1/2 z-40 inline-flex h-10 -translate-x-1/2 items-center gap-2.5 rounded-full px-4 text-xs font-semibold md:bottom-4"
        >
          <span className="cadillac-led" data-active="true" aria-hidden="true" />
          <Compass className="h-3.5 w-3.5 opacity-90" strokeWidth={1.9} />
          <span>Atalho</span>
          <kbd className="rounded-full border border-white/20 bg-white/10 px-2 py-0.5 font-sans text-[10px] font-semibold tracking-wide text-white/85">
            Shift+Tab
          </kbd>
        </button>
      ) : null}

      {/* Overlay do Dial Radial Central */}
      {open ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Atalho central de navegação"
          data-testid="radial-hub-dialog"
          onClick={() => {
            setOpen(false);
            setHoveredIdx(null);
          }}
          className="radial-hub-backdrop fixed inset-0 z-50 flex flex-col items-center justify-center overflow-x-clip overflow-y-auto p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative flex w-full max-w-[330px] flex-col items-center sm:max-w-[440px]"
          >
            <div className="relative aspect-square w-full max-w-[310px] sm:max-w-[420px]">
              <svg
                viewBox={`0 0 ${DIAL_SIZE} ${DIAL_SIZE}`}
                className="h-full w-full overflow-visible"
                role="menu"
                aria-label="Módulos do ERP"
              >
                <defs>
                  <linearGradient id="rtq-radial-accent-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="var(--accent-strong)" />
                    <stop offset="55%" stopColor="var(--accent)" />
                    <stop offset="100%" stopColor="var(--accent-end)" />
                  </linearGradient>
                </defs>
                {/* Anel de marcações radiais de precisão (60 traços) */}
                {Array.from({ length: 60 }).map((_, i) => {
                  const angle = i * 6;
                  const major = i % 5 === 0;
                  const p1 = polarToCartesian(CENTER, CENTER, TICK_INNER_R, angle);
                  const p2 = polarToCartesian(CENTER, CENTER, TICK_INNER_R + (major ? 10 : 5), angle);
                  return (
                    <line
                      key={i}
                      x1={p1.x}
                      y1={p1.y}
                      x2={p2.x}
                      y2={p2.y}
                      stroke="var(--radial-tick-color)"
                      strokeWidth={major ? 1.5 : 1}
                      strokeLinecap="round"
                    />
                  );
                })}

                {/* Pétalas anulares dos módulos */}
                {items.map((item, idx) => {
                  const start = idx * sectorDeg + gapDeg / 2;
                  const end = (idx + 1) * sectorDeg - gapDeg / 2;
                  const mid = (start + end) / 2;
                  const isActive = activeIdx === idx;
                  const pathD = computeAnnularWedgePath(CENTER, CENTER, INNER_R, OUTER_R, start, end);
                  const iconPos = polarToCartesian(CENTER, CENTER, (INNER_R + OUTER_R) / 2, mid);
                  const Icon = ICON_BY_ID[item.id] ?? LayoutGrid;

                  return (
                    <g
                      key={item.id}
                      data-testid={`radial-wedge-${item.id}`}
                      role="menuitem"
                      tabIndex={0}
                      aria-label={`${item.label} (${item.metricValue} ${item.metricUnit})`}
                      onMouseEnter={() => setHoveredIdx(idx)}
                      onFocus={() => setHoveredIdx(idx)}
                      onClick={() => executeModule(item.id)}
                      className="outline-none"
                    >
                      <path d={pathD} data-active={isActive ? 'true' : 'false'} className="radial-wedge-path" />
                      <foreignObject
                        x={iconPos.x - 16}
                        y={iconPos.y - 16}
                        width={32}
                        height={32}
                        className="pointer-events-none"
                      >
                        <div className="flex h-full w-full items-center justify-center">
                          <Icon
                            className={`h-4 w-4 ${
                              isActive ? 'text-[var(--accent-ink)]' : 'text-[var(--ink)]'
                            }`}
                          />
                        </div>
                      </foreignObject>
                    </g>
                  );
                })}
              </svg>

              {/* Sub-ações externas expandidas em arco ao focar/passar em uma pétala */}
              {focusedItem && activeIdx !== null
                ? focusedItem.subActions.map((sub, sIdx) => {
                    const midAngle = activeIdx * sectorDeg + sectorDeg / 2;
                    const spread = focusedItem.subActions.length > 1 ? 22 : 0;
                    const offset = (sIdx - (focusedItem.subActions.length - 1) / 2) * spread;
                    const pos = polarToCartesian(CENTER, CENTER, SUB_PILL_R, midAngle + offset);
                    const clampedLeftPct = Math.min(88, Math.max(12, (pos.x / DIAL_SIZE) * 100));
                    const clampedTopPct = Math.min(92, Math.max(8, (pos.y / DIAL_SIZE) * 100));
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        data-testid={`radial-subaction-${sub.id}`}
                        onClick={() => executeSubAction(sub)}
                        style={{
                          left: `${clampedLeftPct}%`,
                          top: `${clampedTopPct}%`,
                        }}
                        className="radial-sub-pill absolute z-20 -translate-x-1/2 -translate-y-1/2 rounded-full px-3 py-1 text-[11px] font-semibold whitespace-nowrap"
                      >
                        {sub.label}
                      </button>
                    );
                  })
                : null}

              {/* Disco central Lunar/Cadillac com métrica ao vivo */}
              <div className="radial-hub-center-disc pointer-events-none absolute top-1/2 left-1/2 flex h-[38%] w-[38%] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full p-3 text-center">
                {focusedItem ? (
                  <>
                    <div className="mono text-[9.5px] font-semibold tracking-[0.12em] text-[var(--ink-3)] uppercase">
                      {focusedItem.label}
                    </div>
                    <div className="studio-display-num mt-0.5 text-[34px] text-[var(--ink)] sm:text-[40px]">
                      {focusedItem.metricValue}
                    </div>
                    <div className="text-[10.5px] leading-tight text-[var(--ink-2)]">
                      {focusedItem.metricUnit}
                    </div>
                  </>
                ) : (
                  <div className="text-base font-bold tracking-[-0.02em] text-[var(--ink)]">
                    Para onde?
                  </div>
                )}
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
              {onOpenCalendar ? (
                <button
                  type="button"
                  data-testid="radial-hub-open-calendar"
                  onClick={() => {
                    setOpen(false);
                    setHoveredIdx(null);
                    onOpenCalendar();
                  }}
                  className="cadillac-rocker inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold"
                >
                  <Calendar className="h-3.5 w-3.5" />
                  Calendário
                </button>
              ) : null}
              <p className="text-[11px] text-[var(--ink-3)]">
                Passe ou use as setas · <kbd className="font-semibold text-[var(--ink)]">Enter</kbd> abre ·{' '}
                <kbd className="font-semibold text-[var(--ink)]">Esc</kbd> fecha
              </p>
              <button
                type="button"
                aria-label="Fechar atalho central"
                onClick={() => {
                  setOpen(false);
                  setHoveredIdx(null);
                }}
                className="tactile-circle-btn grid h-8 w-8 place-items-center rounded-full"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
};
