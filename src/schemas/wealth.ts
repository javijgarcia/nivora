import { z } from 'zod'
import { isValidISODate } from '@/lib/dates'
import { MAX_CENTS, parseAmountToCents } from '@/lib/money'

const isoDate = z.string().refine(isValidISODate, 'Fecha no válida')
const optionalDate = z.string().transform((s) => (s.trim() === '' ? null : s.trim())).pipe(isoDate.nullable())
const optionalUuid = z.string().transform((s) => (s.trim() === '' ? null : s.trim())).pipe(z.uuid().nullable())
const text = (max: number) => z.string().trim().max(max, `Máximo ${max} caracteres`)
const optionalText = (max: number) => text(max).transform((s) => (s === '' ? null : s))

/** Importe en euros → céntimos (permite 0 si `allowZero`). */
const money = (what: string, allowZero = false) =>
  z.string().transform((s, ctx) => {
    if (allowZero && s.trim() === '') return 0
    const c = parseAmountToCents(s)
    if (c === null) { ctx.addIssue({ code: 'custom', message: `${what} no es válido (máx. 2 decimales)` }); return z.NEVER }
    if (c < 0 || (!allowZero && c === 0)) { ctx.addIssue({ code: 'custom', message: `${what} debe ser ${allowZero ? 'positivo o 0' : 'mayor que 0'}` }); return z.NEVER }
    if (c > MAX_CENTS) { ctx.addIssue({ code: 'custom', message: `${what} es demasiado grande` }); return z.NEVER }
    return c
  })

/** Decimal escrito por una persona ("1,5" · "0.00012") → texto normalizado "1.5". Hasta `dp` decimales. */
export function normalizeDecimal(input: string, dp: number): string | null {
  let s = input.trim().replace(/\s/g, '')
  if (!s) return null
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')
  else s = s.replace(',', '.')
  if (!new RegExp(`^\\d{1,15}(\\.\\d{1,${dp}})?$`).test(s)) return null
  return s
}

const decimal = (what: string, dp: number, opts: { allowZero?: boolean; empty?: string } = {}) =>
  z.string().transform((raw, ctx) => {
    if (opts.empty !== undefined && raw.trim() === '') return opts.empty
    const n = normalizeDecimal(raw, dp)
    if (n === null) { ctx.addIssue({ code: 'custom', message: `${what} no es válido (máx. ${dp} decimales)` }); return z.NEVER }
    if (!opts.allowZero && Number(n) <= 0) { ctx.addIssue({ code: 'custom', message: `${what} debe ser mayor que 0` }); return z.NEVER }
    return n
  })

export const DEBT_KINDS = ['personal_loan', 'mortgage', 'private', 'financing', 'card', 'other'] as const
export const DEBT_FREQUENCIES = ['weekly', 'biweekly', 'monthly', 'bimonthly', 'quarterly', 'semiannual', 'yearly'] as const

export const debtSchema = z
  .object({
    id: z.uuid(),
    creditor: z.string().trim().min(1, 'Indica el acreedor').max(80, 'Máximo 80 caracteres'),
    kind: z.enum(DEBT_KINDS),
    initialPrincipal: money('El capital inicial'),
    outstanding: z.string(),
    openingDate: isoDate,
    interestRate: z.string().transform((s, ctx) => {
      if (s.trim() === '') return null
      const n = normalizeDecimal(s, 4)
      if (n === null || Number(n) > 100) { ctx.addIssue({ code: 'custom', message: 'El interés debe estar entre 0 y 100 (máx. 4 decimales)' }); return z.NEVER }
      return n
    }),
    paymentAmount: z.string().transform((s, ctx) => {
      if (s.trim() === '') return null
      const c = parseAmountToCents(s)
      if (c === null || c <= 0 || c > MAX_CENTS) { ctx.addIssue({ code: 'custom', message: 'La cuota no es válida' }); return z.NEVER }
      return c
    }),
    frequency: z.enum(DEBT_FREQUENCIES),
    startDate: isoDate,
    dueDate: optionalDate,
    nextDueOn: optionalDate,
    paymentAccountId: optionalUuid,
    notes: optionalText(1000),
    isEdit: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (!v.isEdit) {
      const c = parseAmountToCents(v.outstanding)
      if (c === null || c <= 0) ctx.addIssue({ code: 'custom', path: ['outstanding'], message: 'Indica el capital pendiente (mayor que 0)' })
      else if (c > v.initialPrincipal) ctx.addIssue({ code: 'custom', path: ['outstanding'], message: 'No puede superar el capital inicial' })
    }
    if (v.dueDate && v.dueDate < v.startDate) ctx.addIssue({ code: 'custom', path: ['dueDate'], message: 'El vencimiento no puede ser anterior al inicio' })
  })
  .transform((v) => ({ ...v, outstandingCents: v.isEdit ? v.initialPrincipal : (parseAmountToCents(v.outstanding) ?? 0) }))

