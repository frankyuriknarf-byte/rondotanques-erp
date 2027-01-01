import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Eye,
  Layers,
  List,
  Printer,
  Search,
  ShieldCheck,
} from 'lucide-react';
import {
  AUDIT_CATEGORY_MAP,
  buildAuditBlocks,
  classifyAuditCategory,
  detectPersistentFraudPatterns,
  exportAuditBlockCsv,
  listAuditMonths,
  type AuditBlock,
  type AuditBlockId,
  type AuditBlockItem,
  type AuditCategoryId,
  type AuditGroupMode,
  type AuditRiskLevel,
} from '../domain/auditBlocks.js';
import { ALERT_CLASSES } from '../domain/constants.js';
import { formatDateTimeSecBr, isoOfTs, monthNamePt, normText, todayIso } from '../domain/dates.js';
import { buildAuditEntryReportHtml } from '../domain/documents.js';
import { formatBrl } from '../domain/money.js';
import type { AuditEntry } from '../domain/types.js';
import { verifyAuditChain } from '../domain/workflow.js';
import { useErp } from '../store/erpStore.js';
import { PrintPreviewModal, type PrintDocumentPayload } from '../components/print/PrintPreviewModal.js';
import { Modal } from '../components/ui/Overlays.js';

function truncateMiddle(value: string, maxLen = 36): string {
  if (value.length <= maxLen) return value;
  const side = Math.max(8, Math.floor((maxLen - 1) / 2));
  return `${value.slice(0, side)}…${value.slice(-side)}`;
}

function riskBadgeClass(level: AuditRiskLevel): string {
  if (level === 'critico') return 'bg-[var(--red-soft)] text-[var(--red-ink)]';
  if (level === 'alto') return 'bg-[var(--accent-soft)] text-[var(--accent-text)]';
  if (level === 'medio') return 'bg-[var(--amber-soft)] text-[var(--amber-ink)]';
  return 'bg-[var(--surface-subtle)] text-[var(--ink-2)]';
}

