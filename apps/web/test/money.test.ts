import { describe, expect, it } from 'vitest';
import {
  extensoBrl,
  formatBrl,
  formatNum,
  parseDecimal,
  parseMoneyToCents,
  round2,
  splitInstallments,
} from '../src/domain/money.js';
import {
  addBusinessDaysIso,
  formatDateBr,
  formatDateTimeBr,
  formatDateTimeSecBr,
  formatDoc,
  formatPhone,
  formatPlate,
  monthNamePt,
  normText,
} from '../src/domain/dates.js';

describe('money & date helpers (centavos inteiros e datas PT-BR)', () => {
  it('converte formatos brasileiros e americanos para centavos sem erro de ponto flutuante', () => {
    expect(parseMoneyToCents('R$ 1.500,00')).toBe(150_000);
    expect(parseMoneyToCents('1.500')).toBe(150_000);
    expect(parseMoneyToCents('1500.50')).toBe(150_050);
    expect(parseMoneyToCents('14,9')).toBe(1_490);
    expect(parseMoneyToCents('0,1')).toBe(10);
    expect(parseMoneyToCents('1,005')).toBe(101);
    expect(parseMoneyToCents('-25,50')).toBe(-2_550);
    expect(parseMoneyToCents(19.99)).toBe(1_999);
    expect(parseMoneyToCents(Number.NaN)).toBe(0);
    expect(parseMoneyToCents('')).toBe(0);
    expect(parseMoneyToCents('-')).toBe(0);
  });

  it('converte decimais gerais e formata números e valores por extenso', () => {
    expect(parseDecimal('1,22')).toBe(1.22);
    expect(parseDecimal('19.8')).toBe(19.8);
    expect(parseDecimal('1.250,5')).toBe(1250.5);
    expect(parseDecimal('1.250.50')).toBe(1250.5);
    expect(parseDecimal('abc')).toBe(0);
    expect(round2(Number.NaN)).toBe(0);
    expect(formatNum(12.345, 2)).toBe('12,35');

    expect(extensoBrl(0)).toBe('zero real');
    expect(extensoBrl(100)).toBe('um real');
    expect(extensoBrl(101)).toBe('um real e um centavo');
    expect(extensoBrl(100_00)).toBe('cem reais');
    expect(extensoBrl(100_000)).toBe('mil reais');
    expect(extensoBrl(245_678)).toContain('dois mil quatrocentos e cinquenta e seis reais');
    expect(extensoBrl(100_000_000)).toBe('um milhão de reais');
    expect(extensoBrl(2_345_600_12)).toContain('milhões');
  });

  it('formata centavos em moeda brasileira', () => {
    expect(formatBrl(150_050).replace(/\s/g, ' ')).toBe('R$ 1.500,50');
    expect(formatBrl(0).replace(/\s/g, ' ')).toBe('R$ 0,00');
  });

  it('divide parcelas em centavos mantendo a soma exata na última parcela', () => {
    const exact = splitInstallments(10_000, '30_60_90');
    expect(exact.map((p) => p.valorCents)).toEqual([3_400, 3_300, 3_300]);
    expect(exact.map((p) => p.dias)).toEqual([30, 60, 90]);

    const remainder = splitInstallments(10_001, '30_60_90');
    expect(remainder.map((p) => p.valorCents)).toEqual([3_400, 3_300, 3_301]);
    expect(remainder.reduce((acc, p) => acc + p.valorCents, 0)).toBe(10_001);
  });

  it('formata datas, placas, CPF/CNPJ, telefones e normaliza texto sem acento', () => {
    expect(formatDateBr('')).toBe('—');
    expect(formatDateBr('2026-12-06')).toBe('06/12/2026');
    expect(formatDateBr('invalida')).toBe('invalida');
    expect(formatDateTimeBr(null)).toBe('—');
    expect(formatDateTimeBr(Date.UTC(2026, 11, 6, 14, 30))).toContain('2026');
    expect(formatDateTimeSecBr(undefined)).toBe('—');
    expect(formatDateTimeSecBr(Date.UTC(2026, 11, 6, 14, 30, 45))).toContain('2026');
    expect(monthNamePt('2026-12')).toBeTruthy();
    expect(addBusinessDaysIso('2026-12-04', 2)).toBe('2026-12-08');

    expect(normText('Água & Película 123')).toBe('agua & pelicula 123');
    expect(normText({ ignored: true })).toBe('');
    expect(formatPlate('abc-1d23xyz')).toBe('ABC1D23');
    expect(formatDoc('12345678901')).toBe('123.456.789-01');
    expect(formatDoc('12345678000195')).toBe('12.345.678/0001-95');
    expect(formatDoc('123')).toBe('123');
    expect(formatPhone('69999991234')).toBe('(69) 99999-1234');
    expect(formatPhone('6933224100')).toBe('(69) 3322-4100');
    expect(formatPhone('123')).toBe('123');
  });
});
