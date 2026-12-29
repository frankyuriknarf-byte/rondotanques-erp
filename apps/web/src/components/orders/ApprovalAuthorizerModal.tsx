import React, { useCallback, useMemo, useState } from 'react';
import { AlertTriangle, Building2, Check, ShieldCheck, UserCheck } from 'lucide-react';
import { calcOrderTotals } from '../../domain/calc.js';
import { formatBrl, formatNum, splitInstallments } from '../../domain/money.js';
import { CONDICOES, FORMAS, AVISTA_FORMAS } from '../../domain/constants.js';
import { previewOrderMaterialRequirements } from '../../domain/stockService.js';
import type {
  Order,
  OrderAuthorizer,
  PaymentConditionKey,
  PaymentModality,
  ServiceMaterialSpec,
} from '../../domain/types.js';
import { uid } from '../../domain/dates.js';
import { parseDecimal } from '../../domain/money.js';
import { useErp } from '../../store/erpStore.js';
import { Modal } from '../ui/Overlays.js';

export interface ApprovalConfirmPayload {
  autorizador: OrderAuthorizer;
  descontarEstoque: boolean;
  allowDeficit: boolean;
  condicao: PaymentConditionKey;
  modalidade: PaymentModality;
  parcelasTotal: number;
  formaPagamento: string;
  avulsoSpecsByItemId?: Record<string, ServiceMaterialSpec[]>;
  semConsumoMaterial?: boolean;
}

export interface ApprovalRequest {
  order: Order;
  initialDescontarEstoque?: boolean;
  onConfirm: (payload: ApprovalConfirmPayload) => unknown;
}

