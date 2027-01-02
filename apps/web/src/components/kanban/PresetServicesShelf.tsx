import React, { useMemo, useRef, useState } from 'react';
import { Check, GripVertical, Layers, Pencil, Plus, Search, UserCheck } from 'lucide-react';
import { calcItem } from '../../domain/calc.js';
import { CONDICOES, UN_CURTA } from '../../domain/constants.js';
import { addDaysIso, normText, todayIso, uid } from '../../domain/dates.js';
import { formatBrl, formatNum, parseDecimal } from '../../domain/money.js';
import { activeMaterialSaldo, fifoEstimateForMaterial, getProductMaterialsSpec } from '../../domain/stockService.js';
import type { Order, OrderItem, PaymentConditionKey, Product } from '../../domain/types.js';
import { useErp } from '../../store/erpStore.js';
import { useContextMenu } from '../common/ContextMenu.js';
import { TactileToggle } from '../common/TactileToggle.js';
import { useApprovalAuthorizer } from '../orders/ApprovalAuthorizerModal.js';
import { Modal } from '../ui/Overlays.js';
import { PresetServiceModal } from './PresetServiceModal.js';

const DEFAULT_COND = (Object.keys(CONDICOES)[0] ?? 'avista') as PaymentConditionKey;

export interface PresetLaunchRequest {
  product: Product;
  targetCol: 'orc' | 'exec';
}

interface PresetServicesShelfProps {
  launchModal: PresetLaunchRequest | null;
  onOpenLaunch: (req: PresetLaunchRequest) => void;
  onCloseLaunch: () => void;
  onOrderCreated: (orderId: string) => void;
}

