import React, { useEffect, useMemo, useState } from 'react';
import { Layers, Palette, Plus, Trash2 } from 'lucide-react';
import { materialSaldo } from '../../domain/calc.js';
import { CATEGORIAS } from '../../domain/constants.js';
import { addDaysIso, todayIso, uid } from '../../domain/dates.js';
import { formatBrl, formatNum, parseDecimal, parseMoneyToCents, round2 } from '../../domain/money.js';
import { computeCoilUnitCostCents, getProductMaterialsSpec } from '../../domain/stockService.js';
import type { Product, ServiceMaterialSpec } from '../../domain/types.js';
import { useErp } from '../../store/erpStore.js';
import { COLOR_PRESETS } from '../inventory/StockColorModals.js';
import { Modal } from '../ui/Overlays.js';

interface PresetServiceModalProps {
  open: boolean;
  editingProduct: Product | null;
  onClose: () => void;
}

export const PresetServiceModal: React.FC<PresetServiceModalProps> = ({ open, editingProduct, onClose }) => {
  const { db, saveProduct, saveMaterial, registerCoilLot, notify } = useErp();

  const [nome, setNome] = useState('');
  const [sku, setSku] = useState('');
  const [categoria, setCategoria] = useState<string>(CATEGORIAS[0]);
  const [precoReais, setPrecoReais] = useState('450,00');
  const [specs, setSpecs] = useState<ServiceMaterialSpec[]>([]);

  // Criação rápida de cor diretamente de dentro do serviço
  const [showQuickColor, setShowQuickColor] = useState(false);
  const [qcCor, setQcCor] = useState('Laranja Refletivo');
  const [qcHex, setQcHex] = useState('#F97316');
  const [qcLen, setQcLen] = useState('45');
  const [qcValorBobina, setQcValorBobina] = useState('1800,00');

  const activeMaterials = useMemo(() => db.materiais.filter((m) => !m.inativo), [db.materiais]);

  useEffect(() => {
    if (!open) return;
    if (editingProduct) {
      setNome(editingProduct.nome);
      setSku(editingProduct.sku);
      setCategoria(editingProduct.categoria);
      setPrecoReais(formatNum(editingProduct.precoCents / 100, 2));
      setSpecs(getProductMaterialsSpec(editingProduct));
    } else {
      setNome('');
      setSku(`SRV-${String(db.produtos.length + 1).padStart(3, '0')}`);
      setCategoria(CATEGORIAS[0]);
      setPrecoReais('450,00');
      setSpecs([]);
    }
    setShowQuickColor(false);
    setQcCor('Laranja Refletivo');
    setQcHex('#F97316');
    setQcLen('45');
    setQcValorBobina('1800,00');
  }, [open, editingProduct, db.produtos.length]);

  const handleAddSpecRow = () => {
    const usedIds = new Set(specs.map((s) => s.materialId));
    const candidate = activeMaterials.find((m) => !usedIds.has(m.id)) ?? activeMaterials[0];
    if (!candidate) {
      setShowQuickColor(true);
      notify('Cadastre uma cor/insumo no estoque para vincular ao serviço.', 'info');
      return;
    }
    setSpecs((prev) => [...prev, { id: uid(), materialId: candidate.id, qtdPorUnidade: 1 }]);
  };

  const handleQuickCreateColor = () => {
    const len = parseDecimal(qcLen);
    const coilCents = parseMoneyToCents(qcValorBobina);
    if (!qcCor.trim() || len <= 0 || coilCents <= 0) {
      notify('Informe cor, metragem e valor da bobina para adicionar ao estoque.', 'error');
      return;
    }
    const unitCents = computeCoilUnitCostCents(coilCents, len);
    const savedMat = saveMaterial({
      sku: `COR-${String(db.materiais.length + 1).padStart(3, '0')}`,
      nome: `Adesivo ${qcCor.trim()}`,
      classe: 'Película refletiva',
      unidade: 'm',
      cor: qcCor.trim(),
      corHex: qcHex,
      tamanhoBobina: len,
      valorBobinaCents: coilCents,
      custoCents: unitCents,
      largura: 1.22,
      minRetro: 100,
      garantiaAnos: 0.25,
      garantiaMeses: 3,
      estoqueMin: 5,
      fornecedorId: db.fornecedores[0]?.id ?? '',
    });
    registerCoilLot({
      materialId: savedMat.id,
      qtdIni: len,
      largura: 1.22,
      custoCents: unitCents,
      valorPagoCents: coilCents,
      loteFab: `BOB-${savedMat.sku}`,
      nf: '',
      validade: addDaysIso(todayIso(), 730),
      fornecedorId: savedMat.fornecedorId,
      updateMaterialCost: true,
    });
    setSpecs((prev) => [...prev, { id: uid(), materialId: savedMat.id, qtdPorUnidade: 1 }]);
    setShowQuickColor(false);
  };

  const priceCents = parseMoneyToCents(precoReais);
  const materialCostSummary = useMemo(() => {
    let totalMeters = 0;
    let totalMatCostCents = 0;
    const rows = specs.map((spec) => {
      const mat = db.materiais.find((m) => m.id === spec.materialId);
      const saldo = mat ? materialSaldo(db, mat.id) : 0;
      const lineCost = mat ? Math.round(spec.qtdPorUnidade * mat.custoCents) : 0;
      const bobinaVal =
        mat?.valorBobinaCents && mat.valorBobinaCents > 0
          ? mat.valorBobinaCents
          : mat?.tamanhoBobina
            ? Math.round(mat.tamanhoBobina * mat.custoCents)
            : 0;
      totalMeters = round2(totalMeters + spec.qtdPorUnidade);
      totalMatCostCents += lineCost;
      return { spec, mat, saldo, lineCost, bobinaVal, suficiente: Boolean(mat && saldo >= spec.qtdPorUnidade) };
    });
    const profitCents = priceCents - totalMatCostCents;
    const marginPct = priceCents > 0 ? (profitCents / priceCents) * 100 : 0;
    return { rows, totalMeters, totalMatCostCents, profitCents, marginPct };
  }, [specs, db, priceCents]);

  const handleSave = (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!nome.trim()) {
      notify('Informe o nome do serviço pré-estabelecido.', 'error');
      return;
    }
    const cleanSpecs = specs.filter((s) => Boolean(s.materialId) && s.qtdPorUnidade > 0);
    if (cleanSpecs.length === 0) {
      notify('Adicione pelo menos uma cor/material e metragem ao serviço antes de salvar.', 'error');
      return;
    }
    const primaryMat = cleanSpecs[0]?.materialId ?? '';
    const primaryConsumo = round2(cleanSpecs.reduce((sum, s) => sum + s.qtdPorUnidade, 0));

    saveProduct({
      ...(editingProduct ? { id: editingProduct.id } : {}),
      sku: sku.trim() || `SRV-${String(db.produtos.length + 1).padStart(3, '0')}`,
      nome: nome.trim(),
      categoria,
      unidade: 'un',
      materialId: primaryMat,
      consumo: primaryConsumo,
      consumoModo: 'fixo_servico',
      composicao: cleanSpecs,
      precoCents: priceCents,
      custoMOCents: 0,
      perda: editingProduct?.perda ?? 0,
      larguraPadrao: editingProduct?.larguraPadrao ?? 0,
      alturaPadrao: editingProduct?.alturaPadrao ?? 0,
      ...(editingProduct?.kitRole ? { kitRole: editingProduct.kitRole } : {}),
    });
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="wide"
      title={
        editingProduct
          ? `Editar serviço e cores · ${editingProduct.nome}`
          : 'Novo serviço pré-estabelecido com cores'
      }
      subtitle="Monte gradualmente as cores e metragens usadas do estoque para descontar e calcular lucro real"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-[var(--ink-2)]">
            Custo das cores: <b className="num text-[var(--ink)]">{formatBrl(materialCostSummary.totalMatCostCents)}</b>
            {' · '}
            Lucro pós-insumos:{' '}
            <b className={`num ${materialCostSummary.profitCents >= 0 ? 'text-[var(--green)]' : 'text-[var(--red)]'}`}>
              {formatBrl(materialCostSummary.profitCents)} ({formatNum(materialCostSummary.marginPct, 1)}%)
            </b>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium text-[var(--ink-2)]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="preset-service-form"
              className="pressable rounded-full bg-[var(--ink)] px-5 py-2 text-xs font-semibold text-white"
            >
              {editingProduct ? 'Salvar cores e serviço' : 'Salvar serviço pré-estabelecido'}
            </button>
          </div>
        </div>
      }
    >
      <form id="preset-service-form" onSubmit={handleSave} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="block lg:col-span-2">
            <span className="mb-1 block text-xs font-medium text-[var(--ink-2)]">Nome do serviço *</span>
            <input
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              placeholder="Ex: Adesivo Refletivo Painel 26 Metros"
              required
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3 text-xs outline-none focus:border-[var(--ink)]"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-[var(--ink-2)]">Código interno</span>
            <input
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] px-3 text-xs"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-[var(--ink-2)]">Preço de venda (R$) *</span>
            <input
              value={precoReais}
              onChange={(e) => setPrecoReais(e.target.value)}
              required
              className="num h-9 w-full rounded-xl border border-[var(--line-strong)] px-3 text-xs font-semibold"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-[var(--ink-2)]">Categoria</span>
            <select
              value={categoria}
              onChange={(e) => setCategoria(e.target.value)}
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3 text-xs"
            >
              {CATEGORIAS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Composição de cores & metragens */}
        <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-3.5">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
                <Palette className="h-3.5 w-3.5" /> Cores e metragens usadas do estoque
              </h4>
              <p className="text-[11px] text-[var(--ink-3)]">
                Adicione aos poucos cada cor utilizada (ex: 1,45 m Laranja · 1,20 m Branco · 1,30 m Preto Fosco)
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setShowQuickColor((v) => !v)}
                className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 py-1 text-[11px] font-medium text-[var(--ink)]"
              >
                <Layers className="h-3 w-3" /> + Nova cor no estoque
              </button>
              <button
                type="button"
                onClick={handleAddSpecRow}
                className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--ink)] px-3 py-1 text-[11px] font-semibold text-white"
              >
                <Plus className="h-3 w-3 text-[var(--accent-ink)]" /> Adicionar cor ao serviço
              </button>
            </div>
          </div>

          {showQuickColor ? (
            <div className="mb-3 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[var(--ink)]">Cadastro rápido de bobina/cor</span>
                <div className="flex gap-1">
                  {COLOR_PRESETS.slice(0, 4).map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setQcCor(p.label);
                        setQcHex(p.hex);
                      }}
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--line)] px-2 py-0.5 text-[10px]"
                    >
                      <span className="h-2 w-2 rounded-full border border-black/15" style={{ backgroundColor: p.hex }} />
                      {p.label.split(' ')[0]}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-4">
                <label className="block sm:col-span-2">
                  <span className="mb-0.5 block text-[10px] text-[var(--ink-3)]">Nome da cor</span>
                  <div className="flex gap-1.5">
                    <input
                      type="color"
                      value={qcHex}
                      onChange={(e) => setQcHex(e.target.value)}
                      aria-label="Seletor cor rápida"
                      className="h-8 w-9 rounded border border-[var(--line-strong)] bg-white p-0.5"
                    />
                    <input
                      value={qcCor}
                      onChange={(e) => setQcCor(e.target.value)}
                      placeholder="Ex: Laranja Refletivo"
                      className="h-8 flex-1 rounded-lg border border-[var(--line-strong)] px-2 text-xs"
                    />
                  </div>
                </label>
                <label className="block">
                  <span className="mb-0.5 block text-[10px] text-[var(--ink-3)]">Metros na bobina</span>
                  <input
                    value={qcLen}
                    onChange={(e) => setQcLen(e.target.value)}
                    className="num h-8 w-full rounded-lg border border-[var(--line-strong)] px-2 text-xs"
                  />
                </label>
                <label className="block">
                  <span className="mb-0.5 block text-[10px] text-[var(--ink-3)]">Valor pago bobina (R$)</span>
                  <input
                    value={qcValorBobina}
                    onChange={(e) => setQcValorBobina(e.target.value)}
                    className="num h-8 w-full rounded-lg border border-[var(--line-strong)] px-2 text-xs"
                  />
                </label>
              </div>
              <div className="mt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowQuickColor(false)}
                  className="rounded-full border border-[var(--line)] px-3 py-1 text-[11px]"
                >
                  Fechar
                </button>
                <button
                  type="button"
                  onClick={handleQuickCreateColor}
                  className="pressable rounded-full bg-[var(--ink)] px-3 py-1 text-[11px] font-semibold text-white"
                >
                  Cadastrar cor e vincular
                </button>
              </div>
            </div>
          ) : null}

          {materialCostSummary.rows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--line-strong)] bg-[var(--surface)] py-5 text-center text-xs text-[var(--ink-3)]">
              Nenhuma cor adicionada ainda. Clique em <b>“Adicionar cor ao serviço”</b> para vincular itens do estoque.
            </div>
          ) : (
            <div className="space-y-2">
              {materialCostSummary.rows.map(({ spec, mat, saldo, lineCost, bobinaVal, suficiente }, idx) => (
                <div
                  key={spec.id}
                  className="grid items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-2.5 sm:grid-cols-[minmax(0,1.4fr)_110px_minmax(0,1fr)_auto]"
                >
                  <label className="block min-w-0">
                    <span className="mb-0.5 block text-[10px] text-[var(--ink-3)]">Cor / Insumo #{idx + 1}</span>
                    <select
                      aria-label={`Cor do insumo ${idx + 1}`}
                      value={spec.materialId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setSpecs((prev) => prev.map((r) => (r.id === spec.id ? { ...r, materialId: nextId } : r)));
                      }}
                      className="h-8 w-full rounded-lg border border-[var(--line-strong)] px-2 text-xs font-medium"
                    >
                      {activeMaterials.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.cor ? `${m.cor} · ` : ''}
                          {m.nome} ({formatNum(materialSaldo(db, m.id), 2)} {m.unidade} · {formatBrl(m.custoCents)}/{m.unidade})
                        </option>
                      ))}
                      {mat && mat.inativo ? (
                        <option value={mat.id}>
                          {mat.cor ? `${mat.cor} · ` : ''}
                          {mat.nome} (inativo · {formatNum(saldo, 2)} {mat.unidade})
                        </option>
                      ) : null}
                    </select>
                  </label>

                  <label className="block">
                    <span className="mb-0.5 block text-[10px] text-[var(--ink-3)]">Qtd ({mat?.unidade ?? 'm'})</span>
                    <input
                      aria-label={`Metragem da cor ${idx + 1}`}
                      defaultValue={formatNum(spec.qtdPorUnidade, 2)}
                      key={`${spec.id}-${spec.materialId}`}
                      onChange={(e) => {
                        const q = Math.max(0, parseDecimal(e.target.value));
                        setSpecs((prev) => prev.map((r) => (r.id === spec.id ? { ...r, qtdPorUnidade: q } : r)));
                      }}
                      className="num h-8 w-full rounded-lg border border-[var(--line-strong)] px-2 text-right text-xs font-semibold"
                    />
                  </label>

                  <div className="min-w-0 text-[11px]">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/15"
                        style={{ backgroundColor: mat?.corHex ?? '#71717A' }}
                      />
                      <span className="num font-semibold text-[var(--ink)]">Descontado: {formatBrl(lineCost)}</span>
                    </div>
                    <div className={`text-[10px] ${suficiente ? 'text-[var(--ink-3)]' : 'font-semibold text-[var(--red)]'}`}>
                      Bobina: {formatBrl(bobinaVal)} · Estoque: {formatNum(saldo, 2)} {mat?.unidade ?? 'm'}
                    </div>
                  </div>

                  <button
                    type="button"
                    aria-label="Remover cor da composição"
                    onClick={() => setSpecs((prev) => prev.filter((r) => r.id !== spec.id))}
                    className="pressable rounded-lg p-1.5 text-[var(--ink-3)] hover:bg-[var(--red-soft)] hover:text-[var(--red)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </form>
    </Modal>
  );
};
