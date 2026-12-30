import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ClipboardCopy,
  ExternalLink,
  FileCode2,
  FileText,
  Loader2,
  Printer,
  Server,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { buildReportHtml } from '../../domain/documents.js';
import { findDuplicateNf } from '../../domain/duplicateCheck.js';
import { decodeAccessKey } from '../../domain/fiscalXml.js';
import { formatDateBr, todayIso, uid } from '../../domain/dates.js';
import { formatBrl } from '../../domain/money.js';
import {
  NFSE_API_UNCONFIGURED_MESSAGE,
  NFSE_PORTAL_URL,
  buildPurchaseNfSummary,
  isNfseApiConfigured,
} from '../../domain/nfse.js';
import type { InvoiceAttachmentMeta, PurchaseOrder } from '../../domain/types.js';
import {
  MIN_AUTHORIZER_DOC_LEN,
  MIN_EVIDENCE_JUSTIFICATION_LEN,
  appendAudit,
  getPurchaseEvidenceStatus,
  receivePurchaseOrder,
  validateMandatoryFiscalOrSignedEvidence,
} from '../../domain/workflow.js';
import { deleteAttachmentPayload, saveAttachmentPayload } from '../../store/attachmentsStore.js';
import { useErp } from '../../store/erpStore.js';
import { useSecurityConfirm } from '../auth/SecurityConfirmModal.js';
import { PrintPreviewModal, type PrintDocumentPayload } from '../print/PrintPreviewModal.js';
import { Modal } from '../ui/Overlays.js';
import { InvoiceAttachmentAndOcrTab } from './InvoiceAttachmentAndOcrTab.js';

const MAX_SIGNED_DOC_BYTES = 10 * 1024 * 1024;
const ALLOWED_SIGNED_EXT = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'xml']);

function detectSignedDocKind(ext: string): 'xml' | 'pdf' | 'image' {
  if (ext === 'xml') return 'xml';
  if (ext === 'pdf') return 'pdf';
  return 'image';
}

function readSignedFileDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => reject(new Error('Falha ao ler arquivo selecionado.'));
    reader.readAsDataURL(file);
  });
}

export async function saveSignedPurchaseFile(
  file: File,
  uploadedBy: string,
): Promise<{ ok: true; meta: InvoiceAttachmentMeta } | { ok: false; error: string }> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!ALLOWED_SIGNED_EXT.has(ext)) {
    return { ok: false, error: 'Formato inválido. Envie PDF, PNG, JPG, WEBP ou XML.' };
  }
  if (file.size <= 0 || file.size > MAX_SIGNED_DOC_BYTES) {
    return { ok: false, error: 'O comprovante deve ter entre 1 byte e 10 MB.' };
  }
  const dataUrl = await readSignedFileDataUrl(file);
  if (!dataUrl) {
    return { ok: false, error: 'Não foi possível ler o arquivo selecionado.' };
  }
  const id = `os-compra-${uid()}`;
  const saved = await saveAttachmentPayload(id, dataUrl);
  if (!saved) {
    return { ok: false, error: 'Espaço local insuficiente para salvar o comprovante.' };
  }
  const sourceKind = detectSignedDocKind(ext);
  const mimeType =
    file.type || (sourceKind === 'pdf' ? 'application/pdf' : sourceKind === 'xml' ? 'application/xml' : 'image/jpeg');
  return {
    ok: true,
    meta: {
      id,
      fileName: file.name,
      mimeType,
      sizeBytes: file.size,
      uploadedAt: Date.now(),
      uploadedBy,
      sourceKind,
    },
  };
}

interface PurchaseEvidenceExtrasProps {
  disabled: boolean;
  uploadedBy: string;
  nfAttachmentName?: string | undefined;
  signedOs: InvoiceAttachmentMeta | null;
  onSignedOsChange: (meta: InvoiceAttachmentMeta | null) => void;
  semNotaMode: boolean;
  onSemNotaModeChange: (enabled: boolean) => void;
  justificativa: string;
  onJustificativaChange: (val: string) => void;
  autorizadorDoc: string;
  onAutorizadorDocChange: (val: string) => void;
}

