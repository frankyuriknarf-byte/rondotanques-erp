import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDb } from '../src/domain/seed.js';
import { ErpProvider, useErp, type ErpContextValue } from '../src/store/erpStore.js';

function CaptureCtx({ onReady }: { onReady: (ctx: ErpContextValue) => void }) {
  const ctx = useErp();
  onReady(ctx);
  return null;
}

describe('Fase P0 — Integração ErpProvider + Cloud Sync (login, push, 409 merge, pull, 401 revoke)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('sincroniza login, push, resolução de conflito 409 sem perda, pull de outro aparelho e revogação 401', async () => {
    const remoteDb = createBlankDb();
    remoteDb.clientes.push({
      id: 'cli-remote-1',
      codigo: 'CLI-0001',
      nome: 'Transportadora Remota',
      doc: '11222333000181',
      fone: '69999990001',
      email: 'remoto@teste.com',
      cidade: 'Vilhena/RO',
      endereco: 'Av. Brasil, 100',
      tipo: 'PJ',
      criado: Date.now(),
    });

    let pushCount = 0;
    let pullMode: 'changed' | 'revoked' | 'offline' = 'changed';

    globalThis.fetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'POST') {
        const rawBody = typeof init?.body === 'string' ? init.body : '{}';
        const body = JSON.parse(rawBody) as { action?: string };
        if (body.action === 'login') {
          return Promise.resolve(new Response(
            JSON.stringify({
              ok: true,
              token: 'cloud-tok.sig',
              usedMaster: false,
              rev: 2,
              updatedAt: Date.now(),
              actor: {
                id: 'usr-admin-yuriknarf',
                codigo: 'USR-0001',
                login: 'yuriknarf',
                nome: 'YURIKNARF',
                perfil: 'admin',
                ativo: true,
                ultimoAcesso: Date.now(),
                senhaAtualizadaEm: Date.now(),
                recoveryKeyIssuedAt: null,
              },
              users: [
                {
                  id: 'usr-admin-yuriknarf',
                  codigo: 'USR-0001',
                  login: 'yuriknarf',
                  nome: 'YURIKNARF',
                  perfil: 'admin',
                  ativo: true,
                  ultimoAcesso: Date.now(),
                  senhaAtualizadaEm: Date.now(),
                  recoveryKeyIssuedAt: null,
                },
              ],
              db: remoteDb,
            }),
            { status: 200 },
          ));
        }
        if (body.action === 'push') {
          pushCount += 1;
          if (pushCount === 1) {
            return Promise.resolve(new Response(
              JSON.stringify({
                ok: false,
                code: 'CONFLICT',
                rev: 3,
                updatedAt: Date.now(),
                users: [],
                db: remoteDb,
              }),
              { status: 409 },
            ));
          }
          return Promise.resolve(new Response(
            JSON.stringify({ ok: true, rev: 4, updatedAt: Date.now() }),
            { status: 200 },
          ));
        }
        if (body.action === 'sync_users') {
          return Promise.resolve(new Response(
            JSON.stringify({ ok: true, rev: 5, updatedAt: Date.now(), users: [] }),
            { status: 200 },
          ));
        }
      }

      if (pullMode === 'revoked') {
        return Promise.resolve(new Response(
          JSON.stringify({ ok: false, code: 'SESSION_REVOKED', error: 'Sessão revogada.' }),
          { status: 401 },
        ));
      }
      if (pullMode === 'offline') {
        return Promise.resolve(new Response('', { status: 503 }));
      }
      return Promise.resolve(new Response(
        JSON.stringify({
          ok: true,
          changed: true,
          rev: 5,
          updatedAt: Date.now(),
          updatedBy: 'yuriknarf',
          users: [],
          db: remoteDb,
        }),
        { status: 200 },
      ));
    });

    let latest!: ErpContextValue;
    render(
      <ErpProvider>
        <CaptureCtx
          onReady={(ctx) => {
            latest = ctx;
          }}
        />
      </ErpProvider>,
    );

    // 1. Login via nuvem hidrata base remota
    let loginRes = false;
    await act(async () => {
      const r = await latest.login('yuriknarf', '*159753');
      loginRes = r.ok;
    });
    expect(loginRes).toBe(true);
    await waitFor(() => {
      expect(latest.isAuthenticated).toBe(true);
      expect(latest.db.clientes.some((c) => c.id === 'cli-remote-1')).toBe(true);
    });

    // 2. Mutação dispara push -> 409 Conflict -> merge sem perda -> retry push OK
    await act(async () => {
      latest.saveClient({
        nome: 'Cliente Local Dispositivo A',
        doc: '22333444000199',
        fone: '69999990002',
        email: 'local@teste.com',
        cidade: 'Vilhena/RO',
        endereco: 'Rua 1',
        tipo: 'PJ',
      });
      await new Promise((r) => setTimeout(r, 450));
    });
    await waitFor(() => {
      expect(pushCount).toBeGreaterThanOrEqual(2);
      expect(latest.db.clientes.some((c) => c.id === 'cli-remote-1')).toBe(true);
      expect(latest.db.clientes.some((c) => c.nome === 'Cliente Local Dispositivo A')).toBe(true);
    });

    // 2b. Importar backup JSON v6 sincroniza com a nuvem e gerir usuários chama sync_users
    await act(async () => {
      const backupJson = JSON.stringify({
        app: 'rondotanques-adesivos-erp',
        v: 6,
        exportado: new Date().toISOString(),
        state: latest.db,
      });
      expect(latest.importBackupJson(backupJson)).toBe(true);
      const created = await latest.addUser({
        nome: 'Operador Teste',
        login: 'opteste',
        senha: 'OpPassword#2026',
        perfil: 'operador',
      });
      expect(created.ok).toBe(true);
      if (created.ok) {
        const opId = created.user.id;
        await latest.updateUserPassword(opId, 'OpPassword#2027');
        await latest.regenerateRecoveryKey(opId);
        latest.toggleUserStatus(opId, false);
        latest.toggleUserStatus(opId, true);
      }
      // Rejeita backup inválido
      expect(latest.importBackupJson('{bad json')).toBe(false);
    });

    // 3. Pull offline (503) marca status offline honesto
    pullMode = 'offline';
    await act(async () => {
      await latest.syncNow();
    });
    expect(latest.syncStatus).toBe('offline');

    // 4. Pull 401 SESSION_REVOKED encerra sessão no dispositivo
    pullMode = 'revoked';
    await act(async () => {
      await latest.syncNow();
    });
    await waitFor(() => {
      expect(latest.isAuthenticated).toBe(false);
    });

    // 5. syncNow sem token testa probe de reconexão à nuvem (401 e falha de rede)
    await act(async () => {
      await latest.syncNow();
    });
    globalThis.fetch = vi.fn(() => Promise.reject(new Error('offline')));
    await act(async () => {
      await latest.syncNow();
    });
    expect(latest.syncStatus).toBe('offline');
  });
});
