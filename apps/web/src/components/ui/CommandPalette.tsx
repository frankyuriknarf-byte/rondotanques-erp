import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, FileText, Package, Search, Truck, Users } from 'lucide-react';
import { normText } from '../../domain/dates.js';
import { formatOrderPhase } from '../../domain/constants.js';
import { formatBrl } from '../../domain/money.js';
import { orderCode } from '../../domain/calc.js';
import { useErp } from '../../store/erpStore.js';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onSelectOrder: (orderId: string) => void;
  onNavigate: (tab: string) => void;
}

/**
 * Paleta de comandos Cmd/Ctrl+K.
 * Segue estritamente emil-design-eng: ações de atalho frequentes NÃO têm animação de entrada.
 */
export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  onSelectOrder,
  onNavigate,
}) => {
  const { db } = useErp();
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[data-idle-lock]') !== null) return;
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const results = useMemo(() => {
    const q = normText(query.trim());
    const orders = db.pedidos
      .filter((p) => {
        if (!q) return true;
        const cli = db.clientes.find((c) => c.id === p.clienteId)?.nome ?? '';
        const placas = p.veiculoIds.map((id) => db.veiculos.find((v) => v.id === id)?.placa ?? '').join(' ');
        return normText(`${p.codigo} ${p.ov ?? ''} ${p.rastreio ?? ''} ${cli} ${placas}`).includes(q);
      })
      .slice(0, 6);

    const clients = db.clientes
      .filter((c) => !q || normText(`${c.nome} ${c.codigo} ${c.doc} ${c.cidade}`).includes(q))
      .slice(0, 4);

    const lots = db.lotes
      .filter((l) => !q || normText(`${l.lote} ${l.loteFab}`).includes(q))
      .slice(0, 3);

    return { orders, clients, lots };
  }, [db, query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[65] flex items-start justify-center bg-black/25 px-4 pt-[12vh]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Busca global"
    >
      <div
        className="w-full max-w-[620px] overflow-hidden rounded-[22px] border border-[var(--line-strong)] bg-[var(--surface)] shadow-[0_32px_80px_-24px_rgba(17,18,20,0.35)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-[var(--line)] px-4 py-3.5">
          <Search className="h-4 w-4 text-[var(--ink-3)]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rastrear pedido (ORC, OV, RF), placa, cliente ou lote…"
            className="w-full bg-transparent text-[14px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
          />
          <kbd className="rounded-md border border-[var(--line-strong)] bg-[var(--surface-muted)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-3)]">
            ESC
          </kbd>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-2.5">
          {results.orders.length > 0 ? (
            <div className="mb-2">
              <div className="px-2.5 py-1 text-[10px] font-semibold tracking-[0.08em] text-[var(--ink-3)] uppercase">
                Pedidos e Orçamentos
              </div>
              {results.orders.map((p) => {
                const cli = db.clientes.find((c) => c.id === p.clienteId)?.nome ?? '—';
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onSelectOrder(p.id);
                      onClose();
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-[var(--surface-subtle)]"
                  >
                    <span className="grid h-7 w-7 place-items-center rounded-lg bg-[var(--surface-subtle)] text-[var(--ink)]">
                      <FileText className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--ink)]">
                        <span className="mono text-xs font-semibold">{orderCode(p)}</span>
                        <span className="truncate">{cli}</span>
                      </div>
                      <div className="text-xs text-[var(--ink-3)]">
                        {formatOrderPhase(p.fase)} {p.rastreio ? `· ${p.rastreio}` : ''}
                      </div>
                    </div>
                    <span className="num text-xs font-semibold text-[var(--ink)]">
                      {formatBrl(p.totalCents ?? p.itens.reduce((a, i) => a + i.totalCents, 0))}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-[var(--ink-3)]" />
                  </button>
                );
              })}
            </div>
          ) : null}

          {results.clients.length > 0 ? (
            <div className="mb-2">
              <div className="px-2.5 py-1 text-[10px] font-semibold tracking-[0.08em] text-[var(--ink-3)] uppercase">
                Clientes
              </div>
              {results.clients.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    onNavigate('clientes');
                    onClose();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-[var(--surface-subtle)]"
                >
                  <span className="grid h-7 w-7 place-items-center rounded-lg bg-[var(--surface-subtle)] text-[var(--ink-2)]">
                    <Users className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-[var(--ink)]">{c.nome}</div>
                    <div className="text-[11px] text-[var(--ink-3)]">
                      {c.codigo} · {c.cidade}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          ) : null}

          {results.lots.length > 0 ? (
            <div>
              <div className="px-2.5 py-1 text-[10px] font-semibold tracking-[0.08em] text-[var(--ink-3)] uppercase">
                Lotes de Material
              </div>
              {results.lots.map((l) => {
                const mat = db.materiais.find((m) => m.id === l.materialId);
                return (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => {
                      onNavigate('almox');
                      onClose();
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-[var(--surface-subtle)]"
                  >
                    <span className="grid h-7 w-7 place-items-center rounded-lg bg-[var(--surface-subtle)] text-[var(--ink-2)]">
                      <Package className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium text-[var(--ink)]">
                        <span className="mono text-xs font-semibold">{l.lote}</span> · {mat?.nome ?? 'Insumo'}
                      </div>
                      <div className="text-[11px] text-[var(--ink-3)]">
                        Saldo: {l.qtd} {mat?.unidade ?? ''}
                      </div>
                    </div>
                    <Truck className="h-3.5 w-3.5 text-[var(--ink-3)]" />
                  </button>
                );
              })}
            </div>
          ) : null}

          {results.orders.length === 0 && results.clients.length === 0 && results.lots.length === 0 ? (
            <div className="py-10 text-center text-sm text-[var(--ink-3)]">Nenhum registro encontrado.</div>
          ) : null}
        </div>
      </div>
    </div>
  );
};
