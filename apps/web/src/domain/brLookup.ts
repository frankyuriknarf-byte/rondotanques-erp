import { formatPhone } from './dates.js';
import type { ErpDatabase } from './types.js';

export interface CpfFiscalRegion {
  regiao: string;
  ufs: string[];
  ufSugerida: string;
}

export const CPF_FISCAL_REGIONS: Record<string, CpfFiscalRegion> = {
  '0': { regiao: '10ª Região Fiscal (RS)', ufs: ['RS'], ufSugerida: 'RS' },
  '1': { regiao: '1ª Região Fiscal (DF/GO/MS/MT/TO)', ufs: ['DF', 'GO', 'MS', 'MT', 'TO'], ufSugerida: 'MT' },
  '2': { regiao: '2ª Região Fiscal (RO/AC/AM/AP/PA/RR)', ufs: ['RO', 'AC', 'AM', 'AP', 'PA', 'RR'], ufSugerida: 'RO' },
  '3': { regiao: '3ª Região Fiscal (CE/MA/PI)', ufs: ['CE', 'MA', 'PI'], ufSugerida: 'CE' },
  '4': { regiao: '4ª Região Fiscal (AL/PB/PE/RN)', ufs: ['AL', 'PB', 'PE', 'RN'], ufSugerida: 'PE' },
  '5': { regiao: '5ª Região Fiscal (BA/SE)', ufs: ['BA', 'SE'], ufSugerida: 'BA' },
  '6': { regiao: '6ª Região Fiscal (MG)', ufs: ['MG'], ufSugerida: 'MG' },
  '7': { regiao: '7ª Região Fiscal (ES/RJ)', ufs: ['ES', 'RJ'], ufSugerida: 'RJ' },
  '8': { regiao: '8ª Região Fiscal (SP)', ufs: ['SP'], ufSugerida: 'SP' },
  '9': { regiao: '9ª Região Fiscal (PR/SC)', ufs: ['PR', 'SC'], ufSugerida: 'PR' },
};

export interface CpfLocalMatch {
  origem: 'cliente' | 'autorizador';
  nome: string;
  fone: string;
  email: string;
  cidade: string;
  endereco: string;
}

export type CpfLookupResult =
  | {
      ok: true;
      cpf: string;
      regiaoFiscal: string;
      ufsPossiveis: string[];
      ufSugerida: string;
      localMatch: CpfLocalMatch | null;
      externalMatch?: { nome?: string; fone?: string; email?: string; cidade?: string };
    }
  | { ok: false; error: string };

const BLOCKED_EXTERNAL_HOST =
  /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?|169\.254\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/i;

export function isSafeExternalHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.replace('{cpf}', '00000000000'));
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || BLOCKED_EXTERNAL_HOST.test(host) || host.endsWith('.local') || host.endsWith('.internal')) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Valida CPF matematicamente, deriva a Região Fiscal / UF pelo 9º dígito,
 * busca correspondência instantânea na base local (clientes e autorizadores)
 * e, se configurado em Ajustes, consulta endpoint externo opcional.
 */
