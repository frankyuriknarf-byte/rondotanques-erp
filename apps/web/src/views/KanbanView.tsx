import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  Calculator,
  Calendar,
  ChevronDown,
  Clock,
  FileText,
  Layers,
  Plus,
  RotateCcw,
  Truck,
} from 'lucide-react';
import {
  calcOrderTotals,
  classifyOrderManchester,
  isNfPending,
  isOrderLate,
  isOrderParked,
  lastOrderMove,
  orderCode,
} from '../domain/calc.js';
import { CONDICOES, formatOrderPhase, MANCHESTER_META } from '../domain/constants.js';
import { daysSinceTs, daysToIso, formatDateBr, formatDateTimeBr, isoOfTs, normText, todayIso } from '../domain/dates.js';
import { formatBrl } from '../domain/money.js';
import type { ErpDatabase, ManchesterColor, Order } from '../domain/types.js';
import { useErp } from '../store/erpStore.js';
import { useSecurityConfirm } from '../components/auth/SecurityConfirmModal.js';
import { TactileToggle } from '../components/common/TactileToggle.js';
import { NfseEmissionModal } from '../components/fiscal/NfseEmissionModal.js';
import { evaluateNfseEligibility } from '../domain/nfse.js';
import { useContextMenu } from '../components/common/ContextMenu.js';
import { VehiclePlatesBadge } from '../components/common/VehiclePlatesBadge.js';
import { useApprovalAuthorizer } from '../components/orders/ApprovalAuthorizerModal.js';
import { PresetServicesShelf, type PresetLaunchRequest } from '../components/kanban/PresetServicesShelf.js';
import { Modal } from '../components/ui/Overlays.js';
import { PrintPreviewModal, type PrintDocumentPayload } from '../components/print/PrintPreviewModal.js';
import { CalculadoraDinamicaPanel } from '../modules/calculadora-dinamica/ui/CalculadoraDinamicaPanel.js';
import type { MultiMaterialSummary } from '../modules/calculadora-dinamica/domain/multiMaterial.js';

const MANCHESTER_DOT_STYLES: Record<
  ManchesterColor,
  { dotClass: string; ringClass: string; rule: string }
> = {
  azul: {
    dotClass: 'bg-[var(--blue)]',
    ringClass: 'ring-[var(--blue)]/40',
    rule: 'Orçamentos ativos em análise ou aguardando aprovação dentro da validade.',
  },
  amarelo: {
    dotClass: 'bg-[var(--amber)]',
    ringClass: 'ring-[var(--amber)]/45',
    rule: 'Ordens em Execução, Qualidade ou Entrega dentro do prazo combinado.',
  },
  vermelho: {
    dotClass: 'bg-[var(--red)]',
    ringClass: 'ring-[var(--red)]/45',
    rule: 'Prazo ou parcela vencida, orçamento sem retorno, pausado, cancelado ou recusado.',
  },
  verde: {
    dotClass: 'bg-[var(--ink)]',
    ringClass: 'ring-[var(--ink)]/40',
    rule: 'Serviços concluídos em todas as etapas com pagamento verificado e consolidado.',
  },
};

interface KanbanViewProps {
  onNewQuote: () => void;
  onOpenOrder: (orderId: string) => void;
}

type ColId = 'orc' | 'exec' | 'ent' | 'park';
type BoardColId = 'orc' | 'exec' | 'ent';
type KanbanPeriodMode = 'currentMonth' | 'prevMonth' | 'year' | 'custom' | 'all';

interface PeriodBounds {
  startMs: number;
  endMs: number;
  label: string;
}

const PERIOD_MODE_OPTIONS: ReadonlyArray<readonly [KanbanPeriodMode, string]> = [
  ['currentMonth', 'Mês atual'],
  ['prevMonth', 'Mês anterior'],
  ['year', 'Ano'],
  ['custom', 'Período'],
  ['all', 'Todos'],
];

function getMonthBounds(year: number, monthIndex0: number): PeriodBounds {
  const start = new Date(year, monthIndex0, 1, 0, 0, 0, 0);
  const end = new Date(year, monthIndex0 + 1, 0, 23, 59, 59, 999);
  const label = start
    .toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' })
    .replace('.', '');
  return { startMs: start.getTime(), endMs: end.getTime(), label };
}

function parseIsoBoundaryMs(iso: string, edge: 'start' | 'end'): number | null {
  const parts = iso.slice(0, 10).split('-').map(Number);
  const y = parts[0];
  const m = parts[1];
  const d = parts[2];
  if (!y || !m || !d) return null;
  return edge === 'start'
    ? new Date(y, m - 1, d, 0, 0, 0, 0).getTime()
    : new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
}

function getOrderReferenceTs(p: Order): number {
  if (p.fase === 'concluido') return p.concluidoEm ?? p.criado;
  if (p.fase === 'cancelado' || p.fase === 'perdido') return p.canceladoEm ?? lastOrderMove(p);
  return p.criado;
}

function isOrderClosedPhase(p: Order): boolean {
  return p.fase === 'concluido' || p.fase === 'cancelado' || p.fase === 'perdido';
}

function matchesKanbanPeriod(
  p: Order,
  mode: KanbanPeriodMode,
  bounds: PeriodBounds | null,
  includePrevOpen: boolean,
): boolean {
  if (mode === 'all' || !bounds) return true;
  const ts = getOrderReferenceTs(p);
  if (ts >= bounds.startMs && ts <= bounds.endMs) return true;
  if (mode === 'currentMonth' && includePrevOpen && !isOrderClosedPhase(p) && ts < bounds.startMs) {
    return true;
  }
  return false;
}

function getAdvanceActionMeta(order: Order): { ariaLabel: string; shortHint: string } {
  if (order.fase === 'orcamento') {
    return { ariaLabel: `Avançar ${orderCode(order)} para Execução`, shortHint: 'Aprovar' };
  }
  if (order.fase === 'producao') {
    return { ariaLabel: `Avançar ${orderCode(order)} para Qualidade`, shortHint: 'Qualidade' };
  }
  if (order.fase === 'qualidade') {
    return { ariaLabel: `Avançar ${orderCode(order)} — abrir conferência`, shortHint: 'Conferir' };
  }
  if (order.fase === 'expedicao') {
    return { ariaLabel: `Avançar ${orderCode(order)} — concluir entrega`, shortHint: 'Concluir' };
  }
  return { ariaLabel: `Avançar ${orderCode(order)} — abrir quitação`, shortHint: 'Quitar' };
}

function colOfOrder(p: Order, db: ErpDatabase, includeExecuted = false): ColId | null {
  const manchester = classifyOrderManchester(p, db);
  if (manchester.isExecutedArchive && !includeExecuted) return null;
  if (p.fase === 'orcamento') return isOrderParked(p, db) ? 'park' : 'orc';
  if (p.fase === 'producao' || p.fase === 'qualidade') return 'exec';
  if (p.fase === 'expedicao' || p.fase === 'concluido') return 'ent';
  return 'park';
}