export const debtPaymentSchema = z
  .object({
    id: z.uuid(),
    debtId: z.uuid(),
    paidOn: isoDate,
    principal: money('El capital', true),
    interest: money('Los intereses', true),
    kind: z.enum(['regular', 'extra']),
    fromAccountId: z.uuid('Elige la cuenta desde la que pagas'),
    notes: optionalText(200),
  })
  .superRefine((v, ctx) => {
    if (v.principal + v.interest <= 0) ctx.addIssue({ code: 'custom', path: ['principal'], message: 'Indica capital y/o intereses' })
  })

export const INSTRUMENT_KINDS = ['stock', 'crypto', 'fund'] as const
export const QUOTE_PROVIDERS = ['manual', 'twelvedata', 'coingecko'] as const

export const instrumentSchema = z
  .object({
    id: z.string(), // vacío = nuevo
    kind: z.enum(INSTRUMENT_KINDS),
    name: z.string().trim().min(1, 'Indica el nombre').max(80, 'Máximo 80 caracteres'),
    symbol: z.string().trim().toUpperCase().min(1, 'Indica el símbolo o ticker').max(24, 'Máximo 24 caracteres'),
    isin: z.string().trim().toUpperCase().transform((s) => (s === '' ? null : s)).pipe(z.string().regex(/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/, 'ISIN no válido (12 caracteres, p. ej. IE00B4L5Y983)').nullable()),
    currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Divisa de 3 letras (EUR, USD…)'),
    provider: z.enum(QUOTE_PROVIDERS),
    externalId: z.string().trim().max(80),
  })
  .superRefine((v, ctx) => {
    if (v.provider === 'manual' && v.externalId !== '') ctx.addIssue({ code: 'custom', path: ['externalId'], message: 'Con precio manual no hay identificador de proveedor' })
    if (v.provider !== 'manual' && v.externalId === '') ctx.addIssue({ code: 'custom', path: ['externalId'], message: 'Indica el identificador en el proveedor' })
    if (v.provider === 'coingecko' && (v.kind !== 'crypto' || v.currency !== 'EUR')) ctx.addIssue({ code: 'custom', path: ['provider'], message: 'CoinGecko solo sirve criptomonedas valoradas en EUR' })
    if (v.provider === 'twelvedata' && v.kind !== 'stock') ctx.addIssue({ code: 'custom', path: ['provider'], message: 'Twelve Data solo se usa aquí para acciones' })
    if (v.kind === 'crypto' && v.provider === 'twelvedata') ctx.addIssue({ code: 'custom', path: ['provider'], message: 'Para cripto usa CoinGecko o precio manual' })
  })
  .transform((v) => ({ ...v, externalId: v.externalId === '' ? null : v.externalId }))

export const tradeSchema = z.object({
  id: z.uuid(),
  instrumentId: z.uuid(),
  side: z.enum(['buy', 'sell']),
  quantity: decimal('La cantidad', 8),
  unitPrice: decimal('El precio', 8),
  fee: money('La comisión', true),
  fxToEur: decimal('El cambio', 8, { empty: '1' }),
  tradedOn: isoDate,
  accountId: optionalUuid,
  notes: optionalText(200),
})

export const priceSchema = z.object({
  instrumentId: z.uuid(),
  price: decimal('El precio', 8),
  asOf: isoDate,
})
