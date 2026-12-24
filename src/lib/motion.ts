/**
 * Utilidades de motion (puras, sin DOM). Los tokens visuales viven en globals.css;
 * aquí solo lo que necesita JavaScript (contadores).
 *
 * Regla de oro: la animación NUNCA cambia el dato. Siempre termina en el valor exacto.
 */

/** Duración de los contadores (= --dur-slow). */
export const COUNT_DURATION_MS = 600

/** ease-out exponencial: rápido al principio, se asienta suave al final. */
export function easeOutExpo(t: number): number {
  if (t <= 0) return 0
  if (t >= 1) return 1
  return 1 - Math.pow(2, -10 * t)
}

/** Céntimo intermedio entre dos importes (entero). t≥1 devuelve exactamente `to`. */
export function interpolateCents(from: number, to: number, t: number): number {
  if (t >= 1) return to
  return Math.round(from + (to - from) * easeOutExpo(t))
}

/** ¿Merece la pena animar? No si no cambia el valor o el usuario pide menos movimiento. */
export function shouldAnimateCount(from: number, to: number, reducedMotion: boolean): boolean {
  return !reducedMotion && from !== to && Number.isFinite(from) && Number.isFinite(to)
}
