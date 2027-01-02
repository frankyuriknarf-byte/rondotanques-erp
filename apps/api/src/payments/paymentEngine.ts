import { createHash, randomUUID } from 'node:crypto';
import {
  CardPaymentAdapter,
  CashPaymentAdapter,
  CheckPaymentAdapter,
  PixPaymentAdapter,
  type PaymentAdapter,
  verifyWebhookHmac,
  verifyWebhookTimestampWindow,
} from './adapters.js';
import { assertIntegerCents, computeCommercialSplit, computeTaxSplitIbsCbs } from './splitCalculator.js';
import { assertCheckTransition, assertPaymentTransition } from './stateMachine.js';
import type {
  AuthActor,
  CashSessionRecord,
  ChargeType,
  CheckRecord,
  CheckState,
  CommercialSplitRuleInput,
  LedgerEntryRecord,
  PaymentAuditEntry,
  PaymentIntentRecord,
  PaymentMethod,
  PaymentTransactionRecord,
  ServiceOrderRecord,
  TaxSplitIbsCbsInput,
} from './types.js';

const GENESIS_HASH = '0'.repeat(64);
const OPERATOR_MAX_DISCOUNT_BPS = 500; // 5,00% — acima disso exige gerente/admin

export interface CreatePaymentLegInput {
  readonly meioPagamento: PaymentMethod;
  readonly chaveIdempotencia: string;
  readonly valorCents: number;
  readonly sessaoCaixaId?: string;
  readonly valorRecebidoCents?: number;
  readonly cardMeta?: {
    readonly gatewayNome?: string;
    readonly nsu?: string;
    readonly codigoAutorizacao?: string;
    readonly bandeira?: string;
    readonly parcelas?: number;
    readonly taxaMdrBps?: number;
    readonly dataLiquidacaoIso?: string;
    readonly [extra: string]: unknown;
  };
  readonly checkMeta?: {
    readonly banco: string;
    readonly agencia: string;
    readonly conta: string;
    readonly numero: string;
    readonly documentoEmitente: string;
    readonly dataEmissaoIso: string;
    readonly dataCompensacaoIso: string;
  };
  readonly commercialSplits?: readonly CommercialSplitRuleInput[];
  readonly taxSplit?: TaxSplitIbsCbsInput;
}

export class ResilientPaymentEngine {
  private readonly adapters = new Map<PaymentMethod, PaymentAdapter>();
  private readonly orders = new Map<string, ServiceOrderRecord>();
  private readonly intents = new Map<string, PaymentIntentRecord>();
  private readonly intentByIdempotency = new Map<string, string>();
  private readonly transactions = new Map<string, PaymentTransactionRecord>();
  private readonly txByIdempotency = new Map<string, string>();
  private readonly processedWebhooks = new Set<string>();
  private readonly cashSessions = new Map<string, CashSessionRecord>();
  private readonly checks = new Map<string, CheckRecord>();
  private readonly ledger: LedgerEntryRecord[] = [];
  private readonly auditLogs: PaymentAuditEntry[] = [];
  private readonly webhookSecret: string;

  constructor(options: { webhookSecret: string; adapters?: readonly PaymentAdapter[] }) {
    const secret = typeof options.webhookSecret === 'string' ? options.webhookSecret.trim() : '';
    if (secret.length < 32) {
      throw new Error('Configuração inválida: webhookSecret obrigatório com ao menos 32 caracteres.');
    }
    this.webhookSecret = secret;
    const defaults: readonly PaymentAdapter[] = options.adapters ?? [
      new PixPaymentAdapter(),
      new CardPaymentAdapter(),
      new CashPaymentAdapter(),
      new CheckPaymentAdapter(),
    ];
    for (const adapter of defaults) {
      for (const method of adapter.supportedMethods) {
        this.adapters.set(method, adapter);
      }
    }
  }

  registerOrder(order: ServiceOrderRecord): void {
    assertIntegerCents(order.valorTotalCents, 'valorTotalCents');
    assertIntegerCents(order.valorSinalMinCents, 'valorSinalMinCents');
    this.orders.set(order.id, { ...order });
  }

  getOrder(orderId: string): ServiceOrderRecord | undefined {
    return this.orders.get(orderId);
  }

  getTransaction(txId: string): PaymentTransactionRecord | undefined {
    return this.transactions.get(txId);
  }

  getCheck(checkId: string): CheckRecord | undefined {
    return this.checks.get(checkId);
  }

  getCheckByTransactionId(txId: string): CheckRecord | undefined {
    return Array.from(this.checks.values()).find((c) => c.transacaoId === txId);
  }

  getCashSession(sessionId: string): CashSessionRecord | undefined {
    return this.cashSessions.get(sessionId);
  }

  getLedger(): readonly LedgerEntryRecord[] {
    return this.ledger;
  }

