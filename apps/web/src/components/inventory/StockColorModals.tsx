import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Check, ExternalLink, FileCode2, Layers, Loader2, Search } from 'lucide-react';
import { isValidCnpj, lookupCnpj } from '../../domain/brLookup.js';
import { materialSaldo } from '../../domain/calc.js';
import { CLASSES_MAT, UN_ESTOQUE } from '../../domain/constants.js';
import { addDaysIso, formatDateTimeBr, formatDoc, normText, todayIso } from '../../domain/dates.js';
import { decodeAccessKey, parseNfeXml } from '../../domain/fiscalXml.js';
import { findDuplicateNf } from '../../domain/duplicateCheck.js';
import { formatBrl, formatNum, parseDecimal, parseMoneyToCents } from '../../domain/money.js';
import { computeCoilUnitCostCents, lotCoilPriceCents } from '../../domain/stockService.js';
import type { InvoiceAttachmentMeta, Material } from '../../domain/types.js';
import { useErp } from '../../store/erpStore.js';
import { useSecurityConfirm } from '../auth/SecurityConfirmModal.js';
import { TactileToggle } from '../common/TactileToggle.js';
import { InvoiceAttachmentAndOcrTab } from '../fiscal/InvoiceAttachmentAndOcrTab.js';
import { Modal } from '../ui/Overlays.js';

const DEFAULT_MATERIAL_MARGEM_MIN_PCT = 25;
const DEFAULT_MATERIAL_PERDA_PCT = 8;
const DEFAULT_MATERIAL_DESCONTO_MAX_PCT = 10;
const DEFAULT_MATERIAL_GARANTIA_MESES = 3;

function formatParamPct(value: number): string {
  return Number.isInteger(value) ? String(value) : String(value).replace('.', ',');
}

function clampPct(raw: string, fallback: number): number {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  return Math.min(100, Math.max(0, parseDecimal(trimmed)));
}

function clampWarrantyMonths(raw: string): number {
  const parsed = Math.round(Number(raw) || DEFAULT_MATERIAL_GARANTIA_MESES);
  return Math.min(DEFAULT_MATERIAL_GARANTIA_MESES, Math.max(1, parsed));
}

export const COLOR_PRESETS: ReadonlyArray<{ label: string; hex: string }> = [
  { label: 'Laranja Refletivo', hex: '#F97316' },
  { label: 'Branco Refletivo', hex: '#F8FAFC' },
  { label: 'Preto Fosco', hex: '#18181B' },
  { label: 'Amarelo-limão Refletivo', hex: '#D9F99D' },
  { label: 'Vermelho Refletivo', hex: '#EF4444' },
  { label: 'Azul Refletivo', hex: '#2563EB' },
  { label: 'Prata / Alumínio', hex: '#CBD5E1' },
  { label: 'Verde', hex: '#16A34A' },
];

interface MaterialColorModalProps {
  open: boolean;
  editingMaterial: Material | null;
  onClose: () => void;
  onSaved?: (material: Material) => void;
}

