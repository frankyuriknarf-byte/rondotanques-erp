import type {
  AlertClass,
  CompanyConfig,
  DeliveryType,
  ManchesterColor,
  OrderPhase,
  PaymentConditionKey,
  Priority,
  SeriesKey,
  UserRole,
} from './types.js';

export const MIN_MATERIAL_STOCK_METERS = 5;
export const DEFAULT_DESCONTO_MAX_PCT = 10;
export const DEFAULT_MARGEM_MIN_PCT = 25;
export const DEFAULT_PERDA_MATERIAL_PCT = 8;
export const DEFAULT_GARANTIA_MESES = 3;
export const MAX_WARRANTY_MONTHS = 3;
export const MAX_WARRANTY_DAYS = 90;
export const DEFAULT_IDLE_LOCK_MINUTES = 15;
export const MEI_ANUAL_LIMITE_CENTS = 8_100_000;

export const AVISTA_FORMAS: ReadonlySet<string> = new Set([
  'PIX',
  'Dinheiro',
  'Transferência',
  'Cartão de débito',
]);

export const PHASE_LABELS: Record<OrderPhase, string> = {
  orcamento: 'Orçamento',
  producao: 'Execução',
  qualidade: 'Qualidade',
  expedicao: 'Entrega',
  concluido: 'Concluído',
  cancelado: 'Cancelado',
  perdido: 'Recusado',
};

export function formatOrderPhase(fase: string | undefined | null): string {
  if (!fase) return '—';
  return (PHASE_LABELS as Record<string, string>)[fase] ?? fase;
}

export const MANCHESTER_META: Record<
  ManchesterColor,
  { label: string; shortLabel: string; badgeClass: string; borderClass: string }
> = {
  azul: {
    label: 'Orçamento / Análise',
    shortLabel: 'Azul · Análise',
    badgeClass: 'bg-[var(--blue-soft)] text-[var(--blue-ink)]',
    borderClass: 'border-[var(--blue)]/45 bg-[var(--blue-soft)]/25',
  },
  amarelo: {
    label: 'Em Execução / Atenção',
    shortLabel: 'Amarelo · Fluxo',
    badgeClass: 'bg-[var(--amber-soft)] text-[var(--amber-ink)]',
    borderClass: 'border-[var(--amber)]/55 bg-[var(--amber-soft)]/25',
  },
  vermelho: {
    label: 'Crítico / Bloqueado / Cancelado',
    shortLabel: 'Vermelho · Urgente/Parado',
    badgeClass: 'bg-[var(--red-soft)] text-[var(--red-ink)]',
    borderClass: 'border-[var(--red)]/55 bg-[var(--red-soft)]/25',
  },
  verde: {
    label: 'Verificado & Concluído',
    shortLabel: 'Verde · Executado',
    badgeClass: 'bg-[var(--green-soft)] text-[var(--green-ink)]',
    borderClass: 'border-[var(--green)]/50 bg-[var(--green-soft)]/25',
  },
};

export const FASES: ReadonlyArray<{ id: OrderPhase; nome: string; desc: string }> = [
  { id: 'orcamento', nome: 'Orçamento', desc: 'Propostas em negociação' },
  { id: 'producao', nome: 'Execução', desc: 'Etapas de execução' },
  { id: 'qualidade', nome: 'Qualidade', desc: 'Conferência e inspeção' },
  { id: 'expedicao', nome: 'Entrega', desc: 'Entrega ou instalação' },
  { id: 'concluido', nome: 'Concluído', desc: 'Garantia ativa' },
];

export const FASE_IDX: Record<string, number> = Object.fromEntries(
  FASES.map((f, idx) => [f.id, idx]),
);

export const UN_ESTOQUE = ['m²', 'm', 'un', 'pç', 'kg', 'L', 'cx', 'rolo', 'h'] as const;

export const UN_VENDA: Record<string, string> = {
  m2: 'm² (largura × altura)',
  ml: 'metro linear',
  un: 'unidade',
  h: 'hora',
  kg: 'quilo',
  diaria: 'diária',
  km: 'km',
};

export const UN_CURTA: Record<string, string> = {
  m2: 'm²',
  ml: 'm',
  un: 'un',
  h: 'h',
  kg: 'kg',
  diaria: 'diária',
  km: 'km',
};

export const CATEGORIAS = [
  'Serviços gerais',
  'Faixa refletiva veicular',
  'Placa / Painel de segurança',
  'Carga perigosa (ONU / Risco)',
  'Adesivos e comunicação visual',
  'Sinalização viária',
  'Mão de obra / Instalação',
  'Deslocamento',
] as const;

