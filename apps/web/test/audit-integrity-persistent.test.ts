import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appendAudit, hasValidAppendOnlyAuditPrefix, verifyAuditChain } from '../src/domain/audit.js';
import {
  AUDIT_CATEGORY_MAP,
  classifyAuditCategory,
  detectPersistentFraudPatterns,
  type AuditCategoryId,
} from '../src/domain/auditBlocks.js';
import { createBlankDb } from '../src/domain/seed.js';
import type { AuditEntry, ErpDatabase } from '../src/domain/types.js';
import { mergeErpDatabases } from '../src/store/cloudMerge.js';
import { ErpProvider } from '../src/store/erpStore.js';
import { STORAGE_KEY } from '../src/store/persistence.js';
import { AuditView } from '../src/views/AuditAndAlertsViews.js';

const BASE_TS = new Date(2026, 11, 10, 14, 0, 0).getTime(); // 2026-12-10 14:00 local

function buildSyncedForkDb(): ErpDatabase {
  const base = createBlankDb();
  for (let i = 0; i < 79; i++) {
    appendAudit(base, 'EDITAR', 'cliente', `CLI-${String(i + 1).padStart(4, '0')}`, `Atualização ${i + 1}`, 'Admin', BASE_TS + i * 1_000);
  }
  const remote: ErpDatabase = JSON.parse(JSON.stringify(base)) as ErpDatabase;
  const local: ErpDatabase = JSON.parse(JSON.stringify(base)) as ErpDatabase;

  const remote80 = appendAudit(remote, 'CRIAR', 'cliente', 'CLI-0080A', 'Cadastro no Windows', 'Admin', BASE_TS + 80_000);
  const local80 = appendAudit(local, 'CRIAR', 'veiculo', 'ABC1D23', 'Cadastro offline no iPhone', 'Gestor', BASE_TS + 81_000);

  // Também garante deduplicação de entrada idêntica com wrapper clonado
  remote.audit.push({ ...remote80 });
  local.audit.push({ ...remote80, id: 'dup-wrapper-id-ignored' });
  expect(remote80.n).toBe(80);
  expect(local80.n).toBe(80);

  return mergeErpDatabases(remote, local);
}

describe('verifyAuditChain & cloudMerge — adulteração vs divergência multi-dispositivo', () => {
  it('detecta adulteração genuína de hash como hash_mismatch (mesmo se houver fork #80)', () => {
    const clean = createBlankDb();
    appendAudit(clean, 'CRIAR', 'cliente', 'CLI-0001', 'Cadastro inicial', 'Admin', BASE_TS);
    appendAudit(clean, 'EDITAR', 'cliente', 'CLI-0001', 'Detalhe original', 'Admin', BASE_TS + 1_000);
    expect(verifyAuditChain(clean)).toEqual({ ok: true, count: 2 });

    const tampered = JSON.parse(JSON.stringify(clean)) as ErpDatabase;
    const second = tampered.audit[1];
    expect(second).toBeDefined();
    if (second) second.detalhe = 'Detalhe adulterado';

    const res = verifyAuditChain(tampered);
    expect(res.ok).toBe(false);
    expect(res.issueKind).toBe('hash_mismatch');
    expect(res.brokenAt).toBe(1);
    expect(res.message).toContain('Adulteração');

    // Mesmo combinado com fork de sincronização #80, hash_mismatch tem prioridade
    const forked = buildSyncedForkDb();
    const forkEntry = forked.audit[80];
    if (forkEntry) forkEntry.detalhe = 'Adulterado após merge';
    const forkTampered = verifyAuditChain(forked);
    expect(forkTampered.ok).toBe(false);
    expect(forkTampered.issueKind).toBe('hash_mismatch');
  });

  it('classifica #80 duplicado multi-dispositivo com hashes válidos como sync_branch e deduplica cópias idênticas', () => {
    const merged = buildSyncedForkDb();
    // 79 comuns + 2 entradas #80 distintas (cópia idêntica foi deduplicada)
    expect(merged.audit).toHaveLength(81);
    const seq80 = merged.audit.filter((e) => e.n === 80);
    expect(seq80).toHaveLength(2);
    expect(seq80[0]?.ref).toBe('CLI-0080A');
    expect(seq80[1]?.ref).toBe('ABC1D23');

    const res = verifyAuditChain(merged);
    expect(res.ok).toBe(false);
    expect(res.issueKind).toBe('sync_branch');
    expect(res.duplicateSequences).toEqual([80]);
    expect(res.message).toContain('#80');
    expect(res.message).toContain('íntegros');
  });

  it('classifica lacuna real sem fork como sequence_gap e mantém hasValidAppendOnlyAuditPrefix imutável', () => {
    const db = createBlankDb();
    appendAudit(db, 'CRIAR', 'cliente', 'CLI-1', 'Primeiro', 'Admin', BASE_TS);
    appendAudit(db, 'CRIAR', 'cliente', 'CLI-2', 'Segundo', 'Admin', BASE_TS + 1_000);
    appendAudit(db, 'CRIAR', 'cliente', 'CLI-3', 'Terceiro', 'Admin', BASE_TS + 2_000);

    const before = [...db.audit];
    const gapped = JSON.parse(JSON.stringify(db)) as ErpDatabase;
    gapped.audit.splice(1, 1);

    const res = verifyAuditChain(gapped);
    expect(res.ok).toBe(false);
    expect(res.issueKind).toBe('sequence_gap');
    expect(res.brokenAt).toBe(1);

    expect(hasValidAppendOnlyAuditPrefix(before, gapped.audit)).toBe(false);
    expect(hasValidAppendOnlyAuditPrefix(before.slice(0, 2), before)).toBe(true);
  });
});

