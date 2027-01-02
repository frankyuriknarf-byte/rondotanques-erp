import { ADHESIVE_MATERIAL_CLASSES, CONDICOES, MIN_MATERIAL_STOCK_METERS } from './constants.js';
import { daysSinceTs, daysToIso, uid } from './dates.js';
import { formatInstallmentLabel, formatNum, parseDecimal, round2 } from './money.js';
import type {
  ErpDatabase,
  KitRole,
  ManchesterColor,
  Material,
  Order,
  OrderItem,
  Vehicle,
} from './types.js';

function isLinearAdhesiveClass(classe: string | undefined | null): boolean {
  const raw = (classe ?? '').trim();
  if (!raw) return false;
  if (ADHESIVE_MATERIAL_CLASSES.has(raw)) return true;
  const low = raw.toLowerCase();
  if (/(equipament|ferrament|uso\s*di[aá]rio|consum[ií]vel|fixa[cç][aã]o|ferrag|tinta|qu[ií]mic|substrato)/i.test(low)) {
    return false;
  }
  return /(adesiv|pel[ií]c|vinil|faixa|laminad)/i.test(low);
}

/** Meta mínima unificada: 5,00 m para filmes/adesivos lineares, valor cadastrado para demais insumos. */
export function effectiveMaterialMinStock(
  m: Pick<Material, 'classe' | 'unidade' | 'estoqueMin'>,
): number {
  const baseMin = Math.max(0, m.estoqueMin || 0);
  if (isLinearAdhesiveClass(m.classe) || m.unidade === 'm' || m.unidade === 'm²') {
    return Math.max(MIN_MATERIAL_STOCK_METERS, baseMin);
  }
  return baseMin;
}

export interface ResolvedMaterialLine {
  materialId: string;
  qtdTotal: number;
  unidade: string;
  custoUnitCents: number;
  custoTotalCents: number;
  isAvulso: boolean;
}

/** Resolve composição real de um item de OS (avulso, composição multi-cor ou legado único) sem dependência circular. */
export function resolveOrderItemMaterials(item: OrderItem, db: Pick<ErpDatabase, 'materiais' | 'produtos'>): ResolvedMaterialLine[] {
  const product = item.produtoId ? db.produtos.find((p) => p.id === item.produtoId) : undefined;
  const qtd = Math.max(0, parseDecimal(item.qtd));

  let base = 0;
  if (item.unid === 'm2') {
    base = Math.max(0, parseDecimal(item.larg)) * Math.max(0, parseDecimal(item.alt)) * qtd;
  } else if (item.unid === 'ml') {
    base = Math.max(0, parseDecimal(item.comp)) * qtd;
  } else {
    base = qtd;
  }
  const roundedBase = round2(base);

  const avulsoSpecs = (item.composicaoAvulsa ?? []).filter((s) => Boolean(s.materialId) && s.qtdPorUnidade > 0);
  const catalogSpecs =
    product?.composicao && product.composicao.length > 0
      ? product.composicao.filter((c) => Boolean(c.materialId) && c.qtdPorUnidade > 0)
      : product?.materialId && product.consumo > 0
        ? [{ id: `legacy-${product.id}`, materialId: product.materialId, qtdPorUnidade: product.consumo }]
        : [];

  const usingAvulso = avulsoSpecs.length > 0;
  const activeSpecs = usingAvulso ? avulsoSpecs : catalogSpecs;
  if (activeSpecs.length === 0) return [];

  const isFixedMode =
    usingAvulso ||
    product?.consumoModo === 'fixo_servico' ||
    (!product?.consumoModo && item.unid === 'un');

  const multiplier = isFixedMode ? qtd : roundedBase;
  if (multiplier <= 0) return [];

  const matMap = new Map(db.materiais.map((m) => [m.id, m]));
  return activeSpecs
    .map((spec) => {
      const mat = matMap.get(spec.materialId);
      const qtdTotal = round2(spec.qtdPorUnidade * multiplier);
      const custoUnitCents = mat?.custoCents ?? 0;
      return {
        materialId: spec.materialId,
        qtdTotal,
        unidade: mat?.unidade ?? 'm',
        custoUnitCents,
        custoTotalCents: Math.round(qtdTotal * custoUnitCents),
        isAvulso: usingAvulso,
      };
    })
    .filter((x) => x.qtdTotal > 0);
}

export function materialSaldo(db: ErpDatabase, materialId: string): number {
  return round2(
    db.lotes
      .filter((b) => b.materialId === materialId && b.qtd > 0)
      .reduce((acc, b) => acc + b.qtd, 0),
  );
}

