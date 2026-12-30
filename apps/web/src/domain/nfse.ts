import { calcOrderTotals, orderCode } from './calc.js';
import { formatDateBr, todayIso } from './dates.js';
import { formatBrl } from './money.js';
import type { ErpDatabase, Order, PurchaseOrder } from './types.js';

export const NFSE_PORTAL_URL = 'https://www.nfse.gov.br/EmissorNacional';
export const NFSE_API_UNCONFIGURED_MESSAGE =
  'API fiscal não configurada. Defina VITE_NFSE_API_URL no build ou emita pelo Portal Nacional nfse.gov.br.';
const DEFAULT_NFSE_API_TIMEOUT_MS = 15_000;

export interface NfseApiConfig {
  apiUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface NfseApiEmitResult {
  ok: boolean;
  configured: boolean;
  status?: number;
  numero?: string;
  chave?: string;
  protocolo?: string;
  pdfUrl?: string;
  xmlUrl?: string;
  message?: string;
  error?: string;
}

export interface NfseApiDpsPayload {
  versao: '1.0';
  referenciaErp: string;
  orderId: string;
  competencia: string;
  prestador: {
    razaoSocial: string;
    cnpj: string;
    municipio: string;
  };
  tomador: {
    nome: string;
    documento: string;
    municipio: string;
  };
  servico: {
    codigoTributacaoNacional: string;
    valorServicosCents: number;
    discriminacao: string;
  };
}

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

function readEnvNfseApiUrl(): string {
  const env = import.meta.env as Record<string, unknown>;
  const raw = env['VITE_NFSE_API_URL'];
  return typeof raw === 'string' ? raw.trim() : '';
}

function resolveNfseApiUrl(config?: NfseApiConfig): string {
  if (config?.apiUrl !== undefined) {
    return config.apiUrl.trim();
  }
  return readEnvNfseApiUrl();
}

function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
}

function validateNfseEndpoint(rawUrl: string): { ok: true; endpoint: string } | { ok: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      ok: false,
      error: 'URL da API fiscal inválida. Informe um endereço HTTPS completo.',
    };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: 'A URL da API fiscal não pode conter credenciais embutidas.',
    };
  }
  const isHttps = parsed.protocol === 'https:';
  const isLocalHttp = parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname);
  if (!isHttps && !isLocalHttp) {
    return {
      ok: false,
      error: 'A API fiscal deve usar HTTPS (HTTP permitido apenas em localhost para desenvolvimento).',
    };
  }
  return { ok: true, endpoint: parsed.toString() };
}

function safeOptionalHttpsUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

function readNonEmptyString(record: Record<string, unknown>, field: string): string | undefined {
  const val = record[field];
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Informa se há endpoint REST configurado via parâmetro ou variável VITE_NFSE_API_URL. */
export function isNfseApiConfigured(config?: NfseApiConfig): boolean {
  return resolveNfseApiUrl(config).length > 0;
}

/** Monta payload JSON desacoplado da DPS para envio a backend fiscal REST. */
export function buildNfseDpsApiPayload(dps: NfseDpsDraft): NfseApiDpsPayload {
  return {
    versao: '1.0',
    referenciaErp: dps.orderCode,
    orderId: dps.orderId,
    competencia: dps.competencia,
    prestador: {
      razaoSocial: dps.prestadorRazao,
      cnpj: dps.prestadorCnpj,
      municipio: dps.prestadorMunicipio,
    },
    tomador: {
      nome: dps.tomadorNome,
      documento: dps.tomadorDoc,
      municipio: dps.tomadorCidade,
    },
    servico: {
      codigoTributacaoNacional: dps.codigoTributacaoNacional,
      valorServicosCents: dps.valorServicosCents,
      discriminacao: dps.discriminacao,
    },
  };
}

function parseApiResponseBody(
  status: number,
  ok: boolean,
  body: unknown,
): NfseApiEmitResult {
  const rec =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};

  if (!ok) {
    const serverErr =
      readNonEmptyString(rec, 'error') ?? readNonEmptyString(rec, 'message');
    return {
      ok: false,
      configured: true,
      status,
      error: serverErr ?? `Falha HTTP ${status} ao comunicar com a API fiscal.`,
    };
  }

  if (rec['ok'] === false) {
    const serverErr =
      readNonEmptyString(rec, 'error') ?? readNonEmptyString(rec, 'message');
    return {
      ok: false,
      configured: true,
      status,
      error: serverErr ?? 'A API fiscal recusou a emissão da NFS-e.',
    };
  }

  const numero = readNonEmptyString(rec, 'numero');
  const chave = readNonEmptyString(rec, 'chave');
  const protocolo = readNonEmptyString(rec, 'protocolo');
  const pdfUrl = safeOptionalHttpsUrl(rec['pdfUrl']);
  const xmlUrl = safeOptionalHttpsUrl(rec['xmlUrl']);
  const message = readNonEmptyString(rec, 'message');

  if (!numero && !chave) {
    return {
      ok: false,
      configured: true,
      status,
      error: 'Resposta da API fiscal não retornou número nem chave da NFS-e.',
    };
  }

  return {
    ok: true,
    configured: true,
    status,
    ...(numero ? { numero } : {}),
    ...(chave ? { chave } : {}),
    ...(protocolo ? { protocolo } : {}),
    ...(pdfUrl ? { pdfUrl } : {}),
    ...(xmlUrl ? { xmlUrl } : {}),
    ...(message ? { message } : {}),
  };
}

