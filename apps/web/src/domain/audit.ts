import { hashFnv, uid } from './dates.js';
import type { AuditEntry, ErpDatabase } from './types.js';

const auditKey = (e: Omit<AuditEntry, 'hash'>): string =>
  JSON.stringify([e.n, e.id, e.prev, e.ts, e.user, e.acao, e.entidade, e.ref, e.detalhe, e.extra ?? null]);

/** Acrescenta evento encadeado por hash ao log de auditoria do banco. */
export function appendAudit(
  db: ErpDatabase,
  acao: string,
  entidade: string,
  ref: string,
  detalhe: string,
  user: string,
  ts = Date.now(),
  extra?: Record<string, unknown> | null,
): AuditEntry {
  const last = db.audit[db.audit.length - 1];
  const prev = last ? last.hash : 'GENESIS';
  const base: Omit<AuditEntry, 'hash'> = {
    id: uid(),
    n: db.audit.length + 1,
    ts,
    user,
    acao,
    entidade,
    ref,
    detalhe,
    prev,
    extra: extra ?? null,
  };
  const entry: AuditEntry = { ...base, hash: hashFnv(auditKey(base)) };
  db.audit.push(entry);
  return entry;
}

/**
 * Acrescenta evento encadeado com snapshot estruturado de antes/depois e contexto do dispositivo.
 */
export function appendAuditWithDiff(
  db: ErpDatabase,
  acao: string,
  entidade: string,
  ref: string,
  detalhe: string,
  user: string,
  before: unknown,
  after: unknown,
  ts = Date.now(),
): AuditEntry {
  const device =
    typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent.slice(0, 120) : 'server';
  return appendAudit(db, acao, entidade, ref, detalhe, user, ts, {
    antes: before ?? null,
    depois: after ?? null,
    dispositivo: device,
  });
}

/** Garante que nenhum registro existente do log de auditoria foi removido, reordenado ou alterado. */
export function hasValidAppendOnlyAuditPrefix(
  prevAudit: readonly AuditEntry[],
  nextAudit: readonly AuditEntry[],
): boolean {
  if (nextAudit.length < prevAudit.length) return false;
  for (let i = 0; i < prevAudit.length; i++) {
    const a = prevAudit[i];
    const b = nextAudit[i];
    if (!a || !b) return false;
    if (
      a.id !== b.id ||
      a.n !== b.n ||
      a.hash !== b.hash ||
      a.prev !== b.prev ||
      a.ts !== b.ts ||
      a.user !== b.user ||
      a.acao !== b.acao ||
      a.entidade !== b.entidade ||
      a.ref !== b.ref ||
      a.detalhe !== b.detalhe ||
      JSON.stringify(a.extra ?? null) !== JSON.stringify(b.extra ?? null)
    ) {
      return false;
    }
  }
  return true;
}

/** Verifica se um pedido está aprovado / virou OS estabelecida apta para cobrança ou recebimento. */
export function isOrderApprovedForPayment(
  db: ErpDatabase,
  orderId: string | undefined,
): boolean {
  if (!orderId) return false;
  const order = db.pedidos.find((p) => p.id === orderId);
  if (!order) return false;
  return order.fase !== 'orcamento' && order.fase !== 'cancelado' && order.fase !== 'perdido';
}

export type AuditChainIssueKind = 'hash_mismatch' | 'sync_branch' | 'sequence_gap';

export interface AuditChainVerification {
  ok: boolean;
  count: number;
  brokenAt?: number;
  issueKind?: AuditChainIssueKind;
  duplicateSequences?: number[];
  message?: string;
}

/** Verifica a integridade da cadeia encadeada de auditoria distinguindo adulteração real, divergência multi-dispositivo e lacunas. */
export function verifyAuditChain(db: ErpDatabase): AuditChainVerification {
  const count = db.audit.length;
  const seqCounts = new Map<number, number>();
  let firstNullAt: number | undefined;

  // Passo 1: verifica o hash individual de cada registro antes de qualquer checagem estrutural,
  // garantindo que adulteração real nunca seja mascarada por divergência de sincronização.
  for (let i = 0; i < count; i++) {
    const e = db.audit[i];
    if (!e) {
      if (firstNullAt === undefined) firstNullAt = i;
      continue;
    }
    const expected = hashFnv(auditKey(e));
    if (e.hash !== expected) {
      return {
        ok: false,
        count,
        brokenAt: i,
        issueKind: 'hash_mismatch',
        message: `Adulteração de hash detectada no evento #${e.n || i + 1}.`,
      };
    }
    seqCounts.set(e.n, (seqCounts.get(e.n) ?? 0) + 1);
  }

  const duplicateSequences = [...seqCounts.entries()]
    .filter(([, freq]) => freq > 1)
    .map(([seq]) => seq)
    .sort((a, b) => a - b);

  // Passo 2: identifica forks legítimos de escrita offline simultânea em múltiplos dispositivos.
  const seenHashes = new Set<string>(['GENESIS']);
  const seenSeqs = new Set<number>();
  let prev = 'GENESIS';
  let firstBranchAt: number | undefined;
  let firstGapAt: number | undefined = firstNullAt;

  for (let i = 0; i < count; i++) {
    const e = db.audit[i];
    if (!e) continue;

    const isDuplicateSeq = seenSeqs.has(e.n);
    const isForkPrev = e.prev !== prev && seenHashes.has(e.prev);

    if ((isDuplicateSeq || isForkPrev) && firstBranchAt === undefined) {
      firstBranchAt = i;
    }
    if ((e.n !== i + 1 || e.prev !== prev) && firstGapAt === undefined) {
      firstGapAt = i;
    }

    seenSeqs.add(e.n);
    seenHashes.add(e.hash);
    prev = e.hash;
  }

  if (duplicateSequences.length > 0 || firstBranchAt !== undefined) {
    const dupLabel =
      duplicateSequences.length > 0
        ? ` (sequência(s) duplicada(s): ${duplicateSequences.map((n) => `#${n}`).join(', ')})`
        : '';
    return {
      ok: false,
      count,
      brokenAt: firstBranchAt ?? 0,
      issueKind: 'sync_branch',
      duplicateSequences,
      message: `Divergência de sincronização entre dispositivos detectada${dupLabel}. Hashes individuais permanecem íntegros.`,
    };
  }

  if (firstGapAt !== undefined) {
    return {
      ok: false,
      count,
      brokenAt: firstGapAt,
      issueKind: 'sequence_gap',
      message: `Lacuna ou evento fora de ordem detectado na posição #${firstGapAt + 1}. Hashes individuais permanecem íntegros.`,
    };
  }

  return { ok: true, count };
}
