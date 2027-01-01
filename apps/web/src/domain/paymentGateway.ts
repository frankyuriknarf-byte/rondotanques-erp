export type PaymentGatewayMethod = 'pix' | 'cartao';
export type PaymentChargeStatus = 'pendente' | 'pago' | 'expirado';

export interface PaymentGatewayConfig {
  webhookUrl?: string | undefined;
  timeoutMs?: number | undefined;
  fetchImpl?: typeof fetch | undefined;
}

export interface DynamicChargeRequest {
  amountCents: number;
  txid: string;
  description: string;
  method: PaymentGatewayMethod;
  customerName?: string | undefined;
  customerDoc?: string | undefined;
  metadata?: Record<string, string> | undefined;
}

export type DynamicChargeResult =
  | {
      ok: true;
      configured: true;
      chargeId: string;
      status: PaymentChargeStatus;
      qrCodePayload?: string;
      paymentUrl?: string;
      paidAt?: string;
      endToEndId?: string;
      nsu?: string;
    }
  | {
      ok: false;
      configured: boolean;
      error: string;
    };

export const UNCONFIGURED_GATEWAY_MESSAGE =
  'Conciliação automática aguardando provedor API Pix/Cartão (configure VITE_PAYMENT_WEBHOOK_URL para Sicoob API Pix, Asaas, Mercado Pago ou Stone).';

const INVALID_WEBHOOK_URL_MESSAGE =
  'URL do provedor de pagamento inválida: utilize HTTPS obrigatório (HTTP permitido apenas em localhost).';

const DEFAULT_TIMEOUT_MS = 8000;
const LOCALHOST_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function readConfiguredWebhookUrl(cfg?: PaymentGatewayConfig): string {
  if (cfg?.webhookUrl !== undefined) {
    return cfg.webhookUrl.trim();
  }
  const envObj = import.meta.env as Record<string, unknown>;
  const envUrl = envObj.VITE_PAYMENT_WEBHOOK_URL;
  return typeof envUrl === 'string' ? envUrl.trim() : '';
}

export function isValidGatewayWebhookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username || parsed.password) return false;
    if (parsed.protocol === 'https:') return Boolean(parsed.hostname);
    if (parsed.protocol === 'http:') {
      return LOCALHOST_HOSTS.has(parsed.hostname.toLowerCase());
    }
    return false;
  } catch {
    return false;
  }
}

export function isPaymentGatewayConfigured(cfg?: PaymentGatewayConfig): boolean {
  const url = readConfiguredWebhookUrl(cfg);
  return Boolean(url) && isValidGatewayWebhookUrl(url);
}

function resolveValidatedBaseUrl(cfg?: PaymentGatewayConfig): { ok: true; baseUrl: string } | { ok: false; error: string } {
  const raw = readConfiguredWebhookUrl(cfg);
  if (!raw) {
    return { ok: false, error: UNCONFIGURED_GATEWAY_MESSAGE };
  }
  if (!isValidGatewayWebhookUrl(raw)) {
    return { ok: false, error: INVALID_WEBHOOK_URL_MESSAGE };
  }
  return { ok: true, baseUrl: raw.replace(/\/+$/, '') };
}

function normalizeStatus(value: unknown): PaymentChargeStatus {
  if (value === 'pago' || value === 'paid' || value === 'confirmed' || value === 'received') return 'pago';
  if (value === 'expirado' || value === 'expired' || value === 'canceled' || value === 'cancelled') return 'expirado';
  return 'pendente';
}

function asOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function parseChargeResponse(payload: unknown): DynamicChargeResult {
  if (!payload || typeof payload !== 'object') {
    return { ok: false, configured: true, error: 'Resposta inválida do provedor de pagamento.' };
  }
  const data = payload as Record<string, unknown>;
  const chargeId = asOptionalString(data.chargeId) ?? asOptionalString(data.id);
  if (!chargeId) {
    return { ok: false, configured: true, error: 'Provedor não retornou identificador da cobrança.' };
  }

  const qrCodePayload = asOptionalString(data.qrCodePayload) ?? asOptionalString(data.brCode);
  const paymentUrl = asOptionalString(data.paymentUrl);
  const paidAt = asOptionalString(data.paidAt);
  const endToEndId = asOptionalString(data.endToEndId);
  const nsu = asOptionalString(data.nsu);

  return {
    ok: true,
    configured: true,
    chargeId,
    status: normalizeStatus(data.status),
    ...(qrCodePayload ? { qrCodePayload } : {}),
    ...(paymentUrl ? { paymentUrl } : {}),
    ...(paidAt ? { paidAt } : {}),
    ...(endToEndId ? { endToEndId } : {}),
    ...(nsu ? { nsu } : {}),
  };
}

async function requestGatewayJson(
  url: string,
  init: RequestInit,
  cfg?: PaymentGatewayConfig,
): Promise<DynamicChargeResult> {
  const fetchImpl = cfg?.fetchImpl ?? fetch;
  const timeoutMs = cfg?.timeoutMs && cfg.timeoutMs > 0 ? cfg.timeoutMs : DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(url, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
      redirect: 'error',
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        ok: false,
        configured: true,
        error: `Falha no provedor de pagamento (HTTP ${res.status}).`,
      };
    }
    const payload = (await res.json()) as unknown;
    return parseChargeResponse(payload);
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      configured: true,
      error: isAbort
        ? 'Tempo limite excedido ao consultar o provedor de pagamento.'
        : 'Não foi possível comunicar com o provedor de pagamento.',
    };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export async function createDynamicPaymentCharge(
  req: DynamicChargeRequest,
  cfg?: PaymentGatewayConfig,
): Promise<DynamicChargeResult> {
  const base = resolveValidatedBaseUrl(cfg);
  if (!base.ok) {
    return { ok: false, configured: false, error: base.error };
  }
  if (!Number.isFinite(req.amountCents) || req.amountCents <= 0) {
    return { ok: false, configured: true, error: 'Valor da cobrança deve ser maior que zero.' };
  }
  if (!req.txid.trim()) {
    return { ok: false, configured: true, error: 'Identificador (TXID) da cobrança não informado.' };
  }

  return requestGatewayJson(
    `${base.baseUrl}/charges`,
    {
      method: 'POST',
      body: JSON.stringify({
        amountCents: Math.round(req.amountCents),
        txid: req.txid.trim(),
        description: req.description.trim(),
        method: req.method,
        ...(req.customerName ? { customerName: req.customerName.trim() } : {}),
        ...(req.customerDoc ? { customerDoc: req.customerDoc.trim() } : {}),
        ...(req.metadata ? { metadata: req.metadata } : {}),
      }),
    },
    cfg,
  );
}

export async function checkPaymentChargeStatus(
  chargeId: string,
  cfg?: PaymentGatewayConfig,
): Promise<DynamicChargeResult> {
  const base = resolveValidatedBaseUrl(cfg);
  if (!base.ok) {
    return { ok: false, configured: false, error: base.error };
  }
  const cleanId = chargeId.trim();
  if (!cleanId) {
    return { ok: false, configured: true, error: 'Identificador da cobrança não informado.' };
  }

  return requestGatewayJson(
    `${base.baseUrl}/charges/${encodeURIComponent(cleanId)}`,
    { method: 'GET' },
    cfg,
  );
}
