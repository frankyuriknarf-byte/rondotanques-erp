import { appendAudit } from './audit.js';
import { uid } from './dates.js';
import { round2 } from './money.js';
import type { ErpDatabase } from './types.js';

export type ManagedEntityType = 'material' | 'lote' | 'cliente' | 'veiculo' | 'fornecedor' | 'produto';

export interface InactivateOrDeleteInput {
  entityType: ManagedEntityType;
  id: string;
  motivo: string;
  mode: 'inactivate' | 'hard_delete';
  user?: string;
  ts?: number;
}

export type InactivateOrDeleteResult =
  | { ok: true; appliedMode: 'inactivate' | 'hard_delete'; codigo: string; label: string }
  | { ok: false; error: string };

/**
 * Verifica se o registro possui histórico operacional, financeiro ou de estoque vinculado.
 * Quando há histórico, apenas a inativação opaca não-destrutiva é permitida para preservar a contabilidade.
 */
export function hasEntityHistory(db: ErpDatabase, entityType: ManagedEntityType, id: string): boolean {
  if (entityType === 'material') {
    const usedInOrder = db.pedidos.some(
      (p) =>
        p.consumos.some((c) => c.materialId === id) ||
        p.itens.some((it) => it.composicaoAvulsa?.some((s) => s.materialId === id)),
    );
    const usedInMov = db.movEstoque.some((m) => m.materialId === id && m.tipo === 'consumo');
    const usedInPurchase = db.compras.some((c) => c.itens.some((it) => it.materialId === id));
    const usedInProduct = db.produtos.some(
      (p) => p.materialId === id || p.composicao?.some((s) => s.materialId === id),
    );
    const usedInDeficit = db.deficits.some((d) => d.materialId === id);
    return usedInOrder || usedInMov || usedInPurchase || usedInProduct || usedInDeficit;
  }
  if (entityType === 'lote') {
    const lot = db.lotes.find((l) => l.id === id);
    const usedInOrder = db.pedidos.some((p) => p.consumos.some((c) => c.loteId === id));
    const usedInMov = db.movEstoque.some((m) => m.loteId === id && m.tipo === 'consumo');
    const usedInDeficit = db.deficits.some((d) => d.reconciliacoes.some((r) => r.lotId === id));
    return Boolean(lot?.compraId) || usedInOrder || usedInMov || usedInDeficit;
  }
  if (entityType === 'cliente') {
    return (
      db.pedidos.some((p) => p.clienteId === id) ||
      db.financeiro.some((f) => f.clienteId === id) ||
      db.veiculos.some((v) => v.clienteId === id)
    );
  }
  if (entityType === 'veiculo') {
    return db.pedidos.some(
      (p) => p.veiculoIds.includes(id) || p.itens.some((it) => it.veiculoId === id),
    );
  }
  if (entityType === 'fornecedor') {
    return (
      db.lotes.some((l) => l.fornecedorId === id) ||
      db.compras.some((c) => c.fornecedorId === id) ||
      db.financeiro.some((f) => f.fornecedorId === id)
    );
  }
  return db.pedidos.some((p) => p.itens.some((it) => it.produtoId === id));
}