export async function lookupCpfProfile(rawCpf: string, db?: ErpDatabase): Promise<CpfLookupResult> {
  const cpf = digitsOnly(rawCpf);
  if (cpf.length !== 11) {
    return { ok: false, error: 'Informe os 11 dígitos do CPF.' };
  }
  if (!isValidCpf(cpf)) {
    return { ok: false, error: 'CPF inválido pelos dígitos verificadores.' };
  }

  const ninthDigit = cpf[8] ?? '2';
  const region = CPF_FISCAL_REGIONS[ninthDigit] ?? {
    regiao: '2ª Região Fiscal (RO/AC/AM/AP/PA/RR)',
    ufs: ['RO'],
    ufSugerida: 'RO',
  };

  let localMatch: CpfLocalMatch | null = null;
  if (db) {
    const cli = db.clientes.find((c) => digitsOnly(c.doc) === cpf);
    if (cli) {
      localMatch = {
        origem: 'cliente',
        nome: cli.nome,
        fone: cli.fone,
        email: cli.email,
        cidade: cli.cidade,
        endereco: cli.endereco,
      };
    } else {
      for (const ord of db.pedidos) {
        if (ord.autorizador && digitsOnly(ord.autorizador.documento) === cpf) {
          localMatch = {
            origem: 'autorizador',
            nome: ord.autorizador.nome,
            fone: ord.autorizador.contato,
            email: '',
            cidade: '',
            endereco: '',
          };
          break;
        }
      }
    }
  }

  const apiUrl = db?.config.cpfApiUrl?.trim();
  const apiToken = db?.config.cpfApiToken?.trim();
  if (!localMatch && apiUrl && isSafeExternalHttpsUrl(apiUrl)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const url = apiUrl.includes('{cpf}') ? apiUrl.replace('{cpf}', cpf) : `${apiUrl.replace(/\/$/, '')}/${cpf}`;
      const res = await fetch(url, {
        headers: apiToken ? { Authorization: `Bearer ${apiToken}`, Accept: 'application/json' } : { Accept: 'application/json' },
        redirect: 'error',
        signal: controller.signal,
      });
      if (res.ok) {
        const headersObj = res.headers as Headers | undefined;
        const ct = headersObj && typeof headersObj.get === 'function' ? (headersObj.get('content-type') ?? '') : '';
        if (!ct || ct.toLowerCase().includes('json')) {
          const data = (await res.json()) as Record<string, unknown>;
          const nome = typeof data.nome === 'string' ? data.nome : typeof data.name === 'string' ? data.name : '';
          if (nome) {
            return {
              ok: true,
              cpf,
              regiaoFiscal: region.regiao,
              ufsPossiveis: region.ufs,
              ufSugerida: region.ufSugerida,
              localMatch: null,
              externalMatch: {
                nome: titleCaseBr(nome),
                ...(typeof data.telefone === 'string' ? { fone: formatPhone(data.telefone) } : {}),
                ...(typeof data.email === 'string' ? { email: data.email } : {}),
                ...(typeof data.cidade === 'string' ? { cidade: data.cidade } : {}),
              },
            };
          }
        }
      }
    } catch {
      // Fallback silencioso para validação local offline
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    ok: true,
    cpf,
    regiaoFiscal: region.regiao,
    ufsPossiveis: region.ufs,
    ufSugerida: region.ufSugerida,
    localMatch,
  };
}

export interface CnpjLookupResult {
  nome: string;
  fantasia: string;
  situacao: string;
  cep: string;
  logradouro: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  endereco: string;
  fone: string;
  email: string;
}

export interface CepLookupResult {
  cep: string;
  logradouro: string;
  bairro: string;
  cidade: string;
  complemento: string;
  lat?: number;
  lng?: number;
}

export interface GoogleMapsUrlInput {
  endereco?: string | undefined;
  numero?: string | undefined;
  bairro?: string | undefined;
  cidade?: string | undefined;
  cep?: string | undefined;
  lat?: number | undefined;
  lng?: number | undefined;
  verifiedCoords?: boolean | undefined;
}

export const digitsOnly = (value: string | undefined | null): string => (value ?? '').replace(/\D/g, '');

export function formatCep(raw: string | undefined | null): string {
  const d = digitsOnly(raw).slice(0, 8);
  if (d.length <= 5) return d;
  return `${d.slice(0, 5)}-${d.slice(5)}`;
}

