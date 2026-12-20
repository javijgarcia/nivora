import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft, RotateCcw } from 'lucide-react'
import { Page, PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { resetDashboardLayoutAction } from '@/features/dashboard/actions'
import { CustomizeForm } from '@/features/dashboard/customize-form'
import { loadDashboardLayout } from '@/features/transactions/queries'

export const metadata: Metadata = { title: 'Personalizar inicio' }

export default async function CustomizePage() {
  const layout = await loadDashboardLayout()
  return (
    <Page>
      <Link href="/" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Inicio
      </Link>
      <PageHeader title="Personalizar inicio" subtitle="Elige qué módulos ves y en qué orden. Se guarda en tu cuenta." />
      <CustomizeForm initial={layout} />
      <form action={resetDashboardLayoutAction} className="mt-6 border-t border-border pt-6">
        <Button type="submit" variant="secondary" className="w-full">
          <RotateCcw className="size-4" aria-hidden="true" /> Restablecer orden y módulos
        </Button>
      </form>
    </Page>
  )
}
