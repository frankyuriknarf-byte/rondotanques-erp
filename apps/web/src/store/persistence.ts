import { appendAudit, verifyAuditChain } from '../domain/audit.js';
import { effectiveMaterialMinStock } from '../domain/calc.js';
import { EMPRESA_FIXA, EMPRESA_PAGAMENTO } from '../domain/constants.js';
import { round2 } from '../domain/money.js';
import { createBlankDb } from '../domain/seed.js';
import { isAdhesiveMaterialClass } from '../domain/stockService.js';
import type { AuditEntry, ErpDatabase, ErpUser } from '../domain/types.js';

export const STORAGE_KEY = 'rondotanques_erp_v7';
export const BACKUP_PRE_V6_KEY = 'rondotanques_erp_backup_pre_v6';
export const SCHEMA_VERSION = 6;

export const ADMIN_USER: ErpUser = {
  id: 'usr-admin',
  codigo: 'USR-0001',
  login: 'yuriknarf',
  nome: 'YURIKNARF',
  perfil: 'admin',
  ativo: true,
};

export const DEMO_USERS: readonly ErpUser[] = [
  ADMIN_USER,
  { id: 'usr-gestor', codigo: 'USR-0002', login: 'gestor', nome: 'Gestão Comercial', perfil: 'gestor', ativo: true },
  { id: 'usr-oper', codigo: 'USR-0003', login: 'operador', nome: 'Operador Produção', perfil: 'operador', ativo: true },
];

