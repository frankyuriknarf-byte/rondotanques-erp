import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ChevronRight,
  DollarSign,
  FileSpreadsheet,
  Kanban,
  LayoutDashboard,
  LogOut,
  Package,
  Settings,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { ORBITAL_EMBLEM_PATH_DS, ORBITAL_EMBLEM_VIEWBOX } from '../../domain/brandLogo.js';
import { PERFIS } from '../../domain/constants.js';
import type { ErpUser } from '../../domain/types.js';
import { BrandWordmark } from '../common/BrandWordmark.js';
import { CreatorSignature } from '../common/CreatorSignature.js';

export interface SidebarNavItem {
  id: string;
  label: string;
  group: 'workspace' | 'controle';
  icon: React.ComponentType<{ className?: string }>;
}

export interface SidebarLiveCounts {
  activeOrders: number;
  quotes: number;
  inProd: number;
  lowStock: number;
  alertCount: number;
  criticalCount: number;
  clients: number;
  materials: number;
  receivableOpen: number;
  auditCount: number;
}

export interface SidebarQuickSummary {
  financeOverdueCount: number;
  financePayableOpenCount: number;
  financeReceivableOpenCount: number;
  auditIntegrityOk: boolean;
  auditAlertCount: number;
  usersPendingCount: number;
  clientsIncompleteCount: number;
  lowStockCount: number;
  quotesCount: number;
  inProdCount: number;
}

interface SidebarNavProps {
  activeTab: string;
  onSelectTab: (tab: string) => void;
  visibleNav: readonly SidebarNavItem[];
  counts: SidebarLiveCounts;
  quickSummary?: SidebarQuickSummary;
  companyName: string;
  user: ErpUser;
  onLogout: () => void;
  userMenuOpen: boolean;
  setUserMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  menuRef: React.RefObject<HTMLDivElement | null>;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0] ?? '')
    .join('')
    .toUpperCase();
}

function getActiveRingPct(tabId: string, counts: SidebarLiveCounts): number {
  switch (tabId) {
    case 'overview': {
      const pct = counts.activeOrders > 0 ? Math.min(100, Math.round((counts.inProd / counts.activeOrders) * 100)) : 0;
      return pct || (counts.activeOrders > 0 ? 100 : 18);
    }
    case 'kanban': {
      const total = Math.max(1, counts.quotes + counts.inProd);
      return Math.min(100, Math.max(18, Math.round((counts.inProd / total) * 100)));
    }
    case 'financeiro':
      return counts.receivableOpen > 0 ? Math.min(100, Math.max(24, counts.receivableOpen * 8)) : 16;
    case 'clientes':
      return counts.clients > 0 ? 78 : 14;
    case 'almox':
      return counts.materials > 0
        ? Math.max(16, Math.round(((counts.materials - counts.lowStock) / counts.materials) * 100))
        : 16;
    case 'relatorios':
      return 64;
    case 'auditoria':
      return counts.auditCount > 0 ? 86 : 16;
    case 'ajustes':
      return 58;
    default:
      return 50;
  }
}

interface SummaryRow {
  id: string;
  tab: string;
  label: string;
  detail: string;
  badge: string;
  tone: 'critical' | 'warn' | 'ok' | 'neutral';
  icon: React.ComponentType<{ className?: string }>;
}

