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
      a.acao !== b.acao ||
      a.ref !== b.ref ||
      a.detalhe !== b.detalhe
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

/** Verifica a integridade da cadeia encadeada de auditoria. */
export function verifyAuditChain(db: ErpDatabase): { ok: boolean; count: number; brokenAt?: number } {
  let prev = 'GENESIS';
  for (let i = 0; i < db.audit.length; i++) {
    const e = db.audit[i];
    if (!e || e.n !== i + 1) {
      return { ok: false, count: db.audit.length, brokenAt: i };
    }
    const expected = hashFnv(auditKey(e));
    if (e.prev !== prev || e.hash !== expected) {
      return { ok: false, count: db.audit.length, brokenAt: i };
    }
    prev = e.hash;
  }
  return { ok: true, count: db.audit.length };
}
