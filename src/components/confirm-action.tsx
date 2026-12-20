'use client'

import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * Acción destructiva en dos pasos (botón → «¿Seguro?»). Es un <form> con server action,
 * así que funciona aunque la hidratación falle y no hay confirmaciones nativas (poco fiables en PWA).
 */
export function ConfirmAction({
  action,
  fields,
  label,
  confirmText,
  confirmLabel = 'Sí, borrar',
}: {
  action: (formData: FormData) => void | Promise<void>
  fields: Record<string, string>
  label: string
  confirmText: string
  confirmLabel?: string
}) {
  const [asking, setAsking] = useState(false)
  if (!asking) {
    return (
      <Button variant="secondary" className="w-full text-danger" onClick={() => setAsking(true)}>
        <Trash2 className="size-4" aria-hidden="true" /> {label}
      </Button>
    )
  }
  return (
    <form action={action} className="space-y-3 rounded-card border border-danger/40 bg-danger/10 p-4" role="alertdialog" aria-label={label}>
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <p className="text-sm font-medium text-danger">{confirmText}</p>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={() => setAsking(false)}>
          Cancelar
        </Button>
        <Button type="submit" variant="danger">
          {confirmLabel}
        </Button>
      </div>
    </form>
  )
}
