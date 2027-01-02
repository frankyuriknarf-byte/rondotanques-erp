import { appendAudit, isOrderApprovedForPayment } from './audit.js';
import {
  AVISTA_FORMAS,
  CHECK_QUAL,
  CONDICOES,
  ENTREGA_TIPOS,
  FASES,
  FASE_IDX,
  MAX_WARRANTY_DAYS,
  MAX_WARRANTY_MONTHS,
  formatOrderPhase,
} from './constants.js';
import { addBusinessDaysIso, addDaysIso, formatDateBr, isoDate, todayIso, uid } from './dates.js';
import { formatBrl, formatNum, parseDecimal, round2, splitInstallments } from './money.js';
import {
  calcItem,
  calcOrderTotals,
  orderCode,
  outOfStandardReasons,
  resolveOrderItemMaterials,
} from './calc.js';
import { validateSettlementProof } from './pix.js';
import { takeSeriesNumber } from './series.js';
import {
  aggregateOrderRequirements,
  deductOrderMaterialsFromStock,
  previewOrderMaterialRequirements,
  reduceOrCancelOrderDeficits,
  registerCoilLotInDb,
} from './stockService.js';
import type {
  AnomalyRecord,
  DeliveryType,
  ErpDatabase,
  FinancialCancelReason,
  InvoiceAttachmentMeta,
  Order,
  OrderAuthorizer,
  OrderItem,
  OrderPhase,
  PaymentConditionKey,
  PaymentModality,
  PurchaseOrder,
  ServiceMaterialSpec,
} from './types.js';
export { appendAudit, verifyAuditChain } from './audit.js';
export { takeSeriesNumber } from './series.js';
export {
  deleteVehicleInDb,
  reassignOrderItemVehicle,
  transferVehicleOwner,
} from './vehicleWorkflow.js';

export function addAnomaly(
  db: ErpDatabase,
  tipo: string,
  titulo: string,
  detalhe: string,
  refId: string,
  sev: AnomalyRecord['sev'],
  ref: string,
  user: string,
  ts = Date.now(),
): void {
  db.anomalias.push({
    id: uid(),
    ts,
    user,
    tipo,
    titulo,
    detalhe,
    refId,
    ref,
    sev,
    status: 'aberta',
  });
}

function logOrder(order: Order, acao: string, user: string, ts = Date.now(), tipo: '' | 'ok' | 'bad' = ''): void {
  order.historico.push({ ts, fase: order.fase, acao, user, tipo });
}

/** Valida se o autorizador possui nome, cargo/função, documento e contato completos para rastreabilidade. */
export function isValidOrderAuthorizer(
  auth: Partial<OrderAuthorizer> | undefined | null,
): auth is OrderAuthorizer {
  if (!auth) return false;
  if (auth.tipo !== 'cliente' && auth.tipo !== 'empresa') return false;
  const nome = (auth.nome ?? '').trim();
  const cargo = (auth.cargo ?? '').trim();
  const documento = (auth.documento ?? '').trim();
  const contato = (auth.contato ?? '').trim();
  if (nome.length < 2) return false;
  if (auth.legado) return true;
  return cargo.length >= 2 && documento.length >= 5 && contato.length >= 4;
}

export function approveOrder(
  db: ErpDatabase,
  orderId: string,
  opts: {
    condicao?: PaymentConditionKey;
    modalidade?: PaymentModality;
    parcelasTotal?: number;
    formaPagamento?: string;
    prazoDias?: number;
    prazoData?: string;
    expectativaEntrega?: string;
    entregaTipo?: DeliveryType;
    descontarEstoque?: boolean;
    allowDeficit?: boolean;
    autorizador?: OrderAuthorizer;
    avulsoSpecsByItemId?: Record<string, ServiceMaterialSpec[]>;
    semConsumoMaterial?: boolean;
  } = {},
  user = 'Sistema',
  ts = Date.now(),
): { ok: true } | { ok: false; error: string } {
  const p = db.pedidos.find((x) => x.id === orderId);
  if (!p || p.fase !== 'orcamento') return { ok: false, error: 'Pedido não está em orçamento' };
  if (p.postExecutionLockedAt) {
    return {
      ok: false,
      error: 'Ordem já finalizou a etapa de Execução e está bloqueada contra nova aprovação.',
    };
  }

  const rawAuth = opts.autorizador ?? p.autorizador;
  if (!isValidOrderAuthorizer(rawAuth)) {
    return {
      ok: false,
      error: 'Informe os dados completos do autorizador (nome, cargo, documento e contato) antes de aprovar.',
    };
  }

  if (opts.avulsoSpecsByItemId) {
    for (const item of p.itens) {
      const injected = opts.avulsoSpecsByItemId[item.id];
      if (injected && injected.length > 0) {
        item.composicaoAvulsa = injected;
      }
    }
  }

  if (
    !opts.semConsumoMaterial &&
    p.itens.some((it) => it.custom && (!it.composicaoAvulsa || it.composicaoAvulsa.length === 0))
  ) {
    return {
      ok: false,
      error: 'Serviço avulso exige seleção rápida de cor/insumo e metragem antes da aprovação.',
    };
  }

  if (opts.condicao) p.condicao = opts.condicao;
  if (opts.formaPagamento) p.formaPagamento = opts.formaPagamento;
  else if (!p.formaPagamento) p.formaPagamento = 'A definir / Pix';
  if (opts.prazoDias && opts.prazoDias > 0) p.prazoDias = opts.prazoDias;
  if (opts.expectativaEntrega !== undefined) p.expectativaEntrega = opts.expectativaEntrega || null;
  if (opts.entregaTipo) p.entregaTipo = opts.entregaTipo;

  p.itens = p.itens.map((item) => calcItem(item, db));
  const t = calcOrderTotals(p, db);
  if (t.totalCents <= 0) return { ok: false, error: 'Orçamento sem valor — revise os preços dos itens' };

  const allowDeficit = opts.allowDeficit ?? true;
  if (opts.descontarEstoque && !opts.semConsumoMaterial && !p.estoqueDescontadoEm) {
    const preview = previewOrderMaterialRequirements(p, db);
    if (!preview.hasRequirements) {
      return { ok: false, error: 'Nenhuma cor ou insumo configurado nos itens deste serviço para descontar.' };
    }
    if (!allowDeficit && !preview.allSufficient) {
      const faltando = preview.items
        .filter((i) => !i.suficiente)
        .map(
          (i) =>
            `${i.cor} (precisa ${i.qtdNecessaria.toFixed(2).replace('.', ',')} ${i.unidade}, disp. ${i.saldoAtual.toFixed(2).replace('.', ',')} ${i.unidade})`,
        );
      return { ok: false, error: `Saldo insuficiente no estoque: ${faltando.join(' · ')}` };
    }
  }

  const fora = outOfStandardReasons(p, db);
  if (fora.length > 0) {
    addAnomaly(db, 'aprovacao', 'Aprovação fora do padrão', `${p.codigo}: ${fora.join(' · ')}`, p.id, 'atencao', p.codigo, user, ts);
  }

  const isAvistaForma = Boolean(p.formaPagamento && AVISTA_FORMAS.has(p.formaPagamento));
  const condParcCount = Object.hasOwn(CONDICOES, p.condicao) ? CONDICOES[p.condicao].parc.length : 1;
  const inferredModalidade: PaymentModality =
    opts.modalidade ??
    p.modalidade ??
    (opts.parcelasTotal && opts.parcelasTotal > 1
      ? 'parcelado'
      : p.condicao === 'avista' || (condParcCount <= 1 && isAvistaForma)
        ? 'avista'
        : 'parcelado');
  const requestedCount =
    inferredModalidade === 'avista'
      ? 1
      : opts.parcelasTotal && opts.parcelasTotal > 1
        ? Math.min(12, Math.round(opts.parcelasTotal))
        : p.parcelasTotal && p.parcelasTotal > 1
          ? p.parcelasTotal
          : condParcCount;

  const parcelas =
    opts.parcelasTotal || opts.modalidade
      ? splitInstallments(t.totalCents, {
          modalidade: inferredModalidade,
          parcelasTotal: requestedCount,
        })
      : splitInstallments(t.totalCents, p.condicao);

  const d = new Date(ts);
  takeSeriesNumber(db, 'ov', p, user, ts);
  takeSeriesNumber(db, 'rf', p, user, ts);

  p.itens.forEach((item, idx) => {
    item.sub = `${p.rastreio ?? ''}/${idx + 1}`;
  });
  p.fase = 'producao';
  p.prodEtapa = 0;
  p.aprovadoEm = ts;
  p.totalCents = t.totalCents;
  p.prazo = opts.prazoData || p.prazo || addBusinessDaysIso(isoDate(d), p.prazoDias || 7);
  p.pausado = null;
  p.parado = null;
  p.modalidade = inferredModalidade;
  p.parcelasTotal = parcelas.length;
  p.autorizador = {
    tipo: rawAuth.tipo,
    nome: rawAuth.nome.trim(),
    cargo: rawAuth.cargo.trim(),
    documento: rawAuth.documento.trim(),
    contato: rawAuth.contato.trim(),
    autorizadoEm: rawAuth.autorizadoEm || ts,
    registradoPor: rawAuth.registradoPor.trim() || user,
    ...(rawAuth.legado ? { legado: true } : {}),
  };

  if (opts.descontarEstoque && !opts.semConsumoMaterial && !p.estoqueDescontadoEm) {
    const stockRes = deductOrderMaterialsFromStock(db, p.id, user, ts, { allowDeficit });
    if (!stockRes.ok) {
      p.fase = 'orcamento';
      p.aprovadoEm = null;
      p.totalCents = null;
      p.prazo = null;
      return { ok: false, error: stockRes.error };
    }
  }

  parcelas.forEach((x, idx) => {
    const isAvista = inferredModalidade === 'avista' || parcelas.length <= 1;
    const entry = {
      id: uid(),
      codigo: '',
      tipo: 'receber' as const,
      descricao: isAvista
        ? `${p.ov ?? p.codigo} · À vista (${p.formaPagamento ?? 'Pix'})`
        : `${p.ov ?? p.codigo} · parcela ${idx + 1} de ${parcelas.length}`,
      categoria: 'Receita de vendas/serviços',
      sub: 'Pedidos',
      valorCents: x.valorCents,
      vencimento: addDaysIso(isoDate(d), x.dias),
      pago: false,
      modalidade: inferredModalidade,
      parcelaIndice: idx + 1,
      parcelasTotal: parcelas.length,
      origem: 'principal' as const,
      ref: p.id,
      refCodigo: p.ov ?? p.codigo,
      clienteId: p.clienteId,
      criado: ts,
    };
    takeSeriesNumber(db, 'fin', entry, user, ts);
    db.financeiro.push(entry);
  });

  logOrder(
    p,
    `Aprovado por ${p.autorizador.nome} (${p.autorizador.cargo}) · ${p.ov ?? ''} · ${formatBrl(t.totalCents)} · ${CONDICOES[p.condicao].nome} · ${p.rastreio ?? ''}`,
    user,
    ts,
    'ok',
  );
  appendAudit(
    db,
    'APROVAR',
    'pedido',
    p.codigo,
    `${p.ov ?? ''} · Autorizado por ${p.autorizador.nome} (${p.autorizador.tipo}) · ${formatBrl(t.totalCents)} → execução · ${p.rastreio ?? ''}`,
    user,
    ts,
    {
      refId: p.id,
      autorizadorNome: p.autorizador.nome,
      autorizadorCargo: p.autorizador.cargo,
      autorizadorDocumento: p.autorizador.documento,
    },
  );
  return { ok: true };
}

