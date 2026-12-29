import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Box,
  Calculator,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileText,
  Package,
  Send,
  Share2,
} from 'lucide-react';
import { formatBrl } from '../../../domain/money.js';
import {
  DEFAULT_MACHINE_PROFILES,
  DEFAULT_MATERIAL_TEMPLATES,
  finishesForCategory,
} from '../domain/catalog.js';
import {
  buildMetragemQuotePayload,
  calculateMetragem,
  sanitizeClientPayload,
  validateMetragemInput,
} from '../domain/engine.js';
import type {
  CalculadoraAction,
  LightingScene,
  MetragemResult,
  SelectedFinishInput,
} from '../domain/types.js';
import { dispatchCalculadoraAction } from '../integrations/bridge.js';
import { buildDimensionedSvgPreview } from '../visual3d/preview.js';

interface CalculadoraDinamicaPanelProps {
  onNotify?: (msg: string, tone?: 'info' | 'error' | 'success') => void;
}

const SCENE_OPTIONS: ReadonlyArray<{ id: LightingScene; label: string }> = [
  { id: 'studio', label: 'Bancada' },
  { id: 'daylight', label: 'Externo Dia' },
  { id: 'night_led', label: 'Noite LED' },
];

/**
 * UI do módulo independente Calculadora Dinâmica (reutiliza tokens e classes existentes).
 * Nenhum preço fictício — usuário informa seus custos reais em centavos/reais.
 * Renderiza o SVG de fallback 2D via <img data-uri> (zero dangerouslySetInnerHTML / XSS).
 */
