import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowDown, ArrowUp, ChevronLeft, Plus } from 'lucide-react'
import { CategoryIcon } from '@/components/icons'
import { EmptyState, Page, PageHeader } from '@/components/layout/page-header'
import { buttonClasses } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { moveCategoryAction } from '@/features/categories/actions'
import { loadReference } from '@/features/transactions/queries'
import { readableOn } from '@/lib/color'
import { cn } from '@/lib/utils'
import type { CategoryRow } from '@/types/db'

export const metadata: Metadata = { title: 'Categorías' }

function MoveButtons({ id, canUp, canDown }: { id: string; canUp: boolean; canDown: boolean }) {
  return (
    <div className="flex shrink-0">
      {(
        [
          ['up', canUp, ArrowUp, 'Subir'],
          ['down', canDown, ArrowDown, 'Bajar'],
        ] as const
      ).map(([dir, enabled, Icon, label]) => (
        <form key={dir} action={moveCategoryAction}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="direction" value={dir} />
          <button
            type="submit"
            disabled={!enabled}
            aria-label={`${label} categoría`}
            className="grid size-11 place-items-center rounded-xl text-muted transition active:bg-surface-2 disabled:opacity-25"
          >
            <Icon className="size-5" aria-hidden="true" />
          </button>
        </form>
      ))}
    </div>
  )
}

function Row({ c, child, canUp, canDown }: { c: CategoryRow; child?: boolean; canUp: boolean; canDown: boolean }) {
  return (
    <li className={cn('flex items-center gap-1 py-1', child && 'pl-8')}>
      <Link href={`/categories/${c.id}`} className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-xl">
        <span className="grid size-10 shrink-0 place-items-center rounded-full" style={{ backgroundColor: c.color, color: readableOn(c.color) }}>
          <CategoryIcon name={c.icon} className="size-5" />
        </span>
        <span className="truncate font-medium">{c.name}</span>
      </Link>
      <MoveButtons id={c.id} canUp={canUp} canDown={canDown} />
    </li>
  )
}

export default async function CategoriesPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const { kind: kindParam } = await searchParams
  const kind = kindParam === 'income' ? 'income' : 'expense'
  const { categories } = await loadReference()
  const ofKind = categories.filter((c) => c.kind === kind)
  const active = ofKind.filter((c) => !c.is_archived)
  const archived = ofKind.filter((c) => c.is_archived)
  const tops = active.filter((c) => !c.parent_id)
  const byOrder = (a: CategoryRow, b: CategoryRow) => a.sort_order - b.sort_order
  const childrenOf = (id: string) => active.filter((c) => c.parent_id === id).sort(byOrder)
  const sortedTops = [...tops].sort(byOrder)

  return (
    <Page>
      <Link href="/settings" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted">
        <ChevronLeft className="size-4" aria-hidden="true" /> Configuración
      </Link>
      <PageHeader
        title="Categorías"
        subtitle="Ordénalas, personalízalas o crea las tuyas"
        actions={
          <Link href={`/categories/new?kind=${kind}`} className={buttonClasses('primary', 'sm')}>
            <Plus className="size-4" aria-hidden="true" /> Nueva
          </Link>
        }
      />

      <div role="tablist" aria-label="Tipo de categoría" className="mb-4 grid grid-cols-2 gap-1 rounded-2xl bg-surface-2 p-1">
        {(
          [
            ['expense', 'Gastos'],
            ['income', 'Ingresos'],
          ] as const
        ).map(([k, label]) => (
          <Link
            key={k}
            href={`/categories?kind=${k}`}
            role="tab"
            aria-selected={kind === k}
            className={cn('grid min-h-11 place-items-center rounded-xl text-base font-semibold transition', kind === k ? 'bg-surface text-foreground shadow-card' : 'text-muted')}
          >
            {label}
          </Link>
        ))}
      </div>

      {sortedTops.length === 0 ? (
        <EmptyState title="No hay categorías" description="Crea la primera." />
      ) : (
        <Card className="px-4 py-2">
          <ul className="divide-y divide-border">
            {sortedTops.map((c, i) => {
              const kids = childrenOf(c.id)
              return (
                <li key={c.id}>
                  <ul>
                    <Row c={c} canUp={i > 0} canDown={i < sortedTops.length - 1} />
                    {kids.map((k, j) => (
                      <Row key={k.id} c={k} child canUp={j > 0} canDown={j < kids.length - 1} />
                    ))}
                  </ul>
                </li>
              )
            })}
          </ul>
        </Card>
      )}

      {archived.length > 0 ? (
        <section className="mt-8">
          <h2 className="mb-2 text-sm font-semibold text-muted">Archivadas ({archived.length})</h2>
          <ul className="space-y-2">
            {archived.map((c) => (
              <li key={c.id}>
                <Link href={`/categories/${c.id}`} className="flex min-h-12 items-center rounded-xl bg-surface-2 px-4 text-sm">
                  {c.name}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </Page>
  )
}
