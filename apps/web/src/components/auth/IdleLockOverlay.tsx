import React, { useEffect, useRef, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { useErp } from '../../store/erpStore.js';
import { useTheme } from '../../store/useTheme.js';
import { AuthLockStage3D } from './AuthLockStage3D.js';

interface IdleLockOverlayProps {
  onUnlocked: () => void;
}

/**
 * Sobreposição de bloqueio por inatividade com palco tátil 3D + neumorfismo.
 * A aplicação continua montada por baixo (abas, modais e rascunhos preservados).
 */
export const IdleLockOverlay: React.FC<IdleLockOverlayProps> = ({ onUnlocked }) => {
  const { db, user, authorizeAction, logout } = useErp();
  const { prefs } = useTheme();
  const [senha, setSenha] = useState('');
  const [error, setError] = useState('');
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      const res = await authorizeAction(
        user.login,
        senha,
        'Desbloquear sessão por inatividade',
        ['admin', 'gestor', 'operador'],
        user.id === 'usr-master-recovery' ? { allowMasterKey: true } : undefined,
      );
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setVerified(true);
      setSenha('');
      onUnlocked();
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
      className="fixed inset-0 z-[100] grid place-items-center bg-black/55 p-4 backdrop-blur-md"
    >
      <div className="ui-modal auth-card-3d grid w-full max-w-[780px] grid-cols-1 overflow-hidden md:grid-cols-[44%_56%]">
        <AuthLockStage3D
          verified={verified}
          isDark={prefs.mode === 'graphite'}
          companyName={db.config.empresa}
        />

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col justify-between p-6 sm:p-8">
          <div>
            <span className="text-[10px] font-semibold tracking-[0.08em] text-[var(--ink-3)] uppercase">
              VERIFICAÇÃO DE IDENTIDADE
            </span>
            <h2
              id="idle-lock-title"
              className="mt-2 text-[22px] leading-tight font-semibold tracking-[-0.02em] text-[var(--ink)]"
            >
              Sessão bloqueada por inatividade
            </h2>
            <p className="mt-1 text-xs text-[var(--ink-2)]">
              15 minutos sem uso · suas abas, modais e rascunhos foram preservados com segurança.
            </p>

            <div className="mt-4 rounded-[12px] border border-[var(--line)] bg-[var(--surface-muted)] px-3.5 py-2.5 text-xs text-[var(--ink-2)]">
              Usuário: <b className="mono text-[var(--ink)]">{user.login}</b> · {user.nome}
            </div>

            {error ? (
              <div
                role="alert"
                className="mt-3 rounded-xl border border-[var(--red)]/30 bg-[var(--red-soft)] px-3 py-2 text-xs font-medium text-[var(--red-ink)]"
              >
                {error}
              </div>
            ) : null}

            <label className="mt-4 block text-xs">
              <span className="mb-1.5 block font-medium text-[var(--ink-2)]">Senha para desbloquear</span>
              <input
                ref={inputRef}
                type="password"
                name="rtq_idle_unlock"
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
                autoComplete="new-password"
                data-lpignore="true"
                required
                placeholder="••••••••"
                className="auth-neu-input h-11 w-full rounded-[12px] px-3.5"
              />
            </label>

            <button
              type="submit"
              disabled={busy}
              className="auth-neu-cta mt-4 inline-flex h-11 w-full items-center justify-center gap-2 rounded-[12px] px-5 text-xs font-semibold tracking-[0.04em] uppercase disabled:opacity-50"
            >
              <KeyRound className="h-4 w-4 text-[var(--accent-ink)]" strokeWidth={1.75} />
              {busy ? 'Validando…' : 'Desbloquear'}
            </button>
          </div>

          <div className="mt-5 flex items-center justify-between border-t border-[var(--line)] pt-3 text-xs">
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
    </div>
  );
};
