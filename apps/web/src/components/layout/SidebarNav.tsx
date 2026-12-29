import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  ChevronDown,
  ChevronRight,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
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

interface SidebarNavProps {
  expanded: boolean;
  onToggleExpand: () => void;
  activeTab: string;
  onSelectTab: (tab: string) => void;
  onOpenSearch: () => void;
  onNewQuote: () => void;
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
 * Barra lateral unificada One Clay (ref. SaveInta...AQP0YTFXZP):
 * - Mesma superfície fosca contínua nos estados retraído e expandido (sem faixa preta abrupta)
 * - Transição suave em largura/opacidade com curva --ease-clay
 * - Tile ativo macio com brilho sutil laranja (Frost) / limão (Graphite)
 */
export const SidebarNav: React.FC<SidebarNavProps> = ({
  expanded,
  onToggleExpand,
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
  const [foldersOpen, setFoldersOpen] = useState(true);
  const [railWarm, setRailWarm] = useState(false);
  const warmTimerRef = useRef<number | null>(null);
  const reduceMotion = useReducedMotion();
  const springNav = reduceMotion
    ? { duration: 0 }
    : { type: 'spring' as const, duration: 0.34, bounce: 0.1 };

  useEffect(() => {
    if (expanded) setRailWarm(false);
  }, [expanded]);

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

  const workspaceItems = visibleNav.filter((i) => i.group === 'workspace');
  const controlItems = visibleNav.filter((i) => i.group === 'controle');
  const canViewAlmox = visibleNav.some((i) => i.id === 'almox');
  const canViewFinanceiro = visibleNav.some((i) => i.id === 'financeiro');

  const countForTab = (id: string): number | null => {
    if (id === 'kanban') return counts.activeOrders;
    if (id === 'financeiro') return counts.receivableOpen;
    if (id === 'clientes') return counts.clients;
    if (id === 'almox') return counts.materials;
    if (id === 'auditoria') return counts.auditCount;
    return null;
  };

  const userPopover = userMenuOpen ? (
    <div
      data-testid="user-menu-popover"
      className={`ui-glass-popover absolute z-[70] rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)] p-2.5 text-[var(--ink)] shadow-[0_18px_38px_-14px_rgba(14,14,16,0.28)] ${
        expanded
          ? 'bottom-full left-0 mb-2 w-full max-w-full [transform-origin:bottom_left]'
          : 'top-full right-0 mt-2 w-60 max-w-[calc(100vw-1.5rem)] [transform-origin:top_right] md:top-auto md:right-auto md:bottom-0 md:left-full md:mt-0 md:ml-3 md:[transform-origin:bottom_left]'
      }`}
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

  const renderExpandedItem = (item: SidebarNavItem, compact = false) => {
    const Icon = item.icon;
    const active = activeTab === item.id;
    const count = countForTab(item.id);
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => onSelectTab(item.id)}
        aria-label={item.label}
        aria-current={active ? 'page' : undefined}
        className={`pressable relative flex w-full items-center justify-between rounded-[14px] px-3 transition-colors duration-200 ${
          compact ? 'h-9 text-[12px]' : 'h-10 text-[12.5px]'
        } ${
          active
            ? 'font-semibold text-[var(--ink)]'
            : 'font-medium text-[var(--ink-2)] hover:bg-[var(--ink)]/[0.035] hover:text-[var(--ink)]'
        }`}
      >
        {active ? (
          <motion.span
            layoutId="sidebar-nav-active-bg"
            transition={springNav}
            aria-hidden="true"
            className="clay-nav-active-pill absolute inset-0 rounded-[14px]"
          />
        ) : null}
        <span className="relative z-10 flex min-w-0 items-center gap-2.5">
          <Icon
            className={`${compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} shrink-0 transition-colors duration-200 ${
              active ? 'text-[var(--accent-text)]' : 'text-[var(--ink-3)]'
            }`}
          />
          <span className="truncate">{item.label}</span>
        </span>
        <span className="relative z-10 flex shrink-0 items-center gap-1.5">
          {item.id === 'kanban' && counts.quotes > 0 ? (
            <span className="expo-glass-lime num grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[10px] font-bold">
              {counts.quotes}
            </span>
          ) : null}
          {count !== null ? (
            <span className="num text-[11px] font-medium text-[var(--ink-3)]">{count}</span>
          ) : null}
        </span>
      </button>
    );
  };

  return (
    <aside
      data-sidebar-state={expanded ? 'expanded' : 'collapsed'}
      aria-label={expanded ? 'Barra lateral expandida' : 'Barra lateral retraída'}
      className={`sidebar-shell studio-rail relative flex shrink-0 text-[var(--ink)] motion-reduce:transition-none ${
        expanded
          ? 'flex-col rounded-t-[20px] p-3.5 sm:rounded-t-[24px] md:my-2.5 md:ml-2.5 md:w-[254px] md:rounded-[28px] md:p-4'
          : 'flex-row items-center justify-between gap-2 rounded-[20px] px-3 py-2 sm:rounded-[24px] sm:py-2.5 md:my-2.5 md:ml-2.5 md:w-[68px] md:flex-col md:rounded-[28px] md:px-2 md:py-4'
      } ${userMenuOpen ? 'z-50' : 'z-30'}`}
    >
      {/* Topo & Navegação */}
      <div
        className={`flex min-h-0 flex-1 ${
          expanded
            ? 'flex-col space-y-4 md:overflow-y-auto md:overflow-x-hidden'
            : 'min-w-0 flex-row items-center gap-2 md:w-full md:flex-none md:flex-col'
        }`}
      >
        {/* Cabeçalho da marca + botão suave expandir/retrair */}
        <div
          className={`flex shrink-0 items-center ${
            expanded ? 'justify-between gap-2' : 'gap-2 md:w-full md:flex-col md:gap-2.5'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              data-testid="top-brand-logo"
              onClick={() => onSelectTab('overview')}
              aria-label={`${companyName} · Visão Geral`}
              title={`${companyName} · Visão Geral`}
              className="pressable brand-logo-tile grid h-10 w-10 shrink-0 place-items-center rounded-[14px]"
            >
              <svg className="h-4.5 w-4.5 shrink-0" viewBox={ORBITAL_EMBLEM_VIEWBOX} aria-hidden="true">
                {ORBITAL_EMBLEM_PATH_DS.map((d, idx) => (
                  <path key={idx} d={d} fill="currentColor" />
                ))}
              </svg>
            </button>

            {expanded ? (
              <span className="min-w-0 text-left">
                <span className="block truncate text-[13px] font-semibold tracking-tight text-[var(--ink)]">
                  {companyName}
                </span>
                <span className="block text-[11px] font-medium text-[var(--ink-3)]">
                  Painel operacional
                </span>
              </span>
            ) : (
              <span className="truncate text-xs font-semibold tracking-tight text-[var(--ink)] md:hidden">
                {companyName}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={onToggleExpand}
            aria-label={expanded ? 'Retrair barra lateral' : 'Expandir barra lateral'}
            aria-expanded={expanded}
            title={expanded ? 'Retrair barra lateral' : 'Expandir barra lateral'}
            className={`tactile-circle-btn h-8 w-8 shrink-0 place-items-center rounded-full ${
              expanded ? 'grid' : 'hidden md:grid'
            }`}
          >
            {expanded ? <PanelLeftClose className="h-3.5 w-3.5" /> : <PanelLeftOpen className="h-3.5 w-3.5" />}
          </button>
        </div>

        {!expanded ? (
          <>
            <div className="hidden h-px w-8 bg-[var(--line)] md:block" />

            {/* Rail retraído One Clay: ícone ativo suave com brilho laranja/limão */}
            <nav
              aria-label="Navegação principal"
              onMouseEnter={handleRailEnter}
              onMouseLeave={handleRailLeave}
              className="hidden md:flex md:w-full md:flex-col md:items-center md:gap-2"
            >
              {visibleNav.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                const showPipe = item.id === 'kanban' && counts.quotes > 0;
                return (
                  <div key={item.id} className="group/rail relative flex w-full items-center justify-center">
                    <button
                      type="button"
                      onClick={() => onSelectTab(item.id)}
                      aria-label={item.label}
                      aria-current={active ? 'page' : undefined}
                      className={`pressable relative grid h-10 w-10 place-items-center rounded-full transition-colors duration-200 ${
                        active
                          ? 'text-[var(--accent-text)]'
                          : 'text-[var(--ink-3)] hover:bg-[var(--ink)]/[0.04] hover:text-[var(--ink)]'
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
            </nav>

            <div className="my-2 hidden flex-col items-center lg:flex">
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
          </>
        ) : (
          <nav aria-label="Navegação principal" className="space-y-4">
            <div>
              <div className="mb-1.5 px-2.5 text-[10.5px] font-semibold tracking-[0.1em] text-[var(--ink-3)] uppercase">
                Operações
              </div>
              <div className="space-y-1">{workspaceItems.map((item) => renderExpandedItem(item))}</div>
            </div>

            <div className="border-t border-[var(--line)] pt-3">
              <div className="mb-1.5 px-2.5 text-[10.5px] font-semibold tracking-[0.1em] text-[var(--ink-3)] uppercase">
                Fluxo de trabalhos
              </div>
              <div className="space-y-0.5 text-xs">
                {canViewAlmox ? (
                  <button
                    type="button"
                    onClick={() => onSelectTab('almox')}
                    className="pressable flex h-8 w-full items-center justify-between rounded-xl px-2.5 text-[var(--ink-2)] transition-colors hover:bg-[var(--ink)]/[0.035] hover:text-[var(--ink)]"
                  >
                    <span className="flex items-center gap-2.5">
                      <span className="h-2.5 w-2.5 rounded-full border-2 border-[var(--ink-mark)] bg-[var(--surface-recessed)]" />
                      <span>Reposição de estoque</span>
                    </span>
                    <span className="num text-[11px] font-medium text-[var(--ink-3)]">{counts.lowStock}</span>
                  </button>
                ) : null}
                {canViewFinanceiro ? (
                  <button
                    type="button"
                    onClick={() => onSelectTab('financeiro')}
                    className="pressable flex h-8 w-full items-center justify-between rounded-xl px-2.5 text-[var(--ink-2)] transition-colors hover:bg-[var(--ink)]/[0.035] hover:text-[var(--ink)]"
                  >
                    <span className="flex items-center gap-2.5">
                      <span className="h-2.5 w-2.5 rounded-full border-2 border-[var(--accent)] bg-[var(--accent-soft)]" />
                      <span>A receber em aberto</span>
                    </span>
                    <span className="num text-[11px] font-medium text-[var(--ink-3)]">{counts.receivableOpen}</span>
                  </button>
                ) : null}
              </div>
            </div>

            <div className="border-t border-[var(--line)] pt-3">
              <div className="mb-1.5 flex items-center justify-between px-2.5">
                <button
                  type="button"
                  onClick={() => setFoldersOpen((v) => !v)}
                  aria-expanded={foldersOpen}
                  className="pressable inline-flex items-center gap-1 text-[10.5px] font-semibold tracking-[0.1em] text-[var(--ink-3)] uppercase hover:text-[var(--ink)]"
                >
                  {foldersOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                  Pastas & Controle
                </button>
              </div>
              {foldersOpen ? (
                <div className="space-y-1">{controlItems.map((item) => renderExpandedItem(item, true))}</div>
              ) : null}
            </div>
          </nav>
        )}
      </div>

      {/* Rodapé de usuário em clay unificado */}
      <div
        className={`relative shrink-0 ${expanded ? 'mt-3 pt-2' : 'flex items-center md:w-full md:flex-col'}`}
        ref={menuRef}
      >
        {expanded ? (
          <button
            type="button"
            onClick={() => setUserMenuOpen((v) => !v)}
            aria-expanded={userMenuOpen}
            className="clay-nav-active-pill pressable flex w-full items-center justify-between gap-2 rounded-2xl p-2.5"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="tactile-circle-btn grid h-8 w-8 shrink-0 place-items-center rounded-full text-[11px] font-bold text-[var(--ink)]">
                {initials(user.nome)}
              </span>
              <span className="min-w-0 text-left leading-tight">
                <span className="block truncate text-xs font-semibold text-[var(--ink)]">{user.nome}</span>
                <span className="block truncate text-[11px] text-[var(--ink-3)]">{PERFIS[user.perfil].nome}</span>
              </span>
            </span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--ink-3)]" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setUserMenuOpen((v) => !v)}
            aria-label={user.nome}
            aria-expanded={userMenuOpen}
            title={`${user.nome} · ${PERFIS[user.perfil].nome}`}
            className="tactile-circle-btn grid h-9 w-9 place-items-center rounded-full text-[11px] font-bold tracking-tight text-[var(--ink)]"
          >
            {initials(user.nome)}
          </button>
        )}
        {userPopover}
      </div>
    </aside>
  );
};
