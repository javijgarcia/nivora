'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { createSupabaseServerClient, getCurrentUser } from '@/lib/supabase/server'
import { DASHBOARD_MODULES, DEFAULT_LAYOUT } from '@/lib/dashboard-layout'

export type LayoutFormState = { error?: string } | null

const moduleIds = DASHBOARD_MODULES.map((m) => m.id) as [string, ...string[]]
const layoutSchema = z
  .array(z.object({ id: z.enum(moduleIds), visible: z.boolean() }))
  .length(DASHBOARD_MODULES.length)
  .refine((l) => new Set(l.map((x) => x.id)).size === l.length, 'Módulos repetidos')

export async function saveDashboardLayoutAction(_prev: LayoutFormState, formData: FormData): Promise<LayoutFormState> {
  let raw: unknown
  try {
    raw = JSON.parse(typeof formData.get('layout') === 'string' ? (formData.get('layout') as string) : '')
  } catch {
    return { error: 'No se pudo leer la configuración.' }
  }
  const parsed = layoutSchema.safeParse(raw)
  if (!parsed.success) return { error: 'La configuración no es válida.' }
  const user = await getCurrentUser()
  if (!user) return { error: 'Sesión caducada. Vuelve a iniciar sesión.' }

  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.from('dashboard_preferences').update({ layout: parsed.data }).eq('user_id', user.id)
  if (error) return { error: 'No se pudo guardar. Inténtalo de nuevo.' }
  revalidatePath('/', 'layout')
  redirect('/')
}

export async function resetDashboardLayoutAction(): Promise<void> {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  const supabase = await createSupabaseServerClient()
  await supabase.from('dashboard_preferences').update({ layout: DEFAULT_LAYOUT }).eq('user_id', user.id)
  revalidatePath('/', 'layout')
  redirect('/')
}
