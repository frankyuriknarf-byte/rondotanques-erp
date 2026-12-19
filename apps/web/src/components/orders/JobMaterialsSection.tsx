import React, { useMemo } from 'react';
import { AlertTriangle, CheckCircle2, Layers } from 'lucide-react';
import { calcOrderTotals } from '../../domain/calc.js';
import { formatDateTimeBr } from '../../domain/dates.js';
import { formatBrl, formatNum } from '../../domain/money.js';
import { previewOrderMaterialRequirements } from '../../domain/stockService.js';
import type { Order } from '../../domain/types.js';
import { useErp } from '../../store/erpStore.js';

interface JobMaterialsSectionProps {
  order: Order;
}

export const JobMaterialsSection: React.FC<JobMaterialsSectionProps> = ({ order }) => {
  const { db, user, deductOrderMaterials } = useErp();
  const canViewCosts = user.perfil !== 'operador';

  const preview = useMemo(() => previewOrderMaterialRequirements(order, db), [order, db]);
  const totals = useMemo(() => calcOrderTotals(order, db), [order, db]);
  const totalConsumedCents = useMemo(
    () => order.consumos.reduce((sum, c) => sum + c.custoCents, 0),
    [order.consumos],
  );
  const netAfterMaterialsCents = totals.totalCents - totalConsumedCents;
  const canDeductInPhase = ['producao', 'qualidade', 'expedicao', 'concluido'].includes(order.fase);

  return (
    <section className="space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
            <Layers className="h-3.5 w-3.5" /> Cores, bobinas e desconto do estoque
          </h4>
          <p className="text-[11px] text-[var(--ink-3)]">
            Valor pago na bobina e valor descontado ficam gravados no histórico do serviço para análise de custo futuro
          </p>
        </div>

        {!order.estoqueDescontadoEm && preview.hasRequirements ? (
          canDeductInPhase ? (
            <button
              type="button"
              onClick={() => deductOrderMaterials(order.id)}
              className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--ink)] px-3.5 py-1.5 text-xs font-semibold text-white"
            >
              {preview.allSufficient ? 'Descontar cores do estoque' : 'Descontar disponível (gerar déficit)'}
            </button>
          ) : (
            <span className="rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--ink-3)]">
              Aprove o orçamento para liberar a baixa de estoque
            </span>
          )
        ) : order.estoqueDescontadoEm ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--green-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--green)]">
            <CheckCircle2 className="h-3.5 w-3.5" /> Baixa efetuada em {formatDateTimeBr(order.estoqueDescontadoEm)}
          </span>
        ) : null}
      </div>

      {/* Prévia de cores cadastradas na composição antes da baixa automática */}
      {!order.estoqueDescontadoEm && preview.hasRequirements ? (
        <div className="space-y-1.5">
          {!preview.allSufficient ? (
            <div className="flex items-center gap-2 rounded-xl border border-[var(--amber)]/40 bg-[var(--amber-soft)] px-3 py-2 text-xs text-[var(--amber-ink)]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>
                Saldo insuficiente em uma ou mais cores. Você pode continuar: os lotes vão a 0,00 m e a diferença será reconciliada quando entrar nova compra.
              </span>
            </div>
          ) : null}

          {preview.items.map((req) => (
            <div
              key={req.materialId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-xs"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="h-3 w-3 shrink-0 rounded-full border border-black/15"
                  style={{ backgroundColor: req.corHex }}
                />
                <div className="min-w-0">
                  <div className="truncate font-semibold text-[var(--ink)]">{req.cor}</div>
                  <div className={`text-[10px] ${req.suficiente ? 'text-[var(--ink-3)]' : 'font-semibold text-[var(--red)]'}`}>
                    Consumo: {formatNum(req.qtdNecessaria, 2)} {req.unidade} · Saldo: {formatNum(req.saldoAtual, 2)} →{' '}
                    {formatNum(req.saldoApos, 2)} {req.unidade}
                  </div>
                </div>
              </div>
              {canViewCosts ? (
                <div className="num text-right text-[11px]">
                  <div className="font-semibold text-[var(--ink)]">Descontar: {formatBrl(req.custoEstimadoCents)}</div>
                  <div className="text-[10px] text-[var(--ink-3)]">Valor da bobina: {formatBrl(req.valorBobinaCents)}</div>
                </div>
              ) : null}
            </div>
          ))}

          {canViewCosts ? (
            <div className="flex items-center justify-between rounded-xl bg-[var(--surface)] px-3 py-2 text-xs">
              <span className="font-medium text-[var(--ink-2)]">Custo previsto a descontar do estoque</span>
              <b className="num text-[var(--ink)]">{formatBrl(preview.totalEstimatedCostCents)}</b>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Registro permanente já gravado no serviço */}
      {order.consumos.length > 0 ? (
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-[var(--ink-2)]">Valores gravados no serviço</div>
          {order.consumos.map((c) => {
            const mat = db.materiais.find((m) => m.id === c.materialId);
            const label = c.cor || c.materialNome || mat?.cor || mat?.nome || c.materialId;
            return (
              <div
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-3 w-3 shrink-0 rounded-full border border-black/15"
                    style={{ backgroundColor: mat?.corHex ?? '#71717A' }}
                  />
                  <div className="min-w-0">
                    <div className="font-semibold text-[var(--ink)]">
                      {label} <span className="mono text-[10px] font-normal text-[var(--ink-3)]">({c.lote})</span>
                    </div>
                    <div className="num text-[10px] text-[var(--ink-3)]">
                      Descontado: -{formatNum(c.qtd, 2)} {c.unidade}
                      {c.saldoRestante !== undefined ? ` · Saldo após baixa: ${formatNum(c.saldoRestante, 2)} ${c.unidade}` : ''}
                    </div>
                  </div>
                </div>
                {canViewCosts ? (
                  <div className="num text-right text-[11px]">
                    <div className="font-bold text-[var(--ink)]">Valor descontado: {formatBrl(c.custoCents)}</div>
                    {c.valorBobinaCents && c.valorBobinaCents > 0 ? (
                      <div className="text-[10px] text-[var(--ink-3)]">
                        Valor da bobina: {formatBrl(c.valorBobinaCents)}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}

          {canViewCosts ? (
            <div className="grid grid-cols-3 gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-xs">
              <div>
                <div className="text-[10px] text-[var(--ink-3)]">Valor do serviço</div>
                <b className="num text-[var(--ink)]">{formatBrl(totals.totalCents)}</b>
              </div>
              <div>
                <div className="text-[10px] text-[var(--ink-3)]">Custo gravado (bobinas)</div>
                <b className="num text-[var(--red)]">-{formatBrl(totalConsumedCents)}</b>
              </div>
              <div className="text-right">
                <div className="text-[10px] text-[var(--ink-3)]">Resultado pós-cores</div>
                <b className={`num ${netAfterMaterialsCents >= 0 ? 'text-[var(--green)]' : 'text-[var(--red)]'}`}>
                  {formatBrl(netAfterMaterialsCents)}
                </b>
              </div>
            </div>
          ) : null}
        </div>
      ) : !preview.hasRequirements ? (
        <div className="rounded-xl border border-dashed border-[var(--line-strong)] bg-[var(--surface)] px-3 py-2.5 text-[11px] text-[var(--ink-3)]">
          Nenhum serviço deste pedido possui cores pré-configuradas ainda. Edite o serviço na prateleira inferior para vincular cores e metragens, ou registre um lote manual abaixo.
        </div>
      ) : null}
    </section>
  );
};
