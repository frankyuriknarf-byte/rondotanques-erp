import React, { useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, Eye, FileText, Paperclip, Trash2, Upload } from 'lucide-react';
import { appendAudit } from '../../domain/audit.js';
import { buildGoogleMapsUrl } from '../../domain/brLookup.js';
import { TIPOS_VEICULO } from '../../domain/constants.js';
import { formatDoc, formatPhone, formatPlate } from '../../domain/dates.js';
import { findDuplicatePlate } from '../../domain/duplicateCheck.js';
import { parseDecimal } from '../../domain/money.js';
import type { Client, OrderAttachment, Vehicle, VehicleSetType } from '../../domain/types.js';
import {
  DOCUMENT_ACCEPT_ATTR,
  loadAttachmentPayload,
  loadVaultDocuments,
  prepareOrderAttachment,
  saveAttachmentPayload,
  saveVaultDocuments,
  triggerAttachmentDownload,
  type VaultDocCategory,
  type VaultDocumentRecord,
} from '../../store/attachmentsStore.js';
import { useErp } from '../../store/erpStore.js';
import { DocumentPreviewFrame } from '../common/DocumentPreviewFrame.js';
import { Modal } from '../ui/Overlays.js';
import { CepLookupInput, DocumentLookupInput } from './DocumentLookupBar.js';

interface QueuedVaultFile {
  id: string;
  meta: OrderAttachment;
  dataUrl: string;
  categoria: VaultDocCategory;
}

const QUICK_DOC_CATEGORIES: ReadonlyArray<{ id: VaultDocCategory; label: string }> = [
  { id: 'contrato', label: 'Contrato' },
  { id: 'certidao', label: 'CRLV / Laudo' },
  { id: 'fiscal', label: 'Nota Fiscal' },
  { id: 'comprovante', label: 'Comprovante' },
  { id: 'arte', label: 'Foto / Arte' },
  { id: 'outro', label: 'Outro' },
];

function quickDocCatLabel(cat: VaultDocCategory): string {
  return QUICK_DOC_CATEGORIES.find((c) => c.id === cat)?.label ?? 'Outro';
}

function formatQuickBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatVehicleDocsLabel(vehicle: Vehicle, ownerName: string): string {
  const plates = [vehicle.placa, ...(vehicle.placasAdicionais ?? [])].filter(Boolean).join(' / ');
  const modelPart = vehicle.modelo.trim() || vehicle.tipo || 'Veículo';
  return `${plates} · ${modelPart} · ${ownerName}`;
}

async function persistQueuedDocsForEntity(
  queued: readonly QueuedVaultFile[],
  vinculoTipo: 'cliente' | 'veiculo',
  vinculoId: string,
  vinculoLabel: string,
  userNome: string,
  mutate: ReturnType<typeof useErp>['mutate'],
  notify: ReturnType<typeof useErp>['notify'],
): Promise<number> {
  if (queued.length === 0) return 0;
  let nextDocs = [...loadVaultDocuments()];
  let added = 0;

  for (const item of queued) {
    const saved = await saveAttachmentPayload(item.id, item.dataUrl);
    if (!saved) {
      notify(`Falha ao gravar "${item.meta.nome}" no armazenamento local.`, 'error');
      continue;
    }
    const record: VaultDocumentRecord = {
      id: item.id,
      nome: item.meta.nome,
      ext: item.meta.ext,
      mime: item.meta.tipo,
      tamanho: item.meta.tamanho,
      categoria: item.categoria,
      vinculoTipo,
      vinculoId,
      vinculoLabel,
      ts: Date.now(),
      user: userNome,
    };
    nextDocs = [record, ...nextDocs];
    added += 1;
    mutate((draft) => {
      appendAudit(
        draft,
        'ANEXAR_DOC',
        'documento',
        record.nome,
        `${quickDocCatLabel(record.categoria)} · ${record.vinculoLabel} · ${formatQuickBytes(record.tamanho)}`,
        userNome,
      );
    });
  }

  if (added > 0) {
    saveVaultDocuments(nextDocs);
    notify(`${added} documento(s) anexado(s) ao cadastro.`);
  }
  return added;
}