const ARRAY_COLLECTIONS: ReadonlyArray<keyof ErpDatabase> = [
  'clientes',
  'fornecedores',
  'equipe',
  'veiculos',
  'materiais',
  'lotes',
  'movEstoque',
  'deficits',
  'produtos',
  'pedidos',
  'financeiro',
  'compras',
  'ativos',
  'movAtivos',
  'anomalias',
  'audit',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Valida exaustivamente todos os campos estruturais de um snapshot de banco ERP. */
export function isValidDbSnapshot(candidate: unknown): candidate is ErpDatabase {
  if (!isRecord(candidate) || candidate.v !== SCHEMA_VERSION) return false;
  for (const key of ARRAY_COLLECTIONS) {
    if (!Array.isArray(candidate[key])) return false;
  }

  if (!isRecord(candidate.seq) || !isRecord(candidate.registro) || !isRecord(candidate.legal)) {
    return false;
  }
  if (!isRecord(candidate.alertas) || !isRecord(candidate.alertas.estado) || !Array.isArray(candidate.alertas.ativos)) {
    return false;
  }
  if (!isRecord(candidate.config)) return false;

  const cfg = candidate.config;
  if (
    typeof cfg.empresa !== 'string' ||
    typeof cfg.razao !== 'string' ||
    typeof cfg.cnpj !== 'string' ||
    !Array.isArray(cfg.etapas) ||
    cfg.etapas.length !== 3 ||
    !cfg.etapas.every((e) => typeof e === 'string') ||
    typeof cfg.perda !== 'number' ||
    typeof cfg.limiteDesconto !== 'number' ||
    typeof cfg.margemMinima !== 'number' ||
    typeof cfg.diasSemRetorno !== 'number'
  ) {
    return false;
  }

  for (const key of ARRAY_COLLECTIONS) {
    const arr = candidate[key] as unknown[];
    for (const item of arr) {
      if (!isRecord(item) || typeof item.id !== 'string') return false;
    }
  }

  return true;
}

export function cloneDb<T = ErpDatabase>(db: T): T {
  const cleanJson = JSON.stringify(db, (key, val: unknown) =>
    key === '__proto__' || key === 'constructor' || key === 'prototype' ? undefined : val,
  );
  return JSON.parse(cleanJson) as T;
}

export function normalizeLegacyCompany(db: ErpDatabase): ErpDatabase {
  db.config = {
    ...db.config,
    empresa: EMPRESA_FIXA.empresa,
    razao: EMPRESA_FIXA.razao,
    cnpj: EMPRESA_FIXA.cnpj,
    logradouro: EMPRESA_FIXA.logradouro,
    numero: EMPRESA_FIXA.numero,
    complemento: EMPRESA_FIXA.complemento,
    bairro: EMPRESA_FIXA.bairro,
    cidade: EMPRESA_FIXA.cidade,
    cep: EMPRESA_FIXA.cep,
    endereco: EMPRESA_FIXA.endereco,
    abertura: EMPRESA_FIXA.abertura,
    porte: EMPRESA_FIXA.porte,
    natureza: EMPRESA_FIXA.natureza,
    regime: EMPRESA_FIXA.regime,
    cnae: EMPRESA_FIXA.cnae,
    situacao: EMPRESA_FIXA.situacao,
    fone: db.config.fone || '(69) 98482-7767',
    email: db.config.email || 'franmachadofernandes@hotmail.com',
    banco: EMPRESA_PAGAMENTO.banco,
    agencia: EMPRESA_PAGAMENTO.agencia,
    conta: EMPRESA_PAGAMENTO.conta,
    pixChave: EMPRESA_PAGAMENTO.pixChave,
    pixTitular: EMPRESA_PAGAMENTO.pixTitular,
    garantiaPadrao: Math.min(3, Math.max(1, Math.round(db.config.garantiaPadrao || 3))),
    bloqueioMin: db.config.bloqueioMin > 0 ? db.config.bloqueioMin : 15,
    autoBackup: db.config.autoBackup ?? { enabled: true, every: 24, unit: 'hours', lastRunAt: db.config.ultimoBackup ?? null },
  };
  const now = Date.now();
  db.materiais.forEach((mat, idx) => {
    if (typeof mat.criadoEm !== 'number') {
      mat.criadoEm = now - (db.materiais.length - idx) * 1_000;
    }
    mat.garantiaMeses = Math.min(3, Math.max(1, Math.round(mat.garantiaMeses ?? 3)));
    if (mat.garantiaAnos > 0.25) {
      mat.garantiaAnos = 0.25;
    }
  });
  db.veiculos.forEach((veh) => {
    if (!veh.tipoConjunto) {
      const extraCount = veh.placasAdicionais?.length ?? 0;
      veh.tipoConjunto = extraCount >= 2 ? 'reboque_3' : extraCount === 1 ? 'articulado_2' : 'simples';
    }
  });
  return db;
}

/** Migra snapshots v5 íntegros para v6 preservando trilha hashFnv existente e fazendo backup pré-migração best-effort. */
export function migrateDbSnapshot(raw: unknown): unknown {
  if (!isRecord(raw) || raw.v !== 5) return raw;
  if (!Array.isArray(raw.audit) || !Array.isArray(raw.pedidos) || !Array.isArray(raw.materiais)) {
    return raw;
  }

  const integrity = verifyAuditChain(raw as unknown as ErpDatabase);
  if (!integrity.ok) {
    return raw;
  }

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(BACKUP_PRE_V6_KEY, JSON.stringify(raw));
    }
  } catch {
    // QuotaExceededError nunca pode abortar a migração nem causar perda de dados
  }

  const migrated = cloneDb(raw as unknown as ErpDatabase);
  migrated.v = SCHEMA_VERSION;
  migrated.deficits = Array.isArray((migrated as unknown as Record<string, unknown>).deficits)
    ? migrated.deficits
    : [];

  const convertedWidths = new Map<string, number>();
  for (const mat of migrated.materiais) {
    if (isAdhesiveMaterialClass(mat.classe) && mat.unidade === 'm²' && mat.largura > 0) {
      const width = mat.largura;
      convertedWidths.set(mat.id, width);
      mat.unidade = 'm';
      mat.custoCents = Math.round(mat.custoCents * width);
    }
    mat.estoqueMin = effectiveMaterialMinStock(mat);
  }

  for (const lot of migrated.lotes) {
    const width = convertedWidths.get(lot.materialId);
    if (width && width > 0) {
      lot.qtdIni = round2(lot.qtdIni / width);
      lot.qtd = round2(lot.qtd / width);
      lot.custoCents = Math.round(lot.custoCents * width);
    }
  }

  for (const ord of migrated.pedidos) {
    if (ord.fase !== 'orcamento' && ord.fase !== 'cancelado' && ord.fase !== 'perdido' && !ord.autorizador) {
      ord.autorizador = {
        tipo: 'empresa',
        nome: ord.vendedor || 'Registro legado (v5)',
        cargo: 'Responsável legado',
        documento: EMPRESA_FIXA.cnpj,
        contato: migrated.config.fone || '(69) 98482-7767',
        autorizadoEm: ord.aprovadoEm ?? ord.criado,
        registradoPor: ord.vendedor || 'Migração v6',
        legado: true,
      };
    }
    if (
      (ord.fase === 'qualidade' || ord.fase === 'expedicao' || ord.fase === 'concluido') &&
      !ord.postExecutionLockedAt
    ) {
      ord.postExecutionLockedAt = ord.prontoEm ?? ord.concluidoEm ?? ord.aprovadoEm ?? ord.criado;
    }
  }

  for (const fin of migrated.financeiro) {
    if (fin.tipo === 'receber' && fin.pago && !fin.cancelado) {
      if (!fin.verificadoEm) fin.verificadoEm = fin.criado;
      if (!fin.verificacaoRef) fin.verificacaoRef = fin.documento || `LEGADO-V5-${fin.codigo}`;
    }
  }

  normalizeLegacyCompany(migrated);
  appendAudit(
    migrated,
    'MIGRACAO_V6',
    'sistema',
    'v5->v6',
    'Migração automática para esquema v6 com normalização MEI, metros lineares e trava de execução',
    'Sistema',
  );
  return migrated;
}