function splitCleanAddressParts(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .replace(/\s*·\s*/g, ', ')
    .split(',')
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function formatCityForGoogleMaps(raw: string | undefined): string {
  const cleaned = (raw ?? '').replace(/\s*·\s*/g, ', ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned.replace(/\s*\/\s*([A-Za-z]{2})$/, (_m, uf: string) => ` - ${uf.toUpperCase()}`);
}

export function buildGoogleMapsUrl(input: GoogleMapsUrlInput): string | null {
  const hasValidCoords =
    input.verifiedCoords === true &&
    typeof input.lat === 'number' &&
    typeof input.lng === 'number' &&
    Number.isFinite(input.lat) &&
    Number.isFinite(input.lng) &&
    input.lat >= -90 &&
    input.lat <= 90 &&
    input.lng >= -180 &&
    input.lng <= 180 &&
    !(input.lat === 0 && input.lng === 0);

  if (hasValidCoords) {
    return `https://www.google.com/maps/search/?api=1&query=${input.lat},${input.lng}`;
  }

  const rawTokens = [
    ...splitCleanAddressParts(input.endereco),
    ...splitCleanAddressParts(input.numero),
    ...splitCleanAddressParts(input.bairro),
    formatCityForGoogleMaps(input.cidade),
    formatCep(input.cep) || (input.cep?.trim() ?? ''),
  ].filter(Boolean);

  const seen = new Set<string>();
  const parts: string[] = [];
  for (const token of rawTokens) {
    const key = token.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    parts.push(token);
  }

  if (parts.length === 0) return null;
  if (!seen.has('brasil')) {
    parts.push('Brasil');
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(parts.join(', '))}`;
}

export function isValidCpf(raw: string): boolean {
  const c = digitsOnly(raw);
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  const calc = (len: number): number => {
    let sum = 0;
    for (let i = 0; i < len; i++) {
      sum += Number(c[i] ?? '0') * (len + 1 - i);
    }
    const rem = (sum * 10) % 11;
    return rem === 10 ? 0 : rem;
  };
  return calc(9) === Number(c[9] ?? '-1') && calc(10) === Number(c[10] ?? '-1');
}

export function isValidCnpj(raw: string): boolean {
  const c = digitsOnly(raw);
  if (c.length !== 14 || /^(\d)\1{13}$/.test(c)) return false;
  const calc = (len: number): number => {
    const weights = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < len; i++) {
      sum += Number(c[i] ?? '0') * (weights[i] ?? 0);
    }
    const rem = sum % 11;
    return rem < 2 ? 0 : 11 - rem;
  };
  return calc(12) === Number(c[12] ?? '-1') && calc(13) === Number(c[13] ?? '-1');
}

const KEEP_UPPER = /^(LTDA|EPP|ME|EIRELI|S\/A|SA|S\.A\.|MEI|CIA|RO|SP|MG|RJ|PR|SC|RS|GO|MT|MS|BA|PE|CE|PA|AM|AC|AP|RR|TO|MA|PI|RN|PB|AL|SE|ES|DF)$/;
const KEEP_LOWER = /^(de|da|do|das|dos|e|em)$/i;

export function titleCaseBr(text: string | undefined | null): string {
  return (text ?? '')
    .toLowerCase()
    .split(/(\s+|\/|-)/)
    .map((word, idx) => {
      const up = word.toUpperCase();
      if (KEEP_UPPER.test(up)) return up;
      if (idx > 0 && KEEP_LOWER.test(word)) return word;
      return word ? word.charAt(0).toUpperCase() + word.slice(1) : '';
    })
    .join('');
}

async function fetchJsonSafe(url: string, fetchImpl: typeof fetch): Promise<unknown> {
  const ac = new AbortController();
  const timer = globalThis.setTimeout(() => ac.abort(), 7000);
  try {
    const res = await fetchImpl(url, { signal: ac.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as unknown;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

function asStr(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

function asObj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

type CepProviderFetchResult =
  | { status: 'ok'; data: Record<string, unknown> }
  | { status: 'not_found' }
  | { status: 'error' };

const CEP_OFFLINE_ERROR =
  'Não foi possível consultar o CEP online (verifique a conexão ou preencha o endereço manualmente).';

function parseCoord(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : undefined;
  }
  return undefined;
}

async function fetchCepProvider(url: string, fetchImpl: typeof fetch): Promise<CepProviderFetchResult> {
  const ac = new AbortController();
  const timer = globalThis.setTimeout(() => ac.abort(), 7000);
  try {
    const res = await fetchImpl(url, { signal: ac.signal, headers: { Accept: 'application/json' } });
    if (res.status === 404) return { status: 'not_found' };
    if (!res.ok) return { status: 'error' };
    return { status: 'ok', data: asObj(await res.json()) };
  } catch {
    return { status: 'error' };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

function mapBrasilApiCep(d: string, payload: Record<string, unknown>): CepLookupResult | null {
  const city = asStr(payload.city).trim();
  const state = asStr(payload.state).trim().toUpperCase();
  const street = asStr(payload.street).trim();
  const neighborhood = asStr(payload.neighborhood).trim();
  if (!city && !street && !neighborhood) return null;

  const location = asObj(payload.location);
  const coords = asObj(location.coordinates);
  const lat = parseCoord(coords.latitude);
  const lng = parseCoord(coords.longitude);
  const hasCoords =
    lat !== undefined && lng !== undefined && !(lat === 0 && lng === 0) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

  return {
    cep: formatCep(d),
    logradouro: street,
    bairro: neighborhood,
    cidade: city && state ? `${city}/${state}` : city,
    complemento: '',
    ...(hasCoords ? { lat, lng } : {}),
  };
}

function mapViaLikeCep(d: string, payload: Record<string, unknown>): CepLookupResult | null {
  const loc = asStr(payload.localidade).trim();
  const uf = asStr(payload.uf).trim().toUpperCase();
  const logradouro = asStr(payload.logradouro).trim();
  const bairro = asStr(payload.bairro).trim();
  if (!loc && !logradouro && !bairro) return null;

  return {
    cep: formatCep(d),
    logradouro,
    bairro,
    cidade: loc && uf ? `${loc}/${uf}` : loc,
    complemento: asStr(payload.complemento).trim(),
  };
}

export async function lookupCep(
  rawCep: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; data: CepLookupResult } | { ok: false; error: string }> {
  const d = digitsOnly(rawCep);
  if (d.length !== 8) return { ok: false, error: 'CEP deve conter 8 dígitos.' };

  const providers: ReadonlyArray<{
    url: string;
    parse: (payload: Record<string, unknown>) => CepLookupResult | null | 'not_found';
  }> = [
    {
      url: `https://brasilapi.com.br/api/cep/v2/${d}`,
      parse: (payload) => mapBrasilApiCep(d, payload),
    },
    {
      url: `https://viacep.com.br/ws/${d}/json/`,
      parse: (payload) => (payload.erro ? 'not_found' : mapViaLikeCep(d, payload)),
    },
    {
      url: `https://opencep.com/v1/${d}.json`,
      parse: (payload) => mapViaLikeCep(d, payload),
    },
  ];

  let sawNotFound = false;
  let sawError = false;

  for (const provider of providers) {
    const res = await fetchCepProvider(provider.url, fetchImpl);
    if (res.status === 'not_found') {
      sawNotFound = true;
      continue;
    }
    if (res.status === 'error') {
      sawError = true;
      continue;
    }
    const parsed = provider.parse(res.data);
    if (parsed === 'not_found') {
      sawNotFound = true;
      continue;
    }
    if (parsed) {
      return { ok: true, data: parsed };
    }
    sawError = true;
  }

  if (sawNotFound && !sawError) {
    return { ok: false, error: 'CEP não encontrado nas bases públicas.' };
  }
  return { ok: false, error: CEP_OFFLINE_ERROR };
}

