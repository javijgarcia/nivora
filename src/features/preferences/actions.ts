'use server'

import { revalidatePath } from 'next/cache'
import { createSupabaseServerClient, getCurrentUser } from '@/lib/supabase/server'
import { preferencesSchema, profileSchema } from '@/schemas/auth'

export type ActionResult = { ok: true } | { ok: false; error: string }

export async function updatePreferencesAction(input: unknown): Promise<ActionResult> {
  const parsed = preferencesSchema.safeParse(input)
  if (!parsed.success || Object.keys(parsed.data).length === 0) return { ok: false, error: 'Datos no válidos' }

  const user = await getCurrentUser()
  if (!user) return { ok: false, error: 'Sesión caducada' }

  const supabase = await createSupabaseServerClient()
  // RLS garantiza que solo se puede tocar la fila propia; el filtro es defensa adicional
  const { error } = await supabase.from('user_preferences').update(parsed.data).eq('user_id', user.id)
  if (error) return { ok: false, error: 'No se pudo guardar' }
  return { ok: true }
}

export type ProfileFormState = { error?: string; message?: string; fieldErrors?: Record<string, string> } | null

export async function updateProfileAction(_prev: ProfileFormState, formData: FormData): Promise<ProfileFormState> {
  const raw = formData.get('displayName')
  const parsed = profileSchema.safeParse({ displayName: typeof raw === 'string' ? raw : '' })
  if (!parsed.success) return { fieldErrors: { displayName: parsed.error.issues[0]?.message ?? 'No válido' } }

  const user = await getCurrentUser()
  if (!user) return { error: 'Sesión caducada' }

  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.from('profiles').update({ display_name: parsed.data.displayName }).eq('id', user.id)
  if (error) return { error: 'No se pudo guardar' }
  revalidatePath('/', 'layout')
  return { message: 'Guardado' }
}