export const PurchaseEvidenceExtras: React.FC<PurchaseEvidenceExtrasProps> = ({
  disabled,
  uploadedBy,
  nfAttachmentName,
  signedOs,
  onSignedOsChange,
  semNotaMode,
  onSemNotaModeChange,
  justificativa,
  onJustificativaChange,
  autorizadorDoc,
  onAutorizadorDocChange,
}) => {
  const [busy, setBusy] = useState(false);
  const [uploadError, setUploadError] = useState('');

  const handleUpload = async (file: File | null) => {
    if (!file) return;
    setUploadError('');
    setBusy(true);
    try {
      const prevId = signedOs?.id ?? null;
      const res = await saveSignedPurchaseFile(file, uploadedBy);
      if (!res.ok) {
        setUploadError(res.error);
        return;
      }
      if (prevId) void deleteAttachmentPayload(prevId);
      onSignedOsChange(res.meta);
    } catch {
      setUploadError('Falha ao armazenar OS / recibo assinado.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2.5 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)]/60 p-3 text-xs">
      {nfAttachmentName ? (
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-[var(--green-soft)] px-3 py-1.5 text-[11px] font-semibold text-[var(--green-ink)]">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 break-all">Arquivo NF anexado: {nfAttachmentName}</span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold text-[var(--ink)]">OS / Recibo assinado pelo comprador</div>
          <div className="text-[11px] text-[var(--ink-3)]">
            Alternativa válida caso a NF ainda não tenha sido emitida.
          </div>
        </div>
        {!disabled ? (
          <label className="pressable inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 py-1.5 text-[11px] font-semibold text-[var(--ink)]">
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3 w-3" />}
            <span>{busy ? 'Salvando…' : signedOs ? 'Trocar OS' : 'Anexar OS / recibo'}</span>
            <input
              type="file"
              aria-label="Anexar OS ou recibo assinado"
              accept=".pdf,.png,.jpg,.jpeg,.webp,.xml"
              disabled={busy}
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                e.target.value = '';
                void handleUpload(file);
              }}
            />
          </label>
        ) : null}
      </div>

      {uploadError ? (
        <div role="alert" className="rounded-xl bg-[var(--red-soft)] px-3 py-1.5 text-[11px] font-medium text-[var(--red-ink)]">
          {uploadError}
        </div>
      ) : null}

      {signedOs ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--green)]/35 bg-[var(--green-soft)] px-3 py-1.5 text-[11px] text-[var(--green-ink)]">
          <span className="flex min-w-0 items-center gap-1.5 font-semibold">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 break-all">{signedOs.fileName}</span>
          </span>
          {!disabled ? (
            <button
              type="button"
              onClick={() => {
                void deleteAttachmentPayload(signedOs.id);
                onSignedOsChange(null);
              }}
              aria-label={`Remover OS assinada ${signedOs.fileName}`}
              className="pressable inline-flex shrink-0 items-center gap-1 font-semibold text-[var(--red-ink)] hover:underline"
            >
              <Trash2 className="h-3 w-3" /> Remover
            </button>
          ) : null}
        </div>
      ) : null}

      <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2">
        <input
          type="checkbox"
          checked={semNotaMode}
          disabled={disabled}
          onChange={(e) => onSemNotaModeChange(e.target.checked)}
          className="mt-0.5"
        />
        <span className="min-w-0 text-[11.5px] font-medium text-[var(--ink)]">
          Sem NF no momento (justificar + doc. autorizador)
        </span>
      </label>

      {semNotaMode ? (
        <div className="space-y-2 rounded-xl border border-[var(--amber)]/45 bg-[var(--amber-soft)]/70 p-3">
          <div className="flex items-start gap-2 text-[11px] font-medium text-[var(--amber-ink)]">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Recebimento sem NF / OS assinada será registrado na <strong>Auditoria</strong> e gerará alerta de atenção para regularização posterior.
            </span>
          </div>
          <label className="block">
            <span className="mb-1 flex items-center justify-between text-[11px] font-medium text-[var(--ink-2)]">
              <span>Justificativa *</span>
              <span className="mono text-[10px]">
                {justificativa.trim().length}/{MIN_EVIDENCE_JUSTIFICATION_LEN}
              </span>
            </span>
            <textarea
              aria-label="Justificativa para recebimento sem NF"
              value={justificativa}
              onChange={(e) => onJustificativaChange(e.target.value)}
              disabled={disabled}
              rows={2}
              placeholder="Explique o motivo da ausência de NF/OS (mín. 10 caracteres)"
              className="w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--ink)]"
            />
          </label>
          <label className="block">
            <span className="mb-1 flex items-center justify-between text-[11px] font-medium text-[var(--ink-2)]">
              <span>Nº do documento do autorizador (CPF/CNPJ/RG/matrícula) *</span>
              <span className="mono text-[10px]">
                {autorizadorDoc.trim().length}/{MIN_AUTHORIZER_DOC_LEN}
              </span>
            </span>
            <input
              aria-label="Documento do autorizador"
              value={autorizadorDoc}
              onChange={(e) => onAutorizadorDocChange(e.target.value)}
              disabled={disabled}
              placeholder="Ex.: 123.456.789-00 ou MAT-204"
              className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs text-[var(--ink)]"
            />
          </label>
        </div>
      ) : null}
    </div>
  );
};

