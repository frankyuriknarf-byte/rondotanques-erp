import React, { useMemo, useState } from 'react';
import { Calendar, ExternalLink, FileCheck2, History, MapPin, PenLine, Receipt } from 'lucide-react';
import { buildGoogleMapsUrl } from '../../domain/brLookup.js';
import { calcOrderTotals } from '../../domain/calc.js';
import { formatOrderPhase } from '../../domain/constants.js';
import { addDaysIso, formatDateBr, isoOfTs, todayIso } from '../../domain/dates.js';
import { formatBrl } from '../../domain/money.js';
import type { Client, ErpDatabase, Order, OrderPhase } from '../../domain/types.js';
import { Modal } from '../ui/Overlays.js';

export type HistoryFilterMode = 'todos' | 'dia' | 'mes' | 'ano' | 'periodo';

export interface ClientServiceHistoryModalProps {
  client: Client | null;
  db: ErpDatabase;
  onClose: () => void;
  onOpenOrder: (orderId: string) => void;
}

const FILTER_LABELS: ReadonlyArray<readonly [HistoryFilterMode, string]> = [
  ['todos', 'Todos'],
  ['dia', 'Dia'],
  ['mes', 'Mês'],
  ['ano', 'Ano'],
  ['periodo', 'Período'],
];

function getOrderEffectiveTs(order: Order): number {
  return order.concluidoEm ?? order.aprovadoEm ?? order.criado;
}

function getPhasePillClass(fase: OrderPhase): string {
  if (fase === 'concluido') return 'bg-[var(--green-soft)] text-[var(--green-ink)]';
  if (fase === 'cancelado' || fase === 'perdido') return 'bg-[var(--red-soft)] text-[var(--red-ink)]';
  if (fase === 'orcamento') return 'bg-[var(--blue-soft)] text-[var(--blue-ink)]';
  return 'bg-[var(--accent-soft)] text-[var(--accent-text)]';
}

function resolvePaymentBadge(order: Order, db: ErpDatabase): { label: string; className: string } {
  if (order.fase === 'orcamento' || order.fase === 'cancelado' || order.fase === 'perdido') {
    return { label: '—', className: 'text-[var(--ink-3)]' };
  }
  const linked = db.financeiro.filter(
    (f) => f.ref === order.id && f.tipo === 'receber' && !f.cancelado,
  );
  if (linked.length === 0) {
    return { label: 'Sem título', className: 'bg-[var(--surface-subtle)] text-[var(--ink-3)]' };
  }
  const paidCount = linked.filter((f) => f.pago).length;
  if (paidCount === linked.length) {
    return { label: 'Pago', className: 'bg-[var(--green-soft)] text-[var(--green-ink)]' };
  }
  if (paidCount > 0) {
    return { label: `Parcial (${paidCount}/${linked.length})`, className: 'bg-[var(--accent-soft)] text-[var(--accent-text)]' };
  }
  return { label: 'Em aberto', className: 'bg-[var(--amber-soft)] text-[var(--amber-ink)]' };
}

function resolvePlates(order: Order, vehicleMap: Map<string, string>): string[] {
  const fromIds = order.veiculoIds
    .map((id) => vehicleMap.get(id))
    .filter((p): p is string => Boolean(p));
  const fromItems = order.itens
    .map((it) => it.veiculoPlaca?.trim())
    .filter((p): p is string => Boolean(p));
  return [...new Set([...fromIds, ...fromItems])];
}

function matchesHistoryDate(
  dateIso: string,
  mode: HistoryFilterMode,
  selectedDay: string,
  selectedMonth: string,
  selectedYear: string,
  fromIso: string,
  toIso: string,
): boolean {
  if (mode === 'todos') return true;
  if (mode === 'dia') return !selectedDay || dateIso === selectedDay;
  if (mode === 'mes') return !selectedMonth || dateIso.slice(0, 7) === selectedMonth;
  if (mode === 'ano') return !selectedYear || dateIso.slice(0, 4) === selectedYear;
  const lo = fromIso && toIso ? (fromIso <= toIso ? fromIso : toIso) : fromIso;
  const hi = fromIso && toIso ? (fromIso <= toIso ? toIso : fromIso) : toIso;
  if (lo && dateIso < lo) return false;
  if (hi && dateIso > hi) return false;
  return true;
}

