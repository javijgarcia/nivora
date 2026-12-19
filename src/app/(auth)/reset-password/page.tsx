import type { Metadata } from 'next'
import Link from 'next/link'
import { buttonClasses } from '@/components/ui/button'
import { AuthShell } from '@/features/auth/auth-shell'
import { ResetPasswordForm } from '@/features/auth/auth-forms'
import { getCurrentUser } from '@/lib/supabase/server'

export const metadata: Metadata = { title: 'Nueva contraseña' }

export default async function ResetPasswordPage() {
  // Solo se llega con una sesión de recuperación válida (creada al abrir el enlace del email)
  const user = await getCurrentUser()
  if (!user) {
    return (
      <AuthShell title="Enlace caducado" subtitle="El enlace de recuperación no es válido o ya se usó.">
        <Link href="/forgot-password" className={buttonClasses('primary', 'lg', 'w-full')}>
          Solicitar un enlace nuevo
        </Link>
      </AuthShell>
    )
  }
  return (
    <AuthShell title="Nueva contraseña" subtitle="Elige una contraseña que no uses en otros sitios.">
      <ResetPasswordForm />
    </AuthShell>
  )
}
