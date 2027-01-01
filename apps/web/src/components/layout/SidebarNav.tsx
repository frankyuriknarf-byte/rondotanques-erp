import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  ChevronLeft,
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

  const warmTimerRef = useRef<number | null>(null);
  const tipDelayRef = useRef<number | null>(null);
  const reduceMotion = useReducedMotion();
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
    </div>
  ) : null;

  return (
    <aside
      ref={asideRef}
      data-sidebar-state="collapsed"
      aria-label="Barra lateral de navegação"
      className={`sidebar-shell studio-rail relative flex shrink-0 flex-row items-center justify-between gap-2 rounded-[20px] px-3 py-2 text-[var(--ink)] sm:rounded-[24px] sm:py-2.5 md:my-2.5 md:ml-2.5 md:h-[calc(100dvh-2.25rem)] md:w-[68px] md:flex-col md:rounded-[28px] md:px-2 md:py-3 ${
        userMenuOpen || summaryOpen ? 'z-50' : 'z-30'
      }`}
    >
      {/* Logo superior */}
      <div className="flex min-w-0 shrink-0 items-center gap-2 md:w-full md:flex-col">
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

        <span className="truncate text-xs font-semibold tracking-tight text-[var(--ink)] md:hidden">
          {companyName}
        </span>

        <div className="mt-1 hidden h-px w-8 bg-[var(--line)] md:block" />
      </div>

      {/* Navegação rolável dentro da cápsula — impede que o avatar Y saia para fora */}
      <nav
        aria-label="Navegação principal"
        onMouseEnter={handleRailEnter}
        onMouseLeave={handleRailLeave}
        className="hidden min-h-0 flex-1 overflow-x-hidden overflow-y-auto py-1 [scrollbar-width:none] md:flex md:w-full md:flex-col md:items-center md:gap-1.5"
      >
        {visibleNav.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          const showPipe = item.id === 'kanban' && counts.quotes > 0;
          const ringPct = active ? getActiveRingPct(item.id, counts) : 0;
          const ringCircumference = 2 * Math.PI * 19;
          const ringDashOffset = ringCircumference * (1 - Math.max(0, Math.min(100, ringPct)) / 100);
          return (
            <div key={item.id} className="relative flex w-full shrink-0 items-center justify-center">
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
                className={`pressable relative grid h-10 w-10 place-items-center rounded-full transition-colors duration-200 ${
                  active
                    ? 'text-[var(--accent-text)]'
                    : 'text-[var(--ink-3)] hover:bg-[var(--ink)]/[0.045] hover:text-[var(--ink)]'
                }`}
              >
                {active ? (
                  <>
                    <motion.span
                      layoutId="rail-nav-active-bg"
                      transition={springNav}
                      aria-hidden="true"
                      className="clay-rail-active-tile absolute inset-0.5 rounded-full"
                    />
                    <svg
                      viewBox="0 0 42 42"
                      aria-hidden="true"
                      className="rail-sector-ring absolute inset-0 h-full w-full -rotate-90"
                    >
                      <circle
                        cx="21"
                        cy="21"
                        r="19"
                        fill="none"
                        stroke="currentColor"
                        strokeOpacity="0.16"
                        strokeWidth="1.75"
                      />
                      <circle
                        cx="21"
                        cy="21"
                        r="19"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.75"
                        strokeLinecap="round"
                        strokeDasharray={ringCircumference}
                        strokeDashoffset={ringDashOffset}
                      />
                    </svg>
                  </>
                ) : null}
                <Icon className="relative z-10 h-4 w-4" />
                {showPipe ? (
                  <span className="num absolute -top-0.5 -right-0.5 z-20 grid h-4 min-w-4 place-items-center rounded-full bg-[var(--red)] px-1 text-[9px] font-bold text-white">
                    {counts.quotes}
                  </span>
                ) : null}
              </button>
            </div>
          );
        })}

        <div className="mt-auto hidden shrink-0 flex-col items-center pt-2 [@media(min-height:820px)]:flex">
          <span
            aria-hidden="true"
            className="select-none [writing-mode:vertical-rl] rotate-180 text-[8px] font-semibold tracking-[0.2em] text-[var(--ink-mark)] uppercase"
          >
            {companyName.toUpperCase()}
          </span>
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

      {/* Avatar Y fixo + botão circular > ancorado diretamente ao lado */}
      <div className="relative flex shrink-0 items-center justify-center md:mt-2 md:w-full" ref={menuRef}>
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

        <div ref={summaryWrapRef} className="mr-2 -order-1 flex shrink-0 items-center md:order-none md:mr-0 md:static">
          <button
            type="button"
            data-testid="rail-quick-summary-toggle"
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
            className="rail-sector-peek-btn grid h-7 w-7 shrink-0 place-items-center rounded-full md:absolute md:top-1/2 md:left-[calc(100%+8px)] md:z-[55] md:-translate-y-1/2"
          >
            {summaryOpen ? (
              <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2.2} />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" strokeWidth={2.2} />
            )}
          </button>

          {summaryOpen ? (
            <div
              id="rail-quick-summary-panel"
              role="region"
              aria-label="Resumo de Pendências"
              data-testid="rail-quick-summary-popover"
              className="rail-sector-popover rail-quick-summary-popover fixed top-16 right-3 left-auto z-[62] max-h-[calc(100dvh-6rem)] w-[min(18rem,calc(100vw-1.5rem))] overflow-y-auto rounded-2xl p-3.5 text-[var(--ink)] md:absolute md:top-auto md:right-auto md:bottom-0 md:left-[calc(100%+44px)] md:max-h-[calc(100dvh-4.5rem)] md:w-72"
            >
              <div className="flex items-start justify-between gap-2 border-b border-[var(--line)] pb-2.5">
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-semibold tracking-[-0.015em] text-[var(--ink)]">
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
                  className="pressable grid h-6.5 w-6.5 shrink-0 place-items-center rounded-full border border-[var(--line)] bg-[var(--surface)]/70 text-[var(--ink-3)] hover:text-[var(--ink)]"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>

              <div className="mt-2.5 space-y-1.5">
                {summaryRows.map((row) => {
                  const Icon = row.icon;
                  return (
                    <button
                      key={row.id}
                      type="button"
                      data-testid={`rail-summary-item-${row.id}`}
                      onClick={() => {
                        setSummaryOpen(false);
                        onSelectTab(row.tab);
                      }}
                      className="pressable flex w-full items-center gap-2.5 rounded-xl border border-[var(--line)] bg-[var(--surface)]/75 px-2.5 py-2 text-left transition-colors hover:border-[var(--accent)] hover:bg-[var(--surface)]"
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
                })}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </aside>
  );
};
