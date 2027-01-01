import React, { useEffect, useState } from 'react';
import { Download, ExternalLink, FileText } from 'lucide-react';
import { inferMimeFromExt, triggerAttachmentDownload } from '../../store/attachmentsStore.js';

export interface DocumentPreviewFrameProps {
  name: string;
  ext: string;
  dataUrl: string;
  className?: string;
}

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif']);

function dataUrlToBlob(dataUrl: string, fallbackMime: string): Blob | null {
  if (!dataUrl.startsWith('data:')) return null;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return null;

  const header = dataUrl.slice(5, commaIdx);
  const payload = dataUrl.slice(commaIdx + 1);
  const parts = header.split(';');
  const mime = parts[0]?.trim() || fallbackMime;
  const isBase64 = parts.slice(1).some((p) => p.trim().toLowerCase() === 'base64');

  try {
    if (isBase64) {
      const binary = atob(payload.replace(/\s+/g, ''));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new Blob([bytes], { type: mime });
    }
    return new Blob([decodeURIComponent(payload)], { type: mime });
  } catch {
    return null;
  }
}

/**
 * Pré-visualizador seguro de documentos via Blob URL (`object` + fallback `iframe` para PDF),
 * com ações diretas para abrir em nova aba e baixar (essencial para iOS Safari).
 */
export const DocumentPreviewFrame: React.FC<DocumentPreviewFrameProps> = ({
  name,
  ext,
  dataUrl,
  className = '',
}) => {
  const normExt = ext.trim().toLowerCase();
  const isPdf = normExt === 'pdf' || dataUrl.toLowerCase().startsWith('data:application/pdf');
  const isImage = !isPdf && IMAGE_EXTS.has(normExt);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    const fallbackMime = inferMimeFromExt(normExt);
    const blob = dataUrlToBlob(dataUrl, fallbackMime);
    if (!blob || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      setBlobUrl(null);
      return;
    }

    const objectUrl = URL.createObjectURL(blob);
    setBlobUrl(objectUrl);

    return () => {
      if (typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [dataUrl, normExt]);

  const handleOpenNewTab = () => {
    if (!blobUrl) return;
    window.open(blobUrl, '_blank', 'noopener,noreferrer');
  };

  const handleDownload = () => {
    triggerAttachmentDownload(name, blobUrl ?? dataUrl);
  };

  return (
    <div className={`space-y-2.5 ${className}`} data-testid="document-preview-frame">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-recessed)]/75 px-3 py-2 text-xs">
        <span className="min-w-0 flex-1 truncate font-medium text-[var(--ink-2)]">
          {isPdf
            ? 'No iPhone/Safari, se exibir apenas a 1ª página, abra em nova aba ou baixe o PDF.'
            : isImage
              ? 'Visualização segura da imagem.'
              : 'Pré-visualização direta indisponível para este formato.'}
        </span>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {blobUrl ? (
            <button
              type="button"
              onClick={handleOpenNewTab}
              className="pressable inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--surface)] px-3 text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--accent-soft)]"
            >
              <ExternalLink className="h-3.5 w-3.5 text-[var(--accent-text)]" />
              Abrir em nova aba
            </button>
          ) : null}
          <button
            type="button"
            onClick={handleDownload}
            className="pressable inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--ink)] px-3 text-[11px] font-semibold text-white"
          >
            <Download className="h-3.5 w-3.5" />
            {isPdf ? 'Baixar PDF' : 'Baixar'}
          </button>
        </div>
      </div>

      {isPdf ? (
        blobUrl ? (
          <object
            data={blobUrl}
            type="application/pdf"
            aria-label={name}
            className="h-[64dvh] w-full rounded-xl border border-[var(--line)] bg-white"
          >
            <iframe
              src={blobUrl}
              title={name}
              className="h-[64dvh] w-full rounded-xl border border-[var(--line)] bg-white"
            />
          </object>
        ) : (
          <div className="flex flex-col items-center justify-center rounded-xl border border-[var(--line)] bg-[var(--surface-recessed)] px-4 py-12 text-center text-xs text-[var(--ink-2)]">
            <FileText className="mb-2 h-8 w-8 text-[var(--ink-3)]" />
            <p className="font-medium text-[var(--ink)]">Não foi possível abrir o PDF inline neste navegador.</p>
            <p className="mt-1 text-[11px] text-[var(--ink-3)]">Use o botão &quot;Baixar PDF&quot; acima para abrir o arquivo completo.</p>
          </div>
        )
      ) : isImage ? (
        <div className="flex max-h-[64dvh] items-center justify-center overflow-auto rounded-xl bg-[var(--surface-recessed)] p-2">
          <img
            src={blobUrl ?? dataUrl}
            alt={name}
            className="max-h-[60dvh] w-auto rounded-lg object-contain"
          />
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-xl border border-[var(--line)] bg-[var(--surface-recessed)] px-4 py-12 text-center text-xs text-[var(--ink-2)]">
          <FileText className="mb-2 h-8 w-8 text-[var(--ink-3)]" />
          <p className="font-medium text-[var(--ink)]">{name}</p>
          <p className="mt-1 text-[11px] text-[var(--ink-3)]">
            Arquivo pronto para download seguro no dispositivo.
          </p>
        </div>
      )}
    </div>
  );
};