  getAuditLogs(): readonly PaymentAuditEntry[] {
    return this.auditLogs;
  }

  private assertManagerAuth(actor: AuthActor, actionLabel: string): void {
    if (!actor.autenticado || (actor.perfil !== 'gerente' && actor.perfil !== 'admin')) {
      this.appendAudit('critico', 'ACESSO_NEGADO_FINANCEIRO', actor, actionLabel, {
        motivo: 'Permissão de gerente ou administrador autenticada obrigatória',
      });
      throw new Error(`Operação "${actionLabel}" exige permissão de gerente com autenticação válida.`);
    }
  }

  private appendAudit(
    severidade: PaymentAuditEntry['severidade'],
    acao: string,
    actor: AuthActor,
    entidadeId: string,
    detalhes: Record<string, unknown>,
    nowMs = Date.now(),
  ): void {
    this.auditLogs.push({
      id: randomUUID(),
      severidade,
      acao,
      atorId: actor.id,
      atorPerfil: actor.perfil,
      entidadeId,
      detalhes,
      criadoEmMs: nowMs,
    });
  }

  private appendLedger(input: {
    pedidoId: string;
    transacaoId?: string;
    lancamentoOrigemId?: string;
    tipoLancamento: LedgerEntryRecord['tipoLancamento'];
    contaContabil: string;
    valorCents: number;
    chaveIdempotencia: string;
    operadorId: string;
    descricao: string;
    nowMs?: number;
  }): LedgerEntryRecord {
    assertIntegerCents(input.valorCents, 'valorCents');
    if (input.valorCents === 0) {
      throw new Error('Lançamento no livro razão não pode ter valor zero.');
    }
    const existing = this.ledger.find((e) => e.chaveIdempotencia === input.chaveIdempotencia);
    if (existing) return existing;

    const prev = this.ledger[this.ledger.length - 1];
    const hashAnterior = prev ? prev.hashAtual : GENESIS_HASH;
    const sequencia = this.ledger.length + 1;
    const criadoEmMs = input.nowMs ?? Date.now();
    const id = randomUUID();
    const hashPayload = [
      String(sequencia),
      hashAnterior,
      input.pedidoId,
      input.transacaoId ?? '',
      input.tipoLancamento,
      input.contaContabil,
      String(input.valorCents),
      input.chaveIdempotencia,
      input.operadorId,
      input.descricao,
      String(criadoEmMs),
    ].join('|');
    const hashAtual = createHash('sha256').update(hashPayload, 'utf8').digest('hex');

    const entry: LedgerEntryRecord = {
      id,
      sequencia,
      pedidoId: input.pedidoId,
      ...(input.transacaoId ? { transacaoId: input.transacaoId } : {}),
      ...(input.lancamentoOrigemId ? { lancamentoOrigemId: input.lancamentoOrigemId } : {}),
      tipoLancamento: input.tipoLancamento,
      contaContabil: input.contaContabil,
      valorCents: input.valorCents,
      chaveIdempotencia: input.chaveIdempotencia,
      hashAnterior,
      hashAtual,
      operadorId: input.operadorId,
      descricao: input.descricao,
      criadoEmMs,
    };
    this.ledger.push(Object.freeze(entry));
    return entry;
  }

  /** Verifica integridade criptográfica de toda a cadeia do Livro Razão Imutável. */
  verifyLedgerIntegrity(): boolean {
    let expectedPrev = GENESIS_HASH;
    for (let i = 0; i < this.ledger.length; i++) {
      const e = this.ledger[i];
      if (!e || e.sequencia !== i + 1 || e.hashAnterior !== expectedPrev) return false;
      const hashPayload = [
        String(e.sequencia),
        e.hashAnterior,
        e.pedidoId,
        e.transacaoId ?? '',
        e.tipoLancamento,
        e.contaContabil,
        String(e.valorCents),
        e.chaveIdempotencia,
        e.operadorId,
        e.descricao,
        String(e.criadoEmMs),
      ].join('|');
      const recomputed = createHash('sha256').update(hashPayload, 'utf8').digest('hex');
      if (recomputed !== e.hashAtual) return false;
      expectedPrev = e.hashAtual;
    }
    return true;
  }

  // =========================================================================
  // CAIXA FÍSICO (Abertura, Suprimento, Sangria e Fechamento por Operador)
  // =========================================================================

