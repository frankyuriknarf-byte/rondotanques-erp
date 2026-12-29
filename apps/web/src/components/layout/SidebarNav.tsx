import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { LogOut } from 'lucide-react';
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

/**
 * Barra lateral fixa compacta (One Clay slim rail) — sem modo de expansão.
 * Maximiza a área útil do ERP e ancora o avatar de usuário firmemente dentro da borda inferior.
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
  const [railWarm, setRailWarm] = useState(false);
  const warmTimerRef = useRef<number | null>(null);
  const reduceMotion = useReducedMotion();
  const springNav = reduceMotion
    ? { duration: 0 }
    : { type: 'spring' as const, duration: 0.3, bounce: 0.1 };

  useEffect(() => {
    return () => {
      if (warmTimerRef.current !== null) window.clearTimeout(warmTimerRef.current);
    };
  }, []);

  const handleRailEnter = () => {
    if (warmTimerRef.current !== null) window.clearTimeout(warmTimerRef.current);
    warmTimerRef.current = window.setTimeout(() => {
      setRailWarm(true);
      warmTimerRef.current = null;
    }, 280);
  };

  const handleRailLeave = () => {
    if (warmTimerRef.current !== null) window.clearTimeout(warmTimerRef.current);
    warmTimerRef.current = window.setTimeout(() => {
      setRailWarm(false);
      warmTimerRef.current = null;
    }, 180);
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
        aria-label="Navegação principal"
        onMouseEnter={handleRailEnter}
        onMouseLeave={handleRailLeave}
        className="hidden min-h-0 flex-1 overflow-x-hidden overflow-y-auto py-1 [scrollbar-width:none] md:flex md:w-full md:flex-col md:items-center md:gap-1.5"
      >
        {visibleNav.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          const showPipe = item.id === 'kanban' && counts.quotes > 0;
          return (
            <div key={item.id} className="group/rail relative flex w-full shrink-0 items-center justify-center">
              <button
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                className={`pressable relative grid h-9 w-9 place-items-center rounded-full transition-colors duration-200 ${
                  active
                    ? 'text-[var(--accent-text)]'
                    : 'text-[var(--ink-3)] hover:bg-[var(--ink)]/[0.045] hover:text-[var(--ink)]'
                }`}
              >
                {active ? (
                  <motion.span
                    layoutId="rail-nav-active-bg"
                    transition={springNav}
                    aria-hidden="true"
                    className="clay-rail-active-tile absolute inset-0 rounded-full"
                  />
                ) : null}
                <Icon className="relative z-10 h-4 w-4" />
                {showPipe ? (
                  <span className="num absolute -top-0.5 -right-0.5 z-20 grid h-4 min-w-4 place-items-center rounded-full bg-[var(--red)] px-1 text-[9px] font-bold text-white">
                    {counts.quotes}
                  </span>
                ) : null}
              </button>

              <span
                aria-hidden="true"
                data-instant={railWarm ? 'true' : 'false'}
                className="rail-tooltip pointer-events-none absolute left-full z-40 ml-3 hidden rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap text-[var(--ink)] shadow-lg lg:block"
              >
                {item.label}
              </span>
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
