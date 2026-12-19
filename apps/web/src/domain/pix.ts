import QRCode from 'qrcode';
import { digitsOnly, isValidCnpj, isValidCpf } from './brLookup.js';
import { EMPRESA_FIXA, EMPRESA_PAGAMENTO } from './constants.js';
import type { CompanyConfig, ErpDatabase } from './types.js';

const PIX_GUI = 'br.gov.bcb.pix';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PixKeyKind = 'cnpj' | 'cpf' | 'email' | 'evp' | 'telefone' | 'chave';

export interface CompanyPaymentProfile {
  banco: string;
  agencia: string;
  conta: string;
  pixChave: string;
  pixTitular: string;
  merchantName: string;
  merchantCity: string;
}

export interface PixBrCodeInput {
  pixKey: string;
  merchantName: string;
  merchantCity: string;
  amountCents?: number;
  txid?: string;
  description?: string;
}

export type PixPayloadResult =
  | {
      ok: true;
      brCode: string;
      normalizedKey: string;
      keyKind: PixKeyKind;
      txid: string;
      amountCents: number;
      amountStr: string | null;
      merchantName: string;
      merchantCity: string;
      crc: string;
    }
  | {
      ok: false;
      error: string;
    };

export interface PixVerificationResult {
  valid: boolean;
  tags: Record<string, string>;
  pixKey?: string;
  merchantName?: string;
  merchantCity?: string;
  amountStr?: string;
  txid?: string;
  crcActual?: string;
  crcExpected?: string;
  error?: string;
}

/** Resolve dados bancários e Chave Pix da empresa com fallback seguro para Sicoob Credisul / Franciele. */
export function resolveCompanyPaymentProfile(
  config: Pick<
    CompanyConfig,
    'empresa' | 'cidade' | 'banco' | 'agencia' | 'conta' | 'pixChave' | 'pixTitular'
  >,
): CompanyPaymentProfile {
  const banco = config.banco?.trim() || EMPRESA_PAGAMENTO.banco;
  const agencia = config.agencia?.trim() || EMPRESA_PAGAMENTO.agencia;
  const conta = config.conta?.trim() || EMPRESA_PAGAMENTO.conta;
  const pixChave = config.pixChave?.trim() || EMPRESA_PAGAMENTO.pixChave;
  const pixTitular = config.pixTitular?.trim() || EMPRESA_PAGAMENTO.pixTitular;
  const merchantName = config.empresa.trim() || EMPRESA_FIXA.empresa;
  const merchantCity = config.cidade.trim() || EMPRESA_FIXA.cidade;

  return {
    banco,
    agencia,
    conta,
    pixChave,
    pixTitular,
    merchantName,
    merchantCity,
  };
}

/** Remove acentuação, símbolos inválidos e limita o comprimento para campos EMV ASCII. */
export function sanitizeEmvAscii(text: string | undefined | null, maxLen: number): string {
  const clean = (text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 .\-/&]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
  return clean.slice(0, maxLen);
}

/** Extrai o nome da cidade sem UF (ex.: "Vilhena/RO" -> "VILHENA", "Ji-Paraná/RO" -> "JI-PARANA") dentro de 15 caracteres EMV. */
export function sanitizeMerchantCity(city: string | undefined | null): string {
  const withoutUf = (city ?? '').trim().replace(/\s*[/\-]\s*[A-Za-z]{2}\s*$/, '');
  return sanitizeEmvAscii(withoutUf, 15) || 'VILHENA';
}

