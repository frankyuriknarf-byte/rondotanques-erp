import React, { useMemo, useState } from 'react';
import { ArrowRightLeft, FileText, History, MapPin, Pencil, Plus, Search, Trash2, Truck, Users } from 'lucide-react';
import { buildGoogleMapsUrl } from '../domain/brLookup.js';
import { calcOrderTotals } from '../domain/calc.js';
import { formatDateTimeBr, formatDoc, formatPhone, normText } from '../domain/dates.js';
import { buildClientStatementHtml } from '../domain/documents.js';
import { formatOrderPhase } from '../domain/constants.js';
import { formatBrl } from '../domain/money.js';
import type { Client, Vehicle } from '../domain/types.js';
import { useErp } from '../store/erpStore.js';
import { PrintPreviewModal, type PrintDocumentPayload } from '../components/print/PrintPreviewModal.js';
import { ClientFormModal, TransferVehicleModal, VehicleFormModal } from '../components/clients/ClientModals.js';
import { ClientServiceHistoryModal } from '../components/clients/ClientServiceHistoryModal.js';
import { useSecurityConfirm } from '../components/auth/SecurityConfirmModal.js';
import { useContextMenu } from '../components/common/ContextMenu.js';
import { useEntityInactivation } from '../components/common/InactivateEntityModal.js';
import { TactileToggle } from '../components/common/TactileToggle.js';
import { VehiclePlatesBadge } from '../components/common/VehiclePlatesBadge.js';
import { Drawer } from '../components/ui/Overlays.js';

interface ClientsViewProps {
  onOpenOrder: (orderId: string) => void;
}