export const MaterialColorModal: React.FC<MaterialColorModalProps> = ({
  open,
  editingMaterial,
  onClose,
  onSaved,
}) => {
  const { db, saveMaterial, registerCoilLot, notify } = useErp();
  const [nome, setNome] = useState('');
  const [sku, setSku] = useState('');
  const [cor, setCor] = useState('Laranja Refletivo');
  const [corHex, setCorHex] = useState('#F97316');
  const [classe, setClasse] = useState<string>(CLASSES_MAT[0]);
  const [unidade, setUnidade] = useState<string>('m');
  const [tamanhoBobina, setTamanhoBobina] = useState('45');
  const [valorBobinaReais, setValorBobinaReais] = useState('1800,00');
  const [estoqueMin, setEstoqueMin] = useState('5');
  const [margemMinPct, setMargemMinPct] = useState(String(DEFAULT_MATERIAL_MARGEM_MIN_PCT));
  const [perdaPct, setPerdaPct] = useState(String(DEFAULT_MATERIAL_PERDA_PCT));
  const [descontoMaxPct, setDescontoMaxPct] = useState(String(DEFAULT_MATERIAL_DESCONTO_MAX_PCT));
  const [garantiaMesesPadrao, setGarantiaMesesPadrao] = useState(String(DEFAULT_MATERIAL_GARANTIA_MESES));
  const [fornecedorId, setFornecedorId] = useState('');
  const [criarLoteInicial, setCriarLoteInicial] = useState(true);
  const [loteFab, setLoteFab] = useState('');
  const [nf, setNf] = useState('');
  const matInitKeyRef = useRef('');
  const latestMatDbRef = useRef(db);
  latestMatDbRef.current = db;

  useEffect(() => {
    if (!open) {
      matInitKeyRef.current = '';
      return;
    }
    const nextKey = `mat:${editingMaterial?.id ?? 'new'}`;
    if (matInitKeyRef.current === nextKey) return;
    matInitKeyRef.current = nextKey;

    const snap = latestMatDbRef.current;
    if (editingMaterial) {
      const coilLen = editingMaterial.tamanhoBobina && editingMaterial.tamanhoBobina > 0 ? editingMaterial.tamanhoBobina : 45;
      const coilCents =
        editingMaterial.valorBobinaCents && editingMaterial.valorBobinaCents > 0
          ? editingMaterial.valorBobinaCents
          : Math.round(coilLen * editingMaterial.custoCents);
      setNome(editingMaterial.nome);
      setSku(editingMaterial.sku);
      setCor(editingMaterial.cor ?? editingMaterial.nome);
      setCorHex(editingMaterial.corHex ?? '#F97316');
      setClasse(editingMaterial.classe);
      setUnidade(editingMaterial.unidade);
      setTamanhoBobina(formatNum(coilLen, 2));
      setValorBobinaReais(formatNum(coilCents / 100, 2));
      setEstoqueMin(formatNum(editingMaterial.estoqueMin, 2));
      setMargemMinPct(formatParamPct(editingMaterial.margemMinPct ?? DEFAULT_MATERIAL_MARGEM_MIN_PCT));
      setPerdaPct(formatParamPct(editingMaterial.perdaPct ?? DEFAULT_MATERIAL_PERDA_PCT));
      setDescontoMaxPct(formatParamPct(editingMaterial.descontoMaxPct ?? DEFAULT_MATERIAL_DESCONTO_MAX_PCT));
      setGarantiaMesesPadrao(
        String(
          Math.min(
            DEFAULT_MATERIAL_GARANTIA_MESES,
            Math.max(
              1,
              Math.round(
                editingMaterial.garantiaMesesPadrao ??
                  editingMaterial.garantiaMeses ??
                  DEFAULT_MATERIAL_GARANTIA_MESES,
              ),
            ),
          ),
        ),
      );
      setFornecedorId(editingMaterial.fornecedorId);
      setCriarLoteInicial(false);
    } else {
      setNome('');
      setSku(`COR-${String(snap.materiais.length + 1).padStart(3, '0')}`);
      setCor('Laranja Refletivo');
      setCorHex('#F97316');
      setClasse(CLASSES_MAT[0]);
      setUnidade('m');
      setTamanhoBobina('45');
      setValorBobinaReais('1800,00');
      setEstoqueMin('5');
      setMargemMinPct(String(DEFAULT_MATERIAL_MARGEM_MIN_PCT));
      setPerdaPct(String(DEFAULT_MATERIAL_PERDA_PCT));
      setDescontoMaxPct(String(DEFAULT_MATERIAL_DESCONTO_MAX_PCT));
      setGarantiaMesesPadrao(String(DEFAULT_MATERIAL_GARANTIA_MESES));
      setFornecedorId(snap.fornecedores[0]?.id ?? '');
      setCriarLoteInicial(true);
    }
    setLoteFab('');
    setNf('');
  }, [open, editingMaterial]);

  const parsedLen = parseDecimal(tamanhoBobina);
  const parsedCoilCents = parseMoneyToCents(valorBobinaReais);
  const computedUnitCents = computeCoilUnitCostCents(parsedCoilCents, parsedLen);

  const handleSubmit = (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!nome.trim() || !cor.trim()) {
      notify('Informe o nome e a cor do adesivo/insumo.', 'error');
      return;
    }
    if (parsedLen <= 0 || parsedCoilCents <= 0) {
      notify('Informe o tamanho e o valor pago pela bobina para calcular o custo real.', 'error');
      return;
    }
    const parsedMargemMinPct = clampPct(margemMinPct, DEFAULT_MATERIAL_MARGEM_MIN_PCT);
    const parsedPerdaPct = clampPct(perdaPct, DEFAULT_MATERIAL_PERDA_PCT);
    const parsedDescontoMaxPct = clampPct(descontoMaxPct, DEFAULT_MATERIAL_DESCONTO_MAX_PCT);
    const parsedGarantiaMeses = clampWarrantyMonths(garantiaMesesPadrao);
    const saved = saveMaterial({
      ...(editingMaterial ? { id: editingMaterial.id } : {}),
      sku: sku.trim() || `MAT-${db.materiais.length + 1}`,
      nome: nome.trim(),
      classe,
      unidade,
      cor: cor.trim(),
      corHex: corHex.trim() || '#71717A',
      tamanhoBobina: parsedLen,
      valorBobinaCents: parsedCoilCents,
      custoCents: computedUnitCents,
      largura: editingMaterial?.largura ?? 1.22,
      minRetro: editingMaterial?.minRetro ?? 100,
      garantiaAnos: Number((parsedGarantiaMeses / 12).toFixed(4)),
      garantiaMeses: parsedGarantiaMeses,
      garantiaMesesPadrao: parsedGarantiaMeses,
      margemMinPct: parsedMargemMinPct,
      perdaPct: parsedPerdaPct,
      descontoMaxPct: parsedDescontoMaxPct,
      estoqueMin: Math.max(0, parseDecimal(estoqueMin)),
      fornecedorId,
    });

    if (!editingMaterial && criarLoteInicial) {
      registerCoilLot({
        materialId: saved.id,
        qtdIni: parsedLen,
        largura: saved.largura,
        custoCents: computedUnitCents,
        valorPagoCents: parsedCoilCents,
        loteFab,
        nf,
        validade: addDaysIso(todayIso(), 730),
        fornecedorId,
        updateMaterialCost: true,
      });
    }

    onSaved?.(saved);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title={editingMaterial ? `Editar insumo/cor · ${editingMaterial.codigo}` : 'Cadastrar cor / insumo no estoque'}
      subtitle="Defina a cor, metragem total da bobina e o valor pago para o sistema calcular os descontos"
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium text-[var(--ink-2)]"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form="material-color-form"
            className="pressable rounded-full bg-[var(--ink)] px-5 py-2 text-xs font-semibold text-white"
          >
            {editingMaterial ? 'Salvar alterações' : 'Salvar cor no estoque'}
          </button>
        </div>
      }
    >
      <form id="material-color-form" onSubmit={handleSubmit} className="space-y-4">
        <div className="flex flex-wrap gap-1.5">
          {COLOR_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setCor(preset.label);
                setCorHex(preset.hex);
                if (!editingMaterial && !nome.trim()) {
                  setNome(`Adesivo ${preset.label}`);
                }
              }}
              className="pressable inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--ink-2)] hover:border-[var(--ink)]"
            >
              <span
                className="inline-block h-2.5 w-2.5 rounded-full border border-black/15"
                style={{ backgroundColor: preset.hex }}
              />
              {preset.label}
            </button>
          ))}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block sm:col-span-2">
            <span className="mb-1 block text-xs font-medium text-[var(--ink-2)]">Nome do material / película *</span>
            <input
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              placeholder="Ex: Adesivo Laranja Refletivo"
              required
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3 text-xs outline-none focus:border-[var(--ink)]"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-[var(--ink-2)]">Cor / Acabamento *</span>
            <div className="flex items-center gap-2">
              <input
                type="color"
                aria-label="Cor visual"
                value={corHex}
                onChange={(e) => setCorHex(e.target.value)}
                className="h-9 w-11 cursor-pointer rounded-lg border border-[var(--line-strong)] bg-white p-0.5"
              />
              <input
                value={cor}
                onChange={(e) => setCor(e.target.value)}
                placeholder="Ex: Laranja Refletivo"
                required
                className="h-9 flex-1 rounded-xl border border-[var(--line-strong)] px-3 text-xs outline-none focus:border-[var(--ink)]"
              />
            </div>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-[var(--ink-2)]">Código / Referência</span>
            <input
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] px-3 text-xs"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-[var(--ink-2)]">Classe</span>
            <select
              value={classe}
              onChange={(e) => setClasse(e.target.value)}
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3 text-xs"
            >
              {CLASSES_MAT.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-[var(--ink-2)]">Unidade de controle</span>
            <select
              value={unidade}
              onChange={(e) => setUnidade(e.target.value)}
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3 text-xs"
            >
              {UN_ESTOQUE.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--ink)]">Precificação da bobina</span>
            <span className="mono rounded-full bg-[var(--surface)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--green)]">
              Custo unitário: {formatBrl(computedUnitCents)} / {unidade}
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">
                Tamanho da bobina ({unidade}) *
              </span>
              <input
                value={tamanhoBobina}
                onChange={(e) => setTamanhoBobina(e.target.value)}
                required
                className="num h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">
                Valor pago na bobina (R$) *
              </span>
              <input
                value={valorBobinaReais}
                onChange={(e) => setValorBobinaReais(e.target.value)}
                required
                className="num h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">
                Estoque mínimo ({unidade})
              </span>
              <input
                value={estoqueMin}
                onChange={(e) => setEstoqueMin(e.target.value)}
                className="num h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
              />
            </label>
          </div>
        </div>

        <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
            <span className="text-xs font-semibold text-[var(--ink)]">Parâmetros do material (padrão do ramo)</span>
            <span className="text-[11px] text-[var(--ink-3)]">Refletivos e frotas · editável por item</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Margem mín. (%)</span>
              <input
                inputMode="decimal"
                value={margemMinPct}
                onChange={(e) => setMargemMinPct(e.target.value)}
                className="num h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Perda técnica (%)</span>
              <input
                inputMode="decimal"
                value={perdaPct}
                onChange={(e) => setPerdaPct(e.target.value)}
                className="num h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Desconto máx. (%)</span>
              <input
                inputMode="decimal"
                value={descontoMaxPct}
                onChange={(e) => setDescontoMaxPct(e.target.value)}
                className="num h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Garantia (1 a 3 meses)</span>
              <input
                type="number"
                min={1}
                max={DEFAULT_MATERIAL_GARANTIA_MESES}
                value={garantiaMesesPadrao}
                onChange={(e) => {
                  const clamped = clampWarrantyMonths(e.target.value);
                  setGarantiaMesesPadrao(String(clamped));
                }}
                className="num h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
              />
            </label>
          </div>
        </div>

        {!editingMaterial ? (
          <div className="space-y-2 rounded-xl border border-dashed border-[var(--line-strong)] p-3">
            <div className="flex items-center gap-2.5 text-xs font-medium text-[var(--ink)]">
              <TactileToggle
                id="stock-criar-lote-inicial"
                checked={criarLoteInicial}
                onChange={setCriarLoteInicial}
                aria-label="Registrar entrada desta bobina no estoque agora"
              />
              <label htmlFor="stock-criar-lote-inicial" className="cursor-pointer">
                Já registrar a entrada desta bobina ({formatNum(parsedLen, 2)} {unidade} · {formatBrl(parsedCoilCents)}) no estoque agora
              </label>
            </div>
            {criarLoteInicial ? (
              <div className="grid gap-3 pt-1 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-[11px] text-[var(--ink-3)]">Lote fabricante (opcional)</span>
                  <input
                    value={loteFab}
                    onChange={(e) => setLoteFab(e.target.value)}
                    placeholder="Ex: BOB-LAR-45M"
                    className="mono h-8 w-full rounded-lg border border-[var(--line-strong)] px-2.5 text-xs"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] text-[var(--ink-3)]">Nota fiscal (opcional)</span>
                  <input
                    value={nf}
                    onChange={(e) => setNf(e.target.value)}
                    placeholder="NF-0001"
                    className="h-8 w-full rounded-lg border border-[var(--line-strong)] px-2.5 text-xs"
                  />
                </label>
              </div>
            ) : null}
          </div>
        ) : null}
      </form>
    </Modal>
  );
};

