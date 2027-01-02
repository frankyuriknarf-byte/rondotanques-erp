export type UnitType = 'm2' | 'ml' | 'un' | 'h' | 'kg' | 'diaria' | 'km';

export type OrderPhase =
  | 'orcamento'
  | 'producao'
  | 'qualidade'
  | 'expedicao'
  | 'concluido'
  | 'cancelado'
  | 'perdido';

export type Priority = 'baixa' | 'normal' | 'alta' | 'urgente';
export type DeliveryType = 'retirada' | 'entrega' | 'instalacao';
export type PaymentConditionKey = 'avista' | '50_50' | '28' | '30_60' | '30_60_90' | '14_28_42';
export type PaymentModality = 'avista' | 'parcelado';
export type ManchesterColor = 'azul' | 'amarelo' | 'vermelho' | 'verde';
export type ProductConsumptionMode = 'fixo_servico' | 'proporcional_base';
export type UserRole = 'admin' | 'gestor' | 'operador';

export type SeriesKey =
  | 'cli'
  | 'forn'
  | 'colab'
  | 'vei'
  | 'mat'
  | 'prd'
  | 'lote'
  | 'orc'
  | 'ov'
  | 'rf'
  | 'fin'
  | 'rec'
  | 'oc'
  | 'pat';

export type AutoBackupUnit = 'hours' | 'days' | 'months';

export interface AutoBackupConfig {
  enabled: boolean;
  every: number;
  unit: AutoBackupUnit;
  lastRunAt: number | null;
  lastCloudBackupAt?: number | null;
  lastBackupStatus?: 'cloud' | 'offline_local' | 'error';
}

export interface InvoiceAttachmentMeta {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: number;
  uploadedBy: string;
  sourceKind: 'xml' | 'pdf' | 'image';
  nfNumero?: string;
  chaveAcesso?: string;
  emitCnpj?: string;
  emitNome?: string;
  dataEmissao?: string;
  valorTotalCents?: number;
  ocrText?: string;
}

export type VehicleSetType = 'simples' | 'articulado_2' | 'reboque_3';

export type AttachmentCategory = 'foto_execucao' | 'antes' | 'depois' | 'nota_fiscal' | 'os_assinada' | 'documento';
export type MaterialCategoryType = 'consumivel' | 'insumo' | 'ferramenta';
export type ServicePricingType = 'catalogo' | 'ad_hoc';

export interface ServiceCostMaterialLine {
  materialId: string;
  nome: string;
  unidadeMedida: string;
  quantidadeUtilizada: number;
  custoUnitarioCents: number;
  custoSubtotalCents: number;
}

export interface CompanyConfig {
  readonly empresa: string;
  readonly razao: string;
  readonly cnpj: string;
  readonly logradouro: string;
  readonly numero: string;
  readonly complemento: string;
  readonly bairro: string;
  readonly cidade: string;
  readonly cep: string;
  readonly endereco: string;
  readonly abertura: string;
  readonly porte: string;
  readonly natureza: string;
  readonly regime: string;
  readonly cnae: string;
  readonly situacao: string;
  fone: string;
  email: string;
  sistema: string;
  etapas: [string, string, string];
  coberturaLateral: number;
  limiteVeiculoLongo: number;
  perda: number;
  validadeOrc: number;
  limiteDesconto: number;
  margemMinima: number;
  bloqueioMin: number;
  toleranciaNF: number;
  diasSemRetorno: number;
  diasParado: number;
  diasFerramenta: number;
  diasRevisaoLegal: number;
  garantiaPadrao: number;
  diasOrcParado: number;
  inatividadeClienteDias?: number;
  inatividadeJanelaDias?: number;
  inatividadeCicloDias?: number;
  ultimoBackup: number | null;
  banco?: string;
  agencia?: string;
  conta?: string;
  pixChave?: string;
  pixTitular?: string;
  cpfApiUrl?: string;
  cpfApiToken?: string;
  updatedAt?: number;
  autoBackup?: AutoBackupConfig;
}