export function reopenOrder(
  db: ErpDatabase,
  orderId: string,
  motivo: string,
  user = 'Sistema',
  ts = Date.now(),
): { ok: true } | { ok: false; error: string } {
  const p = db.pedidos.find((x) => x.id === orderId);
  if (!p) return { ok: false, error: 'Pedido não encontrado' };
  if (p.postExecutionLockedAt) {
    return {
      ok: false,
      error: 'Pedido já avançou além da Execução (Qualidade/Entrega) e não pode retornar ao orçamento.',
    };
  }
  const fin = db.financeiro.filter((f) => f.ref === p.id && !f.cancelado);
  if (fin.some((f) => f.pago)) {
    return { ok: false, error: 'Há parcela já recebida. Estorne a baixa no Financeiro antes de reabrir.' };
  }
  const physicalConsumptions = p.consumos.filter((c) => c.origem !== 'deficit_provisorio');
  if (physicalConsumptions.length > 0) {
    return { ok: false, error: 'Já existe material consumido neste pedido. Ele não pode voltar para orçamento.' };
  }

  reduceOrCancelOrderDeficits(db, p.id, { reason: `Reabertura: ${motivo}` }, user, ts);
  fin.forEach((f) => {
    f.cancelado = true;
    f.canceladoEm = ts;
    f.motivoCancel = 'Pedido reaberto';
  });
  p.fase = 'orcamento';
  p.prodEtapa = 0;
  p.aprovadoEm = null;
  p.totalCents = null;
  p.prazo = null;
  p.estoqueDescontadoEm = null;
  delete p.autorizador;

  logOrder(p, `Reaberto como orçamento — ${motivo} · ${fin.length} parcela(s) cancelada(s)`, user, ts, 'bad');
  addAnomaly(db, 'reabertura', 'Pedido reaberto', `${p.codigo}: ${motivo}`, p.id, 'atencao', p.codigo, user, ts);
  appendAudit(db, 'REABRIR', 'pedido', p.codigo, `${fin.length} parcela(s) cancelada(s) · ${motivo}`, user, ts, { refId: p.id });
  return { ok: true };
}

export function cancelOrder(
  db: ErpDatabase,
  orderId: string,
  motivo: string,
  user = 'Sistema',
  ts = Date.now(),
): { ok: true } | { ok: false; error: string } {
  const p = db.pedidos.find((x) => x.id === orderId);
  if (!p) return { ok: false, error: 'Pedido não encontrado' };
  if (p.fase === 'cancelado') return { ok: false, error: 'Pedido já está cancelado.' };
  const fin = db.financeiro.filter((f) => f.ref === p.id && !f.cancelado);
  const paidFin = fin.filter((f) => f.pago);
  if (paidFin.length > 0) {
    const paidTotal = paidFin.reduce((acc, f) => acc + f.valorCents, 0);
    const paidCodes = paidFin.map((f) => f.codigo).join(', ');
    return {
      ok: false,
      error: `Há ${formatBrl(paidTotal)} já recebido(s) (${paidCodes}). Estorne o recebimento antes de cancelar.`,
    };
  }

  reduceOrCancelOrderDeficits(db, p.id, { reason: `Cancelamento: ${motivo}` }, user, ts);
  fin.forEach((f) => {
    f.cancelado = true;
    f.canceladoEm = ts;
    f.motivoCancel = 'Pedido cancelado';
  });
  const de = p.fase;
  p.fase = 'cancelado';
  p.canceladoMotivo = motivo;
  p.canceladoEm = ts;
  p.pausado = null;

  logOrder(p, `Pedido cancelado — ${motivo}`, user, ts, 'bad');
  addAnomaly(db, 'cancelamento', 'Pedido cancelado', `${p.codigo} (${de}): ${motivo}`, p.id, 'atencao', p.codigo, user, ts);
  appendAudit(db, 'CANCELAR', 'pedido', p.codigo, motivo, user, ts, { refId: p.id });
  return { ok: true };
}

export function setOrderProdStage(
  db: ErpDatabase,
  orderId: string,
  etapa: number,
  user = 'Sistema',
  ts = Date.now(),
): void {
  const p = db.pedidos.find((x) => x.id === orderId);
  if (!p || p.fase !== 'producao') return;
  const de = p.prodEtapa;
  const etapas = db.config.etapas;
  p.prodEtapa = Math.max(0, Math.min(2, etapa));
  logOrder(p, `${p.prodEtapa > de ? 'Avançou' : 'Voltou'} para ${etapas[p.prodEtapa] ?? ''}`, user, ts);
  appendAudit(db, 'ETAPA', 'pedido', p.codigo, `${etapas[de] ?? ''} → ${etapas[p.prodEtapa] ?? ''}`, user, ts, { refId: p.id });
}

export function sendOrderToQuality(
  db: ErpDatabase,
  orderId: string,
  user = 'Sistema',
  ts = Date.now(),
): { ok: true } | { ok: false; error: string } {
  const p = db.pedidos.find((x) => x.id === orderId);
  if (!p) return { ok: false, error: 'Pedido não encontrado.' };
  if (p.fase !== 'producao') {
    return { ok: false, error: 'Apenas ordens em Execução podem ser enviadas para Qualidade.' };
  }
  p.fase = 'qualidade';
  p.postExecutionLockedAt = p.postExecutionLockedAt ?? ts;
  logOrder(p, 'Enviado para conferência de qualidade', user, ts);
  appendAudit(db, 'FASE', 'pedido', p.codigo, 'Execução → Qualidade', user, ts, { refId: p.id });
  return { ok: true };
}

export interface OrderSupplementPayload {
  addedItems?: OrderItem[];
  updatedItems?: OrderItem[];
  desconto?: number;
  freteCents?: number;
  motivo: string;
}

