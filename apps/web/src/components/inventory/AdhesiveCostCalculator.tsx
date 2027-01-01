import React, { useMemo, useState } from 'react';
import { Calculator, Check, Layers, Plus, ShieldAlert, Trash2 } from 'lucide-react';
import { calcAdhesiveComposition, type AdhesiveCalcLineInput, type MeasureMode } from '../../domain/adhesiveCalculator.js';
import { calculateRkwCosting, simulateCoilNesting } from '../../domain/rkwCosting.js';
import { CATEGORIAS } from '../../domain/constants.js';
import { uid } from '../../domain/dates.js';
import { formatBrl, formatNum, parseDecimal, parseMoneyToCents } from '../../domain/money.js';
import { useErp } from '../../store/erpStore.js';

interface CalcLineDraft extends AdhesiveCalcLineInput {
  larguraStr: string;
  comprimentoStr: string;
  metrosStr: string;
}

export const AdhesiveCostCalculator: React.FC = () => {
  const { db, saveProduct, notify } = useErp();
  const activeMaterials = useMemo(() => db.materiais.filter((m) => !m.inativo), [db.materiais]);

  const [serviceName, setServiceName] = useState('');
  const [categoria, setCategoria] = useState<string>(CATEGORIAS[0]);
  const [dimUnit, setDimUnit] = useState<'mm' | 'cm' | 'm'>('cm');
  const [precoVendaReais, setPrecoVendaReais] = useState('450,00');
  const unitToMeters = dimUnit === 'mm' ? 0.001 : dimUnit === 'cm' ? 0.01 : 1;
  const [laborMinutes, setLaborMinutes] = useState(90);
  const [laborHourlyReais, setLaborHourlyReais] = useState('45,00');
  const [boxHourlyReais, setBoxHourlyReais] = useState('25,00');
  const [overheadPct, setOverheadPct] = useState(12);
  const [minMarginPct, setMinMarginPct] = useState(25);
  const [lines, setLines] = useState<CalcLineDraft[]>(() => [
    {
      id: uid(),
      materialId: activeMaterials[0]?.id ?? '',
      modoMedida: 'dimensoes',
      larguraM: 1,
      comprimentoM: 1,
      metrosLineares: 1,
      larguraStr: '1',
      comprimentoStr: '1',
      metrosStr: '1',
      qtdPecas: 1,
    },
  ]);

  const saleCents = parseMoneyToCents(precoVendaReais);
  const summary = useMemo(() => calcAdhesiveComposition(lines, db, saleCents), [db, lines, saleCents]);
  const draftMap = useMemo(() => new Map(lines.map((l) => [l.id, l])), [lines]);

  const nestingByLineId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof simulateCoilNesting>>();
    for (const line of lines) {
      if (line.modoMedida !== 'dimensoes' || line.larguraM <= 0 || line.comprimentoM <= 0) continue;
      const mat = db.materiais.find((m) => m.id === line.materialId);
      const coilWidth = mat && mat.largura > 0 ? mat.largura : 106;
      const isSqm = mat?.unidade === 'm²';
      const matCost = mat ? Math.max(0, Math.round(mat.custoCents)) : 0;
      map.set(
        line.id,
        simulateCoilNesting({
          coilWidth,
          pieceWidth: line.larguraM,
          pieceHeight: line.comprimentoM,
          pieceUnit: 'm',
          quantity: line.qtdPecas,
          ...(isSqm ? { costPerSqmCents: matCost } : { costPerLinearMeterCents: matCost }),
        }),
      );
    }
    return map;
  }, [db.materiais, lines]);

  const rkw = useMemo(
    () =>
      calculateRkwCosting({
        materialsCostCents: summary.custoTotalMateriaisCents,
        laborMinutes,
        laborHourlyRateCents: parseMoneyToCents(laborHourlyReais),
        boxHourlyRateCents: parseMoneyToCents(boxHourlyReais),
        overheadRatePct: overheadPct,
        salePriceCents: saleCents,
        minMarginPct,
      }),
    [boxHourlyReais, laborHourlyReais, laborMinutes, minMarginPct, overheadPct, saleCents, summary.custoTotalMateriaisCents],
  );

  const addLine = () => {
    const used = new Set(lines.map((l) => l.materialId));
    const nextMat = activeMaterials.find((m) => !used.has(m.id)) ?? activeMaterials[0];
    setLines((prev) => [
      ...prev,
      {
        id: uid(),
        materialId: nextMat?.id ?? '',
        modoMedida: 'dimensoes',
        larguraM: 1,
        comprimentoM: 1,
        metrosLineares: 1,
        larguraStr: '1',
        comprimentoStr: '1',
        metrosStr: '1',
        qtdPecas: 1,
      },
    ]);
  };

  const updateLine = (id: string, patch: Partial<CalcLineDraft>) => {
    setLines((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  };

  const removeLine = (id: string) => {
    setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.id !== id) : prev));
  };

  const handleSaveAsPreset = () => {
    if (!serviceName.trim()) {
      notify('Informe o nome do serviço para salvar na prateleira de serviços pré-estabelecidos.', 'error');
      return;
    }
    if (summary.specs.length === 0) {
      notify('Selecione ao menos uma cor/material com metragem maior que zero.', 'error');
      return;
    }
    saveProduct({
      sku: `SRV-${String(db.produtos.length + 1).padStart(3, '0')}`,
      nome: serviceName.trim(),
      categoria,
      unidade: 'un',
      materialId: summary.specs[0]?.materialId ?? '',
      consumo: summary.metrosTotais,
      consumoModo: 'fixo_servico',
      composicao: summary.specs,
      precoCents: saleCents,
      custoMOCents: rkw.laborCostCents + rkw.boxCostCents,
      perda: 0,
      larguraPadrao: 0,
      alturaPadrao: 0,
    });
    setServiceName('');
  };

  return (
    <div data-testid="adhesive-cost-calculator" className="studio-panel space-y-4 rounded-[22px] p-5 pb-16">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] pb-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--ink)]">
            <Calculator className="h-4 w-4 text-[var(--ink)]" />
            Calculadora de Metragem, Cores & Margem
          </h2>
          <p className="text-xs text-[var(--ink-3)]">
            Escolha mm, cm ou m — o custo salvo no cadastro do material já calcula a margem líquida prevista.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Unidade de medida"
            className="inline-flex rounded-full border border-[var(--line)] bg-[var(--surface-recessed)] p-0.5 text-[11px] font-bold"
          >
            {(['mm', 'cm', 'm'] as const).map((u) => (
              <button
                key={u}
                type="button"
                aria-pressed={dimUnit === u}
                onClick={() => {
                  const factor = u === 'mm' ? 1000 : u === 'cm' ? 100 : 1;
                  setDimUnit(u);
                  setLines((prev) =>
                    prev.map((l) => ({
                      ...l,
                      larguraStr: String(Math.round(l.larguraM * factor * 100) / 100),
                      comprimentoStr: String(Math.round(l.comprimentoM * factor * 100) / 100),
                      metrosStr: String(Math.round(l.metrosLineares * factor * 100) / 100),
                    })),
                  );
                }}
                className={`rounded-full px-2.5 py-0.5 transition-colors ${
                  dimUnit === u ? 'bg-[var(--ink)] text-[var(--accent-ink)]' : 'text-[var(--ink-3)] hover:text-[var(--ink)]'
                }`}
              >
                {u}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={addLine}
            className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--ink)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-ink)]"
          >
            <Plus className="h-3.5 w-3.5" /> Adicionar cor/material
          </button>
        </div>
      </div>

      {activeMaterials.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--line-strong)] p-4 text-center text-xs text-[var(--ink-3)]">
          Cadastre ao menos um material/cor no Almoxarifado para calcular custos reais de bobina.
        </div>
      ) : (
        <div className="space-y-2.5">
          {summary.linhas.map((line) => (
            <div
              key={line.id}
              className="grid items-end gap-2.5 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)]/60 p-3 text-xs sm:grid-cols-2 lg:grid-cols-[1.6fr_120px_90px_90px_80px_130px_36px]"
            >
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Cor / Material</span>
                <select
                  aria-label="Cor ou material na calculadora"
                  value={line.materialId}
                  onChange={(e) => updateLine(line.id, { materialId: e.target.value })}
                  className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-white px-2.5 text-xs"
                >
                  <option value="">Selecione…</option>
                  {activeMaterials.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.cor || m.nome} ({formatBrl(m.custoCents)}/{m.unidade})
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Modo</span>
                <select
                  value={line.modoMedida}
                  onChange={(e) => updateLine(line.id, { modoMedida: e.target.value as MeasureMode })}
                  className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-white px-2 text-xs"
                >
                  <option value="dimensoes">Larg × Comp</option>
                  <option value="linear">Metro linear</option>
                </select>
              </label>

              {line.modoMedida === 'dimensoes' ? (
                <>
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Largura ({dimUnit})</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={draftMap.get(line.id)?.larguraStr ?? String(line.larguraM)}
                      onChange={(e) =>
                        updateLine(line.id, {
                          larguraStr: e.target.value,
                          larguraM: parseDecimal(e.target.value) * unitToMeters,
                        })
                      }
                      className="num h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2.5"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Comp. ({dimUnit})</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={draftMap.get(line.id)?.comprimentoStr ?? String(line.comprimentoM)}
                      onChange={(e) =>
                        updateLine(line.id, {
                          comprimentoStr: e.target.value,
                          comprimentoM: parseDecimal(e.target.value) * unitToMeters,
                        })
                      }
                      className="num h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2.5"
                    />
                  </label>
                </>
              ) : (
                <label className="block sm:col-span-2">
                  <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Metragem utilizada (m)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={draftMap.get(line.id)?.metrosStr ?? String(line.metrosLineares)}
                    onChange={(e) =>
                      updateLine(line.id, {
                        metrosStr: e.target.value,
                        metrosLineares: parseDecimal(e.target.value),
                      })
                    }
                    className="num h-9 w-full rounded-xl border border-[var(--line-strong)] bg-white px-2.5"
                  />
                </label>
              )}

              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Peças</span>
                <input
                  type="number"
                  min={1}
                  value={line.qtdPecas}
                  onChange={(e) => updateLine(line.id, { qtdPecas: Math.max(1, Number(e.target.value) || 1) })}
                  className="num h-9 w-full rounded-xl border border-[var(--line-strong)] bg-white px-2.5"
                />
              </label>

              <div className="rounded-xl border border-[var(--line)] bg-white px-2.5 py-1.5 text-right">
                <div className="num text-[10px] text-[var(--ink-3)]">
                  {formatNum(line.metrosConsumidos, 2)} {line.unidade}
                </div>
                <div className="num font-bold text-[var(--ink)]">{formatBrl(line.custoLinhaCents)}</div>
              </div>

              <button
                type="button"
                aria-label="Remover linha da calculadora"
                onClick={() => removeLine(line.id)}
                className="pressable grid h-9 w-9 place-items-center rounded-xl border border-[var(--line)] bg-white text-[var(--ink-3)] hover:text-[var(--red)]"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>

              {(() => {
                const nest = nestingByLineId.get(line.id);
                if (!nest) return null;
                return (
                  <div className="col-span-full flex flex-wrap items-center gap-2 border-t border-[var(--line)]/70 pt-2 text-[11px] text-[var(--ink-2)]">
                    <span className="inline-flex items-center gap-1 font-semibold text-[var(--ink)]">
                      <Layers className="h-3.5 w-3.5 text-[var(--ink-3)]" />
                      Bobina {formatNum(nest.coilWidthCm / 100, 2)} m · Arranjo:{' '}
                      {nest.orientation === 'rotacionado_90'
                        ? 'Rotacionado 90°'
                        : nest.orientation === 'emenda'
                          ? 'Emenda em faixas'
                          : 'Normal'}
                    </span>
                    <span className="num rounded-full bg-white px-2 py-0.5">
                      {nest.piecesAcross} peça(s)/largura · {formatNum(nest.linearMeters, 2)} m linear
                    </span>
                    <span className="num rounded-full bg-white px-2 py-0.5">
                      Perda: {formatNum(nest.wastePct, 1)}%
                    </span>
                    {nest.reusableScrap.available ? (
                      <span className="num rounded-full bg-[var(--lime-soft)] px-2 py-0.5 font-semibold text-[var(--ink)]">
                        Retalho útil: {formatNum(nest.reusableScrap.widthCm, 0)} × {formatNum(nest.reusableScrap.lengthCm, 0)} cm ({formatNum(nest.reusableScrap.areaSqm, 2)} m²)
                      </span>
                    ) : null}
                  </div>
                );
              })()}
            </div>
          ))}
        </div>
      )}

      {/* Parâmetros de Custeio Completo RKW */}
      <div className="grid gap-2.5 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)]/50 p-3.5 text-xs sm:grid-cols-2 lg:grid-cols-5">
        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Tempo padrão (min)</span>
          <input
            type="number"
            min={0}
            value={laborMinutes}
            onChange={(e) => setLaborMinutes(Math.max(0, Number(e.target.value) || 0))}
            className="num h-8 w-full rounded-xl border border-[var(--line-strong)] bg-white px-2.5"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Aplicador (R$/h)</span>
          <input
            value={laborHourlyReais}
            onChange={(e) => setLaborHourlyReais(e.target.value)}
            className="num h-8 w-full rounded-xl border border-[var(--line-strong)] bg-white px-2.5"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Box / Equip. (R$/h)</span>
          <input
            value={boxHourlyReais}
            onChange={(e) => setBoxHourlyReais(e.target.value)}
            className="num h-8 w-full rounded-xl border border-[var(--line-strong)] bg-white px-2.5"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Rateio fixo (%)</span>
          <input
            type="number"
            min={0}
            max={80}
            value={overheadPct}
            onChange={(e) => setOverheadPct(Math.max(0, Math.min(80, Number(e.target.value) || 0)))}
            className="num h-8 w-full rounded-xl border border-[var(--line-strong)] bg-white px-2.5"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Margem mínima (%)</span>
          <input
            type="number"
            min={0}
            max={90}
            value={minMarginPct}
            onChange={(e) => setMinMarginPct(Math.max(0, Math.min(90, Number(e.target.value) || 0)))}
            className="num h-8 w-full rounded-xl border border-[var(--line-strong)] bg-white px-2.5"
          />
        </label>
      </div>

      {/* Denominador de custo RKW, ponto de equilíbrio, margem e trava mínima */}
      <div className="grid gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-4 sm:grid-cols-2 lg:grid-cols-5">
        <div>
          <span className="text-[11px] text-[var(--ink-3)]">Metragem & Materiais</span>
          <div className="num mt-0.5 text-base font-bold text-[var(--ink)]">
            {formatBrl(rkw.materialsCostCents)}
          </div>
          <div className="num text-[10.5px] text-[var(--ink-3)]">{formatNum(summary.metrosTotais, 2)} m totais</div>
        </div>
        <div>
          <span className="text-[11px] text-[var(--ink-3)]">Mão de obra + espaço + custos fixos</span>
          <div className="num mt-0.5 text-base font-bold text-[var(--ink)]">
            {formatBrl(rkw.laborCostCents + rkw.boxCostCents + rkw.overheadCostCents)}
          </div>
          <div className="num text-[10.5px] text-[var(--ink-3)]">
            Ponto de equilíbrio: <b>{formatBrl(rkw.breakevenPriceCents)}</b>
          </div>
        </div>
        <label className="block">
          <span className="text-[11px] font-medium text-[var(--ink-2)]">Preço de venda simulado (R$)</span>
          <input
            aria-label="Preço de venda simulado"
            value={precoVendaReais}
            onChange={(e) => setPrecoVendaReais(e.target.value)}
            className="num mt-0.5 h-9 w-full rounded-xl border border-[var(--line-strong)] bg-white px-3 text-sm font-bold"
          />
        </label>
        <div>
          <span className="text-[11px] text-[var(--ink-3)]">Lucro líquido real</span>
          <div
            className={`num mt-0.5 text-base font-bold ${
              rkw.belowMinMargin
                ? 'text-[var(--red-ink)]'
                : rkw.profitCents >= 0
                  ? 'text-[var(--green-ink)]'
                  : 'text-[var(--red-ink)]'
            }`}
          >
            {formatBrl(rkw.profitCents)} ({formatNum(rkw.marginPct, 1)}%)
          </div>
          <div className="num text-[10.5px] text-[var(--ink-3)]">
            Mínimo p/ {rkw.minMarginPct}%: {formatBrl(rkw.minRecommendedPriceCents)}
          </div>
        </div>
        <div className="flex items-center">
          {rkw.requiresAdminApproval ? (
            <div className="flex items-center gap-1.5 rounded-xl border border-[var(--red)]/40 bg-[var(--red-soft)] px-2.5 py-2 text-[11px] font-semibold text-[var(--red-ink)]">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              Abaixo da margem mínima ({rkw.minMarginPct}%): exige aprovação ADM
            </div>
          ) : (
            <div className="rounded-xl border border-[var(--green)]/30 bg-[var(--green-soft)] px-2.5 py-2 text-[11px] font-semibold text-[var(--green-ink)]">
              Margem dentro da política ({rkw.minMarginPct}%+)
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-2.5 border-t border-[var(--line)] pt-3 text-xs">
        <label className="min-w-[220px] flex-1">
          <span className="mb-1 block font-medium text-[var(--ink-2)]">Salvar composição como serviço pré-estabelecido</span>
          <input
            value={serviceName}
            onChange={(e) => setServiceName(e.target.value)}
            placeholder="Ex: Painel Refletivo 26 Metros"
            className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
          />
        </label>
        <label className="w-[180px]">
          <span className="mb-1 block font-medium text-[var(--ink-2)]">Categoria</span>
          <select
            value={categoria}
            onChange={(e) => setCategoria(e.target.value)}
            className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-2.5"
          >
            {CATEGORIAS.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={handleSaveAsPreset}
          className="pressable inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--ink)] px-4 text-xs font-semibold text-white"
        >
          <Check className="h-3.5 w-3.5 text-[var(--accent-ink)]" /> Salvar no catálogo de serviços
        </button>
      </div>
    </div>
  );
};
