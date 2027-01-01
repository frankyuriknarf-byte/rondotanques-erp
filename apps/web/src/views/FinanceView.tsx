import React, { useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  Ban,
  Calendar,
  CalendarClock,
  Check,
  Clock,
  Eye,
  EyeOff,
  FileText,
  Landmark,
  Paperclip,
  Plus,
  QrCode,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { CAT_DESPESA, FORMAS } from '../domain/constants.js';
import { addDaysIso, daysToIso, formatDateBr, monthNamePt, todayIso } from '../domain/dates.js';
import { buildReceiptHtml } from '../domain/documents.js';
import { filterFinancialEntries } from '../domain/financialSearch.js';
import { formatBrl, formatInstallmentLabel, formatNum, parseMoneyToCents } from '../domain/money.js';
import { isPaymentGatewayConfigured, UNCONFIGURED_GATEWAY_MESSAGE } from '../domain/paymentGateway.js';
import type { FinancialCancelReason, FinancialEntry, OrderAttachment } from '../domain/types.js';
import { FINANCIAL_CANCEL_REASONS, type CancelFinancialEntryOptions } from '../domain/workflow.js';
import { resolveCompanyPaymentProfile } from '../domain/pix.js';
import {
  deleteAttachmentPayload,
  loadAttachmentPayload,
  prepareOrderAttachment,
  saveAttachmentPayload,
} from '../store/attachmentsStore.js';
import { useErp } from '../store/erpStore.js';
import { PixQrModal, type PixChargeDescriptor } from '../components/finance/PixPaymentCard.js';
import { useSecurityConfirm } from '../components/auth/SecurityConfirmModal.js';
import { useContextMenu } from '../components/common/ContextMenu.js';
import { DocumentPreviewFrame } from '../components/common/DocumentPreviewFrame.js';
import { Modal } from '../components/ui/Overlays.js';
import { PrintPreviewModal, type PrintDocumentPayload } from '../components/print/PrintPreviewModal.js';

type ForecastMode = 'month' | 'year' | 'custom';
type LedgerPeriodMode = 'todos' | 'dia' | 'mes' | 'ano' | 'periodo';
type CarryoverFilterKind = 'prior_overdue_receber' | 'prior_open_pagar' | 'due_soon_pagar' | null;

const RECEIPT_ACCEPT_ATTR = '.pdf,.jpg,.jpeg,.png,.webp,.avif,.gif';
const RECEIPT_ALLOWED_EXTS = new Set(['pdf', 'jpg', 'jpeg', 'png', 'webp', 'avif', 'gif']);

const FORECAST_MODE_LABELS: ReadonlyArray<readonly [ForecastMode, string]> = [
  ['month', 'Mês'],
  ['year', 'Ano'],
  ['custom', 'Período'],
];

const LEDGER_PERIOD_LABELS: ReadonlyArray<readonly [LedgerPeriodMode, string]> = [
  ['todos', 'Todos'],
  ['dia', 'Dia'],
  ['mes', 'Mês'],
  ['ano', 'Ano'],
  ['periodo', 'Período'],
];

const CARRYOVER_FILTER_LABELS: Record<Exclude<CarryoverFilterKind, null>, string> = {
  prior_overdue_receber: 'Recebimentos atrasados (meses anteriores)',
  prior_open_pagar: 'Custos/contas anteriores em aberto',
  due_soon_pagar: 'Contas a pagar vencendo em 7 dias',
};

interface PendingReceiptFile {
  meta: OrderAttachment;
  dataUrl: string;
}

function extractFileExt(filename: string | undefined): string {
  if (!filename) return '';
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(idx + 1).toLowerCase() : '';
}

function formatReceiptBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function buildAttachmentProofRef(attachmentId: string): string {
  const cleanId = attachmentId.replace(/[^A-Za-z0-9]/g, '').slice(-12) || 'DOC01';
  const stamp = String(Date.now()).slice(-6);
  return `CMP-${stamp}-${cleanId}`;
}

function getMonthRange(ym: string): { fromIso: string; toIso: string; startTs: number; endTs: number } {
  const [yStr = '2026', mStr = '01'] = ym.split('-');
  const y = Number(yStr) || 2026;
  const m = Number(mStr) || 1;
  const lastDay = new Date(y, m, 0).getDate();
  const safeM = String(m).padStart(2, '0');
  const safeLast = String(lastDay).padStart(2, '0');
  return {
    fromIso: `${y}-${safeM}-01`,
    toIso: `${y}-${safeM}-${safeLast}`,
    startTs: new Date(y, m - 1, 1, 0, 0, 0, 0).getTime(),
    endTs: new Date(y, m - 1, lastDay, 23, 59, 59, 999).getTime(),
  };
}

function isDateWithinMonthBoundary(rawDate: string | null | undefined, ym: string): boolean {
  if (!rawDate) return false;
  const bounds = getMonthRange(ym);
  if (rawDate.includes('T')) {
    const ts = Date.parse(rawDate);
    if (Number.isFinite(ts)) {
      return ts >= bounds.startTs && ts <= bounds.endTs;
    }
  }
  const iso = rawDate.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && iso >= bounds.fromIso && iso <= bounds.toIso;
}

function matchesLedgerPeriod(
  entry: FinancialEntry,
  mode: LedgerPeriodMode,
  selectedDay: string,
  selectedMonth: string,
  selectedYear: string,
  fromIso: string,
  toIso: string,
): boolean {
  if (mode === 'todos') return true;
  const rawDate = entry.pago && entry.pagoEm ? entry.pagoEm : entry.vencimento;
  const iso = rawDate.slice(0, 10);
  if (mode === 'dia') return !selectedDay || iso === selectedDay;
  if (mode === 'mes') return !selectedMonth || isDateWithinMonthBoundary(rawDate, selectedMonth);
  if (mode === 'ano') return !selectedYear || iso.slice(0, 4) === selectedYear;
  const lo = fromIso && toIso ? (fromIso <= toIso ? fromIso : toIso) : fromIso;
  const hi = fromIso && toIso ? (fromIso <= toIso ? toIso : fromIso) : toIso;
  if (lo && iso < lo) return false;
  if (hi && iso > hi) return false;
  return true;
}

function computeFinanceForecast(
  entries: FinancialEntry[],
  mode: ForecastMode,
  month: string,
  year: string,
  customFrom: string,
  customTo: string,
) {
  let fromIso = customFrom;
  let toIso = customTo;
  let label = '';
  if (mode === 'month') {
    const r = getMonthRange(month);
    fromIso = r.fromIso;
    toIso = r.toIso;
    label = monthNamePt(month);
  } else if (mode === 'year') {
    fromIso = `${year}-01-01`;
    toIso = `${year}-12-31`;
    label = `Ano ${year}`;
  } else {
    fromIso = customFrom <= customTo ? customFrom : customTo;
    toIso = customFrom <= customTo ? customTo : customFrom;
    label = `${formatDateBr(fromIso)} a ${formatDateBr(toIso)}`;
  }

  let receitasRealizadasCents = 0;
  let receitasPrevistasCents = 0;
  let custosRealizadosCents = 0;
  let custosPrevistosCents = 0;
  let activeCount = 0;
  let canceledExcludedCount = 0;

  for (const f of entries) {
    const rawDate = f.pago && f.pagoEm ? f.pagoEm : f.vencimento;
    const d = rawDate.slice(0, 10);
    if (!d || d < fromIso || d > toIso) continue;
    if (f.cancelado) {
      canceledExcludedCount += 1;
      continue;
    }
    activeCount += 1;
    if (f.tipo === 'receber') {
      if (f.pago) receitasRealizadasCents += f.valorCents;
      else receitasPrevistasCents += f.valorCents;
    } else if (f.pago) {
      custosRealizadosCents += f.valorCents;
    } else {
      custosPrevistosCents += f.valorCents;
    }
  }

  const totalReceitasCents = receitasRealizadasCents + receitasPrevistasCents;
  const totalCustosCents = custosRealizadosCents + custosPrevistosCents;
  const resultadoLiquidoPrevistoCents = totalReceitasCents - totalCustosCents;
  const margemPrevistaPct =
    totalReceitasCents > 0 ? Math.round((resultadoLiquidoPrevistoCents / totalReceitasCents) * 1000) / 10 : 0;

  return {
    fromIso,
    toIso,
    label,
    receitasRealizadasCents,
    receitasPrevistasCents,
    custosRealizadosCents,
    custosPrevistosCents,
    resultadoLiquidoPrevistoCents,
    margemPrevistaPct,
    activeCount,
    canceledExcludedCount,
  };
}

export const FinanceView: React.FC = () => {
  const { db, user, mutate, settleFin, autoSettleOrder, reverseFin, cancelFin, createFinEntry, notify } = useErp();
  const ctxMenu = useContextMenu();
  const { confirmWithPassword, securityModal } = useSecurityConfirm();
  const [tab, setTab] = useState<'receber' | 'pagar' | 'resultado'>('receber');
  const [kpiMonth, setKpiMonth] = useState(() => todayIso().slice(0, 7));
  const [ledgerPeriodMode, setLedgerPeriodMode] = useState<LedgerPeriodMode>('todos');
  const [ledgerDay, setLedgerDay] = useState(() => todayIso());
  const [ledgerMonth, setLedgerMonth] = useState(() => todayIso().slice(0, 7));
  const [ledgerYear, setLedgerYear] = useState(() => todayIso().slice(0, 4));
  const [ledgerFrom, setLedgerFrom] = useState(() => `${todayIso().slice(0, 7)}-01`);
  const [ledgerTo, setLedgerTo] = useState(() => getMonthRange(todayIso().slice(0, 7)).toIso);
  const [carryoverFilter, setCarryoverFilter] = useState<CarryoverFilterKind>(null);
  const [forecastMode, setForecastMode] = useState<ForecastMode>('month');
  const [forecastMonth, setForecastMonth] = useState(() => todayIso().slice(0, 7));
  const [forecastYear, setForecastYear] = useState(() => todayIso().slice(0, 4));
  const [forecastFrom, setForecastFrom] = useState(() => `${todayIso().slice(0, 7)}-01`);
  const [forecastTo, setForecastTo] = useState(() => getMonthRange(todayIso().slice(0, 7)).toIso);
  const reduceMotion = useReducedMotion();
  const [newModal, setNewModal] = useState(false);
  const [hoveredWeekIdx, setHoveredWeekIdx] = useState<number | null>(null);
  const [printDoc, setPrintDoc] = useState<PrintDocumentPayload | null>(null);
  const [pixCharge, setPixCharge] = useState<PixChargeDescriptor | null>(null);
  const [settleTarget, setSettleTarget] = useState<FinancialEntry | null>(null);
  const [settleForma, setSettleForma] = useState<string>(FORMAS[0]);
  const [settleDate, setSettleDate] = useState<string>(todayIso());
  const [settleProof, setSettleProof] = useState<string>('');
  const [settleReceiptFile, setSettleReceiptFile] = useState<PendingReceiptFile | null>(null);
  const [settleBusy, setSettleBusy] = useState(false);
  const receiptInputRef = useRef<HTMLInputElement>(null);
  const [receiptPreview, setReceiptPreview] = useState<{ name: string; ext: string; dataUrl: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [showCanceled, setShowCanceled] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<FinancialEntry | null>(null);
  const [cancelReasonType, setCancelReasonType] = useState<FinancialCancelReason>('erro_lancamento');
  const [cancelDetail, setCancelDetail] = useState('');
  const [cancelEstornoRef, setCancelEstornoRef] = useState('');
  const [cancelUseOverride, setCancelUseOverride] = useState(false);
  const [cancelOverrideJust, setCancelOverrideJust] = useState('');
  const [cancelError, setCancelError] = useState('');
  const [sensitiveAuthorized, setSensitiveAuthorized] = useState(false);
  const paymentProfile = useMemo(() => resolveCompanyPaymentProfile(db.config), [db.config]);
  const gatewayConfigured = isPaymentGatewayConfigured();

  const closeSettleModal = () => {
    setSettleTarget(null);
    setSettleProof('');
    setSettleReceiptFile(null);
    setSettleBusy(false);
    if (receiptInputRef.current) receiptInputRef.current.value = '';
  };

  const openSettleModal = (entry: FinancialEntry) => {
    setSettleTarget(entry);
    setSettleForma(entry.forma || FORMAS[0]);
    setSettleDate(todayIso());
    setSettleProof('');
    setSettleReceiptFile(null);
    setSettleBusy(false);
  };

  const handlePickReceiptFile = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const ext = extractFileExt(file.name);
    if (!RECEIPT_ALLOWED_EXTS.has(ext)) {
      notify('Envie um comprovante em imagem (JPG, PNG, WEBP, AVIF, GIF) ou PDF.', 'error');
      if (receiptInputRef.current) receiptInputRef.current.value = '';
      return;
    }
    setSettleBusy(true);
    try {
      const res = await prepareOrderAttachment(file, user.nome);
      if (!res.ok) {
        notify(res.error, 'error');
        return;
      }
      setSettleReceiptFile({ meta: res.meta, dataUrl: res.dataUrl });
    } finally {
      setSettleBusy(false);
      if (receiptInputRef.current) receiptInputRef.current.value = '';
    }
  };

  const handleConfirmSettle = async () => {
    if (!settleTarget || settleBusy) return;
    setSettleBusy(true);
    let savedAttachmentId: string | null = null;
    try {
      const typedProof = settleProof.trim();
      let effectiveProofRef = typedProof;
      if (settleReceiptFile) {
        const stored = await saveAttachmentPayload(settleReceiptFile.meta.id, settleReceiptFile.dataUrl);
        if (!stored) {
          notify('Não foi possível gravar o comprovante neste dispositivo.', 'error');
          return;
        }
        savedAttachmentId = settleReceiptFile.meta.id;
        if (!effectiveProofRef) {
          effectiveProofRef = buildAttachmentProofRef(settleReceiptFile.meta.id);
        }
      }

      const ok =
        settleTarget.ref && settleTarget.tipo === 'receber'
          ? autoSettleOrder(settleTarget.ref, settleForma, effectiveProofRef, settleTarget.id)
          : settleFin(settleTarget.id, settleDate, settleForma, effectiveProofRef);

      if (!ok) {
        if (savedAttachmentId) {
          await deleteAttachmentPayload(savedAttachmentId);
        }
        return;
      }

      if (settleReceiptFile) {
        const targetId = settleTarget.id;
        const attId = settleReceiptFile.meta.id;
        const attName = settleReceiptFile.meta.nome;
        mutate((draft) => {
          const entry = draft.financeiro.find((x) => x.id === targetId);
          if (entry) {
            entry.comprovanteAnexoId = attId;
            entry.comprovanteNome = attName;
          }
        });
      }
      closeSettleModal();
    } finally {
      setSettleBusy(false);
    }
  };

  const handleOpenAttachedReceipt = async (entry: FinancialEntry) => {
    if (!entry.comprovanteAnexoId) return;
    const dataUrl = await loadAttachmentPayload(entry.comprovanteAnexoId);
    if (!dataUrl) {
      notify('Comprovante anexado não encontrado neste dispositivo.', 'error');
      return;
    }
    const name = entry.comprovanteNome || `comprovante-${entry.codigo}.pdf`;
    setReceiptPreview({ name, ext: extractFileExt(name), dataUrl });
  };

  const openCancelModal = (entry: FinancialEntry) => {
    setCancelTarget(entry);
    setCancelReasonType(entry.pago ? 'estorno_pagamento' : 'erro_lancamento');
    setCancelDetail('');
    setCancelEstornoRef('');
    setCancelUseOverride(false);
    setCancelOverrideJust('');
    setCancelError('');
  };

  const requestRevealSensitiveData = (afterAuthorized?: () => void) => {
    confirmWithPassword({
      title: 'Autorizar exposição de dados financeiros',
      description:
        'Dados bancários, chave Pix e geração de cobranças avulsas são restritos. Confirme com credenciais de administrador ou gestor.',
      actionLabel: 'Expor dados bancários e financeiros',
      confirmLabel: 'Autorizar visualização',
      requiredRoles: ['admin', 'gestor'],
      onAuthorized: () => {
        setSensitiveAuthorized(true);
        afterAuthorized?.();
      },
    });
  };

  const [tipo, setTipo] = useState<'pagar' | 'receber'>('pagar');
  const [categoria, setCategoria] = useState('Despesas fixas');
  const [descricao, setDescricao] = useState('');
  const [valorStr, setValorStr] = useState('');
  const [venc, setVenc] = useState(todayIso());
  const [entryClientId, setEntryClientId] = useState('');
  const [entryOrderId, setEntryOrderId] = useState('');
  const [quickPixModal, setQuickPixModal] = useState(false);
  const [quickPixOrderId, setQuickPixOrderId] = useState('');
  const [quickPixDesc, setQuickPixDesc] = useState('');

  const activeEntries = useMemo(() => db.financeiro.filter((f) => !f.cancelado), [db.financeiro]);
  const canceledCount = useMemo(() => db.financeiro.filter((f) => f.cancelado).length, [db.financeiro]);
  const rec = useMemo(() => activeEntries.filter((f) => f.tipo === 'receber'), [activeEntries]);
  const pag = useMemo(() => activeEntries.filter((f) => f.tipo === 'pagar'), [activeEntries]);
  const sum = (list: typeof activeEntries) => list.reduce((a, f) => a + f.valorCents, 0);

  const kpiBounds = useMemo(() => getMonthRange(kpiMonth), [kpiMonth]);
  const today = todayIso();
  const recOpen = sum(rec.filter((f) => !f.pago));
  const recMonth = sum(rec.filter((f) => f.pago && isDateWithinMonthBoundary(f.pagoEm, kpiMonth)));
  const pagMonth = sum(pag.filter((f) => f.pago && isDateWithinMonthBoundary(f.pagoEm, kpiMonth)));
  const saldoMonth = recMonth - pagMonth;
  const pagOpen = sum(pag.filter((f) => !f.pago));
  const overdue = activeEntries.filter((f) => !f.pago && (daysToIso(f.vencimento) ?? 0) < 0);

  const carryoverAlerts = useMemo(() => {
    const priorOverdueReceivables = rec.filter(
      (f) => !f.pago && f.vencimento.slice(0, 10) < kpiBounds.fromIso && f.vencimento.slice(0, 10) < today,
    );
    const priorOpenPayables = pag.filter(
      (f) => !f.pago && f.vencimento.slice(0, 10) < kpiBounds.fromIso,
    );
    const dueSoonPayables = pag.filter((f) => {
      if (f.pago) return false;
      const diff = daysToIso(f.vencimento);
      return diff !== null && diff >= 0 && diff <= 7;
    });
    return {
      priorOverdueReceivables,
      priorOverdueReceivablesCents: sum(priorOverdueReceivables),
      priorOpenPayables,
      priorOpenPayablesCents: sum(priorOpenPayables),
      dueSoonPayables,
      dueSoonPayablesCents: sum(dueSoonPayables),
    };
  }, [kpiBounds.fromIso, pag, rec, today]);

  const hasCarryoverAlerts =
    carryoverAlerts.priorOverdueReceivables.length > 0 ||
    carryoverAlerts.priorOpenPayables.length > 0 ||
    carryoverAlerts.dueSoonPayables.length > 0;

  // Projeção de 7 semanas no estilo gráfico hachurado da foto Product Sales Performance
  const weeks = useMemo(() => {
    let saldo = sum(rec.filter((f) => f.pago)) - sum(pag.filter((f) => f.pago));
    return Array.from({ length: 7 }).map((_, w) => {
      const a = addDaysIso(todayIso(), w * 7);
      const b = addDaysIso(todayIso(), w * 7 + 6);
      const inRange = (x: (typeof activeEntries)[number]) =>
        !x.pago && (w === 0 ? x.vencimento <= b : x.vencimento >= a && x.vencimento <= b);
      const inn = sum(rec.filter(inRange));
      const out = sum(pag.filter(inRange));
      saldo += inn - out;
      return {
        label: `${formatDateBr(a).slice(0, 5)}–${formatDateBr(b).slice(0, 5)}`,
        shortLabel: formatDateBr(a).slice(0, 5),
        inn,
        out,
        saldo,
      };
    });
  }, [pag, rec]);

  const maxWeekVal = Math.max(1, ...weeks.map((w) => Math.max(w.inn, w.out)));
  const peakWeekIdx = useMemo(() => {
    let bestIdx = 0;
    let bestVal = 0;
    weeks.forEach((w, idx) => {
      if (w.inn > bestVal) {
        bestVal = w.inn;
        bestIdx = idx;
      }
    });
    return bestVal > 0 ? bestIdx : -1;
  }, [weeks]);
  const tabBaseList = useMemo(
    () =>
      db.financeiro.filter((f) => {
        if (f.tipo !== (tab === 'pagar' ? 'pagar' : 'receber')) return false;
        if (!showCanceled && f.cancelado) return false;
        if (carryoverFilter === 'prior_overdue_receber') {
          return (
            !f.cancelado &&
            !f.pago &&
            f.tipo === 'receber' &&
            f.vencimento.slice(0, 10) < kpiBounds.fromIso &&
            f.vencimento.slice(0, 10) < today
          );
        }
        if (carryoverFilter === 'prior_open_pagar') {
          return !f.cancelado && !f.pago && f.tipo === 'pagar' && f.vencimento.slice(0, 10) < kpiBounds.fromIso;
        }
        if (carryoverFilter === 'due_soon_pagar') {
          if (f.cancelado || f.pago || f.tipo !== 'pagar') return false;
          const diff = daysToIso(f.vencimento);
          return diff !== null && diff >= 0 && diff <= 7;
        }
        return matchesLedgerPeriod(
          f,
          ledgerPeriodMode,
          ledgerDay,
          ledgerMonth,
          ledgerYear,
          ledgerFrom,
          ledgerTo,
        );
      }),
    [
      carryoverFilter,
      db.financeiro,
      kpiBounds.fromIso,
      ledgerDay,
      ledgerFrom,
      ledgerMonth,
      ledgerPeriodMode,
      ledgerTo,
      ledgerYear,
      showCanceled,
      tab,
      today,
    ],
  );
  const searchResult = useMemo(
    () => filterFinancialEntries(tabBaseList, searchQuery, db),
    [db, searchQuery, tabBaseList],
  );
  const list = useMemo(
    () =>
      searchResult.items
        .slice()
        .sort(
          (a, b) =>
            Number(Boolean(a.cancelado)) - Number(Boolean(b.cancelado)) ||
            Number(a.pago) - Number(b.pago) ||
            a.vencimento.localeCompare(b.vencimento),
        ),
    [searchResult.items],
  );
  const filteredActiveTotalCents = useMemo(
    () => searchResult.items.filter((f) => !f.cancelado).reduce((acc, f) => acc + f.valorCents, 0),
    [searchResult.items],
  );
  const filteredCanceledCount = useMemo(
    () => searchResult.items.filter((f) => f.cancelado).length,
    [searchResult.items],
  );

  // Composição por forma de pagamento (estilo Virtual Cards da foto)
  const paymentMix = useMemo(() => {
    const paid = activeEntries.filter((f) => f.pago);
    const total = Math.max(1, sum(paid));
    const byForma = new Map<string, number>();
    paid.forEach((f) => {
      const key = f.forma || 'Outros';
      byForma.set(key, (byForma.get(key) ?? 0) + f.valorCents);
    });
    return [...byForma.entries()]
      .map(([forma, cents]) => ({ forma, pct: Math.round((cents / total) * 100), cents }))
      .sort((a, b) => b.cents - a.cents)
      .slice(0, 4);
  }, [activeEntries]);

  const forecastYears = useMemo(() => {
    const curYr = Number(todayIso().slice(0, 4)) || 2026;
    const set = new Set<string>([String(curYr - 1), String(curYr), String(curYr + 1)]);
    for (const f of db.financeiro) {
      const y = (f.pago && f.pagoEm ? f.pagoEm : f.vencimento).slice(0, 4);
      if (/^\d{4}$/.test(y)) set.add(y);
    }
    return [...set].sort((a, b) => b.localeCompare(a));
  }, [db.financeiro]);

  const forecast = useMemo(
    () => computeFinanceForecast(db.financeiro, forecastMode, forecastMonth, forecastYear, forecastFrom, forecastTo),
    [db.financeiro, forecastMode, forecastMonth, forecastYear, forecastFrom, forecastTo],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[11px] font-semibold tracking-[0.12em] text-[var(--ink-3)] uppercase">
            Financeiro
          </div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[var(--ink)]">
            Recebimentos, despesas e fluxo de caixa
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const openAvulso = () => {
                if (db.clientes.length === 0) {
                  notify('Cadastre um cliente antes de emitir um QR Pix rápido.', 'error');
                  return;
                }
                setQuickPixOrderId('');
                setQuickPixDesc('');
                setQuickPixModal(true);
              };
              if (sensitiveAuthorized) {
                openAvulso();
              } else {
                requestRevealSensitiveData(openAvulso);
              }
            }}
            className="pressable liquid-glass inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold text-[var(--ink)]"
          >
            <QrCode className="h-3.5 w-3.5 text-[var(--green)]" /> QR Pix avulso
          </button>
          <button
            type="button"
            onClick={() => setNewModal(true)}
            className="pressable inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--ink)] px-4 text-xs font-semibold text-white"
          >
            <Plus className="h-3.5 w-3.5" /> Novo lançamento
          </button>
        </div>
      </div>

      {/* Resumo bancário oficial protegido — exposição somente mediante autorização */}
      <div
        data-testid="finance-bank-shield"
        className="liquid-glass-pill-panel flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-2.5 text-xs"
      >
        <div className="flex flex-wrap items-center gap-2 text-[var(--ink-2)]">
          <Landmark className="h-3.5 w-3.5 text-[var(--green)]" />
          <span className="font-semibold text-[var(--ink)]">{paymentProfile.banco}</span>
          <span>· Ag {sensitiveAuthorized ? paymentProfile.agencia : '••••'}</span>
          <span>· C/c {sensitiveAuthorized ? paymentProfile.conta : '••••••'}</span>
          <span>
            · Chave Pix:{' '}
            <b className="mono text-[var(--ink)]">
              {sensitiveAuthorized ? paymentProfile.pixChave : '•••.•••.•••/••••-••'}
            </b>
          </span>
          <span>
            · Titular:{' '}
            <b className="text-[var(--ink)]">
              {sensitiveAuthorized ? paymentProfile.pixTitular : 'Protegido (requer autorização)'}
            </b>
          </span>
        </div>
        <button
          type="button"
          data-testid="toggle-sensitive-finance-btn"
          onClick={() => {
            if (sensitiveAuthorized) {
              setSensitiveAuthorized(false);
            } else {
              requestRevealSensitiveData();
            }
          }}
          className="pressable liquid-glass inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold text-[var(--ink)]"
        >
          {sensitiveAuthorized ? (
            <>
              <EyeOff className="h-3.5 w-3.5" /> Ocultar dados
            </>
          ) : (
            <>
              <Eye className="h-3.5 w-3.5" /> Autorizar exposição
            </>
          )}
        </button>
      </div>

      {/* Barra inteligente de pendências e contas de meses anteriores */}
      {hasCarryoverAlerts ? (
        <div
          data-testid="finance-carryover-alerts"
          className="flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2.5 text-xs"
        >
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
            <AlertTriangle className="h-3.5 w-3.5 text-[var(--amber-ink)]" />
            Alertas em aberto
          </span>
          {carryoverAlerts.priorOverdueReceivables.length > 0 ? (
            <button
              type="button"
              data-testid="alert-prior-overdue-receber"
              onClick={() => {
                setTab('receber');
                setLedgerPeriodMode('todos');
                setCarryoverFilter('prior_overdue_receber');
              }}
              className="pressable inline-flex items-center gap-1.5 rounded-full border border-[var(--red)]/25 bg-[var(--red-soft)] px-3 py-1 text-[11px] font-semibold text-[var(--red-ink)]"
            >
              <AlertTriangle className="h-3 w-3" />
              Recebimentos atrasados (meses anteriores): {carryoverAlerts.priorOverdueReceivables.length} ·{' '}
              <span className="num">{formatBrl(carryoverAlerts.priorOverdueReceivablesCents)}</span>
            </button>
          ) : null}
          {carryoverAlerts.priorOpenPayables.length > 0 ? (
            <button
              type="button"
              data-testid="alert-prior-open-pagar"
              onClick={() => {
                setTab('pagar');
                setLedgerPeriodMode('todos');
                setCarryoverFilter('prior_open_pagar');
              }}
              className="pressable inline-flex items-center gap-1.5 rounded-full border border-[var(--amber)]/30 bg-[var(--amber-soft)] px-3 py-1 text-[11px] font-semibold text-[var(--amber-ink)]"
            >
              <Clock className="h-3 w-3" />
              Custos/contas anteriores em aberto: {carryoverAlerts.priorOpenPayables.length} ·{' '}
              <span className="num">{formatBrl(carryoverAlerts.priorOpenPayablesCents)}</span>
            </button>
          ) : null}
          {carryoverAlerts.dueSoonPayables.length > 0 ? (
            <button
              type="button"
              data-testid="alert-due-soon-pagar"
              onClick={() => {
                setTab('pagar');
                setLedgerPeriodMode('todos');
                setCarryoverFilter('due_soon_pagar');
              }}
              className="pressable inline-flex items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface-muted)] px-3 py-1 text-[11px] font-semibold text-[var(--ink)]"
            >
              <CalendarClock className="h-3 w-3 text-[var(--accent-text)]" />
              Contas a pagar vencendo em 7 dias: {carryoverAlerts.dueSoonPayables.length} ·{' '}
              <span className="num">{formatBrl(carryoverAlerts.dueSoonPayablesCents)}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {/* KPIs — fechamento mensal estrito (dia 01 00:00 → último dia 23:59) + saldos em aberto */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-[var(--ink-3)]">
            <span className="font-semibold text-[var(--ink-2)]">Resumo mensal ({monthNamePt(kpiMonth)})</span>
            <span className="num text-[11px]">
              · Janela estrita: {formatDateBr(kpiBounds.fromIso)} 00:00 até {formatDateBr(kpiBounds.toIso)} 23:59
            </span>
          </div>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--ink-2)]">
            <Calendar className="h-3.5 w-3.5 text-[var(--ink-3)]" />
            <span>Mês dos indicadores</span>
            <input
              type="month"
              data-testid="finance-kpi-month"
              aria-label="Mês de referência dos indicadores"
              value={kpiMonth}
              onChange={(e) => {
                if (e.target.value) setKpiMonth(e.target.value);
              }}
              className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
          </label>
        </div>

        <div className="grid gap-3 @[560px]/main:grid-cols-2 @[960px]/main:grid-cols-3">
          <div className="rounded-[20px] border border-[var(--line)] bg-[var(--surface)] p-4">
            <div className="text-[11px] font-medium text-[var(--ink-3)]">Recebido no mês</div>
            <div data-testid="finance-kpi-rec-month" className="num mt-1.5 text-[24px] font-light tracking-[-0.02em] text-[var(--green-ink)]">
              {formatBrl(recMonth)}
            </div>
            <div className="mt-1 text-[11px] text-[var(--ink-3)]">Baixas confirmadas em {monthNamePt(kpiMonth)}</div>
          </div>
          <div className="rounded-[20px] border border-[var(--line)] bg-[var(--surface)] p-4">
            <div className="text-[11px] font-medium text-[var(--ink-3)]">Despesas do mês</div>
            <div data-testid="finance-kpi-desp-month" className="num mt-1.5 text-[24px] font-light tracking-[-0.02em] text-[var(--red-ink)]">
              {formatBrl(pagMonth)}
            </div>
            <div className="mt-1 text-[11px] text-[var(--ink-3)]">Contas pagas em {monthNamePt(kpiMonth)}</div>
          </div>
          <div className="rounded-[20px] border border-[var(--accent-strong)]/40 bg-[var(--accent-soft)]/55 p-4">
            <div className="text-[11px] font-medium text-[var(--ink-2)]">Saldo do mês</div>
            <div data-testid="finance-kpi-saldo-month" className="num mt-1.5 text-[24px] font-light tracking-[-0.02em] text-[var(--ink)]">
              {formatBrl(saldoMonth)}
            </div>
            <div className="mt-1 text-[11px] text-[var(--ink-3)]">Reinicia no dia 01 às 00:00</div>
          </div>
          <div className="rounded-[20px] border border-[var(--line)] bg-[var(--surface)] p-4">
            <div className="text-[11px] font-medium text-[var(--ink-3)]">A receber</div>
            <div className="num mt-1.5 text-[24px] font-light tracking-[-0.02em] text-[var(--ink)]">
              {formatBrl(recOpen)}
            </div>
            <div className="mt-1 text-[11px] text-[var(--ink-3)]">Todos os títulos em aberto</div>
          </div>
          <div className="rounded-[20px] border border-[var(--line)] bg-[var(--surface)] p-4">
            <div className="text-[11px] font-medium text-[var(--ink-3)]">A pagar</div>
            <div className="num mt-1.5 text-[24px] font-light tracking-[-0.02em] text-[var(--ink)]">
              {formatBrl(pagOpen)}
            </div>
            <div className="mt-1 text-[11px] text-[var(--ink-3)]">Todos os compromissos em aberto</div>
          </div>
          <div className="rounded-[20px] border border-[var(--line)] bg-[var(--surface)] p-4">
            <div className="text-[11px] font-medium text-[var(--ink-3)]">Vencidos</div>
            <div className="num mt-1.5 text-[24px] font-light tracking-[-0.02em] text-[var(--red-ink)]">
              {formatBrl(sum(overdue))}
            </div>
            <div className="mt-1 text-[11px] text-[var(--ink-3)]">{overdue.length} título(s) vencido(s)</div>
          </div>
        </div>
      </div>

      <div className="liquid-glass-pill-panel inline-flex max-w-full flex-wrap rounded-2xl p-1 sm:rounded-full">
        {(
          [
            ['receber', 'A receber'],
            ['pagar', 'A pagar'],
            ['resultado', 'Fluxo e gráficos'],
          ] as const
        ).map(([k, l]) => (
          <button
            key={k}
            type="button"
            aria-pressed={tab === k}
            onClick={() => {
              setTab(k);
              setCarryoverFilter(null);
            }}
            className={`pressable relative rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors duration-150 ${
              tab === k ? 'text-white' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
            }`}
          >
            {tab === k ? (
              <motion.span
                layoutId="finance-tab-pill"
                transition={reduceMotion ? { duration: 0 } : { type: 'spring', duration: 0.3, bounce: 0.14 }}
                aria-hidden="true"
                className="expo-glass-dark absolute inset-0 rounded-full"
              />
            ) : null}
            <span className="relative z-10">{l}</span>
          </button>
        ))}
      </div>

      {tab === 'resultado' ? (
        <div className="space-y-4">
          {/* Painel de realizado e previsão por Mês / Ano / Período */}
          <section
            data-testid="finance-forecast-panel"
            className="rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-5"
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-semibold text-[var(--ink)]">
                  Realizado e previsão ({forecast.label})
                </h2>
                <p className="text-xs text-[var(--ink-3)]">
                  Receitas e custos/despesas pagos e em aberto no período (títulos cancelados excluídos automaticamente)
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div
                  role="group"
                  aria-label="Filtrar previsão no fluxo financeiro"
                  className="liquid-glass-pill-panel inline-flex rounded-full p-0.5"
                >
                  {FORECAST_MODE_LABELS.map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={forecastMode === key}
                      onClick={() => setForecastMode(key)}
                      className={`pressable rounded-full px-3 py-1 text-[11px] font-medium transition-colors duration-150 ${
                        forecastMode === key
                          ? 'clay-nav-active-pill font-semibold text-[var(--ink)]'
                          : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {forecastMode === 'month' ? (
                  <input
                    type="month"
                    aria-label="Mês da previsão no financeiro"
                    value={forecastMonth}
                    onChange={(e) => setForecastMonth(e.target.value)}
                    className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                ) : null}
                {forecastMode === 'year' ? (
                  <select
                    aria-label="Ano da previsão no financeiro"
                    value={forecastYear}
                    onChange={(e) => setForecastYear(e.target.value)}
                    className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  >
                    {forecastYears.map((yr) => (
                      <option key={yr} value={yr}>
                        {yr}
                      </option>
                    ))}
                  </select>
                ) : null}
                {forecastMode === 'custom' ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <label className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-3)]">
                      De
                      <input
                        type="date"
                        aria-label="Data inicial da previsão no financeiro"
                        value={forecastFrom}
                        onChange={(e) => setForecastFrom(e.target.value)}
                        className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-3)]">
                      Até
                      <input
                        type="date"
                        aria-label="Data final da previsão no financeiro"
                        value={forecastTo}
                        onChange={(e) => setForecastTo(e.target.value)}
                        className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                      />
                    </label>
                  </div>
                ) : null}
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-muted)]/65 p-3">
                <div className="text-[10.5px] font-medium text-[var(--ink-3)]">Receitas realizadas</div>
                <div data-testid="finance-forecast-rec-real" className="num mt-1 text-base font-bold text-[var(--green-ink)]">
                  {formatBrl(forecast.receitasRealizadasCents)}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-muted)]/65 p-3">
                <div className="text-[10.5px] font-medium text-[var(--ink-3)]">Receitas previstas</div>
                <div data-testid="finance-forecast-rec-prev" className="num mt-1 text-base font-bold text-[var(--ink)]">
                  {formatBrl(forecast.receitasPrevistasCents)}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-muted)]/65 p-3">
                <div className="text-[10.5px] font-medium text-[var(--ink-3)]">Custos/Despesas realizados</div>
                <div data-testid="finance-forecast-pag-real" className="num mt-1 text-base font-bold text-[var(--red-ink)]">
                  {formatBrl(forecast.custosRealizadosCents)}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-muted)]/65 p-3">
                <div className="text-[10.5px] font-medium text-[var(--ink-3)]">Custos/Despesas previstos</div>
                <div data-testid="finance-forecast-pag-prev" className="num mt-1 text-base font-bold text-[var(--ink-2)]">
                  {formatBrl(forecast.custosPrevistosCents)}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--accent-strong)]/45 bg-[var(--accent-soft)] p-3">
                <div className="text-[10.5px] font-medium text-[var(--ink-2)]">Resultado líquido previsto</div>
                <div data-testid="finance-forecast-net" className="num mt-1 text-base font-bold text-[var(--ink)]">
                  {formatBrl(forecast.resultadoLiquidoPrevistoCents)}
                </div>
                <div className="num mt-0.5 text-[10.5px] font-semibold text-[var(--accent-text)]">
                  Margem prevista: {formatNum(forecast.margemPrevistaPct, 1)}%
                </div>
              </div>
            </div>
            {forecast.canceledExcludedCount > 0 ? (
              <p className="mt-2 text-[11px] text-[var(--ink-3)]">
                {forecast.activeCount} lançamento(s) ativo(s) considerado(s) · {forecast.canceledExcludedCount} cancelado(s) excluído(s) do cálculo.
              </p>
            ) : null}
          </section>

        <div className="grid gap-4 @[860px]/main:grid-cols-[1.4fr_1fr]">
          {/* Gráfico hachurado estilo "Activity" da foto Product Sales Performance */}
          <section className="rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-[15px] font-semibold text-[var(--ink)]">Projeção semanal de caixa</h2>
                <p className="text-xs text-[var(--ink-3)]">Próximas 7 semanas · destaque hachurado na maior movimentação</p>
              </div>
              <span className="liquid-glass-badge rounded-full px-3 py-1 text-[11px] font-semibold text-[var(--ink)]">
                Saldo final: <span className="num">{formatBrl(weeks[weeks.length - 1]?.saldo ?? 0)}</span>
              </span>
            </div>

            <div className="mt-6 flex h-[190px] items-end justify-between gap-3" role="group" aria-label="Projeção semanal de entradas e saídas">
              {weeks.map((w, idx) => {
                const val = Math.max(w.inn, w.out, 1);
                const pct = Math.max(18, Math.round((val / maxWeekVal) * 100));
                const isHighlight = hoveredWeekIdx === idx || (hoveredWeekIdx === null && peakWeekIdx === idx);
                return (
                  <div
                    key={w.label}
                    role="button"
                    tabIndex={0}
                    aria-label={`${w.label}: saldo ${formatBrl(w.saldo)}`}
                    onMouseEnter={() => setHoveredWeekIdx(idx)}
                    onMouseLeave={() => setHoveredWeekIdx(null)}
                    onFocus={() => setHoveredWeekIdx(idx)}
                    onBlur={() => setHoveredWeekIdx(null)}
                    className="relative flex h-full flex-1 cursor-pointer flex-col items-center justify-end outline-none"
                  >
                    {isHighlight ? (
                      <span className="num mb-1.5 rounded-full bg-[var(--lime)] px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-[var(--lime-ink)]">
                        {formatBrl(w.saldo)}
                      </span>
                    ) : null}
                    <div
                      style={{ height: `${pct}%` }}
                      className={`w-full rounded-2xl border transition-[background-color,border-color] duration-150 motion-reduce:transition-none ${
                        isHighlight
                          ? 'diagonal-hatch-lime border-[var(--lime-strong)]'
                          : 'border-transparent bg-[var(--surface-subtle)]'
                      }`}
                    />
                    <span className="num mt-2 text-[10px] font-medium text-[var(--ink-3)]">{w.shortLabel}</span>
                  </div>
                );
              })}
            </div>
            {(() => {
              const fallbackIdx = peakWeekIdx >= 0 ? peakWeekIdx : 0;
              const activeW = weeks[hoveredWeekIdx ?? fallbackIdx];
              if (!activeW) return null;
              return (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--surface-muted)] px-3 py-2 text-[11px]">
                  <span className="font-medium text-[var(--ink-2)]">
                    Semana <strong className="text-[var(--ink)]">{activeW.label}</strong>
                  </span>
                  <div className="num flex flex-wrap items-center gap-3 font-semibold">
                    <span className="text-[var(--green-ink)]">+ {formatBrl(activeW.inn)}</span>
                    <span className="text-[var(--red-ink)]">− {formatBrl(activeW.out)}</span>
                    <span className="text-[var(--ink)]">Saldo: {formatBrl(activeW.saldo)}</span>
                  </div>
                </div>
              );
            })()}
          </section>

          {/* Barras largas em pílula estilo "Virtual Cards" da foto */}
          <section className="rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-5">
            <h2 className="text-[15px] font-semibold text-[var(--ink)]">Meios de pagamento realizados</h2>
            <p className="mt-0.5 text-xs text-[var(--ink-3)]">Distribuição sobre títulos liquidados</p>

            <div className="mt-5 space-y-3">
              {paymentMix.map((m) => (
                <div key={m.forma} className="grid grid-cols-[110px_1fr] items-center gap-3 text-xs">
                  <span className="truncate font-medium text-[var(--ink-2)]">{m.forma}</span>
                  <div className="relative h-9 overflow-hidden rounded-xl bg-[var(--surface-subtle)]">
                    <div
                      style={{ width: `${Math.max(18, m.pct)}%` }}
                      className="flex h-full items-center rounded-xl bg-[var(--surface)] px-3 shadow-xs"
                    >
                      <span className="num font-semibold text-[var(--ink)]">{m.pct}%</span>
                    </div>
                    <span className="num pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[11px] font-medium text-[var(--ink-2)]">
                      {formatBrl(m.cents)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Filtro temporal histórico (Todos | Dia | Mês | Ano | Período) + chip de alerta ativo */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Filtrar lançamentos por período"
                className="liquid-glass-pill-panel inline-flex max-w-full flex-wrap rounded-2xl p-0.5 sm:rounded-full"
              >
                {LEDGER_PERIOD_LABELS.map(([modeKey, label]) => (
                  <button
                    key={modeKey}
                    type="button"
                    aria-pressed={ledgerPeriodMode === modeKey && !carryoverFilter}
                    onClick={() => {
                      setCarryoverFilter(null);
                      setLedgerPeriodMode(modeKey);
                    }}
                    className={`pressable rounded-full px-3 py-1 text-[11px] font-medium transition-colors duration-150 ${
                      ledgerPeriodMode === modeKey && !carryoverFilter
                        ? 'clay-nav-active-pill font-semibold text-[var(--ink)]'
                        : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {carryoverFilter ? (
                <button
                  type="button"
                  data-testid="clear-carryover-filter"
                  onClick={() => setCarryoverFilter(null)}
                  className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--accent)]/45 bg-[var(--accent-soft)] px-3 py-1 text-[11px] font-semibold text-[var(--ink)]"
                >
                  <span>{CARRYOVER_FILTER_LABELS[carryoverFilter]}</span>
                  <X className="h-3 w-3" />
                </button>
              ) : null}
            </div>

            {!carryoverFilter ? (
              <div className="flex flex-wrap items-center gap-2">
                {ledgerPeriodMode === 'dia' ? (
                  <input
                    type="date"
                    aria-label="Filtrar lançamentos por dia"
                    value={ledgerDay}
                    onChange={(e) => setLedgerDay(e.target.value)}
                    className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                ) : null}
                {ledgerPeriodMode === 'mes' ? (
                  <input
                    type="month"
                    aria-label="Filtrar lançamentos por mês"
                    value={ledgerMonth}
                    onChange={(e) => setLedgerMonth(e.target.value)}
                    className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                ) : null}
                {ledgerPeriodMode === 'ano' ? (
                  <select
                    aria-label="Filtrar lançamentos por ano"
                    value={ledgerYear}
                    onChange={(e) => setLedgerYear(e.target.value)}
                    className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  >
                    {forecastYears.map((yr) => (
                      <option key={yr} value={yr}>
                        {yr}
                      </option>
                    ))}
                  </select>
                ) : null}
                {ledgerPeriodMode === 'periodo' ? (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ink-3)]">
                    <label className="inline-flex items-center gap-1">
                      De
                      <input
                        type="date"
                        aria-label="Data inicial dos lançamentos"
                        value={ledgerFrom}
                        onChange={(e) => setLedgerFrom(e.target.value)}
                        className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1">
                      Até
                      <input
                        type="date"
                        aria-label="Data final dos lançamentos"
                        value={ledgerTo}
                        onChange={(e) => setLedgerTo(e.target.value)}
                        className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                      />
                    </label>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative w-full sm:max-w-md sm:flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-3)]" />
              <input
                aria-label="Buscar lançamentos financeiros"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar: 450 noronha, 400-500, >500, pix dezembro, OV/FIN/NF..."
                className="h-9 w-full rounded-full border border-[var(--line)] bg-[var(--surface)] pr-9 pl-9 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              />
              {searchQuery ? (
                <button
                  type="button"
                  aria-label="Limpar busca financeira"
                  onClick={() => setSearchQuery('')}
                  className="absolute top-1/2 right-2.5 grid h-5 w-5 -translate-y-1/2 place-items-center rounded-full text-[var(--ink-3)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]"
                >
                  <X className="h-3 w-3" />
                </button>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                data-testid="finance-search-count"
                className="num rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 py-1 font-medium text-[var(--ink-2)]"
              >
                {searchResult.count} lançamento(s)
              </span>
              <span
                data-testid="finance-search-total"
                className="num rounded-full bg-[var(--accent-soft)] px-3 py-1 font-semibold text-[var(--ink)]"
              >
                Total: {formatBrl(filteredActiveTotalCents)}
                {filteredCanceledCount > 0 ? ` (${filteredCanceledCount} cancelado(s) fora do total)` : ''}
              </span>
              {canceledCount > 0 ? (
                <button
                  type="button"
                  aria-pressed={showCanceled}
                  onClick={() => setShowCanceled((prev) => !prev)}
                  className={`pressable rounded-full border px-3 py-1 text-[11px] font-medium ${
                    showCanceled
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink)]'
                      : 'border-[var(--line)] bg-[var(--surface)] text-[var(--ink-2)] hover:text-[var(--ink)]'
                  }`}
                >
                  {showCanceled ? 'Ocultar cancelados' : `Mostrar cancelados (${canceledCount})`}
                </button>
              ) : null}
            </div>
          </div>

          <div data-scroll-x="true" className="ios-scroll max-h-[65dvh] overflow-x-auto overflow-y-auto rounded-[22px] border border-[var(--line)] bg-[var(--surface)]">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-[var(--line)] bg-[var(--surface-muted)] text-[10px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
                <th className="px-4 py-3">Descrição</th>
                <th className="px-4 py-3">Categoria</th>
                <th className="px-4 py-3">Vencimento</th>
                <th className="px-4 py-3 text-right">Valor</th>
                <th className="px-4 py-3">Situação</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {list.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-[var(--ink-3)]">
                    Nenhum lançamento encontrado para os filtros atuais.
                  </td>
                </tr>
              ) : null}
              {list.map((f) => {
                const d = daysToIso(f.vencimento);
                return (
                  <tr
                    key={f.id}
                    onContextMenu={(e) =>
                      ctxMenu.open(
                        e,
                        [
                          ...(f.cancelado
                            ? []
                            : !f.pago
                              ? [
                                  {
                                    id: 'settle',
                                    label: 'Dar baixa / Liquidar título',
                                    onSelect: () => openSettleModal(f),
                                  },
                                  {
                                    id: 'cancel',
                                    label: 'Cancelar lançamento (com motivo)',
                                    danger: true,
                                    onSelect: () => openCancelModal(f),
                                  },
                                ]
                              : [
                                  {
                                    id: 'receipt',
                                    label: 'Imprimir recibo (2 vias)',
                                    onSelect: () =>
                                      setPrintDoc({
                                        title: `Recibo ${f.recibo || f.codigo}`,
                                        subtitle: 'Comprovante em 2 vias com valor por extenso',
                                        filename: `recibo-${f.recibo || f.codigo}`,
                                        html: buildReceiptHtml(db, f.id, user.nome),
                                      }),
                                  },
                                  {
                                    id: 'cancel-paid',
                                    label: 'Cancelar título pago (estorno/override)',
                                    danger: true,
                                    onSelect: () => openCancelModal(f),
                                  },
                                ]),
                          { id: 'new', label: 'Adicionar lançamento', onSelect: () => setNewModal(true) },
                          { id: 'refresh', label: 'Atualizar financeiro', onSelect: () => notify('Financeiro atualizado', 'info') },
                        ],
                        `${f.codigo} · ${f.descricao}`,
                      )
                    }
                    className={
                      f.cancelado
                        ? 'bg-[var(--surface-muted)]/40 opacity-60'
                        : f.pago
                          ? 'opacity-70'
                          : 'hover:bg-[var(--surface-muted)]'
                    }
                  >
                    <td className="px-4 py-3">
                      <div className={`font-semibold text-[var(--ink)] ${f.cancelado ? 'line-through' : ''}`}>
                        {f.descricao}
                      </div>
                      <div className="mono text-xs text-[var(--ink-3)]">
                        {f.codigo} · {formatInstallmentLabel(f)}
                        {f.recibo ? ` · ${f.recibo}` : ''}
                        {f.verificacaoRef ? ` · Ref: ${f.verificacaoRef}` : ''}
                      </div>
                      {f.cancelado && f.motivoCancel ? (
                        <div className="mt-0.5 break-words text-[11px] text-[var(--red-ink)]">
                          Motivo: {f.motivoCancel}
                          {f.estornoRef ? ` · Estorno: ${f.estornoRef}` : ''}
                          {f.cancelAdminOverride ? ' · Override ADM' : ''}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 text-[var(--ink-2)]">{f.categoria}</td>
                    <td className="num px-4 py-3">{formatDateBr(f.vencimento)}</td>
                    <td className={`num px-4 py-3 text-right font-bold ${f.cancelado ? 'line-through text-[var(--ink-3)]' : ''}`}>
                      {formatBrl(f.valorCents)}
                    </td>
                    <td className="px-4 py-3">
                      {f.cancelado ? (
                        <span className="rounded-full bg-[var(--red-soft)] px-2.5 py-0.5 text-[10.5px] font-semibold text-[var(--red-ink)]">
                          Cancelado (fora da receita)
                        </span>
                      ) : f.pago ? (
                        <span className="rounded-full bg-[var(--green-soft)] px-2.5 py-0.5 text-[10.5px] font-semibold text-[var(--green-ink)]">
                          ✓ Pagamento já executado · {formatDateBr(f.pagoEm)}
                        </span>
                      ) : d !== null && d < 0 ? (
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="rounded-full bg-[var(--red-soft)] px-2.5 py-0.5 text-[10.5px] font-semibold text-[var(--red-ink)]">
                            Vencido {-d}d
                          </span>
                          {f.vencimento.slice(0, 10) < kpiBounds.fromIso ? (
                            <span className="rounded-full bg-[var(--amber-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--amber-ink)]">
                              Mês anterior
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        <span className="rounded-full bg-[var(--surface-subtle)] px-2.5 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)]">
                          Em aberto
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {f.cancelado ? (
                        <span className="text-[11px] font-medium text-[var(--ink-3)]">Histórico</span>
                      ) : f.pago ? (
                        <div className="inline-flex flex-wrap items-center justify-end gap-1">
                          {f.comprovanteAnexoId ? (
                            <button
                              type="button"
                              aria-label={`Ver comprovante ${f.codigo}`}
                              onClick={() => {
                                void handleOpenAttachedReceipt(f);
                              }}
                              className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--accent-soft)]"
                            >
                              <Paperclip className="h-3 w-3 text-[var(--accent-text)]" /> Comprovante
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() =>
                              setPrintDoc({
                                title: `Recibo ${f.recibo || f.codigo}`,
                                subtitle: 'Comprovante em 2 vias com valor por extenso',
                                filename: `recibo-${f.recibo || f.codigo}`,
                                html: buildReceiptHtml(db, f.id, user.nome),
                              })
                            }
                            className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--surface-muted)]"
                          >
                            <FileText className="h-3 w-3" /> Recibo (2 vias)
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              confirmWithPassword({
                                title: `Estornar baixa ${f.codigo}`,
                                description: `Estornar liquidação de ${formatBrl(f.valorCents)} (${f.descricao}) reabrirá o título no fluxo financeiro.`,
                                actionLabel: `Estornar título ${f.codigo}`,
                                confirmLabel: 'Confirmar estorno',
                                requiredRoles: ['admin', 'gestor'],
                                onAuthorized: () => reverseFin(f.id),
                              })
                            }
                            title="Estornar"
                            className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] px-2.5 py-1 text-[11px] font-medium"
                          >
                            <RotateCcw className="h-3 w-3" /> Estornar
                          </button>
                          <button
                            type="button"
                            aria-label={`Cancelar lançamento pago ${f.codigo}`}
                            onClick={() => openCancelModal(f)}
                            title="Cancelar título pago (exige estorno ou override ADM)"
                            className="pressable grid h-7 w-7 place-items-center rounded-full text-[var(--ink-3)] hover:bg-[var(--red-soft)] hover:text-[var(--red)]"
                          >
                            <Ban className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1">
                          {f.tipo === 'receber' ? (
                            <button
                              type="button"
                              onClick={() => {
                                const cli = f.clienteId ? db.clientes.find((c) => c.id === f.clienteId) : undefined;
                                setPixCharge({
                                  title: `Cobrança Pix · ${f.refCodigo || f.codigo}`,
                                  subtitle: 'Valor carregado automaticamente do lançamento/serviço',
                                  amountCents: f.valorCents,
                                  txid: f.refCodigo || f.codigo,
                                  description: f.descricao,
                                  serviceLabel: `${f.descricao}${cli ? ` · ${cli.nome}` : ''}`,
                                  allowCustomAmount: !f.ref,
                                  onConfirmPaidPix: (_preset, e2eRef) =>
                                    f.ref
                                      ? autoSettleOrder(f.ref, 'PIX', e2eRef ?? '', f.id)
                                      : settleFin(f.id, todayIso(), 'PIX', e2eRef ?? ''),
                                });
                              }}
                              title="Gerar QR Code Pix para recebimento"
                              className="pressable liquid-glass inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-[var(--ink)]"
                            >
                              <QrCode className="h-3.5 w-3.5 text-[var(--green)]" /> Pix
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => openSettleModal(f)}
                            className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--ink)] px-3 py-1 text-xs font-semibold text-white"
                          >
                            <Check className="h-3.5 w-3.5 text-[var(--accent-ink)]" /> Baixar
                          </button>
                          <button
                            type="button"
                            aria-label={`Cancelar lançamento ${f.codigo}`}
                            onClick={() => openCancelModal(f)}
                            title="Cancelar"
                            className="pressable grid h-7 w-7 place-items-center rounded-full text-[var(--ink-3)] hover:bg-[var(--red-soft)] hover:text-[var(--red)]"
                          >
                            <Ban className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </div>
      )}

      <Modal
        open={quickPixModal}
        onClose={() => setQuickPixModal(false)}
        size="sm"
        title="Pix Vinculado a OS Aprovada"
        subtitle="Cobranças Pix exigem obrigatoriamente orçamento aprovado ou OS estabelecida"
        footer={
          <>
            <button
              type="button"
              onClick={() => setQuickPixModal(false)}
              className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium"
            >
              Cancelar
            </button>
            <span className="flex-1" />
            <button
              type="button"
              onClick={() => {
                const ord = db.pedidos.find(
                  (p) => p.id === quickPixOrderId && p.fase !== 'orcamento' && p.fase !== 'cancelado' && p.fase !== 'perdido',
                );
                if (!ord) {
                  notify('Selecione uma OS ou orçamento aprovado antes de gerar o QR Pix.', 'error');
                  return;
                }
                const cli = db.clientes.find((c) => c.id === ord.clienteId);
                const openTotal = db.financeiro
                  .filter((f) => f.ref === ord.id && f.tipo === 'receber' && !f.cancelado && !f.pago)
                  .reduce((s, f) => s + f.valorCents, 0);
                const amountCents = openTotal > 0 ? openTotal : (ord.totalCents ?? 0);
                if (amountCents <= 0) {
                  notify('Esta OS não possui valor aprovado em aberto para cobrança Pix.', 'error');
                  return;
                }
                setQuickPixModal(false);
                setPixCharge({
                  title: `QR Code Pix · ${ord.codigo}`,
                  subtitle: `${cli?.nome ?? 'Cliente'} · Valor travado na OS aprovada`,
                  amountCents,
                  txid: ord.codigo.replace(/[^A-Z0-9]/gi, '').slice(0, 20) || 'OS',
                  description: quickPixDesc.trim() || `Pagamento ${ord.codigo}`,
                  serviceLabel: `${ord.codigo} · ${cli?.nome ?? 'Cliente'}`,
                  allowCustomAmount: false,
                  requireApprovedOrder: true,
                });
              }}
              className="pressable rounded-full bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white"
            >
              Gerar QR Pix
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">OS ou Orçamento aprovado *</span>
            <select
              aria-label="OS do Pix Rápido"
              value={quickPixOrderId}
              onChange={(e) => setQuickPixOrderId(e.target.value)}
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-2"
            >
              <option value="">Selecione uma OS aprovada...</option>
              {db.pedidos
                .filter((p) => p.fase !== 'orcamento' && p.fase !== 'cancelado' && p.fase !== 'perdido')
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.codigo} · {db.clientes.find((c) => c.id === p.clienteId)?.nome ?? 'Cliente'}
                  </option>
                ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Referência / Descrição</span>
            <input
              value={quickPixDesc}
              onChange={(e) => setQuickPixDesc(e.target.value)}
              placeholder="Ex.: Sinal de serviço ou parcela avulsa"
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
            />
          </label>
        </div>
      </Modal>

      <Modal
        open={newModal}
        onClose={() => setNewModal(false)}
        size="sm"
        title="Novo lançamento financeiro"
        footer={
          <>
            <span className="flex-1" />
            <button
              type="button"
              onClick={() => {
                const cents = parseMoneyToCents(valorStr);
                if (!descricao.trim()) {
                  notify('Informe a descrição do lançamento.', 'error');
                  return;
                }
                if (cents <= 0) {
                  notify('Informe um valor maior que R$ 0,00.', 'error');
                  return;
                }
                if (tipo === 'receber' && !entryOrderId) {
                  notify('Recebimentos exigem vínculo obrigatório a um orçamento aprovado ou OS estabelecida.', 'error');
                  return;
                }
                if (tipo === 'receber' && !entryClientId) {
                  notify('Selecione um cliente obrigatório para registrar uma entrada financeira.', 'error');
                  return;
                }
                createFinEntry({
                  tipo,
                  categoria,
                  descricao: descricao.trim(),
                  valorCents: cents,
                  vencimento: venc,
                  pago: false,
                  ...(tipo === 'receber' && entryOrderId ? { ref: entryOrderId } : {}),
                  ...(tipo === 'receber' && entryClientId ? { clienteId: entryClientId } : {}),
                });
                setDescricao('');
                setValorStr('');
                setEntryClientId('');
                setEntryOrderId('');
                setNewModal(false);
              }}
              className="pressable rounded-full bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white"
            >
              Lançar
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block font-medium text-[var(--ink-2)]">Tipo</span>
              <select
                value={tipo}
                onChange={(e) => {
                  const nextTipo = e.target.value as 'pagar' | 'receber';
                  setTipo(nextTipo);
                  setCategoria(
                    nextTipo === 'receber'
                      ? 'Receita de vendas/serviços'
                      : (Object.keys(CAT_DESPESA)[0] ?? 'Despesas fixas'),
                  );
                }}
                className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-2"
              >
                <option value="pagar">Despesa (a pagar)</option>
                <option value="receber">Receita (a receber)</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block font-medium text-[var(--ink-2)]">Categoria</span>
              <select value={categoria} onChange={(e) => setCategoria(e.target.value)} className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-2">
                {(tipo === 'receber' ? ['Receita de vendas/serviços', 'Outras receitas'] : Object.keys(CAT_DESPESA)).map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
          </div>
          {tipo === 'receber' ? (
            <div className="space-y-2">
              <label className="block">
                <span className="mb-1 block font-medium text-[var(--ink-2)]">OS ou Orçamento aprovado *</span>
                <select
                  aria-label="OS ou Orçamento aprovado vinculado"
                  value={entryOrderId}
                  onChange={(e) => {
                    const nextOrdId = e.target.value;
                    setEntryOrderId(nextOrdId);
                    const ord = db.pedidos.find((p) => p.id === nextOrdId);
                    if (ord) {
                      setEntryClientId(ord.clienteId);
                      if (!descricao.trim()) setDescricao(`Pagamento · ${ord.codigo}`);
                    }
                  }}
                  required
                  className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-2"
                >
                  <option value="">Selecione uma OS ou orçamento aprovado...</option>
                  {db.pedidos
                    .filter((p) => p.fase !== 'orcamento' && p.fase !== 'cancelado' && p.fase !== 'perdido')
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.codigo} · {db.clientes.find((c) => c.id === p.clienteId)?.nome ?? 'Cliente'}
                      </option>
                    ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block font-medium text-[var(--ink-2)]">Cliente vinculado *</span>
                <select
                  aria-label="Cliente vinculado"
                  value={entryClientId}
                  onChange={(e) => setEntryClientId(e.target.value)}
                  required
                  className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-2"
                >
                  <option value="">Selecione um cliente obrigatório...</option>
                  {db.clientes
                    .filter((c) => !c.inativo)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.codigo} · {c.nome}
                      </option>
                    ))}
                </select>
              </label>
            </div>
          ) : null}
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Descrição *</span>
            <input value={descricao} onChange={(e) => setDescricao(e.target.value)} className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3" />
          </label>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block font-medium text-[var(--ink-2)]">Valor (R$) *</span>
              <input value={valorStr} onChange={(e) => setValorStr(e.target.value)} placeholder="0,00" className="num h-9 w-full rounded-xl border border-[var(--line-strong)] px-3" />
            </label>
            <label className="block">
              <span className="mb-1 block font-medium text-[var(--ink-2)]">Vencimento</span>
              <input type="date" value={venc} onChange={(e) => setVenc(e.target.value)} className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3" />
            </label>
          </div>
        </div>
      </Modal>
      <Modal
        open={Boolean(settleTarget)}
        onClose={closeSettleModal}
        size="sm"
        title={settleTarget ? `Registrar baixa · ${settleTarget.codigo}` : 'Registrar baixa'}
        subtitle={settleTarget ? `${settleTarget.descricao} · ${formatBrl(settleTarget.valorCents)}` : ''}
        footer={
          <>
            <button
              type="button"
              onClick={closeSettleModal}
              className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium"
            >
              Cancelar
            </button>
            <span className="flex-1" />
            <button
              type="button"
              disabled={settleBusy}
              onClick={() => {
                void handleConfirmSettle();
              }}
              className="pressable rounded-full bg-[var(--ink)] px-5 py-2 text-xs font-semibold text-white disabled:opacity-50"
            >
              {settleBusy ? 'Confirmando…' : 'Confirmar pagamento'}
            </button>
          </>
        }
      >
        {settleTarget ? (
          <div className="space-y-3 text-xs">
            <label className="block">
              <span className="mb-1 block font-medium text-[var(--ink-2)]">Forma de pagamento</span>
              <select
                aria-label="Forma de pagamento da baixa"
                value={settleForma}
                onChange={(e) => setSettleForma(e.target.value)}
                className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-2"
              >
                {FORMAS.map((fm) => (
                  <option key={fm} value={fm}>
                    {fm}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block font-medium text-[var(--ink-2)]">Data da liquidação</span>
              <input
                type="date"
                aria-label="Data da liquidação"
                value={settleDate}
                onChange={(e) => setSettleDate(e.target.value)}
                className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
              />
            </label>
            <label className="block">
              <span className="mb-1 block font-medium text-[var(--ink-2)]">
                Comprovante real (E2E Pix / NSU Cartão / Recibo)
                {settleTarget.tipo === 'receber' &&
                !settleReceiptFile &&
                (settleForma.toLowerCase().includes('pix') || settleForma.toLowerCase().includes('cart'))
                  ? ' *'
                  : ''}
              </span>
              <input
                aria-label="Comprovante da liquidação"
                value={settleProof}
                onChange={(e) => setSettleProof(e.target.value)}
                placeholder="Ex: E2E123456 ou NSU 889911 (opcional se anexar arquivo)"
                className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
              />
            </label>

            <div className="space-y-2 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)]/60 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-[var(--ink)]">
                    Comprovante Pix/Cartão (Imagem ou PDF)
                  </div>
                  <div className="text-[11px] text-[var(--ink-3)]">
                    Anexe foto, print ou PDF do recibo para validar e arquivar a baixa.
                  </div>
                </div>
                <input
                  ref={receiptInputRef}
                  type="file"
                  data-testid="settle-receipt-input"
                  aria-label="Upload de comprovante Pix ou Cartão"
                  accept={RECEIPT_ACCEPT_ATTR}
                  onChange={(e) => {
                    void handlePickReceiptFile(e.target.files);
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={settleBusy}
                  onClick={() => receiptInputRef.current?.click()}
                  className="pressable inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-[11px] font-semibold text-[var(--ink)] disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                  {settleReceiptFile ? 'Trocar arquivo' : 'Anexar imagem/PDF'}
                </button>
              </div>

              {settleReceiptFile ? (
                <div
                  data-testid="settle-receipt-preview"
                  className="flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-2"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {settleReceiptFile.dataUrl.startsWith('data:image/') ? (
                      <img
                        src={settleReceiptFile.dataUrl}
                        alt={settleReceiptFile.meta.nome}
                        className="h-10 w-10 shrink-0 rounded-lg border border-[var(--line)] object-cover"
                      />
                    ) : (
                      <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-text)]">
                        <FileText className="h-4 w-4" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-[var(--ink)]">
                        {settleReceiptFile.meta.nome}
                      </div>
                      <div className="text-[10.5px] text-[var(--ink-3)]">
                        {settleReceiptFile.meta.ext.toUpperCase()} · {formatReceiptBytes(settleReceiptFile.meta.tamanho)}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Remover comprovante anexado"
                    onClick={() => setSettleReceiptFile(null)}
                    className="pressable grid h-7 w-7 shrink-0 place-items-center rounded-full text-[var(--ink-3)] hover:bg-[var(--red-soft)] hover:text-[var(--red-ink)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : null}
            </div>

            <div
              data-testid="gateway-status-note"
              className="rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] px-3 py-2 text-[11px] leading-relaxed text-[var(--ink-2)]"
            >
              {gatewayConfigured ? (
                <span>
                  <strong className="text-[var(--green-ink)]">Webhook configurado:</strong>{' '}
                  conciliação automática via provedor ativo em{' '}
                  <code className="mono">VITE_PAYMENT_WEBHOOK_URL</code>.
                </span>
              ) : (
                <span>
                  <strong className="text-[var(--ink)]">Baixa manual / comprovante:</strong>{' '}
                  o BR Code Pix estático do Sicoob não envia confirmação automática ao navegador.{' '}
                  {UNCONFIGURED_GATEWAY_MESSAGE}
                </span>
              )}
            </div>
          </div>
        ) : null}
      </Modal>
      <Modal
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        size="sm"
        title={cancelTarget ? `Cancelamento controlado · ${cancelTarget.codigo}` : 'Cancelar lançamento'}
        subtitle={cancelTarget ? `${cancelTarget.descricao} · ${formatBrl(cancelTarget.valorCents)}` : ''}
        footer={
          <>
            <button
              type="button"
              onClick={() => setCancelTarget(null)}
              className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium"
            >
              Fechar
            </button>
            <span className="flex-1" />
            <button
              type="button"
              onClick={() => {
                if (!cancelTarget) return;
                const detail = cancelDetail.trim();
                if (detail.length < 3) {
                  setCancelError('Descreva o motivo detalhado do cancelamento (mínimo 3 caracteres).');
                  return;
                }
                const estornoRef = cancelEstornoRef.trim();
                const overrideJust = cancelOverrideJust.trim();
                if (cancelTarget.pago) {
                  if (cancelUseOverride) {
                    if (overrideJust.length < 5) {
                      setCancelError('Informe a justificativa explícita para override administrativo (mínimo 5 caracteres).');
                      return;
                    }
                  } else if (estornoRef.length < 3) {
                    setCancelError('Título já pago exige referência de estorno vinculada ou override administrativo.');
                    return;
                  }
                }
                setCancelError('');
                const target = cancelTarget;
                const opts: CancelFinancialEntryOptions = {
                  motivoTipo: cancelReasonType,
                  ...(target.pago && !cancelUseOverride && estornoRef ? { estornoRef } : {}),
                  ...(target.pago && cancelUseOverride
                    ? { adminOverride: true, adminOverrideJustificativa: overrideJust }
                    : {}),
                };
                confirmWithPassword({
                  title: `Autorizar cancelamento ${target.codigo}`,
                  description: `Cancelar ${target.descricao} (${formatBrl(target.valorCents)}) manterá o registro visível na auditoria e fora das receitas.`,
                  actionLabel: `Cancelar título ${target.codigo}`,
                  confirmLabel: 'Confirmar cancelamento',
                  requiredRoles: target.pago && cancelUseOverride ? ['admin'] : ['admin', 'gestor'],
                  onAuthorized: () => {
                    const ok = cancelFin(target.id, detail, opts);
                    if (ok) setCancelTarget(null);
                  },
                });
              }}
              className="pressable rounded-full bg-[var(--red)] px-5 py-2 text-xs font-semibold text-white"
            >
              Avançar para autorização
            </button>
          </>
        }
      >
        {cancelTarget ? (
          <div className="space-y-3 text-xs">
            <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] px-3 py-2 text-[var(--ink-2)]">
              O título permanecerá preservado no histórico e na auditoria, sendo apenas excluído dos agregados financeiros.
            </div>
            {cancelError ? (
              <div role="alert" className="rounded-xl border border-[var(--red)]/35 bg-[var(--red-soft)] px-3 py-2 font-medium text-[var(--red-ink)]">
                {cancelError}
              </div>
            ) : null}
            <label className="block">
              <span className="mb-1 block font-medium text-[var(--ink-2)]">Motivo estruturado *</span>
              <select
                aria-label="Tipo de motivo do cancelamento"
                value={cancelReasonType}
                onChange={(e) => setCancelReasonType(e.target.value as FinancialCancelReason)}
                className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2"
              >
                {FINANCIAL_CANCEL_REASONS.map((reason) => (
                  <option key={reason.id} value={reason.id}>
                    {reason.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block font-medium text-[var(--ink-2)]">Detalhamento obrigatório *</span>
              <textarea
                aria-label="Detalhes do cancelamento"
                value={cancelDetail}
                onChange={(e) => setCancelDetail(e.target.value)}
                rows={3}
                placeholder="Explique o motivo e a referência do cliente/documento..."
                className="w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 py-2 outline-none focus:border-[var(--accent)]"
              />
            </label>
            {cancelTarget.pago ? (
              <div className="space-y-2.5 rounded-2xl border border-[var(--red)]/35 bg-[var(--red-soft)]/50 p-3">
                <div className="flex items-start gap-2 text-[var(--red-ink)]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="font-semibold">
                    Título já pago: informe um estorno vinculado ou marque override administrativo justificado.
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    aria-pressed={!cancelUseOverride}
                    onClick={() => setCancelUseOverride(false)}
                    className={`pressable rounded-full border px-3 py-1 text-[11px] font-semibold ${
                      !cancelUseOverride
                        ? 'border-[var(--accent)] bg-[var(--surface)] text-[var(--ink)]'
                        : 'border-[var(--line)] bg-transparent text-[var(--ink-2)]'
                    }`}
                  >
                    Estorno vinculado
                  </button>
                  <button
                    type="button"
                    aria-pressed={cancelUseOverride}
                    onClick={() => setCancelUseOverride(true)}
                    className={`pressable rounded-full border px-3 py-1 text-[11px] font-semibold ${
                      cancelUseOverride
                        ? 'border-[var(--red)] bg-[var(--surface)] text-[var(--red-ink)]'
                        : 'border-[var(--line)] bg-transparent text-[var(--ink-2)]'
                    }`}
                  >
                    Override administrativo
                  </button>
                </div>
                {cancelUseOverride ? (
                  <label className="block">
                    <span className="mb-1 block font-medium text-[var(--ink)]">Justificativa de override ADM *</span>
                    <textarea
                      aria-label="Justificativa do override administrativo"
                      value={cancelOverrideJust}
                      onChange={(e) => setCancelOverrideJust(e.target.value)}
                      rows={2}
                      placeholder="Ex.: Devolução realizada em conta sob protocolo #1234..."
                      className="w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 py-2"
                    />
                  </label>
                ) : (
                  <label className="block">
                    <span className="mb-1 block font-medium text-[var(--ink)]">Referência do estorno *</span>
                    <input
                      aria-label="Referência do estorno vinculado"
                      value={cancelEstornoRef}
                      onChange={(e) => setCancelEstornoRef(e.target.value)}
                      placeholder="Ex.: EST-2026-0042 ou REC-00012"
                      className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3"
                    />
                  </label>
                )}
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>
      <Modal
        open={Boolean(receiptPreview)}
        onClose={() => setReceiptPreview(null)}
        size="wide"
        title={receiptPreview?.name ?? 'Comprovante'}
        subtitle="Visualização segura do comprovante anexado na baixa financeira"
      >
        {receiptPreview ? (
          <DocumentPreviewFrame
            name={receiptPreview.name}
            ext={receiptPreview.ext}
            dataUrl={receiptPreview.dataUrl}
          />
        ) : null}
      </Modal>
      <PrintPreviewModal doc={printDoc} onClose={() => setPrintDoc(null)} />
      <PixQrModal charge={pixCharge} onClose={() => setPixCharge(null)} />
      {securityModal}
    </div>
  );
};
