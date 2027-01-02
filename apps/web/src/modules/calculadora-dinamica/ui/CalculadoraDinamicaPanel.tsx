import React, { useEffect, useMemo, useState } from 'react';
import {
  Box,
  Calculator,
  ClipboardList,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileText,
  Package,
  Plus,
  Send,
  Share2,
  Trash2,
} from 'lucide-react';
import { formatBrl } from '../../../domain/money.js';
import {
  DEFAULT_MACHINE_PROFILES,
  DEFAULT_MATERIAL_TEMPLATES,
  finishesForCategory,
} from '../domain/catalog.js';
import {
  buildBriefingText,
  buildClientSafeMultiPdfHtml,
  calculateMultiMaterialSummary,
  MAX_CALC_MATERIALS,
  type CalcMaterialLineInput,
  type MultiMaterialSummary,
} from '../domain/multiMaterial.js';
import { buildMetragemQuotePayload, calculateMetragem, sanitizeClientPayload } from '../domain/engine.js';
import type {
  CalculadoraAction,
  LightingScene,
  SupplyMode,
} from '../domain/types.js';
import { dispatchCalculadoraAction } from '../integrations/bridge.js';
import { buildDimensionedSvgPreview } from '../visual3d/preview.js';
import { TactileCalculatorModal } from '../../../components/common/TactileCalculatorModal.js';

export interface CalcHostStockMaterial {
  id: string;
  nome: string;
  custoCents?: number;
  unidade?: string;
}

export interface CalcHostClient {
  id: string;
  nome: string;
}

export interface CalcHostIntegrationCallbacks {
  onSendToQuote?: (summary: MultiMaterialSummary, clientId: string, briefing: string) => void;
  onCreateAuthorizedOs?: (summary: MultiMaterialSummary, clientId: string, briefing: string) => void;
  onReserveStock?: (summary: MultiMaterialSummary) => string;
  onExportClientPdf?: (html: string, title: string) => void;
  onSendWhatsapp?: (text: string) => void;
}

interface CalculadoraDinamicaPanelProps {
  companyName?: string;
  stockMaterials?: readonly CalcHostStockMaterial[];
  clients?: readonly CalcHostClient[];
  integrations?: CalcHostIntegrationCallbacks;
  onNotify?: (msg: string, tone?: 'info' | 'error' | 'ok') => void;
}

const SCENE_OPTIONS: ReadonlyArray<{ id: LightingScene; label: string }> = [
  { id: 'studio', label: 'Bancada' },
  { id: 'daylight', label: 'Externo Dia' },
  { id: 'night_led', label: 'Noite LED' },
];

function createEmptyLine(index: number): CalcMaterialLineInput {
  const tpl = DEFAULT_MATERIAL_TEMPLATES[0];
  return {
    id: `calc-line-${String(Date.now())}-${String(index)}`,
    label: tpl?.name ?? 'Lona Frontlit 440g',
    category: tpl?.category ?? 'lona',
    supplyMode: tpl?.supplyMode ?? 'bobina',
    widthCm: 200,
    heightCm: 100,
    quantity: 1,
  };
}

function parseOptionalReaisToCents(raw: string): number | undefined {
  const trimmed = raw.trim().replace(',', '.');
  if (!trimmed) return undefined;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Math.round(n * 100);
}

/**
 * UI do módulo independente Calculadora Dinâmica (até 15 materiais/insumos).
 * Custos, perda aceitável, margem e preço desejado/m² são opcionais — em serviços simples
 * basta informar medidas/tamanhos e gerar o briefing/OS/orçamento automaticamente.
 */