interface EntityQuickDocsSectionProps {
  vinculoTipo: 'cliente' | 'veiculo';
  entityId: string | null;
  entityLabel: string;
  queuedDocs: readonly QueuedVaultFile[];
  onChangeQueuedDocs: React.Dispatch<React.SetStateAction<QueuedVaultFile[]>>;
}

const EntityQuickDocsSection: React.FC<EntityQuickDocsSectionProps> = ({
  vinculoTipo,
  entityId,
  entityLabel,
  queuedDocs,
  onChangeQueuedDocs,
}) => {
  const { user, mutate, notify } = useErp();
  const inputRef = useRef<HTMLInputElement>(null);
  const [cat, setCat] = useState<VaultDocCategory>(vinculoTipo === 'veiculo' ? 'certidao' : 'contrato');
  const [busy, setBusy] = useState(false);
  const [existingDocs, setExistingDocs] = useState<VaultDocumentRecord[]>([]);
  const [previewDoc, setPreviewDoc] = useState<{ rec: VaultDocumentRecord; dataUrl: string } | null>(null);

  useEffect(() => {
    if (!entityId) {
      setExistingDocs([]);
      return;
    }
    setExistingDocs(
      loadVaultDocuments().filter((d) => d.vinculoTipo === vinculoTipo && d.vinculoId === entityId),
    );
  }, [entityId, vinculoTipo]);

  const handlePickFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setBusy(true);
    try {
      const preparedItems: QueuedVaultFile[] = [];
      for (const file of Array.from(fileList)) {
        const res = await prepareOrderAttachment(file, user.nome);
        if (!res.ok) {
          notify(res.error, 'error');
          continue;
        }
        preparedItems.push({ id: res.meta.id, meta: res.meta, dataUrl: res.dataUrl, categoria: cat });
      }
      if (preparedItems.length === 0) return;

      if (entityId) {
        await persistQueuedDocsForEntity(preparedItems, vinculoTipo, entityId, entityLabel, user.nome, mutate, notify);
        setExistingDocs(
          loadVaultDocuments().filter((d) => d.vinculoTipo === vinculoTipo && d.vinculoId === entityId),
        );
      } else {
        onChangeQueuedDocs((prev) => [...preparedItems, ...prev]);
      }
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const openStoredDoc = async (rec: VaultDocumentRecord, allowPreview: boolean) => {
    const dataUrl = await loadAttachmentPayload(rec.id);
    if (!dataUrl) {
      notify('Conteúdo do arquivo não encontrado neste dispositivo.', 'error');
      return;
    }
    const isPreviewable = rec.ext === 'pdf' || ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif'].includes(rec.ext);
    if (allowPreview && isPreviewable) {
      setPreviewDoc({ rec, dataUrl });
      return;
    }
    triggerAttachmentDownload(rec.nome, dataUrl);
  };

  return (
    <div
      data-testid={`quick-docs-${vinculoTipo}`}
      className="rounded-2xl border border-[var(--line)] bg-[var(--accent-soft)]/35 p-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
            <Paperclip className="h-3.5 w-3.5 text-[var(--accent)]" />
            Documentos do {vinculoTipo === 'veiculo' ? 'veículo' : 'cliente'}
          </div>
          <p className="mt-0.5 text-[11px] text-[var(--ink-3)]">
            {vinculoTipo === 'veiculo'
              ? 'CRLV, laudo de inspeção, foto do veículo…'
              : 'Contrato social, cartão CNPJ, procuração, comprovante…'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label="Categoria do anexo rápido"
            value={cat}
            onChange={(e) => setCat(e.target.value as VaultDocCategory)}
            className="h-8 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 text-[11px]"
          >
            {QUICK_DOC_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <input
            ref={inputRef}
            data-testid={`quick-docs-input-${vinculoTipo}`}
            type="file"
            multiple
            accept={DOCUMENT_ACCEPT_ATTR}
            onChange={(e) => void handlePickFiles(e.target.files)}
            className="hidden"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className="pressable inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-[11px] font-semibold text-[var(--ink)] disabled:opacity-50"
          >
            <Upload className="h-3 w-3 text-[var(--accent)]" />
            {busy ? 'Lendo…' : 'Anexar documento'}
          </button>
        </div>
      </div>

      {!entityId && queuedDocs.length > 0 ? (
        <div className="mt-2.5 space-y-1.5">
          <div className="text-[10px] font-semibold tracking-[0.05em] text-[var(--ink-3)] uppercase">
            Na fila (salvo ao gravar cadastro)
          </div>
          {queuedDocs.map((item) => (
            <div
              key={item.id}
              data-testid="quick-doc-queued"
              className="flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                <span className="min-w-0 break-all font-medium text-[var(--ink)]">{item.meta.nome}</span>
                <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] text-[var(--ink-2)]">
                  {quickDocCatLabel(item.categoria)}
                </span>
              </div>
              <button
                type="button"
                aria-label={`Remover ${item.meta.nome} da fila`}
                onClick={() => onChangeQueuedDocs((prev) => prev.filter((q) => q.id !== item.id))}
                className="pressable grid h-6 w-6 shrink-0 place-items-center rounded-full text-[var(--ink-3)] hover:text-[var(--red)]"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {entityId && existingDocs.length > 0 ? (
        <div className="mt-2.5 space-y-1.5">
          {existingDocs.map((rec) => (
            <div
              key={rec.id}
              data-testid="entity-attached-doc"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                <div className="min-w-0 flex-1">
                  <div className="min-w-0 break-all font-medium text-[var(--ink)]">{rec.nome}</div>
                  <div className="text-[10px] text-[var(--ink-3)]">
                    {quickDocCatLabel(rec.categoria)} · {formatQuickBytes(rec.tamanho)}
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  aria-label={`Visualizar ${rec.nome}`}
                  onClick={() => void openStoredDoc(rec, true)}
                  className="pressable grid h-7 w-7 place-items-center rounded-full border border-[var(--line)] bg-[var(--surface)] text-[var(--ink-2)] hover:text-[var(--ink)]"
                >
                  <Eye className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  aria-label={`Baixar ${rec.nome}`}
                  onClick={() => void openStoredDoc(rec, false)}
                  className="pressable grid h-7 w-7 place-items-center rounded-full border border-[var(--line)] bg-[var(--surface)] text-[var(--ink-2)] hover:text-[var(--ink)]"
                >
                  <Download className="h-3 w-3" />
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <Modal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        size="wide"
        title={previewDoc?.rec.nome ?? 'Pré-visualização'}
        subtitle={previewDoc ? `${quickDocCatLabel(previewDoc.rec.categoria)} · ${formatQuickBytes(previewDoc.rec.tamanho)}` : ''}
      >
        {previewDoc ? (
          <DocumentPreviewFrame
            name={previewDoc.rec.nome}
            ext={previewDoc.rec.ext}
            dataUrl={previewDoc.dataUrl}
          />
        ) : null}
      </Modal>
    </div>
  );
};

function composeClientAddress(street: string, numero: string, bairro: string): string {
  const tokens = [street, numero, bairro]
    .flatMap((part) => part.replace(/\s*·\s*/g, ', ').split(','))
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const token of tokens) {
    const key = token.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(token);
  }
  return unique.join(', ');
}

function extractStreetFromClient(editing: Client): string {
  const raw = editing.endereco.trim();
  const savedNum = editing.numero?.trim().toLowerCase() ?? '';
  const savedBairro = editing.bairro?.trim().toLowerCase() ?? '';
  if (!savedNum && !savedBairro) return raw;
  const parts = raw
    .replace(/\s*·\s*/g, ', ')
    .split(',')
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  while (parts.length > 1) {
    const last = (parts[parts.length - 1] ?? '').toLowerCase();
    if ((savedBairro && last === savedBairro) || (savedNum && last === savedNum)) {
      parts.pop();
      continue;
    }
    break;
  }
  return parts.join(', ');
}

interface ClientFormModalProps {
  open: boolean;
  onClose: () => void;
  editing?: Client | null;
}

export const ClientFormModal: React.FC<ClientFormModalProps> = ({ open, onClose, editing }) => {
  const { user, mutate, saveClient, notify } = useErp();
  const [tipo, setTipo] = useState<'PJ' | 'PF'>('PJ');
  const [nome, setNome] = useState('');
  const [doc, setDoc] = useState('');
  const [fone, setFone] = useState('');
  const [email, setEmail] = useState('');
  const [cep, setCep] = useState('');
  const [cidade, setCidade] = useState('');
  const [endereco, setEndereco] = useState('');
  const [numero, setNumero] = useState('');
  const [bairro, setBairro] = useState('');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [queuedDocs, setQueuedDocs] = useState<QueuedVaultFile[]>([]);
  const [savingDocs, setSavingDocs] = useState(false);

  const mapsUrl = buildGoogleMapsUrl({
    endereco,
    numero,
    bairro,
    cidade,
    cep,
    ...(coords ? { lat: coords.lat, lng: coords.lng, verifiedCoords: true } : {}),
  });

  useEffect(() => {
    if (!open) return;
    setQueuedDocs([]);
    setSavingDocs(false);
    if (editing) {
      setTipo(editing.tipo);
      setNome(editing.nome);
      setDoc(editing.doc);
      setFone(editing.fone);
      setEmail(editing.email);
      setCep(editing.cep ?? '');
      setCidade(editing.cidade);
      setEndereco(extractStreetFromClient(editing));
      setNumero(editing.numero ?? '');
      setBairro(editing.bairro ?? '');
      setCoords(
        editing.verifiedCoords && typeof editing.lat === 'number' && typeof editing.lng === 'number'
          ? { lat: editing.lat, lng: editing.lng }
          : null,
      );
    } else {
      setTipo('PJ');
      setNome('');
      setDoc('');
      setFone('');
      setEmail('');
      setCep('');
      setCidade('Vilhena/RO');
      setEndereco('');
      setNumero('');
      setBairro('');
      setCoords(null);
    }
  }, [editing, open]);

  const handleSaveClient = async () => {
    if (!nome.trim()) {
      notify('Informe o nome ou razão social do cliente.', 'error');
      return;
    }
    const cleanNum = numero.trim();
    const cleanBairro = bairro.trim();
    const cleanCep = cep.trim();
    const composedEndereco = composeClientAddress(endereco, cleanNum, cleanBairro);
    const saved = saveClient({
      ...(editing ? { id: editing.id } : {}),
      tipo,
      nome: nome.trim(),
      doc: formatDoc(doc),
      fone: formatPhone(fone),
      email: email.trim(),
      cidade: cidade.trim(),
      endereco: composedEndereco,
      ...(cleanNum ? { numero: cleanNum } : {}),
      ...(cleanBairro ? { bairro: cleanBairro } : {}),
      ...(cleanCep ? { cep: cleanCep } : {}),
      ...(coords ? { lat: coords.lat, lng: coords.lng, verifiedCoords: true } : {}),
    });
    if (queuedDocs.length > 0) {
      setSavingDocs(true);
      try {
        await persistQueuedDocsForEntity(
          queuedDocs,
          'cliente',
          saved.id,
          `${saved.nome} · ${saved.codigo}`,
          user.nome,
          mutate,
          notify,
        );
      } finally {
        setSavingDocs(false);
        setQueuedDocs([]);
      }
    }
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title={editing ? `Editar cliente · ${editing.codigo}` : 'Novo cliente'}
      subtitle="Digite um CNPJ ou CEP para preencher razão social e endereço online automaticamente"
      footer={
        <>
          <span className="flex-1" />
          <button
            type="button"
            onClick={onClose}
            className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={savingDocs}
            onClick={() => {
              void handleSaveClient();
            }}
            className="pressable rounded-full bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
          >
            {savingDocs ? 'Salvando…' : editing ? 'Atualizar cliente' : 'Salvar cliente'}
          </button>
        </>
      }
    >
      <div className="space-y-3 text-xs">
        <div className="grid grid-cols-3 gap-2">
          <div className="col-span-2">
            <DocumentLookupInput
              value={doc}
              onChange={setDoc}
              onNotify={notify}
              onResolved={(data) => {
                setTipo('PJ');
                setNome(data.fantasia || data.nome);
                if (data.fone) setFone(data.fone);
                if (data.email) setEmail(data.email);
                if (data.cep) setCep(data.cep);
                if (data.cidade) setCidade(data.cidade);
                const street = [data.logradouro, data.complemento].filter(Boolean).join(', ');
                if (street || data.endereco) setEndereco(street || data.endereco);
                if (data.numero) setNumero(data.numero);
                if (data.bairro) setBairro(data.bairro);
              }}
            />
          </div>
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Tipo</span>
            <select
              value={tipo}
              onChange={(e) => setTipo(e.target.value as 'PJ' | 'PF')}
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-2"
            >
              <option value="PJ">PJ</option>
              <option value="PF">PF</option>
            </select>
          </label>
        </div>

        <label className="block">
          <span className="mb-1 block font-medium text-[var(--ink-2)]">Nome / Razão Social *</span>
          <input
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
          />
        </label>

        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Telefone / WhatsApp</span>
            <input
              value={fone}
              onChange={(e) => setFone(e.target.value)}
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
            />
          </label>
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">E-mail</span>
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
            />
          </label>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <CepLookupInput
            value={cep}
            onChange={(nextCep) => {
              setCep(nextCep);
            }}
            onNotify={notify}
            onResolved={(res) => {
              setCep(res.cep);
              setCidade(res.cidade);
              if (res.logradouro) setEndereco(res.logradouro);
              if (res.bairro) setBairro(res.bairro);
              if (typeof res.lat === 'number' && typeof res.lng === 'number') {
                setCoords({ lat: res.lat, lng: res.lng });
              } else {
                setCoords(null);
              }
            }}
          />
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Cidade / UF</span>
            <input
              value={cidade}
              onChange={(e) => {
                setCidade(e.target.value);
              }}
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
            />
          </label>
        </div>

        <div className="grid gap-2 sm:grid-cols-4">
          <label className="block sm:col-span-3">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Logradouro / Rua</span>
            <input
              aria-label="Logradouro / Rua"
              value={endereco}
              onChange={(e) => setEndereco(e.target.value)}
              placeholder="Ex: Avenida Juraci Correia Muller"
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
            />
          </label>
          <label className="block sm:col-span-1">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Número</span>
            <input
              aria-label="Número"
              value={numero}
              onChange={(e) => setNumero(e.target.value)}
              placeholder="Nº ou S/N"
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
            />
          </label>
        </div>

        <div>
          <span className="mb-1 block font-medium text-[var(--ink-2)]">Bairro</span>
          <div className="flex flex-wrap items-center gap-2">
            <input
              aria-label="Bairro"
              value={bairro}
              onChange={(e) => setBairro(e.target.value)}
              placeholder="Ex: São Paulo"
              className="h-9 min-w-0 flex-1 rounded-xl border border-[var(--line-strong)] px-3"
            />
            {mapsUrl ? (
              <a
                href={mapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="pressable inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3.5 text-[11px] font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-soft)]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Abrir no Google Maps
              </a>
            ) : (
              <button
                type="button"
                disabled
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface-muted)] px-3.5 text-[11px] font-semibold text-[var(--ink-3)] opacity-55"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Abrir no Google Maps
              </button>
            )}
          </div>
        </div>

        <EntityQuickDocsSection
          vinculoTipo="cliente"
          entityId={editing?.id ?? null}
          entityLabel={editing ? `${editing.nome} · ${editing.codigo}` : nome.trim() || 'Cliente'}
          queuedDocs={queuedDocs}
          onChangeQueuedDocs={setQueuedDocs}
        />
      </div>
    </Modal>
  );
};

interface VehicleFormModalProps {
  open: boolean;
  onClose: () => void;
  defaultClientId: string;
  editing?: Vehicle | null;
}

export const VehicleFormModal: React.FC<VehicleFormModalProps> = ({
  open,
  onClose,
  defaultClientId,
  editing,
}) => {
  const { db, user, mutate, saveVehicle, notify } = useErp();
  const [clienteId, setClienteId] = useState(defaultClientId);
  const [tipoConjunto, setTipoConjunto] = useState<VehicleSetType>('simples');
  const [placa, setPlaca] = useState('');
  const [placa2, setPlaca2] = useState('');
  const [placa3, setPlaca3] = useState('');
  const [tipo, setTipo] = useState<string>(TIPOS_VEICULO[0]);
  const [comprimento, setComprimento] = useState('19.8');
  const [modelo, setModelo] = useState('');
  const [ano, setAno] = useState('2024');
  const [inativo, setInativo] = useState(false);
  const [queuedDocs, setQueuedDocs] = useState<QueuedVaultFile[]>([]);
  const [savingDocs, setSavingDocs] = useState(false);

  useEffect(() => {
    if (!open) return;
    setQueuedDocs([]);
    setSavingDocs(false);
    if (editing) {
      setClienteId(editing.clienteId);
      const extras = editing.placasAdicionais ?? [];
      setTipoConjunto(editing.tipoConjunto ?? (extras.length >= 2 ? 'reboque_3' : extras.length === 1 ? 'articulado_2' : 'simples'));
      setPlaca(editing.placa);
      setPlaca2(extras[0] ?? '');
      setPlaca3(extras[1] ?? '');
      setTipo(editing.tipo);
      setComprimento(String(editing.comprimento || ''));
      setModelo(editing.modelo);
      setAno(String(editing.ano || 2024));
      setInativo(Boolean(editing.inativo));
    } else {
      setClienteId(defaultClientId || db.clientes[0]?.id || '');
      setTipoConjunto('simples');
      setPlaca('');
      setPlaca2('');
      setPlaca3('');
      setTipo(TIPOS_VEICULO[0]);
      setComprimento('19.8');
      setModelo('');
      setAno(String(new Date().getFullYear()));
      setInativo(false);
    }
  }, [db.clientes, defaultClientId, editing, open]);

  const handleSaveVehicle = async () => {
    const formatted = formatPlate(placa);
    if (formatted.length < 7 || !clienteId) {
      notify('Informe o cliente e uma placa principal válida (7 caracteres).', 'error');
      return;
    }
    const adicionais: string[] = [];
    if (tipoConjunto === 'articulado_2' || tipoConjunto === 'reboque_3') {
      const p2 = formatPlate(placa2);
      if (p2.length < 7) {
        notify('Informe a 2ª placa (semirreboque / 1º reboque) válida com 7 caracteres.', 'error');
        return;
      }
      adicionais.push(p2);
    }
    if (tipoConjunto === 'reboque_3') {
      const p3 = formatPlate(placa3);
      if (p3.length < 7) {
        notify('Informe a 3ª placa (2º reboque) válida com 7 caracteres.', 'error');
        return;
      }
      adicionais.push(p3);
    }
    const dup = findDuplicatePlate(db, [formatted, ...adicionais], editing?.id);
    if (dup) {
      notify(`Placa ${dup.plate} já está cadastrada no veículo ${dup.vehicleCodigo} (${dup.clienteNome}).`, 'error');
      return;
    }
    const saved = saveVehicle({
      ...(editing ? { id: editing.id } : {}),
      clienteId,
      placa: formatted,
      tipoConjunto,
      placasAdicionais: adicionais,
      tipo,
      comprimento: parseDecimal(comprimento),
      modelo: modelo.trim(),
      ano: Math.max(1980, Math.round(parseDecimal(ano) || 2024)),
      inativo,
    });
    if (queuedDocs.length > 0) {
      setSavingDocs(true);
      try {
        const ownerName = db.clientes.find((c) => c.id === saved.clienteId)?.nome ?? 'Cliente não informado';
        await persistQueuedDocsForEntity(
          queuedDocs,
          'veiculo',
          saved.id,
          formatVehicleDocsLabel(saved, ownerName),
          user.nome,
          mutate,
          notify,
        );
      } finally {
        setSavingDocs(false);
        setQueuedDocs([]);
      }
    }
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title={editing ? `Editar veículo · ${editing.placa}` : 'Adicionar veículo / unidade do conjunto'}
      footer={
        <>
          <span className="flex-1" />
          <button
            type="button"
            onClick={onClose}
            className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={savingDocs}
            onClick={() => {
              void handleSaveVehicle();
            }}
            className="pressable rounded-full bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
          >
            {savingDocs ? 'Salvando…' : editing ? 'Atualizar veículo' : 'Salvar veículo'}
          </button>
        </>
      }
    >
      <div className="space-y-3 text-xs">
        <label className="block">
          <span className="mb-1 block font-medium text-[var(--ink-2)]">Cliente proprietário *</span>
          <select
            value={clienteId}
            onChange={(e) => setClienteId(e.target.value)}
            className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-2"
          >
            {db.clientes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome} · {c.codigo}
              </option>
            ))}
          </select>
        </label>

        <div>
          <span className="mb-1 block font-medium text-[var(--ink-2)]">Configuração de placas do conjunto</span>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                ['simples', '1 Placa (Simples)'],
                ['articulado_2', '2 Placas (Articulado)'],
                ['reboque_3', '3 Placas (Kit Reboque)'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTipoConjunto(k)}
                className={`pressable rounded-xl border px-2 py-1.5 text-[11px] font-semibold ${
                  tipoConjunto === k
                    ? 'border-[var(--ink)] bg-[var(--ink)] text-white'
                    : 'border-[var(--line)] bg-[var(--surface-muted)] text-[var(--ink-2)]'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">1ª Placa (Cavalo / Principal) *</span>
            <input
              aria-label="Placa principal"
              value={placa}
              onChange={(e) => setPlaca(e.target.value.toUpperCase())}
              maxLength={8}
              className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] px-3 uppercase"
            />
          </label>
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Comprimento (m)</span>
            <input
              value={comprimento}
              onChange={(e) => setComprimento(e.target.value)}
              className="num h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
            />
          </label>
        </div>

        {tipoConjunto === 'articulado_2' || tipoConjunto === 'reboque_3' ? (
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="mb-1 block font-medium text-[var(--ink-2)]">2ª Placa (Semirreboque / 1º Reboque) *</span>
              <input
                aria-label="Segunda placa"
                value={placa2}
                onChange={(e) => setPlaca2(e.target.value.toUpperCase())}
                maxLength={8}
                placeholder="Ex: EFG4H56"
                className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] px-3 uppercase"
              />
            </label>
            {tipoConjunto === 'reboque_3' ? (
              <label className="block">
                <span className="mb-1 block font-medium text-[var(--ink-2)]">3ª Placa (2º Reboque) *</span>
                <input
                  aria-label="Terceira placa"
                  value={placa3}
                  onChange={(e) => setPlaca3(e.target.value.toUpperCase())}
                  maxLength={8}
                  placeholder="Ex: IJK7L89"
                  className="mono h-9 w-full rounded-xl border border-[var(--line-strong)] px-3 uppercase"
                />
              </label>
            ) : null}
          </div>
        ) : null}

        <label className="block">
          <span className="mb-1 block font-medium text-[var(--ink-2)]">Tipo / parte do conjunto</span>
          <select
            value={tipo}
            onChange={(e) => setTipo(e.target.value)}
            className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-2"
          >
            {TIPOS_VEICULO.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>

        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Modelo / observação</span>
            <input
              value={modelo}
              onChange={(e) => setModelo(e.target.value)}
              className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
            />
          </label>
          <label className="block">
            <span className="mb-1 block font-medium text-[var(--ink-2)]">Ano</span>
            <input
              value={ano}
              onChange={(e) => setAno(e.target.value)}
              className="num h-9 w-full rounded-xl border border-[var(--line-strong)] px-3"
            />
          </label>
        </div>

        {editing ? (
          <label className="flex items-center gap-2 pt-1">
            <input
              type="checkbox"
              checked={inativo}
              onChange={(e) => setInativo(e.target.checked)}
            />
            <span className="text-[var(--ink-2)]">Marcar veículo como inativo no catálogo</span>
          </label>
        ) : null}

        <EntityQuickDocsSection
          vinculoTipo="veiculo"
          entityId={editing?.id ?? null}
          entityLabel={
            editing
              ? formatVehicleDocsLabel(
                  editing,
                  db.clientes.find((c) => c.id === editing.clienteId)?.nome ?? 'Cliente não informado',
                )
              : placa || 'Veículo'
          }
          queuedDocs={queuedDocs}
          onChangeQueuedDocs={setQueuedDocs}
        />
      </div>
    </Modal>
  );
};

interface TransferVehicleModalProps {
  vehicle: Vehicle | null;
  onClose: () => void;
}

export const TransferVehicleModal: React.FC<TransferVehicleModalProps> = ({ vehicle, onClose }) => {
  const { db, transferVehicle } = useErp();
  const [targetClientId, setTargetClientId] = useState('');

  useEffect(() => {
    if (!vehicle) return;
    const other = db.clientes.find((c) => c.id !== vehicle.clienteId);
    setTargetClientId(other?.id ?? vehicle.clienteId);
  }, [db.clientes, vehicle]);

  if (!vehicle) return null;

  return (
    <Modal
      open={Boolean(vehicle)}
      onClose={onClose}
      size="sm"
      title={`Transferir veículo ${vehicle.placa}`}
      subtitle="Move o vínculo do veículo/unidade para outro cliente cadastrado"
      footer={
        <>
          <span className="flex-1" />
          <button
            type="button"
            onClick={onClose}
            className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!targetClientId || targetClientId === vehicle.clienteId}
            onClick={() => {
              if (transferVehicle(vehicle.id, targetClientId)) {
                onClose();
              }
            }}
            className="pressable rounded-full bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white disabled:opacity-45"
          >
            Confirmar transferência
          </button>
        </>
      }
    >
      <div className="space-y-3 text-xs">
        <div className="rounded-xl bg-[var(--surface-muted)] p-3">
          <div className="mono font-bold text-[var(--ink)]">{vehicle.placa}</div>
          <div className="text-[var(--ink-2)]">{vehicle.tipo} · {vehicle.modelo || 'Sem modelo'}</div>
        </div>
        <label className="block">
          <span className="mb-1 block font-medium text-[var(--ink-2)]">Novo cliente proprietário</span>
          <select
            value={targetClientId}
            onChange={(e) => setTargetClientId(e.target.value)}
            className="h-9 w-full rounded-xl border border-[var(--line-strong)] px-2"
          >
            {db.clientes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome} ({c.codigo}) {c.id === vehicle.clienteId ? '· atual' : ''}
              </option>
            ))}
          </select>
        </label>
      </div>
    </Modal>
  );
};