function mapBrasilApi(payload: Record<string, unknown>): CnpjLookupResult {
  const cepDigits = digitsOnly(asStr(payload.cep));
  const foneDigits = digitsOnly(asStr(payload.ddd_telefone_1));
  const street = [asStr(payload.descricao_tipo_de_logradouro), asStr(payload.logradouro)].filter(Boolean).join(' ');
  const logradouro = titleCaseBr(street);
  const numero = asStr(payload.numero);
  const complemento = titleCaseBr(asStr(payload.complemento));
  const bairro = titleCaseBr(asStr(payload.bairro));
  const municipio = titleCaseBr(asStr(payload.municipio));
  const uf = asStr(payload.uf).toUpperCase();
  const endereco = [[logradouro, numero].filter(Boolean).join(', '), complemento, bairro].filter(Boolean).join(' · ');

  return {
    nome: titleCaseBr(asStr(payload.razao_social)),
    fantasia: titleCaseBr(asStr(payload.nome_fantasia)),
    situacao: asStr(payload.descricao_situacao_cadastral) || 'Ativa',
    cep: cepDigits.length === 8 ? cepDigits.replace(/(\d{5})(\d{3})/, '$1-$2') : '',
    logradouro,
    numero,
    complemento,
    bairro,
    cidade: municipio && uf ? `${municipio}/${uf}` : municipio,
    endereco,
    fone: foneDigits ? formatPhone(foneDigits) : '',
    email: asStr(payload.email).toLowerCase(),
  };
}

