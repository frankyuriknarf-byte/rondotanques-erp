import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PixPaymentCard } from '../src/components/finance/PixPaymentCard.js';
import {
  appendAudit,
  hasValidAppendOnlyAuditPrefix,
  isOrderApprovedForPayment,
} from '../src/domain/audit.js';
import { todayIso } from '../src/domain/dates.js';
import { createBlankDb, seedDemoDb } from '../src/domain/seed.js';
import { settleFinancialEntry } from '../src/domain/workflow.js';
import { ErpProvider } from '../src/store/erpStore.js';
import { OverviewView } from '../src/views/OverviewView.js';

describe('Antifraude, Auditoria Inapagável, Pix Bloqueado e Carrossel KPI (TDD)', () => {
  it('hasValidAppendOnlyAuditPrefix rejeita exclusão, reordenação e alteração de log existente', () => {
    const db = createBlankDb();
    appendAudit(db, 'LOGIN', 'usuario', 'usr-1', 'Acesso ok', 'Admin', 100);
    appendAudit(db, 'CRIAR', 'pedido', 'ORC-1', 'Criou orçamento', 'Admin', 200);

    const validCopy = [...db.audit];
    expect(hasValidAppendOnlyAuditPrefix(db.audit, validCopy)).toBe(true);

    const extra = createBlankDb();
    extra.audit = [...db.audit];
    appendAudit(extra, 'EDITAR', 'pedido', 'ORC-1', 'Editou', 'Admin', 300);
    expect(hasValidAppendOnlyAuditPrefix(db.audit, extra.audit)).toBe(true);

    expect(hasValidAppendOnlyAuditPrefix(db.audit, db.audit.slice(0, 1))).toBe(false);
    const first = db.audit[0];
    const second = db.audit[1];
    expect(first && second && hasValidAppendOnlyAuditPrefix(db.audit, [second, first])).toBe(false);

    const mutated = db.audit.map((e, i) => (i === 0 ? { ...e, detalhe: 'adulterado' } : e));
    expect(hasValidAppendOnlyAuditPrefix(db.audit, mutated)).toBe(false);
  });

  it('isOrderApprovedForPayment e settleFinancialEntry bloqueiam recebimento sem orçamento aprovado ou OS', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');

    expect(isOrderApprovedForPayment(db, undefined)).toBe(false);
    expect(isOrderApprovedForPayment(db, 'id-inexistente')).toBe(false);

    const quote = db.pedidos.find((p) => p.fase === 'orcamento');
    if (quote) {
      expect(isOrderApprovedForPayment(db, quote.id)).toBe(false);
    }

    const approved = db.pedidos.find((p) => p.fase === 'producao' || p.fase === 'qualidade' || p.fase === 'expedicao');
    expect(approved).toBeDefined();
    expect(isOrderApprovedForPayment(db, approved?.id)).toBe(true);

    db.financeiro.push({
      id: 'fin-unlinked',
      codigo: 'FIN-TEST',
      tipo: 'receber',
      descricao: 'Cobrança sem OS',
      categoria: 'Receita de vendas/serviços',
      valorCents: 15_000,
      vencimento: todayIso(),
      pago: false,
      criado: Date.now(),
    });
    const res = settleFinancialEntry(db, 'fin-unlinked', todayIso(), 'Dinheiro', 'Admin');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toMatch(/orçamento aprovado ou OS/i);
    }
  });

  it('PixPaymentCard bloqueia QR Code livre quando requireApprovedOrder=true e amountCents=0', () => {
    render(
      <ErpProvider>
        <PixPaymentCard
          amountCents={0}
          txid="RONDOTANQUES"
          description="Teste bloqueio"
          allowCustomAmount={false}
          requireApprovedOrder
        />
      </ErpProvider>,
    );

    expect(screen.getByTestId('pix-blocked-unapproved')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /copiar pix/i })).toBeNull();
    expect(screen.queryByText(/valor livre no app/i)).toBeNull();
  });

  it('OverviewView remove card isolado Taxa de aprovação e navega carrossel radial no Hero por pontos', async () => {
    render(
      <ErpProvider>
        <OverviewView
          onOpenOrder={() => undefined}
          onNavigate={() => undefined}
          onOpenSearch={() => undefined}
        />
      </ErpProvider>,
    );

    expect(screen.getByTestId('clay-pipeline-card')).toBeInTheDocument();
    expect(screen.getByTestId('hero-kpi-slide-fluxo')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('hero-kpi-dot-aprovacao'));
    expect(await screen.findByTestId('hero-kpi-slide-aprovacao', {}, { timeout: 4000 })).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('hero-kpi-dot-mensal'));
    expect(await screen.findByTestId('hero-kpi-slide-mensal', {}, { timeout: 4000 })).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('hero-kpi-dot-margem'));
    expect(await screen.findByTestId('hero-kpi-slide-margem', {}, { timeout: 4000 })).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('hero-kpi-dot-pendencias'));
    expect(await screen.findByTestId('hero-kpi-slide-pendencias', {}, { timeout: 4000 })).toBeInTheDocument();

    // Avança pelas setas ao lado dos pontos
    fireEvent.click(screen.getByRole('button', { name: 'Próxima métrica' }));
    expect(await screen.findByTestId('hero-kpi-slide-fluxo', {}, { timeout: 4000 })).toBeInTheDocument();
  });
});
