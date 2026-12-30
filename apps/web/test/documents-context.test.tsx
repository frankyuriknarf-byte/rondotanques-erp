import React, { useEffect, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ClientFormModal, VehicleFormModal } from '../src/components/clients/ClientModals.js';
import { formatBrl } from '../src/domain/money.js';
import type { Client, Vehicle } from '../src/domain/types.js';
import { loadVaultDocuments, saveVaultDocuments } from '../src/store/attachmentsStore.js';
import { ErpProvider, useErp } from '../src/store/erpStore.js';
import { DocumentsView, formatOrderContextLabel } from '../src/views/DocumentsView.js';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const ContextSeedHarness: React.FC<{
  onReady?: (info: { orderCode: string; orderTotal: number; client: Client; vehicle: Vehicle }) => void;
  children: (info: { client: Client; vehicle: Vehicle; orderCode: string; orderTotal: number }) => React.ReactNode;
}> = ({ onReady, children }) => {
  const { db, saveClient, saveVehicle, saveOrder } = useErp();
  const [seeded, setSeeded] = useState<{
    client: Client;
    vehicle: Vehicle;
    orderCode: string;
    orderTotal: number;
  } | null>(null);

  useEffect(() => {
    if (seeded) return;
    const cli = saveClient({
      tipo: 'PJ',
      nome: 'Transportadora Guaporé Ltda',
      doc: '12.345.678/0001-95',
      fone: '(69) 99999-0001',
      email: 'contato@guapore.demo',
      cidade: 'Vilhena/RO',
      endereco: 'Av. Brasil, 100',
    });
    const veh = saveVehicle({
      clienteId: cli.id,
      placa: 'ABC1D23',
      tipoConjunto: 'articulado_2',
      placasAdicionais: ['EFG4H56'],
      tipo: 'Bitrem / Rodotrem (CVC)',
      comprimento: 19.8,
      modelo: 'Randon Tanque 35k',
      ano: 2024,
    });
    const ord = saveOrder({
      clienteId: cli.id,
      veiculoIds: [veh.id],
      itens: [
        {
          id: 'it-1',
          produtoId: '',
          desc: 'Faixa Refletiva Lateral Tanque',
          unid: 'un',
          larg: 0,
          alt: 0,
          comp: 0,
          qtd: 2,
          precoUnitCents: 65_000,
          base: 2,
          totalCents: 130_000,
          consumo: 0,
          area: 0,
          custoCents: 50_000,
          veiculoId: veh.id,
          veiculoPlaca: veh.placa,
        },
      ],
      desconto: 0,
      freteCents: 0,
      condicao: 'avista',
      prazoDias: 5,
      validade: '2026-12-30',
      entregaTipo: 'retirada',
      prioridade: 'normal',
      obs: 'Aplicação completa',
    });
    const info = { client: cli, vehicle: veh, orderCode: ord.codigo, orderTotal: 130_000 };
    setSeeded(info);
    onReady?.(info);
  }, [onReady, saveClient, saveOrder, saveVehicle, seeded]);

  if (!seeded || db.pedidos.length === 0) return null;
  return <>{children(seeded)}</>;
};