export function orderCode(order: Order | undefined | null): string {
  return order ? order.ov || order.codigo : '—';
}

export function isOrderActive(order: Order): boolean {
  return order.fase === 'producao' || order.fase === 'qualidade' || order.fase === 'expedicao';
}

export function isOrderLate(order: Order): boolean {
  const days = daysToIso(order.prazo);
  return days !== null && isOrderActive(order) && days < 0;
}

export function lastOrderMove(order: Order): number {
  return order.historico.reduce((max, h) => Math.max(max, h.ts), order.criado || 0);
}

export function isOrderParked(order: Order, db: ErpDatabase): boolean {
  if (order.fase !== 'orcamento') return false;
  if (order.parado) return true;
  const limit = db.config.diasOrcParado || 7;
  return daysSinceTs(lastOrderMove(order)) >= limit;
}

export function isNfPending(order: Order): boolean {
  if (order.fase !== 'concluido' || order.nf || order.nfDispensa) return false;
  const hasSignedOs =
    Boolean(order.osAssinadaAnexoId) ||
    Boolean(order.arquivos?.some((a) => a.categoria === 'os_assinada'));
  const hasAuthorizedException =
    Boolean(order.semNotaAutorizadorDoc?.trim()) && Boolean(order.semNotaJustificativa?.trim());
  return !hasSignedOs && !hasAuthorizedException;
}

export function calcItem(item: OrderItem, db: ErpDatabase): OrderItem {
  const product = db.produtos.find((p) => p.id === item.produtoId);
  const qtd = parseDecimal(item.qtd);
  const precoUnitCents = Math.round(item.precoUnitCents || 0);

  let larg = item.larg;
  let alt = item.alt;
  let comp = item.comp;
  let base: number;

  if (item.unid === 'm2') {
    larg = parseDecimal(item.larg);
    alt = parseDecimal(item.alt);
    base = larg * alt * qtd;
  } else if (item.unid === 'ml') {
    comp = parseDecimal(item.comp);
    base = comp * qtd;
  } else {
    base = qtd;
  }

  const roundedBase = round2(base);
  const totalCents = Math.round(roundedBase * precoUnitCents);

  const normalizedDraft: OrderItem = { ...item, qtd, larg, alt, comp, base: roundedBase };
  const resolvedMats = resolveOrderItemMaterials(normalizedDraft, db);
  const lossPct = product ? product.perda : 0;
  const lossRate = 1 + Math.max(0, lossPct) / 100;

  let consumo = 0;
  let area = item.unid === 'm2' ? roundedBase : 0;
  let materialCostCents = 0;

  if (resolvedMats.length > 0) {
    consumo = round2(resolvedMats.reduce((sum, l) => sum + l.qtdTotal, 0));
    const matArea = round2(
      resolvedMats.reduce((sum, l) => sum + (l.unidade === 'm²' ? l.qtdTotal : 0), 0),
    );
    area = matArea > 0 ? matArea : item.unid === 'm2' ? roundedBase : 0;
    materialCostCents = resolvedMats.reduce(
      (sum, l) => sum + Math.round(l.qtdTotal * lossRate * l.custoUnitCents),
      0,
    );
  }

  const laborCostCents = Math.round(roundedBase * (product?.custoMOCents ?? 0));
  const totalCostCents =
    product || resolvedMats.length > 0
      ? materialCostCents + laborCostCents
      : Math.round(item.custoCents || 0);

  return {
    ...item,
    qtd,
    larg,
    alt,
    comp,
    precoUnitCents,
    base: roundedBase,
    totalCents,
    consumo,
    area,
    custoCents: totalCostCents,
  };
}

export interface DerivedOrderPaymentState {
  totalCents: number;
  paidCents: number;
  openCents: number;
  hasAnyReceivable: boolean;
  allVerifiedPaid: boolean;
  hasOverdueReceivable: boolean;
  parcelasLabel: string;
}