export const PresetServicesShelf: React.FC<PresetServicesShelfProps> = ({
  launchModal,
  onOpenLaunch,
  onCloseLaunch,
  onOrderCreated,
}) => {
  const { db, approve, saveOrder, saveProduct, notify } = useErp();
  const ctxMenu = useContextMenu();
  const { requestAuthorization, authorizerModal } = useApprovalAuthorizer();

  const [serviceSearch, setServiceSearch] = useState('');
  const [serviceCat, setServiceCat] = useState('Todas');

  const [launchClientSearch, setLaunchClientSearch] = useState('');
  const [selectedClientId, setSelectedClientId] = useState('');
  const [selectedVehicleId, setSelectedVehicleId] = useState('');
  const clientSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [launchQtd, setLaunchQtd] = useState('1');
  const [modalCol, setModalCol] = useState<'orc' | 'exec'>('orc');
  const [descontarEstoque, setDescontarEstoque] = useState(true);
  const [materialOverrides, setMaterialOverrides] = useState<Record<string, string>>({});
  const [saveSwapAsDefault, setSaveSwapAsDefault] = useState(false);

  const [prodModalOpen, setProdModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  const activeMaterials = useMemo(() => db.materiais.filter((m) => !m.inativo), [db.materiais]);

  const openPicker = (req: PresetLaunchRequest) => {
    setLaunchClientSearch('');
    setSelectedClientId(''); // Seleção obrigatória: usuário deve escolher um cliente cadastrado
    setSelectedVehicleId('');
    setLaunchQtd('1');
    setModalCol(req.targetCol);
    setDescontarEstoque(req.targetCol === 'exec');
    setMaterialOverrides({});
    setSaveSwapAsDefault(false);
    onOpenLaunch(req);
  };

  React.useEffect(() => {
    if (launchModal) {
      setLaunchClientSearch('');
      setSelectedClientId('');
      setSelectedVehicleId('');
      setLaunchQtd('1');
      setModalCol(launchModal.targetCol);
      setDescontarEstoque(launchModal.targetCol === 'exec');
      setMaterialOverrides({});
      setSaveSwapAsDefault(false);
    }
  }, [launchModal]);

  const presetServices = useMemo(() => {
    const q = normText(serviceSearch);
    return db.produtos.filter((p) => {
      if (p.inativo || p.codigo === 'SRV-AVU') return false;
      if (serviceCat !== 'Todas' && p.categoria !== serviceCat) return false;
      if (q && !normText(`${p.codigo} ${p.sku} ${p.nome} ${p.categoria}`).includes(q)) return false;
      return true;
    });
  }, [db.produtos, serviceCat, serviceSearch]);

  const serviceCategories = useMemo(
    () => [
      'Todas',
      ...Array.from(
        new Set(db.produtos.filter((p) => !p.inativo && p.codigo !== 'SRV-AVU').map((p) => p.categoria)),
      ),
    ],
    [db.produtos],
  );

  const selectedClient = useMemo(
    () => (selectedClientId ? db.clientes.find((c) => c.id === selectedClientId) ?? null : null),
    [db.clientes, selectedClientId],
  );

  const clientPickerList = useMemo(() => {
    const q = normText(launchClientSearch);
    return db.clientes.filter(
      (c) => !c.inativo && (!q || normText(`${c.nome} ${c.codigo} ${c.doc} ${c.cidade}`).includes(q)),
    );
  }, [db.clientes, launchClientSearch]);

  const launchClientVehicles = useMemo(
    () => (selectedClientId ? db.veiculos.filter((v) => v.clienteId === selectedClientId && !v.inativo) : []),
    [db.veiculos, selectedClientId],
  );

  const confirmLaunchService = () => {
    if (!launchModal) return;
    const validClient = db.clientes.find((c) => c.id === selectedClientId);
    if (!validClient) {
      notify('Selecione um dos clientes cadastrados antes de prosseguir.', 'error');
      return;
    }

    const p = launchModal.product;
    const veh = launchClientVehicles.find((v) => v.id === selectedVehicleId);
    const qtd = Math.max(1, parseDecimal(launchQtd));

    const baseSpecs = getProductMaterialsSpec(p);
    const resolvedSpecs = baseSpecs.map((s) => ({
      ...s,
      materialId: materialOverrides[s.id] || s.materialId,
    }));
    const hasOverride = resolvedSpecs.some((s, idx) => s.materialId !== baseSpecs[idx]?.materialId);

    if (hasOverride && saveSwapAsDefault) {
      saveProduct({
        id: p.id,
        sku: p.sku,
        nome: p.nome,
        categoria: p.categoria,
        unidade: p.unidade,
        materialId: resolvedSpecs[0]?.materialId ?? p.materialId,
        consumo: p.consumo,
        composicao: resolvedSpecs,
        ...(p.consumoModo ? { consumoModo: p.consumoModo } : {}),
        precoCents: p.precoCents,
        custoMOCents: 0,
        perda: p.perda,
        larguraPadrao: p.larguraPadrao,
        alturaPadrao: p.alturaPadrao,
        ...(p.kitRole ? { kitRole: p.kitRole } : {}),
      });
    }

    const rawItem: OrderItem = {
      id: uid(),
      produtoId: p.id,
      desc: p.nome,
      unid: p.unidade,
      qtd,
      larg: p.larguraPadrao || 1,
      alt: p.alturaPadrao || 1,
      comp: 1,
      precoUnitCents: p.precoCents,
      base: qtd,
      totalCents: 0,
      consumo: p.consumo,
      area: 0,
      custoCents: 0,
      ...(hasOverride ? { composicaoAvulsa: resolvedSpecs } : {}),
      ...(veh ? { veiculoId: veh.id, veiculoPlaca: veh.placa, conjuntoParte: veh.tipo } : {}),
    };
    const calcRaw = calcItem(rawItem, db);
    const specs = resolvedSpecs;

    if (modalCol === 'exec') {
      const validadeIso = addDaysIso(todayIso(), db.config.validadeOrc);
      const draftOrderPreview: Order = {
        id: 'draft-launch',
        codigo: p.sku || p.codigo || 'NOVO',
        clienteId: validClient.id,
        veiculoIds: veh ? [veh.id] : [],
        itens: [calcRaw],
        desconto: 0,
        freteCents: 0,
        condicao: DEFAULT_COND,
        formaPagamento: 'PIX',
        prazoDias: 5,
        validade: validadeIso,
        entregaTipo: 'instalacao',
        prioridade: 'normal',
        obs: `Lançamento rápido · ${p.nome}`,
        fase: 'orcamento',
        prodEtapa: 0,
        enviado: false,
        criado: Date.now(),
        vendedor: 'Sistema',
        retrabalhos: 0,
        historico: [],
        consumos: [],
        inspecoes: [],
      };

      onCloseLaunch();
      let createdOrderId: string | null = null;
      requestAuthorization({
        order: draftOrderPreview,
        initialDescontarEstoque: descontarEstoque && specs.length > 0,
        onConfirm: (authPayload) => {
          const created = saveOrder({
            ...(createdOrderId ? { id: createdOrderId } : {}),
            clienteId: validClient.id,
            veiculoIds: veh ? [veh.id] : [],
            itens: [calcRaw],
            desconto: 0,
            freteCents: 0,
            condicao: authPayload.condicao,
            modalidade: authPayload.modalidade,
            parcelasTotal: authPayload.parcelasTotal,
            formaPagamento: authPayload.formaPagamento,
            prazoDias: 5,
            validade: validadeIso,
            entregaTipo: 'instalacao',
            prioridade: 'normal',
            obs: `Lançamento rápido · ${p.nome}`,
          });
          createdOrderId = created.id;
          const ok = approve(created.id, {
            ...authPayload,
            descontarEstoque: authPayload.descontarEstoque && specs.length > 0,
          });
          if (ok) {
            onOrderCreated(created.id);
          }
          return ok;
        },
      });
      return;
    }

    const created = saveOrder({
      clienteId: validClient.id,
      veiculoIds: veh ? [veh.id] : [],
      itens: [calcRaw],
      desconto: 0,
      freteCents: 0,
      condicao: DEFAULT_COND,
      prazoDias: 5,
      validade: addDaysIso(todayIso(), db.config.validadeOrc),
      entregaTipo: 'instalacao',
      prioridade: 'normal',
      obs: `Lançamento rápido · ${p.nome}`,
    });
    onCloseLaunch();
    onOrderCreated(created.id);
  };

  return (
    <>
      <section
        aria-label="Serviços pré-estabelecidos para arrastar ao Fluxo de Execução"
        className="rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-[var(--ink)]">
                Serviços pré-estabelecidos (catálogo rápido)
              </h2>
              <span className="num rounded-full bg-[var(--lime)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--lime-ink)]">
                {presetServices.length}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[var(--ink-3)]">
              Busque e arraste qualquer serviço para Orçamentos ou Execução acima — a escolha de um cliente cadastrado é obrigatória antes de prosseguir.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-3)]" />
              <input
                value={serviceSearch}
                onChange={(e) => setServiceSearch(e.target.value)}
                placeholder="Buscar serviço por nome ou código…"
                className="h-9 w-64 rounded-full border border-[var(--line)] bg-[var(--surface-muted)] pr-4 pl-8 text-xs outline-none focus:border-[var(--ink)]"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setEditingProduct(null);
                setProdModalOpen(true);
              }}
              className="pressable liquid-glass inline-flex h-9 items-center gap-1 rounded-full px-3.5 text-xs font-semibold text-[var(--ink)]"
            >
              <Plus className="h-3.5 w-3.5" /> Novo serviço padrão
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {serviceCategories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setServiceCat(cat)}
              className={`pressable rounded-full px-3 py-1 text-[11px] font-medium ${
                serviceCat === cat
                  ? 'bg-[var(--ink)] text-white'
                  : 'border border-[var(--line)] bg-[var(--surface-muted)] text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        {presetServices.length === 0 ? (
          <div className="mt-4 rounded-2xl border border-dashed border-[var(--line)] py-8 text-center text-xs text-[var(--ink-3)]">
            Nenhum serviço pré-estabelecido encontrado para &ldquo;{serviceSearch}&rdquo;.
          </div>
        ) : (
          <div
            data-testid="preset-services-scroll"
            className="ios-scroll mt-3 grid max-h-[300px] gap-2.5 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-4"
          >
            {presetServices.map((prod) => {
              const specs = getProductMaterialsSpec(prod);
              const specsCostCents = specs.reduce((acc, s) => {
                const m = db.materiais.find((x) => x.id === s.materialId);
                return acc + (m ? fifoEstimateForMaterial(db, s.materialId, s.qtdPorUnidade, m).costCents : 0);
              }, 0);

              return (
                <div
                  key={prod.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/x-erp-product', prod.id);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onContextMenu={(e) =>
                    ctxMenu.open(
                      e,
                      [
                        { id: 'orc', label: 'Lançar em Orçamentos', onSelect: () => openPicker({ product: prod, targetCol: 'orc' }) },
                        { id: 'exec', label: 'Lançar direto em Execução', onSelect: () => openPicker({ product: prod, targetCol: 'exec' }) },
                        {
                          id: 'edit',
                          label: 'Alterar cores / preço',
                          onSelect: () => {
                            setEditingProduct(prod);
                            setProdModalOpen(true);
                          },
                        },
                      ],
                      prod.nome,
                    )
                  }
                  className="flex cursor-grab flex-col justify-between rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)]/60 p-3 active:cursor-grabbing hover:border-[var(--line-strong)] hover:bg-[var(--surface)]"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-[10.5px] text-[var(--ink-3)]">
                      <span className="mono font-semibold">{prod.sku || prod.codigo}</span>
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--ink-2)]">
                        <GripVertical className="h-3 w-3" /> Arrastar
                      </span>
                    </div>
                    <div className="mt-1.5 text-xs font-semibold text-[var(--ink)]">{prod.nome}</div>
                    <div className="mt-0.5 text-[11px] text-[var(--ink-3)]">{prod.categoria}</div>

                    {specs.length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {specs.map((s) => {
                          const mat = db.materiais.find((m) => m.id === s.materialId);
                          const colorName = mat?.cor?.trim() || mat?.nome || s.materialId;
                          return (
                            <span
                              key={s.id}
                              className="inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2 py-0.5 text-[10px] text-[var(--ink-2)]"
                            >
                              <span
                                className="h-2 w-2 rounded-full border border-black/15"
                                style={{ backgroundColor: mat?.corHex ?? '#71717A' }}
                              />
                              <span className="num font-semibold">{formatNum(s.qtdPorUnidade, 2)}</span> {mat?.unidade ?? 'm'} ·{' '}
                              {colorName.split(' ').slice(0, 2).join(' ')}
                            </span>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>

                  <div className="mt-3 space-y-1.5 border-t border-[var(--line)] pt-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="num text-xs font-bold text-[var(--ink)]">
                        {formatBrl(prod.precoCents)} / {UN_CURTA[prod.unidade]}
                      </span>
                      {specsCostCents > 0 ? (
                        <span className="num text-[10.5px] text-[var(--ink-3)]">
                          Insumos: {formatBrl(specsCostCents)}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingProduct(prod);
                          setProdModalOpen(true);
                        }}
                        className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2 py-1 text-[10.5px] font-medium text-[var(--ink-2)] hover:border-[var(--ink)] hover:text-[var(--ink)]"
                        title="Adicionar ou editar cores usadas no estoque"
                      >
                        <Pencil className="h-3.5 w-3.5" /> Cores
                      </button>
                      <button
                        type="button"
                        onClick={() => openPicker({ product: prod, targetCol: 'orc' })}
                        className="pressable rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-xs font-semibold text-[var(--ink)] hover:border-[var(--ink)]"
                      >
                        + Orç.
                      </button>
                      <button
                        type="button"
                        onClick={() => openPicker({ product: prod, targetCol: 'exec' })}
                        className="pressable rounded-full bg-[var(--ink)] px-2.5 py-1 text-xs font-semibold text-white"
                      >
                        + Exec.
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <Modal
        open={Boolean(launchModal)}
        onClose={onCloseLaunch}
        size="md"
        title={
          <span className="flex items-center gap-2">
            <UserCheck className="h-4 w-4 text-[var(--green)]" />
            <span>Para qual cliente deseja lançar este serviço?</span>
          </span>
        }
        subtitle={
          launchModal
            ? `${launchModal.product.nome} (${formatBrl(launchModal.product.precoCents)} / ${UN_CURTA[launchModal.product.unidade]})`
            : ''
        }
        footer={
          <>
            <span className="text-[11px] text-[var(--ink-3)]">
              {selectedClientId ? 'Cliente selecionado e validado.' : 'Escolha um cliente cadastrado para continuar.'}
            </span>
            <span className="flex-1" />
            <button
              type="button"
              onClick={onCloseLaunch}
              className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={!selectedClientId}
              onClick={confirmLaunchService}
              className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--ink)] px-5 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Check className="h-3.5 w-3.5 text-[var(--accent-ink)]" />
              Prosseguir com lançamento
            </button>
          </>
        }
      >
        {launchModal ? (
          <div className="space-y-4 text-xs">
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label htmlFor="launch-client-search" className="font-semibold text-[var(--ink)]">
                  1. Escolha o cliente cadastrado *
                </label>
                <span className={`text-[11px] ${selectedClient ? 'font-semibold text-[var(--accent-text)]' : 'text-[var(--ink-3)]'}`}>
                  {selectedClient ? 'Cliente selecionado' : `${clientPickerList.length} encontrado(s)`}
                </span>
              </div>
              <div className="relative mb-2">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-3)]"
                />
                <input
                  ref={clientSearchInputRef}
                  id="launch-client-search"
                  type="search"
                  value={launchClientSearch}
                  onChange={(e) => {
                    setLaunchClientSearch(e.target.value);
                    if (selectedClientId) {
                      setSelectedClientId('');
                      setSelectedVehicleId('');
                    }
                  }}
                  placeholder="Filtrar cliente por nome, CPF/CNPJ ou cidade…"
                  className="h-11 w-full rounded-full border border-[var(--line-strong)] bg-[var(--surface-muted)] pr-4 pl-9 text-xs text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus:border-[var(--accent)]"
                />
              </div>
              {db.clientes.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--red)]/40 bg-[var(--red-soft)] p-3 text-[var(--red)]">
                  Nenhum cliente cadastrado no sistema. Cadastre um cliente na aba Clientes primeiro.
                </div>
              ) : selectedClient ? (
                <div
                  data-testid="selected-client-bar"
                  className="flex min-h-11 items-center justify-between gap-3 rounded-2xl border border-[var(--accent)] bg-[var(--accent-soft)] px-3.5 py-2 text-[var(--ink)]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--accent-text)]" />
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-[var(--ink)]">{selectedClient.nome}</div>
                      <div className="truncate text-[10.5px] text-[var(--ink-2)]">
                        {selectedClient.codigo} · {selectedClient.cidade || '—'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Trocar cliente selecionado"
                    onClick={() => {
                      setSelectedClientId('');
                      setSelectedVehicleId('');
                      setLaunchClientSearch('');
                      clientSearchInputRef.current?.focus();
                    }}
                    className="pressable inline-flex h-10 shrink-0 items-center rounded-full border border-[var(--accent)] bg-[var(--surface)] px-4 text-xs font-semibold text-[var(--accent-text)] hover:bg-[var(--accent-soft)]"
                  >
                    Trocar
                  </button>
                </div>
              ) : clientPickerList.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--line)] px-3 py-4 text-center text-[var(--ink-3)]">
                  Nenhum cliente encontrado para &ldquo;{launchClientSearch}&rdquo;.
                </div>
              ) : (
                <div
                  role="group"
                  aria-label="Lista de clientes cadastrados"
                  className="max-h-44 space-y-1.5 overflow-y-auto pr-1"
                >
                  {clientPickerList.map((cli) => {
                    const active = selectedClientId === cli.id;
                    return (
                      <button
                        key={cli.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          setSelectedClientId(cli.id);
                          setLaunchClientSearch(`${cli.nome} (${cli.codigo})`);
                          setSelectedVehicleId('');
                        }}
                        className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-colors ${
                          active
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink)]'
                            : 'border-[var(--line)] bg-[var(--surface-muted)] text-[var(--ink)] hover:border-[var(--line-strong)]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate font-semibold">{cli.nome}</div>
                          <div className={`truncate text-[10.5px] ${active ? 'text-[var(--ink-2)]' : 'text-[var(--ink-3)]'}`}>
                            {cli.codigo} · {cli.cidade || '—'}
                          </div>
                        </div>
                        {active ? <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--accent-text)]" /> : null}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block font-medium text-[var(--ink-2)]">2. Coluna de destino</span>
                <select
                  value={modalCol}
                  onChange={(e) => setModalCol(e.target.value as 'orc' | 'exec')}
                  className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-2"
                >
                  <option value="orc">Orçamentos (negociação)</option>
                  <option value="exec">Execução (aprovar direto)</option>
                </select>
              </label>

              <label className="block">
                <span className="mb-1 block font-medium text-[var(--ink-2)]">Quantidade de kits/serviços</span>
                <input
                  type="number"
                  min="1"
                  value={launchQtd}
                  onChange={(e) => setLaunchQtd(e.target.value)}
                  className="num h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
                />
              </label>
            </div>

            {getProductMaterialsSpec(launchModal.product).length > 0 ? (
              <div className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] p-3">
                <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--ink)]">
                  <span className="flex items-center gap-1.5">
                    <Layers className="h-3.5 w-3.5" /> Composição de cores & custo previsto (troque o material se desejar)
                  </span>
                  <span className="num text-[var(--ink-2)]">
                    Total descontado est.:{' '}
                    {formatBrl(
                      getProductMaterialsSpec(launchModal.product).reduce((sum, s) => {
                        const effMatId = materialOverrides[s.id] || s.materialId;
                        const mat = db.materiais.find((m) => m.id === effMatId);
                        const mult = Math.max(1, parseDecimal(launchQtd));
                        return sum + (mat ? fifoEstimateForMaterial(db, effMatId, s.qtdPorUnidade * mult, mat).costCents : 0);
                      }, 0),
                    )}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {getProductMaterialsSpec(launchModal.product).map((s) => {
                    const effMatId = materialOverrides[s.id] || s.materialId;
                    const mat = db.materiais.find((m) => m.id === effMatId);
                    const mult = Math.max(1, parseDecimal(launchQtd));
                    const need = s.qtdPorUnidade * mult;
                    const saldo = mat ? activeMaterialSaldo(db, mat.id) : 0;
                    const est = mat ? fifoEstimateForMaterial(db, effMatId, need, mat) : { costCents: 0, valorBobinaCents: 0 };
                    const ok = saldo + 1e-6 >= need;
                    return (
                      <div
                        key={s.id}
                        className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-[11px] ${
                          ok
                            ? 'border-[var(--line)] bg-[var(--surface)] text-[var(--ink-2)]'
                            : 'border-[var(--red)]/30 bg-[var(--red-soft)] text-[var(--red)]'
                        }`}
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="h-2.5 w-2.5 rounded-full border border-black/15" style={{ backgroundColor: mat?.corHex ?? '#71717A' }} />
                          <span>
                            {formatNum(need, 2)} {mat?.unidade ?? 'm'} · <b>{formatBrl(est.costCents)}</b> (disp. {formatNum(saldo, 2)})
                          </span>
                        </div>
                        <select
                          aria-label={`Trocar material da cor ${mat?.cor || mat?.nome || s.id}`}
                          value={effMatId}
                          onChange={(e) =>
                            setMaterialOverrides((prev) => ({
                              ...prev,
                              [s.id]: e.target.value,
                            }))
                          }
                          className="h-7 max-w-[200px] rounded-lg border border-[var(--line-strong)] bg-white px-2 text-[11px] text-[var(--ink)]"
                        >
                          {activeMaterials.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.cor || opt.nome} ({opt.unidade})
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
                {Object.keys(materialOverrides).length > 0 ? (
                  <div className="flex items-center gap-2.5 text-[11px] font-medium text-[var(--ink-2)]">
                    <TactileToggle
                      id="preset-save-swap-default"
                      checked={saveSwapAsDefault}
                      onChange={setSaveSwapAsDefault}
                      aria-label="Salvar esta troca de material como novo padrão do serviço pré-estabelecido"
                    />
                    <label htmlFor="preset-save-swap-default" className="cursor-pointer">
                      Salvar esta troca de material como novo padrão do serviço pré-estabelecido
                    </label>
                  </div>
                ) : null}
                {modalCol === 'exec' ? (
                  <div className="flex items-center gap-2.5 pt-1 text-[11px] font-medium text-[var(--ink)]">
                    <TactileToggle
                      id="preset-descontar-estoque"
                      checked={descontarEstoque}
                      onChange={setDescontarEstoque}
                      aria-label="Descontar estas cores do estoque imediatamente ao enviar para execução"
                    />
                    <label htmlFor="preset-descontar-estoque" className="cursor-pointer">
                      Descontar estas cores do estoque imediatamente ao enviar para execução
                    </label>
                  </div>
                ) : null}
              </div>
            ) : null}

            {selectedClientId ? (
              <label className="block">
                <span className="mb-1 block font-medium text-[var(--ink-2)]">Veículo do cliente (opcional)</span>
                <select
                  value={selectedVehicleId}
                  onChange={(e) => setSelectedVehicleId(e.target.value)}
                  className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-2"
                >
                  <option value="">Sem veículo específico</option>
                  {launchClientVehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.placa} · {v.tipo}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
        ) : null}
      </Modal>

      <PresetServiceModal
        open={prodModalOpen}
        editingProduct={editingProduct}
        onClose={() => setProdModalOpen(false)}
      />
      {authorizerModal}
    </>
  );
};
