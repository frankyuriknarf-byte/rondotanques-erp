import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AppShell, NAV_ITEMS } from '../src/components/layout/AppShell.js';
import { PixPaymentCard } from '../src/components/finance/PixPaymentCard.js';
import { QuoteModal } from '../src/components/orders/QuoteModal.js';
import {
  DEFAULT_DESCONTO_MAX_PCT,
  DEFAULT_GARANTIA_MESES,
  DEFAULT_MARGEM_MIN_PCT,
  DEFAULT_PERDA_MATERIAL_PCT,
  PERFIS,
} from '../src/domain/constants.js';
import { buildRadialHubItems } from '../src/domain/radialHub.js';
import { createBlankDb } from '../src/domain/seed.js';
import type { ErpDatabase, Order } from '../src/domain/types.js';
import { setCloudDirty, setCloudToken, setStoredCloudRev } from '../src/store/cloudSync.js';
import { ErpProvider, useErp } from '../src/store/erpStore.js';
import { STORAGE_KEY } from '../src/store/persistence.js';

const originalFetch = globalThis.fetch;

afterEach(() => {
  cleanup();
  localStorage.clear();
  setCloudToken(null);
  setCloudDirty(false);
  setStoredCloudRev(0);
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

function buildSeededDb(orderPhase: Order['fase'] = 'producao'): ErpDatabase {
  const db = createBlankDb();
  db.clientes.push({
    id: 'cli-1',
    codigo: 'CLI-0001',
    nome: 'Transportes Vilhena Ltda',
    tipo: 'PJ',
    doc: '12345678000195',
    fone: '69999990000',
    email: 'frota@vilhena.demo',
    cidade: 'Vilhena/RO',
    endereco: 'Av. Major Amarante, 100',
    criado: 1_765_000_000_000,
  });
  db.produtos.push({
    id: 'prd-1',
    codigo: 'PRD-0001',
    sku: 'FX-LAT',
    nome: 'Faixa refletiva lateral',
    categoria: 'Faixa refletiva veicular',
    unidade: 'ml',
    materialId: '',
    consumo: 0,
    precoCents: 2_500,
    custoMOCents: 0,
    perda: 8,
    larguraPadrao: 0,
    alturaPadrao: 0,
    inativo: false,
  });
  db.pedidos.push({
    id: 'ord-1',
    codigo: 'ORC-00001',
    ov: orderPhase === 'orcamento' ? '' : 'OV-00001',
    clienteId: 'cli-1',
    veiculoIds: [],
    itens: [
      {
        id: 'it-1',
        produtoId: 'prd-1',
        desc: 'Faixa refletiva lateral',
        unid: 'ml',
        qtd: 1,
        larg: 0,
        alt: 0,
        comp: 10,
        precoUnitCents: 2_500,
        base: 10,
        totalCents: 25_000,
        consumo: 0,
        area: 0,
        custoCents: 0,
      },
    ],
    desconto: 0,
    freteCents: 0,
    condicao: 'avista',
    prazoDias: 5,
    validade: '2027-01-30',
    entregaTipo: 'retirada',
    prioridade: 'normal',
    obs: '',
    fase: orderPhase,
    prodEtapa: 0,
    enviado: false,
    criado: 1_765_000_000_000,
    vendedor: 'YURIKNARF',
    retrabalhos: 0,
    historico: [],
    consumos: [],
    inspecoes: [],
    totalCents: 25_000,
  });
  return db;
}

describe('Navegação sem Documentos, defaults refletivos, Pix vinculado, anexo no orçamento e sync pill', () => {
  it('remove Documentos de NAV_ITEMS, PERFIS.operador.mods e radialHub', () => {
    expect(NAV_ITEMS.some((item) => item.id === 'documentos')).toBe(false);
    expect(PERFIS.operador.mods).not.toContain('documentos');
    const hubItems = buildRadialHubItems(createBlankDb(), '*', 0);
    expect(hubItems.some((h) => h.id === 'documentos')).toBe(false);
    expect(
      hubItems.flatMap((h) => h.subActions).some((a) => a.tab === 'documentos'),
    ).toBe(false);
  });

  it('exporta defaults operacionais padrão do ramo refletivo/frotas', () => {
    expect(DEFAULT_DESCONTO_MAX_PCT).toBe(10);
    expect(DEFAULT_MARGEM_MIN_PCT).toBe(25);
    expect(DEFAULT_PERDA_MATERIAL_PCT).toBe(8);
    expect(DEFAULT_GARANTIA_MESES).toBe(3);
  });

  it('PixPaymentCard bloqueia QR quando falta clienteId/orderId, txid inválido ou OS não aprovada', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(buildSeededDb('orcamento')));

    const { rerender } = render(
      <ErpProvider>
        <PixPaymentCard
          amountCents={25_000}
          txid="OV00001"
          clienteId=""
          orderId="ord-1"
          description="Teste sem cliente"
        />
      </ErpProvider>,
    );
    expect(screen.getByTestId('pix-blocked-unapproved')).toHaveTextContent(
      'Pix bloqueado: vincule obrigatoriamente a um cliente e a uma OS/orçamento aprovado.',
    );
    expect(screen.queryByRole('img', { name: /QR Code Pix/i })).not.toBeInTheDocument();

    rerender(
      <ErpProvider>
        <PixPaymentCard
          amountCents={25_000}
          txid="OV00001"
          clienteId="cli-1"
          orderId=""
          description="Teste sem ordem"
        />
      </ErpProvider>,
    );
    expect(screen.getByTestId('pix-blocked-unapproved')).toBeInTheDocument();

    rerender(
      <ErpProvider>
        <PixPaymentCard
          amountCents={25_000}
          txid="OV00001"
          clienteId="cli-1"
          orderId="ord-1"
          description="Teste orçamento ainda não aprovado"
        />
      </ErpProvider>,
    );
    expect(screen.getByTestId('pix-blocked-unapproved')).toBeInTheDocument();

    rerender(
      <ErpProvider>
        <PixPaymentCard
          amountCents={25_000}
          txid="***"
          clienteId="cli-1"
          orderId="ord-1"
          description="Teste txid genérico"
        />
      </ErpProvider>,
    );
    expect(screen.getByTestId('pix-blocked-unapproved')).toBeInTheDocument();
  });

  it('PixPaymentCard gera QR Code SVG e Copia e Cola com cliente e OS aprovada válidos', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(buildSeededDb('producao')));

    render(
      <ErpProvider>
        <PixPaymentCard
          amountCents={25_000}
          txid="OV-00001"
          clienteId="cli-1"
          orderId="ord-1"
          description="Faixa refletiva lateral"
        />
      </ErpProvider>,
    );

    expect(screen.queryByTestId('pix-blocked-unapproved')).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: /QR Code Pix/i })).toBeInTheDocument();
    expect(screen.getByLabelText<HTMLInputElement>('Código Pix Copia e Cola').value).toContain('54539323000187');
  });

  it('QuoteModal expõe controle inline de anexo e enfileira arquivo gravando ANEXAR_DOC ao salvar', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(buildSeededDb('orcamento')));

    const AuditProbe: React.FC = () => {
      const { db } = useErp();
      const count = db.audit.filter((a) => a.acao === 'ANEXAR_DOC').length;
      const attachedCount = db.pedidos.reduce((sum, p) => sum + (p.arquivos?.length ?? 0), 0);
      return (
        <div>
          <span data-testid="quote-doc-audit">{count}</span>
          <span data-testid="quote-doc-files">{attachedCount}</span>
        </div>
      );
    };

    render(
      <ErpProvider>
        <AuditProbe />
        <QuoteModal open orderId={null} onClose={() => undefined} />
      </ErpProvider>,
    );

    const toggleBtn = screen.getByRole('button', { name: /Anexar documento \/ arte \/ autorização/i });
    expect(toggleBtn).toBeInTheDocument();
    fireEvent.click(toggleBtn);

    const fileInput = screen.getByLabelText<HTMLInputElement>('Selecionar documento, arte ou autorização');
    const doc = new File(['PDF-CONTENT'], 'autorizacao-cliente.pdf', { type: 'application/pdf' });
    fireEvent.change(fileInput, { target: { files: [doc] } });

    expect(screen.getByText('autorizacao-cliente.pdf')).toBeInTheDocument();
    expect(screen.getByText('na fila')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Salvar orçamento' }));

    await waitFor(() => {
      expect(screen.getByTestId('quote-doc-audit').textContent).toBe('1');
      expect(screen.getByTestId('quote-doc-files').textContent).toBe('1');
    });
  });

  it('AppShell exibe status honesto de sincronização: Local (entrar p/ nuvem), Nuvem · r10, Pendente e Offline', async () => {
    const { unmount } = render(
      <ErpProvider>
        <AppShell
          activeTab="overview"
          onSelectTab={() => undefined}
          onOpenSearch={() => undefined}
          onNewQuote={() => undefined}
        >
          <div>Conteúdo</div>
        </AppShell>
      </ErpProvider>,
    );
    expect(screen.getByRole('button', { name: /Status de sincronização: Local \(entrar p\/ nuvem\)/i })).toBeInTheDocument();
    unmount();

    setCloudToken('token-demo');
    setStoredCloudRev(10);
    setCloudDirty(false);
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));

    const viewSynced = render(
      <ErpProvider>
        <AppShell
          activeTab="overview"
          onSelectTab={() => undefined}
          onOpenSearch={() => undefined}
          onNewQuote={() => undefined}
        >
          <div>Conteúdo</div>
        </AppShell>
      </ErpProvider>,
    );
    const syncedBtn = screen.getByRole('button', { name: /Status de sincronização: Nuvem · r10/i });
    expect(syncedBtn).toBeInTheDocument();
    expect(syncedBtn.className).toContain('bg-[var(--accent-soft)]');
    expect(syncedBtn.className).toContain('text-[var(--accent-text)]');
    expect(syncedBtn.className).not.toContain('bg-[var(--green-soft)]');
    viewSynced.unmount();

    setCloudDirty(true);
    const viewDirty = render(
      <ErpProvider>
        <AppShell
          activeTab="overview"
          onSelectTab={() => undefined}
          onOpenSearch={() => undefined}
          onNewQuote={() => undefined}
        >
          <div>Conteúdo</div>
        </AppShell>
      </ErpProvider>,
    );
    const dirtyBtn = screen.getByRole('button', { name: /Status de sincronização: Pendente/i });
    expect(dirtyBtn).toBeInTheDocument();

    setCloudDirty(false);
    fireEvent.click(dirtyBtn);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Status de sincronização: Offline/i })).toBeInTheDocument();
    });
    viewDirty.unmount();
  });
});