interface PurchaseInvoiceModalProps {
  open: boolean;
  purchase: PurchaseOrder | null;
  onClose: () => void;
}

type PurchaseModalMode = 'anexar' | 'portal' | 'api';

function buildPurchaseDraftDoc(
  po: PurchaseOrder,
  supplierName: string,
  nfNumero: string,
  chave: string,
  operatorName: string,
  db: Parameters<typeof buildReportHtml>[6],
): PrintDocumentPayload {
  const prevTotal = po.itens.reduce(
    (acc, item) => acc + Math.round(item.qtd * item.custoUnitCents),
    0,
  );
  const totalCents = po.totalRecebidoCents ?? prevTotal;
  const rows: string[][] = po.itens.map((item) => [
    item.descricao,
    `${item.qtd} ${item.unidade}`,
    formatBrl(item.custoUnitCents),
    formatBrl(Math.round(item.qtd * item.custoUnitCents)),
  ]);
  const infoLines = [
    `Fornecedor: ${supplierName}`,
    `Previsão: ${formatDateBr(po.previsao)}`,
    `NF vinculada: ${nfNumero.trim() || 'Pendente'}`,
    chave.trim() ? `Chave: ${chave.trim()}` : '',
    'SEM VALOR FISCAL — Espelho interno para conferência',
  ]
    .filter(Boolean)
    .join(' · ');

  return {
    title: `RASCUNHO / SEM VALOR FISCAL — ${po.codigo}`,
    subtitle: infoLines,
    filename: `rascunho-nf-${po.codigo.toLowerCase()}-${todayIso()}`,
    html: buildReportHtml(
      `RASCUNHO / SEM VALOR FISCAL · COMPRA ${po.codigo}`,
      infoLines,
      ['Descrição', 'Quantidade', { t: 'Unitário', align: 'right' }, { t: 'Subtotal', align: 'right' }],
      rows,
      ['TOTAL DO PEDIDO', '', '', formatBrl(totalCents)],
      operatorName,
      db,
    ),
  };
}

