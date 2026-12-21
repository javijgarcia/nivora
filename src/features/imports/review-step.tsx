'use client'

import { useMemo, useState } from 'react'
import { AlertTriangle, Copy, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/card'
import { Input, Select } from '@/components/ui/field'
import { Amount } from '@/features/privacy/amount'
import type { ReviewRow, ReviewState } from '@/lib/import/plan'
import { cn } from '@/lib/utils'

export interface ReviewCategory {
  id: string
  name: string
  kind: 'income' | 'expense'
  parent_id: string | null
  is_archived: boolean
}

type Filter = 'import' | 'duplicates' | 'rejected' | 'all'
const PER_PAGE = 40

function categoryOptions(categories: ReviewCategory[], kind: 'income' | 'expense') {
  const ofKind = categories.filter((c) => c.kind === kind && !c.is_archived)
  const tops = ofKind.filter((c) => !c.parent_id)
  const out: { id: string; label: string }[] = []
  for (const t of tops) {
    out.push({ id: t.id, label: t.name })
    for (const c of ofKind.filter((x) => x.parent_id === t.id)) out.push({ id: c.id, label: `— ${c.name}` })
  }
  return out
}

export function ReviewStep({
  review,
  setReview,
  categories,
  currency,
  busy,
  error,
  existingTruncated,
  onBack,
  onConfirm,
}: {
  review: ReviewRow[]
  setReview: (updater: (prev: ReviewRow[]) => ReviewRow[]) => void
  categories: ReviewCategory[]
  currency: string
  busy: boolean
  error: string | null
  existingTruncated: boolean
  onBack: () => void
  onConfirm: () => void
}) {
  const [filter, setFilter] = useState<Filter>('import')
  const [page, setPage] = useState(1)

  const counts = useMemo(() => {
    const c: Record<ReviewState, number> = { new: 0, duplicate: 0, possible: 0, rejected: 0 }
    for (const r of review) c[r.state]++
    return c
  }, [review])
  const included = useMemo(() => review.filter((r) => r.include), [review])
  const netCents = included.reduce((a, r) => a + r.cents, 0)
  const forced = included.filter((r) => r.state === 'duplicate' || r.state === 'possible').length

  const matches = (r: ReviewRow) =>
    filter === 'all' ? true : filter === 'import' ? r.state === 'new' : filter === 'duplicates' ? r.state === 'duplicate' || r.state === 'possible' : r.state === 'rejected'
  const visible = useMemo(() => review.filter(matches), [review, filter]) // eslint-disable-line react-hooks/exhaustive-deps
  const pages = Math.max(1, Math.ceil(visible.length / PER_PAGE))
  const current = Math.min(page, pages)
  const slice = visible.slice((current - 1) * PER_PAGE, current * PER_PAGE)

  const update = (key: number, patch: Partial<ReviewRow>) => setReview((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const setAll = (include: boolean) =>
    setReview((prev) => prev.map((r) => (r.state !== 'rejected' && matches(r) ? { ...r, include } : r)))

  const tabs: { id: Filter; label: string; n: number }[] = [
    { id: 'import', label: 'Nuevos', n: counts.new },
    { id: 'duplicates', label: 'Duplicados', n: counts.duplicate + counts.possible },
    { id: 'rejected', label: 'Rechazados', n: counts.rejected },
    { id: 'all', label: 'Todos', n: review.length },
  ]

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <h2 className="text-base font-semibold">Revisa antes de importar</h2>
        <p className="text-sm text-muted" data-testid="review-summary">
          Se importarán <strong className="text-foreground">{included.length}</strong> movimientos
          {included.length > 0 ? (
            <>
              {' '}
              (neto <Amount cents={netCents} currency={currency} signed className="font-semibold text-foreground" />)
            </>
          ) : null}
          . Duplicados detectados: {counts.duplicate} exactos y {counts.possible} posibles; rechazados: {counts.rejected}.
        </p>
        {forced > 0 ? (
          <Notice>
            Has incluido {forced} movimiento{forced === 1 ? '' : 's'} marcado{forced === 1 ? '' : 's'} como duplicado{forced === 1 ? '' : 's'}.
          </Notice>
        ) : null}
        {existingTruncated ? (
          <Notice>Tu cuenta tiene muchísimos movimientos en estas fechas; la detección de duplicados puede ser incompleta.</Notice>
        ) : null}
        {error ? <Notice tone="error">{error}</Notice> : null}
        <div className="grid grid-cols-2 gap-3">
          <Button variant="secondary" onClick={onBack} disabled={busy}>
            Atrás
          </Button>
          <Button onClick={onConfirm} disabled={busy || included.length === 0}>
            {busy ? 'Importando…' : `Importar ${included.length}`}
          </Button>
        </div>
      </Card>

      <div role="tablist" aria-label="Filtrar filas" className="grid grid-cols-4 gap-1 rounded-xl bg-surface-2 p-1">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={filter === t.id}
            onClick={() => {
              setFilter(t.id)
              setPage(1)
            }}
            className={cn('min-h-11 rounded-lg px-1 text-xs font-semibold', filter === t.id ? 'bg-surface shadow-card' : 'text-muted')}
          >
            {t.label} <span className="tabular-nums">({t.n})</span>
          </button>
        ))}
      </div>

      {filter !== 'rejected' && visible.length > 0 ? (
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" size="sm" onClick={() => setAll(true)}>
            Marcar todos
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setAll(false)}>
            Desmarcar todos
          </Button>
        </div>
      ) : null}

      {visible.length === 0 ? (
        <p className="rounded-card border border-dashed border-border px-4 py-8 text-center text-sm text-muted">No hay filas en esta vista.</p>
      ) : (
        <ul className="space-y-2" data-testid="review-list">
          {slice.map((r) => (
            <li key={r.key}>
              <ReviewItem row={r} currency={currency} categories={categories} update={update} />
            </li>
          ))}
        </ul>
      )}

      {pages > 1 ? (
        <nav className="flex items-center justify-between" aria-label="Paginación">
          <Button variant="secondary" size="sm" disabled={current <= 1} onClick={() => setPage(current - 1)}>
            Anterior
          </Button>
          <span className="text-sm text-muted">
            Página {current} de {pages}
          </span>
          <Button variant="secondary" size="sm" disabled={current >= pages} onClick={() => setPage(current + 1)}>
            Siguiente
          </Button>
        </nav>
      ) : null}
    </div>
  )
}