/** Estado financeiro único derivado exclusivamente de db.financeiro + configuração do pedido. */
export function deriveOrderPaymentState(order: Order, db: ErpDatabase): DerivedOrderPaymentState {
  const receivables = db.financeiro.filter(
    (f) => f.ref === order.id && f.tipo === 'receber' && !f.cancelado,
  );
  const orderTotalCents = order.totalCents ?? calcOrderTotals(order, db).totalCents;
  const paidRecs = receivables.filter((f) => f.pago);
  const unpaidRecs = receivables.filter((f) => !f.pago);
  const paidCents = paidRecs.reduce((acc, f) => acc + f.valorCents, 0);
  const openCents = unpaidRecs.reduce((acc, f) => acc + f.valorCents, 0);
  const hasAnyReceivable = receivables.length > 0;
  const hasOverdueReceivable = unpaidRecs.some((f) => {
    const d = daysToIso(f.vencimento);
    return d !== null && d < 0;
  });

  const allVerifiedPaid =
    order.fase !== 'orcamento' &&
    order.fase !== 'cancelado' &&
    order.fase !== 'perdido' &&
    (orderTotalCents <= 0 ||
      (hasAnyReceivable &&
        openCents === 0 &&
        paidCents >= orderTotalCents &&
        paidRecs.every((r) => Boolean(r.verificadoEm || r.pago))));

  let parcelasLabel = Object.hasOwn(CONDICOES, order.condicao)
    ? CONDICOES[order.condicao].nome
    : 'À vista';
  if (order.modalidade === 'avista' || (order.parcelasTotal ?? 0) === 1) {
    parcelasLabel = order.formaPagamento ? `À vista · ${order.formaPagamento}` : 'À vista';
  } else if (order.modalidade === 'parcelado' && (order.parcelasTotal ?? 0) > 1) {
    const first = unpaidRecs[0] ?? receivables[0];
    const baseText = first
      ? formatInstallmentLabel(first)
      : `1 de ${order.parcelasTotal}`;
    parcelasLabel = `Parcelado (${baseText})`;
  } else if (receivables.length > 1) {
    const first = unpaidRecs[0] ?? receivables[0];
    if (first) parcelasLabel = `Parcelado (${first.parcelaIndice ?? 1} de ${receivables.length})`;
  }

  return {
    totalCents: orderTotalCents,
    paidCents,
    openCents,
    hasAnyReceivable,
    allVerifiedPaid,
    hasOverdueReceivable,
    parcelasLabel,
  };
}

export interface ManchesterClassification {
  color: ManchesterColor;
  reason: string;
  isExecutedArchive: boolean;
}

/** Escala determinística de Manchester (4 cores): Vermelho -> Verde -> Amarelo -> Azul. */
export function classifyOrderManchester(order: Order, db: ErpDatabase): ManchesterClassification {
  const payment = deriveOrderPaymentState(order, db);

  if (order.fase === 'cancelado') {
    return { color: 'vermelho', reason: 'Serviço cancelado', isExecutedArchive: false };
  }
  if (order.fase === 'perdido') {
    return { color: 'vermelho', reason: 'Não aprovado / Recusado', isExecutedArchive: false };
  }
  if (order.pausado) {
    return { color: 'vermelho', reason: 'Serviço pausado', isExecutedArchive: false };
  }
  if (order.parado) {
    return { color: 'vermelho', reason: 'Retirado / Aguardando cliente', isExecutedArchive: false };
  }
  if (isOrderLate(order)) {
    return { color: 'vermelho', reason: 'Prazo vencido', isExecutedArchive: false };
  }
  if (payment.hasOverdueReceivable) {
    return { color: 'vermelho', reason: 'Parcela vencida', isExecutedArchive: false };
  }
  if (isOrderActive(order) && !order.autorizador) {
    return { color: 'vermelho', reason: 'Sem autorizador registrado', isExecutedArchive: false };
  }
  if (order.fase === 'orcamento') {
    const valD = daysToIso(order.validade);
    if (valD !== null && valD < 0) {
      return { color: 'vermelho', reason: 'Validade do orçamento expirada', isExecutedArchive: false };
    }
    if (isOrderParked(order, db)) {
      return { color: 'vermelho', reason: 'Sem retorno / Não avançado', isExecutedArchive: false };
    }
    return { color: 'azul', reason: 'Orçamento em análise', isExecutedArchive: false };
  }
  if (order.fase === 'concluido' && payment.allVerifiedPaid) {
    return { color: 'verde', reason: 'Executado e quitado', isExecutedArchive: true };
  }
  if (order.fase === 'concluido' && !payment.allVerifiedPaid) {
    return { color: 'amarelo', reason: 'Entregue · Aguardando quitação', isExecutedArchive: false };
  }
  if (payment.allVerifiedPaid && isOrderActive(order)) {
    return { color: 'amarelo', reason: 'Pago antecipado · Em execução', isExecutedArchive: false };
  }
  return { color: 'amarelo', reason: 'Em execução / Atenção', isExecutedArchive: false };
}

