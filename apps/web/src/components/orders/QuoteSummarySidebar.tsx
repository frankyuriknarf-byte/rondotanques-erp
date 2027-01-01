import React, { useState } from 'react';
import { CONDICOES, ENTREGA_TIPOS, FORMAS, PRIORIDADES } from '../../domain/constants.js';
import { addBusinessDaysIso, formatDateBr, todayIso } from '../../domain/dates.js';
import { formatBrl, formatNum, parseDecimal } from '../../domain/money.js';
import { calculateRkwCosting } from '../../domain/rkwCosting.js';
import type { OrderMaterialPreview } from '../../domain/stockService.js';
import type { DeliveryType, PaymentConditionKey, Priority } from '../../domain/types.js';

interface QuoteSummaryTotals {
  subCents: number;
  totalCents: number;
  custoCents: number;
  margem: number;
}

interface QuoteSummarySidebarProps {
  totals: QuoteSummaryTotals;
  warnings: readonly string[];
  materialPreview?: OrderMaterialPreview;
  descontarEstoque?: boolean;
  onChangeDescontarEstoque?: (val: boolean) => void;
  desconto: number;
  onChangeDesconto: (val: number) => void;
  freteReais: string;
  onChangeFreteReais: (val: string) => void;
  condicao: PaymentConditionKey;
  onChangeCondicao: (val: PaymentConditionKey) => void;
  formaPagamento: string;
  onChangeFormaPagamento: (val: string) => void;
  prazoDias: number;
  onChangePrazoDias: (val: number) => void;
  expectativaEntrega: string;
  onChangeExpectativaEntrega: (val: string) => void;
  prioridade: Priority;
  onChangePrioridade: (val: Priority) => void;
  entregaTipo: DeliveryType;
  onChangeEntregaTipo: (val: DeliveryType) => void;
  obs: string;
  onChangeObs: (val: string) => void;
}

