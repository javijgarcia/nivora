/**
 * Posiciones de inversión: coste, precio medio, plusvalías realizadas y latentes.
 *
 * - Método de coste: FIFO (primeras compras, primeras ventas). Coincide con la regla fiscal
 *   española para valores homogéneos, pero esto NO es asesoramiento fiscal.
 * - Aritmética exacta con BigInt: cantidad, precio y cambio a 8 decimales; el resultado se
 *   redondea una sola vez a céntimos de EUR (mitad alejándose de cero).
 * - Las comisiones de compra se suman al coste del lote; las de venta restan del importe cobrado.
 */
import type { Cents } from '@/lib/money'

export interface TradeInput {
  id: string
  side: 'buy' | 'sell'
  quantity: number | string
  unitPrice: number | string
  fee: number | string
  fxToEur: number | string
  tradedOn: string // YYYY-MM-DD
  createdAt?: string
}

export interface Position {
  /** Unidades en cartera (decimal exacto como texto, p. ej. "0.5"). */
  quantity: string
  quantityScaled: bigint
  /** Coste de las unidades que siguen en cartera (EUR, céntimos, con comisiones de compra). */
  costBasisCents: Cents
  /** Precio medio de compra por unidad, en EUR (null si no hay unidades). */
  avgPriceEur: number | null
  /** Ganancia/pérdida realizada acumulada (EUR, céntimos, neta de comisiones). */
  realizedCents: Cents
  /** Total de comisiones pagadas (EUR, céntimos). */
  feesCents: Cents
  /** Total comprado y vendido (EUR, céntimos, sin comisiones). */
  boughtCents: Cents
  soldCents: Cents
}

const Q = 100_000_000n // 1e8
const EUR_SCALE = Q * Q * Q // cantidad × precio × cambio → 1e24
const CENT_DIV = EUR_SCALE / 100n // 1e22 → céntimos

/** Decimal (número o texto) → entero escalado ×1e8. Redondea a 8 decimales. */
export function toScaled(v: number | string): bigint {
  const s = typeof v === 'number' ? (Number.isFinite(v) ? v.toFixed(8) : '') : v.trim()
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(s)
  if (!m) throw new Error(`Número inválido: ${String(v)}`)
  const frac = (m[3] ?? '').padEnd(9, '0')
  let n = BigInt(m[2]!) * Q + BigInt(frac.slice(0, 8))
  if (Number(frac[8]) >= 5) n += 1n
  return m[1] ? -n : n
}

function roundDiv(n: bigint, d: bigint): bigint {
  const neg = n < 0n
  const a = neg ? -n : n
  const r = (a * 2n + d) / (2n * d)
  return neg ? -r : r
}

/** EUR escalado ×1e24 → céntimos. */
export function scaledEurToCents(n: bigint): Cents {
  return Number(roundDiv(n, CENT_DIV))
}

function scaledToString(n: bigint): string {
  const neg = n < 0n
  const a = neg ? -n : n
  const int = a / Q
  const frac = (a % Q).toString().padStart(8, '0').replace(/0+$/, '')
  return `${neg ? '-' : ''}${int}${frac ? '.' + frac : ''}`
}

