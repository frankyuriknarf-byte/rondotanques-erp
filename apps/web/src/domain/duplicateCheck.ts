import type { ErpDatabase } from './types.js';

export interface DuplicateNfMatch {
  origem: 'lote' | 'compra' | 'pedido';
  refId: string;
  refCodigo: string;
  nfRegistrada: string;
  chaveRegistrada?: string;
  detalhe: string;
}

export function normalizeNfNumber(raw: string | undefined | null): string {
  if (!raw) return '';
  const cleaned = raw.trim().toUpperCase().replace(/^NF[-:\s#]*/i, '');
  const digits = cleaned.replace(/\D/g, '');
  if (digits.length > 0 && digits.length <= 15) {
    const stripped = digits.replace(/^0+/, '');
    return stripped;
  }
  return cleaned.replace(/\s+/g, '');
}

export function normalizeAccessKey(raw: string | undefined | null): string {
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  return digits.length === 44 || digits.length === 50 ? digits : '';
}

export function findDuplicateNf(
  db: ErpDatabase,
  nfRaw: string | undefined | null,
  opts?: {
    chaveNfe?: string | undefined;
    scope?: 'entrada' | 'saida' | undefined;
    materialId?: string | undefined;
    fornecedorId?: string | undefined;
    ignoreCompraId?: string | undefined;
    excludeLotId?: string | undefined;
    excludePurchaseId?: string | undefined;
    excludeOrderId?: string | undefined;
  },
): DuplicateNfMatch | null {
  const normNf = normalizeNfNumber(nfRaw);
  const normChave = normalizeAccessKey(opts?.chaveNfe);
  if (!normNf && !normChave) return null;
  const scope = opts?.scope;
  const checkEntrada = scope !== 'saida';
  const checkSaida = scope !== 'entrada';
  const sameIssuer = (a: string | undefined, b: string | undefined): boolean =>
    !opts?.fornecedorId || !a || !b || a === b;

  for (const lot of checkEntrada ? db.lotes : []) {
    if (opts?.excludeLotId && lot.id === opts.excludeLotId) continue;
    if (opts?.ignoreCompraId && lot.compraId === opts.ignoreCompraId) continue;
    if (opts?.materialId && lot.materialId !== opts.materialId) continue;
    if (!sameIssuer(opts?.fornecedorId, lot.fornecedorId)) continue;
    const lotNf = normalizeNfNumber(lot.nf);
    const lotKey = normalizeAccessKey(lot.chaveNfe);
    const nfMatch = Boolean(normNf && lotNf && normNf === lotNf);
    const keyMatch = Boolean(normChave && lotKey && normChave === lotKey);
    if (nfMatch || keyMatch) {
      const mat = db.materiais.find((m) => m.id === lot.materialId);
      return {
        origem: 'lote',
        refId: lot.id,
        refCodigo: lot.lote,
        nfRegistrada: lot.nf,
        ...(lot.chaveNfe ? { chaveRegistrada: lot.chaveNfe } : {}),
        detalhe: `Lote ${lot.lote} (${mat?.nome ?? 'Material'}) já usa a nota ${lot.nf || lot.chaveNfe || ''}`,
      };
    }
  }

  for (const compra of checkEntrada ? db.compras : []) {
    if (opts?.excludePurchaseId && compra.id === opts.excludePurchaseId) continue;
    if (compra.status === 'cancelado') continue;
    if (!sameIssuer(opts?.fornecedorId, compra.fornecedorId)) continue;
    const compraNf = normalizeNfNumber(compra.nf);
    const compraKey = normalizeAccessKey(compra.anexoNf?.chaveAcesso);
    const nfMatch = Boolean(normNf && compraNf && normNf === compraNf);
    const keyMatch = Boolean(normChave && compraKey && normChave === compraKey);
    if (nfMatch || keyMatch) {
      return {
        origem: 'compra',
        refId: compra.id,
        refCodigo: compra.codigo,
        nfRegistrada: compra.nf,
        ...(compra.anexoNf?.chaveAcesso ? { chaveRegistrada: compra.anexoNf.chaveAcesso } : {}),
        detalhe: `Compra ${compra.codigo} já possui a nota fiscal ${compra.nf}`,
      };
    }
  }

  for (const ord of checkSaida ? db.pedidos : []) {
    if (opts?.excludeOrderId && ord.id === opts.excludeOrderId) continue;
    if (!ord.nf || ord.fase === 'cancelado') continue;
    const ordNf = normalizeNfNumber(ord.nf.numero);
    const ordKey = normalizeAccessKey(ord.nf.chave);
    const nfMatch = Boolean(normNf && ordNf && normNf === ordNf);
    const keyMatch = Boolean(normChave && ordKey && normChave === ordKey);
    if (nfMatch || keyMatch) {
      return {
        origem: 'pedido',
        refId: ord.id,
        refCodigo: ord.ov || ord.codigo,
        nfRegistrada: ord.nf.numero,
        ...(ord.nf.chave ? { chaveRegistrada: ord.nf.chave } : {}),
        detalhe: `Pedido ${ord.ov || ord.codigo} já possui a nota fiscal ${ord.nf.numero}`,
      };
    }
  }

  return null;
}

export function findDuplicatePlate(
  db: ErpDatabase,
  plates: readonly string[],
  excludeVehicleId?: string,
): { plate: string; vehicleCodigo: string; clienteNome: string } | null {
  const normalizedTargets = new Set(
    plates.map((p) => p.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')).filter((p) => p.length >= 7),
  );
  if (normalizedTargets.size === 0) return null;

  for (const veh of db.veiculos) {
    if (excludeVehicleId && veh.id === excludeVehicleId) continue;
    if (veh.inativo) continue;
    const vehPlates = [veh.placa, ...(veh.placasAdicionais ?? [])]
      .map((p) => p.trim().toUpperCase().replace(/[^A-Z0-9]/g, ''))
      .filter(Boolean);
    for (const vp of vehPlates) {
      if (normalizedTargets.has(vp)) {
        const cli = db.clientes.find((c) => c.id === veh.clienteId);
        return {
          plate: vp,
          vehicleCodigo: veh.codigo,
          clienteNome: cli?.nome ?? 'Cliente',
        };
      }
    }
  }
  return null;
}