  openCashSession(actor: AuthActor, saldoInicialCents: number, nowMs = Date.now()): CashSessionRecord {
    assertIntegerCents(saldoInicialCents, 'saldoInicialCents');
    if (!actor.autenticado) throw new Error('Operador não autenticado.');
    if (saldoInicialCents < 0) throw new Error('Saldo inicial do caixa não pode ser negativo.');

    for (const s of this.cashSessions.values()) {
      if (s.operadorId === actor.id && s.status === 'aberta') {
        throw new Error('Operador já possui uma sessão de caixa aberta.');
      }
    }

    const session: CashSessionRecord = {
      id: randomUUID(),
      operadorId: actor.id,
      operadorNome: actor.nome,
      status: 'aberta',
      saldoInicialCents,
      totalEntradasCents: 0,
      totalSuprimentosCents: 0,
      totalSangriasCents: 0,
      saldoEsperadoCents: saldoInicialCents,
      abertoEmMs: nowMs,
    };
    this.cashSessions.set(session.id, session);
    this.appendAudit('info', 'CAIXA_ABERTURA', actor, session.id, { saldoInicialCents }, nowMs);
    return session;
  }

  recordCashSupply(actor: AuthActor, sessionId: string, valorCents: number, motivo: string, nowMs = Date.now()): CashSessionRecord {
    if (!actor.autenticado) throw new Error('Operador não autenticado.');
    assertIntegerCents(valorCents, 'valorCents');
    if (valorCents <= 0) throw new Error('Valor de suprimento deve ser maior que zero.');
    const session = this.cashSessions.get(sessionId);
    if (!session || session.status !== 'aberta') throw new Error('Sessão de caixa fechada ou inexistente.');

    session.totalSuprimentosCents += valorCents;
    session.saldoEsperadoCents += valorCents;
    this.appendAudit('info', 'CAIXA_SUPRIMENTO', actor, session.id, { valorCents, motivo }, nowMs);
    return session;
  }

  recordCashWithdrawal(actor: AuthActor, sessionId: string, valorCents: number, motivo: string, nowMs = Date.now()): CashSessionRecord {
    if (!actor.autenticado) throw new Error('Operador não autenticado.');
    assertIntegerCents(valorCents, 'valorCents');
    if (valorCents <= 0) throw new Error('Valor de sangria deve ser maior que zero.');
    const session = this.cashSessions.get(sessionId);
    if (!session || session.status !== 'aberta') throw new Error('Sessão de caixa fechada ou inexistente.');
    if (valorCents > session.saldoEsperadoCents) {
      throw new Error('Saldo insuficiente no caixa para realizar a sangria solicitada.');
    }

    session.totalSangriasCents += valorCents;
    session.saldoEsperadoCents -= valorCents;
    this.appendAudit('alerta', 'CAIXA_SANGRIA', actor, session.id, { valorCents, motivo }, nowMs);
    return session;
  }

  closeCashSession(actor: AuthActor, sessionId: string, saldoContadoCents: number, nowMs = Date.now()): CashSessionRecord {
    if (!actor.autenticado) throw new Error('Operador não autenticado.');
    assertIntegerCents(saldoContadoCents, 'saldoContadoCents');
    const session = this.cashSessions.get(sessionId);
    if (!session || session.status !== 'aberta') throw new Error('Sessão de caixa já fechada ou inexistente.');

    session.status = 'fechada';
    session.saldoContadoCents = saldoContadoCents;
    session.diferencaCents = saldoContadoCents - session.saldoEsperadoCents;
    session.fechadoEmMs = nowMs;
    this.appendAudit(
      session.diferencaCents === 0 ? 'info' : 'alerta',
      'CAIXA_FECHAMENTO',
      actor,
      session.id,
      {
        saldoEsperadoCents: session.saldoEsperadoCents,
        saldoContadoCents,
        diferencaCents: session.diferencaCents,
      },
      nowMs,
    );
    return session;
  }

  // =========================================================================
  // CRIAÇÃO DE COBRANÇA (FRACIONADA / MISTA / IDEMPOTENTE)
  // =========================================================================