function buildSummaryRows(
  summary: SidebarQuickSummary,
  counts: SidebarLiveCounts,
  allowedIds: Set<string>,
): SummaryRow[] {
  const rows: SummaryRow[] = [
    {
      id: 'overview',
      tab: 'overview',
      label: 'Visão Geral',
      detail: `${counts.activeOrders} ativo(s) · ${counts.alertCount} alerta(s) no painel`,
      badge: counts.criticalCount > 0 ? String(counts.criticalCount) : String(counts.activeOrders),
      tone: counts.criticalCount > 0 ? 'critical' : 'neutral',
      icon: LayoutDashboard,
    },
    {
      id: 'financeiro',
      tab: 'financeiro',
      label: 'Financeiro',
      detail: `${summary.financeOverdueCount} vencido(s) · ${summary.financePayableOpenCount} a pagar · ${summary.financeReceivableOpenCount} em aberto`,
      badge:
        summary.financeOverdueCount > 0
          ? String(summary.financeOverdueCount)
          : String(summary.financePayableOpenCount + summary.financeReceivableOpenCount),
      tone:
        summary.financeOverdueCount > 0
          ? 'critical'
          : summary.financePayableOpenCount > 0
            ? 'warn'
            : 'ok',
      icon: DollarSign,
    },
    {
      id: 'auditoria',
      tab: 'auditoria',
      label: 'Auditoria',
      detail: `${summary.auditIntegrityOk ? 'Integridade íntegra' : 'Divergência na cadeia'} · ${summary.auditAlertCount} alerta(s) crítico(s)`,
      badge: summary.auditIntegrityOk && summary.auditAlertCount === 0 ? 'OK' : String(Math.max(1, summary.auditAlertCount)),
      tone: !summary.auditIntegrityOk || summary.auditAlertCount > 0 ? 'critical' : 'ok',
      icon: ShieldCheck,
    },
    {
      id: 'ajustes',
      tab: 'ajustes',
      label: 'Usuários e acesso',
      detail:
        summary.usersPendingCount > 0
          ? `${summary.usersPendingCount} com pendência / senha inicial`
          : 'Senhas e acessos em dia',
      badge: summary.usersPendingCount > 0 ? String(summary.usersPendingCount) : 'OK',
      tone: summary.usersPendingCount > 0 ? 'warn' : 'ok',
      icon: Settings,
    },
    {
      id: 'clientes',
      tab: 'clientes',
      label: 'Clientes',
      detail:
        summary.clientsIncompleteCount > 0
          ? `${summary.clientsIncompleteCount} cadastro(s) incompleto(s)`
          : 'Cadastros completos',
      badge: summary.clientsIncompleteCount > 0 ? String(summary.clientsIncompleteCount) : 'OK',
      tone: summary.clientsIncompleteCount > 0 ? 'warn' : 'ok',
      icon: Users,
    },
    {
      id: 'almox',
      tab: 'almox',
      label: 'Almoxarifado',
      detail:
        summary.lowStockCount > 0
          ? `${summary.lowStockCount} item(ns) abaixo do mínimo`
          : 'Estoque acima do mínimo',
      badge: summary.lowStockCount > 0 ? String(summary.lowStockCount) : 'OK',
      tone: summary.lowStockCount > 0 ? 'warn' : 'ok',
      icon: Package,
    },
    {
      id: 'kanban',
      tab: 'kanban',
      label: 'Fluxo e orçamentos',
      detail: `${summary.quotesCount} orçamento(s) · ${summary.inProdCount} em execução`,
      badge: String(summary.quotesCount + summary.inProdCount),
      tone: summary.quotesCount > 0 ? 'neutral' : 'ok',
      icon: Kanban,
    },
    {
      id: 'relatorios',
      tab: 'relatorios',
      label: 'Relatórios',
      detail: 'Resultados, custos, compras e fiscal',
      badge: 'Ver',
      tone: 'neutral',
      icon: FileSpreadsheet,
    },
  ];
  return rows.filter((row) => allowedIds.has(row.tab));
}

const BADGE_CLASS_BY_TONE: Record<SummaryRow['tone'], string> = {
  critical: 'bg-[var(--red)] text-white',
  warn: 'bg-[var(--accent-soft)] text-[var(--accent-text)]',
  ok: 'bg-[var(--surface-recessed)] text-[var(--ink-2)]',
  neutral: 'bg-[var(--surface-recessed)] text-[var(--ink)]',
};

/**
 * Barra lateral fixa compacta (One Clay slim rail).
 * O botão circular `>` permanece ancorado diretamente ao lado do avatar do usuário
 * e abre o Resumo de Pendências clicável de todos os setores permitidos.
 * Legendas hover continuam renderizadas FORA da área com scroll para nunca serem cortadas.
 */
