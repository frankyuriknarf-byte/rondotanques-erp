import React, { useMemo, useState } from 'react';
import { AlertTriangle, Building2, Calculator, Check, Download, FileText, Package, Pencil, Plus, Printer, Trash2, Wrench } from 'lucide-react';
import { effectiveMaterialMinStock, materialSaldo } from '../domain/calc.js';
import { formatDateBr, formatDateTimeBr, formatDoc, formatPhone, todayIso } from '../domain/dates.js';
import { findDuplicateNf } from '../domain/duplicateCheck.js';
import { buildReportHtml } from '../domain/documents.js';
import { formatBrl, formatNum } from '../domain/money.js';
import { computeStockValueCents, lotCoilPriceCents } from '../domain/stockService.js';
import type { InvoiceAttachmentMeta, Material, PurchaseOrder, Supplier } from '../domain/types.js';
import {
  appendAudit,
  getPurchaseEvidenceStatus,
  receivePurchaseOrder,
  validateMandatoryFiscalOrSignedEvidence,
} from '../domain/workflow.js';
import { useErp } from '../store/erpStore.js';
import { useSecurityConfirm } from '../components/auth/SecurityConfirmModal.js';
import { DocumentLookupInput } from '../components/clients/DocumentLookupBar.js';
import { useContextMenu } from '../components/common/ContextMenu.js';
import { useEntityInactivation } from '../components/common/InactivateEntityModal.js';
import { InvoiceAttachmentAndOcrTab } from '../components/fiscal/InvoiceAttachmentAndOcrTab.js';
import { PurchaseEvidenceExtras, PurchaseInvoiceModal } from '../components/fiscal/PurchaseInvoiceModal.js';
import { AdhesiveCostCalculator } from '../components/inventory/AdhesiveCostCalculator.js';
import {
  CoilLotModal,
  MaterialColorModal,
  StockMovementsTab,
} from '../components/inventory/StockColorModals.js';
import { PrintPreviewModal, type PrintDocumentPayload } from '../components/print/PrintPreviewModal.js';
import { Modal } from '../components/ui/Overlays.js';