  createPaymentIntent(input: {
    actor: AuthActor;
    pedidoId: string;
    tipoCobranca: ChargeType;
    chaveIdempotencia: string;
    descontoCents?: number;
    legs: readonly CreatePaymentLegInput[];
    nowMs?: number;
  }): { intent: PaymentIntentRecord; transactions: readonly PaymentTransactionRecord[]; idempotentReplay: boolean } {
    const nowMs = input.nowMs ?? Date.now();
    if (!input.actor.autenticado) throw new Error('Ator não autenticado.');
    if (!input.chaveIdempotencia.trim()) throw new Error('Chave de idempotência obrigatória.');

    const existingIntentId = this.intentByIdempotency.get(input.chaveIdempotencia);
    if (existingIntentId) {
      const existingIntent = this.intents.get(existingIntentId);
      if (existingIntent) {
        const existingTxs = Array.from(this.transactions.values()).filter((t) => t.intencaoId === existingIntent.id);
        return { intent: existingIntent, transactions: existingTxs, idempotentReplay: true };
      }
    }

    const order = this.orders.get(input.pedidoId);
    if (!order) throw new Error('Ordem de Serviço não encontrada.');
    if (input.legs.length === 0) throw new Error('Informe ao menos um meio de pagamento.');

    const descontoCents = input.descontoCents ?? 0;
    assertIntegerCents(descontoCents, 'descontoCents');
    if (descontoCents < 0) throw new Error('Desconto não pode ser negativo.');

    const maxOperatorDiscountCents = Math.round((order.valorTotalCents * OPERATOR_MAX_DISCOUNT_BPS) / 10_000);
    if (descontoCents > maxOperatorDiscountCents) {
      this.assertManagerAuth(input.actor, 'Desconto acima do limite do operador');
    }

    const valorEsperadoCents = input.legs.reduce((sum, leg) => {
      assertIntegerCents(leg.valorCents, 'leg.valorCents');
      if (leg.valorCents <= 0) throw new Error('Cada parcela/meio de pagamento deve ser maior que zero.');
      return sum + leg.valorCents;
    }, 0);

    const intent: PaymentIntentRecord = {
      id: randomUUID(),
      pedidoId: order.id,
      tipoCobranca: input.tipoCobranca,
      chaveIdempotencia: input.chaveIdempotencia,
      valorEsperadoCents,
      valorLiquidadoCents: 0,
      descontoCents,
      ...(descontoCents > maxOperatorDiscountCents ? { aprovadoPorGerenteId: input.actor.id } : {}),
      estado: 'Pendente',
      criadoEmMs: nowMs,
      atualizadoEmMs: nowMs,
    };
    this.intents.set(intent.id, intent);
    this.intentByIdempotency.set(intent.chaveIdempotencia, intent.id);

    const createdTxs: PaymentTransactionRecord[] = [];
    for (const leg of input.legs) {
      const tx = this.createSingleTransaction(intent, order, leg, input.actor, nowMs);
      createdTxs.push(tx);
    }

    this.recomputeIntentAndOrderState(intent.id, input.actor, nowMs);
    return { intent, transactions: createdTxs, idempotentReplay: false };
  }

  private createSingleTransaction(
    intent: PaymentIntentRecord,
    order: ServiceOrderRecord,
    leg: CreatePaymentLegInput,
    actor: AuthActor,
    nowMs: number,
  ): PaymentTransactionRecord {
    const existingTxId = this.txByIdempotency.get(leg.chaveIdempotencia);
    if (existingTxId) {
      const existingTx = this.transactions.get(existingTxId);
      if (existingTx) return existingTx;
    }

    const adapter = this.adapters.get(leg.meioPagamento);
    if (!adapter) throw new Error(`Adapter não registrado para o meio ${leg.meioPagamento}.`);

    if (leg.meioPagamento === 'dinheiro') {
      const session = leg.sessaoCaixaId ? this.cashSessions.get(leg.sessaoCaixaId) : undefined;
      if (!session || session.status !== 'aberta') {
        throw new Error('Pagamento em dinheiro exige vínculo obrigatório a uma sessão de caixa aberta.');
      }
    }

    if (leg.meioPagamento === 'cheque' && !leg.checkMeta) {
      throw new Error('Pagamento em cheque exige dados bancários e datas de emissão/compensação.');
    }

    const chargeRes = adapter.createCharge(
      {
        pedidoId: order.id,
        chaveIdempotencia: leg.chaveIdempotencia,
        valorCents: leg.valorCents,
        metadata: {
          meio: leg.meioPagamento,
          ...(leg.valorRecebidoCents !== undefined ? { valorRecebidoCents: leg.valorRecebidoCents } : {}),
          ...(leg.cardMeta ?? {}),
        },
      },
      nowMs,
    );

    const commercialSplits = leg.commercialSplits
      ? computeCommercialSplit(leg.valorCents, chargeRes.taxaValorCents, leg.commercialSplits).splits
      : [];
    const taxSplit = leg.taxSplit ? computeTaxSplitIbsCbs(leg.valorCents, leg.taxSplit) : undefined;

    const tx: PaymentTransactionRecord = {
      id: randomUUID(),
      intencaoId: intent.id,
      pedidoId: order.id,
      meioPagamento: leg.meioPagamento,
      chaveIdempotencia: leg.chaveIdempotencia,
      estado: chargeRes.estadoInicial,
      valorBrutoCents: leg.valorCents,
      taxaMdrBps: chargeRes.taxaMdrBps,
      taxaValorCents: chargeRes.taxaValorCents,
      valorDevolvidoCents: 0,
      ...(chargeRes.pix
        ? {
            pixTxid: chargeRes.pix.txid,
            pixQrPayload: chargeRes.pix.qrPayload,
            pixExpiraEmMs: chargeRes.pix.expiraEmMs,
          }
        : {}),
      ...(chargeRes.card
        ? {
            gatewayNome: chargeRes.card.gatewayNome,
            cartaoNsu: chargeRes.card.nsu,
            cartaoCodAutorizacao: chargeRes.card.codAutorizacao,
            cartaoBandeira: chargeRes.card.bandeira,
            cartaoParcelas: chargeRes.card.parcelas,
            cartaoDataLiquidacaoIso: chargeRes.card.dataLiquidacaoIso,
          }
        : {}),
      ...(chargeRes.cash && leg.sessaoCaixaId
        ? {
            sessaoCaixaId: leg.sessaoCaixaId,
            dinheiroRecebidoCents: chargeRes.cash.recebidoCents,
            dinheiroTrocoCents: chargeRes.cash.trocoCents,
          }
        : {}),
      commercialSplits,
      ...(taxSplit ? { taxSplit } : {}),
      criadoEmMs: nowMs,
      atualizadoEmMs: nowMs,
    };

    this.transactions.set(tx.id, tx);
    this.txByIdempotency.set(tx.chaveIdempotencia, tx.id);

    if (leg.meioPagamento === 'cheque' && leg.checkMeta) {
      const check: CheckRecord = {
        id: randomUUID(),
        transacaoId: tx.id,
        pedidoId: order.id,
        banco: leg.checkMeta.banco,
        agencia: leg.checkMeta.agencia,
        conta: leg.checkMeta.conta,
        numero: leg.checkMeta.numero,
        documentoEmitente: leg.checkMeta.documentoEmitente,
        valorCents: leg.valorCents,
        dataEmissaoIso: leg.checkMeta.dataEmissaoIso,
        dataCompensacaoIso: leg.checkMeta.dataCompensacaoIso,
        estado: 'em_carteira',
      };
      this.checks.set(check.id, check);
    }

    if (tx.estado === 'Pago') {
      if (tx.meioPagamento === 'dinheiro' && tx.sessaoCaixaId) {
        const session = this.cashSessions.get(tx.sessaoCaixaId);
        if (session) {
          session.totalEntradasCents += tx.valorBrutoCents;
          session.saldoEsperadoCents += tx.valorBrutoCents;
        }
      }
      this.recordSettlementLedger(tx, actor, nowMs);
    }

    return tx;
  }

