import { hashFnv, isoOfTs, monthOfIso, normText } from './dates.js';
import { formatBrl, parseMoneyToCents } from './money.js';
import type { AuditEntry, ErpDatabase } from './types.js';

export type AuditBlockId =
  | 'cancelamentos'
  | 'descontos_preco'
  | 'dinheiro'
  | 'estoque_consumo'
  | 'tentativas_burla'
  | 'erros_equipe'
  | 'sem_registro';

export type AuditGroupMode = 'ator' | 'referencia' | 'pedido';
export type AuditRiskLevel = 'baixo' | 'medio' | 'alto' | 'critico';

export interface AuditBlockMeta {
  readonly id: AuditBlockId;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
}

export const AUDIT_BLOCKS_META: readonly AuditBlockMeta[] = [
  {
    id: 'cancelamentos',
    label: 'Cancelamentos & Estornos',
    shortLabel: 'Cancelamentos',
    description: 'Cancelamentos financeiros, pedidos cancelados/reabertos e estornos (pós-pagamento sem estorno no topo).',
  },
  {
    id: 'descontos_preco',
    label: 'Descontos & Alterações de Preço',
    shortLabel: 'Descontos/Preço',
    description: 'Descontos acima do limite, suplementos de execução e alterações autorizadas de pagamento.',
  },
  {
    id: 'dinheiro',
    label: 'Dinheiro & Baixas Financeiras',
    shortLabel: 'Dinheiro',
    description: 'Baixas em espécie, recebimentos Pix/cartão e movimentações financeiras sensíveis.',
  },
  {
    id: 'estoque_consumo',
    label: 'Estoque & Consumo',
    shortLabel: 'Estoque',
    description: 'Baixas de material, lotes, déficits provisórios, ajustes e recebimentos de compra.',
  },
  {
    id: 'tentativas_burla',
    label: 'Tentativas de Burla & Bloqueios',
    shortLabel: 'Burla/Bloqueios',
    description: 'Bloqueios antifraude, tentativas de adulteração de auditoria e duplicidades autorizadas.',
  },
  {
    id: 'erros_equipe',
    label: 'Erros da Equipe & Retrabalho',
    shortLabel: 'Erros Equipe',
    description: 'Reprovações de qualidade, retornos de fase, pausas e divergências operacionais.',
  },
  {
    id: 'sem_registro',
    label: 'Sem Registro / Lacunas',
    shortLabel: 'Sem Registro',
    description: 'Eventos sem justificativa/usuário ou registros operacionais sem trilha correspondente na auditoria.',
  },
];

export interface AuditBlockItem {
  id: string;
  blockId: AuditBlockId;
  entry: AuditEntry;
  synthetic: boolean;
  valorCents: number;
  riskScore: number;
  riskLevel: AuditRiskLevel;
  riskReasons: string[];
  postPaymentNoReversal: boolean;
  missingReasonOrProof: boolean;
  offHours: boolean;
  orderRef: string;
}

export interface AuditBlockGroup {
  key: string;
  label: string;
  count: number;
  valorEmRiscoCents: number;
  maxRiskScore: number;
  items: AuditBlockItem[];
}

export interface AuditBlock {
  id: AuditBlockId;
  label: string;
  shortLabel: string;
  description: string;
  count: number;
  postPaymentNoReversalCount: number;
  valorEmRiscoCents: number;
  riskScore: number;
  riskLevel: AuditRiskLevel;
  riskReasons: string[];
  items: AuditBlockItem[];
  groups: AuditBlockGroup[];
  checksum: string;
}

export interface BuildAuditBlocksOptions {
  /** Filtro mensal no formato YYYY-MM; omitir ou 'todos' inclui todo o histórico. */
  month?: string;
  /** Critério de agrupamento padrão dentro de cada bloco. */
  groupBy?: AuditGroupMode;
}

const OFF_HOURS_START = 19;
const OFF_HOURS_END = 7;
const HIGH_VALUE_CENTS = 500_000; // R$ 5.000,00
const MED_VALUE_CENTS = 100_000; // R$ 1.000,00
const LOW_VALUE_CENTS = 30_000; // R$ 300,00

