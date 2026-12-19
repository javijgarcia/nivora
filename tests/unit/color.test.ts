import { describe, expect, it } from 'vitest'
import { contrastRatio, readableOn } from '@/lib/color'
import { ACCOUNT_COLORS } from '@/schemas/account'

describe('color', () => {
  it('readableOn elige el texto con más contraste', () => {
    expect(readableOn('#102B35')).toBe('#FFFFFF')
    expect(readableOn('#FFFFFF')).toBe('#102B35')
    expect(readableOn('#D98A4B')).toBe('#102B35') // naranja: el blanco daría ~2.7:1
    expect(readableOn('#67D6AD')).toBe('#102B35')
  })
  it('colores no válidos caen a blanco', () => {
    expect(readableOn('red')).toBe('#FFFFFF')
  })
  it('todos los colores de cuenta ofrecidos dan texto legible (≥ 4.5:1, WCAG AA)', () => {
    for (const c of ACCOUNT_COLORS) {
      expect(contrastRatio(readableOn(c), c), c).toBeGreaterThanOrEqual(4.5)
    }
  })
})