describe('Documentos contextuais e anexos rápidos no cadastro', () => {
  it('formatOrderContextLabel lida com cliente ausente e OS sem itens sem retornar código puro', () => {
    const FakeCheck: React.FC = () => {
      const { db } = useErp();
      const label = formatOrderContextLabel(
        {
          id: 'ord-missing',
          codigo: 'ORC-00135',
          clienteId: 'cli-inexistente',
          veiculoIds: [],
          itens: [],
          desconto: 0,
          freteCents: 0,
          condicao: 'avista',
          prazoDias: 3,
          validade: '2026-12-30',
          entregaTipo: 'retirada',
          prioridade: 'normal',
          obs: '',
          fase: 'orcamento',
          prodEtapa: 0,
          enviado: false,
          criado: Date.now(),
          vendedor: 'Yuri',
          retrabalhos: 0,
          historico: [],
          consumos: [],
          inspecoes: [],
          totalCents: 45_000,
        },
        db,
      );
      return <div data-testid="fallback-label">{label}</div>;
    };

    render(
      <ErpProvider>
        <FakeCheck />
      </ErpProvider>,
    );

    const text = screen.getByTestId('fallback-label').textContent;
    expect(text).toContain('ORC-00135');
    expect(text).toContain('Cliente não informado');
    expect(text).toContain('Sem serviço lançado');
    expect(text).toContain('450,00');
    expect(text).toContain('Orçamento');
  });

  it('DocumentsView exibe contexto completo na seleção de OS, pré-visualização, filtro e vínculo de veículo', async () => {
    const seededRef: {
      current: { client: Client; vehicle: Vehicle; orderCode: string; orderTotal: number } | null;
    } = { current: null };
    render(
      <ErpProvider>
        <ContextSeedHarness onReady={(info) => { seededRef.current = info; }}>
          {() => <DocumentsView onOpenOrder={() => undefined} />}
        </ContextSeedHarness>
      </ErpProvider>,
    );

    await waitFor(() => expect(seededRef.current).not.toBeNull());
    const seededInfo = seededRef.current;
    if (!seededInfo) return;
    const { client, vehicle, orderCode, orderTotal } = seededInfo;

    // 1. OS / Orçamento: opção nunca exibe apenas o código puro
    fireEvent.change(screen.getByLabelText('Tipo de vínculo documental'), { target: { value: 'pedido' } });
    const osSelect = screen.getByLabelText<HTMLSelectElement>('OS vinculada');
    const osOption = Array.from(osSelect.options).find((o) => o.text.includes(orderCode));
    expect(osOption).toBeDefined();
    expect(osOption?.text).toContain('Transportadora Guaporé Ltda');
    expect(osOption?.text).toContain('Faixa Refletiva Lateral Tanque');
    expect(osOption?.text).toContain('1.300,00');
    expect(osOption?.text).not.toBe(orderCode);

    // Seleciona OS e valida card rico de pré-visualização
    fireEvent.change(osSelect, { target: { value: osOption?.value ?? '' } });
    const preview = screen.getByTestId('selected-order-preview');
    expect(preview).toHaveTextContent('Transportadora Guaporé Ltda');
    expect(preview).toHaveTextContent('Faixa Refletiva Lateral Tanque');
    expect(preview).toHaveTextContent('ABC1D23 / EFG4H56');
    expect(preview).toHaveTextContent('1.300,00');
    expect(preview).toHaveTextContent('Orçamento');

    // Filtro inline por placa / empresa funciona
    const filterInput = screen.getByLabelText('Filtrar OS vinculada');
    fireEvent.change(filterInput, { target: { value: 'SEM-MATCH-999' } });
    expect(osSelect.options).toHaveLength(1);
    expect(osSelect.options[0]?.text).toContain('Nenhuma OS encontrada');
    fireEvent.change(filterInput, { target: { value: 'Guaporé' } });
    expect(Array.from(osSelect.options).some((o) => o.text.includes(orderCode))).toBe(true);

    // Anexa documento e valida vinculoLabel rico gravado na lista
    const orderFile = new File(['%PDF-1.4 os'], 'proposta-os.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByTestId('vault-file-input'), { target: { files: [orderFile] } });
    await waitFor(() => expect(screen.getAllByTestId('vault-doc-row')).toHaveLength(1));
    const expectedLabel = `${orderCode} · Transportadora Guaporé Ltda · ${formatBrl(orderTotal).replace(/\u00a0/g, ' ')}`;
    expect(screen.getByTestId('vault-doc-row')).toHaveTextContent(expectedLabel);

    // 2. Cliente: dropdown inclui código e documento
    fireEvent.change(screen.getByLabelText('Tipo de vínculo documental'), { target: { value: 'cliente' } });
    const cliSelect = screen.getByLabelText<HTMLSelectElement>('Cliente vinculado ao documento');
    const cliOption = Array.from(cliSelect.options).find((o) => o.value === client.id);
    expect(cliOption?.text).toContain(client.nome);
    expect(cliOption?.text).toContain(client.codigo);
    expect(cliOption?.text).toContain(client.doc);

    // 3. Veículo / Placa: opção inclui placas, modelo e proprietário e salva vínculo 'veiculo'
    fireEvent.change(screen.getByLabelText('Tipo de vínculo documental'), { target: { value: 'veiculo' } });
    const vehSelect = screen.getByLabelText<HTMLSelectElement>('Veículo vinculado ao documento');
    const vehOption = Array.from(vehSelect.options).find((o) => o.value === vehicle.id);
    expect(vehOption?.text).toContain('ABC1D23');
    expect(vehOption?.text).toContain('Randon Tanque 35k');
    expect(vehOption?.text).toContain(client.nome);

    fireEvent.change(vehSelect, { target: { value: vehicle.id } });
    expect(screen.getByTestId('selected-vehicle-preview')).toHaveTextContent('ABC1D23 / EFG4H56');
    const crlvFile = new File(['%PDF-1.4 crlv'], 'crlv-2026.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByTestId('vault-file-input'), { target: { files: [crlvFile] } });
    await waitFor(() => expect(screen.getAllByTestId('vault-doc-row')).toHaveLength(2));
    const savedCrlv = loadVaultDocuments().find((d) => d.nome === 'crlv-2026.pdf');
    expect(savedCrlv?.vinculoTipo).toBe('veiculo');
    expect(savedCrlv?.vinculoId).toBe(vehicle.id);
  });

  it('ClientFormModal e VehicleFormModal enfileiram anexos na criação e exibem/anexam na edição', async () => {
    const TestModals: React.FC = () => {
      const { db } = useErp();
      const [cliOpen, setCliOpen] = useState(true);
      const [editingCli, setEditingCli] = useState<Client | null>(null);
      const [vehOpen, setVehOpen] = useState(false);
      const [editingVeh, setEditingVeh] = useState<Vehicle | null>(null);

      const firstClient = db.clientes[0] ?? null;
      const firstVehicle = db.veiculos[0] ?? null;

      return (
        <div>
          <button type="button" onClick={() => { setEditingCli(firstClient); setCliOpen(true); }}>
            Editar primeiro cliente
          </button>
          <button type="button" onClick={() => { setEditingVeh(null); setVehOpen(true); }}>
            Novo veículo
          </button>
          <button type="button" onClick={() => { setEditingVeh(firstVehicle); setVehOpen(true); }}>
            Editar primeiro veículo
          </button>
          <div data-testid="audit-count">{db.audit.filter((a) => a.acao === 'ANEXAR_DOC').length}</div>
          <div data-testid="first-client-id">{firstClient?.id ?? ''}</div>
          <div data-testid="first-vehicle-id">{firstVehicle?.id ?? ''}</div>

          <ClientFormModal open={cliOpen} onClose={() => setCliOpen(false)} editing={editingCli} />
          <VehicleFormModal
            open={vehOpen}
            onClose={() => setVehOpen(false)}
            defaultClientId={firstClient?.id ?? ''}
            editing={editingVeh}
          />
        </div>
      );
    };

    render(
      <ErpProvider>
        <TestModals />
      </ErpProvider>,
    );

    // 1. Criar cliente com anexo na fila -> grava vinculado ao ID recém-criado
    const cliDialog = screen.getByRole('dialog');
    fireEvent.change(within(cliDialog).getByLabelText(/Nome \/ Razão social/i), {
      target: { value: 'Expresso Norte Ltda' },
    });
    const cliDocFile = new File(['%PDF-1.4 contrato'], 'contrato-social.pdf', { type: 'application/pdf' });
    fireEvent.change(within(cliDialog).getByTestId('quick-docs-input-cliente'), {
      target: { files: [cliDocFile] },
    });
    await waitFor(() => expect(within(cliDialog).getByTestId('quick-doc-queued')).toHaveTextContent('contrato-social.pdf'));

    fireEvent.click(within(cliDialog).getByRole('button', { name: /Salvar cliente/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    const createdClientId = screen.getByTestId('first-client-id').textContent;
    expect(createdClientId).not.toBe('');
    const savedCliDoc = loadVaultDocuments().find((d) => d.nome === 'contrato-social.pdf');
    expect(savedCliDoc?.vinculoTipo).toBe('cliente');
    expect(savedCliDoc?.vinculoId).toBe(createdClientId);
    expect(screen.getByTestId('audit-count').textContent).toBe('1');

    // 2. Reabre edição do cliente -> exibe documento anexado imediatamente e permite novo upload
    fireEvent.click(screen.getByRole('button', { name: 'Editar primeiro cliente' }));
    const editCliDialog = await screen.findByRole('dialog');
    expect(within(editCliDialog).getByTestId('entity-attached-doc')).toHaveTextContent('contrato-social.pdf');
    expect(within(editCliDialog).getByRole('button', { name: 'Visualizar contrato-social.pdf' })).toBeInTheDocument();
    expect(within(editCliDialog).getByRole('button', { name: 'Baixar contrato-social.pdf' })).toBeInTheDocument();

    const extraCliFile = new File(['%PDF-1.4 cnpj'], 'cartao-cnpj.pdf', { type: 'application/pdf' });
    fireEvent.change(within(editCliDialog).getByTestId('quick-docs-input-cliente'), {
      target: { files: [extraCliFile] },
    });
    await waitFor(() => expect(within(editCliDialog).getAllByTestId('entity-attached-doc')).toHaveLength(2));
    fireEvent.click(within(editCliDialog).getByRole('button', { name: 'Cancelar' }));

    // 3. Criar veículo com CRLV na fila -> grava vinculado ao ID recém-criado
    fireEvent.click(screen.getByRole('button', { name: 'Novo veículo' }));
    const vehDialog = await screen.findByRole('dialog');
    fireEvent.change(within(vehDialog).getByLabelText('Placa principal'), { target: { value: 'XYZ9K88' } });
    const vehFile = new File(['%PDF-1.4 crlv'], 'crlv-xyz.pdf', { type: 'application/pdf' });
    fireEvent.change(within(vehDialog).getByTestId('quick-docs-input-veiculo'), {
      target: { files: [vehFile] },
    });
    await waitFor(() => expect(within(vehDialog).getByTestId('quick-doc-queued')).toHaveTextContent('crlv-xyz.pdf'));

    fireEvent.click(within(vehDialog).getByRole('button', { name: /Salvar veículo/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    const createdVehId = screen.getByTestId('first-vehicle-id').textContent;
    expect(createdVehId).not.toBe('');
    const savedVehDoc = loadVaultDocuments().find((d) => d.nome === 'crlv-xyz.pdf');
    expect(savedVehDoc?.vinculoTipo).toBe('veiculo');
    expect(savedVehDoc?.vinculoId).toBe(createdVehId);

    // 4. Editar veículo exibe documento previamente salvo
    const preseeded = loadVaultDocuments();
    saveVaultDocuments([
      {
        id: 'att_preseeded',
        nome: 'laudo-vistoria.pdf',
        ext: 'pdf',
        mime: 'application/pdf',
        tamanho: 2048,
        categoria: 'certidao',
        vinculoTipo: 'veiculo',
        vinculoId: createdVehId,
        vinculoLabel: 'XYZ9K88',
        ts: Date.now(),
        user: 'Yuri',
      },
      ...preseeded,
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Editar primeiro veículo' }));
    const editVehDialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(editVehDialog).getAllByTestId('entity-attached-doc')).toHaveLength(2));
    expect(within(editVehDialog).getByText('laudo-vistoria.pdf')).toBeInTheDocument();
  });
});
