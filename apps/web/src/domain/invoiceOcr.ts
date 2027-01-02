import { decodeAccessKey, parseNfeXml } from './fiscalXml.js';
import { parseMoneyToCents } from './money.js';

export const MAX_INVOICE_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

export type InvoiceSourceKind = 'xml' | 'pdf' | 'image';

export interface ValidateUploadInput {
  name: string;
  type: string;
  size: number;
  headerBytes?: Uint8Array;
}

export type ValidateUploadResult =
  | { ok: true; sourceKind: InvoiceSourceKind; safeMime: string }
  | { ok: false; error: string };

const BLOCKED_EXTENSIONS = /\.(svg|html?|xhtml|js|mjs|cjs|exe|bat|cmd|ps1|sh|php)$/i;

function matchesBytes(bytes: Uint8Array, prefix: readonly number[]): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (bytes[i] !== prefix[i]) return false;
  }
  return true;
}

/**
 * Valida extensão, MIME, tamanho e assinatura de bytes (magic bytes) de anexos de nota fiscal.
 * Rejeita SVG, HTML e scripts ativos para impedir XSS armazenado.
 */
export function validateInvoiceUpload(input: ValidateUploadInput): ValidateUploadResult {
  const name = input.name.trim();
  const lowerName = name.toLowerCase();
  const mime = input.type.trim().toLowerCase();

  if (!name || BLOCKED_EXTENSIONS.test(lowerName) || mime.includes('svg') || mime.includes('html') || mime.includes('javascript')) {
    return {
      ok: false,
      error: 'Formato não permitido por segurança. Envie XML, PDF, PNG, JPG ou WEBP.',
    };
  }
  if (!Number.isFinite(input.size) || input.size <= 0) {
    return { ok: false, error: 'Arquivo vazio ou inválido.' };
  }
  if (input.size > MAX_INVOICE_FILE_BYTES) {
    return { ok: false, error: 'Arquivo excede o limite máximo de 10 MB.' };
  }

  const hdr = input.headerBytes;

  if (lowerName.endsWith('.xml') || mime === 'application/xml' || mime === 'text/xml') {
    if (hdr && hdr.length > 0) {
      const sample = new TextDecoder('utf-8', { fatal: false }).decode(hdr.slice(0, 256)).trimStart();
      if (!sample.startsWith('<') || /<!(DOCTYPE|ENTITY)\b/i.test(sample)) {
        return { ok: false, error: 'Arquivo XML inválido ou bloqueado por diretiva de entidade externa.' };
      }
    }
    return { ok: true, sourceKind: 'xml', safeMime: 'application/xml' };
  }

  if (lowerName.endsWith('.pdf') || mime === 'application/pdf') {
    if (hdr && hdr.length >= 4 && !matchesBytes(hdr, [0x25, 0x50, 0x44, 0x46])) {
      return { ok: false, error: 'Assinatura binária não corresponde a um PDF válido.' };
    }
    return { ok: true, sourceKind: 'pdf', safeMime: 'application/pdf' };
  }

  if (lowerName.endsWith('.png') || mime === 'image/png') {
    if (hdr && hdr.length >= 4 && !matchesBytes(hdr, [0x89, 0x50, 0x4e, 0x47])) {
      return { ok: false, error: 'Assinatura binária não corresponde a uma imagem PNG válida.' };
    }
    return { ok: true, sourceKind: 'image', safeMime: 'image/png' };
  }

  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg') || mime === 'image/jpeg') {
    if (hdr && hdr.length >= 3 && !matchesBytes(hdr, [0xff, 0xd8, 0xff])) {
      return { ok: false, error: 'Assinatura binária não corresponde a uma imagem JPG válida.' };
    }
    return { ok: true, sourceKind: 'image', safeMime: 'image/jpeg' };
  }

  if (lowerName.endsWith('.webp') || mime === 'image/webp') {
    if (hdr && hdr.length >= 12) {
      const isRiff = matchesBytes(hdr, [0x52, 0x49, 0x46, 0x46]);
      const isWebp = hdr[8] === 0x57 && hdr[9] === 0x45 && hdr[10] === 0x42 && hdr[11] === 0x50;
      if (!isRiff || !isWebp) {
        return { ok: false, error: 'Assinatura binária não corresponde a uma imagem WEBP válida.' };
      }
    }
    return { ok: true, sourceKind: 'image', safeMime: 'image/webp' };
  }

  return {
    ok: false,
    error: 'Formato não suportado. Utilize XML, PDF, PNG, JPG ou WEBP.',
  };
}

export interface ParsedInvoiceOcrFields {
  nfNumero: string;
  chaveAcesso: string;
  emitCnpj: string;
  emitNome: string;
  dataEmissao: string;
  valorTotalCents: number;
  rawText: string;
}

/**
 * Extrai campos-chave de NF-e/NFS-e/DANFE a partir de texto livre (PDF ou OCR óptico).
 */
