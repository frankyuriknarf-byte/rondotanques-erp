import type { ErpDatabase, SeriesKey } from '../domain/types.js';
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
  'audit',
] as const;

function mergeById<T extends { id: string }>(remoteList: readonly T[], localList: readonly T[]): T[] {
  const byId = new Map<string, T>();
  for (const item of remoteList) {
    byId.set(item.id, item);
  }
  // Itens locais têm prioridade sobre o mesmo ID durante conflito 409, preservando todos os itens remotos novos
  for (const item of localList) {
    byId.set(item.id, item);
  }
  return Array.from(byId.values());
}

/**
 * Mescla alterações concorrentes entre o snapshot remoto e o local em caso de conflito 409,
 * garantindo que nenhum registro criado no iPhone, iPad ou Windows seja descartado.
 */
export function mergeErpDatabases(remote: ErpDatabase, local: ErpDatabase): ErpDatabase {
  const merged = cloneDb(remote);

  for (const key of COLLECTION_KEYS) {
    const remoteArr = remote[key] as ReadonlyArray<{ id: string }>;
    const localArr = local[key] as ReadonlyArray<{ id: string }>;
    (merged as unknown as Record<string, unknown>)[key] = mergeById(remoteArr, localArr);
  }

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

  return merged;
}
