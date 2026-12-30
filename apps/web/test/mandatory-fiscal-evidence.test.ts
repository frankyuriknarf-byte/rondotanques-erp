import { describe, expect, it } from 'vitest';
import { createBlankDb, seedDemoDb } from '../src/domain/seed.js';
import type { InvoiceAttachmentMeta } from '../src/domain/types.js';
import {
  concludeOrder,
  getOrderEvidenceStatus,
  getPurchaseEvidenceStatus,
  receivePurchaseOrder,
  validateMandatoryFiscalOrSignedEvidence,
  verifyAuditChain,
} from '../src/domain/workflow.js';

function makeSignedDocMeta(overrides: Partial<InvoiceAttachmentMeta> = {}): InvoiceAttachmentMeta {
  return {
    id: 'os-doc-1',
    fileName: 'os-assinada-comprador.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 2048,
    uploadedAt: 1_765_000_000_000,
    uploadedBy: 'Operador Teste',
    sourceKind: 'pdf',
    ...overrides,
  };
}

describe('Evidência fiscal obrigatória (NF, OS assinada ou exceção autorizada)', () => {
  it('bloqueia quando não há NF, OS assinada nem justificativa/documento', () => {
    const compra = validateMandatoryFiscalOrSignedEvidence({ mode: 'compra' });
    expect(compra.ok).toBe(false);
    if (!compra.ok) {
      expect(compra.error).toContain('Nota Fiscal');
      expect(compra.error).toContain('OS assinada');
    }

    const pedido = validateMandatoryFiscalOrSignedEvidence({
      mode: 'pedido',
      nfNumero: '   ',
      hasSignedOs: false,
    });
    expect(pedido.ok).toBe(false);

    const dispensada = validateMandatoryFiscalOrSignedEvidence({
      mode: 'pedido',
      nfNumero: '00123',
      nfStatus: 'dispensada',
    });
    expect(dispensada.ok).toBe(false);
  });

  it('aprova quando há número de NF válido (destacando anexo XML/PDF quando presente)', () => {
    const withoutFile = validateMandatoryFiscalOrSignedEvidence({
      mode: 'compra',
      nfNumero: '14892',
    });
    expect(withoutFile).toEqual({
      ok: true,
      kind: 'nf',
      note: 'NF 14892 vinculada.',
    });

    const withFile = validateMandatoryFiscalOrSignedEvidence({
      mode: 'pedido',
      nfNumero: '00421',
      nfStatus: 'conferida',
      hasNfAttachment: true,
    });
    expect(withFile).toEqual({
      ok: true,
      kind: 'nf',
      note: 'NF 00421 vinculada com arquivo XML/PDF/foto anexado.',
    });
  });

  it('aprova quando há OS assinada pelo comprador / recibo assinado', () => {
    const compra = validateMandatoryFiscalOrSignedEvidence({
      mode: 'compra',
      hasSignedOs: true,
    });
    expect(compra.ok).toBe(true);
    if (compra.ok) expect(compra.kind).toBe('os_assinada');

    const pedido = validateMandatoryFiscalOrSignedEvidence({
      mode: 'pedido',
      hasSignedOs: true,
    });
    expect(pedido.ok).toBe(true);
    if (pedido.ok) expect(pedido.kind).toBe('os_assinada');
  });

  it('bloqueia exceção incompleta (só justificativa, só doc, justificativa curta ou doc curto)', () => {
    const justOnly = validateMandatoryFiscalOrSignedEvidence({
      mode: 'compra',
      justificativa: 'Fornecedor enviará a nota fiscal amanhã pela manhã',
      autorizadorDoc: '',
    });
    expect(justOnly.ok).toBe(false);
    if (!justOnly.ok) expect(justOnly.error).toContain('documento do autorizador');

    const docOnly = validateMandatoryFiscalOrSignedEvidence({
      mode: 'pedido',
      justificativa: '',
      autorizadorDoc: '123.456.789-00',
    });
    expect(docOnly.ok).toBe(false);
    if (!docOnly.ok) expect(docOnly.error).toContain('justificativa');

    const shortJust = validateMandatoryFiscalOrSignedEvidence({
      mode: 'compra',
      justificativa: 'Curta',
      autorizadorDoc: '12345',
    });
    expect(shortJust.ok).toBe(false);

    const shortDoc = validateMandatoryFiscalOrSignedEvidence({
      mode: 'pedido',
      justificativa: 'Autorização verbal registrada na expedição',
      autorizadorDoc: '123',
    });
    expect(shortDoc.ok).toBe(false);
  });

  it('aprova exceção com justificativa >= 10 chars e doc. autorizador >= 5 chars', () => {
    const res = validateMandatoryFiscalOrSignedEvidence({
      mode: 'pedido',
      justificativa: 'Cliente retirou antes da emissão da NFS-e no portal',
      autorizadorDoc: '123.456.789-00',
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.kind).toBe('excecao_autorizada');
      expect(res.note).toContain('123.456.789-00');
    }
  });

  it('rejeita bypass em receivePurchaseOrder quando exigirEvidencia: true e aceita exceção gravando auditoria + anomalia COMPRA_SEM_NF', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    const oc = db.compras.find((c) => c.status === 'aberto');
    expect(oc).toBeDefined();
    if (!oc) return;

    const lotesAntes = db.lotes.length;
    const blocked = receivePurchaseOrder(
      db,
      oc.id,
      {
        exigirEvidencia: true,
        itens: oc.itens.map((it) => ({ qtd: it.qtd, conforme: true })),
      },
      'Tester',
    );
    expect(blocked.ok).toBe(false);
    expect(oc.status).toBe('aberto');
    expect(db.lotes.length).toBe(lotesAntes);

    const ts = 1_765_000_123_000;
    const accepted = receivePurchaseOrder(
      db,
      oc.id,
      {
        exigirEvidencia: true,
        semNotaJustificativa: 'Material entregue de urgência sem nota emitida ainda',
        semNotaAutorizadorDoc: 'MAT-9087',
        itens: oc.itens.map((it) => ({ qtd: it.qtd, conforme: true })),
      },
      'Tester',
      ts,
    );
    expect(accepted.ok).toBe(true);
    expect(oc.status).toBe('recebido');
    expect(oc.semNotaJustificativa).toBe('Material entregue de urgência sem nota emitida ainda');
    expect(oc.semNotaAutorizadorDoc).toBe('MAT-9087');
    expect(oc.semNotaAutorizadoEm).toBe(ts);

    const anom = db.anomalias.find((a) => a.tipo === 'COMPRA_SEM_NF' && a.refId === oc.id);
    expect(anom).toBeDefined();
    expect(anom?.sev).toBe('atencao');

    const auditEntry = db.audit.find((e) => e.acao === 'RECEBER' && e.ref === oc.codigo);
    expect(auditEntry?.detalhe).toContain('MAT-9087');
    expect(auditEntry?.extra).toMatchObject({
      semNota: true,
      autorizadorDoc: 'MAT-9087',
    });

    const fin = db.financeiro.find((f) => f.ref === oc.id && f.tipo === 'pagar');
    expect(fin?.documento).toContain('Sem NF');
    expect(getPurchaseEvidenceStatus(oc)).toEqual({
      kind: 'excecao_autorizada',
      label: 'Sem NF · Doc. autorizador MAT-9087',
    });
    expect(verifyAuditChain(db).ok).toBe(true);
  });

  it('aceita recebimento de compra com OS/recibo assinado sem NF e registra metadados', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    const oc = db.compras.find((c) => c.status === 'aberto');
    expect(oc).toBeDefined();
    if (!oc) return;

    const doc = makeSignedDocMeta({ id: 'os-rec-42', fileName: 'recibo-assinado.pdf' });
    const res = receivePurchaseOrder(
      db,
      oc.id,
      {
        exigirEvidencia: true,
        osAssinadaAnexo: doc,
        osAssinadaPor: 'João Comprador',
        itens: oc.itens.map((it) => ({ qtd: it.qtd, conforme: true })),
      },
      'Tester',
    );
    expect(res.ok).toBe(true);
    expect(oc.osAssinadaAnexo?.id).toBe('os-rec-42');
    expect(oc.osAssinadaAnexoId).toBe('os-rec-42');
    expect(oc.osAssinadaPor).toBe('João Comprador');
    expect(getPurchaseEvidenceStatus(oc)).toEqual({
      kind: 'os_assinada',
      label: 'OS / Recibo assinado',
    });
    expect(db.anomalias.some((a) => a.tipo === 'COMPRA_SEM_NF' && a.refId === oc.id)).toBe(false);
    expect(verifyAuditChain(db).ok).toBe(true);
  });

  it('rejeita conclusão de pedido sem evidência quando exigirEvidencia: true e grava metadados para OS assinada e exceção ENTREGA_SEM_NF', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    const expOrders = db.pedidos.filter((p) => p.fase === 'expedicao' || p.fase === 'qualidade');
    const ordException = expOrders[0];
    const ordSigned = expOrders[1] ?? db.pedidos.find((p) => p.id !== ordException?.id && p.fase !== 'concluido');
    expect(ordException).toBeDefined();
    expect(ordSigned).toBeDefined();
    if (!ordException || !ordSigned) return;

    delete ordException.nf;
    delete ordException.arquivos;
    expect(getOrderEvidenceStatus(ordException)).toEqual({
      kind: 'pendente',
      label: 'Pendente evidência',
    });

    const blocked = concludeOrder(
      db,
      ordException.id,
      {
        recebedor: 'Carlos Motorista',
        checklist: [true, true, true],
        exigirEvidencia: true,
      },
      'Tester',
    );
    expect(blocked.ok).toBe(false);
    expect(ordException.fase).not.toBe('concluido');

    const ts = 1_765_000_555_000;
    const okExc = concludeOrder(
      db,
      ordException.id,
      {
        recebedor: 'Carlos Motorista',
        checklist: [true, true, true],
        exigirEvidencia: true,
        semNotaJustificativa: 'Sistema da prefeitura indisponível na saída do caminhão',
        semNotaAutorizadorDoc: '987.654.321-09',
      },
      'Tester',
      ts,
    );
    expect(okExc.ok).toBe(true);
    expect(ordException.fase).toBe('concluido');
    expect(ordException.semNotaJustificativa).toContain('prefeitura indisponível');
    expect(ordException.semNotaAutorizadorDoc).toBe('987.654.321-09');
    expect(ordException.semNotaAutorizadoEm).toBe(ts);

    const anom = db.anomalias.find((a) => a.tipo === 'ENTREGA_SEM_NF' && a.refId === ordException.id);
    expect(anom).toBeDefined();
    expect(anom?.sev).toBe('atencao');

    const auditExc = db.audit.find((e) => e.acao === 'CONCLUIR' && e.ref === ordException.codigo);
    expect(auditExc?.detalhe).toContain('987.654.321-09');
    expect(auditExc?.extra).toMatchObject({ semNota: true, autorizadorDoc: '987.654.321-09' });
    expect(getOrderEvidenceStatus(ordException)).toEqual({
      kind: 'excecao_autorizada',
      label: 'Exceção autorizada · Doc. 987.654.321-09',
    });

    delete ordSigned.nf;
    ordSigned.arquivos = [
      {
        id: 'att-os-9',
        nome: 'os-assinada-cliente.jpg',
        ext: 'jpg',
        tipo: 'image/jpeg',
        tamanho: 4096,
        categoria: 'os_assinada',
        ts,
        user: 'Tester',
      },
    ];
    const okSigned = concludeOrder(
      db,
      ordSigned.id,
      {
        recebedor: 'Marcos Comprador',
        checklist: [true, true, true],
        exigirEvidencia: true,
      },
      'Tester',
      ts,
    );
    expect(okSigned.ok).toBe(true);
    expect(ordSigned.osAssinadaAnexoId).toBe('att-os-9');
    expect(ordSigned.osAssinadaPor).toBe('Marcos Comprador');
    expect(getOrderEvidenceStatus(ordSigned)).toEqual({
      kind: 'os_assinada',
      label: 'OS assinada · Marcos Comprador',
    });
    expect(verifyAuditChain(db).ok).toBe(true);
  });
});