function sortTrades(trades: TradeInput[]): TradeInput[] {
  return [...trades].sort((a, b) => {
    if (a.tradedOn !== b.tradedOn) return a.tradedOn < b.tradedOn ? -1 : 1
    if (a.side !== b.side) return a.side === 'buy' ? -1 : 1 // misma fecha: compra primero (igual que la BD)
    const ca = a.createdAt ?? ''
    const cb = b.createdAt ?? ''
    if (ca !== cb) return ca < cb ? -1 : 1
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
}

interface Lot {
  qty: bigint // ×1e8
  cost: bigint // EUR ×1e24 (total del lote)
}

/** Calcula la posición a partir de las operaciones (hasta `upTo`, inclusive, si se indica). */
export function computePosition(trades: TradeInput[], upTo?: string): Position {
  const lots: Lot[] = []
  let realized = 0n
  let fees = 0n
  let bought = 0n
  let sold = 0n

  for (const t of sortTrades(trades)) {
    if (upTo && t.tradedOn > upTo) continue
    const qty = toScaled(t.quantity)
    const price = toScaled(t.unitPrice)
    const fx = toScaled(t.fxToEur)
    const fee = toScaled(t.fee) * fx * Q // EUR ×1e24
    const gross = qty * price * fx // EUR ×1e24
    fees += fee
    if (t.side === 'buy') {
      bought += gross
      lots.push({ qty, cost: gross + fee })
    } else {
      sold += gross
      let remaining = qty
      let costOut = 0n
      while (remaining > 0n) {
        const lot = lots[0]
        if (!lot) throw new Error('Venta superior a las unidades en cartera')
        if (lot.qty <= remaining) {
          costOut += lot.cost
          remaining -= lot.qty
          lots.shift()
        } else {
          const part = (lot.cost * remaining) / lot.qty
          costOut += part
          lot.cost -= part
          lot.qty -= remaining
          remaining = 0n
        }
      }
      realized += gross - fee - costOut
    }
  }

  const qty = lots.reduce((s, l) => s + l.qty, 0n)
  const cost = lots.reduce((s, l) => s + l.cost, 0n)
  const costCents = scaledEurToCents(cost)
  return {
    quantity: scaledToString(qty),
    quantityScaled: qty,
    costBasisCents: costCents,
    avgPriceEur: qty > 0n ? Number(roundDiv(cost * Q, qty)) / 1e24 * 1 : null,
    realizedCents: scaledEurToCents(realized),
    feesCents: scaledEurToCents(fees),
    boughtCents: scaledEurToCents(bought),
    soldCents: scaledEurToCents(sold),
  }
}

/** Valor de mercado en EUR (céntimos) = cantidad × precio × cambio. */
export function marketValueCents(p: Pick<Position, 'quantityScaled'>, price: number | string, fxToEur: number | string): Cents {
  return scaledEurToCents(p.quantityScaled * toScaled(price) * toScaled(fxToEur))
}

export interface PositionMetrics {
  valueCents: Cents | null
  unrealizedCents: Cents | null
  unrealizedPct: number | null
  totalReturnCents: Cents | null // realizada + latente
  totalReturnPct: number | null // sobre lo comprado en total (coste histórico)
}

/** Rentabilidad. Si no hay precio, valor y latente son null (nunca se inventan). */
export function positionMetrics(p: Position, price: number | string | null, fxToEur: number | string | null): PositionMetrics {
  if (price == null || fxToEur == null) {
    return { valueCents: null, unrealizedCents: null, unrealizedPct: null, totalReturnCents: null, totalReturnPct: null }
  }
  const value = marketValueCents(p, price, fxToEur)
  const unrealized = value - p.costBasisCents
  const unrealizedPct = p.costBasisCents > 0 ? (unrealized / p.costBasisCents) * 100 : null
  const total = unrealized + p.realizedCents
  const totalPct = p.boughtCents > 0 ? (total / p.boughtCents) * 100 : null
  return { valueCents: value, unrealizedCents: unrealized, unrealizedPct, totalReturnCents: total, totalReturnPct: totalPct }
}

/** Suma de métricas de varias posiciones (las que no tienen precio no aportan valor y se cuentan aparte). */
export function sumPositions(items: { position: Position; metrics: PositionMetrics }[]) {
  let value = 0
  let cost = 0
  let realized = 0
  let unrealized = 0
  let unpriced = 0
  for (const { position, metrics } of items) {
    realized += position.realizedCents
    if (position.quantityScaled <= 0n) continue
    if (metrics.valueCents == null) {
      unpriced++
      continue
    }
    value += metrics.valueCents
    cost += position.costBasisCents
    unrealized += metrics.unrealizedCents ?? 0
  }
  return {
    valueCents: value,
    investedCents: cost,
    realizedCents: realized,
    unrealizedCents: unrealized,
    unrealizedPct: cost > 0 ? (unrealized / cost) * 100 : null,
    unpriced,
  }
}
