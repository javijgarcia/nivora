import { z } from 'zod'

const email = z.string().trim().toLowerCase().pipe(z.email('Email no válido'))
const password = z
  .string()
  .min(8, 'Mínimo 8 caracteres')
  .max(128, 'Máximo 128 caracteres')

export const loginSchema = z.object({
  email,
  // en el login no se revelan reglas de contraseña
  password: z.string().min(1, 'Introduce tu contraseña'),
})

export const registerSchema = z.object({
  displayName: z
    .string()
    .trim()
    .max(80, 'Máximo 80 caracteres')
    .transform((v) => (v === '' ? null : v)),
  email,
  password,
})

export const forgotPasswordSchema = z.object({ email })

export const resetPasswordSchema = z
  .object({ password, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'Las contraseñas no coinciden' })

export const profileSchema = z.object({
  displayName: z
    .string()
    .trim()
    .max(80, 'Máximo 80 caracteres')
    .transform((v) => (v === '' ? null : v)),
})

export const preferencesSchema = z
  .object({
    theme: z.enum(['system', 'light', 'dark']),
    hide_balances: z.boolean(),
    auto_hide_on_open: z.boolean(),
  })
  .partial()
