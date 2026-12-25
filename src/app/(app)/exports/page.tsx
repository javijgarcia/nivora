import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft, DatabaseBackup, Download } from 'lucide-react'
import { Page, PageHeader } from '@/components/layout/page-header'
import { buttonClasses } from '@/components/ui/button'
import { Card, Notice, SectionTitle } from '@/components/ui/card'
import { AccountsPicker } from '@/features/export/accounts-picker'
import { RestorePanel } from '@/features/export/restore-panel'
import { loadProfileAndPreferences, loadReference } from '@/features/transactions/queries'
import { isValidISODate, todayISO } from '@/lib/dates'
import { cn } from '@/lib/utils'

export const metadata: Metadata = { title: 'Exportar y copias' }

const KINDS = [
  ['transactions', 'Movimientos'], ['accounts', 'Cuentas'], ['investments', 'Inversiones'], ['debts', 'Deudas'], ['report', 'Informe'],
] as const
const field = 'mt-1 block min-h-11 w-full rounded-xl border border-border bg-background px-3 text-base'

export default async function ExportsPage({ searchParams }: { searchParams: Promise<{ kind?: string; from?: string; to?: string }> }) {
  const sp = await searchParams
  const { profile } = await loadProfileAndPreferences()
  const { accounts } = await loadReference()
  const today = todayISO(profile.timezone)
  const kind = KINDS.some(([k]) => k === sp.kind) ? sp.kind! : 'transactions'
  const from = sp.from && isValidISODate(sp.from) ? sp.from : ''
  const to = sp.to && isValidISODate(sp.to) ? sp.to : ''

  return (
    <Page>
      <Link href="/settings" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Ajustes
      </Link>
      <PageHeader title="Exportar y copias" subtitle="Tus datos son tuyos: llévatelos cuando quieras" />
      <div className="space-y-4">
        <form action="/api/export" method="get" className="space-y-3" data-testid="export-form">
          <SectionTitle>Exportar datos</SectionTitle>
          <Card className="space-y-3">
            <label className="block text-sm font-medium">Qué exportar
              <select name="kind" defaultValue={kind} className={field}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            </label>
            <label className="block text-sm font-medium">Formato
              <select name="format" defaultValue="xlsx" className={field}>
                <option value="xlsx">Excel (.xlsx) — todas las hojas</option>
                <option value="csv">CSV (UTF-8, «;» y coma decimal) — hoja principal</option>
              </select>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-sm font-medium">Desde<input type="date" name="from" defaultValue={from} className={field} /></label>
              <label className="block text-sm font-medium">Hasta<input type="date" name="to" defaultValue={to} className={field} /></label>
            </div>
            <p className="text-xs text-muted">El rango se aplica a <strong>Movimientos</strong> e <strong>Informe</strong> (sin rango, el informe es el mes en curso).</p>
            <AccountsPicker accounts={accounts.map((a) => ({ id: a.id, name: a.name }))} />
            <button type="submit" className={cn(buttonClasses('primary'), 'w-full gap-2')} data-testid="export-submit"><Download className="size-4" aria-hidden="true" /> Descargar</button>
          </Card>
        </form>

        <SectionTitle>Copia de seguridad</SectionTitle>
        <Card className="space-y-3">
          <p className="text-sm text-muted">Un único archivo <code>.json</code> con tus cuentas, categorías, movimientos, planificación, objetivos, deudas e inversiones. Guárdalo en un sitio seguro: contiene todos tus datos financieros sin cifrar.</p>
          <a href="/api/export?kind=backup" download className={cn(buttonClasses('secondary'), 'w-full gap-2')} data-testid="backup-download"><DatabaseBackup className="size-4" aria-hidden="true" /> Descargar copia</a>
        </Card>
        <RestorePanel />
        <Notice tone="info">Las exportaciones y copias necesitan conexión. No incluyen tu perfil, ajustes ni el historial de importaciones. En el iPhone, el archivo se guarda desde la hoja de compartir de Safari.</Notice>
      </div>
    </Page>
  )
}
