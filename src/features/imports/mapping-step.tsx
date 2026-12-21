'use client'

import { useMemo } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/card'
import { Field, Select } from '@/components/ui/field'
import { Amount } from '@/features/privacy/amount'
import type { RawTable } from '@/lib/import/limits'
import { parseRows, validateMapping, type ColumnMapping, type DateOrder, type DecimalMode } from '@/lib/import/parse'

function colLetter(i: number): string {
  let s = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

export function MappingStep({
  table,
  mapping,
  onChange,
  currency,
  busy,
  onBack,
  onNext,
  onSheet,
}: {
  table: RawTable
  mapping: ColumnMapping
  onChange: (m: ColumnMapping) => void
  currency: string
  busy: boolean
  onBack: () => void
  onNext: () => void
  onSheet: (index: number) => void
}) {
  const width = Math.max(1, ...table.rows.slice(0, 50).map((r) => r.length))
  const headerCells = mapping.headerRow >= 0 ? (table.rows[mapping.headerRow] ?? []) : []
  const sample = table.rows[mapping.headerRow + 1] ?? []

  const parsed = useMemo(() => parseRows(table.rows, mapping, { source: table.source, accountCurrency: currency }), [table, mapping, currency])
  const ok = parsed.filter((p) => !p.error).length
  const bad = parsed.length - ok
  const problem = validateMapping(mapping)

  const label = (i: number) => {
    const head = headerCells[i]?.trim()
    const ex = sample[i]?.trim()
    return `${colLetter(i)} · ${head || 'sin título'}${ex ? ` (${ex.slice(0, 24)})` : ''}`
  }
  const colOptions = (allowNone: boolean) => (
    <>
      {allowNone ? <option value="">— Ninguna —</option> : <option value="">Elige una columna…</option>}
      {Array.from({ length: width }, (_, i) => (
        <option key={i} value={i}>
          {label(i)}
        </option>
      ))}
    </>
  )
  const col = (key: 'date' | 'description' | 'description2' | 'amount' | 'debit' | 'credit' | 'currency', allowNone = false) => ({
    id: `map-${key}`,
    value: mapping[key] === null ? '' : String(mapping[key]),
    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => onChange({ ...mapping, [key]: e.target.value === '' ? null : Number(e.target.value) }),
    children: colOptions(allowNone),
  })

  return (
    <div className="space-y-4">
      <Card className="space-y-4">
        <h2 className="text-base font-semibold">Indica qué hay en cada columna</h2>
        <p className="text-sm text-muted">
          Cada banco usa un formato distinto. Hemos propuesto un mapeo; revísalo y corrígelo si hace falta. Recordaremos tu elección para este formato.
        </p>

        {table.sheets && table.sheets.length > 1 ? (
          <Field label="Hoja del Excel" htmlFor="map-sheet">
            <Select id="map-sheet" value={table.sheetIndex ?? 0} onChange={(e) => onSheet(Number(e.target.value))}>
              {table.sheets.map((s, i) => (
                <option key={i} value={i}>
                  {s}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}

        <Field label="Fila de títulos" htmlFor="map-header" hint="La fila que contiene «Fecha», «Concepto»…">
          <Select
            id="map-header"
            value={mapping.headerRow}
            onChange={(e) => onChange({ ...mapping, headerRow: Number(e.target.value) })}
          >
            <option value={-1}>Sin fila de títulos</option>
            {table.rows.slice(0, 20).map((r, i) => (
              <option key={i} value={i}>
                Fila {i + 1}: {r.filter(Boolean).slice(0, 3).join(' · ').slice(0, 40)}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Fecha" htmlFor="map-date">
          <Select {...col('date')} />
        </Field>
        <Field label="Descripción" htmlFor="map-description">
          <Select {...col('description', true)} />
        </Field>
        <Field label="Descripción adicional (opcional)" htmlFor="map-description2" hint="Se une a la anterior si el banco reparte el texto en dos columnas.">
          <Select {...col('description2', true)} />
        </Field>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Importe</legend>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Tipo de columnas de importe">
            {(['single', 'split'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={mapping.amountMode === mode}
                onClick={() => onChange({ ...mapping, amountMode: mode })}
                className={`min-h-12 rounded-xl border px-3 text-sm font-medium ${mapping.amountMode === mode ? 'border-transparent bg-primary text-primary-foreground' : 'border-border bg-surface'}`}
              >
                {mode === 'single' ? 'Una columna con signo' : 'Cargo y abono aparte'}
              </button>
            ))}
          </div>
        </fieldset>
        {mapping.amountMode === 'single' ? (
          <>
            <Field label="Columna de importe" htmlFor="map-amount">
              <Select {...col('amount')} />
            </Field>
            <label className="flex min-h-12 items-center gap-3 text-sm">
              <input
                type="checkbox"
                className="size-5"
                checked={mapping.invertSign}
                onChange={(e) => onChange({ ...mapping, invertSign: e.target.checked })}
              />
              <span>
                <span className="block font-medium">Invertir el signo</span>
                <span className="block text-muted">Actívalo si los gastos salen en positivo (típico de tarjetas de crédito).</span>
              </span>
            </label>
          </>
        ) : (
          <>
            <Field label="Columna de cargos (gastos)" htmlFor="map-debit">
              <Select {...col('debit', true)} />
            </Field>
            <Field label="Columna de abonos (ingresos)" htmlFor="map-credit">
              <Select {...col('credit', true)} />
            </Field>
          </>
        )}

        <Field label="Moneda (opcional)" htmlFor="map-currency" hint={`Si no hay columna se asume ${currency}. Las filas en otra moneda se rechazan.`}>
          <Select {...col('currency', true)} />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Formato de fecha" htmlFor="map-dateorder">
            <Select id="map-dateorder" value={mapping.dateOrder} onChange={(e) => onChange({ ...mapping, dateOrder: e.target.value as DateOrder })}>
              <option value="dmy">día/mes/año</option>
              <option value="mdy">mes/día/año</option>
            </Select>
          </Field>
          <Field label="Decimales" htmlFor="map-decimal">
            <Select id="map-decimal" value={mapping.decimal} onChange={(e) => onChange({ ...mapping, decimal: e.target.value as DecimalMode })}>
              <option value="auto">Automático</option>
              <option value="comma">Coma (1.234,56)</option>
              <option value="dot">Punto (1,234.56)</option>
            </Select>
          </Field>
        </div>
      </Card>

      <Card className="space-y-3" aria-live="polite">
        <h2 className="text-base font-semibold">Así se leerán tus datos</h2>
        {problem ? (
          <Notice>{problem}</Notice>
        ) : (
          <>
            <p className="text-sm text-muted">
              <strong className="text-foreground">{ok}</strong> filas válidas
              {bad > 0 ? (
                <>
                  {' · '}
                  <strong className="text-danger">{bad}</strong> con problemas (se rechazarán)
                </>
              ) : null}
            </p>
            <ul className="divide-y divide-border text-sm" data-testid="mapping-preview">
              {parsed.slice(0, 6).map((p) => (
                <li key={p.rowNumber} className="flex items-start justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{p.description || <em className="text-muted">sin descripción</em>}</span>
                    <span className="block text-xs text-muted">
                      Fila {p.rowNumber} · {p.date ?? '—'}
                    </span>
                    {p.error ? (
                      <span className="mt-0.5 flex items-center gap-1 text-xs font-medium text-danger">
                        <AlertTriangle className="size-3.5" aria-hidden="true" /> {p.error}
                      </span>
                    ) : null}
                  </span>
                  {p.cents !== null ? (
                    <Amount cents={p.cents} currency={currency} signed className={`shrink-0 font-semibold ${p.cents < 0 ? 'text-expense' : 'text-income'}`} />
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      <div className="grid grid-cols-2 gap-3 pb-4">
        <Button variant="secondary" onClick={onBack} disabled={busy}>
          Atrás
        </Button>
        <Button onClick={onNext} disabled={busy || problem !== null || ok === 0}>
          {busy ? 'Comprobando…' : 'Continuar'}
        </Button>
      </div>
    </div>
  )
}