export const InventoryView: React.FC = () => {
  const { db, user, mutate, toggleAssetUsage, saveSupplier, notify } = useErp();
  const ctxMenu = useContextMenu();
  const { requestInactivateOrDelete, openInactivatedInfo, inactivationModal } = useEntityInactivation();
  const { confirmWithPassword, securityModal } = useSecurityConfirm();
  const [tab, setTab] = useState<'insumos' | 'calculadora' | 'lotes' | 'movimentacoes' | 'compras' | 'fornecedores' | 'patrimonio'>('insumos');
  const [lotModal, setLotModal] = useState(false);
  const [lotMatId, setLotMatId] = useState<string | undefined>(undefined);
  const [matModalOpen, setMatModalOpen] = useState(false);
  const [editingMaterial, setEditingMaterial] = useState<Material | null>(null);
  const [printDoc, setPrintDoc] = useState<PrintDocumentPayload | null>(null);
  const [receiveTarget, setReceiveTarget] = useState<PurchaseOrder | null>(null);
  const [receiveNf, setReceiveNf] = useState('');
  const [receiveAnexoNf, setReceiveAnexoNf] = useState<InvoiceAttachmentMeta | null>(null);
  const [receiveOsAnexo, setReceiveOsAnexo] = useState<InvoiceAttachmentMeta | null>(null);
  const [receiveSemNota, setReceiveSemNota] = useState(false);
  const [receiveJustificativa, setReceiveJustificativa] = useState('');
  const [receiveAutorizadorDoc, setReceiveAutorizadorDoc] = useState('');
  const [invoiceTarget, setInvoiceTarget] = useState<PurchaseOrder | null>(null);

  const resetReceiveModal = () => {
    setReceiveTarget(null);
    setReceiveNf('');
    setReceiveAnexoNf(null);
    setReceiveOsAnexo(null);
    setReceiveSemNota(false);
    setReceiveJustificativa('');
    setReceiveAutorizadorDoc('');
  };

  const [supplierModal, setSupplierModal] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [fornNome, setFornNome] = useState('');
  const [fornDoc, setFornDoc] = useState('');
  const [fornFone, setFornFone] = useState('');
  const [fornEmail, setFornEmail] = useState('');
  const [fornCidade, setFornCidade] = useState('Vilhena/RO');
  const [fornCat, setFornCat] = useState('Insumos');

  const openSupplierModal = (s: Supplier | null) => {
    setEditingSupplier(s);
    setFornNome(s?.nome ?? '');
    setFornDoc(s?.doc ?? '');
    setFornFone(s?.fone ?? '');
    setFornEmail(s?.email ?? '');
    setFornCidade(s?.cidade ?? 'Vilhena/RO');
    setFornCat(s?.categoria ?? 'Insumos');
    setSupplierModal(true);
  };

  const stockValueCents = useMemo(() => computeStockValueCents(db), [db]);
  const lowCount = db.materiais.filter((m) => {
    if (m.inativo) return false;
    const min = effectiveMaterialMinStock(m);
    return min > 0 && materialSaldo(db, m.id) < min;
  }).length;
  const openDeficits = db.deficits.filter((d) => d.status === 'aberto' && d.qtdAberta > 0);
  const openPurchases = db.compras.filter((c) => c.status === 'aberto').length;
  const assetsInUse = db.ativos.filter((a) => a.estado === 'em uso').length;

  // Materiais ativos sempre ordenados do mais recente para o mais antigo (novo material aparece em 1º);
  // inativos permanecem visíveis com opacidade reduzida logo abaixo.
  const sortedMaterials = useMemo(
    () =>
      [...db.materiais].sort((a, b) => {
        if (a.inativo !== b.inativo) return a.inativo ? 1 : -1;
        return (b.criadoEm ?? 0) - (a.criadoEm ?? 0);
      }),
    [db.materiais],
  );

  const buildTabExportData = (): { title: string; subtitle: string; cols: string[]; rows: string[][] } => {
    if (tab === 'lotes') {
      return {
        title: 'Inventário de Lotes e Bobinas',
        subtitle: `${db.lotes.length} lote(s) cadastrado(s)`,
        cols: ['Lote', 'Cor / Material', 'NF / Fabricante', 'Saldo atual', 'Valor bobina', 'Valor/un', 'Validade'],
        rows: db.lotes.map((b) => {
          const mat = db.materiais.find((m) => m.id === b.materialId);
          return [
            b.lote,
            mat?.cor || mat?.nome || '—',
            [b.nf ? `NF ${b.nf}` : '', b.loteFab].filter(Boolean).join(' · ') || '—',
            `${formatNum(b.qtd)} / ${formatNum(b.qtdIni)} ${mat?.unidade ?? 'm'}`,
            formatBrl(lotCoilPriceCents(b, mat)),
            formatBrl(b.custoCents),
            formatDateBr(b.validade),
          ];
        }),
      };
    }
    if (tab === 'compras') {
      return {
        title: 'Ordens de Compra',
        subtitle: `${db.compras.length} ordem(ns) de compra`,
        cols: ['Código', 'Fornecedor', 'Previsão', 'Status', 'Total'],
        rows: db.compras.map((c) => {
          const forn = db.fornecedores.find((f) => f.id === c.fornecedorId)?.nome ?? '—';
          const prev = c.itens.reduce((a, i) => a + Math.round(i.qtd * i.custoUnitCents), 0);
          return [
            c.codigo,
            forn,
            formatDateBr(c.previsao),
            c.status === 'recebido' ? 'Recebido' : c.status === 'cancelado' ? 'Cancelado' : 'Em aberto',
            formatBrl(c.totalRecebidoCents ?? prev),
          ];
        }),
      };
    }
    if (tab === 'fornecedores') {
      return {
        title: 'Fornecedores & Volume de Compras',
        subtitle: `${db.fornecedores.length} fornecedor(es)`,
        cols: ['Código', 'Fornecedor', 'Documento', 'Cidade/UF', 'Compras'],
        rows: db.fornecedores.map((f) => {
          const compras = db.compras.filter((c) => c.fornecedorId === f.id);
          const vol = compras.reduce(
            (acc, c) => acc + (c.totalRecebidoCents ?? c.itens.reduce((s, i) => s + Math.round(i.qtd * i.custoUnitCents), 0)),
            0,
          );
          return [f.codigo, f.nome, formatDoc(f.doc), f.cidade || 'Vilhena/RO', formatBrl(vol)];
        }),
      };
    }
    if (tab === 'movimentacoes') {
      return {
        title: 'Movimentações de Estoque & Déficits',
        subtitle: `${db.movEstoque.length} movimento(s) · ${openDeficits.length} déficit(s) em aberto`,
        cols: ['Data/Hora', 'Tipo', 'Material', 'Lote', 'Qtd', 'Referência', 'Operador'],
        rows: [...db.movEstoque].slice(-100).reverse().map((mv) => {
          const mat = db.materiais.find((m) => m.id === mv.materialId);
          return [
            formatDateTimeBr(mv.ts),
            mv.tipo,
            mat?.cor || mat?.nome || mv.materialId,
            mv.lote,
            `${mv.qtd > 0 ? '+' : ''}${formatNum(mv.qtd)} ${mat?.unidade ?? 'm'}`,
            mv.ref,
            mv.user,
          ];
        }),
      };
    }
    if (tab === 'patrimonio') {
      return {
        title: 'Inventário de Patrimônio & Ferramentas',
        subtitle: `${db.ativos.length} ativo(s) cadastrado(s) · ${assetsInUse} em uso`,
        cols: ['Código', 'Ativo', 'Tipo', 'Local', 'Estado', 'Responsável', 'Valor'],
        rows: db.ativos.map((a) => [
          a.codigo,
          a.nome,
          a.tipo,
          a.local || '—',
          a.estado,
          a.responsavel || '—',
          formatBrl(a.valorCents),
        ]),
      };
    }
    return {
      title: 'Posição Atual do Almoxarifado (Insumos & Metas 5 m)',
      subtitle: `${db.materiais.length} material(is) · Valor em estoque ${formatBrl(stockValueCents)}`,
      cols: ['Código', 'Cor / Insumo', 'Classe', 'Saldo', 'Meta mín.', 'Valor/un'],
      rows: db.materiais.map((m) => [
        m.codigo,
        m.cor ? `${m.cor} (${m.nome})` : m.nome,
        m.classe,
        `${formatNum(materialSaldo(db, m.id))} ${m.unidade}`,
        `${formatNum(effectiveMaterialMinStock(m))} ${m.unidade}`,
        formatBrl(m.custoCents),
      ]),
    };
  };

  const handleExportCsv = () => {
    const data = buildTabExportData();
    const escCsv = (val: string) => {
      const safe = /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const csvText = `\uFEFF${[data.cols.map(escCsv).join(';'), ...data.rows.map((r) => r.map(escCsv).join(';'))].join('\n')}`;
    const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `almoxarifado_${tab}_${todayIso()}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-xs font-semibold tracking-[0.12em] text-[var(--ink-3)] uppercase">
            Almoxarifado
          </div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[var(--ink)]">
            Insumos, lotes, compras e patrimônio
          </h1>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              const data = buildTabExportData();
              setPrintDoc({
                title: data.title,
                subtitle: data.subtitle,
                filename: `almoxarifado-${tab}-${todayIso()}`,
                html: buildReportHtml(data.title, data.subtitle, data.cols, data.rows, undefined, user.nome, db),
              });
            }}
            className="pressable liquid-glass inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold text-[var(--ink)]"
          >
            <Printer className="h-3.5 w-3.5" /> Imprimir A4
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="pressable liquid-glass inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold text-[var(--ink)]"
          >
            <Download className="h-3.5 w-3.5" /> Exportar CSV
          </button>
          <button
            type="button"
            onClick={() => openSupplierModal(null)}
            className="pressable liquid-glass inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold text-[var(--ink)]"
          >
            <Building2 className="h-3.5 w-3.5" /> Novo fornecedor
          </button>
          <button
            type="button"
            onClick={() => {
              setLotMatId(undefined);
              setLotModal(true);
            }}
            className="pressable inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--ink)] px-4 text-xs font-semibold text-white"
          >
            <Plus className="h-3.5 w-3.5 text-[var(--accent-ink)]" /> Entrada de material
          </button>
        </div>
      </div>

      {openDeficits.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--amber)]/50 bg-[var(--amber-soft)] px-4 py-3 text-xs text-[var(--amber-ink)]">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              <b>{openDeficits.length} déficit(s) em aberto:</b> ao registrar entrada de bobina ou compra fracionada (inclusive de pequeno fornecedor), o sistema quita automaticamente os déficits mais antigos em ordem cronológica.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setTab('movimentacoes')}
            className="pressable rounded-full border border-[var(--amber)]/40 bg-white px-3 py-1 text-xs font-semibold text-[var(--ink)]"
          >
            Ver déficits
          </button>
        </div>
      ) : null}

      {/* KPIs */}
      <div className="grid gap-3 @[560px]/main:grid-cols-2 @[960px]/main:grid-cols-4">
        {[
          ['Valor em estoque', formatBrl(stockValueCents), `${db.lotes.filter((b) => b.qtd > 0).length} lotes ativos`],
          ['Itens abaixo do mínimo', String(lowCount), lowCount > 0 ? 'Reposição necessária' : 'Estoque saudável'],
          ['Ordens de compra abertas', String(openPurchases), 'Aguardando recebimento'],
          ['Ferramentas em uso', String(assetsInUse), `${db.ativos.length} bens no patrimônio`],
        ].map(([label, val, sub]) => (
          <div key={label} className="rounded-[20px] border border-[var(--line)] bg-[var(--surface)] p-4">
            <div className="text-[11px] font-medium text-[var(--ink-3)]">{label}</div>
            <div className="num mt-1.5 text-[24px] font-light tracking-[-0.02em] text-[var(--ink)]">{val}</div>
            <div className="mt-1 text-[11px] text-[var(--ink-3)]">{sub}</div>
          </div>
        ))}
      </div>

      {/* Sub-abas */}
      <div className="inline-flex flex-wrap rounded-full border border-[var(--line)] bg-[var(--surface)] p-1">
        {(
          [
            ['insumos', 'Insumos'],
            ['calculadora', 'Calculadora & Margem'],
            ['lotes', 'Lotes / Bobinas'],
            ['movimentacoes', `Movimentações (${db.movEstoque.length})`],
            ['compras', 'Compras'],
            ['fornecedores', 'Fornecedores'],
            ['patrimonio', 'Patrimônio'],
          ] as const
        ).map(([k, l]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`pressable inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium ${
              tab === k ? 'bg-[var(--ink)] text-white' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
            }`}
          >
            {k === 'calculadora' ? <Calculator className="h-3.5 w-3.5" /> : null}
            {l}
          </button>
        ))}
      </div>

      {tab === 'calculadora' ? <AdhesiveCostCalculator /> : null}

      {tab === 'insumos' ? (
        <div data-scroll-x="true" className="ios-scroll max-h-[65dvh] overflow-x-auto overflow-y-auto rounded-[22px] border border-[var(--line)] bg-[var(--surface)]">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--line)] bg-[var(--surface-muted)] text-[10px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
                <th className="px-4 py-3">Código</th>
                <th className="px-4 py-3">Insumo / Cor</th>
                <th className="px-4 py-3">Classe</th>
                <th className="px-4 py-3 text-right">Saldo</th>
                <th className="px-4 py-3 text-right">Mínimo</th>
                <th className="px-4 py-3 text-right">Valor bobina</th>
                <th className="px-4 py-3 text-right">Custo unit.</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {sortedMaterials.map((m) => {
                const saldo = materialSaldo(db, m.id);
                const minReq = effectiveMaterialMinStock(m);
                const low = !m.inativo && minReq > 0 && saldo < minReq;
                const matDeficit = openDeficits
                  .filter((d) => d.materialId === m.id)
                  .reduce((s, d) => s + d.qtdAberta, 0);
                const coilValue =
                  m.valorBobinaCents && m.valorBobinaCents > 0
                    ? m.valorBobinaCents
                    : m.tamanhoBobina && m.tamanhoBobina > 0
                      ? Math.round(m.tamanhoBobina * m.custoCents)
                      : 0;
                return (
                  <tr
                    key={m.id}
                    data-testid={`material-row-${m.id}`}
                    data-inativo={m.inativo ? 'true' : 'false'}
                    onClick={() => {
                      if (m.inativo) {
                        openInactivatedInfo({
                          entityLabel: 'Material / Cor',
                          nome: m.nome,
                          codigo: m.codigo,
                          inativadoEm: m.inativadoEm ?? null,
                          ...(m.inativadoPor ? { inativadoPor: m.inativadoPor } : {}),
                          ...(m.motivoInativacao ? { motivoInativacao: m.motivoInativacao } : {}),
                        });
                      }
                    }}
                    onContextMenu={(e) =>
                      ctxMenu.open(
                        e,
                        [
                          ...(!m.inativo
                            ? [
                                {
                                  id: 'entry',
                                  label: 'Registrar entrada de material',
                                  onSelect: () => {
                                    setLotMatId(m.id);
                                    setLotModal(true);
                                  },
                                },
                                {
                                  id: 'edit',
                                  label: 'Alterar / Editar material',
                                  onSelect: () => {
                                    setEditingMaterial(m);
                                    setMatModalOpen(true);
                                  },
                                },
                                {
                                  id: 'calc',
                                  label: 'Abrir Calculadora & Margem',
                                  onSelect: () => setTab('calculadora'),
                                },
                                {
                                  id: 'del',
                                  label: 'Excluir / Inativar material',
                                  danger: true,
                                  onSelect: () =>
                                    requestInactivateOrDelete({
                                      entityType: 'material',
                                      id: m.id,
                                      label: m.nome,
                                      codigo: m.codigo,
                                    }),
                                },
                              ]
                            : [
                                {
                                  id: 'info',
                                  label: 'Ver motivo da inativação',
                                  onSelect: () =>
                                    openInactivatedInfo({
                                      entityLabel: 'Material / Cor',
                                      nome: m.nome,
                                      codigo: m.codigo,
                                      inativadoEm: m.inativadoEm ?? null,
                                      ...(m.inativadoPor ? { inativadoPor: m.inativadoPor } : {}),
                                      ...(m.motivoInativacao ? { motivoInativacao: m.motivoInativacao } : {}),
                                    }),
                                },
                              ]),
                          { id: 'refresh', label: 'Atualizar estoque', onSelect: () => notify('Estoque atualizado', 'info') },
                        ],
                        `${m.codigo} · ${m.nome}`,
                      )
                    }
                    className={
                      m.inativo
                        ? 'cursor-pointer bg-[var(--surface-muted)]/70 opacity-55 saturate-50 transition-opacity hover:opacity-80'
                        : 'hover:bg-[var(--surface-muted)]'
                    }
                  >
                    <td className="mono px-4 py-3 font-semibold text-[var(--ink-2)]">{m.codigo}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2 font-medium text-[var(--ink)]">
                        <span
                          className="h-3 w-3 shrink-0 rounded-full border border-black/15"
                          style={{ backgroundColor: m.corHex ?? '#71717A' }}
                        />
                        <span className={m.inativo ? 'line-through' : ''}>{m.nome}</span>
                        {m.inativo ? (
                          <span className="rounded-full bg-[var(--ink)]/12 px-2 py-0.5 text-[10px] font-bold tracking-wide text-[var(--ink-2)] uppercase">
                            Inativado · clique p/ ver motivo
                          </span>
                        ) : null}
                      </div>
                      {m.cor ? <div className="pl-5 text-xs text-[var(--ink-3)]">Cor: {m.cor}</div> : null}
                      {matDeficit > 0 ? (
                        <div className="pl-5 text-xs font-semibold text-[var(--red-ink)]">
                          Déficit aberto: {formatNum(matDeficit, 2)} {m.unidade} aguardando compra
                        </div>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 text-[var(--ink-3)]">{m.classe}</td>
                    <td className={`num px-4 py-3 text-right font-bold ${low ? 'text-[var(--red)]' : 'text-[var(--ink)]'}`}>
                      {formatNum(saldo)} {m.unidade}
                    </td>
                    <td className="num px-4 py-3 text-right text-[var(--ink-3)]">
                      {formatNum(minReq)} {m.unidade}
                    </td>
                    <td className="num px-4 py-3 text-right text-[var(--ink-2)]">
                      {coilValue > 0 ? formatBrl(coilValue) : '—'}
                    </td>
                    <td className="num px-4 py-3 text-right">{formatBrl(m.custoCents)}</td>
                    <td className="px-4 py-3 text-right">
                      {m.inativo ? (
                        <span className="text-[11px] font-medium text-[var(--ink-3)]">Histórico preservado</span>
                      ) : (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setLotMatId(m.id);
                              setLotModal(true);
                            }}
                            className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] px-2.5 py-1 text-[11px] font-medium text-[var(--ink)] hover:border-[var(--ink)]"
                          >
                            <Plus className="h-3 w-3" /> Entrada
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingMaterial(m);
                              setMatModalOpen(true);
                            }}
                            className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] px-2.5 py-1 text-[11px] font-medium text-[var(--ink-2)] hover:border-[var(--ink)] hover:text-[var(--ink)]"
                          >
                            <Pencil className="h-3 w-3" /> Editar
                          </button>
                          <button
                            type="button"
                            aria-label={`Excluir ou inativar ${m.nome}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              requestInactivateOrDelete({
                                entityType: 'material',
                                id: m.id,
                                label: m.nome,
                                codigo: m.codigo,
                              });
                            }}
                            className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--red)]/30 px-2 py-1 text-[11px] font-medium text-[var(--red-ink)] hover:bg-[var(--red-soft)]"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {tab === 'lotes' ? (
        <div data-scroll-x="true" className="ios-scroll max-h-[65dvh] overflow-x-auto overflow-y-auto rounded-[22px] border border-[var(--line)] bg-[var(--surface)]">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--line)] bg-[var(--surface-muted)] text-[10px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
                <th className="px-4 py-3">Lote</th>
                <th className="px-4 py-3">Material / Cor</th>
                <th className="px-4 py-3">Lote fab.</th>
                <th className="px-4 py-3 text-right">Saldo / Inicial</th>
                <th className="px-4 py-3 text-right">Valor bobina</th>
                <th className="px-4 py-3 text-right">Custo unit.</th>
                <th className="px-4 py-3">Validade</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {db.lotes.map((b) => {
                const mat = db.materiais.find((m) => m.id === b.materialId);
                return (
                  <tr key={b.id} className="hover:bg-[var(--surface-muted)]">
                    <td className="mono px-4 py-3 font-semibold">{b.lote}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/15"
                          style={{ backgroundColor: mat?.corHex ?? '#71717A' }}
                        />
                        <span>{mat?.cor || mat?.nome || '—'}</span>
                      </div>
                    </td>
                    <td className="mono px-4 py-3 text-[var(--ink-3)]">
                      <div>{b.loteFab || '—'}</div>
                      {b.nf ? (
                        <div className="text-[10px] text-[var(--ink-2)]">
                          NF {b.nf}
                          {b.chaveNfe ? ` · ${b.chaveNfe.slice(0, 2) === '11' ? 'RO ' : ''}…${b.chaveNfe.slice(-8)}` : ''}
                        </div>
                      ) : null}
                    </td>
                    <td className="num px-4 py-3 text-right font-semibold">
                      {formatNum(b.qtd)} / {formatNum(b.qtdIni)} {mat?.unidade}
                    </td>
                    <td className="num px-4 py-3 text-right font-semibold text-[var(--ink)]">
                      {formatBrl(lotCoilPriceCents(b, mat))}
                    </td>
                    <td className="num px-4 py-3 text-right text-[var(--ink-2)]">
                      {formatBrl(b.custoCents)}
                    </td>
                    <td className="px-4 py-3 text-[var(--ink-2)]">{formatDateBr(b.validade)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {tab === 'movimentacoes' ? (
        <div className="rounded-[22px] border border-[var(--line)] bg-[var(--surface)] p-4">
          <StockMovementsTab />
        </div>
      ) : null}

      {tab === 'compras' ? (
        <div className="space-y-3">
          {db.compras.map((c) => {
            const forn = db.fornecedores.find((f) => f.id === c.fornecedorId);
            const prevTotal = c.itens.reduce((a, i) => a + Math.round(i.qtd * i.custoUnitCents), 0);
            const evidence = getPurchaseEvidenceStatus(c);
            return (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-4 rounded-[20px] border border-[var(--line)] bg-[var(--surface)] p-4 text-xs">
                <div className="flex items-start gap-3">
                  <span className="grid h-9 w-9 place-items-center rounded-xl bg-[var(--surface-subtle)] text-[var(--ink)]">
                    <Package className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="mono font-bold">{c.codigo}</span>
                      <span className="font-semibold text-[var(--ink)]">{forn?.nome ?? '—'}</span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                          c.status === 'recebido'
                            ? 'bg-[var(--green-soft)] text-[var(--green)]'
                            : 'bg-[var(--amber-soft)] text-[var(--amber)]'
                        }`}
                      >
                        {c.status === 'recebido' ? 'Recebido' : c.status === 'cancelado' ? 'Cancelado' : 'Em aberto'}
                      </span>
                      {c.status === 'recebido' ? (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            evidence.kind === 'excecao_autorizada' || evidence.kind === 'pendente'
                              ? 'bg-[var(--amber-soft)] text-[var(--amber-ink)]'
                              : 'bg-[var(--green-soft)] text-[var(--green-ink)]'
                          }`}
                        >
                          {evidence.kind === 'excecao_autorizada' ? (
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                          ) : null}
                          <span>{evidence.label}</span>
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1 text-[var(--ink-2)]">
                      {c.itens.map((i) => `${i.descricao} (${i.qtd} ${i.unidade})`).join(' · ')}
                    </div>
                    {c.status === 'recebido' && evidence.kind === 'excecao_autorizada' && c.semNotaJustificativa ? (
                      <div className="mt-1 break-words text-[11px] font-medium text-[var(--amber-ink)]">
                        Justificativa: {c.semNotaJustificativa}
                      </div>
                    ) : null}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="text-right">
                    <div className="num text-sm font-bold">{formatBrl(c.totalRecebidoCents ?? prevTotal)}</div>
                    <div className="text-xs text-[var(--ink-3)]">Previsão {formatDateBr(c.previsao)}</div>
                  </div>
                  {c.status === 'aberto' ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setInvoiceTarget(c)}
                        className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-text)]"
                      >
                        <FileText className="h-3.5 w-3.5" /> Criar / Anexar NF
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setReceiveTarget(c);
                          setReceiveNf(c.nf || '');
                          setReceiveAnexoNf(c.anexoNf ?? null);
                          setReceiveOsAnexo(c.osAssinadaAnexo ?? null);
                          setReceiveSemNota(Boolean(c.semNotaJustificativa && !c.nf));
                          setReceiveJustificativa(c.semNotaJustificativa ?? '');
                          setReceiveAutorizadorDoc(c.semNotaAutorizadorDoc ?? '');
                        }}
                        className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--ink)] px-3.5 py-1.5 text-xs font-semibold text-white"
                      >
                        <Check className="h-3.5 w-3.5 text-[var(--accent-ink)]" /> Receber compra
                      </button>
                    </div>
                  ) : c.status === 'recebido' ? (
                    <button
                      type="button"
                      onClick={() => setInvoiceTarget(c)}
                      className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface-muted)] px-3 py-1.5 text-xs font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
                    >
                      <FileText className="h-3.5 w-3.5" /> Ver / Espelho NF
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {tab === 'fornecedores' ? (
        <div data-scroll-x="true" className="ios-scroll max-h-[65dvh] overflow-x-auto overflow-y-auto rounded-[22px] border border-[var(--line)] bg-[var(--surface)]">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--line)] bg-[var(--surface-muted)] text-[10px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
                <th className="px-4 py-3">Fornecedor</th>
                <th className="px-4 py-3">CNPJ / CPF</th>
                <th className="px-4 py-3">Contato</th>
                <th className="px-4 py-3">Cidade/UF</th>
                <th className="px-4 py-3">Categoria</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {db.fornecedores.map((f) => (
                <tr key={f.id} className="hover:bg-[var(--surface-muted)]">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-[var(--ink)]">{f.nome}</div>
                    <div className="mono text-[10px] text-[var(--ink-3)]">{f.codigo}</div>
                  </td>
                  <td className="mono px-4 py-3 text-[var(--ink-2)]">{formatDoc(f.doc) || '—'}</td>
                  <td className="px-4 py-3 text-[var(--ink-2)]">{formatPhone(f.fone) || f.email || '—'}</td>
                  <td className="px-4 py-3 text-[var(--ink-2)]">{f.cidade || '—'}</td>
                  <td className="px-4 py-3 text-[var(--ink-3)]">{f.categoria}</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => openSupplierModal(f)}
                      className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--line)] px-2.5 py-1 text-[11px] font-medium"
                    >
                      <Pencil className="h-3 w-3" /> Editar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {tab === 'patrimonio' ? (
        <div data-scroll-x="true" className="ios-scroll max-h-[65dvh] overflow-x-auto overflow-y-auto rounded-[22px] border border-[var(--line)] bg-[var(--surface)]">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--line)] bg-[var(--surface-muted)] text-[10px] font-semibold tracking-wider text-[var(--ink-3)] uppercase">
                <th className="px-4 py-3">Código</th>
                <th className="px-4 py-3">Equipamento / Ferramenta</th>
                <th className="px-4 py-3">Situação</th>
                <th className="px-4 py-3">Com quem</th>
                <th className="px-4 py-3">Próx. manutenção</th>
                <th className="px-4 py-3 text-right">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {db.ativos.map((a) => (
                <tr key={a.id} className="hover:bg-[var(--surface-muted)]">
                  <td className="mono px-4 py-3 font-semibold">{a.codigo}</td>
                  <td className="px-4 py-3 font-medium">
                    <span className="inline-flex items-center gap-1.5">
                      <Wrench className="h-3.5 w-3.5 text-[var(--ink-3)]" />
                      {a.nome}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        a.estado === 'em uso'
                          ? 'bg-[var(--lime)] text-[var(--lime-ink)]'
                          : 'bg-[var(--surface-subtle)] text-[var(--ink-2)]'
                      }`}
                    >
                      {a.estado}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-[var(--ink-2)]">{a.responsavel || a.local}</td>
                  <td className="px-4 py-3 text-[var(--ink-2)]">{formatDateBr(a.proxManutencao)}</td>
                  <td className="px-4 py-3 text-right">
                    {a.estado === 'em uso' ? (
                      <button
                        type="button"
                        onClick={() => toggleAssetUsage(a.id, 'devolver')}
                        className="pressable rounded-full border border-[var(--line)] px-3 py-1 text-[11px] font-semibold"
                      >
                        Devolver
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => toggleAssetUsage(a.id, 'retirar', db.equipe[0]?.nome ?? 'Equipe')}
                        className="pressable rounded-full bg-[var(--ink)] px-3 py-1 text-[11px] font-semibold text-white"
                      >
                        Retirar
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <CoilLotModal
        open={lotModal}
        {...(lotMatId ? { initialMaterialId: lotMatId } : {})}
        onClose={() => setLotModal(false)}
      />

      <MaterialColorModal
        open={matModalOpen}
        editingMaterial={editingMaterial}
        onClose={() => setMatModalOpen(false)}
      />

      <Modal
        open={supplierModal}
        onClose={() => setSupplierModal(false)}
        size="sm"
        title={editingSupplier ? `Editar fornecedor · ${editingSupplier.codigo}` : 'Novo fornecedor'}
        subtitle="Informe CNPJ para preenchimento online automático"
        footer={
          <>
            <span className="flex-1" />
            <button
              type="button"
              onClick={() => setSupplierModal(false)}
              className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => {
                if (!fornNome.trim()) {
                  notify('Informe a razão social do fornecedor.', 'error');
                  return;
                }
                saveSupplier({
                  ...(editingSupplier ? { id: editingSupplier.id } : {}),
                  nome: fornNome.trim(),
                  doc: formatDoc(fornDoc),
                  fone: formatPhone(fornFone),
                  email: fornEmail.trim(),
                  cidade: fornCidade.trim(),
                  categoria: fornCat,
                });
                setSupplierModal(false);
              }}
              className="pressable rounded-full bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white"
            >
              Salvar fornecedor
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <DocumentLookupInput
            value={fornDoc}
            onChange={setFornDoc}
            onNotify={notify}
            onResolved={(data) => {
              setFornNome(data.fantasia || data.nome);
              if (data.fone) setFornFone(data.fone);
              if (data.email) setFornEmail(data.email);
              if (data.cidade) setFornCidade(data.cidade);
            }}
          />
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Razão social / Nome *</span>
            <input value={fornNome} onChange={(e) => setFornNome(e.target.value)} className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3" />
          </label>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block font-medium text-[var(--ink-2)]">Telefone</span>
              <input value={fornFone} onChange={(e) => setFornFone(e.target.value)} className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3" />
            </label>
            <label className="block">
              <span className="mb-1 block font-medium text-[var(--ink-2)]">Cidade/UF</span>
              <input value={fornCidade} onChange={(e) => setFornCidade(e.target.value)} className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3" />
            </label>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block font-medium text-[var(--ink-2)]">E-mail</span>
              <input value={fornEmail} onChange={(e) => setFornEmail(e.target.value)} className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3" />
            </label>
            <label className="block">
              <span className="mb-1 block font-medium text-[var(--ink-2)]">Categoria</span>
              <input value={fornCat} onChange={(e) => setFornCat(e.target.value)} className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3" />
            </label>
          </div>
        </div>
      </Modal>
      <Modal
        open={Boolean(receiveTarget)}
        onClose={resetReceiveModal}
        size="sm"
        title={receiveTarget ? `Receber ${receiveTarget.codigo}` : 'Receber ordem de compra'}
        subtitle="Exige NF, OS/recibo assinado ou justificativa com documento do autorizador"
        footer={
          <>
            <button
              type="button"
              onClick={resetReceiveModal}
              className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium"
            >
              Cancelar
            </button>
            {receiveTarget ? (
              <button
                type="button"
                onClick={() => {
                  const target = receiveTarget;
                  resetReceiveModal();
                  setInvoiceTarget(target);
                }}
                className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-3 py-2 text-xs font-semibold text-[var(--accent-text)]"
              >
                <FileText className="h-3.5 w-3.5" /> Criar / Anexar NF
              </button>
            ) : null}
            <span className="flex-1" />
            <button
              type="button"
              onClick={() => {
                if (!receiveTarget) return;
                const cleanNf = receiveNf.trim();
                const ev = validateMandatoryFiscalOrSignedEvidence({
                  mode: 'compra',
                  nfNumero: cleanNf,
                  hasNfAttachment: Boolean(receiveAnexoNf),
                  hasSignedOs: Boolean(receiveOsAnexo),
                  justificativa: receiveSemNota ? receiveJustificativa : '',
                  autorizadorDoc: receiveSemNota ? receiveAutorizadorDoc : '',
                });
                if (!ev.ok) {
                  notify(ev.error, 'error');
                  return;
                }
                const targetSnap = receiveTarget;
                const payload = {
                  ...(cleanNf ? { nf: cleanNf } : {}),
                  ...(receiveAnexoNf ? { anexoNf: receiveAnexoNf } : {}),
                  ...(receiveOsAnexo
                    ? { osAssinadaAnexo: receiveOsAnexo, osAssinadaAnexoId: receiveOsAnexo.id }
                    : {}),
                  ...(receiveSemNota && ev.kind === 'excecao_autorizada'
                    ? {
                        semNotaJustificativa: receiveJustificativa.trim(),
                        semNotaAutorizadorDoc: receiveAutorizadorDoc.trim(),
                      }
                    : {}),
                  exigirEvidencia: true,
                  itens: targetSnap.itens.map((it) => ({ qtd: it.qtd, conforme: true })),
                };
                const commit = (dupMatch: ReturnType<typeof findDuplicateNf>, authorizedBy?: string) => {
                  const res = mutate((draft) => {
                    const received = receivePurchaseOrder(draft, targetSnap.id, payload, user.nome);
                    if (received.ok && dupMatch && authorizedBy) {
                      appendAudit(
                        draft,
                        'DUPLICIDADE_AUTORIZADA',
                        'compra',
                        targetSnap.codigo,
                        `NF duplicada ${cleanNf} autorizada por ${authorizedBy} · ${dupMatch.detalhe}`,
                        authorizedBy,
                        Date.now(),
                        { refId: targetSnap.id, anteriorRef: dupMatch.refCodigo },
                      );
                    }
                    return received;
                  });
                  if (!res.ok) {
                    notify(res.error, 'error');
                    return;
                  }
                  notify(
                    ev.kind === 'excecao_autorizada'
                      ? 'Compra recebida com exceção sem NF (registrada na auditoria).'
                      : 'Compra recebida no almoxarifado',
                    ev.kind === 'excecao_autorizada' ? 'info' : 'ok',
                  );
                  resetReceiveModal();
                };
                if (cleanNf) {
                  const dup = findDuplicateNf(db, cleanNf, {
                    scope: 'entrada',
                    excludePurchaseId: targetSnap.id,
                    fornecedorId: targetSnap.fornecedorId,
                    ...(receiveAnexoNf?.chaveAcesso ? { chaveNfe: receiveAnexoNf.chaveAcesso } : {}),
                  });
                  if (dup) {
                    confirmWithPassword({
                      title: 'Nota fiscal duplicada detectada',
                      description: `${dup.detalhe}. Para receber esta compra usando o mesmo número de nota, confirme com credenciais administrativas ou senha mestra.`,
                      actionLabel: `Autorizar NF duplicada ${cleanNf} na compra ${targetSnap.codigo}`,
                      confirmLabel: 'Autorizar e receber',
                      requiredRoles: ['admin'],
                      allowMasterKey: true,
                      onAuthorized: (actorName) => commit(dup, actorName ?? user.nome),
                    });
                    return;
                  }
                }
                commit(null);
              }}
              className="pressable rounded-full bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white"
            >
              Confirmar recebimento
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">
              Número da Nota Fiscal / Comprovante {!receiveOsAnexo && !receiveSemNota ? '*' : '(opcional c/ OS ou exceção)'}
            </span>
            <input
              aria-label="Número da NF da compra"
              value={receiveNf}
              onChange={(e) => setReceiveNf(e.target.value)}
              placeholder="Ex: 14892"
              className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
            />
          </label>
          <InvoiceAttachmentAndOcrTab
            value={receiveAnexoNf}
            uploadedBy={user.nome}
            onChange={setReceiveAnexoNf}
            onApplyFields={(fields) => {
              if (fields.nfNumero) setReceiveNf(fields.nfNumero);
            }}
          />
          <PurchaseEvidenceExtras
            disabled={false}
            uploadedBy={user.nome}
            nfAttachmentName={receiveAnexoNf?.fileName}
            signedOs={receiveOsAnexo}
            onSignedOsChange={setReceiveOsAnexo}
            semNotaMode={receiveSemNota}
            onSemNotaModeChange={setReceiveSemNota}
            justificativa={receiveJustificativa}
            onJustificativaChange={setReceiveJustificativa}
            autorizadorDoc={receiveAutorizadorDoc}
            onAutorizadorDocChange={setReceiveAutorizadorDoc}
          />
        </div>
      </Modal>
      <PurchaseInvoiceModal
        open={Boolean(invoiceTarget)}
        purchase={invoiceTarget}
        onClose={() => setInvoiceTarget(null)}
      />
      <PrintPreviewModal doc={printDoc} onClose={() => setPrintDoc(null)} />
      {inactivationModal}
      {securityModal}
    </div>
  );
};
