import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appendAudit, hasValidAppendOnlyAuditPrefix } from '../src/domain/audit.js';
import { isNfPending } from '../src/domain/calc.js';
import { addBusinessDaysIso, addDaysIso, daysToIso, todayIso } from '../src/domain/dates.js';
import { normalizeNfNumber } from '../src/domain/duplicateCheck.js';
import { filterFinancialEntries } from '../src/domain/financialSearch.js';
import { extractInvoiceDataFromFile } from '../src/domain/invoiceOcr.js';
import { splitInstallments } from '../src/domain/money.js';
import { calculateRkwCosting } from '../src/domain/rkwCosting.js';
import { createBlankDb } from '../src/domain/seed.js';
import type { Order, PaymentConditionKey, PurchaseOrder } from '../src/domain/types.js';
import {
  cancelOrder,
  concludeOrder,
  inspectOrder,
  receivePurchaseOrder,
  reverseFinancialEntry,
  scheduleOrderDelivery,
} from '../src/domain/workflow.js';
import { calculateMetragem } from '../src/modules/calculadora-dinamica/domain/engine.js';
import { calculateMultiMaterialSummary } from '../src/modules/calculadora-dinamica/domain/multiMaterial.js';
import {
  AUTH_STORAGE_KEY,
  loadAuthState,
  recoverUserWithPdfKey,
  validatePasswordComplexity,
} from '../src/store/authService.js';
import { mergeErpDatabases } from '../src/store/cloudMerge.js';
import {
  clearCloudSession,
  cloudSyncUsers,
  getCloudDirty,
  getStoredCloudRev,
  setCloudDirty,
  setCloudToken,
  setStoredCloudRev,
} from '../src/store/cloudSync.js';
import { loadInitialDb, parseBackupEnvelope, STORAGE_KEY } from '../src/store/persistence.js';
import { isAutoBackupDue } from '../src/store/useAutoBackup.js';

function makeMinimalOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'ord-1',
    codigo: 'ORC-0001',
    clienteId: 'cli-1',
    veiculoIds: [],
    itens: [],
    desconto: 0,
    freteCents: 0,
    condicao: 'avista',
    prazoDias: 3,
    validade: '2027-02-01',
    entregaTipo: 'retirada',
    prioridade: 'normal',
    obs: '',
    fase: 'concluido',
    prodEtapa: 2,
    enviado: true,
    criado: 1_735_000_000_000,
    vendedor: 'YURIKNARF',
    retrabalhos: 0,
    historico: [],
    consumos: [],
    inspecoes: [],
    ...overrides,
  };
}

