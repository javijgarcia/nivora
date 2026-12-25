'use client'

import { useState } from 'react'

/** Selector de cuentas para la exportación: envía los ids marcados en un único campo `accounts`. */
export function AccountsPicker({ accounts }: { accounts: { id: string; name: string }[] }) {
  const [sel, setSel] = useState<string[]>([])
  if (accounts.length < 2) return null
  return (
    <fieldset>
      <legend className="text-sm font-medium">Cuentas (solo Movimientos)</legend>
      <p className="mb-1 text-xs text-muted">Sin marcar ninguna se exportan todas.</p>
      <input type="hidden" name="accounts" value={sel.join(',')} />
      <div className="space-y-1">
        {accounts.map((a) => (
          <label key={a.id} className="flex min-h-11 items-center gap-3 text-sm">
            <input type="checkbox" className="size-5" checked={sel.includes(a.id)} onChange={(e) => setSel((s) => (e.target.checked ? [...s, a.id] : s.filter((x) => x !== a.id)))} />
            {a.name}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
