import { AVISTA_FORMAS, CONDICOES } from './constants.js';
import type { FinancialEntry, PaymentConditionKey, PaymentModality } from './types.js';

export const round2 = (v: number): number => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);

function normalizeDecimalText(raw: string): string {
  const cleaned = raw.replace(/[^\d,.-]/g, '');
  if (!cleaned || cleaned === '-') return '0';

  const isNeg = cleaned.trim().startsWith('-');
  let body = cleaned.replace(/-/g, '');

  if (body.includes(',')) {
    body = body.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(body) && !body.startsWith('0.')) {
    body = body.replace(/\./g, '');
  } else {
    const parts = body.split('.');
    if (parts.length > 2) {
      body = parts.slice(0, -1).join('') + '.' + (parts[parts.length - 1] ?? '0');
    }
  }
  return isNeg ? `-${body}` : body;
}

export function parseDecimal(raw: string | number | undefined | null): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  const normalized = normalizeDecimalText(raw ?? '');
  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Converte entrada de moeda para centavos inteiros sem deriva de ponto flutuante. */
export function parseMoneyToCents(raw: string | number | undefined | null): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.round(raw * 100) : 0;
  const normalized = normalizeDecimalText(raw ?? '');
  const match = /^(-?)(\d*)(?:\.(\d*))?$/.exec(normalized);
  if (!match) return Math.round(parseDecimal(raw) * 100);

  const [, signStr, intPart = '0', fracPart = ''] = match;
  if (!intPart && !fracPart) return 0;
  const padded = (fracPart + '000').slice(0, 3);
  const wholeCents = Number(intPart || '0') * 100 + Number(padded.slice(0, 2));
  const roundUp = Number(padded[2] ?? '0') >= 5 ? 1 : 0;
  const cents = wholeCents + roundUp;
  return signStr === '-' ? -cents : cents;
}

export function formatBrl(cents: number | undefined | null): string {
  const value = Math.round(Number(cents) || 0) / 100;
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function formatNum(value: number | undefined | null, decimals = 2): string {
  return (Number(value) || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export interface DynamicPaymentPlanSpec {
  modalidade: PaymentModality;
  parcelasTotal: number;
  intervalDays?: number;
}

export function splitInstallments(
  totalCents: number,
  cond: PaymentConditionKey | DynamicPaymentPlanSpec,
): Array<{ valorCents: number; dias: number }> {
  const safeTotal = Math.round(totalCents);
  if (typeof cond !== 'string') {
    if (cond.modalidade === 'avista' || cond.parcelasTotal <= 1) {
      return [{ valorCents: safeTotal, dias: 0 }];
    }
    const n = Math.min(12, Math.max(2, Math.round(cond.parcelasTotal)));
    const interval = Math.max(1, Math.round(cond.intervalDays ?? 30));
    const base = Math.floor(safeTotal / n);
    let acc = 0;
    return Array.from({ length: n }, (_, idx) => {
      const isLast = idx === n - 1;
      const valorCents = isLast ? safeTotal - acc : base;
      acc += valorCents;
      return { valorCents, dias: (idx + 1) * interval };
    });
  }

  const spec = Object.hasOwn(CONDICOES, cond) ? CONDICOES[cond] : CONDICOES.avista;
  let acc = 0;

  return spec.parc.map(([pct, dias], idx) => {
    const isLast = idx === spec.parc.length - 1;
    const valorCents = isLast ? safeTotal - acc : Math.round((safeTotal * pct) / 100);
    acc += valorCents;
    return { valorCents, dias };
  });
}

export function formatInstallmentLabel(
  entry: Pick<FinancialEntry, 'modalidade' | 'parcelaIndice' | 'parcelasTotal' | 'forma'>,
): string {
  const total = entry.parcelasTotal ?? 1;
  const idx = entry.parcelaIndice ?? 1;
  if (entry.modalidade === 'avista' || (total <= 1 && (!entry.forma || AVISTA_FORMAS.has(entry.forma)))) {
    return entry.forma ? `À vista · ${entry.forma}` : 'À vista';
  }
  if (total <= 1) {
    return entry.forma ? `À vista · ${entry.forma}` : 'À vista';
  }
  return `${idx} de ${total}`;
}

export function extensoBrl(cents: number): string {
  const abs = Math.round(Math.abs(cents || 0));
  const reais = Math.floor(abs / 100);
  const cent = abs % 100;

  const un = [
    '',
    'um',
    'dois',
    'três',
    'quatro',
    'cinco',
    'seis',
    'sete',
    'oito',
    'nove',
    'dez',
    'onze',
    'doze',
    'treze',
    'quatorze',
    'quinze',
    'dezesseis',
    'dezessete',
    'dezoito',
    'dezenove',
  ];
  const dz = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
  const ct = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];

  const tri = (n: number): string => {
    if (n === 100) return 'cem';
    const c = Math.floor(n / 100);
    const r = n % 100;
    const parts: string[] = [];
    if (c) parts.push(ct[c] ?? '');
    if (r) {
      parts.push(r < 20 ? (un[r] ?? '') : (dz[Math.floor(r / 10)] ?? '') + (r % 10 ? ` e ${un[r % 10] ?? ''}` : ''));
    }
    return parts.join(' e ');
  };

  const esc: ReadonlyArray<readonly [string, string]> = [
    ['', ''],
    ['mil', 'mil'],
    ['milhão', 'milhões'],
    ['bilhão', 'bilhões'],
  ];

  const full = (n: number): string => {
    if (!n) return 'zero';
    const groups: Array<{ x: number; i: number }> = [];
    let i = 0;
    let rem = n;
    while (rem > 0) {
      const x = rem % 1000;
      if (x) groups.unshift({ x, i });
      rem = Math.floor(rem / 1000);
      i++;
    }
    return groups
      .map((o, k) => {
        const scale = esc[o.i] ?? ['', ''];
        const label = o.i === 0 ? tri(o.x) : o.i === 1 ? (o.x === 1 ? 'mil' : `${tri(o.x)} mil`) : `${tri(o.x)} ${o.x === 1 ? scale[0] : scale[1]}`;
        if (k === 0) return label;
        const isLast = k === groups.length - 1;
        return (isLast && (o.x < 100 || o.x % 100 === 0) ? ' e ' : ' ') + label;
      })
      .join('');
  };

  let out = '';
  if (reais) out = full(reais) + (reais === 1 ? ' real' : reais % 1_000_000 === 0 ? ' de reais' : ' reais');
  if (cent) out += (out ? ' e ' : '') + full(cent) + (cent === 1 ? ' centavo' : ' centavos');
  return out || 'zero real';
}