export const SidebarNav: React.FC<SidebarNavProps> = ({
  activeTab,
  onSelectTab,
  visibleNav,
  counts,
  quickSummary,
  companyName,
  user,
  onLogout,
  userMenuOpen,
  setUserMenuOpen,
  menuRef,
}) => {
  const asideRef = useRef<HTMLElement>(null);
  const summaryWrapRef = useRef<HTMLDivElement>(null);

  const [railWarm, setRailWarm] = useState(false);
  const [hoveredTip, setHoveredTip] = useState<{ label: string; top: number; id: string } | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summaryFilter, setSummaryFilter] = useState<'all' | 'attention'>('all');
  const [isCompactViewport, setIsCompactViewport] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 767px)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = (ev: MediaQueryListEvent) => setIsCompactViewport(ev.matches);
    setIsCompactViewport(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const warmTimerRef = useRef<number | null>(null);
  const tipDelayRef = useRef<number | null>(null);
  const reduceMotion = useReducedMotion();
  const wingEase: [number, number, number, number] = [0.23, 1, 0.32, 1];
  const springNav = reduceMotion
    ? { duration: 0 }
    : { type: 'spring' as const, duration: 0.3, bounce: 0.1 };

  const effectiveSummary = useMemo<SidebarQuickSummary>(
    () =>
      quickSummary ?? {
        financeOverdueCount: 0,
        financePayableOpenCount: 0,
        financeReceivableOpenCount: counts.receivableOpen,
        auditIntegrityOk: true,
        auditAlertCount: counts.criticalCount,
        usersPendingCount: 0,
        clientsIncompleteCount: 0,
        lowStockCount: counts.lowStock,
        quotesCount: counts.quotes,
        inProdCount: counts.inProd,
      },
    [counts, quickSummary],
  );

  const summaryRows = useMemo(() => {
    const allowedIds = new Set(visibleNav.map((n) => n.id));
    return buildSummaryRows(effectiveSummary, counts, allowedIds);
  }, [counts, effectiveSummary, visibleNav]);

  const attentionCount = useMemo(
    () => summaryRows.filter((r) => r.tone === 'critical' || r.tone === 'warn').length,
    [summaryRows],
  );

  const visibleSummaryRows = useMemo(
    () =>
      summaryFilter === 'attention'
        ? summaryRows.filter((r) => r.tone === 'critical' || r.tone === 'warn')
        : summaryRows,
    [summaryFilter, summaryRows],
  );

  const hasUrgentSummary = attentionCount > 0;
  const ctaTarget =
    attentionCount > 0 && visibleNav.some((n) => n.id === 'alertas') ? 'alertas' : 'overview';
  const ctaLabel = ctaTarget === 'alertas' ? 'Abrir Alertas' : 'Abrir Visão Geral';

  useEffect(() => {
    if (!summaryOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (summaryWrapRef.current && !summaryWrapRef.current.contains(e.target as Node)) {
        setSummaryOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[data-idle-lock]') !== null) return;
      if (e.key === 'Escape') setSummaryOpen(false);
    };
    window.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [summaryOpen]);

  useEffect(() => {
    return () => {
      if (warmTimerRef.current !== null) window.clearTimeout(warmTimerRef.current);
      if (tipDelayRef.current !== null) window.clearTimeout(tipDelayRef.current);
    };
  }, []);

  const handleRailEnter = () => {
    if (warmTimerRef.current !== null) window.clearTimeout(warmTimerRef.current);
    warmTimerRef.current = window.setTimeout(() => {
      setRailWarm(true);
      warmTimerRef.current = null;
    }, 240);
  };

  const handleRailLeave = () => {
    if (warmTimerRef.current !== null) window.clearTimeout(warmTimerRef.current);
    if (tipDelayRef.current !== null) window.clearTimeout(tipDelayRef.current);
    setHoveredTip(null);
    warmTimerRef.current = window.setTimeout(() => {
      setRailWarm(false);
      warmTimerRef.current = null;
    }, 180);
  };

  const showTooltipFor = (id: string, el: HTMLElement, label: string, instant = false) => {
    if (tipDelayRef.current !== null) window.clearTimeout(tipDelayRef.current);
    const compute = () => {
      const asideRect = asideRef.current?.getBoundingClientRect();
      const btnRect = el.getBoundingClientRect();
      const top = asideRect ? btnRect.top - asideRect.top + btnRect.height / 2 : 0;
      setHoveredTip({ id, label, top });
    };
    if (instant || railWarm) {
      compute();
      return;
    }
    tipDelayRef.current = window.setTimeout(() => {
      compute();
      tipDelayRef.current = null;
    }, 120);
  };

  const userPopover = userMenuOpen ? (
    <div
      data-testid="user-menu-popover"
      className="ui-glass-popover absolute top-full right-0 z-[70] mt-2 w-60 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)] p-2.5 text-[var(--ink)] shadow-[0_18px_38px_-14px_rgba(14,14,16,0.28)] [transform-origin:top_right] md:top-auto md:right-auto md:bottom-0 md:left-full md:mt-0 md:ml-3 md:[transform-origin:bottom_left]"
    >
      <div className="border-b border-[var(--line)] px-2 pb-2">
        <div className="truncate text-xs font-semibold text-[var(--ink)]">{user.nome}</div>
        <div className="text-[11px] leading-snug text-[var(--ink-3)]">
          {PERFIS[user.perfil].nome} · Sessão autenticada
        </div>
      </div>
      <div className="mt-1.5 space-y-1">
        {user.perfil === 'admin' ? (
          <button
            type="button"
            onClick={() => {
              setUserMenuOpen(false);
              onSelectTab('ajustes');
            }}
            className="pressable flex w-full min-w-0 items-center justify-between gap-2 rounded-xl px-2 py-2 text-left text-xs text-[var(--ink)] hover:bg-[var(--surface-recessed)]"
          >
            <span className="min-w-0 flex-1 leading-snug break-words">Usuários e senhas</span>
            <span className="shrink-0 rounded-full bg-[var(--surface-recessed)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ink-2)]">
              Ajustes
            </span>
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => {
            setUserMenuOpen(false);
            onLogout();
          }}
          className="pressable flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left text-xs font-semibold text-[var(--red)] hover:bg-[var(--red-soft)]"
        >
          <LogOut className="h-3.5 w-3.5 shrink-0" />
          <span>Bloquear / Sair</span>
        </button>
      </div>
      <div className="mt-2 flex justify-center border-t border-[var(--line)] pt-2">
        <CreatorSignature testId="user-menu-creator-signature" className="text-[11px] opacity-75" />
      </div>
    </div>
  ) : null;

  return (
    <aside
      ref={asideRef}
      data-sidebar-state="collapsed"
      aria-label="Barra lateral de navegação"
      className={`sidebar-shell studio-rail relative flex shrink-0 flex-row items-center justify-between gap-2 rounded-[20px] px-3 py-2 text-[var(--ink)] sm:rounded-[24px] sm:py-2.5 md:my-2.5 md:ml-2.5 md:h-[calc(100dvh-2.25rem)] md:w-[74px] md:flex-col md:rounded-[28px] md:px-2 md:py-3 ${
        userMenuOpen || summaryOpen ? 'z-[60]' : 'z-30'
      }`}
    >
      {/* Logo superior monocromática com brilho dinâmico sutil na proporção squircle */}
      <div className="flex min-w-0 items-center gap-2.5 overflow-hidden md:w-full md:shrink-0 md:flex-col md:gap-2 md:overflow-visible">
        <span className="brand-logo-aura shrink-0">
          <button
            type="button"
            data-testid="top-brand-logo"
            onClick={() => onSelectTab('overview')}
            aria-label={`${companyName} · Visão Geral`}
            title={`${companyName} · Visão Geral`}
            className="pressable brand-logo-tile grid h-9 w-9 shrink-0 place-items-center rounded-[13px]"
          >
            <svg className="h-4.5 w-4.5 shrink-0" viewBox={ORBITAL_EMBLEM_VIEWBOX} aria-hidden="true">
              {ORBITAL_EMBLEM_PATH_DS.map((d, idx) => (
                <path key={idx} d={d} fill="currentColor" />
              ))}
            </svg>
          </button>
        </span>

        <BrandWordmark
          companyName={companyName}
          variant="mobile"
          includeSrLabel
          className="md:hidden"
        />

        <div className="mt-1 hidden h-px w-8 bg-[var(--line)] md:block" />
      </div>

      {/* Navegação rolável dentro da cápsula — impede que o avatar Y saia para fora */}
      <nav
        aria-label="Navegação principal"
        onMouseEnter={handleRailEnter}
        onMouseLeave={handleRailLeave}
        className="hidden min-h-0 flex-1 overflow-x-hidden overflow-y-auto py-2 [scrollbar-width:none] md:flex md:w-full md:flex-col md:items-center md:gap-2"
      >
        {visibleNav.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          const showPipe = item.id === 'kanban' && counts.quotes > 0;
          const ringPct = active ? getActiveRingPct(item.id, counts) : 0;
          return (
            <div key={item.id} className="relative flex w-full shrink-0 items-center justify-center">
              {active ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-0 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-[var(--accent)]"
                />
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setHoveredTip(null);
                  onSelectTab(item.id);
                }}
                onMouseEnter={(e) => showTooltipFor(item.id, e.currentTarget, item.label)}
                onFocus={(e) => showTooltipFor(item.id, e.currentTarget, item.label, true)}
                onBlur={() => setHoveredTip(null)}
                aria-label={item.label}
                title={item.label}
                aria-current={active ? 'page' : undefined}
                className={`rail-squircle-key relative grid h-10 w-10 place-items-center rounded-[14px] ${
                  active ? 'text-[var(--ink)]' : ''
                }`}
              >
                {active ? (
                  <>
                    <motion.span
                      layoutId="rail-nav-active-bg"
                      transition={springNav}
                      aria-hidden="true"
                      className="clay-rail-active-tile absolute inset-0 rounded-[14px]"
                    />
                    <svg
                      viewBox="0 0 42 42"
                      aria-hidden="true"
                      className="rail-sector-ring pointer-events-none absolute -inset-[1px] h-[calc(100%+2px)] w-[calc(100%+2px)] opacity-55"
                    >
                      <rect
                        x="1.5"
                        y="1.5"
                        width="39"
                        height="39"
                        rx="13.5"
                        fill="none"
                        stroke="currentColor"
                        strokeOpacity="0.14"
                        strokeWidth="1.25"
                      />
                      <rect
                        x="1.5"
                        y="1.5"
                        width="39"
                        height="39"
                        rx="13.5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        pathLength="100"
                        strokeDasharray="100"
                        strokeDashoffset={Math.max(0, 100 - Math.max(0, Math.min(100, ringPct)))}
                      />
                    </svg>
                  </>
                ) : null}
                <Icon className="relative z-10 h-4 w-4" />
                {showPipe ? (
                  <span className="num absolute top-0 right-0 z-20 grid h-4 min-w-4 place-items-center rounded-full bg-[var(--red)] px-1 text-[9px] font-bold text-white shadow-sm">
                    {counts.quotes}
                  </span>
                ) : null}
              </button>
            </div>
          );
        })}

        <div className="mt-auto hidden shrink-0 flex-col items-center pt-3 [@media(min-height:760px)]:flex">
          <BrandWordmark companyName={companyName} variant="vertical" includeSrLabel />
        </div>
      </nav>

      {/* Legenda flutuante renderizada FORA do container com overflow-y-auto (zero recorte!) */}
      {hoveredTip ? (
        <div
          role="tooltip"
          data-testid="rail-hover-tooltip"
          style={{
            top: `${hoveredTip.top}px`,
            marginLeft: '0.75rem',
          }}
          data-instant={railWarm ? 'true' : 'false'}
          className="clay-nav-active-pill pointer-events-none absolute left-full z-[60] hidden -translate-y-1/2 rounded-xl px-3 py-1.5 text-[11.5px] font-semibold whitespace-nowrap text-[var(--ink)] shadow-[0_12px_26px_-10px_rgba(14,14,16,0.34)] md:block"
        >
          {hoveredTip.label}
        </div>
      ) : null}

      {/* Botão > posicionado ACIMA do avatar Y dentro da barra (ref. vídeo AQN556Y6) */}
      <div className="relative flex shrink-0 items-center gap-2 md:mt-2 md:w-full md:flex-col md:gap-2" ref={menuRef}>
        <div ref={summaryWrapRef} className="relative flex shrink-0 items-center justify-center md:w-full">
          <button
            type="button"
            data-testid="rail-quick-summary-toggle"
            data-placement="above-user"
            aria-expanded={summaryOpen}
            aria-controls="rail-quick-summary-panel"
            aria-label={
              summaryOpen ? 'Recolher resumo de pendências' : 'Expandir resumo de pendências'
            }
            title={
              summaryOpen ? 'Recolher resumo de pendências' : 'Resumo de pendências por setor'
            }
            onClick={() => {
              setHoveredTip(null);
              setUserMenuOpen(false);
              setSummaryOpen((v) => !v);
            }}
            className="rail-sector-peek-btn relative grid h-8 w-8 shrink-0 place-items-center rounded-full"
          >
            <ChevronRight
              className={`h-4 w-4 transition-transform duration-200 motion-reduce:transition-none ${
                summaryOpen ? '-rotate-90 md:rotate-180' : 'rotate-90 md:rotate-0'
              }`}
              style={{ transitionTimingFunction: 'var(--ease-out)' }}
              strokeWidth={2.2}
            />
            {hasUrgentSummary && !summaryOpen ? (
              <span
                aria-hidden="true"
                data-testid="rail-summary-urgent-dot"
                className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--surface)] bg-[var(--accent)]"
              />
            ) : null}
          </button>

          <AnimatePresence>
            {summaryOpen ? (
              <motion.div
                key="rail-wing-panel"
                id="rail-quick-summary-panel"
                role="region"
                aria-label="Resumo de Pendências"
                data-testid="rail-quick-summary-popover"
                initial={
                  reduceMotion
                    ? { opacity: 0 }
                    : isCompactViewport
                      ? {
                          opacity: 0,
                          transform: 'translateY(-6px) scale(0.95)',
                          clipPath: 'inset(0% 0% 100% 0% round 22px)',
                        }
                      : {
                          opacity: 0,
                          transform: 'translateX(-8px) scale(0.95)',
                          clipPath: 'inset(10% 100% 0% 0% round 22px)',
                        }
                }
                animate={
                  reduceMotion
                    ? { opacity: 1 }
                    : {
                        opacity: 1,
                        transform: isCompactViewport
                          ? 'translateY(0px) scale(1)'
                          : 'translateX(0px) scale(1)',
                        clipPath: 'inset(0% 0% 0% 0% round 22px)',
                      }
                }
                exit={
                  reduceMotion
                    ? { opacity: 0, transition: { duration: 0.12 } }
                    : isCompactViewport
                      ? {
                          opacity: 0,
                          transform: 'translateY(-4px) scale(0.96)',
                          clipPath: 'inset(0% 0% 92% 0% round 22px)',
                          transition: { duration: 0.17, ease: wingEase },
                        }
                      : {
                          opacity: 0,
                          transform: 'translateX(-6px) scale(0.96)',
                          clipPath: 'inset(8% 96% 0% 0% round 22px)',
                          transition: { duration: 0.17, ease: wingEase },
                        }
                }
                transition={reduceMotion ? { duration: 0.12 } : { duration: 0.24, ease: wingEase }}
                className="rail-sector-popover rail-quick-summary-popover fixed top-[calc(max(0.375rem,env(safe-area-inset-top))+4.25rem)] right-3 left-auto z-[62] max-h-[calc(100dvh-max(0.375rem,env(safe-area-inset-top))-5.25rem)] w-[min(19.5rem,calc(100vw-1.5rem))] overflow-y-auto rounded-[22px] p-3 text-[var(--ink)] md:absolute md:top-auto md:right-auto md:bottom-0 md:left-[calc(100%+26px)] md:max-h-[calc(100dvh-3.5rem)] md:w-[20.5rem]"
              >
                <div className="flex items-start justify-between gap-2 pb-2.5">
                  <div className="min-w-0">
                    <div className="truncate text-[13.5px] font-semibold tracking-[-0.02em] text-[var(--ink)]">
                      Resumo de Pendências
                    </div>
                    <div className="truncate text-[10.5px] text-[var(--ink-3)]">
                      Clique em um setor para abrir
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Fechar resumo de pendências"
                    onClick={() => setSummaryOpen(false)}
                    className="pressable grid h-7 w-7 shrink-0 place-items-center rounded-full border border-[var(--line)] bg-[var(--surface)]/75 text-[var(--ink-3)] hover:text-[var(--ink)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Trilho segmentado (ref. vídeo AQN556Y6: Percent | € and % | Tokens) */}
                <div
                  role="tablist"
                  aria-label="Filtrar resumo"
                  className="wing-segmented-track grid grid-cols-2 gap-1 rounded-full p-1 text-[11px] font-semibold"
                >
                  {(
                    [
                      ['all', `Todos (${summaryRows.length})`],
                      ['attention', `Atenção (${attentionCount})`],
                    ] as const
                  ).map(([id, label]) => {
                    const active = summaryFilter === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        data-testid={`rail-summary-tab-${id}`}
                        onClick={() => setSummaryFilter(id)}
                        className={`pressable relative rounded-full px-3 py-1 transition-colors ${
                          active ? 'text-[var(--ink)]' : 'text-[var(--ink-3)] hover:text-[var(--ink)]'
                        }`}
                      >
                        {active ? (
                          <motion.span
                            layoutId="wing-summary-tab"
                            transition={springNav}
                            aria-hidden="true"
                            className="wing-segmented-thumb absolute inset-0 rounded-full"
                          />
                        ) : null}
                        <span className="relative z-10">{label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-2 space-y-1">
                  {visibleSummaryRows.length === 0 ? (
                    <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)]/55 px-3 py-4 text-center text-[11.5px] text-[var(--ink-3)]">
                      Nenhuma pendência crítica no momento.
                    </div>
                  ) : (
                    visibleSummaryRows.map((row, idx) => {
                      const Icon = row.icon;
                      return (
                        <button
                          key={row.id}
                          type="button"
                          data-testid={`rail-summary-item-${row.id}`}
                          style={reduceMotion ? undefined : { animationDelay: `${idx * 24}ms` }}
                          onClick={() => {
                            setSummaryOpen(false);
                            onSelectTab(row.tab);
                          }}
                          className="wing-row-reveal pressable flex w-full items-center gap-2.5 rounded-xl border border-[var(--line)] bg-[var(--surface)]/70 px-2.5 py-1.5 text-left hover:border-[var(--accent)] hover:bg-[var(--surface)]"
                        >
                          <span
                            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[var(--surface-recessed)] text-[var(--ink-2)]"
                            aria-hidden="true"
                          >
                            <Icon className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-semibold text-[var(--ink)]">
                              {row.label}
                            </span>
                            <span className="block text-[10.5px] leading-snug text-[var(--ink-3)]">
                              {row.detail}
                            </span>
                          </span>
                          <span
                            className={`num shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${BADGE_CLASS_BY_TONE[row.tone]}`}
                          >
                            {row.badge}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>

                {/* Rodapé total + CTA pílula de alto contraste (ref. vídeo AQN556Y6) */}
                <div className="mt-2.5 border-t border-[var(--line)] pt-2">
                  <div className="mb-2 flex items-center justify-between px-1 text-[11px]">
                    <span className="font-medium text-[var(--ink-3)]">Total em atenção</span>
                    <span className="num font-bold text-[var(--ink)]">
                      {attentionCount} de {summaryRows.length} setor(es)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSummaryOpen(false);
                      onSelectTab(ctaTarget);
                    }}
                    className="wing-primary-cta w-full rounded-full py-2 text-center text-xs font-semibold"
                  >
                    {ctaLabel}
                  </button>
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>

        <button
          type="button"
          onClick={() => {
            setSummaryOpen(false);
            setUserMenuOpen((v) => !v);
          }}
          aria-label={user.nome}
          aria-expanded={userMenuOpen}
          title={`${user.nome} · ${PERFIS[user.perfil].nome}`}
          className="tactile-circle-btn grid h-9 w-9 shrink-0 place-items-center rounded-full text-[11px] font-bold tracking-tight text-[var(--ink)]"
        >
          {initials(user.nome)}
        </button>
        {userPopover}
      </div>
    </aside>
  );
};