function getOrderDelayLabel(p: Order, db: ErpDatabase): string | null {
  if (p.fase === 'orcamento') {
    const valDays = daysToIso(p.validade);
    if (valDays !== null && valDays < 0) return `Validade vencida (${-valDays}d)`;
    if (p.enviado && daysSinceTs(p.enviadoEm ?? p.criado) >= db.config.diasSemRetorno) {
      return `Sem retorno há ${daysSinceTs(p.enviadoEm ?? p.criado)}d`;
    }
    return null;
  }
  if (isOrderLate(p)) {
    const days = daysToIso(p.prazo);
    return days !== null ? `${-days}d atraso` : 'Atrasado';
  }
  if (p.fase === 'expedicao' && p.entrega?.status === 'agendado') {
    const entDays = daysToIso(p.entrega.data);
    if (entDays !== null && entDays < 0) return `Entrega atrasada (${-entDays}d)`;
  }
  if (p.pausado && daysSinceTs(p.pausado.ts) >= db.config.diasParado) {
    return `Pausado há ${daysSinceTs(p.pausado.ts)}d`;
  }
  if ((p.fase === 'producao' || p.fase === 'qualidade') && daysSinceTs(lastOrderMove(p)) >= db.config.diasParado) {
    return `Parado há ${daysSinceTs(lastOrderMove(p))}d`;
  }
  return null;
}

