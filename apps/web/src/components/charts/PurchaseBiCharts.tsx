import React, { useMemo } from 'react';
import { formatBrl, formatNum } from '../../domain/money.js';
import { inferMaterialCategoryType } from '../../domain/pricing.js';
import type { ErpDatabase, MaterialCategoryType } from '../../domain/types.js';

export interface PurchaseBiMetrics {
  totalSpendCents: number;
  byCategory: Array<{ key: MaterialCategoryType; label: string; cents: number; pct: number }>;
  byMonth: Array<{ month: string; label: string; cents: number }>;
  abcMaterials: Array<{
    materialId: string;
    nome: string;
    cents: number;
    pct: number;
    cumulativePct: number;
    tier: 'A' | 'B' | 'C';
  }>;
}

const CAT_LABELS: Record<MaterialCategoryType, string> = {
  insumo: 'Insumos / Matérias-primas',
  consumivel: 'Consumíveis',
  ferramenta: 'Ferramentas / Equip.',
};

const CAT_COLORS: Record<MaterialCategoryType, string> = {
  insumo: '#2563EB',
  consumivel: '#F59E0B',
  ferramenta: '#10B981',
};

/**
 * Calcula métricas reais de Compras & BI dinamicamente a partir das compras e lotes lançados.
 * Zero dados fictícios.
 */
export function computePurchaseBiMetrics(
  db: ErpDatabase,
  inWindow: (iso: string) => boolean,
): PurchaseBiMetrics {
  const matById = new Map(db.materiais.map((m) => [m.id, m]));
  const catTotals: Record<MaterialCategoryType, number> = { insumo: 0, consumivel: 0, ferramenta: 0 };
  const monthTotals = new Map<string, number>();
  const matTotals = new Map<string, { nome: string; cents: number }>();

  const registerLine = (matId: string, fallbackName: string, cents: number, dateIso: string) => {
    if (cents <= 0 || !inWindow(dateIso)) return;
    const mat = matById.get(matId);
    const cat = inferMaterialCategoryType(mat?.classe ?? '', mat?.categoriaTipo);
    catTotals[cat] += cents;
    const monthKey = dateIso.slice(0, 7) || 'Sem data';
    monthTotals.set(monthKey, (monthTotals.get(monthKey) ?? 0) + cents);
    const prev = matTotals.get(matId) ?? { nome: mat?.nome ?? fallbackName, cents: 0 };
    prev.cents += cents;
    matTotals.set(matId, prev);
  };

  for (const oc of db.compras) {
    if (oc.status === 'cancelado') continue;
    const dateIso = oc.recebidoEm
      ? new Date(oc.recebidoEm).toISOString().slice(0, 10)
      : oc.previsao || new Date(oc.criado).toISOString().slice(0, 10);
    for (const it of oc.itens) {
      const matKey = it.materialId || `item:${it.descricao}`;
      registerLine(matKey, it.descricao || 'Material', Math.round(it.qtd * it.custoUnitCents), dateIso);
    }
  }

  // Também inclui lotes diretos (quando não há ordens de compra correspondentes)
  const purchaseNfs = new Set(db.compras.filter((c) => c.nf).map((c) => c.nf));
  for (const lot of db.lotes) {
    if (lot.nf && purchaseNfs.has(lot.nf)) continue;
    const dateIso = lot.validade || new Date().toISOString().slice(0, 10);
    const cents = lot.valorPagoCents ?? Math.round(lot.qtdIni * lot.custoCents);
    registerLine(lot.materialId, lot.lote, cents, dateIso);
  }

  const totalSpendCents = catTotals.insumo + catTotals.consumivel + catTotals.ferramenta;

  const byCategory: PurchaseBiMetrics['byCategory'] = (['insumo', 'consumivel', 'ferramenta'] as const).map((key) => ({
    key,
    label: CAT_LABELS[key],
    cents: catTotals[key],
    pct: totalSpendCents > 0 ? Math.round((catTotals[key] / totalSpendCents) * 1000) / 10 : 0,
  }));

  const byMonth = Array.from(monthTotals.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-12)
    .map(([month, cents]) => ({
      month,
      label: month.length === 7 ? `${month.slice(5, 7)}/${month.slice(2, 4)}` : month,
      cents,
    }));

  const sortedMats = Array.from(matTotals.entries())
    .sort(([, a], [, b]) => b.cents - a.cents)
    .slice(0, 10);

  let running = 0;
  const abcMaterials: PurchaseBiMetrics['abcMaterials'] = sortedMats.map(([materialId, info]) => {
    running += info.cents;
    const pct = totalSpendCents > 0 ? Math.round((info.cents / totalSpendCents) * 1000) / 10 : 0;
    const cumulativePct = totalSpendCents > 0 ? Math.min(100, Math.round((running / totalSpendCents) * 1000) / 10) : 0;
    const tier: 'A' | 'B' | 'C' = cumulativePct <= 80 ? 'A' : cumulativePct <= 95 ? 'B' : 'C';
    return { materialId, nome: info.nome, cents: info.cents, pct, cumulativePct, tier };
  });

  return { totalSpendCents, byCategory, byMonth, abcMaterials };
}