/** Normaliza TXID de Pix estático para `[A-Za-z0-9]{1,25}` ou `'***'` quando vazio. */
export function sanitizePixTxid(raw?: string | null): string {
  const clean = (raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(0, 25);
  return clean || '***';
}

const MAX_EMV_VALUE_LEN = 99;
const MAX_PIX_KEY_LEN = 77;
const ASCII_PRINTABLE_RE = /^[\x20-\x7E]+$/;
const CPF_FMT_RE = /^\d{3}\.\d{3}\.\d{3}-\d{2}$/;
const CNPJ_FMT_RE = /^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/;

/** Identifica e normaliza Chave Pix para o formato aceito no subcampo `26.01` do Bacen. */
export function normalizePixKey(rawKey: string | undefined | null): {
  ok: true;
  normalized: string;
  kind: PixKeyKind;
} | {
  ok: false;
  error: string;
} {
  const trimmed = (rawKey ?? '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Chave Pix não informada.' };
  }
  if (!ASCII_PRINTABLE_RE.test(trimmed)) {
    return { ok: false, error: 'Chave Pix deve conter apenas caracteres ASCII válidos sem acentos.' };
  }
  if (UUID_RE.test(trimmed)) {
    return { ok: true, normalized: trimmed.toLowerCase(), kind: 'evp' };
  }
  if (trimmed.includes('@')) {
    const email = trimmed.toLowerCase();
    if (email.length > MAX_PIX_KEY_LEN || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { ok: false, error: 'E-mail de chave Pix inválido ou excede 77 caracteres.' };
    }
    return { ok: true, normalized: email, kind: 'email' };
  }

  const digits = digitsOnly(trimmed);
  if (!trimmed.startsWith('+') && digits.length === 14 && isValidCnpj(digits)) {
    return { ok: true, normalized: digits, kind: 'cnpj' };
  }
  if (CNPJ_FMT_RE.test(trimmed) || (trimmed.includes('/') && digits.length === 14)) {
    return { ok: false, error: 'CNPJ da chave Pix inválido.' };
  }
  if (!trimmed.startsWith('+') && digits.length === 11 && isValidCpf(digits) && !/[()]/.test(trimmed)) {
    return { ok: true, normalized: digits, kind: 'cpf' };
  }
  if (CPF_FMT_RE.test(trimmed) || (trimmed.includes('.') && !trimmed.startsWith('+') && digits.length === 11)) {
    return { ok: false, error: 'CPF da chave Pix inválido.' };
  }
  if (trimmed.startsWith('+') || (/^[+\d()\s-]+$/.test(trimmed) && (digits.length === 10 || digits.length === 11))) {
    const e164 = digits.startsWith('55') && (digits.length === 12 || digits.length === 13)
      ? `+${digits}`
      : `+55${digits}`;
    if (e164.length < 13 || e164.length > 15) {
      return { ok: false, error: 'Telefone de chave Pix inválido.' };
    }
    return { ok: true, normalized: e164, kind: 'telefone' };
  }

  if (/\s/.test(trimmed) || trimmed.length > MAX_PIX_KEY_LEN) {
    return { ok: false, error: 'Chave Pix inválida ou excede 77 caracteres no BR Code.' };
  }
  return { ok: true, normalized: trimmed, kind: 'chave' };
}

function emvTag(id: string, value: string): string {
  if (value.length > MAX_EMV_VALUE_LEN) {
    throw new Error(`Valor da tag EMV ${id} excede 99 caracteres.`);
  }
  const len = String(value.length).padStart(2, '0');
  return `${id}${len}${value}`;
}

