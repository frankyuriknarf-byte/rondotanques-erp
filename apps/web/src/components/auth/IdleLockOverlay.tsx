import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Hash,
  KeyRound,
  Lock,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { verifyAuditChain } from '../../domain/audit.js';
import { PERFIS } from '../../domain/constants.js';
import { todayIso } from '../../domain/dates.js';
import {
  createDefaultFlowPulseQuery,
  evaluateFlowPulse,
} from '../../domain/flowPulse.js';
import type { ErpDatabase } from '../../domain/types.js';
import { useErp } from '../../store/erpStore.js';
import { useTheme } from '../../store/useTheme.js';
import { AuthLockStage3D } from './AuthLockStage3D.js';
import {
  computeSecurityRingProgress,
  MaskedPasswordField,
  TactileNumericKeypad,
} from './MaskedPasswordField.js';

export type LockReason = 'idle' | 'manual';

interface IdleLockOverlayProps {
  reason?: LockReason;
  onUnlocked: (targetTab?: string) => void;
}

interface LockNotificationItem {
  id: string;
  severity: 'critical' | 'warn';
  title: string;
  detail: string;
  sectorLabel: string;
  targetTab?: string;
}

const TAB_LABELS: Record<string, string> = {
  overview: 'Visão Geral',
  kanban: 'Fluxo',
  financeiro: 'Financeiro',
  clientes: 'Clientes',
  almox: 'Almoxarifado',
  relatorios: 'Relatórios',
  auditoria: 'Auditoria',
  alertas: 'Alertas',
  ajustes: 'Ajustes',
};

function buildLockNotifications(
  db: ErpDatabase,
  allowedMods: '*' | readonly string[],
): LockNotificationItem[] {
  const canSee = (tab?: string) =>
    !tab || allowedMods === '*' || allowedMods.includes(tab);

  const items: LockNotificationItem[] = [];
  const chain = verifyAuditChain(db);
  if (!chain.ok && canSee('auditoria')) {
    items.push({
      id: 'audit-chain-broken',
      severity: 'critical',
      title: 'Divergência na trilha de auditoria',
      detail: 'Verifique a integridade dos registros antes de continuar.',
      sectorLabel: 'Auditoria',
      targetTab: 'auditoria',
    });
  }

  const today = todayIso();
  const pulse = evaluateFlowPulse(db, createDefaultFlowPulseQuery(today), today);
  const criticalIds = new Set([
    'margin-negative',
    'overdue-receivables',
    'overdue-payables',
    'orders-late',
    'cancel-rate',
  ]);

  for (const sig of pulse.badSignals) {
    if (!canSee(sig.actionTab)) continue;
    const isCritical = criticalIds.has(sig.id);
    items.push({
      id: sig.id,
      severity: isCritical ? 'critical' : 'warn',
      title: sig.title,
      detail: sig.detail,
      sectorLabel: (sig.actionTab && TAB_LABELS[sig.actionTab]) || 'Sistema',
      ...(sig.actionTab ? { targetTab: sig.actionTab } : {}),
    });
  }

  return items.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'critical' ? -1 : 1));
}