/** Permite acrescentar ou ajustar serviços enquanto o pedido estiver em Execução (antes de Qualidade/Entrega). */
export function supplementOrderInExecution(
  db: ErpDatabase,
  orderId: string,
  payload: OrderSupplementPayload,
  user = 'Sistema',
  ts = Date.now(),
): { ok: true; deltaCents: number; newTotalCents: number } | { ok: false; error: string } {
  const p = db.pedidos.find((x) => x.id === orderId);
  if (!p) return { ok: false, error: 'Pedido não encontrado.' };
  if (p.fase !== 'producao' || Boolean(p.postExecutionLockedAt)) {
    return {
      ok: false,
      error: 'Acréscimo ou alteração de serviço (suplemento) permitido apenas até o setor de Execução.',
    };
  }
  const motivo = payload.motivo.trim();
  if (motivo.length < 3) {
    return { ok: false, error: 'Descreva o motivo do suplemento em execução.' };
  }

  const baseItems = payload.updatedItems
    ? payload.updatedItems
    : [...p.itens, ...(payload.addedItems ?? [])];
  if (baseItems.length === 0) {
    return { ok: false, error: 'O pedido não pode ficar sem itens.' };
  }
  if (baseItems.some((it) => it.custom && (!it.composicaoAvulsa || it.composicaoAvulsa.length === 0))) {
    return {
      ok: false,
      error: 'Serviço avulso incluído no suplemento exige seleção rápida de cor/insumo e metragem.',
    };
  }

  const prevReq = aggregateOrderRequirements(p, db, { subtractPriorConsumptions: false });
  const oldTotal = p.totalCents ?? calcOrderTotals(p, db).totalCents;

  const nextItems = baseItems.map((it, idx) => {
    const calculated = calcItem(it, db);
    return {
      ...calculated,
      sub: calculated.sub || `${p.rastreio ?? orderCode(p)}/${idx + 1}`,
    };
  });
  const nextDesconto = payload.desconto !== undefined ? payload.desconto : p.desconto;
  const nextFrete = payload.freteCents !== undefined ? payload.freteCents : p.freteCents;
  const newTotals = calcOrderTotals({ ...p, itens: nextItems, desconto: nextDesconto, freteCents: nextFrete }, db);
  if (newTotals.totalCents <= 0) {
    return { ok: false, error: 'Valor total após suplemento deve ser maior que zero.' };
  }

  const openReceivables = db.financeiro.filter(
    (f) => f.ref === p.id && f.tipo === 'receber' && !f.cancelado,
  );
  const paidCents = openReceivables.filter((f) => f.pago).reduce((acc, f) => acc + f.valorCents, 0);
  if (newTotals.totalCents < paidCents) {
    return {
      ok: false,
      error: `Novo total (${formatBrl(newTotals.totalCents)}) é menor que o valor já recebido (${formatBrl(paidCents)}). Estorne o excesso antes de reduzir.`,
    };
  }

  p.itens = nextItems;
  p.desconto = nextDesconto;
  p.freteCents = nextFrete;
  p.totalCents = newTotals.totalCents;
  p.suplementosCount = (p.suplementosCount ?? 0) + 1;

  const nextReq = aggregateOrderRequirements(p, db, { subtractPriorConsumptions: false });
  const reduceByMaterial = new Map<string, number>();
  for (const [matId, oldSpec] of prevReq.entries()) {
    const nextQtd = nextReq.get(matId)?.qtdTotal ?? 0;
    const diff = round2(oldSpec.qtdTotal - nextQtd);
    if (diff > 1e-6) reduceByMaterial.set(matId, diff);
  }
  if (reduceByMaterial.size > 0) {
    reduceOrCancelOrderDeficits(
      db,
      p.id,
      { reason: `Suplemento reduziu metragem: ${motivo}`, reduceByMaterial },
      user,
      ts,
    );
  }
  if (p.estoqueDescontadoEm) {
    const stockRes = deductOrderMaterialsFromStock(db, p.id, user, ts, {
      allowDeficit: true,
      allowSupplement: true,
    });
    if (!stockRes.ok && !stockRes.error.includes('Nenhuma cor')) {
      return { ok: false, error: stockRes.error };
    }
  }

  const deltaCents = newTotals.totalCents - oldTotal;
  const unpaid = openReceivables
    .filter((f) => !f.pago)
    .sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  const existingSupp = unpaid.find((f) => f.origem === 'suplemento_execucao');

  if (deltaCents > 0) {
    if (existingSupp) {
      existingSupp.valorCents += deltaCents;
      existingSupp.descricao = `${orderCode(p)} · suplemento em execução (${p.suplementosCount})`;
    } else {
      const suppEntry = {
        id: uid(),
        codigo: '',
        tipo: 'receber' as const,
        descricao: `${orderCode(p)} · suplemento em execução (${p.suplementosCount})`,
        categoria: 'Receita de vendas/serviços',
        sub: 'Suplementos',
        valorCents: deltaCents,
        vencimento: isoDate(new Date(ts)),
        pago: false,
        modalidade: 'avista' as const,
        parcelaIndice: 1,
        parcelasTotal: 1,
        origem: 'suplemento_execucao' as const,
        ref: p.id,
        refCodigo: orderCode(p),
        clienteId: p.clienteId,
        criado: ts,
      };
      takeSeriesNumber(db, 'fin', suppEntry, user, ts);
      db.financeiro.push(suppEntry);
    }
  } else if (deltaCents < 0) {
    let remCut = Math.abs(deltaCents);
    for (const f of [...unpaid].reverse()) {
      if (remCut <= 0) break;
      const cut = Math.min(f.valorCents, remCut);
      f.valorCents -= cut;
      remCut -= cut;
      if (f.valorCents <= 0) {
        f.valorCents = 0;
        f.cancelado = true;
        f.canceladoEm = ts;
        f.motivoCancel = `Redução via suplemento: ${motivo}`;
      }
    }
  }

  logOrder(
    p,
    `Suplemento em execução #${p.suplementosCount} (${deltaCents >= 0 ? '+' : '−'}${formatBrl(Math.abs(deltaCents))}) — ${motivo}`,
    user,
    ts,
  );
  appendAudit(
    db,
    'SUPLEMENTO_EXECUCAO',
    'pedido',
    p.codigo,
    `${orderCode(p)} · ${formatBrl(oldTotal)} → ${formatBrl(newTotals.totalCents)} · ${motivo}`,
    user,
    ts,
    { refId: p.id, deltaCents },
  );
  return { ok: true, deltaCents, newTotalCents: newTotals.totalCents };
}

export function backOrderPhase(
  db: ErpDatabase,
  orderId: string,
  fase: OrderPhase,
  motivo: string,
  user = 'Sistema',
  ts = Date.now(),
): { ok: true } | { ok: false; error: string } {
  const p = db.pedidos.find((x) => x.id === orderId);
  if (!p) return { ok: false, error: 'Pedido não encontrado.' };
  if (p.fase === 'concluido' || p.fase === 'cancelado' || p.fase === 'perdido') {
    return { ok: false, error: 'Ordens concluídas, canceladas ou recusadas não podem retornar de fase.' };
  }
  if (fase === 'orcamento' || fase === 'concluido' || fase === 'cancelado' || fase === 'perdido') {
    return { ok: false, error: 'Use a ação específica de reabertura/conclusão/cancelamento para esta fase.' };
  }
  if (p.postExecutionLockedAt && fase === 'producao') {
    return { ok: false, error: 'Retorno para Execução permitido apenas via reprovação técnica na Qualidade.' };
  }
  const de = p.fase;
  p.fase = fase;
  if (fase === 'producao') {
    p.prodEtapa = Math.min(p.prodEtapa, 1);
    p.retrabalhos = (p.retrabalhos || 0) + 1;
  }
  if (de === 'expedicao' && p.entrega) p.entrega.status = 'cancelado';

  const toName = FASES[FASE_IDX[fase] ?? 0]?.nome ?? fase;
  const fromName = FASES[FASE_IDX[de] ?? 0]?.nome ?? de;
  logOrder(p, `Retornou para ${toName} — ${motivo}`, user, ts, 'bad');
  addAnomaly(db, 'retorno', 'Retorno de fase', `${p.codigo}: ${fromName} → ${toName} · ${motivo}`, p.id, 'atencao', p.codigo, user, ts);
  appendAudit(db, 'RETORNO', 'pedido', p.codigo, `${de} → ${fase} · ${motivo}`, user, ts, { refId: p.id });
  return { ok: true };
}

export function pauseOrder(
  db: ErpDatabase,
  orderId: string,
  motivo: string,
  user = 'Sistema',
  ts = Date.now(),
): void {
  const p = db.pedidos.find((x) => x.id === orderId);
  if (!p) return;
  p.pausado = { ts, motivo, user };
  logOrder(p, `Pausado — ${motivo}`, user, ts, 'bad');
  appendAudit(db, 'PAUSAR', 'pedido', p.codigo, motivo, user, ts, { refId: p.id });
}

export function resumeOrder(
  db: ErpDatabase,
  orderId: string,
  user = 'Sistema',
  ts = Date.now(),
): void {
  const p = db.pedidos.find((x) => x.id === orderId);
  if (!p || !p.pausado) return;
  const dias = Math.max(0, Math.floor((ts - p.pausado.ts) / 86_400_000));
  p.pausado = null;
  logOrder(p, `Retomado após ${dias} dia(s)`, user, ts, 'ok');
  appendAudit(db, 'RETOMAR', 'pedido', p.codigo, `${dias} dia(s) pausado`, user, ts, { refId: p.id });
}

