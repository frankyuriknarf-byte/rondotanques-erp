import { buildVehicleKit, calcItem, calcOrderTotals } from './calc.js';
import {
  CATEGORIAS,
  CHECKLIST,
  CHECK_QUAL,
  EMPRESA_FIXA,
  SERIES,
} from './constants.js';
import { addDaysIso, isoDate, todayIso, uid } from './dates.js';
import { formatBrl, round2 } from './money.js';
import type { ErpDatabase, Order, OrderAuthorizer, OrderItem, PaymentConditionKey, Priority, Vehicle } from './types.js';
import {
  appendAudit,
  approveOrder,
  concludeOrder,
  consumeOrderLot,
  inspectOrder,
  loseOrder,
  pauseOrder,
  scheduleOrderDelivery,
  setOrderProdStage,
  takeSeriesNumber,
} from './workflow.js';

export function createBlankDb(): ErpDatabase {
  return {
    v: 6,
    seq: {},
    registro: {},
    config: {
      ...EMPRESA_FIXA,
      fone: '(69) 98482-7767',
      email: 'franmachadofernandes@hotmail.com',
      sistema: 'Gestão Empresarial',
      etapas: ['Preparação', 'Execução', 'Acabamento'],
      coberturaLateral: 0.5,
      limiteVeiculoLongo: 19.8,
      perda: 8,
      validadeOrc: 15,
      limiteDesconto: 10,
      margemMinima: 25,
      bloqueioMin: 15,
      toleranciaNF: 0.01,
      diasSemRetorno: 3,
      diasParado: 5,
      diasFerramenta: 7,
      diasRevisaoLegal: 90,
      garantiaPadrao: 3,
      diasOrcParado: 7,
      ultimoBackup: null,
      autoBackup: { enabled: true, every: 24, unit: 'hours', lastRunAt: null },
    },
    alertas: { estado: {}, ativos: [] },
    legal: {},
    clientes: [],
    fornecedores: [],
    equipe: [],
    veiculos: [],
    materiais: [],
    lotes: [],
    movEstoque: [],
    deficits: [],
    produtos: [],
    pedidos: [],
    financeiro: [],
    compras: [],
    ativos: [],
    movAtivos: [],
    anomalias: [],
    audit: [],
  };
}

export interface SeedMaterialIds {
  t1: string;
  aipb: string;
  aipl: string;
  gd: string;
  fx: string;
  vin: string;
  lam: string;
  acm: string;
  reb: string;
  alc: string;
}

