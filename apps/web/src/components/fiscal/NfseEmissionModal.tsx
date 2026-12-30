import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCopy,
  ExternalLink,
  FileCheck2,
  FileText,
  FileUp,
  Loader2,
  Lock,
  Printer,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { todayIso } from '../../domain/dates.js';
import { buildReportHtml } from '../../domain/documents.js';
import { findDuplicateNf } from '../../domain/duplicateCheck.js';
import { formatBrl } from '../../domain/money.js';
import {
  NFSE_API_UNCONFIGURED_MESSAGE,
  NFSE_PORTAL_URL,
  buildNfseDpsDraft,
  emitNfseViaApiAdapter,
  evaluateNfseEligibility,
  formatNfseClipboardSummary,
  isNfseApiConfigured,
  type NfseApiEmitResult,
  type NfseDpsDraft,
} from '../../domain/nfse.js';
import type { InvoiceAttachmentMeta, Order } from '../../domain/types.js';
import { useErp } from '../../store/erpStore.js';
import { useSecurityConfirm } from '../auth/SecurityConfirmModal.js';
import { PrintPreviewModal, type PrintDocumentPayload } from '../print/PrintPreviewModal.js';
import { Modal } from '../ui/Overlays.js';
import { InvoiceAttachmentAndOcrTab } from './InvoiceAttachmentAndOcrTab.js';

interface NfseEmissionModalProps {
  open: boolean;
  order: Order | null;
  onClose: () => void;
}

type EmissionChannel = 'portal' | 'anexo' | 'api';

function buildNfseInternalDraftDoc(
  dps: NfseDpsDraft,
  operatorName: string,
  db: Parameters<typeof buildReportHtml>[6],
): PrintDocumentPayload {
  const rows: string[][] = [
    ['Referência ERP', dps.orderCode],
    ['Prestador', `${dps.prestadorRazao} · CNPJ ${dps.prestadorCnpj}`],
    ['Tomador', `${dps.tomadorNome}${dps.tomadorDoc ? ` · ${dps.tomadorDoc}` : ''}`],
    ['Município', dps.tomadorCidade],
    ['Código Tributação Nacional', dps.codigoTributacaoNacional],
    ['Valor dos Serviços', formatBrl(dps.valorServicosCents)],
    ['Discriminação', dps.discriminacao],
  ];
  return {
    title: `RASCUNHO / SEM VALOR FISCAL — ${dps.orderCode}`,
    subtitle: 'Espelho interno da DPS — não substitui NFS-e oficial emitida no portal nfse.gov.br',
    filename: `rascunho-nfse-${dps.orderCode.toLowerCase()}-${todayIso()}`,
    html: buildReportHtml(
      `RASCUNHO / SEM VALOR FISCAL · NFS-e ${dps.orderCode}`,
      'Documento interno de conferência da DPS — sem valor fiscal',
      ['Campo', 'Conteúdo'],
      rows,
      undefined,
      operatorName,
      db,
    ),
  };
}