/**
 * Modal de rastreabilidade completa de serviços/OS de um cliente,
 * com filtros por Todos, Dia, Mês, Ano e Período personalizado.
 */
export const ClientServiceHistoryModal: React.FC<ClientServiceHistoryModalProps> = ({
  client,
  db,
  onClose,
  onOpenOrder,
}) => {
  const [filterMode, setFilterMode] = useState<HistoryFilterMode>('todos');
  const [selectedDay, setSelectedDay] = useState(() => todayIso());
  const [selectedMonth, setSelectedMonth] = useState(() => todayIso().slice(0, 7));
  const [selectedYear, setSelectedYear] = useState(() => todayIso().slice(0, 4));
  const [fromIso, setFromIso] = useState(() => addDaysIso(todayIso(), -30));
  const [toIso, setToIso] = useState(() => todayIso());

  const clientOrders = useMemo(() => {
    if (!client) return [];
    return db.pedidos
      .filter((p) => p.clienteId === client.id)
      .slice()
      .sort((a, b) => getOrderEffectiveTs(b) - getOrderEffectiveTs(a));
  }, [client, db.pedidos]);

  const availableYears = useMemo(() => {
    const years = new Set<string>([todayIso().slice(0, 4)]);
    for (const ord of clientOrders) {
      years.add(isoOfTs(getOrderEffectiveTs(ord)).slice(0, 4));
    }
    return [...years].sort((a, b) => b.localeCompare(a));
  }, [clientOrders]);

  const vehicleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const v of db.veiculos) {
      map.set(v.id, v.placa);
    }
    return map;
  }, [db.veiculos]);

  const filteredOrders = useMemo(
    () =>
      clientOrders.filter((ord) => {
        const effIso = isoOfTs(getOrderEffectiveTs(ord));
        return matchesHistoryDate(effIso, filterMode, selectedDay, selectedMonth, selectedYear, fromIso, toIso);
      }),
    [clientOrders, filterMode, selectedDay, selectedMonth, selectedYear, fromIso, toIso],
  );

  const summary = useMemo(() => {
    let totalCents = 0;
    let canceledCount = 0;
    for (const ord of filteredOrders) {
      if (ord.fase === 'cancelado' || ord.fase === 'perdido') {
        canceledCount += 1;
        continue;
      }
      totalCents += ord.totalCents ?? calcOrderTotals(ord, db).totalCents;
    }
    return { count: filteredOrders.length, totalCents, canceledCount };
  }, [db, filteredOrders]);

  const mapsHref = client
    ? buildGoogleMapsUrl({
        endereco: client.endereco,
        numero: client.numero,
        bairro: client.bairro,
        cidade: client.cidade,
        cep: client.cep,
        ...(client.verifiedCoords && typeof client.lat === 'number' && typeof client.lng === 'number'
          ? { lat: client.lat, lng: client.lng, verifiedCoords: true }
          : {}),
      })
    : null;

  return (
    <Modal
      open={Boolean(client)}
      onClose={onClose}
      size="wide"
      title={
        <span className="inline-flex items-center gap-2">
          <History className="h-4 w-4 text-[var(--accent-text)]" />
          Histórico de serviços · {client?.nome ?? ''}
        </span>
      }
      subtitle={
        client
          ? `${client.codigo} · Rastreabilidade completa de ordens, placas, NF, assinatura e pagamentos`
          : ''
      }
      footer={
        <>
          <span className="text-xs text-[var(--ink-3)]">
            {summary.count} registro(s) exibido(s)
            {summary.canceledCount > 0 ? ` (${summary.canceledCount} cancelado(s)/recusado(s) fora do total)` : ''}
          </span>
          <span className="flex-1" />
          <span className="num rounded-full bg-[var(--accent-soft)] px-3.5 py-1 text-xs font-bold text-[var(--ink)]">
            Total: {formatBrl(summary.totalCents)}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="pressable rounded-full border border-[var(--line)] bg-[var(--surface)] px-4 py-1.5 text-xs font-semibold text-[var(--ink)]"
          >
            Fechar
          </button>
        </>
      }
    >
      {client ? (
        <div className="space-y-4 text-xs">
          {/* Endereço e ação rápida para Google Maps */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] px-3.5 py-2.5">
            <div className="min-w-0 text-[var(--ink-2)]">
              <span className="font-semibold text-[var(--ink)]">Localização:</span>{' '}
              {[client.endereco, client.cidade].filter(Boolean).join(' · ') || 'Endereço não cadastrado'}
            </div>
            {mapsHref ? (
              <a
                href={mapsHref}
                target="_blank"
                rel="noopener noreferrer"
                className="pressable inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 py-1 text-[11px] font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
              >
                <MapPin className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                Google Maps
              </a>
            ) : null}
          </div>

          {/* Barra de filtros temporais + resumo */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="group"
              aria-label="Filtrar histórico por período"
              className="liquid-glass-pill-panel inline-flex max-w-full flex-wrap rounded-2xl p-1 sm:rounded-full"
            >
              {FILTER_LABELS.map(([key, label]) => {
                const active = filterMode === key;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFilterMode(key)}
                    className={`pressable rounded-full px-3 py-1 text-[11px] font-medium transition-colors duration-150 ${
                      active
                        ? 'clay-nav-active-pill font-semibold text-[var(--ink)]'
                        : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {filterMode === 'dia' ? (
                <label className="inline-flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5 text-[var(--ink-3)]" />
                  <input
                    type="date"
                    aria-label="Filtrar histórico por dia"
                    value={selectedDay}
                    onChange={(e) => setSelectedDay(e.target.value)}
                    className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                </label>
              ) : null}

              {filterMode === 'mes' ? (
                <label className="inline-flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5 text-[var(--ink-3)]" />
                  <input
                    type="month"
                    aria-label="Filtrar histórico por mês"
                    value={selectedMonth}
                    onChange={(e) => setSelectedMonth(e.target.value)}
                    className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  />
                </label>
              ) : null}

              {filterMode === 'ano' ? (
                <label className="inline-flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5 text-[var(--ink-3)]" />
                  <select
                    aria-label="Filtrar histórico por ano"
                    value={selectedYear}
                    onChange={(e) => setSelectedYear(e.target.value)}
                    className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                  >
                    {availableYears.map((yr) => (
                      <option key={yr} value={yr}>
                        {yr}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}

              {filterMode === 'periodo' ? (
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5">
                    <span className="text-[var(--ink-3)]">De</span>
                    <input
                      type="date"
                      aria-label="Data inicial do histórico"
                      value={fromIso}
                      onChange={(e) => setFromIso(e.target.value)}
                      className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                    />
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <span className="text-[var(--ink-3)]">Até</span>
                    <input
                      type="date"
                      aria-label="Data final do histórico"
                      value={toIso}
                      onChange={(e) => setToIso(e.target.value)}
                      className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
                    />
                  </label>
                </div>
              ) : null}
            </div>
          </div>

          {/* KPIs rápidos do recorte */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] px-3.5 py-2.5">
              <div className="text-[10.5px] font-medium text-[var(--ink-3)]">Ordens no período</div>
              <div data-testid="history-order-count" className="num mt-0.5 text-lg font-semibold text-[var(--ink)]">
                {summary.count}
              </div>
            </div>
            <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] px-3.5 py-2.5">
              <div className="text-[10.5px] font-medium text-[var(--ink-3)]">Valor acumulado</div>
              <div data-testid="history-total-value" className="num mt-0.5 text-lg font-semibold text-[var(--accent-text)]">
                {formatBrl(summary.totalCents)}
              </div>
            </div>
            <div className="col-span-2 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] px-3.5 py-2.5 sm:col-span-1">
              <div className="text-[10.5px] font-medium text-[var(--ink-3)]">Total histórico do cliente</div>
              <div className="num mt-0.5 text-lg font-semibold text-[var(--ink)]">
                {clientOrders.length} OS/orç.
              </div>
            </div>
          </div>

          {/* Tabela responsiva de serviços */}
          {filteredOrders.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--line)] py-10 text-center text-xs text-[var(--ink-3)]">
              Nenhum serviço encontrado para o filtro de data selecionado.
            </div>
          ) : (
            <div data-scroll-x="true" className="ios-scroll overflow-x-auto rounded-2xl border border-[var(--line)] bg-[var(--surface)]">
              <table className="w-full min-w-[820px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--line)] bg-[var(--surface-muted)] text-[10px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
                    <th className="px-3.5 py-2.5">OS / Código</th>
                    <th className="px-3.5 py-2.5">Datas</th>
                    <th className="px-3.5 py-2.5">Placa(s)</th>
                    <th className="px-3.5 py-2.5">Serviço(s)</th>
                    <th className="px-3.5 py-2.5">Fase &amp; Docs</th>
                    <th className="px-3.5 py-2.5">Pagamento</th>
                    <th className="px-3.5 py-2.5 text-right">Valor</th>
                    <th className="px-3.5 py-2.5 text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {filteredOrders.map((ord) => {
                    const valueCents = ord.totalCents ?? calcOrderTotals(ord, db).totalCents;
                    const plates = resolvePlates(ord, vehicleMap);
                    const services = ord.itens.map((it) => it.desc).filter(Boolean);
                    const servicesLabel =
                      services.length === 0
                        ? 'Sem itens detalhados'
                        : services.length <= 2
                          ? services.join(' · ')
                          : `${services.slice(0, 2).join(' · ')} (+${services.length - 2})`;
                    const payBadge = resolvePaymentBadge(ord, db);
                    const hasSignedOs = Boolean(ord.osAssinadaAnexoId || ord.osAssinadaPor);
                    const isCanceled = ord.fase === 'cancelado' || ord.fase === 'perdido';

                    return (
                      <tr key={ord.id} data-testid="history-order-row" className={isCanceled ? 'opacity-60' : 'hover:bg-[var(--surface-muted)]/70'}>
                        <td className="px-3.5 py-3">
                          <div className="mono font-bold text-[var(--ink)]">{ord.ov || ord.codigo}</div>
                          {ord.ov && ord.ov !== ord.codigo ? (
                            <div className="mono text-[10px] text-[var(--ink-3)]">{ord.codigo}</div>
                          ) : null}
                        </td>
                        <td className="num px-3.5 py-3 text-[11px] text-[var(--ink-2)]">
                          <div>Criado: {formatDateBr(isoOfTs(ord.criado))}</div>
                          {ord.aprovadoEm ? (
                            <div>Aprov.: {formatDateBr(isoOfTs(ord.aprovadoEm))}</div>
                          ) : null}
                          {ord.concluidoEm ? (
                            <div className="font-semibold text-[var(--ink)]">
                              Concl.: {formatDateBr(isoOfTs(ord.concluidoEm))}
                            </div>
                          ) : null}
                        </td>
                        <td className="px-3.5 py-3">
                          {plates.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {plates.map((plate) => (
                                <span
                                  key={plate}
                                  className="mono rounded-full border border-[var(--line)] bg-[var(--surface-muted)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ink)]"
                                >
                                  {plate}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-[var(--ink-3)]">—</span>
                          )}
                        </td>
                        <td className="max-w-[230px] px-3.5 py-3 text-[var(--ink)]">
                          <div className="line-clamp-2">{servicesLabel}</div>
                        </td>
                        <td className="px-3.5 py-3">
                          <div className="flex flex-wrap gap-1">
                            <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${getPhasePillClass(ord.fase)}`}>
                              {formatOrderPhase(ord.fase)}
                            </span>
                            {ord.nf ? (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ink)]">
                                <Receipt className="h-2.5 w-2.5" /> NF {ord.nf.numero}
                              </span>
                            ) : ord.nfDispensa ? (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--ink-2)]">
                                <FileCheck2 className="h-2.5 w-2.5" /> NF disp.
                              </span>
                            ) : null}
                            {hasSignedOs ? (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-[var(--green-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--green-ink)]">
                                <PenLine className="h-2.5 w-2.5" /> OS assinada
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-3.5 py-3">
                          <span className={`inline-flex rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${payBadge.className}`}>
                            {payBadge.label}
                          </span>
                        </td>
                        <td className={`num px-3.5 py-3 text-right font-bold ${isCanceled ? 'line-through text-[var(--ink-3)]' : 'text-[var(--ink)]'}`}>
                          {formatBrl(valueCents)}
                        </td>
                        <td className="px-3.5 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              onOpenOrder(ord.id);
                              onClose();
                            }}
                            className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--ink)] px-3 py-1 text-[11px] font-semibold text-white"
                          >
                            Abrir OS <ExternalLink className="h-3 w-3" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}
    </Modal>
  );
};
