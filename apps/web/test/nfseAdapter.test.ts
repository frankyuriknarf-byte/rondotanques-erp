import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  NFSE_API_UNCONFIGURED_MESSAGE,
  buildNfseDpsApiPayload,
  buildNfseDpsDraft,
  buildPurchaseNfSummary,
  emitNfseViaApiAdapter,
  isNfseApiConfigured,
} from '../src/domain/nfse.js';
import { createBlankDb } from '../src/domain/seed.js';
import type { Order, PurchaseOrder } from '../src/domain/types.js';

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'ord-42',
    codigo: 'ORC-00042',
    ov: 'OV-00042',
    rastreio: 'RF-2612-0042',
    clienteId: 'cli-1',
    veiculoIds: [],
    itens: [],
    desconto: 0,
    freteCents: 0,
    condicao: 'avista',
    prazoDias: 2,
    prazo: '2026-12-20',
    validade: '2026-12-25',
    entregaTipo: 'retirada',
    prioridade: 'normal',
    obs: '',
    fase: 'concluido',
    prodEtapa: 2,
    enviado: false,
    retrabalhos: 0,
    inspecoes: [],
    vendedor: 'Admin',
    criado: Date.now(),
    consumos: [],
    historico: [],
    totalCents: 50_000,
    ...overrides,
  };
}

