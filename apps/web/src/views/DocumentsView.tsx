import React, { useMemo, useRef, useState } from 'react';
import {
  Download,
  Eye,
  FileArchive,
  FileCheck2,
  FileImage,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { appendAudit } from '../domain/audit.js';
import { formatDateTimeBr, normText } from '../domain/dates.js';
import {
  deleteAttachmentPayload,
  DOCUMENT_ACCEPT_ATTR,
  loadAttachmentPayload,
  loadVaultDocuments,
  prepareOrderAttachment,
  saveAttachmentPayload,
  saveVaultDocuments,
  triggerAttachmentDownload,
  type VaultDocCategory,
  type VaultDocumentRecord,
} from '../store/attachmentsStore.js';
import { useErp } from '../store/erpStore.js';
import { Modal } from '../components/ui/Overlays.js';

interface DocumentsViewProps {
  onOpenOrder: (orderId: string) => void;
}

const CATEGORY_OPTIONS: ReadonlyArray<{ id: VaultDocCategory | 'todos'; label: string }> = [
  { id: 'todos', label: 'Todos' },
  { id: 'contrato', label: 'Contratos' },
  { id: 'fiscal', label: 'Notas Fiscais' },
  { id: 'arte', label: 'Artes & Projetos' },
  { id: 'comprovante', label: 'Comprovantes' },
  { id: 'certidao', label: 'Certidões / Laudos' },
  { id: 'outro', label: 'Outros' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function docIconForExt(ext: string): React.ComponentType<{ className?: string }> {
  if (['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif'].includes(ext)) return FileImage;
  if (['xls', 'xlsx', 'csv', 'ods'].includes(ext)) return FileSpreadsheet;
  if (['zip', 'cdr', 'ai', 'eps', 'psd'].includes(ext)) return FileArchive;
  if (ext === 'xml') return FileCheck2;
  return FileText;
}

function categoryLabel(cat: VaultDocCategory): string {
  return CATEGORY_OPTIONS.find((c) => c.id === cat)?.label ?? 'Outros';
}

/**
 * Central de Anexação Documental One Clay:
 * armazena PDFs, XMLs, imagens, contratos, planilhas e artes gráficas em IndexedDB offline-first,
 * com vínculo opcional a OS/Orçamento ou Cliente e trilha append-only em auditoria.
 */
export const DocumentsView: React.FC<DocumentsViewProps> = ({ onOpenOrder }) => {
  const { db, user, mutate, notify } = useErp();
  const [docs, setDocs] = useState<VaultDocumentRecord[]>(() => loadVaultDocuments());
  const [categoryFilter, setCategoryFilter] = useState<VaultDocCategory | 'todos'>('todos');
  const [query, setQuery] = useState('');
  const [uploadCat, setUploadCat] = useState<VaultDocCategory>('contrato');
  const [linkType, setLinkType] = useState<'geral' | 'pedido' | 'cliente'>('geral');
  const [linkId, setLinkId] = useState('');
  const [obs, setObs] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<{ rec: VaultDocumentRecord; dataUrl: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const canDelete = user.perfil === 'admin' || user.perfil === 'gestor';

  const filteredDocs = useMemo(() => {
    const q = normText(query);
    return docs.filter((d) => {
      if (categoryFilter !== 'todos' && d.categoria !== categoryFilter) return false;
      if (!q) return true;
      return normText(`${d.nome} ${d.ext} ${d.vinculoLabel ?? ''} ${d.observacao ?? ''} ${d.user}`).includes(q);
    });
  }, [categoryFilter, docs, query]);

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setBusy(true);
    try {
      let nextDocs = [...docs];
      let addedCount = 0;

      for (const file of Array.from(fileList)) {
        const prepared = await prepareOrderAttachment(file, user.nome);
        if (!prepared.ok) {
          notify(prepared.error, 'error');
          continue;
        }
        const saved = await saveAttachmentPayload(prepared.meta.id, prepared.dataUrl);
        if (!saved) {
          notify(`Falha ao gravar "${file.name}" no armazenamento local.`, 'error');
          continue;
        }

        let vinculoLabel = 'Geral da empresa';
        if (linkType === 'pedido' && linkId) {
          const ord = db.pedidos.find((p) => p.id === linkId);
          vinculoLabel = ord ? ord.codigo : 'OS vinculada';
        } else if (linkType === 'cliente' && linkId) {
          const cli = db.clientes.find((c) => c.id === linkId);
          vinculoLabel = cli ? cli.nome : 'Cliente vinculado';
        }

        const record: VaultDocumentRecord = {
          id: prepared.meta.id,
          nome: prepared.meta.nome,
          ext: prepared.meta.ext,
          mime: prepared.meta.tipo,
          tamanho: prepared.meta.tamanho,
          categoria: uploadCat,
          vinculoTipo: linkId ? linkType : 'geral',
          ...(linkId && linkType !== 'geral' ? { vinculoId: linkId } : {}),
          vinculoLabel,
          ...(obs.trim() ? { observacao: obs.trim() } : {}),
          ts: Date.now(),
          user: user.nome,
        };
        nextDocs = [record, ...nextDocs];
        addedCount += 1;

        mutate((draft) => {
          appendAudit(
            draft,
            'ANEXAR_DOC',
            'documento',
            record.nome,
            `${categoryLabel(record.categoria)} · ${record.vinculoLabel} · ${formatBytes(record.tamanho)}`,
            user.nome,
          );
        });
      }

      if (addedCount > 0) {
        setDocs(nextDocs);
        saveVaultDocuments(nextDocs);
        setObs('');
        notify(`${addedCount} documento(s) anexado(s) com segurança.`);
      }
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const handleOpenPreview = async (rec: VaultDocumentRecord) => {
    const dataUrl = await loadAttachmentPayload(rec.id);
    if (!dataUrl) {
      notify('Conteúdo do arquivo não encontrado neste dispositivo.', 'error');
      return;
    }
    const isImage = ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif'].includes(rec.ext);
    if (isImage || rec.ext === 'pdf') {
      setPreviewDoc({ rec, dataUrl });
      return;
    }
    triggerAttachmentDownload(rec.nome, dataUrl);
  };

  const handleDownload = async (rec: VaultDocumentRecord) => {
    const dataUrl = await loadAttachmentPayload(rec.id);
    if (!dataUrl) {
      notify('Conteúdo do arquivo não encontrado neste dispositivo.', 'error');
      return;
    }
    triggerAttachmentDownload(rec.nome, dataUrl);
  };

  const handleRemove = async (rec: VaultDocumentRecord) => {
    if (!canDelete) {
      notify('Apenas gestores ou administradores podem remover documentos.', 'error');
      return;
    }
    await deleteAttachmentPayload(rec.id);
    const nextDocs = docs.filter((d) => d.id !== rec.id);
    setDocs(nextDocs);
    saveVaultDocuments(nextDocs);
    mutate((draft) => {
      appendAudit(
        draft,
        'REMOVER_DOC',
        'documento',
        rec.nome,
        `Documento removido do cofre (${categoryLabel(rec.categoria)})`,
        user.nome,
      );
    });
    notify('Documento removido');
  };

  return (
    <div data-testid="documents-vault-view" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[11px] font-semibold tracking-[0.12em] text-[var(--ink-3)] uppercase">
            Central documental
          </div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[var(--ink)]">
            Documentos e anexos ({docs.length})
          </h1>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-3)]" />
          <input
            aria-label="Buscar documentos"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar arquivo, OS, cliente ou obs…"
            className="search-pill-well h-9 w-full rounded-full pr-4 pl-9 text-xs outline-none focus:border-[var(--accent)]"
          />
        </div>
      </div>

      {/* Área de upload universal One Clay */}
      <section className="studio-panel rounded-[26px] p-5 text-xs">
        <div className="grid gap-3 md:grid-cols-[repeat(3,minmax(0,1fr))]">
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Categoria</span>
            <select
              aria-label="Categoria do documento"
              value={uploadCat}
              onChange={(e) => setUploadCat(e.target.value as VaultDocCategory)}
              className="h-9 w-full rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
            >
              {CATEGORY_OPTIONS.filter((c) => c.id !== 'todos').map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Vincular a</span>
            <select
              aria-label="Tipo de vínculo documental"
              value={linkType}
              onChange={(e) => {
                setLinkType(e.target.value as 'geral' | 'pedido' | 'cliente');
                setLinkId('');
              }}
              className="h-9 w-full rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
            >
              <option value="geral">Geral da empresa</option>
              <option value="pedido">OS / Orçamento</option>
              <option value="cliente">Cliente</option>
            </select>
          </label>

          {linkType === 'pedido' ? (
            <label className="block">
              <span className="mb-1 block font-medium text-[var(--ink-2)]">Selecione a OS</span>
              <select
                aria-label="OS vinculada"
                value={linkId}
                onChange={(e) => setLinkId(e.target.value)}
                className="h-9 w-full rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
              >
                <option value="">Sem OS específica</option>
                {db.pedidos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.codigo}
                  </option>
                ))}
              </select>
            </label>
          ) : linkType === 'cliente' ? (
            <label className="block">
              <span className="mb-1 block font-medium text-[var(--ink-2)]">Selecione o cliente</span>
              <select
                aria-label="Cliente vinculado ao documento"
                value={linkId}
                onChange={(e) => setLinkId(e.target.value)}
                className="h-9 w-full rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-xs"
              >
                <option value="">Sem cliente específico</option>
                {db.clientes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nome}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label className="block">
              <span className="mb-1 block font-medium text-[var(--ink-2)]">Observação (opcional)</span>
              <input
                value={obs}
                onChange={(e) => setObs(e.target.value)}
                placeholder="Ex.: Contrato social atualizado"
                className="h-9 w-full rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3.5 text-xs"
              />
            </label>
          )}
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            void handleFiles(e.dataTransfer.files);
          }}
          className={`mt-4 flex flex-col items-center justify-center rounded-2xl border border-dashed px-4 py-6 text-center transition-colors ${
            dragOver
              ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
              : 'border-[var(--line-strong)] bg-[var(--surface-recessed)]/65'
          }`}
        >
          <span className="tactile-circle-btn grid h-11 w-11 place-items-center rounded-full">
            <Upload className="h-4.5 w-4.5 text-[var(--accent-text)]" />
          </span>
          <p className="mt-2.5 text-xs font-medium text-[var(--ink)]">
            Arraste arquivos aqui ou clique para anexar qualquer documento
          </p>
          <p className="mt-0.5 text-[11px] text-[var(--ink-3)]">
            PDF, XML, imagens, Word/Excel/CSV/TXT, artes (.cdr/.ai/.eps/.psd) e .zip · máx. 15 MB por arquivo
          </p>
          <input
            ref={inputRef}
            data-testid="vault-file-input"
            type="file"
            multiple
            accept={DOCUMENT_ACCEPT_ATTR}
            onChange={(e) => void handleFiles(e.target.files)}
            className="hidden"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className="clay-nav-active-pill pressable mt-3 inline-flex h-9 items-center gap-2 rounded-full pr-4 pl-2 text-xs font-semibold text-[var(--ink)] disabled:opacity-50"
          >
            <span className="clay-cta-circle grid h-6 w-6 place-items-center rounded-full">
              <Upload className="h-3 w-3" />
            </span>
            {busy ? 'Salvando…' : 'Selecionar documentos'}
          </button>
        </div>
      </section>

      {/* Filtros por categoria */}
      <div className="flex flex-wrap items-center gap-1.5">
        {CATEGORY_OPTIONS.map((cat) => {
          const active = categoryFilter === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              aria-pressed={active}
              onClick={() => setCategoryFilter(cat.id)}
              className={`pressable rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                active
                  ? 'clay-nav-active-pill text-[var(--ink)]'
                  : 'text-[var(--ink-3)] hover:text-[var(--ink)]'
              }`}
            >
              {cat.label}
            </button>
          );
        })}
      </div>

      {/* Lista de documentos anexados */}
      <section className="studio-panel max-h-[52dvh] overflow-y-auto rounded-[26px] p-4">
        {filteredDocs.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center text-xs text-[var(--ink-3)]">
            <FolderOpen className="mb-2 h-8 w-8 opacity-40" />
            Nenhum documento anexado neste filtro.
          </div>
        ) : (
          <div className="space-y-2">
            {filteredDocs.map((rec) => {
              const Icon = docIconForExt(rec.ext);
              return (
                <div
                  key={rec.id}
                  data-testid="vault-doc-row"
                  className="studio-pill-row flex flex-wrap items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 text-xs"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span className="tactile-circle-btn grid h-9 w-9 shrink-0 place-items-center rounded-full">
                      <Icon className="h-4 w-4 text-[var(--accent-text)]" />
                    </span>
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-[var(--ink)]">{rec.nome}</div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ink-3)]">
                        <span className="rounded-full bg-[var(--surface-recessed)] px-2 py-0.5 font-medium text-[var(--ink-2)]">
                          {categoryLabel(rec.categoria)}
                        </span>
                        <span>· {rec.vinculoLabel ?? 'Geral'}</span>
                        <span>· {formatBytes(rec.tamanho)}</span>
                        <span>· {formatDateTimeBr(rec.ts)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {rec.vinculoTipo === 'pedido' && rec.vinculoId ? (
                      <button
                        type="button"
                        onClick={() => onOpenOrder(rec.vinculoId ?? '')}
                        className="pressable rounded-full border border-[var(--line-strong)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink-2)] hover:text-[var(--ink)]"
                      >
                        Abrir OS
                      </button>
                    ) : null}
                    <button
                      type="button"
                      aria-label={`Visualizar ${rec.nome}`}
                      onClick={() => void handleOpenPreview(rec)}
                      className="tactile-circle-btn grid h-8 w-8 place-items-center rounded-full"
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Baixar ${rec.nome}`}
                      onClick={() => void handleDownload(rec)}
                      className="tactile-circle-btn grid h-8 w-8 place-items-center rounded-full"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>
                    {canDelete ? (
                      <button
                        type="button"
                        aria-label={`Remover ${rec.nome}`}
                        onClick={() => void handleRemove(rec)}
                        className="tactile-circle-btn grid h-8 w-8 place-items-center rounded-full text-[var(--red)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <Modal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        size="wide"
        title={previewDoc?.rec.nome ?? 'Pré-visualização'}
        subtitle={previewDoc ? `${categoryLabel(previewDoc.rec.categoria)} · ${formatBytes(previewDoc.rec.tamanho)}` : ''}
      >
        {previewDoc ? (
          previewDoc.rec.ext === 'pdf' ? (
            <iframe
              src={previewDoc.dataUrl}
              title={previewDoc.rec.nome}
              className="h-[68dvh] w-full rounded-xl border border-[var(--line)] bg-white"
            />
          ) : (
            <div className="flex max-h-[68dvh] items-center justify-center overflow-auto rounded-xl bg-[var(--surface-recessed)] p-2">
              <img
                src={previewDoc.dataUrl}
                alt={previewDoc.rec.nome}
                className="max-h-[64dvh] w-auto rounded-lg object-contain"
              />
            </div>
          )
        ) : null}
      </Modal>
    </div>
  );
};
