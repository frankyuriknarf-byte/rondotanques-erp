import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Calendar,
  Check,
  CheckCircle2,
  CreditCard,
  Edit3,
  FileCheck,
  Layers,
  Loader2,
  Lock,
  PackageCheck,
  Pause,
  Play,
  QrCode,
  RotateCcw,
  ShieldCheck,
  Upload,
  XCircle,
} from 'lucide-react';
import {
  calcOrderTotals,
  classifyOrderManchester,
  deriveOrderPaymentState,
  orderCode,
} from '../../domain/calc.js';
import {
  AVISTA_FORMAS,
  CHECKLIST,
  CHECK_QUAL,
  CONDICOES,
  ENTREGA_TIPOS,
  FASES,
  FORMAS,
  MANCHESTER_META,
  formatOrderPhase,
} from '../../domain/constants.js';
import { formatDateBr, formatDateTimeBr, todayIso } from '../../domain/dates.js';
import { formatBrl, formatInstallmentLabel, formatNum } from '../../domain/money.js';
import type { PaymentConditionKey, PaymentModality } from '../../domain/types.js';
import {
  MIN_AUTHORIZER_DOC_LEN,
  MIN_EVIDENCE_JUSTIFICATION_LEN,
  concludeOrder,
  getOrderEvidenceStatus,
  minRetroOfOrder,
  validateMandatoryFiscalOrSignedEvidence,
} from '../../domain/workflow.js';
import { useErp } from '../../store/erpStore.js';
import { PixQrModal, type PixChargeDescriptor } from '../finance/PixPaymentCard.js';
import { useSecurityConfirm } from '../auth/SecurityConfirmModal.js';
import { Drawer } from '../ui/Overlays.js';
import { useApprovalAuthorizer } from './ApprovalAuthorizerModal.js';
import {
  JobAttachmentsSection,
  JobDocumentsBar,
  JobItemsSection,
  JobNfXmlPanel,
} from './JobDocumentsAndFiles.js';
import { JobMaterialsSection } from './JobMaterialsSection.js';
import { OrderSupplementModal } from './OrderSupplementModal.js';

interface JobDrawerProps {
  orderId: string | null;
  onClose: () => void;
  onEditQuote: (orderId: string) => void;
}

type DrawerPanel = 'none' | 'consume' | 'inspect' | 'schedule' | 'conclude' | 'nf' | 'payment' | 'dates' | 'proof';

