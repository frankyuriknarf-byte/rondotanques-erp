import React, { useCallback, useEffect, useState } from 'react';
import { DEFAULT_IDLE_LOCK_MINUTES, PERFIS } from './domain/constants.js';
import { appendAudit } from './domain/audit.js';
import { reportRuntimeError } from './services/errorMonitor.js';
import { ErpProvider, useErp } from './store/erpStore.js';
import { getCloudDirty, getCloudToken } from './store/cloudSync.js';
import { SCHEMA_VERSION, STORAGE_KEY } from './store/persistence.js';
import { useAutoBackupScheduler } from './store/useAutoBackup.js';
import { persistIdleLock, readPersistedIdleLock, useIdleLock } from './store/useIdleLock.js';
import { useTheme } from './store/useTheme.js';
import { ContextMenuProvider } from './components/common/ContextMenu.js';
import { IdleLockOverlay } from './components/auth/IdleLockOverlay.js';
import { AppShell } from './components/layout/AppShell.js';
import { CommandPalette } from './components/ui/CommandPalette.js';
import { RadialCommandHub } from './components/navigation/RadialCommandHub.js';
import { AdaptiveCalendar } from './components/ui/AdaptiveCalendar.js';
import { Modal } from './components/ui/Overlays.js';
import { Toaster } from './components/ui/Toaster.js';
import { AuthGate } from './components/auth/AuthGate.js';
import { JobDrawer } from './components/orders/JobDrawer.js';
import { QuoteModal } from './components/orders/QuoteModal.js';
import { OverviewView } from './views/OverviewView.js';
import { KanbanView } from './views/KanbanView.js';
import { ClientsView } from './views/ClientsView.js';
import { InventoryView } from './views/InventoryView.js';
import { FinanceView } from './views/FinanceView.js';
import { ReportsView } from './views/ReportsView.js';
import { AlertsView, AuditView } from './views/AuditAndAlertsViews.js';
import { SettingsView } from './views/SettingsView.js';

