import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { Page, PageHeader } from '@/components/layout/page-header'
import { AccountForm } from '@/features/accounts/account-form'
import { loadProfileAndPreferences } from '@/features/transactions/queries'

export const metadata: Metadata = { title: 'Nueva cuenta' }

export default async function NewAccountPage() {
  const { profile } = await loadProfileAndPreferences()
  return (
    <Page>
      <Link href="/accounts" className="-ml-1 mb-2 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Cuentas
      </Link>
      <PageHeader title="Nueva cuenta" />
      <AccountForm timeZone={profile.timezone} />
    </Page>
  )
}
