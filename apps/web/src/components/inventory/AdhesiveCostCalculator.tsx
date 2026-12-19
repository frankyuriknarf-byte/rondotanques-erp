import React, { useMemo, useState } from 'react';
import { Calculator, Check, Plus, Trash2 } from 'lucide-react';
import { calcAdhesiveComposition, type AdhesiveCalcLineInput, type MeasureMode } from '../../domain/adhesiveCalculator.js';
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
  const [precoVendaReais, setPrecoVendaReais] = useState('450,00');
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
      custoMOCents: 0,
      perda: 0,
      larguraPadrao: 0,
      alturaPadrao: 0,
    });
    setServiceName('');
  };

  return (
    <div data-testid="adhesive-cost-calculator" className="space-y-4 rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] pb-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--ink)]">
            <Calculator className="h-4 w-4 text-[var(--ink)]" />
            Calculadora de Metragem, Cores & Margem
          </h2>
          <p className="text-xs text-[var(--ink-3)]">
            Calcule o gasto de cada cor/material (ex.: 1,00 m × 1,00 m de Laranja Refletivo + demais cores) até chegar ao custo real e margem líquida do serviço.
          </p>
        </div>
        <button
          type="button"
          onClick={addLine}
          className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--ink)] px-3.5 py-1.5 text-xs font-semibold text-white"
        >
          <Plus className="h-3.5 w-3.5 text-[var(--lime)]" /> Adicionar cor/material
        </button>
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
                    <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Largura (m)</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={draftMap.get(line.id)?.larguraStr ?? String(line.larguraM)}
                      onChange={(e) =>
                        updateLine(line.id, {
                          larguraStr: e.target.value,
                          larguraM: parseDecimal(e.target.value),
                        })
                      }
                      className="num h-9 w-full rounded-xl border border-[var(--line-strong)] bg-white px-2.5"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Comp. (m)</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={draftMap.get(line.id)?.comprimentoStr ?? String(line.comprimentoM)}
                      onChange={(e) =>
                        updateLine(line.id, {
                          comprimentoStr: e.target.value,
                          comprimentoM: parseDecimal(e.target.value),
                        })
                      }
                      className="num h-9 w-full rounded-xl border border-[var(--line-strong)] bg-white px-2.5"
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
            </div>
          ))}
        </div>
      )}

      {/* Denominador de custo, margem e salvamento direto */}
      <div className="grid gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-4 sm:grid-cols-4">
        <div>
          <span className="text-[11px] text-[var(--ink-3)]">Metragem total</span>
          <div className="num mt-0.5 text-lg font-bold text-[var(--ink)]">{formatNum(summary.metrosTotais, 2)} m</div>
        </div>
        <div>
          <span className="text-[11px] text-[var(--ink-3)]">Custo total de materiais</span>
          <div className="num mt-0.5 text-lg font-bold text-[var(--ink)]">
            {formatBrl(summary.custoTotalMateriaisCents)}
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
          <span className="text-[11px] text-[var(--ink-3)]">Margem líquida</span>
          <div
            className={`num mt-0.5 text-lg font-bold ${
              summary.lucroCents >= 0 ? 'text-[var(--green-ink)]' : 'text-[var(--red-ink)]'
            }`}
          >
            {formatBrl(summary.lucroCents)} ({formatNum(summary.margemPct, 1)}%)
          </div>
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
          <Check className="h-3.5 w-3.5 text-[var(--lime)]" /> Salvar no catálogo de serviços
        </button>
      </div>
    </div>
  );
};
