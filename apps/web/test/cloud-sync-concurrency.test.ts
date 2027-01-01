import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../src/components/layout/AppShell.js';
import { hasValidAppendOnlyAuditPrefix } from '../src/domain/audit.js';
import { createBlankDb } from '../src/domain/seed.js';
import type { AuditEntry, Client, ErpDatabase, FinancialEntry, Order } from '../src/domain/types.js';
import { mergeErpDatabases } from '../src/store/cloudMerge.js';
import {
  cloudPull,
  cloudPushDb,
  getCloudDirty,
  MAX_CLOUD_PUSH_RETRIES,
  setCloudDirty,
  setCloudToken,
} from '../src/store/cloudSync.js';
import { ErpProvider, useErp, type ErpContextValue } from '../src/store/erpStore.js';

function makeClient(id: string, codigo: string, nome: string, criado: number): Client {
  return {
    id,
    codigo,
    tipo: 'PJ',
    nome,
    doc: '11222333000181',
    fone: '69999990000',
    email: '',
    cidade: 'Vilhena/RO',
    endereco: 'BR-364',
    criado,
  };
}

function makeOrder(id: string, codigo: string, clienteId: string, criado: number, extra: Partial<Order> = {}): Order {
  return {
    id,
    codigo,
    clienteId,
    veiculoIds: [],
    itens: [],
    desconto: 0,
    freteCents: 0,
    condicao: 'avista',
    prazoDias: 5,
    validade: '2026-12-31',
    entregaTipo: 'retirada',
    prioridade: 'normal',
    obs: '',
    fase: 'orcamento',
    prodEtapa: 0,
    enviado: false,
    criado,
    vendedor: 'Equipe',
    retrabalhos: 0,
    historico: [{ ts: criado, fase: 'orcamento', acao: 'Criado', user: 'Equipe', tipo: '' }],
    consumos: [],
    inspecoes: [],
    ...extra,
  };
}

function makePayment(
  id: string,
  codigo: string,
  criado: number,
  extra: Partial<FinancialEntry> = {},
): FinancialEntry {
  return {
    id,
    codigo,
    tipo: 'receber',
    descricao: `Pagamento ${codigo}`,
    categoria: 'Serviços',
    valorCents: 15_000,
    vencimento: '2026-12-30',
    pago: false,
    criado,
    ...extra,
  };
}

function makeAudit(id: string, n: number, ts: number, user: string, hash: string, prev: string): AuditEntry {
  return {
    id,
    n,
    ts,
    user,
    acao: 'CRIAR',
    entidade: 'cliente',
    ref: id,
    detalhe: `Registro por ${user}`,
    prev,
    hash,
    extra: null,
  };
}

function loginResponse(db: ErpDatabase, rev: number): Response {
  const now = Date.now();
  return new Response(
    JSON.stringify({
      ok: true,
      token: 'cloud-tok.sig',
      usedMaster: false,
      rev,
      activeRev: rev,
      updatedAt: now,
      actor: {
        id: 'usr-admin-yuriknarf',
        codigo: 'USR-0001',
        login: 'yuriknarf',
        nome: 'YURIKNARF',
        perfil: 'admin',
        ativo: true,
        ultimoAcesso: now,
        senhaAtualizadaEm: now,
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
          ultimoAcesso: now,
          senhaAtualizadaEm: now,
          recoveryKeyIssuedAt: null,
        },
      ],
      db,
    }),
    { status: 200 },
  );
}

function CaptureCtx({ onReady }: { onReady: (ctx: ErpContextValue) => void }) {
  const ctx = useErp();
  onReady(ctx);
  return null;
}