function isOffHours(ts: number): boolean {
  if (!Number.isFinite(ts) || ts <= 0) return false;
  const d = new Date(ts);
  const day = d.getDay();
  const hour = d.getHours();
  return day === 0 || day === 6 || hour < OFF_HOURS_END || hour >= OFF_HOURS_START;
}

function riskLevelOf(score: number): AuditRiskLevel {
  if (score >= 70) return 'critico';
  if (score >= 45) return 'alto';
  if (score >= 20) return 'medio';
  return 'baixo';
}

function extractCurrencyFromText(text: string): number {
  const match = /R\$\s*([\d.]+(?:,\d{1,2})?)/i.exec(text);
  if (!match || !match[1]) return 0;
  return Math.max(0, parseMoneyToCents(match[1]));
}

function resolveEntryValueCents(entry: AuditEntry, db: ErpDatabase): number {
  const extra = entry.extra;
  if (extra && typeof extra.valorCents === 'number' && Number.isFinite(extra.valorCents)) {
    return Math.abs(Math.round(extra.valorCents));
  }
  if (extra && typeof extra.deltaCents === 'number' && Number.isFinite(extra.deltaCents)) {
    return Math.abs(Math.round(extra.deltaCents));
  }
  const refId = extra && typeof extra.refId === 'string' ? extra.refId : '';
  if (entry.entidade === 'financeiro') {
    const fin = db.financeiro.find((f) => (refId && f.id === refId) || f.codigo === entry.ref);
    if (fin) return Math.abs(fin.valorCents);
  }
  if (entry.entidade === 'pedido') {
    const ord = db.pedidos.find((o) => (refId && o.id === refId) || o.codigo === entry.ref || o.ov === entry.ref);
    if (ord?.totalCents) return Math.abs(ord.totalCents);
  }
  return extractCurrencyFromText(entry.detalhe);
}

function resolveOrderRef(entry: AuditEntry, db: ErpDatabase): string {
  const refId = entry.extra && typeof entry.extra.refId === 'string' ? entry.extra.refId : '';
  if (entry.entidade === 'pedido') {
    const ord = db.pedidos.find((o) => (refId && o.id === refId) || o.codigo === entry.ref || o.ov === entry.ref);
    return ord?.ov || ord?.codigo || entry.ref || 'Sem pedido';
  }
  if (entry.entidade === 'financeiro') {
    const fin = db.financeiro.find((f) => (refId && f.id === refId) || f.codigo === entry.ref);
    if (fin?.refCodigo) return fin.refCodigo;
    if (fin?.ref) {
      const ord = db.pedidos.find((o) => o.id === fin.ref);
      if (ord) return ord.ov || ord.codigo;
    }
  }
  return entry.ref || 'Sem referência';
}

function classifyAuditEntry(entry: AuditEntry): AuditBlockId | null {
  const acao = normText(entry.acao).toUpperCase();
  const ent = normText(entry.entidade);
  const det = normText(entry.detalhe);
  const extra = entry.extra;

  if (
    /FRAUDE|BURLA|AUDITORIA_PROTEGIDA|DUPLICIDADE|BLOQUEIO|ACESSO_NEGADO|TENTATIVA/.test(acao) ||
    det.includes('tentativa bloqueada') ||
    det.includes('adulteracao')
  ) {
    return 'tentativas_burla';
  }

  if (/CANCEL|REABRIR|PERDIDO|ESTORNO/.test(acao)) {
    return 'cancelamentos';
  }

  if (
    /DESCONTO|PRECO|SUPLEMENTO|PAGAMENTO_ALTERADO/.test(acao) ||
    det.includes('desconto') ||
    det.includes('fora do padrao') ||
    det.includes('margem')
  ) {
    return 'descontos_preco';
  }

  if (
    /BAIXA/.test(acao) ||
    (ent === 'financeiro' && (acao === 'CRIAR' || acao === 'EDITAR' || extra?.adminOverride === true)) ||
    (det.includes('dinheiro') && ent === 'financeiro')
  ) {
    return 'dinheiro';
  }

  if (
    ent === 'estoque' ||
    ent === 'compra' ||
    /CONSUMO|ESTOQUE|LOTE|AJUSTE|DEFICIT|RECEBER/.test(acao)
  ) {
    return 'estoque_consumo';
  }

  if (
    /INSPECAO|RETORNO|REPROV|ERRO|RETRABALHO|PAUSAR|PARAR/.test(acao) ||
    det.includes('reprovad') ||
    det.includes('retrabalho') ||
    det.includes('divergencia')
  ) {
    return 'erros_equipe';
  }

  if (!entry.user.trim() || !entry.ref.trim() || !entry.detalhe.trim()) {
    return 'sem_registro';
  }

  return null;
}

