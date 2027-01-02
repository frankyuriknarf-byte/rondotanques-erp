import { describe, expect, it, vi } from 'vitest';
import {
  checkPaymentChargeStatus,
  createDynamicPaymentCharge,
  isPaymentGatewayConfigured,
  isValidGatewayWebhookUrl,
} from '../src/domain/paymentGateway.js';
import { parseSentryDsn, reportRuntimeError, scrubPii } from '../src/services/errorMonitor.js';
import {
  isValidWhatsAppEndpoint,
  isWhatsAppConfigured,
  normalizeBrazilPhoneE164,
  sanitizeWhatsAppClientPayload,
  sendWhatsAppMessage,
} from '../src/services/whatsappAdapter.js';
import {
  deleteAttachmentFromCloud,
  isCloudAttachmentsConfigured,
  uploadAttachmentToCloud,
} from '../src/store/cloudAttachments.js';

describe('Fase 5 — Adaptadores externos (WhatsApp, Sentry, Storage e Pix PSP)', () => {
  it('whatsappAdapter sanitiza custos/margens, normaliza telefone BR e valida HTTPS', async () => {
    expect(isWhatsAppConfigured({ endpointUrl: '' })).toBe(false);
    expect(isValidWhatsAppEndpoint('http://evil.example/wa')).toBe(false);
    expect(isValidWhatsAppEndpoint('http://localhost:8080/wa')).toBe(true);
    expect(isValidWhatsAppEndpoint('https://api.example.com/wa')).toBe(true);
    expect(normalizeBrazilPhoneE164('(69) 99999-1234')).toBe('5569999991234');
    expect(normalizeBrazilPhoneE164('556933224100')).toBe('556933224100');
    expect(normalizeBrazilPhoneE164('123')).toBeNull();

    const sanitized = sanitizeWhatsAppClientPayload({
      cliente: 'Expresso',
      valorFinalCents: 50000,
      pricingInternal: { totalCostCents: 20000, marginPercent: 60 },
      items: [{ nome: 'Lona', custoCents: 10000, precoCents: 50000 }],
      nested: { cpfApiToken: 'secret-tok', ok: true },
    });
    expect(sanitized).toEqual({
      cliente: 'Expresso',
      valorFinalCents: 50000,
      items: [{ nome: 'Lona', precoCents: 50000 }],
      nested: { ok: true },
    });

    const uncfg = await sendWhatsAppMessage({ toPhone: '69999991234', text: 'Oi' }, { endpointUrl: '' });
    expect(uncfg.ok).toBe(false);
    if (!uncfg.ok) expect(uncfg.configured).toBe(false);

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ messageId: 'wamid-1' }), { status: 200 }),
    );
    const sent = await sendWhatsAppMessage(
      {
        toPhone: '(69) 99999-1234',
        text: 'Proposta pronta',
        payload: { totalCostCents: 999, valorFinalCents: 5000 },
      },
      { endpointUrl: 'https://wa.example.com/send', authToken: 'tok', fetchImpl: mockFetch },
    );
    expect(sent).toEqual({ ok: true, configured: true, messageId: 'wamid-1' });
    const reqInit = mockFetch.mock.calls[0]?.[1];
    const reqBody = reqInit?.body;
    expect(typeof reqBody === 'string' ? reqBody : '').not.toContain('totalCostCents');

    const failFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response('err', { status: 502 }));
    const failed = await sendWhatsAppMessage(
      { toPhone: '69999991234', text: 'Oi' },
      { endpointUrl: 'https://wa.example.com/send', fetchImpl: failFetch },
    );
    expect(failed.ok).toBe(false);
    expect(failed.configured).toBe(true);
  });

  it('errorMonitor faz parse do DSN Sentry, remove PII e envia envelope apenas quando configurado', async () => {
    expect(parseSentryDsn('http://key@sentry.example.com/1')).toBeNull();
    expect(parseSentryDsn('https://pub@o123.ingest.sentry.io/456')).toEqual({
      publicKey: 'pub',
      projectId: '456',
      storeUrl: 'https://o123.ingest.sentry.io/api/456/envelope/',
    });
    expect(scrubPii('CPF 123.456.789-01 email a@b.com Bearer abc.def')).toBe(
      'CPF [CPF] email [EMAIL] Bearer [REDACTED]',
    );

    expect(await reportRuntimeError(new Error('x'), { source: 'test' }, { dsn: '' })).toBe(false);

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status: 200 }));
    const ok = await reportRuntimeError(
      new Error('Falha usuario joao@empresa.com CNPJ 54.539.323/0001-87'),
      { source: 'ErpErrorBoundary' },
      { dsn: 'https://pub@o123.ingest.sentry.io/456', fetchImpl: mockFetch },
    );
    expect(ok).toBe(true);
    const rawBody = mockFetch.mock.calls[0]?.[1]?.body;
    const body = typeof rawBody === 'string' ? rawBody : '';
    expect(body).not.toContain('joao@empresa.com');
    expect(body).not.toContain('54.539.323/0001-87');
  });

  it('cloudAttachments cai graciosamente em fallback quando não configurado e envia/remove quando ativo', async () => {
    expect(isCloudAttachmentsConfigured({ supabaseUrl: '', anonKey: '' })).toBe(false);
    const uncfg = await uploadAttachmentToCloud(
      'att_1',
      'pdf',
      'application/pdf',
      new Blob(['ok']),
      { supabaseUrl: '', anonKey: '' },
    );
    expect(uncfg.ok).toBe(false);
    if (!uncfg.ok) expect(uncfg.configured).toBe(false);

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 200 }));
    const uploaded = await uploadAttachmentToCloud(
      'att../1',
      'PDF',
      'application/pdf',
      new Blob(['ok']),
      { supabaseUrl: 'https://proj.supabase.co', anonKey: 'anon-1', fetchImpl: mockFetch },
    );
    expect(uploaded).toEqual({ ok: true, path: 'orders/att1.pdf' });

    const deleted = await deleteAttachmentFromCloud('orders/att1.pdf', {
      supabaseUrl: 'https://proj.supabase.co',
      anonKey: 'anon-1',
      fetchImpl: mockFetch,
    });
    expect(deleted).toBe(true);
  });

  it('paymentGateway valida URL HTTPS, retorna aviso claro sem config e cria/consulta cobranças', async () => {
    expect(isPaymentGatewayConfigured({ webhookUrl: '' })).toBe(false);
    expect(isValidGatewayWebhookUrl('http://pay.example.com')).toBe(false);
    expect(isValidGatewayWebhookUrl('https://pay.example.com/api')).toBe(true);

    const uncfg = await createDynamicPaymentCharge(
      { amountCents: 1000, txid: 'TX1', description: 'Teste', method: 'pix' },
      { webhookUrl: '' },
    );
    expect(uncfg.ok).toBe(false);
    if (!uncfg.ok) expect(uncfg.configured).toBe(false);

    const mockFetch = vi.fn<typeof fetch>().mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify({ id: 'chg-1', status: 'paid', endToEndId: 'E123' }), { status: 200 })),
    );
    const created = await createDynamicPaymentCharge(
      { amountCents: 15000, txid: 'RTQ123', description: 'Adesivo', method: 'pix', customerName: 'Cliente' },
      { webhookUrl: 'https://pay.example.com/api', fetchImpl: mockFetch },
    );
    expect(created).toEqual({
      ok: true,
      configured: true,
      chargeId: 'chg-1',
      status: 'pago',
      endToEndId: 'E123',
    });

    const checked = await checkPaymentChargeStatus('chg-1', {
      webhookUrl: 'https://pay.example.com/api',
      fetchImpl: mockFetch,
    });
    expect(checked.ok).toBe(true);
  });
});