describe('Regressões de auditoria — Fases 1, 2 e 3', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('cloudMerge preserva config local mais recente, legal por chave e estorno (updatedAt)', () => {
    const remote = createBlankDb();
    remote.config.ultimoBackup = 1000;
    remote.config.limiteDesconto = 5;
    remote.legal = {
      itemA: { verificadoEm: 5000, por: 'Remote' },
      itemB: { verificadoEm: 2000, por: 'RemoteB' },
    };
    remote.financeiro.push({
      id: 'fin-1',
      codigo: 'FIN-0001',
      tipo: 'receber',
      descricao: 'OS',
      categoria: 'Serviço',
      valorCents: 10000,
      vencimento: '2027-01-10',
      pago: true,
      pagoEm: '2027-01-05',
      criado: 1000,
    });

    const local = createBlankDb();
    local.config.ultimoBackup = 9000;
    local.config.limiteDesconto = 12;
    local.legal = {
      itemB: { verificadoEm: 8000, por: 'LocalB' },
      itemC: { verificadoEm: 3000, por: 'LocalC' },
    };
    local.financeiro.push({
      id: 'fin-1',
      codigo: 'FIN-0001',
      tipo: 'receber',
      descricao: 'OS',
      categoria: 'Serviço',
      valorCents: 10000,
      vencimento: '2027-01-10',
      pago: true,
      pagoEm: '2027-01-05',
      criado: 1000,
    });
    reverseFinancialEntry(local, 'fin-1', 'YURIKNARF', Date.parse('2027-01-06T12:00:00Z'));

    const merged = mergeErpDatabases(remote, local);
    expect(merged.config.limiteDesconto).toBe(12);
    expect(merged.legal.itemA?.por).toBe('Remote');
    expect(merged.legal.itemB?.por).toBe('LocalB');
    expect(merged.legal.itemC?.por).toBe('LocalC');
    expect(merged.financeiro.find((f) => f.id === 'fin-1')?.pago).toBe(false);
  });

  it('hasValidAppendOnlyAuditPrefix detecta alteração em user, entidade ou extra', () => {
    const db = createBlankDb();
    appendAudit(db, 'CRIAR', 'cliente', 'CLI-1', 'Cadastro', 'YURIKNARF', 1000, { origem: 'web' });
    const baseEntry = db.audit[0];
    if (!baseEntry) throw new Error('expected base audit entry');
    const changedUser = [{ ...baseEntry, user: 'Outro' }];
    const changedEntity = [{ ...baseEntry, entidade: 'pedido' }];
    const changedExtra = [{ ...baseEntry, extra: { origem: 'tampered' } }];
    expect(hasValidAppendOnlyAuditPrefix(db.audit, changedUser)).toBe(false);
    expect(hasValidAppendOnlyAuditPrefix(db.audit, changedEntity)).toBe(false);
    expect(hasValidAppendOnlyAuditPrefix(db.audit, changedExtra)).toBe(false);
  });

  it('loadInitialDb coloca JSON corrompido em quarentena e parseBackupEnvelope aceita sync_branch', () => {
    localStorage.setItem(STORAGE_KEY, '{corrompido');
    loadInitialDb();
    const quarantinedKeys = Object.keys(localStorage).filter((k) => k.startsWith(`${STORAGE_KEY}_corrupt_`));
    expect(quarantinedKeys.length).toBe(1);
    const qKey = quarantinedKeys[0];
    expect(qKey).toBeTruthy();
    expect(qKey ? localStorage.getItem(qKey) : null).toBe('{corrompido');

    const db = createBlankDb();
    appendAudit(db, 'A', 'sistema', '1', 'd1', 'User1', 1000);
    const branchDb = createBlankDb();
    appendAudit(branchDb, 'B', 'sistema', '2', 'd2', 'User2', 1001);
    const merged = mergeErpDatabases(db, branchDb);
    const okBranch = parseBackupEnvelope(JSON.stringify({ app: 'rondotanques-adesivos-erp', v: 6, state: merged }));
    expect(okBranch.ok).toBe(true);

    const tampered = structuredClone(db);
    if (tampered.audit[0]) tampered.audit[0].detalhe = 'adulterado';
    const bad = parseBackupEnvelope(JSON.stringify({ app: 'rondotanques-adesivos-erp', v: 6, state: tampered }));
    expect(bad.ok).toBe(false);
  });

  it('clearCloudSession(true) limpa rev/dirty e cloudSyncUsers trata 401 revogado', async () => {
    setCloudToken('tok-1');
    setCloudDirty(true);
    setStoredCloudRev(14);
    clearCloudSession(true);
    expect(getCloudDirty()).toBe(false);
    expect(getStoredCloudRev()).toBe(0);

    setCloudToken('tok-2');
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 'SESSION_REVOKED', error: 'Revogada' }), { status: 401 }),
    );
    const res = await cloudSyncUsers([]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.revoked).toBe(true);
  });

  it('isAutoBackupDue trata relógio atrasado (lastRunAt > now) como pendente', () => {
    expect(isAutoBackupDue({ enabled: true, every: 1, unit: 'days', lastRunAt: 20_000 }, 10_000)).toBe(true);
  });

  it('authService rejeita senha com apenas espaços, ignora usuário null e bloqueia força bruta na recuperação', async () => {
    expect(validatePasswordComplexity('a1    ').ok).toBe(false);
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ version: 1, users: [null, { id: 'x' }], currentUserId: null }));
    const loaded = loadAuthState();
    expect(loaded.users.length).toBeGreaterThanOrEqual(1);
    expect(loaded.users[0]?.login).toBe('yuriknarf');

    let state = loaded;
    for (let i = 0; i < 5; i++) {
      const fail = await recoverUserWithPdfKey(
        state,
        { login: 'yuriknarf', recoveryKey: 'RTQ-AAAA-BBBB-CCCC-DDDD', novaSenha: 'Nova@123' },
        1_000 + i,
      );
      expect(fail.ok).toBe(false);
      if (!fail.ok && fail.state) state = fail.state;
    }
    const locked = await recoverUserWithPdfKey(
      state,
      { login: 'yuriknarf', recoveryKey: 'RTQ-AAAA-BBBB-CCCC-DDDD', novaSenha: 'Nova@123' },
      1_010,
    );
    expect(locked.ok).toBe(false);
    expect(locked.ok ? '' : locked.error).toMatch(/bloquead|aguarde/i);
  });

  it('dates, duplicateCheck, isNfPending, rkwCosting, engine e multiMaterial cobrem casos de borda', () => {
    expect(daysToIso('invalida')).toBeNull();
    expect(addDaysIso('invalida', 2)).toBe(todayIso());
    expect(addBusinessDaysIso('invalida', 0)).toBe(todayIso());
    expect(normalizeNfNumber('000')).toBe('');

    expect(isNfPending(makeMinimalOrder())).toBe(true);
    expect(isNfPending(makeMinimalOrder({ osAssinadaAnexoId: 'anx-1' }))).toBe(false);
    expect(
      isNfPending(
        makeMinimalOrder({
          arquivos: [
            {
              id: 'a1',
              nome: 'os.pdf',
              ext: 'pdf',
              tipo: 'application/pdf',
              tamanho: 100,
              categoria: 'os_assinada',
              ts: 1000,
              user: 'Y',
            },
          ],
        }),
      ),
    ).toBe(false);
    expect(
      isNfPending(makeMinimalOrder({ semNotaAutorizadorDoc: '123456', semNotaJustificativa: 'Autorizado' })),
    ).toBe(false);

    const rkwZero = calculateRkwCosting({ materialsCostCents: 1000, laborMinutes: 0, salePriceCents: 0, minMarginPct: 20 });
    expect(rkwZero.belowMinMargin).toBe(true);

    const engineZero = calculateMetragem({
      materialCategory: 'vinil',
      materialId: 'v1',
      materialName: 'Vinil',
      supplyMode: 'bobina',
      widthMm: 1000,
      heightMm: 1000,
      thicknessMm: 0.2,
      quantity: 1,
      stockWidthMm: 1220,
      stockHeightMm: 0,
      wastePercent: 10,
      materialCostPerM2Cents: 2000,
      inkCostPerM2Cents: 0,
      machineHourCostCents: 0,
      estimatedMinutes: 0,
      laborCostCents: 0,
      thirdPartyCostCents: 0,
      taxesPercent: 0,
      feePercent: 0,
      commissionPercent: 0,
      targetMarginPercent: 30,
      minMarginPercent: 20,
      appliedPriceCents: 0,
      finishes: [],
      machineProfileId: 'plotter_solvente',
    });
    expect(engineZero.belowMinMargin).toBe(true);

    // Peça pequena 5x5 cm (0,0025 m²) não pode zerar preço para R$ 0,00
    const decal = calculateMultiMaterialSummary([
      {
        id: 'l1',
        label: 'Adesivo 5x5',
        category: 'vinil',
        supplyMode: 'bobina',
        widthCm: 5,
        heightCm: 5,
        quantity: 1,
        unitCostCents: 4000,
        sellPricePerM2Cents: 10000,
      },
    ]);
    expect(decal.totalCostCents).toBeGreaterThan(0);
    expect(decal.totalSuggestedCents).toBe(25);
  });

  it('receivePurchaseOrder rejeita compra cancelada e desfaz mutação se lote falhar', () => {
    const db = createBlankDb();
    const canceled: PurchaseOrder = {
      id: 'oc-cancel',
      codigo: 'OC-0001',
      fornecedorId: 'forn-1',
      status: 'cancelado',
      criado: 1000,
      previsao: '2027-01-10',
      prazoPgto: 28,
      nf: '123',
      itens: [{ tipo: 'insumo', materialId: 'mat-inexistente', descricao: 'Vinil', qtd: 10, unidade: 'm2', custoUnitCents: 1000 }],
    };
    db.compras.push(canceled);
    const canceledRes = receivePurchaseOrder(db, 'oc-cancel', { nf: '123', itens: [{ qtd: 10, conforme: true }] });
    expect(canceledRes.ok).toBe(false);

    const openBadMat: PurchaseOrder = { ...canceled, id: 'oc-open', codigo: 'OC-0002', status: 'aberto' };
    db.compras.push(openBadMat);
    const failLotRes = receivePurchaseOrder(db, 'oc-open', { nf: '124', itens: [{ qtd: 10, conforme: true }] });
    expect(failLotRes.ok).toBe(false);
    expect(db.compras.find((c) => c.id === 'oc-open')?.status).toBe('aberto');
    expect(db.financeiro.length).toBe(0);
  });

  it('bloqueia truncamento de auditoria no backup, concatenação de dígitos na busca, fases inválidas e expõe ocrWarning', async () => {
    const db = createBlankDb();
    appendAudit(db, 'A', 'sistema', '1', 'e1', 'Y', 1000);
    appendAudit(db, 'B', 'sistema', '2', 'e2', 'Y', 1001);
    const smaller = createBlankDb();
    appendAudit(smaller, 'A', 'sistema', '1', 'e1', 'Y', 1000);
    const truncRes = parseBackupEnvelope(
      JSON.stringify({ app: 'rondotanques-adesivos-erp', v: 6, state: smaller }),
      { existingAudit: db.audit },
    );
    expect(truncRes.ok).toBe(false);

    // Busca financeira não concatena dígitos entre campos vizinhos (ex.: doc "...56" + codigo "78...")
    db.clientes.push({
      id: 'cli-d',
      codigo: 'CLI-1111',
      tipo: 'PJ',
      nome: 'Cliente Digito',
      doc: '00000000000056',
      fone: '',
      email: '',
      cidade: '',
      endereco: '',
      criado: 1000,
    });
    db.financeiro.push({
      id: 'fin-d',
      codigo: 'FIN-7890',
      tipo: 'receber',
      descricao: 'Teste fronteira',
      categoria: 'Serviço',
      valorCents: 100,
      vencimento: '2027-01-10',
      pago: false,
      clienteId: 'cli-d',
      documento: '7890',
      criado: 1000,
    });
    expect(filterFinancialEntries(db.financeiro, '5678', db).count).toBe(0);
    expect(filterFinancialEntries(db.financeiro, '7890', db).count).toBe(1);

    // splitInstallments com chave inválida usa fallback avista sem lançar exceção
    expect(splitInstallments(1000, '__proto__' as PaymentConditionKey)).toEqual([{ valorCents: 1000, dias: 0 }]);

    // Guardas de fase em workflow
    const canceledOrd = makeMinimalOrder({ id: 'ord-c', fase: 'cancelado' });
    const quoteOrd = makeMinimalOrder({ id: 'ord-q', fase: 'orcamento' });
    db.pedidos.push(canceledOrd, quoteOrd);
    expect(cancelOrder(db, 'ord-c', 'repetido').ok).toBe(false);
    expect(inspectOrder(db, 'ord-c', { checklist: [], aprovado: true })).toBe(false);
    scheduleOrderDelivery(db, 'ord-c', { tipo: 'retirada', data: '2027-01-15' });
    expect(db.pedidos.find((o) => o.id === 'ord-c')?.entrega).toBeUndefined();
    expect(concludeOrder(db, 'ord-q', { recebedor: 'X', checklist: [] }).ok).toBe(false);

    // PDF com cabeçalho válido mas corpo corrompido retorna ocrWarning explícito
    const brokenPdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x00])], 'bad.pdf', {
      type: 'application/pdf',
    });
    const ocrRes = await extractInvoiceDataFromFile(brokenPdf);
    expect(ocrRes.ok).toBe(true);
    if (ocrRes.ok) {
      expect(ocrRes.ocrWarning).toBeTruthy();
    }
  });
});
