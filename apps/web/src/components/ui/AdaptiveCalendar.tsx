import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { orderCode } from '../../domain/calc.js';
import { formatDateBr, todayIso } from '../../domain/dates.js';
import type { ErpDatabase } from '../../domain/types.js';

interface AdaptiveCalendarProps {
  db: ErpDatabase;
  onSelectDate?: (iso: string) => void;
  onOpenOrder?: (orderId: string) => void;
  onNavigateModule?: (tab: string) => void;
  onQuickAdd?: (iso: string) => void;
}

interface DayEventSummary {
  id: string;
  label: string;
  kind: 'entrega' | 'prazo' | 'financeiro';
  orderId?: string;
  targetModule?: string;
}

const WEEKDAY_INITIALS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'] as const;
const WEEKDAY_NAMES = [
  'Domingo',
  'Segunda',
  'Terça',
  'Quarta',
  'Quinta',
  'Sexta',
  'Sábado',
] as const;
const MONTH_NAMES = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
] as const;

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseIsoDate(iso: string): Date {
  const parts = iso.split('-').map(Number);
  return new Date(parts[0] || 2026, (parts[1] || 1) - 1, parts[2] || 1);
}

/**
 * Calendário tátil monocromático Semana <-> Mês (Vídeo 2).
 * Mantém a grade de 6 semanas montada e faz transição por clip-path/opacity (zero layout thrash).
 */
