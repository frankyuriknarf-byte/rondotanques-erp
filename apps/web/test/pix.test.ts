import { describe, expect, it } from 'vitest';
import { EMPRESA_PAGAMENTO } from '../src/domain/constants.js';
import { buildClientStatementHtml, buildProposalHtml } from '../src/domain/documents.js';
import {
  buildCompanyServicePix,
  buildPixBrCode,
  computeCrc16Ccitt,
  normalizePixKey,
  renderPixQrSvg,
  resolveCompanyPaymentProfile,
  sanitizeEmvAscii,
  sanitizeMerchantCity,
  sanitizePixTxid,
  verifyPixBrCode,
} from '../src/domain/pix.js';
import { createBlankDb, seedDemoDb } from '../src/domain/seed.js';
import { STORAGE_KEY, loadInitialDb } from '../src/store/persistence.js';

describe('Pix BR Code, QR SVG e integração Sicoob Credisul', () => {
  it('resolve perfil bancário oficial Sicoob Credisul / Franciele com fallback seguro', () => {
    const db = createBlankDb();
    const resolved = resolveCompanyPaymentProfile(db.config);
    expect(resolved.banco).toBe('Sicoob Credisul');
    expect(resolved.agencia).toBe('3325');
    expect(resolved.conta).toBe('230.626-3');
    expect(resolved.pixChave).toBe('54.539.323/0001-87');
    expect(resolved.pixTitular).toBe('54.539.323 FRANCIELE JACQUELINE MACHADO FERNANDES FEITOSA');
    expect(resolved.merchantName).toBe('Rondotanques Adesivos');
    expect(EMPRESA_PAGAMENTO.pixChave).toBe('54.539.323/0001-87');

    const fallback = resolveCompanyPaymentProfile({
      empresa: '',
      cidade: '',
      banco: '',
      agencia: '',
      conta: '',
      pixChave: '',
      pixTitular: '',
    });
    expect(fallback.banco).toBe('Sicoob Credisul');
    expect(fallback.pixChave).toBe('54.539.323/0001-87');
  });

  it('normaliza chaves Pix (CNPJ, CPF, EVP, e-mail, telefone) e rejeita inválidas', () => {
    expect(normalizePixKey('54.539.323/0001-87')).toEqual({
      ok: true,
      normalized: '54539323000187',
      kind: 'cnpj',
    });
    expect(normalizePixKey('111.444.777-35')).toEqual({
      ok: true,
      normalized: '11144477735',
      kind: 'cpf',
    });
    expect(normalizePixKey('550E8400-E29B-41D4-A716-446655440000')).toEqual({
      ok: true,
      normalized: '550e8400-e29b-41d4-a716-446655440000',
      kind: 'evp',
    });
    expect(normalizePixKey('  Fran@Empresa.COM  ')).toEqual({
      ok: true,
      normalized: 'fran@empresa.com',
      kind: 'email',
    });
    expect(normalizePixKey('(69) 98482-7767')).toEqual({
      ok: true,
      normalized: '+5569984827767',
      kind: 'telefone',
    });
    expect(normalizePixKey('+5569984827767')).toEqual({
      ok: true,
      normalized: '+5569984827767',
      kind: 'telefone',
    });
    expect(normalizePixKey('')).toEqual({ ok: false, error: 'Chave Pix não informada.' });
    expect(normalizePixKey('email-invalido@')).toEqual({
      ok: false,
      error: 'E-mail de chave Pix inválido ou excede 77 caracteres.',
    });
    expect(normalizePixKey('+12')).toEqual({ ok: false, error: 'Telefone de chave Pix inválido.' });
    expect(normalizePixKey('111.444.777-36').ok).toBe(false);
    expect(normalizePixKey('54.539.323/0001-88').ok).toBe(false);
    expect(normalizePixKey('joão@empresa.com').ok).toBe(false);
    expect(normalizePixKey(`${'a'.repeat(73)}@b.com`).ok).toBe(false);
    expect(normalizePixKey('K'.repeat(80)).ok).toBe(false);
    expect(normalizePixKey('CHAVE-LIVRE-01')).toEqual({ ok: true, normalized: 'CHAVE-LIVRE-01', kind: 'chave' });
  });

  it('sanitiza textos EMV, cidades com hífen/UF, TXIDs e calcula CRC-16/CCITT-FALSE', () => {
    expect(sanitizeEmvAscii('Sinalização & Ação Térmica', 25)).toBe('SINALIZACAO & ACAO TERMIC');
    expect(sanitizeMerchantCity('Vilhena/RO')).toBe('VILHENA');
    expect(sanitizeMerchantCity('Ji-Paraná/RO')).toBe('JI-PARANA');
    expect(sanitizeMerchantCity('São José - SP')).toBe('SAO JOSE');
    expect(sanitizeMerchantCity('')).toBe('VILHENA');
    expect(sanitizePixTxid('OV-2612/0001')).toBe('OV26120001');
    expect(sanitizePixTxid('---')).toBe('***');

    // Vetor padrão CCITT-FALSE ("123456789" -> 0x29B1)
    expect(computeCrc16Ccitt('123456789')).toBe('29B1');
  });

  it('gera BR Code estático válido com valor do serviço, valida e renderiza QR SVG', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Sistema');

    const { profile, payload } = buildCompanyServicePix(db.config, {
      amountCents: 45_000,
      txid: 'OV-2612-0001',
      description: 'Kit refletivo completo caminhão tanque com faixa adicional longa para testar limite',
    });

    expect(profile.banco).toBe('Sicoob Credisul');
    expect(payload.ok).toBe(true);
    if (!payload.ok) return;

    expect(payload.normalizedKey).toBe('54539323000187');
    expect(payload.amountStr).toBe('450.00');
    expect(payload.txid).toBe('OV26120001');
    expect(payload.merchantCity).toBe('VILHENA');
    expect(payload.brCode).toContain('br.gov.bcb.pix');
    expect(payload.brCode).toContain('54539323000187');
    expect(payload.brCode).toContain('5406450.00');

    const check = verifyPixBrCode(payload.brCode);
    expect(check.valid).toBe(true);
    expect(check.pixKey).toBe('54539323000187');
    expect(check.amountStr).toBe('450.00');
    expect(check.txid).toBe('OV26120001');
    expect(check.crcActual).toBe(check.crcExpected);

    // Sem valor (QR livre)
    const freeRes = buildPixBrCode({
      pixKey: '54.539.323/0001-87',
      merchantName: '',
      merchantCity: 'Vilhena/RO',
    });
    expect(freeRes.ok).toBe(true);
    if (freeRes.ok) {
      expect(freeRes.amountStr).toBeNull();
      expect(freeRes.txid).toBe('***');
      expect(verifyPixBrCode(freeRes.brCode).valid).toBe(true);
    }

    // Erros de validação e parsing EMV (>= 24 chars para atingir parseEmvTlvs)
    expect(buildPixBrCode({ pixKey: '', merchantName: 'X', merchantCity: 'Vilhena' }).ok).toBe(false);
    expect(
      buildPixBrCode({ pixKey: '54.539.323/0001-87', merchantName: 'X', merchantCity: 'Vilhena', amountCents: Number.NaN }).ok,
    ).toBe(false);
    expect(
      buildPixBrCode({ pixKey: '54.539.323/0001-87', merchantName: 'X', merchantCity: 'Vilhena', amountCents: 1_500_000_000 }).ok,
    ).toBe(false);

    const tampered = `${payload.brCode.slice(0, -1)}0`;
    expect(verifyPixBrCode(tampered).valid).toBe(false);
    expect(verifyPixBrCode('0002').valid).toBe(false);
    const badLenRes = verifyPixBrCode('00XX015204000053039865802BR63040000');
    expect(badLenRes.valid).toBe(false);
    expect(badLenRes.error).toContain('Tamanho inválido');
    const truncRes = verifyPixBrCode('0002015204000053039865802BR990663040000');
    expect(truncRes.valid).toBe(false);
    expect(truncRes.error).toContain('truncado');
    const overflowRes = verifyPixBrCode('0002015204000053039865899BR63040000');
    expect(overflowRes.valid).toBe(false);
    expect(overflowRes.error).toContain('Comprimento excedido');
    // Tag 59 ausente mesmo com CRC recalculado deve ser rejeitada
    const noCityBase = '00020126360014br.gov.bcb.pix0114545393230001875204000053039865802BR62070503***6304';
    expect(verifyPixBrCode(`${noCityBase}${computeCrc16Ccitt(noCityBase)}`).valid).toBe(false);

    // QR Code SVG vetorial com escape XML completo
    const svg = renderPixQrSvg(payload.brCode, { sizePx: 140, margin: 2, label: 'Pix "R & A" <Teste>' });
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg).toContain('Pix &quot;R &amp; A&quot; &lt;Teste&gt;');
    expect(svg).toContain('<rect ');
    expect(svg).toContain('<path d="M');
    expect(svg).toContain('width="140"');
  });

  it('injeta QR Code Pix com valor do serviço na Proposta e Extrato A4 e migra snapshot sem dados bancários', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Sistema');
    const order = db.pedidos[0];
    const client = db.clientes[0];
    expect(order && client).toBeTruthy();
    if (!order || !client) return;

    const proposalHtml = buildProposalHtml(db, order.id, 'Franciele');
    expect(proposalHtml).toContain('DADOS BANCÁRIOS E PAGAMENTO VIA PIX');
    expect(proposalHtml).toContain('Sicoob Credisul');
    expect(proposalHtml).toContain('3325');
    expect(proposalHtml).toContain('230.626-3');
    expect(proposalHtml).toContain('54.539.323/0001-87');
    expect(proposalHtml).toContain('Franciele');
    expect(proposalHtml).toContain('Pix Copia e Cola:');
    expect(proposalHtml).toContain('<svg ');

    // Fallback quando chave Pix está inválida no HTML A4
    const brokenDb = createBlankDb();
    seedDemoDb(brokenDb, 'Sistema');
    brokenDb.config.pixChave = 'email@invalido@x';
    const order2 = brokenDb.pedidos[0];
    if (order2) {
      const fallbackHtml = buildProposalHtml(brokenDb, order2.id, 'Franciele');
      expect(fallbackHtml).toContain('Sicoob Credisul');
    }

    const statementHtml = buildClientStatementHtml(db, client.id, 'Franciele');
    expect(statementHtml).toContain('EXTRATO DO CLIENTE');
    if (db.financeiro.some((f) => f.clienteId === client.id && !f.pago && !f.cancelado)) {
      expect(statementHtml).toContain('PAGAMENTO VIA PIX — SALDO EM ABERTO');
    }

    // Backfill de snapshot salvo sem dados bancários ainda
    const oldSnapshot = createBlankDb();
    seedDemoDb(oldSnapshot, 'Sistema');
    delete oldSnapshot.config.banco;
    delete oldSnapshot.config.agencia;
    delete oldSnapshot.config.conta;
    delete oldSnapshot.config.pixChave;
    delete oldSnapshot.config.pixTitular;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(oldSnapshot));
    const loaded = loadInitialDb();
    expect(loaded.config.banco).toBe('Sicoob Credisul');
    expect(loaded.config.agencia).toBe('3325');
    expect(loaded.config.conta).toBe('230.626-3');
    expect(loaded.config.pixChave).toBe('54.539.323/0001-87');
    expect(loaded.config.pixTitular).toBe('54.539.323 FRANCIELE JACQUELINE MACHADO FERNANDES FEITOSA');
    localStorage.clear();
  });
});