export function consumeOrderLot(
  db: ErpDatabase,
  orderId: string,
  loteId: string,
  rawQtd: number | string,
  obs = '',
  user = 'Sistema',
  ts = Date.now(),
): { ok: true } | { ok: false; error: string } {
  const p = db.pedidos.find((x) => x.id === orderId);
  const b = db.lotes.find((x) => x.id === loteId);
  const qtd = parseDecimal(rawQtd);
  if (!p || !b || qtd <= 0) return { ok: false, error: 'Informe a quantidade' };
  if (qtd > b.qtd + 1e-9) return { ok: false, error: 'Quantidade maior que o saldo do lote' };

  const mat = db.materiais.find((m) => m.id === b.materialId);
  b.qtd = round2(b.qtd - qtd);
  if (b.qtd <= 0) b.status = 'esgotado';

  const unitCostCents = b.custoCents || mat?.custoCents || 0;
  const corLabel = mat?.cor?.trim() || mat?.nome || '';
  const coilPriceCents = mat?.valorBobinaCents ?? Math.round((b.qtdIni || 0) * unitCostCents);
  const costCents = Math.round(qtd * unitCostCents);
  p.consumos.push({
    id: uid(),
    ts,
    loteId: b.id,
    lote: b.lote,
    materialId: b.materialId,
    ...(mat?.nome ? { materialNome: mat.nome } : {}),
    ...(corLabel ? { cor: corLabel } : {}),
    origem: 'manual',
    qtd,
    unidade: mat?.unidade ?? '',
    custoCents: costCents,
    valorBobinaCents: coilPriceCents,
    saldoRestante: b.qtd,
    obs,
  });

  db.movEstoque.push({
    id: uid(),
    ts,
    tipo: 'consumo',
    origem: 'manual',
    loteId: b.id,
    lote: b.lote,
    materialId: b.materialId,
    qtd: -qtd,
    valorCents: costCents,
    saldoDepois: b.qtd,
    ref: p.codigo,
    obs,
    user,
  });

  logOrder(p, `Material: ${formatNum(qtd)} ${mat?.unidade ?? ''} de ${mat?.nome ?? ''} (lote ${b.lote})`, user, ts);

  const prev = p.itens.reduce((acc, item) => {
    const lines = resolveOrderItemMaterials(item, db);
    const matched = lines.filter((l) => l.materialId === b.materialId).reduce((s, l) => s + l.qtdTotal, 0);
    return acc + matched;
  }, 0);
  const usado = p.consumos.filter((c) => c.materialId === b.materialId).reduce((acc, c) => acc + c.qtd, 0);
  if (prev > 0 && usado > prev * 1.3) {
    addAnomaly(
      db,
      'consumo',
      'Consumo acima do previsto',
      `${p.codigo}: ${formatNum(usado)} ${mat?.unidade ?? ''} de ${mat?.nome ?? ''} (previsto ${formatNum(prev)})`,
      p.id,
      'atencao',
      p.codigo,
      user,
      ts,
    );
  }

  appendAudit(db, 'CONSUMO', 'estoque', b.lote, `${p.codigo} · ${formatNum(qtd)} ${mat?.unidade ?? ''}`, user, ts, {
    refId: p.id,
  });
  return { ok: true };
}

export function minRetroOfOrder(db: ErpDatabase, order: Order): number {
  const matIds = new Set<string>();
  order.consumos.forEach((c) => matIds.add(c.materialId));
  order.itens.forEach((i) => {
    resolveOrderItemMaterials(i, db).forEach((line) => matIds.add(line.materialId));
  });
  let min = 0;
  matIds.forEach((id) => {
    const m = db.materiais.find((mat) => mat.id === id);
    if (m && m.minRetro > min) min = m.minRetro;
  });
  return min;
}

export function inspectOrder(
  db: ErpDatabase,
  orderId: string,
  data: { leitura?: number | string; checklist: boolean[]; obs?: string; aprovado: boolean },
  user = 'Sistema',
  ts = Date.now(),
): boolean {
  const p = db.pedidos.find((x) => x.id === orderId);
  if (!p || p.fase === 'cancelado' || p.fase === 'perdido' || p.fase === 'concluido') return false;
  const min = minRetroOfOrder(db, p);
  const leitura = parseDecimal(data.leitura);
  const ok = min > 0 ? leitura >= min && data.aprovado : data.aprovado;
  const obs = data.obs ?? '';

  p.inspecoes.push({
    id: uid(),
    ts,
    leitura: min > 0 ? leitura : null,
    min,
    ok,
    checklist: data.checklist,
    obs,
    user,
  });

  const det =
    (min > 0 ? `${formatNum(leitura, 0)} cd/lx/m² (mín ${min}) · ` : '') +
    (ok ? 'APROVADO' : 'REPROVADO') +
    (obs ? ` · ${obs}` : '');
  appendAudit(db, 'INSPECAO', 'pedido', p.codigo, det, user, ts, {
    refId: p.id,
    checklist: data.checklist.map((c, idx) => `${CHECK_QUAL[idx] ?? ''}: ${c ? 'ok' : 'não'}`),
  });

  p.postExecutionLockedAt = p.postExecutionLockedAt ?? ts;
  if (ok) {
    p.fase = 'expedicao';
    p.prontoEm = ts;
    p.prodEtapa = 2;
    logOrder(p, `Qualidade aprovada${min > 0 ? `: ${formatNum(leitura, 0)} cd/lx/m²` : ''}`, user, ts, 'ok');
  } else {
    p.fase = 'producao';
    p.prodEtapa = 1;
    p.retrabalhos = (p.retrabalhos || 0) + 1;
    logOrder(p, `Qualidade reprovada — volta para execução${obs ? `: ${obs}` : ''}`, user, ts, 'bad');
    addAnomaly(db, 'qualidade', 'Reprovado na qualidade', `${p.codigo} · ${det}`, p.id, 'atencao', p.codigo, user, ts);
  }
  return ok;
}

export function scheduleOrderDelivery(
  db: ErpDatabase,
  orderId: string,
  data: { tipo: DeliveryType; data: string; hora?: string; responsavel?: string; endereco?: string },
  user = 'Sistema',
  ts = Date.now(),
): void {
  const p = db.pedidos.find((x) => x.id === orderId);
  if (!p || p.fase === 'cancelado' || p.fase === 'perdido') return;
  p.postExecutionLockedAt = p.postExecutionLockedAt ?? ts;
  p.entregaTipo = data.tipo;
  p.entrega = {
    ...(p.entrega ?? { tipo: data.tipo }),
    ...data,
    status: 'agendado',
  };
  logOrder(p, `${ENTREGA_TIPOS[data.tipo]} agendada: ${data.data} ${data.hora ?? ''} · ${data.responsavel ?? ''}`, user, ts);
  appendAudit(db, 'AGENDAR', 'pedido', p.codigo, `${ENTREGA_TIPOS[data.tipo]} em ${data.data}`, user, ts, { refId: p.id });
}

export const MIN_EVIDENCE_JUSTIFICATION_LEN = 10;
export const MIN_AUTHORIZER_DOC_LEN = 5;

export interface MandatoryEvidenceInput {
  nfNumero?: string | undefined;
  nfStatus?: 'conferida' | 'divergente' | 'dispensada' | undefined;
  hasNfAttachment?: boolean | undefined;
  hasSignedOs?: boolean | undefined;
  justificativa?: string | undefined;
  autorizadorDoc?: string | undefined;
  mode: 'compra' | 'pedido';
}

export type MandatoryEvidenceResult =
  | {
      ok: true;
      kind: 'nf' | 'os_assinada' | 'excecao_autorizada';
      note: string;
    }
  | {
      ok: false;
      error: string;
    };

/** Valida obrigatoriedade de NF, OS assinada pelo comprador ou exceção com justificativa e doc. do autorizador. */
export function validateMandatoryFiscalOrSignedEvidence(
  input: MandatoryEvidenceInput,
): MandatoryEvidenceResult {
  const cleanNf = (input.nfNumero ?? '').trim();
  const validNf = cleanNf.length >= 1 && (input.mode === 'compra' || input.nfStatus !== 'dispensada');
  if (validNf) {
    return {
      ok: true,
      kind: 'nf',
      note: input.hasNfAttachment
        ? `NF ${cleanNf} vinculada com arquivo XML/PDF/foto anexado.`
        : `NF ${cleanNf} vinculada.`,
    };
  }
  if (input.hasSignedOs === true) {
    return {
      ok: true,
      kind: 'os_assinada',
      note:
        input.mode === 'compra'
          ? 'OS / recibo assinado anexado como comprovante.'
          : 'OS assinada pelo comprador anexada como comprovante.',
    };
  }
  const cleanJust = (input.justificativa ?? '').trim();
  const cleanDoc = (input.autorizadorDoc ?? '').trim();
  const justOk = cleanJust.length >= MIN_EVIDENCE_JUSTIFICATION_LEN;
  const docOk = cleanDoc.length >= MIN_AUTHORIZER_DOC_LEN;
  if (justOk && docOk) {
    return {
      ok: true,
      kind: 'excecao_autorizada',
      note: `Exceção sem NF autorizada (doc. autorizador ${cleanDoc}).`,
    };
  }
  if (cleanJust.length > 0 || cleanDoc.length > 0) {
    const missing: string[] = [];
    if (!justOk) {
      missing.push(`justificativa com pelo menos ${MIN_EVIDENCE_JUSTIFICATION_LEN} caracteres`);
    }
    if (!docOk) {
      missing.push(`documento do autorizador com pelo menos ${MIN_AUTHORIZER_DOC_LEN} caracteres (CPF/CNPJ/RG/matrícula)`);
    }
    return { ok: false, error: `Exceção sem NF incompleta: informe ${missing.join(' e ')}.` };
  }
  const targetLabel = input.mode === 'compra' ? 'finalizar o recebimento' : 'concluir a entrega';
  return {
    ok: false,
    error: `Para ${targetLabel}, informe a Nota Fiscal, anexe a OS assinada pelo comprador ou preencha justificativa (>= ${MIN_EVIDENCE_JUSTIFICATION_LEN} caracteres) e documento do autorizador (>= ${MIN_AUTHORIZER_DOC_LEN} caracteres).`,
  };
}

