'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { CheckCircle2, FileSpreadsheet, WifiOff } from 'lucide-react'
import { Button, buttonClasses } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/card'
import { Field, Select } from '@/components/ui/field'
import { ImportFileError, type RawTable } from '@/lib/import/limits'
import { readImportFile } from '@/lib/import/file'
import { EMPTY_MAPPING, guessHeaderRow, guessMapping, parseRows, type ColumnMapping } from '@/lib/import/parse'
import { buildPayload, buildReview, buildSuggester, type ReviewRow } from '@/lib/import/plan'
import { getBrowserSupabase } from '@/lib/supabase/client'
import { newId } from '@/lib/utils'
import { loadImportContext } from './context'
import { MappingStep } from './mapping-step'
import { ReviewStep, type ReviewCategory } from './review-step'
import { headerSignature, loadSavedMapping, saveMapping } from './saved-mapping'

type Step = 'file' | 'map' | 'review' | 'done'

interface Result {
  batchId: string
  imported: number
  duplicates: number
  rejected: number
  alreadyDone: boolean
}

export interface WizardAccount {
  id: string
  name: string
  currency: string
}

const ERR_NETWORK = 'Sin conexión con el servidor. No se ha importado nada; puedes volver a intentarlo sin riesgo de duplicar.'

/** Traduce errores de la RPC a mensajes útiles sin filtrar detalles internos. */
function importErrorMessage(e: { code?: string; message?: string } | null): string {
  if (!e) return ERR_NETWORK
  if (e.code === '23505') return 'Alguno de estos movimientos ya se había importado (probablemente en otra pestaña). No se ha importado nada: vuelve a empezar para recalcular los duplicados.'
  if (e.code === '23503') return 'La cuenta ya no existe o está archivada. No se ha importado nada.'
  if (e.code === '23514' || e.code === '22023') return 'Hay datos que la base de datos no acepta (importe, tipo o categoría). No se ha importado nada.'
  if (e.code === '28000' || e.code === 'PGRST301') return 'Tu sesión ha caducado. Vuelve a iniciar sesión; no se ha importado nada.'
  if (!e.code) return ERR_NETWORK
  return 'No se pudo completar la importación. No se ha importado nada.'
}