export interface Client {
  id: string;
  codigo: string;
  tipo: 'PJ' | 'PF';
  nome: string;
  doc: string;
  fone: string;
  email: string;
  cidade: string;
  endereco: string;
  numero?: string;
  bairro?: string;
  cep?: string;
  lat?: number;
  lng?: number;
  verifiedCoords?: boolean;
  inativo?: boolean;
  inativadoEm?: number | null;
  inativadoPor?: string;
  motivoInativacao?: string;
  updatedAt?: number;
  criado: number;
}

export interface Vehicle {
  id: string;
  codigo: string;
  clienteId: string;
  placa: string;
  tipoConjunto?: VehicleSetType;
  placasAdicionais?: string[];
  tipo: string;
  comprimento: number;
  modelo: string;
  ano: number;
  inativo?: boolean;
  inativadoEm?: number | null;
  inativadoPor?: string;
  motivoInativacao?: string;
  updatedAt?: number;
  criado: number;
}

export interface Supplier {
  id: string;
  codigo: string;
  nome: string;
  doc: string;
  fone: string;
  email: string;
  cidade: string;
  categoria: string;
  inativo?: boolean;
  inativadoEm?: number | null;
  inativadoPor?: string;
  motivoInativacao?: string;
  updatedAt?: number;
}

export interface TeamMember {
  id: string;
  codigo: string;
  nome: string;
  funcao: string;
  inativo?: boolean;
}

export interface Material {
  id: string;
  codigo: string;
  sku: string;
  nome: string;
  classe: string;
  categoriaTipo?: MaterialCategoryType;
  unidade: string;
  custoCents: number;
  cor?: string;
  corHex?: string;
  tamanhoBobina?: number;
  valorBobinaCents?: number;
  largura: number;
  minRetro: number;
  garantiaAnos: number;
  garantiaMeses?: number;
  garantiaMesesPadrao?: number;
  margemMinPct?: number;
  perdaPct?: number;
  descontoMaxPct?: number;
  estoqueMin: number;
  fornecedorId: string;
  criadoEm?: number;
  inativo: boolean;
  inativadoEm?: number | null;
  inativadoPor?: string;
  motivoInativacao?: string;
  updatedAt?: number;
}

export interface StockLot {
  id: string;
  lote: string;
  loteFab: string;
  materialId: string;
  qtdIni: number;
  qtd: number;
  largura: number;
  custoCents: number;
  valorPagoCents?: number;
  validade: string;
  fornecedorId: string;
  nf: string;
  chaveNfe?: string;
  anexoNf?: InvoiceAttachmentMeta;
  compraId?: string;
  recebido: number;
  status: 'ativo' | 'esgotado';
  inativo?: boolean;
  inativadoEm?: number | null;
  inativadoPor?: string;
  motivoInativacao?: string;
}

export interface StockMovement {
  id: string;
  ts: number;
  tipo: 'entrada' | 'consumo' | 'ajuste' | 'reconciliacao_deficit';
  origem?: 'catalogo' | 'avulso_personalizado' | 'manual' | 'reconciliacao' | 'entrada';
  loteId: string;
  lote: string;
  materialId: string;
  qtd: number;
  valorCents?: number;
  saldoAntes?: number;
  saldoDepois?: number;
  ref: string;
  obs: string;
  user: string;
}

export interface MaterialDeficitReconciliation {
  lotId: string;
  lotCode: string;
  qtd: number;
  unitCostCents: number;
  ts: number;
}

export interface MaterialDeficit {
  id: string;
  ts: number;
  user: string;
  orderId: string;
  orderCode: string;
  materialId: string;
  qtdOriginal: number;
  qtdAberta: number;
  qtdReconciliada: number;
  custoEstimadoUnitCents: number;
  status: 'aberto' | 'reconciliado' | 'cancelado';
  reconciliacoes: MaterialDeficitReconciliation[];
  reconciliadoEm?: number;
  canceladoEm?: number;
  motivoCancel?: string;
}

