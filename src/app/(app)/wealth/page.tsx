import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronRight, Wallet } from 'lucide-react'
import { ComingSoon } from '@/components/layout/coming-soon'
import { Page, PageHeader } from '@/components/layout/page-header'
import { Card } from '@/components/ui/card'

export const metadata: Metadata = { title: 'Patrimonio' }

export default function WealthPage() {
  return (
    <Page>
      <PageHeader title="Patrimonio" subtitle="Lo que tienes y lo que debes" />
      <div className="space-y-4">
        <Link href="/accounts" className="block">
          <Card className="flex items-center gap-3 transition active:scale-[0.99]">
            <span className="grid size-11 place-items-center rounded-full bg-surface-2">
              <Wallet className="size-5" aria-hidden="true" />
            </span>
            <span className="flex-1">
              <span className="block font-semibold">Cuentas</span>
              <span className="block text-sm text-muted">Saldos y alta de cuentas</span>
            </span>
            <ChevronRight className="size-5 text-muted" aria-hidden="true" />
          </Card>
        </Link>
        <ComingSoon
          phase={6}
          title="Inversiones y deudas"
          items={['Acciones, criptomonedas y fondos', 'Préstamos y deudas', 'Patrimonio neto y su evolución (Fase 3)']}
        />
      </div>
    </Page>
  )
}
