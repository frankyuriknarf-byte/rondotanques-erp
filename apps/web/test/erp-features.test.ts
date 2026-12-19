import { describe, expect, it, vi } from 'vitest';
import { EMPRESA_FIXA } from '../src/domain/constants.js';
import { buildOverviewTimeline } from '../src/domain/chartData.js';
import {
  buildClientStatementHtml,
  buildDeliveryWarrantyHtml,
  buildProposalHtml,
  buildReceiptHtml,
  buildReportHtml,
  buildWorkOrderHtml,
} from '../src/domain/documents.js';
import { decodeAccessKey, parseNfeXml } from '../src/domain/fiscalXml.js';
import { createBlankDb, seedDemoDb } from '../src/domain/seed.js';
import { deleteVehicleInDb, reassignOrderItemVehicle, transferVehicleOwner } from '../src/domain/workflow.js';
import {
  deleteAttachmentPayload,
  isSupportedAttachmentName,
  loadAttachmentPayload,
  prepareOrderAttachment,
  saveAttachmentPayload,
  triggerAttachmentDownload,
} from '../src/store/attachmentsStore.js';
import { loadInitialDb } from '../src/store/persistence.js';

describe('dados Franciele, gráficos datados, veículos, documentos e NF XML', () => {
  it('define os dados oficiais de Franciele em EMPRESA_FIXA', () => {
    expect(EMPRESA_FIXA.empresa).toBe('Rondotanques Adesivos');
    expect(EMPRESA_FIXA.cnpj).toBe('54.539.323/0001-87');
    expect(EMPRESA_FIXA.razao).toContain('FRANCIELE JACQUELINE MACHADO FERNANDES FEITOSA');
    expect(EMPRESA_FIXA.cidade).toBe('Vilhena/RO');
    expect(EMPRESA_FIXA.cep).toBe('76987-320');
  });

  it('constrói série temporal real do gráfico com intervalo de datas e valores R$', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Franciele');

    const series = buildOverviewTimeline(db, '7d');
    expect(series.periodLabel).toMatch(/\d{2}\/\d{2}/);
    expect(series.buckets.length).toBe(7);
    expect(series.totalOrders).toBe(series.buckets.reduce((a, b) => a + b.count, 0));
    expect(series.totalRevenueCents).toBe(series.buckets.reduce((a, b) => a + b.revenueCents, 0));
    expect(series.buckets.some((b) => b.revenueCents > 0 && b.dateLabel.length === 5)).toBe(true);

    const todaySeries = buildOverviewTimeline(db, 'today');
    expect(todaySeries.buckets.length).toBe(4);
    const monthSeries = buildOverviewTimeline(db, '30d');
    expect(monthSeries.buckets.length).toBe(30);

    const emptyDb = createBlankDb();
    expect(buildOverviewTimeline(emptyDb, 'today').totalOrders).toBe(0);
    expect(buildOverviewTimeline(emptyDb, '30d').totalRevenueCents).toBe(0);
  });

  it('permite mover parte/item entre veículos do conjunto e excluir veículos com segurança', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Franciele');

    const v1 = db.veiculos[0];
    const v2 = db.veiculos[1];
    const order = db.pedidos[0];
    expect(v1 && v2 && order && order.itens[0]).toBeTruthy();
    if (!v1 || !v2 || !order || !order.itens[0]) return;

    const moved = reassignOrderItemVehicle(order, order.itens[0].id, v2, '2ª Carreta');
    expect(moved.itens[0]?.veiculoId).toBe(v2.id);
    expect(moved.itens[0]?.veiculoPlaca).toBe(v2.placa);
    expect(moved.itens[0]?.conjuntoParte).toBe('2ª Carreta');

    const orphanVehicle = {
      ...v1,
      id: 'vei-unused',
      codigo: 'VEI-9999',
      placa: 'TST9A99',
    };
    db.veiculos.push(orphanVehicle);

    const resUnused = deleteVehicleInDb(db, orphanVehicle.id, 'Franciele');
    expect(resUnused.ok).toBe(true);
    if (resUnused.ok) expect(resUnused.mode).toBe('deleted');
    expect(db.veiculos.some((v) => v.id === orphanVehicle.id)).toBe(false);

    const resLinked = deleteVehicleInDb(db, v1.id, 'Franciele');
    expect(resLinked.ok).toBe(true);
    if (resLinked.ok) expect(resLinked.mode).toBe('inactivated');
    expect(db.veiculos.find((v) => v.id === v1.id)?.inativo).toBe(true);

    const client2 = db.clientes[1];
    if (client2) {
      expect(transferVehicleOwner(db, v2.id, client2.id, 'Franciele')).toBe(true);
      expect(db.veiculos.find((v) => v.id === v2.id)?.clienteId).toBe(client2.id);
    }
    expect(transferVehicleOwner(db, 'inexistente', 'c-x', 'Franciele')).toBe(false);
    expect(deleteVehicleInDb(db, 'inexistente', 'Franciele').ok).toBe(false);
    const firstItem = moved.itens[0];
    expect(firstItem).toBeDefined();
    if (!firstItem) return;
    const unlinked = reassignOrderItemVehicle(moved, firstItem.id, null, 'Geral');
    expect(unlinked.itens[0]?.veiculoId).toBeUndefined();
    expect(unlinked.itens[0]?.conjuntoParte).toBe('Geral');
    const unlinkedPlain = reassignOrderItemVehicle(moved, firstItem.id, null);
    expect(unlinkedPlain.itens[0]?.conjuntoParte).toBeUndefined();
    const withDefaultPart = reassignOrderItemVehicle(unlinkedPlain, unlinkedPlain.itens[0]?.id ?? '', v2);
    expect(withDefaultPart.itens[0]?.conjuntoParte).toBe(v2.tipo);
  });

  it('gera HTML imprimível completo para proposta, OS, certificado de garantia, recibo e relatórios', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Franciele');

    const concluded = db.pedidos.find((p) => p.fase === 'concluido') ?? db.pedidos[0];
    const paidEntry = db.financeiro.find((f) => f.pago && !f.cancelado);
    const client = db.clientes[0];
    expect(concluded && paidEntry && client).toBeTruthy();
    if (!concluded || !paidEntry || !client) return;

    const proposal = buildProposalHtml(db, concluded.id, 'Franciele');
    expect(proposal).toContain('PROPOSTA COMERCIAL');
    expect(proposal).toContain('54.539.323/0001-87');

    const os = buildWorkOrderHtml(db, concluded.id, 'Franciele');
    expect(os).toContain('ORDEM DE SERVIÇO');

    const warranty = buildDeliveryWarrantyHtml(db, concluded.id, 'Franciele');
    expect(warranty).toContain('GARANTIA');

    const receipt = buildReceiptHtml(db, paidEntry.id, 'Franciele');
    expect(receipt).toContain('RECIBO');
    expect(receipt).toContain('2ª via');

    const stmt = buildClientStatementHtml(db, client.id, 'Franciele');
    expect(stmt).toContain('EXTRATO DO CLIENTE');

    const rep = buildReportHtml('Gastos pormenorizados', 'Período completo', ['Data', 'Descrição', 'Valor'], [['05/12/2026', 'Material', 'R$ 100,00']], undefined, 'Franciele');
    expect(rep).toContain('GASTOS PORMENORIZADOS');

    // Cobertura adicional de documentos: ausentes, despesa pagar, proposta com desconto+frete e tabela vazia com db
    expect(buildProposalHtml(db, 'missing', 'Franciele')).toContain('não encontrado');
    expect(buildWorkOrderHtml(db, 'missing', 'Franciele')).toContain('não encontrado');
    expect(buildDeliveryWarrantyHtml(db, 'missing', 'Franciele')).toContain('não encontrado');
    expect(buildReceiptHtml(db, 'missing', 'Franciele')).toContain('não encontrado');
    expect(buildClientStatementHtml(db, 'missing', 'Franciele')).toContain('não encontrado');

    const payEntry = db.financeiro.find((f) => f.tipo === 'pagar' && !f.cancelado);
    if (payEntry) {
      expect(buildReceiptHtml(db, payEntry.id, 'Franciele')).toContain('COMPROVANTE');
    }
    const emptyRep = buildReportHtml('Vazio', 'Sub', [{ t: 'Col', align: 'right' }], [], ['Total'], 'Franciele', db);
    expect(emptyRep).toContain('Sem registros no período');

    // Proposta com desconto, frete, observação e cliente sem veículo + ordem com checklist e parcelas mistas
    const ord = db.pedidos[0];
    if (ord) {
      ord.desconto = 5;
      ord.freteCents = 3_500;
      ord.obs = 'Aplicar no pátio';
      ord.itens.push({
        id: 'extra-m2',
        produtoId: '',
        custom: true,
        desc: 'Adesivo extra',
        unid: 'm2',
        qtd: 2,
        larg: 1.5,
        alt: 2,
        comp: 0,
        precoUnitCents: 10_000,
        base: 6,
        totalCents: 60_000,
        consumo: 0,
        area: 6,
        custoCents: 0,
      });
      const richProp = buildProposalHtml(db, ord.id, 'Franciele');
      expect(richProp).toContain('Desconto');
      expect(richProp).toContain('Frete');
      ord.veiculoIds = [];
      ord.entrega = { tipo: 'retirada', status: 'concluido', data: '2026-12-05', recebedor: 'Carlos', concluidoEm: Date.now(), checklist: [true, false, true] };
      expect(buildDeliveryWarrantyHtml(db, ord.id, 'Franciele')).toContain('Carlos');
    }
    const clientWithFin = db.clientes.find((c) => db.financeiro.some((f) => f.clienteId === c.id && !f.pago));
    if (clientWithFin) {
      expect(buildClientStatementHtml(db, clientWithFin.id, 'Franciele')).toContain('Em aberto');
    }
    const clientWithPaid = db.clientes.find((c) => db.financeiro.some((f) => f.clienteId === c.id && f.pago));
    if (clientWithPaid) {
      expect(buildClientStatementHtml(db, clientWithPaid.id, 'Franciele')).toContain('Pago em');
    }
    const paidFornecedor = db.financeiro.find((f) => f.tipo === 'pagar' && f.pago);
    if (paidFornecedor) {
      paidFornecedor.recibo = 'REC-999';
      paidFornecedor.refCodigo = 'OC-001';
      paidFornecedor.documento = 'DOC-1';
      expect(buildReceiptHtml(db, paidFornecedor.id, 'Franciele')).toContain('REC-999');
      paidFornecedor.forma = '';
      paidFornecedor.pagoEm = '';
      expect(buildReceiptHtml(db, paidFornecedor.id, 'Franciele')).toContain('—');
    }
    const bareClientId = 'cli-bare';
    db.clientes.push({
      id: bareClientId,
      codigo: 'CLI-999',
      nome: 'Cliente Mínimo',
      tipo: 'PF',
      doc: '',
      fone: '',
      email: '',
      cidade: '',
      endereco: '',
      criado: Date.now(),
    });
    db.financeiro.push({
      id: 'fin-bare-paid',
      codigo: 'FIN-888',
      tipo: 'receber',
      clienteId: bareClientId,
      descricao: 'Serviço mínimo',
      categoria: 'Serviços',
      valorCents: 5_000,
      vencimento: '2026-12-01',
      pago: true,
      pagoEm: '2026-12-01',
      forma: '',
      cancelado: false,
      criado: Date.now(),
    });
    db.pedidos.push({
      id: 'ord-bare-nf',
      codigo: 'ORC-999',
      clienteId: bareClientId,
      veiculoIds: [],
      itens: [],
      desconto: 0,
      freteCents: 0,
      condicao: 'avista',
      prazoDias: 3,
      validade: '2026-12-20',
      entregaTipo: 'retirada',
      prioridade: 'normal',
      obs: '',
      fase: 'concluido',
      prodEtapa: 2,
      enviado: true,
      criado: Date.now(),
      vendedor: 'Franciele',
      retrabalhos: 0,
      historico: [],
      consumos: [],
      inspecoes: [],
      nf: { modelo: 'NF-e', numero: '123', emissao: '2026-12-01', valorCents: 5_000, status: 'conferida' },
    });
    expect(buildClientStatementHtml(db, bareClientId, 'Franciele')).toContain('NF-e 123');
    expect(buildClientStatementHtml(db, bareClientId, 'Franciele')).toContain('Pago em');
    expect(buildReceiptHtml(db, 'fin-bare-paid', 'Franciele')).toContain('Serviço mínimo');
  });

  it('decodifica chave de NF-e de 44 dígitos e extrai dados de XML fiscal', () => {
    const keyBase = '1126125453932300018755001000000184100000001';
    let sum = 0;
    let w = 2;
    for (let i = keyBase.length - 1; i >= 0; i--) {
      sum += Number(keyBase[i]) * w;
      w = w === 9 ? 2 : w + 1;
    }
    const mod = sum % 11;
    const dv = mod < 2 ? 0 : 11 - mod;
    const validKey = keyBase + String(dv);

    const decoded = decodeAccessKey(validKey);
    expect(decoded?.ok).toBe(true);
    expect(decoded?.numero).toBe('184');
    expect(decoded?.cnpj).toBe('54539323000187');

    const xml = `<nfeProc><NFe><infNFe Id="NFe${validKey}"><ide><mod>55</mod><serie>1</serie><nNF>184</nNF><dhEmi>2026-12-05T10:00:00-04:00</dhEmi></ide><emit><CNPJ>54539323000187</CNPJ><xNome>FRANCIELE</xNome></emit><dest><CNPJ>12345678000195</CNPJ><xNome>CLIENTE DEMO</xNome></dest><total><ICMSTot><vNF>1500.50</vNF></ICMSTot></total></infNFe></NFe></nfeProc>`;
    const parsed = parseNfeXml(xml);
    expect(parsed?.numero).toBe('184');
    expect(parsed?.valorCents).toBe(150_050);
    expect(parsed?.emitCnpj).toBe('54539323000187');

    // Chave NFS-e nacional 50 dígitos
    const nfseKey = '11003042254539323000187000000000018426120000000001';
    expect(nfseKey).toHaveLength(50);
    const nfseDecoded = decodeAccessKey(nfseKey);
    expect(nfseDecoded?.modelo).toBe('NFS-e');
    expect(nfseDecoded?.numero).toBe('184');
    expect(decodeAccessKey('12345')).toBeNull();
    expect(parseNfeXml('<invalido><semFechar>')).toBeNull();
    expect(parseNfeXml('<nfeProc><NFe><infNFe><ide><mod>65</mod><nNF>12</nNF><serie>2</serie></ide></infNFe></NFe></nfeProc>')?.modelo).toBe('NFC-e');
    const nfseXml = parseNfeXml('<CompNfse><Nfse><InfNfse><Numero>99</Numero><DataEmissao>2026-12-01</DataEmissao><CodigoVerificacao>AB12</CodigoVerificacao><ValorServicos>320.00</ValorServicos><PrestadorServico><CNPJ>54539323000187</CNPJ><RazaoSocial>FRANCIELE</RazaoSocial></PrestadorServico></InfNfse></Nfse></CompNfse>');
    expect(nfseXml?.numero).toBe('99');
    expect(parseNfeXml('<vazio/>')).toBeNull();
  });

  it('valida, prepara, salva e remove anexos locais e normaliza base legada', async () => {
    expect(isSupportedAttachmentName('arte-tanque.cdr')).toBe(true);
    expect(isSupportedAttachmentName('foto.avif')).toBe(true);
    expect(isSupportedAttachmentName('malware.exe')).toBe(false);

    const badExt = new File(['abc'], 'script.exe', { type: 'application/octet-stream' });
    expect((await prepareOrderAttachment(badExt, 'Franciele')).ok).toBe(false);

    const tooBig = new File(['x'], 'grande.pdf', { type: 'application/pdf' });
    Object.defineProperty(tooBig, 'size', { value: 20 * 1024 * 1024 });
    expect((await prepareOrderAttachment(tooBig, 'Franciele')).ok).toBe(false);

    const xmlFile = new File(['<nfe/>'], 'nota.xml', { type: '' });
    const okXml = await prepareOrderAttachment(xmlFile, 'Franciele');
    expect(okXml.ok).toBe(true);
    if (okXml.ok) {
      expect(okXml.meta.categoria).toBe('xml');
      expect(okXml.meta.tipo).toBe('application/xml');
    }

    const pdfFile = new File(['PDF'], 'orcamento.pdf', { type: '' });
    const okPdf = await prepareOrderAttachment(pdfFile, 'Franciele');
    expect(okPdf.ok).toBe(true);
    if (okPdf.ok) {
      expect(okPdf.meta.categoria).toBe('documento');
      expect(okPdf.meta.tipo).toBe('application/pdf');
    }

    // Simula erro na decodificação de imagem fallback seguro para URL original
    const origImage = globalThis.Image;
    class ErrImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        queueMicrotask(() => this.onerror?.());
      }
    }
    vi.stubGlobal('Image', ErrImage);
    const errImgRes = await prepareOrderAttachment(new File(['ERR'], 'corrupt.jpg', { type: 'image/jpeg' }), 'Franciele');
    expect(errImgRes.ok).toBe(true);
    vi.stubGlobal('Image', origImage);

    // Simula IndexedDB mínimo para cobrir persistência e leitura assíncrona
    const storeMap = new Map<string, string>();
    const mockIdb = {
      open: () => {
        const req: {
          result: unknown;
          onupgradeneeded?: () => void;
          onsuccess?: () => void;
          onerror?: () => void;
        } = {
          result: {
            close: vi.fn(),
            objectStoreNames: { contains: () => false },
            createObjectStore: vi.fn(),
            transaction: () => ({
              objectStore: () => ({
                put: (val: string, key: string) => storeMap.set(key, val),
                get: (key: string) => {
                  const getReq: { result: string | undefined; onsuccess?: () => void; onerror?: () => void } = {
                    result: storeMap.get(key),
                  };
                  queueMicrotask(() => getReq.onsuccess?.());
                  return getReq;
                },
                delete: (key: string) => storeMap.delete(key),
              }),
              set oncomplete(cb: () => void) {
                queueMicrotask(cb);
              },
            }),
          },
        };
        queueMicrotask(() => {
          req.onupgradeneeded?.();
          req.onsuccess?.();
        });
        return req;
      },
    };
    vi.stubGlobal('indexedDB', mockIdb);
    await saveAttachmentPayload('idb-key-1', 'data:text/plain;base64,QQ==');
    expect(await loadAttachmentPayload('idb-only-miss')).toBeNull();
    await deleteAttachmentPayload('idb-key-1');

    // Simula falha de IndexedDB (QuotaExceeded / erro de transação)
    const mockIdbFail = {
      open: () => {
        const req: { onerror?: () => void } = {};
        queueMicrotask(() => req.onerror?.());
        return req;
      },
    };
    vi.stubGlobal('indexedDB', mockIdbFail);
    expect(await loadAttachmentPayload('fail-miss')).toBeNull();
    expect(await saveAttachmentPayload('fail-key', 'data:text/plain;base64,QQ==')).toBe(true);
    await deleteAttachmentPayload('fail-key');
    vi.stubGlobal('indexedDB', undefined);

    class MockImage {
      width = 2000;
      height = 1000;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', MockImage);
    const getCtxSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
    const toUrlSpy = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/webp;base64,A');
    const imgFile = new File(['PNGDATA-LONGER-BYTES-FOR-COMPRESSION'], 'foto.png', { type: '' });
    const okImg = await prepareOrderAttachment(imgFile, 'Franciele');
    expect(okImg.ok).toBe(true);
    if (okImg.ok) expect(okImg.meta.categoria).toBe('foto');
    // Caso null context no canvas + dimensão <= 1600
    getCtxSpy.mockReturnValue(null);
    const okImgNoCtx = await prepareOrderAttachment(new File(['MINI'], 'mini.webp', { type: '' }), 'Franciele');
    expect(okImgNoCtx.ok).toBe(true);
    toUrlSpy.mockRestore();
    getCtxSpy.mockRestore();
    vi.stubGlobal('Image', origImage);

    expect(await loadAttachmentPayload('nao-existe')).toBeNull();

    const cdrFile = new File(['CDR-DATA'], 'layout.cdr', { type: 'application/vnd.corel-draw' });
    const okCdr = await prepareOrderAttachment(cdrFile, 'Franciele');
    expect(okCdr.ok).toBe(true);
    if (okCdr.ok) {
      expect(okCdr.meta.categoria).toBe('arte');
      await saveAttachmentPayload(okCdr.meta.id, okCdr.dataUrl);
      expect(await loadAttachmentPayload(okCdr.meta.id)).toBe(okCdr.dataUrl);
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      triggerAttachmentDownload(okCdr.meta.nome, okCdr.dataUrl);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      clickSpy.mockRestore();
      await deleteAttachmentPayload(okCdr.meta.id);
    }

    // Normaliza snapshot legado Rondotanques ao migrar
    const legacy = createBlankDb();
    seedDemoDb(legacy, 'Sistema');
    legacy.config = {
      ...legacy.config,
      empresa: 'Rondotanques',
      cnpj: '03.955.746/0001-47',
    };
    localStorage.setItem('rondotanques_erp_v6', JSON.stringify(legacy));
    const loaded = loadInitialDb();
    expect(loaded.config.empresa).toBe('Rondotanques Adesivos');
    expect(loaded.config.cnpj).toBe('54.539.323/0001-87');
    localStorage.clear();
  });
});