export const AdaptiveCalendar: React.FC<AdaptiveCalendarProps> = ({
  db,
  onSelectDate,
  onOpenOrder,
  onNavigateModule,
  onQuickAdd,
}) => {
  const initialIso = todayIso();
  const reduceMotion = useReducedMotion();
  const springCal = reduceMotion
    ? { duration: 0 }
    : { type: 'spring' as const, duration: 0.28, bounce: 0.14 };
  const [viewMode, setViewMode] = useState<'week' | 'month' | 'year'>('week');
  const [selectedIso, setSelectedIso] = useState(initialIso);
  const [cursorDate, setCursorDate] = useState(() => parseIsoDate(initialIso));

  const eventsByDate = useMemo(() => {
    const map = new Map<string, DayEventSummary[]>();
    const add = (iso: string | undefined, ev: DayEventSummary) => {
      if (!iso) return;
      const list = map.get(iso);
      if (list) list.push(ev);
      else map.set(iso, [ev]);
    };

    for (const p of db.pedidos) {
      if (p.fase === 'cancelado' || p.fase === 'perdido') continue;
      if (p.entrega?.status === 'agendado' && p.entrega.data) {
        add(p.entrega.data, {
          id: `ent-${p.id}`,
          label: `Entrega ${orderCode(p)}${p.entrega.hora ? ` · ${p.entrega.hora}` : ''}`,
          kind: 'entrega',
          orderId: p.id,
        });
      } else if (p.prazo) {
        add(p.prazo, {
          id: `prz-${p.id}`,
          label: `Prazo ${orderCode(p)}`,
          kind: 'prazo',
          orderId: p.id,
        });
      }
    }

    for (const f of db.financeiro) {
      if (f.pago || f.cancelado || !f.vencimento) continue;
      add(f.vencimento, {
        id: `fin-${f.id}`,
        label: `${f.tipo === 'receber' ? 'Receber' : 'Pagar'} · ${f.descricao}`,
        kind: 'financeiro',
        targetModule: 'financeiro',
      });
    }

    return map;
  }, [db.financeiro, db.pedidos]);

  const monthCells = useMemo(() => {
    const year = cursorDate.getFullYear();
    const month = cursorDate.getMonth();
    const firstDay = new Date(year, month, 1);
    const startOffset = firstDay.getDay();
    const startDate = new Date(year, month, 1 - startOffset);
    const cells: Array<{ iso: string; dayNum: number; inMonth: boolean }> = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + i);
      cells.push({
        iso: toIsoDate(d),
        dayNum: d.getDate(),
        inMonth: d.getMonth() === month,
      });
    }
    return cells;
  }, [cursorDate]);

  const selectedDateObj = parseIsoDate(selectedIso);
  const selectedRowIndex = useMemo(() => {
    const idx = monthCells.findIndex((c) => c.iso === selectedIso);
    return idx >= 0 ? Math.floor(idx / 7) : 0;
  }, [monthCells, selectedIso]);

  const visibleCells = viewMode === 'week'
    ? monthCells.slice(selectedRowIndex * 7, selectedRowIndex * 7 + 7)
    : monthCells;

  const selectedEvents = eventsByDate.get(selectedIso) ?? [];

  const yearMonthCounts = useMemo(() => {
    const year = cursorDate.getFullYear();
    const counts = new Array<number>(12).fill(0);
    for (const [iso, list] of eventsByDate.entries()) {
      const y = Number(iso.slice(0, 4));
      const m = Number(iso.slice(5, 7)) - 1;
      if (y === year && m >= 0 && m < 12) {
        counts[m] = (counts[m] ?? 0) + list.length;
      }
    }
    return counts;
  }, [cursorDate, eventsByDate]);

  const handleShiftPeriod = (delta: number) => {
    if (viewMode === 'week') {
      const next = parseIsoDate(selectedIso);
      next.setDate(next.getDate() + delta * 7);
      const nextIso = toIsoDate(next);
      setSelectedIso(nextIso);
      setCursorDate(next);
      return;
    }
    if (viewMode === 'year') {
      setCursorDate((prev) => new Date(prev.getFullYear() + delta, prev.getMonth(), 1));
      return;
    }
    setCursorDate((prev) => new Date(prev.getFullYear(), prev.getMonth() + delta, 1));
  };

  const handleEventClick = (ev: DayEventSummary) => {
    if (ev.orderId && onOpenOrder) {
      onOpenOrder(ev.orderId);
      return;
    }
    if (ev.targetModule && onNavigateModule) {
      onNavigateModule(ev.targetModule);
    }
  };

  const handlePickDay = (iso: string) => {
    setSelectedIso(iso);
    setCursorDate(parseIsoDate(iso));
    onSelectDate?.(iso);
  };

  return (
    <section
      data-testid="adaptive-calendar"
      aria-label="Calendário de prazos e entregas"
      className="studio-panel rounded-[26px] p-4"
    >
      {/* Topo: Toggle Semana <-> Mês e navegação de mês */}
      <div className="flex items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Modo do calendário"
          className="cal-well relative inline-flex rounded-full p-0.5 text-[11px] font-semibold"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'week'}
            onClick={() => setViewMode('week')}
            className={`pressable relative rounded-full px-3 py-1 transition-colors ${
              viewMode === 'week' ? 'text-[var(--ink)]' : 'text-[var(--ink-3)] hover:text-[var(--ink)]'
            }`}
          >
            {viewMode === 'week' ? (
              <motion.span
                layoutId="cal-mode-thumb"
                data-testid="cal-mode-thumb"
                transition={springCal}
                aria-hidden="true"
                className="cal-day-float absolute inset-0 rounded-full"
              />
            ) : null}
            <span className="relative z-10">Semana</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'month'}
            onClick={() => setViewMode('month')}
            className={`pressable relative rounded-full px-3 py-1 transition-colors ${
              viewMode === 'month' ? 'text-[var(--ink)]' : 'text-[var(--ink-3)] hover:text-[var(--ink)]'
            }`}
          >
            {viewMode === 'month' ? (
              <motion.span
                layoutId="cal-mode-thumb"
                data-testid="cal-mode-thumb"
                transition={springCal}
                aria-hidden="true"
                className="cal-day-float absolute inset-0 rounded-full"
              />
            ) : null}
            <span className="relative z-10">Mês</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'year'}
            onClick={() => setViewMode('year')}
            className={`pressable relative rounded-full px-3 py-1 transition-colors ${
              viewMode === 'year' ? 'text-[var(--ink)]' : 'text-[var(--ink-3)] hover:text-[var(--ink)]'
            }`}
          >
            {viewMode === 'year' ? (
              <motion.span
                layoutId="cal-mode-thumb"
                data-testid="cal-mode-thumb"
                transition={springCal}
                aria-hidden="true"
                className="cal-day-float absolute inset-0 rounded-full"
              />
            ) : null}
            <span className="relative z-10">Ano</span>
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label={viewMode === 'week' ? 'Semana anterior' : viewMode === 'year' ? 'Ano anterior' : 'Mês anterior'}
            onClick={() => handleShiftPeriod(-1)}
            className="tactile-circle-btn grid h-8 w-8 place-items-center rounded-full"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label={viewMode === 'week' ? 'Próxima semana' : viewMode === 'year' ? 'Próximo ano' : 'Próximo mês'}
            onClick={() => handleShiftPeriod(1)}
            className="tactile-circle-btn grid h-8 w-8 place-items-center rounded-full"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Leitura editorial da data selecionada (ref. SaveInta...AQN8z_u) */}
      <div className="mt-3 flex items-end justify-between gap-2 px-1">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={selectedIso}
            initial={reduceMotion ? false : { opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
            className="studio-display-num text-[44px] font-light text-[var(--ink)]"
          >
            {String(selectedDateObj.getDate()).padStart(2, '0')}
          </motion.div>
        </AnimatePresence>
        <div className="text-right">
          <div className="text-xs font-semibold text-[var(--ink)]">
            {WEEKDAY_NAMES[selectedDateObj.getDay()]}
          </div>
          <div className="text-[11px] text-[var(--ink-3)]">
            {MONTH_NAMES[cursorDate.getMonth()]} {cursorDate.getFullYear()}
          </div>
        </div>
      </div>

      {/* Grade rebaixada: Semana / Mês (dias) ou Ano (12 meses clicáveis) */}
      <div className="cal-well mt-3 rounded-2xl p-2">
        {viewMode === 'year' ? (
          <div data-testid="cal-year-grid" className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
            {MONTH_NAMES.map((mName, mIdx) => {
              const evCount = yearMonthCounts[mIdx] ?? 0;
              const isCurrentMonth =
                cursorDate.getMonth() === mIdx && cursorDate.getFullYear() === selectedDateObj.getFullYear();
              return (
                <button
                  key={mName}
                  type="button"
                  onClick={() => {
                    const next = new Date(cursorDate.getFullYear(), mIdx, 1);
                    setCursorDate(next);
                    setSelectedIso(toIsoDate(next));
                    setViewMode('month');
                  }}
                  className={`pressable flex flex-col items-center justify-center rounded-xl px-2 py-2.5 text-xs transition-colors ${
                    isCurrentMonth
                      ? 'cal-day-float font-semibold text-[var(--ink)]'
                      : 'text-[var(--ink-2)] hover:bg-[var(--surface)]/55 hover:text-[var(--ink)]'
                  }`}
                >
                  <span>{mName.slice(0, 3)}</span>
                  <span className={`num mt-0.5 text-[10px] font-semibold ${evCount > 0 ? 'text-[var(--accent-text)]' : 'text-[var(--ink-3)]'}`}>
                    {evCount > 0 ? `${evCount} ev.` : '—'}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <>
            <div className="mb-1 grid grid-cols-7 text-center text-[10.5px] font-semibold text-[var(--ink-3)]">
              {WEEKDAY_INITIALS.map((letter, idx) => (
                <span key={idx} className="py-0.5">
                  {letter}
                </span>
              ))}
            </div>

            <motion.div
              layout={!reduceMotion}
              data-testid="cal-grid"
              data-mode={viewMode}
              transition={springCal}
              className="cal-grid-morph grid grid-cols-7 gap-0.5"
            >
              {visibleCells.map((cell) => {
                const isSelected = cell.iso === selectedIso;
                const isToday = cell.iso === initialIso;
                const count = eventsByDate.get(cell.iso)?.length ?? 0;
                return (
                  <button
                    key={cell.iso}
                    type="button"
                    aria-label={`${formatDateBr(cell.iso)}${count > 0 ? `, ${count} evento(s)` : ''}`}
                    aria-pressed={isSelected}
                    onClick={() => handlePickDay(cell.iso)}
                    className={`pressable num relative flex h-9 flex-col items-center justify-center rounded-xl text-xs font-medium transition-colors ${
                      isSelected
                        ? 'font-bold text-[var(--ink)]'
                        : cell.inMonth
                          ? 'text-[var(--ink)] hover:bg-[var(--surface)]/55'
                          : 'text-[var(--ink-3)]/55 hover:bg-[var(--surface)]/40'
                    } ${isToday && !isSelected ? 'ring-1.5 ring-[var(--accent)]' : ''}`}
                  >
                    {isSelected ? (
                      <motion.span
                        layoutId="cal-selected-tile"
                        data-testid="cal-selected-tile"
                        transition={springCal}
                        aria-hidden="true"
                        className="cal-day-float absolute inset-0 rounded-xl"
                      />
                    ) : null}
                    <span className="relative z-10">{cell.dayNum}</span>
                    {count > 0 ? (
                      <span className="relative z-10 mt-0.5 flex items-center gap-0.5" aria-hidden="true">
                        {Array.from({ length: Math.min(3, count) }).map((_, dotIdx) => (
                          <span
                            key={dotIdx}
                            className={`h-1.5 w-1.5 rounded-full ${
                              isSelected ? 'accent-dynamic-bar' : 'bg-[var(--accent)]'
                            }`}
                          />
                        ))}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </motion.div>
          </>
        )}
      </div>

      {/* Lista completa clicável de eventos da data (redireciona para OS/Orçamento ou Financeiro) */}
      <div className="mt-3 flex items-start gap-2">
        <div className="max-h-36 min-w-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
          {selectedEvents.length === 0 ? (
            <div className="cal-well flex min-h-[38px] items-center gap-2 rounded-full px-3.5 text-xs text-[var(--ink-3)]">
              <span className="accent-dynamic-bar h-3.5 w-1 shrink-0 rounded-full" aria-hidden="true" />
              <span>Nenhum evento agendado nesta data</span>
            </div>
          ) : (
            selectedEvents.map((ev) => (
              <button
                key={ev.id}
                type="button"
                data-testid={`cal-event-${ev.id}`}
                onClick={() => handleEventClick(ev)}
                className="cal-well pressable flex min-h-[36px] w-full items-center justify-between gap-2 overflow-hidden rounded-full px-3.5 py-1.5 text-left text-xs transition-colors hover:border-[var(--accent)]"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="accent-dynamic-bar h-3.5 w-1 shrink-0 rounded-full" aria-hidden="true" />
                  <span className="truncate font-medium text-[var(--ink)]">{ev.label}</span>
                </span>
                <span className="shrink-0 text-[10px] font-semibold text-[var(--accent-text)]">
                  {ev.kind === 'financeiro' ? 'Financeiro →' : 'Abrir →'}
                </span>
              </button>
            ))
          )}
        </div>

        {onQuickAdd ? (
          <button
            type="button"
            aria-label={`Novo orçamento para ${formatDateBr(selectedIso)}`}
            title="Novo orçamento"
            onClick={() => onQuickAdd(selectedIso)}
            className="tactile-circle-btn grid h-9 w-9 shrink-0 place-items-center rounded-full"
          >
            <Plus className="h-4 w-4" strokeWidth={2} />
          </button>
        ) : null}
      </div>
    </section>
  );
};
