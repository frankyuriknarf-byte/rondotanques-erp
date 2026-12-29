import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.js';
import { DocumentLookupInput } from '../src/components/clients/DocumentLookupBar.js';
import { ContextMenuProvider, useContextMenu } from '../src/components/common/ContextMenu.js';
import { VehiclePlatesBadge } from '../src/components/common/VehiclePlatesBadge.js';
import { InvoiceAttachmentAndOcrTab } from '../src/components/fiscal/InvoiceAttachmentAndOcrTab.js';
import { OverviewChart } from '../src/components/charts/OverviewChart.js';
import { lookupCpfProfile } from '../src/domain/brLookup.js';
import { addDaysIso, todayIso } from '../src/domain/dates.js';
import { createBlankDb, seedDemoDb } from '../src/domain/seed.js';
import type { Vehicle } from '../src/domain/types.js';
import { ErpProvider, useErp } from '../src/store/erpStore.js';
import {
  computeAutoBackupIntervalMs,
  isAutoBackupDue,
  listAutoBackupSnapshots,
  saveAutoBackupSnapshot,
} from '../src/store/useAutoBackup.js';

const ContextMenuHarness: React.FC<{ onAction: () => void }> = ({ onAction }) => {
  const ctx = useContextMenu();
  return (
    <div
      data-testid="ctx-target"
      onContextMenu={(e) =>
        ctx.open(
          e,
          [
            { id: 'add', label: 'Adicionar item', onSelect: onAction },
            { id: 'del', label: 'Excluir / Inativar', danger: true, onSelect: () => undefined },
          ],
          'Registro teste',
        )
      }
    >
      Área clicável
    </div>
  );
};

