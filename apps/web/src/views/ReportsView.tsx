import React, { useMemo, useState } from 'react';
import { Download, FileSpreadsheet, Printer } from 'lucide-react';
import {
  calcOrderTotals,
  deriveOrderPaymentState,
  isNfPending,
  orderCode,
} from '../domain/calc.js';
import { computePeriodAccounting } from '../domain/chartData.js';
import { MEI_ANUAL_LIMITE_CENTS, formatOrderPhase } from '../domain/constants.js';
import { addDaysIso, formatDateBr, isoOfTs, todayIso } from '../domain/dates.js';
import { buildReportHtml } from '../domain/documents.js';
import { formatBrl, formatNum } from '../domain/money.js';
import { useErp } from '../store/erpStore.js';
import { PrintPreviewModal, type PrintDocumentPayload } from '../components/print/PrintPreviewModal.js';
import {
  PurchaseBiCharts,
  buildPurchaseBiChartsHtml,
  computePurchaseBiMetrics,
} from '../components/charts/PurchaseBiCharts.js';

type ReportId = 'resultado' | 'clientes' | 'consumo_garantias' | 'fiscal_mei' | 'compras_bi';

interface ReportSpec {
  id: ReportId;
  label: string;
  subtitle: string;
  cols: string[];
  rows: string[][];
  foot?: string[];
  kpis: Array<{ label: string; value: string; sub?: string }>;
}

const REPORT_TABS: ReadonlyArray<{ id: ReportId; label: string }> = [
  { id: 'resultado', label: 'Resultado & Custos' },
  { id: 'clientes', label: 'Clientes & Recebimentos' },
  { id: 'consumo_garantias', label: 'Consumo & Garantias' },
  { id: 'fiscal_mei', label: 'Fiscal & MEI Anual' },
  { id: 'compras_bi', label: 'Compras & BI' },
];