  private recordSettlementLedger(tx: PaymentTransactionRecord, actor: AuthActor, nowMs: number): void {
    this.appendLedger({
      pedidoId: tx.pedidoId,
      transacaoId: tx.id,
      tipoLancamento: 'credito_pagamento',
      contaContabil: `receita:${tx.meioPagamento}`,
      valorCents: tx.valorBrutoCents,
      chaveIdempotencia: `ledger:pay:${tx.id}`,
      operadorId: actor.id,
      descricao: `Liquidação ${tx.meioPagamento.toUpperCase()} · OS ${tx.pedidoId}`,
      nowMs,
    });

    if (tx.taxaValorCents > 0) {
      this.appendLedger({
        pedidoId: tx.pedidoId,
        transacaoId: tx.id,
        tipoLancamento: 'taxa_gateway',
        contaContabil: 'despesa:mdr_gateway',
        valorCents: -tx.taxaValorCents,
        chaveIdempotencia: `ledger:fee:${tx.id}`,
        operadorId: actor.id,
        descricao: `Taxa MDR (${String(tx.taxaMdrBps)} bps) · ${tx.gatewayNome ?? tx.meioPagamento}`,
        nowMs,
      });
    }

    for (const sp of tx.commercialSplits) {
      if (sp.liquidoDestinatarioCents > 0) {
        this.appendLedger({
          pedidoId: tx.pedidoId,
          transacaoId: tx.id,
          tipoLancamento: 'split_comercial',
          contaContabil: `split:${sp.destinatarioId}`,
          valorCents: -sp.liquidoDestinatarioCents,
          chaveIdempotencia: `ledger:split:${tx.id}:${sp.destinatarioId}`,
          operadorId: actor.id,
          descricao: `Split comercial para ${sp.destinatarioNome} (taxas: ${sp.responsavelTaxas}, estorno: ${sp.responsavelEstorno})`,
          nowMs,
        });
      }
    }

    if (tx.taxSplit) {
      if (tx.taxSplit.ibsCents > 0) {
        this.appendLedger({
          pedidoId: tx.pedidoId,
          transacaoId: tx.id,
          tipoLancamento: 'retencao_ibs',
          contaContabil: 'tributos:ibs_retido',
          valorCents: -tx.taxSplit.ibsCents,
          chaveIdempotencia: `ledger:ibs:${tx.id}`,
          operadorId: actor.id,
          descricao: `Retenção IBS · NF-e ${tx.taxSplit.chaveNfe}`,
          nowMs,
        });
      }
      if (tx.taxSplit.cbsCents > 0) {
        this.appendLedger({
          pedidoId: tx.pedidoId,
          transacaoId: tx.id,
          tipoLancamento: 'retencao_cbs',
          contaContabil: 'tributos:cbs_retido',
          valorCents: -tx.taxSplit.cbsCents,
          chaveIdempotencia: `ledger:cbs:${tx.id}`,
          operadorId: actor.id,
          descricao: `Retenção CBS · NF-e ${tx.taxSplit.chaveNfe}`,
          nowMs,
        });
      }
    }
  }

