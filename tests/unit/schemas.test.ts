import { describe, expect, it } from 'vitest'
import { quickTransactionSchema, transferSchema, updateTransactionSchema } from '@/schemas/transaction'
import { createCategorySchema } from '@/schemas/category'
import { CATEGORY_ICON_NAMES } from '@/components/icons'

const A = '3f2b8c1e-9a4d-4c7e-8b1a-2d5e6f708192'
const B = '4a1c9d2f-8b3e-4d6f-9c2b-3e6f70819203'
const ID = '5b2d0e3a-9c4f-4e70-8d3c-4f7081920314'

describe('transferSchema', () => {
  const ok = { id: ID, fromAccountId: A, toAccountId: B, amountCents: 5000, occurredOn: '2026-12-20', description: '', notes: null }
  it('acepta un traspaso válido', () => expect(transferSchema.safeParse(ok).success).toBe(true))
  it('rechaza misma cuenta, importe 0 y fecha inválida', () => {
    expect(transferSchema.safeParse({ ...ok, toAccountId: A }).success).toBe(false)
    expect(transferSchema.safeParse({ ...ok, amountCents: 0 }).success).toBe(false)
    expect(transferSchema.safeParse({ ...ok, occurredOn: '2026-13-01' }).success).toBe(false)
  })
})

describe('quickTransactionSchema con etiquetas', () => {
  const base = { id: ID, type: 'expense', amountCents: 100, accountId: A, categoryId: null, description: '', notes: null, occurredOn: '2026-12-20' }
  it('las etiquetas son opcionales (elementos antiguos del outbox) y por defecto vacías', () => {
    const r = quickTransactionSchema.parse(base)
    expect(r.tags).toEqual([])
  })
  it('rechaza más de 10 etiquetas o etiquetas de más de 30 caracteres', () => {
    expect(quickTransactionSchema.safeParse({ ...base, tags: Array(11).fill('a') }).success).toBe(false)
    expect(quickTransactionSchema.safeParse({ ...base, tags: ['x'.repeat(31)] }).success).toBe(false)
    expect(quickTransactionSchema.safeParse({ ...base, tags: ['ok'] }).success).toBe(true)
  })
})

describe('updateTransactionSchema', () => {
  it('no admite el tipo transfer (los traspasos tienen su propio formulario)', () => {
    const r = updateTransactionSchema.safeParse({ id: ID, type: 'transfer', status: 'posted', amountCents: 1, accountId: A, categoryId: null, description: '', notes: null, occurredOn: '2026-12-20', tags: [] })
    expect(r.success).toBe(false)
  })
})

describe('createCategorySchema', () => {
  const ok = { name: ' Gimnasio ', kind: 'expense', parentId: null, icon: 'dumbbell', color: '#238B70' }
  it('recorta el nombre y acepta iconos del registro', () => {
    const r = createCategorySchema.parse(ok)
    expect(r.name).toBe('Gimnasio')
  })
  it('rechaza icono fuera del registro, color mal formado, nombre vacío y tipo transfer', () => {
    expect(createCategorySchema.safeParse({ ...ok, icon: '<script>' }).success).toBe(false)
    expect(createCategorySchema.safeParse({ ...ok, color: 'red' }).success).toBe(false)
    expect(createCategorySchema.safeParse({ ...ok, name: '   ' }).success).toBe(false)
    expect(createCategorySchema.safeParse({ ...ok, kind: 'transfer' }).success).toBe(false)
  })
  it('todos los iconos por defecto de la Fase 1 siguen en el registro', () => {
    for (const n of ['shopping-basket', 'car', 'home', 'utensils', 'ticket', 'heart-pulse', 'dumbbell', 'shopping-bag', 'repeat', 'graduation-cap', 'plane', 'tag', 'briefcase', 'percent', 'laptop', 'trending-up', 'piggy-bank']) {
      expect(CATEGORY_ICON_NAMES).toContain(n)
    }
  })
})