export const JobDrawer: React.FC<JobDrawerProps> = ({ orderId, onClose, onEditQuote }) => {
  const {
    db,
    user,
    mutate,
    approve,
    setStage,
    toQuality,
    inspect,
    scheduleDelivery,
    pause,
    resume,
    park,
    revive,
    lose,
    reopen,
    changeOrderPayment,
    autoSettleOrder,
    updateOrderDeadline,
    cancelWithReversal,
    consumeLot,
    addOrderAttachments,
    notify,
  } = useErp();
  const { confirmWithPassword, securityModal } = useSecurityConfirm();
  const { requestAuthorization, authorizerModal } = useApprovalAuthorizer();

  const order = useMemo(
    () => (orderId ? db.pedidos.find((p) => p.id === orderId) ?? null : null),
    [db.pedidos, orderId],
  );

  const [panel, setPanel] = useState<DrawerPanel>('none');
  const [suppOpen, setSuppOpen] = useState(false);
  const [pixCharge, setPixCharge] = useState<PixChargeDescriptor | null>(null);
  const [proofDraft, setProofDraft] = useState<{ entryId: string; forma: string; amountCents: number; label: string } | null>(null);
  const [proofCode, setProofCode] = useState('');
  const [loteId, setLoteId] = useState('');
  const [qtdConsume, setQtdConsume] = useState('1');
  const [leitura, setLeitura] = useState('285');
  const [qualChecks, setQualChecks] = useState<boolean[]>(() => CHECK_QUAL.map(() => true));
  const [qualObs, setQualObs] = useState('');
  const [schedDate, setSchedDate] = useState(todayIso());
  const [schedHora, setSchedHora] = useState('09:00');
  const defaultResp = db.equipe[0]?.nome ?? 'Responsável';
  const defaultRespRef = useRef(defaultResp);
  defaultRespRef.current = defaultResp;
  const [schedResp, setSchedResp] = useState(defaultResp);
  const [recebedor, setRecebedor] = useState('');
  const [semNotaMode, setSemNotaMode] = useState(false);
  const [semNotaJust, setSemNotaJust] = useState('');
  const [semNotaDoc, setSemNotaDoc] = useState('');
  const [concludeError, setConcludeError] = useState('');
  const [concludeUploading, setConcludeUploading] = useState(false);
  const [editCondicao, setEditCondicao] = useState<PaymentConditionKey>('avista');
  const [editModalidade, setEditModalidade] = useState<PaymentModality>('avista');
  const [editParcelas, setEditParcelas] = useState<number>(2);
  const [editForma, setEditForma] = useState<string>(FORMAS[0]);
  const [editPrazo, setEditPrazo] = useState(todayIso());
  const [editExpectativa, setEditExpectativa] = useState('');
  const [editPrazoMotivo, setEditPrazoMotivo] = useState('');

  useEffect(() => {
    setPanel('none');
    setSuppOpen(false);
    setPixCharge(null);
    setProofDraft(null);
    setProofCode('');
    setLoteId('');
    setQtdConsume('1');
    setLeitura('285');
    setQualChecks(CHECK_QUAL.map(() => true));
    setQualObs('');
    setSchedDate(todayIso());
    setSchedHora('09:00');
    setSchedResp(defaultRespRef.current);
    setRecebedor('');
    setSemNotaMode(false);
    setSemNotaJust('');
    setSemNotaDoc('');
    setConcludeError('');
    setConcludeUploading(false);
    setEditCondicao(order?.condicao ?? 'avista');
    setEditModalidade(order?.modalidade ?? (order?.condicao === 'avista' ? 'avista' : 'parcelado'));
    setEditParcelas(order?.parcelasTotal && order.parcelasTotal > 1 ? order.parcelasTotal : 2);
    setEditForma(order?.formaPagamento || FORMAS[0] || 'PIX');
    setEditPrazo(order?.prazo || todayIso());
    setEditExpectativa(order?.expectativaEntrega ?? '');
    setEditPrazoMotivo('');
  }, [orderId, order?.condicao, order?.modalidade, order?.parcelasTotal, order?.formaPagamento, order?.prazo, order?.expectativaEntrega]);

  if (!order) {
    return <Drawer open={false} onClose={onClose} title="" children={null} />;
  }

  const client = db.clientes.find((c) => c.id === order.clienteId);
  const vehicles = order.veiculoIds.map((id) => db.veiculos.find((v) => v.id === id)).filter(Boolean);
  const totals = calcOrderTotals(order, db);
  const finList = db.financeiro.filter((f) => f.ref === order.id && !f.cancelado);
  const receivables = finList.filter((f) => f.tipo === 'receber');
  const paidReceivables = receivables.filter((f) => f.pago);
  const unpaidReceivables = receivables.filter((f) => !f.pago);
  const paidCents = paidReceivables.reduce((acc, f) => acc + f.valorCents, 0);
  const openCents = unpaidReceivables.reduce((acc, f) => acc + f.valorCents, 0);
  const paymentState = deriveOrderPaymentState(order, db);
  const manchester = classifyOrderManchester(order, db);
  const isFullyPaid = paymentState.allVerifiedPaid;
  const availableLots = db.lotes.filter((b) => b.qtd > 0);
  const minRetro = minRetroOfOrder(db, order);
  const isPostExecutionLocked = Boolean(order.postExecutionLockedAt);

  const phaseIdx = FASES.findIndex((f) => f.id === order.fase);

  return (
    <>
    <Drawer
      open={Boolean(order)}
      onClose={() => {
        setPanel('none');
        onClose();
      }}
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span>{orderCode(order)}</span>
          <span className="rounded-full bg-[var(--lime)] px-2.5 py-0.5 text-xs font-bold text-[var(--lime-ink)] uppercase">
            {formatOrderPhase(order.fase)}
          </span>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${MANCHESTER_META[manchester.color].badgeClass}`}>
            {MANCHESTER_META[manchester.color].shortLabel}
          </span>
        </span>
      }
      subtitle={`${client?.nome ?? 'Cliente'} · Rastreador ${order.rastreio ?? order.codigo}`}
    >
      <div className="space-y-5">
        {/* Emissões A4 */}
        <JobDocumentsBar order={order} finList={finList} />

        {/* Ações operacionais conforme fase */}
        <div className="flex flex-wrap gap-1.5">
          {order.fase === 'orcamento' ? (
            <>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEditQuote(order.id);
                }}
                className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line-strong)] px-3 py-1.5 text-xs font-medium"
              >
                <Edit3 className="h-3.5 w-3.5" /> Editar proposta
              </button>
              <button
                type="button"
                onClick={() =>
                  requestAuthorization({
                    order,
                    initialDescontarEstoque: true,
                    onConfirm: (payload) => approve(order.id, payload),
                  })
                }
                className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--ink)] px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                <Check className="h-3.5 w-3.5 text-[var(--accent-ink)]" /> Aprovar orçamento
              </button>
              <button
                type="button"
                onClick={() => park(order.id, 'Aguardando retorno do cliente')}
                className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] px-3 py-1.5 text-xs font-medium text-[var(--ink-2)]"
              >
                <Pause className="h-3.5 w-3.5" /> Parar
              </button>
              <button
                type="button"
                onClick={() => lose(order.id, 'Não aprovado')}
                className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--red)]/40 px-3 py-1.5 text-xs font-medium text-[var(--red-ink)]"
              >
                <XCircle className="h-3.5 w-3.5" /> Perdido
              </button>
            </>
          ) : null}

          {order.fase === 'producao' ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setLoteId(availableLots[0]?.id ?? '');
                  setPanel(panel === 'consume' ? 'none' : 'consume');
                }}
                className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line-strong)] px-3 py-1.5 text-xs font-semibold"
              >
                <Layers className="h-3.5 w-3.5" /> Aplicar insumo
              </button>
              {!isPostExecutionLocked && user.perfil !== 'operador' ? (
                <button
                  type="button"
                  onClick={() => setSuppOpen(true)}
                  className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--amber)]/50 bg-[var(--amber-soft)]/50 px-3 py-1.5 text-xs font-semibold text-[var(--amber-ink)]"
                >
                  <Edit3 className="h-3.5 w-3.5" /> Acrescentar / Alterar serviço (Suplemento)
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => toQuality(order.id)}
                className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--ink)] px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent-ink)]" /> Enviar p/ Qualidade
              </button>
            </>
          ) : null}

          {order.fase === 'qualidade' ? (
            <button
              type="button"
              onClick={() => setPanel(panel === 'inspect' ? 'none' : 'inspect')}
              className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--ink)] px-3.5 py-1.5 text-xs font-semibold text-white"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent-ink)]" /> Inspecionar qualidade
            </button>
          ) : null}

          {order.fase === 'expedicao' ? (
            <>
              <button
                type="button"
                onClick={() => setPanel(panel === 'schedule' ? 'none' : 'schedule')}
                className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line-strong)] px-3 py-1.5 text-xs font-semibold"
              >
                <Calendar className="h-3.5 w-3.5" /> Agendar entrega
              </button>
              <button
                type="button"
                onClick={() => {
                  setRecebedor(client?.nome ?? '');
                  setPanel(panel === 'conclude' ? 'none' : 'conclude');
                }}
                className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--ink)] px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                <PackageCheck className="h-3.5 w-3.5 text-[var(--accent-ink)]" /> Concluir &amp; Garantia
              </button>
            </>
          ) : null}

          {order.fase === 'expedicao' || order.fase === 'concluido' ? (
            <button
              type="button"
              onClick={() => setPanel(panel === 'nf' ? 'none' : 'nf')}
              className="pressable liquid-glass inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold text-[var(--ink)]"
            >
              <FileCheck className="h-3.5 w-3.5" /> {order.nf ? 'Editar NF / XML' : 'Nota Fiscal / XML'}
            </button>
          ) : null}

          {order.fase === 'producao' || order.fase === 'qualidade' ? (
            order.pausado ? (
              <button
                type="button"
                onClick={() => resume(order.id)}
                className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--lime)] px-3 py-1.5 text-xs font-bold text-[var(--lime-ink)]"
              >
                <Play className="h-3.5 w-3.5" /> Retomar
              </button>
            ) : (
              <button
                type="button"
                onClick={() => pause(order.id, 'Aguardando veículo/material')}
                className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] px-3 py-1.5 text-xs font-medium text-[var(--ink-2)]"
              >
                <Pause className="h-3.5 w-3.5" /> Pausar
              </button>
            )
          ) : null}

          {(order.fase === 'perdido' || order.fase === 'cancelado' || order.parado) && user.perfil !== 'operador' ? (
            <button
              type="button"
              onClick={() => {
                if (order.fase === 'cancelado') {
                  confirmWithPassword({
                    title: `Reativar ${orderCode(order)}`,
                    description: 'Confirme com usuário e senha para reativar um pedido cancelado.',
                    actionLabel: `Reativar pedido ${order.codigo}`,
                    requiredRoles: ['admin', 'gestor'],
                    onAuthorized: () => revive(order.id),
                  });
                } else {
                  revive(order.id);
                }
              }}
              className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--lime)] px-3.5 py-1.5 text-xs font-bold text-[var(--lime-ink)]"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reativar pedido
            </button>
          ) : order.fase !== 'concluido' && order.fase !== 'orcamento' && user.perfil !== 'operador' ? (
            <>
              {!isPostExecutionLocked ? (
                <button
                  type="button"
                  onClick={() => {
                    const ok = reopen(order.id, 'Retorno para ajuste de valor no orçamento');
                    if (ok) {
                      onClose();
                      onEditQuote(order.id);
                    }
                  }}
                  className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line-strong)] px-3 py-1.5 text-xs font-medium text-[var(--ink)]"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Retornar ao orçamento
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  const paidInfo = paidReceivables.map((p) => p.recibo || p.codigo).join(', ');
                  confirmWithPassword({
                    title: `Cancelar ${orderCode(order)}`,
                    description:
                      paidCents > 0
                        ? `Cliente já pagou ${formatBrl(paidCents)} (${paidInfo}). Autorizar irá estornar os recebimentos vinculados e cancelar ${orderCode(order)}.`
                        : `Autorize o cancelamento definitivo de ${orderCode(order)} (${client?.nome ?? 'Cliente'}). Parcelas em aberto vinculadas serão canceladas.`,
                    actionLabel: `Cancelar pedido ${order.codigo}`,
                    confirmLabel: paidCents > 0 ? 'Estornar e cancelar' : 'Confirmar cancelamento',
                    requiredRoles: ['admin', 'gestor'],
                    onAuthorized: () => {
                      cancelWithReversal(order.id, 'Cancelado mediante autorização administrativa');
                    },
                  });
                }}
                className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--red)]/40 px-3 py-1.5 text-xs font-medium text-[var(--red-ink)]"
              >
                <Ban className="h-3.5 w-3.5" /> {paidCents > 0 ? 'Estornar e cancelar' : 'Cancelar'}
              </button>
            </>
          ) : null}
        </div>

        {/* Barra de etapas macro */}
        <div className="grid grid-cols-5 gap-1.5">
          {FASES.filter((f) => f.id !== 'perdido' && f.id !== 'cancelado').map((f, idx) => {
            const done = phaseIdx > idx;
            const current = order.fase === f.id;
            return (
              <div key={f.id}>
                <div
                  className={`h-1.5 rounded-full ${
                    done ? 'bg-[var(--ink)]' : current ? 'bg-[var(--lime-strong)]' : 'bg-[var(--surface-subtle)]'
                  }`}
                />
                <div className={`mt-1.5 text-[11px] font-medium ${current ? 'font-semibold text-[var(--ink)]' : 'text-[var(--ink-3)]'}`}>
                  {f.nome}
                </div>
              </div>
            );
          })}
        </div>

        {/* Subetapas de execução */}
        {order.fase === 'producao' ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-3">
            <span className="text-xs font-semibold text-[var(--ink)]">Etapa de execução</span>
            <div className="inline-flex rounded-full bg-[var(--surface)] p-0.5 shadow-xs">
              {db.config.etapas.map((etapa, idx) => (
                <button
                  key={etapa}
                  type="button"
                  onClick={() => setStage(order.id, idx)}
                  className={`pressable rounded-full px-3 py-1 text-xs font-medium ${
                    order.prodEtapa === idx
                      ? 'bg-[var(--ink)] text-white'
                      : idx < order.prodEtapa
                        ? 'text-[var(--green)]'
                        : 'text-[var(--ink-2)]'
                  }`}
                >
                  {etapa}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {/* Painéis de ação inline */}
        {panel === 'consume' ? (
          <div className="space-y-3 rounded-2xl border border-[var(--lime-strong)] bg-[var(--lime-soft)]/20 p-4">
            <div className="text-xs font-semibold text-[var(--ink)]">Registrar consumo de material</div>
            <div className="grid gap-2 sm:grid-cols-2">
              <select
                aria-label="Lote para consumo manual"
                value={loteId}
                onChange={(e) => setLoteId(e.target.value)}
                className="h-9 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-xs"
              >
                {availableLots.map((b) => {
                  const mat = db.materiais.find((m) => m.id === b.materialId);
                  return (
                    <option key={b.id} value={b.id}>
                      {b.lote} · {mat?.nome} ({b.qtd} {mat?.unidade})
                    </option>
                  );
                })}
              </select>
              <input
                aria-label="Quantidade consumida"
                value={qtdConsume}
                onChange={(e) => setQtdConsume(e.target.value)}
                placeholder="Quantidade"
                className="num h-9 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
              />
            </div>
            <button
              type="button"
              disabled={!loteId || availableLots.length === 0}
              onClick={() => {
                if (consumeLot(order.id, loteId, qtdConsume, 'Aplicação no pedido')) setPanel('none');
              }}
              className="pressable rounded-full bg-[var(--ink)] px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-45"
            >
              Confirmar consumo (saldo do lote: {formatNum(availableLots.find((x) => x.id === loteId)?.qtd ?? 0)})
            </button>
          </div>
        ) : null}

        {panel === 'inspect' ? (
          <div className="space-y-3 rounded-2xl border border-[var(--lime-strong)] bg-[var(--lime-soft)]/20 p-4">
            <div className="text-xs font-semibold text-[var(--ink)]">
              Inspeção de qualidade {minRetro > 0 ? `· mínimo ${minRetro} cd/lx/m²` : ''}
            </div>
            {minRetro > 0 ? (
              <input
                aria-label="Leitura média de retrorrefletância (cd/lx/m²)"
                value={leitura}
                onChange={(e) => setLeitura(e.target.value)}
                placeholder="Leitura média (cd/lx/m²)"
                className="num h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
              />
            ) : null}
            <div className="space-y-1.5">
              {CHECK_QUAL.map((label, idx) => (
                <label key={label} className="flex items-center gap-2 text-xs text-[var(--ink-2)]">
                  <input
                    type="checkbox"
                    checked={qualChecks[idx] ?? false}
                    onChange={(e) =>
                      setQualChecks((prev) => prev.map((v, i) => (i === idx ? e.target.checked : v)))
                    }
                  />
                  {label}
                </label>
              ))}
            </div>
            <input
              aria-label="Observação da inspeção"
              value={qualObs}
              onChange={(e) => setQualObs(e.target.value)}
              placeholder="Observação da inspeção"
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  inspect(order.id, { leitura, checklist: qualChecks, obs: qualObs || 'Reprovado na inspeção', aprovado: false });
                  setPanel('none');
                }}
                className="pressable rounded-full border border-[var(--red)] px-3.5 py-1.5 text-xs font-semibold text-[var(--red)]"
              >
                Reprovar (retrabalho)
              </button>
              <button
                type="button"
                onClick={() => {
                  inspect(order.id, { leitura, checklist: qualChecks, obs: qualObs, aprovado: true });
                  setPanel('none');
                }}
                className="pressable rounded-full bg-[var(--ink)] px-4 py-1.5 text-xs font-semibold text-white"
              >
                Aprovar qualidade
              </button>
            </div>
          </div>
        ) : null}

        {panel === 'schedule' ? (
          <div className="space-y-3 rounded-2xl border border-[var(--line-strong)] bg-[var(--surface-muted)] p-4">
            <div className="text-xs font-semibold text-[var(--ink)]">Agendar entrega / instalação</div>
            <div className="grid gap-2 sm:grid-cols-3">
              <input aria-label="Data da entrega" type="date" value={schedDate} onChange={(e) => setSchedDate(e.target.value)} className="h-9 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-xs" />
              <input aria-label="Hora da entrega" type="time" value={schedHora} onChange={(e) => setSchedHora(e.target.value)} className="h-9 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-xs" />
              <input aria-label="Responsável pela entrega" value={schedResp} onChange={(e) => setSchedResp(e.target.value)} placeholder="Responsável" className="h-9 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-xs" />
            </div>
            <button
              type="button"
              onClick={() => {
                scheduleDelivery(order.id, { tipo: order.entregaTipo, data: schedDate, hora: schedHora, responsavel: schedResp, endereco: client?.endereco ?? '' });
                setPanel('none');
              }}
              className="pressable rounded-full bg-[var(--ink)] px-4 py-1.5 text-xs font-semibold text-white"
            >
              Confirmar agendamento
            </button>
          </div>
        ) : null}

        {panel === 'conclude' ? (() => {
          const evStatus = getOrderEvidenceStatus(order);
          const signedOsFiles = (order.arquivos ?? []).filter((a) => a.categoria === 'os_assinada');
          const hasValidNf = Boolean(order.nf?.numero.trim() && order.nf.status !== 'dispensada');
          const hasSignedOs = Boolean(order.osAssinadaAnexoId) || signedOsFiles.length > 0;
          return (
            <div className="space-y-3 rounded-2xl border border-[var(--lime-strong)] bg-[var(--lime-soft)]/20 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-[var(--ink)]">Concluir entrega e emitir garantia</div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ${
                    evStatus.kind === 'nf' || evStatus.kind === 'os_assinada'
                      ? 'bg-[var(--green-soft)] text-[var(--green-ink)]'
                      : 'bg-[var(--amber-soft)] text-[var(--amber-ink)]'
                  }`}
                >
                  {evStatus.label}
                </span>
              </div>

              <input
                aria-label="Nome de quem recebeu"
                value={recebedor}
                onChange={(e) => setRecebedor(e.target.value)}
                placeholder="Nome de quem recebeu *"
                className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
              />

              <div className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--ink)]">
                    Comprovação obrigatória (NF ou OS assinada pelo comprador)
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!hasValidNf ? (
                      <button
                        type="button"
                        onClick={() => setPanel('nf')}
                        className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-text)]"
                      >
                        <FileCheck className="h-3 w-3" /> Registrar NF / XML
                      </button>
                    ) : null}
                    <label className="pressable inline-flex cursor-pointer items-center gap-1 rounded-full border border-[var(--line-strong)] bg-[var(--surface-muted)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)]">
                      {concludeUploading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3 w-3" />}
                      <span>{concludeUploading ? 'Enviando…' : 'Anexar OS assinada'}</span>
                      <input
                        type="file"
                        aria-label="Anexar OS assinada pelo comprador"
                        accept="image/jpeg,image/png,image/webp,application/pdf,.xml,.avif"
                        disabled={concludeUploading}
                        hidden
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (!file) return;
                          setConcludeError('');
                          setConcludeUploading(true);
                          void addOrderAttachments(order.id, [file], 'os_assinada').finally(() => {
                            setConcludeUploading(false);
                          });
                        }}
                      />
                    </label>
                  </div>
                </div>

                {signedOsFiles.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-[var(--green-soft)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--green-ink)]">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span className="min-w-0 break-all">
                      OS assinada anexada: {signedOsFiles.map((f) => f.nome).join(', ')}
                    </span>
                  </div>
                ) : null}

                {!hasValidNf && !hasSignedOs ? (
                  <>
                    <label className="flex cursor-pointer items-start gap-2 pt-1 text-[11.5px] font-medium text-[var(--ink)]">
                      <input
                        type="checkbox"
                        checked={semNotaMode}
                        onChange={(e) => {
                          setSemNotaMode(e.target.checked);
                          setConcludeError('');
                        }}
                        className="mt-0.5"
                      />
                      <span>Sem NF / OS no momento (justificar + doc. autorizador)</span>
                    </label>

                    {semNotaMode ? (
                      <div className="space-y-2 rounded-xl border border-[var(--amber)]/45 bg-[var(--amber-soft)]/70 p-3">
                        <div className="flex items-start gap-1.5 text-[11px] font-medium text-[var(--amber-ink)]">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>
                            Exceção será gravada na <strong>Auditoria</strong> e gerará alerta de atenção (<code>ENTREGA_SEM_NF</code>).
                          </span>
                        </div>
                        <label className="block">
                          <span className="mb-1 flex items-center justify-between text-[11px] font-medium text-[var(--ink-2)]">
                            <span>Justificativa *</span>
                            <span className="mono text-[10px]">
                              {semNotaJust.trim().length}/{MIN_EVIDENCE_JUSTIFICATION_LEN}
                            </span>
                          </span>
                          <textarea
                            aria-label="Justificativa para entrega sem NF ou OS"
                            value={semNotaJust}
                            onChange={(e) => setSemNotaJust(e.target.value)}
                            rows={2}
                            placeholder="Explique por que não há NF ou OS assinada (mín. 10 caracteres)"
                            className="w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--ink)]"
                          />
                        </label>
                        <label className="block">
                          <span className="mb-1 flex items-center justify-between text-[11px] font-medium text-[var(--ink-2)]">
                            <span>Nº do documento do autorizador *</span>
                            <span className="mono text-[10px]">
                              {semNotaDoc.trim().length}/{MIN_AUTHORIZER_DOC_LEN}
                            </span>
                          </span>
                          <input
                            aria-label="Documento do autorizador da entrega sem NF"
                            value={semNotaDoc}
                            onChange={(e) => setSemNotaDoc(e.target.value)}
                            placeholder="CPF, CNPJ, RG ou matrícula (mín. 5 caracteres)"
                            className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs text-[var(--ink)]"
                          />
                        </label>
                      </div>
                    ) : null}
                  </>
                ) : null}
              </div>

              {concludeError ? (
                <div role="alert" className="rounded-xl bg-[var(--red-soft)] px-3 py-2 text-[11px] font-medium text-[var(--red-ink)]">
                  {concludeError}
                </div>
              ) : null}

              <button
                type="button"
                onClick={() => {
                  const cleanRecebedor = recebedor.trim();
                  if (!cleanRecebedor) {
                    const msg = 'Informe o nome de quem recebeu o serviço.';
                    setConcludeError(msg);
                    notify(msg, 'error');
                    return;
                  }
                  const ev = validateMandatoryFiscalOrSignedEvidence({
                    mode: 'pedido',
                    nfNumero: order.nf?.numero,
                    nfStatus: order.nf?.status,
                    hasNfAttachment: Boolean(order.nf?.anexoNf),
                    hasSignedOs,
                    justificativa: semNotaMode ? semNotaJust : '',
                    autorizadorDoc: semNotaMode ? semNotaDoc : '',
                  });
                  if (!ev.ok) {
                    setConcludeError(ev.error);
                    notify(ev.error, 'error');
                    return;
                  }
                  const signedId = order.osAssinadaAnexoId ?? signedOsFiles[0]?.id;
                  const res = mutate((draft) =>
                    concludeOrder(
                      draft,
                      order.id,
                      {
                        recebedor: cleanRecebedor,
                        checklist: CHECKLIST.map(() => true),
                        exigirEvidencia: true,
                        hasSignedOs,
                        ...(signedId ? { osAssinadaAnexoId: signedId } : {}),
                        ...(hasSignedOs ? { osAssinadaPor: cleanRecebedor } : {}),
                        ...(semNotaMode && ev.kind === 'excecao_autorizada'
                          ? {
                              semNotaJustificativa: semNotaJust.trim(),
                              semNotaAutorizadorDoc: semNotaDoc.trim(),
                            }
                          : {}),
                      },
                      user.nome,
                    ),
                  );
                  if (!res.ok) {
                    setConcludeError(res.error);
                    notify(res.error, 'error');
                    return;
                  }
                  setConcludeError('');
                  notify(
                    ev.kind === 'excecao_autorizada'
                      ? 'Entrega concluída com exceção autorizada (registrada na auditoria).'
                      : 'Entrega concluída e garantia emitida',
                    ev.kind === 'excecao_autorizada' ? 'info' : 'ok',
                  );
                  setPanel('none');
                }}
                className="pressable rounded-full bg-[var(--ink)] px-4 py-1.5 text-xs font-semibold text-white"
              >
                Confirmar entrega
              </button>
            </div>
          );
        })() : null}

        {panel === 'nf' ? (
          <JobNfXmlPanel
            key={order.id}
            order={order}
            initialValorReais={((order.totalCents ?? totals.totalCents) / 100).toFixed(2).replace('.', ',')}
            onDone={() => setPanel('none')}
          />
        ) : null}

        {panel === 'payment' ? (
          <div className="space-y-3 rounded-2xl border border-[var(--amber)]/40 bg-[var(--amber-soft)]/30 p-4 text-xs">
            <div className="flex items-center gap-2 font-semibold text-[var(--ink)]">
              <Lock className="h-3.5 w-3.5 text-[var(--amber)]" />
              <span>Alterar forma de pagamento (exige Senha Mestra · permitido até Execução)</span>
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <select
                aria-label="Modalidade de pagamento no pedido"
                value={editModalidade}
                onChange={(e) => {
                  const m = e.target.value as PaymentModality;
                  setEditModalidade(m);
                  if (m === 'avista') setEditCondicao('avista');
                  else if (editCondicao === 'avista') setEditCondicao('30_60');
                }}
                className="h-9 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-xs"
              >
                <option value="avista">À vista</option>
                <option value="parcelado">Parcelado (1 de N)</option>
              </select>
              <select
                aria-label="Forma de pagamento"
                value={editForma}
                onChange={(e) => {
                  const f = e.target.value;
                  setEditForma(f);
                  if (AVISTA_FORMAS.has(f)) {
                    setEditModalidade('avista');
                    setEditCondicao('avista');
                  }
                }}
                className="h-9 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-xs"
              >
                {FORMAS.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
              {editModalidade === 'parcelado' ? (
                <select
                  aria-label="Número de parcelas no pedido"
                  value={editParcelas}
                  onChange={(e) => setEditParcelas(Number(e.target.value))}
                  className="h-9 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-xs"
                >
                  {[2, 3, 4, 5, 6, 8, 10, 12].map((n) => (
                    <option key={n} value={n}>
                      {n} parcelas
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  aria-label="Condição de pagamento"
                  value={editCondicao}
                  onChange={(e) => setEditCondicao(e.target.value as PaymentConditionKey)}
                  className="h-9 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-xs"
                >
                  {Object.entries(CONDICOES).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v.nome}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPanel('none')}
                className="pressable rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() =>
                  confirmWithPassword({
                    title: 'Autorizar alteração de pagamento',
                    description: `Alterar forma de ${orderCode(order)} para ${editModalidade === 'avista' ? 'À vista' : `${editParcelas}x`} (${editForma}). Somente via Senha Mestra.`,
                    actionLabel: `Alterar pagamento ${order.codigo}`,
                    confirmLabel: 'Autorizar com Senha Mestra',
                    requiredRoles: ['admin', 'gestor'],
                    allowMasterKey: true,
                    onAuthorized: () => {
                      if (
                        changeOrderPayment(order.id, editCondicao, editForma, true, {
                          modalidade: editModalidade,
                          parcelasTotal: editModalidade === 'avista' ? 1 : editParcelas,
                        })
                      ) {
                        setPanel('none');
                      }
                    },
                  })
                }
                className="pressable rounded-full bg-[var(--ink)] px-4 py-1.5 text-xs font-semibold text-white"
              >
                Liberar com Senha Mestra
              </button>
            </div>
          </div>
        ) : null}

        {panel === 'proof' && proofDraft ? (
          <div className="space-y-3 rounded-2xl border border-[var(--green)]/40 bg-[var(--green-soft)]/35 p-4 text-xs">
            <div className="font-semibold text-[var(--ink)]">
              Confirmar recebimento verificado · {proofDraft.label} ({formatBrl(proofDraft.amountCents)})
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <select
                aria-label="Forma da baixa verificada"
                value={proofDraft.forma}
                onChange={(e) => setProofDraft({ ...proofDraft, forma: e.target.value })}
                className="h-9 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-xs"
              >
                {FORMAS.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
              <input
                aria-label="Comprovante real E2E ou NSU"
                value={proofCode}
                onChange={(e) => setProofCode(e.target.value)}
                placeholder={
                  proofDraft.forma.toLowerCase().includes('pix')
                    ? 'Código E2E do Pix (mín. 6 caracteres) *'
                    : proofDraft.forma.toLowerCase().includes('cart')
                      ? 'NSU / Autorização do cartão *'
                      : 'Nº do comprovante / recibo'
                }
                className="mono h-9 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setProofDraft(null);
                  setProofCode('');
                  setPanel('none');
                }}
                className="pressable rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  if (autoSettleOrder(order.id, proofDraft.forma, proofCode, proofDraft.entryId)) {
                    setProofDraft(null);
                    setProofCode('');
                    setPanel('none');
                  }
                }}
                className="pressable rounded-full bg-[var(--ink)] px-4 py-1.5 text-xs font-semibold text-white"
              >
                Validar comprovante e baixar
              </button>
            </div>
          </div>
        ) : null}

        {panel === 'dates' ? (
          <div className="space-y-3 rounded-2xl border border-[var(--line-strong)] bg-[var(--surface-muted)] p-4 text-xs">
            <div className="font-semibold text-[var(--ink)]">Ajustar prazo combinado e expectativa de entrega</div>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-[11px] text-[var(--ink-2)]">Prazo combinado *</span>
                <input
                  type="date"
                  aria-label="Prazo combinado"
                  value={editPrazo}
                  onChange={(e) => setEditPrazo(e.target.value)}
                  className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2.5"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] text-[var(--ink-2)]">Expectativa de entrega</span>
                <input
                  type="date"
                  aria-label="Expectativa de entrega"
                  value={editExpectativa}
                  onChange={(e) => setEditExpectativa(e.target.value)}
                  className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2.5"
                />
              </label>
            </div>
            <input
              aria-label="Motivo da alteração de prazo"
              value={editPrazoMotivo}
              onChange={(e) => setEditPrazoMotivo(e.target.value)}
              placeholder="Motivo do ajuste (ex: veículo remarcado pelo cliente)"
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPanel('none')}
                className="pressable rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5"
              >
                Fechar
              </button>
              <button
                type="button"
                onClick={() => {
                  if (updateOrderDeadline(order.id, editPrazo, editExpectativa || null, editPrazoMotivo)) {
                    setPanel('none');
                  }
                }}
                className="pressable rounded-full bg-[var(--ink)] px-4 py-1.5 font-semibold text-white"
              >
                Salvar prazos
              </button>
            </div>
          </div>
        ) : null}

        {isFullyPaid ? (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--green)]/35 bg-[var(--green-soft)] px-3.5 py-2.5 text-xs text-[var(--green-ink)]">
            <span className="inline-flex items-center gap-1.5 font-bold">
              <Check className="h-4 w-4" /> PAGAMENTO JÁ EXECUTADO
            </span>
            <span className="num font-semibold">
              {formatBrl(paidCents)} quitado ({paidReceivables[0]?.forma || order.formaPagamento || 'Quitado'})
            </span>
          </div>
        ) : null}

        {/* Dados resumidos */}
        <dl className="grid grid-cols-[135px_1fr] gap-y-2 text-xs">
          <dt className="text-[var(--ink-3)]">Cliente</dt>
          <dd className="font-semibold text-[var(--ink)]">{client?.nome ?? '—'}</dd>
          <dt className="text-[var(--ink-3)]">Inserido em</dt>
          <dd className="mono text-[var(--ink-2)]">{formatDateTimeBr(order.criado)}</dd>
          {vehicles.length > 0 ? (
            <>
              <dt className="text-[var(--ink-3)]">Veículos</dt>
              <dd className="flex flex-wrap gap-1.5">
                {vehicles.map((v) =>
                  v ? (
                    <span key={v.id} className="mono rounded bg-[var(--ink)] px-2 py-0.5 text-[10px] font-bold text-white">
                      {v.placa}
                    </span>
                  ) : null,
                )}
              </dd>
            </>
          ) : null}
          <dt className="text-[var(--ink-3)]">Valor e pagamento</dt>
          <dd className="flex flex-wrap items-center gap-2 font-semibold text-[var(--ink)]">
            <span className="num">{formatBrl(order.totalCents ?? totals.totalCents)}</span>
            <span>· {paymentState.parcelasLabel}</span>
            {order.fase !== 'orcamento' &&
            order.fase !== 'cancelado' &&
            order.fase !== 'perdido' &&
            !isPostExecutionLocked &&
            !isFullyPaid &&
            user.perfil !== 'operador' ? (
              <button
                type="button"
                onClick={() => setPanel(panel === 'payment' ? 'none' : 'payment')}
                className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink-2)]"
              >
                <Lock className="h-3.5 w-3.5 text-[var(--amber)]" /> Alterar forma (Mestra)
              </button>
            ) : null}
          </dd>
          {order.autorizador ? (
            <>
              <dt className="text-[var(--ink-3)]">Autorizador</dt>
              <dd className="text-[var(--ink)]">
                <b>{order.autorizador.nome}</b> ({order.autorizador.cargo}) · {order.autorizador.documento} ·{' '}
                {order.autorizador.contato}
              </dd>
            </>
          ) : null}
          {receivables.length > 0 ? (
            <>
              <dt className="text-[var(--ink-3)]">Situação financeira</dt>
              <dd className="text-[var(--ink)]">
                {paidCents > 0 ? (
                  <span className="font-semibold text-[var(--green-ink)]">
                    Já pago: <span className="num">{formatBrl(paidCents)}</span> ({paidReceivables.map((p) => p.recibo || p.codigo).join(', ')})
                  </span>
                ) : (
                  <span className="text-[var(--ink-2)]">R$ 0,00 pago</span>
                )}
                {openCents > 0 ? (
                  <span className="ml-2 text-[var(--amber-ink)]">
                    · Em aberto: <span className="num font-semibold">{formatBrl(openCents)}</span>
                  </span>
                ) : null}
              </dd>
            </>
          ) : null}
          <dt className="text-[var(--ink-3)]">{order.fase === 'orcamento' ? 'Validade' : 'Prazo combinado'}</dt>
          <dd className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{formatDateBr(order.fase === 'orcamento' ? order.validade : order.prazo)}</span>
            {order.expectativaEntrega ? (
              <span className="text-[var(--ink-2)]">· Exp. entrega: {formatDateBr(order.expectativaEntrega)}</span>
            ) : null}
            {order.fase !== 'concluido' && order.fase !== 'cancelado' ? (
              <button
                type="button"
                onClick={() => setPanel(panel === 'dates' ? 'none' : 'dates')}
                className="pressable rounded-full border border-[var(--line)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)]"
              >
                Alterar prazo
              </button>
            ) : null}
          </dd>
          <dt className="text-[var(--ink-3)]">Modalidade</dt>
          <dd>{ENTREGA_TIPOS[order.entregaTipo]}</dd>
          {order.nf ? (
            <>
              <dt className="text-[var(--ink-3)]">Nota fiscal</dt>
              <dd className="mono font-semibold text-[var(--ink)]">
                {order.nf.modelo} {order.nf.numero} ({order.nf.status}) · {formatBrl(order.nf.valorCents)}
              </dd>
            </>
          ) : order.semNotaJustificativa && order.semNotaAutorizadorDoc ? (
            <>
              <dt className="text-[var(--ink-3)]">Exceção sem NF</dt>
              <dd className="min-w-0 break-words font-semibold text-[var(--amber-ink)]">
                Doc. autorizador {order.semNotaAutorizadorDoc} · {order.semNotaJustificativa}
              </dd>
            </>
          ) : order.osAssinadaPor || order.osAssinadaAnexoId ? (
            <>
              <dt className="text-[var(--ink-3)]">OS assinada</dt>
              <dd className="font-semibold text-[var(--green-ink)]">
                {order.osAssinadaPor ? `Assinada por ${order.osAssinadaPor}` : 'Comprovante anexado'}
              </dd>
            </>
          ) : null}
          {order.garantiaAte ? (
            <>
              <dt className="text-[var(--ink-3)]">Garantia</dt>
              <dd className="font-semibold text-[var(--green)]">
                {order.garantiaAnos} anos · até {formatDateBr(order.garantiaAte)}
              </dd>
            </>
          ) : null}
        </dl>

        {/* Itens com reatribuição de veículo/parte */}
        <JobItemsSection order={order} />

        {/* Cores, bobinas & desconto do estoque */}
        <JobMaterialsSection order={order} />

        {finList.length > 0 ? (
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h4 className="text-[11px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
                Parcelas financeiras
              </h4>
              {isFullyPaid ? (
                <span className="rounded-full bg-[var(--green-soft)] px-2.5 py-0.5 text-[10px] font-bold text-[var(--green-ink)]">
                  ✓ Pagamento já executado
                </span>
              ) : null}
            </div>
            <div className="divide-y divide-[var(--line)] rounded-2xl border border-[var(--line)]">
              {finList.map((f) => (
                <div key={f.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-xs">
                  <div>
                    <div className="font-medium">
                      {f.descricao} · <span className="text-[var(--ink-2)]">{formatInstallmentLabel(f)}</span>
                    </div>
                    <div className="mono text-xs text-[var(--ink-3)]">
                      {f.codigo} {f.recibo ? `· ${f.recibo}` : ''} · venc. {formatDateBr(f.vencimento)}
                      {f.pagoEm ? ` · pago em ${formatDateBr(f.pagoEm)} (${f.forma || 'Quitado'})` : ''}
                      {f.verificacaoRef ? ` · Ref: ${f.verificacaoRef}` : ''}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="num font-semibold">{formatBrl(f.valorCents)}</span>
                    {f.pago ? (
                      <span className="rounded-full bg-[var(--green-soft)] px-2.5 py-0.5 text-xs font-bold text-[var(--green-ink)]">
                        ✓ Pagamento verificado
                      </span>
                    ) : order.fase !== 'orcamento' &&
                      order.fase !== 'cancelado' &&
                      order.fase !== 'perdido' &&
                      user.perfil !== 'operador' ? (
                      <>
                        {f.tipo === 'receber' ? (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                setPixCharge({
                                  title: `Cobrança Pix · ${f.codigo}`,
                                  subtitle: 'Valor bloqueado conforme orçamento aprovado',
                                  amountCents: f.valorCents,
                                  txid: f.refCodigo || f.codigo,
                                  description: f.descricao,
                                  serviceLabel: `${f.descricao} (${f.codigo})`,
                                  allowCustomAmount: false,
                                  onConfirmPaidPix: (_preset, e2eRef) =>
                                    autoSettleOrder(order.id, 'PIX', e2eRef ?? '', f.id),
                                })
                              }
                              className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-muted)]"
                            >
                              <QrCode className="h-3.5 w-3.5 text-[var(--green)]" /> Pix
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setProofDraft({
                                  entryId: f.id,
                                  forma: 'Cartão de crédito',
                                  amountCents: f.valorCents,
                                  label: f.codigo,
                                });
                                setProofCode('');
                                setPanel('proof');
                              }}
                              className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-muted)]"
                            >
                              <CreditCard className="h-3.5 w-3.5" /> Cartão
                            </button>
                          </>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => {
                            setProofDraft({
                              entryId: f.id,
                              forma: order.formaPagamento || FORMAS[0],
                              amountCents: f.valorCents,
                              label: f.codigo,
                            });
                            setProofCode('');
                            setPanel('proof');
                          }}
                          className="pressable rounded-full bg-[var(--ink)] px-3 py-1 text-xs font-semibold text-white"
                        >
                          Baixar
                        </button>
                      </>
                    ) : (
                      <span className="rounded-full bg-[var(--surface-subtle)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink-3)]">
                        {order.fase === 'orcamento' ? 'Aguardando aprovação' : 'Pendente'}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {(user.perfil === 'admin' || user.perfil === 'gestor') ? (
          <details className="rounded-2xl border border-dashed border-[var(--line)] bg-[var(--surface-muted)]/50 px-3.5 py-2.5 text-[11px] text-[var(--ink-2)]">
            <summary className="cursor-pointer font-semibold text-[var(--ink)]">
              Controle gerencial interno (custo e margem — restrito ao gestor, não visível ao cliente)
            </summary>
            <div className="mt-2 flex flex-wrap gap-4">
              <span>
                Custo estimado: <strong className="num text-[var(--ink)]">{formatBrl(totals.custoCents)}</strong>
              </span>
              <span>
                Margem interna: <strong className="num text-[var(--ink)]">{formatNum(totals.margem, 1)}%</strong>
              </span>
            </div>
          </details>
        ) : null}

        {/* Anexos (.cdr, fotos, PDF, XML) */}
        <JobAttachmentsSection order={order} />

        {/* Histórico */}
        <div>
          <h4 className="mb-2 text-[11px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">Histórico</h4>
          <div className="space-y-2 border-l border-[var(--line-strong)] pl-3">
            {order.historico
              .slice()
              .reverse()
              .map((h, i) => (
                <div key={`${h.ts}-${i}`} className="text-xs">
                  <div className="mono text-[10px] text-[var(--ink-3)]">
                    {formatDateTimeBr(h.ts)} · {h.user}
                  </div>
                  <div className="font-medium text-[var(--ink)]">{h.acao}</div>
                </div>
              ))}
          </div>
        </div>
      </div>
    </Drawer>
    <PixQrModal charge={pixCharge} onClose={() => setPixCharge(null)} />
    <OrderSupplementModal open={suppOpen} order={order} onClose={() => setSuppOpen(false)} />
    {authorizerModal}
    {securityModal}
  </>
  );
};