/** Resume o status de comprovação fiscal / OS assinada para exibição em badges na UI. */
export function getOrderEvidenceStatus(
  order: Pick<
    Order,
    'nf' | 'arquivos' | 'osAssinadaAnexoId' | 'osAssinadaPor' | 'semNotaJustificativa' | 'semNotaAutorizadorDoc'
  >,
): { kind: 'nf' | 'os_assinada' | 'excecao_autorizada' | 'pendente'; label: string } {
  if (order.nf && order.nf.numero.trim().length > 0 && order.nf.status !== 'dispensada') {
    return { kind: 'nf', label: `NF vinculada · ${order.nf.numero.trim()}` };
  }
  const hasSignedFile =
    Boolean(order.osAssinadaAnexoId) || Boolean(order.arquivos?.some((a) => a.categoria === 'os_assinada'));
  if (hasSignedFile) {
    return {
      kind: 'os_assinada',
      label: order.osAssinadaPor?.trim() ? `OS assinada · ${order.osAssinadaPor.trim()}` : 'OS assinada',
    };
  }
  if (
    (order.semNotaJustificativa ?? '').trim().length >= MIN_EVIDENCE_JUSTIFICATION_LEN &&
    (order.semNotaAutorizadorDoc ?? '').trim().length >= MIN_AUTHORIZER_DOC_LEN
  ) {
    return {
      kind: 'excecao_autorizada',
      label: `Exceção autorizada · Doc. ${order.semNotaAutorizadorDoc?.trim() ?? ''}`,
    };
  }
  return { kind: 'pendente', label: 'Pendente evidência' };
}

/** Resume o status de comprovação fiscal / recibo assinado de uma ordem de compra. */
export function getPurchaseEvidenceStatus(
  purchase: Pick<
    PurchaseOrder,
    'nf' | 'anexoNf' | 'osAssinadaAnexo' | 'osAssinadaAnexoId' | 'semNotaJustificativa' | 'semNotaAutorizadorDoc'
  >,
): { kind: 'nf' | 'os_assinada' | 'excecao_autorizada' | 'pendente'; label: string } {
  if (purchase.nf.trim().length > 0) {
    return {
      kind: 'nf',
      label: purchase.anexoNf ? `NF ${purchase.nf.trim()} · Anexo` : `NF ${purchase.nf.trim()}`,
    };
  }
  if (purchase.osAssinadaAnexo || purchase.osAssinadaAnexoId) {
    return { kind: 'os_assinada', label: 'OS / Recibo assinado' };
  }
  if (
    (purchase.semNotaJustificativa ?? '').trim().length >= MIN_EVIDENCE_JUSTIFICATION_LEN &&
    (purchase.semNotaAutorizadorDoc ?? '').trim().length >= MIN_AUTHORIZER_DOC_LEN
  ) {
    return {
      kind: 'excecao_autorizada',
      label: `Sem NF · Doc. autorizador ${purchase.semNotaAutorizadorDoc?.trim() ?? ''}`,
    };
  }
  return { kind: 'pendente', label: 'Pendente evidência' };
}

export interface ConcludeOrderData {
  recebedor: string;
  recebedorDoc?: string;
  checklist: boolean[];
  obs?: string;
  exigirEvidencia?: boolean;
  hasSignedOs?: boolean;
  osAssinadaPor?: string;
  osAssinadaAnexoId?: string;
  semNotaJustificativa?: string;
  semNotaAutorizadorDoc?: string;
}

export function concludeOrder(
  db: ErpDatabase,
  orderId: string,
  data: ConcludeOrderData,
  user = 'Sistema',
  ts = Date.now(),
): { ok: true } | { ok: false; error: string } {
  const p = db.pedidos.find((x) => x.id === orderId);
  if (!p) return { ok: false, error: 'Pedido não encontrado.' };
  if (p.fase === 'cancelado' || p.fase === 'perdido' || p.fase === 'orcamento') {
    return { ok: false, error: 'Pedido não pode ser concluído nesta etapa.' };
  }

  const hasSignedOs =
    data.hasSignedOs === true ||
    Boolean(data.osAssinadaAnexoId?.trim()) ||
    Boolean(p.osAssinadaAnexoId) ||
    Boolean(p.arquivos?.some((a) => a.categoria === 'os_assinada'));
  const ev = validateMandatoryFiscalOrSignedEvidence({
    mode: 'pedido',
    nfNumero: p.nf?.numero,
    nfStatus: p.nf?.status,
    hasNfAttachment: Boolean(p.nf?.anexoNf),
    hasSignedOs,
    justificativa: data.semNotaJustificativa,
    autorizadorDoc: data.semNotaAutorizadorDoc,
  });
  if (data.exigirEvidencia === true && !ev.ok) {
    return { ok: false, error: ev.error };
  }

  const cleanJust = (data.semNotaJustificativa ?? '').trim();
  const cleanDoc = (data.semNotaAutorizadorDoc ?? '').trim();
  const isException = ev.ok && ev.kind === 'excecao_autorizada';
  const isSignedOs = ev.ok && ev.kind === 'os_assinada';
  if (isSignedOs) {
    const signedBy = (data.osAssinadaPor ?? data.recebedor).trim();
    if (signedBy) p.osAssinadaPor = signedBy;
    const matchedAnexo =
      data.osAssinadaAnexoId?.trim() || p.arquivos?.find((a) => a.categoria === 'os_assinada')?.id;
    if (matchedAnexo) p.osAssinadaAnexoId = matchedAnexo;
  } else if (isException) {
    p.semNotaJustificativa = cleanJust;
    p.semNotaAutorizadorDoc = cleanDoc;
    p.semNotaAutorizadoEm = ts;
  }

  p.postExecutionLockedAt = p.postExecutionLockedAt ?? ts;
  p.entrega = {
    ...(p.entrega ?? { tipo: p.entregaTipo }),
    recebedor: data.recebedor,
    ...(data.recebedorDoc !== undefined ? { recebedorDoc: data.recebedorDoc } : {}),
    checklist: data.checklist,
    ...(data.obs !== undefined ? { obs: data.obs } : {}),
    status: 'concluido',
    concluidoEm: ts,
  };
  p.fase = 'concluido';
  p.concluidoEm = ts;
  p.pausado = null;

  // Teto absoluto de garantia: máximo de 3 meses (90 dias) para qualquer serviço
  const rawMonths = db.config.garantiaPadrao || MAX_WARRANTY_MONTHS;
  const meses = Math.min(MAX_WARRANTY_MONTHS, Math.max(1, Math.round(rawMonths)));
  const diasGarantia = Math.min(MAX_WARRANTY_DAYS, meses * 30);
  const emissaoIso = isoDate(new Date(ts));
  p.garantiaMeses = meses;
  p.garantiaAnos = round2(meses / 12);
  p.garantiaAte = addDaysIso(emissaoIso, diasGarantia);

  if (isException) {
    addAnomaly(
      db,
      'ENTREGA_SEM_NF',
      'Entrega concluída sem NF',
      `${p.codigo}: ${cleanJust} · Autorizador doc. ${cleanDoc}`,
      p.id,
      'atencao',
      p.codigo,
      user,
      ts,
    );
  }

  const evidenceSuffix = isException
    ? ` · Exceção sem NF (doc. autorizador ${cleanDoc})`
    : isSignedOs
      ? ' · OS assinada anexada'
      : '';
  logOrder(
    p,
    `${ENTREGA_TIPOS[p.entrega.tipo]} concluída · recebido por ${data.recebedor || '—'} · garantia ${meses} ${meses === 1 ? 'mês' : 'meses'}${evidenceSuffix}`,
    user,
    ts,
    'ok',
  );
  appendAudit(
    db,
    'CONCLUIR',
    'pedido',
    p.codigo,
    `Recebedor ${data.recebedor || '—'} · garantia ${meses} meses (até ${p.garantiaAte})${evidenceSuffix}`,
    user,
    ts,
    {
      refId: p.id,
      ...(isException
        ? { semNota: true, justificativa: cleanJust, autorizadorDoc: cleanDoc }
        : isSignedOs && p.osAssinadaAnexoId
          ? { osAssinadaAnexoId: p.osAssinadaAnexoId }
          : {}),
    },
  );
  return { ok: true };
}

export function loseOrder(
  db: ErpDatabase,
  orderId: string,
  motivo: string,
  user = 'Sistema',
  ts = Date.now(),
): void {
  const p = db.pedidos.find((x) => x.id === orderId);
  if (!p || p.fase !== 'orcamento' || p.postExecutionLockedAt) return;
  p.fase = 'perdido';
  p.perdidoMotivo = motivo;
  p.pausado = null;
  logOrder(p, `Orçamento perdido — ${motivo}`, user, ts, 'bad');
  appendAudit(db, 'PERDIDO', 'pedido', p.codigo, motivo, user, ts, { refId: p.id });
}