export const CalculadoraDinamicaPanel: React.FC<CalculadoraDinamicaPanelProps> = ({
  companyName = 'Rondotanques',
  stockMaterials = [],
  clients = [],
  integrations,
  onNotify,
}) => {
  const [clientMode, setClientMode] = useState(false);
  const [quickCalcOpen, setQuickCalcOpen] = useState(false);
  const [selectedClientId, setSelectedClientId] = useState(clients[0]?.id ?? '');
  const [dimUnit, setDimUnit] = useState<'mm' | 'cm' | 'm'>('cm');
  const [scene, setScene] = useState<LightingScene>('studio');
  const [lines, setLines] = useState<CalcMaterialLineInput[]>(() => [createEmptyLine(1)]);
  const [activeLineId, setActiveLineId] = useState<string>(() => lines[0]?.id ?? '');
  const [selectedFinishIds, setSelectedFinishIds] = useState<string[]>([]);
  const [statusMsg, setStatusMsg] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'c') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        e.preventDefault();
        setClientMode((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const summary = useMemo(() => {
    try {
      return calculateMultiMaterialSummary(lines);
    } catch {
      return calculateMultiMaterialSummary(lines.slice(0, MAX_CALC_MATERIALS));
    }
  }, [lines]);

  const activeLine = lines.find((l) => l.id === activeLineId) ?? lines[0];
  const compatibleFinishes = useMemo(
    () => finishesForCategory(activeLine?.category ?? 'lona'),
    [activeLine?.category],
  );
  const selectedClientName = clients.find((c) => c.id === selectedClientId)?.nome ?? '';

  const previewResult = useMemo(() => {
    if (!activeLine) return null;
    try {
      return calculateMetragem({
        materialCategory: activeLine.category,
        materialId: activeLine.stockMaterialId ?? activeLine.id,
        materialName: activeLine.label || 'Material',
        supplyMode: activeLine.supplyMode,
        widthMm: Math.max(10, Math.round(activeLine.widthCm * 10)),
        heightMm: Math.max(10, Math.round(activeLine.heightCm * 10)),
        thicknessMm: activeLine.category === 'acm' ? 3 : 0.5,
        quantity: Math.max(1, Math.round(activeLine.quantity)),
        stockWidthMm:
          activeLine.supplyMode === 'chapa'
            ? 2440
            : (DEFAULT_MATERIAL_TEMPLATES.find((t) => t.category === activeLine.category && t.supplyMode === activeLine.supplyMode)?.defaultWidthMm ?? 3200),
        stockHeightMm: activeLine.supplyMode === 'chapa' ? 1220 : 0,
        wastePercent: activeLine.wastePercent ?? 0,
        materialCostPerM2Cents: activeLine.unitCostCents ?? 0,
        inkCostPerM2Cents: 0,
        machineHourCostCents: 0,
        estimatedMinutes: 0,
        laborCostCents: 0,
        thirdPartyCostCents: 0,
        taxesPercent: 0,
        feePercent: 0,
        commissionPercent: 0,
        targetMarginPercent: activeLine.targetMarginPercent ?? 0,
        minMarginPercent: 0,
        finishes: compatibleFinishes
          .filter((f) => selectedFinishIds.includes(f.id))
          .map((f) => ({
            id: f.id,
            label: f.label,
            billingUnit: f.billingUnit,
            unitCostCents: f.unitCostCents,
          })),
        machineProfileId: activeLine.category === 'acm' || activeLine.category === 'rigido' ? 'router_cnc' : 'plotter_solvente',
      });
    } catch {
      return null;
    }
  }, [activeLine, compatibleFinishes, selectedFinishIds]);

  const svgPreview = useMemo(
    () => (previewResult ? buildDimensionedSvgPreview(previewResult, scene) : ''),
    [previewResult, scene],
  );
  const svgDataUri = useMemo(
    () => (svgPreview ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgPreview)}` : ''),
    [svgPreview],
  );

  const updateLine = (id: string, patch: Partial<CalcMaterialLineInput>) => {
    setLines((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  };

  const handleAddLine = () => {
    if (lines.length >= MAX_CALC_MATERIALS) {
      setStatusMsg(`Limite máximo de ${String(MAX_CALC_MATERIALS)} materiais atingido.`);
      return;
    }
    const next = createEmptyLine(lines.length + 1);
    setLines((prev) => [...prev, next]);
    setActiveLineId(next.id);
  };

  const handleRemoveLine = (id: string) => {
    if (lines.length <= 1) return;
    setLines((prev) => prev.filter((l) => l.id !== id));
    if (activeLineId === id) {
      const remaining = lines.find((l) => l.id !== id);
      if (remaining) setActiveLineId(remaining.id);
    }
  };

  const handlePickPresetOrStock = (lineId: string, rawKey: string) => {
    if (rawKey.startsWith('stock:')) {
      const matId = rawKey.slice(6);
      const stock = stockMaterials.find((m) => m.id === matId);
      if (stock) {
        updateLine(lineId, {
          stockMaterialId: stock.id,
          label: stock.nome,
          ...(stock.custoCents && stock.custoCents > 0 ? { unitCostCents: stock.custoCents } : {}),
        });
      }
      return;
    }
    const tpl = DEFAULT_MATERIAL_TEMPLATES.find((t) => t.id === rawKey);
    if (tpl) {
      updateLine(lineId, {
        label: tpl.name,
        category: tpl.category,
        supplyMode: tpl.supplyMode,
      });
    }
  };

  const handleAction = async (action: CalculadoraAction) => {
    const clientBriefing = buildBriefingText(summary, {
      companyName,
      ...(selectedClientName ? { clientName: selectedClientName } : {}),
      clientMode: true,
    });
    const internalBriefing = buildBriefingText(summary, {
      companyName,
      ...(selectedClientName ? { clientName: selectedClientName } : {}),
      clientMode: false,
    });

    if (action === 'send_to_quote' && integrations?.onSendToQuote) {
      integrations.onSendToQuote(summary, selectedClientId, internalBriefing);
      const msg = 'Orçamento enviado para a coluna Orçamentos.';
      setStatusMsg(msg);
      onNotify?.(msg, 'ok');
      return;
    }

    if (action === 'create_os' && integrations?.onCreateAuthorizedOs) {
      integrations.onCreateAuthorizedOs(summary, selectedClientId, internalBriefing);
      const msg = 'Fluxo de OS autorizada iniciado no Kanban.';
      setStatusMsg(msg);
      onNotify?.(msg, 'ok');
      return;
    }

    if (action === 'reserve_stock' && integrations?.onReserveStock) {
      const msg = integrations.onReserveStock(summary);
      setStatusMsg(msg);
      onNotify?.(msg, 'info');
      return;
    }

    if (action === 'send_whatsapp' && integrations?.onSendWhatsapp) {
      integrations.onSendWhatsapp(clientBriefing);
      const msg = 'Briefing sanitizado preparado para WhatsApp (sem custos/margem).';
      setStatusMsg(msg);
      onNotify?.(msg, 'ok');
      return;
    }

    if (action === 'export_client_pdf' && integrations?.onExportClientPdf) {
      const html = buildClientSafeMultiPdfHtml(
        summary,
        companyName,
        selectedClientName,
        svgDataUri || null,
      );
      integrations.onExportClientPdf(html, `Briefing · ${selectedClientName || 'Cliente'}`);
      const msg = 'Ficha técnica do cliente gerada em A4 (sem custos/margem).';
      setStatusMsg(msg);
      onNotify?.(msg, 'ok');
      return;
    }

    if (action === 'export_json') {
      const payload = previewResult
        ? buildMetragemQuotePayload('export_json', previewResult, {
            type: svgPreview ? 'svg_fallback' : null,
            data: svgPreview || null,
          })
        : null;
      const exportObj = clientMode && payload ? sanitizeClientPayload(payload) : { items: summary.items, totalNetM2: summary.totalNetM2, totalSuggestedCents: summary.totalSuggestedCents };
      try {
        await navigator.clipboard.writeText(JSON.stringify(exportObj, null, 2));
        setStatusMsg('Resumo JSON copiado para a área de transferência.');
        onNotify?.('JSON da calculadora copiado.', 'ok');
      } catch {
        setStatusMsg('Resumo JSON pronto (clipboard indisponível).');
      }
      return;
    }

    if (previewResult) {
      const payload = buildMetragemQuotePayload(action, previewResult, {
        type: 'svg_fallback',
        data: svgPreview,
      });
      const res = await dispatchCalculadoraAction(action, payload);
      setStatusMsg(res.message);
      onNotify?.(res.message, res.ok ? 'ok' : 'info');
    }
  };

  const handleCopyBriefing = async () => {
    const text = buildBriefingText(summary, {
      companyName,
      ...(selectedClientName ? { clientName: selectedClientName } : {}),
      clientMode,
    });
    try {
      await navigator.clipboard.writeText(text);
      const msg = clientMode ? 'Briefing do cliente copiado (sem custos).' : 'Briefing interno copiado.';
      setStatusMsg(msg);
      onNotify?.(msg, 'ok');
    } catch {
      setStatusMsg('Falha ao copiar briefing.');
    }
  };

  const machineMeta = DEFAULT_MACHINE_PROFILES.find(
    (m) => m.id === (activeLine?.category === 'acm' || activeLine?.category === 'rigido' ? 'router_cnc' : 'plotter_solvente'),
  );

  return (
    <div data-testid="calculadora-dinamica-panel" className="calc-root space-y-4 text-xs">
      {/* Cabeçalho compacto com alternância Interno ↔ Cliente */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] pb-3">
        <div className="flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-xl bg-[var(--surface-subtle)] text-[var(--ink)]">
            <Calculator className="h-4 w-4" />
          </span>
          <div>
            <div className="font-semibold text-[var(--ink)]">
              Calculadora Multi-Material ({lines.length}/{MAX_CALC_MATERIALS})
            </div>
            <div className="text-[11px] text-[var(--ink-3)]">
              {clientMode
                ? 'Modo Cliente · Custos/margem ocultos automaticamente'
                : 'Custos, perda e margem são opcionais · Puxe direto do estoque ou informe tamanhos'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {clients.length > 0 ? (
            <select
              aria-label="Selecionar cliente"
              value={selectedClientId}
              onChange={(e) => setSelectedClientId(e.target.value)}
              className="h-8 max-w-[200px] rounded-xl border border-[var(--line)] bg-[var(--surface)] px-2.5 text-[11px] outline-none"
            >
              <option value="">Sem cliente (somente briefing)</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </select>
          ) : null}

          <button
            type="button"
            data-testid="calc-panel-quick-calc-btn"
            onClick={() => setQuickCalcOpen(true)}
            aria-label="Abrir calculadora rápida"
            className="pressable inline-flex h-8 items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-2.5 text-[11px] font-semibold text-[var(--ink-2)] hover:border-[var(--accent)]/50 hover:text-[var(--ink)]"
          >
            <Calculator className="h-3.5 w-3.5 text-[var(--accent-text)]" />
            <span>Calc. rápida</span>
          </button>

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
      </div>

      {/* Área principal: Lista até 15 materiais à esquerda + Mapa de Materiais Gerados à direita */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.95fr)]">
        {/* Coluna Esquerda: até 15 materiais */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
                Materiais e Medidas ({lines.length}/{MAX_CALC_MATERIALS})
              </span>
              <div
                role="group"
                aria-label="Unidade de entrada"
                className="inline-flex rounded-full border border-[var(--line)] bg-[var(--surface-recessed)] p-0.5 text-[10px] font-bold"
              >
                {(['mm', 'cm', 'm'] as const).map((u) => (
                  <button
                    key={u}
                    type="button"
                    aria-pressed={dimUnit === u}
                    onClick={() => setDimUnit(u)}
                    className={`rounded-full px-2 py-0.5 transition-colors ${
                      dimUnit === u ? 'bg-[var(--ink)] text-[var(--accent-ink)]' : 'text-[var(--ink-3)] hover:text-[var(--ink)]'
                    }`}
                  >
                    {u}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              data-testid="calc-add-material"
              disabled={lines.length >= MAX_CALC_MATERIALS}
              onClick={handleAddLine}
              className="pressable inline-flex h-7 items-center gap-1 rounded-full bg-[var(--ink)] px-3 text-[11px] font-semibold text-[var(--accent-ink)] disabled:opacity-40"
            >
              <Plus className="h-3 w-3" /> Adicionar material
            </button>
          </div>

          <div className="ios-scroll max-h-[340px] space-y-2 overflow-y-auto pr-1">
            {lines.map((line, idx) => {
              const isSelected = line.id === activeLine?.id;
              return (
                <div
                  key={line.id}
                  onClick={() => setActiveLineId(line.id)}
                  className={`rounded-2xl border p-2.5 transition-colors ${
                    isSelected
                      ? 'border-[var(--accent)] bg-[var(--surface)]'
                      : 'border-[var(--line)] bg-[var(--surface-muted)]'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mono text-[10px] font-bold text-[var(--ink-3)]">#{String(idx + 1).padStart(2, '0')}</span>
                    <select
                      aria-label={`Escolher template ou estoque do material ${String(idx + 1)}`}
                      onChange={(e) => handlePickPresetOrStock(line.id, e.target.value)}
                      defaultValue=""
                      className="h-7 min-w-[140px] flex-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 text-[11px] outline-none"
                    >
                      <option value="" disabled>
                        {line.label}
                      </option>
                      {stockMaterials.length > 0 ? (
                        <optgroup label="Estoque / Caixa (custos reais)">
                          {stockMaterials.map((m) => (
                            <option key={m.id} value={`stock:${m.id}`}>
                              {m.nome}
                            </option>
                          ))}
                        </optgroup>
                      ) : null}
                      <optgroup label="Templates (sem preço)">
                        {DEFAULT_MATERIAL_TEMPLATES.map((tpl) => (
                          <option key={tpl.id} value={tpl.id}>
                            {tpl.name} ({tpl.supplyMode})
                          </option>
                        ))}
                      </optgroup>
                    </select>

                    <select
                      aria-label={`Tipo de fornecimento item ${String(idx + 1)}`}
                      value={line.supplyMode}
                      onChange={(e) =>
                        updateLine(line.id, {
                          supplyMode: e.target.value as SupplyMode,
                          category: e.target.value === 'chapa' ? 'acm' : line.category,
                        })
                      }
                      className="h-7 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-1.5 text-[10.5px] outline-none"
                    >
                      <option value="bobina">Bobina</option>
                      <option value="chapa">Chapa</option>
                      <option value="unidade">Unid.</option>
                    </select>

                    {lines.length > 1 ? (
                      <button
                        type="button"
                        aria-label={`Remover material ${String(idx + 1)}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveLine(line.id);
                        }}
                        className="pressable grid h-7 w-7 place-items-center rounded-lg text-[var(--ink-3)] hover:bg-[var(--red-soft)] hover:text-[var(--red)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </div>

                  <div className="mt-2 grid grid-cols-3 gap-1.5 sm:grid-cols-6">
                    <label className="block">
                      <span className="block text-[9.5px] text-[var(--ink-3)]">Larg ({dimUnit})</span>
                      <input
                        value={String(
                          dimUnit === 'mm'
                            ? Math.round(line.widthCm * 10)
                            : dimUnit === 'm'
                              ? Number((line.widthCm / 100).toFixed(3))
                              : line.widthCm,
                        )}
                        onChange={(e) => {
                          const raw = Math.max(0, Number(e.target.value.replace(',', '.')) || 0);
                          const widthCm = dimUnit === 'mm' ? raw / 10 : dimUnit === 'm' ? raw * 100 : raw;
                          updateLine(line.id, { widthCm });
                        }}
                        className="num h-7 w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-1.5 text-[11px] outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="block text-[9.5px] text-[var(--ink-3)]">Alt ({dimUnit})</span>
                      <input
                        value={String(
                          dimUnit === 'mm'
                            ? Math.round(line.heightCm * 10)
                            : dimUnit === 'm'
                              ? Number((line.heightCm / 100).toFixed(3))
                              : line.heightCm,
                        )}
                        onChange={(e) => {
                          const raw = Math.max(0, Number(e.target.value.replace(',', '.')) || 0);
                          const heightCm = dimUnit === 'mm' ? raw / 10 : dimUnit === 'm' ? raw * 100 : raw;
                          updateLine(line.id, { heightCm });
                        }}
                        className="num h-7 w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-1.5 text-[11px] outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="block text-[9.5px] text-[var(--ink-3)]">Qtd</span>
                      <input
                        inputMode="numeric"
                        value={String(line.quantity)}
                        onChange={(e) => updateLine(line.id, { quantity: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
                        className="num h-7 w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-1.5 text-[11px] outline-none"
                      />
                    </label>
                    {!clientMode ? (
                      <>
                        <label className="block">
                          <span className="block text-[9.5px] text-[var(--ink-3)]">Custo/m²</span>
                          <input
                            inputMode="decimal"
                            placeholder="opc."
                            value={line.unitCostCents !== undefined && line.unitCostCents > 0 ? (line.unitCostCents / 100).toFixed(2) : ''}
                            onChange={(e) => {
                              const raw = e.target.value.trim();
                              if (raw === '') {
                                updateLine(line.id, { unitCostCents: 0 });
                                return;
                              }
                              const next = parseOptionalReaisToCents(raw);
                              if (next !== undefined) updateLine(line.id, { unitCostCents: next });
                            }}
                            className="num h-7 w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-1.5 text-[11px] outline-none"
                          />
                        </label>
                        <label className="block">
                          <span className="block text-[9.5px] text-[var(--ink-3)]">Desej./m²</span>
                          <input
                            inputMode="decimal"
                            placeholder="opc."
                            value={line.sellPricePerM2Cents !== undefined && line.sellPricePerM2Cents > 0 ? (line.sellPricePerM2Cents / 100).toFixed(2) : ''}
                            onChange={(e) => {
                              const raw = e.target.value.trim();
                              if (raw === '') {
                                updateLine(line.id, { sellPricePerM2Cents: 0 });
                                return;
                              }
                              const next = parseOptionalReaisToCents(raw);
                              if (next !== undefined) updateLine(line.id, { sellPricePerM2Cents: next });
                            }}
                            className="num h-7 w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-1.5 text-[11px] outline-none"
                          />
                        </label>
                        <label className="block">
                          <span className="block text-[9.5px] text-[var(--ink-3)]">Perda%</span>
                          <input
                            inputMode="decimal"
                            placeholder="opc."
                            value={line.wastePercent !== undefined ? String(line.wastePercent) : ''}
                            onChange={(e) => {
                              const raw = e.target.value.trim();
                              updateLine(line.id, { wastePercent: raw === '' ? 0 : Math.max(0, Number(raw.replace(',', '.')) || 0) });
                            }}
                            className="num h-7 w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-1.5 text-[11px] outline-none"
                          />
                        </label>
                      </>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Acabamentos compatíveis do item ativo */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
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
                  className="cadillac-rocker inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10.5px] font-medium"
                >
                  <span className="cadillac-led" aria-hidden="true" />
                  <span>{fin.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Coluna Direita: Preview 2D Cotado + Mapa de Materiais Gerados */}
        <div className="space-y-3">
          <div className="lunar-dot-display rounded-2xl p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold tracking-[0.08em] text-[var(--ink-2)] uppercase">
                <Box className="h-3.5 w-3.5" />
                {machineMeta?.name ?? 'Equipamento'}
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
                alt={`Preview cotado ${activeLine?.label ?? 'material'}`}
                className="mx-auto h-[156px] w-full rounded-xl border border-[var(--line)] object-contain"
              />
            ) : null}
          </div>

          {/* Mapa de Materiais Gerados */}
          <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
                <ClipboardList className="h-3.5 w-3.5" /> Mapa de Materiais ({summary.items.length})
              </span>
              <button
                type="button"
                onClick={() => void handleCopyBriefing()}
                className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] px-2.5 py-0.5 text-[10.5px] font-semibold text-[var(--ink)]"
              >
                <Copy className="h-3 w-3" /> Copiar briefing
              </button>
            </div>
            <div className="ios-scroll max-h-[140px] space-y-1 overflow-y-auto pr-1 text-[11px]">
              {summary.items.map((it, idx) => (
                <div
                  key={it.id}
                  className="flex items-center justify-between gap-2 rounded-lg bg-[var(--surface-muted)] px-2 py-1"
                >
                  <span className="min-w-0 truncate">
                    <b className="mono text-[10px] text-[var(--ink-3)]">{idx + 1}.</b> {it.label} · {it.widthM.toFixed(2)}×{it.heightM.toFixed(2)}m ({it.quantity}un)
                  </span>
                  <span className="num shrink-0 font-semibold text-[var(--ink)]">
                    {it.areaNetM2.toFixed(2)} m²
                    {!clientMode && it.wastePercent > 0 ? ` (+${it.wastePercent}%)` : ''}
                    {it.linePriceCents > 0 ? ` · ${formatBrl(it.linePriceCents)}` : ''}
                  </span>
                </div>
              ))}
            </div>
            <div className="mt-2 space-y-1.5 border-t border-[var(--line)] pt-2">
              {!clientMode && summary.totalCostCents > 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-[var(--ink-3)]">
                    Custo pago: <b className="num text-[var(--ink)]">{formatBrl(summary.totalCostCents)}</b>
                  </span>
                  <span
                    className={`num font-semibold ${
                      summary.totalSuggestedCents - summary.totalCostCents < 0
                        ? 'text-[var(--red-ink)]'
                        : 'text-[var(--accent-text)]'
                    }`}
                  >
                    Lucro prev.: {formatBrl(summary.totalSuggestedCents - summary.totalCostCents)} (
                    {summary.totalSuggestedCents > 0
                      ? (((summary.totalSuggestedCents - summary.totalCostCents) / summary.totalSuggestedCents) * 100).toFixed(1)
                      : '0.0'}
                    %)
                  </span>
                </div>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="num text-[11px] font-semibold text-[var(--ink-2)]">
                  Área total: {summary.totalNetM2.toFixed(2)} m²
                  {!clientMode && summary.totalGrossM2 > summary.totalNetM2
                    ? ` (Bruta: ${summary.totalGrossM2.toFixed(2)} m²)`
                    : ''}
                </span>
                <span className="studio-display-num text-base text-[var(--ink)]">
                  {summary.hasAnyPricing ? formatBrl(summary.totalSuggestedCents) : 'A definir no caixa'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 6 Botões de Integração conectados diretamente ao ERP hospedeiro */}
      <div className="flex flex-wrap gap-2 border-t border-[var(--line)] pt-3">
        <button type="button" onClick={() => void handleAction('send_to_quote')} className="pressable inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--ink)] px-3 text-[11px] font-semibold text-[var(--accent-ink)]">
          <Send className="h-3 w-3" /> Enviar para Orçamento
        </button>
        <button type="button" onClick={() => void handleAction('create_os')} className="pressable inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-[11px] font-semibold text-[var(--ink)]">
          <FileText className="h-3 w-3" /> Gerar OS Autorizada
        </button>
        <button type="button" onClick={() => void handleAction('reserve_stock')} className="pressable inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-[11px] font-semibold text-[var(--ink)]">
          <Package className="h-3 w-3" /> Checar / Reservar Estoque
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
      <TactileCalculatorModal
        open={quickCalcOpen}
        onClose={() => setQuickCalcOpen(false)}
        placement="center"
      />
    </div>
  );
};
