import { describe, expect, it } from 'vitest';
import { createBlankDb } from '../src/domain/seed.js';
import { mergeErpDatabases } from '../src/store/cloudMerge.js';

describe('cloudMerge — sincronização multi-dispositivo sem perda', () => {
  it('preserva registros inseridos simultaneamente no iPhone e no Windows/iPad durante conflito 409', () => {
    const remote = createBlankDb();
    remote.seq.cli = 2;
    remote.clientes.push({
      id: 'cli-windows',
      codigo: 'CLI-0001',
      nome: 'Cliente Windows',
      tipo: 'PJ',
      doc: '11.222.333/0001-81',
      fone: '(69) 99999-0001',
      email: '',
      cidade: 'Vilhena/RO',
      endereco: '',
      criado: 1000,
    });

    const local = createBlankDb();
    local.seq.cli = 3;
    local.clientes.push({
      id: 'cli-iphone',
      codigo: 'CLI-0002',
      nome: 'Cliente iPhone',
      tipo: 'PF',
      doc: '',
      fone: '(69) 99999-0002',
      email: '',
      cidade: 'Vilhena/RO',
      endereco: '',
      criado: 2000,
    });

    const merged = mergeErpDatabases(remote, local);

    expect(merged.clientes.map((c) => c.id)).toEqual(['cli-windows', 'cli-iphone']);
    expect(merged.seq.cli).toBe(3);
  });
});