export function parseBrazilianInvoiceText(rawInput: string): ParsedInvoiceOcrFields {
  const cleanText = rawInput.replace(/\u0000/g, '').replace(/\r\n/g, '\n').trim();
  const compactDigits = cleanText.replace(/[^\d]/g, ' ');

  // 1. Chave de acesso 44 dígitos (prioriza Mod-11 válido; mantém candidato isolado de 44 dígitos como fallback OCR)
  let chaveAcesso = '';
  let fallbackKey = '';
  let decodedKey: ReturnType<typeof decodeAccessKey> = null;
  const keyMatches = cleanText.matchAll(/(?<!\d)(?:\d{4}[\s.-]?){11}(?!\d)/g);
  for (const m of keyMatches) {
    const candidate = m[0].replace(/\D/g, '');
    if (candidate.length === 44) {
      if (!fallbackKey) fallbackKey = candidate;
      const dec = decodeAccessKey(candidate);
      if (dec?.ok) {
        chaveAcesso = candidate;
        decodedKey = dec;
        break;
      }
    }
  }
  if (!chaveAcesso && fallbackKey) {
    chaveAcesso = fallbackKey;
  }

  // 2. Número da Nota Fiscal
  let nfNumero = decodedKey?.ok ? decodedKey.numero : '';
  if (!nfNumero) {
    const nfMatch = cleanText.match(
      /(?:NF-?e|NOTA\s+FISCAL|N[º°o.]\s*|NUMERO\s*[:.]?)\s*[:.]?\s*0*([0-9][0-9.]{1,11})/i,
    );
    if (nfMatch?.[1]) {
      nfNumero = nfMatch[1].replace(/\D/g, '').replace(/^0+/, '') || nfMatch[1].replace(/\D/g, '');
    }
  }

  // 3. CNPJ Emitente
  let emitCnpj = decodedKey?.ok ? decodedKey.cnpj : '';
  if (!emitCnpj) {
    const cnpjMatch = cleanText.match(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/);
    if (cnpjMatch) {
      emitCnpj = cnpjMatch[0].replace(/\D/g, '');
    }
  }

  // 4. Data de Emissão (DD/MM/YYYY -> YYYY-MM-DD)
  let dataEmissao = '';
  const dateMatch =
    cleanText.match(/(?:EMISS[ÃA]O|DATA)\s*[:.]?\s*(\d{2})\/(\d{2})\/(\d{4})/i) ??
    cleanText.match(/\b(\d{2})\/(\d{2})\/(20\d{2})\b/);
  if (dateMatch?.[1] && dateMatch[2] && dateMatch[3]) {
    dataEmissao = `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`;
  }

  // 5. Valor Total da Nota
  let valorTotalCents = 0;
  const totalMatch =
    cleanText.match(
      /(?:VALOR\s+TOTAL\s+DA\s+NOTA|V\.?\s*TOTAL\s+NOTA|TOTAL\s+DA\s+NF|VALOR\s+TOTAL)\s*[:.]?\s*(?:R\$\s*)?([0-9.]+,[0-9]{2})/i,
    ) ?? cleanText.match(/R\$\s*([0-9.]+,[0-9]{2})/i);
  if (totalMatch?.[1]) {
    valorTotalCents = parseMoneyToCents(totalMatch[1]);
  }

  // 6. Nome do emitente (heurística simples na primeira linha longa ou após RAZÃO SOCIAL)
  let emitNome = '';
  const razaoMatch = cleanText.match(/(?:RAZ[ÃA]O\s+SOCIAL|EMITENTE)\s*[:.]?\s*([^\n]{3,80})/i);
  if (razaoMatch?.[1]) {
    emitNome = razaoMatch[1].trim();
  } else if (compactDigits.length > 0) {
    const firstNonEmpty = cleanText
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.length >= 6 && !/^DANFE\b/i.test(l) && !/^\d+$/.test(l));
    if (firstNonEmpty) {
      emitNome = firstNonEmpty.slice(0, 80);
    }
  }

  return {
    nfNumero,
    chaveAcesso,
    emitCnpj,
    emitNome,
    dataEmissao,
    valorTotalCents,
    rawText: cleanText.slice(0, 8000),
  };
}

function resolveLocalOcrBase(): string {
  const base = import.meta.env.BASE_URL || '/';
  return base.endsWith('/') ? `${base}ocr` : `${base}/ocr`;
}

async function runLocalTesseractOcr(imageSource: Blob | HTMLCanvasElement): Promise<string> {
  const { createWorker } = await import('tesseract.js');
  const ocrBase = resolveLocalOcrBase();
  const worker = await createWorker('por', 1, {
    workerPath: `${ocrBase}/worker.min.js`,
    corePath: ocrBase,
    langPath: ocrBase,
    gzip: false,
  });
  try {
    const result = await worker.recognize(imageSource);
    return result.data.text || '';
  } finally {
    await worker.terminate();
  }
}