function formatClockParts(now: Date): { h1: string; h2: string; m1: string; m2: string; hhmm: string; dateLabel: string } {
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const rawDate = new Intl.DateTimeFormat('pt-BR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(now);
  const dateLabel = rawDate.charAt(0).toUpperCase() + rawDate.slice(1);
  return {
    h1: hh[0] ?? '0',
    h2: hh[1] ?? '0',
    m1: mm[0] ?? '0',
    m2: mm[1] ?? '0',
    hhmm: `${hh}:${mm}`,
    dateLabel,
  };
}

/**
 * Tela de bloqueio unificada (manual via Ctrl+Alt+K ou inatividade 15 min).
 * Exibe relógio Minimal Nerd em vidro fosco squircle, data abaixo,
 * desbloqueio PBKDF2 preservando estado e notificações concisas persistentes estilo Apple.
 */
export const IdleLockOverlay: React.FC<IdleLockOverlayProps> = ({
  reason = 'idle',
  onUnlocked,
}) => {
  const { db, user, authorizeAction, logout } = useErp();
  const { prefs } = useTheme();
  const [now, setNow] = useState<Date>(() => new Date());
  const [senha, setSenha] = useState('');
  const [error, setError] = useState('');
  const [verified, setVerified] = useState(false);
  const [keypadOpen, setKeypadOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notifsExpanded, setNotifsExpanded] = useState(false);
  const [pendingTab, setPendingTab] = useState<string | null>(null);
  const busyRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const ringProgress = computeSecurityRingProgress(senha.length, verified, Boolean(error));

  const allowedMods = PERFIS[user.perfil].mods;
  const clock = useMemo(() => formatClockParts(now), [now]);
  const notifications = useMemo(
    () => buildLockNotifications(db, allowedMods),
    [allowedMods, db],
  );
  const visibleNotifs = notifsExpanded ? notifications : notifications.slice(0, 2);
  const hiddenCount = Math.max(0, notifications.length - 2);

  useEffect(() => {
    inputRef.current?.focus();
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      const actionLabel =
        reason === 'manual' ? 'Desbloquear tela manual (Ctrl+Alt+K)' : 'Desbloquear sessão por inatividade';
      const res = await authorizeAction(
        user.login,
        senha,
        actionLabel,
        ['admin', 'gestor', 'operador'],
        user.id === 'usr-master-recovery' ? { allowMasterKey: true } : undefined,
      );
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setVerified(true);
      const nextTab = pendingTab ?? undefined;
      const reduceMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduceMotion) {
        setSenha('');
        onUnlocked(nextTab);
      } else {
        window.setTimeout(() => {
          setSenha('');
          onUnlocked(nextTab);
        }, 480);
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="idle-lock-title"
      data-testid="idle-lock-overlay"
      data-idle-lock="true"
      data-lock-reason={reason}
      className="safe-area-shell lock-screen-backdrop fixed inset-0 z-[100] flex flex-col items-center justify-between gap-4 overflow-y-auto px-3 py-5 sm:gap-5 sm:px-6 sm:py-7"
    >
      {/* Topo: Relógio Minimal Nerd em squircles de vidro fosco + data abaixo */}
      <div className="flex shrink-0 flex-col items-center pt-1 text-center">
        <div
          data-testid="lock-clock"
          aria-label={`Hora atual ${clock.hhmm}`}
          className="lock-clock-tray"
        >
          <span className="lock-clock-tile" aria-hidden="true">
            <span className="lock-clock-digit">{clock.h1}</span>
          </span>
          <span className="lock-clock-tile" aria-hidden="true">
            <span className="lock-clock-digit">{clock.h2}</span>
          </span>
          <span className="lock-clock-colon" aria-hidden="true">
            <span className="lock-clock-dot" />
            <span className="lock-clock-dot" />
          </span>
          <span className="lock-clock-tile" aria-hidden="true">
            <span className="lock-clock-digit">{clock.m1}</span>
          </span>
          <span className="lock-clock-tile" aria-hidden="true">
            <span className="lock-clock-digit">{clock.m2}</span>
          </span>
        </div>

        <p
          data-testid="lock-date"
          className="mt-3 text-sm font-medium tracking-[-0.01em] text-[var(--ink-2)] sm:text-[15px]"
        >
          {clock.dateLabel}
        </p>
      </div>

      {/* Centro: Cartão compacto de desbloqueio preservando AuthLockStage3D e PBKDF2 */}
      <div className="ui-modal auth-card-3d liquid-glass-auth-card grid w-full max-w-[780px] shrink-0 grid-cols-1 overflow-hidden md:grid-cols-[43%_57%]">
        <AuthLockStage3D
          verified={verified}
          isDark={prefs.mode === 'graphite'}
          companyName={db.config.empresa}
          progress={ringProgress}
          busy={busy}
          hasError={Boolean(error)}
        />

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col justify-between p-5 sm:p-6">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold tracking-[0.08em] text-[var(--ink-3)] uppercase">
                <Lock className="h-3 w-3" />
                {reason === 'manual' ? 'BLOQUEIO MANUAL' : 'VERIFICAÇÃO DE IDENTIDADE'}
              </span>
              {reason === 'manual' ? (
                <kbd className="rounded-md border border-[var(--line)] bg-[var(--surface-recessed)] px-1.5 py-0.5 font-sans text-[10px] font-semibold text-[var(--ink-2)]">
                  Ctrl+Alt+K
                </kbd>
              ) : null}
            </div>

            <h2
              id="idle-lock-title"
              className="mt-1.5 text-[20px] leading-tight font-semibold tracking-[-0.02em] text-[var(--ink)] sm:text-[22px]"
            >
              {reason === 'manual'
                ? 'Tela bloqueada manualmente'
                : 'Sessão bloqueada por inatividade'}
            </h2>
            <p className="mt-1 text-xs text-[var(--ink-2)]">
              {reason === 'manual'
                ? 'Suas abas, modais e rascunhos permanecem protegidos até o desbloqueio.'
                : '15 minutos sem uso · suas abas, modais e rascunhos foram preservados com segurança.'}
            </p>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[var(--line)] bg-[var(--surface-muted)] px-3 py-2 text-xs text-[var(--ink-2)]">
              <span className="truncate">
                Usuário: <b className="mono text-[var(--ink)]">{user.login}</b> · {user.nome}
              </span>
              {pendingTab ? (
                <button
                  type="button"
                  onClick={() => setPendingTab(null)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--accent-text)]"
                >
                  Abrir {TAB_LABELS[pendingTab] ?? pendingTab}
                  <X className="h-3 w-3" />
                </button>
              ) : null}
            </div>

            {error ? (
              <div
                role="alert"
                className="mt-3 rounded-xl border border-[var(--red)]/30 bg-[var(--red-soft)] px-3 py-2 text-xs font-medium text-[var(--red-ink)]"
              >
                {error}
              </div>
            ) : null}

            <div className="mt-3.5 space-y-2.5 text-xs">
              <MaskedPasswordField
                id="rtq-idle-unlock"
                name="rtq_idle_unlock"
                label="Senha para desbloquear"
                value={senha}
                onChange={(next) => {
                  setSenha(next);
                  if (error) setError('');
                }}
                verified={verified}
                hasError={Boolean(error)}
                inputRef={inputRef}
              />

              <button
                type="button"
                aria-expanded={keypadOpen}
                onClick={() => setKeypadOpen((v) => !v)}
                className="pressable inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface-recessed)] px-3 py-1 text-[11px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
              >
                <Hash className="h-3 w-3" strokeWidth={1.9} />
                {keypadOpen ? 'Ocultar teclado tátil' : 'Teclado numérico tátil'}
              </button>

              {keypadOpen ? (
                <TactileNumericKeypad
                  disabled={busy}
                  onKeyPress={(k) => {
                    setSenha((prev) => prev + k);
                    if (error) setError('');
                  }}
                  onBackspace={() => setSenha((prev) => prev.slice(0, -1))}
                  onClear={() => setSenha('')}
                />
              ) : null}
            </div>

            <button
              type="submit"
              disabled={busy}
              className="auth-neu-cta mt-3.5 inline-flex h-10 w-full items-center justify-center gap-2 rounded-[12px] px-5 text-xs font-semibold tracking-[0.04em] uppercase disabled:opacity-50"
            >
              <KeyRound className="h-4 w-4 text-[var(--accent-ink)]" strokeWidth={1.75} />
              {busy ? 'Validando…' : 'Desbloquear'}
            </button>
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-[var(--line)] pt-2.5 text-xs">
            <span className={verified ? 'font-semibold text-[var(--ink)]' : 'text-[var(--ink-3)]'}>
              {verified ? 'Acesso verificado com sucesso' : 'Proteção ativa'}
            </span>
            <button
              type="button"
              onClick={logout}
              className="pressable text-xs font-semibold text-[var(--ink-2)] hover:text-[var(--ink)]"
            >
              Trocar usuário / Sair
            </button>
          </div>
        </form>
      </div>

      {/* Base: Notificações persistentes e concisas estilo Apple */}
      <section
        aria-label="Alertas prioritários do sistema"
        data-testid="lock-notifications-stack"
        className="w-full max-w-[520px] shrink-0 pb-1"
      >
        {notifications.length === 0 ? (
          <div
            data-testid="lock-notifications-empty"
            className="lock-notif-card mx-auto flex w-fit items-center gap-2 rounded-full px-4 py-2 text-[11.5px] font-medium text-[var(--ink-2)]"
          >
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--ink-2)]" />
            <span>Tudo em ordem · nenhum alerta crítico</span>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex flex-col gap-1.5">
              {visibleNotifs.map((item) => {
                const selected = Boolean(item.targetTab) && pendingTab === item.targetTab;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`lock-notif-${item.id}`}
                    data-severity={item.severity}
                    aria-pressed={selected}
                    onClick={() => {
                      if (item.targetTab) {
                        setPendingTab(item.targetTab);
                        inputRef.current?.focus();
                      }
                    }}
                    className={`lock-notif-card flex w-full items-center gap-3 rounded-[20px] px-3.5 py-2.5 text-left ${
                      selected
                        ? 'ring-1 ring-[var(--ink)]/35'
                        : item.severity === 'critical'
                          ? 'border-[var(--red)]/30'
                          : ''
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`grid h-8 w-8 shrink-0 place-items-center rounded-[11px] ${
                        item.severity === 'critical'
                          ? 'bg-[var(--red-soft)] text-[var(--red-ink)]'
                          : 'bg-[var(--surface-recessed)] text-[var(--ink-2)]'
                      }`}
                    >
                      {item.severity === 'critical' ? (
                        <ShieldAlert className="h-4 w-4" />
                      ) : (
                        <AlertTriangle className="h-4 w-4" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-[12px] font-semibold text-[var(--ink)]">
                          {item.title}
                        </span>
                        <span className="shrink-0 text-[10px] font-medium tracking-[0.02em] text-[var(--ink-3)] uppercase">
                          {item.sectorLabel}
                        </span>
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-[var(--ink-2)]">
                        {item.detail}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>

            {hiddenCount > 0 ? (
              <div className="flex justify-center">
                <button
                  type="button"
                  data-testid="lock-notif-toggle"
                  onClick={() => setNotifsExpanded((v) => !v)}
                  className="lock-notif-card inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold text-[var(--ink-2)] hover:text-[var(--ink)]"
                >
                  {notifsExpanded ? (
                    <>
                      <ChevronUp className="h-3.5 w-3.5" />
                      Recolher alertas
                    </>
                  ) : (
                    <>
                      <ChevronDown className="h-3.5 w-3.5" />
                      Ver mais ({hiddenCount})
                    </>
                  )}
                </button>
              </div>
            ) : null}
          </div>
        )}
      </section>
    </div>
  );
};
