import { formatDateBr, isoOfTs, normText } from './dates.js';
import { parseMoneyToCents } from './money.js';
import type { ErpDatabase, FinancialEntry } from './types.js';

export type FinancialNumericFilter =
  | { kind: 'range'; minCents: number; maxCents: number; rawToken: string }
  | { kind: 'gt' | 'gte' | 'lt' | 'lte'; valueCents: number; rawToken: string }
  | { kind: 'approx'; valueCents: number; toleranceCents: number; rawToken: string };

export interface ParsedFinancialQuery {
  raw: string;
  numericFilters: FinancialNumericFilter[];
  months: number[];
  yearMonths: string[];
  dateTokens: string[];
  textTokens: string[];
}

export interface IndexedFinancialEntry {
  entry: FinancialEntry;
  searchText: string;
  digitChunks: string[];
  months: Set<number>;
  yearMonths: Set<string>;
  datesBr: Set<string>;
}

export interface FinancialSearchResult {
  items: FinancialEntry[];
  count: number;
  totalCents: number;
  parsed: ParsedFinancialQuery;
}

const MONTH_NAME_TO_NUM: Record<string, number> = {
  janeiro: 1,
  jan: 1,
  fevereiro: 2,
  fev: 2,
  marco: 3,
  mar: 3,
  abril: 4,
  abr: 4,
  maio: 5,
  mai: 5,
  junho: 6,
  jun: 6,
  julho: 7,
  jul: 7,
  agosto: 8,
  ago: 8,
  setembro: 9,
  set: 9,
  outubro: 10,
  out: 10,
  novembro: 11,
  nov: 11,
  dezembro: 12,
  dez: 12,
};

const CODE_PREFIX_RE = /^(?:ov|fin|rec|orc|rf|oc|nf|cli|for|pat|lote|l\d{4})-[a-z0-9-]+$/i;
const MONEY_NUM_PART = '\\d{1,3}(?:\\.\\d{3})*(?:,\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?';
const RANGE_RE = new RegExp(`^(${MONEY_NUM_PART})-(${MONEY_NUM_PART})$`);
const OP_RE = new RegExp(`^(>=|<=|>|<)(${MONEY_NUM_PART})$`);
const PLAIN_MONEY_RE = new RegExp(`^(${MONEY_NUM_PART})$`);
const YEAR_MONTH_ISO_RE = /^(\d{4})-(\d{2})$/;
const MONTH_YEAR_BR_RE = /^(\d{2})\/(\d{4})$/;
const DATE_BR_RE = /^(\d{2})\/(\d{2})(?:\/(\d{4}))?$/;
const DATE_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isIntegerMoneyToken(token: string): boolean {
  return !token.includes(',') && !/\.\d{1,2}$/.test(token);
}

