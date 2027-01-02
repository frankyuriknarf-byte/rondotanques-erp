import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { assertIntegerCents } from './splitCalculator.js';
import type { PaymentMethod, PaymentState } from './types.js';

export interface ChargeAdapterRequest {
  readonly pedidoId: string;
  readonly chaveIdempotencia: string;
  readonly valorCents: number;
  readonly metadata?: Record<string, unknown>;
}

export interface ChargeAdapterResponse {
  readonly estadoInicial: PaymentState;
  readonly taxaMdrBps: number;
  readonly taxaValorCents: number;
  readonly pix?: {
    readonly txid: string;
    readonly qrPayload: string;
    readonly expiraEmMs: number;
  };
  readonly card?: {
    readonly gatewayNome: string;
    readonly nsu: string;
    readonly codAutorizacao: string;
    readonly bandeira: string;
    readonly parcelas: number;
    readonly dataLiquidacaoIso: string;
  };
  readonly cash?: {
    readonly recebidoCents: number;
    readonly trocoCents: number;
  };
}

export interface PaymentAdapter {
  readonly name: string;
  readonly supportedMethods: readonly PaymentMethod[];
  createCharge(req: ChargeAdapterRequest, nowMs?: number): ChargeAdapterResponse;
}

/** Calcula assinatura HMAC-SHA256 para validação de webhooks Pix. */
export function signWebhookHmac(rawBody: string, secret: string): string {
  return createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

export const DEFAULT_WEBHOOK_MAX_SKEW_MS = 5 * 60 * 1000; // 5 minutos contra replay

/** Valida janela temporal do webhook para bloquear ataques de replay ou timestamps futuros. */
export function verifyWebhookTimestampWindow(
  eventTimestampMs: number,
  nowMs = Date.now(),
  maxSkewMs = DEFAULT_WEBHOOK_MAX_SKEW_MS,
): boolean {
  if (!Number.isFinite(eventTimestampMs) || eventTimestampMs <= 0) return false;
  return Math.abs(nowMs - eventTimestampMs) <= maxSkewMs;
}

export function verifyWebhookHmac(rawBody: string, providedHex: string, secret: string): boolean {
  const expected = Buffer.from(signWebhookHmac(rawBody, secret), 'hex');
  const providedClean = providedHex.trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(providedClean)) return false;
  const provided = Buffer.from(providedClean, 'hex');
  if (expected.length !== provided.length) return false;
  return timingSafeEqual(expected, provided);
}

function tlv(id: string, value: string): string {
  return `${id}${String(value.length).padStart(2, '0')}${value}`;
}

function crc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i += 1) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function assertNoForbiddenPciKeys(value: unknown, seen = new WeakSet<object>()): void {
  if (!value || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) assertNoForbiddenPciKeys(item, seen);
    return;
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_PCI_KEYS.has(key.toLowerCase().replace(/[^a-z0-9]/g, ''))) {
      throw new Error(
        `Violação PCI-DSS bloqueada: campo proibido "${key}" não pode ser recebido ou armazenado.`,
      );
    }
    assertNoForbiddenPciKeys(nested, seen);
  }
}

/** Adapter Pix: QR Code dinâmico EMVCo com CRC-16/CCITT válido, expiração e txid. */
export class PixPaymentAdapter implements PaymentAdapter {
  readonly name = 'pix-dynamic-adapter';
  readonly supportedMethods: readonly PaymentMethod[] = ['pix'];
  private readonly qrTtlMs: number;

  constructor(qrTtlMs = 30 * 60 * 1000) {
    this.qrTtlMs = qrTtlMs;
  }

  createCharge(req: ChargeAdapterRequest, nowMs = Date.now()): ChargeAdapterResponse {
    assertIntegerCents(req.valorCents, 'valorCents');
    const txid = `RTQ${randomBytes(10).toString('hex').toUpperCase()}`;
    const amountStr = (req.valorCents / 100).toFixed(2);
    const merchantKey =
      typeof req.metadata?.['pixKey'] === 'string' && req.metadata['pixKey'].trim()
        ? req.metadata['pixKey'].trim()
        : txid;
    const merchantAccount = tlv('00', 'br.gov.bcb.pix') + tlv('01', merchantKey);
    const additionalData = tlv('05', txid);
    const bodyWithoutCrc =
      tlv('00', '01') +
      tlv('26', merchantAccount) +
      tlv('52', '0000') +
      tlv('53', '986') +
      tlv('54', amountStr) +
      tlv('58', 'BR') +
      tlv('59', 'RONDOTANQUES') +
      tlv('60', 'VILHENA') +
      tlv('62', additionalData) +
      '6304';
    const qrPayload = bodyWithoutCrc + crc16Ccitt(bodyWithoutCrc);
    return {
      estadoInicial: 'Pendente',
      taxaMdrBps: 0,
      taxaValorCents: 0,
      pix: {
        txid,
        qrPayload,
        expiraEmMs: nowMs + this.qrTtlMs,
      },
    };
  }
}