export const ClientsView: React.FC<ClientsViewProps> = ({ onOpenOrder }) => {
  const { db, user, deleteVehicle, notify } = useErp();
  const ctxMenu = useContextMenu();
  const { requestInactivateOrDelete, openInactivatedInfo, inactivationModal } = useEntityInactivation();
  const { confirmWithPassword, securityModal } = useSecurityConfirm();
  const [subtab, setSubtab] = useState<'clientes' | 'veiculos'>('clientes');
  const [query, setQuery] = useState('');
  const [showInactiveVehicles, setShowInactiveVehicles] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [clientModalOpen, setClientModalOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [vehicleModalOpen, setVehicleModalOpen] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<Vehicle | null>(null);
  const [transferringVehicle, setTransferringVehicle] = useState<Vehicle | null>(null);
  const [historyClient, setHistoryClient] = useState<Client | null>(null);
  const [printDoc, setPrintDoc] = useState<PrintDocumentPayload | null>(null);

  const filteredClients = useMemo(() => {
    const q = normText(query);
    return db.clientes.filter((c) => {
      if (!q) return true;
      const placas = db.veiculos
        .filter((v) => v.clienteId === c.id)
        .map((v) => v.placa)
        .join(' ');
      return normText(`${c.codigo} ${c.nome} ${c.doc} ${c.cidade} ${placas}`).includes(q);
    });
  }, [db.clientes, db.veiculos, query]);

  const filteredVehicles = useMemo(() => {
    const q = normText(query);
    return db.veiculos.filter((v) => {
      if (!showInactiveVehicles && v.inativo) return false;
      if (!q) return true;
      const owner = db.clientes.find((c) => c.id === v.clienteId)?.nome ?? '';
      return normText(`${v.codigo} ${v.placa} ${v.tipo} ${v.modelo} ${owner}`).includes(q);
    });
  }, [db.clientes, db.veiculos, query, showInactiveVehicles]);

  const selected = db.clientes.find((c) => c.id === selectedId) ?? null;
  const selectedFleet = useMemo(
    () => (selected ? db.veiculos.filter((v) => v.clienteId === selected.id && !v.inativo) : []),
    [db.veiculos, selected],
  );
  const selectedOrders = useMemo(
    () => (selected ? db.pedidos.filter((p) => p.clienteId === selected.id) : []),
    [db.pedidos, selected],
  );

  const confirmDeleteVehicle = (v: Vehicle) => {
    confirmWithPassword({
      title: `Remover veículo ${v.placa}`,
      description: `Informe usuário e senha para remover ${v.placa}. Caso possua histórico em pedidos, o veículo será inativado mantendo o histórico intacto.`,
      actionLabel: `Excluir/Inativar veículo ${v.placa}`,
      confirmLabel: 'Autorizar remoção',
      requiredRoles: ['admin', 'gestor'],
      onAuthorized: () => {
        deleteVehicle(v.id);
      },
    });
  };

  return (
    <div className="flex min-h-0 flex-col gap-4 md:h-full">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[11px] font-semibold tracking-[0.12em] text-[var(--ink-3)] uppercase">
            Relacionamento e frotas
          </div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[var(--ink)]">
            Clientes e veículos cadastrados
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-full border border-[var(--line)] bg-[var(--surface)] p-1">
            <button
              type="button"
              aria-pressed={subtab === 'clientes'}
              onClick={() => setSubtab('clientes')}
              className={`pressable inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
                subtab === 'clientes' ? 'bg-[var(--ink)] text-white' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              <Users className="h-3.5 w-3.5" /> Clientes ({db.clientes.length})
            </button>
            <button
              type="button"
              aria-pressed={subtab === 'veiculos'}
              onClick={() => setSubtab('veiculos')}
              className={`pressable inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
                subtab === 'veiculos' ? 'bg-[var(--ink)] text-white' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              <Truck className="h-3.5 w-3.5" /> Veículos ({db.veiculos.filter((v) => !v.inativo).length})
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              if (subtab === 'veiculos') {
                setEditingVehicle(null);
                setVehicleModalOpen(true);
              } else {
                setEditingClient(null);
                setClientModalOpen(true);
              }
            }}
            className="pressable inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--ink)] px-4 text-xs font-semibold text-white"
          >
            <Plus className="h-3.5 w-3.5" />
            {subtab === 'veiculos' ? 'Novo veículo' : 'Novo cliente'}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative max-w-md flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-3)]" />
          <input
            aria-label={subtab === 'veiculos' ? 'Buscar veículos' : 'Buscar clientes'}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              subtab === 'veiculos'
                ? 'Buscar por placa, tipo, modelo ou proprietário…'
                : 'Buscar por razão social, CPF/CNPJ, cidade ou placa…'
            }
            className="h-9 w-full rounded-full border border-[var(--line)] bg-[var(--surface)] pr-4 pl-9 text-xs outline-none focus:border-[var(--ink)]"
          />
        </div>
        {subtab === 'veiculos' ? (
          <div className="inline-flex items-center gap-2.5 text-xs text-[var(--ink-2)]">
            <TactileToggle
              id="clients-show-inactive-vehicles"
              checked={showInactiveVehicles}
              onChange={setShowInactiveVehicles}
              aria-label="Exibir veículos inativos"
            />
            <label htmlFor="clients-show-inactive-vehicles" className="cursor-pointer">
              Exibir veículos inativos
            </label>
          </div>
        ) : null}
      </div>

      {subtab === 'clientes' ? (
        <div data-scroll-x="true" className="ios-scroll max-h-[calc(100dvh-260px)] min-h-0 flex-1 overflow-x-auto overflow-y-auto rounded-[22px] border border-[var(--line)] bg-[var(--surface)] md:max-h-none">
          <table className="w-full min-w-[880px] border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-[var(--line)] bg-[var(--surface-muted)] text-[10px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
                <th className="px-4 py-3">Cliente</th>
                <th className="px-4 py-3">Documento</th>
                <th className="px-4 py-3">Contato</th>
                <th className="px-4 py-3">Frota</th>
                <th className="px-4 py-3 text-right">Volume total</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {filteredClients.map((c) => {
                const fleet = db.veiculos.filter((v) => v.clienteId === c.id && !v.inativo);
                const orders = db.pedidos.filter((p) => p.clienteId === c.id && p.fase !== 'cancelado' && p.fase !== 'perdido');
                const ltv = orders.reduce((acc, p) => acc + (p.totalCents ?? calcOrderTotals(p, db).totalCents), 0);
                return (
                  <tr
                    key={c.id}
                    onClick={() => {
                      if (c.inativo) {
                        openInactivatedInfo({
                          entityLabel: 'Cliente',
                          nome: c.nome,
                          codigo: c.codigo,
                          inativadoEm: c.inativadoEm ?? null,
                          ...(c.inativadoPor ? { inativadoPor: c.inativadoPor } : {}),
                          ...(c.motivoInativacao ? { motivoInativacao: c.motivoInativacao } : {}),
                        });
                      } else {
                        setSelectedId(c.id);
                      }
                    }}
                    onContextMenu={(e) =>
                      ctxMenu.open(
                        e,
                        c.inativo
                          ? [
                              {
                                id: 'info',
                                label: 'Ver motivo da inativação',
                                onSelect: () =>
                                  openInactivatedInfo({
                                    entityLabel: 'Cliente',
                                    nome: c.nome,
                                    codigo: c.codigo,
                                    inativadoEm: c.inativadoEm ?? null,
                                    ...(c.inativadoPor ? { inativadoPor: c.inativadoPor } : {}),
                                    ...(c.motivoInativacao ? { motivoInativacao: c.motivoInativacao } : {}),
                                  }),
                              },
                              { id: 'refresh', label: 'Atualizar lista', onSelect: () => notify('Lista de clientes atualizada', 'info') },
                            ]
                          : [
                              { id: 'open', label: 'Abrir ficha do cliente', onSelect: () => setSelectedId(c.id) },
                              { id: 'history', label: 'Histórico de serviços', onSelect: () => setHistoryClient(c) },
                              {
                                id: 'edit',
                                label: 'Alterar / Editar cliente',
                                onSelect: () => {
                                  setEditingClient(c);
                                  setClientModalOpen(true);
                                },
                              },
                              {
                                id: 'add-veh',
                                label: 'Adicionar veículo (1 a 3 placas)',
                                onSelect: () => {
                                  setEditingVehicle(null);
                                  setSelectedId(c.id);
                                  setVehicleModalOpen(true);
                                },
                              },
                              {
                                id: 'del',
                                label: 'Excluir / Inativar cliente',
                                danger: true,
                                onSelect: () =>
                                  requestInactivateOrDelete({
                                    entityType: 'cliente',
                                    id: c.id,
                                    label: c.nome,
                                    codigo: c.codigo,
                                  }),
                              },
                              { id: 'refresh', label: 'Atualizar lista', onSelect: () => notify('Lista de clientes atualizada', 'info') },
                            ],
                        `${c.codigo} · ${c.nome}`,
                      )
                    }
                    className={
                      c.inativo
                        ? 'cursor-pointer bg-[var(--surface-muted)]/70 opacity-55 saturate-50 hover:opacity-80'
                        : 'cursor-pointer hover:bg-[var(--surface-muted)]'
                    }
                  >
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (c.inativo) {
                            openInactivatedInfo({
                              entityLabel: 'Cliente',
                              nome: c.nome,
                              codigo: c.codigo,
                              inativadoEm: c.inativadoEm ?? null,
                              ...(c.inativadoPor ? { inativadoPor: c.inativadoPor } : {}),
                              ...(c.motivoInativacao ? { motivoInativacao: c.motivoInativacao } : {}),
                            });
                          } else {
                            setSelectedId(c.id);
                          }
                        }}
                        className="text-left focus:outline-none focus-visible:underline"
                      >
                        <div className="font-semibold text-[var(--ink)]">{c.nome}</div>
                        <div className="mono text-[10.5px] text-[var(--ink-3)]">
                          {c.codigo} · {c.cidade || '—'}
                        </div>
                      </button>
                    </td>
                    <td className="mono px-4 py-3 text-[var(--ink-2)]">{formatDoc(c.doc) || '—'}</td>
                    <td className="px-4 py-3 text-[var(--ink-2)]">{formatPhone(c.fone) || c.email || '—'}</td>
                    <td className="px-4 py-3">
                      <span className="num rounded-full bg-[var(--surface-subtle)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink)]">
                        {fleet.length} veículo(s)
                      </span>
                    </td>
                    <td className="num px-4 py-3 text-right font-bold text-[var(--ink)]">{formatBrl(ltv)}</td>
                    <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setHistoryClient(c)}
                          title="Ver histórico completo de serviços e OS"
                          className="pressable inline-flex h-7 items-center gap-1 rounded-full border border-[var(--line)] px-2.5 text-[11px] font-medium hover:bg-[var(--surface-subtle)]"
                        >
                          <History className="h-3 w-3 text-[var(--accent-text)]" /> Histórico
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingClient(c);
                            setClientModalOpen(true);
                          }}
                          title="Editar cliente"
                          className="pressable inline-flex h-7 items-center gap-1 rounded-full border border-[var(--line)] px-2.5 text-[11px] font-medium hover:bg-[var(--surface-subtle)]"
                        >
                          <Pencil className="h-3 w-3" /> Editar
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPrintDoc({
                              title: `Extrato · ${c.nome}`,
                              subtitle: `${c.codigo} · Histórico de pedidos e títulos`,
                              filename: `extrato-${c.codigo.toLowerCase()}`,
                              html: buildClientStatementHtml(db, c.id, user.nome),
                            })
                          }
                          title="Emitir extrato em A4"
                          className="pressable inline-flex h-7 items-center gap-1 rounded-full border border-[var(--line)] px-2.5 text-[11px] font-medium hover:bg-[var(--surface-subtle)]"
                        >
                          <FileText className="h-3 w-3" /> Extrato
                        </button>
                        {!c.inativo ? (
                          <button
                            type="button"
                            aria-label={`Excluir ou inativar cliente ${c.nome}`}
                            onClick={() =>
                              requestInactivateOrDelete({
                                entityType: 'cliente',
                                id: c.id,
                                label: c.nome,
                                codigo: c.codigo,
                              })
                            }
                            className="pressable grid h-7 w-7 place-items-center rounded-full text-[var(--ink-3)] hover:bg-[var(--red-soft)] hover:text-[var(--red)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div data-scroll-x="true" className="ios-scroll max-h-[calc(100dvh-260px)] min-h-0 flex-1 overflow-x-auto overflow-y-auto rounded-[22px] border border-[var(--line)] bg-[var(--surface)] md:max-h-none">
          <table className="w-full min-w-[880px] border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-[var(--line)] bg-[var(--surface-muted)] text-[10px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
                <th className="px-4 py-3">Placa</th>
                <th className="px-4 py-3">Tipo / Conjunto</th>
                <th className="px-4 py-3">Cliente proprietário</th>
                <th className="px-4 py-3 text-right">Comprimento</th>
                <th className="px-4 py-3">Situação</th>
                <th className="px-4 py-3 text-right">Alterar / Transferir / Excluir</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {filteredVehicles.map((v) => {
                const owner = db.clientes.find((c) => c.id === v.clienteId);
                return (
                  <tr
                    key={v.id}
                    onContextMenu={(e) =>
                      ctxMenu.open(
                        e,
                        [
                          {
                            id: 'edit',
                            label: 'Alterar / Editar placas',
                            onSelect: () => {
                              setEditingVehicle(v);
                              setVehicleModalOpen(true);
                            },
                          },
                          {
                            id: 'del',
                            label: 'Excluir / Inativar veículo',
                            danger: true,
                            onSelect: () =>
                              requestInactivateOrDelete({
                                entityType: 'veiculo',
                                id: v.id,
                                label: v.placa,
                                codigo: v.codigo,
                              }),
                          },
                        ],
                        `${v.placa} · ${owner?.nome ?? ''}`,
                      )
                    }
                    className={v.inativo ? 'opacity-55' : 'hover:bg-[var(--surface-muted)]'}
                  >
                    <td className="px-4 py-3">
                      <VehiclePlatesBadge vehicle={v} />
                      <span className="mono ml-2 text-[10px] text-[var(--ink-3)]">{v.codigo}</span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[var(--ink)]">{v.tipo}</div>
                      <div className="text-[11px] text-[var(--ink-3)]">{v.modelo || '—'} · {v.ano}</div>
                    </td>
                    <td className="px-4 py-3 font-medium text-[var(--ink)]">{owner?.nome ?? '—'}</td>
                    <td className="num px-4 py-3 text-right font-semibold">
                      {v.comprimento ? `${v.comprimento} m` : '—'}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          v.inativo
                            ? 'bg-[var(--surface-subtle)] text-[var(--ink-3)]'
                            : 'bg-[var(--green-soft)] text-[var(--green)]'
                        }`}
                      >
                        {v.inativo ? 'Inativo' : 'Ativo'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingVehicle(v);
                            setVehicleModalOpen(true);
                          }}
                          className="pressable inline-flex h-7 items-center gap-1 rounded-full border border-[var(--line)] px-2.5 text-[11px] font-medium hover:bg-[var(--surface-subtle)]"
                        >
                          <Pencil className="h-3 w-3" /> Editar
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            confirmWithPassword({
                              title: `Transferir veículo ${v.placa}`,
                              description: `Confirme com usuário e senha para alterar o proprietário de ${v.placa}.`,
                              actionLabel: `Transferir veículo ${v.placa}`,
                              requiredRoles: ['admin', 'gestor'],
                              onAuthorized: () => setTransferringVehicle(v),
                            })
                          }
                          className="pressable inline-flex h-7 items-center gap-1 rounded-full border border-[var(--line)] px-2.5 text-xs font-medium hover:bg-[var(--surface-subtle)]"
                        >
                          <ArrowRightLeft className="h-3.5 w-3.5" /> Transferir
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            requestInactivateOrDelete({
                              entityType: 'veiculo',
                              id: v.id,
                              label: v.placa,
                              codigo: v.codigo,
                            })
                          }
                          aria-label={`Excluir ${v.placa}`}
                          className="pressable grid h-7 w-7 place-items-center rounded-full text-[var(--ink-3)] hover:bg-[var(--red-soft)] hover:text-[var(--red)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Drawer
        open={Boolean(selected)}
        onClose={() => setSelectedId(null)}
        title={selected?.nome ?? ''}
        subtitle={
          selected
            ? `${selected.codigo} · ${formatDoc(selected.doc) || 'Sem documento'} · Desde ${formatDateTimeBr(selected.criado)}`
            : ''
        }
      >
        {selected ? (() => {
          const selectedMapsHref = buildGoogleMapsUrl({
            endereco: selected.endereco,
            numero: selected.numero,
            bairro: selected.bairro,
            cidade: selected.cidade,
            cep: selected.cep,
            ...(selected.verifiedCoords && typeof selected.lat === 'number' && typeof selected.lng === 'number'
              ? { lat: selected.lat, lng: selected.lng, verifiedCoords: true }
              : {}),
          });
          return (
          <div className="space-y-5 text-xs">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setHistoryClient(selected)}
                className="pressable inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] px-3 py-1.5 font-semibold text-[var(--ink)] hover:bg-[var(--surface-muted)]"
              >
                <History className="h-3 w-3 text-[var(--accent-text)]" /> Histórico
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingClient(selected);
                  setClientModalOpen(true);
                }}
                className="pressable inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] px-3 py-1.5 font-medium hover:bg-[var(--surface-muted)]"
              >
                <Pencil className="h-3 w-3" /> Editar cliente
              </button>
              <button
                type="button"
                onClick={() =>
                  setPrintDoc({
                    title: `Extrato · ${selected.nome}`,
                    subtitle: `${selected.codigo} · Pedidos, parcelas e frotas`,
                    filename: `extrato-${selected.codigo.toLowerCase()}`,
                    html: buildClientStatementHtml(db, selected.id, user.nome),
                  })
                }
                className="pressable liquid-glass inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-semibold text-[var(--ink)]"
              >
                <FileText className="h-3 w-3" /> Extrato do Cliente (A4)
              </button>
              {selectedMapsHref ? (
                <a
                  href={selectedMapsHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="pressable inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] px-3 py-1.5 font-semibold text-[var(--ink)] hover:border-[var(--accent)] hover:bg-[var(--surface-muted)]"
                >
                  <MapPin className="h-3 w-3 text-[var(--accent-text)]" /> Google Maps
                </a>
              ) : null}
            </div>

            <dl className="grid grid-cols-[100px_1fr] gap-y-2 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-3.5">
              <dt className="text-[var(--ink-3)]">Telefone</dt>
              <dd className="font-medium">{formatPhone(selected.fone) || '—'}</dd>
              <dt className="text-[var(--ink-3)]">E-mail</dt>
              <dd>{selected.email || '—'}</dd>
              <dt className="text-[var(--ink-3)]">Cidade</dt>
              <dd>{selected.cidade || '—'}</dd>
              <dt className="text-[var(--ink-3)]">Endereço</dt>
              <dd>{selected.endereco || '—'}</dd>
            </dl>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-[11px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
                  Veículos / unidades do conjunto ({selectedFleet.length})
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setEditingVehicle(null);
                    setVehicleModalOpen(true);
                  }}
                  className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--ink)] px-3 py-1 text-[11px] font-semibold text-white"
                >
                  <Plus className="h-3 w-3" /> Veículo
                </button>
              </div>
              {selectedFleet.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--line)] py-6 text-center text-xs text-[var(--ink-3)]">
                  Nenhum veículo ativo vinculado a este cliente.
                </div>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {selectedFleet.map((v) => (
                    <div key={v.id} className="rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-3 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="mono rounded bg-[var(--ink)] px-2 py-0.5 text-[11px] font-bold text-white">
                          {v.placa}
                        </span>
                        <span className="num text-[11px] font-semibold text-[var(--ink-2)]">
                          {v.comprimento ? `${v.comprimento} m` : ''}
                        </span>
                      </div>
                      <div className="mt-1.5 font-medium text-[var(--ink)]">{v.tipo}</div>
                      <div className="text-[11px] text-[var(--ink-3)]">{v.modelo || '—'}</div>
                      <div className="mt-2.5 flex flex-wrap gap-1 border-t border-[var(--line)] pt-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingVehicle(v);
                            setVehicleModalOpen(true);
                          }}
                          className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2 py-0.5 text-[10.5px] font-medium"
                        >
                          <Pencil className="h-2.5 w-2.5" /> Editar
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            confirmWithPassword({
                              title: `Transferir veículo ${v.placa}`,
                              description: `Confirme com usuário e senha para alterar o proprietário de ${v.placa}.`,
                              actionLabel: `Transferir veículo ${v.placa}`,
                              requiredRoles: ['admin', 'gestor'],
                              onAuthorized: () => setTransferringVehicle(v),
                            })
                          }
                          className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2 py-0.5 text-[10.5px] font-medium"
                        >
                          <ArrowRightLeft className="h-2.5 w-2.5" /> Mudar cliente
                        </button>
                        <button
                          type="button"
                          onClick={() => confirmDeleteVehicle(v)}
                          className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--red-ink)]"
                        >
                          <Trash2 className="h-2.5 w-2.5" /> Excluir
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="text-[11px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
                  Histórico de pedidos ({selectedOrders.length})
                </h3>
                <button
                  type="button"
                  onClick={() => setHistoryClient(selected)}
                  className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--surface-muted)]"
                >
                  <History className="h-3 w-3 text-[var(--accent-text)]" /> Ver completo
                </button>
              </div>
              <div className="divide-y divide-[var(--line)] rounded-2xl border border-[var(--line)]">
                {selectedOrders.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(null);
                      onOpenOrder(p.id);
                    }}
                    className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs hover:bg-[var(--surface-muted)]"
                  >
                    <span>
                      <b className="mono">{p.ov || p.codigo}</b> · {formatOrderPhase(p.fase)}
                    </span>
                    <span className="num font-semibold">
                      {formatBrl(p.totalCents ?? calcOrderTotals(p, db).totalCents)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
          );
        })() : null}
      </Drawer>

      <ClientServiceHistoryModal
        client={historyClient}
        db={db}
        onClose={() => setHistoryClient(null)}
        onOpenOrder={(orderId) => {
          setHistoryClient(null);
          setSelectedId(null);
          onOpenOrder(orderId);
        }}
      />

      <ClientFormModal
        open={clientModalOpen}
        onClose={() => {
          setClientModalOpen(false);
          setEditingClient(null);
        }}
        editing={editingClient}
      />

      <VehicleFormModal
        open={vehicleModalOpen}
        onClose={() => {
          setVehicleModalOpen(false);
          setEditingVehicle(null);
        }}
        defaultClientId={selected?.id ?? db.clientes[0]?.id ?? ''}
        editing={editingVehicle}
      />

      <TransferVehicleModal
        vehicle={transferringVehicle}
        onClose={() => setTransferringVehicle(null)}
      />

      <PrintPreviewModal doc={printDoc} onClose={() => setPrintDoc(null)} />
      {inactivationModal}
      {securityModal}
    </div>
  );
};