async function extractPdfTextAndOptionalOcr(buffer: ArrayBuffer): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  const ocrBase = resolveLocalOcrBase();
  pdfjs.GlobalWorkerOptions.workerSrc = `${ocrBase}/pdf.worker.min.mjs`;

  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;
  try {
    const maxPages = Math.min(pdf.numPages, 3);
    const chunks: string[] = [];

    for (let p = 1; p <= maxPages; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const pageText = content.items
        .map((item) => ('str' in item && typeof item.str === 'string' ? item.str : ''))
        .join(' ')
        .trim();
      if (pageText) chunks.push(pageText);
    }

    const combined = chunks.join('\n').trim();
    if (combined.length >= 20) {
      return combined;
    }

    // PDF escaneado sem camada de texto -> renderiza 1ª página em canvas limitado e executa OCR local
    if (typeof document !== 'undefined' && pdf.numPages >= 1) {
      const page1 = await pdf.getPage(1);
      const baseViewport = page1.getViewport({ scale: 1 });
      const maxDim = Math.max(baseViewport.width, baseViewport.height, 1);
      const safeScale = Math.min(1.8, 2400 / maxDim);
      const viewport = page1.getViewport({ scale: safeScale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(2400, Math.ceil(viewport.width));
      canvas.height = Math.min(2400, Math.ceil(viewport.height));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        await page1.render({ canvas, canvasContext: ctx, viewport }).promise;
        return await runLocalTesseractOcr(canvas);
      }
    }
    return combined;
  } finally {
    await loadingTask.destroy();
  }
}

export type ExtractInvoiceResult =
  | {
      ok: true;
      sourceKind: InvoiceSourceKind;
      safeMime: string;
      fields: ParsedInvoiceOcrFields;
      ocrWarning?: string;
    }
  | { ok: false; error: string };

/**
 * Pipeline unificado de leitura de Nota Fiscal (XML, PDF nativo/escaneado, PNG, JPG, WEBP)
 * 100% autônomo com assets locais em /ocr/ (pronto para deploy em VPS sem CDN).
 */
export async function extractInvoiceDataFromFile(file: File): Promise<ExtractInvoiceResult> {
  const preCheck = validateInvoiceUpload({
    name: file.name,
    type: file.type,
    size: file.size,
  });
  if (!preCheck.ok) return preCheck;

  const headerSlice = await file.slice(0, 256).arrayBuffer();
  const headerBytes = new Uint8Array(headerSlice);
  const check = validateInvoiceUpload({
    name: file.name,
    type: file.type,
    size: file.size,
    headerBytes,
  });
  if (!check.ok) return check;

  const arrayBuffer = await file.arrayBuffer();

  if (check.sourceKind === 'xml') {
    const xmlText = new TextDecoder('utf-8').decode(arrayBuffer);
    if (/<!(DOCTYPE|ENTITY)\b/i.test(xmlText)) {
      return { ok: false, error: 'Arquivo XML bloqueado por diretiva de entidade externa.' };
    }
    const parsed = parseNfeXml(xmlText);
    if (!parsed) {
      return { ok: false, error: 'Não foi possível interpretar o XML da nota fiscal.' };
    }
    return {
      ok: true,
      sourceKind: 'xml',
      safeMime: check.safeMime,
      fields: {
        nfNumero: parsed.numero,
        chaveAcesso: parsed.chave,
        emitCnpj: parsed.emitCnpj,
        emitNome: parsed.emitNome,
        dataEmissao: parsed.emissao,
        valorTotalCents: parsed.valorCents,
        rawText: `XML ${parsed.modelo} Nº ${parsed.numero} · Série ${parsed.serie} · Emitente: ${parsed.emitNome} (${parsed.emitCnpj}) · Chave: ${parsed.chave}`,
      },
    };
  }

  if (check.sourceKind === 'pdf') {
    try {
      const text = await extractPdfTextAndOptionalOcr(arrayBuffer);
      return {
        ok: true,
        sourceKind: 'pdf',
        safeMime: check.safeMime,
        fields: parseBrazilianInvoiceText(text),
      };
    } catch {
      const warning = 'PDF anexado. Leitura automática indisponível — preencha ou confirme os campos manualmente.';
      return {
        ok: true,
        sourceKind: 'pdf',
        safeMime: check.safeMime,
        ocrWarning: warning,
        fields: {
          nfNumero: '',
          chaveAcesso: '',
          emitCnpj: '',
          emitNome: '',
          dataEmissao: '',
          valorTotalCents: 0,
          rawText: warning,
        },
      };
    }
  }

  try {
    const text = await runLocalTesseractOcr(file);
    return {
      ok: true,
      sourceKind: 'image',
      safeMime: check.safeMime,
      fields: parseBrazilianInvoiceText(text),
    };
  } catch {
    const warning = 'Imagem anexada. OCR local indisponível neste ambiente — confirme os dados manualmente.';
    return {
      ok: true,
      sourceKind: 'image',
      safeMime: check.safeMime,
      ocrWarning: warning,
      fields: {
        nfNumero: '',
        chaveAcesso: '',
        emitCnpj: '',
        emitNome: '',
        dataEmissao: '',
        valorTotalCents: 0,
        rawText: warning,
      },
    };
  }
}
