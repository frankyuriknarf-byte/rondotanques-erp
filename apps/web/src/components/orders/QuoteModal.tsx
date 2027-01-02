import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRightLeft, BookmarkPlus, Calculator, Check, ChevronDown, Paperclip, Plus, Printer, Search, Sparkles, Trash2, X, Zap } from 'lucide-react';
import { appendAudit } from '../../domain/audit.js';
import { buildVehicleKit, calcItem, calcOrderTotals, outOfStandardReasons } from '../../domain/calc.js';
import { CATEGORIAS, CONDICOES, FORMAS, UN_CURTA } from '../../domain/constants.js';
import { addDaysIso, todayIso, uid } from '../../domain/dates.js';
import { buildProposalHtml } from '../../domain/documents.js';
import { formatBrl, formatNum, parseDecimal, parseMoneyToCents } from '../../domain/money.js';
import { calculateMaterialSubtotalCents, calculateOrderPricingSummary } from '../../domain/pricing.js';
import { previewOrderMaterialRequirements } from '../../domain/stockService.js';
import { computeCoilUnitCostCents } from '../../domain/stockService.js';
import type {
  DeliveryType,
  OrderAttachment,
  OrderItem,
  PaymentConditionKey,
  Priority,
  Product,
  ServiceMaterialSpec,
} from '../../domain/types.js';
import {
  DOCUMENT_ACCEPT_ATTR,
  deleteAttachmentPayload,
  prepareOrderAttachment,
  saveAttachmentPayload,
} from '../../store/attachmentsStore.js';
import { useErp } from '../../store/erpStore.js';
import { COLOR_PRESETS } from '../inventory/StockColorModals.js';
import { PrintPreviewModal, type PrintDocumentPayload } from '../print/PrintPreviewModal.js';
import { TactileCalculatorModal } from '../common/TactileCalculatorModal.js';
import { Modal } from '../ui/Overlays.js';
import { useApprovalAuthorizer } from './ApprovalAuthorizerModal.js';
import { QuoteSummarySidebar } from './QuoteSummarySidebar.js';

type ProductUnit = Product['unidade'];
const DEFAULT_COND = (Object.keys(CONDICOES)[0] ?? 'avista') as PaymentConditionKey;

interface QuoteModalProps {
  open: boolean;
  orderId?: string | null;
  onClose: () => void;
  onApproved?: (orderId: string) => void;
}

function itemFromProduct(p: Product, vehicle?: { id: string; placa: string; tipo: string }): OrderItem {
  return {
    id: uid(),
    produtoId: p.id,
    desc: p.nome,
    unid: p.unidade,
    qtd: 1,
    larg: p.larguraPadrao || 1,
    alt: p.alturaPadrao || 1,
    comp: p.unidade === 'ml' ? 5 : 1,
    precoUnitCents: p.precoCents,
    base: p.unidade === 'ml' ? 5 : 1,
    totalCents: p.unidade === 'ml' ? p.precoCents * 5 : p.precoCents,
    consumo: p.consumo,
    area: 0,
    custoCents: 0,
    ...(vehicle
      ? {
          veiculoId: vehicle.id,
          veiculoPlaca: vehicle.placa,
          conjuntoParte: vehicle.tipo,
        }
      : {}),
  };
}

function createImmediateCustomItem(vehicle?: { id: string; placa: string; tipo: string }): OrderItem {
  return {
    id: uid(),
    produtoId: '',
    custom: true,
    tipoServico: 'ad_hoc',
    desc: 'Serviço personalizado avulso',
    unid: 'un',
    qtd: 1,
    larg: 1,
    alt: 1,
    comp: 1,
    precoUnitCents: 15_000,
    base: 1,
    totalCents: 15_000,
    consumo: 0,
    area: 0,
    custoCents: 0,
    ...(vehicle
      ? {
          veiculoId: vehicle.id,
          veiculoPlaca: vehicle.placa,
          conjuntoParte: vehicle.tipo,
        }
      : {}),
  };
}

