import { formatBrl } from './money.js';
import type { ErpDatabase, Order, Vehicle } from './types.js';
import { appendAudit } from './workflow.js';

export function reassignOrderItemVehicle(
  order: Order,
  itemId: string,
  targetVehicle: Vehicle | null,
  conjuntoParte?: string,
): Order {
  const nextItems = order.itens.map((item) => {
    if (item.id !== itemId) return item;
    const rest: typeof item = { ...item };
    delete rest.veiculoId;
    delete rest.veiculoPlaca;
    delete rest.conjuntoParte;
    if (!targetVehicle) {
      const cleanPart = conjuntoParte?.trim();
      return cleanPart ? { ...rest, conjuntoParte: cleanPart } : rest;
    }
    const resolvedPart = conjuntoParte?.trim() || targetVehicle.tipo;
    return {
      ...rest,
      veiculoId: targetVehicle.id,
      veiculoPlaca: targetVehicle.placa,
      ...(resolvedPart ? { conjuntoParte: resolvedPart } : {}),
    };
  });
  return { ...order, itens: nextItems };
}

export function deleteVehicleInDb(
  db: ErpDatabase,
  vehicleId: string,
  user = 'Sistema',
  ts = Date.now(),
): { ok: true; mode: 'deleted' | 'inactivated' } | { ok: false; error: string } {
  const idx = db.veiculos.findIndex((v) => v.id === vehicleId);
  const v = idx >= 0 ? db.veiculos[idx] : undefined;
  if (!v) {
    return { ok: false, error: 'Veículo não encontrado.' };
  }
  const hasLinkedOrders = db.pedidos.some(
    (o) => o.veiculoIds.includes(vehicleId) || o.itens.some((it) => it.veiculoId === vehicleId),
  );
  if (hasLinkedOrders) {
    v.inativo = true;
    appendAudit(
      db,
      'INATIVAR',
      'veiculos',
      v.codigo,
      `Placa ${v.placa} marcada como inativa (possui histórico em pedidos)`,
      user,
      ts,
    );
    return { ok: true, mode: 'inactivated' };
  }
  db.veiculos.splice(idx, 1);
  appendAudit(db, 'EXCLUIR', 'veiculos', v.codigo, `Placa ${v.placa} excluída do cadastro`, user, ts);
  return { ok: true, mode: 'deleted' };
}

export function transferVehicleOwner(
  db: ErpDatabase,
  vehicleId: string,
  newClientId: string,
  user = 'Sistema',
  ts = Date.now(),
): boolean {
  const v = db.veiculos.find((x) => x.id === vehicleId);
  const client = db.clientes.find((c) => c.id === newClientId);
  if (!v || !client) return false;
  v.clienteId = newClientId;
  appendAudit(
    db,
    'TRANSFERIR',
    'veiculos',
    v.codigo,
    `Placa ${v.placa} vinculada a ${client.nome} (${formatBrl(0).slice(0, 0)}cadastro)`,
    user,
    ts,
  );
  return true;
}