export const CalculadoraDinamicaPanel: React.FC<CalculadoraDinamicaPanelProps> = ({ onNotify }) => {
  const [clientMode, setClientMode] = useState(false);
  const [materialId, setMaterialId] = useState(DEFAULT_MATERIAL_TEMPLATES[0]?.id ?? 'lona-frontlit-440');
  const [widthCm, setWidthCm] = useState('200');
  const [heightCm, setHeightCm] = useState('100');
  const [quantity, setQuantity] = useState('1');
  const [wastePct, setWastePct] = useState('15');
  const [costM2Reais, setCostM2Reais] = useState('0');
  const [inkM2Reais, setInkM2Reais] = useState('0');
  const [laborReais, setLaborReais] = useState('0');
  const [targetMarginPct, setTargetMarginPct] = useState('30');
  const [minMarginPct, setMinMarginPct] = useState('18');
  const [appliedPriceReais, setAppliedPriceReais] = useState('');
  const [selectedFinishIds, setSelectedFinishIds] = useState<string[]>([]);
  const [scene, setScene] = useState<LightingScene>('studio');
  const [statusMsg, setStatusMsg] = useState('');

  const template = useMemo(
    () =>
      DEFAULT_MATERIAL_TEMPLATES.find((t) => t.id === materialId) ??
      DEFAULT_MATERIAL_TEMPLATES[0] ?? {
        id: 'lona-frontlit-440',
        name: 'Lona Frontlit 440g',
        category: 'lona' as const,
        supplyMode: 'bobina' as const,
        defaultWidthMm: 3200,
        defaultHeightMm: 0,
        defaultThicknessMm: 0.5,
        defaultWastePercent: 15,
        machineProfileId: 'plotter_solvente',
        unitCostCents: 0,
        active: true,
      },
    [materialId],
  );

  const compatibleFinishes = useMemo(
    () => finishesForCategory(template.category),
    [template.category],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        setClientMode((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const parsedInput = useMemo(() => {
    const widthMm = Math.round(Number(widthCm.replace(',', '.')) * 10);
    const heightMm = Math.round(Number(heightCm.replace(',', '.')) * 10);
    const qty = Math.round(Number(quantity));
    const appliedRaw = appliedPriceReais.trim();
    const appliedCents =
      appliedRaw !== '' && Number.isFinite(Number(appliedRaw.replace(',', '.')))
        ? Math.round(Number(appliedRaw.replace(',', '.')) * 100)
        : undefined;

    const finishes: SelectedFinishInput[] = compatibleFinishes
      .filter((f) => selectedFinishIds.includes(f.id))
      .map((f) => ({
        id: f.id,
        label: f.label,
        billingUnit: f.billingUnit,
        unitCostCents: f.unitCostCents,
        ...(f.defaultSpacingCm ? { spacingCm: f.defaultSpacingCm } : {}),
      }));

    return { widthMm, heightMm, qty, appliedCents, finishes };
  }, [appliedPriceReais, compatibleFinishes, heightCm, quantity, selectedFinishIds, widthCm]);

  const validation = useMemo(
    () =>
      validateMetragemInput({
        widthMm: parsedInput.widthMm,
        heightMm: parsedInput.heightMm,
        quantity: parsedInput.qty,
      }),
    [parsedInput.heightMm, parsedInput.qty, parsedInput.widthMm],
  );

  const result: MetragemResult | null = useMemo(() => {
    if (!validation.ok) return null;
    try {
      return calculateMetragem({
        materialCategory: template.category,
        materialId: template.id,
        materialName: template.name,
        supplyMode: template.supplyMode,
        widthMm: parsedInput.widthMm,
        heightMm: parsedInput.heightMm,
        thicknessMm: template.defaultThicknessMm,
        quantity: parsedInput.qty,
        stockWidthMm: template.defaultWidthMm,
        stockHeightMm: template.defaultHeightMm,
        wastePercent: Math.max(0, Number(wastePct.replace(',', '.')) || 0),
        materialCostPerM2Cents: Math.max(0, Math.round((Number(costM2Reais.replace(',', '.')) || 0) * 100)),
        inkCostPerM2Cents: Math.max(0, Math.round((Number(inkM2Reais.replace(',', '.')) || 0) * 100)),
        machineHourCostCents: 0,
        estimatedMinutes: 0,
        laborCostCents: Math.max(0, Math.round((Number(laborReais.replace(',', '.')) || 0) * 100)),
        thirdPartyCostCents: 0,
        taxesPercent: 6,
        feePercent: 3,
        commissionPercent: 5,
        targetMarginPercent: Math.max(0, Number(targetMarginPct.replace(',', '.')) || 0),
        minMarginPercent: Math.max(0, Number(minMarginPct.replace(',', '.')) || 0),
        ...(parsedInput.appliedCents !== undefined ? { appliedPriceCents: parsedInput.appliedCents } : {}),
        finishes: parsedInput.finishes,
        machineProfileId: template.machineProfileId,
      });
    } catch {
      return null;
    }
  }, [
    costM2Reais,
    inkM2Reais,
    laborReais,
    minMarginPct,
    parsedInput.appliedCents,
    parsedInput.finishes,
    parsedInput.heightMm,
    parsedInput.qty,
    parsedInput.widthMm,
    targetMarginPct,
    template,
    validation.ok,
    wastePct,
  ]);

  const svgPreview = useMemo(
    () => (result ? buildDimensionedSvgPreview(result, scene) : ''),
    [result, scene],
  );
  const svgDataUri = useMemo(
    () => (svgPreview ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgPreview)}` : ''),
    [svgPreview],
  );

  const machineMeta = DEFAULT_MACHINE_PROFILES.find((m) => m.id === template.machineProfileId);

  const handleAction = async (action: CalculadoraAction) => {
    if (!result) {
      setStatusMsg('Informe dimensões válidas antes de executar a ação.');
      return;
    }
    const payload = buildMetragemQuotePayload(action, result, {
      type: 'svg_fallback',
      data: svgPreview,
    });

    if (action === 'export_json') {
      const outbound = clientMode ? sanitizeClientPayload(payload) : payload;
      const jsonText = JSON.stringify(outbound, null, 2);
      try {
        await navigator.clipboard.writeText(jsonText);
        setStatusMsg('Resumo JSON copiado para a área de transferência.');
        onNotify?.('JSON da calculadora copiado.', 'success');
      } catch {
        setStatusMsg('JSON gerado — copie manualmente no console ou baixe o arquivo.');
      }
      await dispatchCalculadoraAction('export_json', payload);
      return;
    }

    const res = await dispatchCalculadoraAction(action, payload);
    setStatusMsg(res.message);
    onNotify?.(res.message, res.ok ? 'success' : 'info');
  };

  return (
    <div
      data-testid="calculadora-dinamica-panel"
      className="calc-root space-y-4 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] pb-3">
        <div className="flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-xl bg-[var(--surface-subtle)] text-[var(--ink)]">
            <Calculator className="h-4 w-4" />
          </span>
          <div>
            <div className="font-semibold text-[var(--ink)]">Calculadora Dinâmica (Offline-First)</div>
            <div className="text-[11px] text-[var(--ink-3)]">
              {clientMode
                ? 'Modo Cliente · Custos e margens ocultados por sanitizeClientPayload()'
                : 'Modo Gestor/Vendedor · Composição Holdprint em centavos (Alt+C alterna)'}
            </div>
          </div>
        </div>

        <button
          type="button"
          data-testid="calc-mode-toggle"
          aria-pressed={clientMode}
          onClick={() => setClientMode((v) => !v)}
          className="cadillac-rocker inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-[11px] font-semibold"
        >
          {clientMode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          <span>{clientMode ? 'Modo Cliente' : 'Modo Interno'}</span>
          <span className="cadillac-led" aria-hidden="true" />
        </button>
      </div>

      {!validation.ok ? (
        <div role="alert" className="rounded-xl border border-[var(--red)]/35 bg-[var(--red-soft)] px-3 py-2 text-[var(--red-ink)]">
          {validation.error}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        {/* Coluna Esquerda: Parâmetros e Custos */}
        <div className="space-y-3">
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Material (template sem preço fictício)</span>
            <select
              value={materialId}
              onChange={(e) => {
                setMaterialId(e.target.value);
                setSelectedFinishIds([]);
              }}
              className="h-9 w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 text-xs outline-none focus:border-[var(--accent)]"
            >
              {DEFAULT_MATERIAL_TEMPLATES.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name} ({tpl.supplyMode})
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-3 gap-2">
            <label className="block">
              <span className="mb-1 block text-[11px] text-[var(--ink-3)]">Largura (cm)</span>
              <input value={widthCm} onChange={(e) => setWidthCm(e.target.value)} className="num h-9 w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-2.5 outline-none focus:border-[var(--accent)]" />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] text-[var(--ink-3)]">Altura (cm)</span>
              <input value={heightCm} onChange={(e) => setHeightCm(e.target.value)} className="num h-9 w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-2.5 outline-none focus:border-[var(--accent)]" />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] text-[var(--ink-3)]">Qtd.</span>
              <input value={quantity} onChange={(e) => setQuantity(e.target.value)} className="num h-9 w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-2.5 outline-none focus:border-[var(--accent)]" />
            </label>
          </div>

          <div>
            <div className="mb-1 text-[11px] font-medium text-[var(--ink-2)]">
              Acabamentos compatíveis ({template.category})
            </div>
            <div className="flex flex-wrap gap-1.5">
              {compatibleFinishes.map((fin) => {
                const checked = selectedFinishIds.includes(fin.id);
                return (
                  <button
                    key={fin.id}
                    type="button"
                    aria-pressed={checked}
                    onClick={() =>
                      setSelectedFinishIds((prev) =>
                        prev.includes(fin.id) ? prev.filter((id) => id !== fin.id) : [...prev, fin.id],
                      )
                    }
                    className="cadillac-rocker inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium"
                  >
                    <span className="cadillac-led" aria-hidden="true" />
                    <span>{fin.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {!clientMode ? (
            <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-3 space-y-2.5">
              <div className="text-[10.5px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
                Custos Reais & Margem Holdprint (somente interno)
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <label className="block">
                  <span className="mb-1 block text-[10.5px] text-[var(--ink-3)]">Custo m² (R$)</span>
                  <input value={costM2Reais} onChange={(e) => setCostM2Reais(e.target.value)} className="num h-8 w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 outline-none" />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[10.5px] text-[var(--ink-3)]">Tinta m² (R$)</span>
                  <input value={inkM2Reais} onChange={(e) => setInkM2Reais(e.target.value)} className="num h-8 w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 outline-none" />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[10.5px] text-[var(--ink-3)]">Mão obra (R$)</span>
                  <input value={laborReais} onChange={(e) => setLaborReais(e.target.value)} className="num h-8 w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 outline-none" />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[10.5px] text-[var(--ink-3)]">Perda (%)</span>
                  <input value={wastePct} onChange={(e) => setWastePct(e.target.value)} className="num h-8 w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 outline-none" />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[10.5px] text-[var(--ink-3)]">Margem alvo %</span>
                  <input value={targetMarginPct} onChange={(e) => setTargetMarginPct(e.target.value)} className="num h-8 w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 outline-none" />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[10.5px] text-[var(--ink-3)]">Mínima %</span>
                  <input value={minMarginPct} onChange={(e) => setMinMarginPct(e.target.value)} className="num h-8 w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 outline-none" />
                </label>
              </div>
              <label className="block">
                <span className="mb-1 block text-[10.5px] text-[var(--ink-3)]">Valor real aplicado / negociado (R$ — cálculo reverso)</span>
                <input
                  value={appliedPriceReais}
                  onChange={(e) => setAppliedPriceReais(e.target.value)}
                  placeholder="Deixe vazio para usar o sugerido"
                  className="num h-8 w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 outline-none focus:border-[var(--accent)]"
                />
              </label>
            </div>
          ) : null}
        </div>

        {/* Coluna Direita: Preview Cotado (Fallback 2D SVG seguro) + Resumo */}
        <div className="space-y-3">
          <div className="lunar-dot-display rounded-2xl p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold tracking-[0.08em] text-[var(--ink-2)] uppercase">
                <Box className="h-3.5 w-3.5" />
                {machineMeta?.name ?? 'Equipamento'} · Esquema 2D Cotado
              </span>
              <div className="inline-flex items-center gap-1">
                {SCENE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={scene === opt.id}
                    onClick={() => setScene(opt.id)}
                    className="cadillac-rocker rounded-full px-2 py-0.5 text-[10px] font-semibold"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            {svgDataUri ? (
              <img
                src={svgDataUri}
                alt={`Preview cotado ${template.name}`}
                className="mx-auto h-[196px] w-full rounded-xl border border-[var(--line)] object-contain"
              />
            ) : null}
          </div>

          {result ? (
            <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-3.5 space-y-2">
              {result.pricingInternal.totalCostCents === 0 && !clientMode ? (
                <div className="rounded-lg border border-dashed border-[var(--line-strong)] px-2.5 py-2 text-[11px] text-[var(--ink-3)]">
                  Nenhum custo cadastrado para este cálculo. Informe seus valores reais à esquerda para calcular preço sugerido e lucro.
                </div>
              ) : null}

              <div className="flex items-center justify-between text-xs">
                <span className="text-[var(--ink-2)]">Área útil</span>
                <b className="num text-[var(--ink)]">{result.areaNetM2.toFixed(2)} m²</b>
              </div>

              {!clientMode ? (
                <>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--ink-3)]">Área bruta (+{result.wastePercent}% perda)</span>
                    <span className="num font-semibold text-[var(--ink-2)]">{result.areaGrossM2.toFixed(2)} m²</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--ink-3)]">Custo total</span>
                    <span className="num font-semibold text-[var(--ink)]">{formatBrl(result.pricingInternal.totalCostCents)}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--ink-3)]">Preço sugerido</span>
                    <span className="num font-semibold text-[var(--ink)]">{formatBrl(result.pricingInternal.suggestedPriceCents)}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--ink-3)]">Lucro líquido / Margem / Markup</span>
                    <span className="num font-bold text-[var(--ink)]">
                      {formatBrl(result.pricingInternal.netProfitCents)} · {result.pricingInternal.marginPercent.toFixed(1)}% · {result.pricingInternal.markupFactor.toFixed(2)}×
                    </span>
                  </div>
                  {result.belowMinMargin ? (
                    <div role="alert" className="flex items-center gap-1.5 rounded-lg bg-[var(--red-soft)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--red-ink)]">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      Valor aplicado abaixo da margem mínima ({minMarginPct}%).
                    </div>
                  ) : null}
                </>
              ) : null}

              <div className="flex items-center justify-between border-t border-[var(--line)] pt-2">
                <span className="font-semibold text-[var(--ink-2)]">Valor final</span>
                <span className="studio-display-num text-lg text-[var(--ink)]">
                  {formatBrl(result.pricingInternal.appliedPriceCents)}
                </span>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* 6 Ações desacopladas de integração via bridge.ts */}
      <div className="flex flex-wrap gap-2 border-t border-[var(--line)] pt-3">
        <button type="button" onClick={() => void handleAction('send_to_quote')} className="pressable inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--ink)] px-3 text-[11px] font-semibold text-[var(--accent-ink)]">
          <Send className="h-3 w-3" /> Enviar para Orçamento
        </button>
        <button type="button" onClick={() => void handleAction('create_os')} className="pressable inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-[11px] font-semibold text-[var(--ink)]">
          <FileText className="h-3 w-3" /> Gerar OS no Kanban
        </button>
        <button type="button" onClick={() => void handleAction('reserve_stock')} className="pressable inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-[11px] font-semibold text-[var(--ink)]">
          <Package className="h-3 w-3" /> Reservar Estoque
        </button>
        <button type="button" onClick={() => void handleAction('send_whatsapp')} className="pressable inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-[11px] font-semibold text-[var(--ink)]">
          <Share2 className="h-3 w-3" /> WhatsApp (Cliente)
        </button>
        <button type="button" onClick={() => void handleAction('export_client_pdf')} className="pressable inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-[11px] font-semibold text-[var(--ink)]">
          <Download className="h-3 w-3" /> PDF Cliente
        </button>
        <button type="button" onClick={() => void handleAction('export_json')} className="pressable inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-[11px] font-semibold text-[var(--ink)]">
          <Copy className="h-3 w-3" /> Exportar JSON
        </button>
      </div>

      {statusMsg ? (
        <div role="status" aria-live="polite" className="rounded-xl bg-[var(--surface-muted)] px-3 py-2 text-[11px] text-[var(--ink-2)]">
          {statusMsg}
        </div>
      ) : null}
    </div>
  );
};