interface CoilLotModalProps {
  open: boolean;
  initialMaterialId?: string;
  onClose: () => void;
}

/** Tela única de Entrada de material: aceita item existente ou nova cor/insumo, bobina fechada ou corte avulso, NF-e 44 dígitos e XML RO/BR. */
export const MaterialEntryModal: React.FC<CoilLotModalProps> = ({ open, initialMaterialId, onClose }) => {
  const { db, user, saveMaterial, saveSupplier, registerCoilLot, notify } = useErp();
  const { confirmWithPassword, securityModal } = useSecurityConfirm();

  const [mode, setMode] = useState<'existing' | 'new'>('existing');
  const [entryFormat, setEntryFormat] = useState<'bobina' | 'avulso'>('bobina');
  const [materialId, setMaterialId] = useState('');

  // Campos para nova cor / insumo inline
  const [newNome, setNewNome] = useState('');
  const [newCor, setNewCor] = useState('Laranja Refletivo');
  const [newCorHex, setNewCorHex] = useState('#F97316');
  const [newClasse, setNewClasse] = useState<string>(CLASSES_MAT[0]);
  const [newUnidade, setNewUnidade] = useState<string>('m');
  const [newEstoqueMin, setNewEstoqueMin] = useState('10');
  const [newFornecedorId, setNewFornecedorId] = useState('');

  // Campos de lote / compra / NF-e
  const [qtdIni, setQtdIni] = useState('45');
  const [valorBobinaReais, setValorBobinaReais] = useState('1800,00');
  const [loteFab, setLoteFab] = useState('');
  const [nf, setNf] = useState('');
  const [chaveNfe, setChaveNfe] = useState('');
  const [anexoNf, setAnexoNf] = useState<InvoiceAttachmentMeta | null>(null);
  const [fornLookupName, setFornLookupName] = useState('');
  const [consultingFornecedor, setConsultingFornecedor] = useState(false);
  const [updateMaterialCost, setUpdateMaterialCost] = useState(true);
  const isOpenRef = useRef(open);
  isOpenRef.current = open;
  const entryInitKeyRef = useRef('');
  const latestEntryDbRef = useRef(db);
  latestEntryDbRef.current = db;

  const selectedMat = useMemo(
    () => db.materiais.find((m) => m.id === materialId) ?? db.materiais[0],
    [db.materiais, materialId],
  );

  const decodedKey = useMemo(() => decodeAccessKey(chaveNfe), [chaveNfe]);

  const applyMaterialDefaults = (mat: Material | undefined) => {
    if (!mat) return;
    const len = mat.tamanhoBobina && mat.tamanhoBobina > 0 ? mat.tamanhoBobina : 45;
    const coilCents =
      mat.valorBobinaCents && mat.valorBobinaCents > 0 ? mat.valorBobinaCents : Math.round(len * mat.custoCents);
    setQtdIni(formatNum(len, 2));
    setValorBobinaReais(formatNum(coilCents / 100, 2));
  };

  useEffect(() => {
    if (!open) {
      entryInitKeyRef.current = '';
      return;
    }
    const nextKey = `entry:${initialMaterialId ?? 'default'}`;
    if (entryInitKeyRef.current === nextKey) return;
    entryInitKeyRef.current = nextKey;

    const snap = latestEntryDbRef.current;
    const hasInitial = Boolean(initialMaterialId) || snap.materiais.length > 0;
    const firstId = initialMaterialId || snap.materiais[0]?.id || '';
    setMode(hasInitial ? 'existing' : 'new');
    setEntryFormat('bobina');
    setMaterialId(firstId);
    applyMaterialDefaults(snap.materiais.find((m) => m.id === firstId) ?? snap.materiais[0]);
    setNewNome('');
    setNewCor('Laranja Refletivo');
    setNewCorHex('#F97316');
    setNewClasse(CLASSES_MAT[0]);
    setNewUnidade('m');
    setNewEstoqueMin('10');
    setNewFornecedorId(snap.fornecedores[0]?.id ?? '');
    setLoteFab('');
    setNf('');
    setChaveNfe('');
    setAnexoNf(null);
    setFornLookupName('');
    setConsultingFornecedor(false);
    setUpdateMaterialCost(true);
  }, [open, initialMaterialId]);

  useEffect(() => {
    if (!decodedKey?.ok) return;
    setNf((prev) => prev || decodedKey.numero);
  }, [decodedKey?.ok, decodedKey?.numero]);

  const handleLookupIssuerCnpj = async () => {
    if (!decodedKey?.ok || !decodedKey.cnpj) {
      notify('Informe uma chave NF-e válida de 44 dígitos para identificar o fornecedor.', 'error');
      return;
    }
    const issuerCnpj = decodedKey.cnpj;
    setConsultingFornecedor(true);
    try {
      const existingSupplier = latestEntryDbRef.current.fornecedores.find(
        (f) => f.doc.replace(/\D/g, '') === issuerCnpj,
      );
      if (existingSupplier) {
        setFornLookupName(existingSupplier.nome);
        setNewFornecedorId(existingSupplier.id);
        notify(`Fornecedor identificado na base: ${existingSupplier.nome}`);
        return;
      }
      const res = await lookupCnpj(issuerCnpj);
      if (!isOpenRef.current) return;
      if (res.ok) {
        const displayName = res.data.fantasia || res.data.nome;
        const created = saveSupplier({
          nome: displayName,
          doc: formatDoc(issuerCnpj),
          fone: res.data.fone,
          email: res.data.email,
          cidade: res.data.cidade,
          categoria: 'Insumos',
        });
        setNewFornecedorId(created.id);
        setFornLookupName(displayName);
        notify(`Fornecedor ${displayName} consultado online e vinculado!`);
      } else {
        notify(res.error, 'error');
      }
    } finally {
      if (isOpenRef.current) setConsultingFornecedor(false);
    }
  };

  const handleXmlUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (file.size > 2 * 1024 * 1024 || !file.name.toLowerCase().endsWith('.xml')) {
        notify('Selecione um arquivo XML válido de até 2 MB.', 'error');
        return;
      }
      const text = await file.text();
      if (!isOpenRef.current) return;
      const parsed = parseNfeXml(text);
      if (!parsed) {
        notify('Não foi possível interpretar este XML de NF-e.', 'error');
        return;
      }
      setNf(parsed.numero);
      if (parsed.chave) setChaveNfe(parsed.chave);
      if (parsed.valorCents > 0) setValorBobinaReais(formatNum(parsed.valorCents / 100, 2));
      if (parsed.emitNome) {
        setFornLookupName(parsed.emitNome);
        const existingSup = latestEntryDbRef.current.fornecedores.find(
          (f) => parsed.emitCnpj && f.doc.replace(/\D/g, '') === parsed.emitCnpj,
        );
        if (existingSup) {
          setNewFornecedorId(existingSup.id);
        } else if (parsed.emitCnpj && isValidCnpj(parsed.emitCnpj)) {
          const created = saveSupplier({
            nome: parsed.emitNome,
            doc: formatDoc(parsed.emitCnpj),
            fone: '',
            email: '',
            cidade: '',
            categoria: 'Insumos',
          });
          setNewFornecedorId(created.id);
        }
      }
      notify(`XML NF ${parsed.numero} (${parsed.emitNome || 'fornecedor'}) carregado!`);
    } catch {
      notify('Falha ao ler o arquivo XML selecionado.', 'error');
    }
  };

  const parsedQtd = parseDecimal(qtdIni);
  const parsedCoilCents = parseMoneyToCents(valorBobinaReais);
  const unitCostCents = computeCoilUnitCostCents(parsedCoilCents, parsedQtd);
  const unit = mode === 'new' ? newUnidade : selectedMat?.unidade ?? 'm';

  const handleSubmit = (e: React.SyntheticEvent) => {
    e.preventDefault();
    const effectiveMode = db.materiais.length === 0 ? 'new' : mode;
    if (parsedQtd <= 0) {
      notify('Informe uma quantidade / metragem maior que zero.', 'error');
      return;
    }
    if (parsedCoilCents <= 0) {
      notify('Informe o valor total pago maior que zero.', 'error');
      return;
    }

    let targetMat = selectedMat;
    if (effectiveMode === 'new') {
      if (!newNome.trim()) {
        notify('Informe o nome do material / cor.', 'error');
        return;
      }
      targetMat = saveMaterial({
        sku: `MAT-${db.materiais.length + 1}`,
        nome: newNome.trim(),
        classe: newClasse,
        unidade: newUnidade,
        cor: newCor.trim(),
        corHex: newCorHex.trim() || '#71717A',
        tamanhoBobina: parsedQtd,
        valorBobinaCents: parsedCoilCents,
        custoCents: unitCostCents,
        largura: 1.22,
        minRetro: 100,
        garantiaAnos: 0.25,
        garantiaMeses: DEFAULT_MATERIAL_GARANTIA_MESES,
        garantiaMesesPadrao: DEFAULT_MATERIAL_GARANTIA_MESES,
        margemMinPct: DEFAULT_MATERIAL_MARGEM_MIN_PCT,
        perdaPct: DEFAULT_MATERIAL_PERDA_PCT,
        descontoMaxPct: DEFAULT_MATERIAL_DESCONTO_MAX_PCT,
        estoqueMin: Math.max(0, parseDecimal(newEstoqueMin)),
        fornecedorId: newFornecedorId,
      });
    }

    if (!targetMat) {
      notify('Selecione ou cadastre um material.', 'error');
      return;
    }

    const chaveClean = decodedKey?.chave ?? chaveNfe.replace(/\D/g, '');
    const fornecedorFinal = effectiveMode === 'existing' ? targetMat.fornecedorId : newFornecedorId;
    const baseLotInput = {
      materialId: targetMat.id,
      qtdIni: parsedQtd,
      largura: targetMat.largura,
      custoCents: unitCostCents,
      valorPagoCents: parsedCoilCents,
      loteFab,
      nf,
      chaveNfe: chaveClean,
      ...(anexoNf ? { anexoNf } : {}),
      validade: addDaysIso(todayIso(), 730),
      fornecedorId: fornecedorFinal,
      updateMaterialCost: effectiveMode === 'new' || updateMaterialCost,
    };

    const dup = findDuplicateNf(db, nf, {
      scope: 'entrada',
      materialId: targetMat.id,
      ...(chaveClean ? { chaveNfe: chaveClean } : {}),
      ...(fornecedorFinal ? { fornecedorId: fornecedorFinal } : {}),
    });
    if (dup) {
      confirmWithPassword({
        title: 'Nota fiscal duplicada detectada',
        description: `${dup.detalhe}. Prosseguir com número de nota duplicado exige autorização com usuário/senha administrativa ou senha mestra.`,
        actionLabel: `Autorizar NF duplicada ${nf || chaveClean} em entrada de material`,
        confirmLabel: 'Autorizar e registrar',
        requiredRoles: ['admin'],
        allowMasterKey: true,
        onAuthorized: (actorName) => {
          const ok = registerCoilLot({
            ...baseLotInput,
            allowDuplicateNfAuthorized: true,
            duplicateAuthorizedBy: actorName ?? user.nome,
          });
          if (ok) onClose();
        },
      });
      return;
    }

    const ok = registerCoilLot(baseLotInput);
    if (ok) onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title="Entrada de material"
      subtitle="Cadastre uma nova cor/material ou dê entrada em bobina fechada, corte avulso ou unidade em uma só tela"
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium text-[var(--ink-2)]"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form="coil-lot-form"
            className="pressable rounded-full bg-[var(--ink)] px-5 py-2 text-xs font-semibold text-white"
          >
            Registrar entrada no estoque
          </button>
        </div>
      }
    >
      <form id="coil-lot-form" onSubmit={handleSubmit} className="space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] p-2">
          <div className="inline-flex rounded-full bg-[var(--surface)] p-0.5 shadow-xs">
            <button
              type="button"
              disabled={db.materiais.length === 0}
              onClick={() => setMode('existing')}
              className={`pressable rounded-full px-3 py-1 text-[11px] font-semibold ${
                mode === 'existing' ? 'bg-[var(--ink)] text-white' : 'text-[var(--ink-2)]'
              }`}
            >
              Material já cadastrado
            </button>
            <button
              type="button"
              onClick={() => setMode('new')}
              className={`pressable rounded-full px-3 py-1 text-[11px] font-semibold ${
                mode === 'new' ? 'bg-[var(--ink)] text-white' : 'text-[var(--ink-2)]'
              }`}
            >
              Novo material / cor
            </button>
          </div>

          <div className="inline-flex rounded-full bg-[var(--surface)] p-0.5 shadow-xs">
            <button
              type="button"
              onClick={() => {
                setEntryFormat('bobina');
                if (selectedMat && mode === 'existing') applyMaterialDefaults(selectedMat);
              }}
              className={`pressable rounded-full px-3 py-1 text-[11px] font-semibold ${
                entryFormat === 'bobina' ? 'bg-[var(--lime)] text-[var(--lime-ink)]' : 'text-[var(--ink-2)]'
              }`}
            >
              Bobina fechada
            </button>
            <button
              type="button"
              onClick={() => setEntryFormat('avulso')}
              className={`pressable rounded-full px-3 py-1 text-[11px] font-semibold ${
                entryFormat === 'avulso' ? 'bg-[var(--lime)] text-[var(--lime-ink)]' : 'text-[var(--ink-2)]'
              }`}
            >
              Corte avulso / un.
            </button>
          </div>
        </div>

        {mode === 'existing' && db.materiais.length > 0 ? (
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Cor / Material *</span>
            <select
              value={materialId}
              onChange={(e) => {
                const nextId = e.target.value;
                setMaterialId(nextId);
                applyMaterialDefaults(db.materiais.find((m) => m.id === nextId));
              }}
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3 text-xs"
            >
              {db.materiais.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.cor ? `${m.cor} · ` : ''}
                  {m.nome} (Saldo: {formatNum(materialSaldo(db, m.id), 2)} {m.unidade})
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div className="space-y-2.5 rounded-xl border border-[var(--line)] bg-[var(--surface-muted)]/60 p-3">
            <div className="grid gap-2.5 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block font-medium text-[var(--ink-2)]">Nome do material *</span>
                <input
                  value={newNome}
                  onChange={(e) => setNewNome(e.target.value)}
                  required={mode === 'new'}
                  placeholder="Ex: Adesivo Refletivo Laranja"
                  className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3"
                />
              </label>
              <label className="block">
                <span className="mb-1 block font-medium text-[var(--ink-2)]">Cor / característica</span>
                <input
                  value={newCor}
                  onChange={(e) => setNewCor(e.target.value)}
                  placeholder="Ex: Laranja Refletivo"
                  className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {COLOR_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setNewCor(p.label);
                    setNewCorHex(p.hex);
                    if (!newNome.trim()) setNewNome(`Adesivo ${p.label}`);
                  }}
                  className={`pressable inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${
                    newCor === p.label
                      ? 'border-[var(--ink)] bg-[var(--ink)] text-white'
                      : 'border-[var(--line)] bg-[var(--surface)] text-[var(--ink-2)]'
                  }`}
                >
                  <span className="h-2.5 w-2.5 rounded-full border border-black/20" style={{ backgroundColor: p.hex }} />
                  {p.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <label className="block">
                <span className="mb-1 block font-medium text-[var(--ink-2)]">Classe</span>
                <select
                  value={newClasse}
                  onChange={(e) => setNewClasse(e.target.value)}
                  className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2"
                >
                  {CLASSES_MAT.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block font-medium text-[var(--ink-2)]">Unidade</span>
                <select
                  value={newUnidade}
                  onChange={(e) => setNewUnidade(e.target.value)}
                  className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2"
                >
                  {UN_ESTOQUE.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block font-medium text-[var(--ink-2)]">Mínimo ({newUnidade})</span>
                <input
                  value={newEstoqueMin}
                  onChange={(e) => setNewEstoqueMin(e.target.value)}
                  className="num h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3"
                />
              </label>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">
              {entryFormat === 'bobina' ? `Metragem / Qtd da bobina (${unit}) *` : `Quantidade avulsa (${unit}) *`}
            </span>
            <input
              value={qtdIni}
              onChange={(e) => setQtdIni(e.target.value)}
              required
              className="num h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
            />
          </label>
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Valor total pago (R$) *</span>
            <input
              value={valorBobinaReais}
              onChange={(e) => setValorBobinaReais(e.target.value)}
              required
              className="num h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
            />
          </label>
        </div>

        <div className="flex items-center justify-between rounded-xl border border-[var(--line)] bg-[var(--surface-muted)] px-3 py-2">
          <span className="text-[var(--ink-3)]">Custo unitário automático por {unit}</span>
          <b className="num text-[var(--green-ink)]">
            {formatBrl(unitCostCents)} / {unit}
          </b>
        </div>

        {/* Rastreio fiscal NF-e (Rondônia RO e demais UFs) */}
        <div className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--surface-muted)]/40 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[var(--ink)]">Dados da Nota Fiscal (NF-e RO / Brasil)</span>
            <label className="pressable inline-flex cursor-pointer items-center gap-1 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--ink)]">
              <FileCode2 className="h-3 w-3" /> Importar XML NF-e
              <input type="file" accept=".xml,text/xml" className="hidden" onChange={(e) => void handleXmlUpload(e)} />
            </label>
          </div>

          <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
            <input
              aria-label="Chave NF-e (44 dígitos)"
              value={chaveNfe}
              onChange={(e) => setChaveNfe(e.target.value)}
              placeholder="Chave NF-e 44 dígitos (ex: 1126... para Rondônia RO)"
              className="mono h-8 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-[11px]"
            />
            <button
              type="button"
              disabled={!decodedKey?.ok || consultingFornecedor}
              onClick={() => void handleLookupIssuerCnpj()}
              className="pressable inline-flex h-8 items-center gap-1 rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-[11px] font-semibold text-[var(--ink)] disabled:opacity-45"
            >
              {consultingFornecedor ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
              Identificar fornecedor
            </button>
          </div>

          {decodedKey?.ok ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--surface)] px-2.5 py-1.5 text-[11px]">
              <span>
                UF: <strong className="text-[var(--ink)]">{decodedKey.uf || decodedKey.ufCode}</strong> · NF{' '}
                <strong className="mono">{decodedKey.numero}</strong> · Emitente{' '}
                <strong className="mono">{formatDoc(decodedKey.cnpj)}</strong>
                {fornLookupName ? ` (${fornLookupName})` : ''}
              </span>
              <a
                href={decodedKey.sefinPortalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-[var(--blue)] hover:underline"
              >
                Portal {decodedKey.uf === 'RO' ? 'SEFIN-RO' : 'NF-e'} <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-2.5">
            <label className="block">
              <span className="mb-1 block font-medium text-[var(--ink-2)]">Número NF</span>
              <input
                value={nf}
                onChange={(e) => setNf(e.target.value)}
                placeholder="Ex: 123456"
                className="mono h-8 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2.5"
              />
            </label>
            <label className="block">
              <span className="mb-1 block font-medium text-[var(--ink-2)]">Lote fabricante</span>
              <input
                value={loteFab}
                onChange={(e) => setLoteFab(e.target.value)}
                placeholder="Ex: FAB-2026"
                className="mono h-8 w-full rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] px-2.5"
              />
            </label>
          </div>

          <InvoiceAttachmentAndOcrTab
            value={anexoNf}
            uploadedBy={user.nome}
            onChange={setAnexoNf}
            onApplyFields={(fields) => {
              if (fields.nfNumero) setNf(fields.nfNumero);
              if (fields.chaveAcesso) setChaveNfe(fields.chaveAcesso);
              if (fields.valorTotalCents > 0) setValorBobinaReais(formatNum(fields.valorTotalCents / 100, 2));
            }}
          />
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-[var(--ink-2)]">
          <input
            type="checkbox"
            checked={updateMaterialCost}
            onChange={(e) => setUpdateMaterialCost(e.target.checked)}
            className="h-4 w-4 accent-[var(--ink)]"
          />
          Atualizar custo/{unit} de referência do material para futuras deduções
        </label>
      </form>
      {securityModal}
    </Modal>
  );
};

export const CoilLotModal = MaterialEntryModal;

export const StockMovementsTab: React.FC = () => {
  const { db } = useErp();
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'todos' | 'entrada' | 'consumo' | 'reconciliacao_deficit'>('todos');
  const openDeficits = useMemo(
    () => db.deficits.filter((d) => d.status === 'aberto' && d.qtdAberta > 0),
    [db.deficits],
  );

  const rows = useMemo(() => {
    const q = normText(search);
    return [...db.movEstoque]
      .sort((a, b) => b.ts - a.ts)
      .filter((m) => {
        if (typeFilter !== 'todos' && m.tipo !== typeFilter) return false;
        if (!q) return true;
        const mat = db.materiais.find((x) => x.id === m.materialId);
        return (
          normText(mat?.nome).includes(q) ||
          normText(mat?.cor).includes(q) ||
          normText(m.lote).includes(q) ||
          normText(m.ref).includes(q) ||
          normText(m.obs).includes(q)
        );
      });
  }, [db.movEstoque, db.materiais, search, typeFilter]);

  return (
    <div className="space-y-3">
      {openDeficits.length > 0 ? (
        <div className="space-y-1.5 rounded-2xl border border-[var(--amber)]/50 bg-[var(--amber-soft)]/50 p-3 text-xs">
          <div className="font-semibold text-[var(--amber-ink)]">
            Déficits pendentes de compra ({openDeficits.length}) — compensação automática FIFO ao registrar entrada:
          </div>
          <div className="flex flex-wrap gap-1.5">
            {openDeficits.map((def) => {
              const mat = db.materiais.find((x) => x.id === def.materialId);
              return (
                <span
                  key={def.id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--amber)]/40 bg-white px-2.5 py-1 text-xs font-medium text-[var(--ink)]"
                >
                  <span className="mono font-bold">{def.orderCode}</span>
                  <span>· {mat?.cor || mat?.nome || def.materialId}:</span>
                  <b className="num text-[var(--red-ink)]">
                    faltam {formatNum(def.qtdAberta, 2)} {mat?.unidade ?? 'm'}
                  </b>
                </span>
              );
            })}
          </div>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['todos', 'Todas movimentações'],
              ['consumo', 'Descontos de serviços'],
              ['entrada', 'Entradas de bobinas'],
              ['reconciliacao_deficit', 'Reconciliações de déficit'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTypeFilter(id)}
              className={`pressable rounded-full px-3 py-1 text-xs font-medium ${
                typeFilter === id
                  ? 'bg-[var(--ink)] text-white'
                  : 'border border-[var(--line)] bg-[var(--surface)] text-[var(--ink-2)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-3)]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Filtrar movimentações por cor, lote ou OV"
            placeholder="Filtrar cor, lote ou OV..."
            className="h-8 w-56 rounded-full border border-[var(--line)] bg-[var(--surface)] pl-8 pr-3 text-xs outline-none focus:border-[var(--ink)]"
          />
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--line-strong)] py-10 text-center text-xs text-[var(--ink-3)]">
          <Layers className="mb-2 h-6 w-6 opacity-50" />
          Nenhuma movimentação encontrada para o filtro selecionado.
        </div>
      ) : (
        <div data-scroll-x="true" className="ios-scroll max-h-[calc(100dvh-310px)] overflow-x-auto overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-[var(--line)] text-[10px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
                <th className="px-3 py-2.5">Data</th>
                <th className="px-3 py-2.5">Tipo</th>
                <th className="px-3 py-2.5">Cor / Material</th>
                <th className="px-3 py-2.5">Lote</th>
                <th className="px-3 py-2.5 text-right">Qtd · Saldo</th>
                <th className="px-3 py-2.5 text-right">Valor</th>
                <th className="px-3 py-2.5">Ref. / Detalhe</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 60).map((mov) => {
                const mat = db.materiais.find((x) => x.id === mov.materialId);
                const lot = db.lotes.find((x) => x.id === mov.loteId);
                const valorDisplay =
                  mov.valorCents && mov.valorCents > 0
                    ? mov.valorCents
                    : lot
                      ? Math.round(Math.abs(mov.qtd) * (lot.custoCents || mat?.custoCents || 0))
                      : 0;
                const bobinaVal = lot ? lotCoilPriceCents(lot, mat) : mat?.valorBobinaCents ?? 0;

                return (
                  <tr key={mov.id} className="border-b border-[var(--line)] last:border-0 hover:bg-[var(--surface-muted)]">
                    <td className="num px-3 py-2.5 text-xs text-[var(--ink-3)]">{formatDateTimeBr(mov.ts)}</td>
                    <td className="px-3 py-2.5">
                      {mov.tipo === 'entrada' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--green-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--green)]">
                          <ArrowDownLeft className="h-3.5 w-3.5" /> Entrada
                        </span>
                      ) : mov.tipo === 'reconciliacao_deficit' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--blue-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--blue-ink)]">
                          <Check className="h-3.5 w-3.5" /> Reconciliação
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--amber-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ink)]">
                          <ArrowUpRight className="h-3.5 w-3.5" /> Desconto
                        </span>
                      )}
                      {mov.origem === 'avulso_personalizado' ? (
                        <span className="ml-1 inline-flex rounded-full border border-[var(--amber)]/50 bg-[var(--amber-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--amber-ink)]">
                          Avulso / Personalizado
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-3 w-3 shrink-0 rounded-full border border-black/15"
                          style={{ backgroundColor: mat?.corHex ?? '#71717A' }}
                        />
                        <span className="font-semibold text-[var(--ink)]">{mat?.cor || mat?.nome || mov.materialId}</span>
                      </div>
                    </td>
                    <td className="mono px-3 py-2.5 text-xs text-[var(--ink-2)]">{mov.lote}</td>
                    <td className="num px-3 py-2.5 text-right">
                      <div className={mov.qtd >= 0 ? 'font-bold text-[var(--green)]' : 'font-bold text-[var(--ink)]'}>
                        {mov.qtd >= 0 ? `+${formatNum(mov.qtd, 2)}` : formatNum(mov.qtd, 2)} {mat?.unidade ?? 'm'}
                      </div>
                      {mov.saldoAntes !== undefined && mov.saldoDepois !== undefined ? (
                        <div className="text-xs text-[var(--ink-3)]">
                          {formatNum(mov.saldoAntes, 2)} → {formatNum(mov.saldoDepois, 2)}
                        </div>
                      ) : null}
                    </td>
                    <td className="num px-3 py-2.5 text-right">
                      <div className="font-semibold text-[var(--ink)]">{formatBrl(valorDisplay)}</div>
                      {bobinaVal > 0 ? (
                        <div className="text-xs text-[var(--ink-3)]">Bobina {formatBrl(bobinaVal)}</div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-[var(--ink-2)]">
                      <span className="mono font-semibold">{mov.ref}</span>
                      {mov.obs ? <div className="text-xs text-[var(--ink-3)]">{mov.obs}</div> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