export interface OrderAuthorizer {
  tipo: 'cliente' | 'empresa';
  nome: string;
  cargo: string;
  documento: string;
  contato: string;
  autorizadoEm: number;
  registradoPor: string;
  legado?: boolean;
}

export interface ServiceMaterialSpec {
  id: string;
  materialId: string;
  qtdPorUnidade: number;
  obs?: string;
}

export type KitRole = 'lateral' | 'traseira' | 'parachoque' | 'veiculoLongo' | 'painelONU' | 'rotulo';

export interface Product {
  id: string;
  codigo: string;
  sku: string;
  nome: string;
  categoria: string;
  unidade: UnitType;
  materialId: string;
  consumo: number;
  composicao?: ServiceMaterialSpec[];
  consumoModo?: ProductConsumptionMode;
  precoCents: number;
  custoMOCents: number;
  perda: number;
  larguraPadrao: number;
  alturaPadrao: number;
  kitRole?: KitRole;
  inativo: boolean;
  inativadoEm?: number | null;
  inativadoPor?: string;
  motivoInativacao?: string;
  updatedAt?: number;
}

export interface OrderItem {
  id: string;
  sub?: string;
  produtoId: string;
  desc: string;
  unid: UnitType;
  larg: number;
  alt: number;
  comp: number;
  qtd: number;
  precoUnitCents: number;
  base: number;
  totalCents: number;
  consumo: number;
  area: number;
  custoCents: number;
  veiculoId?: string;
  veiculoPlaca?: string;
  conjuntoParte?: string;
  tipoServico?: ServicePricingType;
  materiaisComposicao?: ServiceCostMaterialLine[];
  custoMaoDeObraCents?: number;
  custom?: boolean;
  composicaoAvulsa?: ServiceMaterialSpec[];
}

export interface OrderAttachment {
  id: string;
  nome: string;
  ext: string;
  tipo: string;
  tamanho: number;
  categoria: string;
  ts: number;
  user: string;
  dataUrl?: string;
}

export interface OrderHistoryEntry {
  ts: number;
  fase: OrderPhase;
  acao: string;
  user: string;
  tipo: '' | 'ok' | 'bad';
}

export interface OrderConsumption {
  id: string;
  ts: number;
  loteId: string;
  lote: string;
  materialId: string;
  materialNome?: string;
  cor?: string;
  origem?: 'catalogo' | 'avulso_personalizado' | 'deficit_provisorio' | 'suplemento' | 'manual';
  qtd: number;
  unidade: string;
  custoCents: number;
  valorBobinaCents?: number;
  saldoRestante?: number;
  obs: string;
}

export interface QualityInspection {
  id: string;
  ts: number;
  leitura: number | null;
  min: number;
  ok: boolean;
  checklist: boolean[];
  obs: string;
  user: string;
}

export interface OrderDelivery {
  tipo: DeliveryType;
  data?: string;
  hora?: string;
  responsavel?: string;
  endereco?: string;
  status: 'agendado' | 'concluido' | 'cancelado';
  concluidoEm?: number;
  recebedor?: string;
  recebedorDoc?: string;
  checklist?: boolean[];
  obs?: string;
}

export interface FiscalNote {
  modelo: string;
  numero: string;
  serie?: string;
  emissao: string;
  valorCents: number;
  chave?: string;
  emitCnpj?: string;
  emitNome?: string;
  tomDoc?: string;
  tomNome?: string;
  protocolo?: string;
  xml?: string;
  fonte?: 'xml' | 'manual' | 'ocr';
  anexoNf?: InvoiceAttachmentMeta;
  status: 'conferida' | 'divergente' | 'dispensada';
  aceita?: boolean;
}

