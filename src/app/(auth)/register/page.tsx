import type { Metadata } from 'next'
import Link from 'next/link'
import { AuthShell } from '@/features/auth/auth-shell'
import { RegisterForm } from '@/features/auth/auth-forms'

export const metadata: Metadata = { title: 'Crear cuenta' }

export default function RegisterPage() {
  return (
    <AuthShell
      title="Crea tu cuenta"
      subtitle="Empieza a tener el control de tu dinero."
      footer={
        <>
          ¿Ya tienes cuenta?{' '}
          <Link href="/login" className="font-semibold text-foreground underline underline-offset-2">
            Inicia sesión
          </Link>
        </>
      }
    >
      <RegisterForm />
    </AuthShell>
  )
}
