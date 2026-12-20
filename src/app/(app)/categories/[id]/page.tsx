import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Archive, ArchiveRestore, ChevronLeft, ListFilter } from 'lucide-react'
import { ConfirmAction } from '@/components/confirm-action'
import { Page, PageHeader } from '@/components/layout/page-header'
import { Button, buttonClasses } from '@/components/ui/button'
import { Notice } from '@/components/ui/card'
import { deleteCategoryAction, setCategoryArchivedAction } from '@/features/categories/actions'
import { CategoryForm } from '@/features/categories/category-form'
import { loadReference, searchTransactions } from '@/features/transactions/queries'
import { activityHref, EMPTY_FILTERS } from '@/lib/activity-filters'

export const metadata: Metadata = { title: 'Categoría' }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ERRORS: Record<string, string> = {
  archive: 'No se pudo archivar la categoría.',
  delete: 'No se pudo borrar la categoría.',
}

export default async function CategoryDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ error?: string }>
}) {
  const { id } = await params
  if (!UUID_RE.test(id)) notFound()
  const sp = await searchParams
  const { categories } = await loadReference()
  const category = categories.find((c) => c.id === id)
  if (!category) notFound()

  const children = categories.filter((c) => c.parent_id === id)
  const used = await searchTransactions({ ...EMPTY_FILTERS, category: id }, 1)
  const parents = categories
    .filter((c) => c.kind === category.kind && !c.parent_id && !c.is_archived && c.id !== id)
    .map((c) => ({ id: c.id, name: c.name }))

  const deleteText =
    `Se borrará la categoría${children.length ? ` y sus ${children.length} subcategorías` : ''}. ` +
    (used.total > 0 ? `Sus ${used.total} movimientos NO se borran: quedarán «sin categoría». ` : '') +
    'No se puede deshacer. Si prefieres conservarla en el historial, archívala.'

  return (
    <Page>
      <Link href={`/categories?kind=${category.kind}`} className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Categorías
      </Link>
      <PageHeader title="Editar categoría" subtitle={`${category.kind === 'income' ? 'Ingreso' : 'Gasto'}${category.is_archived ? ' · Archivada' : ''} · el tipo no se puede cambiar`} />
      {sp.error && ERRORS[sp.error] ? <Notice tone="error" className="mb-4">{ERRORS[sp.error]}</Notice> : null}

      <CategoryForm
        key={`${category.id}-${category.name}-${category.icon}-${category.color}-${category.parent_id ?? ''}`}
        initial={{ id: category.id, name: category.name, kind: category.kind, parentId: category.parent_id, icon: category.icon, color: category.color }}
        parents={parents}
        canHaveParent={children.length === 0}
      />

      <Link href={activityHref({ category: id })} className={buttonClasses('secondary', 'md', 'mt-6 w-full')}>
        <ListFilter className="size-4" aria-hidden="true" /> Ver sus movimientos ({used.total})
      </Link>

      <div className="mt-8 space-y-3 border-t border-border pt-6">
        <form action={setCategoryArchivedAction}>
          <input type="hidden" name="id" value={category.id} />
          <input type="hidden" name="archived" value={category.is_archived ? 'false' : 'true'} />
          <Button type="submit" variant="secondary" className="w-full">
            {category.is_archived ? (
              <><ArchiveRestore className="size-4" aria-hidden="true" /> Restaurar categoría</>
            ) : (
              <><Archive className="size-4" aria-hidden="true" /> Archivar categoría</>
            )}
          </Button>
        </form>
        <ConfirmAction action={deleteCategoryAction} fields={{ id: category.id }} label="Borrar categoría" confirmText={deleteText} />
      </div>
    </Page>
  )
}
