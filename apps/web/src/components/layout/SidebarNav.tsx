import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ChevronLeft, ChevronRight, LogOut, Pin } from 'lucide-react';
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

interface SidebarNavProps {
  activeTab: string;
  onSelectTab: (tab: string) => void;
  visibleNav: readonly SidebarNavItem[];
  counts: SidebarLiveCounts;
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

interface SectorMetricMeta {
  subtitle: string;
  primaryLabel: string;
  primaryValue: string;
  secondaryLabel: string;
  secondaryValue: string;
  progressPct: number;
}

function getSectorMetrics(tabId: string, counts: SidebarLiveCounts, roleLabel: string): SectorMetricMeta {
  switch (tabId) {
    case 'overview': {
      const pct = counts.activeOrders > 0 ? Math.min(100, Math.round((counts.inProd / counts.activeOrders) * 100)) : 0;
      return {
        subtitle: 'Pulso operacional',
        primaryLabel: 'Ativos',
        primaryValue: String(counts.activeOrders),
        secondaryLabel: 'Críticos',
        secondaryValue: String(counts.criticalCount),
        progressPct: pct || (counts.activeOrders > 0 ? 100 : 18),
      };
    }
    case 'kanban': {
      const total = Math.max(1, counts.quotes + counts.inProd);
      return {
        subtitle: 'Fluxo tripartite',
        primaryLabel: 'Orçam.',
        primaryValue: String(counts.quotes),
        secondaryLabel: 'Produção',
        secondaryValue: String(counts.inProd),
        progressPct: Math.min(100, Math.max(18, Math.round((counts.inProd / total) * 100))),
      };
    }
    case 'financeiro': {
      const alertRatio = counts.receivableOpen > 0 ? Math.min(100, Math.max(24, counts.receivableOpen * 8)) : 16;
      return {
        subtitle: 'Cobrança e caixa',
        primaryLabel: 'Em aberto',
        primaryValue: String(counts.receivableOpen),
        secondaryLabel: 'Alertas',
        secondaryValue: String(counts.alertCount),
        progressPct: alertRatio,
      };
    }
    case 'clientes':
      return {
        subtitle: 'Relacionamento e frotas',
        primaryLabel: 'Clientes',
        primaryValue: String(counts.clients),
        secondaryLabel: 'Ativos OS',
        secondaryValue: String(counts.activeOrders),
        progressPct: counts.clients > 0 ? 78 : 14,
      };
    case 'almox': {
      const lowRatio =
        counts.materials > 0
          ? Math.max(16, Math.round(((counts.materials - counts.lowStock) / counts.materials) * 100))
          : 16;
      return {
        subtitle: 'Estoque e compras',
        primaryLabel: 'Insumos',
        primaryValue: String(counts.materials),
        secondaryLabel: 'Abaixo mín.',
        secondaryValue: String(counts.lowStock),
        progressPct: lowRatio,
      };
    }
    case 'relatorios':
      return {
        subtitle: 'Análises e exportação',
        primaryLabel: 'Ordens',
        primaryValue: String(counts.activeOrders),
        secondaryLabel: 'Auditoria',
        secondaryValue: String(counts.auditCount),
        progressPct: 64,
      };
    case 'auditoria':
      return {
        subtitle: 'Trilha imutável',
        primaryLabel: 'Eventos',
        primaryValue: String(counts.auditCount),
        secondaryLabel: 'Críticos',
        secondaryValue: String(counts.criticalCount),
        progressPct: counts.auditCount > 0 ? 86 : 16,
      };
    case 'ajustes':
      return {
        subtitle: roleLabel,
        primaryLabel: 'Alertas',
        primaryValue: String(counts.alertCount),
        secondaryLabel: 'Críticos',
        secondaryValue: String(counts.criticalCount),
        progressPct: 58,
      };
    default:
      return {
        subtitle: 'Setor ativo',
        primaryLabel: 'Ativos',
        primaryValue: String(counts.activeOrders),
        secondaryLabel: 'Alertas',
        secondaryValue: String(counts.alertCount),
        progressPct: 50,
      };
  }
}

/**
 * Barra lateral fixa compacta (One Clay slim rail) — sem expansão de todos os setores.
 * Apenas o setor selecionado exibe um pequeno botão lateral opcional (ref. SaveInta...AQN556Y6)
 * que abre o cartão compacto SOMENTE daquele setor.
 * Legendas e cartão contextual são renderizados FORA da área com scroll para nunca serem cortados.
 */
export const SidebarNav: React.FC<SidebarNavProps> = ({
  activeTab,
  onSelectTab,
  visibleNav,
  counts,
  companyName,
  user,
  onLogout,
  userMenuOpen,
  setUserMenuOpen,
  menuRef,
}) => {
  const asideRef = useRef<HTMLElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const itemBtnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const peekWrapRef = useRef<HTMLDivElement>(null);

  const [railWarm, setRailWarm] = useState(false);
  const [hoveredTip, setHoveredTip] = useState<{ label: string; top: number; id: string } | null>(null);
  const [activeTop, setActiveTop] = useState<number | null>(null);
  const [expandedSectorId, setExpandedSectorId] = useState<string | null>(null);
  const [pinnedSectorId, setPinnedSectorId] = useState<string | null>(null);

  const warmTimerRef = useRef<number | null>(null);
  const tipDelayRef = useRef<number | null>(null);
  const reduceMotion = useReducedMotion();
  const springNav = reduceMotion
    ? { duration: 0 }
    : { type: 'spring' as const, duration: 0.3, bounce: 0.1 };

  const activeItem = visibleNav.find((n) => n.id === activeTab) ?? null;
  const isSelectedExpanded = activeItem !== null && expandedSectorId === activeItem.id;
  const isSelectedPinned = activeItem !== null && pinnedSectorId === activeItem.id;
  const activeMetrics = activeItem
    ? getSectorMetrics(activeItem.id, counts, PERFIS[user.perfil].nome)
    : null;

  const measureActiveButtonTop = useCallback(() => {
    const asideEl = asideRef.current;
    const btnEl = itemBtnRefs.current.get(activeTab);
    if (!asideEl || !btnEl) {
      setActiveTop(null);
      return;
    }
    const asideRect = asideEl.getBoundingClientRect();
    const btnRect = btnEl.getBoundingClientRect();
    const rawCenter = btnRect.top - asideRect.top + btnRect.height / 2;
    if (asideRect.height > 0) {
      const clamped = Math.min(asideRect.height - 56, Math.max(48, rawCenter));
      setActiveTop(clamped);
    } else {
      setActiveTop(rawCenter);
    }
  }, [activeTab]);

  useEffect(() => {
    measureActiveButtonTop();
    const navEl = navRef.current;
    const onResize = () => measureActiveButtonTop();
    window.addEventListener('resize', onResize);
    navEl?.addEventListener('scroll', onResize, { passive: true });
    return () => {
      window.removeEventListener('resize', onResize);
      navEl?.removeEventListener('scroll', onResize);
    };
  }, [measureActiveButtonTop, visibleNav.length]);

  // Ao trocar de setor, recolhe expansão não fixada
  useEffect(() => {
    setExpandedSectorId((prev) => (prev && prev === pinnedSectorId ? prev : null));
  }, [activeTab, pinnedSectorId]);

  useEffect(() => {
    if (!isSelectedExpanded) return;
    const onOutside = (e: MouseEvent) => {
      if (isSelectedPinned) return;
      const target = e.target as Node;
      if (peekWrapRef.current?.contains(target)) return;
      const activeBtn = itemBtnRefs.current.get(activeTab);
      if (activeBtn?.contains(target)) return;
      setExpandedSectorId(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExpandedSectorId(null);
        setPinnedSectorId(null);
      }
    };
    window.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [activeTab, isSelectedExpanded, isSelectedPinned]);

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
    if (isSelectedExpanded && id === activeTab) {
      setHoveredTip(null);
      return;
    }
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

  const toggleSelectedSectorExpand = () => {
    if (!activeItem) return;
    setHoveredTip(null);
    if (expandedSectorId === activeItem.id) {
      setExpandedSectorId(null);
      if (pinnedSectorId === activeItem.id) setPinnedSectorId(null);
    } else {
      setExpandedSectorId(activeItem.id);
    }
  };

  const togglePinSelectedSector = () => {
    if (!activeItem) return;
    if (pinnedSectorId === activeItem.id) {
      setPinnedSectorId(null);
    } else {
      setPinnedSectorId(activeItem.id);
      setExpandedSectorId(activeItem.id);
    }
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
        userMenuOpen ? 'z-50' : 'z-30'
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
        ref={navRef}
        aria-label="Navegação principal"
        onMouseEnter={handleRailEnter}
        onMouseLeave={handleRailLeave}
        className="hidden min-h-0 flex-1 overflow-x-hidden overflow-y-auto py-1 [scrollbar-width:none] md:flex md:w-full md:flex-col md:items-center md:gap-1.5"
      >
        {visibleNav.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          const showPipe = item.id === 'kanban' && counts.quotes > 0;
          const ringPct = active && activeMetrics ? activeMetrics.progressPct : 0;
          const ringCircumference = 2 * Math.PI * 19;
          const ringDashOffset = ringCircumference * (1 - Math.max(0, Math.min(100, ringPct)) / 100);
          return (
            <div key={item.id} className="relative flex w-full shrink-0 items-center justify-center">
              <button
                ref={(el) => {
                  if (el) itemBtnRefs.current.set(item.id, el);
                  else itemBtnRefs.current.delete(item.id);
                }}
                type="button"
                onClick={() => onSelectTab(item.id)}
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
          <button
            type="button"
            onClick={() => onSelectTab('overview')}
            aria-label={`${companyName} · Visão Geral`}
            title={`${companyName} · Visão Geral`}
            className="cursor-pointer [writing-mode:vertical-rl] rotate-180 text-[8px] font-semibold tracking-[0.2em] text-[var(--ink-mark)] uppercase transition-colors hover:text-[var(--ink)]"
          >
            {companyName.toUpperCase()}
          </button>
        </div>
      </nav>

      {/* Botão lateral discreto + expansão contextual SOMENTE do setor selecionado (ref. SaveInta...AQN556Y6) */}
      {activeItem && activeMetrics && activeTop !== null ? (
        <div ref={peekWrapRef} className="hidden md:block">
          <button
            type="button"
            data-testid="rail-sector-peek-toggle"
            aria-expanded={isSelectedExpanded}
            aria-controls={`rail-sector-panel-${activeItem.id}`}
            aria-label={
              isSelectedExpanded
                ? `Recolher detalhes de ${activeItem.label}`
                : `Expandir somente ${activeItem.label}`
            }
            title={
              isSelectedExpanded
                ? `Recolher ${activeItem.label}`
                : `Expandir apenas ${activeItem.label}`
            }
            onClick={toggleSelectedSectorExpand}
            style={{ top: `${activeTop}px` }}
            className="rail-sector-peek-btn hit-target-44 z-[55] grid h-5.5 w-5.5 place-items-center rounded-full"
          >
            {isSelectedExpanded ? (
              <ChevronLeft className="h-3 w-3" strokeWidth={2.2} />
            ) : (
              <ChevronRight className="h-3 w-3" strokeWidth={2.2} />
            )}
          </button>

          {isSelectedExpanded ? (
            <div
              id={`rail-sector-panel-${activeItem.id}`}
              role="region"
              aria-label={`Resumo de ${activeItem.label}`}
              data-testid="rail-sector-popover"
              data-sector-id={activeItem.id}
              data-pinned={isSelectedPinned ? 'true' : 'false'}
              style={{ top: `${activeTop}px` }}
              className="rail-sector-popover rail-sector-popover-positioned z-[62] ml-4 w-56 rounded-2xl p-3.5 text-[var(--ink)]"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-semibold tracking-[-0.015em] text-[var(--ink)]">
                    {activeItem.label}
                  </div>
                  <div className="truncate text-[10.5px] text-[var(--ink-3)]">
                    {activeMetrics.subtitle}
                  </div>
                </div>
                <button
                  type="button"
                  data-testid="rail-sector-pin-btn"
                  aria-pressed={isSelectedPinned}
                  aria-label={isSelectedPinned ? 'Desafixar setor' : 'Fixar setor expandido'}
                  title={isSelectedPinned ? 'Desafixar' : 'Fixar este setor'}
                  onClick={togglePinSelectedSector}
                  className={`pressable grid h-6.5 w-6.5 shrink-0 place-items-center rounded-full border transition-colors ${
                    isSelectedPinned
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      : 'border-[var(--line)] bg-[var(--surface)]/70 text-[var(--ink-3)] hover:text-[var(--ink)]'
                  }`}
                >
                  <Pin className="h-3 w-3" />
                </button>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-3 border-t border-[var(--line)] pt-2.5">
                <div className="min-w-0">
                  <div className="num text-[20px] leading-none font-semibold tracking-[-0.02em] text-[var(--ink)]">
                    {activeMetrics.primaryValue}
                  </div>
                  <div className="mt-1 truncate text-[10.5px] font-medium text-[var(--ink-3)]">
                    {activeMetrics.primaryLabel}
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="num text-[20px] leading-none font-semibold tracking-[-0.02em] text-[var(--accent-text)]">
                    {activeMetrics.secondaryValue}
                  </div>
                  <div className="mt-1 truncate text-[10.5px] font-medium text-[var(--ink-3)]">
                    {activeMetrics.secondaryLabel}
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Legenda flutuante renderizada FORA do container com overflow-y-auto (zero recorte!) */}
      {hoveredTip && !(isSelectedExpanded && hoveredTip.id === activeTab) ? (
        <div
          role="tooltip"
          data-testid="rail-hover-tooltip"
          style={{
            top: `${hoveredTip.top}px`,
            marginLeft: hoveredTip.id === activeTab ? '2.25rem' : '0.75rem',
          }}
          data-instant={railWarm ? 'true' : 'false'}
          className="clay-nav-active-pill pointer-events-none absolute left-full z-[60] hidden -translate-y-1/2 rounded-xl px-3 py-1.5 text-[11.5px] font-semibold whitespace-nowrap text-[var(--ink)] shadow-[0_12px_26px_-10px_rgba(14,14,16,0.34)] md:block"
        >
          {hoveredTip.label}
        </div>
      ) : null}

      {/* Avatar Y fixo e centralizado confortavelmente dentro da borda arredondada inferior */}
      <div className="relative flex shrink-0 items-center justify-center md:w-full md:pt-2" ref={menuRef}>
        <button
          type="button"
          onClick={() => setUserMenuOpen((v) => !v)}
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