function hasLinkedReversal(entry: AuditEntry, reversalRefs: ReadonlySet<string>): boolean {
  const extra = entry.extra;
  if (extra && typeof extra.estornoRef === 'string' && extra.estornoRef.trim().length > 0) {
    return true;
  }
  const refId = extra && typeof extra.refId === 'string' ? extra.refId : '';
  return (refId !== '' && reversalRefs.has(refId)) || (entry.ref !== '' && reversalRefs.has(entry.ref));
}

function isPostPaymentCancellationWithoutReversal(
  entry: AuditEntry,
  db: ErpDatabase,
  reversalRefs: ReadonlySet<string>,
): boolean {
  const acao = normText(entry.acao).toUpperCase();
  if (!/CANCEL|REABRIR/.test(acao)) return false;
  if (hasLinkedReversal(entry, reversalRefs)) return false;

  const extra = entry.extra;
  if (extra?.pagoSemEstorno === true || extra?.estavaPago === true || extra?.adminOverride === true) {
    return true;
  }
  const refId = extra && typeof extra.refId === 'string' ? extra.refId : '';
  if (entry.entidade === 'financeiro') {
    const fin = db.financeiro.find((f) => (refId && f.id === refId) || f.codigo === entry.ref);
    if (fin && fin.pago && !fin.estornoRef) return true;
  }
  if (entry.entidade === 'pedido') {
    const ord = db.pedidos.find((o) => (refId && o.id === refId) || o.codigo === entry.ref);
    if (ord) {
      const paidEntry = db.financeiro.find((f) => f.ref === ord.id && f.pago && !f.estornoRef);
      if (paidEntry) return true;
    }
  }
  return false;
}

function isMissingReasonOrProof(entry: AuditEntry, blockId: AuditBlockId): boolean {
  const acao = normText(entry.acao).toUpperCase();
  const det = normText(entry.detalhe).trim();
  const extra = entry.extra;

  if (blockId === 'sem_registro') return true;
  if (/CANCEL|REABRIR|AJUSTE/.test(acao)) {
    const tail = det.includes('·') ? det.split('·').slice(1).join(' ').trim() : det;
    if (tail.length < 4 || tail === 'cancelado mediante autorizacao') return true;
  }
  if (blockId === 'dinheiro' && /BAIXA/.test(acao)) {
    const hasProof = Boolean(extra && typeof extra.comprovante === 'string' && extra.comprovante.trim().length > 0);
    if (!hasProof) return true;
  }
  return false;
}