export function seedCatalog(db: ErpDatabase, user = 'Sistema'): { f1Id: string; f3Id: string; mats: SeedMaterialIds } {
  const mkForn = (nome: string, doc: string, fone: string, email: string, cidade: string, categoria: string) => {
    const f = { id: uid(), codigo: '', nome, doc, fone, email, cidade, categoria };
    takeSeriesNumber(db, 'forn', f, user);
    db.fornecedores.push(f);
    return f;
  };

  const f1 = mkForn('Refletec Distribuidora de Películas', '12.345.678/0001-95', '(31) 3333-1000', 'vendas@refletec.demo', 'Belo Horizonte/MG', 'Insumos');
  const f2 = mkForn('ACM Brasil Chapas Compostas', '98.765.432/0001-98', '(11) 4002-2200', 'comercial@acmbrasil.demo', 'São Paulo/SP', 'Insumos');
  const f3 = mkForn('Ferramentas Minas Ltda', '45.678.901/0001-75', '(31) 3222-4545', 'vendas@ferramentasminas.demo', 'Contagem/MG', 'Ferramentas e equipamentos');

  [
    ['Carlos Henrique', 'Produção / Corte'],
    ['Juliana Prado', 'Arte e orçamentos'],
    ['Marcos Vinícius', 'Técnico de campo'],
    ['Renata Alves', 'Qualidade / Almoxarifado'],
  ].forEach(([nome, funcao]) => {
    const colab = { id: uid(), codigo: '', nome: nome ?? '', funcao: funcao ?? '' };
    takeSeriesNumber(db, 'colab', colab, user);
    db.equipe.push(colab);
  });

  const mkMat = (
    sku: string,
    nome: string,
    classe: string,
    unidade: string,
    custoCents: number,
    opts: Partial<{
      cor: string;
      corHex: string;
      largura: number;
      minRetro: number;
      garantiaAnos: number;
      estoqueMin: number;
      fornecedorId: string;
    }> = {},
  ) => {
    const mat = {
      id: uid(),
      codigo: '',
      sku,
      nome,
      ...(opts.cor ? { cor: opts.cor } : {}),
      ...(opts.corHex ? { corHex: opts.corHex } : {}),
      classe,
      unidade,
      custoCents,
      largura: opts.largura ?? 0,
      minRetro: opts.minRetro ?? 0,
      garantiaAnos: opts.garantiaAnos ?? 0,
      estoqueMin: opts.estoqueMin ?? 0,
      fornecedorId: opts.fornecedorId ?? f1.id,
      inativo: false,
    };
    takeSeriesNumber(db, 'mat', mat, user);
    db.materiais.push(mat);
    return mat.id;
  };

  const mats = {
    t1: mkMat('PEL-T1-BR', 'Película Grau Técnico Branca', 'Película refletiva', 'm', 4_636, { cor: 'Branco Refletivo', corHex: '#F8FAFC', largura: 1.22, minRetro: 70, garantiaAnos: 7, estoqueMin: 12 }),
    aipb: mkMat('PEL-AIP-BR', 'Película Alta Intensidade Prismática Branca', 'Película refletiva', 'm', 11_224, { cor: 'Branco Refletivo AIP', corHex: '#F1F5F9', largura: 1.22, minRetro: 250, garantiaAnos: 10, estoqueMin: 12 }),
    aipl: mkMat('PEL-AIP-LJ', 'Película Alta Intensidade Prismática Laranja', 'Película refletiva', 'm', 11_712, { cor: 'Laranja Refletivo', corHex: '#F97316', largura: 1.22, minRetro: 100, garantiaAnos: 10, estoqueMin: 8 }),
    gd: mkMat('PEL-GD-AM', 'Película Grau Diamante Amarelo-limão', 'Película refletiva', 'm', 10_248, { cor: 'Amarelo-limão Refletivo', corHex: '#D9F99D', largura: 0.61, minRetro: 400, garantiaAnos: 10, estoqueMin: 5 }),
    fx: mkMat('FX-ZEB-50', 'Faixa Refletiva Zebrada Vermelho/Branco 50 mm', 'Faixa refletiva', 'm', 700, { cor: 'Vermelho/Branco Zebrado', corHex: '#EF4444', largura: 0.05, minRetro: 250, garantiaAnos: 7, estoqueMin: 50 }),
    vin: mkMat('VIN-PT-FO', 'Vinil Adesivo Preto Fosco', 'Vinil / Adesivo', 'm', 2_196, { cor: 'Preto Fosco', corHex: '#18181B', largura: 1.22, garantiaAnos: 5, estoqueMin: 8 }),
    lam: mkMat('LAM-UV', 'Laminado de Proteção UV', 'Laminado', 'm', 3_288, { cor: 'Transparente UV', corHex: '#E2E8F0', largura: 1.37, garantiaAnos: 5, estoqueMin: 8 }),
    acm: mkMat('ACM-3MM', 'Chapa ACM 3 mm Branca', 'Substrato / Chapa', 'm²', 8_500, { cor: 'Branco ACM', corHex: '#FFFFFF', estoqueMin: 5, fornecedorId: f2.id }),
    reb: mkMat('REB-4MM', 'Rebite de repuxo 4 mm', 'Fixação / Ferragens', 'cx', 3_200, { estoqueMin: 3 }),
    alc: mkMat('ALC-ISO', 'Álcool isopropílico 1 L', 'Tinta / Química', 'L', 2_800, { estoqueMin: 4 }),
  };

  const mkProd = (sku: string, nome: string, categoria: string, unidade: 'm2' | 'ml' | 'un' | 'h' | 'km', precoCents: number, opts: Partial<{ materialId: string; consumo: number; custoMOCents: number; perda: number; kitRole: 'lateral' | 'traseira' | 'parachoque' | 'veiculoLongo' | 'painelONU' | 'rotulo' }> = {}) => {
    const prod = {
      id: uid(),
      codigo: '',
      sku,
      nome,
      categoria,
      unidade,
      materialId: opts.materialId ?? '',
      consumo: opts.consumo ?? 0,
      precoCents,
      custoMOCents: opts.custoMOCents ?? 0,
      perda: opts.perda ?? 8,
      larguraPadrao: 0,
      alturaPadrao: 0,
      inativo: false,
      ...(opts.kitRole ? { kitRole: opts.kitRole } : {}),
    };
    takeSeriesNumber(db, 'prd', prod, user);
    db.produtos.push(prod);
  };

  mkProd('SRV-AVU', 'Serviço avulso (descreva)', CATEGORIAS[0], 'un', 0);
  mkProd('SRV-HORA', 'Hora técnica', CATEGORIAS[6], 'h', 12_000, { custoMOCents: 4_500 });
  mkProd('SRV-KM', 'Deslocamento (por km)', CATEGORIAS[7], 'km', 320, { custoMOCents: 160 });
  mkProd('FX-LAT', 'Faixa refletiva lateral zebrada 50 mm', CATEGORIAS[1], 'ml', 1_490, { materialId: mats.fx, consumo: 1, custoMOCents: 120, perda: 5, kitRole: 'lateral' });
  mkProd('FX-TRA', 'Faixa refletiva traseira zebrada 50 mm', CATEGORIAS[1], 'ml', 1_690, { materialId: mats.fx, consumo: 1, custoMOCents: 150, perda: 5, kitRole: 'traseira' });
  mkProd('PC-LIST', 'Para-choque listrado refletivo 100 mm', CATEGORIAS[1], 'ml', 3_990, { materialId: mats.aipb, consumo: 0.08, custoMOCents: 400, perda: 10, kitRole: 'parachoque' });
  mkProd('PL-VLONGO', 'Placa VEÍCULO LONGO 1,00 × 0,40 m', CATEGORIAS[2], 'un', 18_900, { materialId: mats.aipl, consumo: 0.33, custoMOCents: 1_800, perda: 12, kitRole: 'veiculoLongo' });
  mkProd('PN-ONU', 'Painel de segurança ONU 0,40 × 0,30 m', CATEGORIAS[3], 'un', 7_900, { materialId: mats.aipl, consumo: 0.1, custoMOCents: 800, perda: 12, kitRole: 'painelONU' });
  mkProd('RT-RISCO', 'Rótulo de risco 0,30 × 0,30 m', CATEGORIAS[3], 'un', 4_900, { materialId: mats.aipb, consumo: 0.08, custoMOCents: 500, perda: 12, kitRole: 'rotulo' });
  mkProd('AD-REF', 'Adesivo refletivo personalizado', CATEGORIAS[4], 'm2', 29_000, { materialId: mats.aipb, consumo: 0.82, custoMOCents: 3_500, perda: 12 });
  mkProd('AD-VIN', 'Adesivo vinil recortado', CATEGORIAS[4], 'm2', 9_500, { materialId: mats.vin, consumo: 0.82, custoMOCents: 2_000, perda: 15 });
  mkProd('PL-ACM', 'Placa de sinalização ACM refletiva', CATEGORIAS[5], 'm2', 52_000, { materialId: mats.aipb, consumo: 0.82, custoMOCents: 16_500, perda: 10 });
  mkProd('PL-ESC', 'Placa escolar fluorescente', CATEGORIAS[5], 'm2', 78_000, { materialId: mats.gd, consumo: 1.64, custoMOCents: 17_500, perda: 10 });

  return { f1Id: f1.id, f3Id: f3.id, mats };
}

