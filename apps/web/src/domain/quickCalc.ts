export type QuickCalcOperator = '+' | '-' | '*' | '/';

export interface QuickCalcState {
  display: string;
  expression: string;
  previous: number | null;
  operator: QuickCalcOperator | null;
  waitingForOperand: boolean;
  justEvaluated: boolean;
  error: string | null;
  evalCount: number;
}

const OP_SYMBOL: Record<QuickCalcOperator, string> = {
  '+': '+',
  '-': '−',
  '*': '×',
  '/': '÷',
};

const MAX_DIGITS = 12;

export function createInitialCalcState(): QuickCalcState {
  return {
    display: '0',
    expression: '',
    previous: null,
    operator: null,
    waitingForOperand: false,
    justEvaluated: false,
    error: null,
    evalCount: 0,
  };
}

function roundCalc(value: number): number {
  if (!Number.isFinite(value)) return NaN;
  return Math.round((value + Number.EPSILON) * 1e8) / 1e8;
}

function rawToNumber(raw: string): number {
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

function numberToRaw(value: number): string {
  const rounded = roundCalc(value);
  if (!Number.isFinite(rounded)) return '0';
  if (Object.is(rounded, -0)) return '0';
  const asStr = String(rounded);
  if (asStr.includes('e') || asStr.includes('E')) {
    return rounded.toPrecision(8).replace(/\.?0+$/, '');
  }
  return asStr;
}

export function formatCalcDisplay(raw: string): string {
  if (!raw || raw === '-') return raw === '-' ? '-0' : '0';
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [intPartRaw = '0', decPart] = unsigned.split('.');
  const digitsOnly = intPartRaw.replace(/\D/g, '') || '0';
  const grouped = digitsOnly.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const prefix = negative ? '-' : '';
  return decPart !== undefined ? `${prefix}${grouped},${decPart}` : `${prefix}${grouped}`;
}

function computeBinary(a: number, b: number, op: QuickCalcOperator): number | null {
  if (op === '+') return roundCalc(a + b);
  if (op === '-') return roundCalc(a - b);
  if (op === '*') return roundCalc(a * b);
  if (b === 0) return null;
  return roundCalc(a / b);
}

export function pressCalcClear(): QuickCalcState {
  return createInitialCalcState();
}

export function pressCalcDigit(state: QuickCalcState, digit: string): QuickCalcState {
  if (!/^[0-9]$/.test(digit)) return state;
  if (state.error) {
    return { ...createInitialCalcState(), display: digit };
  }
  if (state.waitingForOperand || state.justEvaluated) {
    return {
      ...state,
      display: digit,
      waitingForOperand: false,
      justEvaluated: false,
      expression: state.justEvaluated && !state.operator ? '' : state.expression,
    };
  }
  const unsignedDigits = state.display.replace(/[^0-9]/g, '');
  if (unsignedDigits.length >= MAX_DIGITS) return state;
  if (state.display === '0') return { ...state, display: digit };
  if (state.display === '-0') return { ...state, display: `-${digit}` };
  return { ...state, display: `${state.display}${digit}` };
}

export function pressCalcDecimal(state: QuickCalcState): QuickCalcState {
  if (state.error) {
    return { ...createInitialCalcState(), display: '0.' };
  }
  if (state.waitingForOperand || state.justEvaluated) {
    return {
      ...state,
      display: '0.',
      waitingForOperand: false,
      justEvaluated: false,
      expression: state.justEvaluated && !state.operator ? '' : state.expression,
    };
  }
  if (state.display.includes('.')) return state;
  return { ...state, display: `${state.display}.` };
}

export function pressCalcBackspace(state: QuickCalcState): QuickCalcState {
  if (state.error) return createInitialCalcState();
  if (state.waitingForOperand || state.justEvaluated) return state;
  if (state.display.length <= 1 || (state.display.length === 2 && state.display.startsWith('-'))) {
    return { ...state, display: '0' };
  }
  return { ...state, display: state.display.slice(0, -1) };
}

export function pressCalcToggleSign(state: QuickCalcState): QuickCalcState {
  if (state.error) return state;
  if (state.display === '0' || state.display === '0.') return state;
  const next = state.display.startsWith('-') ? state.display.slice(1) : `-${state.display}`;
  return { ...state, display: next, waitingForOperand: false };
}

export function pressCalcPercent(state: QuickCalcState): QuickCalcState {
  if (state.error) return state;
  const cur = rawToNumber(state.display);
  const computed =
    state.previous !== null && (state.operator === '+' || state.operator === '-')
      ? (state.previous * cur) / 100
      : cur / 100;
  return {
    ...state,
    display: numberToRaw(computed),
    waitingForOperand: false,
    justEvaluated: false,
  };
}

export function pressCalcOperator(state: QuickCalcState, nextOp: QuickCalcOperator): QuickCalcState {
  if (state.error) return state;
  const inputValue = rawToNumber(state.display);

  // Trocar operador quando o usuário ainda não digitou o segundo número
  if (state.operator !== null && state.waitingForOperand) {
    return {
      ...state,
      operator: nextOp,
      expression: `${formatCalcDisplay(numberToRaw(state.previous ?? inputValue))} ${OP_SYMBOL[nextOp]}`,
    };
  }

  if (state.previous === null || state.operator === null || state.justEvaluated) {
    return {
      ...state,
      previous: inputValue,
      operator: nextOp,
      waitingForOperand: true,
      justEvaluated: false,
      expression: `${formatCalcDisplay(numberToRaw(inputValue))} ${OP_SYMBOL[nextOp]}`,
    };
  }

  const res = computeBinary(state.previous, inputValue, state.operator);
  if (res === null) {
    return {
      ...createInitialCalcState(),
      display: '0',
      expression: `${formatCalcDisplay(numberToRaw(state.previous))} ${OP_SYMBOL[state.operator]} ${formatCalcDisplay(state.display)}`,
      error: 'Divisão por 0',
      evalCount: state.evalCount + 1,
    };
  }
  const formatted = numberToRaw(res);
  return {
    ...state,
    display: formatted,
    previous: res,
    operator: nextOp,
    waitingForOperand: true,
    justEvaluated: false,
    expression: `${formatCalcDisplay(formatted)} ${OP_SYMBOL[nextOp]}`,
  };
}

export function pressCalcEquals(state: QuickCalcState): QuickCalcState {
  if (state.error) return state;
  if (state.operator === null || state.previous === null) {
    return { ...state, justEvaluated: true, evalCount: state.evalCount + 1 };
  }
  const current = rawToNumber(state.display);
  const expr = `${formatCalcDisplay(numberToRaw(state.previous))} ${OP_SYMBOL[state.operator]} ${formatCalcDisplay(numberToRaw(current))}`;
  const res = computeBinary(state.previous, current, state.operator);
  if (res === null) {
    return {
      ...createInitialCalcState(),
      display: '0',
      expression: expr,
      error: 'Divisão por 0',
      evalCount: state.evalCount + 1,
    };
  }
  return {
    display: numberToRaw(res),
    expression: expr,
    previous: null,
    operator: null,
    waitingForOperand: false,
    justEvaluated: true,
    error: null,
    evalCount: state.evalCount + 1,
  };
}

/**
 * Converte fala simples em PT-BR (ex.: "4900 mais 15910", "250 vezes 3")
 * em estado calculado sem usar eval() ou Function().
 */
export function parseVoiceMathExpression(transcript: string): QuickCalcState | null {
  const cleaned = transcript
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/dividido\s+por/g, '/')
    .replace(/multiplicado\s+por/g, '*')
    .replace(/vezes|x/g, '*')
    .replace(/mais/g, '+')
    .replace(/menos/g, '-')
    .replace(/,/g, '.')
    .replace(/[^0-9.+\-*/\s]/g, ' ')
    .trim();

  const tokens = cleaned.match(/\d+(?:\.\d+)?|[+\-*/]/g);
  if (!tokens || tokens.length === 0) return null;

  let st = createInitialCalcState();
  const firstToken = tokens[0];
  if (!firstToken || !/^\d/.test(firstToken)) return null;

  st = { ...st, display: numberToRaw(Number(firstToken)) };
  if (tokens.length === 1) return { ...st, justEvaluated: true, evalCount: 1 };

  let i = 1;
  while (i + 1 < tokens.length) {
    const op = tokens[i];
    const rhs = tokens[i + 1];
    if (!op || !rhs || !['+', '-', '*', '/'].includes(op) || !/^\d/.test(rhs)) break;
    st = pressCalcOperator(st, op as QuickCalcOperator);
    st = { ...st, display: numberToRaw(Number(rhs)), waitingForOperand: false };
    i += 2;
  }
  return pressCalcEquals(st);
}