export interface Order {
  id: string;
  codigo: string;
  ov?: string;
  rastreio?: string;
  clienteId: string;
  veiculoIds: string[];
  itens: OrderItem[];
  desconto: number;
  freteCents: number;
  condicao: PaymentConditionKey;
  modalidade?: PaymentModality;
  parcelasTotal?: number;
  formaPagamento?: string;
  autorizador?: OrderAuthorizer;
  postExecutionLockedAt?: number | null;
  suplementosCount?: number;
  prazoDias: number;
  validade: string;
  prazo?: string | null;
  expectativaEntrega?: string | null;
  entregaTipo: DeliveryType;
  prioridade: Priority;
  obs: string;
  fase: OrderPhase;
  prodEtapa: number;
  enviado: boolean;
  enviadoEm?: number;
  criado: number;
  aprovadoEm?: number | null;
  prontoEm?: number;
  concluidoEm?: number;
  totalCents?: number | null;
  vendedor: string;
  pausado?: { ts: number; motivo: string; user: string } | null;
  parado?: { ts: number; motivo: string } | null;
  canceladoMotivo?: string;
  canceladoEm?: number;
  perdidoMotivo?: string;
  retrabalhos: number;
  garantiaAnos?: number;
  garantiaMeses?: number;
  garantiaAte?: string | null;
  historico: OrderHistoryEntry[];
  consumos: OrderConsumption[];
  estoqueDescontadoEm?: number | null;
  inspecoes: QualityInspection[];
  entrega?: OrderDelivery;
  nf?: FiscalNote;
  nfDispensa?: { motivo: string; user: string; ts: number };
  semNotaJustificativa?: string;
  semNotaAutorizadorDoc?: string;
  semNotaAutorizadoEm?: number;
  osAssinadaPor?: string;
  osAssinadaAnexoId?: string;
  arquivos?: OrderAttachment[];
}

export type FinancialCancelReason =
  | 'erro_lancamento'
  | 'duplicidade'
  | 'desistencia_cliente'
  | 'renegociacao'
  | 'substituicao_nf'
  | 'estorno_pagamento'
  | 'ajuste_administrativo'
  | 'outro';

export interface FinancialEntry {
  id: string;
  codigo: string;
  recibo?: string;
  tipo: 'receber' | 'pagar';
  descricao: string;
  categoria: string;
  sub?: string;
  valorCents: number;
  vencimento: string;
  pago: boolean;
  pagoEm?: string | null;
  forma?: string;
  modalidade?: PaymentModality;
  parcelaIndice?: number;
  parcelasTotal?: number;
  origem?: 'principal' | 'suplemento_execucao';
  verificadoEm?: number;
  verificacaoRef?: string;
  comprovanteAnexoId?: string;
  comprovanteNome?: string;
  gatewayChargeId?: string;
  gatewayStatus?: 'pendente' | 'pago' | 'expirado';
  cancelado?: boolean;
  canceladoEm?: number;
  motivoCancel?: string;
  motivoCancelTipo?: FinancialCancelReason;
  estornoRef?: string;
  cancelAdminOverride?: boolean;
  cancelAdminOverrideJustificativa?: string;
  ref?: string;
  refCodigo?: string;
  clienteId?: string;
  fornecedorId?: string;
  documento?: string;
  criado: number;
}

export interface PurchaseItem {
  tipo: 'insumo' | 'ferramenta' | 'equipamento';
  materialId?: string;
  descricao: string;
  qtd: number;
  unidade: string;
  custoUnitCents: number;
  largura?: number;
  marca?: string;
  recebido?: number;
  conforme?: boolean;
  obsRec?: string;
}

export interface PurchaseOrder {
  id: string;
  codigo: string;
  fornecedorId: string;
  status: 'aberto' | 'recebido' | 'cancelado';
  criado: number;
  previsao: string;
  prazoPgto: number;
  nf: string;
  anexoNf?: InvoiceAttachmentMeta;
  osAssinadaAnexo?: InvoiceAttachmentMeta;
  osAssinadaPor?: string;
  osAssinadaAnexoId?: string;
  semNotaJustificativa?: string;
  semNotaAutorizadorDoc?: string;
  semNotaAutorizadoEm?: number;
  recebidoEm?: number;
  totalRecebidoCents?: number;
  divergencias?: string[];
  itens: PurchaseItem[];
}