/** Faz o parse acento-insensível de buscas financeiras combinando texto, valores, faixas, operadores e datas. */
export function parseFinancialQuery(rawQuery: string): ParsedFinancialQuery {
  const raw = rawQuery;
  const numericFilters: FinancialNumericFilter[] = [];
  const months: number[] = [];
  const yearMonths: string[] = [];
  const dateTokens: string[] = [];
  const textTokens: string[] = [];

  // Normaliza espaçamentos como "> 500", "400 - 500", "R$ 450,45"
  const preprocessed = normText(raw)
    .replace(/r\$\s*/g, '')
    .replace(/(>=|<=|>|<)\s+/g, '$1')
    .replace(/(\d)\s*-\s*(\d)/g, (full, left: string, right: string, offset: number, source: string) => {
      const before = source.slice(Math.max(0, offset - 5), offset);
      // Preserva códigos e datas ISO (ex.: OV-00012, 2026-12-06, RF-2612-0001)
      if (/[a-z]-?$/i.test(before) || /^\d{4}-\d{2}/.test(source.slice(Math.max(0, offset - 3), offset + full.length + 3))) {
        return full;
      }
      return `${left}-${right}`;
    });

  const tokens = preprocessed.split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    const isoDateMatch = DATE_ISO_RE.exec(token);
    if (isoDateMatch) {
      const [, y, m, d] = isoDateMatch;
      if (y && m && d) {
        dateTokens.push(`${d}/${m}/${y}`);
      }
      continue;
    }

    const ymIsoMatch = YEAR_MONTH_ISO_RE.exec(token);
    if (ymIsoMatch) {
      const [, y, m] = ymIsoMatch;
      if (y && m && Number(m) >= 1 && Number(m) <= 12) {
        yearMonths.push(`${y}-${m}`);
        continue;
      }
    }

    const myBrMatch = MONTH_YEAR_BR_RE.exec(token);
    if (myBrMatch) {
      const [, m, y] = myBrMatch;
      if (y && m && Number(m) >= 1 && Number(m) <= 12) {
        yearMonths.push(`${y}-${m}`);
        continue;
      }
    }

    const brDateMatch = DATE_BR_RE.exec(token);
    if (brDateMatch) {
      dateTokens.push(token);
      continue;
    }

    const monthNum = MONTH_NAME_TO_NUM[token];
    if (monthNum !== undefined) {
      months.push(monthNum);
      continue;
    }

    if (CODE_PREFIX_RE.test(token)) {
      textTokens.push(token);
      continue;
    }

    const opMatch = OP_RE.exec(token);
    if (opMatch && opMatch[1] && opMatch[2]) {
      const opSymbol = opMatch[1];
      const kind = opSymbol === '>=' ? 'gte' : opSymbol === '<=' ? 'lte' : opSymbol === '>' ? 'gt' : 'lt';
      numericFilters.push({ kind, valueCents: parseMoneyToCents(opMatch[2]), rawToken: token });
      continue;
    }

    const rangeMatch = RANGE_RE.exec(token);
    if (rangeMatch && rangeMatch[1] && rangeMatch[2]) {
      const a = parseMoneyToCents(rangeMatch[1]);
      const b = parseMoneyToCents(rangeMatch[2]);
      numericFilters.push({
        kind: 'range',
        minCents: Math.min(a, b),
        maxCents: Math.max(a, b),
        rawToken: token,
      });
      continue;
    }

    if (PLAIN_MONEY_RE.test(token)) {
      const digitsOnly = token.replace(/\D/g, '');
      // Documentos longos (CPF/CNPJ com 11+ ou 8+ dígitos sem vírgula) entram como busca textual/documento
      if (isIntegerMoneyToken(token) && digitsOnly.length >= 8) {
        textTokens.push(token);
        continue;
      }
      const valueCents = parseMoneyToCents(token);
      const toleranceCents = isIntegerMoneyToken(token) ? 100 : 1;
      numericFilters.push({ kind: 'approx', valueCents, toleranceCents, rawToken: token });
      continue;
    }

    textTokens.push(token);
  }

  return { raw, numericFilters, months, yearMonths, dateTokens, textTokens };
}

function collectDateSets(entry: FinancialEntry): {
  months: Set<number>;
  yearMonths: Set<string>;
  datesBr: Set<string>;
} {
  const months = new Set<number>();
  const yearMonths = new Set<string>();
  const datesBr = new Set<string>();

  const isoValues: string[] = [entry.vencimento];
  if (entry.pagoEm) isoValues.push(entry.pagoEm);
  if (entry.criado && Number.isFinite(entry.criado)) isoValues.push(isoOfTs(entry.criado));

  for (const iso of isoValues) {
    const clean = iso.slice(0, 10);
    if (/^\d{4}-\d{2}/.test(clean)) {
      const ym = clean.slice(0, 7);
      const month = Number(clean.slice(5, 7));
      yearMonths.add(ym);
      if (month >= 1 && month <= 12) months.add(month);
    }
    const br = formatDateBr(clean);
    if (br !== '—') {
      datesBr.add(br);
      datesBr.add(br.slice(0, 5));
    }
  }
  return { months, yearMonths, datesBr };
}

