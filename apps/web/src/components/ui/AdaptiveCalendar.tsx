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
  onQuickAdd?: (iso: string) => void;
}

interface DayEventSummary {
  id: string;
  label: string;
  kind: 'entrega' | 'prazo' | 'financeiro';
  orderId?: string;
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
  onQuickAdd,
}) => {
  const initialIso = todayIso();
  const reduceMotion = useReducedMotion();
  const springCal = reduceMotion
    ? { duration: 0 }
    : { type: 'spring' as const, duration: 0.28, bounce: 0.14 };
  const [viewMode, setViewMode] = useState<'week' | 'month'>('week');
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
  const primaryEvent = selectedEvents[0];

  const handleShiftMonth = (delta: number) => {
    setCursorDate((prev) => new Date(prev.getFullYear(), prev.getMonth() + delta, 1));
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
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Mês anterior"
            onClick={() => handleShiftMonth(-1)}
            className="tactile-circle-btn grid h-8 w-8 place-items-center rounded-full"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="Próximo mês"
            onClick={() => handleShiftMonth(1)}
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

      {/* Grade rebaixada com tile flutuante deslizante */}
      <div className="cal-well mt-3 rounded-2xl p-2">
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
      </div>

      {/* Barra inferior rebaixada com transição suave do evento do dia + botão circular '+' */}
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            if (primaryEvent?.orderId && onOpenOrder) onOpenOrder(primaryEvent.orderId);
          }}
          className="cal-well flex min-h-[38px] min-w-0 flex-1 items-center gap-2 overflow-hidden rounded-full px-3.5 text-left text-xs transition-colors hover:border-[var(--ink)]/40"
        >
          <span className="accent-dynamic-bar h-3.5 w-1 shrink-0 rounded-full" aria-hidden="true" />
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={`${selectedIso}-${primaryEvent?.id ?? 'empty'}`}
              initial={reduceMotion ? false : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.14, ease: [0.23, 1, 0.32, 1] }}
              className="truncate text-[var(--ink-2)]"
            >
              {primaryEvent
                ? `${primaryEvent.label}${selectedEvents.length > 1 ? ` (+${selectedEvents.length - 1})` : ''}`
                : 'Nenhum evento agendado'}
            </motion.span>
          </AnimatePresence>
        </button>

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
