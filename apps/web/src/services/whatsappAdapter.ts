export interface WhatsAppAdapterConfig {
  endpointUrl?: string | undefined;
  timeoutMs?: number | undefined;
  authToken?: string | undefined;
  fetchImpl?: typeof fetch | undefined;
}

export interface WhatsAppOutboundMessage {
  toPhone: string;
  text: string;
  referenceCode?: string | undefined;
  mediaDataUrl?: string | undefined;
  payload?: Record<string, unknown> | undefined;
}

export type WhatsAppDispatchResult =
  | { ok: true; configured: true; messageId: string }
  | { ok: false; configured: boolean; error: string };

export const UNCONFIGURED_WHATSAPP_MESSAGE =
  'Envio automático via WhatsApp aguardando configuração de VITE_WHATSAPP_API_URL (Meta Cloud API ou Evolution API).';

const FORBIDDEN_CLIENT_KEYS = new Set([
  'pricingInternal',
  'costsCents',
  'totalCostCents',
  'netProfitCents',
  'marginPercent',
  'markupFactor',
  'commissionCents',
  'custoCents',
  'custoTotalMateriaisCents',
  'custoMaoDeObraCents',
  'lucroBrutoCents',
  'margemLucroPercentual',
  'perdaPct',
  'wastePercent',
  'cpfApiToken',
]);

const DEFAULT_TIMEOUT_MS = 8000;
const LOCALHOST_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function readEndpoint(cfg?: WhatsAppAdapterConfig): string {
  if (cfg?.endpointUrl !== undefined) return cfg.endpointUrl.trim();
  const envObj = import.meta.env as Record<string, unknown>;
  const raw = envObj.VITE_WHATSAPP_API_URL;
  return typeof raw === 'string' ? raw.trim() : '';
}

export function isValidWhatsAppEndpoint(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username || parsed.password) return false;
    if (parsed.protocol === 'https:') return Boolean(parsed.hostname);
    if (parsed.protocol === 'http:') return LOCALHOST_HOSTS.has(parsed.hostname.toLowerCase());
    return false;
  } catch {
    return false;
  }
}

export function isWhatsAppConfigured(cfg?: WhatsAppAdapterConfig): boolean {
  const url = readEndpoint(cfg);
  return Boolean(url) && isValidWhatsAppEndpoint(url);
}

/** Normaliza telefone brasileiro para dígitos E.164 (ex.: "(69) 99999-1234" -> "5569999991234"). */
export function normalizeBrazilPhoneE164(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    return digits;
  }
  return null;
}

/** Remove recursivamente custos internos, margens, comissões e tokens antes de qualquer envio ao cliente. */
export function sanitizeWhatsAppClientPayload(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeWhatsAppClientPayload(item));
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_CLIENT_KEYS.has(key)) continue;
    clean[key] = sanitizeWhatsAppClientPayload(val);
  }
  return clean;
}

export async function sendWhatsAppMessage(
  msg: WhatsAppOutboundMessage,
  cfg?: WhatsAppAdapterConfig,
): Promise<WhatsAppDispatchResult> {
  const rawUrl = readEndpoint(cfg);
  if (!rawUrl) {
    return { ok: false, configured: false, error: UNCONFIGURED_WHATSAPP_MESSAGE };
  }
  if (!isValidWhatsAppEndpoint(rawUrl)) {
    return {
      ok: false,
      configured: false,
      error: 'URL do gateway WhatsApp inválida: utilize HTTPS obrigatório (HTTP apenas em localhost).',
    };
  }
  const phone = normalizeBrazilPhoneE164(msg.toPhone);
  if (!phone) {
    return { ok: false, configured: true, error: 'Telefone do destinatário inválido para WhatsApp.' };
  }
  const text = msg.text.trim();
  if (!text) {
    return { ok: false, configured: true, error: 'Mensagem de WhatsApp vazia.' };
  }

  const fetchImpl = cfg?.fetchImpl ?? fetch;
  const timeoutMs = cfg?.timeoutMs && cfg.timeoutMs > 0 ? cfg.timeoutMs : DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

  const bodyObj: Record<string, unknown> = {
    to: phone,
    text,
    ...(msg.referenceCode ? { referenceCode: msg.referenceCode.trim() } : {}),
    ...(msg.mediaDataUrl ? { mediaDataUrl: msg.mediaDataUrl } : {}),
    ...(msg.payload ? { payload: sanitizeWhatsAppClientPayload(msg.payload) } : {}),
  };

  try {
    const res = await fetchImpl(rawUrl.replace(/\/+$/, ''), {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(cfg?.authToken ? { Authorization: `Bearer ${cfg.authToken}` } : {}),
      },
      body: JSON.stringify(bodyObj),
      redirect: 'error',
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, configured: true, error: `Falha no envio WhatsApp (HTTP ${String(res.status)}).` };
    }
    const parsed = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const messageId =
      typeof parsed.messageId === 'string' && parsed.messageId.trim()
        ? parsed.messageId.trim()
        : typeof parsed.id === 'string' && parsed.id.trim()
          ? parsed.id.trim()
          : 'enviado';
    return { ok: true, configured: true, messageId };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      configured: true,
      error: isAbort
        ? 'Tempo limite excedido ao contatar gateway WhatsApp.'
        : 'Não foi possível comunicar com o gateway WhatsApp.',
    };
  } finally {
    globalThis.clearTimeout(timer);
  }
}
