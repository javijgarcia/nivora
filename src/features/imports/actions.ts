'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createSupabaseServerClient } from '@/lib/supabase/server'

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Deshace una importación completa: borra sus movimientos y conserva el historial (estado «revertida»). */
export async function revertImportAction(formData: FormData): Promise<void> {
  const raw = formData.get('id')
  const id = typeof raw === 'string' ? raw : ''
  if (!uuidRe.test(id)) redirect('/imports')
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.rpc('revert_import', { p_batch_id: id })
  if (error) redirect(`/imports/${id}?error=revert`)
  revalidatePath('/', 'layout')
  redirect(`/imports/${id}?reverted=1`)
}
