import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { Page, PageHeader } from '@/components/layout/page-header'
import { CategoryForm } from '@/features/categories/category-form'
import { loadReference } from '@/features/transactions/queries'
import { CATEGORY_COLORS } from '@/schemas/category'

export const metadata: Metadata = { title: 'Nueva categoría' }

export default async function NewCategoryPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const { kind: kindParam } = await searchParams
  const kind = kindParam === 'income' ? 'income' : 'expense'
  const { categories } = await loadReference()
  const parents = categories.filter((c) => c.kind === kind && !c.parent_id && !c.is_archived).map((c) => ({ id: c.id, name: c.name }))
  return (
    <Page>
      <Link href={`/categories?kind=${kind}`} className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Categorías
      </Link>
      <PageHeader title={kind === 'income' ? 'Nueva categoría de ingreso' : 'Nueva categoría de gasto'} />
      <CategoryForm initial={{ name: '', kind, parentId: null, icon: 'tag', color: CATEGORY_COLORS[0] }} parents={parents} canHaveParent />
    </Page>
  )
}