export function parkOrder(
  db: ErpDatabase,
  orderId: string,
  motivo: string,
  user = 'Sistema',
  ts = Date.now(),
): void {
  const p = db.pedidos.find((x) => x.id === orderId);
  if (!p || p.fase !== 'orcamento') return;
  p.parado = { ts, motivo };
  logOrder(p, `Movido para não avançados${motivo ? ` — ${motivo}` : ''}`, user, ts, 'bad');
  appendAudit(db, 'PARAR', 'pedido', p.codigo, motivo || 'Aguardando cliente', user, ts, { refId: p.id });
}

export function reviveOrder(
  db: ErpDatabase,
  orderId: string,
  user = 'Sistema',
  ts = Date.now(),
): { ok: true } | { ok: false; error: string } {
  const p = db.pedidos.find((x) => x.id === orderId);
  if (!p) return { ok: false, error: 'Pedido não encontrado' };
  if (p.postExecutionLockedAt) {
    return {
      ok: false,
      error: 'Pedido já avançou para Qualidade/Entrega e não pode retornar para orçamento.',
    };
  }
  const physicalConsumptions = p.consumos.filter((c) => c.origem !== 'deficit_provisorio');
  if (physicalConsumptions.length > 0 || (p.estoqueDescontadoEm && p.consumos.some((c) => c.origem !== 'deficit_provisorio'))) {
    return {
      ok: false,
      error: 'Já existe material/cor consumido neste pedido. Ele não pode voltar para orçamento.',
    };
  }
  reduceOrCancelOrderDeficits(db, p.id, { reason: 'Orçamento reativado' }, user, ts);
  const de = p.parado ? 'não avançados' : formatOrderPhase(p.fase);
  p.fase = 'orcamento';
  p.parado = null;
  p.totalCents = null;
  p.prazo = null;
  p.aprovadoEm = null;
  p.pausado = null;
  p.estoqueDescontadoEm = null;
  delete p.autorizador;
  p.validade = addDaysIso(todayIso(), db.config.validadeOrc);
  p.enviado = false;
  logOrder(p, 'Orçamento reativado — liberado para edição completa', user, ts);
  appendAudit(db, 'REATIVAR', 'pedido', p.codigo, `de ${de}`, user, ts, { refId: p.id });
  return { ok: true };
}

export interface ReceivePurchasePayload {
  nf?: string;
  anexoNf?: InvoiceAttachmentMeta;
  osAssinadaAnexo?: InvoiceAttachmentMeta;
  osAssinadaPor?: string;
  osAssinadaAnexoId?: string;
  semNotaJustificativa?: string;
  semNotaAutorizadorDoc?: string;
  exigirEvidencia?: boolean;
  itens: Array<{ qtd: number; conforme: boolean; obs?: string; lote?: string; validade?: string }>;
}

export function receivePurchaseOrder(
  db: ErpDatabase,
  purchaseId: string,
  payload: ReceivePurchasePayload,
  user = 'Sistema',
  ts = Date.now(),
): { ok: true } | { ok: false; error: string } {
  const c = db.compras.find((x) => x.id === purchaseId);
  if (!c) return { ok: false, error: 'Ordem de compra não encontrada.' };
  if (c.status === 'recebido') return { ok: false, error: 'Ordem de compra já recebida.' };
  if (c.status === 'cancelado') return { ok: false, error: 'Ordem de compra cancelada não pode ser recebida.' };

  const effectiveNf = (payload.nf ?? c.nf).trim();
  const hasSignedOs = Boolean(
    payload.osAssinadaAnexo || payload.osAssinadaAnexoId || c.osAssinadaAnexo || c.osAssinadaAnexoId,
  );
  const ev = validateMandatoryFiscalOrSignedEvidence({
    mode: 'compra',
    nfNumero: effectiveNf,
    hasNfAttachment: Boolean(payload.anexoNf || c.anexoNf),
    hasSignedOs,
    justificativa: payload.semNotaJustificativa,
    autorizadorDoc: payload.semNotaAutorizadorDoc,
  });
  if (payload.exigirEvidencia === true && !ev.ok) {
    return { ok: false, error: ev.error };
  }

  const cleanJust = (payload.semNotaJustificativa ?? '').trim();
  const cleanDoc = (payload.semNotaAutorizadorDoc ?? '').trim();
  const isException = ev.ok && ev.kind === 'excecao_autorizada';
  const isSignedOs = ev.ok && ev.kind === 'os_assinada';

  const dbBackup = JSON.stringify(db);
  c.status = 'recebido';
  c.recebidoEm = ts;
  c.nf = effectiveNf;
  if (payload.anexoNf) c.anexoNf = payload.anexoNf;
  if (payload.osAssinadaAnexo) {
    c.osAssinadaAnexo = payload.osAssinadaAnexo;
    c.osAssinadaAnexoId = payload.osAssinadaAnexoId ?? payload.osAssinadaAnexo.id;
  } else if (payload.osAssinadaAnexoId) {
    c.osAssinadaAnexoId = payload.osAssinadaAnexoId;
  }
  if (payload.osAssinadaPor?.trim()) c.osAssinadaPor = payload.osAssinadaPor.trim();
  if (isException) {
    c.semNotaJustificativa = cleanJust;
    c.semNotaAutorizadorDoc = cleanDoc;
    c.semNotaAutorizadoEm = ts;
  }
  const evLabel = c.nf
    ? `NF ${c.nf}`
    : isSignedOs
      ? 'OS/Recibo assinado'
      : isException
        ? `Sem NF · Doc. ${cleanDoc}`
        : '—';
  let totalCents = 0;
  const div: string[] = [];

  for (let idx = 0; idx < c.itens.length; idx++) {
    const it = c.itens[idx];
    if (!it) continue;
    const r = payload.itens[idx] ?? { qtd: 0, conforme: false };
    const rec = parseDecimal(r.qtd);
    it.recebido = rec;
    it.conforme = r.conforme;
    it.obsRec = r.obs ?? '';
    totalCents += Math.round(rec * it.custoUnitCents);

    if (rec !== it.qtd) div.push(`${it.descricao}: pedido ${formatNum(it.qtd)} · recebido ${formatNum(rec)}`);
    if (!r.conforme && rec > 0) div.push(`${it.descricao}: não conforme${r.obs ? ` (${r.obs})` : ''}`);
    if (rec <= 0) continue;

    if (it.tipo === 'insumo' && it.materialId) {
      const m = db.materiais.find((mat) => mat.id === it.materialId);
      const effectiveChave = payload.anexoNf?.chaveAcesso ?? c.anexoNf?.chaveAcesso;
      const lotRes = registerCoilLotInDb(
        db,
        {
          materialId: it.materialId,
          qtdIni: rec,
          largura: it.largura || m?.largura || 0,
          custoCents: it.custoUnitCents,
          valorPagoCents: Math.round(rec * it.custoUnitCents),
          loteFab: (r.lote ?? '').trim().toUpperCase(),
          nf: c.nf,
          ...(payload.anexoNf ? { anexoNf: payload.anexoNf } : {}),
          ...(effectiveChave ? { chaveNfe: effectiveChave } : {}),
          compraId: c.id,
          allowDuplicateNfAuthorized: true,
          validade: r.validade || addDaysIso(isoDate(new Date(ts)), 730),
          fornecedorId: c.fornecedorId,
          updateMaterialCost: true,
          refObs: `Compra ${c.codigo} · ${evLabel}`,
        },
        user,
        ts,
      );
      if (!lotRes.ok) {
        Object.assign(db, JSON.parse(dbBackup) as ErpDatabase);
        return { ok: false, error: `Falha ao dar entrada no lote (${it.descricao}): ${lotRes.error}` };
      }
    } else if (it.tipo !== 'insumo') {
      const count = Math.min(50, Math.max(1, Math.round(rec)));
      for (let i = 0; i < count; i++) {
        const asset = {
          id: uid(),
          codigo: '',
          nome: it.descricao,
          tipo: it.tipo,
          marca: it.marca ?? '',
          modelo: '',
          serie: '',
          local: 'Almoxarifado',
          valorCents: it.custoUnitCents,
          aquisicao: isoDate(new Date(ts)),
          fornecedorId: c.fornecedorId,
          estado: 'disponivel' as const,
          responsavel: '',
          proxManutencao: '',
        };
        takeSeriesNumber(db, 'pat', asset, user, ts);
        db.ativos.push(asset);
        db.movAtivos.push({
          id: uid(),
          ativoId: asset.id,
          tipo: 'entrada',
          ts,
          user,
          obs: `${c.codigo} · ${evLabel}`,
        });
      }
    }
  }

  c.totalRecebidoCents = totalCents;
  c.divergencias = div;

  if (totalCents > 0) {
    const fornName = db.fornecedores.find((f) => f.id === c.fornecedorId)?.nome ?? '—';
    const hasEquip = c.itens.some((i) => i.tipo !== 'insumo');
    const fin = {
      id: uid(),
      codigo: '',
      tipo: 'pagar' as const,
      descricao: `${c.codigo} · ${fornName}`,
      categoria: hasEquip ? 'Ferramentas e equipamentos' : 'Matéria-prima / Insumos',
      sub: hasEquip ? 'Aquisição' : 'Insumos de produção',
      valorCents: totalCents,
      vencimento: addDaysIso(isoDate(new Date(ts)), c.prazoPgto || 28),
      pago: false,
      ref: c.id,
      refCodigo: c.codigo,
      fornecedorId: c.fornecedorId,
      documento: c.nf ? `NF ${c.nf}` : isSignedOs ? 'OS assinada' : isException ? `Sem NF · Doc ${cleanDoc}` : '',
      criado: ts,
    };
    takeSeriesNumber(db, 'fin', fin, user, ts);
    db.financeiro.push(fin);
  }

  if (isException) {
    addAnomaly(
      db,
      'COMPRA_SEM_NF',
      'Compra recebida sem NF',
      `${c.codigo}: ${cleanJust} · Autorizador doc. ${cleanDoc}`,
      c.id,
      'atencao',
      c.codigo,
      user,
      ts,
    );
  }
  if (div.length > 0) {
    addAnomaly(db, 'compra', 'Divergência no recebimento', `${c.codigo}: ${div.join(' · ')}`, c.id, 'atencao', c.codigo, user, ts);
  }
  const auditDetail = isException
    ? `Sem NF (doc. autorizador ${cleanDoc}) · ${formatBrl(totalCents)} · ${cleanJust}`
    : isSignedOs
      ? `OS/Recibo assinado · ${formatBrl(totalCents)}`
      : `NF ${c.nf || '—'} · ${formatBrl(totalCents)}`;
  appendAudit(db, 'RECEBER', 'compra', c.codigo, auditDetail, user, ts, {
    refId: c.id,
    ...(isException
      ? { semNota: true, justificativa: cleanJust, autorizadorDoc: cleanDoc }
      : isSignedOs && c.osAssinadaAnexoId
        ? { osAssinadaAnexoId: c.osAssinadaAnexoId }
        : {}),
  });
  return { ok: true };
}

