import React, { useState } from 'react';
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthLockStage3D } from '../src/components/auth/AuthLockStage3D.js';
import {
  computeSecurityRingProgress,
  getCenterOutSlotOrder,
  MaskedPasswordField,
  TactileNumericKeypad,
} from '../src/components/auth/MaskedPasswordField.js';
import { AdaptiveCalendar } from '../src/components/ui/AdaptiveCalendar.js';
import { createBlankDb, seedDemoDb } from '../src/domain/seed.js';

describe('Login mascarado (AQORgvq), anel de segurança e Calendário tátil (AQN8z_u)', () => {
  afterEach(() => {
    cleanup();
  });
  it('computeSecurityRingProgress calcula progresso seguro do anel circular', () => {
    expect(computeSecurityRingProgress(0, false, false)).toBe(0);
    expect(computeSecurityRingProgress(3, false, false)).toBeCloseTo(0.5, 2);
    expect(computeSecurityRingProgress(6, false, false)).toBe(1);
    expect(computeSecurityRingProgress(12, false, false)).toBe(1);
    expect(computeSecurityRingProgress(1, true, false)).toBe(1);
    expect(computeSecurityRingProgress(4, false, true)).toBe(1);
  });

  it('MaskedPasswordField nunca expõe a senha em texto claro, bloqueia cópia/recorte e exibe slots mascarados', () => {
    const Harness: React.FC = () => {
      const [val, setVal] = useState('');
      const [showPad, setShowPad] = useState(true);
      return (
        <div>
          <MaskedPasswordField
            id="test-pass"
            name="rtq_test_pass"
            label="Senha secreta"
            value={val}
            onChange={setVal}
            hasError={false}
          />
          {showPad ? (
            <TactileNumericKeypad
              onKeyPress={(k) => setVal((prev) => prev + k)}
              onBackspace={() => setVal((prev) => prev.slice(0, -1))}
              onClear={() => setVal('')}
            />
          ) : null}
          <button type="button" onClick={() => setShowPad(false)}>
            Ocultar
          </button>
        </div>
      );
    };

    const { container } = render(<Harness />);
    const input = screen.getByLabelText<HTMLInputElement>('Senha secreta');
    expect(input.type).toBe('password');
    expect(screen.getByTestId('masked-password-field')).toHaveAttribute('data-slots', '8');
    expect(screen.queryByRole('button', { name: /mostrar senha|exibir senha|ocultar senha/i })).toBeNull();

    // Digita senha secreta de 9 chars -> auto-expande para 8 slots, exibe +1 overflow e nunca mostra texto claro
    fireEvent.change(input, { target: { value: 'Abc9!zX#Q' } });
    expect(container.textContent).not.toContain('Abc9!zX#Q');
    expect(screen.getByTestId('masked-password-field')).toHaveAttribute('data-slots', '8');
    expect(screen.getByTestId('masked-password-field')).toHaveAttribute('data-fill-origin', 'center');
    expect(screen.getAllByTestId('masked-slot-filled')).toHaveLength(8);
    expect(screen.getByTestId('masked-slot-overflow')).toHaveTextContent('+1');

    // Ordem simétrica do meio para os lados (sem toggle 6|8 — sempre 8 slots fixos aceitando 6 a 8 dígitos)
    expect(getCenterOutSlotOrder(6)).toEqual([2, 3, 1, 4, 0, 5]);
    expect(getCenterOutSlotOrder(8)).toEqual([3, 4, 2, 5, 1, 6, 0, 7]);
    expect(screen.queryByTestId('slot-count-6')).toBeNull();
    expect(screen.queryByTestId('slot-count-8')).toBeNull();

    // Preenchendo 2 e 6 dígitos dentro dos 8 slots fixos (do meio para as laterais)
    fireEvent.change(input, { target: { value: '12' } });
    expect(screen.getByTestId('masked-password-field')).toHaveAttribute('data-slots', '8');
    const filled2 = screen.getAllByTestId('masked-slot-filled').map((el) => el.getAttribute('data-slot-index'));
    expect(filled2).toEqual(['3', '4']);
    fireEvent.change(input, { target: { value: '123456' } });
    expect(screen.getByTestId('masked-password-field')).toHaveAttribute('data-slots', '8');
    const filled6 = screen.getAllByTestId('masked-slot-filled').map((el) => el.getAttribute('data-slot-index'));
    expect(filled6).toEqual(['1', '2', '3', '4', '5', '6']);

    // Bloqueia copy / cut / dragstart no campo de senha
    const copyEvent = createEvent.copy(input);
    const cutEvent = createEvent.cut(input);
    const dragEvent = createEvent.dragStart(input);
    fireEvent(input, copyEvent);
    fireEvent(input, cutEvent);
    fireEvent(input, dragEvent);
    expect(copyEvent.defaultPrevented).toBe(true);
    expect(cutEvent.defaultPrevented).toBe(true);
    expect(dragEvent.defaultPrevented).toBe(true);

    // Teclado tátil apaga e insere dígitos mantendo máscara
    fireEvent.click(screen.getByRole('button', { name: 'Limpar senha' }));
    expect(input.value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Tecla *' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tecla 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tecla 5' }));
    expect(input.value).toBe('*15');
    fireEvent.click(screen.getByRole('button', { name: 'Apagar último caractere' }));
    expect(input.value).toBe('*1');
    expect(screen.getAllByTestId('masked-slot-filled')).toHaveLength(2);
    expect(container.textContent).not.toContain('*1');
  });

  it('AuthLockStage3D expõe progresso do anel, estado de erro e verificado', () => {
    const { rerender } = render(
      <AuthLockStage3D verified={false} isDark={false} companyName="Rondotanques" progress={0.5} busy={false} hasError={false} />,
    );
    const stage = screen.getByTestId('auth-3d-stage');
    expect(stage).toHaveAttribute('data-progress', '0.50');
    expect(stage).toHaveAttribute('data-error', 'false');

    rerender(
      <AuthLockStage3D verified={false} isDark={true} companyName="Rondotanques" progress={1} busy={true} hasError={true} />,
    );
    expect(stage).toHaveAttribute('data-error', 'true');
    expect(stage).toHaveAttribute('data-busy', 'true');

    rerender(
      <AuthLockStage3D verified={true} isDark={true} companyName="Rondotanques" progress={1} busy={false} hasError={false} />,
    );
    expect(stage).toHaveAttribute('data-verified', 'true');
  });

  it('MaskedPasswordField exibe estados visuais de reconhecimento e acesso negado', () => {
    const { rerender } = render(
      <MaskedPasswordField id="s-pass" name="rtq_s" label="Senha" value="*159753" onChange={() => undefined} verified={false} hasError={false} />,
    );
    expect(screen.getByTestId('masked-status-label')).toHaveTextContent('Mascarado');

    rerender(
      <MaskedPasswordField id="s-pass" name="rtq_s" label="Senha" value="*159753" onChange={() => undefined} verified={true} hasError={false} />,
    );
    expect(screen.getByTestId('masked-password-field')).toHaveAttribute('data-status', 'verified');
    expect(screen.getByTestId('masked-status-label')).toHaveTextContent('Reconhecido');

    rerender(
      <MaskedPasswordField id="s-pass" name="rtq_s" label="Senha" value="000000" onChange={() => undefined} verified={false} hasError={true} />,
    );
    expect(screen.getByTestId('masked-password-field')).toHaveAttribute('data-status', 'denied');
    expect(screen.getByTestId('masked-status-label')).toHaveTextContent('Negado');
  });

  it('AdaptiveCalendar exibe Semana/Mês/Ano, setas por período e eventos clicáveis para módulo', () => {
    const db = createBlankDb();
    seedDemoDb(db);
    const onNavigateModule = vi.fn();
    render(<AdaptiveCalendar db={db} onNavigateModule={onNavigateModule} />);

    expect(screen.getByTestId('cal-mode-thumb')).toBeInTheDocument();
    expect(screen.getByTestId('cal-selected-tile')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Mês' }));
    expect(screen.getByRole('tab', { name: 'Mês' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('cal-grid')).toHaveAttribute('data-mode', 'month');

    fireEvent.click(screen.getByRole('tab', { name: 'Ano' }));
    expect(screen.getByTestId('cal-year-grid')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Próximo ano' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ano anterior' }));
    fireEvent.click(screen.getByRole('button', { name: /Jan/i }));
    expect(screen.getByTestId('cal-grid')).toHaveAttribute('data-mode', 'month');

    fireEvent.click(screen.getByRole('tab', { name: 'Semana' }));
    expect(screen.getByTestId('cal-grid')).toHaveAttribute('data-mode', 'week');
    fireEvent.click(screen.getByRole('button', { name: 'Próxima semana' }));
    fireEvent.click(screen.getByRole('button', { name: 'Semana anterior' }));
  });
});