function mapCnpjWs(payload: Record<string, unknown>): CnpjLookupResult {
  const est = asObj(payload.estabelecimento);
  const cid = asObj(est.cidade);
  const estado = asObj(est.estado);
  const cepDigits = digitsOnly(asStr(est.cep));
  const foneDigits = digitsOnly(`${asStr(est.ddd1)}${asStr(est.telefone1)}`);
  const logradouro = titleCaseBr([asStr(est.tipo_logradouro), asStr(est.logradouro)].filter(Boolean).join(' '));
  const numero = asStr(est.numero);
  const complemento = titleCaseBr(asStr(est.complemento));
  const bairro = titleCaseBr(asStr(est.bairro));
  const cidadeNome = titleCaseBr(asStr(cid.nome));
  const uf = asStr(estado.sigla).toUpperCase();
  const endereco = [[logradouro, numero].filter(Boolean).join(', '), complemento, bairro].filter(Boolean).join(' · ');

  return {
    nome: titleCaseBr(asStr(payload.razao_social)),
    fantasia: titleCaseBr(asStr(est.nome_fantasia)),
    situacao: asStr(est.situacao_cadastral) || 'Ativa',
    cep: cepDigits.length === 8 ? cepDigits.replace(/(\d{5})(\d{3})/, '$1-$2') : '',
    logradouro,
    numero,
    complemento,
    bairro,
    cidade: cidadeNome && uf ? `${cidadeNome}/${uf}` : cidadeNome,
    endereco,
    fone: foneDigits ? formatPhone(foneDigits) : '',
    email: asStr(est.email).toLowerCase(),
  };
}

export async function lookupCnpj(
  rawCnpj: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; data: CnpjLookupResult } | { ok: false; error: string }> {
  const d = digitsOnly(rawCnpj);
  if (!isValidCnpj(d)) return { ok: false, error: 'CNPJ inválido' };

  try {
    const primary = asObj(await fetchJsonSafe(`https://brasilapi.com.br/api/cnpj/v1/${d}`, fetchImpl));
    if (asStr(primary.razao_social)) {
      return { ok: true, data: mapBrasilApi(primary) };
    }
  } catch {
    // Tenta fallback caso BrasilAPI falhe ou bloqueie CORS/rate limit
  }

  try {
    const secondary = asObj(await fetchJsonSafe(`https://publica.cnpj.ws/cnpj/${d}`, fetchImpl));
    if (asStr(secondary.razao_social)) {
      return { ok: true, data: mapCnpjWs(secondary) };
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Consulta indisponível (${err.message})` : 'Serviço de CNPJ indisponível',
    };
  }

  return { ok: false, error: 'CNPJ não encontrado nas bases públicas' };
}
