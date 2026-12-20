import { z } from 'zod'
import { MAX_CENTS, parseAmountToCents } from '@/lib/money'
import { isoDate } from './transaction'

export const ACCOUNT_TYPES = ['checking', 'savings', 'cash', 'card', 'investment', 'other'] as const

// Todos dan ≥ 4.5:1 con texto blanco (WCAG AA); lo comprueba tests/unit/color.test.ts
export const ACCOUNT_COLORS = ['#1B7A60', '#2F6F8F', '#6A5BA8', '#A65B17', '#B04A78', '#102B35'] as const

export const createAccountSchema = z.object({
  name: z.string().trim().min(1, 'Ponle un nombre').max(60, 'Máximo 60 caracteres'),
  type: z.enum(ACCOUNT_TYPES),
  institution: z
    .string()
    .trim()
    .max(60, 'Máximo 60 caracteres')
    .transform((v) => (v === '' ? null : v)),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Color no válido'),
  initialBalance: z.string().transform((v, ctx) => {
    if (v.trim() === '') return 0
    const cents = parseAmountToCents(v)
    if (cents === null || Math.abs(cents) > MAX_CENTS) {
      ctx.addIssue({ code: 'custom', message: 'Importe no válido (máx. 2 decimales)' })
      return z.NEVER
    }
    return cents
  }),
  initialBalanceDate: isoDate,
  includeInNetWorth: z.boolean().default(true),
})

export type CreateAccountInput = z.infer<typeof createAccountSchema>

export const updateAccountSchema = createAccountSchema.extend({ id: z.uuid() })
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>
