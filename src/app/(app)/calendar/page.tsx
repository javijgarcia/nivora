import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, Plus, Repeat, Target, PiggyBank } from 'lucide-react'
import { Page, PageHeader } from '@/components/layout/page-header'
import { buttonClasses } from '@/components/ui/button'
import { Notice } from '@/components/ui/card'
import { EntryList, TYPE_DOT, TYPE_COLOR } from '@/features/planning/entry-list'
import { ForecastCard } from '@/features/planning/forecast-card'
import { ensureMaterialized, loadCalendarEntries, loadForecast, loadOverdue } from '@/features/planning/queries'
import { loadAccountsWithBalances, loadProfileAndPreferences } from '@/features/transactions/queries'
import { addDaysISO, isValidISODate, todayISO } from '@/lib/dates'
import { dayMarks, groupByDay, monthGrid, shiftAnchor, startOfMonth, viewRange, weekDays, type CalendarView, VIEWS } from '@/lib/planning/calendar'
import { cn } from '@/lib/utils'

export const metadata: Metadata = { title: 'Calendario' }

const VIEW_LABEL: Record<CalendarView, string> = { month: 'Mes', week: 'Semana', agenda: 'Agenda' }
const WEEKDAYS = ['L', 'M', 'X', 'J', 'V', 'S', 'D']
const monthFmt = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const dayFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
const shortFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const label = (iso: string, f: Intl.DateTimeFormat) => f.format(new Date(`${iso}T00:00:00Z`))

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams
  const { profile } = await loadProfileAndPreferences()
  const today = todayISO(profile.timezone)
  const view = (VIEWS as string[]).includes(sp.view ?? '') ? (sp.view as CalendarView) : 'month'
  const anchor = sp.date && isValidISODate(sp.date) ? sp.date : today
  const range = viewRange(view, anchor)
  const selected = sp.day && isValidISODate(sp.day) ? sp.day : anchor === startOfMonth(anchor) && view === 'month' && today.slice(0, 7) === anchor.slice(0, 7) ? today : today >= range.from && today <= range.to ? today : anchor

  const materialized = await ensureMaterialized(today)
  const [entries, overdue, forecast, accounts] = await Promise.all([
    materialized ? loadCalendarEntries(range.from, range.to, today) : Promise.resolve([]),
    materialized ? loadOverdue(today) : Promise.resolve([]),
    materialized ? loadForecast(today) : Promise.resolve(null),
    loadAccountsWithBalances(),
  ])
  const accountName = new Map(accounts.map((a) => [a.id, a.name]))
  const current = accounts.filter((a) => !a.is_archived && a.include_in_net_worth && a.currency === 'EUR').reduce((s, a) => s + a.balanceCents, 0)
  const byDay = groupByDay(entries)

  const href = (o: { view?: CalendarView; date?: string; day?: string }) => {
    const p = new URLSearchParams({ view: o.view ?? view, date: o.date ?? anchor })
    if (o.day) p.set('day', o.day)
    return `/calendar?${p.toString()}`
  }
  const back = href({ day: selected })
  const title = view === 'month' ? label(anchor, monthFmt) : view === 'week' ? `${label(range.from, shortFmt)} – ${label(range.to, shortFmt)}` : `Desde el ${label(range.from, shortFmt)}`

  return (
    <Page>
      <PageHeader
        title="Calendario"
        subtitle="Lo previsto y lo realizado, día a día"
        actions={
          <Link href={`/calendar/new?date=${selected}`} className={buttonClasses('primary', 'sm')}>
            <Plus className="size-4" aria-hidden="true" /> Evento
          </Link>
        }
      />
      <div className="space-y-4">
        {sp.saved ? <Notice tone="success">Guardado.</Notice> : null}
        {sp.deleted ? <Notice tone="success">Evento eliminado.</Notice> : null}
        {sp.error ? <Notice tone="error">No se pudo completar la acción. Inténtalo de nuevo.</Notice> : null}
        {!materialized ? (
          <Notice tone="error">
            Falta aplicar la migración de la Fase 5 en Supabase (<code>20261223000005_planning.sql</code>). Mientras tanto no se pueden mostrar los movimientos previstos.
          </Notice>
        ) : null}

        <nav aria-label="Planificación" className="grid grid-cols-3 gap-2 text-xs font-semibold">
          {[
            ['/recurring', Repeat, 'Recurrentes'],
            ['/budgets', PiggyBank, 'Presupuestos'],
            ['/goals', Target, 'Objetivos'],
          ].map(([h, Icon, text]) => {
            const I = Icon as typeof Repeat
            return (
              <Link key={h as string} href={h as string} className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-surface-2">
                <I className="size-4" aria-hidden="true" /> {text as string}
              </Link>
            )
          })}
        </nav>

        {forecast ? <ForecastCard rows={forecast} currentCents={current} /> : null}

        {overdue.length > 0 ? (
          <section aria-labelledby="overdue-title" className="space-y-2">
            <h2 id="overdue-title" className="text-sm font-semibold text-danger">
              Vencidos sin confirmar ({overdue.length})
            </h2>
            <EntryList entries={overdue.slice(0, 10)} accountName={accountName} back={back} />
            {overdue.length > 10 ? <p className="text-xs text-muted">Y {overdue.length - 10} más.</p> : null}
          </section>
        ) : null}

        <div role="tablist" aria-label="Vista" className="grid grid-cols-3 gap-1 rounded-xl bg-surface-2 p-1">
          {VIEWS.map((v) => (
            <Link
              key={v}
              role="tab"
              aria-selected={view === v}
              href={href({ view: v, day: selected })}
              className={cn('grid min-h-11 place-items-center rounded-lg text-sm font-semibold', view === v ? 'bg-surface shadow-card' : 'text-muted')}
            >
              {VIEW_LABEL[v]}
            </Link>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2">
          <Link aria-label="Anterior" href={href({ date: shiftAnchor(view, anchor, -1) })} className="grid size-11 place-items-center rounded-xl bg-surface-2">
            <ChevronLeft className="size-5" aria-hidden="true" />
          </Link>
          <div className="text-center">
            <p className="font-semibold first-letter:uppercase" data-testid="calendar-title">{title}</p>
            <Link href={href({ date: today, day: today })} className="text-xs text-brand underline">Hoy</Link>
          </div>
          <Link aria-label="Siguiente" href={href({ date: shiftAnchor(view, anchor, 1) })} className="grid size-11 place-items-center rounded-xl bg-surface-2">
            <ChevronRight className="size-5" aria-hidden="true" />
          </Link>
        </div>

        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label="Leyenda">
          <span><span className="mr-1 inline-block size-2.5 rounded-full bg-income" />Ingreso</span>
          <span><span className="mr-1 inline-block size-2.5 rounded-full bg-expense" />Gasto</span>
          <span><span className="mr-1 inline-block size-2.5 rounded-full bg-transfer" />Traspaso</span>
          <span><span className="mr-1 inline-block size-2.5 rounded-full border-2 border-muted" />Previsto (aro)</span>
          <span><span className="mr-1 inline-block size-2.5 rounded-full bg-muted" />Realizado (lleno)</span>
        </p>

        {view === 'month' ? (
          <>
            <div role="grid" aria-label={title} className="grid grid-cols-7 gap-1" data-testid="month-grid">
              {WEEKDAYS.map((d) => (
                <div key={d} role="columnheader" className="py-1 text-center text-xs font-semibold text-muted">{d}</div>
              ))}
              {monthGrid(anchor).flat().map((d) => {
                const marks = dayMarks(byDay.get(d))
                const inMonth = d.slice(0, 7) === anchor.slice(0, 7)
                return (
                  <Link
                    key={d}
                    role="gridcell"
                    aria-selected={d === selected}
                    aria-label={`${label(d, dayFmt)}${marks.length ? `, ${byDay.get(d)!.length} movimientos` : ''}`}
                    href={href({ day: d })}
                    data-day={d}
                    className={cn(
                      'flex min-h-14 flex-col items-center gap-1 rounded-xl border py-1.5 text-sm',
                      d === selected ? 'border-brand bg-surface-2' : 'border-transparent',
                      d === today && 'font-bold text-brand',
                      !inMonth && 'opacity-40',
                    )}
                  >
                    {Number(d.slice(8))}
                    <span className="flex gap-0.5">
                      {marks.map((m) => (
                        <span key={`${m.type}${m.kind}`} className={cn('size-2 rounded-full', m.kind === 'real' ? TYPE_DOT[m.type] : cn('border-[1.5px] border-current bg-transparent', TYPE_COLOR[m.type]))} />
                      ))}
                    </span>
                  </Link>
                )
              })}
            </div>
            <section aria-labelledby="day-title" className="space-y-2">
              <h2 id="day-title" className="text-base font-semibold first-letter:uppercase">{label(selected, dayFmt)}</h2>
              <EntryList entries={byDay.get(selected) ?? []} accountName={accountName} back={back} emptyText="Nada este día." />
            </section>
          </>
        ) : null}

        {view === 'week' ? (
          <div className="space-y-4">
            {weekDays(anchor).map((d) => (
              <section key={d} aria-label={label(d, dayFmt)} className="space-y-2">
                <h2 className={cn('text-sm font-semibold first-letter:uppercase', d === today && 'text-brand')}>{label(d, dayFmt)}</h2>
                <EntryList entries={byDay.get(d) ?? []} accountName={accountName} back={back} emptyText="Nada este día." />
              </section>
            ))}
          </div>
        ) : null}

        {view === 'agenda' ? (
          <div className="space-y-4" data-testid="agenda">
            {Array.from({ length: 30 }, (_, i) => addDaysISO(range.from, i)).filter((d) => byDay.has(d)).map((d) => (
              <section key={d} aria-label={label(d, dayFmt)} className="space-y-2">
                <h2 className={cn('text-sm font-semibold first-letter:uppercase', d === today && 'text-brand')}>{label(d, dayFmt)}</h2>
                <EntryList entries={byDay.get(d)!} accountName={accountName} back={back} />
              </section>
            ))}
            {entries.length === 0 ? <p className="rounded-card border border-dashed border-border px-4 py-8 text-center text-sm text-muted">No hay nada en los próximos 30 días. Crea un evento o una recurrencia.</p> : null}
          </div>
        ) : null}
      </div>
    </Page>
  )
}