export const CLASSES_MAT = [
  'Adesivos',
  'Película refletiva',
  'Faixa refletiva',
  'Vinil / Adesivo',
  'Laminado',
  'Substrato / Chapa',
  'Tinta / Química',
  'Fixação / Ferragens',
  'Uso diário / Consumível',
  'Equipamento / Ferramenta',
  'Consumível geral',
] as const;

export const ADHESIVE_MATERIAL_CLASSES: ReadonlySet<string> = new Set([
  'Adesivos',
  'Película refletiva',
  'Faixa refletiva',
  'Vinil / Adesivo',
  'Laminado',
]);

export const TIPOS_VEICULO = [
  'Cavalo mecânico',
  'Semirreboque',
  'Reboque',
  'Caminhão (toco/truck)',
  'Bitrem / Rodotrem (CVC)',
  'Ônibus',
  'Utilitário / Van',
  'Máquina / Implemento',
  'Outro bem do cliente',
] as const;

export const CONDICOES: Record<
  PaymentConditionKey,
  { nome: string; parc: ReadonlyArray<readonly [number, number]> }
> = {
  avista: { nome: 'À vista na aprovação', parc: [[100, 0]] },
  '50_50': { nome: '50% entrada + 50% na entrega', parc: [[50, 0], [50, 10]] },
  '28': { nome: 'Boleto 28 dias', parc: [[100, 28]] },
  '30_60': { nome: '30/60 dias', parc: [[50, 30], [50, 60]] },
  '30_60_90': { nome: '30/60/90 dias', parc: [[34, 30], [33, 60], [33, 90]] },
  '14_28_42': { nome: '14/28/42 dias', parc: [[34, 14], [33, 28], [33, 42]] },
};

export const ENTREGA_TIPOS: Record<DeliveryType, string> = {
  retirada: 'Retirada pelo cliente',
  entrega: 'Entrega no cliente',
  instalacao: 'Execução/instalação no local',
};

export const PRIORIDADES: readonly Priority[] = ['baixa', 'normal', 'alta', 'urgente'];

export const FORMAS = [
  'PIX',
  'Boleto',
  'Transferência',
  'Cartão de crédito',
  'Cartão de débito',
  'Dinheiro',
  'Cheque',
] as const;

export const CAT_DESPESA: Record<string, readonly string[]> = {
  'Despesas fixas': ['Aluguel', 'Energia', 'Água', 'Internet / Telefone', 'Contabilidade'],
  Pessoal: ['Salários', 'Encargos', 'Benefícios', 'Pró-labore'],
  'Matéria-prima / Insumos': ['Insumos de produção', 'Fretes de compra'],
  'Ferramentas e equipamentos': ['Aquisição', 'Manutenção', 'Calibração'],
  'Veículos e deslocamento': ['Combustível', 'Pedágio', 'Manutenção de frota'],
  'Impostos e taxas': ['DAS MEI', 'Taxas bancárias', 'Outros tributos'],
  Administrativo: ['Material de escritório', 'Software', 'Marketing'],
  Outros: ['Diversos'],
};

export const CHECK_QUAL = [
  'Medidas e quantidades conferidas com o pedido',
  'Acabamento sem bolhas, rugas, falhas ou descolamento',
  'Cores, textos e legibilidade conforme aprovado',
  'Identificação / etiquetas do pedido aplicadas',
] as const;

export const CHECKLIST = [
  'Local / superfície preparado e limpo',
  'Condições adequadas de execução (clima, temperatura, acesso)',
  'Alinhamento e medidas conferidos no local',
  'Execução sem falhas (bolhas, rebarbas, sobras)',
  'Acabamento e vedação concluídos',
  'Fotos registradas (antes / depois)',
  'Cliente orientado sobre uso, limpeza e garantia',
] as const;

export interface LegalRule {
  readonly id: string;
  readonly norma: string;
  readonly tema: string;
  readonly resumo: string;
  readonly impacto: string;
  readonly fonte: string;
  readonly param?: 'coberturaLateral' | 'limiteVeiculoLongo';
  readonly min?: number;
  readonly max?: number;
  readonly pendente?: string;
}

