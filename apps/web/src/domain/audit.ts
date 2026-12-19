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
