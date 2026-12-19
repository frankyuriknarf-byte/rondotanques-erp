import { SERIES } from './constants.js';
import { uid } from './dates.js';
import type { ErpDatabase, SeriesKey } from './types.js';

/** Atribui número sequencial único de série (ORC, OV, LT, MAT, etc.) e registra no índice global. */
export function takeSeriesNumber(
  db: ErpDatabase,
  serie: SeriesKey,
  rec: object,
  user: string,
  ts = Date.now(),
): string {
  const record = rec as Record<string, unknown>;
  const spec = SERIES[serie];
  const existing = record[spec.field];
  if (typeof existing === 'string' && existing.length > 0) return existing;

  let n = (db.seq[serie] ?? 0) + 1;
  let code = spec.fmt(n, ts);
  while (db.registro[code]) {
    n++;
    code = spec.fmt(n, ts);
  }
  db.seq[serie] = n;
  record[spec.field] = code;
  const recId = typeof record.id === 'string' ? record.id : uid();
  db.registro[code] = { s: serie, id: recId, ts, u: user };
  return code;
}
