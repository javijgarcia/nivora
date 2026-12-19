import { redirect } from 'next/navigation'
import { BottomNav, Sidebar } from '@/components/layout/nav'
import { ThemeSync } from '@/components/theme-sync'
import { SyncBanner } from '@/features/offline/sync-banner'
import { SyncProvider } from '@/features/offline/sync-provider'
import { PrivacyProvider } from '@/features/privacy/privacy-provider'
import { loadProfileAndPreferences, loadReference } from '@/features/transactions/queries'
import { getCurrentUser } from '@/lib/supabase/server'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // El proxy ya redirige, pero la autorización real se comprueba aquí contra el servidor de Auth
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const [{ accounts, categories }, { preferences }] = await Promise.all([
    loadReference(),
    loadProfileAndPreferences(),
  ])

  return (
    <PrivacyProvider initialHidden={preferences.hide_balances} autoHideOnOpen={preferences.auto_hide_on_open}>
      <SyncProvider userId={user.id} accounts={accounts} categories={categories}>
        <ThemeSync serverTheme={preferences.theme} />
        <Sidebar />
        <div className="md:pl-64" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
          <SyncBanner />
          <main className="pb-[calc(6.5rem+env(safe-area-inset-bottom))] md:pb-10">{children}</main>
        </div>
        <BottomNav />
      </SyncProvider>
    </PrivacyProvider>
  )
}
