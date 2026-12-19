import { calcOrderTotals, orderCode } from './calc.js';
import { formatDateBr, todayIso } from './dates.js';
import { formatBrl } from './money.js';
import type { ErpDatabase, Order } from './types.js';

export const NFSE_PORTAL_URL = 'https://www.nfse.gov.br/EmissorNacional';

export interface NfseStageCheck {
  id: string;
  label: string;
  done: boolean;
}

export interface NfseEligibility {
  eligible: boolean;
  completedStages: number;
  requiredStages: number;
  stages: NfseStageCheck[];
  reason?: string;
}

export interface NfseDpsDraft {
  orderId: string;
  orderCode: string;
  prestadorRazao: string;
  prestadorCnpj: string;
  prestadorMunicipio: string;
  tomadorNome: string;
  tomadorDoc: string;
  tomadorCidade: string;
  competencia: string;
  codigoTributacaoNacional: string;
  valorServicosCents: number;
  discriminacao: string;
}

/**
 * Regra obrigatória de trâmite: a NFS-e só se torna passível de emissão (opcional)
 * após o serviço ter concluído ao menos 2 etapas reais do fluxo operacional e estar
 * no estágio final do Kanban (Entrega / Concluído).
 */
export function evaluateNfseEligibility(order: Order): NfseEligibility {
  const isCanceledOrLost = order.fase === 'cancelado' || order.fase === 'perdido';
  const stageApproved = !isCanceledOrLost && order.fase !== 'orcamento';
  const stageExecutionDone =
    !isCanceledOrLost &&
    (order.prodEtapa >= 2 ||
      order.fase === 'qualidade' ||
      order.fase === 'expedicao' ||
      order.fase === 'concluido');
  const stageFinalKanban = order.fase === 'expedicao' || order.fase === 'concluido';

  const stages: NfseStageCheck[] = [
    { id: 'aprovado', label: 'Etapa 1 · Orçamento aprovado e OS aberta', done: stageApproved },
    { id: 'execucao', label: 'Etapa 2 · Execução técnica concluída', done: stageExecutionDone },
    { id: 'final', label: 'Etapa 3 · Serviço no último Kanban (Entrega / Concluído)', done: stageFinalKanban },
  ];

  const completedStages = stages.filter((s) => s.done).length;
  const requiredStages = 2;

  if (isCanceledOrLost) {
    return {
      eligible: false,
      completedStages: 0,
      requiredStages,
      stages,
      reason: 'Pedidos cancelados ou recusados não são elegíveis para emissão de NFS-e.',
    };
  }

  if (!stageFinalKanban || completedStages < requiredStages) {
    return {
      eligible: false,
      completedStages,
      requiredStages,
      stages,
      reason: `Conclua ao menos ${requiredStages} etapas e avance o pedido para Entrega/Concluído no último Kanban para liberar a emissão opcional de NFS-e.`,
    };
  }

  return {
    eligible: true,
    completedStages,
    requiredStages,
    stages,
  };
}

/** Monta a DPS (Declaração de Prestação de Serviços) a partir dos dados reais do pedido. */
export function buildNfseDpsDraft(order: Order, db: ErpDatabase): NfseDpsDraft {
  const client = db.clientes.find((c) => c.id === order.clienteId);
  const totals = calcOrderTotals(order, db);
  const valorServicosCents = order.totalCents ?? totals.totalCents;
  const code = orderCode(order);

  const plates = order.veiculoIds
    .map((vid) => db.veiculos.find((v) => v.id === vid)?.placa)
    .filter((p): p is string => Boolean(p));

  const itemsText = order.itens
    .map((it) => `${it.qtd}x ${it.desc}${it.veiculoPlaca ? ` [${it.veiculoPlaca}]` : ''}`)
    .join('; ');

  const discriminacao = [
    `Serviços referentes à ${code}${plates.length > 0 ? ` · Veículo(s): ${plates.join(', ')}` : ''}.`,
    itemsText ? `Itens: ${itemsText}.` : '',
    `Regime MEI · Emissão opcional via Portal Nacional NFS-e.`,
  ]
    .filter(Boolean)
    .join(' ');

  return {
    orderId: order.id,
    orderCode: code,
    prestadorRazao: db.config.razao,
    prestadorCnpj: db.config.cnpj,
    prestadorMunicipio: db.config.cidade,
    tomadorNome: client?.nome ?? 'Cliente não identificado',
    tomadorDoc: client?.doc || '',
    tomadorCidade: client?.cidade || db.config.cidade,
    competencia: todayIso(),
    codigoTributacaoNacional: '14.01.01',
    valorServicosCents,
    discriminacao,
  };
}

/** Formata texto limpo para colar rapidamente no Emissor Nacional (nfse.gov.br). */
export function formatNfseClipboardSummary(dps: NfseDpsDraft): string {
  return [
    `=== DADOS PARA EMISSÃO DE NFS-e (nfse.gov.br) ===`,
    `Referência ERP: ${dps.orderCode}`,
    `Competência: ${formatDateBr(dps.competencia)}`,
    `Prestador: ${dps.prestadorRazao} (CNPJ ${dps.prestadorCnpj})`,
    `Tomador: ${dps.tomadorNome}${dps.tomadorDoc ? ` · CPF/CNPJ ${dps.tomadorDoc}` : ''}`,
    `Município: ${dps.tomadorCidade}`,
    `Código Tributação Nacional: ${dps.codigoTributacaoNacional}`,
    `Valor dos Serviços: ${formatBrl(dps.valorServicosCents)}`,
    `Discriminação:`,
    dps.discriminacao,
  ].join('\n');
}