/** Calcula CRC-16/CCITT-FALSE (polinômio 0x1021, inicial 0xFFFF) em 4 dígitos hexadecimais maiúsculos. */
export function computeCrc16Ccitt(payloadWith6304: string): string {
  const bytes = new TextEncoder().encode(payloadWith6304);
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** Gera string EMVCo BR Code (Pix Estático) válida com CRC-16 verificado. */
export function buildPixBrCode(input: PixBrCodeInput): PixPayloadResult {
  const keyInfo = normalizePixKey(input.pixKey);
  if (!keyInfo.ok) return keyInfo;

  if (input.amountCents !== undefined && (!Number.isFinite(input.amountCents) || input.amountCents < 0)) {
    return { ok: false, error: 'Valor Pix inválido.' };
  }
  const amountCents = Math.round(input.amountCents ?? 0);
  if (amountCents > 999_999_999) {
    return { ok: false, error: 'Valor Pix excede o limite suportado.' };
  }

  const guiField = emvTag('00', PIX_GUI);
  const keyField = emvTag('01', keyInfo.normalized);
  const maxDescLen = MAX_EMV_VALUE_LEN - guiField.length - keyField.length - 4;
  const cleanDesc = maxDescLen > 0 ? sanitizeEmvAscii(input.description, maxDescLen) : '';
  const merchantAccountValue = cleanDesc
    ? `${guiField}${keyField}${emvTag('02', cleanDesc)}`
    : `${guiField}${keyField}`;
  if (merchantAccountValue.length > MAX_EMV_VALUE_LEN) {
    return { ok: false, error: 'Bloco 26 do BR Code excede 99 caracteres.' };
  }

  const merchantName = sanitizeEmvAscii(input.merchantName, 25) || 'RONDOTANQUES ADESIVOS';
  const merchantCity = sanitizeMerchantCity(input.merchantCity);
  const txid = sanitizePixTxid(input.txid);
  const amountStr = amountCents > 0 ? (amountCents / 100).toFixed(2) : null;

  const parts = [
    emvTag('00', '01'),
    emvTag('26', merchantAccountValue),
    emvTag('52', '0000'),
    emvTag('53', '986'),
    ...(amountStr ? [emvTag('54', amountStr)] : []),
    emvTag('58', 'BR'),
    emvTag('59', merchantName),
    emvTag('60', merchantCity),
    emvTag('62', emvTag('05', txid)),
  ];

  const payloadWithoutCrc = `${parts.join('')}6304`;
  const crc = computeCrc16Ccitt(payloadWithoutCrc);
  return {
    ok: true,
    brCode: `${payloadWithoutCrc}${crc}`,
    normalizedKey: keyInfo.normalized,
    keyKind: keyInfo.kind,
    txid,
    amountCents,
    amountStr,
    merchantName,
    merchantCity,
    crc,
  };
}

/** Atalho de domínio que combina a configuração bancária da empresa ao BR Code do serviço. */
export function buildCompanyServicePix(
  config: Pick<
    CompanyConfig,
    'empresa' | 'cidade' | 'banco' | 'agencia' | 'conta' | 'pixChave' | 'pixTitular'
  >,
  opts: { amountCents?: number; txid?: string; description?: string },
): { profile: CompanyPaymentProfile; payload: PixPayloadResult } {
  const profile = resolveCompanyPaymentProfile(config);
  const payload = buildPixBrCode({
    pixKey: profile.pixChave,
    merchantName: profile.merchantName,
    merchantCity: profile.merchantCity,
    ...(opts.amountCents !== undefined ? { amountCents: opts.amountCents } : {}),
    ...(opts.txid !== undefined ? { txid: opts.txid } : {}),
    ...(opts.description !== undefined ? { description: opts.description } : {}),
  });
  return { profile, payload };
}

function parseEmvTlvs(raw: string): { ok: true; tags: Record<string, string> } | { ok: false; error: string } {
  const tags: Record<string, string> = {};
  let cursor = 0;
  while (cursor < raw.length) {
    if (cursor + 4 > raw.length) {
      return { ok: false, error: 'Bloco EMV truncado.' };
    }
    const id = raw.slice(cursor, cursor + 2);
    const lenStr = raw.slice(cursor + 2, cursor + 4);
    if (!/^\d{2}$/.test(lenStr)) {
      return { ok: false, error: `Tamanho inválido na tag ${id}.` };
    }
    const len = Number(lenStr);
    const start = cursor + 4;
    const end = start + len;
    if (end > raw.length) {
      return { ok: false, error: `Comprimento excedido na tag ${id}.` };
    }
    tags[id] = raw.slice(start, end);
    cursor = end;
  }
  return { ok: true, tags };
}

/** Decodifica e valida estrutura TLV + CRC-16/CCITT de uma string BR Code. */
export function verifyPixBrCode(brCode: string): PixVerificationResult {
  const trimmed = brCode.trim();
  if (trimmed.length < 24 || !trimmed.slice(0, -4).endsWith('6304')) {
    return { valid: false, tags: {}, error: 'Tag final 6304 de CRC ausente.' };
  }
  const crcActual = trimmed.slice(-4).toUpperCase();
  const crcExpected = computeCrc16Ccitt(trimmed.slice(0, -4));
  const parsed = parseEmvTlvs(trimmed);
  if (!parsed.ok) {
    return { valid: false, tags: {}, crcActual, crcExpected, error: parsed.error };
  }

  const tag26 = parsed.tags['26'] ? parseEmvTlvs(parsed.tags['26']) : null;
  const tag62 = parsed.tags['62'] ? parseEmvTlvs(parsed.tags['62']) : null;
  const valid =
    crcActual === crcExpected &&
    parsed.tags['00'] === '01' &&
    Boolean(parsed.tags['52']) &&
    parsed.tags['53'] === '986' &&
    parsed.tags['58'] === 'BR' &&
    Boolean(parsed.tags['59']) &&
    Boolean(parsed.tags['60']) &&
    parsed.tags['63'] === crcActual &&
    Boolean(tag26?.ok && tag26.tags['00'] === PIX_GUI && tag26.tags['01']) &&
    Boolean(tag62?.ok && tag62.tags['05']);

  const pixKey = tag26?.ok ? tag26.tags['01'] : undefined;
  const merchantName = parsed.tags['59'];
  const merchantCity = parsed.tags['60'];
  const amountStr = parsed.tags['54'];
  const txid = tag62?.ok ? tag62.tags['05'] : undefined;

  return {
    valid,
    tags: parsed.tags,
    ...(pixKey !== undefined ? { pixKey } : {}),
    ...(merchantName !== undefined ? { merchantName } : {}),
    ...(merchantCity !== undefined ? { merchantCity } : {}),
    ...(amountStr !== undefined ? { amountStr } : {}),
    ...(txid !== undefined ? { txid } : {}),
    crcActual,
    crcExpected,
    ...(valid ? {} : { error: 'Checksum CRC-16 ou campos obrigatórios inválidos.' }),
  };
}

/** Extrai viewBox e caminho SVG vetorial único e síncrono para o QR Code. */
export function getPixQrVector(
  brCode: string,
  margin = 2,
): { totalView: number; pathData: string } {
  const safeMargin = Math.max(2, margin);
  const qr = QRCode.create(brCode, { errorCorrectionLevel: 'M' });
  const modulesCount = qr.modules.size;
  const totalView = modulesCount + safeMargin * 2;
  const pathSegments: string[] = [];

  for (let row = 0; row < modulesCount; row++) {
    for (let col = 0; col < modulesCount; col++) {
      if (qr.modules.get(row, col)) {
        pathSegments.push(`M${col + safeMargin},${row + safeMargin}h1v1h-1z`);
      }
    }
  }

  return { totalView, pathData: pathSegments.join('') };
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const SYNTHETIC_PROOF_RE = /^(PIX|CARTAO|BAIXA)[_-]/i;

/** Valida referência de quitação para impedir strings sintéticas de botão e duplicidade entre ordens ou parcelas pagas. */
export function validateSettlementProof(
  forma: string,
  rawRef: string | undefined,
  db: Pick<ErpDatabase, 'financeiro'>,
  opts: { orderId?: string; isReceivable?: boolean; excludeEntryIds?: ReadonlySet<string> } = {},
): { ok: true; normalizedRef: string } | { ok: false; error: string } {
  const trimmed = (rawRef ?? '').trim();
  const isReceivable = opts.isReceivable ?? true;

  if (SYNTHETIC_PROOF_RE.test(trimmed)) {
    return { ok: false, error: 'Informe o identificador real do comprovante (código sintético interno não é aceito).' };
  }

  const lowForma = forma.toLowerCase();
  if (isReceivable && lowForma.includes('pix')) {
    if (!/^[A-Za-z0-9._-]{6,64}$/.test(trimmed) || !/[A-Za-z0-9]{2}/.test(trimmed)) {
      return { ok: false, error: 'Para pagamento via Pix, informe o código E2E/Identificador real (mínimo 6 caracteres alfanuméricos).' };
    }
  } else if (isReceivable && (lowForma.includes('cart') || lowForma.includes('créd') || lowForma.includes('déb'))) {
    const digitsCount = (trimmed.match(/\d/g) ?? []).length;
    if (trimmed.length < 4 || digitsCount < 2) {
      return { ok: false, error: 'Para pagamento em Cartão, informe o NSU/autorização real (mínimo 4 caracteres com dígitos).' };
    }
  }

  if (trimmed) {
    const normProof = trimmed.toLowerCase();
    const collision = db.financeiro.find((f) => {
      if (f.cancelado || !f.pago) return false;
      if (opts.excludeEntryIds?.has(f.id)) return false;
      const existing = f.verificacaoRef?.trim().toLowerCase();
      if (!existing || existing !== normProof) return false;
      if (!opts.excludeEntryIds && opts.orderId && f.ref === opts.orderId) return false;
      return true;
    });
    if (collision) {
      return {
        ok: false,
        error: `Comprovante "${trimmed}" já utilizado no lançamento ${collision.codigo}.`,
      };
    }
  }

  return { ok: true, normalizedRef: trimmed };
}

/** Renderiza QR Code vetorial SVG síncrono pronto para documentos impressos A4 e download. */
export function renderPixQrSvg(
  brCode: string,
  opts: { sizePx?: number; margin?: number; label?: string } = {},
): string {
  const sizePx = Math.max(88, opts.sizePx ?? 168);
  const label = escapeXmlAttr(opts.label ?? 'QR Code Pix para pagamento');
  const { totalView, pathData } = getPixQrVector(brCode, opts.margin ?? 2);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalView} ${totalView}" width="${sizePx}" height="${sizePx}" role="img" aria-label="${label}" shape-rendering="crispEdges"><rect width="${totalView}" height="${totalView}" fill="#FFFFFF" rx="3"/><path d="${pathData}" fill="#111214"/></svg>`;
}
