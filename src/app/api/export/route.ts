import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { buildAccounts, buildBackupJson, buildDebts, buildInvestments, buildReportTables, buildTransactions, reportPeriod } from '@/features/export/build'
import { loadProfileAndPreferences } from '@/features/transactions/queries'
import { toCsv, type Table } from '@/lib/export/csv'
import { writeXlsx } from '@/lib/export/xlsx'
import { isValidISODate, todayISO } from '@/lib/dates'
import { getCurrentUser } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

const ISO = z.string().refine(isValidISODate, 'Fecha no válida')
const Query = z.object({
  kind: z.enum(['transactions', 'accounts', 'investments', 'debts', 'report', 'backup']),
  format: z.enum(['csv', 'xlsx']).default('xlsx'),
  from: ISO.optional().or(z.literal('').transform(() => undefined)),
  to: ISO.optional().or(z.literal('').transform(() => undefined)),
  accounts: z.string().max(4000).optional(),
})
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SLUG = { transactions: 'movimientos', accounts: 'cuentas', investments: 'inversiones', debts: 'deudas', report: 'informe', backup: 'copia' } as const

const headers = (type: string, filename: string) => ({
  'Content-Type': type,
  'Content-Disposition': `attachment; filename="${filename}"`,
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
})
const fail = (status: number, msg: string) => new Response(msg, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })

/** Descarga de datos del propio usuario. Solo lectura, con su sesión y RLS: nadie puede exportar datos ajenos. */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser()
  if (!user) return fail(401, 'Inicia sesión para exportar.')
  const parsed = Query.safeParse(Object.fromEntries(req.nextUrl.searchParams))
  if (!parsed.success) return fail(400, 'Parámetros no válidos.')
  const q = parsed.data
  if (q.from && q.to && q.from > q.to) return fail(400, 'La fecha «desde» es posterior a «hasta».')
  const accountIds = (q.accounts ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  if (accountIds.length > 100 || accountIds.some((id) => !UUID.test(id))) return fail(400, 'Cuentas no válidas.')

  const { profile } = await loadProfileAndPreferences()
  const today = todayISO(profile.timezone)
  const base = `obolos-${SLUG[q.kind]}-${today}`

  try {
    if (q.kind === 'backup') {
      return new Response(await buildBackupJson(new Date()), { headers: headers('application/json; charset=utf-8', `obolos-copia-${today}.json`) })
    }
    let tables: Table[] | null
    switch (q.kind) {
      case 'transactions': tables = await buildTransactions({ from: q.from, to: q.to, accountIds }); break
      case 'accounts': tables = await buildAccounts(); break
      case 'investments': tables = await buildInvestments(); break
      case 'debts': tables = await buildDebts(); break
      default: tables = await buildReportTables(reportPeriod(q.from ?? today.slice(0, 7) + '-01', q.to ?? today), today)
    }
    if (!tables) return fail(409, 'Falta aplicar la migración de la Fase 6 en Supabase.')
    if (q.format === 'csv') {
      const t = tables[0]!
      return new Response(toCsv(t.headers, t.rows), { headers: headers('text/csv; charset=utf-8', `${base}.csv`) })
    }
    const bytes = writeXlsx(tables)
    return new Response(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, {
      headers: headers('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `${base}.xlsx`),
    })
  } catch (e) {
    console.error('export failed', e instanceof Error ? e.message : e)
    return fail(500, 'No se pudo generar el archivo. Inténtalo de nuevo.')
  }
}