/** Gera bloco HTML com SVGs embutidos para preservar os 3 gráficos na impressão / PDF. */
export function buildPurchaseBiChartsHtml(metrics: PurchaseBiMetrics): string {
  if (metrics.totalSpendCents <= 0) return '';
  const maxMonth = Math.max(1, ...metrics.byMonth.map((m) => m.cents));
  const monthBars = metrics.byMonth
    .map((m, idx) => {
      const h = Math.max(6, Math.round((m.cents / maxMonth) * 86));
      const x = 16 + idx * 42;
      return `<rect x="${x}" y="${100 - h}" width="26" height="${h}" rx="4" fill="#141619" /><text x="${x + 13}" y="116" text-anchor="middle" font-size="9" fill="#5A6270">${m.label}</text>`;
    })
    .join('');

  const catRows = metrics.byCategory
    .map(
      (c) =>
        `<div style="margin-bottom:6px;font-size:11px"><strong>${c.label}</strong>: ${formatBrl(c.cents)} (${formatNum(c.pct, 1)}%)<div style="height:8px;background:#E5E8EC;border-radius:99px;overflow:hidden;margin-top:2px"><div style="height:100%;width:${Math.min(100, c.pct)}%;background:${CAT_COLORS[c.key]}"></div></div></div>`,
    )
    .join('');

  const abcRows = metrics.abcMaterials
    .map(
      (a) =>
        `<div style="display:flex;justify-content:space-between;font-size:11px;padding:3px 0;border-bottom:1px solid #EEF0F3"><span>[${a.tier}] ${a.nome}</span><span>${formatBrl(a.cents)} (${formatNum(a.cumulativePct, 1)}% acum.)</span></div>`,
    )
    .join('');

  return `<div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:14px 0;page-break-inside:avoid">
    <div style="border:1px solid #E5E8EC;border-radius:12px;padding:12px"><div style="font-size:11px;font-weight:700;margin-bottom:8px">Distribuição por Categoria</div>${catRows}</div>
    <div style="border:1px solid #E5E8EC;border-radius:12px;padding:12px"><div style="font-size:11px;font-weight:700;margin-bottom:8px">Evolução Temporal das Compras</div><svg viewBox="0 0 ${Math.max(240, 32 + metrics.byMonth.length * 42)} 124" width="100%" height="124">${monthBars}</svg></div>
  </div>
  <div style="border:1px solid #E5E8EC;border-radius:12px;padding:12px;margin-bottom:14px;page-break-inside:avoid"><div style="font-size:11px;font-weight:700;margin-bottom:6px">Curva ABC de Materiais Adquiridos</div>${abcRows}</div>`;
}

