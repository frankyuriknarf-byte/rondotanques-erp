import React, { useMemo, useState } from 'react';
import { Bell, Check, Clock, Eye, Printer, Search, ShieldCheck } from 'lucide-react';
import { ALERT_CLASSES } from '../domain/constants.js';
import { formatDateTimeSecBr, normText, todayIso } from '../domain/dates.js';
import { buildAuditEntryReportHtml } from '../domain/documents.js';
import type { AuditEntry } from '../domain/types.js';
import { verifyAuditChain } from '../domain/workflow.js';
import { useErp } from '../store/erpStore.js';
import { PrintPreviewModal, type PrintDocumentPayload } from '../components/print/PrintPreviewModal.js';
import { Modal } from '../components/ui/Overlays.js';

export const AuditView: React.FC = () => {
  const { db, user, notify } = useErp();
  const [query, setQuery] = useState('');
  const [selectedEntry, setSelectedEntry] = useState<AuditEntry | null>(null);
  const [printDoc, setPrintDoc] = useState<PrintDocumentPayload | null>(null);

  const chainCheck = useMemo(() => verifyAuditChain(db), [db]);

  const entries = useMemo(() => {
    const q = normText(query);
    return db.audit
      .slice()
      .reverse()
      .filter((e) => {
        if (!q) return true;
        return normText(`${e.n} ${e.id} ${e.user} ${e.acao} ${e.entidade} ${e.ref} ${e.detalhe} ${e.hash}`).includes(q);
      })
      .slice(0, 150);
  }, [db.audit, query]);

  const openPrintForEntry = (entry: AuditEntry) => {
    setPrintDoc({
      title: `Auditoria #${entry.n} · ${entry.acao}`,
      subtitle: `${entry.entidade} · Ref. ${entry.ref}`,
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
          <button
            type="button"
            onClick={() => {
              const res = verifyAuditChain(db);
              if (res.ok) notify(`Cadeia íntegra · ${res.count} eventos verificados`);
              else notify(`Cadeia quebrada no evento ${(res.brokenAt ?? 0) + 1}`, 'error');
            }}
            className="pressable inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--ink)] px-4 text-xs font-semibold text-white"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-[var(--lime)]" /> Verificar integridade
          </button>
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
                  <td className="mono px-4 py-2.5 text-[var(--ink-3)]">{e.n}</td>
                  <td className="num px-4 py-2.5 whitespace-nowrap text-[var(--ink-2)]">{formatDateTimeSecBr(e.ts)}</td>
                  <td className="px-4 py-2.5 font-medium text-[var(--ink)]">{e.user}</td>
                  <td className="px-4 py-2.5">
                    <span className="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-semibold text-[var(--ink)]">
                      {e.acao}
                    </span>
                  </td>
                  <td className="mono px-4 py-2.5 font-semibold text-[var(--ink)]">{e.ref}</td>
                  <td className="px-4 py-2.5 text-[var(--ink-2)]">{e.detalhe}</td>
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
                        <Printer className="h-3.5 w-3.5 text-[var(--lime)]" /> Imprimir
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <Modal
        open={Boolean(selectedEntry)}
        onClose={() => setSelectedEntry(null)}
        size="md"
        title={selectedEntry ? `Registro de Auditoria #${selectedEntry.n} · ${selectedEntry.acao}` : 'Detalhes do Log'}
        subtitle={selectedEntry ? `${selectedEntry.entidade} · Ref. ${selectedEntry.ref} · ${formatDateTimeSecBr(selectedEntry.ts)}` : ''}
        footer={
          selectedEntry ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ink-2)]">
                <ShieldCheck className={`h-3.5 w-3.5 shrink-0 ${chainCheck.ok ? 'text-[var(--green)]' : 'text-[var(--red)]'}`} />
                {chainCheck.ok ? 'Assinatura de cadeia verificada' : 'Alerta de integridade'}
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
                  <Printer className="h-3.5 w-3.5 text-[var(--lime)]" /> Imprimir relatório deste registro
                </button>
              </div>
            </div>
          ) : null
        }
      >
        {selectedEntry ? (
          <div className="space-y-3 text-xs">
            <div className="grid gap-2.5 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)] p-3.5 sm:grid-cols-2">
              <div>
                <div className="text-xs font-semibold text-[var(--ink-3)] uppercase">Sequência / ID interno</div>
                <div className="mono mt-0.5 font-semibold text-[var(--ink)]">
                  #{selectedEntry.n} · {selectedEntry.id}
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold text-[var(--ink-3)] uppercase">Data / Hora e UNIX</div>
                <div className="num mt-0.5 text-[var(--ink)]">
                  {formatDateTimeSecBr(selectedEntry.ts)} ({selectedEntry.ts})
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold text-[var(--ink-3)] uppercase">Usuário executor</div>
                <div className="mt-0.5 font-semibold text-[var(--ink)]">{selectedEntry.user}</div>
              </div>
              <div>
                <div className="text-xs font-semibold text-[var(--ink-3)] uppercase">Ação / Entidade / Referência</div>
                <div className="mt-0.5 font-semibold text-[var(--ink)]">
                  {selectedEntry.acao} · {selectedEntry.entidade} · <span className="mono">{selectedEntry.ref}</span>
                </div>
              </div>
              <div className="sm:col-span-2">
                <div className="text-xs font-semibold text-[var(--ink-3)] uppercase">Descrição completa</div>
                <div className="mt-0.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-2.5 text-[var(--ink)]">
                  {selectedEntry.detalhe}
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold text-[var(--ink-3)] uppercase">Hash atual</div>
                <div className="mono mt-0.5 break-all rounded-lg bg-[var(--surface)] px-2 py-1 text-xs text-[var(--ink)]">
                  {selectedEntry.hash}
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold text-[var(--ink-3)] uppercase">Hash anterior (prev)</div>
                <div className="mono mt-0.5 break-all rounded-lg bg-[var(--surface)] px-2 py-1 text-xs text-[var(--ink-2)]">
                  {selectedEntry.prev}
                </div>
              </div>
            </div>

            {selectedEntry.extra && Object.keys(selectedEntry.extra).length > 0 ? (
              <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-3.5">
                <div className="mb-1.5 text-xs font-semibold text-[var(--ink-3)] uppercase">
                  Metadados adicionais
                </div>
                <pre className="mono overflow-x-auto rounded-xl bg-[var(--surface-muted)] p-2.5 text-xs text-[var(--ink)]">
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

  const critCount = alerts.filter((a) => a.sev === 'critico').length;
  const attCount = alerts.filter((a) => a.sev === 'atencao').length;
  const infoCount = alerts.filter((a) => a.sev === 'info').length;
  const visibleAlerts = sevFilter === 'todos' ? alerts : alerts.filter((a) => a.sev === sevFilter);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[11px] font-semibold tracking-[0.12em] text-[var(--ink-3)] uppercase">
            Central de alertas
          </div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[var(--ink)]">
            Prazos, vencimentos e conformidade ({alerts.length})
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

      <div className="grid gap-3 md:grid-cols-2">
        {visibleAlerts.length === 0 ? (
          <div className="col-span-full rounded-[22px] border border-dashed border-[var(--line-strong)] bg-[var(--surface)] py-14 text-center text-xs text-[var(--ink-3)]">
            Nenhum alerta ativo no momento.
          </div>
        ) : (
          visibleAlerts.map((al) => (
            <div
              key={al.key}
              className={`rounded-[20px] border bg-[var(--surface)] p-4 ${
                al.sev === 'critico' ? 'border-[var(--red)]/40' : 'border-[var(--line)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ink-2)]">
                  <Bell className="h-3.5 w-3.5" />
                  {ALERT_CLASSES[al.classe].nome}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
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
              <div className="mt-1.5 text-sm font-semibold text-[var(--ink)]">{al.titulo}</div>
              <div className="mt-0.5 text-xs text-[var(--ink-2)]">{al.detalhe}</div>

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
          ))
        )}
      </div>
    </div>
  );
};