function triggerCsvDownload(filename: string, csvContent: string): void {
  const blob = new Blob([`\uFEFF${csvContent}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

const GROUP_MODE_LABELS: ReadonlyArray<readonly [AuditGroupMode, string]> = [
  ['ator', 'Por usuário'],
  ['referencia', 'Por referência'],
  ['pedido', 'Por pedido/OS'],
];

const RISK_LEVEL_LABEL: Record<AuditRiskLevel, string> = {
  baixo: 'Baixo',
  medio: 'Médio',
  alto: 'Alto',
  critico: 'Crítico',
};

type TimelinePeriodMode = 'todos' | 'dia' | 'mes' | 'ano' | 'periodo';

const TIMELINE_CATEGORY_PILLS: ReadonlyArray<readonly ['todos' | AuditCategoryId, string]> = [
  ['todos', 'Todos'],
  ['cadastros', AUDIT_CATEGORY_MAP.cadastros.label],
  ['veiculos', AUDIT_CATEGORY_MAP.veiculos.label],
  ['usuarios', AUDIT_CATEGORY_MAP.usuarios.label],
  ['cancelamentos', AUDIT_CATEGORY_MAP.cancelamentos.label],
  ['estornos', AUDIT_CATEGORY_MAP.estornos.label],
  ['financeiro', AUDIT_CATEGORY_MAP.financeiro.label],
  ['estoque', AUDIT_CATEGORY_MAP.estoque.label],
  ['seguranca', AUDIT_CATEGORY_MAP.seguranca.label],
  ['alertas', AUDIT_CATEGORY_MAP.alertas.label],
  ['documentos', AUDIT_CATEGORY_MAP.documentos.label],
  ['sistema', AUDIT_CATEGORY_MAP.sistema.label],
];

const TIMELINE_PERIOD_MODES: ReadonlyArray<readonly [TimelinePeriodMode, string]> = [
  ['todos', 'Todos'],
  ['dia', 'Dia'],
  ['mes', 'Mês'],
  ['ano', 'Ano'],
  ['periodo', 'Período'],
];

function matchesTimelinePeriod(
  ts: number,
  mode: TimelinePeriodMode,
  day: string,
  month: string,
  year: string,
  from: string,
  to: string,
): boolean {
  if (mode === 'todos') return true;
  if (!Number.isFinite(ts) || ts <= 0) return false;
  const iso = isoOfTs(ts);
  if (mode === 'dia') return !day || iso === day;
  if (mode === 'mes') return !month || iso.slice(0, 7) === month;
  if (mode === 'ano') return !year || iso.slice(0, 4) === year;
  if (from && iso < from) return false;
  if (to && iso > to) return false;
  return true;
}

const AuditBlockPanel: React.FC<{
  block: AuditBlock;
  monthFilter: string;
  groupMode: AuditGroupMode;
  onGroupModeChange: (mode: AuditGroupMode) => void;
  onSelectEntry: (entry: AuditEntry) => void;
  onNotify: (text: string, tone?: 'ok' | 'error' | 'info') => void;
}> = ({ block, monthFilter, groupMode, onGroupModeChange, onSelectEntry, onNotify }) => {
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(() => new Set());

  const toggleGroup = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleExport = () => {
    const csv = exportAuditBlockCsv(block, monthFilter);
    const safeMonth = monthFilter === 'todos' ? 'historico' : monthFilter;
    triggerCsvDownload(`auditoria-${block.id}-${safeMonth}.csv`, csv);
    onNotify(`CSV exportado · ${block.count} registro(s) com checksum ${block.checksum}`);
  };

  return (
    <section
      data-testid={`audit-block-panel-${block.id}`}
      className="space-y-3 rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[16px] font-semibold text-[var(--ink)]">{block.label}</h2>
            <span className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-bold uppercase ${riskBadgeClass(block.riskLevel)}`}>
              Risco {RISK_LEVEL_LABEL[block.riskLevel]} · {block.riskScore}/100
            </span>
            {block.postPaymentNoReversalCount > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--red-soft)] px-2.5 py-0.5 text-[10.5px] font-bold text-[var(--red-ink)]">
                <AlertTriangle className="h-3 w-3" /> {block.postPaymentNoReversalCount} pós-pgto sem estorno
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 break-words text-xs text-[var(--ink-3)]">{block.description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            title="Checksum determinístico FNV do bloco para verificação de integridade"
            className="mono rounded-full border border-[var(--line)] bg-[var(--surface-muted)] px-3 py-1 text-[10.5px] font-semibold text-[var(--ink-2)]"
          >
            SHA/FNV: {block.checksum}
          </span>
          <button
            type="button"
            onClick={handleExport}
            disabled={block.count === 0}
            className="pressable inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" /> Exportar CSV
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] px-3.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span>
            Registros: <strong className="num text-[var(--ink)]">{block.count}</strong>
          </span>
          <span>
            Valor em risco: <strong className="num text-[var(--ink)]">{formatBrl(block.valorEmRiscoCents)}</strong>
          </span>
        </div>
        <div className="inline-flex flex-wrap rounded-full border border-[var(--line)] bg-[var(--surface)] p-0.5 text-[11px]">
          {GROUP_MODE_LABELS.map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              aria-pressed={groupMode === mode}
              onClick={() => onGroupModeChange(mode)}
              className={`pressable rounded-full px-2.5 py-1 font-medium transition-colors ${
                groupMode === mode ? 'bg-[var(--accent-soft)] text-[var(--ink)]' : 'text-[var(--ink-3)] hover:text-[var(--ink)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {block.riskReasons.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="font-semibold text-[var(--ink-3)] uppercase">Fatores:</span>
          {block.riskReasons.map((reason) => (
            <span
              key={reason}
              className="rounded-full border border-[var(--line)] bg-[var(--surface-muted)] px-2.5 py-0.5 text-[var(--ink-2)]"
            >
              {reason}
            </span>
          ))}
        </div>
      ) : null}

      {block.groups.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--line-strong)] py-10 text-center text-xs text-[var(--ink-3)]">
          Nenhum evento encontrado neste bloco para o período selecionado.
        </div>
      ) : (
        <div className="space-y-2.5">
          {block.groups.map((grp) => {
            const isCollapsed = expandedKeys.has(grp.key);
            const hasFlag = grp.items.some((i) => i.postPaymentNoReversal);
            return (
              <div
                key={grp.key}
                className={`overflow-hidden rounded-2xl border ${
                  hasFlag ? 'border-[var(--red)]/45' : 'border-[var(--line)]'
                } bg-[var(--surface)]`}
              >
                <button
                  type="button"
                  onClick={() => toggleGroup(grp.key)}
                  aria-expanded={!isCollapsed}
                  className="flex w-full flex-wrap items-center justify-between gap-2 bg-[var(--surface-muted)]/60 px-3.5 py-2.5 text-left text-xs hover:bg-[var(--surface-muted)]"
                >
                  <span className="inline-flex min-w-0 items-center gap-2 font-semibold text-[var(--ink)]">
                    {isCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--ink-3)]" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--ink-3)]" />
                    )}
                    <span className="break-all">{grp.label}</span>
                    <span className="num rounded-full bg-[var(--surface)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--ink-2)]">
                      {grp.count}
                    </span>
                  </span>
                  <span className="num flex flex-wrap items-center gap-2 text-[11px] text-[var(--ink-2)]">
                    {grp.valorEmRiscoCents > 0 ? <strong>{formatBrl(grp.valorEmRiscoCents)}</strong> : null}
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${riskBadgeClass(grp.maxRiskScore >= 70 ? 'critico' : grp.maxRiskScore >= 45 ? 'alto' : grp.maxRiskScore >= 20 ? 'medio' : 'baixo')}`}>
                      Score {grp.maxRiskScore}
                    </span>
                  </span>
                </button>

                {!isCollapsed ? (
                  <div className="divide-y divide-[var(--line)]">
                    {grp.items.map((item: AuditBlockItem) => (
                      <div
                        key={item.id}
                        className="flex flex-wrap items-start justify-between gap-3 px-3.5 py-2.5 text-xs hover:bg-[var(--surface-muted)]/40"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ink)]">
                              {item.entry.acao}
                            </span>
                            <span className="mono break-all font-semibold text-[var(--ink)]">{item.entry.ref}</span>
                            <span className="num text-[11px] text-[var(--ink-3)]">{formatDateTimeSecBr(item.entry.ts)}</span>
                            <span className="font-medium text-[var(--ink-2)]">· {item.entry.user}</span>
                            {item.postPaymentNoReversal ? (
                              <span className="rounded-full bg-[var(--red-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--red-ink)] uppercase">
                                Pós-pgto sem estorno
                              </span>
                            ) : null}
                            {item.synthetic ? (
                              <span className="rounded-full bg-[var(--amber-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--amber-ink)] uppercase">
                                Lacuna detectada
                              </span>
                            ) : null}
                          </div>
                          <div className="break-words text-[var(--ink-2)] [overflow-wrap:anywhere]">{item.entry.detalhe}</div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-[var(--ink-3)]">
                            {item.valorCents > 0 ? (
                              <span className="num font-semibold text-[var(--ink)]">{formatBrl(item.valorCents)}</span>
                            ) : null}
                            <span className={`rounded-full px-1.5 py-0.5 font-semibold ${riskBadgeClass(item.riskLevel)}`}>
                              Score {item.riskScore}
                            </span>
                            <span>{item.riskReasons.join(' · ')}</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onSelectEntry(item.entry)}
                          aria-label={`Ver detalhes completos do log #${item.entry.n}`}
                          className="pressable inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--ink)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]"
                        >
                          <Eye className="h-3.5 w-3.5" /> Abrir
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};

export const AuditView: React.FC = () => {
  const { db, user, notify } = useErp();
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'timeline' | 'blocos'>('timeline');
  const [monthFilter, setMonthFilter] = useState<string>('todos');
  const [categoryFilter, setCategoryFilter] = useState<'todos' | AuditCategoryId>('todos');
  const [periodMode, setPeriodMode] = useState<TimelinePeriodMode>('todos');
  const [periodDay, setPeriodDay] = useState<string>(() => todayIso());
  const [periodMonth, setPeriodMonth] = useState<string>(() => todayIso().slice(0, 7));
  const [periodYear, setPeriodYear] = useState<string>(() => todayIso().slice(0, 4));
  const [periodFrom, setPeriodFrom] = useState<string>('');
  const [periodTo, setPeriodTo] = useState<string>('');
  const [activeBlockId, setActiveBlockId] = useState<AuditBlockId>('cancelamentos');
  const [groupMode, setGroupMode] = useState<AuditGroupMode>('ator');
  const [selectedEntry, setSelectedEntry] = useState<AuditEntry | null>(null);
  const [printDoc, setPrintDoc] = useState<PrintDocumentPayload | null>(null);

  const chainCheck = useMemo(() => verifyAuditChain(db), [db]);
  const persistentPatterns = useMemo(() => detectPersistentFraudPatterns(db.audit), [db.audit]);
  const duplicateSeqSet = useMemo(() => new Set(chainCheck.duplicateSequences ?? []), [chainCheck.duplicateSequences]);
  const availableMonths = useMemo(() => listAuditMonths(db), [db]);
  const availableYears = useMemo(() => {
    const years = new Set<string>([todayIso().slice(0, 4)]);
    for (const ym of availableMonths) {
      years.add(ym.slice(0, 4));
    }
    return [...years].sort((a, b) => b.localeCompare(a));
  }, [availableMonths]);
  const blocks = useMemo(
    () => buildAuditBlocks(db, { month: monthFilter, groupBy: groupMode }),
    [db, monthFilter, groupMode],
  );
  const activeBlock = blocks.find((b) => b.id === activeBlockId) ?? blocks[0];

  const entries = useMemo(() => {
    const q = normText(query);
    return db.audit
      .slice()
      .reverse()
      .filter((e) => {
        if (categoryFilter !== 'todos' && classifyAuditCategory(e) !== categoryFilter) {
          return false;
        }
        if (!matchesTimelinePeriod(e.ts, periodMode, periodDay, periodMonth, periodYear, periodFrom, periodTo)) {
          return false;
        }
        if (!q) return true;
        return normText(`${e.n} ${e.id} ${e.user} ${e.acao} ${e.entidade} ${e.ref} ${e.detalhe} ${e.hash}`).includes(q);
      })
      .slice(0, 150);
  }, [db.audit, query, categoryFilter, periodMode, periodDay, periodMonth, periodYear, periodFrom, periodTo]);

  const openPrintForEntry = (entry: AuditEntry) => {
    setPrintDoc({
      title: `Auditoria #${entry.n} · ${entry.acao}`,
      subtitle: `${entry.entidade} · Ref. ${truncateMiddle(entry.ref, 36)}`,
      filename: `auditoria-evento-${entry.n}-${todayIso()}`,
      html: buildAuditEntryReportHtml(db, entry, user.nome),
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[11px] font-semibold tracking-[0.12em] text-[var(--ink-3)] uppercase">
            Auditoria encadeada
          </div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[var(--ink)]">
            Registro verificável de ações ({db.audit.length})
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-full border border-[var(--line)] bg-[var(--surface)] p-1 text-xs">
            <button
              type="button"
              aria-pressed={mode === 'blocos'}
              onClick={() => setMode('blocos')}
              className={`pressable inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-semibold transition-colors ${
                mode === 'blocos' ? 'bg-[var(--accent-soft)] text-[var(--ink)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              <Layers className="h-3.5 w-3.5" /> Blocos de Investigação
            </button>
            <button
              type="button"
              aria-pressed={mode === 'timeline'}
              onClick={() => setMode('timeline')}
              className={`pressable inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-semibold transition-colors ${
                mode === 'timeline' ? 'bg-[var(--accent-soft)] text-[var(--ink)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              <List className="h-3.5 w-3.5" /> Linha do Tempo
            </button>
          </div>
          {mode === 'timeline' ? (
            <div className="relative w-full sm:w-auto">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-3)]" />
              <input
                aria-label="Filtrar logs de auditoria"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filtrar ação, usuário, ref. ou hash..."
                className="h-9 w-full rounded-full border border-[var(--line)] bg-[var(--surface)] pr-3 pl-8 text-xs outline-none focus:border-[var(--ink)] sm:w-64"
              />
            </div>
          ) : (
            <select
              aria-label="Filtrar período dos blocos de auditoria"
              value={monthFilter}
              onChange={(e) => setMonthFilter(e.target.value)}
              className="h-9 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            >
              <option value="todos">Todos os períodos</option>
              {availableMonths.map((ym) => (
                <option key={ym} value={ym}>
                  {monthNamePt(ym)} ({ym})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => {
              const res = verifyAuditChain(db);
              if (res.ok) {
                notify(`Cadeia íntegra · ${res.count} eventos verificados`);
              } else if (res.issueKind === 'sync_branch') {
                const dupList = res.duplicateSequences?.length
                  ? ` (${res.duplicateSequences.map((n) => `#${n}`).join(', ')})`
                  : '';
                notify(`Divergência de sincronização entre dispositivos${dupList} · hashes íntegros`, 'info');
              } else if (res.issueKind === 'sequence_gap') {
                notify(`Lacuna de sequência no evento #${(res.brokenAt ?? 0) + 1} · hashes íntegros`, 'info');
              } else {
                notify(`Adulteração crítica de hash no evento #${(res.brokenAt ?? 0) + 1}`, 'error');
              }
            }}
            className="pressable inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--ink)] px-4 text-xs font-semibold text-white"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent-ink)]" /> Verificar integridade
          </button>
        </div>
      </div>

      <div
        data-testid="audit-integrity-banner"
        data-issue-kind={chainCheck.ok ? 'ok' : chainCheck.issueKind ?? 'hash_mismatch'}
        className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-2.5 text-xs ${
          chainCheck.ok
            ? 'border-[var(--line-strong)] bg-[var(--surface-muted)] text-[var(--ink)]'
            : chainCheck.issueKind === 'hash_mismatch'
              ? 'border-[var(--red)]/45 bg-[var(--red-soft)] text-[var(--red-ink)]'
              : 'border-[var(--amber)]/50 bg-[var(--amber-soft)] text-[var(--amber-ink)]'
        }`}
      >
        <span className="inline-flex min-w-0 items-center gap-2 font-medium">
          {chainCheck.ok ? (
            <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--accent-text)]" />
          ) : chainCheck.issueKind === 'hash_mismatch' ? (
            <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--red)]" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--amber-ink)]" />
          )}
          <span className="break-words">
            {chainCheck.ok
              ? `Cadeia encadeada íntegra e protegida contra exclusão (${chainCheck.count} evento(s) imutáveis).`
              : chainCheck.issueKind === 'sync_branch'
                ? `Divergência de sincronização entre dispositivos${
                    chainCheck.duplicateSequences && chainCheck.duplicateSequences.length > 0
                      ? ` · sequência(s) duplicada(s): ${chainCheck.duplicateSequences.map((n) => `#${n}`).join(', ')}`
                      : ''
                  }. Hashes individuais íntegros (sem indício de adulteração).`
                : chainCheck.issueKind === 'sequence_gap'
                  ? `Lacuna ou evento fora de sequência na posição #${(chainCheck.brokenAt ?? 0) + 1}. Hashes individuais íntegros.`
                  : `Alerta crítico de integridade: adulteração de hash detectada no evento #${(chainCheck.brokenAt ?? 0) + 1}.`}
          </span>
        </span>
        <span className="mono text-[10.5px] font-semibold uppercase opacity-80">
          {chainCheck.ok
            ? 'Registro permanente · Antifraude'
            : chainCheck.issueKind === 'sync_branch'
              ? 'Sincronização entre aparelhos'
              : chainCheck.issueKind === 'sequence_gap'
                ? 'Revisão de ordem'
                : 'Adulteração crítica'}
        </span>
      </div>

      {persistentPatterns.length > 0 ? (
        <section
          data-testid="audit-persistent-alerts"
          className="space-y-2.5 rounded-[22px] border border-[var(--amber)]/45 bg-[var(--surface)] p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
              <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--red)]" />
              Alertas de padrão persistente ({persistentPatterns.length})
            </h2>
            <span className="text-[11px] font-medium text-[var(--ink-3)]">
              Análise automática de recorrência suspeita na trilha
            </span>
          </div>
          <div className="grid gap-2.5 md:grid-cols-2">
            {persistentPatterns.map((pattern) => (
              <div
                key={pattern.id}
                className={`min-w-0 rounded-2xl border p-3 text-xs ${
                  pattern.severity === 'critico'
                    ? 'border-[var(--red)]/45 bg-[var(--red-soft)]/50'
                    : 'border-[var(--amber)]/45 bg-[var(--amber-soft)]/50'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="font-semibold text-[var(--ink)]">{pattern.title}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                      pattern.severity === 'critico'
                        ? 'bg-[var(--red-soft)] text-[var(--red-ink)]'
                        : 'bg-[var(--amber-soft)] text-[var(--amber-ink)]'
                    }`}
                  >
                    {pattern.severity === 'critico' ? 'Crítico' : 'Atenção'} · {pattern.count}x / {pattern.windowLabel}
                  </span>
                </div>
                <div className="mt-1 break-words text-[var(--ink-2)]">{pattern.detail}</div>
                {pattern.refs.length > 0 ? (
                  <div className="mono mt-1.5 min-w-0 break-all text-[10.5px] text-[var(--ink-3)]">
                    Ref.: {pattern.refs.join(', ')}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {mode === 'blocos' ? (
        <div className="space-y-3">
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {blocks.map((block) => {
              const isSelected = block.id === activeBlockId;
              return (
                <button
                  key={block.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setActiveBlockId(block.id)}
                  className={`pressable flex min-w-0 flex-col rounded-2xl border p-3.5 text-left transition-colors ${
                    isSelected
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink)]'
                      : 'border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:border-[var(--line-strong)] hover:bg-[var(--surface-muted)]'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold">{block.shortLabel}</span>
                    <span className={`num rounded-full px-2 py-0.5 text-[10.5px] font-bold ${riskBadgeClass(block.riskLevel)}`}>
                      {block.count}
                    </span>
                  </div>
                  <div className="num mt-1.5 text-[17px] font-light tracking-[-0.02em] text-[var(--ink)]">
                    {formatBrl(block.valorEmRiscoCents)}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[10.5px] text-[var(--ink-2)]">
                    <span>Score {block.riskScore}/100</span>
                    {block.postPaymentNoReversalCount > 0 ? (
                      <span className="font-bold text-[var(--red-ink)]">
                        {block.postPaymentNoReversalCount} sem estorno
                      </span>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>

          {activeBlock ? (
            <AuditBlockPanel
              block={activeBlock}
              monthFilter={monthFilter}
              groupMode={groupMode}
              onGroupModeChange={setGroupMode}
              onSelectEntry={setSelectedEntry}
              onNotify={notify}
            />
          ) : null}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="space-y-2 rounded-[20px] border border-[var(--line)] bg-[var(--surface)] p-3">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtrar eventos por categoria">
              {TIMELINE_CATEGORY_PILLS.map(([catId, catLabel]) => (
                <button
                  key={catId}
                  type="button"
                  aria-pressed={categoryFilter === catId}
                  onClick={() => setCategoryFilter(catId)}
                  className={`pressable rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    categoryFilter === catId
                      ? 'border-[var(--ink)] bg-[var(--ink)] text-white'
                      : 'border-[var(--line)] bg-[var(--surface)] text-[var(--ink-2)] hover:border-[var(--line-strong)] hover:text-[var(--ink)]'
                  }`}
                >
                  {catLabel}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-2 text-xs">
              <div className="inline-flex flex-wrap rounded-full border border-[var(--line)] bg-[var(--surface-muted)] p-0.5 text-[11px]" role="group" aria-label="Filtrar eventos por período">
                {TIMELINE_PERIOD_MODES.map(([pMode, pLabel]) => (
                  <button
                    key={pMode}
                    type="button"
                    aria-pressed={periodMode === pMode}
                    onClick={() => setPeriodMode(pMode)}
                    className={`pressable rounded-full px-2.5 py-1 font-medium transition-colors ${
                      periodMode === pMode
                        ? 'bg-[var(--surface)] text-[var(--ink)] shadow-sm'
                        : 'text-[var(--ink-3)] hover:text-[var(--ink)]'
                    }`}
                  >
                    {pLabel}
                  </button>
                ))}
              </div>
              {periodMode === 'dia' ? (
                <input
                  type="date"
                  aria-label="Dia da auditoria"
                  value={periodDay}
                  onChange={(e) => setPeriodDay(e.target.value)}
                  className="h-8 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 text-xs outline-none focus:border-[var(--ink)]"
                />
              ) : null}
              {periodMode === 'mes' ? (
                <input
                  type="month"
                  aria-label="Mês da auditoria"
                  value={periodMonth}
                  onChange={(e) => setPeriodMonth(e.target.value)}
                  className="h-8 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 text-xs outline-none focus:border-[var(--ink)]"
                />
              ) : null}
              {periodMode === 'ano' ? (
                <select
                  aria-label="Ano da auditoria"
                  value={periodYear}
                  onChange={(e) => setPeriodYear(e.target.value)}
                  className="h-8 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 text-xs outline-none focus:border-[var(--ink)]"
                >
                  {availableYears.map((yr) => (
                    <option key={yr} value={yr}>
                      {yr}
                    </option>
                  ))}
                </select>
              ) : null}
              {periodMode === 'periodo' ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="date"
                    aria-label="Data inicial da auditoria"
                    value={periodFrom}
                    onChange={(e) => setPeriodFrom(e.target.value)}
                    className="h-8 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 text-xs outline-none focus:border-[var(--ink)]"
                  />
                  <span className="text-[var(--ink-3)]">até</span>
                  <input
                    type="date"
                    aria-label="Data final da auditoria"
                    value={periodTo}
                    onChange={(e) => setPeriodTo(e.target.value)}
                    className="h-8 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 text-xs outline-none focus:border-[var(--ink)]"
                  />
                </div>
              ) : null}
              <span className="ml-auto text-[11px] text-[var(--ink-3)]">
                {entries.length} registro(s) exibido(s)
              </span>
            </div>
          </div>

          <div data-scroll-x="true" className="ios-scroll max-h-[65dvh] overflow-x-auto overflow-y-auto rounded-[22px] border border-[var(--line)] bg-[var(--surface)]">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-[var(--line)] bg-[var(--surface-muted)] text-[10px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
                <th className="px-4 py-3">#</th>
                <th className="px-4 py-3">Data / Hora</th>
                <th className="px-4 py-3">Usuário</th>
                <th className="px-4 py-3">Ação</th>
                <th className="px-4 py-3">Referência</th>
                <th className="px-4 py-3">Detalhe</th>
                <th className="px-4 py-3">Hash</th>
                <th className="px-4 py-3 text-right">Registro</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {entries.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-[var(--ink-3)]">
                    Nenhum registro de auditoria encontrado.
                  </td>
                </tr>
              ) : (
                entries.map((e) => (
                  <tr
                    key={e.id}
                    onClick={() => setSelectedEntry(e)}
                    className="cursor-pointer transition-colors hover:bg-[var(--surface-muted)]"
                  >
                    <td className="mono px-4 py-2.5 text-[var(--ink-3)]">
                      <span>{e.n}</span>
                      {duplicateSeqSet.has(e.n) ? (
                        <span
                          title="Sequência registrada em sincronização simultânea multi-dispositivo"
                          className="ml-1 inline-block rounded-full bg-[var(--amber-soft)] px-1.5 py-0.5 text-[9px] font-bold text-[var(--amber-ink)] uppercase"
                        >
                          Sync
                        </span>
                      ) : null}
                    </td>
                    <td className="num px-4 py-2.5 whitespace-nowrap text-[var(--ink-2)]">{formatDateTimeSecBr(e.ts)}</td>
                    <td className="px-4 py-2.5 font-medium text-[var(--ink)]">{e.user}</td>
                    <td className="px-4 py-2.5">
                      <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-semibold text-[var(--ink)]">
                        {e.acao}
                      </span>
                    </td>
                    <td className="mono max-w-[200px] break-all px-4 py-2.5 font-semibold text-[var(--ink)]">{e.ref}</td>
                    <td className="max-w-[300px] break-words px-4 py-2.5 text-[var(--ink-2)] [overflow-wrap:anywhere]">{e.detalhe}</td>
                    <td className="mono px-4 py-2.5 text-xs text-[var(--ink-3)]">{e.hash}</td>
                    <td className="px-4 py-2.5 text-right" onClick={(ev) => ev.stopPropagation()}>
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setSelectedEntry(e)}
                          aria-label={`Ver detalhes completos do log #${e.n}`}
                          className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--ink)] hover:border-[var(--ink)]"
                        >
                          <Eye className="h-3.5 w-3.5" /> Abrir
                        </button>
                        <button
                          type="button"
                          onClick={() => openPrintForEntry(e)}
                          aria-label={`Imprimir relatório do log #${e.n}`}
                          className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--ink)] px-2.5 py-1 text-xs font-semibold text-white"
                        >
                          <Printer className="h-3.5 w-3.5 text-[var(--accent-ink)]" /> Imprimir
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          </div>
        </div>
      )}

      <Modal
        open={Boolean(selectedEntry)}
        onClose={() => setSelectedEntry(null)}
        size="md"
        title={selectedEntry ? `Registro de Auditoria #${selectedEntry.n} · ${selectedEntry.acao}` : 'Detalhes do Log'}
        subtitle={
          selectedEntry
            ? `${selectedEntry.entidade} · Ref. ${truncateMiddle(selectedEntry.ref, 32)} · ${formatDateTimeSecBr(selectedEntry.ts)}`
            : ''
        }
        footer={
          selectedEntry ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ink-2)]">
                {chainCheck.ok ? (
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--green)]" />
                ) : chainCheck.issueKind === 'hash_mismatch' ? (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--red)]" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--amber-ink)]" />
                )}
                {chainCheck.ok
                  ? 'Assinatura de cadeia verificada'
                  : chainCheck.issueKind === 'sync_branch'
                    ? 'Hash íntegro · divergência de sincronização'
                    : chainCheck.issueKind === 'sequence_gap'
                      ? 'Hash íntegro · lacuna de sequência'
                      : 'Alerta crítico de adulteração'}
              </span>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedEntry(null)}
                  className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium text-[var(--ink-2)]"
                >
                  Fechar
                </button>
                <button
                  type="button"
                  onClick={() => openPrintForEntry(selectedEntry)}
                  className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white"
                >
                  <Printer className="h-3.5 w-3.5 text-[var(--accent-ink)]" /> Imprimir relatório deste registro
                </button>
              </div>
            </div>
          ) : null
        }
      >
        {selectedEntry ? (
          <div className="min-w-0 space-y-3 text-xs">
            <div className="min-w-0 break-words rounded-xl border border-[var(--line)] bg-[var(--surface-muted)]/60 px-3 py-2 text-[var(--ink-2)] [overflow-wrap:anywhere]">
              {selectedEntry.entidade} · Ref. <span className="mono break-all font-semibold text-[var(--ink)]">{selectedEntry.ref}</span> · {formatDateTimeSecBr(selectedEntry.ts)}
            </div>
            <div className="grid min-w-0 gap-2.5 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-3.5 sm:grid-cols-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--ink-3)] uppercase">Sequência / ID interno</div>
                <div className="mono mt-0.5 break-all font-semibold text-[var(--ink)]">
                  #{selectedEntry.n} · {selectedEntry.id}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--ink-3)] uppercase">Data / Hora e UNIX</div>
                <div className="num mt-0.5 break-words text-[var(--ink)]">
                  {formatDateTimeSecBr(selectedEntry.ts)} ({selectedEntry.ts})
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--ink-3)] uppercase">Usuário executor</div>
                <div className="mt-0.5 break-words font-semibold text-[var(--ink)]">{selectedEntry.user}</div>
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--ink-3)] uppercase">Ação / Entidade / Referência</div>
                <div className="mt-0.5 break-words font-semibold text-[var(--ink)]">
                  {selectedEntry.acao} · {selectedEntry.entidade} · <span className="mono break-all">{selectedEntry.ref}</span>
                </div>
              </div>
              <div className="min-w-0 sm:col-span-2">
                <div className="text-xs font-semibold text-[var(--ink-3)] uppercase">Descrição completa</div>
                <div className="mt-0.5 break-words rounded-xl border border-[var(--line)] bg-[var(--surface)] p-2.5 text-[var(--ink)] [overflow-wrap:anywhere]">
                  {selectedEntry.detalhe}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--ink-3)] uppercase">Hash atual</div>
                <div className="mono mt-0.5 break-all rounded-lg bg-[var(--surface)] px-2 py-1 text-xs text-[var(--ink)]">
                  {selectedEntry.hash}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--ink-3)] uppercase">Hash anterior (prev)</div>
                <div className="mono mt-0.5 break-all rounded-lg bg-[var(--surface)] px-2 py-1 text-xs text-[var(--ink-2)]">
                  {selectedEntry.prev}
                </div>
              </div>
            </div>

            {selectedEntry.extra && Object.keys(selectedEntry.extra).length > 0 ? (
              <div className="min-w-0 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-3.5">
                <div className="mb-1.5 text-xs font-semibold text-[var(--ink-3)] uppercase">
                  Metadados adicionais
                </div>
                <pre className="mono max-w-full overflow-x-auto whitespace-pre-wrap break-all rounded-xl bg-[var(--surface-muted)] p-2.5 text-xs text-[var(--ink)]">
                  {JSON.stringify(selectedEntry.extra, null, 2)}
                </pre>
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>

      <PrintPreviewModal doc={printDoc} onClose={() => setPrintDoc(null)} />
    </div>
  );
};

