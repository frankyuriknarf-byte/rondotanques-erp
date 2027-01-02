import React, { useEffect, useState } from 'react';
import { Check, Cloud, Download, ExternalLink, FileKey2, Globe, HardDrive, KeyRound, Landmark, Loader2, Lock, RotateCcw, ShieldAlert, ShieldCheck, Upload, UserPlus } from 'lucide-react';
import { lookupCnpj } from '../domain/brLookup.js';
import { EMPRESA_PAGAMENTO, LEGAL, PERFIS, SERIES } from '../domain/constants.js';
import { daysSinceTs, formatDateBr, formatDateTimeBr, isoOfTs, todayIso } from '../domain/dates.js';
import { buildRecoveryKeyPdfHtml } from '../domain/documents.js';
import type { AutoBackupUnit, UserRole } from '../domain/types.js';
import { useSecurityConfirm } from '../components/auth/SecurityConfirmModal.js';
import { TactileToggle } from '../components/common/TactileToggle.js';
import { PrintPreviewModal, type PrintDocumentPayload } from '../components/print/PrintPreviewModal.js';
import { validatePasswordComplexity } from '../store/authService.js';
import { useErp } from '../store/erpStore.js';
import {
  listAutoBackupSnapshots,
  saveAutoBackupSnapshot,
  type AutoBackupSnapshot,
} from '../store/useAutoBackup.js';

const INDUSTRY_DEFAULT_MARGEM_MIN = 25;
const INDUSTRY_DEFAULT_PERDA = 8;
const INDUSTRY_DEFAULT_DESCONTO_MAX = 10;
const INDUSTRY_DEFAULT_GARANTIA_MESES = 3;