export function loadInitialDb(): ErpDatabase {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      const migrated = migrateDbSnapshot(parsed);
      if (isValidDbSnapshot(migrated)) {
        return normalizeLegacyCompany(migrated);
      }
      // Quarentena do snapshot inválido para evitar perda irreversível em falha de schema
      try {
        localStorage.setItem(`${STORAGE_KEY}_corrupt_${Date.now()}`, raw);
      } catch {
        // Sem espaço para quarentena
      }
    }
  } catch {
    // Quarentena de JSON corrompido antes de iniciar base limpa
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) localStorage.setItem(`${STORAGE_KEY}_corrupt_${Date.now()}`, raw);
    } catch {
      // storage indisponível
    }
  }
  return createBlankDb();
}

export function persistDb(db: ErpDatabase): { ok: true } | { ok: false; error: string } {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Falha ao salvar dados no navegador',
    };
  }
}

export function parseBackupEnvelope(
  jsonText: string,
  opts?: { existingAudit?: readonly AuditEntry[] },
): { ok: true; db: ErpDatabase } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { ok: false, error: 'JSON inválido no backup' };
  }
  if (!isRecord(parsed)) {
    return { ok: false, error: 'Arquivo de backup incompatível ou incompleto' };
  }
  const migratedState = migrateDbSnapshot(parsed.state);
  if (!isValidDbSnapshot(migratedState)) {
    return { ok: false, error: 'Arquivo de backup incompatível ou incompleto' };
  }
  const cloned = normalizeLegacyCompany(cloneDb(migratedState));
  const integrity = verifyAuditChain(cloned);
  if (!integrity.ok && integrity.issueKind !== 'sync_branch') {
    return {
      ok: false,
      error: `Trilha de auditoria inconsistente no backup (registro #${(integrity.brokenAt ?? 0) + 1})`,
    };
  }
  if (opts?.existingAudit && opts.existingAudit.length > 0 && cloned.audit.length < opts.existingAudit.length) {
    return {
      ok: false,
      error: `Restauração bloqueada: o backup possui menos registros de auditoria (${String(cloned.audit.length)}) do que a base atual (${String(opts.existingAudit.length)}).`,
    };
  }
  return { ok: true, db: cloned };
}