export const AlertsView: React.FC<{ onOpenOrder: (id: string) => void }> = ({ onOpenOrder }) => {
  const { alerts, acknowledgeAlert, snoozeAlertItem, notify } = useErp();
  const [sevFilter, setSevFilter] = useState<'todos' | 'critico' | 'atencao' | 'info'>('todos');
  const [groupLimits, setGroupLimits] = useState<Readonly<Record<string, number>>>({});
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set());

  const critCount = alerts.filter((a) => a.sev === 'critico').length;
  const attCount = alerts.filter((a) => a.sev === 'atencao').length;
  const infoCount = alerts.filter((a) => a.sev === 'info').length;
  const visibleAlerts = sevFilter === 'todos' ? alerts : alerts.filter((a) => a.sev === sevFilter);

  const groupedAlerts = useMemo(() => {
    const byClass = new Map<string, typeof visibleAlerts>();
    for (const al of visibleAlerts) {
      const bucket = byClass.get(al.classe);
      if (bucket) bucket.push(al);
      else byClass.set(al.classe, [al]);
    }
    return [...byClass.entries()]
      .map(([classe, items]) => {
        const crit = items.filter((i) => i.sev === 'critico').length;
        const att = items.filter((i) => i.sev === 'atencao').length;
        return {
          classe: classe as keyof typeof ALERT_CLASSES,
          label: ALERT_CLASSES[classe as keyof typeof ALERT_CLASSES].nome,
          items,
          crit,
          att,
        };
      })
      .sort((a, b) => b.crit - a.crit || b.items.length - a.items.length);
  }, [visibleAlerts]);

  const toggleGroupCollapse = (classe: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(classe)) next.delete(classe);
      else next.add(classe);
      return next;
    });
  };

  const handleAcknowledgeGroup = (label: string, items: typeof visibleAlerts) => {
    const uniqueKeys = [...new Set(items.map((item) => item.key))];
    if (uniqueKeys.length === 0) return;
    for (const key of uniqueKeys) {
      acknowledgeAlert(key, `Ciente em lote (${label})`);
    }
    notify(`${uniqueKeys.length} alerta(s) de ${label} marcados como ciente`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[11px] font-semibold tracking-[0.12em] text-[var(--ink-3)] uppercase">
            Central de alertas agrupados
          </div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[var(--ink)]">
            Prazos, vencimentos e conformidade ({alerts.length} em {groupedAlerts.length} {groupedAlerts.length === 1 ? 'grupo' : 'grupos'})
          </h1>
        </div>
        <div className="inline-flex flex-wrap rounded-full border border-[var(--line)] bg-[var(--surface)] p-1 text-xs">
          {(
            [
              ['todos', `Todos (${alerts.length})`],
              ['critico', `Críticos (${critCount})`],
              ['atencao', `Atenção (${attCount})`],
              ...(infoCount > 0 ? ([['info', `Informativos (${infoCount})`]] as const) : []),
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={sevFilter === id}
              onClick={() => setSevFilter(id)}
              className={`pressable rounded-full px-3 py-1 font-medium ${
                sevFilter === id ? 'bg-[var(--ink)] text-white' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {groupedAlerts.length === 0 ? (
        <div className="rounded-[22px] border border-dashed border-[var(--line-strong)] bg-[var(--surface)] py-14 text-center text-xs text-[var(--ink-3)]">
          Nenhum alerta ativo no momento.
        </div>
      ) : (
        <div className="ios-scroll max-h-[calc(100dvh-230px)] space-y-3 overflow-y-auto pr-1">
          {groupedAlerts.map((group) => {
            const isCollapsed = collapsedGroups.has(group.classe);
            const PREVIEW_LIMIT = 5;
            const currentLimit = groupLimits[group.classe] ?? PREVIEW_LIMIT;
            const shownItems = group.items.slice(0, currentLimit);
            const hiddenCount = Math.max(0, group.items.length - shownItems.length);
            const nextStep = Math.min(hiddenCount, 25);

            return (
              <section
                key={group.classe}
                className="overflow-hidden rounded-[22px] border border-[var(--line)] bg-[var(--surface)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] bg-[var(--surface-muted)]/70 px-4 py-3">
                  <button
                    type="button"
                    onClick={() => toggleGroupCollapse(group.classe)}
                    aria-expanded={!isCollapsed}
                    className="inline-flex min-w-0 items-center gap-2 text-left text-sm font-semibold text-[var(--ink)]"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="h-4 w-4 shrink-0 text-[var(--ink-3)]" />
                    ) : (
                      <ChevronDown className="h-4 w-4 shrink-0 text-[var(--ink-3)]" />
                    )}
                    <Bell className="h-4 w-4 shrink-0 text-[var(--ink-2)]" />
                    <span className="truncate">{group.label}</span>
                    <span className="num rounded-full bg-[var(--surface)] px-2 py-0.5 text-xs font-bold text-[var(--ink)]">
                      {group.items.length}
                    </span>
                    {group.crit > 0 ? (
                      <span className="num rounded-full bg-[var(--red-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--red-ink)] uppercase">
                        {group.crit} crítico(s)
                      </span>
                    ) : null}
                    {group.att > 0 ? (
                      <span className="num rounded-full bg-[var(--amber-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--amber-ink)] uppercase">
                        {group.att} atenção
                      </span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    disabled={group.items.length === 0}
                    aria-label={`Marcar grupo ${group.label} como ciente (${group.items.length})`}
                    onClick={() => handleAcknowledgeGroup(group.label, group.items)}
                    className="pressable inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3.5 py-1 text-[11px] font-semibold text-[var(--ink-2)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--ink)] disabled:opacity-40"
                  >
                    <Check className="h-3.5 w-3.5" /> Marcar grupo como ciente
                  </button>
                </div>

                {!isCollapsed ? (
                  <div className="p-3.5">
                    <div className="grid gap-3 md:grid-cols-2">
                      {shownItems.map((al) => (
                        <div
                          key={al.key}
                          className={`rounded-[18px] border bg-[var(--surface)] p-3.5 ${
                            al.sev === 'critico' ? 'border-[var(--red)]/40' : 'border-[var(--line)]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="mono truncate font-semibold text-[var(--ink-3)]">{al.ref || group.label}</span>
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                al.sev === 'critico'
                                  ? 'bg-[var(--red-soft)] text-[var(--red-ink)]'
                                  : al.sev === 'atencao'
                                    ? 'bg-[var(--amber-soft)] text-[var(--amber-ink)]'
                                    : 'bg-[var(--blue-soft)] text-[var(--blue-ink)]'
                              }`}
                            >
                              {al.sev}
                            </span>
                          </div>
                          <div className="mt-1.5 break-words text-sm font-semibold text-[var(--ink)]">{al.titulo}</div>
                          <div className="mt-0.5 break-words text-xs text-[var(--ink-2)]">{al.detalhe}</div>

                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            {(al.actionType === 'order' || al.actionType === 'fiscal') && al.targetId ? (
                              <button
                                type="button"
                                onClick={() => {
                                  if (al.targetId) onOpenOrder(al.targetId);
                                }}
                                className="pressable rounded-full bg-[var(--ink)] px-3 py-1 text-[11px] font-semibold text-white"
                              >
                                Abrir pedido
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => {
                                acknowledgeAlert(al.key, 'Ciente pelo painel');
                                notify('Alerta marcado como ciente');
                              }}
                              className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] px-3 py-1 text-[11px] font-medium"
                            >
                              <Check className="h-3 w-3" /> Ciente
                            </button>
                            <button
                              type="button"
                              onClick={() => snoozeAlertItem(al.key, 3)}
                              className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] px-3 py-1 text-[11px] font-medium text-[var(--ink-3)]"
                            >
                              <Clock className="h-3 w-3" /> Adiar 3d
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>

                    {hiddenCount > 0 || currentLimit > PREVIEW_LIMIT ? (
                      <div className="mt-3 flex flex-wrap justify-center gap-2">
                        {hiddenCount > 0 ? (
                          <button
                            type="button"
                            onClick={() =>
                              setGroupLimits((prev) => ({
                                ...prev,
                                [group.classe]: currentLimit + nextStep,
                              }))
                            }
                            className="pressable rounded-full border border-[var(--line)] bg-[var(--surface-muted)] px-4 py-1.5 text-xs font-semibold text-[var(--ink-2)] hover:text-[var(--ink)]"
                          >
                            Mostrar mais {nextStep} de {hiddenCount} restante(s)
                          </button>
                        ) : null}
                        {currentLimit > PREVIEW_LIMIT ? (
                          <button
                            type="button"
                            onClick={() =>
                              setGroupLimits((prev) => ({
                                ...prev,
                                [group.classe]: PREVIEW_LIMIT,
                              }))
                            }
                            className="pressable rounded-full border border-[var(--line)] bg-[var(--surface)] px-4 py-1.5 text-xs font-medium text-[var(--ink-3)] hover:text-[var(--ink)]"
                          >
                            Recolher para os {PREVIEW_LIMIT} principais
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};
