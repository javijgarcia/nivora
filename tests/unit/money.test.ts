import { describe, expect, it } from 'vitest'
import {
  centsToDecimalString,
  centsToInputString,
  decimalToCents,
  formatCents,
  parseAmountToCents,
} from '@/lib/money'

describe('parseAmountToCents', () => {
  it.each([
    ['12,50', 1250],
    ['12.5', 1250],
    ['12', 1200],
    ['0,05', 5],
    ['0.05', 5],
    [',5', 50],
    ['1.234,56', 123456],
    ['1,234.56', 123456],
    ['1.234', 123400],
    ['1.234.567,89', 123456789],
    ['1 234,5', 123450],
    ['€12', 1200],
    ['12 €', 1200],
    ['-5,2', -520],
    ['+7', 700],
    ['  3,00  ', 300],
  ])('%s → %i céntimos', (input, expected) => {
    expect(parseAmountToCents(input)).toBe(expected)
  })

  it.each(['', '   ', 'abc', '12,345', '12.3456', '1,2,3', '--5', '1.2.3', '12a', '99999999999999,99'])(
    '%j → null',
    (input) => {
      expect(parseAmountToCents(input)).toBeNull()
    },
  )

  it('no sufre errores de coma flotante', () => {
    // 0.1 + 0.2 en float es 0.30000000000000004; en céntimos enteros es exacto
    const sum = parseAmountToCents('0,10')! + parseAmountToCents('0,20')!
    expect(sum).toBe(30)
    expect(parseAmountToCents('19,99')! * 3).toBe(5997)
    expect(parseAmountToCents('1.005,10')).toBe(100510)
  })
})

describe('conversiones', () => {
  it('centsToDecimalString', () => {
    expect(centsToDecimalString(1250)).toBe('12.50')
    expect(centsToDecimalString(5)).toBe('0.05')
    expect(centsToDecimalString(0)).toBe('0.00')
    expect(centsToDecimalString(-520)).toBe('-5.20')
    expect(centsToDecimalString(123456789)).toBe('1234567.89')
  })
  it('decimalToCents (numeric de Postgres)', () => {
    expect(decimalToCents(12.5)).toBe(1250)
    expect(decimalToCents('2455.20')).toBe(245520)
    expect(decimalToCents(0.1 + 0.2)).toBe(30)
    expect(decimalToCents(null)).toBe(0)
    expect(decimalToCents(-45.3)).toBe(-4530)
  })
  it('centsToInputString', () => {
    expect(centsToInputString(1250)).toBe('12,50')
  })
  it('formatCents en español/EUR', () => {
    expect(formatCents(123456).replace(/\s/g, ' ')).toBe('1234,56 €')
    expect(formatCents(-4530).replace(/\s/g, ' ')).toContain('45,30')
    expect(formatCents(1250, { signed: true })).toContain('+')
  })
})
