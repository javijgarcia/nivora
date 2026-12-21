import 'server-only'
import { cache } from 'react'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import type { ImportBatchRow, ImportRowRow } from '@/types/db'

export const IMPORT_HISTORY_LIMIT = 100
export const IMPORT_ROWS_LIMIT = 1000

export const loadImportBatches = cache(async (): Promise<ImportBatchRow[]> => {
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase
    .from('import_batches')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(IMPORT_HISTORY_LIMIT)
  if (error) throw new Error('No se pudo cargar el historial de importaciones')
  return (data ?? []) as ImportBatchRow[]
})

export async function loadImportBatch(
  id: string,
): Promise<{ batch: ImportBatchRow; rows: ImportRowRow[]; truncated: boolean } | null> {
  const supabase = await createSupabaseServerClient()
  const { data: batch, error } = await supabase.from('import_batches').select('*').eq('id', id).maybeSingle()
  if (error) throw new Error('No se pudo cargar la importación')
  if (!batch) return null
  const { data: rows, error: rowsError } = await supabase
    .from('import_rows')
    .select('*')
    .eq('batch_id', id)
    .order('row_number')
    .limit(IMPORT_ROWS_LIMIT + 1)
  if (rowsError) throw new Error('No se pudo cargar el detalle de la importación')
  const list = (rows ?? []) as ImportRowRow[]
  return { batch: batch as ImportBatchRow, rows: list.slice(0, IMPORT_ROWS_LIMIT), truncated: list.length > IMPORT_ROWS_LIMIT }
}
