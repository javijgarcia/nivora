import { describe, expect, it } from 'vitest'
import { easeOutExpo, interpolateCents, shouldAnimateCount } from '@/lib/motion'

describe('motion · contadores', () => {
  it('la curva es monótona y acotada en 0..1', () => {
    let prev = -1
    for (let i = 0; i <= 20; i++) {
      const v = easeOutExpo(i / 20)
      expect(v).toBeGreaterThanOrEqual(prev)
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThanOrEqual(1)
      prev = v
    }
    expect(easeOutExpo(0)).toBe(0)
    expect(easeOutExpo(1)).toBe(1)
  })

  it('termina SIEMPRE en el importe exacto (también con negativos y céntimos)', () => {
    for (const [a, b] of [[0, 123456], [123456, 1], [-5000, 7], [7, -5000], [999999999, 1000000001]] as const) {
      expect(interpolateCents(a, b, 1)).toBe(b)
      expect(interpolateCents(a, b, 2)).toBe(b)
    }
  })

  it('siempre devuelve céntimos enteros y dentro del rango', () => {
    for (let i = 0; i < 100; i++) {
      const v = interpolateCents(-12345, 98765, i / 100)
      expect(Number.isInteger(v)).toBe(true)
      expect(v).toBeGreaterThanOrEqual(-12345)
      expect(v).toBeLessThanOrEqual(98765)
    }
  })

  it('no anima si no cambia el valor o hay reducción de movimiento', () => {
    expect(shouldAnimateCount(100, 100, false)).toBe(false)
    expect(shouldAnimateCount(100, 200, true)).toBe(false)
    expect(shouldAnimateCount(100, 200, false)).toBe(true)
    expect(shouldAnimateCount(NaN, 200, false)).toBe(false)
  })
})