export const QuoteSummarySidebar: React.FC<QuoteSummarySidebarProps> = ({
  totals,
  warnings,
  materialPreview,
  descontarEstoque,
  onChangeDescontarEstoque,
  desconto,
  onChangeDesconto,
  freteReais,
  onChangeFreteReais,
  condicao,
  onChangeCondicao,
  formaPagamento,
  onChangeFormaPagamento,
  prazoDias,
  onChangePrazoDias,
  expectativaEntrega,
  onChangeExpectativaEntrega,
  prioridade,
  onChangePrioridade,
  entregaTipo,
  onChangeEntregaTipo,
  obs,
  onChangeObs,
}) => {
  const [showRkwInternal, setShowRkwInternal] = useState(false);
  const rkwPreview = calculateRkwCosting({
    materialsCostCents: totals.custoCents,
    laborMinutes: 60,
    salePriceCents: totals.totalCents,
    minMarginPct: 25,
  });

  return (
  <aside className="studio-panel min-w-0 space-y-3 rounded-[22px] p-4 pb-8">
    <div className="lunar-dot-display rounded-2xl p-3">
      <div className="flex items-center justify-between text-[9.5px] font-semibold tracking-[0.14em] text-[var(--ink-3)] uppercase">
        <span className="mono">RESUMO · PROPOSTA</span>
        <span className="inline-flex items-center gap-1 text-[var(--accent-text)]">
          <span className="cadillac-led" data-active="true" aria-hidden="true" />
          AO VIVO
        </span>
      </div>
      <div className="studio-display-num mt-1 text-[30px] font-light tracking-[-0.03em] text-[var(--ink)]">
        {formatBrl(totals.totalCents)}
      </div>
    </div>
    <div>
      <div className="space-y-1 border-t border-[var(--line)] pt-2 text-xs">
        <div className="flex justify-between">
          <span className="text-[var(--ink-3)]">Subtotal</span>
          <span className="num font-medium">{formatBrl(totals.subCents)}</span>
        </div>
        <div className="pt-1">
          <button
            type="button"
            onClick={() => setShowRkwInternal((v) => !v)}
            className="text-[11px] font-semibold text-[var(--ink-2)] underline decoration-dotted underline-offset-2 hover:text-[var(--ink)]"
          >
            {showRkwInternal ? 'Ocultar análise de custo e lucro interno' : 'Análise de custo e lucro interno'}
          </button>
          {showRkwInternal ? (
            <div className="mt-1.5 space-y-1 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-2 text-[11px]">
              <div className="flex justify-between">
                <span className="text-[var(--ink-3)]">Preço mínimo (sem prejuízo)</span>
                <span className="num font-semibold">{formatBrl(rkwPreview.breakevenPriceCents)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--ink-3)]">Resultado líquido</span>
                <span
                  className={`num font-bold ${
                    rkwPreview.belowMinMargin ? 'text-[var(--red-ink)]' : 'text-[var(--green-ink)]'
                  }`}
                >
                  {formatBrl(rkwPreview.profitCents)} ({formatNum(rkwPreview.marginPct, 1)}%)
                </span>
              </div>
              {rkwPreview.requiresAdminApproval ? (
                <div className="rounded-lg bg-[var(--red-soft)] px-2 py-1 text-[10.5px] font-semibold text-[var(--red-ink)]">
                  Abaixo do piso de {rkwPreview.minMarginPct}% — requer aprovação ADM (mín.{' '}
                  {formatBrl(rkwPreview.minRecommendedPriceCents)})
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
        {materialPreview?.hasRequirements ? (
          <div className="mt-1.5 space-y-1 border-t border-[var(--line)] pt-1.5">
            <div className="flex justify-between">
              <span className="text-[var(--ink-3)]">Consumo técnico de materiais</span>
              <span className="text-[11px] font-medium text-[var(--ink-2)]">
                {materialPreview.items.length} item(ns)
              </span>
            </div>
            <div className="flex flex-wrap gap-1">
              {materialPreview.items.map((req) => (
                <span
                  key={req.materialId}
                  className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                    req.suficiente
                      ? 'bg-[var(--surface)] text-[var(--ink-2)]'
                      : 'bg-[var(--red-soft)] text-[var(--red)]'
                  }`}
                >
                  <span className="h-2 w-2 rounded-full border border-black/15" style={{ backgroundColor: req.corHex }} />
                  {formatNum(req.qtdNecessaria, 2)} {req.unidade} · {req.cor.split(' ')[0]}
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>

    {warnings.length > 0 ? (
      <div className="rounded-xl border border-[var(--amber)]/30 bg-[var(--amber-soft)] p-2.5 text-[11px] text-[var(--ink)]">
        <b>Fora do padrão:</b> {warnings.join(' · ')}
      </div>
    ) : null}

    <div className="grid grid-cols-2 gap-2">
      <label className="block">
        <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Desconto (%)</span>
        <input
          type="number"
          step="0.5"
          value={desconto}
          onChange={(e) => onChangeDesconto(parseDecimal(e.target.value))}
          className="num h-8 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-right text-xs"
        />
      </label>
      <label className="block">
        <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Frete (R$)</span>
        <input
          value={freteReais}
          onChange={(e) => onChangeFreteReais(e.target.value)}
          className="num h-8 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-right text-xs"
        />
      </label>
    </div>

    <div className="grid grid-cols-2 gap-2">
      <label className="block">
        <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Condição</span>
        <select
          value={condicao}
          onChange={(e) => onChangeCondicao(e.target.value as PaymentConditionKey)}
          className="h-8 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-xs"
        >
          {Object.entries(CONDICOES).map(([k, v]) => (
            <option key={k} value={k}>
              {v.nome}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Forma definida</span>
        <select
          value={formaPagamento}
          onChange={(e) => onChangeFormaPagamento(e.target.value)}
          className="h-8 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-xs"
        >
          {FORMAS.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
      </label>
    </div>

    <div className="grid grid-cols-2 gap-2">
      <label className="block">
        <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Prazo (dias úteis)</span>
        <input
          type="number"
          value={prazoDias}
          onChange={(e) => onChangePrazoDias(Math.max(1, Math.round(parseDecimal(e.target.value))))}
          className="num h-8 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-right text-xs"
        />
      </label>
      <label className="block">
        <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Expectativa entrega</span>
        <input
          type="date"
          aria-label="Expectativa de entrega"
          value={expectativaEntrega}
          onChange={(e) => onChangeExpectativaEntrega(e.target.value)}
          className="h-8 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-xs"
        />
      </label>
    </div>

    <div className="flex items-center justify-between rounded-xl border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px]">
      <span className="text-[var(--ink-3)]">Prazo combinado se aprovar hoje</span>
      <span className="num font-semibold text-[var(--ink)]">
        {formatDateBr(addBusinessDaysIso(todayIso(), prazoDias))}
      </span>
    </div>

    <label className="block">
      <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Prioridade</span>
      <select
        value={prioridade}
        onChange={(e) => onChangePrioridade(e.target.value as Priority)}
        className="h-8 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-xs"
      >
        {PRIORIDADES.map((p) => (
          <option key={p} value={p}>
            {p}
          </option>
        ))}
      </select>
    </label>

    <label className="block">
      <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Modalidade</span>
      <select
        value={entregaTipo}
        onChange={(e) => onChangeEntregaTipo(e.target.value as DeliveryType)}
        className="h-8 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-2 text-xs"
      >
        {Object.entries(ENTREGA_TIPOS).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
    </label>

    {onChangeDescontarEstoque && materialPreview?.hasRequirements ? (
      <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-2.5 py-2 text-[11px] font-medium text-[var(--ink)]">
        <input
          type="checkbox"
          checked={Boolean(descontarEstoque)}
          onChange={(e) => onChangeDescontarEstoque(e.target.checked)}
          className="h-3.5 w-3.5 accent-[var(--ink)]"
        />
        <span>Descontar cores do estoque ao aprovar</span>
      </label>
    ) : null}

    <label className="block">
      <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Observações</span>
      <textarea
        rows={2}
        value={obs}
        onChange={(e) => onChangeObs(e.target.value)}
        className="w-full rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] p-2 text-xs"
      />
    </label>
  </aside>
  );
};