export function inactivateOrDeleteEntity(
  db: ErpDatabase,
  input: InactivateOrDeleteInput,
): InactivateOrDeleteResult {
  const motivo = input.motivo.trim();
  const user = input.user ?? 'Sistema';
  const ts = input.ts ?? Date.now();

  if (motivo.length < 3) {
    return {
      ok: false,
      error: 'Informe o motivo / observação detalhada da exclusão ou inativação (mín. 3 caracteres).',
    };
  }

  const linked = hasEntityHistory(db, input.entityType, input.id);
  if (input.mode === 'hard_delete' && linked) {
    return {
      ok: false,
      error:
        'Este registro possui histórico vinculado (OS, financeiro ou movimentações). Use a inativação opaca com motivo para preservar a contabilidade.',
    };
  }

  if (input.entityType === 'material') {
    const idx = db.materiais.findIndex((m) => m.id === input.id);
    const mat = idx >= 0 ? db.materiais[idx] : undefined;
    if (!mat) return { ok: false, error: 'Material não encontrado.' };

    if (input.mode === 'hard_delete') {
      db.lotes = db.lotes.filter((l) => l.materialId !== mat.id);
      db.movEstoque = db.movEstoque.filter((m) => m.materialId !== mat.id);
      db.materiais.splice(idx, 1);
      appendAudit(db, 'EXCLUIR', 'material', mat.codigo, `${mat.nome} removido definitivamente · Motivo: ${motivo}`, user, ts, {
        refId: mat.id,
        motivo,
      });
      return { ok: true, appliedMode: 'hard_delete', codigo: mat.codigo, label: mat.nome };
    }

    mat.inativo = true;
    mat.inativadoEm = ts;
    mat.inativadoPor = user;
    mat.motivoInativacao = motivo;

    let discardedTotal = 0;
    for (const lot of db.lotes) {
      if (lot.materialId !== mat.id) continue;
      if (lot.qtd > 0) {
        const before = lot.qtd;
        discardedTotal = round2(discardedTotal + before);
        lot.qtd = 0;
        lot.status = 'esgotado';
        db.movEstoque.push({
          id: uid(),
          ts,
          tipo: 'ajuste',
          origem: 'manual',
          loteId: lot.id,
          lote: lot.lote,
          materialId: mat.id,
          qtd: -before,
          valorCents: Math.round(before * lot.custoCents),
          saldoAntes: before,
          saldoDepois: 0,
          ref: mat.codigo,
          obs: `Inativação/baixa de saldo restante: ${motivo}`,
          user,
        });
      }
      lot.inativo = true;
      lot.inativadoEm = ts;
      lot.inativadoPor = user;
      lot.motivoInativacao = motivo;
    }

    appendAudit(
      db,
      'INATIVAR',
      'material',
      mat.codigo,
      `${mat.nome} inativado (saldo restante baixado: ${discardedTotal} ${mat.unidade}; histórico financeiro preservado) · Motivo: ${motivo}`,
      user,
      ts,
      { refId: mat.id, motivo, saldoBaixado: discardedTotal },
    );
    return { ok: true, appliedMode: 'inactivate', codigo: mat.codigo, label: mat.nome };
  }

  if (input.entityType === 'lote') {
    const idx = db.lotes.findIndex((l) => l.id === input.id);
    const lot = idx >= 0 ? db.lotes[idx] : undefined;
    if (!lot) return { ok: false, error: 'Lote não encontrado.' };

    if (input.mode === 'hard_delete') {
      db.movEstoque = db.movEstoque.filter((m) => m.loteId !== lot.id);
      db.lotes.splice(idx, 1);
      appendAudit(db, 'EXCLUIR', 'lote', lot.lote, `Lote ${lot.lote} removido definitivamente · Motivo: ${motivo}`, user, ts, {
        refId: lot.id,
        motivo,
      });
      return { ok: true, appliedMode: 'hard_delete', codigo: lot.lote, label: lot.lote };
    }

    const before = lot.qtd;
    if (before > 0) {
      lot.qtd = 0;
      lot.status = 'esgotado';
      db.movEstoque.push({
        id: uid(),
        ts,
        tipo: 'ajuste',
        origem: 'manual',
        loteId: lot.id,
        lote: lot.lote,
        materialId: lot.materialId,
        qtd: -before,
        valorCents: Math.round(before * lot.custoCents),
        saldoAntes: before,
        saldoDepois: 0,
        ref: lot.lote,
        obs: `Inativação/baixa de lote: ${motivo}`,
        user,
      });
    }
    lot.inativo = true;
    lot.inativadoEm = ts;
    lot.inativadoPor = user;
    lot.motivoInativacao = motivo;

    appendAudit(
      db,
      'INATIVAR',
      'lote',
      lot.lote,
      `Lote ${lot.lote} inativado (saldo restante baixado: ${before}) · Motivo: ${motivo}`,
      user,
      ts,
      { refId: lot.id, motivo, saldoBaixado: before },
    );
    return { ok: true, appliedMode: 'inactivate', codigo: lot.lote, label: lot.lote };
  }

  if (input.entityType === 'cliente') {
    const idx = db.clientes.findIndex((c) => c.id === input.id);
    const cli = idx >= 0 ? db.clientes[idx] : undefined;
    if (!cli) return { ok: false, error: 'Cliente não encontrado.' };

    if (input.mode === 'hard_delete') {
      db.clientes.splice(idx, 1);
      appendAudit(db, 'EXCLUIR', 'cliente', cli.codigo, `${cli.nome} removido definitivamente · Motivo: ${motivo}`, user, ts, {
        refId: cli.id,
        motivo,
      });
      return { ok: true, appliedMode: 'hard_delete', codigo: cli.codigo, label: cli.nome };
    }

    cli.inativo = true;
    cli.inativadoEm = ts;
    cli.inativadoPor = user;
    cli.motivoInativacao = motivo;
    appendAudit(db, 'INATIVAR', 'cliente', cli.codigo, `${cli.nome} inativado · Motivo: ${motivo}`, user, ts, {
      refId: cli.id,
      motivo,
    });
    return { ok: true, appliedMode: 'inactivate', codigo: cli.codigo, label: cli.nome };
  }

  if (input.entityType === 'veiculo') {
    const idx = db.veiculos.findIndex((v) => v.id === input.id);
    const veh = idx >= 0 ? db.veiculos[idx] : undefined;
    if (!veh) return { ok: false, error: 'Veículo não encontrado.' };

    if (input.mode === 'hard_delete') {
      db.veiculos.splice(idx, 1);
      appendAudit(db, 'EXCLUIR', 'veiculo', veh.codigo, `Veículo ${veh.placa} removido definitivamente · Motivo: ${motivo}`, user, ts, {
        refId: veh.id,
        motivo,
      });
      return { ok: true, appliedMode: 'hard_delete', codigo: veh.codigo, label: veh.placa };
    }

    veh.inativo = true;
    veh.inativadoEm = ts;
    veh.inativadoPor = user;
    veh.motivoInativacao = motivo;
    appendAudit(db, 'INATIVAR', 'veiculo', veh.codigo, `Veículo ${veh.placa} inativado · Motivo: ${motivo}`, user, ts, {
      refId: veh.id,
      motivo,
    });
    return { ok: true, appliedMode: 'inactivate', codigo: veh.codigo, label: veh.placa };
  }

  if (input.entityType === 'fornecedor') {
    const idx = db.fornecedores.findIndex((f) => f.id === input.id);
    const forn = idx >= 0 ? db.fornecedores[idx] : undefined;
    if (!forn) return { ok: false, error: 'Fornecedor não encontrado.' };

    if (input.mode === 'hard_delete') {
      db.fornecedores.splice(idx, 1);
      appendAudit(db, 'EXCLUIR', 'fornecedor', forn.codigo, `${forn.nome} removido definitivamente · Motivo: ${motivo}`, user, ts, {
        refId: forn.id,
        motivo,
      });
      return { ok: true, appliedMode: 'hard_delete', codigo: forn.codigo, label: forn.nome };
    }

    forn.inativo = true;
    forn.inativadoEm = ts;
    forn.inativadoPor = user;
    forn.motivoInativacao = motivo;
    appendAudit(db, 'INATIVAR', 'fornecedor', forn.codigo, `${forn.nome} inativado · Motivo: ${motivo}`, user, ts, {
      refId: forn.id,
      motivo,
    });
    return { ok: true, appliedMode: 'inactivate', codigo: forn.codigo, label: forn.nome };
  }

  const idx = db.produtos.findIndex((p) => p.id === input.id);
  const prod = idx >= 0 ? db.produtos[idx] : undefined;
  if (!prod) return { ok: false, error: 'Serviço não encontrado.' };

  if (input.mode === 'hard_delete') {
    db.produtos.splice(idx, 1);
    appendAudit(db, 'EXCLUIR', 'produto', prod.codigo, `${prod.nome} removido definitivamente · Motivo: ${motivo}`, user, ts, {
      refId: prod.id,
      motivo,
    });
    return { ok: true, appliedMode: 'hard_delete', codigo: prod.codigo, label: prod.nome };
  }

  prod.inativo = true;
  prod.inativadoEm = ts;
  prod.inativadoPor = user;
  prod.motivoInativacao = motivo;
  appendAudit(db, 'INATIVAR', 'produto', prod.codigo, `${prod.nome} inativado · Motivo: ${motivo}`, user, ts, {
    refId: prod.id,
    motivo,
  });
  return { ok: true, appliedMode: 'inactivate', codigo: prod.codigo, label: prod.nome };
}
