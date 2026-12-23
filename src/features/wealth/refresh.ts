import 'server-only'
import { fetchFxRates } from '@/lib/quotes/fx'
import { coingecko } from '@/lib/quotes/coingecko'
import { twelvedata } from '@/lib/quotes/twelvedata'
import { providerConfig, fxConfig, realFetch } from '@/lib/quotes'
import type { FetchLike, QuoteProvider, QuoteResult } from '@/lib/quotes/types'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import type { InstrumentRow } from '@/types/db'

export interface RefreshReport {
  updated: number
  failed: { name: string; error: string }[]
  fxUpdated: number
  skipped: number
  /** Ningún proveedor automático configurado/aplicable. */
  nothingToDo: boolean
}

/** Pide cotizaciones de todos los activos con proveedor automático y las guarda (no duplica si el precio ya existe). */
export async function refreshQuotes(fetchImpl: FetchLike = realFetch): Promise<RefreshReport> {
  const supabase = await createSupabaseServerClient()
  const ins = await supabase.from('instruments').select('*').eq('is_archived', false).neq('provider', 'manual')
  const list = ((ins.data ?? []) as InstrumentRow[]).filter((i) => i.external_id)
  const report: RefreshReport = { updated: 0, failed: [], fxUpdated: 0, skipped: 0, nothingToDo: list.length === 0 }
  const byId = new Map(list.map((i) => [i.id, i]))

  const run = async (provider: QuoteProvider, items: InstrumentRow[]) => {
    if (items.length === 0) return
    const cfg = providerConfig(provider.id)
    const results: QuoteResult[] = await provider.fetchQuotes(
      items.map((i) => ({ id: i.id, symbol: i.symbol, externalId: i.external_id as string, currency: i.currency })),
      { fetch: fetchImpl, apiKey: cfg.apiKey, baseUrl: cfg.baseUrl },
    )
    for (const r of results) {
      const inst = byId.get(r.id)
      if (!inst) continue
      if (!r.ok) { report.failed.push({ name: inst.name, error: r.error }); continue }
      const ins = await supabase.from('investment_prices').upsert(
        { instrument_id: inst.id, price: r.price, as_of: r.asOf, source: provider.id },
        { onConflict: 'user_id,instrument_id,source,as_of', ignoreDuplicates: true },
      )
      if (ins.error) report.failed.push({ name: inst.name, error: 'No se pudo guardar el precio' })
      else report.updated++
    }
  }
  await run(coingecko, list.filter((i) => i.provider === 'coingecko'))
  await run(twelvedata, list.filter((i) => i.provider === 'twelvedata'))

  // Tipos de cambio de las divisas en uso (todas las posiciones, también las de precio manual).
  const all = await supabase.from('instruments').select('currency').eq('is_archived', false)
  const currencies = [...new Set(((all.data ?? []) as { currency: string }[]).map((x) => x.currency).filter((c) => c !== 'EUR'))]
  if (currencies.length) {
    for (const fx of await fetchFxRates(currencies, { fetch: fetchImpl, baseUrl: fxConfig().baseUrl })) {
      if (!fx.ok) { report.failed.push({ name: `Cambio ${fx.currency}`, error: fx.error }); continue }
      const r = await supabase.from('fx_rates').upsert(
        { currency: fx.currency, rate: fx.eurPerUnit, as_of: fx.asOf, source: 'frankfurter' },
        { onConflict: 'user_id,currency,source,as_of', ignoreDuplicates: true },
      )
      if (!r.error) report.fxUpdated++
    }
  }
  report.nothingToDo = list.length === 0 && currencies.length === 0
  return report
}
