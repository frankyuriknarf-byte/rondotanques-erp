export type PaymentState =
  | 'Pendente'
  | 'Processando'
  | 'Autorizado'
  | 'Pago'
  | 'Parcial'
  | 'Expirado'
  | 'Falhou'
  | 'Estornado'
  | 'Devolvido'
  | 'EmDisputa';

export type CheckState =
  | 'em_carteira'
  | 'depositado'
  | 'compensado'
  | 'devolvido'
  | 'reapresentado'
  | 'quitado';

export type PaymentMethod = 'pix' | 'credito' | 'debito' | 'dinheiro' | 'cheque';
export type ChargeType = 'sinal' | 'saldo' | 'integral' | 'misto';
export type SplitPartyRole = 'grafica' | 'parceiro' | 'proporcional';
export type ActorRole = 'admin' | 'gerente' | 'operador';

export interface AuthActor {
  readonly id: string;
  readonly nome: string;
  readonly perfil: ActorRole;
  readonly autenticado: boolean;
}

export interface ServiceOrderRecord {
  readonly id: string;
  readonly codigoOs: string;
  readonly clienteId: string;
  statusProducao:
    | 'orcamento'
    | 'aguardando_sinal'
    | 'liberado_producao'
    | 'em_producao'
    | 'concluido'
    | 'cancelado';
  readonly valorTotalCents: number;
  readonly valorSinalMinCents: number;
  valorPagoCents: number;
  chaveNfe?: string;
  liberadoProducaoEmMs?: number;
}

export interface CommercialSplitRuleInput {
  readonly destinatarioId: string;
  readonly destinatarioNome: string;
  readonly modoCalculo: 'percentual' | 'fixo';
  /** Base 10000 (ex.: 1500 = 15,00%). Obrigatório quando modoCalculo === 'percentual'. */
  readonly percentualBps?: number;
  /** Valor inteiro em centavos. Obrigatório quando modoCalculo === 'fixo'. */
  readonly valorFixoCents?: number;
  readonly responsavelTaxas: SplitPartyRole;
  readonly responsavelEstorno: SplitPartyRole;
}

export interface TaxSplitIbsCbsInput {
  readonly chaveNfe: string;
  /** Alíquota IBS em bps (ex.: 1700 = 17,00%). */
  readonly aliquotaIbsBps: number;
  /** Alíquota CBS em bps (ex.: 880 = 8,80%). */
  readonly aliquotaCbsBps: number;
}

export interface ComputedCommercialSplit {
  readonly destinatarioId: string;
  readonly destinatarioNome: string;
  readonly valorCents: number;
  readonly taxaAlocadaCents: number;
  readonly liquidoDestinatarioCents: number;
  readonly responsavelTaxas: SplitPartyRole;
  readonly responsavelEstorno: SplitPartyRole;
}

export interface ComputedTaxSplit {
  readonly chaveNfe: string;
  readonly valorBrutoCents: number;
  readonly ibsCents: number;
  readonly cbsCents: number;
  readonly tributosRetidosCents: number;
  readonly valorLiquidoGraficaCents: number;
}

export interface CashSessionRecord {
  readonly id: string;
  readonly operadorId: string;
  readonly operadorNome: string;
  status: 'aberta' | 'fechada';
  readonly saldoInicialCents: number;
  totalEntradasCents: number;
  totalSuprimentosCents: number;
  totalSangriasCents: number;
  saldoEsperadoCents: number;
  saldoContadoCents?: number;
  diferencaCents?: number;
  readonly abertoEmMs: number;
  fechadoEmMs?: number;
}

export interface CheckRecord {
  readonly id: string;
  readonly transacaoId: string;
  readonly pedidoId: string;
  readonly banco: string;
  readonly agencia: string;
  readonly conta: string;
  readonly numero: string;
  readonly documentoEmitente: string;
  readonly valorCents: number;
  readonly dataEmissaoIso: string;
  readonly dataCompensacaoIso: string;
  estado: CheckState;
  motivoDevolucao?: string;
}

export interface PaymentTransactionRecord {
  readonly id: string;
  readonly intencaoId: string;
  readonly pedidoId: string;
  readonly meioPagamento: PaymentMethod;
  readonly chaveIdempotencia: string;
  estado: PaymentState;
  readonly valorBrutoCents: number;
  readonly taxaMdrBps: number;
  readonly taxaValorCents: number;
  valorDevolvidoCents: number;
  // Pix
  pixTxid?: string;
  pixEndToEndId?: string;
  pixQrPayload?: string;
  pixExpiraEmMs?: number;
  webhookHmacValidado?: boolean;
  conciliadoViaPolling?: boolean;
  // Cartão (PCI-DSS: nunca PAN ou CVV)
  gatewayNome?: string;
  cartaoNsu?: string;
  cartaoCodAutorizacao?: string;
  cartaoBandeira?: string;
  cartaoParcelas?: number;
  cartaoDataLiquidacaoIso?: string;
  // Dinheiro
  sessaoCaixaId?: string;
  dinheiroRecebidoCents?: number;
  dinheiroTrocoCents?: number;
  // Split
  commercialSplits: readonly ComputedCommercialSplit[];
  taxSplit?: ComputedTaxSplit;
  readonly criadoEmMs: number;
  atualizadoEmMs: number;
}

export interface PaymentIntentRecord {
  readonly id: string;
  readonly pedidoId: string;
  readonly tipoCobranca: ChargeType;
  readonly chaveIdempotencia: string;
  readonly valorEsperadoCents: number;
  valorLiquidadoCents: number;
  readonly descontoCents: number;
  readonly aprovadoPorGerenteId?: string;
  estado: PaymentState;
  readonly criadoEmMs: number;
  atualizadoEmMs: number;
}

export interface LedgerEntryRecord {
  readonly id: string;
  readonly sequencia: number;
  readonly pedidoId: string;
  readonly transacaoId?: string;
  readonly lancamentoOrigemId?: string;
  readonly tipoLancamento:
    | 'credito_pagamento'
    | 'compensacao_estorno'
    | 'compensacao_devolucao_pix'
    | 'compensacao_cheque_devolvido'
    | 'split_comercial'
    | 'retencao_ibs'
    | 'retencao_cbs'
    | 'taxa_gateway'
    | 'caixa_abertura'
    | 'caixa_suprimento'
    | 'caixa_sangria'
    | 'caixa_fechamento';
  readonly contaContabil: string;
  readonly valorCents: number;
  readonly chaveIdempotencia: string;
  readonly hashAnterior: string;
  readonly hashAtual: string;
  readonly operadorId: string;
  readonly descricao: string;
  readonly criadoEmMs: number;
}

export interface PaymentAuditEntry {
  readonly id: string;
  readonly severidade: 'info' | 'alerta' | 'critico';
  readonly acao: string;
  readonly atorId: string;
  readonly atorPerfil: ActorRole;
  readonly entidadeId: string;
  readonly detalhes: Record<string, unknown>;
  readonly criadoEmMs: number;
}
