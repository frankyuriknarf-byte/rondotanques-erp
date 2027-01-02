import { describe, expect, it } from 'vitest';
import {
  CardPaymentAdapter,
  DEFAULT_WEBHOOK_MAX_SKEW_MS,
  signWebhookHmac,
  verifyWebhookHmac,
  verifyWebhookTimestampWindow,
} from '../src/payments/adapters.js';
import { ResilientPaymentEngine } from '../src/payments/paymentEngine.js';
import { computeCommercialSplit } from '../src/payments/splitCalculator.js';
import type { AuthActor } from '../src/payments/types.js';

const OPERADOR: AuthActor = { id: 'op-sec', nome: 'Operador', perfil: 'operador', autenticado: true };

describe('Segurança de Webhooks (HMAC-SHA256, Anti-Replay, Idempotência e PCI-DSS)', () => {
  const secret = 'rtq-webhook-secret-prod-9f8a7b6c5d4e3f2a';

  it('valida assinatura HMAC-SHA256 em tempo constante e rejeita adulteração, hex inválido ou segredo errado', () => {
    const rawBody = JSON.stringify({ txid: 'RTQ123456', valorCents: 15000, status: 'Pago' });
    const sig = signWebhookHmac(rawBody, secret);

    expect(verifyWebhookHmac(rawBody, sig, secret)).toBe(true);
    expect(verifyWebhookHmac(rawBody, sig.toUpperCase(), secret)).toBe(true);
    expect(verifyWebhookHmac(`${rawBody} `, sig, secret)).toBe(false);
    expect(verifyWebhookHmac(rawBody, sig.slice(0, -2), secret)).toBe(false);
    expect(verifyWebhookHmac(rawBody, 'zzzz-not-hex!', secret)).toBe(false);
    expect(verifyWebhookHmac(rawBody, sig, 'wrong-secret')).toBe(false);
  });

  it('bloqueia ataques de replay fora da janela de 5 minutos (timestamps expirados, futuros ou inválidos)', () => {
    const now = 1_750_000_000_000;
    expect(verifyWebhookTimestampWindow(now - 60_000, now)).toBe(true);
    expect(verifyWebhookTimestampWindow(now + 60_000, now)).toBe(true);
    expect(verifyWebhookTimestampWindow(now - DEFAULT_WEBHOOK_MAX_SKEW_MS - 1, now)).toBe(false);
    expect(verifyWebhookTimestampWindow(now + DEFAULT_WEBHOOK_MAX_SKEW_MS + 1, now)).toBe(false);
    expect(verifyWebhookTimestampWindow(0, now)).toBe(false);
    expect(verifyWebhookTimestampWindow(Number.NaN, now)).toBe(false);
  });

  it('garante idempotência contra entrega duplicada de webhook Pix e bloqueia assinatura forjada no ResilientPaymentEngine', () => {
    const engine = new ResilientPaymentEngine({ webhookSecret: secret });
    engine.registerOrder({
      id: 'ord-wh-1',
      codigoOs: 'OV-90001',
      clienteId: 'cli-wh',
      statusProducao: 'aguardando_sinal',
      valorTotalCents: 20_000,
      valorSinalMinCents: 10_000,
      valorPagoCents: 0,
    });

    const created = engine.createPaymentIntent({
      actor: OPERADOR,
      pedidoId: 'ord-wh-1',
      tipoCobranca: 'sinal',
      chaveIdempotencia: 'idem-wh-charge-1',
      legs: [{ meioPagamento: 'pix', chaveIdempotencia: 'tx-wh-pix-1', valorCents: 20_000 }],
    });

    const txid = created.transactions[0]?.pixTxid ?? '';
    expect(txid).not.toBe('');
    const payload = JSON.stringify({ txid, endToEndId: 'E12345678901234567890', valorCents: 20_000 });

    // Assinatura forjada é rejeitada
    expect(() =>
      engine.processPixWebhook({
        rawBody: payload,
        hmacSignatureHex: '0'.repeat(64),
        idempotencyKey: 'wh-evt-forged',
        txid,
        endToEndId: 'E12345678901234567890',
        valorCents: 20_000,
      }),
    ).toThrow(/HMAC/i);

    // Webhook legítimo liquida e libera produção
    const validSig = signWebhookHmac(payload, secret);
    const first = engine.processPixWebhook({
      rawBody: payload,
      hmacSignatureHex: validSig,
      idempotencyKey: 'wh-evt-001',
      txid,
      endToEndId: 'E12345678901234567890',
      valorCents: 20_000,
    });
    expect(first.replayed).toBe(false);
    expect(first.transaction.estado).toBe('Pago');
    const ledgerCountAfterFirst = engine.getLedger().length;

    // Reenvio duplicado (mesma chave de idempotência) não duplica lançamento no razão
    const duplicate = engine.processPixWebhook({
      rawBody: payload,
      hmacSignatureHex: validSig,
      idempotencyKey: 'wh-evt-001',
      txid,
      endToEndId: 'E12345678901234567890',
      valorCents: 20_000,
    });
    expect(duplicate.replayed).toBe(true);
    expect(engine.getLedger().length).toBe(ledgerCountAfterFirst);
  });

  it('bloqueia dados sensíveis PCI-DSS (PAN/CVV) no adapter de cartão', () => {
    const card = new CardPaymentAdapter();
    expect(() =>
      card.createCharge({
        pedidoId: 'ord-pci',
        chaveIdempotencia: 'idem-pci',
        valorCents: 10_000,
        metadata: { cvv: '123' },
      }),
    ).toThrow(/PCI-DSS/i);
    expect(() =>
      card.createCharge({
        pedidoId: 'ord-pci-nested',
        chaveIdempotencia: 'idem-pci-nested',
        valorCents: 10_000,
        metadata: { card: { pan: '4111111111111111' } },
      }),
    ).toThrow(/PCI-DSS/i);
    expect(() =>
      card.createCharge({
        pedidoId: 'ord-mdr-bad',
        chaveIdempotencia: 'idem-mdr-bad',
        valorCents: 10_000,
        metadata: { taxaMdrBps: -10 },
      }),
    ).toThrow(/MDR/i);
  });

  it('rejeita webhookSecret curto, payload divergente, valor incorreto, replay fora da janela e duplo refund', () => {
    expect(() => new ResilientPaymentEngine({ webhookSecret: 'curto' })).toThrow(/32 caracteres/);
    const engine = new ResilientPaymentEngine({ webhookSecret: secret });
    engine.registerOrder({
      id: 'ord-wh-2',
      codigoOs: 'OV-90002',
      clienteId: 'cli-wh',
      statusProducao: 'aguardando_sinal',
      valorTotalCents: 20_000,
      valorSinalMinCents: 10_000,
      valorPagoCents: 0,
    });
    const created = engine.createPaymentIntent({
      actor: OPERADOR,
      pedidoId: 'ord-wh-2',
      tipoCobranca: 'sinal',
      chaveIdempotencia: 'idem-wh-charge-2',
      legs: [{ meioPagamento: 'pix', chaveIdempotencia: 'tx-wh-pix-2', valorCents: 20_000 }],
    });
    const tx = created.transactions[0];
    const txid = tx?.pixTxid ?? '';
    expect(tx?.pixQrPayload).not.toContain('ABCD');

    const badValBody = JSON.stringify({ txid, endToEndId: 'E123', valorCents: 100 });
    expect(() =>
      engine.processPixWebhook({
        rawBody: badValBody,
        hmacSignatureHex: signWebhookHmac(badValBody, secret),
        idempotencyKey: 'wh-bad-val',
        txid,
        endToEndId: 'E123',
        valorCents: 100,
      }),
    ).toThrow(/diverge/);

    const oldTs = Date.now() - 10 * 60 * 1000;
    const oldBody = JSON.stringify({ txid, endToEndId: 'E123', valorCents: 20_000, timestampMs: oldTs });
    expect(() =>
      engine.processPixWebhook({
        rawBody: oldBody,
        hmacSignatureHex: signWebhookHmac(oldBody, secret),
        idempotencyKey: 'wh-old',
        txid,
        endToEndId: 'E123',
        valorCents: 20_000,
      }),
    ).toThrow(/anti-replay/);

    // rawBody inválido / divergente
    const badJson = '{broken';
    expect(() =>
      engine.processPixWebhook({
        rawBody: badJson,
        hmacSignatureHex: signWebhookHmac(badJson, secret),
        idempotencyKey: 'wh-json',
        txid,
        endToEndId: 'E123',
        valorCents: 20_000,
      }),
    ).toThrow(/JSON/i);
    const diffTxBody = JSON.stringify({ txid: 'OUTRO', endToEndId: 'E123', valorCents: 20_000 });
    expect(() =>
      engine.processPixWebhook({
        rawBody: diffTxBody,
        hmacSignatureHex: signWebhookHmac(diffTxBody, secret),
        idempotencyKey: 'wh-difftx',
        txid,
        endToEndId: 'E123',
        valorCents: 20_000,
      }),
    ).toThrow(/diverge/i);

    // Refund em transação não liquidada falha; após liquidar, replay é idempotente
    const GERENTE: AuthActor = { id: 'ger-sec', nome: 'Gerente', perfil: 'gerente', autenticado: true };
    expect(() =>
      engine.refundTransaction({
        actor: GERENTE,
        txId: tx?.id ?? '',
        valorDevolucaoCents: 5_000,
        motivo: 'Antes de pagar',
        chaveIdempotencia: 'ref-unpaid',
      }),
    ).toThrow(/liquidada/i);

    const okBody = JSON.stringify({ txid, endToEndId: 'E999', valorCents: 20_000 });
    engine.processPixWebhook({
      rawBody: okBody,
      hmacSignatureHex: signWebhookHmac(okBody, secret),
      idempotencyKey: 'wh-ok-2',
      txid,
      endToEndId: 'E999',
      valorCents: 20_000,
    });
    expect(() =>
      engine.refundTransaction({
        actor: GERENTE,
        txId: tx?.id ?? '',
        valorDevolucaoCents: 25_000,
        motivo: 'Excede saldo',
        chaveIdempotencia: 'ref-over',
      }),
    ).toThrow(/saldo/i);
    const ref1 = engine.refundTransaction({
      actor: GERENTE,
      txId: tx?.id ?? '',
      valorDevolucaoCents: 5_000,
      motivo: 'Devolução parcial',
      chaveIdempotencia: 'ref-idem-1',
    });
    const ref2 = engine.refundTransaction({
      actor: GERENTE,
      txId: tx?.id ?? '',
      valorDevolucaoCents: 5_000,
      motivo: 'Devolução parcial',
      chaveIdempotencia: 'ref-idem-1',
    });
    expect(ref2.compensatingEntry.id).toBe(ref1.compensatingEntry.id);

    // Split comercial com 2 parceiros 'parceiro' rateia MDR sem duplicar taxa
    const split = computeCommercialSplit(10_000, 1_000, [
      {
        destinatarioId: 'p1',
        destinatarioNome: 'Parceiro 1',
        modoCalculo: 'percentual',
        percentualBps: 3000,
        responsavelTaxas: 'parceiro',
        responsavelEstorno: 'proporcional',
      },
      {
        destinatarioId: 'p2',
        destinatarioNome: 'Parceiro 2',
        modoCalculo: 'percentual',
        percentualBps: 2000,
        responsavelTaxas: 'parceiro',
        responsavelEstorno: 'proporcional',
      },
    ]);
    const totalFee = split.splits.reduce((s, x) => s + x.taxaAlocadaCents, 0);
    expect(totalFee).toBe(1_000);
    expect(split.splits[0]?.taxaAlocadaCents).toBe(600);
    expect(split.splits[1]?.taxaAlocadaCents).toBe(400);
  });
});
