'use client'

import { useRef } from 'react'
import Link from 'next/link'
import { Building2, CandlestickChart, Plus, X } from 'lucide-react'
import { AccountTypeIcon, ACCOUNT_TYPE_LABEL } from '@/components/icons'
import { buttonClasses } from '@/components/ui/button'
import type { AccountType } from '@/types/db'

const ACCOUNT_OPTIONS: { type: AccountType; hint: string }[] = [
  { type: 'checking', hint: 'Donde cobras y pagas' },
  { type: 'savings', hint: 'Dinero apartado' },
  { type: 'cash', hint: 'Lo que llevas encima' },
  { type: 'card', hint: 'Crédito: el saldo negativo cuenta como deuda' },
  { type: 'other', hint: 'Cualquier otra' },
]

/** Hoja «Añadir» de Patrimonio. <dialog> nativo: foco atrapado, Esc y lector de pantalla sin código extra. */
export function AddMenu() {
  const ref = useRef<HTMLDialogElement>(null)
  return (
    <>
      <button type="button" className={buttonClasses('primary', 'sm')} onClick={() => ref.current?.showModal()} aria-haspopup="dialog">
        <Plus className="size-4" aria-hidden="true" /> Añadir
      </button>
      <dialog
        ref={ref}
        aria-labelledby="add-menu-title"
        className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[85dvh] w-full max-w-none overflow-y-auto rounded-t-3xl border border-border bg-surface p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-foreground backdrop:bg-black/50 sm:mx-auto sm:max-w-md"
        onClick={(e) => { if (e.target === ref.current) ref.current?.close() }}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 id="add-menu-title" className="text-lg font-semibold">¿Qué quieres añadir?</h2>
          <button type="button" aria-label="Cerrar" className="grid size-11 place-items-center rounded-full hover:bg-surface-2" onClick={() => ref.current?.close()}>
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>
        <ul className="space-y-2" data-testid="add-menu">
          {ACCOUNT_OPTIONS.map((o) => (
            <li key={o.type}>
              <Link href={`/accounts/new?type=${o.type}`} className="flex min-h-14 items-center gap-3 rounded-2xl border border-border px-3 py-2 transition active:scale-[0.99]">
                <span className="grid size-10 place-items-center rounded-xl bg-surface-2"><AccountTypeIcon type={o.type} className="size-5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{ACCOUNT_TYPE_LABEL[o.type]}</span>
                  <span className="block truncate text-xs text-muted">{o.hint}</span>
                </span>
              </Link>
            </li>
          ))}
          <li aria-disabled="true" className="flex min-h-14 items-center gap-3 rounded-2xl border border-dashed border-border px-3 py-2 opacity-70">
            <span className="grid size-10 place-items-center rounded-xl bg-surface-2"><Building2 className="size-5" aria-hidden="true" /></span>
            <span className="min-w-0 flex-1"><span className="block font-semibold">Hipoteca o préstamo</span><span className="block text-xs text-muted">Deudas con su cuadro de pagos</span></span>
            <span className="rounded-full bg-surface-2 px-2.5 py-1 text-xs font-medium text-muted">Fase 6</span>
          </li>
          <li aria-disabled="true" className="flex min-h-14 items-center gap-3 rounded-2xl border border-dashed border-border px-3 py-2 opacity-70">
            <span className="grid size-10 place-items-center rounded-xl bg-surface-2"><CandlestickChart className="size-5" aria-hidden="true" /></span>
            <span className="min-w-0 flex-1"><span className="block font-semibold">Inversión</span><span className="block text-xs text-muted">Acciones, cripto y fondos</span></span>
            <span className="rounded-full bg-surface-2 px-2.5 py-1 text-xs font-medium text-muted">Fase 6</span>
          </li>
        </ul>
      </dialog>
    </>
  )
}
