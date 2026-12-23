/** Un precio es "desactualizado" si es más viejo que el umbral de su tipo. Siempre se muestra la fecha. */
export type InstrumentKind = 'stock' | 'crypto' | 'fund'

const HOUR = 3_600_000
export const STALE_AFTER_MS: Record<InstrumentKind, number> = {
  crypto: 24 * HOUR,
  stock: 5 * 24 * HOUR, // cubre fines de semana y festivos
  fund: 7 * 24 * HOUR, // los fondos valoran a diario pero se introducen a mano
}

export function isStale(kind: InstrumentKind, asOf: string | null, now: Date = new Date()): boolean {
  if (!asOf) return true
  const t = Date.parse(asOf)
  if (Number.isNaN(t)) return true
  return now.getTime() - t > STALE_AFTER_MS[kind]
}

/** ¿Merece la pena volver a pedir cotización? Para el auto-refresco: más de `minMs` desde el último intento. */
export function shouldAutoRefresh(lastAttemptMs: number | null, now: number, minMs = 6 * HOUR): boolean {
  return lastAttemptMs == null || now - lastAttemptMs >= minMs
}
