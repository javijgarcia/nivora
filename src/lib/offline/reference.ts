import { getDb, type CachedAccount, type CachedCategory } from './db'
import type { AccountRow, CategoryRow } from '@/types/db'

/**
 * Copia local de cuentas y categorías: es lo que permite abrir el formulario de
 * registro rápido sin conexión. Solo se guardan datos del usuario actual.
 */
export async function saveReferenceData(userId: string, accounts: AccountRow[], categories: CategoryRow[]) {
  const db = getDb()
  const accRows: CachedAccount[] = accounts
    .filter((a) => !a.is_archived)
    .map((a) => ({
      id: a.id,
      user_id: userId,
      name: a.name,
      type: a.type,
      color: a.color,
      currency: a.currency,
      initial_balance_date: a.initial_balance_date,
    }))
  const catRows: CachedCategory[] = categories
    .filter((c) => !c.is_archived)
    .map((c) => ({
      id: c.id,
      user_id: userId,
      name: c.name,
      kind: c.kind,
      icon: c.icon,
      color: c.color,
      sort_order: c.sort_order,
      parent_id: c.parent_id,
    }))

  await db.transaction('rw', db.accounts, db.categories, db.meta, async () => {
    // Quita datos de otros usuarios que pudieran quedar en este dispositivo
    await db.accounts.clear()
    await db.categories.clear()
    await db.accounts.bulkPut(accRows)
    await db.categories.bulkPut(catRows)
    await db.meta.bulkPut([
      { key: 'user_id', value: userId },
      { key: 'cached_at', value: Date.now() },
    ])
  })
}

export async function loadReferenceData(): Promise<{
  userId: string | null
  accounts: CachedAccount[]
  categories: CachedCategory[]
}> {
  const db = getDb()
  const meta = await db.meta.get('user_id')
  const userId = typeof meta?.value === 'string' ? meta.value : null
  if (!userId) return { userId: null, accounts: [], categories: [] }
  const [accounts, categories] = await Promise.all([
    db.accounts.where('user_id').equals(userId).toArray(),
    db.categories.where('user_id').equals(userId).toArray(),
  ])
  return {
    userId,
    accounts: accounts.sort((a, b) => a.name.localeCompare(b.name, 'es')),
    categories: categories.sort((a, b) => a.sort_order - b.sort_order),
  }
}
