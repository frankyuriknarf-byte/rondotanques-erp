import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TactileCalculatorModal } from '../src/components/common/TactileCalculatorModal.js';
import {
  createInitialCalcState,
  formatCalcDisplay,
  parseVoiceMathExpression,
  pressCalcBackspace,
  pressCalcClear,
  pressCalcDecimal,
  pressCalcDigit,
  pressCalcEquals,
  pressCalcOperator,
  pressCalcPercent,
  pressCalcToggleSign,
} from '../src/domain/quickCalc.js';

afterEach(cleanup);

describe('quickCalc pure engine', () => {
  it('executa soma exata sem erro de ponto flutuante e formata em PT-BR', () => {
    let st = createInitialCalcState();
    st = pressCalcDigit(st, '0');
    st = pressCalcDecimal(st);
    st = pressCalcDigit(st, '1');
    st = pressCalcOperator(st, '+');
    st = pressCalcDigit(st, '0');
    st = pressCalcDecimal(st);
    st = pressCalcDigit(st, '2');
    st = pressCalcEquals(st);

    expect(st.display).toBe('0.3');
    expect(formatCalcDisplay(st.display)).toBe('0,3');
    expect(st.expression).toBe('0,1 + 0,2');
  });

  it('reproduz 4.900 + 15.910 = 20.810 e trata porcentagem, sinal, backspace e divisão por zero', () => {
    let st = createInitialCalcState();
    for (const d of ['4', '9', '0', '0']) st = pressCalcDigit(st, d);
    st = pressCalcOperator(st, '+');
    for (const d of ['1', '5', '9', '1', '0']) st = pressCalcDigit(st, d);
    st = pressCalcEquals(st);
    expect(formatCalcDisplay(st.display)).toBe('20.810');
    expect(st.expression).toBe('4.900 + 15.910');

    // Porcentagem sobre soma: 100 + 15% = 115
    st = pressCalcClear();
    for (const d of ['1', '0', '0']) st = pressCalcDigit(st, d);
    st = pressCalcOperator(st, '+');
    st = pressCalcDigit(st, '1');
    st = pressCalcDigit(st, '5');
    st = pressCalcPercent(st);
    expect(st.display).toBe('15');
    st = pressCalcEquals(st);
    expect(st.display).toBe('115');

    // Sinal e backspace em entrada ativa
    st = pressCalcToggleSign(st);
    expect(st.display).toBe('-115');
    st = pressCalcClear();
    for (const d of ['1', '1', '5']) st = pressCalcDigit(st, d);
    st = pressCalcToggleSign(st);
    st = pressCalcBackspace(st);
    expect(st.display).toBe('-11');

    // Divisão por zero segura
    st = pressCalcClear();
    st = pressCalcDigit(st, '9');
    st = pressCalcOperator(st, '/');
    st = pressCalcDigit(st, '0');
    st = pressCalcEquals(st);
    expect(st.error).toBe('Divisão por 0');
  });

  it('interpreta voz em PT-BR sem usar eval ou Function', () => {
    const parsed = parseVoiceMathExpression('4900 mais 15910');
    expect(parsed?.display).toBe('20810');

    const div = parseVoiceMathExpression('100 dividido por 4');
    expect(div?.display).toBe('25');

    expect(parseVoiceMathExpression('apenas texto sem numeros')).toBeNull();
  });
});

describe('TactileCalculatorModal UI', () => {
  it('opera via clique, teclado, botão aplicar e isola Escape sem propagar para modais pai', async () => {
    const onClose = vi.fn();
    const onApply = vi.fn();
    const parentEsc = vi.fn();
    window.addEventListener('keydown', parentEsc);

    try {
      render(
        <TactileCalculatorModal
          open
          onClose={onClose}
          onApplyValue={onApply}
          placement="top-right"
        />,
      );

      expect(screen.getByTestId('tactile-calculator-modal')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: '3' }));
      fireEvent.click(screen.getByRole('button', { name: '0' }));
      fireEvent.click(screen.getByRole('button', { name: 'Somar' }));
      fireEvent.click(screen.getByRole('button', { name: '5' }));
      fireEvent.click(screen.getByTestId('qcalc-equals-btn'));
      expect(screen.getByTestId('qcalc-display')).toHaveTextContent('35');

      // Microfone sem suporte em jsdom informa honestamente
      fireEvent.click(screen.getByTestId('qcalc-mic-btn'));
      expect(screen.getByTestId('qcalc-expression')).toHaveTextContent(/indisponível/i);

      // Teclado multiplica por 2 => 70
      fireEvent.keyDown(window, { key: '*' });
      fireEvent.keyDown(window, { key: '2' });
      fireEvent.keyDown(window, { key: 'Enter' });
      expect(screen.getByTestId('qcalc-display')).toHaveTextContent('70');

      // Aplicar resultado fecha calculadora
      fireEvent.click(screen.getByTestId('qcalc-apply-btn'));
      expect(onApply).toHaveBeenCalledWith('70', 70);
      expect(onClose).toHaveBeenCalledTimes(1);

      // Escape fecha somente a calculadora
      parentEsc.mockClear();
      fireEvent.keyDown(window, { key: 'Escape' });
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
      expect(parentEsc).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', parentEsc);
    }
  });
});
