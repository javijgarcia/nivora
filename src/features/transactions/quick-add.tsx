'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, CloudOff, Plus } from 'lucide-react'
import { CategoryIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Field, Input, Select, Textarea } from '@/components/ui/field'
import { Notice } from '@/components/ui/card'
import { useSync } from '@/features/offline/sync-provider'
import { enqueueTransaction } from '@/lib/offline/outbox'
import { readableOn } from '@/lib/color'
import { formatDayLabel, todayISO } from '@/lib/dates'
import { parseAmountToCents } from '@/lib/money'
import { cn, newId } from '@/lib/utils'
import { quickTransactionSchema } from '@/schemas/transaction'
import type { CategoryKind } from '@/types/db'

export interface QuickAddAccount {
  id: string
  name: string
  initial_balance_date: string
}
export interface QuickAddCategory {
  id: string
  name: string
  kind: CategoryKind
  icon: string
  color: string
}

const LAST_ACCOUNT_KEY = 'nivora:last-account'

/**
 * Registro rápido de ingresos y gastos. LOCAL-FIRST: el movimiento se guarda siempre
 * primero en el dispositivo (IndexedDB) y después se envía; así nunca se pierde nada
 * aunque no haya conexión, la señal sea mala o la app se cierre a mitad de camino.
 */
