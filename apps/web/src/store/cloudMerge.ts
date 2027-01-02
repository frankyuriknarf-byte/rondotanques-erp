import type { AuditEntry, ErpDatabase, SeriesKey } from '../domain/types.js';
import { cloneDb } from './persistence.js';

const COLLECTION_KEYS = [
  'clientes',
  'fornecedores',
  'equipe',
  'veiculos',
  'materiais',
  'lotes',
  'movEstoque',
  'deficits',
  'produtos',
  'pedidos',
  'financeiro',
  'compras',
  'ativos',
  'movAtivos',
  'anomalias',
] as const;

const TIMESTAMP_FIELDS = [
  'updatedAt',
  'alteradoEm',
  'concluidoEm',
  'aprovadoEm',
  'recebidoEm',
  'canceladoEm',
  'pagoEm',
  'prontoEm',
  'inativadoEm',
  'resolvidaEm',
  'reconciliadoEm',
  'verificadoEm',
  'enviadoEm',
  'ts',
  'criado',
] as const;

function parseTimestampValue(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  return 0;
}

function getRecordTimestamp(record: Record<string, unknown>): number {
  let latest = 0;
  for (const field of TIMESTAMP_FIELDS) {
    latest = Math.max(latest, parseTimestampValue(record[field]));
  }
  const historico = record.historico;
  if (Array.isArray(historico)) {
    for (const entry of historico) {
      if (entry && typeof entry === 'object') {
        latest = Math.max(latest, parseTimestampValue((entry as Record<string, unknown>).ts));
      }
    }
  }
  const entrega = record.entrega;
  if (entrega && typeof entrega === 'object') {
    latest = Math.max(latest, parseTimestampValue((entrega as Record<string, unknown>).concluidoEm));
  }
  const pausado = record.pausado;
  if (pausado && typeof pausado === 'object') {
    latest = Math.max(latest, parseTimestampValue((pausado as Record<string, unknown>).ts));
  }
  const parado = record.parado;
  if (parado && typeof parado === 'object') {
    latest = Math.max(latest, parseTimestampValue((parado as Record<string, unknown>).ts));
  }
  return latest;
}

function mergeByIdAndTimestamp<T extends { id: string }>(
  remoteList: readonly T[],
  localList: readonly T[],
): T[] {
  const byId = new Map<string, T>();
  for (const item of remoteList) {
    byId.set(item.id, item);
  }
  for (const item of localList) {
    const existing = byId.get(item.id);
    if (!existing) {
      byId.set(item.id, item);
      continue;
    }
    const remoteTs = getRecordTimestamp(existing);
    const localTs = getRecordTimestamp(item);
    // Registro estritamente mais recente vence; empate favorece a edição local pendente
    if (localTs >= remoteTs) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values());
}

function auditEntryFingerprint(entry: AuditEntry): string {
  return JSON.stringify([
    entry.n,
    entry.prev,
    entry.hash,
    entry.ts,
    entry.user,
    entry.acao,
    entry.entidade,
    entry.ref,
    entry.detalhe,
  ]);
}

function mergeAuditEntries(
  remoteAudit: readonly AuditEntry[],
  localAudit: readonly AuditEntry[],
): AuditEntry[] {
  const byId = new Map<string, AuditEntry>();
  const seenFingerprints = new Set<string>();

  const addIfUnique = (entry: AuditEntry) => {
    if (!entry.id) return;
    if (byId.has(entry.id)) return;
    const fp = auditEntryFingerprint(entry);
    if (seenFingerprints.has(fp)) return;
    byId.set(entry.id, entry);
    seenFingerprints.add(fp);
  };

  for (const entry of remoteAudit) {
    addIfUnique(entry);
  }
  for (const entry of localAudit) {
    addIfUnique(entry);
  }
  // Ordenação determinística sem mutar hash/prev/n dos registros existentes
  return Array.from(byId.values()).sort((a, b) => {
    if (a.ts !== b.ts) return a.ts - b.ts;
    if (a.n !== b.n) return a.n - b.n;
    return a.id.localeCompare(b.id);
  });
}

/**
 * Mescla alterações concorrentes entre o snapshot remoto e o local em caso de conflito 409,
 * garantindo que edições simultâneas de até 3 usuários (iPhone, iPad e Windows) não se sobrescrevam.
 */
export function mergeErpDatabases(remote: ErpDatabase, local: ErpDatabase): ErpDatabase {
  const merged = cloneDb(remote);

  for (const key of COLLECTION_KEYS) {
    const remoteArr = remote[key] as ReadonlyArray<{ id: string }>;
    const localArr = local[key] as ReadonlyArray<{ id: string }>;
    (merged as unknown as Record<string, unknown>)[key] = mergeByIdAndTimestamp(remoteArr, localArr);
  }

  merged.audit = mergeAuditEntries(remote.audit, local.audit);
  merged.registro = { ...remote.registro, ...local.registro };

  const seqKeys = new Set<SeriesKey>([
    ...(Object.keys(remote.seq) as SeriesKey[]),
    ...(Object.keys(local.seq) as SeriesKey[]),
  ]);
  for (const k of seqKeys) {
    merged.seq[k] = Math.max(remote.seq[k] ?? 0, local.seq[k] ?? 0);
  }

  merged.alertas = {
    ...remote.alertas,
    estado: {
      ...remote.alertas.estado,
      ...local.alertas.estado,
    },
    ativos: Array.from(new Set([...remote.alertas.ativos, ...local.alertas.ativos])),
  };

  // Preserva alterações locais mais recentes em config e legal (antes descartadas por cloneDb(remote))
  const remoteCfgTs = Math.max(
    parseTimestampValue((remote.config as unknown as Record<string, unknown>).updatedAt),
    parseTimestampValue(remote.config.ultimoBackup),
    parseTimestampValue(remote.config.autoBackup?.lastRunAt),
  );
  const localCfgTs = Math.max(
    parseTimestampValue((local.config as unknown as Record<string, unknown>).updatedAt),
    parseTimestampValue(local.config.ultimoBackup),
    parseTimestampValue(local.config.autoBackup?.lastRunAt),
  );
  if (localCfgTs > remoteCfgTs) {
    merged.config = {
      ...remote.config,
      ...local.config,
    };
  }
  const legalKeys = new Set([...Object.keys(remote.legal), ...Object.keys(local.legal)]);
  const mergedLegal: ErpDatabase['legal'] = { ...remote.legal };
  for (const lk of legalKeys) {
    const r = remote.legal[lk];
    const l = local.legal[lk];
    if (!r && l) {
      mergedLegal[lk] = l;
    } else if (r && l) {
      const rTs = parseTimestampValue((r as unknown as Record<string, unknown>).updatedAt ?? r.verificadoEm);
      const lTs = parseTimestampValue((l as unknown as Record<string, unknown>).updatedAt ?? l.verificadoEm);
      if (lTs >= rTs) mergedLegal[lk] = l;
    }
  }
  merged.legal = mergedLegal;

  return merged;
}
