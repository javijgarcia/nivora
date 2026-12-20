'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createSupabaseServerClient, getCurrentUser } from '@/lib/supabase/server'
import { createCategorySchema, updateCategorySchema } from '@/schemas/category'

export type CategoryFormState = {
  error?: string
  fieldErrors?: Record<string, string>
} | null

const str = (v: FormDataEntryValue | null) => (typeof v === 'string' ? v : '')
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function dbMessage(error: { code?: string; message?: string }): string {
  if (error.code === '23505') return 'Ya existe una categoría con ese nombre en este grupo.'
  if (error.code === '23514') {
    const m = error.message ?? ''
    if (m.includes('subcategories')) return 'Esta categoría tiene subcategorías, así que no puede ser subcategoría de otra.'
    if (m.includes('one level')) return 'Solo se permite un nivel de subcategorías.'
    if (m.includes('must match')) return 'La subcategoría debe ser del mismo tipo (gasto o ingreso) que su categoría principal.'
    return 'Los datos no son válidos.'
  }
  if (error.code === '23503') return 'La categoría principal elegida ya no existe.'
  return 'No se pudo guardar la categoría. Inténtalo de nuevo.'
}

function collect(issues: Array<{ path: PropertyKey[]; message: string }>) {
  const fe: Record<string, string> = {}
  for (const i of issues) {
    const k = String(i.path[0] ?? '')
    if (k && !fe[k]) fe[k] = i.message
  }
  return fe
}

export async function createCategoryAction(_prev: CategoryFormState, formData: FormData): Promise<CategoryFormState> {
  const parentRaw = str(formData.get('parentId'))
  const parsed = createCategorySchema.safeParse({
    name: str(formData.get('name')),
    kind: str(formData.get('kind')),
    parentId: parentRaw === '' ? null : parentRaw,
    icon: str(formData.get('icon')),
    color: str(formData.get('color')),
  })
  if (!parsed.success) return { fieldErrors: collect(parsed.error.issues) }
  if (!(await getCurrentUser())) return { error: 'Sesión caducada. Vuelve a iniciar sesión.' }

  const d = parsed.data
  const supabase = await createSupabaseServerClient()
  // Va al final de su grupo
  let q = supabase.from('categories').select('sort_order').eq('kind', d.kind).order('sort_order', { ascending: false }).limit(1)
  q = d.parentId ? q.eq('parent_id', d.parentId) : q.is('parent_id', null)
  const { data: last } = await q
  const sortOrder = ((last?.[0]?.sort_order as number | undefined) ?? -1) + 1

  const { error } = await supabase.from('categories').insert({
    name: d.name,
    kind: d.kind,
    parent_id: d.parentId,
    icon: d.icon,
    color: d.color,
    sort_order: sortOrder,
  })
  if (error) return { error: dbMessage(error) }

  revalidatePath('/', 'layout')
  redirect(`/categories?kind=${d.kind}`)
}

export async function updateCategoryAction(_prev: CategoryFormState, formData: FormData): Promise<CategoryFormState> {
  const parentRaw = str(formData.get('parentId'))
  const parsed = updateCategorySchema.safeParse({
    id: str(formData.get('id')),
    name: str(formData.get('name')),
    parentId: parentRaw === '' ? null : parentRaw,
    icon: str(formData.get('icon')),
    color: str(formData.get('color')),
  })
  if (!parsed.success) return { fieldErrors: collect(parsed.error.issues) }
  if (!(await getCurrentUser())) return { error: 'Sesión caducada. Vuelve a iniciar sesión.' }

  const d = parsed.data
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase
    .from('categories')
    .update({ name: d.name, parent_id: d.parentId, icon: d.icon, color: d.color })
    .eq('id', d.id)
    .select('id, kind')
  if (error) return { error: dbMessage(error) }
  if (!data || data.length === 0) return { error: 'Esa categoría ya no existe.' }

  revalidatePath('/', 'layout')
  redirect(`/categories?kind=${data[0]!.kind as string}`)
}

export async function setCategoryArchivedAction(formData: FormData): Promise<void> {
  const id = str(formData.get('id'))
  const archived = str(formData.get('archived')) === 'true'
  if (!uuidRe.test(id)) redirect('/categories')
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.from('categories').update({ is_archived: archived }).eq('id', id).select('kind')
  if (error || !data?.length) redirect(`/categories/${id}?error=archive`)
  revalidatePath('/', 'layout')
  redirect(`/categories?kind=${data[0]!.kind as string}`)
}

/** Borra la categoría. Sus movimientos NO se borran: quedan «sin categoría». Sus subcategorías sí se borran. */
export async function deleteCategoryAction(formData: FormData): Promise<void> {
  const id = str(formData.get('id'))
  if (!uuidRe.test(id)) redirect('/categories')
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.from('categories').delete().eq('id', id).select('kind')
  if (error || !data?.length) redirect(`/categories/${id}?error=delete`)
  revalidatePath('/', 'layout')
  redirect(`/categories?kind=${data[0]!.kind as string}`)
}

/**
 * Sube o baja una categoría dentro de su grupo (mismo tipo y mismo padre).
 * Se renumera el grupo entero (0..n-1) para que el orden sea siempre estricto, aunque
 * varias categorías compartieran el mismo valor.
 */
export async function moveCategoryAction(formData: FormData): Promise<void> {
  const id = str(formData.get('id'))
  const dir = str(formData.get('direction'))
  if (!uuidRe.test(id) || (dir !== 'up' && dir !== 'down')) redirect('/categories')
  const supabase = await createSupabaseServerClient()
  const { data: me } = await supabase.from('categories').select('id, kind, parent_id').eq('id', id).maybeSingle()
  if (!me) redirect('/categories')

  let q = supabase
    .from('categories')
    .select('id, sort_order')
    .eq('kind', me.kind as string)
    .eq('is_archived', false)
    .order('sort_order')
    .order('created_at')
  q = me.parent_id ? q.eq('parent_id', me.parent_id as string) : q.is('parent_id', null)
  const { data: siblings } = await q
  const list = (siblings ?? []) as Array<{ id: string; sort_order: number }>
  const i = list.findIndex((s) => s.id === id)
  const j = dir === 'up' ? i - 1 : i + 1
  if (i >= 0 && j >= 0 && j < list.length) {
    ;[list[i], list[j]] = [list[j]!, list[i]!]
    await Promise.all(
      list.map((s, idx) => (s.sort_order === idx ? null : supabase.from('categories').update({ sort_order: idx }).eq('id', s.id))),
    )
  }
  revalidatePath('/', 'layout')
  redirect(`/categories?kind=${me.kind as string}`)
}