export function useApprovalAuthorizer() {
  const { db, user } = useErp();
  const [request, setRequest] = useState<ApprovalRequest | null>(null);

  const [tipo, setTipo] = useState<'cliente' | 'empresa'>('cliente');
  const [nome, setNome] = useState('');
  const [cargo, setCargo] = useState('');
  const [documento, setDocumento] = useState('');
  const [contato, setContato] = useState('');

  const [condicao, setCondicao] = useState<PaymentConditionKey>('avista');
  const [formaPagamento, setFormaPagamento] = useState<string>('PIX');
  const [modalidade, setModalidade] = useState<PaymentModality>('avista');
  const [parcelasTotal, setParcelasTotal] = useState<number>(2);
  const [descontarEstoque, setDescontarEstoque] = useState<boolean>(true);
  const [semConsumoMaterial, setSemConsumoMaterial] = useState<boolean>(false);
  const [inlineMatByItem, setInlineMatByItem] = useState<Record<string, { materialId: string; qtd: string }>>({});
  const [errorMsg, setErrorMsg] = useState('');

  const activeMaterials = useMemo(() => db.materiais.filter((m) => !m.inativo), [db.materiais]);

  const requestAuthorization = useCallback(
    (req: ApprovalRequest) => {
      const cli = db.clientes.find((c) => c.id === req.order.clienteId);
      const prevAuth = req.order.autorizador;

      setTipo(prevAuth?.tipo ?? 'cliente');
      setNome(prevAuth?.nome ?? '');
      setCargo(prevAuth?.cargo ?? '');
      setDocumento(prevAuth?.documento ?? (cli?.doc || ''));
      setContato(prevAuth?.contato ?? (cli?.fone || cli?.email || ''));

      const initCond = req.order.condicao;
      const initForma = req.order.formaPagamento || FORMAS[0] || 'PIX';
      const condParcs = Object.hasOwn(CONDICOES, initCond) ? CONDICOES[initCond].parc.length : 1;
      const initMod: PaymentModality =
        req.order.modalidade ??
        (condParcs <= 1 ? 'avista' : 'parcelado');

      setCondicao(initCond);
      setFormaPagamento(initForma);
      setModalidade(initMod);
      setParcelasTotal(req.order.parcelasTotal && req.order.parcelasTotal > 1 ? req.order.parcelasTotal : Math.max(2, condParcs));
      setDescontarEstoque(req.initialDescontarEstoque ?? true);
      setSemConsumoMaterial(false);
      const defaultMatId = db.materiais.find((m) => !m.inativo)?.id ?? '';
      const initMap: Record<string, { materialId: string; qtd: string }> = {};
      for (const it of req.order.itens) {
        if (it.custom && (!it.composicaoAvulsa || it.composicaoAvulsa.length === 0)) {
          initMap[it.id] = { materialId: defaultMatId, qtd: '1' };
        }
      }
      setInlineMatByItem(initMap);
      setErrorMsg('');
      setRequest(req);
    },
    [db.clientes, db.materiais],
  );

  const missingCustomItems = useMemo(
    () =>
      request
        ? request.order.itens.filter((it) => it.custom && (!it.composicaoAvulsa || it.composicaoAvulsa.length === 0))
        : [],
    [request],
  );

  const preview = useMemo(() => {
    if (!request) return null;
    if (semConsumoMaterial || Object.keys(inlineMatByItem).length === 0) {
      return previewOrderMaterialRequirements(request.order, db);
    }
    const effectiveOrder: Order = {
      ...request.order,
      itens: request.order.itens.map((it) => {
        if (!it.custom || (it.composicaoAvulsa && it.composicaoAvulsa.length > 0)) return it;
        const inline = inlineMatByItem[it.id];
        if (!inline?.materialId) return it;
        const qty = Number(inline.qtd.replace(',', '.'));
        if (!Number.isFinite(qty) || qty <= 0) return it;
        return {
          ...it,
          composicaoAvulsa: [{ id: `preview-${it.id}`, materialId: inline.materialId, qtdPorUnidade: qty }],
        };
      }),
    };
    return previewOrderMaterialRequirements(effectiveOrder, db);
  }, [db, inlineMatByItem, request, semConsumoMaterial]);

  const linkedClient = useMemo(
    () => (request ? db.clientes.find((c) => c.id === request.order.clienteId) ?? null : null),
    [db.clientes, request],
  );

  const fillFromClient = () => {
    if (!linkedClient) return;
    setTipo('cliente');
    setNome(linkedClient.nome);
    setCargo('Solicitante / Responsável');
    setDocumento(linkedClient.doc || '');
    setContato(linkedClient.fone || linkedClient.email || '');
  };

  const fillFromTeam = (memberName: string, roleLabel: string) => {
    setTipo('empresa');
    setNome(memberName);
    setCargo(roleLabel || 'Responsável operacional');
    setDocumento(db.config.cnpj || '');
    setContato(db.config.fone || db.config.email || '');
  };

  const orderTotalCents = request ? (request.order.totalCents ?? calcOrderTotals(request.order, db).totalCents) : 0;
  const planPreview = useMemo(
    () =>
      splitInstallments(orderTotalCents, {
        modalidade,
        parcelasTotal: modalidade === 'avista' ? 1 : parcelasTotal,
      }),
    [modalidade, orderTotalCents, parcelasTotal],
  );

  const canSubmit =
    nome.trim().length >= 2 &&
    cargo.trim().length >= 2 &&
    documento.trim().length >= 5 &&
    contato.trim().length >= 4;

  const handleConfirm = (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!request) return;
    if (!canSubmit) {
      setErrorMsg('Preencha nome, cargo/função, documento e contato de quem autorizou o serviço.');
      return;
    }

    const autorizador: OrderAuthorizer = {
      tipo,
      nome: nome.trim(),
      cargo: cargo.trim(),
      documento: documento.trim(),
      contato: contato.trim(),
      autorizadoEm: Date.now(),
      registradoPor: user.nome,
    };

    let avulsoSpecsByItemId: Record<string, ServiceMaterialSpec[]> | undefined;
    if (missingCustomItems.length > 0 && !semConsumoMaterial) {
      const built: Record<string, ServiceMaterialSpec[]> = {};
      for (const it of missingCustomItems) {
        const entry = inlineMatByItem[it.id];
        const qtdVal = parseDecimal(entry?.qtd ?? '');
        if (!entry?.materialId || qtdVal <= 0) {
          setErrorMsg(
            `Selecione uma cor/insumo e metragem (> 0) para "${it.desc}" ou marque "Serviço sem consumo físico de adesivo/material".`,
          );
          return;
        }
        built[it.id] = [{ id: uid(), materialId: entry.materialId, qtdPorUnidade: qtdVal }];
      }
      avulsoSpecsByItemId = built;
    }

    const hasEffectiveReqs =
      Boolean(preview?.hasRequirements) || Boolean(avulsoSpecsByItemId && Object.keys(avulsoSpecsByItemId).length > 0);

    const ok = request.onConfirm({
      autorizador,
      descontarEstoque: !semConsumoMaterial && descontarEstoque && hasEffectiveReqs,
      allowDeficit: true,
      condicao,
      modalidade,
      parcelasTotal: modalidade === 'avista' ? 1 : parcelasTotal,
      formaPagamento,
      ...(avulsoSpecsByItemId ? { avulsoSpecsByItemId } : {}),
      ...(semConsumoMaterial ? { semConsumoMaterial: true } : {}),
    });
    if (ok !== false) {
      setRequest(null);
    }
  };

  const authorizerModal = (
    <Modal
      open={Boolean(request)}
      onClose={() => setRequest(null)}
      size="wide"
      title={
        <span className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-[var(--green)]" />
          <span>Autorização para início da Execução · {request?.order.codigo ?? ''}</span>
        </span>
      }
      subtitle="Registre o responsável autorizador (rastreabilidade obrigatória) e confirme pagamento único da ordem."
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <span className="text-xs text-[var(--ink-3)]">
            {modalidade === 'avista'
              ? `À vista (${formaPagamento})`
              : `Parcelado em ${planPreview.length}x (${formatBrl(planPreview[0]?.valorCents ?? 0)} / mês)`}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setRequest(null)}
              className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium text-[var(--ink-2)]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="authorizer-approve-form"
              disabled={!canSubmit}
              className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--ink)] px-5 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Check className="h-3.5 w-3.5 text-[var(--accent-ink)]" /> Autorizar e iniciar Execução
            </button>
          </div>
        </div>
      }
    >
      {request ? (
        <form id="authorizer-approve-form" onSubmit={handleConfirm} className="space-y-4 text-xs">
          {/* Tipo + atalhos de preenchimento */}
          <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-3.5">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-full bg-[var(--surface)] p-0.5 shadow-xs">
                <button
                  type="button"
                  onClick={() => setTipo('cliente')}
                  className={`pressable inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                    tipo === 'cliente' ? 'bg-[var(--ink)] text-white' : 'text-[var(--ink-2)]'
                  }`}
                >
                  <UserCheck className="h-3.5 w-3.5" /> Cliente / Solicitante
                </button>
                <button
                  type="button"
                  onClick={() => setTipo('empresa')}
                  className={`pressable inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                    tipo === 'empresa' ? 'bg-[var(--ink)] text-white' : 'text-[var(--ink-2)]'
                  }`}
                >
                  <Building2 className="h-3.5 w-3.5" /> Responsável da Empresa
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {tipo === 'cliente' && linkedClient ? (
                  <button
                    type="button"
                    onClick={fillFromClient}
                    className="pressable rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 py-1 text-xs font-semibold text-[var(--ink)]"
                  >
                    Preencher com {linkedClient.nome}
                  </button>
                ) : null}
                {tipo === 'empresa' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => fillFromTeam(user.nome, user.perfil === 'admin' ? 'Administrador' : 'Gestor')}
                      className="pressable rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 py-1 text-xs font-semibold text-[var(--ink)]"
                    >
                      Usar operador ({user.nome})
                    </button>
                    {db.equipe.slice(0, 3).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => fillFromTeam(m.nome, m.funcao)}
                        className="pressable rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-xs text-[var(--ink-2)]"
                      >
                        {m.nome}
                      </button>
                    ))}
                  </>
                ) : null}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block font-medium text-[var(--ink-2)]">Nome completo do autorizador *</span>
                <input
                  value={nome}
                  onChange={(e) => setNome(e.target.value)}
                  placeholder="Ex: João Batista ou Responsável da frota"
                  required
                  className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs outline-none focus:border-[var(--ink)]"
                />
              </label>
              <label className="block">
                <span className="mb-1 block font-medium text-[var(--ink-2)]">Cargo ou função *</span>
                <input
                  value={cargo}
                  onChange={(e) => setCargo(e.target.value)}
                  placeholder="Ex: Encarregado de Frota, Sócio, Comprador"
                  required
                  className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs outline-none focus:border-[var(--ink)]"
                />
              </label>
              <label className="block">
                <span className="mb-1 block font-medium text-[var(--ink-2)]">Documento (CPF / CNPJ / RG) *</span>
                <input
                  value={documento}
                  onChange={(e) => setDocumento(e.target.value)}
                  placeholder="CPF ou CNPJ"
                  required
                  className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs outline-none focus:border-[var(--ink)]"
                />
              </label>
              <label className="block">
                <span className="mb-1 block font-medium text-[var(--ink-2)]">Contato (Telefone ou E-mail) *</span>
                <input
                  value={contato}
                  onChange={(e) => setContato(e.target.value)}
                  placeholder="(69) 99999-9999 ou e-mail"
                  required
                  className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs outline-none focus:border-[var(--ink)]"
                />
              </label>
            </div>
          </div>

          {/* Forma de pagamento e modalidade (À vista vs Parcelado 1 de N) */}
          <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-3.5">
            <div className="mb-2 font-semibold text-[var(--ink)]">
              Condição financeira única da ordem ({formatBrl(orderTotalCents)})
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block">
                <span className="mb-1 block font-medium text-[var(--ink-2)]">Modalidade</span>
                <select
                  aria-label="Modalidade de pagamento"
                  value={modalidade}
                  onChange={(e) => {
                    const m = e.target.value as PaymentModality;
                    setModalidade(m);
                    if (m === 'avista') setCondicao('avista');
                    else if (condicao === 'avista') setCondicao('30_60');
                  }}
                  className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-xs"
                >
                  <option value="avista">À vista (pagamento único)</option>
                  <option value="parcelado">Parcelado / A prazo (1 de N)</option>
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block font-medium text-[var(--ink-2)]">Forma pré-definida</span>
                <select
                  aria-label="Forma de pagamento"
                  value={formaPagamento}
                  onChange={(e) => {
                    const next = e.target.value;
                    setFormaPagamento(next);
                    if (AVISTA_FORMAS.has(next)) {
                      setModalidade('avista');
                      setCondicao('avista');
                    }
                  }}
                  className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-xs"
                >
                  {FORMAS.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </label>
              {modalidade === 'parcelado' ? (
                <label className="block">
                  <span className="mb-1 block font-medium text-[var(--ink-2)]">Parcelas (ex: 1 de {parcelasTotal})</span>
                  <select
                    aria-label="Quantidade de parcelas"
                    value={parcelasTotal}
                    onChange={(e) => setParcelasTotal(Number(e.target.value))}
                    className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-xs"
                  >
                    {[2, 3, 4, 5, 6, 8, 10, 12].map((n) => (
                      <option key={n} value={n}>
                        {n} parcelas ({formatBrl(Math.round(orderTotalCents / n))}/mês)
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <div className="flex items-end pb-1.5 text-xs text-[var(--green-ink)]">
                  Pagamento à vista: sem geração de 1 de 1.
                </div>
              )}
            </div>
          </div>

          {/* Vínculo rápido de cor/material para itens avulsos que chegaram sem composição */}
          {missingCustomItems.length > 0 ? (
            <div
              data-testid="inline-avulso-material-picker"
              className="space-y-2.5 rounded-2xl border border-[var(--amber)]/45 bg-[var(--amber-soft)]/50 p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[var(--ink)]">
                  Vínculo rápido de cor/material para itens avulsos ({missingCustomItems.length})
                </span>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-[var(--ink-2)]">
                  <input
                    type="checkbox"
                    checked={semConsumoMaterial}
                    onChange={(e) => setSemConsumoMaterial(e.target.checked)}
                  />
                  <span>Serviço sem consumo físico de adesivo/material</span>
                </label>
              </div>
              {!semConsumoMaterial ? (
                activeMaterials.length === 0 ? (
                  <p className="text-[11px] text-[var(--ink-2)]">
                    Nenhum material cadastrado no almoxarifado. Marque a opção acima para aprovar sem baixa física ou cadastre o material no Almoxarifado.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {missingCustomItems.map((it) => {
                      const cur = inlineMatByItem[it.id] ?? { materialId: activeMaterials[0]?.id ?? '', qtd: '1' };
                      return (
                        <div
                          key={it.id}
                          className="grid items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-2.5 sm:grid-cols-[1.2fr_1.4fr_110px]"
                        >
                          <div className="truncate font-semibold text-[var(--ink)]" title={it.desc}>
                            {it.desc}
                          </div>
                          <select
                            aria-label={`Material para ${it.desc}`}
                            value={cur.materialId}
                            onChange={(e) =>
                              setInlineMatByItem((prev) => ({
                                ...prev,
                                [it.id]: { ...cur, materialId: e.target.value },
                              }))
                            }
                            className="h-8 rounded-lg border border-[var(--line-strong)] px-2 text-xs"
                          >
                            {activeMaterials.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.cor || m.nome} ({m.unidade})
                              </option>
                            ))}
                          </select>
                          <input
                            aria-label={`Metragem para ${it.desc}`}
                            type="text"
                            value={cur.qtd}
                            onChange={(e) =>
                              setInlineMatByItem((prev) => ({
                                ...prev,
                                [it.id]: { ...cur, qtd: e.target.value },
                              }))
                            }
                            placeholder="Metros"
                            className="num h-8 rounded-lg border border-[var(--line-strong)] px-2 text-xs"
                          />
                        </div>
                      );
                    })}
                  </div>
                )
              ) : null}
            </div>
          ) : null}

          {/* Preview de baixa de cores & metas de 5m / déficit */}
          {preview?.hasRequirements ? (
            <div className="space-y-2 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-3.5">
              <label className="flex items-center gap-2 font-semibold text-[var(--ink)]">
                <input
                  type="checkbox"
                  checked={descontarEstoque}
                  onChange={(e) => setDescontarEstoque(e.target.checked)}
                />
                <span>Descontar metragens automaticamente do almoxarifado ao iniciar</span>
              </label>

              <div className="space-y-1.5">
                {preview.items.map((item) => (
                  <div
                    key={item.materialId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="h-3 w-3 shrink-0 rounded-full border border-black/15"
                        style={{ backgroundColor: item.corHex }}
                      />
                      <span className="font-semibold text-[var(--ink)]">{item.cor}</span>
                      <span className="num text-[var(--ink-2)]">
                        −{formatNum(item.qtdNecessaria, 2)} {item.unidade}
                      </span>
                    </div>
                    <div className="num text-right text-xs">
                      <span className="text-[var(--ink-2)]">
                        Atual {formatNum(item.saldoAtual, 2)} → {formatNum(item.saldoApos, 2)} {item.unidade}
                      </span>
                      {item.deficitMeters > 0 ? (
                        <span className="ml-2 rounded-full bg-[var(--red-soft)] px-2 py-0.5 font-bold text-[var(--red-ink)]">
                          Déficit +{formatNum(item.deficitMeters, 2)} {item.unidade} (pendente de compra)
                        </span>
                      ) : item.belowMin5m ? (
                        <span className="ml-2 rounded-full bg-[var(--amber-soft)] px-2 py-0.5 font-bold text-[var(--amber-ink)]">
                          Abaixo da meta mínima de {formatNum(item.minStockMeters, 0)} m
                        </span>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>

              {descontarEstoque && preview.anyDeficit ? (
                <div className="flex items-start gap-2 rounded-xl border border-[var(--amber)]/50 bg-[var(--amber-soft)] p-2.5 text-[var(--amber-ink)]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Saldo insuficiente em uma ou mais cores. Você pode prosseguir sem bloquear o atendimento: o lote vai a 0,00 m (nunca negativo) e o déficit será compensado automaticamente quando você registrar compra de pequeno fornecedor.
                  </span>
                </div>
              ) : null}
            </div>
          ) : null}

          {errorMsg ? (
            <div className="rounded-xl border border-[var(--red)]/40 bg-[var(--red-soft)] px-3 py-2 text-xs font-medium text-[var(--red-ink)]">
              {errorMsg}
            </div>
          ) : null}
        </form>
      ) : null}
    </Modal>
  );

  return { requestAuthorization, authorizerModal };
}
