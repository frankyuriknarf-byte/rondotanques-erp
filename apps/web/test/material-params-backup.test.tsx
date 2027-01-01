import React, { useEffect } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MaterialColorModal } from '../src/components/inventory/StockColorModals.js';
import type { Material } from '../src/domain/types.js';
import { ErpProvider, useErp } from '../src/store/erpStore.js';
import { listAutoBackupSnapshots, useAutoBackupScheduler } from '../src/store/useAutoBackup.js';
import { SettingsView } from '../src/views/SettingsView.js';

const AuthBootstrap: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, login } = useErp();
  useEffect(() => {
    if (!isAuthenticated) {
      void login('YURIKNARF', '*159753');
    }
  }, [isAuthenticated, login]);
  if (!isAuthenticated) return null;
  return <>{children}</>;
};

const MaterialModalHarness: React.FC<{
  editingMaterial?: Material | null;
  onSavedCapture: (mat: Material) => void;
}> = ({ editingMaterial = null, onSavedCapture }) => (
  <ErpProvider>
    <AuthBootstrap>
      <MaterialColorModal
        open
        editingMaterial={editingMaterial}
        onClose={() => undefined}
        onSaved={onSavedCapture}
      />
    </AuthBootstrap>
  </ErpProvider>
);

describe('Parâmetros por material, limpeza de Ajustes e Backup diário nuvem+offline', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });
  });

  it('MaterialColorModal pré-preenche padrões do ramo (25%, 8%, 10%, 3 meses) e persiste edições', async () => {
    let savedMat: Material | null = null;
    render(
      <MaterialModalHarness
        onSavedCapture={(m) => {
          savedMat = m;
        }}
      />,
    );

    const margemInput = await screen.findByLabelText(/Margem mín\. \(%\)/i);
    await waitFor(() => {
      expect(screen.getByDisplayValue(/^COR-/i)).toBeInTheDocument();
    });
    const perdaInput = screen.getByLabelText(/Perda técnica \(%\)/i);
    const descontoInput = screen.getByLabelText(/Desconto máx\. \(%\)/i);
    const garantiaInput = screen.getByLabelText(/Garantia \(1 a 3 meses\)/i);

    expect(screen.getByText(/Parâmetros do material \(padrão do ramo\)/i)).toBeInTheDocument();
    expect(margemInput).toHaveValue('25');
    expect(perdaInput).toHaveValue('8');
    expect(descontoInput).toHaveValue('10');
    expect(garantiaInput).toHaveValue(3);

    fireEvent.change(screen.getByLabelText(/Nome do material \/ película/i), {
      target: { value: 'Adesivo Refletivo Prata Teste' },
    });
    fireEvent.change(margemInput, { target: { value: '30' } });
    fireEvent.change(perdaInput, { target: { value: '6,5' } });
    fireEvent.change(descontoInput, { target: { value: '12' } });
    fireEvent.change(garantiaInput, { target: { value: '2' } });

    expect(screen.getByLabelText(/Nome do material \/ película/i)).toHaveValue('Adesivo Refletivo Prata Teste');
    const form = document.getElementById('material-color-form') as HTMLFormElement;
    expect(form).not.toBeNull();
    fireEvent.submit(form);

    await waitFor(() => {
      expect(savedMat).not.toBeNull();
    });
    expect(savedMat).toMatchObject({
      nome: 'Adesivo Refletivo Prata Teste',
      margemMinPct: 30,
      perdaPct: 6.5,
      descontoMaxPct: 12,
      garantiaMeses: 2,
      garantiaMesesPadrao: 2,
    });
  });

  it('MaterialColorModal carrega parâmetros personalizados ao editar material existente', async () => {
    const existing: Material = {
      id: 'mat-custom-1',
      codigo: 'MAT-0001',
      sku: 'CUS-001',
      nome: 'Película Amarela Teste',
      classe: 'Adesivos',
      unidade: 'm',
      custoCents: 4000,
      cor: 'Amarelo Refletivo',
      corHex: '#FACC15',
      tamanhoBobina: 45,
      valorBobinaCents: 180000,
      largura: 1.22,
      minRetro: 100,
      garantiaAnos: 0.1667,
      garantiaMeses: 2,
      garantiaMesesPadrao: 2,
      margemMinPct: 32.5,
      perdaPct: 5,
      descontoMaxPct: 8,
      estoqueMin: 5,
      fornecedorId: '',
      inativo: false,
    };

    render(
      <MaterialModalHarness
        editingMaterial={existing}
        onSavedCapture={() => undefined}
      />,
    );

    const margemInput = await screen.findByLabelText(/Margem mín\. \(%\)/i);
    await waitFor(() => {
      expect(margemInput).toHaveValue('32,5');
    });
    expect(screen.getByLabelText(/Perda técnica \(%\)/i)).toHaveValue('5');
    expect(screen.getByLabelText(/Desconto máx\. \(%\)/i)).toHaveValue('8');
    expect(screen.getByLabelText(/Garantia \(1 a 3 meses\)/i)).toHaveValue(2);
  });

  it('SettingsView remove Parâmetros operacionais editáveis e PixPaymentCard em branco, e exibe backup duplo', async () => {
    render(
      <ErpProvider>
        <AuthBootstrap>
          <SettingsView />
        </AuthBootstrap>
      </ErpProvider>,
    );

    expect(await screen.findByText(/Regras padrão do ramo \(por material\)/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Margem mín\. 25% · Perda técnica 8% · Desconto máx\. 10% · Garantia 3 meses/i),
    ).toBeInTheDocument();

    // Não exibe mais o card editável standalone de Parâmetros operacionais
    expect(screen.queryByRole('heading', { name: /^Parâmetros operacionais$/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Desconto máx\. \(%\)/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Margem mín\. \(%\)/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Perda material \(%\)/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Salvar parâmetros/i })).not.toBeInTheDocument();

    // Integração CPF fica recolhida dentro de <details>
    const cpfSummary = screen.getByText(/Integração avançada de CPF \(opcional\)/i);
    expect(cpfSummary.closest('details')).not.toHaveAttribute('open');

    // Remove prévia em branco do PixPaymentCard mantendo dados Sicoob Credisul e aviso
    expect(screen.queryByTestId('pix-payment-card')).not.toBeInTheDocument();
    expect(screen.queryByText(/Cobrança Pix/i, { selector: 'button' })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        /Geração de QR Code Pix é feita exclusivamente dentro de uma OS ou orçamento aprovado vinculado a um cliente\./i,
      ),
    ).toBeInTheDocument();
    expect(screen.getByDisplayValue(/Sicoob Credisul/i)).toBeInTheDocument();

    // Aba Backup e dados exibe proteção dupla nuvem + offline
    fireEvent.click(screen.getByRole('button', { name: /Backup e dados/i }));

    expect(await screen.findByRole('heading', { name: /Backup diário automático \(24h\)/i })).toBeInTheDocument();
    expect(screen.getAllByText(/Nuvem \(Supabase\)/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Offline local \(Windows \/ iOS \/ Android\)/i)).toBeInTheDocument();
    expect(screen.getByTestId('backup-dual-status-badge')).toBeInTheDocument();
    expect(
      screen.getByText(/Se o envio à nuvem falhar ou estiver sem internet, a cópia fica salva automaticamente neste aparelho/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Exportar JSON/i })).toBeInTheDocument();
    expect(screen.getByText(/Importar JSON/i)).toBeInTheDocument();
  });

  it('useAutoBackupScheduler salva snapshot offline quando nuvem falha e reenvia ao ficar online', async () => {
    const onCompleted = vi.fn();
    const onCloudBackup = vi.fn<() => Promise<boolean>>().mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    const { result } = renderHook(() =>
      useAutoBackupScheduler(
        true,
        undefined,
        () => '{"backup":"offline-test"}',
        onCompleted,
        onCloudBackup,
      ),
    );

    await waitFor(() => {
      expect(onCompleted).toHaveBeenCalledTimes(1);
      expect(onCloudBackup).toHaveBeenCalledTimes(1);
      expect(result.current.lastStatus).toBe('offline_local');
    });
    expect(result.current.lastError).toBeTruthy();

    const savedList = await listAutoBackupSnapshots();
    expect(savedList.length).toBeGreaterThanOrEqual(1);
    expect(savedList[0]?.json).toBe('{"backup":"offline-test"}');

    act(() => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => {
      expect(onCloudBackup).toHaveBeenCalledTimes(2);
      expect(result.current.lastStatus).toBe('cloud');
      expect(result.current.lastError).toBeNull();
    });
  });

  it('useAutoBackupScheduler protege snapshot local sem chamar nuvem quando navigator.onLine é false', async () => {
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: false,
    });
    const onCompleted = vi.fn();
    const onCloudBackup = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);

    const { result } = renderHook(() =>
      useAutoBackupScheduler(
        true,
        { enabled: true, every: 24, unit: 'hours', lastRunAt: null },
        () => '{"backup":"no-network"}',
        onCompleted,
        onCloudBackup,
      ),
    );

    await waitFor(() => {
      expect(onCompleted).toHaveBeenCalledTimes(1);
      expect(result.current.lastStatus).toBe('offline_local');
    });
    expect(onCloudBackup).not.toHaveBeenCalled();

    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });
    act(() => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => {
      expect(onCloudBackup).toHaveBeenCalledTimes(1);
      expect(result.current.lastStatus).toBe('cloud');
    });
  });
});
