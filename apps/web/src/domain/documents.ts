import { buildOrbitalEmblemWatermarkSvgHtml } from './brandLogo.js';
import {
  calcOrderTotals,
  deriveOrderPaymentState,
  orderCode,
  resolveOrderItemMaterials,
} from './calc.js';
import { CHECKLIST, CONDICOES, ENTREGA_TIPOS, formatOrderPhase, MAX_WARRANTY_MONTHS, UN_CURTA } from './constants.js';
import { formatDateBr, formatDateTimeBr, formatDateTimeSecBr, formatDoc, formatPhone, isoOfTs } from './dates.js';
import { formatBrl, extensoBrl, formatNum, splitInstallments } from './money.js';
import { buildCompanyServicePix, renderPixQrSvg } from './pix.js';
import { verifyAuditChain } from './audit.js';
import type { AuditEntry, ErpDatabase } from './types.js';

function esc(value: unknown): string {
  const text =
    typeof value === 'string'
      ? value
      : typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : value === null || value === undefined
          ? ''
          : JSON.stringify(value);
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrapA4Document(innerHtml: string, ribbonLabel = 'RONDOTANQUES'): string {
  const watermarkSvg = buildOrbitalEmblemWatermarkSvgHtml({ sizePx: 290, opacity: 0.055 });
  return `<div class="a4-doc-shell" style="position:relative;overflow:hidden;min-height:240mm;background:#ffffff;font-family:'Poppins',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#18181b;padding-left:44px;text-transform:uppercase;-webkit-print-color-adjust:exact;print-color-adjust:exact">
    <div aria-hidden="true" style="position:absolute;top:0;bottom:0;left:13px;width:10px;background:#e4e4e7;z-index:0;border-radius:9999px"></div>
    <div aria-hidden="true" style="position:absolute;top:0;left:4px;width:28px;height:196px;background:#18181b;color:#ffffff;display:flex;align-items:center;justify-content:center;z-index:2;border-radius:0 0 6px 6px;font-family:'Poppins',sans-serif;letter-spacing:0.22em;font-size:9.5pt;font-weight:700;text-transform:uppercase">
      <span style="writing-mode:vertical-rl;transform:rotate(180deg);white-space:nowrap">${esc(ribbonLabel)}</span>
    </div>
    <div class="a4-watermark" aria-hidden="true" style="position:absolute;top:50%;left:52%;transform:translate(-50%,-50%);pointer-events:none;z-index:0">
      ${watermarkSvg}
    </div>
    <div class="a4-doc-content" style="position:relative;z-index:1;padding:6px 8px 16px 14px">${innerHtml}</div>
  </div>`;
}

function docHead(db: ErpDatabase, title: string, subtitle: string): string {
  const c = db.config;
  return `<header style="margin-bottom:18px">
    <div style="background:#18181b;color:#ffffff;padding:11px 16px;border-radius:8px;display:grid;grid-template-columns:1.35fr 1.25fr 0.8fr;gap:18px;font-size:7.6pt;line-height:1.45;margin-bottom:16px">
      <div style="min-width:0">
        <div style="font-weight:600;opacity:0.65;text-transform:uppercase;letter-spacing:0.08em;font-size:6.8pt;margin-bottom:2px">Endereço</div>
        <div style="overflow-wrap:anywhere">${esc(c.endereco)} · ${esc(c.cidade)}</div>
      </div>
      <div style="min-width:0">
        <div style="font-weight:600;opacity:0.65;text-transform:uppercase;letter-spacing:0.08em;font-size:6.8pt;margin-bottom:2px">E-mail / CNPJ</div>
        <div style="overflow-wrap:anywhere">${esc(c.email || c.cnpj)}</div>
      </div>
      <div style="min-width:0">
        <div style="font-weight:600;opacity:0.65;text-transform:uppercase;letter-spacing:0.08em;font-size:6.8pt;margin-bottom:2px">Telefone</div>
        <div style="white-space:nowrap">${esc(c.fone)}</div>
      </div>
    </div>
    <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:20px">
      <div style="min-width:0;flex:1">
        <div style="font-size:13pt;font-weight:700;letter-spacing:-0.015em;color:#18181b">${esc(c.empresa)}</div>
        <div style="font-size:8pt;color:#52525b;margin-top:3px;line-height:1.45"><b>${esc(c.razao)}</b> · CNPJ ${esc(c.cnpj)} · ${esc(c.regime)}</div>
      </div>
      <div style="text-align:right;max-width:48%">
        <div style="font-size:11.5pt;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;line-height:1.25;color:#18181b">${esc(title)}</div>
        <div style="font-size:8.2pt;color:#52525b;margin-top:3px">${esc(subtitle)}</div>
      </div>
    </div>
    <div style="position:relative;height:3px;background:#e4e4e7;margin-top:14px;border-radius:9999px">
      <span style="position:absolute;left:32%;top:50%;transform:translate(-50%,-50%);width:8px;height:8px;border-radius:9999px;background:#ef4444;display:inline-block"></span>
    </div>
  </header>`;
}

function docFoot(db: ErpDatabase, operatorName: string): string {
  return `<footer style="margin-top:24px;border-top:1px solid #d4d4d8;padding-top:8px;font-size:7.8pt;color:#71717a;display:flex;justify-content:space-between;gap:12px">
    <span>Emitido em ${esc(formatDateTimeBr(Date.now()))} por ${esc(operatorName)}</span>
    <span>${esc(db.config.empresa)} · CNPJ ${esc(db.config.cnpj)}</span>
  </footer>`;
}

function tableHtml(
  cols: ReadonlyArray<{ t: string; align?: 'right' }>,
  rows: ReadonlyArray<ReadonlyArray<string>>,
  foot?: ReadonlyArray<string>,
): string {
  const ths = cols
    .map(
      (c) =>
        `<th style="padding:8px 10px;background:#18181b;color:#ffffff;font-size:7.8pt;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;text-align:${c.align ?? 'left'}">${esc(c.t)}</th>`,
    )
    .join('');
  const body =
    rows.length === 0
      ? `<tr><td colspan="${cols.length}" style="padding:16px 10px;text-align:center;color:#71717a;font-size:8.8pt">Sem registros no período</td></tr>`
      : rows
          .map(
            (row, rowIdx) =>
              `<tr style="background:${rowIdx % 2 === 1 ? '#fafafa' : '#ffffff'}">${row
                .map(
                  (cell, idx) =>
                    `<td style="padding:7.5px 10px;border-bottom:1px solid #e4e4e7;font-size:8.6pt;color:#18181b;font-variant-numeric:tabular-nums;text-align:${cols[idx]?.align ?? 'left'}">${esc(cell)}</td>`,
                )
                .join('')}</tr>`,
          )
          .join('');
  const tfoot = foot
    ? `<tfoot><tr>${foot
        .map(
          (cell, idx) =>
            `<th style="padding:8px 10px;background:#18181b;color:#ffffff;font-size:8.6pt;font-weight:700;font-variant-numeric:tabular-nums;text-align:${cols[idx]?.align ?? 'left'}">${esc(cell)}</th>`,
        )
        .join('')}</tr></tfoot>`
    : '';
  return `<table style="width:100%;border-collapse:collapse;margin-top:12px"><thead><tr>${ths}</tr></thead><tbody>${body}</tbody>${tfoot}</table>`;
}

function pseudoBarcodeSvg(code: string): string {
  const safe = code || '0000';
  let x = 0;
  const rects: string[] = [];
  for (let i = 0; i < safe.length; i++) {
    const ch = safe.charCodeAt(i);
    const w1 = (ch % 3) + 1;
    const w2 = ((ch >> 2) % 2) + 1;
    rects.push(`<rect x="${x}" y="0" width="${w1}" height="28" fill="#111214" />`);
    x += w1 + w2 + 1;
  }
  return `<svg viewBox="0 0 ${Math.max(40, x)} 28" width="160" height="32" aria-label="${esc(safe)}">${rects.join('')}</svg>`;
}

function docPixPaymentHtml(
  db: ErpDatabase,
  opts: {
    amountCents: number;
    txid: string;
    description: string;
    heading: string;
    note?: string;
  },
): string {
  const { profile, payload } = buildCompanyServicePix(db.config, {
    amountCents: opts.amountCents,
    txid: opts.txid,
    description: opts.description,
  });

  if (!payload.ok) {
    return `<div style="border:1px solid #d1d5db;border-radius:8px;padding:10px 12px;font-size:8.5pt;margin-top:12px">
      <b>${esc(opts.heading)}</b><br>
      <b>Dados para pagamento:</b> ${esc(profile.banco)} · Ag ${esc(profile.agencia)} · C/c ${esc(profile.conta)} · Chave Pix: ${esc(profile.pixChave)} (${esc(profile.pixTitular)})
    </div>`;
  }

  const qrSvg = renderPixQrSvg(payload.brCode, { sizePx: 112, margin: 2, label: opts.heading });
  return `<div style="page-break-inside:avoid;display:flex;gap:14px;align-items:center;border:1.5px solid #111214;border-radius:8px;padding:10px 12px;margin-top:12px;font-size:8.5pt;line-height:1.45">
    <div style="flex-shrink:0;background:#fff;border:1px solid #d1d5db;border-radius:6px;padding:4px">${qrSvg}</div>
    <div style="flex:1;min-width:0">
      <div style="font-size:9.5pt;font-weight:800;color:#111214">${esc(opts.heading)} · Valor no QR: ${esc(opts.amountCents > 0 ? formatBrl(opts.amountCents) : 'A definir no app')}</div>
      ${opts.note ? `<div style="color:#444;margin-top:1px">${esc(opts.note)}</div>` : ''}
      <div style="margin-top:4px">
        <b>Banco:</b> ${esc(profile.banco)} · <b>Ag:</b> ${esc(profile.agencia)} · <b>C/c:</b> ${esc(profile.conta)}<br>
        <b>Chave Pix:</b> ${esc(profile.pixChave)} · <b>Favorecido:</b> ${esc(profile.pixTitular)} · <b>Cód. Transação:</b> ${esc(payload.txid)}
      </div>
      <div style="margin-top:5px;font-family:monospace;font-size:7pt;word-break:break-all;background:#f4f5f7;border:1px solid #e2e4e9;padding:4px 6px;border-radius:4px">
        Pix Copia e Cola: ${esc(payload.brCode)}
      </div>
    </div>
  </div>`;
}

export function buildProposalHtml(db: ErpDatabase, orderId: string, operatorName: string): string {
  const q = db.pedidos.find((p) => p.id === orderId);
  if (!q) return '<p>Orçamento não encontrado.</p>';
  const c = db.clientes.find((x) => x.id === q.clienteId);
  const vs = q.veiculoIds.map((id) => db.veiculos.find((v) => v.id === id)).filter((v): v is NonNullable<typeof v> => Boolean(v));
  const t = calcOrderTotals(q, db);
  const parc =
    q.modalidade && q.parcelasTotal
      ? splitInstallments(t.totalCents, { modalidade: q.modalidade, parcelasTotal: q.parcelasTotal })
      : splitInstallments(t.totalCents, q.condicao);
  const paymentState = deriveOrderPaymentState(q, db);

  const clientBox = `<div style="border:1px solid #d1d5db;border-radius:8px;padding:10px 12px;font-size:9pt;line-height:1.5">
    <b>Cliente:</b> ${esc(c?.nome ?? '—')}${c?.doc ? ` · ${esc(formatDoc(c.doc))}` : ''}<br>
    ${esc([c?.endereco, c?.cidade].filter(Boolean).join(' · '))}${c?.fone ? ` · ${esc(formatPhone(c.fone))}` : ''}${c?.email ? ` · ${esc(c.email)}` : ''}
    ${vs.length > 0 ? `<br><b>Veículos / conjunto:</b> ${vs.map((v) => `${esc(v.placa)} (${esc(v.tipo)}${v.comprimento ? `, ${formatNum(v.comprimento, 2)} m` : ''})`).join(' · ')}` : ''}
  </div>`;

  const rows = q.itens.map((i, idx) => [
    String(idx + 1),
    i.veiculoPlaca ? `[${i.veiculoPlaca}${i.conjuntoParte ? ` · ${i.conjuntoParte}` : ''}] ${i.desc}` : i.desc,
    i.unid === 'm2' ? `${formatNum(i.larg)} × ${formatNum(i.alt)} m` : i.unid === 'ml' ? `${formatNum(i.comp)} m` : '—',
    formatNum(i.qtd, i.qtd % 1 ? 2 : 0),
    UN_CURTA[i.unid] ?? i.unid,
    formatBrl(i.precoUnitCents),
    formatBrl(i.totalCents),
  ]);

  const totalsHtml = `<table style="width:45%;margin-left:auto;margin-top:10px;border-collapse:collapse;font-size:9.5pt">
    <tr><td style="padding:3px 6px">Subtotal</td><td style="padding:3px 6px;text-align:right">${esc(formatBrl(t.subCents))}</td></tr>
    ${t.descCents > 0 ? `<tr><td style="padding:3px 6px">Desconto (${esc(formatNum(q.desconto, 1))}%)</td><td style="padding:3px 6px;text-align:right">− ${esc(formatBrl(t.descCents))}</td></tr>` : ''}
    ${q.freteCents > 0 ? `<tr><td style="padding:3px 6px">Frete / deslocamento</td><td style="padding:3px 6px;text-align:right">${esc(formatBrl(q.freteCents))}</td></tr>` : ''}
    <tr style="border-top:2px solid #111214;font-weight:800"><td style="padding:5px 6px">TOTAL</td><td style="padding:5px 6px;text-align:right">${esc(formatBrl(t.totalCents))}</td></tr>
  </table>
  <div style="text-align:right;font-size:8.5pt;font-style:italic;color:#444;margin-top:2px">(${esc(extensoBrl(t.totalCents))})</div>`;

  const formaTxt = q.formaPagamento ? ` (${esc(q.formaPagamento)})` : '';
  const expectTxt = q.expectativaEntrega ? ` · <b>Expectativa de entrega:</b> ${esc(formatDateBr(q.expectativaEntrega))}` : '';
  const allRecs = db.financeiro.filter((f) => f.ref === q.id && f.tipo === 'receber' && !f.cancelado);
  const paidRecs = allRecs.filter((f) => f.pago);
  const paidCents = paymentState.paidCents;
  const isFullyPaid = paymentState.allVerifiedPaid;
  const condNome = Object.hasOwn(CONDICOES, q.condicao) ? CONDICOES[q.condicao].nome : 'À vista';

  const terms = `<div style="border:1px solid #d1d5db;border-radius:8px;padding:10px 12px;font-size:9pt;margin-top:12px;line-height:1.55">
    <b>Condições e forma de pagamento:</b> ${esc(condNome)}${formaTxt} · ${esc(paymentState.parcelasLabel)} — ${parc.map((x, k) => (parc.length <= 1 ? `À vista: ${esc(formatBrl(x.valorCents))}` : `Parcela ${k + 1} de ${parc.length}: ${esc(formatBrl(x.valorCents))}${x.dias ? ` (${esc(x.dias)} dias)` : ' (na aprovação)'}`)).join(' · ')}<br>
    <b>Prazo de execução:</b> ${esc(q.prazoDias)} dia(s) úteis após aprovação${q.prazo ? ` (${esc(formatDateBr(q.prazo))})` : ''}${expectTxt} · <b>Modalidade:</b> ${esc(ENTREGA_TIPOS[q.entregaTipo])} · <b>Validade:</b> ${esc(formatDateBr(q.validade))}
    ${q.autorizador ? `<br><b>Autorizador registrado:</b> ${esc(q.autorizador.nome)} (${esc(q.autorizador.cargo)} · ${esc(q.autorizador.documento)} · ${esc(q.autorizador.contato)})` : ''}
    ${paidCents > 0 ? `<br><b>Valor já pago:</b> ${esc(formatBrl(paidCents))}${isFullyPaid ? ' · <span style="color:#15803D;font-weight:700">✓ PAGAMENTO JÁ EXECUTADO</span>' : ''}` : ''}
    ${q.obs ? `<br><b>Observações:</b> ${esc(q.obs)}` : ''}
  </div>`;

  const isBlockedForPayment = q.fase === 'orcamento' || q.fase === 'cancelado' || q.fase === 'perdido';
  const nextOpenParcel = allRecs.find((f) => !f.pago);
  const pixCents = nextOpenParcel?.valorCents ?? (parc[0]?.valorCents ?? t.totalCents);
  const pixNote =
    parc.length > 1
      ? `Entrada / parcela pendente (${condNome}) · Total da proposta: ${formatBrl(t.totalCents)}`
      : `Pagamento integral referente aos serviços descritos acima`;
  const pixBox = isBlockedForPayment
    ? `<div style="margin-top:10px;border:1px dashed #CBD5E1;border-radius:8px;padding:10px 12px;background:#F8FAFC;font-size:8.5pt;color:#334155"><strong>Pagamento antecipado bloqueado:</strong> QR Code Pix e cobrança em cartão são liberados somente após a aprovação formal deste orçamento, evitando duplicidade contábil.</div>`
    : isFullyPaid
      ? `<div style="margin-top:10px;border:1.5px solid #16A34A;border-radius:8px;padding:10px 12px;background:#F0FDF4;font-size:9pt;color:#166534"><strong>✓ PAGAMENTO JÁ EXECUTADO</strong> · Quitado integralmente (${esc(formatBrl(paidCents))})${paidRecs[0]?.forma ? ` via ${esc(paidRecs[0].forma)}` : ''}.</div>`
      : docPixPaymentHtml(db, {
          amountCents: pixCents,
          txid: q.ov || q.codigo,
          description: q.itens[0]?.desc || q.codigo,
          heading: 'DADOS BANCÁRIOS E PAGAMENTO VIA PIX',
          note: pixNote,
        });

  const signatures = `<div style="display:flex;gap:32px;margin-top:28px;font-size:9pt">
    <div style="flex:1;border-top:1px solid #111214;padding-top:4px;text-align:center">${esc(db.config.empresa)}<br>CNPJ ${esc(db.config.cnpj)}</div>
    <div style="flex:1;border-top:1px solid #111214;padding-top:4px;text-align:center">De acordo — ${esc(c?.nome ?? 'Cliente')}<br>Data: ____/____/______</div>
  </div>`;

  return wrapA4Document(`${docHead(db, 'PROPOSTA COMERCIAL', `Orçamento ${q.codigo} · ${formatDateBr(isoOfTs(q.criado))}`)}${clientBox}${tableHtml(
    [{ t: '#' }, { t: 'Serviço / Parte' }, { t: 'Medidas' }, { t: 'Qtd', align: 'right' }, { t: 'Un.' }, { t: 'Unitário', align: 'right' }, { t: 'Total', align: 'right' }],
    rows,
  )}${totalsHtml}${terms}${pixBox}${signatures}${docFoot(db, operatorName)}`);
}

export function buildWorkOrderHtml(db: ErpDatabase, orderId: string, operatorName: string): string {
  const o = db.pedidos.find((p) => p.id === orderId);
  if (!o) return '<p>Pedido não encontrado.</p>';
  const c = db.clientes.find((x) => x.id === o.clienteId);
  const vs = o.veiculoIds.map((id) => db.veiculos.find((v) => v.id === id)).filter((v): v is NonNullable<typeof v> => Boolean(v));
  const code = orderCode(o);

  const paymentState = deriveOrderPaymentState(o, db);
  const recs = db.financeiro.filter((f) => f.ref === o.id && f.tipo === 'receber' && !f.cancelado);
  const paidRecs = recs.filter((f) => f.pago);
  const isPaid = paymentState.allVerifiedPaid;
  const formaLabel = o.formaPagamento ? `${CONDICOES[o.condicao].nome} · ${o.formaPagamento} · ${paymentState.parcelasLabel}` : `${CONDICOES[o.condicao].nome} · ${paymentState.parcelasLabel}`;
  const payBadge = isPaid
    ? '<span style="color:#15803D;font-weight:700">✓ PAGAMENTO JÁ EXECUTADO</span>'
    : paidRecs.length > 0
      ? `<span style="color:#B45309;font-weight:700">PARCIAL (${esc(formatBrl(paymentState.paidCents))})</span>`
      : 'A receber conforme condição';

  const topInfo = `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;border:1px solid #d1d5db;border-radius:8px;padding:10px 12px;font-size:9pt">
    <div style="flex:1;line-height:1.5">
      <b>Cliente:</b> ${esc(c?.nome ?? '—')}<br>
      <b>Prazo combinado:</b> ${esc(formatDateBr(o.prazo))}${o.expectativaEntrega ? ` · <b>Expectativa:</b> ${esc(formatDateBr(o.expectativaEntrega))}` : ''} · <b>Prioridade:</b> ${esc(o.prioridade.toUpperCase())} · <b>Modalidade:</b> ${esc(ENTREGA_TIPOS[o.entregaTipo])}<br>
      <b>Pagamento definido:</b> ${esc(formaLabel)} · <b>Situação:</b> ${payBadge}<br>
      ${o.autorizador ? `<b>Autorizador:</b> ${esc(o.autorizador.nome)} (${esc(o.autorizador.cargo)} · ${esc(o.autorizador.documento)})<br>` : ''}
      <b>Veículos / conjunto:</b> ${vs.map((v) => `${esc(v.placa)}${v.placasAdicionais && v.placasAdicionais.length > 0 ? ` <span style="font-size:7.5pt;color:#52525B">(${v.placasAdicionais.map((p) => esc(p)).join(' · ')})</span>` : ''} (${esc(v.tipo)})`).join(', ') || '—'}
    </div>
    <div style="text-align:center">${pseudoBarcodeSvg(o.rastreio ?? code)}<div style="font-family:monospace;font-size:9pt;font-weight:700">${esc(o.rastreio ?? code)}</div></div>
  </div>`;

  const itemRows = o.itens.map((i) => {
    const resolved = resolveOrderItemMaterials(i, db);
    const matSummary =
      resolved.length > 0
        ? resolved
            .map((line) => {
              const mat = db.materiais.find((mt) => mt.id === line.materialId);
              const label = mat?.cor?.trim() || mat?.nome || 'Insumo';
              return `${label}: ${formatNum(line.qtdTotal)} ${line.unidade}`;
            })
            .join(' · ')
        : '—';
    return [
      i.sub ?? '—',
      i.veiculoPlaca ? `[${i.veiculoPlaca}] ${i.desc}` : i.desc,
      i.unid === 'm2' ? `${formatNum(i.larg)} × ${formatNum(i.alt)} m` : i.unid === 'ml' ? `${formatNum(i.comp)} m` : '—',
      `${formatNum(i.qtd, i.qtd % 1 ? 2 : 0)} ${UN_CURTA[i.unid] ?? i.unid}`,
      matSummary,
    ];
  });

  const stageRows = [...db.config.etapas, 'Qualidade', 'Entrega'].map((et) => [et, '', '', '', '']);
  const consRows = o.consumos.map((cn) => [
    cn.lote,
    db.materiais.find((m) => m.id === cn.materialId)?.nome ?? '—',
    `${formatNum(cn.qtd)} ${cn.unidade}`,
    formatDateTimeBr(cn.ts),
  ]);

  return wrapA4Document(`${docHead(db, 'ORDEM DE SERVIÇO', `${code} · Orç. ${o.codigo}${o.rastreio ? ` · Rastreio ${o.rastreio}` : ''}`)}${topInfo}${tableHtml(
    [{ t: 'Sub-código' }, { t: 'Item' }, { t: 'Medidas' }, { t: 'Qtd', align: 'right' }, { t: 'Material previsto' }],
    itemRows,
  )}<h4 style="margin:12px 0 4px;font-size:10pt">Controle de etapas</h4>${tableHtml(
    [{ t: 'Etapa' }, { t: 'Responsável' }, { t: 'Data' }, { t: 'Observação / Lote' }, { t: 'Visto' }],
    stageRows,
  )}<h4 style="margin:12px 0 4px;font-size:10pt">Materiais aplicados (lotes rastreados)</h4>${tableHtml(
    [{ t: 'Lote' }, { t: 'Material' }, { t: 'Qtd', align: 'right' }, { t: 'Data' }],
    consRows,
  )}${docFoot(db, operatorName)}`);
}

export function buildDeliveryWarrantyHtml(db: ErpDatabase, orderId: string, operatorName: string): string {
  const o = db.pedidos.find((p) => p.id === orderId);
  if (!o) return '<p>Pedido não encontrado.</p>';
  const c = db.clientes.find((x) => x.id === o.clienteId);
  const vs = o.veiculoIds.map((id) => db.veiculos.find((v) => v.id === id)).filter((v): v is NonNullable<typeof v> => Boolean(v));
  const ent = o.entrega;
  const meses = Math.min(
    MAX_WARRANTY_MONTHS,
    Math.max(1, Math.round(o.garantiaMeses ?? (db.config.garantiaPadrao || MAX_WARRANTY_MONTHS))),
  );
  const lotes = [...new Set(o.consumos.map((x) => x.lote))].join(', ') || 'Conforme catálogo técnico';

  const recs = db.financeiro.filter((f) => f.ref === o.id && f.tipo === 'receber' && !f.cancelado);
  const paidRecs = recs.filter((f) => f.pago);
  const isPaid = recs.length > 0 && paidRecs.length === recs.length;
  const formaLabel = o.formaPagamento ? `${CONDICOES[o.condicao].nome} · ${o.formaPagamento}` : CONDICOES[o.condicao].nome;
  const payStatus = isPaid
    ? '<span style="color:#15803D;font-weight:700">✓ PAGAMENTO JÁ EXECUTADO</span>'
    : 'Conforme condição acordada';

  const headerBox = `<div style="border:1.5px solid #111214;border-radius:8px;padding:10px 12px;font-size:9pt;line-height:1.55">
    <b>Cliente:</b> ${esc(c?.nome ?? '—')} · ${esc(formatDoc(c?.doc))}<br>
    <b>Veículos / bens:</b> ${vs.map((v) => `${esc(v.placa)}${v.placasAdicionais && v.placasAdicionais.length > 0 ? ` <span style="font-size:7.5pt;color:#52525B">(${v.placasAdicionais.map((p) => esc(p)).join(' · ')})</span>` : ''} (${esc(v.tipo)})`).join(', ') || '—'} · <b>Rastreio:</b> ${esc(o.rastreio ?? orderCode(o))}<br>
    <b>Pagamento:</b> ${esc(formaLabel)} · <b>Status financeiro:</b> ${payStatus}<br>
    <b>Prazo de garantia:</b> <b>${esc(meses)} ${meses === 1 ? 'mês' : 'meses'} (máx. 90 dias)</b>${o.garantiaAte ? ` (válida até <b>${esc(formatDateBr(o.garantiaAte))}</b>)` : ''} · <b>Lotes aplicados:</b> ${esc(lotes)}
    ${ent?.recebedor ? `<br><b>Entregue em:</b> ${esc(formatDateTimeBr(ent.concluidoEm))} · <b>Recebedor:</b> ${esc(ent.recebedor)}` : ''}
  </div>`;

  const itemRows = o.itens.map((i) => [
    i.sub ?? '—',
    i.veiculoPlaca ? `[${i.veiculoPlaca}] ${i.desc}` : i.desc,
    formatNum(i.qtd, i.qtd % 1 ? 2 : 0),
    UN_CURTA[i.unid] ?? i.unid,
  ]);
  const chkRows = CHECKLIST.map((label, idx) => [label, ent?.checklist?.[idx] ? '✔ Conforme' : '—']);

  const terms = `<div style="margin-top:10px;border:1px solid #d1d5db;border-radius:8px;padding:10px 12px;font-size:8.5pt;line-height:1.5;color:#333">
    <b>Termos da Garantia:</b> A empresa ${esc(db.config.empresa)} (CNPJ ${esc(db.config.cnpj)}) garante a aderência, integridade de impressão/corte e refletividade conforme especificações do fabricante pelo prazo indicado acima, excetuando-se danos por colisão, abrasão mecânica, solventes corrosivos ou aplicação em superfície sem preparo adequado.
  </div>`;

  const signs = `<div style="display:flex;gap:32px;margin-top:28px;font-size:9pt">
    <div style="flex:1;border-top:1px solid #111214;padding-top:4px;text-align:center">${esc(ent?.recebedor || c?.nome || 'Recebedor')}<br>Assinatura de recebimento</div>
    <div style="flex:1;border-top:1px solid #111214;padding-top:4px;text-align:center">${esc(db.config.empresa)}<br>Responsável técnico</div>
  </div>`;

  return wrapA4Document(`${docHead(db, 'TERMO DE ENTREGA E CERTIFICADO DE GARANTIA', `${orderCode(o)}${o.nf ? ` · ${o.nf.modelo} ${o.nf.numero}` : ''}`)}${headerBox}${tableHtml(
    [{ t: 'Sub-código' }, { t: 'Serviço / Material aplicado' }, { t: 'Qtd', align: 'right' }, { t: 'Un.' }],
    itemRows,
  )}<h4 style="margin:12px 0 4px;font-size:10pt">Lista de verificação técnica</h4>${tableHtml(
    [{ t: 'Item verificado' }, { t: 'Situação' }],
    chkRows,
  )}${terms}${signs}${docFoot(db, operatorName)}`);
}

export function buildReceiptHtml(db: ErpDatabase, entryId: string, operatorName: string): string {
  const f = db.financeiro.find((x) => x.id === entryId);
  if (!f) return '<p>Lançamento não encontrado.</p>';
  const cfg = db.config;
  const isRec = f.tipo === 'receber';
  const cli = f.clienteId ? db.clientes.find((c) => c.id === f.clienteId) : undefined;
  const forn = f.fornecedorId ? db.fornecedores.find((x) => x.id === f.fornecedorId) : undefined;
  const pagador = isRec ? (cli?.nome ?? 'Cliente') : cfg.empresa;
  const docPag = isRec ? (cli?.doc ?? '') : cfg.cnpj;
  const recebedor = isRec ? cfg.empresa : (forn?.nome ?? f.descricao);
  const docRec = isRec ? cfg.cnpj : (forn?.doc ?? '');
  const who = isRec ? pagador : recebedor;
  const whoDoc = isRec ? docPag : docRec;

  const copyHtml = (via: number) => `<section style="border:1px solid #111214;border-radius:8px;padding:12px;margin-bottom:10px">
    ${docHead(db, isRec ? 'RECIBO DE RECEBIMENTO' : 'COMPROVANTE DE PAGAMENTO', `${f.recibo ?? f.codigo} · ${via}ª via`)}
    <div style="display:flex;justify-content:space-between;align-items:center;margin:6px 0 10px">
      <div style="font-size:9pt">Documento: <b>${esc(f.codigo)}</b>${f.refCodigo ? ` · Ref. ${esc(f.refCodigo)}` : ''}${f.documento ? ` · ${esc(f.documento)}` : ''}</div>
      <div style="font-size:14pt;font-weight:800;border:2px solid #111214;padding:3px 10px">${esc(formatBrl(f.valorCents))}</div>
    </div>
    <p style="font-size:10pt;line-height:1.6">
      ${isRec ? 'Recebemos de' : 'Pagamos a'} <b>${esc(who)}</b>${whoDoc ? ` (${esc(formatDoc(whoDoc))})` : ''} a importância de <b>${esc(formatBrl(f.valorCents))}</b> (<i>${esc(extensoBrl(f.valorCents))}</i>), referente a <b>${esc(f.descricao)}</b> (${esc(f.categoria)}), liquidado via <b>${esc(f.forma ?? '—')}</b> em <b>${esc(formatDateBr(f.pagoEm))}</b>.
    </p>
    <div style="display:flex;justify-content:space-between;align-items:flex-end;margin-top:24px;font-size:9pt">
      <span>${esc(cfg.cidade)}, ${esc(formatDateBr(f.pagoEm ?? f.vencimento))}</span>
      <span style="width:45%;border-top:1px solid #111214;padding-top:4px;text-align:center">${esc(recebedor)}<br>${esc(docRec ? formatDoc(docRec) : operatorName)}</span>
    </div>
  </section>`;

  return wrapA4Document(`${copyHtml(1)}<div style="text-align:center;font-size:8pt;color:#666;margin:6px 0">- - - - - - - - - - - - - - - - - - - -</div>${copyHtml(2)}`);
}

export function buildClientStatementHtml(db: ErpDatabase, clientId: string, operatorName: string): string {
  const c = db.clientes.find((x) => x.id === clientId);
  if (!c) return '<p>Cliente não encontrado.</p>';
  const ps = db.pedidos.filter((p) => p.clienteId === clientId).sort((a, b) => a.criado - b.criado);
  const fin = db.financeiro
    .filter((f) => f.clienteId === clientId && f.tipo === 'receber' && !f.cancelado)
    .sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  const openCents = fin.filter((f) => !f.pago).reduce((a, f) => a + f.valorCents, 0);

  return wrapA4Document(`${docHead(db, 'EXTRATO DO CLIENTE', c.nome)}
  <div style="border:1px solid #d1d5db;border-radius:8px;padding:8px 12px;font-size:9pt">
    <b>${esc(c.nome)}</b> · ${esc(formatDoc(c.doc))} · ${esc([c.endereco, c.cidade].filter(Boolean).join(' · '))}
  </div>
  <h4 style="margin:12px 0 4px;font-size:10pt">Pedidos e orçamentos</h4>
  ${tableHtml(
    [{ t: 'Código' }, { t: 'Orçamento' }, { t: 'Data' }, { t: 'Fase' }, { t: 'Nota fiscal' }, { t: 'Valor', align: 'right' }],
    ps.map((p) => [
      orderCode(p),
      p.codigo,
      formatDateBr(isoOfTs(p.criado)),
      formatOrderPhase(p.fase),
      p.nf ? `${p.nf.modelo} ${p.nf.numero}` : '—',
      formatBrl(p.totalCents ?? calcOrderTotals(p, db).totalCents),
    ]),
  )}
  <h4 style="margin:12px 0 4px;font-size:10pt">Títulos financeiros</h4>
  ${tableHtml(
    [{ t: 'Código' }, { t: 'Descrição' }, { t: 'Vencimento' }, { t: 'Situação' }, { t: 'Valor', align: 'right' }],
    fin.map((f) => [
      f.codigo,
      f.descricao,
      formatDateBr(f.vencimento),
      f.pago ? `Pago em ${formatDateBr(f.pagoEm)} · ${f.forma ?? ''}` : 'Em aberto',
      formatBrl(f.valorCents),
    ]),
    ['', '', '', 'Total em aberto', formatBrl(openCents)],
  )}
  ${
    openCents > 0
      ? docPixPaymentHtml(db, {
          amountCents: openCents,
          txid: c.codigo,
          description: `Quitacao extrato ${c.codigo}`,
          heading: 'PAGAMENTO VIA PIX — SALDO EM ABERTO',
          note: `Valor total consolidado em aberto para quitação imediata`,
        })
      : ''
  }
  ${docFoot(db, operatorName)}`);
}

export function buildReportHtml(
  title: string,
  subtitle: string,
  cols: ReadonlyArray<{ t: string; align?: 'right' } | string>,
  rows: ReadonlyArray<ReadonlyArray<string>>,
  foot: ReadonlyArray<string> | undefined,
  operatorName: string,
  db?: ErpDatabase,
): string {
  const normalizedCols = cols.map((c) => (typeof c === 'string' ? { t: c } : c));
  const companyBanner = db
    ? docHead(db, title.toUpperCase(), subtitle)
    : `<header style="border-bottom:2px solid #18181b;padding-bottom:10px;margin-bottom:14px">
        <div style="font-size:13pt;font-weight:700;letter-spacing:0.04em">${esc(title.toUpperCase())}</div>
        <div style="font-size:8.5pt;color:#52525b;margin-top:2px">${esc(subtitle)}</div>
      </header>`;
  const footerBanner = db
    ? docFoot(db, operatorName)
    : `<footer style="margin-top:16px;border-top:1px solid #999;padding-top:6px;font-size:8pt;color:#555">Emitido por ${esc(operatorName)}</footer>`;

  return wrapA4Document(`${companyBanner}${tableHtml(normalizedCols, rows, foot)}${footerBanner}`);
}

/** Gera relatório A4 específico e completo de um único evento da trilha de auditoria. */
export function buildAuditEntryReportHtml(
  db: ErpDatabase,
  entry: AuditEntry,
  operatorName: string,
): string {
  const integrity = verifyAuditChain(db);
  const safeTs = Number.isFinite(entry.ts) ? entry.ts : Date.now();
  const isoUtc = new Date(safeTs).toISOString();
  const extraEntries =
    entry.extra && typeof entry.extra === 'object' && !Array.isArray(entry.extra)
      ? Object.entries(entry.extra)
      : [];

  const mainRows: string[][] = [
    ['Sequência do evento', `#${entry.n}`],
    ['ID do registro', entry.id],
    ['Data e hora local', formatDateTimeSecBr(safeTs)],
    ['Timestamp UNIX / ISO UTC', `${safeTs} · ${isoUtc}`],
    ['Usuário responsável', entry.user],
    ['Ação registrada', entry.acao],
    ['Entidade afetada', entry.entidade],
    ['Referência', entry.ref],
    ['Detalhe completo', entry.detalhe],
    ['Hash atual (cadeia)', entry.hash],
    ['Hash anterior (prev)', entry.prev],
    ['Integridade da trilha', integrity.ok ? `Íntegra (${integrity.count} evento(s) encadeados)` : `Falha detectada no evento #${(integrity.brokenAt ?? 0) + 1}`],
  ];

  const extraSection =
    extraEntries.length > 0
      ? `<h4 style="margin:14px 0 4px;font-size:10pt">Metadados adicionais do evento</h4>${tableHtml(
          [{ t: 'Chave' }, { t: 'Valor' }],
          extraEntries.map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]),
        )}`
      : '';

  return wrapA4Document(`${docHead(db, 'RELATÓRIO INDIVIDUAL DE AUDITORIA', `Evento #${entry.n} · ${entry.acao} · Ref. ${entry.ref}`)}${tableHtml(
    [{ t: 'Campo do registro' }, { t: 'Informação auditada' }],
    mainRows,
  )}${extraSection}${docFoot(db, operatorName)}`);
}

/** Gera documento PDF oficial de Chave de Recuperação de Acesso (exibida uma única vez na criação/emissão). */
export function buildRecoveryKeyPdfHtml(
  db: ErpDatabase,
  payload: {
    readonly userName: string;
    readonly userLogin: string;
    readonly userCode: string;
    readonly userRoleLabel: string;
    readonly recoveryKey: string;
  },
  operatorName: string,
): string {
  const detailsRows: string[][] = [
    ['Titular da conta', payload.userName],
    ['Código interno', payload.userCode],
    ['Usuário de acesso', `@${payload.userLogin}`],
    ['Perfil atribuído', payload.userRoleLabel],
    ['Proteção criptográfica', 'PBKDF2-HMAC-SHA256 (210.000 iterações · salt 128 bits)'],
    ['Regra de desbloqueio', 'Habilitada automaticamente na tela de login após 3 tentativas incorretas de senha'],
  ];

  const keyBox = `<div style="margin-top:16px;border:1.5px solid #18181b;border-radius:10px;padding:16px 18px;background:#fafafa;text-align:center">
    <div style="font-size:7.8pt;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#52525b">
      Código Único de Recuperação de Acesso
    </div>
    <div style="margin-top:8px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:17pt;font-weight:800;letter-spacing:0.14em;color:#18181b">
      ${esc(payload.recoveryKey)}
    </div>
    <div style="margin-top:8px;font-size:8pt;color:#52525b;line-height:1.5">
      Salve ou imprima este documento em local seguro. Por segurança, o sistema armazena apenas o hash criptográfico desta chave e jamais exibirá este código novamente. Após o uso, uma nova chave é gerada automaticamente.
    </div>
  </div>`;

  return wrapA4Document(
    `${docHead(
      db,
      'CHAVE DE RECUPERAÇÃO DE ACESSO',
      `${payload.userCode} · @${payload.userLogin}`,
    )}${tableHtml(
      [{ t: 'Parâmetro de segurança' }, { t: 'Registro vinculado' }],
      detailsRows,
    )}${keyBox}${docFoot(db, operatorName)}`,
  );
}
