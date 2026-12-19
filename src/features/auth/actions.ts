'use server'

import { redirect } from 'next/navigation'
import type { ZodError } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { getSiteUrl } from '@/lib/site-url'
import { safeNextPath } from '@/lib/utils'
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
} from '@/schemas/auth'

export type AuthFormState = {
  error?: string
  message?: string
  fieldErrors?: Record<string, string>
  values?: Record<string, string>
} | null

const str = (v: FormDataEntryValue | null) => (typeof v === 'string' ? v : '')

function fieldErrors(error: ZodError): Record<string, string> {
  const out: Record<string, string> = {}
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? '')
    if (key && !out[key]) out[key] = issue.message
  }
  return out
}

export async function signInAction(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const values = { email: str(formData.get('email')) }
  const parsed = loginSchema.safeParse({ email: values.email, password: str(formData.get('password')) })
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error), values }

  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.auth.signInWithPassword(parsed.data)
  if (error) {
    return {
      error:
        error.code === 'email_not_confirmed'
          ? 'Confirma tu email antes de entrar (revisa tu bandeja de entrada).'
          : 'Email o contraseña incorrectos.',
      values,
    }
  }
  redirect(safeNextPath(str(formData.get('next'))))
}

export async function signUpAction(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const values = { email: str(formData.get('email')), displayName: str(formData.get('displayName')) }
  const parsed = registerSchema.safeParse({ ...values, password: str(formData.get('password')) })
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error), values }

  const supabase = await createSupabaseServerClient()
  const site = await getSiteUrl()
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      emailRedirectTo: `${site}/auth/callback`,
      data: { display_name: parsed.data.displayName },
    },
  })
  if (error) {
    return {
      error:
        error.code === 'weak_password'
          ? 'La contraseña es demasiado débil. Usa al menos 8 caracteres combinando letras y números.'
          : 'No se pudo crear la cuenta. Inténtalo de nuevo.',
      values,
    }
  }
  // Con confirmación de email desactivada Supabase devuelve sesión → entramos directamente
  if (data.session) redirect('/')
  // Mensaje genérico: no revela si el email ya estaba registrado
  return { message: 'Te hemos enviado un email para confirmar tu cuenta. Ábrelo desde este dispositivo.', values }
}

export async function requestPasswordResetAction(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const values = { email: str(formData.get('email')) }
  const parsed = forgotPasswordSchema.safeParse(values)
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error), values }

  const supabase = await createSupabaseServerClient()
  const site = await getSiteUrl()
  await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${site}/auth/callback?next=/reset-password`,
  })
  // Siempre el mismo mensaje exista o no la cuenta
  return { message: 'Si existe una cuenta con ese email, recibirás un enlace para restablecer la contraseña.', values }
}

export async function resetPasswordAction(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const parsed = resetPasswordSchema.safeParse({
    password: str(formData.get('password')),
    confirm: str(formData.get('confirm')),
  })
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) }

  const supabase = await createSupabaseServerClient()
  const { data } = await supabase.auth.getUser()
  if (!data.user) return { error: 'El enlace ha caducado. Solicita uno nuevo.' }

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password })
  if (error) {
    return {
      error:
        error.code === 'same_password'
          ? 'La nueva contraseña debe ser distinta de la actual.'
          : 'No se pudo cambiar la contraseña. Inténtalo de nuevo.',
    }
  }
  redirect('/')
}

export async function signOutAction() {
  const supabase = await createSupabaseServerClient()
  await supabase.auth.signOut()
  redirect('/login')
}