describe('detectPersistentFraudPatterns & classifyAuditCategory', () => {
  it('detecta 3 tentativas financeiras em 60 min, 2 estornos em 24h, burlas e dinheiro sem comprovante', () => {
    const db = createBlankDb();
    // 3 ações sensíveis do mesmo usuário em 25 min
    appendAudit(db, 'CANCELAR', 'financeiro', 'FIN-1', 'Cancelado 1', 'Carlos', BASE_TS);
    appendAudit(db, 'ESTORNO', 'financeiro', 'FIN-2', 'Estorno 1', 'Carlos', BASE_TS + 10 * 60_000);
    appendAudit(db, 'AUTORIZACAO_SEGURA', 'seguranca', 'AUTH-1', 'Override manual', 'Carlos', BASE_TS + 25 * 60_000);
    // Segundo estorno em 24h
    appendAudit(db, 'ESTORNO', 'financeiro', 'FIN-3', 'Estorno 2', 'Carlos', BASE_TS + 3 * 60 * 60_000);
    // Bloqueio antifraude e 2 falhas de auth em 60 min
    appendAudit(db, 'AUDITORIA_PROTEGIDA', 'seguranca', 'AUDIT-LOCK', 'Tentativa bloqueada', 'Ana', BASE_TS + 5 * 60_000);
    appendAudit(db, 'LOGIN_FALHA', 'usuario', 'USR-2', 'Senha inválida', 'Ana', BASE_TS + 8 * 60_000);
    appendAudit(db, 'LOGIN_FALHA', 'usuario', 'USR-2', 'Senha inválida novamente', 'Ana', BASE_TS + 12 * 60_000);
    // Baixa em dinheiro sem comprovante vs com comprovante
    appendAudit(db, 'BAIXA', 'financeiro', 'FIN-CASH-1', 'R$ 300,00 · Dinheiro', 'Pedro', BASE_TS);
    appendAudit(db, 'BAIXA', 'financeiro', 'FIN-CASH-2', 'R$ 200,00 · Dinheiro', 'Lucia', BASE_TS, {
      comprovante: 'REC-001',
    });

    const patterns = detectPersistentFraudPatterns(db.audit);
    expect(patterns.some((p) => p.actor === 'Carlos' && p.windowLabel === '60 min' && p.count >= 3)).toBe(true);
    expect(patterns.some((p) => p.actor === 'Carlos' && p.windowLabel === '24 h' && p.severity === 'critico')).toBe(true);
    expect(patterns.some((p) => p.actor === 'Ana' && p.title.toLowerCase().includes('burla'))).toBe(true);
    expect(patterns.some((p) => p.actor === 'Ana' && p.windowLabel === '60 min' && p.count === 2)).toBe(true);
    expect(patterns.some((p) => p.actor === 'Pedro' && p.title.toLowerCase().includes('dinheiro'))).toBe(true);
    expect(patterns.some((p) => p.actor === 'Lucia')).toBe(false);
  });

  it('ignora trilha normal sem padrões suspeitos', () => {
    const db = createBlankDb();
    appendAudit(db, 'LOGIN', 'usuario', 'USR-1', 'Acesso iniciado', 'Admin', BASE_TS);
    appendAudit(db, 'CRIAR', 'cliente', 'CLI-1', 'Novo cliente', 'Admin', BASE_TS + 60_000);
    appendAudit(db, 'BAIXA', 'financeiro', 'FIN-1', 'R$ 500,00 · PIX · E2E:123', 'Admin', BASE_TS + 120_000);
    appendAudit(db, 'EDITAR', 'veiculo', 'ABC1D23', 'Placa atualizada', 'Admin', BASE_TS + 180_000);
    expect(detectPersistentFraudPatterns(db.audit)).toEqual([]);
  });

  it('classifica todas as categorias da trilha em AUDIT_CATEGORY_MAP', () => {
    const mk = (acao: string, entidade: string, detalhe = ''): AuditEntry => ({
      id: 'id',
      n: 1,
      ts: BASE_TS,
      user: 'Admin',
      acao,
      entidade,
      ref: 'REF-1',
      detalhe,
      prev: 'GENESIS',
      hash: '0000000000000000',
    });

    const expected: ReadonlyArray<readonly [AuditEntry, AuditCategoryId]> = [
      [mk('CRIAR', 'cliente'), 'cadastros'],
      [mk('EDITAR', 'veiculo'), 'veiculos'],
      [mk('LOGIN', 'usuario'), 'usuarios'],
      [mk('CANCELAR', 'pedido'), 'cancelamentos'],
      [mk('ESTORNO', 'financeiro'), 'estornos'],
      [mk('BAIXA', 'financeiro'), 'financeiro'],
      [mk('CONSUMO', 'estoque'), 'estoque'],
      [mk('BLOQUEIO_ACESSO', 'seguranca'), 'seguranca'],
      [mk('CIENTE', 'alerta'), 'alertas'],
      [mk('BACKUP', 'documento'), 'documentos'],
      [mk('CONFIG', 'sistema'), 'sistema'],
    ];

    expect(Object.keys(AUDIT_CATEGORY_MAP)).toHaveLength(11);
    for (const [entry, cat] of expected) {
      expect(classifyAuditCategory(entry)).toBe(cat);
    }
  });
});