export const ErpWorkspace: React.FC = () => {
  const { db, user, alerts, isAuthenticated, toasts, dismissToast, mutate, syncNow } = useErp();
  useTheme();
  const [activeTab, setActiveTab] = useState('overview');
  const [idleLocked, setIdleLocked] = useState<boolean>(() => readPersistedIdleLock());
  const [lockReason, setLockReason] = useState<'idle' | 'manual'>('idle');

  const buildSilentBackupJson = useCallback(
    () =>
      JSON.stringify({
        app: 'rondotanques-adesivos-erp',
        v: SCHEMA_VERSION,
        exportado: new Date().toISOString(),
        state: {
          ...db,
          config: { ...db.config, cpfApiToken: '' },
        },
      }),
    [db],
  );

  const handleAutoBackupDone = useCallback(
    (ts: number) => {
      mutate((draft) => {
        const cur = draft.config.autoBackup ?? { enabled: true, every: 24, unit: 'hours' as const, lastRunAt: null };
        draft.config.ultimoBackup = ts;
        draft.config.autoBackup = { ...cur, lastRunAt: ts };
      });
    },
    [mutate],
  );

  const handleCloudBackup = useCallback(async (): Promise<boolean> => {
    if (!getCloudToken()) return false;
    await syncNow();
    return !getCloudDirty();
  }, [syncNow]);

  const effectiveAutoBackup = db.config.autoBackup ?? {
    enabled: true,
    every: 24,
    unit: 'hours' as const,
    lastRunAt: db.config.ultimoBackup ?? null,
  };
  useAutoBackupScheduler(
    isAuthenticated && !idleLocked,
    effectiveAutoBackup,
    buildSilentBackupJson,
    handleAutoBackupDone,
    handleCloudBackup,
  );
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [quoteModalState, setQuoteModalState] = useState<{ open: boolean; orderId: string | null }>({
    open: false,
    orderId: null,
  });
  const [searchOpen, setSearchOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);

  // Garante acesso permitido já na primeira renderização ao trocar de perfil ou remover abas legadas
  const allowedMods = PERFIS[user.perfil].mods;
  const safeTab =
    activeTab !== 'documentos' && (allowedMods === '*' || allowedMods.includes(activeTab))
      ? activeTab
      : 'overview';

  useEffect(() => {
    if (safeTab !== activeTab) {
      setActiveTab('overview');
    }
  }, [activeTab, safeTab]);

  // Atalhos de teclado: Ctrl+K (busca global) e Ctrl+Alt+K (bloqueio manual imediato da tela)
  const lockManually = useCallback(() => {
    setLockReason('manual');
    setSearchOpen(false);
    setCalendarOpen(false);
    persistIdleLock(true);
    setIdleLocked(true);
    mutate((draft) => {
      appendAudit(
        draft,
        'BLOQUEIO_MANUAL',
        'usuario',
        user.codigo,
        `Tela bloqueada manualmente por ${user.nome} (Ctrl+Alt+K)`,
        user.nome,
      );
    });
  }, [mutate, user.codigo, user.nome]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isAuthenticated || idleLocked) return;
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k') return;
      if (e.altKey) {
        e.preventDefault();
        lockManually();
        return;
      }
      e.preventDefault();
      setSearchOpen((v) => !v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [idleLocked, isAuthenticated, lockManually]);

  // Bloqueio automático após 15 min sem interação (preserva abas, modais e rascunhos)
  const lockForInactivity = useCallback(() => {
    setLockReason('idle');
    persistIdleLock(true);
    setIdleLocked(true);
    mutate((draft) => {
      appendAudit(
        draft,
        'BLOQUEIO_INATIVIDADE',
        'usuario',
        user.codigo,
        `Sessão de ${user.nome} bloqueada após ${DEFAULT_IDLE_LOCK_MINUTES} min sem atividade`,
        user.nome,
      );
    });
  }, [mutate, user.codigo, user.nome]);
  useIdleLock(DEFAULT_IDLE_LOCK_MINUTES * 60 * 1000, isAuthenticated && !idleLocked, lockForInactivity);

  const unlockFromIdle = useCallback(
    (targetTab?: string) => {
      persistIdleLock(false);
      setIdleLocked(false);
      setLockReason('idle');
      if (targetTab && (allowedMods === '*' || allowedMods.includes(targetTab))) {
        setActiveTab(targetTab);
      }
    },
    [allowedMods],
  );

  useEffect(() => {
    if (!isAuthenticated) {
      persistIdleLock(false);
      setIdleLocked(false);
      setLockReason('idle');
    }
  }, [isAuthenticated]);

  if (!isAuthenticated) {
    return (
      <>
        <AuthGate />
        <Toaster toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  return (
    <ContextMenuProvider disabled={idleLocked}>
      <div inert={idleLocked} aria-hidden={idleLocked}>
        <AppShell
          activeTab={safeTab}
          onSelectTab={setActiveTab}
          onOpenSearch={() => setSearchOpen(true)}
          onNewQuote={() => setQuoteModalState({ open: true, orderId: null })}
        >
          {safeTab === 'overview' && (
            <OverviewView
              onOpenOrder={(id) => setSelectedOrderId(id)}
              onNavigate={setActiveTab}
              onOpenSearch={() => setSearchOpen(true)}
            />
          )}
          {safeTab === 'kanban' && (
            <KanbanView
              onNewQuote={() => setQuoteModalState({ open: true, orderId: null })}
              onOpenOrder={(id) => setSelectedOrderId(id)}
            />
          )}
          {safeTab === 'clientes' && <ClientsView onOpenOrder={(id) => setSelectedOrderId(id)} />}
          {safeTab === 'almox' && <InventoryView />}
          {safeTab === 'financeiro' && <FinanceView />}
          {safeTab === 'relatorios' && <ReportsView />}
          {safeTab === 'auditoria' && <AuditView />}
          {safeTab === 'alertas' && <AlertsView onOpenOrder={(id) => setSelectedOrderId(id)} />}
          {safeTab === 'ajustes' && <SettingsView />}
        </AppShell>

        <JobDrawer
          orderId={selectedOrderId}
          onClose={() => setSelectedOrderId(null)}
          onEditQuote={(id) => setQuoteModalState({ open: true, orderId: id })}
        />

        <QuoteModal
          open={quoteModalState.open}
          orderId={quoteModalState.orderId}
          onClose={() => setQuoteModalState({ open: false, orderId: null })}
          onApproved={(id) => setSelectedOrderId(id)}
        />

        <CommandPalette
          open={searchOpen}
          onClose={() => setSearchOpen(false)}
          onSelectOrder={(id) => setSelectedOrderId(id)}
          onNavigate={setActiveTab}
        />

        <RadialCommandHub
          db={db}
          allowedMods={allowedMods}
          alertCount={alerts.length}
          activeTab={safeTab}
          disabled={idleLocked}
          onNavigate={setActiveTab}
          onOpenSearch={() => setSearchOpen(true)}
          onNewQuote={() => setQuoteModalState({ open: true, orderId: null })}
          onOpenCalendar={() => setCalendarOpen(true)}
        />

        <Modal
          open={calendarOpen}
          onClose={() => setCalendarOpen(false)}
          size="sm"
          title="Calendário de prazos e entregas"
          subtitle="Acesso rápido pela roda de atalhos (Shift+Tab)"
        >
          <AdaptiveCalendar
            db={db}
            onOpenOrder={(orderId) => {
              setCalendarOpen(false);
              setSelectedOrderId(orderId);
            }}
            onNavigateModule={(tab) => {
              setCalendarOpen(false);
              setActiveTab(tab);
            }}
            onQuickAdd={() => {
              setCalendarOpen(false);
              setActiveTab('kanban');
            }}
          />
        </Modal>
      </div>

      {idleLocked ? <IdleLockOverlay reason={lockReason} onUnlocked={unlockFromIdle} /> : null}

      <Toaster toasts={toasts} onDismiss={dismissToast} />
    </ContextMenuProvider>
  );
};

class ErpErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; errorDetail: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorDetail: '' };
  }

  static getDerivedStateFromError(err: Error): { hasError: boolean; errorDetail: string } {
    return { hasError: true, errorDetail: err instanceof Error ? err.message : '' };
  }

  override componentDidCatch(error: Error): void {
    void reportRuntimeError(error, { source: 'ErpErrorBoundary' });
    if (error.message && !this.state.errorDetail) {
      this.setState({ errorDetail: error.message });
    }
  }

  override render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="grid min-h-screen place-items-center bg-[var(--bg-outer)] p-6">
          <div className="max-w-md rounded-3xl border border-[var(--line)] bg-[var(--surface)] p-6 text-center shadow-sm">
            <h1 className="text-lg font-semibold text-[var(--ink)]">Erro inesperado na interface</h1>
            <p className="mt-2 text-xs text-[var(--ink-2)]">
              Os dados locais permaneceram protegidos. Recarregue a página ou reinicie o armazenamento local para continuar.
            </p>
            {this.state.errorDetail ? (
              <p className="mt-2 rounded-lg bg-[var(--surface-muted)] px-2.5 py-1.5 font-mono text-[10.5px] text-[var(--ink-3)]">
                {this.state.errorDetail}
              </p>
            ) : null}
            <div className="mt-4 flex justify-center gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="pressable rounded-full bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white"
              >
                Recarregar
              </button>
              <button
                type="button"
                onClick={() => {
                  localStorage.removeItem(STORAGE_KEY);
                  localStorage.removeItem('rondotanques_cloud_rev_v1');
                  localStorage.removeItem('rondotanques_cloud_dirty_v1');
                  localStorage.removeItem('rondotanques_idle_locked_v1');
                  window.location.reload();
                }}
                className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium text-[var(--ink-2)]"
              >
                Restaurar base
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export const App: React.FC = () => (
  <ErpErrorBoundary>
    <ErpProvider>
      <ErpWorkspace />
    </ErpProvider>
  </ErpErrorBoundary>
);

export default App;
