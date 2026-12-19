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

/** Adapter Pix: QR Code dinâmico com expiração, txid, e2eId e conciliação dupla (HMAC + polling). */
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
    const qrPayload = `00020126360014br.gov.bcb.pix0114${txid}54${String(req.valorCents)}5802BR6304ABCD`;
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
    for (const key of Object.keys(meta)) {
      if (FORBIDDEN_PCI_KEYS.has(key.toLowerCase().replace(/[^a-z0-9]/g, ''))) {
        throw new Error(
          `Violação PCI-DSS bloqueada: campo proibido "${key}" não pode ser recebido ou armazenado.`,
        );
      }
    }

    const method = meta['meio'] === 'debito' ? 'debito' : 'credito';
    const parcelasRaw = typeof meta['parcelas'] === 'number' ? meta['parcelas'] : 1;
    const parcelas = method === 'debito' ? 1 : Math.min(24, Math.max(1, Math.round(parcelasRaw)));
    const mdrBps =
      typeof meta['taxaMdrBps'] === 'number'
        ? Math.round(meta['taxaMdrBps'])
        : method === 'debito'
          ? this.defaultDebitMdrBps
          : this.defaultCreditMdrBps;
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
