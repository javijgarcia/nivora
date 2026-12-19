import type { Metadata } from 'next'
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
        <AppearancePanel initialTheme={preferences.theme} />
        <PrivacyPanel initialAutoHide={preferences.auto_hide_on_open} />
        <OfflinePanel />
        <AccountPanel userId={user!.id} />
        <p className="pb-2 text-center text-xs text-muted">NIVORA v0.1 · Fase 1 · Tu dinero. Tu visión. Tu control.</p>
      </div>
    </Page>
  )
}