/** Constrói índice normalizado de busca financeira com dados de pedidos, clientes, fornecedores e NF. */
export function buildFinancialSearchIndex(
  entries: readonly FinancialEntry[],
  db: ErpDatabase,
): IndexedFinancialEntry[] {
  const clientById = new Map(db.clientes.map((c) => [c.id, c]));
  const supplierById = new Map(db.fornecedores.map((s) => [s.id, s]));
  const orderById = new Map(db.pedidos.map((o) => [o.id, o]));

  return entries.map((entry) => {
    const client = entry.clienteId ? clientById.get(entry.clienteId) : undefined;
    const supplier = entry.fornecedorId ? supplierById.get(entry.fornecedorId) : undefined;
    const order = entry.ref ? orderById.get(entry.ref) : undefined;
    const { months, yearMonths, datesBr } = collectDateSets(entry);

    const parts = [
      entry.codigo,
      entry.recibo,
      entry.refCodigo,
      entry.descricao,
      entry.categoria,
      entry.sub,
      entry.forma,
      entry.modalidade,
      entry.documento,
      entry.verificacaoRef,
      entry.motivoCancel,
      entry.vencimento,
      entry.pagoEm,
      formatDateBr(entry.vencimento),
      formatDateBr(entry.pagoEm),
      entry.cancelado ? 'cancelado' : entry.pago ? 'pago liquidado baixado' : 'aberto pendente',
      client?.codigo,
      client?.nome,
      client?.doc,
      supplier?.codigo,
      supplier?.nome,
      supplier?.doc,
      order?.codigo,
      order?.ov,
      order?.rastreio,
      order?.nf?.numero ? `nf ${order.nf.numero} nf-${order.nf.numero}` : '',
      order?.nf?.chave,
    ];

    const searchText = normText(parts.filter(Boolean).join(' '));
    const digitChunks = [
      client?.doc,
      supplier?.doc,
      entry.documento,
      entry.codigo,
      entry.refCodigo,
      order?.codigo,
      order?.ov,
      order?.nf?.numero,
      order?.nf?.chave,
    ]
      .filter((v): v is string => Boolean(v))
      .map((v) => v.replace(/\D/g, ''))
      .filter((v) => v.length > 0);

    return { entry, searchText, digitChunks, months, yearMonths, datesBr };
  });
}

function matchesNumericFilter(
  filter: FinancialNumericFilter,
  indexed: IndexedFinancialEntry,
): boolean {
  const cents = indexed.entry.valorCents;
  switch (filter.kind) {
    case 'range':
      return cents >= filter.minCents && cents <= filter.maxCents;
    case 'gt':
      return cents > filter.valueCents;
    case 'gte':
      return cents >= filter.valueCents;
    case 'lt':
      return cents < filter.valueCents;
    case 'lte':
      return cents <= filter.valueCents;
    case 'approx': {
      const targetWhole = Math.floor(filter.valueCents / 100);
      const entryWhole = Math.floor(cents / 100);
      const byAmount =
        Math.abs(cents - filter.valueCents) <= filter.toleranceCents ||
        (filter.toleranceCents >= 100 && entryWhole === targetWhole);
      if (byAmount) return true;
      // Permite que números simples (ex.: "12" ou "482") também encontrem OV/FIN/NF correspondentes
      const rawDigits = filter.rawToken.replace(/\D/g, '');
      return rawDigits.length >= 2 && indexed.digitChunks.some((chunk) => chunk.includes(rawDigits));
    }
  }
}

/** Filtra lançamentos financeiros por texto, cliente/documento, código OV/FIN/NF, forma, data/mês e valor. */
export function filterFinancialEntries(
  entries: readonly FinancialEntry[],
  rawQuery: string,
  db: ErpDatabase,
): FinancialSearchResult {
  const parsed = parseFinancialQuery(rawQuery);
  const isEmpty =
    parsed.numericFilters.length === 0 &&
    parsed.months.length === 0 &&
    parsed.yearMonths.length === 0 &&
    parsed.dateTokens.length === 0 &&
    parsed.textTokens.length === 0;

  if (isEmpty) {
    const items = [...entries];
    return {
      items,
      count: items.length,
      totalCents: items.reduce((acc, f) => acc + f.valorCents, 0),
      parsed,
    };
  }

  const index = buildFinancialSearchIndex(entries, db);
  const items: FinancialEntry[] = [];

  for (const row of index) {
    if (!parsed.numericFilters.every((nf) => matchesNumericFilter(nf, row))) continue;
    if (!parsed.months.every((m) => row.months.has(m))) continue;
    if (!parsed.yearMonths.every((ym) => row.yearMonths.has(ym))) continue;
    if (!parsed.dateTokens.every((dt) => row.datesBr.has(dt))) continue;
    const textOk = parsed.textTokens.every((tok) => {
      if (row.searchText.includes(tok)) return true;
      const tokDigits = tok.replace(/\D/g, '');
      return tokDigits.length >= 4 && row.digitChunks.some((chunk) => chunk.includes(tokDigits));
    });
    if (!textOk) continue;
    items.push(row.entry);
  }

  return {
    items,
    count: items.length,
    totalCents: items.reduce((acc, f) => acc + f.valorCents, 0),
    parsed,
  };
}