export const LEGAL: readonly LegalRule[] = [
  {
    id: 'contran948',
    norma: 'Resolução CONTRAN nº 948/2022',
    tema: 'Dispositivo retrorrefletivo de segurança (faixas refletivas)',
    resumo:
      'Faixas vermelho/branco na borda inferior: mínimo de 33,33% das laterais e 80% da traseira. Vale para caminhões com PBT acima de 4.536 kg, reboques, semirreboques e ônibus.',
    impacto: 'Cálculo do kit veicular (cobertura lateral mínima).',
    fonte: 'https://www.gov.br/transportes/pt-br/assuntos/transito/conteudo-contran/resolucoes',
    param: 'coberturaLateral',
    min: 0.3333,
  },
  {
    id: 'contran993',
    norma: 'Resolução CONTRAN nº 993/2023',
    tema: 'Equipamentos obrigatórios',
    resumo:
      'Inclui a faixa, dispositivo ou película retrorrefletiva na lista de equipamentos obrigatórios dos veículos.',
    impacto: 'Lista de verificação de entrega de veículos.',
    fonte: 'https://www.gov.br/transportes/pt-br/assuntos/transito/conteudo-contran/resolucoes',
  },
  {
    id: 'contran882',
    norma: 'Resolução CONTRAN nº 882/2021 (alterada pelas 994/2023 e 1005/2024)',
    tema: 'Dimensões e combinações de veículos de carga (CVC)',
    resumo:
      'Articulados com mais de duas unidades: até 19,80 m; caminhão-trator + semirreboque: 19,30 m. Acima disso depende de AET.',
    impacto: 'Sugestão de placa “Veículo Longo” no kit veicular.',
    fonte: 'https://www.gov.br/transportes/pt-br/assuntos/transito/conteudo-contran/resolucoes',
    param: 'limiteVeiculoLongo',
    max: 19.8,
  },
  {
    id: 'contran960',
    norma: 'Resolução CONTRAN nº 960/2022 · CTB art. 230, XV',
    tema: 'Adesivos e letreiros em áreas envidraçadas',
    resumo:
      'Proibidos adesivos e painéis luminosos no para-brisa e vidros dianteiros; permitidos no vidro traseiro com retrovisores em ambos os lados.',
    impacto: 'Orientação em orçamentos de adesivagem de cabines.',
    fonte: 'https://www.gov.br/transportes/pt-br/assuntos/transito/conteudo-contran/resolucoes',
  },
  {
    id: 'ctb98',
    norma: 'CTB art. 98',
    tema: 'Alteração de características do veículo',
    resumo:
      'Mudança de características originais exige autorização do órgão de trânsito; adesivos que imitem veículos oficiais são proibidos.',
    impacto: 'Validação de artes de adesivagem.',
    fonte: 'https://www.planalto.gov.br/ccivil_03/leis/l9503compilado.htm',
  },
  {
    id: 'antt5998',
    norma: 'Resolução ANTT nº 5.998/2022 (alterada pela 6.056/2024)',
    tema: 'Transporte rodoviário de produtos perigosos',
    resumo:
      'Rótulos de risco e painéis de segurança (número ONU e número de risco) conforme ABNT NBR 7500.',
    impacto: 'Painéis ONU e rótulos de risco do kit veicular.',
    fonte: 'https://anttlegis.antt.gov.br',
    pendente: 'Revisão do regulamento em consulta pública (2026)',
  },
];

export const ALERT_CLASSES: Record<AlertClass, { nome: string; color: string }> = {
  prazo: { nome: 'Prazos de entrega', color: '#F59E0B' },
  vencimento: { nome: 'Vencimentos', color: '#EAB308' },
  anomalia: { nome: 'Fora do padrão', color: '#EF4444' },
  pendencia: { nome: 'Pendências e pausas', color: '#8B5CF6' },
  estoque: { nome: 'Almoxarifado', color: '#374151' },
  legislacao: { nome: 'Legislação', color: '#2563EB' },
  fiscal: { nome: 'Notas fiscais', color: '#0D9488' },
  aprovacao: { nome: 'Autorização', color: '#DC2626' },
  sistema: { nome: 'Sistema', color: '#64748B' },
};

export const PERFIS: Record<UserRole, { nome: string; desc: string; mods: readonly string[] | '*' }> = {
  admin: { nome: 'Administrador', desc: 'Acesso total, inclusive usuários, segurança e dados', mods: '*' },
  gestor: { nome: 'Gestor', desc: 'Todos os módulos operacionais e financeiros', mods: '*' },
  operador: {
    nome: 'Operador',
    desc: 'Visão geral, fluxo, clientes e almoxarifado',
    mods: ['overview', 'kanban', 'clientes', 'almox', 'alertas'],
  },
};