const FORBIDDEN_PCI_KEYS = new Set([
  'pan',
  'cardnumber',
  'numerocartao',
  'cvv',
  'cvc',
  'securitycode',
  'codigoseguranca',
  'track1',
  'track2',
]);

/**
 * Adapter de Cartão Crédito/Débito agnóstico a gateways e maquininhas (Stone, Rede, Cielo, PagBank).
 * Conformidade PCI-DSS: rejeita imediatamente qualquer tentativa de trafegar PAN ou CVV.
 */
export class CardPaymentAdapter implements PaymentAdapter {
  readonly name: string;
  readonly supportedMethods: readonly PaymentMethod[] = ['credito', 'debito'];
  private readonly defaultDebitMdrBps: number;
  private readonly defaultCreditMdrBps: number;

  constructor(options?: { name?: string; debitMdrBps?: number; creditMdrBps?: number }) {
    this.name = options?.name ?? 'card-gateway-adapter';
    this.defaultDebitMdrBps = options?.debitMdrBps ?? 149; // 1,49%
    this.defaultCreditMdrBps = options?.creditMdrBps ?? 319; // 3,19%
  }

  createCharge(req: ChargeAdapterRequest, nowMs = Date.now()): ChargeAdapterResponse {
    assertIntegerCents(req.valorCents, 'valorCents');
    const meta = req.metadata ?? {};
    assertNoForbiddenPciKeys(meta);

    const method = meta['meio'] === 'debito' ? 'debito' : 'credito';
    const parcelasRaw = typeof meta['parcelas'] === 'number' ? meta['parcelas'] : 1;
    const parcelas = method === 'debito' ? 1 : Math.min(24, Math.max(1, Math.round(parcelasRaw)));
    const mdrBps =
      typeof meta['taxaMdrBps'] === 'number'
        ? Math.round(meta['taxaMdrBps'])
        : method === 'debito'
          ? this.defaultDebitMdrBps
          : this.defaultCreditMdrBps;
    if (!Number.isInteger(mdrBps) || mdrBps < 0 || mdrBps > 10_000) {
      throw new Error(`Taxa MDR inválida (esperado 0..10000 bps, recebido ${String(mdrBps)}).`);
    }
    const taxaValorCents = Math.round((req.valorCents * mdrBps) / 10_000);
    const settleDays = method === 'debito' ? 1 : 30;
    const settleDate = new Date(nowMs + settleDays * 86_400_000).toISOString().slice(0, 10);

    return {
      estadoInicial: 'Autorizado',
      taxaMdrBps: mdrBps,
      taxaValorCents,
      card: {
        gatewayNome: typeof meta['gatewayNome'] === 'string' ? meta['gatewayNome'] : this.name,
        nsu:
          typeof meta['nsu'] === 'string' && meta['nsu'].trim()
            ? meta['nsu'].trim()
            : `NSU${randomBytes(4).toString('hex').toUpperCase()}`,
        codAutorizacao:
          typeof meta['codigoAutorizacao'] === 'string' && meta['codigoAutorizacao'].trim()
            ? meta['codigoAutorizacao'].trim()
            : randomBytes(3).toString('hex').toUpperCase(),
        bandeira: typeof meta['bandeira'] === 'string' ? meta['bandeira'] : 'Visa',
        parcelas,
        dataLiquidacaoIso:
          typeof meta['dataLiquidacaoIso'] === 'string' ? meta['dataLiquidacaoIso'] : settleDate,
      },
    };
  }
}

/** Adapter Dinheiro: calcula troco automaticamente e exige valor recebido >= valor aplicado. */
export class CashPaymentAdapter implements PaymentAdapter {
  readonly name = 'cash-register-adapter';
  readonly supportedMethods: readonly PaymentMethod[] = ['dinheiro'];

  createCharge(req: ChargeAdapterRequest): ChargeAdapterResponse {
    assertIntegerCents(req.valorCents, 'valorCents');
    const recebido =
      typeof req.metadata?.['valorRecebidoCents'] === 'number'
        ? req.metadata['valorRecebidoCents']
        : req.valorCents;
    assertIntegerCents(recebido, 'valorRecebidoCents');
    if (recebido < req.valorCents) {
      throw new Error('Valor recebido em dinheiro é inferior ao valor aplicado.');
    }
    return {
      estadoInicial: 'Pago',
      taxaMdrBps: 0,
      taxaValorCents: 0,
      cash: {
        recebidoCents: recebido,
        trocoCents: recebido - req.valorCents,
      },
    };
  }
}

/** Adapter Cheque: inicia em Pendente até compensação bancária. */
export class CheckPaymentAdapter implements PaymentAdapter {
  readonly name = 'check-lifecycle-adapter';
  readonly supportedMethods: readonly PaymentMethod[] = ['cheque'];

  createCharge(req: ChargeAdapterRequest): ChargeAdapterResponse {
    assertIntegerCents(req.valorCents, 'valorCents');
    return {
      estadoInicial: 'Pendente',
      taxaMdrBps: 0,
      taxaValorCents: 0,
    };
  }
}
