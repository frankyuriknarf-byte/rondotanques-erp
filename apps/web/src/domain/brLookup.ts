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
}

export const digitsOnly = (value: string | undefined | null): string => (value ?? '').replace(/\D/g, '');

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

export async function lookupCep(
  rawCep: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; data: CepLookupResult } | { ok: false; error: string }> {
  const d = digitsOnly(rawCep);
  if (d.length !== 8) return { ok: false, error: 'CEP deve conter 8 dígitos' };
  try {
    const payload = asObj(await fetchJsonSafe(`https://viacep.com.br/ws/${d}/json/`, fetchImpl));
    if (payload.erro) return { ok: false, error: 'CEP não encontrado' };
    const loc = asStr(payload.localidade);
    const uf = asStr(payload.uf);
    return {
      ok: true,
      data: {
        cep: d.replace(/(\d{5})(\d{3})/, '$1-$2'),
        logradouro: asStr(payload.logradouro),
        bairro: asStr(payload.bairro),
        cidade: loc && uf ? `${loc}/${uf}` : loc,
        complemento: asStr(payload.complemento),
      },
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Falha na consulta de CEP' };
  }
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
