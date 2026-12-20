import { z } from 'zod'
import { MAX_CENTS } from '@/lib/money'
import { isValidISODate } from '@/lib/dates'
import { MAX_TAG_LENGTH, MAX_TAGS } from '@/lib/tags'

export const isoDate = z.string().refine(isValidISODate, 'Fecha no válida')

const amountCents = z
  .number()
  .int('El importe no es válido')
  .positive('El importe debe ser mayor que 0')
  .max(MAX_CENTS, 'El importe es demasiado grande')

const tags = z
  .array(z.string().trim().min(1).max(MAX_TAG_LENGTH, `Cada etiqueta admite como máximo ${MAX_TAG_LENGTH} caracteres`))
  .max(MAX_TAGS, `Máximo ${MAX_TAGS} etiquetas`)

/** Movimiento de registro rápido (ingreso o gasto). El id lo genera el cliente → sincronización idempotente. */
export const quickTransactionSchema = z.object({
  id: z.uuid(),
  type: z.enum(['income', 'expense']),
  amountCents,
  accountId: z.uuid('Elige una cuenta'),
  categoryId: z.uuid().nullable(),
  description: z.string().trim().max(200, 'Máximo 200 caracteres'),
  notes: z.string().trim().max(1000, 'Máximo 1000 caracteres').nullable(),
  occurredOn: isoDate,
  // Los elementos guardados antes de la Fase 2 no traen etiquetas
  tags: tags.default([]),
})

export type QuickTransactionInput = z.input<typeof quickTransactionSchema>
export type QuickTransaction = z.output<typeof quickTransactionSchema>

/** Traspaso entre dos cuentas propias. También con id de cliente (idempotente y válido sin conexión). */
export const transferSchema = z
  .object({
    id: z.uuid(),
    fromAccountId: z.uuid('Elige la cuenta de origen'),
    toAccountId: z.uuid('Elige la cuenta de destino'),
    amountCents,
    occurredOn: isoDate,
    description: z.string().trim().max(200, 'Máximo 200 caracteres'),
    notes: z.string().trim().max(500, 'Máximo 500 caracteres').nullable(),
  })
  .refine((v) => v.fromAccountId !== v.toAccountId, {
    path: ['toAccountId'],
    message: 'El origen y el destino deben ser cuentas distintas',
  })

export type TransferInput = z.input<typeof transferSchema>
export type Transfer = z.output<typeof transferSchema>

/** Edición de un movimiento existente (ingreso o gasto). */
export const updateTransactionSchema = z.object({
  id: z.uuid(),
  type: z.enum(['income', 'expense']),
  status: z.enum(['posted', 'pending']),
  amountCents,
  accountId: z.uuid('Elige una cuenta'),
  categoryId: z.uuid().nullable(),
  description: z.string().trim().max(200, 'Máximo 200 caracteres'),
  notes: z.string().trim().max(1000, 'Máximo 1000 caracteres').nullable(),
  occurredOn: isoDate,
  tags,
})
export type UpdateTransactionInput = z.infer<typeof updateTransactionSchema>

/** Edición de un traspaso existente. */
export const updateTransferSchema = z
  .object({
    id: z.uuid(), // id del traspaso (no de una pata)
    fromAccountId: z.uuid('Elige la cuenta de origen'),
    toAccountId: z.uuid('Elige la cuenta de destino'),
    amountCents,
    occurredOn: isoDate,
    description: z.string().trim().max(200, 'Máximo 200 caracteres'),
    notes: z.string().trim().max(500, 'Máximo 500 caracteres').nullable(),
  })
  .refine((v) => v.fromAccountId !== v.toAccountId, {
    path: ['toAccountId'],
    message: 'El origen y el destino deben ser cuentas distintas',
  })
export type UpdateTransferInput = z.infer<typeof updateTransferSchema>
