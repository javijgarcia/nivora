import { z } from 'zod'
import { MAX_CENTS } from '@/lib/money'
import { isValidISODate } from '@/lib/dates'

export const isoDate = z.string().refine(isValidISODate, 'Fecha no válida')

/** Movimiento de registro rápido (ingreso o gasto). El id lo genera el cliente → sincronización idempotente. */
export const quickTransactionSchema = z.object({
  id: z.uuid(),
  type: z.enum(['income', 'expense']),
  amountCents: z
    .number()
    .int('El importe no es válido')
    .positive('El importe debe ser mayor que 0')
    .max(MAX_CENTS, 'El importe es demasiado grande'),
  accountId: z.uuid('Elige una cuenta'),
  categoryId: z.uuid().nullable(),
  description: z.string().trim().max(200, 'Máximo 200 caracteres'),
  notes: z.string().trim().max(1000, 'Máximo 1000 caracteres').nullable(),
  occurredOn: isoDate,
})

export type QuickTransactionInput = z.infer<typeof quickTransactionSchema>
