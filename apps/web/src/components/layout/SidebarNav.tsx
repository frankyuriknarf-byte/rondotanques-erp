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
import { GlassView } from '../ui/ExpoGlass.js';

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
    : { type: 'spring' as const, duration: 0.3, bounce: 0.14 };

  useEffect(() => {
    if (expanded) setRailWarm(false);
  }, [expanded]);

  useEffect(() => {
    return () => {
      if (warmTimerRef.current !== null) window.clearTimeout(warmTimerRef.current);
    };
  }, []);

  const handleRailEnter = () => {
    if (warmTimerRef.current !== null) {
      window.clearTimeout(warmTimerRef.current);
    }
    warmTimerRef.current = window.setTimeout(() => {
      setRailWarm(true);
      warmTimerRef.current = null;
    }, 290);
  };

  const handleRailLeave = () => {
    if (warmTimerRef.current !== null) {
      window.clearTimeout(warmTimerRef.current);
      warmTimerRef.current = null;
    }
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
      className={`ui-glass-popover expo-glass absolute z-50 w-60 max-w-[calc(100vw-1.5rem)] rounded-2xl p-2 text-[var(--ink)] ${
        expanded
          ? 'bottom-full left-0 mb-2 [transform-origin:bottom_left]'
          : 'top-full right-0 mt-2 [transform-origin:top_right] md:top-auto md:right-auto md:bottom-full md:left-0 md:mt-0 md:mb-2 md:[transform-origin:bottom_left]'
      }`}
    >
      <div className="border-b border-[var(--line)] px-2.5 py-2">
        <div className="text-xs font-semibold text-[var(--ink)]">{user.nome}</div>
        <div className="text-[11px] text-[var(--ink-3)]">
          {PERFIS[user.perfil].nome} · Sessão autenticada
        </div>
      </div>
      <div className="mt-1 space-y-1">
        {user.perfil === 'admin' ? (
          <button
            type="button"
            onClick={() => {
              setUserMenuOpen(false);
              onSelectTab('ajustes');
            }}
            className="pressable flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs text-[var(--ink)] hover:bg-[var(--ink)]/5"
          >
            <span>Gerenciar usuários e senhas</span>
            <span className="text-[10px] text-[var(--ink-3)]">Ajustes</span>
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => {
            setUserMenuOpen(false);
            onLogout();
          }}
          className="pressable flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-[var(--red)] hover:bg-[var(--red-soft)]"
        >
          <LogOut className="h-3.5 w-3.5" />
          Bloquear / Sair
        </button>
      </div>
    </div>
  ) : null;

  /* =====================================================================
     MODO RETRAÍDO = BARRA LATERAL PRETA COM BOTÕES INTERATIVOS (conforme vídeo)
     ===================================================================== */
  if (!expanded) {
    return (
      <aside
        data-sidebar-state="collapsed"
        aria-label="Barra lateral retraída"
        style={{ backgroundColor: 'var(--rail-bg)' }}
        className="sidebar-shell relative z-30 flex shrink-0 flex-row items-center justify-between gap-2 rounded-t-[20px] border-b border-[var(--rail-border)] bg-[#111214] px-3 py-2 text-[var(--rail-ink)] sm:rounded-t-[24px] sm:py-2.5 md:w-[68px] md:flex-col md:rounded-t-none md:rounded-l-[24px] md:border-r md:border-b-0 md:px-2 md:py-4"
      >
        <div className="flex min-w-0 flex-1 flex-row items-center gap-2 md:w-full md:flex-none md:flex-col">
          {/* Botão expandir + logo */}
          <div className="flex shrink-0 items-center gap-2 md:w-full md:flex-col md:gap-2">
            <GlassView
              glassEffectStyle="dark"
              onClick={onToggleExpand}
              aria-label="Expandir barra lateral"
              aria-expanded={false}
              title="Expandir barra lateral"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-white"
            >
              <PanelLeftOpen className="h-4 w-4 text-[var(--lime)]" />
            </GlassView>

            <button
              type="button"
              onClick={() => onSelectTab('overview')}
              aria-label={`${companyName} · Visão Geral`}
              title={`${companyName} · Visão Geral`}
              className="pressable flex min-w-0 items-center gap-2 rounded-xl text-left md:grid md:h-8 md:w-8 md:place-items-center md:border md:border-white/10 md:bg-white/5"
            >
              <svg className="h-4 w-4 shrink-0" viewBox={ORBITAL_EMBLEM_VIEWBOX} aria-hidden="true">
                {ORBITAL_EMBLEM_PATH_DS.map((d, idx) => (
                  <path key={idx} d={d} fill="#C4F73A" />
                ))}
              </svg>
              <span className="truncate text-xs font-bold tracking-tight text-white md:hidden">
                {companyName}
              </span>
            </button>
          </div>

          <div className="hidden h-px w-8 bg-white/12 md:block" />

          {/* Navegação principal em barra preta (iPad 810px+ e Desktop: rail vertical; iPhone usa dock inferior) */}
          <nav
            aria-label="Navegação principal"
            onMouseEnter={handleRailEnter}
            onMouseLeave={handleRailLeave}
            className="hidden md:flex md:w-full md:flex-col md:items-center md:gap-1"
          >
            {visibleNav.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              const showPipe = item.id === 'kanban' && counts.quotes > 0;
              return (
                <div key={item.id} className="group/rail relative flex w-full items-center justify-center">
                  {active ? (
                    <motion.span
                      layoutId="rail-nav-active-bar"
                      transition={springNav}
                      aria-hidden="true"
                      className="hidden h-5 w-[3px] rounded-full bg-[var(--lime)] md:absolute md:left-0 md:block"
                    />
                  ) : null}
                  <button
                    type="button"
                    onClick={() => onSelectTab(item.id)}
                    aria-label={item.label}
                    aria-current={active ? 'page' : undefined}
                    className={`pressable relative grid h-10 w-10 place-items-center rounded-xl transition-colors duration-150 ${
                      active
                        ? 'text-[var(--lime)]'
                        : 'text-white/65 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {active ? (
                      <motion.span
                        layoutId="rail-nav-active-bg"
                        transition={springNav}
                        aria-hidden="true"
                        className="expo-glass-dark absolute inset-0 rounded-xl"
                      />
                    ) : null}
                    <Icon className="relative z-10 h-4 w-4" />
                    {showPipe ? (
                      <span className="num absolute -top-1 -right-1 z-20 grid h-4 min-w-4 place-items-center rounded-full bg-[var(--lime)] px-1 text-[9px] font-bold text-[var(--lime-ink)]">
                        {counts.quotes}
                      </span>
                    ) : null}
                  </button>

                  <span
                    aria-hidden="true"
                    data-instant={railWarm ? 'true' : 'false'}
                    className="rail-tooltip pointer-events-none absolute left-full z-40 ml-2.5 hidden rounded-xl border border-white/15 bg-[#16181C] px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap text-white shadow-lg lg:block"
                  >
                    {item.label}
                  </span>
                </div>
              );
            })}
          </nav>

          {/* Marca vertical monocromática na barra preta */}
          <div className="my-2 hidden flex-col items-center lg:flex">
            <button
              type="button"
              onClick={() => onSelectTab('overview')}
              aria-label={`${companyName} · Visão Geral`}
              title={`${companyName} · Visão Geral`}
              className="rail-brand-vertical cursor-pointer [writing-mode:vertical-rl] rotate-180 text-[8px] font-semibold tracking-[0.2em] uppercase"
            >
              {companyName.toUpperCase()}
            </button>
          </div>
        </div>

        {/* Rodapé da barra preta: apenas o menu do usuário */}
        <div className="flex shrink-0 flex-row items-center gap-1.5 md:w-full md:flex-col">
          <div className="relative" ref={menuRef}>
            <GlassView
              glassEffectStyle="dark"
              onClick={() => setUserMenuOpen((v) => !v)}
              aria-label={user.nome}
              aria-expanded={userMenuOpen}
              title={`${user.nome} · ${PERFIS[user.perfil].nome}`}
              className="grid h-9 w-9 place-items-center rounded-full text-xs font-bold text-[var(--lime)]"
            >
              {initials(user.nome)}
            </GlassView>
            {userPopover}
          </div>
        </div>
      </aside>
    );
  }

  /* =====================================================================
     MODO EXPANDIDO = RAIL INVERTIDO ESTREITO + SIDEBAR MULLION (Vídeo 1)
     ===================================================================== */
  return (
    <aside
      data-sidebar-state="expanded"
      aria-label="Barra lateral expandida"
      className="sidebar-shell relative z-30 flex shrink-0 flex-col overflow-visible rounded-t-[20px] border-b border-[var(--line)] bg-white text-[var(--ink)] sm:rounded-t-[24px] md:flex-row md:rounded-t-none md:rounded-l-[24px] md:border-r md:border-b-0"
    >
      {/* Rail estreito de ícones com contraste invertido (assinatura Mullion Neo-Industrial) */}
      <div
        aria-hidden="true"
        className="hidden w-[52px] shrink-0 flex-col items-center justify-between border-r border-[var(--rail-border)] bg-[var(--rail-bg)] py-4 text-[var(--rail-ink)] lg:flex lg:rounded-l-[24px]"
      >
        <div className="flex flex-col items-center gap-3">
          <button
            type="button"
            tabIndex={-1}
            onClick={() => onSelectTab('overview')}
            className="pressable grid h-9 w-9 place-items-center rounded-xl border border-white/10 bg-white/5"
          >
            <svg className="h-4.5 w-4.5" viewBox={ORBITAL_EMBLEM_VIEWBOX} aria-hidden="true">
              {ORBITAL_EMBLEM_PATH_DS.map((d, idx) => (
                <path key={idx} d={d} fill="var(--accent)" />
              ))}
            </svg>
          </button>
          <div className="h-px w-6 bg-white/10" />
          <div className="flex flex-col items-center gap-1.5">
            {visibleNav.slice(0, 6).map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  tabIndex={-1}
                  onClick={() => onSelectTab(item.id)}
                  title={item.label}
                  className={`pressable relative grid h-8 w-8 place-items-center rounded-lg ${
                    active
                      ? 'bg-white/12 text-[var(--accent)]'
                      : 'text-white/50 hover:bg-white/8 hover:text-white'
                  }`}
                >
                  {active ? (
                    <span className="absolute -left-[10px] h-4 w-[3px] rounded-full bg-[var(--accent)]" />
                  ) : null}
                  <Icon className="h-4 w-4" />
                </button>
              );
            })}
          </div>
        </div>

        <span className="grid h-7 w-7 place-items-center rounded-full border border-white/15 bg-white/8 text-[10px] font-bold text-[var(--accent)]">
          {initials(user.nome)}
        </span>
      </div>

      {/* Painel lateral colapsável com navegação completa */}
      <div className="flex flex-1 flex-col justify-between p-3.5 lg:w-[232px] lg:p-4">
      <div className="space-y-4">
        {/* Topo da barra: marca + botão retrair */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onSelectTab('overview')}
            className="pressable flex min-w-0 items-center gap-2.5 text-left"
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--ink)] shadow-sm lg:hidden">
              <svg className="h-4.5 w-4.5" viewBox={ORBITAL_EMBLEM_VIEWBOX} aria-hidden="true">
                {ORBITAL_EMBLEM_PATH_DS.map((d, idx) => (
                  <path key={idx} d={d} fill="var(--accent)" />
                ))}
              </svg>
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-bold tracking-tight text-[var(--ink)]">
                {companyName}
              </span>
              <span className="block text-[11px] font-medium text-[var(--ink-3)]">
                Painel operacional
              </span>
            </span>
          </button>

          <GlassView
            glassEffectStyle="regular"
            onClick={onToggleExpand}
            aria-label="Retrair barra lateral"
            aria-expanded={true}
            title="Retrair para barra preta"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-xl text-[var(--ink-2)] hover:text-[var(--ink)]"
          >
            <PanelLeftClose className="h-4 w-4" />
          </GlassView>
        </div>

        {/* Busca rápida (Ctrl+K) fica somente na faixa superior — sem duplicidade */}

        {/* Navegação principal estruturada igual ao Mullion Dashboard Kit */}
        <nav aria-label="Navegação principal" className="space-y-4">
          <div>
            <div className="mb-1.5 px-2.5 text-xs font-semibold tracking-[0.1em] text-[var(--ink-3)] uppercase">
              Operações
            </div>
            <div className="space-y-1">
              {workspaceItems.map((item) => {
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
                    className={`pressable relative flex h-10 w-full items-center justify-between rounded-[12px] px-3 text-[12.5px] transition-colors duration-150 ${
                      active
                        ? 'font-semibold text-[var(--ink)]'
                        : 'font-medium text-[var(--ink-2)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]'
                    }`}
                  >
                    {active ? (
                      <motion.span
                        layoutId="sidebar-nav-active-bg"
                        transition={springNav}
                        aria-hidden="true"
                        className="liquid-glass-nav-pill absolute inset-0 rounded-[12px]"
                      />
                    ) : null}
                    <span className="relative z-10 flex items-center gap-2.5">
                      <Icon className={`h-4 w-4 ${active ? 'text-[var(--ink)]' : 'text-[var(--ink-3)]'}`} />
                      <span>{item.label}</span>
                    </span>
                    <span className="relative z-10 flex items-center gap-1.5">
                      {item.id === 'kanban' && counts.quotes > 0 ? (
                        <span className="expo-glass-lime num grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[10px] font-bold">
                          {counts.quotes}
                        </span>
                      ) : null}
                      {count !== null ? (
                        <span className="num text-xs font-medium text-[var(--ink-3)]">{count}</span>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border-t border-[var(--line)] pt-3">
            <div className="mb-1.5 px-2.5 text-xs font-semibold tracking-[0.1em] text-[var(--ink-3)] uppercase">
              Fluxo de trabalhos
            </div>
            <div className="space-y-0.5 text-xs">
              {canViewAlmox ? (
                <button
                  type="button"
                  onClick={() => onSelectTab('almox')}
                  className="pressable flex h-8 w-full items-center justify-between rounded-xl px-2.5 text-[var(--ink-2)] hover:bg-[#F5F6F8] hover:text-[var(--ink)]"
                >
                  <span className="flex items-center gap-2.5">
                    <span className="h-2.5 w-2.5 rounded-full border-2 border-[var(--amber)] bg-[var(--amber-soft)]" />
                    <span>Reposição de estoque</span>
                  </span>
                  <span className="num text-xs font-medium text-[var(--ink-3)]">{counts.lowStock}</span>
                </button>
              ) : null}
              {canViewFinanceiro ? (
                <button
                  type="button"
                  onClick={() => onSelectTab('financeiro')}
                  className="pressable flex h-8 w-full items-center justify-between rounded-xl px-2.5 text-[var(--ink-2)] hover:bg-[#F5F6F8] hover:text-[var(--ink)]"
                >
                  <span className="flex items-center gap-2.5">
                    <span className="h-2.5 w-2.5 rounded-full border-2 border-[var(--lime-strong)] bg-[var(--lime-soft)]" />
                    <span>A receber em aberto</span>
                  </span>
                  <span className="num text-xs font-medium text-[var(--ink-3)]">{counts.receivableOpen}</span>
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
                className="pressable inline-flex items-center gap-1 text-xs font-semibold tracking-[0.1em] text-[var(--ink-3)] uppercase hover:text-[var(--ink)]"
              >
                {foldersOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                Pastas & Controle
              </button>
            </div>
            {foldersOpen ? (
              <div className="space-y-1">
                {controlItems.map((item) => {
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
                      className={`pressable relative flex h-9 w-full items-center justify-between rounded-[12px] px-3 text-[12px] transition-colors duration-150 ${
                        active
                          ? 'font-semibold text-[var(--ink)]'
                          : 'font-medium text-[var(--ink-2)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]'
                      }`}
                    >
                      {active ? (
                        <motion.span
                          layoutId="sidebar-nav-active-bg"
                          transition={springNav}
                          aria-hidden="true"
                          className="liquid-glass-nav-pill absolute inset-0 rounded-[12px]"
                        />
                      ) : null}
                      <span className="relative z-10 flex items-center gap-2.5">
                        <Icon className={`h-3.5 w-3.5 ${active ? 'text-[var(--ink)]' : 'text-[var(--ink-3)]'}`} />
                        <span>{item.label}</span>
                      </span>
                      {count !== null ? (
                        <span className="num relative z-10 text-xs font-medium text-[var(--ink-3)]">{count}</span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        </nav>
      </div>

      {/* Card de usuário fixo no rodapé (conforme vídeo Mullion) */}
      <div className="relative mt-4 pt-2" ref={menuRef}>
        <button
          type="button"
          onClick={() => setUserMenuOpen((v) => !v)}
          aria-expanded={userMenuOpen}
          className="pressable flex w-full items-center justify-between gap-2 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-2.5 hover:border-[var(--line-strong)]"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--rail-bg)] text-xs font-bold text-[var(--accent)]">
              {initials(user.nome)}
            </span>
            <span className="min-w-0 text-left leading-tight">
              <span className="block truncate text-xs font-semibold text-[var(--ink)]">{user.nome}</span>
              <span className="block truncate text-xs text-[var(--ink-3)]">{PERFIS[user.perfil].nome}</span>
            </span>
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--ink-3)]" />
        </button>
        {userPopover}
      </div>
      </div>
    </aside>
  );
};
