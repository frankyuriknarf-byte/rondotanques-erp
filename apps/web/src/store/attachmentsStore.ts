import { uid } from '../domain/dates.js';
import type { OrderAttachment } from '../domain/types.js';

const IDB_NAME = 'franciele_erp_files_v1';
const IDB_STORE = 'files';
const MAX_FILE_BYTES = 15 * 1024 * 1024;

const ALLOWED_EXTENSIONS = new Set([
  // Artes e projetos gráficos
  'cdr',
  'ai',
  'eps',
  'psd',
  'zip',
  // Imagens seguras
  'jpg',
  'jpeg',
  'png',
  'avif',
  'webp',
  'gif',
  // Documentos empresariais e planilhas
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'csv',
  'txt',
  'odt',
  'ods',
  'rtf',
  // Fiscal
  'xml',
]);

export const DOCUMENT_ACCEPT_ATTR =
  '.pdf,.xml,.jpg,.jpeg,.png,.webp,.avif,.gif,.doc,.docx,.xls,.xlsx,.csv,.txt,.odt,.ods,.rtf,.cdr,.ai,.eps,.psd,.zip';

export type VaultDocCategory =
  | 'contrato'
  | 'fiscal'
  | 'arte'
  | 'comprovante'
  | 'certidao'
  | 'outro';

export type VaultLinkType = 'geral' | 'pedido' | 'cliente' | 'veiculo';

export interface VaultDocumentRecord {
  id: string;
  nome: string;
  ext: string;
  mime: string;
  tamanho: number;
  categoria: VaultDocCategory;
  vinculoTipo: VaultLinkType;
  vinculoId?: string;
  vinculoLabel?: string;
  observacao?: string;
  ts: number;
  user: string;
}

const VAULT_STORAGE_NAME = 'rtq_docs_vault_v1';

export function loadVaultDocuments(): VaultDocumentRecord[] {
  try {
    const raw = localStorage.getItem(VAULT_STORAGE_NAME);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as VaultDocumentRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveVaultDocuments(docs: readonly VaultDocumentRecord[]): void {
  try {
    localStorage.setItem(VAULT_STORAGE_NAME, JSON.stringify(docs));
  } catch {
    // Armazenamento de metadados indisponível
  }
}

export function inferMimeFromExt(ext: string, rawType = ''): string {
  if (rawType) return rawType;
  const map: Record<string, string> = {
    cdr: 'application/vnd.corel-draw',
    ai: 'application/postscript',
    eps: 'application/postscript',
    psd: 'image/vnd.adobe.photoshop',
    zip: 'application/zip',
    pdf: 'application/pdf',
    xml: 'application/xml',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    csv: 'text/csv',
    txt: 'text/plain',
    odt: 'application/vnd.oasis.opendocument.text',
    ods: 'application/vnd.oasis.opendocument.spreadsheet',
    rtf: 'application/rtf',
  };
  return map[ext] ?? 'application/octet-stream';
}

const COMPRESSIBLE_IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'avif', 'webp']);

const memoryFallback = new Map<string, string>();
const MAX_MEMORY_ENTRIES = 24;

function extractExt(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(idx + 1).toLowerCase() : '';
}

export function isSupportedAttachmentName(name: string): boolean {
  return ALLOWED_EXTENSIONS.has(extractExt(name));
}

function setBoundedFallback(id: string, dataUrl: string): void {
  if (memoryFallback.size >= MAX_MEMORY_ENTRIES) {
    const oldest = memoryFallback.keys().next().value;
    if (oldest) memoryFallback.delete(oldest);
  }
  memoryFallback.set(id, dataUrl);
}

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveAttachmentPayload(id: string, dataUrl: string): Promise<boolean> {
  const db = await openIdb();
  if (!db) {
    setBoundedFallback(id, dataUrl);
    return true;
  }
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(dataUrl, id);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function loadAttachmentPayload(id: string): Promise<string | null> {
  const cached = memoryFallback.get(id);
  if (cached) return cached;
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(id);
      req.onsuccess = () => {
        const result = typeof req.result === 'string' ? req.result : null;
        db.close();
        resolve(result);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
      tx.onabort = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function deleteAttachmentPayload(id: string): Promise<void> {
  memoryFallback.delete(id);
  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Falha ao ler arquivo em base64'));
      }
    };
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo selecionado'));
    reader.readAsDataURL(file);
  });
}

async function compressImageDataUrl(rawUrl: string): Promise<string> {
  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    return rawUrl;
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (url: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(url);
    };
    const timer = window.setTimeout(() => finish(rawUrl), 1500);
    const img = new Image();
    img.onload = () => {
      try {
        const maxSide = 1600;
        const scale = img.width > maxSide || img.height > maxSide
          ? Math.min(maxSide / img.width, maxSide / img.height)
          : 1;
        const targetW = Math.max(1, Math.round(img.width * scale));
        const targetH = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(rawUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const compressed = canvas.toDataURL('image/webp', 0.84);
        finish(compressed.length > 0 && compressed.length < rawUrl.length ? compressed : rawUrl);
      } catch {
        finish(rawUrl);
      }
    };
    img.onerror = () => finish(rawUrl);
    img.src = rawUrl;
  });
}

export async function prepareOrderAttachment(
  file: File,
  user: string,
): Promise<{ ok: true; meta: OrderAttachment; dataUrl: string } | { ok: false; error: string }> {
  if (!isSupportedAttachmentName(file.name)) {
    return {
      ok: false,
      error: `Formato não suportado (${file.name}). Envie PDF, XML, imagem, Office/planilha, texto, arte (.cdr/.ai/.eps/.psd) ou .zip.`,
    };
  }
  if (file.size > MAX_FILE_BYTES) {
    return {
      ok: false,
      error: `Arquivo "${file.name}" excede o limite de 15 MB por anexo.`,
    };
  }

  try {
    const ext = extractExt(file.name);
    const rawUrl = await readFileAsDataUrl(file);
    const dataUrl = COMPRESSIBLE_IMAGE_EXTS.has(ext) ? await compressImageDataUrl(rawUrl) : rawUrl;
    const wasConvertedToWebp =
      COMPRESSIBLE_IMAGE_EXTS.has(ext) && dataUrl.startsWith('data:image/webp') && ext !== 'webp';
    const mime = wasConvertedToWebp ? 'image/webp' : inferMimeFromExt(ext, file.type);
    const finalExt = wasConvertedToWebp ? 'webp' : ext;
    const finalSize = wasConvertedToWebp ? Math.round((dataUrl.length * 3) / 4) : file.size;

    const categoria: OrderAttachment['categoria'] =
      ext === 'cdr' || ext === 'ai' || ext === 'eps' || ext === 'psd'
        ? 'arte'
        : ext === 'xml'
          ? 'xml'
          : COMPRESSIBLE_IMAGE_EXTS.has(ext) || ext === 'gif'
            ? 'foto'
            : 'documento';

    const meta: OrderAttachment = {
      id: `att_${uid()}`,
      nome: file.name,
      ext: finalExt,
      tipo: mime,
      tamanho: finalSize,
      categoria,
      ts: Date.now(),
      user,
    };
    return { ok: true, meta, dataUrl };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : `Falha ao anexar "${file.name}"`,
    };
  }
}

export function triggerAttachmentDownload(name: string, dataUrl: string): void {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
