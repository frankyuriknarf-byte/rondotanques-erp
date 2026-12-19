import type { CheckState, PaymentState } from './types.js';

const ALLOWED_PAYMENT_TRANSITIONS: Record<PaymentState, readonly PaymentState[]> = {
  Pendente: ['Processando', 'Autorizado', 'Pago', 'Parcial', 'Expirado', 'Falhou'],
  Processando: ['Autorizado', 'Pago', 'Parcial', 'Expirado', 'Falhou'],
  Autorizado: ['Pago', 'Parcial', 'Falhou', 'Estornado', 'EmDisputa'],
  Parcial: ['Pago', 'Estornado', 'Devolvido', 'EmDisputa'],
  Pago: ['Estornado', 'Devolvido', 'EmDisputa'],
  EmDisputa: ['Pago', 'Estornado', 'Devolvido'],
  Expirado: [],
  Falhou: [],
  Estornado: [],
  Devolvido: [],
};

const ALLOWED_CHECK_TRANSITIONS: Record<CheckState, readonly CheckState[]> = {
  em_carteira: ['depositado', 'quitado'],
  depositado: ['compensado', 'devolvido'],
  devolvido: ['reapresentado', 'quitado'],
  reapresentado: ['compensado', 'devolvido'],
  compensado: ['quitado'],
  quitado: [],
};

export function canTransitionPaymentState(from: PaymentState, to: PaymentState): boolean {
  if (from === to) return true;
  return ALLOWED_PAYMENT_TRANSITIONS[from].includes(to);
}

export function assertPaymentTransition(from: PaymentState, to: PaymentState): void {
  if (!canTransitionPaymentState(from, to)) {
    throw new Error(`Transição de estado de pagamento inválida: ${from} -> ${to}.`);
  }
}

export function canTransitionCheckState(from: CheckState, to: CheckState): boolean {
  return ALLOWED_CHECK_TRANSITIONS[from].includes(to);
}

export function assertCheckTransition(from: CheckState, to: CheckState): void {
  if (!canTransitionCheckState(from, to)) {
    throw new Error(`Transição de ciclo de vida do cheque inválida: ${from} -> ${to}.`);
  }
}