export const ReportsView: React.FC = () => {
  const { db, user } = useErp();
  const canViewCosts = user.perfil !== 'operador';
  const [rep, setRep] = useState<ReportId>('resultado');
  const [dateFrom, setDateFrom] = useState(() => addDaysIso(todayIso(), -30));
  const [dateTo, setDateTo] = useState(() => todayIso());
  const [clientFilter, setClientFilter] = useState('');
  const [nfFilter, setNfFilter] = useState<'todos' | 'conferida' | 'pendente' | 'dispensada'>('todos');
  const [printDoc, setPrintDoc] = useState<PrintDocumentPayload | null>(null);

  const normalizedRange = useMemo(() => {
    const a = dateFrom || '';
    const b = dateTo || '';
    if (a && b && a > b) return { from: b, to: a };
    return { from: a, to: b };
  }, [dateFrom, dateTo]);

  const inWindow = (iso: string) => {
    if (!iso) return true;
    if (normalizedRange.from && iso < normalizedRange.from) return false;
    if (normalizedRange.to && iso > normalizedRange.to) return false;
    return true;
  };

  const meiSummary = useMemo(() => {
    const refYear = (normalizedRange.to || todayIso()).slice(0, 4);
    const yearApprovedCents = db.pedidos
      .filter((p) => p.fase !== 'orcamento' && p.fase !== 'cancelado' && p.fase !== 'perdido')
      .filter((p) => isoOfTs(p.aprovadoEm ?? p.criado).startsWith(refYear))
      .reduce((acc, p) => acc + (p.totalCents ?? calcOrderTotals(p, db).totalCents), 0);
    const pct = Math.min(120, Math.round((yearApprovedCents / MEI_ANUAL_LIMITE_CENTS) * 1000) / 10);
    return { refYear, yearApprovedCents, pct };
  }, [db, normalizedRange.to]);

  const purchaseBi = useMemo(
    () =>
      computePurchaseBiMetrics(db, (iso) => {
        if (!iso) return true;
        if (normalizedRange.from && iso < normalizedRange.from) return false;
        if (normalizedRange.to && iso > normalizedRange.to) return false;
        return true;
      }),
    [db, normalizedRange.from, normalizedRange.to],
  );

  const currentReport = useMemo<ReportSpec>(() => {
    if (rep === 'compras_bi') {
      const rows = purchaseBi.abcMaterials.map((m) => [
        `Classe ${m.tier}`,
        m.nome,
        formatBrl(m.cents),
        `${formatNum(m.pct, 1)}%`,
        `${formatNum(m.cumulativePct, 1)}%`,
      ]);
      const topCat = [...purchaseBi.byCategory].sort((a, b) => b.cents - a.cents)[0];
      return {
        id: 'compras_bi',
        label: 'Relatório Gerencial de Compras & BI',
        subtitle: `Distribuição por categoria, evolução temporal e curva ABC · ${formatDateBr(normalizedRange.from)} a ${formatDateBr(normalizedRange.to)}`,
        cols: ['Curva ABC', 'Material / Insumo', 'Valor adquirido', '% do total', '% acumulado'],
        rows,
        foot: ['Totais', `${rows.length} material(is)`, formatBrl(purchaseBi.totalSpendCents), '100,0%', '100,0%'],
        kpis: [
          {
            label: 'Total adquirido no período',
            value: formatBrl(purchaseBi.totalSpendCents),
            sub: `${purchaseBi.byMonth.length} mês(es) com compras`,
          },
          {
            label: 'Categoria predominante',
            value: topCat && topCat.cents > 0 ? topCat.label : 'Sem compras',
            sub: topCat && topCat.cents > 0 ? `${formatBrl(topCat.cents)} (${formatNum(topCat.pct, 1)}%)` : '',
          },
          {
            label: 'Itens Classe A (curva ABC)',
            value: String(purchaseBi.abcMaterials.filter((a) => a.tier === 'A').length),
            sub: 'Representam até 80% do gasto total',
          },
        ],
      };
    }

    if (rep === 'resultado') {
      const fromIso = normalizedRange.from || addDaysIso(todayIso(), -30);
      const toIso = normalizedRange.to || todayIso();
      const acc = computePeriodAccounting(db, { fromIso, toIso });

      const approvedOrders = db.pedidos
        .filter((p) => p.fase !== 'orcamento' && p.fase !== 'cancelado' && p.fase !== 'perdido')
        .filter((p) => {
          const d = isoOfTs(p.aprovadoEm ?? p.criado);
          return d >= fromIso && d <= toIso;
        })
        .sort((a, b) => (b.aprovadoEm ?? b.criado) - (a.aprovadoEm ?? a.criado));

      let sumBruto = 0;
      let sumInsumos = 0;
      let sumLiquido = 0;

      const rows = approvedOrders.map((p) => {
        const cli = db.clientes.find((c) => c.id === p.clienteId)?.nome ?? '—';
        const bruto = p.totalCents ?? calcOrderTotals(p, db).totalCents;
        const custoAplicado = p.consumos.reduce((s, c) => s + c.custoCents, 0);
        const liquido = bruto - custoAplicado;
        const pay = deriveOrderPaymentState(p, db);
        sumBruto += bruto;
        sumInsumos += custoAplicado;
        sumLiquido += liquido;
        return [
          formatDateBr(isoOfTs(p.aprovadoEm ?? p.criado)),
          orderCode(p),
          cli,
          pay.parcelasLabel,
          formatBrl(bruto),
          canViewCosts ? formatBrl(custoAplicado) : 'Restrito',
          canViewCosts ? formatBrl(liquido) : 'Restrito',
        ];
      });

      const netOperacional = acc.receitaGeradaCents - acc.consumoAdesivosCents;
      return {
        id: 'resultado',
        label: 'Resultado Gerencial & Custo Direto de Adesivos',
        subtitle: `Período ${formatDateBr(fromIso)} a ${formatDateBr(toIso)} · Sem dupla contagem de compras de estoque`,
        cols: ['Data aprov.', 'Ordem', 'Cliente', 'Pagamento', 'Receita aprovada', 'Adesivo aplicado', 'Margem líquida'],
        rows,
        foot: [
          'Totais',
          '',
          `${approvedOrders.length} ordem(ns)`,
          '',
          formatBrl(sumBruto),
          canViewCosts ? formatBrl(sumInsumos) : '—',
          canViewCosts ? formatBrl(sumLiquido) : '—',
        ],
        kpis: [
          { label: 'Receita aprovada no período', value: formatBrl(acc.receitaGeradaCents), sub: `${acc.ordersCount} serviço(s)` },
          {
            label: 'Custo direto adesivos aplicados',
            value: canViewCosts ? formatBrl(acc.consumoAdesivosCents) : 'Restrito',
            sub: canViewCosts ? `Compras em estoque: ${formatBrl(acc.comprasAdesivosCents)}` : '',
          },
          {
            label: 'Saldo após adesivos',
            value: canViewCosts ? formatBrl(netOperacional) : 'Restrito',
            sub: `Recebido em caixa: ${formatBrl(acc.receitaRecebidaCents)}`,
          },
        ],
      };
    }

    if (rep === 'clientes') {
      const list = clientFilter ? db.clientes.filter((c) => c.id === clientFilter) : db.clientes;
      let totalGeral = 0;
      let totalPago = 0;
      let totalAberto = 0;
      const rows = list.map((c) => {
        const orders = db.pedidos.filter(
          (p) =>
            p.clienteId === c.id &&
            p.fase !== 'orcamento' &&
            p.fase !== 'cancelado' &&
            p.fase !== 'perdido' &&
            inWindow(isoOfTs(p.aprovadoEm ?? p.criado)),
        );
        const faturado = orders.reduce((acc, p) => acc + (p.totalCents ?? calcOrderTotals(p, db).totalCents), 0);
        const recs = db.financeiro.filter(
          (f) =>
            f.tipo === 'receber' &&
            f.clienteId === c.id &&
            !f.cancelado &&
            inWindow(f.pagoEm || f.vencimento || isoOfTs(f.criado)),
        );
        const pago = recs.filter((f) => f.pago).reduce((a, f) => a + f.valorCents, 0);
        const aberto = recs.filter((f) => !f.pago).reduce((a, f) => a + f.valorCents, 0);
        totalGeral += faturado;
        totalPago += pago;
        totalAberto += aberto;
        return [c.codigo, c.nome, c.cidade || '—', String(orders.length), formatBrl(aberto), formatBrl(pago), formatBrl(faturado)];
      });
      return {
        id: 'clientes',
        label: 'Carteira de Clientes & Recebimentos',
        subtitle: `Consolidado aprovado · ${list.length} cliente(s)`,
        cols: ['Código', 'Cliente', 'Cidade/UF', 'Serviços aprovados', 'Em aberto', 'Recebido', 'Total vendido'],
        rows,
        foot: ['Totais', '', '', '', formatBrl(totalAberto), formatBrl(totalPago), formatBrl(totalGeral)],
        kpis: [
          { label: 'Total aprovado', value: formatBrl(totalGeral) },
          { label: 'Recebido verificado', value: formatBrl(totalPago) },
          { label: 'Saldo em aberto', value: formatBrl(totalAberto) },
        ],
      };
    }

    if (rep === 'consumo_garantias') {
      const list = db.pedidos
        .filter((p) => p.fase !== 'orcamento' && p.fase !== 'cancelado' && p.fase !== 'perdido')
        .filter((p) => !clientFilter || p.clienteId === clientFilter)
        .filter((p) => inWindow(isoOfTs(p.aprovadoEm ?? p.criado)))
        .sort((a, b) => (b.aprovadoEm ?? b.criado) - (a.aprovadoEm ?? a.criado));

      let sumMeters = 0;
      let sumCost = 0;
      const rows = list.map((p) => {
        const cli = db.clientes.find((c) => c.id === p.clienteId)?.nome ?? '—';
        const lotes = [...new Set(p.consumos.map((c) => c.lote).filter(Boolean))].join(', ') || '—';
        const meters = p.consumos.reduce((s, c) => s + c.qtd, 0);
        const costCents = p.consumos.reduce((s, c) => s + c.custoCents, 0);
        sumMeters += meters;
        sumCost += costCents;
        const lastInsp = p.inspecoes[p.inspecoes.length - 1];
        return [
          p.rastreio || orderCode(p),
          orderCode(p),
          cli,
          formatOrderPhase(p.fase),
          lotes,
          `${formatNum(meters, 2)} m`,
          canViewCosts ? formatBrl(costCents) : '—',
          lastInsp?.leitura ? `${lastInsp.leitura} cd/lx/m²` : '—',
          p.garantiaAte ? formatDateBr(p.garantiaAte) : '—',
        ];
      });

      return {
        id: 'consumo_garantias',
        label: 'Consumo de Cores, Lotes Aplicados & Garantias',
        subtitle: 'Rastreio lote-a-lote por ordem de serviço e prazo de garantia',
        cols: ['Rastreio', 'Ordem', 'Cliente', 'Fase', 'Lotes aplicados', 'Metragem aplicada', 'Custo aplicado', 'Retrorrefletância', 'Garantia até'],
        rows,
        foot: ['Totais', '', `${list.length} OS`, '', '', `${formatNum(sumMeters, 2)} m`, canViewCosts ? formatBrl(sumCost) : '—', '', ''],
        kpis: [
          { label: 'Ordens rastreadas', value: String(list.length) },
          { label: 'Metragem total aplicada', value: `${formatNum(sumMeters, 2)} m` },
          { label: 'Garantias vigentes', value: String(list.filter((p) => Boolean(p.garantiaAte)).length) },
        ],
      };
    }

    // fiscal_mei
    const nfOrders = db.pedidos.filter((p) => {
      if (p.fase !== 'concluido' && !p.nf) return false;
      if (clientFilter && p.clienteId !== clientFilter) return false;
      if (!inWindow(p.nf?.emissao || isoOfTs(p.concluidoEm ?? p.criado))) return false;
      if (nfFilter === 'conferida') return p.nf?.status === 'conferida';
      if (nfFilter === 'pendente') return isNfPending(p);
      if (nfFilter === 'dispensada') return Boolean(p.nfDispensa);
      return true;
    });

    const nfTotalCents = nfOrders.reduce((s, p) => s + (p.nf?.valorCents ?? p.totalCents ?? 0), 0);
    const dasPaidCents = db.financeiro
      .filter((f) => !f.cancelado && f.tipo === 'pagar' && (f.sub === 'DAS MEI' || f.descricao.includes('DAS')))
      .filter((f) => inWindow(f.pagoEm || f.vencimento))
      .reduce((s, f) => s + f.valorCents, 0);

    return {
      id: 'fiscal_mei',
      label: `Controle Fiscal & Faturamento Anual MEI (${meiSummary.refYear})`,
      subtitle: `Limite legal MEI de ${formatBrl(MEI_ANUAL_LIMITE_CENTS)}/ano · Notas fiscais e guias DAS`,
      cols: ['Ordem', 'Cliente', 'Emissão', 'Documento fiscal', 'Situação NF', 'Valor'],
      rows: nfOrders.map((p) => {
        const cli = db.clientes.find((c) => c.id === p.clienteId)?.nome ?? '—';
        const situacao = p.nf ? (p.nf.status === 'conferida' ? 'Conferida' : 'Divergente') : p.nfDispensa ? 'Dispensada' : 'Pendente';
        return [
          orderCode(p),
          cli,
          formatDateBr(p.nf?.emissao || isoOfTs(p.concluidoEm ?? p.criado)),
          p.nf ? `${p.nf.modelo} ${p.nf.numero}` : p.nfDispensa ? p.nfDispensa.motivo : 'Sem NF emitida',
          situacao,
          formatBrl(p.nf?.valorCents ?? p.totalCents ?? 0),
        ];
      }),
      foot: ['Totais notas', '', `${nfOrders.length} doc(s)`, '', '', formatBrl(nfTotalCents)],
      kpis: [
        { label: `Faturamento anual ${meiSummary.refYear} (MEI)`, value: formatBrl(meiSummary.yearApprovedCents) },
        { label: 'Uso do teto R$ 81.000,00', value: `${formatNum(meiSummary.pct, 1)}%` },
        { label: 'Guias DAS MEI no período', value: formatBrl(dasPaidCents) },
      ],
    };
  }, [canViewCosts, clientFilter, db, meiSummary, nfFilter, normalizedRange, purchaseBi, rep]);

  const exportCsv = () => {
    const csvCell = (val: string) => {
      const neutralized = /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
      return `"${neutralized.replace(/"/g, '""')}"`;
    };
    const lines = [currentReport.cols.map(csvCell).join(';'), ...currentReport.rows.map((r) => r.map(csvCell).join(';'))];
    if (currentReport.foot) {
      lines.push(currentReport.foot.map(csvCell).join(';'));
    }
    const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `relatorio_${rep}_${todayIso()}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-xs font-semibold tracking-[0.12em] text-[var(--ink-3)] uppercase">
            Relatórios gerenciais
          </div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[var(--ink)]">
            {currentReport.label}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              setPrintDoc({
                title: currentReport.label,
                subtitle: currentReport.subtitle,
                filename: `relatorio-${rep}-${todayIso()}`,
                html: (() => {
                  const baseHtml = buildReportHtml(
                    currentReport.label,
                    currentReport.subtitle,
                    currentReport.cols,
                    currentReport.rows,
                    currentReport.foot,
                    user.nome,
                    db,
                  );
                  if (rep !== 'compras_bi') return baseHtml;
                  const chartsHtml = buildPurchaseBiChartsHtml(purchaseBi);
                  return chartsHtml ? baseHtml.replace('<table', `${chartsHtml}<table`) : baseHtml;
                })(),
              })
            }
            className="pressable liquid-glass inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold text-[var(--ink)]"
          >
            <Printer className="h-3.5 w-3.5" /> Imprimir A4 / PDF
          </button>
          <button
            type="button"
            onClick={exportCsv}
            className="pressable inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--ink)] px-4 text-xs font-semibold text-white"
          >
            <Download className="h-3.5 w-3.5 text-[var(--accent-ink)]" /> Exportar CSV
          </button>
        </div>
      </div>

      {/* Seletor das 4 visões essenciais sem redundância */}
      <div className="inline-flex flex-wrap rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-1">
        {REPORT_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={rep === t.id}
            onClick={() => setRep(t.id)}
            className={`pressable rounded-full px-3.5 py-1.5 text-xs font-medium ${
              rep === t.id ? 'bg-[var(--ink)] text-white' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Termômetro do Teto MEI na aba Fiscal */}
      {rep === 'fiscal_mei' ? (
        <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 text-xs">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="font-semibold text-[var(--ink)]">
              Termômetro do Teto Anual MEI ({meiSummary.refYear} · limite {formatBrl(MEI_ANUAL_LIMITE_CENTS)})
            </span>
            <span
              className={`num font-bold ${
                meiSummary.pct >= 95
                  ? 'text-[var(--red)]'
                  : meiSummary.pct >= 80
                    ? 'text-[var(--amber-ink)]'
                    : 'text-[var(--green-ink)]'
              }`}
            >
              {formatBrl(meiSummary.yearApprovedCents)} ({formatNum(meiSummary.pct, 1)}%)
            </span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-[var(--surface-subtle)]">
            <div
              style={{ width: `${Math.min(100, meiSummary.pct)}%` }}
              className={`h-full rounded-full ${
                meiSummary.pct >= 95
                  ? 'bg-[var(--red)]'
                  : meiSummary.pct >= 80
                    ? 'bg-[var(--amber)]'
                    : 'bg-[var(--green)]'
              }`}
            />
          </div>
        </div>
      ) : null}

      {/* Filtros */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-3 text-xs">
        <FileSpreadsheet className="h-4 w-4 text-[var(--ink-3)]" />
        <span className="font-semibold text-[var(--ink-2)]">Filtros:</span>
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          aria-label="Data inicial"
          className="h-8 rounded-xl border border-[var(--line-strong)] px-2.5 text-xs"
        />
        <span className="text-[var(--ink-3)]">até</span>
        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          aria-label="Data final"
          className="h-8 rounded-xl border border-[var(--line-strong)] px-2.5 text-xs"
        />

        {(rep === 'clientes' || rep === 'consumo_garantias' || rep === 'fiscal_mei') && (
          <select
            aria-label="Filtrar por cliente"
            value={clientFilter}
            onChange={(e) => setClientFilter(e.target.value)}
            className="h-8 rounded-xl border border-[var(--line-strong)] px-2.5 text-xs"
          >
            <option value="">Todos os clientes</option>
            {db.clientes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
              </option>
            ))}
          </select>
        )}

        {rep === 'fiscal_mei' && (
          <select
            aria-label="Filtrar por situação fiscal"
            value={nfFilter}
            onChange={(e) => setNfFilter(e.target.value as typeof nfFilter)}
            className="h-8 rounded-xl border border-[var(--line-strong)] px-2.5 text-xs"
          >
            <option value="todos">Todas situações NF</option>
            <option value="conferida">NF conferida</option>
            <option value="pendente">NF pendente</option>
            <option value="dispensada">Dispensadas</option>
          </select>
        )}
      </div>

      {/* KPIs do relatório ativo */}
      <div className="grid gap-3 sm:grid-cols-3">
        {currentReport.kpis.map((k) => (
          <div key={k.label} className="rounded-[20px] border border-[var(--line)] bg-[var(--surface)] p-4">
            <div className="text-xs font-medium text-[var(--ink-3)]">{k.label}</div>
            <div className="num mt-1 text-[22px] font-light tracking-[-0.02em] text-[var(--ink)]">{k.value}</div>
            {k.sub ? <div className="mt-0.5 text-xs text-[var(--ink-3)]">{k.sub}</div> : null}
          </div>
        ))}
      </div>

      {/* Gráficos integrados de Compras & BI */}
      {rep === 'compras_bi' ? <PurchaseBiCharts metrics={purchaseBi} /> : null}

      {/* Tabela completa */}
      <div data-scroll-x="true" className="ios-scroll max-h-[65dvh] overflow-x-auto overflow-y-auto rounded-[22px] border border-[var(--line)] bg-[var(--surface)]">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 z-10">
            <tr className="border-b border-[var(--line)] bg-[var(--surface-muted)] text-xs font-semibold tracking-wider text-[var(--ink-3)] uppercase">
              {currentReport.cols.map((col) => (
                <th key={col} className="px-4 py-3 whitespace-nowrap">
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--line)]">
            {currentReport.rows.length === 0 ? (
              <tr>
                <td colSpan={currentReport.cols.length} className="px-4 py-10 text-center text-[var(--ink-3)]">
                  Nenhum registro encontrado para os filtros aplicados.
                </td>
              </tr>
            ) : (
              currentReport.rows.map((r, rIdx) => (
                <tr key={rIdx} className="hover:bg-[var(--surface-muted)]">
                  {r.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      className={`px-4 py-3 ${cIdx === 0 ? 'mono font-semibold' : ''} ${
                        cell.startsWith('R$') || cell.startsWith('-R$') || cell.startsWith('−R$') ? 'num font-semibold' : ''
                      }`}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
          {currentReport.foot ? (
            <tfoot>
              <tr className="border-t-2 border-[var(--line-strong)] bg-[var(--surface-muted)] font-bold text-[var(--ink)]">
                {currentReport.foot.map((fCell, idx) => (
                  <td key={idx} className="num px-4 py-3">
                    {fCell}
                  </td>
                ))}
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>

      <PrintPreviewModal doc={printDoc} onClose={() => setPrintDoc(null)} />
    </div>
  );
};
