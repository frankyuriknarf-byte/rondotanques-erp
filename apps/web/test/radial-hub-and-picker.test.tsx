import React, { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { RadialCommandHub } from '../src/components/navigation/RadialCommandHub.js';
import { PresetServicesShelf, type PresetLaunchRequest } from '../src/components/kanban/PresetServicesShelf.js';
import { createBlankDb, seedDemoDb } from '../src/domain/seed.js';
import { ErpProvider } from '../src/store/erpStore.js';
import { STORAGE_KEY } from '../src/store/persistence.js';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const ShelfHarness: React.FC = () => {
  const [launchModal, setLaunchModal] = useState<PresetLaunchRequest | null>(null);
  return (
    <PresetServicesShelf
      launchModal={launchModal}
      onOpenLaunch={setLaunchModal}
      onCloseLaunch={() => setLaunchModal(null)}
      onOrderCreated={vi.fn()}
    />
  );
};

function renderSeededShelf() {
  const db = createBlankDb();
  seedDemoDb(db);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  render(
    <ErpProvider>
      <ShelfHarness />
    </ErpProvider>,
  );
  const firstClient = db.clientes.find((c) => !c.inativo);
  if (!firstClient) {
    throw new Error('Seed demo precisa ter ao menos um cliente ativo');
  }
  return { firstClient };
}

describe('RadialCommandHub theme-safe gradient', () => {
  it('usa apenas variáveis CSS do tema nos stops do gradiente de aura (sem hex azul/ciano/limão fixo)', () => {
    const db = createBlankDb();
    seedDemoDb(db);

    render(
      <RadialCommandHub
        db={db}
        allowedMods="*"
        alertCount={1}
        activeTab="overview"
        disabled={false}
        onNavigate={vi.fn()}
        onOpenSearch={vi.fn()}
        onNewQuote={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('radial-hub-trigger'));

    const dialog = screen.getByTestId('radial-hub-dialog');
    const stops = Array.from(dialog.querySelectorAll('#rtq-aura-stroke-grad stop')).map((stop) => ({
      offset: stop.getAttribute('offset'),
      stopColor: stop.getAttribute('stop-color'),
    }));

    expect(stops).toEqual([
      { offset: '0%', stopColor: 'var(--accent-strong)' },
      { offset: '50%', stopColor: 'var(--accent)' },
      { offset: '100%', stopColor: 'var(--accent-end)' },
    ]);

    const serializedColors = stops.map((s) => s.stopColor ?? '').join(' ');
    expect(serializedColors).not.toMatch(/#2563eb|#38bdf8|#0ea5e9|#ff7a18|#f59e0b|#a8e818/i);
  });

  it('exibe a camada de aura apenas na pétala ativa enquanto nenhuma sub-ação está focada', () => {
    const db = createBlankDb();
    seedDemoDb(db);

    render(
      <RadialCommandHub
        db={db}
        allowedMods="*"
        alertCount={0}
        activeTab="kanban"
        disabled={false}
        onNavigate={vi.fn()}
        onOpenSearch={vi.fn()}
        onNewQuote={vi.fn()}
      />,
    );

    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });

    const kanbanWedge = screen.getByTestId('radial-wedge-kanban');
    expect(kanbanWedge).toHaveAttribute('data-expanded', 'true');
    expect(screen.getByTestId('radial-wedge-aura-layer')).toHaveAttribute(
      'stroke',
      'url(#rtq-aura-stroke-grad)',
    );

    const subAction = screen.getByTestId('radial-subaction-kanban-new');
    fireEvent.focus(subAction);
    expect(subAction).toHaveAttribute('data-sub-active', 'true');
    expect(screen.queryByTestId('radial-wedge-aura-layer')).toBeNull();
  });
});

describe('PresetServicesShelf client picker UX & contrast', () => {
  it('preenche a barra superior ao selecionar cliente, colapsa a lista e permite trocar com contraste seguro', () => {
    const { firstClient } = renderSeededShelf();

    const quickOrcButtons = screen.getAllByRole('button', { name: /\+ Orç\./i });
    const firstBtn = quickOrcButtons[0];
    if (!firstBtn) throw new Error('Botão + Orç. esperado no catálogo');
    fireEvent.click(firstBtn);

    const dialog = screen.getByRole('dialog');
    const searchInput = within(dialog).getByLabelText<HTMLInputElement>(
      /1\. Escolha o cliente cadastrado/i,
    );
    expect(searchInput.className).toContain('rounded-full');
    expect(searchInput.className).toContain('h-11');

    const proceedBtn = within(dialog).getByRole('button', { name: /Prosseguir com lançamento/i });
    expect(proceedBtn).toBeDisabled();

    const candidateList = within(dialog).getByRole('group', { name: /Lista de clientes cadastrados/i });
    const clientOption = within(candidateList).getByRole('button', {
      name: new RegExp(firstClient.codigo),
    });
    expect(clientOption.className).not.toContain('bg-[var(--ink)]');
    expect(clientOption.className).not.toContain('text-white');

    fireEvent.click(clientOption);

    // Barra superior populada com Nome (Código) e lista colapsada
    expect(searchInput.value).toBe(`${firstClient.nome} (${firstClient.codigo})`);
    expect(within(dialog).queryByRole('group', { name: /Lista de clientes cadastrados/i })).toBeNull();
    expect(proceedBtn).not.toBeDisabled();

    // Chip de cliente selecionado usa tokens de contraste seguro (sem white-on-white no Graphite)
    const selectedBar = within(dialog).getByTestId('selected-client-bar');
    expect(selectedBar.className).toContain('border-[var(--accent)]');
    expect(selectedBar.className).toContain('bg-[var(--accent-soft)]');
    expect(selectedBar.className).toContain('text-[var(--ink)]');
    expect(selectedBar.className).not.toContain('bg-[var(--ink)]');
    expect(selectedBar.className).not.toContain('text-white');

    // Trocar limpa seleção e campo, foca busca e reabre a lista
    const swapBtn = within(selectedBar).getByRole('button', { name: /Trocar cliente selecionado/i });
    expect(swapBtn.className).toContain('rounded-full');
    expect(swapBtn.className).toContain('h-10');
    fireEvent.click(swapBtn);

    expect(searchInput.value).toBe('');
    expect(document.activeElement).toBe(searchInput);
    expect(within(dialog).queryByTestId('selected-client-bar')).toBeNull();
    expect(within(dialog).getByRole('group', { name: /Lista de clientes cadastrados/i })).toBeInTheDocument();
    expect(proceedBtn).toBeDisabled();
  });

  it('limpa o cliente selecionado ao editar manualmente o campo de busca e mostra vazio quando não há correspondência', () => {
    const { firstClient } = renderSeededShelf();

    const firstBtn = screen.getAllByRole('button', { name: /\+ Orç\./i })[0];
    if (!firstBtn) throw new Error('Botão + Orç. esperado no catálogo');
    fireEvent.click(firstBtn);

    const dialog = screen.getByRole('dialog');
    const searchInput = within(dialog).getByLabelText<HTMLInputElement>(
      /1\. Escolha o cliente cadastrado/i,
    );
    const clientOption = within(dialog).getByRole('button', {
      name: new RegExp(firstClient.codigo),
    });
    fireEvent.click(clientOption);
    expect(within(dialog).getByTestId('selected-client-bar')).toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: 'CLIENTE-INEXISTENTE-XYZ' } });
    expect(within(dialog).queryByTestId('selected-client-bar')).toBeNull();
    expect(within(dialog).getByText(/Nenhum cliente encontrado/i)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /Prosseguir com lançamento/i })).toBeDisabled();
  });
});
