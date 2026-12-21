import { getBrowserSupabase } from '@/lib/supabase/client'
import { decimalToCents } from '@/lib/money'
import type { ExistingTx, HistoryTx } from '@/lib/import/plan'

const PAGE = 1000
const MAX_EXISTING = 20_000
const MAX_HISTORY = 3_000

type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>

async function fetchAll<T>(build: (from: number, to: number) => Page<T>, max: number): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = []
  for (let from = 0; from < max; from += PAGE) {
    const { data, error } = await build(from, Math.min(from + PAGE, max) - 1)
    if (error) throw new Error('No se pudieron cargar los movimientos existentes')
    rows.push(...(data ?? []))
    if ((data?.length ?? 0) < PAGE) return { rows, truncated: false }
  }
  return { rows, truncated: true }
}

interface TxRow {
  occurred_on: string
  type: 'income' | 'expense' | 'transfer'
  amount: number | string
  transfer_direction: 'in' | 'out' | null
  description: string
  import_fingerprint: string | null
}

/**
 * Datos de la cuenta necesarios para marcar duplicados y sugerir categorías.
 * Se leen desde el navegador con la sesión de la persona (RLS): nada se envía a terceros.
 */
export async function loadImportContext(accountId: string, from: string, to: string) {
  const supabase = getBrowserSupabase()

  const existing = await fetchAll<TxRow>(
    (a, b) =>
      supabase
        .from('transactions')
        .select('occurred_on,type,amount,transfer_direction,description,import_fingerprint')
        .eq('account_id', accountId)
        .gte('occurred_on', from)
        .lte('occurred_on', to)
        .order('occurred_on')
        .order('id')
        .range(a, b) as unknown as Page<TxRow>,
    MAX_EXISTING,
  )
  const history = await fetchAll<{ description: string; type: 'income' | 'expense'; category_id: string }>(
    (a, b) =>
      supabase
        .from('transactions')
        .select('description,type,category_id')
        .not('category_id', 'is', null)
        .order('occurred_on', { ascending: false })
        .order('id')
        .range(a, b) as unknown as Page<{ description: string; type: 'income' | 'expense'; category_id: string }>,
    MAX_HISTORY,
  )

  const existingTx: ExistingTx[] = existing.rows.map((r) => {
    const cents = decimalToCents(r.amount)
    const negative = r.type === 'expense' || (r.type === 'transfer' && r.transfer_direction === 'out')
    return { occurredOn: r.occurred_on, cents: negative ? -cents : cents, description: r.description ?? '', importFingerprint: r.import_fingerprint }
  })
  const historyTx: HistoryTx[] = history.rows.map((h) => ({ description: h.description, type: h.type, categoryId: h.category_id }))
  return { existing: existingTx, history: historyTx, existingTruncated: existing.truncated }
}
