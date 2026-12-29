import React, { useEffect, useRef, useState } from 'react';
import { Check, FileSearch, FileText, Loader2, Upload } from 'lucide-react';
import { uid } from '../../domain/dates.js';
import { extractInvoiceDataFromFile, type ParsedInvoiceOcrFields } from '../../domain/invoiceOcr.js';
import { formatBrl } from '../../domain/money.js';
import type { InvoiceAttachmentMeta } from '../../domain/types.js';
import { deleteAttachmentPayload, loadAttachmentPayload, saveAttachmentPayload } from '../../store/attachmentsStore.js';

interface InvoiceAttachmentAndOcrTabProps {
  value: InvoiceAttachmentMeta | null;
  uploadedBy: string;
  onChange: (meta: InvoiceAttachmentMeta | null) => void;
  onApplyFields?: (fields: ParsedInvoiceOcrFields) => void;
}

function fileToDataUrl(file: File, safeMime: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = raw.indexOf(',');
      if (commaIdx < 0) {
        resolve('');
        return;
      }
      resolve(`data:${safeMime};base64,${raw.slice(commaIdx + 1)}`);
    };
    reader.onerror = () => reject(new Error('Falha ao ler arquivo'));
    reader.readAsDataURL(file);
  });
}

export const InvoiceAttachmentAndOcrTab: React.FC<InvoiceAttachmentAndOcrTabProps> = ({
  value,
  uploadedBy,
  onChange,
  onApplyFields,
}) => {
  const [subTab, setSubTab] = useState<'arquivo' | 'dados'>('arquivo');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const uploadSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (!value) {
      setPreviewUrl(null);
      return;
    }
    if (value.sourceKind === 'image') {
      void loadAttachmentPayload(value.id).then((url) => {
        if (active) setPreviewUrl(url);
      });
    } else {
      setPreviewUrl(null);
    }
    return () => {
      active = false;
    };
  }, [value]);

  const handleFile = async (file: File | null) => {
    if (!file) return;
    const seq = ++uploadSeqRef.current;
    const isStale = () => !mountedRef.current || seq !== uploadSeqRef.current;
    const previousId = value?.id ?? null;
    setError('');
    setBusy(true);
    try {
      const extracted = await extractInvoiceDataFromFile(file);
      if (isStale()) return;
      if (!extracted.ok) {
        setError(extracted.error);
        return;
      }
      const id = `nf-${uid()}`;
      const dataUrl = await fileToDataUrl(file, extracted.safeMime);
      if (isStale()) return;
      const savedOk = await saveAttachmentPayload(id, dataUrl);
      if (isStale()) return;
      if (!savedOk) {
        setError('Não foi possível salvar o anexo localmente (espaço de armazenamento indisponível).');
        return;
      }
      if (previousId) {
        void deleteAttachmentPayload(previousId);
      }
      if (extracted.sourceKind === 'image') {
        setPreviewUrl(dataUrl);
      }

      const meta: InvoiceAttachmentMeta = {
        id,
        fileName: file.name,
        mimeType: extracted.safeMime,
        sizeBytes: file.size,
        uploadedAt: Date.now(),
        uploadedBy,
        sourceKind: extracted.sourceKind,
        ...(extracted.fields.nfNumero ? { nfNumero: extracted.fields.nfNumero } : {}),
        ...(extracted.fields.chaveAcesso ? { chaveAcesso: extracted.fields.chaveAcesso } : {}),
        ...(extracted.fields.emitCnpj ? { emitCnpj: extracted.fields.emitCnpj } : {}),
        ...(extracted.fields.emitNome ? { emitNome: extracted.fields.emitNome } : {}),
        ...(extracted.fields.dataEmissao ? { dataEmissao: extracted.fields.dataEmissao } : {}),
        ...(extracted.fields.valorTotalCents > 0 ? { valorTotalCents: extracted.fields.valorTotalCents } : {}),
        ...(extracted.fields.rawText ? { ocrText: extracted.fields.rawText } : {}),
      };
      onChange(meta);
      onApplyFields?.(extracted.fields);
      setSubTab('dados');
    } catch {
      if (!isStale()) {
        setError('Não foi possível ler ou armazenar a nota fiscal selecionada.');
      }
    } finally {
      if (!isStale()) {
        setBusy(false);
      }
    }
  };

  return (
    <div className="space-y-2.5 rounded-2xl border border-[var(--line)] bg-[var(--surface-muted)]/60 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-full border border-[var(--line)] bg-[var(--surface)] p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setSubTab('arquivo')}
            className={`pressable inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold ${
              subTab === 'arquivo' ? 'bg-[var(--ink)] text-white' : 'text-[var(--ink-2)]'
            }`}
          >
            <Upload className="h-3 w-3" /> Anexar NF (XML/PDF/Foto)
          </button>
          <button
            type="button"
            onClick={() => setSubTab('dados')}
            className={`pressable inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold ${
              subTab === 'dados' ? 'bg-[var(--ink)] text-white' : 'text-[var(--ink-2)]'
            }`}
          >
            <FileSearch className="h-3 w-3" /> Dados da nota (OCR)
          </button>
        </div>

        <label className="pressable inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[var(--ink)] px-3 py-1.5 text-[11px] font-semibold text-white">
          {busy ? <Loader2 className="h-3 w-3 animate-spin text-[var(--accent-ink)]" /> : <Upload className="h-3 w-3 text-[var(--accent-ink)]" />}
          <span>{busy ? 'Lendo nota (OCR local)…' : value ? 'Substituir arquivo' : 'Enviar XML / PDF / Imagem'}</span>
          <input
            type="file"
            accept=".xml,.pdf,.png,.jpg,.jpeg,.webp"
            disabled={busy}
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              void handleFile(f);
              e.target.value = '';
            }}
          />
        </label>
      </div>

      {error ? (
        <div role="alert" className="rounded-xl border border-[var(--red)]/35 bg-[var(--red-soft)] px-3 py-2 text-[11px] font-medium text-[var(--red-ink)]">
          {error}
        </div>
      ) : null}

      {subTab === 'arquivo' ? (
        value ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2">
              <span className="flex items-center gap-2 font-medium text-[var(--ink)]">
                <FileText className="h-4 w-4 text-[var(--ink-3)]" />
                <span>{value.fileName}</span>
                <span className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10px] uppercase">
                  {value.sourceKind}
                </span>
              </span>
              <button
                type="button"
                onClick={() => {
                  void deleteAttachmentPayload(value.id);
                  onChange(null);
                }}
                className="text-[11px] font-semibold text-[var(--red)] hover:underline"
              >
                Remover
              </button>
            </div>
            {previewUrl ? (
              <img
                src={previewUrl}
                alt={`Prévia da nota ${value.fileName}`}
                className="max-h-48 w-full rounded-xl border border-[var(--line)] bg-white object-contain"
              />
            ) : null}
          </div>
        ) : (
          <p className="text-[11px] text-[var(--ink-3)]">
            Envie XML, DANFE em PDF ou foto (PNG/JPG/WEBP) de até 10 MB. A leitura roda localmente no sistema sem depender de serviços externos.
          </p>
        )
      ) : value ? (
        <div data-testid="invoice-ocr-data" className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <span className="block text-[10px] text-[var(--ink-3)]">Número da NF</span>
              <b className="mono text-[var(--ink)]">{value.nfNumero || 'Não detectado'}</b>
            </div>
            <div>
              <span className="block text-[10px] text-[var(--ink-3)]">CNPJ Emitente</span>
              <b className="mono text-[var(--ink)]">{value.emitCnpj || '—'}</b>
            </div>
            <div>
              <span className="block text-[10px] text-[var(--ink-3)]">Emissão</span>
              <b className="text-[var(--ink)]">{value.dataEmissao || '—'}</b>
            </div>
            <div>
              <span className="block text-[10px] text-[var(--ink-3)]">Valor Total</span>
              <b className="num text-[var(--ink)]">
                {value.valorTotalCents ? formatBrl(value.valorTotalCents) : '—'}
              </b>
            </div>
          </div>
          {value.chaveAcesso ? (
            <div>
              <span className="block text-[10px] text-[var(--ink-3)]">Chave de Acesso (44 dígitos)</span>
              <div className="mono break-all text-[10.5px] text-[var(--ink-2)]">{value.chaveAcesso}</div>
            </div>
          ) : null}
          {value.ocrText ? (
            <div>
              <span className="block text-[10px] text-[var(--ink-3)]">Texto extraído da nota</span>
              <pre className="mt-1 max-h-28 overflow-y-auto rounded-lg bg-[var(--surface-muted)] p-2 font-mono text-[10px] whitespace-pre-wrap text-[var(--ink-2)]">
                {value.ocrText}
              </pre>
            </div>
          ) : null}
          {onApplyFields ? (
            <button
              type="button"
              onClick={() =>
                onApplyFields({
                  nfNumero: value.nfNumero ?? '',
                  chaveAcesso: value.chaveAcesso ?? '',
                  emitCnpj: value.emitCnpj ?? '',
                  emitNome: value.emitNome ?? '',
                  dataEmissao: value.dataEmissao ?? '',
                  valorTotalCents: value.valorTotalCents ?? 0,
                  rawText: value.ocrText ?? '',
                })
              }
              className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--ink)] px-3 py-1 text-[11px] font-semibold text-white"
            >
              <Check className="h-3 w-3 text-[var(--accent-ink)]" /> Aplicar dados extraídos ao formulário
            </button>
          ) : null}
        </div>
      ) : (
        <p className="text-[11px] text-[var(--ink-3)]">
          Nenhuma nota anexada ainda. Envie um XML, PDF ou foto na aba ao lado para extrair os dados automaticamente.
        </p>
      )}
    </div>
  );
};