export function settleFinancialEntry(
  db: ErpDatabase,
  entryId: string,
  data: string,
  forma: string,
  user = 'Sistema',
  ts = Date.now(),
  proofRef = '',
): { ok: true } | { ok: false; error: string } {
  const f = db.financeiro.find((x) => x.id === entryId);
  if (!f) return { ok: false, error: 'Lançamento não encontrado.' };
  if (f.cancelado) return { ok: false, error: 'Lançamento cancelado não pode ser baixado.' };
  if (f.pago) return { ok: false, error: 'Lançamento já está baixado.' };
  if (f.tipo === 'receber' && !isOrderApprovedForPayment(db, f.ref)) {
    return {
      ok: false,
      error: 'Pagamento bloqueado: recebimentos exigem orçamento aprovado ou OS estabelecida.',
    };
  }

  const proofCheck = validateSettlementProof(forma, proofRef, db, {
    ...(f.ref ? { orderId: f.ref } : {}),
    isReceivable: f.tipo === 'receber',
    excludeEntryIds: new Set([f.id]),
  });
  if (!proofCheck.ok) {
    return { ok: false, error: proofCheck.error };
  }

  f.pago = true;
  f.pagoEm = data;
  f.forma = forma;
  f.verificadoEm = ts;
  if (proofCheck.normalizedRef) {
    f.verificacaoRef = proofCheck.normalizedRef;
    f.documento = proofCheck.normalizedRef;
  }
  takeSeriesNumber(db, 'rec', f, user, ts);
  appendAudit(
    db,
    'BAIXA',
    'financeiro',
    f.codigo,
    `${formatBrl(f.valorCents)} · ${forma} · ${f.recibo ?? ''}${proofCheck.normalizedRef ? ` · ${proofCheck.normalizedRef}` : ''}`,
    user,
    ts,
    { refId: f.id, ...(proofCheck.normalizedRef ? { comprovante: proofCheck.normalizedRef } : {}) },
  );
  return { ok: true };
}

export function reverseFinancialEntry(
  db: ErpDatabase,
  entryId: string,
  user = 'Sistema',
  ts = Date.now(),
): void {
  const f = db.financeiro.find((x) => x.id === entryId);
  if (!f || !f.pago) return;
  f.pago = false;
  f.pagoEm = null;
  delete f.verificadoEm;
  delete f.verificacaoRef;
  (f as unknown as Record<string, unknown>).updatedAt = ts;
  addAnomaly(db, 'estorno', 'Estorno de baixa', `${f.codigo} · ${f.descricao} · ${formatBrl(f.valorCents)}`, f.ref ?? '', 'atencao', f.codigo, user, ts);
  appendAudit(db, 'ESTORNO', 'financeiro', f.codigo, formatBrl(f.valorCents), user, ts, { refId: f.id });
}

export const FINANCIAL_CANCEL_REASONS: ReadonlyArray<{
  readonly id: FinancialCancelReason;
  readonly label: string;
}> = [
  { id: 'erro_lancamento', label: 'Erro de lançamento' },
  { id: 'duplicidade', label: 'Lançamento duplicado' },
  { id: 'desistencia_cliente', label: 'Desistência do cliente' },
  { id: 'renegociacao', label: 'Renegociação / troca de condição' },
  { id: 'substituicao_nf', label: 'Substituição de NF / documento' },
  { id: 'estorno_pagamento', label: 'Estorno de pagamento' },
  { id: 'ajuste_administrativo', label: 'Ajuste administrativo autorizado' },
  { id: 'outro', label: 'Outro motivo (detalhar)' },
];

export interface CancelFinancialEntryOptions {
  motivoTipo?: FinancialCancelReason;
  estornoRef?: string;
  adminOverride?: boolean;
  adminOverrideJustificativa?: string;
}

export function cancelFinancialEntry(
  db: ErpDatabase,
  entryId: string,
  motivo: string,
  user = 'Sistema',
  ts = Date.now(),
  opts: CancelFinancialEntryOptions = {},
): { ok: true; alreadyCanceled?: boolean } | { ok: false; error: string } {
  const f = db.financeiro.find((x) => x.id === entryId);
  if (!f) return { ok: false, error: 'Lançamento não encontrado.' };
  if (f.cancelado) return { ok: true, alreadyCanceled: true };

  const reasonText = motivo.trim();
  if (reasonText.length < 3) {
    return { ok: false, error: 'Informe o motivo do cancelamento (mínimo 3 caracteres).' };
  }

  const estornoRef = (opts.estornoRef ?? '').trim();
  const hasLinkedEstorno = estornoRef.length >= 3;
  const overrideJust = (opts.adminOverrideJustificativa ?? '').trim();
  const hasAdminOverride = opts.adminOverride === true && overrideJust.length >= 5;

  if (f.pago && !hasLinkedEstorno && !hasAdminOverride) {
    return {
      ok: false,
      error:
        'Título já pago exige referência de estorno vinculada (estorne a baixa primeiro) ou override administrativo justificado.',
    };
  }

  const reasonLabel = opts.motivoTipo
    ? (FINANCIAL_CANCEL_REASONS.find((r) => r.id === opts.motivoTipo)?.label ?? opts.motivoTipo)
    : '';
  const combinedReason = reasonLabel ? `[${reasonLabel}] ${reasonText}` : reasonText;

  f.cancelado = true;
  f.canceladoEm = ts;
  f.motivoCancel = combinedReason;
  if (opts.motivoTipo) f.motivoCancelTipo = opts.motivoTipo;
  if (hasLinkedEstorno) f.estornoRef = estornoRef;
  if (f.pago && hasAdminOverride) {
    f.cancelAdminOverride = true;
    f.cancelAdminOverrideJustificativa = overrideJust;
    addAnomaly(
      db,
      'cancelamento_pos_pagamento',
      'Cancelamento pós-pagamento com override ADM',
      `${f.codigo} · ${formatBrl(f.valorCents)} · ${combinedReason} · Just.: ${overrideJust}`,
      f.ref ?? f.id,
      'critico',
      f.codigo,
      user,
      ts,
    );
  }

  appendAudit(
    db,
    'CANCELAR',
    'financeiro',
    f.codigo,
    `${formatBrl(f.valorCents)} · ${combinedReason}${
      f.pago
        ? hasLinkedEstorno
          ? ` · Estorno ref.: ${estornoRef}`
          : ` · Override ADM: ${overrideJust}`
        : ''
    }`,
    user,
    ts,
    {
      refId: f.id,
      valorCents: f.valorCents,
      ...(opts.motivoTipo ? { motivoTipo: opts.motivoTipo } : {}),
      ...(f.pago ? { estavaPago: true } : {}),
      ...(hasLinkedEstorno ? { estornoRef, pagoSemEstorno: false } : {}),
      ...(f.pago && hasAdminOverride
        ? {
            adminOverride: true,
            adminOverrideJustificativa: overrideJust,
            pagoSemEstorno: !hasLinkedEstorno,
          }
        : {}),
    },
  );
  return { ok: true };
}

