import { parseMoneyToCents } from './money.js';

export interface DecodedAccessKey {
  tam: 44 | 50;
  ok: boolean;
  chave: string;
  ufCode: string;
  uf: string;
  sefinPortalUrl: string;
  cnpj: string;
  modelo: string;
  serie?: string;
  numero: string;
  aamm: string;
}

const UF_BY_CODE: Record<string, string> = {
  '11': 'RO', '12': 'AC', '13': 'AM', '14': 'RR', '15': 'PA', '16': 'AP', '17': 'TO',
  '21': 'MA', '22': 'PI', '23': 'CE', '24': 'RN', '25': 'PB', '26': 'PE', '27': 'AL', '28': 'SE', '29': 'BA',
  '31': 'MG', '32': 'ES', '33': 'RJ', '35': 'SP',
  '41': 'PR', '42': 'SC', '43': 'RS',
  '50': 'MS', '51': 'MT', '52': 'GO', '53': 'DF',
};

function portalUrlForUf(uf: string): string {
  if (uf === 'RO') return 'https://www.sefin.ro.gov.br/';
  return 'https://www.nfe.fazenda.gov.br/portal/consultaRecaptcha.aspx';
}

export interface ParsedXmlFiscal {
  modelo: string;
  numero: string;
  serie: string;
  chave: string;
  emissao: string;
  valorCents: number;
  emitCnpj: string;
  emitNome: string;
  tomDoc: string;
  tomNome: string;
  protocolo: string;
}

const digitsOnly = (s: string): string => s.replace(/\D/g, '');

function mod11Dv(digits: string): number {
  let sum = 0;
  let weight = 2;
  for (let i = digits.length - 1; i >= 0; i--) {
    sum += Number(digits[i] ?? '0') * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const rem = sum % 11;
  return rem < 2 ? 0 : 11 - rem;
}

export function decodeAccessKey(raw: string): DecodedAccessKey | null {
  const c = digitsOnly(raw);
  if (c.length === 44) {
    const mod = c.slice(20, 22);
    const ufCode = c.slice(0, 2);
    const uf = UF_BY_CODE[ufCode] ?? 'BR';
    return {
      tam: 44,
      ok: mod11Dv(c.slice(0, 43)) === Number(c[43] ?? '-1'),
      chave: c,
      ufCode,
      uf,
      sefinPortalUrl: portalUrlForUf(uf),
      cnpj: c.slice(6, 20),
      modelo: mod === '65' ? 'NFC-e' : mod === '55' ? 'NF-e' : `Modelo ${mod}`,
      serie: String(Number(c.slice(22, 25))),
      numero: String(Number(c.slice(25, 34))),
      aamm: c.slice(2, 6),
    };
  }
  if (c.length === 50) {
    const ufCode = c.slice(0, 2);
    const uf = UF_BY_CODE[ufCode] ?? 'BR';
    return {
      tam: 50,
      ok: mod11Dv(c.slice(0, 49)) === Number(c[49] ?? '-1'),
      chave: c,
      ufCode,
      uf,
      sefinPortalUrl: portalUrlForUf(uf),
      cnpj: c.slice(9, 23),
      modelo: 'NFS-e',
      numero: String(Number(c.slice(23, 36))),
      aamm: c.slice(36, 40),
    };
  }
  return null;
}

function firstTagText(root: ParentNode, tag: string): string {
  if ('getElementsByTagName' in root) {
    const list = (root as Document | Element).getElementsByTagName(tag);
    return list[0]?.textContent.trim() ?? '';
  }
  return '';
}

export function parseNfeXml(xmlText: string): ParsedXmlFiscal | null {
  if (typeof DOMParser === 'undefined') return null;
  if (!xmlText || xmlText.length > 2_000_000 || /<!(DOCTYPE|ENTITY)\b/i.test(xmlText)) {
    return null;
  }
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) return null;

  const infNFe = doc.getElementsByTagName('infNFe')[0];
  const emitEl = doc.getElementsByTagName('emit')[0] ?? doc.getElementsByTagName('prest')[0];
  const destEl = doc.getElementsByTagName('dest')[0] ?? doc.getElementsByTagName('toma')[0];
  const rawId = infNFe?.getAttribute('Id') ?? '';
  const chFromAttr = digitsOnly(rawId);
  const chFromTag = digitsOnly(firstTagText(doc, 'chNFe') || firstTagText(doc, 'chave'));
  const chave = chFromTag.length >= 44 ? chFromTag : chFromAttr;

  const modNum = firstTagText(doc, 'mod');
  const modelo = modNum === '65' ? 'NFC-e' : modNum === '55' ? 'NF-e' : 'NFS-e';
  const numero = firstTagText(doc, 'nNF') || firstTagText(doc, 'Numero') || firstTagText(doc, 'nDFSe');
  const serie = firstTagText(doc, 'serie') || firstTagText(doc, 'Serie');
  const dhEmi = firstTagText(doc, 'dhEmi') || firstTagText(doc, 'dEmi') || firstTagText(doc, 'DataEmissao');
  const emissao = dhEmi ? dhEmi.slice(0, 10) : '';
  const valorText =
    firstTagText(doc, 'vNF') ||
    firstTagText(doc, 'vServ') ||
    firstTagText(doc, 'ValorServicos') ||
    firstTagText(doc, 'vLiq');

  const emitCnpj = digitsOnly(emitEl ? firstTagText(emitEl, 'CNPJ') || firstTagText(emitEl, 'CPF') : '');
  const emitNome = emitEl ? firstTagText(emitEl, 'xNome') || firstTagText(emitEl, 'RazaoSocial') : '';
  const tomDoc = digitsOnly(destEl ? firstTagText(destEl, 'CNPJ') || firstTagText(destEl, 'CPF') : '');
  const tomNome = destEl ? firstTagText(destEl, 'xNome') || firstTagText(destEl, 'RazaoSocial') : '';
  const protocolo = firstTagText(doc, 'nProt') || firstTagText(doc, 'CodigoVerificacao');

  if (!numero && !chave) return null;

  return {
    modelo,
    numero,
    serie,
    chave,
    emissao,
    valorCents: parseMoneyToCents(valorText),
    emitCnpj,
    emitNome,
    tomDoc,
    tomNome,
    protocolo,
  };
}