describe('cloudMerge — concorrência determinística para 3 usuários', () => {
  it('preserva clientes, pedidos e pagamentos inseridos simultaneamente por 3 usuários', () => {
    const userIphone = createBlankDb();
    userIphone.seq = { cli: 2, orc: 10, fin: 5 };
    userIphone.clientes.push(makeClient('cli-iphone', 'CLI-0002', 'Cliente iPhone', 1000));
    userIphone.pedidos.push(makeOrder('ord-iphone', 'ORC-0010', 'cli-iphone', 1100));
    userIphone.financeiro.push(makePayment('fin-iphone', 'FIN-0005', 1200));

    const userIpad = createBlankDb();
    userIpad.seq = { cli: 4, orc: 8, fin: 9 };
    userIpad.clientes.push(makeClient('cli-ipad', 'CLI-0004', 'Cliente iPad', 1300));
    userIpad.pedidos.push(makeOrder('ord-ipad', 'ORC-0008', 'cli-ipad', 1400));
    userIpad.financeiro.push(makePayment('fin-ipad', 'FIN-0009', 1500));

    const userWindows = createBlankDb();
    userWindows.seq = { cli: 3, orc: 12, fin: 7 };
    userWindows.clientes.push(makeClient('cli-win', 'CLI-0003', 'Cliente Windows', 1600));
    userWindows.pedidos.push(makeOrder('ord-win', 'ORC-0012', 'cli-win', 1700));
    userWindows.financeiro.push(makePayment('fin-win', 'FIN-0007', 1800));

    const step1 = mergeErpDatabases(userIphone, userIpad);
    const merged = mergeErpDatabases(step1, userWindows);

    expect(merged.clientes.map((c) => c.id)).toEqual(['cli-iphone', 'cli-ipad', 'cli-win']);
    expect(merged.pedidos.map((o) => o.id)).toEqual(['ord-iphone', 'ord-ipad', 'ord-win']);
    expect(merged.financeiro.map((f) => f.id)).toEqual(['fin-iphone', 'fin-ipad', 'fin-win']);
    expect(merged.seq.cli).toBe(4);
    expect(merged.seq.orc).toBe(12);
    expect(merged.seq.fin).toBe(9);
  });

  it('vence o timestamp estritamente mais recente ao editar o mesmo pedido e usa local em empate', () => {
    const remoteNewer = createBlankDb();
    remoteNewer.pedidos.push(
      makeOrder('ord-shared', 'ORC-0001', 'cli-1', 1000, {
        fase: 'producao',
        aprovadoEm: 5000,
        obs: 'Aprovado no iPad',
      }),
    );
    remoteNewer.financeiro.push(
      makePayment('fin-shared', 'FIN-0001', 1000, {
        pago: true,
        pagoEm: '2026-12-20',
      }),
    );

    const localOlder = createBlankDb();
    localOlder.pedidos.push(
      makeOrder('ord-shared', 'ORC-0001', 'cli-1', 1000, {
        fase: 'orcamento',
        obs: 'Edição antiga no iPhone',
        historico: [{ ts: 2000, fase: 'orcamento', acao: 'Orçamento atualizado', user: 'iPhone', tipo: '' }],
      }),
    );
    localOlder.financeiro.push(
      makePayment('fin-shared', 'FIN-0001', 1000, {
        pago: false,
        pagoEm: null,
      }),
    );

    const mergedRemoteWins = mergeErpDatabases(remoteNewer, localOlder);
    expect(mergedRemoteWins.pedidos[0]?.fase).toBe('producao');
    expect(mergedRemoteWins.pedidos[0]?.obs).toBe('Aprovado no iPad');
    expect(mergedRemoteWins.financeiro[0]?.pago).toBe(true);

    // Local mais recente via historico vence remoto mais antigo
    const localNewer = createBlankDb();
    localNewer.pedidos.push(
      makeOrder('ord-shared', 'ORC-0001', 'cli-1', 1000, {
        fase: 'concluido',
        concluidoEm: 9000,
        obs: 'Concluído no Windows',
      }),
    );
    const mergedLocalWins = mergeErpDatabases(remoteNewer, localNewer);
    expect(mergedLocalWins.pedidos[0]?.fase).toBe('concluido');
    expect(mergedLocalWins.pedidos[0]?.obs).toBe('Concluído no Windows');

    // Empate favorece edição local pendente
    const remoteTie = createBlankDb();
    remoteTie.pedidos.push(makeOrder('ord-tie', 'ORC-0002', 'cli-1', 3000, { obs: 'Remoto' }));
    const localTie = createBlankDb();
    localTie.pedidos.push(makeOrder('ord-tie', 'ORC-0002', 'cli-1', 3000, { obs: 'Local' }));
    const mergedTie = mergeErpDatabases(remoteTie, localTie);
    expect(mergedTie.pedidos[0]?.obs).toBe('Local');
  });

  it('preserva todas as entradas de auditoria de 3 usuários sem deduplicação indevida ou mutação de hash/prev', () => {
    const shared = makeAudit('aud-base', 1, 1000, 'Admin', 'h-base', 'GENESIS');
    const audIphone = makeAudit('aud-iphone', 2, 2000, 'iPhone', 'h-iphone', 'h-base');
    const audIpad = makeAudit('aud-ipad', 2, 2000, 'iPad', 'h-ipad', 'h-base');
    const audWin = makeAudit('aud-win', 3, 2500, 'Windows', 'h-win', 'h-ipad');

    const dbA = createBlankDb();
    dbA.audit = [shared, audIphone];

    const dbB = createBlankDb();
    dbB.audit = [shared, audIpad];

    const dbC = createBlankDb();
    dbC.audit = [shared, audWin];

    const merged = mergeErpDatabases(mergeErpDatabases(dbA, dbB), dbC);

    expect(merged.audit).toHaveLength(4);
    expect(merged.audit.map((a) => a.id)).toEqual(['aud-base', 'aud-ipad', 'aud-iphone', 'aud-win']);
    expect(merged.audit.find((a) => a.id === 'aud-iphone')?.hash).toBe('h-iphone');
    expect(merged.audit.find((a) => a.id === 'aud-iphone')?.prev).toBe('h-base');
    expect(merged.audit.find((a) => a.id === 'aud-ipad')?.hash).toBe('h-ipad');
    expect(merged.audit.find((a) => a.id === 'aud-win')?.prev).toBe('h-ipad');
    expect(hasValidAppendOnlyAuditPrefix([shared], merged.audit)).toBe(true);
  });
});

