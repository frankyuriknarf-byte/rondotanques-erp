import { sanitizeClientPayload } from '../domain/engine.js';
import type {
  CalculadoraAction,
  ClientSafeMetragemPayload,
  MetragemQuotePayload,
} from '../domain/types.js';

export type HostAdapterResult = { ok: boolean; message: string };
export type HostAdapterFn = (
  payload: MetragemQuotePayload | ClientSafeMetragemPayload,
) => HostAdapterResult | Promise<HostAdapterResult>;

export type CalculadoraHostAdapters = Partial<Record<CalculadoraAction, HostAdapterFn>>;

let registeredAdapters: CalculadoraHostAdapters = {};

export function registerHostAdapters(adapters: CalculadoraHostAdapters): void {
  registeredAdapters = { ...adapters };
}

/**
 * Despacha ações da Calculadora Dinâmica via CustomEvent('rta:calculadora-acao')
 * e adaptadores registrados pelo host. Para ações voltadas ao cliente,
 * aplica obrigatoriamente sanitizeClientPayload() removendo pricingInternal.
 */
export async function dispatchCalculadoraAction(
  action: CalculadoraAction,
  payload: MetragemQuotePayload,
): Promise<HostAdapterResult> {
  const isClientFacing = action === 'send_whatsapp' || action === 'export_client_pdf';
  const outbound = isClientFacing ? sanitizeClientPayload(payload) : payload;

  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('rta:calculadora-acao', { detail: outbound }));
  }

  const adapter = registeredAdapters[action];
  if (!adapter) {
    return {
      ok: false,
      message: 'Integração não conectada — usar Exportar JSON.',
    };
  }

  try {
    return await adapter(outbound);
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'erro inesperado';
    return {
      ok: false,
      message: `Falha na integração (${reason}) — usar Exportar JSON.`,
    };
  }
}
