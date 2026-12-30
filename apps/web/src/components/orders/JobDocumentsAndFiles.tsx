import React, { useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  Award,
  Check,
  Download,
  ExternalLink,
  FileCode2,
  FileSpreadsheet,
  Paperclip,
  Printer,
  QrCode,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { calcOrderTotals, orderCode } from '../../domain/calc.js';
import { UN_CURTA } from '../../domain/constants.js';
import { formatDateBr, formatDateTimeBr, todayIso } from '../../domain/dates.js';
import { findDuplicateNf } from '../../domain/duplicateCheck.js';
import {
  buildDeliveryWarrantyHtml,
  buildProposalHtml,
  buildReceiptHtml,
  buildWorkOrderHtml,
} from '../../domain/documents.js';
import type { InvoiceAttachmentMeta } from '../../domain/types.js';
import { useSecurityConfirm } from '../auth/SecurityConfirmModal.js';
import { InvoiceAttachmentAndOcrTab } from '../fiscal/InvoiceAttachmentAndOcrTab.js';
import { decodeAccessKey, parseNfeXml } from '../../domain/fiscalXml.js';
import { formatBrl, parseMoneyToCents, splitInstallments } from '../../domain/money.js';
import { NFSE_PORTAL_URL } from '../../domain/nfse.js';
import type { AttachmentCategory, FinancialEntry, Order, OrderAttachment } from '../../domain/types.js';
import { getOrderEvidenceStatus } from '../../domain/workflow.js';
import { loadAttachmentPayload } from '../../store/attachmentsStore.js';
import { useErp } from '../../store/erpStore.js';
import { PixQrModal, type PixAmountOption, type PixChargeDescriptor } from '../finance/PixPaymentCard.js';
import { PrintPreviewModal, type PrintDocumentPayload } from '../print/PrintPreviewModal.js';
import { Modal } from '../ui/Overlays.js';

interface JobDocumentsBarProps {
  order: Order;
  finList: FinancialEntry[];
}

export const JobDocumentsBar: React.FC<JobDocumentsBarProps> = ({ order, finList }) => {
  const { db, user, autoSettleOrder, notify } = useErp();
  const [printDoc, setPrintDoc] = useState<PrintDocumentPayload | null>(null);
  const [pixCharge, setPixCharge] = useState<PixChargeDescriptor | null>(null);
  const receivables = finList.filter((f) => f.tipo === 'receber' && !f.cancelado);
  const unpaidReceivables = receivables.filter((f) => !f.pago);
  const firstPaid = receivables.find((f) => f.pago) ?? finList.find((f) => f.pago && !f.cancelado);
  const isDraftOrClosed = order.fase === 'orcamento' || order.fase === 'cancelado' || order.fase === 'perdido';
  const isFullyPaid = order.fase !== 'orcamento' && receivables.length > 0 && unpaidReceivables.length === 0;

  const openOrderPix = () => {
    if (isDraftOrClosed) {
      notify('Aprove o orçamento antes de liberar pagamentos via Pix ou Cartão.', 'error');
      return;
    }
    if (isFullyPaid) {
      notify('Pagamento já executado integralmente para este pedido.', 'info');
      return;
    }
    const totals = calcOrderTotals(order, db);
    const totalCents = order.totalCents ?? totals.totalCents;
    const openCents = unpaidReceivables.reduce((a, f) => a + f.valorCents, 0);
    const parcels = splitInstallments(totalCents, order.condicao);
    const client = db.clientes.find((c) => c.id === order.clienteId);
    const code = orderCode(order);

    const isOperator = user.perfil === 'operador';
    const presets: PixAmountOption[] = [];
    if (openCents > 0) {
      presets.push({
        id: 'saldo',
        label: 'Saldo em aberto',
        cents: openCents,
        ...(unpaidReceivables.length === 1 && unpaidReceivables[0]?.id ? { entryId: unpaidReceivables[0].id } : {}),
      });
    }
    if (unpaidReceivables.length > 1 && unpaidReceivables[0]) {
      presets.push({
        id: 'parcela',
        label: 'Próxima parcela',
        cents: unpaidReceivables[0].valorCents,
        entryId: unpaidReceivables[0].id,
      });
    }
    if (totalCents > 0 && totalCents !== openCents) {
      presets.push({ id: 'total', label: 'Total do serviço', cents: totalCents });
    }
    if (openCents === 0 && parcels.length > 1 && parcels[0] && parcels[0].valorCents !== totalCents) {
      presets.push({ id: 'entrada', label: '1ª parcela', cents: parcels[0].valorCents });
    }

    const defaultCents = presets[0]?.cents ?? totalCents;
    setPixCharge({
      title: `QR Code Pix · ${code}`,
      subtitle: 'Valor bloqueado conforme orçamento aprovado',
      amountCents: defaultCents,
      txid: code,
      description: order.itens[0]?.desc || code,
      serviceLabel: `${code}${client ? ` · ${client.nome}` : ''}`,
      ...(presets.length > 0 ? { presets } : {}),
      allowCustomAmount: false,
      ...(isOperator
        ? {}
        : {
            onConfirmPaidPix: (selected, proofRef) => {
              const chosenEntryId =
                selected?.entryId ?? (unpaidReceivables.length === 1 ? unpaidReceivables[0]?.id : undefined);
              return autoSettleOrder(order.id, 'PIX', proofRef ?? '', chosenEntryId);
            },
          }),
    });
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)]/70 p-2.5">
        <span className="mr-1 text-[10.5px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
          Emissões A4
        </span>
        <button
          type="button"
          onClick={() =>
            setPrintDoc({
              title: `Proposta Comercial · ${order.codigo}`,
              subtitle: 'Documento completo ao cliente',
              filename: `proposta-${order.codigo.toLowerCase()}`,
              html: buildProposalHtml(db, order.id, user.nome),
            })
          }
          className="pressable liquid-glass inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold text-[var(--ink)]"
        >
          <Printer className="h-3 w-3" /> Proposta
        </button>

        <button
          type="button"
          onClick={() =>
            setPrintDoc({
              title: `Ordem de Serviço · ${order.ov || order.codigo}`,
              subtitle: 'Guia de produção com código de rastreio e insumos',
              filename: `os-${(order.ov || order.codigo).toLowerCase()}`,
              html: buildWorkOrderHtml(db, order.id, user.nome),
            })
          }
          className="pressable liquid-glass inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold text-[var(--ink)]"
        >
          <FileSpreadsheet className="h-3 w-3" /> Ordem de Serviço
        </button>

        <button
          type="button"
          onClick={() =>
            setPrintDoc({
              title: `Certificado de Garantia · ${order.ov || order.codigo}`,
              subtitle: order.garantiaAte
                ? `Válida até ${formatDateBr(order.garantiaAte)}`
                : 'Termo de entrega e certificado técnico',
              filename: `garantia-${(order.ov || order.codigo).toLowerCase()}`,
              html: buildDeliveryWarrantyHtml(db, order.id, user.nome),
            })
          }
          className="pressable liquid-glass inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold text-[var(--ink)]"
        >
          <Award className="h-3 w-3 text-[var(--green)]" /> Garantia
        </button>

        {order.fase === 'orcamento' ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-[10.5px] font-medium text-[var(--ink-3)]">
            Pix liberado após aprovação
          </span>
        ) : isFullyPaid ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--green-soft)] px-2.5 py-1 text-[10.5px] font-bold text-[var(--green-ink)]">
            <Check className="h-3 w-3" /> Pagamento já executado
          </span>
        ) : order.fase !== 'cancelado' && order.fase !== 'perdido' && user.perfil !== 'operador' ? (
          <button
            type="button"
            onClick={openOrderPix}
            className="pressable liquid-glass inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold text-[var(--ink)]"
          >
            <QrCode className="h-3 w-3 text-[var(--green)]" /> QR Pix
          </button>
        ) : null}

        {firstPaid ? (
          <button
            type="button"
            onClick={() =>
              setPrintDoc({
                title: `Recibo · ${firstPaid.recibo || firstPaid.codigo}`,
                subtitle: 'Comprovante de pagamento em 2 vias',
                filename: `recibo-${(firstPaid.recibo || firstPaid.codigo).toLowerCase()}`,
                html: buildReceiptHtml(db, firstPaid.id, user.nome),
              })
            }
            className="pressable liquid-glass inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold text-[var(--ink)]"
          >
            <ShieldCheck className="h-3 w-3 text-[var(--blue)]" /> Recibo (2 vias)
          </button>
        ) : null}
      </div>

      <PrintPreviewModal doc={printDoc} onClose={() => setPrintDoc(null)} />
      <PixQrModal charge={pixCharge} onClose={() => setPixCharge(null)} />
    </>
  );
};