export const PurchaseInvoiceModal: React.FC<PurchaseInvoiceModalProps> = ({
  open,
  purchase,
  onClose,
}) => {
  const { db, user, mutate, notify } = useErp();
  const { confirmWithPassword, securityModal } = useSecurityConfirm();
  const [mode, setMode] = useState<PurchaseModalMode>('anexar');
  const [nfNumero, setNfNumero] = useState('');
  const [chave, setChave] = useState('');
  const [anexoNf, setAnexoNf] = useState<InvoiceAttachmentMeta | null>(null);
  const [osAssinadaAnexo, setOsAssinadaAnexo] = useState<InvoiceAttachmentMeta | null>(null);
  const [semNotaMode, setSemNotaMode] = useState(false);
  const [justificativa, setJustificativa] = useState('');
  const [autorizadorDoc, setAutorizadorDoc] = useState('');
  const [copied, setCopied] = useState(false);
  const [printDoc, setPrintDoc] = useState<PrintDocumentPayload | null>(null);

  useEffect(() => {
    if (!purchase) return;
    setMode('anexar');
    setNfNumero(purchase.nf || '');
    setChave(purchase.anexoNf?.chaveAcesso ?? '');
    setAnexoNf(purchase.anexoNf ?? null);
    setOsAssinadaAnexo(purchase.osAssinadaAnexo ?? null);
    setSemNotaMode(Boolean(purchase.semNotaJustificativa && !purchase.nf));
    setJustificativa(purchase.semNotaJustificativa ?? '');
    setAutorizadorDoc(purchase.semNotaAutorizadorDoc ?? '');
    setCopied(false);
  }, [purchase]);

  const supplierName = useMemo(() => {
    if (!purchase) return '—';
    return db.fornecedores.find((f) => f.id === purchase.fornecedorId)?.nome ?? 'Fornecedor não identificado';
  }, [db.fornecedores, purchase]);

  const apiConfigured = useMemo(() => isNfseApiConfigured(), []);
  const decodedKey = useMemo(() => (chave.trim() ? decodeAccessKey(chave.trim()) : null), [chave]);

  if (!purchase) return null;

  const summaryText = buildPurchaseNfSummary(
    { ...purchase, nf: nfNumero.trim() || purchase.nf },
    supplierName,
  );
  const isOpenOrder = purchase.status === 'aberto';

  const handleCopySummary = async () => {
    try {
      await navigator.clipboard.writeText(summaryText);
      setCopied(true);
      notify('Resumo da compra copiado para conferência fiscal.', 'ok');
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      notify('Não foi possível copiar automaticamente. Selecione o texto manualmente.', 'info');
    }
  };

  const handleOpenPortal = () => {
    window.open(NFSE_PORTAL_URL, '_blank', 'noopener,noreferrer');
  };

  const handlePrintDraft = () => {
    setPrintDoc(buildPurchaseDraftDoc(purchase, supplierName, nfNumero, chave, user.nome, db));
  };

  const handleConfirmReceive = () => {
    const cleanNf = nfNumero.trim();
    const ev = validateMandatoryFiscalOrSignedEvidence({
      mode: 'compra',
      nfNumero: cleanNf,
      hasNfAttachment: Boolean(anexoNf),
      hasSignedOs: Boolean(osAssinadaAnexo),
      justificativa: semNotaMode ? justificativa : '',
      autorizadorDoc: semNotaMode ? autorizadorDoc : '',
    });
    if (!ev.ok) {
      notify(ev.error, 'error');
      return;
    }
    const mergedAnexo: InvoiceAttachmentMeta | undefined = anexoNf
      ? {
          ...anexoNf,
          ...(chave.trim() ? { chaveAcesso: chave.trim() } : {}),
        }
      : undefined;
    const payload = {
      ...(cleanNf ? { nf: cleanNf } : {}),
      ...(mergedAnexo ? { anexoNf: mergedAnexo } : {}),
      ...(osAssinadaAnexo
        ? { osAssinadaAnexo, osAssinadaAnexoId: osAssinadaAnexo.id }
        : {}),
      ...(semNotaMode && ev.kind === 'excecao_autorizada'
        ? {
            semNotaJustificativa: justificativa.trim(),
            semNotaAutorizadorDoc: autorizadorDoc.trim(),
          }
        : {}),
      exigirEvidencia: true,
      itens: purchase.itens.map((it) => ({ qtd: it.qtd, conforme: true })),
    };

    const commitReceive = (dupMatch: ReturnType<typeof findDuplicateNf>, authorizedBy?: string) => {
      const res = mutate((draft) => {
        const received = receivePurchaseOrder(draft, purchase.id, payload, user.nome);
        if (received.ok && dupMatch && authorizedBy) {
          appendAudit(
            draft,
            'DUPLICIDADE_AUTORIZADA',
            'compra',
            purchase.codigo,
            `NF duplicada ${cleanNf} autorizada por ${authorizedBy} · ${dupMatch.detalhe}`,
            authorizedBy,
            Date.now(),
            { refId: purchase.id, anteriorRef: dupMatch.refCodigo },
          );
        }
        return received;
      });
      if (!res.ok) {
        notify(res.error, 'error');
        return;
      }
      notify(
        ev.kind === 'excecao_autorizada'
          ? 'Compra recebida com exceção sem NF (registrada na auditoria).'
          : 'Compra recebida no almoxarifado',
        ev.kind === 'excecao_autorizada' ? 'info' : 'ok',
      );
      onClose();
    };

    if (cleanNf) {
      const dup = findDuplicateNf(db, cleanNf, {
        scope: 'entrada',
        excludePurchaseId: purchase.id,
        fornecedorId: purchase.fornecedorId,
        ...(chave.trim() ? { chaveNfe: chave.trim() } : {}),
      });
      if (dup) {
        confirmWithPassword({
          title: 'Nota fiscal duplicada detectada',
          description: `${dup.detalhe}. Confirmar recebimento com número repetido exige autorização administrativa ou senha mestra.`,
          actionLabel: `Autorizar NF duplicada ${cleanNf} na compra ${purchase.codigo}`,
          confirmLabel: 'Autorizar e receber',
          requiredRoles: ['admin'],
          allowMasterKey: true,
          onAuthorized: (actorName) => commitReceive(dup, actorName ?? user.nome),
        });
        return;
      }
    }
    commitReceive(null);
  };

  const savedEvidence = getPurchaseEvidenceStatus(purchase);
  const confirmButtonLabel = nfNumero.trim()
    ? 'Confirmar recebimento com NF'
    : osAssinadaAnexo
      ? 'Confirmar recebimento com OS'
      : semNotaMode
        ? 'Confirmar recebimento sem NF'
        : 'Confirmar recebimento com NF';

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        size="md"
        title={
          <span className="flex flex-wrap items-center gap-2">
            <FileText className="h-4 w-4 text-[var(--accent-text)]" />
            <span>Criar / Anexar NF · {purchase.codigo}</span>
            <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--accent-text)]">
              {purchase.status === 'recebido' ? 'Recebido' : purchase.status === 'cancelado' ? 'Cancelado' : 'Em aberto'}
            </span>
          </span>
        }
        subtitle={`${supplierName} · Previsão ${formatDateBr(purchase.previsao)}`}
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={handlePrintDraft}
              className="pressable inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
            >
              <Printer className="h-3.5 w-3.5" /> Rascunho (Sem valor fiscal)
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="pressable rounded-full border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
              >
                {isOpenOrder ? 'Cancelar' : 'Fechar'}
              </button>
              {isOpenOrder ? (
                <button
                  type="button"
                  onClick={handleConfirmReceive}
                  className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)]"
                >
                  <FileCode2 className="h-3.5 w-3.5" /> {confirmButtonLabel}
                </button>
              ) : null}
            </div>
          </div>
        }
      >
        <div className="space-y-4 text-xs">
          <div className="flex flex-wrap items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface-muted)] p-1">
            {(
              [
                ['anexar', 'Anexar XML / PDF / Foto'],
                ['portal', 'Portal nfse.gov.br'],
                ['api', 'Status da API fiscal'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setMode(id)}
                className={`pressable rounded-full px-3 py-1.5 text-[11px] font-semibold ${
                  mode === id
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                    : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === 'anexar' ? (
            <div className="space-y-3">
              {purchase.status === 'recebido' ? (
                <div
                  className={`flex flex-wrap items-center gap-2 rounded-xl px-3 py-2 text-[11px] font-semibold ${
                    savedEvidence.kind === 'excecao_autorizada' || savedEvidence.kind === 'pendente'
                      ? 'bg-[var(--amber-soft)] text-[var(--amber-ink)]'
                      : 'bg-[var(--green-soft)] text-[var(--green-ink)]'
                  }`}
                >
                  <span>{savedEvidence.label}</span>
                  {savedEvidence.kind === 'excecao_autorizada' && purchase.semNotaJustificativa ? (
                    <span className="min-w-0 break-words font-normal">
                      · {purchase.semNotaJustificativa}
                    </span>
                  ) : null}
                </div>
              ) : null}

              <div className="grid gap-2 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block font-medium text-[var(--ink-2)]">
                    Número da NF / Comprovante {!osAssinadaAnexo && !semNotaMode ? '*' : '(opcional c/ OS ou exceção)'}
                  </span>
                  <input
                    aria-label="Número da NF do pedido de compra"
                    value={nfNumero}
                    onChange={(e) => setNfNumero(e.target.value)}
                    disabled={!isOpenOrder}
                    placeholder="Ex.: 14892"
                    className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-[var(--ink)]"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block font-medium text-[var(--ink-2)]">
                    Chave de acesso (44 ou 50 dígitos)
                  </span>
                  <input
                    aria-label="Chave de acesso da NF de compra"
                    value={chave}
                    onChange={(e) => {
                      const val = e.target.value;
                      setChave(val);
                      const dec = decodeAccessKey(val);
                      if (dec?.ok && dec.numero && !nfNumero.trim()) {
                        setNfNumero(dec.numero);
                      }
                    }}
                    disabled={!isOpenOrder}
                    placeholder="Opcional — decodifica número e UF"
                    className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-[var(--ink)]"
                  />
                </label>
              </div>

              {decodedKey ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] px-3 py-2 text-[11px]">
                  <span className="min-w-0 break-all text-[var(--ink-2)]">
                    {decodedKey.modelo} · UF {decodedKey.uf} · Nº {decodedKey.numero} ·{' '}
                    <span className={decodedKey.ok ? 'font-semibold text-[var(--green-ink)]' : 'font-semibold text-[var(--amber-ink)]'}>
                      {decodedKey.ok ? 'DV válido' : 'DV pendente'}
                    </span>
                  </span>
                  <a
                    href={decodedKey.sefinPortalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="pressable inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 font-semibold text-[var(--accent-text)]"
                  >
                    <ExternalLink className="h-3 w-3" /> Consultar SEFAZ
                  </a>
                </div>
              ) : null}

              <InvoiceAttachmentAndOcrTab
                value={anexoNf}
                uploadedBy={user.nome}
                onChange={setAnexoNf}
                onApplyFields={(fields) => {
                  if (fields.nfNumero && isOpenOrder) setNfNumero(fields.nfNumero);
                  if (fields.chaveAcesso && isOpenOrder) setChave(fields.chaveAcesso);
                }}
              />

              <PurchaseEvidenceExtras
                disabled={!isOpenOrder}
                uploadedBy={user.nome}
                nfAttachmentName={anexoNf?.fileName}
                signedOs={osAssinadaAnexo}
                onSignedOsChange={setOsAssinadaAnexo}
                semNotaMode={semNotaMode}
                onSemNotaModeChange={setSemNotaMode}
                justificativa={justificativa}
                onJustificativaChange={setJustificativa}
                autorizadorDoc={autorizadorDoc}
                onAutorizadorDocChange={setAutorizadorDoc}
              />
            </div>
          ) : null}

          {mode === 'portal' ? (
            <div className="space-y-3">
              <div className="rounded-2xl border border-[var(--line)] bg-[var(--accent-soft)] p-3.5">
                <div className="flex items-start gap-2">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-text)]" />
                  <div className="min-w-0 space-y-1 text-[11.5px] text-[var(--ink)]">
                    <p>
                      O <strong>Portal Nacional nfse.gov.br</strong> exige login Gov.br e envia{' '}
                      <code>X-Frame-Options</code>, impedindo embutir o site dentro de iframe no ERP.
                      Abra sempre em nova aba segura.
                    </p>
                    <button
                      type="button"
                      onClick={handleOpenPortal}
                      className="pressable mt-1 inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-[11px] font-semibold text-[var(--accent-ink)]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> Abrir nfse.gov.br em nova aba
                    </button>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--ink)]">
                    Resumo da compra para conferência / rascunho
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopySummary()}
                    className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--surface)] px-3 py-1 text-[11px] font-semibold text-[var(--ink)] border border-[var(--line)]"
                  >
                    <ClipboardCopy className="h-3 w-3 text-[var(--accent-text)]" />
                    {copied ? 'Copiado!' : 'Copiar resumo'}
                  </button>
                </div>
                <pre className="mono max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-xl border border-[var(--line)] bg-[var(--surface)] p-2.5 text-[11px] text-[var(--ink-2)]">
                  {summaryText}
                </pre>
              </div>
            </div>
          ) : null}

          {mode === 'api' ? (
            <div className="space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-4">
              <div className="flex items-start gap-2.5">
                {apiConfigured ? (
                  <Server className="mt-0.5 h-4 w-4 shrink-0 text-[var(--green-ink)]" />
                ) : (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--amber-ink)]" />
                )}
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[var(--ink)]">
                      Integração REST fiscal
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                        apiConfigured
                          ? 'bg-[var(--green-soft)] text-[var(--green-ink)]'
                          : 'bg-[var(--amber-soft)] text-[var(--amber-ink)]'
                      }`}
                    >
                      {apiConfigured ? 'Endpoint configurado' : 'Não configurada'}
                    </span>
                  </div>
                  <p className="text-[11.5px] text-[var(--ink-2)]">
                    {apiConfigured
                      ? 'VITE_NFSE_API_URL está definida no build para emissão de NFS-e de saída. Na entrada de compras, a NF-e/NFS-e oficial é emitida pelo fornecedor e vinculada aqui via XML/PDF/OCR.'
                      : NFSE_API_UNCONFIGURED_MESSAGE}
                  </p>
                  <p className="text-[11px] text-[var(--ink-3)]">
                    Use <strong>Rascunho (Sem valor fiscal)</strong> apenas para espelho interno de conferência. O ERP nunca fabrica notas governamentais.
                  </p>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </Modal>
      <PrintPreviewModal doc={printDoc} onClose={() => setPrintDoc(null)} />
      {securityModal}
    </>
  );
};