describe('cloudSync — dirty flag persistida e timeout de rede', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('persiste e limpa a flag suja em rondotanques_cloud_dirty_v1 e expõe MAX_CLOUD_PUSH_RETRIES = 4', () => {
    expect(MAX_CLOUD_PUSH_RETRIES).toBe(4);
    expect(getCloudDirty()).toBe(false);
    setCloudDirty(true);
    expect(localStorage.getItem('rondotanques_cloud_dirty_v1')).toBe('1');
    expect(getCloudDirty()).toBe(true);
    setCloudDirty(false);
    expect(localStorage.getItem('rondotanques_cloud_dirty_v1')).toBeNull();
    expect(getCloudDirty()).toBe(false);
  });

  it('aborta cloudPull e cloudPushDb via timeout quando a rede móvel trava', async () => {
    vi.useFakeTimers();
    setCloudToken('tok.sig');
    globalThis.fetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal) {
          signal.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }
      });
    });

    const pullPromise = cloudPull(0);
    await vi.advanceTimersByTimeAsync(12_000);
    const pullRes = await pullPromise;
    expect(pullRes.ok).toBe(false);
    if (!pullRes.ok) {
      expect(pullRes.unavailable).toBe(true);
    }

    const pushPromise = cloudPushDb(0, createBlankDb());
    await vi.advanceTimersByTimeAsync(12_000);
    const pushRes = await pushPromise;
    expect(pushRes.ok).toBe(false);
    if (!pushRes.ok) {
      expect(pushRes.unavailable).toBe(true);
    }
  });
});