export function seedDemoDb(db: ErpDatabase, user = 'Sistema'): void {
  const now = Date.now();
  const day = 86_400_000;
  const T = (daysAgo: number) => now - daysAgo * day;
  const today = todayIso();

  const { f1Id, f3Id, mats } = seedCatalog(db, user);

  const mkLot = (matId: string, loteFab: string, ini: number, rest: number, diasValidade: number) => {
    const m = db.materiais.find((x) => x.id === matId);
    const custoUnit = m?.custoCents ?? 0;
    const b = {
      id: uid(),
      lote: '',
      loteFab,
      materialId: matId,
      qtdIni: ini,
      qtd: rest,
      largura: m?.largura ?? 0,
      custoCents: custoUnit,
      valorPagoCents: Math.round(ini * custoUnit),
      validade: diasValidade ? addDaysIso(today, diasValidade) : '',
      fornecedorId: m?.fornecedorId ?? f1Id,
      nf: `NF ${4000 + db.lotes.length * 13}`,
      recebido: T(40),
      status: rest > 0 ? ('ativo' as const) : ('esgotado' as const),
    };
    takeSeriesNumber(db, 'lote', b, user, T(40));
    db.lotes.push(b);
    db.movEstoque.push({
      id: uid(),
      ts: T(40),
      tipo: 'entrada',
      origem: 'entrada',
      loteId: b.id,
      lote: b.lote,
      materialId: matId,
      qtd: ini,
      valorCents: Math.round(ini * custoUnit),
      ref: 'Saldo inicial',
      obs: 'Implantação',
      user: 'sistema',
    });
    return b;
  };

  const b1 = mkLot(mats.aipb, 'L2610-0118', 45.7, 31.23, 600);
  const b2 = mkLot(mats.aipl, 'L2610-0119', 45.7, 22.38, 600);
  mkLot(mats.t1, 'L2609-0087', 45.7, round2(9.9 / 1.22), 45);
  const b4 = mkLot(mats.fx, 'L2611-0201', 45.7, 40, 700);
  const b5 = mkLot(mats.fx, 'L2611-0202', 45.7, 45.7, 700);
  mkLot(mats.gd, 'L2608-0044', 22.8, 3.93, 320);
  const bVin = mkLot(mats.vin, 'L2611-0210', 50, 36.07, 900);
  mkLot(mats.lam, 'L2611-0211', 50, 40.88, 900);
  mkLot(mats.acm, 'L2611-0300', 24.4, 17, 0);
  mkLot(mats.reb, 'L2611-0400', 6, 2, 0);
  mkLot(mats.alc, 'L2611-0401', 12, 6, 500);

  const mkAsset = (o: Partial<ErpDatabase['ativos'][number]> & { nome: string; tipo: 'ferramenta' | 'equipamento' }) => {
    const a = {
      id: uid(),
      codigo: '',
      marca: '',
      modelo: '',
      serie: '',
      local: 'Almoxarifado',
      valorCents: 0,
      aquisicao: addDaysIso(today, -400),
      fornecedorId: f3Id,
      estado: 'disponivel' as const,
      responsavel: '',
      proxManutencao: '',
      ...o,
    };
    takeSeriesNumber(db, 'pat', a, user, T(400));
    db.ativos.push(a);
    db.movAtivos.push({ id: uid(), ativoId: a.id, tipo: 'entrada', ts: T(400), user: 'sistema', obs: 'Cadastro inicial' });
    return a;
  };

  mkAsset({ nome: 'Plotter de recorte 1,35 m', tipo: 'equipamento', marca: 'Graphtec', modelo: 'CE7000', serie: 'GT-77812', valorCents: 1_890_000, proxManutencao: addDaysIso(today, 40) });
  mkAsset({ nome: 'Retrorrefletômetro portátil', tipo: 'equipamento', marca: 'RoadVista', modelo: '922', serie: 'RV-0921', valorCents: 4_200_000, proxManutencao: addDaysIso(today, 9), obs: 'Calibração anual obrigatória' });
  mkAsset({ nome: 'Laminadora a frio 1,60 m', tipo: 'equipamento', marca: 'Mefisto', valorCents: 740_000, proxManutencao: addDaysIso(today, -3) });
  const sop = mkAsset({ nome: 'Soprador térmico 2000 W', tipo: 'ferramenta', marca: 'Bosch', valorCents: 48_000 });
  sop.estado = 'em uso';
  sop.responsavel = 'Marcos Vinícius';
  sop.retiradoEm = T(9);
  db.movAtivos.push({ id: uid(), ativoId: sop.id, tipo: 'retirada', ts: T(9), user, pessoa: 'Marcos Vinícius', obs: 'Serviço externo' });

  const mkCli = (nome: string, doc: string, fone: string, email: string, cidade: string, endereco: string, tipo: 'PJ' | 'PF' = 'PJ') => {
    const c = { id: uid(), codigo: '', tipo, nome, doc, fone, email, cidade, endereco, criado: T(60) };
    takeSeriesNumber(db, 'cli', c, user, T(60));
    db.clientes.push(c);
    return c;
  };

  const c1 = mkCli('TransNorte Combustíveis Ltda', '11.222.333/0001-81', '(31) 3456-7788', 'frota@transnorte.demo', 'Contagem/MG', 'Rod. BR-040, km 512');
  const c2 = mkCli('Expresso Cerrado Transportes', '22.333.444/0001-81', '(62) 3222-9090', 'manutencao@cerrado.demo', 'Anápolis/GO', 'Av. Brasil Norte, 3100');
  const c3 = mkCli('Logística Vale do Aço S/A', '33.444.555/0001-81', '(31) 3821-4040', 'compras@valedoaco.demo', 'Ipatinga/MG', 'Rua das Siderúrgicas, 77');
  const c4 = mkCli('Prefeitura Municipal de Santa Rita', '44.555.666/0001-81', '(35) 3471-1000', 'obras@santarita.demo', 'Santa Rita/MG', 'Praça Central, 1');
  const c5 = mkCli('João Batista Mendes', '123.456.789-09', '(31) 98888-7766', '', 'Betim/MG', 'Rua A, 45', 'PF');
  const c6 = mkCli('Granéis do Triângulo Ltda', '55.666.777/0001-81', '(34) 3212-5050', 'frota@graneis.demo', 'Uberlândia/MG', 'Anel Viário, 900');
  const c7 = mkCli('Clínica Bem Viver', '66.777.888/0001-81', '(31) 3555-1212', 'adm@bemviver.demo', 'Belo Horizonte/MG', 'Av. Afonso Pena, 2000');

  const mkVeic = (cliId: string, placa: string, tipo: string, comprimento: number, modelo: string): Vehicle => {
    const v = { id: uid(), codigo: '', clienteId: cliId, placa, tipo, comprimento, modelo, ano: 2021, criado: T(60) };
    takeSeriesNumber(db, 'vei', v, user, T(60));
    db.veiculos.push(v);
    return v;
  };

  const v1 = mkVeic(c1.id, 'RTN4E21', 'Bitrem / Rodotrem (CVC)', 26, 'Tanque bitrem 9 eixos');
  const v2 = mkVeic(c1.id, 'RTN7B90', 'Semirreboque', 15.4, 'Tanque 3 eixos 35.000 L');
  mkVeic(c1.id, 'RTN1A11', 'Cavalo mecânico', 6.4, 'Cavalo 6x4');
  const v4 = mkVeic(c2.id, 'GOC2H33', 'Semirreboque', 14.8, 'Graneleiro');
  const v5 = mkVeic(c2.id, 'GOC5K12', 'Bitrem / Rodotrem (CVC)', 24.6, 'Rodotrem graneleiro');
  const v6 = mkVeic(c3.id, 'VDA3F70', 'Caminhão (toco/truck)', 9.2, 'Baú truck');
  const v7 = mkVeic(c5.id, 'JBM8C44', 'Caminhão (toco/truck)', 8.4, 'Carroceria');
  const v8 = mkVeic(c6.id, 'GTR6D18', 'Semirreboque', 15, 'Graneleiro 3 eixos');
  const v9 = mkVeic(c6.id, 'GTR2A07', 'Bitrem / Rodotrem (CVC)', 22.4, 'Bitrem graneleiro');

  const mkItem = (sku: string, overrides: Partial<OrderItem>): OrderItem => {
    const p = db.produtos.find((x) => x.sku === sku);
    return calcItem(
      {
        id: uid(),
        produtoId: p?.id ?? '',
        desc: p?.nome ?? sku,
        unid: p?.unidade ?? 'un',
        larg: p?.larguraPadrao ?? 0,
        alt: p?.alturaPadrao ?? 0,
        comp: 0,
        qtd: 1,
        precoUnitCents: p?.precoCents ?? 0,
        base: 0,
        totalCents: 0,
        consumo: 0,
        area: 0,
        custoCents: 0,
        ...overrides,
      },
      db,
    );
  };

  const mkOrder = (
    cli: typeof c1,
    vs: Vehicle[],
    items: OrderItem[],
    opts: Partial<{ desconto: number; condicao: PaymentConditionKey; prazoDias: number; entregaTipo: Order['entregaTipo']; prioridade: Priority }>,
    daysAgo: number,
  ): Order => {
    const order: Order = {
      id: uid(),
      codigo: '',
      clienteId: cli.id,
      veiculoIds: vs.map((v) => v.id),
      itens: items,
      desconto: opts.desconto ?? 0,
      freteCents: 0,
      condicao: opts.condicao ?? '28',
      prazoDias: opts.prazoDias ?? 5,
      validade: addDaysIso(isoDate(new Date(T(daysAgo))), db.config.validadeOrc),
      entregaTipo: opts.entregaTipo ?? 'instalacao',
      prioridade: opts.prioridade ?? 'normal',
      obs: '',
      fase: 'orcamento',
      prodEtapa: 0,
      enviado: false,
      criado: T(daysAgo),
      vendedor: user,
      retrabalhos: 0,
      historico: [],
      consumos: [],
      inspecoes: [],
    };
    takeSeriesNumber(db, 'orc', order, user, T(daysAgo));
    db.pedidos.push(order);
    order.historico.push({ ts: T(daysAgo), fase: 'orcamento', acao: 'Orçamento criado', user, tipo: '' });
    appendAudit(db, 'CRIAR', 'pedido', order.codigo, `${cli.nome} · ${formatBrl(calcOrderTotals(order, db).totalCents)}`, user, T(daysAgo), { refId: order.id });
    return order;
  };

  const send = (p: Order, daysAgo: number) => {
    p.enviado = true;
    p.enviadoEm = T(daysAgo);
    p.historico.push({ ts: T(daysAgo), fase: 'orcamento', acao: 'Proposta enviada ao cliente', user, tipo: '' });
  };
  const okQual = CHECK_QUAL.map(() => true);

  const mkSeedAuth = (nome: string, cargo: string, documento: string, contato: string, tsVal: number): OrderAuthorizer => ({
    tipo: 'cliente',
    nome,
    cargo,
    documento,
    contato,
    autorizadoEm: tsVal,
    registradoPor: user,
  });

  const p1 = mkOrder(c1, [v1], buildVehicleKit(v1, db, { cargaPerigosa: true }), { condicao: '30_60', prioridade: 'alta' }, 14);
  send(p1, 13.8);
  approveOrder(db, p1.id, { autorizador: mkSeedAuth('Paulo Henrique', 'Encarregado de Frota', '123.456.789-00', '(31) 99911-2200', T(12)) }, user, T(12));
  setOrderProdStage(db, p1.id, 1, user, T(11.8));
  consumeOrderLot(db, p1.id, b4.id, 30.5, 'Faixas', user, T(11.7));
  consumeOrderLot(db, p1.id, b2.id, 1.3, 'Placa + painéis', user, T(11.6));
  setOrderProdStage(db, p1.id, 2, user, T(11.4));
  p1.fase = 'qualidade';
  p1.postExecutionLockedAt = T(11.2);
  inspectOrder(db, p1.id, { leitura: 312, checklist: okQual, obs: 'Média de 5 pontos', aprovado: true }, user, T(11));
  scheduleOrderDelivery(db, p1.id, { tipo: 'instalacao', data: addDaysIso(today, -10), hora: '08:00', responsavel: 'Marcos Vinícius', endereco: c1.endereco }, user, T(10.9));
  concludeOrder(db, p1.id, { recebedor: 'Paulo (encarregado de frota)', checklist: CHECKLIST.map(() => true), obs: 'Aplicação conforme padrão' }, user, T(10));
  p1.nf = { modelo: 'NFS-e', numero: '001482', emissao: addDaysIso(today, -9), valorCents: p1.totalCents ?? 0, status: 'conferida' };

  const p2 = mkOrder(c1, [v2], buildVehicleKit(v2, db, { cargaPerigosa: true }), {}, 10);
  send(p2, 9.8);
  approveOrder(db, p2.id, { autorizador: mkSeedAuth('Paulo Henrique', 'Encarregado de Frota', '123.456.789-00', '(31) 99911-2200', T(9)) }, user, T(9));
  setOrderProdStage(db, p2.id, 1, user, T(8.5));
  consumeOrderLot(db, p2.id, b5.id, 15.4, '', user, T(8.4));
  setOrderProdStage(db, p2.id, 2, user, T(8));
  p2.fase = 'qualidade';
  p2.postExecutionLockedAt = T(7.5);
  inspectOrder(db, p2.id, { leitura: 180, checklist: [true, false, true, true], obs: 'Bolhas na laminação', aprovado: false }, user, T(7.4));
  consumeOrderLot(db, p2.id, b5.id, 4.2, 'Retrabalho', user, T(6));
  setOrderProdStage(db, p2.id, 2, user, T(5.5));
  p2.fase = 'qualidade';
  inspectOrder(db, p2.id, { leitura: 295, checklist: okQual, aprovado: true }, user, T(4.9));
  scheduleOrderDelivery(db, p2.id, { tipo: 'instalacao', data: addDaysIso(today, 1), hora: '09:30', responsavel: 'Marcos Vinícius', endereco: c1.endereco }, user, T(1));

  const p3 = mkOrder(c6, [v8], buildVehicleKit(v8, db), { condicao: 'avista', entregaTipo: 'retirada', prazoDias: 3 }, 6);
  send(p3, 5.9);
  approveOrder(db, p3.id, { formaPagamento: 'PIX', autorizador: mkSeedAuth('Ricardo Nogueira', 'Gerente Operacional', '55.666.777/0001-81', '(34) 3212-5050', T(5)) }, user, T(5));
  setOrderProdStage(db, p3.id, 1, user, T(4.5));
  consumeOrderLot(db, p3.id, b5.id, 9.8, '', user, T(4.4));
  setOrderProdStage(db, p3.id, 2, user, T(4));
  p3.fase = 'qualidade';
  p3.postExecutionLockedAt = T(3.2);
  inspectOrder(db, p3.id, { leitura: 301, checklist: okQual, aprovado: true }, user, T(2.9));
  scheduleOrderDelivery(db, p3.id, { tipo: 'retirada', data: addDaysIso(today, -2), hora: '14:00', responsavel: 'Renata Alves', endereco: 'Balcão da empresa' }, user, T(2.6));
  concludeOrder(db, p3.id, { recebedor: 'Motorista da Granéis', checklist: CHECKLIST.map(() => true) }, user, T(2));

  const p4 = mkOrder(c2, [v4, v5], [...buildVehicleKit(v4, db), ...buildVehicleKit(v5, db)], { desconto: 5, condicao: '30_60_90' }, 8);
  send(p4, 7.8);
  approveOrder(db, p4.id, { autorizador: mkSeedAuth('Fernanda Costa', 'Supervisor de Manutenção', '22.333.444/0001-81', '(62) 3222-9090', T(6)) }, user, T(6));
  setOrderProdStage(db, p4.id, 1, user, T(5));
  consumeOrderLot(db, p4.id, b4.id, 0.6, 'Teste de corte', user, T(4.8));
  consumeOrderLot(db, p4.id, b1.id, 0.74, '', user, T(4.7));
  setOrderProdStage(db, p4.id, 2, user, T(2));
  p4.fase = 'qualidade';
  p4.postExecutionLockedAt = T(1.9);

  const p5 = mkOrder(
    c4,
    [],
    [
      mkItem('PL-ESC', { larg: 0.6, alt: 0.6, qtd: 12, desc: 'Placa A-33b Área escolar 0,60 × 0,60' }),
      mkItem('PL-ACM', { larg: 0.5, alt: 0.5, qtd: 20, desc: 'Placa R-1 PARE octogonal 0,50' }),
      mkItem('SRV-HORA', { qtd: 16, desc: 'Instalação das placas (horas técnicas)' }),
    ],
    { condicao: '30_60', prazoDias: 3, prioridade: 'urgente' },
    9,
  );
  send(p5, 8.8);
  approveOrder(db, p5.id, { autorizador: mkSeedAuth('secretário de Obras', 'Diretor de Trânsito', '44.555.666/0001-81', '(35) 3471-1000', T(6)) }, user, T(6));

  const p6 = mkOrder(
    c3,
    [v6],
    [...buildVehicleKit(v6, db), mkItem('AD-REF', { larg: 2.4, alt: 0.5, qtd: 2, desc: 'Logotipo refletivo lateral do baú' })],
    { condicao: '50_50' },
    4,
  );
  send(p6, 3.9);
  approveOrder(db, p6.id, { autorizador: mkSeedAuth('André Martins', 'Comprador', '33.444.555/0001-81', '(31) 3821-4040', T(3)) }, user, T(3));
  setOrderProdStage(db, p6.id, 1, user, T(1));
  consumeOrderLot(db, p6.id, b1.id, 2.13, 'Logotipo', user, T(0.9));

  const p7 = mkOrder(c5, [v7], buildVehicleKit(v7, db), { condicao: 'avista', entregaTipo: 'retirada' }, 5);
  send(p7, 4.8);
  mkOrder(c6, [v9], buildVehicleKit(v9, db), { condicao: '30_60', prioridade: 'alta' }, 1);

  const p10 = mkOrder(
    c7,
    [],
    [
      mkItem('AD-VIN', { larg: 3.2, alt: 1.1, qtd: 1, desc: 'Adesivação da fachada de vidro (vinil recortado)' }),
      mkItem('SRV-HORA', { qtd: 6, desc: 'Aplicação no local' }),
      mkItem('SRV-KM', { qtd: 24, desc: 'Deslocamento ida e volta' }),
    ],
    { condicao: '50_50', entregaTipo: 'instalacao', prazoDias: 4 },
    3,
  );
  send(p10, 2.9);
  approveOrder(db, p10.id, { autorizador: mkSeedAuth('Dra. Camila Souza', 'Sócia-administradora', '66.777.888/0001-81', '(31) 3555-1212', T(2.5)) }, user, T(2.5));
  setOrderProdStage(db, p10.id, 1, user, T(2.2));
  consumeOrderLot(db, p10.id, bVin.id, 3.36, 'Recorte', user, T(2.1));
  pauseOrder(db, p10.id, 'Aguardando cliente liberar o acesso à fachada', user, T(2));

  const p9 = mkOrder(c2, [v4], [mkItem('AD-REF', { larg: 1.2, alt: 0.3, qtd: 4, desc: 'Numeração de frota refletiva' })], {}, 22);
  send(p9, 21);
  loseOrder(db, p9.id, 'Cliente optou por adiar', user, T(15));

  db.financeiro
    .filter((f) => f.ref === p1.id)
    .forEach((f, idx) => {
      if (idx === 0) {
        f.pago = true;
        f.pagoEm = addDaysIso(today, -2);
        f.forma = 'PIX';
        f.verificadoEm = T(2);
        f.verificacaoRef = 'E2E-SEED-0001';
        takeSeriesNumber(db, 'rec', f, user);
      }
    });
  db.financeiro
    .filter((f) => f.ref === p3.id)
    .forEach((f) => {
      f.pago = true;
      f.pagoEm = addDaysIso(today, -5);
      f.forma = 'PIX';
      f.verificadoEm = T(5);
      f.verificacaoRef = 'E2E-SEED-0002';
      takeSeriesNumber(db, 'rec', f, user);
    });

  const mkExp = (desc: string, categoria: string, sub: string, valorCents: number, venc: string, pago: boolean, fornId = '', doc = '') => {
    const f = {
      id: uid(),
      codigo: '',
      tipo: 'pagar' as const,
      descricao: desc,
      categoria,
      sub,
      valorCents,
      vencimento: venc,
      pago,
      pagoEm: pago ? venc : null,
      forma: pago ? 'Boleto' : '',
      fornecedorId: fornId,
      documento: doc,
      criado: T(30),
    };
    takeSeriesNumber(db, 'fin', f, user, T(30));
    if (pago) takeSeriesNumber(db, 'rec', f, user, T(30));
    db.financeiro.push(f);
  };

  mkExp('Aluguel do galpão', 'Despesas fixas', 'Aluguel', 480_000, addDaysIso(today, -25), true, '', 'Contrato 2024/07');
  mkExp('Energia elétrica', 'Despesas fixas', 'Energia', 89_000, addDaysIso(today, -18), true, '', 'Fatura 11/2026');
  mkExp('Folha de pagamento', 'Pessoal', 'Salários', 1_420_000, addDaysIso(today, -26), true);
  mkExp('Aluguel do galpão', 'Despesas fixas', 'Aluguel', 480_000, addDaysIso(today, 5), false);
  mkExp('Folha de pagamento', 'Pessoal', 'Salários', 1_420_000, addDaysIso(today, 4), false);
  mkExp('Manutenção da plotter', 'Ferramentas e equipamentos', 'Manutenção', 65_000, addDaysIso(today, -1), false, f3Id, 'OS 2231');
  mkExp('Combustível — viagens de instalação', 'Veículos e deslocamento', 'Combustível', 124_000, addDaysIso(today, -12), true);
  mkExp('Guia mensal DAS MEI', 'Impostos e taxas', 'DAS MEI', 7_590, addDaysIso(today, -10), true);
  mkExp('Película AIP branca — reposição', 'Matéria-prima / Insumos', 'Insumos de produção', 512_800, addDaysIso(today, -20), true, f1Id, 'NF 4013');

  [3_820_000, 4_290_000, 3_510_000, 4_780_000, 4_430_000].forEach((val, idx) => {
    const d = new Date();
    d.setDate(12);
    d.setMonth(d.getMonth() - (idx + 1));
    const entry = {
      id: uid(),
      codigo: '',
      tipo: 'receber' as const,
      descricao: 'Vendas consolidadas (histórico)',
      categoria: 'Receita de vendas/serviços',
      sub: 'Histórico',
      valorCents: val,
      vencimento: isoDate(d),
      pago: true,
      pagoEm: isoDate(d),
      forma: 'Diversos',
      criado: d.getTime(),
    };
    takeSeriesNumber(db, 'fin', entry, user, d.getTime());
    db.financeiro.push(entry);
  });

  const oc1 = {
    id: uid(),
    codigo: '',
    fornecedorId: f1Id,
    status: 'aberto' as const,
    criado: T(6),
    previsao: addDaysIso(today, -1),
    prazoPgto: 28,
    nf: '',
    itens: [
      { tipo: 'insumo' as const, materialId: mats.t1, descricao: 'Película Grau Técnico Branca', qtd: 45.7, unidade: 'm', custoUnitCents: 4_636, largura: 1.22 },
      { tipo: 'insumo' as const, materialId: mats.gd, descricao: 'Película Grau Diamante Amarelo-limão', qtd: 22.8, unidade: 'm', custoUnitCents: 10_248, largura: 0.61 },
    ],
  };
  takeSeriesNumber(db, 'oc', oc1, user, T(6));
  db.compras.push(oc1);

  const oc2 = {
    id: uid(),
    codigo: '',
    fornecedorId: f3Id,
    status: 'aberto' as const,
    criado: T(2),
    previsao: addDaysIso(today, 4),
    prazoPgto: 30,
    nf: '',
    itens: [
      { tipo: 'ferramenta' as const, descricao: 'Soprador térmico 2000 W', qtd: 1, unidade: 'un', custoUnitCents: 48_000 },
      { tipo: 'equipamento' as const, descricao: 'Aplicador de rolo pneumático', qtd: 1, unidade: 'un', custoUnitCents: 235_000 },
    ],
  };
  takeSeriesNumber(db, 'oc', oc2, user, T(2));
  db.compras.push(oc2);

  db.legal = {
    contran948: { verificadoEm: T(30), por: user, nota: 'Conferido no gov.br' },
    contran882: { verificadoEm: T(120), por: user },
  };

  db.anomalias.forEach((a) => {
    if (a.tipo === 'qualidade') {
      a.status = 'resolvida';
      a.nota = 'Retrabalho concluído';
      a.resolvidaEm = T(4.9);
    }
  });

  // Garante chaves sequenciais preenchidas para exibição em Ajustes > Integridade
  Object.keys(SERIES).forEach((k) => {
    const key = k as keyof typeof SERIES;
    db.seq[key] = db.seq[key] ?? 0;
  });

  appendAudit(db, 'SISTEMA', 'config', 'SEED', 'Base de demonstração carregada', user, T(60));
}
