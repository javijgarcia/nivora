'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, CloudOff, Plus } from 'lucide-react'
import { CategoryPicker } from '@/components/category-picker'
import { Button } from '@/components/ui/button'
import { Field, Input, Select, Textarea } from '@/components/ui/field'
import { Notice } from '@/components/ui/card'
import { useSync } from '@/features/offline/sync-provider'
import { enqueueTransaction, enqueueTransfer } from '@/lib/offline/outbox'
import { formatDayLabel, todayISO } from '@/lib/dates'
import { parseAmountToCents } from '@/lib/money'
import { parseTags } from '@/lib/tags'
import { cn, newId } from '@/lib/utils'
import { quickTransactionSchema, transferSchema } from '@/schemas/transaction'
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
  parent_id?: string | null
}

type Mode = 'expense' | 'income' | 'transfer'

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

  const [mode, setMode] = useState<Mode>('expense')
  const [toAccountId, setToAccountId] = useState(accounts[1]?.id ?? '')
  const [tagsText, setTagsText] = useState('')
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
  useEffect(() => setCategoryId(null), [mode])

  // El destino de un traspaso nunca puede ser el origen
  useEffect(() => {
    if (accounts.length < 2) return
    if (!accounts.some((a) => a.id === toAccountId) || toAccountId === accountId) {
      setToAccountId(accounts.find((a) => a.id !== accountId)!.id)
    }
  }, [accounts, accountId, toAccountId])

  useEffect(() => {
    if (!flash) return
    const t = setTimeout(() => setFlash(null), 3500)
    return () => clearTimeout(t)
  }, [flash])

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

    let save: () => Promise<unknown>
    if (mode === 'transfer') {
      const target = accounts.find((a) => a.id === toAccountId)
      if (date && target && date < target.initial_balance_date) {
        setError(`Esa fecha es anterior al saldo inicial de «${target.name}» y no contaría en su saldo.`)
        return
      }
      const parsed = transferSchema.safeParse({
        id: newId(),
        fromAccountId: accountId,
        toAccountId,
        amountCents: cents,
        occurredOn: date,
        description,
        notes: notes.trim() === '' ? null : notes,
      })
      if (!parsed.success) {
        setError(parsed.error.issues[0]?.message ?? 'Revisa los datos.')
        return
      }
      save = () => enqueueTransfer(userId, parsed.data)
    } else {
      const parsed = quickTransactionSchema.safeParse({
        id: newId(),
        type: mode,
        amountCents: cents,
        accountId,
        categoryId,
        description,
        notes: notes.trim() === '' ? null : notes,
        occurredOn: date,
        tags: parseTags(tagsText),
      })
      if (!parsed.success) {
        setError(parsed.error.issues[0]?.message ?? 'Revisa los datos.')
        return
      }
      save = () => enqueueTransaction(userId, parsed.data)
    }

    setSaving(true)
    try {
      await save()
      try {
        localStorage.setItem(LAST_ACCOUNT_KEY, accountId)
      } catch {
        /* no crítico */
      }
      setFlash({ key: Date.now(), offline: !navigator.onLine })
      setAmountText('')
      setDescription('')
      setNotes('')
      setTagsText('')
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

  const isExpense = mode !== 'income'
  const isTransfer = mode === 'transfer'

  return (
    <form onSubmit={onSubmit} className="space-y-5" noValidate>
      {/* Gasto / Ingreso / Traspaso */}
      <div role="radiogroup" aria-label="Tipo de movimiento" className="grid grid-cols-3 gap-1 rounded-2xl bg-surface-2 p-1">
        {(
          [
            ['expense', 'Gasto'],
            ['income', 'Ingreso'],
            ['transfer', 'Traspaso'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={mode === value}
            disabled={value === 'transfer' && accounts.length < 2}
            onClick={() => setMode(value)}
            className={cn(
              'min-h-11 rounded-xl text-base font-semibold transition disabled:opacity-40',
              mode === value ? 'bg-surface text-foreground shadow-card' : 'text-muted',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {accounts.length < 2 ? (
        <p className="-mt-3 text-xs text-muted">Para hacer un traspaso necesitas al menos dos cuentas.</p>
      ) : null}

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
              !isExpense ? 'text-income' : 'text-foreground',
            )}
          />
          <span className="text-3xl font-semibold text-muted" aria-hidden="true">
            €
          </span>
        </div>
      </div>

      {/* Cuentas */}
      <Field label={isTransfer ? 'Desde' : 'Cuenta'} htmlFor="account">
        <Select id="account" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </Select>
      </Field>
      {isTransfer ? (
        <Field label="Hacia" htmlFor="to-account">
          <Select id="to-account" value={toAccountId} onChange={(e) => setToAccountId(e.target.value)}>
            {accounts
              .filter((a) => a.id !== accountId)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </Select>
        </Field>
      ) : (
        <CategoryPicker categories={categories} kind={mode as 'expense' | 'income'} value={categoryId} onChange={setCategoryId} />
      )}

      <Field label="Descripción (opcional)" htmlFor="description">
        <Input
          id="description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={200}
          autoComplete="off"
          placeholder={isTransfer ? 'Ej. Ahorro del mes' : isExpense ? 'Ej. Café con Marta' : 'Ej. Nómina de diciembre'}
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
        {showMore ? 'Menos detalles' : isTransfer ? 'Más detalles (notas)' : 'Más detalles (etiquetas y notas)'}
      </button>
      {showMore ? (
        <>
          {isTransfer ? null : (
            <Field label="Etiquetas" htmlFor="tags" hint="Separadas por espacios o comas. Máx. 10.">
              <Input id="tags" value={tagsText} onChange={(e) => setTagsText(e.target.value)} autoComplete="off" placeholder="#viaje #trabajo" />
            </Field>
          )}
          <Field label="Notas" htmlFor="notes">
            <Textarea id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={isTransfer ? 500 : 1000} />
          </Field>
        </>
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
              : isTransfer ? 'Traspaso guardado.' : 'Movimiento guardado.'}
          </div>
        ) : null}
      </div>

      <Button type="submit" variant={isExpense ? 'primary' : 'accent'} size="lg" className="w-full" disabled={saving}>
        <Plus className="size-5" aria-hidden="true" />
        {isTransfer ? 'Guardar traspaso' : isExpense ? 'Guardar gasto' : 'Guardar ingreso'}
      </Button>
    </form>
  )
}