function buildSyntheticMissingRecordItems(db: ErpDatabase, monthFilter: string): AuditBlockItem[] {
  const auditedFinCancel = new Set<string>();
  const auditedFinPaid = new Set<string>();
  const auditedOrderApprove = new Set<string>();

  for (const e of db.audit) {
    const acao = normText(e.acao).toUpperCase();
    const refId = e.extra && typeof e.extra.refId === 'string' ? e.extra.refId : '';
    if (e.entidade === 'financeiro' && /CANCEL/.test(acao)) {
      if (refId) auditedFinCancel.add(refId);
      if (e.ref) auditedFinCancel.add(e.ref);
    }
    if (e.entidade === 'financeiro' && /BAIXA/.test(acao)) {
      if (refId) auditedFinPaid.add(refId);
      if (e.ref) auditedFinPaid.add(e.ref);
    }
    if (e.entidade === 'pedido' && /APROVAR/.test(acao)) {
      if (refId) auditedOrderApprove.add(refId);
      if (e.ref) auditedOrderApprove.add(e.ref);
    }
  }

  const out: AuditBlockItem[] = [];
  const inMonth = (ts: number): boolean => monthFilter === 'todos' || monthOfIso(isoOfTs(ts)) === monthFilter;

  for (const f of db.financeiro) {
    if (f.cancelado && !auditedFinCancel.has(f.id) && !auditedFinCancel.has(f.codigo)) {
      const ts = f.canceladoEm ?? f.criado;
      if (!inMonth(ts)) continue;
      const entry: AuditEntry = {
        id: `syn-fincancel-${f.id}`,
        n: 0,
        ts,
        user: 'Sem registro',
        acao: 'SEM_LOG_CANCELAMENTO',
        entidade: 'financeiro',
        ref: f.codigo,
        detalhe: `Lançamento cancelado sem trilha na auditoria · ${formatBrl(f.valorCents)} · ${f.motivoCancel || 'sem motivo'}`,
        prev: 'N/A',
        hash: hashFnv(`syn-fincancel|${f.id}|${f.valorCents}`),
        extra: { refId: f.id, valorCents: f.valorCents, sintetico: true },
      };
      out.push({
        id: entry.id,
        blockId: 'sem_registro',
        entry,
        synthetic: true,
        valorCents: Math.abs(f.valorCents),
        riskScore: f.pago ? 90 : 65,
        riskLevel: riskLevelOf(f.pago ? 90 : 65),
        riskReasons: [
          'Cancelamento financeiro sem log correspondente na auditoria',
          ...(f.pago ? ['Título consta como pago sem estorno vinculado'] : []),
        ],
        postPaymentNoReversal: f.pago && !f.estornoRef,
        missingReasonOrProof: true,
        offHours: isOffHours(ts),
        orderRef: f.refCodigo || f.codigo,
      });
    } else if (f.pago && !f.cancelado && !auditedFinPaid.has(f.id) && !auditedFinPaid.has(f.codigo)) {
      const ts = f.verificadoEm ?? f.criado;
      if (!inMonth(ts)) continue;
      const entry: AuditEntry = {
        id: `syn-finpaid-${f.id}`,
        n: 0,
        ts,
        user: 'Sem registro',
        acao: 'SEM_LOG_BAIXA',
        entidade: 'financeiro',
        ref: f.codigo,
        detalhe: `Título liquidado sem log de baixa na auditoria · ${formatBrl(f.valorCents)} · ${f.forma || 'forma não informada'}`,
        prev: 'N/A',
        hash: hashFnv(`syn-finpaid|${f.id}|${f.valorCents}`),
        extra: { refId: f.id, valorCents: f.valorCents, sintetico: true },
      };
      out.push({
        id: entry.id,
        blockId: 'sem_registro',
        entry,
        synthetic: true,
        valorCents: Math.abs(f.valorCents),
        riskScore: 55,
        riskLevel: riskLevelOf(55),
        riskReasons: ['Baixa financeira sem registro na cadeia de auditoria'],
        postPaymentNoReversal: false,
        missingReasonOrProof: true,
        offHours: isOffHours(ts),
        orderRef: f.refCodigo || f.codigo,
      });
    }
  }

  for (const o of db.pedidos) {
    const activeAfterQuote = o.fase !== 'orcamento' && o.fase !== 'cancelado' && o.fase !== 'perdido';
    if (activeAfterQuote && !auditedOrderApprove.has(o.id) && !auditedOrderApprove.has(o.codigo)) {
      const ts = o.aprovadoEm ?? o.criado;
      if (!inMonth(ts)) continue;
      const valorCents = Math.abs(o.totalCents ?? 0);
      const entry: AuditEntry = {
        id: `syn-ordappr-${o.id}`,
        n: 0,
        ts,
        user: 'Sem registro',
        acao: 'SEM_LOG_APROVACAO',
        entidade: 'pedido',
        ref: o.codigo,
        detalhe: `Pedido em ${o.fase} sem registro de aprovação na auditoria · ${formatBrl(valorCents)}`,
        prev: 'N/A',
        hash: hashFnv(`syn-ordappr|${o.id}|${valorCents}`),
        extra: { refId: o.id, valorCents, sintetico: true },
      };
      out.push({
        id: entry.id,
        blockId: 'sem_registro',
        entry,
        synthetic: true,
        valorCents,
        riskScore: 60,
        riskLevel: riskLevelOf(60),
        riskReasons: ['Pedido aprovado/em execução sem log de aprovação na auditoria'],
        postPaymentNoReversal: false,
        missingReasonOrProof: true,
        offHours: isOffHours(ts),
        orderRef: o.ov || o.codigo,
      });
    }
  }

  return out;
}