interface JobItemsSectionProps {
  order: Order;
}

export const JobItemsSection: React.FC<JobItemsSectionProps> = ({ order }) => {
  const { db, moveOrderItemVehicle } = useErp();
  const clientVehicles = db.veiculos.filter((v) => v.clienteId === order.clienteId && !v.inativo);

  return (
    <div>
      <h4 className="mb-2 text-[11px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
        Itens ({order.itens.length})
      </h4>
      <div className="divide-y divide-[var(--line)] rounded-2xl border border-[var(--line)]">
        {order.itens.map((i) => (
          <div key={i.id} className="space-y-1.5 px-3.5 py-2.5 text-xs">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-medium text-[var(--ink)]">{i.desc}</div>
                <div className="text-[11px] text-[var(--ink-3)]">
                  {i.qtd} {UN_CURTA[i.unid]} × {formatBrl(i.precoUnitCents)}
                  {i.conjuntoParte ? ` · ${i.conjuntoParte}` : ''}
                </div>
              </div>
              <div className="num font-semibold text-[var(--ink)]">{formatBrl(i.totalCents)}</div>
            </div>

            {clientVehicles.length > 0 ? (
              <div className="flex items-center gap-1.5 text-[11px]">
                <ArrowRightLeft className="h-3 w-3 text-[var(--ink-3)]" />
                <span className="text-[var(--ink-3)]">Veículo / parte:</span>
                <select
                  value={i.veiculoId ?? ''}
                  onChange={(e) => {
                    const nextVid = e.target.value || null;
                    const veh = nextVid ? clientVehicles.find((v) => v.id === nextVid) : null;
                    moveOrderItemVehicle(order.id, i.id, nextVid, veh?.tipo);
                  }}
                  aria-label={`Veículo do item ${i.desc}`}
                  className="mono h-6 rounded-md border border-[var(--line)] bg-[var(--surface-muted)] px-1.5 text-[10.5px] font-semibold"
                >
                  <option value="">Avulso / sem placa</option>
                  {clientVehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.placa} ({v.tipo})
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
};

interface JobNfXmlPanelProps {
  order: Order;
  initialValorReais: string;
  onDone: () => void;
}

export const JobNfXmlPanel: React.FC<JobNfXmlPanelProps> = ({ order, initialValorReais, onDone }) => {
  const { db, user, attachNf, notify } = useErp();
  const { confirmWithPassword, securityModal } = useSecurityConfirm();
  const [modelo, setModelo] = useState<string>(order.nf?.modelo ?? 'NFS-e');
  const [numero, setNumero] = useState(order.nf?.numero ?? '');
  const [serie, setSerie] = useState(order.nf?.serie ?? '');
  const [emissao, setEmissao] = useState(order.nf?.emissao ?? todayIso());
  const [valor, setValor] = useState(
    order.nf?.valorCents ? (order.nf.valorCents / 100).toFixed(2).replace('.', ',') : initialValorReais,
  );
  const [chave, setChave] = useState(order.nf?.chave ?? '');
  const [emitNome, setEmitNome] = useState(order.nf?.emitNome ?? '');
  const [emitCnpj, setEmitCnpj] = useState(order.nf?.emitCnpj ?? '');
  const [protocolo, setProtocolo] = useState(order.nf?.protocolo ?? '');
  const [anexoNf, setAnexoNf] = useState<InvoiceAttachmentMeta | null>(order.nf?.anexoNf ?? null);

  const handleChaveChange = (raw: string) => {
    setChave(raw);
    const decoded = decodeAccessKey(raw);
    if (decoded?.ok) {
      setModelo(
        decoded.modelo === 'NF-e' ? 'NF-e' : decoded.modelo === 'NFC-e' ? 'NFC-e' : 'NFS-e',
      );
      if (decoded.serie) setSerie(decoded.serie);
      if (decoded.numero) setNumero(decoded.numero);
      if (!emitCnpj && decoded.cnpj) setEmitCnpj(decoded.cnpj);
    }
  };

  const handleXmlUpload = async (file: File) => {
    try {
      if (file.size > 2 * 1024 * 1024 || !file.name.toLowerCase().endsWith('.xml')) {
        notify('Selecione um arquivo XML válido de até 2 MB.', 'error');
        return;
      }
      const txt = await file.text();
      const parsed = parseNfeXml(txt);
      if (!parsed) {
        notify('XML não reconhecido como NF-e ou NFS-e padrão.', 'error');
        return;
      }
      if (parsed.modelo) setModelo(parsed.modelo);
      if (parsed.numero) setNumero(parsed.numero);
      if (parsed.serie) setSerie(parsed.serie);
      if (parsed.emissao) setEmissao(parsed.emissao);
      if (parsed.valorCents) setValor((parsed.valorCents / 100).toFixed(2).replace('.', ','));
      if (parsed.chave) setChave(parsed.chave);
      if (parsed.emitNome) setEmitNome(parsed.emitNome);
      if (parsed.emitCnpj) setEmitCnpj(parsed.emitCnpj);
      if (parsed.protocolo) setProtocolo(parsed.protocolo);
      notify(`XML importado: ${parsed.modelo} nº ${parsed.numero}`, 'ok');
    } catch {
      notify('Falha ao ler arquivo XML selecionado.', 'error');
    }
  };

  return (
    <div className="space-y-3 rounded-2xl border border-[var(--line-strong)] bg-[var(--surface-muted)] p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-[var(--ink)]">Registrar Nota Fiscal / XML NF-e</span>
        <div className="flex flex-wrap items-center gap-1.5">
          <a
            href={NFSE_PORTAL_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-text)]"
          >
            <ExternalLink className="h-3 w-3" /> nfse.gov.br
          </a>
          <label className="pressable liquid-glass inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold text-[var(--ink)]">
            <FileCode2 className="h-3.5 w-3.5" /> Importar XML
            <input
              type="file"
              accept=".xml"
              hidden
              onChange={(e) => {
                const el = e.target;
                const file = el.files?.[0];
                el.value = '';
                if (file) void handleXmlUpload(file);
              }}
            />
          </label>
        </div>
      </div>
      <p className="text-[11px] text-[var(--ink-3)]">
        O portal oficial <code>nfse.gov.br</code> exige login Gov.br e bloqueia iframe (<code>X-Frame-Options</code>). Emita em nova aba e registre/anexe o XML ou PDF abaixo.
      </p>

      <input
        value={chave}
        onChange={(e) => handleChaveChange(e.target.value)}
        placeholder="Chave de acesso (44 ou 50 dígitos — decodifica número e modelo)"
        className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
      />

      <div className="grid gap-2 sm:grid-cols-4">
        <select
          value={modelo}
          onChange={(e) => setModelo(e.target.value)}
          className="h-9 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-xs"
        >
          <option value="NFS-e">NFS-e</option>
          <option value="NF-e">NF-e (55)</option>
          <option value="NFC-e">NFC-e</option>
        </select>
        <input
          value={numero}
          onChange={(e) => setNumero(e.target.value)}
          placeholder="Número *"
          className="num h-9 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
        />
        <input
          value={serie}
          onChange={(e) => setSerie(e.target.value)}
          placeholder="Série"
          className="num h-9 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
        />
        <input
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          placeholder="Valor (R$)"
          className="num h-9 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
        />
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <input
          type="date"
          value={emissao}
          onChange={(e) => setEmissao(e.target.value)}
          className="h-9 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
        />
        <input
          value={protocolo}
          onChange={(e) => setProtocolo(e.target.value)}
          placeholder="Protocolo de autorização (opcional)"
          className="mono h-9 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
        />
      </div>

      <button
        type="button"
        onClick={() => {
          if (!numero.trim()) {
            notify('Informe o número da Nota Fiscal.', 'error');
            return;
          }
          const nfPayload: NonNullable<Order['nf']> = {
            modelo,
            numero: numero.trim(),
            ...(serie.trim() ? { serie: serie.trim() } : {}),
            emissao: emissao || todayIso(),
            valorCents: parseMoneyToCents(valor),
            status: 'conferida',
            fonte: anexoNf ? (anexoNf.sourceKind === 'xml' ? 'xml' : 'ocr') : 'manual',
            ...(anexoNf ? { anexoNf } : {}),
            ...(chave.trim() ? { chave: chave.trim() } : {}),
            ...(emitNome.trim() ? { emitNome: emitNome.trim() } : {}),
            ...(emitCnpj.trim() ? { emitCnpj: emitCnpj.trim() } : {}),
            ...(protocolo.trim() ? { protocolo: protocolo.trim() } : {}),
          };
          const dup = findDuplicateNf(db, nfPayload.numero, {
            scope: 'saida',
            excludeOrderId: order.id,
            ...(nfPayload.chave ? { chaveNfe: nfPayload.chave } : {}),
          });
          if (dup) {
            confirmWithPassword({
              title: 'Nota fiscal duplicada detectada',
              description: `${dup.detalhe}. Vincular uma nota fiscal com número repetido exige autorização administrativa ou senha mestra.`,
              actionLabel: `Autorizar NF duplicada ${nfPayload.numero} no pedido ${order.codigo}`,
              confirmLabel: 'Autorizar e salvar NF',
              requiredRoles: ['admin'],
              allowMasterKey: true,
              onAuthorized: (actorName) => {
                if (attachNf(order.id, nfPayload, { authorizedBy: actorName ?? user.nome })) {
                  onDone();
                }
              },
            });
            return;
          }
          if (attachNf(order.id, nfPayload)) {
            onDone();
          }
        }}
        className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--ink)] px-4 py-1.5 text-xs font-semibold text-white"
      >
        <Check className="h-3.5 w-3.5 text-[var(--accent-ink)]" /> Salvar NF conferida
      </button>

      <InvoiceAttachmentAndOcrTab
        value={anexoNf}
        uploadedBy={user.nome}
        onChange={setAnexoNf}
        onApplyFields={(fields) => {
          if (fields.nfNumero) setNumero(fields.nfNumero);
          if (fields.chaveAcesso) handleChaveChange(fields.chaveAcesso);
          if (fields.emitCnpj) setEmitCnpj(fields.emitCnpj);
          if (fields.emitNome) setEmitNome(fields.emitNome);
          if (fields.dataEmissao) setEmissao(fields.dataEmissao);
          if (fields.valorTotalCents > 0) setValor((fields.valorTotalCents / 100).toFixed(2).replace('.', ','));
        }}
      />
      {securityModal}
    </div>
  );
};

const AttachmentThumbnail: React.FC<{ attachment: OrderAttachment }> = ({ attachment }) => {
  const [src, setSrc] = useState<string | null>(null);
  const isImage = attachment.tipo.startsWith('image/');

  useEffect(() => {
    if (!isImage) return;
    let active = true;
    void loadAttachmentPayload(attachment.id).then((url) => {
      if (active && url) setSrc(url);
    });
    return () => {
      active = false;
    };
  }, [attachment.id, isImage]);

  if (isImage && src) {
    return (
      <img
        src={src}
        alt={attachment.nome}
        className="h-9 w-9 shrink-0 rounded-lg border border-[var(--line)] object-cover"
      />
    );
  }
  return (
    <span className="mono grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[var(--surface-subtle)] text-[10px] font-bold text-[var(--ink-2)]">
      {attachment.nome.split('.').pop()?.toUpperCase() ?? 'ARQ'}
    </span>
  );
};

interface JobAttachmentsSectionProps {
  order: Order;
}

const EVIDENCE_CATEGORIES: ReadonlyArray<{ id: AttachmentCategory; label: string; badgeClass: string }> = [
  { id: 'foto_execucao', label: 'Foto execução', badgeClass: 'bg-[var(--blue-soft)] text-[var(--blue-ink)]' },
  { id: 'antes', label: 'Antes', badgeClass: 'bg-[var(--amber-soft)] text-[var(--amber-ink)]' },
  { id: 'depois', label: 'Depois', badgeClass: 'bg-[var(--green-soft)] text-[var(--green-ink)]' },
  { id: 'nota_fiscal', label: 'Nota fiscal / Compra', badgeClass: 'bg-[var(--accent-soft)] text-[var(--accent-text)]' },
  { id: 'os_assinada', label: 'OS assinada / Comprovante', badgeClass: 'bg-[var(--green-soft)] text-[var(--green-ink)]' },
  { id: 'documento', label: 'Documento / Pedido', badgeClass: 'bg-[var(--surface-subtle)] text-[var(--ink-2)]' },
];

export const JobAttachmentsSection: React.FC<JobAttachmentsSectionProps> = ({ order }) => {
  const { addOrderAttachments, removeOrderAttachment, openOrderAttachment } = useErp();
  const [dragging, setDragging] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<AttachmentCategory>('foto_execucao');
  const [filterCat, setFilterCat] = useState<'todos' | AttachmentCategory>('todos');
  const [imagePreview, setImagePreview] = useState<{ nome: string; url: string } | null>(null);
  const files = order.arquivos ?? [];
  const filteredFiles = filterCat === 'todos' ? files : files.filter((f) => f.categoria === filterCat);
  const evidenceStatus = getOrderEvidenceStatus(order);
  const evidenceBadgeClass =
    evidenceStatus.kind === 'nf' || evidenceStatus.kind === 'os_assinada'
      ? 'bg-[var(--green-soft)] text-[var(--green-ink)]'
      : 'bg-[var(--amber-soft)] text-[var(--amber-ink)]';

  const handleOpen = async (att: OrderAttachment) => {
    const payload = await openOrderAttachment(att);
    if (payload && att.tipo.startsWith('image/')) {
      setImagePreview({ nome: att.nome, url: payload });
    }
  };

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
            <Paperclip className="h-3 w-3" /> Evidências e anexos ({files.length})
          </h4>
          <span
            data-testid="order-evidence-badge"
            className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ${evidenceBadgeClass}`}
          >
            {evidenceStatus.label}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <a
            href={NFSE_PORTAL_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-text)]"
          >
            <ExternalLink className="h-3 w-3" /> Portal nfse.gov.br
          </a>
          <select
            aria-label="Categoria do anexo"
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value as AttachmentCategory)}
            className="h-7 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-[11px] font-medium text-[var(--ink)] outline-none"
          >
            {EVIDENCE_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <label className="pressable liquid-glass inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold text-[var(--ink)]">
            <Upload className="h-3 w-3" /> Anexar arquivo
            <input
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,application/pdf,.cdr,.xml,.avif"
              hidden
              onChange={(e) => {
                const el = e.target;
                const list = Array.from(el.files ?? []);
                el.value = '';
                if (list.length > 0) void addOrderAttachments(order.id, list, selectedCategory);
              }}
            />
          </label>
        </div>
      </div>

      {files.length > 0 ? (
        <div className="mb-2 flex flex-wrap gap-1">
          <button
            type="button"
            onClick={() => setFilterCat('todos')}
            className={`pressable rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ${
              filterCat === 'todos' ? 'bg-[var(--ink)] text-white' : 'bg-[var(--surface-subtle)] text-[var(--ink-2)]'
            }`}
          >
            Todos ({files.length})
          </button>
          {EVIDENCE_CATEGORIES.map((c) => {
            const count = files.filter((f) => f.categoria === c.id).length;
            if (count === 0) return null;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setFilterCat(c.id)}
                className={`pressable rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ${
                  filterCat === c.id ? 'bg-[var(--ink)] text-white' : c.badgeClass
                }`}
              >
                {c.label} ({count})
              </button>
            );
          })}
        </div>
      ) : null}

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const dropped = Array.from(e.dataTransfer.files);
          if (dropped.length > 0) void addOrderAttachments(order.id, dropped, selectedCategory);
        }}
        className={`rounded-2xl border border-dashed p-3 transition-colors ${
          dragging ? 'border-[var(--lime-strong)] bg-[var(--lime-soft)]/25' : 'border-[var(--line-strong)] bg-[var(--surface-muted)]/40'
        }`}
      >
        {filteredFiles.length === 0 ? (
          <div className="py-3 text-center text-xs text-[var(--ink-3)]">
            Arraste fotos (<code>.jpg</code>, <code>.png</code>, <code>.webp</code> — execução, antes/depois), notas fiscais em PDF, XML ou artes <code>.cdr</code> para anexar ao serviço.
          </div>
        ) : (
          <div className="space-y-1.5">
            {filteredFiles.map((att) => {
              const catMeta = EVIDENCE_CATEGORIES.find((c) => c.id === att.categoria);
              return (
                <div
                  key={att.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <AttachmentThumbnail attachment={att} />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="min-w-0 break-all font-semibold text-[var(--ink)]">{att.nome}</span>
                        {catMeta ? (
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${catMeta.badgeClass}`}>
                            {catMeta.label}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[10.5px] text-[var(--ink-3)]">
                        {Math.max(1, Math.round(att.tamanho / 1024))} KB · {formatDateTimeBr(att.ts)} · {att.user}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleOpen(att)}
                      className="pressable inline-flex h-7 items-center gap-1 rounded-full border border-[var(--line)] px-2.5 text-[11px] font-medium hover:bg-[var(--surface-muted)]"
                    >
                      {att.tipo.startsWith('image/') ? <ExternalLink className="h-3 w-3" /> : <Download className="h-3 w-3" />}
                      {att.tipo.startsWith('image/') ? 'Visualizar' : 'Baixar'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void removeOrderAttachment(order.id, att.id)}
                      aria-label={`Remover anexo ${att.nome}`}
                      className="pressable grid h-7 w-7 place-items-center rounded-full text-[var(--ink-3)] hover:bg-[var(--red-soft)] hover:text-[var(--red)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <Modal
        open={Boolean(imagePreview)}
        onClose={() => setImagePreview(null)}
        title={imagePreview?.nome ?? 'Visualização de anexo'}
        size="md"
      >
        {imagePreview ? (
          <div className="flex justify-center">
            <img src={imagePreview.url} alt={imagePreview.nome} className="max-h-[65vh] rounded-xl object-contain" />
          </div>
        ) : null}
      </Modal>
    </div>
  );
};
