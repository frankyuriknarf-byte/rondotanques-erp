import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCopy,
  ExternalLink,
  FileCheck2,
  FileText,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import {
  NFSE_PORTAL_URL,
  buildNfseDpsDraft,
  evaluateNfseEligibility,
  formatNfseClipboardSummary,
} from '../../domain/nfse.js';
import { formatBrl } from '../../domain/money.js';
import { todayIso } from '../../domain/dates.js';
import type { Order } from '../../domain/types.js';
import { useErp } from '../../store/erpStore.js';
import { Modal } from '../ui/Overlays.js';

interface NfseEmissionModalProps {
  open: boolean;
  order: Order | null;
  onClose: () => void;
}

export const NfseEmissionModal: React.FC<NfseEmissionModalProps> = ({ open, order, onClose }) => {
  const { db, attachNf, notify } = useErp();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [codTrib, setCodTrib] = useState('14.01.01');
  const [discriminacaoCustom, setDiscriminacaoCustom] = useState<string | null>(null);
  const [nfNumero, setNfNumero] = useState('');
  const [nfChave, setNfChave] = useState('');
  const [nfData, setNfData] = useState(todayIso());
  const [copied, setCopied] = useState(false);

  const eligibility = useMemo(() => (order ? evaluateNfseEligibility(order) : null), [order]);
  const dps = useMemo(() => {
    if (!order) return null;
    const base = buildNfseDpsDraft(order, db);
    return {
      ...base,
      codigoTributacaoNacional: codTrib.trim() || base.codigoTributacaoNacional,
      discriminacao: discriminacaoCustom ?? base.discriminacao,
    };
  }, [codTrib, db, discriminacaoCustom, order]);

  if (!order || !eligibility || !dps) return null;

  const handleCopySummary = async () => {
    const text = formatNfseClipboardSummary(dps);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      notify('Dados da DPS copiados! Cole no portal nfse.gov.br.', 'ok');
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      notify('Não foi possível copiar automaticamente. Selecione e copie o texto abaixo.', 'info');
    }
  };

  const handleOpenPortal = () => {
    window.open(NFSE_PORTAL_URL, '_blank', 'noopener,noreferrer');
    setStep(3);
  };

  const handleConfirmIssued = () => {
    const num = nfNumero.trim();
    if (!num) {
      notify('Informe o número da NFS-e emitida no portal nfse.gov.br.', 'error');
      return;
    }
    const ok = attachNf(order.id, {
      modelo: 'NFS-e',
      numero: num,
      serie: 'NFS-e',
      chave: nfChave.trim(),
      emissao: nfData,
      valorCents: dps.valorServicosCents,
      fonte: 'manual',
      status: 'conferida',
    });
    if (ok) {
      notify(`NFS-e ${num} vinculada ao pedido ${dps.orderCode}.`);
      setStep(1);
      setNfNumero('');
      setNfChave('');
      onClose();
    }
  };

  const handleDismissOptional = () => {
    const ok = attachNf(order.id, {
      modelo: 'NFS-e',
      numero: 'DISPENSADA',
      serie: 'OPC',
      chave: '',
      emissao: todayIso(),
      valorCents: dps.valorServicosCents,
      fonte: 'manual',
      status: 'dispensada',
    });
    if (ok) {
      notify(`Emissão de NFS-e marcada como opcional/dispensada em ${dps.orderCode}.`, 'info');
      onClose();
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title={
        <span className="flex flex-wrap items-center gap-2">
          <FileText className="h-4 w-4 text-[var(--green)]" />
          <span>Emissão de NFS-e · {dps.orderCode}</span>
          <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ink-2)]">
            Opcional
          </span>
        </span>
      }
      subtitle="Trâmite guiado para o Portal Nacional (nfse.gov.br) — liberado após 2+ etapas concluídas"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleDismissOptional}
            className="pressable rounded-full border border-[var(--line)] px-3.5 py-2 text-xs font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
          >
            Não emitir (dispensar)
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {step > 1 ? (
              <button
                type="button"
                onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                className="pressable rounded-full border border-[var(--line)] px-3.5 py-2 text-xs font-medium text-[var(--ink-2)]"
              >
                Voltar
              </button>
            ) : null}

            {eligibility.eligible && step === 1 ? (
              <button
                type="button"
                onClick={() => setStep(2)}
                className="pressable rounded-full bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white"
              >
                Avançar para Portal nfse.gov.br
              </button>
            ) : null}

            {eligibility.eligible && step === 2 ? (
              <button
                type="button"
                onClick={handleOpenPortal}
                className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--lime)] px-4 py-2 text-xs font-bold text-[var(--lime-ink)]"
              >
                <ExternalLink className="h-3.5 w-3.5" /> Abrir nfse.gov.br e continuar
              </button>
            ) : null}

            {eligibility.eligible && step === 3 ? (
              <button
                type="button"
                onClick={handleConfirmIssued}
                className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white"
              >
                <FileCheck2 className="h-3.5 w-3.5 text-[var(--accent-ink)]" /> Registrar NFS-e emitida
              </button>
            ) : null}
          </div>
        </div>
      }
    >
      <div className="space-y-4 text-xs">
        {/* Checklist do trâmite obrigatório de >= 2 etapas */}
        <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-3.5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="font-semibold text-[var(--ink)]">
              Verificação de etapas ({eligibility.completedStages}/{eligibility.stages.length})
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ${
                eligibility.eligible
                  ? 'bg-[var(--green-soft)] text-[var(--green-ink)]'
                  : 'bg-[var(--amber-soft)] text-[var(--amber-ink)]'
              }`}
            >
              {eligibility.eligible ? 'Elegível para emissão opcional' : 'Aguardando etapas mínimas'}
            </span>
          </div>
          <div className="space-y-1.5">
            {eligibility.stages.map((st) => (
              <div key={st.id} className="flex items-center gap-2 text-[11.5px]">
                {st.done ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--green)]" />
                ) : (
                  <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--ink-3)]" />
                )}
                <span className={st.done ? 'font-medium text-[var(--ink)]' : 'text-[var(--ink-3)]'}>
                  {st.label}
                </span>
              </div>
            ))}
          </div>
          {!eligibility.eligible && eligibility.reason ? (
            <p className="mt-2.5 rounded-xl bg-[var(--amber-soft)] px-3 py-2 text-[11px] font-medium text-[var(--amber-ink)]">
              {eligibility.reason}
            </p>
          ) : null}
        </div>

        {eligibility.eligible ? (
          <>
            {/* Indicador de passos */}
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              {[
                { n: 1 as const, label: '1. Conferência DPS' },
                { n: 2 as const, label: '2. Portal nfse.gov.br' },
                { n: 3 as const, label: '3. Registrar emissão' },
              ].map((s) => (
                <button
                  key={s.n}
                  type="button"
                  onClick={() => setStep(s.n)}
                  className={`pressable rounded-full px-3 py-1 font-semibold ${
                    step === s.n
                      ? 'bg-[var(--ink)] text-white'
                      : 'bg-[var(--surface-subtle)] text-[var(--ink-2)]'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            {step === 1 ? (
              <div className="space-y-3">
                <div className="grid gap-2.5 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-3.5 sm:grid-cols-2">
                  <div>
                    <div className="text-[10.5px] text-[var(--ink-3)]">Prestador (MEI)</div>
                    <div className="font-semibold text-[var(--ink)]">{dps.prestadorRazao}</div>
                    <div className="mono text-[11px] text-[var(--ink-2)]">{dps.prestadorCnpj}</div>
                  </div>
                  <div>
                    <div className="text-[10.5px] text-[var(--ink-3)]">Tomador</div>
                    <div className="font-semibold text-[var(--ink)]">{dps.tomadorNome}</div>
                    <div className="mono text-[11px] text-[var(--ink-2)]">
                      {dps.tomadorDoc || 'CPF/CNPJ não informado no cadastro'}
                    </div>
                  </div>
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block font-medium text-[var(--ink-2)]">Código Tributação Nacional</span>
                    <input
                      value={codTrib}
                      onChange={(e) => setCodTrib(e.target.value)}
                      className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
                    />
                  </label>
                  <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] px-3 py-2">
                    <div className="text-[10.5px] text-[var(--ink-3)]">Valor dos Serviços</div>
                    <div className="num text-base font-bold text-[var(--ink)]">
                      {formatBrl(dps.valorServicosCents)}
                    </div>
                  </div>
                </div>

                <label className="block">
                  <span className="mb-1 block font-medium text-[var(--ink-2)]">Discriminação dos Serviços</span>
                  <textarea
                    rows={3}
                    value={dps.discriminacao}
                    onChange={(e) => setDiscriminacaoCustom(e.target.value)}
                    className="w-full rounded-xl border border-[var(--line-strong)] p-2.5 text-xs outline-none focus:border-[var(--ink)]"
                  />
                </label>
              </div>
            ) : null}

            {step === 2 ? (
              <div className="space-y-3">
                <div className="rounded-2xl border border-[var(--green)]/30 bg-[var(--green-soft)]/40 p-3.5">
                  <div className="flex items-start gap-2">
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--green-ink)]" />
                    <div className="text-[11.5px] text-[var(--ink)]">
                      <strong>Segurança Gov.br / nfse.gov.br:</strong> suas credenciais (CNPJ e senha) são digitadas{' '}
                      <strong>exclusivamente no site oficial</strong> <code>nfse.gov.br</code> — o ERP nunca armazena sua senha governamental.
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--ink)]">Resumo pronto para colar no Emissor Nacional</span>
                    <button
                      type="button"
                      onClick={() => void handleCopySummary()}
                      className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--ink)] px-3 py-1 text-[11px] font-semibold text-white"
                    >
                      <ClipboardCopy className="h-3 w-3 text-[var(--accent-ink)]" />
                      {copied ? 'Copiado!' : 'Copiar dados'}
                    </button>
                  </div>
                  <pre className="mono max-h-40 overflow-y-auto whitespace-pre-wrap rounded-xl bg-[var(--surface)] p-2.5 text-[11px] text-[var(--ink-2)]">
                    {formatNfseClipboardSummary(dps)}
                  </pre>
                </div>
              </div>
            ) : null}

            {step === 3 ? (
              <div className="space-y-3">
                <p className="text-[11.5px] text-[var(--ink-2)]">
                  Após emitir a nota em <code>nfse.gov.br</code>, informe o número abaixo para registrar no pedido (você também pode anexar o PDF/XML na aba Fiscal do pedido).
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block font-medium text-[var(--ink-2)]">Número da NFS-e *</span>
                    <input
                      aria-label="Número da NFS-e"
                      value={nfNumero}
                      onChange={(e) => setNfNumero(e.target.value)}
                      placeholder="Ex.: 20260000012"
                      className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block font-medium text-[var(--ink-2)]">Data de emissão</span>
                    <input
                      type="date"
                      value={nfData}
                      onChange={(e) => setNfData(e.target.value)}
                      className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
                    />
                  </label>
                </div>
                <label className="block">
                  <span className="mb-1 block font-medium text-[var(--ink-2)]">Chave de acesso / Código de verificação (opcional)</span>
                  <input
                    value={nfChave}
                    onChange={(e) => setNfChave(e.target.value)}
                    placeholder="Chave nacional de 50 dígitos ou código de verificação"
                    className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
                  />
                </label>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </Modal>
  );
};
