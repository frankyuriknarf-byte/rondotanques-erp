import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  Bell,
  Calculator,
  Cloud,
  CloudOff,
  DollarSign,
  FileSpreadsheet,
  Kanban,
  LayoutDashboard,
  MoreHorizontal,
  Package,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { verifyAuditChain } from '../../domain/audit.js';
import { PERFIS } from '../../domain/constants.js';
import { effectiveMaterialMinStock, isOrderActive, isOrderParked, materialSaldo } from '../../domain/calc.js';
import { todayIso } from '../../domain/dates.js';
import { useErp } from '../../store/erpStore.js';
import { getCloudDirty, getStoredCloudRev } from '../../store/cloudSync.js';
import { BrandWordmark } from '../common/BrandWordmark.js';
import { CreatorSignature } from '../common/CreatorSignature.js';
import { TactileCalculatorModal } from '../common/TactileCalculatorModal.js';
import { GlassContainer, GlassView } from '../ui/ExpoGlass.js';
import { SidebarNav, type SidebarNavItem, type SidebarQuickSummary } from './SidebarNav.js';
import { ThemeSwitcher } from './ThemeSwitcher.js';

export const NAV_ITEMS: readonly SidebarNavItem[] = [
  { id: 'overview', label: 'Visão Geral', group: 'workspace', icon: LayoutDashboard },
  { id: 'kanban', label: 'Fluxo', group: 'workspace', icon: Kanban },
  { id: 'financeiro', label: 'Financeiro', group: 'workspace', icon: DollarSign },
  { id: 'clientes', label: 'Clientes', group: 'controle', icon: Users },
  { id: 'almox', label: 'Almoxarifado', group: 'controle', icon: Package },
  { id: 'relatorios', label: 'Relatórios', group: 'controle', icon: FileSpreadsheet },
  { id: 'auditoria', label: 'Auditoria', group: 'controle', icon: ShieldCheck },
  { id: 'ajustes', label: 'Ajustes', group: 'controle', icon: Settings },
];