export const EMPRESA_FIXA: Omit<
  CompanyConfig,
  | 'fone'
  | 'email'
  | 'sistema'
  | 'etapas'
  | 'coberturaLateral'
  | 'limiteVeiculoLongo'
  | 'perda'
  | 'validadeOrc'
  | 'limiteDesconto'
  | 'margemMinima'
  | 'bloqueioMin'
  | 'toleranciaNF'
  | 'diasSemRetorno'
  | 'diasParado'
  | 'diasFerramenta'
  | 'diasRevisaoLegal'
  | 'garantiaPadrao'
  | 'diasOrcParado'
  | 'ultimoBackup'
> = {
  empresa: 'Rondotanques Adesivos',
  razao: '54.539.323 FRANCIELE JACQUELINE MACHADO FERNANDES FEITOSA',
  cnpj: '54.539.323/0001-87',
  logradouro: 'Rua Seiscentos e Vinte e Quatro',
  numero: '8131',
  complemento: 'IBGE 11.00304',
  bairro: 'São Paulo',
  cidade: 'Vilhena/RO',
  cep: '76987-320',
  endereco: 'Rua Seiscentos e Vinte e Quatro, 8131 · Bairro São Paulo',
  abertura: '—',
  porte: 'Microempreendedor Individual (MEI)',
  natureza: 'Empresário (Individual)',
  regime: 'Optante - Microempreendedor Individual (MEI)',
  cnae: 'Sinalização, adesivos refletivos e comunicação visual',
  situacao: 'Ativa',
  banco: 'Sicoob Credisul',
  agencia: '3325',
  conta: '230.626-3',
  pixChave: '54.539.323/0001-87',
  pixTitular: '54.539.323 FRANCIELE JACQUELINE MACHADO FERNANDES FEITOSA',
};

export const EMPRESA_PAGAMENTO = {
  banco: EMPRESA_FIXA.banco ?? 'Sicoob Credisul',
  agencia: EMPRESA_FIXA.agencia ?? '3325',
  conta: EMPRESA_FIXA.conta ?? '230.626-3',
  pixChave: EMPRESA_FIXA.pixChave ?? '54.539.323/0001-87',
  pixTitular: EMPRESA_FIXA.pixTitular ?? '54.539.323 FRANCIELE JACQUELINE MACHADO FERNANDES FEITOSA',
} as const;

const pad = (n: number, len: number): string => String(n).padStart(len, '0');
const aamm = (ts: number): string => {
  const d = new Date(ts);
  return String(d.getFullYear()).slice(2) + pad(d.getMonth() + 1, 2);
};

export const SERIES: Record<
  SeriesKey,
  { nome: string; field: string; fmt: (n: number, ts: number) => string }
> = {
  cli: { nome: 'Cliente', field: 'codigo', fmt: (n) => `CLI-${pad(n, 4)}` },
  forn: { nome: 'Fornecedor', field: 'codigo', fmt: (n) => `FOR-${pad(n, 4)}` },
  colab: { nome: 'Colaborador', field: 'codigo', fmt: (n) => `COL-${pad(n, 3)}` },
  vei: { nome: 'Veículo / bem', field: 'codigo', fmt: (n) => `VEI-${pad(n, 4)}` },
  mat: { nome: 'Insumo', field: 'codigo', fmt: (n) => `MAT-${pad(n, 4)}` },
  prd: { nome: 'Produto / serviço', field: 'codigo', fmt: (n) => `PRD-${pad(n, 4)}` },
  lote: { nome: 'Lote', field: 'lote', fmt: (n, ts) => `L${aamm(ts)}-${pad(n, 4)}` },
  orc: { nome: 'Orçamento', field: 'codigo', fmt: (n) => `ORC-${pad(n, 5)}` },
  ov: { nome: 'Ordem de venda', field: 'ov', fmt: (n) => `OV-${pad(n, 5)}` },
  rf: { nome: 'Rastreio', field: 'rastreio', fmt: (n, ts) => `RF-${aamm(ts)}-${pad(n, 4)}` },
  fin: { nome: 'Lançamento', field: 'codigo', fmt: (n) => `FIN-${pad(n, 5)}` },
  rec: { nome: 'Recibo', field: 'recibo', fmt: (n) => `REC-${pad(n, 5)}` },
  oc: { nome: 'Ordem de compra', field: 'codigo', fmt: (n) => `OC-${pad(n, 5)}` },
  pat: { nome: 'Patrimônio', field: 'codigo', fmt: (n) => `PAT-${pad(n, 4)}` },
};