export interface OrderTotals {
  subCents: number;
  descCents: number;
  totalCents: number;
  custoCents: number;
  area: number;
  margem: number;
  semValor: number;
}

export function calcOrderTotals(order: Order, db: ErpDatabase): OrderTotals {
  const calculatedItems = order.itens.map((item) => calcItem(item, db));
  const subCents = calculatedItems.reduce((acc, i) => acc + i.totalCents, 0);
  const descCents = Math.round(subCents * (parseDecimal(order.desconto) / 100));
  const freteCents = Math.round(order.freteCents || 0);
  const totalCents = Math.max(0, subCents - descCents + freteCents);
  const custoCents = calculatedItems.reduce((acc, i) => acc + i.custoCents, 0);
  const area = round2(calculatedItems.reduce((acc, i) => acc + (i.area || 0), 0));
  const margem = totalCents > 0 ? round2(((totalCents - custoCents) / totalCents) * 100) : 0;
  const semValor = calculatedItems.filter((i) => i.totalCents <= 0).length;

  return { subCents, descCents, totalCents, custoCents, area, margem, semValor };
}

export function buildVehicleKit(
  vehicle: Vehicle,
  db: ErpDatabase,
  opts: { veiculoLongo?: boolean; cargaPerigosa?: boolean } = {},
): OrderItem[] {
  const cfg = db.config;
  const byRole = (role: KitRole) => db.produtos.find((p) => p.kitRole === role && !p.inativo);
  const length = parseDecimal(vehicle.comprimento) || 0;
  const items: OrderItem[] = [];

  const pushProduct = (role: KitRole, overrides: Partial<OrderItem>): void => {
    const p = byRole(role);
    if (!p) return;
    items.push(
      calcItem(
        {
          id: uid(),
          produtoId: p.id,
          desc: `${p.nome} · ${vehicle.placa}`,
          unid: p.unidade,
          larg: p.larguraPadrao || 0,
          alt: p.alturaPadrao || 0,
          comp: 0,
          qtd: 1,
          precoUnitCents: p.precoCents,
          base: 0,
          totalCents: 0,
          consumo: 0,
          area: 0,
          custoCents: 0,
          veiculoId: vehicle.id,
          veiculoPlaca: vehicle.placa,
          conjuntoParte: vehicle.tipo,
          ...overrides,
        },
        db,
      ),
    );
  };

  const notTractor = vehicle.tipo !== 'Cavalo mecânico';
  const coverage = Math.max(cfg.coberturaLateral, 0.3333);

  if (length > 0) {
    pushProduct('lateral', {
      comp: round2(length * coverage),
      qtd: 2,
      desc: `Faixa lateral (2 lados × ${formatNum(length * coverage, 2)} m = ${formatNum(coverage * 100, 0)}% do comprimento) · ${vehicle.placa}`,
    });
  }
  if (notTractor) {
    pushProduct('traseira', {
      comp: 2.5,
      qtd: 1,
      desc: `Faixa traseira (≥ 80% da largura) · ${vehicle.placa}`,
    });
    pushProduct('parachoque', {
      comp: 2.5,
      qtd: 1,
      desc: `Para-choque listrado refletivo · ${vehicle.placa}`,
    });
  }
  if (opts.veiculoLongo || length > cfg.limiteVeiculoLongo) {
    pushProduct('veiculoLongo', {
      qtd: 1,
      desc: `Placa VEÍCULO LONGO (comprimento ${formatNum(length, 2)} m) · ${vehicle.placa}`,
    });
  }
  if (opts.cargaPerigosa) {
    pushProduct('painelONU', {
      qtd: 3,
      desc: `Painel de segurança ONU (frente, traseira, lateral) · ${vehicle.placa}`,
    });
    pushProduct('rotulo', {
      qtd: 3,
      desc: `Rótulo de risco · ${vehicle.placa}`,
    });
  }

  return items;
}

export function outOfStandardReasons(order: Order, db: ErpDatabase): string[] {
  const t = calcOrderTotals(order, db);
  const reasons: string[] = [];
  const desconto = parseDecimal(order.desconto);

  if (desconto > db.config.limiteDesconto) {
    reasons.push(`desconto de ${formatNum(desconto, 1)}% (limite ${db.config.limiteDesconto}%)`);
  }
  if (t.custoCents > 0 && t.margem < db.config.margemMinima) {
    reasons.push(`margem de ${formatNum(t.margem, 1)}% (mínimo ${db.config.margemMinima}%)`);
  }
  if (t.semValor > 0) {
    reasons.push(`${t.semValor} item(ns) sem valor`);
  }
  return reasons;
}
