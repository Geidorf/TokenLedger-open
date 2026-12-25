import { describe, expect, it } from 'vitest';
import { numberInputText, parseNumberInput } from './parseNumberInput';

describe('parseNumberInput', () => {
  it.each([
    ['50', 50], ['12.5', 12.5], ['.5', 0.5], ['5.', 5], ['2000000.4', 2_000_000.4],
    ['12,50', 12.5], ['0,5', 0.5], ['0.500', 0.5], ['1234.500', 1234.5], ['1,5000', 1.5],
    ['1.500,00', 1500], ['1,500.50', 1500.5], ['1.234.567,89', 1_234_567.89],
    ['1.500.000', 1_500_000], ['1,500,000', 1_500_000], ['1,00,000', 100_000],
    ['1 500', 1500], ['1\u00a0500,50', 1500.5], ['1\u202f500', 1500], ["1'500.5", 1500.5], ['1’500', 1500],
    ['１５００', 1500], ['１，５００．５０', 1500.5], ['１２。５', 12.5], [' 50 ', 50], ['-5', -5], ['−5', -5],
  ])('%s 读成 %s，没有歧义', (raw, value) => {
    expect(parseNumberInput(raw)).toEqual({ value, ambiguous: false });
  });

  it.each([['1.500', 1500], ['1,500', 1500], ['１．５００', 1500], ['100.000', 100_000]])('%s 两种读法都通：按千位读并标出歧义', (raw, value) => {
    expect(parseNumberInput(raw)).toEqual({ value, ambiguous: true });
  });

  it.each(['', ' ', '.', ',', 'abc', '1e3', '5k', '€50', '1.5.0', '1,5,000.0', '1.500,00.5', '1 5', '1 50 0', '1.2 500', 'Infinity', '--5'])('%s 读不懂，不猜', (raw) => {
    expect(parseNumberInput(raw)).toBeNull();
  });

  it.each([[1.234, '1.2340'], [1500, '1500'], [12.5, '12.5'], [1e-7, '0.0000001'], [1e21, '1000000000000000000000']])('写回输入框的 %s 再读还是同一个数', (value, text) => {
    expect(numberInputText(value)).toBe(text);
    expect(parseNumberInput(text)).toEqual({ value, ambiguous: false });
  });
});
