import { z } from 'zod'
import { CATEGORY_ICON_NAMES } from '@/components/icons'
import { isValidISODate } from '@/lib/dates'
import { MAX_CENTS, parseAmountToCents } from '@/lib/money'

const isoDate = z.string().refine(isValidISODate, 'Fecha no válida')
const optionalDate = z
  .string()
  .transform((s) => (s.trim() === '' ? null : s.trim()))
  .pipe(isoDate.nullable())
const optionalUuid = z
  .string()
  .transform((s) => (s.trim() === '' ? null : s.trim()))
  .pipe(z.uuid().nullable())

/** Importe escrito por una persona ("1.234,56") → céntimos positivos. */
const money = (what = 'El importe') =>
  z
    .string()
    .transform((s, ctx) => {
      const c = parseAmountToCents(s)
      if (c === null) {
        ctx.addIssue({ code: 'custom', message: `${what} no es válido (máx. 2 decimales)` })
        return z.NEVER
      }
      return c
    })
    .refine((c) => c > 0, `${what} debe ser mayor que 0`)
    .refine((c) => c <= MAX_CENTS, `${what} es demasiado grande`)

const text = (max: number) => z.string().trim().max(max, `Máximo ${max} caracteres`)
const optionalText = (max: number) => text(max).transform((s) => (s === '' ? null : s))

const scheduleFields = {
  type: z.enum(['income', 'expense', 'transfer']),
  amount: money(),
  description: text(200),
  accountId: z.uuid('Elige una cuenta'),
  toAccountId: optionalUuid,
  categoryId: optionalUuid,
  notes: optionalText(1000),
}

type ScheduleShape = { type: 'income' | 'expense' | 'transfer'; accountId: string; toAccountId: string | null; categoryId: string | null }
function checkSchedule(v: ScheduleShape, ctx: z.RefinementCtx) {
  if (v.type === 'transfer') {
    if (!v.toAccountId) ctx.addIssue({ code: 'custom', path: ['toAccountId'], message: 'Elige la cuenta de destino' })
    else if (v.toAccountId === v.accountId) ctx.addIssue({ code: 'custom', path: ['toAccountId'], message: 'El destino debe ser otra cuenta' })
  }
}

export const eventSchema = z
  .object({ ...scheduleFields, scheduledOn: isoDate })
  .superRefine(checkSchedule)
  .transform((v) => ({
    ...v,
    toAccountId: v.type === 'transfer' ? v.toAccountId : null,
    categoryId: v.type === 'transfer' ? null : v.categoryId,
  }))

export const FREQUENCY_VALUES = ['weekly', 'biweekly', 'monthly', 'bimonthly', 'quarterly', 'semiannual', 'yearly', 'custom'] as const

export const ruleSchema = z
  .object({
    ...scheduleFields,
    id: z.uuid(),
    frequency: z.enum(FREQUENCY_VALUES),
    customDays: z
      .string()
      .transform((s) => (s.trim() === '' ? null : Number(s)))
      .pipe(z.number().int('Indica un número entero de días').min(1, 'Mínimo 1 día').max(3660, 'Máximo 3660 días').nullable()),
    startDate: isoDate,
    endDate: optionalDate,
    isActive: z.boolean(),
  })
  .superRefine((v, ctx) => {
    checkSchedule(v, ctx)
    if (v.frequency === 'custom' && v.customDays === null) ctx.addIssue({ code: 'custom', path: ['customDays'], message: 'Indica cada cuántos días se repite' })
    if (v.endDate && v.endDate < v.startDate) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'La fecha final no puede ser anterior al inicio' })
  })
  .transform((v) => ({
    ...v,
    customDays: v.frequency === 'custom' ? v.customDays : null,
    toAccountId: v.type === 'transfer' ? v.toAccountId : null,
    categoryId: v.type === 'transfer' ? null : v.categoryId,
  }))

/** "50, 80 100" → [50, 80, 100] */
export function parseThresholds(s: string): number[] | null {
  const parts = s.split(/[\s,;]+/).filter(Boolean)
  const nums = parts.map(Number)
  if (nums.length < 1 || nums.length > 5 || nums.some((n) => !Number.isInteger(n) || n < 1 || n > 500)) return null
  return [...new Set(nums)].sort((a, b) => a - b)
}

export const budgetSchema = z.object({
  categoryId: z.uuid('Elige una categoría'),
  amount: money('El presupuesto'),
  thresholds: z
    .string()
    .transform((s, ctx) => {
      const t = parseThresholds(s)
      if (!t) {
        ctx.addIssue({ code: 'custom', message: 'Indica de 1 a 5 porcentajes entre 1 y 500, separados por comas (ej. 50, 80, 100)' })
        return z.NEVER
      }
      return t
    }),
})

const GOAL_COLORS = ['#238B70', '#2F6F8F', '#3A68A8', '#6A5BA8', '#B04A78', '#A65B17', '#C98A12', '#6B8E23'] as const
export { GOAL_COLORS }

export const goalSchema = z.object({
  name: z.string().trim().min(1, 'Ponle un nombre').max(60, 'Máximo 60 caracteres'),
  target: money('El objetivo'),
  deadline: optionalDate,
  accountId: optionalUuid,
  icon: z.string().refine((v) => CATEGORY_ICON_NAMES.includes(v), 'Icono no válido'),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Color no válido'),
})

export const contributionSchema = z.object({
  goalId: z.uuid(),
  amount: z
    .string()
    .transform((s, ctx) => {
      const c = parseAmountToCents(s)
      if (c === null || c === 0 || Math.abs(c) > MAX_CENTS) {
        ctx.addIssue({ code: 'custom', message: 'Indica un importe válido distinto de 0 (negativo para retirar)' })
        return z.NEVER
      }
      return c
    }),
  occurredOn: isoDate,
  note: optionalText(200),
})