describe('AuditView — banners honestos, padrões persistentes, categorias e filtros de período', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  function renderWithDb(db: ErpDatabase) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    return render(React.createElement(ErpProvider, null, React.createElement(AuditView)));
  }

  it('exibe banner âmbar para sync_branch (#80), esconde alerta persistente quando limpo e filtra por categoria e período', () => {
    const merged = buildSyncedForkDb();
    renderWithDb(merged);

    const banner = screen.getByTestId('audit-integrity-banner');
    expect(banner.getAttribute('data-issue-kind')).toBe('sync_branch');
    expect(banner.textContent).toContain('#80');
    expect(banner.textContent).not.toContain('adulteração de hash');
    expect(screen.queryByTestId('audit-persistent-alerts')).toBeNull();

    // Pílulas de categoria e período presentes
    for (const label of [
      'Todos',
      'Cadastros',
      'Veículos',
      'Usuários',
      'Cancelamentos',
      'Estornos',
      'Financeiro',
      'Estoque',
      'Segurança',
      'Alertas',
    ]) {
      expect(screen.getAllByRole('button', { name: label }).length).toBeGreaterThan(0);
    }

    // Filtra categoria Veículos -> exibe apenas ABC1D23
    fireEvent.click(screen.getByRole('button', { name: 'Veículos' }));
    expect(screen.getByText('ABC1D23')).toBeTruthy();
    expect(screen.queryByText('CLI-0080A')).toBeNull();

    // Volta para Todos e verifica filtro por período
    fireEvent.click(screen.getByRole('button', { name: 'Cadastros' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dia' }));
    const dayInput = screen.getByLabelText<HTMLInputElement>('Dia da auditoria');
    fireEvent.change(dayInput, { target: { value: '2026-12-10' } });
    expect(screen.getByText('CLI-0080A')).toBeTruthy();
    fireEvent.change(dayInput, { target: { value: '2020-01-01' } });
    expect(screen.getByText('Nenhum registro de auditoria encontrado.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Mês' }));
    expect(screen.getByLabelText('Mês da auditoria')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ano' }));
    expect(screen.getByLabelText('Ano da auditoria')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Período' }));
    expect(screen.getByLabelText('Data inicial da auditoria')).toBeTruthy();
    expect(screen.getByLabelText('Data final da auditoria')).toBeTruthy();
  });

  it('exibe banner vermelho em hash_mismatch e painel de Alertas de padrão persistente quando há risco real', () => {
    const db = createBlankDb();
    appendAudit(db, 'CANCELAR', 'financeiro', 'FIN-10', 'Cancelamento 1', 'Carlos', BASE_TS);
    appendAudit(db, 'ESTORNO', 'financeiro', 'FIN-11', 'Estorno 1', 'Carlos', BASE_TS + 5 * 60_000);
    appendAudit(db, 'ESTORNO', 'financeiro', 'FIN-12', 'Estorno 2', 'Carlos', BASE_TS + 15 * 60_000);
    const second = db.audit[1];
    if (second) second.detalhe = 'Adulterado!';

    renderWithDb(db);

    const banner = screen.getByTestId('audit-integrity-banner');
    expect(banner.getAttribute('data-issue-kind')).toBe('hash_mismatch');
    expect(banner.textContent).toContain('adulteração de hash');

    const persistentPanel = screen.getByTestId('audit-persistent-alerts');
    expect(persistentPanel.textContent).toContain('Alertas de padrão persistente');
    expect(persistentPanel.textContent).toContain('Carlos');
  });
});