  private recomputeIntentAndOrderState(intentId: string, actor: AuthActor, nowMs: number): void {
    const intent = this.intents.get(intentId);
    if (!intent) return;
    const txs = Array.from(this.transactions.values()).filter((t) => t.intencaoId === intent.id);
    const settledCents = txs
      .filter((t) => t.estado === 'Pago')
      .reduce((sum, t) => sum + Math.max(0, t.valorBrutoCents - t.valorDevolvidoCents), 0);

    intent.valorLiquidadoCents = settledCents;
    intent.atualizadoEmMs = nowMs;
    if (settledCents >= intent.valorEsperadoCents && intent.estado !== 'Pago') {
      assertPaymentTransition(intent.estado, 'Pago');
      intent.estado = 'Pago';
    } else if (settledCents > 0 && settledCents < intent.valorEsperadoCents) {
      if (
        intent.estado === 'Pendente' ||
        intent.estado === 'Processando' ||
        intent.estado === 'Autorizado'
      ) {
        assertPaymentTransition(intent.estado, 'Parcial');
        intent.estado = 'Parcial';
      } else if (intent.estado === 'Pago') {
        intent.estado = 'Parcial';
      }
    } else if (settledCents === 0 && (intent.estado === 'Pago' || intent.estado === 'Parcial')) {
      const hasPix = txs.some((t) => t.meioPagamento === 'pix' && t.estado === 'Devolvido');
      const hasCheck = txs.some((t) => t.meioPagamento === 'cheque' && t.estado === 'Devolvido');
      intent.estado = hasPix || hasCheck ? 'Devolvido' : 'Estornado';
    }

    const order = this.orders.get(intent.pedidoId);
    if (!order) return;
    const allOrderTxs = Array.from(this.transactions.values()).filter((t) => t.pedidoId === order.id);
    order.valorPagoCents = allOrderTxs
      .filter((t) => t.estado === 'Pago')
      .reduce((sum, t) => sum + Math.max(0, t.valorBrutoCents - t.valorDevolvidoCents), 0);

    // Regra 3.1: confirmação do sinal libera automaticamente a Ordem de Serviço para produção
    if (
      (order.statusProducao === 'orcamento' || order.statusProducao === 'aguardando_sinal') &&
      order.valorPagoCents >= order.valorSinalMinCents &&
      order.valorPagoCents > 0
    ) {
      order.statusProducao = 'liberado_producao';
      order.liberadoProducaoEmMs = nowMs;
      this.appendAudit('info', 'OS_LIBERADA_PRODUCAO_POR_SINAL', actor, order.id, {
        codigoOs: order.codigoOs,
        valorPagoCents: order.valorPagoCents,
        valorSinalMinCents: order.valorSinalMinCents,
      }, nowMs);
    }
  }

  // =========================================================================
  // CONCILIAÇÃO DUPLA PIX (WEBHOOK HMAC + CONSULTA ATIVA) & CAPTURA CARTÃO
  // =========================================================================

