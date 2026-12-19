import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildMonochromeLogoSvgHtml } from '../src/domain/brandLogo.js';
import { computeAlerts } from '../src/domain/alerts.js';
import {
  buildAuditEntryReportHtml,
  buildClientStatementHtml,
  buildDeliveryWarrantyHtml,
  buildProposalHtml,
  buildReceiptHtml,
  buildReportHtml,
  buildWorkOrderHtml,
} from '../src/domain/documents.js';
import { createBlankDb, seedDemoDb } from '../src/domain/seed.js';
import { appendAudit } from '../src/domain/workflow.js';
import { sanitizeDocHtml } from '../src/components/print/PrintPreviewModal.js';
import {
  DEFAULT_ADMIN_LOGIN,
  authenticateUser,
  changeUserPassword,
  createInitialAuthState,
  loadAuthState,
  validatePasswordComplexity,
  verifyCriticalActionCredentials,
} from '../src/store/authService.js';
import { ErpProvider, useErp } from '../src/store/erpStore.js';
import { loadInitialDb } from '../src/store/persistence.js';

describe('sistema zerado, segurança PBKDF2 (YURIKNARF), auditoria imprimível e logo monocromática', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('inicia com banco de dados completamente zerado e sem alertas falsos por padrão', () => {
    localStorage.setItem('franciele_erp_v1', JSON.stringify({ v: 5, pedidos: [{ id: 'stale-demo' }] }));
    localStorage.setItem('franciele_erp_auth_v1', JSON.stringify({ users: [{ login: 'franciele' }] }));
    const db = loadInitialDb();
    expect(db.clientes).toHaveLength(0);
    expect(db.veiculos).toHaveLength(0);
    expect(db.materiais).toHaveLength(0);
    expect(db.lotes).toHaveLength(0);
    expect(db.pedidos).toHaveLength(0);
    expect(db.financeiro).toHaveLength(0);
    expect(db.compras).toHaveLength(0);
    expect(db.anomalias).toHaveLength(0);
    expect(db.audit).toHaveLength(0);
    expect(computeAlerts(db)).toHaveLength(0);
    expect(db.config.empresa).toBe('Rondotanques Adesivos');
    expect(db.config.cnpj).toBe('54.539.323/0001-87');
  });

  it('provisiona YURIKNARF como primeiro ADM com hash PBKDF2 criptográfico, valida ações críticas e permite troca de senha', async () => {
    const auth = createInitialAuthState();
    expect(DEFAULT_ADMIN_LOGIN).toBe('yuriknarf');
    expect(auth.users).toHaveLength(1);
    const adm = auth.users[0];
    expect(adm?.login).toBe('yuriknarf');
    expect(adm?.nome).toBe('YURIKNARF');
    expect(adm?.perfil).toBe('admin');
    expect(adm?.passHash.startsWith('pbkdf2_10000$')).toBe(true);
    expect(JSON.stringify(auth)).not.toContain('*159753');

    // loadAuthState em localStorage vazio também carrega YURIKNARF provisionado
    const loaded = loadAuthState();
    expect(loaded.users).toHaveLength(1);
    expect(loaded.users[0]?.login).toBe('yuriknarf');

    // Autentica YURIKNARF (case-insensitive) tanto via WebCrypto quanto via fallback PBKDF2 síncrono
    const okLogin = await authenticateUser(auth, 'YURIKNARF', '*159753');
    expect(okLogin.ok).toBe(true);
    if (okLogin.ok) {
      expect(okLogin.user.perfil).toBe('admin');
      expect(okLogin.usedMaster).toBe(false);
    }

    const origCrypto = globalThis.crypto;
    vi.stubGlobal('crypto', undefined);
    const okFallback = await authenticateUser(auth, 'yuriknarf', '*159753');
    expect(okFallback.ok).toBe(true);
    vi.stubGlobal('crypto', origCrypto);

    // Verifica autorização para ações críticas
    const critBad = await verifyCriticalActionCredentials(auth, 'YURIKNARF', 'errada');
    expect(critBad.ok).toBe(false);
    const critOk = await verifyCriticalActionCredentials(auth, 'YURIKNARF', '*159753');
    expect(critOk.ok).toBe(true);

    // Validação de alta complexidade e troca de senha
    expect(validatePasswordComplexity('12345').ok).toBe(false);
    expect(validatePasswordComplexity('123456').ok).toBe(false);
    expect(validatePasswordComplexity('abcdef').ok).toBe(false);
    expect(validatePasswordComplexity('*159753').ok).toBe(true);
    expect(validatePasswordComplexity('Rondo@2026').ok).toBe(true);

    if (!adm) return;
    const changed = await changeUserPassword(auth, adm.id, 'Rondo@2026');
    expect(changed.ok).toBe(true);
    if (changed.ok) {
      expect((await authenticateUser(changed.state, 'YURIKNARF', '*159753')).ok).toBe(false);
      expect((await authenticateUser(changed.state, 'YURIKNARF', 'Rondo@2026')).ok).toBe(true);
    }
  });

  it('gera logomarca monocromática centralizada em orçamentos, garantias, relatórios e impressão individual de auditoria', () => {
    const logoSvg = buildMonochromeLogoSvgHtml();
    expect(logoSvg).toContain('RONDOTANQUES');
    expect(logoSvg).toContain('DO LADO DE QUEM TRANSPORTA O BRASIL.');
    expect(sanitizeDocHtml(logoSvg)).toContain('RONDOTANQUES');

    const db = createBlankDb();
    seedDemoDb(db, 'YURIKNARF');
    const order = db.pedidos[0];
    const client = db.clientes[0];
    const fin = db.financeiro[0];
    expect(order && client && fin).toBeTruthy();
    if (!order || !client || !fin) return;

    const proposal = buildProposalHtml(db, order.id, 'YURIKNARF');
    const workOrder = buildWorkOrderHtml(db, order.id, 'YURIKNARF');
    const warranty = buildDeliveryWarrantyHtml(db, order.id, 'YURIKNARF');
    const statement = buildClientStatementHtml(db, client.id, 'YURIKNARF');
    const receipt = buildReceiptHtml(db, fin.id, 'YURIKNARF');
    const report = buildReportHtml('Relatório Teste', 'Subtítulo', ['Col A'], [['Val A']], undefined, 'YURIKNARF', db);

    for (const html of [proposal, workOrder, warranty, statement, receipt, report]) {
      expect(html).toContain('a4-watermark');
      expect(html).toContain('RONDOTANQUES');
    }

    const auditEntry = appendAudit(db, 'CANCELAR', 'pedido', order.codigo, 'Motivo de auditoria detalhado', 'YURIKNARF', Date.now(), {
      refId: order.id,
      motivo: 'Autorizado por YURIKNARF',
    });
    const auditHtml = buildAuditEntryReportHtml(db, auditEntry, 'YURIKNARF');
    expect(auditHtml).toContain('a4-watermark');
    expect(auditHtml).toContain('RONDOTANQUES');
    expect(auditHtml).toContain(auditEntry.hash);
    expect(auditHtml).toContain(auditEntry.prev);
    expect(auditHtml).toContain('Autorizado por YURIKNARF');
    expect(auditHtml).toContain(`#${auditEntry.n}`);

    // Log sem metadados extras + trilha adulterada + relatório sem db (fallback banner)
    const plainEntry = appendAudit(db, 'LOGIN', 'usuario', 'USR-0001', '<script>alert(1)</script>', 'YURIKNARF');
    plainEntry.hash = 'tampered-hash';
    const brokenHtml = buildAuditEntryReportHtml(db, plainEntry, 'YURIKNARF');
    expect(brokenHtml).toContain('Falha detectada');
    expect(brokenHtml).not.toContain('Metadados adicionais');
    expect(brokenHtml).toContain('&lt;script&gt;');

    const minimalReport = buildReportHtml('Resumo', 'Sub', ['Item'], [['Linha']], ['Total'], 'YURIKNARF');
    expect(minimalReport).toContain('Emitido por YURIKNARF');
    expect(buildProposalHtml(db, 'id-inexistente', 'YURIKNARF')).toContain('não encontrado');
    expect(buildWorkOrderHtml(db, 'id-inexistente', 'YURIKNARF')).toContain('não encontrado');
    expect(buildDeliveryWarrantyHtml(db, 'id-inexistente', 'YURIKNARF')).toContain('não encontrado');
    expect(buildReceiptHtml(db, 'id-inexistente', 'YURIKNARF')).toContain('não encontrado');
    expect(buildClientStatementHtml(db, 'id-inexistente', 'YURIKNARF')).toContain('não encontrado');

    // Sanitização rigorosa por allowlist em PrintPreviewModal
    const dirty = sanitizeDocHtml('<p onclick="alert(1)" style="color:red;background:url(javascript:alert(2))">Ok</p><svg><foreignObject><script>evil()</script></foreignObject></svg><img src="   javascript:alert(1)">');
    expect(dirty).not.toContain('onclick');
    expect(dirty).not.toContain('javascript:');
    expect(dirty).not.toContain('foreignObject');
  });

  it('impede enumeração de perfil em ações críticas, respeita bloqueio e valida snapshot/backup', async () => {
    const auth = createInitialAuthState();
    const withOp = await verifyCriticalActionCredentials(auth, '', 'errada');
    expect(withOp.ok).toBe(false);
    const missingUser = await verifyCriticalActionCredentials(auth, 'naoexiste', 'Senha@123');
    expect(missingUser.ok).toBe(false);

    // Operador válido com role restrito também incrementa tentativa/falha sem vazar antes da senha
    const withUserState = await import('../src/store/authService.js').then((m) =>
      m.createManagedUser(auth, { nome: 'Op Patio', login: 'op1', perfil: 'operador', senha: 'Op@Password1' }),
    );
    expect(withUserState.ok).toBe(true);
    if (withUserState.ok) {
      const deniedRole = await verifyCriticalActionCredentials(withUserState.state, 'op1', 'Op@Password1', ['admin']);
      expect(deniedRole.ok).toBe(false);
      expect(Object.keys(deniedRole.state.failedAttempts)).toContain('crit_op1');

      const badPwd = await verifyCriticalActionCredentials(withUserState.state, 'op1', 'WrongPass!', ['operador']);
      expect(badPwd.ok).toBe(false);
    }

    // parseBackupEnvelope rejeita itens inválidos nas coleções e normaliza empresas legadas
    const { parseBackupEnvelope } = await import('../src/store/persistence.js');
    const badBackup = parseBackupEnvelope(JSON.stringify({ state: { ...createBlankDb(), pedidos: [null] } }));
    expect(badBackup.ok).toBe(false);
    const legacyDb = createBlankDb();
    const restCfg = Object.fromEntries(
      Object.entries(legacyDb.config).filter(([k]) => !['banco', 'agencia', 'conta', 'pixChave', 'pixTitular'].includes(k)),
    );
    const legacyState = {
      ...legacyDb,
      config: {
        ...restCfg,
        empresa: 'Franciele Adesivos',
        cnpj: '03.955.746/0001-47',
        fone: '',
        email: '',
      },
    };
    const okLegacy = parseBackupEnvelope(JSON.stringify({ state: legacyState }));
    expect(okLegacy.ok).toBe(true);
    if (okLegacy.ok) {
      expect(okLegacy.db.config.empresa).toBe('Rondotanques Adesivos');
      expect(okLegacy.db.config.pixChave).toBe('54.539.323/0001-87');
    }

    // Logo & documentos resilientes a entradas numéricas inválidas / objetos extras
    expect(buildMonochromeLogoSvgHtml({ maxWidthPx: Number.NaN, opacity: Number.NaN })).toContain('max-width:310px');
    const db = createBlankDb();
    const nanEntry = appendAudit(db, 'SISTEMA', 'config', 'REF', 'Teste timestamp inválido', 'YURIKNARF');
    nanEntry.ts = Number.NaN;
    expect(buildAuditEntryReportHtml(db, nanEntry, 'YURIKNARF')).toContain('RELATÓRIO INDIVIDUAL');
  });

  it('bloqueia operações privilegiadas na camada store quando autenticado como operador e cobre atualização de ativo/anexo inexistente', async () => {
    const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) =>
      React.createElement(ErpProvider, null, children);
    const { result } = renderHook(() => useErp(), { wrapper });

    // Administrador cria ativo e atualiza o mesmo ativo via saveAsset({ id })
    await act(async () => {
      await result.current.resetDemo(true);
      result.current.saveAsset({
        nome: 'Soprador Industrial',
        tipo: 'ferramenta',
        marca: 'Makita',
        modelo: 'HG6530',
        serie: 'SN-1',
        local: 'Bancada 1',
        valorCents: 65_000,
        aquisicao: '2026-01-10',
        fornecedorId: '',
        proxManutencao: '2027-01-10',
      });
    });
    const createdAsset = result.current.db.ativos.find((a) => a.nome === 'Soprador Industrial');
    expect(createdAsset).toBeDefined();
    if (createdAsset) {
      act(() => {
        result.current.saveAsset({
          id: createdAsset.id,
          nome: 'Soprador Industrial Atualizado',
          tipo: createdAsset.tipo,
          marca: createdAsset.marca,
          modelo: createdAsset.modelo,
          serie: createdAsset.serie,
          local: 'Bancada 2',
          valorCents: createdAsset.valorCents,
          aquisicao: createdAsset.aquisicao,
          fornecedorId: createdAsset.fornecedorId,
          proxManutencao: createdAsset.proxManutencao,
        });
      });
      expect(result.current.db.ativos.find((a) => a.id === createdAsset.id)?.nome).toBe('Soprador Industrial Atualizado');
    }

    // Anexo em pedido inexistente retorna 0 com notificação
    const attachZero = await act(async () =>
      result.current.addOrderAttachments('pedido-inexistente', [new File(['conteudo'], 'teste.txt', { type: 'text/plain' })]),
    );
    expect(attachZero).toBe(0);

    // Loga como admin YURIKNARF, cria operador e autentica como operador para validar travas RBAC
    await act(async () => {
      await result.current.login('YURIKNARF', '*159753');
      await result.current.addUser({ nome: 'Operador Restrito', login: 'oprest', perfil: 'operador', senha: 'OpPass@2026' });
      result.current.logout();
      await result.current.login('oprest', 'OpPass@2026');
    });
    expect(result.current.user.perfil).toBe('operador');

    const orderId = result.current.db.pedidos[0]?.id ?? 'p1';
    const vehicleId = result.current.db.veiculos[0]?.id ?? 'v1';
    const finId = result.current.db.financeiro.find((f) => !f.pago)?.id ?? 'f1';
    const paidId = result.current.db.financeiro.find((f) => f.pago)?.id ?? 'f2';

    await act(async () => {
      result.current.revive(orderId);
      expect(result.current.cancel(orderId, 'Tentativa sem permissão')).toBe(false);
      expect(result.current.reopen(orderId, 'Tentativa sem permissão')).toBe(false);
      result.current.settleFin(finId, '2026-12-06', 'PIX');
      result.current.reverseFin(paidId);
      result.current.cancelFin(finId, 'Sem permissão');
      expect(result.current.deleteVehicle(vehicleId).ok).toBe(false);
      expect(result.current.transferVehicle(vehicleId, result.current.db.clientes[0]?.id ?? 'c1')).toBe(false);
      result.current.updateConfig({ perda: 99 });
      expect(result.current.importBackupJson('{}')).toBe(false);
      await result.current.resetDemo(false);
      result.current.toggleUserStatus('usr-admin-yuriknarf', false);
      const addRes = await result.current.addUser({ nome: 'Fake Admin', login: 'fakeadm', perfil: 'admin', senha: 'Fake@Password1' });
      expect(addRes.ok).toBe(false);
      const otherPwd = await result.current.updateUserPassword('usr-admin-yuriknarf', 'Nova@Senha123');
      expect(otherPwd.ok).toBe(false);
      // Própria senha do operador pode ser atualizada se atender complexidade
      const weakSelf = await result.current.updateUserPassword(result.current.user.id, '123');
      expect(weakSelf.ok).toBe(false);
      const okSelf = await result.current.updateUserPassword(result.current.user.id, 'OpNova@2027');
      expect(okSelf.ok).toBe(true);
      const badLogin = await result.current.login('oprest', 'SenhaInvalida!');
      expect(badLogin.ok).toBe(false);
      const badAuth = await result.current.authorizeAction('oprest', 'OpNova@2027', 'Ação bloqueada', ['admin']);
      expect(badAuth.ok).toBe(false);
    });
  }, 15_000);
});
