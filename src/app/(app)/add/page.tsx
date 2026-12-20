import type { Metadata } from 'next'
import Link from 'next/link'
import { Page, PageHeader } from '@/components/layout/page-header'
import { buttonClasses } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { PendingList } from '@/features/transactions/pending-list'
import { QuickAdd } from '@/features/transactions/quick-add'
import { loadProfileAndPreferences, loadReference } from '@/features/transactions/queries'
import { getCurrentUser } from '@/lib/supabase/server'

export const metadata: Metadata = { title: 'Añadir movimiento' }

export default async function AddPage() {
  const user = await getCurrentUser()
  const [{ accounts, categories }, { profile }] = await Promise.all([loadReference(), loadProfileAndPreferences()])
  const active = accounts.filter((a) => !a.is_archived)

  return (
    <Page>
      <PageHeader title="Añadir" subtitle="Funciona también sin conexión" />
      {active.length === 0 ? (
        <Card className="text-center">
          <h2 className="font-semibold">Primero, crea una cuenta</h2>
          <p className="mt-1 text-sm text-muted">Los movimientos se registran dentro de una cuenta (corriente, efectivo, tarjeta…).</p>
          <Link href="/accounts/new" className={buttonClasses('primary', 'md', 'mt-4')}>
            Crear cuenta
          </Link>
        </Card>
      ) : (
        <>
          <PendingList userId={user?.id ?? null} timeZone={profile.timezone} />
          <QuickAdd
            userId={user!.id}
            accounts={active.map((a) => ({ id: a.id, name: a.name, initial_balance_date: a.initial_balance_date }))}
            categories={categories
              .filter((c) => !c.is_archived)
              .map((c) => ({ id: c.id, name: c.name, kind: c.kind, icon: c.icon, color: c.color, parent_id: c.parent_id }))}
            timeZone={profile.timezone}
          />
        </>
      )}
    </Page>
  )
}
