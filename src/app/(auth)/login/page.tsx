import type { Metadata } from 'next'
import Link from 'next/link'
import { AuthShell } from '@/features/auth/auth-shell'
import { LoginForm } from '@/features/auth/auth-forms'
import { safeNextPath } from '@/lib/utils'

export const metadata: Metadata = { title: 'Iniciar sesión' }

const NOTICES: Record<string, string> = {
  callback: 'El enlace no es válido o ha caducado. Inténtalo de nuevo.',
  confirmed: 'Email confirmado. Ya puedes iniciar sesión.',
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; notice?: string; error?: string }> }) {
  const { next, notice, error } = await searchParams
  return (
    <AuthShell
      title="Iniciar sesión"
      footer={
        <>
          ¿No tienes cuenta?{' '}
          <Link href="/register" className="font-semibold text-foreground underline underline-offset-2">
            Regístrate
          </Link>
        </>
      }
    >
      <LoginForm
        next={next ? safeNextPath(next) : undefined}
        notice={NOTICES[error ?? notice ?? '']}
      />
      <p className="mt-4 text-center text-sm">
        <Link href="/forgot-password" className="font-medium text-muted underline underline-offset-2">
          He olvidado mi contraseña
        </Link>
      </p>
    </AuthShell>
  )
}