function ReviewItem({
  row: r,
  currency,
  categories,
  update,
}: {
  row: ReviewRow
  currency: string
  categories: ReviewCategory[]
  update: (key: number, patch: Partial<ReviewRow>) => void
}) {
  const rejected = r.state === 'rejected'
  const options = useMemo(() => categoryOptions(categories, r.type), [categories, r.type])
  return (
    <Card className={cn('space-y-2 p-3', !r.include && 'opacity-75')}>
      <div className="flex items-start gap-3">
        {rejected ? (
          <XCircle className="mt-1 size-5 shrink-0 text-danger" aria-hidden="true" />
        ) : (
          <input
            type="checkbox"
            className="mt-1 size-6 shrink-0"
            checked={r.include}
            onChange={(e) => update(r.key, { include: e.target.checked })}
            aria-label={`Importar fila ${r.rowNumber}`}
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs text-muted">
              Fila {r.rowNumber} · {r.date || 'sin fecha'}
            </span>
            {r.cents !== 0 ? (
              <Amount cents={r.cents} currency={currency} signed className={cn('font-semibold', r.cents < 0 ? 'text-expense' : 'text-income')} />
            ) : null}
          </div>
          {rejected ? (
            <p className="mt-1 truncate text-sm">{r.description || <em className="text-muted">sin descripción</em>}</p>
          ) : (
            <Input
              aria-label={`Descripción de la fila ${r.rowNumber}`}
              className="mt-1 min-h-11"
              maxLength={200}
              value={r.description}
              onChange={(e) => update(r.key, { description: e.target.value })}
            />
          )}
        </div>
      </div>

      {r.reason ? (
        <p className={cn('flex items-start gap-1.5 text-xs font-medium', rejected ? 'text-danger' : 'text-muted')}>
          {rejected ? <XCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" /> : r.state === 'duplicate' ? <Copy className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" /> : <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />}
          <span>
            {r.state === 'possible' ? 'Posible duplicado' : r.state === 'duplicate' ? 'Duplicado' : 'Rechazada'}: {r.reason}
            {r.match ? (
              <>
                {' '}
                — «{r.match.description || 'sin descripción'}» ({r.match.date})
              </>
            ) : null}
          </span>
        </p>
      ) : null}

      {!rejected ? (
        <Select
          aria-label={`Categoría de la fila ${r.rowNumber}`}
          className="min-h-11"
          value={r.categoryId ?? ''}
          onChange={(e) => update(r.key, { categoryId: e.target.value || null })}
        >
          <option value="">Sin categoría</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </Select>
      ) : null}
      {!rejected && r.suggestedCategoryId && r.categoryId === r.suggestedCategoryId ? (
        <p className="text-xs text-muted">Categoría sugerida según tus movimientos anteriores.</p>
      ) : null}
    </Card>
  )
}
