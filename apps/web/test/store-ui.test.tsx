import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { App } from '../src/App.js';
import { ErpProvider, useErp } from '../src/store/erpStore.js';
import { STORAGE_KEY } from '../src/store/persistence.js';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const TEST_AUTHORIZER = {
  tipo: 'empresa' as const,
  nome: 'YURIKNARF',
  cargo: 'Administrador',
  documento: '54539323000187',
  contato: '(69) 98482-7767',
  autorizadoEm: 1_765_000_000_000,
  registradoPor: 'YURIKNARF',
};

describe('ErpProvider store & UI integration', () => {
  it('throws descriptive error when useErp is used outside ErpProvider', () => {
    expect(() => renderHook(() => useErp())).toThrow('useErp deve ser usado dentro de ErpProvider');
  });

  it('loads safely when localStorage contains malformed or partial v5 JSON and supports toast dismissal', () => {
    vi.useFakeTimers();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ v: 5, pedidos: [] }));
    const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => <ErpProvider>{children}</ErpProvider>;
    const { result } = renderHook(() => useErp(), { wrapper });

    expect(result.current.db.pedidos.length).toBe(0);
    expect(result.current.db.config.etapas.length).toBe(3);

    act(() => {
      result.current.switchUser('non-existent');
      result.current.notify('Toast de teste', 'info');
    });
    expect(result.current.toasts.length).toBeGreaterThan(0);
    const toastId = result.current.toasts[0]?.id;
    if (toastId) {
      act(() => {
        result.current.dismissToast(toastId);
      });
    }
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    vi.useRealTimers();

    const persistedRaw = localStorage.getItem(STORAGE_KEY);
    expect(persistedRaw).toBeTruthy();
    const { result: reloaded } = renderHook(() => useErp(), { wrapper });
    expect(reloaded.current.db.v).toBe(6);
  });

  it('executes complete ERP lifecycle actions through ErpProvider and supports backup restore', async () => {
    const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => <ErpProvider>{children}</ErpProvider>;
    const { result } = renderHook(() => useErp(), { wrapper });

    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.user.perfil).toBe('operador');
    expect(result.current.db.pedidos.length).toBe(0);

    await act(async () => {
      const logged = await result.current.login('YURIKNARF', '*159753');
      expect(logged.ok).toBe(true);
    });
    expect(result.current.user.nome).toBe('YURIKNARF');

    await act(async () => {
      await result.current.resetDemo(true);
      const added = await result.current.addUser({
        nome: 'Juliana Gestora',
        login: 'juliana',
        perfil: 'gestor',
        senha: 'Gestor123',
      });
      expect(added.ok).toBe(true);
    });
    expect(result.current.db.pedidos.length).toBeGreaterThan(0);
    const juliana = result.current.authUsers.find((u) => u.login === 'juliana');
    expect(juliana).toBeDefined();
    if (juliana) {
      act(() => {
        result.current.switchUser(juliana.id);
      });
      // switchUser nunca escalona sem senha; login explícito troca de conta com segurança
      expect(result.current.user.nome).toBe('YURIKNARF');
      await act(async () => {
        const loggedJuliana = await result.current.login('juliana', 'Gestor123');
        expect(loggedJuliana.ok).toBe(true);
      });
      expect(result.current.user.nome).toBe('Juliana Gestora');
      // Gestor não-admin não pode criar usuários nem alterar status de equipe
      await act(async () => {
        const blockedAdd = await result.current.addUser({ nome: 'Teste', login: 't1', perfil: 'operador', senha: '1234' });
        expect(blockedAdd.ok).toBe(false);
        result.current.toggleUserStatus(juliana.id, false);
      });
      await act(async () => {
        await result.current.login('yuriknarf', '*159753');
      });
    }

    const cliente = result.current.db.clientes[0];
    const prod = result.current.db.produtos.find((p) => p.sku === 'FX-LAT');
    expect(cliente && prod).toBeTruthy();
    if (!cliente || !prod) return;

    let createdOrderId = '';
    act(() => {
      const created = result.current.saveOrder({
        clienteId: cliente.id,
        veiculoIds: [],
        itens: [
          {
            id: 'item-1',
            produtoId: prod.id,
            desc: prod.nome,
            unid: 'ml',
            qtd: 2,
            larg: 0,
            alt: 0,
            comp: 10,
            precoUnitCents: prod.precoCents,
            base: 20,
            totalCents: prod.precoCents * 20,
            consumo: 20,
            area: 0,
            custoCents: 14_000,
          },
        ],
        desconto: 0,
        freteCents: 0,
        condicao: 'avista',
        prazoDias: 5,
        validade: '2026-12-30',
        entregaTipo: 'retirada',
        prioridade: 'normal',
        obs: 'Teste store',
      });
      createdOrderId = created.id;
    });

    act(() => {
      result.current.saveOrder({
        id: createdOrderId,
        clienteId: cliente.id,
        veiculoIds: [],
        itens: result.current.db.pedidos.find((p) => p.id === createdOrderId)?.itens ?? [],
        desconto: 2,
        freteCents: 0,
        condicao: 'avista',
        prazoDias: 5,
        validade: '2026-12-30',
        entregaTipo: 'retirada',
        prioridade: 'urgente',
        obs: 'Teste editado',
      });
    });
    expect(result.current.db.pedidos.find((p) => p.id === createdOrderId)?.prioridade).toBe('urgente');

    act(() => {
      result.current.park(createdOrderId, 'Cliente avaliando');
      result.current.revive(createdOrderId);
      const okApprove = result.current.approve(createdOrderId, { autorizador: TEST_AUTHORIZER });
      expect(okApprove).toBe(true);
      result.current.setStage(createdOrderId, 1);
      result.current.pause(createdOrderId, 'Aguardando tanque');
      result.current.resume(createdOrderId);
    });

    const lote = result.current.db.lotes.find((l) => l.qtd > 5);
    if (lote) {
      act(() => {
        expect(result.current.consumeLot(createdOrderId, lote.id, 1, 'consumo teste')).toBe(true);
        expect(result.current.consumeLot(createdOrderId, lote.id, 99999, 'excesso')).toBe(false);
      });
    }

    act(() => {
      result.current.toQuality(createdOrderId);
      const reproved = result.current.inspect(createdOrderId, { leitura: 20, checklist: [true], obs: 'baixo', aprovado: true });
      expect(reproved).toBe(false);
      result.current.backPhase(createdOrderId, 'qualidade', 'retorno para reinspeção');
      const approved = result.current.inspect(createdOrderId, { leitura: 420, checklist: [true, true, true, true], obs: 'ok', aprovado: true });
      expect(approved).toBe(true);
      result.current.scheduleDelivery(createdOrderId, { tipo: 'retirada', data: '2026-12-20', hora: '10:00', responsavel: 'Marcos' });
      result.current.conclude(createdOrderId, { recebedor: 'João Motorista', checklist: [true, true, true] });
      result.current.attachNf(createdOrderId, {
        modelo: '55',
        numero: '004210',
        emissao: '2026-12-06',
        valorCents: 29_800,
        status: 'conferida',
      });
    });

    const finPendente = result.current.db.financeiro.find((f) => !f.pago && !f.cancelado);
    if (finPendente) {
      act(() => {
        result.current.settleFin(finPendente.id, '2026-12-06', 'Pix', 'E2E20261206STOREUI');
        result.current.reverseFin(finPendente.id);
        result.current.cancelFin(finPendente.id, 'duplicado');
      });
    }

    act(() => {
      result.current.createFinEntry({
        tipo: 'pagar',
        categoria: 'Frete',
        descricao: 'Frete avulso',
        valorCents: 12_500,
        vencimento: '2026-12-18',
        pago: true,
        forma: 'Pix',
      });
      const forn = result.current.db.fornecedores[0];
      if (forn) {
        result.current.createPurchase(forn.id, '2026-12-22', 28, [
          { tipo: 'ferramenta', descricao: 'Espátula feltro', qtd: 2, unidade: 'un', custoUnitCents: 3500 },
        ]);
      }
      const oc = result.current.db.compras.find((c) => c.status === 'aberto');
      if (oc) {
        result.current.receivePurchase(oc.id, {
          nf: '7741',
          itens: oc.itens.map((it) => ({ qtd: it.qtd, conforme: true, lote: 'LFAB-UI' })),
        });
      }
    });

    act(() => {
      const cli = result.current.saveClient({
        nome: 'TransCerrado Ltda',
        tipo: 'PJ',
        doc: '11222333000181',
        fone: '69999990000',
        email: 'frota@transcerrado.demo',
        cidade: 'Ariquemes/RO',
        endereco: 'BR-364',
      });
      result.current.saveClient({
        id: cli.id,
        nome: 'TransCerrado Logística Ltda',
        tipo: 'PJ',
        doc: '11222333000181',
        fone: '69999990000',
        email: 'frota@transcerrado.demo',
        cidade: 'Ariquemes/RO',
        endereco: 'BR-364',
      });
      const v = result.current.saveVehicle({
        clienteId: cli.id,
        placa: 'ABC1D23',
        tipo: 'tanque',
        modelo: 'Randon',
        comprimento: 14,
        ano: 2024,
      });
      result.current.saveVehicle({
        id: v.id,
        clienteId: cli.id,
        placa: 'ABC1D24',
        tipo: 'tanque',
        modelo: 'Randon',
        comprimento: 14,
        ano: 2025,
      });
      const mat = result.current.saveMaterial({
        sku: 'PEL-TEST',
        nome: 'Película Teste',
        classe: 'Película refletiva',
        unidade: 'm²',
        custoCents: 5000,
        largura: 1.22,
        minRetro: 250,
        garantiaAnos: 5,
        estoqueMin: 5,
        fornecedorId: result.current.db.fornecedores[0]?.id ?? '',
      });
      result.current.saveMaterial({
        id: mat.id,
        sku: 'PEL-TEST',
        nome: 'Película Teste Rev',
        classe: 'Película refletiva',
        unidade: 'm²',
        custoCents: 5200,
        largura: 1.22,
        minRetro: 250,
        garantiaAnos: 5,
        estoqueMin: 5,
        fornecedorId: result.current.db.fornecedores[0]?.id ?? '',
      });
      result.current.saveLotDirect({
        loteFab: 'FAB-001',
        materialId: mat.id,
        qtdIni: 10,
        qtd: 10,
        largura: 1.22,
        custoCents: 5200,
        validade: '2027-12-01',
        fornecedorId: result.current.db.fornecedores[0]?.id ?? '',
        nf: '882',
      });
      const pr = result.current.saveProduct({
        sku: 'PRD-TEST',
        nome: 'Adesivo Teste',
        categoria: 'Sinalização',
        unidade: 'm2',
        materialId: mat.id,
        consumo: 1,
        precoCents: 18_000,
        custoMOCents: 1_500,
        perda: 10,
        larguraPadrao: 1,
        alturaPadrao: 1,
      });
      result.current.saveProduct({
        id: pr.id,
        sku: 'PRD-TEST',
        nome: 'Adesivo Teste v2',
        categoria: 'Sinalização',
        unidade: 'm2',
        materialId: mat.id,
        consumo: 1,
        precoCents: 19_000,
        custoMOCents: 1_500,
        perda: 10,
        larguraPadrao: 1,
        alturaPadrao: 1,
      });
      const sup = result.current.saveSupplier({
        nome: 'Fornecedor Teste',
        doc: '12345678000195',
        fone: '6933330000',
        email: 'sup@test.demo',
        cidade: 'Porto Velho/RO',
        categoria: 'Insumos',
      });
      result.current.saveSupplier({
        id: sup.id,
        nome: 'Fornecedor Teste Sul',
        doc: '12345678000195',
        fone: '6933330000',
        email: 'sup@test.demo',
        cidade: 'Porto Velho/RO',
        categoria: 'Insumos',
      });
      result.current.saveAsset({
        nome: 'Trena Laser',
        tipo: 'ferramenta',
        marca: 'Bosch',
        modelo: 'GLM 50',
        serie: 'SN-1',
        local: 'Bancada 1',
        valorCents: 45_000,
        aquisicao: '2026-01-10',
        fornecedorId: sup.id,
        proxManutencao: '2027-01-10',
      });
    });

    const asset = result.current.db.ativos[0];
    if (asset) {
      act(() => {
        result.current.toggleAssetUsage(asset.id, 'retirar', 'Marcos');
        result.current.toggleAssetUsage(asset.id, 'devolver');
      });
    }

    act(() => {
      result.current.saveTeamMember({ nome: 'Ana Clara', funcao: 'Arte final' });
      const tm = result.current.db.equipe[result.current.db.equipe.length - 1];
      if (tm) result.current.saveTeamMember({ id: tm.id, nome: 'Ana Clara Silva', funcao: 'Líder Arte' });
      result.current.updateConfig({ perda: 9 });
      result.current.markLegalVerified('conatran-593', 'Verificado em auditoria interna');
      if (result.current.alerts[0]) {
        result.current.acknowledgeAlert(result.current.alerts[0].key, 'ok');
        result.current.snoozeAlertItem(result.current.alerts[0].key, 2);
      }
      const vehOne = result.current.db.veiculos[0];
      const vehTwo = result.current.db.veiculos[1];
      const firstOrder = result.current.db.pedidos[0];
      if (vehOne && vehTwo && firstOrder?.itens[0]) {
        result.current.moveOrderItemVehicle(firstOrder.id, firstOrder.itens[0].id, vehTwo.id, '2ª Carreta');
        result.current.moveOrderItemVehicle(firstOrder.id, firstOrder.itens[0].id, null, 'Avulso');
      }
      const extraCli = result.current.db.clientes[1];
      const vTest = result.current.db.veiculos[result.current.db.veiculos.length - 1];
      if (extraCli && vTest) {
        result.current.transferVehicle(vTest.id, extraCli.id);
        result.current.deleteVehicle(vTest.id);
      }
      expect(result.current.transferVehicle('vei-missing', 'cli-missing')).toBe(false);
      expect(result.current.deleteVehicle('veiculo-inexistente').ok).toBe(false);
    });

    await act(async () => {
      const f = new File(['CDR'], 'arte.cdr', { type: 'application/vnd.corel-draw' });
      const img = new File(['PNG'], 'foto.png', { type: 'image/png' });
      const bad = new File(['BAD'], 'virus.exe', { type: 'application/octet-stream' });
      const addedAtts = await result.current.addOrderAttachments(createdOrderId, [f, img, bad]);
      expect(addedAtts).toBe(2);
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      const ordAtts = result.current.db.pedidos.find((p) => p.id === createdOrderId)?.arquivos ?? [];
      if (ordAtts[0] && ordAtts[1]) {
        expect(await result.current.openOrderAttachment(ordAtts[0])).toBeTruthy();
        expect(await result.current.openOrderAttachment(ordAtts[1])).toBeTruthy();
        await result.current.removeOrderAttachment(createdOrderId, ordAtts[0].id);
      }
      expect(
        await result.current.openOrderAttachment({
          id: 'missing-att',
          nome: 'x.pdf',
          ext: 'pdf',
          tipo: 'application/pdf',
          tamanho: 10,
          categoria: 'documento',
          ts: 1,
          user: 'x',
        }),
      ).toBeNull();
      clickSpy.mockRestore();

      const adminAcc = result.current.authUsers.find((u) => u.perfil === 'admin');
      if (adminAcc) {
        result.current.toggleUserStatus(adminAcc.id, false);
      }
      expect((await result.current.addUser({ nome: 'Dup', login: 'franciele', perfil: 'operador', senha: '1234' })).ok).toBe(false);
      expect((await result.current.updateUserPassword('missing', '1234')).ok).toBe(false);
      if (juliana) {
        result.current.toggleUserStatus(juliana.id, false);
        result.current.toggleUserStatus(juliana.id, true);
        expect((await result.current.updateUserPassword(juliana.id, 'Nova456')).ok).toBe(true);
      }
      result.current.logout();
    });
    expect(result.current.isAuthenticated).toBe(false);

    await act(async () => {
      const badLogin = await result.current.login('franciele', 'errada');
      expect(badLogin.ok).toBe(false);
      const okMaster = await result.current.login('', '159753');
      expect(okMaster.ok).toBe(true);
    });

    act(() => {
      result.current.cancel('missing-id', 'motivo');
      result.current.reopen('missing-id', 'motivo');
      expect(result.current.approve('missing-id')).toBe(false);
      const rev = result.current.saveOrder({
        clienteId: cliente.id,
        veiculoIds: [],
        itens: [
          {
            id: 'item-rev',
            produtoId: prod.id,
            desc: prod.nome,
            unid: 'ml',
            qtd: 1,
            larg: 0,
            alt: 0,
            comp: 5,
            precoUnitCents: prod.precoCents,
            base: 5,
            totalCents: prod.precoCents * 5,
            consumo: 5,
            area: 0,
            custoCents: 3_500,
          },
        ],
        desconto: 0,
        freteCents: 0,
        condicao: 'avista',
        prazoDias: 5,
        validade: '2026-12-30',
        entregaTipo: 'retirada',
        prioridade: 'normal',
        obs: 'para cancelar',
      });
      expect(result.current.approve(rev.id, { autorizador: TEST_AUTHORIZER })).toBe(true);
      expect(result.current.reopen(rev.id, 'cliente mudou')).toBe(true);
      expect(result.current.cancel(rev.id, 'desistência')).toBe(true);
      result.current.lose(createdOrderId, 'teste lose');
    });

    let exported = '';
    act(() => {
      exported = result.current.exportBackupJson();
    });
    expect(result.current.importBackupJson('invalid-json')).toBe(false);
    expect(result.current.importBackupJson('null')).toBe(false);
    expect(result.current.importBackupJson(JSON.stringify({ state: { v: 1 } }))).toBe(false);
    expect(result.current.importBackupJson(JSON.stringify({ state: { v: 5, pedidos: [] } }))).toBe(false);
    const brokenExport = JSON.parse(exported) as { state: { audit: Array<{ hash: string }> } };
    if (brokenExport.state.audit[0]) brokenExport.state.audit[0].hash = 'tampered';
    expect(result.current.importBackupJson(JSON.stringify(brokenExport))).toBe(false);

    let restored = false;
    act(() => {
      restored = result.current.importBackupJson(exported);
    });
    expect(restored).toBe(true);

    await act(async () => {
      await result.current.resetDemo(false);
    });
    expect(result.current.db.pedidos.length).toBe(0);

    await act(async () => {
      await result.current.resetDemo(true);
    });
    expect(result.current.db.pedidos.length).toBeGreaterThan(0);
  });

  it('inicia zerado com login YURIKNARF (*159753), sem 24H, exibe alertas Kanban, auditoria clicável e logo monocromática', async () => {
    render(
      <React.StrictMode>
        <App />
      </React.StrictMode>,
    );

    // Inicia direto no login com YURIKNARF provisionado e sem expor credenciais no DOM
    expect(screen.getByRole('heading', { name: 'Entrar no sistema' })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('159753');
    expect(document.body.textContent).not.toContain('*159753');

    fireEvent.change(screen.getByLabelText('Usuário'), { target: { value: 'YURIKNARF' } });
    fireEvent.change(screen.getByLabelText(/Senha ou chave mestra/i), { target: { value: '*159753' } });
    fireEvent.click(screen.getByRole('button', { name: /Acessar sistema/i }));

    expect(await screen.findByRole('heading', { name: 'Visão Geral' })).toBeInTheDocument();
    expect(screen.getByText('Rondotanques Adesivos')).toBeInTheDocument();
    expect(screen.getByText('Pedidos ativos')).toBeInTheDocument();

    // Testa alternância Barra Expandida <-> Rail Retraído (superfície unificada One Clay studio-rail)
    const expandedSidebar = screen.getByLabelText('Barra lateral expandida');
    expect(expandedSidebar.getAttribute('data-sidebar-state')).toBe('expanded');
    expect(expandedSidebar.className).toContain('studio-rail');
    expect(within(expandedSidebar).getByText('Fluxo de trabalhos')).toBeInTheDocument();
    expect(within(expandedSidebar).queryByText('Ao vivo')).not.toBeInTheDocument();
    expect(within(expandedSidebar).queryByText('Em produção')).not.toBeInTheDocument();
    expect(within(expandedSidebar).queryByText('Orçamentos')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retrair barra lateral' }));

    const collapsedSidebar = screen.getByLabelText('Barra lateral retraída');
    expect(collapsedSidebar.getAttribute('data-sidebar-state')).toBe('collapsed');
    expect(collapsedSidebar.className).toContain('studio-rail');
    expect(within(collapsedSidebar).getByText('RONDOTANQUES ADESIVOS')).toBeInTheDocument();
    expect(within(collapsedSidebar).queryByText('24H')).not.toBeInTheDocument();
    expect(within(collapsedSidebar).queryByText('OPS CONSOLE')).not.toBeInTheDocument();

    // Navega para Ajustes -> Backup e carrega demonstração via confirmação criptográfica
    const collapsedNav = screen.getByRole('navigation', { name: 'Navegação principal' });
    fireEvent.click(within(collapsedNav).getByRole('button', { name: 'Ajustes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Expandir barra lateral' }));

    fireEvent.click(screen.getByRole('button', { name: /Backup e dados/i }));
    fireEvent.click(screen.getByRole('button', { name: /Carregar demonstração/i }));
    const secDialog = await screen.findByRole('dialog');
    fireEvent.change(within(secDialog).getByLabelText(/Usuário autorizado/i), { target: { value: 'YURIKNARF' } });
    fireEvent.change(within(secDialog).getByLabelText(/Senha criptografada/i), { target: { value: '*159753' } });
    fireEvent.click(within(secDialog).getByRole('button', { name: /Autorizar e executar/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // Testa modos do gráfico datado na Visão Geral
    const nav = screen.getByRole('navigation', { name: 'Navegação principal' });
    fireEvent.click(within(nav).getByRole('button', { name: 'Visão Geral' }));
    fireEvent.click(screen.getByRole('button', { name: 'Detalhamento por tipo de serviço' }));
    fireEvent.click(screen.getByRole('button', { name: 'Barras com datas e valores R$' }));
    fireEvent.click(screen.getByRole('button', { name: 'Matriz de valores por dia' }));

    // Testa bloqueio e desbloqueio pela senha de YURIKNARF
    fireEvent.click(screen.getByRole('button', { name: /YURIKNARF/i }));
    fireEvent.click(screen.getByRole('button', { name: /Bloquear \/ Sair/i }));
    expect(await screen.findByRole('heading', { name: 'Entrar no sistema' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Usuário'), { target: { value: 'YURIKNARF' } });
    fireEvent.change(screen.getByLabelText(/Senha ou chave mestra/i), { target: { value: '*159753' } });
    fireEvent.click(screen.getByRole('button', { name: /Acessar sistema/i }));
    expect(await screen.findByRole('heading', { name: 'Visão Geral' })).toBeInTheDocument();

    // Financeiro: resumo bancário Sicoob Credisul, baixa via QR Pix e gráfico
    const navAfterLogin = screen.getByRole('navigation', { name: 'Navegação principal' });
    fireEvent.click(within(navAfterLogin).getByRole('button', { name: 'Financeiro' }));
    expect(screen.getByText(/Sicoob Credisul/)).toBeInTheDocument();
    const pixButtons = screen.getAllByRole('button', { name: /^Pix$/i });
    expect(pixButtons.length).toBeGreaterThan(0);
    if (pixButtons[0]) fireEvent.click(pixButtons[0]);
    const pixDialog = await screen.findByRole('dialog');
    expect(within(pixDialog).getByText('54.539.323/0001-87')).toBeInTheDocument();
    const copiaColaInput = within(pixDialog).getByLabelText<HTMLInputElement>('Código Pix Copia e Cola');
    expect(copiaColaInput.value).toContain('54539323000187');
    fireEvent.change(within(pixDialog).getByLabelText('Código E2E do comprovante Pix'), {
      target: { value: 'E2E20261206PIXUI' },
    });
    fireEvent.click(within(pixDialog).getByRole('button', { name: /Confirmar pagamento via Pix/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    expect(screen.getByRole('button', { name: 'Fluxo e gráficos' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Fluxo e gráficos' }));
    expect(screen.getByText('Meios de pagamento realizados')).toBeInTheDocument();

    // Fluxo Kanban: alerta visual piscante para atrasos + setor pré-estabelecido
    fireEvent.click(within(navAfterLogin).getByRole('button', { name: /^Fluxo/ }));
    expect(screen.getByText(/Serviços pré-estabelecidos/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/atraso\(s\) em aberto/i)).toBeInTheDocument();
    const quickOrcButtons = screen.getAllByRole('button', { name: /\+ Orç\./i });
    expect(quickOrcButtons.length).toBeGreaterThan(0);
    if (quickOrcButtons[0]) fireEvent.click(quickOrcButtons[0]);

    const pickerDialog = screen.getByRole('dialog');
    const proceedBtn = within(pickerDialog).getByRole('button', { name: /Prosseguir com lançamento/i });
    expect(proceedBtn).toBeDisabled();
    const firstClientChoice = within(pickerDialog).getByText(/CLI-0001/);
    fireEvent.click(firstClientChoice);
    expect(proceedBtn).not.toBeDisabled();
    fireEvent.click(within(pickerDialog).getByRole('button', { name: 'Cancelar' }));

    // Auditoria: clique em log abre modal completo + impressão individual
    fireEvent.click(within(navAfterLogin).getByRole('button', { name: 'Auditoria' }));
    const openAuditBtns = screen.getAllByRole('button', { name: /Ver detalhes completos do log/i });
    expect(openAuditBtns.length).toBeGreaterThan(0);
    if (openAuditBtns[0]) fireEvent.click(openAuditBtns[0]);
    const auditModal = await screen.findByRole('dialog');
    expect(within(auditModal).getByText(/Hash atual/i)).toBeInTheDocument();
    fireEvent.click(within(auditModal).getByRole('button', { name: /Imprimir relatório deste registro/i }));
    expect(screen.getByRole('button', { name: /Baixar HTML/i })).toBeInTheDocument();
    const closePreviewBtns = screen.getAllByRole('button', { name: 'Fechar' });
    closePreviewBtns.forEach((btn) => fireEvent.click(btn));

    // Ajustes: valida troca de senha de YURIKNARF + validação Pix
    fireEvent.click(within(navAfterLogin).getByRole('button', { name: 'Ajustes' }));
    fireEvent.click(screen.getByRole('button', { name: /Usuários e senhas/i }));
    const changePwdBtns = screen.getAllByRole('button', { name: /^Senha$/i });
    expect(changePwdBtns.length).toBeGreaterThan(0);
    if (changePwdBtns[0]) fireEvent.click(changePwdBtns[0]);
    fireEvent.change(screen.getByLabelText('Nova senha do usuário'), { target: { value: 'Rondo@2026' } });
    fireEvent.change(screen.getByLabelText('Confirmar nova senha do usuário'), { target: { value: 'Rondo@2026' } });
    fireEvent.click(screen.getByRole('button', { name: /Confirmar nova senha/i }));
    const passSecModal = await screen.findByRole('dialog');
    fireEvent.change(within(passSecModal).getByLabelText(/Usuário autorizado/i), { target: { value: 'YURIKNARF' } });
    fireEvent.change(within(passSecModal).getByLabelText(/Senha criptografada/i), { target: { value: '*159753' } });
    fireEvent.click(within(passSecModal).getByRole('button', { name: /Autorizar e executar/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // Relatórios: sem logomarca na aba em tela (reservada aos documentos A4) + alterna 4 abas consolidadas
    fireEvent.click(within(navAfterLogin).getByRole('button', { name: 'Relatórios' }));
    expect(screen.queryByRole('img', { name: /Rondotanques/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Consumo & Garantias' }));
    expect(screen.getByRole('heading', { name: /Consumo de Cores, Lotes Aplicados & Garantias/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Fiscal & MEI Anual' }));
    expect(screen.getByRole('heading', { name: /Controle Fiscal & Faturamento Anual MEI/i })).toBeInTheDocument();
  }, 20_000);

  it('opera do zero absoluto: cadastra cliente, cor/bobina, serviço composto na prateleira e desconta estoque gravando valores', async () => {
    render(<App />);

    fireEvent.change(screen.getByLabelText('Usuário'), { target: { value: 'YURIKNARF' } });
    fireEvent.change(screen.getByLabelText(/Senha ou chave mestra/i), { target: { value: '*159753' } });
    fireEvent.click(screen.getByRole('button', { name: /Acessar sistema/i }));
    expect(await screen.findByRole('heading', { name: 'Visão Geral' })).toBeInTheDocument();

    // 0. Sistema inicia zerado -> cadastra primeiro cliente CLI-0001
    const nav = screen.getByRole('navigation', { name: 'Navegação principal' });
    fireEvent.click(within(nav).getByRole('button', { name: 'Clientes' }));
    fireEvent.click(screen.getByRole('button', { name: /Novo cliente/i }));
    const cliDialog = await screen.findByRole('dialog');
    fireEvent.change(within(cliDialog).getByLabelText(/Nome \/ Razão social/i), {
      target: { value: 'Transportes Rondônia Ltda' },
    });
    fireEvent.click(within(cliDialog).getByRole('button', { name: /Salvar cliente/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // 1. Almoxarifado -> Entrada de material unificada: Laranja Refletivo (45m, bobina R$ 1.800,00 -> R$ 40,00/m)
    fireEvent.click(within(nav).getByRole('button', { name: 'Almoxarifado' }));
    fireEvent.click(screen.getByRole('button', { name: /Entrada de material/i }));

    const matDialog = await screen.findByRole('dialog');
    fireEvent.change(within(matDialog).getByLabelText(/Nome do material/i), {
      target: { value: 'Adesivo Laranja Painel' },
    });
    fireEvent.change(within(matDialog).getByLabelText(/Metragem \/ Qtd da bobina/i), { target: { value: '45' } });
    fireEvent.change(within(matDialog).getByLabelText(/Valor total pago/i), { target: { value: '1800,00' } });
    expect(within(matDialog).getByText(/40,00\s*\/\s*m/)).toBeInTheDocument();

    fireEvent.click(within(matDialog).getByRole('button', { name: /Registrar entrada no estoque/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Adesivo Laranja Painel')).toBeInTheDocument();
    expect(screen.getByText('45,00 m')).toBeInTheDocument();

    // 2. Fluxo -> Prateleira inferior -> Novo serviço padrão com 1,45 m de Laranja Refletivo
    fireEvent.click(within(nav).getByRole('button', { name: /^Fluxo/ }));
    fireEvent.click(screen.getByRole('button', { name: /Novo serviço padrão/i }));

    const srvDialog = await screen.findByRole('dialog');
    fireEvent.change(within(srvDialog).getByLabelText(/Nome do serviço/i), {
      target: { value: 'Adesivo Refletivo Painel 26 Metros' },
    });
    fireEvent.change(within(srvDialog).getByLabelText(/Preço de venda/i), { target: { value: '650,00' } });
    fireEvent.click(within(srvDialog).getByRole('button', { name: /Adicionar cor ao serviço/i }));

    const selectColor = within(srvDialog).getByLabelText<HTMLSelectElement>('Cor do insumo 1');
    const orangeOption = Array.from(selectColor.options).find((o) => o.text.includes('Adesivo Laranja Painel'));
    expect(orangeOption).toBeDefined();
    if (orangeOption) {
      fireEvent.change(selectColor, { target: { value: orangeOption.value } });
    }
    fireEvent.change(within(srvDialog).getByLabelText('Metragem da cor 1'), { target: { value: '1,45' } });
    expect(within(srvDialog).getByText(/Descontado:.*58,00/)).toBeInTheDocument();
    expect(within(srvDialog).getByText(/Bobina:.*1\.800,00/)).toBeInTheDocument();

    fireEvent.click(within(srvDialog).getByRole('button', { name: /Salvar serviço pré-estabelecido/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Localiza o serviço na prateleira e lança direto em Execução com desconto automático de estoque
    const searchInput = screen.getByPlaceholderText(/Buscar serviço por nome ou código/i);
    fireEvent.change(searchInput, { target: { value: 'Painel 26' } });
    expect(screen.getByText('Adesivo Refletivo Painel 26 Metros')).toBeInTheDocument();

    const execBtns = screen.getAllByRole('button', { name: /\+ Exec\./i });
    expect(execBtns.length).toBeGreaterThan(0);
    if (execBtns[0]) fireEvent.click(execBtns[0]);

    const picker = await screen.findByRole('dialog');
    fireEvent.click(within(picker).getByText(/CLI-0001/));
    expect(within(picker).getByText(/Composição de cores & custo previsto/i)).toBeInTheDocument();
    fireEvent.click(within(picker).getByRole('button', { name: /Prosseguir com lançamento/i }));

    // Exige rastreabilidade do autorizador antes de iniciar Execução e baixar estoque
    const authDialog = await screen.findByRole('dialog');
    fireEvent.change(within(authDialog).getByLabelText(/Nome completo do autorizador/i), {
      target: { value: 'Carlos Frota' },
    });
    fireEvent.change(within(authDialog).getByLabelText(/Cargo ou função/i), {
      target: { value: 'Gerente de Frota' },
    });
    fireEvent.change(within(authDialog).getByLabelText(/Documento \(CPF \/ CNPJ \/ RG\)/i), {
      target: { value: '12345678909' },
    });
    fireEvent.change(within(authDialog).getByLabelText(/Contato \(Telefone ou E-mail\)/i), {
      target: { value: '(69) 99988-7766' },
    });
    fireEvent.click(within(authDialog).getByRole('button', { name: /Autorizar e iniciar Execução/i }));

    // JobDrawer abre com os valores da bobina e valor descontado gravados no serviço
    expect(await screen.findByText(/Valores gravados no serviço/i)).toBeInTheDocument();
    expect(screen.getByText(/Valor da bobina:.*1\.800,00/)).toBeInTheDocument();
    expect(screen.getByText(/Valor descontado:.*58,00/)).toBeInTheDocument();
    expect(screen.getByText(/Saldo após baixa: 43,55 m/)).toBeInTheDocument();

    // Verifica estoque atualizado no Almoxarifado (45,00 - 1,45 = 43,55 m)
    const closeBtns = screen.getAllByRole('button', { name: /Fechar/i });
    if (closeBtns[0]) fireEvent.click(closeBtns[0]);
    fireEvent.click(within(nav).getByRole('button', { name: 'Almoxarifado' }));
    expect(screen.getByText('43,55 m')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Movimentações/i }));
    expect(screen.getAllByText(/-1,45 m/).length).toBeGreaterThan(0);
    expect(screen.getByText(/45,00 → 43,55/)).toBeInTheDocument();
  }, 20_000);
});
