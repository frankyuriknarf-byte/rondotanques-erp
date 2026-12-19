import React from 'react';
import { createPortal } from 'react-dom';
import { Download, Printer } from 'lucide-react';
import { Modal } from '../ui/Overlays.js';

export interface PrintDocumentPayload {
  title: string;
  subtitle?: string;
  filename?: string;
  html: string;
}

interface PrintPreviewModalProps {
  doc: PrintDocumentPayload | null;
  onClose: () => void;
}

const ALLOWED_TAGS = new Set([
  'div', 'section', 'header', 'footer', 'article', 'aside', 'main', 'nav',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'span', 'strong', 'em', 'b', 'i', 'u', 'small', 'br', 'hr',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'img', 'svg', 'g', 'path', 'rect', 'circle', 'line', 'polygon', 'polyline', 'text', 'tspan',
]);

const ALLOWED_ATTRS = new Set([
  'class', 'style', 'width', 'height', 'viewbox', 'preserveaspectratio', 'fill', 'fill-rule', 'clip-rule', 'opacity', 'shape-rendering',
  'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'd', 'x', 'x1', 'x2', 'y', 'y1', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'points',
  'transform', 'font-family', 'font-size', 'font-weight', 'letter-spacing', 'text-anchor',
  'colspan', 'rowspan', 'align', 'alt', 'src', 'role', 'aria-label', 'xmlns',
]);

function isSafeImgSrc(rawVal: string): boolean {
  const normalized = rawVal.replace(/[\s\u0000-\u001f]+/g, '').toLowerCase();
  return (
    normalized.startsWith('data:image/png;base64,') ||
    normalized.startsWith('data:image/jpeg;base64,') ||
    normalized.startsWith('https://')
  );
}

function isSafeStyleValue(rawVal: string): boolean {
  const low = rawVal.replace(/[\u0000-\u001f]+/g, '').toLowerCase();
  return (
    !low.includes('\\') &&
    !low.includes('expression(') &&
    !low.includes('javascript:') &&
    !low.includes('url(') &&
    !low.includes('@import')
  );
}

function escapeTitle(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeDocHtml(html: string): string {
  if (typeof DOMParser === 'undefined') {
    // Fail-closed quando DOMParser não está disponível: remove todas as tags mantendo texto seguro.
    return escapeTitle(html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
  }
  const parser = new DOMParser();
  const parsed = parser.parseFromString(html, 'text/html');
  const walk = (node: Element) => {
    for (const child of Array.from(node.children)) {
      const tag = child.tagName.toLowerCase();
      if (!ALLOWED_TAGS.has(tag)) {
        child.remove();
        continue;
      }
      for (const attr of Array.from(child.attributes)) {
        const name = attr.name.toLowerCase();
        if (name.startsWith('on') || !ALLOWED_ATTRS.has(name)) {
          child.removeAttribute(attr.name);
        } else if (name === 'src' && !isSafeImgSrc(attr.value)) {
          child.removeAttribute(attr.name);
        } else if (name === 'style' && !isSafeStyleValue(attr.value)) {
          child.removeAttribute(attr.name);
        }
      }
      walk(child);
    }
  };
  walk(parsed.body);
  return parsed.body.innerHTML;
}

export const PrintPreviewModal: React.FC<PrintPreviewModalProps> = ({ doc, onClose }) => {
  if (!doc) return null;

  const safeHtml = sanitizeDocHtml(doc.html);
  const safeFilename = (doc.filename || 'documento-rondotanques-adesivos').replace(/[^a-zA-Z0-9._-]/g, '-');

  const handleDownloadHtml = () => {
    const cspMeta = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: https:;">`;
    const fullDoc = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">${cspMeta}<title>${escapeTitle(doc.title)}</title><style>@page{size:A4 portrait;margin:10mm}body{font-family:'Poppins',system-ui,-apple-system,sans-serif;margin:0;padding:12px;color:#18181b;text-transform:uppercase;-webkit-print-color-adjust:exact;print-color-adjust:exact}*{text-transform:uppercase;-webkit-print-color-adjust:exact;print-color-adjust:exact}@media print{body{padding:0}.a4-doc-shell{min-height:277mm !important}.a4-watermark{position:fixed !important;inset:0 !important;transform:none !important;display:flex !important;align-items:center !important;justify-content:center !important}}</style></head><body>${safeHtml}</body></html>`;
    const blob = new Blob([fullDoc], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${safeFilename}.html`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handlePrintPdf = () => {
    const prevTitle = document.title;
    const pdfDocName = (doc.title || doc.filename || 'Documento Rondotanques').trim();
    document.title = pdfDocName;
    const restore = () => {
      document.title = prevTitle;
      window.removeEventListener('afterprint', restore);
    };
    window.addEventListener('afterprint', restore);
    try {
      window.print();
    } finally {
      window.setTimeout(restore, 1500);
    }
  };

  return (
    <>
      <Modal
        open={Boolean(doc)}
        onClose={onClose}
        title={doc.title}
        {...(doc.subtitle ? { subtitle: doc.subtitle } : {})}
        size="wide"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[var(--ink-3)]">
              Formato A4 pronto para impressão ou salvamento em PDF pelo navegador.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadHtml}
                className="pressable inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
              >
                <Download className="h-3.5 w-3.5" />
                Baixar HTML
              </button>
              <button
                type="button"
                onClick={onClose}
                className="pressable rounded-full border border-[var(--line)] px-4 py-2 text-xs font-medium text-[var(--ink-2)]"
              >
                Fechar
              </button>
              <button
                type="button"
                onClick={handlePrintPdf}
                className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--lime)] px-4 py-2 text-xs font-bold text-[var(--lime-ink)]"
              >
                <Printer className="h-3.5 w-3.5" />
                Imprimir / Salvar PDF
              </button>
            </div>
          </div>
        }
      >
        <div className="rounded-2xl border border-[var(--line)] bg-[#f1f3f6] p-4 sm:p-6">
          <div
            className="mx-auto max-w-[820px] rounded-xl border border-[var(--line)] bg-white p-6 text-[#111214] shadow-sm sm:p-8"
            dangerouslySetInnerHTML={{ __html: safeHtml }}
          />
        </div>
      </Modal>
      {typeof document !== 'undefined'
        ? createPortal(
            <div id="erp-print-sheet" dangerouslySetInnerHTML={{ __html: safeHtml }} />,
            document.body,
          )
        : null}
    </>
  );
};
