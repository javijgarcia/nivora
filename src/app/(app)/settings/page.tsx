import type { Metadata } from 'next'
import Link from 'next/link'
import { BarChart3, CalendarDays, ChevronRight, DatabaseBackup, FileUp, Landmark, LineChart, PiggyBank, Repeat, Tags, Target } from 'lucide-react'
import { APP_PHASE, APP_VERSION } from '@/lib/version'
import { Card } from '@/components/ui/card'
import { Page, PageHeader } from '@/components/layout/page-header'
import {
  AccountPanel,
  AppearancePanel,
  OfflinePanel,
  PrivacyPanel,
  ProfilePanel,
} from '@/features/preferences/settings-panels'
import { loadProfileAndPreferences } from '@/features/transactions/queries'
import { getCurrentUser } from '@/lib/supabase/server'

export const metadata: Metadata = { title: 'Configuración' }

export default async function SettingsPage() {
  const user = await getCurrentUser()
  const { profile, preferences } = await loadProfileAndPreferences()

  return (
    <Page>
      <PageHeader title="Configuración" />
      <div className="space-y-4">
        <ProfilePanel displayName={profile.display_name ?? ''} email={user?.email ?? ''} />
        <Link href="/categories" className="block">
          <Card className="flex min-h-14 items-center gap-3">
            <Tags className="size-5 text-muted" aria-hidden="true" />
            <span className="flex-1">
              <span className="block font-semibold">Categorías</span>
              <span className="block text-sm text-muted">Crea, ordena y personaliza</span>
            </span>
            <ChevronRight className="size-5 text-muted" aria-hidden="true" />
          </Card>
        </Link>
        <Link href="/imports" className="block">
          <Card className="flex min-h-14 items-center gap-3">
            <FileUp className="size-5 text-muted" aria-hidden="true" />
            <span className="flex-1">
              <span className="block font-semibold">Importar movimientos</span>
              <span className="block text-sm text-muted">Extractos CSV y Excel · historial</span>
            </span>
            <ChevronRight className="size-5 text-muted" aria-hidden="true" />
          </Card>
        </Link>
        <Link href="/calendar" className="block">
          <Card className="flex min-h-14 items-center gap-3">
            <CalendarDays className="size-5 text-muted" aria-hidden="true" />
            <span className="flex-1">
              <span className="block font-semibold">Calendario y previsión</span>
              <span className="block text-sm text-muted">Previstos, realizados y saldo futuro</span>
            </span>
            <ChevronRight className="size-5 text-muted" aria-hidden="true" />
          </Card>
        </Link>
        <Link href="/recurring" className="block">
          <Card className="flex min-h-14 items-center gap-3">
            <Repeat className="size-5 text-muted" aria-hidden="true" />
            <span className="flex-1">
              <span className="block font-semibold">Recurrentes</span>
              <span className="block text-sm text-muted">Nóminas, recibos y suscripciones</span>
            </span>
            <ChevronRight className="size-5 text-muted" aria-hidden="true" />
          </Card>
        </Link>
        <Link href="/budgets" className="block">
          <Card className="flex min-h-14 items-center gap-3">
            <PiggyBank className="size-5 text-muted" aria-hidden="true" />
            <span className="flex-1">
              <span className="block font-semibold">Presupuestos</span>
              <span className="block text-sm text-muted">Límite mensual por categoría</span>
            </span>
            <ChevronRight className="size-5 text-muted" aria-hidden="true" />
          </Card>
        </Link>
        <Link href="/goals" className="block">
          <Card className="flex min-h-14 items-center gap-3">
            <Target className="size-5 text-muted" aria-hidden="true" />
            <span className="flex-1">
              <span className="block font-semibold">Objetivos</span>
              <span className="block text-sm text-muted">Metas de ahorro y simulador</span>
            </span>
            <ChevronRight className="size-5 text-muted" aria-hidden="true" />
          </Card>
        </Link>
        <Link href="/investments" className="block">
          <Card className="flex min-h-14 items-center gap-3">
            <LineChart className="size-5 text-muted" aria-hidden="true" />
            <span className="flex-1">
              <span className="block font-semibold">Inversiones</span>
              <span className="block text-sm text-muted">Acciones, cripto y fondos</span>
            </span>
            <ChevronRight className="size-5 text-muted" aria-hidden="true" />
          </Card>
        </Link>
        <Link href="/reports" className="block">
          <Card className="flex min-h-14 items-center gap-3">
            <BarChart3 className="size-5 text-muted" aria-hidden="true" />
            <span className="flex-1">
              <span className="block font-semibold">Informes</span>
              <span className="block text-sm text-muted">Por periodo y cierre mensual</span>
            </span>
            <ChevronRight className="size-5 text-muted" aria-hidden="true" />
          </Card>
        </Link>
        <Link href="/exports" className="block">
          <Card className="flex min-h-14 items-center gap-3">
            <DatabaseBackup className="size-5 text-muted" aria-hidden="true" />
            <span className="flex-1">
              <span className="block font-semibold">Exportar y copias</span>
              <span className="block text-sm text-muted">Excel, CSV y copia de seguridad</span>
            </span>
            <ChevronRight className="size-5 text-muted" aria-hidden="true" />
          </Card>
        </Link>
        <Link href="/debts" className="block">
          <Card className="flex min-h-14 items-center gap-3">
            <Landmark className="size-5 text-muted" aria-hidden="true" />
            <span className="flex-1">
              <span className="block font-semibold">Deudas</span>
              <span className="block text-sm text-muted">Préstamos, hipotecas y pagos</span>
            </span>
            <ChevronRight className="size-5 text-muted" aria-hidden="true" />
          </Card>
        </Link>
        <AppearancePanel initialTheme={preferences.theme} />
        <PrivacyPanel initialAutoHide={preferences.auto_hide_on_open} />
        <OfflinePanel />
        <AccountPanel userId={user!.id} />
        <p className="pb-2 text-center text-xs text-muted">Óbolos v{APP_VERSION} · {APP_PHASE} · Tu dinero. Tu visión. Tu control.</p>
      </div>
    </Page>
  )
}