export const KanbanView: React.FC<KanbanViewProps> = ({ onNewQuote, onOpenOrder }) => {
  const { db, user, saveOrder, approve, backPhase, toQuality, inspect, revive, pause, resume, notify } = useErp();
  const ctxMenu = useContextMenu();
  const { confirmWithPassword, securityModal } = useSecurityConfirm();
  const { requestAuthorization, authorizerModal } = useApprovalAuthorizer();
  const [filter, setFilter] = useState<'todos' | 'atrasados' | 'prioridade' | 'pausados' | 'hoje' | 'nf'>('todos');
  const [periodMode, setPeriodMode] = useState<KanbanPeriodMode>('currentMonth');
  const [periodYear, setPeriodYear] = useState(() => String(new Date().getFullYear()));
  const [periodFrom, setPeriodFrom] = useState(() => `${todayIso().slice(0, 7)}-01`);
  const [periodTo, setPeriodTo] = useState(() => {
    const now = new Date();
    const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    return `${todayIso().slice(0, 7)}-${String(last).padStart(2, '0')}`;
  });
  const [includePrevOpen, setIncludePrevOpen] = useState(true);
  const [mobileCol, setMobileCol] = useState<BoardColId>('orc');
  const reduceMotion = useReducedMotion();
  const [manchesterFilter, setManchesterFilter] = useState<ManchesterColor | null>(null);
  const [legendOpen, setLegendOpen] = useState(false);
  const legendRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [laneOpen, setLaneOpen] = useState(true);
  const [executedOpen, setExecutedOpen] = useState(true);
  const [dragCol, setDragCol] = useState<'orc' | 'exec' | 'ent' | null>(null);
  const [launchReq, setLaunchReq] = useState<PresetLaunchRequest | null>(null);
  const [calcOpen, setCalcOpen] = useState(false);
  const [printDoc, setPrintDoc] = useState<PrintDocumentPayload | null>(null);
  const [dndRequest, setDndRequest] = useState<{
    order: Order;
    targetCol: 'orc' | 'exec' | 'ent';
    targetFase: Order['fase'];
    requiresReasonAndPassword: boolean;
  } | null>(null);
  const [dndReason, setDndReason] = useState('');
  const [nfseOrderId, setNfseOrderId] = useState<string | null>(null);
  const nfseOrder = useMemo(
    () => (nfseOrderId ? db.pedidos.find((o) => o.id === nfseOrderId) ?? null : null),
    [db.pedidos, nfseOrderId],
  );

  useEffect(() => {
    if (!legendOpen) return;
    const onOutside = (e: PointerEvent) => {
      if (legendRef.current && !legendRef.current.contains(e.target as Node)) setLegendOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[data-idle-lock]') !== null) return;
      if (e.key === 'Escape') setLegendOpen(false);
    };
    window.addEventListener('pointerdown', onOutside, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onOutside, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [legendOpen]);

  const periodYears = useMemo(() => {
    const curYr = new Date().getFullYear();
    const years = new Set<string>([String(curYr - 1), String(curYr), String(curYr + 1)]);
    for (const p of db.pedidos) {
      years.add(String(new Date(getOrderReferenceTs(p)).getFullYear()));
    }
    return [...years].sort((a, b) => b.localeCompare(a));
  }, [db.pedidos]);

  const periodBounds = useMemo<PeriodBounds | null>(() => {
    const now = new Date();
    if (periodMode === 'all') return null;
    if (periodMode === 'currentMonth') return getMonthBounds(now.getFullYear(), now.getMonth());
    if (periodMode === 'prevMonth') return getMonthBounds(now.getFullYear(), now.getMonth() - 1);
    if (periodMode === 'year') {
      const yr = Number(periodYear) || now.getFullYear();
      return {
        startMs: new Date(yr, 0, 1, 0, 0, 0, 0).getTime(),
        endMs: new Date(yr, 11, 31, 23, 59, 59, 999).getTime(),
        label: `Ano ${yr}`,
      };
    }
    const loIso = periodFrom <= periodTo ? periodFrom : periodTo;
    const hiIso = periodFrom <= periodTo ? periodTo : periodFrom;
    const startMs = parseIsoBoundaryMs(loIso, 'start');
    const endMs = parseIsoBoundaryMs(hiIso, 'end');
    if (startMs === null || endMs === null) return null;
    return {
      startMs,
      endMs,
      label: `${formatDateBr(loIso)} a ${formatDateBr(hiIso)}`,
    };
  }, [periodMode, periodYear, periodFrom, periodTo]);

  const periodScopedOrders = useMemo(
    () => db.pedidos.filter((p) => matchesKanbanPeriod(p, periodMode, periodBounds, includePrevOpen)),
    [db.pedidos, periodMode, periodBounds, includePrevOpen],
  );

  const manchesterCounts = useMemo(() => {
    const counts: Record<ManchesterColor, number> = { azul: 0, amarelo: 0, vermelho: 0, verde: 0 };
    for (const p of periodScopedOrders) {
      counts[classifyOrderManchester(p, db).color] += 1;
    }
    return counts;
  }, [db, periodScopedOrders]);

  const delayStats = useMemo(() => {
    const byCol: Record<BoardColId, number> = { orc: 0, exec: 0, ent: 0 };
    for (const p of periodScopedOrders) {
      const col = colOfOrder(p, db);
      if (col !== 'orc' && col !== 'exec' && col !== 'ent') continue;
      if (getOrderDelayLabel(p, db) !== null) {
        byCol[col] += 1;
      }
    }
    return { byCol, total: byCol.orc + byCol.exec + byCol.ent };
  }, [db, periodScopedOrders]);

  const rankByOrderId = useMemo(() => {
    const sorted = periodScopedOrders
      .filter((p) => p.fase !== 'cancelado' && p.fase !== 'perdido')
      .slice()
      .sort((a, b) => b.criado - a.criado);
    const map = new Map<string, 1 | 2>();
    if (sorted[0]) map.set(sorted[0].id, 1);
    if (sorted[1]) map.set(sorted[1].id, 2);
    return map;
  }, [periodScopedOrders]);

  const paidByOrderId = useMemo(() => {
    const map = new Map<string, { paidCents: number; openCents: number; fullyPaid: boolean }>();
    for (const f of db.financeiro) {
      if (!f.ref || f.tipo !== 'receber' || f.cancelado) continue;
      const cur = map.get(f.ref) ?? { paidCents: 0, openCents: 0, fullyPaid: false };
      if (f.pago) cur.paidCents += f.valorCents;
      else cur.openCents += f.valorCents;
      cur.fullyPaid = cur.paidCents > 0 && cur.openCents === 0;
      map.set(f.ref, cur);
    }
    return map;
  }, [db.financeiro]);

  const filteredBoard = useMemo(() => {
    const q = normText(query);
    const includeGreen = manchesterFilter === 'verde';
    return periodScopedOrders
      .filter((p) => {
        const col = colOfOrder(p, db, includeGreen);
        if (col !== 'orc' && col !== 'exec' && col !== 'ent') return false;
        if (manchesterFilter && classifyOrderManchester(p, db).color !== manchesterFilter) return false;
        if (q) {
          const cli = db.clientes.find((c) => c.id === p.clienteId)?.nome ?? '';
          const placas = p.veiculoIds
            .map((id) => {
              const v = db.veiculos.find((x) => x.id === id);
              return v ? [v.placa, ...(v.placasAdicionais ?? [])].join(' ') : '';
            })
            .join(' ');
          if (!normText(`${p.codigo} ${p.ov ?? ''} ${p.rastreio ?? ''} ${cli} ${placas}`).includes(q)) {
            return false;
          }
        }
        if (filter === 'atrasados') return getOrderDelayLabel(p, db) !== null;
        if (filter === 'prioridade') return p.prioridade === 'alta' || p.prioridade === 'urgente';
        if (filter === 'pausados') return Boolean(p.pausado);
        if (filter === 'hoje') return p.fase === 'expedicao' && p.entrega?.status === 'agendado' && p.entrega.data === todayIso();
        if (filter === 'nf') return isNfPending(p);
        return true;
      })
      .sort((a, b) => b.criado - a.criado);
  }, [db, filter, manchesterFilter, periodScopedOrders, query]);

  const parkedOrders = useMemo(
    () =>
      periodScopedOrders
        .filter((p) => colOfOrder(p, db) === 'park')
        .sort((a, b) => lastOrderMove(b) - lastOrderMove(a)),
    [db, periodScopedOrders],
  );

  const executedOrders = useMemo(
    () =>
      periodScopedOrders
        .filter((p) => classifyOrderManchester(p, db).isExecutedArchive)
        .sort((a, b) => (b.concluidoEm ?? b.criado) - (a.concluidoEm ?? a.criado)),
    [db, periodScopedOrders],
  );

  const handleAdvanceCard = (order: Order): void => {
    if (order.fase === 'orcamento') {
      requestAuthorization({
        order,
        initialDescontarEstoque: true,
        onConfirm: (payload) => approve(order.id, payload),
      });
      return;
    }
    if (order.fase === 'producao') {
      toQuality(order.id);
      return;
    }
    if (order.fase === 'qualidade') {
      notify('Abra a conferência de qualidade e entrega para avançar.', 'info');
      onOpenOrder(order.id);
      return;
    }
    if (order.fase === 'expedicao') {
      notify('Confira a NF ou OS assinada para concluir a entrega.', 'info');
      onOpenOrder(order.id);
      return;
    }
    onOpenOrder(order.id);
  };

  const cols: Array<{ id: BoardColId; nome: string; shortNome: string; desc: string; Icon: typeof FileText }> = [
    { id: 'orc', nome: 'Orçamentos', shortNome: 'Orçamentos', desc: 'Propostas em análise (Azul)', Icon: FileText },
    { id: 'exec', nome: 'Execução', shortNome: 'Execução', desc: `${db.config.etapas.join(' · ')} · Qualidade`, Icon: Layers },
    { id: 'ent', nome: 'Entrega & Quitação', shortNome: 'Entrega', desc: 'Agendar, concluir, NF e quitação', Icon: Truck },
  ];

  const colCounts = useMemo(() => {
    const counts: Record<BoardColId, number> = { orc: 0, exec: 0, ent: 0 };
    const includeGreen = manchesterFilter === 'verde';
    for (const p of filteredBoard) {
      const c = colOfOrder(p, db, includeGreen);
      if (c === 'orc' || c === 'exec' || c === 'ent') counts[c] += 1;
    }
    return counts;
  }, [db, filteredBoard, manchesterFilter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[11px] font-semibold tracking-[0.12em] text-[var(--ink-3)] uppercase">
            Fluxo operacional
          </div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[var(--ink)]">
            Orçamentos, execução e entrega
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCalcOpen(true)}
            data-testid="open-calculadora-dinamica"
            className="pressable inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3.5 text-xs font-semibold text-[var(--ink)]"
          >
            <Calculator className="h-3.5 w-3.5" />
            Calculadora Dinâmica
          </button>
          <button
            type="button"
            onClick={onNewQuote}
            className="pressable inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--ink)] px-4 text-xs font-semibold text-white"
          >
            <Plus className="h-3.5 w-3.5" /> Novo orçamento
          </button>
        </div>
      </div>

      {/* Filtro de período mensal (fecha às 23:59:59 do último dia do mês) */}
      <div
        data-testid="kanban-period-bar"
        className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-2.5 py-2 sm:px-3"
      >
        <div
          role="group"
          aria-label="Filtrar quadro por período"
          data-scroll-x="true"
          className="flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto [scrollbar-width:none] sm:flex-wrap"
        >
          {PERIOD_MODE_OPTIONS.map(([mode, label]) => {
            const active = periodMode === mode;
            return (
              <button
                key={mode}
                type="button"
                aria-pressed={active}
                data-testid={`kanban-period-${mode}`}
                onClick={() => setPeriodMode(mode)}
                className={`pressable h-8 shrink-0 rounded-full px-2.5 text-xs font-medium whitespace-nowrap transition-colors duration-150 sm:px-3 ${
                  active
                    ? 'bg-[var(--ink)] font-semibold text-white'
                    : 'text-[var(--ink-2)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]'
                }`}
              >
                {label}
              </button>
            );
          })}

          {periodMode === 'year' ? (
            <select
              aria-label="Ano do quadro"
              value={periodYear}
              onChange={(e) => setPeriodYear(e.target.value)}
              className="h-9 rounded-full border border-[var(--line-strong)] bg-[var(--surface-muted)] px-3 text-xs font-medium text-[var(--ink)] outline-none focus:border-[var(--accent)] sm:h-8"
            >
              {periodYears.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          ) : null}

          {periodMode === 'custom' ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <label className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-3)]">
                De
                <input
                  type="date"
                  aria-label="Data inicial do quadro"
                  value={periodFrom}
                  onChange={(e) => setPeriodFrom(e.target.value)}
                  className="h-9 rounded-full border border-[var(--line-strong)] bg-[var(--surface-muted)] px-2.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)] sm:h-8"
                />
              </label>
              <label className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-3)]">
                Até
                <input
                  type="date"
                  aria-label="Data final do quadro"
                  value={periodTo}
                  onChange={(e) => setPeriodTo(e.target.value)}
                  className="h-9 rounded-full border border-[var(--line-strong)] bg-[var(--surface-muted)] px-2.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)] sm:h-8"
                />
              </label>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {periodMode === 'currentMonth' ? (
            <div className="inline-flex min-h-9 items-center gap-2.5 rounded-full border border-[var(--line)] bg-[var(--surface-muted)] py-1 pr-3 pl-1.5 text-[11.5px] font-medium text-[var(--ink-2)] select-none">
              <TactileToggle
                id="kanban-include-prev-open"
                checked={includePrevOpen}
                onChange={setIncludePrevOpen}
                data-testid="kanban-include-prev-open"
                aria-label="Incluir abertos de meses anteriores"
              />
              <label htmlFor="kanban-include-prev-open" className="cursor-pointer">
                <span className="sm:hidden">Abertos de meses ant.</span>
                <span className="hidden sm:inline">Incluir abertos de meses anteriores</span>
              </label>
            </div>
          ) : null}
          <span className="hidden text-[11px] text-[var(--ink-3)] sm:inline">
            {periodBounds ? `Janela: ${periodBounds.label} (até 23:59:59)` : 'Todo o histórico'}
          </span>
        </div>
      </div>

      {/* Filtros horizontais com alerta visual de atrasos */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          data-scroll-x="true"
          className="flex max-w-full flex-nowrap items-center overflow-x-auto rounded-full border border-[var(--line)] bg-[var(--surface)] p-1 [scrollbar-width:none] sm:flex-wrap"
        >
          {(
            [
              ['todos', 'Todos'],
              ['atrasados', 'Atrasados'],
              ['prioridade', 'Prioridade'],
              ['pausados', 'Pausados'],
              ['hoje', 'Entregas hoje'],
              ['nf', 'NF pendente'],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              type="button"
              aria-pressed={filter === k}
              onClick={() => setFilter(k)}
              className={`pressable relative inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors duration-150 ${
                filter === k ? 'text-white' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {filter === k ? (
                <motion.span
                  layoutId="kanban-filter-pill"
                  transition={reduceMotion ? { duration: 0 } : { type: 'spring', duration: 0.3, bounce: 0.14 }}
                  aria-hidden="true"
                  className="expo-glass-dark absolute inset-0 rounded-full"
                />
              ) : null}
              <span className="relative z-10">{l}</span>
              {k === 'atrasados' && delayStats.total > 0 ? (
                <span
                  aria-label={`${delayStats.total} atraso(s) em aberto`}
                  className="kanban-alert-pulse num relative z-10 grid h-4 min-w-4 place-items-center rounded-full bg-[var(--red)] px-1 text-[10px] leading-none font-bold text-white"
                >
                  {delayStats.total}
                </span>
              ) : null}
            </button>
          ))}
        </div>

        <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
          {delayStats.total > 0 ? (
            <button
              type="button"
              aria-pressed={filter === 'atrasados'}
              onClick={() => setFilter((prev) => (prev === 'atrasados' ? 'todos' : 'atrasados'))}
              title="Filtrar todos os atrasos no quadro"
              className="pressable inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--red)]/35 bg-[var(--red-soft)] px-3 text-xs font-semibold text-[var(--red-ink)]"
            >
              <AlertTriangle className="kanban-alert-pulse h-3.5 w-3.5" />
              <span className="num">{delayStats.total}</span>
              <span>{delayStats.total === 1 ? 'atraso' : 'atrasos'}</span>
            </button>
          ) : null}
          <div className="relative flex w-full max-w-[400px] items-center gap-1.5" ref={legendRef}>
            <input
              aria-label="Filtrar cards no quadro"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cliente, placa, OV ou orç."
              className="h-9 min-w-0 flex-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3.5 text-xs outline-none focus:border-[var(--ink)]"
            />

            {/* 4 bolinhas compactas de prioridade Manchester + janela tátil Apple Liquid Glass */}
            <div
              className="flex shrink-0 items-center gap-0.5 rounded-full border border-[var(--line)] bg-[var(--surface)] px-1 py-0.5"
              onMouseEnter={() => setLegendOpen(true)}
            >
              {(['azul', 'amarelo', 'vermelho', 'verde'] as const).map((colorKey) => {
                const active = manchesterFilter === colorKey;
                return (
                  <button
                    key={colorKey}
                    type="button"
                    data-testid={`manchester-dot-${colorKey}`}
                    aria-label={`Filtrar prioridade ${MANCHESTER_META[colorKey].label}`}
                    aria-pressed={active}
                    onClick={() => {
                      setManchesterFilter((prev) => (prev === colorKey ? null : colorKey));
                      setLegendOpen(true);
                    }}
                    className="pressable grid h-7 w-7 place-items-center rounded-full"
                  >
                    <span
                      aria-hidden="true"
                      className={`h-3.5 w-3.5 rounded-full border border-black/15 transition-transform ${MANCHESTER_DOT_STYLES[colorKey].dotClass} ${
                        active ? `scale-115 ring-3 ${MANCHESTER_DOT_STYLES[colorKey].ringClass}` : 'opacity-85 hover:scale-110 hover:opacity-100'
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            {legendOpen ? (
              <div
                role="region"
                aria-label="Legenda da escala de prioridade Manchester"
                data-testid="manchester-legend-popover"
                onMouseLeave={() => setLegendOpen(false)}
                className="ui-glass-popover liquid-glass-legend absolute top-full right-0 z-40 mt-2 w-[min(310px,calc(100vw-2rem))] rounded-2xl p-3 text-xs text-[var(--ink)]"
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[11px] font-bold tracking-wide text-[var(--ink)] uppercase">
                    Escala de Prioridade
                  </span>
                  {manchesterFilter ? (
                    <button
                      type="button"
                      onClick={() => setManchesterFilter(null)}
                      className="text-[10.5px] font-semibold text-[var(--blue)] hover:underline"
                    >
                      Limpar filtro
                    </button>
                  ) : (
                    <span className="text-[10px] text-[var(--ink-3)]">Clique na cor p/ filtrar</span>
                  )}
                </div>
                <div className="space-y-1.5">
                  {(['azul', 'amarelo', 'vermelho', 'verde'] as const).map((colorKey) => {
                    const active = manchesterFilter === colorKey;
                    return (
                      <button
                        key={colorKey}
                        type="button"
                        onClick={() => setManchesterFilter((prev) => (prev === colorKey ? null : colorKey))}
                        className={`flex w-full items-start gap-2 rounded-xl px-2 py-1.5 text-left transition-colors ${
                          active ? 'bg-[var(--ink)]/10 ring-1 ring-[var(--ink)]/20' : 'hover:bg-white/60'
                        }`}
                      >
                        <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${MANCHESTER_DOT_STYLES[colorKey].dotClass}`} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-2 font-semibold text-[var(--ink)]">
                            <span>{MANCHESTER_META[colorKey].label}</span>
                            <span className="num text-[10.5px] text-[var(--ink-3)]">{manchesterCounts[colorKey]}</span>
                          </span>
                          <span className="mt-0.5 block text-[10.5px] leading-snug text-[var(--ink-2)]">
                            {MANCHESTER_DOT_STYLES[colorKey].rule}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Seletor de etapa exclusivo para telas verticais / celulares (< md) */}
      <div
        role="tablist"
        aria-label="Etapas do quadro operacional"
        data-testid="kanban-mobile-tabs"
        className="flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] p-1 md:hidden"
      >
        {cols.map((col, idx) => {
          const active = mobileCol === col.id;
          const colDelays = delayStats.byCol[col.id];
          const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
            let nextIdx = -1;
            if (e.key === 'ArrowRight') nextIdx = (idx + 1) % cols.length;
            else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + cols.length) % cols.length;
            else if (e.key === 'Home') nextIdx = 0;
            else if (e.key === 'End') nextIdx = cols.length - 1;
            if (nextIdx < 0) return;
            e.preventDefault();
            const targetCol = cols[nextIdx];
            if (!targetCol) return;
            setMobileCol(targetCol.id);
            const nextBtn = e.currentTarget.parentElement?.querySelector<HTMLButtonElement>(
              `[data-testid="kanban-mobile-tab-${targetCol.id}"]`,
            );
            nextBtn?.focus();
          };
          return (
            <button
              key={col.id}
              type="button"
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              data-testid={`kanban-mobile-tab-${col.id}`}
              onClick={() => setMobileCol(col.id)}
              onKeyDown={handleTabKeyDown}
              className={`pressable relative inline-flex h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full px-2 text-xs font-semibold transition-colors duration-150 ${
                active ? 'bg-[var(--ink)] text-white shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              <span className="truncate">{col.shortNome}</span>
              <span
                className={`num grid h-5 min-w-5 shrink-0 place-items-center rounded-full px-1 text-[10.5px] font-bold ${
                  active ? 'bg-white/20 text-white' : 'bg-[var(--surface-subtle)] text-[var(--ink)]'
                }`}
              >
                {colCounts[col.id]}
              </span>
              {colDelays > 0 ? (
                <span
                  aria-label={`${colDelays} atraso(s)`}
                  className="h-2 w-2 shrink-0 rounded-full bg-[var(--red)]"
                />
              ) : null}
            </button>
          );
        })}
      </div>

      {/* 3 Colunas do Quadro (1 coluna vertical no celular, grade responsiva em tablet/desktop) */}
      <div className="grid min-w-0 gap-4 md:grid-cols-2 @[920px]/main:grid-cols-3">
        {cols.map((col) => {
          const items = filteredBoard.filter((p) => colOfOrder(p, db, manchesterFilter === 'verde') === col.id);
          const colDelays = delayStats.byCol[col.id];
          const totalCents = items.reduce(
            (acc, p) => acc + (p.fase === 'orcamento' ? calcOrderTotals(p, db).totalCents : (p.totalCents ?? 0)),
            0,
          );
          const Icon = col.Icon;
          const isDropHot = dragCol === col.id;
          const isMobileActive = mobileCol === col.id;

          return (
            <section
              key={col.id}
              data-testid={`kanban-col-${col.id}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragCol(col.id);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null) && dragCol === col.id) {
                  setDragCol(null);
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDragCol(null);
                const prodId = e.dataTransfer.getData('application/x-erp-product');
                if (prodId) {
                  const prod = db.produtos.find((p) => p.id === prodId);
                  if (prod) {
                    setLaunchReq({ product: prod, targetCol: col.id === 'exec' ? 'exec' : 'orc' });
                  }
                  return;
                }
                const orderId = e.dataTransfer.getData('application/x-erp-order');
                if (!orderId) return;
                const targetOrder = db.pedidos.find((x) => x.id === orderId);
                if (!targetOrder) return;
                const fromCol = colOfOrder(targetOrder, db);
                if (!fromCol || fromCol === col.id) return;

                if (fromCol === 'orc' && col.id === 'exec') {
                  requestAuthorization({
                    order: targetOrder,
                    initialDescontarEstoque: true,
                    onConfirm: (payload) => approve(targetOrder.id, payload),
                  });
                  return;
                }
                if (fromCol === 'orc' && col.id === 'ent') {
                  notify('Aprove primeiro em Execução antes de mover para Entrega & Quitação.', 'info');
                  return;
                }
                const targetFase: Order['fase'] =
                  col.id === 'orc' ? 'orcamento' : col.id === 'exec' ? 'producao' : 'expedicao';
                setDndReason('');
                setDndRequest({
                  order: targetOrder,
                  targetCol: col.id,
                  targetFase,
                  requiresReasonAndPassword:
                    (fromCol === 'ent' && col.id === 'exec') ||
                    (fromCol === 'exec' && col.id === 'orc') ||
                    (fromCol === 'ent' && col.id === 'orc'),
                });
              }}
              className={`studio-panel min-h-[280px] min-w-0 flex-col rounded-[22px] p-3.5 transition-colors sm:rounded-[26px] sm:p-4 md:flex md:min-h-[380px] md:max-h-[calc(100dvh-270px)] ${
                isMobileActive ? 'flex' : 'hidden'
              } ${isDropHot ? 'ring-2 ring-[var(--ink)]' : ''}`}
            >
              <div className="mb-3 shrink-0 border-b border-[var(--line)] pb-3">
                <div className="flex items-center gap-2">
                  <span className="grid h-7 w-7 place-items-center rounded-lg bg-[var(--surface-subtle)] text-[var(--ink)]">
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <h2 className="text-sm font-semibold text-[var(--ink)]">{col.nome}</h2>
                  <div className="ml-auto flex items-center gap-1.5">
                    {colDelays > 0 ? (
                      <button
                        type="button"
                        onClick={() => setFilter('atrasados')}
                        aria-label={`Alertas de atraso em ${col.nome}: ${colDelays}`}
                        title={`${colDelays} atraso(s) nesta etapa — clique para filtrar`}
                        className="kanban-alert-pulse num inline-flex h-5 items-center gap-1 rounded-full bg-[var(--red)] px-1.5 text-[10px] font-bold text-white shadow-xs"
                      >
                        <AlertTriangle className="h-2.5 w-2.5" />
                        {colDelays}
                      </button>
                    ) : null}
                    <span className="num rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-bold text-[var(--ink)]">
                      {items.length}
                    </span>
                  </div>
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-[var(--ink-3)]">
                  <span>{col.desc}</span>
                  <b className="num text-[var(--ink-2)]">{formatBrl(totalCents)}</b>
                </div>
              </div>

              <div className="ios-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-0.5 md:pr-1">
                {items.length === 0 ? (
                  <div className="py-10 text-center text-xs text-[var(--ink-3)] md:py-12">
                    <span className="md:hidden">Nenhum pedido nesta etapa para o período selecionado.</span>
                    <span className="hidden md:inline">
                      {col.id === 'ent'
                        ? 'Nenhum pedido nesta coluna.'
                        : 'Solte aqui um serviço pré-estabelecido para lançar ao cliente.'}
                    </span>
                  </div>
                ) : (
                  items.map((p) => {
                    const cli = db.clientes.find((c) => c.id === p.clienteId)?.nome ?? '—';
                    const total = p.totalCents ?? calcOrderTotals(p, db).totalCents;
                    const delayLabel = getOrderDelayLabel(p, db);
                    const late = delayLabel !== null;
                    const rank = rankByOrderId.get(p.id);
                    const finSummary = paidByOrderId.get(p.id);
                    const manchester = classifyOrderManchester(p, db);
                    const manchMeta = MANCHESTER_META[manchester.color];
                    const timeStr = new Date(p.criado).toLocaleTimeString('pt-BR', {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    });

                    return (
                      <article
                        key={p.id}
                        role="button"
                        tabIndex={0}
                        draggable={true}
                        onDragStart={(e) => {
                          e.dataTransfer.setData('application/x-erp-order', p.id);
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onClick={() => onOpenOrder(p.id)}
                        onContextMenu={(e) =>
                          ctxMenu.open(
                            e,
                            [
                              { id: 'open', label: 'Abrir / Editar ordem', onSelect: () => onOpenOrder(p.id) },
                              ...(p.fase === 'orcamento'
                                ? [
                                    {
                                      id: 'approve',
                                      label: 'Aprovar e iniciar Execução',
                                      onSelect: () =>
                                        requestAuthorization({
                                          order: p,
                                          initialDescontarEstoque: true,
                                          onConfirm: (payload) => approve(p.id, payload),
                                        }),
                                    },
                                  ]
                                : []),
                              ...(p.fase === 'producao' || p.fase === 'qualidade'
                                ? [
                                    p.pausado
                                      ? { id: 'resume', label: 'Retomar serviço', onSelect: () => resume(p.id) }
                                      : {
                                          id: 'pause',
                                          label: 'Pausar serviço',
                                          onSelect: () => pause(p.id, 'Pausado via menu de contexto'),
                                        },
                                  ]
                                : []),
                              { id: 'new', label: 'Adicionar novo orçamento', onSelect: onNewQuote },
                              { id: 'refresh', label: 'Atualizar quadro', onSelect: () => notify('Quadro atualizado', 'info') },
                            ],
                            `${orderCode(p)} · ${cli}`,
                          )
                        }
                        onKeyDown={(e) => {
                          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault();
                            onOpenOrder(p.id);
                          }
                        }}
                        className={`pressable cursor-pointer rounded-2xl border p-3.5 outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)] ${
                          rank === 1
                            ? `border-2 ${manchMeta.borderClass} ring-2 ring-[var(--lime-strong)]/60`
                            : rank === 2
                              ? `${manchMeta.borderClass} ring-1 ring-[var(--blue)]/40`
                              : manchMeta.borderClass
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <span className="mono font-semibold text-[var(--ink)]">{orderCode(p)}</span>
                            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${manchMeta.badgeClass}`}>
                              {manchester.reason}
                            </span>
                            {rank === 1 ? (
                              <span className="hidden items-center gap-1 rounded-full bg-[var(--ink)] px-2 py-0.5 text-xs font-bold text-[var(--accent-ink)] md:inline-flex">
                                <Clock className="h-3.5 w-3.5" /> Último · {timeStr}
                              </span>
                            ) : rank === 2 ? (
                              <span className="hidden items-center gap-1 rounded-full bg-[var(--blue-soft)] px-2 py-0.5 text-xs font-bold text-[var(--blue)] md:inline-flex">
                                <Clock className="h-3.5 w-3.5" /> Penúltimo · {timeStr}
                              </span>
                            ) : null}
                          </div>
                          {late ? (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--red-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--red-ink)]">
                              <span className="kanban-alert-pulse h-1.5 w-1.5 rounded-full bg-[var(--red)]" />
                              {delayLabel}
                            </span>
                          ) : p.fase === 'qualidade' ? (
                            <span className="shrink-0 rounded-full bg-[var(--lime)] px-2 py-0.5 text-[11px] font-semibold text-[var(--lime-ink)]">
                              Qualidade
                            </span>
                          ) : (
                            <span className="hidden text-[var(--ink-3)] md:inline">
                              {p.fase === 'orcamento'
                                ? `Val. ${formatDateBr(p.validade)}`
                                : `Prazo ${formatDateBr(p.prazo)}`}
                            </span>
                          )}
                        </div>

                        <div className="mt-1.5 truncate font-semibold text-[var(--ink)]">{cli}</div>
                        <div className="mono mt-0.5 hidden text-[10px] text-[var(--ink-3)] md:block">
                          Inserido em {formatDateTimeBr(p.criado)}
                        </div>

                        {p.itens.length > 0 ? (
                          <div className="mt-1 truncate text-[11.5px] text-[var(--ink-2)]">
                            {p.itens
                              .slice(0, 2)
                              .map((it) => it.desc)
                              .join(' · ')}
                            {p.itens.length > 2 ? ` (+${p.itens.length - 2})` : ''}
                          </div>
                        ) : null}

                        {p.expectativaEntrega ? (
                          <div className="mt-1 hidden text-[10.5px] font-medium text-[var(--blue)] md:block">
                            Expectativa entrega: {formatDateBr(p.expectativaEntrega)}
                          </div>
                        ) : null}

                        {p.veiculoIds.length > 0 ? (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {p.veiculoIds.slice(0, 3).map((vid) => {
                              const v = db.veiculos.find((x) => x.id === vid);
                              return v ? <VehiclePlatesBadge key={vid} vehicle={v} compact /> : null;
                            })}
                          </div>
                        ) : null}

                        {p.fase === 'producao' ? (
                          <>
                            <div className="mt-2 text-[11px] font-medium text-[var(--ink-2)] md:hidden">
                              Etapa atual: <b className="text-[var(--ink)]">{db.config.etapas[p.prodEtapa] ?? 'Execução'}</b> ({p.prodEtapa + 1}/3)
                            </div>
                            <div className="mt-2.5 hidden grid-cols-3 gap-1 md:grid">
                              {db.config.etapas.map((etapa, idx) => (
                                <span
                                  key={etapa}
                                  className={`truncate rounded-md px-1.5 py-0.5 text-center text-[10px] font-semibold ${
                                    idx === p.prodEtapa
                                      ? 'bg-[var(--ink)] text-[var(--accent-ink)]'
                                      : idx < p.prodEtapa
                                        ? 'border border-[var(--line-strong)] bg-[var(--surface-subtle)] text-[var(--ink)]'
                                        : 'bg-[var(--surface-muted)] text-[var(--ink-3)]'
                                  }`}
                                >
                                  {etapa}
                                </span>
                              ))}
                            </div>
                          </>
                        ) : null}

                        {p.pausado ? (
                          <div className="mt-2 rounded-lg bg-[var(--amber-soft)] px-2 py-1 text-[11px] font-medium text-[var(--amber)]">
                            Pausado há {daysSinceTs(p.pausado.ts)}d · {p.pausado.motivo}
                          </div>
                        ) : null}

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-2 text-xs">
                          <div className="min-w-0">
                            <span className="num text-sm font-bold text-[var(--ink)] md:text-xs">{formatBrl(total)}</span>
                            <div className="hidden text-[10px] text-[var(--ink-3)] md:block">
                              {CONDICOES[p.condicao].nome}
                              {p.formaPagamento ? ` · ${p.formaPagamento}` : ''}
                            </div>
                          </div>
                          {finSummary && finSummary.paidCents > 0 ? (
                            <span className="rounded-full bg-[var(--green-soft)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--green-ink)]">
                              {finSummary.fullyPaid ? '✓ Pago' : `Pago ${formatBrl(finSummary.paidCents)}`}
                            </span>
                          ) : p.fase === 'expedicao' && p.entrega?.status === 'agendado' ? (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--blue)]">
                              <Calendar className="h-3.5 w-3.5" /> {formatDateBr(p.entrega.data)}
                            </span>
                          ) : (
                            <span className="text-[11px] font-medium text-[var(--ink-3)]">
                              {p.fase === 'concluido' ? 'Aguardando quitação' : formatOrderPhase(p.fase)}
                            </span>
                          )}
                        </div>

                        <div className="mt-2.5 flex items-center gap-2">
                          {(() => {
                            const adv = getAdvanceActionMeta(p);
                            return (
                              <button
                                type="button"
                                data-testid="kanban-advance-btn"
                                aria-label={adv.ariaLabel}
                                title={adv.ariaLabel}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleAdvanceCard(p);
                                }}
                                className="pressable inline-flex h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--ink)] px-3 text-xs font-semibold text-white md:h-8"
                              >
                                <span>Avançar</span>
                                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--accent-ink)]" />
                              </button>
                            );
                          })()}
                          <button
                            type="button"
                            data-testid="kanban-open-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenOrder(p.id);
                            }}
                            className="pressable inline-flex h-11 shrink-0 items-center justify-center rounded-full border border-[var(--line-strong)] bg-[var(--surface-muted)] px-4 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface)] md:h-8 md:px-3"
                          >
                            Abrir
                          </button>
                        </div>

                        {col.id === 'ent' && evaluateNfseEligibility(p).eligible ? (
                          <div className="mt-2 flex items-center justify-between gap-2 border-t border-dashed border-[var(--line)] pt-2">
                            {p.nf?.status === 'conferida' ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--green-soft)] px-2.5 py-0.5 text-[10.5px] font-semibold text-[var(--green-ink)]">
                                <FileText className="h-3 w-3" /> NFS-e {p.nf.numero}
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setNfseOrderId(p.id);
                                }}
                                className="pressable liquid-glass inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold text-[var(--ink)]"
                              >
                                <FileText className="h-3 w-3 text-[var(--green)]" />
                                {p.nf?.status === 'dispensada' ? 'NFS-e dispensada · Emitir' : 'Emitir NFS-e (opcional)'}
                              </button>
                            )}
                          </div>
                        ) : null}
                      </article>
                    );
                  })
                )}
              </div>
            </section>
          );
        })}
      </div>

      {/* Kanban inferior de serviços pré-estabelecidos */}
      <PresetServicesShelf
        launchModal={launchReq}
        onOpenLaunch={setLaunchReq}
        onCloseLaunch={() => setLaunchReq(null)}
        onOrderCreated={onOpenOrder}
      />

      {/* Serviços já executados e quitados (Verde Manchester — saída automática do quadro ativo) */}
      <section className="rounded-[22px] border border-[var(--green)]/35 bg-[var(--surface)] p-4">
        <button
          type="button"
          aria-expanded={executedOpen}
          onClick={() => setExecutedOpen((v) => !v)}
          className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 text-left"
        >
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-[var(--green)] transition-transform duration-200 ease-[var(--ease-out)] motion-reduce:transition-none ${
              executedOpen ? '' : '-rotate-90'
            }`}
          />
          <b className="text-sm font-semibold text-[var(--ink)]">Serviços já executados (Verificados)</b>
          <span className="rounded-full bg-[var(--green-soft)] px-2.5 py-0.5 text-xs font-bold text-[var(--green-ink)]">
            {executedOrders.length} quitado(s)
          </span>
          <span className="text-xs text-[var(--ink-3)]">
            Pagamentos verificados e finalizados saem do quadro ativo automaticamente
          </span>
        </button>

        {executedOpen && executedOrders.length > 0 ? (
          <div
            data-testid="executed-orders-scroll"
            className="ios-scroll mt-3 grid max-h-[340px] gap-2.5 overflow-y-auto pr-1 @[560px]/main:grid-cols-2 @[960px]/main:grid-cols-4"
          >
            {executedOrders.map((p) => {
              const cli = db.clientes.find((c) => c.id === p.clienteId)?.nome ?? '—';
              const total = p.totalCents ?? calcOrderTotals(p, db).totalCents;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onOpenOrder(p.id)}
                  className={`pressable rounded-2xl border p-3 text-left ${MANCHESTER_META.verde.borderClass}`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="mono font-semibold text-[var(--green-ink)]">{orderCode(p)}</span>
                    <span className="num font-bold text-[var(--ink)]">{formatBrl(total)}</span>
                  </div>
                  <div className="mt-1 truncate text-xs font-semibold text-[var(--ink)]">{cli}</div>
                  <div className="mt-1 text-xs text-[var(--green-ink)]">
                    ✓ Executado &amp; Verificado{p.concluidoEm ? ` · ${formatDateBr(isoOfTs(p.concluidoEm))}` : ''}
                  </div>
                </button>
              );
            })}
          </div>
        ) : null}
      </section>

      {/* Faixa Não avançados (Vermelho — parados, recusados ou cancelados) */}
      <section className="rounded-[22px] border border-[var(--red)]/30 bg-[var(--surface)] p-4">
        <button
          type="button"
          aria-expanded={laneOpen}
          onClick={() => setLaneOpen((v) => !v)}
          className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 text-left"
        >
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-[var(--ink-2)] transition-transform duration-200 ease-[var(--ease-out)] motion-reduce:transition-none ${
              laneOpen ? '' : '-rotate-90'
            }`}
          />
          <b className="text-sm font-semibold text-[var(--ink)]">Não avançados</b>
          <span className="text-xs text-[var(--ink-3)]">
            Orçamentos parados ({db.config.diasOrcParado}+ dias), recusados e cancelados ({parkedOrders.length})
          </span>
        </button>

        {laneOpen && parkedOrders.length > 0 ? (
          <div
            data-testid="parked-orders-scroll"
            className="ios-scroll mt-3 grid max-h-[280px] gap-2.5 overflow-y-auto pr-1 @[560px]/main:grid-cols-2 @[960px]/main:grid-cols-4"
          >
            {parkedOrders.map((p) => {
              const cli = db.clientes.find((c) => c.id === p.clienteId)?.nome ?? '—';
              const total = p.totalCents ?? calcOrderTotals(p, db).totalCents;
              return (
                <div
                  key={p.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpenOrder(p.id)}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      onOpenOrder(p.id);
                    }
                  }}
                  className="cursor-pointer rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-3 outline-none hover:border-[var(--line-strong)] focus-visible:ring-2 focus-visible:ring-[var(--ink)]"
                >
                  <div className="flex items-center justify-between text-[11px] text-[var(--ink-3)]">
                    <span className="mono font-semibold">{orderCode(p)}</span>
                    <span className="num font-semibold text-[var(--ink)]">{formatBrl(total)}</span>
                  </div>
                  <div className="mt-1 truncate text-xs font-semibold text-[var(--ink)]">{cli}</div>
                  <div className="mt-1 truncate text-[11px] text-[var(--ink-3)]">
                    {p.perdidoMotivo || p.canceladoMotivo || p.parado?.motivo || 'Sem movimento'}
                  </div>
                  {user.perfil !== 'operador' ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (p.fase === 'cancelado') {
                          confirmWithPassword({
                            title: `Reativar ${orderCode(p)}`,
                            description: 'Informe credenciais de gestor ou administrador para reativar pedido cancelado.',
                            actionLabel: `Reativar pedido ${p.codigo}`,
                            requiredRoles: ['admin', 'gestor'],
                            onAuthorized: () => revive(p.id),
                          });
                        } else {
                          revive(p.id);
                        }
                      }}
                      className="pressable mt-2.5 inline-flex w-full items-center justify-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] py-1 text-[11px] font-semibold text-[var(--ink)]"
                    >
                      <RotateCcw className="h-3 w-3" /> Reativar
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </section>
      {securityModal}
      {authorizerModal}
      <NfseEmissionModal
        open={Boolean(nfseOrder)}
        order={nfseOrder}
        onClose={() => setNfseOrderId(null)}
      />
      <Modal
        open={calcOpen}
        onClose={() => setCalcOpen(false)}
        size="wide"
        title="Calculadora Dinâmica & Ficha Técnica"
        subtitle="Até 15 materiais · Custos opcionais · Mapa de materiais e integração real"
      >
        <CalculadoraDinamicaPanel
          companyName={db.config.empresa}
          stockMaterials={db.materiais
            .filter((m) => !m.inativo)
            .map((m) => ({
              id: m.id,
              nome: m.nome,
              custoCents: m.custoCents,
              unidade: m.unidade,
            }))}
          clients={db.clientes
            .filter((c) => !c.inativo)
            .map((c) => ({ id: c.id, nome: c.nome }))}
          integrations={{
            onSendToQuote: (summary: MultiMaterialSummary, clientId: string, briefing: string) => {
              if (!clientId) {
                notify('Selecione um cliente antes de enviar para orçamento.', 'info');
                return;
              }
              const created = saveOrder({
                clienteId: clientId,
                veiculoIds: [],
                itens: summary.items.map((it, idx) => ({
                  id: `calc-it-${String(Date.now())}-${String(idx)}`,
                  produtoId: '',
                  desc: `${it.label} (${it.widthM.toFixed(2)}m × ${it.heightM.toFixed(2)}m)`,
                  unid: 'm2',
                  larg: it.widthM,
                  alt: it.heightM,
                  comp: 0,
                  qtd: it.quantity,
                  precoUnitCents: it.areaNetM2 > 0 ? Math.round(it.linePriceCents / it.areaNetM2) : 0,
                  base: it.areaNetM2,
                  totalCents: it.linePriceCents,
                  consumo: it.areaGrossM2,
                  area: it.areaNetM2,
                  custoCents: it.lineCostCents,
                  custom: true,
                })),
                desconto: 0,
                freteCents: 0,
                condicao: 'avista',
                prazoDias: 7,
                validade: todayIso(),
                entregaTipo: 'retirada',
                prioridade: 'normal',
                obs: briefing,
              });
              setCalcOpen(false);
              onOpenOrder(created.id);
            },
            onCreateAuthorizedOs: (summary: MultiMaterialSummary, clientId: string, briefing: string) => {
              if (!clientId) {
                notify('Selecione um cliente antes de gerar OS autorizada.', 'info');
                return;
              }
              const created = saveOrder({
                clienteId: clientId,
                veiculoIds: [],
                itens: summary.items.map((it, idx) => ({
                  id: `calc-os-${String(Date.now())}-${String(idx)}`,
                  produtoId: '',
                  desc: `${it.label} (${it.widthM.toFixed(2)}m × ${it.heightM.toFixed(2)}m)`,
                  unid: 'm2',
                  larg: it.widthM,
                  alt: it.heightM,
                  comp: 0,
                  qtd: it.quantity,
                  precoUnitCents: it.areaNetM2 > 0 ? Math.round(it.linePriceCents / it.areaNetM2) : 0,
                  base: it.areaNetM2,
                  totalCents: it.linePriceCents,
                  consumo: it.areaGrossM2,
                  area: it.areaNetM2,
                  custoCents: it.lineCostCents,
                  custom: true,
                })),
                desconto: 0,
                freteCents: 0,
                condicao: 'avista',
                prazoDias: 7,
                validade: todayIso(),
                entregaTipo: 'retirada',
                prioridade: 'normal',
                obs: briefing,
              });
              setCalcOpen(false);
              requestAuthorization({
                order: created,
                initialDescontarEstoque: true,
                onConfirm: (payload) => {
                  approve(created.id, payload);
                  onOpenOrder(created.id);
                },
              });
            },
            onReserveStock: (summary: MultiMaterialSummary) => {
              const matched = summary.items.filter((it) => Boolean(it.stockMaterialId)).length;
              return matched > 0
                ? `${String(matched)} material(is) vinculados ao estoque. A baixa real ocorre ao autorizar a OS.`
                : 'Nenhum item vinculado ao estoque. Selecione materiais do estoque para validar baixa.';
            },
            onExportClientPdf: (html: string, title: string) => {
              setPrintDoc({
                title,
                subtitle: 'Briefing Técnico do Cliente (sem custos internos)',
                filename: 'briefing-cliente',
                html,
              });
            },
            onSendWhatsapp: (text: string) => {
              void navigator.clipboard.writeText(text).catch(() => undefined);
              if (typeof window !== 'undefined') {
                window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
              }
            },
          }}
          onNotify={(msg, tone) => notify(msg, tone === 'ok' ? 'ok' : tone)}
        />
      </Modal>
      <Modal
        open={Boolean(dndRequest)}
        onClose={() => setDndRequest(null)}
        size="sm"
        title={
          dndRequest?.requiresReasonAndPassword
            ? `Retroceder ${orderCode(dndRequest.order)} (Justificativa + Senha)`
            : dndRequest
              ? `Mover ${orderCode(dndRequest.order)} para Entrega`
              : ''
        }
        subtitle={
          dndRequest?.requiresReasonAndPassword
            ? 'Retornar etapa no Kanban exige justificativa registrada em auditoria e senha de gestor/administrador.'
            : 'Confirme a justificativa para concluir a etapa de execução e encaminhar para Entrega.'
        }
        footer={
          dndRequest ? (
            <div className="flex w-full justify-end gap-2">
              <button
                type="button"
                onClick={() => setDndRequest(null)}
                className="pressable rounded-full border border-[var(--line)] px-4 py-1.5 text-xs font-medium text-[var(--ink-2)]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={dndReason.trim().length < 5}
                onClick={() => {
                  const req = dndRequest;
                  const reason = dndReason.trim();
                  setDndRequest(null);
                  if (req.requiresReasonAndPassword) {
                    confirmWithPassword({
                      title: `Autorizar retorno · ${orderCode(req.order)}`,
                      description: `Motivo: "${reason}". Informe usuário e senha de gestor ou administrador.`,
                      actionLabel: `Retroceder ${orderCode(req.order)} para ${formatOrderPhase(req.targetFase)}`,
                      requiredRoles: ['admin', 'gestor'],
                      onAuthorized: () => backPhase(req.order.id, req.targetFase, reason),
                    });
                  } else {
                    if (req.order.fase === 'producao') {
                      toQuality(req.order.id);
                    }
                    inspect(req.order.id, {
                      checklist: [true, true, true, true],
                      obs: reason,
                      aprovado: true,
                    });
                  }
                }}
                className="pressable rounded-full bg-[var(--ink)] px-4 py-1.5 text-xs font-semibold text-[var(--accent-ink)] disabled:opacity-40"
              >
                {dndRequest.requiresReasonAndPassword ? 'Solicitar senha e retornar' : 'Confirmar avanço'}
              </button>
            </div>
          ) : null
        }
      >
        <label className="block text-xs">
          <span className="mb-1.5 block font-medium text-[var(--ink-2)]">
            Justificativa obrigatória (mín. 5 caracteres)
          </span>
          <textarea
            rows={3}
            value={dndReason}
            onChange={(e) => setDndReason(e.target.value)}
            placeholder="Ex.: Cliente solicitou alteração de medida / retrabalho de acabamento…"
            className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] p-2.5 text-xs outline-none focus:border-[var(--accent)]"
          />
        </label>
      </Modal>
      <PrintPreviewModal doc={printDoc} onClose={() => setPrintDoc(null)} />
    </div>
  );
};
