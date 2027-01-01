import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  computeDynamicWedgeAngles,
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

const DIAL_SIZE = 440;
const CENTER = DIAL_SIZE / 2;
const INNER_R = 90;
const OUTER_R = 144;
const ACTIVE_OUTER_R = 152;
const TICK_INNER_R = 160;
const SUB_PILL_R = 186;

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
 * Atalho Central Radial (Shift+Tab + cápsula flutuante com anel de aura na cor do tema).
 * Fiel ao vídeo SaveInta...AQNUsyN...:
 * - Cápsula escura `Atalho | Shift+Tab` com anel cônico na cor do tema ao redor do ícone
 * - Expansão angular dinâmica da pétala ativa/focada (Calendar / Search style)
 * - Sub-ações externas curvas com aura na cor do tema no hover/foco
 * - Abertura instantânea por teclado (review-animations: Regra #2)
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
  const [hoveredSubId, setHoveredSubId] = useState<string | null>(null);
  const [selectingSubId, setSelectingSubId] = useState<string | null>(null);
  const selectTimerRef = useRef<number | null>(null);

  const items = useMemo(
    () => buildRadialHubItems(db, allowedMods, alertCount),
    [alertCount, allowedMods, db],
  );

  const activeIdx = hoveredIdx !== null && hoveredIdx < items.length ? hoveredIdx : null;
  const focusedItem = activeIdx !== null ? items[activeIdx] : undefined;

  const wedgeArcs = useMemo(
    () => computeDynamicWedgeAngles(items.length, activeIdx),
    [activeIdx, items.length],
  );
  const activeArc = activeIdx !== null ? wedgeArcs[activeIdx] : undefined;

  const clearSelectTimer = useCallback(() => {
    if (selectTimerRef.current !== null) {
      window.clearTimeout(selectTimerRef.current);
      selectTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearSelectTimer, [clearSelectTimer]);

  const closeHub = useCallback(() => {
    clearSelectTimer();
    setOpen(false);
    setHoveredIdx(null);
    setHoveredSubId(null);
    setSelectingSubId(null);
  }, [clearSelectTimer]);

  const runAfterSelectionPulse = useCallback(
    (subId: string | null, run: () => void) => {
      const reduceMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduceMotion || !subId) {
        closeHub();
        run();
        return;
      }
      clearSelectTimer();
      setSelectingSubId(subId);
      selectTimerRef.current = window.setTimeout(() => {
        selectTimerRef.current = null;
        closeHub();
        run();
      }, 210);
    },
    [clearSelectTimer, closeHub],
  );

  const executeSubAction = useCallback(
    (sub: RadialSubAction) => {
      runAfterSelectionPulse(sub.id, () => {
        if (sub.action === 'search') onOpenSearch();
        else if (sub.action === 'new-quote') onNewQuote();
        else if (sub.action === 'calendar') onOpenCalendar?.();
        else if (sub.tab) onNavigate(sub.tab);
      });
    },
    [onNavigate, onNewQuote, onOpenCalendar, onOpenSearch, runAfterSelectionPulse],
  );

  const executeModule = useCallback(
    (tabId: string) => {
      closeHub();
      onNavigate(tabId);
    },
    [closeHub, onNavigate],
  );

  useEffect(() => {
    if (disabled) {
      closeHub();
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
            setHoveredSubId(null);
          } else {
            setHoveredIdx(null);
            setHoveredSubId(null);
          }
          return next;
        });
        return;
      }

      if (!open) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        closeHub();
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        setHoveredSubId(null);
        setHoveredIdx((prev) => ((prev ?? -1) + 1) % Math.max(1, items.length));
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        setHoveredSubId(null);
        setHoveredIdx((prev) => ((prev ?? 0) - 1 + items.length) % Math.max(1, items.length));
      } else if (e.key === 'Enter' && activeIdx !== null && items[activeIdx]) {
        e.preventDefault();
        executeModule(items[activeIdx].id);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIdx, activeTab, closeHub, disabled, executeModule, items, open]);

  return (
    <>
      {/* Cápsula flutuante escura com anel de aura cônico na cor do tema (ref. Focus | Space) */}
      {!disabled && !open ? (
        <button
          type="button"
          data-testid="radial-hub-trigger"
          aria-label="Abrir atalho central (Shift+Tab)"
          title="Atalho central (Shift+Tab)"
          onClick={() => {
            const idx = items.findIndex((i) => i.id === activeTab);
            setHoveredIdx(idx >= 0 ? idx : null);
            setHoveredSubId(null);
            setOpen(true);
          }}
          className="cadillac-capsule fixed right-3 bottom-[max(5.25rem,calc(env(safe-area-inset-bottom)+4.85rem))] z-40 inline-flex h-11 w-11 items-center justify-center gap-2 rounded-full p-1.5 text-xs font-semibold md:right-auto md:bottom-4 md:left-1/2 md:w-auto md:-translate-x-1/2 md:justify-start md:gap-2.5 md:py-1 md:pr-2.5 md:pl-1.5"
        >
          <span className="aura-glow-ring grid h-8 w-8 shrink-0 place-items-center" aria-hidden="true">
            <span className="aura-glow-ring-inner h-full w-full">
              <Compass className="h-3.5 w-3.5" strokeWidth={1.9} />
            </span>
          </span>
          <span className="hidden tracking-[-0.01em] text-white md:inline">Atalho</span>
          <kbd className="hidden rounded-full border border-white/14 bg-white/8 px-2 py-0.5 font-sans text-[10px] font-semibold tracking-wide text-white/82 md:inline">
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
          onClick={closeHub}
          className="radial-hub-backdrop fixed inset-0 z-50 flex flex-col items-center justify-center overflow-x-clip overflow-y-auto p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative flex w-full max-w-[340px] flex-col items-center sm:max-w-[460px]"
          >
            <div className="relative aspect-square w-full max-w-[320px] sm:max-w-[440px]">
              <svg
                viewBox={`0 0 ${DIAL_SIZE} ${DIAL_SIZE}`}
                className="h-full w-full overflow-visible"
                role="menu"
                aria-label="Módulos do ERP"
              >
                <defs>
                  {/* Aura na cor do tema (Laranja fosco no Claro / Verde limão fosco no Preto) — compatível com Dark/Light */}
                  <linearGradient id="rtq-aura-stroke-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="var(--accent-strong)" />
                    <stop offset="50%" stopColor="var(--accent)" />
                    <stop offset="100%" stopColor="var(--accent-end)" />
                  </linearGradient>
                  <filter id="rtq-radial-aura-blur" x="-35%" y="-35%" width="170%" height="170%">
                    <feGaussianBlur stdDeviation="5.5" />
                  </filter>
                </defs>

                {/* Anel de 60 marcações radiais de precisão */}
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
                      strokeWidth={major ? 1.4 : 1}
                      strokeLinecap="round"
                    />
                  );
                })}

                {/* Pétalas anulares dinâmicas (ativa expande em arco + ícone e rótulo) */}
                {items.map((item, idx) => {
                  const arc = wedgeArcs[idx];
                  if (!arc) return null;
                  const isActive = activeIdx === idx;
                  const outerR = isActive ? ACTIVE_OUTER_R : OUTER_R;
                  const pathD = computeAnnularWedgePath(CENTER, CENTER, INNER_R, outerR, arc.start, arc.end);
                  const midR = (INNER_R + outerR) / 2;
                  const iconPos = polarToCartesian(CENTER, CENTER, midR, arc.mid);
                  const Icon = ICON_BY_ID[item.id] ?? LayoutGrid;
                  const showAura = isActive && hoveredSubId === null;

                  // Rotaciona suavemente o conjunto ícone+rótulo na pétala ativa mantendo leitura legível
                  const normAngle = ((arc.mid % 360) + 360) % 360;
                  const flipText = normAngle > 95 && normAngle < 265;
                  const textRotation = flipText ? normAngle + 180 : normAngle;

                  return (
                    <g
                      key={item.id}
                      data-testid={`radial-wedge-${item.id}`}
                      data-expanded={isActive ? 'true' : 'false'}
                      role="menuitem"
                      tabIndex={0}
                      aria-label={`${item.label} (${item.metricValue} ${item.metricUnit})`}
                      onMouseEnter={() => {
                        setHoveredIdx(idx);
                        setHoveredSubId(null);
                      }}
                      onFocus={() => {
                        setHoveredIdx(idx);
                        setHoveredSubId(null);
                      }}
                      onClick={() => executeModule(item.id)}
                      className="outline-none"
                    >
                      {showAura ? (
                        <path
                          d={pathD}
                          stroke="url(#rtq-aura-stroke-grad)"
                          strokeWidth="12"
                          filter="url(#rtq-radial-aura-blur)"
                          className="radial-wedge-aura"
                          data-testid="radial-wedge-aura-layer"
                          aria-hidden="true"
                        />
                      ) : null}
                      <path
                        d={pathD}
                        data-active={isActive ? 'true' : 'false'}
                        data-aura={showAura ? 'true' : 'false'}
                        className="radial-wedge-path"
                      />
                      {isActive ? (
                        <foreignObject
                          x={iconPos.x - 42}
                          y={iconPos.y - 16}
                          width={84}
                          height={32}
                          className="pointer-events-none overflow-visible"
                        >
                          <div
                            style={{ transform: `rotate(${textRotation}deg)` }}
                            className="radial-active-label flex h-full w-full items-center justify-center gap-1 overflow-hidden text-[10px] font-semibold tracking-tight whitespace-nowrap sm:text-[11px]"
                          >
                            <Icon className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" />
                            <span className="max-w-[68px] truncate" style={{ maxWidth: 68 }}>
                              {item.label.split(' ')[0]}
                            </span>
                          </div>
                        </foreignObject>
                      ) : (
                        <foreignObject
                          x={iconPos.x - 14}
                          y={iconPos.y - 14}
                          width={28}
                          height={28}
                          className="pointer-events-none"
                        >
                          <div className="flex h-full w-full items-center justify-center">
                            <Icon className="h-4 w-4 text-[var(--ink)]" />
                          </div>
                        </foreignObject>
                      )}
                    </g>
                  );
                })}
              </svg>

              {/* Sub-ações externas tangenciais ao arco expandido com aura na cor do tema no hover/foco */}
              {focusedItem && activeArc
                ? focusedItem.subActions.map((sub, sIdx) => {
                    const midAngle = activeArc.mid;
                    const countSub = focusedItem.subActions.length;
                    const spread = countSub > 1 ? 23 : 0;
                    const offset = (sIdx - (countSub - 1) / 2) * spread;
                    const angle = midAngle + offset;
                    const pos = polarToCartesian(CENTER, CENTER, SUB_PILL_R, angle);
                    const clampedLeftPct = Math.min(91, Math.max(9, (pos.x / DIAL_SIZE) * 100));
                    const clampedTopPct = Math.min(93, Math.max(7, (pos.y / DIAL_SIZE) * 100));
                    const norm = ((angle % 360) + 360) % 360;
                    const subRot = norm > 95 && norm < 265 ? norm + 180 : norm;
                    const isSubActive = hoveredSubId === sub.id;
                    const isSelecting = selectingSubId === sub.id;

                    return (
                      <button
                        key={sub.id}
                        type="button"
                        data-testid={`radial-subaction-${sub.id}`}
                        data-sub-active={isSubActive ? 'true' : 'false'}
                        data-selecting={isSelecting ? 'true' : 'false'}
                        onPointerEnter={() => setHoveredSubId(sub.id)}
                        onPointerLeave={() => setHoveredSubId((prev) => (prev === sub.id ? null : prev))}
                        onMouseEnter={() => setHoveredSubId(sub.id)}
                        onMouseLeave={() => setHoveredSubId((prev) => (prev === sub.id ? null : prev))}
                        onFocus={() => setHoveredSubId(sub.id)}
                        onBlur={() => setHoveredSubId((prev) => (prev === sub.id ? null : prev))}
                        onClick={() => executeSubAction(sub)}
                        style={
                          {
                            left: `${clampedLeftPct}%`,
                            top: `${clampedTopPct}%`,
                            '--sub-rot': `${subRot}deg`,
                          } as React.CSSProperties
                        }
                        className="radial-sub-pill absolute z-20 hidden rounded-full px-3.5 py-1.5 text-[11px] font-semibold whitespace-nowrap sm:block"
                      >
                        {sub.label}
                      </button>
                    );
                  })
                : null}

              {/* Disco central One Clay com leitura numérica ao vivo */}
              <div className="radial-hub-center-disc pointer-events-none absolute top-1/2 left-1/2 flex h-[36%] w-[36%] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full p-3 text-center">
                {focusedItem ? (
                  <>
                    <div className="studio-display-num text-[34px] font-semibold text-[var(--ink)] sm:text-[42px]">
                      {focusedItem.metricValue}
                    </div>
                    <div className="mt-0.5 text-[10.5px] leading-tight text-[var(--ink-2)]">
                      {focusedItem.metricUnit}
                    </div>
                  </>
                ) : (
                  <div className="text-base font-medium tracking-[-0.02em] text-[var(--ink)]">
                    Para onde?
                  </div>
                )}
              </div>
            </div>

            {focusedItem && focusedItem.subActions.length > 0 ? (
              <div
                data-testid="radial-mobile-subactions"
                className="mt-4 flex flex-wrap items-center justify-center gap-2 sm:hidden"
              >
                {focusedItem.subActions.map((sub) => {
                  const isSelecting = selectingSubId === sub.id;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      data-testid={`radial-mobile-subaction-${sub.id}`}
                      data-selecting={isSelecting ? 'true' : 'false'}
                      onClick={() => executeSubAction(sub)}
                      className={`pressable inline-flex h-10 items-center justify-center rounded-full border px-4 text-xs font-semibold whitespace-nowrap transition-colors ${
                        isSelecting
                          ? 'border-[var(--accent)] bg-[var(--ink)] text-[var(--bg-canvas)]'
                          : 'clay-nav-active-pill border-[var(--line-strong)] text-[var(--ink)]'
                      }`}
                    >
                      {sub.label}
                    </button>
                  );
                })}
              </div>
            ) : null}

            <div className="mt-4 flex flex-wrap items-center justify-center gap-3 sm:mt-5">
              {onOpenCalendar && !focusedItem?.subActions.some((sub) => sub.action === 'calendar') ? (
                <button
                  type="button"
                  data-testid="radial-hub-open-calendar"
                  onClick={() => {
                    closeHub();
                    onOpenCalendar();
                  }}
                  className="clay-nav-active-pill pressable inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[11px] font-semibold text-[var(--ink)]"
                >
                  <Calendar className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                  Calendário
                </button>
              ) : null}
              <p className="hidden text-[11px] text-[var(--ink-3)] sm:inline">
                Passe ou use as setas · <kbd className="font-semibold text-[var(--ink)]">Enter</kbd> abre ·{' '}
                <kbd className="font-semibold text-[var(--ink)]">Esc</kbd> fecha
              </p>
              <button
                type="button"
                aria-label="Fechar atalho central"
                onClick={closeHub}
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
