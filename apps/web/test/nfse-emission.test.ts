import { describe, expect, it } from 'vitest';
import {
  NFSE_PORTAL_URL,
  buildNfseDpsDraft,
  evaluateNfseEligibility,
  formatNfseClipboardSummary,
} from '../src/domain/nfse.js';
import { createBlankDb } from '../src/domain/seed.js';
import type { Order } from '../src/domain/types.js';

function makeOrder(overrides: Partial<Order>): Order {
  return {
    id: 'ord-1',
    codigo: 'ORC-00001',
    ov: 'OV-00001',
    rastreio: 'RF-2612-0001',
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
    fase: 'orcamento',
    prodEtapa: 0,
    enviado: false,
    retrabalhos: 0,
    inspecoes: [],
    vendedor: 'Admin',
    criado: Date.now(),
    consumos: [],
    historico: [],
    ...overrides,
  };
}

describe('Setor de Emissão de NFS-e (opcional, >= 2 etapas no último Kanban)', () => {
  it('bloqueia emissão enquanto o serviço está em orçamento ou execução inicial (< 2 etapas / fora do último Kanban)', () => {
    const orc = evaluateNfseEligibility(makeOrder({ fase: 'orcamento', prodEtapa: 0 }));
    expect(orc.eligible).toBe(false);
    expect(orc.completedStages).toBe(0);

    const exec = evaluateNfseEligibility(makeOrder({ fase: 'producao', prodEtapa: 1 }));
    expect(exec.eligible).toBe(false);
    expect(exec.completedStages).toBe(1);

    const canceled = evaluateNfseEligibility(makeOrder({ fase: 'cancelado', prodEtapa: 2 }));
    expect(canceled.eligible).toBe(false);
  });

  it('libera emissão opcional quando conclui >= 2 etapas e atinge o último Kanban (expedicao ou concluido)', () => {
    const exp = evaluateNfseEligibility(makeOrder({ fase: 'expedicao', prodEtapa: 2 }));
    expect(exp.eligible).toBe(true);
    expect(exp.completedStages).toBe(3);

    const done = evaluateNfseEligibility(makeOrder({ fase: 'concluido', prodEtapa: 2 }));
    expect(done.eligible).toBe(true);
    expect(done.completedStages).toBe(3);
  });

  it('monta resumo DPS formatado para o Portal Nacional nfse.gov.br', () => {
    const db = createBlankDb();
    db.clientes.push({
      id: 'cli-1',
      codigo: 'CLI-0001',
      nome: 'Cliente Teste Ltda',
      tipo: 'PJ',
      doc: '11.222.333/0001-81',
      fone: '',
      email: '',
      cidade: 'Vilhena/RO',
      endereco: '',
      criado: Date.now(),
    });
    const order = makeOrder({
      fase: 'concluido',
      prodEtapa: 2,
      totalCents: 35_000,
    });
    const dps = buildNfseDpsDraft(order, db);
    const text = formatNfseClipboardSummary(dps);

    expect(NFSE_PORTAL_URL).toContain('nfse.gov.br');
    expect(dps.valorServicosCents).toBe(35_000);
    expect(text).toContain('Cliente Teste Ltda');
    expect(text).toMatch(/R\$\s*350,00/);
    expect(text).toContain('nfse.gov.br');
  });
});
