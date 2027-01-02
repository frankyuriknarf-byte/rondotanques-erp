import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ClientFormModal } from '../src/components/clients/ClientModals.js';
import { ClientServiceHistoryModal } from '../src/components/clients/ClientServiceHistoryModal.js';
import { ContextMenuProvider } from '../src/components/common/ContextMenu.js';
import { buildGoogleMapsUrl } from '../src/domain/brLookup.js';
import { addDaysIso, todayIso } from '../src/domain/dates.js';
import { formatBrl } from '../src/domain/money.js';
import {
  checkPaymentChargeStatus,
  createDynamicPaymentCharge,
  isPaymentGatewayConfigured,
  isValidGatewayWebhookUrl,
  UNCONFIGURED_GATEWAY_MESSAGE,
} from '../src/domain/paymentGateway.js';
import { createBlankDb } from '../src/domain/seed.js';
import type { Client, ErpDatabase, FinancialEntry, Order } from '../src/domain/types.js';
import { loadAttachmentPayload } from '../src/store/attachmentsStore.js';
import { AUTH_STORAGE_KEY, DEFAULT_YURIKNARF_ADMIN } from '../src/store/authService.js';
import { ErpProvider } from '../src/store/erpStore.js';
import { STORAGE_KEY } from '../src/store/persistence.js';
import { ClientsView } from '../src/views/ClientsView.js';
import { FinanceView } from '../src/views/FinanceView.js';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

function brlText(cents: number): string {
  return formatBrl(cents).replace(/\u00a0/g, ' ');
}

function renderWithProviders(
  ui: React.ReactElement,
  db: ErpDatabase,
  opts: { authenticated?: boolean } = {},
) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  if (opts.authenticated) {
    localStorage.setItem(
      AUTH_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        users: [DEFAULT_YURIKNARF_ADMIN],
        currentUserId: DEFAULT_YURIKNARF_ADMIN.id,
        failedAttempts: {},
      }),
    );
  }
  return render(
    <ErpProvider>
      <ContextMenuProvider>{ui}</ContextMenuProvider>
    </ErpProvider>,
  );
}

function makeBaseDb(): { db: ErpDatabase; client: Client; approvedOrder: Order } {
  const db = createBlankDb();
  const client: Client = {
    id: 'cli-maps-1',
    codigo: 'CLI-0001',
    tipo: 'PJ',
    nome: 'Auto Posto Brasil',
    doc: '12345678000195',
    fone: '69999990000',
    email: 'financeiro@postobrasil.com.br',
    cidade: 'Vilhena/RO',
    endereco: 'Avenida Juraci Correia Muller, 1234 · São Paulo',
    numero: '1234',
    bairro: 'São Paulo',
    cep: '76987-318',
    criado: new Date('2026-01-05T10:00:00').getTime(),
  };

  const approvedOrder: Order = {
    id: 'ord-pix-1',
    codigo: 'ORC-0001',
    ov: 'OV-0001',
    clienteId: client.id,
    veiculoIds: [],
    itens: [],
    desconto: 0,
    freteCents: 0,
    condicao: 'avista',
    prazoDias: 2,
    validade: '2026-03-10',
    entregaTipo: 'instalacao',
    prioridade: 'normal',
    obs: '',
    fase: 'producao',
    prodEtapa: 1,
    enviado: true,
    criado: new Date('2026-03-01T10:00:00').getTime(),
    aprovadoEm: new Date('2026-03-01T11:00:00').getTime(),
    totalCents: 120_000,
    vendedor: 'Admin',
    retrabalhos: 0,
    historico: [],
    consumos: [],
    inspecoes: [],
  };

  db.clientes.push(client);
  db.pedidos.push(approvedOrder);
  return { db, client, approvedOrder };
}

