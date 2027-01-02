import { describe, expect, it } from 'vitest';
import { signWebhookHmac, verifyWebhookHmac } from '../src/payments/adapters.js';
import { ResilientPaymentEngine } from '../src/payments/paymentEngine.js';
import { computeCommercialSplit, computeTaxSplitIbsCbs } from '../src/payments/splitCalculator.js';
import { assertCheckTransition, assertPaymentTransition } from '../src/payments/stateMachine.js';
import type { AuthActor } from '../src/payments/types.js';

const OPERADOR: AuthActor = { id: 'op-1', nome: 'Carlos', perfil: 'operador', autenticado: true };
const GERENTE: AuthActor = { id: 'ger-1', nome: 'Yuri', perfil: 'gerente', autenticado: true };
const VALID_NFE_44 = '11261254539323000187550010000012341000012349';

const TEST_WEBHOOK_SECRET = 'segredo-pix-test-32bytes-0123456789';

describe('Módulo de Pagamentos Resiliente para Gráfica (TDD)', () => {
  it('3.4: valida estritamente transições da máquina de estados de pagamento e cheques', () => {
    expect(() => { assertPaymentTransition('Pendente', 'Pago'); }).not.toThrow();
    expect(() => { assertPaymentTransition('Pago', 'Estornado'); }).not.toThrow();
    expect(() => { assertPaymentTransition('Estornado', 'Pago'); }).toThrow();
    expect(() => { assertPaymentTransition('Expirado', 'Autorizado'); }).toThrow();

    expect(() => { assertCheckTransition('em_carteira', 'depositado'); }).not.toThrow();
    expect(() => { assertCheckTransition('depositado', 'devolvido'); }).not.toThrow();
    expect(() => { assertCheckTransition('devolvido', 'reapresentado'); }).not.toThrow();
    expect(() => { assertCheckTransition('quitado', 'depositado'); }).toThrow();
  });

  it('3.3: calcula Split Comercial (<= 100%) e Split Tributário IBS/CBS vinculado à NF-e em centavos', () => {
    const com = computeCommercialSplit(100_000, 3_000, [
      {
        destinatarioId: 'vend-1',
        destinatarioNome: 'Vendedor Externo',
        modoCalculo: 'percentual',
        percentualBps: 1000, // 10%
        responsavelTaxas: 'proporcional',
        responsavelEstorno: 'proporcional',
      },
      {
        destinatarioId: 'terc-1',
        destinatarioNome: 'Instalador Parceiro',
        modoCalculo: 'fixo',
        valorFixoCents: 15_000,
        responsavelTaxas: 'grafica',
        responsavelEstorno: 'parceiro',
      },
    ]);
    expect(com.totalPartnersCents).toBe(25_000);
    expect(com.printshopGrossCents).toBe(75_000);
    expect(com.splits[0]?.taxaAlocadaCents).toBe(300);

    // Soma > 100% deve falhar
    expect(() =>
      computeCommercialSplit(10_000, 0, [
        {
          destinatarioId: 'a',
          destinatarioNome: 'A',
          modoCalculo: 'percentual',
          percentualBps: 6000,
          responsavelTaxas: 'grafica',
          responsavelEstorno: 'grafica',
        },
        {
          destinatarioId: 'b',
          destinatarioNome: 'B',
          modoCalculo: 'percentual',
          percentualBps: 5000,
          responsavelTaxas: 'grafica',
          responsavelEstorno: 'grafica',
        },
      ]),
    ).toThrow(/100%/);

    const tax = computeTaxSplitIbsCbs(100_000, {
      chaveNfe: VALID_NFE_44,
      aliquotaIbsBps: 1700, // 17%
      aliquotaCbsBps: 880, // 8,8%
    });
    expect(tax.ibsCents).toBe(17_000);
    expect(tax.cbsCents).toBe(8_800);
    expect(tax.tributosRetidosCents).toBe(25_800);
    expect(tax.valorLiquidoGraficaCents).toBe(74_200);

    // Chave NF-e inválida rejeitada
    expect(() =>
      computeTaxSplitIbsCbs(100_000, { chaveNfe: '123', aliquotaIbsBps: 1000, aliquotaCbsBps: 500 }),
    ).toThrow(/44/);
  });

  it('3.1, 3.2 & 3.4: pagamento misto (Dinheiro + Pix), caixa físico, liberação automática de OS por sinal, HMAC, idempotência e devolução parcial', () => {
    const engine = new ResilientPaymentEngine({ webhookSecret: TEST_WEBHOOK_SECRET });
    engine.registerOrder({
      id: 'os-100',
      codigoOs: 'OV-00100',
      clienteId: 'cli-1',
      statusProducao: 'aguardando_sinal',
      valorTotalCents: 100_000,
      valorSinalMinCents: 40_000,
      valorPagoCents: 0,
    });

    // Dinheiro sem sessão de caixa aberta é bloqueado
    expect(() =>
      engine.createPaymentIntent({
        actor: OPERADOR,
        pedidoId: 'os-100',
        tipoCobranca: 'sinal',
        chaveIdempotencia: 'int-fail-cash',
        legs: [{ meioPagamento: 'dinheiro', chaveIdempotencia: 'tx-fail-cash', valorCents: 20_000 }],
      }),
    ).toThrow(/sessão de caixa aberta/);

    // Abre caixa, registra suprimento e sangria
    const caixa = engine.openCashSession(OPERADOR, 10_000);
    engine.recordCashSupply(OPERADOR, caixa.id, 5_000, 'Troco inicial');
    engine.recordCashWithdrawal(OPERADOR, caixa.id, 2_000, 'Despesa motoboy');
    expect(engine.getCashSession(caixa.id)?.saldoEsperadoCents).toBe(13_000);

    // Pagamento misto do sinal: R$ 200,00 em dinheiro (recebido R$ 250,00 -> troco R$ 50,00) + R$ 300,00 em Pix com Split IBS/CBS
    const created = engine.createPaymentIntent({
      actor: OPERADOR,
      pedidoId: 'os-100',
      tipoCobranca: 'misto',
      chaveIdempotencia: 'int-sinal-100',
      legs: [
        {
          meioPagamento: 'dinheiro',
          chaveIdempotencia: 'tx-cash-100',
          valorCents: 20_000,
          valorRecebidoCents: 25_000,
          sessaoCaixaId: caixa.id,
        },
        {
          meioPagamento: 'pix',
          chaveIdempotencia: 'tx-pix-100',
          valorCents: 30_000,
          commercialSplits: [
            {
              destinatarioId: 'vend-1',
              destinatarioNome: 'Vendedor',
              modoCalculo: 'percentual',
              percentualBps: 500,
              responsavelTaxas: 'grafica',
              responsavelEstorno: 'proporcional',
            },
          ],
          taxSplit: { chaveNfe: VALID_NFE_44, aliquotaIbsBps: 1700, aliquotaCbsBps: 880 },
        },
      ],
    });
    expect(created.idempotentReplay).toBe(false);
    expect(created.transactions[0]?.dinheiroTrocoCents).toBe(5_000);
    // Só R$ 200 pagos ainda (< sinal mínimo R$ 400), OS ainda aguarda sinal
    expect(engine.getOrder('os-100')?.statusProducao).toBe('aguardando_sinal');

    // Replay idempotente retorna exatamente a mesma intenção sem duplicar
    const replay = engine.createPaymentIntent({
      actor: OPERADOR,
      pedidoId: 'os-100',
      tipoCobranca: 'misto',
      chaveIdempotencia: 'int-sinal-100',
      legs: [],
    });
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.intent.id).toBe(created.intent.id);

    // Conciliação Pix via webhook assinado com HMAC-SHA256
    const pixTx = created.transactions[1];
    expect(pixTx?.pixTxid).toBeDefined();
    const rawBody = JSON.stringify({ txid: pixTx?.pixTxid, endToEndId: 'E1234567890', valorCents: 30_000 });
    const sig = signWebhookHmac(rawBody, TEST_WEBHOOK_SECRET);
    expect(verifyWebhookHmac(rawBody, sig, TEST_WEBHOOK_SECRET)).toBe(true);

    // Webhook com assinatura inválida rejeitado
    expect(() =>
      engine.processPixWebhook({
        rawBody,
        hmacSignatureHex: 'deadbeef',
        idempotencyKey: 'wh-1',
        txid: pixTx?.pixTxid ?? '',
        endToEndId: 'E1234567890',
        valorCents: 30_000,
      }),
    ).toThrow(/HMAC/);

    const whOk = engine.processPixWebhook({
      rawBody,
      hmacSignatureHex: sig,
      idempotencyKey: 'wh-1',
      txid: pixTx?.pixTxid ?? '',
      endToEndId: 'E1234567890',
      valorCents: 30_000,
    });
    expect(whOk.replayed).toBe(false);
    expect(whOk.transaction.estado).toBe('Pago');

    // Replay idempotente do webhook
    expect(
      engine.processPixWebhook({
        rawBody,
        hmacSignatureHex: sig,
        idempotencyKey: 'wh-1',
        txid: pixTx?.pixTxid ?? '',
        endToEndId: 'E1234567890',
        valorCents: 30_000,
      }).replayed,
    ).toBe(true);

    // Sinal de R$ 500 >= R$ 400 confirmado -> OS liberada automaticamente para produção!
    expect(engine.getOrder('os-100')?.statusProducao).toBe('liberado_producao');
    expect(engine.getOrder('os-100')?.valorPagoCents).toBe(50_000);

    // Operador comum NÃO pode estornar; gerente pode fazer devolução parcial gerando lançamento de compensação
    expect(() =>
      engine.refundTransaction({
        actor: OPERADOR,
        txId: pixTx?.id ?? '',
        valorDevolucaoCents: 10_000,
        motivo: 'Ajuste metragem',
        chaveIdempotencia: 'ref-op-fail',
      }),
    ).toThrow(/gerente/);

    const refRes = engine.refundTransaction({
      actor: GERENTE,
      txId: pixTx?.id ?? '',
      valorDevolucaoCents: 10_000,
      motivo: 'Ajuste metragem',
      chaveIdempotencia: 'ref-pix-100',
    });
    expect(refRes.compensatingEntry.tipoLancamento).toBe('compensacao_devolucao_pix');
    expect(refRes.compensatingEntry.valorCents).toBe(-10_000);
    expect(refRes.compensatingEntry.lancamentoOrigemId).toBeDefined();

    // Fecha caixa e confere saldo esperado (13.000 + 20.000 = 33.000)
    const closed = engine.closeCashSession(OPERADOR, caixa.id, 33_000);
    expect(closed.diferencaCents).toBe(0);
    expect(engine.verifyLedgerIntegrity()).toBe(true);
  });

  it('3.2 & 3.4: Cartão bloqueia PAN/CVV (PCI-DSS), desconto acima de 5% exige gerente, e Cheque percorre ciclo completo', () => {
    const engine = new ResilientPaymentEngine({ webhookSecret: TEST_WEBHOOK_SECRET });
    engine.registerOrder({
      id: 'os-200',
      codigoOs: 'OV-00200',
      clienteId: 'cli-2',
      statusProducao: 'aguardando_sinal',
      valorTotalCents: 80_000,
      valorSinalMinCents: 20_000,
      valorPagoCents: 0,
    });

    // PCI-DSS: enviar número de cartão ou CVV lança erro imediato
    expect(() =>
      engine.createPaymentIntent({
        actor: OPERADOR,
        pedidoId: 'os-200',
        tipoCobranca: 'integral',
        chaveIdempotencia: 'int-pci-fail',
        legs: [
          {
            meioPagamento: 'credito',
            chaveIdempotencia: 'tx-pci-fail',
            valorCents: 80_000,
            cardMeta: { pan: '4111111111111111', cvv: '123' },
          },
        ],
      }),
    ).toThrow(/PCI-DSS/);

    // Desconto > 5% bloqueado para operador
    expect(() =>
      engine.createPaymentIntent({
        actor: OPERADOR,
        pedidoId: 'os-200',
        tipoCobranca: 'integral',
        chaveIdempotencia: 'int-disc-fail',
        descontoCents: 10_000,
        legs: [{ meioPagamento: 'credito', chaveIdempotencia: 'tx-disc-fail', valorCents: 70_000 }],
      }),
    ).toThrow(/gerente/);

    // Gerente aprova cartão + cheque
    const res = engine.createPaymentIntent({
      actor: GERENTE,
      pedidoId: 'os-200',
      tipoCobranca: 'misto',
      chaveIdempotencia: 'int-200-ok',
      descontoCents: 10_000,
      legs: [
        {
          meioPagamento: 'credito',
          chaveIdempotencia: 'tx-card-200',
          valorCents: 40_000,
          cardMeta: { gatewayNome: 'Stone', nsu: '998877', bandeira: 'Mastercard', parcelas: 3 },
        },
        {
          meioPagamento: 'cheque',
          chaveIdempotencia: 'tx-chk-200',
          valorCents: 30_000,
          checkMeta: {
            banco: '756',
            agencia: '4340',
            conta: '12345-6',
            numero: '000456',
            documentoEmitente: '54539323000187',
            dataEmissaoIso: '2026-12-14',
            dataCompensacaoIso: '2027-01-14',
          },
        },
      ],
    });

    const cardTx = res.transactions[0];
    expect(cardTx?.cartaoNsu).toBe('998877');
    expect(cardTx?.cartaoParcelas).toBe(3);

    // Captura/baixa manual pelo gerente
    engine.settleTransactionManually(GERENTE, cardTx?.id ?? '');
    expect(engine.getTransaction(cardTx?.id ?? '')?.estado).toBe('Pago');

    // Conciliação ativa Pix por polling
    const pixInt = engine.createPaymentIntent({
      actor: OPERADOR,
      pedidoId: 'os-200',
      tipoCobranca: 'saldo',
      chaveIdempotencia: 'int-pix-poll',
      legs: [{ meioPagamento: 'pix', chaveIdempotencia: 'tx-pix-poll', valorCents: 5_000 }],
    });
    const polled = engine.reconcilePixByPolling(pixInt.transactions[0]?.id ?? '', 'E999888777');
    expect(polled.conciliadoViaPolling).toBe(true);
    expect(polled.estado).toBe('Pago');

    // Ciclo de vida completo do cheque: em_carteira -> depositado -> devolvido -> reapresentado -> compensado -> quitado
    const chkTx = res.transactions[1];
    const check = engine.getCheckByTransactionId(chkTx?.id ?? '');
    expect(check).toBeDefined();
    if (check) {
      expect(engine.advanceCheckLifecycle({ actor: GERENTE, checkId: check.id, nextState: 'depositado' }).estado).toBe('depositado');
      expect(
        engine.advanceCheckLifecycle({
          actor: GERENTE,
          checkId: check.id,
          nextState: 'devolvido',
          motivoDevolucao: 'Alínea 11 - insuficiência de fundos',
        }).estado,
      ).toBe('devolvido');
      expect(engine.advanceCheckLifecycle({ actor: GERENTE, checkId: check.id, nextState: 'reapresentado' }).estado).toBe('reapresentado');
      expect(engine.advanceCheckLifecycle({ actor: GERENTE, checkId: check.id, nextState: 'compensado' }).estado).toBe('compensado');
      expect(engine.advanceCheckLifecycle({ actor: GERENTE, checkId: check.id, nextState: 'quitado' }).estado).toBe('quitado');
      expect(engine.getCheck(check.id)?.estado).toBe('quitado');
    }
    expect(engine.verifyLedgerIntegrity()).toBe(true);
  });

  it('cobre validações de borda: ponto flutuante, split parceiro, débito, dinheiro insuficiente, estorno total e caixa duplicado', () => {
    expect(() =>
      computeCommercialSplit(10.5, 0, []),
    ).toThrow(/centavos/);
    expect(() =>
      computeCommercialSplit(0, 0, []),
    ).toThrow();
    expect(() =>
      computeCommercialSplit(1000, 2000, []),
    ).toThrow();
    expect(() =>
      computeCommercialSplit(1000, 0, [
        {
          destinatarioId: 'x',
          destinatarioNome: 'X',
          modoCalculo: 'percentual',
          percentualBps: 0,
          responsavelTaxas: 'parceiro',
          responsavelEstorno: 'parceiro',
        },
      ]),
    ).toThrow();
    expect(() =>
      computeCommercialSplit(1000, 0, [
        {
          destinatarioId: 'x',
          destinatarioNome: 'X',
          modoCalculo: 'fixo',
          valorFixoCents: 0,
          responsavelTaxas: 'parceiro',
          responsavelEstorno: 'parceiro',
        },
      ]),
    ).toThrow();
    const partnerPaysFee = computeCommercialSplit(10_000, 500, [
      {
        destinatarioId: 'p1',
        destinatarioNome: 'Parceiro',
        modoCalculo: 'fixo',
        valorFixoCents: 2_000,
        responsavelTaxas: 'parceiro',
        responsavelEstorno: 'parceiro',
      },
    ]);
    expect(partnerPaysFee.splits[0]?.liquidoDestinatarioCents).toBe(1_500);

    expect(() =>
      computeTaxSplitIbsCbs(0, { chaveNfe: VALID_NFE_44, aliquotaIbsBps: 1000, aliquotaCbsBps: 500 }),
    ).toThrow();
    expect(() =>
      computeTaxSplitIbsCbs(10_000, { chaveNfe: VALID_NFE_44, aliquotaIbsBps: 8000, aliquotaCbsBps: 3000 }),
    ).toThrow();

    expect(verifyWebhookHmac('body', 'not-hex!!', 'sec')).toBe(false);
    expect(verifyWebhookHmac('body', 'abcd', 'sec')).toBe(false);

    const engine = new ResilientPaymentEngine({ webhookSecret: TEST_WEBHOOK_SECRET });
    engine.registerOrder({
      id: 'os-edge',
      codigoOs: 'OV-EDGE',
      clienteId: 'cli-e',
      statusProducao: 'aguardando_sinal',
      valorTotalCents: 20_000,
      valorSinalMinCents: 10_000,
      valorPagoCents: 0,
    });

    const cx = engine.openCashSession(OPERADOR, 1_000);
    expect(() => engine.openCashSession(OPERADOR, 1_000)).toThrow(/já possui/);
    expect(() => engine.recordCashWithdrawal(OPERADOR, cx.id, 9_999, 'Excesso')).toThrow(/insuficiente/);

    // Dinheiro recebido menor que valor aplicado falha
    expect(() =>
      engine.createPaymentIntent({
        actor: OPERADOR,
        pedidoId: 'os-edge',
        tipoCobranca: 'sinal',
        chaveIdempotencia: 'int-low-cash',
        legs: [
          {
            meioPagamento: 'dinheiro',
            chaveIdempotencia: 'tx-low-cash',
            valorCents: 10_000,
            valorRecebidoCents: 5_000,
            sessaoCaixaId: cx.id,
          },
        ],
      }),
    ).toThrow(/inferior/);

    // Débito + captura + estorno total
    const deb = engine.createPaymentIntent({
      actor: GERENTE,
      pedidoId: 'os-edge',
      tipoCobranca: 'integral',
      chaveIdempotencia: 'int-deb-1',
      legs: [{ meioPagamento: 'debito', chaveIdempotencia: 'tx-deb-1', valorCents: 20_000 }],
    });
    const debTxId = deb.transactions[0]?.id ?? '';
    engine.settleTransactionManually(GERENTE, debTxId);
    const fullRef = engine.refundTransaction({
      actor: GERENTE,
      txId: debTxId,
      valorDevolucaoCents: 20_000,
      motivo: 'Cancelamento integral',
      chaveIdempotencia: 'ref-deb-full',
    });
    expect(fullRef.transaction.estado).toBe('Estornado');
    expect(fullRef.compensatingEntry.tipoLancamento).toBe('compensacao_estorno');
    expect(engine.verifyLedgerIntegrity()).toBe(true);
  });
});