export const NfseEmissionModal: React.FC<NfseEmissionModalProps> = ({ open, order, onClose }) => {
  const { db, user, attachNf, notify } = useErp();
  const { confirmWithPassword, securityModal } = useSecurityConfirm();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [channel, setChannel] = useState<EmissionChannel>('portal');
  const [codTrib, setCodTrib] = useState('14.01.01');
  const [discriminacaoCustom, setDiscriminacaoCustom] = useState<string | null>(null);
  const [nfNumero, setNfNumero] = useState('');
  const [nfChave, setNfChave] = useState('');
  const [nfData, setNfData] = useState(todayIso());
  const [protocolo, setProtocolo] = useState('');
  const [emitNome, setEmitNome] = useState('');
  const [emitCnpj, setEmitCnpj] = useState('');
  const [anexoNf, setAnexoNf] = useState<InvoiceAttachmentMeta | null>(null);
  const [copied, setCopied] = useState(false);
  const [apiBusy, setApiBusy] = useState(false);
  const [apiResult, setApiResult] = useState<NfseApiEmitResult | null>(null);
  const [printDoc, setPrintDoc] = useState<PrintDocumentPayload | null>(null);

  useEffect(() => {
    if (!order) return;
    setStep(1);
    setChannel('portal');
    setCodTrib('14.01.01');
    setDiscriminacaoCustom(null);
    setNfNumero('');
    setNfChave('');
    setNfData(todayIso());
    setProtocolo('');
    setEmitNome('');
    setEmitCnpj('');
    setAnexoNf(null);
    setCopied(false);
    setApiBusy(false);
    setApiResult(null);
  }, [order?.id]);

  const eligibility = useMemo(() => (order ? evaluateNfseEligibility(order) : null), [order]);
  const apiConfigured = useMemo(() => isNfseApiConfigured(), []);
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
    try {
      await navigator.clipboard.writeText(formatNfseClipboardSummary(dps));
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

  const handleEmitViaApi = async () => {
    setApiBusy(true);
    setApiResult(null);
    try {
      const res = await emitNfseViaApiAdapter(dps);
      setApiResult(res);
      if (res.ok) {
        if (res.numero) setNfNumero(res.numero);
        if (res.chave) setNfChave(res.chave);
        if (res.protocolo) setProtocolo(res.protocolo);
        notify('Resposta recebida da API fiscal. Confira os dados e registre no pedido.', 'ok');
      } else {
        notify(res.error ?? NFSE_API_UNCONFIGURED_MESSAGE, res.configured ? 'error' : 'info');
      }
    } finally {
      setApiBusy(false);
    }
  };

  const handleConfirmIssued = () => {
    const num = nfNumero.trim();
    if (!num) {
      notify('Informe o número da NFS-e emitida no portal nfse.gov.br.', 'error');
      return;
    }
    const payload: NonNullable<Order['nf']> = {
      modelo: 'NFS-e',
      numero: num,
      serie: 'NFS-e',
      chave: nfChave.trim(),
      emissao: nfData,
      valorCents: dps.valorServicosCents,
      fonte: anexoNf ? (anexoNf.sourceKind === 'xml' ? 'xml' : 'ocr') : 'manual',
      status: 'conferida',
      ...(anexoNf ? { anexoNf } : {}),
      ...(protocolo.trim() ? { protocolo: protocolo.trim() } : {}),
      ...(emitNome.trim() ? { emitNome: emitNome.trim() } : {}),
      ...(emitCnpj.trim() ? { emitCnpj: emitCnpj.trim() } : {}),
    };
    const dup = findDuplicateNf(db, num, {
      scope: 'saida',
      excludeOrderId: order.id,
      ...(payload.chave ? { chaveNfe: payload.chave } : {}),
    });
    if (dup) {
      confirmWithPassword({
        title: 'Nota fiscal duplicada detectada',
        description: `${dup.detalhe}. Vincular uma nota fiscal repetida exige autorização administrativa ou senha mestra.`,
        actionLabel: `Autorizar NFS-e duplicada ${num} no pedido ${dps.orderCode}`,
        confirmLabel: 'Autorizar e registrar',
        requiredRoles: ['admin'],
        allowMasterKey: true,
        onAuthorized: (actorName) => {
          if (attachNf(order.id, payload, { authorizedBy: actorName ?? user.nome })) {
            notify(`NFS-e ${num} vinculada ao pedido ${dps.orderCode}.`);
            onClose();
          }
        },
      });
      return;
    }
    if (attachNf(order.id, payload)) {
      notify(`NFS-e ${num} vinculada ao pedido ${dps.orderCode}.`);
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
    <>
      <Modal
        open={open}
        onClose={onClose}
        size="md"
        title={
          <span className="flex flex-wrap items-center gap-2">
            <FileText className="h-4 w-4 text-[var(--accent-text)]" />
            <span>Emissão de NFS-e · {dps.orderCode}</span>
            <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--accent-text)]">
              Opcional
            </span>
          </span>
        }
        subtitle="Trâmite guiado para o Portal Nacional (nfse.gov.br) — liberado após 2+ etapas concluídas"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDismissOptional}
                className="pressable rounded-full border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
              >
                Não emitir (dispensar)
              </button>
              <button
                type="button"
                onClick={() => setPrintDoc(buildNfseInternalDraftDoc(dps, user.nome, db))}
                className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-xs font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
              >
                <Printer className="h-3.5 w-3.5" /> Rascunho (Sem valor fiscal)
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {step > 1 ? (
                <button
                  type="button"
                  onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                  className="pressable rounded-full border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--ink-2)]"
                >
                  Voltar
                </button>
              ) : null}

              {eligibility.eligible && step === 1 ? (
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="pressable rounded-full bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)]"
                >
                  Escolher canal de emissão
                </button>
              ) : null}

              {eligibility.eligible && step === 2 ? (
                <button
                  type="button"
                  onClick={channel === 'portal' ? handleOpenPortal : () => setStep(3)}
                  className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)]"
                >
                  {channel === 'portal' ? (
                    <>
                      <ExternalLink className="h-3.5 w-3.5" /> Abrir nfse.gov.br e continuar
                    </>
                  ) : (
                    <>
                      <FileUp className="h-3.5 w-3.5" /> Ir para registro / anexo
                    </>
                  )}
                </button>
              ) : null}

              {eligibility.eligible && step === 3 ? (
                <button
                  type="button"
                  onClick={handleConfirmIssued}
                  className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)]"
                >
                  <FileCheck2 className="h-3.5 w-3.5" /> Registrar NFS-e emitida
                </button>
              ) : null}
            </div>
          </div>
        }
      >
        <div className="space-y-4 text-xs">
          {/* Checklist do trâmite obrigatório de >= 2 etapas */}
          <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-3.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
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
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--green-ink)]" />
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
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {[
                  { n: 1 as const, label: '1. Conferência DPS' },
                  { n: 2 as const, label: '2. Canal de emissão (3 modos)' },
                  { n: 3 as const, label: '3. Registrar / Anexar NF' },
                ].map((s) => (
                  <button
                    key={s.n}
                    type="button"
                    onClick={() => setStep(s.n)}
                    className={`pressable rounded-full px-3 py-1 font-semibold ${
                      step === s.n
                        ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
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
                    <div className="min-w-0">
                      <div className="text-[10.5px] text-[var(--ink-3)]">Prestador (MEI)</div>
                      <div className="font-semibold text-[var(--ink)]">{dps.prestadorRazao}</div>
                      <div className="mono text-[11px] text-[var(--ink-2)]">{dps.prestadorCnpj}</div>
                    </div>
                    <div className="min-w-0">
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
                        className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-[var(--ink)]"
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
                      className="w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] p-2.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                    />
                  </label>
                </div>
              ) : null}

              {step === 2 ? (
                <div className="space-y-3">
                  <div className="grid gap-2 sm:grid-cols-3">
                    {(
                      [
                        { id: 'portal' as const, title: '1. Portal nfse.gov.br', sub: 'Nova aba + copiar DPS' },
                        { id: 'anexo' as const, title: '2. Anexar PDF / XML', sub: 'Nota já emitida' },
                        {
                          id: 'api' as const,
                          title: '3. API fiscal REST',
                          sub: apiConfigured ? 'Endpoint configurado' : 'Não configurada',
                        },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setChannel(opt.id)}
                        className={`pressable rounded-2xl border p-3 text-left transition-colors ${
                          channel === opt.id
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                            : 'border-[var(--line)] bg-[var(--surface)] hover:border-[var(--line-strong)]'
                        }`}
                      >
                        <div className="font-semibold text-[var(--ink)]">{opt.title}</div>
                        <div className="mt-0.5 text-[10.5px] text-[var(--ink-2)]">{opt.sub}</div>
                      </button>
                    ))}
                  </div>

                  {channel === 'portal' ? (
                    <div className="space-y-3">
                      <div className="rounded-2xl border border-[var(--line)] bg-[var(--accent-soft)] p-3.5">
                        <div className="flex items-start gap-2">
                          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-text)]" />
                          <div className="min-w-0 text-[11.5px] text-[var(--ink)]">
                            <strong>Por que abre em nova aba?</strong> O Portal Nacional{' '}
                            <code>nfse.gov.br</code> exige autenticação Gov.br e envia{' '}
                            <code>X-Frame-Options</code>, impedindo embutimento por iframe dentro do ERP.
                            Suas credenciais nunca passam pelo sistema.
                          </div>
                        </div>
                      </div>

                      <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-3">
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--ink)]">
                            Resumo da DPS pronto para colar no Emissor Nacional
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleCopySummary()}
                            className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 py-1 text-[11px] font-semibold text-[var(--ink)]"
                          >
                            <ClipboardCopy className="h-3 w-3 text-[var(--accent-text)]" />
                            {copied ? 'Copiado!' : 'Copiar DPS'}
                          </button>
                        </div>
                        <pre className="mono max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-xl border border-[var(--line)] bg-[var(--surface)] p-2.5 text-[11px] text-[var(--ink-2)]">
                          {formatNfseClipboardSummary(dps)}
                        </pre>
                      </div>
                    </div>
                  ) : null}

                  {channel === 'anexo' ? (
                    <div className="space-y-2.5 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-4">
                      <p className="text-[11.5px] text-[var(--ink-2)]">
                        Já emitiu a NFS-e pelo Emissor Nacional ou outro sistema autorizado? Avance para o passo 3 para importar o <strong>XML, PDF ou foto</strong> (OCR local), decodificar a chave e vincular o número real ao pedido.
                      </p>
                      <button
                        type="button"
                        onClick={() => setStep(3)}
                        className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-[11px] font-semibold text-[var(--accent-ink)]"
                      >
                        <FileUp className="h-3.5 w-3.5" /> Anexar PDF / XML e registrar
                      </button>
                    </div>
                  ) : null}

                  {channel === 'api' ? (
                    <div className="space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-4">
                      <div className="flex items-start gap-2">
                        <AlertCircle
                          className={`mt-0.5 h-4 w-4 shrink-0 ${
                            apiConfigured ? 'text-[var(--green-ink)]' : 'text-[var(--amber-ink)]'
                          }`}
                        />
                        <div className="min-w-0 space-y-1 text-[11.5px] text-[var(--ink-2)]">
                          <div className="font-semibold text-[var(--ink)]">
                            Envio via API fiscal ({apiConfigured ? 'endpoint HTTPS detectado' : 'não configurada'})
                          </div>
                          <p>
                            {apiConfigured
                              ? 'O envio envia a DPS em JSON para o backend configurado em VITE_NFSE_API_URL. Nenhuma chave ou certificado é salvo no navegador.'
                              : NFSE_API_UNCONFIGURED_MESSAGE}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={apiBusy}
                          onClick={() => void handleEmitViaApi()}
                          className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-[11px] font-semibold text-[var(--accent-ink)] disabled:opacity-60"
                        >
                          {apiBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Send className="h-3.5 w-3.5" />
                          )}
                          {apiBusy ? 'Enviando DPS…' : 'Testar envio via API'}
                        </button>
                        <button
                          type="button"
                          onClick={handleOpenPortal}
                          className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-[11px] font-medium text-[var(--ink)]"
                        >
                          <ExternalLink className="h-3 w-3" /> Usar Portal nfse.gov.br
                        </button>
                      </div>

                      {apiResult ? (
                        <div
                          role={apiResult.ok ? 'status' : 'alert'}
                          className={`rounded-xl border px-3 py-2.5 text-[11px] ${
                            apiResult.ok
                              ? 'border-[var(--green)]/35 bg-[var(--green-soft)] text-[var(--green-ink)]'
                              : apiResult.configured
                                ? 'border-[var(--red)]/35 bg-[var(--red-soft)] text-[var(--red-ink)]'
                                : 'border-[var(--amber)]/35 bg-[var(--amber-soft)] text-[var(--amber-ink)]'
                          }`}
                        >
                          {apiResult.ok ? (
                            <div className="space-y-1">
                              <div className="font-semibold">
                                NFS-e retornada pela API {apiResult.numero ? `· Nº ${apiResult.numero}` : ''}
                              </div>
                              {apiResult.chave ? (
                                <div className="mono min-w-0 break-all">{apiResult.chave}</div>
                              ) : null}
                              <button
                                type="button"
                                onClick={() => setStep(3)}
                                className="mt-1 underline font-semibold"
                              >
                                Revisar e vincular no passo 3
                              </button>
                            </div>
                          ) : (
                            <span>{apiResult.error ?? 'Falha ao consultar API fiscal.'}</span>
                          )}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {step === 3 ? (
                <div className="space-y-3">
                  <p className="text-[11.5px] text-[var(--ink-2)]">
                    Informe o número real retornado por <code>nfse.gov.br</code> ou pela API fiscal e, se desejar, anexe o PDF/XML abaixo para preencher automaticamente os campos.
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="block">
                      <span className="mb-1 block font-medium text-[var(--ink-2)]">Número da NFS-e *</span>
                      <input
                        aria-label="Número da NFS-e"
                        value={nfNumero}
                        onChange={(e) => setNfNumero(e.target.value)}
                        placeholder="Ex.: 20260000012"
                        className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-[var(--ink)]"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block font-medium text-[var(--ink-2)]">Data de emissão</span>
                      <input
                        type="date"
                        value={nfData}
                        onChange={(e) => setNfData(e.target.value)}
                        className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-[var(--ink)]"
                      />
                    </label>
                  </div>
                  <label className="block">
                    <span className="mb-1 block font-medium text-[var(--ink-2)]">
                      Chave de acesso / Código de verificação (opcional)
                    </span>
                    <input
                      value={nfChave}
                      onChange={(e) => setNfChave(e.target.value)}
                      placeholder="Chave nacional de 50 dígitos ou código de verificação"
                      className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-[var(--ink)]"
                    />
                  </label>
                  {nfChave.trim().length > 20 ? (
                    <div className="mono min-w-0 break-all rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] px-3 py-1.5 text-[10.5px] text-[var(--ink-2)]">
                      {nfChave.trim()}
                    </div>
                  ) : null}

                  <InvoiceAttachmentAndOcrTab
                    value={anexoNf}
                    uploadedBy={user.nome}
                    onChange={setAnexoNf}
                    onApplyFields={(fields) => {
                      if (fields.nfNumero) setNfNumero(fields.nfNumero);
                      if (fields.chaveAcesso) setNfChave(fields.chaveAcesso);
                      if (fields.dataEmissao) setNfData(fields.dataEmissao);
                      if (fields.emitNome) setEmitNome(fields.emitNome);
                      if (fields.emitCnpj) setEmitCnpj(fields.emitCnpj);
                    }}
                  />
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </Modal>
      <PrintPreviewModal doc={printDoc} onClose={() => setPrintDoc(null)} />
      {securityModal}
    </>
  );
};
