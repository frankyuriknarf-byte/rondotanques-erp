import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { App } from '../src/App.js';
import { computeAlerts } from '../src/domain/alerts.js';
import { decodeAccessKey, parseNfeXml } from '../src/domain/fiscalXml.js';
import { buildMonochromeLogoSvgHtml } from '../src/domain/brandLogo.js';
import { buildDeliveryWarrantyHtml, buildProposalHtml, buildReportHtml, buildWorkOrderHtml } from '../src/domain/documents.js';
import { buildOverviewTimeline, computePeriodAccounting } from '../src/domain/chartData.js';
import { addDaysIso, isoDate, todayIso } from '../src/domain/dates.js';
import { createBlankDb, seedDemoDb } from '../src/domain/seed.js';
import { isAdhesiveMaterialClass } from '../src/domain/stockService.js';
import {
  approveOrder,
  autoSettleOrderPayment,
  cancelOrder,
  cancelOrderWithReversal,
  changeOrderPaymentMethod,
  updateOrderDates,
} from '../src/domain/workflow.js';
import { createInitialAuthState, verifyCriticalActionCredentials } from '../src/store/authService.js';
import { ErpProvider, useErp } from '../src/store/erpStore.js';
import { InventoryView } from '../src/views/InventoryView.js';
import { ReportsView } from '../src/views/ReportsView.js';
import { OverviewView } from '../src/views/OverviewView.js';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('Suíte TDD — Correções críticas, UX e regras operacionais (Itens 1–12)', () => {
  it('Req #1: não expõe usuário admin ou senhas em placeholders, DOM inicial ou modal SecurityConfirmModal', async () => {
    render(<App />);
    const loginHeading = screen.getByRole('heading', { name: 'Entrar no sistema' });
    expect(loginHeading).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('YURIKNARF');
    expect(document.body.textContent).not.toContain('159753');
    const userInput = screen.getByLabelText<HTMLInputElement>('Usuário');
    expect(userInput.placeholder).not.toMatch(/yuriknarf/i);

    fireEvent.change(userInput, { target: { value: 'YURIKNARF' } });
    fireEvent.change(screen.getByLabelText(/Senha ou chave mestra/i), { target: { value: '*159753' } });
    fireEvent.click(screen.getByRole('button', { name: /Acessar sistema/i }));
    expect(await screen.findByRole('heading', { name: 'Visão Geral' })).toBeInTheDocument();

    // Abre SecurityConfirmModal em Ajustes -> Backup -> Zerar sistema e garante zero pré-preenchimento / zero revelar senha
    const nav = screen.getByRole('navigation', { name: 'Navegação principal' });
    fireEvent.click(within(nav).getByRole('button', { name: 'Ajustes' }));
    fireEvent.click(screen.getByRole('button', { name: /Backup e dados/i }));
    fireEvent.click(screen.getByRole('button', { name: /Zerar sistema/i }));

    const secModal = await screen.findByRole('dialog');
    const secUserInput = within(secModal).getByLabelText<HTMLInputElement>(/Usuário autorizado/i);
    const secPassInput = within(secModal).getByLabelText<HTMLInputElement>(/Senha/i);
    expect(secUserInput.value).toBe('');
    expect(secUserInput.autocomplete).toBe('off');
    expect(secPassInput.autocomplete).toBe('new-password');
    expect(within(secModal).queryByRole('button', { name: /Alternar visibilidade/i })).not.toBeInTheDocument();
  });

  it('Req #2, #3 e #10: bloqueia Pix/Cartão antes da aprovação, oculta custo/margem em Novo Orçamento e trava valor após iniciar', async () => {
    const db = createBlankDb();
    seedDemoDb(db, 'YURIKNARF');

    // Proposta de orçamento NÃO aprovado não deve exibir cobrança Pix ativa nem custo/margem
    const draftQuote = db.pedidos.find((p) => p.fase === 'orcamento');
    expect(draftQuote).toBeDefined();
    if (draftQuote) {
      const proposalHtml = buildProposalHtml(db, draftQuote.id, 'YURIKNARF');
      expect(proposalHtml).not.toContain('Pix Copia e Cola:');
      expect(proposalHtml).toContain('após a aprovação');
      expect(proposalHtml.toLowerCase()).not.toContain('custo estimado');
      expect(proposalHtml.toLowerCase()).not.toContain('margem');
    }

    // No modal de Novo Orçamento: sem botão QR Pix e sem "Custo estimado" ou "Margem" visíveis ao cliente
    const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => <ErpProvider>{children}</ErpProvider>;
    const { result, unmount } = renderHook(() => useErp(), { wrapper });
    await act(async () => {
      await result.current.login('YURIKNARF', '*159753');
    });
    await act(async () => {
      await result.current.resetDemo(true);
      result.current.logout();
    });
    unmount();

    render(<App />);
    fireEvent.change(screen.getByLabelText('Usuário'), { target: { value: 'YURIKNARF' } });
    fireEvent.change(screen.getByLabelText(/Senha ou chave mestra/i), { target: { value: '*159753' } });
    fireEvent.click(screen.getByRole('button', { name: /Acessar sistema/i }));
    await screen.findByRole('heading', { name: 'Visão Geral' });

    fireEvent.click(screen.getByRole('button', { name: /^Novo orçamento$/i }));
    const quoteDialog = await screen.findByRole('dialog');
    expect(within(quoteDialog).queryByRole('button', { name: /QR Pix/i })).not.toBeInTheDocument();
    expect(within(quoteDialog).queryByText(/Custo estimado/i)).not.toBeInTheDocument();
    expect(within(quoteDialog).queryByText(/Margem/i)).not.toBeInTheDocument();
  });

  it('Req #4: unifica Entrada de material em botão único e decodifica chave NF-e Rondônia (UF 11)', () => {
    render(
      <ErpProvider>
        <InventoryView />
      </ErpProvider>,
    );

    expect(screen.getByRole('button', { name: /Entrada de material/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Nova cor \/ insumo/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Registrar entrada de bobina/i })).not.toBeInTheDocument();

    // Chave NF-e Rondônia (prefixo UF 11, CNPJ 54539323000187, mod 55, série 1, número 1482)
    const base43 = '1126125453932300018755001000001482100000001';
    let sum = 0;
    let w = 2;
    for (let i = base43.length - 1; i >= 0; i--) {
      sum += Number(base43[i]) * w;
      w = w === 9 ? 2 : w + 1;
    }
    const dv = sum % 11 < 2 ? 0 : 11 - (sum % 11);
    const decoded = decodeAccessKey(`${base43}${dv}`);
    expect(decoded?.uf).toBe('RO');
    expect(decoded?.sefinPortalUrl).toContain('sefin.ro.gov.br');
  });

  it('Req #5, #7, #8 e #9: ordena pagamentos travados, exige senha mestra p/ alterar forma, faz baixa automática Pix/Cartão, alerta prazos e explica estorno', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'YURIKNARF');
    const quote = db.pedidos.find((p) => p.fase === 'orcamento');
    expect(quote).toBeDefined();
    if (!quote) return;

    // Aprova orçamento e verifica forma pré-definida clara em OS e Garantia
    const apr = approveOrder(
      db,
      quote.id,
      {
        condicao: 'avista',
        formaPagamento: 'PIX',
        prazoDias: 2,
        autorizador: {
          tipo: 'cliente',
          nome: 'Marcos Silva',
          cargo: 'Comprador',
          documento: '111.222.333-44',
          contato: '(69) 99988-7766',
          autorizadoEm: Date.now(),
          registradoPor: 'YURIKNARF',
        },
      },
      'YURIKNARF',
    );
    expect(apr.ok).toBe(true);
    expect(quote.formaPagamento).toBe('PIX');

    const osHtml = buildWorkOrderHtml(db, quote.id, 'YURIKNARF');
    expect(osHtml).toContain('PIX');
    expect(osHtml).toContain('À vista na aprovação');

    // Baixa automática Pix / Cartão marca parcela paga, gera recibo e bloqueia segunda baixa (sem duplicidade)
    const settle1 = autoSettleOrderPayment(db, quote.id, 'PIX', 'E2E-PIX-001', 'YURIKNARF');
    expect(settle1.ok).toBe(true);
    if (settle1.ok) expect(settle1.settledCount).toBeGreaterThan(0);

    const dupSettle = autoSettleOrderPayment(db, quote.id, 'Cartão Crédito', 'NSU-99', 'YURIKNARF');
    expect(dupSettle.ok).toBe(false);
    if (!dupSettle.ok) expect(dupSettle.error).toMatch(/já executado/i);

    const warrantyHtml = buildDeliveryWarrantyHtml(db, quote.id, 'YURIKNARF');
    expect(warrantyHtml).toContain('PAGAMENTO JÁ EXECUTADO');

    // Cancelar pedido com parcela recebida explica valor exato recebido e códigos FIN
    const cancelRes = cancelOrder(db, quote.id, 'Teste cliente desistiu', 'YURIKNARF');
    expect(cancelRes.ok).toBe(false);
    if (!cancelRes.ok) {
      expect(cancelRes.error).toContain('R$');
      expect(cancelRes.error).toContain('FIN-');
    }

    // Alterar forma de pagamento após aprovação exige autorização mestra explícita no domínio
    const blockedChange = changeOrderPaymentMethod(db, quote.id, '30_60', 'Cartão Crédito', false, 'YURIKNARF');
    expect(blockedChange.ok).toBe(false);

    // Prazo combinado & expectativa de entrega atualizáveis + alerta de prazo
    const tomorrow = addDaysIso(todayIso(), 1);
    const updDeadline = updateOrderDates(db, quote.id, tomorrow, todayIso(), 'Ajuste combinado com cliente', 'YURIKNARF');
    expect(updDeadline.ok).toBe(true);
    expect(quote.expectativaEntrega).toBe(todayIso());
    const alerts = computeAlerts(db);
    expect(alerts.some((a) => a.classe === 'prazo' && a.targetId === quote.id)).toBe(true);
  });

  it('Req #6 e #12: Visão Geral oferece zoom 7d/15d/30d/1 ano/personalizado com contabilidade e separa gastos APENAS classe Adesivos vs equipamentos/uso diário', () => {
    const db = createBlankDb();
    // Período vazio ainda gera buckets completos e contabilidade zerada sem erro
    const timeline15 = buildOverviewTimeline(db, '15d');
    expect(timeline15.buckets.length).toBe(15);
    const timelineYear = buildOverviewTimeline(db, '365d');
    expect(timelineYear.buckets.length).toBe(12);

    // Classe Adesivos entra no cálculo; Fixação/Ferragens, Tinta/Química e Equipamentos NÃO entram
    expect(isAdhesiveMaterialClass('Película refletiva')).toBe(true);
    expect(isAdhesiveMaterialClass('Vinil / Adesivo')).toBe(true);
    expect(isAdhesiveMaterialClass('Faixa refletiva')).toBe(true);
    expect(isAdhesiveMaterialClass('Laminado')).toBe(true);
    expect(isAdhesiveMaterialClass('Fixação / Ferragens')).toBe(false);
    expect(isAdhesiveMaterialClass('Consumível geral')).toBe(false);

    seedDemoDb(db, 'YURIKNARF');
    // Adiciona compra de ferramenta/uso diário para confirmar exclusão automática do cálculo de adesivos
    db.movEstoque.push({
      id: 'mov-ferramenta',
      ts: Date.now(),
      tipo: 'entrada',
      loteId: 'l-tool',
      lote: 'L-TOOL',
      materialId: db.materiais.find((m) => !isAdhesiveMaterialClass(m.classe))?.id ?? 'non-adh',
      qtd: 10,
      valorCents: 99_900,
      ref: 'NF-99',
      obs: 'Insumo não adesivo',
      user: 'YURIKNARF',
    });

    const acc = computePeriodAccounting(db, { fromIso: addDaysIso(todayIso(), -30), toIso: todayIso() });
    expect(acc.receitaGeradaCents).toBeGreaterThan(0);
    expect(acc.gastoAdesivosCents).toBeGreaterThan(0);
    expect(acc.excluidosNaoAdesivosCents).toBeGreaterThanOrEqual(99_900);

    // UI Visão Geral exibe zoom de 15d / 1 ano / Personalizado mesmo em base zerada
    localStorage.clear();
    render(
      <ErpProvider>
        <OverviewView onOpenOrder={() => {}} onNavigate={() => {}} onOpenSearch={() => {}} />
      </ErpProvider>,
    );
    expect(screen.getByRole('button', { name: '15 dias' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '1 ano' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Personalizado' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '1 ano' }));
    expect(screen.getByText(/Gastos com insumos \(Adesivos\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Equipamentos e uso diário não entram/i)).toBeInTheDocument();
  });

  it('Req #11: remove logomarca da aba Relatórios em tela e aplica logo fiel ao PDF (3 barras + slogan + 2 barras) nos documentos gerados', () => {
    render(
      <ErpProvider>
        <ReportsView />
      </ErpProvider>,
    );
    expect(screen.queryByRole('img', { name: /Rondotanques/i })).not.toBeInTheDocument();

    const logoSvg = buildMonochromeLogoSvgHtml();
    expect(logoSvg).toContain('#424448');
    expect(logoSvg).toContain('DO LADO DE QUEM TRANSPORTA O BRASIL.');
    // 5 polígonos inclinados conforme logo_2.pdf (2 à esquerda + faixa do slogan + 2 à direita)
    const polyMatches = logoSvg.match(/<polygon /g) ?? [];
    expect(polyMatches.length).toBe(5);

    const db = createBlankDb();
    const reportHtml = buildReportHtml('Faturamento', 'Sub', ['Col'], [['1']], undefined, 'YURIKNARF', db);
    expect(reportHtml).toContain('RONDOTANQUES');
    expect(reportHtml).toContain('a4-watermark');
    expect(isoDate(new Date())).toBe(todayIso());
  });

  it('cobre fluxos avançados: troca com senha mestra, estorno+cancelamento, zoom customizado, alertas e ErpProvider', async () => {
    const db = createBlankDb();
    seedDemoDb(db, 'YURIKNARF');

    // Ordem em aberto para testar alteração autorizada, datas inválidas/nulas e baixa em rascunho
    const draft = db.pedidos.find((p) => p.fase === 'orcamento');
    expect(draft).toBeDefined();
    if (draft) {
      const preSettle = autoSettleOrderPayment(db, draft.id, 'PIX', '', 'YURIKNARF');
      expect(preSettle.ok).toBe(false);
      approveOrder(
        db,
        draft.id,
        {
          condicao: 'avista',
          formaPagamento: 'PIX',
          prazoDias: 3,
          autorizador: {
            tipo: 'cliente',
            nome: 'Marcos Silva',
            cargo: 'Comprador',
            documento: '111.222.333-44',
            contato: '(69) 99988-7766',
            autorizadoEm: Date.now(),
            registradoPor: 'YURIKNARF',
          },
        },
        'YURIKNARF',
      );

      // Troca autorizada via Senha Mestra re-parcela aberto em 30/60
      const masterOk = changeOrderPaymentMethod(db, draft.id, '30_60', 'Cartão Crédito', true, 'YURIKNARF');
      expect(masterOk.ok).toBe(true);
      expect(draft.condicao).toBe('30_60');
      expect(draft.formaPagamento).toBe('Cartão Crédito');

      // Baixa parcial por entryId e estorno automático integrado ao cancelamento
      const parcel = db.financeiro.find((f) => f.ref === draft.id && !f.pago && !f.cancelado);
      expect(parcel).toBeDefined();
      if (parcel) {
        const settleOne = autoSettleOrderPayment(db, draft.id, 'Cartão Crédito', 'NSU-77', 'YURIKNARF', Date.now(), parcel.id);
        expect(settleOne.ok).toBe(true);
      }
      const revCancel = cancelOrderWithReversal(db, draft.id, 'Solicitação formal do cliente', 'YURIKNARF');
      expect(revCancel.ok).toBe(true);
      if (revCancel.ok) expect(revCancel.reversedCents).toBeGreaterThan(0);

      // Datas inválidas e expectativa nula
      const badDate = updateOrderDates(db, draft.id, 'data-invalida', null, '', 'YURIKNARF');
      expect(badDate.ok).toBe(false);
      const clearExp = updateOrderDates(db, draft.id, addDaysIso(todayIso(), 5), null, '', 'YURIKNARF');
      expect(clearExp.ok).toBe(true);
    }

    // Erros de pedido inexistente
    expect(changeOrderPaymentMethod(db, 'inexistente', 'avista', 'PIX', true).ok).toBe(false);
    expect(autoSettleOrderPayment(db, 'inexistente', 'PIX').ok).toBe(false);
    expect(updateOrderDates(db, 'inexistente', todayIso(), null).ok).toBe(false);
    expect(cancelOrderWithReversal(db, 'inexistente', 'motivo').ok).toBe(false);

    // Gráficos 30d e Custom (> 45d com datas invertidas) + ativo adquirido hoje excluído de adesivos
    db.ativos.push({
      id: 'at-comp-test',
      codigo: 'PAT-999',
      nome: 'Soprador Térmico',
      tipo: 'ferramenta',
      marca: 'Bosch',
      modelo: 'GHG',
      serie: '991',
      local: 'Bancada',
      valorCents: 65_000,
      aquisicao: todayIso(),
      fornecedorId: '',
      estado: 'disponivel',
      responsavel: '',
      proxManutencao: addDaysIso(todayIso(), 90),
    });
    const t30 = buildOverviewTimeline(db, '30d');
    expect(t30.buckets.length).toBeGreaterThan(0);
    const tCustomWide = buildOverviewTimeline(db, 'custom', {
      fromIso: todayIso(),
      toIso: addDaysIso(todayIso(), -90),
    });
    expect(tCustomWide.buckets.length).toBeGreaterThan(0);
    expect(tCustomWide.accounting.excluidosNaoAdesivosCents).toBeGreaterThanOrEqual(65_000);

    // Chave mestra em verifyCriticalActionCredentials (allowMasterKey vs negada)
    const auth0 = createInitialAuthState();
    const denyNoMaster = await verifyCriticalActionCredentials(auth0, '', '159753', ['admin'], Date.now(), { allowMasterKey: false });
    expect(denyNoMaster.ok).toBe(false);
    const allowWithMaster = await verifyCriticalActionCredentials(auth0, '', '159753', ['admin'], Date.now(), { allowMasterKey: true });
    expect(allowWithMaster.ok).toBe(true);
    if (allowWithMaster.ok) expect(allowWithMaster.usedMaster).toBe(true);
    const allowWithAdmin = await verifyCriticalActionCredentials(auth0, 'yuriknarf', '*159753', ['admin'], Date.now(), { allowMasterKey: true });
    expect(allowWithAdmin.ok).toBe(true);
    const emptyPass = await verifyCriticalActionCredentials(auth0, 'yuriknarf', '', ['admin'], Date.now(), { allowMasterKey: true });
    expect(emptyPass.ok).toBe(false);
    const emptyLoginBadPass = await verifyCriticalActionCredentials(auth0, '', 'errada', ['admin'], Date.now(), { allowMasterKey: true });
    expect(emptyLoginBadPass.ok).toBe(false);

    // Valida proteção DTD/ENTITY em parseNfeXml e bloqueio de Pix QR em propostas perdidas/canceladas
    expect(parseNfeXml('<!DOCTYPE foo [<!ENTITY xxe "1">]><nfeProc></nfeProc>')).toBeNull();
    const lostProposal = db.pedidos.find((p) => p.fase === 'perdido');
    if (lostProposal) {
      expect(buildProposalHtml(db, lostProposal.id, 'YURIKNARF')).not.toContain('Pix Copia e Cola:');
    }

    // Store callbacks via ErpProvider
    const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => <ErpProvider>{children}</ErpProvider>;
    const { result, unmount } = renderHook(() => useErp(), { wrapper });
    // Sem sessão autenticada: exportBackupJson, autoSettleOrder e resetDemo devem falhar fechados
    expect(result.current.isAuthenticated).toBe(false);
    act(() => {
      expect(result.current.autoSettleOrder('any', 'PIX')).toBe(false);
      expect(result.current.changeOrderPayment('any', 'avista', 'PIX', true)).toBe(false);
      expect(result.current.exportBackupJson()).toBe('');
    });
    await act(async () => {
      await result.current.login('yuriknarf', '*159753');
    });
    await act(async () => {
      await result.current.resetDemo(true);
    });
    const storeDraft = result.current.db.pedidos.find((p) => p.fase === 'orcamento');
    if (storeDraft) {
      act(() => {
        // Bloqueado antes de aprovar
        expect(result.current.autoSettleOrder(storeDraft.id, 'PIX')).toBe(false);
        expect(
          result.current.approve(storeDraft.id, {
            condicao: 'avista',
            formaPagamento: 'PIX',
            prazoDias: 4,
            autorizador: {
              tipo: 'empresa',
              nome: 'YURIKNARF',
              cargo: 'Administrador',
              documento: '54539323000187',
              contato: '(69) 98482-7767',
              autorizadoEm: Date.now(),
              registradoPor: 'YURIKNARF',
            },
          }),
        ).toBe(true);
        // Alteração sem autorização mestra bloqueada; com autorização funciona
        expect(result.current.changeOrderPayment(storeDraft.id, '50_50', 'PIX', false)).toBe(false);
        expect(result.current.changeOrderPayment(storeDraft.id, '50_50', 'PIX', true)).toBe(true);
        expect(result.current.updateOrderDeadline(storeDraft.id, addDaysIso(todayIso(), 2), todayIso(), 'Cliente pediu antecipação')).toBe(true);
        expect(result.current.updateOrderDeadline(storeDraft.id, 'invalido', null, '')).toBe(false);
        expect(result.current.autoSettleOrder(storeDraft.id, 'Cartão corporativo', 'NSU-55')).toBe(true);
        expect(result.current.cancelWithReversal(storeDraft.id, 'Teste estorno UI')).toBe(true);
      });
    }
    unmount();
  });
});