export const QuoteModal: React.FC<QuoteModalProps> = ({ open, orderId, onClose, onApproved }) => {
  const { db, user, mutate, saveOrder, saveProduct, saveMaterial, registerCoilLot, approve, notify } = useErp();
  const { requestAuthorization, authorizerModal } = useApprovalAuthorizer();
  const activeMaterials = useMemo(() => db.materiais.filter((m) => !m.inativo), [db.materiais]);
  const [quickColorItemId, setQuickColorItemId] = useState<string | null>(null);
  const [quickCalcOpen, setQuickCalcOpen] = useState(false);
  const [qcName, setQcName] = useState('Laranja Refletivo');
  const [qcHex, setQcHex] = useState('#F97316');
  const [qcCoilLen, setQcCoilLen] = useState('45');
  const [qcCoilPrice, setQcCoilPrice] = useState('1800,00');

  const [activeOrderId, setActiveOrderId] = useState<string | null>(orderId ?? null);
  const existing = useMemo(
    () => (activeOrderId ? db.pedidos.find((p) => p.id === activeOrderId) ?? null : null),
    [db.pedidos, activeOrderId],
  );

  const catalogProducts = useMemo(
    () => db.produtos.filter((p) => !p.inativo && p.codigo !== 'SRV-AVU'),
    [db.produtos],
  );

  const [clienteId, setClienteId] = useState(db.clientes[0]?.id ?? '');
  const [quoteSearch, setQuoteSearch] = useState('');
  const [showInternalCosts, setShowInternalCosts] = useState(false);
  const [veiculoIds, setVeiculoIds] = useState<string[]>([]);
  const canViewInternalCosts = user.perfil !== 'operador';

  const indexedMatches = useMemo(() => {
    const q = quoteSearch.trim().toLowerCase();
    if (!q) return { clients: [] as typeof db.clientes, services: [] as Product[] };
    const clients = db.clientes
      .filter(
        (c) =>
          !c.inativo &&
          `${c.nome} ${c.codigo} ${c.doc} ${c.fone} ${c.cidade}`.toLowerCase().includes(q),
      )
      .slice(0, 5);
    const services = catalogProducts
      .filter((p) => `${p.nome} ${p.codigo} ${p.categoria}`.toLowerCase().includes(q))
      .slice(0, 5);
    return { clients, services };
  }, [catalogProducts, db.clientes, quoteSearch]);
  const [itens, setItens] = useState<OrderItem[]>([]);
  const [priceInputs, setPriceInputs] = useState<Record<string, string>>({});
  const [desconto, setDesconto] = useState(0);
  const [freteReais, setFreteReais] = useState('0');
  const [condicao, setCondicao] = useState<PaymentConditionKey>(DEFAULT_COND);
  const [formaPagamento, setFormaPagamento] = useState<string>(FORMAS[0]);
  const [prazoDias, setPrazoDias] = useState(5);
  const [expectativaEntrega, setExpectativaEntrega] = useState('');
  const [entregaTipo, setEntregaTipo] = useState<DeliveryType>('instalacao');
  const [prioridade, setPrioridade] = useState<Priority>('normal');
  const [obs, setObs] = useState('');
  const [descontarEstoque, setDescontarEstoque] = useState(false);
  const [docSectionOpen, setDocSectionOpen] = useState(false);
  const [queuedFiles, setQueuedFiles] = useState<File[]>([]);
  const [attachingDocs, setAttachingDocs] = useState(false);
  const [docAttachError, setDocAttachError] = useState('');
  const [printDoc, setPrintDoc] = useState<PrintDocumentPayload | null>(null);
  const savedOrderIdRef = useRef<string | null>(orderId ?? null);
  const initKeyRef = useRef<string>('');
  const latestDbRef = useRef(db);
  latestDbRef.current = db;

  useEffect(() => {
    if (!open) {
      initKeyRef.current = '';
      savedOrderIdRef.current = null;
      setActiveOrderId(null);
      return;
    }
    const nextKey = `open:${orderId ?? 'new'}`;
    if (initKeyRef.current === nextKey) return;
    initKeyRef.current = nextKey;

    const snap = latestDbRef.current;
    const found = orderId ? snap.pedidos.find((p) => p.id === orderId) ?? null : null;
    savedOrderIdRef.current = found?.id ?? null;
    setActiveOrderId(found?.id ?? null);

    if (found) {
      setClienteId(found.clienteId);
      setVeiculoIds(found.veiculoIds);
      const nextItems = found.itens.map((it) => ({ ...it }));
      setItens(nextItems);
      setPriceInputs(
        Object.fromEntries(nextItems.map((it) => [it.id, formatNum(it.precoUnitCents / 100, 2)])),
      );
      setDesconto(found.desconto);
      setFreteReais(formatNum(found.freteCents / 100, 2));
      setCondicao(found.condicao);
      setFormaPagamento(found.formaPagamento || FORMAS[0] || 'PIX');
      setPrazoDias(found.prazoDias);
      setExpectativaEntrega(found.expectativaEntrega ?? '');
      setEntregaTipo(found.entregaTipo);
      setPrioridade(found.prioridade);
      setObs(found.obs);
      setDescontarEstoque(false);
      setDocSectionOpen(false);
      setQueuedFiles([]);
      setDocAttachError('');
      return;
    }

    const defClient = snap.clientes[0]?.id ?? '';
    const firstVeh = snap.veiculos.filter((v) => v.clienteId === defClient && !v.inativo).slice(0, 1);
    const defProd = snap.produtos.filter((p) => !p.inativo && p.codigo !== 'SRV-AVU')[0];
    const initItem = defProd ? itemFromProduct(defProd, firstVeh[0]) : createImmediateCustomItem(firstVeh[0]);
    const calculated = calcItem(initItem, snap);
    setClienteId(defClient);
    setVeiculoIds(firstVeh.map((v) => v.id));
    setItens([calculated]);
    setPriceInputs({ [calculated.id]: formatNum(calculated.precoUnitCents / 100, 2) });
    setDesconto(0);
    setFreteReais('0');
    setCondicao(DEFAULT_COND);
    setFormaPagamento(FORMAS[0]);
    setPrazoDias(5);
    setExpectativaEntrega('');
    setEntregaTipo('instalacao');
    setPrioridade('normal');
    setObs('');
    setDescontarEstoque(false);
    setDocSectionOpen(false);
    setQueuedFiles([]);
    setDocAttachError('');
  }, [orderId, open]);

  const clientVehicles = useMemo(
    () => db.veiculos.filter((v) => v.clienteId === clienteId && !v.inativo),
    [db.veiculos, clienteId],
  );

  const selectedVehicles = useMemo(
    () => clientVehicles.filter((v) => veiculoIds.includes(v.id)),
    [clientVehicles, veiculoIds],
  );

  const draftOrder = useMemo(
    () => ({
      id: existing?.id ?? 'draft',
      codigo: existing?.codigo ?? 'ORC-NOVO',
      clienteId,
      veiculoIds,
      itens,
      desconto,
      freteCents: parseMoneyToCents(freteReais),
      condicao,
      formaPagamento,
      prazoDias,
      expectativaEntrega: expectativaEntrega || null,
      validade: existing?.validade || addDaysIso(todayIso(), db.config.validadeOrc),
      entregaTipo,
      prioridade,
      obs,
      fase: existing?.fase ?? ('orcamento' as const),
      prodEtapa: existing?.prodEtapa ?? 0,
      enviado: existing?.enviado ?? false,
      criado: existing?.criado ?? Date.now(),
      vendedor: user.nome,
      retrabalhos: 0,
      historico: [],
      consumos: [],
      inspecoes: [],
    }),
    [clienteId, condicao, db.config.validadeOrc, desconto, entregaTipo, existing, expectativaEntrega, formaPagamento, freteReais, itens, obs, prazoDias, prioridade, user.nome, veiculoIds],
  );

  const totals = useMemo(() => calcOrderTotals(draftOrder, db), [db, draftOrder]);
  const warnings = useMemo(
    () => outOfStandardReasons(draftOrder, db).filter((w) => !/margem/i.test(w)),
    [db, draftOrder],
  );
  const materialPreview = useMemo(() => previewOrderMaterialRequirements(draftOrder, db), [db, draftOrder]);

  const updateItem = (idx: number, patch: Partial<OrderItem>) => {
    setItens((prev) =>
      prev.map((it, i) => (i === idx ? calcItem({ ...it, ...patch }, db) : it)),
    );
  };

  const assignItemVehicle = (idx: number, targetVehId: string, overridePart?: string) => {
    const veh = clientVehicles.find((v) => v.id === targetVehId) ?? db.veiculos.find((v) => v.id === targetVehId);
    setItens((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        const rest: OrderItem = { ...it };
        delete rest.veiculoId;
        delete rest.veiculoPlaca;
        delete rest.conjuntoParte;
        if (!veh) {
          return overridePart ? { ...rest, conjuntoParte: overridePart } : rest;
        }
        return {
          ...rest,
          veiculoId: veh.id,
          veiculoPlaca: veh.placa,
          conjuntoParte: overridePart ?? veh.tipo,
        };
      }),
    );
    if (veh && !veiculoIds.includes(veh.id)) {
      setVeiculoIds((prev) => [...prev, veh.id]);
    }
  };

  const applyVehicleKit = () => {
    const picked = clientVehicles.filter((v) => veiculoIds.includes(v.id));
    if (picked.length === 0) {
      notify('Selecione ao menos 1 veículo do cliente para gerar o kit veicular.', 'error');
      return;
    }
    const kitItems = picked.flatMap((v) => buildVehicleKit(v, db));
    setItens(kitItems);
    setPriceInputs(
      Object.fromEntries(kitItems.map((it) => [it.id, formatNum(it.precoUnitCents / 100, 2)])),
    );
    notify(`Kit padrão aplicado para ${picked.length} veículo(s) (${kitItems.length} itens)`);
  };

  const addCatalogItem = () => {
    const prod = catalogProducts[0];
    if (!prod) {
      addImmediateCustomItem();
      return;
    }
    const created = calcItem(itemFromProduct(prod, selectedVehicles[0]), db);
    setItens((prev) => [...prev, created]);
    setPriceInputs((prev) => ({ ...prev, [created.id]: formatNum(created.precoUnitCents / 100, 2) }));
  };

  const addImmediateCustomItem = () => {
    const created = calcItem(createImmediateCustomItem(selectedVehicles[0]), db);
    setItens((prev) => [...prev, created]);
    setPriceInputs((prev) => ({ ...prev, [created.id]: formatNum(created.precoUnitCents / 100, 2) }));
  };

  const promoteCustomToCatalog = (it: OrderItem) => {
    if (!it.desc.trim()) return;
    const savedProd = saveProduct({
      sku: `SRV-${String(db.produtos.length + 1).padStart(3, '0')}`,
      nome: it.desc.trim(),
      categoria: CATEGORIAS[0],
      unidade: it.unid,
      materialId: '',
      consumo: 0,
      precoCents: it.precoUnitCents,
      custoMOCents: 0,
      perda: db.config.perda,
      larguraPadrao: it.unid === 'm2' ? it.larg : 0,
      alturaPadrao: it.unid === 'm2' ? it.alt : 0,
    });
    setItens((prev) =>
      prev.map((row) => (row.id === it.id ? calcItem({ ...row, produtoId: savedProd.id, custom: false }, db) : row)),
    );
    notify(`"${savedProd.nome}" adicionado aos serviços pré-estabelecidos.`);
  };

  const attachFilesToOrder = async (targetOrderId: string, files: readonly File[]) => {
    if (files.length === 0) return;
    setAttachingDocs(true);
    setDocAttachError('');
    try {
      const prepared: OrderAttachment[] = [];
      const errors: string[] = [];
      for (const file of files) {
        const res = await prepareOrderAttachment(file, user.nome);
        if (!res.ok) {
          errors.push(res.error);
          continue;
        }
        const saved = await saveAttachmentPayload(res.meta.id, res.dataUrl);
        if (!saved) {
          errors.push(`Espaço local insuficiente para gravar "${file.name}".`);
          continue;
        }
        prepared.push(res.meta);
      }
      if (prepared.length > 0) {
        const ok = mutate((draft) => {
          const target = draft.pedidos.find((p) => p.id === targetOrderId);
          if (!target) return false;
          target.arquivos = [...(target.arquivos ?? []), ...prepared];
          target.historico.push({
            ts: Date.now(),
            fase: target.fase,
            acao: `${prepared.length} documento(s) anexado(s)`,
            user: user.nome,
            tipo: '',
          });
          appendAudit(
            draft,
            'ANEXAR_DOC',
            'pedido',
            target.codigo,
            prepared.map((a) => a.nome).join(', '),
            user.nome,
            Date.now(),
            { refId: target.id, arquivos: prepared.length },
          );
          return true;
        });
        if (!ok) {
          for (const meta of prepared) void deleteAttachmentPayload(meta.id);
          errors.push('Pedido não encontrado para vincular os anexos.');
        } else {
          notify(`${prepared.length} documento(s) anexado(s) ao orçamento`);
        }
      }
      if (errors.length > 0) {
        setDocAttachError(errors.join(' '));
        notify(errors[0] ?? 'Erro ao anexar documento.', 'error');
      }
    } finally {
      setAttachingDocs(false);
    }
  };

  const handleQuoteFileSelect = (fileList: FileList | null) => {
    const picked = Array.from(fileList ?? []);
    if (picked.length === 0) return;
    setDocAttachError('');
    const targetId = savedOrderIdRef.current ?? activeOrderId ?? existing?.id ?? null;
    if (targetId) {
      void attachFilesToOrder(targetId, picked);
      return;
    }
    setQueuedFiles((prev) => [...prev, ...picked]);
  };

  const handleSave = (andApprove: boolean) => {
    if (!clienteId || itens.length === 0) {
      notify('Selecione um cliente e ao menos um item de serviço.', 'error');
      return;
    }
    const missingCustomColor = itens.find(
      (it) => it.custom && (!it.composicaoAvulsa || it.composicaoAvulsa.length === 0 || !it.composicaoAvulsa[0]?.materialId || it.composicaoAvulsa[0].qtdPorUnidade <= 0),
    );
    if (missingCustomColor) {
      notify(
        `Serviço avulso "${missingCustomColor.desc || 'Personalizado'}" exige cor e metragem informadas no estoque antes de prosseguir.`,
        'error',
      );
      return;
    }

    if (andApprove) {
      requestAuthorization({
        order: draftOrder,
        initialDescontarEstoque: descontarEstoque,
        onConfirm: (authPayload) => {
          const order = saveOrder({
            id: savedOrderIdRef.current ?? activeOrderId ?? existing?.id ?? null,
            clienteId,
            veiculoIds,
            itens,
            desconto,
            freteCents: parseMoneyToCents(freteReais),
            condicao: authPayload.condicao,
            modalidade: authPayload.modalidade,
            parcelasTotal: authPayload.parcelasTotal,
            formaPagamento: authPayload.formaPagamento,
            prazoDias,
            expectativaEntrega: expectativaEntrega || null,
            validade: existing?.validade || addDaysIso(todayIso(), db.config.validadeOrc),
            entregaTipo,
            prioridade,
            obs,
          });
          savedOrderIdRef.current = order.id;
          setActiveOrderId(order.id);
          if (queuedFiles.length > 0) {
            const pending = [...queuedFiles];
            setQueuedFiles([]);
            void attachFilesToOrder(order.id, pending);
          }
          const ok = approve(order.id, authPayload);
          if (ok) {
            onApproved?.(order.id);
            onClose();
          }
          return ok;
        },
      });
      return;
    }

    const order = saveOrder({
      id: activeOrderId ?? existing?.id ?? null,
      clienteId,
      veiculoIds,
      itens,
      desconto,
      freteCents: parseMoneyToCents(freteReais),
      condicao,
      formaPagamento,
      prazoDias,
      expectativaEntrega: expectativaEntrega || null,
      validade: existing?.validade || addDaysIso(todayIso(), db.config.validadeOrc),
      entregaTipo,
      prioridade,
      obs,
    });
    savedOrderIdRef.current = order.id;
    setActiveOrderId(order.id);
    if (queuedFiles.length > 0) {
      const pending = [...queuedFiles];
      setQueuedFiles([]);
      void attachFilesToOrder(order.id, pending);
    }
    onClose();
  };

  const handleSaveAndPrintProposal = () => {
    if (!clienteId || itens.length === 0) {
      notify('Selecione cliente e itens antes de emitir a proposta.', 'error');
      return;
    }
    const order = saveOrder({
      id: activeOrderId ?? existing?.id ?? null,
      clienteId,
      veiculoIds,
      itens,
      desconto,
      freteCents: parseMoneyToCents(freteReais),
      condicao,
      formaPagamento,
      prazoDias,
      expectativaEntrega: expectativaEntrega || null,
      validade: existing?.validade || addDaysIso(todayIso(), db.config.validadeOrc),
      entregaTipo,
      prioridade,
      obs,
    });
    savedOrderIdRef.current = order.id;
    setActiveOrderId(order.id);
    if (queuedFiles.length > 0) {
      const pending = [...queuedFiles];
      setQueuedFiles([]);
      void attachFilesToOrder(order.id, pending);
    }
    const fakeDb = {
      ...db,
      pedidos: db.pedidos.some((p) => p.id === order.id)
        ? db.pedidos.map((p) => (p.id === order.id ? order : p))
        : [...db.pedidos, order],
    };
    setPrintDoc({
      title: `Proposta Comercial · ${order.codigo}`,
      subtitle: 'Visualização A4 pronta para envio ao cliente',
      filename: `proposta-${order.codigo.toLowerCase()}`,
      html: buildProposalHtml(fakeDb, order.id, user.nome),
    });
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        size="wide"
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span>{existing ? `Editar orçamento ${existing.codigo}` : 'Novo orçamento'}</span>
            <span className="mono rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]">
              {existing ? existing.codigo : 'gerado ao salvar'}
            </span>
            <button
              type="button"
              data-testid="quote-quick-calc-btn"
              onClick={() => setQuickCalcOpen(true)}
              aria-label="Abrir calculadora no orçamento"
              className="pressable inline-flex h-7 items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 text-[11px] font-semibold text-[var(--ink-2)] hover:border-[var(--accent)]/50 hover:text-[var(--ink)]"
            >
              <Calculator className="h-3.5 w-3.5 text-[var(--accent-text)]" />
              Calculadora
            </button>
          </span>
        }
        subtitle="Medidas em m², metro linear ou unidade · personalização total por veículo e serviço avulso imediato"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-[var(--ink-3)]">
              <span className="num font-medium text-[var(--ink-2)]">{itens.length} item(ns)</span> · Pix e cartão liberados somente após aprovação
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSaveAndPrintProposal}
                className="pressable liquid-glass inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold text-[var(--ink)]"
              >
                <Printer className="h-3.5 w-3.5" />
                Imprimir proposta
              </button>
              <button
                type="button"
                onClick={onClose}
                className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium text-[var(--ink-2)]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => handleSave(false)}
                className="pressable rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-4 py-2 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
              >
                Salvar orçamento
              </button>
              <button
                type="button"
                onClick={() => handleSave(true)}
                className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--ink)] px-5 py-2 text-xs font-semibold text-white"
              >
                <Check className="h-3.5 w-3.5 text-[var(--accent-ink)]" />
                Salvar e aprovar
              </button>
            </div>
          </div>
        }
      >
        <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_305px]">
          {/* Coluna principal sem overflow horizontal */}
          <div className="min-w-0 space-y-4">
            {/* Cliente & Veículos */}
            <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
            {/* Busca indexada arredondada de clientes e serviços do catálogo */}
            <div className="relative">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-3)]" />
                <input
                  aria-label="Busca indexada de clientes e serviços"
                  value={quoteSearch}
                  onChange={(e) => setQuoteSearch(e.target.value)}
                  placeholder="Buscar cliente, CPF/CNPJ, código ou serviço…"
                  className="search-pill-well h-9 w-full rounded-full pr-3.5 pl-9 text-xs outline-none focus:border-[var(--accent)]"
                />
              </div>
              {quoteSearch.trim() && (indexedMatches.clients.length > 0 || indexedMatches.services.length > 0) ? (
                <div className="ui-glass-popover expo-glass absolute inset-x-0 top-full z-30 mt-1.5 max-h-56 overflow-y-auto rounded-2xl p-2 text-xs shadow-xl">
                  {indexedMatches.clients.length > 0 ? (
                    <div className="mb-1.5">
                      <div className="px-2 py-0.5 text-[10px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
                        Clientes
                      </div>
                      {indexedMatches.clients.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setClienteId(c.id);
                            const nextV = db.veiculos.filter((v) => v.clienteId === c.id && !v.inativo).slice(0, 1);
                            setVeiculoIds(nextV.map((v) => v.id));
                            setQuoteSearch('');
                          }}
                          className="pressable flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left hover:bg-[var(--surface-muted)]"
                        >
                          <span className="font-semibold text-[var(--ink)]">{c.nome}</span>
                          <span className="mono text-[10.5px] text-[var(--ink-3)]">{c.codigo}</span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {indexedMatches.services.length > 0 ? (
                    <div>
                      <div className="px-2 py-0.5 text-[10px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
                        Serviços do catálogo (clique para adicionar)
                      </div>
                      {indexedMatches.services.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            const defaultVeh = clientVehicles.find((v) => veiculoIds.includes(v.id)) ?? clientVehicles[0];
                            const added: OrderItem = {
                              ...itemFromProduct(
                                p,
                                defaultVeh ? { id: defaultVeh.id, placa: defaultVeh.placa, tipo: defaultVeh.tipo } : undefined,
                              ),
                              tipoServico: 'catalogo',
                            };
                            setItens((prev) => [...prev, added]);
                            setQuoteSearch('');
                          }}
                          className="pressable flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left hover:bg-[var(--surface-muted)]"
                        >
                          <span className="font-semibold text-[var(--ink)]">{p.nome}</span>
                          <span className="num text-[11px] font-semibold text-[var(--ink-2)]">{formatBrl(p.precoCents)}</span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>

              <label className="block min-w-0">
                <span className="mb-1.5 block text-xs font-medium text-[var(--ink-2)]">Cliente *</span>
                <select
                  value={clienteId}
                  onChange={(e) => {
                    const nextCid = e.target.value;
                    setClienteId(nextCid);
                    const nextV = db.veiculos.filter((v) => v.clienteId === nextCid && !v.inativo).slice(0, 1);
                    setVeiculoIds(nextV.map((v) => v.id));
                    const defaultVeh = nextV[0];
                    setItens((prev) =>
                      prev.map((row) => {
                        const cleanRow: OrderItem = { ...row };
                        delete cleanRow.veiculoId;
                        delete cleanRow.veiculoPlaca;
                        delete cleanRow.conjuntoParte;
                        if (defaultVeh) {
                          return {
                            ...cleanRow,
                            veiculoId: defaultVeh.id,
                            veiculoPlaca: defaultVeh.placa,
                            conjuntoParte: defaultVeh.tipo,
                          };
                        }
                        return cleanRow;
                      }),
                    );
                  }}
                  className="h-10 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs font-medium outline-none focus:border-[var(--ink)]"
                >
                  {db.clientes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nome} · {c.codigo}
                    </option>
                  ))}
                </select>
              </label>

              <div className="min-w-0">
                <span className="mb-1.5 block text-xs font-medium text-[var(--ink-2)]">
                  Veículos / unidades do conjunto
                </span>
                {clientVehicles.length === 0 ? (
                  <div className="flex h-10 items-center rounded-xl border border-dashed border-[var(--line-strong)] px-3 text-xs text-[var(--ink-3)]">
                    Cliente sem veículos ativos cadastrados
                  </div>
                ) : (
                  <div className="flex min-h-10 flex-wrap items-center gap-1.5">
                    {clientVehicles.map((v) => {
                      const checked = veiculoIds.includes(v.id);
                      return (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() =>
                            setVeiculoIds((prev) =>
                              checked ? prev.filter((x) => x !== v.id) : [...prev, v.id],
                            )
                          }
                          className={`pressable rounded-full px-3 py-1 text-xs font-semibold ${
                            checked
                              ? 'bg-[var(--ink)] text-white'
                              : 'border border-[var(--line)] bg-[var(--surface-muted)] text-[var(--ink-2)]'
                          }`}
                        >
                          <span className="mono">{v.placa}</span>{' '}
                          <span className="font-normal opacity-80">{v.comprimento ? `${v.comprimento}m` : v.tipo}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Itens da proposta */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <h3 className="text-sm font-semibold text-[var(--ink)]">Itens da proposta</h3>
              <div className="flex flex-wrap items-center gap-1.5">
                {canViewInternalCosts ? (
                  <button
                    type="button"
                    onClick={() => setShowInternalCosts((v) => !v)}
                    className={`pressable inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold ${
                      showInternalCosts
                        ? 'border-[var(--ink)] bg-[var(--ink)] text-white'
                        : 'border-[var(--line-strong)] bg-[var(--surface)] text-[var(--ink-2)] hover:text-[var(--ink)]'
                    }`}
                  >
                    <Calculator className="h-3.5 w-3.5" />
                    Ficha técnica interna
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={applyVehicleKit}
                  className="pressable liquid-glass-badge inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-[var(--ink)]"
                >
                  <Zap className="h-3.5 w-3.5 text-[var(--lime-strong)]" />
                  Kit veicular
                </button>
                <button
                  type="button"
                  onClick={addImmediateCustomItem}
                  className="pressable liquid-glass inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold text-[var(--ink)]"
                >
                  <Sparkles className="h-3.5 w-3.5 text-[var(--amber)]" />
                  + Serviço imediato
                </button>
                <button
                  type="button"
                  onClick={addCatalogItem}
                  className="pressable inline-flex h-8 items-center gap-1 rounded-full bg-[var(--lime)] px-3.5 text-xs font-bold text-[var(--lime-ink)]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Do catálogo
                </button>
              </div>
            </div>

            <div className="space-y-2.5">
              {canViewInternalCosts && showInternalCosts && itens.length > 0 ? (() => {
                const saleTotalCents = itens.reduce((s, it) => s + calcItem(it, db).totalCents, 0);
                const pricing = calculateOrderPricingSummary(itens, saleTotalCents);
                return (
                  <div
                    data-testid="internal-cost-composition"
                    className="rounded-2xl border border-[var(--line-strong)] bg-[var(--surface-muted)] p-3.5 text-xs"
                  >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--ink)]">
                        Composição de custos & rentabilidade (uso interno — oculto no PDF do cliente)
                      </span>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-4">
                      <div className="rounded-xl bg-[var(--surface)] p-2.5">
                        <div className="text-[10.5px] text-[var(--ink-3)]">Custo total</div>
                        <div className="num font-bold text-[var(--ink)]">{formatBrl(pricing.custoTotalServicoCents)}</div>
                        <div className="text-[10px] text-[var(--ink-3)]">
                          Mat: {formatBrl(pricing.custoTotalMateriaisCents)} · M.O.: {formatBrl(pricing.custoMaoDeObraCents)}
                        </div>
                      </div>
                      <div className="rounded-xl bg-[var(--surface)] p-2.5">
                        <div className="text-[10.5px] text-[var(--ink-3)]">Lucro bruto</div>
                        <div className={`num font-bold ${pricing.lucroBrutoCents >= 0 ? 'text-[var(--green-ink)]' : 'text-[var(--red-ink)]'}`}>
                          {formatBrl(pricing.lucroBrutoCents)}
                        </div>
                      </div>
                      <div className="rounded-xl bg-[var(--surface)] p-2.5">
                        <div className="text-[10.5px] text-[var(--ink-3)]">Rentabilidade</div>
                        <div className="num font-bold text-[var(--ink)]">{formatNum(pricing.margemLucroPercentual, 1)}%</div>
                      </div>
                      <div className="rounded-xl bg-[var(--surface)] p-2.5">
                        <div className="text-[10.5px] text-[var(--ink-3)]">Markup</div>
                        <div className="num font-bold text-[var(--ink)]">{formatNum(pricing.markupPercentual, 1)}%</div>
                      </div>
                    </div>
                    <div className="mt-2.5 space-y-2">
                      {itens.map((it, idx) => (
                        <div key={it.id} className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[var(--ink)]">
                              {idx + 1}. {it.desc}{' '}
                              <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--ink-2)]">
                                {it.custom || it.tipoServico === 'ad_hoc' ? 'Ad-hoc' : 'Catálogo'}
                              </span>
                            </span>
                            <div className="flex flex-wrap items-center gap-2">
                              <label className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-2)]">
                                <span>Mão de obra (R$):</span>
                                <input
                                  aria-label={`Mão de obra do item ${idx + 1}`}
                                  type="text"
                                  value={formatNum((it.custoMaoDeObraCents ?? 0) / 100, 2)}
                                  onChange={(e) =>
                                    updateItem(idx, { custoMaoDeObraCents: parseMoneyToCents(e.target.value) })
                                  }
                                  className="num h-7 w-20 rounded-lg border border-[var(--line-strong)] px-2 text-right text-xs"
                                />
                              </label>
                              <button
                                type="button"
                                onClick={() => {
                                  const firstMat = activeMaterials[0];
                                  const nextLine = {
                                    materialId: firstMat?.id ?? '',
                                    nome: firstMat?.nome ?? 'Material',
                                    unidadeMedida: firstMat?.unidade ?? 'un',
                                    quantidadeUtilizada: 1,
                                    custoUnitarioCents: firstMat?.custoCents ?? 0,
                                    custoSubtotalCents: firstMat?.custoCents ?? 0,
                                  };
                                  updateItem(idx, {
                                    materiaisComposicao: [...(it.materiaisComposicao ?? []), nextLine],
                                  });
                                }}
                                className="pressable inline-flex h-7 items-center gap-1 rounded-full border border-[var(--line-strong)] px-2.5 text-[11px] font-semibold text-[var(--ink)]"
                              >
                                <Plus className="h-3 w-3" /> Material
                              </button>
                            </div>
                          </div>
                          {(it.materiaisComposicao ?? []).length > 0 ? (
                            <div className="mt-2 space-y-1.5">
                              {(it.materiaisComposicao ?? []).map((ml, mIdx) => (
                                <div key={`${it.id}-m-${mIdx}`} className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                  <select
                                    value={ml.materialId}
                                    onChange={(e) => {
                                      const mat = activeMaterials.find((m) => m.id === e.target.value);
                                      const nextList = (it.materiaisComposicao ?? []).map((row, rIdx) =>
                                        rIdx === mIdx && mat
                                          ? {
                                              ...row,
                                              materialId: mat.id,
                                              nome: mat.nome,
                                              unidadeMedida: mat.unidade,
                                              custoUnitarioCents: mat.custoCents,
                                              custoSubtotalCents: calculateMaterialSubtotalCents(
                                                row.quantidadeUtilizada,
                                                mat.custoCents,
                                              ),
                                            }
                                          : row,
                                      );
                                      updateItem(idx, { materiaisComposicao: nextList });
                                    }}
                                    className="h-7 min-w-[140px] flex-1 rounded-lg border border-[var(--line-strong)] px-2"
                                  >
                                    {activeMaterials.map((m) => (
                                      <option key={m.id} value={m.id}>
                                        {m.nome} ({m.unidade})
                                      </option>
                                    ))}
                                  </select>
                                  <input
                                    type="number"
                                    step="0.1"
                                    value={ml.quantidadeUtilizada}
                                    onChange={(e) => {
                                      const qty = Math.max(0, parseDecimal(e.target.value));
                                      const nextList = (it.materiaisComposicao ?? []).map((row, rIdx) =>
                                        rIdx === mIdx
                                          ? {
                                              ...row,
                                              quantidadeUtilizada: qty,
                                              custoSubtotalCents: calculateMaterialSubtotalCents(qty, row.custoUnitarioCents),
                                            }
                                          : row,
                                      );
                                      updateItem(idx, { materiaisComposicao: nextList });
                                    }}
                                    className="num h-7 w-16 rounded-lg border border-[var(--line-strong)] px-1.5 text-center"
                                    title="Quantidade utilizada"
                                  />
                                  <input
                                    type="text"
                                    value={formatNum(ml.custoUnitarioCents / 100, 2)}
                                    onChange={(e) => {
                                      const unitCents = parseMoneyToCents(e.target.value);
                                      const nextList = (it.materiaisComposicao ?? []).map((row, rIdx) =>
                                        rIdx === mIdx
                                          ? {
                                              ...row,
                                              custoUnitarioCents: unitCents,
                                              custoSubtotalCents: calculateMaterialSubtotalCents(
                                                row.quantidadeUtilizada,
                                                unitCents,
                                              ),
                                            }
                                          : row,
                                      );
                                      updateItem(idx, { materiaisComposicao: nextList });
                                    }}
                                    className="num h-7 w-20 rounded-lg border border-[var(--line-strong)] px-1.5 text-right"
                                    title="Custo unitário (R$)"
                                  />
                                  <span className="num font-semibold text-[var(--ink)]">
                                    = {formatBrl(calculateMaterialSubtotalCents(ml.quantidadeUtilizada, ml.custoUnitarioCents))}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label="Remover material da composição"
                                    onClick={() => {
                                      const nextList = (it.materiaisComposicao ?? []).filter((_, rIdx) => rIdx !== mIdx);
                                      updateItem(idx, { materiaisComposicao: nextList });
                                    }}
                                    className="pressable grid h-7 w-7 place-items-center rounded-full text-[var(--ink-3)] hover:text-[var(--red)]"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })() : null}

              {itens.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--line-strong)] p-6 text-center text-xs text-[var(--ink-3)]">
                  Adicione itens do catálogo, um serviço avulso imediato ou clique em &ldquo;Kit veicular&rdquo;.
                </div>
              ) : (
                itens.map((it, idx) => (
                  <div
                    key={it.id}
                    className="space-y-2 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)]/70 p-3"
                  >
                    {/* Linha 1: Origem + Descrição + Veículo/Conjunto + Remover */}
                    <div className="flex flex-wrap items-center gap-2">
                      {it.custom ? (
                        <span className="inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--amber-soft)] px-2.5 text-[11px] font-semibold text-[var(--amber)]">
                          <Sparkles className="h-3 w-3" /> Imediato (avulso)
                        </span>
                      ) : (
                        <select
                          aria-label={`Produto do item ${idx + 1}`}
                          value={it.produtoId}
                          onChange={(e) => {
                            const prod = db.produtos.find((p) => p.id === e.target.value);
                            if (!prod) return;
                            updateItem(idx, {
                              produtoId: prod.id,
                              desc: prod.nome,
                              unid: prod.unidade,
                              precoUnitCents: prod.precoCents,
                              comp: prod.unidade === 'ml' ? 5 : it.comp,
                            });
                            setPriceInputs((prev) => ({
                              ...prev,
                              [it.id]: formatNum(prod.precoCents / 100, 2),
                            }));
                          }}
                          className="h-8 min-w-[160px] flex-1 rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-xs font-medium outline-none sm:max-w-[240px]"
                        >
                          {catalogProducts.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.nome} ({UN_CURTA[p.unidade]})
                            </option>
                          ))}
                        </select>
                      )}

                      <input
                        aria-label={`Descrição do item ${idx + 1}`}
                        value={it.desc}
                        onChange={(e) => updateItem(idx, { desc: e.target.value })}
                        placeholder="Descrição do serviço / adesivo *"
                        className="h-8 min-w-[180px] flex-[2] rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-xs font-medium outline-none"
                      />

                      <button
                        type="button"
                        onClick={() => setItens((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label="Remover item"
                        className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[var(--ink-3)] hover:bg-[var(--red-soft)] hover:text-[var(--red)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {/* Linha 2: Medidas, Preço unitário, Transferência entre veículos do conjunto & Total */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <select
                          aria-label={`Unidade do item ${idx + 1}`}
                          value={it.unid}
                          onChange={(e) => updateItem(idx, { unid: e.target.value as ProductUnit })}
                          className="h-8 rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-xs font-medium outline-none"
                          title="Unidade de cálculo"
                        >
                          {(Object.keys(UN_CURTA) as ProductUnit[]).map((u) => (
                            <option key={u} value={u}>
                              {UN_CURTA[u]}
                            </option>
                          ))}
                        </select>

                        {it.unid === 'm2' ? (
                          <div className="flex items-center gap-1">
                            <input
                              aria-label={`Largura do item ${idx + 1}`}
                              type="number"
                              step="0.05"
                              value={it.larg}
                              onChange={(e) => updateItem(idx, { larg: parseDecimal(e.target.value) })}
                              className="num h-8 w-20 min-w-[4.5rem] rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-1.5 text-center text-xs outline-none sm:w-16"
                              title="Largura (m)"
                            />
                            <span className="text-[11px] text-[var(--ink-3)]">×</span>
                            <input
                              aria-label={`Altura do item ${idx + 1}`}
                              type="number"
                              step="0.05"
                              value={it.alt}
                              onChange={(e) => updateItem(idx, { alt: parseDecimal(e.target.value) })}
                              className="num h-8 w-20 min-w-[4.5rem] rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-1.5 text-center text-xs outline-none sm:w-16"
                              title="Altura (m)"
                            />
                          </div>
                        ) : it.unid === 'ml' ? (
                          <input
                            aria-label={`Metragem linear do item ${idx + 1}`}
                            type="number"
                            step="0.5"
                            value={it.comp}
                            onChange={(e) => updateItem(idx, { comp: parseDecimal(e.target.value) })}
                            className="num h-8 w-24 min-w-[5.25rem] rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-center text-xs outline-none sm:w-20"
                            title="Metragem linear (m)"
                          />
                        ) : null}

                        <input
                          aria-label={`Quantidade do item ${idx + 1}`}
                          type="number"
                          min="1"
                          value={it.qtd}
                          onChange={(e) => updateItem(idx, { qtd: Math.max(1, parseDecimal(e.target.value)) })}
                          className="num h-8 w-20 min-w-[4.5rem] rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-1.5 text-center text-xs outline-none sm:w-16"
                          title="Quantidade"
                        />

                        <input
                          aria-label={`Preço unitário do item ${idx + 1}`}
                          value={priceInputs[it.id] ?? formatNum(it.precoUnitCents / 100, 2)}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setPriceInputs((prev) => ({ ...prev, [it.id]: raw }));
                            updateItem(idx, { precoUnitCents: parseMoneyToCents(raw) });
                          }}
                          onBlur={() => {
                            const cents = parseMoneyToCents(priceInputs[it.id] ?? String(it.precoUnitCents / 100));
                            setPriceInputs((prev) => ({ ...prev, [it.id]: formatNum(cents / 100, 2) }));
                          }}
                          className="num h-8 w-28 min-w-[6.5rem] rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-right text-xs outline-none sm:w-24"
                          title="Preço unitário (R$)"
                        />

                        {clientVehicles.length > 0 ? (
                          <div className="flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-1.5 py-0.5">
                            <ArrowRightLeft className="h-3 w-3 shrink-0 text-[var(--ink-3)]" />
                            <select
                              aria-label={`Veículo do item ${idx + 1}`}
                              value={it.veiculoId ?? ''}
                              onChange={(e) => assignItemVehicle(idx, e.target.value)}
                              title="Mudar este item para outro veículo do conjunto"
                              className="mono h-6 bg-transparent text-[11px] font-semibold text-[var(--ink)] outline-none"
                            >
                              <option value="">Sem veículo</option>
                              {clientVehicles.map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.placa} ({v.tipo.split(' ')[0]})
                                </option>
                              ))}
                            </select>
                            <input
                              aria-label={`Parte do conjunto do item ${idx + 1}`}
                              value={it.conjuntoParte ?? ''}
                              onChange={(e) =>
                                setItens((prev) =>
                                  prev.map((row, i) => (i === idx ? { ...row, conjuntoParte: e.target.value } : row)),
                                )
                              }
                              placeholder="Parte (ex: 2ª Carreta)"
                              className="h-6 w-24 border-l border-[var(--line)] pl-1.5 text-[11px] text-[var(--ink-2)] outline-none"
                            />
                          </div>
                        ) : null}

                        {it.custom ? (
                          <>
                            <button
                              type="button"
                              onClick={() => promoteCustomToCatalog(it)}
                              title="Salvar este serviço personalizado na lista de serviços pré-estabelecidos"
                              className="pressable inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-xs font-medium text-[var(--ink)]"
                            >
                              <BookmarkPlus className="h-3.5 w-3.5" /> Salvar p/ catálogo
                            </button>
                          </>
                        ) : null}
                      </div>

                      <div className="num text-right text-sm font-bold text-[var(--ink)]">
                        {formatBrl(it.totalCents)}
                      </div>
                    </div>

                    {it.custom ? (
                      <div className="space-y-2 rounded-xl border border-[var(--amber)]/40 bg-[var(--surface)] p-2.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--ink)]">
                            Cor / insumo obrigatório (Avulso / Personalizado) *
                          </span>
                          <button
                            type="button"
                            onClick={() => setQuickColorItemId((prev) => (prev === it.id ? null : it.id))}
                            className="pressable rounded-full border border-[var(--line-strong)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ink)]"
                          >
                            + Inserção rápida de cor no estoque
                          </button>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            aria-label={`Cor do serviço avulso ${idx + 1}`}
                            value={it.composicaoAvulsa?.[0]?.materialId ?? ''}
                            onChange={(e) => {
                              const nextMatId = e.target.value;
                              const curQtd = it.composicaoAvulsa?.[0]?.qtdPorUnidade ?? 1;
                              const nextSpec: ServiceMaterialSpec[] = nextMatId
                                ? [{ id: it.composicaoAvulsa?.[0]?.id ?? uid(), materialId: nextMatId, qtdPorUnidade: curQtd }]
                                : [];
                              updateItem(idx, { composicaoAvulsa: nextSpec });
                            }}
                            className="h-8 min-w-[200px] flex-1 rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-xs"
                          >
                            <option value="">Selecione a cor/material utilizado…</option>
                            {activeMaterials.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.cor ? `${m.cor} · ` : ''}
                                {m.nome} ({m.unidade})
                              </option>
                            ))}
                          </select>
                          <label className="flex items-center gap-1.5">
                            <span className="text-[var(--ink-3)]">Metragem (m):</span>
                            <input
                              aria-label={`Metragem do serviço avulso ${idx + 1}`}
                              type="number"
                              min="0.1"
                              step="0.1"
                              value={it.composicaoAvulsa?.[0]?.qtdPorUnidade ?? 1}
                              onChange={(e) => {
                                const curMatId = it.composicaoAvulsa?.[0]?.materialId ?? '';
                                const meters = Math.max(0.1, parseDecimal(e.target.value));
                                const nextSpec: ServiceMaterialSpec[] = curMatId
                                  ? [{ id: it.composicaoAvulsa?.[0]?.id ?? uid(), materialId: curMatId, qtdPorUnidade: meters }]
                                  : [];
                                updateItem(idx, { composicaoAvulsa: nextSpec });
                              }}
                              className="num h-8 w-20 rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-right text-xs font-semibold"
                            />
                          </label>
                        </div>

                        {quickColorItemId === it.id ? (
                          <div className="grid gap-2 rounded-lg border border-[var(--line)] bg-[var(--surface-muted)] p-2.5 sm:grid-cols-4">
                            <div className="flex gap-1.5 sm:col-span-2">
                              <input
                                type="color"
                                value={qcHex}
                                onChange={(e) => setQcHex(e.target.value)}
                                aria-label="Cor rápida avulso"
                                className="h-8 w-9 rounded border border-[var(--line-strong)] bg-white p-0.5"
                              />
                              <input
                                value={qcName}
                                onChange={(e) => setQcName(e.target.value)}
                                placeholder="Nome da cor (ex: Vermelho)"
                                className="h-8 flex-1 rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-xs"
                              />
                              {COLOR_PRESETS[0] ? null : null}
                            </div>
                            <input
                              value={qcCoilLen}
                              onChange={(e) => setQcCoilLen(e.target.value)}
                              placeholder="Metros"
                              className="num h-8 rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-xs"
                            />
                            <div className="flex gap-1.5">
                              <input
                                value={qcCoilPrice}
                                onChange={(e) => setQcCoilPrice(e.target.value)}
                                placeholder="Valor R$"
                                className="num h-8 flex-1 rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-xs"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const len = Math.max(0.1, parseDecimal(qcCoilLen));
                                  const priceCents = parseMoneyToCents(qcCoilPrice);
                                  if (!qcName.trim() || priceCents <= 0) {
                                    notify('Informe cor, metragem e valor para cadastrar.', 'error');
                                    return;
                                  }
                                  const unitCents = computeCoilUnitCostCents(priceCents, len);
                                  const savedMat = saveMaterial({
                                    sku: `AVU-${String(db.materiais.length + 1).padStart(3, '0')}`,
                                    nome: `${qcName.trim()} (Avulso / Personalizado)`,
                                    classe: 'Película refletiva',
                                    unidade: 'm',
                                    cor: qcName.trim(),
                                    corHex: qcHex,
                                    tamanhoBobina: len,
                                    valorBobinaCents: priceCents,
                                    custoCents: unitCents,
                                    largura: 1.22,
                                    minRetro: 0,
                                    garantiaMeses: 3,
                                    garantiaAnos: 0.25,
                                    estoqueMin: 5,
                                    fornecedorId: db.fornecedores[0]?.id ?? '',
                                  });
                                  registerCoilLot({
                                    materialId: savedMat.id,
                                    qtdIni: len,
                                    largura: 1.22,
                                    custoCents: unitCents,
                                    valorPagoCents: priceCents,
                                    loteFab: `AVU-${savedMat.sku}`,
                                    nf: '',
                                    validade: addDaysIso(todayIso(), 730),
                                    fornecedorId: savedMat.fornecedorId,
                                    updateMaterialCost: true,
                                    refObs: 'Avulso / Personalizado',
                                  });
                                  updateItem(idx, {
                                    composicaoAvulsa: [
                                      { id: uid(), materialId: savedMat.id, qtdPorUnidade: 1 },
                                    ],
                                  });
                                  setQuickColorItemId(null);
                                }}
                                className="pressable rounded-lg bg-[var(--ink)] px-2.5 text-xs font-semibold text-white"
                              >
                                Salvar
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ))
              )}
            </div>

            {/* Anexo rápido contextual de documento / arte / autorização */}
            <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)]/55">
              <button
                type="button"
                aria-expanded={docSectionOpen}
                onClick={() => setDocSectionOpen((v) => !v)}
                className="pressable flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-semibold text-[var(--ink)]"
              >
                <span className="inline-flex items-center gap-2">
                  <Paperclip className="h-3.5 w-3.5 text-[var(--ink-2)]" />
                  Anexar documento / arte / autorização
                  {queuedFiles.length + (existing?.arquivos?.length ?? 0) > 0 ? (
                    <span className="num rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--accent-text)]">
                      {queuedFiles.length + (existing?.arquivos?.length ?? 0)}
                    </span>
                  ) : null}
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-[var(--ink-3)] transition-transform ${docSectionOpen ? 'rotate-180' : ''}`}
                />
              </button>
              {docSectionOpen ? (
                <div className="space-y-2 border-t border-[var(--line)] px-3.5 py-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-[var(--ink-2)]">
                      {existing
                        ? 'Arquivos enviados são vinculados imediatamente a este orçamento.'
                        : 'Arquivos ficam na fila e são gravados ao salvar o orçamento.'}
                    </span>
                    <label className="pressable inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 py-1.5 text-[11px] font-semibold text-[var(--ink)]">
                      <Paperclip className="h-3 w-3" />
                      {attachingDocs ? 'Anexando…' : 'Selecionar arquivos'}
                      <input
                        type="file"
                        multiple
                        accept={DOCUMENT_ACCEPT_ATTR}
                        aria-label="Selecionar documento, arte ou autorização"
                        disabled={attachingDocs}
                        onChange={(e) => {
                          handleQuoteFileSelect(e.target.files);
                          e.target.value = '';
                        }}
                        className="sr-only"
                      />
                    </label>
                  </div>
                  {docAttachError ? (
                    <div className="rounded-xl border border-[var(--red)]/35 bg-[var(--red-soft)] px-2.5 py-1.5 text-[11px] text-[var(--red-ink)]">
                      {docAttachError}
                    </div>
                  ) : null}
                  {queuedFiles.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {queuedFiles.map((file, fIdx) => (
                        <span
                          key={`${file.name}-${fIdx}`}
                          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-[11px] text-[var(--ink)]"
                        >
                          <span className="max-w-[180px] truncate">{file.name}</span>
                          <span className="text-[10px] text-[var(--ink-3)]">na fila</span>
                          <button
                            type="button"
                            aria-label={`Remover ${file.name} da fila`}
                            onClick={() => setQueuedFiles((prev) => prev.filter((_, i) => i !== fIdx))}
                            className="text-[var(--ink-3)] hover:text-[var(--red)]"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : null}
                  {(existing?.arquivos?.length ?? 0) > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {(existing?.arquivos ?? []).map((att) => (
                        <span
                          key={att.id}
                          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-[11px] text-[var(--ink-2)]"
                        >
                          <span className="max-w-[180px] truncate">{att.nome}</span>
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>

          {/* Lateral de resumo e parâmetros (sem custos internos expostos ao cliente) */}
          <QuoteSummarySidebar
            totals={totals}
            warnings={warnings}
            materialPreview={materialPreview}
            descontarEstoque={descontarEstoque}
            onChangeDescontarEstoque={setDescontarEstoque}
            desconto={desconto}
            onChangeDesconto={setDesconto}
            freteReais={freteReais}
            onChangeFreteReais={setFreteReais}
            condicao={condicao}
            onChangeCondicao={setCondicao}
            formaPagamento={formaPagamento}
            onChangeFormaPagamento={setFormaPagamento}
            prazoDias={prazoDias}
            onChangePrazoDias={setPrazoDias}
            expectativaEntrega={expectativaEntrega}
            onChangeExpectativaEntrega={setExpectativaEntrega}
            prioridade={prioridade}
            onChangePrioridade={setPrioridade}
            entregaTipo={entregaTipo}
            onChangeEntregaTipo={setEntregaTipo}
            obs={obs}
            onChangeObs={setObs}
          />
        </div>
      </Modal>

      <PrintPreviewModal doc={printDoc} onClose={() => setPrintDoc(null)} />
      {authorizerModal}
      <TactileCalculatorModal
        open={quickCalcOpen}
        onClose={() => setQuickCalcOpen(false)}
        placement="center"
      />
    </>
  );
};
