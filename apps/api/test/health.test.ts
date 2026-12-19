import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

describe('GET /health', () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  const start = async (): Promise<FastifyInstance> => {
    app = buildApp(loadConfig({ LOG_LEVEL: 'silent' }));
    await app.ready();
    return app;
  };

  it('responde 200 com status ok', async () => {
    const server = await start();

    const response = await server.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });

  it('não expõe detalhes internos no health check', async () => {
    const server = await start();

    const response = await server.inject({ method: 'GET', url: '/health' });

    expect(Object.keys(response.json<Record<string, unknown>>())).toEqual(['status']);
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('responde 404 em formato padronizado para rota inexistente', async () => {
    const server = await start();

    const response = await server.inject({ method: 'GET', url: '/nao-existe' });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      success: false,
      data: null,
      error: 'Recurso não encontrado',
    });
  });

  it('não vaza detalhes de erro interno ao cliente', async () => {
    const server = buildApp(loadConfig({ LOG_LEVEL: 'silent' }));
    app = server;
    server.get('/boom', () => {
      throw new Error('senha=123 caminho=C:/segredo');
    });
    await server.ready();

    const response = await server.inject({ method: 'GET', url: '/boom' });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({
      success: false,
      data: null,
      error: 'Erro interno do servidor',
    });
    expect(response.body).not.toContain('senha=123');
  });

  it('responde 400 padronizado quando o corpo JSON é inválido', async () => {
    const server = buildApp(loadConfig({ LOG_LEVEL: 'silent' }));
    app = server;
    server.post('/echo', (request) => request.body);
    await server.ready();

    const response = await server.inject({
      method: 'POST',
      url: '/echo',
      headers: { 'content-type': 'application/json' },
      payload: '{json quebrado',
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      success: false,
      data: null,
      error: 'Requisição inválida',
    });
  });

  it('recusa corpo acima do limite com 413 padronizado', async () => {
    const server = buildApp(loadConfig({ LOG_LEVEL: 'silent' }));
    app = server;
    server.post('/echo', (request) => request.body);
    await server.ready();

    const response = await server.inject({
      method: 'POST',
      url: '/echo',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ lixo: 'x'.repeat(1_100_000) }),
    });

    expect(response.statusCode).toBe(413);
    expect(response.json()).toEqual({
      success: false,
      data: null,
      error: 'Requisição inválida',
    });
  });

  it('padroniza erros de URL malformada (frameworkErrors)', async () => {
    const server = await start();

    const response = await server.inject({ method: 'GET', url: '/%ZZ' });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      success: false,
      data: null,
      error: 'Requisição inválida',
    });
  });

  it('trata como erro interno qualquer coisa lançada que não seja um Error', async () => {
    const server = buildApp(loadConfig({ LOG_LEVEL: 'silent' }));
    app = server;
    server.get('/lixo', () => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      throw 'texto solto com dados internos';
    });
    await server.ready();

    const response = await server.inject({ method: 'GET', url: '/lixo' });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({
      success: false,
      data: null,
      error: 'Erro interno do servidor',
    });
    expect(response.body).not.toContain('dados internos');
  });
});