export const SettingsView: React.FC = () => {
  const {
    db,
    user,
    authUsers,
    addUser,
    regenerateRecoveryKey,
    updateUserPassword,
    toggleUserStatus,
    updateConfig,
    markLegalVerified,
    exportBackupJson,
    importBackupJson,
    resetDemo,
    notify,
    syncStatus,
    lastSyncedAt,
    syncNow,
  } = useErp();
  const { confirmWithPassword, securityModal } = useSecurityConfirm();
  const [tab, setTab] = useState<'empresa' | 'equipe' | 'legislacao' | 'numeracao' | 'dados'>('empresa');
  const [fone, setFone] = useState(db.config.fone);
  const [email, setEmail] = useState(db.config.email);
  const [cpfApiUrl, setCpfApiUrl] = useState(db.config.cpfApiUrl ?? '');
  const [cpfApiToken, setCpfApiToken] = useState(db.config.cpfApiToken ?? '');
  const [autoBkEnabled, setAutoBkEnabled] = useState(db.config.autoBackup?.enabled ?? true);
  const [autoBkEvery, setAutoBkEvery] = useState(String(db.config.autoBackup?.every ?? 24));
  const [autoBkUnit, setAutoBkUnit] = useState<AutoBackupUnit>(db.config.autoBackup?.unit ?? 'hours');
  const [autoSnapshots, setAutoSnapshots] = useState<AutoBackupSnapshot[]>([]);
  const [consultingCnpj, setConsultingCnpj] = useState(false);

  const [newUserName, setNewUserName] = useState('');
  const [newUserLogin, setNewUserLogin] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('operador');
  const [newUserPass, setNewUserPass] = useState('');
  const [newUserPassConfirm, setNewUserPassConfirm] = useState('');
  const [resetPassId, setResetPassId] = useState<string | null>(null);
  const [resetPassVal, setResetPassVal] = useState('');
  const [resetPassConfirm, setResetPassConfirm] = useState('');
  const [recoveryPrintDoc, setRecoveryPrintDoc] = useState<PrintDocumentPayload | null>(null);

  useEffect(() => {
    setFone(db.config.fone);
    setEmail(db.config.email);
    setCpfApiUrl(db.config.cpfApiUrl ?? '');
    setCpfApiToken(db.config.cpfApiToken ?? '');
    setAutoBkEnabled(db.config.autoBackup?.enabled ?? true);
    setAutoBkEvery(String(db.config.autoBackup?.every ?? 24));
    setAutoBkUnit(db.config.autoBackup?.unit ?? 'hours');
  }, [
    db.config.fone,
    db.config.email,
    db.config.cpfApiUrl,
    db.config.cpfApiToken,
    db.config.autoBackup,
  ]);

  useEffect(() => {
    if (tab !== 'dados') return;
    void listAutoBackupSnapshots().then(setAutoSnapshots);
  }, [tab, db.config.ultimoBackup]);

  const downloadBackup = () => {
    const json = exportBackupJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `backup_rondotanques_adesivos_${todayIso()}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-4">
      <div>
        <div className="text-xs font-semibold tracking-[0.1em] text-[var(--ink-3)] uppercase">
          Ajustes e conformidade
        </div>
        <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[var(--ink)]">
          Empresa, parâmetros, legislação e backups
        </h1>
      </div>

      <div className="inline-flex flex-wrap rounded-full border border-[var(--line)] bg-[var(--surface)] p-1">
        {(
          [
            ['empresa', 'Empresa e parâmetros'],
            ['equipe', `Usuários e senhas (${authUsers.length})`],
            ['legislacao', 'Legislação CONTRAN/ANTT'],
            ['numeracao', 'Séries e numeração'],
            ['dados', 'Backup e dados'],
          ] as const
        ).map(([k, l]) => (
          <button
            key={k}
            type="button"
            aria-pressed={tab === k}
            onClick={() => setTab(k)}
            className={`pressable rounded-full px-3.5 py-1.5 text-xs font-medium ${
              tab === k ? 'bg-[var(--ink)] text-white' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
            }`}
          >
            {l}
          </button>
        ))}
      </div>

      {tab === 'empresa' ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-5 text-xs">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">{db.config.empresa} · Receita Federal</h2>
              <button
                type="button"
                disabled={consultingCnpj}
                onClick={() => {
                  setConsultingCnpj(true);
                  void lookupCnpj(db.config.cnpj)
                    .then((res) => {
                      if (!res.ok) {
                        notify(res.error, 'error');
                        return;
                      }
                      const contactPatch: { fone?: string; email?: string } = {};
                      if (!db.config.fone && res.data.fone) contactPatch.fone = res.data.fone;
                      if (!db.config.email && res.data.email) contactPatch.email = res.data.email;
                      if (Object.keys(contactPatch).length > 0) {
                        updateConfig(contactPatch);
                      }
                      notify(`Situação CNPJ verificada: ${res.data.nome} (${res.data.situacao || 'Ativa'})`);
                    })
                    .finally(() => setConsultingCnpj(false));
                }}
                className="pressable liquid-glass inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold text-[var(--ink)] disabled:opacity-50"
              >
                {consultingCnpj ? <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : <Globe className="h-3.5 w-3.5" />}
                Verificar CNPJ na Receita
              </button>
            </div>
            <dl className="grid grid-cols-[120px_1fr] gap-y-2">
              <dt className="text-[var(--ink-3)]">Nome da empresa</dt>
              <dd className="font-semibold">{db.config.empresa}</dd>
              <dt className="text-[var(--ink-3)]">Razão social / MEI</dt>
              <dd className="font-medium">{db.config.razao}</dd>
              <dt className="text-[var(--ink-3)]">CNPJ</dt>
              <dd className="mono">{db.config.cnpj}</dd>
              <dt className="text-[var(--ink-3)]">Endereço</dt>
              <dd>
                {db.config.endereco} · {db.config.cidade} · CEP {db.config.cep}
              </dd>
              <dt className="text-[var(--ink-3)]">Regime</dt>
              <dd className="flex flex-wrap items-center gap-2 font-medium">
                <span>{db.config.regime}</span>
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-semibold text-[var(--ink-2)]">
                  <Lock className="h-3.5 w-3.5" /> Cadastro oficial protegido
                </span>
              </dd>
            </dl>

            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-[var(--ink-2)]">Telefone</span>
                <input value={fone} onChange={(e) => setFone(e.target.value)} className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3" />
              </label>
              <label className="block">
                <span className="mb-1 block text-[var(--ink-2)]">E-mail</span>
                <input value={email} onChange={(e) => setEmail(e.target.value)} className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3" />
              </label>
            </div>
            <button
              type="button"
              onClick={() => updateConfig({ fone, email })}
              className="pressable mt-3 rounded-full bg-[var(--ink)] px-4 py-1.5 text-xs font-semibold text-white"
            >
              Salvar contatos
            </button>
          </div>

          <div className="space-y-3 rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-5 text-xs">
            <div>
              <h2 className="text-sm font-semibold text-[var(--ink)]">Regras padrão do ramo (por material)</h2>
              <p className="mt-1.5 leading-relaxed text-[var(--ink-2)]">
                Os padrões recomendados para sinalização refletiva e frotas já vêm embutidos no sistema e podem ser
                personalizados individualmente no cadastro ou entrada de cada material em <b>Almoxarifado</b>.
              </p>
            </div>

            <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] px-3.5 py-2.5 text-xs font-medium text-[var(--ink)]">
              Margem mín. {INDUSTRY_DEFAULT_MARGEM_MIN}% · Perda técnica {INDUSTRY_DEFAULT_PERDA}% · Desconto máx.{' '}
              {INDUSTRY_DEFAULT_DESCONTO_MAX}% · Garantia {INDUSTRY_DEFAULT_GARANTIA_MESES} meses
            </div>

            <details className="rounded-xl border border-[var(--line)] bg-[var(--surface-muted)]/60 p-3">
              <summary className="cursor-pointer font-semibold text-[var(--ink-2)] select-none">
                Integração avançada de CPF (opcional)
              </summary>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-[var(--ink-2)]">Endpoint HTTPS CPF (opcional)</span>
                  <input
                    value={cpfApiUrl}
                    onChange={(e) => setCpfApiUrl(e.target.value)}
                    placeholder="https://api.exemplo/cpf/{cpf}"
                    className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[var(--ink-2)]">Token API CPF (opcional)</span>
                  <input
                    type="password"
                    value={cpfApiToken}
                    onChange={(e) => setCpfApiToken(e.target.value)}
                    autoComplete="new-password"
                    placeholder="Opcional"
                    className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3"
                  />
                  <span className="mt-1 block text-[10.5px] text-[var(--ink-3)]">
                    Armazenado localmente neste navegador e omitido dos backups automáticos e de contas não administrativas.
                  </span>
                </label>
              </div>
              <button
                type="button"
                onClick={() =>
                  updateConfig({
                    cpfApiUrl: cpfApiUrl.trim(),
                    cpfApiToken: cpfApiToken.trim(),
                  })
                }
                className="pressable mt-3 rounded-full bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-[var(--surface)]"
              >
                Salvar integração CPF
              </button>
            </details>
          </div>

          <div className="rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-5 text-xs lg:col-span-2">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Landmark className="h-4 w-4 text-[var(--green)]" />
                <h2 className="text-sm font-semibold">Dados bancários e Cobrança Pix (QR Code)</h2>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--lime)]/30 px-2.5 py-0.5 text-xs font-semibold text-[var(--lime-ink)]">
                <Lock className="h-3.5 w-3.5" /> Titular oficial e chave Pix bloqueados (Sicoob Credisul)
              </span>
            </div>

            <div className="grid gap-3 @[520px]/main:grid-cols-2 @[860px]/main:grid-cols-3 @[1100px]/main:grid-cols-5">
              <label className="block">
                <span className="mb-1 block text-[var(--ink-2)]">Banco</span>
                <input
                  value={db.config.banco ?? EMPRESA_PAGAMENTO.banco}
                  readOnly
                  disabled
                  className="h-9 w-full cursor-not-allowed rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] px-3 text-[var(--ink-2)]"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[var(--ink-2)]">Agência</span>
                <input
                  value={db.config.agencia ?? EMPRESA_PAGAMENTO.agencia}
                  readOnly
                  disabled
                  className="mono h-9 w-full cursor-not-allowed rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] px-3 text-[var(--ink-2)]"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[var(--ink-2)]">Conta corrente</span>
                <input
                  value={db.config.conta ?? EMPRESA_PAGAMENTO.conta}
                  readOnly
                  disabled
                  className="mono h-9 w-full cursor-not-allowed rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] px-3 text-[var(--ink-2)]"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[var(--ink-2)]">Chave Pix (CNPJ)</span>
                <input
                  value={db.config.pixChave ?? EMPRESA_PAGAMENTO.pixChave}
                  readOnly
                  disabled
                  className="mono h-9 w-full cursor-not-allowed rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] px-3 text-[var(--ink-2)]"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[var(--ink-2)]">Favorecido / Titular</span>
                <input
                  value={db.config.pixTitular ?? EMPRESA_PAGAMENTO.pixTitular}
                  readOnly
                  disabled
                  className="h-9 w-full cursor-not-allowed rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] px-3 text-[var(--ink-2)]"
                />
              </label>
            </div>

            <div className="mt-3 rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] px-3.5 py-2.5 text-xs text-[var(--ink-2)]">
              Os dados oficiais de recebimento ({EMPRESA_PAGAMENTO.banco} · Ag {EMPRESA_PAGAMENTO.agencia} · C/c{' '}
              {EMPRESA_PAGAMENTO.conta} · Titular {EMPRESA_PAGAMENTO.pixTitular}) são imutáveis para garantir rastreabilidade fiscal MEI em propostas, ordens e QR Codes Pix.
            </div>

            <div className="mt-2.5 rounded-xl border border-dashed border-[var(--line-strong)] px-3.5 py-2.5 text-xs font-medium text-[var(--ink)]">
              Geração de QR Code Pix é feita exclusivamente dentro de uma OS ou orçamento aprovado vinculado a um cliente.
            </div>
          </div>
        </div>
      ) : null}

      {tab === 'equipe' ? (
        <div className="grid gap-4 @[900px]/main:grid-cols-[1.2fr_1fr]">
          <div data-scroll-x="true" className="ios-scroll max-h-[calc(100dvh-300px)] overflow-x-auto overflow-y-auto rounded-[22px] border border-[var(--line)] bg-[var(--surface)]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-3 text-xs">
              <div>
                <div className="font-semibold text-[var(--ink)]">Contas de serviço e operadores neste terminal</div>
                <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--green-ink)]">
                  <ShieldCheck className="h-3.5 w-3.5" /> Auditoria ativa: autenticação PBKDF2-HMAC-SHA256 sem preenchimento automático nem senhas expostas.
                </div>
              </div>
            </div>
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-[var(--line)] bg-[var(--surface-muted)] text-[10px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
                  <th className="px-4 py-2.5">Usuário</th>
                  <th className="px-4 py-2.5">Perfil</th>
                  <th className="px-4 py-2.5">Último acesso</th>
                  <th className="px-4 py-2.5">Auditoria credencial</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {authUsers.map((u) => {
                  const needsInitialRotation =
                    (u.codigo === 'USR-0001' && (!u.senhaAtualizadaEm || u.senhaAtualizadaEm <= 1_733_500_000_000)) ||
                    (typeof u.senhaAtualizadaEm === 'number' && daysSinceTs(u.senhaAtualizadaEm) >= 90);
                  return (
                  <tr key={u.id}>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-[var(--ink)]">{u.nome}</div>
                      <div className="mono text-[10.5px] text-[var(--ink-3)]">
                        {u.codigo} · @{u.login}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 font-medium">{PERFIS[u.perfil].nome}</td>
                    <td className="mono px-4 py-2.5 text-[11px] text-[var(--ink-2)]">
                      {u.ultimoAcesso ? formatDateTimeBr(u.ultimoAcesso) : 'Nunca acessou'}
                    </td>
                    <td className="px-4 py-2.5">
                      {needsInitialRotation ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--amber-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--amber-ink)]">
                          <ShieldAlert className="h-3 w-3" /> Senha inicial · troque periodicamente
                        </span>
                      ) : (
                        <span className="text-[11px] text-[var(--ink-2)]">
                          Rotacionada em {u.senhaAtualizadaEm ? formatDateBr(isoOfTs(u.senhaAtualizadaEm)) : '—'}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          u.ativo ? 'bg-[var(--green-soft)] text-[var(--green-ink)]' : 'bg-[var(--surface-subtle)] text-[var(--ink-3)]'
                        }`}
                      >
                        {u.ativo ? 'Ativo' : 'Inativo'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        {(user.perfil === 'admin' || user.id === u.id) && (
                          <button
                            type="button"
                            onClick={() => {
                              setResetPassId(u.id);
                              setResetPassVal('');
                              setResetPassConfirm('');
                            }}
                            className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] px-2.5 py-1 text-[11px] font-medium"
                          >
                            <KeyRound className="h-3 w-3" /> Senha
                          </button>
                        )}
                        {user.perfil === 'admin' && u.ativo ? (
                          <button
                            type="button"
                            onClick={() => {
                              confirmWithPassword({
                                title: 'Emitir Chave de Recuperação (PDF)',
                                description: `Confirme com senha administrativa para gerar um novo código de recuperação em PDF para ${u.nome} (@${u.login}). A chave anterior será invalidada.`,
                                actionLabel: `Emitir Chave PDF (${u.login})`,
                                requiredRoles: ['admin'],
                                onAuthorized: async () => {
                                  const res = await regenerateRecoveryKey(u.id);
                                  if (!res.ok) {
                                    notify(res.error, 'error');
                                    return;
                                  }
                                  setRecoveryPrintDoc({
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
                                        recoveryKey: res.recoveryKey,
                                      },
                                      user.nome,
                                    ),
                                  });
                                },
                              });
                            }}
                            className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] px-2.5 py-1 text-[11px] font-medium"
                          >
                            <FileKey2 className="h-3 w-3" /> Chave PDF
                          </button>
                        ) : null}
                        {user.perfil === 'admin' && u.id !== user.id ? (
                          <button
                            type="button"
                            onClick={() => {
                              confirmWithPassword({
                                title: u.ativo ? 'Desativar usuário' : 'Reativar usuário',
                                description: `Autorize a alteração de status da conta ${u.nome} (@${u.login}).`,
                                actionLabel: `${u.ativo ? 'Desativar' : 'Ativar'} usuário ${u.login}`,
                                requiredRoles: ['admin'],
                                onAuthorized: () => toggleUserStatus(u.id, !u.ativo),
                              });
                            }}
                            className="pressable rounded-full border border-[var(--line)] px-2.5 py-1 text-[11px] font-medium"
                          >
                            {u.ativo ? 'Desativar' : 'Ativar'}
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>

            {resetPassId ? (
              <div className="space-y-2 border-t border-[var(--line)] bg-[var(--surface-muted)] p-3 text-xs">
                <div className="text-[11px] font-semibold text-[var(--ink)]">
                  Alterar senha de acesso (mín. 6 caracteres combinando letras, números ou símbolos)
                </div>
                <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                  <input
                    type="password"
                    autoComplete="new-password" data-lpignore="true"
                    aria-label="Nova senha do usuário"
                    value={resetPassVal}
                    onChange={(e) => setResetPassVal(e.target.value)}
                    placeholder="Nova senha de alta complexidade"
                    className="h-8 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3"
                  />
                  <input
                    type="password"
                    autoComplete="new-password" data-lpignore="true"
                    aria-label="Confirmar nova senha do usuário"
                    value={resetPassConfirm}
                    onChange={(e) => setResetPassConfirm(e.target.value)}
                    placeholder="Repita a nova senha"
                    className="h-8 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const targetId = resetPassId;
                      const nextPass = resetPassVal;
                      const complexity = validatePasswordComplexity(nextPass);
                      if (!complexity.ok) {
                        notify(complexity.error, 'error');
                        return;
                      }
                      if (nextPass !== resetPassConfirm) {
                        notify('A confirmação da nova senha não confere.', 'error');
                        return;
                      }
                      confirmWithPassword({
                        title: 'Autorizar troca de senha',
                        description: 'Informe a senha administrativa ou da própria conta para gravar a nova credencial criptografada.',
                        actionLabel: `Troca de senha (${targetId})`,
                        requiredRoles: targetId === user.id ? [user.perfil] : ['admin'],
                        ...(targetId === user.id ? { expectedLogin: user.login } : {}),
                        onAuthorized: async () => {
                          const res = await updateUserPassword(targetId, nextPass);
                          if (res.ok) {
                            setResetPassId(null);
                            setResetPassVal('');
                            setResetPassConfirm('');
                          } else {
                            notify(res.error, 'error');
                          }
                        },
                      });
                    }}
                    className="pressable rounded-full bg-[var(--ink)] px-3.5 py-1.5 text-xs font-semibold text-white"
                  >
                    Confirmar nova senha
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          <div className="rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-5 text-xs">
            <h2 className="mb-3 flex items-center gap-1.5 text-sm font-semibold">
              <UserPlus className="h-4 w-4 text-[var(--ink-2)]" /> Adicionar usuário / operador
            </h2>
            {user.perfil !== 'admin' ? (
              <p className="text-[var(--ink-3)]">Somente administradores podem cadastrar novos usuários.</p>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const complexity = validatePasswordComplexity(newUserPass);
                  if (!complexity.ok) {
                    notify(complexity.error, 'error');
                    return;
                  }
                  if (newUserPass !== newUserPassConfirm) {
                    notify('A confirmação da senha inicial não confere.', 'error');
                    return;
                  }
                  const draftUser = {
                    nome: newUserName,
                    login: newUserLogin,
                    perfil: newUserRole,
                    senha: newUserPass,
                  };
                  confirmWithPassword({
                    title: 'Autorizar criação de conta',
                    description: `Informe a senha administrativa para cadastrar ${draftUser.nome || draftUser.login} (@${draftUser.login}).`,
                    actionLabel: `Cadastrar usuário ${draftUser.login}`,
                    requiredRoles: ['admin'],
                    onAuthorized: async () => {
                      const res = await addUser(draftUser);
                      if (res.ok) {
                        setNewUserName('');
                        setNewUserLogin('');
                        setNewUserPass('');
                        setNewUserPassConfirm('');
                        setRecoveryPrintDoc({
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
                              recoveryKey: res.recoveryKey,
                            },
                            user.nome,
                          ),
                        });
                      } else {
                        notify(res.error, 'error');
                      }
                    },
                  });
                }}
                className="space-y-3"
              >
                <label className="block">
                  <span className="mb-1 block text-[var(--ink-2)]">Nome completo *</span>
                  <input
                    value={newUserName}
                    onChange={(e) => setNewUserName(e.target.value)}
                    required
                    className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="mb-1 block text-[var(--ink-2)]">Login *</span>
                    <input
                      value={newUserLogin}
                      onChange={(e) => setNewUserLogin(e.target.value)}
                      autoComplete="off"
                      data-lpignore="true"
                      required
                      className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[var(--ink-2)]">Perfil</span>
                    <select
                      value={newUserRole}
                      onChange={(e) => setNewUserRole(e.target.value as UserRole)}
                      className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-2"
                    >
                      <option value="operador">Operador</option>
                      <option value="gestor">Gestor Comercial</option>
                      <option value="admin">Administrador</option>
                    </select>
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="mb-1 block text-[var(--ink-2)]">Senha inicial *</span>
                    <input
                      type="password"
                      autoComplete="new-password" data-lpignore="true"
                      value={newUserPass}
                      onChange={(e) => setNewUserPass(e.target.value)}
                      required
                      placeholder="Mín. 6 chars (letras/números/símbolos)"
                      className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[var(--ink-2)]">Confirmar senha *</span>
                    <input
                      type="password"
                      autoComplete="new-password" data-lpignore="true"
                      aria-label="Confirmar senha inicial"
                      value={newUserPassConfirm}
                      onChange={(e) => setNewUserPassConfirm(e.target.value)}
                      required
                      placeholder="Repita a senha inicial"
                      className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
                    />
                  </label>
                </div>
                <button
                  type="submit"
                  className="pressable rounded-full bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white"
                >
                  Cadastrar usuário e gerar Chave PDF
                </button>
              </form>
            )}
          </div>
        </div>
      ) : null}

      {tab === 'legislacao' ? (
        <div className="grid gap-3 md:grid-cols-2">
          {LEGAL.map((rule) => {
            const st = db.legal[rule.id];
            const dias = st?.verificadoEm ? daysSinceTs(st.verificadoEm) : null;
            return (
              <div key={rule.id} className="rounded-[20px] border border-[var(--line)] bg-[var(--surface)] p-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <b className="text-sm text-[var(--ink)]">{rule.norma}</b>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      dias === null || dias >= db.config.diasRevisaoLegal
                        ? 'bg-[var(--amber-soft)] text-[var(--amber-ink)]'
                        : 'bg-[var(--green-soft)] text-[var(--green-ink)]'
                    }`}
                  >
                    {dias === null ? 'Revisar' : `Verificada há ${dias}d`}
                  </span>
                </div>
                <div className="mt-1 font-medium text-[var(--ink)]">{rule.tema}</div>
                <p className="mt-1.5 leading-relaxed text-[var(--ink-2)]">{rule.resumo}</p>
                <div className="mt-3 flex items-center justify-between">
                  <a
                    href={rule.fonte}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-[var(--blue)] hover:underline"
                  >
                    <ExternalLink className="h-3 w-3" /> Fonte oficial
                  </a>
                  <button
                    type="button"
                    onClick={() => markLegalVerified(rule.id, 'Conferida na fonte oficial')}
                    className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--ink)] px-3 py-1 text-[11px] font-semibold text-white"
                  >
                    <Check className="h-3 w-3 text-[var(--accent-ink)]" /> Marcar verificada
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {tab === 'numeracao' ? (
        <div data-scroll-x="true" className="ios-scroll max-h-[calc(100dvh-300px)] overflow-x-auto overflow-y-auto rounded-[22px] border border-[var(--line)] bg-[var(--surface)]">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-[var(--line)] bg-[var(--surface-muted)] text-[10px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
                <th className="px-4 py-3">Série</th>
                <th className="px-4 py-3">Último emitido</th>
                <th className="px-4 py-3">Próximo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {(Object.keys(SERIES) as Array<keyof typeof SERIES>).map((k) => {
                const n = db.seq[k] ?? 0;
                const sr = SERIES[k];
                return (
                  <tr key={k}>
                    <td className="px-4 py-2.5 font-semibold">{sr.nome}</td>
                    <td className="mono px-4 py-2.5">{n > 0 ? sr.fmt(n, Date.now()) : '—'}</td>
                    <td className="mono px-4 py-2.5 text-[var(--ink-3)]">{sr.fmt(n + 1, Date.now())}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {tab === 'dados' ? (() => {
        const isBrowserOff = typeof navigator !== 'undefined' && !navigator.onLine;
        const lastCloudTs = lastSyncedAt ?? db.config.autoBackup?.lastCloudBackupAt ?? null;
        const lastBackupStatus = db.config.autoBackup?.lastBackupStatus;
        const isCloudSynced = syncStatus === 'synced' && !isBrowserOff;
        const isCloudError = syncStatus === 'error' || lastBackupStatus === 'error';
        const isCloudSyncing = syncStatus === 'syncing';
        const overallBadge = isCloudSynced
          ? {
              label: 'Nuvem + local protegidos',
              cls: 'border-[var(--accent)]/35 bg-[var(--accent-soft)] text-[var(--accent-text)]',
            }
          : isCloudSyncing
            ? {
                label: 'Sincronizando nuvem...',
                cls: 'border-[var(--line-strong)] bg-[var(--surface-subtle)] text-[var(--ink)]',
              }
            : isCloudError
              ? {
                  label: 'Erro na nuvem · cópia local ativa',
                  cls: 'border-[var(--red)]/35 bg-[var(--red-soft)] text-[var(--red-ink)]',
                }
              : isBrowserOff || syncStatus === 'offline' || lastBackupStatus === 'offline_local'
                ? {
                    label: 'Offline local neste dispositivo',
                    cls: 'border-[var(--line-strong)] bg-[var(--surface-subtle)] text-[var(--ink)]',
                  }
                : {
                    label: 'Local ativo · conecte para nuvem',
                    cls: 'border-[var(--line-strong)] bg-[var(--surface-subtle)] text-[var(--ink-2)]',
                  };
        const cloudLabel = isCloudSynced
          ? 'Sincronizado'
          : isCloudSyncing
            ? 'Sincronizando...'
            : isCloudError
              ? 'Falha no envio'
              : isBrowserOff || syncStatus === 'offline'
                ? 'Sem internet (offline)'
                : 'Aguardando sincronização';

        return (
        <div className="space-y-4">
          <div className="max-w-2xl space-y-4 rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-5 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[var(--ink)]">Backup diário automático (24h)</h2>
                <p className="mt-0.5 text-[var(--ink-2)]">
                  Dupla proteção automática em <b>Nuvem (Supabase)</b> e <b>Offline local neste dispositivo (Windows / iOS / Android)</b>.
                </p>
              </div>
              <span
                data-testid="backup-dual-status-badge"
                className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold ${overallBadge.cls}`}
              >
                {overallBadge.label}
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                    <Cloud className="h-3.5 w-3.5" /> Nuvem (Supabase)
                  </span>
                  <span className="text-[11px] font-medium text-[var(--ink-2)]">{cloudLabel}</span>
                </div>
                <div className="mono text-[11px] text-[var(--ink-3)]">
                  Último envio: {lastCloudTs ? formatDateTimeBr(lastCloudTs) : 'ainda não registrado'}
                </div>
                <button
                  type="button"
                  onClick={() => void syncNow()}
                  disabled={isCloudSyncing}
                  className="pressable mt-1 inline-flex items-center gap-1 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 py-1 text-[11px] font-semibold text-[var(--ink)] disabled:opacity-50"
                >
                  {isCloudSyncing ? <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" /> : null}
                  Sincronizar nuvem
                </button>
              </div>

              <div className="space-y-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                    <HardDrive className="h-3.5 w-3.5" /> Offline local (Windows / iOS / Android)
                  </span>
                  <span className="text-[11px] font-medium text-[var(--ink-2)]">
                    {autoSnapshots.length} {autoSnapshots.length === 1 ? 'cópia' : 'cópias'}
                  </span>
                </div>
                <div className="mono text-[11px] text-[var(--ink-3)]">
                  Última cópia: {autoSnapshots[0] ? formatDateTimeBr(autoSnapshots[0].ts) : db.config.ultimoBackup ? formatDateTimeBr(db.config.ultimoBackup) : 'pendente'}
                </div>
                <div className="text-[11px] text-[var(--ink-3)]">IndexedDB rotativo (até 15 versões neste aparelho).</div>
              </div>
            </div>

            <div className="rounded-xl border border-dashed border-[var(--line-strong)] bg-[var(--surface-muted)]/60 px-3.5 py-2.5 text-[11px] leading-relaxed text-[var(--ink-2)]">
              Se o envio à nuvem falhar ou estiver sem internet, a cópia fica salva automaticamente neste aparelho e o
              reenvio ocorre assim que a conexão voltar.
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] px-3 py-2 font-medium text-[var(--ink)]">
                <label htmlFor="settings-autobackup-toggle" className="cursor-pointer">
                  Backup automático ativo
                </label>
                <TactileToggle
                  id="settings-autobackup-toggle"
                  checked={autoBkEnabled}
                  onChange={setAutoBkEnabled}
                  aria-label="Backup automático ativo"
                  data-testid="settings-autobackup-toggle"
                />
              </div>
              <label className="block">
                <span className="mb-1 block text-[var(--ink-2)]">A cada</span>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={autoBkEvery}
                  onChange={(e) => setAutoBkEvery(e.target.value)}
                  className="num h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[var(--ink-2)]">Período</span>
                <select
                  aria-label="Unidade de período do backup automático"
                  value={autoBkUnit}
                  onChange={(e) => setAutoBkUnit(e.target.value as AutoBackupUnit)}
                  className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-2.5"
                >
                  <option value="hours">Horas</option>
                  <option value="days">Dias</option>
                  <option value="months">Mês(es)</option>
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const every = Math.max(1, Math.round(Number(autoBkEvery) || 1));
                  updateConfig({
                    autoBackup: {
                      enabled: autoBkEnabled,
                      every,
                      unit: autoBkUnit,
                      lastRunAt: db.config.autoBackup?.lastRunAt ?? null,
                      ...(db.config.autoBackup?.lastCloudBackupAt !== undefined
                        ? { lastCloudBackupAt: db.config.autoBackup.lastCloudBackupAt }
                        : {}),
                      ...(db.config.autoBackup?.lastBackupStatus
                        ? { lastBackupStatus: db.config.autoBackup.lastBackupStatus }
                        : {}),
                    },
                  });
                }}
                className="pressable rounded-full bg-[var(--ink)] px-4 py-1.5 font-semibold text-white"
              >
                Salvar agendamento
              </button>
              {user.perfil === 'admin' ? (
                <button
                  type="button"
                  onClick={() =>
                    confirmWithPassword({
                      title: 'Gerar snapshot automático',
                      description: 'Confirme com credenciais administrativas para gravar um novo snapshot local da base.',
                      actionLabel: 'Gerar snapshot local',
                      requiredRoles: ['admin'],
                      onAuthorized: () => {
                        const json = JSON.stringify({
                          app: 'rondotanques-adesivos-erp',
                          v: db.v,
                          exportado: new Date().toISOString(),
                          state: { ...db, config: { ...db.config, cpfApiToken: '' } },
                        });
                        void saveAutoBackupSnapshot(json).then(async (snap) => {
                          if (!snap) {
                            notify('Falha ao gravar snapshot local no armazenamento do navegador.', 'error');
                            return;
                          }
                          updateConfig({
                            ultimoBackup: snap.ts,
                            autoBackup: {
                              enabled: autoBkEnabled,
                              every: Math.max(1, Math.round(Number(autoBkEvery) || 1)),
                              unit: autoBkUnit,
                              lastRunAt: snap.ts,
                              lastBackupStatus: isCloudSynced ? 'cloud' : 'offline_local',
                              ...(lastCloudTs ? { lastCloudBackupAt: lastCloudTs } : {}),
                            },
                          });
                          setAutoSnapshots(await listAutoBackupSnapshots());
                          if (!isBrowserOff) {
                            void syncNow();
                          }
                          notify('Snapshot automático salvo neste dispositivo');
                        });
                      },
                    })
                  }
                  className="pressable rounded-full border border-[var(--line-strong)] px-3.5 py-1.5 font-semibold text-[var(--ink)]"
                >
                  Gerar snapshot agora
                </button>
              ) : null}
            </div>

            {autoSnapshots.length > 0 ? (
              <div className="space-y-1.5 border-t border-[var(--line)] pt-3">
                <div className="text-[11px] font-semibold text-[var(--ink-2)]">
                  Snapshots automáticos recentes ({autoSnapshots.length})
                </div>
                <div className="max-h-40 space-y-1.5 overflow-y-auto">
                  {autoSnapshots.slice(0, 6).map((s) => (
                    <div
                      key={s.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] px-3 py-1.5"
                    >
                      <span className="mono text-[11px] text-[var(--ink)]">
                        {formatDateTimeBr(s.ts)} · {(s.sizeBytes / 1024).toFixed(1)} KB
                      </span>
                      <div className="flex gap-1.5">
                        {user.perfil === 'admin' ? (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                confirmWithPassword({
                                  title: 'Baixar snapshot automático',
                                  description: `Confirme com credenciais administrativas para baixar o snapshot de ${formatDateTimeBr(s.ts)}.`,
                                  actionLabel: `Baixar snapshot ${s.id}`,
                                  requiredRoles: ['admin'],
                                  onAuthorized: () => {
                                    const blob = new Blob([s.json], { type: 'application/json' });
                                    const url = URL.createObjectURL(blob);
                                    const a = document.createElement('a');
                                    a.href = url;
                                    a.download = `rondotanques-auto-${s.id}.json`;
                                    a.click();
                                    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                                  },
                                })
                              }
                              className="rounded-full border border-[var(--line)] bg-white px-2.5 py-0.5 text-[10.5px] font-semibold text-[var(--ink)]"
                            >
                              Baixar
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                confirmWithPassword({
                                  title: 'Restaurar snapshot automático',
                                  description: `Restaurar a base para o snapshot de ${formatDateTimeBr(s.ts)}?`,
                                  actionLabel: `Restaurar snapshot ${s.id}`,
                                  requiredRoles: ['admin'],
                                  onAuthorized: () => {
                                    importBackupJson(s.json);
                                  },
                                })
                              }
                              className="rounded-full bg-[var(--ink)] px-2.5 py-0.5 text-[10.5px] font-semibold text-white"
                            >
                              Restaurar
                            </button>
                          </>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          <div className="max-w-2xl space-y-4 rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-5 text-xs">
            <p className="text-[var(--ink-2)]">
              Último backup registrado: <b>{db.config.ultimoBackup ? formatDateTimeBr(db.config.ultimoBackup) : 'nunca'}</b>.
            </p>
          <div className="flex flex-wrap gap-2">
            {user.perfil === 'admin' ? (
              <button
                type="button"
                onClick={() =>
                  confirmWithPassword({
                    title: 'Autorizar exportação de backup',
                    description: 'Confirme com credenciais administrativas para exportar uma cópia completa da base.',
                    actionLabel: 'Exportar backup JSON',
                    requiredRoles: ['admin'],
                    onAuthorized: downloadBackup,
                  })
                }
                className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--ink)] px-4 py-2 font-semibold text-white"
              >
                <Download className="h-3.5 w-3.5" /> Exportar JSON
              </button>
            ) : null}
            <label className="pressable liquid-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-2 font-semibold text-[var(--ink)] focus-within:ring-2 focus-within:ring-[var(--ink)]">
              <Upload className="h-3.5 w-3.5" /> Importar JSON
              <input
                type="file"
                accept=".json"
                className="sr-only"
                onChange={(e) => {
                  const inputEl = e.target;
                  const f = inputEl.files?.[0];
                  if (!f) return;
                  const fileName = f.name;
                  if (f.size > 5 * 1024 * 1024) {
                    inputEl.value = '';
                    notify('Arquivo excede o limite máximo de 5 MB para backup JSON.', 'error');
                    return;
                  }
                  void f
                    .text()
                    .then((jsonText) => {
                      inputEl.value = '';
                      if (!jsonText.trim()) {
                        notify('Arquivo de backup vazio.', 'error');
                        return;
                      }
                      confirmWithPassword({
                        title: 'Autorizar importação de backup',
                        description: `A importação de "${fileName}" substituirá integralmente os registros atuais. Confirme com credenciais administrativas.`,
                        actionLabel: `Importar backup ${fileName}`,
                        requiredRoles: ['admin'],
                        onAuthorized: () => {
                          importBackupJson(jsonText);
                        },
                      });
                    })
                    .catch(() => {
                      inputEl.value = '';
                      notify('Não foi possível ler o arquivo de backup', 'error');
                    });
                }}
              />
            </label>
            <button
              type="button"
              onClick={() => {
                confirmWithPassword({
                  title: 'Zerar sistema (banco limpo)',
                  description: 'Remove todos os clientes, pedidos, lotes e financeiros deste terminal, mantendo usuários e configuração da empresa.',
                  actionLabel: 'Zerar base completa do sistema',
                  confirmLabel: 'Zerar tudo agora',
                  requiredRoles: ['admin'],
                  onAuthorized: () => resetDemo(false),
                });
              }}
              className="pressable inline-flex items-center gap-1.5 rounded-full border border-[var(--red)]/40 bg-[var(--red-soft)]/50 px-4 py-2 font-semibold text-[var(--red-ink)]"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Zerar sistema
            </button>
            {import.meta.env.DEV ? (
              <button
                type="button"
                onClick={() => {
                  confirmWithPassword({
                    title: 'Carregar dados de demonstração',
                    description: 'Popula exemplos fictícios para testes de fluxo. Você poderá zerar novamente a qualquer momento.',
                    actionLabel: 'Carregar dados demonstrativos',
                    requiredRoles: ['admin'],
                    onAuthorized: () => resetDemo(true),
                  });
                }}
                className="pressable inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] px-4 py-2 font-medium text-[var(--ink-2)]"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Carregar demonstração
              </button>
            ) : null}
          </div>
        </div>
        </div>
        );
      })() : null}
      {securityModal}
      <PrintPreviewModal doc={recoveryPrintDoc} onClose={() => setRecoveryPrintDoc(null)} />
    </div>
  );
};
