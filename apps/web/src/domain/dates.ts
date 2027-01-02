export function uid(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function isoDate(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const todayIso = (): string => isoDate(new Date());
export const isoOfTs = (ts: number): string => isoDate(new Date(ts));

const STRICT_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})/;

export function addDaysIso(iso: string, days: number): string {
  const m = STRICT_ISO_RE.exec(iso);
  if (!m) return todayIso();
  return isoDate(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
}

export function addBusinessDaysIso(iso: string, days: number): string {
  const m = STRICT_ISO_RE.exec(iso);
  const base = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
  let left = Math.max(0, Math.round(days));
  while (left > 0) {
    base.setDate(base.getDate() + 1);
    const day = base.getDay();
    if (day !== 0 && day !== 6) left--;
  }
  return isoDate(base);
}

export function formatDateBr(iso: string | undefined | null): string {
  if (!iso) return '—';
  const parts = iso.slice(0, 10).split('-');
  if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return iso;
}

export function formatDateTimeBr(ts: number | undefined | null): string {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${d.toLocaleDateString('pt-BR')} ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
}

export function formatDateTimeSecBr(ts: number | undefined | null): string {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${d.toLocaleDateString('pt-BR')} ${d.toLocaleTimeString('pt-BR')}`;
}

export function daysToIso(iso: string | undefined | null): number | null {
  if (!iso) return null;
  const match = STRICT_ISO_RE.exec(iso.trim());
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const target = new Date(y, m - 1, d);
  if (
    !Number.isFinite(target.getTime()) ||
    target.getFullYear() !== y ||
    target.getMonth() !== m - 1 ||
    target.getDate() !== d
  ) {
    return null;
  }
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - now.getTime()) / 86_400_000);
}

export function daysSinceTs(ts: number): number {
  return Math.floor((Date.now() - ts) / 86_400_000);
}

export const monthOfIso = (iso: string | undefined | null): string => (iso ?? '').slice(0, 7);

export function monthNamePt(ym: string): string {
  const [y = 2026, m = 1] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1)
    .toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' })
    .replace('.', '');
}

export function normText(value: unknown): string {
  const str =
    typeof value === 'string'
      ? value
      : typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : '';
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function formatPlate(v: string | undefined | null): string {
  return (v ?? '').replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 7);
}

export function formatDoc(v: string | undefined | null): string {
  const c = (v ?? '').replace(/\D/g, '');
  if (c.length === 11) return c.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (c.length === 14) return c.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return v ?? '';
}

export function formatPhone(v: string | undefined | null): string {
  const c = (v ?? '').replace(/\D/g, '').slice(0, 11);
  if (c.length === 11) return c.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3');
  if (c.length === 10) return c.replace(/(\d{2})(\d{4})(\d{4})/, '($1) $2-$3');
  return v ?? '';
}

export function formatCep(v: string | undefined | null): string {
  const digits = (v ?? '').replace(/\D/g, '').slice(0, 8);
  if (digits.length === 8) return `${digits.slice(0, 2)}.${digits.slice(2, 5)}-${digits.slice(5)}`;
  return v ?? '';
}

/** Hash encadeado determinístico (mesma técnica do sistema original). */
export function hashFnv(str: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 2246822507);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}