  processPixWebhook(input: {
    rawBody: string;
    hmacSignatureHex: string;
    idempotencyKey: string;
    txid: string;
    endToEndId: string;
    valorCents: number;
    eventTimestampMs?: number;
    nowMs?: number;
  }): { ok: true; replayed: boolean; transaction: PaymentTransactionRecord } {
    const nowMs = input.nowMs ?? Date.now();
    if (!verifyWebhookHmac(input.rawBody, input.hmacSignatureHex, this.webhookSecret)) {
      throw new Error('Assinatura HMAC do webhook Pix inválida.');
    }

    let parsedBody: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(input.rawBody);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Corpo JSON inválido.');
      }
      parsedBody = parsed as Record<string, unknown>;
    } catch {
      throw new Error('Corpo JSON do webhook Pix inválido.');
    }

    const bodyTxid = typeof parsedBody['txid'] === 'string' ? parsedBody['txid'] : '';
    const bodyE2e = typeof parsedBody['endToEndId'] === 'string' ? parsedBody['endToEndId'] : '';
    const bodyValor = typeof parsedBody['valorCents'] === 'number' ? parsedBody['valorCents'] : Number.NaN;
    if (bodyTxid !== input.txid || bodyE2e !== input.endToEndId || bodyValor !== input.valorCents) {
      throw new Error('Payload assinado do webhook Pix diverge dos campos informados.');
    }
    const rawTs =
      typeof parsedBody['timestampMs'] === 'number'
        ? parsedBody['timestampMs']
        : input.eventTimestampMs;
    if (rawTs !== undefined && !verifyWebhookTimestampWindow(rawTs, nowMs)) {
      throw new Error('Webhook Pix fora da janela temporal permitida (anti-replay).');
    }

    const tx = Array.from(this.transactions.values()).find((t) => t.pixTxid === bodyTxid);
    if (!tx) throw new Error(`Transação Pix não encontrada para txid ${bodyTxid}.`);

    if (this.processedWebhooks.has(input.idempotencyKey)) {
      return { ok: true, replayed: true, transaction: tx };
    }

    if (bodyValor !== tx.valorBrutoCents) {
      throw new Error('Valor recebido no webhook Pix diverge do valor da transação.');
    }
    if (tx.pixExpiraEmMs !== undefined && nowMs > tx.pixExpiraEmMs) {
      throw new Error('Cobrança Pix expirada para liquidação por webhook.');
    }

    if (tx.estado !== 'Pago') {
      assertPaymentTransition(tx.estado, 'Pago');
      tx.estado = 'Pago';
      tx.pixEndToEndId = bodyE2e;
      tx.webhookHmacValidado = true;
      tx.atualizadoEmMs = nowMs;

      const sysActor: AuthActor = { id: 'pix-webhook', nome: 'Webhook Pix', perfil: 'admin', autenticado: true };
      this.recordSettlementLedger(tx, sysActor, nowMs);
      this.recomputeIntentAndOrderState(tx.intencaoId, sysActor, nowMs);
    }
    this.processedWebhooks.add(input.idempotencyKey);
    return { ok: true, replayed: false, transaction: tx };
  }

  /** Conciliação ativa periódica (polling) para Pix pendentes sem depender apenas de webhook. */
  reconcilePixByPolling(txId: string, endToEndId: string, nowMs = Date.now()): PaymentTransactionRecord {
    const tx = this.transactions.get(txId);
    if (!tx || tx.meioPagamento !== 'pix') throw new Error('Transação Pix não encontrada.');
    if (tx.estado === 'Pago') {
      tx.conciliadoViaPolling = true;
      return tx;
    }
    assertPaymentTransition(tx.estado, 'Pago');
    tx.estado = 'Pago';
    tx.pixEndToEndId = endToEndId;
    tx.conciliadoViaPolling = true;
    tx.atualizadoEmMs = nowMs;

    const sysActor: AuthActor = { id: 'pix-polling', nome: 'Conciliação Ativa Pix', perfil: 'admin', autenticado: true };
    this.recordSettlementLedger(tx, sysActor, nowMs);
    this.recomputeIntentAndOrderState(tx.intencaoId, sysActor, nowMs);
    return tx;
  }

  /** Baixa manual ou captura de transação autorizada (exige gerente/admin para baixa manual). */
  settleTransactionManually(actor: AuthActor, txId: string, nowMs = Date.now()): PaymentTransactionRecord {
    this.assertManagerAuth(actor, 'Baixa manual de pagamento');
    const tx = this.transactions.get(txId);
    if (!tx) throw new Error('Transação não encontrada.');
    assertPaymentTransition(tx.estado, 'Pago');
    tx.estado = 'Pago';
    tx.atualizadoEmMs = nowMs;
    this.recordSettlementLedger(tx, actor, nowMs);
    this.recomputeIntentAndOrderState(tx.intencaoId, actor, nowMs);
    this.appendAudit('alerta', 'BAIXA_MANUAL_PAGAMENTO', actor, tx.id, { valorCents: tx.valorBrutoCents }, nowMs);
    return tx;
  }

  // =========================================================================
  // ESTORNO / DEVOLUÇÃO PIX (GERA COMPENSAÇÃO NO LIVRO RAZÃO IMUTÁVEL)
  // =========================================================================

  refundTransaction(input: {
    actor: AuthActor;
    txId: string;
    valorDevolucaoCents: number;
    motivo: string;
    chaveIdempotencia: string;
    nowMs?: number;
  }): { transaction: PaymentTransactionRecord; compensatingEntry: LedgerEntryRecord } {
    const nowMs = input.nowMs ?? Date.now();
    this.assertManagerAuth(input.actor, 'Estorno / Devolução de pagamento');
    assertIntegerCents(input.valorDevolucaoCents, 'valorDevolucaoCents');

    const tx = this.transactions.get(input.txId);
    if (!tx) throw new Error('Transação não encontrada.');
    const existingRefund = this.ledger.find((e) => e.chaveIdempotencia === input.chaveIdempotencia);
    if (existingRefund) {
      return { transaction: tx, compensatingEntry: existingRefund };
    }
    if (tx.estado !== 'Pago') {
      throw new Error(`Estorno ou devolução exige transação liquidada (estado atual: ${tx.estado}).`);
    }
    const disponivel = tx.valorBrutoCents - tx.valorDevolvidoCents;
    if (input.valorDevolucaoCents <= 0 || input.valorDevolucaoCents > disponivel) {
      throw new Error('Valor de devolução excede o saldo líquido disponível da transação.');
    }

    const originalLedger = this.ledger.find(
      (l) => l.transacaoId === tx.id && l.tipoLancamento === 'credito_pagamento',
    );
    const isFull = input.valorDevolucaoCents === disponivel;
    const nextState = tx.meioPagamento === 'pix' ? 'Devolvido' : 'Estornado';
    if (isFull) {
      assertPaymentTransition(tx.estado, nextState);
      tx.estado = nextState;
    }
    tx.valorDevolvidoCents += input.valorDevolucaoCents;
    tx.atualizadoEmMs = nowMs;

    const compensatingEntry = this.appendLedger({
      pedidoId: tx.pedidoId,
      transacaoId: tx.id,
      ...(originalLedger ? { lancamentoOrigemId: originalLedger.id } : {}),
      tipoLancamento: tx.meioPagamento === 'pix' ? 'compensacao_devolucao_pix' : 'compensacao_estorno',
      contaContabil: `estorno:${tx.meioPagamento}`,
      valorCents: -input.valorDevolucaoCents,
      chaveIdempotencia: input.chaveIdempotencia,
      operadorId: input.actor.id,
      descricao: `Compensação (${isFull ? 'total' : 'parcial'}): ${input.motivo}`,
      nowMs,
    });

    this.recomputeIntentAndOrderState(tx.intencaoId, input.actor, nowMs);
    this.appendAudit('alerta', 'ESTORNO_OU_DEVOLUCAO', input.actor, tx.id, {
      valorDevolucaoCents: input.valorDevolucaoCents,
      parcial: !isFull,
      motivo: input.motivo,
    }, nowMs);

    return { transaction: tx, compensatingEntry };
  }

  // =========================================================================
  // CICLO DE VIDA COMPLETO DE CHEQUES
  // =========================================================================

  advanceCheckLifecycle(input: {
    actor: AuthActor;
    checkId: string;
    nextState: CheckState;
    motivoDevolucao?: string;
    nowMs?: number;
  }): CheckRecord {
    const nowMs = input.nowMs ?? Date.now();
    const check = this.checks.get(input.checkId);
    if (!check) throw new Error('Cheque não encontrado.');
    assertCheckTransition(check.estado, input.nextState);

    const tx = this.transactions.get(check.transacaoId);
    if (!tx) throw new Error('Transação do cheque não encontrada.');

    check.estado = input.nextState;
    if (input.motivoDevolucao) check.motivoDevolucao = input.motivoDevolucao;

    if (input.nextState === 'compensado' || input.nextState === 'quitado') {
      if (tx.estado !== 'Pago') {
        assertPaymentTransition(tx.estado, 'Pago');
        tx.estado = 'Pago';
        tx.atualizadoEmMs = nowMs;
        this.recordSettlementLedger(tx, input.actor, nowMs);
        this.recomputeIntentAndOrderState(tx.intencaoId, input.actor, nowMs);
      }
    } else if (input.nextState === 'devolvido') {
      this.assertManagerAuth(input.actor, 'Registro de cheque devolvido');
      const originalLedger = this.ledger.find(
        (l) => l.transacaoId === tx.id && l.tipoLancamento === 'credito_pagamento',
      );
      if (tx.estado === 'Pago') {
        assertPaymentTransition(tx.estado, 'Devolvido');
        tx.estado = 'Devolvido';
        tx.atualizadoEmMs = nowMs;
        this.appendLedger({
          pedidoId: tx.pedidoId,
          transacaoId: tx.id,
          ...(originalLedger ? { lancamentoOrigemId: originalLedger.id } : {}),
          tipoLancamento: 'compensacao_cheque_devolvido',
          contaContabil: 'estorno:cheque',
          valorCents: -tx.valorBrutoCents,
          chaveIdempotencia: `ledger:cheque-dev:${check.id}:${tx.id}`,
          operadorId: input.actor.id,
          descricao: `Cheque nº ${check.numero} devolvido: ${input.motivoDevolucao ?? 'sem motivo informado'}`,
          nowMs,
        });
        this.recomputeIntentAndOrderState(tx.intencaoId, input.actor, nowMs);
      }
    }

    this.appendAudit('info', `CHEQUE_${input.nextState.toUpperCase()}`, input.actor, check.id, {
      numero: check.numero,
      ...(input.motivoDevolucao ? { motivoDevolucao: input.motivoDevolucao } : {}),
    }, nowMs);
    return check;
  }
}
