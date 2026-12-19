'use client'

import { useActionState, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/card'
import { Field, Input } from '@/components/ui/field'
import {
  requestPasswordResetAction,
  resetPasswordAction,
  signInAction,
  signUpAction,
  type AuthFormState,
} from './actions'

function PasswordInput({
  id,
  name,
  autoComplete,
  placeholder,
}: {
  id: string
  name: string
  autoComplete: 'current-password' | 'new-password'
  placeholder?: string
}) {
  const [visible, setVisible] = useState(false)
  return (
    <div className="relative">
      <Input
        id={id}
        name={name}
        type={visible ? 'text' : 'password'}
        autoComplete={autoComplete}
        placeholder={placeholder}
        className="pr-12"
        required
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
        className="absolute right-1 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-lg text-muted"
      >
        {visible ? <EyeOff className="size-5" aria-hidden="true" /> : <Eye className="size-5" aria-hidden="true" />}
      </button>
    </div>
  )
}

function Feedback({ state }: { state: AuthFormState }) {
  if (state?.error) return <Notice tone="error">{state.error}</Notice>
  if (state?.message) return <Notice tone="success">{state.message}</Notice>
  return null
}

export function LoginForm({ next, notice }: { next?: string; notice?: string }) {
  const [state, action, pending] = useActionState<AuthFormState, FormData>(signInAction, null)
  const fe = state?.fieldErrors ?? {}
  return (
    <form action={action} className="space-y-4" noValidate>
      {notice && !state ? <Notice>{notice}</Notice> : null}
      <input type="hidden" name="next" value={next ?? ''} />
      <Field label="Email" htmlFor="email" error={fe.email}>
        <Input id="email" name="email" type="email" inputMode="email" autoComplete="email" defaultValue={state?.values?.email} required />
      </Field>
      <Field label="Contraseña" htmlFor="password" error={fe.password}>
        <PasswordInput id="password" name="password" autoComplete="current-password" />
      </Field>
      <Feedback state={state} />
      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? 'Entrando…' : 'Entrar'}
      </Button>
    </form>
  )
}

export function RegisterForm() {
  const [state, action, pending] = useActionState<AuthFormState, FormData>(signUpAction, null)
  const fe = state?.fieldErrors ?? {}
  return (
    <form action={action} className="space-y-4" noValidate>
      <Field label="Nombre (opcional)" htmlFor="displayName" error={fe.displayName}>
        <Input id="displayName" name="displayName" autoComplete="given-name" defaultValue={state?.values?.displayName} maxLength={80} />
      </Field>
      <Field label="Email" htmlFor="email" error={fe.email}>
        <Input id="email" name="email" type="email" inputMode="email" autoComplete="email" defaultValue={state?.values?.email} required />
      </Field>
      <Field label="Contraseña" htmlFor="password" error={fe.password} hint="Mínimo 8 caracteres.">
        <PasswordInput id="password" name="password" autoComplete="new-password" />
      </Field>
      <Feedback state={state} />
      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? 'Creando cuenta…' : 'Crear cuenta'}
      </Button>
    </form>
  )
}

export function ForgotPasswordForm() {
  const [state, action, pending] = useActionState<AuthFormState, FormData>(requestPasswordResetAction, null)
  return (
    <form action={action} className="space-y-4" noValidate>
      <Field label="Email" htmlFor="email" error={state?.fieldErrors?.email}>
        <Input id="email" name="email" type="email" inputMode="email" autoComplete="email" defaultValue={state?.values?.email} required />
      </Field>
      <Feedback state={state} />
      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? 'Enviando…' : 'Enviar enlace'}
      </Button>
    </form>
  )
}

export function ResetPasswordForm() {
  const [state, action, pending] = useActionState<AuthFormState, FormData>(resetPasswordAction, null)
  const fe = state?.fieldErrors ?? {}
  return (
    <form action={action} className="space-y-4" noValidate>
      <Field label="Nueva contraseña" htmlFor="password" error={fe.password} hint="Mínimo 8 caracteres.">
        <PasswordInput id="password" name="password" autoComplete="new-password" />
      </Field>
      <Field label="Repite la contraseña" htmlFor="confirm" error={fe.confirm}>
        <PasswordInput id="confirm" name="confirm" autoComplete="new-password" />
      </Field>
      <Feedback state={state} />
      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? 'Guardando…' : 'Cambiar contraseña'}
      </Button>
    </form>
  )
}
