import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Plus, Sparkles, Trash2 } from 'lucide-react';
import { calcItem, calcOrderTotals } from '../../domain/calc.js';
import { UN_CURTA } from '../../domain/constants.js';
import { uid } from '../../domain/dates.js';
import { formatBrl, formatNum, parseDecimal, parseMoneyToCents } from '../../domain/money.js';
import type { Order, OrderItem, ServiceMaterialSpec } from '../../domain/types.js';
import { useErp } from '../../store/erpStore.js';
import { Modal } from '../ui/Overlays.js';

interface OrderSupplementModalProps {
  open: boolean;
  order: Order | null;
  onClose: () => void;
}

export const OrderSupplementModal: React.FC<OrderSupplementModalProps> = ({ open, order, onClose }) => {
  const { db, supplementOrder, notify } = useErp();

  const [items, setItems] = useState<OrderItem[]>([]);
  const [unitInputs, setUnitInputs] = useState<Record<string, string>>({});
  const [motivo, setMotivo] = useState('');
  const [selectedProdId, setSelectedProdId] = useState('');
  const [avulsoMatId, setAvulsoMatId] = useState('');
  const [avulsoMeters, setAvulsoMeters] = useState('1,00');

  const catalogProducts = useMemo(
    () => db.produtos.filter((p) => !p.inativo && p.codigo !== 'SRV-AVU'),
    [db.produtos],
  );
  const activeMaterials = useMemo(() => db.materiais.filter((m) => !m.inativo), [db.materiais]);

  useEffect(() => {
    if (!open || !order) return;
    setItems(order.itens.map((it) => ({ ...it })));
    setUnitInputs(
      Object.fromEntries(order.itens.map((it) => [it.id, formatNum(it.precoUnitCents / 100, 2)])),
    );
    setMotivo('');
    setSelectedProdId(catalogProducts[0]?.id ?? '');
    setAvulsoMatId(activeMaterials[0]?.id ?? '');
    setAvulsoMeters('1,00');
  }, [open, order, catalogProducts, activeMaterials]);

  const totals = useMemo(() => {
    if (!order) return null;
    const prevTotalCents = order.totalCents ?? calcOrderTotals(order, db).totalCents;
    const nextTotals = calcOrderTotals({ ...order, itens: items }, db);
    const paidCents = db.financeiro
      .filter((f) => f.ref === order.id && f.tipo === 'receber' && !f.cancelado && f.pago)
      .reduce((acc, f) => acc + f.valorCents, 0);
    return {
      prevTotalCents,
      newTotalCents: nextTotals.totalCents,
      deltaCents: nextTotals.totalCents - prevTotalCents,
      paidCents,
    };
  }, [order, items, db]);

  if (!order) return null;

  const isLocked = order.fase !== 'producao' || Boolean(order.postExecutionLockedAt);

  const handleAddCatalog = () => {
    const prod = db.produtos.find((p) => p.id === selectedProdId);
    if (!prod) return;
    const created = calcItem(
      {
        id: uid(),
        produtoId: prod.id,
        desc: prod.nome,
        unid: prod.unidade,
        qtd: 1,
        larg: prod.larguraPadrao || 1,
        alt: prod.alturaPadrao || 1,
        comp: prod.unidade === 'ml' ? 5 : 1,
        precoUnitCents: prod.precoCents,
        base: prod.unidade === 'ml' ? 5 : 1,
        totalCents: prod.unidade === 'ml' ? prod.precoCents * 5 : prod.precoCents,
        consumo: prod.consumo,
        area: 0,
        custoCents: 0,
      },
      db,
    );
    setItems((prev) => [...prev, created]);
    setUnitInputs((prev) => ({ ...prev, [created.id]: formatNum(created.precoUnitCents / 100, 2) }));
  };

  const handleAddAvulso = () => {
    const meters = parseDecimal(avulsoMeters);
    if (!avulsoMatId || meters <= 0) {
      notify('Para serviço avulso em execução, informe cor/insumo e metragem.', 'error');
      return;
    }
    const spec: ServiceMaterialSpec = { id: uid(), materialId: avulsoMatId, qtdPorUnidade: meters };
    const mat = db.materiais.find((m) => m.id === avulsoMatId);
    const created = calcItem(
      {
        id: uid(),
        produtoId: '',
        custom: true,
        composicaoAvulsa: [spec],
        desc: `Serviço complementar (${mat?.cor?.trim() || mat?.nome || 'Avulso'})`,
        unid: 'un',
        qtd: 1,
        larg: 1,
        alt: 1,
        comp: 1,
        precoUnitCents: 15_000,
        base: 1,
        totalCents: 15_000,
        consumo: meters,
        area: 0,
        custoCents: 0,
      },
      db,
    );
    setItems((prev) => [...prev, created]);
    setUnitInputs((prev) => ({ ...prev, [created.id]: formatNum(created.precoUnitCents / 100, 2) }));
  };

  const handleConfirm = (e: React.SyntheticEvent) => {
    e.preventDefault();
    const syncedItems = items.map((it) => {
      const raw = unitInputs[it.id];
      if (raw === undefined) return it;
      const cents = parseMoneyToCents(raw);
      return cents === it.precoUnitCents ? it : calcItem({ ...it, precoUnitCents: cents }, db);
    });
    const res = supplementOrder(order.id, { updatedItems: syncedItems, motivo });
    if (res.ok) onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="wide"
      title={`Acrescentar / alterar serviços (Suplemento) · ${order.ov || order.codigo}`}
      subtitle="Permitido exclusivamente durante a Execução (antes de enviar para Qualidade ou Entrega)"
      footer={
        <div className="flex w-full items-center justify-between gap-2 text-xs">
          <div className="text-[var(--ink-2)]">
            Novo total: <b className="num text-[var(--ink)]">{formatBrl(totals?.newTotalCents ?? 0)}</b>
            {' · '}
            Diferença:{' '}
            <b className={`num ${(totals?.deltaCents ?? 0) >= 0 ? 'text-[var(--amber-ink)]' : 'text-[var(--green-ink)]'}`}>
              {(totals?.deltaCents ?? 0) >= 0 ? '+' : '−'}
              {formatBrl(Math.abs(totals?.deltaCents ?? 0))}
            </b>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium"
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="order-supplement-form"
              disabled={isLocked || motivo.trim().length < 3 || items.length === 0}
              className="pressable rounded-full bg-[var(--ink)] px-5 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              Confirmar suplemento em execução
            </button>
          </div>
        </div>
      }
    >
      {isLocked ? (
        <div className="flex items-start gap-2 rounded-2xl border border-[var(--red)]/40 bg-[var(--red-soft)] p-4 text-xs text-[var(--red-ink)]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Este pedido já saiu do setor de Execução (Qualidade/Entrega) e está bloqueado para suplementos ou alterações financeiras.
          </span>
        </div>
      ) : (
        <form id="order-supplement-form" onSubmit={handleConfirm} className="space-y-4 text-xs">
          {/* Adicionar do catálogo ou avulso com cor obrigatória */}
          <div className="grid gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-3.5 sm:grid-cols-2">
            <div className="space-y-2">
              <div className="font-semibold text-[var(--ink)]">Acrescentar do catálogo</div>
              <div className="flex gap-2">
                <select
                  aria-label="Serviço do catálogo para suplemento"
                  value={selectedProdId}
                  onChange={(e) => setSelectedProdId(e.target.value)}
                  className="h-9 flex-1 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-xs"
                >
                  {catalogProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nome} ({formatBrl(p.precoCents)} / {UN_CURTA[p.unidade]})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleAddCatalog}
                  className="pressable inline-flex h-9 items-center gap-1 rounded-full bg-[var(--ink)] px-3.5 font-semibold text-white"
                >
                  <Plus className="h-3.5 w-3.5" /> Incluir
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-1 font-semibold text-[var(--ink)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--amber)]" /> Acrescentar avulso (cor obrigatória)
              </div>
              <div className="flex gap-1.5">
                <select
                  aria-label="Cor para item avulso no suplemento"
                  value={avulsoMatId}
                  onChange={(e) => setAvulsoMatId(e.target.value)}
                  className="h-9 flex-1 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-xs"
                >
                  {activeMaterials.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.cor ? `${m.cor} · ` : ''}
                      {m.nome}
                    </option>
                  ))}
                </select>
                <input
                  aria-label="Metros avulso suplemento"
                  value={avulsoMeters}
                  onChange={(e) => setAvulsoMeters(e.target.value)}
                  className="num h-9 w-20 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-right text-xs"
                  placeholder="Metros"
                />
                <button
                  type="button"
                  onClick={handleAddAvulso}
                  className="pressable inline-flex h-9 items-center gap-1 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 font-semibold text-[var(--ink)]"
                >
                  <Plus className="h-3.5 w-3.5" /> Avulso
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            {items.map((it, idx) => (
              <div
                key={it.id}
                className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-2.5"
              >
                <input
                  value={it.desc}
                  onChange={(e) =>
                    setItems((prev) => prev.map((r, i) => (i === idx ? { ...r, desc: e.target.value } : r)))
                  }
                  className="h-8 min-w-[180px] flex-1 rounded-lg border border-[var(--line-strong)] px-2.5 text-xs font-medium"
                />
                <label className="flex items-center gap-1 text-xs text-[var(--ink-2)]">
                  <span>Qtd:</span>
                  <input
                    type="number"
                    min="1"
                    value={it.qtd}
                    onChange={(e) => {
                      const nextQtd = Math.max(1, parseDecimal(e.target.value));
                      setItems((prev) =>
                        prev.map((r, i) => (i === idx ? calcItem({ ...r, qtd: nextQtd }, db) : r)),
                      );
                    }}
                    className="num h-8 w-16 rounded-lg border border-[var(--line-strong)] px-2 text-center text-xs"
                  />
                </label>
                <label className="flex items-center gap-1 text-xs text-[var(--ink-2)]">
                  <span>Unit.:</span>
                  <input
                    value={unitInputs[it.id] ?? formatNum(it.precoUnitCents / 100, 2)}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setUnitInputs((prev) => ({ ...prev, [it.id]: raw }));
                      const nextCents = parseMoneyToCents(raw);
                      setItems((prev) =>
                        prev.map((r, i) =>
                          i === idx ? calcItem({ ...r, precoUnitCents: nextCents }, db) : r,
                        ),
                      );
                    }}
                    onBlur={(e) => {
                      const nextCents = parseMoneyToCents(e.target.value);
                      setUnitInputs((prev) => ({ ...prev, [it.id]: formatNum(nextCents / 100, 2) }));
                    }}
                    className="num h-8 w-24 rounded-lg border border-[var(--line-strong)] px-2 text-right text-xs"
                  />
                </label>
                <span className="num min-w-[84px] text-right font-bold text-[var(--ink)]">
                  {formatBrl(it.totalCents)}
                </span>
                <button
                  type="button"
                  disabled={items.length <= 1}
                  aria-label="Remover item no suplemento"
                  onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                  className="pressable rounded-lg p-1.5 text-[var(--ink-3)] hover:bg-[var(--red-soft)] hover:text-[var(--red)] disabled:opacity-30"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          <label className="block">
            <span className="mb-1 block font-semibold text-[var(--ink)]">
              Motivo do acréscimo ou alteração *
            </span>
            <input
              aria-label="Motivo do suplemento"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Ex: Cliente solicitou faixa traseira extra e painel adicional"
              required
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs outline-none focus:border-[var(--ink)]"
            />
          </label>
        </form>
      )}
    </Modal>
  );
};