export function QuickAdd({
  userId,
  accounts,
  categories,
  timeZone,
}: {
  userId: string
  accounts: QuickAddAccount[]
  categories: QuickAddCategory[]
  timeZone?: string
}) {
  const { online, syncNow } = useSync()
  const amountRef = useRef<HTMLInputElement>(null)

  const [type, setType] = useState<'expense' | 'income'>('expense')
  const [amountText, setAmountText] = useState('')
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '')
  const [categoryId, setCategoryId] = useState<string | null>(null)
  const [description, setDescription] = useState('')
  const [notes, setNotes] = useState('')
  const [date, setDate] = useState('')
  const [showMore, setShowMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [flash, setFlash] = useState<{ key: number; offline: boolean } | null>(null)

  // La fecha y la cuenta por defecto se fijan en el cliente (zona horaria y última cuenta usada del dispositivo)
  useEffect(() => {
    setDate(todayISO(timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone))
  }, [timeZone])
  useEffect(() => {
    try {
      const last = localStorage.getItem(LAST_ACCOUNT_KEY)
      if (last && accounts.some((a) => a.id === last)) setAccountId(last)
    } catch {
      /* sin localStorage: se usa la primera cuenta */
    }
  }, [accounts])
  // Si la cuenta elegida desaparece (p. ej. se archiva), elegir otra
  useEffect(() => {
    if (accounts.length > 0 && !accounts.some((a) => a.id === accountId)) setAccountId(accounts[0]!.id)
  }, [accounts, accountId])

  // Al cambiar de tipo, la categoría elegida deja de ser válida
  useEffect(() => setCategoryId(null), [type])

  useEffect(() => {
    if (!flash) return
    const t = setTimeout(() => setFlash(null), 3500)
    return () => clearTimeout(t)
  }, [flash])

  const visibleCategories = useMemo(() => categories.filter((c) => c.kind === type), [categories, type])
  const selectedAccount = accounts.find((a) => a.id === accountId)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (saving) return
    setError(null)

    const cents = parseAmountToCents(amountText)
    if (cents === null || cents <= 0) {
      setError('Introduce un importe válido mayor que 0, por ejemplo 12,50.')
      amountRef.current?.focus()
      return
    }
    if (!selectedAccount) {
      setError('Elige una cuenta.')
      return
    }
    if (date && date < selectedAccount.initial_balance_date) {
      setError(
        `Esa fecha es anterior al saldo inicial de «${selectedAccount.name}» (${formatDayLabel(selectedAccount.initial_balance_date, '0000-00-00')}) y no contaría en su saldo.`,
      )
      return
    }

    const parsed = quickTransactionSchema.safeParse({
      id: newId(),
      type,
      amountCents: cents,
      accountId,
      categoryId,
      description,
      notes: notes.trim() === '' ? null : notes,
      occurredOn: date,
    })
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Revisa los datos.')
      return
    }

    setSaving(true)
    try {
      await enqueueTransaction(userId, parsed.data)
      try {
        localStorage.setItem(LAST_ACCOUNT_KEY, accountId)
      } catch {
        /* no crítico */
      }
      setFlash({ key: Date.now(), offline: !navigator.onLine })
      setAmountText('')
      setDescription('')
      setNotes('')
      setCategoryId(null)
      amountRef.current?.focus()
      void syncNow() // si hay conexión, se envía al momento
    } catch {
      setError('No se pudo guardar en este dispositivo. Comprueba que el navegador permite almacenamiento.')
    } finally {
      setSaving(false)
    }
  }

  if (accounts.length === 0) {
    return (
      <Notice>
        Necesitas al menos una cuenta para registrar movimientos.{' '}
        {online ? 'Créala desde Patrimonio → Cuentas.' : 'Abre NIVORA con conexión para crear una o recuperar las que ya tienes.'}
      </Notice>
    )
  }

  const isExpense = type === 'expense'

  return (
    <form onSubmit={onSubmit} className="space-y-5" noValidate>
      {/* Gasto / Ingreso */}
      <div role="radiogroup" aria-label="Tipo de movimiento" className="grid grid-cols-2 gap-1 rounded-2xl bg-surface-2 p-1">
        {(
          [
            ['expense', 'Gasto'],
            ['income', 'Ingreso'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={type === value}
            onClick={() => setType(value)}
            className={cn(
              'min-h-11 rounded-xl text-base font-semibold transition',
              type === value ? 'bg-surface text-foreground shadow-card' : 'text-muted',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Importe */}
      <div>
        <label htmlFor="amount" className="sr-only">
          Importe en euros
        </label>
        <div className="mx-auto flex max-w-xs items-baseline justify-center gap-2 border-b-2 border-border py-2 transition focus-within:border-brand">
          <input
            id="amount"
            ref={amountRef}
            value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
            inputMode="decimal"
            autoComplete="off"
            autoFocus
            placeholder="0,00"
            aria-invalid={error?.includes('importe') ? true : undefined}
            className={cn(
              'w-full min-w-0 bg-transparent text-center text-5xl font-bold tabular-nums outline-none focus-visible:outline-none placeholder:text-muted/50',
              isExpense ? 'text-foreground' : 'text-income',
            )}
          />
          <span className="text-3xl font-semibold text-muted" aria-hidden="true">
            €
          </span>
        </div>
      </div>

      {/* Cuenta */}
      <Field label="Cuenta" htmlFor="account">
        <Select id="account" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </Select>
      </Field>

      {/* Categorías */}
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Categoría</legend>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {visibleCategories.map((c) => {
            const selected = categoryId === c.id
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={selected}
                onClick={() => setCategoryId(selected ? null : c.id)}
                className={cn(
                  'flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-2xl border px-1 py-2 text-center text-xs font-medium transition active:scale-95',
                  selected ? 'border-transparent' : 'border-border bg-surface text-foreground',
                )}
                style={selected ? { backgroundColor: c.color, color: readableOn(c.color) } : undefined}
              >
                <span
                  className={cn('grid size-8 place-items-center rounded-full', selected && 'bg-black/10')}
                  style={selected ? undefined : { backgroundColor: c.color, color: readableOn(c.color) }}
                >
                  <CategoryIcon name={c.icon} className="size-4" />
                </span>
                <span className="line-clamp-2 leading-tight">{c.name}</span>
              </button>
            )
          })}
        </div>
      </fieldset>

      <Field label="Descripción (opcional)" htmlFor="description">
        <Input
          id="description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={200}
          autoComplete="off"
          placeholder={isExpense ? 'Ej. Café con Marta' : 'Ej. Nómina de diciembre'}
        />
      </Field>

      <Field label="Fecha" htmlFor="date">
        <Input id="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="appearance-none" />
      </Field>

      <button
        type="button"
        onClick={() => setShowMore((s) => !s)}
        aria-expanded={showMore}
        className="text-sm font-medium text-muted underline underline-offset-2"
      >
        {showMore ? 'Menos detalles' : 'Más detalles (notas)'}
      </button>
      {showMore ? (
        <Field label="Notas" htmlFor="notes">
          <Textarea id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
        </Field>
      ) : null}

      {error ? <Notice tone="error">{error}</Notice> : null}

      <div aria-live="polite" className="min-h-0">
        {flash ? (
          <div
            key={flash.key}
            className={cn(
              'animate-slide-up flex items-center gap-3 rounded-2xl px-4 py-3 text-sm font-medium',
              flash.offline ? 'bg-accent/25' : 'bg-income/15 text-income',
            )}
          >
            <span className="animate-pop grid size-7 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground">
              {flash.offline ? <CloudOff className="size-4" aria-hidden="true" /> : <Check className="size-4" strokeWidth={3} aria-hidden="true" />}
            </span>
            {flash.offline
              ? 'Guardado en el dispositivo. Se enviará solo cuando vuelva la conexión.'
              : 'Movimiento guardado.'}
          </div>
        ) : null}
      </div>

      <Button type="submit" variant={isExpense ? 'primary' : 'accent'} size="lg" className="w-full" disabled={saving}>
        <Plus className="size-5" aria-hidden="true" />
        {isExpense ? 'Guardar gasto' : 'Guardar ingreso'}
      </Button>
    </form>
  )
}
