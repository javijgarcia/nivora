'use client'

import { useRouter } from 'next/navigation'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { BACKUP_TABLES, MAX_BACKUP_BYTES, TABLE_LABELS, validateBackup, type BackupFile } from '@/lib/backup/format'
import { getBrowserSupabase } from '@/lib/supabase/client'

type Summary = Record<string, { total: number; inserted: number; skipped: number }>
type Step =
  | { s: 'idle' }
  | { s: 'working'; msg: string }
  | { s: 'error'; errors: string[] }
  | { s: 'preview'; file: BackupFile; summary: Summary; warnings: string[] }
  | { s: 'done'; summary: Summary }

function explain(err: { code?: string; message: string }): string[] {
  if (err.code === 'PGRST202' || /restore_backup/.test(err.message) && /not find|does not exist/i.test(err.message))
    return ['Falta aplicar la migración 20261225000007_backup_restore.sql en Supabase.']
  if (err.code === '42501') return [err.message]
  return [`La base de datos ha rechazado la copia (no se ha modificado nada): ${err.message}`]
}

/** Restauración en 3 pasos: validar archivo → simulacro en la base de datos (no escribe) → confirmar. */
export function RestorePanel() {
  const router = useRouter()
  const input = useRef<HTMLInputElement>(null)
  const [step, setStep] = useState<Step>({ s: 'idle' })
  const [ok, setOk] = useState(false)

  async function onFile(f: File | undefined) {
    if (!f) return
    setOk(false)
    if (f.size > MAX_BACKUP_BYTES) return setStep({ s: 'error', errors: ['El archivo es demasiado grande (máximo 50 MB).'] })
    setStep({ s: 'working', msg: 'Comprobando el archivo…' })
    const check = await validateBackup(await f.text())
    if (!check.ok) return setStep({ s: 'error', errors: check.errors })
    setStep({ s: 'working', msg: 'Simulando la restauración (no se modifica nada)…' })
    const { error } = await getBrowserSupabase().rpc('restore_backup', { p_tables: check.file.tables, p_dry_run: true })
    // El simulacro SIEMPRE termina con el error OBDRY (así se revierte todo); su mensaje es el resumen.
    if (error?.code === 'OBDRY') {
      try {
        return setStep({ s: 'preview', file: check.file, summary: JSON.parse(error.message) as Summary, warnings: check.warnings })
      } catch {
        return setStep({ s: 'error', errors: ['Respuesta inesperada del simulacro.'] })
      }
    }
    setStep({ s: 'error', errors: error ? explain(error) : ['El simulacro no devolvió resultado.'] })
  }

  async function confirm(file: BackupFile) {
    setStep({ s: 'working', msg: 'Restaurando…' })
    const { data, error } = await getBrowserSupabase().rpc('restore_backup', { p_tables: file.tables, p_dry_run: false })
    if (error) return setStep({ s: 'error', errors: explain(error) })
    setStep({ s: 'done', summary: data as Summary })
    router.refresh()
  }

  const reset = () => {
    setStep({ s: 'idle' })
    setOk(false)
    if (input.current) input.current.value = ''
  }

  return (
    <Card className="space-y-3" data-testid="restore-panel">
      <div>
        <p className="font-semibold">Restaurar una copia</p>
        <p className="text-sm text-muted">Elige un archivo <code>.json</code> de Óbolos. Primero se valida y se simula; no se escribe nada hasta que lo confirmes.</p>
      </div>
      <input ref={input} type="file" accept="application/json,.json" aria-label="Archivo de copia de seguridad" data-testid="restore-file"
        onChange={(e) => void onFile(e.target.files?.[0])} className="block w-full min-h-11 text-sm file:mr-3 file:min-h-11 file:rounded-xl file:border-0 file:bg-surface-2 file:px-4 file:font-medium" disabled={step.s === 'working'} />

      {step.s === 'working' ? <p role="status" className="text-sm text-muted">{step.msg}</p> : null}
      {step.s === 'error' ? (
        <Notice tone="error"><span data-testid="restore-error"><strong>No se ha modificado nada.</strong><br />{step.errors.map((e, i) => <span key={i} className="block">{e}</span>)}</span></Notice>
      ) : null}

      {step.s === 'preview' ? (
        <div className="space-y-3" data-testid="restore-preview">
          <p className="text-sm">Copia del {new Date(step.file.exportedAt).toLocaleString('es-ES')} (app v{step.file.appVersion}). Resultado del simulacro:</p>
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Filas por tabla</caption>
            <thead><tr className="text-muted"><th scope="col" className="py-1 font-medium">Datos</th><th scope="col" className="py-1 text-right font-medium">Se añaden</th><th scope="col" className="py-1 text-right font-medium">Ya existen</th></tr></thead>
            <tbody>
              {BACKUP_TABLES.filter((t) => (step.summary[t]?.total ?? 0) > 0).map((t) => (
                <tr key={t} className="border-t border-border tabular-nums"><td className="py-1">{TABLE_LABELS[t]}</td><td className="py-1 text-right font-medium">{step.summary[t]!.inserted}</td><td className="py-1 text-right text-muted">{step.summary[t]!.skipped}</td></tr>
              ))}
            </tbody>
          </table>
          {step.warnings.map((w) => <p key={w} className="text-xs text-muted">{w}</p>)}
          <Notice tone="warning">Solo se <strong>añade lo que falta</strong>. Lo que ya existe (mismo identificador) no se toca ni se sobrescribe. Las categorías iguales a las que ya tienes se reutilizan. No se restauran ajustes ni el historial de importaciones.</Notice>
          <label className="flex min-h-11 items-start gap-3 text-sm">
            <input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} className="mt-1 size-5" data-testid="restore-confirm" />
            <span>Entiendo que se añadirán estos datos a mi cuenta y que no se podrá deshacer en bloque.</span>
          </label>
          <div className="flex gap-2">
            <Button onClick={() => void confirm(step.file)} disabled={!ok} data-testid="restore-apply">Restaurar</Button>
            <Button variant="secondary" onClick={reset}>Cancelar</Button>
          </div>
        </div>
      ) : null}

      {step.s === 'done' ? (
        <div className="space-y-2" data-testid="restore-done">
          <Notice tone="success">Copia restaurada. Se han añadido {BACKUP_TABLES.reduce((s, t) => s + (step.summary[t]?.inserted ?? 0), 0)} filas.</Notice>
          <Progress value={100} />
          <Button variant="secondary" onClick={reset}>Hecho</Button>
        </div>
      ) : null}
    </Card>
  )
}
