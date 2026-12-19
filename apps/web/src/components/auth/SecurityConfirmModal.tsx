import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Lock, ShieldAlert } from 'lucide-react';
import type { UserRole } from '../../domain/types.js';
import { useErp } from '../../store/erpStore.js';
import { Modal } from '../ui/Overlays.js';

export interface SecurityConfirmRequest {
  title: string;
  description: string;
  actionLabel: string;
  confirmLabel?: string;
  requiredRoles?: UserRole[];
  expectedLogin?: string;
  allowMasterKey?: boolean;
  onAuthorized: (actorName?: string) => void | Promise<void>;
}

export function useSecurityConfirm() {
  const { authorizeAction } = useErp();
  const [request, setRequest] = useState<SecurityConfirmRequest | null>(null);
  const [login, setLogin] = useState('');
  const [senha, setSenha] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const activeReqRef = useRef<SecurityConfirmRequest | null>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    activeReqRef.current = request;
    if (request) {
      setLogin('');
      setSenha('');
      setError('');
      busyRef.current = false;
      setBusy(false);
    }
  }, [request]);

  const confirmWithPassword = useCallback((req: SecurityConfirmRequest) => {
    activeReqRef.current = req;
    setRequest(req);
  }, []);

  const closeModal = useCallback(() => {
    if (busyRef.current) return;
    activeReqRef.current = null;
    setRequest(null);
  }, []);

  const handleConfirm = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    const currentReq = activeReqRef.current;
    if (!currentReq || busyRef.current) return;
    setError('');
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await authorizeAction(
        login,
        senha,
        currentReq.actionLabel,
        currentReq.requiredRoles ?? ['admin', 'gestor'],
        currentReq.allowMasterKey ? { allowMasterKey: true } : undefined,
      );
      if (activeReqRef.current !== currentReq) return;
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if (
        currentReq.expectedLogin &&
        !res.usedMaster &&
        login.trim().toLowerCase() !== currentReq.expectedLogin.trim().toLowerCase()
      ) {
        setError('Para alterar sua própria senha, confirme utilizando as credenciais desta mesma conta.');
        return;
      }
      await currentReq.onAuthorized(res.actorName);
      if (activeReqRef.current === currentReq) {
        activeReqRef.current = null;
        setRequest(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao autorizar ou executar a operação.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const securityModal = request ? (
    <Modal
      open={Boolean(request)}
      onClose={closeModal}
      size="sm"
      title={
        <span className="flex items-center gap-2">
          <Lock className="h-4 w-4 text-[var(--amber)]" />
          <span>{request.title}</span>
        </span>
      }
      subtitle="Confirmação criptográfica de usuário e senha para operação sensível"
      footer={
        <div className="flex w-full justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={closeModal}
            className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium text-[var(--ink-2)] disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form="security-confirm-form"
            disabled={busy}
            className="pressable rounded-full bg-[var(--ink)] px-5 py-2 text-xs font-semibold text-white disabled:opacity-50"
          >
            {busy ? 'Validando…' : request.confirmLabel ?? 'Autorizar e executar'}
          </button>
        </div>
      }
    >
      <form id="security-confirm-form" onSubmit={(e) => void handleConfirm(e)} className="space-y-3 text-xs">
        <div className="flex items-start gap-2 rounded-xl border border-[var(--amber)]/35 bg-[var(--amber-soft)] p-3 text-[var(--ink)]">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--amber)]" />
          <span>{request.description}</span>
        </div>

        {error ? (
          <div role="alert" className="rounded-xl border border-[var(--red)]/30 bg-[var(--red-soft)] px-3 py-2 font-medium text-[var(--red-ink)]">
            {error}
          </div>
        ) : null}

        <label className="block">
          <span className="mb-1 block font-medium text-[var(--ink-2)]">
            {request.allowMasterKey ? 'Usuário (opcional se usar Senha Mestra)' : 'Usuário autorizado *'}
          </span>
          <input
            name="rtq_auth_user"
            value={login}
            onChange={(e) => setLogin(e.target.value)}
            autoComplete="off"
            data-lpignore="true"
            placeholder={request.allowMasterKey ? 'Opcional ao informar Senha Mestra' : 'Digite seu usuário'}
            required={!request.allowMasterKey}
            className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] px-3 outline-none focus:border-[var(--ink)]"
          />
        </label>

        <label className="block">
          <span className="mb-1 block font-medium text-[var(--ink-2)]">
            {request.allowMasterKey ? 'Senha Mestra ou senha administrativa *' : 'Senha criptografada *'}
          </span>
          <input
            name="rtq_auth_secret"
            type="password"
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
            autoComplete="new-password"
            data-lpignore="true"
            required
            placeholder={request.allowMasterKey ? 'Informe a Senha Mestra' : 'Digite sua senha'}
            className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3 outline-none focus:border-[var(--ink)]"
          />
        </label>
      </form>
    </Modal>
  ) : null;

  return { confirmWithPassword, securityModal };
}