export function ImportWizard({ accounts, categories }: { accounts: WizardAccount[]; categories: ReviewCategory[] }) {
  const router = useRouter()
  const [step, setStep] = useState<Step>('file')
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '')
  const [file, setFile] = useState<File | null>(null)
  const [table, setTable] = useState<RawTable | null>(null)
  const [mapping, setMapping] = useState<ColumnMapping>(EMPTY_MAPPING)
  const [review, setReview] = useState<ReviewRow[]>([])
  const [truncated, setTruncated] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const batchId = useRef(newId())
  const account = accounts.find((a) => a.id === accountId)
  const fileInput = useRef<HTMLInputElement>(null)

  const applyTable = (t: RawTable) => {
    const header = guessHeaderRow(t.rows)
    const saved = loadSavedMapping(headerSignature(t.rows, header), header)
    setTable(t)
    setMapping(saved ?? guessMapping(t.rows, header))
  }

  const onFile = async (f: File | null, sheetIndex?: number) => {
    if (!f) return
    setError(null)
    setBusy(true)
    try {
      const t = await readImportFile(f, sheetIndex)
      setFile(f)
      applyTable(t)
      setStep('map')
    } catch (e) {
      setError(e instanceof ImportFileError ? e.message : 'No se pudo leer el fichero. Comprueba que es un CSV o un Excel (.xlsx) válido.')
    } finally {
      setBusy(false)
    }
  }

  const onChangeMapping = (m: ColumnMapping) => {
    // al cambiar de fila de títulos se vuelve a proponer el mapeo completo
    if (table && m.headerRow !== mapping.headerRow) {
      const saved = loadSavedMapping(headerSignature(table.rows, m.headerRow), m.headerRow)
      setMapping(saved ?? guessMapping(table.rows, m.headerRow))
    } else setMapping(m)
  }

  const toReview = async () => {
    if (!table || !account) return
    setError(null)
    setBusy(true)
    try {
      const parsed = parseRows(table.rows, mapping, { source: table.source, accountCurrency: account.currency })
      const dates = parsed.filter((p) => !p.error && p.date).map((p) => p.date!).sort()
      const ctx = await loadImportContext(account.id, dates[0]!, dates[dates.length - 1]!)
      const suggest = buildSuggester(
        ctx.history,
        categories.map((c) => ({ id: c.id, kind: c.kind, isArchived: c.is_archived })),
      )
      const rows = await buildReview({ accountId: account.id, parsed, existing: ctx.existing, suggest })
      saveMapping(headerSignature(table.rows, mapping.headerRow), mapping)
      batchId.current = newId() // nueva revisión → nuevo lote (los reintentos de ESTA revisión reutilizan el id)
      setTruncated(ctx.existingTruncated)
      setReview(rows)
      setStep('review')
    } catch {
      setError('No se pudieron comprobar los duplicados. Revisa tu conexión e inténtalo de nuevo.')
    } finally {
      setBusy(false)
    }
  }

  const confirm = async () => {
    if (!table || !file || !account) return
    setError(null)
    setBusy(true)
    try {
      const payload = buildPayload(review)
      const { data, error: rpcError } = await getBrowserSupabase().rpc('import_transactions', {
        p_batch_id: batchId.current,
        p_account_id: account.id,
        p_source: table.source,
        p_file_name: file.name.slice(0, 255),
        p_rows: payload.rows,
        p_skipped: payload.skipped,
      })
      if (rpcError) {
        setError(importErrorMessage(rpcError))
        return
      }
      const r = data as { batch_id: string; imported: number; duplicates: number; rejected: number; already_done: boolean }
      setResult({ batchId: r.batch_id, imported: r.imported, duplicates: r.duplicates, rejected: r.rejected, alreadyDone: r.already_done })
      setStep('done')
      router.refresh()
    } catch {
      setError(ERR_NETWORK)
    } finally {
      setBusy(false)
    }
  }

  const reset = () => {
    setStep('file')
    setFile(null)
    setTable(null)
    setReview([])
    setResult(null)
    setError(null)
    batchId.current = newId()
    if (fileInput.current) fileInput.current.value = ''
  }

  const [offline, setOffline] = useState(false)
  useEffect(() => {
    const sync = () => setOffline(!navigator.onLine)
    sync()
    window.addEventListener('online', sync)
    window.addEventListener('offline', sync)
    return () => {
      window.removeEventListener('online', sync)
      window.removeEventListener('offline', sync)
    }
  }, [])

  return (
    <div className="space-y-4">
      <ol className="flex items-center gap-2 text-xs font-medium text-muted" aria-label="Progreso">
        {(['file', 'map', 'review', 'done'] as const).map((s, i) => (
          <li key={s} aria-current={step === s ? 'step' : undefined} className={step === s ? 'text-foreground' : undefined}>
            {i + 1}. {{ file: 'Fichero', map: 'Columnas', review: 'Revisión', done: 'Resumen' }[s]}
            {i < 3 ? <span aria-hidden="true"> ›</span> : null}
          </li>
        ))}
      </ol>

      {offline && step !== 'done' ? (
        <Notice>
          <WifiOff className="mr-1.5 inline size-4" aria-hidden="true" />
          Importar necesita conexión. Puedes preparar el fichero, pero no confirmarlo hasta volver a estar en línea.
        </Notice>
      ) : null}

      {step === 'file' ? (
        <Card className="space-y-4">
          <Field label="Cuenta de destino" htmlFor="imp-account" hint="Todos los movimientos del fichero se añadirán a esta cuenta.">
            <Select id="imp-account" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Extracto bancario (CSV o Excel .xlsx)" htmlFor="imp-file" hint="Máximo 5 MB y 5.000 filas. El fichero se lee en tu dispositivo; no se sube a ningún sitio.">
            <input
              ref={fileInput}
              id="imp-file"
              type="file"
              accept=".csv,.tsv,.txt,.xlsx,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(e) => void onFile(e.target.files?.[0] ?? null)}
              disabled={busy || !accountId}
              className="block min-h-12 w-full rounded-xl border border-dashed border-border bg-surface px-3 py-3 text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-surface-2 file:px-3 file:py-2 file:font-semibold"
            />
          </Field>
          {busy ? (
            <p className="flex items-center gap-2 text-sm text-muted" role="status">
              <FileSpreadsheet className="size-4" aria-hidden="true" /> Leyendo el fichero…
            </p>
          ) : null}
          {error ? <Notice tone="error">{error}</Notice> : null}
        </Card>
      ) : null}

      {step === 'map' && table && account ? (
        <>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <MappingStep
            table={table}
            mapping={mapping}
            onChange={onChangeMapping}
            currency={account.currency}
            busy={busy}
            onBack={reset}
            onNext={() => void toReview()}
            onSheet={(i) => file && void onFile(file, i)}
          />
        </>
      ) : null}

      {step === 'review' && account ? (
        <ReviewStep
          review={review}
          setReview={(u) => setReview(u)}
          categories={categories}
          currency={account.currency}
          busy={busy}
          error={error}
          existingTruncated={truncated}
          onBack={() => {
            setError(null)
            setStep('map')
          }}
          onConfirm={() => void confirm()}
        />
      ) : null}

      {step === 'done' && result ? (
        <Card className="space-y-4" data-testid="import-result">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="size-8 text-income" aria-hidden="true" />
            <div>
              <h2 className="text-lg font-bold">{result.alreadyDone ? 'Esta importación ya estaba hecha' : 'Importación completada'}</h2>
              <p className="text-sm text-muted">{file?.name}</p>
            </div>
          </div>
          <dl className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-surface-2 p-3">
              <dd className="text-2xl font-bold tabular-nums" data-testid="result-imported">{result.imported}</dd>
              <dt className="text-xs text-muted">Importados</dt>
            </div>
            <div className="rounded-xl bg-surface-2 p-3">
              <dd className="text-2xl font-bold tabular-nums" data-testid="result-duplicates">{result.duplicates}</dd>
              <dt className="text-xs text-muted">Duplicados omitidos</dt>
            </div>
            <div className="rounded-xl bg-surface-2 p-3">
              <dd className="text-2xl font-bold tabular-nums" data-testid="result-rejected">{result.rejected}</dd>
              <dt className="text-xs text-muted">Rechazados</dt>
            </div>
          </dl>
          <div className="grid gap-2">
            <Link href={`/imports/${result.batchId}`} className={buttonClasses('primary')}>
              Ver el detalle fila a fila
            </Link>
            <Link href={`/activity?account=${accountId}`} className={buttonClasses('secondary')}>
              Ver los movimientos de la cuenta
            </Link>
            <Button variant="ghost" onClick={reset}>
              Importar otro fichero
            </Button>
          </div>
        </Card>
      ) : null}
    </div>
  )
}
