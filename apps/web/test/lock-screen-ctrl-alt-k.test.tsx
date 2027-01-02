import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App.js';

describe('Lock Screen (Ctrl+Alt+K), brand wordmarks & creator signature placement', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it('oculta Frank Yuri no AuthGate/AppShell e exibe apenas abaixo de Bloquear / Sair', async () => {
    render(<App />);

    // AuthGate: sem Frank Yuri no topo nem rodapé
    expect(screen.getByRole('heading', { name: 'Entrar no sistema' })).toBeInTheDocument();
    expect(screen.queryByTestId('auth-creator-top')).not.toBeInTheDocument();
    expect(screen.queryByTestId('auth-creator-footer')).not.toBeInTheDocument();
    expect(screen.queryByText('Frank')).not.toBeInTheDocument();

    // Login
    fireEvent.change(screen.getByLabelText('Usuário'), { target: { value: 'YURIKNARF' } });
    fireEvent.change(screen.getByLabelText(/Senha ou chave mestra/i), { target: { value: '*159753' } });
    fireEvent.click(screen.getByRole('button', { name: /Acessar sistema/i }));
    expect(await screen.findByRole('heading', { name: 'Visão Geral' })).toBeInTheDocument();

    // AppShell: sem assinatura fora do menu do usuário
    expect(screen.queryByTestId('app-creator-top-right')).not.toBeInTheDocument();
    expect(screen.queryByTestId('app-creator-footer')).not.toBeInTheDocument();
    expect(screen.queryByTestId('user-menu-creator-signature')).not.toBeInTheDocument();

    // Dual wordmarks presentes (desktop header + vertical rail)
    expect(screen.getByTestId('brand-wordmark-desktop')).toBeInTheDocument();
    const sidebar = screen.getByLabelText('Barra lateral de navegação');
    expect(within(sidebar).getByTestId('brand-wordmark-vertical')).toBeInTheDocument();
    expect(within(sidebar).getByText('RONDOTANQUES ADESIVOS')).toBeInTheDocument();

    // Abre popover do usuário e valida Frank Yuri imediatamente abaixo de Bloquear / Sair
    fireEvent.click(screen.getByRole('button', { name: /YURIKNARF/i }));
    const popover = screen.getByTestId('user-menu-popover');
    const logoutBtn = within(popover).getByRole('button', { name: /Bloquear \/ Sair/i });
    const signature = within(popover).getByTestId('user-menu-creator-signature');
    expect(signature).toHaveClass('text-[var(--ink-3)]');
    expect(within(signature).getByText('Frank')).toHaveClass('font-semibold');
    expect(within(signature).getByText('Yuri')).toHaveClass('font-thin');
    expect(logoutBtn.compareDocumentPosition(signature) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('aciona tela de bloqueio via Ctrl+Alt+K com relógio squircle, data, alertas persistentes e desbloqueio PBKDF2', async () => {
    render(<App />);

    fireEvent.change(screen.getByLabelText('Usuário'), { target: { value: 'YURIKNARF' } });
    fireEvent.change(screen.getByLabelText(/Senha ou chave mestra/i), { target: { value: '*159753' } });
    fireEvent.click(screen.getByRole('button', { name: /Acessar sistema/i }));
    expect(await screen.findByRole('heading', { name: 'Visão Geral' })).toBeInTheDocument();

    // Carrega base demo para verificar alertas prioritários reais na tela de bloqueio (sem vazar nome de cliente)
    const nav = screen.getByRole('navigation', { name: 'Navegação principal' });
    fireEvent.click(within(nav).getByRole('button', { name: 'Ajustes' }));
    fireEvent.click(screen.getByRole('button', { name: /Backup e dados/i }));
    fireEvent.click(screen.getByRole('button', { name: /Carregar demonstração/i }));
    const secDialog = await screen.findByRole('dialog');
    fireEvent.change(within(secDialog).getByLabelText(/Usuário autorizado/i), { target: { value: 'YURIKNARF' } });
    fireEvent.change(within(secDialog).getByLabelText(/Senha criptografada/i), { target: { value: '*159753' } });
    fireEvent.click(within(secDialog).getByRole('button', { name: /Autorizar e executar/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // Ctrl+Alt+K bloqueia manualmente sem abrir CommandPalette
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true, altKey: true });

    const overlay = await screen.findByTestId('idle-lock-overlay');
    expect(overlay).toHaveAttribute('data-lock-reason', 'manual');
    expect(screen.queryByPlaceholderText(/Buscar pedido/i)).not.toBeInTheDocument();
    expect(within(overlay).getByText('Tela bloqueada manualmente')).toBeInTheDocument();
    expect(within(overlay).getByTestId('lock-clock').querySelectorAll('.lock-clock-tile')).toHaveLength(4);
    expect(within(overlay).getByTestId('lock-date').textContent.trim().length).toBeGreaterThan(4);

    // Notificações persistentes estilo Apple sem expor nomes de clientes
    const stack = within(overlay).getByTestId('lock-notifications-stack');
    const notifButtons = stack.querySelectorAll('[data-testid^="lock-notif-"]:not([data-testid="lock-notif-toggle"])');
    expect(notifButtons.length).toBeGreaterThan(0);
    expect(stack.textContent).not.toMatch(/Express Cacoal|LTDA/i);

    // Seleciona primeira notificação e verifica que desbloqueio real retorna sem erro
    const firstNotif = notifButtons[0];
    if (firstNotif) fireEvent.click(firstNotif);

    fireEvent.change(within(overlay).getByLabelText(/Senha para desbloquear/i), { target: { value: '*159753' } });
    fireEvent.click(within(overlay).getByRole('button', { name: /Desbloquear/i }));

    await waitFor(
      () => {
        expect(screen.queryByTestId('idle-lock-overlay')).not.toBeInTheDocument();
      },
      { timeout: 3000 },
    );

    // Valida registro BLOQUEIO_MANUAL na auditoria
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Navegação principal' })).getByRole('button', { name: 'Auditoria' }));
    expect(await screen.findByText(/BLOQUEIO_MANUAL/i)).toBeInTheDocument();
  }, 40_000);
});