interface AppShellProps {
  activeTab: string;
  onSelectTab: (tab: string) => void;
  onOpenSearch: () => void;
  onNewQuote: () => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeTab,
  onSelectTab,
  onOpenSearch,
  onNewQuote,
  children,
}) => {
  const { db, user, users, authUsers, alerts, logout, syncStatus, lastSyncedAt, syncNow } = useErp();
  const reduceMotion = useReducedMotion();
  const springTab = reduceMotion
    ? { duration: 0 }
    : { type: 'spring' as const, duration: 0.26, bounce: 0.14 };
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [calcOpen, setCalcOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const handleSelectTab = (tab: string) => {
    onSelectTab(tab);
    setMobileMoreOpen(false);
  };

  const allowedMods = PERFIS[user.perfil].mods;
  const visibleNav = NAV_ITEMS.filter((item) => allowedMods === '*' || allowedMods.includes(item.id));

  const counts = useMemo(
    () => ({
      activeOrders: db.pedidos.filter(isOrderActive).length,
      quotes: db.pedidos.filter((p) => p.fase === 'orcamento' && !isOrderParked(p, db)).length,
      inProd: db.pedidos.filter((p) => p.fase === 'producao' || p.fase === 'qualidade').length,
      lowStock: db.materiais.filter((m) => {
        if (m.inativo) return false;
        const min = effectiveMaterialMinStock(m);
        return min > 0 && materialSaldo(db, m.id) < min;
      }).length,
      alertCount: alerts.filter((a) => a.sev !== 'info').length,
      criticalCount: alerts.filter((a) => a.sev === 'critico').length,
      clients: db.clientes.length,
      materials: db.materiais.filter((m) => !m.inativo).length,
      receivableOpen: db.financeiro.filter((f) => f.tipo === 'receber' && !f.pago && !f.cancelado).length,
      auditCount: db.audit.length,
    }),
    [alerts, db],
  );

  const quickSummary = useMemo<SidebarQuickSummary>(() => {
    const today = todayIso();
    const chain = verifyAuditChain(db);
    const financeOverdueCount = db.financeiro.filter(
      (f) => !f.pago && !f.cancelado && Boolean(f.vencimento) && f.vencimento.slice(0, 10) < today,
    ).length;
    const financePayableOpenCount = db.financeiro.filter(
      (f) => f.tipo === 'pagar' && !f.pago && !f.cancelado,
    ).length;
    const usersPendingCount = authUsers.filter(
      (u) =>
        u.ativo &&
        (u.senhaAtualizadaEm === null ||
          u.senhaAtualizadaEm === undefined ||
          (u.criadoEm !== undefined && u.senhaAtualizadaEm <= u.criadoEm) ||
          u.recoveryKeyIssuedAt === null ||
          u.recoveryKeyIssuedAt === undefined),
    ).length;
    const clientsIncompleteCount = db.clientes.filter(
      (c) => !c.inativo && (!c.doc.trim() || !c.endereco.trim()),
    ).length;
    return {
      financeOverdueCount,
      financePayableOpenCount,
      financeReceivableOpenCount: counts.receivableOpen,
      auditIntegrityOk: chain.ok,
      auditAlertCount: counts.criticalCount,
      usersPendingCount,
      clientsIncompleteCount,
      lowStockCount: counts.lowStock,
      quotesCount: counts.quotes,
      inProdCount: counts.inProd,
    };
  }, [authUsers, counts, db]);

  useEffect(() => {
    if (!userMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[data-idle-lock]') !== null) return;
      if (e.key === 'Escape') setUserMenuOpen(false);
    };
    window.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [userMenuOpen]);

  const activeNavMeta = NAV_ITEMS.find((n) => n.id === activeTab);
  const hasMobileOverflow = visibleNav.length > 5;
  const mobilePrimaryNav = hasMobileOverflow ? visibleNav.slice(0, 4) : visibleNav;
  const mobileOverflowNav = hasMobileOverflow ? visibleNav.slice(4) : [];
  const isDirty = getCloudDirty();
  const cloudRev = getStoredCloudRev();
  const syncLabel =
    syncStatus === 'syncing'
      ? 'Sincronizando'
      : syncStatus === 'error'
        ? 'Erro sync'
        : isDirty
          ? 'Pendente'
          : syncStatus === 'offline'
            ? 'Offline'
            : syncStatus === 'synced'
              ? cloudRev > 0
                ? `Nuvem · r${cloudRev}`
                : 'Nuvem'
              : 'Local (entrar p/ nuvem)';
  const syncTitle =
    syncStatus === 'idle'
      ? 'Modo local — entre com sua conta da nuvem para sincronizar automaticamente entre dispositivos'
      : isDirty && syncStatus !== 'syncing'
        ? 'Alterações locais aguardando envio para a nuvem — clique para sincronizar agora'
        : syncStatus === 'offline'
          ? 'Sem conexão — alterações ficam salvas localmente e serão enviadas quando voltar à internet'
          : lastSyncedAt
            ? `Sincronizado às ${new Date(lastSyncedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })} — clique para atualizar`
            : 'Clique para sincronizar com a nuvem';

  return (
    <div className="safe-area-shell studio-canvas min-h-[100dvh] w-full sm:p-2">
      <div
        data-testid="erp-adaptive-shell"
        className="flex min-h-[calc(100dvh-0.75rem)] w-full flex-col gap-0 rounded-[20px] sm:min-h-[calc(100dvh-1rem)] sm:rounded-[26px] md:h-[calc(100dvh-1rem)] md:flex-row md:overflow-hidden"
      >
        {/* Barra lateral fixa slim One Clay */}
        <SidebarNav
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          visibleNav={visibleNav}
          counts={counts}
          quickSummary={quickSummary}
          companyName={db.config.empresa}
          user={user}
          onLogout={logout}
          userMenuOpen={userMenuOpen}
          setUserMenuOpen={setUserMenuOpen}
          menuRef={menuRef}
        />

        {/* Área principal Workspace Studio com cabeçalho limpo */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 sm:px-5">
            <div className="flex min-w-0 flex-wrap items-center gap-2.5 text-xs">
              <button
                type="button"
                data-testid="header-brand-wordmark"
                onClick={() => onSelectTab('overview')}
                aria-label={`${db.config.empresa} · Visão Geral`}
                title={`${db.config.empresa} · Visão Geral`}
                className="brand-wordmark-trigger pressable hidden shrink-0 items-center rounded-xl py-0.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] md:inline-flex"
              >
                <BrandWordmark companyName={db.config.empresa} variant="desktop" />
              </button>
              <span className="hidden h-6 items-center rounded-full border border-[var(--line)] bg-[var(--surface)]/85 px-2.5 text-[11px] font-semibold tracking-tight whitespace-nowrap text-[var(--ink-2)] md:inline-flex">
                {activeNavMeta?.label ?? (activeTab === 'alertas' ? 'Alertas' : 'Gestão')}
              </span>
              <span className="text-[15px] font-bold tracking-[-0.02em] text-[var(--ink)] md:hidden">
                {activeNavMeta?.label ?? (activeTab === 'alertas' ? 'Alertas' : 'Gestão')}
              </span>
              <button
                type="button"
                onClick={() => void syncNow()}
                title={syncTitle}
                aria-label={`Status de sincronização: ${syncLabel}`}
                className={`pressable inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[10.5px] font-semibold whitespace-nowrap transition-colors ${
                  syncStatus === 'syncing'
                    ? 'border-[var(--line-strong)] bg-[var(--surface)] text-[var(--ink)]'
                    : syncStatus === 'error'
                      ? 'border-[var(--red)]/40 bg-[var(--red-soft)] text-[var(--red-ink)]'
                      : isDirty
                        ? 'border-amber-600/45 bg-amber-500/15 text-[var(--ink)]'
                        : syncStatus === 'offline'
                          ? 'border-[var(--red)]/30 bg-[var(--surface-muted)] text-[var(--ink-2)]'
                          : syncStatus === 'synced'
                            ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent-text)]'
                            : 'border-[var(--line)] bg-[var(--surface-muted)] text-[var(--ink-3)]'
                }`}
              >
                {syncStatus === 'syncing' ? (
                  <RefreshCw className="h-3 w-3 animate-spin motion-reduce:animate-none" />
                ) : syncStatus === 'offline' || syncStatus === 'error' ? (
                  <CloudOff className="h-3 w-3" />
                ) : (
                  <Cloud className="h-3 w-3" />
                )}
                <span className="hidden sm:inline">{syncLabel}</span>
              </button>
            </div>

            {/* Grupo focal com Expo Glass Container + Theme/Accent Switcher + Calculadora rápida */}
            <div className="flex max-w-full flex-wrap items-center justify-end gap-1.5 sm:gap-2">
              <ThemeSwitcher />

              <button
                type="button"
                data-testid="header-quick-calc-btn"
                aria-label="Abrir calculadora"
                title="Calculadora rápida"
                onClick={() => setCalcOpen(true)}
                className="tactile-circle-btn pressable grid h-8 w-8 shrink-0 place-items-center rounded-full"
              >
                <Calculator className="h-3.5 w-3.5" />
              </button>

              <GlassContainer spacing="tight" className="inline-flex">
                <GlassView
                  glassEffectStyle="none"
                  onClick={onOpenSearch}
                  aria-label="Rastrear pedido, placa ou cliente"
                  title="Rastrear pedido, placa ou cliente (Ctrl+K)"
                  className="search-pill-well inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-[var(--ink-2)] hover:text-[var(--ink)] sm:px-3"
                >
                  <Search className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Rastrear</span>
                  <kbd className="hidden rounded bg-[var(--ink)]/7 px-1.5 py-0.5 font-sans text-xs font-semibold text-[var(--ink-3)] md:inline">
                    Ctrl+K
                  </kbd>
                </GlassView>

                <GlassView
                  glassEffectStyle="none"
                  onClick={() => onSelectTab('alertas')}
                  aria-label={`Notificações: ${counts.alertCount}`}
                  className={`inline-flex h-7 items-center gap-1 rounded-full px-2 ${
                    counts.criticalCount > 0 ? 'text-[var(--red)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                  }`}
                >
                  <Bell className="h-3.5 w-3.5 shrink-0" />
                  {counts.alertCount > 0 ? (
                    <span
                      className={`num grid h-5 min-w-5 place-items-center rounded-full px-1 text-xs leading-none font-bold ${
                        counts.criticalCount > 0
                          ? 'bg-[var(--red)] text-white'
                          : 'bg-[var(--lime)] text-[var(--lime-ink)]'
                      }`}
                    >
                      {counts.alertCount > 99 ? '99+' : counts.alertCount}
                    </span>
                  ) : null}
                </GlassView>
              </GlassContainer>

              <div className="hidden items-center -space-x-1.5 xl:flex" aria-hidden="true">
                {users.slice(0, 3).map((u) => (
                  <span
                    key={u.id}
                    title={u.nome}
                    className="grid h-7 w-7 place-items-center rounded-full border-2 border-[var(--bg-canvas)] bg-[var(--surface-subtle)] text-xs font-bold text-[var(--ink)]"
                  >
                    {u.nome.slice(0, 2).toUpperCase()}
                  </span>
                ))}
              </div>

              <button
                type="button"
                onClick={onNewQuote}
                aria-label="Novo orçamento"
                className="clay-nav-active-pill pressable inline-flex h-9 items-center gap-2 rounded-full pr-3.5 pl-1.5 text-xs font-semibold whitespace-nowrap text-[var(--ink)] sm:pr-4"
              >
                <span className="clay-cta-circle grid h-6.5 w-6.5 shrink-0 place-items-center rounded-full">
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                </span>
                <span className="sm:hidden">Novo</span>
                <span className="hidden sm:inline">Novo orçamento</span>
              </button>
            </div>
          </header>

          <main className="@container/main ios-scroll min-h-0 min-w-0 flex-1 overflow-y-auto px-3.5 pt-1 pb-32 [scrollbar-gutter:stable] sm:px-5 sm:pt-1.5 md:flex md:flex-col md:pb-24">
            <div className="pointer-events-none mb-1 flex shrink-0 justify-end">
              <CreatorSignature testId="app-creator-top-right" className="text-[11px] opacity-60" />
            </div>
            <motion.div
              key={activeTab}
              initial={reduceMotion ? false : { opacity: 0.88, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
              className="md:min-h-0 md:flex-1"
            >
              {children}
            </motion.div>
            <footer className="mt-4 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--line)]/55 pt-2 pb-1 text-[10.5px] text-[var(--ink-3)] opacity-70 md:mt-2">
              <span className="truncate">{db.config.empresa} · {db.config.cidade}</span>
              <CreatorSignature prefix="Sistema por" testId="app-creator-footer" />
            </footer>
          </main>
        </div>
      </div>

      {/* Folha inferior iOS com módulos adicionais quando houver mais de 5 abas permitidas */}
      {mobileMoreOpen && hasMobileOverflow ? (
        <div
          className="fixed inset-0 z-50 flex items-end bg-black/35 backdrop-blur-[3px] md:hidden"
          onClick={() => setMobileMoreOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Mais módulos"
        >
          <div
            className="mobile-bottom-dock w-full rounded-t-[24px] border-t border-[var(--line)] bg-[var(--surface)] px-4 pt-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--ink)]/15" />
            <div className="mb-3 flex items-center justify-between">
              <div>
                <div className="text-sm font-semibold text-[var(--ink)]">Módulos adicionais</div>
                <div className="text-[11px] text-[var(--ink-3)]">
                  {user.nome} · {PERFIS[user.perfil].nome}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                aria-label="Fechar menu"
                className="pressable grid h-9 w-9 place-items-center rounded-full bg-[var(--surface-muted)] text-[var(--ink-2)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 pb-2">
              {mobileOverflowNav.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectTab(item.id)}
                    className={`pressable flex min-h-[48px] items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-left text-xs font-semibold ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink)]'
                        : 'border-[var(--line)] bg-[var(--surface-muted)] text-[var(--ink-2)]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      {/* Barra inferior tátil flutuante em Liquid Glass para iPhone/Android (< 768px) com bolha deslizante */}
      <nav
        aria-label="Navegação móvel"
        data-testid="mobile-bottom-dock"
        className="liquid-glass-dock fixed inset-x-3 bottom-[max(0.5rem,env(safe-area-inset-bottom))] z-40 flex items-center justify-around rounded-[26px] px-1.5 py-1.5 md:hidden"
      >
        {mobilePrimaryNav.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-label={`Móvel: ${item.label}`}
              onClick={() => handleSelectTab(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`pressable relative flex min-h-[44px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl px-1 py-1 text-[10px] font-semibold transition-colors duration-150 ${
                active ? 'text-[var(--ink)]' : 'text-[var(--ink-3)]'
              }`}
            >
              <span className="relative grid h-7 w-11 place-items-center rounded-full">
                {active && !mobileMoreOpen ? (
                  <motion.span
                    layoutId="mobile-dock-active-pill"
                    transition={springTab}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-full bg-[var(--ink)] shadow-[0_4px_12px_-4px_rgba(0,0,0,0.4)]"
                  />
                ) : null}
                <Icon
                  className={`relative z-10 h-4 w-4 transition-transform duration-150 motion-reduce:transition-none ${
                    active && !mobileMoreOpen ? 'scale-105 text-[var(--accent-ink)]' : ''
                  }`}
                />
              </span>
              <span className="relative z-10 truncate">{item.label.split(' ')[0]}</span>
            </button>
          );
        })}
        {hasMobileOverflow ? (
          <button
            type="button"
            aria-label="Móvel: Mais módulos"
            aria-expanded={mobileMoreOpen}
            onClick={() => setMobileMoreOpen((v) => !v)}
            className={`pressable relative flex min-h-[44px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl px-1 py-1 text-[10px] font-semibold transition-colors duration-150 ${
              mobileOverflowNav.some((i) => i.id === activeTab) || mobileMoreOpen
                ? 'text-[var(--ink)]'
                : 'text-[var(--ink-3)]'
            }`}
          >
            <span className="relative grid h-7 w-11 place-items-center rounded-full">
              {mobileOverflowNav.some((i) => i.id === activeTab) || mobileMoreOpen ? (
                <motion.span
                  layoutId="mobile-dock-active-pill"
                  transition={springTab}
                  aria-hidden="true"
                  className="absolute inset-0 rounded-full bg-[var(--ink)] shadow-[0_4px_12px_-4px_rgba(0,0,0,0.4)]"
                />
              ) : null}
              <MoreHorizontal
                className={`relative z-10 h-4 w-4 ${
                  mobileOverflowNav.some((i) => i.id === activeTab) || mobileMoreOpen
                    ? 'text-[var(--accent-ink)]'
                    : ''
                }`}
              />
            </span>
            <span className="relative z-10 truncate">Mais</span>
          </button>
        ) : null}
      </nav>
      <TactileCalculatorModal
        open={calcOpen}
        onClose={() => setCalcOpen(false)}
        placement="top-right"
      />
    </div>
  );
};