/**
 * Adaptador REST desacoplado para emissão de NFS-e via backend fiscal próprio.
 * Nunca armazena certificados, senhas Gov.br ou tokens no frontend e nunca
 * simula autorização governamental quando VITE_NFSE_API_URL está ausente.
 */
export async function emitNfseViaApiAdapter(
  dps: NfseDpsDraft,
  config?: NfseApiConfig,
): Promise<NfseApiEmitResult> {
  const rawUrl = resolveNfseApiUrl(config);
  if (!rawUrl) {
    return {
      ok: false,
      configured: false,
      error: NFSE_API_UNCONFIGURED_MESSAGE,
    };
  }

  const validation = validateNfseEndpoint(rawUrl);
  if (!validation.ok) {
    return {
      ok: false,
      configured: true,
      error: validation.error,
    };
  }

  const fetchFn = config?.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return {
      ok: false,
      configured: true,
      error: 'Cliente HTTP indisponível neste ambiente.',
    };
  }

  const controller = new AbortController();
  const timeoutMs = config?.timeoutMs ?? DEFAULT_NFSE_API_TIMEOUT_MS;
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchFn(validation.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      credentials: 'omit',
      body: JSON.stringify(buildNfseDpsApiPayload(dps)),
      signal: controller.signal,
    });

    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }

    return parseApiResponseBody(response.status, response.ok, body);
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      configured: true,
      error: isAbort
        ? 'Tempo esgotado ao aguardar resposta da API fiscal.'
        : 'Erro de rede ao conectar à API fiscal. Verifique o endereço ou emita pelo Portal Nacional nfse.gov.br.',
    };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

/** Monta resumo textual da ordem de compra para conferência, rascunho ou anexo de NF. */
export function buildPurchaseNfSummary(po: PurchaseOrder, supplierName: string): string {
  const safeSupplier = supplierName.trim() || 'Fornecedor não identificado';
  const statusLabel =
    po.status === 'recebido' ? 'Recebido' : po.status === 'cancelado' ? 'Cancelado' : 'Em aberto';
  const prevTotalCents = po.itens.reduce(
    (acc, item) => acc + Math.round(item.qtd * item.custoUnitCents),
    0,
  );
  const totalCents = po.totalRecebidoCents ?? prevTotalCents;
  const itemLines =
    po.itens.length > 0
      ? po.itens.map((item) => {
          const subtotal = Math.round(item.qtd * item.custoUnitCents);
          return `- ${item.qtd} ${item.unidade} x ${item.descricao} (${formatBrl(item.custoUnitCents)}/un = ${formatBrl(subtotal)})`;
        })
      : ['- Sem itens registrados'];

  return [
    `=== RESUMO DA ORDEM DE COMPRA (RASCUNHO / SEM VALOR FISCAL) ===`,
    `Referência ERP: ${po.codigo}`,
    `Fornecedor: ${safeSupplier}`,
    `Status: ${statusLabel}`,
    `Previsão: ${formatDateBr(po.previsao)}`,
    `NF vinculada: ${po.nf.trim() || 'Pendente'}`,
    `Itens:`,
    ...itemLines,
    `Valor Total: ${formatBrl(totalCents)}`,
    `Nota: Documento interno sem valor fiscal. Emissão oficial apenas pelo fornecedor ou Portal Nacional nfse.gov.br.`,
  ].join('\n');
}