describe('ERP v3 UI & Security — Fluxos Visuais, Idle Lock, ContextMenu, OCR e Backup (TDD)', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('Req #14: VehiclePlatesBadge exibe 1ª placa (cavalo) maior e 2ª/3ª placas (reboques) menores ao lado', () => {
    const bitrem: Vehicle = {
      id: 'veh-3p',
      codigo: 'VEI-003',
      clienteId: 'cli-1',
      placa: 'ABC1D23',
      tipoConjunto: 'reboque_3',
      placasAdicionais: ['EFG4H56', 'IJK7L89'],
      tipo: 'Rodotrem Tanque',
      comprimento: 25,
      modelo: 'Volvo FH 540',
      ano: 2024,
      criado: Date.now(),
    };

    render(<VehiclePlatesBadge vehicle={bitrem} />);
    const mainPlate = screen.getByTestId('vehicle-plate-primary');
    const secondaryPlates = screen.getAllByTestId('vehicle-plate-secondary');
    expect(mainPlate).toHaveTextContent('ABC1D23');
    expect(secondaryPlates).toHaveLength(2);
    expect(secondaryPlates[0]).toHaveTextContent('EFG4H56');
    expect(secondaryPlates[1]).toHaveTextContent('IJK7L89');
  });

  it('Req #9: OverviewChart em 30d renderiza barras Pipeline adaptativas com 30 períodos', () => {
    const db = createBlankDb();
    seedDemoDb(db, 'Admin');
    render(<OverviewChart db={db} period="30d" />);
    expect(screen.getByTestId('chart-pipeline-bars')).toBeInTheDocument();
    expect(screen.getAllByTestId('overview-pipeline-bar')).toHaveLength(30);
  });

  it('Req #11: Menu de contexto por botão direito abre, executa ação e fecha com Esc', () => {
    const spy = vi.fn();
    render(
      <ContextMenuProvider>
        <ContextMenuHarness onAction={spy} />
      </ContextMenuProvider>,
    );

    fireEvent.contextMenu(screen.getByTestId('ctx-target'), { clientX: 100, clientY: 120 });
    expect(screen.getByTestId('context-menu')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Adicionar item' }));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('context-menu')).not.toBeInTheDocument();

    fireEvent.contextMenu(screen.getByTestId('ctx-target'), { clientX: 100, clientY: 120 });
    expect(screen.getByTestId('context-menu')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('context-menu')).not.toBeInTheDocument();
  });

  it('Req #5: DocumentLookupInput valida CPF de 11 dígitos e exibe Região Fiscal', async () => {
    const onResolved = vi.fn();
    const onNotify = vi.fn();
    render(
      <ErpProvider>
        <DocumentLookupInput
          value="529.982.247-25"
          onChange={() => undefined}
          onResolved={onResolved}
          onNotify={onNotify}
        />
      </ErpProvider>,
    );

    expect(screen.getByText('CPF válido')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /consultar/i }));
    await waitFor(() => {
      expect(screen.getByText(/7ª Região Fiscal/i)).toBeInTheDocument();
    });
  });

  it('Req #7: InvoiceAttachmentAndOcrTab aceita upload XML e exibe Dados da nota extraídos', async () => {
    const onChange = vi.fn();
    const onApply = vi.fn();
    render(
      <InvoiceAttachmentAndOcrTab value={null} uploadedBy="Admin" onChange={onChange} onApplyFields={onApply} />,
    );

    const xmlContent = `<nfeProc><NFe><infNFe Id="NFe11261211222333000181550010000123451000012345"><ide><mod>55</mod><serie>1</serie><nNF>12345</nNF><dhEmi>2026-12-06T10:00:00-04:00</dhEmi></ide><emit><CNPJ>11222333000181</CNPJ><xNome>Distribuidora RO Ltda</xNome></emit><total><ICMSTot><vNF>1800.00</vNF></ICMSTot></total></infNFe></NFe></nfeProc>`;
    const file = new File([xmlContent], 'nota-12345.xml', { type: 'application/xml' });
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toBeTruthy();

    fireEvent.change(fileInput, { target: { files: [file] } });
    await waitFor(() => {
      expect(onChange).toHaveBeenCalled();
    });
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ nfNumero: '12345', valorTotalCents: 180_000 }));
  });

  it('Req #18: Agendador de backup automático calcula horas/dias/mês e salva snapshots rotativos', async () => {
    expect(computeAutoBackupIntervalMs('hours', 6)).toBe(6 * 3_600_000);
    expect(computeAutoBackupIntervalMs('days', 2)).toBe(2 * 86_400_000);
    expect(computeAutoBackupIntervalMs('months', 1)).toBe(30 * 86_400_000);

    const now = Date.now();
    expect(isAutoBackupDue({ enabled: true, every: 1, unit: 'hours', lastRunAt: now - 3_700_000 }, now)).toBe(true);
    expect(isAutoBackupDue({ enabled: true, every: 1, unit: 'hours', lastRunAt: now - 10_000 }, now)).toBe(false);
    expect(isAutoBackupDue({ enabled: false, every: 1, unit: 'hours', lastRunAt: null }, now)).toBe(false);

    await saveAutoBackupSnapshot('{"test":true}', now);
    const list = await listAutoBackupSnapshots();
    expect(list.length).toBeGreaterThanOrEqual(1);
    expect(list[0]?.json).toBe('{"test":true}');
  });

  it('Reqs #2, #3, #4, #16a, #17 e #18: zero símbolos Mac, sem duplicidade, barra horizontal, Liquid Glass no Kanban, calculadora e bloqueio 15 min', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<App />);

    const loginInput = await screen.findByLabelText(/usuário/i);
    const passInput = screen.getByLabelText(/senha ou chave mestra/i);
    fireEvent.change(loginInput, { target: { value: 'YURIKNARF' } });
    fireEvent.change(passInput, { target: { value: '*159753' } });
    fireEvent.click(screen.getByRole('button', { name: /acessar sistema/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /visão geral/i })).toBeInTheDocument();
    });

    // Zero símbolos Mac (⌘, ↵) no DOM
    expect(document.body.textContent).not.toContain('⌘');
    expect(document.body.textContent).not.toContain('↵');

    // Barra lateral fixa slim (sem botão expandir/retrair) e apenas 1 gatilho Rastrear Ctrl+K
    expect(screen.queryByRole('button', { name: /retrair barra lateral|expandir barra lateral/i })).toBeNull();
    expect(screen.getByLabelText('Barra lateral de navegação')).toHaveAttribute('data-sidebar-state', 'collapsed');
    expect(screen.getAllByText(/Ctrl\+K/i)).toHaveLength(1);

    // Faixa horizontal compacta "Precisa de você"
    expect(screen.getByTestId('needs-you-strip')).toBeInTheDocument();

    // Abre Fluxo (Kanban) e valida bolinhas Manchester + popover Apple Liquid Glass
    fireEvent.click(screen.getByRole('button', { name: 'Fluxo' }));
    await waitFor(() => {
      expect(screen.getByTestId('manchester-dot-azul')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId('manchester-dot-azul'));
    expect(screen.getByTestId('manchester-legend-popover')).toBeInTheDocument();

    // Abre Almoxarifado -> Calculadora & Margem
    fireEvent.click(screen.getByRole('button', { name: 'Almoxarifado' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /calculadora & margem/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /calculadora & margem/i }));
    expect(screen.getByTestId('adhesive-cost-calculator')).toBeInTheDocument();

    // Atividade do mouse/teclado reinicia o contador antes de completar 15 min
    fireEvent.mouseMove(window);
    fireEvent.mouseMove(window);
    fireEvent.keyDown(window, { key: 'a' });

    // Avança 15 minutos sem interação -> bloqueio automático por inatividade preservando tela
    act(() => {
      vi.advanceTimersByTime(15 * 60 * 1000 + 2_000);
    });

    await waitFor(() => {
      expect(screen.getByTestId('idle-lock-overlay')).toBeInTheDocument();
      expect(screen.getByText(/bloqueada por inatividade/i)).toBeInTheDocument();
    });

    // Desbloqueia com a senha administrativa preservando o estado em tela
    const unlockPass = screen.getByLabelText(/senha para desbloquear/i);
    fireEvent.change(unlockPass, { target: { value: '*159753' } });
    fireEvent.click(screen.getByRole('button', { name: /desbloquear/i }));
    await waitFor(() => {
      expect(screen.getByTestId('auth-3d-stage')).toHaveAttribute('data-verified', 'true');
    });
    act(() => {
      vi.advanceTimersByTime(600);
    });
    await waitFor(() => {
      expect(screen.queryByTestId('idle-lock-overlay')).not.toBeInTheDocument();
    });
    // Continua na aba Almoxarifado -> Calculadora após desbloquear
    expect(screen.getByTestId('adhesive-cost-calculator')).toBeInTheDocument();
  });

  it('Store v3: bloqueia NF duplicada em lotes/compras/pedidos e permite com autorização administrativa + inactivateOrDelete + API CPF externa', async () => {
    const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => <ErpProvider>{children}</ErpProvider>;
    const { result } = renderHook(() => useErp(), { wrapper });

    await act(async () => {
      await result.current.login('YURIKNARF', '*159753');
    });

    let matId = '';
    let cliId = '';
    let fornId = '';
    act(() => {
      const cli = result.current.saveClient({
        tipo: 'PJ',
        nome: 'Transportes RO',
        doc: '11.222.333/0001-81',
        fone: '(69) 99999-0000',
        email: '',
        cidade: 'Vilhena/RO',
        endereco: '',
      });
      cliId = cli.id;
      const forn = result.current.saveSupplier({
        nome: 'Fornecedor RO',
        doc: '12.345.678/0001-95',
        fone: '',
        email: '',
        cidade: 'Vilhena/RO',
        categoria: 'Insumos',
      });
      fornId = forn.id;
      const mat = result.current.saveMaterial({
        sku: 'AZ-TEST',
        nome: 'Azul Refletivo Teste',
        classe: 'Adesivos',
        unidade: 'm',
        custoCents: 4_000,
        largura: 1.22,
        minRetro: 100,
        garantiaAnos: 0.25,
        estoqueMin: 5,
        fornecedorId: forn.id,
      });
      matId = mat.id;
    });

    // 1. Entrada de lote + duplicidade bloqueada + override autorizado
    let ok1 = false;
    let dupBlocked = true;
    let dupOverride = false;
    act(() => {
      ok1 = result.current.registerCoilLot({
        materialId: matId,
        qtdIni: 20,
        largura: 1.22,
        custoCents: 4_000,
        nf: '551100',
        fornecedorId: fornId,
      });
      dupBlocked = result.current.registerCoilLot({
        materialId: matId,
        qtdIni: 10,
        largura: 1.22,
        custoCents: 4_000,
        nf: '551100',
        fornecedorId: fornId,
      });
      dupOverride = result.current.registerCoilLot({
        materialId: matId,
        qtdIni: 10,
        largura: 1.22,
        custoCents: 4_000,
        nf: '551100',
        fornecedorId: fornId,
        allowDuplicateNfAuthorized: true,
        duplicateAuthorizedBy: 'YURIKNARF',
      });
    });
    expect(ok1).toBe(true);
    expect(dupBlocked).toBe(false);
    expect(dupOverride).toBe(true);

    // 2. Compras com NF duplicada bloqueada + override autorizado
    act(() => {
      result.current.createPurchase(fornId, addDaysIso(todayIso(), 5), 28, [
        { tipo: 'insumo', materialId: matId, descricao: 'Azul', qtd: 5, unidade: 'm', custoUnitCents: 4_000 },
      ]);
    });
    const poId = result.current.db.compras[0]?.id ?? '';
    let poDupBlocked = true;
    let poDupOverride = false;
    act(() => {
      poDupBlocked = result.current.receivePurchase(poId, {
        nf: '551100',
        itens: [{ qtd: 5, conforme: true }],
      });
      poDupOverride = result.current.receivePurchase(
        poId,
        { nf: '551100', itens: [{ qtd: 5, conforme: true }] },
        { authorizedBy: 'YURIKNARF' },
      );
    });
    expect(poDupBlocked).toBe(false);
    expect(poDupOverride).toBe(true);

    // 3. Pedidos com NF duplicada bloqueada + override autorizado
    let ord1Id = '';
    let ord2Id = '';
    act(() => {
      ord1Id = result.current.saveOrder({
        clienteId: cliId,
        veiculoIds: [],
        itens: [],
        desconto: 0,
        freteCents: 0,
        condicao: 'avista',
        prazoDias: 3,
        validade: addDaysIso(todayIso(), 10),
        entregaTipo: 'instalacao',
        prioridade: 'normal',
        obs: '',
      }).id;
      ord2Id = result.current.saveOrder({
        clienteId: cliId,
        veiculoIds: [],
        itens: [],
        desconto: 0,
        freteCents: 0,
        condicao: 'avista',
        prazoDias: 3,
        validade: addDaysIso(todayIso(), 10),
        entregaTipo: 'instalacao',
        prioridade: 'normal',
        obs: '',
      }).id;
    });
    let nf1 = false;
    let nfDup = true;
    let nfAuth = false;
    act(() => {
      nf1 = result.current.attachNf(ord1Id, {
        modelo: 'NFS-e',
        numero: '88001',
        emissao: todayIso(),
        valorCents: 10_000,
        status: 'conferida',
      });
      nfDup = result.current.attachNf(ord2Id, {
        modelo: 'NFS-e',
        numero: '88001',
        emissao: todayIso(),
        valorCents: 10_000,
        status: 'conferida',
      });
      nfAuth = result.current.attachNf(
        ord2Id,
        {
          modelo: 'NFS-e',
          numero: '88001',
          emissao: todayIso(),
          valorCents: 10_000,
          status: 'conferida',
        },
        { authorizedBy: 'YURIKNARF' },
      );
    });
    expect(nf1).toBe(true);
    expect(nfDup).toBe(false);
    expect(nfAuth).toBe(true);

    // 4. Inativação via store (motivo curto rejeitado + inativação válida)
    act(() => {
      const bad = result.current.inactivateOrDelete({
        entityType: 'material',
        id: matId,
        motivo: 'x',
        mode: 'inactivate',
      });
      expect(bad.ok).toBe(false);
      const r = result.current.inactivateOrDelete({
        entityType: 'material',
        id: matId,
        motivo: 'Material danificado em estoque',
        mode: 'inactivate',
      });
      expect(r.ok).toBe(true);
    });

    // 5. API externa CPF configurada (mock fetch + bloqueio SSRF .local/loopback)
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ nome: 'MARIA SILVA RO', telefone: '69999991111', email: 'm@ro.br', cidade: 'Vilhena' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const dbExt = createBlankDb();
    dbExt.config.cpfApiUrl = 'https://cpf.exemplo.com.br/v1/{cpf}';
    dbExt.config.cpfApiToken = 'tok-test';
    const extRes = await lookupCpfProfile('11144477735', dbExt);
    expect(extRes.ok).toBe(true);
    if (extRes.ok) {
      expect(extRes.externalMatch?.nome).toBe('Maria Silva RO');
    }
    // Deve bloquear hosts privados/loopback/.local
    dbExt.config.cpfApiUrl = 'https://cpf.exemplo.local/v1/{cpf}';
    const blockedRes = await lookupCpfProfile('11144477735', dbExt);
    expect(blockedRes.ok).toBe(true);
    if (blockedRes.ok) {
      expect(blockedRes.externalMatch).toBeUndefined();
    }
    fetchMock.mockRestore();
  });
});