export function computeBlockChecksum(blockId: AuditBlockId, items: readonly AuditBlockItem[]): string {
  const payload = items
    .map((item) => `${item.entry.n}|${item.entry.id}|${item.entry.ts}|${item.entry.hash}|${item.valorCents}|${item.riskScore}`)
    .join('\n');
  return hashFnv(`BLOCK:${blockId}:${items.length}:${payload}`);
}

export function groupAuditBlockItems(
  items: readonly AuditBlockItem[],
  mode: AuditGroupMode = 'ator',
): AuditBlockGroup[] {
  const buckets = new Map<string, AuditBlockItem[]>();
  for (const item of items) {
    const key =
      mode === 'ator'
        ? item.entry.user.trim() || 'Sem usuário'
        : mode === 'pedido'
          ? item.orderRef || 'Sem pedido'
          : item.entry.ref.trim() || 'Sem referência';
    const existing = buckets.get(key);
    if (existing) existing.push(item);
    else buckets.set(key, [item]);
  }
  return [...buckets.entries()]
    .map(([key, bucketItems]) => {
      const sorted = sortAuditBlockItems(bucketItems);
      return {
        key,
        label: key,
        count: sorted.length,
        valorEmRiscoCents: sorted.reduce((acc, it) => acc + it.valorCents, 0),
        maxRiskScore: sorted.reduce((acc, it) => Math.max(acc, it.riskScore), 0),
        items: sorted,
      };
    })
    .sort((a, b) => {
      const aPost = a.items.some((i) => i.postPaymentNoReversal) ? 1 : 0;
      const bPost = b.items.some((i) => i.postPaymentNoReversal) ? 1 : 0;
      if (aPost !== bPost) return bPost - aPost;
      return b.maxRiskScore - a.maxRiskScore || b.valorEmRiscoCents - a.valorEmRiscoCents || b.count - a.count;
    });
}

function sortAuditBlockItems(items: readonly AuditBlockItem[]): AuditBlockItem[] {
  return [...items].sort((a, b) => {
    if (a.postPaymentNoReversal !== b.postPaymentNoReversal) {
      return a.postPaymentNoReversal ? -1 : 1;
    }
    return b.riskScore - a.riskScore || b.entry.ts - a.entry.ts;
  });
}

