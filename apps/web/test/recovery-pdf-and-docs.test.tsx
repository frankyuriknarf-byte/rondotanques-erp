import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AuthGate } from '../src/components/auth/AuthGate.js';
import { buildRecoveryKeyPdfHtml, buildReportHtml } from '../src/domain/documents.js';
import { createBlankDb } from '../src/domain/seed.js';
import {
  authenticateUser,
  createInitialAuthState,
  createManagedUser,
  recoverUserWithPdfKey,
  regenerateUserRecoveryKey,
} from '../src/store/authService.js';
import { ErpProvider } from '../src/store/erpStore.js';

describe('Chave de Recuperação em PDF, 3 falhas de senha e documentos A4 padronizados', () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it('inicia com único usuário master yuriknarf, gera chave PDF ao criar usuário e desbloqueia com chave', async () => {
    const initState = createInitialAuthState();
    expect(initState.users).toHaveLength(1);
    expect(initState.users[0]?.login).toBe('yuriknarf');

    // Cria novo operador e recebe chave única para PDF (armazenada apenas como hash PBKDF2 210k)
    const created = await createManagedUser(initState, {
      nome: 'Operador Teste',
      login: 'operador1',
      perfil: 'operador',
      senha: 'Senha@123',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.recoveryKey).toMatch(/^RTQ-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(created.user.recoveryKeyHash).toMatch(/^pbkdf2_210000\$/);

    // 3 erros consecutivos de senha
    let st = created.state;
    for (let i = 0; i < 3; i += 1) {
      const fail = await authenticateUser(st, 'operador1', 'Errada123');
      expect(fail.ok).toBe(false);
      if (!fail.ok) {
        st = fail.state;
        expect(fail.failedCount).toBe(i + 1);
      }
    }

    // Recupera acesso com a chave do PDF e rotaciona senha + chave
    const rec = await recoverUserWithPdfKey(st, {
      login: 'operador1',
      recoveryKey: created.recoveryKey,
      novaSenha: 'NovaSenha@456',
    });
    expect(rec.ok).toBe(true);
    if (!rec.ok) return;
    expect(rec.nextRecoveryKey).not.toBe(created.recoveryKey);

    // Chave antiga não pode ser reutilizada
    const replay = await recoverUserWithPdfKey(rec.state, {
      login: 'operador1',
      recoveryKey: created.recoveryKey,
      novaSenha: 'OutraSenha@789',
    });
    expect(replay.ok).toBe(false);

    // Regeneração de chave PDF pelo admin
    const regen = await regenerateUserRecoveryKey(rec.state, created.user.id);
    expect(regen.ok).toBe(true);
  }, 20_000);

  it('AuthGate não possui elementos USB e libera botão de Chave PDF após 3 erros de senha', async () => {
    render(
      <ErpProvider>
        <AuthGate />
      </ErpProvider>,
    );

    expect(screen.queryByTestId('usb-token-login-panel')).toBeNull();
    expect(screen.queryByTestId('pdf-recovery-trigger-panel')).toBeNull();

    const userInput = screen.getByPlaceholderText('Seu usuário de acesso');
    const passInput = screen.getByPlaceholderText('••••••••');
    const submitBtn = screen.getByRole('button', { name: /Acessar sistema/i });

    fireEvent.change(userInput, { target: { value: 'yuriknarf' } });
    for (let i = 0; i < 3; i += 1) {
      fireEvent.change(passInput, { target: { value: `Errada${String(i)}!` } });
      fireEvent.click(submitBtn);
      await waitFor(() => {
        expect(screen.getByRole('alert')).toBeTruthy();
      });
    }

    await waitFor(() => {
      expect(screen.getByTestId('pdf-recovery-trigger-panel')).toBeTruthy();
    });
  });

  it('documentos A4 trazem RONDOTANQUES na vertical em Poppins, apenas marca-d’água centralizada e título exato', () => {
    const db = createBlankDb();
    const pdfHtml = buildRecoveryKeyPdfHtml(
      db,
      {
        userName: 'YURIKNARF',
        userLogin: 'yuriknarf',
        userCode: 'USR-0001',
        userRoleLabel: 'Administrador',
        recoveryKey: 'RTQ-ABCD-EFGH-JKLM-NPQR',
      },
      'YURIKNARF',
    );
    expect(pdfHtml).toContain('RONDOTANQUES');
    expect(pdfHtml).toContain("font-family:'Poppins'");
    expect(pdfHtml).toContain('a4-watermark');
    expect(pdfHtml).toContain('CHAVE DE RECUPERAÇÃO DE ACESSO');
    expect(pdfHtml).not.toContain('DO LADO DE QUEM TRANSPORTA O BRASIL');

    const reportHtml = buildReportHtml(
      'Posição Atual do Almoxarifado',
      '0 material(is)',
      ['Código', 'Cor'],
      [],
      undefined,
      'YURIKNARF',
      db,
    );
    expect(reportHtml).toContain('RONDOTANQUES');
    expect(reportHtml).toContain('POSIÇÃO ATUAL DO ALMOXARIFADO');
    expect(reportHtml).not.toContain('DOCUMENTO');
    expect(reportHtml).not.toContain('DO LADO DE QUEM TRANSPORTA O BRASIL');
  });
});
