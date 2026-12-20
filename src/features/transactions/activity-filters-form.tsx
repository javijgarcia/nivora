import Link from 'next/link'
import { Search, SlidersHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Field, Input, Select } from '@/components/ui/field'
import {
  activeFilterCount,
  activePreset,
  activityHref,
  hasAnyFilter,
  presetRange,
  type ActivityFilters,
  type RangePreset,
} from '@/lib/activity-filters'
import { cn } from '@/lib/utils'
import type { AccountRow, CategoryRow } from '@/types/db'

const PRESETS: Array<[RangePreset, string]> = [
  ['month', 'Este mes'],
  ['lastmonth', 'Mes pasado'],
  ['last30', '30 días'],
  ['all', 'Todo'],
]

/** Opciones de categoría: padre y, debajo, sus subcategorías sangradas. Incluye archivadas (el historial las conserva). */
function categoryOptions(categories: CategoryRow[], kind: CategoryRow['kind']) {
  const ofKind = categories.filter((c) => c.kind === kind)
  const parents = ofKind.filter((c) => !c.parent_id)
  return parents.flatMap((p) => [
    p,
    ...ofKind.filter((c) => c.parent_id === p.id).map((c) => ({ ...c, name: `— ${c.name}` })),
  ])
}

/**
 * Búsqueda y filtros como un <form method="get">: el estado vive en la URL (compartible, funciona con
 * el botón «atrás») y no necesita JavaScript en el cliente.
 */
export function ActivityFiltersForm({
  filters,
  accounts,
  categories,
  today,
}: {
  filters: ActivityFilters
  accounts: AccountRow[]
  categories: CategoryRow[]
  today: string
}) {
  const count = activeFilterCount(filters)
  const preset = activePreset(filters, today)

  return (
    <div className="mb-4 space-y-3">
      <form action="/activity" method="get" role="search" className="space-y-3">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-muted" aria-hidden="true" />
            <label htmlFor="q" className="sr-only">
              Buscar en descripción, notas y etiquetas
            </label>
            <Input
              id="q"
              name="q"
              type="search"
              defaultValue={filters.q}
              maxLength={100}
              placeholder="Buscar movimientos"
              enterKeyHint="search"
              autoComplete="off"
              className="pl-11"
            />
          </div>
          <Button type="submit" variant="secondary" className="shrink-0">
            Buscar
          </Button>
        </div>

        <details open={count > 0} className="group rounded-card border border-border bg-surface">
          <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 text-sm font-medium [&::-webkit-details-marker]:hidden">
            <SlidersHorizontal className="size-4" aria-hidden="true" />
            Filtros{count > 0 ? ` (${count})` : ''}
          </summary>
          <div className="space-y-4 border-t border-border p-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Tipo" htmlFor="f-type">
                <Select id="f-type" name="type" defaultValue={filters.type ?? ''}>
                  <option value="">Todos</option>
                  <option value="expense">Gastos</option>
                  <option value="income">Ingresos</option>
                  <option value="transfer">Traspasos</option>
                </Select>
              </Field>
              <Field label="Estado" htmlFor="f-status">
                <Select id="f-status" name="status" defaultValue={filters.status ?? ''}>
                  <option value="">Todos</option>
                  <option value="posted">Realizados</option>
                  <option value="pending">Pendientes</option>
                </Select>
              </Field>
            </div>
            <Field label="Cuenta" htmlFor="f-account">
              <Select id="f-account" name="account" defaultValue={filters.account ?? ''}>
                <option value="">Todas las cuentas</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                    {a.is_archived ? ' (archivada)' : ''}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Categoría" htmlFor="f-category" hint="Si eliges una categoría con subcategorías, se incluyen todas.">
              <Select id="f-category" name="category" defaultValue={filters.category ?? ''}>
                <option value="">Todas las categorías</option>
                <optgroup label="Gastos">
                  {categoryOptions(categories, 'expense').map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Ingresos">
                  {categoryOptions(categories, 'income').map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </optgroup>
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Desde" htmlFor="f-from">
                <Input id="f-from" name="from" type="date" defaultValue={filters.from ?? ''} className="appearance-none" />
              </Field>
              <Field label="Hasta" htmlFor="f-to">
                <Input id="f-to" name="to" type="date" defaultValue={filters.to ?? ''} className="appearance-none" />
              </Field>
            </div>
            <Button type="submit" className="w-full">
              Aplicar filtros
            </Button>
          </div>
        </details>
      </form>

      <nav aria-label="Rango de fechas" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {PRESETS.map(([key, label]) => {
          const r = presetRange(key, today)
          const selected = preset === key
          return (
            <Link
              key={key}
              href={activityHref({ ...filters, from: r.from, to: r.to, page: 1 })}
              aria-current={selected ? 'true' : undefined}
              className={cn(
                'inline-flex min-h-10 shrink-0 items-center rounded-full border px-4 text-sm font-medium transition',
                selected ? 'border-transparent bg-primary text-primary-foreground' : 'border-border bg-surface text-foreground',
              )}
            >
              {label}
            </Link>
          )
        })}
        {hasAnyFilter(filters) ? (
          <Link
            href="/activity"
            className="inline-flex min-h-10 shrink-0 items-center rounded-full px-3 text-sm font-medium text-muted underline underline-offset-2"
          >
            Limpiar
          </Link>
        ) : null}
      </nav>
    </div>
  )
}