function makeDps() {
  const db = createBlankDb();
  db.clientes.push({
    id: 'cli-1',
    codigo: 'CLI-0001',
    nome: 'Transportadora Rondo Ltda',
    tipo: 'PJ',
    doc: '11.222.333/0001-81',
    fone: '',
    email: '',
    cidade: 'Vilhena/RO',
    endereco: '',
    criado: Date.now(),
  });
  return buildNfseDpsDraft(makeOrder(), db);
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('emitNfseViaApiAdapter e buildPurchaseNfSummary', () => {
  it('retorna erro honesto de não configurado quando API URL está ausente ou vazia', async () => {
    vi.stubEnv('VITE_NFSE_API_URL', '');
    const dps = makeDps();

    expect(isNfseApiConfigured()).toBe(false);
    expect(isNfseApiConfigured({ apiUrl: '   ' })).toBe(false);

    const resEnv = await emitNfseViaApiAdapter(dps);
    expect(resEnv).toEqual({
      ok: false,
      configured: false,
      error: NFSE_API_UNCONFIGURED_MESSAGE,
    });

    const resExplicit = await emitNfseViaApiAdapter(dps, { apiUrl: '   ' });
    expect(resExplicit.ok).toBe(false);
    expect(resExplicit.configured).toBe(false);
    expect(resExplicit.error).toContain('VITE_NFSE_API_URL');
    expect(resExplicit.error).toContain('nfse.gov.br');
  });

  it('rejeita URL HTTP não-localhost, protocolo inválido e credenciais embutidas', async () => {
    const dps = makeDps();
    const fetchMock = vi.fn<typeof fetch>();

    const httpRemote = await emitNfseViaApiAdapter(dps, {
      apiUrl: 'http://api.exemplo.com/nfse',
      fetchImpl: fetchMock,
    });
    expect(httpRemote.ok).toBe(false);
    expect(httpRemote.configured).toBe(true);
    expect(httpRemote.error).toMatch(/HTTPS/i);

    const invalidProto = await emitNfseViaApiAdapter(dps, {
      apiUrl: 'ftp://api.exemplo.com/nfse',
      fetchImpl: fetchMock,
    });
    expect(invalidProto.ok).toBe(false);
    expect(invalidProto.error).toMatch(/HTTPS/i);

    const withCreds = await emitNfseViaApiAdapter(dps, {
      apiUrl: 'https://user:pass@api.exemplo.com/nfse',
      fetchImpl: fetchMock,
    });
    expect(withCreds.ok).toBe(false);
    expect(withCreds.error).toMatch(/credenciais/i);

    const malformed = await emitNfseViaApiAdapter(dps, {
      apiUrl: 'not-a-valid-url',
      fetchImpl: fetchMock,
    });
    expect(malformed.ok).toBe(false);
    expect(malformed.error).toMatch(/inválida/i);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('envia payload JSON DPS e retorna dados reais em resposta 200 autorizada', async () => {
    const dps = makeDps();
    const expectedPayload = buildNfseDpsApiPayload(dps);
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          numero: '20260000123',
          chave: '11261254539323000187550010000001231000000123456789',
          protocolo: 'PROT-9988',
          pdfUrl: 'https://api.exemplo.com/nfse/20260000123.pdf',
          xmlUrl: 'http://inseguro.exemplo.com/ignorado.xml',
          message: 'Autorizada',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const res = await emitNfseViaApiAdapter(dps, {
      apiUrl: 'https://api.exemplo.com/nfse',
      fetchImpl: fetchMock,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0] ?? [];
    expect(calledUrl).toBe('https://api.exemplo.com/nfse');
    expect(calledInit?.method).toBe('POST');
    expect(calledInit?.credentials).toBe('omit');
    expect(typeof calledInit?.body).toBe('string');
    const sentBody = typeof calledInit?.body === 'string' ? calledInit.body : '';
    expect(JSON.parse(sentBody)).toEqual(expectedPayload);

    expect(res).toEqual({
      ok: true,
      configured: true,
      status: 200,
      numero: '20260000123',
      chave: '11261254539323000187550010000001231000000123456789',
      protocolo: 'PROT-9988',
      pdfUrl: 'https://api.exemplo.com/nfse/20260000123.pdf',
      message: 'Autorizada',
    });
  });

  it('permite HTTP apenas em localhost e recusa resposta 200 sem número nem chave', async () => {
    const dps = makeDps();
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ status: 'pendente' }), { status: 200 }),
    );

    const res = await emitNfseViaApiAdapter(dps, {
      apiUrl: 'http://localhost:8787/nfse',
      fetchImpl: fetchMock,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.ok).toBe(false);
    expect(res.configured).toBe(true);
    expect(res.status).toBe(200);
    expect(res.error).toMatch(/não retornou número nem chave/i);
  });

  it('trata erro HTTP e falha de rede honestamente sem lançar exceção', async () => {
    const dps = makeDps();
    const httpErrFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Certificado A1 expirado' }), { status: 422 }),
    );

    const errRes = await emitNfseViaApiAdapter(dps, {
      apiUrl: 'https://api.exemplo.com/nfse',
      fetchImpl: httpErrFetch,
    });
    expect(errRes).toEqual({
      ok: false,
      configured: true,
      status: 422,
      error: 'Certificado A1 expirado',
    });

    const fallbackErrFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('gateway error', { status: 502 }),
    );
    const err502 = await emitNfseViaApiAdapter(dps, {
      apiUrl: 'https://api.exemplo.com/nfse',
      fetchImpl: fallbackErrFetch,
    });
    expect(err502.ok).toBe(false);
    expect(err502.status).toBe(502);
    expect(err502.error).toContain('502');

    const netFetch = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
    const netRes = await emitNfseViaApiAdapter(dps, {
      apiUrl: 'https://api.exemplo.com/nfse',
      fetchImpl: netFetch,
    });
    expect(netRes.ok).toBe(false);
    expect(netRes.configured).toBe(true);
    expect(netRes.error).toMatch(/rede/i);
  });

  it('monta resumo textual de ordem de compra com buildPurchaseNfSummary', () => {
    const po: PurchaseOrder = {
      id: 'oc-9',
      codigo: 'OC-00009',
      fornecedorId: 'forn-1',
      status: 'aberto',
      criado: Date.now(),
      previsao: '2026-12-31',
      prazoPgto: 28,
      nf: '',
      itens: [
        {
          tipo: 'insumo',
          materialId: 'mat-1',
          descricao: 'Bobina Faixa Refletiva Amarela 50m',
          qtd: 2,
          unidade: 'bob',
          custoUnitCents: 45_000,
        },
      ],
    };

    const summary = buildPurchaseNfSummary(po, 'Fornecedor Alfa Ltda');
    expect(summary).toContain('SEM VALOR FISCAL');
    expect(summary).toContain('OC-00009');
    expect(summary).toContain('Fornecedor Alfa Ltda');
    expect(summary).toContain('Bobina Faixa Refletiva Amarela 50m');
    expect(summary).toMatch(/R\$\s*900,00/);
    expect(summary).toContain('nfse.gov.br');
    expect(summary).toContain('Pendente');

    const receivedSummary = buildPurchaseNfSummary(
      { ...po, status: 'recebido', nf: '14892', totalRecebidoCents: 91_500, itens: [] },
      '   ',
    );
    expect(receivedSummary).toContain('Fornecedor não identificado');
    expect(receivedSummary).toContain('Recebido');
    expect(receivedSummary).toContain('14892');
    expect(receivedSummary).toMatch(/R\$\s*915,00/);
  });
});