export const PurchaseBiCharts: React.FC<{ metrics: PurchaseBiMetrics }> = ({ metrics }) => {
  const maxMonth = useMemo(() => Math.max(1, ...metrics.byMonth.map((m) => m.cents)), [metrics.byMonth]);
  const maxAbc = useMemo(() => Math.max(1, ...metrics.abcMaterials.map((a) => a.cents)), [metrics.abcMaterials]);

  if (metrics.totalSpendCents <= 0) {
    return (
      <div className="rounded-[22px] border border-dashed border-[var(--line-strong)] bg-[var(--surface)] p-6 text-center text-xs text-[var(--ink-3)]">
        Nenhuma compra registrada no período selecionado. Os gráficos de categoria, evolução temporal e curva ABC serão gerados dinamicamente assim que compras ou lotes forem lançados.
      </div>
    );
  }

  return (
    <div className="grid gap-4 @[860px]/main:grid-cols-2">
      {/* 1. Distribuição por categoria */}
      <section className="rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-4 sm:p-5">
        <h3 className="text-sm font-semibold text-[var(--ink)]">Distribuição de gastos por categoria</h3>
        <p className="mt-0.5 text-xs text-[var(--ink-3)]">Insumos, consumíveis e ferramentas no período</p>
        <div className="mt-4 space-y-3">
          {metrics.byCategory.map((c) => (
            <div key={c.key} className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--ink)]">{c.label}</span>
                <span className="num font-semibold text-[var(--ink)]">
                  {formatBrl(c.cents)} <span className="text-[var(--ink-3)]">({formatNum(c.pct, 1)}%)</span>
                </span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                <div
                  className="h-full rounded-full transition-[width] duration-300"
                  style={{ width: `${Math.min(100, c.pct)}%`, backgroundColor: CAT_COLORS[c.key] }}
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 2. Evolução temporal das compras */}
      <section className="rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-4 sm:p-5">
        <h3 className="text-sm font-semibold text-[var(--ink)]">Evolução temporal das compras</h3>
        <p className="mt-0.5 text-xs text-[var(--ink-3)]">Total mensal adquirido</p>
        <div className="mt-4 overflow-x-auto ios-scroll" data-scroll-x="true">
          <svg
            viewBox={`0 0 ${Math.max(260, 24 + metrics.byMonth.length * 46)} 140`}
            className="h-36 w-full min-w-[260px]"
            role="img"
            aria-label="Gráfico de evolução temporal das compras"
          >
            {metrics.byMonth.map((m, idx) => {
              const barH = Math.max(8, Math.round((m.cents / maxMonth) * 92));
              const x = 16 + idx * 46;
              return (
                <g key={m.month}>
                  <rect x={x} y={108 - barH} width="28" height={barH} rx="6" fill="var(--ink)" />
                  <text x={x + 14} y="128" textAnchor="middle" fontSize="10" fill="var(--ink-3)">
                    {m.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </section>

      {/* 3. Curva ABC dos materiais mais adquiridos */}
      <section className="rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-4 sm:p-5 @[860px]/main:col-span-2">
        <h3 className="text-sm font-semibold text-[var(--ink)]">Curva ABC de materiais adquiridos</h3>
        <p className="mt-0.5 text-xs text-[var(--ink-3)]">
          Classe A (até 80% do gasto acumulado) · Classe B (80–95%) · Classe C (acima de 95%)
        </p>
        <div className="mt-3 space-y-2">
          {metrics.abcMaterials.map((item) => (
            <div key={item.materialId} className="space-y-1 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-medium text-[var(--ink)]">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      item.tier === 'A'
                        ? 'bg-[var(--lime)] text-[var(--lime-ink)]'
                        : item.tier === 'B'
                          ? 'bg-[var(--amber-soft)] text-[var(--amber-ink)]'
                          : 'bg-[var(--surface-subtle)] text-[var(--ink-2)]'
                    }`}
                  >
                    Classe {item.tier}
                  </span>
                  <span>{item.nome}</span>
                </span>
                <span className="num font-semibold text-[var(--ink)]">
                  {formatBrl(item.cents)} · {formatNum(item.pct, 1)}%{' '}
                  <span className="text-[var(--ink-3)]">(acum. {formatNum(item.cumulativePct, 1)}%)</span>
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                <div
                  className="h-full rounded-full bg-[var(--ink)]"
                  style={{ width: `${Math.max(4, Math.round((item.cents / maxAbc) * 100))}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
