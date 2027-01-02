import React, { useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { FileKey2, Hash, KeyRound, Moon, ShieldCheck, Sun } from 'lucide-react';
import { PERFIS } from '../../domain/constants.js';
import { buildRecoveryKeyPdfHtml } from '../../domain/documents.js';
import { RECOVERY_UNLOCK_FAIL_THRESHOLD } from '../../store/authService.js';
import { useErp } from '../../store/erpStore.js';
import { CreatorSignature } from '../common/CreatorSignature.js';
import { useTheme } from '../../store/useTheme.js';
import { PrintPreviewModal, type PrintDocumentPayload } from '../print/PrintPreviewModal.js';
import { AuthLockStage3D } from './AuthLockStage3D.js';
import {
  computeSecurityRingProgress,
  MaskedPasswordField,
  TactileNumericKeypad,
} from './MaskedPasswordField.js';

function blockClipboard(e: React.SyntheticEvent): void {
  e.preventDefault();
}

export const AuthGate: React.FC = () => {
  const { db, needsFirstSetup, registerFirstUser, login, recoverWithPdfKey } = useErp();
  const { prefs, toggleMode } = useTheme();
  const isDark = prefs.mode === 'graphite';
  const reduceMotion = useReducedMotion();

  const [nome, setNome] = useState('');
  const [loginInput, setLoginInput] = useState('');
  const [senha, setSenha] = useState('');
  const [confirmar, setConfirmar] = useState('');
  const [error, setError] = useState('');
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [recoveryMode, setRecoveryMode] = useState(false);
  const modeKey = needsFirstSetup ? 'setup' : recoveryMode ? 'recovery' : 'login';
  const [recoveryCode, setRecoveryCode] = useState('');
  const [recoveryNewPass, setRecoveryNewPass] = useState('');
  const [recoveryConfirmPass, setRecoveryConfirmPass] = useState('');
  const [printDoc, setPrintDoc] = useState<PrintDocumentPayload | null>(null);
  const [verified, setVerified] = useState(false);
  const [keypadOpen, setKeypadOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const ringProgress = computeSecurityRingProgress(
    modeKey === 'recovery' ? recoveryNewPass.length : senha.length,
    verified,
    Boolean(error),
  );

  const handleSetupSubmit = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busyRef.current) return;
    setError('');
    if (senha !== confirmar) {
      setError('A confirmação de senha não confere.');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await registerFirstUser({ nome, login: loginInput, senha });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setVerified(true);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const handleLoginSubmit = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busyRef.current) return;
    setError('');
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await login(loginInput, senha);
      if (!res.ok) {
        const nextFails = Math.max(failedAttempts + 1, res.failedCount ?? 0);
        setFailedAttempts(nextFails);
        setError(
          nextFails >= RECOVERY_UNLOCK_FAIL_THRESHOLD
            ? `${res.error} Após ${String(RECOVERY_UNLOCK_FAIL_THRESHOLD)} tentativas incorretas, você pode usar a Chave de Recuperação (PDF).`
            : res.error,
        );
        return;
      }
      setVerified(true);
      setFailedAttempts(0);
      setSenha('');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const handleRecoverySubmit = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busyRef.current) return;
    setError('');
    if (recoveryNewPass !== recoveryConfirmPass) {
      setError('A confirmação da nova senha não confere.');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await recoverWithPdfKey({
        login: loginInput,
        recoveryKey: recoveryCode,
        novaSenha: recoveryNewPass,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setVerified(true);
      setRecoveryCode('');
      setRecoveryNewPass('');
      setRecoveryConfirmPass('');
      setPrintDoc({
        title: `Chave de Recuperação — ${res.user.nome}`,
        subtitle: `${res.user.codigo} · @${res.user.login}`,
        filename: `chave-recuperacao-${res.user.login}`,
        html: buildRecoveryKeyPdfHtml(
          db,
          {
            userName: res.user.nome,
            userLogin: res.user.login,
            userCode: res.user.codigo,
            userRoleLabel: PERFIS[res.user.perfil].nome,
            recoveryKey: res.nextRecoveryKey,
          },
          res.user.nome,
        ),
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="safe-area-shell auth-glass-backdrop relative flex min-h-[100dvh] flex-col items-center justify-center p-3 sm:p-6">
      <div className="pointer-events-none absolute top-4 right-5 z-10">
        <CreatorSignature testId="auth-creator-top" className="text-[12px] opacity-65" />
      </div>
      <motion.div
        initial={reduceMotion ? false : { opacity: 0, y: 10, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.24, ease: [0.23, 1, 0.32, 1] }}
        className="auth-card-3d liquid-glass-auth-card grid w-full max-w-[820px] grid-cols-1 overflow-hidden md:grid-cols-[45%_55%]"
      >
        {/* Coluna Esquerda (45%): Palco Tátil 3D Monocromático com anel progressivo de verificação */}
        <AuthLockStage3D
          verified={verified}
          isDark={isDark}
          companyName={db.config.empresa}
          progress={ringProgress}
          busy={busy}
          hasError={Boolean(error)}
        />

        {/* Coluna Direita (55%): Formulário Neumórfico + Liquid Glass */}
        <div className="flex flex-col justify-between p-6 sm:p-8">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={modeKey}
              initial={reduceMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
            >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold tracking-[0.08em] text-[var(--ink-3)] uppercase">
                {needsFirstSetup
                  ? 'PRIMEIRO ACESSO · AUTENTICAÇÃO'
                  : recoveryMode
                    ? 'RECUPERAÇÃO CRIPTOGRÁFICA (PDF)'
                    : 'AUTENTICAÇÃO'}
              </span>
              <button
                type="button"
                onClick={toggleMode}
                aria-label={isDark ? 'Alternar para tema Frost (Claro)' : 'Alternar para tema Graphite (Escuro)'}
                title={isDark ? 'Tema Frost (Claro)' : 'Tema Graphite (Escuro)'}
                className="auth-theme-pill shrink-0 cursor-pointer"
              >
                <span className="auth-theme-thumb" aria-hidden="true">
                  {isDark ? <Moon className="h-3.5 w-3.5" strokeWidth={1.9} /> : <Sun className="h-3.5 w-3.5" strokeWidth={1.9} />}
                </span>
              </button>
            </div>

            <h1 className="mt-2.5 text-[24px] leading-tight font-semibold tracking-[-0.02em] text-[var(--ink)]">
              {needsFirstSetup
                ? 'Criar administrador inicial'
                : recoveryMode
                  ? 'Recuperar acesso com chave PDF'
                  : 'Entrar no sistema'}
            </h1>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--ink-2)]">
              {needsFirstSetup
                ? 'No primeiro acesso, o usuário cadastrado assume automaticamente o perfil de Administrador.'
                : recoveryMode
                  ? 'Informe o código único do documento PDF emitido no cadastro e defina uma nova senha forte.'
                  : 'Informe seu usuário e senha cadastrados para liberar o ambiente operacional.'}
            </p>

            {error ? (
              <div
                role="alert"
                className="mt-4 rounded-xl border border-[var(--red)]/30 bg-[var(--red-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--red-ink)]"
              >
                {error}
              </div>
            ) : null}

            {needsFirstSetup ? (
              <form onSubmit={(e) => void handleSetupSubmit(e)} className="mt-5 space-y-3 text-xs">
                <label className="block">
                  <span className="mb-1.5 block font-medium text-[var(--ink-2)]">Nome completo do administrador *</span>
                  <input
                    value={nome}
                    onChange={(e) => setNome(e.target.value)}
                    required
                    className="auth-neu-input h-10 w-full rounded-[12px] px-3.5"
                  />
                </label>

                <label className="block">
                  <span className="mb-1.5 block font-medium text-[var(--ink-2)]">Usuário para login *</span>
                  <input
                    name="rtq_setup_user"
                    value={loginInput}
                    onChange={(e) => setLoginInput(e.target.value)}
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    data-lpignore="true"
                    required
                    placeholder="Nome de usuário"
                    className="auth-neu-input mono h-10 w-full rounded-[12px] px-3.5"
                  />
                </label>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1.5 block font-medium text-[var(--ink-2)]">Senha inicial *</span>
                    <input
                      name="rtq_setup_pass"
                      type="password"
                      value={senha}
                      onChange={(e) => setSenha(e.target.value)}
                      onCopy={blockClipboard}
                      onCut={blockClipboard}
                      onDragStart={blockClipboard}
                      autoComplete="new-password"
                      data-lpignore="true"
                      required
                      placeholder="Mín. 6 caracteres"
                      className="auth-neu-input auth-masked-input h-10 w-full rounded-[12px] px-3.5"
                    />
                  </label>

                  <label className="block">
                    <span className="mb-1.5 block font-medium text-[var(--ink-2)]">Confirmar senha *</span>
                    <input
                      name="rtq_setup_confirm"
                      type="password"
                      value={confirmar}
                      onChange={(e) => setConfirmar(e.target.value)}
                      onCopy={blockClipboard}
                      onCut={blockClipboard}
                      onDragStart={blockClipboard}
                      autoComplete="new-password"
                      data-lpignore="true"
                      required
                      className="auth-neu-input auth-masked-input h-10 w-full rounded-[12px] px-3.5"
                    />
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="auth-neu-cta mt-2 inline-flex h-11 w-full items-center justify-center gap-2 rounded-[12px] px-5 text-xs font-semibold tracking-[0.04em] uppercase disabled:opacity-50"
                >
                  <ShieldCheck className="h-4 w-4 text-[var(--accent-ink)]" strokeWidth={1.75} />
                  {busy ? 'Salvando administrador…' : 'Cadastrar administrador e entrar'}
                </button>
              </form>
            ) : recoveryMode ? (
              <form onSubmit={(e) => void handleRecoverySubmit(e)} className="mt-5 space-y-3 text-xs">
                <label className="block">
                  <span className="mb-1.5 block font-medium text-[var(--ink-2)]">Usuário *</span>
                  <input
                    name="rtq_rec_user"
                    value={loginInput}
                    onChange={(e) => setLoginInput(e.target.value)}
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    data-lpignore="true"
                    required
                    placeholder="Seu usuário de acesso"
                    className="auth-neu-input mono h-10 w-full rounded-[12px] px-3.5"
                  />
                </label>

                <label className="block">
                  <span className="mb-1.5 block font-medium text-[var(--ink-2)]">Código da Chave de Recuperação (PDF) *</span>
                  <input
                    name="rtq_rec_code"
                    value={recoveryCode}
                    onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())}
                    autoComplete="off"
                    data-lpignore="true"
                    required
                    placeholder="RTQ-XXXX-XXXX-XXXX-XXXX"
                    className="auth-neu-input mono h-10 w-full rounded-[12px] px-3.5 tracking-[0.06em]"
                  />
                </label>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1.5 block font-medium text-[var(--ink-2)]">Nova senha *</span>
                    <input
                      name="rtq_rec_newpass"
                      type="password"
                      value={recoveryNewPass}
                      onChange={(e) => setRecoveryNewPass(e.target.value)}
                      onCopy={blockClipboard}
                      onCut={blockClipboard}
                      onDragStart={blockClipboard}
                      autoComplete="new-password"
                      data-lpignore="true"
                      required
                      placeholder="Mín. 6 caracteres"
                      className="auth-neu-input auth-masked-input h-10 w-full rounded-[12px] px-3.5"
                    />
                  </label>

                  <label className="block">
                    <span className="mb-1.5 block font-medium text-[var(--ink-2)]">Confirmar nova senha *</span>
                    <input
                      name="rtq_rec_confirmpass"
                      type="password"
                      value={recoveryConfirmPass}
                      onChange={(e) => setRecoveryConfirmPass(e.target.value)}
                      onCopy={blockClipboard}
                      onCut={blockClipboard}
                      onDragStart={blockClipboard}
                      autoComplete="new-password"
                      data-lpignore="true"
                      required
                      className="auth-neu-input auth-masked-input h-10 w-full rounded-[12px] px-3.5"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setRecoveryMode(false);
                      setError('');
                    }}
                    className="pressable h-10 rounded-[12px] border border-[var(--line)] px-4 text-xs font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
                  >
                    Voltar ao login
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="auth-neu-cta inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-[12px] px-4 text-xs font-semibold tracking-[0.04em] uppercase disabled:opacity-50"
                  >
                    <FileKey2 className="h-4 w-4 text-[var(--accent-ink)]" strokeWidth={1.75} />
                    {busy ? 'Validando chave…' : 'Validar chave e redefinir senha'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="mt-5 space-y-4 text-xs">
                <form onSubmit={(e) => void handleLoginSubmit(e)} className="space-y-3.5">
                  <label className="block">
                    <span className="mb-1.5 block font-medium text-[var(--ink-2)]">Usuário</span>
                    <input
                      name="rtq_login_user"
                      value={loginInput}
                      onChange={(e) => setLoginInput(e.target.value)}
                      autoComplete="username"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      data-lpignore="true"
                      placeholder="Seu usuário de acesso"
                      className="auth-neu-input mono h-11 w-full rounded-[12px] px-3.5"
                    />
                  </label>

                  <MaskedPasswordField
                    id="rtq-login-pass"
                    name="rtq_login_pass"
                    label="Senha ou chave mestra"
                    value={senha}
                    onChange={(next) => {
                      setSenha(next);
                      if (error) setError('');
                    }}
                    verified={verified}
                    hasError={Boolean(error)}
                  />

                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      aria-expanded={keypadOpen}
                      onClick={() => setKeypadOpen((v) => !v)}
                      className="pressable inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface-recessed)] px-3 py-1 text-[11px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
                    >
                      <Hash className="h-3 w-3" strokeWidth={1.9} />
                      {keypadOpen ? 'Ocultar teclado tátil' : 'Teclado numérico tátil'}
                    </button>
                    <span className="text-[10.5px] text-[var(--ink-3)]">
                      Cópia e exibição bloqueadas
                    </span>
                  </div>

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

                  <button
                    type="submit"
                    disabled={busy}
                    className="auth-neu-cta mt-2 inline-flex h-11 w-full items-center justify-center gap-2 rounded-[12px] px-5 text-xs font-semibold tracking-[0.04em] uppercase disabled:opacity-50"
                  >
                    <KeyRound className="h-4 w-4 text-[var(--accent-ink)]" strokeWidth={1.75} />
                    {busy ? 'Verificando credenciais…' : 'Acessar sistema'}
                  </button>
                </form>

                {failedAttempts >= RECOVERY_UNLOCK_FAIL_THRESHOLD ? (
                  <div
                    data-testid="pdf-recovery-trigger-panel"
                    className="rounded-[14px] border border-[var(--amber)]/35 bg-[var(--amber-soft)] p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-[var(--amber-ink)]">
                        Esqueceu a senha? Use o código do PDF de recuperação emitido no cadastro.
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setRecoveryMode(true);
                          setSenha('');
                          setKeypadOpen(false);
                          setError('');
                        }}
                        className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--ink)] px-3 py-1.5 text-[11px] font-semibold text-white"
                      >
                        <FileKey2 className="h-3.5 w-3.5 text-[var(--accent-ink)]" />
                        Usar Chave de Recuperação (PDF)
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            )}
            </motion.div>
          </AnimatePresence>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-3.5 text-[11px]">
            {verified ? (
              <span aria-live="polite" className="font-semibold text-[var(--ink)]">
                Acesso verificado com sucesso
              </span>
            ) : (
              <span className="text-[var(--ink-3)]">{db.config.cnpj} · {db.config.cidade}</span>
            )}
            <span className="mono text-[10.5px] text-[var(--ink-3)]">PBKDF2 210K · SHA-256</span>
          </div>
        </div>
      </motion.div>

      <footer className="pointer-events-none mt-4 flex w-full max-w-[820px] items-center justify-end px-2 text-[10.5px] opacity-65">
        <CreatorSignature prefix="Sistema desenvolvido por" testId="auth-creator-footer" />
      </footer>

      <PrintPreviewModal doc={printDoc} onClose={() => setPrintDoc(null)} />
    </div>
  );
};