function buildFinanceFixtureDb(): ErpDatabase {
  const { db, client, approvedOrder } = makeBaseDb();
  const today = todayIso();
  const currentMonth = today.slice(0, 7);
  const [yrStr = '2026', moStr = '01'] = currentMonth.split('-');
  const yr = Number(yrStr);
  const mo = Number(moStr);
  const prevMonthDate = new Date(yr, mo - 2, 15);
  const prevMonth = `${prevMonthDate.getFullYear()}-${String(prevMonthDate.getMonth() + 1).padStart(2, '0')}`;
  const prevYearMonth = `${yr - 1}-05`;
  const lastDay = new Date(yr, mo, 0).getDate();
  const lastDayIso = `${currentMonth}-${String(lastDay).padStart(2, '0')}`;
  const nextMonthDate = new Date(yr, mo, 1);
  const nextMonthFirstIso = `${nextMonthDate.getFullYear()}-${String(nextMonthDate.getMonth() + 1).padStart(2, '0')}-01`;

  const entries: FinancialEntry[] = [
    {
      id: 'fin-rec-prev-overdue',
      codigo: 'FIN-101',
      tipo: 'receber',
      descricao: 'Atrasado mes anterior cliente',
      categoria: 'Receita de vendas/serviços',
      valorCents: 90_000,
      vencimento: `${prevMonth}-10`,
      pago: false,
      ref: approvedOrder.id,
      refCodigo: approvedOrder.ov ?? approvedOrder.codigo,
      clienteId: client.id,
      criado: Date.now(),
    },
    {
      id: 'fin-rec-cur-paid',
      codigo: 'FIN-102',
      tipo: 'receber',
      descricao: 'Recebido no limite final do mes',
      categoria: 'Receita de vendas/serviços',
      valorCents: 200_000,
      vencimento: lastDayIso,
      pago: true,
      pagoEm: `${lastDayIso}T23:59:59`,
      forma: 'PIX',
      ref: approvedOrder.id,
      refCodigo: approvedOrder.ov ?? approvedOrder.codigo,
      clienteId: client.id,
      criado: Date.now(),
    },
    {
      id: 'fin-rec-next-month',
      codigo: 'FIN-103',
      tipo: 'receber',
      descricao: 'Recebido primeiro segundo proximo mes',
      categoria: 'Receita de vendas/serviços',
      valorCents: 500_000,
      vencimento: nextMonthFirstIso,
      pago: true,
      pagoEm: `${nextMonthFirstIso}T00:00:00`,
      forma: 'PIX',
      ref: approvedOrder.id,
      clienteId: client.id,
      criado: Date.now(),
    },
    {
      id: 'fin-rec-cur-open-pix',
      codigo: 'FIN-104',
      tipo: 'receber',
      descricao: 'Saldo OS para baixa com comprovante',
      categoria: 'Receita de vendas/serviços',
      valorCents: 120_000,
      vencimento: today,
      pago: false,
      forma: 'PIX',
      ref: approvedOrder.id,
      refCodigo: approvedOrder.ov ?? approvedOrder.codigo,
      clienteId: client.id,
      criado: Date.now(),
    },
    {
      id: 'fin-pag-prev-open',
      codigo: 'FIN-201',
      tipo: 'pagar',
      descricao: 'Energia eletrica mes anterior',
      categoria: 'Despesas fixas',
      valorCents: 45_000,
      vencimento: `${prevMonth}-20`,
      pago: false,
      criado: Date.now(),
    },
    {
      id: 'fin-pag-due-soon',
      codigo: 'FIN-202',
      tipo: 'pagar',
      descricao: 'Aluguel vencendo em 3 dias',
      categoria: 'Despesas fixas',
      valorCents: 30_000,
      vencimento: addDaysIso(today, 3),
      pago: false,
      criado: Date.now(),
    },
    {
      id: 'fin-pag-cur-paid',
      codigo: 'FIN-203',
      tipo: 'pagar',
      descricao: 'Insumos pagos no mes',
      categoria: 'Matéria-prima / Insumos',
      valorCents: 50_000,
      vencimento: `${currentMonth}-01`,
      pago: true,
      pagoEm: `${currentMonth}-01T00:00:00`,
      forma: 'Transferência',
      criado: Date.now(),
    },
    {
      id: 'fin-pag-prev-year',
      codigo: 'FIN-204',
      tipo: 'pagar',
      descricao: 'Despesa ano passado',
      categoria: 'Despesas fixas',
      valorCents: 25_000,
      vencimento: `${prevYearMonth}-12`,
      pago: true,
      pagoEm: `${prevYearMonth}-12`,
      forma: 'Dinheiro',
      criado: Date.now(),
    },
  ];

  db.financeiro.push(...entries);
  return db;
}