describe('ErpProvider + AppShell — retry 409 sem perda, pull com dirty flag e pill honesto', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('tenta 4x em conflito 409 sem descartar edição local e só limpa dirty quando o push retorna 200', async () => {
    const remoteDb = createBlankDb();
    remoteDb.clientes.push(makeClient('cli-remote', 'CLI-0001', 'Remoto SP', 1000));

    let pushAttempts = 0;
    let forceConflict = true;

    globalThis.fetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'POST') {
        const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { action?: string };
        if (body.action === 'login') {
          return Promise.resolve(loginResponse(remoteDb, 2));
        }
        if (body.action === 'push') {
          pushAttempts += 1;
          if (forceConflict) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  ok: false,
                  code: 'CONFLICT',
                  rev: 2 + pushAttempts,
                  activeRev: 2 + pushAttempts,
                  updatedAt: Date.now(),
                  users: [],
                  db: remoteDb,
                }),
                { status: 409 },
              ),
            );
          }
          return Promise.resolve(
            new Response(
              JSON.stringify({ ok: true, rev: 10, activeRev: 10, updatedAt: Date.now() }),
              { status: 200 },
            ),
          );
        }
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            ok: true,
            changed: true,
            rev: 7,
            activeRev: 7,
            updatedAt: Date.now(),
            users: [],
            db: remoteDb,
          }),
          { status: 200 },
        ),
      );
    });

    let latest!: ErpContextValue;
    render(
      React.createElement(
        ErpProvider,
        null,
        React.createElement(CaptureCtx, {
          onReady: (ctx: ErpContextValue) => {
            latest = ctx;
          },
        }),
        React.createElement(AppShell, {
          activeTab: 'overview',
          onSelectTab: () => undefined,
          onOpenSearch: () => undefined,
          onNewQuote: () => undefined,
          children: React.createElement('div', null, 'Conteúdo'),
        }),
      ),
    );

    await act(async () => {
      const loginRes = await latest.login('yuriknarf', '*159753');
      expect(loginRes.ok).toBe(true);
    });

    act(() => {
      latest.saveClient({
        nome: 'Cliente Local Insubstituível',
        doc: '22333444000199',
        fone: '69999990002',
        email: 'local@teste.com',
        cidade: 'Vilhena/RO',
        endereco: 'Rua 1',
        tipo: 'PJ',
      });
    });

    expect(getCloudDirty()).toBe(true);
    expect(screen.getByRole('button', { name: /Status de sincronização: Pendente/i })).toBeInTheDocument();

    // Aguarda debounce + 4 tentativas de 409 com backoff jittered
    await waitFor(
      () => {
        expect(pushAttempts).toBeGreaterThanOrEqual(MAX_CLOUD_PUSH_RETRIES);
        expect(latest.syncStatus).toBe('offline');
      },
      { timeout: 4000 },
    );

    // Edição local sobrevive e flag suja permanece ligada
    expect(getCloudDirty()).toBe(true);
    expect(latest.db.clientes.some((c) => c.nome === 'Cliente Local Insubstituível')).toBe(true);
    expect(latest.db.clientes.some((c) => c.id === 'cli-remote')).toBe(true);

    // Agora servidor aceita: syncNow faz merge (não clobbera local!), faz push e limpa dirty
    const attemptsBeforeRetry = pushAttempts;
    forceConflict = false;
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /Status de sincronização:/i }));
    });

    await waitFor(() => {
      expect(pushAttempts).toBeGreaterThanOrEqual(attemptsBeforeRetry + 1);
      expect(pushAttempts).toBeGreaterThanOrEqual(MAX_CLOUD_PUSH_RETRIES + 1);
      expect(getCloudDirty()).toBe(false);
      expect(latest.syncStatus).toBe('synced');
      expect(latest.db.clientes.some((c) => c.nome === 'Cliente Local Insubstituível')).toBe(true);
      expect(screen.getByRole('button', { name: /Status de sincronização: Nuvem · r10/i })).toBeInTheDocument();
    });
  });
});
