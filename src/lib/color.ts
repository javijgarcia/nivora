/** Utilidades de color para garantizar texto legible sobre colores elegidos por el usuario. */

function channel(v: number): number {
  const c = v / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

export function luminance(hex: string): number {
  const h = hex.replace('#', '')
  const r = parseInt(h.slice(0, 2), 16)
  const g = parseInt(h.slice(2, 4), 16)
  const b = parseInt(h.slice(4, 6), 16)
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

export const INK = '#102B35'
export const PAPER = '#FFFFFF'

/** Color de texto (blanco o petróleo) con mayor contraste sobre `background`. */
export function readableOn(background: string): string {
  if (!/^#[0-9a-fA-F]{6}$/.test(background)) return PAPER
  return contrastRatio(PAPER, background) >= contrastRatio(INK, background) ? PAPER : INK
}