describe('Google Maps URL precision and client address fields', () => {
  it('ignores unverified CEP centroids, converts middots to commas, and includes house number, bairro, CEP, and Brasil', () => {
    const unverifiedUrl = buildGoogleMapsUrl({
      endereco: 'Avenida Juraci Correia Muller · Centro',
      numero: '1234',
      bairro: 'São Paulo',
      cidade: 'Vilhena/RO',
      cep: '76987318',
      lat: -12.7405,
      lng: -60.1458,
    });
    expect(unverifiedUrl).toBe(
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        'Avenida Juraci Correia Muller, Centro, 1234, São Paulo, Vilhena - RO, 76987-318, Brasil',
      )}`,
    );
    expect(unverifiedUrl).not.toContain('-12.7405');
    expect(unverifiedUrl).not.toContain('%C2%B7');

    // Only verifiedCoords === true uses lat,lng
    expect(
      buildGoogleMapsUrl({
        endereco: 'Avenida Juraci Correia Muller',
        cidade: 'Vilhena/RO',
        lat: -12.7405,
        lng: -60.1458,
        verifiedCoords: true,
      }),
    ).toBe('https://www.google.com/maps/search/?api=1&query=-12.7405,-60.1458');

    expect(
      buildGoogleMapsUrl({
        endereco: 'Avenida Juraci Correia Muller',
        lat: 0,
        lng: 0,
        verifiedCoords: true,
      }),
    ).toContain('Avenida%20Juraci%20Correia%20Muller');

    expect(buildGoogleMapsUrl({ endereco: '   ', cidade: '', cep: '' })).toBeNull();
  });

  it('provides dedicated Número and Bairro inputs in ClientFormModal and reuses buildGoogleMapsUrl in ClientsView and history modal', () => {
    const { db, client } = makeBaseDb();
    const onClose = vi.fn();

    const { unmount } = renderWithProviders(
      <ClientFormModal open editing={client} onClose={onClose} />,
      db,
    );

    const streetInput = screen.getByLabelText<HTMLInputElement>('Logradouro / Rua');
    const numInput = screen.getByLabelText<HTMLInputElement>('Número');
    const bairroInput = screen.getByLabelText<HTMLInputElement>('Bairro');
    expect(streetInput.value).toBe('Avenida Juraci Correia Muller');
    expect(numInput.value).toBe('1234');
    expect(bairroInput.value).toBe('São Paulo');

    fireEvent.change(numInput, { target: { value: '1500' } });
    const mapsLink = screen.getByRole('link', { name: /Abrir no Google Maps/i });
    const decodedHref = decodeURIComponent(mapsLink.getAttribute('href') ?? '');
    expect(decodedHref).toContain('Avenida Juraci Correia Muller, 1500, São Paulo, Vilhena - RO, 76987-318, Brasil');
    expect(decodedHref).not.toContain('·');

    fireEvent.click(screen.getByRole('button', { name: /Atualizar cliente/i }));
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as ErpDatabase;
    const saved = stored.clientes.find((c) => c.id === client.id);
    expect(saved?.numero).toBe('1500');
    expect(saved?.bairro).toBe('São Paulo');
    expect(saved?.endereco).toBe('Avenida Juraci Correia Muller, 1500, São Paulo');
    unmount();

    // ClientsView drawer link
    const { unmount: unmountView } = renderWithProviders(<ClientsView onOpenOrder={vi.fn()} />, db);
    fireEvent.click(screen.getByText(client.nome));
    const drawerHref = decodeURIComponent(
      within(screen.getByRole('dialog')).getByRole('link', { name: /Google Maps/i }).getAttribute('href') ?? '',
    );
    expect(drawerHref).toContain('Avenida Juraci Correia Muller, 1234, São Paulo, Vilhena - RO, 76987-318, Brasil');
    unmountView();

    // ClientServiceHistoryModal link
    render(
      <ClientServiceHistoryModal client={client} db={db} onClose={vi.fn()} onOpenOrder={vi.fn()} />,
    );
    const historyHref = decodeURIComponent(
      screen.getByRole('link', { name: /Google Maps/i }).getAttribute('href') ?? '',
    );
    expect(historyHref).toContain('Avenida Juraci Correia Muller, 1234, São Paulo, Vilhena - RO, 76987-318, Brasil');
  });
});

describe('paymentGateway adapter', () => {
  it('validates HTTPS webhook URLs (allowing HTTP only on localhost) and rejects credentials', () => {
    expect(isValidGatewayWebhookUrl('https://pay.rondotanques.com.br/webhook')).toBe(true);
    expect(isValidGatewayWebhookUrl('http://localhost:8787/pix')).toBe(true);
    expect(isValidGatewayWebhookUrl('http://127.0.0.1:3000/pix')).toBe(true);
    expect(isValidGatewayWebhookUrl('http://pay.insecure.example/pix')).toBe(false);
    expect(isValidGatewayWebhookUrl('https://user:pass@pay.example.com/pix')).toBe(false);
    expect(isValidGatewayWebhookUrl('javascript:alert(1)')).toBe(false);
    expect(isPaymentGatewayConfigured({ webhookUrl: '' })).toBe(false);
    expect(isPaymentGatewayConfigured({ webhookUrl: 'http://example.com' })).toBe(false);
    expect(isPaymentGatewayConfigured({ webhookUrl: 'https://api.asaas.com/v3' })).toBe(true);
  });

  it('returns honest unconfigured error when VITE_PAYMENT_WEBHOOK_URL is absent', async () => {
    const res = await createDynamicPaymentCharge(
      { amountCents: 10_000, txid: 'OV0001', description: 'Teste Pix', method: 'pix' },
      { webhookUrl: '' },
    );
    expect(res).toEqual({
      ok: false,
      configured: false,
      error: UNCONFIGURED_GATEWAY_MESSAGE,
    });

    const statusRes = await checkPaymentChargeStatus('chg-1', { webhookUrl: '' });
    expect(statusRes).toEqual({
      ok: false,
      configured: false,
      error: UNCONFIGURED_GATEWAY_MESSAGE,
    });
  });

  it('handles mocked webhook success, status polling, HTTP failure, and network error', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            chargeId: 'chg-99',
            status: 'pendente',
            qrCodePayload: '000201010212...',
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            chargeId: 'chg-99',
            status: 'paid',
            endToEndId: 'E1234567890',
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 502 }))
      .mockRejectedValueOnce(new TypeError('network down'));

    const cfg = { webhookUrl: 'https://gateway.example.com/api', fetchImpl: fetchMock };
    const created = await createDynamicPaymentCharge(
      { amountCents: 25_000, txid: 'OV0099', description: 'Serviço', method: 'pix' },
      cfg,
    );
    expect(created).toEqual({
      ok: true,
      configured: true,
      chargeId: 'chg-99',
      status: 'pendente',
      qrCodePayload: '000201010212...',
    });

    const checked = await checkPaymentChargeStatus('chg-99', cfg);
    expect(checked).toEqual({
      ok: true,
      configured: true,
      chargeId: 'chg-99',
      status: 'pago',
      endToEndId: 'E1234567890',
    });

    const failedHttp = await checkPaymentChargeStatus('chg-99', cfg);
    expect(failedHttp).toEqual({
      ok: false,
      configured: true,
      error: 'Falha no provedor de pagamento (HTTP 502).',
    });

    const failedNet = await checkPaymentChargeStatus('chg-99', cfg);
    expect(failedNet).toEqual({
      ok: false,
      configured: true,
      error: 'Não foi possível comunicar com o provedor de pagamento.',
    });
  });
});

describe('FinanceView monthly reset, carryover alerts, history filters, and Pix receipt upload', () => {
  it('resets KPIs strictly to month boundary, surfaces clickable carryover alerts, and filters history by Dia/Mês/Ano/Período', () => {
    const db = buildFinanceFixtureDb();
    const today = todayIso();
    const prevYear = String((Number(today.slice(0, 4)) || 2026) - 1);

    renderWithProviders(<FinanceView />, db);

    // Current month KPIs strictly exclude nextMonthFirstIso T00:00:00 (R$ 5.000)
    expect(screen.getByTestId('finance-kpi-rec-month')).toHaveTextContent(brlText(200_000));
    expect(screen.getByTestId('finance-kpi-desp-month')).toHaveTextContent(brlText(50_000));
    expect(screen.getByTestId('finance-kpi-saldo-month')).toHaveTextContent(brlText(150_000));

    // All three carryover alerts rendered with accurate counts & values
    const alertBar = screen.getByTestId('finance-carryover-alerts');
    const overdueBtn = within(alertBar).getByTestId('alert-prior-overdue-receber');
    const priorPayBtn = within(alertBar).getByTestId('alert-prior-open-pagar');
    const dueSoonBtn = within(alertBar).getByTestId('alert-due-soon-pagar');
    expect(overdueBtn).toHaveTextContent('1');
    expect(overdueBtn).toHaveTextContent(brlText(90_000));
    expect(priorPayBtn).toHaveTextContent('1');
    expect(priorPayBtn).toHaveTextContent(brlText(45_000));
    expect(dueSoonBtn).toHaveTextContent('1');
    expect(dueSoonBtn).toHaveTextContent(brlText(30_000));

    // Default Todos view keeps prior-month overdue receivable visible!
    expect(screen.getByText('Atrasado mes anterior cliente')).toBeInTheDocument();

    // Clicking overdue alert switches to A receber filtered strictly to prior-month overdue
    fireEvent.click(overdueBtn);
    expect(screen.getByText('Atrasado mes anterior cliente')).toBeInTheDocument();
    expect(screen.queryByText('Recebido no limite final do mes')).not.toBeInTheDocument();

    // Clicking prior payables alert switches to A pagar filtered to prior-month open costs
    fireEvent.click(priorPayBtn);
    expect(screen.getByText('Energia eletrica mes anterior')).toBeInTheDocument();
    expect(screen.queryByText('Aluguel vencendo em 3 dias')).not.toBeInTheDocument();

    // Clicking due-soon alert switches to A pagar filtered to due in 7 days
    fireEvent.click(dueSoonBtn);
    expect(screen.getByText('Aluguel vencendo em 3 dias')).toBeInTheDocument();
    expect(screen.queryByText('Energia eletrica mes anterior')).not.toBeInTheDocument();

    // Clear filter and exercise Dia / Mês / Ano / Período selectors
    fireEvent.click(screen.getByTestId('clear-carryover-filter'));
    const periodGroup = screen.getByRole('group', { name: 'Filtrar lançamentos por período' });

    fireEvent.click(within(periodGroup).getByRole('button', { name: 'Ano' }));
    fireEvent.change(screen.getByLabelText('Filtrar lançamentos por ano'), {
      target: { value: prevYear },
    });
    expect(screen.getByText('Despesa ano passado')).toBeInTheDocument();
    expect(screen.queryByText('Aluguel vencendo em 3 dias')).not.toBeInTheDocument();

    fireEvent.click(within(periodGroup).getByRole('button', { name: 'Dia' }));
    fireEvent.change(screen.getByLabelText('Filtrar lançamentos por dia'), {
      target: { value: addDaysIso(today, 3) },
    });
    expect(screen.getByText('Aluguel vencendo em 3 dias')).toBeInTheDocument();
    expect(screen.queryByText('Despesa ano passado')).not.toBeInTheDocument();

    fireEvent.click(within(periodGroup).getByRole('button', { name: 'Período' }));
    fireEvent.change(screen.getByLabelText('Data inicial dos lançamentos'), {
      target: { value: `${prevYear}-05-01` },
    });
    fireEvent.change(screen.getByLabelText('Data final dos lançamentos'), {
      target: { value: `${prevYear}-05-31` },
    });
    expect(screen.getByText('Despesa ano passado')).toBeInTheDocument();
  });

  it('supports uploading a Pix receipt image/PDF in Registrar baixa, persists attachment metadata, and shows honest gateway status note', async () => {
    const db = buildFinanceFixtureDb();
    renderWithProviders(<FinanceView />, db, { authenticated: true });

    const rowText = screen.getByText('Saldo OS para baixa com comprovante');
    const row = rowText.closest('tr');
    if (!row) throw new Error('Expected ledger row');
    fireEvent.click(within(row).getByRole('button', { name: /Baixar/i }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByTestId('gateway-status-note')).toHaveTextContent(
      /VITE_PAYMENT_WEBHOOK_URL/,
    );

    const fileInput = within(dialog).getByTestId<HTMLInputElement>('settle-receipt-input');
    const pdfFile = new File(['%PDF-1.4 comprovante pix'], 'comprovante-pix.pdf', {
      type: 'application/pdf',
    });
    fireEvent.change(fileInput, { target: { files: [pdfFile] } });

    await waitFor(() => {
      expect(within(dialog).getByTestId('settle-receipt-preview')).toHaveTextContent(
        'comprovante-pix.pdf',
      );
    });

    // Confirm without typing E2E text — uploaded receipt validates & settles cleanly
    fireEvent.click(within(dialog).getByRole('button', { name: /Confirmar pagamento/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    let settled: ErpDatabase['financeiro'][number] | undefined;
    await waitFor(() => {
      const savedDb = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as ErpDatabase;
      settled = savedDb.financeiro.find((f) => f.id === 'fin-rec-cur-open-pix');
      expect(settled?.pago).toBe(true);
      expect(settled?.comprovanteNome).toBe('comprovante-pix.pdf');
      expect(settled?.comprovanteAnexoId).toBeTruthy();
    });

    if (settled?.comprovanteAnexoId) {
      const payload = await loadAttachmentPayload(settled.comprovanteAnexoId);
      expect(payload).toContain('data:application/pdf');
    }

    expect(screen.getByRole('button', { name: /Ver comprovante FIN-104/i })).toBeInTheDocument();
  });
});