/** Altera condição/forma de pagamento de pedido aprovado SOMENTE mediante autorização com senha mestra/ADM e antes de Qualidade/Entrega. */
export function changeOrderPaymentMethod(
  db: ErpDatabase,
  orderId: string,
  nextCondicao: PaymentConditionKey,
  nextFormaPagamento: string,
  masterAuthorized: boolean,
  user = 'Sistema',
  ts = Date.now(),
  opts: { modalidade?: PaymentModality; parcelasTotal?: number } = {},
): { ok: true } | { ok: false; error: string } {
  const p = db.pedidos.find((x) => x.id === orderId);
  if (!p) return { ok: false, error: 'Pedido não encontrado.' };
  if (p.fase === 'cancelado' || p.fase === 'perdido') {
    return { ok: false, error: 'Pedidos cancelados ou recusados não podem ter a forma de pagamento alterada.' };
  }
  if (p.postExecutionLockedAt) {
    return { ok: false, error: 'Alteração de forma de pagamento bloqueada após saída da Execução (Qualidade/Entrega).' };
  }
  if (p.fase !== 'orcamento' && !masterAuthorized) {
    return { ok: false, error: 'Alteração de forma de pagamento após aprovação exige Senha Mestra.' };
  }
  const openReceivables = db.financeiro.filter((f) => f.ref === p.id && f.tipo === 'receber' && !f.cancelado);
  const paidCents = openReceivables.filter((f) => f.pago).reduce((acc, f) => acc + f.valorCents, 0);
  const orderTotal = p.totalCents ?? calcOrderTotals(p, db).totalCents;
  const remainingCents = Math.max(0, orderTotal - paidCents);

  const isAvistaForma = AVISTA_FORMAS.has(nextFormaPagamento);
  const condParcCount = Object.hasOwn(CONDICOES, nextCondicao) ? CONDICOES[nextCondicao].parc.length : 1;
  const nextModalidade: PaymentModality =
    opts.modalidade ??
    (opts.parcelasTotal && opts.parcelasTotal > 1
      ? 'parcelado'
      : nextCondicao === 'avista' || (condParcCount <= 1 && isAvistaForma)
        ? 'avista'
        : 'parcelado');
  const nextParcelasCount =
    nextModalidade === 'avista'
      ? 1
      : opts.parcelasTotal && opts.parcelasTotal > 1
        ? Math.min(12, Math.round(opts.parcelasTotal))
        : condParcCount;

  p.condicao = nextCondicao;
  p.formaPagamento = nextFormaPagamento;
  p.modalidade = nextModalidade;
  p.parcelasTotal = nextParcelasCount;

  if (p.fase !== 'orcamento' && remainingCents > 0) {
    openReceivables.filter((f) => !f.pago).forEach((f) => {
      f.cancelado = true;
      f.canceladoEm = ts;
      f.motivoCancel = 'Alteração autorizada de forma de pagamento';
    });
    const baseIso = isoDate(new Date(ts));
    const parcels =
      opts.parcelasTotal || opts.modalidade
        ? splitInstallments(remainingCents, { modalidade: nextModalidade, parcelasTotal: nextParcelasCount })
        : splitInstallments(remainingCents, nextCondicao);
    parcels.forEach((x, idx) => {
      const isAvista = nextModalidade === 'avista' || parcels.length <= 1;
      const entry = {
        id: uid(),
        codigo: '',
        tipo: 'receber' as const,
        descricao: isAvista
          ? `${p.ov ?? p.codigo} · À vista (${nextFormaPagamento})`
          : `${p.ov ?? p.codigo} · parcela ${idx + 1} de ${parcels.length} (${nextFormaPagamento})`,
        categoria: 'Receita de vendas/serviços',
        sub: 'Pedidos',
        valorCents: x.valorCents,
        vencimento: addDaysIso(baseIso, x.dias),
        pago: false,
        modalidade: nextModalidade,
        parcelaIndice: idx + 1,
        parcelasTotal: parcels.length,
        origem: 'principal' as const,
        ref: p.id,
        refCodigo: p.ov ?? p.codigo,
        clienteId: p.clienteId,
        criado: ts,
      };
      takeSeriesNumber(db, 'fin', entry, user, ts);
      db.financeiro.push(entry);
    });
  }

  logOrder(p, `Forma de pagamento alterada: ${CONDICOES[nextCondicao].nome} (${nextFormaPagamento})`, user, ts);
  appendAudit(db, 'PAGAMENTO_ALTERADO', 'pedido', p.codigo, `${CONDICOES[nextCondicao].nome} · ${nextFormaPagamento}`, user, ts, {
    refId: p.id,
  });
  return { ok: true };
}

/** Realiza baixa verificada de recebimento Pix ou Cartão impedindo comprovantes sintéticos ou duplicados. */
export function autoSettleOrderPayment(
  db: ErpDatabase,
  orderId: string,
  forma: string,
  proofRef = '',
  user = 'Sistema',
  ts = Date.now(),
  entryId?: string,
): { ok: true; settledCount: number; settledCents: number } | { ok: false; error: string } {
  const p = db.pedidos.find((x) => x.id === orderId);
  if (!p) return { ok: false, error: 'Pedido não encontrado.' };
  if (p.fase === 'orcamento' || p.fase === 'cancelado' || p.fase === 'perdido') {
    return { ok: false, error: 'Aprove o orçamento antes de registrar pagamentos via Pix ou Cartão.' };
  }

  const allReceivables = db.financeiro.filter((f) => f.ref === p.id && f.tipo === 'receber' && !f.cancelado);
  const unpaid = entryId
    ? allReceivables.filter((f) => f.id === entryId && !f.pago)
    : allReceivables.filter((f) => !f.pago);

  if (unpaid.length === 0) {
    return { ok: false, error: 'Pagamento já executado para este pedido ou parcela.' };
  }

  const proofCheck = validateSettlementProof(forma, proofRef, db, {
    orderId: p.id,
    isReceivable: true,
    excludeEntryIds: new Set(unpaid.map((u) => u.id)),
  });
  if (!proofCheck.ok) {
    return { ok: false, error: proofCheck.error };
  }

  const paidDate = isoDate(new Date(ts));
  let settledCents = 0;
  for (const item of unpaid) {
    item.pago = true;
    item.pagoEm = paidDate;
    item.forma = forma;
    item.verificadoEm = ts;
    if (proofCheck.normalizedRef) {
      item.verificacaoRef = proofCheck.normalizedRef;
      item.documento = proofCheck.normalizedRef;
    }
    takeSeriesNumber(db, 'rec', item, user, ts);
    settledCents += item.valorCents;
    appendAudit(
      db,
      'BAIXA_AUTOMATICA',
      'financeiro',
      item.codigo,
      `Pagamento ${forma} confirmado (${formatBrl(item.valorCents)}) · ${item.recibo ?? ''} · ${proofCheck.normalizedRef}`,
      user,
      ts,
      { refId: p.id, comprovante: proofCheck.normalizedRef },
    );
  }

  logOrder(p, `Pagamento verificado via ${forma} · ${formatBrl(settledCents)}`, user, ts, 'ok');
  return { ok: true, settledCount: unpaid.length, settledCents };
}

/** Atualiza prazo combinado e expectativa de entrega com histórico auditado. */
export function updateOrderDates(
  db: ErpDatabase,
  orderId: string,
  prazo: string,
  expectativaEntrega: string | null,
  motivo = 'Prazo ajustado',
  user = 'Sistema',
  ts = Date.now(),
): { ok: true } | { ok: false; error: string } {
  const p = db.pedidos.find((x) => x.id === orderId);
  if (!p) return { ok: false, error: 'Pedido não encontrado.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(prazo)) {
    return { ok: false, error: 'Informe uma data válida para o prazo combinado.' };
  }
  p.prazo = prazo;
  p.expectativaEntrega = expectativaEntrega && /^\d{4}-\d{2}-\d{2}$/.test(expectativaEntrega) ? expectativaEntrega : null;
  const reason = motivo.trim() || 'Atualização de prazo de entrega';
  logOrder(p, `Prazo combinado atualizado para ${formatDateBr(prazo)}${p.expectativaEntrega ? ` · exp. ${formatDateBr(p.expectativaEntrega)}` : ''} — ${reason}`, user, ts);
  appendAudit(db, 'PRAZO', 'pedido', p.codigo, `Combinado ${formatDateBr(prazo)} · ${reason}`, user, ts, { refId: p.id });
  return { ok: true };
}

/** Estorna parcelas pagas vinculadas ao pedido e realiza o cancelamento com integridade contábil. */
export function cancelOrderWithReversal(
  db: ErpDatabase,
  orderId: string,
  motivo: string,
  user = 'Sistema',
  ts = Date.now(),
): { ok: true; reversedCents: number } | { ok: false; error: string } {
  const p = db.pedidos.find((x) => x.id === orderId);
  if (!p) return { ok: false, error: 'Pedido não encontrado.' };
  const paid = db.financeiro.filter((f) => f.ref === p.id && !f.cancelado && f.pago);
  let reversedCents = 0;
  for (const entry of paid) {
    reversedCents += entry.valorCents;
    reverseFinancialEntry(db, entry.id, user, ts);
  }
  const res = cancelOrder(db, orderId, motivo, user, ts);
  if (!res.ok) return res;
  return { ok: true, reversedCents };
}