/** Calcula os blocos investigativos de auditoria com score explicável, agrupamento e checksum determinístico. */
export function buildAuditBlocks(
  db: ErpDatabase,
  options: BuildAuditBlocksOptions = {},
): AuditBlock[] {
  const monthFilter = options.month && options.month !== 'todos' ? options.month : 'todos';
  const groupBy = options.groupBy ?? 'ator';

  const reversalRefs = new Set<string>();
  for (const e of db.audit) {
    if (normText(e.acao).toUpperCase().includes('ESTORNO')) {
      if (e.ref) reversalRefs.add(e.ref);
      const refId = e.extra && typeof e.extra.refId === 'string' ? e.extra.refId : '';
      if (refId) reversalRefs.add(refId);
    }
  }

  const filteredEntries = db.audit.filter((entry) => {
    if (monthFilter === 'todos') return true;
    return monthOfIso(isoOfTs(entry.ts)) === monthFilter;
  });

  const actorCountsByBlock = new Map<string, number>();
  const classified: Array<{ entry: AuditEntry; blockId: AuditBlockId }> = [];
  for (const entry of filteredEntries) {
    const blockId = classifyAuditEntry(entry);
    if (!blockId) continue;
    classified.push({ entry, blockId });
    const counterKey = `${blockId}::${normText(entry.user)}`;
    actorCountsByBlock.set(counterKey, (actorCountsByBlock.get(counterKey) ?? 0) + 1);
  }

  const itemsByBlock = new Map<AuditBlockId, AuditBlockItem[]>();
  for (const meta of AUDIT_BLOCKS_META) {
    itemsByBlock.set(meta.id, []);
  }

  for (const { entry, blockId } of classified) {
    const valorCents = resolveEntryValueCents(entry, db);
    const offHours = isOffHours(entry.ts);
    const postPaymentNoReversal = isPostPaymentCancellationWithoutReversal(entry, db, reversalRefs);
    const missingReasonOrProof = isMissingReasonOrProof(entry, blockId);
    const actorCount = actorCountsByBlock.get(`${blockId}::${normText(entry.user)}`) ?? 1;
    const reasons: string[] = [];
    let score = 0;

    if (postPaymentNoReversal) {
      score += 35;
      reasons.push('Cancelamento pós-pagamento sem estorno vinculado');
    }
    if (blockId === 'tentativas_burla') {
      score += 30;
      reasons.push('Evento de bloqueio antifraude ou tentativa de burla');
    }
    if (valorCents >= HIGH_VALUE_CENTS) {
      score += 35;
      reasons.push(`Valor elevado (${formatBrl(valorCents)})`);
    } else if (valorCents >= MED_VALUE_CENTS) {
      score += 20;
      reasons.push(`Valor relevante (${formatBrl(valorCents)})`);
    } else if (valorCents >= LOW_VALUE_CENTS) {
      score += 10;
      reasons.push(`Valor moderado (${formatBrl(valorCents)})`);
    }
    if (actorCount >= 3) {
      score += 20;
      reasons.push(`Recorrência alta do usuário (${actorCount}x no bloco)`);
    } else if (actorCount === 2) {
      score += 10;
      reasons.push(`Recorrência do usuário (2x no bloco)`);
    }
    if (offHours) {
      score += 15;
      reasons.push('Ação realizada fora do horário comercial');
    }
    if (missingReasonOrProof) {
      score += 20;
      reasons.push('Ausência de motivo detalhado ou comprovante');
    }
    if (blockId === 'dinheiro' && normText(entry.detalhe).includes('dinheiro')) {
      score += 10;
      reasons.push('Movimentação em dinheiro físico (espécie)');
    }
    if (entry.extra?.adminOverride === true) {
      score += 20;
      reasons.push('Override administrativo explícito');
    }

    const riskScore = Math.min(100, score);
    const item: AuditBlockItem = {
      id: entry.id,
      blockId,
      entry,
      synthetic: false,
      valorCents,
      riskScore,
      riskLevel: riskLevelOf(riskScore),
      riskReasons: reasons.length > 0 ? reasons : ['Evento padrão monitorado'],
      postPaymentNoReversal,
      missingReasonOrProof,
      offHours,
      orderRef: resolveOrderRef(entry, db),
    };
    itemsByBlock.get(blockId)?.push(item);
  }

  const syntheticItems = buildSyntheticMissingRecordItems(db, monthFilter);
  const missingBucket = itemsByBlock.get('sem_registro');
  if (missingBucket) {
    missingBucket.push(...syntheticItems);
  }

  return AUDIT_BLOCKS_META.map((meta) => {
    const rawItems = itemsByBlock.get(meta.id) ?? [];
    const items = sortAuditBlockItems(rawItems);
    const postPaymentNoReversalCount = items.filter((i) => i.postPaymentNoReversal).length;
    const valorEmRiscoCents = items.reduce((acc, i) => acc + i.valorCents, 0);
    const maxItemScore = items.reduce((acc, i) => Math.max(acc, i.riskScore), 0);
    const blockRiskScore = items.length === 0 ? 0 : Math.min(100, maxItemScore + (items.length >= 5 ? 10 : 0));

    const reasonFreq = new Map<string, number>();
    for (const item of items) {
      for (const r of item.riskReasons) {
        if (r === 'Evento padrão monitorado') continue;
        reasonFreq.set(r, (reasonFreq.get(r) ?? 0) + 1);
      }
    }
    const riskReasons = [...reasonFreq.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([r, count]) => (count > 1 ? `${r} (${count}x)` : r));

    if (items.length >= 5) {
      riskReasons.push(`Volume elevado no bloco (${items.length} eventos)`);
    }

    return {
      id: meta.id,
      label: meta.label,
      shortLabel: meta.shortLabel,
      description: meta.description,
      count: items.length,
      postPaymentNoReversalCount,
      valorEmRiscoCents,
      riskScore: blockRiskScore,
      riskLevel: riskLevelOf(blockRiskScore),
      riskReasons,
      items,
      groups: groupAuditBlockItems(items, groupBy),
      checksum: computeBlockChecksum(meta.id, items),
    };
  });
}