export interface Asset {
  id: string;
  codigo: string;
  nome: string;
  tipo: 'ferramenta' | 'equipamento';
  marca: string;
  modelo: string;
  serie: string;
  local: string;
  valorCents: number;
  aquisicao: string;
  fornecedorId: string;
  estado: 'disponivel' | 'em uso' | 'manutencao' | 'baixado';
  responsavel: string;
  retiradoEm?: number;
  proxManutencao: string;
  obs?: string;
}

export interface AssetMovement {
  id: string;
  ativoId: string;
  tipo: 'entrada' | 'retirada' | 'devolucao' | 'manutencao' | 'baixa';
  ts: number;
  user: string;
  pessoa?: string;
  obs?: string;
}

export interface AnomalyRecord {
  id: string;
  ts: number;
  user: string;
  tipo: string;
  titulo: string;
  detalhe: string;
  refId: string;
  ref: string;
  sev: 'critico' | 'atencao' | 'info';
  status: 'aberta' | 'resolvida';
  resolvidaEm?: number;
  nota?: string;
  por?: string;
}

export interface AuditEntry {
  id: string;
  n: number;
  ts: number;
  user: string;
  acao: string;
  entidade: string;
  ref: string;
  detalhe: string;
  prev: string;
  hash: string;
  extra?: Record<string, unknown> | null;
}

export interface LegalCheckState {
  verificadoEm?: number;
  por?: string;
  nota?: string;
  pendenteOk?: number;
  updatedAt?: number;
}

export type AlertSeverity = 'critico' | 'atencao' | 'info';
export type AlertClass =
  | 'prazo'
  | 'vencimento'
  | 'anomalia'
  | 'pendencia'
  | 'estoque'
  | 'legislacao'
  | 'fiscal'
  | 'aprovacao'
  | 'sistema';

export interface AlertItem {
  classe: AlertClass;
  key: string;
  sev: AlertSeverity;
  titulo: string;
  detalhe: string;
  ref: string;
  actionType: 'order' | 'finance' | 'lot' | 'asset' | 'purchase' | 'legal' | 'fiscal' | 'audit' | 'settings' | 'client';
  targetId?: string;
}

export interface AlertStateRecord {
  first: number;
  sev: AlertSeverity;
  titulo?: string;
  ack?: number | null;
  snooze?: number | null;
  nota?: string;
}

export interface RegistryEntry {
  s: SeriesKey;
  id: string;
  ts: number;
  u: string;
}

export interface ErpUser {
  id: string;
  codigo: string;
  login: string;
  nome: string;
  perfil: UserRole;
  ativo: boolean;
  criadoEm?: number;
  ultimoAcesso?: number | null;
  senhaAtualizadaEm?: number | null;
  recoveryKeyIssuedAt?: number | null;
}

export interface AuthUserRecord extends ErpUser {
  passHash: string;
  passSalt: string;
  criadoEm: number;
  recoveryKeyHash?: string;
  recoveryKeySalt?: string;
}

export interface AuthState {
  version: 1;
  users: AuthUserRecord[];
  currentUserId: string | null;
  failedAttempts: Record<string, { count: number; lockUntil: number }>;
}

export interface ErpDatabase {
  v: 6;
  seq: Partial<Record<SeriesKey, number>>;
  registro: Record<string, RegistryEntry>;
  config: CompanyConfig;
  alertas: {
    estado: Record<string, AlertStateRecord>;
    ativos: string[];
  };
  legal: Record<string, LegalCheckState>;
  clientes: Client[];
  fornecedores: Supplier[];
  equipe: TeamMember[];
  veiculos: Vehicle[];
  materiais: Material[];
  lotes: StockLot[];
  movEstoque: StockMovement[];
  deficits: MaterialDeficit[];
  produtos: Product[];
  pedidos: Order[];
  financeiro: FinancialEntry[];
  compras: PurchaseOrder[];
  ativos: Asset[];
  movAtivos: AssetMovement[];
  anomalias: AnomalyRecord[];
  audit: AuditEntry[];
}