/** Lista meses disponíveis (YYYY-MM) nos registros de auditoria e financeiros, em ordem decrescente. */
export function listAuditMonths(db: ErpDatabase): string[] {
  const months = new Set<string>();
  for (const e of db.audit) {
    const ym = monthOfIso(isoOfTs(e.ts));
    if (/^\d{4}-\d{2}$/.test(ym)) months.add(ym);
  }
  return [...months].sort((a, b) => b.localeCompare(a));
}

/** Neutraliza injeção de fórmulas em planilhas (Excel/Sheets) e escapa célula CSV (RFC 4180). */
export function neutralizeCsvCell(value: unknown): string {
  const raw =
    typeof value === 'string'
      ? value
      : typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint'
        ? String(value)
        : value === null || value === undefined
          ? ''
          : JSON.stringify(value);
  const singleLine = raw.replace(/\r\n|\r|\n/g, ' ');
  const needsQuotePrefix = /^[=+\-@\t\r]/.test(singleLine) || /^\s+[=+\-@]/.test(singleLine);
  const safe = needsQuotePrefix ? `'${singleLine}` : singleLine;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** Exporta um bloco de auditoria em CSV com neutralização de fórmulas e checksum determinístico. */
export function exportAuditBlockCsv(block: AuditBlock, monthLabel = 'todos'): string {
  const headers = [
    'Bloco',
    'Periodo',
    'Seq',
    'Data/Hora ISO',
    'Usuario',
    'Acao',
    'Entidade',
    'Referencia',
    'Pedido/OS',
    'Valor (R$)',
    'Score Risco',
    'Nivel Risco',
    'Pos-Pgto Sem Estorno',
    'Fora Horario',
    'Sem Motivo/Comprovante',
    'Motivos Risco',
    'Detalhe',
    'Hash',
    'Checksum Bloco',
  ];

  const rows = block.items.map((item) => [
    block.label,
    monthLabel,
    item.synthetic ? 'SINTETICO' : item.entry.n,
    Number.isFinite(item.entry.ts) ? new Date(item.entry.ts).toISOString() : '',
    item.entry.user,
    item.entry.acao,
    item.entry.entidade,
    item.entry.ref,
    item.orderRef,
    (item.valorCents / 100).toFixed(2).replace('.', ','),
    item.riskScore,
    item.riskLevel,
    item.postPaymentNoReversal ? 'SIM' : 'NAO',
    item.offHours ? 'SIM' : 'NAO',
    item.missingReasonOrProof ? 'SIM' : 'NAO',
    item.riskReasons.join(' | '),
    item.entry.detalhe,
    item.entry.hash,
    block.checksum,
  ]);

  return [headers, ...rows].map((row) => row.map(neutralizeCsvCell).join(';')).join('\n');
}
